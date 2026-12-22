const clamp01 = (value) => Math.max(0, Math.min(1, value));

const average = (values) => {
  if (!values.length) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
};

const median = (values) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

// FaceMesh landmark indexes: 1 = nose tip, 33 / 263 = outer eye corners.
const NOSE_TIP = 1;
const EYE_OUTER_A = 33;
const EYE_OUTER_B = 263;

// How many face-present frames define the candidate's "looking at the screen" posture (~2.5 s at 12 fps).
const CALIBRATION_SAMPLES = 30;
// Head turn (nose offset from the eye midpoint, in eye-distances) that counts as fully turned away.
const YAW_FULL_TURN = 0.3;
// Vertical tolerance is much looser: people look down at keyboards and notes while thinking.
const PITCH_FULL_TILT = 0.55;

export function createVisionIntelEngine(options = {}) {
  const config = {
    modelAssetPath:
      options.modelAssetPath ||
      'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
    maxFaces: options.maxFaces || 2,
    fps: options.fps || 12,
  };

  let running = false;
  let faceLandmarker = null;
  let rafId = null;
  let lastVideoTime = -1;
  let frameIntervalMs = Math.round(1000 / config.fps);
  let lastFrameAt = 0;
  let prevNose = null;

  // Calibration of the candidate's neutral posture (relative to the eye line, so seating position does not matter).
  const calibration = [];
  let baseline = null;

  const history = [];

  const pushHistory = (sample) => {
    history.push(sample);
    if (history.length > 90) {
      history.shift();
    }
  };

  const buildSnapshot = () => {
    if (!history.length) {
      // Nothing analysed yet: report "no data" rather than an alarm.
      return {
        sample_count: 0,
        calibrated: false,
        face_count: 0,
        face_presence_ratio: 0,
        gaze_offscreen_ratio: 0,
        head_turn_ratio: 0,
        eye_contact: 0,
        attention_score: 0,
        confidence_proxy: 0,
        stress_proxy: 0,
        quality_score: 0,
        anomaly_flags: [],
      };
    }

    const presence = average(history.map((h) => (h.facePresent ? 1 : 0)));
    const faceCountAvg = average(history.map((h) => h.faceCount));
    const gazeOffscreen = average(history.map((h) => h.gazeOffscreen));
    const headTurn = average(history.map((h) => h.headTurn));
    const pitchTilt = average(history.map((h) => h.pitchTilt || 0));
    const jitter = average(history.map((h) => h.jitter));

    const eyeContact = clamp01((1 - gazeOffscreen) * presence);
    const attentionScore = clamp01((1 - (0.6 * gazeOffscreen + 0.4 * headTurn)) * presence);
    const confidenceProxy = clamp01(0.55 * eyeContact + 0.45 * (1 - jitter));
    const stressProxy = clamp01(0.65 * jitter + 0.35 * gazeOffscreen);

    // Share of the last ~3 s (36 frames) in which the head was clearly turned (>= ~22 degrees from neutral).
    const recent = history.slice(-36);
    const turnedShare = recent.length ? recent.filter((h) => h.headTurn > 0.5 && h.facePresent).length / recent.length : 0;

    const anomalyFlags = [];
    if (faceCountAvg > 1.2) anomalyFlags.push('multiple_people_detected');
    // Sustained sideways turn (mostly turned for ~2 of the last 3 s) or an extreme tilt averaged over the window.
    // Never raised until the candidate's neutral posture has been calibrated.
    if (baseline && recent.length >= 18 && (turnedShare >= 0.7 || pitchTilt > 0.9)) anomalyFlags.push('offscreen_focus_drop');
    if (presence < 0.6) anomalyFlags.push('low_face_presence');
    // Camera covered / candidate absent: almost no face detected across the window
    if (presence < 0.15) anomalyFlags.push('camera_blocked');

    return {
      sample_count: history.length,
      calibrated: Boolean(baseline),
      face_count: Number(faceCountAvg.toFixed(2)),
      face_presence_ratio: Number(presence.toFixed(3)),
      gaze_offscreen_ratio: Number(gazeOffscreen.toFixed(3)),
      head_turn_ratio: Number(headTurn.toFixed(3)),
      eye_contact: Number(eyeContact.toFixed(3)),
      attention_score: Number(attentionScore.toFixed(3)),
      confidence_proxy: Number(confidenceProxy.toFixed(3)),
      stress_proxy: Number(stressProxy.toFixed(3)),
      quality_score: Number((presence * (1 - jitter)).toFixed(3)),
      anomaly_flags: anomalyFlags,
    };
  };

  const analyzeFace = (faceLandmarks) => {
    if (!faceLandmarks || !faceLandmarks.length) {
      prevNose = null;
      return {
        facePresent: false,
        faceCount: 0,
        gazeOffscreen: 1,
        headTurn: 1,
        pitchTilt: 1,
        jitter: 0.6,
      };
    }

    const face = faceLandmarks[0];
    const nose = face[NOSE_TIP];
    const eyeA = face[EYE_OUTER_A];
    const eyeB = face[EYE_OUTER_B];

    let jitter = 0;
    if (nose && prevNose) {
      const move = Math.hypot(nose.x - prevNose.x, nose.y - prevNose.y);
      jitter = clamp01(move * 20);
    }
    prevNose = nose ? { x: nose.x, y: nose.y } : null;

    if (!nose || !eyeA || !eyeB) {
      // Face found but pose landmarks missing: do not guess a penalty.
      return { facePresent: true, faceCount: faceLandmarks.length, gazeOffscreen: 0, headTurn: 0, pitchTilt: 0, jitter };
    }

    // Pose relative to the eye line, in eye-distances: independent of where the candidate sits in the frame.
    const eyeDistance = Math.hypot(eyeB.x - eyeA.x, eyeB.y - eyeA.y) || 1e-6;
    const yaw = (nose.x - (eyeA.x + eyeB.x) / 2) / eyeDistance;
    const pitch = (nose.y - (eyeA.y + eyeB.y) / 2) / eyeDistance;

    if (!baseline) {
      calibration.push({ yaw, pitch });
      if (calibration.length >= CALIBRATION_SAMPLES) {
        baseline = {
          yaw: median(calibration.map((s) => s.yaw)),
          pitch: median(calibration.map((s) => s.pitch)),
        };
      }
      return { facePresent: true, faceCount: faceLandmarks.length, gazeOffscreen: 0, headTurn: 0, pitchTilt: 0, jitter };
    }

    const headTurn = clamp01(Math.abs(yaw - baseline.yaw) / YAW_FULL_TURN);
    const pitchTilt = clamp01(Math.abs(pitch - baseline.pitch) / PITCH_FULL_TILT);
    const gazeOffscreen = clamp01(0.8 * headTurn + 0.2 * pitchTilt);

    return {
      facePresent: true,
      faceCount: faceLandmarks.length,
      gazeOffscreen,
      headTurn,
      pitchTilt,
      jitter,
    };
  };

  const loop = (videoElement) => {
    if (!running || !faceLandmarker || !videoElement) return;

    const now = performance.now();
    if (now - lastFrameAt < frameIntervalMs) {
      rafId = requestAnimationFrame(() => loop(videoElement));
      return;
    }

    if (videoElement.readyState >= 2 && videoElement.currentTime !== lastVideoTime) {
      lastVideoTime = videoElement.currentTime;
      lastFrameAt = now;

      const result = faceLandmarker.detectForVideo(videoElement, now);
      const sample = analyzeFace(result.faceLandmarks || []);
      pushHistory(sample);
    }

    rafId = requestAnimationFrame(() => loop(videoElement));
  };

  return {
    async init() {
      const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');

      const vision = await FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm'
      );

      const create = (delegate) =>
        FaceLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: config.modelAssetPath,
            delegate,
          },
          runningMode: 'VIDEO',
          numFaces: config.maxFaces,
        });

      try {
        faceLandmarker = await create('GPU');
      } catch (gpuError) {
        console.warn('[Vision] GPU delegate failed, falling back to CPU:', gpuError);
        faceLandmarker = await create('CPU');
      }
    },

    start(videoElement) {
      if (!faceLandmarker || !videoElement || running) return;
      running = true;
      loop(videoElement);
    },

    stop() {
      running = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    },

    snapshot() {
      return buildSnapshot();
    },

    dispose() {
      this.stop();
      if (faceLandmarker) {
        faceLandmarker.close();
      }
      faceLandmarker = null;
      prevNose = null;
      baseline = null;
      calibration.length = 0;
      history.length = 0;
    },
  };
}
