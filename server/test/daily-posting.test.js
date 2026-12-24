import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVE_BRANDS,
  buildContentHash,
  buildDailyBrandRoster,
  checkDailyDuplicate,
  detectContentType,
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

test('checkDailyDuplicate warns when a brand or identical content is already posted today', () => {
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
  assert.ok(sameContent.warnings.length >= 2);

  const otherPlatform = checkDailyDuplicate({
    dailyRow,
    brandName: 'Hair Match Salon',
    platform: 'youtube',
    caption: 'Different video caption',
    mediaNames: ['other.mp4'],
  });
  assert.equal(otherPlatform.is_duplicate, true);
  assert.equal(otherPlatform.severity, 'brand_posted');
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
    includeActiveRoster: true,
  });
  assert.equal(roster.summary.posted, 1);
  assert.equal(roster.summary.pending, roster.summary.total - 1);
  const postedBrand = roster.brands.find((b) => b.brand_key === 'kraft 24');
  assert.equal(postedBrand.status, 'posted');
  // Pending brands sort before posted brands
  assert.equal(roster.brands[0].status, 'pending');
});
