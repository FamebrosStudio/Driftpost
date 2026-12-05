import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultDisplayName,
  diceBearAvatarUrl,
  getProfileCustomAvatar,
  getProfileAvatarStyle,
  getProfileDisplayName,
  getProfileAvatarUrl,
  MAX_PROFILE_AVATAR_BYTES,
  profileAvatarExtension,
  validateProfileAvatarFile,
} from '../../src/profile.js';

test('profile defaults are stable, friendly, and never expose the email as the display name', () => {
  const first = createDefaultDisplayName('user-123', 'person@example.com');
  assert.match(first, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  assert.equal(createDefaultDisplayName('user-123', 'other@example.com'), first);
  assert.notEqual(getProfileDisplayName({ id: 'user-123', email: 'person@example.com' }), 'person@example.com');
  assert.equal(
    getProfileDisplayName({ id: 'user-123', email: 'person@example.com', user_metadata: { full_name: 'Alex Rivera' } }),
    'Alex Rivera',
  );
});

test('profile avatars use a valid DiceBear style and a private, deterministic seed', () => {
  const first = new URL(diceBearAvatarUrl('person@example.com', 'micah'));
  const second = new URL(diceBearAvatarUrl('person@example.com', 'unknown-style'));
  assert.equal(first.hostname, 'api.dicebear.com');
  assert.equal(first.pathname, '/9.x/micah/svg');
  assert.match(first.searchParams.get('seed'), /^[a-z0-9]+$/);
  assert.equal(first.searchParams.get('seed'), second.searchParams.get('seed'));
  assert.equal(second.pathname, '/9.x/micah/svg');
  assert.equal(getProfileAvatarStyle({ user_metadata: { avatar_style: 'invalid' } }), 'micah');
  assert.equal(getProfileAvatarUrl({ id: 'user-123' }), diceBearAvatarUrl('user-123'));
  assert.equal(
    getProfileAvatarUrl({
      id: 'user-123',
      user_metadata: { avatar_url: 'https://example.com/company-logo.png' },
    }),
    diceBearAvatarUrl('user-123'),
  );
});

test('custom profile avatars require a safe user-owned path and explicit custom type', () => {
  const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const custom = {
    id: userId,
    user_metadata: {
      avatar_type: 'custom',
      avatar_url: 'https://example.com/profile.webp',
      avatar_path: `${userId}/11111111-1111-4111-8111-111111111111.webp`,
    },
  };
  assert.deepEqual(getProfileCustomAvatar(custom), {
    url: 'https://example.com/profile.webp',
    path: custom.user_metadata.avatar_path,
  });
  assert.equal(getProfileAvatarUrl(custom), custom.user_metadata.avatar_url);
  assert.equal(getProfileCustomAvatar({
    ...custom,
    user_metadata: { ...custom.user_metadata, avatar_path: 'other-user/avatar.webp' },
  }), null);
  assert.equal(getProfileCustomAvatar({
    ...custom,
    user_metadata: { ...custom.user_metadata, avatar_type: 'google' },
  }), null);
});

test('profile image uploads accept only small supported raster images', () => {
  const png = { type: 'image/png', size: 1024 };
  assert.equal(validateProfileAvatarFile(png), '');
  assert.equal(profileAvatarExtension(png), 'png');
  assert.equal(validateProfileAvatarFile({ type: 'image/svg+xml', size: 100 }), 'Use a JPG, PNG, WebP, or AVIF image.');
  assert.equal(validateProfileAvatarFile({ type: 'image/jpeg', size: MAX_PROFILE_AVATAR_BYTES + 1 }), 'Profile images must be 3 MB or smaller.');
  assert.equal(profileAvatarExtension({ type: 'image/svg+xml' }), '');
});
