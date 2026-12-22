from fastapi import FastAPI, APIRouter, WebSocket, WebSocketDisconnect, HTTPException, Body
from fastapi.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import ReturnDocument
from pydantic import BaseModel, Field, field_validator
from typing import List, Dict, Any, Optional
from datetime import datetime, timezone
from pathlib import Path
from dotenv import load_dotenv
import os
import logging
import uuid
import json
import asyncio

# Load .env FIRST before any checks
ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')
FRONTEND_DIR = ROOT_DIR.parent / 'frontend'
INTEL_PACKET_FILE = FRONTEND_DIR / 'intel storage'

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# Import modular Strands agent
from strands_agent import get_agent, get_agent_info
from strands_agent.tools.context_builder import LLMUnavailableError, normalize_skills
from strands_agent.tools.question_generator import is_duplicate as is_duplicate_question, effective_question_type
from strands_agent.tools.speech_analyzer import get_speech_analyzer, analyze_transcript

logger.info("Using Modular Strands Interview Agent")
intel_file_lock = asyncio.Lock()

# Shown to clients instead of internal exception text (details go to the server log).
INTERNAL_ERROR_MESSAGE = "Something went wrong on our side. Please try again."

# How many preview questions are generated at the same time.
# Kept low because the LLM provider rate-limits bursts (HTTP 429).
PREVIEW_CONCURRENCY = max(1, int(os.environ.get("PREVIEW_CONCURRENCY", "2")))


async def append_intel_packet(packet: Dict[str, Any], source: str) -> None:
    """Append one intel packet as a JSONL line for offline accuracy review."""
    record = {
        "source": source,
        "received_at": datetime.now(timezone.utc).isoformat(),
        "packet": packet,
    }

    line = json.dumps(record, ensure_ascii=True)
    try:
        async with intel_file_lock:
            def _append_line() -> None:
                with open(INTEL_PACKET_FILE, 'a', encoding='utf-8') as f:
                    f.write(line + "\n")

            await asyncio.to_thread(_append_line)
    except Exception as e:
        logger.warning(f"Intel packet write failed: {e}")

# MongoDB connection
mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

# Collections
interviews_collection = db.interviews
sessions_collection = db.sessions

# Create the main app
app = FastAPI(title="AI Interview Agent API", version="1.0.0")

# Create API router with /api prefix
api_router = APIRouter(prefix="/api")

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', '*').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)


# ====================
# PYDANTIC MODELS
# ====================

def _clean_skill_list(skills: List[str]) -> List[str]:
    """Split pasted blobs ("- a - b, c") into short skills; keep at most 20."""
    normalized = normalize_skills(skills, limit=20)
    if not normalized:
        raise ValueError("required_skills must contain at least one skill")
    return normalized


