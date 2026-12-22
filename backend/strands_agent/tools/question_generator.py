"""
Tool: Question Generator
Generates adaptive interview questions based on context and performance
"""

import logging
import re
import uuid
from typing import Dict, List, Optional
from datetime import datetime
from .context_builder import call_llm, LLMUnavailableError
from ..config import LLM_PROVIDER

logger = logging.getLogger(__name__)

MAX_ATTEMPTS = 3
DUPLICATE_THRESHOLD = 0.75

_INTERROGATIVES = {
    "what", "how", "why", "when", "where", "which", "who", "whom", "whose",
    "can", "could", "does", "do", "did", "is", "are", "was", "were",
    "would", "should", "will", "has", "have",
}

_LABEL_PREFIXES = [
    r"(?is)^\s*sure[!,.]?\s*",
    r"(?is)^\s*here(?:'s| is)\s+(?:your|the|a|an)?\s*(?:\w+\s+)?(?:interview\s+)?question\s*\d*\s*[:\-]?\s*",
    r"(?is)^\s*write your interview question\s*:\s*",
    r"(?is)^\s*(?:interview\s+)?question\s*\d*\s*[:\-]\s*",
    r"(?is)^\s*q\s*\d*\s*[:\-]\s*",
]

# A line that starts like this (after the question has begun) is commentary, not part of the question.
_META_LINE_RE = re.compile(
    r"(?i)^\s*[#>*\-\s]*(?:note|notes|answer|explanation|rationale|this question|these questions|"
    r"i hope|i've|i have|let me know|please let me know|thank you|thanks|\(?waiting for|"
    r"is this what|feel free|difficulty\s*:|type\s*:)\b"
)
# Commentary glued onto the end of the question on the same line.
_META_INLINE_RE = re.compile(
    r"(?is)\s+(?:(?:this|that)\s+(?:question|task|problem)\s+(?:assesses|tests|evaluates|checks|is designed)|"
    r"let me know|please let me know|i hope this|feel free to)\b.*$"
)
_META_PAREN_RE = re.compile(r"(?i)\s*\((?:no coding|waiting|note|answer)[^)]*\)\s*$")
_REFUSAL_RE = re.compile(
    r"(?i)\b(i'?m sorry|i cannot|i can'?t (?:help|assist)|as an ai|language model|i am unable|i'm unable)\b"
)
_CODE_SPLIT_RE = re.compile(r"(```.*?```|`[^`\n]*`)", re.S)
# Standalone padding such as "****" or "----" (but not "__init__", "==", "--flag", "**kwargs").
_PADDING_RE = re.compile(r"(?<!\S)[*\-_=]{3,}(?!\S)")


# Words that say nothing about the topic of a question.
_STOPWORDS = set("""
a an the and or of to in on for with without by from as at is are was be been it its this that these those
what which who how why when where do does did can could would should will you your yourself we our i me my
explain describe define tell discuss give provide write implement create concept purpose difference between
importance significance role use used using usage work works working example examples simple basic main key
some any each one two three way ways their they them there here into within about also more most other such
please briefly short code function program question answer help helps mean means meaning type types
""".split())


def _tokens(text: str) -> set:
    return set(re.findall(r"[a-z0-9]+", (text or "").lower()))


def _content_words(text: str) -> List[str]:
    return [w for w in re.findall(r"[a-z0-9]+", (text or "").lower()) if w not in _STOPWORDS and len(w) > 1]


def _bigrams(words: List[str]) -> set:
    return {(a, b) for a, b in zip(words, words[1:])}


def is_duplicate(text: str, asked: List[str], threshold: float = DUPLICATE_THRESHOLD) -> bool:
    """True when `text` is the same as, or a close rephrase of, an already asked question.

    Two checks: overall word overlap, and a shared two-word topic phrase
    (for example "dependency injection") once filler words are removed.
    """
    new = _tokens(text)
    if not new:
        return False
    new_content = _content_words(text)
    new_pairs = _bigrams(new_content)
    for previous in asked or []:
        old = _tokens(previous)
        if not old:
            continue
        if len(new & old) / len(new | old) >= threshold:
            return True
        old_content = _content_words(previous)
        if new_pairs & _bigrams(old_content):
            return True
        a, b = set(new_content), set(old_content)
        if a and b and len(a & b) / len(a | b) >= 0.6:
            return True
    return False


def _clean_prose(segment: str) -> str:
    segment = _PADDING_RE.sub(" ", segment)
    segment = re.sub(r"\*\*(.+?)\*\*", r"\1", segment)  # markdown bold
    segment = re.sub(r"[ \t]{2,}", " ", segment)
    return segment


def _clean_outside_code(text: str) -> str:
    """Apply prose cleanup only to the parts that are not code (fences / inline backticks)."""
    parts = _CODE_SPLIT_RE.split(text)
    for i in range(0, len(parts), 2):  # even indexes are prose, odd are code
        parts[i] = _clean_prose(parts[i])
    return "".join(parts)


