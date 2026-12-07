import { redactAssistantSecrets } from './meta-ads-assistant-context.js';
import { validateMetaAdBudget } from './meta-ad-account-selection.js';

// Shared, strict review-field contract. No credentials, identity, or Meta IDs can be edited.
export const META_AD_REVIEW_PROPERTIES = {
  primary_text: { type: 'string', minLength: 1, maxLength: 600 },
  headline: { type: 'string', minLength: 1, maxLength: 80 },
  prefilled_message: { type: 'string', maxLength: 300 },
  age_min: { type: 'integer', minimum: 18, maximum: 60 },
  age_max: { type: 'integer', minimum: 18, maximum: 65 },
  genders: { type: 'string', enum: ['all', 'male', 'female'] },
  interests: { type: 'array', maxItems: 10, items: {
    type: 'object', properties: { id: { type: 'string', minLength: 1, maxLength: 80 }, name: { type: 'string', minLength: 1, maxLength: 180 } },
    required: ['id', 'name'], additionalProperties: false,
  } },
  placements: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string', enum: ['facebook', 'instagram', 'reels'] } },
  lead_form_question: { type: 'string', maxLength: 140 },
  launch_status: { type: 'string', enum: ['PAUSED', 'ACTIVE'] },
};

// Local draft delivery fields only. Do not spread these into launch approval schemas.
export const META_AD_DRAFT_DELIVERY_PROPERTIES = {
  budget_amount: { type: 'number', minimum: 0.01, maximum: 1000000 },
  start_time: { type: 'string', minLength: 1, maxLength: 80 },
  end_time: { type: 'string', minLength: 1, maxLength: 80 },
};

export function validateMetaValue(value, schema, field) {
  if (schema.type === 'string') {
    if (typeof value !== 'string') throw new Error(`${field} must be a string.`);
    value = value.trim();
    if (value.length < (schema.minLength || 0) || value.length > (schema.maxLength ?? Infinity)) throw new Error(`${field} has an invalid length.`);
    if (schema.enum && !schema.enum.includes(value)) throw new Error(`${field} has an unsupported value.`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) throw new Error(`${field} has an invalid format.`);
  } else if (schema.type === 'number' || schema.type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value) || (schema.type === 'integer' && !Number.isInteger(value))
      || value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity)) throw new Error(`${field} must be a valid ${schema.type} within the supported range.`);
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length < (schema.minItems || 0) || value.length > (schema.maxItems ?? Infinity)) throw new Error(`${field} has an invalid number of items.`);
    value = value.map((item, i) => validateMetaValue(item, schema.items, `${field}[${i}]`));
  } else if (schema.type === 'object') {
    value = validateMetaObject(value, schema, field);
  }
  return value;
}

