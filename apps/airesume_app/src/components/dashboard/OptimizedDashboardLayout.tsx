'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useUnifiedAuth } from '@/lib/hooks/useUnifiedAuth';
import { useUserData } from '@/lib/hooks/useUserData';
import { MobileSidebarProvider, useMobileSidebar } from '@/contexts/MobileSidebarContext';
import { JobJourneyProvider } from '@/contexts/JobJourneyContext';
import { DashboardDataProvider } from '@/contexts/DashboardDataContext';
import OptimizedNavigation from './OptimizedNavigation';
// DashboardRouter removed - using children prop directly
import CVCheckRedirect from './CVCheckRedirect';
import { motion, AnimatePresence } from 'framer-motion';
import GlobalSearchBar from '@/components/layout/GlobalSearchBar';
import NotificationCenter from '@/components/notifications/NotificationCenter';
import RecentAppliedJobsHeader from '@/components/layout/RecentAppliedJobsHeader';
import AutoApplyQueueWidget from '@/components/applications/AutoApplyQueueWidget';
import ZoomGuard from '@/components/editor/ZoomGuard';
import MoriCopilotSidebar from '@/components/dashboard/MoriCopilotSidebar';
import { MoriSidebarTriggerIcon } from '@/components/mori';
import Logo from '@/components/ui/Logo';
import Link from 'next/link';

interface OptimizedDashboardLayoutProps {
  children?: React.ReactNode;
  noPadding?: boolean;
  bootstrapData?: any; // BootstrapData from useDashboardPrefetch
}

