'use client';

import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Loader2,
  RotateCcw,
  Send,
  Sparkles,
  X,
  AlertCircle,
} from 'lucide-react';
import {
  MoriErrorMessage,
  MoriLoadingIndicator,
  MoriMarkdown,
  MoriSuggestionChips,
} from '@/components/mori';
import MoriChatLimitPanel from '@/components/payment/MoriChatLimitPanel';
import { DashboardDataContext } from '@/contexts/DashboardDataContext';
import { invalidateApplicationProgress } from '@/hooks/useApplicationProgress';
import { useJobLiveStatusStore } from '@/lib/stores/jobLiveStatusStore';
import { toast } from '@/hooks/use-toast';

interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  executedActions?: Array<{
    type: string;
    label: string;
    status: 'completed' | 'queued' | 'failed';
    detail?: string;
  }>;
}

interface QuotaState {
  used: number;
  limit: number;
  remaining: number;
  limitExhausted: boolean;
  isUnlimited: boolean;
  planKey: string;
}

interface ClientDirective {
  type: 'navigate' | 'open_journey' | 'auto_apply' | 'refresh_data';
  path?: string;
  applicationId?: string;
  payload?: Record<string, any>;
}

interface MoriCopilotSidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

const DEFAULT_SUGGESTIONS: Array<{ label: string; prompt: string }> = [
  {
    label: 'Audit my Profile CV',
    prompt: 'What in my profile CV needs attention?',
  },
  {
    label: 'Check paused applications',
    prompt: 'Check my paused applications and next steps',
  },
  {
    label: 'Summarize recruiter emails',
    prompt: 'Summarize my recent recruiter emails',
  },
  {
    label: 'Find matching jobs',
    prompt: 'Update my target roles and find matching jobs',
  },
];

