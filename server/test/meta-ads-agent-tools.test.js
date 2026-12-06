import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { META_ADS_TOOLS, executeMetaAdsTool } from '../src/meta-ads-agent-tools.js';
import { assertMetaAdDraftVersion, buildMetaAdDraftUpdate, normalizeMetaAdDraftChanges, normalizeMetaAdReviewChanges, safeMetaAdDetail } from '../src/meta-ads-agent-validation.js';
import { requireSelectedMetaAdAccount } from '../src/meta-ad-account-selection.js';
import { MCP_TOOLS, executeMcpTool } from '../src/mcp-server.js';
import { normalizeMetaAdLocations } from '../src/meta-ad-locations.js';

function recorder(result = { ok: true }) {
  const calls = [];
  return { calls, request: async (path, options) => { calls.push({ path, options }); return result; } };
}

test('all ten new tools are registered exactly once with closed schemas', () => {
  assert.equal(META_ADS_TOOLS.length, 16);
  for (const tool of META_ADS_TOOLS) {
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(MCP_TOOLS.filter((entry) => entry.name === tool.name).length, 1);
  }
  assert.equal(new Set(MCP_TOOLS.map((entry) => entry.name)).size, MCP_TOOLS.length);
  assert.equal(MCP_TOOLS.find((entry) => entry.name === 'driftpost_prepare_meta_ad').inputSchema.properties.locations.maxItems, 20);
  assert.deepEqual(MCP_TOOLS.find((entry) => entry.name === 'driftpost_approve_meta_ad').inputSchema.properties.launch_status.enum, ['PAUSED', 'ACTIVE']);
});

test('read tools use only fixed internal routes and encode user-supplied query values', async () => {
  const rows = [
    ['list_meta_campaigns', { ad_account_id: 'act_1', connection_id: 'conn' }, 'campaigns', 'ad_account_id', 'act_1'],
    ['list_meta_adsets', { ad_account_id: 'act_1', campaign_id: '2', connection_id: 'conn' }, 'adsets', 'campaign_id', '2'],
    ['search_meta_locations', { query: 'Mumbai & Delhi', connection_id: 'conn' }, 'locations', 'q', 'Mumbai & Delhi'],
    ['search_meta_interests', { query: 'Fashion & style', connection_id: 'conn' }, 'interests', 'q', 'Fashion & style'],
    ['list_meta_page_posts', { page_id: '3', connection_id: 'conn' }, 'posts', 'page_id', '3'],
    ['search_meta_ad_library', { query: 'Salon', country_code: 'IN', connection_id: 'conn' }, 'ad-library', 'country_code', 'IN'],
  ];
  for (const [name, args, suffix, key, value] of rows) {
    const mock = recorder();
    await executeMetaAdsTool(`driftpost_${name}`, args, mock);
    const url = new URL(mock.calls[0].path, 'http://internal');
    assert.equal(url.pathname, `/api/automations/meta-ads/${suffix}`);
    assert.equal(url.searchParams.get(key), value);
    assert.equal(url.searchParams.get('connection_id'), 'conn');
    assert.equal(mock.calls[0].options, undefined);
  }
});

test('details and rejection accept identifiers instead of arbitrary paths', async () => {
  const mock = recorder();
  await assert.rejects(executeMetaAdsTool('driftpost_get_meta_ad_details', { campaign_id: 'draft/../../secrets?token=x' }, mock));
  await assert.rejects(executeMetaAdsTool('driftpost_reject_meta_ad', { campaign_id: '..' }, mock));
  await executeMetaAdsTool('driftpost_get_meta_ad_details', { campaign_id: 'draft' }, mock);
  assert.equal(mock.calls[0].path, '/api/automations/meta-ads/drafts/draft');
  const rejected = await executeMetaAdsTool('driftpost_reject_meta_ad', { campaign_id: 'draft' }, mock);
  assert.deepEqual(rejected, { ok: true, campaign_id: 'draft' });
  assert.equal(mock.calls[1].path, '/api/automations/meta-ads/draft/reject');
  assert.equal(mock.calls[1].options.method, 'POST');
  assert.deepEqual(JSON.parse(mock.calls[1].options.body), {});
});

