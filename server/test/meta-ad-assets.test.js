import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchMetaAdAssets } from '../src/meta-ads.js';

test('Meta asset discovery distinguishes an empty Page list from a failed Page lookup', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/me/accounts?')) {
      return new Response(JSON.stringify({
        error: { message: 'pages_show_list permission required' },
      }), { status: 403 });
    }
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  };
  try {
    const assets = await fetchMetaAdAssets('test-token');
    assert.deepEqual(assets.adAccounts, []);
    assert.deepEqual(assets.pages, []);
    assert.deepEqual(assets.assetErrors, [
      'Facebook Page lookup: pages_show_list permission required',
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Meta asset discovery reports a verified empty Page list without an error', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ data: [] }), { status: 200 });
  try {
    const assets = await fetchMetaAdAssets('test-token');
    assert.deepEqual(assets.pages, []);
    assert.deepEqual(assets.assetErrors, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
