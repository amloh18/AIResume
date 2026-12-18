// @ts-nocheck pre-existing type escape — removal tracked as R14 in docs/application-automation/fix-tasks.md
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import Image from 'next/image';
import Logo from '@/components/ui/Logo';
import {
  Home, BarChart3, FileText, Kanban,
  Bell, Sun, Moon, Menu, X, Shield, Settings, LogOut, User, ChevronDown, ChevronRight, ChevronLeft, Clock, Zap, AlertCircle, Briefcase, ExternalLink, Star, PenTool, Wand2, Mic, Linkedin, Lock, PanelLeft, LayoutDashboard
} from 'lucide-react';
import { useTheme } from '@/lib/contexts/ThemeContext';
import { useMobileSidebar } from '@/contexts/MobileSidebarContext';
import { useUserData, getUserDisplayName, getUserAvatar } from '@/lib/hooks/useUserData';
import { useRoutePreloader } from '@/lib/services/routePreloader';
import UniversalPaymentModal from '@/components/payment/UniversalPaymentModal';
import UserAvatar from '@/components/ui/UserAvatar';
import { comprehensiveSignOut } from '@/lib/utils/signout';
import PaymentPastDueBanner from './PaymentPastDueBanner';
import { getPlanLabel } from '@/lib/entitlements/catalog';
import { useEntitlements } from '@/lib/hooks/useEntitlements';
import { formatResetLabel } from '@/lib/utils/reset-countdown';
import { useBillingData } from '@/lib/hooks/useBillingData';
import { usePricingPlans } from '@/lib/hooks/usePricingPlans';
import { useDashboardPrefetch } from '@/lib/hooks/useDashboardPrefetch';

