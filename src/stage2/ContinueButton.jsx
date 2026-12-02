import React from 'react';
import MineralSurface from '../components/ui/MineralSurface.jsx';

export default function ContinueButton({ disabled, saved, hint, onClick }) {
  return (
    <div className="s2-continue-bar">
      <MineralSurface className="btn-glow ws-btn-glow" backgroundColor="#09090b" borderRadius={0} glowColor="199 95 74" colors={['#fafafa', '#d4d4d8', '#fafafa']} fillOpacity={0.3} glowRadius={22}>
        <button type="button" className="s2-continue-btn" disabled={disabled} onClick={onClick}>
          <span>{saved ? 'Saved ✓' : 'Continue'}</span>
        </button>
      </MineralSurface>
      {disabled && <p className="s2-continue-hint">{hint || 'Add media or generate content to continue'}</p>}
    </div>
  );
}
