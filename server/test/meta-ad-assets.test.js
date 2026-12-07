import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchMetaAdAssets, fetchMetaAdsets, fetchMetaCampaigns, fromMinorBudget, publishEngagementAdToMeta, resolveExistingMetaVideoLink, updatePublishedMetaAd } from '../src/meta-ads.js';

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

test('campaign-managed budget edits reject before any live mutation', async (t) => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => { requests += 1; throw new Error('must not send'); });
  await assert.rejects(updatePublishedMetaAd({
    row: { meta_campaign_id: 'parent', meta_adset_id: 'child', media_analysis: { campaign_budget_managed: true } },
    userToken: 'test', updates: { daily_budget: 500, status: 'ACTIVE' },
  }), /parent campaign manages/);
  assert.equal(requests, 0);
});

test('Instagram media verification finds an older Reel beyond the first 50 posts and requires an exact shortcode', async (t) => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (new URL(url).searchParams.get('fields') === 'business') return new Response(JSON.stringify({}));
    requests += 1;
    return new Response(JSON.stringify(requests === 1 ? {
      data: [{ id: 'wrong', permalink: 'https://www.instagram.com/reel/abcLonger/' }],
      paging: { next: 'https://graph.facebook.com/v26.0/ig_1/media?after=next' },
    } : { data: [{ id: 'correct', permalink: 'https://www.instagram.com/reel/abc/', media_type: 'VIDEO' }] }));
  });
  const media = await resolveExistingMetaVideoLink({
    url: 'https://www.instagram.com/reel/abc/', pageId: 'page_1', instagramActorId: 'ig_1', userToken: 'test',
  });
  assert.equal(media.id, 'correct');
  assert.equal(requests, 2);
});

test('Meta campaign discovery returns campaigns across all account pagination pages', async () => {
  const originalFetch = globalThis.fetch;
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount += 1;
    if (requestCount === 1) {
      return new Response(JSON.stringify({
        data: [{ id: 'campaign-1', name: 'Campaign One', effective_status: 'ACTIVE', objective: 'OUTCOME_LEADS', daily_budget: '50000' }],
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
    assert.equal(campaigns[0].daily_budget, 50000);
    assert.equal(fromMinorBudget(campaigns[0].daily_budget, 'INR'), 500);
    assert.equal(fromMinorBudget(500, 'JPY'), 500);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('publishing a new AdSet uses the verified existing campaign and selected Page without a campaign budget override', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    requests.push({ url: parsed, options });
    let payload = {};
    if (parsed.pathname.endsWith('/campaigns')) {
      payload = { data: [{ id: 'campaign-123', name: 'Existing campaign', objective: 'OUTCOME_ENGAGEMENT', effective_status: 'ACTIVE', daily_budget: '50000' }] };
    } else if (parsed.pathname.endsWith('/adsets')) {
      payload = { id: 'new-adset-456' };
    } else if (parsed.pathname.endsWith('/adcreatives')) {
      payload = { id: 'creative-789' };
    } else if (parsed.pathname.endsWith('/ads')) {
      payload = { id: 'ad-012' };
    }
    return new Response(JSON.stringify(payload), { status: 200 });
  };
  try {
    const result = await publishEngagementAdToMeta({
      userToken: 'test-token',
      row: {
        ad_account_id: 'act_123',
        meta_campaign_id: 'campaign-123',
        page_id: 'page-456',
        page_name: 'Selected Page',
        instagram_actor_id: 'ig-789',
        objective: 'OUTCOME_ENGAGEMENT',
        conversation_platform: 'instagram',
        currency: 'INR',
        budget_type: 'daily',
        budget_amount: 500,
        start_time: '2027-01-01T00:00:00.000Z',
        end_time: '2027-01-08T00:00:00.000Z',
        launch_status: 'PAUSED',
        primary_text: 'A factual introduction.',
        headline: 'Learn more',
        prefilled_message: 'Hello',
        targeting: { placements: ['instagram', 'reels'], locations: [] },
        location_resolved: { geo_locations: { countries: ['IN'], location_types: ['home', 'recent'] } },
        media_analysis: {
          create_adset_under_existing_campaign: true,
          campaign_budget_managed: true,
          parent_campaign_name: 'Existing campaign',
          existing_post: { kind: 'ig_media', source_instagram_media_id: 'ig-media-1' },
        },
      },
    });
    const adsetRequest = requests.find(({ url, options }) => url.pathname.endsWith('/adsets') && options.method === 'POST');
    const adsetFields = new URLSearchParams(adsetRequest.options.body);
    assert.equal(adsetFields.get('campaign_id'), 'campaign-123');
    assert.equal(adsetFields.get('status'), 'PAUSED');
    assert.equal(adsetFields.get('daily_budget'), null);
    assert.equal(JSON.parse(adsetFields.get('promoted_object')).page_id, 'page-456');
    assert.equal(requests.some(({ url, options }) => url.pathname.endsWith('/campaigns') && options.method === 'POST'), false);
    assert.equal(result.meta_campaign_id, 'campaign-123');
    assert.equal(result.meta_adset_id, 'new-adset-456');
    assert.equal(result.created_new_adset, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
