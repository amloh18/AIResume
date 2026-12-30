'use client';

import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Briefcase,
  CheckCircle2,
  Eye,
  FileText,
  History,
  Link2,
  Loader2,
  Mail,
  MessageSquarePlus,
  Paperclip,
  Pencil,
  Send,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
  ExternalLink,
  Ban,
  Zap,
} from 'lucide-react';
import {
  MoriAssistantIcon,
  MoriErrorMessage,
  MoriHorizontalCarousel,
  MoriLoadingIndicator,
  MoriMarkdown,
} from '@/components/mori';
import MoriChatLimitPanel from '@/components/payment/MoriChatLimitPanel';
import { JobCard } from '@/components/jobs/JobCard';
import CVPreviewThumbnail from '@/components/dashboard/CVPreviewThumbnail';
import DocumentPreviewSidebar from '@/components/dashboard/jobs/DocumentPreviewSidebar';
import { CANVAS_TEMPLATES } from '@/components/cv-builder-pro/registry';
import { DashboardDataContext } from '@/contexts/DashboardDataContext';
import {
  invalidateApplicationProgress,
  useApplicationProgress,
} from '@/hooks/useApplicationProgress';
import { useJobLiveStatusStore } from '@/lib/stores/jobLiveStatusStore';
import { toast } from '@/hooks/use-toast';
import { usePaymentModal } from '@/contexts/PaymentModalContext';

interface MoriJobCardItem {
  _id: string;
  id: string;
  title: string;
  company: string;
  companyLogo?: string;
  location: string;
  workplaceType?: string;
  applyUrl?: string;
  description?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  skills?: string[];
  keywords?: string[];
  matchScore?: number;
  postedDate?: string;
  experienceYears?: number;
  source?: string;
  atsType?: string;
  isSaved: boolean;
  isApplied: boolean;
  isExpired?: boolean;
  isUnavailable?: boolean;
  unavailableReason?: string;
  tracker?: {
    applicationId: string;
    status: string;
    applicationDate?: string;
    atsScore?: number;
    hasCV: boolean;
    hasCoverLetter: boolean;
  } | null;
}

interface MoriCvCardItem {
  id: string;
  title: string;
  cvType: 'master' | 'tailored' | 'standalone';
  isMaster: boolean;
  score: number | null;
  updatedAt?: string;
  cvData: any;
  template?: any;
  isUnavailable?: boolean;
  unavailableReason?: string;
}

interface MoriCoverLetterItem {
  id: string;
  title: string;
  header?: string;
  body?: string;
  footer?: string;
  content: string;
  targetCompany?: string;
  targetPosition?: string;
  atsScore?: number | null;
  cvId?: string;
  updatedAt?: string;
  isUnavailable?: boolean;
  unavailableReason?: string;
}

interface MoriCtaItem {
  id: string;
  label: string;
  variant?: 'primary' | 'secondary';
  kind: 'navigate' | 'save_job' | 'auto_apply_job' | 'automation_action' | 'prompt';
  path?: string;
  jobId?: string;
  applicationId?: string;
  decision?: 'approve' | 'retry' | 'dismiss';
  prompt?: string;
}

interface AttachedFileItem {
  id: string;
  name: string;
  mimeType?: string;
  kind?: 'resume' | 'jd' | 'document';
  charCount?: number;
  text?: string;
}

interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  attachments?: Array<{
    name: string;
    mimeType?: string;
    kind?: 'resume' | 'jd' | 'document';
    charCount?: number;
  }>;
  executedActions?: Array<{
    type: string;
    label: string;
    status: 'completed' | 'queued' | 'failed';
    detail?: string;
  }>;
  widgets?: {
    jobs?: MoriJobCardItem[];
    cvs?: MoriCvCardItem[];
    coverLetters?: MoriCoverLetterItem[];
    ctas?: MoriCtaItem[];
  };
}

interface ThreadSummary {
  id: string;
  title: string;
  updatedAt?: string;
  messageCount: number;
  preview: string;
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

type PreviewDocState = {
  documentType: 'cv' | 'coverLetter';
  documentId: string;
  documentTitle: string;
  documentData: any;
  cvData?: any;
  template?: any;
  isLoading: boolean;
} | null;

type EditingDocState =
  | {
      type: 'cv';
      id: string;
      title: string;
      fullName: string;
      headline: string;
      summary: string;
      skillsText: string;
      rawCvData: any;
      saving: boolean;
    }
  | {
      type: 'coverLetter';
      id: string;
      title: string;
      header: string;
      body: string;
      footer: string;
      targetCompany: string;
      targetPosition: string;
      saving: boolean;
    }
  | null;

const SIDEBAR_SPRING = { type: 'spring' as const, stiffness: 280, damping: 32, mass: 0.9 };

interface ActionTile {
  id: string;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
  action: 'jd_composer' | 'upload_file' | 'prompt';
  prompt?: string;
}

const NEW_CHAT_ACTION_TILES: ActionTile[] = [
  {
    id: 'tile_jd',
    title: 'Analyze JD & Apply',
    subtitle: 'Paste a job post or URL to check fit & apply',
    icon: Link2,
    accentClass: 'text-emerald-600 dark:text-[#36D39B] bg-emerald-500/12',
    action: 'jd_composer',
  },
  {
    id: 'tile_jobs',
    title: 'Match Top Jobs',
    subtitle: 'Find best roles tailored to your CV',
    icon: Briefcase,
    accentClass: 'text-sky-600 dark:text-sky-400 bg-sky-500/12',
    action: 'prompt',
    prompt: 'Find my best matching jobs from my Profile CV and show interactive cards',
  },
  {
    id: 'tile_docs',
    title: 'Edit CV & Cover Letter',
    subtitle: 'Preview, audit, or edit your documents here',
    icon: FileText,
    accentClass: 'text-violet-600 dark:text-violet-400 bg-violet-500/12',
    action: 'prompt',
    prompt: 'Show my CVs and Cover Letters so I can preview or edit them',
  },
  {
    id: 'tile_upload',
    title: 'Attach Resume or JD',
    subtitle: 'Drop a PDF or DOCX to parse & act immediately',
    icon: Upload,
    accentClass: 'text-amber-600 dark:text-amber-400 bg-amber-500/12',
    action: 'upload_file',
  },
  {
    id: 'tile_apps',
    title: 'Paused Apps & Emails',
    subtitle: 'Unblock queued applications & recruiter replies',
    icon: Mail,
    accentClass: 'text-rose-600 dark:text-rose-400 bg-rose-500/12',
    action: 'prompt',
    prompt: 'Check paused applications needing action and summarize recent recruiter emails',
  },
  {
    id: 'tile_prefs',
    title: 'Search Preferences',
    subtitle: 'Update target roles, locations & salary targets',
    icon: SlidersHorizontal,
    accentClass: 'text-teal-600 dark:text-teal-400 bg-teal-500/12',
    action: 'prompt',
    prompt: 'Show my current job search preferences so I can update them',
  },
];

function sanitizeStringList(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        return String(obj.name || obj.label || obj.title || obj.value || '').trim();
      }
      return '';
    })
    .filter(Boolean);
}

function sanitizeJobForCard(job: MoriJobCardItem): any {
  const safeId = String(job.id || job._id || '');
  return {
    ...job,
    _id: String(job._id || safeId),
    id: safeId,
    title: typeof job.title === 'string' ? job.title : String((job.title as any)?.name || 'Untitled Role'),
    company: typeof job.company === 'string' ? job.company : String((job.company as any)?.name || 'Company'),
    location: typeof job.location === 'string' ? job.location : String((job.location as any)?.name || ''),
    source: typeof job.source === 'string' ? job.source : '',
    skills: sanitizeStringList(job.skills),
    keywords: sanitizeStringList(job.keywords),
  };
}

