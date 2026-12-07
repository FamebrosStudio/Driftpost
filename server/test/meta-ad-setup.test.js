import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveMetaAdSetup, resolveMetaSetupAsset } from '../src/meta-ad-setup.js';

const assets = {
  ad_accounts: [{ id: 'act_1', name: 'Sultan Sayed', currency: 'INR', access_token: 'secret' }],
  pages: [
    { id: 'page_1', name: 'Rahul Battery Service', instagram_username: 'rahul_battery' },
    { id: 'page_2', name: 'Famebros Studio', instagram_username: 'famebros' },
  ],
};
const campaigns = [{ id: 'campaign_1', name: 'new famebros engagement campaign', objective: 'OUTCOME_ENGAGEMENT', status: 'PAUSED' }];

test('account choice does not silently select a same-named or arbitrary Page', async () => {
  const calls = [];
  const result = await resolveMetaAdSetup({ ad_account_name: 'Sultan Sayed', campaign_name: 'new famebros engagement campaign' }, async (path) => {
    calls.push(path);
    return path.includes('/campaigns?') ? { campaigns } : assets;
  });
  assert.equal(result.account.selected.id, 'act_1');
  assert.equal(result.campaign.selected.id, 'campaign_1');
  assert.equal(result.page.selected, null);
  assert.equal(result.page.candidates[1].instagram_username, 'famebros');
  assert.equal(result.identity_ready, false);
  assert.equal(result.account.selected.access_token, undefined);
  assert.ok(!calls.some((path) => /prepare|media-check/.test(path)));
});

test('mismatched source media blocks readiness without switching the selected account or Page', async () => {
  const result = await resolveMetaAdSetup({
    ad_account_id: 'act_1', page_id: 'page_1', campaign_id: 'campaign_1',
    existing_media_url: 'https://www.instagram.com/reel/example/',
  }, async (path) => path.includes('/campaigns?') ? { campaigns }
    : path.includes('/media-check?') ? { status: 'unverified', next_step: 'Upload the original creative' } : assets);
  assert.equal(result.identity_ready, false);
  assert.equal(result.account.selected.id, 'act_1');
  assert.equal(result.page.selected.id, 'page_1');
  assert.match(result.missing.join(' '), /upload/);
});

test('verified identity, parent and creative become ready without preparing or publishing', async () => {
  const calls = [];
  const result = await resolveMetaAdSetup({
    ad_account_id: 'act_1', page_id: 'page_2', campaign_id: 'campaign_1',
    existing_media_url: 'https://www.instagram.com/reel/example/', connection_id: 'connection_1',
  }, async (path) => {
    calls.push(path);
    return path.includes('/campaigns?') ? { campaigns } : path.includes('/media-check?') ? { status: 'verified' } : assets;
  });
  assert.equal(result.identity_ready, true);
  assert.deepEqual(result.missing, []);
  assert.equal(result.campaign.selected.status, 'PAUSED');
  assert.ok(calls.every((path) => path.includes('connection_id=connection_1')));
  assert.ok(!calls.some((path) => /prepare|approve/.test(path)));
});

test('approximate campaign names return candidates rather than an invented exact match', () => {
  const result = resolveMetaSetupAsset(campaigns, { name: 'famebros engagement campaign' });
  assert.equal(result.selected, null);
  assert.equal(result.status, 'confirm_candidate');
  assert.equal(result.candidates[0].id, 'campaign_1');
});
