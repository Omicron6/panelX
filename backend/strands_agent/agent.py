"""
Strands Interview Agent - Main Orchestrator
Modular architecture using separated tool files.

The agent is STATELESS: every call receives the context, evaluations and asked
questions it needs (the server loads them from MongoDB). Nothing about an interview
lives in process memory, so a restart, a Render free-tier sleep, or a second worker
cannot break an interview in progress.
"""

import logging
from typing import Dict, List, Optional

from .tools.context_builder import build_context
from .tools.question_generator import generate_question
from .tools.answer_evaluator import evaluate_answer
from .tools.behavior_analyzer import analyze_behavior
from .tools.decision_engine import make_decision
from .config import AGENT_NAME, AGENT_VERSION, AGENT_TYPE, ACTIVE_MODEL_ID, LLM_PROVIDER

logger = logging.getLogger(__name__)


class StrandsInterviewAgent:
    """
    Main orchestrator for the modular interview agent.

    Coordinates between:
    - Context Builder
    - Question Generator
    - Answer Evaluator
    - Behavior Analyzer
    - Decision Engine

    All methods are synchronous and may block on the AI provider. Async callers
    must run them in a worker thread (asyncio.to_thread).
    """

    def __init__(self):
        logger.info(f"Initialized {AGENT_NAME} v{AGENT_VERSION}")

    def build_context(
        self,
        job_description: str,
        required_skills: List[str],
        candidate_resume: str,
        interview_type: str = "technical",
        company_type: str = "startup",
        session_id: str = "default",
        job_role: str = "",
    ) -> Dict:
        """Build interview context. Raises LLMUnavailableError if the AI fails."""
        logger.info(f"Building context for session {session_id}")
        context = build_context(
            job_description=job_description,
            required_skills=required_skills,
            candidate_resume=candidate_resume,
            interview_type=interview_type,
            company_type=company_type,
            job_role=job_role,
        )
        logger.info(f"Context built for session {session_id}")
        return context

    def generate_question(
        self,
        context: Dict,
        difficulty: str = "medium",
        question_type: str = "technical",
        session_id: str = "default",
        previous_evaluations: Optional[List[Dict]] = None,
        asked_questions: Optional[List[str]] = None,
        focus_index: Optional[int] = None,
    ) -> Dict:
        """Generate the next question from the given context (never repeats asked_questions)."""
        if not context:
            raise ValueError("Session has no interview context.")
        logger.info(f"Generating question for session {session_id}")
        return generate_question(
            context=context,
            difficulty=difficulty,
            question_type=question_type,
            previous_evaluations=previous_evaluations or None,
            asked_questions=asked_questions,
            focus_index=focus_index,
        )

    def evaluate_answer(
        self,
        question: Dict,
        answer: str,
        context: Dict,
        session_id: str = "default",
    ) -> Dict:
        """Evaluate one answer. Raises LLMUnavailableError if the AI fails."""
        logger.info(f"Evaluating answer for session {session_id}")
        evaluation = evaluate_answer(question=question, answer=answer, context=context)
        logger.info(f"Answer evaluated: {evaluation['score']}/10 for session {session_id}")
        return evaluation

    def analyze_behavior(
        self,
        eye_contact: float,
        attention_score: float,
        session_id: str = "default",
    ) -> Dict:
        """Analyze candidate behavior from vision metrics."""
        analysis = analyze_behavior(eye_contact=eye_contact, attention_score=attention_score)
        logger.info(f"Behavior analyzed: {analysis['behavior_score']}/10 for session {session_id}")
        return analysis

    def make_decision(
        self,
        behavior_analysis: Dict,
        context: Dict,
        evaluations: List[Dict],
        session_id: str = "default",
    ) -> Dict:
        """Make the final decision from the evaluations stored for this session."""
        if not evaluations:
            raise ValueError("No evaluations to base a decision on.")
        logger.info(f"Making decision for session {session_id}")
        decision_result = make_decision(
            evaluations=evaluations,
            behavior_analysis=behavior_analysis,
            context=context,
        )
        logger.info(f"Decision made: {decision_result['decision']} for session {session_id}")
        return decision_result


# Global agent instance for reuse (holds no per-interview state)
_agent_instance = None


def get_agent() -> StrandsInterviewAgent:
    """Get or create the singleton agent instance."""
    global _agent_instance
    if _agent_instance is None:
        _agent_instance = StrandsInterviewAgent()
    return _agent_instance


def get_agent_info() -> Dict:
    """Get agent information."""
    return {
        "name": AGENT_NAME,
        "version": AGENT_VERSION,
        "type": AGENT_TYPE,
        "model": f"{ACTIVE_MODEL_ID} ({LLM_PROVIDER.title()})",
        "architecture": "Modular Tool-Based",
        "capabilities": [
            "Real-time question generation",
            "Dynamic answer evaluation",
            "Autonomous decision making",
            "Adaptive difficulty adjustment",
            "Behavioral analysis",
            "No hardcoded questions"
        ],
        "tools": [
            "Context Builder",
            "Question Generator",
            "Answer Evaluator",
            "Behavior Analyzer",
            "Decision Engine"
        ]
    }
