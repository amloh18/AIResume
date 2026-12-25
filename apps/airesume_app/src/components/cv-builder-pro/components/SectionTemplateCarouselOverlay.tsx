'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Check, ChevronLeft, ChevronRight, Sparkles, X } from 'lucide-react';
import { SNIPPETS, SNIPPET_FAMILIES, ATS_SNIPPETS, TITLE_STYLES } from '../registry';
import { CanvasContext, EditableField } from './CoreUI';
import { getNestedValue } from '../helpers';
import { SnippetPreviewFrame } from './SnippetPreviewFrame';
import { getSnippetStylePreviewData } from '@/lib/templates/canvas-initial-data';

interface ReplacingSnippetContext {
  zoneId: string;
  index: number;
  currentType: string;
  category?: string;
  isAdd?: boolean;
}

interface SectionTemplateCarouselOverlayProps {
  replacingSnippet: ReplacingSnippetContext;
  zones: Record<string, any[]>;
  cvData: any;
  design: any;
  activeTemplate: any;
  isDarkUI: boolean;
  zoom?: number;
  workspaceRef: React.RefObject<HTMLDivElement | null>;
  onSelectSnippet: (snippetId: string) => void;
  onClose: () => void;
  onBackdropClose?: () => void;
}

interface MeasuredBoxes {
  blockTop: number;
  blockLeft: number;
  blockWidth: number;
  blockHeight: number;
  pageLeft: number;
  pageRight: number;
  pageTop: number;
  pageBottom: number;
  overlayWidth: number;
  overlayHeight: number;
}

function isColorDark(hex?: string): boolean {
  if (!hex || hex[0] !== '#') return false;
  const clean = hex.replace('#', '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return (r * 299 + g * 587 + b * 114) / 1000 < 140;
  }
  if (clean.length < 6) return false;
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 < 140;
}

/**
 * Shortest signed circular offset from `activeIndex` to `index` in a ring of `total`.
 */
function circularOffset(index: number, activeIndex: number, total: number): number {
  if (total <= 1) return 0;
  let diff = index - activeIndex;
  const half = total / 2;
  while (diff > half) diff -= total;
  while (diff < -half) diff += total;
  // Break exact half-circle ties deterministically to the right side for even counts
  if (total % 2 === 0 && diff === -half) diff = half;
  return diff;
}