def extract_question_text(raw: str, is_coding: bool) -> str:
    """Pull the actual question out of the model's reply without damaging code."""
    text = (raw or "").strip()

    for pattern in _LABEL_PREFIXES:
        text = re.sub(pattern, "", text, count=1)

    kept: List[str] = []
    in_fence = False
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
        if not in_fence and kept and _META_LINE_RE.match(line):
            break  # everything after is commentary
        if not stripped and (not kept or not kept[-1].strip()) and not in_fence:
            continue  # collapse blank runs
        kept.append(line.rstrip())
    text = "\n".join(kept).strip()

    text = _META_PAREN_RE.sub("", text)
    if "```" not in text:
        text = _META_INLINE_RE.sub("", text)

    if not is_coding and "```" not in text and "`" not in text:
        text = re.sub(r"\s*\n\s*", " ", text)  # one-line question

    text = _clean_outside_code(text).strip()

    if len(text) > 1 and text[0] in "\"'“" and text[-1] in "\"'”":
        text = text[1:-1].strip()

    if text and not is_coding and text[-1] not in "?.!:)`":
        first = re.match(r"[A-Za-z']+", text)
        text += "?" if first and first.group(0).lower() in _INTERROGATIVES else "."
    return text


def is_valid_question(text: str) -> bool:
    if not text or len(text) < 15:
        return False
    if _REFUSAL_RE.search(text):
        return False
    stripped = text.strip()
    if (stripped.startswith("<") and stripped.endswith(">")) or (stripped.startswith("[") and stripped.endswith("]")):
        return False
    return True


_PROGRAMMING_WORDS = re.compile(
    r"(?i)\b(python|java|javascript|typescript|c\+\+|c#|golang|rust|ruby|php|kotlin|swift|scala|sql|"
    r"react|angular|vue|node|django|flask|fastapi|spring|html|css|developer|programmer|programming|coding|"
    r"software|backend|frontend|full[- ]?stack|devops|data structures?|algorithms?|api|engineer)\b"
)
_PRACTICAL_TYPES = {"coding", "scenario", "practical", "numerical"}


def is_programming_role(role: str, skills: Optional[List[str]] = None) -> bool:
    """True when the role or skills are about writing software."""
    text = " ".join([role or ""] + [str(s) for s in (skills or [])])
    return bool(_PROGRAMMING_WORDS.search(text))


def effective_question_type(difficulty: str, role: str, skills: Optional[List[str]], index: int, total: int) -> str:
    """Question type decided by the server.

    easy: every question is theory. medium/hard: theory, except the last question, which is
    a small coding task for programming roles and a practical / numerical task otherwise.
    """
    difficulty = (difficulty or "easy").lower()
    if difficulty == "easy" or total < 2 or index < total - 1:
        return "theoretical"
    return "coding" if is_programming_role(role, skills) else "scenario"


