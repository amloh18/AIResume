'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import MoriAssistantIcon from '@/components/mori/MoriAssistantIcon';
import { moriChatStore } from '@/lib/stores/moriChatStore';

export type MoriDocument = 'cv' | 'cover-letter';

/** A section inside the CV, or the document as a whole. */
type Scope = 'section' | 'document';

interface Anchor {
  /** The element the menu is pinned to (a section, the page, or the letter). */
  el: HTMLElement;
  blockId?: string;
  /** Section category as the AI layer knows it (data-json-section), or the document. */
  path: string;
  title: string;
  text: string;
  scope: Scope;
}

interface MoriSelectionBarProps {
  document: MoriDocument;
  /** Renders nothing while the docked conversation panel is open. */
  enabled: boolean;
  /** When a sidebar/utility panel is open, suggestion chips are hidden while the AI chat bar stays visible. */
  isSidebarOpen?: boolean;
  /**
   * Opens the conversation in the utility panel — the one and only chat host.
   * Called after `send` queues the prompt, so the panel's chat drains it the
   * moment it becomes visible. Used for both documents (the CV routes to Mori,
   * the letter to its own chat engine in the same panel slot).
   */
  onOpenChat: () => void;
}

type Suggestion = { label: string; prompt: string };

/* ── Section-scoped chips ────────────────────────────────────────────────── */
const SECTION_SUGGESTIONS: Suggestion[] = [
  { label: 'Improve this section', prompt: 'Rewrite this section to be stronger and more specific, using only facts already present in my CV.' },
  { label: 'Make it shorter', prompt: 'Make this section shorter and more direct, without dropping any factual detail.' },
  { label: 'Add measurable impact', prompt: 'Make the impact in this section more concrete and quantifiable, without inventing any numbers or claims.' },
  { label: 'More…', prompt: 'What would you improve in this section?' },
];

/* An empty/stub section must never be handed to the model as "rewrite this" —
   with no facts to work from it will invent them. */
const EMPTY_SECTION_SUGGESTIONS: Suggestion[] = [
  { label: 'Write this section', prompt: 'Draft this section using only the facts already present in my CV. Ask me for anything that is missing instead of inventing it.' },
  { label: 'What should go here?', prompt: 'What should this section contain for this kind of CV, using only facts I already have?' },
];

/* ── Document-scoped chips ───────────────────────────────────────────────────
 * A whole-document request is not "this section, but bigger". These are the
 * jobs someone actually has for a finished CV, so they never name a section. */
const DOCUMENT_SUGGESTIONS: Record<MoriDocument, Suggestion[]> = {
  cv: [
    { label: 'Make this CV better', prompt: 'Improve my whole CV: tighten the language, strengthen the impact and keep every fact accurate.' },
    { label: 'Align to the job description', prompt: 'Align my whole CV with the target job description, emphasising the experience that matches it.' },
    { label: 'Improve bullets in every section', prompt: 'Rewrite the bullet points in every section with stronger action verbs and concrete outcomes.' },
    { label: 'Tighten the whole CV', prompt: 'Make my whole CV shorter and more direct without dropping any factual detail.' },
  ],
  'cover-letter': [
    { label: 'Improve tone', prompt: 'Improve the overall tone of this cover letter to be professional, confident and personal.' },
    { label: 'Align with the job', prompt: 'Align this cover letter with the core requirements of the job description.' },
    { label: 'Make it shorter', prompt: 'Shorten and tighten this cover letter while keeping the substance.' },
    { label: 'Sharpen the opening', prompt: 'Rewrite the opening paragraph so it earns attention in the first sentence.' },
  ],
};

const MIN_SECTION_CHARS = 40;

/** The single prompt the search bar shows, whichever target it is aimed at. */
const ASK_PLACEHOLDER = 'ASK Mori AI for adjustments';

/* ── Geometry ─────────────────────────────────────────────────────────────── */
const MARGIN = 12;
/** Gap between the target, the search bar, the chips and the conversation. */
const GAP = 6;
const BAR_W = 340;
const BAR_H = 44;
const CHIP_H = 28;
const CHIP_GAP = 6;
/** The widest a suggestion pill may grow before it truncates. */
const CHIP_MAX_W = 240;
/** Floor for the stack when the sheet overflows the canvas and there is no room
 *  to its right at all — see the horizontal placement note in the component. */
