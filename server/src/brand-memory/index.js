// Brand memory: local-first, zero-LLM-token brand resolver + per-brand pack.
// Goal: NEVER send all 41 brands to the LLM. Resolve locally, inject ONE brand (~200 tokens).
// Brand memory: local-first store. ALL data lives here on disk.
// - brands.full.json  = every number, address, footer, fact, example (168KB on disk, never sent whole)
// - brands.compact.json = tiny resolver index (names/aliases only)
// - memory.json = learned overrides (owner corrections win over everything)
// Per request we resolve locally (0 tokens) and inject ONE brand's FULL record
// (~800 tokens). That is the storage place the prompt is built from.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const COMPACT_PATH = path.join(here, 'brands.compact.json');
const FULL_PATH = path.join(here, 'brands.full.json');
const PORTABLE_DATASET_PATH = path.join(here, 'source-data', 'Famebros_Brand_Caption_Dataset.json');
const MEMORY_PATH = path.join(here, 'memory.json');
const CUSTOM_PATH = path.join(here, 'brands.custom.json');
const MAX_AUTO = 200;

let cache = null;
function loadCustom() {
  try {
    const d = JSON.parse(fs.readFileSync(CUSTOM_PATH, 'utf8'));
    return Array.isArray(d.brands) ? d.brands : [];
  } catch {
    return [];
  }
}
function saveCustom(brands) {
  const raw = JSON.stringify({ version: 1, brands: brands.slice(0, MAX_AUTO) });
  if (raw.length >= 250000) throw new Error('Custom brand store limit reached.');
  fs.mkdirSync(path.dirname(CUSTOM_PATH), { recursive: true });
  fs.writeFileSync(CUSTOM_PATH, raw);
}
export function canonicalBrandKey(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\b(?:co|comp)\b/g, 'company')
    .replace(/\bpvt\b/g, 'private')
    .replace(/\bltd\b/g, 'limited')
    .replace(/\b(?:and|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isSameBrand(a, b) {
  if (!a || !b) return false;
  if (a.id && b.id && a.id === b.id) return true;
  const keysFor = (entry) => new Set(
    [entry.name, entry.id ? String(entry.id).replace(/_/g, ' ') : '', ...(entry.aliases || [])]
      .map(canonicalBrandKey)
      .filter((k) => k.length >= 3),
  );
  const aKeys = keysFor(a);
  for (const k of keysFor(b)) {
    if (aKeys.has(k)) return true;
  }
  return false;
}

function mergeBrandLists(baseBrands, customBrands) {
  const merged = (baseBrands || []).map((b) => ({ ...b, aliases: [...(b.aliases || [])] }));
  for (const c of customBrands || []) {
    if (!c || (!c.id && !c.name)) continue;
    const matchIdx = merged.findIndex((b) => b.id === c.id || isSameBrand(b, c));
    if (matchIdx >= 0) {
      const target = merged[matchIdx];
      // Only allow confirmed/fed edits to overwrite a built-in profile's core fields;
      // an unconfirmed auto-brand sighting (e.g. "Devi & co") just adds its alias.
      const isConfirmedEdit = Boolean(c.fed || c.ready === 'fed');
      const combinedAliases = [...new Set([
        target.name,
        c.name,
        ...(target.aliases || []),
        ...(c.aliases || []),
      ].filter((alias) => alias && String(alias).trim()))];
      merged[matchIdx] = isConfirmedEdit
        ? {
            ...target,
            ...c,
            id: target.id,
            name: c.name || target.name,
            aliases: combinedAliases,
            cat: c.cat || target.cat,
            loc: c.loc || target.loc,
            kw: Array.isArray(c.kw) ? c.kw : target.kw,
            footer: Array.isArray(c.footer) ? c.footer : target.footer,
          }
        : {
            ...target,
            aliases: combinedAliases,
          };
    } else {
      merged.push({ ...c, aliases: [...(c.aliases || [])] });
    }
  }
  return merged.map((brand) => {
    const edit = brand.captionOverrides || {};
    const mapped = { ...brand };
    for (const [field, key] of Object.entries({
      name: 'name', location: 'loc', tone: 'tone', ig: 'ig', footer: 'footer',
      kw: 'kw', sampleCaption: 'ex',
    })) {
      if (Object.hasOwn(edit, field)) mapped[key] = edit[field];
    }
    if (Object.keys(edit).length) mapped.overridden_fields = Object.keys(edit);
    return mapped;
  });
}

export function loadBrands() {
  if (!cache) {
    const base = JSON.parse(fs.readFileSync(COMPACT_PATH, 'utf8')).brands;
    cache = { brands: mergeBrandLists(base, loadCustom()), _customMtime: 0 };
  }
  // Custom/auto-onboarded brands merge in — matcher sees them like natives.
  // Reloaded per call would cost disk IO; refresh when custom file changes.
  try {
    const st = fs.statSync(CUSTOM_PATH);
    if (!cache._customMtime || cache._customMtime < st.mtimeMs) {
      const base = JSON.parse(fs.readFileSync(COMPACT_PATH, 'utf8')).brands;
      cache = { brands: mergeBrandLists(base, loadCustom()), _customMtime: st.mtimeMs };
    }
  } catch {}
  return cache.brands;
}

let fullCache = null;
let fullCacheMtime = 0;
let portableDatasetCache = null;
let portableDatasetMtime = 0;

// The source archive is committed with the server. Read the portable dataset
// once, then reload it after an owner updates the file without requiring a
// process restart. Callers receive only the exact selected brand record.
export function getPortableDatasetBrand(brandId) {
  try {
    const mtime = fs.statSync(PORTABLE_DATASET_PATH).mtimeMs;
    if (!portableDatasetCache || portableDatasetMtime < mtime) {
      portableDatasetCache = JSON.parse(fs.readFileSync(PORTABLE_DATASET_PATH, 'utf8'));
      portableDatasetMtime = mtime;
    }
    return portableDatasetCache.brands?.find((b) => b.brand_id === brandId) || null;
  } catch {
    return null;
  }
}

function loadFull() {
  // Owner edits to brands.full.json show up without a restart (mtime check).
  try {
    const m = fs.statSync(FULL_PATH).mtimeMs;
    if (!fullCache || fullCacheMtime < m) {
      fullCache = JSON.parse(fs.readFileSync(FULL_PATH, 'utf8'));
      fullCacheMtime = m;
    }
    return fullCache;
  } catch {
    if (fullCache) return fullCache;
    fullCache = JSON.parse(fs.readFileSync(FULL_PATH, 'utf8'));
    return fullCache;
  }
}

export function getFullBrand(brandId) {
  try {
    const compact = compactIdentity(brandId);
    const full = loadFull().brands.find((b) => b.brand_id === (compact?.id || brandId));
    if (!full) return null;
    const edit = captionOverrides(compact?.id || brandId);
    const out = mergeRecord({}, full);
    if (Object.keys(edit).length) out.overridden_fields = Object.keys(edit);
    for (const [field, key] of Object.entries({ name: 'name', location: 'location', footer: 'footer_lines', kw: 'keyword_bank' })) {
      if (Object.hasOwn(edit, field)) out[key] = edit[field];
    }
    if (Object.hasOwn(edit, 'tone')) out.caption_direction = { ...out.caption_direction, tone: edit.tone };
    if (Object.hasOwn(edit, 'phones')) out.contacts = { ...out.contacts, phone: edit.phones };
    if (Object.hasOwn(edit, 'address')) out.contacts = { ...out.contacts, address: edit.address };
    if (Object.hasOwn(edit, 'ig')) out.instagram = { ...out.instagram, handle: edit.ig };
    if (Object.hasOwn(edit, 'sampleCaption')) out.example = { ...out.example, body: edit.sampleCaption };
    return out;
  } catch {
    return null;
  }
}

export function getBrandById(brandId) {
  const id = String(brandId || '').trim();
  if (!/^[a-z0-9_-]{1,80}$/i.test(id)) return null;
  const canonical = compactIdentity(id)?.id || id;
  return loadBrands().find((brand) => brand.id === canonical) || null;
}

// Full per-brand record: every phone, address, footer, fact, CTA, keyword,
// genre rule and example. This is what the AI reads before writing.
export function fullPack(brand, { groupWide = false } = {}) {
  // Deep per-brand file (Specific-brands format) wins when present —
  // it carries master instruction, playbook, hooks, CTA/hashtag banks.
  const deep = brand?.id ? getDeepForCompact(brand) || getDeepBrand(brand.id) : null;
  if (deep) return deepPack(deep, brand, { groupWide });
  const full = brand?.id ? getFullBrand(brand.id) : null;
  if (!full) return brandPack(brand);
  const mem = ownerMemory(brand.id);
  const cd = full.caption_direction || {};
  const approvedFacts = (full.approved_facts || []).map((fact) => {
    if (typeof fact === 'string') return fact;
    if (!fact || typeof fact !== 'object') return '';
    return [fact.text, fact.status && fact.status !== 'confirmed' ? `(${fact.status})` : '']
      .filter(Boolean).join(' ');
  }).filter(Boolean);
  const sources = (Array.isArray(full.sources) ? full.sources : [])
    .map((source) => typeof source === 'string' ? source : source?.title || source?.name || '')
    .filter(Boolean);
  const lines = [
    `BRAND: ${full.name} (${full.category || 'local brand'}${full.location ? `, ${full.location}` : ''})`,
    full.content_genres?.length ? `Genres: ${full.content_genres.join(', ')}` : null,
    cd.tone ? `Tone: ${cd.tone}` : null,
    cd.language ? `Language: ${cd.language}` : null,
    cd.focus?.length ? `Focus: ${cd.focus.join('; ')}` : null,
    cd.avoid?.length ? `Never: ${cd.avoid.join('; ')}` : null,
    approvedFacts.length ? `APPROVED FACTS (use only when the post makes them relevant): ${approvedFacts.join('; ')}` : null,
    (cd.cta_options || brand.cta || []).length ? `CTA pick one (reword, don't copy): ${(cd.cta_options || brand.cta).join(' / ')}` : null,
    full.mandatory_copy?.length ? `Must include word-for-word: ${full.mandatory_copy.join('; ')}` : null,
    full.contacts?.phone?.length ? `Phone: ${full.contacts.phone.join(' / ')}` : null,
    full.contacts?.address ? `Address (always use full address verbatim, never shorten): ${full.contacts.address}` : null,
    full.contacts?.website ? `Website: ${full.contacts.website}` : null,
    full.contacts?.email ? `Email: ${full.contacts.email}` : null,
    full.footer_lines?.length ? `Footer (append exactly):\n${full.footer_lines.join('\n')}` : null,
    full.keyword_bank?.length ? `SEO keywords: ${full.keyword_bank.join(', ')}` : null,
    full.example?.body ? `Style example (match this energy, never copy facts):\n${String(full.example.body).slice(0, 500)}` : (brand.ex ? `Style example: ${brand.ex}` : null),
    full.latest_user_caption_update
      ? `LATEST USER-SUPPLIED CAPTION DATA (${full.latest_user_caption_update.received_on}; not independently verified):\n${cap(fmt(full.latest_user_caption_update), 2600)}\nOffers, inventory, product-specific statements, ratings and testimonials are post-specific; do not turn them into standing promises.` : null,
    full.instagram?.handle ? `IG handle: ${full.instagram.handle}` : null,
    full.instagram?.status ? `IG handle status: ${full.instagram.status} (never present an unverified handle as official)` : null,
    full.readiness === 'needs_brand_identity' ? 'Identity incomplete: if the brief lacks product/subject, ask ONE short question instead of inventing.' : null,
    sources.length ? `SOURCE PROVENANCE (internal context; do not repeat): ${sources.join('; ')}` : null,
    !isBlank(full.missing_details) ? `STILL UNKNOWN (never invent): ${cap(fmt(full.missing_details), 700)}` : null,
    !isBlank(full.always_exclude_from_captions) ? `ALWAYS EXCLUDE:\n${cap(fmt(full.always_exclude_from_captions, true), 600)}` : null,
    typeof full.footer_policy === 'string' ? `Footer policy: ${full.footer_policy}` : null,
    typeof full.sources?.source_rule === 'string' ? `SOURCING: ${full.sources.source_rule}` : null,
    mem?.notes ? `Owner correction (wins over all above): ${String(mem.notes).slice(0, 300)}` : null,
    mem?.recent?.length ? `Approved voice — same energy, new words, never copy exactly: ${mem.recent.slice(-3).join(' | ').slice(0, 200)}` : null,
  ].filter(Boolean);
  // Old-schema brands get the same shared floor as researched ones. Their
  // caption_direction is only a tone/language line, far thinner than the new
  // schema's writing_direction, so it does not count as covering the craft
  // and voice sections.
  return `${lines.join('\n')}\n\n${houseStyleFor(null)}`;
}

 const DEEP_DIR = path.join(here, 'brands');
let deepCache = null;
let deepCacheFiles = {};
function loadDeepAll() {
  // Per-file mtimes: edited, added AND deleted deep files are all picked up
  // without a restart (a directory mtime alone misses in-place edits).
  let files = [];
  try {
    files = fs.readdirSync(DEEP_DIR).filter((f) => f.endsWith('.json'));
  } catch {
    return deepCache || {};
  }
  let dirty = !deepCache || Object.keys(deepCacheFiles).length !== files.length;
  const seen = {};
  if (!dirty) {
    for (const f of files) {
      let m = 0;
      try {
        m = fs.statSync(path.join(DEEP_DIR, f)).mtimeMs;
      } catch {}
      seen[f] = m;
      if (deepCacheFiles[f] !== m) { dirty = true; break; }
    }
  }
  if (!dirty) return deepCache;
  deepCache = {};
  deepCacheFiles = {};
  // Sort so built-in <id>.json files load first and auto-<id>.json user edits
  // merge on top instead of being overwritten alphabetically.
  const orderedFiles = [...files].sort((a, b) => {
    const aAuto = a.startsWith('auto-') ? 1 : 0;
    const bAuto = b.startsWith('auto-') ? 1 : 0;
    return aAuto - bAuto || a.localeCompare(b);
  });
  for (const f of orderedFiles) {
    try {
      deepCacheFiles[f] = fs.statSync(path.join(DEEP_DIR, f)).mtimeMs;
      const d = JSON.parse(fs.readFileSync(path.join(DEEP_DIR, f), 'utf8'));
      // Old editor projections are edits, not independent researched brands.
      // Applying them below as editable overrides also protects full-only
      // records (MAP/Luxxe) from acquiring a shallow "deep" shadow.
      if (f.startsWith('auto-') && isLegacyCaptionProjection(d)
        && JSON.parse(fs.readFileSync(COMPACT_PATH, 'utf8')).brands.some((b) => b.id === d.brand_id)) continue;
      let id = d.brand_id || f.replace(/^auto-/, '').replace(/\.json$/, '');
      if (f.startsWith('auto-')) {
        const compact = JSON.parse(fs.readFileSync(COMPACT_PATH, 'utf8')).brands.find((b) => b.id === id);
        const researched = compact ? rawDeepForCompact(compact, deepCache) : null;
        if (researched) id = researched.brand_id;
      }
      const prev = deepCache[id];
      const cleanAutoSample = d.sample_caption === '[object Object]' ? undefined : d.sample_caption;
      const prevFooterLines = prev ? deepFooter(prev) : [];
      const autoLines = d.fixed_footer?.lines || [];
      const isAccidentalTwoLineStub = !d.fixed_footer?.user_edited
        && prevFooterLines.length > 2
        && autoLines.length === 2
        && /^📍\s+\S+/.test(String(autoLines[0] || '').trim())
        && String(autoLines[0] || '').trim().length < 28
        && /managed by/i.test(String(autoLines[1] || ''));
      const shouldApplyAutoFooter = Boolean(
        d.fixed_footer?.explicit
        || d.fixed_footer?.user_edited
        || (autoLines.length > 1 && !isAccidentalTwoLineStub)
        || !prevFooterLines.length,
      );
      const mergedDeep = prev && f.startsWith('auto-')
        ? {
            ...mergeRecord(prev, d),
            brand_id: id,
            brand_name: d.brand_name || prev.brand_name,
            aliases: [...new Set([...(prev.aliases || []), ...(d.aliases || []), prev.brand_name, d.brand_name].filter(Boolean))],
            business: { ...(prev.business || {}), ...(d.business || {}) },
            contact: { ...(prev.contact || {}), ...(d.contact || {}) },
            social_media: { ...(prev.social_media || {}), ...(d.social_media || {}) },
            fixed_footer: shouldApplyAutoFooter ? { ...(prev.fixed_footer || {}), ...d.fixed_footer } : prev.fixed_footer,
            seo_keyword_bank: Array.isArray(d.seo_keyword_bank) && d.seo_keyword_bank.length ? d.seo_keyword_bank : prev.seo_keyword_bank,
            suggested_hashtag_bank: d.suggested_hashtag_bank || prev.suggested_hashtag_bank,
            sample_caption: cleanAutoSample ?? prev.sample_caption,
          }
        : {
            ...d,
            ...(cleanAutoSample === undefined && d.sample_caption === '[object Object]' ? { sample_caption: null } : {}),
          };
      deepCache[id] = mergedDeep;
      if (mergedDeep.brand_name) deepCache[`name:${slugify(mergedDeep.brand_name)}`] = mergedDeep;
      for (const alias of mergedDeep.aliases || []) {
        const key = `name:${slugify(alias)}`;
        if (!deepCache[key]) deepCache[key] = mergedDeep;
      }
    } catch {}
  }
  return deepCache;
}

// Objects merge recursively; arrays and explicit empty values replace. Never
// merge JSON prototype keys from a cloud payload into an ordinary object.
function mergeRecord(base, patch) {
  const out = { ...base };
  for (const [key, value] of Object.entries(patch || {})) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) continue;
    out[key] = value && typeof value === 'object' && !Array.isArray(value)
      ? mergeRecord(out[key] && typeof out[key] === 'object' && !Array.isArray(out[key]) ? out[key] : {}, value)
      : Array.isArray(value) ? [...value] : value;
  }
  return out;
}

