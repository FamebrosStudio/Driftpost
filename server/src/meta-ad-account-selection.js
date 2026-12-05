function normalizeAdAccountId(id) {
  const value = String(id || '').trim();
  if (!value) return '';
  return value.startsWith('act_') ? value : `act_${value}`;
}

const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'HUF', 'JPY', 'KMF', 'KRW', 'MGA',
  'PYG', 'RWF', 'TWD', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF',
]);

export function requireSelectedMetaAdAccount(accounts, selectedId) {
  const normalizedId = normalizeAdAccountId(selectedId);
  if (!normalizedId) throw new Error('Select a Meta Ad Account before preparing the campaign.');
  const account = (Array.isArray(accounts) ? accounts : [])
    .find((item) => normalizeAdAccountId(item?.id) === normalizedId);
  if (!account) {
    throw new Error('The selected Meta Ad Account is not available to this connection. Refresh the account list and select an available account.');
  }
  if (Number(account.account_status) !== 1) {
    throw new Error(`The selected Meta Ad Account "${account.name || normalizedId}" is not active. Choose an active account in Meta Ads Manager.`);
  }
  return account;
}

export function validateMetaAdBudget(value, account, maxAmount = 1_000_000) {
  const amount = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isFinite(amount) || amount <= 0 || amount > maxAmount) {
    throw new Error(`Daily budget must be greater than 0 and no more than ${maxAmount} in the account currency.`);
  }

  const currency = String(account?.currency || 'INR').toUpperCase();
  const multiplier = ZERO_DECIMAL_CURRENCIES.has(currency) ? 1 : 100;
  const normalized = Math.round(amount * multiplier) / multiplier;
  const minimum = Number(account?.min_daily_budget);
  if (Number.isFinite(minimum) && minimum > 0 && normalized < minimum) {
    throw new Error(`Daily budget must be at least ${currency} ${Math.ceil(minimum)} for this Ad Account.`);
  }
  if (normalized <= 0) {
    throw new Error(`Daily budget is below the minimum billable amount for ${currency}.`);
  }
  return normalized;
}

export function requireSelectedMetaAdset(adsets, selectedId, campaignId = '') {
  const id = String(selectedId || '').trim();
  if (!id) throw new Error('Select an existing Meta AdSet first.');
  const adset = (Array.isArray(adsets) ? adsets : []).find((item) => String(item?.id || '') === id);
  if (!adset) {
    throw new Error('The selected Meta AdSet is not available in this Ad Account. Refresh the list and select an available AdSet.');
  }
  if (campaignId && String(adset.campaign_id || '') !== String(campaignId)) {
    throw new Error('The selected Meta AdSet does not belong to the selected campaign.');
  }
  return adset;
}
