'use client';

import React, { useEffect, useRef, useState } from 'react';
import type {
  AnalysisCanvasHighlightDetail,
  AnalysisHighlightSeverity,
} from '@/lib/utils/cv-analysis-section';

interface AnalysisHighlightOverlayProps {
  workspaceRef: React.RefObject<HTMLDivElement | null>;
}

interface HighlightBox {
  top: number;
  left: number;
  width: number;
  height: number;
  sheetLeft: number;
  sheetRight: number;
}

const SEVERITY_COLORS: Record<
  AnalysisHighlightSeverity,
  { solid: string; glow: string; bg: string; badgeBg: string }
> = {
  critical: {
    solid: '#ef4444',
    glow: 'rgba(239, 68, 68, 0.35)',
    bg: 'rgba(239, 68, 68, 0.06)',
    badgeBg: '#dc2626',
  },
  warning: {
    solid: '#f59e0b',
    glow: 'rgba(245, 158, 11, 0.35)',
    bg: 'rgba(245, 158, 11, 0.06)',
    badgeBg: '#d97706',
  },
  action: {
    solid: '#0ea5e9',
    glow: 'rgba(14, 165, 233, 0.35)',
    bg: 'rgba(14, 165, 233, 0.06)',
    badgeBg: '#0284c7',
  },
  strength: {
    solid: '#10b981',
    glow: 'rgba(16, 185, 129, 0.35)',
    bg: 'rgba(16, 185, 129, 0.06)',
    badgeBg: '#059669',
  },
  info: {
    solid: '#8b5cf6',
    glow: 'rgba(139, 92, 246, 0.32)',
    bg: 'rgba(139, 92, 246, 0.05)',
    badgeBg: '#7c3aed',
  },
};

function findTargetElement(
  workspace: HTMLElement,
  detail: AnalysisCanvasHighlightDetail
): HTMLElement | null {
  const candidates: string[] = [detail.section];
  if (detail.section === 'basics.summary') candidates.push('basics');
  if (detail.section === 'certifications') candidates.push('certificates');
  if (detail.section === 'basics') candidates.push('basics.summary');

  let matchedSections: HTMLElement[] = [];
  for (const key of candidates) {
    const found = Array.from(
      workspace.querySelectorAll<HTMLElement>(`[data-json-section="${CSS.escape(key)}"]`)
    );
    if (found.length > 0) {
      matchedSections = found;
      break;
    }
  }

  if (matchedSections.length === 0) {
    matchedSections = Array.from(workspace.querySelectorAll<HTMLElement>('[data-block-id]'));
  }
  if (matchedSections.length === 0) return null;

  // If a specific queryText is provided, try matching an entry (.cv-item) inside the block
  const query = (detail.queryText || '').trim().toLowerCase();
  if (query.length >= 3) {
    const tokens = query
      .replace(/[^a-z0-9\s]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 4)
      .slice(0, 4);

    if (tokens.length > 0) {
      for (const sec of matchedSections) {
        const items = Array.from(sec.querySelectorAll<HTMLElement>('.cv-item, li'));
        let bestItem: HTMLElement | null = null;
        let bestHits = 0;
        for (const item of items) {
          const text = (item.textContent || '').toLowerCase();
          if (!text) continue;
          const hits = tokens.reduce((sum, tok) => (text.includes(tok) ? sum + 1 : sum), 0);
          if (hits > bestHits) {
            bestHits = hits;
            bestItem = item;
          }
        }
        if (bestItem && bestHits > 0) {
          return bestItem;
        }
      }
    }
  }

  return matchedSections[0];
}

function measureTargetInWorkspace(
  workspace: HTMLElement,
  targetEl: HTMLElement
): HighlightBox {
  const wsRect = workspace.getBoundingClientRect();
  const elRect = targetEl.getBoundingClientRect();
  const pageEl = targetEl.closest('.cv-page') as HTMLElement | null;
  const pageRect = pageEl ? pageEl.getBoundingClientRect() : elRect;

  const padX = 8;
  const padY = 4;

  return {
    top: workspace.scrollTop + (elRect.top - wsRect.top) - padY,
    left: workspace.scrollLeft + (elRect.left - wsRect.left) - padX,
    width: elRect.width + padX * 2,
    height: Math.max(24, elRect.height + padY * 2),
    sheetLeft: workspace.scrollLeft + (pageRect.left - wsRect.left) - 4,
    sheetRight: workspace.scrollLeft + (pageRect.right - wsRect.left),
  };
}

