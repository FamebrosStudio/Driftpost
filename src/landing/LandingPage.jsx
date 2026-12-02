import React, { Suspense, lazy, useEffect, useState } from 'react';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import BrandIcon from '../brand.jsx';
import Aurora from '../components/Aurora.jsx';
import CardNav from '../components/CardNav.jsx';
import './landing.css';

const ColorBends = lazy(() => import('../components/ColorBends.jsx'));

const PREVIEW_TABS = [
  {
    id: 'publish',
    label: 'Publish',
    badge: '4 Channels',
    title: 'One upload. Native everywhere.',
    metrics: [
      { label: 'Instagram Reels', value: 'Published', status: 'ok' },
      { label: 'Facebook Page', value: 'Published', status: 'ok' },
      { label: 'YouTube Shorts', value: 'Published', status: 'ok' },
      { label: 'X / Twitter', value: 'Scheduled', status: 'accent' },
    ],
  },
  {
    id: 'automations',
    label: 'Automate',
    badge: 'Instant',
    title: 'Comments, DMs & Google Reviews.',
    metrics: [
      { label: 'Instagram Comments', value: 'Public + DM', status: 'ok' },
      { label: 'Facebook Pages', value: 'Active', status: 'ok' },
      { label: 'Google Reviews 1–5★', value: 'Auto-Replied', status: 'ok' },
      { label: 'Excluded Words', value: 'Protected', status: 'accent' },
    ],
  },
  {
    id: 'mcp',
    label: 'AI MCP',
    badge: '@driftpost',
    title: 'Publish straight from ChatGPT.',
    metrics: [
      { label: 'ChatGPT Connector', value: 'Connected', status: 'ok' },
      { label: 'Brand Memory', value: 'Synced', status: 'ok' },
      { label: 'Carousel & Video', value: 'Supported', status: 'ok' },
      { label: 'OAuth 2.1 Tokens', value: 'Scoped', status: 'accent' },
    ],
  },
];

const BENTO_ITEMS = [
  {
    size: 'wide',
    tag: 'Publishing',
    title: 'Ship to Instagram, Facebook, YouTube, and X in one pass.',
    copy: 'Upload once. Driftpost formats covers, collaborators, and captions for every platform.',
  },
  {
    size: 'normal',
    tag: 'Automations',
    title: 'Instant comment, DM, and Google Review replies.',
    copy: 'Keyword triggers, excluded-word filters, and 1–5 star Google templates running in the background.',
  },
  {
    size: 'normal',
    tag: 'Native MCP',
    title: 'Built-in @driftpost connector for ChatGPT & Claude.',
    copy: 'Connect with OAuth 2.1 in seconds and publish directly from your AI chat.',
  },
  {
    size: 'wide',
    tag: 'Team Video',
    title: 'Every brand stays isolated, verified, and on-voice.',
    copy: 'Drop raw clips into Drive or Team Video — Driftpost verifies the brand and queues publishing.',
  },
];

const STEPS = [
  { num: '01', title: 'Connect channels', copy: 'Link Instagram, Facebook, YouTube, X, and Google Business via official OAuth.' },
  { num: '02', title: 'Upload or mention @driftpost', copy: 'Drop media in the studio, sync from Drive, or trigger from ChatGPT.' },
  { num: '03', title: 'Publish & automate', copy: 'Schedule across every account while background automations handle replies.' },
];

const NAV_ITEMS = [
  {
    label: 'Product',
    description: 'Publishing, automations, and native AI MCP.',
    links: [
      { label: 'Home', href: '/', page: 'home' },
      { label: 'Features', href: '/#features', page: 'home', hash: 'features' },
      { label: 'Workflow', href: '/#workflow', page: 'home', hash: 'workflow' },
      { label: 'Platforms', href: '/platforms', page: 'platforms' },
    ],
  },
  {
    label: 'Company',
    description: 'Built by Famebros Studio for multi-brand teams.',
    links: [
      { label: 'About', href: '/about', page: 'about' },
      { label: 'FAQ', href: '/faq', page: 'faq' },
      { label: 'Contact', href: '/contact', page: 'contact' },
    ],
  },
  {
    label: 'Legal',
    description: 'Privacy, terms, and full data control.',
    links: [
      { label: 'Privacy', href: '/privacy', page: 'privacy' },
      { label: 'Terms', href: '/terms', page: 'terms' },
      { label: 'Data Deletion', href: '/data-deletion', page: 'data-deletion' },
    ],
  },
];

