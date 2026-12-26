import React, { useEffect, useMemo, useState } from 'react';
import DriftIcon from '../components/DriftIcons.jsx';

// One media card: preview, slide order badge + drag/arrow reorder, Studio Edit + Delete.
function MediaCard({ entry, index, total, isDragging, isDragOver, onDragStart, onDragOver, onDrop, onDragEnd, onMove, onRemove, onEdit }) {
  const url = useMemo(() => URL.createObjectURL(entry.raw), [entry]);
  useEffect(() => () => { try { URL.revokeObjectURL(url); } catch {} }, [url]);
  const isVideo = entry.type.startsWith('video/');
  const canReorder = total > 1 && typeof onMove === 'function';

  return (
    <div
      className={`s2-media${isDragging ? ' is-dragging' : ''}${isDragOver ? ' is-drag-over' : ''}`}
      draggable={canReorder}
      onDragStart={canReorder ? (e) => onDragStart(e, index) : undefined}
      onDragOver={canReorder ? (e) => onDragOver(e, index) : undefined}
      onDrop={canReorder ? (e) => onDrop(e, index) : undefined}
      onDragEnd={canReorder ? onDragEnd : undefined}
    >
      <div className="s2-media-preview-wrap" onClick={() => onEdit(index)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onEdit(index); } }} title="Click to open in Studio Editor">
        <span className="s2-kind">
          {canReorder ? `SLIDE ${index + 1}` : <><DriftIcon name={isVideo ? 'film' : 'photo'} size={12} /> {isVideo ? 'VIDEO' : 'PHOTO'}</>}
        </span>
        {entry.musicTrack && (
          <span className="s2-music-badge" title={entry.musicTrack.title || entry.musicTrack.name || 'Soundtrack attached'}>
            <DriftIcon name="music" size={12} /> Audio
          </span>
        )}
        {isVideo
          ? <video src={url} preload="metadata" muted playsInline />
          : <img src={url} alt={entry.name} />}
      </div>
      <div className="meta">
        <b title={entry.name}>{entry.name}</b>
        <small>{entry.size}{entry.musicTrack ? ` · ${entry.musicTrack.title || entry.musicTrack.name || 'Soundtrack'}` : ''}</small>
      </div>
      {canReorder && (
        <div className="s2-reorder-bar" aria-label={`Reorder slide ${index + 1}`}>
          <button
            type="button"
            className="s2-order-btn"
            disabled={index === 0}
            title="Move slide left"
            aria-label={`Move slide ${index + 1} earlier`}
            onClick={() => onMove(index, index - 1)}
          >
            ←
          </button>
          <span className="s2-order-pos">{index + 1} / {total}</span>
          <button
            type="button"
            className="s2-order-btn"
            disabled={index === total - 1}
            title="Move slide right"
            aria-label={`Move slide ${index + 1} later`}
            onClick={() => onMove(index, index + 1)}
          >
            →
          </button>
        </div>
      )}
      <div className="acts">
        <button type="button" className="s2-edit-btn" onClick={() => onEdit(index)}>
          <DriftIcon name="sparkles" size={13} /> Studio Edit
        </button>
        <button type="button" className="danger" onClick={() => onRemove(index)}>Remove</button>
      </div>
    </div>
  );
}

export default function MediaGallery({ files, onRemove, onEdit, onMove }) {
  const [dragIndex, setDragIndex] = useState(-1);
  const [overIndex, setOverIndex] = useState(-1);

  if (!files.length) return null;

  const handleDragStart = (e, idx) => {
    setDragIndex(idx);
    try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(idx)); } catch {}
  };
  const handleDragOver = (e, idx) => {
    e.preventDefault();
    if (idx !== overIndex) setOverIndex(idx);
  };
  const handleDrop = (e, idx) => {
    e.preventDefault();
    if (dragIndex >= 0 && dragIndex !== idx && typeof onMove === 'function') {
      onMove(dragIndex, idx);
    }
    setDragIndex(-1);
    setOverIndex(-1);
  };
  const handleDragEnd = () => {
    setDragIndex(-1);
    setOverIndex(-1);
  };

  return (
    <div className="s2-gallery-wrap">
      {files.length > 1 && typeof onMove === 'function' ? (
        <p className="s2-reorder-hint">Drag slides or use ← / → to set the exact carousel order (Slide 1 posts first · up to 20 for Facebook, 10 for Instagram API).</p>
      ) : null}
      {files.length > 10 ? (
        <p className="s2-reorder-warn">Note: Instagram’s official API caps third-party publishing at 10 slides (Facebook supports all 20). Trim to 10 slides before publishing to Instagram.</p>
      ) : null}
      <div className="s2-grid">
        {files.map((f, i) => (
          <MediaCard
            key={`${f.name}-${f.size}-${i}`}
            entry={f}
            index={i}
            total={files.length}
            isDragging={dragIndex === i}
            isDragOver={overIndex === i && dragIndex !== i}
            onDragStart={handleDragStart}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
            onDragEnd={handleDragEnd}
            onMove={onMove}
            onRemove={onRemove}
            onEdit={onEdit}
          />
        ))}
      </div>
    </div>
  );
}