test('draft update sends only normalized supported review fields and optional version', async () => {
  const mock = recorder();
  await executeMetaAdsTool('driftpost_update_meta_ad_draft', {
    campaign_id: 'draft', draft_version: '2026-01-01T00:00:00Z',
    primary_text: '  Accurate text  ', age_min: 21, age_max: 40, genders: 'female',
    placements: ['instagram', 'reels'], interests: [{ id: '7', name: 'Fashion' }],
    lead_form_question: 'What do you need?', launch_status: 'PAUSED',
  }, mock);
  assert.equal(mock.calls[0].path, '/api/automations/meta-ads/drafts/draft');
  assert.equal(mock.calls[0].options.method, 'PATCH');
  assert.deepEqual(JSON.parse(mock.calls[0].options.body), {
    draft_version: '2026-01-01T00:00:00Z', primary_text: 'Accurate text', age_min: 21,
    age_max: 40, genders: 'female', placements: ['instagram', 'reels'],
    interests: [{ id: '7', name: 'Fashion' }], lead_form_question: 'What do you need?', launch_status: 'PAUSED',
  });
});

test('existing AdSet preparation transmits allowlisted multipart fields, not browser-supplied identities', async () => {
  const mock = recorder();
  await executeMetaAdsTool('driftpost_prepare_meta_ad_in_adset', {
    ad_account_id: 'act_1', meta_adset_id: '2', meta_campaign_id: '3',
    page_id: '4', existing_media_url: 'https://www.instagram.com/reel/example/',
    ad_note: 'Only true claims', connection_id: 'conn',
  }, mock);
  assert.equal(mock.calls[0].path, '/api/automations/meta-ads/prepare-in-adset');
  const form = mock.calls[0].options.body;
  assert.equal(form.get('existing_video_url'), 'https://www.instagram.com/reel/example/');
  assert.equal(form.get('connection_id'), 'conn');
  assert.equal(form.has('instagram_actor_id'), false);
  assert.equal(form.has('budget_amount'), false);
  assert.equal(form.has('existing_media_url'), false);
});

test('existing AdSet URL tool rejects nonofficial hosts, credentials, ports and non-HTTPS before request', async () => {
  const mock = recorder();
  const args = { ad_account_id: 'act_1', meta_adset_id: '2', page_id: '3' };
  for (const url of [
    'http://www.facebook.com/reel/123', 'https://evil.test/facebook.com/reel/123',
    'https://facebook.com.evil.test/reel/123', 'https://evilinstagram.com/reel/123',
    'https://facebook.com@evil.test/reel/123', 'https://user:pass@www.instagram.com/reel/123',
    'https://www.instagram.com:8443/reel/123', '//www.instagram.com/reel/123',
  ]) await assert.rejects(executeMetaAdsTool('driftpost_prepare_meta_ad_in_adset', { ...args, existing_media_url: url }, mock), /official HTTPS/);
  assert.equal(mock.calls.length, 0);
  for (const url of ['https://www.instagram.com/reel/123/', 'https://m.facebook.com/reel/123', 'https://facebook.com/watch/?v=123']) {
    await executeMetaAdsTool('driftpost_prepare_meta_ad_in_adset', { ...args, existing_media_url: url }, mock);
  }
  assert.equal(mock.calls.length, 3);
});

