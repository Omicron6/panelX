// Name shown for a stored interview. Only real stored data, never an invented name.
// Older admin-created sessions stored the job role in candidate_name, so only names the
// candidate typed (or an account email) are trusted.
// Short job role for labels. Old sessions stored the whole job description as the role.
export function roleLabel(session, max = 60) {
  const role = String(session?.context?.role || session?.role || '').replace(/\s+/g, ' ').trim();
  if (!role) return 'Interview session';
  return role.length > max ? `${role.slice(0, max - 1).trimEnd()}…` : role;
}

export function displayName(session) {
  const name = String(session?.candidate_name || '').trim();
  if (name && session?.candidate_name_source === 'candidate') return name;
  if (name.includes('@')) return name.split('@')[0];
  return 'Unnamed candidate';
}

// ---- Which interviews belong to the candidate using this browser ----
const MY_SESSIONS_KEY = 'my_session_ids';

export function rememberMySession(sessionId) {
  if (!sessionId) return;
  try {
    const ids = JSON.parse(localStorage.getItem(MY_SESSIONS_KEY) || '[]');
    if (!ids.includes(sessionId)) localStorage.setItem(MY_SESSIONS_KEY, JSON.stringify([...ids, sessionId].slice(-50)));
  } catch (e) {
    localStorage.setItem(MY_SESSIONS_KEY, JSON.stringify([sessionId]));
  }
  localStorage.setItem('last_session_id', sessionId);
}

function myNames() {
  return [localStorage.getItem('candidate_name'), (localStorage.getItem('user_email') || '').split('@')[0]]
    .map((n) => (n || '').trim().toLowerCase())
    .filter(Boolean);
}

// True when this interview was taken in this browser, or under this candidate's own name.
export function isMySession(session) {
  if (!session) return false;
  let ids = [];
  try { ids = JSON.parse(localStorage.getItem(MY_SESSIONS_KEY) || '[]'); } catch (e) { ids = []; }
  if (ids.includes(session.id) || localStorage.getItem('last_session_id') === session.id) return true;
  if (session.candidate_name_source !== 'candidate') return false;
  return myNames().includes(String(session.candidate_name || '').trim().toLowerCase());
}