function compactIdentity(id) {
  const base = JSON.parse(fs.readFileSync(COMPACT_PATH, 'utf8')).brands;
  const direct = base.find((b) => b.id === id || [b.name, ...(b.aliases || [])].some((name) => canonicalBrandKey(name) === canonicalBrandKey(id)));
  if (direct) return direct;
  const raw = loadDeepAll();
  const deep = raw[id] || raw[`name:${slugify(id)}`];
  return deep ? base.find((b) => rawDeepForCompact(b, raw)?.brand_id === deep.brand_id) || null : null;
}

function captionOverrides(id) {
  const entry = loadCustom().find((entry) => entry.id === id);
  let legacy = {};
  if (isFedEntry(entry) && safeBrandId(id)) {
    try {
      const deep = JSON.parse(fs.readFileSync(path.join(DEEP_DIR, `auto-${id}.json`), 'utf8'));
      if (deep.brand_id === id && isLegacyCaptionProjection(deep)) {
        if (Object.hasOwn(deep, 'brand_name')) legacy.name = deep.brand_name;
        if (Object.hasOwn(deep.business || {}, 'location_area')) legacy.location = deep.business.location_area;
        if (Object.hasOwn(deep.contact || {}, 'full_address')) legacy.address = deep.contact.full_address || '';
        if (deep.contact) legacy.phones = extractEditablePhones(deep, null);
        if (deep.social_media) legacy.ig = deep.social_media.instagram_handle || '';
        if (deep.writing_direction?.tone) legacy.tone = Array.isArray(deep.writing_direction.tone) ? deep.writing_direction.tone.join(', ') : deep.writing_direction.tone;
        if (Array.isArray(deep.fixed_footer?.lines)) legacy.footer = deep.fixed_footer.lines;
        if (Array.isArray(deep.seo_keyword_bank)) legacy.kw = deep.seo_keyword_bank;
        if (deep.suggested_hashtag_bank) legacy.hashtags = extractEditableHashtags(deep, null);
        if (Object.hasOwn(deep, 'sample_caption')) legacy.sampleCaption = extractEditableSampleCaption(deep, null, null);
      }
    } catch {}
  }
  return { ...legacy, ...(entry?.captionOverrides || {}) };
}

function isLegacyCaptionProjection(deep) {
  return deep?.schema_version === '1.0' && deep.fixed_footer?.user_edited === true && !deep.master_brand_instruction;
}

function ownerMemory(id, alternateId) {
  const brands = loadMemory().brands || {};
  const compact = compactIdentity(id);
  return brands[compact?.id] || brands[alternateId] || brands[id];
}

function applyDeepOverrides(deep, id) {
  if (!deep) return null;
  const edit = captionOverrides(id);
  const out = mergeRecord({}, deep);
  if (Object.keys(edit).length) out.overridden_fields = Object.keys(edit);
  if (Object.hasOwn(edit, 'name')) out.brand_name = edit.name;
  if (Object.hasOwn(edit, 'location')) out.business = { ...out.business, location_area: edit.location };
  if (Object.hasOwn(edit, 'tone')) out.writing_direction = { ...out.writing_direction, tone: edit.tone.split(',').map((s) => s.trim()).filter(Boolean) };
  if (Object.hasOwn(edit, 'phones')) {
    out.contact = { ...out.contact };
    for (const key of ['phone_display', 'primary_phone_display', 'customer_care_display', 'phone', 'phones', 'booking_phone', 'whatsapp']) out.contact[key] = edit.phones;
  }
  if (Object.hasOwn(edit, 'address')) {
    out.contact = { ...out.contact };
    for (const key of ['full_address', 'full_address_preferred', 'address_full', 'address']) out.contact[key] = edit.address;
    // Readers must not fall back to historical business-location variants.
    out.caption_address_override = edit.address;
  }
  if (Object.hasOwn(edit, 'ig')) out.social_media = { ...out.social_media, instagram_handle: edit.ig };
  if (Object.hasOwn(edit, 'footer')) out.caption_footer_override = edit.footer;
  if (Object.hasOwn(edit, 'kw')) out.seo_keyword_bank = edit.kw;
  if (Object.hasOwn(edit, 'hashtags')) {
    // Retain the researched rule/conditional/campaign metadata, but replace
    // only the default selectable buckets.
    const bank = out.suggested_hashtag_bank;
    out.suggested_hashtag_bank = bank && !Array.isArray(bank)
      ? Object.fromEntries(Object.entries(bank).filter(([key, value]) => !Array.isArray(value) || key === 'campaign_only_when_active'))
      : {};
    out.suggested_hashtag_bank.brand = edit.hashtags;
  }
  if (Object.hasOwn(edit, 'sampleCaption')) {
    out.sample_caption = edit.sampleCaption;
    out.sample_captions = null;
  }
  return out;
}

export function getDeepBrand(brandId) {
  const compact = compactIdentity(brandId);
  const all = loadDeepAll();
  const deep = compact ? rawDeepForCompact(compact, all) : all[brandId] || all[`name:${slugify(brandId)}`];
  return applyDeepOverrides(deep, compact?.id || brandId);
}

// Resolve a deep file for a compact index brand (handles id mismatches).
export function getDeepForCompact(compactBrand) {
  if (!compactBrand) return null;
  const canonical = compactIdentity(compactBrand.id) || compactBrand;
  return applyDeepOverrides(rawDeepForCompact(canonical), canonical.id);
}

