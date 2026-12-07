import { META_AD_DRAFT_DELIVERY_PROPERTIES, META_AD_REVIEW_PROPERTIES, normalizeMetaAdDraftChanges, validateExistingMetaMediaUrl, validateMetaObject } from './meta-ads-agent-validation.js';
import { duplicateMetaChain } from './meta-ads-duplicate.js';
import { marketOptimization, MARKET_OPTIMIZATION_TOOL } from './meta-ads-market.js';
import { buildMetaAdSetupPlan, resolveMetaAdSetup } from './meta-ad-setup.js';

const BASE = '/api/automations/meta-ads';
const text = (maxLength = 180) => ({ type: 'string', minLength: 1, maxLength });
const id = (maxLength = 180) => ({ ...text(maxLength), pattern: '^[A-Za-z0-9_-]+$' });
const connection = { connection_id: id(80) };
const tool = (name, description, properties, required = []) => ({
  name: `driftpost_${name}`, description,
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
});

export const META_ADS_TOOLS = [
  tool('build_meta_ad_setup', 'Build one non-negotiable setup plan from verified account, campaign, Page and creative choices. Use once after resolving identity; never restart questions or alter confirmed selections. Does not prepare or publish.', {
    ad_account_id: id(), ad_account_name: text(), page_id: id(), page_name: text(), confirmed_page_name: text(),
    campaign_id: id(), campaign_name: text(), objective: text(60), destination: text(60), location: text(120),
    existing_media_url: text(2000), ...connection,
  }),
  tool('resolve_meta_ad_setup', 'FIRST resolve Meta ad identity before preparing: independently verify the requested ad account, Page, campaign, and ownership of the existing Reel. Pass only user-chosen IDs or names; do not turn an account name into a Page name. Returns exact selections, ranked campaign candidates, media checks and remaining blockers. Read-only; no analysis, upload or publishing.', {
    ad_account_id: id(), ad_account_name: text(), page_id: id(), page_name: text(),
    campaign_id: id(), campaign_name: text(), existing_media_url: text(2000), ...connection,
  }),
  tool('list_meta_campaigns', 'Read all campaigns in a verified connected Meta ad account. Use this to resolve campaign names against live candidates, including closest-match requests. No performance insights.', { ad_account_id: id(), ...connection }, ['ad_account_id']),
  tool('list_meta_adsets', 'Read all AdSets in a verified account; optionally filter by campaign.', { ad_account_id: id(), campaign_id: id(), ...connection }, ['ad_account_id']),
  tool('search_meta_locations', 'Resolve a location using the existing Meta geo helper. Inspect matched=false: fallback is not verified targeting.', { query: text(180), ...connection }, ['query']),
  tool('search_meta_interests', 'Look up real Meta interest IDs using the existing helper; empty results may reflect lookup failure.', { query: { ...text(80), minLength: 2 }, ...connection }, ['query']),
  tool('list_meta_page_posts', 'Read recent Page videos and linked Instagram media. Instagram identity is derived from the verified Page. Results are capped and may be incomplete.', { page_id: id(), ...connection }, ['page_id']),
  tool('get_meta_ad_details', 'Read safe local draft/published ad details, review version and shared campaign/AdSet warnings. Not live performance data.', { campaign_id: id() }, ['campaign_id']),
  tool('update_meta_ad_draft', 'Edit only local pending/failed draft copy, targeting, budget or schedule. Never mutates Meta. Budget uses the verified original account currency/minimum; budget/schedule edits are unavailable for inherited AdSets. Dates need explicit timezones. Optional draft_version prevents stale review edits.', { campaign_id: id(), draft_version: text(80), ...META_AD_REVIEW_PROPERTIES, ...META_AD_DRAFT_DELIVERY_PROPERTIES }, ['campaign_id']),
  tool('reject_meta_ad', 'Discard a pending/failed local ad draft. Requires explicit user confirmation.', { campaign_id: id() }, ['campaign_id']),
  tool('prepare_meta_ad_in_adset', 'Prepare an ad in a verified existing AdSet, without publishing. Delivery is inherited; local placeholder budget is not authoritative.', { ad_account_id: id(), meta_adset_id: id(), meta_campaign_id: id(), page_id: id(), existing_media_url: text(2000), ad_note: { type: 'string', maxLength: 800 }, ...connection }, ['ad_account_id', 'meta_adset_id', 'page_id', 'existing_media_url']),
  tool('search_meta_ad_library', 'Read active creative examples via the existing Ad Library helper. Not evidence of winning ads or performance; availability depends on permissions.', { query: text(180), country_code: { type: 'string', pattern: '^[A-Z]{2}$' }, ...connection }, ['query', 'country_code']),
  tool('duplicate_meta_campaign', 'Duplicate an existing Meta campaign. Creates a PAUSED copy with the same objective and settings. Requires explicit user confirmation before execution.', { meta_campaign_id: id(), name: { type: 'string', maxLength: 180 }, ...connection }, ['meta_campaign_id']),
  tool('duplicate_meta_adset', 'Duplicate an existing Meta AdSet into a target campaign. Creates a PAUSED copy with the same targeting, optimization goal, and billing. Requires explicit user confirmation.', { meta_adset_id: id(), target_campaign_id: id(), name: { type: 'string', maxLength: 180 }, daily_budget: { type: 'number', minimum: 1, maximum: 1000000 }, ...connection }, ['meta_adset_id']),
  tool('duplicate_meta_ad', 'Duplicate an existing Meta ad into a target AdSet, reusing the same creative. Creates a PAUSED copy. Requires explicit user confirmation.', { meta_ad_id: id(), target_adset_id: id(), name: { type: 'string', maxLength: 180 }, ...connection }, ['meta_ad_id']),
  tool('duplicate_meta_chain', 'Duplicate a chain: campaign, AdSet, and/or ad in one call. For complex tasks like "go this campaign, in this adset, and duplicate this ad". Each level is re-created PAUSED. Requires explicit user confirmation.', { source_campaign_id: id(), source_adset_id: id(), source_ad_id: id(), target_campaign_id: id(), target_adset_id: id(), name: { type: 'string', maxLength: 180 }, daily_budget: { type: 'number', minimum: 1, maximum: 1000000 }, ...connection }, []),
  tool('market_optimization', 'Get market-aware optimization guidance for ad copy and targeting based on brand genre, objective, and platform. Returns hooks, CTAs, targeting tips, and compliance rules. Use BEFORE writing ad copy.', { objective: { type: 'string', enum: ['OUTCOME_ENGAGEMENT', 'OUTCOME_AWARENESS', 'OUTCOME_LEADS'] }, platform: { type: 'string', enum: ['instagram', 'facebook', 'whatsapp'] }, brand_name: { type: 'string', maxLength: 160 }, brief: { type: 'string', maxLength: 500 } }, ['objective']),
  tool('batch_meta_operation', 'Duplicate multiple Meta campaigns/AdSets/ads as PAUSED copies. Requires explicit user confirmation showing the full scope first. Batch pause/resume is unsupported; use separately reviewed live edits on verified local campaign rows.', { operation: { type: 'string', enum: ['duplicate'] }, target_type: { type: 'string', enum: ['campaign', 'adset', 'ad'] }, target_ids: { type: 'array', items: { type: 'string', pattern: '^[A-Za-z0-9_-]+$' }, minItems: 1, maxItems: 20 }, name_suffix: { type: 'string', maxLength: 40 }, ...connection }, ['operation', 'target_type', 'target_ids']),
];

