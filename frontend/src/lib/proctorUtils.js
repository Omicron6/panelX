// Utilities for proctoring warnings (voice + popup) and speech-to-text.

// ---------- Text-to-Speech ----------

let _lastWarnAt = 0;
let _preferredVoice = null;

// Names of higher-quality natural voices across browsers/OSes, in priority order.
const _NATURAL_VOICE_HINTS = [
  'Google US English',
  'Microsoft Aria', 'Microsoft Jenny', 'Microsoft Guy', 'Microsoft Michelle',
  'Samantha', 'Zira', 'Natural', 'Neural',
];

function pickPreferredVoice() {
  if (typeof window === 'undefined' || !window.speechSynthesis) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || !voices.length) return null;

  // Prefer an English voice matching one of our natural-voice hints
  for (const hint of _NATURAL_VOICE_HINTS) {
    const match = voices.find(
      (v) => v.lang && v.lang.toLowerCase().startsWith('en') && v.name.includes(hint)
    );
    if (match) return match;
  }
  // Otherwise any en-US voice
  const enUS = voices.find((v) => v.lang === 'en-US');
  return enUS || voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('en')) || voices[0];
}

// Voices load asynchronously — refresh our pick when they arrive.
if (typeof window !== 'undefined' && window.speechSynthesis) {
  _preferredVoice = pickPreferredVoice();
  window.speechSynthesis.onvoiceschanged = () => {
    _preferredVoice = pickPreferredVoice();
  };
}

/**
 * Speak text aloud using the browser's Speech Synthesis API with a
 * natural-sounding voice and slightly slower, warmer delivery.
 * onEnd fires when speech finishes (useful to know when TTS releases the mic).
 */
export function speak(text, { rate = 0.95, pitch = 1.05, volume = 1.0, onEnd, interrupt = true } = {}) {
  let finished = false;
  let watchdog = null;
  let keepAlive = null;

  // Runs onEnd at most once, however the utterance ends.
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(watchdog);
    clearInterval(keepAlive);
    if (onEnd) onEnd();
  };
  // The utterance was replaced by a newer one: its follow-up step is superseded, so do not run it.
  const abandon = () => {
    finished = true;
    clearTimeout(watchdog);
    clearInterval(keepAlive);
  };

  try {
    if (typeof window === 'undefined' || !window.speechSynthesis || !text) {
      finish();
      return;
    }
    if (interrupt) window.speechSynthesis.cancel();

    const utter = new SpeechSynthesisUtterance(text);
    const voice = _preferredVoice || pickPreferredVoice();
    if (voice) utter.voice = voice;
    utter.rate = rate;
    utter.pitch = pitch;
    utter.volume = volume;

    utter.onend = finish;
    utter.onerror = (event) => {
      const reason = event && event.error;
      if (reason === 'canceled' || reason === 'interrupted') abandon();
      else finish();
    };

    // Chrome sometimes never fires onend (hidden tab, long text, no voices). Never stall the interview.
    watchdog = setTimeout(finish, Math.min(90000, text.length * 90 + 5000));
    // Chrome also silently stops long utterances after ~15s; pause/resume keeps them going.
    keepAlive = setInterval(() => {
      const synth = window.speechSynthesis;
      if (synth.speaking && !synth.paused) {
        synth.pause();
        synth.resume();
      }
    }, 10000);

    window.speechSynthesis.speak(utter);
  } catch (e) {
    console.warn('speak failed:', e);
    finish();
  }
}

/**
 * Speak a short warning. Gentle by design: rate-limited so it never nags, and it
 * queues behind whatever is being said instead of cutting it off.
 */
export function speakWarning(text, { minGapMs = 8000 } = {}) {
  const now = Date.now();
  if (now - _lastWarnAt < minGapMs) return;
  _lastWarnAt = now;
  speak(text, { volume: 0.9, interrupt: false });
}

