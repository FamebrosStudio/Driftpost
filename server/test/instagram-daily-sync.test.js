import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fetchInstagramMediaToday, syncInstagramDailyForUser } from '../src/instagram-daily-sync.js';
import { encryptJson } from '../src/crypto.js';

process.env.TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const fakeFetch = async (url) => {
  const u = new URL(url);
  assert.equal(u.searchParams.get('access_token'), 'tok');
  return { ok: true, json: async () => ({ data: [
    { id: 'm1', caption: 'Today reel', permalink: 'https://ig/m1', timestamp: '2026-12-24T06:00:00Z', media_type: 'VIDEO' },
    { id: 'm2', caption: 'Yesterday', permalink: 'https://ig/m2', timestamp: '2026-12-23T18:29:59Z', media_type: 'IMAGE' },
    { id: 'm3', caption: 'Story', permalink: 'https://ig/m3', timestamp: '2026-12-24T06:00:00Z', media_type: 'VIDEO', media_product_type: 'STORIES' },
  ] }) };
};

test('fetchInstagramMediaToday keeps only IST-today feed posts', async () => {
  const media = await fetchInstagramMediaToday({ igUserId: 'ig1', accessToken: 'tok', date: '2026-12-24', fetchImpl: fakeFetch });
  assert.deepEqual(media.map((m) => m.external_id), ['m1']);
  assert.equal(media[0].content_type, 'reel');
});

test('sync records one direct Instagram entry per brand, idempotently', async () => {
  const upserts = [];
  const chain = () => { const c = { eq: () => c, maybeSingle: () => Promise.resolve({ data: null, error: null }) }; c.then = (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej); return c; };
  const supabase = { from: (table) => ({
    select: () => (table === 'platform_connections'
      ? { eq: () => ({ eq: () => Promise.resolve({ data: [{ id: 'c1', platform_account_id: 'ig1', account_name: 'Kraft 24', encrypted_tokens: encryptJson({ access_token: 'tok' }) }], error: null }) }) }
      : chain()),
    upsert: (row) => { upserts.push(row); return { select: () => ({ single: () => Promise.resolve({ data: row, error: null }) }) }; },
  }) };
  const result = await syncInstagramDailyForUser(supabase, 'u1', { date: '2026-12-24', fetchImpl: fakeFetch });
  assert.deepEqual(result, { date: '2026-12-24', checked: 1, recorded: 1, errors: [] });
  assert.equal(upserts.length, 1);
  assert.equal(upserts[0].source, 'direct');
  assert.equal(upserts[0].entries[0].external_id, 'm1');
  assert.equal(upserts[0].brand_name, 'Kraft 24');
});
