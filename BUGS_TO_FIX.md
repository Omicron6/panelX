# PanelX: Bugs and Changes To Fix

Source: read-only audit. Nothing here has been fixed yet.
Frontend items come from a code review and are not re-verified, so confirm each one before fixing. Line numbers are approximate.

Legend: `[ ]` open, `[x]` done. Severity: **C** critical, **H** high, **M** medium, **L** low.

---

## Before anything else (repo and ops)

- [ ] **C1 Rotate AWS keys.** The key in `backend/.env` (and likely Render) was created as a **root** access key and has been pasted in chat. Delete it. Create an IAM user limited to `bedrock:InvokeModel`. Deactivate every other key that was shared. Put the new key only in Render env vars and local `.env`.
- [ ] **Decide the source of truth.** Local `main` equals `origin/main` (`6338e9f`) plus 4 uncommitted files (`backend/server.py`, `AdminLayout.js`, `admin/Results.js`, `candidate/Interview.js`). Render is on `dc1085b`, Vercel on `6338e9f`. Commit or discard the 4 files, then redeploy both from the same commit.
- [ ] Atlas: replace `0.0.0.0/0` with a narrower rule if possible; replace the `readWriteAnyDatabase` user with one scoped to the app database.

---

## P0: Security and data integrity

- [ ] **C2 No authentication or authorization.** Login accepts any email plus a 3+ character password and a client-chosen `user_type`. No route or WebSocket checks a token.
  Fix: hashed passwords, JWT with a role claim, `require_role("admin")` on admin routes, ownership checks on session routes.
- [ ] **C3 Any visitor can read all candidate data.** `GET /interview/sessions` returns full documents (resume, JD, answers, scores, decision) with no auth and an unbounded `limit`. Confirmed live.
  Fix: auth, role filter, trimmed projection, `limit` bounded (1-100), pagination.
- [ ] **C4 Decisions overwritten, finished sessions still accept writes.** No status check on `/answer`, `/question`, `/behavior`, `/decision`. Live example: session `b44da2f5` has `proctoring.terminated=true` but `final_decision=Rejected`, `status=completed`.
  Fix: reject unless `status == "in_progress"`; make `final_decision` write-once.
- [ ] **H1 Double-submit double-scores.** `/answer` never checks whether `question_id` was already evaluated.
  Fix: 409 if already evaluated; atomic Mongo update.
- [ ] **H11 No input limits.** No max length on resume, answer, JD, audio chunks; `/interview/intel` takes arbitrary JSON; `difficulty` and `question_type` are free text (`null` difficulty breaks the generator).
  Fix: `Field(max_length=...)`, `Literal` enums, request-size limit.
- [ ] **H10 WebSocket.** Unauthenticated, keyed only by session id (a second connection replaces the first), no Origin check, no message size cap, crashes on non-dict `data`.
- [ ] **H12 Intel log.** `frontend/intel storage` is about 24 MB, unbounded, stores audio-derived data, sits in the frontend folder, and anyone can write to it.
  Fix: move out of the web root, rotate or TTL, strip audio, require auth. Delete the local file.
- [ ] CORS: default `*` with `allow_credentials=True`. Use an explicit origin list.
- [ ] Do not return raw exception text or provider errors to clients.

## P1: Reliability

- [ ] **C5 Event loop blocked by LLM calls.** `call_llm` uses synchronous `requests`/`boto3` inside `async def` handlers; one slow call stalls every other request on that worker.
  Fix: `asyncio.to_thread` or async clients; cap concurrency; tighter timeouts.
- [ ] **C6 In-memory agent state.** `StrandsInterviewAgent.sessions` holds context and evaluations. After a restart or Render sleep, `/question` fails with "Context not built", and `/decision` stores `{"error": ...}` as the final decision with HTTP 200.
  Fix: make the agent stateless; load context and evaluations from MongoDB on every call.
- [ ] **H2 Failed evaluation becomes a real score.** The `except` path returns score 5; the parser also defaults to 5 when no `SCORE:` line parses (for example `**Score:** 8/10`).
  Fix: return 502 or store `score=None`, exclude from averages; parse more tolerantly.
