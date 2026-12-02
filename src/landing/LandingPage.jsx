import React, { useState } from 'react';
import BrandIcon from '../brand.jsx';
import './landing.css';

const PREVIEW_TABS = [
  {
    id: 'publish',
    label: 'Multi-Channel Publish',
    badge: '4 Platforms',
    title: 'One upload. Native format everywhere.',
    metrics: [
      { label: 'Instagram Reels', value: 'Published', status: 'ok' },
      { label: 'Facebook Page', value: 'Published', status: 'ok' },
      { label: 'YouTube Shorts', value: 'Published', status: 'ok' },
      { label: 'X / Twitter', value: 'Scheduled', status: 'accent' },
    ],
    caption: 'Crafted from your brand voice, location, and verified handle — zero generic filler.',
  },
  {
    id: 'automations',
    label: 'Auto-Replies',
    badge: 'Instant',
    title: 'Comments, DMs, and Google Reviews on autopilot.',
    metrics: [
      { label: 'Instagram Comments', value: 'Public + DM', status: 'ok' },
      { label: 'Facebook Pages', value: 'Active', status: 'ok' },
      { label: 'Google Reviews 1–5★', value: 'Auto-Replied', status: 'ok' },
      { label: 'Excluded Words Guard', value: 'Protected', status: 'accent' },
    ],
    caption: 'Saves instantly while background workers backfill unreplied comments and reviews.',
  },
  {
    id: 'mcp',
    label: 'AI MCP (@driftpost)',
    badge: 'OAuth 2.1',
    title: 'Publish directly from ChatGPT, Claude, or Cursor.',
    metrics: [
      { label: 'ChatGPT Connector', value: 'Connected', status: 'ok' },
      { label: 'Brand Profiles', value: 'Synced', status: 'ok' },
      { label: 'Carousel & Video', value: 'Supported', status: 'ok' },
      { label: 'Scoped Tokens', value: 'Revocable', status: 'accent' },
    ],
    caption: 'Mention @driftpost with a video or link — your AI writes the copy and Driftpost publishes it.',
  },
];

const BENTO_ITEMS = [
  {
    size: 'wide',
    tag: 'Publishing Desk',
    title: 'Ship to Instagram, Facebook, YouTube, and X in one pass.',
    copy: 'Upload once. Driftpost adapts aspect ratios, covers, collaborators, and captions per channel without re-uploading.',
  },
  {
    size: 'normal',
    tag: 'Automations',
    title: 'Instant comment, DM, and Google Review replies.',
    copy: 'Keyword triggers, excluded-word filters, and 1–5 star Google Business templates running continuously in the background.',
  },
  {
    size: 'normal',
    tag: 'Native MCP',
    title: 'Built-in @driftpost connector for ChatGPT & Claude.',
    copy: 'Connect over OAuth 2.1 in seconds. Search accounts, inspect schedules, and publish straight from your AI chat.',
  },
  {
    size: 'wide',
    tag: 'Brand Memory & Team Video',
    title: 'Every brand stays isolated, accurate, and on-voice.',
    copy: 'Drop raw clips into Google Drive or Team Video. Driftpost verifies the brand visually, writes channel-native copy, and queues publishing.',
  },
];

const STEPS = [
  { num: '01', title: 'Connect channels', copy: 'Link Instagram, Facebook, YouTube, X, and Google Business via official OAuth.' },
  { num: '02', title: 'Drop media or mention @driftpost', copy: 'Upload in the studio, sync from Drive, or trigger directly inside ChatGPT.' },
  { num: '03', title: 'Publish & automate', copy: 'Schedule across every account and let background automations handle replies.' },
];