const OptimizedNavigation: React.FC = () => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { theme, toggleTheme } = useTheme();
  const { isOpen: isMobileMenuOpen, toggleSidebar, setIsOpen, isDesktopExpanded, toggleDesktopSidebar } = useMobileSidebar();
  const { userData } = useUserData();
  const { data: billingData, refetch: refetchBillingData } = useBillingData();
  const { getAutoApplyUsage } = useEntitlements();
  const { preloadOnHover } = useRoutePreloader();
  const { prefetchJobs } = useDashboardPrefetch();
  // Use pricing plans hook to pass data to modal (avoid duplicate API calls)
  const pricingHookResult = usePricingPlans({ excludeFree: true });
  const [activeSection, setActiveSection] = useState('analytics');
  const [showSubscriptionModal, setShowSubscriptionModal] = useState(false);
  const [preselectedPlanKey, setPreselectedPlanKey] = useState<string | undefined>(undefined);
  const [isUserMenuExpanded, setIsUserMenuExpanded] = useState(false);
  const hoverTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [creditInfo, setCreditInfo] = useState<{
    remaining: number;
    limit: number;
    used?: number;
    totalCreated?: number;
    planKey?: string;
    nextResetDate?: string | Date;
    resetSchedule?: string;
  } | null>(null);
  const [creditInfoLoading, setCreditInfoLoading] = useState(true);
  const creditInfoRef = React.useRef<typeof creditInfo>(null);
  useEffect(() => {
    creditInfoRef.current = creditInfo;
  }, [creditInfo]);
  const [isAnyPaymentModalOpen, setIsAnyPaymentModalOpen] = useState(false);

  // Update time every minute for annual countdown
  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTime(new Date());
    }, 60000); // Update every minute

    return () => clearInterval(interval);
  }, []);

  // Handle hover to open user menu
  const handleUserMenuMouseEnter = () => {
    // Clear any pending close timeout
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
      hoverTimeoutRef.current = null;
    }
    setIsUserMenuExpanded(true);
  };

  const handleUserMenuMouseLeave = () => {
    // Add a small delay before closing to allow moving mouse to menu
    hoverTimeoutRef.current = setTimeout(() => {
      setIsUserMenuExpanded(false);
    }, 200);
  };

  const handleMenuContentMouseEnter = () => {
    // Clear timeout when mouse enters menu content
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
      hoverTimeoutRef.current = null;
    }
  };

  const handleMenuContentMouseLeave = () => {
    // Close menu when mouse leaves menu content
    setIsUserMenuExpanded(false);
  };

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (hoverTimeoutRef.current) {
        clearTimeout(hoverTimeoutRef.current);
      }
    };
  }, []);

  // Check if any UniversalPaymentModal is open (from sidebar or settings)
  useEffect(() => {
    const checkModalOpen = () => {
      // Check for the modal backdrop/overlay - UniversalPaymentModal uses z-[99999]
      // Look for elements with z-index 99999 or the specific backdrop classes
      const modalBackdrop =
        document.querySelector('[class*="z-[99999]"]') ||
        document.querySelector('[class*="z-[9999]"]') ||
        document.querySelector('[style*="z-index: 9999"]') ||
        document.querySelector('[style*="z-index:9999"]') ||
        // Also check for the specific backdrop blur class used by UniversalPaymentModal
        (document.querySelector('.backdrop-blur-sm') &&
          document.querySelector('.fixed.inset-0')?.getAttribute('style')?.includes('z-index: 9999'));

      setIsAnyPaymentModalOpen(!!modalBackdrop);
    };

    // Check immediately
    checkModalOpen();

    // Set up MutationObserver to watch for DOM changes
    const observer = new MutationObserver(checkModalOpen);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style']
    });

    // Also check periodically as a fallback (every 200ms to reduce overhead)
    const interval = setInterval(checkModalOpen, 200);

    return () => {
      observer.disconnect();
      clearInterval(interval);
    };
  }, []);

  // Fetch credit information for membership card without flashing existing card on refresh
  const fetchCreditInfo = useCallback(async () => {
    if (!userData?.id) {
      setCreditInfo(null);
      setCreditInfoLoading(false);
      return;
    }

    if (!creditInfoRef.current) {
      setCreditInfoLoading(true);
    }

    try {
      const response = await fetch('/api/user/usage-limits');
      if (response.ok) {
        const data = await response.json();
        if (data.success && data.credits) {
          setCreditInfo(data.credits);
        }
      }
    } catch (error) {
      console.error('Error fetching credit info:', error);
    } finally {
      setCreditInfoLoading(false);
    }
  }, [userData?.id]);

  // Initial fetch only on mount and when subscription plan changes (not on every userData change)
  useEffect(() => {
    fetchCreditInfo();
  }, [fetchCreditInfo]); // Removed userData dependencies - only fetch on mount and when explicitly requested

  // Listen for credit update events (real-time updates when credits are used)
  useEffect(() => {
    const handleCreditUpdate = () => {
      console.log('🔄 OptimizedNavigation - Credit update event received, refreshing credit info');
      fetchCreditInfo();
    };

    window.addEventListener('creditsUpdated', handleCreditUpdate);

    return () => {
      window.removeEventListener('creditsUpdated', handleCreditUpdate);
    };
  }, [fetchCreditInfo]);

  // Poll for credit updates every 30 seconds when tab is visible
  useEffect(() => {
    if (!userData?.id) return;

    const isDocumentVisible = () => !document.hidden;
    const POLL_INTERVAL = 30000; // 30 seconds

    let pollInterval: NodeJS.Timeout | null = null;

    const startPolling = () => {
      if (pollInterval) return;

      pollInterval = setInterval(() => {
        if (isDocumentVisible()) {
          fetchCreditInfo();
        }
      }, POLL_INTERVAL);
    };

    const stopPolling = () => {
      if (pollInterval) {
        clearInterval(pollInterval);
        pollInterval = null;
      }
    };

    startPolling();

    const handleVisibilityChange = () => {
      if (isDocumentVisible()) {
        startPolling();
        fetchCreditInfo(); // Immediate fetch when tab becomes visible
      } else {
        stopPolling();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [userData?.id, fetchCreditInfo]);

  // Check if user is admin or superadmin
  const isAdmin = userData?.role === 'admin' || userData?.role === 'superadmin';

  // Prefetch routes on mount for faster navigation
  useEffect(() => {
    const routesToPrefetch = [
      '/dashboard/jobs',
      '/dashboard/settings'
    ];

    // Prefetch all dashboard routes for instant navigation
    routesToPrefetch.forEach(route => {
      router.prefetch(route);
    });
  }, [router]);

  // Update active section based on current path
  useEffect(() => {
    if (pathname === '/dashboard/jobs' || pathname.startsWith('/dashboard/jobs')) {
      const tab = searchParams.get('tab');
      if (tab === 'docs' || tab === 'documents') {
        setActiveSection('documents');
      } else if (tab === 'applications' || tab === 'tracker') {
        setActiveSection('tracker');
      } else if (tab === 'discover' || tab === 'jobs') {
        setActiveSection('analytics');
      } else if (tab === 'settings') {
        setActiveSection('settings');
      } else {
        setActiveSection('analytics');
      }
    } else if (pathname === '/dashboard' || pathname === '/dashboard/') {
      setActiveSection('analytics');
    } else if (pathname.includes('/tracker')) {
      setActiveSection('tracker');
    } else if (pathname.includes('/interview')) {
      setActiveSection('interview-coach');
    } else if (pathname.includes('/linkedin-enhancer')) {
      setActiveSection('linkedin-enhancer');
    } else if (pathname.includes('/editor')) {
      setActiveSection('documents');
    } else if (pathname.includes('/settings')) {
      setActiveSection('settings');
    }
  }, [pathname, searchParams]);

  // Immediate navigation without waiting for content
  const handleNavigation = useCallback((sectionId: string) => {
    // Update active section immediately for instant feedback
    setActiveSection(sectionId);

    // Close mobile sidebar if open
    if (isMobileMenuOpen) {
      setIsOpen(false);
    }

    if (sectionId === 'admin-dashboard') {
      const adminUrl = process.env.NEXT_PUBLIC_ADMIN_URL || 'https://admin.buildairesume.com';
      window.open(adminUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    // Navigate immediately
    const routes = {
      'analytics': '/dashboard/jobs',
      'jobs': '/dashboard/jobs?tab=discover',
      'jobs-dashboard': '/dashboard/jobs?tab=discover',
      'tracker': '/dashboard/jobs?tab=applications',
      'settings': '/dashboard/settings',
      'documents': '/dashboard/jobs?tab=docs',
      'interview-coach': '/dashboard/interview',
      'linkedin-enhancer': '/linkedin-enhancer',
      'ats-resume-checker': '/ats-resume-checker',
    };

    const targetRoute = routes[sectionId as keyof typeof routes];
    if (targetRoute) {
      // Prefetch route if not already prefetched
      router.prefetch(targetRoute);
      // Use replace to avoid back button issues and ensure immediate navigation
      router.replace(targetRoute);
    }
  }, [router, isMobileMenuOpen, setIsOpen]);

  // Handle logo click - navigate to home for guests, dashboard for logged in users
  const handleLogoClick = useCallback(() => {
    if (userData?.id) {
      router.replace('/dashboard/jobs');
    } else {
      router.replace('/');
    }
  }, [router, userData?.id]);

  // Handle sign out
  const handleSignOut = async () => {
    if (isMobileMenuOpen) {
      setIsOpen(false);
    }
    await comprehensiveSignOut();
  };

  // Handle settings navigation
  const handleSettingsClick = () => {
    if (isMobileMenuOpen) {
      setIsOpen(false);
    }
    router.push('/dashboard/settings');
  };

  // Handle profile navigation
  const handleProfileClick = () => {
    if (isMobileMenuOpen) {
      setIsOpen(false);
    }
    router.push('/dashboard/settings?tab=account');
  };

  const sections = [
    {
      id: 'analytics',
      name: 'Home',
      icon: Home,
      description: 'Your career dashboard',
      route: '/dashboard/jobs'
    },
  ];

  const toolSections = [
    {
      id: 'interview-coach',
      name: 'Interview',
      icon: Mic,
      description: 'AI interview prep',
      route: '/dashboard/interview',
      color: 'text-gray-600 dark:text-gray-400',
      bg: 'bg-gray-50 dark:bg-white/5',
      activeBg: 'bg-[#013f2e]/10 border-[#013f2e]/30 dark:bg-white/10 dark:border-[#36D39B]/40',
    },
    {
      id: 'linkedin-enhancer',
      name: 'LinkedIn',
      icon: Linkedin,
      description: 'Optimize your LinkedIn profile',
      route: '/linkedin-enhancer',
      color: 'text-gray-600 dark:text-gray-400',
      bg: 'bg-gray-50 dark:bg-white/5',
      activeBg: 'bg-[#013f2e]/10 border-[#013f2e]/30 dark:bg-white/10 dark:border-[#36D39B]/40',
      badge: 'NEW',
    },
    {
      id: 'extension',
      name: 'Extension',
      icon: ExternalLink,
      description: 'Chrome extension',
      route: 'https://chromewebstore.google.com/detail/fphkljfgefkfemmlfbpnjdojnfeadaii?utm_source=item-share-cb',
      external: true,
      color: 'text-gray-600 dark:text-gray-400',
      bg: 'bg-gray-50 dark:bg-white/5',
      activeBg: 'bg-[#013f2e]/10 border-[#013f2e]/30 dark:bg-white/10 dark:border-[#36D39B]/40',
    },
    ...(isAdmin ? [{
      id: 'admin-dashboard',
      name: 'Admin Dashboard',
      icon: Shield,
      description: 'System & user controls',
      route: process.env.NEXT_PUBLIC_ADMIN_URL || 'https://admin.buildairesume.com',
      external: true,
      color: 'text-purple-600 dark:text-purple-400',
      bg: 'bg-purple-50 dark:bg-purple-900/30',
      activeBg: 'bg-purple-100 border-purple-500/30 dark:bg-purple-900/40 dark:border-purple-400/40',
    }] : []),
  ];

  return (
    <div className="flex flex-col h-full m-0 bg-transparent rounded-none shadow-none overflow-visible pointer-events-auto relative">
      {/* Header aligned with h-14 global topbar */}
      <div className={`flex items-center justify-between h-14 px-4 border-b border-gray-200 dark:border-white/10 lg:border-b-0 ${isDesktopExpanded ? 'lg:px-5 lg:justify-start' : 'lg:px-0 lg:justify-center'} relative flex-shrink-0`}>
        <motion.button
          onClick={handleLogoClick}
          className="flex items-center gap-3 hover:opacity-90 transition-opacity"
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
          aria-label="Home Dashboard"
        >
          {/* Logo Icon & Text */}
          <div className="flex items-center justify-center gap-2.5">
            <div className={`flex items-center gap-2.5 ${!isDesktopExpanded ? 'lg:hidden' : ''}`}>
              <Logo size="md" />
              <span className="text-base font-extrabold tracking-tight text-gray-900 dark:text-white">
                AIResume
              </span>
            </div>
            <div className={`hidden ${!isDesktopExpanded ? 'lg:flex lg:items-center lg:justify-center' : ''}`}>
              <Logo size="xs" />
            </div>
          </div>
        </motion.button>

        {/* Close Button - Only visible on mobile */}
        <motion.button
          onClick={() => setIsOpen(false)}
          className="lg:hidden text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white transition-colors p-2 -mr-2"
          whileHover={{ scale: 1.1 }}
          whileTap={{ scale: 0.9 }}
          aria-label="Close menu"
        >
          <X className="w-6 h-6" />
        </motion.button>

        {/* Desktop Toggle Button - Perfectly vertically centered at header height (h-14) on the sidebar border */}
        <button
          onClick={toggleDesktopSidebar}
          className="hidden lg:flex absolute -right-[13px] top-1/2 -translate-y-1/2 bg-white dark:bg-[#141810] border border-gray-200 dark:border-white/15 rounded-full p-1 z-[130] hover:bg-gray-50 dark:hover:bg-white/10 shadow-xs transition-all hover:scale-110 cursor-pointer"
          aria-label={isDesktopExpanded ? "Collapse sidebar" : "Expand sidebar"}
        >
          <PanelLeft className={`w-3.5 h-3.5 text-gray-500 dark:text-gray-400 transition-transform duration-200 ${isDesktopExpanded ? '' : 'rotate-180'}`} />
        </button>
      </div>

      {/* Navigation */}
      <nav className={`flex-1 overflow-y-auto scrollbar-hide ${isDesktopExpanded ? 'lg:px-4' : 'lg:px-2'} px-6`}>
        {/* Home section sized to match content area header + bottom divider line height (py-5 + header + pb-4 = 96px) */}
        <div className={`pt-4 pb-4 border-b border-gray-200 dark:border-gray-800 ${isDesktopExpanded ? 'lg:pt-5 lg:pb-4' : 'lg:pt-5 lg:pb-4'} lg:min-h-[97px] flex flex-col justify-center space-y-1`}>
        {sections.map((section) => {
          const Icon = section.icon;
          const isActive = activeSection === section.id;
          const isExternal = (section as any).external === true;

          const Component = isExternal ? motion.a : motion.button;
          const componentProps = isExternal
            ? {
              href: section.route,
              target: '_blank',
              rel: 'noopener noreferrer',
              onClick: () => {
                if (isMobileMenuOpen) {
                  setIsOpen(false);
                }
              }
            }
            : {
              onClick: () => handleNavigation(section.id),
              onMouseEnter: () => {
                // Prefetch route and preload component on hover for instant navigation (only for internal routes)
                if (!isExternal && section.route.startsWith('/')) {
                  router.prefetch(section.route);
                  preloadOnHover(section.id);
                  // Also prefetch Jobs data when hovering over Jobs nav item
                  if (section.id === 'jobs-dashboard') {
                    prefetchJobs();
                  }
                }
              }
            };

          return (
            <Component
              key={section.id}
              {...componentProps}
              className={`w-full flex items-center gap-4 px-5 py-4 rounded-xl transition-all duration-200 text-left outline-none focus:outline-none focus:ring-0 focus:shadow-none hover:shadow-none !shadow-none ${isDesktopExpanded ? 'lg:px-4 lg:py-3 lg:justify-start' : 'lg:px-3 lg:py-3 lg:justify-center'} ${isActive
                ? 'bg-[#013f2e]/10 dark:bg-white/10 border border-[#013f2e]/30 dark:border-[#36D39B] text-[#013f2e] dark:text-[#36D39B]'
                : 'text-gray-700 dark:text-gray-200 hover:text-gray-900 dark:hover:text-white hover:bg-gray-50 dark:hover:bg-gray-700/50'
                }`}
              style={{ outline: 'none', boxShadow: 'none' }}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
            >
              <Icon className={`w-6 h-6 lg:w-5 lg:h-5 flex-shrink-0 ${isActive ? 'text-[#013f2e] dark:text-[#36D39B]' : ''}`} />
              <div className={`flex-1 min-w-0 ${!isDesktopExpanded ? 'lg:hidden' : ''}`}>
                <div className="text-small font-semibold truncate flex items-baseline gap-1">
                  {section.name}
                  {isExternal && <ExternalLink className="w-3 h-3 opacity-60" />}
                </div>
                <div className={`text-small truncate mt-0.5 ${isActive
                  ? 'text-[#013f2e]/80 dark:text-[#36D39B]/70'
                  : 'text-gray-500 dark:text-gray-400'
                  }`}>
                  {section.description}
                </div>
              </div>
            </Component>
          );
        })}
        </div>

        {/* Tools Section */}
        <div className="pt-4 space-y-2 lg:space-y-1">
          {/* Section Label — only when expanded */}
          <div className={`px-3 mb-2 ${!isDesktopExpanded ? 'hidden lg:hidden' : 'lg:block'}`}>
            <h3 className="text-[10px] font-black text-gray-400 dark:text-gray-500 uppercase tracking-[0.18em]">
              Tools
            </h3>
          </div>

          {toolSections.map((section) => {
            const Icon = section.icon;
            const isActive = activeSection === section.id;
            const isExternal = (section as any).external === true;

            const Component = isExternal ? motion.a : motion.button;
            const componentProps = isExternal
              ? {
                  href: section.route,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  onClick: () => {
                    if (isMobileMenuOpen) {
                      setIsOpen(false);
                    }
                  }
                }
              : {
                  onClick: () => handleNavigation(section.id),
                  onMouseEnter: () => {
                    if (!isExternal && section.route.startsWith('/')) {
                      router.prefetch(section.route);
                      preloadOnHover(section.id);
                      // Prefetch jobs data when hovering over Jobs-adjacent tools
                      if (section.id === 'documents' || section.id === 'tracker') {
                        prefetchJobs();
                      }
                    }
                  }
                };

            return (
              <Component
                key={section.id}
                {...componentProps}
                className={`w-full flex items-center gap-4 px-5 py-4 rounded-xl transition-all duration-200 text-left outline-none focus:outline-none focus:ring-0 focus:shadow-none hover:shadow-none !shadow-none ${
                  isDesktopExpanded ? 'lg:px-4 lg:py-3 lg:justify-start' : 'lg:px-3 lg:py-3 lg:justify-center'
                } ${
                  isActive
                    ? 'bg-[#013f2e]/10 dark:bg-white/10 border border-[#013f2e]/30 dark:border-[#36D39B] text-[#013f2e] dark:text-[#36D39B]'
                    : 'text-gray-700 dark:text-gray-200 hover:text-gray-900 dark:hover:text-white hover:bg-gray-50 dark:hover:bg-gray-700/50'
                }`}
                style={{ outline: 'none', boxShadow: 'none' }}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
              >
                <Icon className={`w-6 h-6 lg:w-5 lg:h-5 flex-shrink-0 ${isActive ? 'text-[#013f2e] dark:text-[#36D39B]' : ''}`} />
                <div className={`flex-1 min-w-0 ${!isDesktopExpanded ? 'lg:hidden' : ''}`}>
                  <div className="text-small font-semibold truncate flex items-baseline gap-1">
                    <span>{section.name}</span>
                    {section.badge && (
                      <span className="px-1.5 py-0.5 text-[9px] font-black bg-[#36D39B] text-white rounded-full leading-none ml-1">
                        {section.badge}
                      </span>
                    )}
                    {isExternal && <ExternalLink className="w-3 h-3 opacity-60 ml-1" />}
                  </div>
                  <div
                    className={`text-small truncate mt-0.5 ${
                      isActive
                        ? 'text-[#013f2e]/80 dark:text-[#36D39B]/70'
                        : 'text-gray-500 dark:text-gray-400'
                    }`}
                  >
                    {section.description}
                  </div>
                </div>
              </Component>
            );
          })}
        </div>
      </nav>


      {/* Payment Past Due Banner - Show for past_due/unpaid subscriptions */}
      {(() => {
        const planStatus = userData?.subscription?.status || 'active';
        const isPastDue = planStatus === 'past_due' || planStatus === 'unpaid';

        if (isPastDue) {
          return (
            <div className="px-4 pb-3">
              <PaymentPastDueBanner
                amount={userData?.subscription?.purchasePrice}
                currency={userData?.subscription?.purchaseCurrency || 'USD'}
                dueDate={userData?.subscription?.endDate}
              />
            </div>
          );
        }
        return null;
      })()}

      {/* Membership Card - Show for all users on expanded desktop */}
      {!showSubscriptionModal && !isAnyPaymentModalOpen && (
        <div className="px-4 pb-3">
          {(() => {
            // Use creditInfo.planKey (server-authoritative, respects admin role) -> billingData -> userData
            const subscription = billingData?.subscription;
            const planStatus = isAdmin
              ? 'active'
              : (subscription?.status || userData?.subscription?.status || 'active');

            // Don't show membership card if subscription is past_due (PaymentPastDueBanner handles that)
            if (planStatus === 'past_due' || planStatus === 'unpaid') {
              return null;
            }

            // Don't show card if credit info is still loading or not available
            if (creditInfoLoading || !creditInfo) {
              return null;
            }

            const currentPlan = isAdmin
              ? 'focused_yearly'
              : (creditInfo?.planKey || subscription?.planKey || userData?.subscription?.planKey || userData?.currentPlanKey || 'free');

            // Calculate time remaining for annual pass (updates with currentTime state)
            const getTimeRemaining = () => {
              if (currentPlan !== 'focused_yearly' && currentPlan !== 'focused_yearly') return null;

              const accessExpiresAt = userData?.subscription?.accessExpiresAt;
              if (!accessExpiresAt) return null;

              const expiryDate = new Date(accessExpiresAt);
              const diffTime = expiryDate.getTime() - currentTime.getTime();

              if (diffTime <= 0) return { hours: 0, minutes: 0 };

              const hours = Math.floor(diffTime / (1000 * 60 * 60));
              const minutes = Math.floor((diffTime % (1000 * 60 * 60)) / (1000 * 60));

              return { hours, minutes };
            };

            const timeRemaining = getTimeRemaining();
            const isAnnual = currentPlan === 'focused_yearly' || currentPlan === 'focused_yearly';
            const isExpired = isAnnual && timeRemaining && timeRemaining.hours === 0 && timeRemaining.minutes === 0;

            // Urgency indicators
            const isUrgent = isAnnual && timeRemaining && timeRemaining.hours < 3;

            // Use the utility function to get plan display name
            const planDisplayName = (planKey: string) => {
              // Map old billing keys to canonical plan keys
              if (planKey.includes('focused')) return getPlanLabel('focused');
              if (planKey.includes('starter')) return getPlanLabel('starter');
              return getPlanLabel('free');
            };

            // Common usage data
            const remaining = isAdmin ? -1 : creditInfo.remaining;
            const limit = isAdmin ? -1 : creditInfo.limit;
            const isUnlimited = isAdmin || limit === -1 || remaining === -1;
            const hasCredits = isUnlimited || remaining > 0;
            const used = creditInfo.used !== undefined
              ? creditInfo.used
              : Math.max(0, (limit > 0 && remaining >= 0 ? limit - remaining : 0));
            const totalCreated = creditInfo.totalCreated ?? used ?? 0;
            const progressPercent = !isUnlimited && limit > 0
              ? Math.min(100, (used / limit) * 100)
              : 0;
            const nextReset = creditInfo.nextResetDate ? new Date(creditInfo.nextResetDate) : null;

            // Canonical monthly auto-apply / free quota shared with Jobs Hub
            const autoApplyQuota = getAutoApplyUsage();
            const monthlyLimit = isAdmin || autoApplyQuota.isUnlimited ? -1 : autoApplyQuota.limit;
            const monthlyUsed = autoApplyQuota.used;
            const monthlyRemaining = monthlyLimit === -1
              ? -1
              : (autoApplyQuota.remaining ?? Math.max(0, monthlyLimit - monthlyUsed));
            const monthlyUnlimited = isAdmin || monthlyLimit === -1 || monthlyRemaining === -1;
            const hasMonthlyQuota = monthlyUnlimited || monthlyRemaining > 0;
            const monthlyProgressPercent = !monthlyUnlimited && monthlyLimit > 0
              ? Math.min(100, (monthlyUsed / monthlyLimit) * 100)
              : 0;
            const monthlyResetLabel = autoApplyQuota.resetAt
              ? formatResetLabel(autoApplyQuota.resetAt, 'Resets')
              : null;

            // Free plan card
            if (currentPlan === 'free') {
              // Determine what user can do based on canonical monthly quota
              const canCreateMasterCV = true; // Profile CV is always free
              const canAddJob = hasMonthlyQuota;
              const canCreateStandaloneCV = true; // Standalone CVs are free (unlimited for free tier)

              return (
                <div className={`hidden ${isDesktopExpanded ? 'lg:block' : ''} rounded-2xl p-3 text-white border-2 border-white/20`} style={{ backgroundColor: '#603a86' }}>
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-small font-semibold">
                      Your Free Plan
                    </div>
                    {monthlyResetLabel && !monthlyUnlimited && (
                      <span className="text-[10px] text-white/75 bg-white/10 px-1.5 py-0.5 rounded-full">
                        {monthlyResetLabel}
                      </span>
                    )}
                  </div>

                  {!monthlyUnlimited && monthlyLimit > 0 && (
                    <div className="mb-3">
                      <div className="flex items-center justify-between text-[11px] text-white/80 mb-1">
                        <span>Monthly Auto-Apply</span>
                        <span>{monthlyUsed}/{monthlyLimit}</span>
                      </div>
                      <div className="h-2 bg-white/20 rounded-full overflow-hidden">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${monthlyProgressPercent}%` }}
                          transition={{ duration: 0.5 }}
                          className="h-2 bg-white rounded-full"
                        />
                      </div>
                    </div>
                  )}

                  {!hasMonthlyQuota && (
                    <div className="text-small text-yellow-300 mb-2 font-medium">
                      ⚠️ Monthly free Auto-Apply quota reached. Upgrade to Focused for unlimited access.
                    </div>
                  )}

                  <div className="text-small font-semibold mb-1.5">
                    What you can do:
                  </div>

                  <ul className="text-small text-white/90 space-y-0.5 mb-3">
                    <li className="flex items-center gap-1.5">
                      {canCreateMasterCV ? '✓' : '✗'}
                      <span className={canCreateMasterCV ? '' : 'opacity-50'}>Create Profile CV (Free Forever)</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      {canAddJob ? '✓' : '✗'}
                      <span className={canAddJob ? '' : 'opacity-50'}>
                        {monthlyUnlimited
                          ? 'Unlimited monthly auto-applies'
                          : `${monthlyRemaining} of ${monthlyLimit} monthly auto-applies left`}
                      </span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      {canCreateStandaloneCV ? '✓' : '✗'}
                      <span className={canCreateStandaloneCV ? '' : 'opacity-50'}>Create 1 standalone CV</span>
                    </li>
                  </ul>

                  <div className="space-y-2">
                    <motion.button
                      onClick={() => {
                        setPreselectedPlanKey('focused_yearly');
                        setShowSubscriptionModal(true);
                      }}
                      className="w-full bg-white/20 hover:bg-white/30 text-white text-small font-semibold py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5"
                      whileHover={{ scale: 1.03 }}
                      whileTap={{ scale: 0.97 }}
                    >
                      <Star className="w-3 h-3" />
                      Go Yearly
                    </motion.button>

                    <motion.button
                      onClick={() => {
                        setPreselectedPlanKey('focused_monthly');
                        setShowSubscriptionModal(true);
                      }}
                      className="w-full bg-white/20 hover:bg-white/30 text-white text-small font-semibold py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5"
                      whileHover={{ scale: 1.03 }}
                      whileTap={{ scale: 0.97 }}
                    >
                      <Zap className="w-3 h-3" />
                      Go Monthly
                    </motion.button>

                    <motion.button
                      onClick={() => {
                        setPreselectedPlanKey(undefined);
                        setShowSubscriptionModal(true);
                      }}
                      className="w-full bg-white/20 hover:bg-white/30 text-white text-small font-semibold py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5"
                      whileHover={{ scale: 1.03 }}
                      whileTap={{ scale: 0.97 }}
                    >
                      <Zap className="w-3 h-3" />
                      View All Plans
                    </motion.button>
                  </div>
                </div>
              );
            }

            // Yearly plan card
            if (currentPlan === 'focused_yearly') {
              return (
                <motion.div
                  className={`hidden ${isDesktopExpanded ? 'lg:block' : ''} bg-gradient-to-r ${isUrgent ? 'from-red-500 to-red-600' : 'from-purple-500 to-purple-600'} rounded-2xl p-3 text-white border-2 ${isUrgent ? 'border-red-300' : 'border-white/20'}`}
                  animate={isUrgent ? {
                    boxShadow: ['0 0 0px rgba(239, 68, 68, 0.4)', '0 0 12px rgba(239, 68, 68, 0.6)', '0 0 0px rgba(239, 68, 68, 0.4)']
                  } : {}}
                  transition={{ duration: 2, repeat: Infinity }}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-1.5">
                      {isUrgent && <AlertCircle className="w-3.5 h-3.5 animate-pulse" />}
                      <div className="text-small font-semibold">
                        {isAdmin ? 'Admin Plan' : 'Yearly Plan'}
                      </div>
                    </div>
                    {isAdmin ? (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/20">
                        Unlimited
                      </span>
                    ) : timeRemaining && (
                      <div className={`flex items-center gap-1 text-small font-bold px-2 py-1 rounded-full ${isUrgent ? 'bg-red-400/30' : 'bg-white/20'
                        }`}>
                        <Clock className="w-3 h-3" />
                        <span>
                          {isExpired ? 'Expired' : `${timeRemaining.hours}h ${timeRemaining.minutes}m`}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="text-small text-white/95 mb-2 leading-relaxed">
                    <span>
                      {isAdmin
                        ? `Tracking ${totalCreated} active ${totalCreated === 1 ? 'job' : 'jobs'} with full system access.`
                        : <>We have created tailored Resumes/CLs for <span className="font-bold">{totalCreated}</span> {totalCreated === 1 ? 'job' : 'jobs'} for you.</>}
                    </span>
                  </div>

                  {!isUnlimited && limit > 0 && (
                    <div className="mb-3">
                      <div className="flex items-center justify-between text-[11px] text-white/85 mb-1">
                        <span>Feature usage</span>
                        <span>{used}/{limit}</span>
                      </div>
                      <div className="h-2 bg-white/20 rounded-full overflow-hidden">
                        <div
                          style={{ width: `${progressPercent}%` }}
                          className="h-2 bg-white rounded-full transition-all duration-300"
                        />
                      </div>
                    </div>
                  )}

                  {!hasCredits && !isExpired && (
                    <div className="text-small text-yellow-200 mb-2 font-medium">
                      ⚠️ Feature limit reached. Upgrade to continue.
                    </div>
                  )}

                  {!isAdmin && (
                    <>
                      <div className="text-small text-white/95 mb-2.5 leading-relaxed">
                        {isUrgent ? (
                          <span className="font-medium">Your yearly plan is about to expire. Upgrade to lifetime for permanent access.</span>
                        ) : (
                          <span>Enjoying your yearly access? Upgrade to lifetime to never worry about renewals again!</span>
                        )}
                      </div>

                      <motion.button
                        onClick={() => setShowSubscriptionModal(true)}
                        className={`w-full text-white text-small font-semibold py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5 ${isUrgent
                          ? 'bg-white text-red-600 hover:bg-red-50 shadow-lg'
                          : 'bg-white/20 hover:bg-white/30'
                          }`}
                        whileHover={{ scale: 1.03 }}
                        whileTap={{ scale: 0.97 }}
                      >
                        <Zap className="w-3 h-3" />
                        {isUrgent ? 'Upgrade Now' : 'Upgrade'}
                      </motion.button>
                    </>
                  )}
                </motion.div>
              );
            }

            // Monthly plan card (with upsell)
            if (currentPlan === 'focused_monthly') {
              return (
                <div className={`hidden ${isDesktopExpanded ? 'lg:block' : ''} rounded-2xl p-3 bg-gradient-to-br from-blue-500 to-blue-600 text-white border-2 border-white/20`}>
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <div className="text-small font-semibold">Monthly Plan</div>
                      <div className="text-small text-white/80">Focused subscriber</div>
                    </div>
                    {nextReset && (
                      <div className="text-[10px] text-white/70 bg-white/10 px-2 py-1 rounded-full">
                        Renews {nextReset.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                      </div>
                    )}
                  </div>

                  <div className="bg-white/15 rounded-xl p-3 mb-2">
                    <div className="text-small text-white/80 mb-0.5">
                      Jobs created this month
                    </div>
                    <div className="text-h3 font-bold">
                      {totalCreated}
                    </div>
                    <div className="text-[10px] text-white/70 mt-0.5">
                      Unlimited access
                    </div>
                  </div>

                  <div className="text-small text-white/90 mb-2.5 leading-relaxed">
                    <span className="font-medium">💡 Save up to 40% with quarterly or yearly plans!</span>
                  </div>

                  <motion.button
                    onClick={() => setShowSubscriptionModal(true)}
                    className="w-full bg-white/20 hover:bg-white/30 text-white text-small font-semibold py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5"
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.97 }}
                  >
                    <Zap className="w-3 h-3" />
                    Upgrade & Save
                  </motion.button>
                </div>
              );
            }

            // Quarterly plan card (no upsell)
            if (currentPlan === 'focused_quarterly') {
              return (
                <div className={`hidden ${isDesktopExpanded ? 'lg:block' : ''} rounded-2xl p-3 bg-gradient-to-br from-green-500 to-green-600 text-white border-2 border-white/20`}>
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <div className="text-small font-semibold">Quarterly Plan</div>
                      <div className="text-small text-white/80">Focused subscriber</div>
                    </div>
                    {nextReset && (
                      <div className="text-[10px] text-white/70 bg-white/10 px-2 py-1 rounded-full">
                        Renews {nextReset.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                      </div>
                    )}
                  </div>

                  <div className="bg-white/15 rounded-xl p-3 mb-2">
                    <div className="text-small text-white/80 mb-0.5">
                      Jobs created this quarter
                    </div>
                    <div className="text-h3 font-bold">
                      {totalCreated}
                    </div>
                    <div className="text-[10px] text-white/70 mt-0.5">
                      Unlimited access
                    </div>
                  </div>

                  <div className="text-small text-white/90 leading-relaxed">
                    <span>Quarterly plan • Unlimited job creation & Resume/Cover Letter generation</span>
                  </div>
                </div>
              );
            }

            // Yearly plan card (no upsell, best value badge)
            if (currentPlan === 'focused_yearly') {
              return (
                <div className={`hidden ${isDesktopExpanded ? 'lg:block' : ''} rounded-2xl p-3 bg-gradient-to-br from-amber-500 to-amber-600 text-white border-2 border-amber-300/50 relative overflow-hidden`}>
                  {/* Best Value Badge */}
                  <div className="absolute -right-8 top-2 bg-white/20 text-white text-[9px] font-bold px-8 py-0.5 rotate-45 transform">
                    BEST VALUE
                  </div>

                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <div className="text-small font-semibold">Yearly Plan</div>
                      <div className="text-small text-white/80">Focused subscriber</div>
                    </div>
                    {nextReset && (
                      <div className="text-[10px] text-white/70 bg-white/10 px-2 py-1 rounded-full">
                        Renews {nextReset.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                      </div>
                    )}
                  </div>

                  <div className="bg-white/15 rounded-xl p-3 mb-2">
                    <div className="text-small text-white/80 mb-0.5">
                      Jobs created this year
                    </div>
                    <div className="text-h3 font-bold">
                      {totalCreated}
                    </div>
                    <div className="text-[10px] text-white/70 mt-0.5">
                      Unlimited access
                    </div>
                  </div>

                  <div className="text-small text-white/90 leading-relaxed">
                    <span>Annual plan • Best value with unlimited access all year</span>
                  </div>
                </div>
              );
            }

            // Starter Monthly plan card
            if (currentPlan === 'starter_monthly') {
              return (
                <div className={`hidden ${isDesktopExpanded ? 'lg:block' : ''} rounded-2xl p-3 text-white border-2 border-white/20 bg-gradient-to-br from-indigo-600 to-purple-700`}>
                  <div className="text-small font-semibold mb-1">
                    Starter
                  </div>
                    <div className="text-[11px] text-white/80 mb-2">
                      Free Plan ($0/mo)
                    </div>

                  {!monthlyUnlimited && monthlyLimit > 0 && (
                    <div className="mb-3">
                      <div className="flex items-center justify-between text-[11px] text-white/80 mb-1">
                        <span>Monthly Auto-Apply</span>
                        <span>{monthlyUsed}/{monthlyLimit}</span>
                      </div>
                      <div className="h-2 bg-white/20 rounded-full overflow-hidden">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${monthlyProgressPercent}%` }}
                          transition={{ duration: 0.5 }}
                          className="h-2 bg-white rounded-full"
                        />
                      </div>
                    </div>
                  )}

                  {!hasMonthlyQuota && (
                    <div className="text-small text-yellow-300 mb-2 font-medium">
                       ⚠️ Monthly limit reached. Upgrade to Focused.
                    </div>
                  )}

                  <p className="text-[10px] text-white/80 leading-snug mb-3">
                     You are on the Free Starter plan. You will receive $0 invoice receipts.
                  </p>

                  <div className="text-[11px] font-semibold mb-1.5">
                    What you can do:
                  </div>

                  <ul className="text-[11px] text-white/90 space-y-0.5 mb-3 list-none p-0">
                    <li className="flex items-center gap-1.5">
                      <span>✓</span>
                      <span>Create Profile CV</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <span>✓</span>
                      <span>
                        {monthlyUnlimited
                          ? 'Unlimited monthly auto-applies'
                          : `${monthlyRemaining} of ${monthlyLimit} monthly auto-applies left`}
                      </span>
                    </li>
                  </ul>

                  <div className="space-y-2">
                    <motion.button
                      onClick={() => {
                        setPreselectedPlanKey('focused_monthly');
                        setShowSubscriptionModal(true);
                      }}
                      className="w-full bg-white/20 hover:bg-white/30 text-white text-small font-semibold py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5"
                      whileHover={{ scale: 1.03 }}
                      whileTap={{ scale: 0.97 }}
                    >
                      <Star className="w-3 h-3" />
                      Upgrade to Focused
                    </motion.button>

                    <motion.button
                      onClick={() => {
                        setPreselectedPlanKey(undefined);
                        setShowSubscriptionModal(true);
                      }}
                      className="w-full bg-white/20 hover:bg-white/30 text-white text-small font-semibold py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5"
                      whileHover={{ scale: 1.03 }}
                      whileTap={{ scale: 0.97 }}
                    >
                      <Zap className="w-3 h-3" />
                      View All Plans
                    </motion.button>
                  </div>
                </div>
              );
            }

            // Starter Yearly plan card
            if (currentPlan === 'starter_yearly') {
              return (
                <div className={`hidden ${isDesktopExpanded ? 'lg:block' : ''} rounded-2xl p-3 text-white border-2 border-white/20 bg-gradient-to-br from-lime-600 to-lime-700`}>
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <div className="text-small font-semibold">Starter Yearly</div>
                      <div className="text-[11px] text-white/80">Active subscriber</div>
                    </div>
                    {nextReset && (
                      <div className="text-[10px] text-white/70 bg-white/10 px-2 py-1 rounded-full">
                        Renews {nextReset.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                      </div>
                    )}
                  </div>

                  <div className="bg-white/15 rounded-xl p-3 mb-2">
                    <div className="text-small text-white/80 mb-0.5">Resumes created this year</div>
                    <div className="text-h3 font-bold">{totalCreated}</div>
                    <div className="text-[10px] text-white/70 mt-0.5">Unlimited Resumes & Cover Letters</div>
                  </div>

                  <div className="text-small text-white/90 leading-relaxed mb-3">
                    <span>Starter Yearly • No Job Tracker included. Upgrade to Focused/Smart for Job Tracker.</span>
                  </div>

                  <motion.button
                    onClick={() => {
                      setPreselectedPlanKey('focused_yearly');
                      setShowSubscriptionModal(true);
                    }}
                    className="w-full bg-white/20 hover:bg-white/30 text-white text-small font-semibold py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5"
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.97 }}
                  >
                    <Zap className="w-3 h-3" />
                    Upgrade to Focused
                  </motion.button>
                </div>
              );
            }

            // Fallback for any other plan types
            return null;
          })()}
        </div>
      )}

      {/* User Profile Section */}
      <div className="border-t border-gray-200 dark:border-gray-700 overflow-visible relative">
        {/* Mobile: Individual buttons for Settings, Theme, and Sign Out */}
        <div className="lg:hidden p-6 space-y-2">
          {/* Settings Button */}
          <motion.button
            onClick={handleSettingsClick}
            className="w-full flex items-center gap-4 px-5 py-4 rounded-xl transition-all duration-200 text-left text-gray-700 dark:text-gray-200 hover:text-gray-900 dark:hover:text-white hover:bg-gray-50 dark:hover:bg-gray-700/50"
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
          >
            <Settings className="w-6 h-6 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-body font-medium truncate">Settings</div>
              <div className="text-small text-gray-500 dark:text-gray-400 truncate mt-0.5">
                Manage your account
              </div>
            </div>
          </motion.button>

          {/* Theme Toggle Button */}
          <motion.button
            onClick={toggleTheme}
            className="w-full flex items-center gap-4 px-5 py-4 rounded-xl transition-all duration-200 text-left text-gray-700 dark:text-gray-200 hover:text-gray-900 dark:hover:text-white hover:bg-gray-50 dark:hover:bg-gray-700/50 outline-none focus:outline-none focus:ring-0 focus:shadow-none hover:shadow-none !shadow-none"
            style={{ outline: 'none', boxShadow: 'none' }}
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
          >
            {theme === 'dark' ? (
              <Sun className="w-6 h-6 flex-shrink-0" />
            ) : (
              <Moon className="w-6 h-6 flex-shrink-0" />
            )}
            <div className="flex-1 min-w-0">
              <div className="text-body font-medium truncate">
                {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
              </div>
              <div className="text-small text-gray-500 dark:text-gray-400 truncate mt-0.5">
                Switch theme
              </div>
            </div>
          </motion.button>

          {/* Sign Out Button */}
          <motion.button
            onClick={handleSignOut}
            className="w-full flex items-center gap-4 px-5 py-4 rounded-xl transition-all duration-200 text-left text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-900/20 outline-none focus:outline-none focus:ring-0 focus:shadow-none hover:shadow-none !shadow-none"
            style={{ outline: 'none', boxShadow: 'none' }}
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
          >
            <LogOut className="w-6 h-6 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-body font-medium truncate">Sign Out</div>
              <div className="text-small text-red-500 dark:text-red-400 truncate mt-0.5">
                Log out of your account
              </div>
            </div>
          </motion.button>
        </div>

        {/* Desktop xl+: Collapsible menu above avatar */}
        <div className="hidden lg:block">
          {/* Menu Items - Above Avatar */}
          <AnimatePresence>
            {isUserMenuExpanded && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden"
                onMouseEnter={handleMenuContentMouseEnter}
                onMouseLeave={handleMenuContentMouseLeave}
              >
                <div className={`p-2 xl:p-3 ${isDesktopExpanded ? 'lg:p-4' : ''} space-y-1`}>
                  {/* View Profile - Only show on expanded desktop */}
                  <motion.button
                    onClick={handleProfileClick}
                    className={`hidden ${isDesktopExpanded ? 'lg:flex' : ''} w-full items-center gap-3 px-3 py-2.5 rounded-xl transition-all duration-200 text-left text-gray-700 dark:text-gray-200 hover:text-gray-900 dark:hover:text-white hover:bg-gray-50 dark:hover:bg-gray-700/50`}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                  >
                    <User className="w-5 h-5 flex-shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="text-small font-medium truncate">View Profile</div>
                    </div>
                  </motion.button>

                  {/* Settings */}
                  <motion.button
                    onClick={handleSettingsClick}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 ${isDesktopExpanded ? 'lg:justify-start' : 'lg:justify-center'} rounded-xl transition-all duration-200 text-left text-gray-700 dark:text-gray-200 hover:text-gray-900 dark:hover:text-white hover:bg-gray-50 dark:hover:bg-gray-700/50`}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                  >
                    <Settings className="w-5 h-5 flex-shrink-0" />
                    <div className={`flex-1 min-w-0 hidden ${isDesktopExpanded ? 'lg:block' : ''}`}>
                      <div className="text-small font-medium truncate">Settings</div>
                    </div>
                  </motion.button>

                  {/* Theme - Icon button for xl, toggle for expanded desktop */}
                  {/* xl: Icon button only */}
                  <motion.button
                    onClick={toggleTheme}
                    className={`lg:flex ${isDesktopExpanded ? 'lg:hidden' : ''} w-full items-center gap-3 px-3 py-2.5 lg:justify-center rounded-xl transition-all duration-200 text-left text-gray-700 dark:text-gray-200 hover:text-gray-900 dark:hover:text-white hover:bg-gray-50 dark:hover:bg-gray-700/50`}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    aria-label="Toggle theme"
                  >
                    {theme === 'dark' ? (
                      <Sun className="w-5 h-5 flex-shrink-0" />
                    ) : (
                      <Moon className="w-5 h-5 flex-shrink-0" />
                    )}
                  </motion.button>

                  {/* expanded desktop: Toggle switch */}
                  <div className={`hidden ${isDesktopExpanded ? 'lg:flex' : ''} items-center justify-between px-3 py-2.5 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors`}>
                    <div className="flex items-center gap-3">
                      {theme === 'dark' ? (
                        <Sun className="w-5 h-5 text-gray-600 dark:text-gray-400 flex-shrink-0" />
                      ) : (
                        <Moon className="w-5 h-5 text-gray-600 dark:text-gray-400 flex-shrink-0" />
                      )}
                      <span className="text-small text-gray-700 dark:text-gray-300">Theme</span>
                    </div>
                    <button
                      onClick={toggleTheme}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-lime-500 focus:ring-offset-2 cursor-pointer ${theme === 'dark'
                        ? 'bg-lime-500'
                        : 'bg-gray-200 dark:bg-gray-700'
                        }`}
                      type="button"
                      aria-label="Toggle theme"
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${theme === 'dark' ? 'translate-x-6' : 'translate-x-1'
                          }`}
                      />
                    </button>
                  </div>

                  {/* Sign Out */}
                  <motion.button
                    onClick={handleSignOut}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 ${isDesktopExpanded ? 'lg:justify-start' : 'lg:justify-center'} rounded-xl transition-all duration-200 text-left text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-900/20`}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                  >
                    <LogOut className="w-5 h-5 flex-shrink-0" />
                    <div className={`flex-1 min-w-0 hidden ${isDesktopExpanded ? 'lg:block' : ''}`}>
                      <div className="text-small font-medium truncate">Sign Out</div>
                    </div>
                  </motion.button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* User Avatar - At the bottom, clickable to toggle menu */}
          <div className={`p-4 xl:p-3 ${isDesktopExpanded ? 'lg:p-4' : ''}`}>
            <motion.button
              onClick={() => setIsUserMenuExpanded(!isUserMenuExpanded)}
              onMouseEnter={handleUserMenuMouseEnter}
              onMouseLeave={handleUserMenuMouseLeave}
              className={`w-full flex items-center focus:outline-none rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors p-2 ${isDesktopExpanded ? 'lg:justify-start lg:gap-3 gap-3' : 'lg:justify-center lg:gap-0 gap-3'}`}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
            >
              <UserAvatar
                src={getUserAvatar(userData)}
                name={getUserDisplayName(userData)}
                size="sm"
                className={`cursor-pointer hover:ring-2 hover:ring-lime-500 transition-all flex-shrink-0 ${isDesktopExpanded ? 'lg:mx-0' : 'lg:mx-auto'}`}
              />
              {/* User Info - Only show when sidebar is fully expanded */}
              <div className={`flex-1 min-w-0 hidden ${isDesktopExpanded ? 'lg:block' : ''}`}>
                <div className="text-small font-medium text-gray-900 dark:text-white truncate">
                  {getUserDisplayName(userData)}
                </div>
                <div className="text-small text-gray-500 dark:text-gray-400 truncate">
                  {userData?.email || ''}
                </div>
              </div>
              {/* Chevron Icon - Only show when sidebar is fully expanded */}
              <motion.div
                animate={{ rotate: isUserMenuExpanded ? 180 : 0 }}
                transition={{ duration: 0.2 }}
                className={`flex-shrink-0 hidden ${isDesktopExpanded ? 'lg:block' : ''}`}
              >
                <ChevronDown className="w-4 h-4 text-gray-500 dark:text-gray-400" />
              </motion.div>
            </motion.button>
          </div>
        </div>
      </div>

      {/* Subscription Modal */}
      <UniversalPaymentModal
        isOpen={showSubscriptionModal}
        onClose={() => {
          setShowSubscriptionModal(false);
          setPreselectedPlanKey(undefined);
        }}
        preselectedPlanKey={preselectedPlanKey}
        // Use billing data subscription as source of truth, fallback to userData
        currentUserPlan={billingData?.subscription?.planKey || userData?.subscription?.planKey || userData?.currentPlanKey || 'free'}
        onSuccess={() => {
          setShowSubscriptionModal(false);
          setPreselectedPlanKey(undefined);
          refetchBillingData();
          // Refresh user data to update plan info
          if (userData) {
            window.dispatchEvent(new CustomEvent('userProfileUpdated', {
              detail: { refreshUserData: true }
            }));
          }
        }}
        // Pass pricing data to avoid duplicate API calls
        plans={pricingHookResult.plans}
        promotionalOffers={pricingHookResult.promotionalOffers}
        locationData={pricingHookResult.locationData}
        regionalPricing={pricingHookResult.regionalPricing}
        getRegionalPrice={pricingHookResult.getRegionalPrice}
        getMonthlyEquivalent={pricingHookResult.getMonthlyEquivalent}
        getCurrencySymbol={pricingHookResult.getCurrencySymbol}
        getEffectivePrice={pricingHookResult.getEffectivePrice}
        hasPromotionalPricing={pricingHookResult.hasPromotionalPricing}
      />
    </div>
  );
};

export default OptimizedNavigation;
