import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAssistantHistory, normalizeAssistantChats, normalizeAssistantMessages,
} from '../../src/workspace/assistantChatHistory.js';

test('assistant history preserves the opening brief and recent selected-chat context within bounds', () => {
  const messages = Array.from({ length: 40 }, (_, index) => ({
    id: `m-${index}`,
    role: index % 2 ? 'assistant' : 'user',
    content: `message-${index}`,
  }));
  const history = buildAssistantHistory(messages);
  assert.equal(history[0].content, 'message-0');
  assert.equal(history.at(-1).content, 'message-39');
  assert.ok(history.length <= 40);
});

test('saved chats are bounded, user/assistant-only, and never restore expired approval actions', () => {
  const chats = normalizeAssistantChats([{
    id: 'chat-1',
    title: 'My clinic campaign',
    messages: [
      { id: 'u', role: 'user', content: 'Use a warm tone', pendingAction: { id: 'expired-secret-action' } },
      { id: 'system', role: 'system', content: 'Do not persist' },
      { id: 'a', role: 'assistant', content: 'I will use a warm tone.', sources: [{ url: 'javascript:alert(1)' }] },
    ],
  }]);
  assert.equal(chats[0].messages.length, 2);
  assert.equal(chats[0].messages[0].pendingAction, undefined);
  assert.deepEqual(chats[0].messages[1].sources, []);
  assert.equal(JSON.stringify(chats).includes('expired-secret-action'), false);
});

test('saved history ignores invalid roles but preserves a full user prompt', () => {
  const messages = normalizeAssistantMessages([
    { role: 'user', content: '   ' },
    { role: 'tool', content: 'internal' },
    { role: 'assistant', content: 'x'.repeat(3000) },
  ]);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].content.length, 3000);
});

test('opening brief survives both a long conversation and a saturated context budget', () => {
  const messages = Array.from({ length: 100 }, (_, index) => ({
    role: index % 2 ? 'assistant' : 'user', content: index === 0 ? 'Original preferences' : `${index}: ${'x'.repeat(3000)}`,
  }));
  const saved = normalizeAssistantMessages(messages);
  assert.equal(saved.length, 60);
  assert.equal(saved[0].content, 'Original preferences');
  const history = buildAssistantHistory(saved);
  assert.equal(history[0].content, 'Original preferences');
  assert.ok(history.reduce((sum, message) => sum + message.content.length, 0) <= 48_000);
  assert.match(history.at(-1).content, /^99:/);
});