function rawDeepForCompact(compactBrand, all = loadDeepAll()) {
  if (!compactBrand) return null;
  if (all[compactBrand.id]) return all[compactBrand.id];
  const nameSlug = slugify(compactBrand.name);
  if (all[nameSlug] || all[`name:${nameSlug}`]) return all[nameSlug] || all[`name:${nameSlug}`];
  for (const b of JSON.parse(fs.readFileSync(COMPACT_PATH, 'utf8')).brands) {
    if (b.id === compactBrand.id) {
      for (const a of [b.name, ...(b.aliases || [])]) {
        const hit = all[slugify(a)] || all[`name:${slugify(a)}`];
        if (hit) return hit;
      }
    }
  }
  // Fallback matching, used when the compact id and the file id differ.
  // The only accepted shape is COVERAGE: every word of the queried name must
  // appear in the candidate, allowing a longer qualifier or a plural
  // ("SK Furniture" -> "SK Furniture Market", "Jolly Tailor" ->
  // "Jolly Honest Tailor", "Qash Makeover" -> "Qash Makeovers").
  //
  // Partial overlap is rejected on purpose. A shared category word is not
  // evidence of the same business: matching "Furniture" once let "Anand
  // Furniture" inherit SK Furniture's phone and footer, and "studio" once let
  // "Luxxe Nail Studio" inherit Qash Makeovers'. A wrong match publishes
  // another real business's contact details into a real caption, so when in
  // doubt it is safer to return null and write from the brief alone.
  const allDeep = Object.keys(all).filter((k) => !k.startsWith('name:'));
  const words = (names) => [...new Set(
    names.flatMap((s) => norm(s).split(' ')).filter((t) => t.length >= 3)
  )];

  const mine = words([compactBrand.name, ...(compactBrand.aliases || [])]);
  // One surviving word is almost always a category (Furniture, Salon,
  // Hospital) or an abbreviation dropped by the >=3-character filter. It
  // cannot uniquely identify a business, so never use it for fuzzy profile
  // selection.
  if (mine.length < 2) return null;
  let best = null;
  let bestScore = 0;
  for (const k of allDeep) {
    const d = all[k];
    const theirs = new Set(words([d.brand_name, ...(d.aliases || [])]));
    // A queried word is accounted for when the candidate has it, or has a
    // word that starts with it (makeover -> makeovers).
    const covered = mine.filter((t) => [...theirs].some((u) => u === t || (t.length >= 4 && u.startsWith(t))));
    if (covered.length !== mine.length) continue;
    const score = covered.reduce((s, t) => s + t.length, 0);
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

export function deepBrandIds() {
  return Object.keys(loadDeepAll());
}

// Footer/phone/address readers that tolerate every file variant seen so far:
// fixed_footer.lines | .full_lines | .<branch>_only_lines (never group_*),
// .compact_designation_line + social/agency (public figures),
// .*general*lines (multi-footer brands: brand-wide default),
// footer_policy.confirmed_footer_lines; contact.phone_display |
// .primary_phone_display | .customer_care_display.
export function deepFooter(deep, { groupWide = false } = {}) {
  if (Object.hasOwn(deep || {}, 'caption_footer_override')) return deep.caption_footer_override;
  const ff = deep?.fixed_footer;
  let lines = [];
  if (ff) {
    if (groupWide && ff.group_footer_lines?.length) lines = ff.group_footer_lines;
    else if (ff.lines?.length) lines = ff.lines;
    else if (ff.full_lines?.length) lines = ff.full_lines;
    else if (ff.standard_lines?.length) lines = ff.standard_lines;
    else {
      const only = Object.keys(ff).filter((k) => k.endsWith('_only_lines') && Array.isArray(ff[k]) && ff[k].length);
      if (only.length) lines = ff[only[0]];
      else if (ff.prefer_group_footer && ff.group_footer_lines?.length) lines = ff.group_footer_lines;
    }
    // Public-figure format: compact designation + social + agency (routine captions).
    if (!lines.length && typeof ff.compact_designation_line === 'string' && ff.compact_designation_line.trim()) {
      lines = [ff.compact_designation_line.trim(), ff.social_line, ff.agency_line].filter((l) => typeof l === 'string' && l.trim());
    }
    // Multi-footer brands: the *general* footer is the brand-wide default
    // (campaign/showroom footers apply only to those posts).
    if (!lines.length) {
      const general = Object.keys(ff).find((k) => /general/i.test(k) && k.endsWith('_lines') && Array.isArray(ff[k]) && ff[k].length);
      if (general) lines = ff[general];
    }
  }
  if (!lines.length && deep?.footer_policy?.confirmed_footer_lines?.length) lines = deep.footer_policy.confirmed_footer_lines;
  // Last resort: first *_lines array present (never usage/rules strings).
  if (!lines.length && ff) {
    const any = Object.keys(ff).find((k) => k.endsWith('_lines') && Array.isArray(ff[k]) && ff[k].length);
    if (any) lines = ff?.[any] || [];
  }
  // Draft/temporary footer text is not publishable just because it lives in a
  // field named `fixed_footer`. Keep only an explicit agency credit in that
  // case; the post-specific CTA belongs in the generated body.
  if (/\b(?:temporary|provisional|draft|placeholder)\b|replace .* after confirmation/i.test(String(ff?.status || ''))) {
    const agency = String(deep?.social_media?.agency_credit_default || '').trim().toLowerCase();
    return lines.filter((line) => {
      const value = String(line || '').trim().toLowerCase();
      return value && (value === agency || /managed\s+by\s*:?\s*@famebrosstudio\b/i.test(value));
    });
  }
  return lines;
}

export function deepPhone(deep) {
  const raw = deep?.contact?.phone_display
    || deep?.contact?.primary_phone_display
    || deep?.contact?.customer_care_display
    || deep?.contact?.phone
    || deep?.contact?.phones
    || deep?.contact?.booking_phone
    || deep?.contact?.whatsapp
    || '';
  if (Array.isArray(raw)) return raw.map((v) => String(v || '').trim()).filter(Boolean).join(' / ');
  return typeof raw === 'string' ? raw.trim() : '';
}

export function deepAddress(deep) {
  if (Object.hasOwn(deep || {}, 'caption_address_override')) return deep.caption_address_override;
  const address = deep?.contact?.full_address
    || deep?.contact?.full_address_preferred
    || deep?.contact?.address_full
    || deep?.contact?.address
    || deep?.business?.location?.full_address
    || deep?.business?.location?.address
    || deep?.business?.location?.exact_address
    || deep?.business?.location?.stores_from_user_caption
    || deep?.business?.address;
  return Array.isArray(address) ? address.filter(Boolean).join('\n') : (typeof address === 'string' ? address.trim() : '');
}

export function deepWebsite(deep) {
  const site = deep?.contact?.website || deep?.business?.website || '';
  return typeof site === 'string' ? site.trim() : '';
}
// --- shared house style ----------------------------------------------------
// The floor that applies to every brand, so output quality does not depend on
// how much research a brand happens to have. A brand's own master instruction
// and writing direction always win; this only fills the gaps, so a brand that
// already defines a section is not sent a duplicate of it.
//
// Deliberately narrow: platform mechanics, emoji counts and the IG/FB/X/YT
// shapes already live in ai.js (HOUSE_RULES, PLATFORM_SPECS). What was missing
// is the accuracy floor and the craft standard, which is what separates a thin
// record from no record at all.
const HOUSE_ACCURACY = `HOUSE ACCURACY FLOOR (applies even if a brand record says nothing):
- Write only from the current brief and this brand's confirmed record. Everything else is unknown.
- Never state or imply a price, discount, offer, stock level, delivery time, guarantee, award, ranking, review score or certification that is not confirmed above. Omit the claim instead of softening it.
- Never invent a phone number, address, landmark, timing or "limited period". If a contact detail is not in the record, leave it out.
- Do not claim a product benefit, material, technique, result or outcome that was not supplied or is not visible in the asset.
- One short factual claim per sentence beats three stacked adjectives.`;

const HOUSE_CRAFT = `HOUSE CRAFT STANDARD:
- Be concrete before being clever. Name the visible thing, the real detail, the actual benefit.
- Open on the viewer's situation or the product's strongest single point, never on a greeting or a question the caption then ignores.
- Vary sentence length. Short line for the hook, then plain full sentences.
- No em dashes. No stacked hype ("best", "No.1", "premium", "luxury") unless the record confirms it.
- No fake urgency, no fake personal experience, no invented customer quotes.
- One clear next step, phrased as an action the reader can actually take.`;

const HOUSE_STRUCTURE = `HOUSE STRUCTURE (when the record gives no format of its own):
- 2 to 4 sentence body: hook line, then supporting detail, then one concrete call to action.
- Blank line before the footer, then the footer exactly as given, then up to 3 relevant hashtags (brand + current-topic tags only), then one [square bracket] of 5 to 8 topic-supported comma-separated search phrases when available.`;

const HOUSE_VOICE = `HOUSE VOICE (when the record gives no voice of its own):
- Warm and human, like a good store owner recommending something, not a press release.
- Confident and specific. Never flat, never robotic, never overhyped.`;

const HOUSE_MISSING = `WHEN KEY FACTS ARE MISSING: write the strongest honest caption from what is supplied, drop any claim that would need the missing fact, and never fill the gap with a plausible guess. Do not stall the whole caption to ask.`;

// Only the parts this brand has not already defined for itself.
function houseStyleFor(deep) {
  const out = [HOUSE_ACCURACY];
  if (!deep || typeof deep !== 'object') {
    out.push(HOUSE_CRAFT, HOUSE_STRUCTURE, HOUSE_VOICE, HOUSE_MISSING);
    return `${out.join('\n\n')}\n\n(A brand's own record overrides every line above.)`;
  }
  if (isBlank(deep.writing_direction)) out.push(HOUSE_CRAFT, HOUSE_VOICE);
  if (isBlank(deep.caption_format)) out.push(HOUSE_STRUCTURE);
  out.push(HOUSE_MISSING);
  return `${out.join('\n\n')}\n\n(A brand's own master instruction overrides every line above.)`;
}
// The per-brand files are researched by hand and keep growing (31 of 32 now
// carry caption_format, visual_and_asset_guidance, per_post_input and sources).
// Hand-listing every field meant most of that research never reached the model,
// so this renders the record generically: anything present is included, in
// priority order, inside a fixed character budget. New research now needs no
// code change to become visible.

const isBlank = (v) => v === null || v === undefined || v === ''
  || (Array.isArray(v) && !v.some((x) => !isBlank(x)))
  || (typeof v === 'object' && !Array.isArray(v) && !Object.values(v).some((x) => !isBlank(x)));

// Human label for a snake_case key: `words_to_use_only_when_confirmed` reads
// as prose instead of leaking a schema name into the prompt.
const human = (k) => k.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

// Agency-side operations and account/payment details do not belong in the
// caption model's context. They add noise and could accidentally be copied
// into public-facing copy, so omit them by field name at every nesting level.
const PRIVATE_PROMPT_FIELD = /(?:^|_)(?:billing|fee|invoice|accounting|accounts_note|amount_due|balance|budget|internal|private|payment|monthly_service_scope|service_scope|deliverables?|ad_management|shoot_plan|production_plan|staff_logistics|onboarding)(?:_|$)/i;

// Bound one rendered block. Several records restate the master instruction
// inside business/established_content_knowledge, so an unbounded render wastes
// the budget on duplicates. Cut on a line or sentence edge so the model never
// receives half a rule.
const cap = (text, n) => {
  const t = String(text || '').trim();
  if (t.length <= n) return t || null;
  const slice = t.slice(0, n);
  const edge = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf('. '), slice.lastIndexOf('; '));
  return `${(edge > n * 0.5 ? slice.slice(0, edge) : slice).trim()} …`;
};

// Any JSON value -> prompt text, or null when it carries no signal (the deep
// files are mostly null placeholders, and nulls must never reach the model).
function fmt(v, top = false) {
  if (isBlank(v)) return null;
  if (Array.isArray(v)) {
    const parts = v.map((x) => fmt(x)).filter(Boolean);
    if (!parts.length) return null;
    return parts.some((p) => p.length > 70) ? parts.map((p) => `- ${p}`).join('\n') : parts.join('; ');
  }
  if (typeof v === 'object') {
    const parts = [];
    for (const [k, val] of Object.entries(v)) {
      if (PRIVATE_PROMPT_FIELD.test(k)) continue;
      const f = fmt(val);
      if (!f) continue;
      parts.push(top ? `${human(k)}: ${f}` : `${human(k)}: ${f}`);
    }
    return parts.length ? parts.join('\n') : null;
  }
  return String(v).trim() || null;
}

// Keys rendered with dedicated handling below; skipped by the generic sweep.
const HANDLED = new Set([
  'master_brand_instruction', 'accuracy_rules', 'contact', 'social_media', 'business',
  'cta_bank', 'suggested_hashtag_bank', 'seo_keyword_bank', 'suggested_hooks', 'sources',
  'fixed_footer', 'sample_caption', 'sample_captions', 'per_post_input', 'missing_information',
  'visual_and_asset_guidance', 'knowledge_scope', 'schema_version', 'brand_id', 'brand_name', 'brand_number',
  'latest_user_dataset_update',
  'caption_footer_override', 'caption_address_override',
  'overridden_fields',
]);

  // per_post_input is a field template: nearly every key is a null placeholder,
  // and a few are request metadata rather than instructions.
  const PPI_SKIP = new Set([
    'brand_id', 'mode', 'platform', 'post_format', 'language_override', 'goal',
    'hashtag_count', 'content_genre', 'agency_credit_required', 'input_handling_rule',
  ]);
  // `*_inputs` lists are intake checklists for other formats (EMI copy, course
  // ads, wholesale sheets). Useful to a human, dead weight in a caption prompt.
  const isIntake = (k) => /_inputs\$|_inputs$/.test(k) || k.endsWith('_inputs');

// Visual guidance is mostly art direction, which a caption model cannot act on.
// Only the rules that stop it describing things the photo does not show are kept.
const VISUAL_KEEP = /rule|integrity|fidelity|accessib|restriction|prohibit|forbidden|^focus$|overall_direction|^style$|layout|palette|colours?$/i;

// Pack the selected Specific-brands profile in priority order. The team flow
// passes the exact selected brand ID, so its research is available to captions
// instead of trying to infer a client from a social account's page name.
// Precedence: owner correction > master instruction > safety > identity >
// writing > content > facts > CTAs > inputs > examples.
export function deepPack(deep, brand, { groupWide = false } = {}) {
  const mem = ownerMemory(deep.brand_id, brand?.id);
  // CTA bank keys vary per file (booking/enquiry/visit/call/shop/...):
  // collect every array, skip the selection_rule note.
  const cta = deep.cta_bank
    ? Object.entries(deep.cta_bank)
        .filter(([k, v]) => k !== 'selection_rule' && Array.isArray(v))
        .flatMap(([, v]) => v)
        .filter((s) => typeof s === 'string' && s.trim())
        .filter((v, i, a) => a.indexOf(v) === i)
        .slice(0, 6)
    : [];
  // Hashtag buckets vary too (brand/category/occasion/location/personal/...):
  // collect every array except meta keys; campaign-only tags stay out of the
  // default bank and are surfaced as a conditional note instead.
  const SKIP_TAG_KEYS = new Set(['rule', 'conditional', 'campaign_only_when_active']);
  const tags = Array.isArray(deep.suggested_hashtag_bank)
    ? deep.suggested_hashtag_bank.filter((s) => typeof s === 'string' && s.trim()).slice(0, 8)
    : deep.suggested_hashtag_bank && typeof deep.suggested_hashtag_bank === 'object'
      ? Object.entries(deep.suggested_hashtag_bank)
          .filter(([k, v]) => !SKIP_TAG_KEYS.has(k) && Array.isArray(v))
          .flatMap(([, v]) => v)
          .filter((s) => typeof s === 'string' && s.trim())
          .filter((v, i, a) => a.indexOf(v) === i)
          .slice(0, 8)
      : [];
  const campaignTags = Array.isArray(deep.suggested_hashtag_bank?.campaign_only_when_active)
    ? deep.suggested_hashtag_bank.campaign_only_when_active.filter((s) => typeof s === 'string' && s.trim())
    : [];

  // Anything the research added that the named sections below do not cover:
  // per-category frameworks, compliance rules, campaign knowledge, facilities.
  const extras = [];
  for (const [k, v] of Object.entries(deep)) {
    if (HANDLED.has(k) || PRIVATE_PROMPT_FIELD.test(k)) continue;
    const f = fmt(v, true);
    if (f) extras.push(`${human(k)}:\n${f}`);
  }
  // Social URLs are long and a caption model never needs them; handles,
  // page names and their verification status are what change the wording.
  const social = Object.entries(deep.social_media || {})
    .filter(([k, v]) => !/url|href|link/i.test(k) && !isBlank(v))
    .map(([k, v]) => `${human(k)}: ${fmt(v)}`)
    .join('\n');
  // Confirmed facts the record already stores (jewellery purity, amenities...).
  const ppiRows = Object.entries(deep.per_post_input || {})
    .filter(([k, v]) => !PPI_SKIP.has(k) && !PRIVATE_PROMPT_FIELD.test(k) && !isBlank(v))
    .map(([k, v]) => [k, `${human(k)}: ${fmt(v)}`])
    .filter(([, s]) => s);
  const ppi = ppiRows.filter(([k]) => !isIntake(k)).slice(0, 12).map(([, s]) => s);
  const ppiIntake = ppiRows.filter(([k]) => isIntake(k)).slice(0, 6).map(([, s]) => s);
  const samples = [
    typeof deep.sample_caption === 'string' && deep.sample_caption.trim() && deep.sample_caption.trim() !== '[object Object]'
      ? deep.sample_caption.trim()
      : (deep.sample_caption?.text || deep.sample_caption?.body ? fmt(deep.sample_caption, true) : null),
    deep.sample_captions ? fmt(deep.sample_captions, true) : null,
  ].filter(Boolean);
  const latestUpdate = deep.latest_user_dataset_update;
  const latestUpdateContext = latestUpdate ? [
    'SOURCE: Newer user-provided brand knowledge dataset, prepared 2026-11-14. Respect its confirmed/unconfirmed labels. Do not promote unconfirmed facts.',
    latestUpdate.knowledge_scope ? `Scope: ${fmt(latestUpdate.knowledge_scope, true)}` : null,
    latestUpdate.business ? `Business details: ${cap(fmt(latestUpdate.business, true), 1800)}` : null,
    latestUpdate.contact ? `Contact details: ${cap(fmt(latestUpdate.contact, true), 900)}` : null,
    latestUpdate.established_content_knowledge
      ? `Additional knowledge: ${cap(fmt(latestUpdate.established_content_knowledge, true), 2200)}` : null,
    latestUpdate.writing_direction ? `Writing direction: ${cap(fmt(latestUpdate.writing_direction, true), 1000)}` : null,
    latestUpdate.brand_content_framework
      ? `Content framework: ${cap(fmt(latestUpdate.brand_content_framework, true), 900)}` : null,
    latestUpdate.accuracy_rules ? `Additional accuracy rules: ${cap(fmt(latestUpdate.accuracy_rules, true), 900)}` : null,
    latestUpdate.missing_information
      ? `Still unknown: ${cap(fmt(latestUpdate.missing_information, true), 650)}` : null,
  ].filter(Boolean).join('\n') : null;
  const rules = deep.sources?.source_usage_rules;
  const unconfirmed = /not owner-confirmed|observed/i.test(String(deep.knowledge_scope || ''));
  // Only the copy-relevant slice of the art direction.
  const visual = Object.entries(deep.visual_and_asset_guidance || {})
    .filter(([k, v]) => VISUAL_KEEP.test(k) && !isBlank(v))
    .slice(0, 4)
    .map(([k, v]) => `${human(k)}: ${fmt(v)}`)
    .filter((s) => !s.endsWith(': null'))
    .join('\n');
  // SEO bracket volume is a product-wide preference for all saved brands;
  // override older per-profile 5–8 phrase guidance in the prompt pack.
  const captionFormat = deep.caption_format && typeof deep.caption_format === 'object'
    ? { ...deep.caption_format, seo_keyword_count: 'up to 10 relevant phrases', seo_format: 'One square-bracketed list of up to 10 comma-separated relevant phrases' }
    : null;

  // Priority tiers. Tier 0 is mandatory and is never dropped: without the
  // footer a caption is unusable, and the accuracy rules are the whole point
  // of the memory. Everything else competes for what is left.
  const T = (p, text) => (text && String(text).trim() ? [{ p, text: String(text).trim() }] : []);
  const sections = [
    ...T(0, mem?.notes ? `OWNER CORRECTION (beats every other rule): ${String(mem.notes).slice(0, 300)}` : null),
    ...T(0, deep.master_brand_instruction ? `MASTER: ${deep.master_brand_instruction}` : null),
    ...T(0, !isBlank(deep.accuracy_rules) ? `NEVER:\n${cap(fmt(deep.accuracy_rules, true), 1500)}` : null),
    ...T(0, deepFooter(deep, { groupWide }).length ? `Footer (append exactly):\n${deepFooter(deep, { groupWide }).join('\n')}` : null),
    ...T(0, cap(fmt(deep.business, true), 700)),
    ...T(0, deepPhone(deep) ? `Phone: ${deepPhone(deep)}` : null),
    ...T(0, deepAddress(deep) ? `Address (always use full address verbatim, never shorten): ${deepAddress(deep)}` : null),
    ...T(0, deepWebsite(deep) ? `Website: ${deepWebsite(deep)}` : null),

    ...T(1, unconfirmed ? `TRUST: ${deep.knowledge_scope} Treat unconfirmed items as unknown, never as fact.` : null),
    ...T(1, typeof deep.sources?.source_rule === 'string' ? `SOURCING: ${deep.sources.source_rule}` : null),
    ...T(1, (Array.isArray(rules) ? rules : []).length ? `SOURCING:\n${rules.slice(0, 4).map((r) => `- ${r}`).join('\n')}` : null),
    ...T(1, cap(fmt(deep.writing_direction, true), 1700)),
    ...T(1, cap(fmt(captionFormat, true), 1300)),
    ...T(1, !isBlank(deep.missing_information) ? `STILL UNKNOWN (never invent): ${cap(fmt(deep.missing_information), 800)}` : null),
    ...T(1, ppi.length ? `NEEDED INPUTS (omit any claim that depends on what is missing):\n${cap(ppi.join('\n'), 1100)}` : null),
    ...T(1, latestUpdateContext),
    ...T(1, deep.latest_user_caption_update
      ? `LATEST USER-SUPPLIED CAPTION DATA (${deep.latest_user_caption_update.received_on}; not independently verified):\n${cap(fmt(deep.latest_user_caption_update), 2600)}\nTreat locations and contacts as details supplied in a caption. Offers, inventory, product-specific statements, ratings and testimonials are post-specific; do not turn them into standing promises.` : null),
    ...T(1, houseStyleFor(deep)),

    ...T(2, cap(fmt(deep.established_content_knowledge, true), 1500)),
    ...T(2, cta.length ? `CTAs (pick one, reword): ${cta.join(' / ')}` : null),
    ...T(2, (deep.suggested_hooks || []).length ? `Hook angles (vary, don't repeat): ${deep.suggested_hooks.slice(0, 5).join(' / ')}` : null),
    ...T(2, tags.length ? `Hashtag bank (pick only tags that fit the current brief; no unrelated filler): ${tags.join(' ')}` : null),
    ...T(2, deep.suggested_hashtag_bank?.conditional ? `Tag conditions: ${Object.entries(deep.suggested_hashtag_bank.conditional).map(([t, r]) => `${t} ${r}`).join('; ')}` : null),
    ...T(2, campaignTags.length ? `Campaign-only tags (use ONLY when that offer/campaign is active): ${campaignTags.join(' ')}` : null),
    ...T(2, typeof deep.suggested_hashtag_bank?.rule === 'string' ? `Tag rule: ${deep.suggested_hashtag_bank.rule}` : null),
    ...T(2, (deep.seo_keyword_bank || []).length ? `SEO keywords: ${deep.seo_keyword_bank.slice(0, 9).join(', ')}` : null),
    ...T(2, samples.length ? `STYLE EXAMPLES (match the energy, never copy facts):\n${cap(samples.join('\n'), 1400)}` : null),
    // Per-category description frameworks are the newest research, so they must
    // not be the first thing the budget discards.
    ...extras.map((e) => ({ p: 2, text: cap(e, 900) })),

    // Art direction, other platforms and the reel system barely change a
    // caption, so they yield first when the pack runs long.
    ...T(3, visual ? `VISUAL:\n${visual}` : null),
    ...T(3, deep.content_playbook ? `PLAYBOOK:\n${fmt(deep.content_playbook, true)}` : null),
    ...T(3, deep.carousel_and_reel_system ? `CAROUSEL AND REEL SYSTEM:\n${fmt(deep.carousel_and_reel_system, true)}` : null),
    ...T(3, deep.other_output_modes ? `OTHER OUTPUT MODES:\n${fmt(deep.other_output_modes, true)}` : null),
    ...T(3, ppiIntake.length ? `INTAKE CHECKLISTS (not caption copy):\n${cap(ppiIntake.join('\n'), 500)}` : null),
    ...T(3, social ? `CHANNELS:\n${cap(social, 500)}` : null),
    ...T(3, mem?.recent?.length ? `Approved voice — same energy, new words, never copy exactly: ${mem.recent.slice(-3).join(' | ').slice(0, 200)}` : null),
  ];

  // Caption prompts can support a substantially larger researched profile.
  // Retain far more brand-specific evidence before dropping lower-priority
  // sections; otherwise detailed records were truncated at roughly 14 KB.
  const LIMIT = 48000;
  let total = 0;
  const kept = [];
  let dropped = 0;
  for (const tier of [0, 1, 2, 3]) {
    for (const s of sections.filter((x) => x.p === tier)) {
      if (total + s.text.length > LIMIT) { dropped++; continue; }
      kept.push(s.text);
      total += s.text.length;
    }
  }
  if (dropped) kept.push(`(${dropped} lower-priority research section(s) omitted for length — ask the owner if something is missing.)`);
  return kept.join('\n');
}

export function loadMemory() {
  try {
    return JSON.parse(fs.readFileSync(MEMORY_PATH, 'utf8'));
  } catch {
    return { version: 1, brands: {} };
  }
}

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function pluralNameKey(value) {
  const words = canonicalBrandKey(value).split(' ').filter(Boolean);
  if (words.length < 2) return null;
  let pluralWords = 0;
  const key = words.map((word) => {
    // Only soften a clear trailing-s plural on multiword names. Avoid
    // singularizing words such as "glass", "Paris", or one-word brands.
    if (word.length > 4 && word.endsWith('s') && !/(ss|us|is)$/.test(word)) {
      pluralWords++;
      return word.slice(0, -1);
    }
    return word;
  }).join(' ');
  return { key, pluralWords };
}

// Score a query against one brand. Cheap local fuzzy match — costs 0 tokens.
function scoreBrand(b, q) {
  const query = norm(q);
  const canonQuery = canonicalBrandKey(q);
  if (!query) return 0;
  const rawNames = [b.name, b.id.replace(/_/g, ' '), ...(b.aliases || []), b.ig || ''];
  const names = rawNames.map(norm);
  const canonNames = rawNames.map(canonicalBrandKey);
  for (let i = 0; i < names.length; i++) {
    const n = names[i];
    const cn = canonNames[i];
    if (!n) continue;
    if (query === n || (canonQuery && canonQuery === cn)) return 1000;
    const queryPlural = pluralNameKey(q);
    const namePlural = pluralNameKey(rawNames[i]);
    if (queryPlural && namePlural && queryPlural.key === namePlural.key
      && queryPlural.pluralWords + namePlural.pluralWords > 0) return 950;
    if ((query.includes(n) && n.length > 3) || (canonQuery && cn && canonQuery.includes(cn) && cn.length > 3)) {
      return 500 + Math.max(n.length, cn.length);
    }
    if ((n.includes(query) && query.length > 3) || (canonQuery && cn && cn.includes(canonQuery) && canonQuery.length > 3)) {
      return 400 + Math.max(query.length, canonQuery.length);
    }
  }
  // token overlap fallback
  const qt = new Set(query.split(' ').filter((t) => t.length > 2));
  let hit = 0;
  for (const n of names) for (const t of n.split(' ')) if (qt.has(t) && t.length > 3) hit += t.length >= 6 ? 30 : 10;
  return hit;
}

// Find brand from free text (prompt, picked brand label, file name). Returns {brand, score} or null.
// minScore is strictness: explicit brand picks use 20, but bare-brief
// matches need 50+ — a weak token overlap must never inject another
// brand's phone/footer into a published caption.
export function resolveBrand(query, minScore = 20) {
  const q = String(query || '').trim();
  if (q.length < 2) return null;
  let best = null;
  let bestScore = 0;
  let tied = false;
  for (const b of loadBrands()) {
    const s = scoreBrand(b, q);
    if (s > bestScore) {
      bestScore = s;
      best = b;
      tied = false;
    } else if (s > 0 && s === bestScore && !isSameBrand(best, b)) {
      tied = true;
    }
  }
  // threshold 20 avoids false positives on generic words like "salon"
  // A generic category can score equally for several businesses. Returning
  // the first one would silently attach the wrong voice and contact details.
  if (!best || bestScore < minScore || tied) return null;
  return { brand: best, score: bestScore };
}

export function searchBrands(q, limit = 8) {
  const query = String(q || '').trim();
  const all = loadBrands();
  if (!query) return all.slice(0, limit).map((b) => ({ id: b.id, name: b.name }));
  return all
    .map((b) => ({ b, s: scoreBrand(b, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b2) => b2.s - a.s)
    .slice(0, limit)
    .map((x) => ({ id: x.b.id, name: x.b.name, loc: x.b.loc }));
}

// Tiny per-brand pack injected into the LLM prompt (~200 tokens, not 40k).
export function brandPack(brand) {
  if (!brand) return '';
  const mem = loadMemory().brands?.[brand.id];
  const lines = [
    `BRAND: ${brand.name} (${brand.cat || 'local brand'}${brand.loc ? `, ${brand.loc}` : ''})`,
    brand.genres?.length ? `Genres: ${brand.genres.join(', ')}` : null,
    brand.tone ? `Tone: ${brand.tone}` : null,
    brand.lang ? `Language: ${brand.lang}` : null,
    brand.cta?.length ? `CTA pick one: ${brand.cta.join(' / ')}` : null,
    brand.avoid?.length ? `Never: ${brand.avoid.join('; ')}` : null,
    brand.footer?.length ? `Footer (append exactly):\n${brand.footer.join('\n')}` : Array.isArray(brand.footer) ? null : 'Footer: 💫 Managed by: @famebrosstudio',
    brand.kw?.length ? `Hashtags: 3 only (1 brand + 2 topic). Keywords: [${brand.kw.slice(0, 6).join(', ')}]` : null,
    brand.mandatory?.length ? `Must include: ${brand.mandatory.join('; ')}` : null,
    brand.web ? `Website: ${brand.web}` : null,
    brand.ready === 'needs_brand_identity' ? 'Identity incomplete: if the brief lacks product/subject, ask ONE short question instead of inventing.' : null,
    brand.ex ? `Style example: ${brand.ex}` : null,
    mem?.notes ? `Learned: ${String(mem.notes).slice(0, 200)}` : null,
    mem?.recent?.length ? `Approved voice — same energy, new words, never copy exactly: ${mem.recent.slice(-3).join(' | ').slice(0, 200)}` : null,
  ].filter(Boolean);
  // A thin index record still gets the shared floor, so an unresearched brand
  // is held to the same accuracy and craft standard as a fully researched one.
  return `${lines.join('\n')}\n\n${houseStyleFor(null)}`;
}

// --- Brief breakdown: GOOD PROMPT = GOOD CAPTION, BAD PROMPT = plain answer.
// Parses any brief into | BRAND | MOTIVE | WHEN | TYPE |, all locally, free.
// Rich briefs get a structured breakdown the writer must honor; thin/nonsense
// briefs are flagged WEAK so the model answers directly instead of forcing
// structure onto garbage.
const OFFER_RE = /\b(\d+\s*%|off|offer|discount|deal|free|gift|first\s+\d+|only\s+\d+|launch|opening|new\s+(?:shop|store|branch|collection)|sale|combo|valid|expire|hurry|limited)\b/i;
const WHEN_RE = /(before\s+\d+[a-z]*|after\s+\d+[a-z]*|till\s+[a-z0-9 ]+|valid[^.,;]*|first\s+\d+[^.,;]*|only\s+\d+[^.,;]*|ends[^.,;]*|today|tomorrow|this\s+week|this\s+month|\d+\s*(am|pm))/i;
const FUNNY_RE = /(funny|comedy|comic|meme|skit|prank|bloopers|laugh|relatable|sarcasm)/i;
const REVIEW_RE = /(review|feedback|testimonial|rating|customer\s+said|client\s+said|google\s+review)/i;
const INFO_RE = /(tips?|guide|how\s+to|benefits?|why\s+|explained|awareness|myths?|facts?|did\s+you\s+know)/i;
const SHOW_RE = /(transformation|makeover|reveal|before\s*(and|\/|-) *after|new\s+look|result|showcase|walkthrough|tour|photoshoot)/i;

const OFFER_GLOBAL_RE = /\b(offer|discount|sale|flat\s*\d+%|\d+%\s*off|buy\s*\d|free|bogo|deal|limited|festive|diwali|eid|navratri|wedding|bridal\s*package)\b/gi;

export function parseBrief(brief, brand) {
  const b = String(brief || '');
  const words = b.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2);
  const weak = b.trim().length < 15 || words.length < 3;
  let motive = 'general post';
  let type = 'standard: warm hook + detail + concrete CTA';
  if (OFFER_RE.test(b)) {
    const all = b.match(OFFER_GLOBAL_RE) || [];
    const fallbackHit = b.match(OFFER_RE)?.[0] || 'offer';
    const best = String(all.find((x) => /\d/.test(x)) || all[0] || fallbackHit).trim();
    motive = `OFFER — ${best || 'offer'}`;
    type = 'HYPE/OFFER: bold excited hook, exact terms, urgency, tag-a-friend CTA';
  } else if (FUNNY_RE.test(b)) {
    motive = 'entertainment';
    type = 'FUNNY: one punchline from the reel, tag/share CTA, never insult';
  } else if (REVIEW_RE.test(b)) {
    motive = 'social proof';
    type = 'REVIEW: use only the actual feedback given, faithful paraphrase';
  } else if (INFO_RE.test(b)) {
    motive = 'education';
    type = 'INFORMATIONAL: one clear takeaway + save/enquiry CTA';
  } else if (SHOW_RE.test(b)) {
    motive = 'showcase';
    type = 'SHOWCASE: describe the visible result with sensory words';
  }
  const when = (b.match(WHEN_RE)?.[0] || '').trim();
  return {
    brand: brand?.name || 'unknown',
    motive,
    when: when || 'no time limit stated',
    type,
    weak,
    hasBrandProfile: Boolean(brand?.id),
  };
}

export function breakdownBlock(parsed) {
  if (parsed.weak) {
    if (parsed.hasBrandProfile) {
      return `\nBRIEF STATUS: SHORT, WITH A SAVED BRAND PROFILE. A short brand name is a valid brief: write a concise general introduction using one relevant confirmed detail from this selected profile. Follow its voice and safety rules. Do not invent a campaign, result, product detail or offer. The server adds its approved footer and metadata.`;
    }
    return `\nBRIEF STATUS: WEAK — the prompt is thin or nonsense. Answer directly and briefly from exactly what was asked. Do not force hype, footer theater, or invented details. GOOD PROMPT = GOOD CAPTION, BAD PROMPT = plain direct output.`;
  }
  return `\nBRIEF BREAKDOWN (honor every slot):\n| BRAND = ${parsed.brand} | MOTIVE = ${parsed.motive} | WHEN/CONDITIONS = ${parsed.when} | TYPE = ${parsed.type} |`;
}
export function globalBrandRules() {
  return [
    'Write a specific hook and one useful detail when available. Use at most one fitting CTA. Follow user-selected length, tone and emoji settings. No em dash.',
    'Use only the selected brand profile for brand-specific rules, facts, language and restrictions. Never apply another client\'s mandatory copy, phone number, claims, tone or campaign rule.',
    'The server appends approved brand footers and formats Instagram hashtags/search phrases. Keep footer and metadata text out of the caption body. Celebrate an offer only when the current brief confirms it; never invent offer terms.',
    'Never invent phone/address/price/offers/results/quotes. Omit unknown optionals; ask only if essential.',
  ].join('\n');
}

// Save / upgrade memory WITHOUT any LLM call (file append, capped sizes).
export function learnBrand(brandId, { assetHint, finalCaption, correction } = {}) {
  brandId = compactIdentity(brandId)?.id || brandId;
  const mem = loadMemory();
  mem.brands = mem.brands || {};
  const e = mem.brands[brandId] || { count: 0, recent: [] };
  e.count += 1;
  e.updatedAt = new Date().toISOString();
  if (assetHint && !e.hints?.includes(assetHint)) {
    e.hints = [...(e.hints || []), String(assetHint).slice(0, 120)].slice(-5);
  }
  if (finalCaption) {
    const hook = String(finalCaption).split('\n')[0].slice(0, 120);
    e.recent = [...(e.recent || []), hook].slice(-5);
  }
  if (correction) e.notes = String(correction).slice(0, 300);
  // hard cap: keep file < ~20KB forever
  mem.brands[brandId] = e;
  const raw = JSON.stringify(mem);
  if (raw.length < 25000) fs.writeFileSync(MEMORY_PATH, JSON.stringify(mem, null, 1));
  return e;
}

// --- Auto-onboarding: unknown brands get stored + upgraded, zero LLM tokens.
// Trigger: explicit brand label (picked/typed) that matches nothing. Topics,
// creator names and one-off post briefs never create persistent brand records.
const BIZ_WORDS = /(salon|lounge|studio|clinic|jewellers|jewels|clothing|apparel|boutique|furniture|interior|resort|hotel|motors|garage|hospital|dental|school|classes|footwear|sneakers|saree|tailor|dryfruits|bakery|cafe|restaurant|fitness|gym|spa|nails|tattoo|photography|decor|mart|store|bakers|cakes)/i;

export function slugify(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'brand';
}

function extractPhones(text) {
  const out = new Set();
  const re = /(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/g;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const digits = m[0].replace(/\D/g, '').slice(-10);
    if (digits.length === 10) out.add(`+91 ${digits.slice(0, 5)} ${digits.slice(5)}`);
    if (out.size >= 2) break;
  }
  return [...out];
}

function candidateFromBrief(brief) {
  const m = String(brief || '').match(/\b([A-Z][A-Za-z&'’]{1,24}(?:\s+[A-Z][A-Za-z&'’]{1,24}){0,3})\b/);
  if (!m) return '';
  const name = m[1].trim();
  if (name.length < 4 || name.length > 48) return '';
  if (!BIZ_WORDS.test(name)) return '';
  return name;
}

// Main entry: returns {brand, isNew} or null when nothing brand-like found.
// Creates brands/auto-<slug>.json deep file + custom index entry on first sight,
// then upgrades topics/phones/hints on every later sighting. All local, free.
export function ensureAutoBrand({ brandParam, brief, assetHint }) {
  let name = String(brandParam || '').trim().slice(0, 60);
  // Defense in depth: never create a persistent profile from a post topic.
  if (!name) return null;
  let via = 'label';
  if (!name) {
    name = candidateFromBrief(brief);
    via = 'brief';
  }
  if (!name || name.length < 3) return null;
  if (/^(instagram|facebook|youtube|post|reel|photo|video|offer|diwali|test|testing|demo|sample|example|trial|hello|abc|xyz|qwerty|asdf)$/i.test(name)) return null;
  if (!/[a-zA-Z]{3,}/.test(name)) return null;

  const custom = loadCustom();
  const slug = slugify(name);
  let entry = custom.find((c) => c.id === slug || norm(c.name) === norm(name));
  const phones = extractPhones(`${brandParam} ${brief}`);
  const topic = String(brief || '').split('\n')[0].slice(0, 120);

  if (!entry) {
    if (custom.length >= MAX_AUTO) return null;
    entry = {
      id: slug, name, aliases: [], cat: 'local brand', loc: '',
      genres: [], tone: 'Warm, vivid, human', lang: '', cta: [],
      avoid: [], kw: [name], footer: ['💫 Managed by: @famebrosstudio'],
      mandatory: [], ex: '', ig: null, ready: '', auto: true, via,
      count: 0, topics: [],
    };
    custom.push(entry);
    try { saveCustom(custom); } catch {}
    cache = null; // force matcher to see the newcomer immediately
  }
  entry.count = (entry.count || 0) + 1;
  if (topic && !entry.topics?.includes(topic)) entry.topics = [...(entry.topics || []), topic].slice(-5);
  try { saveCustom(custom); } catch {}

  // Auto deep file: full detail shelf for this brand, upgraded each sighting.
  const autoPath = path.join(DEEP_DIR, `auto-${slug}.json`);
  let auto = null;
  try { auto = JSON.parse(fs.readFileSync(autoPath, 'utf8')); } catch {}
  if (!auto) {
    auto = {
      schema_version: 'auto-1', brand_id: slug, brand_name: name,
      knowledge_scope: 'Auto-onboarded from live prompts. Facts below are observed, not owner-confirmed.',
      business: { category: entry.cat, location_area: '' },
      contact: { phone_display: null, full_address: null },
      social_media: {},
      master_brand_instruction: `Write as ${name}. Warm, vivid, human voice. Hook + supporting detail + concrete CTA, 2+ sentences. Append the agency footer, up to 3 relevant hashtags, one SEO bracket only when supported by the current topic. Never invent phone, address, prices or offers.`,
      fixed_footer: { lines: ['💫 Managed by: @famebrosstudio'] },
      seo_keyword_bank: [name],
      cta_bank: { booking: [], save: ['Save this for later.'] },
      suggested_hooks: [], suggested_hashtag_bank: { brand: [], location: [], topic: [] },
      sample_caption: null, accuracy_rules: [], observed_briefs: [], confirmed: false,
    };
  }
  if (phones.length && !auto.contact.phone_display) {
    auto.contact.phone_display = phones[0]; // observed, unconfirmed until owner says so
  }
  if (topic && !(auto.observed_briefs || []).includes(topic)) {
    auto.observed_briefs = [...(auto.observed_briefs || []), topic].slice(-8);
    const words = topic.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 4 && !/^(with|from|that|this|your|hair|shop|store)$/.test(w)).slice(0, 3);
    for (const w of words) {
      const phrase = `${w} ${entry.cat === 'local brand' ? '' : ''}`.trim();
      if (phrase && !auto.seo_keyword_bank.includes(phrase) && auto.seo_keyword_bank.length < 9) auto.seo_keyword_bank.push(phrase);
    }
    if (!auto.seo_keyword_bank.includes(name)) auto.seo_keyword_bank.unshift(name);
  }
  if (assetHint && !(auto.observed_assets || []).includes(assetHint)) {
    auto.observed_assets = [...(auto.observed_assets || []), String(assetHint).slice(0, 120)].slice(-5);
  }
  try {
    const raw = JSON.stringify(auto);
    if (raw.length < 12000) fs.writeFileSync(autoPath, JSON.stringify(auto, null, 1));
  } catch {}
  deepCache = null; // new/changed shelf file must be visible immediately
  // learning memory counts it too
  try { learnBrand(slug, { assetHint: assetHint || topic }); } catch {}
  return { brand: { ...entry, kw: auto.seo_keyword_bank?.length ? auto.seo_keyword_bank : entry.kw }, isNew: entry.count <= 1, auto };
}

