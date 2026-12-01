import { memo, useCallback, useEffect, useRef } from 'react';

const GlowingEffect = memo(({
  inactiveZone = 0.01,
  proximity = 0,
  spread = 64,
  variant = 'default',
  movementDuration = 420,
  borderWidth = 1,
  disabled = true,
  className = '',
}) => {
  const containerRef = useRef(null);
  const frameRef = useRef(0);

  const handleMove = useCallback((event) => {
    const effect = containerRef.current;
    const card = effect?.parentElement;
    if (!effect || !card) return;

    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => {
      const { left, top, width, height } = card.getBoundingClientRect();
      const x = event.clientX;
      const y = event.clientY;
      const centerX = left + width * 0.5;
      const centerY = top + height * 0.5;
      const distance = Math.hypot(x - centerX, y - centerY);
      const inactiveRadius = 0.5 * Math.min(width, height) * inactiveZone;
      const isNear =
        x > left - proximity &&
        x < left + width + proximity &&
        y > top - proximity &&
        y < top + height + proximity;

      if (distance < inactiveRadius || !isNear) {
        effect.dataset.active = 'false';
        return;
      }

      effect.dataset.active = 'true';
      const current = Number.parseFloat(effect.style.getPropertyValue('--start')) || 0;
      const target = (180 * Math.atan2(y - centerY, x - centerX)) / Math.PI + 90;
      const delta = ((target - current + 540) % 360) - 180;
      const start = current;
      const startedAt = performance.now();
      const duration = Math.max(120, movementDuration);
      const animate = (now) => {
        const progress = Math.min(1, (now - startedAt) / duration);
        const eased = 1 - Math.pow(1 - progress, 4);
        effect.style.setProperty('--start', `${start + delta * eased}deg`);
        if (progress < 1) frameRef.current = requestAnimationFrame(animate);
        else frameRef.current = 0;
      };
      frameRef.current = requestAnimationFrame(animate);
    });
  }, [inactiveZone, movementDuration, proximity]);

  useEffect(() => {
    const card = containerRef.current?.parentElement;
    const supportsHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (!card || disabled || !supportsHover) return undefined;
    const handleLeave = () => {
      const effect = containerRef.current;
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
      if (effect) effect.dataset.active = 'false';
    };
    card.addEventListener('pointermove', handleMove, { passive: true });
    card.addEventListener('pointerleave', handleLeave, { passive: true });
    return () => {
      card.removeEventListener('pointermove', handleMove);
      card.removeEventListener('pointerleave', handleLeave);
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    };
  }, [disabled, handleMove]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-active="false"
      className={`dp-glowing-effect${className ? ` ${className}` : ''}`}
      style={{
        '--glow-spread': `${spread}deg`,
        '--glow-border-width': `${borderWidth}px`,
        '--glow-variant': variant === 'white' ? '#ffffff' : 'var(--go, #a78bfa)',
        '--start': '0deg',
      }}
    />
  );
});

GlowingEffect.displayName = 'GlowingEffect';

export { GlowingEffect };
