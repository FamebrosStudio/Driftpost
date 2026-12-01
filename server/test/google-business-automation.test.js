import test from 'node:test';
import assert from 'node:assert/strict';
import { businessProfileErrorMessage, businessReviewRating, DEFAULT_REVIEW_REPLIES, HAIR_MATCH_SALON_REPLY, pickBusinessReviewReply, reviewAutoReplyAction, sanitizeStarReplies, shouldAutoReplyToBusinessReview } from '../src/google.js';

test('Google Business Profile location discovery errors explain quota, API and access failures', () => {
  assert.match(businessProfileErrorMessage(new Error('Quota exceeded for Requests per minute')), /temporarily rate-limited/i);
  assert.match(businessProfileErrorMessage(new Error('API has not been used in project or it is disabled')), /API is disabled/i);
  assert.match(businessProfileErrorMessage(new Error('Permission denied for account')), /sufficient Business Profile access/i);
  assert.match(businessProfileErrorMessage(new Error('unexpected error')), /Google account connected, but locations could not be loaded/i);
  assert.match(businessProfileErrorMessage(new Error('unexpected error'), 'reviews'), /Could not load or reply to Google reviews/i);
});

test('Google review star enum values normalize safely', () => {
  assert.equal(businessReviewRating('FIVE'), 5);
  assert.equal(businessReviewRating('ONE'), 1);
  assert.equal(businessReviewRating(4), 4);
  assert.equal(businessReviewRating('unknown'), 0);
});

test('review auto-reply respects rating threshold, existing owner replies and blank templates', () => {
  const rules = { minimum_rating: 4, reply_text: 'Thank you for your feedback.' };
  assert.equal(shouldAutoReplyToBusinessReview({ name: 'reviews/r1', starRating: 'FIVE' }, rules), true);
  assert.equal(shouldAutoReplyToBusinessReview({ name: 'reviews/r2', starRating: 'THREE' }, rules), false);
  assert.equal(shouldAutoReplyToBusinessReview({ name: 'reviews/r3', starRating: 'FIVE', reviewReply: { comment: 'Already replied' } }, rules), false);
  assert.equal(shouldAutoReplyToBusinessReview({ name: 'reviews/r4', starRating: 'FIVE' }, { ...rules, reply_text: '  ' }), false);
  assert.equal(shouldAutoReplyToBusinessReview({ starRating: 'FIVE' }, rules), false);
});

test('default star-based replies cover 1-5 stars automatically without custom text', () => {
  for (const [star, enumName] of [[1, 'ONE'], [2, 'TWO'], [3, 'THREE'], [4, 'FOUR'], [5, 'FIVE']]) {
    assert.equal(DEFAULT_REVIEW_REPLIES[star].length, 8);
    const reply = pickBusinessReviewReply({ name: `accounts/a/locations/l/reviews/rev-${star}`, starRating: enumName }, { mode: 'default', minimum_rating: 1 });
    assert.equal(DEFAULT_REVIEW_REPLIES[star].includes(reply), true);
    assert.equal(shouldAutoReplyToBusinessReview({ name: `accounts/a/locations/l/reviews/rev-${star}`, starRating: enumName }, { mode: 'default' }), true);
  }
  assert.equal(pickBusinessReviewReply({ name: 'reviews/r-low', starRating: 'TWO' }, { mode: 'default', minimum_rating: 4 }), '');
  assert.equal(pickBusinessReviewReply({ name: 'reviews/r-done', starRating: 'FIVE', reviewReply: { comment: 'Thanks' } }, { mode: 'default' }), '');
  assert.equal(pickBusinessReviewReply({ name: 'reviews/hm-1', starRating: 'ONE' }, { mode: 'default' }, 'Hair Match Salon'), HAIR_MATCH_SALON_REPLY);
  const custom = sanitizeStarReplies({ 1: ['Custom 1-star apology'] });
  assert.equal(pickBusinessReviewReply({ name: 'reviews/c-1', starRating: 'ONE' }, { mode: 'default', star_replies: custom }), 'Custom 1-star apology');
});

const defaultRules = { mode: 'default', minimum_rating: 1 };

