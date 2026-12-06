import test from 'node:test';
import assert from 'node:assert/strict';
import { createScopedAsyncCache } from '../../src/scopedAsyncCache.js';

test('cached private data is not reused after sign-out or another sign-in', async () => {
  const cache = createScopedAsyncCache(async (scope) => [scope], [], 60_000);
  assert.deepEqual(await cache.get('user-a'), ['user-a']);
  assert.deepEqual(await cache.get(''), []);
  assert.deepEqual(await cache.get('user-b'), ['user-b']);
});

test('old in-flight work cannot overwrite a new scope or an invalidated cache', async () => {
  const waiting = new Map();
  const cache = createScopedAsyncCache((scope) => new Promise((resolve) => waiting.set(scope, resolve)), [], 60_000);
  const old = cache.get('old');
  const next = cache.get('new');
  waiting.get('new')(['new-data']);
  assert.deepEqual(await next, ['new-data']);
  waiting.get('old')(['private-old-data']);
  assert.deepEqual(await old, []);
  assert.deepEqual(await cache.get('new'), ['new-data']);
  cache.clear();
  const pending = cache.get('new');
  cache.clear();
  waiting.get('new')(['stale']);
  assert.deepEqual(await pending, []);
});

test('concurrent same-scope requests share work and failures use fallback', async () => {
  let loads = 0;
  const cache = createScopedAsyncCache(async () => { loads += 1; return ['data']; }, [], 60_000);
  assert.deepEqual(await Promise.all([cache.get('one'), cache.get('one')]), [['data'], ['data']]);
  assert.equal(loads, 1);
  const failed = createScopedAsyncCache(async () => { throw new Error('unavailable'); }, [], 60_000);
  assert.deepEqual(await failed.get('one'), []);
});
