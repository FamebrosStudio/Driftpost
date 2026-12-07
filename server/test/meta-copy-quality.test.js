import test from 'node:test';
import assert from 'node:assert/strict';
import { generateEngagementAdCopy } from '../src/meta-ads.js';

const analysis = {
  product_or_service: 'social media marketing for restaurants',
  niche: 'Social Media Marketing Agency',
  visual_hook: 'owner testimonial filmed in the restaurant',
  offer_details: 'reels, shoots and monthly posting',
  tone: 'warm', language: 'English', transcript: 'We doubled our weekend bookings with their reels.',
};
const reply = (payload) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }), { status: 200 });

test('copy generation uses the Meta Ads task model and repairs weak drafts once', async (t) => {
  process.env.OPENAI_API_KEY = 'test-key';
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    if (bodies.length === 1) return reply({
      primary_text: 'Boost your restaurant bookings with reels that actually bring weekend crowds in. Our team shoots, edits and posts for you every single week.',
      headline: 'Boost your restaurant bookings with weekly reels today',
      prefilled_message: '', ice_breakers: [], lead_form_question: '', targeting_rationale: '',
    });
    return reply({
      primary_text: 'Weekend tables filled after the first month of weekly reels.\\nWe shoot, edit and post for your restaurant.\\nMessage us on WhatsApp for a plan.',
      headline: 'Weekly reels that fill weekend tables',
      prefilled_message: 'Hi, I run a restaurant in Mumbai and want more weekend bookings.',
      ice_breakers: ['What do your reels cost?', 'Can you shoot at my restaurant?'], lead_form_question: 'What cuisine is your restaurant?', targeting_rationale: 'Targets owners needing content.',
    });
  });
  const copy = await generateEngagementAdCopy({ mediaAnalysis: analysis, adLibraryInsights: { ads: [] }, objective: 'OUTCOME_LEADS', conversationPlatform: 'whatsapp', locationDisplay: 'Mumbai', pageName: 'Famebros Studio' });
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].model, 'gpt-5.4-mini');
  assert.ok(copy.headline.length <= 38, copy.headline);
  assert.doesNotMatch(copy.primary_text.toLowerCase(), /boost your/);
  assert.match(copy.primary_text, /Weekend tables filled/);
  assert.ok(copy.prefilled_message.length > 10);
});

test('good first drafts are not rewritten and headlines are clamped at a word boundary', async (t) => {
  process.env.OPENAI_API_KEY = 'test-key';
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls += 1;
    return reply({
      primary_text: 'Real client footage, real weekend rush. We handle your daily reels end to end. Message us to start this week.',
      headline: 'Reels that fill weekend tables',
      prefilled_message: 'Hi, I want weekly reels for my restaurant.', ice_breakers: ['Pricing?'], lead_form_question: '', targeting_rationale: '',
    });
  });
  const copy = await generateEngagementAdCopy({ mediaAnalysis: analysis, adLibraryInsights: { ads: [] }, objective: 'OUTCOME_ENGAGEMENT', conversationPlatform: 'instagram', locationDisplay: 'Mumbai', pageName: 'Famebros Studio' });
  assert.equal(calls, 1);
  assert.ok(copy.headline.length <= 38);
  assert.ok(!copy.headline.endsWith(' '));
});