const CHIP_MIN_W = 132;
/** How much of a section / the document to hand the model as context. */
const SECTION_CHARS = 600;
const DOCUMENT_CHARS = 2000;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

/* ── App-theme surfaces ────────────────────────────────────────────────────
 * These three panes used to be `bg-white/70 backdrop-blur-xl`. Over the
 * editor's warm-grey workspace a 70%-white wash resolves to flat grey, so the
 * pills read as DISABLED controls rather than as live suggestions — the
 * "looks greyed out" report. They now use the same surface language as every
 * other floating control in the editor (TOOLRAIL_SURFACE in
 * cv-builder-pro/components/CoreUI): a near-opaque white pane in light mode,
 * the editor's dark olive in dark mode, and the brand emerald reserved for the
 * interactive accents. */
const SURFACE =
  'rounded-2xl border border-gray-200/80 dark:border-white/10 bg-white/95 dark:bg-[#141414]/95 backdrop-blur-md shadow-2xl shadow-black/15 dark:shadow-black/50';
const CHIP_SURFACE =
  'border border-gray-200/80 dark:border-white/10 bg-white/95 dark:bg-[#141414]/95 backdrop-blur-md shadow-lg shadow-black/15 dark:shadow-black/40 text-gray-700 dark:text-gray-200 hover:border-emerald-500 hover:bg-emerald-500 hover:text-white';

