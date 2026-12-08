import React, { useLayoutEffect, useRef, useState } from 'react';

const SIZES = {
  sm: { height: 30, fontSize: 11, paddingX: 10 },
  md: { height: 38, fontSize: 12, paddingX: 14 },
  lg: { height: 46, fontSize: 13, paddingX: 18 },
};

export default function RubberSegment({
  items = [],
  value,
  defaultValue,
  onChange,
  trackColor = '#27272a',
  thumbColor = '#fafafa',
  textColor = '#fafafa',
  activeTextColor = '#18181b',
  size = 'md',
  radius = 10,
  inset = 3,
  equalSlots = true,
  stretch = 100,
  squash = 3,
  speed = 1,
  glide = 75,
  draggable = true,
  ariaLabel,
}) {
  const containerRef = useRef(null);
  const buttonRefs = useRef([]);
  const [thumb, setThumb] = useState({ left: inset, width: 0 });
  const [dragging, setDragging] = useState(false);
  const [animating, setAnimating] = useState(false);
  const timerRef = useRef(null);
  const normalized = items.map((item, index) => (typeof item === 'string'
    ? { value: item, label: item, index }
    : { value: item.value ?? item.label ?? String(index), label: item.label ?? item.value, index }));
  const firstValue = normalized[0]?.value;
  const [internalValue, setInternalValue] = useState(defaultValue ?? firstValue);
  const activeValue = value ?? internalValue;
  const activeIndex = Math.max(0, normalized.findIndex((item) => item.value === activeValue));
  const dims = SIZES[size] || SIZES.md;

  const select = (nextIndex, fire = true) => {
    const item = normalized[nextIndex];
    if (!item) return;
    if (value === undefined) setInternalValue(item.value);
    if (fire && item.value !== activeValue) onChange?.(item.value, nextIndex);
    setAnimating(true);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setAnimating(false), Math.max(120, 220 * speed));
  };

  useLayoutEffect(() => {
    const measure = () => {
      const button = buttonRefs.current[activeIndex];
      if (button) setThumb({ left: button.offsetLeft, width: button.offsetWidth });
    };
    measure();
    window.addEventListener('resize', measure);
    const container = containerRef.current;
    const observer = typeof ResizeObserver !== 'undefined' && container ? new ResizeObserver(measure) : null;
    if (observer && container) observer.observe(container);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [activeIndex, normalized.length, size]);

  const indexFromPointer = (clientX) => {
    const container = containerRef.current;
    if (!container) return activeIndex;
    const rect = container.getBoundingClientRect();
    const ratio = (clientX - rect.left) / Math.max(1, rect.width);
    return Math.max(0, Math.min(normalized.length - 1, Math.floor(ratio * normalized.length)));
  };

  const onPointerDown = (event) => {
    if (!draggable || normalized.length < 2) return;
    setDragging(true);
    containerRef.current?.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event) => {
    if (!dragging) return;
    const next = indexFromPointer(event.clientX);
    if (next !== activeIndex) select(next);
  };
  const endDrag = (event) => {
    // Pointer capture retargets the release to the container, so a plain
    // click never reaches the inner button. Select on release instead;
    // pointer-cancel (no trustworthy position) only ends the drag.
    if (event?.type === 'pointerup') select(indexFromPointer(event.clientX));
    setDragging(false);
  };

  const onKeyDown = (event) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const delta = event.key === 'ArrowRight' ? 1 : -1;
      const next = (activeIndex + delta + normalized.length) % normalized.length;
      select(next);
      buttonRefs.current[next]?.focus();
    }
  };

  return (
    <div
      ref={containerRef}
      className="rubber-segment"
      role="tablist"
      aria-label={ariaLabel}
      style={{
        background: trackColor,
        borderRadius: radius,
        padding: inset,
        height: dims.height,
        ['--rb-stretch']: String(Math.min(0.18, stretch / 600)),
        ['--rb-squash']: String(1 - Math.min(0.2, squash / 100)),
        ['--rb-duration']: `${Math.max(0.12, 0.38 / Math.max(0.2, speed))}s`,
        touchAction: draggable ? 'none' : 'auto',
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
    >
      <span
        className={`rubber-thumb${animating ? ' is-animating' : ''}${dragging ? ' is-dragging' : ''}`}
        aria-hidden="true"
        style={{ left: thumb.left, width: thumb.width, borderRadius: Math.max(4, radius - inset), background: thumbColor }}
      />
      {normalized.map((item, index) => (
        <button
          key={item.value}
          ref={(node) => { buttonRefs.current[index] = node; }}
          type="button"
          role="tab"
          aria-selected={index === activeIndex}
          tabIndex={index === activeIndex ? 0 : -1}
          className="rubber-segment-btn"
          title={item.label}
          style={{
            flex: equalSlots ? '1 1 0' : '0 0 auto',
            padding: `0 ${dims.paddingX}px`,
            fontSize: dims.fontSize,
            color: index === activeIndex ? activeTextColor : textColor,
          }}
          onClick={() => select(index)}
        >
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}
