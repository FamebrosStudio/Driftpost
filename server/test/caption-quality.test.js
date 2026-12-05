import test from 'node:test';
import assert from 'node:assert/strict';
import { captionQualityIssue, dedupeRepeatedSentences, generateCaptions, requestedCaptionPlatforms } from '../src/ai.js';
import { captionFillerIssues, youtubeFallbackDescription } from '../src/caption-guards.js';

const memory = { loadBrands: () => [] };
const valid = {
  youtube: { title: 'A considered look at this new collection', description: 'A new collection brings together thoughtful details and versatile pieces. Explore the style and find the one that feels right for you.' },
  instagram: { caption: 'A closer look at the details that make this collection feel special. Find a piece that fits your everyday style.' },
  facebook: { message: 'Thoughtful details, made for everyday moments. Take a closer look at the new collection and tell us which piece you would choose.' },
  x: { text: 'Thoughtful details for everyday style. Take a closer look at the new collection.' },
};

test('caption platform selection preserves explicit choices and rejects an empty selection', () => {
  assert.deepEqual(requestedCaptionPlatforms('["instagram","facebook","instagram"]'), ['instagram', 'facebook']);
  assert.deepEqual(requestedCaptionPlatforms('', ['x']), ['x']);
  assert.deepEqual(requestedCaptionPlatforms(''), ['youtube', 'instagram', 'facebook', 'x']);
  assert.throws(() => requestedCaptionPlatforms('[]'), /Choose at least one valid platform/);
  assert.throws(() => requestedCaptionPlatforms('["tiktok"]'), /Choose at least one valid platform/);
  assert.throws(() => requestedCaptionPlatforms('not-a-platform'), /Choose at least one valid platform/);
});

test('caption quality validation requires a usable YouTube title', () => {
  const draft = structuredClone(valid);
  draft.youtube.title = '';
  assert.equal(captionQualityIssue(draft, { platforms: ['youtube'], mem: memory }), 'youtube title is missing or too long');
  draft.youtube.title = 'A'.repeat(101);
  assert.equal(captionQualityIssue(draft, { platforms: ['youtube'], mem: memory }), 'youtube title is missing or too long');
  draft.youtube.title = valid.youtube.title;
  assert.equal(captionQualityIssue(draft, { platforms: ['youtube'], mem: memory }), '');
});

test('caption quality validation prevents X copy from exceeding its character limit', () => {
  const draft = structuredClone(valid);
  draft.x.text = 'A'.repeat(281);
  assert.equal(captionQualityIssue(draft, { platforms: ['x'], mem: memory }), 'x exceeds 280 characters');
  draft.x.text = 'A'.repeat(280);
  assert.equal(captionQualityIssue(draft, { platforms: ['x'], mem: memory }), '');
});

test('filler phrases in a platform body fail the caption quality check', () => {
  const draft = structuredClone(valid);
  draft.instagram.caption = 'This new collection is a game-changer for your everyday style. Save it for later.';
  const issue = captionQualityIssue(draft, { platforms: ['instagram'], mem: memory });
  assert.equal(issue, 'instagram caption uses filler phrase "game-changer"');
  assert.match(issue, /instagram/);
  assert.match(issue, /game-changer/);
});

test('last-attempt style relaxation still rejects empty, oversized and duplicate captions', () => {
  const options = { platforms: ['instagram'], enforceStyle: false };
  assert.match(captionQualityIssue({ instagram: { caption: '' } }, options), /no useful/);
  assert.match(captionQualityIssue({ x: { text: 'Discover ' + 'a'.repeat(280) } }, { ...options, platforms: ['x'] }), /exceeds/);
  const text = 'Discover consultation and skin analysis at Reshine Clinic.';
  assert.match(captionQualityIssue({ instagram: { caption: text }, facebook: { message: text } },
    { ...options, platforms: ['instagram', 'facebook'] }), /nearly identical/);
});

