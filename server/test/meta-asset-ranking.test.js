import test from 'node:test';
import assert from 'node:assert/strict';
import { rankMetaAssetCandidates } from '../src/mcp-server.js';

test('brand asset search ranks the full list and labels a name-only salon match as weak', () => {
  const assets = [
    ...Array.from({ length: 36 }, (_, index) => ({ id: `act_${index}`, name: `Unrelated ${index}` })),
    { id: 'act_mirror', name: 'Mirror Salon' },
  ];
  const results = rankMetaAssetCandidates(assets, 'Hair Match Salon');
  assert.equal(results[0].id, 'act_mirror');
  assert.equal(results[0].match_score, 0.33);
  assert.equal(results[0].match_strength, 'weak');
});

test('brand asset search prioritizes an exact match over a generic shared word', () => {
  const results = rankMetaAssetCandidates([
    { id: 'act_mirror', name: 'Mirror Salon' },
    { id: 'act_hair_match', name: 'Hair Match Salon' },
  ], 'Hair Match Salon');
  assert.equal(results[0].id, 'act_hair_match');
  assert.equal(results[0].match_strength, 'exact');
});
