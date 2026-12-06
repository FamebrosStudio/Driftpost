import BorderGlow from './components/reactbits/BorderGlow.jsx';
import React, { lazy, Suspense, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import PageLoading from './PageLoading.jsx';
import { isAiAccount } from './ai-access.js';
import { installGlobalSfx } from './utils/sfx.js';
import { enterManualWorkflow } from './stage2/captionDraftScope.js';
// Load Team Video styles with the console shell instead of relying on a
// nested lazy import's CSS preload, which can leave the page unstyled when
// users open its deep link directly.
import './workspace/team-video.css';
import './workspace/workspace-motion.css';

const ConnectPage = lazy(() => import('./connect/ConnectPage.jsx'));
const StageOnePage = lazy(() => import('./stage1/StageOnePage.jsx'));
const StageTwoPage = lazy(() => import('./stage2/StageTwoPage.jsx'));
const StageThreePage = lazy(() => import('./stage3/StageThreePage.jsx'));
const WorkspaceNav = lazy(() => import('./workspace/Workspace.jsx').then((module) => ({ default: module.WorkspaceNav })));
const DashboardPage = lazy(() => import('./workspace/Workspace.jsx').then((module) => ({ default: module.DashboardPage })));
const CalendarPage = lazy(() => import('./workspace/Workspace.jsx').then((module) => ({ default: module.CalendarPage })));
const AnalyticsPage = lazy(() => import('./workspace/Workspace.jsx').then((module) => ({ default: module.AnalyticsPage })));
const SettingsPage = lazy(() => import('./workspace/Workspace.jsx').then((module) => ({ default: module.SettingsPage })));
const AutomationsPage = lazy(() => import('./workspace/AutomationsPage.jsx'));
const TeamVideoPage = lazy(() => import('./workspace/TeamVideoPage.jsx'));
const TeamVideoReviewPage = lazy(() => import('./workspace/TeamVideoReviewPage.jsx'));
const FeedItPage = lazy(() => import('./workspace/FeedItPage.jsx'));
const HistoryPage = lazy(() => import('./history/HistoryPage.jsx'));
const AssistantDock = lazy(() => import('./workspace/AssistantDock.jsx'));
const loadPage = (element, label = 'Loading workspace…') => (
  <Suspense fallback={<PageLoading label={label} />}>{element}</Suspense>
);

// Console entry — Overview, Calendar, Analytics and History surround the
// existing create flow. A draft stage is persisted so refresh stays safe.
function loadStage() {
  try {
    const s = localStorage.getItem('driftpost-stage');
    if (s === '1' || s === '2' || s === '3') return s;
    return 'connect';
  } catch { return 'connect'; }
}

const CONSOLE_PATHS = {
  '/': ['home', ''], '/console': ['home', ''], '/console/calendar': ['calendar', ''], '/console/analytics': ['analytics', ''],
  '/console/automations': ['automations', ''], '/console/history': ['history', ''],
  '/console/accounts': ['accounts', ''], '/console/settings': ['settings', ''], '/console/team-video': ['team-video', ''], '/console/team-video/review': ['team-video-review', ''], '/console/feed-it': ['feed-it', ''],
  '/console/create': ['create', '1'], '/console/create/1': ['create', '1'],
  '/console/create/2': ['create', '2'], '/console/create/3': ['create', '3'],
};
const consoleRoute = () => CONSOLE_PATHS[window.location.pathname.replace(/\/$/, '') || '/console'] || ['home', ''];
const routeFor = (view, stage) => view === 'create' ? `/console/create/${stage || '1'}` : view === 'home' ? '/console' : view === 'team-video-review' ? '/console/team-video/review' : `/console/${view}`;

function BackgroundPublishNotice({ notice, onDismiss }) {
  if (!notice) return null;
  const accounts = Object.entries(notice.accounts || {});
  return (
    <aside className="bg-publish-notice" role="status" aria-live="polite">
      <span className="bg-publish-notice__icon" aria-hidden="true">↗</span>
      <div>
        <div className="bg-publish-notice__heading">
          <strong>{notice.inProgress > 0 ? 'Publishing in background' : 'Background batch finished'}</strong>
          {notice.inProgress > 0 && <span className="bg-publish-live">LIVE</span>}
        </div>
        <p>{notice.inProgress > 0
          ? `${notice.inProgress} queued or publishing · ${notice.published} published · ${notice.failed} failed`
          : `${notice.published} published · ${notice.failed} failed`}</p>
        <div className="bg-publish-notice__accounts">
          {accounts.slice(0, 8).map(([key, post]) => (
            <div className="bg-publish-notice__account" key={key}>
              <div><span>{post.account || 'Account'}</span><small>{post.state === 'completed' ? 'Published' : post.state === 'failed' ? 'Failed' : post.state === 'queued' ? 'Queued' : post.message || 'Publishing'}</small></div>
              <div className="bg-publish-notice__track"><i style={{ width: `${Math.max(0, Math.min(100, Number(post.progress) || 0))}%` }} /></div>
            </div>
          ))}
          {accounts.length > 8 && <small>And {accounts.length - 8} more destinations…</small>}
        </div>
        {notice.accepted < notice.total && <small>Some destinations were not accepted; check their errors before retrying.</small>}
      </div>
      <button type="button" onClick={onDismiss} aria-label="Dismiss background publishing notice">×</button>
    </aside>
  );
}

export default function Console({ session, onSwitchAccount, onSignOut }) {
  void onSwitchAccount;
  const initialRoute = consoleRoute();
  const [stage, setStage] = useState(() => initialRoute[1] || loadStage());
  const [view, setView] = useState(() => {
    if (initialRoute[0] !== 'home' || initialRoute[1]) return initialRoute[0];
    try {
      const destination = localStorage.getItem('driftpost-after-google-business-connect');
      if (destination === 'automations') { localStorage.removeItem('driftpost-after-google-business-connect'); return destination; }
    } catch {}
    return 'home';
  });
  const [createModePicker, setCreateModePicker] = useState(false);
  const [backgroundPublishNotice, setBackgroundPublishNotice] = useState(null);
  const [automationPlatform, setAutomationPlatform] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('tab') === 'meta-ads' || params.get('connected') === 'meta-ads' || params.has('meta_ads_error') ? 'meta-ads' : 'instagram';
  });
  const effectiveView = view === 'automations' && automationPlatform === 'meta-ads' ? 'meta-ads' : view;
  useEffect(() => {
    installGlobalSfx();
  }, []);
  useEffect(() => {
    const sync = () => {
      const [nextView, nextStage] = consoleRoute();
      setView(nextView);
      if (nextStage) {
        setStage(nextStage);
        try { localStorage.setItem('driftpost-stage', nextStage); } catch {}
      }
      setCreateModePicker(false);
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  // Stages are strings everywhere ('connect' | '1' | '2' | '3') so the
  // state and localStorage can never drift apart on a number/string mismatch.
  const withTransition = (fn) => {
    const isMobile = typeof document !== 'undefined' && document.documentElement.dataset.device === 'mobile';
    if (!isMobile && typeof document !== 'undefined' && typeof document.startViewTransition === 'function') {
      try {
        document.startViewTransition(() => {
          flushSync(() => {
            fn();
          });
        });
        return;
      } catch {}
    }
    fn();
  };
  const scrollAllToTop = () => {
    try { window.scrollTo(0, 0); } catch {}
    try {
      document.querySelectorAll('.ws-main, .hist, .stage1-in, .stage2-in, .stage3-in, .team-video-main, .team-review-main')
        .forEach((el) => { el.scrollTop = 0; });
    } catch {}
  };
  const go = (next, skipTransition = false) => {
    const n = String(next);
    const apply = () => {
      setStage(n);
      try {
        if (n === 'connect') localStorage.removeItem('driftpost-stage');
        else localStorage.setItem('driftpost-stage', n);
      } catch {}
      scrollAllToTop();
      try { window.history.pushState({}, '', routeFor('create', n)); } catch {}
    };
    if (skipTransition) apply();
    else withTransition(apply);
  };
  const navigate = (next) => {
    withTransition(() => {
      scrollAllToTop();
      if (next === 'meta-ads') {
        setAutomationPlatform('meta-ads');
        setCreateModePicker(false);
        setView('automations');
        try { window.history.pushState({}, '', `${routeFor('automations', stage)}?tab=meta-ads`); } catch {}
        window.dispatchEvent(new CustomEvent('driftpost:open-meta-ads'));
        return;
      }
      if (next === 'create') {
        if (isAiAccount(session.user?.email)) {
          setCreateModePicker(true);
          setView('choose-create-mode');
          try { window.history.pushState({}, '', '/console/create'); } catch {}
          return;
        }
        enterManualWorkflow(session.user.id);
        setView('create');
        go('1', true);
        return;
      }
      if (next === 'team-video' && !isAiAccount(session.user?.email)) {
        setView('home');
        return;
      }
      setCreateModePicker(false);
      setView(next);
      try { window.history.pushState({}, '', routeFor(next, stage)); } catch {}
    });
  };
  const chooseBasic = () => {
    enterManualWorkflow(session.user.id);
    setCreateModePicker(false);
    setView('create');
    go('1');
  };
  const openHistory = () => navigate('history');
  const withBackgroundNotice = (page) => <>{page}<BackgroundPublishNotice notice={backgroundPublishNotice} onDismiss={() => setBackgroundPublishNotice(null)} /><Suspense fallback={null}><AssistantDock session={session} currentView={effectiveView} hidden={effectiveView === 'meta-ads'} onNavigate={navigate} /></Suspense></>;
  if (view === 'team-video' && isAiAccount(session.user?.email)) return withBackgroundNotice(loadPage(<TeamVideoPage session={session} onNavigate={navigate} onSignOut={onSignOut} onOpenReview={() => { setView('create'); go('3'); }} />));
  if (view === 'team-video-review' && isAiAccount(session.user?.email)) return withBackgroundNotice(loadPage(<TeamVideoReviewPage session={session} onNavigate={navigate} onSignOut={onSignOut} onOpenStageThree={() => { setView('create'); go('3'); }} />));
  if (view === 'feed-it' && isAiAccount(session.user?.email)) return withBackgroundNotice(loadPage(<FeedItPage session={session} onNavigate={navigate} onSignOut={onSignOut} />));
  // Gated pages must fall through to home for non-AI accounts, not render the create flow
  if (['team-video', 'team-video-review', 'feed-it'].includes(view)) { setView('home'); return null; }
  if (view === 'choose-create-mode' && createModePicker && isAiAccount(session.user?.email)) return withBackgroundNotice(<div className="ws"><WorkspaceNav page="create" onNavigate={navigate} email={session.user?.email} user={session.user} onSignOut={onSignOut} /><main className="ws-main ws-create-mode"><div className="ws-heading"><div><span className="ws-eyebrow">Create a post</span><h1>Choose your workflow</h1><p>Pick the posting flow for this video. Your choice only affects this post.</p></div></div><div className="ws-create-mode-grid"><button type="button" className="ws-create-mode-card" onClick={chooseBasic}><span className="ws-eyebrow">BASIC</span><strong>Standard post</strong><span>Use the regular composer to choose accounts, add media, write captions, and review your post.</span><i>Continue to basic posting →</i></button><button type="button" className="ws-create-mode-card ws-create-mode-card--advanced" onClick={() => { setCreateModePicker(false); setView('team-video'); }}><span className="ws-eyebrow">ADVANCED</span><strong>Automated video workflow</strong><span>Send a video into the private team pipeline for video analysis, brand-aware content, covers, and publishing.</span><i>Open advanced workflow →</i></button></div><BorderGlow className="btn-glow ws-btn-glow" backgroundColor="#09090b" borderRadius={0} glowColor="199 95 74" colors={['#fafafa', '#d4d4d8', '#fafafa']} fillOpacity={0.3} glowRadius={22}><button type="button" className="ws-secondary" onClick={() => { setCreateModePicker(false); setView('home'); }}>Back to overview</button></BorderGlow></main></div>);
  if (view === 'home') return withBackgroundNotice(loadPage(<DashboardPage session={session} onNavigate={navigate} onCreate={() => navigate('create')} onSignOut={onSignOut} />));
  if (view === 'calendar') return withBackgroundNotice(loadPage(<CalendarPage session={session} onNavigate={navigate} onCreate={(date) => {
    try { sessionStorage.setItem('driftpost-calendar-prefill', JSON.stringify({ date, createdAt: Date.now() })); } catch {}
    navigate('create');
  }} onSignOut={onSignOut} />));
  if (view === 'analytics') return withBackgroundNotice(loadPage(<AnalyticsPage session={session} onNavigate={navigate} onSignOut={onSignOut} />));
  if (view === 'settings') return withBackgroundNotice(loadPage(<SettingsPage session={session} onNavigate={navigate} onSignOut={onSignOut} />));
  if (view === 'automations') return withBackgroundNotice(loadPage(<AutomationsPage session={session} onNavigate={navigate} onSignOut={onSignOut} onPlatformChange={setAutomationPlatform} />));
  if (view === 'history') return withBackgroundNotice(
    <Suspense fallback={<PageLoading label="Loading History…" />}>
      <HistoryPage session={session} onNavigate={navigate} onSignOut={onSignOut} />
    </Suspense>
  );
  if (view === 'accounts') return withBackgroundNotice(loadPage(<div className="ws"><WorkspaceNav page="accounts" onNavigate={navigate} email={session.user?.email} user={session.user} onSignOut={onSignOut} /><ConnectPage session={session} onContinue={() => navigate('create')} onHistory={openHistory} onSignOut={onSignOut} embedded /></div>));
  if (stage === '3') {
    return withBackgroundNotice(loadPage(<StageThreePage session={session} onBack={() => go(2)} onStep={(step) => go(step)} onNavigate={navigate} onSignOut={onSignOut} onDone={(result) => {
      if (result?.backgroundPublish) setBackgroundPublishNotice(result.backgroundPublish);
      go(1);
    }} onBackgroundProgress={(progress) => setBackgroundPublishNotice((current) => current?.id === progress.id ? progress : current)} />));
  }
  if (stage === '2') {
    return withBackgroundNotice(loadPage(<StageTwoPage session={session} onBack={() => {
      try {
        localStorage.removeItem(`driftpost-team-workflow:${session.user.id}`);
        localStorage.removeItem(`driftpost-team-selection:${session.user.id}`);
        localStorage.removeItem(`driftpost-team-warning:${session.user.id}`);
        sessionStorage.removeItem(`driftpost-team-auto-publish:${session.user.id}`);
        sessionStorage.removeItem(`driftpost-team-transcript:${session.user.id}`);
      } catch {}
      go(1);
    }} onStep={(step) => go(step)} onNavigate={navigate} onSignOut={onSignOut} onNext={() => go(3)} />));
  }
  if (stage === '1') {
    return withBackgroundNotice(loadPage(<StageOnePage session={session} onNext={() => go(2)} onNavigate={navigate} onSignOut={onSignOut} />));
  }
  return withBackgroundNotice(loadPage(<ConnectPage session={session} onContinue={() => go(1)} onHistory={openHistory} onSignOut={onSignOut} />));
}
