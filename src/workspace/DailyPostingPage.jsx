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

  const load = useCallback(async (targetDate = date) => {
    if (!token) return;
    setLoading(true);
    setError('');
    try {
      const res = await api(`/api/daily-posting?date=${encodeURIComponent(targetDate)}`, token);
      setData(res);
      setCountdown(formatResetCountdown(res.next_reset_at));
      if (res.storage_warning) setError(res.storage_warning);
    } catch (e) {
      setError(e?.message || 'Could not load daily posting status.');
    } finally {
      setLoading(false);
    }
  }, [token, date]);

  useEffect(() => {
    void load(date);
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

  const toggleBrand = async (brand) => {
    if (!token || togglingKey) return;
    const nextPosted = brand.status !== 'posted';
    setTogglingKey(brand.brand_key);
    setError('');
    try {
      await api('/api/daily-posting/toggle', token, {
        method: 'POST',
        body: {
          date,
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

  const brands = useMemo(() => {
    const list = Array.isArray(data?.brands) ? data.brands : [];
    const q = query.trim().toLowerCase();
    return list.filter((b) => {
      if (filter === 'posted' && b.status !== 'posted') return false;
      if (filter === 'pending' && b.status !== 'pending') return false;
      if (q && !b.brand_name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, filter, query]);

  const summary = data?.summary || { total: 0, posted: 0, pending: 0 };
  const pct = summary.total ? Math.round((summary.posted / summary.total) * 100) : 0;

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
              Brands tick automatically when Driftpost publishes a reel, photo, creative, or static post. Failed posts are never ticked.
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
            <button
              type="button"
              className="ws-secondary dp-daily-refresh"
              onClick={() => void load(date)}
              disabled={loading}
            >
              <RefreshCw size={14} className={loading ? 'dp-spin' : ''} />
              <span>Refresh</span>
            </button>
          </div>
        </header>

        <section className="dp-daily-stats" aria-label="Daily posting summary">
          <div className="ws-stat">
            <span>Posted</span>
            <strong>{summary.posted}</strong>
            <small>{pct}% of active brands</small>
          </div>
          <div className="ws-stat">
            <span>Pending</span>
            <strong>{summary.pending}</strong>
            <small>{data?.day_of_week || ''} · {date}</small>
          </div>
          <div className="ws-stat">
            <span>Total brands</span>
            <strong>{summary.total}</strong>
            <small>Auto + manual ticks</small>
          </div>
        </section>

        <div className="dp-daily-progress-wrap" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="dp-daily-progress-fill" style={{ width: `${pct}%` }} />
        </div>

        <section className="dp-daily-toolbar">
          <div className="dp-daily-tabs" role="tablist" aria-label="Filter brands">
            {[
              ['all', `All (${summary.total})`],
              ['pending', `Pending (${summary.pending})`],
              ['posted', `Posted (${summary.posted})`],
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
            {query ? `No brands matched “${query}”.` : filter === 'pending' ? 'All active brands have been posted for this date.' : 'No brands to show.'}
          </div>
        ) : (
          <div className="dp-daily-list">
            {brands.map((brand) => {
              const isPosted = brand.status === 'posted';
              const busy = togglingKey === brand.brand_key;
              return (
                <article
                  key={brand.brand_key}
                  className={`dp-daily-row${isPosted ? ' is-posted' : ''}`}
                >
                  <button
                    type="button"
                    className={`dp-daily-check${isPosted ? ' is-checked' : ''}`}
                    aria-pressed={isPosted}
                    aria-label={isPosted ? `Mark ${brand.brand_name} as pending` : `Mark ${brand.brand_name} as posted`}
                    disabled={busy}
                    onClick={() => void toggleBrand(brand)}
                  >
                    {isPosted ? <Check size={14} strokeWidth={3} /> : null}
                  </button>

                  <div className="dp-daily-info">
                    <div className="dp-daily-name-row">
                      <strong>{brand.brand_name}</strong>
                      <span className={`dp-daily-badge ${isPosted ? 'is-posted' : 'is-pending'}`}>
                        {isPosted ? (brand.source === 'manual' ? 'Posted · Manual' : 'Posted · Auto') : 'Pending'}
                      </span>
                      {brand.posted_at && isPosted ? (
                        <span className="dp-daily-time">{formatIstTime(brand.posted_at)} IST</span>
                      ) : null}
                    </div>

                    <div className="dp-daily-meta">
                      {isPosted && brand.entries?.length ? (
                        brand.entries.map((entry, idx) => (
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
                      ) : brand.connected_platforms?.length ? (
                        <span className="dp-daily-connected">
                          Connected: {brand.connected_platforms.join(', ')}
                        </span>
                      ) : (
                        <span className="dp-daily-connected">Not posted yet today</span>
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
