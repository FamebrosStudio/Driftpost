import test from 'node:test';
import assert from 'node:assert/strict';
import { groupAccountsLocally, suggestBrandGroups } from '../src/smart-brand-grouping.js';

test('groupAccountsLocally merges same-brand accounts with slightly different platform names', () => {
  const { matchedGroups } = groupAccountsLocally([
    { id: 'ig-1', platform: 'instagram', account_name: '@_thecreamylayer_' },
    { id: 'fb-1', platform: 'facebook', account_name: 'The Creamy Layer Mulund' },
    { id: 'yt-1', platform: 'youtube', account_name: 'Hair Match Salon' },
    { id: 'ig-2', platform: 'instagram', account_name: '@hairmatchsalon' },
  ]);
  assert.equal(matchedGroups.length, 2);
  const creamy = matchedGroups.find((g) => /creamy/i.test(g.name));
  assert.deepEqual(creamy.accountIds.sort(), ['fb-1', 'ig-1']);
  const hairMatch = matchedGroups.find((g) => /hair match/i.test(g.name));
  assert.deepEqual(hairMatch.accountIds.sort(), ['ig-2', 'yt-1']);
});

test('suggestBrandGroups uses AI only for ambiguous ungrouped accounts and validates IDs', async () => {
  const connections = [
    { id: 'ig-a', platform: 'instagram', account_name: '@velvetlounge_official' },
    { id: 'fb-a', platform: 'facebook', account_name: 'Velvet Beauty & Hair Studio' },
  ];
  const mockFetch = async () => new Response(JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          groups: [{ name: 'Velvet Lounge Salon', account_ids: ['ig-a', 'fb-a', 'fake-hallucinated-id'] }],
        }),
      },
    }],
  }), { status: 200 });

  const result = await suggestBrandGroups({
    connections,
    env: { OPENAI_API_KEY: 'test-key' },
    fetchImpl: mockFetch,
  });
  assert.equal(result.ai_used, true);
  assert.equal(result.groups.length, 1);
  assert.deepEqual(result.groups[0].accountIds, ['ig-a', 'fb-a']);
  assert.equal(result.groups[0].name, 'Velvet Lounge Salon');
});
