import test from 'node:test';
import assert from 'node:assert/strict';
import { requireSelectedMetaAdAccount } from '../src/meta-ad-account-selection.js';

const accounts = [
  { id: 'act_personal', name: 'Personal', account_status: 1, has_funding: true },
  { id: 'business', name: 'Business', account_status: 1, has_funding: true },
];

test('uses the exact selected account instead of preferring another funded account', () => {
  assert.equal(requireSelectedMetaAdAccount(accounts, 'business').id, 'business');
  assert.equal(requireSelectedMetaAdAccount(accounts, 'act_business').id, 'business');
});

test('does not silently fall back if the selected account is missing or inactive', () => {
  assert.throws(() => requireSelectedMetaAdAccount(accounts, 'other'), /not available/);
  assert.throws(() => requireSelectedMetaAdAccount([{ id: 'act_paused', name: 'Paused', account_status: 2 }], 'act_paused'), /not active/);
});
