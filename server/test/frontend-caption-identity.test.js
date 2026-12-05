import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  captionBrandContext, enterManualWorkflow, findSelectedBrand, loadCaptionDraft,
  platformDestinationAccounts, preferredDestinationAccount, readStageSelection,
  saveCaptionDraft, selectedGroupBrand,
} from '../../src/stage2/captionDraftScope.js';
import { captionContextBrandLabel, captionContextLabel, withCaptionContext } from '../../src/stage2/captionContextMetadata.js';
import { mergeOverlappingBrandGroups } from '../../src/brandGroupMerge.js';

const brands = [
  { key: 'facebook:a', keys: ['facebook:a', 'instagram:a'], label: 'Alpha', map: { facebook: 'fb-a', instagram: 'ig-a' } },
  { key: 'facebook:b', label: 'Beta', map: { facebook: 'fb-b', instagram: 'ig-b' } },
];

function storage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

test('explicit platform brand wins ambiguity and resolves a merged alias', () => {
  for (const brandKey of ['facebook:a', 'instagram:a']) {
    const selection = { type: 'platform_selection', brandKey, platforms: ['instagram', 'facebook'] };
    assert.equal(selectedGroupBrand(selection, brands), brands[0]);
    assert.equal(findSelectedBrand(brands, brandKey), brands[0]);
    assert.equal(captionBrandContext(selection, selectedGroupBrand(selection, brands)).brand, 'Alpha');
  }
});

test('stale explicit platform brand or missing platform never falls back', () => {
  assert.equal(selectedGroupBrand({ type: 'platform_selection', brandKey: 'missing', platforms: ['instagram'] }, [brands[1]]), null);
  assert.equal(selectedGroupBrand({ type: 'platform_selection', brandKey: 'instagram:a', platforms: ['youtube'] }, brands), null);
  assert.equal(selectedGroupBrand({ type: 'platform_selection', platforms: ['instagram'] }, brands), null);
  assert.equal(selectedGroupBrand({ type: 'platform_selection', platforms: ['instagram'] }, [brands[0]]), brands[0]);
});

test('platform/common brand destinations reject unrelated defaults, pins and overrides', () => {
  const connections = [
    { id: 'ig-b', platform: 'instagram' },
    { id: 'ig-a', platform: 'instagram' },
    { id: 'fb-a', platform: 'facebook' },
  ];
  for (const type of ['common_brand', 'platform_selection']) {
    const selection = { type, brandKey: 'instagram:a' };
    const allowed = platformDestinationAccounts(selection, brands[0], connections, 'instagram');
    assert.deepEqual(allowed.map((account) => account.id), ['ig-a']);
    assert.equal(preferredDestinationAccount(allowed, 'ig-b', 'ig-b'), 'ig-a');
    assert.equal(preferredDestinationAccount(allowed, 'ig-a', ''), 'ig-a');
    assert.deepEqual(platformDestinationAccounts(selection, null, connections, 'instagram'), []);
  }
});

test('group rename invalidates drafts and legacy fingerprints cannot load', () => {
  globalThis.localStorage = storage();
  const selection = { type: 'existing_groups', groupId: 'g', groups: [{ id: 'g', name: 'Alpha', accountIds: ['ig-a'] }] };
  const outputs = { instagram: { caption: 'Original' } };
  saveCaptionDraft('u', selection, outputs);
  assert.deepEqual(loadCaptionDraft('u', selection), outputs);
  const renamed = { ...selection, groups: [{ ...selection.groups[0], name: 'Beta' }] };
  assert.deepEqual(loadCaptionDraft('u', renamed), {});
  const key = 'driftpost-stage2-output-context:u';
  const legacy = JSON.parse(JSON.parse(localStorage.getItem(key)));
  delete legacy.version;
  legacy.groups.forEach((group) => { delete group.name; });
  localStorage.setItem(key, JSON.stringify(JSON.stringify(legacy)));
  assert.deepEqual(loadCaptionDraft('u', selection), {});
});

test('manual entry clears team state while ordinary selection reads preserve team flow', () => {
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  localStorage.setItem('driftpost-stage1-type', JSON.stringify('common_brand'));
  localStorage.setItem('driftpost-team-workflow:u', 'true');
  localStorage.setItem('driftpost-team-selection:u', JSON.stringify({ brandKey: 'team-id', group: { id: 'team-group' } }));
  sessionStorage.setItem('driftpost-team-auto-publish:u', 'true');
  assert.equal(readStageSelection('u').teamWorkflow, true);
  assert.equal(readStageSelection('u').brandKey, 'team-id');
  enterManualWorkflow('u');
  assert.equal(readStageSelection('u').teamWorkflow, false);
  assert.equal(readStageSelection('u').type, 'common_brand');
  assert.equal(localStorage.getItem('driftpost-team-selection:u'), null);
  assert.equal(sessionStorage.getItem('driftpost-team-auto-publish:u'), null);
});