/** Make markdown/code symbols readable for text-to-speech. */
export function toSpeakableText(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' (a code sample is shown on screen) ')
    .replace(/[`*_#>]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// ---------- Anomaly flag -> human message mapping ----------

const FLAG_MESSAGES = {
  multiple_people_detected: {
    title: 'Multiple people detected',
    message: 'Please make sure you are alone in the frame.',
    voice: 'Warning. Please make sure you are alone during the interview.',
    severity: 'high',
    isViolation: true,
  },
  camera_blocked: {
    title: 'Camera blocked',
    message: 'Your camera appears to be covered. Please uncover it immediately.',
    voice: 'Warning. Your camera appears to be blocked. Please uncover it.',
    severity: 'high',
    isViolation: true,
  },
  window_blur: {
    title: 'You left the interview window',
    message: 'Clicking into another window or app during the interview is not allowed.',
    voice: 'Warning. Please stay in the interview window.',
    severity: 'high',
    isViolation: true,
  },
  fullscreen_exit: {
    title: 'You left full screen',
    message: 'The interview must stay in full screen. Press "Return to full screen" to continue.',
    voice: 'Warning. Please return to full screen.',
    severity: 'high',
    isViolation: true,
  },
  paste_attempt: {
    title: 'Pasting is not allowed',
    message: 'Answers must be spoken or typed by you. Pasted text was blocked.',
    voice: 'Warning. Pasting answers is not allowed.',
    severity: 'medium',
    isViolation: true,
  },
  tab_switch: {
    title: 'You left the interview tab',
    message: 'Switching tabs or windows during the interview is not allowed.',
    voice: 'Warning. Please do not switch tabs during the interview.',
    severity: 'high',
    isViolation: true,
  },
  no_face: {
    title: 'Face not detected',
    message: 'We can’t see you. Please stay in front of the camera.',
    voice: 'Please stay in front of the camera.',
    severity: 'medium',
    isViolation: true,
  },
  low_face_presence: {
    title: 'Please stay in view',
    message: 'Try to keep your face visible to the camera.',
    voice: 'Please keep your face visible to the camera.',
    severity: 'medium',
    isViolation: true,
  },
  offscreen_focus_drop: {
    title: 'Stay focused',
    message: 'Please keep your attention on the screen and avoid looking away.',
    voice: 'Please keep your focus on the screen.',
    severity: 'medium',
    isViolation: true,
  },
};

/**
 * Given a vision snapshot, pick the single most important warning (if any).
 * Returns null when everything looks fine.
 */
export function evaluateProctorWarning(snapshot) {
  if (!snapshot) return null;
  const flags = snapshot.anomaly_flags || [];
  if (!flags.length) return null;

  // Priority order: most serious first
  const priority = [
    'multiple_people_detected',
    'camera_blocked',
    'no_face',
    'low_face_presence',
    'offscreen_focus_drop',
  ];

  for (const flag of priority) {
    if (flags.includes(flag) && FLAG_MESSAGES[flag]) {
      return { flag, ...FLAG_MESSAGES[flag] };
    }
  }
  return null;
}

/** Look up the warning descriptor for a specific flag (e.g. 'tab_switch'). */
export function getWarningForFlag(flag) {
  const msg = FLAG_MESSAGES[flag];
  return msg ? { flag, ...msg } : null;
}

// ---------- Speech-to-Text (Web Speech API) ----------

/**
 * Create a speech recognizer that appends recognized text via onResult.
 * Returns null if the browser doesn't support it (e.g. Firefox).
 */
export function isSpeechRecognitionSupported() {
  if (typeof window === 'undefined') return false;
  return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function createSpeechRecognizer({ onResult, onError, onEnd, onStart, lang = 'en-US' } = {}) {
  if (typeof window === 'undefined') return null;
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) return null;

  const recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = lang;
  recognition.maxAlternatives = 1;

  let finalTranscript = '';
  let manuallyStopped = false;
  let isRunning = false;

  recognition.onstart = () => {
    isRunning = true;
    if (onStart) onStart();
  };

  recognition.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const transcript = event.results[i][0].transcript;
      if (event.results[i].isFinal) {
        finalTranscript += transcript + ' ';
      } else {
        interim += transcript;
      }
    }
    if (onResult) onResult({ finalTranscript: finalTranscript.trim(), interim });
  };

  recognition.onerror = (event) => {
    console.warn('[Speech] error:', event.error);
    // 'no-speech' and 'aborted' are normal/recoverable — keep going.
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed' || event.error === 'audio-capture') {
      manuallyStopped = true; // fatal errors — don't auto-restart
      if (onError) onError(event.error);
    } else if (onError) {
      onError(event.error);
    }
  };

  recognition.onend = () => {
    isRunning = false;
    // Auto-restart unless the user explicitly stopped it (recognition
    // stops on its own after silence or errors).
    if (!manuallyStopped) {
      setTimeout(() => {
        try {
          recognition.start();
        } catch (e) {
          console.warn('[Speech] restart failed:', e.message);
        }
      }, 250);
    } else if (onEnd) {
      onEnd();
    }
  };

  return {
    start() {
      manuallyStopped = false;
      finalTranscript = '';
      if (isRunning) return;
      try {
        recognition.start();
      } catch (e) {
        console.warn('[Speech] start failed:', e.message);
      }
    },
    stop() {
      manuallyStopped = true;
      try { recognition.stop(); } catch (e) { /* not running */ }
    },
    reset() {
      finalTranscript = '';
    },
    isSupported: true,
  };
}
