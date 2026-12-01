import React from 'react';

/** Solid, theme-aware surface primitive. Visual decoration stays in the design system. */
export default function MineralSurface({ className = '', children }) {
  return <div className={className}>{children}</div>;
}