export default function MoriCopilotSidebar({ isOpen, onClose }: MoriCopilotSidebarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const dashboardData = useContext(DashboardDataContext);
  const setJobStatus = useJobLiveStatusStore((s) => s.setStatus);

  const [messages, setMessages] = useState<CopilotMessage[]>([]);
  const [input, setInput] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quota, setQuota] = useState<QuotaState | null>(null);
  const hasLoadedRef = useRef(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const currentFullPath = useMemo(() => {
    const qs = searchParams?.toString();
    return qs ? `${pathname}?${qs}` : pathname || '/dashboard';
  }, [pathname, searchParams]);

  const pageSuggestions = useMemo<Array<{ label: string; prompt: string }>>(() => {
    const tab = searchParams?.get('tab');
    if (pathname?.includes('/dashboard/jobs')) {
      if (tab === 'applications') {
        return [
          { label: 'Paused needing input', prompt: 'Which applications need my input right now?' },
          { label: 'Approve ready reviews', prompt: 'Approve queued review applications ready to submit' },
          { label: 'Open latest journey', prompt: 'Open my latest paused application journey' },
          { label: 'Check readiness', prompt: 'Check CV & email readiness across applications' },
        ];
      }
      if (tab === 'comms') {
        return [
          { label: 'Summarize recruiter replies', prompt: 'Summarize my latest recruiter replies' },
          { label: 'Any interview invites?', prompt: 'Any interview invites or action emails?' },
          { label: 'Draft follow-up plan', prompt: 'Draft a follow-up strategy for pending apps' },
          { label: 'Open Applications', prompt: 'Open my Applications tracker' },
        ];
      }
      if (tab === 'documents') {
        return [
          { label: 'Audit Profile CV', prompt: 'Audit my Profile CV for missing fields' },
          { label: 'Best ATS score CVs', prompt: 'Which tailored CVs have the best ATS score?' },
          { label: 'Open Profile CV editor', prompt: 'Open my Profile CV in the editor' },
          { label: 'Review cover letters', prompt: 'Show my cover letters and target companies' },
        ];
      }
      if (tab === 'settings') {
        return [
          { label: 'Show current preferences', prompt: 'Show my current target roles and locations' },
          { label: 'Enable Remote preference', prompt: 'Set my job preferences to Remote' },
          { label: 'Find matching jobs', prompt: 'Find matching jobs for my target roles' },
          { label: 'Audit Profile CV', prompt: 'Check my Profile CV completeness' },
        ];
      }
      return [
        { label: 'Find remote matches', prompt: 'Find remote jobs matching my target roles' },
        { label: 'Save top matching job', prompt: 'Save the top matching job for me' },
        { label: 'Sync target roles', prompt: 'Update my target roles based on my Profile CV' },
        { label: 'Check paused apps', prompt: 'Show my paused applications needing action' },
      ];
    }
    return DEFAULT_SUGGESTIONS;
  }, [pathname, searchParams]);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/mori-assistant', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load Mori AI');
      setMessages(Array.isArray(data.messages) ? data.messages : []);
      if (data.quota) setQuota(data.quota);
      hasLoadedRef.current = true;
    } catch (err: any) {
      setError(err?.message || 'Could not load Mori AI history');
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen && !hasLoadedRef.current) {
      loadHistory();
    }
  }, [isOpen, loadHistory]);

  // Refresh quota whenever credits/subscription change
  useEffect(() => {
    const onCreditsUpdated = () => {
      if (isOpen) loadHistory();
      else hasLoadedRef.current = false;
    };
    window.addEventListener('creditsUpdated', onCreditsUpdated);
    return () => window.removeEventListener('creditsUpdated', onCreditsUpdated);
  }, [isOpen, loadHistory]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, sending, isOpen]);

  // Escape closes sidebar
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const refreshWorkspace = useCallback(() => {
    invalidateApplicationProgress(queryClient);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jobUpdated'));
      window.dispatchEvent(new CustomEvent('creditsUpdated'));
    }
    dashboardData?.refreshAll?.().catch(() => {});
  }, [dashboardData, queryClient]);

  const executeDirectives = useCallback(
    async (directives: ClientDirective[]) => {
      let shouldRefresh = false;
      let pendingNavigation: string | null = null;

      for (const dir of directives) {
        if (dir.type === 'refresh_data') {
          shouldRefresh = true;
        } else if ((dir.type === 'navigate' || dir.type === 'open_journey') && dir.path) {
          pendingNavigation = dir.path;
        } else if (dir.type === 'auto_apply' && dir.payload) {
          const payload = dir.payload;
          const jobId = String(payload.jobId || '');
          if (jobId) {
            setJobStatus(jobId, {
              step: 'saving',
              title: `Starting Auto-Apply for ${payload.title || 'job'}`,
              description: `Preparing tailored documents for ${payload.company || 'company'}...`,
              progress: 15,
              company: payload.company,
              jobTitle: payload.title,
            });
          }
          try {
            const res = await fetch('/api/jobs/auto-apply', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            });
            const data = await res.json();
            if (!res.ok) {
              if (jobId) {
                setJobStatus(jobId, {
                  step: 'failed',
                  title: data.error || 'Auto-Apply could not start',
                  description: data.message || 'Please check your quota or apply manually.',
                  progress: 100,
                  success: false,
                  company: payload.company,
                  jobTitle: payload.title,
                });
              }
              toast({
                variant: 'destructive',
                title: 'Auto-Apply paused',
                description: data.error || 'Could not queue this job.',
              });
            } else {
              if (jobId) {
                setJobStatus(jobId, {
                  step: 'queued',
                  title: `Auto-Applying to ${payload.title}`,
                  description: `Queued for ${payload.company}. Live updates appear in the tray.`,
                  progress: 30,
                  company: payload.company,
                  jobTitle: payload.title,
                });
              }
              shouldRefresh = true;
            }
          } catch {
            // Non-fatal: server action already logged queued intent
          }
        }
      }

      if (shouldRefresh) refreshWorkspace();
      if (pendingNavigation) router.push(pendingNavigation);
    },
    [refreshWorkspace, router, setJobStatus]
  );

  const handleSend = async (promptText?: string) => {
    const text = (promptText ?? input).trim();
    if (!text || sending || quota?.limitExhausted) return;

    const optimisticUser: CopilotMessage = {
      id: `local_u_${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: Date.now(),
    };

    setMessages((prev) => [...prev, optimisticUser]);
    if (!promptText) setInput('');
    setSending(true);
    setError(null);

    try {
      const res = await fetch('/api/ai/mori-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          currentPath: currentFullPath,
        }),
      });

      const data = await res.json();

      if (res.status === 403 && data.limitExhausted) {
        if (data.quota) setQuota(data.quota);
        else {
          setQuota((prev) =>
            prev
              ? { ...prev, limitExhausted: true, remaining: 0 }
              : {
                  used: 5,
                  limit: 5,
                  remaining: 0,
                  limitExhausted: true,
                  isUnlimited: false,
                  planKey: 'free',
                }
          );
        }
        // Remove optimistic message since server rejected for limit
        setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || 'Mori AI could not process your request');
      }

      if (data.quota) setQuota(data.quota);

      const assistantMsg: CopilotMessage = {
        ...data.message,
        executedActions: Array.isArray(data.executedActions) ? data.executedActions : [],
      };
      setMessages((prev) => [...prev, assistantMsg]);

      if (Array.isArray(data.clientDirectives) && data.clientDirectives.length > 0) {
        await executeDirectives(data.clientDirectives);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to get response from Mori AI');
    } finally {
      setSending(false);
    }
  };

  const handleClearChat = async () => {
    try {
      const res = await fetch('/api/ai/mori-assistant', { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) {
        setMessages([]);
        if (data.quota) setQuota(data.quota);
        setError(null);
      }
    } catch {
      toast({
        variant: 'destructive',
        title: 'Failed to clear conversation',
      });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  if (!isOpen) return null;

  const limitExhausted = Boolean(quota?.limitExhausted);

  return (
    <>
      {/* Mobile/tablet backdrop when overlaying */}
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-[2px] z-[70] lg:hidden"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        id="mori-copilot-sidebar"
        aria-label="Mori AI Assistant"
        className="fixed inset-y-0 right-0 z-[75] w-full max-w-[390px] p-2 lg:static lg:inset-auto lg:z-20 lg:w-[376px] xl:w-[404px] lg:max-w-none lg:flex-shrink-0 lg:py-2 lg:pr-2 lg:pl-0 h-full transition-all duration-300"
      >
        <div className="h-full flex flex-col rounded-2xl border border-gray-200 dark:border-white/[0.08] bg-[#ffffff] dark:bg-[#191c1b] shadow-xl lg:shadow-none overflow-hidden">
          {/* Header — aligns cleanly with workspace */}
          <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-gray-200/80 dark:border-white/[0.08] bg-[#f8f8f6] dark:bg-[#141810] flex-shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#013f2e] to-[#0a6b4e] dark:from-[#36D39B]/20 dark:to-emerald-500/10 border border-emerald-500/30 flex items-center justify-center flex-shrink-0">
                <Sparkles className="w-4 h-4 text-white dark:text-[#36D39B]" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-gray-900 dark:text-white truncate">
                    Mori AI
                  </h2>
                  {quota && !quota.isUnlimited && (
                    <span
                      className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full whitespace-nowrap ${
                        limitExhausted
                          ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                          : 'bg-emerald-500/15 text-emerald-700 dark:text-[#36D39B]'
                      }`}
                    >
                      {Math.max(0, quota.remaining)}/{quota.limit} left
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                  Full workspace assistant
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 flex-shrink-0">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearChat}
                  title="Clear chat"
                  aria-label="Clear chat"
                  className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white hover:bg-gray-200/60 dark:hover:bg-white/10 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                title="Close Mori AI (Esc)"
                aria-label="Close Mori AI"
                className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white hover:bg-gray-200/60 dark:hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Messages Body */}
          <div
            className="flex-1 overflow-y-auto px-4 py-4 space-y-4 min-h-0"
            style={{ scrollbarGutter: 'stable', overscrollBehavior: 'contain' }}
          >
            {loadingHistory && messages.length === 0 ? (
              <div className="flex items-center justify-center py-12 text-gray-500 dark:text-gray-400 gap-2 text-xs">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Syncing your workspace context...</span>
              </div>
            ) : messages.length === 0 ? (
              <div className="space-y-4 py-2">
                <div className="rounded-xl p-3.5 bg-emerald-500/8 dark:bg-[#36D39B]/10 border border-emerald-500/20">
                  <p className="text-xs font-medium text-gray-900 dark:text-white mb-1">
                    Ask me anything or give me a task
                  </p>
                  <p className="text-[11.5px] text-gray-600 dark:text-gray-300 leading-relaxed">
                    I can read your Profile CV, tailored CVs, applications, journeys, emails, and job matches — and update preferences, save jobs, approve automation, or navigate to any view for you.
                  </p>
                </div>

                {!limitExhausted && (
                  <div className="[&>div]:ml-0 [&>div]:mt-1 [&>div]:max-w-full">
                    <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                      Suggested on this page
                    </p>
                    <MoriSuggestionChips
                      suggestions={pageSuggestions}
                      onSelect={(prompt) => handleSend(prompt)}
                      disabled={sending}
                    />
                  </div>
                )}
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-[#013f2e] text-white dark:bg-[#36D39B] dark:text-[#013f2e] font-medium rounded-br-sm'
                        : 'bg-[#f3f2ee] dark:bg-white/[0.06] text-gray-800 dark:text-gray-100 border border-gray-200/70 dark:border-white/[0.08] rounded-bl-sm'
                    }`}
                  >
                    {msg.role === 'user' ? (
                      <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                    ) : (
                      <MoriMarkdown content={msg.content} />
                    )}
                  </div>

                  {msg.executedActions && msg.executedActions.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5 max-w-[92%]">
                      {msg.executedActions.map((act, idx) => (
                        <span
                          key={`${msg.id}_act_${idx}`}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium border ${
                            act.status === 'failed'
                              ? 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20'
                              : 'bg-emerald-500/10 text-emerald-700 dark:text-[#36D39B] border-emerald-500/25'
                          }`}
                        >
                          {act.status === 'failed' ? (
                            <AlertCircle className="w-3 h-3 flex-shrink-0" />
                          ) : (
                            <CheckCircle2 className="w-3 h-3 flex-shrink-0" />
                          )}
                          <span>{act.label}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}

            {sending && (
              <div className="flex items-start">
                <MoriLoadingIndicator />
              </div>
            )}

            {error && (
              <MoriErrorMessage
                message={error}
                onRetry={loadHistory}
              />
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Composer / Limit Footer */}
          <div className="p-3 border-t border-gray-200/80 dark:border-white/[0.08] bg-[#f8f8f6] dark:bg-[#141810] flex-shrink-0">
            {limitExhausted ? (
              <MoriChatLimitPanel
                triggerContext="mori-copilot-sidebar"
                description="You've reached your 5 free Mori AI messages across editor and assistant this month. Upgrade to Focused for unlimited AI help."
              />
            ) : (
              <div className="flex items-end gap-2 rounded-xl border border-gray-300 dark:border-white/[0.12] bg-white dark:bg-[#191c1b] px-3 py-2 focus-within:ring-2 focus-within:ring-emerald-500/35 focus-within:border-emerald-500">
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask Mori about jobs, apps, emails, or CVs..."
                  disabled={sending}
                  className="flex-1 resize-none bg-transparent text-xs text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none max-h-28 leading-relaxed"
                />
                <button
                  type="button"
                  onClick={() => handleSend()}
                  disabled={!input.trim() || sending}
                  aria-label="Send message to Mori AI"
                  className="p-1.5 rounded-lg bg-[#013f2e] hover:bg-[#02553f] dark:bg-[#36D39B] dark:hover:bg-[#2cc08b] text-white dark:text-[#013f2e] disabled:opacity-40 disabled:pointer-events-none transition-colors flex-shrink-0"
                >
                  {sending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