export function validateMetaObject(value, schema, field = 'arguments') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} must be an object.`);
  const output = {};
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(schema.properties, key)) throw new Error(`Unsupported ${field} field: ${key}.`);
    if (value[key] !== undefined) output[key] = validateMetaValue(value[key], schema.properties[key], key);
  }
  for (const key of schema.required || []) if (output[key] === undefined) throw new Error(`${key} is required.`);
  return output;
}

export function normalizeMetaAdReviewChanges(input, existing = null) {
  const sanitized = input && typeof input === 'object' && !Array.isArray(input) ? { ...input } : input;
  if (sanitized && Array.isArray(sanitized.interests)) {
    sanitized.interests = sanitized.interests
      .filter((item) => item && typeof item === 'object' && item.id && item.name)
      .map((item) => ({ id: String(item.id).trim(), name: String(item.name).trim() }));
  }
  const changes = validateMetaObject(sanitized, { properties: META_AD_REVIEW_PROPERTIES });
  const min = changes.age_min ?? existing?.targeting?.age_min;
  const max = changes.age_max ?? existing?.targeting?.age_max;
  if (min !== undefined && max !== undefined && min > max) throw new Error('Minimum age cannot exceed maximum age.');
  if (existing && existing.objective !== 'OUTCOME_AWARENESS' && changes.prefilled_message === '') throw new Error('Pre-filled message or lead form intro cannot be empty.');
  return changes;
}

const TARGETING_FIELDS = new Set(['age_min', 'age_max', 'genders', 'interests', 'placements', 'lead_form_question']);
function inheritedMetaAdset(row) {
  return Boolean(row?.targeting?.inherited_adset || row?.parent_campaign_row_id || row?.media_analysis?.use_existing_adset);
}
function normalizeDraftDate(value, field) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i.test(value)) {
    throw new Error(`${field} must be a valid ISO date/time with an explicit timezone.`);
  }
  const time = Date.parse(value);
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  if (!Number.isFinite(time) || month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) {
    throw new Error(`${field} must be a valid date/time.`);
  }
  return new Date(time).toISOString();
}

export function normalizeMetaAdDraftChanges(input, existing = null, { now = Date.now() } = {}) {
  const sanitized = input && typeof input === 'object' && !Array.isArray(input) ? { ...input } : input;
  if (sanitized && Array.isArray(sanitized.interests)) {
    sanitized.interests = sanitized.interests
      .filter((item) => item && typeof item === 'object' && item.id && item.name)
      .map((item) => ({ id: String(item.id).trim(), name: String(item.name).trim() }));
  }
  const changes = validateMetaObject(sanitized, { properties: { ...META_AD_REVIEW_PROPERTIES, ...META_AD_DRAFT_DELIVERY_PROPERTIES } });
  const review = {};
  for (const key of Object.keys(META_AD_REVIEW_PROPERTIES)) if (changes[key] !== undefined) review[key] = changes[key];
  Object.assign(changes, normalizeMetaAdReviewChanges(review, existing));
  const deliveryChanged = Object.keys(META_AD_DRAFT_DELIVERY_PROPERTIES).some((key) => changes[key] !== undefined);
  if (existing && deliveryChanged && inheritedMetaAdset(existing)) {
    throw new Error('Budget and schedule are inherited from the existing AdSet. Use a separate confirmed live AdSet edit; this local draft cannot change those settings.');
  }
  if (changes.budget_amount !== undefined && existing?.media_analysis?.campaign_budget_managed) {
    throw new Error('This budget is managed by the existing parent campaign. Changing a local AdSet draft cannot change its campaign-level budget.');
  }
  for (const key of ['start_time', 'end_time']) {
    if (changes[key] !== undefined) changes[key] = normalizeDraftDate(changes[key], key);
  }
  if (existing && (changes.start_time !== undefined || changes.end_time !== undefined)) {
    const start = Date.parse(normalizeDraftDate(changes.start_time ?? existing.start_time, 'start_time'));
    const end = Date.parse(normalizeDraftDate(changes.end_time ?? existing.end_time, 'end_time'));
    if (end <= start + 60 * 60 * 1000) throw new Error('End time must be more than 1 hour after start time.');
    if (end <= now + 15 * 60 * 1000) throw new Error('End time must be more than 15 minutes in the future.');
  }
  return changes;
}

export function buildMetaAdDraftUpdate(input, existing, { account, now = Date.now() } = {}) {
  const changes = normalizeMetaAdDraftChanges(input, existing, { now });
  if (!Object.keys(changes).length) throw new Error('Provide at least one supported review change.');
  if (changes.budget_amount !== undefined) {
    if (!account || String(account.id || '').replace(/^act_/, '') !== String(existing.ad_account_id || '').replace(/^act_/, '')) {
      throw new Error('Verify the draft’s original Ad Account before changing its budget.');
    }
    changes.budget_amount = validateMetaAdBudget(changes.budget_amount, account);
  }
  const update = {};
  for (const [key, value] of Object.entries(changes)) {
    if (TARGETING_FIELDS.has(key)) {
      update.targeting ||= { ...(existing.targeting || {}) };
      update.targeting[key] = value;
    } else update[key] = value;
  }
  return update;
}

export function assertMetaAdDraftVersion(version, existing) {
  if (version !== undefined && (typeof version !== 'string' || version !== existing.updated_at)) {
    throw Object.assign(new Error('Ad changed since review. Reload its details before confirming.'), { status: 409 });
  }
}

export function validateExistingMetaMediaUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Use an official HTTPS Facebook or Instagram post/Reel link.'); }
  const host = url.hostname.toLowerCase();
  const official = ['facebook.com', 'instagram.com'].some((domain) => host === domain || host.endsWith(`.${domain}`));
  if (url.protocol !== 'https:' || !official || url.username || url.password || url.port) {
    throw new Error('Use an official HTTPS Facebook or Instagram post/Reel link.');
  }
  return url.href;
}

function safeMetaAdError(row) {
  if (typeof row.error_message !== 'string' || !row.error_message.trim()) return null;
  let message = redactAssistantSecrets(row.error_message);
  message = message
    .replace(/(["']?\b(?:access_token|refresh_token|encrypted_tokens?|client_secret|api_key|password|authorization|cookie)\b["']?\s*[:=]\s*)(?:\[redacted\]|"[^"]*"|'[^']*'|[^\s,;}\]]+)/gi, '$1[redacted]')
    .replace(/\b(?:EAA[A-Za-z0-9_-]{20,}|dpm_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g, '[redacted]');
  if (typeof row.media_storage_path === 'string' && row.media_storage_path) message = message.split(row.media_storage_path).join('[private media]');
  return message.trim().slice(0, 500);
}

export const META_AD_SAFE_FIELDS = 'id,connection_id,ad_account_id,ad_account_name,currency,page_id,page_name,instagram_actor_id,whatsapp_number,objective,conversation_platform,status,media_type,media_filename,media_analysis,ad_library_insights,location_query,location_resolved,budget_type,budget_amount,start_time,end_time,targeting,primary_text,headline,prefilled_message,ice_breakers,launch_status,meta_campaign_id,meta_adset_id,meta_ad_id,parent_campaign_row_id,created_at,updated_at,approved_at,published_at';

function projectScalars(source, keys) {
  const result = {};
  for (const key of keys) {
    const value = source?.[key];
    if (value === null || ['string', 'boolean'].includes(typeof value) || (typeof value === 'number' && Number.isFinite(value))) result[key] = value;
  }
  return result;
}
function safeLocations(source) {
  return (Array.isArray(source) ? source : []).slice(0, 20)
    .map((item) => projectScalars(item, ['label', 'lat', 'lng', 'radius_km', 'country_code']));
}
function safeGeoLocations(source = {}) {
  const result = {};
  if (Array.isArray(source.countries)) result.countries = source.countries.filter((item) => typeof item === 'string');
  if (Array.isArray(source.location_types)) result.location_types = source.location_types.filter((item) => typeof item === 'string');
  for (const key of ['cities', 'regions', 'custom_locations']) {
    if (Array.isArray(source[key])) result[key] = source[key].map((item) => projectScalars(item, ['key', 'latitude', 'longitude', 'radius', 'distance_unit']));
  }
  return result;
}

export function safeMetaAdDetail(row) {
  const campaign = {};
  Object.assign(campaign, projectScalars(row, META_AD_SAFE_FIELDS.split(',')));
  // Nested structures are projected too; never echo an arbitrary stored object.
  campaign.targeting = {};
  Object.assign(campaign.targeting, projectScalars(row.targeting, [...TARGETING_FIELDS, 'inherited_adset', 'rationale', 'optimization_goal', 'budget_level']));
  campaign.targeting.interests = (Array.isArray(row.targeting?.interests) ? row.targeting.interests : []).slice(0, 10).map((interest) => projectScalars(interest, ['id', 'name']));
  campaign.targeting.placements = (Array.isArray(row.targeting?.placements) ? row.targeting.placements : []).filter((value) => ['facebook', 'instagram', 'reels'].includes(value));
  campaign.targeting.locations = safeLocations(row.targeting?.locations);
  campaign.location_resolved = projectScalars(row.location_resolved, ['matched', 'display_name', 'country_code']);
  campaign.location_resolved.locations = safeLocations(row.location_resolved?.locations);
  campaign.location_resolved.geo_locations = safeGeoLocations(row.location_resolved?.geo_locations);
  campaign.ice_breakers = (Array.isArray(row.ice_breakers) ? row.ice_breakers : []).filter((value) => typeof value === 'string').slice(0, 3);
  campaign.media_analysis = projectScalars(row.media_analysis, ['use_existing_adset', 'existing_adset_name', 'create_adset_under_existing_campaign', 'campaign_budget_managed', 'parent_campaign_name', 'parent_campaign_status', 'product_or_service', 'niche', 'visual_hook', 'offer_details', 'recommended_age_min', 'recommended_age_max', 'recommended_genders', 'tone', 'language', 'transcript']);
  if (row.media_analysis?.existing_post?.partnership_ad) {
    campaign.media_analysis.existing_post = projectScalars(row.media_analysis.existing_post,
      ['partnership_ad', 'creator_username', 'creator_instagram_id', 'sponsor_page_id', 'sponsor_instagram_id', 'permalink', 'source_instagram_media_id']);
  }
  if (row.ad_library_insights) {
    campaign.ad_library_insights = projectScalars(row.ad_library_insights, ['status', 'country', 'note']);
    campaign.ad_library_insights.ads = (Array.isArray(row.ad_library_insights.ads) ? row.ad_library_insights.ads : []).slice(0, 8)
      .map((ad) => ({ ...projectScalars(ad, ['id', 'page_name', 'body', 'headline', 'query']), platforms: (Array.isArray(ad.platforms) ? ad.platforms : []).filter((value) => typeof value === 'string') }));
  }
  const inherited = inheritedMetaAdset(row);
  if (inherited) campaign.targeting.inherited_adset = true;
  const errorMessage = safeMetaAdError(row);
  if (errorMessage) campaign.error_message = errorMessage;
  return {
    ...campaign,
    draft_version: row.updated_at || null,
    inherited_adset: inherited,
    budget_authoritative: !inherited && !row.media_analysis?.campaign_budget_managed,
    warnings: [
      'Published campaign status/name changes affect the shared campaign; budget, end time and audience changes affect the shared AdSet and sibling ads.',
      ...(inherited ? ['Budget and schedule shown on this local draft may be placeholders or inherited snapshots, not authoritative live AdSet delivery settings. Audience changes on this draft do not override the existing AdSet.'] : []),
      'Performance insights are not supported by these tools.',
    ],
  };
}