test('unknown tools, extra fields, null/coerced numbers and unsupported targeting are rejected without requests', async () => {
  const mock = recorder();
  const invalid = [
    ['driftpost_graph_request', { url: 'https://graph.facebook.com/me' }],
    ['driftpost_list_meta_campaigns', { ad_account_id: 'act_1', url: 'https://evil.test' }],
    ['driftpost_list_meta_page_posts', { page_id: '1', instagram_actor_id: 'foreign' }],
    ['driftpost_search_meta_ad_library', { query: 'Salon', country_code: 'IND' }],
    ['driftpost_update_meta_ad_draft', { campaign_id: 'draft', age_min: null }],
    ['driftpost_update_meta_ad_draft', { campaign_id: 'draft', age_min: '21' }],
    ['driftpost_update_meta_ad_draft', { campaign_id: 'draft', age_min: NaN }],
    ['driftpost_update_meta_ad_draft', { campaign_id: 'draft', age_min: 45, age_max: 30 }],
    ['driftpost_update_meta_ad_draft', { campaign_id: 'draft', placements: ['audience_network'] }],
    ['driftpost_update_meta_ad_draft', { campaign_id: 'draft', interests: [{ id: '1', name: 'Fashion', access_token: 'bad' }] }],
    ['driftpost_update_meta_ad_draft', { campaign_id: 'draft', status: 'published' }],
    ['driftpost_update_meta_ad_draft', { campaign_id: 'draft' }],
  ];
  for (const [name, args] of invalid) await assert.rejects(executeMetaAdsTool(name, args, mock));
  assert.equal(mock.calls.length, 0);
});

test('pure draft updates preserve unrelated stored targeting and validate merged ages', () => {
  const row = { targeting: { age_min: 25, age_max: 50, rationale: 'Existing', optimization_goal: 'REACH' }, objective: 'OUTCOME_AWARENESS' };
  assert.deepEqual(buildMetaAdDraftUpdate({ age_max: 45, headline: ' New ' }, row), {
    headline: 'New', targeting: { ...row.targeting, age_max: 45 },
  });
  assert.throws(() => buildMetaAdDraftUpdate({ age_max: 20 }, row), /Minimum age/);
  assert.throws(() => buildMetaAdDraftUpdate({ meta_campaign_id: 'x' }, row), /Unsupported/);
  assert.throws(() => normalizeMetaAdReviewChanges({ prefilled_message: '' }, { objective: 'OUTCOME_LEADS' }), /cannot be empty/);
});

test('local draft budget/schedule schema is separate from approval and uses currency/minimum validation', () => {
  const draftSchema = MCP_TOOLS.find((tool) => tool.name === 'driftpost_update_meta_ad_draft').inputSchema;
  const approveSchema = MCP_TOOLS.find((tool) => tool.name === 'driftpost_approve_meta_ad').inputSchema;
  for (const key of ['budget_amount', 'start_time', 'end_time']) assert.ok(draftSchema.properties[key]);
  assert.equal(approveSchema.properties.start_time, undefined);
  assert.equal(approveSchema.properties.end_time, undefined);
  const row = { ad_account_id: 'act_1', currency: 'USD', targeting: {}, start_time: '2030-01-01T00:00:00Z', end_time: '2030-01-03T00:00:00Z' };
  const account = { id: 'act_1', currency: 'USD', min_daily_budget: 20 };
  assert.deepEqual(buildMetaAdDraftUpdate({ budget_amount: 25.126 }, row, { account }), { budget_amount: 25.13 });
  assert.throws(() => buildMetaAdDraftUpdate({ budget_amount: 19.99 }, row, { account }), /at least USD 20/);
  assert.deepEqual(buildMetaAdDraftUpdate({ budget_amount: 25.6 }, row, { account: { ...account, currency: 'JPY' } }), { budget_amount: 26 });
  assert.throws(() => buildMetaAdDraftUpdate({ budget_amount: 25 }, row), /original Ad Account/);
  assert.throws(() => buildMetaAdDraftUpdate({ budget_amount: 25 }, row, { account: { ...account, id: 'act_other' } }), /original Ad Account/);
  for (const value of [null, '', '25', NaN, Infinity, 0, -1]) assert.throws(() => normalizeMetaAdDraftChanges({ budget_amount: value }, row));
});

