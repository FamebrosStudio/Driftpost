import test from 'node:test';
import assert from 'node:assert/strict';
import { namedCaptionBrands, resolveCaptionBrandContext } from '../src/caption-brand-context.js';
import { loadBrands } from '../src/brand-memory/index.js';
import { captionBrandContext } from '../../src/stage2/captionDraftScope.js';

test('team workflow captions use the exact Feed It brand ID and label', () => {
  assert.deepEqual(captionBrandContext({
    teamWorkflow: true,
    type: 'existing_groups',
    brandKey: 'custom_fed_brand',
    teamBrandLabel: 'Custom Fed Brand',
  }), { brand: 'Custom Fed Brand', brandId: 'custom_fed_brand' });
});

test('ordinary common-brand captions keep the account label without treating it as a profile ID', () => {
  assert.deepEqual(captionBrandContext(
    { teamWorkflow: false, type: 'common_brand' },
    { key: 'instagram:account-1', label: 'Connected Business' },
  ), { brand: 'Connected Business', brandId: '' });
});

test('authorized team brand-only briefs load the saved profile without a Stage 1 label', () => {
  for (const brief of ['reshine clinic', 'Re.Shine Skin Clinic', '@re.shineskinclinic']) {
    const result = resolveCaptionBrandContext({ allowPrivateBrandData: true, brief });
    assert.equal(result.brand?.id, 'reshine_clinic', brief);
    assert.equal(result.source, 'brief');
  }
});

test('each saved brand name resolves its own profile for an authorized brand-only brief', () => {
  for (const brand of loadBrands()) {
    const result = resolveCaptionBrandContext({ allowPrivateBrandData: true, brief: brand.name });
    assert.equal(result.brand?.id, brand.id, brand.name);
  }
});

test('unauthorized briefs and client-supplied brand IDs cannot load private profiles', () => {
  assert.deepEqual(resolveCaptionBrandContext({ brief: 'reshine clinic', brandId: 'reshine_clinic', brand: 'Reshine Clinic' }),
    { brand: null, source: 'unbranded' });
});

test('explicit brand choice is authoritative and an invalid ID never falls back', () => {
  assert.equal(resolveCaptionBrandContext({
    allowPrivateBrandData: true, brandId: 'reshine_clinic', brief: 'Ideal Tailors',
  }).brand?.id, 'reshine_clinic');
  assert.throws(() => resolveCaptionBrandContext({
    allowPrivateBrandData: true, brandId: 'missing-profile', brand: 'Reshine Clinic',
  }), /no longer available/);
  for (const brandId of ['a/b', '../reshine_clinic', 'Reshine Clinic']) {
    assert.throws(() => resolveCaptionBrandContext({
      allowPrivateBrandData: true, brandId, brand: 'Reshine Clinic',
    }), /no longer available/);
  }
});

test('category-only, partial-word and ambiguous briefs do not silently pick a client', () => {
  const brands = [
    { id: 'a', name: 'Reshine Clinic', aliases: ['Re.Shine Skin Clinic'] },
    { id: 'b', name: 'Other Clinic', aliases: [] },
  ];
  assert.deepEqual(namedCaptionBrands('skin clinic', brands), []);
  assert.deepEqual(namedCaptionBrands('Reshine Clinicside opening', brands), []);
  assert.equal(namedCaptionBrands('Introduce Reshine Clinic today', brands)[0]?.id, 'a');
  assert.throws(() => resolveCaptionBrandContext({
    allowPrivateBrandData: true, brief: 'Reshine Clinic and Hair Match Salon',
  }), /multiple saved brands/);
});

test('a longer complete brand identity does not match a second shorter business name inside it', () => {
  const matches = namedCaptionBrands('Shree Mahalaxmi Jewellers', [
    { id: 'shree', name: 'Shree Mahalaxmi Jewellers' },
    { id: 'other', name: 'Mahalaxmi Jewellers' },
  ]);
  assert.deepEqual(matches.map((brand) => brand.id), ['shree']);
});
