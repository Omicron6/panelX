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
