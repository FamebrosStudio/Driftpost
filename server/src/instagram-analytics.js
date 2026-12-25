// Instagram Analytics & Content Recommendation Engine for DriftPost.
// Uses instagram_basic (always available) + optional instagram_manage_insights
// (gracefully degrades when not granted, never fails the dashboard).

const GRAPH = 'https://graph.facebook.com/v26.0';
const IST_TZ = 'Asia/Kolkata';

export function classifyInstagramFormat(item = {}) {
  const product = String(item.media_product_type || '').toUpperCase();
  const type = String(item.media_type || '').toUpperCase();
  if (product === 'STORIES') return 'story';
  if (product === 'REELS' || type === 'VIDEO') return 'reel';
  if (type === 'CAROUSEL_ALBUM') return 'carousel';
  return 'photo';
}

function safeNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function extractHook(caption = '') {
  const clean = String(caption || '').replace(/\r/g, '').trim();
  if (!clean) return '';
  const firstLine = clean.split('\n').map((s) => s.trim()).find(Boolean) || clean;
  return firstLine.replace(/#[\w\u0900-\u097F]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 110);
}

function extractHashtags(caption = '') {
  const matches = String(caption || '').match(/#[\w\u0900-\u097F]+/g) || [];
  return [...new Set(matches.map((h) => h.toLowerCase()))];
}

function istParts(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: IST_TZ, weekday: 'short' }).format(d);
  const hourStr = new Intl.DateTimeFormat('en-US', { timeZone: IST_TZ, hour: 'numeric', hour12: false }).format(d);
  const hour = Number.parseInt(hourStr, 10) % 24;
  return { weekday, hour };
}

function formatHourWindow(hour) {
  const h12 = (h) => {
    const mod = h % 12 || 12;
    return `${mod} ${h < 12 ? 'AM' : 'PM'}`;
  };
  return `${h12(hour)}–${h12((hour + 2) % 24)} IST`;
}