function extractLabeledField(text, labels) {
  for (const label of labels) {
    const re = new RegExp(`^\\s*(?:[-*]\\s*)?(?:\\*\\*)?${label}(?:\\*\\*)?\\s*[:\\-]\\s*(.+)$`, 'im');
    const match = String(text || '').match(re);
    if (match?.[1]) return match[1].replace(/\*\*/g, '').trim();
  }
  return '';
}

function extractLabeledBlock(text, label, maxLines = 8) {
  const lines = String(text || '').split(/\r?\n/);
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const header = new RegExp(`^\\s*(?:[-*]\\s*)?(?:\\*\\*)?${escaped}(?:\\*\\*)?\\s*:\\s*(.*)$`, 'i');
  const start = lines.findIndex((line) => header.test(line));
  if (start < 0) return [];
  const first = lines[start].match(header)?.[1] || '';
  const values = first ? [first] : [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(?:[-*]\s*)?(?:\*\*)?[A-Za-z][^:\n]{0,70}(?:\*\*)?\s*:\s*/.test(line)) break;
    const value = line.replace(/^\s*(?:[-*•]\s*)/, '').replace(/\*\*/g, '').trim();
    if (!value) continue;
    values.push(value);
    if (values.length >= maxLines) break;
  }
  return [...new Set(values.map((value) => value.slice(0, 240).trim()).filter((value) => (
    value && !/\[(?:confirmed address|confirmed phone|keyword \d+|not confirmed)\]/i.test(value)
      && !/^(?:not confirmed|unknown|n\/a)$/i.test(value)
  )))];
}

