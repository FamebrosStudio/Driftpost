import test from 'node:test';
import assert from 'node:assert/strict';
import { extractTagAndCollabEvents } from '../src/brand-notifications.js';

const connection = {
  id: 'conn-ig-1',
  user_id: 'user-1',
  platform: 'instagram',
  platform_account_id: '17841400000000001',
  account_name: 'Hair Match Salon',
};

test('extracts story_tag from Instagram story_mention webhook', () => {
  const events = extractTagAndCollabEvents('instagram', {
    id: '17841400000000001',
    messaging: [{
      sender: { id: '99999', username: 'bridal_creator' },
      timestamp: 1735000000000,
      message: {
        mid: 'm_story_1',
        attachments: [{ type: 'story_mention', payload: { url: 'https://cdn.instagram.com/story/123.mp4' } }],
      },
    }],
  }, connection);
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, 'story_tag');
  assert.equal(events[0].brand_name, 'Hair Match Salon');
  assert.equal(events[0].actor_name, '@bridal_creator');
  assert.equal(events[0].content_url, 'https://cdn.instagram.com/story/123.mp4');
});

test('extracts collab_request from collaboration invite messages and ignores ordinary DMs', () => {
  const events = extractTagAndCollabEvents('instagram', {
    id: '17841400000000001',
    messaging: [
      {
        sender: { id: '88888', username: 'normal_customer' },
        message: { mid: 'm_dm_1', text: 'Hi what is the price for a haircut?' },
      },
      {
        sender: { id: '77777', username: 'reel_creator' },
        message: { mid: 'm_collab_1', text: '@reel_creator invited you to be a collaborator on their reel.' },
      },
    ],
  }, connection);
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, 'collab_request');
  assert.equal(events[0].actor_name, '@reel_creator');
});

test('extracts post_tag / reel_tag from mentions webhook and ignores ordinary comments', () => {
  const events = extractTagAndCollabEvents('instagram', {
    id: '17841400000000001',
    changes: [
      { field: 'comments', value: { id: 'c_1', text: 'Nice post!' } },
      { field: 'mentions', value: { media_id: 'media_9', media_product_type: 'REELS', username: 'client_fan', permalink: 'https://www.instagram.com/reel/abc/' } },
    ],
  }, connection);
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, 'reel_tag');
  assert.equal(events[0].actor_name, '@client_fan');
  assert.equal(events[0].content_url, 'https://www.instagram.com/reel/abc/');
});
