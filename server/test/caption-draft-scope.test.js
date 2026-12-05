import test from 'node:test';
import assert from 'node:assert/strict';
import { captionBrandContext, selectedGroupBrand } from '../../src/stage2/captionDraftScope.js';
import { resolveBrand } from '../src/brand-memory/index.js';

test('a selected account group inherits its uniquely matched connected brand for caption context', () => {
  const selection = {
    type: 'existing_groups',
    groupId: 'tailor-group',
    groups: [{ id: 'tailor-group', name: 'Tailoring group', accountIds: ['fb-1', 'ig-1'] }],
  };
  const connectedBrands = [
    { key: 'facebook:fb-1', label: 'Ideal Tailors', map: { facebook: 'fb-1', instagram: 'ig-1' } },
    { key: 'facebook:fb-2', label: 'Another business', map: { facebook: 'fb-2' } },
  ];

  const brand = selectedGroupBrand(selection, connectedBrands);
  assert.equal(brand.label, 'Ideal Tailors');
  const context = captionBrandContext(selection, brand);
  assert.deepEqual(context, { brand: 'Ideal Tailors', brandId: '' });
  assert.equal(resolveBrand(context.brand, 20)?.brand.id, 'ideal_tailor');
});

test('a named group provides context when its accounts do not map to one connected brand', () => {
  const selection = {
    type: 'existing_groups',
    groupId: 'manual-group',
    groups: [{ id: 'manual-group', name: 'Ideal Tailor', accountIds: ['fb-1', 'ig-2'] }],
  };
  assert.equal(selectedGroupBrand(selection, [])?.label, 'Ideal Tailor');
});

test('ambiguous multi-group selections do not inherit a stale brand context', () => {
  const selection = {
    type: 'create_groups',
    groups: [
      { id: 'one', name: 'One', accountIds: ['fb-1'] },
      { id: 'two', name: 'Two', accountIds: ['ig-2'] },
    ],
    brandKey: 'stale-brand',
  };
  const brands = [
    { key: 'facebook:fb-1', label: 'Business One', map: { facebook: 'fb-1' } },
    { key: 'instagram:ig-2', label: 'Business Two', map: { instagram: 'ig-2' } },
  ];
  assert.equal(selectedGroupBrand(selection, brands), null);
  assert.deepEqual(captionBrandContext(selection, null), { brand: '', brandId: '' });
});

test('team brand IDs remain authoritative while group names are passed as labels', () => {
  const team = { type: 'existing_groups', teamWorkflow: true, brandKey: 'ideal_tailor', teamBrandLabel: 'Ideal Tailor' };
  assert.deepEqual(captionBrandContext(team, null), { brand: 'Ideal Tailor', brandId: 'ideal_tailor' });
});