export default function LandingPage({ onEnter, session, setPubPage }) {
  const [activeTab, setActiveTab] = useState('publish');
  const current = PREVIEW_TABS.find((t) => t.id === activeTab) || PREVIEW_TABS[0];

  const handleCardMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
  };

  return (
    <div className="lp-root">
      {/* Subtle mineral dot-grid ambient backdrop (zero purple) */}
      <div className="lp-bg-grid" aria-hidden="true" />

      {/* Refractive Liquid Glass Floating Navbar */}
      <header className="lp-nav-wrap">
        <nav className="lp-nav" aria-label="Primary">
          <a
            href="/"
            className="lp-logo"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <img src="/logo-dark.png" alt="Driftpost" width="132" height="34" />
          </a>

          <div className="lp-nav-links">
            <a href="#features">Features</a>
            <a href="#workflow">Workflow</a>
            <button type="button" onClick={() => setPubPage('platforms')}>Platforms</button>
            <button type="button" onClick={() => setPubPage('faq')}>FAQ</button>
          </div>

          <div className="lp-nav-actions">
            <button type="button" className="lp-btn-primary" onClick={onEnter}>
              {session ? 'Open Console' : 'Get Started'}
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12h14" />
                <path d="m12 5 7 7-7 7" />
              </svg>
            </button>
          </div>
        </nav>
      </header>

      <main className="lp-main">
        {/* Hero */}
        <section className="lp-hero">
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
            One fast workspace for agencies and multi-brand teams to schedule reels, reply to comments and Google reviews, and publish directly from ChatGPT.
          </p>

          <div className="lp-hero-cta">
            <button type="button" className="lp-btn-primary lp-btn-lg" onClick={onEnter}>
              {session ? 'Enter Workspace' : 'Start Free with Google'}
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12h14" />
                <path d="m12 5 7 7-7 7" />
              </svg>
            </button>
            <a href="#features" className="lp-btn-secondary lp-btn-lg">
              Explore workspace
            </a>
          </div>

          {/* Supported Platforms Strip */}
          <div className="lp-platforms-strip" aria-label="Supported platforms">
            <span className="lp-plat-chip"><BrandIcon id="instagram" size={16} /> Instagram</span>
            <span className="lp-plat-chip"><BrandIcon id="facebook" size={16} /> Facebook</span>
            <span className="lp-plat-chip"><BrandIcon id="youtube" size={16} /> YouTube</span>
            <span className="lp-plat-chip"><BrandIcon id="x" size={15} /> X</span>
            <span className="lp-plat-chip">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M21.805 10.023H12v3.955h5.617c-.242 1.298-.977 2.398-2.082 3.133v2.602h3.367c1.97-1.813 3.103-4.484 3.103-7.656 0-.68-.062-1.355-.2-2.034z" fill="#4285F4" />
                <path d="M12 22c2.81 0 5.168-.93 6.891-2.518l-3.367-2.602c-.934.625-2.129.996-3.524.996-2.711 0-5.008-1.832-5.828-4.293H2.695v2.688C4.41 19.676 7.93 22 12 22z" fill="#34A853" />
                <path d="M6.172 13.583A5.97 5.97 0 0 1 5.852 12c0-.551.098-1.086.32-1.583V7.729H2.695A9.996 9.996 0 0 0 2 12c0 1.613.387 3.141 1.07 4.488l3.102-2.905z" fill="#FBBC05" />
                <path d="M12 6.125c1.527 0 2.898.523 3.977 1.555l2.984-2.984C17.164 3.016 14.805 2 12 2 7.93 2 4.41 4.324 2.695 7.729l3.477 2.688C6.992 7.957 9.289 6.125 12 6.125z" fill="#EA4335" />
              </svg>
              Google Business
            </span>
          </div>

          {/* Interactive Live Product Preview Window */}
          <div className="lp-preview-shell" onMouseMove={handleCardMove}>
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
              <div className="lp-preview-copy">
                <h2>{current.title}</h2>
                <p>{current.caption}</p>
              </div>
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

        {/* Bento Feature Grid */}
        <section id="features" className="lp-section">
          <div className="lp-section-head">
            <h2>Built for speed and scale.</h2>
          </div>

          <div className="lp-bento">
            {BENTO_ITEMS.map((item) => (
              <article
                key={item.tag}
                className={`lp-bento-card ${item.size === 'wide' ? 'is-wide' : ''}`}
                onMouseMove={handleCardMove}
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
            <h2>From raw clip to published in three steps.</h2>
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

        {/* Final CTA */}
        <section className="lp-cta-banner" onMouseMove={handleCardMove}>
          <h2>Ready to run every brand from one desk?</h2>
          <button type="button" className="lp-btn-primary lp-btn-lg" onClick={onEnter}>
            {session ? 'Open Console' : 'Get Started Now'}
          </button>
        </section>
      </main>

      {/* Clean Minimal Footer */}
      <footer className="lp-footer">
        <div className="lp-footer-inner">
          <span className="lp-footer-copy">© {new Date().getFullYear()} Driftpost</span>
          <div className="lp-footer-links">
            <button type="button" onClick={() => setPubPage('about')}>About</button>
            <button type="button" onClick={() => setPubPage('privacy')}>Privacy</button>
            <button type="button" onClick={() => setPubPage('terms')}>Terms</button>
            <button type="button" onClick={() => setPubPage('data-deletion')}>Data Deletion</button>
            <button type="button" onClick={() => setPubPage('contact')}>Contact</button>
          </div>
        </div>
      </footer>
    </div>
  );
}
