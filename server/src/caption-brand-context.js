import { canonicalBrandKey, getBrandById, isSameBrand, loadBrands, resolveBrand } from './brand-memory/index.js';

// Only called with server-verified private-profile access. A full identity in a
// brief is useful team context, not authorization and never a new memory entry.
// No token-overlap/fuzzy matches here: "skin clinic" must not pick a client.
export function namedCaptionBrands(brief, brands = loadBrands()) {
  const text = canonicalBrandKey(brief);
  if (!text) return [];
  const padded = ` ${text} `;
  const mentions = brands.flatMap((brand) =>
    [brand.name, ...(brand.aliases || []), brand.ig].map(canonicalBrandKey)
      .filter((name) => name.length >= 4 && (text === name || name.split(' ').length >= 2))
      .flatMap((name) => {
        const matches = [];
        let start = padded.indexOf(` ${name} `);
        while (start >= 0) {
          matches.push({ brand, start, end: start + name.length + 2 });
          start = padded.indexOf(` ${name} `, start + 1);
        }
        return matches;
      }));
  // "Shree Mahalaxmi Jewellers" is not a mention of a second business named
  // "Mahalaxmi Jewellers". Prefer the complete identity at that exact span.
  const hits = mentions.filter((mention) => !mentions.some((other) =>
    other.start <= mention.start && other.end >= mention.end
      && other.end - other.start > mention.end - mention.start)).map(({ brand }) => brand);
  return hits.filter((brand, index) => !hits.slice(0, index).some((other) => isSameBrand(brand, other)));
}

export function resolveCaptionBrandContext({ allowPrivateBrandData = false, brandId = '', brand = '', brief = '' } = {}) {
  if (!allowPrivateBrandData) return { brand: null, source: 'unbranded' };
  const id = String(brandId || '').trim();
  const label = String(brand || '').trim();
  if (id) {
    const selected = getBrandById(id);
    if (!selected) throw new Error('The selected brand profile is no longer available. Reload the brand list and try again.');
    return { brand: selected, source: 'selection' };
  }
  if (label) {
    return { brand: resolveBrand(label, 20)?.brand || null, source: 'selection' };
  }
  const named = namedCaptionBrands(brief);
  if (named.length > 1) {
    throw new Error('This prompt names multiple saved brands. Select one brand/account group before generating captions.');
  }
  return { brand: named[0] || null, source: named.length ? 'brief' : 'unbranded' };
}
