import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultDisplayName,
  diceBearAvatarUrl,
  getProfileAvatarStyle,
  getProfileDisplayName,
  getProfileAvatarUrl,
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
  const first = new URL(diceBearAvatarUrl('person@example.com', 'lorelei'));
  const second = new URL(diceBearAvatarUrl('person@example.com', 'unknown-style'));
  assert.equal(first.hostname, 'api.dicebear.com');
  assert.equal(first.pathname, '/9.x/lorelei/svg');
  assert.match(first.searchParams.get('seed'), /^[a-z0-9]+$/);
  assert.equal(first.searchParams.get('seed'), second.searchParams.get('seed'));
  assert.equal(second.pathname, '/9.x/lorelei/svg');
  assert.equal(getProfileAvatarStyle({ user_metadata: { avatar_style: 'invalid' } }), 'lorelei');
  assert.equal(getProfileAvatarUrl({ id: 'user-123' }), diceBearAvatarUrl('user-123'));
  assert.equal(
    getProfileAvatarUrl({
      id: 'user-123',
      user_metadata: { avatar_url: 'https://example.com/company-logo.png' },
    }),
    diceBearAvatarUrl('user-123'),
  );
});
