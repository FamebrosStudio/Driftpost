import React, { useEffect, useMemo, useRef, useState } from 'react';
import BrandIcon from '../brand.jsx';
import { api, listSchedules, cancelSchedule, moveSchedule, matchesSearchText, PLATFORMS } from '../lib.js';
import CampaignComposer from './CampaignComposer.jsx';
import { readPostLog } from '../history/log.js';
import { isAiAccount } from '../ai-access.js';
import BorderGlow from '../components/reactbits/BorderGlow.jsx';
import DriftIcon from '../components/DriftIcons.jsx';
import ProfileAvatar from '../components/ProfileAvatar.jsx';
import { Skeleton, SkeletonRows } from '../components/Skeleton.jsx';
import { getSupabase } from '../session.js';
import {
  createDefaultDisplayName,
  diceBearAvatarUrl,
  getProfileCustomAvatar,
  getProfileAvatarStyle,
  getProfileAvatarUrl,
  getProfileDisplayName,
  MAX_PROFILE_AVATAR_BYTES,
  profileAvatarExtension,
  PROFILE_AVATAR_BUCKET,
  PROFILE_AVATAR_STYLES,
  validateProfileAvatarFile,
} from '../profile.js';
import { useDevice } from '../utils/device.js';
import { isSfxEnabled, setSfxEnabled } from '../utils/sfx.js';
import { CURSOR_STYLES, getCursorStyle, setCursorStyle } from '../utils/interactivePhysics.js';
import './workspace.css';
import './posting-schedules.css';
import '../ios-polish.css';

const NAV_GROUPS = [
  { label: 'Publishing desk', items: [['home', 'Overview', 'home'], ['create', 'Compose', 'plus'], ['daily-posting', 'Daily posting', 'review'], ['schedules', 'Schedules', 'calendar'], ['calendar', 'Calendar', 'calendar'], ['history', 'History', 'clock']] },
  { label: 'Insights & tools', items: [['analytics', 'Analytics', 'chart'], ['automations', 'Automations', 'bolt']] },
  { label: 'Workspace', items: [['accounts', 'Accounts', 'users']] },
  { label: 'Studio', gated: true, items: [['team-video', 'Team video', 'video'], ['team-video-review', 'Video review', 'review'], ['feed-it', 'Feed It', 'feed']] },
];
const cleanAnalyticsSnippet = (raw = '') => String(raw || '')
  .replace(/\[[^\]]*\]/g, '')
  .replace(/#[\w\u0900-\u097F]+/g, '')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, 120) || 'Published post';

const platformName = (id) => PLATFORMS.find((p) => p.id === id)?.name || id;
// Normalize display names and @handles so "@brandstudio" and "Brand Studio"
// can select the same client group, while preserving distinct suffixes such as
// Production, Social, and Studio.
const accountNameKey = (name) => String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
const accountGroupLabel = (name) => String(name || '').normalize('NFKC').trim();
const localIso = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

function metricIssue(account) {
  const raw = String(account.error || '').toLowerCase();
  if (account.platform === 'youtube' && /credential|unauthorized|invalid_grant|authorization expired|invalid authentication/.test(raw)) {
    return { title: 'Reconnect YouTube', message: 'YouTube did not accept the saved sign-in. Reconnect this channel in Accounts to refresh access.' };
  }
  if (account.platform === 'instagram' && /permission|oauth|token|unauthorized|190/.test(raw)) {
    return { title: 'Reconnect Instagram', message: 'Instagram did not allow Driftpost to read these account totals. Reconnect the account in Accounts and approve the requested access.' };
  }
  if (account.platform === 'facebook' && /oauth|token|unauthorized|190/.test(raw)) {
    return { title: 'Reconnect Facebook', message: 'Facebook did not accept the saved sign-in. Reconnect this Page in Accounts to refresh access.' };
  }
  if (account.platform === 'x' && /unauthorized|token|expired|401/.test(raw)) {
    return { title: 'Reconnect X', message: 'X did not accept the saved sign-in. Reconnect this account in Accounts to refresh access.' };
  }
  return { title: 'Live totals unavailable', message: `The ${platformName(account.platform)} API did not return metrics for this account. Try refreshing, or review its connection in Accounts.` };
}

function Icon({ name, size = 16 }) {
  return <DriftIcon name={name} size={size} />;
}

const SunGlyph = () => <DriftIcon name="sun" size={18} />;
const MoonGlyph = () => <DriftIcon name="moon" size={18} />;
const SignOutGlyph = () => <DriftIcon name="signOut" size={18} />;
const MoreGridGlyph = () => <DriftIcon name="moreGrid" size={18} />;

const MOOD_THEMES = [
  { id: 'osien', label: 'OSIEN', note: 'Obsidian & Violet', bg: '#05050a', panel: '#09090b', color: '#a1a1aa' },
  { id: 'dark', label: 'Midnight', note: 'Obsidian & Blue', bg: '#09090b', panel: '#111114', color: '#fafafa' },
  { id: 'daylight', label: 'Daylight', note: 'Crisp Alabaster', bg: '#f4f7fb', panel: '#ffffff', color: '#71717a' },
  { id: 'tokyo-drift', label: 'Tokyo Drift', note: 'Neon Shibuya', bg: '#08070d', panel: '#100e1a', color: '#d4d4d8' },
  { id: 'sea', label: 'Sea', note: 'Deep Pelagic', bg: '#000000', panel: '#111113', color: '#a1a1aa' },
  { id: 'perfect', label: 'Perfect', note: 'Titanium Pro', bg: '#09090b', panel: '#111114', color: '#fafafa' },
];
const CURSOR_STYLE_OPTIONS = CURSOR_STYLES.filter(({ id }) => ['precision', 'reticle', 'system'].includes(id));

function getActiveAccentColor() {
  try {
    const scope = document.querySelector('.ws') || document.documentElement;
    return getComputedStyle(scope).getPropertyValue('--go').trim() || '#fafafa';
  } catch {
    return '#fafafa';
  }
}

function spawnThemeShockwave(origin) {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (document.documentElement.dataset.motion === 'reduced' || document.documentElement.dataset.reducedMotion === 'true') return;
  const x = Number.isFinite(origin?.clientX) && origin.clientX > 0 ? origin.clientX : window.innerWidth / 2;
  const y = Number.isFinite(origin?.clientY) && origin.clientY > 0 ? origin.clientY : window.innerHeight / 2;
  const maxR = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const accent = getActiveAccentColor();

  const portal = document.createElement('span');
  portal.className = 'dp-theme-portal';
  portal.style.left = `${x}px`;
  portal.style.top = `${y}px`;
  portal.style.setProperty('--dp-shock-size', `${Math.ceil(maxR * 2.15)}px`);
  portal.style.setProperty('--dp-portal-accent', accent);
  document.body.appendChild(portal);

  const ring = document.createElement('span');
  ring.className = 'dp-theme-shockwave';
  ring.style.left = `${x}px`;
  ring.style.top = `${y}px`;
  ring.style.setProperty('--dp-shock-size', `${Math.ceil(maxR * 2.2)}px`);
  ring.style.setProperty('--dp-portal-accent', accent);
  document.body.appendChild(ring);

  window.setTimeout(() => {
    portal.remove();
    ring.remove();
  }, 850);
}

function applyMoodSelection(moodId, origin = null, onCommit = null) {
  const theme = moodId === 'light' ? 'light' : 'dark';
  const commitDom = () => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.mood = moodId;
    try {
      localStorage.setItem('driftpost-console-theme', theme);
      localStorage.setItem('driftpost-console-mood', moodId);
    } catch {}
    if (typeof onCommit === 'function') onCommit();
  };

  const reduced = document.documentElement.dataset.motion === 'reduced' || document.documentElement.dataset.reducedMotion === 'true';
  if (reduced || !origin) {
    commitDom();
    return;
  }

  const x = Number.isFinite(origin?.clientX) && origin.clientX > 0 ? origin.clientX : window.innerWidth / 2;
  const y = Number.isFinite(origin?.clientY) && origin.clientY > 0 ? origin.clientY : window.innerHeight / 2;
  const endRadius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

  if (typeof document.startViewTransition === 'function') {
    document.documentElement.classList.add('dp-theme-vt-active');
    const transition = document.startViewTransition(() => {
      commitDom();
    });
    transition.ready.then(() => {
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${Math.ceil(endRadius)}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: 620,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          pseudoElement: '::view-transition-new(root)',
        },
      );
      spawnThemeShockwave({ clientX: x, clientY: y });
    }).catch(() => {
      spawnThemeShockwave({ clientX: x, clientY: y });
    });
    transition.finished.finally(() => {
      document.documentElement.classList.remove('dp-theme-vt-active');
    });
    return;
  }

  commitDom();
  spawnThemeShockwave({ clientX: x, clientY: y });
}

