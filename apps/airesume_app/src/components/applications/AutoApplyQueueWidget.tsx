'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  Minimize2,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import CompanyLogo from '@/components/ui/CompanyLogo';
import { useQueryClient } from '@tanstack/react-query';
import {
  invalidateApplicationProgress,
  useApplicationProgress,
} from '@/hooks/useApplicationProgress';
import type { ApplicationProgress } from '@/lib/applications/live-progress';
import { useJobLiveStatusStore } from '@/lib/stores/jobLiveStatusStore';
import { useAutoApplyTrayStore } from '@/lib/stores/autoApplyTrayStore';
import { isToastSuppressedPath } from '@/lib/utils/toast-suppression';
import { toast } from '@/hooks/use-toast';

interface QueueDisplayItem {
  key: string;
  applicationId?: string;
  jobId?: string;
  jobTitle: string;
  company: string;
  jobUrl?: string;
  progress: ApplicationProgress;
  isOptimistic: boolean;
}

const OPTIMISTIC_LIVE_STEPS = new Set([
  'saving',
  'tailoring_cv',
  'tailoring_cover_letter',
  'applying',
  'queued',
  'matching',
  'tailoring',
  'submitting',
  'failed',
]);

function RingAvatar({
  item,
  size = 24,
}: {
  item: QueueDisplayItem;
  size?: number;
}) {
  const { progress } = item;
  const strokeWidth = size <= 28 ? 2 : 2.5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const pct = Math.max(6, Math.min(100, progress.percent || 10));
  const dashOffset = circumference * (1 - pct / 100);

  const ringColor =
    progress.state === 'failed'
      ? '#ef4444'
      : progress.state === 'waiting_user'
        ? '#f59e0b'
        : progress.state === 'done'
          ? '#10b981'
          : '#84cc16';

  return (
    <div
      className="relative flex items-center justify-center shrink-0 rounded-full bg-zinc-900"
      style={{ width: size, height: size }}
      title={`${item.company} — ${item.jobTitle} (${progress.percent}%)`}
    >
      <svg
        className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.14)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={ringColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-[stroke-dashoffset] duration-300"
        />
      </svg>
      <div className="rounded-full overflow-hidden flex items-center justify-center">
        <CompanyLogo company={item.company} size={Math.max(14, size - 8)} />
      </div>
    </div>
  );
}

