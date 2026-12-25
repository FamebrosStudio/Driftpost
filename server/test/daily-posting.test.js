import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVE_BRANDS,
  countPlatformPosts,
  buildContentHash,
  buildDailyBrandRoster,
  checkDailyDuplicate,
  countInstagramPosts,
  detectContentType,
  instagramContentType,
  normalizeDailyTarget,
  istDateString,
  nextIstMidnightIso,
  resolveBrandForPublish,
} from '../src/daily-posting.js';

test('IST date rolls over at 12:00 AM Asia/Kolkata (18:30 UTC)', () => {
  const beforeMidnightIst = new Date('2026-12-23T18:29:59.000Z');
  const afterMidnightIst = new Date('2026-12-23T18:30:01.000Z');
  assert.equal(istDateString(beforeMidnightIst), '2026-12-23');
  assert.equal(istDateString(afterMidnightIst), '2026-12-24');
});

test('nextIstMidnightIso returns the next 00:00:00 IST boundary in UTC', () => {
  const sample = new Date('2026-12-24T06:00:00.000Z'); // 11:30 AM IST on Dec 24
  assert.equal(nextIstMidnightIso(sample), '2026-12-24T18:30:00.000Z');
});

test('resolveBrandForPublish prefers account groups and RAG brand memory', () => {
  const fromGroup = resolveBrandForPublish({
    connectionId: 'conn-1',
    accountName: '@hairmatchsalon',
    accountGroups: [{ id: 'g1', name: 'Hair Match Salon', account_ids: ['conn-1'] }],
  });
  assert.equal(fromGroup.groupId, 'g1');
  assert.match(fromGroup.brandName, /Hair Match/i);

  const fromActive = resolveBrandForPublish({ accountName: 'Kraft 24' });
  assert.equal(fromActive.brandName, 'Kraft 24');
});

test('detectContentType classifies reels, shorts, carousels, photos, and stories', () => {
  assert.equal(detectContentType('instagram', { mimetype: 'video/mp4' }, []), 'reel');
  assert.equal(detectContentType('instagram', { mimetype: 'image/jpeg' }, [{ mimetype: 'image/jpeg' }, { mimetype: 'image/png' }]), 'carousel');
  assert.equal(detectContentType('instagram', { mimetype: 'image/jpeg' }, [], { ig_story_only: '1' }), 'story');
  assert.equal(detectContentType('youtube', { mimetype: 'video/mp4' }, []), 'short');
  assert.equal(detectContentType('x', null, []), 'static');
});

test('targets clamp to 1-10 and Instagram counting excludes stories/other platforms/dupes', () => {
  assert.equal(normalizeDailyTarget('3'), 3); assert.equal(normalizeDailyTarget(99), 10);
  assert.equal(normalizeDailyTarget(0), 1); assert.equal(normalizeDailyTarget('x'), 1);
  assert.equal(countInstagramPosts([
    { platform: 'instagram', content_type: 'reel', external_id: '1' },
    { platform: 'instagram', content_type: 'photo', external_id: '2' },
    { platform: 'instagram', content_type: 'reel', external_id: '1' },
    { platform: 'instagram', content_type: 'story' },
    { platform: 'youtube', content_type: 'short' },
  ]), 2);
  assert.equal(instagramContentType('VIDEO'), 'reel');
  assert.equal(instagramContentType('CAROUSEL_ALBUM'), 'carousel');
  assert.equal(instagramContentType('VIDEO', 'STORIES'), 'story');
});

test('checkDailyDuplicate warns only for identical content, not a different post within target', () => {
  assert.equal(checkDailyDuplicate({ dailyRow: null, brandName: 'Hair Match Salon' }).is_duplicate, false);

  const hash = buildContentHash({ caption: 'Fresh bridal look!', mediaNames: ['reel-1.mp4'] });
  const dailyRow = {
    brand_key: 'hair match salon',
    brand_name: 'Hair Match Salon',
    post_date: '2026-12-24',
    source: 'auto',
    platforms: ['instagram'],
    content_types: ['reel'],
    entries: [{ platform: 'instagram', content_type: 'reel', content_hash: hash }],
  };

  const sameContent = checkDailyDuplicate({
    dailyRow,
    brandName: 'Hair Match Salon',
    platform: 'instagram',
    caption: 'Fresh bridal look! #bridal',
    mediaNames: ['reel-1.mp4'],
  });
  assert.equal(sameContent.is_duplicate, true);
  assert.equal(sameContent.severity, 'same_content');
  assert.equal(sameContent.warnings.length, 1);

  const different = checkDailyDuplicate({
    dailyRow, brandName: 'Hair Match Salon', platform: 'instagram', target: 2,
    caption: 'Different video caption', mediaNames: ['other.mp4'],
  });
  assert.equal(different.is_duplicate, false);
  assert.equal(different.severity, 'none');
  assert.equal(different.instagram_count, 1);
});

