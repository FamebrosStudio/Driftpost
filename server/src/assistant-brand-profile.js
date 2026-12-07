// Call only after the HTTP route verifies private-brand access and hydrates edits.
import * as memory from './brand-memory/index.js';
import { namedCaptionBrands } from './caption-brand-context.js';
import { redactAssistantSecrets } from './meta-ads-assistant-context.js';

const brandProfileCache = new Map();
const BRAND_PROFILE_CACHE_MS = 30_000;

export function assistantBrandProfile({ query = '', brandId = '' } = {}) {
  const id = String(brandId || '').trim().slice(0, 160);
  const text = String(query || '').trim().slice(0, 3000);
  if (!id && !text) return { found: false, message: 'Choose a saved brand or supply its name.' };
  const named = id ? [] : namedCaptionBrands(text);
  if (named.length > 1) return { found: false, ambiguous: true, candidates: named.map(({ id, name }) => ({ id, name })), message: 'Choose one saved brand.' };
  const brand = id ? memory.getBrandById(id) : named[0] || memory.resolveBrand(text, 400)?.brand;
  if (!brand) return { found: false, message: 'No unambiguous saved brand profile matched.' };
  const cachedProfile = brandProfileCache.get(brand.id);
  if (cachedProfile && Date.now() - cachedProfile.at < BRAND_PROFILE_CACHE_MS) return structuredClone(cachedProfile.value);
  const deep = memory.getDeepForCompact(brand);
  const full = memory.getFullBrand(brand.id);
  const fields = new Set([...(brand.overridden_fields || []), ...(deep?.overridden_fields || []), ...(full?.overridden_fields || [])]);
  const deepFooter = memory.deepFooter(deep);
  const footer = fields.has('footer')
    ? deep ? deepFooter : full?.footer_lines || brand.footer || []
    : deepFooter.length ? deepFooter : full?.footer_lines || brand.footer || [];
  const result = redactAssistantSecrets({
    found: true,
    brand: {
      id: brand.id, name: brand.name,
      category: brand.cat || deep?.business?.category || full?.category || '',
      location: brand.loc || deep?.business?.city || full?.location || '',
      instagram: brand.ig || deep?.social_media?.instagram_handle || '',
      footer,
      keywords: deep?.seo_keyword_bank || full?.keyword_bank || brand.kw || [],
      writing_direction: deep?.writing_direction || full?.caption_direction || {},
      profile: deep ? 'deep' : full ? 'full' : 'compact',
      context: memory.fullPack(brand),
      source: 'Saved profile; preserve its confirmed, historical, unknown and post-specific distinctions.',
    },
  });
  brandProfileCache.set(brand.id, { at: Date.now(), value: structuredClone(result) });
  return result;
}
