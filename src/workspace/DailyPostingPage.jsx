import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Clock, ExternalLink, RefreshCw, Search } from 'lucide-react';
import BrandIcon from '../brand.jsx';
import { SkeletonRows } from '../components/Skeleton.jsx';
import { api } from '../lib.js';
import { WorkspaceNav } from './Workspace.jsx';
import './workspace.css';
import './daily-posting.css';

function todayIstDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function formatResetCountdown(nextResetIso) {
  if (!nextResetIso) return 'Resets at 12:00 AM IST';
  const diffMs = Math.max(0, Date.parse(nextResetIso) - Date.now());
  const totalMins = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return `Resets at 12:00 AM IST (${hours}h ${mins}m)`;
}

function formatIstTime(iso) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

function recomputeBrandAndSummary(prevData, brandKey, mutateBrand) {
  if (!prevData || !Array.isArray(prevData.brands)) return prevData;
  const brands = prevData.brands.map((b) => {
    if (b.brand_key !== brandKey) return b;
    const next = mutateBrand({
      ...b,
      counts: { ...(b.counts || {}) },
      targets: { ...(b.targets || {}) },
      platform_status: { ...(b.platform_status || {}) },
      remaining_by_platform: { ...(b.remaining_by_platform || {}) },
      entries: Array.isArray(b.entries) ? [...b.entries] : [],
    });
    const platforms = next.connected_platforms || [];
    for (const pf of ['instagram', 'youtube', 'facebook', 'x']) {
      const c = next.counts[pf] ?? 0;
      const t = next.targets[pf] ?? 1;
      next.platform_status[pf] = c >= t ? 'complete' : c > 0 ? 'in_progress' : 'pending';
      next.remaining_by_platform[pf] = Math.max(0, t - c);
    }
    next.instagram_count = next.counts.instagram ?? 0;
    next.daily_target = next.targets.instagram ?? 1;
    next.remaining = next.remaining_by_platform.instagram ?? 0;
    next.status = !platforms.length ? 'pending'
      : platforms.every((pf) => next.platform_status[pf] === 'complete') ? 'complete'
      : platforms.some((pf) => (next.counts[pf] ?? 0) > 0) ? 'in_progress' : 'pending';
    return next;
  });
  const complete = brands.filter((b) => b.status === 'complete').length;
  const inProgress = brands.filter((b) => b.status === 'in_progress').length;
  const posts = brands.reduce((n, b) => n + Object.values(b.counts || {}).reduce((a, c) => a + c, 0), 0);
  const targets = brands.reduce((n, b) => n + (b.connected_platforms || []).reduce((a, pf) => a + (b.targets?.[pf] || 0), 0), 0);
  return {
    ...prevData,
    brands,
    summary: {
      ...(prevData.summary || {}),
      total: brands.length,
      complete,
      posted: complete,
      in_progress: inProgress,
      pending: brands.length - complete - inProgress,
      posts,
      targets,
    },
  };
}