test('local draft schedule requires real timezone-qualified dates and validates merged stored times', () => {
  const now = Date.parse('2030-01-01T00:00:00Z');
  const row = { start_time: '2030-01-01T00:00:00Z', end_time: '2030-01-03T00:00:00Z', targeting: {} };
  assert.deepEqual(buildMetaAdDraftUpdate({ end_time: '2030-01-04T05:30:00+05:30' }, row, { now }), { end_time: '2030-01-04T00:00:00.000Z' });
  for (const value of ['2030-01-04T00:00:00', '2030-02-30T00:00:00Z', 'not-a-date', '2030-01-04T24:00:00Z', null]) {
    assert.throws(() => buildMetaAdDraftUpdate({ end_time: value }, row, { now }), /date|length|string/i);
  }
  assert.throws(() => buildMetaAdDraftUpdate({ end_time: '2030-01-01T01:00:00Z' }, row, { now }), /1 hour/);
  assert.throws(() => buildMetaAdDraftUpdate({ start_time: '2030-01-03T00:00:00Z' }, row, { now }), /1 hour/);
  assert.throws(() => buildMetaAdDraftUpdate({ end_time: '2030-01-01T00:15:00Z' }, { ...row, start_time: '2029-12-30T00:00:00Z' }, { now }), /15 minutes/);
  assert.deepEqual(buildMetaAdDraftUpdate({ end_time: '2030-01-01T00:16:00Z' }, { ...row, start_time: '2029-12-30T00:00:00Z' }, { now }), { end_time: '2030-01-01T00:16:00.000Z' });
});

test('all inherited-AdSet markers reject local financial/schedule changes, without blocking copy edits', () => {
  for (const marker of [{ targeting: { inherited_adset: true } }, { parent_campaign_row_id: 'parent' }, { media_analysis: { use_existing_adset: true } }]) {
    for (const change of [{ budget_amount: 25 }, { start_time: '2030-01-01T00:00:00Z' }, { end_time: '2030-01-03T00:00:00Z' }]) {
      assert.throws(() => buildMetaAdDraftUpdate(change, marker), /inherited.*separate confirmed live AdSet edit/);
    }
    assert.deepEqual(buildMetaAdDraftUpdate({ headline: 'New copy' }, marker), { headline: 'New copy' });
  }
});

test('draft budget/date tool dispatch remains a local PATCH and normalizes only supported input', async () => {
  const mock = recorder();
  await executeMetaAdsTool('driftpost_update_meta_ad_draft', {
    campaign_id: 'draft', draft_version: 'version', budget_amount: 30,
    end_time: '2030-01-04T05:30:00+05:30',
  }, mock);
  assert.equal(mock.calls[0].path, '/api/automations/meta-ads/drafts/draft');
  assert.equal(mock.calls[0].options.method, 'PATCH');
  assert.deepEqual(JSON.parse(mock.calls[0].options.body), {
    draft_version: 'version', budget_amount: 30, end_time: '2030-01-04T00:00:00.000Z',
  });
});

