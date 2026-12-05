// Comprehensive user context: gives the assistant full knowledge of the user's
// workspace, preferences, history, and brand data. Loaded once per turn and
// injected into the system prompt. Never includes tokens, secrets, or raw PII.

import { redactAssistantSecrets } from './meta-ads-assistant-context.js';

const MAX_ITEMS = 30;

function compact(item, keys) {
  return Object.fromEntries(keys.filter((k) => item?.[k] !== undefined).map((k) => [k, item[k]]));
}

export function formatUserContext({ profile, accounts, groups, brands, history, analytics, automations, metaAds, preferences }) {
  return redactAssistantSecrets({
    user: {
      name: String(profile?.name || profile?.display_name || '').slice(0, 100),
      email: String(profile?.email || '').slice(0, 100),
      timezone: String(preferences?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone),
      language: String(preferences?.language || 'en'),
      created_at: profile?.created_at || null,
    },
    connected_accounts: {
      total: Number(accounts?.total) || (accounts?.accounts || []).length,
      items: (accounts?.accounts || []).slice(0, MAX_ITEMS).map((a) => compact(a, ['id', 'platform', 'name', 'username'])),
      truncated: (accounts?.accounts || []).length > MAX_ITEMS,
    },
    account_groups: {
      items: (groups?.groups || []).slice(0, 15).map((g) => ({
        name: String(g.name || '').slice(0, 100),
        platforms: (g.platforms || []).slice(0, 8),
        account_count: (g.accountIds || []).length,
      })),
    },
    saved_brands: {
      total: Number(brands?.total) || (brands?.brands || []).length,
      items: (brands?.brands || []).slice(0, MAX_ITEMS).map((b) => compact(b, ['id', 'name', 'category', 'location'])),
    },
    recent_activity: {
      posts: (history?.posts || []).slice(0, 10).map((p) => compact(p, ['platform', 'status', 'scheduled_at', 'published_at', 'error'])),
      campaigns: (metaAds?.campaigns || []).slice(0, 10).map((c) => compact(c, ['id', 'name', 'status', 'objective', 'budget_amount', 'currency', 'start_time', 'end_time'])),
    },
    analytics_summary: analytics?.available ? {
      period: String(analytics.period || 'recent'),
      top_platform: analytics.top_platform || null,
      total_posts: Number(analytics.total_posts) || 0,
      note: 'Aggregated metrics only. Use dedicated analytics tools for detailed performance.',
    } : { status: 'unavailable' },
    automations: {
      instagram: (automations?.instagram || []).slice(0, 5).map((a) => compact(a, ['id', 'name', 'enabled'])),
      facebook: (automations?.facebook || []).slice(0, 5).map((a) => compact(a, ['id', 'name', 'enabled'])),
      google_business: (automations?.google_business || []).slice(0, 5).map((a) => compact(a, ['id', 'name', 'enabled'])),
    },
    meta_ads_state: metaAds?.connected ? {
      connected: true,
      ad_accounts: (metaAds.ad_accounts || []).slice(0, 10).map((a) => compact(a, ['id', 'name', 'currency', 'account_status_label', 'min_daily_budget', 'timezone_name'])),
      pages: (metaAds.pages || []).slice(0, 10).map((p) => compact(p, ['id', 'name', 'instagram_username'])),
      recent_campaigns: (metaAds.campaigns || []).slice(0, 10).map((c) => compact(c, ['id', 'name', 'status', 'objective', 'budget_amount', 'currency'])),
      note: 'Local campaign rows are not live delivery/spend/performance. Use live tools for current state.',
    } : { connected: false },
    workspace_conventions: {
      timezone: String(preferences?.timezone || 'Asia/Kolkata'),
      date_format: 'ISO-8601 with timezone',
      currency_note: 'Budgets are in the ad account currency. Never assume INR.',
      brand_note: 'When a brand is selected, use its complete saved profile for facts, voice, and compliance. Never invent offers, prices, results, or qualifications.',
      safety_note: 'Publishing, spending, and live changes always require explicit user confirmation. Duplication creates PAUSED copies.',
    },
  });
}

export function loadUserContextData({ executeTool, auth, port, metaMode }) {
  const safe = (promise, fallback) => promise.catch(() => fallback);
  return Promise.all([
    safe(executeTool('driftpost_list_accounts', {}, auth, port), { accounts: [], total: 0 }),
    safe(executeTool('driftpost_list_account_groups', {}, auth, port), { groups: [] }),
    safe(executeTool('driftpost_get_meta_ad_assets', {}, auth, port), metaMode ? { connected: false } : null),
  ]).then(([accounts, groups, metaAds]) => ({
    accounts,
    groups,
    metaAds,
  }));
}

export const USER_CONTEXT_RULES = [
  'USER CONTEXT: A compact workspace profile is loaded for every turn. Use it to understand the user\'s accounts, brands, preferences, and recent activity without asking for information already present.',
  'When the user refers to "my account", "my brand", "my campaign", or similar, resolve against the loaded context. If multiple candidates exist, ask one concise clarification.',
  'Respect the user\'s timezone and language preferences. Use ISO-8601 dates with timezone for all scheduling.',
  'The user\'s saved brands contain verified facts, voice guidelines, and compliance rules. Always use these instead of inventing details.',
  'Recent activity shows what the user has been working on. Use it for continuity, but always verify current state with live tools before making changes.',
].join('\n');
