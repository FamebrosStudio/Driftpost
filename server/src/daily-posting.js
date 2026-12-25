import crypto from 'node:crypto';
import { canonicalBrandKey, resolveBrand } from './brand-memory/index.js';

export const DAILY_POSTING_TIMEZONE = 'Asia/Kolkata';

// Active agency brand roster used to seed the daily posting checklist alongside
// connected accounts and saved account groups.
export const ACTIVE_BRANDS = [
  'Hair Match Salon',
  'Vivid Resort',
  'Shree Mahalaxmi Jewellers (Kurla)',
  'Kanchanmala Jewellers (Chembur)',
  'Mahalaxmi Jewellers (Ghatla)',
  'Rajlaxmi Jewellers',
  'Jolly Tailor',
  'MAP Clothing',
  'Pardesi Sneakers',
  'Roopali Saree',
  'Charan Singh Sapra',
  'Smietz Beauty Hub',
  'Devi & Company',
  'Hazel Dryfruits',
  'Creamy Layer',
  'Laxya LEL Fitness',
  'GS Shetty School',
  'Uva Fashions Mumbai',
  'Pixi Grow',
  'Ideal Tailor',
  'Almas Bridal Gallery',
  'Perfume Vault',
  'Cotton Plus',
  'Chinese and Grill',
  'Rahul Battery',
  'SRK Modular',
  'Velvet Lounge Salon',
  'Cosmo',
  'Global Tiles',
  'Emaari Abayas',
  'Jitesh Singer',
  'UNS Creation',
  'Greentomato Clothing',
  'Butterfly Clothing',
  'Enhansico Interior',
  'Velora Realty',
  'Kraft 24',
  'Verlaine',
  'Yaanvi Jewels',
  'Delhi Grill Restaurant',
];

const istDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: DAILY_POSTING_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const istWeekdayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: DAILY_POSTING_TIMEZONE,
  weekday: 'short',
});

export function istDateString(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return istDateFormatter.format(Number.isNaN(d.getTime()) ? new Date() : d);
}

export function istDayOfWeek(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return istWeekdayFormatter.format(Number.isNaN(d.getTime()) ? new Date() : d);
}

export function normalizePostDate(raw, now = new Date()) {
  const value = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return istDateString(now);
}

export function nextIstMidnightIso(now = new Date()) {
  const todayIst = istDateString(now);
  const [year, month, day] = todayIst.split('-').map(Number);
  // 00:00:00 IST (+05:30) of the next calendar day in UTC
  const nextUtcMs = Date.UTC(year, month - 1, day + 1, 0, 0, 0) - (5.5 * 60 * 60 * 1000);
  return new Date(nextUtcMs).toISOString();
}