- [ ] **H9 LLM failure is hidden.** Canned question or "General assessment" context is returned with HTTP 200.
  Fix: clear error, or a visible `degraded` flag stored on the session.
- [ ] **H20 Cold start (Render free).** No timeout, retry or banner in the frontend. First call took about 27 s live.
  Fix: small API client with timeout, retry on 502/503, "waking server" banner.
- [ ] Provider fallback: default `LLM_PROVIDER` does not fall back; worst case about 2 x 60 s per call; new `boto3` client on every call; `generation_source` records the configured provider rather than the one that answered. Verify configured model IDs exist for your keys.
- [ ] `/preview` can generate up to 20 questions serially (minutes, blocking). `MAX_QUESTIONS` and `should_continue()` are never enforced.
- [ ] Agent memory dict is never evicted (grows with every preview and session).

## P2: Interview flow (frontend, `Interview.js` and libs)

- [ ] **C7 Proctoring silently off.** If MediaPipe fails to load (CDN or model fetch, GPU delegate), no violations are possible and the app sends fabricated "normal" metrics (face count 1, attention 0.82...).
  Fix: fail closed or show "proctoring unavailable"; never fabricate metrics; self-host the WASM and model; CPU fallback.
- [ ] **H13 Stale closure on auto-submit.** The speech recognizer is created once, so its callbacks keep the first render's `currentQuestionData` and `sessionId`. Later answers can post Q1's id.
  Fix: latest values in refs, or a recognizer per question.
- [ ] **H14 Tab-switch termination with `sessionId = null`.** The `visibilitychange` effect captures state from before the session exists: decision call skipped, `"null"` saved to sessionStorage, results fetch `/results/null`.
- [ ] **H15 Media not stopped.** Cleanup closes over a null `stream`; timer expiry navigates without calling the decision endpoint and without stopping the camera and mic.
- [ ] **H16 TTS can stall.** The whole flow depends on `onend`, which Chrome can drop. `cancel()` fires `onerror`, which is wired to the same `onEnd`, so interrupting speech can advance twice or early.
  Fix: watchdog timeout, once-only `onEnd`, ignore `canceled`/`interrupted`.
- [ ] **H17 Answers and questions silently lost or faked.** Submit failure (or a client-fallback question id) drops the answer and advances; question-fetch failure uses hardcoded generic questions with no notice.
  Fix: retry, then show an error with resubmit; flag the session as degraded.
- [ ] **H18 Hardcoded demo session.** If the id lookup fails, a new "Software Developer Role" session is created that the admin never sees. Gate behind a dev flag and show an error instead.
- [ ] **H21 Proctoring bypasses.** Only tab-hidden is detected (no blur, no fullscreen-exit detection); paste allowed in the answer box; denied camera permission only shows an alert and the interview continues.
- [ ] Intel `setInterval` is rebuilt whenever `interviewState` changes (burst packets, timing drift); the behavior-upload condition uses a stale `currentQuestion`.
- [ ] Gaze score uses nose position only, so an off-centre seat or looking down causes strikes. "Stress" and "confidence" are pseudo-metrics and should not influence hiring decisions.
- [ ] Silence auto-submit at 4.5 s can cut off a thinking pause; add a visible countdown and a cancel.
- [ ] `||` fallbacks send fake non-zero values when a real metric is 0.
- [ ] Question count (5), timer (1800 s) and difficulty ("easy") are hardcoded; read them from the session.
- [ ] Remove the `eslint-disable react-hooks/exhaustive-deps` lines after the closure fixes.

## P3: Quality (LLM handling, results, data)

- [ ] **H3 Non-answer guard misfires.** Any answer under 120 chars containing "not sure", "no idea", "i have no", "not familiar" scores 1, even a real answer.
- [ ] **H4 Prompt injection.** Answer, resume and JD are placed raw in prompts; an answer containing `SCORE: 10/10` can influence the parser.
  Fix: delimiters, instruct the model to ignore instructions inside them, structured output, length caps.
