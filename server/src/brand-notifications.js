// Strictly extracts ONLY brand tag (story/post/reel) and collaboration request
// events from verified Meta webhook payloads. Ordinary DMs, comments, echoes,
// and read receipts are intentionally ignored.

const COLLAB_PATTERNS = [
  /\binvited you to be a collaborator\b/i,
  /\bcollaboration (?:request|invite|invitation)\b/i,
  /\bcollab (?:request|invite)\b/i,
  /\baccept (?:the )?collab/i,
];

function safeHttpUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return value.slice(0, 1000);
  } catch {}
  return null;
}

function cleanActor(name, fallbackId = '') {
  const trimmed = String(name || '').trim().replace(/^@+/, '');
  if (trimmed) return `@${trimmed}`.slice(0, 100);
  return fallbackId ? `Account ${String(fallbackId).slice(-6)}` : 'Instagram user';
}

export function extractTagAndCollabEvents(platform, entry, connection) {
  if (!entry || !connection || !['instagram', 'facebook'].includes(platform)) return [];
  const events = [];
  const brandName = String(connection.account_name || 'Connected Brand').trim();
  const base = {
    user_id: connection.user_id,
    connection_id: connection.id,
    platform,
    brand_name: brandName,
  };

  // 1. Messaging events: ONLY story_mention attachments or collaboration invites
  for (const msgEvent of Array.isArray(entry.messaging) ? entry.messaging : []) {
    const message = msgEvent?.message;
    if (!message || message.is_echo || message.is_deleted) continue;
    const senderId = String(msgEvent?.sender?.id || '').trim();
    if (!senderId || senderId === String(connection.platform_account_id || '')) continue;
    const mid = String(message.mid || `${entry.id}:${msgEvent.timestamp || Date.now()}`);
    const actorName = cleanActor(msgEvent?.sender?.username || msgEvent?.sender?.name, senderId);
    const attachments = Array.isArray(message.attachments) ? message.attachments : [];

    // 1a. Story mention / tag
    const storyMention = attachments.find((att) => String(att?.type || '').toLowerCase() === 'story_mention');
    if (storyMention) {
      events.push({
        ...base,
        event_type: 'story_tag',
        actor_name: actorName,
        actor_id: senderId,
        external_event_id: `story_tag:${connection.id}:${mid}`,
        content_url: safeHttpUrl(storyMention?.payload?.url),
        preview_text: `${actorName} tagged ${brandName} in a story.`,
      });
      continue;
    }

    // 1b. Collaboration invite attachment or explicit invite text
    const collabAttachment = attachments.find((att) => /collab/i.test(String(att?.type || '')));
    const text = String(message.text || '').trim();
    const isCollabText = text && COLLAB_PATTERNS.some((re) => re.test(text));
    if (collabAttachment || isCollabText) {
      const url = safeHttpUrl(collabAttachment?.payload?.url || attachments[0]?.payload?.url);
      events.push({
        ...base,
        event_type: 'collab_request',
        actor_name: actorName,
        actor_id: senderId,
        external_event_id: `collab:${connection.id}:${mid}`,
        content_url: url,
        preview_text: text ? text.slice(0, 180) : `${actorName} sent a collaboration request to ${brandName}.`,
      });
    }
  }

  // 2. Webhook changes: ONLY `mentions` (post / reel / caption tags)
  for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
    const field = String(change?.field || '').toLowerCase();
    const val = change?.value || {};
    if (field !== 'mentions') continue;
    const mediaId = String(val.media_id || val.id || '').trim();
    const commentId = String(val.comment_id || '').trim();
    const eventKey = mediaId || commentId;
    if (!eventKey) continue;
    const isReel = /reel|video/i.test(String(val.media_product_type || val.media_type || ''));
    const actorName = cleanActor(val.username || val.from?.username || val.from?.name, val.from?.id || '');
    events.push({
      ...base,
      event_type: isReel ? 'reel_tag' : 'post_tag',
      actor_name: actorName,
      actor_id: String(val.from?.id || '') || null,
      external_event_id: `mention:${connection.id}:${eventKey}`,
      content_url: safeHttpUrl(val.permalink || val.media_url),
      preview_text: `${actorName} mentioned ${brandName} in a ${isReel ? 'reel' : 'post'}.`,
    });
  }

  return events;
}

export async function recordBrandNotifications(supabase, events) {
  if (!Array.isArray(events) || !events.length) return 0;
  const { error } = await supabase
    .from('brand_notifications')
    .upsert(events, { onConflict: 'user_id,external_event_id', ignoreDuplicates: true });
  if (error) throw error;
  return events.length;
}