export function analyzeInstagramPerformance({ profile = {}, posts = [], accountInsights = null, insightsGranted = false } = {}) {
  const followers = safeNum(profile.followers_count ?? profile.followers);
  const feedPosts = (Array.isArray(posts) ? posts : [])
    .filter((p) => classifyInstagramFormat(p) !== 'story')
    .map((p) => {
      const format = classifyInstagramFormat(p);
      const likes = safeNum(p.like_count ?? p.likes);
      const comments = safeNum(p.comments_count ?? p.comments);
      const saves = p.saved != null ? safeNum(p.saved) : null;
      const shares = p.shares != null ? safeNum(p.shares) : null;
      const reach = p.reach != null ? safeNum(p.reach) : null;
      const views = p.views != null ? safeNum(p.views) : null;
      const interactions = likes + comments + (saves || 0) + (shares || 0);
      const engagementRate = followers > 0 ? Number(((interactions / followers) * 100).toFixed(2)) : null;
      return {
        id: String(p.id || p.postId || ''),
        format,
        caption: String(p.caption || ''),
        hook: extractHook(p.caption || ''),
        hashtags: extractHashtags(p.caption || ''),
        permalink: String(p.permalink || p.url || ''),
        thumbnail_url: String(p.thumbnail_url || p.media_url || ''),
        timestamp: p.timestamp || (p.at ? new Date(p.at).toISOString() : ''),
        likes,
        comments,
        saves,
        shares,
        reach,
        views,
        interactions,
        engagement_rate: engagementRate,
      };
    });

  const totalPosts = feedPosts.length;
  const totalLikes = feedPosts.reduce((s, p) => s + p.likes, 0);
  const totalComments = feedPosts.reduce((s, p) => s + p.comments, 0);
  const totalInteractions = feedPosts.reduce((s, p) => s + p.interactions, 0);
  const avgInteractions = totalPosts ? Math.round(totalInteractions / totalPosts) : 0;
  const avgEngagementRate = (totalPosts && followers > 0)
    ? Number((((totalInteractions / totalPosts) / followers) * 100).toFixed(2))
    : null;

  const reachValues = feedPosts.map((p) => p.reach).filter((v) => v != null);
  const totalPostReach = reachValues.length ? reachValues.reduce((s, v) => s + v, 0) : null;
  const viewValues = feedPosts.map((p) => p.views).filter((v) => v != null);
  const totalPostViews = viewValues.length ? viewValues.reduce((s, v) => s + v, 0) : null;
  const saveValues = feedPosts.map((p) => p.saves).filter((v) => v != null);
  const totalSaves = saveValues.length ? saveValues.reduce((s, v) => s + v, 0) : null;
  const shareValues = feedPosts.map((p) => p.shares).filter((v) => v != null);
  const totalShares = shareValues.length ? shareValues.reduce((s, v) => s + v, 0) : null;

  // Format breakdown
  const formatBuckets = { reel: [], carousel: [], photo: [] };
  for (const p of feedPosts) {
    if (formatBuckets[p.format]) formatBuckets[p.format].push(p);
  }
  const formats = ['reel', 'carousel', 'photo'].map((key) => {
    const items = formatBuckets[key];
    const count = items.length;
    const sum = items.reduce((s, p) => s + p.interactions, 0);
    const avg = count ? Math.round(sum / count) : 0;
    const avgReach = items.some((p) => p.reach != null)
      ? Math.round(items.reduce((s, p) => s + (p.reach || 0), 0) / items.filter((p) => p.reach != null).length)
      : null;
    return {
      format: key,
      label: key === 'reel' ? 'Reels' : key === 'carousel' ? 'Carousels' : 'Photos',
      count,
      share_pct: totalPosts ? Math.round((count / totalPosts) * 100) : 0,
      avg_interactions: avg,
      avg_reach: avgReach,
    };
  });

  const bestFormat = [...formats].filter((f) => f.count > 0).sort((a, b) => b.avg_interactions - a.avg_interactions)[0] || null;
  const reelStat = formats.find((f) => f.format === 'reel');
  const nonReelItems = [...formatBuckets.carousel, ...formatBuckets.photo];
  const nonReelAvg = nonReelItems.length
    ? nonReelItems.reduce((s, p) => s + p.interactions, 0) / nonReelItems.length
    : 0;
  const reelLift = (reelStat?.count && nonReelAvg > 0)
    ? Number((reelStat.avg_interactions / nonReelAvg).toFixed(1))
    : null;

  // Best day & hour window (IST)
  const dayScores = new Map();
  const hourScores = new Map();
  for (const p of feedPosts) {
    const parts = istParts(p.timestamp);
    if (!parts) continue;
    const dPrev = dayScores.get(parts.weekday) || { sum: 0, count: 0 };
    dayScores.set(parts.weekday, { sum: dPrev.sum + p.interactions, count: dPrev.count + 1 });
    const hBucket = Math.floor(parts.hour / 2) * 2;
    const hPrev = hourScores.get(hBucket) || { sum: 0, count: 0 };
    hourScores.set(hBucket, { sum: hPrev.sum + p.interactions, count: hPrev.count + 1 });
  }
  const bestDay = [...dayScores.entries()]
    .map(([day, v]) => ({ day, avg: v.sum / v.count, count: v.count }))
    .sort((a, b) => b.avg - a.avg)[0] || null;
  const bestHour = [...hourScores.entries()]
    .map(([hour, v]) => ({ hour, window: formatHourWindow(hour), avg: v.sum / v.count, count: v.count }))
    .sort((a, b) => b.avg - a.avg)[0] || null;

  // Top hashtags by average interactions
  const tagMap = new Map();
  for (const p of feedPosts) {
    for (const tag of p.hashtags) {
      const prev = tagMap.get(tag) || { sum: 0, count: 0 };
      tagMap.set(tag, { sum: prev.sum + p.interactions, count: prev.count + 1 });
    }
  }
  const topHashtags = [...tagMap.entries()]
    .filter(([, v]) => v.count >= 2)
    .map(([tag, v]) => ({ tag, count: v.count, avg_interactions: Math.round(v.sum / v.count) }))
    .sort((a, b) => b.avg_interactions - a.avg_interactions)
    .slice(0, 5);

  const rankedPosts = [...feedPosts].sort((a, b) => b.interactions - a.interactions);
  const topVideos = rankedPosts.filter((p) => p.format === 'reel').slice(0, 6);
  const topPosts = rankedPosts.slice(0, 12);

  // What's Working insights (Claude-style concise bullets)
  const whatsWorking = [];
  if (bestFormat) {
    whatsWorking.push({
      title: `${bestFormat.label} lead engagement`,
      detail: `${bestFormat.label} average ${bestFormat.avg_interactions.toLocaleString()} interactions across ${bestFormat.count} post${bestFormat.count === 1 ? '' : 's'}${reelLift && bestFormat.format === 'reel' && reelLift >= 1.2 ? ` (${reelLift}× higher than static/carousels)` : ''}.`,
    });
  }
  if (bestDay && bestHour) {
    whatsWorking.push({
      title: `Peak audience window: ${bestDay.day} · ${bestHour.window}`,
      detail: `Posts published around ${bestHour.window} on ${bestDay.day} outperform your average (${Math.round(bestDay.avg).toLocaleString()} vs ${avgInteractions.toLocaleString()} avg interactions).`,
    });
  }
  if (topVideos[0]) {
    const mult = avgInteractions > 0 ? Number((topVideos[0].interactions / avgInteractions).toFixed(1)) : null;
    whatsWorking.push({
      title: 'Breakout Reel hook',
      detail: `“${topVideos[0].hook || 'Top Reel'}” drove ${topVideos[0].interactions.toLocaleString()} interactions${mult && mult >= 1.3 ? ` (${mult}× your account average)` : ''}.`,
    });
  }
  if (totalPosts >= 4) {
    const commentRatio = totalInteractions > 0 ? Math.round((totalComments / totalInteractions) * 100) : 0;
    whatsWorking.push({
      title: commentRatio >= 12 ? 'Strong conversation signal' : 'Opportunity to spark more comments',
      detail: commentRatio >= 12
        ? `${commentRatio}% of your interactions are comments — your audience actively responds to prompts.`
        : `Only ${commentRatio}% of interactions are comments. Adding a 1-question CTA or Auto-DM keyword in the first 3 seconds can lift reach.`,
    });
  }

  // Next-Video Recommendations (data-backed, actionable)
  const recommendations = [];
  const topReel = topVideos[0] || rankedPosts[0];
  if (topReel) {
    recommendations.push({
      title: 'Build a Part 2 sequel to your #1 performer',
      format: 'Reel · 15–30s',
      priority: 'High impact',
      why: `Your top post (“${topReel.hook || 'Latest top post'}”) earned ${topReel.interactions.toLocaleString()} interactions — repeat the same visual hook and angle while interest is warm.`,
      action: 'Open with the result in the first 1.5s, mirror the pacing of your top reel, and end with a save/comment CTA.',
    });
  }
  if (reelStat && reelStat.count < Math.ceil(totalPosts * 0.5)) {
    recommendations.push({
      title: 'Shift more weekly slots to short-form Reels',
      format: 'Reel · 12–25s',
      priority: 'Growth lever',
      why: `Reels currently make up ${reelStat.share_pct}% of your recent feed${reelLift && reelLift > 1 ? ` while outperforming other formats by ${reelLift}×` : ''}.`,
      action: `Publish at least 3–4 Reels/week${bestDay && bestHour ? `, prioritizing ${bestDay.day} around ${bestHour.window}` : ''}.`,
    });
  } else {
    recommendations.push({
      title: 'Behind-the-scenes / process transformation Reel',
      format: 'Reel · 20–35s',
      priority: 'Retention',
      why: 'Process & transformation reels drive higher watch-time and saves, which directly fuel Instagram Explore distribution.',
      action: 'Show a raw before → process → finished reveal in 4–6 quick cuts with on-screen captions.',
    });
  }
  if (formatBuckets.carousel.length < 3 || (formats[1]?.avg_interactions || 0) >= avgInteractions) {
    recommendations.push({
      title: 'Save-worthy educational Carousel or quick-tip Reel',
      format: 'Carousel (5–7 slides) or 20s Reel',
      priority: 'Saves & shares',
      why: topHashtags.length
        ? `Topics around ${topHashtags.slice(0, 3).map((t) => t.tag).join(', ')} consistently earn above-average engagement.`
        : 'Step-by-step checklists and myth-busting tips earn the highest save-to-reach ratios for brand accounts.',
      action: 'Use a bold cover hook (“3 mistakes to avoid…”) and put a clear “Save this for later” prompt on the final frame.',
    });
  }
  if (totalComments < Math.max(5, Math.round(totalLikes * 0.05))) {
    recommendations.push({
      title: 'Comment-trigger Reel paired with Auto DM',
      format: 'Reel · 15–20s',
      priority: 'Reach boost',
      why: 'Likes are carrying engagement right now, but Instagram’s Reels ranking heavily weights comments and shares.',
      action: 'Ask viewers to comment a 1-word keyword for a link, price list, or guide — pair with DriftPost Automations.',
    });
  }

  return {
    profile: {
      username: profile.username || '',
      name: profile.name || profile.username || '',
      profile_picture_url: profile.profile_picture_url || '',
      followers,
      following: safeNum(profile.follows_count ?? profile.following),
      media_count: safeNum(profile.media_count ?? profile.posts),
    },
    kpis: {
      followers,
      reach_28d: accountInsights?.reach ?? totalPostReach,
      views_28d: accountInsights?.views ?? totalPostViews,
      accounts_engaged_28d: accountInsights?.accounts_engaged ?? null,
      total_interactions: totalInteractions,
      avg_interactions: avgInteractions,
      engagement_rate: avgEngagementRate,
      total_likes: totalLikes,
      total_comments: totalComments,
      total_saves: totalSaves,
      total_shares: totalShares,
      reel_lift: reelLift,
      posts_analyzed: totalPosts,
    },
    permissions: {
      instagram_basic: true,
      instagram_manage_insights: Boolean(insightsGranted),
    },
    formats,
    best_window: bestDay && bestHour ? { day: bestDay.day, window: bestHour.window } : null,
    top_hashtags: topHashtags,
    whats_working: whatsWorking,
    recommendations: recommendations.slice(0, 4),
    top_videos: topVideos,
    posts: topPosts,
  };
}