test('repeated Discover output returns a reviewable draft after repair attempts, not an error', async () => {
  const previousFetch = globalThis.fetch;
  const previousEnv = { AI_PROVIDER: process.env.AI_PROVIDER, OPENAI_API_KEY: process.env.OPENAI_API_KEY };
  let calls = 0;
  try {
    process.env.AI_PROVIDER = 'openai';
    process.env.OPENAI_API_KEY = 'test-key-not-real';
    globalThis.fetch = async () => {
      calls++;
      return { ok: true, text: async () => JSON.stringify({
        choices: [{ message: { content: JSON.stringify({
          instagram: { caption: 'Discover consultation and skin analysis at Reshine Clinic.', hashtags: [] },
        }) } }],
        usage: {},
      }) };
    };
    const result = await generateCaptions('reshine clinic', { only: 'instagram' });
    assert.equal(calls, 3);
    assert.match(result.captions.instagram.caption, /consultation and skin analysis/);
    assert.match(result.captionQualityWarnings[0], /generic discover opening/);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('stock marketing clichés are caught for automatic caption repair', () => {
  for (const [text, phrase] of [
    ['A feast for the senses, made fresh every morning.', 'a feast for the senses'],
    ['The perfect blend of comfort and style.', 'the perfect blend'],
    ['There is something for everyone in this collection.', 'something for everyone'],
    ['Where tradition meets modernity in every detail.', 'where tradition meets modernity'],
  ]) {
    assert.ok(captionFillerIssues(text).some((issue) => issue.includes(phrase)), `${phrase} should trigger the repair check`);
  }
});

test('a clean platform body passes the caption quality check', () => {
  const draft = structuredClone(valid);
  assert.equal(captionQualityIssue(draft, { platforms: ['instagram'], mem: memory }), '');
  assert.equal(captionQualityIssue(draft, { platforms: ['instagram', 'facebook', 'youtube', 'x'], mem: memory }), '');
});

test('a mention of another registered business does not block an otherwise valid caption', () => {
  const draft = structuredClone(valid);
  draft.youtube.description = 'This collection draws inspiration from the work of another business, then makes the details its own. Explore the design and find a style that feels right for you.';
  const brand = { id: 'selected', name: 'Selected Brand' };
  const brands = { loadBrands: () => [brand, { id: 'other', name: 'Another Business' }] };
  assert.equal(captionQualityIssue(draft, { platforms: ['youtube'], brand, mem: brands }), '');
});

test('near-identical platform bodies fail the caption quality check', () => {
  const draft = structuredClone(valid);
  draft.facebook.message = draft.instagram.caption;
  assert.equal(
    captionQualityIssue(draft, { platforms: ['instagram', 'facebook'], mem: memory }),
    'instagram and facebook captions are nearly identical',
  );
});

test('a platform body that only extends another one is still a duplicate', () => {
  const draft = structuredClone(valid);
  draft.facebook.message = `${draft.instagram.caption} Ask us in store.`;
  assert.equal(
    captionQualityIssue(draft, { platforms: ['instagram', 'facebook'], mem: memory }),
    'instagram and facebook captions are nearly identical',
  );
});

test('clearly different platform bodies pass the distinctness check', () => {
  const draft = structuredClone(valid);
  assert.equal(captionQualityIssue(draft, { platforms: ['instagram', 'facebook'], mem: memory }), '');
  assert.equal(captionQualityIssue(draft, { platforms: ['instagram', 'facebook', 'x'], mem: memory }), '');
});

test('the YouTube fallback description passes the caption quality check it is built for', () => {
  const description = youtubeFallbackDescription({
    title: 'Bridal gold sets at Chembur',
    brandName: 'Kanchan Mala Jewellers',
    category: 'Jewellery store',
    city: 'Mumbai',
    products: ['Pure gold jewellery', 'Silver jewellery', 'Custom-made jewellery'],
    facts: ['Trading in Chembur since 1992'],
    brief: 'A close look at a bridal gold set with a floral engraving',
    goal: 'enquiries',
  });
  const draft = { youtube: { title: 'Bridal gold sets at Chembur', description } };
  assert.equal(captionQualityIssue(draft, { platforms: ['youtube'], mem: memory }), '');
  assert.deepEqual(captionFillerIssues(description), []);
});

test('repeated sentences and a repeated CTA line are removed from one caption body', () => {
  const body = [
    'A gold ring with a floral engraving.',
    'DM us to book.',
    'DM us to book.',
    'A gold ring with a floral engraving.',
  ].join('\n');
  assert.equal(dedupeRepeatedSentences(body), 'A gold ring with a floral engraving.\nDM us to book.');
  assert.equal(
    dedupeRepeatedSentences('A gold ring with a floral engraving. DM us to book. DM us to book.'),
    'A gold ring with a floral engraving. DM us to book.',
  );
});