test('actual local draft route verifies the original account/connection and never invokes live mutation', async () => {
  const source = await readFile(new URL('../src/index.js', import.meta.url), 'utf8');
  const routeSource = source.slice(source.indexOf("app.patch('/api/automations/meta-ads/drafts/:id'"), source.indexOf("app.get('/api/automations/meta-ads',"));
  for (const scenario of ['valid', 'below-minimum', 'foreign-account', 'missing-connection', 'inherited', 'stale-write', 'schedule']) {
    let handler;
    let written;
    let assetCalls = 0;
    const lookups = [];
    const predicates = [];
    const row = { id: 'draft', status: 'pending_approval', updated_at: 'version', connection_id: scenario === 'missing-connection' ? null : 'original-conn',
      ad_account_id: 'act_1', currency: 'USD', start_time: '2030-01-01T00:00:00Z', end_time: '2030-01-03T00:00:00Z',
      targeting: scenario === 'inherited' ? { inherited_adset: true } : {},
    };
    const query = {
      select() { return this; }, eq(key, value) { predicates.push([key, value]); return this; },
      update(input) { written = input; return this; },
      async maybeSingle() { return { data: written ? (scenario === 'stale-write' ? null : { ...row, ...written, updated_at: 'new-version' }) : row }; },
    };
    runInNewContext(routeSource, {
      app: { patch: (...args) => { handler = args.at(-1); } }, requireUser() {}, strictBurstLimit() {},
      supabase: { from: () => query }, normalizeMetaAdDraftChanges, buildMetaAdDraftUpdate, safeMetaAdDetail,
      getLatestMetaAdConnection: async (...args) => { lookups.push(args); return { encrypted_tokens: 'encrypted' }; },
      decryptJson: () => ({ access_token: 'private-auth' }),
      fetchMetaAdAssets: async () => {
        assetCalls++;
        return { adAccounts: [{ id: scenario === 'foreign-account' ? 'act_foreign' : 'act_1', account_status: 1, currency: 'USD', min_daily_budget: 20 }] };
      },
      requireSelectedMetaAdAccount,
    });
    const response = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await handler({ params: { id: 'draft' }, user: { id: 'owner' },
      body: { draft_version: 'version', ...(scenario === 'schedule' ? { end_time: '2030-01-04T00:00:00Z' } : { budget_amount: scenario === 'below-minimum' ? 10 : 30 }) },
    }, response);
    if (['valid', 'schedule'].includes(scenario)) {
      assert.equal(response.code, 200, scenario);
      assert.equal(response.body.campaign.id, 'draft');
      assert.equal(response.body.campaign.updated_at, 'new-version');
      assert.ok(predicates.some(([key, value]) => key === 'updated_at' && value === 'version'));
      assert.ok(predicates.some(([key, value]) => key === 'status' && value === 'pending_approval'));
      assert.equal(JSON.stringify(response.body).includes('private-auth'), false);
    } else if (scenario === 'stale-write') {
      assert.equal(response.code, 409);
    } else {
      assert.equal(response.code, 400, scenario);
      assert.equal(written, undefined, scenario);
    }
    if (['missing-connection', 'inherited', 'schedule'].includes(scenario)) {
      assert.equal(assetCalls, 0, scenario);
      assert.equal(lookups.length, 0, scenario);
    } else {
      assert.equal(assetCalls, 1, scenario);
      assert.deepEqual(lookups, [['owner', 'original-conn']]);
    }
  }
});

test('location coordinates never coerce null, booleans or empty values into a real map pin', () => {
  for (const value of [null, undefined, '', false, true]) {
    assert.throws(() => normalizeMetaAdLocations([{ lat: value, lng: 72, radius_km: 25 }]), /invalid coordinates/);
    assert.throws(() => normalizeMetaAdLocations([{ lat: 19, lng: value, radius_km: 25 }]), /invalid coordinates/);
    assert.throws(() => normalizeMetaAdLocations([{ lat: 19, lng: 72, radius_km: value }]), /between 1 and 80/);
  }
});

test('safe details project nested metadata and flag inherited budget/shared delivery without leaking internals', () => {
  const row = {
    id: 'draft', updated_at: 'version', status: 'pending_approval', budget_amount: 100,
    encrypted_tokens: 'secret', media_storage_path: 'private/user/file.mp4',
    targeting: { inherited_adset: true, access_token: 'secret', interests: [{ id: '7', name: 'Fashion', token: 'secret' }] },
    location_resolved: { display_name: 'Mumbai', encrypted_tokens: 'secret', geo_locations: { cities: [{ key: '1', token: 'secret' }] } },
    media_analysis: { use_existing_adset: true, storage_path: 'secret' },
  };
  const result = safeMetaAdDetail(row);
  assert.equal(result.draft_version, 'version');
  assert.equal(result.budget_authoritative, false);
  assert.equal(result.inherited_adset, true);
  assert.match(result.warnings.join(' '), /sibling ads/);
  assert.match(result.warnings.join(' '), /not authoritative/);
  assert.equal(JSON.stringify(result).includes('secret'), false);
  assert.equal(JSON.stringify(result).includes('private/user'), false);
  assert.deepEqual(result.targeting.interests, [{ id: '7', name: 'Fashion' }]);
});

