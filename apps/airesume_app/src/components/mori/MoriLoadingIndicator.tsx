'use client';

import React from 'react';
import { motion } from 'framer-motion';
import MoriAssistantIcon from './MoriAssistantIcon';

/**
 * Shared inline "Mori is thinking" indicator with subtle wave/equalizer &
 * orbital pulse animation used across Mori chat panels.
 */
export default function MoriLoadingIndicator() {
  return (
    <div
      className="inline-flex items-center gap-2.5 px-3 py-2 rounded-2xl rounded-bl-sm bg-white dark:bg-white/[0.06] border border-gray-200/80 dark:border-white/[0.08] shadow-xs"
      role="status"
      aria-live="polite"
    >
      <div className="relative w-5 h-5 flex items-center justify-center flex-shrink-0 text-[#013f2e] dark:text-[#36D39B]">
        <motion.span
          className="absolute inset-0 rounded-full border border-emerald-500/40 dark:border-[#36D39B]/40"
          animate={{ scale: [1, 1.38, 1], opacity: [0.65, 0, 0.65] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.div
          animate={{ rotate: [0, 12, -10, 0] }}
          transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
        >
          <MoriAssistantIcon size={15} />
        </motion.div>
      </div>

      <span className="text-xs font-medium text-gray-700 dark:text-gray-200 whitespace-nowrap">
        Mori is thinking
      </span>

      <div className="flex items-end gap-0.5 h-3.5" aria-hidden="true">
        {[0, 1, 2, 3].map((idx) => (
          <motion.span
            key={idx}
            className="w-[2.5px] rounded-full bg-emerald-600 dark:bg-[#36D39B]"
            animate={{
              height: ['4px', '13px', '5px', '11px', '4px'],
              opacity: [0.45, 1, 0.55, 0.9, 0.45],
            }}
            transition={{
              duration: 1.15,
              repeat: Infinity,
              delay: idx * 0.14,
              ease: 'easeInOut',
            }}
          />
        ))}
      </div>
    </div>
  );
}
