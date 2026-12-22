// Shared fetch wrapper: timeout + retry for the Render free-tier cold start,
// and a global "server is waking up" signal that ServerWakeBanner displays.

const WAKING_EVENT = 'panelx:server-waking';

let wakingCount = 0;
const adjustWaking = (delta) => {
  wakingCount = Math.max(0, wakingCount + delta);
  window.dispatchEvent(new CustomEvent(WAKING_EVENT, { detail: { waking: wakingCount > 0 } }));
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class RetryableResponseError extends Error {}

export const WAKING_EVENT_NAME = WAKING_EVENT;

export function getApiRoot() {
  const base = (process.env.REACT_APP_API_URL || 'http://localhost:8001').replace(/\/$/, '');
  return base.endsWith('/api') ? base : `${base}/api`;
}

/**
 * fetch() with a timeout and automatic retries.
 *
 * Retries on: network errors, timeouts, and 502/503/504 answers that are NOT JSON
 * (those come from the hosting proxy while the server wakes up). JSON errors from
 * our own API (including its 502 "AI unavailable") are returned to the caller as-is.
 *
 * @param {string} url full URL
 * @param {RequestInit} options normal fetch options
 * @param {{timeoutMs?: number, retries?: number, silent?: boolean, slowAfterMs?: number}} cfg
 */
export async function apiFetch(url, options = {}, cfg = {}) {
  const { timeoutMs = 60000, retries = 4, silent = false, slowAfterMs = 6000 } = cfg;
  let attempt = 0;
  let counted = false;

  const markWaking = () => {
    if (!silent && !counted) {
      counted = true;
      adjustWaking(1);
    }
  };

  try {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      const slowTimer = setTimeout(markWaking, slowAfterMs);
      try {
        const response = await fetch(url, { ...options, signal: controller.signal });
        const contentType = response.headers.get('content-type') || '';
        if ([502, 503, 504].includes(response.status) && !contentType.includes('application/json')) {
          throw new RetryableResponseError(`HTTP ${response.status}`);
        }
        return response;
      } catch (error) {
        const retryable =
          error instanceof RetryableResponseError ||
          error?.name === 'AbortError' ||
          error instanceof TypeError;
        if (!retryable || attempt >= retries) throw error;
        markWaking();
        attempt += 1;
        await sleep(Math.min(2000 * attempt, 8000));
      } finally {
        clearTimeout(timeout);
        clearTimeout(slowTimer);
      }
    }
  } finally {
    if (counted) adjustWaking(-1);
  }
}

/** Fire-and-forget request that wakes a sleeping backend before the user needs it. */
export function warmUpServer() {
  const root = getApiRoot().replace(/\/api$/, '');
  apiFetch(`${root}/`, {}, { silent: true, retries: 0, timeoutMs: 90000 }).catch(() => {});
}
