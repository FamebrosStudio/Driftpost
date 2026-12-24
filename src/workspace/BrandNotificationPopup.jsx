import React, { useCallback, useEffect, useState } from 'react';
import { Bell, ExternalLink, X } from 'lucide-react';
import BrandIcon from '../brand.jsx';
import { api } from '../lib.js';
import './brand-notifications.css';

const EVENT_META = {
  story_tag: { label: 'Story Tag', action: 'Open story to reshare' },
  post_tag: { label: 'Post Tag', action: 'Open tagged post' },
  reel_tag: { label: 'Reel Tag', action: 'Open tagged reel' },
  collab_request: { label: 'Collab Request', action: 'Review collab request' },
};

function formatTimeAgo(iso) {
  if (!iso) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

export default function BrandNotificationPopup({ session }) {
  const token = session?.access_token || '';
  const [items, setItems] = useState([]);
  const [dismissing, setDismissing] = useState('');

  const load = useCallback(async () => {
    if (!token || document.visibilityState === 'hidden') return;
    try {
      const res = await api('/api/notifications/brand-events', token);
      if (Array.isArray(res?.notifications)) setItems(res.notifications);
    } catch {
      // ignore transient network errors
    }
  }, [token]);

  useEffect(() => {
    if (!token) return undefined;
    void load();
    const timer = window.setInterval(() => { void load(); }, 25_000);
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [token, load]);

  const dismissOne = async (id) => {
    if (!token || dismissing) return;
    setDismissing(id);
    setItems((curr) => curr.filter((item) => item.id !== id));
    try {
      await api(`/api/notifications/brand-events/${encodeURIComponent(id)}/dismiss`, token, { method: 'POST' });
    } catch {
      // already hidden optimistically
    } finally {
      setDismissing('');
    }
  };

  const dismissAll = async () => {
    if (!token) return;
    setItems([]);
    try {
      await api('/api/notifications/brand-events/dismiss-all', token, { method: 'POST' });
    } catch {}
  };

  if (!items.length) return null;

  const visible = items.slice(0, 3);
  const remaining = items.length - visible.length;

  return (
    <aside className="bn-stack" role="region" aria-label="Brand tag and collaboration alerts" aria-live="polite">
      {visible.map((item) => {
        const meta = EVENT_META[item.event_type] || { label: 'Brand Alert', action: 'Open' };
        const fallbackUrl = item.platform === 'instagram' ? 'https://www.instagram.com/direct/inbox/' : 'https://www.facebook.com/notifications/';
        const targetUrl = item.content_url || fallbackUrl;
        return (
          <article className={`bn-toast is-${item.event_type}`} key={item.id}>
            <div className="bn-toast-head">
              <span className="bn-toast-brand">
                <BrandIcon id={item.platform} size={14} />
                <strong>{item.brand_name}</strong>
              </span>
              <span className={`bn-toast-type is-${item.event_type}`}>{meta.label}</span>
              <button
                type="button"
                className="bn-toast-close"
                aria-label="Dismiss notification"
                onClick={() => void dismissOne(item.id)}
              >
                <X size={14} />
              </button>
            </div>
            <p className="bn-toast-body">
              <strong>{item.actor_name}</strong> · {item.preview_text || `${meta.label} for ${item.brand_name}`}
            </p>
            <div className="bn-toast-foot">
              <span className="bn-toast-time">{formatTimeAgo(item.created_at)} · Manual review</span>
              <a className="bn-toast-link" href={targetUrl} target="_blank" rel="noreferrer">
                {meta.action} <ExternalLink size={11} />
              </a>
            </div>
          </article>
        );
      })}
      {remaining > 0 ? (
        <div className="bn-more-bar">
          <span><Bell size={12} /> +{remaining} more tag/collab alert{remaining === 1 ? '' : 's'}</span>
          <button type="button" onClick={() => void dismissAll()}>Clear all</button>
        </div>
      ) : null}
    </aside>
  );
}
