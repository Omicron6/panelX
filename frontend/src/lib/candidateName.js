// Name shown for a stored interview. Only real stored data, never an invented name.
// Older admin-created sessions stored the job role in candidate_name, so only names the
// candidate typed (or an account email) are trusted.
export function displayName(session) {
  const name = String(session?.candidate_name || '').trim();
  if (name && session?.candidate_name_source === 'candidate') return name;
  if (name.includes('@')) return name.split('@')[0];
  return 'Unnamed candidate';
}
