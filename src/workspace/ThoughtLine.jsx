import React, { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';

export default function ThoughtLine({
  working = false,
  steps = [],
  label = 'Thinking…',
  doneLabel = 'Thought for',
  glyph = 'sparkle',
  fontSize = 16,
  breathPeriod = 1.6,
  breathDepth = 0.45,
  settleDuration = 350,
  settleBlur = 2,
  collapsible = false,
  collapseOnSettle = false,
  showTimer = false,
  onSettle,
}) {
  const [elapsed, setElapsed] = useState(0);
  const [stepIndex, setStepIndex] = useState(0);
  const [phase, setPhase] = useState('idle');
  const [expanded, setExpanded] = useState(false);
  const wasWorkingRef = useRef(false);
  const settledRef = useRef(false);

  useEffect(() => {
    if (!working) return undefined;
    wasWorkingRef.current = true;
    settledRef.current = false;
    setPhase('working');
    setElapsed(0);
    setStepIndex(0);
    const started = Date.now();
    const timer = window.setInterval(() => setElapsed((Date.now() - started) / 1000), 100);
    return () => window.clearInterval(timer);
  }, [working]);

  useEffect(() => {
    if (!steps.length) return undefined;
    const timer = window.setInterval(() => setStepIndex((index) => (index + 1) % Math.max(1, steps.length)), Math.max(700, breathPeriod * 1000));
    return () => window.clearInterval(timer);
  }, [steps, breathPeriod]);

  useEffect(() => {
    if (working || !wasWorkingRef.current || phase !== 'working') return undefined;
    setPhase('settling');
    if (!settledRef.current) {
      settledRef.current = true;
      onSettle?.(elapsed);
    }
    const timer = window.setTimeout(() => setPhase('done'), Math.max(0, settleDuration));
    return () => window.clearTimeout(timer);
    // elapsed intentionally captured at settle time
  }, [working, phase]);

  if (!wasWorkingRef.current && phase === 'idle') return null;

  const currentText = steps.length ? steps[Math.min(stepIndex, steps.length - 1)] : label;
  const glyphStyle = {
    animationDuration: `${Math.max(0.4, breathPeriod)}s`,
    ['--breath-opacity']: String(1 - Math.min(0.85, breathDepth) * 0.45),
    ['--breath-scale']: String(1 + Math.min(0.45, breathDepth) * 0.22),
    filter: phase === 'settling' ? `blur(${settleBlur}px)` : undefined,
    opacity: phase === 'settling' ? 0.45 : undefined,
  };

  if (phase === 'done') {
    if (!collapsible && !collapseOnSettle) return null;
    const summary = `${doneLabel} ${elapsed.toFixed(1)}s`;
    if (!collapsible) {
      return <div className="thought-line is-done" style={{ fontSize }}><Sparkles size={Math.round(fontSize * 0.85)} aria-hidden="true" /><span>{summary}</span></div>;
    }
    return (
      <div className="thought-line is-done" style={{ fontSize }}>
        <button type="button" className="thought-line-toggle" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded}>
          <Sparkles size={Math.round(fontSize * 0.85)} aria-hidden="true" />
          <span>{summary}</span>
          <span className="thought-line-caret" aria-hidden="true">{expanded ? '▾' : '▸'}</span>
        </button>
        {expanded && steps.length ? <div className="thought-line-steps">{steps.map((step) => <span key={step}>{step}</span>)}</div> : null}
      </div>
    );
  }

  return (
    <div className={`thought-line${phase === 'settling' ? ' is-settling' : ''}`} style={{ fontSize }} role="status" aria-live="polite">
      <Sparkles className="thought-glyph" size={Math.round(fontSize * 0.95)} style={glyphStyle} aria-hidden="true" />
      <span key={currentText} className="thought-step">{currentText}</span>
      {showTimer ? <span className="thought-timer">{elapsed.toFixed(1)}s</span> : null}
    </div>
  );
}
