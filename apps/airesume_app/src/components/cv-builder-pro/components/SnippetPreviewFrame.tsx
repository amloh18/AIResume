'use client';

import React, { useLayoutEffect, useRef, useState } from 'react';
import { DOCUMENT_MIN_BASE_FONT_SIZE, DOCUMENT_TYPOGRAPHY_CSS } from '@/lib/templates/document-typography';

/**
 * The white "sheet" a snippet style is previewed on.
 *
 * Two sizing modes:
 *
 *   measured (default)  the frame grows to whatever the snippet rendered — right for a
 *                       single large thumbnail where size itself is information.
 *   fixed (`height`)    the frame is exactly that tall and the sheet clips. This is what a
 *                       picker grid needs: every card the same height, so the two columns
 *                       line up and the reader compares STYLES instead of comparing how
 *                       much of their data each variant happened to fit. The content is
 *                       clipped at the sheet edge rather than squeezed, so the preview
 *                       still shows the real typography.
 *
 * `align` only matters in fixed mode: a short snippet (a header, one language) is centred
 * in the sheet instead of hugging the top edge with a large empty area under it.
 */
export const SnippetPreviewFrame = ({
  children,
  scale = 0.44,
  design,
  height,
  align = 'top',
  backgroundColor,
}: {
  children: React.ReactNode;
  scale?: number;
  design?: {
    font?: string;
    fontSize?: number;
    spacing?: number;
    accentColor?: string;
    sectionGap?: number;
    itemGap?: number;
  };
  /** Fixed sheet height in px. Omit to let the snippet decide. */
  height?: number;
  /** Where to place a snippet shorter than a fixed sheet. */
  align?: 'top' | 'center';
  /** Optional sheet background override (e.g. dark sidebar preview). */
  backgroundColor?: string;
}) => {
  const innerRef = useRef<HTMLDivElement>(null);
  const [measuredHeight, setMeasuredHeight] = useState(140);

  // A fixed, top-aligned sheet never needs the measurement: nothing depends on it, and
  // skipping it avoids a ResizeObserver per card in a grid of twenty.
  const needsMeasurement = height === undefined || align === 'center';

  useLayoutEffect(() => {
    if (!needsMeasurement) return undefined;

    const el = innerRef.current;
    if (!el) return undefined;

    const update = () => {
      const contentHeight = Math.max(el.scrollHeight, el.offsetHeight);
      const next = Math.ceil(contentHeight * scale + 16);
      // The ceiling follows the caller's scale: a larger scale paints more
      // pixels per snippet, so a fixed 640px cap would clip the very content the
      // bigger preview was added to show.
      setMeasuredHeight(Math.min(Math.round(640 * Math.max(1, scale / 0.44)), Math.max(110, next)));
    };

    update();
    const frame = window.requestAnimationFrame(update);
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [scale, children, design, needsMeasurement]);

  const frameHeight = height ?? measuredHeight;
  const offsetY = height !== undefined && align === 'center'
    ? Math.max(0, Math.round((height - measuredHeight) / 2))
    : 0;

  return (
    <div
      className="relative w-full overflow-hidden bg-[#f8fafc]"
      style={{ height: frameHeight, ...(backgroundColor ? { backgroundColor } : {}) }}
    >
      <style dangerouslySetInnerHTML={{ __html: DOCUMENT_TYPOGRAPHY_CSS }} />
      <div
        ref={innerRef}
        className="absolute left-0 origin-top-left pointer-events-none text-gray-900 p-3 cv-document"
        style={{
          top: offsetY,
          width: `${100 / scale}%`,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          fontFamily: `${design?.font || 'Inter'}, sans-serif`,
          fontSize: `${design?.fontSize || DOCUMENT_MIN_BASE_FONT_SIZE}px`,
          ['--cv-font']: design?.font || 'Inter',
          ['--cv-base-size']: `${design?.fontSize || DOCUMENT_MIN_BASE_FONT_SIZE}px`,
          ['--cv-spacing']: String(design?.spacing ?? 1),
          ['--cv-accent']: design?.accentColor || '#22c55e',
          // `??`, not `||`: 0 is a legal gap (the Design panel's sliders go down
          // to 0) and `||` would replace it with the fallback — the preview would
          // then disagree with the canvas about a document that has no gaps.
          ['--cv-section-gap']: `${design?.sectionGap ?? 16}px`,
          ['--cv-item-gap']: `${design?.itemGap ?? 12}px`,
        } as React.CSSProperties}
      >
        {children}
      </div>
    </div>
  );
};