def generate_question(
    context: Dict,
    difficulty: str = "medium",
    question_type: str = "technical",
    previous_evaluations: Optional[List[Dict]] = None,
    asked_questions: Optional[List[str]] = None,
    focus_index: Optional[int] = None,
) -> Dict:
    """
    Generates contextual interview question using AI.

    Args:
        context: Interview context from build_context
        difficulty: easy/medium/hard
        question_type: theoretical/coding/technical/behavioral/scenario
        previous_evaluations: previous answer evaluations for adaptation
        asked_questions: text of questions already asked in this session (never repeated)

    Returns:
        Question dictionary with id, text, type, difficulty

    Raises:
        LLMUnavailableError: the AI failed or produced nothing usable (no canned fallback).
    """
    difficulty = (difficulty or "medium").lower()
    logger.info(f"Generating {difficulty} {question_type} question...")

    role = context.get('role', 'Position')
    skills = context.get('skills_required', []) or []
    gaps = context.get('candidate_gaps', []) or []
    focus_areas = context.get('focus_areas', []) or []
    interview_type = context.get('interview_type', 'technical')
    company_type = context.get('company_type', 'startup')
    asked = [q for q in (asked_questions or []) if q]

    company_type_guidance = {
        'mnc': 'Use enterprise-scale scenarios, cross-team collaboration, reliability, and process maturity expectations.',
        'startup': 'Use speed-of-execution, ownership, ambiguity handling, and pragmatic trade-off expectations.',
    }
    company_focus = company_type_guidance.get(
        company_type, 'Balance execution, communication, and role-relevant technical depth.'
    )

    performance_context = ""
    if previous_evaluations:
        last_eval = previous_evaluations[-1]
        avg_score = sum(e.get('score', 5) for e in previous_evaluations) / len(previous_evaluations)
        performance_context = f"\n\nPREVIOUS PERFORMANCE: {len(previous_evaluations)} questions asked, average score {avg_score:.1f}/10"
        if last_eval.get('score', 5) < 5:
            performance_context += "\nLast answer was weak - consider asking follow-up or easier question."
        elif last_eval.get('score', 5) >= 8:
            performance_context += "\nLast answer was strong - candidate is ready for harder questions."

    difficulty_guidance = {
        'easy': (
            'VERY EASY, for a fresher. Ask about ONE basic idea in one short sentence, in everyday words. '
            'It must be answerable in 2-3 spoken sentences. No multi-part questions, no "and why/how" add-ons, '
            'no tools-specific trivia, no scenarios, no code.'
        ),
        'medium': 'Moderate difficulty. Requires solid working knowledge and some detail.',
        'hard': 'Challenging. Requires deep expertise, trade-offs, and real-world experience.',
    }
    diff_note = difficulty_guidance.get(difficulty, difficulty_guidance['medium'])

    qtype = (question_type or 'theoretical').lower()
    if difficulty == 'easy' and qtype in _PRACTICAL_TYPES:
        qtype = 'theoretical'  # easy interviews are theory only
    if qtype == 'coding' and not is_programming_role(role, skills):
        qtype = 'scenario'  # non-programming roles get a practical task instead of code
    question_type = qtype
    is_coding = qtype == 'coding'
    if is_coding:
        type_note = (
            'This must be a SMALL CODING task. Ask the candidate to write a short function '
            '(about 3-8 lines) that solves one simple, self-contained problem relevant to the role. '
            'State the task clearly in one or two sentences.'
        )
    elif qtype == 'behavioral':
        type_note = (
            'This must be a BEHAVIORAL question about the candidate\'s past experience '
            '(for example teamwork, conflict, ownership). No coding.'
        )
    elif qtype == 'scenario':
        type_note = (
            'This must be a PRACTICAL question for this role: a short realistic task, scenario or simple '
            'numerical / calculation problem, and ask how the candidate would do it. No coding.'
        )
    else:
        type_note = (
            'This must be a THEORETICAL / CONCEPTUAL question. Ask the candidate to '
            'EXPLAIN or DESCRIBE a concept in their own words. Do NOT ask them to write '
            'any code. No coding, no "implement this" - explanation only.'
        )
        if difficulty == 'easy':
            type_note += (
                ' Keep it to ONE plain question such as "What is X?" or "What does X do?". '
                'Do not add a second part like "and why is it important" or "and how is it used".'
            )

    avoid_block = ""
    if asked:
        recent = [q.strip().replace("\n", " ")[:160] for q in asked[-12:]]
        avoid_block = (
            "\n\nALREADY ASKED in this interview. Do NOT repeat or rephrase any of these, "
            "and pick a different concept:\n" + "\n".join(f"- {q}" for q in recent)
        )

    def build_prompt(focus_skill: Optional[str]) -> str:
        focus_line = f"\nFOCUS THIS QUESTION ON: {focus_skill}" if focus_skill else ""
        return f"""You are an expert interviewer conducting a {interview_type} interview.

ROLE: {role}
REQUIRED SKILLS: {', '.join(skills)}
CANDIDATE GAPS: {', '.join(gaps) if gaps else 'None identified'}
FOCUS AREAS: {', '.join(focus_areas) if focus_areas else 'General assessment'}{performance_context}
COMPANY TYPE: {company_type}{focus_line}

DIFFICULTY: {difficulty.upper()} - {diff_note}
QUESTION TYPE: {type_note}{avoid_block}

Generate ONE interview question following the DIFFICULTY and QUESTION TYPE rules above.
- Make it relevant to the role and required skills
- Be direct and clear, one question only
- Keep it concise

Return ONLY the question text, nothing else."""

    duplicate_candidate: Optional[str] = None
    last_problem = "no usable output"
    question_text: Optional[str] = None

    for attempt in range(MAX_ATTEMPTS):
        base_index = focus_index if focus_index is not None else len(asked)
        focus_skill = skills[(base_index + attempt) % len(skills)] if skills else None
        raw = call_llm(
            build_prompt(focus_skill),
            max_tokens=768 if is_coding else 512,
            temperature=0.8 if attempt == 0 else 0.95,
        )
        text = extract_question_text(raw, is_coding)
        if not is_valid_question(text):
            last_problem = "model output was not a valid question"
            logger.warning("Question attempt %d rejected (invalid): %r", attempt + 1, (raw or "")[:120])
            continue
        if is_duplicate(text, asked):
            last_problem = "model repeated an earlier question"
            duplicate_candidate = duplicate_candidate or text
            logger.warning("Question attempt %d rejected (duplicate)", attempt + 1)
            continue
        question_text = text
        break

    if question_text is None:
        if duplicate_candidate:
            # A valid but repeated question is better than failing the interview; flag it.
            logger.warning("Using a near-duplicate question after %d attempts", MAX_ATTEMPTS)
            question_text = duplicate_candidate
        else:
            raise LLMUnavailableError(f"Could not generate a valid question ({last_problem}).")

    question = {
        "id": str(uuid.uuid4()),
        "question": question_text,
        "text": question_text,  # alias for frontend/results compatibility
        "type": question_type,
        "difficulty": difficulty,
        "generated_at": datetime.utcnow().isoformat(),
        "context_role": role,
        "company_type": company_type,
        "generation_source": LLM_PROVIDER
    }

    logger.info(f"Question generated: {question['id'][:8]}...")
    return question
