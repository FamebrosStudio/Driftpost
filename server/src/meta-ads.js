// Hardened Meta Ad Automation Engine — Engagement (Messaging / Conversations) Only
// Pipeline:
// 1. OAuth with ads_management + ads_read + pages_show_list + instagram_basic
// 2. Discover Ad Accounts + Facebook Pages / Instagram / WhatsApp assets
// 3. Analyze uploaded image or video (ffmpeg keyframes + transcript + AI Vision)
// 4. Search Meta Ad Library (ads_archive) for live winning engagement creatives
// 5. Resolve real Meta Geo-Locations & Interest IDs via Graph /search
// 6. Synthesize Primary Text, Headline, Pre-filled Message & Ice-Breakers
// 7. Mandatory user approval gate -> Transactional 5-step Meta Marketing API launch with rollback

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { buildChatBody, providerNotConfiguredMessage, resolveMetaAdsProvider } from './ai-provider.js';
import { getFullBrand, resolveBrand } from './brand-memory/index.js';
import { transcribeVideo } from './video-analysis.js';
import { requireSelectedMetaAdAccount } from './meta-ad-account-selection.js';

const execFileAsync = promisify(execFile);

const ADS_GRAPH_VERSION = String(process.env.META_ADS_GRAPH_VERSION || 'v21.0').trim() || 'v21.0';
const ADS_GRAPH = `https://graph.facebook.com/${ADS_GRAPH_VERSION}`;
const PARTNERSHIP_GRAPH = `https://graph.facebook.com/${String(process.env.META_ADS_PARTNERSHIP_GRAPH_VERSION || 'v27.0').trim() || 'v27.0'}`;

const META_ADS_SCOPES = [
  'ads_management',
  'ads_read',
  'pages_show_list',
  'pages_read_engagement',
  'instagram_basic',
  'business_management',
];

export const CONVERSATION_PLATFORMS = ['whatsapp', 'instagram', 'none', 'lead_form'];
export const ALLOWED_OBJECTIVES = ['OUTCOME_ENGAGEMENT', 'OUTCOME_AWARENESS', 'OUTCOME_LEADS'];
export const DEFAULT_PLACEMENTS = ['facebook', 'instagram', 'reels'];
const ZERO_DECIMAL_CURRENCIES = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'HUF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'TWD', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);

function toMinorBudget(amount, currency = 'INR') {
  const cur = String(currency || 'INR').toUpperCase();
  const mult = ZERO_DECIMAL_CURRENCIES.has(cur) ? 1 : 100;
  return Math.max(mult, Math.round(Number(amount) * mult));
}

export function fromMinorBudget(amount, currency = 'INR') {
  const cur = String(currency || 'INR').toUpperCase();
  const mult = ZERO_DECIMAL_CURRENCIES.has(cur) ? 1 : 100;
  return Number(amount || 0) / mult;
}

export function metaAdsAuthorizationUrl(state, { partnershipAds = false } = {}) {
  const extra = String(process.env.META_ADS_SCOPES || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const scopes = [...new Set([...META_ADS_SCOPES, ...extra,
    ...(partnershipAds ? ['instagram_branded_content_ads_brand'] : [])])].join(',');
  const p = new URLSearchParams({
    client_id: process.env.META_APP_ID,
    redirect_uri: process.env.META_REDIRECT_URI,
    response_type: 'code',
    auth_type: 'rerequest',
    scope: scopes,
    state,
  });
  return `https://www.facebook.com/${ADS_GRAPH_VERSION}/dialog/oauth?${p}`;
}

export function formatMetaGraphError(payload, fallback = 'Meta Marketing API request failed') {
  const err = payload?.error;
  if (!err) return fallback;
  const userTitle = String(err.error_user_title || '').trim();
  const userMsg = String(err.error_user_msg || '').trim();
  const msg = String(err.message || '').trim();
  const code = err.code ? ` (code ${err.code}${err.error_subcode ? `/${err.error_subcode}` : ''})` : '';
  if (userTitle && userMsg) return `${userTitle}: ${userMsg}${code}`;
  if (userMsg) return `${userMsg}${code}`;
  if (msg) return `${msg}${code}`;
  return fallback;
}

async function graphFetchJson(url, options = {}, timeoutMs = 25000) {
  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) {
    const err = new Error(formatMetaGraphError(data, `Meta API HTTP ${res.status}`));
    err.status = res.status;
    err.metaError = data?.error || null;
    throw err;
  }
  return data;
}

export async function fetchMetaMe(userToken) {
  const url = `${ADS_GRAPH}/me?fields=id,name&access_token=${encodeURIComponent(userToken)}`;
  return graphFetchJson(url, {}, 15000);
}

const AD_ACCOUNT_FIELDS = 'id,account_id,name,account_status,currency,min_daily_budget,timezone_name,business{id,name},business_name,funding_source,funding_source_details,balance,is_prepay_account,spend_cap,amount_spent';

const ACCOUNT_STATUS_LABELS = {
  1: 'Active',
  2: 'Disabled',
  3: 'Unsettled',
  7: 'Pending Risk Review',
  8: 'Pending Settlement',
  9: 'In Grace Period',
  100: 'Pending Closure',
  101: 'Closed',
};

function normalizeAdAccount(acc, scopeHint = null, portfolio = null) {
  const rawId = String(acc.id || '');
  const id = rawId.startsWith('act_') ? rawId : `act_${acc.account_id || rawId}`;
  const currency = String(acc.currency || 'INR').toUpperCase();
  const status = Number(acc.account_status || 0);
  const bizId = String(portfolio?.id || acc.business?.id || '');
  const bizName = String(portfolio?.name || acc.business?.name || acc.business_name || '');
  const scope = scopeHint || (bizId ? 'portfolio' : 'profile');

  const fundingDisplay = String(acc.funding_source_details?.display_string || '').trim();
  const fundingId = String(acc.funding_source || acc.funding_source_details?.id || '').trim();
  const isPrepay = Boolean(acc.is_prepay_account);
  const hasFunding = status === 1 && Boolean(fundingId || fundingDisplay);
  const fundingLabel = status !== 1
    ? (ACCOUNT_STATUS_LABELS[status] || 'Inactive')
    : fundingDisplay
      ? fundingDisplay
      : fundingId
        ? (isPrepay ? 'Prepaid Funds' : 'Payment Method Active')
        : 'No Payment Method';

  return {
    id,
    account_id: String(acc.account_id || id.replace(/^act_/, '')),
    name: String(acc.name || id || 'Ad Account'),
    currency,
    account_status: status,
    account_status_label: ACCOUNT_STATUS_LABELS[status] || 'Unknown',
    min_daily_budget: acc.min_daily_budget ? Number(acc.min_daily_budget) / (ZERO_DECIMAL_CURRENCIES.has(currency) ? 1 : 100) : null,
    timezone_name: String(acc.timezone_name || ''),
    business_id: bizId,
    business_name: bizName,
    scope, // 'profile' | 'portfolio'
    has_funding: hasFunding,
    funding_label: fundingLabel,
    is_prepay: isPrepay,
  };
}

async function fetchAssetRows(url, label) {
  try { return { data: await fetchAllMetaPages(url, label) }; }
  catch { return graphFetchJson(url, {}, 20000); }
}

const metaAssetCache = new Map();
const META_ASSET_CACHE_MS = 45_000;
export async function fetchMetaAdAssets(userToken) {
  const key = crypto.createHash('sha256').update(String(userToken || '')).digest('hex').slice(0, 16);
  const cached = metaAssetCache.get(key);
  if (cached && Date.now() - cached.at < META_ASSET_CACHE_MS) return structuredClone(await cached.promise);
  const promise = fetchMetaAdAssetsUncached(userToken);
  metaAssetCache.set(key, { at: Date.now(), promise });
  try {
    const value = await promise;
    if (value.assetErrors?.length || (!value.adAccounts?.length && !value.pages?.length)) metaAssetCache.delete(key);
    return structuredClone(value);
  } catch (error) { metaAssetCache.delete(key); throw error; }
}

async function fetchMetaAdAssetsUncached(userToken) {
  const adAccountsUrl = `${ADS_GRAPH}/me/adaccounts?fields=${encodeURIComponent(AD_ACCOUNT_FIELDS)}&limit=100&access_token=${encodeURIComponent(userToken)}`;
  const businessesUrl = `${ADS_GRAPH}/me/businesses?fields=${encodeURIComponent(`id,name,owned_ad_accounts.limit(50){${AD_ACCOUNT_FIELDS}},client_ad_accounts.limit(50){${AD_ACCOUNT_FIELDS}},owned_pages{id,name,instagram_business_account{id,username},whatsapp_number}`)}&limit=25&access_token=${encodeURIComponent(userToken)}`;
  const pagesUrl = `${ADS_GRAPH}/me/accounts?fields=id,name,instagram_business_account{id,username},whatsapp_number&limit=100&access_token=${encodeURIComponent(userToken)}`;

  const [adAccountsResult, businessesResult, pagesResult] = await Promise.allSettled([
    fetchAssetRows(adAccountsUrl, 'Ad accounts'),
    fetchAssetRows(businessesUrl, 'Businesses'),
    fetchAssetRows(pagesUrl, 'Facebook Pages'),
  ]);
  const assetErrors = [];
  const settledData = (result, label) => {
    if (result.status === 'fulfilled') return result.value;
    assetErrors.push(`${label}: ${String(result.reason?.message || 'Meta lookup failed.').slice(0, 240)}`);
    return { data: [] };
  };
  const adAccountsRes = settledData(adAccountsResult, 'Ad account lookup');
  const businessesRes = settledData(businessesResult, 'Business portfolio lookup');
  const pagesRes = settledData(pagesResult, 'Facebook Page lookup');

  const byId = new Map();

  // 1. Direct /me/adaccounts (Profile accounts + any directly assigned accounts)
  for (const acc of adAccountsRes.data || []) {
    const norm = normalizeAdAccount(acc, acc.business?.id ? 'portfolio' : 'profile');
    if (norm.id) byId.set(norm.id, norm);
  }

  // 2. All Business Portfolios (owned + client ad accounts)
  for (const biz of businessesRes.data || []) {
    const portfolio = { id: String(biz.id || ''), name: String(biz.name || 'Business Portfolio') };
    for (const edge of ['owned_ad_accounts', 'client_ad_accounts']) {
      for (const acc of biz?.[edge]?.data || []) {
        const norm = normalizeAdAccount(acc, 'portfolio', portfolio);
        if (!norm.id) continue;
        const existing = byId.get(norm.id);
        if (!existing || (!existing.has_funding && norm.has_funding)) {
          byId.set(norm.id, norm);
        }
      }
    }
  }

  // Sort: Funded Profile -> Funded Portfolio -> Unfunded Profile -> Unfunded Portfolio
  const rank = (a) => {
    if (a.has_funding && a.scope === 'profile') return 0;
    if (a.has_funding && a.scope === 'portfolio') return 1;
    if (a.account_status === 1 && a.scope === 'profile') return 2;
    if (a.account_status === 1 && a.scope === 'portfolio') return 3;
    return 4;
  };
  const adAccounts = [...byId.values()].sort((a, b) => rank(a) - rank(b));

  const pageById = new Map();
  const addPage = (page) => {
    if (!page?.id) return;
    const id = String(page.id);
    const prior = pageById.get(id);
    pageById.set(id, {
      id,
      name: String(page.name || prior?.name || 'Facebook Page'),
      instagram_actor_id: page.instagram_business_account?.id ? String(page.instagram_business_account.id) : prior?.instagram_actor_id || '',
      instagram_username: page.instagram_business_account?.username ? `@${page.instagram_business_account.username}` : prior?.instagram_username || '',
      whatsapp_number: String(page.whatsapp_number || prior?.whatsapp_number || ''),
    });
  };
  for (const page of pagesRes.data || []) addPage(page);
  for (const biz of businessesRes.data || []) {
    for (const edge of ['owned_pages', 'client_pages']) for (const page of biz?.[edge]?.data || []) addPage(page);
  }
  const pages = [...pageById.values()];

  const assetWarnings = [];
  if (adAccountsRes.paging?.next || businessesRes.paging?.next || pagesRes.paging?.next
    || (businessesRes.data || []).some((biz) => biz.owned_ad_accounts?.paging?.next || biz.client_ad_accounts?.paging?.next || biz.owned_pages?.paging?.next || biz.client_pages?.paging?.next)) {
    assetWarnings.push('Meta asset discovery is capped; additional accounts, portfolios or Pages may exist. Counts describe discovered assets, not complete Meta totals.');
  }
  return { adAccounts, pages, assetErrors, assetWarnings };
}