const flatten = (el: HTMLElement, max: number) =>
  (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Points the chat engine at a target over the existing window contract. The
 * prompt itself goes through `moriChatStore.queuePrompt`, so the chat receives
 * it whenever it mounts — not only when a conversation is already on screen.
 */
const dispatchToMoriTarget = (path: string, text: string) => {
  window.dispatchEvent(new CustomEvent('mori-cv-selection', { detail: { path, text } }));
};

/**
 * The editor's AI entry point, opened by the merged top rail's AI pill (or, for
 * the whole document, by a click on the paper outside any section).
 *
 * It used to be hover-driven: a `mousemove` listener opened it for whatever
 * section the pointer happened to cross, so the suggestions trailed the cursor
 * around the page. It is now explicitly triggered — `mori-open-section-menu`
 * (detail: blockId) from the rail, `mori-open-document-menu` for the whole CV —
 * and dismissed by Escape, a click outside, or by opening the chat.
 *
 * Targeting is SECTION- or PAGE-level by product rule. Both entry points resolve
 * through `closest('[data-block-id]')`, and the field- and entry-level
 * `mori-cv-selection` dispatches that used to exist were removed, so the chat can
 * never be pointed at a single bullet or field.
 *
 * Two shapes, one component:
 *
 *   SECTION  the search bar is centred on the section and sits OUTSIDE it. The
 *            suggestion chips ride in the canvas GUTTER beside the bar rather
 *            than under it, so they never cover the page (see the horizontal
 *            note further down). The conversation opens on the far side of the
 *            bar from the section, so the section is never covered by its own
 *            chat.
 *
 *   DOCUMENT the bar is pinned to the bottom centre of the canvas area, with
 *            the chips in the gutter beside it, and the conversation grows
 *            upward from the bar.
 *
 * Prompts never open a second chat surface here. The bar used to grow into its
 * own inline conversation, which meant the canvas could show a live chat while
 * the editor's AI panel showed another. Now every prompt is queued into the ONE
 * chat (lib/stores/moriChatStore) and the caller opens the AI panel to show it,
 * so there is a single conversation whatever the entry point.
 */
const MoriSelectionBar: React.FC<MoriSelectionBarProps> = ({ document: doc, enabled, isSidebarOpen = false, onOpenChat }) => {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  /** The canvas area — the frame the whole-document bar is centred in. */
  const [canvasRect, setCanvasRect] = useState<DOMRect | null>(null);
  /**
   * The paper itself. Only used to find the GUTTER: the space between the
   * sheet's right edge and the canvas workspace's right edge is the one strip
   * of screen that is guaranteed to be "outside the CV".
   */
  const [sheetRect, setSheetRect] = useState<DOMRect | null>(null);
  /** The bottom page controls container — used to align the full-CV bar inline with controls. */
  const [controlsRect, setControlsRect] = useState<DOMRect | null>(null);
  const [isCarouselOpen, setIsCarouselOpen] = useState(false);
  const [value, setValue] = useState('');

  /** The suggestion-pill stack. */
  const barRef = useRef<HTMLDivElement | null>(null);
  /**
   * The search bar. It is a SIBLING of the chip stack (two separately-positioned
   * `fixed` boxes), so the outside-click guard has to know about both —
   * otherwise clicking into the input would read as a click outside and dismiss
   * the menu.
   */
  const askBarRef = useRef<HTMLFormElement | null>(null);
  /**
   * When the menu was opened. The whole-CV menu is opened *by* the same
   * `pointerdown` that the outside-click handler below reacts to (the canvas
   * engine dispatches `mori-open-document-menu` during that event), so without
   * this guard the handler would close the menu in the same tick it appeared.
   */
  const openedAtRef = useRef(0);

  const readSection = useCallback((el: HTMLElement): Anchor | null => {
    // The letter is one document rather than a stack of sections, so the whole
    // page is the target and the suggestions act on the letter body.
    if (doc === 'cover-letter') {
      const page = el.closest('.cover-letter-document') as HTMLElement | null;
      if (!page) return null;
      return { el: page, path: 'coverLetter', title: 'this cover letter', text: flatten(page, SECTION_CHARS), scope: 'section' };
    }

    const block = el.closest('[data-block-id]') as HTMLElement | null;
    if (!block) return null;

    // Prefer the section's own heading as the human label, and its JSON category
    // as the path the AI layer understands.
    const heading = block.querySelector('h1, h2, h3, h4');
    const title = (heading?.textContent || '').trim().slice(0, 60);
    const blockId = block.getAttribute('data-block-id') || undefined;

    return {
      el: block,
      blockId,
      path: block.getAttribute('data-json-section') || 'cv',
      title: title || 'this section',
      text: flatten(block, SECTION_CHARS),
      scope: 'section',
    };
  }, [doc]);

  /** The whole document — what a click on the paper outside any section targets. */
  const readDocument = useCallback((): Anchor | null => {
    if (doc === 'cover-letter') {
      const page = document.querySelector('.cover-letter-document') as HTMLElement | null;
      if (!page) return null;
      return { el: page, path: 'coverLetter', title: 'this cover letter', text: flatten(page, DOCUMENT_CHARS), scope: 'document' };
    }
    // `.cv-document-wrapper` holds every page; `.cv-page` alone is only page one.
    const page = (document.querySelector('.cv-document-wrapper') || document.querySelector('.cv-page')) as HTMLElement | null;
    if (!page) return null;
    return { el: page, path: 'cv', title: 'your whole CV', text: flatten(page, DOCUMENT_CHARS), scope: 'document' };
  }, [doc]);

  // Opening, dismissing and switching targets.
  useEffect(() => {
    if (!enabled) {
      setAnchor(null);
      /*
       * The AI panel already owns the chat, so this bar withdraws — but the
       * canvas pills still name a target. Forward it to the panel's chat instead
       * of doing nothing: clicking "AI" on a section then reads as "focus the
       * chat on this section", and no second menu/input appears.
       */
      const targetFromBlock = (blockId?: string) => {
        if (!blockId) return;
        const block = document.querySelector(`[data-block-id="${CSS.escape(blockId)}"]`) as HTMLElement | null;
        if (!block) return;
        const resolved = readSection(block);
        if (resolved) dispatchToMoriTarget(resolved.path, resolved.text);
      };
      const onTargetSection = (e: Event) =>
        targetFromBlock((e as CustomEvent).detail?.blockId as string | undefined);
      const onTargetDocument = () => {
        const resolved = readDocument();
        if (resolved) dispatchToMoriTarget(resolved.path, resolved.text);
      };

      window.addEventListener('mori-open-section-menu', onTargetSection as EventListener);
      window.addEventListener('mori-open-document-menu', onTargetDocument);
      return () => {
        window.removeEventListener('mori-open-section-menu', onTargetSection as EventListener);
        window.removeEventListener('mori-open-document-menu', onTargetDocument);
      };
    }

    const onOpenSection = (e: Event) => {
      const blockId = (e as CustomEvent).detail?.blockId as string | undefined;
      if (!blockId) return;
      const block = document.querySelector(`[data-block-id="${CSS.escape(blockId)}"]`) as HTMLElement | null;
      if (!block) return;
      openedAtRef.current = Date.now();
      setValue('');
      setAnchor(readSection(block));
    };

    const onOpenDocument = () => {
      openedAtRef.current = Date.now();
      setValue('');
      setAnchor(readDocument());
    };

    const onClose = () => setAnchor(null);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAnchor(null);
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      // The click that opened this menu is still in flight — see openedAtRef.
      if (Date.now() - openedAtRef.current < 250) return;
      // Interacting with the bar itself, chips, conversation, section controls or
      // inside the focused section must keep the bottom AI nav bar active.
      if (barRef.current?.contains(target)) return;
      if (askBarRef.current?.contains(target)) return;
      if (target.closest('[data-section-rail]')) return;
      if (target.closest('[data-canvas-toolrail]')) return;
      if (target.closest('.entry-controls')) return;
      if (target.closest('[data-mori-selection-bar]')) return;
      if (target.closest('[data-mori-ask-bar]')) return;
      if (anchor?.el?.contains(target) || target.closest('[data-block-id]')) return;
      setAnchor(null);
    };

    window.addEventListener('mori-open-section-menu', onOpenSection as EventListener);
    window.addEventListener('mori-open-document-menu', onOpenDocument);
    window.addEventListener('mori-close-menus', onClose);
    window.addEventListener('set-builder-sidebar', (e: any) => { if (e.detail) setAnchor(null); });
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('mori-open-section-menu', onOpenSection as EventListener);
      window.removeEventListener('mori-open-document-menu', onOpenDocument);
      window.removeEventListener('mori-close-menus', onClose);
      window.removeEventListener('set-builder-sidebar', (e: any) => { if (e.detail) setAnchor(null); });
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [enabled, readSection, readDocument]);

  // The menu is `fixed`, so its position has to be re-measured whenever the
  // canvas scrolls, the window resizes, or the anchor is unmounted by an edit.
  useEffect(() => {
    if (!anchor) {
      setRect(null);
      setCanvasRect(null);
      setSheetRect(null);
      setControlsRect(null);
      return undefined;
    }
    const measure = () => {
      if (anchor.scope === 'section' && anchor.blockId) {
        const fresh = document.querySelector(`[data-block-id="${CSS.escape(anchor.blockId)}"]`) as HTMLElement | null;
        if (fresh && fresh.isConnected) {
          anchor.el = fresh;
        } else if (!anchor.el.isConnected) {
          setAnchor(null);
          return;
        }
      } else if (!anchor.el.isConnected) {
        setAnchor(null);
        return;
      }
      setRect(anchor.el.getBoundingClientRect());
      const workspace = document.querySelector('[data-cv-workspace]') as HTMLElement | null;
      setCanvasRect(workspace ? workspace.getBoundingClientRect() : null);
      // The paper. `.cv-document-wrapper` holds every page; `.cv-page` alone is
      // only page one; the letter uses its own root. Any of them answers the
      // one question this needs: where does the sheet end on the right?
      const sheet = (
        document.querySelector('#cv-document-root .cv-document-wrapper')
        || document.querySelector('#cv-document-root .cv-page')
        || document.querySelector('.cover-letter-document')
      ) as HTMLElement | null;
      setSheetRect(sheet ? sheet.getBoundingClientRect() : null);
      const pageControls = document.querySelector('[data-canvas-page-controls]') as HTMLElement | null;
      setControlsRect(pageControls ? pageControls.getBoundingClientRect() : null);
      setIsCarouselOpen(Boolean(document.querySelector('[data-section-carousel-overlay]')));
    };
    measure();

    const onCanvasReordered = () => {
      measure();
      window.requestAnimationFrame(measure);
      window.setTimeout(measure, 120);
      window.setTimeout(measure, 280);
    };
    window.addEventListener('cv-canvas-reordered', onCanvasReordered);
    window.addEventListener('mori-remeasure', onCanvasReordered);

    const workspaceEl = document.querySelector('[data-cv-workspace]') as HTMLElement | null;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) {
      if (anchor.el) ro.observe(anchor.el);
      if (workspaceEl) ro.observe(workspaceEl);
    }

    const zoomLayer = document.querySelector('[data-cv-zoom-layer]');
    const mo = zoomLayer && typeof MutationObserver !== 'undefined' ? new MutationObserver(measure) : null;
    if (mo && zoomLayer) mo.observe(zoomLayer, { attributes: true, attributeFilter: ['style'] });

    const scrollContainers = document.querySelectorAll('.overflow-auto');
    scrollContainers.forEach(c => c.addEventListener('scroll', measure, { passive: true }));
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('cv-canvas-reordered', onCanvasReordered);
      window.removeEventListener('mori-remeasure', onCanvasReordered);
      ro?.disconnect();
      mo?.disconnect();
      scrollContainers.forEach(c => c.removeEventListener('scroll', measure));
      window.removeEventListener('resize', measure);
    };
  }, [anchor]);

  const send = useCallback(
    (prompt: string) => {
      const text = prompt.trim();
      if (!text || !anchor) return;
      setValue('');

      // Queue the prompt on the shared chat session and open the AI panel.
      // Queueing (rather than dispatching straight at the chat) is what makes
      // this independent of who mounts first: the panel's chat drains the queue
      // when it appears, so the prompt is never lost to a timing race and no
      // second, inline conversation has to be created to receive it.
      moriChatStore.queuePrompt({
        prompt: text,
        selection: { path: anchor.path, text: anchor.text },
      });
      dispatchToMoriTarget(anchor.path, anchor.text);
      onOpenChat();
      setAnchor(null);
    },
    [anchor, onOpenChat]
  );

  if (!enabled || !anchor || !rect) return null;

  const isDocument = anchor.scope === 'document';
  const isStubSection = doc === 'cv' && !isDocument && anchor.text.length < MIN_SECTION_CHARS;

  const suggestions = isDocument
    ? DOCUMENT_SUGGESTIONS[doc]
    : isStubSection
      ? [...EMPTY_SECTION_SUGGESTIONS, ...SECTION_SUGGESTIONS.slice(-1)]
      : SECTION_SUGGESTIONS;

  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 900;

  const barW = Math.min(BAR_W, viewportW - 2 * MARGIN);
  const chipsHeight = suggestions.length * CHIP_H + Math.max(0, suggestions.length - 1) * CHIP_GAP;

  /* ── Horizontal: the bar and the conversation are centred on the target's own
     centre line, so the whole group reads as belonging to that section rather
     than floating in a corner of the viewport. ───────────────────────────── */
  const targetCentre = isDocument
    ? (canvasRect ? canvasRect.left + canvasRect.right : viewportW) / 2
    : rect.left + rect.width / 2;

  let barLeft = clamp(
    targetCentre - barW / 2,
    MARGIN,
    Math.max(MARGIN, viewportW - MARGIN - barW)
  );
  if (isDocument && controlsRect && controlsRect.left > MARGIN + barW) {
    if (barLeft + barW + GAP > controlsRect.left) {
      barLeft = Math.max(MARGIN, controlsRect.left - GAP - barW);
    }
  }
  /* ── Horizontal: hug the PAPER, not the window ─────────────────────────────
   * They used to be centred on the same axis as the bar, which stacked the whole
   * suggestion column on top of the CV's own text — the section you were asking
   * about was half covered by the list of things you could ask. They were then
   * moved into the gutter but right-aligned against the WORKSPACE edge, which
   * parked them at the far side of the canvas with a wide dead gap between them
   * and the document they act on.
   *
   * They are now anchored to the SECTION's own page: the stack's LEFT edge starts
   * one GAP outside the sheet, so the chips read as belonging to the section they
   * apply to while still sitting entirely off the paper. `items-start` keeps every
   * pill's left edge on that line, so the stack grows to the right as a column.
   *
   * ⚠️ This degrades, it does not fail. At high zoom the sheet is wider than the
   * workspace, so there is no room to the right and the stack is floored at
   * CHIP_MIN_W and overflows the canvas edge. That is unavoidable — no screen
   * position is outside a page that overflows its own viewport. */
  const chipRightLimit = (canvasRect ? canvasRect.right : viewportW) - MARGIN;
  const rawChipsLeft = sheetRect
    ? sheetRect.right + GAP
    : chipRightLimit - CHIP_MAX_W;
  const gutterAvailable = sheetRect ? chipRightLimit - (sheetRect.right + GAP) : 0;
  const placeChipsBelowBar = isCarouselOpen || !sheetRect || gutterAvailable < 185;
  const chipsLeft = Math.max(MARGIN, Math.min(rawChipsLeft, viewportW - MARGIN - CHIP_MIN_W));
  const chipStackW = Math.min(CHIP_MAX_W, Math.max(CHIP_MIN_W, chipRightLimit - chipsLeft));

  /* ── Vertical ──────────────────────────────────────────────────────────────
   * Only the bar has to be placed now: the conversation lives in the editor's
   * AI panel, so nothing has to be reserved beside the target for it. */
  const mobileDockEl = typeof document !== 'undefined'
    ? (document.querySelector('[data-mobile-style-dock]') as HTMLElement | null)
    : null;
  const mobileDockRect = mobileDockEl && mobileDockEl.offsetHeight > 0
    ? mobileDockEl.getBoundingClientRect()
    : null;
  const bottomBoundary = Math.min(
    viewportH - MARGIN,
    mobileDockRect ? mobileDockRect.top - GAP : viewportH - MARGIN,
    !isDocument && controlsRect && controlsRect.height > 0 && controlsRect.top > rect.top
      ? controlsRect.top - GAP
      : viewportH - MARGIN
  );

  let barTop: number;
  let placedAboveSection = false;

  if (isDocument) {
    /* Pinned inline with the bottom page controls. */
    if (controlsRect && controlsRect.height > 0) {
      barTop = Math.min(
        controlsRect.top + (controlsRect.height - BAR_H) / 2,
        Math.max(MARGIN, viewportH - MARGIN - BAR_H)
      );
    } else {
      const frame = canvasRect;
      const bottom = frame ? frame.bottom : viewportH;
      barTop = clamp(bottom - MARGIN - BAR_H, MARGIN, Math.max(MARGIN, viewportH - MARGIN - BAR_H));
    }
  } else {
    /* Outside the section, centred on it. Prefer BELOW close to the section edge.
       Above is the fallback when below collides with the viewport bottom or bottom dock.
       When placed ABOVE, offset so the top format rail (CanvasToolRail) remains
       completely visible. */
    const toolrailEl = typeof document !== 'undefined'
      ? (document.querySelector('[data-canvas-toolrail]') as HTMLElement | null)
      : null;
    const isToolrailVisible = toolrailEl && !toolrailEl.classList.contains('invisible') && toolrailEl.offsetHeight > 0;
    const toolrailRect = isToolrailVisible ? toolrailEl.getBoundingClientRect() : null;
    const toolrailOffset = 48; // 36px bar height + 6px gap + 6px breather
    const effectiveTopAnchor = (toolrailRect && toolrailRect.top < rect.top && toolrailRect.bottom <= rect.top + 10)
      ? toolrailRect.top
      : rect.top - toolrailOffset;

    const maxBarTop = Math.max(MARGIN, bottomBoundary - BAR_H);
    const roomBelow = bottomBoundary - rect.bottom;
    const roomAbove = effectiveTopAnchor - MARGIN;
    const belowFits = roomBelow >= BAR_H + GAP;
    const aboveFits = roomAbove >= BAR_H + GAP;
    const placeBelow = belowFits || !aboveFits;

    if (placeBelow) {
      barTop = clamp(rect.bottom + GAP, MARGIN, maxBarTop);
    } else {
      placedAboveSection = true;
      barTop = clamp(effectiveTopAnchor - GAP - BAR_H, MARGIN, maxBarTop);
    }
  }

  /** The chips ride beside the bar in the right gutter when there is room,
      and sit centered directly below the AI text box on tight layouts or when
      the section style carousel is open. If there is no vertical room without
      colliding with the section, bottom controls/dock, or viewport edge, hide them. */
  const chipTop = isDocument
    ? clamp(
        (viewportH - chipsHeight) / 2,
        MARGIN,
        Math.max(MARGIN, viewportH - MARGIN - chipsHeight)
      )
    : clamp(
        barTop,
        MARGIN,
        Math.max(MARGIN, viewportH - MARGIN - chipsHeight)
      );

  const barCenter = barLeft + barW / 2;
  const maxBelowW = Math.min(
    Math.max(barW + 100, 440),
    Math.max(barW, (canvasRect ? canvasRect.width - 2 * MARGIN : viewportW - 2 * MARGIN))
  );
  const belowChipsLeft = clamp(
    barCenter - maxBelowW / 2,
    MARGIN,
    Math.max(MARGIN, viewportW - MARGIN - maxBelowW)
  );
  const belowChipsTop = barTop + BAR_H + 6;
  const belowChipsClearTop = !placedAboveSection || belowChipsTop + CHIP_H + 4 <= rect.top;
  const belowChipsClearBottom = belowChipsTop + CHIP_H <= bottomBoundary;
  const showChips = !isSidebarOpen && (
    placeChipsBelowBar
      ? belowChipsClearTop && belowChipsClearBottom
      : viewportH - 2 * MARGIN >= chipsHeight
  );

  return (
    <>
      {/* Suggestion chips — centered directly below the AI text box on tight
          layouts or when the section style overlay is active, otherwise in the
          right canvas gutter beside the sheet. */}
      {showChips && (
        placeChipsBelowBar ? (
          <div
            ref={barRef}
            data-mori-selection-bar
            className="fixed z-[190] flex flex-wrap items-center justify-center gap-1.5 no-print"
            style={{ top: belowChipsTop, left: belowChipsLeft, width: maxBelowW }}
          >
            {suggestions.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => send(s.prompt)}
                style={{ height: CHIP_H, maxWidth: CHIP_MAX_W }}
                className={`truncate rounded-full px-3.5 text-xs font-semibold transition-colors duration-150 ${CHIP_SURFACE}`}
              >
                {s.label}
              </button>
            ))}
          </div>
        ) : (
          <div
            ref={barRef}
            data-mori-selection-bar
            className="fixed z-[190] flex flex-col items-start no-print"
            style={{ top: chipTop, left: chipsLeft, width: chipStackW, gap: CHIP_GAP }}
          >
            {suggestions.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => send(s.prompt)}
                style={{ height: CHIP_H, maxWidth: CHIP_MAX_W }}
                className={`truncate rounded-full px-3.5 text-xs font-semibold transition-colors duration-150 ${CHIP_SURFACE}`}
              >
                {s.label}
              </button>
            ))}
          </div>
        )
      )}

      {/* The search bar — centred on the target and, for a section, sitting
          outside it. This is the only input in the inline flow. */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(value);
        }}
        ref={askBarRef}
        data-mori-ask-bar
        className={`fixed z-[190] flex items-center gap-2 rounded-2xl pl-3.5 pr-1.5 py-1.5 no-print ${SURFACE}`}
        style={{ top: barTop, left: barLeft, width: barW, height: BAR_H }}
      >
        <MoriAssistantIcon size={14} className="shrink-0 text-emerald-500 dark:text-emerald-400" />
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={ASK_PLACEHOLDER}
          aria-label={`ASK Mori AI for adjustments to ${anchor.title}`}
          className="min-w-0 flex-1 bg-transparent text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none dark:text-gray-100 dark:placeholder:text-gray-500"
        />
        <button
          type="submit"
          disabled={!value.trim()}
          className="shrink-0 rounded-xl p-1.5 bg-[#013f2e] dark:bg-emerald-600 text-white shadow-sm transition-all hover:bg-[#02523c] dark:hover:bg-emerald-500 disabled:bg-transparent disabled:text-gray-400 disabled:shadow-none dark:disabled:text-gray-600 cursor-pointer"
          aria-label="Send"
        >
          <ChevronRight size={15} />
        </button>
      </form>
    </>
  );
};

export default MoriSelectionBar;