export function WorkspaceNav({ page, onNavigate, email, user, onSignOut }) {
  const device = useDevice();
  const isMobileDevice = device === 'mobile';
  const displayName = getProfileDisplayName(user, email);
  const avatarUrl = getProfileAvatarUrl(user);
  useEffect(() => {
    if (!user?.id) return undefined;
    const metadata = user.user_metadata || {};
    const defaults = {};
    if (!String(metadata.display_name || '').trim() || metadata.display_name === user.email) {
      defaults.display_name = getProfileDisplayName(user, email);
    }
    const customAvatar = getProfileCustomAvatar(user);
    if (customAvatar) {
      if (metadata.avatar_type !== 'custom') defaults.avatar_type = 'custom';
    } else {
      const avatarStyle = getProfileAvatarStyle(user);
      const generatedAvatar = diceBearAvatarUrl(user.id, avatarStyle);
      if (
        metadata.avatar_type !== 'dicebear'
        || metadata.avatar_style !== avatarStyle
        || metadata.avatar_url !== generatedAvatar
        || metadata.avatar_path
      ) {
        defaults.avatar_type = 'dicebear';
        defaults.avatar_style = avatarStyle;
        defaults.avatar_url = generatedAvatar;
        defaults.avatar_path = null;
      }
    }
    if (!Object.keys(defaults).length) return undefined;
    let active = true;
    getSupabase()
      .then((client) => active && client?.auth.updateUser({ data: defaults }))
      .catch(() => {});
    return () => { active = false; };
  }, [user?.id, email]);
  const [mood, setMood] = useState(() => {
    try {
      const saved = localStorage.getItem('driftpost-console-mood');
      if (saved && MOOD_THEMES.some((m) => m.id === saved)) return saved;
      return localStorage.getItem('driftpost-console-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const theme = mood === 'light' ? 'light' : 'dark';
  const setTheme = (next) => {
    const resolved = typeof next === 'function' ? next(theme) : next;
    setMood(resolved === 'light' ? 'light' : (mood === 'light' ? 'dark' : mood));
  };
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [pcMoreOpen, setPcMoreOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [cmdIndex, setCmdIndex] = useState(0);
  useEffect(() => {
    setMobileMoreOpen(false);
    setPcMoreOpen(false);
    setCmdOpen(false);
  }, [page]);
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((open) => !open);
        setCmdQuery('');
        setCmdIndex(0);
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && ['1', '2', '3', '4', '5', '6'].includes(e.key)) {
        const quickRoutes = ['home', 'create', 'calendar', 'analytics', 'history', 'accounts'];
        const target = quickRoutes[Number(e.key) - 1];
        if (target) {
          e.preventDefault();
          onNavigate(target);
        }
      } else if (e.key === 'Escape') {
        setCmdOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  useEffect(() => {
    applyMoodSelection(mood);
  }, [mood]);
  const navPage = page === 'connect' ? 'accounts' : page;
  const isTeam = isAiAccount(email);
  const visibleNavGroups = NAV_GROUPS.filter((group) => !group.gated || isTeam);
  const topNavItems = [
    ...visibleNavGroups.flatMap((group) => group.items.map(([id, label, icon]) => ({
      id, label, icon, group: group.label, active: navPage === id || page === id,
    }))),
    { id: 'settings', label: 'Settings', icon: 'gear', active: page === 'settings' },
  ];
  const mobilePrimaryIds = isTeam ? ['home', 'create', 'calendar', 'team-video'] : ['home', 'create', 'calendar', 'accounts'];
  const mobilePrimaryItems = topNavItems.filter((item) => mobilePrimaryIds.includes(item.id));
  const mobileMoreItems = topNavItems.filter((item) => !mobilePrimaryIds.includes(item.id));
  const mobileMoreActive = mobileMoreItems.some((item) => item.active);
  const cmdItems = useMemo(() => {
    const q = cmdQuery.trim().toLowerCase();
    const pageActions = topNavItems.map((item) => ({
      key: `page:${item.id}`,
      group: 'Navigate',
      label: item.label,
      icon: item.icon,
      run: () => onNavigate(item.id),
    }));
    const themeActions = MOOD_THEMES.map((m) => ({
      key: `mood:${m.id}`,
      group: 'Theme',
      label: `Theme: ${m.label}`,
      icon: 'palette',
      run: () => applyMoodSelection(m.id, { clientX: window.innerWidth / 2, clientY: window.innerHeight / 2 }, () => setMood(m.id)),
    }));
    const cursorActions = !isMobileDevice
      ? CURSOR_STYLE_OPTIONS.map((c) => ({
          key: `cursor:${c.id}`,
          group: 'Cursor',
          label: `Cursor: ${c.label}`,
          icon: 'cursor',
          run: () => setCursorStyle(c.id),
        }))
      : [];
    const all = [...pageActions, ...themeActions, ...cursorActions];
    if (!q) return all.slice(0, 12);
    return all.filter((item) => item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q)).slice(0, 12);
  }, [cmdQuery, topNavItems, isMobileDevice, onNavigate]);
  return <>
    {cmdOpen && (
      <div className="ws-cmd-backdrop" onClick={() => setCmdOpen(false)} role="presentation">
        <div
          className="ws-cmd-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Quick Command Palette"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="ws-cmd-input-row">
            <Icon name="sparkles" size={16} />
            <input
              type="text"
              autoFocus
              value={cmdQuery}
              onChange={(e) => { setCmdQuery(e.target.value); setCmdIndex(0); }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setCmdIndex((i) => (cmdItems.length ? (i + 1) % cmdItems.length : 0));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setCmdIndex((i) => (cmdItems.length ? (i - 1 + cmdItems.length) % cmdItems.length : 0));
                } else if (e.key === 'Enter' && cmdItems[cmdIndex]) {
                  e.preventDefault();
                  cmdItems[cmdIndex].run();
                  setCmdOpen(false);
                }
              }}
              placeholder="Jump to page, switch theme, or change cursor..."
            />
            <kbd>ESC</kbd>
          </div>
          <div className="ws-cmd-list">
            {!cmdItems.length ? (
              <p className="ws-cmd-empty">No matching commands found.</p>
            ) : cmdItems.map((item, idx) => (
              <button
                key={item.key}
                type="button"
                className={idx === cmdIndex ? 'ws-cmd-item active' : 'ws-cmd-item'}
                onMouseEnter={() => setCmdIndex(idx)}
                onClick={() => { item.run(); setCmdOpen(false); }}
              >
                <Icon name={item.icon} size={15} />
                <span>{item.label}</span>
                <small>{item.group}</small>
              </button>
            ))}
          </div>
        </div>
      </div>
    )}
    {!isMobileDevice && (
      <div className="ws-pc-dock-wrap">
        {pcMoreOpen && (
          <>
            <div
              className="ws-pc-more-backdrop"
              onClick={() => setPcMoreOpen(false)}
              aria-hidden="true"
            />
            <div className="ws-pc-more-menu" role="menu" aria-label="More workspace pages">
              {visibleNavGroups.map((group) => {
                const items = mobileMoreItems.filter((item) => item.group === group.label);
                if (!items.length) return null;
                return <div className="ws-more-group" key={group.label}><span>{group.label}</span>{items.map((item) => (
                  <button key={item.id} type="button" role="menuitem" className={item.active ? 'ws-pc-more-item active' : 'ws-pc-more-item'} onClick={() => { setPcMoreOpen(false); onNavigate(item.id); }}>
                    <Icon name={item.icon} size={16} /><span>{item.label}</span>
                  </button>
                ))}</div>;
              })}
              {mobileMoreItems.filter((item) => !item.group).map((item) => <button key={item.id} type="button" role="menuitem" className={item.active ? 'ws-pc-more-item active' : 'ws-pc-more-item'} onClick={() => { setPcMoreOpen(false); onNavigate(item.id); }}><Icon name={item.icon} size={16} /><span>{item.label}</span></button>)}
            </div>
          </>
        )}
        <nav className="ws-topnav" aria-label="Workspace navigation">
          {mobilePrimaryItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={item.active ? 'ws-topnav-pill active' : 'ws-topnav-pill'}
              onClick={() => { setPcMoreOpen(false); onNavigate(item.id); }}
            >
              <Icon name={item.icon} size={15} />
              <span>{item.label}</span>
            </button>
          ))}
          <button
            type="button"
            className={pcMoreOpen || mobileMoreActive ? 'ws-topnav-pill ws-topnav-more active' : 'ws-topnav-pill ws-topnav-more'}
            onClick={() => setPcMoreOpen((open) => !open)}
            aria-expanded={pcMoreOpen}
            aria-label="More workspace pages"
          >
            <MoreGridGlyph />
            <span>More</span>
          </button>
        </nav>
      </div>
    )}
    {isMobileDevice && (
      <div className="ws-mobile-dock-wrap">
        {mobileMoreOpen && (
          <>
            <div
              className="ws-mobile-more-backdrop"
              onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setMobileMoreOpen(false); }}
              aria-hidden="true"
            />
            <div
              className="ws-mobile-more-menu"
              role="menu"
              aria-label="More workspace pages"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
               {visibleNavGroups.map((group) => {
                 const items = mobileMoreItems.filter((item) => item.group === group.label);
                 if (!items.length) return null;
                 return <div className="ws-more-group" key={group.label}><span>{group.label}</span>{items.map((item) => (
                   <button key={item.id} type="button" role="menuitem" className={item.active ? 'ws-mobile-more-item active' : 'ws-mobile-more-item'} onClick={(e) => { e.stopPropagation(); setMobileMoreOpen(false); onNavigate(item.id); }}>
                     <Icon name={item.icon} size={17} /><span>{item.label}</span>
                   </button>
                 ))}</div>;
               })}
               {mobileMoreItems.filter((item) => !item.group).map((item) => <button key={item.id} type="button" role="menuitem" className={item.active ? 'ws-mobile-more-item active' : 'ws-mobile-more-item'} onClick={(e) => { e.stopPropagation(); setMobileMoreOpen(false); onNavigate(item.id); }}><Icon name={item.icon} size={17} /><span>{item.label}</span></button>)}
            </div>
          </>
        )}
        <nav
          className="ws-mobile-dock"
          aria-label="Mobile navigation"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {mobilePrimaryItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={item.active ? 'ws-mobile-dock-btn active' : 'ws-mobile-dock-btn'}
              onClick={(e) => { e.stopPropagation(); setMobileMoreOpen(false); onNavigate(item.id); }}
              aria-label={item.label}
              title={item.label}
            >
              <Icon name={item.icon} size={20} />
            </button>
          ))}
          <button
            type="button"
            className={mobileMoreOpen || mobileMoreActive ? 'ws-mobile-dock-btn ws-mobile-dock-more active' : 'ws-mobile-dock-btn ws-mobile-dock-more'}
            onClick={(e) => { e.stopPropagation(); setMobileMoreOpen((open) => !open); }}
            aria-expanded={mobileMoreOpen}
            aria-label="More navigation options"
            title="More"
          >
            <MoreGridGlyph />
          </button>
        </nav>
      </div>
    )}
    {!isMobileDevice && (
      <aside className="ws-sidebar" aria-label="Workspace">
        <button type="button" className="ws-wordmark" onClick={() => onNavigate('home')} aria-label="Driftpost overview">
          <img className="logo-img logo-d" src="/logo-dark-620.png" alt="Driftpost" />
          <img className="logo-img logo-l" src="/logo-light.png" alt="Driftpost" />
        </button>
        <nav className="ws-nav-list" aria-label="Main navigation">
          {visibleNavGroups.map((group) => (
            <section className="ws-nav-group" key={group.label}>
              <span className="ws-nav-label">{group.label}</span>
              {group.items.map(([id, label, icon]) => {
                const active = navPage === id || page === id;
                return <button
                  key={id}
                  type="button"
                  className={active ? 'ws-nav-item is-active' : 'ws-nav-item'}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onNavigate(id)}
                >
                  <Icon name={icon} size={17} /><span>{label}</span>
                </button>;
              })}
            </section>
          ))}
        </nav>
        <div className="ws-sidebar-foot">
          <button type="button" className={page === 'settings' ? 'ws-nav-item is-active' : 'ws-nav-item'} aria-current={page === 'settings' ? 'page' : undefined} onClick={() => onNavigate('settings')}>
            <Icon name="gear" size={17} /><span>Settings</span>
          </button>
          <div className="ws-account-chip">
            <button
              type="button"
              className="ws-account-profile"
              onClick={() => {
                try { sessionStorage.setItem('driftpost-settings-tab', 'account'); } catch {}
                onNavigate('settings');
              }}
              aria-label={`Edit profile for ${displayName}`}
              title="Profile and account settings"
            >
              <ProfileAvatar src={avatarUrl} className="ws-user-dot" />
              <span className="ws-account-profile-copy">
                <b>{displayName}</b>
                <small title={email}>{email || 'Your profile'}</small>
              </span>
            </button>
            {onSignOut && <button type="button" className="ws-account-exit" onClick={onSignOut} aria-label="Sign out" title="Sign out"><SignOutGlyph /></button>}
          </div>
        </div>
      </aside>
    )}
  </>;
}

