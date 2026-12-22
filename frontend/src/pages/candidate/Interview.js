import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useParams, useNavigate } from 'react-router-dom';
import { Clock, Activity, ArrowRight, X } from 'lucide-react';
import { createVisionIntelEngine } from '@/lib/visionIntelEngine';
import { createAudioIntelEngine } from '@/lib/audioIntelEngine';
import { speak, speakWarning, evaluateProctorWarning, getWarningForFlag, createSpeechRecognizer, isSpeechRecognitionSupported, toSpeakableText } from '@/lib/proctorUtils';
import { apiFetch, getApiRoot } from '@/lib/api';
import { rememberMySession } from '@/lib/candidateName';

const MAX_VIOLATIONS = 3;

// Circular AI Orb Component - Siri Style
const AIOrb = ({ type, isActive, state, delay }) => {
  const orbConfig = {
    question: {
      colors: 'from-cyan-400 via-blue-500 to-purple-500',
      label: 'Question Generator'
    },
    interviewer: {
      colors: 'from-blue-400 via-purple-500 via-pink-500 to-orange-400',
      label: 'Main Interviewer'
    },
    evaluator: {
      colors: 'from-purple-500 via-pink-500 to-red-400',
      label: 'Evaluator'
    }
  };

  const config = orbConfig[type];

  return (
    <div className="flex flex-col items-center">
      <motion.div
        animate={{
          y: [0, -12, 0],
          scale: isActive && state === 'speaking' ? [1, 1.1, 1] : 1,
        }}
        transition={{
          y: { duration: 3.5, repeat: Infinity, delay },
          scale: isActive && state === 'speaking' ? { duration: 0.8, repeat: Infinity } : {}
        }}
        className="relative"
      >
        {/* Outer Glow */}
        {isActive && (
          <motion.div
            animate={{
              scale: [1, 1.6, 1],
              opacity: [0.3, 0.5, 0.3]
            }}
            transition={{ duration: 2, repeat: Infinity }}
            className={`absolute inset-0 rounded-full bg-gradient-to-r ${config.colors} blur-3xl`}
          />
        )}

        {/* Main Orb - Smaller Size */}
        <div className="relative w-28 h-28">
          {/* Base Gradient with multi-colors */}
          <motion.div
            animate={{
              rotate: [0, 360]
            }}
            transition={{ duration: 20, repeat: Infinity, ease: 'linear' }}
            className={`absolute inset-0 rounded-full bg-gradient-to-r ${config.colors}`}
          >
            {/* Glass Shine Overlay */}
            <div className="absolute inset-0 rounded-full bg-gradient-to-br from-white/40 via-white/10 to-transparent" />
            
            {/* Inner Glow Layer */}
            <motion.div
              animate={{
                opacity: isActive ? [0.6, 0.9, 0.6] : 0.4
              }}
              transition={{ duration: 2, repeat: Infinity }}
              className="absolute inset-3 rounded-full bg-gradient-to-br from-white/30 to-transparent backdrop-blur-sm"
            />

            {/* Animated Bars in Center - Siri Style */}
            {(state === 'speaking' || state === 'listening') && (
              <div className="absolute inset-0 flex items-center justify-center space-x-1.5">
                {[...Array(3)].map((_, i) => (
                  <motion.div
                    key={i}
                    animate={{
                      scaleY: state === 'speaking' 
                        ? [0.3, 1.2, 0.5, 1, 0.3]
                        : state === 'listening'
                        ? [0.4, 0.8, 0.4]
                        : 0.4
                    }}
                    transition={{
                      duration: state === 'speaking' ? 1.2 : 2,
                      repeat: Infinity,
                      delay: i * 0.15
                    }}
                    className="w-1.5 h-8 bg-white rounded-full shadow-lg"
                  />
                ))}
              </div>
            )}
          </motion.div>

          {/* Outer Ripple when Speaking */}
          {isActive && state === 'speaking' && (
            <>
              <motion.div
                animate={{
                  scale: [1, 2, 1],
                  opacity: [0.5, 0, 0.5]
                }}
                transition={{ duration: 1.5, repeat: Infinity }}
                className={`absolute inset-0 rounded-full border-2 bg-gradient-to-r ${config.colors} opacity-40`}
              />
              <motion.div
                animate={{
                  scale: [1, 2, 1],
                  opacity: [0.5, 0, 0.5]
                }}
                transition={{ duration: 1.5, repeat: Infinity, delay: 0.75 }}
                className={`absolute inset-0 rounded-full border-2 bg-gradient-to-r ${config.colors} opacity-30`}
              />
            </>
          )}

          {/* Pulsing Ring when Listening */}
          {state === 'listening' && (
            <motion.div
              animate={{
                scale: [1, 1.15, 1],
                opacity: [0.4, 0.7, 0.4]
              }}
              transition={{ duration: 2, repeat: Infinity }}
              className="absolute inset-0 rounded-full border-3 border-white/50"
            />
          )}
        </div>
      </motion.div>

      {/* Label */}
      <motion.p
        initial={{ opacity: 0 }}
        animate={{ opacity: isActive ? 1 : 0.7 }}
        className="text-gray-200 text-sm mt-3 font-semibold"
      >
        {config.label}
      </motion.p>
    </div>
  );
};

// Voice Waveform
const WaveformBars = ({ isActive }) => {
  return (
    <div className="flex items-center justify-center space-x-1 h-8">
      {[...Array(15)].map((_, i) => (
        <motion.div
          key={i}
          animate={{
            height: isActive ? [8, Math.random() * 24 + 8, 8] : 8
          }}
          transition={{
            duration: 0.6,
            repeat: Infinity,
            delay: i * 0.05
          }}
          className="w-1 bg-gradient-to-t from-purple-500 to-blue-400 rounded-full"
        />
      ))}
    </div>
  );
};