test('a 5-star review is never answered with a lower-star reply', () => {
  const apology = DEFAULT_REVIEW_REPLIES[1][0];
  const action = reviewAutoReplyAction({
    review: { name: 'reviews/five-with-apology', starRating: 'FIVE', reviewReply: { comment: apology } },
    rules: defaultRules,
    locationName: 'Zivara Salons Thane',
  });
  assert.equal(action.action, 'replace');
  assert.notEqual(action.reply, apology);
  assert.ok(DEFAULT_REVIEW_REPLIES[5].includes(action.reply), 'replacement must come from the 5-star set');
});

test('Hair Match branding never overwrites a high-rating reply with the apology', () => {
  const rules = defaultRules;
  const locationName = 'Hair Match Salon';

  // Production incident: the built-in 5-star thank-you counted as "ours", so
  // the next poll replaced it with the 1-2 star apology. It must now be left
  // alone because it already belongs to this review's rating.
  const fiveStar = reviewAutoReplyAction({
    review: { name: 'reviews/hm-5-default', starRating: 'FIVE', reviewReply: { comment: DEFAULT_REVIEW_REPLIES[5][3] } },
    rules,
    locationName,
  });
  assert.equal(fiveStar.action, 'none');
  assert.equal(fiveStar.reason, 'already-correct-rating');
  assert.notEqual(fiveStar.reply, HAIR_MATCH_SALON_REPLY);

  // A 5-star review holding a lower bucket's reply (reviewer raised their
  // rating after the apology went out) is repaired with a 5-star reply.
  const raised = reviewAutoReplyAction({
    review: { name: 'reviews/hm-5-raised', starRating: 'FIVE', reviewReply: { comment: DEFAULT_REVIEW_REPLIES[1][0] } },
    rules,
    locationName,
  });
  assert.equal(raised.action, 'replace');
  assert.notEqual(raised.reply, HAIR_MATCH_SALON_REPLY);
  assert.ok(DEFAULT_REVIEW_REPLIES[5].includes(raised.reply));

  // A 5-star review that already carries the wrongly sent apology is repaired.
  const repaired = reviewAutoReplyAction({
    review: { name: 'reviews/hm-5-apology', starRating: 'FIVE', reviewReply: { comment: HAIR_MATCH_SALON_REPLY } },
    rules,
    locationName,
  });
  assert.equal(repaired.action, 'replace');
  assert.ok(DEFAULT_REVIEW_REPLIES[5].includes(repaired.reply));

  // Hair Match's own low-rating migration keeps working, even while paused.
  const low = reviewAutoReplyAction({
    review: { name: 'reviews/hm-1', starRating: 'ONE', reviewReply: { comment: DEFAULT_REVIEW_REPLIES[1][0] } },
    rules,
    locationName,
    enabled: false,
  });
  assert.equal(low.action, 'replace');
  assert.equal(low.reply, HAIR_MATCH_SALON_REPLY);

  const alreadyBranded = reviewAutoReplyAction({
    review: { name: 'reviews/hm-1', starRating: 'ONE', reviewReply: { comment: HAIR_MATCH_SALON_REPLY } },
    rules,
    locationName,
  });
  assert.equal(alreadyBranded.action, 'none');
  assert.match(alreadyBranded.reason, /^already-/);

  // With Hair Match's own custom low-star wording saved, the already-posted
  // branded apology stays put instead of flapping between the two texts.
  const customLow = { ...rules, star_replies: sanitizeStarReplies({ 1: ['We are sorry your visit fell short.'] }) };
  const staysBranded = reviewAutoReplyAction({
    review: { name: 'reviews/hm-1', starRating: 'ONE', reviewReply: { comment: HAIR_MATCH_SALON_REPLY } },
    rules: customLow,
    locationName,
  });
  assert.equal(staysBranded.action, 'none');

  // Unknown Hair Match replies may be manual owner replies and must not be
  // replaced by the branded migration.
  const manualHairMatch = reviewAutoReplyAction({
    review: {
      name: 'reviews/hm-manual',
      starRating: 'ONE',
      reviewReply: { comment: 'Thanks for your feedback — please call me directly.' },
    },
    rules,
    locationName,
  });
  assert.equal(manualHairMatch.action, 'none');
  assert.equal(manualHairMatch.reason, 'manual-or-unknown-reply');
});