export async function fetchInstagramAnalytics({ igUserId, accessToken, period = '30', fetchImpl = fetch }) {
  if (!igUserId || !accessToken) throw new Error('Missing Instagram account credentials.');

  // 1. Profile + Recent Media (instagram_basic — always supported)
  const profileUrl = `${GRAPH}/${encodeURIComponent(igUserId)}?${new URLSearchParams({
    fields: 'username,name,profile_picture_url,followers_count,follows_count,media_count',
    access_token: accessToken,
  })}`;
  const mediaUrl = `${GRAPH}/${encodeURIComponent(igUserId)}/media?${new URLSearchParams({
    fields: 'id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count',
    limit: '30',
    access_token: accessToken,
  })}`;

  const [profileRes, mediaRes] = await Promise.all([
    fetchImpl(profileUrl, { signal: AbortSignal.timeout(12000) }),
    fetchImpl(mediaUrl, { signal: AbortSignal.timeout(12000) }),
  ]);
  const profile = await profileRes.json().catch(() => ({}));
  if (!profileRes.ok) throw new Error(profile?.error?.message || 'Could not load Instagram profile.');
  const mediaPayload = await mediaRes.json().catch(() => ({}));
  if (!mediaRes.ok) throw new Error(mediaPayload?.error?.message || 'Could not load Instagram media.');

  const days = period === '7' ? 7 : period === '30' ? 30 : 0;
  const cutoffMs = days ? Date.now() - days * 86400 * 1000 : 0;
  const rawMedia = (mediaPayload.data || []).filter((item) => {
    if (!cutoffMs) return true;
    const t = Date.parse(item.timestamp || '');
    return !Number.isNaN(t) && t >= cutoffMs;
  });

  // 2. Optional instagram_manage_insights (account-level + top 8 posts)
  let insightsGranted = false;
  let accountInsights = null;
  try {
    const since = Math.floor((Date.now() - (days || 28) * 86400 * 1000) / 1000);
    const until = Math.floor(Date.now() / 1000);
    const insUrl = `${GRAPH}/${encodeURIComponent(igUserId)}/insights?${new URLSearchParams({
      metric: 'reach,views,accounts_engaged,total_interactions',
      period: 'day',
      metric_type: 'total_value',
      since: String(since),
      until: String(until),
      access_token: accessToken,
    })}`;
    const insRes = await fetchImpl(insUrl, { signal: AbortSignal.timeout(6000) });
    const insPayload = await insRes.json().catch(() => ({}));
    if (insRes.ok && Array.isArray(insPayload.data)) {
      insightsGranted = true;
      accountInsights = {};
      for (const row of insPayload.data) {
        const val = row?.total_value?.value;
        if (val != null) accountInsights[row.name] = safeNum(val);
      }
    }
  } catch {
    // Graceful fallback when instagram_manage_insights isn't granted
  }

  // Enrich top 8 media items with reach/views/saved/shares when insights are granted
  let enrichedMedia = rawMedia;
  if (insightsGranted && rawMedia.length) {
    const topSlice = [...rawMedia]
      .sort((a, b) => (safeNum(b.like_count) + safeNum(b.comments_count)) - (safeNum(a.like_count) + safeNum(a.comments_count)))
      .slice(0, 8);
    const insightsById = new Map();
    await Promise.allSettled(topSlice.map(async (item) => {
      const mUrl = `${GRAPH}/${encodeURIComponent(item.id)}/insights?${new URLSearchParams({
        metric: 'reach,views,saved,shares',
        access_token: accessToken,
      })}`;
      const r = await fetchImpl(mUrl, { signal: AbortSignal.timeout(5000) });
      const p = await r.json().catch(() => ({}));
      if (r.ok && Array.isArray(p.data)) {
        const map = {};
        for (const row of p.data) {
          const val = row?.values?.[0]?.value ?? row?.total_value?.value;
          if (val != null) map[row.name] = safeNum(val);
        }
        insightsById.set(item.id, map);
      }
    }));
    enrichedMedia = rawMedia.map((item) => ({ ...item, ...(insightsById.get(item.id) || {}) }));
  }

  return analyzeInstagramPerformance({ profile, posts: enrichedMedia, accountInsights, insightsGranted });
}
