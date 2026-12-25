import { decryptJson } from './crypto.js';
import { validAccessToken } from './youtube-upload.js';
import { fetchInstagramMediaToday } from './instagram-daily-sync.js';
import {
  buildContentHash, istDateString, normalizeDailyPlatform, recordDailyBrandPost, resolveBrandForPublish,
} from './daily-posting.js';

const GRAPH = 'https://graph.facebook.com/v26.0';
const timeout = (ms = 5000) => ({ signal: AbortSignal.timeout(ms) });

// Each fetcher returns IST-today feed posts: {external_id, url, caption, content_type}.
export async function fetchYouTubeUploadsToday({ channelId, accessToken, date, fetchImpl = fetch }) {
  if (!channelId || !accessToken || !date) return [];
  const url = `https://www.googleapis.com/youtube/v3/search?${new URLSearchParams({
    part: 'snippet', channelId, type: 'video', order: 'date', maxResults: '50', access_token: accessToken,
  })}`;
  const res = await fetchImpl(url, timeout());
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload?.error?.message || 'YouTube uploads fetch failed');
  return (payload.items || []).filter((v) => istDateString(v?.snippet?.publishedAt) === date)
    .map((v) => ({ external_id: v.id?.videoId || v.id, url: `https://www.youtube.com/watch?v=${v.id?.videoId || v.id}`,
      caption: v.snippet?.title || '', content_type: 'video' }));
}

export async function fetchFacebookPostsToday({ pageId, accessToken, date, fetchImpl = fetch }) {
  if (!pageId || !accessToken || !date) return [];
  const url = `${GRAPH}/${encodeURIComponent(pageId)}/posts?${new URLSearchParams({
    fields: 'id,permalink_url,message,created_time', limit: '25', access_token: accessToken,
  })}`;
  const res = await fetchImpl(url, timeout());
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload?.error?.message || 'Facebook posts fetch failed');
  return (payload.data || []).filter((p) => istDateString(p.created_time) === date)
    .map((p) => ({ external_id: p.id, url: p.permalink_url || null, caption: p.message || '', content_type: 'static' }));
}

export async function fetchXPostsToday({ userId, accessToken, date, fetchImpl = fetch }) {
  if (!userId || !accessToken || !date) return [];
  const url = `https://api.x.com/2/users/${encodeURIComponent(userId)}/tweets?${new URLSearchParams({
    max_results: '100', 'tweet.fields': 'created_at', expansions: 'attachments.media_keys', 'media.fields': 'type',
  })}`;
  const res = await fetchImpl(url, { ...timeout(), headers: { Authorization: `Bearer ${accessToken}` } });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload?.errors?.[0]?.detail || payload?.detail || 'X posts fetch failed');
  const media = new Map((payload.includes?.media || []).map((m) => [m.media_key, m.type]));
  return (payload.data || []).filter((t) => istDateString(t.created_at) === date)
    .map((t) => {
      const types = (t.attachments?.media_keys || []).map((k) => media.get(k));
      return { external_id: t.id, url: `https://x.com/i/status/${t.id}`, caption: t.text || '',
        content_type: types.includes('video') ? 'video' : types.includes('photo') ? 'photo' : 'static' };
    });
}

const FETCHERS = {
  instagram: (conn, tokens, date, fetchImpl) => fetchInstagramMediaToday({ igUserId: conn.platform_account_id, accessToken: tokens.access_token, date, fetchImpl }),
  youtube: (conn, tokens, date, fetchImpl) => fetchYouTubeUploadsToday({ channelId: conn.platform_account_id, accessToken: tokens.access_token, date, fetchImpl }),
  facebook: (conn, tokens, date, fetchImpl) => fetchFacebookPostsToday({ pageId: conn.platform_account_id, accessToken: tokens.access_token, date, fetchImpl }),
  x: (conn, tokens, date, fetchImpl) => fetchXPostsToday({ userId: conn.platform_account_id, accessToken: tokens.access_token, date, fetchImpl }),
};

export async function syncDailyForUser(supabase, userId, { date = istDateString(), accountGroups = [], fetchImpl = fetch } = {}) {
  const { data: connections, error } = await supabase.from('platform_connections')
    .select('id, platform, platform_account_id, account_name, encrypted_tokens, token_expires_at')
    .eq('user_id', userId).in('platform', Object.keys(FETCHERS));
  if (error) throw error;
  const results = await Promise.allSettled((connections || []).map(async (conn) => {
    const platform = normalizeDailyPlatform(conn.platform);
    const tokens = decryptJson(conn.encrypted_tokens) || {};
    if (platform === 'youtube' && tokens.refresh_token) {
      try { tokens.access_token = await validAccessToken(supabase, conn); } catch { /* fall through */ }
    }
    if (!tokens.access_token) return { platform, checked: 0, recorded: 0 };
    const media = await FETCHERS[platform](conn, tokens, date, fetchImpl);
    const resolved = resolveBrandForPublish({ accountName: conn.account_name, connectionId: conn.id, accountGroups });
    for (const item of media) {
      await recordDailyBrandPost(supabase, {
        userId, brandKey: resolved.brandKey, brandName: resolved.brandName,
        platform, contentType: item.content_type, accountName: conn.account_name,
        connectionId: conn.id, url: item.url, caption: item.caption,
        contentHash: buildContentHash({ caption: item.caption }), source: 'direct',
        date, externalId: String(item.external_id),
      });
    }
    return { platform, checked: 1, recorded: media.length };
  }));
  let checked = 0; let recorded = 0; const byPlatform = {}; const errors = [];
  results.forEach((r, i) => {
    const platform = normalizeDailyPlatform((connections || [])[i]?.platform);
    if (r.status === 'fulfilled') { checked += r.value.checked; recorded += r.value.recorded; byPlatform[platform] = (byPlatform[platform] || 0) + r.value.recorded; }
    else errors.push(`${platform}: ${String(r.reason?.message || r.reason).slice(0, 120)}`);
  });
  return { date, checked, recorded, by_platform: byPlatform, errors };
}