export default function LandingPage({ onEnter, session, pubPage = 'home', pubContent = null, setPubPage }) {
  const [activeTab, setActiveTab] = useState('publish');
  const current = PREVIEW_TABS.find((t) => t.id === activeTab) || PREVIEW_TABS[0];
  const isDocPage = pubPage && pubPage !== 'home' && pubContent;

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const lenis = new Lenis({
      duration: 1.15,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
    });
    let rafId = 0;
    const raf = (time) => {
      lenis.raf(time);
      rafId = window.requestAnimationFrame(raf);
    };
    rafId = window.requestAnimationFrame(raf);
    return () => {
      window.cancelAnimationFrame(rafId);
      lenis.destroy();
    };
  }, []);

  const goHome = (e) => {
    if (e) e.preventDefault();
    setPubPage('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleNavLinkClick = (link, _item, event) => {
    if (event) event.preventDefault();
    if (link.page) {
      setPubPage(link.page);
    }
    if (link.hash) {
      window.setTimeout(() => {
        document.getElementById(link.hash)?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <div className="lp-root">
      {/* Aurora backdrop + always-active ColorBends banded blades */}
      <div className="landing-aurora-layer" aria-hidden="true">
        <Aurora
          colorStops={['#d39af2', '#7742df', '#35166f']}
          amplitude={0.9}
          blend={0.28}
          speed={0.28}
          height={0.46}
          scale={1.05}
          glow={0.22}
          brightness={1.1}
          layers={1}
          mouseInteraction={false}
          intro={false}
          opacity={0.32}
          dpr={1}
          paused={false}
        />
      </div>
      <div className="landing-color-bends-layer is-active" aria-hidden="true">
        <Suspense fallback={null}>
          <ColorBends
            className="landing-color-bends"
            colors={['#51249c', '#8b4bd4', '#bd82e8']}
            speed={0.12}
            scale={1.1}
            frequency={1}
            warpStrength={0.85}
            mouseInfluence={0.12}
            parallax={0.15}
            noise={0.2}
            iterations={1}
            intensity={0.95}
            bandWidth={5}
          />
        </Suspense>
      </div>

      {/* React Bits CardNav (Landing & Public Pages) */}
      <div className="lp-cardnav-wrap">
        <CardNav
          logo="/logo-dark.png"
          logoAlt="Driftpost"
          logoHref="/"
          items={NAV_ITEMS}
          theme="dark"
          surface="glass"
          maxWidth={960}
          cta={{
            label: session ? 'Open Console' : 'Get Started',
            onClick: onEnter,
          }}
          onLinkClick={handleNavLinkClick}
        />
      </div>

      <main className="lp-main">
        {isDocPage ? (
          <section className="lp-doc-page">
            <div className="lp-doc-header">
              <button type="button" className="lp-back-pill" onClick={goHome}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M19 12H5" />
                  <path d="m12 19-7-7 7-7" />
                </svg>
                Back to Home
              </button>
              <h1 className="lp-doc-title">{pubContent.title}</h1>
              {pubContent.intro ? <p className="lp-doc-intro">{pubContent.intro}</p> : null}
            </div>

            {Array.isArray(pubContent.sections) && pubContent.sections.length > 0 ? (
              <div className="lp-doc-grid">
                {pubContent.sections.map((sec, idx) => (
                  <article key={`${sec.h}-${idx}`} className="lp-doc-card">
                    <span className="lp-doc-num">{String(idx + 1).padStart(2, '0')}</span>
                    <h2>{sec.h}</h2>
                    <p>{sec.p}</p>
                  </article>
                ))}
              </div>
            ) : null}

            {pubPage === 'contact' ? (
              <div className="lp-cta-banner">
                <h2>Reach the Driftpost team directly.</h2>
                <a href="mailto:famebros.studio@gmail.com" className="lp-btn-primary lp-btn-lg">
                  famebros.studio@gmail.com
                </a>
              </div>
            ) : null}
          </section>
        ) : (
          <>
        {/* Full-Width Split Hero (Hick's Law: 1 primary CTA, zero wasted margins) */}
        <section className="lp-hero-split">
          <div className="lp-hero-left">
            <div className="lp-live-pill">
              <span className="lp-live-dot" />
              <span>Multi-Brand Publishing · Automations · Native MCP</span>
            </div>

            <h1 className="lp-h1">
              Publish everywhere.
              <br />
              <span className="lp-h1-muted">Automate every reply.</span>
            </h1>

            <p className="lp-lead">
              One fast workspace to schedule reels across every brand, auto-reply to comments and Google reviews, and publish straight from ChatGPT.
            </p>

            <div className="lp-hero-cta">
              <button type="button" className="lp-btn-primary lp-btn-lg" onClick={onEnter}>
                {session ? 'Enter Workspace' : 'Start Free with Google'}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12h14" />
                  <path d="m12 5 7 7-7 7" />
                </svg>
              </button>
            </div>

            <div className="lp-platforms-card" aria-label="Supported platforms">
              <div className="lp-platforms-row">
                <span className="lp-platform-pill"><BrandIcon id="instagram" size={15} /> Instagram</span>
                <span className="lp-platform-pill"><BrandIcon id="facebook" size={15} /> Facebook</span>
                <span className="lp-platform-pill"><BrandIcon id="youtube" size={15} /> YouTube</span>
                <span className="lp-platform-pill">
                  <svg className="lp-plat-svg" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                  </svg>
                  X
                </span>
                <span className="lp-platform-pill">
                  <svg className="lp-plat-svg" width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M21.805 10.023H12v3.955h5.617c-.242 1.298-.977 2.398-2.082 3.133v2.602h3.367c1.97-1.813 3.103-4.484 3.103-7.656 0-.68-.062-1.355-.2-2.034z" fill="#4285F4" />
                    <path d="M12 22c2.81 0 5.168-.93 6.891-2.518l-3.367-2.602c-.934.625-2.129.996-3.524.996-2.711 0-5.008-1.832-5.828-4.293H2.695v2.688C4.41 19.676 7.93 22 12 22z" fill="#34A853" />
                    <path d="M6.172 13.583A5.97 5.97 0 0 1 5.852 12c0-.551.098-1.086.32-1.583V7.729H2.695A9.996 9.996 0 0 0 2 12c0 1.613.387 3.141 1.07 4.488l3.102-2.905z" fill="#FBBC05" />
                    <path d="M12 6.125c1.527 0 2.898.523 3.977 1.555l2.984-2.984C17.164 3.016 14.805 2 12 2 7.93 2 4.41 4.324 2.695 7.729l3.477 2.688C6.992 7.957 9.289 6.125 12 6.125z" fill="#EA4335" />
                  </svg>
                  Google Business
                </span>
              </div>
            </div>
          </div>

          {/* Interactive Live Product Preview Window */}
          <div className="lp-preview-shell">
            <div className="lp-preview-bar">
              <div className="lp-window-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <div className="lp-preview-tabs" role="tablist">
                {PREVIEW_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    className={`lp-preview-tab ${activeTab === tab.id ? 'is-active' : ''}`}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <span className="lp-preview-badge">{current.badge}</span>
            </div>

            <div className="lp-preview-body" key={current.id}>
              <h2 className="lp-preview-title">{current.title}</h2>
              <div className="lp-preview-grid">
                {current.metrics.map((m) => (
                  <div key={m.label} className="lp-metric-tile">
                    <span className="lp-metric-label">{m.label}</span>
                    <span className={`lp-metric-value is-${m.status}`}>{m.value}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Full-Width Bento Feature Grid */}
        <section id="features" className="lp-section">
          <div className="lp-section-head">
            <h2>Built for speed and scale.</h2>
          </div>

          <div className="lp-bento">
            {BENTO_ITEMS.map((item) => (
              <article
                key={item.tag}
                className={`lp-bento-card ${item.size === 'wide' ? 'is-wide' : ''}`}
              >
                <span className="lp-bento-tag">{item.tag}</span>
                <h3>{item.title}</h3>
                <p>{item.copy}</p>
              </article>
            ))}
          </div>
        </section>

        {/* 3-Step Workflow */}
        <section id="workflow" className="lp-section">
          <div className="lp-section-head">
            <h2>Three steps. Zero friction.</h2>
          </div>
          <div className="lp-steps">
            {STEPS.map((s) => (
              <div key={s.num} className="lp-step-card">
                <span className="lp-step-num">{s.num}</span>
                <h3>{s.title}</h3>
                <p>{s.copy}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Final Single-Action CTA */}
        <section className="lp-cta-banner">
          <h2>Run every brand from one desk.</h2>
          <button type="button" className="lp-btn-primary lp-btn-lg" onClick={onEnter}>
            {session ? 'Open Console' : 'Start Free with Google'}
          </button>
        </section>
          </>
        )}
      </main>

      {/* Clean Full-Width Footer */}
      <footer className="lp-footer">
        <div className="lp-footer-inner">
          <span className="lp-footer-copy">© {new Date().getFullYear()} Driftpost</span>
          <div className="lp-footer-links">
            <button type="button" className={pubPage === 'about' ? 'is-active' : ''} onClick={() => setPubPage('about')}>About</button>
            <button type="button" className={pubPage === 'privacy' ? 'is-active' : ''} onClick={() => setPubPage('privacy')}>Privacy</button>
            <button type="button" className={pubPage === 'terms' ? 'is-active' : ''} onClick={() => setPubPage('terms')}>Terms</button>
            <button type="button" className={pubPage === 'data-deletion' ? 'is-active' : ''} onClick={() => setPubPage('data-deletion')}>Data Deletion</button>
            <button type="button" className={pubPage === 'contact' ? 'is-active' : ''} onClick={() => setPubPage('contact')}>Contact</button>
          </div>
        </div>
      </footer>
    </div>
  );
}
