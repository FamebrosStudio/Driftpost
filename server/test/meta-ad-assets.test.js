import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchMetaAdAssets, fetchMetaAdsets, fetchMetaCampaigns } from '../src/meta-ads.js';

test('Meta asset discovery distinguishes an empty Page list from a failed Page lookup', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/me/accounts?')) {
      return new Response(JSON.stringify({
        error: { message: 'pages_show_list permission required' },
      }), { status: 403 });
    }
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  };
  try {
    const assets = await fetchMetaAdAssets('test-token');
    assert.deepEqual(assets.adAccounts, []);
    assert.deepEqual(assets.pages, []);
    assert.deepEqual(assets.assetErrors, [
      'Facebook Page lookup: pages_show_list permission required',
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Meta asset discovery reports a verified empty Page list without an error', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ data: [] }), { status: 200 });
  try {
    const assets = await fetchMetaAdAssets('test-token');
    assert.deepEqual(assets.pages, []);
    assert.deepEqual(assets.assetErrors, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Meta AdSet discovery follows every pagination page and retains its campaign details', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    if (requests.length === 1) {
      return new Response(JSON.stringify({
        data: [{
          id: 'adset-1',
          name: 'First set',
          campaign_id: 'campaign-1',
          campaign: { id: 'campaign-1', name: 'Spring Campaign', objective: 'OUTCOME_LEADS', effective_status: 'PAUSED' },
          effective_status: 'ACTIVE',
        }],
        paging: { next: 'https://graph.facebook.com/v26.0/act_123/adsets?after=next-page' },
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      data: [{
        id: 'adset-2',
        name: 'Second set',
        campaign_id: 'campaign-2',
        campaign: { id: 'campaign-2', name: 'Summer Campaign', objective: 'OUTCOME_AWARENESS', effective_status: 'ACTIVE' },
        effective_status: 'PAUSED',
      }],
    }), { status: 200 });
  };
  try {
    const adsets = await fetchMetaAdsets({ adAccountId: 'act_123', userToken: 'test-token' });
    assert.equal(requests.length, 2);
    assert.deepEqual(adsets.map((adset) => adset.id), ['adset-1', 'adset-2']);
    assert.equal(adsets[0].campaign_name, 'Spring Campaign');
    assert.equal(adsets[0].campaign_status, 'PAUSED');
    assert.equal(adsets[1].objective, 'OUTCOME_AWARENESS');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Meta AdSet discovery rejects unsafe pagination URLs instead of leaking the access token', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    data: [],
    paging: { next: 'https://example.invalid/collect?token=secret' },
  }), { status: 200 });
  try {
    await assert.rejects(
      fetchMetaAdsets({ adAccountId: 'act_123', userToken: 'test-token' }),
      /unsafe AdSets pagination link/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Meta campaign discovery returns campaigns across all account pagination pages', async () => {
  const originalFetch = globalThis.fetch;
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount += 1;
    if (requestCount === 1) {
      return new Response(JSON.stringify({
        data: [{ id: 'campaign-1', name: 'Campaign One', effective_status: 'ACTIVE', objective: 'OUTCOME_LEADS' }],
        paging: { next: 'https://graph.facebook.com/v26.0/act_456/campaigns?after=next-page' },
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      data: [{ id: 'campaign-2', name: 'Campaign Two', effective_status: 'PAUSED', objective: 'OUTCOME_AWARENESS' }],
    }), { status: 200 });
  };
  try {
    const campaigns = await fetchMetaCampaigns({ adAccountId: 'act_456', userToken: 'test-token' });
    assert.equal(requestCount, 2);
    assert.deepEqual(campaigns.map((campaign) => campaign.id), ['campaign-1', 'campaign-2']);
    assert.equal(campaigns[1].status, 'PAUSED');
    assert.equal(campaigns[1].objective, 'OUTCOME_AWARENESS');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
