import React, { useEffect, useMemo, useState } from 'react';
import { WorkspaceNav } from './Workspace.jsx';
import { api } from '../lib.js';
import './posting-schedules.css';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const ZONES = ['Asia/Kolkata', 'UTC', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Asia/Dubai', 'Asia/Singapore'];
const monthNow = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1]; };
const draftOf = (b) => ({
  brand_key: b.brand_key, brand_name: b.brand_name, schedule_type: b.schedule_type || 'daily',
  weekly_target: b.weekly_target || 1, posting_days: b.posting_days || [],
  start_date: b.start_date || '', timezone: b.timezone || 'Asia/Kolkata',
});
const keyDate = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

export default function PostingSchedulePage({ session, onNavigate, onSignOut }) {
  const [[year, month], setMonth] = useState(monthNow);
  const [brands, setBrands] = useState([]);
  const [selected, setSelected] = useState('');
  const [filter, setFilter] = useState('');
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const token = session?.access_token;
  useEffect(() => {
    let active = true;
    if (!token) { setLoading(false); return undefined; }
    setLoading(true); setError('');
    api(`/api/brand-schedule/monthly?year=${year}&month=${month}`, token)
      .then((r) => { if (active) setBrands(r.brands || []); })
      .catch((e) => { if (active) { setBrands([]); setError(e.message || 'Could not load schedules.'); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, year, month, revision]);
  useEffect(() => {
    const b = brands.find((item) => item.brand_key === selected);
    setDraft(b ? draftOf(b) : null);
  }, [brands, selected]);
  const visible = useMemo(() => filter ? brands.filter((b) => b.brand_key === filter) : brands, [brands, filter]);
  const cells = useMemo(() => {
    const first = new Date(Date.UTC(year, month - 1, 1));
    const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return [...Array(first.getUTCDay()).fill(null), ...Array.from({ length }, (_, i) => keyDate(year, month, i + 1))];
  }, [year, month]);
  const shift = (n) => {
    const d = new Date(Date.UTC(year, month - 1 + n, 1));
    setMonth([d.getUTCFullYear(), d.getUTCMonth() + 1]);
  };
  const update = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const save = async (reset = false) => {
    if (!draft || !token) return;
    const body = reset ? { ...draft, schedule_type: 'daily', weekly_target: null, posting_days: [], start_date: null }
      : { ...draft, weekly_target: draft.schedule_type === 'weekly' ? draft.weekly_target : null,
        posting_days: draft.schedule_type === 'weekly' ? draft.posting_days : [], start_date: draft.start_date || null };
    if (body.schedule_type === 'weekly' && body.posting_days.length !== Math.min(body.weekly_target, 7)) {
      setError('Select one weekday per post, or all seven for targets above seven.'); return;
    }
    setSaving(true); setError(''); setNotice('');
    try {
      await api('/api/brand-schedule', token, { method: 'POST', body });
      setNotice('Posting schedule saved.'); setRevision((n) => n + 1);
    } catch (e) { setError(e.message || 'Could not save schedule.'); }
    finally { setSaving(false); }
  };
  return <div className="ws"><WorkspaceNav page="schedules" onNavigate={onNavigate} email={session?.user?.email}
    user={session?.user} onSignOut={onSignOut} />
    <main className="ws-main ps-page">
      <header><span className="ws-eyebrow">Publishing desk</span><h1>Brand posting schedules</h1>
        <p>Manage daily, weekly and footage-based posting plans.</p></header>
      {error && <div role="alert" className="ps-error">{error}</div>}
      {notice && <div role="status">{notice}</div>}
      <section className="ws-panel ps-panel"><h2>Configure a brand</h2>
        <label>Brand<select value={selected} onChange={(e) => { setSelected(e.target.value); setNotice(''); setError(''); }}>
          <option value="">Select a brand</option>{brands.map((b) => <option key={b.brand_key} value={b.brand_key}>{b.brand_name}</option>)}
        </select></label>
        {draft && <div className="ps-form">
          <label>Schedule type<select value={draft.schedule_type} onChange={(e) => update({ schedule_type: e.target.value })}>
            <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="footage-based">Footage-based</option>
          </select></label>
          {draft.schedule_type === 'weekly' && <>
            <label>Posts per week<select value={draft.weekly_target} onChange={(e) => update({ weekly_target: Number(e.target.value), posting_days: [] })}>
              {Array.from({ length: 10 }, (_, i) => <option key={i + 1}>{i + 1}</option>)}
            </select></label>
            <fieldset><legend>Posting days</legend><div className="ps-days">{DAYS.map((day, i) => <button type="button" key={day}
              aria-pressed={draft.posting_days.includes(i + 1)} onClick={() => update({ posting_days: draft.posting_days.includes(i + 1)
                ? draft.posting_days.filter((n) => n !== i + 1) : [...draft.posting_days, i + 1].sort((a, b) => a - b) })}>{day}</button>)}</div>
              <small>Select {Math.min(draft.weekly_target, 7)} days. Targets above seven distribute extra posts across the week.</small>
            </fieldset>
          </>}
          <label>Start date<input type="date" value={draft.start_date} onChange={(e) => update({ start_date: e.target.value })} /></label>
          <label>Timezone<select value={draft.timezone} onChange={(e) => update({ timezone: e.target.value })}>
            {[...new Set([...ZONES, draft.timezone])].map((z) => <option key={z}>{z}</option>)}
          </select></label>
          <div className="ps-actions"><button className="ws-primary" disabled={saving} onClick={() => void save()}>Save schedule</button>
            <button className="ws-secondary" disabled={saving} onClick={() => void save(true)}>Reset to daily</button></div>
        </div>}
      </section>
      <section className="ws-panel ps-panel"><h2>Weekly progress</h2>
        {loading ? <p>Loading schedules…</p> : <div className="ps-cards">{brands.map((b) => <button key={b.brand_key}
          className="ps-card" onClick={() => setSelected(b.brand_key)}>
          <strong>{b.brand_name}</strong><small>{b.schedule_type === 'footage-based' ? 'Footage-based' :
            `${b.weekly_progress.posted} of ${b.weekly_progress.total} this week`}</small>
          {b.weekly_progress.total > 0 && <progress max={100} value={b.weekly_progress.percentage} />}
        </button>)}</div>}
      </section>
      <section className="ws-panel ps-panel"><div className="ps-toolbar"><h2>Monthly calendar</h2>
        <button onClick={() => shift(-1)} aria-label="Previous month">‹</button><strong>{keyDate(year, month, 1).slice(0, 7)}</strong>
        <button onClick={() => shift(1)} aria-label="Next month">›</button>
        <select aria-label="Filter calendar by brand" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All brands</option>{brands.map((b) => <option key={b.brand_key} value={b.brand_key}>{b.brand_name}</option>)}
        </select></div>
        <p className="ps-legend">Complete · In progress · Missed · Off · Footage</p>
        <div className="ps-grid">{['Sun', ...DAYS].map((d) => <b key={d}>{d}</b>)}
          {cells.map((date, i) => date ? <div className="ps-cell" key={date}><b>{Number(date.slice(-2))}</b>
            {visible.map((b) => ({ b, cell: b.calendar.find((c) => c.date === date) }))
              .filter(({ cell }) => cell && cell.status !== 'off')
              .map(({ b, cell }) => <button key={b.brand_key} className={`ps-badge ${cell.status}`}
                title={`${b.brand_name}: ${cell.status}`} onClick={() => setSelected(b.brand_key)}>{b.brand_name}</button>)}
          </div> : <div className="ps-cell empty" key={`empty-${i}`} />)}
        </div>
      </section>
    </main>
  </div>;
}