export function normalizeBrandKey(name) {
  const key = canonicalBrandKey(String(name || '').replace(/^@+/, ''));
  return key || String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function detectContentType(platform, media, mediaList = [], body = {}) {
  const list = Array.isArray(mediaList) && mediaList.length ? mediaList : (media ? [media] : []);
  if (list.length > 1) return 'carousel';
  const first = list[0];
  const mime = String(first?.mimetype || '').toLowerCase();
  const isVideo = mime.startsWith('video/');
  const isImage = mime.startsWith('image/');
  if (platform === 'instagram') {
    if (String(body?.ig_story_only || '') === '1') return 'story';
    if (isVideo) return 'reel';
    if (isImage) return 'photo';
    return 'static';
  }
  if (platform === 'youtube') return isVideo ? 'short' : 'video';
  if (platform === 'facebook') {
    if (isVideo) return 'reel';
    if (isImage) return 'photo';
    return 'static';
  }
  if (platform === 'x') {
    if (isVideo) return 'video';
    if (isImage) return 'photo';
    return 'static';
  }
  return isVideo ? 'video' : isImage ? 'photo' : 'static';
}

export function buildContentHash({ caption = '', mediaNames = [] } = {}) {
  const normCaption = String(caption || '')
    .toLowerCase()
    .replace(/#[\w\u0900-\u097F]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
  const normMedia = (Array.isArray(mediaNames) ? mediaNames : [])
    .map((n) => String(n || '').trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join(',');
  if (!normCaption && !normMedia) return '';
  return crypto.createHash('sha256').update(`${normCaption}|${normMedia}`).digest('hex').slice(0, 24);
}

export function resolveBrandForPublish({
  brandName = '',
  accountName = '',
  connectionId = '',
  accountGroups = [],
} = {}) {
  // 1. Check saved account groups by connectionId first (most explicit routing)
  if (connectionId && Array.isArray(accountGroups)) {
    const group = accountGroups.find((g) => Array.isArray(g.account_ids) && g.account_ids.includes(connectionId));
    if (group?.name) {
      const rag = resolveBrand(group.name, 400)?.brand;
      const resolvedName = rag?.name || group.name;
      return { brandKey: normalizeBrandKey(resolvedName), brandName: resolvedName, groupId: group.id };
    }
  }

  // 2. Check explicit brandName or accountName against RAG brand memory
  const candidates = [brandName, accountName].map((s) => String(s || '').trim()).filter(Boolean);
  for (const candidate of candidates) {
    const rag = resolveBrand(candidate, 400)?.brand;
    if (rag?.name) {
      return { brandKey: normalizeBrandKey(rag.name), brandName: rag.name, groupId: null };
    }
  }

  // 3. Check against ACTIVE_BRANDS
  for (const candidate of candidates) {
    const key = normalizeBrandKey(candidate);
    const active = ACTIVE_BRANDS.find((name) => normalizeBrandKey(name) === key);
    if (active) {
      return { brandKey: normalizeBrandKey(active), brandName: active, groupId: null };
    }
  }

  // 4. Fallback to cleaned label
  const fallback = candidates[0] || 'Unknown Brand';
  return { brandKey: normalizeBrandKey(fallback) || 'unknown', brandName: fallback, groupId: null };
}

export const DAILY_PLATFORMS = ['instagram', 'youtube', 'facebook', 'x'];
export const PLATFORM_LABELS = { instagram: 'Instagram', youtube: 'YouTube', facebook: 'Facebook', x: 'X' };
export function normalizeDailyPlatform(value) {
  const v = String(value || '').toLowerCase();
  return DAILY_PLATFORMS.includes(v) ? v : 'instagram';
}

export function normalizeDailyTarget(value, fallback = 1) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(10, Math.max(1, n));
}

export function instagramContentType(mediaType = '', mediaProductType = '') {
  const product = String(mediaProductType || '').toUpperCase();
  if (product === 'STORIES') return 'story';
  const type = String(mediaType || '').toUpperCase();
  if (type === 'VIDEO') return 'reel';
  if (type === 'CAROUSEL_ALBUM') return 'carousel';
  if (type === 'IMAGE') return 'photo';
  return 'static';
}

// Only successful posts for the given platform count. Stories, other
// platforms, failed/unpublished entries and duplicates (same external_id)
// never count. Manual ticks are platform entries.
export function countPlatformPosts(entries = [], platform = 'instagram') {
  const target = normalizeDailyPlatform(platform);
  const seen = new Set();
  let count = 0;
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (String(entry?.platform || '').toLowerCase() !== target) continue;
    if (String(entry?.content_type || '').toLowerCase() === 'story') continue;
    const id = entry?.external_id || entry?.url || null;
    if (id) { if (seen.has(id)) continue; seen.add(id); }
    count += 1;
  }
  return count;
}
export const countInstagramPosts = (entries = []) => countPlatformPosts(entries, 'instagram');

export function platformStatus(count, target) {
  const t = normalizeDailyTarget(target);
  if (count >= t) return 'complete';
  return count > 0 ? 'in_progress' : 'pending';
}

export function checkDailyDuplicate({
  dailyRow,
  brandName = '',
  platform = '',
  contentType = '',
  caption = '',
  mediaNames = [],
  externalId = '',
  target = 1,
  targets = null,
} = {}) {
  const incomingHash = buildContentHash({ caption, mediaNames });
  const entries = Array.isArray(dailyRow?.entries) ? dailyRow.entries : [];
  const sameContent = Boolean(incomingHash && entries.some((e) => e?.content_hash && e.content_hash === incomingHash));
  const sameExternal = Boolean(externalId && entries.some((e) => e?.external_id && e.external_id === externalId));
  // A different post within the daily target is never a duplicate.
  if (!sameContent && !sameExternal) {
    return { is_duplicate: false, severity: 'none', warnings: [], posted_today: dailyRow || null, instagram_count: countPlatformPosts(entries, platform), platform_count: countPlatformPosts(entries, platform), counts: Object.fromEntries(DAILY_PLATFORMS.map((pf) => [pf, countPlatformPosts(entries, pf)])), target: normalizeDailyTarget(targets?.[normalizeDailyPlatform(platform)] ?? target) };
  }
  const label = dailyRow?.brand_name || brandName || 'This brand';
  return {
    is_duplicate: true,
    severity: 'same_content',
    warnings: [sameExternal ? `${label} already published this exact ${PLATFORM_LABELS[normalizeDailyPlatform(platform)]} post today.` : `${label} already published identical or very similar content today.`],
    posted_today: dailyRow || null,
    instagram_count: countPlatformPosts(entries, platform),
    platform_count: countPlatformPosts(entries, platform),
    counts: Object.fromEntries(DAILY_PLATFORMS.map((pf) => [pf, countPlatformPosts(entries, pf)])),
    target: normalizeDailyTarget(targets?.[normalizeDailyPlatform(platform)] ?? target),
  };
}

export function buildDailyBrandRoster({
  dailyRows = [],
  accountGroups = [],
  connections = [],
  includeActiveRoster = true,
  targets = [],
} = {}) {
  const targetByKey = new Map(); // `${brandKey}|${platform}` -> target
  for (const t of Array.isArray(targets) ? targets : []) {
    const key = normalizeBrandKey(t?.brand_key || t?.brand_name);
    if (key) targetByKey.set(`${key}|${normalizeDailyPlatform(t?.platform)}`, normalizeDailyTarget(t?.daily_target));
  }
  const targetFor = (brandKey, platform) => targetByKey.get(`${brandKey}|${normalizeDailyPlatform(platform)}`) || 1;
  const computePlatforms = (item) => {
    const entries = item.entries || [];
    item.counts = {}; item.targets = {}; item.platform_status = {}; item.remaining_by_platform = {};
    for (const pf of DAILY_PLATFORMS) {
      item.counts[pf] = countPlatformPosts(entries, pf);
      item.targets[pf] = targetFor(item.brand_key, pf);
      item.platform_status[pf] = platformStatus(item.counts[pf], item.targets[pf]);
      item.remaining_by_platform[pf] = Math.max(0, item.targets[pf] - item.counts[pf]);
    }
    item.instagram_count = item.counts.instagram;
    item.daily_target = item.targets.instagram;
    item.remaining = item.remaining_by_platform.instagram;
    // A brand only ever tracks the platforms it actually has connected.
    item.connected_platforms = DAILY_PLATFORMS.filter((pf) => (item.connected_platforms || []).includes(pf));
    item.has_platforms = item.connected_platforms.length > 0;
    item.status = !item.has_platforms ? 'pending'
      : item.connected_platforms.every((pf) => item.platform_status[pf] === 'complete') ? 'complete'
      : item.connected_platforms.some((pf) => item.counts[pf] > 0) ? 'in_progress' : 'pending';
    return item;
  };
  const byKey = new Map();

  const ensureBrand = (name, extra = {}) => {
    const cleanName = String(name || '').trim();
    if (!cleanName) return null;
    const key = normalizeBrandKey(cleanName);
    if (!key) return null;
    if (!byKey.has(key)) {
      byKey.set(key, {
        brand_key: key,
        brand_name: cleanName,
        status: 'pending',
        source: null,
        platforms: [],
        content_types: [],
        entries: [],
        connected_platforms: [],
        group_id: null,
        posted_at: null,
        counts: {}, targets: {}, platform_status: {}, remaining_by_platform: {},
        instagram_count: 0, daily_target: 1, remaining: 1, status: 'pending',
      });
    }
    const item = byKey.get(key);
    if (extra.group_id && !item.group_id) item.group_id = extra.group_id;
    if (Array.isArray(extra.connected_platforms)) {
      item.connected_platforms = DAILY_PLATFORMS.filter((pf) => [...item.connected_platforms, ...extra.connected_platforms].includes(pf));
    }
    return item;
  };

  if (includeActiveRoster) {
    // 1. Seed strictly with the 40 active agency brands so the checklist stays
    // focused and never dumps 150+ ungrouped raw @handles.
    for (const name of ACTIVE_BRANDS) {
      const rag = resolveBrand(name, 400)?.brand;
      ensureBrand(rag?.name || name);
    }

    // Attach connected platform metadata to matching active brands only.
    for (const group of accountGroups || []) {
      const rag = resolveBrand(group.name, 400)?.brand;
      const key = normalizeBrandKey(rag?.name || group.name);
      if (byKey.has(key)) {
        const item = byKey.get(key);
        if (group.id && !item.group_id) item.group_id = group.id;
        if (Array.isArray(group.platforms)) {
          item.connected_platforms = DAILY_PLATFORMS.filter((pf) => [...item.connected_platforms, ...(group.platforms || [])].includes(pf));
        }
      }
    }
    for (const conn of connections || []) {
      const resolved = resolveBrandForPublish({
        accountName: conn.account_name,
        connectionId: conn.id,
        accountGroups,
      });
      if (byKey.has(resolved.brandKey)) {
        const item = byKey.get(resolved.brandKey);
        if (resolved.groupId && !item.group_id) item.group_id = resolved.groupId;
        if (conn.platform) {
          item.connected_platforms = DAILY_PLATFORMS.filter((pf) => [...item.connected_platforms, conn.platform].includes(pf));
        }
      }
    }
  } else {
    // Non-agency users: build roster from their own saved groups & connections.
    for (const group of accountGroups || []) {
      const rag = resolveBrand(group.name, 400)?.brand;
      ensureBrand(rag?.name || group.name, {
        group_id: group.id,
        connected_platforms: group.platforms || [],
      });
    }
    for (const conn of connections || []) {
      const resolved = resolveBrandForPublish({
        accountName: conn.account_name,
        connectionId: conn.id,
        accountGroups,
      });
      ensureBrand(resolved.brandName, {
        group_id: resolved.groupId,
        connected_platforms: conn.platform ? [conn.platform] : [],
      });
    }
  }

  // 4. Overlay today's posted records
  for (const row of dailyRows || []) {
    const item = ensureBrand(row.brand_name) || {
      brand_key: row.brand_key,
      brand_name: row.brand_name,
      connected_platforms: [],
      group_id: null,
    };
    item.source = row.source || 'auto';
    item.platforms = Array.isArray(row.platforms) ? row.platforms : [];
    item.content_types = Array.isArray(row.content_types) ? row.content_types : [];
    item.entries = Array.isArray(row.entries) ? row.entries : [];
    item.posted_at = row.posted_at || row.updated_at || null;
    computePlatforms(item);
    byKey.set(item.brand_key, item);
  }

  for (const item of byKey.values()) computePlatforms(item);
  const rank = { pending: 0, in_progress: 1, complete: 2 };
  const brands = [...byKey.values()].sort((a, b) =>
    (b.has_platforms ? 1 : 0) - (a.has_platforms ? 1 : 0)
    || (rank[a.status] ?? 0) - (rank[b.status] ?? 0)
    || String(a.brand_name || '').localeCompare(String(b.brand_name || ''), undefined, { sensitivity: 'base' }));
  const complete = brands.filter((b) => b.status === 'complete').length;
  const inProgress = brands.filter((b) => b.status === 'in_progress').length;
  return {
    summary: {
      total: brands.length, complete, in_progress: inProgress,
      pending: brands.length - complete - inProgress,
      posted: complete, // backward-compat alias
      connected: brands.filter((b) => b.has_platforms).length,
      posts: brands.reduce((n, b) => n + Object.values(b.counts || {}).reduce((a, c) => a + c, 0), 0),
      targets: brands.reduce((n, b) => n + (b.connected_platforms || []).reduce((a, pf) => a + (b.targets?.[pf] || 0), 0), 0),
      by_platform: Object.fromEntries(DAILY_PLATFORMS.map((pf) => [pf, {
        posts: brands.reduce((n, b) => n + (b.counts?.[pf] || 0), 0),
        targets: brands.reduce((n, b) => n + ((b.connected_platforms || []).includes(pf) ? (b.targets?.[pf] || 0) : 0), 0),
        complete: brands.filter((b) => (b.connected_platforms || []).includes(pf) && b.platform_status?.[pf] === 'complete').length,
      }])),
    },
    brands,
  };
}

export async function recordDailyBrandPost(supabase, {
  userId,
  brandKey,
  brandName,
  platform = '',
  contentType = '',
  accountName = '',
  connectionId = '',
  url = null,
  caption = '',
  contentHash = '',
  source = 'auto',
  date = null,
  externalId = '',
} = {}) {
  const postDate = normalizePostDate(date);
  const key = normalizeBrandKey(brandKey || brandName);
  const name = String(brandName || brandKey || '').trim();
  if (!userId || !key || !name) return null;

  const { data: existing } = await supabase
    .from('daily_brand_posts')
    .select('id, platforms, content_types, entries, source')
    .eq('user_id', userId)
    .eq('post_date', postDate)
    .eq('brand_key', key)
    .maybeSingle();

  const nextPlatforms = [...new Set([...(existing?.platforms || []), ...(platform ? [platform] : [])])];
  const nextTypes = [...new Set([...(existing?.content_types || []), ...(contentType ? [contentType] : [])])];
  const priorEntries = (Array.isArray(existing?.entries) ? existing.entries : [])
    .filter((e) => !(externalId && e?.external_id && e.external_id === externalId));
  const nextEntries = [
    ...priorEntries,
    {
      platform: platform || null,
      content_type: contentType || null,
      account_name: accountName || null,
      connection_id: connectionId || null,
      url: url || null,
      external_id: externalId || null,
      caption_preview: String(caption || '').trim().slice(0, 140),
      content_hash: contentHash || null,
      source,
      published_at: new Date().toISOString(),
    },
  ].slice(-100);

  const nextSource = [existing?.source, source].includes('auto') ? 'auto' : [existing?.source, source].includes('direct') ? 'direct' : 'manual';
  const nowIso = new Date().toISOString();

  const { data, error } = await supabase
    .from('daily_brand_posts')
    .upsert({
      user_id: userId,
      post_date: postDate,
      brand_key: key,
      brand_name: name,
      source: nextSource,
      platforms: nextPlatforms,
      content_types: nextTypes,
      entries: nextEntries,
      posted_at: nowIso,
      updated_at: nowIso,
    }, { onConflict: 'user_id,post_date,brand_key' })
    .select('*')
    .single();

  if (error) throw error;
  return data;
}
