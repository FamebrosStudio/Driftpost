import test from 'node:test';
import assert from 'node:assert/strict';
import { registerBrandScheduleRoutes } from '../src/brand-schedule-routes.js';

function setup() {
  const routes = new Map(), calls = [];
  const app = { get: (p, ...h) => routes.set('GET ' + p, h.at(-1)), post: (p, ...h) => routes.set('POST ' + p, h.at(-1)) };
  const db = { from(table) {
    const q = { select() { return q; }, eq(k, v) { calls.push([table, k, v]); return q; },
      maybeSingle() { return Promise.resolve({ data: null }); },
      upsert(value, opts) { calls.push([table, 'upsert', value, opts]); return q; },
      single() { return Promise.resolve({ data: calls.findLast((c) => c[1] === 'upsert')?.[2] }); } };
    return q;
  } };
  registerBrandScheduleRoutes(app, { db, requireUser() {}, burstLimit() {},
    normalizeBrandKey: (s) => String(s).trim().toLowerCase(), buildDailyBrandRoster() {}, canUsePrivateBrandData() {} });
  return { routes, calls };
}
function response() {
  return { statusCode: 200, status(n) { this.statusCode = n; return this; }, json(value) { this.value = value; return this; } };
}
test('writes use authenticated user id and reject invalid schedules', async () => {
  const { routes, calls } = setup();
  const handler = routes.get('POST /api/brand-schedule');
  const res = response();
  await handler({ user: { id: 'owner' }, body: { user_id: 'other', brand_key: 'Brand', brand_name: 'Brand',
    schedule_type: 'weekly', weekly_target: 2, posting_days: [1, 4] } }, res);
  assert.equal(res.value.schedule.user_id, 'owner');
  assert.deepEqual(calls[0][3], { onConflict: 'user_id,brand_key' });
  const invalid = response();
  await handler({ user: { id: 'owner' }, body: { brand_name: 'Brand', schedule_type: 'weekly', weekly_target: 2, posting_days: [] } }, invalid);
  assert.equal(invalid.statusCode, 400);
});
test('reads are scoped to the authenticated user and invalid months are rejected', async () => {
  const { routes, calls } = setup();
  await routes.get('GET /api/brand-schedule')({ user: { id: 'owner' }, query: { brand_key: 'Brand' } }, response());
  assert.deepEqual(calls, [['brand_posting_schedules', 'user_id', 'owner'], ['brand_posting_schedules', 'brand_key', 'brand']]);
  const res = response();
  await routes.get('GET /api/brand-schedule/monthly')({ user: { id: 'owner' }, query: { year: 2026, month: 13 } }, res);
  assert.equal(res.statusCode, 400);
});