export const AnalysisHighlightOverlay: React.FC<AnalysisHighlightOverlayProps> = ({
  workspaceRef,
}) => {
  const [highlight, setHighlight] = useState<AnalysisCanvasHighlightDetail | null>(null);
  const [box, setBox] = useState<HighlightBox | null>(null);
  const lastScrolledKeyRef = useRef<string>('');
  const scrollTimerRef = useRef<number | null>(null);

  // Listen for highlight hover/scroll events dispatched by ATSMeterPanel
  useEffect(() => {
    const onHighlight = (e: Event) => {
      const detail = (e as CustomEvent<AnalysisCanvasHighlightDetail | null>).detail ?? null;
      setHighlight(detail);
    };
    window.addEventListener('analysis-highlight-hover', onHighlight);
    return () => window.removeEventListener('analysis-highlight-hover', onHighlight);
  }, []);

  // Measure target box and auto-scroll CV canvas to keep aligned inline with sidebar
  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace || !highlight) {
      setBox(null);
      lastScrolledKeyRef.current = '';
      return undefined;
    }

    const targetEl = findTargetElement(workspace, highlight);
    if (!targetEl) {
      setBox(null);
      return undefined;
    }

    const updateMeasurement = () => {
      setBox(measureTargetInWorkspace(workspace, targetEl));
    };

    updateMeasurement();

    // Auto-scroll CV canvas cleanly when target changes or sidebar Y shifts significantly
    const key = `${highlight.section}::${highlight.queryText || ''}`;
    if (key !== lastScrolledKeyRef.current) {
      lastScrolledKeyRef.current = key;
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
      }
      scrollTimerRef.current = window.setTimeout(() => {
        const wsRect = workspace.getBoundingClientRect();
        const elRect = targetEl.getBoundingClientRect();
        const elDocTop = workspace.scrollTop + (elRect.top - wsRect.top);
        const maxScroll = Math.max(0, workspace.scrollHeight - workspace.clientHeight);
        const desiredViewportY =
          typeof highlight.sourceClientY === 'number'
            ? Math.min(Math.max(highlight.sourceClientY - wsRect.top, 64), Math.max(96, wsRect.height - 140))
            : wsRect.height * 0.34;
        const nextTop = Math.min(Math.max(0, elDocTop - desiredViewportY), maxScroll);

        if (Math.abs(workspace.scrollTop - nextTop) > 14) {
          const reduced =
            typeof window !== 'undefined' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          workspace.scrollTo({
            top: nextTop,
            behavior: reduced ? 'auto' : 'smooth',
          });
        }
      }, 45);
    }

    let rafId = 0;
    const scheduleMeasure = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        updateMeasurement();
      });
    };

    workspace.addEventListener('scroll', scheduleMeasure, { passive: true });
    window.addEventListener('resize', scheduleMeasure);

    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(targetEl);
    observer.observe(workspace);

    return () => {
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
      }
      if (rafId) window.cancelAnimationFrame(rafId);
      workspace.removeEventListener('scroll', scheduleMeasure);
      window.removeEventListener('resize', scheduleMeasure);
      observer.disconnect();
    };
  }, [highlight, workspaceRef]);

  if (!highlight || !box) return null;

  const palette = SEVERITY_COLORS[highlight.severity] || SEVERITY_COLORS.info;

  return (
    <div
      aria-hidden="true"
      data-analysis-canvas-highlight="true"
      className="pointer-events-none absolute inset-0 overflow-visible z-[45]"
    >
      {/* Faint background tint over matched CV content */}
      <div
        className="absolute rounded-lg transition-all duration-150 ease-out"
        style={{
          top: box.top,
          left: box.left,
          width: box.width,
          height: box.height,
          backgroundColor: palette.bg,
        }}
      />

      {/* Colored Vertical Edge Bar — LEFT side of content */}
      <div
        className="absolute rounded-full transition-all duration-150 ease-out"
        style={{
          top: box.top,
          left: box.left,
          width: 4,
          height: box.height,
          backgroundColor: palette.solid,
          boxShadow: `0 0 12px ${palette.glow}`,
        }}
      />

      {/* Colored Vertical Edge Bar — RIGHT side of content */}
      <div
        className="absolute rounded-full transition-all duration-150 ease-out"
        style={{
          top: box.top,
          left: box.left + box.width - 4,
          width: 4,
          height: box.height,
          backgroundColor: palette.solid,
          boxShadow: `0 0 12px ${palette.glow}`,
        }}
      />

      {/* Mirror crisp page-edge markers aligned horizontally so canvas margins also glow */}
      {Math.abs(box.sheetLeft - box.left) > 12 && (
        <>
          <div
            className="absolute rounded-full transition-all duration-150 ease-out opacity-85"
            style={{
              top: box.top,
              left: box.sheetLeft,
              width: 3,
              height: box.height,
              backgroundColor: palette.solid,
              boxShadow: `0 0 8px ${palette.glow}`,
            }}
          />
          <div
            className="absolute rounded-full transition-all duration-150 ease-out opacity-85"
            style={{
              top: box.top,
              left: box.sheetRight + 1,
              width: 3,
              height: box.height,
              backgroundColor: palette.solid,
              boxShadow: `0 0 8px ${palette.glow}`,
            }}
          />
        </>
      )}

      {/* Subtle section callout pill above the top-left colored edge */}
      {highlight.label && (
        <div
          className="absolute -translate-y-full pb-1 transition-all duration-150 ease-out"
          style={{
            top: Math.max(24, box.top),
            left: box.left,
          }}
        >
          <span
            className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider text-white shadow-md whitespace-nowrap"
            style={{ backgroundColor: palette.badgeBg }}
          >
            {highlight.label}
          </span>
        </div>
      )}
    </div>
  );
};

export default AnalysisHighlightOverlay;