async function fetchAllMetaPages(firstUrl, label, until = null, firstResponse = null) {
  let nextUrl = firstUrl;
  const rows = [];
  const seenUrls = new Set();
  while (nextUrl) {
    if (seenUrls.has(nextUrl)) throw new Error(`Meta returned a repeated ${label} page; refusing to show an incomplete list.`);
    seenUrls.add(nextUrl);
    const data = seenUrls.size === 1 && firstResponse ? firstResponse : await graphFetchJson(nextUrl, {}, 20000);
    rows.push(...(Array.isArray(data.data) ? data.data : []));
    if (until && rows.some(until)) return rows;
    const rawNext = String(data.paging?.next || '');
    if (!rawNext) {
      nextUrl = '';
      continue;
    }
    let parsedNext;
    try { parsedNext = new URL(rawNext); } catch {
      throw new Error(`Meta returned an invalid ${label} pagination link.`);
    }
    if (parsedNext.protocol !== 'https:' || parsedNext.hostname !== 'graph.facebook.com') {
      throw new Error(`Meta returned an unsafe ${label} pagination link.`);
    }
    if (seenUrls.size >= 100) {
      throw new Error(`Meta returned more than 10,000 ${label}. Narrow the selected account before continuing.`);
    }
    nextUrl = parsedNext.toString();
  }
  return rows;
}

function normalizeMetaAdset(s) {
  return {
    id: String(s.id),
    name: String(s.name || `AdSet ${s.id}`),
    status: String(s.effective_status || s.status || 'ACTIVE').toUpperCase(),
    campaign_id: String(s.campaign_id || s.campaign?.id || ''),
    campaign_name: String(s.campaign?.name || ''),
    objective: String(s.campaign?.objective || 'OUTCOME_ENGAGEMENT').toUpperCase(),
    campaign_status: String(s.campaign?.effective_status || ''),
    destination_type: String(s.destination_type || '').toUpperCase(),
    optimization_goal: String(s.optimization_goal || '').toUpperCase(),
    page_id: String(s.promoted_object?.page_id || ''),
    whatsapp_number: String(s.promoted_object?.whatsapp_phone_number || ''),
    daily_budget: s.daily_budget ? Number(s.daily_budget) : null,
    start_time: s.start_time || null,
    end_time: s.end_time || null,
  };
}

export async function fetchMetaCampaigns({ adAccountId, userToken }) {
  const actId = String(adAccountId || '').startsWith('act_')
    ? String(adAccountId)
    : `act_${adAccountId}`;
  if (!actId || actId === 'act_' || !userToken) return [];
  const fields = 'id,name,status,effective_status,objective,start_time,stop_time,daily_budget,lifetime_budget,is_adset_budget_sharing_enabled';
  const url = `${ADS_GRAPH}/${encodeURIComponent(actId)}/campaigns?fields=${encodeURIComponent(fields)}&limit=100&access_token=${encodeURIComponent(userToken)}`;
  const rows = await fetchAllMetaPages(url, 'campaigns');
  return rows
    .filter((campaign) => campaign?.id)
    .map((campaign) => ({
      id: String(campaign.id),
      name: String(campaign.name || `Campaign ${campaign.id}`),
      status: String(campaign.effective_status || campaign.status || 'UNKNOWN').toUpperCase(),
      objective: String(campaign.objective || 'OUTCOME_ENGAGEMENT').toUpperCase(),
      daily_budget: campaign.daily_budget ? Number(campaign.daily_budget) : null,
      lifetime_budget: campaign.lifetime_budget ? Number(campaign.lifetime_budget) : null,
      is_adset_budget_sharing_enabled: Boolean(campaign.is_adset_budget_sharing_enabled),
      start_time: campaign.start_time || null,
      end_time: campaign.stop_time || null,
    }));
}

export async function fetchMetaAdsets({ adAccountId, userToken }) {
  const actId = String(adAccountId || '').startsWith('act_')
    ? String(adAccountId)
    : `act_${adAccountId}`;
  if (!actId || actId === 'act_' || !userToken) return [];
  const fields = 'id,name,status,effective_status,campaign_id,campaign{id,name,objective,effective_status},destination_type,optimization_goal,daily_budget,lifetime_budget,promoted_object,start_time,end_time';
  const url = `${ADS_GRAPH}/${encodeURIComponent(actId)}/adsets?fields=${encodeURIComponent(fields)}&limit=100&access_token=${encodeURIComponent(userToken)}`;
  const rows = await fetchAllMetaPages(url, 'AdSets');
  return rows
    .filter((s) => s?.id && !['DELETED', 'ARCHIVED'].includes(String(s.effective_status || s.status || '').toUpperCase()))
    .map(normalizeMetaAdset);
}

// --- Existing Instagram / Facebook Video & Reel Resolution (Zero Download) ---

function extractInstagramShortcode(url) {
  const m = String(url || '').match(/instagram\.com\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i);
  return m ? m[1] : '';
}

function extractFacebookNumericId(url) {
  const s = String(url || '').trim();
  const storyMatch = s.match(/\b(\d{6,}_\d{6,})\b/);
  if (storyMatch) return { storyId: storyMatch[1], numericId: '' };
  const patterns = [
    /facebook\.com\/reel\/(\d+)/i,
    /facebook\.com\/.*\/videos\/(?:[^/]+\/)?(\d+)/i,
    /facebook\.com\/watch\/?\?[^#]*\bv=(\d+)/i,
    /facebook\.com\/.*\/posts\/(\d+)/i,
    /fb\.watch/i,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m && m[1]) return { storyId: '', numericId: m[1] };
  }
  if (/^\d{8,}$/.test(s)) return { storyId: '', numericId: s };
  return { storyId: '', numericId: '' };
}

export async function listPageRecentMedia({ pageId, instagramActorId, userToken }) {
  const items = [];
  const tasks = [];

  if (instagramActorId) {
    const igUrl = `${ADS_GRAPH}/${encodeURIComponent(instagramActorId)}/media?fields=id,permalink,caption,media_type,thumbnail_url,media_url,timestamp&limit=25&access_token=${encodeURIComponent(userToken)}`;
    tasks.push(
      graphFetchJson(igUrl, {}, 15000)
        .then((data) => {
          for (const m of data.data || []) {
            if (!m?.id) continue;
            items.push({
              kind: 'ig_media',
              id: String(m.id),
              platform: 'instagram',
              media_type: String(m.media_type || 'VIDEO').toLowerCase(),
              permalink: String(m.permalink || ''),
              caption: String(m.caption || '').slice(0, 280),
              thumbnail_url: String(m.thumbnail_url || (m.media_type === 'IMAGE' ? m.media_url : '') || ''),
              timestamp: String(m.timestamp || ''),
            });
          }
        })
        .catch(() => {})
    );
  }

  if (pageId) {
    const fbVideosUrl = `${ADS_GRAPH}/${encodeURIComponent(pageId)}/videos?fields=id,permalink_url,description,title,picture,created_time&limit=20&access_token=${encodeURIComponent(userToken)}`;
    tasks.push(
      graphFetchJson(fbVideosUrl, {}, 15000)
        .then((data) => {
          for (const v of data.data || []) {
            if (!v?.id) continue;
            const perm = String(v.permalink_url || '');
            items.push({
              kind: 'fb_video',
              id: String(v.id),
              platform: 'facebook',
              media_type: 'video',
              permalink: perm.startsWith('http') ? perm : perm ? `https://www.facebook.com${perm}` : '',
              caption: String(v.description || v.title || '').slice(0, 280),
              thumbnail_url: String(v.picture || ''),
              timestamp: String(v.created_time || ''),
            });
          }
        })
        .catch(() => {})
    );
  }

  await Promise.all(tasks);
  return items.sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()).slice(0, 30);
}

export async function partnershipAdPermissionStatus({ pageId, instagramActorId, userToken }) {
  const fields = [];
  try {
    const debug = await graphFetchJson(`${ADS_GRAPH}/debug_token?input_token=${encodeURIComponent(userToken)}&access_token=${encodeURIComponent(userToken)}`, {}, 15000);
    const scopes = new Set(String(debug.data?.scopes || []).map((item) => String(item)));
    if (!scopes.has('instagram_branded_content_ads_brand')) fields.push('Reconnect with Instagram partnership-ads brand permission.');
    if (!scopes.has('business_management')) fields.push('Reconnect with Business management permission.');
  } catch {
    fields.push('The connected Meta token scope could not be verified.');
  }
  try {
    const page = await graphFetchJson(`${ADS_GRAPH}/${encodeURIComponent(pageId)}?fields=business,instagram_business_account{id,username}&access_token=${encodeURIComponent(userToken)}`, {}, 15000);
    if (!page.business?.id) fields.push('The selected Page is not accessible through a Business portfolio.');
    if (!page.instagram_business_account?.id || (instagramActorId && String(page.instagram_business_account.id) !== String(instagramActorId))) {
      fields.push('The selected Page does not expose the expected linked Instagram identity.');
    }
    if (page.business?.id) {
      try {
        await graphFetchJson(`${PARTNERSHIP_GRAPH}/${encodeURIComponent(page.business.id)}/partnership-ads-advertisable-content?fb_page_id=${encodeURIComponent(pageId)}&ig_user_id=${encodeURIComponent(instagramActorId)}&limit=1&fields=content_id&access_token=${encodeURIComponent(userToken)}`, {}, 20000);
      } catch (error) {
        fields.push(`Partnership-content access is unavailable: ${String(error.message || '').slice(0, 180)}`);
      }
    }
  } catch (error) {
    fields.push(`Page business verification failed: ${String(error.message || '').slice(0, 180)}`);
  }
  return {
    ready: fields.length === 0,
    requirements: fields,
    action: fields.length ? 'Use Enable collaboration ads in Meta Ads, then retry. Meta app approval and creator partnership authorization may also be required.' : 'Partnership permissions are ready; the Reel must still be AD_READY for this brand.',
  };
}
export async function resolveInstagramPartnershipMedia({ url, pageId, instagramActorId, userToken, businessIdHint = '' }) {
  if (!pageId || !instagramActorId) throw new Error('Partnership ads require a verified brand Page and its linked Instagram account.');
  const fields = 'content_id,platform,media_type,permalink,caption,author{display_name,ig_user_id},partnership_info{ad_eligibility,tagged_partner{ig_user_id,fb_page_id},permission_status,eligibility_errors{message,severity}}';
  const shortcode = extractInstagramShortcode(url);
  const matches = (item) => item?.platform === 'INSTAGRAM' && shortcode && extractInstagramShortcode(item.permalink || '') === shortcode;
  let businessId = '';
  let lastError = null;
  let anySuccess = false;
  try {
    const page = await graphFetchJson(`${ADS_GRAPH}/${encodeURIComponent(pageId)}?fields=business&access_token=${encodeURIComponent(userToken)}`, {}, 15000);
    if (!page.business?.id) throw new Error('No accessible Business portfolio was returned for this Page.');
    businessId = String(page.business.id);
  } catch (error) { lastError = error; }
  let content = null;
  const businessIds = [...new Set([businessId, String(businessIdHint || '')].filter(Boolean))];
  const cleanUrl = String(url).split('?')[0];
  for (const candidateBusiness of businessIds) {
    if (content) break;
    const endpoint = `${PARTNERSHIP_GRAPH}/${encodeURIComponent(candidateBusiness)}/partnership-ads-advertisable-content`;
    const both = { fb_page_id: String(pageId), ig_user_id: String(instagramActorId), fields, access_token: userToken };
    const igOnly = { ig_user_id: String(instagramActorId), fields, access_token: userToken };
    const attempts = [
      new URLSearchParams({ ...both, permalinks: JSON.stringify([cleanUrl]) }),
      ...(shortcode ? [new URLSearchParams({ ...both, permalinks: JSON.stringify([shortcode]) })] : []),
      new URLSearchParams({ ...igOnly, permalinks: JSON.stringify([cleanUrl]) }),
    ];
    for (const params of attempts) {
      try {
        const data = await graphFetchJson(`${endpoint}?${params}`, {}, 20000);
        anySuccess = true;
        content = (Array.isArray(data.data) ? data.data : []).find(matches) || content;
        if (content) break;
      } catch (error) { lastError = error; }
    }
    // Search variants: collab-filtered, then unfiltered advertisable content.
    for (const variant of ['filtered', 'plain']) {
      if (content) break;
      let after = '';
      for (let pageIndex = 0; pageIndex < 4 && !content; pageIndex += 1) {
        const params = new URLSearchParams({ ...both, limit: '50' });
        if (variant === 'filtered') { params.append('content_types', 'COLLAB_POST'); params.append('content_types', 'BRANDED_CONTENT'); }
        if (after) params.set('after', after);
        try {
          const data = await graphFetchJson(`${endpoint}?${params}`, {}, 20000);
          anySuccess = true;
          content = (Array.isArray(data.data) ? data.data : []).find(matches) || null;
          after = String(data.paging?.cursors?.after || '');
          if (!after) break;
        } catch (error) { lastError = error; break; }
      }
    }
  }
  if (!content?.content_id) {
    if (!anySuccess) throw new Error(`Partnership eligibility could not be checked. Use Enable collaboration ads to reconnect with business_management, instagram_basic and instagram_branded_content_ads_brand; the Meta app must have permission approval and access to the Page's Business portfolio.${lastError ? ` ${String(lastError.message || '').slice(0, 220)}` : ''}`);
    throw new Error('Meta did not return this Reel as partnership content for the selected brand. Collaboration visibility alone does not grant ad permission. Ask the Reel creator to open the Reel in Instagram and share its partnership ad code (Reel \u2022\u2022\u2022 \u2192 ad tools/partnership ad code) or grant this brand partnership-ad permission in Partnership Ads Hub, then retry here with that code; or upload the original file you have permission to advertise. Keep the selected Page and campaign.');
  }
  const partners = Array.isArray(content.partnership_info) ? content.partnership_info : [];
  const partner = partners.find((item) => String(item.tagged_partner?.ig_user_id || '') === String(instagramActorId)
    || String(item.tagged_partner?.fb_page_id || '') === String(pageId));
  const errors = Array.isArray(partner?.eligibility_errors) ? partner.eligibility_errors : [];
  if (partner?.ad_eligibility !== 'AD_READY' || errors.some((item) => item.severity === 'error')) {
    const reason = errors.map((item) => String(item.message || '')).filter(Boolean).join(' ');
    throw new Error(`This collaboration Reel is not ad-ready for the selected brand. ${reason || 'Ask the creator to grant partnership-ad permission for this brand in Instagram, then check again.'}`);
  }
  if (!content.author?.ig_user_id || !['VIDEO', 'IMAGE'].includes(content.media_type)) {
    throw new Error('Meta did not return a supported single-image/video partnership creative with its creator identity.');
  }
  return {
    kind: 'ig_media', id: String(content.content_id), source_instagram_media_id: String(content.content_id),
    permalink: String(content.permalink || url), caption: String(content.caption || '').slice(0, 1500),
    media_type: content.media_type.toLowerCase(), thumbnail_url: '',
    partnership_ad: true, creator_instagram_id: String(content.author.ig_user_id),
    creator_username: String(content.author.display_name || '').slice(0, 120),
    sponsor_page_id: String(pageId), sponsor_instagram_id: String(instagramActorId),
  };
}

