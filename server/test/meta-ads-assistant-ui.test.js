import test from 'node:test';
import assert from 'node:assert/strict';
import { automationPlatformFromSearch, buildMetaAdsPageContext, localTime, metaAdsStorageKey, preserveReviewEdits, sanitizeMetaAdsDraft, utcTime } from '../../src/workspace/metaAdsAssistantContext.js';

test('page context only includes allowlisted intent and file metadata', () => {
  const context = buildMetaAdsPageContext({
    selected_ad_account_id: 'act_123', access_token: 'SECRET', assets: [{ token: 'SECRET' }],
    existing_media_url: 'blob:private', uploaded_media: { name: 'creative.mp4', type: 'video/mp4', size: 10, url: 'blob:private', token: 'SECRET' },
    review: { primary_text: 'Offer', token: 'SECRET' },
  });
  assert.equal(context.meta_ads.selected_ad_account_id, 'act_123');
  assert.deepEqual(context.meta_ads.uploaded_media, { name: 'creative.mp4', type: 'video/mp4', size: 10 });
  assert.equal(JSON.stringify(context).includes('SECRET'), false);
  assert.equal(JSON.stringify(context).includes('blob:'), false);
  assert.ok(context.meta_ads.timezone);
  assert.equal(typeof context.meta_ads.utc_offset_minutes, 'number');
});
test('draft filtering rejects unknown actions and invalid enum, dates, targeting', () => {
  assert.deepEqual(sanitizeMetaAdsDraft({ launch: true, submit: true, mode: 'launch', start_time: 'bad', locations: [{ lat: 999, lng: 1, radius_km: 2 }], review: { launch_status: 'LIVE', age_min: 10, placements: ['invalid', 'facebook'] } }), { locations: [], review: { placements: ['facebook'] } });
  assert.deepEqual(sanitizeMetaAdsDraft(null), {});
});
test('valid draft retains partial edits without inventing unset values', () => {
  assert.deepEqual(sanitizeMetaAdsDraft({ budget_amount: '500', review: { headline: '', genders: 'female' } }), { budget_amount: 500, review: { headline: '', genders: 'female' } });
});
test('schedule conversion roundtrips local time and rejects invalid dates', () => {
  const value = '2026-12-05T15:30';
  assert.equal(localTime(utcTime(value)), value);
  assert.equal(utcTime('bad'), '');
  assert.equal(localTime('bad'), '');
});
test('storage is versioned and scoped to user and content', () => {
  assert.equal(metaAdsStorageKey(''), null);
  assert.notEqual(metaAdsStorageKey('alice'), metaAdsStorageKey('bob'));
  assert.notEqual(metaAdsStorageKey('alice'), metaAdsStorageKey('alice', 'prompt'));
  assert.match(metaAdsStorageKey('alice'), /:v1:/);
});
test('exact draft refresh retains unsaved review edits but refreshes untouched fields', () => {
  assert.deepEqual(preserveReviewEdits({ headline: 'My edit', age_min: 21 }, { headline: 'Original', age_min: 21 }, { headline: 'Server edit', age_min: 25 }), { headline: 'My edit', age_min: 25 });
});
test('numeric intent rejects coercible non-numbers and empty values', () => {
  for (const value of [null, true, false, '', '  ', [], [12], {}, undefined, Infinity, -Infinity, NaN, 'Infinity', 'not-a-number']) {
    assert.deepEqual(sanitizeMetaAdsDraft({ budget_amount: value }), {}, `budget ${String(value)}`);
    for (const key of ['lat', 'lng', 'radius_km']) {
      assert.deepEqual(sanitizeMetaAdsDraft({ locations: [{ lat: 0, lng: 0, radius_km: 1, [key]: value }] }), { locations: [] }, `${key} ${String(value)}`);
    }
    assert.deepEqual(sanitizeMetaAdsDraft({ review: { age_min: value, age_max: value } }), { review: {} });
  }
});
test('numeric intent enforces budget and radius bounds and integral ages', () => {
  for (const budget of [0, -1, 1000000.01]) assert.deepEqual(sanitizeMetaAdsDraft({ budget_amount: budget }), {});
  for (const radius of [0, 0.99, 80.01, 1000]) assert.deepEqual(sanitizeMetaAdsDraft({ locations: [{ lat: 0, lng: 0, radius_km: radius }] }), { locations: [] });
  for (const age of [17, 18.5, '21.5', 65.01, 66]) assert.deepEqual(sanitizeMetaAdsDraft({ review: { age_min: age, age_max: age } }), { review: {} });
  assert.deepEqual(sanitizeMetaAdsDraft({ budget_amount: '1000000', review: { age_min: '18', age_max: 65 } }), { budget_amount: 1000000, review: { age_min: 18, age_max: 65 } });
  const { locations } = sanitizeMetaAdsDraft({ locations: [{ lat: '0', lng: 0, radius_km: '1' }, { lat: -90, lng: '180', radius_km: 80 }] });
  assert.equal(locations.length, 2);
  assert.equal(locations[0].lat, 0);
  assert.equal(locations[1].radius_km, 80);
});
test('review refresh compares numeric display values but preserves incomplete edits', () => {
  assert.deepEqual(preserveReviewEdits(
    { age_min: '21', age_max: '', headline: '' },
    { age_min: 21, age_max: 55, headline: 'Old' },
    { age_min: 25, age_max: 60, headline: 'New', primary_text: 'Fresh' },
  ), { age_min: 25, age_max: '', headline: '', primary_text: 'Fresh' });
});
test('tab URL parsing supports history entries without changing OAuth defaults', () => {
  assert.equal(automationPlatformFromSearch(''), 'instagram');
  assert.equal(automationPlatformFromSearch('?tab=unknown'), 'instagram');
  assert.equal(automationPlatformFromSearch('?connected=google-business'), 'google-business');
  assert.equal(automationPlatformFromSearch('?google_business_error=denied'), 'google-business');
  assert.equal(automationPlatformFromSearch('?connected=meta-ads'), 'meta-ads');
  assert.equal(automationPlatformFromSearch('?meta_ads_error=denied'), 'meta-ads');
  for (const tab of ['instagram', 'facebook', 'google-business', 'meta-ads']) assert.equal(automationPlatformFromSearch(`?tab=${tab}`), tab);
});