class InterviewStartRequest(BaseModel):
    """Request to start a new interview"""
    job_description: str
    required_skills: List[str]
    candidate_resume: str
    interview_type: str = "technical"
    company_type: str = "startup"
    candidate_name: Optional[str] = None
    # Optional session settings (the interview page reads these back from the session)
    job_role: Optional[str] = Field(default=None, max_length=120)
    question_count: int = Field(default=5, ge=1, le=20)
    duration_minutes: int = Field(default=30, ge=5, le=180)
    difficulty: str = "easy"

    @field_validator("job_description")
    @classmethod
    def validate_job_description(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 20:
            raise ValueError("job_description must be at least 20 characters")
        return cleaned

    @field_validator("required_skills")
    @classmethod
    def validate_required_skills(cls, skills: List[str]) -> List[str]:
        return _clean_skill_list(skills)

    @field_validator("difficulty")
    @classmethod
    def validate_difficulty(cls, value: str) -> str:
        normalized = (value or "").strip().lower()
        if normalized not in {"easy", "medium", "hard"}:
            raise ValueError("difficulty must be easy, medium or hard")
        return normalized

    @field_validator("company_type")
    @classmethod
    def validate_company_type(cls, value: str) -> str:
        normalized = value.strip().lower()
        if normalized not in {"mnc", "startup"}:
            raise ValueError("company_type must be either 'mnc' or 'startup'")
        return normalized


class InterviewPreviewRequest(BaseModel):
    """Request to preview generated interview questions"""
    job_description: str
    required_skills: List[str]
    interview_type: str = "technical"
    company_type: str = "startup"
    question_count: int = Field(default=5, ge=1, le=20)
    difficulty: str = "medium"
    candidate_resume: Optional[str] = "Not provided yet"
    job_role: Optional[str] = Field(default=None, max_length=120)

    @field_validator("job_description")
    @classmethod
    def validate_job_description(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 20:
            raise ValueError("job_description must be at least 20 characters")
        return cleaned

    @field_validator("required_skills")
    @classmethod
    def validate_required_skills(cls, skills: List[str]) -> List[str]:
        return _clean_skill_list(skills)

    @field_validator("company_type")
    @classmethod
    def validate_company_type(cls, value: str) -> str:
        normalized = value.strip().lower()
        if normalized not in {"mnc", "startup"}:
            raise ValueError("company_type must be either 'mnc' or 'startup'")
        return normalized


class QuestionRequest(BaseModel):
    """Request to generate a question"""
    session_id: str
    difficulty: Optional[str] = "medium"
    question_type: Optional[str] = "technical"
    candidate_name: Optional[str] = None
    # Admin pre-generation: store the question for later instead of serving it now.
    pregenerate: bool = False


class AnswerSubmission(BaseModel):
    """Candidate's answer submission"""
    session_id: str
    question_id: str
    answer_text: str = Field(max_length=8000)
    audio_base64: Optional[str] = None


class BehaviorMetrics(BaseModel):
    """Behavior metrics from frontend"""
    session_id: str
    eye_contact: float = Field(ge=0, le=1)
    attention_score: float = Field(ge=0, le=1)
    additional_metrics: Optional[Dict[str, float]] = None


class DecisionRequest(BaseModel):
    """Request to make final decision"""
    session_id: str
    terminated: bool = False
    completed: bool = True
    termination_reason: Optional[str] = None
    violation_count: Optional[int] = 0


class LoginRequest(BaseModel):
    """User login request"""
    email: str
    password: str
    user_type: str  # 'candidate' or 'admin'


class LoginResponse(BaseModel):
    """Login response with token"""
    status: str
    token: str
    user_type: str
    email: str


class InterviewSession(BaseModel):
    """Interview session data"""
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    candidate_name: Optional[str] = None
    context: Dict[str, Any]
    questions: List[Dict[str, Any]] = []
    evaluations: List[Dict[str, Any]] = []
    behavior_analysis: Optional[Dict[str, Any]] = None
    final_decision: Optional[Dict[str, Any]] = None
    settings: Dict[str, Any] = {}  # question_count, duration_minutes, difficulty
    status: str = "in_progress"  # in_progress, completed, terminated, incomplete
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


def _normalize_interview_type(raw_type: str) -> str:
    """Map legacy interview types to supported generator types."""
    type_value = (raw_type or "technical").strip().lower()
    if type_value == "hr":
        return "behavioral"
    if type_value not in {"technical", "behavioral", "scenario"}:
        return "technical"
    return type_value


# ====================
# REST API ENDPOINTS
# ====================

@app.get("/")
async def app_root():
    """Top-level health check endpoint."""
    return {
        "message": "AI Interview Agent API",
        "status": "running",
        "version": "1.0.0",
        "docs": "/docs",
        "api_root": "/api"
    }

@api_router.get("/")
async def root():
    """Health check endpoint"""
    return {
        "message": "AI Interview Agent API",
        "status": "running",
        "version": "1.0.0"
    }


@api_router.get("/agent/info")
async def agent_info():
    """Get information about the interviewer agent"""
    return get_agent_info()


# ====================
# SESSION HELPERS
# ====================

LLM_UNAVAILABLE_MESSAGE = "The AI service is temporarily unavailable. Please try again in a moment."
_VALID_DIFFICULTIES = {"easy", "medium", "hard"}
_answers_in_flight: set = set()  # (session_id, question_id) currently being evaluated


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _ai_unavailable(exc: Exception) -> HTTPException:
    """Map an AI failure to a clear 502 (never to canned content or a fake score)."""
    logger.error(f"AI unavailable: {exc}")
    return HTTPException(status_code=502, detail=LLM_UNAVAILABLE_MESSAGE)


async def _load_session(session_id: str) -> Dict[str, Any]:
    session_doc = await sessions_collection.find_one({"id": session_id})
    if not session_doc:
        raise HTTPException(status_code=404, detail="Session not found")
    return session_doc


def _ensure_active(session_doc: Dict[str, Any]) -> None:
    """Completed, terminated and ended-early interviews are read-only."""
    status = session_doc.get("status") or "in_progress"
    if status != "in_progress":
        raise HTTPException(
            status_code=409,
            detail=f"This interview is already {status} and can no longer be changed.",
        )


def _question_text(question: Dict[str, Any]) -> str:
    return question.get("text") or question.get("question") or ""


async def _generate_for_session(
    session_id: str,
    difficulty: Optional[str],
    question_type: Optional[str],
    candidate_name: Optional[str] = None,
    pregenerate: bool = False,
) -> Dict[str, Any]:
    """Serve the next question of the interview. All state comes from MongoDB.

    Questions pre-generated by the admin are served first, in order. A new question is
    generated only when none is left. An interview never asks more than its question count.
    """
    session_doc = await _load_session(session_id)
    _ensure_active(session_doc)

    # Persist the candidate's entered name as soon as they join, even if AI generation fails.
    if candidate_name and candidate_name.strip():
        await sessions_collection.update_one(
            {"id": session_id, "status": "in_progress"},
            {"$set": {
                "candidate_name": candidate_name.strip(),
                "candidate_name_source": "candidate",
                "updated_at": _now(),
            }},
        )

    context = session_doc.get("context") or {}
    if not context.get("skills_required"):
        raise HTTPException(status_code=409, detail="This session has no interview context.")

    settings = session_doc.get("settings") or {}
    # The session's own difficulty decides (the client value is only a fallback for old sessions).
    difficulty = (settings.get("difficulty") or difficulty or "medium").lower()
    if difficulty not in _VALID_DIFFICULTIES:
        difficulty = "medium"
    try:
        total = int(settings.get("question_count") or 0)
    except (TypeError, ValueError):
        total = 0

    questions = [q for q in (session_doc.get("questions") or []) if isinstance(q, dict)]
    asked_count = sum(1 for q in questions if q.get("asked") is True)
    stored_unasked = [q for q in questions if q.get("asked") is False]

    if pregenerate:
        planned = asked_count + len(stored_unasked)
        if total and planned >= total:
            raise HTTPException(status_code=409, detail="All questions for this interview are already prepared.")
        index = planned
    else:
        if total and asked_count >= total:
            raise HTTPException(status_code=409, detail="All questions for this interview have been asked.")
        # Serve the next pre-generated question (atomic, so two requests never get the same one).
        for candidate in stored_unasked:
            now = _now()
            served = await sessions_collection.update_one(
                {"id": session_id, "status": "in_progress",
                 "questions": {"$elemMatch": {"id": candidate.get("id"), "asked": False}}},
                {"$set": {"questions.$.asked": True, "questions.$.asked_at": now, "updated_at": now}},
            )
            if served.modified_count:
                logger.info(f"Serving pre-generated question: {candidate.get('id')}")
                return {**candidate, "asked": True, "asked_at": now}
        index = asked_count

    question_type = (
        effective_question_type(difficulty, context.get("role", ""), context.get("skills_required"), index, total)
        if total else (question_type or "theoretical")
    )

    asked = [_question_text(q) for q in questions]
    evaluations = session_doc.get("evaluations") or []

    try:
        question = await asyncio.to_thread(
            get_agent().generate_question,
            context=context,
            difficulty=difficulty,
            question_type=question_type,
            session_id=session_id,
            previous_evaluations=evaluations,
            asked_questions=asked,
        )
    except LLMUnavailableError as exc:
        raise _ai_unavailable(exc)

    question["asked"] = not pregenerate
    if not pregenerate:
        question["asked_at"] = _now()

    result = await sessions_collection.update_one(
        {"id": session_id, "status": "in_progress"},
        {"$push": {"questions": question}, "$set": {"updated_at": _now()}},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=409, detail="This interview has already ended.")
    logger.info(f"Question generated: {question['id']}")
    return question


async def _evaluate_for_session(session_id: str, question_id: str, answer_text: str) -> Dict[str, Any]:
    """Score one answer exactly once. All state comes from MongoDB."""
    session_doc = await _load_session(session_id)
    _ensure_active(session_doc)

    question = next(
        (q for q in (session_doc.get("questions") or []) if isinstance(q, dict) and q.get("id") == question_id),
        None,
    )
    if not question:
        raise HTTPException(status_code=404, detail="Question not found")

    if any(e.get("question_id") == question_id for e in (session_doc.get("evaluations") or [])):
        raise HTTPException(status_code=409, detail="This question has already been answered.")

    key = (session_id, question_id)
    if key in _answers_in_flight:
        raise HTTPException(status_code=409, detail="This answer is already being evaluated.")
    _answers_in_flight.add(key)
    try:
        try:
            evaluation = await asyncio.to_thread(
                get_agent().evaluate_answer,
                question=question,
                answer=answer_text,
                context=session_doc.get("context") or {},
                session_id=session_id,
            )
        except LLMUnavailableError as exc:
            raise _ai_unavailable(exc)

        # The submitted answer is the browser's speech transcript: record speech flags
        # (outside-help phrases, filler words) for the interviewer. They do not affect the score.
        evaluation["speech_analysis"] = analyze_transcript(answer_text)

        # Atomic: only stored if the interview is still open and this question has no score yet.
        result = await sessions_collection.update_one(
            {"id": session_id, "status": "in_progress", "evaluations.question_id": {"$ne": question_id}},
            {"$push": {"evaluations": evaluation}, "$set": {"updated_at": _now()}},
        )
        if result.matched_count == 0:
            raise HTTPException(status_code=409, detail="This question was already answered or the interview has ended.")
        logger.info(f"Answer evaluated: {evaluation['score']}/10")
        return evaluation
    finally:
        _answers_in_flight.discard(key)


# ====================
# INTERVIEW ENDPOINTS
# ====================

@api_router.post("/interview/start")
async def start_interview(request: InterviewStartRequest):
    """Start a new interview session with autonomous agent"""
    try:
        logger.info(f"Starting interview: {request.job_description[:50]}")

        session = InterviewSession(
            candidate_name=request.candidate_name,
            context={},  # Will be filled by agent
            settings={
                "question_count": request.question_count,
                "duration_minutes": request.duration_minutes,
                "difficulty": request.difficulty,
            },
        )

        context = await asyncio.to_thread(
            get_agent().build_context,
            job_description=request.job_description,
            required_skills=request.required_skills,
            candidate_resume=request.candidate_resume,
            interview_type=request.interview_type,
            company_type=request.company_type,
            session_id=session.id,
            job_role=request.job_role or "",
        )
        session.context = context

        session_dict = session.model_dump()
        if request.candidate_name:
            session_dict["candidate_name_source"] = "candidate"
        session_dict['created_at'] = session_dict['created_at'].isoformat()
        session_dict['updated_at'] = session_dict['updated_at'].isoformat()

        await sessions_collection.insert_one(session_dict)
        logger.info(f"Session created: {session.id}")

        return {
            "session_id": session.id,
            "context": context,
            "settings": session.settings,
            "status": "ready",
            "message": "Modular Strands agent ready. Questions generated in real-time.",
            "agent_type": "Strands Modular Agent",
            "company_type": request.company_type
        }
    except HTTPException:
        raise
    except LLMUnavailableError as exc:
        raise _ai_unavailable(exc)
    except Exception as e:
        logger.error(f"Error starting interview: {e}")
        raise HTTPException(status_code=500, detail=INTERNAL_ERROR_MESSAGE)


@api_router.post("/interview/preview")
async def preview_questions(request: InterviewPreviewRequest):
    """Preview dynamically generated questions before creating a session."""
    try:
        logger.info(
            "Preview request received (company_type=%s, question_count=%s)",
            request.company_type,
            request.question_count,
        )

        normalized_type = _normalize_interview_type(request.interview_type)
        preview_session_id = f"preview-{uuid.uuid4()}"
        agent = get_agent()

        preview_context = await asyncio.to_thread(
            agent.build_context,
            job_description=request.job_description,
            required_skills=request.required_skills,
            candidate_resume=request.candidate_resume or "Not provided yet",
            interview_type=normalized_type,
            company_type=request.company_type,
            session_id=preview_session_id,
            job_role=request.job_role or "",
        )

        # Generate all questions in parallel (each one focused on a different skill),
        # then regenerate any that came out as duplicates of an earlier one.
        semaphore = asyncio.Semaphore(PREVIEW_CONCURRENCY)

        async def generate_one(index: int, asked_list: List[str]) -> Dict[str, Any]:
            async with semaphore:
                return await asyncio.to_thread(
                    agent.generate_question,
                    context=preview_context,
                    difficulty=request.difficulty,
                    question_type=normalized_type,
                    session_id=preview_session_id,
                    asked_questions=asked_list,
                    focus_index=index,
                )

        drafts = await asyncio.gather(
            *(generate_one(i, []) for i in range(request.question_count)),
            return_exceptions=True,
        )

        generated_questions: List[Dict[str, Any]] = []
        asked: List[str] = []
        for index, draft in enumerate(drafts):
            # A rate-limited or failed parallel call is retried on its own; duplicates are regenerated.
            if isinstance(draft, BaseException) or is_duplicate_question(_question_text(draft), asked):
                draft = await generate_one(index, list(asked))
            generated_questions.append(draft)
            asked.append(_question_text(draft))

        return {
            "status": "ok",
            "generation_source": "configured_provider",
            "company_type": request.company_type,
            "interview_type": normalized_type,
            "question_count": request.question_count,
            "questions": generated_questions,
            "context_summary": {
                "role": preview_context.get("role"),
                "focus_areas": preview_context.get("focus_areas", []),
                "candidate_gaps": preview_context.get("candidate_gaps", []),
            }
        }
    except HTTPException:
        raise
    except LLMUnavailableError as exc:
        raise _ai_unavailable(exc)
    except Exception as e:
        logger.error(f"Error generating preview questions: {e}")
        raise HTTPException(status_code=500, detail=INTERNAL_ERROR_MESSAGE)


@api_router.post("/interview/question")
async def generate_question(request: QuestionRequest):
    """Generate next question using autonomous agent"""
    try:
        logger.info(f"Generating question for session: {request.session_id}")
        question = await _generate_for_session(
            request.session_id, request.difficulty, request.question_type, request.candidate_name,
            pregenerate=request.pregenerate,
        )
        return {"question": question, "session_id": request.session_id}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error generating question: {e}")
        raise HTTPException(status_code=500, detail=INTERNAL_ERROR_MESSAGE)


@api_router.post("/interview/answer")
async def submit_answer(answer: AnswerSubmission):
    """Submit and evaluate answer using autonomous agent (each question is scored once)"""
    try:
        logger.info(f"Evaluating answer for session: {answer.session_id}")
        evaluation = await _evaluate_for_session(answer.session_id, answer.question_id, answer.answer_text)
        return {"evaluation": evaluation, "session_id": answer.session_id}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error evaluating answer: {e}")
        raise HTTPException(status_code=500, detail=INTERNAL_ERROR_MESSAGE)


@api_router.post("/interview/behavior")
async def analyze_behavior(metrics: BehaviorMetrics):
    """Analyze candidate behavior using autonomous agent"""
    try:
        logger.info(f"Analyzing behavior for session: {metrics.session_id}")

        session_doc = await _load_session(metrics.session_id)
        _ensure_active(session_doc)

        # Mirror behavior payload to intel capture file for calibration review.
        await append_intel_packet(
            {
                "session_id": metrics.session_id,
                "eye_contact": metrics.eye_contact,
                "attention_score": metrics.attention_score,
                "additional_metrics": metrics.additional_metrics or {},
            },
            source="rest_behavior"
        )

        # Accumulate every sample, then score the running average (earlier samples are not overwritten).
        updated = await sessions_collection.find_one_and_update(
            {"id": metrics.session_id, "status": "in_progress"},
            {"$inc": {
                "behavior_samples.count": 1,
                "behavior_samples.eye_contact_sum": float(metrics.eye_contact),
                "behavior_samples.attention_sum": float(metrics.attention_score),
            }},
            projection={"behavior_samples": 1},
            return_document=ReturnDocument.AFTER,
        )
        if not updated:
            raise HTTPException(status_code=409, detail="This interview has already ended.")
        samples = updated.get("behavior_samples") or {}
        count = max(1, int(samples.get("count") or 1))

        analysis = get_agent().analyze_behavior(
            eye_contact=samples.get("eye_contact_sum", metrics.eye_contact) / count,
            attention_score=samples.get("attention_sum", metrics.attention_score) / count,
            session_id=metrics.session_id
        )
        analysis["sample_count"] = count

        await sessions_collection.update_one(
            {"id": metrics.session_id, "status": "in_progress"},
            {"$set": {"behavior_analysis": analysis, "updated_at": _now()}}
        )

        logger.info(f"Behavior analyzed: Score {analysis['behavior_score']}/10")
        return {"analysis": analysis, "session_id": metrics.session_id}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error analyzing behavior: {e}")
        raise HTTPException(status_code=500, detail=INTERNAL_ERROR_MESSAGE)


@api_router.post("/interview/intel")
async def ingest_intel_packet(packet: Dict[str, Any] = Body(...)):
    """Capture a raw intel packet via REST as fallback when WS is unavailable."""
    try:
        await append_intel_packet(packet, source="rest_intel")
        return {
            "status": "ok",
            "seq": packet.get("seq"),
            "session_id": packet.get("session_id")
        }
    except Exception as e:
        logger.error(f"Error ingesting intel packet: {e}")
        raise HTTPException(status_code=500, detail=INTERNAL_ERROR_MESSAGE)


@api_router.post("/interview/decision")
async def make_final_decision(request: DecisionRequest):
    """Make the final decision. A session is finalized once; later calls never overwrite it."""
    try:
        logger.info(f"Making decision for session: {request.session_id}")

        session_doc = await _load_session(request.session_id)

        # Already finalized (completed / terminated / incomplete): return what was stored.
        if (session_doc.get("status") or "in_progress") != "in_progress":
            return {
                "decision": session_doc.get("final_decision") or {},
                "session_id": request.session_id,
                "already_finalized": True,
            }

        evaluations = session_doc.get('evaluations') or []
        behavior_analysis = session_doc.get('behavior_analysis') or {}
        context = session_doc.get('context') or {}
        violation_count = max(0, min(int(request.violation_count or 0), 99))
        # Record warnings for every outcome, so HR sees them even when the interview was completed.
        extra_fields: Dict[str, Any] = {"proctoring": {"terminated": False, "violation_count": violation_count}}

        if request.terminated:
            # Proctoring termination: disqualified regardless of how many questions were answered.
            answered = len(evaluations)
            avg = (sum(e.get('score', 0) for e in evaluations) / answered) if answered else 0
            reason = (request.termination_reason or "Proctoring violations")[:200]
            decision_result = {
                "decision": "Disqualified",
                "final_score": round(avg, 1),
                "summary": (
                    f"Interview terminated due to proctoring violations "
                    f"({violation_count} warnings). "
                    f"Candidate answered {answered} question(s) before termination."
                ),
                "disqualified": True,
                "termination_reason": reason,
                "violation_count": violation_count,
            }
            new_status = "terminated"
            extra_fields["proctoring"] = {"terminated": True, "reason": reason, "violation_count": violation_count}
        elif not evaluations:
            decision_result = {
                "decision": "Incomplete",
                "final_score": 0,
                "summary": "The interview ended before any questions were answered.",
            }
            new_status = "incomplete"
        elif not request.completed:
            decision_result = {
                "decision": "Incomplete",
                "final_score": round(sum(e.get("score", 0) for e in evaluations) / len(evaluations), 1),
                "summary": f"The candidate ended the interview early after answering {len(evaluations)} question(s).",
            }
            new_status = "incomplete"
        else:
            try:
                decision_result = await asyncio.to_thread(
                    get_agent().make_decision,
                    behavior_analysis=behavior_analysis,
                    context=context,
                    evaluations=evaluations,
                    session_id=request.session_id,
                )
            except LLMUnavailableError as exc:
                raise _ai_unavailable(exc)
            new_status = "completed"

        # Speech flags from the answer transcripts, for the interviewer (not part of the score).
        speech_flags: Dict[str, int] = {}
        for e in evaluations:
            for flag in ((e.get("speech_analysis") or {}).get("suspicious_flags") or []):
                speech_flags[flag] = speech_flags.get(flag, 0) + 1
        decision_result["speech_flags"] = speech_flags

        # Atomic write-once: only succeeds while the interview is still open.
        result = await sessions_collection.update_one(
            {"id": request.session_id, "status": "in_progress"},
            {"$set": {"final_decision": decision_result, "status": new_status, "updated_at": _now(), **extra_fields}},
        )
        if result.matched_count == 0:
            latest = await _load_session(request.session_id)
            return {
                "decision": latest.get("final_decision") or {},
                "session_id": request.session_id,
                "already_finalized": True,
            }

        logger.info(f"Decision made: {decision_result.get('decision')} (Score: {decision_result.get('final_score')}/10)")
        return {"decision": decision_result, "session_id": request.session_id}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error making decision: {e}")
        raise HTTPException(status_code=500, detail=INTERNAL_ERROR_MESSAGE)


@api_router.get("/interview/session/{session_id}")
async def get_session(session_id: str):
    """Get complete interview session data"""
    session_doc = await sessions_collection.find_one({"id": session_id}, {"_id": 0})
    if not session_doc:
        raise HTTPException(status_code=404, detail="Session not found")
    return session_doc


@api_router.get("/interview/results/{session_id}")
async def get_interview_results(session_id: str):
    """Formatted results. Every number comes from stored data; missing data is null, never invented."""
    try:
        session_doc = await sessions_collection.find_one({"id": session_id}, {"_id": 0})
        if not session_doc:
            raise HTTPException(status_code=404, detail="Session not found")

        evaluations = session_doc.get('evaluations') or []
        behavior_analysis = session_doc.get('behavior_analysis') or {}
        final_decision = session_doc.get('final_decision') or {}
        questions = session_doc.get('questions') or []

        scores = [e.get('score') for e in evaluations if isinstance(e.get('score'), (int, float))]
        technical_score = round(sum(scores) / len(scores), 1) if scores else None

        behavior_value = behavior_analysis.get('behavior_score')
        behavioral_score = round(float(behavior_value), 1) if isinstance(behavior_value, (int, float)) else None

        final_value = final_decision.get('final_score')
        overall_score = round(float(final_value), 1) if isinstance(final_value, (int, float)) else technical_score

        q_text_by_id = {q.get('id'): _question_text(q) or 'Question' for q in questions if isinstance(q, dict)}

        question_evaluations = []
        for e in evaluations:
            qref = e.get('question')
            q_text = _question_text(qref) if isinstance(qref, dict) else q_text_by_id.get(e.get('question_id'), 'Question')
            question_evaluations.append({
                'question': q_text or 'Question',
                'score': e.get('score'),
                'feedback': e.get('feedback', '')
            })

        strengths = final_decision.get('strengths') or []
        improvements = final_decision.get('improvements') or final_decision.get('weaknesses') or []
        feedback = final_decision.get('summary') or final_decision.get('feedback') or ''

        return {
            "session_id": session_id,
            "status": session_doc.get('status') or 'in_progress',
            "overall_score": overall_score,
            "technical_score": technical_score,
            "behavioral_score": behavioral_score,
            "questions_answered": len(evaluations),
            "strengths": strengths[:4],
            "improvements": improvements[:4],
            "feedback": feedback if isinstance(feedback, str) else '',
            "question_evaluations": question_evaluations,
            "decision": final_decision.get('decision'),
            "final_score": overall_score,
            "disqualified": bool(final_decision.get('disqualified')),
            "violation_count": final_decision.get('violation_count'),
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting interview results: {e}")
        raise HTTPException(status_code=500, detail=INTERNAL_ERROR_MESSAGE)


@api_router.get("/interview/sessions")
async def list_sessions(limit: int = 10):
    """List recent interview sessions"""
    limit = max(1, min(int(limit or 10), 200))
    sessions = await sessions_collection.find({}, {"_id": 0}).sort("created_at", -1).limit(limit).to_list(limit)
    return {"sessions": sessions, "total": len(sessions)}


_STAT_STATUSES = ["in_progress", "completed", "terminated", "incomplete"]
_STAT_DECISIONS = ["Shortlisted", "Maybe", "Rejected", "Disqualified", "Incomplete"]


@api_router.get("/interview/stats")
async def interview_stats():
    """Real counts over ALL stored sessions for the admin dashboard (no invented numbers)."""
    try:
        pipeline = [{"$facet": {
            "total": [{"$count": "n"}],
            "by_status": [{"$group": {"_id": {"$ifNull": ["$status", "in_progress"]}, "n": {"$sum": 1}}}],
            "by_decision": [
                {"$match": {"final_decision.decision": {"$type": "string"}}},
                {"$group": {"_id": "$final_decision.decision", "n": {"$sum": 1}}},
            ],
            "average": [
                {"$match": {"final_decision.final_score": {"$type": "number"},
                            "final_decision.decision": {"$in": ["Shortlisted", "Maybe", "Rejected"]}}},
                {"$group": {"_id": None, "avg": {"$avg": "$final_decision.final_score"}}},
            ],
        }}]
        facet = (await sessions_collection.aggregate(pipeline).to_list(1) or [{}])[0]

        by_status = {s: 0 for s in _STAT_STATUSES}
        for row in facet.get("by_status", []):
            by_status[str(row["_id"])] = row["n"]
        by_decision = {d: 0 for d in _STAT_DECISIONS}
        for row in facet.get("by_decision", []):
            by_decision[str(row["_id"])] = row["n"]
        avg_rows = facet.get("average") or []
        average = round(avg_rows[0]["avg"], 1) if avg_rows and avg_rows[0].get("avg") is not None else None

        projection = {"_id": 0, "id": 1, "candidate_name": 1, "candidate_name_source": 1, "context.role": 1,
                      "status": 1, "final_decision.final_score": 1, "final_decision.decision": 1,
                      "created_at": 1, "updated_at": 1}
        recent_docs = await sessions_collection.find({}, projection).sort("created_at", -1).limit(8).to_list(8)
        recent = [{
            "id": d.get("id"),
            "candidate_name": d.get("candidate_name"),
            "candidate_name_source": d.get("candidate_name_source"),
            "role": (d.get("context") or {}).get("role"),
            "status": d.get("status") or "in_progress",
            "final_score": (d.get("final_decision") or {}).get("final_score"),
            "decision": (d.get("final_decision") or {}).get("decision"),
            "created_at": d.get("created_at"),
            "updated_at": d.get("updated_at"),
        } for d in recent_docs]

        total_rows = facet.get("total") or []
        return {
            "total": total_rows[0]["n"] if total_rows else 0,
            "by_status": by_status,
            "by_decision": by_decision,
            "average_final_score": average,
            "recent": recent,
        }
    except Exception as e:
        logger.error(f"Error computing stats: {e}")
        raise HTTPException(status_code=500, detail=INTERNAL_ERROR_MESSAGE)


# ====================
# AUTH ENDPOINTS
# ====================

@api_router.post("/auth/login", response_model=LoginResponse)
async def login(request: LoginRequest):
    """Authenticate user and return token"""
    try:
        # For MVP: accept any valid email/password combo, generate token
        if not request.email or not request.password or len(request.password) < 3:
            raise HTTPException(status_code=401, detail="Invalid credentials")
        
        # Generate simple token (in production use JWT with expiry)
        token = str(uuid.uuid4())
        
        logger.info(f"User logged in: {request.email} ({request.user_type})")
        
        return LoginResponse(
            status="success",
            token=token,
            user_type=request.user_type,
            email=request.email
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Login error: {e}")
        raise HTTPException(status_code=500, detail="Login failed")


# ====================
# WEBSOCKET ENDPOINT
# ====================

class ConnectionManager:
    """Manage WebSocket connections for real-time communication"""
    
    def __init__(self):
        self.active_connections: Dict[str, WebSocket] = {}
    
    async def connect(self, websocket: WebSocket, session_id: str):
        await websocket.accept()
        self.active_connections[session_id] = websocket
        logger.info(f"WebSocket connected: {session_id}")
    
    def disconnect(self, session_id: str):
        if session_id in self.active_connections:
            del self.active_connections[session_id]
            logger.info(f"WebSocket disconnected: {session_id}")
    

manager = ConnectionManager()


@app.websocket("/ws/interview/{session_id}")
async def websocket_interview(websocket: WebSocket, session_id: str):
    """
    WebSocket endpoint for real-time interview communication.
    
    Supports:
    - Real-time question delivery
    - Voice streaming
    - Live feedback
    """
    await manager.connect(websocket, session_id)
    
    try:
        while True:
            # Receive message from client
            data = await websocket.receive_json()
            message_type = data.get("type")
            
            if message_type == "ping":
                await websocket.send_json({"type": "pong"})
            
            elif message_type == "question_request":
                # Same code path (and protections) as POST /interview/question
                try:
                    req_data = data.get("data") or {}
                    question = await _generate_for_session(
                        session_id,
                        req_data.get("difficulty"),
                        req_data.get("question_type"),
                    )
                    await websocket.send_json({"type": "question", "data": question})
                except HTTPException as exc:
                    await websocket.send_json({"type": "error", "data": {"message": exc.detail, "status": exc.status_code}})
                except Exception as e:
                    logger.error(f"WS question generation error: {e}")
                    await websocket.send_json({"type": "error", "data": {"message": "Failed to generate question."}})

            elif message_type == "answer":
                # Same code path (and protections) as POST /interview/answer
                try:
                    req_data = data.get("data") or {}
                    evaluation = await _evaluate_for_session(
                        session_id,
                        req_data.get("question_id", ""),
                        str(req_data.get("answer_text", ""))[:8000],
                    )
                    await websocket.send_json({"type": "evaluation", "data": evaluation})
                except HTTPException as exc:
                    await websocket.send_json({"type": "error", "data": {"message": exc.detail, "status": exc.status_code}})
                except Exception as e:
                    logger.error(f"WS answer evaluation error: {e}")
                    await websocket.send_json({"type": "error", "data": {"message": "Failed to evaluate answer."}})
            elif message_type == "vision_intel":
                payload = data.get("data", {})
                payload.setdefault("session_id", session_id)
                
                # Process audio chunks if present
                speech_analysis = None
                audio_chunks = payload.get("audio_chunks", [])
                if audio_chunks:
                    try:
                        speech_analyzer = get_speech_analyzer()
                        speech_analysis = []
                        for chunk in audio_chunks:
                            chunk_result = speech_analyzer.process_audio_chunk(chunk)
                            speech_analysis.append(chunk_result)
                            logger.debug(f"Audio chunk {chunk.get('index')} analyzed: anomaly_score={chunk_result.get('anomaly_score', 0):.2f}")
                        
                        # Attach speech analysis to payload
                        payload["speech_analysis"] = speech_analysis
                        # Compute aggregate anomaly score
                        if speech_analysis:
                            avg_anomaly = sum(s.get("anomaly_score", 0) for s in speech_analysis) / len(speech_analysis)
                            payload["aggregate_speech_anomaly"] = avg_anomaly
                    except Exception as e:
                        logger.warning(f"Speech analysis error: {e}")
                        payload["speech_analysis_error"] = str(e)
                
                # Log complete packet (vision + speech)
                await append_intel_packet(payload, source="ws_vision_intel")
                
                # Send ACK with summary
                ack_response = {
                    "type": "vision_intel_ack",
                    "seq": payload.get("seq"),
                    "session_id": session_id,
                    "audio_chunks_processed": len(audio_chunks),
                    "speech_analysis_available": speech_analysis is not None
                }
                if speech_analysis and len(speech_analysis) > 0:
                    # Add anomaly summary to ACK
                    ack_response["max_speech_anomaly"] = max(s.get("anomaly_score", 0) for s in speech_analysis)
                    ack_response["suspicious_flags_detected"] = list(set(
                        flag for s in speech_analysis for flag in s.get("suspicious_flags", [])
                    ))
                
                await websocket.send_json(ack_response)
            
    except WebSocketDisconnect:
        manager.disconnect(session_id)
    except Exception as e:
        logger.error(f"WebSocket error: {e}")
        manager.disconnect(session_id)


# Include router in app
app.include_router(api_router)


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()


@app.on_event("startup")
async def startup_file_storage():
    """Prepare local intel packet storage path."""
    try:
        FRONTEND_DIR.mkdir(parents=True, exist_ok=True)
        if not INTEL_PACKET_FILE.exists():
            INTEL_PACKET_FILE.touch()
        logger.info(f"Intel packet capture enabled: {INTEL_PACKET_FILE}")
    except Exception as e:
        logger.warning(f"Could not initialize intel packet file: {e}")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8001)