export const SectionTemplateCarouselOverlay: React.FC<SectionTemplateCarouselOverlayProps> = ({
  replacingSnippet,
  zones,
  cvData,
  design,
  activeTemplate,
  isDarkUI,
  zoom,
  workspaceRef,
  onSelectSnippet,
  onClose,
  onBackdropClose,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const pointerStartX = useRef<number | null>(null);
  const [boxes, setBoxes] = useState<MeasuredBoxes | null>(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState('');
  const selectionSeqRef = useRef(0);

  const zoneId = replacingSnippet.zoneId;
  const isSidebar = ['sidebar', 'left', 'right'].includes(zoneId);
  const isDarkSidebar = isSidebar && isColorDark(design?.sidebarBgColor || '#f8fafc');
  const activeBlock = zones?.[zoneId]?.[replacingSnippet.index];
  const blockId: string | undefined = activeBlock?.id;

  const category =
    replacingSnippet.category || SNIPPETS[replacingSnippet.currentType]?.category || 'Section';

  // Determine dominant style family in the document for "Recommended" badges
  const recommendedFamily = useMemo(() => {
    const allTypes = Object.values(zones || {})
      .flat()
      .map((z: any) => z?.type)
      .filter(Boolean);
    const counts: Record<string, number> = {};
    for (const type of allTypes) {
      const suffix = String(type).split('-').slice(1).join('-');
      for (const [family, keywords] of Object.entries(SNIPPET_FAMILIES)) {
        if (keywords.some((k) => String(type).includes(k) || suffix === k.replace('-', ''))) {
          counts[family] = (counts[family] || 0) + 1;
        }
      }
    }
    let dominant: string | null = null;
    let maxCount = 0;
    for (const [family, count] of Object.entries(counts)) {
      if (count > maxCount && count >= 2) {
        maxCount = count;
        dominant = family;
      }
    }
    return dominant;
  }, [zones]);

  // Keep snippet order stable while swiping so cards glide deterministically around the ring
  const snippets = useMemo(() => {
    return Object.values(SNIPPETS).filter((s) => s && s.category === category);
  }, [category]);

  const activeIndex = useMemo(() => {
    const idx = snippets.findIndex((s) => s.id === replacingSnippet.currentType);
    return idx >= 0 ? idx : 0;
  }, [snippets, replacingSnippet.currentType]);

  const activeSnippet = snippets[activeIndex] || SNIPPETS[replacingSnippet.currentType];

  const previewData = useMemo(() => getSnippetStylePreviewData(cvData), [cvData]);

  const SnippetPreviewReadOnly = useMemo(() => {
    const Comp = (props: any) => (
      <EditableField {...props} data={props.data || previewData} readOnly={true} />
    );
    return Comp;
  }, [previewData]);

  const previewContext = useMemo(
    () => ({ cvData: previewData, design, readOnly: true }),
    [previewData, design]
  );

  const styleKey =
    isSidebar && activeTemplate?.sidebarTitleStyle
      ? activeTemplate.sidebarTitleStyle
      : activeTemplate?.titleStyle;
  const TitleRenderer = TITLE_STYLES[styleKey] || TITLE_STYLES['standard'];

  const findActiveBlockElement = useCallback((): HTMLElement | null => {
    const ws = workspaceRef.current;
    if (!ws || !blockId) return null;
    const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(blockId) : blockId;
    return ws.querySelector<HTMLElement>(`[data-block-id="${escaped}"]`);
  }, [workspaceRef, blockId]);

  const measure = useCallback(() => {
    const overlay = overlayRef.current;
    const ws = workspaceRef.current;
    const blockEl = findActiveBlockElement();
    if (!overlay || !ws || !blockEl || !blockEl.isConnected) {
      setBoxes(null);
      return;
    }

    const overlayRect = overlay.getBoundingClientRect();
    const blockRect = blockEl.getBoundingClientRect();
    const pageEl = blockEl.closest('.cv-page') as HTMLElement | null;
    const pageRect = pageEl ? pageEl.getBoundingClientRect() : blockRect;

    const next: MeasuredBoxes = {
      blockTop: blockRect.top - overlayRect.top,
      blockLeft: blockRect.left - overlayRect.left,
      blockWidth: blockRect.width,
      blockHeight: blockRect.height,
      pageLeft: pageRect.left - overlayRect.left,
      pageRight: pageRect.right - overlayRect.left,
      pageTop: pageRect.top - overlayRect.top,
      pageBottom: pageRect.bottom - overlayRect.top,
      overlayWidth: overlayRect.width,
      overlayHeight: overlayRect.height,
    };

    setBoxes((prev) => {
      if (
        prev &&
        Math.abs(prev.blockTop - next.blockTop) < 0.5 &&
        Math.abs(prev.blockLeft - next.blockLeft) < 0.5 &&
        Math.abs(prev.blockWidth - next.blockWidth) < 0.5 &&
        Math.abs(prev.blockHeight - next.blockHeight) < 0.5 &&
        Math.abs(prev.pageLeft - next.pageLeft) < 0.5 &&
        Math.abs(prev.pageRight - next.pageRight) < 0.5 &&
        Math.abs(prev.overlayWidth - next.overlayWidth) < 0.5 &&
        Math.abs(prev.overlayHeight - next.overlayHeight) < 0.5
      ) {
        return prev;
      }
      return next;
    });
  }, [findActiveBlockElement, workspaceRef]);

  useLayoutEffect(() => {
    measure();
    const raf = window.requestAnimationFrame(measure);
    const settle = window.setTimeout(measure, 180);
    const postZoomSettle = window.setTimeout(measure, 360);

    const ws = workspaceRef.current;
    const blockEl = findActiveBlockElement();
    const pageEl = blockEl?.closest('.cv-page') as HTMLElement | null;

    ws?.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    window.addEventListener('cv-canvas-reordered', measure);

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            measure();
          })
        : null;
    if (ro) {
      if (ws) ro.observe(ws);
      if (overlayRef.current) ro.observe(overlayRef.current);
      if (blockEl) ro.observe(blockEl);
      if (pageEl) ro.observe(pageEl);
    }

    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(settle);
      window.clearTimeout(postZoomSettle);
      ws?.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      window.removeEventListener('cv-canvas-reordered', measure);
      ro?.disconnect();
    };
  }, [measure, workspaceRef, findActiveBlockElement, replacingSnippet.currentType, zones, zoom]);

  // Trigger tactile "click-in" settle animation on the placed section inside the document
  const playClickInAnimation = useCallback(
    (dir: 1 | -1) => {
      if (prefersReducedMotion) return;
      window.requestAnimationFrame(() => {
        const blockEl = findActiveBlockElement();
        if (blockEl) {
          const contentEl = blockEl.querySelector<HTMLElement>('.snippet-content');
          const target = contentEl || blockEl;
          if (typeof target.animate === 'function') {
            target.animate(
              [
                { transform: `translateX(${dir * 26}px) scale(0.972)`, opacity: 0.65 },
                { transform: 'translateX(0px) scale(1.012)', opacity: 1, offset: 0.68 },
                { transform: 'translateX(0px) scale(1)', opacity: 1 },
              ],
              { duration: 300, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
            );
          }
        }
        if (frameRef.current && typeof frameRef.current.animate === 'function') {
          frameRef.current.animate(
            [
              { transform: 'scale(0.988)' },
              { transform: 'scale(1.008)', offset: 0.6 },
              { transform: 'scale(1)' },
            ],
            { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          );
        }
        window.requestAnimationFrame(measure);
      });
    },
    [findActiveBlockElement, measure, prefersReducedMotion]
  );

  const selectByIndex = useCallback(
    (nextIndex: number, dir: 1 | -1) => {
      if (snippets.length === 0) return;
      const wrapped = ((nextIndex % snippets.length) + snippets.length) % snippets.length;
      const nextSnippet = snippets[wrapped];
      if (!nextSnippet || nextSnippet.id === replacingSnippet.currentType) return;
      selectionSeqRef.current += 1;
      onSelectSnippet(nextSnippet.id);
      setStatusAnnouncement(`${nextSnippet.name}, ${wrapped + 1} of ${snippets.length}`);
      playClickInAnimation(dir);
    },
    [snippets, replacingSnippet.currentType, onSelectSnippet, playClickInAnimation]
  );

  const handleStep = useCallback(
    (dir: 1 | -1) => {
      selectByIndex(activeIndex + dir, dir);
    },
    [activeIndex, selectByIndex]
  );

  // Keyboard navigation: Left/Right arrows cycle styles, Escape/Enter closes
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleStep(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleStep(1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleStep, onClose]);

  const handlePointerDown = (e: React.PointerEvent) => {
    pointerStartX.current = e.clientX;
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (pointerStartX.current === null) return;
    const dx = e.clientX - pointerStartX.current;
    pointerStartX.current = null;
    if (Math.abs(dx) >= 42) {
      // Swiping left reveals the next card on the right (+1); swiping right reveals previous (-1)
      handleStep(dx < 0 ? 1 : -1);
    }
  };

  const isHeader = category === 'Header';

  // Compute responsive geometry for the flanking overlay cards
  const layout = useMemo(() => {
    if (!boxes) return null;
    const {
      blockTop,
      blockLeft,
      blockWidth,
      blockHeight,
      pageLeft,
      pageRight,
      overlayWidth,
      overlayHeight,
    } = boxes;

    const framePadX = 10;
    const framePadY = 8;
    const frameTop = blockTop - framePadY;
    const frameLeft = blockLeft - framePadX;
    const frameWidth = blockWidth + framePadX * 2;
    const frameHeight = Math.max(48, blockHeight + framePadY * 2);
    const labelInsideTop = frameTop < 42;

    const leftSpace = pageLeft - 12;
    const rightSpace = overlayWidth - pageRight - 12;
    const minSideSpace = Math.min(leftSpace, rightSpace);
    const hasSideSpace = minSideSpace >= 196;

    const rawSideBudget = Math.max(0, minSideSpace - 16);
    const singleInnerWidth = Math.max(195, Math.min(340, Math.floor(rawSideBudget - 46)));
    const twoCardBudget = rawSideBudget - 68;
    const showOuter = snippets.length > 2 && twoCardBudget >= 380;

    const innerCardWidth = showOuter
      ? Math.max(210, Math.min(320, Math.floor(twoCardBudget * 0.58)))
      : singleInnerWidth;
    const outerCardWidth = showOuter
      ? Math.max(160, Math.min(248, Math.floor(twoCardBudget * 0.42)))
      : Math.round(innerCardWidth * 0.78);
    const innerGap = 20;
    const outerGap = 16;

    const previewHeight = isHeader
      ? Math.round(Math.min(185, Math.max(125, innerCardWidth * 0.56)))
      : Math.round(Math.min(250, Math.max(165, innerCardWidth * 0.76)));
    const previewScale = Number(Math.min(0.72, Math.max(0.56, innerCardWidth / 440)).toFixed(2));

    const pageCenterX = (pageLeft + pageRight) / 2;
    const rawCenterY = blockTop + Math.min(blockHeight, 260) / 2;
    const cardHeightEst = previewHeight + 44;
    const carouselCenterY = Math.max(
      cardHeightEst / 2 + 24,
      Math.min(overlayHeight - cardHeightEst / 2 - 24, rawCenterY)
    );

    // Horizontal offsets relative to pageCenterX so every card animates smoothly on the X axis
    const innerOffset = (pageRight - pageLeft) / 2 + innerGap + innerCardWidth / 2;
    const outerOffset =
      (pageRight - pageLeft) / 2 + innerGap + innerCardWidth + outerGap + outerCardWidth / 2;

    const arrowOffset = showOuter
      ? outerOffset + outerCardWidth / 2 + 28
      : innerOffset + innerCardWidth / 2 + 28;

    const holeLeft = Math.max(0, frameLeft);
    const holeTop = Math.max(0, frameTop);
    const holeRight = Math.min(overlayWidth, frameLeft + frameWidth);
    const holeBottom = Math.min(overlayHeight, frameTop + frameHeight);
    const holeWidth = Math.max(0, holeRight - holeLeft);
    const holeHeight = Math.max(0, holeBottom - holeTop);
    const r = Math.min(12, holeWidth / 2, holeHeight / 2);
    const cutoutClipPath =
      holeWidth > 0 && holeHeight > 0 && r > 0
        ? `path(evenodd, "M 0 0 H ${overlayWidth} V ${overlayHeight} H 0 Z M ${holeLeft + r} ${holeTop} H ${holeRight - r} A ${r} ${r} 0 0 1 ${holeRight} ${holeTop + r} V ${holeBottom - r} A ${r} ${r} 0 0 1 ${holeRight - r} ${holeBottom} H ${holeLeft + r} A ${r} ${r} 0 0 1 ${holeLeft} ${holeBottom - r} V ${holeTop + r} A ${r} ${r} 0 0 1 ${holeLeft + r} ${holeTop} Z")`
        : `polygon(evenodd, 0px 0px, 100% 0px, 100% 100%, 0px 100%, 0px 0px, ${holeLeft}px ${holeTop}px, ${holeLeft}px ${holeBottom}px, ${holeRight}px ${holeBottom}px, ${holeRight}px ${holeTop}px, ${holeLeft}px ${holeTop}px)`;

    return {
      frameTop,
      frameLeft,
      frameWidth,
      frameHeight,
      labelInsideTop,
      hasSideSpace,
      showOuter,
      innerCardWidth,
      outerCardWidth,
      pageCenterX,
      carouselCenterY,
      innerOffset,
      outerOffset,
      arrowOffset,
      previewHeight,
      previewScale,
      cutoutClipPath,
    };
  }, [boxes, isHeader, snippets.length]);

  const cardSurface = isDarkUI
    ? 'bg-[#141414]/95 border-white/15 text-gray-100 shadow-[0_16px_40px_rgba(0,0,0,0.55)]'
    : 'bg-white/95 border-black/10 text-gray-900 shadow-[0_16px_40px_rgba(15,23,42,0.16)]';

  const navBtnClass = isDarkUI
    ? 'bg-[#1a1a1a]/95 hover:bg-[#242424] text-gray-100 border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.5)]'
    : 'bg-white/95 hover:bg-gray-50 text-gray-800 border-black/10 shadow-[0_8px_24px_rgba(15,23,42,0.14)]';

  return (
    <div
      ref={overlayRef}
      data-section-carousel-overlay
      role="region"
      aria-roledescription="carousel"
      aria-label={`${category} template styles`}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      className="no-print absolute inset-0 z-[70] pointer-events-none overflow-hidden select-none"
    >
      {/* Polite screen-reader status updates on slide change */}
      <p className="sr-only" role="status" aria-live="polite">
        {statusAnnouncement}
      </p>

      {/* Subtle click-outside backdrop — only intercepts clicks outside the document page & cards */}
      {layout && (
        <>
          <div
            aria-hidden="true"
            onClick={() => (onBackdropClose ? onBackdropClose() : onClose())}
            className={`absolute inset-0 pointer-events-auto transition-opacity duration-200 ${
              isDarkUI ? 'bg-black/45' : 'bg-slate-900/20'
            }`}
            style={{
              // Rounded cutout around the active section; per-section spotlight blur handles the rest
              // so the selected section renders 100% sharp with zero backdrop blur bleed.
              clipPath: layout.cutoutClipPath,
            }}
          />

          {/* Active Section Frame inside the Document (overlay only — zero layout shift) */}
          <div
            ref={frameRef}
            className="absolute pointer-events-none rounded-xl border-2 border-[#84cc16] transition-[top,left,width,height] duration-200 ease-out"
            style={{
              top: layout.frameTop,
              left: layout.frameLeft,
              width: layout.frameWidth,
              height: layout.frameHeight,
              boxShadow: '0 0 0 1px rgba(16,185,129,0.22), 0 14px 34px rgba(132,204,22,0.22)',
            }}
          >
            {/* Centered top style bar ("HEADER STYLE  ✓ Selected: ...") */}
            <div
              data-section-style-bar
              className={`pointer-events-auto absolute left-0 right-0 flex items-center justify-center gap-2 min-w-0 ${
                layout.labelInsideTop ? 'top-1.5 px-2' : '-top-8'
              }`}
            >
              <div
                className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border backdrop-blur-md shadow-md max-w-full ${
                  isDarkUI
                    ? 'bg-[#141414]/95 border-white/15 text-gray-200'
                    : 'bg-white/95 border-black/10 text-gray-800'
                }`}
              >
                <span className="text-[10px] font-black uppercase tracking-widest opacity-70 shrink-0">
                  {category} Style
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#84cc16] text-gray-950 text-[11px] font-bold truncate">
                  <Check size={11} strokeWidth={3} className="shrink-0" />
                  <span className="truncate">Selected: {activeSnippet?.name || replacingSnippet.currentType}</span>
                </span>
                <span className="hidden sm:inline text-[10px] font-semibold opacity-60 tabular-nums shrink-0">
                  {activeIndex + 1}/{snippets.length}
                </span>
              </div>

              {/* Top-right checkmark confirm button */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClose();
                }}
                aria-label="Done choosing style"
                title="Confirm style (Esc)"
                style={{ touchAction: 'manipulation' }}
                className="w-7 h-7 rounded-full bg-[#84cc16] hover:bg-[#95dc2a] text-gray-950 shadow-lg flex items-center justify-center transition-transform hover:scale-105 active:scale-95 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 shrink-0"
              >
                <Check size={14} strokeWidth={3} />
              </button>
            </div>
          </div>

          {/* Flanking Snippet Cards on Both Sides of the Document Section */}
          {layout.hasSideSpace ? (
            <>
              {/* Prev / Next circular buttons flanking the carousel */}
              {snippets.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleStep(-1);
                    }}
                    aria-label="Previous style"
                    title="Previous style (←)"
                    style={{
                      touchAction: 'manipulation',
                      top: layout.carouselCenterY,
                      left: Math.max(28, layout.pageCenterX - layout.arrowOffset),
                      transform: 'translate(-50%, -50%)',
                    }}
                    className={`pointer-events-auto absolute z-[80] w-10 h-10 rounded-full border flex items-center justify-center transition-all hover:scale-105 active:scale-95 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${navBtnClass}`}
                  >
                    <ChevronLeft size={18} />
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleStep(1);
                    }}
                    aria-label="Next style"
                    title="Next style (→)"
                    style={{
                      touchAction: 'manipulation',
                      top: layout.carouselCenterY,
                      left: Math.min(boxes!.overlayWidth - 28, layout.pageCenterX + layout.arrowOffset),
                      transform: 'translate(-50%, -50%)',
                    }}
                    className={`pointer-events-auto absolute z-[80] w-10 h-10 rounded-full border flex items-center justify-center transition-all hover:scale-105 active:scale-95 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${navBtnClass}`}
                  >
                    <ChevronRight size={18} />
                  </button>
                </>
              )}

              {/* Carousel cards positioned around the center document slot */}
              {snippets.map((snippet, idx) => {
                const offset = circularOffset(idx, activeIndex, snippets.length);
                const maxVisible = layout.showOuter ? 2 : 1;

                // Keep off-stage neighbors mounted within maxVisible + 1 so entries/exits glide smoothly
                if (Math.abs(offset) > maxVisible + 1) return null;

                const isCenter = offset === 0;
                const isOuter = Math.abs(offset) >= 2;
                const isHiddenEdge = Math.abs(offset) > maxVisible;

                const targetDistance =
                  Math.abs(offset) <= 1
                    ? layout.innerOffset
                    : layout.outerOffset;

                const targetX =
                  offset === 0
                    ? 0
                    : offset < 0
                    ? -targetDistance
                    : targetDistance;

                const targetScale = isCenter
                  ? 1.04
                  : isOuter
                  ? Number((layout.outerCardWidth / layout.innerCardWidth).toFixed(3))
                  : 1;

                const targetOpacity = isCenter || isHiddenEdge
                  ? 0
                  : isOuter
                  ? 0.76
                  : 0.96;

                const isRecommended =
                  recommendedFamily &&
                  SNIPPET_FAMILIES[recommendedFamily]?.some((k) => snippet.id.includes(k));
                const isATS = ATS_SNIPPETS.includes(snippet.id);

                return (
                  <motion.button
                    key={snippet.id}
                    type="button"
                    role="group"
                    aria-roledescription="slide"
                    aria-label={`${snippet.name} (${idx + 1} of ${snippets.length})`}
                    aria-hidden={isCenter || isHiddenEdge}
                    tabIndex={isCenter || isHiddenEdge ? -1 : 0}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isCenter || isHiddenEdge) return;
                      selectByIndex(idx, offset < 0 ? -1 : 1);
                    }}
                    initial={false}
                    animate={{
                      x: targetX,
                      scale: targetScale,
                      opacity: targetOpacity,
                    }}
                    transition={
                      prefersReducedMotion
                        ? { duration: 0 }
                        : {
                            type: 'spring',
                            stiffness: 340,
                            damping: 30,
                            mass: 0.85,
                          }
                    }
                    whileHover={
                      !isCenter && !isHiddenEdge && !prefersReducedMotion
                        ? { scale: targetScale * 1.03, opacity: 1 }
                        : undefined
                    }
                    style={{
                      touchAction: 'manipulation',
                      width: layout.innerCardWidth,
                      top: layout.carouselCenterY,
                      left: layout.pageCenterX - layout.innerCardWidth / 2,
                      marginTop: -(layout.previewHeight + 36) / 2,
                      zIndex: isCenter ? 60 : isOuter ? 72 : 76,
                      pointerEvents: isCenter || isHiddenEdge ? 'none' : 'auto',
                    }}
                    className={`group absolute rounded-2xl border p-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 cursor-pointer ${cardSurface} hover:border-emerald-500/70`}
                  >
                    <div className="relative rounded-xl overflow-hidden border border-black/8 dark:border-white/10">
                      <CanvasContext.Provider value={previewContext}>
                        <SnippetPreviewFrame
                          scale={layout.previewScale}
                          design={design}
                          height={layout.previewHeight}
                          align={isHeader ? 'center' : 'top'}
                          backgroundColor={isDarkSidebar ? design?.sidebarBgColor : '#ffffff'}
                        >
                          <snippet.render
                            data={previewData}
                            Editable={SnippetPreviewReadOnly}
                            zoneId={isSidebar ? 'sidebar' : 'main'}
                            isNarrow={isSidebar}
                            isDark={isDarkSidebar}
                            design={design}
                            showIcons={design?.showContactIcons ?? true}
                            activeTemplate={activeTemplate}
                            layoutZones={zones}
                            Title={({ titleKey }: any) => {
                              const fallbackTitle =
                                typeof titleKey === 'string'
                                  ? titleKey.charAt(0).toUpperCase() + titleKey.slice(1)
                                  : 'Section';
                              const titleVal =
                                getNestedValue(previewData, `sectionTitles.${titleKey}`) ||
                                fallbackTitle;
                              return (
                                <TitleRenderer
                                  isDark={isDarkSidebar}
                                  showIcons={design?.showHeaderIcons}
                                  titleKey={titleKey}
                                >
                                  <SnippetPreviewReadOnly
                                    path={`sectionTitles.${titleKey}`}
                                    overrideValue={titleVal}
                                    nowrap
                                  />
                                </TitleRenderer>
                              );
                            }}
                            moveEntry={() => {}}
                            deleteEntry={() => {}}
                            readOnly={true}
                          />
                        </SnippetPreviewFrame>
                      </CanvasContext.Provider>

                      {(isRecommended || isATS) && (
                        <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
                          {isRecommended && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/90 text-white text-[8px] font-bold uppercase tracking-wider flex items-center gap-0.5 shadow-sm">
                              <Sparkles size={8} /> Match
                            </span>
                          )}
                          {isATS && (
                            <span className="px-1.5 py-0.5 rounded bg-blue-600/90 text-white text-[8px] font-bold uppercase tracking-wider flex items-center gap-0.5 shadow-sm">
                              <Check size={8} /> ATS
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="mt-2 px-1 flex items-center justify-between gap-1.5">
                      <span className="text-[11px] font-semibold truncate group-hover:text-emerald-500 transition-colors">
                        {snippet.name}
                      </span>
                    </div>
                  </motion.button>
                );
              })}
            </>
          ) : (
            /* Narrow / Zoomed-in Fallback: horizontal scrollable thumbnail cards dock */
            <div
              data-mobile-style-dock="true"
              onClick={(e) => e.stopPropagation()}
              className={`pointer-events-auto absolute bottom-3 left-1/2 -translate-x-1/2 z-[80] w-[calc(100%-20px)] max-w-[520px] rounded-2xl border px-2 py-2 flex items-center gap-1.5 backdrop-blur-md shadow-2xl ${cardSurface}`}
            >
              <button
                type="button"
                onClick={() => handleStep(-1)}
                aria-label="Previous style"
                style={{ touchAction: 'manipulation' }}
                className={`w-8 h-8 rounded-full border flex items-center justify-center shrink-0 cursor-pointer ${navBtnClass}`}
              >
                <ChevronLeft size={15} />
              </button>
              <div
                ref={(el) => {
                  if (!el) return;
                  if (el.dataset.lastIdx === String(activeIndex)) return;
                  el.dataset.lastIdx = String(activeIndex);
                  const activeCard = el.querySelector<HTMLElement>('[data-active-thumb="true"]');
                  if (activeCard) {
                    const targetLeft =
                      activeCard.offsetLeft - el.clientWidth / 2 + activeCard.clientWidth / 2;
                    el.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
                  }
                }}
                className="flex items-stretch gap-2 overflow-x-auto scrollbar-hide px-0.5 py-0.5 flex-1 min-w-0"
              >
                {snippets.map((snippet, idx) => {
                  const isCurrent = idx === activeIndex;
                  return (
                    <button
                      key={snippet.id}
                      type="button"
                      data-active-thumb={isCurrent ? 'true' : undefined}
                      onClick={() => selectByIndex(idx, idx >= activeIndex ? 1 : -1)}
                      style={{ touchAction: 'manipulation' }}
                      className={`w-[128px] shrink-0 rounded-xl overflow-hidden border transition-all text-left flex flex-col cursor-pointer ${
                        isCurrent
                          ? 'border-[#84cc16] ring-2 ring-[#84cc16]/40 shadow-md'
                          : isDarkUI
                          ? 'border-white/10 hover:border-emerald-500/50 opacity-85'
                          : 'border-black/10 hover:border-emerald-500/50 opacity-90'
                      }`}
                    >
                      <div className="w-full overflow-hidden pointer-events-none select-none bg-white">
                        <CanvasContext.Provider value={previewContext}>
                          <SnippetPreviewFrame
                            scale={0.3}
                            design={design}
                            height={isHeader ? 68 : 88}
                            align={isHeader ? 'center' : 'top'}
                            backgroundColor={isDarkSidebar ? design?.sidebarBgColor : '#ffffff'}
                          >
                            <snippet.render
                              data={previewData}
                              Editable={SnippetPreviewReadOnly}
                              zoneId={isSidebar ? 'sidebar' : 'main'}
                              isNarrow={isSidebar}
                              isDark={isDarkSidebar}
                              design={design}
                              showIcons={design?.showContactIcons ?? true}
                              activeTemplate={activeTemplate}
                              layoutZones={zones}
                              Title={({ titleKey }: any) => {
                                const fallbackTitle =
                                  typeof titleKey === 'string'
                                    ? titleKey.charAt(0).toUpperCase() + titleKey.slice(1)
                                    : 'Section';
                                const titleVal =
                                  getNestedValue(previewData, `sectionTitles.${titleKey}`) ||
                                  fallbackTitle;
                                return (
                                  <TitleRenderer
                                    isDark={isDarkSidebar}
                                    showIcons={design?.showHeaderIcons}
                                    titleKey={titleKey}
                                  >
                                    <SnippetPreviewReadOnly
                                      path={`sectionTitles.${titleKey}`}
                                      overrideValue={titleVal}
                                      nowrap
                                    />
                                  </TitleRenderer>
                                );
                              }}
                              moveEntry={() => {}}
                              deleteEntry={() => {}}
                              readOnly={true}
                            />
                          </SnippetPreviewFrame>
                        </CanvasContext.Provider>
                      </div>
                      <div
                        className={`px-2 py-1 text-[10px] truncate w-full border-t ${
                          isCurrent
                            ? 'bg-[#84cc16] text-gray-950 font-bold border-[#84cc16]'
                            : isDarkUI
                            ? 'bg-[#171c13] text-gray-200 font-medium border-white/10'
                            : 'bg-gray-50 text-gray-800 font-medium border-black/10'
                        }`}
                      >
                        {snippet.name}
                      </div>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => handleStep(1)}
                aria-label="Next style"
                style={{ touchAction: 'manipulation' }}
                className={`w-8 h-8 rounded-full border flex items-center justify-center shrink-0 cursor-pointer ${navBtnClass}`}
              >
                <ChevronRight size={15} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close style picker"
                style={{ touchAction: 'manipulation' }}
                className="w-8 h-8 rounded-full flex items-center justify-center opacity-70 hover:opacity-100 shrink-0 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