class MoriWidgetErrorBoundary extends React.Component<
  { fallback?: React.ReactNode; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { fallback?: React.ReactNode; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(err: unknown) {
    console.warn('[MoriCopilotSidebar] Widget render error caught safely:', err);
  }

  render() {
    if (this.state.hasError) {
      return (
        this.props.fallback ?? (
          <div className="rounded-lg border border-gray-200 dark:border-white/[0.08] bg-gray-50 dark:bg-white/[0.03] px-2.5 py-2 text-[11px] text-gray-500 dark:text-gray-400">
            Item preview unavailable.
          </div>
        )
      );
    }
    return this.props.children;
  }
}

export default function MoriCopilotSidebar({ isOpen, onClose }: MoriCopilotSidebarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const dashboardData = useContext(DashboardDataContext);
  const setJobStatus = useJobLiveStatusStore((s) => s.setStatus);
  const { getForApplication, getForJob } = useApplicationProgress();
  const { openPaymentModal } = usePaymentModal();

  const [messages, setMessages] = useState<CopilotMessage[]>([]);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [showHistoryMenu, setShowHistoryMenu] = useState(false);

  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<AttachedFileItem[]>([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Merged Smart Job Analysis JD composer inside Mori AI
  const [showJdTray, setShowJdTray] = useState(false);
  const [jdInput, setJdInput] = useState('');

  const [loadingHistory, setLoadingHistory] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quota, setQuota] = useState<QuotaState | null>(null);

  const [savingJobIds, setSavingJobIds] = useState<Record<string, boolean>>({});
  const [applyingJobIds, setApplyingJobIds] = useState<Record<string, boolean>>({});
  const [runningCtaIds, setRunningCtaIds] = useState<Record<string, boolean>>({});

  // Document preview + inline edit state
  const [previewDoc, setPreviewDoc] = useState<PreviewDocState>(null);
  const [editingDoc, setEditingDoc] = useState<EditingDocState>(null);

  // Responsive layout metrics: +10% wider sidebar (414px on lg, 444px on xl) + smooth spring push
  const [hasMounted, setHasMounted] = useState(false);
  const [isDesktopLayout, setIsDesktopLayout] = useState(true);
  const [desktopWidth, setDesktopWidth] = useState(444);
  const [dismissedLimitOverlay, setDismissedLimitOverlay] = useState(false);

  const hasLoadedRef = useRef(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setHasMounted(true);
    const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1024px)') : null;
    const updateMetrics = () => {
      const w = window.innerWidth;
      setIsDesktopLayout(mq ? mq.matches : w >= 1024);
      setDesktopWidth(w >= 1280 ? 444 : 414);
    };
    updateMetrics();
    mq?.addEventListener?.('change', updateMetrics);
    window.addEventListener('resize', updateMetrics);
    return () => {
      mq?.removeEventListener?.('change', updateMetrics);
      window.removeEventListener('resize', updateMetrics);
    };
  }, []);

  useEffect(() => {
    if (quota?.limitExhausted) {
      setDismissedLimitOverlay(false);
    }
  }, [quota?.limitExhausted, isOpen]);

  const currentFullPath = useMemo(() => {
    const qs = searchParams?.toString();
    return qs ? `${pathname}?${qs}` : pathname || '/dashboard';
  }, [pathname, searchParams]);

  const loadHistory = useCallback(async (opts?: { chatId?: string; isNew?: boolean }) => {
    setLoadingHistory(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (opts?.chatId) params.set('chatId', opts.chatId);
      if (opts?.isNew) params.set('new', '1');
      const qs = params.toString();
      const res = await fetch(`/api/ai/mori-assistant${qs ? `?${qs}` : ''}`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load chat history');
      }
      setMessages(Array.isArray(data.messages) ? data.messages : []);
      if (Array.isArray(data.threads)) setThreads(data.threads);
      setActiveChatId(data.activeChatId ?? null);
      if (data.quota) setQuota(data.quota);
      hasLoadedRef.current = true;
    } catch (err: any) {
      setError(err?.message || 'Unable to connect to Mori AI');
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen && !hasLoadedRef.current) {
      loadHistory();
    }
  }, [isOpen, loadHistory]);

  // Listen for global "open-mori-copilot" events (e.g., from "+ Add job" replacing Smart Job Analysis sidebar)
  useEffect(() => {
    const handleOpenEvent = (event: Event) => {
      const detail = (event as CustomEvent)?.detail || {};
      if (detail.mode === 'add_jd') {
        setShowJdTray(true);
        setShowHistoryMenu(false);
      }
      if (typeof detail.prefillPrompt === 'string' && detail.prefillPrompt.trim()) {
        setInput(detail.prefillPrompt);
      }
    };
    window.addEventListener('open-mori-copilot', handleOpenEvent);
    return () => window.removeEventListener('open-mori-copilot', handleOpenEvent);
  }, []);

  useEffect(() => {
    const onCreditsUpdated = () => {
      if (isOpen) loadHistory({ chatId: activeChatId || undefined });
      else hasLoadedRef.current = false;
    };
    window.addEventListener('creditsUpdated', onCreditsUpdated);
    window.addEventListener('subscription-updated', onCreditsUpdated);
    window.addEventListener('focus', onCreditsUpdated);
    return () => {
      window.removeEventListener('creditsUpdated', onCreditsUpdated);
      window.removeEventListener('subscription-updated', onCreditsUpdated);
      window.removeEventListener('focus', onCreditsUpdated);
    };
  }, [isOpen, activeChatId, loadHistory]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, sending, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingDoc) setEditingDoc(null);
        else if (previewDoc) setPreviewDoc(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, editingDoc, previewDoc]);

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
          const rawPayload = dir.payload as Record<string, any>;
          const safeCompany =
            typeof rawPayload.company === 'string'
              ? rawPayload.company
              : rawPayload.company?.name || rawPayload.company?.companyName || 'Company';
          const safeTitle =
            typeof rawPayload.title === 'string'
              ? rawPayload.title
              : rawPayload.title?.title || rawPayload.title?.name || 'job';
          const safeLocation =
            typeof rawPayload.location === 'string' ? rawPayload.location : '';
          const payload: Record<string, any> = {
            ...rawPayload,
            company: safeCompany,
            title: safeTitle,
            location: safeLocation,
          };
          const jobId = String(payload.jobId || '');
          if (jobId) {
            setJobStatus(jobId, {
              step: 'saving',
              title: `Starting Auto-Apply for ${safeTitle}`,
              description: `Preparing tailored documents for ${safeCompany}...`,
              progress: 15,
              company: safeCompany,
              jobTitle: safeTitle,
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
                  company: safeCompany,
                  jobTitle: safeTitle,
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
                  title: `Auto-Applying to ${safeTitle}`,
                  description: `Queued for ${safeCompany}. Live updates appear in the tray.`,
                  progress: 30,
                  company: safeCompany,
                  jobTitle: safeTitle,
                });
              }
              shouldRefresh = true;
            }
          } catch {
            // Non-fatal
          }
        }
      }

      if (shouldRefresh) refreshWorkspace();
      if (pendingNavigation) router.push(pendingNavigation);
    },
    [refreshWorkspace, router, setJobStatus]
  );

  const handleFileAttach = async (file: File) => {
    if (!file || uploadingFile) return;
    setUploadingFile(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/ai/mori-assistant/extract', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to read attached file');
      }
      setAttachments((prev) => [
        ...prev.slice(0, 2),
        {
          id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: data.fileName || file.name,
          mimeType: data.mimeType || file.type,
          kind: data.kind || 'document',
          charCount: data.charCount || data.extractedText?.length || 0,
          text: data.extractedText,
        },
      ]);
      toast({
        title: `Attached ${file.name}`,
        description: `Detected ${data.kind === 'jd' ? 'Job Description' : data.kind === 'resume' ? 'Resume / CV' : 'Document'}`,
      });
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Attachment error',
        description: err?.message || 'Could not read this file.',
      });
    } finally {
      setUploadingFile(false);
    }
  };

  const handleSend = async (promptText?: string, forceNewChat?: boolean) => {
    const text = (promptText ?? input).trim();
    const pendingAttachments = promptText ? [] : attachments;
    if ((!text && pendingAttachments.length === 0) || sending || quota?.limitExhausted) return;

    const displayContent =
      text ||
      `Analyze my attached ${pendingAttachments.map((a) => a.name).join(', ')} and recommend next steps.`;

    const optimisticUser: CopilotMessage = {
      id: `local_u_${Date.now()}`,
      role: 'user',
      content: displayContent,
      timestamp: Date.now(),
      attachments:
        pendingAttachments.length > 0
          ? pendingAttachments.map((a) => ({
              name: a.name,
              mimeType: a.mimeType,
              kind: a.kind,
              charCount: a.charCount,
            }))
          : undefined,
    };

    setMessages((prev) => [...prev, optimisticUser]);
    if (!promptText) {
      setInput('');
      setAttachments([]);
    }
    setSending(true);
    setError(null);

    try {
      const res = await fetch('/api/ai/mori-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: displayContent,
          currentPath: currentFullPath,
          chatId: forceNewChat ? undefined : activeChatId,
          createNew: Boolean(forceNewChat || !activeChatId),
          attachments: pendingAttachments.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            kind: a.kind,
            text: a.text || '',
          })),
        }),
      });

      const data = await res.json();

      if (res.status === 403 && data.limitExhausted) {
        setQuota(
          data.quota || {
            remaining: 0,
            limit: quota?.limit ?? 5,
            used: quota?.limit ?? 5,
            planKey: quota?.planKey || 'free',
            isUnlimited: false,
            limitExhausted: true,
          }
        );
        setDismissedLimitOverlay(false);
        setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || 'Mori AI could not process your request');
      }

      if (data.quota) setQuota(data.quota);
      if (data.chatId) setActiveChatId(data.chatId);
      if (Array.isArray(data.threads)) setThreads(data.threads);

      const assistantMsg: CopilotMessage = {
        ...data.message,
        executedActions: Array.isArray(data.executedActions) ? data.executedActions : [],
        widgets: data.message?.widgets || data.widgets,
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

  const handleAnalyzeJdSubmit = async () => {
    const val = jdInput.trim();
    if (!val || sending) return;
    setShowJdTray(false);
    setJdInput('');
    const isUrl = /^https?:\/\/\S+$/i.test(val);
    const prompt = isUrl
      ? `Analyze this job posting URL, add it to my tracker, score my CV fit, and ask me if I want you to auto-apply:\n${val}`
      : `Analyze this job description, add it to my tracker, score my CV fit, and ask me if I want you to auto-apply:\n\n${val}`;
    await handleSend(prompt);
  };

  const updateJobWidgetInMessages = useCallback(
    (jobId: string, updater: (job: MoriJobCardItem) => MoriJobCardItem) => {
      setMessages((prev) =>
        prev.map((m) => {
          if (!m.widgets?.jobs?.length) return m;
          let changed = false;
          const nextJobs = m.widgets.jobs.map((j) => {
            if (j.id !== jobId && j._id !== jobId) return j;
            changed = true;
            return updater(j);
          });
          return changed ? { ...m, widgets: { ...m.widgets, jobs: nextJobs } } : m;
        })
      );
    },
    []
  );

  const handleToggleSaveJob = async (job: MoriJobCardItem) => {
    if (job.isUnavailable || job.isExpired) return;
    const jobId = job.id || job._id;
    if (!jobId || savingJobIds[jobId]) return;

    setSavingJobIds((prev) => ({ ...prev, [jobId]: true }));
    try {
      if (job.isSaved) {
        const targetId = job.tracker?.applicationId || jobId;
        const res = await fetch(`/api/jobs/${encodeURIComponent(targetId)}`, {
          method: 'DELETE',
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Could not remove saved job');
        }
        updateJobWidgetInMessages(jobId, (j) => ({
          ...j,
          isSaved: false,
          tracker: j.isApplied ? j.tracker : null,
        }));
        window.dispatchEvent(new CustomEvent('jobDeleted'));
        refreshWorkspace();
        toast({ title: 'Removed from Saved Jobs', description: `${job.title} at ${job.company}` });
      } else {
        const res = await fetch('/api/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobId,
            title: job.title,
            company: job.company,
            location: job.location,
            source: job.source || 'Job Feed',
            jobUrl: job.applyUrl || '',
            status: 'saved',
            matchScore: job.matchScore,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Could not save job');
        }
        const applicationId = String(
          data?.application?._id || data?.job?._id || data?._id || job.tracker?.applicationId || jobId
        );
        updateJobWidgetInMessages(jobId, (j) => ({
          ...j,
          isSaved: true,
          tracker: j.tracker || {
            applicationId,
            status: 'saved',
            hasCV: false,
            hasCoverLetter: false,
          },
        }));
        window.dispatchEvent(new CustomEvent('jobUpdated'));
        refreshWorkspace();
        toast({ title: 'Saved job', description: `${job.title} at ${job.company}` });
      }
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Save action failed',
        description: err?.message || 'Could not update saved state.',
      });
    } finally {
      setSavingJobIds((prev) => ({ ...prev, [jobId]: false }));
    }
  };

  const handleApplyJob = async (job: MoriJobCardItem) => {
    if (job.isUnavailable || job.isExpired) return;
    const jobId = job.id || job._id;
    if (!jobId || applyingJobIds[jobId]) return;

    setApplyingJobIds((prev) => ({ ...prev, [jobId]: true }));
    setJobStatus(jobId, {
      step: 'saving',
      title: `Starting Auto-Apply for ${job.title}`,
      description: `Preparing tailored documents for ${job.company}...`,
      progress: 15,
      company: job.company,
      jobTitle: job.title,
    });

    try {
      const salaryText =
        job.salaryMin || job.salaryMax
          ? `${job.salaryCurrency || '$'}${job.salaryMin || ''}${job.salaryMax ? ` - ${job.salaryMax}` : ''}`
          : undefined;
      const res = await fetch('/api/jobs/auto-apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId,
          title: job.title,
          company: job.company,
          location: job.location,
          source: job.source || 'Job Feed',
          jobUrl: job.applyUrl || '',
          description: job.description || '',
          atsType: job.atsType,
          salary: salaryText,
          matchScore: job.matchScore,
          screeningQuestions: [],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setJobStatus(jobId, {
          step: 'failed',
          title: data.error || 'Auto-Apply could not start',
          description: data.message || 'Please check your quota or apply manually.',
          progress: 100,
          success: false,
          company: job.company,
          jobTitle: job.title,
        });
        toast({
          variant: 'destructive',
          title: 'Auto-Apply paused',
          description: data.error || data.message || 'Could not queue this job.',
        });
        return;
      }

      setJobStatus(jobId, {
        step: 'queued',
        title: `Auto-Applying to ${job.title}`,
        description: `Queued for ${job.company}. Live updates appear in the tray.`,
        progress: 30,
        company: job.company,
        jobTitle: job.title,
      });
      const applicationId = String(
        data?.applicationId || data?.application?._id || job.tracker?.applicationId || jobId
      );
      updateJobWidgetInMessages(jobId, (j) => ({
        ...j,
        isSaved: true,
        isApplied: true,
        tracker: j.tracker || {
          applicationId,
          status: 'applied',
          hasCV: true,
          hasCoverLetter: false,
        },
      }));
      invalidateApplicationProgress(queryClient);
      refreshWorkspace();
      toast({
        title: 'Auto-Apply queued',
        description: `${job.title} at ${job.company}`,
      });
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Auto-Apply error',
        description: err?.message || 'Network error while queuing application.',
      });
    } finally {
      setApplyingJobIds((prev) => ({ ...prev, [jobId]: false }));
    }
  };

  const handleCtaClick = async (cta: MoriCtaItem, widgets?: CopilotMessage['widgets']) => {
    if (runningCtaIds[cta.id]) return;

    if (cta.kind === 'navigate' && cta.path) {
      router.push(cta.path);
      return;
    }

    if (cta.kind === 'prompt' && cta.prompt) {
      await handleSend(cta.prompt);
      return;
    }

    if (cta.kind === 'save_job' && cta.jobId) {
      const targetJob = widgets?.jobs?.find((j) => j.id === cta.jobId || j._id === cta.jobId);
      if (targetJob) await handleToggleSaveJob(targetJob);
      return;
    }

    if (cta.kind === 'auto_apply_job' && cta.jobId) {
      const targetJob = widgets?.jobs?.find((j) => j.id === cta.jobId || j._id === cta.jobId);
      if (targetJob) await handleApplyJob(targetJob);
      return;
    }

    if (cta.kind === 'automation_action' && cta.applicationId && cta.decision) {
      setRunningCtaIds((prev) => ({ ...prev, [cta.id]: true }));
      try {
        const res = await fetch(
          `/api/applications/${encodeURIComponent(cta.applicationId)}/automation`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: cta.decision }),
          }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Could not update automation');
        }
        invalidateApplicationProgress(queryClient);
        refreshWorkspace();
        toast({
          title: 'Automation updated',
          description: `${cta.label} applied successfully.`,
        });
      } catch (err: any) {
        toast({
          variant: 'destructive',
          title: 'Action failed',
          description: err?.message || 'Could not run automation action.',
        });
      } finally {
        setRunningCtaIds((prev) => ({ ...prev, [cta.id]: false }));
      }
    }
  };

  const openCvPreview = async (cv: MoriCvCardItem) => {
    if (cv.isUnavailable) return;
    setPreviewDoc({
      documentType: 'cv',
      documentId: cv.id,
      documentTitle: cv.title,
      documentData: cv.cvData,
      template: cv.template || CANVAS_TEMPLATES[0],
      isLoading: true,
    });
    try {
      const res = await fetch(`/api/cvs/${encodeURIComponent(cv.id)}`, { cache: 'no-store' });
      const data = await res.json();
      const loaded = data?.cv || data?.data;
      if (res.ok && loaded) {
        setPreviewDoc({
          documentType: 'cv',
          documentId: cv.id,
          documentTitle: loaded.title || cv.title,
          documentData: loaded.cvData || loaded.resumeData || cv.cvData,
          template:
            loaded.cvData?.metadata?.canvasTemplate ||
            loaded.metadata?.canvasTemplate ||
            cv.template ||
            CANVAS_TEMPLATES[0],
          isLoading: false,
        });
      } else {
        setPreviewDoc((prev) => (prev ? { ...prev, isLoading: false } : null));
      }
    } catch {
      setPreviewDoc((prev) => (prev ? { ...prev, isLoading: false } : null));
    }
  };

  const openCoverLetterPreview = async (cl: MoriCoverLetterItem) => {
    if (cl.isUnavailable) return;
    setPreviewDoc({
      documentType: 'coverLetter',
      documentId: cl.id,
      documentTitle: cl.title,
      documentData: cl,
      cvData: {},
      isLoading: true,
    });
    try {
      const res = await fetch(`/api/cover-letters/${encodeURIComponent(cl.id)}`, {
        cache: 'no-store',
      });
      const data = await res.json();
      const loaded = data?.coverLetter || data?.data;
      if (res.ok && loaded) {
        setPreviewDoc({
          documentType: 'coverLetter',
          documentId: cl.id,
          documentTitle: loaded.title || cl.title,
          documentData: loaded,
          cvData: loaded.cvData || {},
          isLoading: false,
        });
      } else {
        setPreviewDoc((prev) => (prev ? { ...prev, isLoading: false } : null));
      }
    } catch {
      setPreviewDoc((prev) => (prev ? { ...prev, isLoading: false } : null));
    }
  };

  const openCvInlineEditor = (cv: MoriCvCardItem) => {
    if (cv.isUnavailable) return;
    const raw = cv.cvData || {};
    const personal = raw.personalInfo || raw.personal || {};
    const skillsArr = Array.isArray(raw.skills)
      ? raw.skills
          .map((s: any) => (typeof s === 'string' ? s : s?.name || s?.skill || ''))
          .filter(Boolean)
      : [];
    setEditingDoc({
      type: 'cv',
      id: cv.id,
      title: cv.title || 'My CV',
      fullName: personal.fullName || personal.name || '',
      headline: personal.jobTitle || personal.title || '',
      summary: raw.summary || personal.summary || '',
      skillsText: skillsArr.join(', '),
      rawCvData: raw,
      saving: false,
    });
  };

  const openClInlineEditor = (cl: MoriCoverLetterItem) => {
    if (cl.isUnavailable) return;
    setEditingDoc({
      type: 'coverLetter',
      id: cl.id,
      title: cl.title || 'Cover Letter',
      header: cl.header || '',
      body: cl.body || cl.content || '',
      footer: cl.footer || '',
      targetCompany: cl.targetCompany || '',
      targetPosition: cl.targetPosition || '',
      saving: false,
    });
  };

  const handleSaveInlineEdit = async () => {
    if (!editingDoc || editingDoc.saving) return;
    setEditingDoc({ ...editingDoc, saving: true });
    try {
      if (editingDoc.type === 'cv') {
        const nextSkills = editingDoc.skillsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const updatedCvData = {
          ...editingDoc.rawCvData,
          summary: editingDoc.summary,
          personalInfo: {
            ...(editingDoc.rawCvData?.personalInfo || {}),
            fullName: editingDoc.fullName,
            name: editingDoc.fullName,
            jobTitle: editingDoc.headline,
            title: editingDoc.headline,
            summary: editingDoc.summary,
          },
          skills: nextSkills,
        };
        const res = await fetch(`/api/cvs/${encodeURIComponent(editingDoc.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: editingDoc.title,
            cvData: updatedCvData,
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || 'Could not update CV');
        }
        setMessages((prev) =>
          prev.map((m) =>
            m.widgets?.cvs
              ? {
                  ...m,
                  widgets: {
                    ...m.widgets,
                    cvs: m.widgets.cvs.map((c) =>
                      c.id === editingDoc.id
                        ? { ...c, title: editingDoc.title, cvData: updatedCvData }
                        : c
                    ),
                  },
                }
              : m
          )
        );
        toast({ title: 'CV saved', description: `${editingDoc.title} updated.` });
      } else {
        const res = await fetch(`/api/cover-letters/${encodeURIComponent(editingDoc.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: editingDoc.title,
            header: editingDoc.header,
            body: editingDoc.body,
            footer: editingDoc.footer,
            targetCompany: editingDoc.targetCompany,
            targetPosition: editingDoc.targetPosition,
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || 'Could not update Cover Letter');
        }
        const merged = [editingDoc.header, editingDoc.body, editingDoc.footer]
          .filter(Boolean)
          .join('\n\n');
        setMessages((prev) =>
          prev.map((m) =>
            m.widgets?.coverLetters
              ? {
                  ...m,
                  widgets: {
                    ...m.widgets,
                    coverLetters: m.widgets.coverLetters.map((cl) =>
                      cl.id === editingDoc.id
                        ? {
                            ...cl,
                            title: editingDoc.title,
                            header: editingDoc.header,
                            body: editingDoc.body,
                            footer: editingDoc.footer,
                            content: merged,
                          }
                        : cl
                    ),
                  },
                }
              : m
          )
        );
        toast({ title: 'Cover letter saved', description: `${editingDoc.title} updated.` });
      }
      refreshWorkspace();
      setEditingDoc(null);
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Save failed',
        description: err?.message || 'Could not save changes.',
      });
      setEditingDoc((prev) => (prev ? { ...prev, saving: false } : null));
    }
  };

  const handleStartNewChat = () => {
    setActiveChatId(null);
    setMessages([]);
    setError(null);
    setShowHistoryMenu(false);
    setShowJdTray(false);
  };

  const handleArchiveThread = async (threadId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const res = await fetch(`/api/ai/mori-assistant?chatId=${encodeURIComponent(threadId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok) {
        if (Array.isArray(data.threads)) setThreads(data.threads);
        if (data.quota) setQuota(data.quota);
        if (activeChatId === threadId) {
          handleStartNewChat();
        }
      }
    } catch {
      toast({ variant: 'destructive', title: 'Failed to remove chat thread' });
    }
  };

  const handleActionTile = (tile: ActionTile) => {
    if (tile.action === 'jd_composer') {
      setShowJdTray(true);
      return;
    }
    if (tile.action === 'upload_file') {
      fileInputRef.current?.click();
      return;
    }
    if (tile.prompt) {
      handleSend(tile.prompt);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const limitExhausted = Boolean(quota?.limitExhausted);

  const sidebarTree = (
    <>
      {/* Mobile/tablet backdrop when overlaying */}
      <AnimatePresence>
        {hasMounted && isOpen && !isDesktopLayout && (
          <motion.div
            key="mori-mobile-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 bg-black/55 backdrop-blur-[2px] z-[115] lg:hidden"
            onClick={onClose}
            aria-hidden="true"
          />
        )}
      </AnimatePresence>

      {/* Docked right sidebar on desktop, full fixed overlay on mobile (< 1024px) */}
      <motion.aside
        key={isDesktopLayout ? 'mori-desktop' : 'mori-mobile'}
        id="mori-copilot-sidebar"
        aria-label="Mori AI Assistant"
        aria-hidden={!isOpen}
        inert={!isOpen || undefined}
        initial={false}
        animate={
          isDesktopLayout
            ? { width: isOpen ? desktopWidth : 0, opacity: isOpen ? 1 : 0 }
            : { x: isOpen ? 0 : '100%', opacity: isOpen ? 1 : 0 }
        }
        transition={SIDEBAR_SPRING}
        className={
          isDesktopLayout
            ? 'relative shrink-0 h-full overflow-hidden z-20'
            : `fixed inset-0 sm:inset-y-0 sm:left-auto sm:right-0 z-[120] w-full sm:w-[92%] sm:max-w-[428px] h-[100dvh] p-2 ${
                !isOpen ? 'pointer-events-none' : ''
              }`
        }
      >
        <div
          style={isDesktopLayout ? { width: desktopWidth } : undefined}
          className={`h-full ${isDesktopLayout ? 'py-2 pr-2 pl-0' : ''}`}
        >
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingFile(true);
            }}
            onDragLeave={() => setIsDraggingFile(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingFile(false);
              const dropped = e.dataTransfer.files?.[0];
              if (dropped) void handleFileAttach(dropped);
            }}
            className={`relative h-full flex flex-col app-page-bg overflow-hidden rounded-2xl border border-gray-200 dark:border-white/[0.08] ${
              isDesktopLayout ? 'shadow-xs' : 'shadow-xl'
            }`}
          >
          {/* Drag-drop overlay */}
          {isDraggingFile && (
            <div className="absolute inset-0 z-40 bg-emerald-500/10 backdrop-blur-[2px] border-2 border-dashed border-emerald-500 flex flex-col items-center justify-center gap-2 pointer-events-none">
              <Upload className="w-7 h-7 text-emerald-600 dark:text-[#36D39B]" />
              <p className="text-xs font-semibold text-emerald-800 dark:text-[#36D39B]">
                Drop Resume or JD file (PDF, DOCX, TXT)
              </p>
            </div>
          )}

          {/* Header — matches main content header height (h-14 = 56px) */}
          <div className="h-14 flex items-center justify-between gap-2 px-4 border-b border-gray-200/80 dark:border-white/[0.08] flex-shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#013f2e]/10 dark:bg-[#36D39B]/15 text-[#013f2e] dark:text-[#36D39B] flex items-center justify-center flex-shrink-0">
                <MoriAssistantIcon size={17} />
              </div>
              <div className="min-w-0 flex items-center gap-2">
                <h2 className="text-sm font-semibold text-gray-900 dark:text-white leading-none truncate">
                  Mori AI
                </h2>
                {quota && !quota.isUnlimited && (
                  <span className="text-[10.5px] font-medium px-1.5 py-0.5 rounded-full bg-gray-200/70 dark:bg-white/[0.08] text-gray-600 dark:text-gray-300 tabular-nums">
                    {quota.remaining}/{quota.limit}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 flex-shrink-0">
              <button
                type="button"
                onClick={() => setShowJdTray((v) => !v)}
                title="Analyze & Add Job Description"
                className={`px-2 py-1 rounded-lg text-[11px] font-medium transition-colors flex items-center gap-1 ${
                  showJdTray
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-[#36D39B]'
                    : 'text-gray-600 dark:text-gray-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Add JD</span>
              </button>
              <button
                type="button"
                onClick={() => setShowHistoryMenu((v) => !v)}
                title="Saved Chat History"
                aria-label="Saved Chat History"
                className={`p-1.5 rounded-lg transition-colors ${
                  showHistoryMenu
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-[#36D39B]'
                    : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                }`}
              >
                <History className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleStartNewChat}
                title="New chat"
                aria-label="Start new chat"
                className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Mori AI"
                className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Saved Chat History Panel */}
          {showHistoryMenu && (
            <div className="border-b border-gray-200/80 dark:border-white/[0.08] px-3 py-2.5 bg-white/70 dark:bg-white/[0.03] max-h-56 overflow-y-auto space-y-1.5 flex-shrink-0">
              <div className="flex items-center justify-between px-1 pb-1">
                <span className="text-[11px] font-semibold text-gray-600 dark:text-gray-300">
                  Saved Conversations ({threads.length})
                </span>
                <button
                  type="button"
                  onClick={handleStartNewChat}
                  className="text-[11px] font-medium text-emerald-700 dark:text-[#36D39B] hover:underline"
                >
                  + New Chat
                </button>
              </div>
              {threads.length === 0 ? (
                <p className="text-[11px] text-gray-500 dark:text-gray-400 px-1 py-2">
                  No saved conversations yet. Send a message to start.
                </p>
              ) : (
                threads.map((t) => (
                  <div
                    key={t.id}
                    onClick={() => {
                      setShowHistoryMenu(false);
                      void loadHistory({ chatId: t.id });
                    }}
                    className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg cursor-pointer transition-colors border ${
                      t.id === activeChatId
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-gray-900 dark:text-white'
                        : 'bg-white/60 dark:bg-white/[0.03] border-transparent hover:border-gray-200 dark:hover:border-white/[0.08] text-gray-700 dark:text-gray-300'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[11.5px] font-medium truncate">{t.title}</p>
                      {t.preview && (
                        <p className="text-[10px] text-gray-500 dark:text-gray-400 truncate">
                          {t.preview}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => handleArchiveThread(t.id, e)}
                      aria-label={`Remove ${t.title}`}
                      className="p-1 rounded opacity-0 group-hover:opacity-100 text-gray-400 hover:text-red-500 transition-opacity"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Merged Smart Job Analysis Quick Tray */}
          {showJdTray && (
            <div className="border-b border-gray-200/80 dark:border-white/[0.08] p-3 bg-white/75 dark:bg-white/[0.04] space-y-2 flex-shrink-0">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-gray-800 dark:text-gray-100">
                  Smart Job Analysis — Add JD or URL
                </span>
                <button
                  type="button"
                  onClick={() => setShowJdTray(false)}
                  className="text-gray-400 hover:text-gray-700 dark:hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <textarea
                rows={3}
                value={jdInput}
                onChange={(e) => setJdInput(e.target.value)}
                placeholder="Paste a full job description or job posting URL (LinkedIn, Greenhouse, Lever, etc.)..."
                className="w-full rounded-lg border border-gray-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.04] px-2.5 py-2 text-xs text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/35"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] text-gray-500 dark:text-gray-400">
                  Mori parses, checks CV fit, saves it, and asks before applying.
                </span>
                <button
                  type="button"
                  disabled={!jdInput.trim() || sending}
                  onClick={handleAnalyzeJdSubmit}
                  className="px-3 py-1.5 rounded-lg bg-[#013f2e] hover:bg-[#02553f] dark:bg-[#36D39B] dark:hover:bg-[#2cc08b] text-white dark:text-[#013f2e] text-[11px] font-semibold disabled:opacity-40 transition-colors flex-shrink-0"
                >
                  Analyze & Save JD
                </button>
              </div>
            </div>
          )}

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
              <div className="space-y-4 py-1">
                <div className="rounded-xl p-3.5 bg-emerald-500/8 dark:bg-[#36D39B]/10 border border-emerald-500/20">
                  <p className="text-xs font-semibold text-gray-900 dark:text-white mb-1">
                    Workspace AI Copilot
                  </p>
                  <p className="text-[11.5px] text-gray-600 dark:text-gray-300 leading-relaxed">
                    Analyze JDs & auto-apply, attach resumes/JDs, preview & edit CVs or cover letters, check paused applications, and manage job matches right here.
                  </p>
                </div>

                {!limitExhausted && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider px-0.5">
                      Quick Actions
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {NEW_CHAT_ACTION_TILES.map((tile) => {
                        const Icon = tile.icon;
                        return (
                          <button
                            key={tile.id}
                            type="button"
                            disabled={sending}
                            onClick={() => handleActionTile(tile)}
                            className="text-left rounded-xl p-2.5 bg-white dark:bg-white/[0.04] border border-gray-200/80 dark:border-white/[0.08] hover:border-emerald-500/45 dark:hover:border-[#36D39B]/45 hover:shadow-xs transition-all flex flex-col gap-1.5 disabled:opacity-50"
                          >
                            <div
                              className={`w-7 h-7 rounded-lg flex items-center justify-center ${tile.accentClass}`}
                            >
                              <Icon className="w-3.5 h-3.5" />
                            </div>
                            <div>
                              <p className="text-[11.5px] font-semibold text-gray-900 dark:text-white leading-snug">
                                {tile.title}
                              </p>
                              <p className="text-[10.5px] text-gray-500 dark:text-gray-400 leading-snug mt-0.5">
                                {tile.subtitle}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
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
                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="mb-1 flex flex-wrap gap-1 justify-end max-w-[92%]">
                      {msg.attachments.map((att, idx) => (
                        <span
                          key={`${msg.id}_att_${idx}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-white dark:bg-white/[0.08] border border-gray-200 dark:border-white/[0.1] text-gray-700 dark:text-gray-200"
                        >
                          <Paperclip className="w-2.5 h-2.5" />
                          <span className="truncate max-w-[160px]">{att.name}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  <div
                    className={`max-w-[94%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-[#013f2e] text-white dark:bg-[#36D39B] dark:text-[#013f2e] font-medium rounded-br-sm'
                        : 'bg-white dark:bg-white/[0.06] text-gray-800 dark:text-gray-100 border border-gray-200/80 dark:border-white/[0.08] rounded-bl-sm'
                    }`}
                  >
                    {msg.role === 'user' ? (
                      <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                    ) : (
                      <MoriWidgetErrorBoundary
                        fallback={<p className="whitespace-pre-wrap break-words">{msg.content}</p>}
                      >
                        <MoriMarkdown content={msg.content} />
                      </MoriWidgetErrorBoundary>
                    )}
                  </div>

                  {msg.executedActions && msg.executedActions.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5 max-w-[94%]">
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

                  {/* CV Thumbnail Cards (Carousel when 2+) */}
                  {msg.role === 'assistant' && msg.widgets?.cvs && msg.widgets.cvs.length > 0 && (
                    <div className="mt-2.5 w-full">
                      <MoriHorizontalCarousel title="Resumes" count={msg.widgets.cvs.length}>
                        {msg.widgets.cvs.map((cv) => (
                          <div
                            key={`${msg.id}_cv_${cv.id}`}
                            className={`snap-start rounded-xl border border-gray-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] p-2.5 flex items-start gap-2.5 shadow-xs ${
                              msg.widgets!.cvs!.length > 1
                                ? 'min-w-[275px] max-w-[295px] flex-shrink-0'
                                : 'w-full'
                            }`}
                          >
                            {cv.isUnavailable ? (
                              <div className="w-full py-2 px-1 flex items-center gap-2 text-gray-500 dark:text-gray-400">
                                <Ban className="w-4 h-4 flex-shrink-0" />
                                <div className="min-w-0">
                                  <p className="text-xs font-medium truncate">{cv.title}</p>
                                  <p className="text-[10.5px] opacity-80">
                                    {cv.unavailableReason || 'This CV is no longer available'}
                                  </p>
                                </div>
                              </div>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openCvPreview(cv)}
                                  className="relative w-[72px] h-[102px] rounded-lg overflow-hidden border border-gray-200 dark:border-white/[0.1] bg-white flex-shrink-0 hover:ring-2 hover:ring-emerald-500/40 transition-all"
                                  aria-label={`Preview ${cv.title}`}
                                >
                                  {cv.cvData ? (
                                    <MoriWidgetErrorBoundary
                                      fallback={
                                        <div className="w-full h-full flex items-center justify-center bg-gray-100 text-gray-400">
                                          <FileText className="w-5 h-5" />
                                        </div>
                                      }
                                    >
                                      <CVPreviewThumbnail
                                        cvData={cv.cvData}
                                        template={cv.template || CANVAS_TEMPLATES[0]}
                                        className="bg-white pointer-events-none"
                                      />
                                    </MoriWidgetErrorBoundary>
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center bg-gray-100 text-gray-400">
                                      <FileText className="w-5 h-5" />
                                    </div>
                                  )}
                                </button>

                                <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                                  <div>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-emerald-500/12 text-emerald-700 dark:text-[#36D39B]">
                                        {cv.isMaster
                                          ? 'Profile CV'
                                          : cv.cvType === 'tailored'
                                            ? 'Tailored CV'
                                            : 'Resume'}
                                      </span>
                                      {typeof cv.score === 'number' && (
                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-gray-100 dark:bg-white/[0.08] text-gray-700 dark:text-gray-300">
                                          ATS {cv.score}%
                                        </span>
                                      )}
                                    </div>
                                    <p className="mt-1 text-xs font-semibold text-gray-900 dark:text-white truncate">
                                      {cv.title}
                                    </p>
                                  </div>

                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <button
                                      type="button"
                                      onClick={() => openCvPreview(cv)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-[#013f2e] hover:bg-[#02553f] dark:bg-[#36D39B] dark:hover:bg-[#2cc08b] text-white dark:text-[#013f2e] transition-colors"
                                    >
                                      <Eye className="w-3 h-3" />
                                      <span>Preview</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openCvInlineEditor(cv)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border border-gray-200 dark:border-white/[0.12] text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      <span>Edit</span>
                                    </button>
                                  </div>
                                </div>
                              </>
                            )}
                          </div>
                        ))}
                      </MoriHorizontalCarousel>
                    </div>
                  )}

                  {/* Cover Letter Cards (Carousel when 2+) */}
                  {msg.role === 'assistant' &&
                    msg.widgets?.coverLetters &&
                    msg.widgets.coverLetters.length > 0 && (
                      <div className="mt-2.5 w-full">
                        <MoriHorizontalCarousel
                          title="Cover Letters"
                          count={msg.widgets.coverLetters.length}
                        >
                          {msg.widgets.coverLetters.map((cl) => (
                            <div
                              key={`${msg.id}_cl_${cl.id}`}
                              className={`snap-start rounded-xl border border-gray-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] p-3 flex flex-col justify-between gap-2 shadow-xs ${
                                msg.widgets!.coverLetters!.length > 1
                                  ? 'min-w-[260px] max-w-[285px] flex-shrink-0'
                                  : 'w-full'
                              }`}
                            >
                              {cl.isUnavailable ? (
                                <div className="flex items-center gap-2 text-gray-500 dark:text-gray-400">
                                  <Ban className="w-4 h-4 flex-shrink-0" />
                                  <div className="min-w-0">
                                    <p className="text-xs font-medium truncate">{cl.title}</p>
                                    <p className="text-[10.5px] opacity-80">
                                      {cl.unavailableReason || 'Cover letter deleted'}
                                    </p>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <div>
                                    <div className="flex items-center gap-1.5">
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-sky-500/12 text-sky-700 dark:text-sky-400">
                                        Cover Letter
                                      </span>
                                      {cl.targetCompany && (
                                        <span className="text-[10.5px] text-gray-500 dark:text-gray-400 truncate">
                                          {cl.targetCompany}
                                        </span>
                                      )}
                                    </div>
                                    <p className="mt-1 text-xs font-semibold text-gray-900 dark:text-white truncate">
                                      {cl.title}
                                    </p>
                                    {cl.content && (
                                      <p className="mt-1 text-[11px] text-gray-600 dark:text-gray-300 line-clamp-2">
                                        {cl.content}
                                      </p>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => openCoverLetterPreview(cl)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-[#013f2e] hover:bg-[#02553f] dark:bg-[#36D39B] dark:hover:bg-[#2cc08b] text-white dark:text-[#013f2e] transition-colors"
                                    >
                                      <Eye className="w-3 h-3" />
                                      <span>Preview</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openClInlineEditor(cl)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border border-gray-200 dark:border-white/[0.12] text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      <span>Edit</span>
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          ))}
                        </MoriHorizontalCarousel>
                      </div>
                    )}

                  {/* Job Cards (Horizontal Carousel when 2+, graceful card when expired/removed) */}
                  {msg.role === 'assistant' && msg.widgets?.jobs && msg.widgets.jobs.length > 0 && (
                    <div className="mt-2.5 w-full">
                      <MoriHorizontalCarousel title="Job Matches" count={msg.widgets.jobs.length}>
                        {msg.widgets.jobs.map((job, idx) => (
                          <div
                            key={`${msg.id}_job_${job.id || idx}`}
                            className={
                              msg.widgets!.jobs!.length > 1
                                ? 'snap-start min-w-[305px] max-w-[325px] flex-shrink-0'
                                : 'w-full'
                            }
                          >
                            {job.isUnavailable || job.isExpired ? (
                              <div className="rounded-xl border border-gray-200 dark:border-white/[0.08] bg-white/70 dark:bg-white/[0.03] p-3 flex items-start gap-2.5 text-gray-500 dark:text-gray-400">
                                <Ban className="w-4 h-4 mt-0.5 flex-shrink-0" />
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-300 truncate">
                                    {job.title} — {job.company}
                                  </p>
                                  <p className="text-[11px] mt-0.5">
                                    {job.unavailableReason || 'This listing has expired or was removed.'}
                                  </p>
                                </div>
                              </div>
                            ) : (
                              <MoriWidgetErrorBoundary>
                                <JobCard
                                  job={sanitizeJobForCard(job)}
                                  isSaved={Boolean(job.isSaved)}
                                  isApplied={Boolean(job.isApplied)}
                                  saving={Boolean(savingJobIds[job.id])}
                                  applying={Boolean(applyingJobIds[job.id])}
                                  tracker={job.tracker || undefined}
                                  progress={
                                    (job.tracker?.applicationId
                                      ? getForApplication(job.tracker.applicationId)
                                      : undefined) || getForJob(job.id)
                                  }
                                  colorIndex={idx}
                                onOpen={() => {
                                  if (job.tracker?.applicationId) {
                                    router.push(`/dashboard/jobs?tab=applications&jobId=${job.tracker.applicationId}`);
                                  } else if (job.applyUrl) {
                                    window.open(job.applyUrl, '_blank', 'noopener,noreferrer');
                                  }
                                }}
                                onSave={() => handleToggleSaveJob(job)}
                                onApply={() => handleApplyJob(job)}
                                onOpenTracker={() => {
                                  if (job.tracker?.applicationId) {
                                    router.push(`/dashboard/jobs?tab=applications&jobId=${job.tracker.applicationId}`);
                                  } else {
                                    router.push('/dashboard/jobs?tab=applications');
                                  }
                                }}
                                onOpenDocuments={() => {
                                  router.push('/dashboard/jobs?tab=documents');
                                }}
                                />
                              </MoriWidgetErrorBoundary>
                            )}
                          </div>
                        ))}
                      </MoriHorizontalCarousel>
                    </div>
                  )}

                  {msg.role === 'assistant' && msg.widgets?.ctas && msg.widgets.ctas.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5 w-full">
                      {msg.widgets.ctas.map((cta) => {
                        const busy = Boolean(runningCtaIds[cta.id]);
                        return (
                          <button
                            key={`${msg.id}_cta_${cta.id}`}
                            type="button"
                            disabled={busy || sending}
                            onClick={() => handleCtaClick(cta, msg.widgets)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-colors disabled:opacity-50 ${
                              cta.variant === 'primary'
                                ? 'bg-[#013f2e] hover:bg-[#02553f] dark:bg-[#36D39B] dark:hover:bg-[#2cc08b] text-white dark:text-[#013f2e]'
                                : 'bg-white dark:bg-white/[0.06] border border-gray-200 dark:border-white/[0.12] text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/[0.1]'
                            }`}
                          >
                            {busy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : cta.kind === 'navigate' ? (
                              <ExternalLink className="w-3 h-3" />
                            ) : null}
                            <span>{cta.label}</span>
                          </button>
                        );
                      })}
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
                onRetry={() => loadHistory({ chatId: activeChatId || undefined })}
              />
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Inline CV / Cover Letter Quick Editor Modal Sheet */}
          {editingDoc && (
            <div className="border-t border-gray-200/80 dark:border-white/[0.08] p-3 bg-white dark:bg-[#141810] space-y-2.5 max-h-[52%] overflow-y-auto flex-shrink-0 shadow-inner">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-gray-900 dark:text-white flex items-center gap-1.5">
                  <Pencil className="w-3.5 h-3.5 text-emerald-600 dark:text-[#36D39B]" />
                  <span>Edit {editingDoc.type === 'cv' ? 'Resume / CV' : 'Cover Letter'}</span>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const path =
                        editingDoc.type === 'cv'
                          ? `/editor?cvId=${encodeURIComponent(editingDoc.id)}`
                          : `/editor?tab=cover-letter&clId=${encodeURIComponent(editingDoc.id)}`;
                      setEditingDoc(null);
                      router.push(path);
                    }}
                    className="text-[11px] font-medium text-emerald-700 dark:text-[#36D39B] hover:underline flex items-center gap-1"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Full Builder</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingDoc(null)}
                    className="p-1 text-gray-400 hover:text-gray-700 dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {editingDoc.type === 'cv' ? (
                <div className="space-y-2 text-xs">
                  <input
                    type="text"
                    value={editingDoc.title}
                    onChange={(e) => setEditingDoc({ ...editingDoc, title: e.target.value })}
                    placeholder="CV Title"
                    className="w-full rounded-lg border border-gray-200 dark:border-white/[0.12] bg-gray-50 dark:bg-white/[0.04] px-2.5 py-1.5 text-xs text-gray-900 dark:text-white"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={editingDoc.fullName}
                      onChange={(e) => setEditingDoc({ ...editingDoc, fullName: e.target.value })}
                      placeholder="Full Name"
                      className="rounded-lg border border-gray-200 dark:border-white/[0.12] bg-gray-50 dark:bg-white/[0.04] px-2.5 py-1.5 text-xs text-gray-900 dark:text-white"
                    />
                    <input
                      type="text"
                      value={editingDoc.headline}
                      onChange={(e) => setEditingDoc({ ...editingDoc, headline: e.target.value })}
                      placeholder="Target Role / Headline"
                      className="rounded-lg border border-gray-200 dark:border-white/[0.12] bg-gray-50 dark:bg-white/[0.04] px-2.5 py-1.5 text-xs text-gray-900 dark:text-white"
                    />
                  </div>
                  <textarea
                    rows={3}
                    value={editingDoc.summary}
                    onChange={(e) => setEditingDoc({ ...editingDoc, summary: e.target.value })}
                    placeholder="Professional summary..."
                    className="w-full rounded-lg border border-gray-200 dark:border-white/[0.12] bg-gray-50 dark:bg-white/[0.04] px-2.5 py-1.5 text-xs text-gray-900 dark:text-white"
                  />
                  <input
                    type="text"
                    value={editingDoc.skillsText}
                    onChange={(e) => setEditingDoc({ ...editingDoc, skillsText: e.target.value })}
                    placeholder="Skills (comma-separated)"
                    className="w-full rounded-lg border border-gray-200 dark:border-white/[0.12] bg-gray-50 dark:bg-white/[0.04] px-2.5 py-1.5 text-xs text-gray-900 dark:text-white"
                  />
                </div>
              ) : (
                <div className="space-y-2 text-xs">
                  <input
                    type="text"
                    value={editingDoc.title}
                    onChange={(e) => setEditingDoc({ ...editingDoc, title: e.target.value })}
                    placeholder="Cover Letter Title"
                    className="w-full rounded-lg border border-gray-200 dark:border-white/[0.12] bg-gray-50 dark:bg-white/[0.04] px-2.5 py-1.5 text-xs text-gray-900 dark:text-white"
                  />
                  <input
                    type="text"
                    value={editingDoc.header}
                    onChange={(e) => setEditingDoc({ ...editingDoc, header: e.target.value })}
                    placeholder="Greeting / Header"
                    className="w-full rounded-lg border border-gray-200 dark:border-white/[0.12] bg-gray-50 dark:bg-white/[0.04] px-2.5 py-1.5 text-xs text-gray-900 dark:text-white"
                  />
                  <textarea
                    rows={4}
                    value={editingDoc.body}
                    onChange={(e) => setEditingDoc({ ...editingDoc, body: e.target.value })}
                    placeholder="Cover letter body..."
                    className="w-full rounded-lg border border-gray-200 dark:border-white/[0.12] bg-gray-50 dark:bg-white/[0.04] px-2.5 py-1.5 text-xs text-gray-900 dark:text-white"
                  />
                  <input
                    type="text"
                    value={editingDoc.footer}
                    onChange={(e) => setEditingDoc({ ...editingDoc, footer: e.target.value })}
                    placeholder="Sign-off / Footer"
                    className="w-full rounded-lg border border-gray-200 dark:border-white/[0.12] bg-gray-50 dark:bg-white/[0.04] px-2.5 py-1.5 text-xs text-gray-900 dark:text-white"
                  />
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingDoc(null)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium border border-gray-200 dark:border-white/[0.12] text-gray-600 dark:text-gray-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={editingDoc.saving}
                  onClick={handleSaveInlineEdit}
                  className="px-3 py-1 rounded-lg text-[11px] font-semibold bg-[#013f2e] hover:bg-[#02553f] dark:bg-[#36D39B] dark:hover:bg-[#2cc08b] text-white dark:text-[#013f2e] disabled:opacity-50"
                >
                  {editingDoc.saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          )}

          {/* Composer / Limit Footer */}
          <div className="p-3 border-t border-gray-200/80 dark:border-white/[0.08] flex-shrink-0 space-y-2">
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {attachments.map((att) => (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white dark:bg-white/[0.06] border border-gray-200 dark:border-white/[0.12] text-[11px] text-gray-800 dark:text-gray-200"
                  >
                    <FileText className="w-3 h-3 text-emerald-600 dark:text-[#36D39B]" />
                    <span className="truncate max-w-[150px] font-medium">{att.name}</span>
                    {att.kind && (
                      <span className="text-[9.5px] uppercase px-1 rounded bg-emerald-500/12 text-emerald-700 dark:text-[#36D39B]">
                        {att.kind}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                      }
                      aria-label={`Remove ${att.name}`}
                      className="text-gray-400 hover:text-gray-700 dark:hover:text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.txt,.md,.json,.csv,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileAttach(f);
                e.target.value = '';
              }}
            />

            {limitExhausted ? (
              <div className="space-y-2">
                <MoriChatLimitPanel
                  triggerContext="mori-copilot-sidebar"
                  description={`You've reached your ${quota?.limit ?? 5} free Mori AI messages across editor and assistant this month. Upgrade to Focused for unlimited AI help.`}
                />
                {dismissedLimitOverlay && (
                  <button
                    type="button"
                    onClick={() => setDismissedLimitOverlay(false)}
                    className="w-full py-1 text-[11px] font-medium text-emerald-700 dark:text-[#36D39B] hover:underline"
                  >
                    Show upgrade details
                  </button>
                )}
              </div>
            ) : (
              <div className="flex items-end gap-1.5 rounded-xl border border-gray-300 dark:border-white/[0.12] bg-white dark:bg-white/[0.04] px-2.5 py-2 focus-within:ring-2 focus-within:ring-emerald-500/35 focus-within:border-emerald-500">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingFile || sending}
                  title="Attach Resume or JD file (PDF, DOCX, TXT)"
                  aria-label="Attach file"
                  className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors flex-shrink-0 disabled:opacity-40"
                >
                  {uploadingFile ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Paperclip className="w-3.5 h-3.5" />
                  )}
                </button>
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask Mori, paste a JD/URL, or attach a resume..."
                  disabled={sending}
                  className="flex-1 resize-none bg-transparent text-xs text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none max-h-28 leading-relaxed"
                />
                <button
                  type="button"
                  onClick={() => handleSend()}
                  disabled={(!input.trim() && attachments.length === 0) || sending}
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
          {/* Upgrade Overlay when AI message limit is reached — wired to Unified Paywall */}
          {limitExhausted && !dismissedLimitOverlay && (
            <div
              data-testid="mori-upgrade-overlay"
              className="absolute inset-x-0 top-14 bottom-0 z-30 bg-white/88 dark:bg-[#10150d]/92 backdrop-blur-md flex flex-col items-center justify-center p-5 overflow-y-auto"
            >
              <div className="w-full max-w-[340px] space-y-3">
                <div className="flex items-center justify-between text-xs px-1">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-amber-600 dark:text-amber-400">
                    <Zap className="w-3.5 h-3.5" />
                    Monthly AI Limit Reached
                  </span>
                  {quota && !quota.isUnlimited && (
                    <span className="tabular-nums font-medium text-gray-500 dark:text-gray-400">
                      {quota.used ?? quota.limit}/{quota.limit} used
                    </span>
                  )}
                </div>

                <MoriChatLimitPanel
                  triggerContext="mori-copilot-sidebar"
                  description={`You've reached your ${quota?.limit ?? 5} free Mori AI messages across the editor and assistant this month. Upgrade to Focused for unlimited AI help.`}
                />

                <button
                  type="button"
                  onClick={() =>
                    openPaymentModal({
                      triggerContext: 'mori-copilot-sidebar',
                      returnUrl: currentFullPath,
                    })
                  }
                  className="w-full py-2 px-3 rounded-xl text-[11.5px] font-medium border border-gray-200 dark:border-white/[0.12] bg-white/70 dark:bg-white/[0.04] text-gray-700 dark:text-gray-200 hover:bg-white dark:hover:bg-white/[0.08] transition-colors"
                >
                  Compare All Plans
                </button>

                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDismissedLimitOverlay(true)}
                    className="w-full py-1 text-[11px] text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
                  >
                    View past conversation
                  </button>
                )}
              </div>
            </div>
          )}
          </div>
        </div>
      </motion.aside>

      {/* Document Preview Sidebar — reused whenever user selects a CV or Cover Letter */}
      {previewDoc && (
        <DocumentPreviewSidebar
          isOpen={Boolean(previewDoc)}
          onClose={() => setPreviewDoc(null)}
          documentType={previewDoc.documentType}
          documentId={previewDoc.documentId}
          documentTitle={previewDoc.documentTitle}
          documentData={previewDoc.documentData}
          cvData={previewDoc.cvData}
          template={previewDoc.template}
          isLoading={previewDoc.isLoading}
        />
      )}
    </>
  );

  if (hasMounted && !isDesktopLayout && typeof document !== 'undefined') {
    return createPortal(sidebarTree, document.body);
  }

  return sidebarTree;
}
