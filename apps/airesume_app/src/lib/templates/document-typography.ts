/**
 * Document typography baseline
 * ============================================================================
 * One source of truth for how CV text is *inked* on paper and on screen.
 *
 * Why this exists
 * ---------------
 * A side-by-side comparison of a rendered CV against a reference document
 * showed our copy sitting several steps lighter: body text measured around
 * #7c average ink against ~#3c in the reference, with 1px stems against 2px at
 * the same physical size. Three separate defaults caused it:
 *
 *  1. Colour — body copy used Tailwind slate (`gray-700` = #374151, secondary
 *     `gray-600` = #4b5563, dates `gray-500` = #6b7280). At 13–14px those read
 *     as grey, not black, especially once a PDF viewer rasterises them.
 *  2. Rasterisation — the app sets `-webkit-font-smoothing: antialiased` and
 *     `text-rendering: optimizeSpeed` globally for the UI. Those inherit into
 *     the paper and strip ~10–15% of the stem weight on screen. Paper is not
 *     UI chrome and must not inherit the UI's text rendering.
 *  3. Size — `--cv-base-size` defaulted to 12px (9pt) and the dense single
 *     template shipped 10px (7.5pt). Both are below a comfortable print size.
 *
 * The rules below are deliberately scoped to document surfaces (`.cv-document`,
 * `.cv-page`, `.cv-snapshot-wrapper`), so they never affect the application UI,
 * the editor chrome, or a dark sidebar (whose `!important` white rule has
 * higher specificity and still wins).
 *
 * Templates remain free to choose fonts, accents and layouts; this only fixes
 * the floor for ink, weight and text rendering so every template and snippet
 * is readable by default.
 */

/** The ink scale used for document copy, from strongest to secondary. */
export const DOCUMENT_INK = {
  /** Headings and the name. */
  strong: '#0b1220',
  /** Primary body copy (was #374151). */
  body: '#111827',
  /** Subtitles, companies, dates (was #4b5563). */
  secondary: '#273244',
  /** Muted metadata (was #6b7280). */
  muted: '#3f4a5a',
} as const;

/**
 * Default body size, in the canvas' px unit (1px = 1/96in). 13.5px ≈ 10.1pt —
 * the smallest size that still renders with 2px stems at normal PDF zoom.
 * Used only as a default/fallback: a document that already stores its own
 * size keeps it, so editor, preview and PDF stay WYSIWYG.
 */
export const DOCUMENT_MIN_BASE_FONT_SIZE = 13.5;

/**
 * Scoped CSS shared by the canvas, the snapshot/thumbnail renderer, the
 * read-only overlay and the snippet previews. Also travels into the vector PDF
 * export, because that export copies every inline `<style>` from the live page.
 */
export const DOCUMENT_TYPOGRAPHY_CSS = `
  /* Static Inter faces, self-hosted. Google Fonts serves Inter as a variable
     font; Chrome cannot subset a variable font into a PDF and falls back to
     Type 3 glyph drawings, which is why printed CVs looked softer than the
     editor. Static per-weight files embed as CID TrueType instead. */
  @font-face {
    font-family: 'Inter';
    font-style: normal;
    font-weight: 400;
    font-display: swap;
    src: url('/fonts/inter/inter-latin-400-normal.woff2') format('woff2');
  }
  @font-face {
    font-family: 'Inter';
    font-style: normal;
    font-weight: 500;
    font-display: swap;
    src: url('/fonts/inter/inter-latin-500-normal.woff2') format('woff2');
  }
  @font-face {
    font-family: 'Inter';
    font-style: normal;
    font-weight: 600;
    font-display: swap;
    src: url('/fonts/inter/inter-latin-600-normal.woff2') format('woff2');
  }
  @font-face {
    font-family: 'Inter';
    font-style: normal;
    font-weight: 700;
    font-display: swap;
    src: url('/fonts/inter/inter-latin-700-normal.woff2') format('woff2');
  }

  /* Paper, not chrome: reset the UI's thinning text rendering. */
  .cv-document,
  .cv-page,
  .cv-overlay-document,
  .cover-letter-document,
  .cv-snapshot-wrapper .cv-document {
    color: ${DOCUMENT_INK.body};
    -webkit-font-smoothing: auto;
    -moz-osx-font-smoothing: auto;
    text-rendering: optimizeLegibility;
    font-kerning: normal;
    font-variant-ligatures: common-ligatures;
  }

  /* Readable ink scale. These override Tailwind's slate utilities inside the
     document only; dark sidebars keep their own white-on-dark rule. */
  .cv-document .text-gray-900,
  .cv-snapshot-wrapper .cv-document .text-gray-900 {
    color: ${DOCUMENT_INK.strong} !important;
  }
  .cv-document .text-gray-800,
  .cv-snapshot-wrapper .cv-document .text-gray-800 {
    color: ${DOCUMENT_INK.body} !important;
  }
  .cv-document .text-gray-700,
  .cv-snapshot-wrapper .cv-document .text-gray-700 {
    color: ${DOCUMENT_INK.body} !important;
  }
  .cv-document .text-gray-600,
  .cv-snapshot-wrapper .cv-document .text-gray-600 {
    color: ${DOCUMENT_INK.secondary} !important;
  }
  .cv-document .text-gray-500,
  .cv-snapshot-wrapper .cv-document .text-gray-500 {
    color: ${DOCUMENT_INK.muted} !important;
  }

  /* Body copy at 500. At 13–14px a 400-weight geometric sans (Inter, the
     default) rasterises to 1px stems and reads grey; 500 restores 2px stems
     at the same line height. This is the single biggest legibility gain after
     the ink change. Font families without a 500 face (Lato, Playfair, Arial)
     fall back to 400 automatically, so their look is unchanged. */
  .cv-document .cv-body,
  .cv-snapshot-wrapper .cv-document .cv-body {
    font-weight: 500;
  }

  /* Small metadata (dates, contact line) is where thin type disappears first;
     a touch of tracking keeps it legible at 0.85× the base size. */
  .cv-document .cv-contact,
  .cv-document .cv-date,
  .cv-snapshot-wrapper .cv-document .cv-contact,
  .cv-snapshot-wrapper .cv-document .cv-date {
    letter-spacing: 0.01em;
  }
`;
