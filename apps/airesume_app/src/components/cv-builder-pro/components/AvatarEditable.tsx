'use client';

import React, { useState, useRef, useContext } from 'react';
import { Upload, Trash2 } from 'lucide-react';
import { CanvasContext } from './CoreUI';

function getInitials(name?: string): string {
  if (!name || !name.trim()) return '';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export const AvatarEditable = ({ data, sizeClass, shapeClass, borderClass, readOnly }: { data: any; sizeClass: string; shapeClass: string; borderClass?: string; readOnly?: boolean }) => {
  const ctx = useContext(CanvasContext);
  const [isDragging, setIsDragging] = useState(false);
  const [showControls, setShowControls] = useState(false);
  const dragStart = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  const avatarSrc = data?.basics?.avatar || '';
  const initials = getInitials(data?.basics?.name);
  const posX = data?.basics?.avatarPositionX ?? 50;
  const posY = data?.basics?.avatarPositionY ?? 50;
  const zoom = data?.basics?.avatarZoom ?? 100;

  const handleUpload = (e: React.MouseEvent) => {
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent('cv-avatar-upload-request'));
  };

  const handleDelete = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!ctx?.handleDataChange) return;
    ctx.handleDataChange('basics.avatar', '');
    ctx.handleDataChange('basics.avatarRemoved', true);
  };

  const handleDragStart = (e: React.MouseEvent) => {
    if (readOnly || !avatarSrc) return;
    e.preventDefault();
    setIsDragging(true);
    dragStart.current = { x: e.clientX, y: e.clientY, px: posX, py: posY };
  };

  const handleDragMove = (e: React.MouseEvent) => {
    if (!isDragging || !dragStart.current || !ctx?.handleDataChange) return;
    const dx = (e.clientX - dragStart.current.x) * 0.5;
    const dy = (e.clientY - dragStart.current.y) * 0.5;
    const newX = Math.max(0, Math.min(100, dragStart.current.px + dx));
    const newY = Math.max(0, Math.min(100, dragStart.current.py + dy));
    ctx.handleDataChange('basics.avatarPositionX', Math.round(newX));
    ctx.handleDataChange('basics.avatarPositionY', Math.round(newY));
  };

  const handleDragEnd = () => setIsDragging(false);

  const initialsFallback = (
    <div className="w-full h-full bg-slate-200 text-slate-700 flex items-center justify-center font-bold text-xl tracking-wide select-none">
      {initials || <Upload size={20} className="text-gray-400" />}
    </div>
  );

  if (readOnly) {
    if (!avatarSrc && !initials) return null;
    if (!avatarSrc) {
      return (
        <div className={`shrink-0 overflow-hidden ${sizeClass} ${shapeClass} ${borderClass || ''}`}>
          {initialsFallback}
        </div>
      );
    }
    return (
      <img
        src={avatarSrc}
        alt="Avatar"
        className={`object-cover shrink-0 ${sizeClass} ${shapeClass} ${borderClass || ''}`}
        style={{ objectPosition: `${posX}% ${posY}%`, transform: `scale(${zoom / 100})` }}
      />
    );
  }

  return (
    <div
      className="relative inline-block shrink-0 group/avatar"
      onMouseEnter={() => setShowControls(true)}
      onMouseLeave={() => { setShowControls(false); setIsDragging(false); }}
    >
      <div
        className={`relative overflow-hidden ${sizeClass} ${shapeClass} ${borderClass || ''} ${avatarSrc ? 'cursor-move' : 'cursor-pointer'}`}
        onMouseDown={handleDragStart}
        onMouseMove={handleDragMove}
        onMouseMoveCapture={handleDragMove}
        onMouseUp={handleDragEnd}
      >
        {avatarSrc ? (
          <img
            src={avatarSrc}
            alt="Avatar"
            className="w-full h-full object-cover pointer-events-none select-none"
            style={{
              objectPosition: `${posX}% ${posY}%`,
              transform: `scale(${zoom / 100})`,
              transformOrigin: `${posX}% ${posY}%`,
            }}
            draggable={false}
          />
        ) : (
          initialsFallback
        )}
        {showControls && (
          <div
            className="absolute inset-0 bg-black/45 flex items-center justify-center gap-1.5 no-print"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={handleUpload}
              title="Upload photo"
              aria-label="Upload photo"
              className="p-1.5 bg-white/95 hover:bg-white text-gray-800 rounded-full shadow transition-transform hover:scale-105"
            >
              <Upload size={13} />
            </button>
            {avatarSrc && ctx?.handleDataChange && (
              <button
                type="button"
                onClick={handleDelete}
                title="Remove photo"
                aria-label="Remove photo"
                className="p-1.5 bg-white/95 hover:bg-red-50 text-red-600 rounded-full shadow transition-transform hover:scale-105"
              >
                <Trash2 size={13} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Floating zoom slider outside the photo frame */}
      {showControls && avatarSrc && ctx?.handleDataChange && (
        <div
          className="absolute left-1/2 -translate-x-1/2 top-full pt-1.5 z-50 no-print"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-2 px-2.5 py-1.5 bg-slate-900/95 text-white rounded-xl shadow-lg border border-white/15 whitespace-nowrap">
            <span className="text-[10px] font-semibold text-white/85">Zoom</span>
            <input
              type="range"
              min="80"
              max="200"
              step="5"
              value={zoom}
              aria-label="Photo zoom"
              onChange={(e) => ctx.handleDataChange('basics.avatarZoom', parseInt(e.target.value, 10))}
              className="w-20 accent-teal-400 h-1 cursor-pointer"
            />
          </div>
        </div>
      )}
    </div>
  );
};