export async function resolveExistingMetaVideoLink({ url, pageId, instagramActorId, userToken, partnershipAdCode = '', businessIdHint = '' }) {
  const raw = String(url || '').trim();
  if (!raw) throw new Error('Paste an existing Instagram or Facebook video/reel link.');

  const igShortcode = extractInstagramShortcode(raw);
  const isInstagramLink = Boolean(igShortcode) || /instagram\.com/i.test(raw);
  const cleanAdCode = String(partnershipAdCode || '').trim().slice(0, 64);
  if (cleanAdCode && isInstagramLink) {
    if (!/^\d{4,64}$/.test(cleanAdCode) && !/^[A-Za-z0-9_-]{4,64}$/.test(cleanAdCode)) throw new Error('That partnership ad code looks invalid. Ask the creator for the current ad code for this Reel.');
    return { kind: 'ig_media', id: `partnership:${igShortcode || 'code'}`, source_instagram_media_id: '',
      object_story_id: '', video_id: '', permalink: raw, caption: '', thumbnail_url: '', media_type: 'video',
      partnership_ad: true, partnership_ad_code: cleanAdCode };
  }

  // 1. Instagram Reel / Post URL -> match to source_instagram_media_id on connected IG account
  if (isInstagramLink) {
    if (!instagramActorId) {
      throw new Error('The selected Facebook Page does not have a linked Instagram Business account. Pick the Page linked to this Instagram account.');
    }
    const igUrl = `${ADS_GRAPH}/${encodeURIComponent(instagramActorId)}/media?fields=id,permalink,caption,media_type,thumbnail_url,media_url,timestamp&limit=50&access_token=${encodeURIComponent(userToken)}`;
    const matchesLink = (m) => {
      const p = String(m.permalink || '');
      const shortcode = extractInstagramShortcode(p);
      return Boolean(igShortcode && shortcode === igShortcode) || p.replace(/\/$/, '') === raw.replace(/\/$/, '');
    };
    const firstPage = await graphFetchJson(igUrl, {}, 18000);
    const firstMatch = (Array.isArray(firstPage.data) ? firstPage.data : []).find(matchesLink);
    let partnershipError = null;
    if (!firstMatch) {
      // Direct partnership lookup is one request by permalink, not an expensive
      // crawl of the brand's entire owned-media archive.
      try {
        return await resolveInstagramPartnershipMedia({ url: raw, pageId, instagramActorId, userToken, businessIdHint });
      } catch (error) { partnershipError = error; }
    }
    const media = await fetchAllMetaPages(igUrl, 'Instagram media', matchesLink, firstPage);
    const match = media.find(matchesLink);
    if (!match?.id) {
      throw partnershipError || new Error('This Reel could not be verified as owned or partnership media for the chosen Page.');
    }
    return {
      kind: 'ig_media',
      id: String(match.id),
      source_instagram_media_id: String(match.id),
      object_story_id: '',
      video_id: '',
      permalink: String(match.permalink || raw),
      caption: String(match.caption || '').slice(0, 1500),
      media_url: String(match.media_url || ''),
      thumbnail_url: String(match.thumbnail_url || (match.media_type === 'IMAGE' ? match.media_url : '') || ''),
      media_type: String(match.media_type || 'VIDEO').toLowerCase() === 'image' ? 'image' : 'video',
    };
  }

  // 2. Facebook Page Reel / Video / Post URL -> match to object_story_id or video_id
  const { storyId, numericId } = extractFacebookNumericId(raw);
  if (storyId) {
    return {
      kind: 'fb_story',
      id: storyId,
      source_instagram_media_id: '',
      object_story_id: storyId,
      video_id: '',
      permalink: raw,
      caption: '',
      thumbnail_url: '',
      media_type: 'video',
    };
  }

  if (numericId) {
    // Try reading video metadata directly from Graph API (works for Page videos & Reels)
    let caption = '';
    let thumbnailUrl = '';
    let mediaUrl = '';
    let permalink = raw;
    try {
      const vData = await graphFetchJson(
        `${ADS_GRAPH}/${encodeURIComponent(numericId)}?fields=id,description,title,picture,permalink_url,source&access_token=${encodeURIComponent(userToken)}`,
        {},
        12000
      );
      caption = String(vData.description || vData.title || '').slice(0, 1500);
      thumbnailUrl = String(vData.picture || '');
      mediaUrl = String(vData.source || '');
      if (vData.permalink_url) {
        permalink = String(vData.permalink_url).startsWith('http')
          ? String(vData.permalink_url)
          : `https://www.facebook.com${vData.permalink_url}`;
      }
    } catch {
      // Check Page published_posts for matching story ID
    }

    // If URL is a /posts/ link on this page, prefer object_story_id
    if (/\/posts\/\d+/i.test(raw) && pageId) {
      return {
        kind: 'fb_story',
        id: `${pageId}_${numericId}`,
        source_instagram_media_id: '',
        object_story_id: `${pageId}_${numericId}`,
        video_id: '',
        permalink,
        caption,
        thumbnail_url: thumbnailUrl,
        media_url: mediaUrl,
        media_type: 'video',
      };
    }

    return {
      kind: 'fb_video',
      id: numericId,
      source_instagram_media_id: '',
      object_story_id: '',
      video_id: numericId,
      permalink,
      caption,
      thumbnail_url: thumbnailUrl,
      media_url: mediaUrl,
      media_type: 'video',
    };
  }

  throw new Error('Could not recognize this link. Paste an Instagram Reel/Post link (instagram.com/reel/...) or a Facebook Reel/Video link (facebook.com/reel/... or facebook.com/.../videos/...).');
}

export function resolveBrandContextForMetaAd(pageName = '', userBrief = '') {
  try {
    const hit = (pageName && resolveBrand(String(pageName).trim(), 220))
      || (userBrief && resolveBrand(String(userBrief).trim(), 380))
      || null;
    if (!hit?.brand) return null;
    const compact = hit.brand;
    const full = compact.id ? getFullBrand(compact.id) : null;
    const cd = full?.caption_direction || {};
    const facts = (full?.approved_facts || [])
      .map((f) => (typeof f === 'string' ? f : f?.text || ''))
      .filter(Boolean)
      .slice(0, 6);
    const lines = [
      `Verified Brand: ${full?.name || compact.name}`,
      (full?.category || compact.cat) ? `Category: ${full?.category || compact.cat}` : '',
      (full?.location || compact.loc) ? `Location: ${full?.location || compact.loc}` : '',
      cd.tone ? `Brand Voice/Tone: ${cd.tone}` : '',
      cd.language ? `Preferred Language: ${cd.language}` : '',
      cd.focus?.length ? `Key Focus: ${cd.focus.slice(0, 4).join('; ')}` : '',
      facts.length ? `Verified Facts: ${facts.join('; ')}` : '',
      cd.avoid?.length ? `Never Say: ${cd.avoid.slice(0, 4).join('; ')}` : '',
      (full?.keyword_bank || compact.kw || []).length
        ? `Core Keywords: ${(full?.keyword_bank || compact.kw).slice(0, 8).join(', ')}`
        : '',
    ].filter(Boolean);
    return {
      id: compact.id || '',
      name: full?.name || compact.name,
      category: full?.category || compact.cat || '',
      location: full?.location || compact.loc || '',
      keywords: (full?.keyword_bank || compact.kw || []).slice(0, 8),
      summary: lines.join('\n').slice(0, 950),
    };
  } catch {
    return null;
  }
}

function objectiveSummaryLabel(objective = 'OUTCOME_ENGAGEMENT', conversationPlatform = 'whatsapp') {
  if (objective === 'OUTCOME_AWARENESS') return 'OUTCOME_AWARENESS (Reach & Brand Recall)';
  if (objective === 'OUTCOME_LEADS' && conversationPlatform === 'lead_form') return 'OUTCOME_LEADS (Instant Lead Form)';
  if (objective === 'OUTCOME_LEADS') return `OUTCOME_LEADS (Lead Generation via ${conversationPlatform === 'instagram' ? 'Instagram DM' : 'WhatsApp'})`;
  return `OUTCOME_ENGAGEMENT (Click-to-${conversationPlatform === 'instagram' ? 'Instagram DM' : 'WhatsApp'})`;
}