// Pre-Interview Screen
const PreInterviewScreen = ({ onStart, candidateName, onCandidateNameChange, consentGiven, onConsentChange, error }) => {
  return (
    <div className="app-dark min-h-screen bg-gradient-to-br from-[#0b0b14] via-[#1a1033] to-[#0b0b14] flex items-center justify-center p-6">
      <motion.div
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        className="max-w-2xl w-full text-center"
      >
        <motion.div
          animate={{
            scale: [1, 1.05, 1],
            opacity: [0.8, 1, 0.8]
          }}
          transition={{ duration: 3, repeat: Infinity }}
          className="inline-block mb-6"
        >
          <div className="w-24 h-24 mx-auto rounded-full bg-gradient-to-br from-purple-600 via-pink-500 to-blue-500 flex items-center justify-center shadow-2xl">
            <Activity className="w-12 h-12 text-white" />
          </div>
        </motion.div>
        <h1 className="text-5xl font-bold text-white mb-4 drop-shadow-lg" style={{ fontFamily: 'Bebas Neue' }}>
          AI Interview Experience
        </h1>
        <p className="text-white/90 text-xl mb-6 font-medium">
          Powered by intelligent voice agents
        </p>

        <div className="text-left bg-white/5 border border-white/10 rounded-2xl p-5 mb-8 space-y-2">
          <p className="text-gray-200 text-sm flex items-start space-x-2">
            <span>🎤</span>
            <span>Answer by <span className="font-semibold text-white">speaking</span> — tap "Speak Answer" and your words are transcribed automatically.</span>
          </p>
          <p className="text-gray-200 text-sm flex items-start space-x-2">
            <span>📹</span>
            <span>Keep your face visible and stay alone in frame. The interview is <span className="font-semibold text-white">proctored</span>.</span>
          </p>
          <p className="text-gray-200 text-sm flex items-start space-x-2">
            <span>💡</span>
            <span>You can also edit the transcribed text before submitting each answer.</span>
          </p>
        </div>

        <div className="mb-6 text-left">
          <label htmlFor="candidate-name" className="block text-white text-sm font-semibold mb-2">Your name</label>
          <input
            id="candidate-name"
            type="text"
            value={candidateName}
            onChange={(event) => onCandidateNameChange(event.target.value)}
            placeholder="Enter your name"
            maxLength={100}
            className="w-full px-4 py-3 rounded-xl bg-gray-900/70 border border-gray-600 text-white placeholder-gray-400 focus:outline-none focus:border-purple-400"
            required
          />
        </div>

        <div className="mb-6 text-left bg-white/5 border border-white/10 rounded-2xl p-5 space-y-3">
          <p className="text-white text-sm font-semibold">Consent to proctoring</p>
          <ul className="text-gray-300 text-sm space-y-1 list-disc pl-5">
            <li>Your camera and microphone stay on for the whole interview.</li>
            <li>Your face position, gaze and the number of people in frame are analysed in your browser. No video is recorded.</li>
            <li>Your spoken answers are transcribed to text, and short audio level measurements are sent to the server.</li>
            <li>Your answers, scores and proctoring warnings are stored and shared with the hiring team.</li>
            <li>Leaving the tab, window or full screen, or pasting text, counts as a warning. Three warnings end the interview.</li>
          </ul>
          <label className="flex items-start space-x-3 cursor-pointer">
            <input
              type="checkbox"
              checked={consentGiven}
              onChange={(event) => onConsentChange(event.target.checked)}
              className="mt-1 h-4 w-4 accent-purple-500"
            />
            <span className="text-gray-200 text-sm">I understand and agree to these terms.</span>
          </label>
        </div>

        {error && (
          <p role="alert" className="mb-4 text-left text-sm text-red-300 bg-red-500/10 border border-red-500/40 rounded-xl px-4 py-3">
            {error}
          </p>
        )}

        <motion.button
          whileHover={{ scale: consentGiven ? 1.02 : 1 }}
          whileTap={{ scale: consentGiven ? 0.98 : 1 }}
          onClick={onStart}
          disabled={!consentGiven}
          aria-disabled={!consentGiven}
          className={`w-full py-6 bg-gradient-to-r from-purple-600 to-blue-500 text-white rounded-2xl font-bold text-xl shadow-2xl transition-all flex items-center justify-center space-x-3 ${
            consentGiven ? 'hover:shadow-purple-500/50' : 'opacity-50 cursor-not-allowed'
          }`}
        >
          <span>START INTERVIEW</span>
          <ArrowRight className="w-6 h-6" />
        </motion.button>
      </motion.div>
    </div>
  );
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Pull a readable message out of an API error response.
const readError = async (response) => {
  try {
    const body = await response.json();
    if (typeof body?.detail === 'string') return body.detail;
  } catch (e) {
    // not JSON
  }
  return `Request failed (${response.status})`;
};

const friendlyError = (error) => {
  if (error && error.name === 'AbortError') return 'The server took too long to respond.';
  if (error instanceof TypeError) return 'Could not reach the server. Please check your internet connection.';
  return error?.message || 'Something went wrong.';
};

const Interview = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [showGuidelines, setShowGuidelines] = useState(true);
  const [candidateName, setCandidateName] = useState(() =>
    localStorage.getItem('candidate_name') || (localStorage.getItem('user_email') || '').split('@')[0] || '',
  );
  const [interviewState, setInterviewState] = useState('speaking');
  const [timeLeft, setTimeLeft] = useState(1800);
  const [currentQuestion, setCurrentQuestion] = useState(1);
  const currentQuestionRef = useRef(1); // always-fresh copy for async callbacks
  const [stream, setStream] = useState(null);
  const videoRef = useRef(null);
  const containerRef = useRef(null);
  const wsRef = useRef(null);
  const intelIntervalRef = useRef(null);
  const seqRef = useRef(0);
  const tickRef = useRef(0);
  const visionEngineRef = useRef(null);
  const audioEngineRef = useRef(null);

  // Agent integration states
  const [sessionId, setSessionId] = useState(null);
  const [currentQuestionData, setCurrentQuestionData] = useState(null);
  const [answerText, setAnswerText] = useState('');
  const [isLoadingQuestion, setIsLoadingQuestion] = useState(false);
  const [isSavingAnswer, setIsSavingAnswer] = useState(false);
  const [questionError, setQuestionError] = useState('');
  const [submitError, setSubmitError] = useState('');
  // Session settings (question count, duration, difficulty) come from the session the admin created.
  const [totalQuestionsFromAgent, setTotalQuestionsFromAgent] = useState(5);

  // Proctoring readiness: the interview does not start until the camera and face analysis are running.
  const [proctoringStatus, setProctoringStatus] = useState('starting'); // starting | active | unavailable
  const [proctoringMessage, setProctoringMessage] = useState('');

  // Speech-to-text state
  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [speechSupported, setSpeechSupported] = useState(true);
  const recognizerRef = useRef(null);
  const answerBaseRef = useRef(''); // text captured before current listening session
  const silenceTimerRef = useRef(null); // auto-submit after silence
  const submittedRef = useRef(false); // guards against double-submit per question

  // Proctoring warning state
  const [proctorWarning, setProctorWarning] = useState(null);
  const proctorWarnCountRef = useRef({});

  // Violation / strike system
  const [violationCount, setViolationCount] = useState(0);
  const violationCountRef = useRef(0);
  const lastViolationAtRef = useRef(0);
  const interviewEndingRef = useRef(false);

  // Always-fresh copies of values that async callbacks (speech, timers, DOM listeners) need.
  // Handlers created once (recognizer, visibilitychange, intervals) read these instead of stale state.
  const sessionIdRef = useRef(null);
  const streamRef = useRef(null);
  const currentQuestionDataRef = useRef(null);
  const totalQuestionsRef = useRef(5);
  const difficultyRef = useRef('easy');
  const answerTextRef = useRef('');
  const finishedRef = useRef(false);
  const unmountedRef = useRef(false);
  const proctoringStatusRef = useRef('starting');
  const submitRef = useRef(null);
  const nextQuestionRef = useRef(null);
  const registerViolationRef = useRef(null);
  const finishInterviewRef = useRef(null);

  // Proctoring of the browser window: active once the camera checks pass.
  const monitoringRef = useRef(false);
  const fullscreenSupportedRef = useRef(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // In-app dialogs (instead of browser alert/confirm)
  const [notice, setNotice] = useState('');
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [startError, setStartError] = useState('');
  const [consentGiven, setConsentGiven] = useState(false);

  answerTextRef.current = answerText;

  const setProctoring = (status, message = '') => {
    proctoringStatusRef.current = status;
    setProctoringStatus(status);
    setProctoringMessage(message);
  };

  // Release everything that uses the camera, microphone or speakers. Reads refs only,
  // so it is safe to call from any (even stale) closure and from unmount.
  const stopAllMedia = () => {
    try {
      if (window.speechSynthesis) window.speechSynthesis.cancel();
    } catch (e) {
      // ignore
    }
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (recognizerRef.current) {
      recognizerRef.current.stop();
      recognizerRef.current = null;
    }
    if (intelIntervalRef.current) {
      clearInterval(intelIntervalRef.current);
      intelIntervalRef.current = null;
    }
    if (visionEngineRef.current) {
      visionEngineRef.current.dispose();
      visionEngineRef.current = null;
    }
    if (audioEngineRef.current) {
      audioEngineRef.current.dispose();
      audioEngineRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    const tracks = new Set([
      ...(streamRef.current && streamRef.current.getTracks ? streamRef.current.getTracks() : []),
      ...(videoRef.current && videoRef.current.srcObject && videoRef.current.srcObject.getTracks
        ? videoRef.current.srcObject.getTracks()
        : []),
    ]);
    tracks.forEach((track) => track.stop());
    if (videoRef.current) videoRef.current.srcObject = null;
    streamRef.current = null;
  };

  // Apply the settings the admin chose for this session. Older sessions have none and keep the defaults.
  const applySessionSettings = (settings) => {
    if (!settings) return;
    const count = Number(settings.question_count);
    const minutes = Number(settings.duration_minutes);
    const difficulty = String(settings.difficulty || '').toLowerCase();
    if (count >= 1 && count <= 20) {
      totalQuestionsRef.current = count;
      setTotalQuestionsFromAgent(count);
    }
    if (minutes >= 5) {
      setTimeLeft(Math.round(minutes * 60));
    }
    if (['easy', 'medium', 'hard'].includes(difficulty)) {
      difficultyRef.current = difficulty;
    }
  };

  const initializeInterviewSession = async () => {
    const apiRoot = getApiRoot();

    // Only real admin-created sessions can be joined. Unknown links show an error
    // instead of silently creating a session the hiring team never sees.
    if (!id) throw new Error('This interview link is not valid.');
    const existing = await apiFetch(`${apiRoot}/interview/session/${encodeURIComponent(id)}`);
    if (existing.status === 404) {
      throw new Error('This interview link is not valid or the session was removed. Please check the link with the hiring team.');
    }
    if (!existing.ok) throw new Error(await readError(existing));

    const sessionDoc = await existing.json();
    if ((sessionDoc.status || 'in_progress') !== 'in_progress') {
      throw new Error('This interview has already ended.');
    }
    setSessionId(sessionDoc.id);
    sessionIdRef.current = sessionDoc.id;
    applySessionSettings(sessionDoc.settings);
    return sessionDoc.id;
  };

  // Loads the next question. Never substitutes a hardcoded question: on failure the candidate is told and can retry.
  const fetchNextQuestion = async (currentSessionId, questionNumber) => {
    const qNum = questionNumber || currentQuestionRef.current;
    const total = totalQuestionsRef.current;
    // Earlier questions are theoretical; the last one is a coding task (when there is more than one question).
    const questionType = qNum >= total && total >= 2 ? 'coding' : 'theoretical';
    const apiRoot = getApiRoot();

    setQuestionError('');
    setIsLoadingQuestion(true);
    try {
      let lastError = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (unmountedRef.current || finishedRef.current) return null;
        try {
          const response = await apiFetch(`${apiRoot}/interview/question`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              session_id: currentSessionId || sessionIdRef.current,
              difficulty: difficultyRef.current,
              question_type: questionType,
              candidate_name: candidateName.trim() || undefined
            })
          });
          if (response.ok) {
            const data = await response.json();
            currentQuestionDataRef.current = data.question;
            setCurrentQuestionData(data.question);
            setAnswerText('');
            return data.question;
          }
          lastError = new Error(await readError(response));
          if (response.status !== 502) break; // only an AI outage is worth retrying here
        } catch (error) {
          lastError = error;
        }
        if (attempt < 2) await sleep(2500 * (attempt + 1));
      }
      throw lastError || new Error('Failed to load the question.');
    } catch (error) {
      console.error('[Agent] Failed to fetch question:', error);
      setQuestionError(friendlyError(error));
      return null;
    } finally {
      setIsLoadingQuestion(false);
    }
  };

  const retryQuestion = () => {
    fetchNextQuestion(sessionIdRef.current, currentQuestionRef.current);
  };

  // Silence-based auto-submit: after the candidate stops speaking for a few
  // seconds (and has said something), submit the answer automatically.
  const SILENCE_MS = 6000;
  const scheduleSilenceAutoSubmit = (currentAnswer) => {
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    silenceTimerRef.current = setTimeout(() => {
      const finalAnswer = (currentAnswer || '').trim();
      // Only auto-submit if there's a meaningful answer and not already submitted
      if (finalAnswer.length >= 2 && !submittedRef.current && submitRef.current) {
        stopListening();
        submitRef.current(finalAnswer);
      }
    }, SILENCE_MS);
  };

  // ---- Speech-to-text controls ----
  const startListening = () => {
    if (finishedRef.current) return;
    // Stop the AI from talking so the mic doesn't capture its voice
    if (window.speechSynthesis) window.speechSynthesis.cancel();

    if (!recognizerRef.current) {
      const recognizer = createSpeechRecognizer({
        onResult: ({ finalTranscript, interim }) => {
          // Combine any pre-existing answer text with what's being spoken now
          const base = answerBaseRef.current ? answerBaseRef.current.trim() + ' ' : '';
          const combined = (base + finalTranscript).trim();
          setAnswerText(combined);
          setInterimText(interim || '');
          // Reset the silence timer every time new speech comes in
          scheduleSilenceAutoSubmit((combined + ' ' + (interim || '')).trim());
        },
        onError: (err) => {
          if (err === 'not-allowed' || err === 'service-not-allowed' || err === 'audio-capture') {
            setNotice('Microphone access is blocked. Allow microphone permission in your browser and try again, or type your answer.');
            setIsListening(false);
          }
        },
        onEnd: () => {
          setIsListening(false);
          setInterimText('');
        },
      });

      if (!recognizer) {
        setSpeechSupported(false);
        setNotice('Voice input is not supported in this browser. Use Chrome or Edge, or type your answer.');
        return;
      }
      recognizerRef.current = recognizer;
    }

    // Preserve whatever the candidate already has in the box
    answerBaseRef.current = answerTextRef.current || '';
    recognizerRef.current.start();
    setIsListening(true);
    setInterviewState('listening');
  };

  const stopListening = () => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (recognizerRef.current) {
      recognizerRef.current.stop();
    }
    setIsListening(false);
    setInterimText('');
  };

  // Saves one answer. Only moves on once the server has actually stored it; otherwise the
  // candidate sees the problem and can retry (the answer text stays in the box).
  const submitAnswerToAgent = async (answerValue) => {
    const question = currentQuestionDataRef.current;
    const sid = sessionIdRef.current;
    if (!question || !sid || finishedRef.current) return;
    if (submittedRef.current) return; // already submitted this question
    submittedRef.current = true;

    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (recognizerRef.current) {
      recognizerRef.current.stop();
      setIsListening(false);
      setInterimText('');
    }

    setSubmitError('');
    setIsSavingAnswer(true);
    setInterviewState('processing');

    const apiRoot = getApiRoot();
    let saved = false;
    let failure = '';
    for (let attempt = 0; attempt < 3 && !saved; attempt += 1) {
      try {
        const response = await apiFetch(`${apiRoot}/interview/answer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_id: sid,
            question_id: question.id,
            answer_text: answerValue
          })
        });
        if (response.ok) {
          saved = true;
          break;
        }
        const message = await readError(response);
        if (response.status === 409 && /already been answered/i.test(message)) {
          saved = true; // an earlier attempt was stored even though its reply was lost
          break;
        }
        failure = message;
        // Retry only temporary problems: AI outage (502) or an answer still being evaluated (409).
        if (!(response.status === 502 || (response.status === 409 && /being evaluated/i.test(message)))) break;
      } catch (error) {
        failure = friendlyError(error);
      }
      if (attempt < 2) await sleep(2500 * (attempt + 1));
    }

    setIsSavingAnswer(false);
    if (finishedRef.current) return;

    if (!saved) {
      submittedRef.current = false; // allow retry
      setSubmitError(failure || 'We could not save your answer.');
      setInterviewState('idle');
      return;
    }

    const isLastQuestion = currentQuestionRef.current >= totalQuestionsRef.current;
    // Brief, neutral acknowledgement. No score is revealed.
    const ack = isLastQuestion
      ? 'Thank you. That was the last question. Let me prepare your results.'
      : 'Thank you. Let\'s move on to the next question.';

    speak(ack, {
      onEnd: () => {
        setInterviewState('idle');
        setTimeout(() => { if (nextQuestionRef.current) nextQuestionRef.current(); }, 400);
      },
    });
  };

  const sendBehaviorAnalysisToAgent = async (visionSnapshot, audioSnapshot) => {
    try {
      const sid = sessionIdRef.current;
      // No camera data means nothing to report. Never send invented numbers.
      if (!sid || !visionSnapshot || !visionSnapshot.sample_count) return;

      const response = await apiFetch(`${getApiRoot()}/interview/behavior`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: sid,
          eye_contact: visionSnapshot.eye_contact ?? 0,
          attention_score: visionSnapshot.attention_score ?? 0,
          additional_metrics: {
            face_presence: visionSnapshot.face_presence_ratio ?? 0,
            stress_level: visionSnapshot.stress_proxy ?? 0,
            audio_speaking: audioSnapshot?.isSpeaking ? 1 : 0,
            audio_volume: audioSnapshot?.volumeLevel ?? 0
          }
        })
      }, { retries: 0, silent: true });

      if (!response.ok) return;
      const data = await response.json();
      return data.analysis;
    } catch (error) {
      console.error('[Agent] Failed to send behavior analysis:', error);
    }
  };

  // Detect speech-to-text support once on mount
  useEffect(() => {
    setSpeechSupported(isSpeechRecognitionSupported());
  }, []);

  // Leaving the page for any reason must release the camera, microphone and speech.
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      stopAllMedia();
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tab-switch / window-blur detection = proctoring violation
  useEffect(() => {
    if (showGuidelines) return undefined;

    const flag = (name) => {
      // Only count once proctoring is running (permission prompts at the start also blur the window).
      if (!monitoringRef.current || finishedRef.current || !registerViolationRef.current) return;
      const warning = getWarningForFlag(name);
      if (warning) registerViolationRef.current(warning);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') flag('tab_switch');
    };
    const handleBlur = () => {
      // A hidden tab is already reported as a tab switch.
      if (document.visibilityState === 'visible') flag('window_blur');
    };
    const handleFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      setIsFullscreen(active);
      if (active) {
        fullscreenSupportedRef.current = true;
      } else if (fullscreenSupportedRef.current) {
        flag('fullscreen_exit');
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
    };
  }, [showGuidelines]);

  // Pasting into the answer box is blocked and counted as a violation.
  const handleAnswerPaste = (event) => {
    event.preventDefault();
    if (!monitoringRef.current || !registerViolationRef.current) return;
    const warning = getWarningForFlag('paste_attempt');
    if (warning) registerViolationRef.current(warning);
  };

  // Read each new question aloud once, then auto-start listening.
  useEffect(() => {
    const qText = currentQuestionData?.text || currentQuestionData?.question;
    if (!qText || isLoadingQuestion || finishedRef.current) return;

    // Reset answer for the new question
    setAnswerText('');
    setInterimText('');
    setSubmitError('');
    answerBaseRef.current = '';
    submittedRef.current = false; // allow a fresh submit for the new question

    setInterviewState('speaking');

    // Make sure the mic isn't running while the AI talks
    if (recognizerRef.current) {
      recognizerRef.current.stop();
      setIsListening(false);
    }

    speak('Here is your next question. ' + toSpeakableText(qText), {
      onEnd: () => {
        if (finishedRef.current) return;
        // After the AI finishes reading, automatically start listening
        if (speechSupported) {
          startListening();
        } else {
          setInterviewState('idle');
        }
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentQuestionData]);

  // Central handler: register a proctoring violation, warn, and enforce strikes.
  const registerViolation = (warning) => {
    if (interviewEndingRef.current || finishedRef.current) return;

    // Global cooldown so a single event isn't counted many times in a row
    const now = Date.now();
    if (now - lastViolationAtRef.current < 6000) {
      return;
    }
    lastViolationAtRef.current = now;

    violationCountRef.current += 1;
    const count = violationCountRef.current;
    setViolationCount(count);

    const remaining = MAX_VIOLATIONS - count;

    if (count >= MAX_VIOLATIONS) {
      // Third strike: end the interview
      interviewEndingRef.current = true;
      const endMsg = {
        flag: warning.flag,
        title: 'Interview ended',
        message: 'Multiple proctoring violations were detected. The interview is being ended.',
        severity: 'high',
      };
      setProctorWarning(endMsg);
      speak('You have exceeded the allowed number of warnings. The interview will now end.', {
        onEnd: () => endInterviewForViolation(),
      });
      // Safety fallback in case speech never finishes
      setTimeout(() => endInterviewForViolation(), 6000);
    } else {
      const withStrike = {
        ...warning,
        message: `${warning.message}  (Warning ${count} of ${MAX_VIOLATIONS}. ${remaining} left before the interview ends.)`,
      };
      setProctorWarning(withStrike);
      speakWarning(warning.voice);
      setTimeout(() => {
        setProctorWarning((current) => (current && current.flag === warning.flag ? null : current));
      }, 6000);
    }
  };

  const endInterviewForViolation = () => {
    if (finishInterviewRef.current) finishInterviewRef.current(true, false);
  };

  // Proctoring: evaluate the vision snapshot and warn/strike on malpractice.
  const checkProctoring = (snapshot) => {
    const warning = evaluateProctorWarning(snapshot);
    if (!warning) {
      proctorWarnCountRef.current = {};
      return;
    }

    // Require the same flag to appear twice in a row before acting,
    // so a single noisy frame doesn't trigger a false alarm.
    const counts = proctorWarnCountRef.current;
    counts[warning.flag] = (counts[warning.flag] || 0) + 1;
    Object.keys(counts).forEach((k) => {
      if (k !== warning.flag) counts[k] = 0;
    });

    if (counts[warning.flag] < 2) return;
    counts[warning.flag] = 0;

    if (registerViolationRef.current) registerViolationRef.current(warning);
  };

  // Start camera + connection when the interview starts; release everything if the interview is abandoned.
  useEffect(() => {
    if (!showGuidelines) {
      startCamera();
      connectInterviewSocket();
    }
    return () => {
      stopAllMedia();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showGuidelines]);

  useEffect(() => {
    if (stream && videoRef.current && videoRef.current.srcObject !== stream) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  useEffect(() => {
    if (!showGuidelines && stream && videoRef.current) {
      initVisionAndStream();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showGuidelines, stream]);

  // One stable interval for packets, proctoring checks and behavior uploads.
  // It reads refs, so it never needs to be rebuilt when interview state changes.
  useEffect(() => {
    if (showGuidelines || !stream) return undefined;

    tickRef.current = 0;
    sendVisionIntelPacket();

    intelIntervalRef.current = setInterval(() => {
      sendVisionIntelPacket();

      const snapshot = visionEngineRef.current ? visionEngineRef.current.snapshot() : null;
      if (snapshot && snapshot.sample_count > 0) {
        checkProctoring(snapshot);

        // Behavior upload every second tick (about 10 seconds)
        tickRef.current += 1;
        if (tickRef.current % 2 === 0) {
          const audioSnapshot = audioEngineRef.current ? audioEngineRef.current.snapshot() : null;
          sendBehaviorAnalysisToAgent(snapshot, audioSnapshot);
        }
      }
    }, 5000);

    return () => {
      if (intelIntervalRef.current) {
        clearInterval(intelIntervalRef.current);
        intelIntervalRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showGuidelines, stream]);

  const startCamera = async () => {
    try {
      setProctoring('starting');
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { width: 1280, height: 720 },
        audio: true
      });
      if (unmountedRef.current || finishedRef.current) {
        mediaStream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = mediaStream;
      setStream(mediaStream);
      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
      }
    } catch (error) {
      console.error('Error accessing camera:', error);
      setProctoring(
        'unavailable',
        'Camera and microphone access is required for this proctored interview. Allow access in your browser, then press Retry.'
      );
    }
  };

  // Starts face analysis. Fails closed: if it cannot start, the interview waits instead of running unproctored.
  const initVisionAndStream = async () => {
    setProctoring('starting');
    let ready = false;
    for (let attempt = 0; attempt < 2 && !ready; attempt += 1) {
      try {
        if (!visionEngineRef.current) {
          const engine = createVisionIntelEngine({ fps: 12, maxFaces: 2 });
          await engine.init();
          if (unmountedRef.current || finishedRef.current) {
            engine.dispose();
            return;
          }
          engine.start(videoRef.current);
          visionEngineRef.current = engine;
        }
        ready = true;
      } catch (error) {
        console.warn('MediaPipe vision engine failed to start:', error);
        if (attempt === 0) await sleep(1500);
      }
    }

    if (!ready) {
      setProctoring(
        'unavailable',
        'Proctoring could not start because the face-analysis model failed to load. Check your internet connection, then press Retry.'
      );
      return;
    }
    setProctoring('active');

    // Initialize audio capture from media stream
    try {
      if (!audioEngineRef.current && streamRef.current) {
        const audioEngine = createAudioIntelEngine();
        const audioInitSuccess = await audioEngine.init(streamRef.current);
        if (audioInitSuccess) {
          audioEngineRef.current = audioEngine;
        }
      }
    } catch (error) {
      console.warn('Audio engine initialization failed. Continuing without audio.', error);
    }

  };

  const retryProctoring = async () => {
    setProctoring('starting');
    if (visionEngineRef.current) {
      visionEngineRef.current.dispose();
      visionEngineRef.current = null;
    }
    if (!streamRef.current) {
      // New stream -> the [showGuidelines, stream] effect starts face analysis.
      await startCamera();
    } else {
      await initVisionAndStream();
    }
  };

  const waitForProctoring = () =>
    new Promise((resolve) => {
      const tick = () => {
        if (unmountedRef.current || finishedRef.current) return;
        if (proctoringStatusRef.current === 'active') resolve();
        else setTimeout(tick, 300);
      };
      tick();
    });

  const getWebSocketUrl = () => {
    const apiBase = process.env.REACT_APP_API_URL || 'http://localhost:8001';
    const normalizedApiBase = apiBase
      .replace(/\/$/, '')
      .replace(/\/api$/, '');
    const wsBase = process.env.REACT_APP_WS_URL || normalizedApiBase.replace(/^http/i, 'ws');
    const sessionId = id || 'local-session';
    return `${wsBase}/ws/interview/${sessionId}`;
  };

  const connectInterviewSocket = () => {
    try {
      const wsUrl = getWebSocketUrl();
      const socket = new WebSocket(wsUrl);

      socket.onclose = () => {
        console.warn('[Interview] WS disconnected');
      };

      socket.onerror = (event) => {
        console.error('[Interview] WS error:', event);
      };

      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          if (message.type === 'vision_intel_ack') {
            // ACK received; no UI rendering needed for packet capture phase.
          }
        } catch (error) {
          console.error('Invalid WS message:', error);
        }
      };

      wsRef.current = socket;
    } catch (error) {
      console.error('WebSocket connection failed:', error);
    }
  };

  const sendIntelPacketViaHttp = async (packet) => {
    try {
      await apiFetch(`${getApiRoot()}/interview/intel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(packet)
      }, { retries: 0, silent: true });
    } catch (error) {
      console.error('[Interview] HTTP intel fallback failed:', error);
    }
  };

  const sendVisionIntelPacket = () => {
    seqRef.current += 1;
    const snapshot = visionEngineRef.current ? visionEngineRef.current.snapshot() : null;
    const hasVision = Boolean(snapshot && snapshot.sample_count > 0);
    const audioSnapshot = audioEngineRef.current ? audioEngineRef.current.snapshot() : null;
    const audioChunks = audioEngineRef.current ? audioEngineRef.current.getAndClearChunks() : [];

    // Without camera analysis the metrics are null. Nothing is made up.
    const packet = {
      version: 1,
      seq: seqRef.current,
      session_id: sessionIdRef.current || id || 'local-session',
      timestamp: new Date().toISOString(),
      window_sec: 5,
      face_count: hasVision ? snapshot.face_count : null,
      face_presence_ratio: hasVision ? snapshot.face_presence_ratio : null,
      gaze_offscreen_ratio: hasVision ? snapshot.gaze_offscreen_ratio : null,
      head_turn_ratio: hasVision ? snapshot.head_turn_ratio : null,
      eye_contact: hasVision ? snapshot.eye_contact : null,
      attention_score: hasVision ? snapshot.attention_score : null,
      confidence_proxy: hasVision ? snapshot.confidence_proxy : null,
      stress_proxy: hasVision ? snapshot.stress_proxy : null,
      anomaly_flags: hasVision ? snapshot.anomaly_flags : ['proctoring_unavailable'],
      quality_score: hasVision ? snapshot.quality_score : null,
      audio_metrics: audioSnapshot,
      audio_chunks_count: audioChunks.length,
      audio_chunks: audioChunks,
      transport_meta: {
        source: hasVision ? 'frontend_mediapipe' : 'no_vision',
        vision_ready: hasVision,
        audio_ready: !!audioEngineRef.current,
        audio_chunks_sent: audioChunks.length,
        ws_connected: Boolean(wsRef.current && wsRef.current.readyState === WebSocket.OPEN)
      }
    };

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'vision_intel', data: packet }));
      return;
    }

    // Fallback path to ensure packet capture still works if WS is unavailable.
    sendIntelPacketViaHttp(packet);
  };

  const enterFullscreen = async () => {
    try {
      if (containerRef.current) {
        if (containerRef.current.requestFullscreen) {
          await containerRef.current.requestFullscreen();
        } else if (containerRef.current.webkitRequestFullscreen) {
          await containerRef.current.webkitRequestFullscreen();
        } else if (containerRef.current.msRequestFullscreen) {
          await containerRef.current.msRequestFullscreen();
        }
      }
    } catch (error) {
      console.error('Error entering fullscreen:', error);
    }
  };

  const exitFullscreen = async () => {
    try {
      if (document.exitFullscreen) {
        await document.exitFullscreen();
      } else if (document.webkitExitFullscreen) {
        await document.webkitExitFullscreen();
      } else if (document.msExitFullscreen) {
        await document.msExitFullscreen();
      }
    } catch (error) {
      console.error('Error exiting fullscreen:', error);
    }
  };

  const handleStartInterview = async () => {
    try {
      if (!candidateName.trim()) {
        setStartError('Please enter your name before starting the interview.');
        return;
      }
      if (!consentGiven) {
        setStartError('Please agree to the camera, microphone and proctoring terms to continue.');
        return;
      }
      setStartError('');
      localStorage.setItem('candidate_name', candidateName.trim());
      finishedRef.current = false;
      interviewEndingRef.current = false;
      setShowGuidelines(false);

      // Enter fullscreen
      setTimeout(() => { enterFullscreen(); }, 100);

      // Initialize agent session (this also loads the admin's question count, duration and difficulty)
      const newSessionId = await initializeInterviewSession();
      rememberMySession(newSessionId);

      // Do not begin until the camera and face analysis are running (proctoring fails closed).
      await waitForProctoring();
      if (unmountedRef.current || finishedRef.current) return;
      monitoringRef.current = true;

      // Spoken interviewer intro, then load the first question
      const intro = `Hello ${candidateName.trim()}, welcome to your interview. I'm your AI interviewer today. ` +
        `I'll ask you a few questions. When you're ready to answer, tap the Speak Answer button and talk naturally. ` +
        `Take your time, and let's begin with the first question.`;

      setInterviewState('speaking');
      speak(intro, {
        onEnd: async () => {
          if (finishedRef.current) return;
          currentQuestionRef.current = 1;
          setCurrentQuestion(1);
          await fetchNextQuestion(newSessionId, 1);
        },
      });
    } catch (error) {
      console.error('Failed to start interview:', error);
      stopAllMedia();
      setStream(null);
      await exitFullscreen();
      setStartError(`Could not start the interview: ${friendlyError(error)}`);
      setShowGuidelines(true);
    }
  };

  // Countdown. Reaching zero ends the interview properly (decision saved, camera and microphone released).
  useEffect(() => {
    if (showGuidelines) return undefined;
    const timer = setInterval(() => {
      setTimeLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [showGuidelines]);

  useEffect(() => {
    if (!showGuidelines && timeLeft === 0 && !finishedRef.current && finishInterviewRef.current) {
      finishInterviewRef.current(false, false);
    }
  }, [timeLeft, showGuidelines]);

  const formatTime = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  // Ends the interview exactly once. Reads refs, so it works from any closure
  // (timer, tab-switch listener, speech callbacks).
  const finishInterview = async (dueToViolation = false, completed = true) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    interviewEndingRef.current = true;
    monitoringRef.current = false;

    // Release camera, microphone, speech and listeners first.
    stopAllMedia();
    setIsListening(false);

    const sid = sessionIdRef.current;
    if (sid) {
      try {
        await apiFetch(`${getApiRoot()}/interview/decision`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_id: sid,
            terminated: dueToViolation,
            completed,
            termination_reason: dueToViolation ? 'Proctoring violations detected' : null,
            violation_count: violationCountRef.current
          })
        });
      } catch (error) {
        console.error('[Agent] Decision endpoint error:', error);
      }
    }

    await exitFullscreen();
    if (sid) {
      sessionStorage.setItem('current_session_id', sid);
      // Kept across tabs and logins so the Results page can always find the last interview.
      localStorage.setItem('last_session_id', sid);
      navigate('/candidate/results', { state: { sessionId: sid, terminated: dueToViolation } });
    } else {
      navigate('/candidate/dashboard');
    }
  };

  const handleNextQuestion = async () => {
    if (finishedRef.current) return;
    const current = currentQuestionRef.current;
    if (current < totalQuestionsRef.current) {
      const next = current + 1;
      currentQuestionRef.current = next;
      setCurrentQuestion(next);
      await fetchNextQuestion(sessionIdRef.current, next);
    } else {
      // All questions done - save the decision and open the results
      await finishInterview(false, true);
    }
  };

  const handleEndInterview = () => {
    setConfirmEndOpen(true);
  };

  const confirmEndInterview = async () => {
    setConfirmEndOpen(false);
    await finishInterview(false, false);
  };

  // Keep the "latest function" refs current so one-time listeners and timers always call the newest code.
  submitRef.current = submitAnswerToAgent;
  nextQuestionRef.current = handleNextQuestion;
  registerViolationRef.current = registerViolation;
  finishInterviewRef.current = finishInterview;

  if (showGuidelines) {
    return (
      <PreInterviewScreen
        onStart={handleStartInterview}
        candidateName={candidateName}
        onCandidateNameChange={setCandidateName}
        consentGiven={consentGiven}
        onConsentChange={setConsentGiven}
        error={startError}
      />
    );
  }

  const getVoiceStatus = () => {
    switch (interviewState) {
      case 'speaking':
        return { icon: '🎙️', text: 'AI is speaking...', color: 'text-purple-400' };
      case 'listening':
        return { icon: '🎤', text: 'Listening...', color: 'text-green-400' };
      case 'processing':
        return { icon: '🧠', text: 'Analyzing response...', color: 'text-blue-400' };
      default:
        return { icon: '🎙️', text: '', color: 'text-gray-400' };
    }
  };

  const voiceStatus = getVoiceStatus();

  return (
    <div ref={containerRef} className="app-dark min-h-screen bg-gradient-to-br from-[#0b0b14] via-[#111022] to-[#24143f] flex flex-col overflow-hidden">
      {/* PROCTORING WARNING POPUP */}
      <AnimatePresence>
        {proctorWarning && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            role="alert"
            aria-live="assertive"
            className="fixed top-20 left-1/2 -translate-x-1/2 z-[100] max-w-md w-[90%]"
          >
            <div className={`flex items-start space-x-3 px-5 py-4 rounded-2xl backdrop-blur-xl border shadow-2xl ${
              proctorWarning.severity === 'high'
                ? 'bg-red-950/80 border-red-500/60'
                : proctorWarning.severity === 'medium'
                ? 'bg-orange-950/80 border-orange-500/60'
                : 'bg-yellow-950/70 border-yellow-500/50'
            }`}>
              <span className="text-2xl">⚠️</span>
              <div className="flex-1">
                <p className="text-white font-bold text-sm mb-0.5">{proctorWarning.title}</p>
                <p className="text-gray-200 text-sm">{proctorWarning.message}</p>
              </div>
              <button
                onClick={() => setProctorWarning(null)}
                className="text-gray-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* TOP BAR */}
      <div className="absolute top-0 left-0 right-0 z-50 flex items-center justify-between px-8 py-4">
        <div className="flex items-center space-x-3">
          <div className="flex items-center space-x-2 px-3 py-1.5 bg-black/30 backdrop-blur-xl rounded-full border border-gray-700">
            <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse" />
            <span className="text-white text-sm font-medium">Proctored</span>
          </div>
          <div className="px-3 py-1.5 bg-black/30 backdrop-blur-xl rounded-full border border-gray-700 text-white text-sm font-medium">
            Question {currentQuestion}/{totalQuestionsFromAgent}
          </div>
          {violationCount > 0 && (
            <div className={`px-3 py-1.5 backdrop-blur-xl rounded-full border text-sm font-bold ${
              violationCount >= MAX_VIOLATIONS - 1
                ? 'bg-red-500/20 border-red-500/60 text-red-300'
                : 'bg-yellow-500/20 border-yellow-500/60 text-yellow-300'
            }`}>
              ⚠ Warnings {violationCount}/{MAX_VIOLATIONS}
            </div>
          )}
        </div>
        <div className="flex items-center space-x-2 px-4 py-1.5 bg-black/30 backdrop-blur-xl rounded-full border border-gray-700">
          <Clock className="w-4 h-4 text-purple-400" />
          <span className="text-white font-bold" style={{ fontFamily: 'Bebas Neue' }}>
            {formatTime(timeLeft)}
          </span>
        </div>
      </div>

      {/* MAIN CONTENT */}
      <div className="flex-1 flex flex-col items-center justify-between py-24 px-8">
        {/* TOP - AI Orbs */}
        <motion.div
          initial={{ opacity: 0, y: -30 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center justify-center space-x-16"
        >
          <AIOrb
            type="question"
            isActive={interviewState === 'speaking'}
            state={interviewState}
            delay={0}
          />
          <AIOrb
            type="interviewer"
            isActive={true}
            state={interviewState}
            delay={0.5}
          />
          <AIOrb
            type="evaluator"
            isActive={interviewState === 'processing'}
            state={interviewState}
            delay={1}
          />
        </motion.div>

        {/* MIDDLE - Camera */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="w-full max-w-4xl"
        >
          <div className="relative aspect-video bg-gray-900 rounded-3xl overflow-hidden border border-purple-500/20 shadow-2xl">
            {/* Real Camera Feed */}
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="absolute inset-0 w-full h-full object-cover"
            />
            
            {/* Overlay when camera is not available */}
            {!stream && (
              <div className="absolute inset-0 bg-gradient-to-br from-gray-800 to-gray-900 flex items-center justify-center">
                <div className="text-center">
                  <div className="w-24 h-24 mx-auto mb-4 rounded-full bg-gradient-to-br from-purple-600/30 to-blue-500/30 flex items-center justify-center border border-purple-500/30">
                    <Activity className="w-12 h-12 text-purple-400" />
                  </div>
                  <p className="text-gray-300 text-lg font-medium">Initializing Camera...</p>
                </div>
              </div>
            )}
            
            {/* Camera frame overlay */}
            <div className="absolute inset-0 pointer-events-none">
              <div className="absolute inset-0 border-2 border-purple-500/10 rounded-3xl" />
            </div>
          </div>
        </motion.div>

        {/* BOTTOM - Question Panel */}
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          className="w-full max-w-3xl space-y-4"
        >
          {/* Question */}
          <AnimatePresence mode="wait">
            {isLoadingQuestion ? (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="bg-gray-800/40 backdrop-blur-2xl border border-gray-700/50 rounded-2xl p-6 shadow-xl text-center"
              >
                <div className="flex items-center justify-center space-x-2">
                  <div className="w-2 h-2 bg-purple-400 rounded-full animate-bounce" />
                  <p className="text-gray-200 font-medium">Loading question from agent...</p>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key={currentQuestion}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                className="bg-gray-800/40 backdrop-blur-2xl border border-gray-700/50 rounded-2xl p-6 shadow-xl"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-bold text-purple-300 uppercase tracking-widest">
                    Question {currentQuestion} of {totalQuestionsFromAgent}
                  </span>
                  {currentQuestionData?.difficulty && (
                    <span className={`text-xs font-bold px-2 py-1 rounded ${
                      currentQuestionData.difficulty === 'easy' ? 'bg-green-500/20 text-green-400' :
                      currentQuestionData.difficulty === 'medium' ? 'bg-yellow-500/20 text-yellow-400' :
                      'bg-red-500/20 text-red-400'
                    }`}>
                      {currentQuestionData.difficulty.toUpperCase()}
                    </span>
                  )}
                </div>
                <p className="text-white text-xl text-center font-medium leading-relaxed whitespace-pre-wrap">
                  {currentQuestionData?.text || 'Loading...'}
                </p>
              </motion.div>
            )}
          </AnimatePresence>

          {questionError && !isLoadingQuestion && (
            <div className="bg-red-500/10 border border-red-500/40 rounded-2xl p-4 text-center space-y-3">
              <p className="text-red-200 text-sm">{questionError}</p>
              <button
                type="button"
                onClick={retryQuestion}
                className="px-5 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg font-bold"
              >
                Try again
              </button>
            </div>
          )}

          {submitError && (
            <div className="bg-red-500/10 border border-red-500/40 rounded-2xl p-4 text-center space-y-3">
              <p className="text-red-200 text-sm">{submitError}</p>
              <button
                type="button"
                onClick={() => {
                  const finalAnswer = (answerText + (interimText ? ' ' + interimText : '')).trim();
                  if (finalAnswer && submitRef.current) submitRef.current(finalAnswer);
                }}
                className="px-5 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg font-bold"
              >
                Retry
              </button>
            </div>
          )}

          {/* Answer Input Section */}
          {!isLoadingQuestion && currentQuestionData && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="bg-gray-800/40 backdrop-blur-2xl border border-gray-700/50 rounded-2xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <label className="text-sm font-bold text-gray-200 uppercase tracking-widest">Your Answer</label>
                {speechSupported ? (
                  <button
                    type="button"
                    onClick={isListening ? stopListening : startListening}
                    className={`flex items-center space-x-2 px-4 py-1.5 rounded-full text-sm font-bold transition-all ${
                      isListening
                        ? 'bg-red-500/20 text-red-300 border border-red-500/50 animate-pulse'
                        : 'bg-purple-500/20 text-purple-200 border border-purple-500/50 hover:bg-purple-500/30'
                    }`}
                  >
                    <span className="text-base">{isListening ? '🔴' : '🎤'}</span>
                    <span>{isListening ? 'Stop & Listening...' : 'Speak Answer'}</span>
                  </button>
                ) : (
                  <span className="text-xs text-yellow-400">Voice input not supported in this browser — please type.</span>
                )}
              </div>
              <textarea
                value={isListening ? (answerText + (interimText ? (answerText ? ' ' : '') + interimText : '')) : answerText}
                onChange={(e) => {
                  // Only allow manual edits when not actively listening
                  if (!isListening) setAnswerText(e.target.value);
                }}
                readOnly={isListening}
                onPaste={handleAnswerPaste}
                onDrop={(event) => event.preventDefault()}
                placeholder={speechSupported ? 'Tap "Speak Answer" and start talking — your words appear here...' : 'Type your answer here...'}
                className="w-full h-24 bg-gray-900/50 border border-gray-600/50 rounded-lg p-3 text-white placeholder-gray-400 focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 outline-none transition-all resize-none"
              />
              {isListening && (
                <p className="text-xs text-purple-300 flex items-center space-x-1">
                  <span className="w-2 h-2 bg-red-500 rounded-full animate-pulse" />
                  <span>Listening — speak clearly. Tap "Stop" when finished.</span>
                </p>
              )}
              
              {isSavingAnswer && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="flex items-center space-x-2 text-purple-300 text-sm"
                >
                  <span className="w-2 h-2 bg-purple-400 rounded-full animate-bounce" />
                  <span>Recording your answer...</span>
                </motion.div>
              )}
            </motion.div>
          )}

          {/* Voice Status */}
          <div className="flex flex-col items-center space-y-3">
            <motion.div
              key={interviewState}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className={`flex items-center space-x-2 text-white font-bold`}
            >
              <span className="text-lg">{interviewState === 'speaking' ? '🎤' : interviewState === 'listening' ? '👂' : '⏳'}</span>
              <span>{interviewState === 'speaking' ? 'AI Speaking' : interviewState === 'listening' ? 'Listening to you' : 'Processing...'}</span>
            </motion.div>

            <WaveformBars isActive={interviewState !== 'processing'} />
          </div>

          {/* Controls */}
          <div className="flex items-center justify-center gap-3 pt-4 flex-wrap">
            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              onClick={handleEndInterview}
              className="flex items-center space-x-2 px-6 py-3 bg-gray-800/50 hover:bg-gray-800 border border-gray-700 text-white rounded-xl transition-all"
            >
              <X className="w-4 h-4" />
              <span className="font-medium">End Interview</span>
            </motion.button>

            {!isSavingAnswer && !isLoadingQuestion && currentQuestionData && (
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={() => {
                  // Stop listening first so any final words are captured
                  if (isListening) stopListening();
                  const finalAnswer = (answerText + (interimText ? ' ' + interimText : '')).trim();
                  if (!finalAnswer) {
                    setNotice('Please speak or type your answer before submitting.');
                    return;
                  }
                  submitAnswerToAgent(finalAnswer);
                }}
                className="px-8 py-3 bg-gradient-to-r from-green-600 to-green-500 text-white rounded-xl font-bold transition-all shadow-lg"
              >
                Submit Answer
              </motion.button>
            )}
          </div>
        </motion.div>
      </div>

      {monitoringRef.current && fullscreenSupportedRef.current && !isFullscreen && proctoringStatus === 'active' && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[90]">
          <button
            type="button"
            onClick={enterFullscreen}
            className="px-6 py-3 bg-purple-600 hover:bg-purple-500 text-white rounded-xl font-bold shadow-2xl"
          >
            Return to full screen
          </button>
        </div>
      )}

      {notice && (
        <div role="alertdialog" aria-live="assertive" className="fixed inset-0 z-[110] bg-black/60 flex items-center justify-center p-6">
          <div className="max-w-sm w-full bg-gray-900 border border-gray-700 rounded-2xl p-6 text-center space-y-4">
            <p className="text-white">{notice}</p>
            <button
              type="button"
              onClick={() => setNotice('')}
              className="px-6 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg font-bold"
            >
              OK
            </button>
          </div>
        </div>
      )}

      {confirmEndOpen && (
        <div role="alertdialog" aria-live="assertive" className="fixed inset-0 z-[110] bg-black/60 flex items-center justify-center p-6">
          <div className="max-w-sm w-full bg-gray-900 border border-gray-700 rounded-2xl p-6 text-center space-y-4">
            <p className="text-white font-medium">End the interview now?</p>
            <p className="text-gray-400 text-sm">Your answers so far are saved. You cannot rejoin this interview.</p>
            <div className="flex justify-center gap-3">
              <button
                type="button"
                onClick={() => setConfirmEndOpen(false)}
                className="px-5 py-2 bg-gray-800 border border-gray-700 text-white rounded-lg"
              >
                Keep going
              </button>
              <button
                type="button"
                onClick={confirmEndInterview}
                className="px-5 py-2 bg-red-600 hover:bg-red-500 text-white rounded-lg font-bold"
              >
                End interview
              </button>
            </div>
          </div>
        </div>
      )}

      {(proctoringStatus === 'starting' || proctoringStatus === 'unavailable') && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-gray-900 border border-gray-700 rounded-2xl p-6 text-center space-y-4">
            {proctoringStatus === 'starting' ? (
              <>
                <div className="w-10 h-10 mx-auto border-4 border-purple-400 border-t-transparent rounded-full animate-spin" />
                <p className="text-white font-medium">Starting proctoring...</p>
              </>
            ) : (
              <>
                <p className="text-white font-medium">{proctoringMessage || 'Proctoring could not start.'}</p>
                <div className="flex justify-center gap-3">
                  <button
                    type="button"
                    onClick={retryProctoring}
                    className="px-5 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg font-bold"
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/candidate/dashboard')}
                    className="px-5 py-2 bg-gray-800 border border-gray-700 text-white rounded-lg"
                  >
                    Leave
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default Interview;