const schemas = new Map(META_ADS_TOOLS.map((entry) => [entry.name, entry.inputSchema]));
function getPath(suffix, args, fields) {
  const query = new URLSearchParams();
  for (const key of fields) if (args[key] !== undefined) query.set(key === 'query' ? 'q' : key, args[key]);
  return `${BASE}/${suffix}${query.size ? `?${query}` : ''}`;
}
function json(method, body) {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export async function executeMetaAdsTool(name, args, { request, auth = {} }) {
  const schema = schemas.get(name);
  if (!schema) throw new Error(`Unsupported Meta Ads tool: ${name}`);
  const a = validateMetaObject(args || {}, schema);
  switch (name) {
    case 'driftpost_resolve_meta_ad_setup':
      if (a.existing_media_url) validateExistingMetaMediaUrl(a.existing_media_url);
      return resolveMetaAdSetup(a, request);
    case 'driftpost_build_meta_ad_setup': {
      if (a.existing_media_url) validateExistingMetaMediaUrl(a.existing_media_url);
      return buildMetaAdSetupPlan(a, await resolveMetaAdSetup(a, request));
    }
    case 'driftpost_list_meta_campaigns':
      return request(getPath('campaigns', a, ['ad_account_id', 'connection_id']));
    case 'driftpost_list_meta_adsets':
      return request(getPath('adsets', a, ['ad_account_id', 'campaign_id', 'connection_id']));
    case 'driftpost_search_meta_locations':
      return request(getPath('locations', a, ['query', 'connection_id']));
    case 'driftpost_search_meta_interests':
      return request(getPath('interests', a, ['query', 'connection_id']));
    case 'driftpost_list_meta_page_posts':
      return request(getPath('posts', a, ['page_id', 'connection_id']));
    case 'driftpost_search_meta_ad_library':
      return request(getPath('ad-library', a, ['query', 'country_code', 'connection_id']));
    case 'driftpost_get_meta_ad_details':
      return request(`${BASE}/drafts/${encodeURIComponent(a.campaign_id)}`);
    case 'driftpost_update_meta_ad_draft': {
      const { campaign_id, draft_version, ...review } = a;
      const changes = normalizeMetaAdDraftChanges(review);
      if (!Object.keys(changes).length) throw new Error('Provide at least one supported review change.');
      return request(`${BASE}/drafts/${encodeURIComponent(campaign_id)}`, json('PATCH', { ...changes, ...(draft_version ? { draft_version } : {}) }));
    }
    case 'driftpost_reject_meta_ad': {
      const result = await request(`${BASE}/${encodeURIComponent(a.campaign_id)}/reject`, json('POST', {}));
      return { ...result, campaign_id: a.campaign_id };
    }
    case 'driftpost_prepare_meta_ad_in_adset': {
      const mediaUrl = validateExistingMetaMediaUrl(a.existing_media_url);
      const form = new FormData();
      for (const key of ['ad_account_id', 'meta_adset_id', 'meta_campaign_id', 'page_id', 'ad_note', 'connection_id']) {
        if (a[key] !== undefined) form.append(key, a[key]);
      }
      form.append('existing_video_url', mediaUrl);
      return request(`${BASE}/prepare-in-adset`, { method: 'POST', body: form });
    }
    case 'driftpost_duplicate_meta_campaign':
      return request('/api/automations/meta-ads/duplicate', json('POST', { level: 'campaign', source_id: a.meta_campaign_id, name: a.name, connection_id: a.connection_id }));
    case 'driftpost_duplicate_meta_adset':
      return request('/api/automations/meta-ads/duplicate', json('POST', { level: 'adset', source_id: a.meta_adset_id, target_campaign_id: a.target_campaign_id, name: a.name, daily_budget: a.daily_budget, connection_id: a.connection_id }));
    case 'driftpost_duplicate_meta_ad':
      return request('/api/automations/meta-ads/duplicate', json('POST', { level: 'ad', source_id: a.meta_ad_id, target_adset_id: a.target_adset_id, name: a.name, connection_id: a.connection_id }));
    case 'driftpost_duplicate_meta_chain':
      return request('/api/automations/meta-ads/duplicate', json('POST', { level: 'chain', source_campaign_id: a.source_campaign_id, source_adset_id: a.source_adset_id, source_ad_id: a.source_ad_id, target_campaign_id: a.target_campaign_id, target_adset_id: a.target_adset_id, name: a.name, daily_budget: a.daily_budget, connection_id: a.connection_id }));
    case 'driftpost_market_optimization': {
      const profile = await request('/api/ai/brand-context?q=' + encodeURIComponent(a.brand_name || 'selected')).catch(() => null);
      return marketOptimization({ brandProfile: profile?.brand || {}, objective: a.objective, platform: a.platform, brief: a.brief });
    }
    case 'driftpost_batch_meta_operation': {
      if (a.operation !== 'duplicate') {
        throw new Error('Batch pause/resume by live Meta IDs is not supported. Read the linked local campaign details and review each supported live edit separately.');
      }
      const results = [];
      for (const targetId of a.target_ids) {
        try {
          if (a.operation === 'duplicate') {
            const level = a.target_type === 'campaign' ? 'campaign' : a.target_type === 'adset' ? 'adset' : 'ad';
            const r = await request('/api/automations/meta-ads/duplicate', json('POST', {
              level,
              source_id: targetId,
              name: a.name_suffix ? `${targetId} ${a.name_suffix}` : undefined,
              connection_id: a.connection_id,
            }));
            results.push({ target_id: targetId, ok: true, result: r });
          }
        } catch (error) {
          results.push({ target_id: targetId, ok: false, error: String(error.message).slice(0, 200) });
        }
      }
      const succeeded = results.filter((r) => r.ok).length;
      return { operation: a.operation, total: a.target_ids.length, succeeded, failed: results.length - succeeded, results };
    }
    default: throw new Error(`Unsupported Meta Ads tool: ${name}`);
  }
}