test('safe details retain bounded failure diagnostics while redacting credentials and private paths', () => {
  const row = { id: 'draft', status: 'failed', updated_at: 'version',
    media_storage_path: 'private/user/file.mp4',
    error_message: 'Meta: Invalid creative (code 100). Bearer topsecret access_token="credential" refresh_token=othersecret '
      + 'https://graph.facebook.com/me?access_token=urlsecret private/user/file.mp4 '
      + 'EAAabcdefghijklmnopqrstuvwxyz0123456789 dpm_sensitive ' + 'detail '.repeat(100),
  };
  const detail = safeMetaAdDetail(row);
  assert.match(detail.error_message, /Invalid creative \(code 100\)/);
  assert.ok(detail.error_message.length <= 500);
  for (const value of ['topsecret', 'credential', 'othersecret', 'urlsecret', row.media_storage_path, 'EAAabcdefghijklmnopqrstuvwxyz0123456789', 'dpm_sensitive']) {
    assert.equal(detail.error_message.includes(value), false, value);
  }
  assert.deepEqual(safeMetaAdDetail(detail), detail);
  assert.equal(safeMetaAdDetail({ id: '019-only', status: 'failed', error_message: 'Missing Page permission (code 200)' }).error_message, 'Missing Page permission (code 200)');
});

test('approve and published-edit dispatch pass optional exact draft_version without making it mandatory', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ ok: true }));
  });
  for (const name of ['driftpost_approve_meta_ad', 'driftpost_edit_published_ad']) {
    assert.equal(MCP_TOOLS.find((tool) => tool.name === name).inputSchema.properties.draft_version.type, 'string');
    const args = { campaign_id: 'draft', ...(name.includes('edit_') ? { status: 'paused' } : {}) };
    await executeMcpTool(name, { ...args, draft_version: '2026-12-05T12:34:56.123456+00:00' }, { token: 'auth' }, 3001);
    assert.equal(calls.at(-1).body.draft_version, '2026-12-05T12:34:56.123456+00:00');
    await executeMcpTool(name, args, { token: 'auth' }, 3001);
    assert.equal(Object.hasOwn(calls.at(-1).body, 'draft_version'), false);
  }
});

test('actual approve/live PATCH handlers reject stale versions before connection or Meta calls; old manual calls remain allowed', async () => {
  const source = await readFile(new URL('../src/index.js', import.meta.url), 'utf8');
  for (const [method, marker, nextMarker, status] of [
    ['post', "app.post('/api/automations/meta-ads/:id/approve'", "app.post('/api/automations/meta-ads/:id/reject'", 'pending_approval'],
    ['patch', "app.patch('/api/automations/meta-ads/:id'", "app.get('/api/automations/meta-ads/campaigns'", 'published'],
  ]) {
    const routeSource = source.slice(source.indexOf(marker), source.indexOf(nextMarker));
    for (const draftVersion of ['stale', null, 'current', undefined]) {
      let handler;
      let connectionCalls = 0;
      const row = { id: 'draft', status, updated_at: 'current' };
      const query = {
        select() { return this; }, eq() { return this; },
        async single() { return { data: row }; }, async maybeSingle() { return { data: row }; },
      };
      runInNewContext(routeSource, {
        app: { [method]: (...args) => { handler = args.at(-1); } },
        requireUser() {}, strictBurstLimit() {},
        supabase: { from: () => query },
        assertMetaAdDraftVersion, normalizeMetaAdReviewChanges,
        getLatestMetaAdConnection: async () => { connectionCalls++; return null; },
      });
      const response = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
      await handler({ params: { id: 'draft' }, user: { id: 'owner' }, body: {
        ...(draftVersion !== undefined ? { draft_version: draftVersion } : {}),
        ...(method === 'patch' ? { name: 'Reviewed name' } : {}),
      } }, response);
      const stale = draftVersion !== undefined && draftVersion !== 'current';
      assert.equal(connectionCalls, stale ? 0 : 1, `${method}: ${draftVersion}`);
      assert.equal(response.code, stale ? 409 : 400, `${method}: ${draftVersion}`);
      if (stale) assert.match(response.body.error, /changed since review/);
    }
  }
});

