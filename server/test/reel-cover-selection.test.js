import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVideoCoverChoice, videoCoverSampleTimes } from '../src/ai.js';

test('videoCoverSampleTimes strictly avoids opening fade-in and closing end-slide on reels of varying durations', () => {
  for (const duration of [8, 15, 30, 45, 90]) {
    const times = videoCoverSampleTimes(duration, 6);
    assert.equal(times.length, 6);
    assert.ok(times[0] >= 0.8, `start ${times[0]}s too close to 0 on ${duration}s reel`);
    assert.ok(times[times.length - 1] <= duration - 2.5, `end ${times[times.length - 1]}s enters end-slide zone on ${duration}s reel`);
    assert.ok(times[times.length - 1] <= duration * 0.78 + 0.001, `end ${times[times.length - 1]}s exceeds 78% of ${duration}s reel`);
    for (let i = 1; i < times.length; i++) {
      assert.ok(times[i] > times[i - 1], 'sample timestamps must be strictly increasing');
    }
  }
});

test('videoCoverSampleTimes handles short clips (< 6s) without touching the closing frame', () => {
  const short4 = videoCoverSampleTimes(4, 4);
  assert.equal(short4.length, 4);
  assert.ok(short4[0] >= 0.6);
  assert.ok(short4[short4.length - 1] <= 3.0);

  const tiny2 = videoCoverSampleTimes(2, 3);
  assert.equal(tiny2.length, 3);
  assert.ok(tiny2[tiny2.length - 1] <= 1.45);
});

test('parseVideoCoverChoice rejects end-slide or unsuitable frames even if model returns their index', () => {
  const modelReply = JSON.stringify({
    scores: [
      { index: 0, score: 5, is_end_slide: false, unsuitable: true },
      { index: 1, score: 8, is_end_slide: false, unsuitable: false },
      { index: 2, score: 7, is_end_slide: false, unsuitable: false },
      { index: 3, score: 10, is_end_slide: true, unsuitable: false },
    ],
    index: 3,
    reason: 'Crisp logo card at end',
  });
  assert.equal(parseVideoCoverChoice(modelReply, 4), 1);
});

test('parseVideoCoverChoice picks clean top-scoring content frame normally', () => {
  const modelReply = JSON.stringify({
    scores: [
      { index: 0, score: 6, is_end_slide: false, unsuitable: false },
      { index: 1, score: 9, is_end_slide: false, unsuitable: false },
      { index: 2, score: 7, is_end_slide: false, unsuitable: false },
    ],
    index: 1,
    reason: 'Clear product reveal in sharp focus',
  });
  assert.equal(parseVideoCoverChoice(modelReply, 3), 1);
});