function extractAllPhonesRaw(text) {
  const found = [];
  const seen = new Set();
  const re = /(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/g;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const digits = m[0].replace(/\D/g, '').slice(-10);
    if (digits.length === 10 && !seen.has(digits)) {
      seen.add(digits);
      found.push(digits);
    }
    if (found.length >= 4) break;
  }
  return found;
}

export function feedBrand({ brandName = '', rawText = '' } = {}) {
  const raw = String(rawText || '').trim();
  const explicitName = String(brandName || '').trim();
  const labeledName = extractLabeledField(raw, ['Brand Name', 'Business Name', 'Client Name', 'Store Name', 'Name']);
  const firstCleanLine = raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^[#*\-\s]+/, '').trim())
    .find((line) => line.length >= 2 && line.length <= 64 && !/:/.test(line) && !/^@/.test(line) && !/^[a-z0-9._]{3,40}$/.test(line)) || '';
  const matchedExisting = !explicitName && !labeledName ? resolveBrand(raw) : null;
  const inferredName = labeledName || matchedExisting?.name || firstCleanLine || '';
  const name = (explicitName || inferredName).replace(/^@+/, '').slice(0, 80).trim();
  if (!name || name.length < 2) throw new Error('Enter a brand name or paste brand details containing the brand name.');
  if (!raw && !explicitName) throw new Error('Paste the brand details before saving.');

  const slug = slugify(name);
  const custom = loadCustom();
  const existingIdx = custom.findIndex((c) => c.id === slug || norm(c.name) === norm(name));

  const category = extractLabeledField(raw, ['Category', 'Niche', 'Industry', 'Business Type']) || 'Local Brand';
  const location = extractLabeledField(raw, ['Location', 'City', 'Area', 'Address', 'Showroom Address', 'Branches']) || '';
  const address = extractLabeledField(raw, ['Address', 'Showroom Address', 'Full Address', 'Branches']) || location;
  const language = extractLabeledField(raw, ['Language', 'Caption Language', 'Preferred Language']) || '';
  const tone = extractLabeledField(raw, ['Tone', 'Brand Voice', 'Voice']) || 'Warm, authentic, clear, engaging';
  const productsServices = extractLabeledField(raw, [
    'Products / Services & USP', 'Products and Services & USP', 'Products / Services',
    'Products & Services', 'Products and Services', 'Products', 'Services', 'USP',
  ]);
  const targetAudience = extractLabeledField(raw, ['Target Audience', 'Audience']);
  const strictRules = extractLabeledBlock(raw, "Strict Rules / Do's & Don'ts");
  const approvedFooter = extractLabeledBlock(raw, 'Approved Footer');
  const igField = extractLabeledField(raw, ['Instagram', 'Instagram Handle', 'IG']);
  const igHandleMatch = (igField || raw).match(/@[A-Za-z0-9._]{2,30}/);
  const ig = igHandleMatch ? igHandleMatch[0] : (igField || null);
  const aliasesRaw = extractLabeledField(raw, ['Aliases', 'Also Known As', 'Short Names']);
  const aliases = aliasesRaw
    ? aliasesRaw.split(/[,|]/).map((s) => s.trim()).filter((s) => s && norm(s) !== norm(name)).slice(0, 10)
    : [];
  if (ig && !aliases.includes(ig)) aliases.push(ig);

  const phones = extractAllPhonesRaw(raw);
  const phoneLine = phones.length ? `📞 ${phones.join(' / ')}` : '';
  const footer = approvedFooter.length
    ? approvedFooter
    : [
      ...(address ? [`📍 ${address}`] : []),
      ...(phoneLine ? [phoneLine] : []),
      '💫 Managed by: @famebrosstudio',
    ];
  const noAgencyCredit = slug === 'charan_singh_sapra' || approvedFooter.length > 0;
  if (!noAgencyCredit && !footer.some((line) => /managed by\s*:/i.test(line))) {
    footer.push('💫 Managed by: @famebrosstudio');
  }

  const kwField = extractLabeledField(raw, ['SEO Keywords', 'Keywords', 'Search Phrases']);
  const bracketMatch = raw.match(/\[([^\[\]\n]{8,300})\]/);
  const kwSource = kwField || bracketMatch?.[1] || '';
  const kw = [...new Set([
    name,
    ...kwSource.split(',').map((s) => s.trim()).filter(Boolean),
  ])].slice(0, 12);

  const hashtags = [...new Set((raw.match(/#[\p{L}\p{N}_]{2,40}/gu) || []).map((t) => t.replace(/^#/, '')))].slice(0, 8);
  const nowIso = new Date().toISOString();

  const entry = {
    id: slug,
    name,
    aliases,
    cat: category,
    loc: location,
    genres: [],
    tone,
    lang: language,
    cta: [],
    avoid: [],
    kw,
    footer,
    mandatory: [],
    ex: '',
    ig,
    ready: 'fed',
    auto: false,
    fed: true,
    updatedAt: nowIso,
    rawPreview: raw.slice(0, 400),
  };

  if (existingIdx >= 0) {
    const { captionOverrides: _clearedOverrides, ...prevWithoutOverrides } = custom[existingIdx];
    custom[existingIdx] = { ...prevWithoutOverrides, ...entry };
  } else {
    custom.push(entry);
  }
  saveCustom(custom);
  cache = null;

  const autoPath = path.join(DEEP_DIR, `auto-${slug}.json`);
  const deep = {
    schema_version: 'fed-1',
    brand_id: slug,
    brand_name: name,
    aliases,
    knowledge_scope: `Team-fed brand profile for ${name}. Use all verified details below.`,
    business: {
      category,
      location_area: location,
      full_address: address || null,
      products_services_and_usp: productsServices || null,
      target_audience: targetAudience || null,
    },
    contact: {
      phone_display: phones.join(' / ') || null,
      phones,
      full_address: address || null,
    },
    social_media: {
      instagram_handle: ig,
    },
    master_brand_instruction: [
      `Write only for ${name}${location ? ` (${location})` : ''}. Use this Feed It profile to make captions specific to the brand rather than generic.`,
      language ? `Preferred language: ${language}.` : '',
      `Tone: ${tone}.`,
      productsServices ? `Products, services and USP: ${productsServices}` : '',
      targetAudience ? `Target audience: ${targetAudience}` : '',
      strictRules.length ? `Strict brand rules:\n${strictRules.map((line) => `- ${line}`).join('\n')}` : '',
      raw ? `Complete supplied brand dossier:\n${raw.slice(0, 6000)}` : '',
    ].filter(Boolean).join('\n\n'),
    established_content_knowledge: {
      products_services_and_usp: productsServices || null,
      target_audience: targetAudience || null,
    },
    accuracy_rules: strictRules.length ? strictRules : null,
    fixed_footer: { lines: footer, explicit: approvedFooter.length > 0 },
    seo_keyword_bank: kw,
    suggested_hashtag_bank: { brand: hashtags, location: [], topic: [] },
    raw_fed_text: raw.slice(0, 8000),
    confirmed: true,
    updated_at: nowIso,
  };
  fs.mkdirSync(DEEP_DIR, { recursive: true });
  fs.writeFileSync(autoPath, JSON.stringify(deep, null, 2), 'utf8');
  deepCache = null;

  return {
    id: slug,
    name,
    category,
    location,
    address,
    phones,
    ig,
    language,
    tone,
    footer,
    kw,
    hashtags,
    rawText: raw,
    updatedAt: nowIso,
  };
}

export function listFedBrands() {
  const custom = loadCustom();
  const effective = new Map(listEditableCaptionBrands().map((brand) => [brand.id, brand]));
  return custom
    .filter((entry) => isFedEntry(entry) && safeBrandId(entry.id))
    .map((entry) => {
      let deep = null;
      try {
        deep = JSON.parse(fs.readFileSync(path.join(DEEP_DIR, `auto-${entry.id}.json`), 'utf8'));
      } catch {}
      return {
        id: entry.id,
        name: entry.name,
        category: entry.cat || deep?.business?.category || '',
        location: entry.loc || deep?.business?.location_area || '',
        address: deep?.contact?.full_address || deep?.business?.full_address || '',
        phones: deep?.contact?.phones || [],
        ig: entry.ig || deep?.social_media?.instagram_handle || null,
        language: entry.lang || '',
        tone: entry.tone || '',
        footer: entry.footer || [],
        kw: entry.kw || [],
        hashtags: deep?.suggested_hashtag_bank?.brand || [],
        rawText: deep?.raw_fed_text || entry.rawPreview || '',
        updatedAt: entry.updatedAt || deep?.updated_at || null,
        ...(effective.has(entry.id) ? Object.fromEntries(
          ['name', 'category', 'location', 'address', 'phones', 'ig', 'tone', 'footer', 'kw', 'hashtags']
            .map((key) => [key, effective.get(entry.id)[key]]),
        ) : {}),
      };
    })
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

export function deleteFedBrand(brandId) {
  const id = String(brandId || '');
  if (!safeBrandId(id)) return false;
  const custom = loadCustom();
  const next = custom.filter((entry) => entry.id !== id || !isFedEntry(entry));
  if (next.length === custom.length) return false;
  saveCustom(next);
  cache = null;
  removeObsoleteFedFile(id);
  deepCache = null;
  return true;
}

export function exportFedBrandsBundle() {
  const customEntries = loadCustom().filter((entry) => isFedEntry(entry) && safeBrandId(entry.id));
  const deepFiles = {};
  for (const entry of customEntries) {
    const file = `auto-${entry.id}.json`;
    try {
      if (fs.lstatSync(path.join(DEEP_DIR, file)).isSymbolicLink()) continue;
      const content = JSON.parse(fs.readFileSync(path.join(DEEP_DIR, file), 'utf8'));
      if (content.brand_id === entry.id) deepFiles[file] = content;
    } catch {}
  }
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    customEntries,
    deepFiles,
  };
}

export function hydrateFedBrandsBundle(bundle) {
  if (!bundle || typeof bundle !== 'object') return 0;
  // A missing snapshot is not a deletion. An explicit [] is authoritative.
  if (!Array.isArray(bundle.customEntries)) return 0;
  const incoming = bundle.customEntries;
  const ids = new Set();
  for (const entry of incoming) {
    if (!entry || !safeBrandId(entry.id) || typeof entry.name !== 'string' || !entry.name.trim() || !isFedEntry(entry) || ids.has(entry.id)) {
      throw new Error('Invalid FED brand identity.');
    }
    if (entry.aliases !== undefined && (!Array.isArray(entry.aliases) || entry.aliases.some((alias) => typeof alias !== 'string'))) throw new Error('Invalid FED aliases.');
    if (entry.captionOverrides !== undefined) {
      if (!entry.captionOverrides || typeof entry.captionOverrides !== 'object' || Array.isArray(entry.captionOverrides)) throw new Error('Invalid caption overrides.');
      for (const [key, value] of Object.entries(entry.captionOverrides)) {
        const scalar = ['name', 'location', 'address', 'ig', 'tone', 'sampleCaption'].includes(key);
        const list = ['footer', 'phones', 'hashtags', 'kw'].includes(key);
        if (!(scalar && typeof value === 'string' || list && Array.isArray(value) && value.every((v) => typeof v === 'string'))) throw new Error('Invalid caption override field.');
      }
    }
    ids.add(entry.id);
  }
  const deepFiles = bundle.deepFiles && typeof bundle.deepFiles === 'object' ? bundle.deepFiles : {};
  for (const [file, content] of Object.entries(deepFiles)) {
    if (!content || typeof content !== 'object' || !safeBrandId(content.brand_id)
      || file !== `auto-${content.brand_id}.json` || !ids.has(content.brand_id)) throw new Error('Invalid FED file identity.');
    if (typeof content.brand_name !== 'string' || !content.brand_name.trim()) throw new Error('Invalid FED file brand name.');
    const target = path.join(DEEP_DIR, file);
    if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new Error('Invalid FED file path.');
  }
  const existing = loadCustom();
  const nonFed = existing.filter((entry) => !isFedEntry(entry));
  const merged = [...nonFed];
  const byId = new Map(merged.map((entry, idx) => [entry.id, idx]));
  for (const entry of incoming) {
    if (nonFed.some((local) => local.id === entry.id)) throw new Error('FED snapshot conflicts with an unconfirmed local brand.');
    const idx = byId.get(entry.id);
    if (idx !== undefined) merged[idx] = entry;
    else {
      byId.set(entry.id, merged.length);
      merged.push(entry);
    }
  }
  saveCustom(merged);
  cache = null;
  fs.mkdirSync(DEEP_DIR, { recursive: true });
  for (const [file, content] of Object.entries(deepFiles)) {
    fs.writeFileSync(path.join(DEEP_DIR, file), JSON.stringify(mergeRecord({}, content), null, 2), 'utf8');
  }
  for (const entry of existing.filter(isFedEntry)) {
    if (!ids.has(entry.id) || !Object.hasOwn(deepFiles, `auto-${entry.id}.json`)) removeObsoleteFedFile(entry.id);
  }
  deepCache = null;
  return incoming.length;
}

const safeBrandId = (id) => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(id);
const isFedEntry = (entry) => Boolean(entry && (entry.fed || entry.ready === 'fed'));

function removeObsoleteFedFile(id) {
  if (!safeBrandId(id)) return;
  const file = path.join(DEEP_DIR, `auto-${id}.json`);
  try {
    if (fs.lstatSync(file).isSymbolicLink()) return;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Require both a previously FED index entry (caller) and an identifiable
    // confirmed/editor file. Never delete unconfirmed auto-onboarding research.
    if (data.brand_id === id && (data.schema_version === 'fed-1' && data.confirmed === true
      || data.schema_version === '1.0' && data.fixed_footer?.user_edited === true)) fs.rmSync(file);
  } catch {}
}

function extractEditableSampleCaption(deep, full, entry) {
  const sc = deep?.sample_caption;
  if (typeof sc === 'string' && sc.trim() && sc.trim() !== '[object Object]') return sc.trim();
  if (sc && typeof sc === 'object') {
    const text = sc.full_caption || sc.caption_body || sc.text || sc.body || sc.caption || fmt(sc, true);
    if (typeof text === 'string' && text.trim()) return text.trim();
  }
  if (deep?.sample_captions) {
    const text = typeof deep.sample_captions === 'string' ? deep.sample_captions : fmt(deep.sample_captions, true);
    if (typeof text === 'string' && text.trim()) return text.trim();
  }
  if (typeof full?.example?.body === 'string' && full.example.body.trim()) return full.example.body.trim();
  if (typeof entry?.ex === 'string' && entry.ex.trim() && entry.ex.trim() !== '[object Object]') return entry.ex.trim();
  return '';
}

function extractEditableHashtags(deep, entry) {
  const bank = deep?.suggested_hashtag_bank;
  if (Array.isArray(bank)) return bank.filter((s) => typeof s === 'string' && s.trim());
  if (bank && typeof bank === 'object') {
    const skip = new Set(['rule', 'conditional', 'campaign_only_when_active']);
    const list = Object.entries(bank)
      .filter(([k, v]) => !skip.has(k) && Array.isArray(v))
      .flatMap(([, v]) => v)
      .filter((s) => typeof s === 'string' && s.trim());
    if (list.length) return [...new Set(list)];
  }
  return Array.isArray(entry?.hashtags) ? entry.hashtags.filter(Boolean) : [];
}

function extractEditablePhones(deep, full) {
  if (Array.isArray(deep?.contact?.phones) && deep.contact.phones.length) return deep.contact.phones.filter(Boolean).map(String);
  if (Array.isArray(deep?.contact?.phone) && deep.contact.phone.length) return deep.contact.phone.filter(Boolean).map(String);
  const display = deepPhone(deep);
  if (display) return display.split(/[/,\n]+/).map((s) => s.trim()).filter(Boolean);
  if (Array.isArray(full?.contacts?.phone) && full.contacts.phone.length) return full.contacts.phone.filter(Boolean).map(String);
  return [];
}

export function listEditableCaptionBrands() {
  const all = loadBrands();
  const byId = new Map();
  for (const b of all) {
    if (!b?.id) continue;
    byId.set(b.id, b);
  }
  return [...byId.values()]
    .map((entry) => {
      const deep = getDeepForCompact(entry);
      const full = getFullBrand(entry.id);
      const rawHashtags = extractEditableHashtags(deep, entry);
      const phones = extractEditablePhones(deep, full);
      const resolvedDeepFooter = deep ? deepFooter(deep) : [];
      const footer = resolvedDeepFooter.length
        ? resolvedDeepFooter
        : Array.isArray(full?.footer_lines) && full.footer_lines.length
          ? full.footer_lines
          : Array.isArray(entry.footer)
            ? entry.footer
            : [];
      const kw = Array.isArray(deep?.seo_keyword_bank) && deep.seo_keyword_bank.length
        ? deep.seo_keyword_bank
        : Array.isArray(full?.keyword_bank) && full.keyword_bank.length
          ? full.keyword_bank
          : Array.isArray(entry.kw)
            ? entry.kw
            : [];
      const address = deepAddress(deep) || full?.contacts?.address || '';
      return {
        id: entry.id,
        name: entry.name || deep?.brand_name || entry.id,
        category: entry.cat || deep?.business?.genre || deep?.business?.category || full?.category || '',
        location: entry.loc || deep?.business?.location?.area || deep?.business?.location_area || full?.location || '',
        address,
        phones,
        ig: entry.ig || deep?.social_media?.instagram_handle || full?.instagram?.handle || '',
        tone: entry.tone || (Array.isArray(deep?.writing_direction?.tone) ? deep.writing_direction.tone.join(', ') : (full?.caption_direction?.tone || '')),
        footer: footer.map(String),
        hashtags: rawHashtags.map(String),
        kw: kw.map(String),
        sampleCaption: extractEditableSampleCaption(deep, full, entry),
        isFed: Boolean(entry.fed || entry.ready === 'fed'),
        ...captionOverrides(entry.id),
      };
    })
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

export function updateSavedCaptionData(brandId, patch = {}) {
  const requestedId = String(brandId || '').trim();
  // Validate the caller's actual ID before identity normalization; stripping
  // punctuation must not turn a traversal-like input into a real profile ID.
  if (!/^[a-z0-9_-]{1,80}$/i.test(requestedId)) throw new Error('Invalid brand ID.');
  const cleanId = compactIdentity(requestedId)?.id || requestedId;
  if (!/^[a-z0-9_-]{1,80}$/i.test(cleanId)) throw new Error('Invalid brand ID.');
  const existing = listEditableCaptionBrands().find((b) => b.id === cleanId);
  if (!existing) throw new Error('Brand not found.');
  const safePatch = patch && typeof patch === 'object' ? patch : {};
  const clampStr = (v, max) => String(v ?? '').slice(0, max).trim();

  const overrides = { ...captionOverrides(cleanId) };
  const normalized = {};
  for (const [key, max] of Object.entries({ name: 120, location: 120, address: 1000, ig: 80, tone: 300, sampleCaption: 8000 })) {
    if (Object.hasOwn(safePatch, key)) normalized[key] = clampStr(safePatch[key], max);
  }
  const lists = {
    footer: [30, 300, /\r?\n/], phones: [10, 40, /[,/\n]+/],
    hashtags: [30, 60, /[\s,]+/], kw: [40, 100, /[,\n]+/],
  };
  for (const [key, [count, max, separator]] of Object.entries(lists)) {
    if (!Object.hasOwn(safePatch, key)) continue;
    const values = Array.isArray(safePatch[key]) ? safePatch[key] : String(safePatch[key] ?? '').replace(key === 'kw' ? /^\[|\]$/g : /$^/, '').split(separator);
    normalized[key] = values.slice(0, count).map((value) => clampStr(value, max)).filter(Boolean);
    if (key === 'hashtags') normalized[key] = normalized[key].map((value) => value.startsWith('#') ? value : `#${value}`);
  }
  // An unchanged form submit must not freeze a thin projection over research.
  // Preserve existing explicit clears, and record only fields actually changed.
  for (const [key, value] of Object.entries(normalized)) {
    if (key === 'name' && !value) continue;
    if (key === 'sampleCaption' && value === '[object Object]') continue;
    const comparable = (v) => key === 'hashtags' && Array.isArray(v) ? v.map((s) => String(s).replace(/^#/, '')) : v;
    if (JSON.stringify(comparable(value)) !== JSON.stringify(comparable(existing[key]))) overrides[key] = value;
  }
  const nowIso = new Date().toISOString();
  const custom = loadCustom();
  const compactEntry = {
    id: cleanId,
    name: overrides.name || existing.name,
    aliases: [...new Set([existing.name, ...(loadCustom().find((entry) => entry.id === cleanId)?.aliases || [])])],
    captionOverrides: overrides,
    ready: 'fed',
    fed: true,
    updatedAt: nowIso,
  };
  const idx = custom.findIndex((c) => c.id === cleanId);
  if (idx >= 0) custom[idx] = { ...custom[idx], ...compactEntry };
  else custom.push(compactEntry);
  saveCustom(custom);

  cache = null;
  deepCache = null;
  return listEditableCaptionBrands().find((b) => b.id === cleanId);
}

const COVER_RAG_PATH = path.join(here, 'cover-rag.json');
let coverRagCache = null;
let coverRagMtime = 0;

function loadCoverRag() {
  try {
    const mtime = fs.statSync(COVER_RAG_PATH).mtimeMs;
    if (!coverRagCache || coverRagMtime < mtime) {
      coverRagCache = JSON.parse(fs.readFileSync(COVER_RAG_PATH, 'utf8'));
      coverRagMtime = mtime;
    }
    return coverRagCache;
  } catch {
    return coverRagCache || { universal_rules: [], archetypes: {}, brand_overrides: {} };
  }
}

export function getBrandCoverGuidance(brandOrId, { brief = '', transcript = '' } = {}) {
  const rag = loadCoverRag();
  const brand = typeof brandOrId === 'string'
    ? (getBrandById(brandOrId) || { id: brandOrId, name: brandOrId })
    : (brandOrId || null);
  const brandId = brand?.id || brand?.brand_id || '';
  const deep = brand ? (getDeepForCompact(brand) || getDeepBrand(brandId)) : null;
  const full = brandId ? getFullBrand(brandId) : null;
  const override = brandId ? rag.brand_overrides?.[brandId] : null;

  let archetypeKey = override?.archetype || '';
  if (!archetypeKey) {
    const hay = [
      brand?.name,
      brand?.cat,
      full?.category,
      deep?.business?.category,
      deep?.business?.genre,
      deep?.business?.industry,
    ].filter((v) => typeof v === 'string' && v.trim()).join(' ').toLowerCase();

    let bestScore = 0;
    for (const [key, spec] of Object.entries(rag.archetypes || {})) {
      const kws = Array.isArray(spec.match_keywords) ? spec.match_keywords : [];
      const score = kws.reduce((sum, kw) => (hay.includes(String(kw).toLowerCase()) ? sum + kw.length : sum), 0);
      if (score > bestScore) {
        bestScore = score;
        archetypeKey = key;
      }
    }
  }

  const archetype = (archetypeKey && rag.archetypes?.[archetypeKey]) || null;
  const universalRules = Array.isArray(rag.universal_rules) ? rag.universal_rules : [];
  const visualGuidance = deep?.visual_and_asset_guidance
    ? Object.entries(deep.visual_and_asset_guidance)
        .filter(([k, v]) => VISUAL_KEEP.test(k) && !isBlank(v))
        .slice(0, 4)
        .map(([k, v]) => `${human(k)}: ${fmt(v)}`)
        .join('; ')
    : '';
  const contextText = [brief, transcript].filter((v) => typeof v === 'string' && v.trim()).join(' ').trim();

  const lines = [
    brand?.name ? `BRAND COVER PROFILE: ${brand.name}${archetypeKey ? ` (${archetypeKey.replace(/_/g, ' ')})` : ''}` : null,
    archetype?.cover_style ? `Style goal: ${archetype.cover_style}` : null,
    override?.grid_notes ? `Brand grid reference: ${override.grid_notes}` : null,
    archetype?.priority_signals?.length ? `Prefer frames with: ${archetype.priority_signals.join('; ')}` : null,
    archetype?.avoid?.length ? `Avoid for this brand: ${archetype.avoid.join('; ')}` : null,
    visualGuidance ? `Brand visual notes: ${visualGuidance}` : null,
    contextText ? `Post/video topic context: ${contextText.slice(0, 350)}` : null,
    universalRules.length ? `Universal cover rules: ${universalRules.join(' ')}` : null,
  ].filter(Boolean);

  return {
    brandId,
    archetype: archetypeKey || 'general',
    universalRules,
    coverStyle: archetype?.cover_style || '',
    prioritySignals: archetype?.priority_signals || [],
    avoid: archetype?.avoid || [],
    gridNotes: override?.grid_notes || '',
    visualGuidance,
    promptText: lines.join('\n'),
  };
}
