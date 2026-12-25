import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchFacebookPostsToday, fetchXPostsToday, fetchYouTubeUploadsToday } from '../src/platform-daily-sync.js';

const ok = (payload) => async () => ({ ok: true, json: async () => payload });
test('direct sync fetchers keep only IST-today posts', async () => {
  const yt = await fetchYouTubeUploadsToday({ channelId: 'ch', accessToken: 't', date: '2026-12-24',
    fetchImpl: ok({ items: [{ id: { videoId: 'v1' }, snippet: { publishedAt: '2026-12-24T06:00:00Z', title: 'Today' } },
      { id: { videoId: 'v0' }, snippet: { publishedAt: '2026-12-23T18:29:59Z', title: 'Yesterday' } }] }) });
  assert.deepEqual(yt.map((v) => v.external_id), ['v1']);
  const fb = await fetchFacebookPostsToday({ pageId: 'pg', accessToken: 't', date: '2026-12-24',
    fetchImpl: ok({ data: [{ id: 'f1', created_time: '2026-12-24T06:00:00Z', message: 'hi' }] }) });
  assert.deepEqual(fb.map((v) => v.external_id), ['f1']);
  const x = await fetchXPostsToday({ userId: 'u1', accessToken: 't', date: '2026-12-24',
    fetchImpl: ok({ data: [{ id: 'x1', created_at: '2026-12-24T06:00:00Z', text: 'hi' }] }) });
  assert.deepEqual(x.map((v) => v.external_id), ['x1']);
});