test('a manually written owner reply is never rewritten automatically', () => {
  const action = reviewAutoReplyAction({
    review: { name: 'reviews/manual', starRating: 'FIVE', reviewReply: { comment: 'Thank you Priya, see you next week!' } },
    rules: defaultRules,
    locationName: 'Velvet lounge unisex salon',
  });
  assert.equal(action.action, 'none');
  assert.equal(action.reason, 'manual-or-unknown-reply');
});

test('a paused automation sends nothing and rewrites nothing', () => {
  const fresh = reviewAutoReplyAction({
    review: { name: 'reviews/paused-new', starRating: 'FIVE' },
    rules: defaultRules,
    enabled: false,
  });
  assert.equal(fresh.action, 'none');
  assert.equal(fresh.reason, 'automation-paused');

  const wrongBucket = reviewAutoReplyAction({
    review: { name: 'reviews/paused-old', starRating: 'FIVE', reviewReply: { comment: DEFAULT_REVIEW_REPLIES[1][1] } },
    rules: defaultRules,
    locationName: 'Zivara Salons Thane',
    enabled: false,
  });
  assert.equal(wrongBucket.action, 'none');
  assert.equal(wrongBucket.reason, 'automation-paused');
});

test('a review whose rating was raised is corrected once and then stays put', () => {
  const locationName = 'Kanchanmala Jewellers';
  const edited = { name: 'reviews/edited', starRating: 'FIVE', reviewReply: { comment: DEFAULT_REVIEW_REPLIES[1][2] } };
  const first = reviewAutoReplyAction({ review: edited, rules: defaultRules, locationName });
  assert.equal(first.action, 'replace');
  assert.ok(DEFAULT_REVIEW_REPLIES[5].includes(first.reply));

  const second = reviewAutoReplyAction({
    review: { ...edited, reviewReply: { comment: first.reply } },
    rules: defaultRules,
    locationName,
  });
  assert.equal(second.action, 'none', 'a corrected reply must not be rewritten again');
});

test('custom star replies are only ever sent for their own rating', () => {
  const rules = {
    mode: 'default',
    minimum_rating: 1,
    star_replies: sanitizeStarReplies({
      1: ['Apology one'], 2: ['Apology two'], 3: ['Thanks three'], 4: ['Thanks four'], 5: ['Thanks five'],
    }),
  };
  for (const [star, enumName] of [[1, 'ONE'], [2, 'TWO'], [3, 'THREE'], [4, 'FOUR'], [5, 'FIVE']]) {
    const action = reviewAutoReplyAction({
      review: { name: `accounts/a/locations/l/reviews/bucket-${star}`, starRating: enumName },
      rules,
      locationName: 'Famebros Studio LLP',
    });
    assert.equal(action.action, 'send');
    assert.equal(action.reply, rules.star_replies[String(star)][0], `${star}-star reviews must get the ${star}-star reply`);
  }

  const wrong = reviewAutoReplyAction({
    review: { name: 'reviews/bucket-swap', starRating: 'FIVE', reviewReply: { comment: 'Apology one' } },
    rules,
    locationName: 'Famebros Studio LLP',
  });
  assert.equal(wrong.action, 'replace');
  assert.equal(wrong.reply, 'Thanks five');
});

test('replies below the configured minimum rating are left untouched', () => {
  const rules = { mode: 'default', minimum_rating: 4 };
  assert.equal(reviewAutoReplyAction({ review: { name: 'reviews/two', starRating: 'TWO' }, rules }).action, 'none');
  assert.equal(reviewAutoReplyAction({ review: { name: 'reviews/five', starRating: 'FIVE' }, rules }).action, 'send');
});

test('unrated and unknown ratings never trigger a reply', () => {
  assert.equal(reviewAutoReplyAction({ review: { name: 'reviews/none', starRating: 'unknown' }, rules: defaultRules }).reason, 'invalid-rating');
  assert.equal(reviewAutoReplyAction({ review: { starRating: 'FIVE' }, rules: defaultRules }).reason, 'missing-review');
});
