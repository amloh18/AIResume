'use client';

import React, { useId } from 'react';

export type DocumentCategory = 'master' | 'standalone' | 'journey' | 'draft';
export type DocumentKind = 'cv' | 'cover-letter';

interface DocumentTypeIconProps {
  category: DocumentCategory;
  kind: DocumentKind;
  size?: 'sm' | 'md';
  className?: string;
}

const CATEGORY_META: Record<
  DocumentCategory,
  {
    tag: string;
    fill: string;
    fold: string;
    ringHover: string;
  }
> = {
  master: {
    tag: 'Profile',
    fill: '#16A34A',
    fold: '#86EFAC',
    ringHover: 'group-hover/docicon:ring-emerald-500/35',
  },
  standalone: {
    tag: 'Standalone',
    fill: '#2563EB',
    fold: '#93C5FD',
    ringHover: 'group-hover/docicon:ring-blue-500/35',
  },
  journey: {
    tag: 'Journey',
    fill: '#DC2626',
    fold: '#FCA5A5',
    ringHover: 'group-hover/docicon:ring-red-500/35',
  },
  draft: {
    tag: 'Draft',
    fill: '#EA580C',
    fold: '#FDBA74',
    ringHover: 'group-hover/docicon:ring-orange-500/35',
  },
};

export function resolveDocumentCategory(cvType?: string | null): DocumentCategory {
  if (cvType === 'master') return 'master';
  if (cvType === 'journey') return 'journey';
  return 'standalone';
}

export const DocumentTypeIcon: React.FC<DocumentTypeIconProps> = ({
  category,
  kind,
  size = 'md',
  className = '',
}) => {
  const tooltipId = useId();
  const meta = CATEGORY_META[category] || CATEGORY_META.standalone;
  const kindLabel = kind === 'cv' ? 'CV' : 'Cover Letter';
  const fullLabel = `${meta.tag} ${kindLabel}`;
  const dims = size === 'sm' ? 'w-6 h-6' : 'w-7 h-7';

  return (
    <span
      tabIndex={0}
      aria-describedby={tooltipId}
      aria-label={fullLabel}
      className={`group/docicon relative inline-flex items-center justify-center rounded-lg p-1 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${meta.ringHover} ${className}`}
    >
      <svg
        viewBox="0 0 24 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={dims}
        aria-hidden="true"
      >
        {/* Solid folded-corner document sheet (Google Drive style) */}
        <path
          d="M3.5 1.5C2.39543 1.5 1.5 2.39543 1.5 3.5V24.5C1.5 25.6046 2.39543 26.5 3.5 26.5H20.5C21.6046 26.5 22.5 25.6046 22.5 24.5V8.32843C22.5 7.79799 22.2893 7.28929 21.9142 6.91421L17.0858 2.08579C16.7107 1.71071 16.202 1.5 15.6716 1.5H3.5Z"
          fill={meta.fill}
        />
        {/* Dog-ear corner fold */}
        <path
          d="M16.2 1.5V6.5C16.2 7.32843 16.8716 8 17.7 8H22.5L16.2 1.5Z"
          fill={meta.fold}
          fillOpacity="0.92"
        />

        {kind === 'cv' ? (
          /* CV glyph: crisp header bar + structured resume lines */
          <g fill="#FFFFFF">
            <circle cx="7.4" cy="12.2" r="1.7" fillOpacity="0.95" />
            <rect x="10.4" y="11" width="6.8" height="2.2" rx="1.1" fillOpacity="0.95" />
            <rect x="5.8" y="16" width="12.4" height="1.9" rx="0.95" fillOpacity="0.92" />
            <rect x="5.8" y="19.3" width="12.4" height="1.9" rx="0.95" fillOpacity="0.92" />
            <rect x="5.8" y="22.6" width="8.2" height="1.9" rx="0.95" fillOpacity="0.88" />
          </g>
        ) : (
          /* Cover Letter glyph: sealed envelope outline + letter flap */
          <g>
            <rect
              x="5.5"
              y="12"
              width="13"
              height="9.5"
              rx="1.8"
              stroke="#FFFFFF"
              strokeWidth="1.7"
              fill="#FFFFFF"
              fillOpacity="0.14"
            />
            <path
              d="M6.4 13.2L12 17.3L17.6 13.2"
              stroke="#FFFFFF"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        )}
      </svg>

      {/* Accessible hover/focus tooltip */}
      <span
        id={tooltipId}
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-2 py-1 rounded-md text-[10px] font-bold tracking-wide whitespace-nowrap bg-gray-900 text-white dark:bg-zinc-800 dark:text-gray-100 shadow-lg border border-white/10 opacity-0 translate-y-1 transition-all duration-150 group-hover/docicon:opacity-100 group-hover/docicon:translate-y-0 group-focus-within/docicon:opacity-100 group-focus-within/docicon:translate-y-0 z-40"
      >
        {meta.tag} · {kindLabel}
      </span>
    </span>
  );
};

export default DocumentTypeIcon;
