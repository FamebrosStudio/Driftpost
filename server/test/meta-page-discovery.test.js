import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchMetaAdAssets } from '../src/meta-ads.js';
import { resolveMetaSetupAsset, resolveMetaAdSetup } from '../src/meta-ad-setup.js';
import { rankMetaAssetCandidates } from '../src/mcp-server.js';

test('Page discovery paginates beyond the first 50 and merges Business-owned Pages', async (t) => {
  let pageRequests = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    const u = String(url);
    if (u.includes('/me/accounts?')) {
      pageRequests += 1;
      if (u.includes('after=')) return new Response(JSON.stringify({ data: [{ id: 'page-studio', name: 'Famebros Studio', instagram_business_account: { id: 'ig-studio', username: 'famebrosstudio' } }] }));
      return new Response(JSON.stringify({
        data: [{ id: 'page-other', name: 'Some Other Page' }, { id: 'page-prod', name: 'Famebros production' }],
        paging: { next: 'https://graph.facebook.com/v21.0/me/accounts?after=next' },
      }));
    }
    if (u.includes('/me/businesses?')) return new Response(JSON.stringify({ data: [{ id: 'biz', name: 'Biz', owned_pages: { data: [{ id: 'page-biz', name: 'Business Page', instagram_business_account: { id: 'ig-biz', username: 'bizpage' } }] } }] }));
    return new Response(JSON.stringify({ data: [] }));
  });
  const assets = await fetchMetaAdAssets('tok');
  assert.equal(pageRequests, 2);
  assert.ok(assets.pages.some((p) => p.id === 'page-studio' && p.instagram_username === '@famebrosstudio'));
  assert.ok(assets.pages.some((p) => p.id === 'page-biz'));
  assert.ok(assets.pages.some((p) => p.id === 'page-prod'));
});

test('exact Page "Famebros Studio" resolves by name and by Instagram username, never to Famebros production', () => {
  const pages = [
    { id: 'page-prod', name: 'Famebros production', instagram_username: '@famebrosproduction' },
    { id: 'page-studio', name: 'Famebros Studio', instagram_username: '@famebrosstudio' },
  ];
  assert.equal(resolveMetaSetupAsset(pages, { name: 'Famebros Studio' }).selected.id, 'page-studio');
  const byUsername = resolveMetaSetupAsset([{ id: 'page-x', name: 'Totally Different Name', instagram_username: '@famebrosstudio' }], { name: 'Famebros Studio' });
  assert.equal(byUsername.selected.id, 'page-x');
  const ranked = rankMetaAssetCandidates(pages, 'Famebros Studio');
  assert.equal(ranked[0].id, 'page-studio');
  assert.equal(ranked[0].match_strength, 'exact');
});

test('when the exact named Page is absent, setup reports it and forbids substitution', async () => {
  const result = await resolveMetaAdSetup({ ad_account_name: 'Sultan Sayed', page_name: 'Famebros Studio', campaign_name: 'famebros engagement campaign' }, async (path) => (
    path.includes('/campaigns?') ? { campaigns: [{ id: 'c1', name: 'new famebros engagement campaign', status: 'PAUSED' }] }
      : { ad_accounts: [{ id: 'act_1', name: 'Sultan Sayed' }], pages: [{ id: 'page-prod', name: 'Famebros production', instagram_username: '@famebrosproduction' }] }));
  assert.equal(result.page.selected, null);
  assert.match(result.missing.join(' '), /exact Page "Famebros Studio" was not returned/);
  assert.match(result.missing.join(' '), /Do not substitute/);
  assert.equal(result.identity_ready, false);
});

test('asset discovery is cached briefly per token and incomplete results are not cached', async (t) => {
  let pageCalls = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).includes('/me/accounts?')) pageCalls += 1;
    return new Response(JSON.stringify({ data: [{ id: 'page_1', name: 'Famebros Studio', instagram_business_account: { id: 'ig_1', username: 'famebrosstudio' } }] }));
  });
  const first = await fetchMetaAdAssets('cache-token-a');
  const second = await fetchMetaAdAssets('cache-token-a');
  assert.equal(pageCalls, 1);
  assert.equal(second.pages[0].id, 'page_1');
  second.pages[0].name = 'Mutated';
  const third = await fetchMetaAdAssets('cache-token-a');
  assert.equal(third.pages[0].name, 'Famebros Studio');
  await fetchMetaAdAssets('cache-token-b');
  assert.equal(pageCalls, 2);
});
