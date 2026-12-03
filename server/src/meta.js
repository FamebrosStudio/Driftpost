import { mediaBlob } from './media-io.js';
// Meta (Facebook + Instagram) via Graph API. No X/Twitter anywhere in Driftpost.
const GRAPH = 'https://graph.facebook.com/v26.0';
// Keep ordinary Facebook/Page connection consent to the scopes needed for
// account discovery and publishing. Messaging/comment permissions are
// separately configured on Meta's Login for Business configuration used by
// Instagram, rather than being silently requested for every Facebook login.
// This does not bypass Meta app review: public users still need the app live
// and each requested permission approved for Advanced Access.
const REQUIRED_META_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'instagram_basic',
  'instagram_content_publish',
];
// Allow deployments to add optional scopes, but never let a stale/custom
// META_FB_SCOPES value accidentally remove the Page permissions needed for
// Page discovery, Page-token publishing, or linked Instagram publishing.
function facebookScopes() {
  return [...new Set([
  ...REQUIRED_META_SCOPES,
  ...(process.env.META_FB_SCOPES || '').split(',').map((s) => s.trim()).filter(Boolean),
  ])].join(',');
}

export async function subscribeInstagramWebhooks({ igUserId, pageId, accessToken, comments = true, messages = true, fetchImpl = fetch }) {
  const instagramId = String(igUserId || '').trim();
  const linkedPageId = String(pageId || '').trim();
  const token = String(accessToken || '').trim();
  if (!instagramId || !linkedPageId || !token) throw new Error('Reconnect the Instagram account before enabling Auto DM.');
  // Instagram account events and linked Page events use different fields.
  // Page subscriptions reject the Instagram-only "comments" field.
  const instagramFields = [...(comments ? ['comments'] : []), ...(messages ? ['messages'] : [])];
  if (!instagramFields.length) throw new Error('Enable a comment or message rule.');
  for (const [accountId, fields] of [
    [instagramId, instagramFields.join(',')],
    [linkedPageId, 'feed'],
  ]) {
    const body = new URLSearchParams({ subscribed_fields: fields, access_token: token });
    const response = await fetchImpl(`${GRAPH}/${encodeURIComponent(accountId)}/subscribed_apps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(12000),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.success !== true) {
      throw new Error(payload.error?.message || 'Meta did not subscribe this Instagram account to comment and message webhooks.');
    }
  }
  return { fields: instagramFields };
}

export async function subscribeFacebookWebhooks({ pageId, accessToken, comments, messages, fetchImpl = fetch }) {
  if (!pageId || !accessToken) throw new Error('Reconnect Facebook before enabling automation.');
  const fields = [...(comments ? ['feed'] : []), ...(messages ? ['messages', 'messaging_postbacks'] : [])];
  if (!fields.length) throw new Error('Enable a comment or message rule.');
  const response = await fetchImpl(`${GRAPH}/${encodeURIComponent(pageId)}/subscribed_apps`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ subscribed_fields: fields.join(','), access_token: accessToken }),
    signal: AbortSignal.timeout(12000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.success !== true) throw new Error(payload.error?.message || 'Meta did not subscribe this Facebook Page.');
  return { fields };
}

export async function sendInstagramPrivateReply({ pageId, commentId, message, accessToken, fetchImpl = fetch }) {
  if (!pageId || !commentId) throw new Error('Reconnect Instagram to restore the linked Page for private replies.');
  const response = await fetchImpl(`${GRAPH}/${encodeURIComponent(pageId)}/messages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient: { comment_id: String(commentId) }, message: { text: String(message).slice(0, 1000) }, access_token: accessToken }),
    signal: AbortSignal.timeout(12000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`private_reply failed: ${payload.error?.message || response.status}`);
  return payload;
}

export function metaAuthorizationUrl(state) {
  const p = new URLSearchParams({
    client_id: process.env.META_APP_ID,
    redirect_uri: process.env.META_REDIRECT_URI,
    response_type: 'code',
    scope: facebookScopes(),
    state,
  });
  return `https://www.facebook.com/v26.0/dialog/oauth?${p}`;
}

// Facebook Page analytics needs an explicit scope-based consent request.
// Business Login config IDs can override/limit the dialog's requested scopes,
// so Page reconnection deliberately uses standard OAuth and re-prompts for
// permissions the user previously declined. Instagram keeps its own config.
export function facebookAuthorizationUrl(state) {
  const url = new URL(metaAuthorizationUrl(state));
  url.searchParams.set('auth_type', 'rerequest');
  return url.toString();
}

