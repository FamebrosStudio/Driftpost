export const PROFILE_AVATAR_STYLES = [
  { id: 'lorelei', label: 'Illustrated' },
  { id: 'notionists', label: 'Minimal' },
  { id: 'avataaars', label: 'Classic' },
  { id: 'adventurer', label: 'Playful' },
];

function stableHash(value) {
  let hash = 2166136261;
  for (const char of String(value || 'driftpost')) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function createDefaultDisplayName(userId, email = '') {
  const firstNames = ['Avery', 'Jordan', 'Riley', 'Morgan', 'Casey', 'Taylor', 'Quinn', 'Cameron', 'Reese', 'Rowan', 'Skyler', 'Emerson'];
  const lastNames = ['Bennett', 'Harper', 'Ellis', 'Blake', 'Parker', 'Monroe', 'Reed', 'Hayes', 'Wells', 'Marlow', 'Sutton', 'Brooks'];
  const hash = Number.parseInt(stableHash(userId || email), 36) || 0;
  return `${firstNames[hash % firstNames.length]} ${lastNames[Math.floor(hash / firstNames.length) % lastNames.length]}`;
}

export function getProfileDisplayName(user, fallbackEmail = '') {
  const email = String(user?.email || fallbackEmail || '').trim();
  const metadata = user?.user_metadata || {};
  for (const candidate of [metadata.display_name, metadata.full_name, metadata.name]) {
    const name = String(candidate || '').trim();
    if (name && !name.includes('@') && name.toLowerCase() !== email.toLowerCase()) return name;
  }
  return createDefaultDisplayName(user?.id, email);
}

export function getProfileAvatarStyle(user) {
  const style = String(user?.user_metadata?.avatar_style || '');
  return PROFILE_AVATAR_STYLES.some((item) => item.id === style) ? style : PROFILE_AVATAR_STYLES[0].id;
}

export function diceBearAvatarUrl(seed, style = PROFILE_AVATAR_STYLES[0].id) {
  const safeStyle = PROFILE_AVATAR_STYLES.some((item) => item.id === style) ? style : PROFILE_AVATAR_STYLES[0].id;
  const avatarSeed = stableHash(seed || 'driftpost');
  const params = new URLSearchParams({
    seed: avatarSeed,
    backgroundColor: 'b6e3f4,c0aede,d1d4f9',
    radius: '50',
  });
  return `https://api.dicebear.com/9.x/${safeStyle}/svg?${params}`;
}

export function getProfileAvatarUrl(user) {
  // OAuth provider photos can be logos or business imagery. The profile UI
  // offers DiceBear styles only, so always render the selected generated avatar.
  return diceBearAvatarUrl(user?.id || user?.email, getProfileAvatarStyle(user));
}
