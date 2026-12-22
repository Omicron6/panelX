"""
Tool: Context Builder
Analyzes job description and candidate resume to build interview context
"""

import logging
import random
import re
import time
import requests
import boto3
from typing import Dict, List
from datetime import datetime
from ..config import (
    LLM_PROVIDER, LLM_PROVIDER_ORDER, REQUESTY_API_KEY, REQUESTY_MODEL_ID, REQUESTY_BASE_URL,
    DEEPSEEK_API_KEY, DEEPSEEK_MODEL_ID, DEEPSEEK_BASE_URL, AWS_REGION, BEDROCK_MODEL_ID,
    MAX_TOKENS, TEMPERATURE, TOP_P
)

logger = logging.getLogger(__name__)


class LLMUnavailableError(RuntimeError):
    """The AI provider(s) failed, or returned output we could not use.

    Callers must surface this to the client (HTTP 502) instead of substituting
    canned questions or made-up scores.
    """


def call_llm(prompt: str, max_tokens: int = MAX_TOKENS, temperature: float = TEMPERATURE) -> str:
    """Call the LLM, retrying a couple of times on transient failures
    (empty replies, rate limits, timeouts) before giving up."""
    attempts = 3
    for attempt in range(1, attempts + 1):
        try:
            return _call_llm_once(prompt, max_tokens, temperature)
        except LLMUnavailableError as exc:
            if attempt == attempts or "not configured" in str(exc):
                raise
            logger.warning("LLM attempt %d/%d failed, retrying: %s", attempt, attempts, exc)
            # Back off longer when rate-limited, with jitter so parallel calls spread out.
            delay = (3.0 if "429" in str(exc) else 1.5) * attempt
            time.sleep(delay + random.uniform(0, 1.0))


def _call_llm_once(prompt: str, max_tokens: int = MAX_TOKENS, temperature: float = TEMPERATURE) -> str:
    """Generate text with a selected provider, or fail over in auto mode."""
    providers = {
        "deepseek": (DEEPSEEK_API_KEY, DEEPSEEK_MODEL_ID, DEEPSEEK_BASE_URL),
        "requesty": (REQUESTY_API_KEY, REQUESTY_MODEL_ID, REQUESTY_BASE_URL),
        "bedrock": (None, BEDROCK_MODEL_ID, None),
    }
    if LLM_PROVIDER == "auto":
        provider_order = LLM_PROVIDER_ORDER
    elif LLM_PROVIDER in providers:
        provider_order = [LLM_PROVIDER]
    else:
        raise RuntimeError("LLM_PROVIDER must be 'requesty', 'deepseek', 'bedrock', or 'auto'.")

    errors = []
    for provider in provider_order:
        if provider not in providers:
            errors.append(f"Unknown provider '{provider}' in LLM_PROVIDER_ORDER")
            continue
        api_key, model_id, base_url = providers[provider]
        if provider != "bedrock" and not api_key:
            errors.append(f"{provider} key is not configured")
            continue
        try:
            if provider == "bedrock":
                client = boto3.client("bedrock-runtime", region_name=AWS_REGION)
                response = client.converse(
                    modelId=model_id,
                    messages=[{"role": "user", "content": [{"text": prompt}]}],
                    inferenceConfig={
                        "maxTokens": max_tokens,
                        "temperature": temperature,
                        "topP": TOP_P,
                    },
                )
                content = "".join(
                    part.get("text", "")
                    for part in response.get("output", {}).get("message", {}).get("content", [])
                    if isinstance(part, dict)
                ).strip()
                if not content:
                    raise RuntimeError("Bedrock returned an empty response")
                logger.info("LLM request succeeded using %s (%s)", provider, model_id)
                return content

            response = requests.post(
                f"{base_url.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                json={
                    "model": model_id,
                    "messages": [{"role": "user", "content": prompt}],
                    "max_tokens": max_tokens,
                    "temperature": temperature,
                },
                timeout=60,
            )
            response.raise_for_status()
            choices = response.json().get("choices") or []
            if not choices:
                raise RuntimeError("provider returned no completion choices")
            message = choices[0].get("message") or {}
            content = message.get("content") or ""
            if isinstance(content, list):
                content = "".join(part.get("text", "") for part in content if isinstance(part, dict))
            content = str(content).strip()
            if not content:
                raise RuntimeError("provider returned an empty response")
            logger.info("LLM request succeeded using %s (%s)", provider, model_id)
            return content
        except Exception as exc:
            # Do not include request headers or credentials in logs/errors.
            logger.warning("LLM provider %s failed: %s", provider, exc)
            errors.append(f"{provider} failed: {exc}")

    raise LLMUnavailableError("All configured LLM providers failed: " + "; ".join(errors))


call_requesty = call_llm  # Backward-compatible alias for older imports.


_HEADING_LINES = {
    "job description", "description", "about the role", "about the job", "about us",
    "responsibilities", "requirements", "qualifications", "overview", "job summary", "summary",
}


