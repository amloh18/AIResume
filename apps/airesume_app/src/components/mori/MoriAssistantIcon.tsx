'use client';

import React from 'react';

interface MoriAssistantIconProps {
  className?: string;
  size?: number;
}

const AI_ICON_MASK_STYLE: React.CSSProperties = {
  WebkitMaskImage: "url('/images/ai-icon.webp')",
  maskImage: "url('/images/ai-icon.webp')",
  WebkitMaskSize: 'contain',
  maskSize: 'contain',
  WebkitMaskRepeat: 'no-repeat',
  maskRepeat: 'no-repeat',
  WebkitMaskPosition: 'center',
  maskPosition: 'center',
};

/**
 * Custom Mori AI Assistant icon backed by `/images/ai-icon.webp`.
 * Uses CSS mask + `currentColor` so it adapts to light, dark, and colored buttons.
 */
export default function MoriAssistantIcon({
  className = '',
  size,
}: MoriAssistantIconProps) {
  const hasUtilitySizing = /\b(?:w|h|size)-/.test(className);
  const resolvedSize = size ?? (hasUtilitySizing ? undefined : 18);

  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 bg-current ${className}`}
      style={{
        ...(resolvedSize !== undefined ? { width: resolvedSize, height: resolvedSize } : {}),
        ...AI_ICON_MASK_STYLE,
      }}
    />
  );
}

/**
 * Top-header dashboard AI sidebar trigger icon using the unified AI icon PNG.
 */
export function MoriSidebarTriggerIcon({
  className = '',
  size = 18,
}: MoriAssistantIconProps) {
  return <MoriAssistantIcon size={size} className={className} />;
}
