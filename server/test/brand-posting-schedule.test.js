import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMonthlyCalendar, computeWeeklyProgress, countSchedulePosts, localDate, normalizeSchedule, weekRange } from '../src/brand-posting-schedule.js';

const weekly = { schedule_type: 'weekly', weekly_target: 3, posting_days: [1, 3, 5], timezone: 'Asia/Kolkata' };
const entry = (id, extra = {}) => ({ platform: 'instagram', external_id: id, source: 'direct', content_type: 'reel', ...extra });
const row = (post_date, ...entries) => ({ post_date, entries });
const now = new Date('2026-12-23T18:30:00Z');

test('validates types, weekdays, dates and zones', () => {
  assert.deepEqual(normalizeSchedule({ ...weekly, posting_days: [5, 1, 3] }).posting_days, [1, 3, 5]);
  for (const patch of [{ posting_days: [] }, { posting_days: [1, 1, 3] }, { posting_days: [0, 2, 3] },
    { timezone: 'Not/AZone' }, { start_date: '2026-02-30' }, { weekly_target: 0 }])
    assert.throws(() => normalizeSchedule({ ...weekly, ...patch }));
  assert.equal(normalizeSchedule({ schedule_type: 'daily' }).weekly_target, null);
  assert.equal(normalizeSchedule({ ...weekly, weekly_target: 10, posting_days: [1, 2, 3, 4, 5, 6, 7] }).weekly_target, 10);
});
test('counts stored direct and manual posts, excludes stories and failures, deduplicates by platform', () => {
  assert.equal(countSchedulePosts([row('2026-12-21', entry('a'), entry('a'), entry('b', { content_type: 'story' }),
    entry('c', { status: 'failed' }), entry('a', { platform: 'youtube', source: 'manual' }))]), 2);
});
test('local dates and missed days respect timezone and start date', () => {
  assert.equal(localDate(now, 'Asia/Kolkata'), '2026-12-24');
  assert.equal(localDate(now, 'America/New_York'), '2026-12-23');
  const cells = computeMonthlyCalendar({ ...weekly, start_date: '2026-12-21' }, 2026, 12,
    [row('2026-12-21', entry('a'))], now);
  const cell = (date) => cells.find((c) => c.date === date);
  assert.equal(cell('2026-12-18').status, 'off');
  assert.equal(cell('2026-12-21').status, 'complete');
  assert.equal(cell('2026-12-22').status, 'off');
  assert.equal(cell('2026-12-23').status, 'missed');
  assert.equal(cell('2026-12-25').status, 'pending');
  assert.equal(cell('2026-12-25').dayOfWeek, 5);
});
test('leap years, footage and daily schedules', () => {
  const footage = computeMonthlyCalendar({ schedule_type: 'footage-based' }, 2024, 2,
    [row('2024-02-29', entry('x'))], now);
  assert.equal(footage.length, 29);
  assert.equal(footage[0].status, 'footage');
  assert.equal(footage[28].status, 'complete');
  assert.equal(footage[28].isScheduled, false);
  assert.equal(computeMonthlyCalendar({ schedule_type: 'daily' }, 2026, 12, [], now)[23].status, 'pending');
});
test('week boundaries cross months and weekly progress includes direct posts', () => {
  assert.deepEqual(weekRange('2027-01-01'), { start: '2026-12-27', end: '2027-01-02' });
  const p = computeWeeklyProgress(weekly, '2027-01-01', [row('2026-12-28', entry('a')),
    row('2026-12-30', entry('b')), row('2027-01-03', entry('c'))]);
  assert.deepEqual(p, { posted: 2, total: 3, percentage: 67 });
});
test('targets above seven allocate extra posts without treating one post as complete', () => {
  const s = { ...weekly, weekly_target: 10, posting_days: [1, 2, 3, 4, 5, 6, 7] };
  const cells = computeMonthlyCalendar(s, 2026, 12, [row('2026-12-21', entry('a'))], now);
  assert.equal(cells.find((c) => c.date === '2026-12-21').status, 'in_progress');
  assert.equal(cells.find((c) => c.date === '2026-12-21').target, 2);
});
test('daily calendar respects each connected platform target', () => {
  const rows = [row('2026-12-24', entry('a'), entry('b'), entry('c'))];
  const cells = computeMonthlyCalendar({ schedule_type: 'daily' }, 2026, 12, rows, now, { instagram: 2, youtube: 1 });
  assert.equal(cells[23].status, 'in_progress');
  rows[0].entries.push(entry('y', { platform: 'youtube' }));
  assert.equal(computeMonthlyCalendar({ schedule_type: 'daily' }, 2026, 12, rows, now,
    { instagram: 2, youtube: 1 })[23].status, 'complete');
});