def normalize_skills(skills, limit: int = 20, max_len: int = 60) -> List[str]:
    """Turn whatever the admin typed into a clean list of short skill names.

    Handles comma/semicolon/newline separated lists, bullet characters, and
    "- a - b - c" blobs that were pasted on one line.
    """
    if isinstance(skills, str):
        skills = [skills]
    result: List[str] = []
    seen = set()
    for raw in skills or []:
        if not raw:
            continue
        for part in re.split(r"[\n\r;,•·●▪]+|\s[-–—]\s|^\s*[-–—*]\s+", str(raw)):
            item = part.strip(" \t-–—*•·●▪:.")
            if not item:
                continue
            if len(item) > max_len:
                item = item[: max_len - 1].rstrip() + "…"
            key = item.lower()
            if key in seen:
                continue
            seen.add(key)
            result.append(item)
            if len(result) >= limit:
                return result
    return result


def derive_role(job_role: str, job_description: str, max_len: int = 120) -> str:
    """Pick a short role title. Prefer the explicit role, then a 'Role:' line,
    then the first non-heading line of the description (never the whole JD)."""
    explicit = (job_role or "").strip()
    if explicit:
        return explicit[:max_len]
    text = job_description or ""
    match = re.search(r"(?im)^\s*(?:role|position|job\s*title|title)\s*[:\-–]\s*(.+?)\s*$", text)
    if match:
        return match.group(1).strip()[:max_len]
    for line in text.splitlines():
        cleaned = line.strip(" \t-–—*•#:")
        if cleaned and cleaned.lower() not in _HEADING_LINES:
            return cleaned if len(cleaned) <= max_len else cleaned[: max_len - 1].rstrip() + "…"
    return "the role"


_SECTION_RE = re.compile(
    r"(?im)^[\s*#>\-]*(strengths?|gaps?|focus(?:\s*areas?)?)\s*[:\-–]\s*\**\s*(.*)$"
)


def _split_items(text: str) -> List[str]:
    text = re.sub(r"[\[\]*_`]", "", text or "")
    return [p.strip(" \t-–—•.") for p in re.split(r"[;,]", text) if p.strip(" \t-–—•.")]


def _parse_analysis(analysis: str) -> Dict[str, List[str]]:
    """Parse STRENGTHS/GAPS/FOCUS from either inline lists or bullet lists."""
    sections: Dict[str, List[str]] = {"strengths": [], "gaps": [], "focus": []}
    current = None
    for line in (analysis or "").splitlines():
        heading = _SECTION_RE.match(line)
        if heading:
            name = heading.group(1).lower()
            current = "strengths" if name.startswith("strength") else "gaps" if name.startswith("gap") else "focus"
            sections[current] = _split_items(heading.group(2))
            continue
        if re.match(r"(?i)^[\s*#>\-]*company\s*fit", line):
            current = None
            continue
        bullet = re.match(r"^\s*(?:[-*•]|\d+[.)])\s+(.*\S)\s*$", line)
        if current and bullet:
            sections[current].extend(_split_items(bullet.group(1)) if "," in bullet.group(1) else [bullet.group(1).strip(" .")])
    return sections


def build_context(
    job_description: str,
    required_skills: List[str],
    candidate_resume: str,
    interview_type: str = "technical",
    company_type: str = "startup",
    job_role: str = ""
) -> Dict:
    """
    Analyzes candidate against job requirements and builds interview context.

    Raises LLMUnavailableError if the AI provider fails (no minimal fake context).
    """
    logger.info("Building interview context...")

    skills = normalize_skills(required_skills)
    role = derive_role(job_role, job_description)

    prompt = f"""You are an expert HR analyst. Analyze this candidate for the job.

JOB DESCRIPTION:
{job_description}

REQUIRED SKILLS:
{', '.join(skills)}

CANDIDATE RESUME:
{candidate_resume}

INTERVIEW TYPE: {interview_type}
COMPANY TYPE: {company_type}

Analyze and provide:
1. STRENGTHS: Skills the candidate HAS (be specific)
2. GAPS: Skills the candidate LACKS (be specific)
3. FOCUS AREAS: What to probe in the interview
4. COMPANY FIT: One short line describing how to tailor for {company_type}

Keep response concise and actionable. Format as:
STRENGTHS: [comma separated list]
GAPS: [comma separated list]
FOCUS: [comma separated key areas to explore]"""

    analysis = call_requesty(prompt, max_tokens=768, temperature=0.5)
    parsed = _parse_analysis(analysis)

    context = {
        "role": role,
        "skills_required": skills,
        "candidate_strengths": parsed["strengths"][:5],
        "candidate_gaps": parsed["gaps"][:5],
        "focus_areas": parsed["focus"][:3],
        "interview_type": interview_type,
        "company_type": company_type,
        "job_description": job_description,
        "candidate_resume": candidate_resume,
        "analysis": analysis,
        "created_at": datetime.utcnow().isoformat()
    }

    logger.info(f"Context built: {len(parsed['strengths'])} strengths, {len(parsed['gaps'])} gaps")
    return context
