import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeInstagramPerformance, classifyInstagramFormat, fetchInstagramAnalytics } from '../src/instagram-analytics.js';

test('classifyInstagramFormat distinguishes reels, carousels, photos, and stories', () => {
  assert.equal(classifyInstagramFormat({ media_type: 'VIDEO', media_product_type: 'REELS' }), 'reel');
  assert.equal(classifyInstagramFormat({ media_type: 'CAROUSEL_ALBUM' }), 'carousel');
  assert.equal(classifyInstagramFormat({ media_type: 'IMAGE' }), 'photo');
  assert.equal(classifyInstagramFormat({ media_product_type: 'STORIES' }), 'story');
});

test('analyzeInstagramPerformance computes engagement, format lift, and next-video recommendations', () => {
  const result = analyzeInstagramPerformance({
    profile: { username: 'hairmatch', followers_count: 10000, media_count: 42 },
    posts: [
      { id: '1', media_type: 'VIDEO', media_product_type: 'REELS', caption: 'Keratin glow reveal #haircare #salon', like_count: 400, comments_count: 35, reach: 12000, views: 15000, saved: 60, shares: 25, timestamp: '2026-12-24T13:30:00Z' },
      { id: '2', media_type: 'IMAGE', caption: 'Weekend offer #salon', like_count: 90, comments_count: 5, reach: 2000, timestamp: '2026-12-23T13:30:00Z' },
      { id: '3', media_product_type: 'STORIES', caption: 'Ignored story', like_count: 999, timestamp: '2026-12-24T10:00:00Z' },
    ],
    accountInsights: { reach: 28000, views: 41000, accounts_engaged: 1200 },
    insightsGranted: true,
  });

  assert.equal(result.kpis.posts_analyzed, 2);
  assert.equal(result.kpis.reach_28d, 28000);
  assert.equal(result.kpis.views_28d, 41000);
  assert.equal(result.kpis.reel_lift, 5.5);
  assert.equal(result.top_videos.length, 1);
  assert.equal(result.top_videos[0].id, '1');
  assert.ok(result.whats_working.length >= 2);
  assert.ok(result.recommendations.length >= 2);
});

test('fetchInstagramAnalytics degrades gracefully when instagram_manage_insights is missing', async () => {
  const mockFetch = async (url) => {
    if (url.includes('/insights')) return { ok: false, json: async () => ({ error: { message: '(#10) Requires instagram_manage_insights' } }) };
    if (url.includes('/media')) return { ok: true, json: async () => ({ data: [{ id: 'm1', media_type: 'VIDEO', media_product_type: 'REELS', caption: 'Top reel', like_count: 120, comments_count: 14, timestamp: new Date().toISOString() }] }) };
    return { ok: true, json: async () => ({ username: 'brand', followers_count: 5000, media_count: 10 }) };
  };
  const data = await fetchInstagramAnalytics({ igUserId: '123', accessToken: 'tok', period: '30', fetchImpl: mockFetch });
  assert.equal(data.permissions.instagram_basic, true);
  assert.equal(data.permissions.instagram_manage_insights, false);
  assert.equal(data.kpis.followers, 5000);
  assert.equal(data.top_videos.length, 1);
});