export async function analyzeExistingMetaPost({ resolvedPost, locationQuery, objective = 'OUTCOME_ENGAGEMENT', conversationPlatform = 'whatsapp', pageName = '', userBrief = '' }) {
  const brandCtx = resolveBrandContextForMetaAd(pageName, userBrief);
  let images = [];
  let transcript = '';

  // If this is a video/Reel with a direct media_url, sample real keyframes + audio transcript
  // so the AI actually sees and hears the Reel instead of guessing from 1 thumbnail.
  if (resolvedPost.media_type === 'video' && resolvedPost.media_url && /^https:\/\//i.test(resolvedPost.media_url)) {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'driftpost-extvid-'));
    const tmpVid = path.join(tmpDir, 'reel.mp4');
    try {
      const vidRes = await fetch(resolvedPost.media_url, { signal: AbortSignal.timeout(45000) });
      if (vidRes.ok) {
        const contentLen = Number(vidRes.headers.get('content-length') || 0);
        if (!contentLen || contentLen <= 100 * 1024 * 1024) {
          const buf = Buffer.from(await vidRes.arrayBuffer());
          if (buf.length > 0 && buf.length <= 100 * 1024 * 1024) {
            await fs.writeFile(tmpVid, buf);
            const [frames, tr] = await Promise.all([
              extractVideoFrames(tmpVid, 6).catch(() => []),
              transcribeVideo(tmpVid, 'reel.mp4', 'video/mp4').catch(() => ({ text: '' })),
            ]);
            if (frames.length) images = frames;
            transcript = String(tr?.text || '').trim();
          }
        }
      }
    } catch {
      // Fall back to thumbnail below
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  if (!images.length && resolvedPost.thumbnail_url && /^https:\/\//i.test(resolvedPost.thumbnail_url)) {
    try {
      const imgRes = await fetch(resolvedPost.thumbnail_url, { signal: AbortSignal.timeout(12000) });
      if (imgRes.ok) {
        const mime = imgRes.headers.get('content-type') || 'image/jpeg';
        const buf = Buffer.from(await imgRes.arrayBuffer());
        if (buf.length > 0 && buf.length < 5 * 1024 * 1024) {
          images = [{ mimetype: mime.split(';')[0], base64: buf.toString('base64'), detail: 'high' }];
        }
      }
    } catch {
      images = [];
    }
  }

  const goalLabel = objectiveSummaryLabel(objective, conversationPlatform);
  const systemText = `You are a senior Meta Performance Marketer analyzing an EXISTING ${resolvedPost.kind === 'ig_media' ? 'Instagram Reel/Post' : 'Facebook Video/Reel'} for a ${goalLabel} ad.
Return ONE valid JSON object only, no markdown:
{
  "product_or_service": "exact specific product, offer, or service the ADVERTISER (Business Page) is selling in this creative",
  "niche": "exact industry/niche of the ADVERTISER",
  "visual_hook": "the strongest concrete visual, product, or testimonial moment seen in the frames",
  "on_screen_text": "exact legible text, prices, offers, or titles visible on screen (empty string if none)",
  "offer_details": "real offer, USP, proof, fabric/feature, or benefit clearly stated in transcript/caption/media (empty string if none)",
  "audience_persona": "exact buyer profile and desire/pain point (e.g. 'Men in Navi Mumbai looking for breathable daily-wear pure cotton shirts')",
  "ad_library_search_terms": ["2 to 3 short 1-3 word keywords to search Meta Ad Library"],
  "interest_keywords": ["8 to 10 short 1-3 word REAL Meta Ads interest categories for buyers — NO city names, NO full sentences"],
  "recommended_age_min": 21,
  "recommended_age_max": 50,
  "recommended_genders": "all",
  "tone": "confident, warm, conversational, etc.",
  "language": "English or Hinglish (match the creative/transcript)"
}
CRITICAL RULES:
- Advertiser Business Page is "${pageName || 'the connected business'}". Always ground your analysis in what "${pageName || 'this business'}" sells.
- If verified brand facts are supplied, use them accurately — never invent fake prices, percentages, or discounts not in the creative/caption/transcript.
- Read Hindi, Hinglish, and English accurately from the audio transcript and on-screen text.
- interest_keywords MUST be real 1-3 word Meta Ads Manager interest names (e.g. "Cotton", "Men's clothing", "Online shopping", "Fashion accessories", "Small business", "Digital marketing", "Interior design") so Meta /search?type=adinterest matches them.`;

  const userMsg = [
    `Campaign Goal: ${goalLabel}`,
    `Advertiser Business Page: ${pageName || 'Connected Business'}`,
    brandCtx?.summary ? `Verified Brand Profile:\n${brandCtx.summary}` : '',
    `Existing Post Link: ${resolvedPost.permalink}`,
    `Target location: ${locationQuery}`,
    resolvedPost.caption ? `Existing post caption: ${resolvedPost.caption}` : '',
    transcript ? `Spoken audio transcript from the Reel itself (Hindi/Hinglish/English): ${transcript.slice(0, 6000)}` : '',
    userBrief ? `Advertiser notes: ${String(userBrief).slice(0, 800)}` : '',
    'Inspect the frames, on-screen text, audio transcript, and caption carefully, then return the JSON analysis.',
  ].filter(Boolean).join('\n\n');

  const parsed = await callAiJson({ systemText, userMsg, images, maxTokens: 1000, temperature: 0.3 });
  const ageMin = Math.max(18, Math.min(60, Number(parsed.recommended_age_min) || 21));
  const ageMax = Math.max(ageMin, Math.min(65, Number(parsed.recommended_age_max) || 55));
  const genders = ['all', 'male', 'female'].includes(String(parsed.recommended_genders || '').toLowerCase())
    ? String(parsed.recommended_genders).toLowerCase()
    : 'all';

  return {
    product_or_service: String(parsed.product_or_service || brandCtx?.category || 'Featured service').trim(),
    niche: String(parsed.niche || brandCtx?.category || 'Local Business').trim(),
    visual_hook: String(parsed.visual_hook || '').trim(),
    on_screen_text: String(parsed.on_screen_text || '').trim(),
    offer_details: String(parsed.offer_details || '').trim(),
    audience_persona: String(parsed.audience_persona || '').trim(),
    ad_library_search_terms: Array.isArray(parsed.ad_library_search_terms)
      ? parsed.ad_library_search_terms.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 3)
      : [String(parsed.niche || 'business').trim()],
    interest_keywords: Array.isArray(parsed.interest_keywords)
      ? parsed.interest_keywords.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 10)
      : [],
    recommended_age_min: ageMin,
    recommended_age_max: ageMax,
    recommended_genders: genders,
    tone: String(parsed.tone || 'warm and clear').trim(),
    language: String(parsed.language || 'English').trim(),
    transcript: String(transcript || resolvedPost.caption || '').slice(0, 3000),
    brand_context: brandCtx?.summary || '',
    existing_post: resolvedPost,
  };
}

// --- Media Frame Extraction (Video -> JPEG frames) + AI Vision Analysis ---

async function extractVideoFrames(filePath, count = 6) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'driftpost-adframes-'));
  try {
    let duration = 0;
    try {
      const { stdout } = await execFileAsync('ffprobe', [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        filePath,
      ], { timeout: 15000 });
      duration = Number.parseFloat(String(stdout || '').trim()) || 0;
    } catch {
      duration = 0;
    }

    const ratios = [0.06, 0.22, 0.40, 0.58, 0.76, 0.90];
    const timestamps = duration > 1
      ? ratios.slice(0, count).map((ratio) => Math.max(0.1, Number((duration * ratio).toFixed(2))))
      : [0.2, 1.5, 3.0, 4.5, 6.0].slice(0, count);

    const images = [];
    for (let i = 0; i < timestamps.length; i++) {
      const outPath = path.join(dir, `frame-${i}.jpg`);
      try {
        await execFileAsync('ffmpeg', [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-ss', String(timestamps[i]),
          '-i', filePath,
          '-vframes', '1',
          '-vf', 'scale=1024:-2',
          '-q:v', '3',
          outPath,
        ], { timeout: 20000 });
        const buf = await fs.readFile(outPath);
        if (buf.length > 0) {
          images.push({
            mimetype: 'image/jpeg',
            base64: buf.toString('base64'),
            detail: 'high',
          });
        }
      } catch {
        // skip frame if timestamp out of bounds
      }
    }
    return images;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function extractVideoThumbnailBuffer(filePath) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'driftpost-adthumb-'));
  try {
    const outPath = path.join(dir, 'thumb.jpg');
    await execFileAsync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-ss', '0.5',
      '-i', filePath,
      '-vframes', '1',
      '-vf', 'scale=1080:-2',
      '-q:v', '3',
      outPath,
    ], { timeout: 25000 });
    return await fs.readFile(outPath);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function callAiJson({ systemText, userMsg, images = [], maxTokens = 1100, temperature = 0.5 }) {
  const provider = resolveMetaAdsProvider();
  if (!provider.hasKey) throw new Error(providerNotConfiguredMessage(provider));

  const body = buildChatBody({
    provider,
    model: provider.model,
    systemText,
    userMsg,
    images,
    maxTokens,
    temperature,
  });

  let res = null;
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      res = await fetch(provider.config.chatUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${provider.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90000),
      });
      if (res.ok || attempt === 3 || ![408, 429, 500, 502, 503, 504].includes(res.status)) break;
      await res.text().catch(() => '');
      await new Promise((r) => setTimeout(r, attempt * 1500));
    } catch (err) {
      lastErr = err;
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, attempt * 1500));
        continue;
      }
      throw new Error('Temporary connection issue reaching the AI provider while analyzing the ad. Please retry.');
    }
  }
  if (!res) throw lastErr || new Error('AI analysis request failed.');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `AI analysis failed (${res.status})`);
  }
  const raw = String(data?.choices?.[0]?.message?.content || '').trim();
  const cleaned = raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
    throw new Error('AI returned an unreadable response while analyzing the ad creative.');
  }
}

export async function analyzeAdMedia({ filePath, mediaType, mimeType, originalName, locationQuery, objective = 'OUTCOME_ENGAGEMENT', conversationPlatform = 'whatsapp', pageName = '', userBrief = '' }) {
  const brandCtx = resolveBrandContextForMetaAd(pageName, userBrief);
  let images = [];
  let transcript = '';

  if (mediaType === 'image') {
    const buf = await fs.readFile(filePath);
    if (buf.length > 6 * 1024 * 1024) {
      // Compress large images with ffmpeg so vision payloads stay fast & reliable
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'driftpost-adimg-'));
      try {
        const out = path.join(dir, 'resized.jpg');
        await execFileAsync('ffmpeg', [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-i', filePath, '-vf', 'scale=1080:-2', '-q:v', '4', out,
        ], { timeout: 20000 });
        const small = await fs.readFile(out);
        images = [{ mimetype: 'image/jpeg', base64: small.toString('base64'), detail: 'high' }];
      } finally {
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    } else {
      images = [{
        mimetype: mimeType || 'image/jpeg',
        base64: buf.toString('base64'),
        detail: 'high',
      }];
    }
  } else {
    const [frames, tr] = await Promise.all([
      extractVideoFrames(filePath, 6),
      transcribeVideo(filePath, originalName, mimeType).catch((err) => {
        console.warn('[meta-ads] video transcription skipped/failed:', String(err?.message || err).slice(0, 180));
        return { text: '' };
      }),
    ]);
    images = frames;
    transcript = String(tr?.text || '').trim();
  }

  const goalLabel = objectiveSummaryLabel(objective, conversationPlatform);
  const systemText = `You are a senior Meta Performance Marketer analyzing an uploaded ad creative for a ${goalLabel} campaign.
Return ONE valid JSON object only, no markdown:
{
  "product_or_service": "exact specific product, offer, or service the ADVERTISER (Business Page) is selling in this creative",
  "niche": "exact industry/niche of the ADVERTISER (e.g. Men's Cotton Apparel, Social Media Marketing Agency, Bridal Jewellery, Hair Salon)",
  "visual_hook": "the strongest concrete visual, product, or testimonial element seen in the frames",
  "on_screen_text": "exact legible text, prices, offers, or titles visible on screen (empty string if none)",
  "offer_details": "real proof, fabric/feature, service, offer, or benefit clearly stated in the transcript/media (empty string if none)",
  "audience_persona": "exact buyer profile and desire/pain point (who buys this and why)",
  "ad_library_search_terms": ["2 to 3 short 1-3 word keywords to search Meta Ad Library for competitor ads"],
  "interest_keywords": ["8 to 10 short 1-3 word REAL Meta Ads interest categories for the ADVERTISER's buyers — NO city names, NO full sentences"],
  "recommended_age_min": 21,
  "recommended_age_max": 50,
  "recommended_genders": "all",
  "tone": "confident, warm, authentic, conversational, etc.",
  "language": "English or Hinglish (match the creative/transcript)"
}
CRITICAL RULES:
- WHO IS THE ADVERTISER: The Business Page running this ad is "${pageName || 'the connected business'}". Always determine what "${pageName || 'the business'}" is selling!
- TESTIMONIAL / AGENCY DETECTION: If the video shows a client praising "${pageName || 'the team'}" (e.g. praising their shoots, models, social media, marketing, results, or recommending them to businesses/influencers/hotels), then the ad is for "${pageName || 'the agency'}'s" services — NOT for the client's shop in the background! Target business owners / decision-makers who would hire "${pageName || 'the agency'}".
- Read Hindi, Hinglish, and English in the transcript and on-screen text accurately. Base everything strictly on visible media + transcript + verified brand profile + advertiser notes. Never invent fake prices or discounts.
- recommended_genders must be "all", "male", or "female".
- recommended_age_min between 18 and 60, recommended_age_max between recommended_age_min and 65.
- interest_keywords MUST be real 1-3 word Meta Ads Manager interest names (e.g. "Cotton", "Men's clothing", "Online shopping", "Small business", "Digital marketing", "Interior design", "Jewelry") so Meta /search?type=adinterest finds valid IDs.`;

  const userMsg = [
    `Campaign Goal: ${goalLabel}`,
    `Advertiser Business Page: ${pageName || 'Connected Business'}`,
    brandCtx?.summary ? `Verified Brand Profile:\n${brandCtx.summary}` : '',
    `Media type: ${mediaType}`,
    `Target location: ${locationQuery}`,
    userBrief ? `Advertiser notes / text context: ${String(userBrief).slice(0, 800)}` : '',
    transcript ? `Video audio transcript (read carefully — may be Hindi/Hinglish/English): ${transcript.slice(0, 6000)}` : '',
    'Inspect every frame, on-screen text, and transcript carefully. Identify who is advertising, what exact product/service is being sold, who the buyers are, and return the JSON brief.',
  ].filter(Boolean).join('\n\n');

  const parsed = await callAiJson({ systemText, userMsg, images, maxTokens: 1000, temperature: 0.3 });

  const ageMin = Math.max(18, Math.min(60, Number(parsed.recommended_age_min) || 21));
  const ageMax = Math.max(ageMin, Math.min(65, Number(parsed.recommended_age_max) || 55));
  const genders = ['all', 'male', 'female'].includes(String(parsed.recommended_genders || '').toLowerCase())
    ? String(parsed.recommended_genders).toLowerCase()
    : 'all';

  return {
    product_or_service: String(parsed.product_or_service || brandCtx?.category || 'Featured product or service').trim(),
    niche: String(parsed.niche || brandCtx?.category || 'Local Business').trim(),
    visual_hook: String(parsed.visual_hook || '').trim(),
    on_screen_text: String(parsed.on_screen_text || '').trim(),
    offer_details: String(parsed.offer_details || '').trim(),
    audience_persona: String(parsed.audience_persona || '').trim(),
    ad_library_search_terms: Array.isArray(parsed.ad_library_search_terms)
      ? parsed.ad_library_search_terms.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 3)
      : [String(parsed.niche || 'business').trim()],
    interest_keywords: Array.isArray(parsed.interest_keywords)
      ? parsed.interest_keywords.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 10)
      : [],
    recommended_age_min: ageMin,
    recommended_age_max: ageMax,
    recommended_genders: genders,
    tone: String(parsed.tone || 'warm and clear').trim(),
    language: String(parsed.language || 'English').trim(),
    transcript: transcript.slice(0, 3000),
    brand_context: brandCtx?.summary || '',
  };
}

