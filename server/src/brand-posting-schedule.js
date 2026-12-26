// Calendar and validation helpers for per-brand posting plans.
// Date-only arithmetic is performed in UTC. The plan's timezone determines today.
const TYPES = ['daily', 'weekly', 'footage-based'];
const ISO_DAY = 86400000;

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
function dateValue(value) {
  if (!validDate(value)) throw new Error('Invalid date');
  return new Date(`${value}T00:00:00Z`);
}
function iso(d) { return d.toISOString().slice(0, 10); }
function weekday(d) { return d.getUTCDay() || 7; }
export function localDate(now, timezone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function normalizeSchedule(input = {}) {
  const schedule_type = input.schedule_type;
  if (!TYPES.includes(schedule_type)) throw new Error('Invalid schedule type');
  const timezone = input.timezone || 'Asia/Kolkata';
  if (typeof timezone !== 'string') throw new Error('Invalid timezone');
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }); }
  catch { throw new Error('Invalid timezone'); }
  const start_date = input.start_date || null;
  if (start_date && !validDate(start_date)) throw new Error('Invalid start date');
  let weekly_target = null;
  let posting_days = [];
  if (schedule_type === 'weekly') {
    weekly_target = input.weekly_target;
    if (!Number.isInteger(weekly_target) || weekly_target < 1 || weekly_target > 10) throw new Error('Weekly target must be 1–10');
    if (!Array.isArray(input.posting_days) || input.posting_days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)
      || new Set(input.posting_days).size !== input.posting_days.length
      || input.posting_days.length !== Math.min(weekly_target, 7)) {
      throw new Error('Select one weekday per post, or all seven for targets above seven');
    }
    posting_days = [...input.posting_days].sort((a, b) => a - b);
  }
  return { schedule_type, weekly_target, posting_days, start_date, timezone };
}

// Rows use the same entry shape as recordDailyBrandPost. Status is optional.
export function countSchedulePosts(rows = []) {
  const seen = new Set();
  let count = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    for (const e of Array.isArray(row?.entries) ? row.entries : []) {
      if (!e || String(e.content_type || '').toLowerCase() === 'story') continue;
      if (e.status && !['success', 'published', 'completed'].includes(String(e.status).toLowerCase())) continue;
      const id = e.external_id || e.url;
      if (id) {
        const key = `${String(e.platform || '').toLowerCase()}:${id}`;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      count += 1;
    }
  }
  return count;
}
function countOn(rows, date) {
  return countSchedulePosts((Array.isArray(rows) ? rows : []).filter((r) => String(r.post_date || '').slice(0, 10) === date));
}
function quota(schedule, day) {
  if (schedule.schedule_type === 'daily') return 1;
  if (schedule.schedule_type !== 'weekly') return 0;
  const days = schedule.posting_days || [];
  const index = days.indexOf(day);
  if (index < 0 || !days.length) return 0;
  return Math.floor(schedule.weekly_target / days.length) + (index < schedule.weekly_target % days.length ? 1 : 0);
}
export function computeMonthlyCalendar(schedule, year, month, dailyRows = [], now = new Date(), dailyTargets = null) {
  const s = normalizeSchedule(schedule);
  if (!Number.isInteger(year) || year < 1900 || year > 9999 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error('Invalid month or year');
  }
  const today = localDate(now, s.timezone);
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length }, (_, i) => {
    const d = new Date(Date.UTC(year, month - 1, i + 1));
    const date = iso(d);
    const dayOfWeek = weekday(d);
    const required = s.start_date && date < s.start_date ? 0 : quota(s, dayOfWeek);
    const count = countOn(dailyRows, date);
    const targets = s.schedule_type === 'daily' && dailyTargets && Object.keys(dailyTargets).length
      ? Object.entries(dailyTargets).filter(([, n]) => Number.isInteger(n) && n > 0) : [];
    const dayRows = (Array.isArray(dailyRows) ? dailyRows : []).filter((r) => String(r.post_date || '').slice(0, 10) === date);
    const platformComplete = targets.length > 0 && targets.every(([platform, n]) =>
      countSchedulePosts(dayRows.map((r) => ({ entries: (r.entries || []).filter((e) => e.platform === platform) }))) >= n);
    let status = 'off';
    if (s.schedule_type === 'footage-based' && (!s.start_date || date >= s.start_date)) status = count ? 'complete' : 'footage';
    else if (required) status = (targets.length ? platformComplete : count >= required) ? 'complete' : count ? 'in_progress' : date < today ? 'missed' : 'pending';
    else if (count) status = 'complete';
    return { date, dayOfWeek, isScheduled: required > 0, status, count, target: required };
  });
}
export function weekRange(date) {
  const d = dateValue(date);
  const start = new Date(d.getTime() - d.getUTCDay() * ISO_DAY);
  return { start: iso(start), end: iso(new Date(start.getTime() + 6 * ISO_DAY)) };
}
export function computeWeeklyProgress(schedule, date, dailyRows = []) {
  const s = normalizeSchedule(schedule);
  const dateString = date instanceof Date ? localDate(date, s.timezone) : date;
  const { start, end } = weekRange(dateString);
  const total = s.schedule_type === 'weekly' ? s.weekly_target : s.schedule_type === 'daily' ? 7 : 0;
  if (!total) return { posted: 0, total: 0, percentage: 0 };
  const rows = (Array.isArray(dailyRows) ? dailyRows : []).filter((r) => {
    const d = String(r.post_date || '').slice(0, 10);
    return d >= start && d <= end && (!s.start_date || d >= s.start_date);
  });
  const posted = Math.min(total, countSchedulePosts(rows));
  return { posted, total, percentage: Math.round(posted / total * 100) };
}
