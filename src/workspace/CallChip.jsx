import React, { useEffect, useRef, useState } from 'react';
import { Check, Database, Film, Globe2, ImagePlus, RotateCcw, Search, Send, Settings, Terminal, Wrench, X } from 'lucide-react';

const ICONS = {
  terminal: Terminal,
  search: Search,
  globe: Globe2,
  image: ImagePlus,
  video: Film,
  database: Database,
  send: Send,
  settings: Settings,
  wrench: Wrench,
};

export default function CallChip({
  icon = 'terminal',
  name = '',
  argument = '',
  status = 'working',
  expectedMs = 2500,
  durationMs,
  size = 34,
  radius = 10,
  color = 'currentColor',
  surfaceColor = '#27272a',
  progressColor = 'currentColor',
  progressOpacity = 0.08,
  doneColor = '#22c55e',
  errorColor = '#ef4444',
  washOpacity = 0.14,
  shake = 6,
  showTimer = false,
  onRetry,
  className = '',
}) {
  const [liveMs, setLiveMs] = useState(0);
  const startedRef = useRef(Date.now());
  const working = status === 'working';
  useEffect(() => {
    if (!working) return undefined;
    startedRef.current = Date.now();
    setLiveMs(0);
    const timer = window.setInterval(() => setLiveMs(Date.now() - startedRef.current), 100);
    return () => window.clearInterval(timer);
  }, [working]);
  const elapsed = durationMs ?? liveMs;
  const fraction = Math.min(1, Math.max(0, elapsed / Math.max(1, expectedMs)));
  const Icon = ICONS[String(icon).toLowerCase()] || Terminal;
  const ringColor = status === 'done' ? doneColor : status === 'error' ? errorColor : progressColor;
  const circumference = 2 * Math.PI * 15;
  const dash = status === 'done' ? circumference : circumference * (working ? fraction : 1);
  const seconds = (elapsed / 1000).toFixed(1);
  return (
    <div className={`call-chip${status === 'error' ? ' is-error' : ''}${status === 'done' ? ' is-done' : ''} ${className}`.trim()} style={{ '--call-shake': `${shake}px` }}>
      <span className="call-chip-box" style={{ width: size, height: size, borderRadius: radius, background: surfaceColor, color }}>
        <span className="call-chip-wash" style={{ opacity: washOpacity, background: ringColor, width: `${Math.round(fraction * 100)}%` }} aria-hidden="true" />
        <svg className="call-chip-ring" viewBox="0 0 34 34" width={size} height={size} aria-hidden="true">
          <circle cx="17" cy="17" r="15" fill="none" stroke={ringColor} strokeOpacity={progressOpacity + 0.08} strokeWidth="2" />
          <circle cx="17" cy="17" r="15" fill="none" stroke={ringColor} strokeWidth="2" strokeLinecap="round" strokeDasharray={`${dash} ${circumference}`} transform="rotate(-90 17 17)" />
        </svg>
        <Icon size={Math.round(size * 0.48)} strokeWidth={1.8} aria-hidden="true" />
        {status === 'done' ? <span className="call-chip-badge" style={{ background: doneColor }} aria-hidden="true"><Check size={10} strokeWidth={3.2} /></span> : null}
        {status === 'error' ? <span className="call-chip-badge" style={{ background: errorColor }} aria-hidden="true"><X size={10} strokeWidth={3.2} /></span> : null}
      </span>
      <span className="call-chip-text">
        {name ? <span className="call-chip-name">{name}</span> : null}
        {argument ? <span className="call-chip-arg">{argument}</span> : null}
      </span>
      {showTimer ? <span className="call-chip-timer">{seconds}s</span> : null}
      {status === 'error' && onRetry ? (
        <button type="button" className="call-chip-retry" onClick={onRetry} aria-label="Retry this step"><RotateCcw size={13} /></button>
      ) : null}
    </div>
  );
}