// --- Meta Ad Library Research (GET /ads_archive) ---

export async function searchMetaAdLibrary({ searchTerms, countryCode = 'IN', userToken }) {
  const token = String(process.env.META_AD_LIBRARY_TOKEN || userToken || '').trim();
  const terms = (Array.isArray(searchTerms) ? searchTerms : [searchTerms])
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .slice(0, 3);

  const country = /^[A-Z]{2}$/.test(String(countryCode || '').toUpperCase())
    ? String(countryCode).toUpperCase()
    : 'IN';

  if (!token || !terms.length) {
    return { status: 'skipped', country, queries: terms, ads: [], note: 'No Meta token or search terms available for Ad Library lookup.' };
  }

  const collected = [];
  const seenIds = new Set();
  let lastError = '';

  for (const term of terms) {
    try {
      const p = new URLSearchParams({
        search_terms: term,
        ad_reached_countries: JSON.stringify([country]),
        ad_active_status: 'ACTIVE',
        ad_type: 'ALL',
        fields: 'id,page_name,ad_creative_bodies,ad_creative_link_titles,ad_creative_link_captions,publisher_platforms',
        limit: '10',
        access_token: token,
      });
      const data = await graphFetchJson(`${ADS_GRAPH}/ads_archive?${p}`, {}, 15000);
      for (const item of data.data || []) {
        if (!item?.id || seenIds.has(item.id)) continue;
        const body = Array.isArray(item.ad_creative_bodies) ? String(item.ad_creative_bodies[0] || '').trim() : '';
        const title = Array.isArray(item.ad_creative_link_titles) ? String(item.ad_creative_link_titles[0] || '').trim() : '';
        if (!body && !title) continue;
        seenIds.add(item.id);
        collected.push({
          id: String(item.id),
          page_name: String(item.page_name || 'Advertiser'),
          body: body.slice(0, 320),
          headline: title.slice(0, 120),
          platforms: Array.isArray(item.publisher_platforms) ? item.publisher_platforms : [],
          query: term,
        });
        if (collected.length >= 10) break;
      }
      if (collected.length >= 10) break;
    } catch (e) {
      lastError = e?.message || 'Meta Ad Library lookup failed';
    }
  }

  if (collected.length > 0) {
    return {
      status: 'live',
      country,
      queries: terms,
      ads: collected.slice(0, 8),
      note: `Analyzed ${collected.length} active Meta Ad Library creatives in ${country}.`,
    };
  }

  return {
    status: 'fallback',
    country,
    queries: terms,
    ads: [],
    note: lastError
      ? `Meta Ad Library API returned: ${lastError}. Generated copy using creative analysis + engagement best practices.`
      : `No active Ad Library matches returned for "${terms.join(', ')}" in ${country}. Generated copy from creative analysis.`,
  };
}

// --- Resolve Meta Geo-Locations & Interests via Graph /search ---

export async function resolveMetaGeoLocation(locationQuery, userToken) {
  const q = String(locationQuery || '').trim();
  if (!q) throw new Error('Location is required.');
  const p = new URLSearchParams({
    type: 'adgeolocation',
    q,
    location_types: JSON.stringify(['city', 'region', 'country']),
    limit: '5',
    access_token: userToken,
  });

  try {
    const data = await graphFetchJson(`${ADS_GRAPH}/search?${p}`, {}, 15000);
    const hit = (data.data || [])[0];
    if (hit) {
      const type = String(hit.type || 'country').toLowerCase();
      const countryCode = String(hit.country_code || (type === 'country' ? hit.key : 'IN')).toUpperCase();
      if (type === 'city') {
        return {
          matched: true,
          display_name: [hit.name, hit.region, hit.country_name].filter(Boolean).join(', '),
          country_code: countryCode,
          geo_locations: {
            cities: [{ key: String(hit.key), radius: 25, distance_unit: 'kilometer' }],
            location_types: ['home', 'recent'],
          },
        };
      }
      if (type === 'region') {
        return {
          matched: true,
          display_name: [hit.name, hit.country_name].filter(Boolean).join(', '),
          country_code: countryCode,
          geo_locations: {
            regions: [{ key: String(hit.key) }],
            location_types: ['home', 'recent'],
          },
        };
      }
      return {
        matched: true,
        display_name: String(hit.name || q),
        country_code: countryCode,
        geo_locations: {
          countries: [countryCode],
          location_types: ['home', 'recent'],
        },
      };
    }
  } catch {
    // fallback below
  }

  // Fallback: map common country names/codes cleanly
  const lower = q.toLowerCase();
  const fallbackCountry = /\b(india|mumbai|delhi|bangalore|bengaluru|pune|hyderabad|chennai|kolkata|ahmedabad|surat|jaipur|kanpur|sangli|rajkot)\b/.test(lower)
    ? 'IN'
    : /\b(usa|united states|new york|los angeles|california|texas|chicago|miami)\b/.test(lower)
      ? 'US'
      : /\b(uk|united kingdom|london|manchester)\b/.test(lower)
        ? 'GB'
        : /\b(uae|dubai|abu dhabi)\b/.test(lower)
          ? 'AE'
          : /^[a-z]{2}$/.test(lower)
            ? lower.toUpperCase()
            : 'IN';

  return {
    matched: false,
    display_name: `${q} (${fallbackCountry})`,
    country_code: fallbackCountry,
    geo_locations: {
      countries: [fallbackCountry],
      location_types: ['home', 'recent'],
    },
  };
}

export async function resolveMetaInterests(keywords, userToken, fallbackTerms = []) {
  const unique = new Map();
  const lookupBatch = async (rawTerms) => {
    const terms = [...new Set((Array.isArray(rawTerms) ? rawTerms : [])
      .map((k) => String(k || '').trim())
      .filter((k) => k.length >= 2))]
      .slice(0, 10);

    await Promise.all(
      terms.map(async (term) => {
        try {
          const p = new URLSearchParams({
            type: 'adinterest',
            q: term,
            limit: '5',
            access_token: userToken,
          });
          const data = await graphFetchJson(`${ADS_GRAPH}/search?${p}`, {}, 12000);
          const candidates = (data.data || []).filter((c) => c?.id && c?.name);
          if (!candidates.length) return;
          // Prefer a real Meta interest with healthy audience scale (>= 50k), falling back to top hit
          const best = candidates.find((c) => Number(c.audience_size_upper_bound || 0) >= 50000) || candidates[0];
          if (best?.id && best?.name && !unique.has(String(best.id))) {
            unique.set(String(best.id), {
              id: String(best.id),
              name: String(best.name),
              audience_size_lower_bound: Number(best.audience_size_lower_bound || 0),
              audience_size_upper_bound: Number(best.audience_size_upper_bound || 0),
            });
          }
        } catch {
          // ignore individual interest lookup errors
        }
      })
    );
  };

  await lookupBatch(keywords);

  // If fewer than 4 valid Meta interests matched (e.g. overly specific phrases),
  // broaden with fallback terms and core words so targeting is never empty.
  if (unique.size < 4) {
    const broader = [
      ...(Array.isArray(fallbackTerms) ? fallbackTerms : []),
      ...(Array.isArray(keywords) ? keywords : []).flatMap((k) => String(k || '').split(/[\s,/&-]+/).filter((w) => w.length >= 4)),
    ];
    await lookupBatch(broader);
  }

  return [...unique.values()]
    .sort((a, b) => (b.audience_size_upper_bound || 0) - (a.audience_size_upper_bound || 0))
    .slice(0, 8);
}

// --- Synthesize High-Converting Meta Ad Copy + Pre-filled Message ---

const BANNED_AD_CLICHES = [
  /\bstep into\b/i,
  /\belevate\b/i,
  /\bunlock\b/i,
  /\bunleash\b/i,
  /\bready to\b/i,
  /\blook no further\b/i,
  /\bgame[- ]?changer\b/i,
  /\bdiscover\b/i,
  /\bawaits\b/i,
  /\bboost your\b/i,
  /\bwhere\b[^.]{1,30}\bmeets\b/i,
  /\bexperience the\b/i,
  /\btransform your\b/i,
  /\bembark\b/i,
  /\bseamless(?:ly)?\b/i,
  /\bcurated\b/i,
  /\bdive into\b/i,
  /\bnext level\b/i,
  /\bstand out from the crowd\b/i,
  /\bin today'?s\b/i,
];

function findAdCopyIssues(copy) {
  const issues = [];
  const combined = `${copy?.primary_text || ''}\n${copy?.headline || ''}`;
  for (const re of BANNED_AD_CLICHES) {
    const m = combined.match(re);
    if (m) issues.push(`banned AI cliche "${m[0]}"`);
  }
  if (/—/.test(combined)) issues.push('em dash "—" (replace with natural punctuation)');
  if (String(copy?.headline || '').trim().length > 42) {
    issues.push(`headline is ${String(copy.headline).trim().length} chars (must be <= 38 chars)`);
  }
  if (String(copy?.primary_text || '').trim().length < 35) {
    issues.push('primary_text is too short/generic');
  }
  return issues;
}