export function metaBusinessLoginUrl(state, platform = 'instagram') {
  const p = new URLSearchParams({
    client_id: process.env.META_APP_ID,
    redirect_uri: process.env.META_REDIRECT_URI,
    config_id: platform === 'facebook' ? process.env.META_FB_CONFIG_ID : process.env.META_CONFIG_ID,
    response_type: 'code',
    state,
  });
  // Business Login configurations define the granted permission bundle, but
  // request Page access explicitly as well so a reconnect can refresh the
  // Page token with the permissions analytics needs.
  if (platform === 'facebook') p.set('scope', facebookScopes());
  return `https://www.facebook.com/v26.0/dialog/oauth?${p}`;
}

async function graphError(res, fallback, parsedBody) {
  const b = parsedBody || await res.json().catch(() => ({}));
  return new Error(b.error?.message || fallback);
}

export async function exchangeMetaCode(code) {
  const p = new URLSearchParams({
    client_id: process.env.META_APP_ID,
    client_secret: process.env.META_APP_SECRET,
    redirect_uri: process.env.META_REDIRECT_URI,
    code,
  });
  const res = await fetch(`${GRAPH}/oauth/access_token?${p}`, { signal: AbortSignal.timeout(30000) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Meta token exchange failed');
  return data; // { access_token, expires_in }
}

export async function longLivedToken(shortToken) {
  const p = new URLSearchParams({
    grant_type: 'fb_exchange_token',
    client_id: process.env.META_APP_ID,
    client_secret: process.env.META_APP_SECRET,
    fb_exchange_token: shortToken,
  });
  const res = await fetch(`${GRAPH}/oauth/access_token?${p}`, { signal: AbortSignal.timeout(30000) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Unable to extend Meta token');
  return data;
}

export async function getMetaPages(userToken, { includeInstagram = true, fetchImpl = fetch } = {}) {
  // 1) Personal assets.
  // 2) Business portfolio assets: /me/accounts can omit pages in a business
  //    portfolio. Walk both owned_pages and client_pages so agency-managed
  //    client pages are discoverable as well as pages owned by the portfolio.
  const auth = { headers: { Authorization: `Bearer ${userToken}` } };
  const all = [];
  let businessLookupError = '';
  const instagramFields = includeInstagram ? ',instagram_business_account{id,username}' : '';
  let url = `${GRAPH}/me/accounts?fields=id,name,tasks,access_token${instagramFields}&limit=100`;
  for (let i = 0; i < 5 && url; i++) {
    const res = await fetchImpl(url, { ...auth, signal: AbortSignal.timeout(30000) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || 'Unable to list Facebook Pages');
    all.push(...(data.data || []));
    url = data.paging?.next || null;
  }
  // /me/accounts already covers the Pages the person can directly manage.
  // Only walk Business Portfolios when it returns none; doing both on every
  // login multiplied Graph API calls and could trigger Meta's app rate limit.
  if (all.length) {
    const seen = new Set();
    return all.filter((page) => (seen.has(page.id) ? false : (seen.add(page.id), true)));
  }
  try {
    const bRes = await fetchImpl(`${GRAPH}/me/businesses?fields=id,name&limit=50`, { ...auth, signal: AbortSignal.timeout(30000) });
    const bData = await bRes.json();
    if (!bRes.ok) throw new Error(bData.error?.message || 'no-business-access');
    let pageDetailRequests = 0;
    for (const biz of (bData.data || []).slice(0, 5)) {
      for (const edge of ['owned_pages', 'client_pages']) {
        try {
          const pRes = await fetchImpl(`${GRAPH}/${biz.id}/${edge}?fields=id,name&limit=25`, { ...auth, signal: AbortSignal.timeout(30000) });
          const pData = await pRes.json();
          if (!pRes.ok) continue;
          for (const p of (pData.data || []).slice(0, 25)) {
            if (all.length >= 25) break;
            if (all.some((x) => x.id === p.id)) continue;
            // Portfolio edges do not include Page tokens. Bound individual
            // Page lookups to avoid turning a large agency portfolio into a
            // burst of hundreds of calls on a single OAuth callback.
            if (pageDetailRequests >= 10) break;
            pageDetailRequests += 1;
            try {
              const dRes = await fetchImpl(`${GRAPH}/${p.id}?fields=access_token${instagramFields}`, { ...auth, signal: AbortSignal.timeout(30000) });
              const d = await dRes.json();
              if (dRes.ok && d.access_token) {
                all.push({ id: p.id, name: p.name, access_token: d.access_token, instagram_business_account: d.instagram_business_account || null });
              }
            } catch { /* skip one page, keep the rest */ }
          }
        } catch { /* edge may be unavailable; keep other business assets */ }
      }
    }
  } catch (error) {
    businessLookupError = String(error?.message || '').slice(0, 220);
  }
  // De-duplicate by page id.
  const seen = new Set();
  const pages = all.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
  if (!pages.length && businessLookupError) {
    throw new Error(`Meta returned no Pages from your account, and Business Portfolio discovery failed: ${businessLookupError}. Confirm the selected Facebook profile has Page access and the required Page/Business permissions are approved.`);
  }
  return pages;
}

export function metaConnectionErrorMessage(error) {
  const message = String(error?.message || error || 'Meta connection failed.');
  if (/two.factor authentication|two.factor auth|\b2fa\b/i.test(message)) {
    return 'Meta requires two-factor authentication for the Facebook profile managing this Page. Turn it on in that profile, confirm the profile has Page access with the Create content task, then reconnect Facebook and Instagram in Driftpost. Reschedule failed posts afterward.';
  }
  if (/administrator, editor, or moderator|admin(?:istrator)? or editor|create.content task/i.test(message)) {
    return 'Meta says this Facebook profile cannot publish to the Page. Ask a Page owner to grant it Page access with the Create content task, then reconnect the affected Facebook Page and linked Instagram account in Driftpost. Reschedule failed posts afterward.';
  }
  if (/(?:#4\b|code\s*4\b|application request limit reached|rate limit)/i.test(message)) {
    return 'Meta temporarily rate-limited Page discovery. No account was saved. Wait 10–15 minutes before trying again, and avoid repeated retries; if it continues, Meta may need to raise the app’s request limit.';
  }
  if (/pages_read_engagement|pages_manage_metadata|pages_read_user_content|pages_manage_ads|pages_show_list|pages_messaging/i.test(message)
    && /permission|granted|impersonat|page/i.test(message)) {
    return 'Meta refused this action because the saved sign-in does not have Page access. In Meta Developers, make sure the Facebook Login (or Login for Business) configuration grants pages_show_list and pages_manage_posts (pages_read_engagement is also used), and that the app has Advanced Access for the users connecting. Then reconnect the Facebook Page and linked Instagram account in Driftpost; failed posts must be rescheduled after reconnecting.';
  }
  return message;
}

export async function publishFacebook({ pageId, pageToken, text, link, linkMeta, targeting, cta, unpublished, media, cover }) {
  // `url` lets Meta fetch large media from Storage/CDN itself, avoiding a
  // second 100-400 MB transfer through the API server. Keep multipart support
  // for legacy uploads and small cover images.
  if (media?.mimetype?.startsWith('video/')) {
    const form = new FormData();
    form.append('description', text || '');
    if (media.url) form.append('file_url', media.url);
    else form.append('source', await mediaBlob(media), media.originalname);
    if (cover?.path) form.append('thumb', await mediaBlob(cover), cover.originalname || 'cover.jpg');
    const res = await fetch(`${GRAPH}/${pageId}/videos?access_token=${encodeURIComponent(pageToken)}`, { method: 'POST', body: form, signal: AbortSignal.timeout(15 * 60 * 1000) });
    const data = await res.json();
    if (!res.ok) throw await graphError(res, 'Facebook video failed', data);
    return { id: data.id, url: `https://www.facebook.com/${pageId}/videos/${data.id}` };
  }
  if (media?.mimetype?.startsWith('image/')) {
    const form = new FormData();
    form.append('caption', text || '');
    if (media.url) form.append('url', media.url);
    else form.append('source', await mediaBlob(media), media.originalname);
    const res = await fetch(`${GRAPH}/${pageId}/photos?access_token=${encodeURIComponent(pageToken)}`, { method: 'POST', body: form, signal: AbortSignal.timeout(5 * 60 * 1000) });
    const data = await res.json();
    if (!res.ok) throw await graphError(res, 'Facebook photo failed', data);
    return { id: data.id, url: `https://www.facebook.com/photo.php?fbid=${data.id}` };
  }
  const feedBody = { message: text, access_token: pageToken };
  if (link) {
    feedBody.link = link;
    if (linkMeta?.name) feedBody.name = linkMeta.name;
    if (linkMeta?.caption) feedBody.caption = linkMeta.caption;
    if (linkMeta?.description) feedBody.description = linkMeta.description;
    if (linkMeta?.picture) feedBody.picture = linkMeta.picture;
    if (cta?.type) {
      feedBody.call_to_action = { type: cta.type, value: { link } };
    }
  }
  if (targeting?.age_min) feedBody.feed_targeting = { age_min: targeting.age_min };
  if (unpublished) feedBody.published = false;
  const res = await fetch(`${GRAPH}/${pageId}/feed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(feedBody),
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Facebook post failed');
  return { id: data.id, url: `https://www.facebook.com/${String(data.id).replace('_', '/posts/')}` };
}

export async function deleteFacebookPost({ postId, pageToken }) {
  const response = await fetch(`${GRAPH}/${encodeURIComponent(postId)}?access_token=${encodeURIComponent(pageToken)}`, { method: 'DELETE', signal: AbortSignal.timeout(30000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success !== true) {
    throw new Error(data.error?.message || 'Facebook could not delete this post. Check that the Page connection has permission and the post is still available.');
  }
  return true;
}

async function instagramPostUrl(mediaId, pageToken) {
  try {
    const response = await fetch(`${GRAPH}/${encodeURIComponent(mediaId)}?fields=permalink&access_token=${encodeURIComponent(pageToken)}`, { signal: AbortSignal.timeout(10000) });
    const data = await response.json();
    return response.ok && data.permalink ? data.permalink : 'https://www.instagram.com/';
  } catch {
    return 'https://www.instagram.com/';
  }
}

function isTransientInstagramError(err, httpStatus = 0, metaErr = null) {
  if (httpStatus >= 500 || httpStatus === 429 || httpStatus === 408) return true;
  const code = Number(metaErr?.code || 0);
  const subcode = Number(metaErr?.error_subcode || 0);
  if ([1, 2, 4, 17, 32, 9007].includes(code) || [2207001, 2207027, 2207051].includes(subcode)) return true;
  if (metaErr?.is_transient === true) return true;
  const msg = String(err?.message || metaErr?.message || '').toLowerCase();
  const name = String(err?.name || '').toLowerCase();
  return (
    name === 'timeouterror'
    || name === 'aborterror'
    || /timeout|timed out|aborted|fetch failed|econnreset|etimedout|socket hang up|network|media id is not available|temporarily unavailable/i.test(msg)
  );
}

async function waitForInstagramContainer({ id, pageToken, onStage, label = 'video' }) {
  const started = Date.now();
  const isPhoto = /photo|carousel/i.test(label);
  const deadline = isPhoto ? 5 * 60 * 1000 : 15 * 60 * 1000;
  let delay = isPhoto ? 900 : 1200;
  let consecutivePollFailures = 0;
  while (Date.now() - started < deadline) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    let response;
    let status = {};
    try {
      response = await fetch(`${GRAPH}/${id}?fields=status_code&access_token=${encodeURIComponent(pageToken)}`, {
        signal: AbortSignal.timeout(45_000),
      });
      status = await response.json().catch(() => ({}));
    } catch (err) {
      consecutivePollFailures += 1;
      if (isTransientInstagramError(err) && consecutivePollFailures < 8) {
        const seconds = Math.round((Date.now() - started) / 1000);
        if (onStage) onStage(`Instagram: waiting on ${label} status… ${seconds}s`);
        delay = Math.min(8000, Math.round(delay * 1.35));
        continue;
      }
      throw err;
    }
    if (!response.ok) {
      if (isTransientInstagramError(null, response.status, status.error) && consecutivePollFailures < 8) {
        consecutivePollFailures += 1;
        delay = Math.min(8000, Math.round(delay * 1.35));
        continue;
      }
      throw new Error(status.error?.message || `Could not check Instagram ${label} processing`);
    }
    consecutivePollFailures = 0;
    if (status.status_code === 'FINISHED' || status.status_code === 'PUBLISHED') return;
    if (status.status_code === 'ERROR') {
      const detail = status.error_message || status.error?.message || status.message || status.error_user_msg;
      throw new Error(detail
        ? `Instagram could not process this ${label}: ${String(detail).slice(0, 300)}`
        : `Instagram could not process this ${label}. The video may use an unsupported codec, frame rate, or dimensions.`);
    }
    if (status.status_code === 'EXPIRED') throw new Error(`Instagram ${label} processing expired; try posting again`);
    const seconds = Math.round((Date.now() - started) / 1000);
    if (onStage) onStage(`Instagram: processing ${label}… ${seconds}s`);
    // Poll fast initially for quick clips/photos, then back off gently up to 6s.
    delay = Math.min(6000, Math.round(delay * 1.35));
  }
  throw new Error(`Instagram is still processing this ${label} after ${Math.round(deadline / 60000)} minutes. Check the Instagram account before retrying.`);
}

export function buildInstagramUserTags(handles = []) {
  const clean = [...new Set((Array.isArray(handles) ? handles : [])
    .map((h) => String(h || '').trim().replace(/^@+/, ''))
    .filter(Boolean))].slice(0, 3);
  return clean.map((username, idx) => ({
    username,
    x: Number((0.25 + (idx * 0.25)).toFixed(2)),
    y: 0.5,
  }));
}

function appendMissingMentionsToCaption(caption = '', handles = []) {
  const base = String(caption || '').trim();
  const missing = [...new Set((Array.isArray(handles) ? handles : [])
    .map((h) => String(h || '').trim().replace(/^@+/, ''))
    .filter((h) => h && !new RegExp(`@${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9._])`, 'i').test(base)))];
  if (!missing.length) return base;
  const line = missing.map((h) => `@${h}`).join(' ');
  return base ? `${base}\n\n${line}` : line;
}

async function postInstagramContainer(igUserId, params) {
  const isVideo = Boolean(params?.video_url) || params?.media_type === 'REELS';
  const timeoutMs = isVideo ? 3 * 60 * 1000 : 90 * 1000;
  let lastError = 'Instagram container failed';
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const cRes = await fetch(`${GRAPH}/${igUserId}/media`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const container = await cRes.json().catch(() => ({}));
      if (cRes.ok && container?.id) return { ok: true, container };
      lastError = container?.error?.message || 'Instagram container failed';
      if (attempt < 3 && isTransientInstagramError(null, cRes.status, container?.error)) {
        await new Promise((r) => setTimeout(r, attempt * 2500));
        continue;
      }
      return { ok: false, error: lastError };
    } catch (err) {
      lastError = err?.message || 'Instagram container request failed';
      if (attempt < 3 && isTransientInstagramError(err)) {
        await new Promise((r) => setTimeout(r, attempt * 2500));
        continue;
      }
      return { ok: false, error: lastError };
    }
  }
  return { ok: false, error: lastError };
}

async function publishInstagramContainer({ igUserId, creationId, pageToken, label = 'Instagram publish' }) {
  let lastErr = `${label} failed`;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const pRes = await fetch(`${GRAPH}/${igUserId}/media_publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(2 * 60 * 1000),
        body: JSON.stringify({ creation_id: creationId, access_token: pageToken }),
      });
      const published = await pRes.json().catch(() => ({}));
      if (pRes.ok && published?.id) return published;
      lastErr = published?.error?.message || `${label} failed`;
      if (attempt < 3 && isTransientInstagramError(null, pRes.status, published?.error)) {
        await new Promise((r) => setTimeout(r, attempt * 3000));
        continue;
      }
      throw new Error(lastErr);
    } catch (err) {
      lastErr = err?.message || `${label} failed`;
      if (attempt < 3 && isTransientInstagramError(err)) {
        // Check if Meta already published the container right as our request timed out.
        try {
          const checkRes = await fetch(`${GRAPH}/${creationId}?fields=status_code&access_token=${encodeURIComponent(pageToken)}`, {
            signal: AbortSignal.timeout(20_000),
          });
          const check = await checkRes.json().catch(() => ({}));
          if (check?.status_code === 'PUBLISHED') {
            return { id: creationId };
          }
        } catch {
          // Ignore status check error and retry media_publish.
        }
        await new Promise((r) => setTimeout(r, attempt * 3000));
        continue;
      }
      throw new Error(lastErr);
    }
  }
  throw new Error(lastErr);
}

async function resolveAcceptedHandles(igUserId, baseParams, fieldName, candidates, valueBuilder) {
  if (!candidates.length) return { accepted: [], rejected: [], container: null };
  const fullAttempt = await postInstagramContainer(igUserId, { ...baseParams, [fieldName]: valueBuilder(candidates) });
  if (fullAttempt.ok) {
    return { accepted: candidates, rejected: [], container: fullAttempt.container };
  }
  if (candidates.length === 1) {
    return { accepted: [], rejected: [{ handle: candidates[0], error: fullAttempt.error }], container: null };
  }
  const accepted = [];
  const rejected = [];
  let lastSingleContainer = null;
  for (const handle of candidates) {
    const single = await postInstagramContainer(igUserId, { ...baseParams, [fieldName]: valueBuilder([handle]) });
    if (single.ok) {
      accepted.push(handle);
      lastSingleContainer = single.container;
    } else {
      rejected.push({ handle, error: single.error });
    }
  }
  return {
    accepted,
    rejected,
    container: accepted.length === 1 ? lastSingleContainer : null,
  };
}

async function createInstagramMediaContainer(igUserId, baseParams, handles = [], { allowUserTags = false, selfUsername = '' } = {}) {
  const selfLower = String(selfUsername || '').trim().replace(/^@+/, '').toLowerCase();
  const cleanHandles = [...new Set((Array.isArray(handles) ? handles : [])
    .map((h) => String(h || '').trim().replace(/^@+/, ''))
    .filter(Boolean))].slice(0, 3);
  if (!cleanHandles.length) {
    const res = await postInstagramContainer(igUserId, baseParams);
    if (!res.ok) throw new Error(res.error);
    return { container: res.container, appliedCollaborators: [], appliedUserTags: [], mentionedFallback: [], tagWarnings: [] };
  }

  const collabCandidates = cleanHandles.filter((h) => h.toLowerCase() !== selfLower);
  const tagCandidates = allowUserTags ? cleanHandles.filter((h) => h.toLowerCase() !== selfLower) : [];

  // Fast path: try all requested collaborators (and user_tags on single IMAGE) together.
  if (collabCandidates.length || tagCandidates.length) {
    const fastParams = {
      ...baseParams,
      ...(collabCandidates.length ? { collaborators: collabCandidates } : {}),
      ...(tagCandidates.length ? { user_tags: buildInstagramUserTags(tagCandidates) } : {}),
    };
    const fast = await postInstagramContainer(igUserId, fastParams);
    if (fast.ok) {
      const selfSkipped = cleanHandles.filter((h) => h.toLowerCase() === selfLower);
      const captionWithSelf = selfSkipped.length ? appendMissingMentionsToCaption(baseParams.caption, selfSkipped) : baseParams.caption;
      if (captionWithSelf !== baseParams.caption) {
        const withMention = await postInstagramContainer(igUserId, { ...fastParams, caption: captionWithSelf });
        if (withMention.ok) {
          return {
            container: withMention.container,
            appliedCollaborators: collabCandidates,
            appliedUserTags: tagCandidates,
            mentionedFallback: selfSkipped,
            tagWarnings: [],
          };
        }
      }
      return {
        container: fast.container,
        appliedCollaborators: collabCandidates,
        appliedUserTags: tagCandidates,
        mentionedFallback: [],
        tagWarnings: [],
      };
    }
  }

  // Granular fallback: test collaborators and user_tags independently & per-handle
  // so one personal/restricted account never drops the other valid accounts.
  const collabRes = await resolveAcceptedHandles(igUserId, baseParams, 'collaborators', collabCandidates, (list) => list);
  const tagRes = allowUserTags
    ? await resolveAcceptedHandles(igUserId, baseParams, 'user_tags', tagCandidates, buildInstagramUserTags)
    : { accepted: [], rejected: [], container: null };

  const appliedSet = new Set([...collabRes.accepted, ...tagRes.accepted].map((h) => h.toLowerCase()));
  const unapplied = cleanHandles.filter((h) => !appliedSet.has(h.toLowerCase()));
  const tagWarnings = [
    ...collabRes.rejected.map((r) => `@${r.handle} (collab): ${r.error}`),
    ...tagRes.rejected.map((r) => `@${r.handle} (tag): ${r.error}`),
  ];

  // If we don't need to modify the caption and already have an exact single-field container, reuse it.
  if (!unapplied.length && collabRes.accepted.length && !tagRes.accepted.length && collabRes.container) {
    return {
      container: collabRes.container,
      appliedCollaborators: collabRes.accepted,
      appliedUserTags: [],
      mentionedFallback: [],
      tagWarnings,
    };
  }
  if (!unapplied.length && tagRes.accepted.length && !collabRes.accepted.length && tagRes.container) {
    return {
      container: tagRes.container,
      appliedCollaborators: [],
      appliedUserTags: tagRes.accepted,
      mentionedFallback: [],
      tagWarnings,
    };
  }

  const updatedCaption = unapplied.length
    ? appendMissingMentionsToCaption(baseParams.caption, unapplied)
    : baseParams.caption;
  const finalParams = {
    ...baseParams,
    ...(updatedCaption !== undefined ? { caption: updatedCaption } : {}),
    ...(collabRes.accepted.length ? { collaborators: collabRes.accepted } : {}),
    ...(tagRes.accepted.length ? { user_tags: buildInstagramUserTags(tagRes.accepted) } : {}),
  };
  const finalRes = await postInstagramContainer(igUserId, finalParams);
  if (finalRes.ok) {
    return {
      container: finalRes.container,
      appliedCollaborators: collabRes.accepted,
      appliedUserTags: tagRes.accepted,
      mentionedFallback: unapplied,
      tagWarnings,
    };
  }

  // Last-resort clean container without collaborators/user_tags, keeping @mentions in caption.
  const bareRes = await postInstagramContainer(igUserId, {
    ...baseParams,
    ...(updatedCaption !== undefined ? { caption: updatedCaption } : {}),
  });
  if (!bareRes.ok) throw new Error(bareRes.error);
  return {
    container: bareRes.container,
    appliedCollaborators: [],
    appliedUserTags: [],
    mentionedFallback: cleanHandles,
    tagWarnings: [...tagWarnings, finalRes.error],
  };
}

export async function publishInstagram({ igUserId, pageToken, caption, alt, collabs, locationId, mediaUrl, isVideo, coverUrl, selfUsername = '', onStage }) {
  if (!mediaUrl) throw new Error('Instagram needs a photo or video. Attach media first.');
  const baseParams = {
    caption: caption || '',
    access_token: pageToken,
    ...(alt ? { accessibility_caption: String(alt).slice(0, 500) } : {}),
    ...(locationId ? { location_id: String(locationId) } : {}),
    ...(isVideo ? { media_type: 'REELS', video_url: mediaUrl, ...(coverUrl ? { cover_url: coverUrl } : {}) } : { image_url: mediaUrl }),
  };
  const { container, appliedCollaborators, appliedUserTags, mentionedFallback, tagWarnings } = await createInstagramMediaContainer(
    igUserId,
    baseParams,
    collabs,
    { allowUserTags: !isVideo, selfUsername },
  );
  // Instagram can accept container creation before the media is actually
  // ready to publish. Publishing immediately can fail with "Media ID is not
  // available" for photos as well as Reels, so wait for every container.
  await waitForInstagramContainer({ id: container.id, pageToken, onStage, label: isVideo ? 'video' : 'photo' });
  const published = await publishInstagramContainer({
    igUserId,
    creationId: container.id,
    pageToken,
    label: 'Instagram publish',
  });
  return {
    id: published.id,
    url: await instagramPostUrl(published.id, pageToken),
    appliedCollaborators,
    appliedUserTags,
    mentionedFallback,
    tagWarnings,
  };
}

// --- Instagram Story: single photo/video as a 24h story ---
// Meta flow mirrors reels: create a STORIES container, wait for processing
// when video, then media_publish. Stories need no caption hashtags.
export async function publishInstagramStory({ igUserId, pageToken, mediaUrl, isVideo, onStage }) {
  if (!mediaUrl) throw new Error('Attach a photo or video to post a story.');
  const created = await postInstagramContainer(igUserId, {
    media_type: 'STORIES',
    ...(isVideo ? { video_url: mediaUrl } : { image_url: mediaUrl }),
    access_token: pageToken,
  });
  if (!created.ok) throw new Error(created.error || 'Instagram story container failed');
  const { container } = created;
  await waitForInstagramContainer({ id: container.id, pageToken, onStage, label: isVideo ? 'story video' : 'story photo' });
  const published = await publishInstagramContainer({
    igUserId,
    creationId: container.id,
    pageToken,
    label: 'Instagram story publish',
  });
  return { id: published.id, url: await instagramPostUrl(published.id, pageToken) };
}

// --- Carousel: 2-10 photos (images only) as one Instagram carousel post ---
// Meta flow: create one child container per image (is_carousel_item=true),
// then a parent CAROUSEL container with children=[ids], then media_publish.
export async function publishInstagramCarousel({ igUserId, pageToken, caption, collabs, locationId, mediaUrls, selfUsername = '' }) {
  const urls = (mediaUrls || []).filter(Boolean);
  if (urls.length < 2) throw new Error('Carousel needs at least 2 photos');
  if (urls.length > 10) throw new Error('Carousel allows up to 10 photos');
  const selfLower = String(selfUsername || '').trim().replace(/^@+/, '').toLowerCase();
  const cleanHandles = [...new Set((Array.isArray(collabs) ? collabs : [])
    .map((h) => String(h || '').trim().replace(/^@+/, ''))
    .filter((h) => h && h.toLowerCase() !== selfLower))].slice(0, 3);
  let appliedChildTags = [];
  const childIds = await Promise.all(urls.map(async (url, index) => {
    const baseItemParams = { image_url: url, is_carousel_item: true, access_token: pageToken };
    let itemContainer = null;
    if (index === 0 && cleanHandles.length) {
      const tagRes = await resolveAcceptedHandles(igUserId, baseItemParams, 'user_tags', cleanHandles, buildInstagramUserTags);
      appliedChildTags = tagRes.accepted;
      if (tagRes.container) {
        itemContainer = tagRes.container;
      } else if (tagRes.accepted.length) {
        const tagged = await postInstagramContainer(igUserId, { ...baseItemParams, user_tags: buildInstagramUserTags(tagRes.accepted) });
        if (tagged.ok) itemContainer = tagged.container;
      }
    }
    if (!itemContainer) {
      const plain = await postInstagramContainer(igUserId, baseItemParams);
      if (!plain.ok) throw new Error(plain.error || 'Instagram carousel item failed');
      itemContainer = plain.container;
    }
    await waitForInstagramContainer({ id: itemContainer.id, pageToken, label: 'carousel photo' });
    return itemContainer.id;
  }));
  const baseParentParams = {
    media_type: 'CAROUSEL',
    children: childIds.join(','),
    caption: caption || '',
    access_token: pageToken,
    ...(locationId ? { location_id: String(locationId) } : {}),
  };
  const { container: parent, appliedCollaborators, mentionedFallback, tagWarnings } = await createInstagramMediaContainer(
    igUserId,
    baseParentParams,
    collabs,
    { allowUserTags: false, selfUsername },
  );
  await waitForInstagramContainer({ id: parent.id, pageToken, label: 'carousel' });
  const published = await publishInstagramContainer({
    igUserId,
    creationId: parent.id,
    pageToken,
    label: 'Instagram carousel publish',
  });
  return {
    id: published.id,
    url: await instagramPostUrl(published.id, pageToken),
    appliedCollaborators,
    appliedUserTags: appliedChildTags,
    mentionedFallback,
    tagWarnings,
  };
}

// --- Instagram account lookup (collaborators) ---
// Business Discovery is the only Meta API that resolves an Instagram account
// the user has NOT connected: GET /<connected ig id>?fields=
// business_discovery.username(<handle>){...} returns that account's public
// profile and its Instagram user ID, which is what the publishing API's
// `collaborators` parameter needs. Meta matches an EXACT handle — there is no
// prefix search — so the caller resolves whatever the user actually typed.
// Personal accounts, age-gated accounts and tokens without the extra
// permission are reported as a reason, never thrown: typing a handle by hand
// must keep working.
const IG_DISCOVERY_FIELDS = 'id,username,name,biography,followers_count,media_count,profile_picture_url';
const IG_HANDLE = /^[A-Za-z0-9._]{1,30}$/;
const IG_PERMISSION_HINT = /permission|scope|oauth|not authorized|access token|#10\b/i;
const discoveryCache = new Map();
const DISCOVERY_TTL_MS = 30 * 60 * 1000;
setInterval(() => {
  const now = Date.now();
  for (const [key, hit] of discoveryCache) {
    if (now - hit.at >= DISCOVERY_TTL_MS) discoveryCache.delete(key);
  }
}, 10 * 60 * 1000).unref();

export async function discoverInstagramAccount({ igUserId, pageToken, username }) {
  const handle = String(username || '').trim().replace(/^@+/, '');
  if (!handle || !IG_HANDLE.test(handle) || handle.startsWith('.') || handle.endsWith('.') || handle.includes('..')) {
    return { ok: false, reason: 'invalid' };
  }
  const cacheKey = `${igUserId}:${handle.toLowerCase()}`;
  const cached = discoveryCache.get(cacheKey);
  if (cached && Date.now() - cached.at < DISCOVERY_TTL_MS) return cached.value;
  const fields = `business_discovery.username(${handle}){${IG_DISCOVERY_FIELDS}}`;
  const url = `${GRAPH}/${encodeURIComponent(igUserId)}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(pageToken)}`;
  let value;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message = String(body?.error?.message || '');
      value = { ok: false, reason: IG_PERMISSION_HINT.test(message) ? 'permission' : 'unavailable', message };
    } else if (body?.business_discovery?.id) {
      const found = body.business_discovery;
      value = {
        ok: true,
        account: {
          platform_account_id: String(found.id),
          username: found.username || handle,
          name: found.name || '',
          biography: found.biography || '',
          followers_count: Number(found.followers_count || 0),
          media_count: Number(found.media_count || 0),
          profile_picture_url: found.profile_picture_url || '',
        },
      };
    } else {
      value = { ok: false, reason: 'not-found' };
    }
  } catch (e) {
    value = { ok: false, reason: 'unavailable', message: e?.message || '' };
  }
  // Cache only successful resolutions. Permission failures can become valid
  // immediately after a user updates Meta's Login for Business config and
  // reconnects; caching those failures makes the UI lie for the full TTL.
  if (value.ok) discoveryCache.set(cacheKey, { at: Date.now(), value });
  return value;
}

// The Instagram publishing API expects collaborator usernames, not the
// numeric IDs returned by Business Discovery. Resolve only to canonicalize a
// handle when possible; retain the user-entered username if discovery is not
// available so Meta can validate it during publishing.
export async function resolveInstagramCollaboratorUsernames({ igUserId, pageToken, handles }) {
  const list = [...new Set((handles || []).map((h) => String(h || '').trim().replace(/^@+/, '')).filter(Boolean))];
  const usernames = [];
  let needsPermission = false;
  for (const handle of list) {
    if (/^\d+$/.test(handle)) { usernames.push(handle); continue; }
    const found = await discoverInstagramAccount({ igUserId, pageToken, username: handle });
    if (found.ok) {
      usernames.push(String(found.account.username || handle).replace(/^@+/, ''));
      continue;
    }
    if (found.reason === 'permission') needsPermission = true;
    usernames.push(handle);
  }
  return { usernames, needsPermission };
}

// --- Facebook multi-photo: upload each as unpublished, then one feed post ---
// Prevents N separate timeline posts when a carousel is intended.
export async function publishFacebookCarousel({ pageId, pageToken, text, mediaList }) {
  const items = (mediaList || []).filter((m) => (m?.url || m?.path || m?.bytes) && String(m.mimetype || '').startsWith('image/'));
  if (items.length < 2) throw new Error('Carousel needs at least 2 photos');
  if (items.length > 20) throw new Error('Facebook carousel allows up to 20 photos');
  const attached = [];
  for (const m of items) {
    const form = new FormData();
    form.append('published', 'false');
    if (m.url) form.append('url', m.url);
    else form.append('source', await mediaBlob(m), m.originalname || 'photo.jpg');
    const res = await fetch(`${GRAPH}/${pageId}/photos?access_token=${encodeURIComponent(pageToken)}`, { method: 'POST', body: form, signal: AbortSignal.timeout(5 * 60 * 1000) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || 'Facebook photo upload failed');
    attached.push({ media_fbid: data.id });
  }
  const res = await fetch(`${GRAPH}/${pageId}/feed`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: text || '', attached_media: attached, access_token: pageToken }),
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Facebook carousel post failed');
  return { id: data.id, url: `https://www.facebook.com/${String(data.id).replace('_', '/posts/')}` };
}
