'use client';

import React from 'react';

interface MoriAssistantIconProps {
  className?: string;
  size?: number;
}

/**
 * Custom Mori AI Assistant emblem — twin orbital intelligence node inside a
 * faceted focus diamond, replacing generic Sparkles icons.
 */
export default function MoriAssistantIcon({
  className = '',
  size = 18,
}: MoriAssistantIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Orbital arc */}
      <path
        d="M4.5 14.5C3.5 11.2 5.2 6.8 9.2 4.8C13.2 2.8 18 4.2 19.6 8.1"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        opacity="0.7"
      />
      {/* Central faceted compass star */}
      <path
        d="M12 4.2L14.1 9.9L19.8 12L14.1 14.1L12 19.8L9.9 14.1L4.2 12L9.9 9.9L12 4.2Z"
        fill="currentColor"
        fillOpacity="0.16"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      {/* Core intelligence node + satellite dot */}
      <circle cx="12" cy="12" r="1.8" fill="currentColor" />
      <circle cx="18.6" cy="5.4" r="1.5" fill="currentColor" opacity="0.9" />
    </svg>
  );
}

/**
 * Distinct top-header dashboard AI sidebar trigger icon — faceted Mori AI spark
 * paired with a filled right-docked sidebar rail indicator.
 */
export function MoriSidebarTriggerIcon({
  className = '',
  size = 18,
}: MoriAssistantIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Prominent 4-point Mori AI star */}
      <path
        d="M9.2 4.2L10.85 8.65L15.3 10.3L10.85 11.95L9.2 16.4L7.55 11.95L3.1 10.3L7.55 8.65L9.2 4.2Z"
        fill="currentColor"
      />
      {/* Secondary orbit spark */}
      <path
        d="M5.2 16.2L5.8 17.7L7.3 18.3L5.8 18.9L5.2 20.4L4.6 18.9L3.1 18.3L4.6 17.7L5.2 16.2Z"
        fill="currentColor"
        opacity="0.85"
      />
      {/* Filled docked right-sidebar panel rail */}
      <rect
        x="16.2"
        y="4.5"
        width="4.8"
        height="15"
        rx="2.1"
        fill="currentColor"
        fillOpacity="0.92"
      />
      {/* Subtle panel activity lines inside the rail */}
      <circle cx="18.6" cy="8" r="0.9" fill="currentColor" className="opacity-30" />
    </svg>
  );
}