export async function generateEngagementAdCopy({
  mediaAnalysis,
  adLibraryInsights,
  objective = 'OUTCOME_ENGAGEMENT',
  conversationPlatform = 'whatsapp',
  locationDisplay,
  pageName,
  customInstruction = '',
}) {
  const isAwareness = objective === 'OUTCOME_AWARENESS';
  const isLeadForm = objective === 'OUTCOME_LEADS' && conversationPlatform === 'lead_form';
  const isLeadsMessaging = objective === 'OUTCOME_LEADS' && !isLeadForm;

  const platformLabel = conversationPlatform === 'whatsapp'
    ? 'WhatsApp'
    : conversationPlatform === 'instagram'
      ? 'Instagram DM'
      : isLeadForm
        ? 'Instant Lead Form'
        : 'Facebook & Instagram';

  const brandCtx = mediaAnalysis?.brand_context || resolveBrandContextForMetaAd(pageName)?.summary || '';

  const objectiveBrief = isAwareness
    ? `an OUTCOME_AWARENESS (Reach & Brand Recall) ad for "${pageName || 'the business'}". Make people remember the brand, product, and location/specialty clearly. End with a light, natural closing line without forcing a DM.`
    : isLeadForm
      ? `an OUTCOME_LEADS (Instant Lead Form) ad for "${pageName || 'the business'}". Lead with a concrete reason to submit the quick inquiry form (callback, quote, catalog, or booking) and end with a crisp CTA like "Tap Sign Up for details & pricing."`
      : isLeadsMessaging
        ? `an OUTCOME_LEADS (Click-to-${platformLabel} Lead Generation) ad for "${pageName || 'the business'}". Attract serious buyers and end with a direct, natural CTA to message on ${platformLabel} for pricing/booking.`
        : `a Click-to-${platformLabel} Engagement ad for "${pageName || 'the business'}". Spark immediate curiosity and end with a natural CTA to message on ${platformLabel}.`;

  const systemText = `You are a top-performing Indian & global Meta Ads media buyer and direct-response copywriter writing ${objectiveBrief}
Return ONE valid JSON object only, no markdown:
{
  "primary_text": "3 short, sharp, human paragraphs separated by a single blank line (max 340 chars total): Paragraph 1 = concrete scroll-stopping hook grounded in what is ACTUALLY shown or spoken in the creative (6-14 words). Paragraph 2 = 1-2 tight sentences with the real product/service detail, proof, or buyer benefit. Paragraph 3 = crisp natural CTA matching the campaign goal.",
  "headline": "punchy, specific headline for the ad card (STRICTLY <= 38 characters — concrete product, offer, or location, never generic)",
  "prefilled_message": "natural first-person message a real customer would send when tapping the ad (referencing the actual product/service shown; or short 1-sentence lead form intro if Instant Lead Form)",
  "ice_breakers": ["3 realistic buyer quick-reply questions specific to THIS product/service, max 55 chars each"],
  "lead_form_question": "1 smart qualifying question for an Instant Lead Form tailored to THIS exact niche",
  "targeting_rationale": "1 concise sentence explaining why this audience targeting fits the creative"
}
NON-NEGOTIABLE COPYWRITING RULES:
- Sound like a real human marketer who actually watched the video/image — NEVER like an AI template.
- Ground every line in the actual creative (visual_hook, on_screen_text, transcript, offer_details) and Verified Brand Profile.
- If the creative is a client testimonial, lead with the real client proof/results — never write a generic brochure pitch.
- NEVER use em dashes (—). NEVER use exclamation spam. Use 0-2 tasteful emojis max (0 if serious/luxury).
- BANNED AI CLICHES (ZERO TOLERANCE): "Step into", "Ready to", "Awaits", "Boost your", "Elevate", "Unlock", "Unleash", "Look no further", "Where ... meets ...", "Discover", "Game-changer", "Experience the", "Transform your", "Embark", "Seamless", "Curated", "Dive into", "Next level", "In today's".
- Never copy competitor brand names. Never invent fake prices, discounts, or percentages not present in the creative/transcript/brand notes.
- Match the natural register of the creative (clean everyday English, or natural Hinglish if the video/instruction asks for Hinglish).
- Keep headline STRICTLY <= 38 characters so Meta never truncates it on mobile Feed/Reels.`;

  const librarySnippet = (adLibraryInsights?.ads || [])
    .slice(0, 5)
    .map((a, idx) => `Example ${idx + 1} (${a.page_name}): Headline="${a.headline}" | Body="${a.body}"`)
    .join('\n');

  const userMsg = [
    `Campaign Objective: ${objective}`,
    `Advertiser Business Page: ${pageName || 'Connected Business'}`,
    brandCtx ? `Verified Brand Profile:\n${brandCtx}` : '',
    `Target Location: ${locationDisplay}`,
    `Destination: ${platformLabel}`,
    `Creative Analysis: ${JSON.stringify({
      product_or_service: mediaAnalysis.product_or_service,
      niche: mediaAnalysis.niche,
      visual_hook: mediaAnalysis.visual_hook,
      on_screen_text: mediaAnalysis.on_screen_text || '',
      offer_details: mediaAnalysis.offer_details,
      audience_persona: mediaAnalysis.audience_persona || '',
      tone: mediaAnalysis.tone,
      language: mediaAnalysis.language,
      transcript_excerpt: String(mediaAnalysis.transcript || '').slice(0, 2000),
    })}`,
    customInstruction ? `USER CUSTOM INSTRUCTION (MUST FOLLOW): ${String(customInstruction).slice(0, 400)}` : '',
    librarySnippet ? `Active Meta Ad Library References (for structure inspiration only, never copy):\n${librarySnippet}` : '',
  ].filter(Boolean).join('\n\n');

  let parsed = await callAiJson({ systemText, userMsg, maxTokens: 900, temperature: 0.65 });

  // Automatic anti-slop quality pass: if any banned cliché, em dash, or long headline slipped through, rewrite once cleanly.
  const issues = findAdCopyIssues(parsed);
  if (issues.length > 0) {
    try {
      const fixMsg = [
        userMsg,
        `PREVIOUS DRAFT HAD ISSUES: ${issues.join('; ')}.`,
        `Previous draft: ${JSON.stringify({ primary_text: parsed.primary_text, headline: parsed.headline, prefilled_message: parsed.prefilled_message, ice_breakers: parsed.ice_breakers, lead_form_question: parsed.lead_form_question })}`,
        'Rewrite to fix EVERY listed issue. Make it sharper, more specific to the actual creative, 100% human, zero AI clichés, and headline <= 38 chars. Return the same JSON shape.',
      ].join('\n\n');
      const repaired = await callAiJson({ systemText, userMsg: fixMsg, maxTokens: 900, temperature: 0.5 });
      if (repaired?.primary_text && repaired?.headline && findAdCopyIssues(repaired).length <= issues.length) {
        parsed = repaired;
      }
    } catch {
      // Keep first draft if rewrite call fails
    }
  }

  const clampHeadline = (value) => {
    const text = String(value || '').replace(/—/g, '-').trim().replace(/\s+/g, ' ');
    if (text.length <= 38) return text;
    const cut = text.slice(0, 38);
    const boundary = cut.lastIndexOf(' ');
    return (boundary > 12 ? cut.slice(0, boundary) : cut).trim();
  };

  const primaryText = String(parsed.primary_text || '').replace(/—/g, '-').trim().slice(0, 600);
  const headline = clampHeadline(parsed.headline);
  const prefilledMessage = String(parsed.prefilled_message || '').trim().slice(0, 300);
  const iceBreakers = Array.isArray(parsed.ice_breakers)
    ? parsed.ice_breakers.map((s) => String(s || '').trim().slice(0, 80)).filter(Boolean).slice(0, 3)
    : [];

  return {
    primary_text: primaryText || `Interested in ${mediaAnalysis.product_or_service}? Tap below to connect with ${pageName || 'us'} today.`,
    headline: headline || (isAwareness ? `${pageName || 'Featured'} · Learn More`.slice(0, 38) : isLeadForm ? 'Get Details & Pricing' : `Message us on ${platformLabel}`.slice(0, 38)),
    prefilled_message: prefilledMessage || `Hi! I saw your ad for ${mediaAnalysis.product_or_service} and would like details.`,
    ice_breakers: iceBreakers.length ? iceBreakers : [
      'Can you share pricing & details?',
      'Is this available right now?',
      'How can I book or order?',
    ],
    lead_form_question: String(parsed.lead_form_question || 'What service or product are you looking for?').trim().slice(0, 140),
    targeting_rationale: String(parsed.targeting_rationale || '').trim(),
  };
}

