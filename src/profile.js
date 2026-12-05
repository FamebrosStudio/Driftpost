export const PROFILE_AVATAR_STYLES = [
  { id: 'micah', label: 'Portrait' },
  { id: 'thumbs', label: 'Friendly' },
  { id: 'shapes', label: 'Abstract' },
  { id: 'bottts-neutral', label: 'Tech' },
];

export const PROFILE_AVATAR_BUCKET = 'driftpost-avatars';
export const MAX_PROFILE_AVATAR_BYTES = 3 * 1024 * 1024;

const PROFILE_AVATAR_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/avif', 'avif'],
]);

export function validateProfileAvatarFile(file) {
  if (!file || typeof file !== 'object') return 'Choose an image to upload.';
  if (!PROFILE_AVATAR_TYPES.has(String(file.type || '').toLowerCase())) {
    return 'Use a JPG, PNG, WebP, or AVIF image.';
  }
  if (!Number.isFinite(file.size) || file.size <= 0) return 'The selected image is empty.';
  if (file.size > MAX_PROFILE_AVATAR_BYTES) return 'Profile images must be 3 MB or smaller.';
  return '';
}

export function profileAvatarExtension(file) {
  return PROFILE_AVATAR_TYPES.get(String(file?.type || '').toLowerCase()) || '';
}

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

export function getProfileCustomAvatar(user) {
  const metadata = user?.user_metadata || {};
  const userId = String(user?.id || '');
  const path = String(metadata.avatar_path || '');
  const prefix = `${userId}/`;
  const fileName = path.startsWith(prefix) ? path.slice(prefix.length) : '';
  const url = String(metadata.avatar_url || '');
  if (
    metadata.avatar_type !== 'custom'
    || !userId
    || !/^[a-z0-9-]{36}\.(?:jpg|png|webp|avif)$/i.test(fileName)
    || !/^https:\/\//i.test(url)
  ) return null;
  return { url, path };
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
  const customAvatar = getProfileCustomAvatar(user);
  if (customAvatar) return customAvatar.url;
  // OAuth provider photos can be logos or business imagery. Use a generated
  // avatar unless the user explicitly uploaded a profile image.
  return diceBearAvatarUrl(user?.id || user?.email, getProfileAvatarStyle(user));
}
