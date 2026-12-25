import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock,
  Copy,
  FileText,
  Film,
  Heart,
  Image as ImageIcon,
  Layers,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import BrandIcon from '../brand.jsx';
import { SkeletonRows } from '../components/Skeleton.jsx';
import { api } from '../lib.js';
import { WorkspaceNav } from './Workspace.jsx';
import './workspace.css';
import './instagram-analytics.css';

function fmtNum(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 10_000) return `${(v / 1_000).toFixed(1)}K`;
  return v.toLocaleString();
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function AccountPicker({ accounts, selectedId, onSelect, disabled }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const selected = accounts.find((a) => a.id === selectedId);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return accounts;
    return accounts.filter((a) => String(a.name || '').toLowerCase().includes(needle));
  }, [accounts, q]);

  return (
    <div className={`iga-picker${open ? ' is-open' : ''}`} ref={wrapRef}>
      <button
        type="button"
        className="iga-picker-trigger"
        disabled={disabled || !accounts.length}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <BrandIcon id="instagram" size={14} />
        <span className="iga-picker-label">
          {selected ? selected.name : accounts.length ? 'Choose Instagram account' : 'No Instagram accounts'}
        </span>
        <ChevronDown size={13} className="iga-picker-caret" />
      </button>
      {open ? (
        <div className="iga-picker-menu" role="listbox" aria-label="Select Instagram account">
          {accounts.length > 5 ? (
            <label className="iga-picker-search">
              <Search size={13} />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Filter brands…"
                autoFocus
              />
            </label>
          ) : null}
          <div className="iga-picker-list">
            {filtered.length ? filtered.map((acc) => (
              <button
                key={acc.id}
                type="button"
                role="option"
                aria-selected={acc.id === selectedId}
                className={`iga-picker-opt${acc.id === selectedId ? ' is-selected' : ''}`}
                onClick={() => {
                  onSelect(acc.id);
                  setOpen(false);
                  setQ('');
                }}
              >
                <span className="iga-picker-opt-name">{acc.name}</span>
                {acc.metrics?.followers != null ? (
                  <span className="iga-picker-opt-meta">{fmtNum(acc.metrics.followers)}</span>
                ) : null}
              </button>
            )) : <div className="iga-picker-empty">No matching accounts</div>}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function InstagramAnalyticsPage({ session, onNavigate, onSignOut }) {
  const token = session?.access_token || '';
  const [accounts, setAccounts] = useState([]);
  const [accountsBusy, setAccountsBusy] = useState(true);
  const [accountsError, setAccountsError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [period, setPeriod] = useState('30');
  const [formatFilter, setFormatFilter] = useState('all');
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  const [copiedIdx, setCopiedIdx] = useState(-1);

  // Collapsible WhatsApp report drawer
  const [reportOpen, setReportOpen] = useState(false);
  const [reportText, setReportText] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [reportCopied, setReportCopied] = useState(false);

  // Real AI Reel & Growth explanation
  const [aiExplain, setAiExplain] = useState(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiTick, setAiTick] = useState(0);

  // Load connected Instagram accounts
  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    setAccountsBusy(true);
    setAccountsError('');
    api('/api/analytics/accounts', token)
      .then((res) => {
        if (!active) return;
        const ig = (res.accounts || [])
          .filter((a) => a.platform === 'instagram')
          .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
        setAccounts(ig);
        setSelectedId((prev) => (prev && ig.some((a) => a.id === prev) ? prev : (ig[0]?.id || '')));
      })
      .catch((e) => {
        if (active) setAccountsError(e?.message || 'Could not load connected Instagram accounts.');
      })
      .finally(() => {
        if (active) setAccountsBusy(false);
      });
    return () => { active = false; };
  }, [token, refreshTick]);

  // Load rich Instagram analytics for selected account + period
  useEffect(() => {
    if (!token || !selectedId) {
      setAnalytics(null);
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError('');
    setReportText('');
    setReportOpen(false);
    api(`/api/analytics/instagram/${encodeURIComponent(selectedId)}?period=${encodeURIComponent(period)}`, token)
      .then((res) => {
        if (active) setAnalytics(res);
      })
      .catch((e) => {
        if (active) {
          setAnalytics(null);
          setError(e?.message || 'Could not load Instagram analytics for this account.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [token, selectedId, period, refreshTick]);

  // Automatically fetch real AI explanation once analytics data loads
  useEffect(() => {
    if (!token || !analytics) {
      setAiExplain(null);
      return undefined;
    }
    let active = true;
    setAiBusy(true);
    api('/api/analytics/instagram/ai-explain', token, {
      method: 'POST',
      body: {
        brand_name: analytics.account_name || analytics.profile?.name || 'Brand',
        analytics,
      },
    })
      .then((res) => {
        if (active && res?.explanation) setAiExplain(res.explanation);
      })
      .catch(() => {
        if (active) setAiExplain(null);
      })
      .finally(() => {
        if (active) setAiBusy(false);
      });
    return () => { active = false; };
  }, [token, analytics, aiTick]);

  const copyIdea = useCallback(async (idea, idx) => {
    const text = `${idea.title} (${idea.format})\nWhy: ${idea.why}\nAction: ${idea.action}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIdx(idx);
      window.setTimeout(() => setCopiedIdx(-1), 1800);
    } catch {}
  }, []);

  const generateReport = useCallback(async () => {
    if (!analytics || reportBusy) return;
    setReportOpen(true);
    setReportBusy(true);
    setReportCopied(false);
    try {
      const top = (analytics.posts || []).slice(0, 3).map((p) => ({
        text: p.hook || p.caption || 'Instagram post',
        interactions: p.interactions,
      }));
      const res = await api('/api/analytics/monthly-report', token, {
        method: 'POST',
        body: {
          brand_name: analytics.account_name || analytics.profile?.name || 'Brand',
          metrics: { followers: analytics.kpis?.followers, posts: analytics.profile?.media_count },
          top_posts: top,
        },
      });
      setReportText(res.report || '');
    } catch {
      setReportText('Could not generate the monthly report right now.');
    } finally {
      setReportBusy(false);
    }
  }, [analytics, reportBusy, token]);

  const copyReport = useCallback(async () => {
    if (!reportText) return;
    try {
      await navigator.clipboard.writeText(reportText);
      setReportCopied(true);
      window.setTimeout(() => setReportCopied(false), 1800);
    } catch {}
  }, [reportText]);

  const visiblePosts = useMemo(() => {
    const list = analytics?.posts || [];
    if (formatFilter === 'all') return list;
    return list.filter((p) => p.format === formatFilter);
  }, [analytics, formatFilter]);

  const maxFormatAvg = useMemo(() => {
    const fmts = analytics?.formats || [];
    return Math.max(1, ...fmts.map((f) => f.avg_interactions || 0));
  }, [analytics]);

  const kpis = analytics?.kpis || {};
  const hasInsights = Boolean(analytics?.permissions?.instagram_manage_insights);

  return (
    <div className="ws">
      <WorkspaceNav
        page="analytics"
        onNavigate={onNavigate}
        email={session?.user?.email}
        user={session?.user}
        onSignOut={onSignOut}
      />
      <main className="ws-main iga-page">
        <header className="iga-header">
          <div className="iga-header-left">
            <span className="ws-eyebrow">Instagram Analytics</span>
            <div className="iga-title-row">
              <h1>{analytics?.account_name || 'Performance & Growth'}</h1>
              {analytics?.profile?.username ? (
                <span className="iga-handle">@{analytics.profile.username}</span>
              ) : null}
            </div>
            <p className="iga-sub">
              Reach, engagement, top-performing Reels, and data-backed next video recommendations for your connected Instagram pages.
            </p>
          </div>

          <div className="iga-controls">
            <AccountPicker
              accounts={accounts}
              selectedId={selectedId}
              onSelect={setSelectedId}
              disabled={accountsBusy}
            />
            <div className="iga-seg" role="group" aria-label="Time window">
              {[['7', '7D'], ['30', '30D'], ['all', 'All']].map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={`iga-seg-btn${period === val ? ' is-active' : ''}`}
                  aria-pressed={period === val}
                  onClick={() => setPeriod(val)}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="iga-icon-btn"
              title="Refresh analytics"
              disabled={loading || accountsBusy}
              onClick={() => setRefreshTick((n) => n + 1)}
            >
              <RefreshCw size={14} className={loading || accountsBusy ? 'dp-spin' : ''} />
            </button>
            {analytics ? (
              <button
                type="button"
                className="iga-secondary-btn"
                onClick={() => (reportOpen ? setReportOpen(false) : void generateReport())}
              >
                <FileText size={13} />
                <span>WhatsApp Report</span>
              </button>
            ) : null}
            <button
              type="button"
              className="iga-secondary-btn"
              onClick={() => onNavigate('accounts')}
            >
              <Plus size={13} />
              <span>Connect IG</span>
            </button>
          </div>
        </header>

        {reportOpen ? (
          <section className="iga-card iga-report-drawer">
            <div className="iga-card-head">
              <div>
                <span className="ws-eyebrow">Client summary</span>
                <h2>Monthly WhatsApp Report</h2>
              </div>
              <div className="iga-row-actions">
                <button type="button" className="iga-secondary-btn" disabled={reportBusy} onClick={() => void generateReport()}>
                  {reportBusy ? 'Generating…' : 'Regenerate'}
                </button>
                {reportText ? (
                  <button type="button" className="iga-primary-btn" onClick={() => void copyReport()}>
                    {reportCopied ? <Check size={13} /> : <Copy size={13} />}
                    <span>{reportCopied ? 'Copied' : 'Copy'}</span>
                  </button>
                ) : null}
              </div>
            </div>
            <pre className="iga-report-pre">{reportBusy ? 'Preparing summary…' : reportText}</pre>
          </section>
        ) : null}

        {accountsError ? <div className="auto-banner is-error">{accountsError}</div> : null}
        {error ? <div className="auto-banner is-error">{error}</div> : null}

        {accountsBusy || (loading && !analytics) ? (
          <SkeletonRows count={5} />
        ) : !accounts.length ? (
          <section className="iga-empty">
            <BrandIcon id="instagram" size={28} />
            <h2>Connect an Instagram account to unlock analytics</h2>
            <p>
              Connect any Instagram Business or Creator account to see reach, engagement rate, top-performing Reels, and tailored next-video recommendations.
            </p>
            <button type="button" className="iga-primary-btn" onClick={() => onNavigate('accounts')}>
              <Plus size={14} />
              <span>Connect Instagram</span>
            </button>
          </section>
        ) : analytics ? (
          <>
            {!hasInsights ? (
              <div className="iga-scope-note">
                <span>
                  Showing live profile, Reel & engagement analytics via <code>instagram_basic</code>. Grant <code>instagram_manage_insights</code> on Meta to also unlock account Reach, Plays & Saves.
                </span>
              </div>
            ) : null}

            {/* 4 Hero KPI Cards */}
            <section className="iga-kpi-grid" aria-label="Key Instagram metrics">
              <div className="iga-kpi">
                <span className="iga-kpi-label">Followers</span>
                <strong className="iga-kpi-value">{fmtNum(kpis.followers)}</strong>
                <small className="iga-kpi-sub">{fmtNum(analytics.profile?.media_count)} total posts on profile</small>
              </div>
              <div className="iga-kpi">
                <span className="iga-kpi-label">{hasInsights ? `Reach (${period === 'all' ? '28D' : `${period}D`})` : 'Total Interactions'}</span>
                <strong className="iga-kpi-value">
                  {hasInsights ? fmtNum(kpis.reach_28d) : fmtNum(kpis.total_interactions)}
                </strong>
                <small className="iga-kpi-sub">
                  {hasInsights && kpis.views_28d != null
                    ? `${fmtNum(kpis.views_28d)} views across posts`
                    : `${fmtNum(kpis.total_likes)} likes · ${fmtNum(kpis.total_comments)} comments`}
                </small>
              </div>
              <div className="iga-kpi">
                <span className="iga-kpi-label">Avg Engagement Rate</span>
                <strong className="iga-kpi-value">
                  {kpis.engagement_rate != null ? `${kpis.engagement_rate}%` : '—'}
                </strong>
                <small className="iga-kpi-sub">
                  {fmtNum(kpis.avg_interactions)} avg interactions / post ({kpis.posts_analyzed || 0} analyzed)
                </small>
              </div>
              <div className="iga-kpi">
                <span className="iga-kpi-label">Reels Performance</span>
                <strong className="iga-kpi-value">
                  {kpis.reel_lift != null ? `${kpis.reel_lift}×` : fmtNum(analytics.formats?.[0]?.avg_interactions || 0)}
                </strong>
                <small className="iga-kpi-sub">
                  {kpis.reel_lift != null
                    ? 'vs Carousels & Photos'
                    : `${analytics.formats?.[0]?.count || 0} Reels in selected window`}
                </small>
              </div>
            </section>

            {/* Real AI Reel & Growth Explanation Card */}
            <section className="iga-card iga-ai-card" aria-label="AI Reel & Growth Analysis">
              <div className="iga-card-head">
                <div>
                  <span className="ws-eyebrow">AI strategist brief</span>
                  <h2>Which Reel Wins, Why It Works & What To Shoot Next</h2>
                </div>
                <div className="iga-row-actions">
                  <span className="iga-pill-accent">
                    <Sparkles size={12} />
                    <span>{aiBusy ? 'Analyzing Reels…' : aiExplain?.ai_powered ? 'Live AI Analysis' : 'Data Analysis'}</span>
                  </span>
                  <button
                    type="button"
                    className="iga-ghost-btn"
                    disabled={aiBusy}
                    onClick={() => setAiTick((n) => n + 1)}
                  >
                    <RefreshCw size={12} className={aiBusy ? 'dp-spin' : ''} />
                    <span>Refresh AI</span>
                  </button>
                </div>
              </div>

              {aiBusy && !aiExplain ? (
                <div className="iga-ai-loading">
                  <Sparkles size={15} className="dp-spin" />
                  <span>Reading {analytics.account_name}’s top Reels, captions, and engagement signals…</span>
                </div>
              ) : aiExplain ? (
                <div className="iga-ai-body">
                  {aiExplain.headline ? <p className="iga-ai-headline">{aiExplain.headline}</p> : null}

                  {aiExplain.best_reel ? (
                    <div className="iga-ai-winner">
                      <div className="iga-ai-winner-head">
                        <span className="iga-ai-badge">#1 Best-Performing Reel</span>
                        {aiExplain.best_reel.metrics ? <span className="iga-ai-metrics">{aiExplain.best_reel.metrics}</span> : null}
                      </div>
                      <h3>{aiExplain.best_reel.title}</h3>
                      <p>{aiExplain.best_reel.why_it_won}</p>
                      {aiExplain.best_reel.permalink ? (
                        <a href={aiExplain.best_reel.permalink} target="_blank" rel="noreferrer" className="iga-post-link">
                          <span>Watch winning Reel on Instagram</span>
                          <ArrowUpRight size={13} />
                        </a>
                      ) : null}
                    </div>
                  ) : null}

                  {aiExplain.what_to_do_next?.length ? (
                    <div className="iga-ai-next">
                      <span className="iga-ai-subhead">Recommended next Reels for {analytics.account_name}</span>
                      <div className="iga-ai-next-grid">
                        {aiExplain.what_to_do_next.map((idea, idx) => (
                          <div className="iga-ai-idea" key={idx}>
                            <div className="iga-rec-top">
                              <span className="iga-rec-priority">Idea #{idx + 1}</span>
                              <span className="iga-rec-format">{idea.format}</span>
                            </div>
                            <h4>{idea.title}</h4>
                            {idea.hook ? <p className="iga-ai-hook"><strong>Hook:</strong> “{idea.hook}”</p> : null}
                            <p className="iga-rec-why">{idea.why}</p>
                            <div className="iga-rec-foot">
                              <button
                                type="button"
                                className="iga-ghost-btn"
                                onClick={() => void copyIdea({ title: idea.title, format: idea.format, why: idea.why, action: idea.hook }, 100 + idx)}
                              >
                                {copiedIdx === 100 + idx ? <Check size={12} /> : <Copy size={12} />}
                                <span>{copiedIdx === 100 + idx ? 'Copied' : 'Copy hook'}</span>
                              </button>
                              <button
                                type="button"
                                className="iga-ghost-btn"
                                onClick={() => onNavigate('stage1')}
                              >
                                <span>Compose</span>
                                <ArrowUpRight size={12} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>

            {/* Claude-Inspired Editorial Insights: What's Working + What to Create Next */}
            <section className="iga-editorial-grid">
              <article className="iga-card">
                <div className="iga-card-head">
                  <div>
                    <span className="ws-eyebrow">Content intelligence</span>
                    <h2>What’s Working</h2>
                  </div>
                  {analytics.best_window ? (
                    <span className="iga-pill-muted">
                      <Clock size={12} />
                      <span>Best: {analytics.best_window.day} · {analytics.best_window.window}</span>
                    </span>
                  ) : null}
                </div>

                {/* Format Breakdown Bars */}
                <div className="iga-format-bars">
                  {(analytics.formats || []).map((f) => {
                    const widthPct = f.count ? Math.max(8, Math.round((f.avg_interactions / maxFormatAvg) * 100)) : 0;
                    return (
                      <div className="iga-format-row" key={f.format}>
                        <div className="iga-format-meta">
                          <span className="iga-format-name">
                            {f.format === 'reel' ? <Film size={13} /> : f.format === 'carousel' ? <Layers size={13} /> : <ImageIcon size={13} />}
                            <span>{f.label}</span>
                            <small>({f.count})</small>
                          </span>
                          <span className="iga-format-stat">{fmtNum(f.avg_interactions)} avg</span>
                        </div>
                        <div className="iga-bar-track">
                          <div className={`iga-bar-fill is-${f.format}`} style={{ width: `${widthPct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Editorial Bullet Takeaways */}
                <ul className="iga-insight-list">
                  {(analytics.whats_working || []).map((item, i) => (
                    <li key={i}>
                      <TrendingUp size={14} className="iga-insight-ico" />
                      <div>
                        <strong>{item.title}</strong>
                        <p>{item.detail}</p>
                      </div>
                    </li>
                  ))}
                </ul>

                {analytics.top_hashtags?.length ? (
                  <div className="iga-tags-row">
                    {analytics.top_hashtags.map((t) => (
                      <span key={t.tag} className="iga-tag">
                        {t.tag} <small>{fmtNum(t.avg_interactions)}</small>
                      </span>
                    ))}
                  </div>
                ) : null}
              </article>

              <article className="iga-card">
                <div className="iga-card-head">
                  <div>
                    <span className="ws-eyebrow">Growth playbook</span>
                    <h2>What Videos to Create Next</h2>
                  </div>
                  <span className="iga-pill-accent">
                    <Sparkles size={12} />
                    <span>Based on your data</span>
                  </span>
                </div>

                <div className="iga-rec-list">
                  {(analytics.recommendations || []).map((rec, idx) => (
                    <div className="iga-rec-item" key={idx}>
                      <div className="iga-rec-top">
                        <span className="iga-rec-priority">{rec.priority}</span>
                        <span className="iga-rec-format">{rec.format}</span>
                      </div>
                      <h3>{rec.title}</h3>
                      <p className="iga-rec-why">{rec.why}</p>
                      <p className="iga-rec-action">{rec.action}</p>
                      <div className="iga-rec-foot">
                        <button
                          type="button"
                          className="iga-ghost-btn"
                          onClick={() => void copyIdea(rec, idx)}
                        >
                          {copiedIdx === idx ? <Check size={12} /> : <Copy size={12} />}
                          <span>{copiedIdx === idx ? 'Brief copied' : 'Copy brief'}</span>
                        </button>
                        <button
                          type="button"
                          className="iga-ghost-btn"
                          onClick={() => onNavigate('stage1')}
                        >
                          <span>Create in Compose</span>
                          <ArrowUpRight size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </article>
            </section>

            {/* Top Performing Reels & Posts Gallery */}
            <section className="iga-card">
              <div className="iga-card-head">
                <div>
                  <span className="ws-eyebrow">Ranked by engagement</span>
                  <h2>Top-Performing Reels & Posts</h2>
                </div>
                <div className="iga-seg" role="tablist" aria-label="Filter by format">
                  {[['all', 'All'], ['reel', 'Reels'], ['carousel', 'Carousels'], ['photo', 'Photos']].map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      role="tab"
                      aria-selected={formatFilter === val}
                      className={`iga-seg-btn${formatFilter === val ? ' is-active' : ''}`}
                      onClick={() => setFormatFilter(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {!visiblePosts.length ? (
                <div className="iga-posts-empty">
                  No {formatFilter === 'all' ? 'posts' : `${formatFilter}s`} found in this time window. Try switching to <strong>All</strong>.
                </div>
              ) : (
                <div className="iga-posts-grid">
                  {visiblePosts.map((post, idx) => (
                    <article className="iga-post-card" key={post.id || idx}>
                      <div className="iga-post-thumb">
                        {post.thumbnail_url ? (
                          <img src={post.thumbnail_url} alt={post.hook || 'Instagram post'} loading="lazy" />
                        ) : (
                          <div className="iga-post-thumb-fallback">
                            {post.format === 'reel' ? <Film size={22} /> : <ImageIcon size={22} />}
                          </div>
                        )}
                        <span className="iga-post-rank">#{idx + 1}</span>
                        <span className="iga-post-fmt">{post.format}</span>
                      </div>
                      <div className="iga-post-body">
                        <p className="iga-post-hook" title={post.caption}>
                          {post.hook || 'Untitled Instagram post'}
                        </p>
                        <div className="iga-post-metrics">
                          <span><Heart size={12} /> {fmtNum(post.likes)}</span>
                          <span><MessageCircle size={12} /> {fmtNum(post.comments)}</span>
                          {post.reach != null ? <span>Reach {fmtNum(post.reach)}</span> : null}
                          {post.engagement_rate != null ? <span className="iga-post-er">{post.engagement_rate}% ER</span> : null}
                        </div>
                        <div className="iga-post-foot">
                          <span className="iga-post-date">{fmtDate(post.timestamp)}</span>
                          {post.permalink ? (
                            <a href={post.permalink} target="_blank" rel="noreferrer" className="iga-post-link">
                              <span>Open</span>
                              <ArrowUpRight size={12} />
                            </a>
                          ) : null}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        ) : null}
      </main>
    </div>
  );
}
