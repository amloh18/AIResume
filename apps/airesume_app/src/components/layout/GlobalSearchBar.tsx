'use client';

import React, { useState, useEffect } from 'react';
import { Search } from 'lucide-react';

interface GlobalSearchBarProps {
  mode?: 'both' | 'desktop' | 'mobile';
}

const GlobalSearchBar: React.FC<GlobalSearchBarProps> = ({ mode = 'both' }) => {
  const [isMac, setIsMac] = useState(false);

  useEffect(() => {
    setIsMac(typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform));
  }, []);

  const openCommandBar = () => {
    window.dispatchEvent(new CustomEvent('open-global-command-bar'));
  };

  return (
    <>
      {/* Desktop/Tablet Search Bar Trigger */}
      {mode !== 'mobile' && (
        <div 
          onClick={openCommandBar}
          className="relative hidden tablet:block shrink min-w-[220px] max-w-full cursor-pointer group"
        >
          <div className="relative flex items-center">
            <Search className="absolute left-2.5 h-3.5 w-3.5 text-gray-400 dark:text-gray-500 z-10 pointer-events-none group-hover:text-lime-400 transition-colors" />
            <div
              className="w-[clamp(180px,24vw,380px)] max-w-full pl-9 pr-11 py-1.5 rounded-xl bg-gray-100 dark:bg-[#232f1c] border border-gray-300 dark:border-lime-500/20 text-gray-500 dark:text-white/50 transition-all text-small select-none truncate"
            >
              Search jobs, CVs, cover letters...
            </div>
            <div className="absolute right-3 hidden desktop:flex items-center justify-center text-small text-gray-400 dark:text-gray-500 font-medium px-1.5 py-0.5 rounded-md border border-gray-200 dark:border-white/10 bg-white/50 dark:bg-black/20 pointer-events-none">
              <span className="text-[10px] mr-0.5">{isMac ? '⌘' : 'Ctrl'}</span>K
            </div>
          </div>
        </div>
      )}

      {/* Mobile Search Icon Trigger */}
      {mode !== 'desktop' && (
        <div className="tablet:hidden relative flex items-center">
          <button
            type="button"
            onClick={openCommandBar}
            className="w-8 h-8 rounded-lg bg-gray-100 dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300 hover:bg-gray-200/70 dark:hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer"
            aria-label="Search"
            title="Search"
          >
            <Search size={15} />
          </button>
        </div>
      )}
    </>
  );
};

export default GlobalSearchBar;
