"""
Speech analysis for interview answers.

Two real inputs are analysed:
1. The answer transcript. The browser transcribes the candidate's speech with the
   Web Speech API, so the text submitted for each answer IS the transcript. It is
   checked for phrases that suggest outside help and for filler words.
2. Raw audio chunks (16 kHz, 16-bit mono PCM) streamed with vision intel. These are
   measured directly: loudness, how much of the chunk contains speech, and clipping.
   Together with the browser's own speaker estimate this flags background voices.

Speech results are reported to the interviewer as flags. They do not change the
candidate's score.
"""

import base64
import logging
import math
import re
from array import array
from datetime import datetime, timezone
from typing import Any, Dict, List

logger = logging.getLogger(__name__)

SAMPLE_RATE = 16000
FRAME_SAMPLES = 320          # 20 ms frames
SPEECH_RMS_THRESHOLD = 0.02  # normalised RMS above which a frame counts as speech

# Phrases that suggest the candidate is getting outside help.
SUSPICIOUS_PATTERNS = {
    "checking_elsewhere": [r"\blet me check\b", r"\bhang on\b", r"\bone sec(ond)?\b"],
    "external_search": [r"\bgoogle\b", r"\blooking it up\b", r"\blet me search\b", r"\bchat ?gpt\b"],
    "talking_to_someone": [r"\bwhat do (you|they) think\b", r"\bcan you tell me\b", r"\bwhat should i say\b"],
    "reading_aloud": [r"\baccording to (the|this) (article|page|website)\b", r"\bit says here\b"],
}

FILLER_PATTERNS = [r"\bum+\b", r"\buh+\b", r"\berm*\b", r"\byou know\b", r"\bi mean\b", r"\bbasically\b", r"\blike\b"]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def analyze_transcript(text: str) -> Dict[str, Any]:
    """Analyse one answer transcript. Always returns a dict (empty text gives no flags)."""
    text = (text or "").strip()
    lowered = text.lower()
    words = re.findall(r"[a-zA-Z']+", lowered)
    word_count = len(words)

    matches: Dict[str, List[str]] = {}
    for category, patterns in SUSPICIOUS_PATTERNS.items():
        found = []
        for pattern in patterns:
            found.extend(m.group(0) for m in re.finditer(pattern, lowered))
        if found:
            matches[category] = found

    filler_count = sum(len(re.findall(p, lowered)) for p in FILLER_PATTERNS)
    filler_ratio = round(filler_count / word_count, 3) if word_count else 0.0

    return {
        "word_count": word_count,
        "filler_count": filler_count,
        "filler_ratio": filler_ratio,
        "suspicious_flags": sorted(matches.keys()),
        "keyword_matches": matches,
        "analyzed_at": _now(),
    }


def analyze_pcm(audio_base64: str) -> Dict[str, Any]:
    """Measure a base64 16-bit little-endian mono PCM chunk."""
    try:
        raw = base64.b64decode(audio_base64 or "", validate=False)
    except Exception:
        return {"error": "invalid_audio", "duration_sec": 0.0}
    if len(raw) < 2:
        return {"duration_sec": 0.0, "rms": 0.0, "speech_ratio": 0.0, "clipping_ratio": 0.0}
    if len(raw) % 2:
        raw = raw[:-1]

    samples = array("h")
    samples.frombytes(raw)
    total = len(samples)

    sum_sq = 0.0
    clipped = 0
    speech_frames = 0
    frames = 0
    frame_sq = 0.0
    for i, value in enumerate(samples):
        v = value / 32768.0
        sq = v * v
        sum_sq += sq
        frame_sq += sq
        if abs(value) >= 32000:
            clipped += 1
        if (i + 1) % FRAME_SAMPLES == 0:
            frames += 1
            if math.sqrt(frame_sq / FRAME_SAMPLES) >= SPEECH_RMS_THRESHOLD:
                speech_frames += 1
            frame_sq = 0.0

    return {
        "duration_sec": round(total / SAMPLE_RATE, 2),
        "rms": round(math.sqrt(sum_sq / total), 4),
        "speech_ratio": round(speech_frames / frames, 3) if frames else 0.0,
        "clipping_ratio": round(clipped / total, 4),
    }


class SpeechAnalyzer:
    """Kept as a class for the existing server imports."""

    def analyze_transcription(self, transcription: str) -> Dict[str, Any]:
        return analyze_transcript(transcription)

    def process_audio_chunk(self, audio_chunk: Dict[str, Any]) -> Dict[str, Any]:
        """Measure one streamed audio chunk and flag likely background voices."""
        chunk = audio_chunk if isinstance(audio_chunk, dict) else {}
        signal = analyze_pcm(str(chunk.get("audioBase64") or ""))
        client_metrics = chunk.get("speechMetrics") if isinstance(chunk.get("speechMetrics"), dict) else {}

        flags = []
        try:
            detected_speakers = int(client_metrics.get("detectedSpeakers") or 1)
        except (TypeError, ValueError):
            detected_speakers = 1
        if detected_speakers > 1:
            flags.append("multiple_voices")
        if signal.get("clipping_ratio", 0) > 0.05:
            flags.append("audio_clipping")

        anomaly_score = 0.6 if "multiple_voices" in flags else 0.0
        return {
            "chunk_index": chunk.get("index", -1),
            "duration_ms": chunk.get("duration", 0),
            "signal": signal,
            "detected_speakers": detected_speakers,
            "suspicious_flags": flags,
            "anomaly_score": anomaly_score,
            "processed_at": _now(),
        }


_speech_analyzer = None


def get_speech_analyzer() -> SpeechAnalyzer:
    global _speech_analyzer
    if _speech_analyzer is None:
        _speech_analyzer = SpeechAnalyzer()
    return _speech_analyzer
