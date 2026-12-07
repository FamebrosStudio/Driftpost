import test from 'node:test';
import assert from 'node:assert/strict';
import {
  metaAdsAuthorizationUrl, publishEngagementAdToMeta, resolveExistingMetaVideoLink, resolveInstagramPartnershipMedia,
} from '../src/meta-ads.js';
import { safeMetaAdDetail } from '../src/meta-ads-agent-validation.js';
import { metaActionReview } from '../src/assistant-agent.js';

const url = 'https://www.instagram.com/reel/collab_1/';
const content = (eligibility = 'AD_READY', partnerId = 'brand_ig') => ({
  content_id: 'source_1', platform: 'INSTAGRAM', permalink: url, media_type: 'VIDEO',
  author: { ig_user_id: 'creator_ig', display_name: 's_bilal24' },
  partnership_info: [{ ad_eligibility: eligibility, tagged_partner: { ig_user_id: partnerId }, eligibility_errors: [] }],
});
const source = {
  kind: 'ig_media', source_instagram_media_id: 'source_1', partnership_ad: true,
  permalink: url, creator_instagram_id: 'creator_ig', creator_username: 's_bilal24',
  sponsor_page_id: 'brand_page', sponsor_instagram_id: 'brand_ig',
};
const row = {
  ad_account_id: 'act_1', meta_campaign_id: 'campaign_1', meta_adset_id: 'adset_1',
  page_id: 'brand_page', page_name: 'Famebros production', instagram_actor_id: 'brand_ig',
  objective: 'OUTCOME_ENGAGEMENT', conversation_platform: 'whatsapp', launch_status: 'PAUSED',
  media_analysis: { use_existing_adset: true, existing_post: source },
};

function mockMeta(t, entry = content()) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (rawUrl, options = {}) => {
    const parsed = new URL(rawUrl);
    requests.push({ url: parsed, options });
    let data;
    if (parsed.pathname.endsWith('/media')) data = { data: [] };
    else if (parsed.searchParams.get('fields') === 'business') data = { business: { id: 'business_1' } };
    else if (parsed.pathname.endsWith('/partnership-ads-advertisable-content')) data = { data: [entry] };
    else if (parsed.pathname.endsWith('/adcreatives')) data = { id: 'creative_1' };
    else if (parsed.pathname.endsWith('/ads')) data = { id: 'ad_1' };
    else throw new Error(`Unexpected test request: ${parsed.pathname}`);
    return new Response(JSON.stringify(data));
  });
  return requests;
}

test('collaboration Reel absent from owned media resolves through current partnership discovery', async (t) => {
  const calls = mockMeta(t);
  const resolved = await resolveExistingMetaVideoLink({ url, pageId: 'brand_page', instagramActorId: 'brand_ig', userToken: 'test' });
  assert.equal(resolved.partnership_ad, true);
  assert.equal(resolved.creator_username, 's_bilal24');
  assert.equal(resolved.sponsor_page_id, 'brand_page');
  assert.equal(resolved.source_instagram_media_id, 'source_1');
  const discovery = calls.find((call) => call.url.pathname.endsWith('/partnership-ads-advertisable-content'));
  assert.deepEqual(JSON.parse(discovery.url.searchParams.get('permalinks')), [url]);
  assert.equal(discovery.url.searchParams.get('ig_user_id'), 'brand_ig');
  assert.ok(!calls.some((call) => call.url.pathname.includes('branded_content_advertisable_medias')));
});

test('visible collaboration cannot bypass eligibility or another brand’s permissions', async (t) => {
  mockMeta(t, content('NEEDS_ATTENTION'));
  await assert.rejects(resolveInstagramPartnershipMedia({ url, pageId: 'brand_page', instagramActorId: 'brand_ig', userToken: 'test' }), /not ad-ready/);
});

test('AD_READY for a different tagged brand is not accepted', async (t) => {
  mockMeta(t, content('AD_READY', 'other_brand'));
  await assert.rejects(resolveInstagramPartnershipMedia({ url, pageId: 'brand_page', instagramActorId: 'brand_ig', userToken: 'test' }), /not ad-ready/);
});

test('partnership creative uses creator source plus sponsor identities, preserving the chosen parent', async (t) => {
  const calls = mockMeta(t);
  const published = await publishEngagementAdToMeta({ row, userToken: 'test' });
  const creative = calls.find((call) => call.url.pathname.endsWith('/adcreatives'));
  const fields = new URLSearchParams(creative.options.body);
  assert.equal(fields.get('source_instagram_media_id'), 'source_1');
  assert.equal(fields.get('object_id'), 'brand_page');
  assert.equal(JSON.parse(fields.get('instagram_branded_content')).sponsor_id, 'brand_ig');
  assert.equal(JSON.parse(fields.get('facebook_branded_content')).sponsor_page_id, 'brand_page');
  assert.equal(JSON.parse(fields.get('branded_content')).ad_format, 1);
  assert.equal(fields.has('instagram_user_id'), false);
  assert.equal(published.meta_campaign_id, 'campaign_1');
  assert.equal(published.meta_adset_id, 'adset_1');
});

