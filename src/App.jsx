import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { useSession, getSupabase, pokeSession } from './session.js';
import { friendlyAuthError } from './authMessages.js';
import BrandIcon from './brand.jsx';
import ConsentGate from './connect/ConsentGate.jsx';
import AiAccessGate from './connect/AiAccessGate.jsx';
import PageLoading from './PageLoading.jsx';
import ApprovalPage from './workspace/ApprovalPage.jsx';
import { NotFoundPage, OfflinePage, ServerStartingPage, useConnectivity, useServerReadiness } from './RecoveryPages.jsx';
import { apiRequestUrl } from './lib.js';
import BorderGlow from './components/reactbits/BorderGlow.jsx';
import DriftIcon from './components/DriftIcons.jsx';
import LandingPage from './landing/LandingPage.jsx';
import Aurora from './components/Aurora.jsx';
import { GlowingEffect } from './components/ui/glowing-effect.jsx';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { createDefaultDisplayName, diceBearAvatarUrl } from './profile.js';

const Console = lazy(() => import('./console.jsx'));
const ColorBends = lazy(() => import('./components/ColorBends.jsx'));

function SpotLine({ text }) {
  const ref = useRef(null);
  const centers = useRef(null);
  const raf = useRef(0);
  // Same glow math as before — but char positions are measured once and
  // cached, and repaints run at most once per animation frame. Identical
  // pixels, zero layout-thrash while scrolling or moving the mouse.
  const measure = () => {
    const el = ref.current;
    if (!el) return [];
    const kids = el.children;
    const out = new Array(kids.length);
    for (let i = 0; i < kids.length; i++) {
      const r = kids[i].getBoundingClientRect();
      out[i] = r.left + r.width / 2;
    }
    return out;
  };
  const paint = (x) => {
    const el = ref.current;
    if (!el) return;
    if (!centers.current) centers.current = measure();
    const kids = el.children;
    const cs = centers.current;
    for (let i = 0; i < kids.length; i++) {
      const d = Math.abs(x - (cs[i] || 0));
      const glow = Math.max(0, 1 - d / 220);
      kids[i].style.opacity = (0.72 + 0.28 * glow).toFixed(2);
    }
  };
  const onMove = (e) => {
    const x = e.clientX;
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => { raf.current = 0; paint(x); });
  };
  const onLeave = () => {
    if (raf.current) { cancelAnimationFrame(raf.current); raf.current = 0; }
    paint(-9999);
  };
  useEffect(() => {
    const drop = () => { centers.current = null; };
    window.addEventListener('scroll', drop, { passive: true });
    window.addEventListener('resize', drop);
    return () => {
      window.removeEventListener('scroll', drop);
      window.removeEventListener('resize', drop);
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, []);
  return (
    <span
      ref={ref}
      className="spot"
      onMouseMove={onMove}
      onMouseLeave={onLeave}
    >
      {text.split('').map((ch, i) => <span key={i}>{ch}</span>)}
    </span>
  );
}

const PUB_PAGES = [
  { id: 'home', label: 'Home' },
  { id: 'about', label: 'About' },
  { id: 'how', label: 'How to use' },
  { id: 'docs', label: 'Docs' },
  { id: 'platforms', label: 'Platforms' },
  { id: 'faq', label: 'FAQ' },
  { id: 'contact', label: 'Contact' },
  { id: 'privacy', label: 'Privacy', hidden: true },
  { id: 'terms', label: 'Terms', hidden: true },
  { id: 'data-deletion', label: 'Data Deletion', hidden: true },
  { id: 'acceptable-use', label: 'Acceptable Use', hidden: true },
  { id: 'ai-disclaimer', label: 'AI Disclaimer', hidden: true },
  { id: 'platforms-disclaimer', label: 'Platform Disclaimer', hidden: true },
  { id: 'copyright', label: 'Copyright', hidden: true },
  { id: 'cookies', label: 'Cookies', hidden: true },
  { id: 'refunds', label: 'Refunds', hidden: true },
  { id: 'security', label: 'Security', hidden: true },
];

const PUBLIC_SEO = {
  home: {
    title: 'Driftpost | Social Media Automation & Multi-Platform Scheduler',
    description: 'Automate and schedule social media posts, Reels, Shorts, and carousels across Instagram, Facebook, YouTube and X. Manage multiple brands and accounts in one workspace.',
    keywords: 'social media automation, Driftpost, social media scheduler, multi-platform publishing, Instagram Reels automation, YouTube Shorts scheduler, Facebook Page auto poster, X scheduler, multi-brand social media tool, AI caption generator',
  },
  about: {
    title: 'About Driftpost | Multi-Brand Social Media Management for Agencies',
    description: 'See how Driftpost helps agencies, studios and creators organize client brands, social accounts, AI captions, approvals and publishing in one workspace.',
    keywords: 'agency social media management, multi-brand social media workspace, Famebros Studio, Driftpost about, client brand social scheduler',
  },
  how: {
    title: 'How to Schedule and Publish Across 4 Platforms | Driftpost',
    description: 'Learn how to connect Instagram, Facebook, YouTube and X accounts, organize brands, generate tailored AI captions and schedule posts with Driftpost.',
    keywords: 'how to schedule social media posts, cross-platform social media workflow, connect Instagram Facebook YouTube X, bulk social media posting',
  },
  docs: {
    title: 'Driftpost Docs | Step-by-Step Product Guide',
    description: 'A practical guide to connecting accounts, organizing brand groups, publishing and scheduling posts, approvals, Team Video uploads, automations, analytics, and troubleshooting.',
    keywords: 'Driftpost docs, Driftpost guide, social media publishing tutorial, Team Video upload guide, brand groups, post scheduling',
  },
  platforms: {
    title: 'Instagram, Facebook, YouTube & X Publishing Features | Driftpost',
    description: 'Explore Driftpost publishing tools for Instagram Reels & carousels, Facebook Pages, YouTube videos & Shorts, and X posts with polls and media.',
    keywords: 'Instagram Reels API publisher, YouTube Shorts uploader, Facebook Page scheduler, X Twitter post scheduler, comment to DM automation',
  },
  faq: {
    title: 'Social Media Scheduler & Agency Automation FAQs | Driftpost',
    description: 'Answers about multi-platform publishing, scheduling, account connections, OAuth security, AI captions, and using Driftpost for multiple brands.',
    keywords: 'Driftpost FAQ, social media scheduler questions, multi-brand Instagram scheduler FAQ, YouTube Facebook X automation help',
  },
  contact: {
    title: 'Contact Driftpost Support | Famebros Studio',
    description: 'Contact the Driftpost team for account connection help, brand onboarding, publishing support and agency partnership inquiries.',
    keywords: 'contact Driftpost, Famebros Studio support, social media scheduler support',
  },
  security: {
    title: 'Security & Trust Center | Encrypted OAuth Tokens | Driftpost',
    description: 'Learn how Driftpost protects social OAuth tokens with AES-256-GCM encryption, row-level database security, and strict access controls.',
    keywords: 'Driftpost security, encrypted OAuth tokens, secure social media scheduler, Supabase RLS security',
  },
  privacy: {
    title: 'Privacy Policy | Driftpost Social Media Scheduler',
    description: 'Read how Driftpost handles account data, OAuth tokens, social publishing permissions, and user privacy.',
    keywords: 'Driftpost privacy policy, social media tool data privacy',
  },
  terms: {
    title: 'Terms of Service | Driftpost',
    description: 'Terms of Service governing access and use of the Driftpost multi-platform social media scheduling workspace.',
    keywords: 'Driftpost terms of service, social media scheduler terms',
  },
  cookies: {
    title: 'Cookie Policy | Driftpost',
    description: 'Details on essential authentication tokens, theme preferences, and session storage used by Driftpost.',
    keywords: 'Driftpost cookie policy',
  },
  'acceptable-use': {
    title: 'Acceptable Use Policy | Driftpost',
    description: 'Guidelines for responsible, compliant social media scheduling and publishing on Driftpost.',
    keywords: 'Driftpost acceptable use policy',
  },
  'ai-disclaimer': {
    title: 'AI Content & Caption Generation Disclaimer | Driftpost',
    description: 'How Driftpost AI caption generation works with brand memory and human review before publishing.',
    keywords: 'Driftpost AI disclaimer, AI social media caption generator policy',
  },
  'platforms-disclaimer': {
    title: 'Platform Integrations Disclaimer | YouTube, Meta & X | Driftpost',
    description: 'Information about official API integrations with YouTube, Instagram, Facebook and X on Driftpost.',
    keywords: 'Driftpost platform disclaimer, YouTube Meta X API integration',
  },
  copyright: {
    title: 'Copyright & IP Policy | Driftpost',
    description: 'Copyright, DMCA, and intellectual property guidelines for Driftpost users.',
    keywords: 'Driftpost copyright policy',
  },
  refunds: {
    title: 'Billing & Refund Policy | Driftpost',
    description: 'Billing, beta access, cancellation, and refund terms for Driftpost.',
    keywords: 'Driftpost refund policy',
  },
  'data-deletion': {
    title: 'Account & Data Deletion Instructions | Driftpost',
    description: 'How to disconnect social accounts or permanently delete your Driftpost account and stored data.',
    keywords: 'Driftpost data deletion, delete social media scheduler data',
  },
};

const pageFromUrl = () => {
  // Real multi-page URLs (/privacy) first, legacy hash (#/privacy) second.
  const path = String(window.location.pathname || '/').replace(/^\/+|\/+$/g, '').split('/')[0];
  if (path && PUB_PAGES.some((p) => p.id === path)) return path;
  const h = String(window.location.hash || '').replace(/^#\/?/, '').split('?')[0];
  return PUB_PAGES.some((p) => p.id === h) ? h : 'home';
};

const hashPage = pageFromUrl;

const PUB_CONTENT = {
  about: {
    kicker: 'What is Drift Post',
    title: 'One screen for every audience you own.',
    intro: 'Driftpost is a social publishing workspace built and operated by Famebros Studio for agencies, studios and creators. Pick a brand, tailor content for YouTube, Instagram, Facebook and X, then publish or plan it from one place.',
    sections: [
      { h: 'Brand-first, not platform-first', p: 'Agencies think in clients: Velvet Salon, SK Furniture, Sarang Hospital. Driftpost groups every connected account under its brand and auto-matches the same brand across YouTube, Instagram, Facebook and X.' },
      { h: 'Tools for the platforms you use', p: 'Set YouTube titles and thumbnails, Instagram captions and alt text, Facebook links and buttons, and X polls and reply controls. Each platform keeps its own content and media settings.' },
      { h: 'Plan, approve and publish', p: 'Schedule once or import caption batches from CSV, set a finite repeat, or share a review link that holds a post until it is approved. Calendar and History show what is coming up.' },
      { h: 'See connected account metrics', p: 'View available follower, subscriber, post and lifetime view totals from connected accounts. Which numbers appear depends on each platform and the permissions it grants.' },
      { h: 'Automate Instagram replies', p: 'Set comment keyword replies, private comment messages and replies to inbound DM keywords. Live automation requires Meta webhook setup and approved permissions.' },
    ],
  },
  how: {
    kicker: 'How to use',
    title: 'Live in five minutes.',
    intro: 'Follow these once. After that, posting for any brand takes under a minute.',
    sections: [
      { h: '1 · Sign in', p: 'Open the site, press Get started, continue with Google or email. You land on the home page first every visit — press Enter console.' },
      { h: '2 · Connect accounts', p: 'Go to Accounts and connect YouTube (Google login), Facebook and a linked Instagram professional account through Meta, then connect X. Each owner connects the accounts they manage.' },
      { h: '3 · Pick your brand', p: 'Back on Platforms, choose the brand from the menu. Its accounts load into the four cards automatically. Star active clients with the ▾ menu; hide the rest.' },
      { h: '4 · Drop media, write once', p: 'Add one photo or video and one caption. Shared content fills every card; open a card to fine-tune that platform only.' },
      { h: '5 · Publish and plan', p: 'Publish a platform at a time, schedule it, import a CSV caption batch, or request approval with a private review link. Manage scheduled posts from Calendar and History.' },
    ],
  },
  docs: {
    kicker: 'Product guide',
    title: 'Your complete Driftpost field guide.',
    intro: 'A practical, step-by-step guide to setting up your workspace, creating and scheduling content, reviewing posts, and using the studio tools. Follow the section that matches what you want to do.',
    sections: [],
  },
  platforms: {
    kicker: 'Platforms',
    title: 'Four platforms. Zero tabs.',
    intro: 'Each card has platform-specific options, and publishing depends on the account, media type and permissions available.',
    sections: [
      { h: 'YouTube', p: 'Video + title, description, tags, visibility, thumbnail, category, made-for-kids, license, embedding, stats visibility, subscriber notifications. Private first, public when ready.' },
      { h: 'Instagram', p: 'Photo or reel + caption, alt text, topics, paid-partner mentions, up-to-3 collaborators and location. Auto DM supports comment replies and incoming DM rules when Meta permissions and webhooks are configured.' },
      { h: 'Facebook', p: 'Message, link with custom preview title/caption/image, call-to-action buttons, 13/18/21/25+ age limits, unpublished dark posts and mirror to Instagram. Schedule posts and request approval before publishing.' },
      { h: 'X', p: '280 characters with live counter, photos/GIF/video, 2—4 choice polls with durations, who-can-reply controls.' },
    ],
  },
  faq: {
    kicker: 'FAQ',
    title: 'Asked often.',
    intro: '',
    sections: [
      { h: 'Why is a page missing after connecting?', p: 'Meta only returns pages the logged-in person can manage and the accounts selected during connection. Reconnect with the right portfolio and grant access to the Pages and Instagram accounts you need.', group: 'Accounts' },
      { h: 'Can clients share one login?', p: 'Yes — connect every portfolio under one login and switch brands from the menu. Or give each client their own login for strict isolation. Both work.', group: 'Accounts' },
      { h: 'Where are my tokens?', p: 'Encrypted in your Supabase project. The app servers never log them, and disconnecting deletes them.', group: 'Accounts' },
      { h: 'Can I schedule posts in batches or repeat them?', p: 'Yes. Schedule from the composer, set a weekly, two-week or 30-day repeat, or import up to 10 caption rows from a CSV. Review scheduled posts in Calendar or History.', group: 'Publishing' },
      { h: 'Does Instagram Auto DM work after I save a rule?', p: 'The rule editor supports comment keyword replies and replies to incoming DMs. Live replies also require a configured Meta webhook, approved Meta permissions and a connected Instagram professional account.', group: 'Publishing' },
      { h: 'Can someone approve a post before it publishes?', p: 'Yes. Request approval while scheduling to create a private review link. The post waits in the schedule until the reviewer approves it.', group: 'Publishing' },
      { h: 'Is it free?', p: 'Yes while in beta. YouTube, Meta and Supabase free tiers cover normal agency volume. X may need a paid tier if you post at high volume — that is X billing you, not us.', group: 'Plans & privacy' },
    ],
  },
  contact: {
    kicker: 'Contact',
    title: 'Talk to a human.',
    intro: 'Bug reports, brand onboarding help, feature asks — everything lands in one place.',
    sections: [
      { h: 'GitHub', p: 'Open an issue at github.com/FamebrosStudio/Driftpost — fastest for bugs, paste the exact error text.' },
      { h: 'Email', p: 'Write to famebros.studio@gmail.com with your brand name and a screenshot.' },
      { h: 'What to include', p: 'Platform (YouTube/Instagram/Facebook/X), brand name, what you clicked, and what the card said. That is everything needed to fix it.' },
    ],
  },
  privacy: {
    kicker: 'Privacy Policy',
    title: 'Your data stays yours.',
    intro: 'Last updated September 2026. Driftpost publishes to your accounts — it does not sell, rent, or share your data with anyone.',
    sections: [
      { h: 'What we store', p: 'Login email (Supabase Auth); connected social accounts (names and IDs); AES-256-GCM encrypted OAuth access/refresh tokens; captions, prompts and AI briefs you submit; Osien Stack MCP connection token hashes, granted scopes and expiry (the bearer token is shown once and stored locally by Osien); uploaded media temporarily stored for publishing and scheduled posts (including Instagram copies in your Supabase storage bucket); publish history (platform, time, URL); IP, device and browser data in hosting access logs for security and diagnostics; support messages. Billing data, if paid plans ever launch, is handled by our payment provider — we never store card numbers.' },
      { h: 'Why each item exists', p: 'Email identifies your account. Account IDs route your posts. Tokens let the official platform APIs publish as you. Prompts and media are the content you asked us to publish. Logs keep the service secure and diagnose failures.' },
      { h: 'Two separate purposes', p: 'PURPOSE A — SERVICE (required, not optional): we process your prompts, attached media and connected-account details in order to generate and publish your posts. This is the product, and we do not retain your prompts under this purpose. PURPOSE B — PERSONALISATION (optional, off by default): only if you actively tick the box do we store your prompts and generated captions, so that future posts for the same brand match your own voice. If you decline, every feature keeps working and nothing is stored.' },
      { h: 'What "personalisation" does and does not do', p: 'It is retrieval, not training. We do not fine-tune, retrain or modify any model, and we do not send your data to anyone to train one. When you have opted in, a small number of captions you previously approved are shown back to the AI as style examples for your account only, so the writing matches your voice. They are never used for another user.' },
      { h: 'What we remove before storing', p: 'Before anything is saved under Purpose B we strip email addresses, phone numbers, long digit sequences, and anything resembling a password, token or API key. A confirmed business phone number or address that belongs to a brand record is deliberately kept, because it is part of the published post rather than your personal data.' },
      { h: 'Proving your consent', p: 'Every decision you make is recorded in an append-only log with the exact version of this notice you were shown, so we can demonstrate what you agreed to and when. Revoking consent adds a new record; it does not erase the history of the earlier decision.' },
      { h: 'Social tokens are secrets', p: 'Social tokens are encrypted at rest, held server-side only, never placed in frontend code, logs, analytics or this repo, and never shown in any dashboard. MCP bearer tokens are stored as hashes on Driftpost and can be revoked. Disconnecting an account deletes its tokens immediately.' },
      { h: 'AI processing and third-party transfer', p: 'Caption text you submit is transmitted to our AI provider (OpenAI) and to the social platforms you connect, solely to fulfil your generation and publishing requests. Those processors act on our instructions under their own terms and privacy policies. We do not use your content to train shared AI models. Do not paste passwords, OTPs or other secrets into the AI writer.' },
      { h: 'Your content stays yours', p: 'You keep full ownership of uploads and captions. You grant Driftpost only the limited licence to store, process and transmit them to platforms you chose. We claim no ownership over client brand content.' },
      { h: 'Your rights', p: 'Access, correct, withdraw consent or erase your data at any time. Withdrawing personalisation consent stops all storage immediately and deletes what was already stored; the app continues to work unchanged. Deleting your account erases your account, connected accounts, publish history, stored captions and consent records. Full erasure is completed within 7 days. Contact, and our privacy contact: famebros.studio@gmail.com. You may also complain to your local data protection authority, including the Data Protection Board of India.' },
      { h: 'What we never do', p: 'No resale or renting of data, no advertising profiles, and no posting without your instruction. A scheduled post publishes only after you choose its account and future time. We do not sell or trade raw prompt logs to data brokers.' },
      { h: 'Platform data', p: 'Publishing uses the official YouTube, Meta, and X APIs under permissions you grant. Each platform applies its own privacy policy to content you publish there.' },
      { h: 'Google Drive data for optional team intake', p: 'If a team member connects Google Drive, Driftpost requests read-only Drive access to scan the specific intake folder configured for the team and download new video or image files placed there. We use the file names and media only to identify the intended brand, analyze the content, prepare platform-specific captions, and publish to the connected social accounts selected for that brand. Media may be sent to our AI provider for analysis and to the selected social platforms for publishing. Drive OAuth tokens are encrypted on our server. Disconnecting Drive stops future intake and removes the stored Drive tokens. Driftpost does not use Google user data to train AI models.' },
    ],
  },
  terms: {
    kicker: 'Terms of Service',
    title: 'Simple rules.',
    intro: 'Last updated September 2026. By using Driftpost you agree to the following. These terms do not override mandatory consumer-protection law.',
    sections: [
      { h: 'The service', p: 'Driftpost is provided as-is while in beta: a console that publishes content you compose to social accounts you connect. We may change or pause features at any time.' },
      { h: 'Your account', p: 'You are responsible for your login credentials and everything done through your account. Minimum age follows each connected platform\'s own rules.' },
      { h: 'Connect only what is yours', p: 'You represent that you own or are authorised to manage every account, Page, portfolio or profile you connect. Connecting someone else\'s account without permission is your violation, not ours, and will get your access suspended.' },
      { h: 'Your content, your licence to us', p: 'You keep ownership of uploads and captions. You grant Driftpost a limited licence to store, process, resize and transmit them only to deliver the service. You confirm you hold the rights to everything you upload and publish.' },
      { h: 'Review before you publish', p: 'You are responsible for reviewing every post — especially AI-generated captions — before publishing. See the AI Content Disclaimer. Posts publish immediately when you choose Publish, or at the future time you explicitly choose when scheduling.' },
      { h: 'Platforms are third parties', p: 'YouTube, Meta and X control their APIs, approvals, reach and suspensions. We cannot guarantee a post is accepted, timing is exact, or an account stays in good standing. See the Platform Disclaimer.' },
      { h: 'Acceptable use', p: 'No spam, phishing, scams, impersonation, harassment, IP infringement, bulk abuse, policy circumvention or unlawful content. Breaches mean suspension or termination. See the Acceptable Use Policy.' },
      { h: 'Liability limit', p: 'To the maximum extent permitted by law, Driftpost is not liable for indirect losses — including platform downtime, suspensions, rejected posts, lost reach, revenue or followers. Direct liability, where it applies, is capped at what you paid us in the prior 3 months (currently nothing while free).' },
      { h: 'Contact', p: 'famebros.studio@gmail.com.' },
    ],
  },
  'data-deletion': {
    kicker: 'Data Deletion',
    title: 'Delete your data, anytime.',
    intro: 'You control your data. Removing a connection deletes its tokens immediately — no waiting, no email needed. Full erasure completes within 7 days of request.',
    sections: [
      { h: 'Delete one account', p: 'Console ’ Accounts ’ Disconnect next to the account. Its encrypted tokens are deleted from our database at once. This also revokes posting access.' },
      { h: 'Delete everything', p: 'Press Delete account in the account menu (removes connections, history and login), or disconnect all accounts and email famebros.studio@gmail.com from your login email with subject "Delete my data". We confirm by reply within 7 days.' },
      { h: 'Removed our Facebook integration?', p: 'If you removed Drift Post from Facebook settings, Meta sends us a revocation notice. That notice does not identify your local account, so finish with Disconnect on the Accounts page or email us — then erasure is complete.' },
      { h: 'What we keep', p: 'Nothing after deletion except records the law requires (e.g. billing invoices, if paid service launches). We hold no backups of tokens and never sold or shared your data.' },
    ],
  },
  'acceptable-use': {
    kicker: 'Acceptable Use Policy',
    title: 'Keep it clean.',
    intro: 'Driftpost is a publishing tool, not a spam cannon. Breaking these rules means suspension or termination, with no refund of any paid plan.',
    sections: [
      { h: 'Never publish', p: 'Spam, phishing, scams, fraud, impersonation, harassment, hate, malware, illegal material, or anything infringing copyright or trademarks.' },
      { h: 'Never abuse accounts', p: 'Connecting accounts you do not own or manage, fake engagement manipulation, bulk abusive posting, scraping where prohibited, or bypassing platform restrictions.' },
      { h: 'Never abuse Driftpost', p: 'Attacking, probing or overloading the service, sharing logins to evade plan limits, reselling access without permission, or using the AI writer to generate disallowed content.' },
      { h: 'Platform rules apply', p: 'Every post must also satisfy YouTube, Meta and X policies. Their rejection or suspension of your account is governed by them, not us.' },
      { h: 'Report abuse', p: 'Forward evidence to famebros.studio@gmail.com with subject "Abuse report".' },
    ],
  },
  'ai-disclaimer': {
    kicker: 'AI Content Disclaimer',
    title: 'The AI drafts. You decide.',
    intro: 'Driftpost\'s caption writer assists you. It does not replace your judgment, and you own every word you publish.',
    sections: [
      { h: 'Review everything', p: 'AI output may contain errors, awkward phrasing, wrong facts or unsuitable material. You must review, edit and approve every caption before publishing.' },
      { h: 'No guarantees', p: 'We do not guarantee copyright or trademark clearance, legal or advertising compliance, factual accuracy, platform-policy compliance, or any reach, engagement or sales.' },
      { h: 'Your responsibility', p: 'If a caption triggers a complaint, takedown or legal notice, it is your published content and your responsibility. When in doubt, rewrite it yourself or do not post.' },
      { h: 'How it works', p: 'Your brief is matched against your saved brand profile locally, then processed by our AI provider (OpenAI) to draft the caption. Your content is not used to train shared AI models.' },
    ],
  },
  'platforms-disclaimer': {
    kicker: 'Third-Party Platform Disclaimer',
    title: 'Their playground, their rules.',
    intro: 'Driftpost publishes through official APIs owned by third parties. We build the best console we can; they control the rest.',
    sections: [
      { h: 'No guarantees', p: 'We cannot guarantee Instagram, Facebook, YouTube or X will accept any post, publish at an exact second, preserve any API, or keep any account in good standing.' },
      { h: 'Permissions are minimal', p: 'We request only the scopes each feature needs (read connected account, publish content, basic profile). If a feature needs more, we ask at that time — never in advance.' },
      { h: 'Your platform standing', p: 'Suspensions, rejections, rate limits and policy strikes are decided by the platforms under your agreement with them. Keep backups of important content.' },
      { h: 'Changes happen', p: 'Platforms change APIs, permissions and review requirements without notice. Features may pause while we adapt; we will say so openly.' },
    ],
  },
  copyright: {
    kicker: 'Copyright & IP Policy',
    title: 'Respect creators.',
    intro: 'You confirm you hold the rights to everything you upload and publish through Driftpost. Brand content you upload stays yours.',
    sections: [
      { h: 'Your promise', p: 'Only upload photos, logos, music and text you own or are licensed to use. AI captions are drafts — verify they do not copy protected expression before publishing.' },
      { h: 'Complaints', p: 'Rights holders: email famebros.studio@gmail.com with subject "Copyright complaint", including the infringing URL, your work, and your contact. We act on valid notices expeditiously, including removal and, for repeat offenders, account termination.' },
      { h: 'Counter-notices', p: 'If your content was removed and you believe it was a mistake, reply with your basis and consent to be contacted. Misuse of this process has consequences.' },
    ],
  },
  cookies: {
    kicker: 'Cookie Policy',
    title: 'Almost none.',
    intro: 'Driftpost uses the minimum storage needed to run. No advertising trackers.',
    sections: [
      { h: 'What we set', p: 'Supabase authentication tokens (keeps you signed in), theme preference, tour/hide-brand preferences. That is the full list while no analytics product is installed.' },
      { h: 'What we do not set', p: 'No ad cookies, no cross-site trackers, no data-broker pixels.' },
      { h: 'If that changes', p: 'Should analytics or advertising cookies ever be added, this page will list them first with an opt-out.' },
    ],
  },
  refunds: {
    kicker: 'Refund & Cancellation Policy',
    title: 'Free while in beta.',
    intro: 'Driftpost currently charges nothing, so there is nothing to refund. These terms apply the moment paid plans launch.',
    sections: [
      { h: 'Today', p: 'All features are free. No card is collected, no trial converts into anything.' },
      { h: 'When paid plans launch', p: 'Prices show exclusive/inclusive of GST, billing frequency, renewal, trial length and cancellation path before you pay. Cancel anytime; access runs to the end of the paid period.' },
      { h: 'Refunds', p: 'Monthly plans: refund within 7 days of first charge if unused. Annual plans: pro-rated refund within 30 days. After that, no refunds except where mandatory law requires.' },
      { h: 'How to cancel', p: 'Billing settings ’ Cancel, or email famebros.studio@gmail.com from your login email. Confirmation within 2 business days.' },
    ],
  },
  security: {
    kicker: 'Security & Trust Center',
    title: 'How we protect you.',
    intro: 'Plain claims only — everything below describes controls that actually exist in Driftpost today.',
    sections: [
      { h: 'Your passwords stay yours', p: 'Connections happen through official OAuth only. Driftpost will never ask for your social-media password, OTP, UPI PIN or card PIN. Anyone asking is a scammer — report to famebros.studio@gmail.com.' },
      { h: 'Tokens locked down', p: 'Social OAuth tokens are AES-256-GCM encrypted, stored server-side, never in frontend code, logs, analytics or this repo, and never displayed in any dashboard. Osien Stack MCP tokens are hashed server-side, scoped and revocable; the bearer token is stored locally by Osien. In transit everything runs over HTTPS.' },
      { h: 'Isolation', p: 'Row-level security confines every query to your own user ID. Brand A can never read Brand B. Brand knowledge lives per brand and never leaks across them.' },
      { h: 'Abuse guards', p: 'Rate limits on AI generation, OAuth, publishing and account-data endpoints; signed OAuth state; upload type and size validation.' },
      { h: 'Your content', p: 'Your uploads and captions remain yours; our licence is limited to delivering the service. AI briefs are processed by OpenAI to draft captions and are not used to train shared models.' },
      { h: 'Your controls', p: 'Per-account Disconnect (tokens die instantly), full Delete account button, data deletion within 7 days, publish history recording who posted what, where and when.' },
    ],
  },
};

function FaqPage({ content }) {
  const groups = ['Accounts', 'Publishing', 'Plans & privacy'];
  const [activeGroup, setActiveGroup] = useState(groups[0]);
  const [openQuestion, setOpenQuestion] = useState(content.sections.find((item) => item.group === groups[0])?.h || null);
  const visibleQuestions = content.sections.filter((item) => item.group === activeGroup);
  return (
    <main className="public-doc-page faq-page">
      <header className="public-doc-hero faq-hero">
        <span className="public-doc-kicker">Help center / FAQ</span>
        <h1>Answers for your next post.</h1>
        <p>Quick, straight answers about accounts, publishing, pricing and privacy.</p>
      </header>
      <section className="faq-layout" aria-label="Frequently asked questions">
        <div className="faq-category-panel">
          <span className="faq-category-label">Browse by topic</span>
          <div className="faq-category-tabs" role="tablist" aria-label="FAQ topics">
            {groups.map((group, index) => (
              <button
                key={group}
                id={`faq-tab-${index}`}
                type="button"
                role="tab"
                aria-selected={activeGroup === group}
                aria-controls="faq-questions"
                className={activeGroup === group ? 'is-selected' : ''}
                onClick={() => {
                  setActiveGroup(group);
                  setOpenQuestion(content.sections.find((item) => item.group === group)?.h || null);
                }}
              >
                <span>{group}</span>
                <span className="faq-tab-count">{content.sections.filter((item) => item.group === group).length}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="faq-question-list" id="faq-questions" role="tabpanel" aria-labelledby={`faq-tab-${groups.indexOf(activeGroup)}`}>
          <div className="faq-question-heading">
            <span>{activeGroup}</span>
            <span>{String(visibleQuestions.length).padStart(2, '0')} questions</span>
          </div>
          {visibleQuestions.map((item, index) => {
            const isOpen = openQuestion === item.h;
            const answerId = `faq-answer-${groups.indexOf(activeGroup)}-${index}`;
            return (
              <article className={`faq-question${isOpen ? ' is-open' : ''}`} key={item.h}>
                <h2>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={answerId}
                    onClick={() => setOpenQuestion(isOpen ? null : item.h)}
                  >
                    <span>{item.h}</span>
                    <span className="faq-question-toggle" aria-hidden="true">{isOpen ? '−' : '+'}</span>
                  </button>
                </h2>
                <div className={`faq-answer${isOpen ? ' is-open' : ''}`} id={answerId} aria-hidden={!isOpen}>
                  <p>{item.p}</p>
                </div>
              </article>
            );
          })}
        </div>
        <div className="faq-contact-card">
          <GlowingEffect disabled={false} />
          <span className="faq-contact-icon" aria-hidden="true">?</span>
          <div>
            <b>Still need help?</b>
            <p>Tell us what you’re trying to do and we’ll point you in the right direction.</p>
          </div>
          <a href="mailto:famebros.studio@gmail.com">Contact support <span aria-hidden="true">↗</span></a>
        </div>
      </section>
    </main>
  );
}

const DOC_GUIDE = [
  {
    id: 'setup', title: '1. Set up your workspace', summary: 'Connect the accounts you manage, then group them by client or brand.',
    steps: [
      ['Open the console', 'Sign in to Driftpost and choose Enter console. Use the left navigation to move between the publishing desk, workspace, and studio.'],
      ['Connect social accounts', 'Open Accounts. Connect YouTube with Google, Facebook and eligible Instagram professional accounts through Meta, and X when available. Complete the official sign-in and grant the permissions needed to publish.'],
      ['Check the connection', 'Confirm the account appears in Accounts with the expected profile or Page name. If a Page is missing, reconnect with the Facebook profile that has the right Page access and select the correct assets.'],
      ['Create account groups', 'Use the group controls in the workspace to make a saved group for a brand. Name it clearly and select the connected accounts that should receive that brand’s posts. Review the group’s platforms and membership before saving.'],
      ['Keep access tidy', 'Disconnect an account from Accounts when it should no longer be available. Only connect accounts you own or are authorised to manage.'],
    ],
  },
  {
    id: 'publish', title: '2. Create and publish a post', summary: 'Compose once, customize each destination, and review everything before publishing.',
    steps: [
      ['Open Compose', 'Choose Compose in the publishing desk. Select the brand or account group you want to work with, then add a photo or video and write your caption or brief.'],
      ['Generate or write captions', 'Use the caption assistant when you want a draft. Give it useful context such as the product, audience, offer, tone, and required details. Treat generated text as a draft: verify names, claims, prices, contact information, and spelling.'],
      ['Review each platform card', 'Open each destination card and check its copy and settings. Shared text is a starting point; platform-specific edits stay with that destination. Confirm the selected account, media, title/description, visibility, and any platform controls.'],
      ['Publish now', 'When the media, destination, and copy are correct, use that destination’s publish action. Publishing is performed through the connected platform and can still be rejected by the platform. Check History for the result.'],
      ['Use platform-specific options', 'YouTube supports video details and thumbnail settings; Instagram supports eligible photo/Reel options; Facebook supports post/link controls and eligible mirroring; X supports its character-limited text, media, polls, and reply controls. Options depend on the connected account and the post type.'],
    ],
  },
  {
    id: 'schedule', title: '3. Schedule, repeat, and manage posts', summary: 'Choose a future time, then use Calendar and History to keep track.',
    steps: [
      ['Choose Schedule', 'From the composer, select a date and time in the future and confirm the destination. Check the displayed time before saving.'],
      ['Set a finite repeat when needed', 'If the scheduling controls offer repetition, choose the interval and number of remaining repeats. Review the resulting schedule; repeats are finite, not an indefinite loop.'],
      ['Request approval before scheduling', 'Choose the approval option when preparing a scheduled post. Share the private review link with the reviewer. The item waits for approval rather than publishing immediately.'],
      ['Track the post', 'Open Calendar to see upcoming scheduled work. Open History to check completed, failed, or in-progress publishing and to inspect the available post details.'],
      ['Handle failures carefully', 'Read the destination error before retrying. A platform may have accepted a post even if a response was interrupted; follow any confirmation prompt and check the platform before retrying uncertain results.'],
    ],
  },
  {
    id: 'groups', title: '4. Organize brands and destinations', summary: 'Groups make multi-account routing explicit and reduce accidental cross-posting.',
    steps: [
      ['Make a group for a real brand', 'Give the saved group an unambiguous name, then add only the accounts that represent that brand. Avoid mixing unrelated clients in one group.'],
      ['Select the group before composing', 'Use the brand/account selector to set the intended destinations. Confirm the selected accounts on the destination cards before publishing or scheduling.'],
      ['Update membership when access changes', 'If an account disconnects or a client changes ownership, revisit the group and remove stale destinations. A group can only route to accounts still connected to your user.'],
      ['Keep caption context separate from routing', 'The selected group is the destination choice. Instructions can explain the content, but should not be treated as a substitute for checking the actual destination accounts.'],
    ],
  },
  {
    id: 'team-video', title: '5. Use Team Video and folder uploads', summary: 'Prepare video or image-carousel posts for a saved brand group, with instructions and optional scheduling.',
    steps: [
      ['Open Team video', 'The Studio section contains Team video and Video review. Use Team video to submit media for the team intake workflow. This workflow may be restricted to authorized team accounts.'],
      ['Choose your media', 'Select a video, or select up to 10 supported images for a carousel. For a carousel folder, choose the folder control and select the image folder. Check that the chosen files are the intended post and that image formats are supported.'],
      ['Set the destination group', 'Choose the saved brand group in the group selector. The server checks that the group belongs to you and that its accounts remain connected. If the group is unavailable, refresh or update it before submitting.'],
      ['Write useful instructions', 'Describe the post objective, audience, offer, tone, and any must-keep wording. You may name exactly one saved group in the instructions as a convenience, but choose the selector whenever possible. If multiple saved group names appear in the instructions, select the intended group explicitly.'],
      ['Preview, then submit', 'Use caption preview where available to review generated copy and destinations. Correct the instructions or target group if something is wrong, then submit the upload. Keep the page open until the submission confirms.'],
      ['Review intake status', 'Use the Team Video queue and Video review tools to inspect processing, captions, destinations, and results. Resolve any flagged brand or platform details before approving or retrying.'],
    ],
  },
  {
    id: 'approval', title: '6. Review a post before it goes live', summary: 'Use the private review flow when another person needs to check the post.',
    steps: [
      ['Prepare the post first', 'Choose the correct brand, destinations, media, and copy in the composer. Request approval as part of scheduling.'],
      ['Share the private link', 'Send the generated review link to the intended reviewer using a secure channel. Anyone with the link may be able to access the review, so do not post it publicly.'],
      ['Reviewer checks the details', 'The reviewer should inspect the media, caption, selected destination, and scheduled details, then approve or request changes using the review page controls.'],
      ['Confirm the outcome', 'Return to the workspace and check the approval/schedule status. An approval is not a guarantee the social platform will accept the eventual post.'],
    ],
  },
  {
    id: 'automation', title: '7. Configure automations', summary: 'Automation is platform-permission dependent; saving a rule alone may not enable live responses.',
    steps: [
      ['Open Automations', 'Choose Automations and select the relevant channel or tool, such as Instagram, Facebook, Google Business, or Meta Ads.'],
      ['Configure a rule', 'For supported message automations, set the trigger or keyword and the reply/action. Keep the response accurate, useful, and compliant with platform rules.'],
      ['Connect and authorize the platform', 'Instagram and Facebook response automation requires the right connected professional account, Meta permissions, and webhook configuration. If a prerequisite is missing, resolve it before expecting a live response.'],
      ['Test and monitor', 'Save the rule, then verify its enabled state and review the automation activity/results. Do not assume that a saved draft rule has already replied to a real user.'],
      ['Meta Ads safety', 'Use the Meta Ads area to inspect and prepare supported ad work. Review the selected account, campaign details, creative, budget, and confirmation steps carefully; live changes require explicit review/approval where prompted.'],
    ],
  },
  {
    id: 'analytics', title: '8. Check analytics and account health', summary: 'Use Overview and Analytics for available connected-account information.',
    steps: [
      ['Open Overview or Analytics', 'Choose the dashboard or Analytics section from the navigation. Select the account or brand context when prompted.'],
      ['Read the available metrics', 'Follower, subscriber, post, and lifetime-view totals depend on the platform, account, API permissions, and data returned. A missing number is not necessarily zero.'],
      ['Resolve connection warnings', 'If data cannot load, open Accounts and check the connection. Reconnect with the correct owner and permissions when asked, then return and refresh.'],
      ['Use History for post outcomes', 'Analytics summarize available account data; History is the place to check individual publishing attempts, their status, and any reported errors.'],
    ],
  },
  {
    id: 'help', title: '9. Troubleshoot and get help', summary: 'A few checks resolve most setup and publishing issues.',
    steps: [
      ['Confirm the destination', 'Before retrying, verify the brand group, connected account, and platform shown on the post. A wrong destination is best corrected before submission.'],
      ['Check media requirements', 'Confirm the file type, size, and post type are accepted by the selected platform. Carousel images must be supported formats and within the image limit.'],
      ['Reconnect when access is revoked', 'If a platform reports missing permissions or an unavailable account, reconnect through Accounts using an owner with the required access.'],
      ['Contact support with context', 'Email famebros.studio@gmail.com with the platform, brand/group, what you clicked, the exact error, and a screenshot. Never send passwords, OTPs, or access tokens.'],
    ],
  },
];

function DocsPage() {
  return (
    <main className="public-doc-page docs-page">
      <header className="public-doc-hero">
        <span className="public-doc-kicker">Driftpost / Product guide</span>
        <h1>Your complete Driftpost field guide.</h1>
        <p>Clear instructions for every major workflow—from connecting accounts to publishing, approvals, automations, and Team Video uploads.</p>
        <a className="docs-start-link" href="/console">Open the workspace <span aria-hidden="true">→</span></a>
      </header>
      <div className="docs-layout">
        <nav className="docs-index" aria-label="Guide contents">
          <b>In this guide</b>
          {DOC_GUIDE.map((section) => <a key={section.id} href={`#${section.id}`}>{section.title}</a>)}
        </nav>
        <div className="docs-chapters">
          {DOC_GUIDE.map((section) => (
            <section className="docs-chapter" id={section.id} key={section.id}>
              <div className="docs-chapter-heading">
                <h2>{section.title}</h2>
                <p>{section.summary}</p>
              </div>
              <ol className="docs-step-list">
                {section.steps.map(([title, body], index) => (
                  <li key={title}>
                    <span className="docs-step-count" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                    <div><h3>{title}</h3><p>{body}</p></div>
                  </li>
                ))}
              </ol>
            </section>
          ))}
          <aside className="docs-help">
            <b>Still stuck?</b>
            <p>Send support the platform, brand, action, exact error, and a screenshot. Never include passwords or verification codes.</p>
            <a href="mailto:famebros.studio@gmail.com">Email Driftpost support →</a>
          </aside>
        </div>
      </div>
    </main>
  );
}

function DocPage({ page }) {
  const c = PUB_CONTENT[page];
  if (!c) return (
    <main className="public-doc-page" role="status">
      <header className="public-doc-hero">
        <span className="public-doc-kicker">Driftpost / page not found</span>
        <h1>This page isn’t available.</h1>
        <p>The page may have moved. Return home and choose another section.</p>
      </header>
      <a className="public-doc-home-link" href="/">Back to Driftpost <span aria-hidden="true">↗</span></a>
    </main>
  );
  if (page === 'faq') return <FaqPage content={c} />;
  if (page === 'docs') return <DocsPage />;
  return (
    <main className="public-doc-page">
      <header className="public-doc-hero">
        <span className="public-doc-kicker">Driftpost / {c.kicker}</span>
        <h1><SpotLine text={c.title} /></h1>
        {c.intro && <p>{c.intro}</p>}
      </header>
      <div className="public-doc-content">
        <article className="public-doc-sections">
          {c.sections.map((section, index) => (
            <section className="public-doc-section" key={section.h}>
              <span className="public-doc-section-number">{String(index + 1).padStart(2, '0')}</span>
              <div>
                <h2>{section.h}</h2>
                <p>{section.p}</p>
              </div>
            </section>
          ))}
        </article>
        <aside className="public-doc-side-note">
          <GlowingEffect disabled={false} />
          <span className="public-doc-side-mark" aria-hidden="true">D</span>
          <div>
            <b>Need a hand with this?</b>
            <p>Tell us what you’re trying to do and we’ll help you find the right answer.</p>
          </div>
          <a href="mailto:famebros.studio@gmail.com">Contact support <span aria-hidden="true">↗</span></a>
        </aside>
      </div>
    </main>
  );
}

function Landing({ onEnter, session, pubPage, setPubPage }) {
  const rootRef = useRef(null);
  const lenisRef = useRef(null);
  const [colorBendsActive, setColorBendsActive] = useState(false);
  const [colorBendsMounted, setColorBendsMounted] = useState(false);
  const [navCompact, setNavCompact] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);
  useEffect(() => {
    let frame = 0;
    let raf = 0;
    let idleHandle = 0;
    let hideTimer = 0;
    let mounted = false;
    let active = false;
    let compact = false;
    const root = rootRef.current;
    if (!root) return undefined;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const lenis = reducedMotion ? null : new Lenis({
      lerp: 0.18,
      smoothWheel: true,
      syncTouch: false,
      wheelMultiplier: 1,
    });
    lenisRef.current = lenis;
    const preloadColorBends = () => import('./components/ColorBends.jsx').catch(() => {});
    if ('requestIdleCallback' in window) {
      idleHandle = window.requestIdleCallback(preloadColorBends, { timeout: 1200 });
    } else {
      idleHandle = window.setTimeout(preloadColorBends, 500);
    }
    const update = (position = window.scrollY) => {
      const root = rootRef.current;
      const scrollTop = Math.max(position, root?.scrollTop || 0);
      const nextCompact = scrollTop > 84;
      if (nextCompact !== compact) {
        compact = nextCompact;
        setNavCompact(nextCompact);
      }
      const fadeProgress = Math.min(1, Math.max(0, (scrollTop - 60) / 700));
      const smoothFade = fadeProgress * fadeProgress * (3 - (2 * fadeProgress));
      root?.style.setProperty('--landing-bends-opacity', String(smoothFade * 0.28));
      if (scrollTop > 60) {
        window.clearTimeout(hideTimer);
        hideTimer = 0;
        if (!mounted) {
          mounted = true;
          setColorBendsMounted(true);
        }
        const nextActive = true;
        if (nextActive !== active) {
          active = nextActive;
          setColorBendsActive(nextActive);
        }
      } else {
        if (active && scrollTop < 24) {
          active = false;
          setColorBendsActive(false);
        }
        if (mounted && scrollTop < 24 && !hideTimer) {
          hideTimer = window.setTimeout(() => {
            hideTimer = 0;
            mounted = false;
            setColorBendsMounted(false);
          }, 760);
        }
      }
    };
    const onNativeScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    const animate = (time) => {
      lenis?.raf(time);
      raf = window.requestAnimationFrame(animate);
    };
    if (lenis) raf = window.requestAnimationFrame(animate);
    lenis?.on('scroll', ({ scroll }) => update(scroll));
    if (!lenis) {
      window.addEventListener('scroll', onNativeScroll, { passive: true });
      root.addEventListener('scroll', onNativeScroll, { passive: true });
    }
    update(lenis?.scroll ?? window.scrollY);
    return () => {
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(raf);
      if ('cancelIdleCallback' in window) window.cancelIdleCallback(idleHandle);
      else window.clearTimeout(idleHandle);
      window.clearTimeout(hideTimer);
      root.style.removeProperty('--landing-bends-opacity');
      if (!lenis) {
        window.removeEventListener('scroll', onNativeScroll);
        root.removeEventListener('scroll', onNativeScroll);
      }
      lenis?.destroy();
      lenisRef.current = null;
    };
  }, []);
  useEffect(() => {
    const seo = PUBLIC_SEO[pubPage] || PUBLIC_SEO.home;
    const canonicalUrl = pubPage === 'home'
      ? 'https://driftpostpage.vercel.app/'
      : `https://driftpostpage.vercel.app/${pubPage}`;
    document.title = seo.title;
    const setMeta = (sel, attr, val) => {
      let el = document.head.querySelector(sel);
      if (!el && sel.startsWith('meta[')) {
        el = document.createElement('meta');
        const m = sel.match(/meta\[(name|property)="([^"]+)"\]/);
        if (m) el.setAttribute(m[1], m[2]);
        document.head.appendChild(el);
      }
      if (el && val) el.setAttribute(attr, val);
    };
    setMeta('meta[name="description"]', 'content', seo.description);
    if (seo.keywords) setMeta('meta[name="keywords"]', 'content', seo.keywords);
    setMeta('meta[property="og:title"]', 'content', seo.title);
    setMeta('meta[property="og:description"]', 'content', seo.description);
    setMeta('meta[property="og:url"]', 'content', canonicalUrl);
    setMeta('meta[name="twitter:title"]', 'content', seo.title);
    setMeta('meta[name="twitter:description"]', 'content', seo.description);
    setMeta('link[rel="canonical"]', 'href', canonicalUrl);
  }, [pubPage]);
  // Animations are part of the look — but repainting invisible pixels is pure
  // waste. Pause rain + marquee the moment they leave the viewport; they
  // resume pixel-identical the instant they return.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !('IntersectionObserver' in window)) return;
    const els = root.querySelectorAll('.marquee-in');
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) en.target.classList.toggle('paused', !en.isIntersecting);
    }, { threshold: 0 });
    els.forEach((el) => io.observe(el));
    return () => { io.disconnect(); };
  }, [pubPage]);
  const cards = [
    { id: 'youtube', t: 'YouTube', d: 'Videos with titles, descriptions, tags and thumbnails.' },
    { id: 'instagram', t: 'Instagram', d: 'Photo and Reel posts with captions, alt text and reply workflows.' },
    { id: 'facebook', t: 'Facebook', d: 'Page posts, custom link previews, action buttons and cross-posting.' },
    { id: 'x', t: 'X', d: 'Posts with media, polls and reply controls.' },
  ];
  const steps = [
    { n: '01', icon: 'users', t: 'Connect your channels', d: 'Link YouTube, Instagram, Facebook and X to each brand once.' },
    { n: '02', icon: 'brand', t: 'Build one post', d: 'Start with one caption and media, then tailor each version for its channel.' },
    { n: '03', icon: 'calendar', t: 'Review and publish', d: 'Publish now, schedule ahead, repeat on a cadence, or hold for approval.' },
  ];
  const scrollToSection = (id) => {
    const target = document.getElementById(id);
    if (!target) return;
    if (lenisRef.current) lenisRef.current.scrollTo(target, { offset: -100, duration: 1.5 });
    else target.scrollIntoView({ behavior: 'auto', block: 'start' });
  };
  return (
    <div className="landing landing-apple" ref={rootRef}>
      <div className="landing-aurora-layer" aria-hidden="true">
        <Aurora
          colorStops={['#fafafa', '#71717a', '#18181b']}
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
          paused={colorBendsActive}
        />
      </div>
      {colorBendsMounted && (
        <div className={`landing-color-bends-layer${colorBendsActive ? ' is-active' : ''}`} aria-hidden="true">
          <Suspense fallback={null}>
            <ColorBends
              className="landing-color-bends"
              colors={['#27272a', '#71717a', '#e4e4e7']}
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
      )}

      <nav className={`land-nav land-nav-apple${navCompact ? ' is-compact' : ''}${navCollapsed ? ' is-collapsed' : ''}`}>
        <button className="land-logo" onClick={() => setPubPage('home')} title="Driftpost home">
          <img className="logo-img logo-d" src="/logo-dark-620.png" srcSet="/logo-dark-620.png 620w, /logo-dark.png 1984w" sizes="180px" width="1984" height="512" fetchpriority="high" decoding="async" alt="Driftpost" />
          <img className="logo-img logo-l" src="/logo-light.png" width="1908" height="512" decoding="async" alt="Driftpost" />
        </button>
        <div className="land-links">
          <button type="button" onClick={() => pubPage === 'home' ? scrollToSection('workflow-section') : setPubPage('how')}>How it works</button>
          <button type="button" onClick={() => pubPage === 'home' ? scrollToSection('platforms-section') : setPubPage('platforms')}>Platforms</button>
          <button type="button" onClick={() => setPubPage('faq')}>FAQ</button>
        </div>
        <button className="land-cta-btn" onClick={onEnter}>
          <span>{session ? 'Enter console' : 'Get started'}</span>
          <DriftIcon name="arrowRight" size={14} />
        </button>
        <button
          type="button"
          className="land-nav-toggle"
          aria-label={navCollapsed ? 'Expand navigation' : 'Collapse navigation'}
          aria-expanded={!navCollapsed}
          onClick={() => setNavCollapsed((collapsed) => !collapsed)}
        >
          <span className="land-nav-toggle-mark" aria-hidden="true" />
        </button>
      </nav>

      {pubPage === 'home' ? <>
      <header className="landing-in land-hero-apple">
        <div className="landing-hero-copy">
          <span className="landing-kicker">Social publishing for multi-brand teams</span>
          <h1><SpotLine text="One post." /><br /><SpotLine text="Four channels." /></h1>
          <p>Plan once, then tailor captions and media for Instagram, Facebook, YouTube and X from one workspace.</p>
          <div className="landing-cta">
            <button className="land-cta-btn land-cta-hero" onClick={onEnter}>
              <span>{session ? 'Enter console' : 'Start free'}</span>
              <DriftIcon name="arrowRight" size={16} />
            </button>
            <button className="land-cta-ghost" onClick={() => scrollToSection('workflow-section')}>
              <span>See how it works</span>
            </button>
          </div>
          <ul className="landing-hero-points">
            <li>One starting caption</li>
            <li>Channel-specific versions</li>
            <li>Publish or schedule</li>
          </ul>
        </div>

        <div className="landing-product-preview" aria-label="A preview of the Driftpost publishing workflow">
          <GlowingEffect disabled={false} />
          <div className="landing-preview-head">
            <div><span className="landing-preview-dot" /><span>Composer preview</span></div>
            <span className="landing-preview-step">4 channels</span>
          </div>
          <div className="landing-preview-title">
            <h2>Start with one post</h2>
            <p>Choose destinations, then tailor each version</p>
          </div>
        <div className="landing-preview-channels">
          {cards.map((card) => (
            <div className="landing-preview-channel" key={card.id}>
              <BrandIcon id={card.id} size={19} />
              <span>{card.t}</span>
              <span className="landing-preview-ready">
                <span className="landing-preview-check" aria-hidden="true">✓</span>
                <span>Ready</span>
              </span>
            </div>
          ))}
          </div>
          <div className="landing-preview-caption">
            <span>One draft</span>
            <span>Adjust text and media per channel</span>
          </div>
          <div className="landing-preview-footer">
            <span>Review</span>
            <span>Publish now</span>
            <span>Schedule</span>
          </div>
        </div>
      </header>

      <section className="land-bento-wrap landing-platforms" id="platforms-section">
        <div className="land-section-head">
          <span className="land-eyebrow">Four destinations</span>
          <h2>One workflow across your channels</h2>
        </div>
        <div className="land-bento-grid">
          {cards.map((c) => (
            <article key={c.id} className="land-bento-card land-channel-card">
              <GlowingEffect disabled={false} />
              <span className="land-bento-ic"><BrandIcon id={c.id} size={22} /></span>
              <b>{c.t}</b>
              <p>{c.d}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="land-steps-wrap" id="workflow-section">
        <div className="land-section-head">
          <span className="land-eyebrow">Three steps</span>
          <h2>From a draft to a scheduled post</h2>
        </div>
        <div className="land-steps-grid">
          {steps.map((s) => (
            <div key={s.n} className="land-step-card">
              <GlowingEffect disabled={false} />
              <div className="land-step-top">
                <span className="land-step-num">{s.n}</span>
                <span className="land-step-ic"><DriftIcon name={s.icon} size={16} /></span>
              </div>
              <h3>{s.t}</h3>
              <p>{s.d}</p>
            </div>
          ))}
        </div>
      </section>

      </> : <DocPage page={pubPage} />}

      <footer className="land-foot land-foot-apple">
        <div className="land-foot-card">
          <GlowingEffect disabled={false} />
          <h2>Plan and publish from one workspace.</h2>
          <p>Start organizing your brands, schedules, and approvals in seconds.</p>
          <button className="land-cta-btn land-cta-hero" onClick={onEnter}>
            <span>{session ? 'Enter console' : 'Start free'}</span>
            <DriftIcon name="arrowRight" size={16} />
          </button>
        </div>
        <div className="land-fine">
          <a
            className="land-osien-pill"
            href="https://osien.is-a.dev"
            target="_blank"
            rel="noreferrer"
          >
            <DriftIcon name="bolt" size={13} />
            <span>Picked from the trench of OSIEN</span>
          </a>
          <span>Free while in beta · Your logins never leave the platforms · © {new Date().getFullYear()} Driftpost · Made by Famebros Studio</span>
          <nav className="land-page-links" aria-label="Explore Driftpost">
            <button className="link" onClick={() => setPubPage('how')}>How it works</button>
            <button className="link" onClick={() => setPubPage('platforms')}>Platforms</button>
            <button className="link" onClick={() => setPubPage('faq')}>FAQ</button>
            <button className="link" onClick={() => setPubPage('about')}>About</button>
            <button className="link" onClick={() => setPubPage('contact')}>Contact</button>
          </nav>
          <details className="land-legal">
            <summary>Policies &amp; trust</summary>
            <div className="land-legal-links">
              <button className="link" onClick={() => setPubPage('terms')}>Terms</button>
              <button className="link" onClick={() => setPubPage('privacy')}>Privacy</button>
              <button className="link" onClick={() => setPubPage('cookies')}>Cookies</button>
              <button className="link" onClick={() => setPubPage('acceptable-use')}>Acceptable use</button>
              <button className="link" onClick={() => setPubPage('ai-disclaimer')}>AI disclaimer</button>
              <button className="link" onClick={() => setPubPage('platforms-disclaimer')}>Platform disclaimer</button>
              <button className="link" onClick={() => setPubPage('copyright')}>Copyright</button>
              <button className="link" onClick={() => setPubPage('refunds')}>Refunds</button>
              <button className="link" onClick={() => setPubPage('data-deletion')}>Data deletion</button>
              <button className="link" onClick={() => setPubPage('security')}>Security</button>
            </div>
          </details>
        </div>
      </footer>
    </div>
  );
}

function Auth({ mode, setMode, onBack, markFresh, returnTo }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [agreed, setAgreed] = useState(false);
  const TOS_VERSION = '2026-09-1';

  const submit = async (e) => {
    e.preventDefault();
    if (mode === 'signup' && !agreed) { setError('Please accept the Terms of Service and Privacy Policy first.'); return; }
    setBusy(true); setError(''); setInfo('');
    try {
      const client = await getSupabase();
      if (!client) { setError(friendlyAuthError('Supabase is not configured', mode === 'login' ? 'sign in' : 'create your account')); return; }
      const res = mode === 'login'
        ? await client.auth.signInWithPassword({ email, password })
        : await client.auth.signUp({ email, password, options: { emailRedirectTo: returnTo || window.location.origin, data: { display_name: createDefaultDisplayName('', email), avatar_type: 'dicebear', avatar_style: 'micah', avatar_url: diceBearAvatarUrl(email, 'micah'), tos_accepted_at: new Date().toISOString(), tos_version: TOS_VERSION, privacy_version: TOS_VERSION } } });
      if (res?.error) setError(friendlyAuthError(res.error, mode === 'login' ? 'sign in' : 'create your account'));
      else if (mode === 'signup' && !res?.data?.session) setInfo('Check your inbox to confirm your email, then sign in.');
      else { pokeSession(); markFresh?.(); }
    } catch (cause) {
      setError(friendlyAuthError(cause, mode === 'login' ? 'sign in' : 'create your account'));
    } finally { setBusy(false); }
  };

  const google = async () => {
    setBusy(true); setError(''); setInfo('');
    if (mode === 'signup' && !agreed) { setError('Please accept the Terms of Service and Privacy Policy first.'); setBusy(false); return; }
    try {
      const client = await getSupabase();
      if (!client) { setError(friendlyAuthError('Supabase is not configured', mode === 'login' ? 'sign in' : 'create your account')); return; }
      markFresh?.();
      const { error } = await client.auth.signInWithOAuth({
        provider: 'google', options: { redirectTo: returnTo || window.location.origin, queryParams: { prompt: 'select_account' } }
      });
      if (error) setError(friendlyAuthError(error, mode === 'login' ? 'sign in' : 'create your account'));
    } catch (cause) {
      setError(friendlyAuthError(cause, mode === 'login' ? 'sign in' : 'create your account'));
    } finally { setBusy(false); }
  };

  return (
    <div className="auth-wrap auth-wrap-apple">
      <div className="auth-ambient-glow" aria-hidden="true" />
      <div className="auth-card auth-card-apple">
        <div className="auth-card-top">
          <button type="button" className="auth-back-btn" onClick={onBack}>
            <DriftIcon name="arrowLeft" size={14} />
            <span>Home</span>
          </button>
          <div className="brand">
            <img className="logo-img logo-d" src="/logo-dark-620.png" width="1984" height="512" decoding="async" alt="Driftpost" />
            <img className="logo-img logo-l" src="/logo-light.png" width="1908" height="512" decoding="async" alt="Driftpost" />
          </div>
          <span style={{ width: 54 }} aria-hidden="true" />
        </div>

        <div className="auth-mode-tabs" role="tablist" aria-label="Authentication mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={mode === 'login' ? 'auth-mode-tab active' : 'auth-mode-tab'}
            onClick={() => { setMode('login'); setError(''); setInfo(''); }}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            className={mode === 'signup' ? 'auth-mode-tab active' : 'auth-mode-tab'}
            onClick={() => { setMode('signup'); setError(''); setInfo(''); }}
          >
            Create account
          </button>
        </div>

        <div className="auth-head">
          <h1>{mode === 'login' ? 'Welcome back.' : 'Start posting.'}</h1>
          <p>One calm workspace for YouTube, Instagram, Facebook and X.</p>
        </div>

        <button className="auth-google-btn" type="button" disabled={busy} onClick={google}>
          <svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#fafafa" d="M43.61 20.08H42V20H24v8h11.3c-1.65 4.66-6.08 8-11.3 8-6.63 0-12-5.37-12-12s5.37-12 12-12c3.06 0 5.84 1.15 7.96 3.04l5.66-5.66C34.05 6.05 29.27 4 24 4 12.95 4 4 12.95 4 24s8.95 20 20 20 20-8.95 20-20c0-1.34-.14-2.65-.39-3.92Z"/><path fill="#d4d4d8" d="M6.31 14.69l6.57 4.82C14.66 15.11 18.96 12 24 12c3.06 0 5.84 1.15 7.96 3.04l5.66-5.66C34.05 6.05 29.27 4 24 4 16.32 4 9.66 8.34 6.31 14.69Z"/><path fill="#a1a1aa" d="M24 44c5.17 0 9.86-1.98 13.41-5.2l-6.19-5.24A11.94 11.94 0 0 1 24 36c-5.2 0-9.62-3.32-11.28-7.95l-6.52 5.02C9.5 39.56 16.23 44 24 44Z"/><path fill="#fafafa" d="M43.61 20.08H42V20H24v8h11.3a12.02 12.02 0 0 1-4.09 5.56l6.19 5.24C36.97 39.2 44 34 44 24c0-1.34-.14-2.65-.39-3.92Z"/></svg>
          <span>{mode === 'login' ? 'Continue with Google' : 'Sign up with Google'}</span>
        </button>

        <div className="auth-divider"><span>or continue with email</span></div>

        <form className="auth-form-apple" onSubmit={submit}>
          <label className="auth-field">
            <span>Email address</span>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          </label>
          <label className="auth-field">
            <span>Password</span>
            <input type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 6 characters" />
          </label>
          {mode === 'signup' && (
            <label className="auth-terms">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <span>I agree to the <a href="/terms" target="_blank" rel="noreferrer">Terms of Service</a> and <a href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</a></span>
            </label>
          )}
          {error && <div className="auth-alert err">{error}</div>}
          {info && <div className="auth-alert ok">{info}</div>}
          <button type="submit" className="auth-submit-btn" disabled={busy}>
            <span>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</span>
            <DriftIcon name="arrowRight" size={15} />
          </button>
        </form>
      </div>
    </div>
  );
}

function readMcpUserCode() {
  if (typeof window === 'undefined') return '';
  const [route, query = ''] = String(window.location.hash || '').replace(/^#\/?/, '').split('?');
  if (route !== 'mcp-connect') return '';
  return String(new URLSearchParams(query).get('user_code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function McpDeviceAuthorization({ userCode, session }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [approved, setApproved] = useState(false);
  const approve = async () => {
    setBusy(true); setError('');
    try {
      const response = await fetch(apiRequestUrl('/api/mcp/device/authorize'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ user_code: userCode }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not approve this connection.');
      setApproved(true);
    } catch (cause) { setError(cause.message || 'Could not approve this connection.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="brand"><img className="logo-img logo-d" src="/logo-dark.png" width="1984" height="512" decoding="async" alt="Driftpost" /><img className="logo-img logo-l" src="/logo-light.png" width="1908" height="512" decoding="async" alt="Driftpost" /></div>
        <h1>{approved ? 'Osien Stack is connected.' : 'Connect Osien Stack'}</h1>
        {approved ? (
          <p>Authorization approved. Return to your AI assistant; it will finish connecting automatically.</p>
        ) : <>
          <p>Allow Osien Stack on this device to view your connected accounts, upload media, publish and schedule posts. Your platform passwords and provider app credentials stay with Driftpost.</p>
          <div className="banner" style={{ textAlign: 'center', fontSize: 22, letterSpacing: 4, fontWeight: 700 }}>{userCode.slice(0, 4)}-{userCode.slice(4)}</div>
          {error && <div className="alert err">{error}</div>}
          <button className="user-profile" disabled={busy || userCode.length !== 8} onClick={approve}><span className="user-profile-inner">{busy ? 'Approving…' : 'Authorize Osien Stack'}</span></button>
          <p className="note">Only approve this code if you started the connection from your own Osien Stack MCP.</p>
        </>}
      </div>
    </div>
  );
}

const MCP_OAUTH_STORAGE_KEY = 'driftpost_pending_mcp_oauth';

function readPendingMcpOAuth() {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mcp_oauth') === '1' && params.get('redirect_uri')) {
      const payload = {
        client_id: params.get('client_id') || '',
        redirect_uri: params.get('redirect_uri') || '',
        state: params.get('state') || '',
        code_challenge: params.get('code_challenge') || '',
        code_challenge_method: params.get('code_challenge_method') || 'S256',
        scope: params.get('scope') || '',
        savedAt: Date.now(),
      };
      localStorage.setItem(MCP_OAUTH_STORAGE_KEY, JSON.stringify(payload));
      window.history.replaceState({}, '', window.location.pathname + window.location.hash);
      return payload;
    }
    const raw = localStorage.getItem(MCP_OAUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.redirect_uri || Date.now() - Number(parsed.savedAt || 0) > 15 * 60 * 1000) {
      localStorage.removeItem(MCP_OAUTH_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function McpOAuthAuthorization({ pending, session, onCancel }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const signInWithGoogle = async () => {
    setBusy(true);
    setError('');
    try {
      const client = await getSupabase();
      if (!client) throw new Error('Supabase is not configured.');
      const { error: oauthErr } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
          queryParams: { prompt: 'select_account' },
        },
      });
      if (oauthErr) throw oauthErr;
    } catch (cause) {
      setError(cause.message || 'Could not start Google sign-in.');
      setBusy(false);
    }
  };

  const approveAndConnect = async () => {
    if (!session?.access_token) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(apiRequestUrl('/api/mcp/oauth/approve'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(pending),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.redirect_to) {
        throw new Error(payload.error || 'Could not authorize Driftpost MCP.');
      }
      try {
        localStorage.removeItem(MCP_OAUTH_STORAGE_KEY);
      } catch {}
      window.location.assign(payload.redirect_to);
    } catch (cause) {
      setError(cause.message || 'Could not authorize Driftpost MCP.');
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="brand">
          <img className="logo-img logo-d" src="/logo-dark.png" width="1984" height="512" decoding="async" alt="Driftpost" />
          <img className="logo-img logo-l" src="/logo-light.png" width="1908" height="512" decoding="async" alt="Driftpost" />
        </div>
        <h1>Connect Driftpost MCP</h1>
        <p>
          Allow your AI assistant (ChatGPT, Claude, Cursor, etc.) to view your connected social accounts, upload media, and publish or schedule posts.
        </p>
        {error && <div className="alert err">{error}</div>}
        {session ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="banner" style={{ textAlign: 'center', fontSize: 14, fontWeight: 600 }}>
              Signed in as {session.user?.email}
            </div>
            <button className="user-profile" disabled={busy} onClick={approveAndConnect}>
              <span className="user-profile-inner">
                {busy ? 'Connecting to AI…' : 'Authorize & Connect to AI'}
              </span>
            </button>
            <button type="button" className="btn-ghost" disabled={busy} onClick={signInWithGoogle}>
              Switch Google Account
            </button>
            <button type="button" className="btn-ghost" disabled={busy} onClick={onCancel}>
              Cancel
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <button className="user-profile" disabled={busy} onClick={signInWithGoogle}>
              <span className="user-profile-inner">
                <BrandIcon id="google" size={16} />
                {busy ? 'Opening Google…' : 'Continue with Google'}
              </span>
            </button>
            <button type="button" className="btn-ghost" disabled={busy} onClick={onCancel}>
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const { session: authSession } = useSession();
  const localPreview = import.meta.env.DEV
    && typeof window !== 'undefined'
    && ['localhost', '127.0.0.1'].includes(window.location.hostname)
    && new URLSearchParams(window.location.search).get('preview') === '1';
  const session = authSession || (localPreview ? {
    // Local UI preview is never an authenticated session. Keep its token empty
    // so no placeholder value can be mistaken for a credential or reach APIs.
    access_token: '',
    user: { id: 'local-preview-user', email: 'preview@localhost' },
  } : null);
  const readApprovalId = () => window.location.pathname.match(/^\/approve\/([0-9a-f-]{36})\/?$/i)?.[1] || '';
  const [approvalId, setApprovalId] = useState(() => typeof window !== 'undefined' ? readApprovalId() : '');
  const [mode, setMode] = useState(() => (typeof window !== 'undefined' && /^\/signup(?:\/|$)/i.test(window.location.pathname) ? 'signup' : 'login'));
  const isConsolePath = (p = window.location.pathname) => /^\/console(?:\/|$)/.test(p);
  const isAuthPath = (p = window.location.pathname) => /^\/(login|signup)(?:\/|$)/i.test(p);
  const isKnownPath = (rawPath) => Boolean(
    !rawPath
    || PUB_PAGES.some((page) => page.id === rawPath)
    || /^(login|signup)$/i.test(rawPath)
    || /^approve\/[0-9a-f-]{36}$/i.test(rawPath)
    || /^console(?:\/|$)/i.test(rawPath)
  );
  const [entry, setEntry] = useState(() => {
    if (typeof window === 'undefined') return 'landing';
    if (isConsolePath()) return 'console';
    if (isAuthPath()) return 'auth';
    return 'landing';
  });
  const [pubPage, setPubPageState] = useState(() => (typeof window !== 'undefined' ? hashPage() : 'home'));
  const [unknownRoute, setUnknownRoute] = useState(() => {
    if (typeof window === 'undefined') return false;
    const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
    return !isKnownPath(path);
  });
  const { online, checking, retry } = useConnectivity();
  const signedInConsoleHome = Boolean(session && window.location.pathname === '/');
  const host = typeof window === 'undefined' ? '' : window.location.hostname;
  const monitorServer = Boolean(import.meta.env.PROD && host && !['localhost', '127.0.0.1', '::1'].includes(host));
  const serverReady = useServerReadiness(monitorServer, apiRequestUrl('/health'));
  const navigateTo = (nextEntry, nextMode = mode) => {
    setEntry(nextEntry);
    setUnknownRoute(false);
    try {
      if (nextEntry === 'auth') window.history.pushState({}, '', nextMode === 'signup' ? '/signup' : '/login');
      else if (nextEntry === 'console') window.history.pushState({}, '', '/console');
      else window.history.pushState({}, '', pubPage === 'home' ? '/' : `/${pubPage}`);
    } catch {}
  };
  const setPubPage = (id) => {
    setPubPageState(id);
    setEntry('landing');
    setUnknownRoute(false);
    try { window.history.pushState({}, '', id === 'home' ? '/' : `/${id}`); } catch {}
  };
  useEffect(() => {
    const onUrl = () => {
      const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
      setApprovalId(readApprovalId());
      setPubPageState(pageFromUrl());
      setUnknownRoute(!isKnownPath(path));
      if (isConsolePath()) setEntry('console');
      else if (isAuthPath()) {
        setMode(/^\/signup/i.test(window.location.pathname) ? 'signup' : 'login');
        setEntry('auth');
      } else {
        setEntry('landing');
      }
    };
    window.addEventListener('popstate', onUrl);
    window.addEventListener('hashchange', onUrl);
    return () => { window.removeEventListener('popstate', onUrl); window.removeEventListener('hashchange', onUrl); };
  }, []);
  // Sign-out really signs out (Supabase session cleared) so the console
  // can never trap a logged-in user, and refresh always restores the
  // console itself — progress in every stage is persisted separately.
  const doSignOut = async (to) => {
    try { (await getSupabase())?.auth.signOut(); } catch {}
    try { pokeSession(); } catch {}
    setEntry(to);
  };

  useEffect(() => {
    const isLanding = entry === 'landing' && !approvalId && !unknownRoute;
    const isIndexable = !approvalId && !unknownRoute;
    const seo = isLanding
      ? (PUBLIC_SEO[pubPage] || {
          title: `${PUB_PAGES.find((p) => p.id === pubPage)?.label || 'Driftpost'} | Driftpost`,
          description: 'Driftpost is a social media publishing workspace for managing multiple brands and connected platform accounts.',
        })
      : {
          title: session
            ? 'Console | Driftpost — Social Media Automation Workspace'
            : (mode === 'signup' ? 'Create account | Driftpost' : 'Sign in | Driftpost'),
          description: 'Manage connected social accounts, generate brand-aware AI captions, and schedule posts across Instagram, Facebook, YouTube, and X in Driftpost.',
        };
    const currentPath = window.location.pathname || '/';
    const pageUrl = `${window.location.origin}${isLanding ? (pubPage === 'home' ? '/' : `/${pubPage}`) : currentPath}`;
    document.title = unknownRoute
      ? 'Page not found | Driftpost'
      : !online
        ? 'Connection paused | Driftpost'
        : isLanding
          ? seo.title
          : !serverReady
            ? 'Driftpost is getting ready | Driftpost'
            : approvalId
              ? 'Review post | Driftpost'
              : seo.title;
    document.querySelector('meta[name="robots"]')?.setAttribute('content', isIndexable ? 'index, follow, max-image-preview:large' : 'noindex, nofollow');
    document.querySelector('meta[name="description"]')?.setAttribute('content', seo.description);
    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical && isIndexable) canonical.setAttribute('href', pageUrl);
    const socialMeta = {
      'meta[property="og:title"]': seo.title,
      'meta[property="og:description"]': seo.description,
      'meta[property="og:url"]': pageUrl,
      'meta[name="twitter:title"]': seo.title,
      'meta[name="twitter:description"]': seo.description,
    };
    for (const [selector, value] of Object.entries(socialMeta)) document.querySelector(selector)?.setAttribute('content', value);
  }, [session, entry, mode, pubPage, approvalId, unknownRoute, online, serverReady]);

  useEffect(() => { window.scrollTo(0, 0); }, [pubPage]);

  const keepConnectivity = (page) => <>{page}{!online ? <OfflinePage onRetry={retry} checking={checking} /> : !serverReady && <ServerStartingPage />}</>;
  const [pendingMcpOAuth, setPendingMcpOAuth] = useState(() => readPendingMcpOAuth());
  const mcpUserCode = readMcpUserCode();
  if (pendingMcpOAuth) {
    return keepConnectivity(
      <McpOAuthAuthorization
        pending={pendingMcpOAuth}
        session={session}
        onCancel={() => {
          try {
            localStorage.removeItem(MCP_OAUTH_STORAGE_KEY);
          } catch {}
          setPendingMcpOAuth(null);
        }}
      />
    );
  }
  if (mcpUserCode) {
    const returnTo = `${window.location.origin}/#/mcp-connect?user_code=${encodeURIComponent(mcpUserCode)}`;
    if (!session) return keepConnectivity(<Auth mode="login" setMode={setMode} onBack={() => { window.location.hash = ''; setEntry('landing'); }} returnTo={returnTo} />);
    return keepConnectivity(<McpDeviceAuthorization userCode={mcpUserCode} session={session} />);
  }
  if (approvalId) return keepConnectivity(<ApprovalPage id={approvalId} />);
  if (unknownRoute) return keepConnectivity(<NotFoundPage onHome={() => { setUnknownRoute(false); setPubPage('home'); setEntry('landing'); }} onEnter={session ? () => { setUnknownRoute(false); setEntry('console'); } : null} />);

  // Everyone lands on the landing page first; console is reached
  // by clicking "Enter console" from there. Public marketing/doc pages
  // never block on API server warm-up so visitors and search crawlers
  // see the real page immediately.
  if (entry === 'landing' && !signedInConsoleHome) {
    return (
      <>
        <LandingPage
          session={session}
          pubPage={pubPage}
          pubContent={PUB_CONTENT[pubPage] || null}
          setPubPage={setPubPage}
          onEnter={() => session ? navigateTo('console') : navigateTo('auth', 'login')}
        />
        {!online && <OfflinePage onRetry={retry} checking={checking} />}
      </>
    );
  }
  if (entry === 'auth' || !session) return keepConnectivity(<Auth mode={mode} setMode={(next) => { setMode(next); navigateTo('auth', next); }} onBack={() => navigateTo('landing')} />);
  // console
  return keepConnectivity(
    <Suspense fallback={<PageLoading label="Opening your workspace…" />}>
      <ConsentGate
        session={session}
        onOpenPage={(p) => { setPubPageState(p); setUnknownRoute(false); setEntry('landing'); }}
      >
        <AiAccessGate session={session}>
          <Console session={session} onSwitchAccount={() => doSignOut('auth')} onSignOut={() => doSignOut('landing')} />
        </AiAccessGate>
      </ConsentGate>
    </Suspense>,
  );
}
