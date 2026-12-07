import crypto from 'node:crypto';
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
  const compact = (value) => normalized(value).replace(/ /g, '');
  const exact = rows.filter((item) => normalized(item.name) === query || compact(item.name) === compact(query) || (item.instagram_username && compact(item.instagram_username) === compact(query)));
  if (exact.length === 1) return { selected: exact[0], status: 'resolved', candidates: exact };
  const terms = query.split(' ');
  const ranked = rows.map((item) => {
    const tokens = new Set(normalized(item.name).split(' '));
    return { ...item, name_match_score: terms.filter((term) => tokens.has(term)).length / terms.length };
  }).filter((item) => item.name_match_score > 0).sort((a, b) => b.name_match_score - a.name_match_score).slice(0, 8);
  return { selected: null, status: exact.length > 1 ? 'ambiguous' : ranked.length ? 'confirm_candidate' : 'not_returned', candidates: exact.length ? exact : ranked };
}

export function buildMetaAdSetupPlan(args, inventory) {
  const confirmedPage = inventory?.page?.selected;
  const confirmedAccount = inventory?.account?.selected;
  const confirmedCampaign = inventory?.campaign?.selected;
  const chosenName = String(args.confirmed_page_name || '').trim().toLowerCase();
  const matchesChosen = confirmedPage && chosenName && (
    String(confirmedPage.name || '').toLowerCase() === chosenName
    || String(confirmedPage.instagram_username || '').toLowerCase().replace(/^@/, '') === chosenName.replace(/^@/, '')
  );
  const setupId = `setup_${crypto.createHash('sha256').update(JSON.stringify([
    confirmedAccount?.id, confirmedPage?.id, confirmedCampaign?.id,
    String(args.destination || ''), String(args.location || ''),
  ])).digest('hex').slice(0, 16)}`;
  return {
    setup_id: setupId,
    resolved: {
      ad_account: confirmedAccount ? { id: confirmedAccount.id, name: confirmedAccount.name } : null,
      campaign: confirmedCampaign ? { id: confirmedCampaign.id, name: confirmedCampaign.name, status: confirmedCampaign.status } : null,
      page: confirmedPage ? {
        id: confirmedPage.id, name: confirmedPage.name,
        instagram_username: confirmedPage.instagram_username, previously_confirmed: Boolean(matchesChosen),
      } : null,
    },
    creative_choice: args.existing_media_url ? {
      url: args.existing_media_url,
      status: inventory?.media?.status || 'unverified',
      eligible_for_selected_page: inventory?.media?.status === 'verified' || inventory?.media?.status === 'resolved',
    } : null,
    delivery: {
      destination: args.destination || 'inherit from campaign',
      location: args.location || 'inherit from campaign',
      objective: args.objective || confirmedCampaign?.objective || 'inherit from campaign',
    },
    publish_state: 'This plan creates a new PAUSED AdSet review. It does not use the existing AdSet and does not change the existing campaign.',
    unresolved: !confirmedAccount || !confirmedCampaign || !confirmedPage || Boolean(args.existing_media_url && !['verified', 'resolved'].includes(inventory?.media?.status)),
    next_action: confirmedAccount && confirmedCampaign && confirmedPage
      ? args.existing_media_url && !['verified', 'resolved'].includes(inventory?.media?.status)
        ? 'Keep this resolved setup. Ask only for partnership permission or original media; never restart Page/account/campaign matching.'
        : 'Prepare the new AdSet review with this exact setup. Do not ask again for account, campaign, Page or already chosen delivery.'
      : 'Resolve only the missing IDs above. Do not change any verified selection.',
  };
}
export async function resolveMetaAdSetup(args, request) {
  const connection = args.connection_id ? `?connection_id=${encodeURIComponent(args.connection_id)}` : '';
  const assets = await request(`/api/automations/meta-ads${connection}`);
  const fields = (rows, keys) => (Array.isArray(rows) ? rows : []).map((row) => Object.fromEntries(keys.filter((key) => row[key] !== undefined).map((key) => [key, row[key]])));
  const accounts = fields(assets.ad_accounts, ['id', 'name', 'currency', 'min_daily_budget', 'timezone_name', 'account_status', 'business_id']);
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
    if (account.selected?.business_id) query.set('business_id', account.selected.business_id);
    if (args.connection_id) query.set('connection_id', args.connection_id);
    media = await request(`/api/automations/meta-ads/media-check?${query}`);
  }
  const missing = [
    ...(!account.selected ? ['Choose/confirm the ad account from account candidates.'] : []),
    ...(!page.selected ? [args.page_name ? `The exact Page "${args.page_name}" was not returned in the accessible Page inventory (${pages.length} Pages checked).${page.candidates[0] ? ` Closest unverified candidate: ${page.candidates[0].name}. Do not substitute it.` : ''} Ask for the exact Page name/ID or a reconnect granting access to that Page.` : 'Choose/confirm a Facebook Page separately. An ad account name is not a Page name.'] : []),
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
