function normalizeAdAccountId(id) {
  const value = String(id || '').trim();
  if (!value) return '';
  return value.startsWith('act_') ? value : `act_${value}`;
}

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
