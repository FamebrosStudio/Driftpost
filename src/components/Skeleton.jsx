import React from 'react';
import './skeleton.css';

export function Skeleton({ width = '100%', height = 14, radius = 6, style }) {
  return (
    <span
      className="dp-skel"
      aria-hidden="true"
      style={{ width, height, borderRadius: radius, ...style }}
    />
  );
}

export function SkeletonRows({ count = 5, compact = false }) {
  return (
    <div className="dp-skel-rows" role="status" aria-busy="true" aria-label="Loading content">
      {Array.from({ length: count }, (_, i) => (
        <div className="dp-skel-row" key={i}>
          <Skeleton width={compact ? 18 : 24} height={compact ? 18 : 24} radius={6} />
          <div className="dp-skel-row-body">
            <Skeleton width={`${52 + ((i * 13) % 32)}%`} height={13} />
            {!compact ? <Skeleton width={`${28 + ((i * 17) % 30)}%`} height={10} /> : null}
          </div>
          <Skeleton width={56} height={18} radius={999} />
        </div>
      ))}
    </div>
  );
}

export function SkeletonCards({ count = 3 }) {
  return (
    <div className="dp-skel-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div className="dp-skel-card" key={i}>
          <Skeleton width="42%" height={11} />
          <Skeleton width="35%" height={24} />
          <Skeleton width="68%" height={10} />
        </div>
      ))}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="dp-skel-page" aria-hidden="true">
      <div className="dp-skel-head">
        <Skeleton width={110} height={10} />
        <Skeleton width={240} height={26} />
        <Skeleton width="58%" height={12} />
      </div>
      <SkeletonCards count={3} />
      <SkeletonRows count={4} />
    </div>
  );
}
