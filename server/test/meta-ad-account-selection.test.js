import test from 'node:test';
import assert from 'node:assert/strict';
import {
  requireSelectedMetaAdAccount,
  requireSelectedMetaAdset,
  validateMetaAdBudget,
} from '../src/meta-ad-account-selection.js';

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

test('validates daily budgets against account minimums and currency precision', () => {
  const account = { currency: 'INR', min_daily_budget: 20.5 };
  assert.equal(validateMetaAdBudget('20.567', account), 20.57);
  assert.throws(() => validateMetaAdBudget(20, account), /at least INR 21/);
  assert.throws(() => validateMetaAdBudget('Infinity', account), /greater than 0/);
  assert.throws(() => validateMetaAdBudget(1_000_001, account), /no more than/);
  assert.equal(validateMetaAdBudget('25.9', { currency: 'JPY' }), 26);
});

test('existing AdSet lookup requires exact ID and campaign ownership', () => {
  const adsets = [{ id: 'adset-1', campaign_id: 'campaign-1' }];
  assert.equal(requireSelectedMetaAdset(adsets, 'adset-1', 'campaign-1'), adsets[0]);
  assert.throws(() => requireSelectedMetaAdset(adsets, 'adset-2'), /not available/);
  assert.throws(() => requireSelectedMetaAdset(adsets, 'adset-1', 'campaign-2'), /does not belong/);
});