function PageFrame({ page, onNavigate, email, user, onSignOut, eyebrow, title, intro, children, action }) {
  return <div className="ws"><WorkspaceNav page={page} onNavigate={onNavigate} email={email} user={user} onSignOut={onSignOut} />
    <main className="ws-main" key={page}><div className="ws-heading"><div><span className="ws-eyebrow">{eyebrow}</span><h1>{title}</h1>{intro && <p>{intro}</p>}</div>{action && <div className="ws-heading-action">{action}</div>}</div>
      {children}</main>
  </div>;
}

export function DashboardPage({ session, onNavigate, onCreate, onSignOut }) {
  const [connections, setConnections] = useState(null);
  const [schedules, setSchedules] = useState(null);
  const [daily, setDaily] = useState(null);
  useEffect(() => {
    let active = true;
    api('/api/connections', session.access_token)
      .then((data) => { if (active) setConnections(data.connections || []); })
      .catch(() => { if (active) setConnections([]); });
    listSchedules(session.access_token, { from: new Date().toISOString() })
      .then((data) => { if (active) setSchedules(data); })
      .catch(() => { if (active) setSchedules([]); });
    api('/api/daily-posting', session.access_token)
      .then((data) => { if (active) setDaily(data); })
      .catch(() => { if (active) setDaily(null); });
    return () => { active = false; };
  }, [session.access_token]);
  const posts = useMemo(readPostLog, []);
  const upcoming = (schedules || []).filter((s) => s.status === 'scheduled').slice(0, 4);
  const connectedPlatforms = PLATFORMS.filter((platform) => connections?.some((account) => account.platform === platform.id));
  const recentPosts = posts.slice(0, 3);
  const dailySummary = daily?.summary || null;
  const dailyPending = (daily?.brands || []).filter((b) => b.status === 'pending');
  const dailyPct = dailySummary?.total ? Math.round((dailySummary.posted / dailySummary.total) * 100) : 0;
  const firstRun = connections !== null && connections.length === 0;
  const loadingConnections = connections === null;
  return <PageFrame page="home" onNavigate={onNavigate} email={session.user?.email} user={session.user} onSignOut={onSignOut} eyebrow="Publishing desk" title="Overview" intro="Your brands, channels and upcoming posts—together in one place.">
    <section className={`ws-welcome${firstRun ? ' is-first-run' : ''}`}>
      <div className="ws-welcome-copy">
        <span className="ws-eyebrow">{loadingConnections ? 'Loading workspace' : firstRun ? 'A good place to start' : 'One idea for every channel'}</span>
        <h2>{loadingConnections ? 'Getting your channels ready.' : firstRun ? 'Connect your first channel.' : 'Make one post travel further.'}</h2>
        <p>{loadingConnections
          ? 'Your publishing desk will be ready in a moment.'
          : firstRun
            ? 'Connect the accounts you publish to. We will guide you through choosing destinations and preparing your first post.'
            : 'Choose your destinations, shape each platform version, then publish now or schedule it for later.'}</p>
        <div className="ws-welcome-actions">
          <button className="ws-primary" disabled={loadingConnections} onClick={() => firstRun ? onNavigate('accounts') : onCreate()}>
            {loadingConnections ? 'Checking accounts…' : firstRun ? 'Connect accounts' : 'Create a post'} {!loadingConnections && <Icon name="arrowRight" size={15} />}
          </button>
          {isAiAccount(session.user?.email) && <button className="ws-secondary ws-team-entry" onClick={() => onNavigate('team-video')}>Team video <Icon name="arrowRight" size={15} /></button>}
        </div>
      </div>
      <div className="ws-welcome-route" aria-label={`${connectedPlatforms.length} connected publishing channels`}>
        <span className="ws-route-heading"><b>YOUR DESTINATIONS</b><small>{String(connectedPlatforms.length).padStart(2, '0')} / 04</small></span>
        {connectedPlatforms.length ? connectedPlatforms.map((platform, index) => <span className="ws-route-stop" key={platform.id} style={{ '--route-order': index }} title={platform.name}><BrandIcon id={platform.id} size={18} /><small>{platform.name}</small><i aria-hidden="true" /></span>) : <button type="button" className="ws-route-empty" onClick={() => onNavigate('accounts')}>Connect a channel to see it here <Icon name="arrowRight" size={14} /></button>}
      </div>
      <div className="ws-welcome-foot"><span><i />{loadingConnections ? 'Loading accounts' : connections.length ? `${connections.length} accounts ready` : 'Workspace setup'}</span><span>{schedules === null ? 'Checking your schedule...' : `${upcoming.length} posts coming up`}</span><span className="ws-welcome-foot-mark">PLAN / PREPARE / PUBLISH</span></div>
    </section>
    <div className="ws-stat-grid">
      <BorderGlow className="bg-glow" backgroundColor="#09090b" borderRadius={0} glowColor="199 95 74" colors={['#fafafa', '#d4d4d8', '#fafafa']} fillOpacity={0.12} glowRadius={22}><article className="ws-stat"><span>Connected accounts</span><strong>{connections === null ? <Skeleton width={44} height={26} /> : connections.length}</strong><small>{connections?.length ? 'Ready to publish' : 'Connect your first channel'}</small><button onClick={() => onNavigate('accounts')}>Manage accounts <Icon name="arrowRight" size={13} /></button></article></BorderGlow>
      <BorderGlow className="bg-glow" backgroundColor="#09090b" borderRadius={0} glowColor="199 95 74" colors={['#fafafa', '#d4d4d8', '#fafafa']} fillOpacity={0.12} glowRadius={22}><article className="ws-stat"><span>Scheduled posts</span><strong>{schedules === null ? <Skeleton width={44} height={26} /> : schedules.filter((s) => s.status === 'scheduled').length}</strong><small>Waiting in your calendar</small><button onClick={() => onNavigate('calendar')}>Open calendar <Icon name="arrowRight" size={13} /></button></article></BorderGlow>
      <BorderGlow className="bg-glow" backgroundColor="#09090b" borderRadius={0} glowColor="199 95 74" colors={['#fafafa', '#d4d4d8', '#fafafa']} fillOpacity={0.12} glowRadius={22}><article className="ws-stat"><span>Daily posting (IST)</span><strong>{dailySummary ? `${dailySummary.posted}/${dailySummary.total}` : <Skeleton width={64} height={26} />}</strong><small>{dailySummary ? `${dailySummary.pending} pending · resets 12 AM IST` : 'Loading today’s status'}</small><button onClick={() => onNavigate('daily-posting')}>Open checklist <Icon name="arrowRight" size={13} /></button></article></BorderGlow>
    </div>
    {dailySummary ? (
      <section className="ws-panel ws-daily-overview">
        <div className="ws-daily-overview-head">
          <div>
            <span className="ws-eyebrow">Daily posting · {daily.day_of_week} · {daily.date} (IST)</span>
            <div className="ws-daily-title-row">
              <h2>{dailySummary.pending === 0 ? 'All brands posted today' : `${dailySummary.posted} of ${dailySummary.total} posted`}</h2>
              <span className={`ws-daily-pill ${dailySummary.pending === 0 ? 'is-done' : ''}`}>
                {dailySummary.pending === 0 ? 'Complete' : `${dailySummary.pending} pending`}
              </span>
            </div>
          </div>
          <button className="ws-text-button" onClick={() => onNavigate('daily-posting')}>Full checklist <Icon name="arrowRight" size={13} /></button>
        </div>
        <div className="ws-daily-bar-row">
          <div className="ws-daily-bar" role="progressbar" aria-valuenow={dailyPct} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${dailyPct}%` }} />
          </div>
          <span className="ws-daily-pct">{dailyPct}%</span>
        </div>
        {dailyPending.length ? (
          <div className="ws-daily-chips">
            {dailyPending.slice(0, 6).map((brand) => (
              <span className="ws-daily-chip" key={brand.brand_key}>
                <i aria-hidden="true" />
                {brand.brand_name}
              </span>
            ))}
            {dailyPending.length > 6 ? (
              <button type="button" className="ws-daily-chip is-more" onClick={() => onNavigate('daily-posting')}>
                +{dailyPending.length - 6} more →
              </button>
            ) : null}
          </div>
        ) : null}
      </section>
    ) : null}
    <div className="ws-dashboard-grid">
      <BorderGlow className="bg-glow" backgroundColor="#09090b" borderRadius={0} glowColor="199 95 74" colors={['#fafafa', '#d4d4d8', '#fafafa']} fillOpacity={0.12} glowRadius={22}><section className="ws-panel"><div className="ws-panel-head"><div><span className="ws-eyebrow">Coming up</span><h2>Next on your calendar</h2></div><button className="ws-text-button" onClick={() => onNavigate('calendar')}>View calendar <Icon name="arrowRight" size={13} /></button></div>
        {upcoming.length ? <div className="ws-upcoming">{upcoming.map((item) => <div className="ws-upcoming-row" key={item.id}><span className="ws-icon"><BrandIcon id={item.platform} size={17} /></span><div><b>{platformName(item.platform)}</b><small>{item.body?.text || item.body?.caption || 'Scheduled post'}</small></div><time>{new Date(item.scheduled_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}<small>{new Date(item.scheduled_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</small></time></div>)}</div> : <div className="ws-empty"><span><Icon name="calendar" size={22} /></span><b>No upcoming posts</b><small>Your next scheduled post will show up here.</small><button onClick={() => onNavigate('calendar')}>Plan a post <Icon name="arrowRight" size={13} /></button></div>}
      </section></BorderGlow>
      <section className="ws-panel ws-recent-panel">
        <div className="ws-panel-head"><div><span className="ws-eyebrow">Recently published</span><h2>Still moving</h2></div><button className="ws-text-button" onClick={() => onNavigate('history')}>Open history <Icon name="arrowRight" size={13} /></button></div>
        {recentPosts.length ? <div className="ws-recent-list">{recentPosts.map((post, index) => <article className="ws-recent-row" key={`${post.at}-${post.platform}-${index}`}>
          <span className="ws-recent-platform"><BrandIcon id={post.platform} size={17} /></span>
          <div><b>{platformName(post.platform)}</b><small>{post.text || 'Published post'}</small></div>
          <time>{Number(post.at) ? new Date(Number(post.at)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—'}</time>
        </article>)}</div> : <div className="ws-recent-empty"><b>Your next post starts here.</b><small>Published posts will appear here, with a shortcut to the full history.</small><button onClick={onCreate}>Create your first post <Icon name="arrowRight" size={13} /></button></div>}
      </section>
    </div>
    <footer className="ws-footnote">Your publishing details stay in your account. Overview metrics reflect the post history saved in this browser.</footer>
  </PageFrame>;
}

export function CalendarPage({ session, onNavigate, onCreate, onSignOut }) {
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [rows, setRows] = useState([]);
  const [brandSchedules, setBrandSchedules] = useState([]);
  const [selectedBrand, setSelectedBrand] = useState('');
  const [scheduleWarning, setScheduleWarning] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [connections, setConnections] = useState([]);
  const [connectionsError, setConnectionsError] = useState('');
  const [campaignOpen, setCampaignOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [selected, setSelected] = useState(() => localIso(new Date()));
  const startDay = new Date(month.getFullYear(), month.getMonth(), 1);
  const gridStart = new Date(startDay); gridStart.setDate(1 - startDay.getDay());
  const gridEnd = new Date(gridStart); gridEnd.setDate(gridStart.getDate() + 42);
  useEffect(() => {
    let active = true; setLoading(true); setNotice('');
    const load = () => listSchedules(session.access_token, { from: gridStart.toISOString(), to: gridEnd.toISOString() })
      .then((data) => { if (active) setRows(data); })
      .catch((err) => { if (active) setNotice(err.message || 'Could not load your calendar.'); })
      .finally(() => { if (active) setLoading(false); });
    void load();
    // Keep scheduled/publishing/published/failed badges current while the
    // calendar stays open; publishing is performed by the server worker.
    const timer = window.setInterval(load, 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [session.access_token, month.getFullYear(), month.getMonth(), reloadTick]);
  useEffect(() => {
    let active = true;
    api('/api/connections', session.access_token)
      .then((data) => { if (active) { setConnections(data.connections || []); setConnectionsError(''); } })
      .catch((error) => { if (active) setConnectionsError(error.message || 'Could not load connected accounts.'); });
    return () => { active = false; };
  }, [session.access_token]);
  useEffect(() => {
    let active = true;
    setBrandSchedules([]); setScheduleWarning('');
    api(`/api/brand-schedule/monthly?year=${month.getFullYear()}&month=${month.getMonth() + 1}`, session.access_token)
      .then((data) => { if (active) setBrandSchedules(data.brands || []); })
      .catch(() => { if (active) setScheduleWarning('Brand schedule overlay is unavailable.'); });
    return () => { active = false; };
  }, [session.access_token, month]);
  const byDate = useMemo(() => rows.reduce((map, row) => { const key = localIso(new Date(row.scheduled_at)); (map[key] ||= []).push(row); return map; }, {}), [rows]);
  const dates = Array.from({ length: 42 }, (_, i) => { const d = new Date(gridStart); d.setDate(gridStart.getDate() + i); return d; });
  const scheduledBrands = brandSchedules.filter((b) => b.calendar.some((c) => c.date === selected && c.isScheduled));
  const selectedPlan = brandSchedules.find((b) => b.brand_key === selectedBrand);
  const selectedCell = selectedPlan?.calendar.find((c) => c.date === selected);
  const dayRows = (byDate[selected] || []).filter((r) => !selectedBrand ||
    r.brand_key === selectedBrand || r.body?.brand_key === selectedBrand);
  const changeMonth = (delta) => { const next = new Date(month.getFullYear(), month.getMonth() + delta, 1); setMonth(next); setSelected(localIso(next)); setSelectedBrand(''); };
  const cancel = async (id) => { setBusy(id); try { await cancelSchedule(session.access_token, id); setRows((old) => old.filter((r) => r.id !== id)); setNotice('Scheduled post cancelled.'); } catch (e) { setNotice(e.message || 'Could not cancel this post.'); } finally { setBusy(''); } };
  const move = async (event, day) => {
    event.preventDefault();
    const id = event.dataTransfer?.getData('text/plain');
    if (!id) {
      if (event.dataTransfer?.files?.length) setNotice('Open Multi-account campaign, then drop each design onto its account card and choose the festival date.');
      return;
    }
    const row = rows.find((item) => item.id === id);
    if (!row || row.status !== 'scheduled') return;
    const original = new Date(row.scheduled_at);
    const time = `${String(original.getHours()).padStart(2, '0')}:${String(original.getMinutes()).padStart(2, '0')}:00`;
    const next = new Date(`${day}T${time}`);
    if (!Number.isFinite(next.getTime())) return;
    const now = Date.now();
    if (next.getTime() < now + 2 * 60_000) {
      setNotice('That day and time has passed or is too close. Drop the post on a later day; its original local time will be kept.');
      return;
    }
    if (next.getTime() > now + 365 * 24 * 60 * 60_000) {
      setNotice('Scheduled posts can only be moved within the next year.');
      return;
    }
    setBusy(id);
    try {
      const data = await moveSchedule(session.access_token, id, next.toISOString());
      setRows((old) => old.map((item) => item.id === id ? data.schedule : item));
      setNotice(`Moved post to ${next.toLocaleString()}.`);
    } catch (e) { setNotice(e.message || 'Could not move scheduled post.'); }
    finally { setBusy(''); }
  };
  return <PageFrame page="calendar" onNavigate={onNavigate} email={session.user?.email} user={session.user} onSignOut={onSignOut} eyebrow="Plan ahead" title="Calendar" intro="Plan individual posts or build one campaign with a shared caption and separate media for every account." action={<div className="ws-calendar-heading-actions"><BorderGlow className="btn-glow ws-btn-glow" backgroundColor="#09090b" borderRadius={0} glowColor="199 95 74" colors={['#fafafa', '#d4d4d8', '#fafafa']} fillOpacity={0.3} glowRadius={22}><button className="ws-secondary" onClick={() => onCreate(selected)}><Icon name="plus" size={15} /> Single post</button></BorderGlow><BorderGlow className="btn-glow ws-btn-glow" backgroundColor="#09090b" borderRadius={0} glowColor="199 95 74" colors={['#fafafa', '#d4d4d8', '#fafafa']} fillOpacity={0.3} glowRadius={22}><button className="ws-primary" onClick={() => setCampaignOpen((open) => !open)}><Icon name="plus" size={15} /> Multi-account campaign</button></BorderGlow></div>}>
    {connectionsError && <div className="ws-inline-state" role="status">{connectionsError}</div>}
    {campaignOpen && <CampaignComposer session={session} accounts={connections} day={selected} onClose={() => setCampaignOpen(false)} onSaved={() => setReloadTick((n) => n + 1)} />}
    <BorderGlow className="bg-glow" backgroundColor="#09090b" borderRadius={0} glowColor="199 95 74" colors={['#fafafa', '#d4d4d8', '#fafafa']} fillOpacity={0.12} glowRadius={22}><section className="ws-panel ws-calendar-panel"><div className="ws-calendar-toolbar"><div><h2>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2><span className="ws-legend"><i /> Scheduled</span></div><div className="ws-month-actions"><button aria-label="Previous month" onClick={() => changeMonth(-1)}><Icon name="arrowLeft" size={15} /></button><button onClick={() => { const now = new Date(); setMonth(new Date(now.getFullYear(), now.getMonth(), 1)); setSelected(localIso(now)); setSelectedBrand(''); }}>Today</button><button aria-label="Next month" onClick={() => changeMonth(1)}><Icon name="arrowRight" size={15} /></button></div></div>
      <div className="ws-calendar-grid ws-weekdays">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <span key={d}>{d}</span>)}</div>
      <div className="ws-calendar-grid ws-days">{dates.map((date) => { const key = localIso(date); const items = byDate[key] || []; const today = key === localIso(new Date()); return <div role="button" tabIndex={0} key={key} className={`ws-day ${date.getMonth() === month.getMonth() ? '' : 'outside'} ${selected === key ? 'selected' : ''} ${today ? 'today' : ''}`} onClick={() => { setSelected(key); setSelectedBrand(''); }} onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setSelected(key); setSelectedBrand(''); }
      }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => move(event, key)} title="Drop a scheduled post here to move it to this date"><span className="ws-day-number">{date.getDate()}</span>
      {brandSchedules.filter((b) => b.calendar.some((c) => c.date === key && c.isScheduled)).slice(0, 3).map((b) =>
        <button type="button" key={b.brand_key} className="ws-event" title={b.brand_name}
          onClick={(e) => { e.stopPropagation(); setSelected(key); setSelectedBrand(b.brand_key); }}>● {b.brand_name}</button>)}
      {items.slice(0, 2).map((item) => <span className={`ws-event ${item.status} ${item.status === 'scheduled' ? 'draggable' : ''}`} key={item.id} draggable={item.status === 'scheduled'} onDragStart={(event) => { event.dataTransfer.setData('text/plain', item.id); event.dataTransfer.effectAllowed = 'move'; }} title={`${platformName(item.platform)} · Drag to another date to reschedule`}><BrandIcon id={item.platform} size={12} /><b>{platformName(item.platform)}</b></span>)}{items.length > 2 && <small className="ws-more">+{items.length - 2} more</small>}</div>; })}</div>
      {scheduleWarning && <div className="ws-inline-state">{scheduleWarning}</div>}
      {loading && <div className="ws-inline-state">Loading schedule…</div>}{notice && <div className="ws-inline-state" role="status">{notice}</div>}
    </section></BorderGlow>
    <BorderGlow className="bg-glow" backgroundColor="#09090b" borderRadius={0} glowColor="199 95 74" colors={['#fafafa', '#d4d4d8', '#fafafa']} fillOpacity={0.12} glowRadius={22}><section className="ws-panel ws-day-panel"><div className="ws-panel-head"><div><span className="ws-eyebrow">Selected day</span><h2>{new Date(`${selected}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</h2></div><BorderGlow className="btn-glow ws-btn-glow" backgroundColor="#09090b" borderRadius={0} glowColor="199 95 74" colors={['#fafafa', '#d4d4d8', '#fafafa']} fillOpacity={0.3} glowRadius={22}><button className="ws-secondary" onClick={() => onCreate(selected)}><Icon name="plus" size={14} /> Plan for this day</button></BorderGlow></div>
      {!!scheduledBrands.length && <div className="ps-actions">
        <button onClick={() => setSelectedBrand('')}>All brands</button>
        {scheduledBrands.map((b) => <button key={b.brand_key} aria-pressed={selectedBrand === b.brand_key}
          onClick={() => setSelectedBrand(b.brand_key)}>{b.brand_name}</button>)}
      </div>}
      {selectedPlan && <div className="ws-inline-state"><b>{selectedPlan.brand_name}</b> · {selectedCell?.status || 'off'}
        {(selectedCell?.entries || []).map((e, i) => <span key={i}> · {e.platform} {e.content_type}</span>)}
      </div>}
      {!dayRows.length ? <div className="ws-empty compact"><b>{loading ? 'Checking your schedule…' : 'Nothing planned for this day'}</b><small>Choose another date or create a post to get started.</small></div> : <div className="ws-upcoming">{dayRows.map((row) => { const needsApproval = row.body?.approval_status === 'pending'; return <div className="ws-upcoming-row" key={row.id}><span className="ws-icon"><BrandIcon id={row.platform} size={17} /></span><div><b>{platformName(row.platform)} <em className={`ws-status ${needsApproval ? 'approval-needed' : row.status}`}>{needsApproval ? 'Needs approval' : row.status}</em></b><small>{row.body?.text || row.body?.caption || 'Scheduled post'}</small></div><time>{new Date(row.scheduled_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</time>{['scheduled', 'publishing'].includes(row.status) && <button className="ws-cancel" disabled={busy === row.id} onClick={() => cancel(row.id)}>{busy === row.id ? '…' : 'Cancel'}</button>}</div>; })}</div>}
    </section></BorderGlow>
    <footer className="ws-footnote">Scheduled posts publish automatically at the selected time. Past, failed, and cancelled items remain available in History.</footer>
  </PageFrame>;
}

export { default as AnalyticsPage } from './InstagramAnalyticsPage.jsx';

export function SettingsPage({ session, onNavigate, onSignOut }) {
  const email = session?.user?.email || '';
  const isTeam = isAiAccount(email);
  const { isMobile } = useDevice();
  const showCursorSettings = !isMobile
    && (typeof window === 'undefined' || typeof window.matchMedia !== 'function' || window.matchMedia('(pointer: fine)').matches);
  const [tab, setTab] = useState(() => {
    try {
      const requested = sessionStorage.getItem('driftpost-settings-tab');
      sessionStorage.removeItem('driftpost-settings-tab');
      if (requested === 'account') return 'account';
    } catch {}
    return 'appearance';
  });
  const [profileName, setProfileName] = useState(() => getProfileDisplayName(session?.user, email));
  const [avatarStyle, setAvatarStyle] = useState(() => getProfileAvatarStyle(session?.user));
  const [avatarMode, setAvatarMode] = useState(() => getProfileCustomAvatar(session?.user) ? 'custom' : 'dicebear');
  const [customAvatar, setCustomAvatar] = useState(() => getProfileCustomAvatar(session?.user));
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarFilePreview, setAvatarFilePreview] = useState('');
  const avatarFileInput = useRef(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileNotice, setProfileNotice] = useState('');
  const [cursorStyle, setCursorStyleState] = useState(() => {
    const savedStyle = getCursorStyle();
    return CURSOR_STYLE_OPTIONS.some((item) => item.id === savedStyle)
      ? savedStyle
      : setCursorStyle('precision');
  });
  const [sfxOn, setSfxOn] = useState(() => isSfxEnabled());
  const [reducedMotion, setReducedMotion] = useState(() => {
    try { return localStorage.getItem('driftpost-reduced-motion') === 'true'; }
    catch { return false; }
  });

  useEffect(() => {
    setProfileName(getProfileDisplayName(session?.user, email));
    setAvatarStyle(getProfileAvatarStyle(session?.user));
    const uploaded = getProfileCustomAvatar(session?.user);
    setCustomAvatar(uploaded);
    setAvatarMode(uploaded ? 'custom' : 'dicebear');
  }, [
    session?.user?.id,
    session?.user?.user_metadata?.display_name,
    session?.user?.user_metadata?.avatar_style,
    session?.user?.user_metadata?.avatar_type,
    session?.user?.user_metadata?.avatar_url,
    session?.user?.user_metadata?.avatar_path,
  ]);

  useEffect(() => {
    if (!avatarFile) {
      setAvatarFilePreview('');
      return undefined;
    }
    const preview = URL.createObjectURL(avatarFile);
    setAvatarFilePreview(preview);
    return () => URL.revokeObjectURL(preview);
  }, [avatarFile]);

  const selectCursor = (id, event = null) => {
    const origin = event ? { clientX: event.clientX, clientY: event.clientY } : null;
    setCursorStyleState(setCursorStyle(id, origin));
  };

  const saveProfile = async () => {
    if (profileBusy) return;
    setProfileBusy(true);
    setProfileError('');
    setProfileNotice('');
    let uploadedPath = '';
    try {
      const client = await getSupabase();
      if (!client) throw new Error('Account settings are unavailable. Refresh and try again.');
      const displayName = profileName.trim().slice(0, 64) || createDefaultDisplayName(session?.user?.id, email);
      const previousAvatar = getProfileCustomAvatar(session?.user);
      let avatarUrl = diceBearAvatarUrl(session?.user?.id || email, avatarStyle);
      let avatarPath = '';
      if (avatarMode === 'custom') {
        if (avatarFile) {
          const validationError = validateProfileAvatarFile(avatarFile);
          if (validationError) throw new Error(validationError);
          const extension = profileAvatarExtension(avatarFile);
          uploadedPath = `${session.user.id}/${crypto.randomUUID()}.${extension}`;
          const bucket = client.storage.from(PROFILE_AVATAR_BUCKET);
          const { error: uploadError } = await bucket.upload(uploadedPath, avatarFile, {
            cacheControl: '31536000',
            contentType: avatarFile.type,
            upsert: false,
          });
          if (uploadError) throw uploadError;
          avatarPath = uploadedPath;
          avatarUrl = bucket.getPublicUrl(avatarPath).data.publicUrl;
        } else if (customAvatar?.url && customAvatar?.path) {
          avatarUrl = customAvatar.url;
          avatarPath = customAvatar.path;
        } else {
          throw new Error('Choose an avatar style or upload your photo first.');
        }
      }
      const { error } = await client.auth.updateUser({
        data: {
          display_name: displayName,
          avatar_type: avatarMode,
          avatar_style: avatarMode === 'dicebear' ? avatarStyle : null,
          avatar_url: avatarUrl,
          avatar_path: avatarPath || null,
        },
      });
      if (error) throw error;
      setProfileName(displayName);
      setCustomAvatar(avatarMode === 'custom' ? { url: avatarUrl, path: avatarPath } : null);
      setAvatarFile(null);
      setProfileNotice('Your profile was saved.');
      if (previousAvatar?.path && previousAvatar.path !== avatarPath) {
        await client.storage.from(PROFILE_AVATAR_BUCKET).remove([previousAvatar.path]).catch(() => {});
      }
    } catch (error) {
      if (uploadedPath) {
        const client = await getSupabase().catch(() => null);
        if (client) await client.storage.from(PROFILE_AVATAR_BUCKET).remove([uploadedPath]).catch(() => {});
      }
      setProfileError(error?.message || 'Could not save your profile.');
    } finally {
      setProfileBusy(false);
    }
  };

  const profileAvatarPreview = avatarMode === 'custom'
    ? avatarFilePreview || customAvatar?.url || diceBearAvatarUrl(session?.user?.id || email, avatarStyle)
    : diceBearAvatarUrl(session?.user?.id || email, avatarStyle);

  useEffect(() => {
    document.documentElement.dataset.motion = reducedMotion ? 'reduced' : 'full';
    try { localStorage.setItem('driftpost-reduced-motion', reducedMotion ? 'true' : 'false'); } catch {}
  }, [reducedMotion]);

  return (
    <PageFrame
      page="settings"
      onNavigate={onNavigate}
      email={email}
      user={session?.user}
      onSignOut={onSignOut}
      eyebrow="Preferences"
      title="Settings"
      intro={showCursorSettings
        ? 'Customize your workspace appearance, cursor, feedback, and account.'
        : 'Customize your workspace appearance, feedback, and account.'}
    >
      <div className="ws-settings-page">
        <div className="ws-settings-tabs" role="tablist" aria-label="Settings categories">
          {[
            { id: 'appearance', label: showCursorSettings ? 'Appearance & Cursor' : 'Appearance', icon: 'sparkles' },
            { id: 'experience', label: 'Sound & Motion', icon: 'volumeOn' },
            { id: 'account', label: 'Account', icon: 'users' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={tab === item.id ? 'ws-settings-tab active' : 'ws-settings-tab'}
              onClick={() => setTab(item.id)}
            >
              <Icon name={item.icon} size={15} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        {tab === 'appearance' && (
          <>
            {showCursorSettings && (
              <section className="ws-panel ws-settings-section">
                <div className="ws-settings-section-head">
                  <div>
                    <span className="ws-eyebrow">Pointer Studio</span>
                    <h2>Cursor Varieties</h2>
                  </div>
                  <span className="ws-settings-pill">{CURSOR_STYLE_OPTIONS.find((c) => c.id === cursorStyle)?.label || 'Precision Vector'}</span>
                </div>
                <div className="ws-cursor-grid" role="radiogroup" aria-label="Cursor style">
                  {CURSOR_STYLE_OPTIONS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={cursorStyle === item.id}
                      className={cursorStyle === item.id ? 'ws-cursor-card active' : 'ws-cursor-card'}
                      onClick={(e) => selectCursor(item.id, e)}
                    >
                      <span className="ws-cursor-preview" aria-hidden="true"><img alt="" src={`data:image/svg+xml,${encodeURIComponent(item.svg.replaceAll('__ACCENT__', '#2563eb'))}`} /></span>
                      <span className="ws-mood-card-copy">
                        <b>{item.label}</b>
                        <small>{item.note}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {tab === 'experience' && (
          <section className="ws-panel ws-settings-section">
            <span className="ws-eyebrow">Experience</span>
            <h2>Sound & Motion</h2>
            <div className="ws-settings-list">
              <div className="ws-settings-row">
                <div>
                  <b>Interface Sound (SFX)</b>
                  <small>Crisp tactile audio feedback on taps and actions</small>
                </div>
                <button
                  type="button"
                  className={sfxOn ? 'ws-settings-toggle on' : 'ws-settings-toggle'}
                  onClick={() => {
                    const next = !sfxOn;
                    setSfxOn(next);
                    setSfxEnabled(next);
                  }}
                  aria-pressed={sfxOn}
                  aria-label="Interface sound"
                >
                  <span className="ws-toggle-track" aria-hidden="true"><i /></span>
                  <span className="ws-toggle-accessible">{sfxOn ? 'On' : 'Off'}</span>
                </button>
              </div>
              <div className="ws-settings-row">
                <div>
                  <b>Reduce Motion</b>
                  <small>Minimize spring animations and page transitions</small>
                </div>
                <button
                  type="button"
                  className={reducedMotion ? 'ws-settings-toggle on' : 'ws-settings-toggle'}
                  onClick={() => setReducedMotion((v) => !v)}
                  aria-pressed={reducedMotion}
                  aria-label="Reduce motion"
                >
                  <span className="ws-toggle-track" aria-hidden="true"><i /></span>
                  <span className="ws-toggle-accessible">{reducedMotion ? 'On' : 'Off'}</span>
                </button>
              </div>
            </div>
          </section>
        )}

        {tab === 'account' && (
          <section className="ws-panel ws-settings-section">
            <span className="ws-eyebrow">Identity</span>
            <h2>Profile & Account</h2>
            <div className="ws-profile-editor">
              <div className="ws-profile-editor-top">
                <ProfileAvatar
                  src={profileAvatarPreview}
                  className="ws-profile-preview"
                />
                <div>
                  <b>Your profile</b>
                  <small>Your name and avatar appear in your Driftpost workspace.</small>
                </div>
              </div>
              <label className="ws-profile-name-field">
                <span>Display name</span>
                <input
                  type="text"
                  value={profileName}
                  maxLength={64}
                  autoComplete="nickname"
                  placeholder="Choose a name"
                  onChange={(event) => setProfileName(event.target.value)}
                />
              </label>
              <div className="ws-profile-avatar-field">
                <div>
                  <b>Choose an avatar</b>
                  <small>Choose a style or upload your own JPG, PNG, WebP, or AVIF image (up to 3 MB).</small>
                </div>
                <div className="ws-profile-avatar-options" role="radiogroup" aria-label="Profile avatar style">
                  {PROFILE_AVATAR_STYLES.map((style) => (
                    <button
                      type="button"
                      key={style.id}
                      className={avatarMode === 'dicebear' && avatarStyle === style.id ? 'ws-avatar-choice active' : 'ws-avatar-choice'}
                      role="radio"
                      aria-checked={avatarMode === 'dicebear' && avatarStyle === style.id}
                      onClick={() => {
                        setAvatarStyle(style.id);
                        setAvatarMode('dicebear');
                        setAvatarFile(null);
                      }}
                    >
                      <img src={diceBearAvatarUrl(session?.user?.id || email, style.id)} alt="" />
                      <span>{style.label}</span>
                    </button>
                  ))}
                  {(customAvatar || avatarFile) && (
                    <button
                      type="button"
                      className={avatarMode === 'custom' ? 'ws-avatar-choice active' : 'ws-avatar-choice'}
                      role="radio"
                      aria-checked={avatarMode === 'custom'}
                      onClick={() => setAvatarMode('custom')}
                    >
                      <img src={avatarFilePreview || customAvatar?.url} alt="" />
                      <span>My photo</span>
                    </button>
                  )}
                </div>
                <input
                  ref={avatarFileInput}
                  className="ws-avatar-file-input"
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.avif,image/jpeg,image/png,image/webp,image/avif"
                  aria-label="Upload your profile picture"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (!file) return;
                    const error = validateProfileAvatarFile(file);
                    if (error) {
                      setProfileError(error);
                      setProfileNotice('');
                      return;
                    }
                    setProfileError('');
                    setAvatarFile(file);
                    setAvatarMode('custom');
                    setProfileNotice('Photo selected. Save your profile to apply it.');
                  }}
                />
                <button
                  type="button"
                  className="ws-avatar-upload-action"
                  onClick={() => avatarFileInput.current?.click()}
                >
                  <Icon name="upload" size={15} />
                  <span>{avatarFile || customAvatar ? 'Choose a different photo' : 'Upload your photo'}</span>
                </button>
              </div>
              {profileError && <p className="ws-profile-message is-error" role="alert">{profileError}</p>}
              {profileNotice && <p className="ws-profile-message" role="status">{profileNotice}</p>}
              <button type="button" className="ws-primary ws-profile-save" onClick={saveProfile} disabled={profileBusy}>
                {profileBusy ? 'Saving…' : 'Save profile'}
              </button>
            </div>
            <div className="ws-settings-list">
              <div className="ws-settings-row">
                <div>
                  <b>Signed in as</b>
                  <small>{email || 'Workspace account'}</small>
                </div>
                <span className="ws-settings-pill">{isTeam ? 'Team Studio' : 'Personal'}</span>
              </div>
              <div className="ws-settings-foot">
                <button type="button" className="ws-secondary" onClick={() => onNavigate('accounts')}>
                  Connected accounts
                </button>
                <button type="button" className="ws-secondary" onClick={() => onNavigate('history')}>
                  Publishing history
                </button>
                {onSignOut && (
                  <button type="button" className="ws-secondary ws-settings-signout" onClick={onSignOut}>
                    Sign out
                  </button>
                )}
              </div>
            </div>
          </section>
        )}
      </div>
    </PageFrame>
  );
}
