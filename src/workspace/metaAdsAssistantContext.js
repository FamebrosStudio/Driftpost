// Only form intent crosses the assistant boundary, never connected assets or credentials.
const TEXT_FIELDS = ['selected_ad_account_id', 'selected_page_id', 'existing_campaign_id', 'existing_adset_id', 'whatsapp_number', 'ad_note', 'pending_campaign_id'];
const ENUMS = {
  mode: ['new', 'existing_campaign', 'existing_adset', 'new_adset'],
  objective: ['OUTCOME_ENGAGEMENT', 'OUTCOME_AWARENESS', 'OUTCOME_LEADS'],
  conversation_platform: ['whatsapp', 'instagram', 'lead_form', 'none'],
};
const text = (value, limit = 4000) => typeof value === 'string' ? value.slice(0, limit) : '';
const numeric = (value) => (
  typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')
) && Number.isFinite(Number(value)) ? Number(value) : NaN;
export function utcTime(value) {
  if (!value || typeof value !== 'string') return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}
export function localTime(value) {
  const iso = utcTime(value);
  if (!iso) return '';
  const date = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
export function sanitizeMetaAdsDraft(input = {}) {
  const result = {};
  if (!input || typeof input !== 'object') return result;
  for (const key of TEXT_FIELDS) if (typeof input[key] === 'string') result[key] = text(input[key]);
  for (const [key, values] of Object.entries(ENUMS)) if (values.includes(input[key])) result[key] = input[key];
  if (typeof input.existing_media_url === 'string') {
    const value = input.existing_media_url.trim();
    if (!value || /^https?:\/\//i.test(value)) result.existing_media_url = text(value);
  }
  for (const key of ['start_time', 'end_time']) {
    if (typeof input[key] === 'string' && utcTime(input[key])) result[key] = utcTime(input[key]);
  }
  const budget = numeric(input.budget_amount);
  if (budget > 0 && budget <= 1000000) result.budget_amount = budget;
  if (Array.isArray(input.locations)) result.locations = input.locations.slice(0, 20).filter((item) =>
    item && Math.abs(numeric(item.lat)) <= 90 && Math.abs(numeric(item.lng)) <= 180
    && numeric(item.radius_km) >= 1 && numeric(item.radius_km) <= 80
  ).map((item, index) => ({
    id: text(item.id, 100) || `assistant-location-${index}`,
    label: text(item.label, 180), lat: Number(item.lat), lng: Number(item.lng),
    radius_km: Number(item.radius_km), country_code: text(item.country_code, 2),
  }));
  const review = input.review;
  if (review && typeof review === 'object') {
    result.review = {};
    for (const key of ['primary_text', 'headline', 'welcome_message', 'lead_question']) if (typeof review[key] === 'string') result.review[key] = text(review[key]);
    for (const key of ['age_min', 'age_max']) {
      const age = numeric(review[key]);
      if (Number.isInteger(age) && age >= 18 && age <= 65) result.review[key] = age;
    }
    if (['all', 'male', 'female'].includes(review.genders)) result.review.genders = review.genders;
    if (['ACTIVE', 'PAUSED'].includes(review.launch_status)) result.review.launch_status = review.launch_status;
    if (Array.isArray(review.placements)) result.review.placements = review.placements.filter((v) => ['instagram', 'facebook', 'reels'].includes(v));
    if (Array.isArray(review.interests)) result.review.interests = review.interests.slice(0, 10).filter((v) => v && typeof v.id === 'string' && typeof v.name === 'string').map((v) => ({ id: text(v.id, 100), name: text(v.name, 180) }));
  }
  return result;
}
export function buildMetaAdsPageContext(input = {}) {
  const meta = sanitizeMetaAdsDraft(input);
  const file = input.uploaded_media;
  meta.uploaded_media = file && typeof file.name === 'string' ? { name: text(file.name, 255), type: text(file.type, 100), size: Math.max(0, numeric(file.size) || 0) } : null;
  meta.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  meta.utc_offset_minutes = -new Date().getTimezoneOffset();
  return { meta_ads: meta };
}
export const metaAdsStorageKey = (userId, part = 'setup') => userId ? `driftpost-meta-assistant:v1:${userId}:${part}` : null;

export function automationPlatformFromSearch(search) {
  const params = new URLSearchParams(search);
  if (params.get('connected') === 'meta-ads' || params.has('meta_ads_error')) return 'meta-ads';
  const tab = params.get('tab');
  if (['instagram', 'facebook', 'google-business', 'meta-ads'].includes(tab)) return tab;
  return params.get('connected') === 'google-business' || params.has('google_business_error') ? 'google-business' : 'instagram';
}

export function campaignReview(campaign = {}) {
  return {
    primary_text: campaign.primary_text || '', headline: campaign.headline || '',
    welcome_message: campaign.prefilled_message || '', lead_question: campaign.targeting?.lead_form_question || '',
    age_min: Number(campaign.targeting?.age_min) || 21, age_max: Number(campaign.targeting?.age_max) || 55,
    genders: campaign.targeting?.genders || 'all', interests: campaign.targeting?.interests || [],
    placements: campaign.targeting?.placements?.length ? campaign.targeting.placements : campaign.conversation_platform === 'instagram' ? ['instagram', 'reels'] : ['instagram', 'facebook', 'reels'],
    launch_status: campaign.launch_status === 'PAUSED' ? 'PAUSED' : 'ACTIVE',
  };
}
export function preserveReviewEdits(current, previous, next) {
  return Object.fromEntries(Object.keys(next).map((key) => {
    const comparable = (value) => ['age_min', 'age_max'].includes(key) && Number.isFinite(numeric(value)) ? numeric(value) : value;
    const edited = Object.hasOwn(current, key) && JSON.stringify(comparable(current[key])) !== JSON.stringify(comparable(previous[key]));
    return [key, edited ? current[key] : next[key]];
  }));
}
