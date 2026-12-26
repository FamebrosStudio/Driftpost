import { computeMonthlyCalendar, computeWeeklyProgress, countSchedulePosts, localDate, normalizeSchedule, weekRange } from './brand-posting-schedule.js';

const DEFAULT = { schedule_type: 'daily', weekly_target: null, posting_days: [], start_date: null, timezone: 'Asia/Kolkata' };
const DAY = 86400000;
const iso = (d) => d.toISOString().slice(0, 10);
const shift = (s, n) => iso(new Date(Date.parse(s + 'T00:00:00Z') + n * DAY));
function checked(result) {
  if (result.error) throw result.error;
  return result.data || [];
}
async function readRows(db, userId, from, to) {
  const rows = [];
  for (let offset = 0; offset < 100000; offset += 1000) {
    const page = checked(await db.from('daily_brand_posts').select('brand_key,post_date,entries,source')
      .eq('user_id', userId).gte('post_date', from).lte('post_date', to)
      .order('post_date').order('brand_key').range(offset, offset + 999));
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
  throw new Error('Posting history exceeds the supported query size.');
}
async function readSchedules(db, userId) {
  return checked(await db.from('brand_posting_schedules').select('*').eq('user_id', userId));
}
export async function enrichRoster(db, userId, roster, date) {
  try {
    const schedules = await readSchedules(db, userId);
    if (!schedules.length) return roster;
    const monthStart = date.slice(0, 7) + '-01';
    const week = weekRange(date);
    const [year, month] = date.split('-').map(Number);
    const monthEnd = iso(new Date(Date.UTC(year, month, 0)));
    const rows = await readRows(db, userId, [monthStart, week.start].sort()[0], [monthEnd, week.end, shift(date, 14)].sort().at(-1));
    const byKey = new Map(schedules.map((s) => [s.brand_key, s]));
    const brands = roster.brands.map((brand) => {
      const raw = byKey.get(brand.brand_key);
      if (!raw) return brand;
      const s = normalizeSchedule(raw);
      const own = rows.filter((r) => r.brand_key === brand.brand_key);
      const cell = computeMonthlyCalendar(s, year, month, own).find((c) => c.date === date);
      const progress = computeWeeklyProgress(s, date, own);
      const monthCount = countSchedulePosts(own.filter((r) => r.post_date.startsWith(date.slice(0, 7))));
      let status = brand.status;
      if (s.start_date && date < s.start_date) status = 'off';
      else if (s.schedule_type === 'weekly') {
        status = progress.posted >= progress.total ? 'complete' : !cell?.isScheduled ? 'off'
          : cell.status === 'missed' ? 'missed' : progress.posted ? 'in_progress' : 'pending';
      } else if (s.schedule_type === 'footage-based') status = monthCount ? 'complete' : 'footage';
      return { ...brand, ...s, status, schedule_status: cell?.status || 'off', weekly_progress: progress,
        monthly_post_count: monthCount, next_post_date: computeNext(s, date, own) };
    });
    const complete = brands.filter((b) => b.status === 'complete').length;
    const in_progress = brands.filter((b) => b.status === 'in_progress').length;
    const pending = brands.filter((b) => b.status === 'pending').length;
    return { ...roster, brands, summary: { ...roster.summary, complete, posted: complete, in_progress, pending } };
  } catch (err) {
    return { ...roster, schedule_warning: 'Posting schedules unavailable. Check migration 028.' };
  }
}
function computeNext(s, date, rows) {
  if (s.schedule_type !== 'weekly') return null;
  for (let i = 0; i <= 14; i++) {
    const d = shift(date, i);
    const day = new Date(d + 'T00:00:00Z').getUTCDay() || 7;
    const index = s.posting_days.indexOf(day);
    const target = index < 0 ? 0 : Math.floor(s.weekly_target / s.posting_days.length)
      + (index < s.weekly_target % s.posting_days.length ? 1 : 0);
    if ((!s.start_date || d >= s.start_date) && target &&
      countSchedulePosts(rows.filter((r) => r.post_date === d)) < target) return d;
  }
  return null;
}

export function registerBrandScheduleRoutes(app, { db, requireUser, burstLimit, normalizeBrandKey, buildDailyBrandRoster, canUsePrivateBrandData }) {
  app.get('/api/brand-schedule/monthly', requireUser, burstLimit, async (req, res) => {
    const year = Number(req.query.year), month = Number(req.query.month);
    if (!Number.isInteger(year) || year < 1900 || year > 9998 || !Number.isInteger(month) || month < 1 || month > 12)
      return res.status(400).json({ error: 'Invalid year or month.' });
    try {
      const user = req.user.id;
      const [schedules, targets, groups, connections] = await Promise.all([
        readSchedules(db, user),
        db.from('brand_daily_targets').select('brand_key,brand_name,platform,daily_target').eq('user_id', user).then(checked),
        db.from('account_groups').select('id,name,account_ids,platforms').eq('user_id', user).then(checked),
        db.from('platform_connections').select('id,platform,account_name').eq('user_id', user).then(checked),
      ]);
      const first = iso(new Date(Date.UTC(year, month - 1, 1)));
      const last = iso(new Date(Date.UTC(year, month, 0)));
      const rows = await readRows(db, user, shift(first, -7), shift(last, 7));
      const roster = buildDailyBrandRoster({ targets, accountGroups: groups, connections,
        includeActiveRoster: canUsePrivateBrandData(req.user) });
      const map = new Map(roster.brands.map((b) => [b.brand_key, b]));
      for (const s of schedules) map.set(s.brand_key, { ...map.get(s.brand_key), ...s });
      const brands = [...map.values()].map((b) => {
        const s = normalizeSchedule({ ...DEFAULT, ...b });
        const today = localDate(new Date(), s.timezone);
        const reference = today >= first && today <= last ? today : first;
        const own = rows.filter((r) => r.brand_key === b.brand_key);
        return { brand_key: b.brand_key, brand_name: b.brand_name, ...s,
          calendar: computeMonthlyCalendar(s, year, month, own, new Date(), Object.fromEntries(
            (b.connected_platforms || []).map((p) => [p, b.targets?.[p] || 1])
          )).map((cell) => ({
            ...cell, entries: own.filter((r) => r.post_date === cell.date).flatMap((r) => (r.entries || [])
              .map(({ platform, content_type, source, url }) => ({ platform, content_type, source, url }))),
          })),
          weekly_progress: computeWeeklyProgress(s, reference, own) };
      }).sort((a, b) => a.brand_name.localeCompare(b.brand_name));
      res.json({ year, month, brands });
    } catch { res.status(500).json({ error: 'Could not load brand schedules. Check migration 028.' }); }
  });
  app.get('/api/brand-schedule', requireUser, burstLimit, async (req, res) => {
    const key = normalizeBrandKey(req.query.brand_key || '');
    if (!key) return res.status(400).json({ error: 'Select a valid brand.' });
    try {
      const { data, error } = await db.from('brand_posting_schedules').select('*')
        .eq('user_id', req.user.id).eq('brand_key', key).maybeSingle();
      if (error) throw error;
      res.json({ schedule: data || null });
    } catch { res.status(500).json({ error: 'Could not load the brand schedule.' }); }
  });
  app.post('/api/brand-schedule', requireUser, burstLimit, async (req, res) => {
    const key = normalizeBrandKey(req.body?.brand_key || req.body?.brand_name || '');
    const name = String(req.body?.brand_name || '').trim().slice(0, 140);
    if (!key || !name) return res.status(400).json({ error: 'Select a valid brand.' });
    let schedule;
    try { schedule = normalizeSchedule(req.body); }
    catch (e) { return res.status(400).json({ error: e.message }); }
    try {
      const { data, error } = await db.from('brand_posting_schedules').upsert({
        user_id: req.user.id, brand_key: key, brand_name: name, ...schedule, updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,brand_key' }).select('*').single();
      if (error) throw error;
      res.json({ ok: true, schedule: data });
    } catch { res.status(500).json({ error: 'Could not save the brand schedule.' }); }
  });
}