test('buildDailyBrandRoster tracks posted vs pending and includes the 40 active brands', () => {
  assert.equal(ACTIVE_BRANDS.length, 40);
  const roster = buildDailyBrandRoster({
    dailyRows: [{
      brand_key: 'kraft 24',
      brand_name: 'Kraft 24',
      source: 'auto',
      platforms: ['instagram'],
      content_types: ['reel'],
      entries: [{ platform: 'instagram', content_type: 'reel' }],
    }],
    connections: [{ id: 'c-ig', platform: 'instagram', account_name: 'Kraft 24' }],
    includeActiveRoster: true,
  });
  assert.equal(roster.summary.posted, 1);
  assert.equal(roster.summary.pending, roster.summary.total - 1);
  const postedBrand = roster.brands.find((b) => b.brand_key === 'kraft 24');
  assert.equal(postedBrand.status, 'complete');
  // Connected brands sort first; the only connected brand is complete
  assert.equal(roster.brands[0].status, 'complete');
});

test('roster completes only when Instagram count reaches the per-brand target', () => {
  const roster = buildDailyBrandRoster({
    dailyRows: [{
      brand_key: 'kraft 24', brand_name: 'Kraft 24', source: 'auto',
      entries: [
        { platform: 'instagram', content_type: 'reel', external_id: 'a' },
        { platform: 'youtube', content_type: 'short' },
      ],
    }],
    connections: [{ id: 'c-ig', platform: 'instagram', account_name: 'Kraft 24' }],
    targets: [{ brand_key: 'kraft 24', platform: 'instagram', brand_name: 'Kraft 24', daily_target: 2 }],
    includeActiveRoster: false,
  });
  const brand = roster.brands[0];
  assert.equal(brand.instagram_count, 1); assert.equal(brand.daily_target, 2);
  assert.equal(brand.remaining, 1); assert.equal(brand.status, 'in_progress');
  assert.equal(roster.summary.complete, 0); assert.equal(roster.summary.posts, 2); // IG reel + YT short, each platform counted
  assert.equal(roster.summary.by_platform.youtube.posts, 1);
});

test('brand completes only when every connected platform meets its target', () => {
  const roster = buildDailyBrandRoster({
    dailyRows: [{ brand_key: 'kraft 24', brand_name: 'Kraft 24', source: 'auto', entries: [
      { platform: 'instagram', content_type: 'reel', external_id: 'ig1' },
      { platform: 'youtube', content_type: 'video', external_id: 'yt1' },
    ] }],
    connections: [
      { id: 'c-ig', platform: 'instagram', account_name: 'Kraft 24' },
      { id: 'c-yt', platform: 'youtube', account_name: 'Kraft 24' },
      { id: 'c-x', platform: 'x', account_name: 'Kraft 24' },
    ],
    targets: [
      { brand_key: 'kraft 24', platform: 'instagram', daily_target: 1 },
      { brand_key: 'kraft 24', platform: 'youtube', daily_target: 1 },
      { brand_key: 'kraft 24', platform: 'x', daily_target: 2 },
    ],
    includeActiveRoster: false,
  });
  const brand = roster.brands[0];
  assert.deepEqual(brand.counts, { instagram: 1, youtube: 1, facebook: 0, x: 0 });
  assert.equal(brand.platform_status.instagram, 'complete');
  assert.equal(brand.platform_status.x, 'pending');
  assert.equal(brand.status, 'in_progress'); // X still short
  assert.equal(countPlatformPosts(brand.entries, 'facebook'), 0);
});

test('brand with only YouTube connected tracks only YouTube', () => {
  const roster = buildDailyBrandRoster({
    dailyRows: [{ brand_key: 'kraft 24', brand_name: 'Kraft 24', source: 'auto', entries: [
      { platform: 'youtube', content_type: 'video', external_id: 'yt1' },
      { platform: 'instagram', content_type: 'reel', external_id: 'ig1' }, // stray: not its platform
    ] }],
    connections: [{ id: 'c-yt', platform: 'youtube', account_name: 'Kraft 24' }],
    includeActiveRoster: false,
  });
  const brand = roster.brands[0];
  assert.deepEqual(brand.connected_platforms, ['youtube']);
  assert.equal(brand.has_platforms, true);
  assert.equal(brand.status, 'complete'); // YouTube target (1) met; Instagram ignored
});

test('unconnected brands have no platforms and are never complete', () => {
  const roster = buildDailyBrandRoster({ dailyRows: [], includeActiveRoster: true });
  const unconnected = roster.brands.filter((b) => !b.has_platforms);
  assert.ok(unconnected.length > 0);
  assert.ok(unconnected.every((b) => b.status === 'pending'));
  assert.equal(roster.summary.connected, 0);
});
