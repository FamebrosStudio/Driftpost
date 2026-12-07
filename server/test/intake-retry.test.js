import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyRetryDestinations } from '../src/intake-retry.js';
test('retry classification preserves successful destinations and separates uncertain failures', () => {
  const rows = [
    { id: 'published', status: 'published', result_url: 'https://example.test/post' },
    { id: 'failed', status: 'failed', error: 'permission expired', body: {} },
    { id: 'uncertain', status: 'failed', error: 'timed out waiting for platform response', body: {} },
  ];
  const result = classifyRetryDestinations(rows);
  assert.deepEqual(result.retryable.map((row) => row.id), ['failed', 'uncertain']);
  assert.deepEqual(result.uncertain.map((row) => row.id), ['uncertain']);
  assert.deepEqual(result.skipped.map((row) => row.id), ['published']);
});
test('pending review and non-failed rows are never included in a retry', () => {
  const result = classifyRetryDestinations([
    { id: 'failed-pending', status: 'failed', body: { approval_status: 'pending' } },
    { id: 'scheduled', status: 'scheduled', body: {} },
    { id: 'failed-clean', status: 'failed', error: 'network request failed', body: {} },
  ]);
  assert.deepEqual(result.retryable.map((row) => row.id), ['failed-clean']);
  assert.deepEqual(result.uncertain.map((row) => row.id), ['failed-clean']);
  assert.deepEqual(result.skipped.map((row) => row.id), ['failed-pending', 'scheduled']);
});
