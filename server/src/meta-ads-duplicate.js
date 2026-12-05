// Duplication tools: copy campaigns, AdSets, and ads at the Meta level.
// All mutations require explicit user confirmation via the assistant approval gate.
// The Meta Marketing API does not have a single "duplicate" endpoint; each level
// is re-created by reading the source object and POSTing a new sibling.

const GRAPH_VERSION = process.env.META_ADS_GRAPH_VERSION || 'v21.0';
const BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

async function graph(token, path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) },
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.error) throw new Error(body?.error?.message || `Meta API ${res.status}`);
  return body;
}

// Resolve the ad account ID from a source object. The source object must
// already have been read with `account_id` in its fields list.
function actId(source) {
  const raw = String(source?.account_id || '').replace(/^act_/, '');
  return `act_${raw}`;
}

// ── Campaign duplication ──────────────────────────────────────────────────────
// Reads the source campaign, then creates a new campaign with the same objective,
// buying type, and special-ad-category settings. Status is always PAUSED.
export async function duplicateMetaCampaign({ metaCampaignId, name, userToken }) {
  const source = await graph(userToken, `/${metaCampaignId}?fields=id,name,account_id,objective,buying_type,special_ad_categories,special_ad_category_country,status,daily_budget,lifetime_budget,bid_strategy`);
  const form = new URLSearchParams();
  form.set('name', name || `${source.name || 'Campaign'} (Copy)`);
  form.set('objective', source.objective || 'OUTCOME_ENGAGEMENT');
  form.set('status', 'PAUSED');
  if (source.buying_type) form.set('buying_type', source.buying_type);
  if (Array.isArray(source.special_ad_categories) && source.special_ad_categories.length) {
    form.set('special_ad_categories', JSON.stringify(source.special_ad_categories));
  }
  if (source.special_ad_category_country) form.set('special_ad_category_country', source.special_ad_category_country);
  const created = await graph(userToken, `/${actId(source)}/campaigns`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  return {
    source_campaign_id: source.id,
    new_campaign_id: created.id,
    name: form.get('name'),
    status: 'PAUSED',
    objective: source.objective,
  };
}

// ── AdSet duplication ─────────────────────────────────────────────────────────
// Reads the source AdSet, then creates a new AdSet under the specified campaign
// with the same targeting, optimization goal, billing event, and schedule.
// Budget is copied unless overridden. Status is always PAUSED.
export async function duplicateMetaAdset({ metaAdsetId, targetCampaignId, name, dailyBudget, startEndTime, userToken }) {
  const fields = 'id,name,account_id,campaign_id,objective,optimization_goal,billing_event,targeting,daily_budget,lifetime_budget,bid_strategy,status,start_time,end_time,promoted_object,attribution_spec,destination_type';
  const source = await graph(userToken, `/${metaAdsetId}?fields=${fields}`);
  const campaignId = targetCampaignId || source.campaign_id;
  if (!campaignId) throw new Error('A target campaign is required to duplicate an AdSet.');
  const form = new URLSearchParams();
  form.set('name', name || `${source.name || 'AdSet'} (Copy)`);
  form.set('campaign_id', campaignId);
  form.set('optimization_goal', source.optimization_goal || 'OFFSITE_CONVERSIONS');
  form.set('billing_event', source.billing_event || 'IMPRESSIONS');
  form.set('bid_strategy', source.bid_strategy || 'LOWEST_COST_WITHOUT_CAP');
  form.set('status', 'PAUSED');
  if (source.targeting) form.set('targeting', JSON.stringify(source.targeting));
  if (source.promoted_object) form.set('promoted_object', JSON.stringify(source.promoted_object));
  if (source.attribution_spec) form.set('attribution_spec', JSON.stringify(source.attribution_spec));
  if (source.destination_type) form.set('destination_type', source.destination_type);
  // Tool-supplied dailyBudget is in major units; source.daily_budget is Meta
  // minor units. Convert source to major for consistency, then set as minor.
  const sourceDailyMajor = source.daily_budget ? Number(source.daily_budget) / 100 : null;
  const budgetMajor = dailyBudget ?? sourceDailyMajor;
  if (budgetMajor) form.set('daily_budget', String(Math.round(budgetMajor * 100)));
  const times = startEndTime || {};
  if (times.start_time || source.start_time) form.set('start_time', times.start_time || source.start_time);
  if (times.end_time || source.end_time) form.set('end_time', times.end_time || source.end_time);
  const created = await graph(userToken, `/${actId(source)}/adsets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  return {
    source_adset_id: source.id,
    new_adset_id: created.id,
    campaign_id: campaignId,
    name: form.get('name'),
    status: 'PAUSED',
  };
}

// ── Ad duplication ────────────────────────────────────────────────────────────
// Reads the source ad, then creates a new ad under the specified AdSet reusing
// the same creative. Status is always PAUSED.
export async function duplicateMetaAd({ metaAdId, targetAdsetId, name, userToken }) {
  const source = await graph(userToken, `/${metaAdId}?fields=id,name,account_id,adset_id,creative,status,tracking_specs,conversion_domain`);
  const adsetId = targetAdsetId || source.adset_id;
  if (!adsetId) throw new Error('A target AdSet is required to duplicate an ad.');
  const form = new URLSearchParams();
  form.set('name', name || `${source.name || 'Ad'} (Copy)`);
  form.set('adset_id', adsetId);
  form.set('status', 'PAUSED');
  if (source.creative?.creative_id) form.set('creative', JSON.stringify({ creative_id: source.creative.creative_id }));
  else if (source.creative?.id) form.set('creative', JSON.stringify({ creative_id: source.creative.id }));
  else throw new Error('The source ad has no reusable creative ID.');
  if (source.tracking_specs) form.set('tracking_specs', JSON.stringify(source.tracking_specs));
  if (source.conversion_domain) form.set('conversion_domain', source.conversion_domain);
  const created = await graph(userToken, `/${actId(source)}/ads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  return {
    source_ad_id: source.id,
    new_ad_id: created.id,
    adset_id: adsetId,
    name: form.get('name'),
    status: 'PAUSED',
  };
}

// ── Full chain: duplicate campaign + AdSets + ads ─────────────────────────────
// "go this campaign, in this adset, and duplicate this ad" → one tool call
// that reads the source tree and re-creates the requested level(s).
export async function duplicateMetaChain({ sourceCampaignId, sourceAdsetId, sourceAdId, targetCampaignId, targetAdsetId, name, dailyBudget, userToken }) {
  const result = { steps: [] };
  if (sourceAdId && !sourceCampaignId && !sourceAdsetId) {
    // Duplicate just one ad into an existing or same AdSet
    const ad = await duplicateMetaAd({
      metaAdId: sourceAdId,
      targetAdsetId: targetAdsetId || undefined,
      name,
      userToken,
    });
    result.steps.push({ type: 'ad', ...ad });
    return result;
  }
  if (sourceAdsetId && !sourceCampaignId) {
    // Duplicate an AdSet (and optionally one ad within it)
    const adset = await duplicateMetaAdset({
      metaAdsetId: sourceAdsetId,
      targetCampaignId,
      name,
      dailyBudget,
      userToken,
    });
    result.steps.push({ type: 'adset', ...adset });
    if (sourceAdId) {
      const ad = await duplicateMetaAd({
        metaAdId: sourceAdId,
        targetAdsetId: adset.new_adset_id,
        userToken,
      });
      result.steps.push({ type: 'ad', ...ad });
    }
    return result;
  }
  if (sourceCampaignId) {
    // Duplicate a campaign (and optionally its AdSets/ads)
    const campaign = await duplicateMetaCampaign({
      metaCampaignId: sourceCampaignId,
      name,
      userToken,
    });
    result.steps.push({ type: 'campaign', ...campaign });
    if (sourceAdsetId) {
      const adset = await duplicateMetaAdset({
        metaAdsetId: sourceAdsetId,
        targetCampaignId: campaign.new_campaign_id,
        dailyBudget,
        userToken,
      });
      result.steps.push({ type: 'adset', ...adset });
      if (sourceAdId) {
        const ad = await duplicateMetaAd({
          metaAdId: sourceAdId,
          targetAdsetId: adset.new_adset_id,
          userToken,
        });
        result.steps.push({ type: 'ad', ...ad });
      }
    }
    return result;
  }
  throw new Error('Provide a source campaign_id, adset_id, or ad_id to duplicate.');
}