export default function AutoApplyQueueWidget() {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: session, status } = useSession();
  const isAuthenticated = status === 'authenticated' && !!session?.user;
  const suppressed = isToastSuppressedPath(pathname, isAuthenticated);

  const { all, isError } = useApplicationProgress({
    enabled: isAuthenticated && !suppressed,
  });
  const liveStatuses = useJobLiveStatusStore((s) => s.statuses);
  const clearLiveStatus = useJobLiveStatusStore((s) => s.clearStatus);
  const setTrayState = useAutoApplyTrayStore((s) => s.setTrayState);

  const [isMinimized, setIsMinimized] = useState(true);
  const [listExpanded, setListExpanded] = useState(true);
  const [dismissedKeys, setDismissedKeys] = useState<Set<string>>(() => new Set());
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null);
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const [carouselOffset, setCarouselOffset] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const prevItemCountRef = useRef(0);
  const prevStatesRef = useRef<Map<string, string>>(new Map());
  const hasInitializedItemsRef = useRef(false);
  const autoCollapseTimerRef = useRef<number | null>(null);

  const clearAutoCollapseTimer = useCallback(() => {
    if (autoCollapseTimerRef.current !== null) {
      window.clearTimeout(autoCollapseTimerRef.current);
      autoCollapseTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearAutoCollapseTimer();
    };
  }, [clearAutoCollapseTimer]);

  const items: QueueDisplayItem[] = useMemo(() => {
    const out: QueueDisplayItem[] = [];
    const seenJobIds = new Set<string>();

    for (const p of all) {
      if (p.phase === 'saved' && p.state === 'idle') continue;
      if (dismissedKeys.has(p.applicationId)) continue;
      if (p.jobId) seenJobIds.add(String(p.jobId));

      out.push({
        key: p.applicationId,
        applicationId: p.applicationId,
        jobId: p.jobId,
        jobTitle: p.jobTitle || 'Role Application',
        company: p.company || 'Employer',
        jobUrl: p.jobUrl,
        progress: p,
        isOptimistic: false,
      });
    }

    for (const [jobId, live] of Object.entries(liveStatuses)) {
      if (!OPTIMISTIC_LIVE_STEPS.has(live.step)) continue;
      if (seenJobIds.has(jobId) || dismissedKeys.has(`opt:${jobId}`)) continue;

      const isFailed = live.step === 'failed';
      const synthetic: ApplicationProgress = {
        applicationId: `opt:${jobId}`,
        jobId,
        jobTitle: live.jobTitle || 'Job Application',
        company: live.company || 'Employer',
        jobUrl: live.jobUrl,
        phase:
          live.step === 'saving' ||
          live.step === 'tailoring_cv' ||
          live.step === 'tailoring_cover_letter'
            ? 'documents'
            : 'queued',
        phaseLabel: live.title || 'Starting',
        liveText: live.description || "I'm preparing your application in the background…",
        percent: Math.max(8, Math.min(95, live.progress || 15)),
        state: isFailed ? 'failed' : 'running',
        substeps: [],
        isActive: true,
        updatedAt: new Date(live.createdAt || Date.now()).toISOString(),
      };

      out.push({
        key: `opt:${jobId}`,
        jobId,
        jobTitle: live.jobTitle || 'Job Application',
        company: live.company || 'Employer',
        jobUrl: live.jobUrl,
        progress: synthetic,
        isOptimistic: true,
      });
    }

    const priority = (p: ApplicationProgress) => {
      if (p.state === 'waiting_user' || p.state === 'failed') return 0;
      if (p.state === 'running') return 1;
      return 2;
    };

    return out.sort((a, b) => {
      const diff = priority(a.progress) - priority(b.progress);
      if (diff !== 0) return diff;
      return new Date(b.progress.updatedAt).getTime() - new Date(a.progress.updatedAt).getTime();
    });
  }, [all, liveStatuses, dismissedKeys]);

  // Publish active status card flag so NotificationContext suppresses overlapping job toasts
  useEffect(() => {
    const active = !suppressed && items.length > 0;
    setTrayState(active, items.length);
  }, [suppressed, items.length, setTrayState]);

  useEffect(() => {
    return () => {
      setTrayState(false, 0);
    };
  }, [setTrayState]);

  // Advance inline carousel smoothly when minimized and > 4 items exist
  useEffect(() => {
    if (!isMinimized || items.length <= 4) {
      setCarouselOffset(0);
      return;
    }
    const timer = window.setInterval(() => {
      setCarouselOffset((prev) => (prev + 1) % items.length);
    }, 3200);
    return () => window.clearInterval(timer);
  }, [isMinimized, items.length]);

  useEffect(() => {
    if (items.length > prevItemCountRef.current && prevItemCountRef.current === 0) {
      setListExpanded(true);
    }
    prevItemCountRef.current = items.length;
  }, [items.length]);

  // Expand briefly when a job finishes applying, keeping the widget collapsed by default otherwise
  useEffect(() => {
    const prevStates = prevStatesRef.current;

    if (!hasInitializedItemsRef.current) {
      if (items.length > 0) {
        for (const item of items) {
          prevStates.set(item.key, item.progress.state);
        }
        hasInitializedItemsRef.current = true;
      }
      return;
    }

    let newlyApplied = false;
    for (const item of items) {
      const prevState = prevStates.get(item.key);
      if (item.progress.state === 'done' && prevState !== 'done') {
        newlyApplied = true;
      }
      prevStates.set(item.key, item.progress.state);
    }

    if (newlyApplied) {
      clearAutoCollapseTimer();
      setIsMinimized(false);
      setListExpanded(true);
      autoCollapseTimerRef.current = window.setTimeout(() => {
        setIsMinimized(true);
        autoCollapseTimerRef.current = null;
      }, 6000);
    }
  }, [items, clearAutoCollapseTimer]);

  // Collapse dropdown on outside click or Escape when expanded
  useEffect(() => {
    if (isMinimized) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        clearAutoCollapseTimer();
        setIsMinimized(true);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearAutoCollapseTimer();
        setIsMinimized(true);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMinimized, clearAutoCollapseTimer]);

  const dismissItem = useCallback(
    (item: QueueDisplayItem) => {
      if (item.isOptimistic && item.jobId) {
        clearLiveStatus(item.jobId);
      }
      setDismissedKeys((prev) => {
        const next = new Set(prev);
        next.add(item.key);
        return next;
      });
    },
    [clearLiveStatus]
  );

  const clearFinished = useCallback(() => {
    setDismissedKeys((prev) => {
      const next = new Set(prev);
      for (const item of items) {
        if (item.progress.state === 'done' || item.progress.state === 'failed') {
          if (item.isOptimistic && item.jobId) {
            clearLiveStatus(item.jobId);
          }
          next.add(item.key);
        }
      }
      return next;
    });
  }, [items, clearLiveStatus]);

  const openJourneySidebarForItem = useCallback(
    (item: QueueDisplayItem) => {
      const targetId =
        item.applicationId && !item.isOptimistic ? item.applicationId : item.jobId;
      if (targetId) {
        router.push(`/dashboard/jobs?tab=applications&jobId=${encodeURIComponent(targetId)}`);
      } else {
        router.push('/dashboard/jobs?tab=applications');
      }
    },
    [router]
  );

  const handleAction = useCallback(
    async (item: QueueDisplayItem) => {
      const action = item.progress.action;
      if (!action) return;

      // "Take over" routes straight to the application's Journey Sidebar (and dismisses automation if requested)
      if (action.id === 'dismiss' && !action.label.toLowerCase().includes('manual')) {
        openJourneySidebarForItem(item);
        return;
      }

      if (action.id === 'dismiss' && action.label.toLowerCase().includes('manual') && item.jobUrl) {
        window.open(item.jobUrl, '_blank', 'noopener,noreferrer');
      }

      if (!item.applicationId || item.isOptimistic) {
        if (item.jobUrl) {
          window.open(item.jobUrl, '_blank', 'noopener,noreferrer');
        }
        dismissItem(item);
        return;
      }

      setBusyActionKey(item.key);
      setActionErrors((prev) => {
        const next = { ...prev };
        delete next[item.key];
        return next;
      });

      try {
        const res = await fetch(`/api/applications/${item.applicationId}/automation`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: action.id }),
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok) {
          setActionErrors((prev) => ({
            ...prev,
            [item.key]: data?.error || 'Could not update application. Please try again.',
          }));
          return;
        }

        invalidateApplicationProgress(queryClient);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('jobUpdated', {
              detail: { jobId: item.applicationId, action: action.id },
            })
          );
        }

        if (action.id === 'approve') {
          toast({
            title: 'Approved — submitting now',
            description: `I'm submitting your application to ${item.company} in the background.`,
          });
        } else if (action.id === 'retry') {
          toast({
            title: 'Retrying application',
            description: `I'm retrying ${item.jobTitle} at ${item.company} now.`,
          });
        } else if (action.id === 'dismiss') {
          dismissItem(item);
        }
      } catch {
        setActionErrors((prev) => ({
          ...prev,
          [item.key]: 'Network error — please try again.',
        }));
      } finally {
        setBusyActionKey(null);
      }
    },
    [dismissItem, openJourneySidebarForItem, queryClient]
  );

  if (suppressed || !isAuthenticated || items.length === 0) {
    return null;
  }

  const runningItems = items.filter((i) => i.progress.state === 'running');
  const attentionItems = items.filter(
    (i) => i.progress.state === 'waiting_user' || i.progress.state === 'failed'
  );
  const doneItems = items.filter((i) => i.progress.state === 'done');

  const aggregatePercent =
    items.length > 0
      ? Math.round(items.reduce((acc, i) => acc + (i.progress.percent || 0), 0) / items.length)
      : 0;

  let headerTitle = `I'm working on ${runningItems.length} application${runningItems.length === 1 ? '' : 's'}`;
  if (attentionItems.length > 0 && runningItems.length === 0) {
    headerTitle = `${attentionItems.length} application${attentionItems.length === 1 ? ' needs' : 's need'} your action`;
  } else if (runningItems.length > 0 && attentionItems.length > 0) {
    headerTitle = `Applying to ${runningItems.length} · ${attentionItems.length} waiting for you`;
  } else if (runningItems.length === 0 && attentionItems.length === 0 && doneItems.length > 0) {
    headerTitle = `Completed ${doneItems.length} application${doneItems.length === 1 ? '' : 's'}`;
  }

  const visibleCount = Math.min(4, items.length);
  const visibleCarouselItems: QueueDisplayItem[] = [];
  for (let i = 0; i < visibleCount; i++) {
    visibleCarouselItems.push(items[(carouselOffset + i) % items.length]);
  }

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label="Application agent queue status"
      className="relative inline-flex items-center shrink-0"
    >
      {/* Header Status Pill */}
      <button
        type="button"
        onClick={() => {
          clearAutoCollapseTimer();
          setIsMinimized((prev) => !prev);
        }}
        title={`${headerTitle} — click to ${isMinimized ? 'expand' : 'collapse'}`}
        aria-label={`${headerTitle} — ${isMinimized ? 'expand' : 'collapse'} status card`}
        aria-expanded={!isMinimized}
        className="group flex items-center gap-1.5 h-8 rounded-full bg-zinc-950/95 text-white px-1.5 py-1 shadow-xs border border-black/15 dark:border-white/15 hover:border-lime-400/50 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-lime-400 cursor-pointer"
      >
        <div className="flex items-center gap-1 overflow-hidden">
          {visibleCarouselItems.map((cItem) => (
            <RingAvatar key={cItem.key} item={cItem} size={22} />
          ))}
        </div>

        <span className="p-0.5 rounded-full bg-white/10 text-zinc-300 group-hover:text-white transition-colors">
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform duration-200 ${
              isMinimized ? '' : 'rotate-180'
            }`}
          />
        </span>
      </button>

      {/* Top-to-Bottom Expanded Queue Dropdown */}
      <AnimatePresence>
        {!isMinimized && (
          <motion.div
            initial={{ opacity: 0, y: -8, scaleY: 0.96 }}
            animate={{ opacity: 1, y: 0, scaleY: 1 }}
            exit={{ opacity: 0, y: -8, scaleY: 0.96 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            role="region"
            aria-label="Application agent queue"
            className="absolute right-0 top-full mt-2 z-[120] w-[min(400px,calc(100vw-1.5rem))] rounded-2xl border border-black/10 dark:border-white/15 bg-white/95 dark:bg-[#111513]/95 text-zinc-900 dark:text-zinc-100 shadow-2xl backdrop-blur-xl overflow-hidden origin-top"
          >
            {/* Header Bar */}
            <div className="flex items-center justify-between gap-2 px-4 py-3 bg-zinc-950 text-white border-b border-white/10">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                    attentionItems.length > 0 && runningItems.length === 0
                      ? 'bg-amber-500/20 text-amber-400'
                      : runningItems.length > 0
                        ? 'bg-lime-500/20 text-lime-400'
                        : 'bg-emerald-500/20 text-emerald-400'
                  }`}
                >
                  {runningItems.length > 0 ? (
                    <Loader2 className="w-4 h-4 motion-safe:animate-spin" />
                  ) : attentionItems.length > 0 ? (
                    <AlertTriangle className="w-4 h-4" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">{headerTitle}</p>
                  {(isError || runningItems.length > 0) && (
                    <p className="text-[11px] text-zinc-400 truncate">
                      {isError
                        ? 'Reconnecting to live status…'
                        : `Overall progress ${aggregatePercent}%`}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {(doneItems.length > 0 || items.some((i) => i.progress.state === 'failed')) && (
                  <button
                    type="button"
                    onClick={clearFinished}
                    className="px-2 py-1 rounded-lg text-[10px] font-semibold text-zinc-300 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setListExpanded((v) => !v)}
                  aria-label={listExpanded ? 'Collapse item list' : 'Expand item list'}
                  title={listExpanded ? 'Collapse list' : 'Expand list'}
                  className="p-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10 transition-colors"
                >
                  {listExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearAutoCollapseTimer();
                    setIsMinimized(true);
                  }}
                  aria-label="Minimize to header pill"
                  title="Minimize"
                  className="p-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10 transition-colors"
                >
                  <Minimize2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Item List */}
            {listExpanded && (
              <div className="max-h-[320px] overflow-y-auto divide-y divide-black/6 dark:divide-white/8">
          {items.map((item) => {
            const { progress } = item;
            const isRunning = progress.state === 'running';
            const isWaiting = progress.state === 'waiting_user';
            const isFailed = progress.state === 'failed';
            const isDone = progress.state === 'done';
            const isBusy = busyActionKey === item.key;
            const errText = actionErrors[item.key];
            const action = progress.action;
            const isManualFallback =
              action?.id === 'dismiss' && action.label.toLowerCase().includes('manual');

            return (
              <div key={item.key} className="p-3.5 space-y-2 hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                <div className="flex items-start justify-between gap-2.5">
                  <button
                    type="button"
                    onClick={() => openJourneySidebarForItem(item)}
                    className="flex items-center gap-2.5 min-w-0 text-left group/item cursor-pointer"
                    title="Open Application Journey"
                  >
                    <CompanyLogo company={item.company} size={32} />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate group-hover/item:text-lime-600 dark:group-hover/item:text-lime-400 transition-colors">
                        {item.jobTitle}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        {item.company} · {progress.phaseLabel}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`text-[11px] font-bold tabular-nums ${
                        isFailed
                          ? 'text-red-500'
                          : isWaiting
                            ? 'text-amber-500'
                            : isDone
                              ? 'text-emerald-500'
                              : 'text-lime-600 dark:text-lime-400'
                      }`}
                    >
                      {progress.percent}%
                    </span>
                    {(isDone || isFailed || isWaiting) && (
                      <button
                        type="button"
                        onClick={() => dismissItem(item)}
                        aria-label={`Dismiss ${item.jobTitle}`}
                        className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="h-1.5 w-full rounded-full bg-black/8 dark:bg-white/10 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      isFailed
                        ? 'bg-red-500'
                        : isWaiting
                          ? 'bg-amber-400'
                          : isDone
                            ? 'bg-emerald-500'
                            : 'bg-lime-500'
                    }`}
                    style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
                  />
                </div>

                {/* Direct First-Person Agent Copy */}
                <p className="text-[11px] font-medium text-zinc-800 dark:text-zinc-200 leading-snug">
                  {progress.liveText}
                </p>
                {progress.detail && (
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug">
                    {progress.detail}
                  </p>
                )}

                {errText && (
                  <p className="text-[11px] font-medium text-red-500">{errText}</p>
                )}

                {/* Action CTAs */}
                {(action || item.jobUrl || item.applicationId) && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {action && (
                      <button
                        type="button"
                        onClick={() => handleAction(item)}
                        disabled={isBusy}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors disabled:opacity-50 ${
                          action.id === 'approve'
                            ? 'bg-lime-500 hover:bg-lime-400 text-zinc-950'
                            : action.id === 'retry'
                              ? 'bg-amber-500 hover:bg-amber-400 text-zinc-950'
                              : isManualFallback
                                ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 hover:opacity-90'
                                : 'bg-black/10 dark:bg-white/10 text-zinc-900 dark:text-zinc-100 hover:bg-black/15 dark:hover:bg-white/15'
                        }`}
                      >
                        {isBusy ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : action.id === 'approve' ? (
                          <Send className="w-3 h-3" />
                        ) : action.id === 'retry' ? (
                          <RefreshCw className="w-3 h-3" />
                        ) : (
                          <ExternalLink className="w-3 h-3" />
                        )}
                        <span>{action.label}</span>
                      </button>
                    )}

                    {/* Apply manually link if posting URL exists */}
                    {item.jobUrl && !isManualFallback && (isWaiting || isFailed) && (
                      <a
                        href={item.jobUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-black/10 dark:border-white/15 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Apply manually</span>
                      </a>
                    )}

                    {item.applicationId && !item.isOptimistic ? (
                      <button
                        type="button"
                        onClick={() => openJourneySidebarForItem(item)}
                        className="ml-auto text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
                      >
                        Open Journey →
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => router.push('/dashboard/jobs?tab=applications')}
                        className="ml-auto text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
                      >
                        Tracker →
                      </button>
                    )}
                  </div>
                )}

                {isRunning && progress.substeps.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {progress.substeps.map((sub) => (
                      <span
                        key={sub.key}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                          sub.status === 'completed'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : sub.status === 'active'
                              ? 'bg-lime-500/20 text-lime-800 dark:text-lime-300'
                              : 'bg-black/5 dark:bg-white/5 text-zinc-500 dark:text-zinc-400'
                        }`}
                      >
                        {sub.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
