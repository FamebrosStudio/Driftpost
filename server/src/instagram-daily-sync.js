import { decryptJson } from './crypto.js';
import {
  buildContentHash, instagramContentType, istDateString, normalizeBrandKey,
  recordDailyBrandPost, resolveBrandForPublish,
} from './daily-posting.js';

const GRAPH = 'https://graph.facebook.com/v26.0';

// Direct-Instagram detection needs the Instagram Graph API media list:
// GET /{ig-user-id}/media — requires instagram_basic on a Business/Creator
// account linked to a Facebook Page (already the Driftpost Meta setup).
// Feed posts only; stories are never returned by /media.
export async function fetchInstagramMediaToday({ igUserId, accessToken, date, fetchImpl = fetch }) {
  const id = String(igUserId || '').trim(); const token = String(accessToken || '').trim();
  if (!id || !token || !date) return [];
  const out = []; let url = `${GRAPH}/${encodeURIComponent(id)}/media?${new URLSearchParams({
    fields: 'id,caption,permalink,timestamp,media_type,media_product_type', limit: '25', access_token: token,
  })}`;
  for (let page = 0; page < 2 && url; page += 1) {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(5000) });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload?.error?.message || 'Instagram media list failed');
    for (const item of payload.data || []) {
      // Newest-first: once we pass today's boundary, no later page can help.
      if (istDateString(item.timestamp) < date) { url = null; break; }
      if (istDateString(item.timestamp) !== date) continue;
      const contentType = instagramContentType(item.media_type, item.media_product_type);
      if (contentType === 'story') continue;
      out.push({
        external_id: String(item.id), url: item.permalink || null,
        caption: String(item.caption || ''), content_type: contentType,
        published_at: item.timestamp,
      });
    }
    url = payload?.paging?.next || null;
    if (url) { try { const u = new URL(url); u.searchParams.set('access_token', token); url = u.toString(); } catch { url = null; } }
  }
  return out;
}

export async function syncInstagramDailyForUser(supabase, userId, { date = istDateString(), accountGroups = [], fetchImpl = fetch } = {}) {
  const { data: connections, error } = await supabase.from('platform_connections')
    .select('id, platform_account_id, account_name, encrypted_tokens')
    .eq('user_id', userId).eq('platform', 'instagram');
  if (error) throw error;
  let checked = 0; let recorded = 0; const errors = [];
  for (const conn of connections || []) {
    try {
      const token = decryptJson(conn.encrypted_tokens)?.access_token || '';
      if (!token) continue;
      const media = await fetchInstagramMediaToday({ igUserId: conn.platform_account_id, accessToken: token, date, fetchImpl });
      checked += 1;
      const resolved = resolveBrandForPublish({ accountName: conn.account_name, connectionId: conn.id, accountGroups });
      for (const item of media) {
        await recordDailyBrandPost(supabase, {
          userId, brandKey: resolved.brandKey, brandName: resolved.brandName,
          platform: 'instagram', contentType: item.content_type, accountName: conn.account_name,
          connectionId: conn.id, url: item.url, caption: item.caption,
          contentHash: buildContentHash({ caption: item.caption }), source: 'direct',
          date, externalId: item.external_id,
        });
        recorded += 1;
      }
    } catch (e) { errors.push(String(e?.message || e).slice(0, 160)); }
  }
  return { date, checked, recorded, errors };
}

export { normalizeBrandKey };
