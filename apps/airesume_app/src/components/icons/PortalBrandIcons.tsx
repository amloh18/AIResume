'use client';

import React from 'react';

interface BrandIconProps {
  className?: string;
}

/**
 * Official Indeed stylized "i" mark with curved arch over circular dot.
 */
export const IndeedIcon: React.FC<BrandIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    className={className}
  >
    {/* Sweeping top arch characteristic of the Indeed "i" mark */}
    <path d="M16.94 3.44c-3.79-1.56-8.49.02-10.7 3.63a9.16 9.16 0 0 0-1.1 3.31c-.04.29.27.47.5.29a10.42 10.42 0 0 1 2.94-1.69c3.02-1.15 6.45-.71 9.05 1.13.48.34 1.15-.02 1.12-.62-.11-2.55-.8-4.74-1.81-6.05z" />
    {/* Dot above the stem */}
    <circle cx="13.4" cy="7.55" r="2.05" />
    {/* Vertical rounded stem */}
    <path d="M11.65 11.45c0-.48.39-.87.87-.87h1.76c.48 0 .87.39.87.87v8.28c0 1.46-.78 2.27-1.75 2.27-.97 0-1.75-.81-1.75-2.27v-8.28z" />
  </svg>
);

/**
 * Official Naukri stylized curved "n" figure mark with circular head dot.
 */
export const NaukriIcon: React.FC<BrandIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    className={className}
  >
    {/* Circular head dot */}
    <circle cx="9.6" cy="5.75" r="2.35" />
    {/* Dynamic curved arch forming the Naukri "n" swoosh */}
    <path d="M6.4 20.5c-.55 0-1-.45-1-1 0-4.96 3.55-9.35 8.15-9.35 3.45 0 5.45 2.35 5.45 6.05v3.3c0 .55-.45 1-1 1h-1.3c-.55 0-1-.45-1-1v-3.15c0-2.05-.95-3.15-2.6-3.15-2.1 0-3.9 2.2-4.15 6.35-.03.53-.47.95-1 .95H6.4z" />
  </svg>
);
