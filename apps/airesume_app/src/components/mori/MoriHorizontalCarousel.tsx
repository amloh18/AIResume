'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface MoriHorizontalCarouselProps {
  title?: string;
  count: number;
  children: React.ReactNode;
}

/**
 * Horizontal snap carousel used inside Mori AI chat whenever 2+ cards or
 * document thumbnails are returned so long lists stay compact and scannable.
 */
export default function MoriHorizontalCarousel({
  title,
  count,
  children,
}: MoriHorizontalCarouselProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(count > 1);

  const updateScrollButtons = () => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };

  useEffect(() => {
    updateScrollButtons();
    const el = scrollerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(updateScrollButtons);
    ro.observe(el);
    return () => ro.disconnect();
  }, [count]);

  const scrollByCard = (direction: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const step = Math.max(240, Math.round(el.clientWidth * 0.82));
    el.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  if (count <= 1) {
    return <div className="w-full">{children}</div>;
  }

  return (
    <div className="w-full space-y-1.5">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="text-[10.5px] font-medium text-gray-500 dark:text-gray-400">
          {title ? `${title} · ${count} items` : `${count} items`}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => scrollByCard(-1)}
            disabled={!canScrollLeft}
            aria-label="Scroll carousel left"
            className="p-1 rounded-md border border-gray-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/[0.1] disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <ChevronLeft className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => scrollByCard(1)}
            disabled={!canScrollRight}
            aria-label="Scroll carousel right"
            className="p-1 rounded-md border border-gray-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/[0.1] disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <ChevronRight className="w-3 h-3" />
          </button>
        </div>
      </div>

      <div
        ref={scrollerRef}
        onScroll={updateScrollButtons}
        className="flex gap-2.5 overflow-x-auto snap-x snap-mandatory pb-1.5 no-scrollbar scroll-smooth"
        style={{ scrollbarWidth: 'thin' }}
      >
        {children}
      </div>
    </div>
  );
}
