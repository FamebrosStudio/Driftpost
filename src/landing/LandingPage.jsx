import React, { Suspense, lazy, useEffect, useId, useState } from 'react';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { Facebook, Instagram, Store, Twitter, Youtube } from 'lucide-react';
import CardNav from '../components/CardNav.jsx';
import './landing.css';

const ColorBends = lazy(() => import('../components/ColorBends.jsx'));

const ART_VARIANTS = [
  {
    paths: ['M8 50 C34 50 30 17 58 17 S82 82 108 82 S126 50 152 50', 'M8 72 C34 72 37 30 62 30 S86 66 110 66 S130 28 152 28'],
    nodes: [[8, 50], [58, 17], [108, 82], [152, 50]],
  },
  {
    paths: ['M20 50 C20 27 38 10 61 10 S102 27 102 50 84 90 61 90 20 73 20 50Z', 'M61 10 V90', 'M20 50 H102'],
    nodes: [[61, 10], [102, 50], [61, 90], [20, 50]],
  },
  {
    paths: ['M14 76 L48 24 L82 60 L120 18 L148 48', 'M14 36 L48 68 L82 28 L120 78 L148 48'],
    nodes: [[14, 76], [48, 24], [82, 60], [120, 18], [148, 48]],
  },
  {
    paths: ['M8 52 C28 52 27 24 46 24 S64 78 82 78 100 34 118 34 133 66 152 66'],
    nodes: [[8, 52], [46, 24], [82, 78], [118, 34], [152, 66]],
  },
];

function LandingScrollArt({ variant = 0 }) {
  const art = ART_VARIANTS[variant % ART_VARIANTS.length];
  const gradientId = `lp-art-gradient-${useId().replace(/:/g, '')}`;
  return (
    <svg className="lp-scroll-art" viewBox="0 0 160 100" fill="none" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradientId} x1="8" y1="50" x2="152" y2="50" gradientUnits="userSpaceOnUse">
          <stop stopColor="#60a5fa" stopOpacity=".18" />
          <stop offset=".52" stopColor="#93c5fd" />
          <stop offset="1" stopColor="#2563eb" stopOpacity=".2" />
        </linearGradient>
      </defs>
      {art.paths.map((path, index) => (
        <path key={path} className={`lp-art-path lp-art-path-${index}`} d={path} stroke={`url(#${gradientId})`} />
      ))}
      {art.nodes.map(([cx, cy], index) => (
        <circle key={`${cx}-${cy}`} className="lp-art-node" cx={cx} cy={cy} r={index % 2 ? 2 : 3} fill={`url(#${gradientId})`} />
      ))}
      <circle className="lp-art-orbit" cx="80" cy="50" r="39" />
    </svg>
  );
}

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

  useEffect(() => {
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const root = document.querySelector('.lp-root');
    if (!root) return undefined;
    const revealTargets = root.querySelectorAll('[data-scroll-reveal]');
    if (reduceMotion || !('IntersectionObserver' in window)) {
      revealTargets.forEach((target) => target.classList.add('is-visible'));
      return undefined;
    }

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible', 'is-in-view');
        } else {
          entry.target.classList.remove('is-in-view');
        }
      });
    }, { threshold: 0.14, rootMargin: '0px 0px -48px 0px' });
    revealTargets.forEach((target) => observer.observe(target));

    let resetTimer = 0;
    const onScroll = () => {
      if (!root.classList.contains('is-scrolling')) root.classList.add('is-scrolling');
      window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        root.classList.remove('is-scrolling');
      }, 130);
    };
    window.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.clearTimeout(resetTimer);
      root.classList.remove('is-scrolling');
    };
  }, [isDocPage]);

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
      <div className="landing-color-bends-layer is-active" aria-hidden="true">
        <Suspense fallback={null}>
          <ColorBends
            className="landing-color-bends"
            colors={['#3f3f46', '#a1a1aa', '#e4e4e7']}
            rotation={90}
            speed={0.2}
            scale={1}
            frequency={1}
            warpStrength={1}
            mouseInfluence={1}
            noise={0.15}
            parallax={0.5}
            iterations={1}
            intensity={1}
            bandWidth={6}
            transparent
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
        <section className="lp-hero-split" data-scroll-reveal>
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
                <span className="lp-platform-pill">
                  <Instagram className="lp-plat-icon" size={16} strokeWidth={2} color="#f3f5f8" aria-hidden="true" />
                  Instagram
                </span>
                <span className="lp-platform-pill">
                  <Facebook className="lp-plat-icon" size={16} strokeWidth={2} color="#f3f5f8" aria-hidden="true" />
                  Facebook
                </span>
                <span className="lp-platform-pill">
                  <Youtube className="lp-plat-icon" size={16} strokeWidth={2} color="#f3f5f8" aria-hidden="true" />
                  YouTube
                </span>
                <span className="lp-platform-pill">
                  <Twitter className="lp-plat-icon" size={16} strokeWidth={2} color="#f3f5f8" aria-hidden="true" />
                  X
                </span>
                <span className="lp-platform-pill">
                  <Store className="lp-plat-icon" size={16} strokeWidth={2} color="#f3f5f8" aria-hidden="true" />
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
                className={`lp-bento-card lp-reveal-card ${item.size === 'wide' ? 'is-wide' : ''}`}
                data-scroll-reveal
              >
                <LandingScrollArt variant={BENTO_ITEMS.indexOf(item)} />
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
              <div key={s.num} className="lp-step-card lp-reveal-card" data-scroll-reveal>
                <LandingScrollArt variant={Number(s.num) + 1} />
                <span className="lp-step-num">{s.num}</span>
                <h3>{s.title}</h3>
                <p>{s.copy}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Final Single-Action CTA */}
        <section className="lp-cta-banner" data-scroll-reveal>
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