// Inner component that can access contexts
const DashboardContent: React.FC<{ children?: React.ReactNode; noPadding?: boolean }> = ({ children, noPadding }) => {
  const { user, loading: authLoading } = useUnifiedAuth();
  const { userData, loading: userLoading } = useUserData();
  const { isOpen: isMobileMenuOpen, toggleSidebar, isDesktopExpanded } = useMobileSidebar();
  const [isMoriOpen, setIsMoriOpen] = useState(false);

  // Sync open state across pages (SSR-safe after mount) and support custom toggle events
  useEffect(() => {
    try {
      if (sessionStorage.getItem('mori_copilot_open') === '1') {
        setIsMoriOpen(true);
      }
    } catch {
      // Ignore storage access errors
    }

    const handleToggle = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      setIsMoriOpen((prev) => {
        const next = typeof detail === 'boolean' ? detail : !prev;
        try {
          sessionStorage.setItem('mori_copilot_open', next ? '1' : '0');
        } catch {
          // Ignore storage access errors
        }
        return next;
      });
    };

    window.addEventListener('mori-copilot-toggle', handleToggle);
    return () => window.removeEventListener('mori-copilot-toggle', handleToggle);
  }, []);

  // Shift floating notifications & status tray into the page content column when
  // the docked Mori AI sidebar is open on desktop viewports.
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return undefined;
    const rootStyle = document.documentElement.style;

    const updateOffset = () => {
      if (!isMoriOpen || window.innerWidth < 1024) {
        rootStyle.setProperty('--overlay-right-offset', '16px');
        return;
      }
      const aside = document.getElementById('mori-copilot-sidebar');
      const measured = aside ? Math.round(aside.getBoundingClientRect().width) : 0;
      const targetWidth = measured > 40 ? measured : window.innerWidth >= 1280 ? 444 : 414;
      rootStyle.setProperty('--overlay-right-offset', `${targetWidth + 16}px`);
    };

    updateOffset();
    window.addEventListener('resize', updateOffset);

    let ro: ResizeObserver | null = null;
    const aside = document.getElementById('mori-copilot-sidebar');
    if (aside && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateOffset);
      ro.observe(aside);
    }

    return () => {
      window.removeEventListener('resize', updateOffset);
      ro?.disconnect();
      rootStyle.setProperty('--overlay-right-offset', '16px');
    };
  }, [isMoriOpen]);

  // Allow any dashboard view (e.g. "+ Add job") to open Mori AI directly
  useEffect(() => {
    const handleOpenMori = () => {
      setIsMoriOpen(true);
      try {
        sessionStorage.setItem('mori_copilot_open', '1');
      } catch {
        // Ignore storage access errors
      }
    };
    window.addEventListener('open-mori-copilot', handleOpenMori);
    return () => window.removeEventListener('open-mori-copilot', handleOpenMori);
  }, []);

  const toggleMoriCopilot = () => {
    setIsMoriOpen((prev) => {
      const next = !prev;
      try {
        sessionStorage.setItem('mori_copilot_open', next ? '1' : '0');
      } catch {
        // Ignore storage access errors
      }
      return next;
    });
  };

  // App Shell Pattern: Render layout structure immediately, regardless of data loading
  // This provides instant visual feedback and prevents layout shifts
  return (
    <div
      className="min-h-dvh lg:h-macro app-page-bg layout-stable lg:overflow-hidden"
      data-zoom-guard-root="true"
    >
      <ZoomGuard enabled mobileOnly />
      <div className="flex min-h-dvh lg:h-full">
        {/* Desktop Sidebar - Hidden on sm/md, visible on lg and up */}
        {/* Render sidebar as a standard flex child on desktop so it pushes content naturally */}
         <div
           data-dashboard-sidebar
           className={`hidden lg:flex lg:flex-col lg:sticky lg:top-0 lg:h-screen lg:z-[120] lg:py-0 lg:px-0 ${
             isDesktopExpanded ? 'lg:w-[280px]' : 'lg:w-[64px]'
           } overflow-visible pointer-events-auto transition-all duration-300 flex-shrink-0 bg-white dark:bg-[#141810]`}
         >
           <OptimizedNavigation />
         </div>

{/* Mobile/Small Screen Full-Screen Menu - Hidden on lg and up */}
          <AnimatePresence>
            {isMobileMenuOpen && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.2 }}
                className="fixed inset-0 z-[120] bg-white dark:bg-[#141810] lg:hidden"
              >
                <OptimizedNavigation />
              </motion.div>
            )}
          </AnimatePresence>

        {/* Main Content - Always render shell to prevent CLS */}
        {/* Removed padding-left hacks since the sticky sidebar naturally pushes this flex-1 container */}
        <div className="flex flex-col flex-1 layout-stable relative z-0 transition-all duration-300 min-w-0">
          {/* Global Header — flex justify-between on mobile so right icons stay right-aligned; 3-col grid on tablet+ */}
          <header className="w-full h-14 bg-white dark:bg-[#141810] flex items-center justify-between tablet:grid tablet:grid-cols-[1fr_auto_1fr] gap-2 px-3 sm:px-6 z-[60] sticky top-0 flex-shrink-0">
            {/* Left: Mobile Logo + Hamburger Menu Toggle (empty 1fr balancer on lg+) */}
            <div className="flex items-center gap-2 justify-self-start">
              <Link
                href="/dashboard"
                className="lg:hidden flex items-center flex-shrink-0"
                aria-label="AIResume Home"
              >
                <Logo size="xs" className="[&_img]:!w-8 [&_img]:!h-8" />
              </Link>
              <button
                onClick={toggleSidebar}
                className="lg:hidden w-8 h-8 rounded-lg bg-gray-100 dark:bg-white/5 border border-gray-200 dark:border-white/10 hover:bg-gray-200/70 dark:hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer"
                aria-label="Toggle menu"
              >
                <svg className="w-4 h-4 text-gray-700 dark:text-gray-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
            </div>

            {/* Center: Desktop/Tablet Search Bar (hidden in mobile so search lives right before notifications) */}
            <div className="hidden tablet:flex justify-center justify-self-center min-w-0">
              <GlobalSearchBar mode="desktop" />
            </div>

            {/* Right: Applied Jobs + Mobile Search + Status Pill + Notifications + Mori AI */}
            <div className="flex items-center justify-end justify-self-end gap-2 sm:gap-3 flex-shrink-0">
              <RecentAppliedJobsHeader />
              <GlobalSearchBar mode="mobile" />
              <AutoApplyQueueWidget />
              <NotificationCenter />
              {!isMoriOpen && (
                <button
                  type="button"
                  onClick={toggleMoriCopilot}
                  aria-label="Mori AI Assistant"
                  aria-expanded={isMoriOpen}
                  aria-controls="mori-copilot-sidebar"
                  title="Mori AI Assistant"
                  className="relative w-8 h-8 rounded-lg border flex items-center justify-center transition-all group cursor-pointer active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 bg-gradient-to-br from-[#013f2e] via-[#025c43] to-[#047857] border-[#026b4e] text-white shadow-[0_2px_10px_rgba(1,63,46,0.28)] hover:brightness-110 hover:shadow-[0_4px_14px_rgba(1,63,46,0.36)] dark:from-[#36D39B] dark:via-[#2ec58f] dark:to-[#84cc16] dark:border-emerald-300/60 dark:text-slate-950 dark:shadow-[0_2px_12px_rgba(54,211,155,0.32)] dark:hover:shadow-[0_4px_16px_rgba(54,211,155,0.45)]"
                >
                  <MoriSidebarTriggerIcon
                    size={18}
                    className="transition-transform duration-200 group-hover:scale-105"
                  />
                </button>
              )}
            </div>
          </header>

          {/* Page Content */}
          <main className="flex-1 overflow-visible lg:overflow-auto relative pb-[env(safe-area-inset-bottom)]">
            <div className={`${noPadding ? '' : 'px-4 py-4 sm:px-6 sm:py-5'} h-full flex flex-col`}>
              <CVCheckRedirect>
                {children}
              </CVCheckRedirect>
            </div>
          </main>
        </div>

        {/* Right Docked Mori AI Sidebar — sits inside right edge & pushes page content */}
        <Suspense fallback={null}>
          <MoriCopilotSidebar
            isOpen={isMoriOpen}
            onClose={() => {
              setIsMoriOpen(false);
              try {
                sessionStorage.setItem('mori_copilot_open', '0');
              } catch {
                // Ignore storage access errors
              }
            }}
          />
        </Suspense>
      </div>
    </div>
  );
};

const OptimizedDashboardLayout: React.FC<OptimizedDashboardLayoutProps> = ({ children, noPadding, bootstrapData }) => {
  return (
    <MobileSidebarProvider>
      <JobJourneyProvider>
        <DashboardDataProvider bootstrapData={bootstrapData}>
          <DashboardContent noPadding={noPadding}>
            {children}
          </DashboardContent>
        </DashboardDataProvider>
      </JobJourneyProvider>
    </MobileSidebarProvider>
  );
};

export default OptimizedDashboardLayout;
