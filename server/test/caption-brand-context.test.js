import test from 'node:test';
import assert from 'node:assert/strict';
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