function TargetPicker({ value, label, onChange }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <span className={`dp-target-wrap${open ? ' is-open' : ''}`} ref={wrapRef}>
      <button
        type="button"
        className="dp-target-trigger"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{value}/day</span>
        <ChevronDown size={11} className="dp-target-caret" />
      </button>
      {open ? (
        <div className="dp-target-menu" role="listbox" aria-label={label}>
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              type="button"
              role="option"
              aria-selected={n === value}
              className={`dp-target-opt${n === value ? ' is-selected' : ''}`}
              onClick={() => {
                setOpen(false);
                if (n !== value) onChange(n);
              }}
            >
              {n}/day
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}

export default function DailyPostingPage({ session, onNavigate, onSignOut }) {
  const [date, setDate] = useState(todayIstDate);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [togglingKey, setTogglingKey] = useState('');
  const [countdown, setCountdown] = useState('');

  const token = session?.access_token || '';
  const isToday = date === todayIstDate();

  const load = useCallback(async (targetDate = date, { sync = false, background = false } = {}) => {
    if (!token) return;
    if (!background) { setLoading(true); setError(''); }
    try {
      const res = await api(`/api/daily-posting?date=${encodeURIComponent(targetDate)}${sync ? '&sync=1' : '&sync=0'}`, token);
      setData(res);
      setCountdown(formatResetCountdown(res.next_reset_at));
      if (res.storage_warning && !background) setError(res.storage_warning);
      if (res.schedule_warning && !background) setError(res.schedule_warning);
    } catch (e) {
      if (!background) setError(e?.message || 'Could not load daily posting status.');
    } finally {
      if (!background) setLoading(false);
    }
  }, [token, date]);

  // Fast first paint (no sync), then refresh in the background once sync lands.
  useEffect(() => {
    void load(date, { sync: false });
    const t = window.setTimeout(() => { if (date === todayIstDate()) void load(date, { sync: true, background: true }); }, 1500);
    return () => window.clearTimeout(t);
  }, [date, load]);

  // Auto-reset in the browser right when 12:00 AM IST arrives
  useEffect(() => {
    const interval = window.setInterval(() => {
      const currentIst = todayIstDate();
      if (isToday && currentIst !== date) {
        setDate(currentIst);
        return;
      }
      if (data?.next_reset_at) {
        setCountdown(formatResetCountdown(data.next_reset_at));
      }
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [date, isToday, data?.next_reset_at]);

  const toggleBrand = async (brand, platform = 'instagram') => {
    if (!token) return;
    const currentCount = brand.counts?.[platform] ?? 0;
    const currentTarget = brand.targets?.[platform] ?? 1;
    const nextPosted = currentCount < currentTarget;
    const prevSnapshot = data;
    setError('');
    setData((prev) => recomputeBrandAndSummary(prev, brand.brand_key, (b) => {
      if (nextPosted) {
        b.counts[platform] = (b.counts[platform] ?? 0) + 1;
        b.entries.push({ platform, content_type: 'manual', source: 'manual', published_at: new Date().toISOString() });
        b.posted_at = new Date().toISOString();
      } else {
        const kept = b.entries.filter((e) => !(e.platform === platform && e.source === 'manual'));
        const removed = b.entries.length - kept.length;
        b.entries = kept;
        b.counts[platform] = Math.max(0, (b.counts[platform] ?? 0) - Math.max(1, removed));
      }
      return b;
    }));
    try {
      await api('/api/daily-posting/toggle', token, {
        method: 'POST',
        body: {
          date, platform,
          brand_key: brand.brand_key,
          brand_name: brand.brand_name,
          posted: nextPosted,
        },
      });
      if (brand.schedule_type && brand.schedule_type !== 'daily') void load(date, { background: true });
    } catch (e) {
      setData(prevSnapshot);
      setError(e?.message || 'Could not update brand status.');
    }
  };

  const saveTarget = useCallback(async (brand, value, platform = 'instagram') => {
    if (!token) return;
    const nextTarget = Math.min(10, Math.max(1, Number(value) || 1));
    const prevSnapshot = data;
    setError('');
    setData((prev) => recomputeBrandAndSummary(prev, brand.brand_key, (b) => {
      b.targets[platform] = nextTarget;
      return b;
    }));
    try {
      await api('/api/daily-posting/target', token, {
        method: 'POST',
        body: { brand_key: brand.brand_key, brand_name: brand.brand_name, platform, daily_target: nextTarget },
      });
    } catch (e) {
      setData(prevSnapshot);
      setError(e?.message || 'Could not save daily target.');
    }
  }, [token, data]);

  const toggleBrandRow = async (brand) => {
    const platforms = brand.connected_platforms || [];
    if (!token || !platforms.length) return;
    if (brand.status === 'complete') {
      const prevSnapshot = data;
      setError('');
      setData((prev) => recomputeBrandAndSummary(prev, brand.brand_key, (b) => {
        for (const pf of platforms) {
          const kept = b.entries.filter((e) => !(e.platform === pf && e.source === 'manual'));
          const removed = b.entries.length - kept.length;
          b.entries = kept;
          b.counts[pf] = Math.max(0, (b.counts[pf] ?? 0) - Math.max(1, removed));
        }
        return b;
      }));
      try {
        await Promise.all(platforms.map((pf) => api('/api/daily-posting/toggle', token, {
          method: 'POST',
          body: { date, platform: pf, brand_key: brand.brand_key, brand_name: brand.brand_name, posted: false },
        })));
      } catch (e) {
        setData(prevSnapshot);
        setError(e?.message || 'Could not update brand status.');
      }
      return;
    }
    const nextPf = platforms.find((pf) => (brand.counts?.[pf] ?? 0) < (brand.targets?.[pf] ?? 1)) || platforms[0];
    await toggleBrand(brand, nextPf);
  };

  const brands = useMemo(() => {
    const list = Array.isArray(data?.brands) ? data.brands : [];
    const q = query.trim().toLowerCase();
    return list.filter((b) => {
      if (filter === 'complete' && b.status !== 'complete') return false;
      if (filter === 'in_progress' && b.status !== 'in_progress') return false;
      if (filter === 'pending' && b.status !== 'pending') return false;
      if (filter === 'missed' && b.status !== 'missed') return false;
      if (q && !b.brand_name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, filter, query]);

  const summary = data?.summary || { total: 0, complete: 0, in_progress: 0, pending: 0, posts: 0, targets: 0 };
  const pct = summary.total ? Math.round((summary.complete / summary.total) * 100) : 0;

  return (
    <div className="ws">
      <WorkspaceNav
        page="daily-posting"
        onNavigate={onNavigate}
        email={session?.user?.email}
        user={session?.user}
        onSignOut={onSignOut}
      />
      <main className="ws-main dp-daily-page">
        <header className="dp-daily-header">
          <div>
            <span className="ws-eyebrow">Daily posting tracker · IST</span>
            <h1>{isToday ? 'Today’s Brand Checklist' : `Posting Log · ${date}`}</h1>
            <p className="dp-daily-sub">
              Counts only successful posts on Instagram, YouTube, Facebook and X — from Driftpost or posted directly on each platform. Stories and failed posts never count. A brand is complete only when every connected platform meets its target. Resets at midnight IST.
            </p>
          </div>
          <div className="dp-daily-header-controls">
            <span className="dp-daily-reset-pill" title="Statuses are keyed by IST date and reset every night at 12:00 AM IST">
              <Clock size={13} />
              <span>{countdown || 'Resets at 12:00 AM IST'}</span>
            </span>
            <input
              type="date"
              className="dp-daily-date"
              aria-label="Select posting date (IST)"
              value={date}
              max={todayIstDate()}
              onChange={(e) => setDate(e.target.value || todayIstDate())}
            />
            <button type="button" className="ws-secondary dp-daily-refresh" onClick={() => void load(date, { sync: true })} disabled={loading || !isToday}>
              <RefreshCw size={14} className={loading ? 'dp-spin' : ''} />
              <span>Sync All Platforms</span>
            </button>
          </div>
        </header>

        <section className="dp-daily-stats" aria-label="Daily posting summary">
          <div className="ws-stat"><span>Complete</span><strong>{summary.complete}</strong><small>{pct}% of active brands</small></div>
          <div className="ws-stat"><span>In progress</span><strong>{summary.in_progress}</strong><small>{data?.day_of_week || ''} · {date}</small></div>
          <div className="ws-stat"><span>Pending</span><strong>{summary.pending}</strong><small>{summary.posts || 0} of {summary.targets || 0} posts across connected platforms</small></div>
        </section>

        <div className="dp-daily-progress-wrap" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="dp-daily-progress-fill" style={{ width: `${pct}%` }} />
        </div>

        <section className="dp-daily-toolbar">
          <div className="dp-daily-tabs" role="tablist" aria-label="Filter brands">
            {[
              ['all', `All (${summary.total})`],
              ['pending', `Pending (${summary.pending})`],
              ['in_progress', `In progress (${summary.in_progress})`],
              ['complete', `Complete (${summary.complete})`],
              ['missed', `Missed (${data?.brands?.filter((b) => b.status === 'missed').length || 0})`],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={filter === id}
                className={`dp-daily-tab${filter === id ? ' is-active' : ''}`}
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="dp-daily-search">
            <Search size={14} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search brand…"
              aria-label="Search brand"
            />
          </label>
        </section>

        {error ? <div className="auto-banner is-error">{error}</div> : null}

        {loading && !data ? (
          <SkeletonRows count={6} />
        ) : !brands.length ? (
          <div className="ws-panel dp-daily-empty">
            {query ? `No brands matched “${query}”.` : filter === 'pending' ? 'All active brands have met their daily posting targets for this date.' : 'No brands to show.'}
          </div>
        ) : (
          <div className="dp-daily-list">
            {brands.map((brand) => {
              const isComplete = brand.status === 'complete';
              const isPartial = brand.status === 'in_progress';
              const busy = togglingKey.startsWith(`${brand.brand_key}:`);
              return (
                <article
                  key={brand.brand_key}
                  className={`dp-daily-row${isComplete ? ' is-posted' : ''}${isPartial ? ' is-partial' : ''}${brand.has_platforms ? '' : ' is-unconnected'}`}
                >
                  <button
                    type="button"
                    className={`dp-daily-check${isComplete ? ' is-checked' : ''}`}
                    aria-pressed={isComplete}
                    aria-label={isComplete ? `Clear ${brand.brand_name}'s manual posts for today` : `Count one manual post for ${brand.brand_name}`}
                    onClick={() => void toggleBrandRow(brand)}
                    disabled={busy || !brand.has_platforms || (brand.schedule_type && brand.schedule_type !== 'daily')}
                  >
                    {isComplete ? <Check size={14} strokeWidth={3} /> : null}
                  </button>

                  <div className="dp-daily-info">
                    <div className="dp-daily-name-row">
                      <strong>{brand.brand_name}</strong>
                      {brand.schedule_type === 'weekly' && <span className="dp-daily-time">{brand.weekly_progress?.posted}/{brand.weekly_progress?.total} this week · {brand.schedule_status === 'off' ? 'No post scheduled' : brand.status}{brand.next_post_date ? ` · Next ${brand.next_post_date}` : ''}</span>}
                      {brand.schedule_type === 'footage-based' && <span className="dp-daily-time">{brand.monthly_post_count || 0} published this month · Footage-based</span>}
                      {!brand.has_platforms ? (
                        <span className="dp-daily-unconnected">No platforms connected — connect this brand to start tracking.</span>
                      ) : (
                      <span className="dp-daily-platforms">
                        {(brand.connected_platforms || []).map((pf) => {
                          const c = brand.counts?.[pf] ?? 0; const t = brand.targets?.[pf] ?? 1;
                          const st = brand.platform_status?.[pf] || 'pending';
                          return (
                            <span key={pf} className={`dp-daily-pf ${st}`}>
                              <button type="button" title={`Toggle one manual ${pf} post for ${brand.brand_name}`} disabled={togglingKey === `${brand.brand_key}:${pf}`} onClick={() => void toggleBrand(brand, pf)}><strong>{c}/{t}</strong> {pf}</button>
                              <i aria-hidden="true">·</i>
                              <TargetPicker
                                value={t}
                                label={`${brand.brand_name} daily ${pf} target`}
                                onChange={(nextVal) => void saveTarget(brand, nextVal, pf)}
                              />
                            </span>
                          );
                        })}
                      </span>
                      )}
                      {brand.posted_at && (isComplete || isPartial) ? (
                        <span className="dp-daily-time">{formatIstTime(brand.posted_at)} IST</span>
                      ) : null}
                    </div>

                    <div className="dp-daily-meta">
                      {brand.entries?.length ? (
                        brand.entries.filter((entry) => entry.content_type !== 'story').map((entry, idx) => (
                          <span key={`${brand.brand_key}-${idx}`} className="dp-daily-pill">
                            {entry.platform ? <BrandIcon id={entry.platform} size={12} /> : null}
                            <span>
                              {[entry.platform, entry.content_type].filter(Boolean).join(' · ') || 'Manual tick'}
                            </span>
                            {entry.url ? (
                              <a href={entry.url} target="_blank" rel="noreferrer" aria-label="Open published post">
                                <ExternalLink size={11} />
                              </a>
                            ) : null}
                          </span>
                        ))
                      ) : (
                        <span className="dp-daily-connected">No posts yet today</span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