test('per-card actual context survives persistence and single-card regeneration', () => {
  globalThis.localStorage = storage();
  const loaded = { status: 'loaded', id: 'alpha', name: 'Alpha', source: 'selection', profile: 'deep' };
  const outputs = {
    instagram: withCaptionContext({ caption: 'A' }, loaded),
    facebook: withCaptionContext({ message: 'A' }, loaded),
  };
  const updated = {
    ...outputs,
    instagram: withCaptionContext({ caption: 'B' }, { status: 'new', id: 'beta', name: 'Beta', source: 'brief', profile: 'compact' }),
  };
  const selection = { type: 'common_brand', brandKey: 'a' };
  saveCaptionDraft('u', selection, updated);
  const restored = loadCaptionDraft('u', selection);
  assert.match(captionContextLabel(restored.instagram), /Beta — new brand, no brand memory loaded/);
  assert.match(captionContextLabel(restored.facebook), /Alpha — brand memory loaded \(deep\)/);
  assert.match(captionContextLabel({ caption: 'Legacy' }), /unknown/);
  assert.match(captionContextLabel(withCaptionContext({}, { status: 'unbranded' })), /no brand memory used/);
  loaded.name = 'Changed after response';
  assert.equal(outputs.facebook._brandContext.name, 'Alpha');
  assert.equal(captionContextBrandLabel(restored.facebook, 'Wrong request label'), 'Alpha');
  assert.equal(captionContextBrandLabel(withCaptionContext({}, { status: 'unbranded' }), 'Private brand'), '');
});

test('response mapper snapshots actual context on every card and leaves legacy responses unknown', () => {
  const ai = readFileSync(new URL('../../src/stage2/ai.js', import.meta.url), 'utf8');
  const mapper = ai.slice(ai.indexOf('export function mapResponse'));
  const mapResponse = new Function('withCaptionContext',
    `${mapper.replace('export ', '')}\nreturn mapResponse;`)(withCaptionContext);
  const context = { status: 'loaded', id: 'alpha', name: 'Alpha', source: 'brief', profile: 'compact' };
  const mapped = mapResponse({ captions: { instagram: { caption: 'Test' } }, brandContext: context });
  for (const values of Object.values(mapped)) {
    assert.deepEqual(values._brandContext, context);
    assert.match(captionContextLabel(values), /brand memory loaded \(compact\) · from brief/);
  }
  assert.equal(mapResponse({ instagram: { caption: 'Legacy' } }).instagram._brandContext, null);
});

test('overlap merge revisits skipped groups and retains all alias keys', () => {
  const groups = [
    { key: 'a', map: { facebook: 'fb' } },
    { key: 'b', map: { youtube: 'yt', x: 'x' } },
    { key: 'c', map: { facebook: 'fb', youtube: 'yt' } },
  ];
  const merged = mergeOverlappingBrandGroups(groups);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].map, { facebook: 'fb', youtube: 'yt', x: 'x' });
  assert.deepEqual(new Set(merged[0].keys), new Set(['a', 'b', 'c']));
});

test('overlap merge still blocks conflicts after acquiring a bridge', () => {
  const groups = [
    { key: 'a', map: { facebook: 'fb-a' } },
    { key: 'b', map: { facebook: 'fb-b', youtube: 'yt', x: 'x' } },
    { key: 'c', map: { facebook: 'fb-a', youtube: 'yt' } },
  ];
  assert.equal(mergeOverlappingBrandGroups(groups).length, 2);
});

// Evaluate only the pure grouping section: lib.js also contains browser-only
// imports and import.meta.env, which are deliberately excluded in Node tests.
const lib = readFileSync(new URL('../../src/lib.js', import.meta.url), 'utf8');
const pureGrouping = lib.slice(lib.indexOf('export const normalizeSearchText'), lib.indexOf('// Queue a post for the server'));
const groupBrands = new Function('mergeOverlappingBrandGroups',
  `${pureGrouping.replaceAll('export ', '')}\nreturn groupBrands;`)(mergeOverlappingBrandGroups);

test('groupBrands evaluates all candidates: exact match beats earlier fuzzy match in either order', () => {
  const page = { id: 'fb', platform: 'facebook', account_name: 'Aurora Skin Clinic' };
  const fuzzy = { id: 'ig-fuzzy', platform: 'instagram', account_name: 'Aurora Wellness' };
  const exact = { id: 'ig-exact', platform: 'instagram', account_name: '@auroraskinclinic' };
  for (const candidates of [[fuzzy, exact], [exact, fuzzy]]) {
    assert.equal(groupBrands([page, ...candidates]).find((brand) => brand.map.facebook === 'fb').map.instagram, 'ig-exact');
  }
});

test('missing Facebook relationship IDs cannot match unrelated Instagram accounts', () => {
  const grouped = groupBrands([
    { id: 'fb', platform: 'facebook', account_name: 'Alpha Tailors' },
    { id: 'ig', platform: 'instagram', account_name: 'Zebra Motors' },
  ]);
  assert.equal(grouped.find((brand) => brand.map.facebook === 'fb').map.instagram, undefined);
});

test('real Facebook relationship remains authoritative over an exact name', () => {
  const grouped = groupBrands([
    { id: 'fb', platform: 'facebook', account_name: 'Alpha Tailors', platform_account_id: 'page-id' },
    { id: 'ig-exact', platform: 'instagram', account_name: 'Alpha Tailors' },
    { id: 'ig-linked', platform: 'instagram', account_name: 'Different handle', linked_page_id: 'page-id' },
  ]);
  assert.equal(grouped.find((brand) => brand.map.facebook === 'fb').map.instagram, 'ig-linked');
});
