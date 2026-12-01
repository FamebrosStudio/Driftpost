import React from 'react';

// Single-select option card. Radio semantics + keyboard support.
// Expands with its tool UI only when selected; otherwise just the card.
export default function SetupCard({ id, selected, onSelect, icon, title, summary, children }) {
  return (
    <section className={selected ? 'setup-card sel' : 'setup-card'}>
      <button
        type="button"
        className="setup-select"
        aria-expanded={!!selected}
        aria-controls={selected ? `${id}-details` : undefined}
        onClick={() => onSelect(id)}
      >
        <span className="setup-check" aria-hidden="true">✓</span>
        <span className="setup-icon" aria-hidden="true">{icon}</span>
        <h2>{title}</h2>
        <span className="sum">{summary}</span>
      </button>
      {selected && (
        <div className="setup-body" id={`${id}-details`} onClick={(e) => e.stopPropagation()}>
          {children}
        </div>
      )}
    </section>
  );
}
