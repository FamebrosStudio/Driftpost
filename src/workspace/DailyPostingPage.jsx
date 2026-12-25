import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Clock, ExternalLink, RefreshCw, Search } from 'lucide-react';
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
    if (!token || togglingKey) return;
    const nextPosted = (brand.counts?.[platform] ?? 0) < (brand.targets?.[platform] ?? 1);
    setTogglingKey(`${brand.brand_key}:${platform}`);
    setError('');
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
      await load(date);
    } catch (e) {
      setError(e?.message || 'Could not update brand status.');
    } finally {
      setTogglingKey('');
    }
  };

  const saveTarget = useCallback(async (brand, value, platform = 'instagram') => {
    if (!token) return;
    setError('');
    try {
      await api('/api/daily-posting/target', token, {
        method: 'POST',
        body: { brand_key: brand.brand_key, brand_name: brand.brand_name, platform, daily_target: Number(value) },
      });
      await load(date);
    } catch (e) {
      setError(e?.message || 'Could not save daily target.');
    }
  }, [token, date, load]);

  const toggleBrandRow = async (brand) => {
    const platforms = brand.connected_platforms || [];
    if (!token || togglingKey || !platforms.length) return;
    if (brand.status === 'complete') {
      setTogglingKey(`${brand.brand_key}:all`);
      setError('');
      try {
        for (const pf of platforms) {
          await api('/api/daily-posting/toggle', token, {
            method: 'POST',
            body: { date, platform: pf, brand_key: brand.brand_key, brand_name: brand.brand_name, posted: false },
          });
        }
        await load(date);
      } catch (e) {
        setError(e?.message || 'Could not update brand status.');
      } finally {
        setTogglingKey('');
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
                    disabled={busy || !brand.has_platforms}
                  >
                    {isComplete ? <Check size={14} strokeWidth={3} /> : null}
                  </button>

                  <div className="dp-daily-info">
                    <div className="dp-daily-name-row">
                      <strong>{brand.brand_name}</strong>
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
                              <select aria-label={`${brand.brand_name} daily ${pf} target`} value={t} onChange={(e) => void saveTarget(brand, e.target.value, pf)}>
                                {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}/day</option>)}
                              </select>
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
