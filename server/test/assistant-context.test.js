import test from 'node:test';
import assert from 'node:assert/strict';
import { formatWorkspaceBrief } from '../src/assistant-agent.js';

test('the per-turn workspace brief includes connected accounts and resolves group IDs to names', () => {
  const brief = formatWorkspaceBrief(
    {
      total: 2,
      accounts: [
        { id: 'connection-1', platform: 'instagram', name: 'Hair Match Salon', username: 'hairmatch' },
        { id: 'connection-2', platform: 'facebook', name: 'Hair Match Page' },
      ],
    },
    {
      groups: [{
        id: 'group-1',
        name: 'Hair Match',
        platforms: ['instagram', 'facebook'],
        accountIds: ['connection-1', 'connection-2'],
      }],
    },
  );

  assert.equal(brief.accounts.status, 'loaded');
  assert.equal(brief.accounts.total, 2);
  assert.equal(brief.accounts.items[0].username, 'hairmatch');
  assert.deepEqual(brief.account_groups.items[0].accounts, ['Hair Match Salon', 'Hair Match Page']);
});

test('the per-turn workspace brief reports unavailable data instead of implying an empty workspace', () => {
  const brief = formatWorkspaceBrief(
    { error: true, accounts: [], total: 0 },
    { error: true, groups: [] },
  );
  assert.equal(brief.accounts.status, 'unavailable');
  assert.equal(brief.account_groups.status, 'unavailable');
});

test('the workspace brief stays compact and marks truncated account lists', () => {
  const accounts = Array.from({ length: 65 }, (_, index) => ({
    id: `connection-${index}`,
    platform: 'instagram',
    name: `Account ${index}`,
    encrypted_tokens: 'must not be included',
  }));
  const brief = formatWorkspaceBrief({ total: 65, accounts }, { groups: [] });
  assert.equal(brief.accounts.total, 65);
  assert.equal(brief.accounts.items.length, 60);
  assert.equal(brief.accounts.truncated, true);
  assert.equal(JSON.stringify(brief).includes('encrypted_tokens'), false);
});
