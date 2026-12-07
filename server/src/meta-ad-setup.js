// Resolve separate asset types from verified inventories. Names never prove that
// an ad account, Facebook Page and creative owner are the same identity.
const normalized = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export function resolveMetaSetupAsset(items, { id, name } = {}) {
  const rows = Array.isArray(items) ? items : [];
  if (id) {
    const selected = rows.find((item) => String(item.id) === String(id));
    return { selected: selected || null, status: selected ? 'resolved' : 'not_returned', candidates: rows.slice(0, 12) };
  }
  const query = normalized(name);
  if (!query) return { selected: null, status: 'choose', candidates: rows.slice(0, 12) };
  const exact = rows.filter((item) => normalized(item.name) === query);
  if (exact.length === 1) return { selected: exact[0], status: 'resolved', candidates: exact };
  const terms = query.split(' ');
  const ranked = rows.map((item) => {
    const tokens = new Set(normalized(item.name).split(' '));
    return { ...item, name_match_score: terms.filter((term) => tokens.has(term)).length / terms.length };
  }).filter((item) => item.name_match_score > 0).sort((a, b) => b.name_match_score - a.name_match_score).slice(0, 8);
  return { selected: null, status: exact.length > 1 ? 'ambiguous' : ranked.length ? 'confirm_candidate' : 'not_returned', candidates: exact.length ? exact : ranked };
}

export async function resolveMetaAdSetup(args, request) {
  const connection = args.connection_id ? `?connection_id=${encodeURIComponent(args.connection_id)}` : '';
  const assets = await request(`/api/automations/meta-ads${connection}`);
  const fields = (rows, keys) => (Array.isArray(rows) ? rows : []).map((row) => Object.fromEntries(keys.filter((key) => row[key] !== undefined).map((key) => [key, row[key]])));
  const accounts = fields(assets.ad_accounts, ['id', 'name', 'currency', 'min_daily_budget', 'timezone_name', 'account_status']);
  const pages = fields(assets.pages, ['id', 'name', 'instagram_actor_id', 'instagram_username', 'whatsapp_number']);
  const account = resolveMetaSetupAsset(accounts, { id: args.ad_account_id, name: args.ad_account_name });
  const page = resolveMetaSetupAsset(pages, { id: args.page_id, name: args.page_name });
  let campaign = null;
  if (account.selected && (args.campaign_id || args.campaign_name)) {
    const query = new URLSearchParams({ ad_account_id: account.selected.id });
    if (args.connection_id) query.set('connection_id', args.connection_id);
    const live = await request(`/api/automations/meta-ads/campaigns?${query}`);
    campaign = resolveMetaSetupAsset(live.campaigns, { id: args.campaign_id, name: args.campaign_name });
  }
  let media = { status: args.existing_media_url ? 'page_required' : 'not_supplied' };
  if (page.selected && args.existing_media_url) {
    const query = new URLSearchParams({ page_id: page.selected.id, url: args.existing_media_url });
    if (args.connection_id) query.set('connection_id', args.connection_id);
    media = await request(`/api/automations/meta-ads/media-check?${query}`);
  }
  const missing = [
    ...(!account.selected ? ['Choose/confirm the ad account from account candidates.'] : []),
    ...(!page.selected ? ['Choose/confirm a Facebook Page separately. An ad account name is not a Page name.'] : []),
    ...(campaign && !campaign.selected ? ['Confirm the existing campaign candidate.'] : []),
    ...(args.existing_media_url && !['verified', 'resolved'].includes(media.status) ? ['Use creative verified for the chosen Page, or upload your own original media.'] : []),
  ];
  return {
    account, page, campaign, media, missing,
    inventory_counts: { accounts: accounts.length, pages: pages.length, page_candidates_truncated: pages.length > page.candidates.length },
    identity_ready: missing.length === 0,
    inventory_incomplete: Boolean(assets.assets_incomplete || assets.asset_error),
    selected_connection_id: assets.selected_connection_id,
    next_step: missing.length ? 'Resolve only these identity/creative blockers; retain all earlier budget, destination, audience and schedule choices.'
      : 'Identity and creative checks passed. Use the campaign objective, gather any missing delivery inputs, and prepare a review draft. Nothing is published by this check.',
    note: 'Account, Page, parent campaign and creative ownership are separate. Never switch a user-selected identity to fit a Reel. A paused parent remains paused unless separately approved.',
  };
}