async function createInstantLeadForm({ pageId, userToken, headline, intro, customQuestion }) {
  // Meta requires a Page Access Token to create a LeadGen Form on /{page_id}/leadgen_forms
  const pageData = await graphFetchJson(
    `${ADS_GRAPH}/${encodeURIComponent(pageId)}?fields=access_token,name&access_token=${encodeURIComponent(userToken)}`,
    {},
    15000
  );
  const pageToken = String(pageData?.access_token || '').trim();
  if (!pageToken) {
    throw new Error('Could not fetch Page access token to create the Instant Lead Form. Make sure you are an admin of the selected Facebook Page.');
  }
  const privacyUrl = String(process.env.META_LEAD_PRIVACY_URL || 'https://driftpostpage.vercel.app/privacy').trim();
  const formName = `Driftpost Lead Form · ${String(headline || 'Inquiry').slice(0, 32)} (${Date.now().toString().slice(-5)})`;
  const questions = [
    { type: 'FULL_NAME' },
    { type: 'PHONE' },
    { type: 'EMAIL' },
  ];
  if (customQuestion && String(customQuestion).trim()) {
    questions.push({ type: 'CUSTOM', key: 'inquiry_detail', label: String(customQuestion).trim().slice(0, 140) });
  }

  const body = new URLSearchParams({
    name: formName,
    locale: 'EN_US',
    questions: JSON.stringify(questions),
    privacy_policy: JSON.stringify({ url: privacyUrl, link_text: 'Privacy Policy' }),
    follow_up_action_url: privacyUrl,
    context_card: JSON.stringify({
      title: String(headline || 'Get Details & Pricing').slice(0, 60),
      style: 'PARAGRAPH_STYLE',
      content: [String(intro || 'Share your contact details and our team will reach out right away.').slice(0, 220)],
    }),
    access_token: pageToken,
  });

  const form = await graphFetchJson(`${ADS_GRAPH}/${encodeURIComponent(pageId)}/leadgen_forms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  }, 20000);
  if (!form?.id) throw new Error('Meta did not return a Lead Form ID.');
  return String(form.id);
}

// --- Transactional 5-Step Meta Marketing API Launch (Engagement / Conversations Only) ---

async function uploadAdImage({ adAccountId, buffer, filename, mimeType, userToken }) {
  const form = new FormData();
  form.append('filename', new Blob([buffer], { type: mimeType || 'image/jpeg' }), filename || 'creative.jpg');
  form.append('access_token', userToken);
  const data = await graphFetchJson(`${ADS_GRAPH}/${encodeURIComponent(adAccountId)}/adimages`, {
    method: 'POST',
    body: form,
  }, 60000);
  const imagesMap = data?.images || {};
  const firstKey = Object.keys(imagesMap)[0];
  const hash = firstKey ? imagesMap[firstKey]?.hash : null;
  if (!hash) throw new Error('Meta did not return an image hash after uploading the ad image.');
  return { image_hash: String(hash) };
}

async function uploadAdVideo({ adAccountId, buffer, filename, mimeType, userToken }) {
  const form = new FormData();
  form.append('source', new Blob([buffer], { type: mimeType || 'video/mp4' }), filename || 'creative.mp4');
  form.append('access_token', userToken);
  const data = await graphFetchJson(`${ADS_GRAPH}/${encodeURIComponent(adAccountId)}/advideos`, {
    method: 'POST',
    body: form,
  }, 120000);
  if (!data?.id) throw new Error('Meta did not return a video ID after uploading the ad video.');
  const videoId = String(data.id);

  // Wait for Meta video transcoding to finish so /adcreatives doesn't reject with "video not ready"
  let isReady = false;
  for (let attempt = 0; attempt < 18; attempt++) {
    try {
      const statusData = await graphFetchJson(
        `${ADS_GRAPH}/${encodeURIComponent(videoId)}?fields=status&access_token=${encodeURIComponent(userToken)}`,
        {},
        10000
      );
      const vStatus = String(statusData?.status?.video_status || '').toLowerCase();
      if (vStatus === 'ready') {
        isReady = true;
        break;
      }
      if (vStatus === 'error') {
        throw new Error('Meta rejected this video during ad processing. Check aspect ratio/codec and retry.');
      }
    } catch (pollErr) {
      if (/Meta rejected this video/i.test(String(pollErr?.message || ''))) throw pollErr;
    }
    await new Promise((r) => setTimeout(r, 2500));
  }
  if (!isReady) {
    throw new Error('Meta is still processing this video. Wait a few minutes, then retry publishing.');
  }

  return { video_id: videoId };
}

export function buildTargetingSpec(row) {
  const t = row.targeting || {};
  const geoLocations = row.location_resolved?.geo_locations || {
    countries: [row.location_resolved?.country_code || 'IN'],
    location_types: ['home', 'recent'],
  };

  const spec = {
    geo_locations: geoLocations,
    age_min: Math.max(18, Math.min(65, Number(t.age_min) || 21)),
    age_max: Math.max(18, Math.min(65, Number(t.age_max) || 55)),
    targeting_automation: { advantage_audience: 0 },
  };

  if (t.genders === 'male') spec.genders = [1];
  else if (t.genders === 'female') spec.genders = [2];

  const interests = Array.isArray(t.interests)
    ? t.interests.filter((i) => i?.id && i?.name).map((i) => ({ id: String(i.id), name: String(i.name) }))
    : [];
  if (interests.length) {
    spec.flexible_spec = [{ interests }];
  }

  const requestedPlacements = Array.isArray(t.placements) && t.placements.length
    ? t.placements.map((p) => String(p).toLowerCase())
    : DEFAULT_PLACEMENTS;
  const includeReels = requestedPlacements.includes('reels');
  let includeFb = requestedPlacements.includes('facebook') && row.conversation_platform !== 'instagram';
  let includeIg = requestedPlacements.includes('instagram') || row.conversation_platform === 'instagram';
  // Reels is a placement on both publishers, not a publisher itself. If the
  // user selects Reels alone, don't silently fall back to all placements.
  if (includeReels && !includeFb && !includeIg) {
    includeFb = row.conversation_platform !== 'instagram';
    includeIg = true;
  }

  const publisherPlatforms = [];
  if (includeFb) {
    publisherPlatforms.push('facebook');
    spec.facebook_positions = includeReels
      ? ['feed', 'story', 'facebook_reels']
      : ['feed', 'story'];
  }
  if (includeIg) {
    publisherPlatforms.push('instagram');
    spec.instagram_positions = includeReels
      ? ['stream', 'story', 'reels', 'explore_home']
      : ['stream', 'story', 'explore_home'];
  }
  spec.publisher_platforms = publisherPlatforms.length ? publisherPlatforms : ['facebook', 'instagram'];

  return spec;
}

function buildWelcomeMessagePayload(prefilledMessage, iceBreakers) {
  const quickReplies = (Array.isArray(iceBreakers) ? iceBreakers : [])
    .map((q) => String(q || '').trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((q) => ({
      content_type: 'text',
      title: q.slice(0, 80),
      payload: q.slice(0, 120),
    }));

  return JSON.stringify({
    type: 'VISUAL_EDITOR',
    version: 2,
    landing_screen_type: 'welcome_message',
    media_type: 'text',
    text_format: {
      message: {
        text: String(prefilledMessage || 'Hi! How can we help you today?').slice(0, 300),
        ...(quickReplies.length ? { quick_replies: quickReplies } : {}),
      },
    },
  });
}

export async function updatePublishedMetaAd({ row, userToken, updates }) {
  if (!row?.meta_campaign_id || !row?.meta_adset_id) {
    throw new Error('This draft does not have a published campaign and AdSet that can be edited.');
  }
  const campaignFields = {};
  const adsetFields = {};
  if (updates.name !== undefined) campaignFields.name = String(updates.name).trim().slice(0, 180);
  if (updates.daily_budget !== undefined) {
    if (row.media_analysis?.campaign_budget_managed) {
      throw new Error('The existing parent campaign manages this budget. A separate campaign-level budget change is required; no AdSet budget will be set.');
    }
    const amount = Number(updates.daily_budget);
    if (!Number.isFinite(amount) || amount < 1 || amount > 1_000_000) {
      throw new Error('Daily budget must be between 1 and 1,000,000 in the campaign currency.');
    }
    adsetFields.daily_budget = String(Math.round(amount * (ZERO_DECIMAL_CURRENCIES.has(String(row.currency || '').toUpperCase()) ? 1 : 100)));
  }
  if (updates.end_time !== undefined) {
    const endTime = new Date(String(updates.end_time));
    if (Number.isNaN(endTime.getTime()) || endTime.getTime() <= Date.now() + 15 * 60 * 1000) {
      throw new Error('The new end time must be at least 15 minutes in the future.');
    }
    adsetFields.end_time = endTime.toISOString();
  }
  if (updates.targeting && typeof updates.targeting === 'object') {
    adsetFields.targeting = JSON.stringify(buildTargetingSpec({
      ...row,
      targeting: { ...(row.targeting || {}), ...updates.targeting },
    }));
  }
  const status = updates.status === undefined ? '' : String(updates.status).toUpperCase();
  if (status && !['ACTIVE', 'PAUSED'].includes(status)) {
    throw new Error('Choose active or paused for campaign status.');
  }
  if (status) {
    campaignFields.status = status;
    adsetFields.status = status;
  }
  if (!Object.keys(campaignFields).length && !Object.keys(adsetFields).length) {
    throw new Error('Provide at least one supported campaign change.');
  }

  const updateNode = async (nodeId, fields) => {
    if (!Object.keys(fields).length) return null;
    const params = new URLSearchParams({ access_token: userToken });
    for (const [key, value] of Object.entries(fields)) params.set(key, String(value));
    return graphFetchJson(`${ADS_GRAPH}/${encodeURIComponent(nodeId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
  };

  const adsetResult = await updateNode(row.meta_adset_id, adsetFields);
  const campaignResult = await updateNode(row.meta_campaign_id, campaignFields);
  return {
    ok: Boolean(adsetResult?.success || campaignResult?.success),
    campaign_id: row.meta_campaign_id,
    adset_id: row.meta_adset_id,
    status: status || undefined,
    end_time: adsetFields.end_time || undefined,
    daily_budget: updates.daily_budget,
    targeting: updates.targeting,
  };
}

export async function publishEngagementAdToMeta({
  row,
  userToken,
  mediaBuffer,
  thumbnailBuffer = null,
}) {
  const adAccountId = String(row.ad_account_id || '').startsWith('act_')
    ? String(row.ad_account_id)
    : `act_${row.ad_account_id}`;
  const launchStatus = row.launch_status === 'PAUSED' ? 'PAUSED' : 'ACTIVE';
  const dateTag = new Date().toISOString().slice(0, 10);
  const shortTitle = String(row.headline || row.media_analysis?.niche || 'Ad').slice(0, 36);

  const objective = ALLOWED_OBJECTIVES.includes(String(row.objective || '').toUpperCase())
    ? String(row.objective).toUpperCase()
    : 'OUTCOME_ENGAGEMENT';
  const isAwareness = objective === 'OUTCOME_AWARENESS';
  const isLeadForm = objective === 'OUTCOME_LEADS' && row.conversation_platform === 'lead_form';
  const isAddingToExistingAdset = Boolean(row.meta_adset_id && (row.parent_campaign_row_id || row.media_analysis?.use_existing_adset));
  const isNewAdsetInExistingCampaign = Boolean(row.meta_campaign_id && row.media_analysis?.create_adset_under_existing_campaign);

  const objectiveLabel = isAwareness ? 'Awareness' : objective === 'OUTCOME_LEADS' ? 'Leads' : 'Engagement';
  const campaignName = `Driftpost ${objectiveLabel} · ${shortTitle} (${dateTag})`;

  let campaignId = isAddingToExistingAdset || isNewAdsetInExistingCampaign ? String(row.meta_campaign_id || '') : null;
  let adsetId = isAddingToExistingAdset ? String(row.meta_adset_id) : null;
  let createdNewCampaign = false;
  let createdNewAdset = false;
  let creativeId = null;
  let adId = null;
  let mediaRef = '';

  const postForm = (endpoint, fields, timeoutMs = 30000) => {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined || v === null || v === '') continue;
      body.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    }
    body.set('access_token', userToken);
    return graphFetchJson(`${ADS_GRAPH}/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    }, timeoutMs);
  };

  try {
    if (row.media_analysis?.existing_post?.partnership_ad && !row.media_analysis.existing_post.partnership_ad_code) {
      const source = row.media_analysis.existing_post;
      const verified = await resolveInstagramPartnershipMedia({
        url: source.permalink, pageId: row.page_id, instagramActorId: row.instagram_actor_id, userToken,
      });
      if (verified.source_instagram_media_id !== source.source_instagram_media_id
        || verified.creator_instagram_id !== source.creator_instagram_id) {
        throw new Error('The partnership creative or creator changed since review. Prepare a new review before publishing.');
      }
    }
    if (isNewAdsetInExistingCampaign) {
      const parentCampaign = (await fetchMetaCampaigns({ adAccountId, userToken }))
        .find((campaign) => campaign.id === String(row.meta_campaign_id));
      if (!parentCampaign) throw new Error('The selected parent campaign is no longer available in this Ad Account. Refresh campaigns and prepare the AdSet again.');
      if (parentCampaign.objective !== objective) throw new Error('The parent campaign objective changed after review. Refresh campaigns and prepare the AdSet again.');
      if (['DELETED', 'ARCHIVED'].includes(parentCampaign.status)) throw new Error('The selected parent campaign was archived or deleted after review.');
      const isNowCampaignBudgeted = Boolean(parentCampaign.daily_budget || parentCampaign.lifetime_budget);
      if (isNowCampaignBudgeted !== Boolean(row.media_analysis?.campaign_budget_managed)) {
        throw new Error('The parent campaign budget setup changed after review. Refresh campaigns and prepare the AdSet again.');
      }
    }

    if (!isAddingToExistingAdset) {
      if (!isNewAdsetInExistingCampaign) {
        // 1. Create Campaign (always PAUSED first so partial failure never spends budget)
        const camp = await postForm(`${encodeURIComponent(adAccountId)}/campaigns`, {
          name: campaignName,
          objective,
          status: 'PAUSED',
          special_ad_categories: [],
          is_adset_budget_sharing_enabled: 'false',
        });
        campaignId = String(camp.id);
        createdNewCampaign = true;
      }

      // 2. Create AdSet tailored to Engagement / Awareness / Leads
      const optimizationGoal = isAwareness
        ? 'REACH'
        : isLeadForm
          ? 'LEAD_GENERATION'
          : 'CONVERSATIONS';
      const destinationType = isAwareness
        ? undefined
        : isLeadForm
          ? 'ON_AD'
          : row.conversation_platform === 'whatsapp'
            ? 'WHATSAPP'
            : 'INSTAGRAM_DIRECT';

      const promotedObject = { page_id: String(row.page_id) };
      if (!isAwareness && !isLeadForm && row.conversation_platform === 'whatsapp' && row.whatsapp_number) {
        const cleanWa = String(row.whatsapp_number).trim().replace(/[^\d+]/g, '');
        if (cleanWa) promotedObject.whatsapp_phone_number = cleanWa;
      }

      const budgetMinor = toMinorBudget(row.budget_amount, row.currency);
      const nowPlus5m = new Date(Date.now() + 5 * 60 * 1000);
      const parsedStart = new Date(row.start_time);
      const effectiveStart = Number.isNaN(parsedStart.getTime()) || parsedStart.getTime() < Date.now() + 2 * 60 * 1000
        ? nowPlus5m
        : parsedStart;
      const parsedEnd = new Date(row.end_time);
      if (Number.isNaN(parsedEnd.getTime()) || parsedEnd.getTime() <= effectiveStart.getTime() + 60 * 60 * 1000) {
        throw new Error('End time must be at least 1 hour after the start time. Update your schedule and retry.');
      }

      const adsetFields = {
        name: isNewAdsetInExistingCampaign
          ? `${String(row.media_analysis?.parent_campaign_name || 'Campaign')} - ${shortTitle} (${dateTag})`
          : `${campaignName} - AdSet`,
        campaign_id: campaignId,
        optimization_goal: optimizationGoal,
        billing_event: 'IMPRESSIONS',
        bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
        ...(destinationType ? { destination_type: destinationType } : {}),
        promoted_object: promotedObject,
        targeting: buildTargetingSpec(row),
        start_time: effectiveStart.toISOString(),
        end_time: parsedEnd.toISOString(),
        status: 'PAUSED',
      };
      if (!row.media_analysis?.campaign_budget_managed) {
        if (row.budget_type === 'lifetime') {
          adsetFields.lifetime_budget = budgetMinor;
        } else {
          adsetFields.daily_budget = budgetMinor;
        }
      }

      let adset;
      try {
        adset = await postForm(`${encodeURIComponent(adAccountId)}/adsets`, adsetFields);
      } catch (adsetErr) {
        const msg = String(adsetErr?.message || '');
        const igPos = adsetFields.targeting?.instagram_positions;
        if (Array.isArray(igPos) && igPos.includes('explore_home') && /explore|instagram_positions|placement|2490589/i.test(msg)) {
          adsetFields.targeting = {
            ...adsetFields.targeting,
            instagram_positions: igPos.filter((p) => p !== 'explore_home'),
          };
          adset = await postForm(`${encodeURIComponent(adAccountId)}/adsets`, adsetFields);
        } else {
          throw adsetErr;
        }
      }
      adsetId = String(adset.id);
      createdNewAdset = true;
    }

    // 3 & 4. Direct Existing Post/Reel/Video (ZERO download/upload) OR Uploaded Media
    const existingPost = row.media_analysis?.existing_post || null;
    let leadGenFormId = '';
    if (isLeadForm) {
      leadGenFormId = await createInstantLeadForm({
        pageId: row.page_id,
        userToken,
        headline: row.headline,
        intro: row.prefilled_message,
        customQuestion: row.targeting?.lead_form_question || '',
      });
    }

    const cta = isAwareness
      ? {
          type: 'LEARN_MORE',
          value: { link: `https://fb.me/${encodeURIComponent(row.page_id)}` },
        }
      : isLeadForm
        ? {
            type: 'SIGN_UP',
            value: { lead_gen_form_id: leadGenFormId },
          }
        : row.conversation_platform === 'whatsapp'
          ? {
              type: 'WHATSAPP_MESSAGE',
              value: { app_destination: 'WHATSAPP' },
            }
          : {
              type: 'INSTAGRAM_MESSAGE',
              value: { app_destination: 'INSTAGRAM_DIRECT' },
            };
    const isMessagingAd = !isAwareness && !isLeadForm;
    const welcomePayload = isMessagingAd ? buildWelcomeMessagePayload(row.prefilled_message, row.ice_breakers) : null;

    if (existingPost?.kind === 'ig_media' && (existingPost.source_instagram_media_id || existingPost.partnership_ad_code)) {
      // Meta official docs: promote existing Instagram Reel/Post directly via source_instagram_media_id
      mediaRef = existingPost.partnership_ad_code ? String(existingPost.permalink || '') : existingPost.source_instagram_media_id;
      const creativePayload = {
        name: `${campaignName} - IG Existing Creative`,
        ...(existingPost.partnership_ad_code ? {} : { source_instagram_media_id: String(existingPost.source_instagram_media_id) }),
        object_id: String(row.page_id),
        ...(existingPost.partnership_ad ? {
          facebook_branded_content: { sponsor_page_id: String(row.page_id) },
          instagram_branded_content: { sponsor_id: String(row.instagram_actor_id) },
          branded_content: existingPost.partnership_ad_code ? { instagram_boost_post_access_token: String(existingPost.partnership_ad_code), ad_format: 1 } : { ad_format: 1 },
        } : row.instagram_actor_id ? { instagram_user_id: String(row.instagram_actor_id) } : {}),
        call_to_action: cta,
      };
      const creative = await postForm(`${encodeURIComponent(adAccountId)}/adcreatives`, creativePayload);
      creativeId = String(creative.id);
    } else if (existingPost?.kind === 'fb_story' && existingPost.object_story_id) {
      // Meta official docs: promote existing Facebook Page Post/Reel directly via object_story_id
      mediaRef = existingPost.object_story_id;
      const creative = await postForm(`${encodeURIComponent(adAccountId)}/adcreatives`, {
        name: `${campaignName} - FB Existing Story Creative`,
        object_story_id: String(existingPost.object_story_id),
        ...(row.instagram_actor_id ? { instagram_user_id: String(row.instagram_actor_id) } : {}),
        call_to_action: cta,
      });
      creativeId = String(creative.id);
    } else if (existingPost?.kind === 'fb_video' && existingPost.video_id) {
      // Meta official docs: run ad directly on existing Facebook Page video_id (ZERO download/re-upload)
      mediaRef = String(existingPost.video_id);
      const objectStorySpec = {
        page_id: String(row.page_id),
        ...(row.instagram_actor_id ? { instagram_user_id: String(row.instagram_actor_id) } : {}),
        video_data: {
          video_id: String(existingPost.video_id),
          ...(existingPost.thumbnail_url ? { image_url: String(existingPost.thumbnail_url) } : {}),
          message: String(row.primary_text || '').trim(),
          title: String(row.headline || '').trim(),
          call_to_action: cta,
          ...(welcomePayload ? { page_welcome_message: welcomePayload } : {}),
        },
      };
      const creative = await postForm(`${encodeURIComponent(adAccountId)}/adcreatives`, {
        name: `${campaignName} - Existing Video Creative`,
        object_story_spec: objectStorySpec,
      });
      creativeId = String(creative.id);
    } else {
      // Uploaded media path
      let imageHash = '';
      let videoId = '';
      if (row.media_type === 'video') {
        const vid = await uploadAdVideo({
          adAccountId,
          buffer: mediaBuffer,
          filename: row.media_filename || 'ad.mp4',
          mimeType: row.media_mime || 'video/mp4',
          userToken,
        });
        videoId = vid.video_id;
        mediaRef = videoId;
        if (thumbnailBuffer) {
          const thumb = await uploadAdImage({
            adAccountId,
            buffer: thumbnailBuffer,
            filename: 'thumb.jpg',
            mimeType: 'image/jpeg',
            userToken,
          });
          imageHash = thumb.image_hash;
        }
      } else {
        const img = await uploadAdImage({
          adAccountId,
          buffer: mediaBuffer,
          filename: row.media_filename || 'ad.jpg',
          mimeType: row.media_mime || 'image/jpeg',
          userToken,
        });
        imageHash = img.image_hash;
        mediaRef = imageHash;
      }

      const objectStorySpec = {
        page_id: String(row.page_id),
        ...(row.instagram_actor_id ? { instagram_user_id: String(row.instagram_actor_id) } : {}),
      };

      if (row.media_type === 'video') {
        objectStorySpec.video_data = {
          video_id: videoId,
          ...(imageHash ? { image_hash: imageHash } : {}),
          message: String(row.primary_text || '').trim(),
          title: String(row.headline || '').trim(),
          call_to_action: cta,
          ...(welcomePayload ? { page_welcome_message: welcomePayload } : {}),
        };
      } else {
        objectStorySpec.link_data = {
          image_hash: imageHash,
          link: row.conversation_platform === 'whatsapp'
            ? 'https://api.whatsapp.com/send'
            : `https://fb.me/${encodeURIComponent(row.page_id)}`,
          message: String(row.primary_text || '').trim(),
          name: String(row.headline || '').trim(),
          call_to_action: cta,
          ...(welcomePayload ? { page_welcome_message: welcomePayload } : {}),
        };
      }

      const creative = await postForm(`${encodeURIComponent(adAccountId)}/adcreatives`, {
        name: `${campaignName} - Creative`,
        object_story_spec: objectStorySpec,
      });
      creativeId = String(creative.id);
    }

    // 5. Create Ad (always PAUSED first so prepaid/new accounts succeed cleanly before activation)
    const ad = await postForm(`${encodeURIComponent(adAccountId)}/ads`, {
      name: `${campaignName} - Ad`,
      adset_id: adsetId,
      creative: { creative_id: creativeId },
      status: 'PAUSED',
    });
    adId = String(ad.id);

    // 6. Activate Ad (and new AdSet/Campaign if newly created) only after the entire pipeline succeeded
    if (launchStatus === 'ACTIVE') {
      await postForm(encodeURIComponent(adId), { status: 'ACTIVE' });
      if (createdNewCampaign) {
        await postForm(encodeURIComponent(adsetId), { status: 'ACTIVE' });
        await postForm(encodeURIComponent(campaignId), { status: 'ACTIVE' });
      } else if (createdNewAdset) {
        await postForm(encodeURIComponent(adsetId), { status: 'ACTIVE' });
      }
    }

    return {
      meta_campaign_id: campaignId,
      meta_adset_id: adsetId,
      meta_creative_id: creativeId,
      meta_ad_id: adId,
      meta_media_ref: mediaRef,
      launch_status: launchStatus,
      created_new_adset: isNewAdsetInExistingCampaign,
    };
  } catch (err) {
    // Roll back only the objects created by this attempt; never delete an existing parent.
    if (createdNewCampaign && campaignId) {
      await fetch(`${ADS_GRAPH}/${encodeURIComponent(campaignId)}?access_token=${encodeURIComponent(userToken)}`, {
        method: 'DELETE',
        signal: AbortSignal.timeout(10000),
      }).catch(() => {});
    } else if (createdNewAdset && adsetId) {
      await fetch(`${ADS_GRAPH}/${encodeURIComponent(adsetId)}?access_token=${encodeURIComponent(userToken)}`, {
        method: 'DELETE',
        signal: AbortSignal.timeout(10000),
      }).catch(() => {});
    }
    throw err;
  }
}