test('revoked partnership permission blocks before any Meta mutation', async (t) => {
  const calls = mockMeta(t, content('INELIGIBLE'));
  await assert.rejects(publishEngagementAdToMeta({ row, userToken: 'test' }), /not ad-ready/);
  assert.equal(calls.filter((call) => call.options.method === 'POST').length, 0);
});

test('review preserves and discloses both partnership identities without internal credentials', () => {
  const safe = safeMetaAdDetail({ ...row, id: 'draft', status: 'pending_approval' });
  assert.equal(safe.media_analysis.existing_post.creator_username, 's_bilal24');
  const review = metaActionReview('driftpost_approve_meta_ad', {}, safe);
  assert.match(JSON.stringify(review), /s_bilal24/);
  assert.match(JSON.stringify(review), /Famebros production/);
  assert.match(JSON.stringify(review), /Both identities/);
});

test('collaboration permission is opt-in during reconnect, not forced on ordinary Meta Ads login', () => {
  const ordinary = new URL(metaAdsAuthorizationUrl('state')).searchParams.get('scope');
  const partnership = new URL(metaAdsAuthorizationUrl('state', { partnershipAds: true })).searchParams.get('scope');
  assert.ok(partnership.includes('instagram_branded_content_ads_brand'));
  assert.equal(ordinary.includes('instagram_branded_content_ads_brand'), Boolean((process.env.META_ADS_SCOPES || '').includes('instagram_branded_content_ads_brand')));
});

test('collaboration search fallback finds the Reel when direct permalink lookup returns nothing', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (rawUrl) => {
    const parsed = new URL(rawUrl);
    requests.push(parsed);
    if (parsed.searchParams.get('fields') === 'business') return new Response(JSON.stringify({ business: { id: 'business_1' } }));
    if (parsed.pathname.endsWith('/partnership-ads-advertisable-content')) {
      if (parsed.searchParams.has('permalinks')) return new Response(JSON.stringify({ data: [] }));
      return new Response(JSON.stringify({ data: [content()] }));
    }
    if (parsed.pathname.endsWith('/media')) return new Response(JSON.stringify({ data: [] }));
    throw new Error('unexpected');
  });
  const resolved = await resolveInstagramPartnershipMedia({ url, pageId: 'brand_page', instagramActorId: 'brand_ig', userToken: 'test' });
  assert.equal(resolved.partnership_ad, true);
  assert.equal(resolved.creator_username, 's_bilal24');
  assert.ok(requests.some((call) => call.searchParams.getAll('content_types').includes('COLLAB_POST')));
});

test('creator partnership ad code resolves without owned-media or discovery calls and publishes with the token', async (t) => {
  const resolved = await resolveExistingMetaVideoLink({
    url, pageId: 'brand_page', instagramActorId: 'brand_ig', userToken: 'test', partnershipAdCode: '99887766',
  });
  assert.equal(resolved.partnership_ad_code, '99887766');
  assert.equal(resolved.source_instagram_media_id, '');
  const calls = mockMeta(t);
  const codeRow = { ...row, media_analysis: { use_existing_adset: true, existing_post: { ...source, source_instagram_media_id: '', partnership_ad_code: '99887766' } } };
  await publishEngagementAdToMeta({ row: codeRow, userToken: 'test' });
  const creative = calls.find((call) => call.url.pathname.endsWith('/adcreatives'));
  const fields = new URLSearchParams(creative.options.body);
  assert.equal(fields.get('source_instagram_media_id'), null);
  assert.equal(JSON.parse(fields.get('branded_content')).instagram_boost_post_access_token, '99887766');
  assert.equal(JSON.parse(fields.get('instagram_branded_content')).sponsor_id, 'brand_ig');
  assert.ok(!calls.some((call) => call.url.pathname.includes('partnership-ads-advertisable-content')));
});

test('discovery falls back to the ad account Business portfolio when the Page business returns nothing', async (t) => {
  t.mock.method(globalThis, 'fetch', async (rawUrl) => {
    const parsed = new URL(rawUrl);
    if (parsed.searchParams.get('fields') === 'business') return new Response(JSON.stringify({ business: { id: 'page_biz' } }));
    if (parsed.pathname.includes('/page_biz/partnership-ads-advertisable-content')) return new Response(JSON.stringify({ data: [] }));
    if (parsed.pathname.includes('/account_biz/partnership-ads-advertisable-content')) return new Response(JSON.stringify({ data: [content()] }));
    throw new Error('unexpected ' + parsed.pathname);
  });
  const resolved = await resolveInstagramPartnershipMedia({ url, pageId: 'brand_page', instagramActorId: 'brand_ig', userToken: 'test', businessIdHint: 'account_biz' });
  assert.equal(resolved.partnership_ad, true);
  assert.equal(resolved.creator_username, 's_bilal24');
});