- [ ] **H5 Question cleanup corrupts content.** All backticks removed; `--`, `==`, `__` replaced by spaces (`__init__` becomes " init "); `?` appended even to coding tasks; markers like `note:` and `\n*` truncate the question.
  Fix: ask for JSON output instead of regex-stripping prose.
- [ ] **H6 Duplicate questions.** The generator is never told which questions were asked. Live: one C++ question appears 8 times in a single session.
- [ ] **H7 Role and skills parsing.** `role` is the first line of the JD (often the whole paragraph) and `skills_required` is one text blob. Fix in the CreateSession form and `build_context`.
- [ ] **H8 Fabricated result scores.** `technical = overall*1.02`, `behavioral = overall*0.98` (can exceed 10); real `behavior_score` ignored; default strengths shown even for Incomplete or Disqualified sessions.
- [ ] `/behavior` overwrites the previous analysis each call; missing behavior data defaults to 5.0 (adds 1.5 points to everyone).
- [ ] Speech analyzer transcription is a placeholder, so its anomaly score is computed on placeholder text. Implement STT or drop the claim.
- [ ] Dead fallback in the evaluator (React-specific terms, effectively unreachable) can fabricate scores; remove it.
- [ ] Admin pages: invented candidate names (`MOCK_CANDIDATE_NAMES`) and fake dashboard stats shown as real. Fine for a demo, label or remove for real use.
- [ ] Privacy: no consent screen for camera, mic, face metrics and audio. Add a consent gate, a policy link and a retention statement.

## P4: Hygiene and tests

- [ ] Replace `alert()` and `confirm()` with in-app dialogs.
- [ ] Accessibility: `aria-live` on proctoring warnings, low-contrast small text, mobile layout, no iOS Safari support (Web Speech, element fullscreen).
- [ ] Fix mojibake (emoji and dashes saved with the wrong encoding).
- [ ] Dead code: `streamVisionSession.js` (shared static token, nothing publishes video), `currentEvaluation` state, `ConnectionManager.send_message`, `voice_chunk` stub, unused `python-jose`, `passlib`, `python-multipart`.
- [ ] Dependencies: `@react-three/drei <10` conflicts with `@react-three/fiber ^9` (needs `--legacy-peer-deps`); unpinned external tarball `@emergentbase/visual-edits`; both `yarn.lock` and `package-lock.json` tracked (keep one); many unused UI packages; CRA/CRACO is deprecated (consider Vite); `dotenv` used by `craco.config.js` but not declared.
- [ ] `.env.example` missing `REACT_APP_WS_URL`; API base URL is resolved differently on several pages (use one `lib/api.js`).
- [ ] Reword the "Recording" badge (no video is recorded; metrics and audio chunks are sent).
- [ ] Dead links: "Forgot password", "Create account", "Request access".
- [ ] Remove noisy `console.log` calls (including per-answer scores and every audio chunk).
- [ ] Replace deprecated `datetime.utcnow()` and `@app.on_event`.
- [ ] Update `SETUP_GUIDE.md`: it mixes zip and clone instructions and still says the AWS keys are "already set".
- [ ] Add automated tests (none exist). Suggested starting set:
  - Backend (pytest, mocked `call_llm`): auth required (401/403), session list has no resume/JD, one evaluation per `question_id`, no writes on non-`in_progress` sessions, decision is write-once, `limit` bounds, evaluator guard on real answers containing "not sure", parser handles `**Score:** 8/10`, questions keep `__init__` and backticks, no trailing `?` on coding tasks, `/` responds while an LLM call is in flight.
  - Frontend (Jest + RTL + MSW, Playwright E2E): route guards redirect to `/login`, auto-submit posts the current question's id, submit failure is shown and retryable, last answer calls decision once and stops all tracks, timer expiry calls decision, 3 tab switches send `terminated=true` with a real `session_id`, vision init failure shows "proctoring unavailable", works with no Web Speech or `speechSynthesis`, 40 s cold start shows a banner.

---

## If time is short, do these first (demo-critical)

1. C1 rotate keys.
2. H13 wrong question id on auto-submit.
3. H14 null session on tab-switch termination.
4. H15 camera left on.
5. H16 TTS stall watchdog.
6. C6 stateless agent, so a Render sleep does not break a live interview.