export function isMetaFundingError(err) {
  const subcode = Number(err?.metaError?.error_subcode || 0);
  const code = Number(err?.metaError?.code || 0);
  const msg = String(err?.message || '');
  // 1359188 = No payment method, 1359102 / 1487390 / 2446388 = billing/account status/spend limit
  if ([1359188, 1359102, 1487390, 2446388, 1815199, 1487654].includes(subcode)) return true;
  if (code === 190) return false;
  return /no payment method|payment method|billing|insufficient funds|add funds|funding source|spend limit|account.*disabled|unsettled|account status/i.test(msg);
}

export async function publishWithFundingCascade({
  row,
  userToken,
  mediaBuffer,
  thumbnailBuffer = null,
}) {
  // If adding a new Ad directly inside an existing Meta AdSet, always publish on that exact AdSet's Ad Account!
  if ((row.meta_adset_id && (row.parent_campaign_row_id || row.media_analysis?.use_existing_adset))
    || (row.meta_campaign_id && row.media_analysis?.create_adset_under_existing_campaign)) {
    const published = await publishEngagementAdToMeta({
      row,
      userToken,
      mediaBuffer,
      thumbnailBuffer,
    });
    return {
      ...published,
      ad_account_id: row.ad_account_id,
      ad_account_name: row.ad_account_name,
      currency: row.currency || 'INR',
      funding_scope: row.meta_adset_id ? 'existing_adset' : 'existing_campaign',
    };
  }

  // Respect the account the user explicitly chose. A funding error must never
  // silently publish the campaign through a different personal/business account.
  const { adAccounts } = await fetchMetaAdAssets(userToken);
  const selected = requireSelectedMetaAdAccount(adAccounts, row.ad_account_id);
  const attemptRow = {
    ...row,
    ad_account_id: selected.id,
    ad_account_name: selected.name || row.ad_account_name,
    currency: selected.currency || row.currency || 'INR',
  };
  try {
    const published = await publishEngagementAdToMeta({
      row: attemptRow,
      userToken,
      mediaBuffer,
      thumbnailBuffer,
    });
    return {
      ...published,
      ad_account_id: selected.id,
      ad_account_name: selected.business_name
        ? `${selected.name} (${selected.business_name})`
        : selected.name,
      currency: selected.currency || row.currency || 'INR',
      funding_scope: selected.scope,
    };
  } catch (err) {
    if (isMetaFundingError(err)) {
      throw new Error(
        `Meta could not fund the selected account "${selected.name}". Add or update its payment method in Ads Manager, or choose another account yourself. Driftpost did not switch accounts.`
      );
    }
    throw err;
  }
}

export async function pauseMetaAdCampaign({ metaCampaignId, userToken }) {
  if (!metaCampaignId || !userToken) throw new Error('Missing Meta campaign ID or access token.');
  const body = new URLSearchParams({ status: 'PAUSED', access_token: userToken });
  return graphFetchJson(`${ADS_GRAPH}/${encodeURIComponent(metaCampaignId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  }, 15000);
}
