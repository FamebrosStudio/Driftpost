export const MAX_ASSISTANT_CHATS = 15;
export const MAX_MESSAGES_PER_CHAT = 60;
const MAX_MESSAGE_CHARS = 1800;
const MAX_SAVED_MESSAGE_CHARS = 6000;
const MAX_HISTORY_MESSAGES = 26;
const MAX_HISTORY_CHARS = 24_000;

const safeText = (value, max = MAX_MESSAGE_CHARS) => (
  typeof value === 'string' ? value.slice(0, max) : ''
);

export function normalizeAssistantMessages(value) {
  if (!Array.isArray(value)) return [];
  const valid = value.filter((item) => item && ['user', 'assistant'].includes(item.role)
    && typeof item.content === 'string' && item.content.trim());
  const bounded = valid.length <= MAX_MESSAGES_PER_CHAT ? valid : [valid[0], ...valid.slice(-(MAX_MESSAGES_PER_CHAT - 1))];
  return bounded.flatMap((item) => {
    if (!item || !['user', 'assistant'].includes(item.role) || typeof item.content !== 'string') return [];
    const content = safeText(item.content, MAX_SAVED_MESSAGE_CHARS).trim();
    if (!content) return [];
    const sources = Array.isArray(item.sources) ? item.sources.slice(0, 6).flatMap((source) => {
      const url = safeText(source?.url, 1000);
      if (!/^https?:\/\//i.test(url)) return [];
      return [{ url, title: safeText(source?.title, 180) || url }];
    }) : [];
    return [{
      id: safeText(item.id, 100) || `history-${Date.now()}-${Math.random()}`,
      role: item.role,
      content,
      sources,
      // Old confirmations are server-bound, short-lived and must never be restored.
      activities: [],
      busy: false,
      failed: Boolean(item.failed),
    }];
  });
}

export function normalizeAssistantChats(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_ASSISTANT_CHATS).flatMap((chat) => {
    if (!chat || typeof chat !== 'object' || typeof chat.id !== 'string') return [];
    const messages = normalizeAssistantMessages(chat.messages);
    const firstUserMessage = messages.find((message) => message.role === 'user')?.content || '';
    const title = safeText(chat.title, 80).trim() || firstUserMessage.slice(0, 56) || 'New chat';
    return [{
      id: safeText(chat.id, 100),
      title,
      createdAt: safeText(chat.createdAt, 40),
      updatedAt: safeText(chat.updatedAt, 40),
      messages,
    }];
  });
}

export function buildAssistantHistory(messages) {
  const normalized = normalizeAssistantMessages(messages);
  if (!normalized.length) return [];
  // Keep the opening user request (often the durable preferences/brand brief) plus
  // recent turns, so the assistant gets both personalization and immediate context.
  const selected = normalized.length <= MAX_HISTORY_MESSAGES
    ? normalized
    : [normalized[0], ...normalized.slice(-(MAX_HISTORY_MESSAGES - 1))];
  const withBudget = [];
  // Reserve room for the opening brief before recent messages consume the budget.
  const opening = { role: selected[0].role, content: safeText(selected[0].content, MAX_MESSAGE_CHARS) };
  let chars = opening.content.length;
  for (let index = selected.length - 1; index >= 1; index -= 1) {
    const message = selected[index];
    const content = safeText(message.content, MAX_MESSAGE_CHARS);
    if (chars + content.length > MAX_HISTORY_CHARS) continue;
    withBudget.unshift({ role: message.role, content });
    chars += content.length;
  }
  return [opening, ...withBudget];
}