test('summary and draft reads do not require columns from migration 021', async () => {
  const source = await readFile(new URL('../src/index.js', import.meta.url), 'utf8');
  const reads = source.slice(source.indexOf("app.get('/api/automations/meta-ads/drafts/:id'"), source.indexOf("app.post('/api/automations/meta-ads/prepare'"));
  assert.equal(reads.includes('.select(META_AD_SAFE_FIELDS'), false);
  assert.match(reads, /\.select\('\*', \{ count: 'exact' \}\)/);
  assert.match(reads, /safeMetaAdDetail/);
});

test('MCP dispatch injects auth, transmits approved review fields and reports total rather than sliced length', async (t) => {
  const calls = [];
  const mockFetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify(url.includes('/approve')
      ? { ok: true }
      : { campaigns_total: 12, campaigns_truncated: false, campaigns: Array.from({ length: 12 }, (_, i) => ({ id: String(i), status: 'pending_approval' })) }), { status: 200 });
  });
  await executeMcpTool('driftpost_approve_meta_ad', { campaign_id: 'draft', launch_status: 'PAUSED', primary_text: ' Copy ', age_min: 21 }, { token: 'injected-auth' }, 3001);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer injected-auth');
  assert.deepEqual(JSON.parse(calls[0].options.body), { launch_status: 'PAUSED', primary_text: 'Copy', age_min: 21 });
  const listed = await executeMcpTool('driftpost_list_meta_ads', { limit: 2, connection_id: 'conn' }, { token: 'injected-auth' }, 3001);
  assert.equal(listed.total, 12);
  assert.equal(listed.returned, 2);
  assert.equal(listed.truncated, true);
  assert.match(calls[1].url, /connection_id=conn/);
  await assert.rejects(executeMcpTool('driftpost_approve_meta_ad', { campaign_id: 'draft', budget_amount: null }, { token: 'auth' }, 3001));
  assert.equal(mockFetch.mock.callCount(), 2);
});

test('asset preloads contain bounded sanitized campaigns and explicit completeness counts', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    connected: true, selected_connection_id: 'conn', campaigns_total: 27, campaigns_truncated: false,
    campaigns: Array.from({ length: 27 }, (_, i) => ({
      id: String(i), status: 'pending_approval', updated_at: 'stable',
      media_storage_path: 'private/file', media_analysis: { use_existing_adset: true },
    })),
    ad_accounts: [{ id: 'act_1', name: 'Salon' }], pages: [{ id: 'page', name: 'Salon' }],
    assets_incomplete: true, asset_warnings: ['Asset discovery is capped.'],
  })));
  const result = await executeMcpTool('driftpost_get_meta_ad_assets', { connection_id: 'conn' }, { token: 'auth' }, 3001);
  assert.equal(result.selected_connection_id, 'conn');
  assert.equal(result.campaigns.length, 20);
  assert.equal(result.campaigns_total, 27);
  assert.equal(result.campaigns_truncated, true);
  assert.equal(result.total_ad_accounts, 1);
  assert.equal(result.total_pages, 1);
  assert.equal(result.assets_incomplete, true);
  assert.equal(result.campaigns[0].targeting.inherited_adset, true);
  assert.equal(JSON.stringify(result).includes('private/file'), false);
  assert.deepEqual(safeMetaAdDetail(result.campaigns[0]), result.campaigns[0]);
});

