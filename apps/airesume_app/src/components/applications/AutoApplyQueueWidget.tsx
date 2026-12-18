'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  AlertTriangle,
  Bot,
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

function setTrayToastOffset(px: number) {
  if (typeof document === 'undefined') return;
  document.documentElement.style.setProperty('--auto-apply-tray-offset', `${px}px`);
}

export default function AutoApplyQueueWidget() {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: session, status } = useSession();
  const isAuthenticated = status === 'authenticated' && !!session?.user;
  const suppressed = isToastSuppressedPath(pathname, isAuthenticated);

  const { all, isError } = useApplicationProgress();
  const liveStatuses = useJobLiveStatusStore((s) => s.statuses);
  const clearLiveStatus = useJobLiveStatusStore((s) => s.clearStatus);

  const [isMinimized, setIsMinimized] = useState(false);
  const [listExpanded, setListExpanded] = useState(true);
  const [dismissedKeys, setDismissedKeys] = useState<Set<string>>(() => new Set());
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null);
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});

  const expandedCardRef = useRef<HTMLDivElement | null>(null);
  const prevItemCountRef = useRef(0);

  // Merge server ApplicationProgress rows + optimistic client entries not yet mirrored on server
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
        phase: live.step === 'saving' || live.step === 'tailoring_cv' || live.step === 'tailoring_cover_letter'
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

    // Order: needs user / failed first, then actively running, then completed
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

  // Clean up dismissed keys only if server sends active running update again
  useEffect(() => {
    if (items.length > prevItemCountRef.current && prevItemCountRef.current === 0) {
      setListExpanded(true);
    }
    prevItemCountRef.current = items.length;
  }, [items.length]);

  // Measure height and expose CSS offset so toasts stack strictly above the tray/blob
  useEffect(() => {
    if (suppressed || items.length === 0) {
      setTrayToastOffset(16);
      return;
    }

    if (isMinimized) {
      setTrayToastOffset(88);
      return;
    }

    const el = expandedCardRef.current;
    if (!el) {
      setTrayToastOffset(180);
      return;
    }

    const updateHeight = () => {
      const rect = el.getBoundingClientRect();
      setTrayToastOffset(Math.max(88, Math.round(rect.height + 28)));
    };

    updateHeight();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateHeight);
      ro.observe(el);
      return () => {
        ro.disconnect();
      };
    }

    return undefined;
  }, [suppressed, items.length, isMinimized, listExpanded]);

  useEffect(() => {
    return () => {
      setTrayToastOffset(16);
    };
  }, []);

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

  const handleAction = useCallback(
    async (item: QueueDisplayItem) => {
      const action = item.progress.action;
      if (!action) return;

      // "Apply manually" -> open job posting right away so user never waits on API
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
    [dismissItem]
  );

  if (suppressed || items.length === 0) {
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

  // ── Minimized Round Floating Blob ───────────────────────────────────────────
  if (isMinimized) {
    const hasAttention = attentionItems.length > 0;
    const isRunning = runningItems.length > 0;
    const radius = 23;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - aggregatePercent / 100);

    return (
      <div
        role="region"
        aria-label="Application agent queue status"
        className="fixed bottom-4 right-4 z-[2147482900]"
      >
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          title={`${headerTitle} — click to expand`}
          aria-label={`${headerTitle} — expand status tray`}
          className="group relative flex items-center justify-center w-14 h-14 rounded-full bg-zinc-950/95 text-white shadow-2xl border border-white/15 backdrop-blur-xl hover:scale-105 transition-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-lime-400"
        >
          {/* Radial progress ring */}
          <svg
            className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
            viewBox="0 0 56 56"
            aria-hidden="true"
          >
            <circle
              cx="28"
              cy="28"
              r={radius}
              fill="none"
              stroke="rgba(255,255,255,0.12)"
              strokeWidth="3"
            />
            <circle
              cx="28"
              cy="28"
              r={radius}
              fill="none"
              stroke={hasAttention ? '#f59e0b' : '#84cc16'}
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              className="transition-[stroke-dashoffset] duration-300"
            />
          </svg>

          {isRunning ? (
            <Bot className="w-5 h-5 text-lime-400 motion-safe:animate-pulse" />
          ) : hasAttention ? (
            <AlertTriangle className="w-5 h-5 text-amber-400" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-emerald-400" />
          )}

          {/* Active / Attention count badge */}
          <span
            className={`absolute -top-1 -right-1 min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-bold flex items-center justify-center shadow-md border border-zinc-950 ${
              hasAttention
                ? 'bg-amber-400 text-zinc-950'
                : isRunning
                  ? 'bg-lime-400 text-zinc-950'
                  : 'bg-emerald-500 text-white'
            }`}
          >
            {hasAttention ? attentionItems.length : items.length}
          </span>
        </button>
      </div>
    );
  }

  // ── Expanded Google-Drive-style Queue Drawer ────────────────────────────────
  return (
    <div
      ref={expandedCardRef}
      role="region"
      aria-label="Application agent queue"
      className="fixed bottom-4 right-4 z-[2147482900] w-[calc(100vw-2rem)] sm:w-[400px] rounded-2xl border border-black/10 dark:border-white/15 bg-white/95 dark:bg-[#111513]/95 text-zinc-900 dark:text-zinc-100 shadow-2xl backdrop-blur-xl overflow-hidden"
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
            <p className="text-[11px] text-zinc-400 truncate">
              {isError
                ? 'Reconnecting to live status…'
                : runningItems.length > 0
                  ? `Overall progress ${aggregatePercent}% · safe to browse`
                  : 'Keep browsing — updates stay here'}
            </p>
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
            {listExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setIsMinimized(true)}
            aria-label="Minimize to floating button"
            title="Minimize to floating button"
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
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CompanyLogo company={item.company} size={32} />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate">
                        {item.jobTitle}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        {item.company} · {progress.phaseLabel}
                      </p>
                    </div>
                  </div>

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

                    {/* Always offer Apply manually alongside failed/waiting states if jobUrl exists and primary CTA isn't already Apply manually */}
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

                    {item.applicationId && !item.isOptimistic && (
                      <button
                        type="button"
                        onClick={() => router.push('/dashboard/applications')}
                        className="ml-auto text-[11px] font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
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
    </div>
  );
}