test('prepare accepts 20 map locations and rejects null coordinates before any network call', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ campaign: { id: 'draft' } }));
  });
  const args = {
    existing_media_url: 'https://www.instagram.com/reel/example/', objective: 'OUTCOME_AWARENESS',
    conversation_platform: 'none', ad_account_id: 'act_1', page_id: 'page', connection_id: 'conn',
    existing_campaign_id: 'campaign_123',
    locations: Array.from({ length: 20 }, (_, index) => ({ label: `Pin ${index}`, lat: 0, lng: 0, radius_km: 25 })),
    budget_amount: 100, start_time: '2027-01-01T00:00:00Z', end_time: '2027-01-02T00:00:00Z',
  };
  await executeMcpTool('driftpost_prepare_meta_ad', args, { token: 'auth' }, 3001);
  assert.equal(JSON.parse(calls[0].options.body.get('locations')).length, 20);
  assert.equal(calls[0].options.body.get('connection_id'), 'conn');
  assert.equal(calls[0].options.body.get('create_adset_under_campaign'), 'campaign_123');
  await assert.rejects(executeMcpTool('driftpost_prepare_meta_ad', {
    ...args, locations: [{ label: 'Invalid', lat: null, lng: 0, radius_km: 25 }],
  }, { token: 'auth' }, 3001));
  assert.equal(calls.length, 1);
});

test('unsupported live-ID batch pause/resume fails before requests can target local-row routes', async () => {
  for (const operation of ['pause', 'resume']) {
    let requests = 0;
    await assert.rejects(executeMetaAdsTool('driftpost_batch_meta_operation', {
      operation, target_type: 'adset', target_ids: ['live_meta_id'],
    }, { request: async () => { requests += 1; } }));
    assert.equal(requests, 0);
  }
});

test('safe draft details preserve new-AdSet review identity and campaign budget ownership', () => {
  const row = {
    id: 'draft', meta_campaign_id: 'parent',
    media_analysis: {
      create_adset_under_existing_campaign: true, campaign_budget_managed: true,
      parent_campaign_name: 'Verified existing campaign', parent_campaign_status: 'ACTIVE',
      access_token: 'do-not-expose',
    },
  };
  const safe = safeMetaAdDetail(row);
  assert.equal(safe.media_analysis.create_adset_under_existing_campaign, true);
  assert.equal(safe.media_analysis.parent_campaign_name, 'Verified existing campaign');
  assert.equal(safe.media_analysis.campaign_budget_managed, true);
  assert.equal(safe.budget_authoritative, false);
  assert.equal(safe.media_analysis.access_token, undefined);
  assert.throws(() => normalizeMetaAdDraftChanges({ budget_amount: 500 }, row), /parent campaign/);
  assert.equal(normalizeMetaAdDraftChanges({ headline: 'New copy' }, row).headline, 'New copy');
});

test('routes retain ownership, optimistic version/state checks and derive Instagram identity from verified Page', async () => {
  const source = await readFile(new URL('../src/index.js', import.meta.url), 'utf8');
  const draftPatch = source.slice(source.indexOf("app.patch('/api/automations/meta-ads/drafts/:id'"), source.indexOf("app.get('/api/automations/meta-ads',"));
  assert.match(draftPatch, /\.eq\('user_id', req.user.id\)/);
  assert.match(draftPatch, /\.eq\('updated_at', row.updated_at\)/);
  assert.match(draftPatch, /\.eq\('status', row.status\)/);
  assert.match(draftPatch, /pending_approval', 'failed/);
  assert.equal(draftPatch.includes('publishWithFundingCascade'), false);
  assert.equal(draftPatch.includes('updatePublishedMetaAd'), false);
  const posts = source.slice(source.indexOf("app.get('/api/automations/meta-ads/posts'"), source.indexOf("app.get('/api/automations/meta-ads/locations'"));
  assert.match(posts, /assets.pages.find/);
  assert.match(posts, /instagram_actor_id !== instagramActorId/);
});
