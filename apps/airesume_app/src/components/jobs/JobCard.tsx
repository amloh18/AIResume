'use client';

import React from 'react';
import { motion } from 'framer-motion';
import type { JobListing } from '@/types/automation-schema';
import CompanyLogo from '@/components/ui/CompanyLogo';
import { timeAgo } from '@/lib/utils/format-utils';
import { useJobLiveStatusStore } from '@/lib/stores/jobLiveStatusStore';
import type { ApplicationProgress } from '@/lib/applications/live-progress';
import { extractJobRealSkills } from '@/lib/jobs/roleSkillsMap';
import { getCurrencySymbol, getJobCardColorClass } from '@/lib/config/job-constants';
import { CHIP_INLINE, CHIP_TONES, metricTone, type ChipTone } from '@/components/ui/chip-styles';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  MapPin,
  CheckCircle2,
  Loader2,
  Check,
  Bookmark,
  Zap,
  Briefcase,
  DollarSign,
  X,
  Flame,
  FileText,
  Send,
  AlertCircle,
  FileCheck2,
  Target,
  ShieldCheck,
  Eye,
} from 'lucide-react';
import MoriAssistantIcon from '@/components/mori/MoriAssistantIcon';

/**
 * Tracker snapshot for a job the user has already saved.
 *
 * Supplied by the caller (which resolves it from the dashboard data context),
 * NOT fetched here — the Explore grid renders hundreds of these cards and must
 * stay a pure renderer.
 */
export interface JobCardTrackerInfo {
  /** JobApplication.status — saved | draft | created | applied | screening | interview | offer | accepted | rejected | withdrawn */
  status: string;
  applicationDate?: string;
  /** ATS score of the tailored document, when one exists. */
  atsScore?: number;
  hasCV: boolean;
  hasCoverLetter: boolean;
}

export interface JobCardProps {
  job: JobListing;
  isSaved: boolean;
  isApplied?: boolean;
  applicationMode?: string;
  saving: boolean;
  onOpen: () => void;
  onSave: () => void;
  onApply: () => void;
  onPass?: () => void;
  colorIndex?: number;
  /** Present only for jobs that exist in the user's tracker. */
  tracker?: JobCardTrackerInfo | null;
  /** True while an apply/generate task is in flight for THIS job. */
  applying?: boolean;
  /** 0-100, drives the inline progress readout on the disabled CTA. */
  progressPercent?: number;
  /** Short sentence explaining what is running, shown under the CTAs. */
  progressLabel?: string;
  /** Jump to the application tracker for this job. */
  onOpenTracker?: () => void;
  /** Jump to the documents view for this job. */
  onOpenDocuments?: () => void;
  /** If true, job was auto-saved during apply — hide the explicit save button. */
  savedViaApply?: boolean;
  /**
   * Render mode.
   *
   * `default` is the authenticated Jobs Hub card: save, tracker status, live
   * apply progress and per-user match scores.
   *
   * `public` is the anonymous Explore card. It renders the *same* visual language
   * from the same canonical job data, but every user-scoped affordance is
   * removed — no Save (a mutation), no tracker chip, no match pill, no quota.
   * The action row collapses to "View details" + "Apply with AIResume", and the
   * Apply CTA is expected to route the visitor through authentication.
   *
   * This is a variant rather than a second component on purpose: two job cards
   * drifting apart is exactly how the public and authenticated feeds start
   * disagreeing about the same listing.
   */
  variant?: 'default' | 'public';
  /**
   * Server-derived live progress for this job, when it has an application
   * moving. Supplied by the caller from `useApplicationProgress` — the card
   * stays a pure renderer (the Explore grid mounts hundreds of these).
   *
   * This replaces the card's old client-only timeline, which only ever knew
   * about steps the *browser* performed and fabricated its percentages.
   */
  progress?: ApplicationProgress | null;
}

/**
 * Pipeline stage → chip styling.
 *
 * `saved`/`draft` collapse to one label because the user never sees the
 * distinction; `rejected`/`withdrawn` both read as "Closed" for the same
 * reason. `created` is surfaced as "Staging" to match the kanban column name.
 */
const TRACKER_STAGE_META: Record<string, { label: string; dot: string; chip: string }> = {
  saved: {
    label: 'Saved',
    dot: 'bg-amber-500',
    chip: 'text-amber-800 dark:text-amber-300 bg-amber-500/15 border-amber-500/30',
  },
  draft: {
    label: 'Saved',
    dot: 'bg-amber-500',
    chip: 'text-amber-800 dark:text-amber-300 bg-amber-500/15 border-amber-500/30',
  },
  created: {
    label: 'Staging',
    dot: 'bg-violet-500',
    chip: 'text-violet-800 dark:text-violet-300 bg-violet-500/15 border-violet-500/30',
  },
  applied: {
    label: 'Applied',
    dot: 'bg-sky-500',
    chip: 'text-sky-800 dark:text-sky-300 bg-sky-500/15 border-sky-500/30',
  },
  screening: {
    label: 'Screening',
    dot: 'bg-cyan-500',
    chip: 'text-cyan-800 dark:text-cyan-300 bg-cyan-500/15 border-cyan-500/30',
  },
  interview: {
    label: 'Interview',
    dot: 'bg-orange-500',
    chip: 'text-orange-800 dark:text-orange-300 bg-orange-500/15 border-orange-500/30',
  },
  offer: {
    label: 'Offer',
    dot: 'bg-emerald-500',
    chip: 'text-emerald-800 dark:text-emerald-300 bg-emerald-500/15 border-emerald-500/30',
  },
  accepted: {
    label: 'Accepted',
    dot: 'bg-emerald-600',
    chip: 'text-emerald-800 dark:text-emerald-300 bg-emerald-600/15 border-emerald-600/30',
  },
  rejected: {
    label: 'Closed',
    dot: 'bg-rose-500',
    chip: 'text-rose-800 dark:text-rose-300 bg-rose-500/15 border-rose-500/30',
  },
  withdrawn: {
    label: 'Withdrawn',
    dot: 'bg-gray-500',
    chip: 'text-gray-700 dark:text-gray-300 bg-gray-500/15 border-gray-500/25',
  },
  archived: {
    label: 'Archived',
    dot: 'bg-slate-500',
    chip: 'text-slate-700 dark:text-slate-300 bg-slate-500/15 border-slate-500/25',
  },
};

function trackerStageMeta(status?: string) {
  return TRACKER_STAGE_META[status || ''] || TRACKER_STAGE_META.saved;
}

/**
 * Compact age string for the pipeline strip. Must stay short — it shares one
 * line with the stage chip and the ATS chip.
 */
function shortAge(dateStr?: string): string | null {
  if (!dateStr) return null;
  const ms = Date.now() - new Date(dateStr).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  const days = Math.floor(ms / (1000 * 60 * 60 * 24));
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

const formatSalary = (job: JobListing): string => {
  // Handle nested salary object from recommended/tracker APIs
  const salaryObj = (job as any).salary;
  if (salaryObj && typeof salaryObj === 'object') {
    const min = salaryObj.min;
    const max = salaryObj.max;
    const cur = salaryObj.currency ? ` ${salaryObj.currency}` : '';
    if (!min && !max) return '';
    const minStr = min ? `${min.toLocaleString()}${cur}` : '';
    const maxStr = max ? `${max.toLocaleString()}${cur}` : '';
    if (minStr && maxStr) return `${minStr} – ${maxStr}`;
    return minStr || maxStr;
  }
  // Handle flat fields from discover API
  if (!job.salaryMin && !job.salaryMax) return '';
  const cur = job.salaryCurrency ? ` ${job.salaryCurrency}` : '';
  const min = job.salaryMin ? `${job.salaryMin.toLocaleString()}${cur}` : '';
  const max = job.salaryMax ? `${job.salaryMax.toLocaleString()}${cur}` : '';
  if (min && max) return `${min} – ${max}`;
  return min || max;
};

const extractSkills = (job: JobListing): string[] => {
  return extractJobRealSkills(
    {
      keywords: job.keywords,
      skills: (job as any).skills,
      title: job.title,
      normalizedTitle: (job as any).normalizedTitle,
      description: job.description,
    },
    4
  );
};

const extractExperience = (job: JobListing): number | null => {
  if (job.experienceYears) return job.experienceYears;
  const match = (job.title + ' ' + (job.description || '')).match(/(\d+)\+?\s*(?:yrs|years|yr)/i);
  if (match && match[1]) {
    const parsed = parseInt(match[1], 10);
    if (parsed > 0 && parsed < 25) return parsed;
  }
  return null;
};

export function JobCard({
  job,
  isSaved,
  isApplied = false,
  applicationMode = 'manual_review',
  saving,
  onOpen,
  onSave,
  onApply,
  onPass,
  colorIndex,
  tracker = null,
  applying = false,
  progressPercent,
  progressLabel,
  onOpenTracker,
  onOpenDocuments,
  savedViaApply = false,
  progress = null,
  variant = 'default',
}: JobCardProps) {
  const isPublic = variant === 'public';
  const jobId = String(job._id || job.id || '');
  const liveStatus = useJobLiveStatusStore((state) => (jobId ? state.statuses[jobId] : undefined));
  const { clearStatus } = useJobLiveStatusStore();

  const hasSettledServerProgress = Boolean(
    progress && progress.state !== 'running' && !progress.isActive
  );
  const isInFlight =
    Boolean(applying) ||
    Boolean(progress?.isActive && progress.state === 'running') ||
    (!hasSettledServerProgress &&
      Boolean(
        liveStatus &&
          ['saving', 'tailoring_cv', 'tailoring_cover_letter', 'applying', 'queued', 'matching', 'tailoring', 'submitting'].includes(
            liveStatus.step
          )
      ));
  const effectiveProgressPercent =
    progressPercent ??
    (progress?.isActive && typeof progress.percent === 'number' ? progress.percent : undefined);
  const effectiveProgressLabel =
    progressLabel || progress?.liveText || liveStatus?.description || liveStatus?.title;
  const skills = extractSkills(job);
  const expYears = extractExperience(job);
  const score = job.matchScore || 0;
  const companyName = job.company || 'Confidential';
  const salaryStr = formatSalary(job);
  const cardColorClass = getJobCardColorClass(colorIndex, jobId);

  // Categorize match score into human-friendly confidence bands.
  // `tone` feeds the bare metric treatment (no bg, no border); `dotClass`
  // keeps the leading indicator, which is a separate element.
  let matchTier: { label: string; tone: ChipTone; dotClass: string } = {
    label: 'Match',
    tone: 'slate',
    dotClass: 'bg-gray-400',
  };

  if (score >= 90) {
    matchTier = {
      label: 'Excellent match',
      tone: 'emerald',
      dotClass: 'bg-emerald-500',
    };
  } else if (score >= 80) {
    matchTier = {
      label: 'Strong match',
      tone: 'green',
      dotClass: 'bg-lime-500',
    };
  } else if (score >= 70) {
    matchTier = {
      label: 'Good match',
      tone: 'sky',
      dotClass: 'bg-sky-500',
    };
  } else if (score >= 60) {
    matchTier = {
      label: 'Possible match',
      tone: 'slate',
      dotClass: 'bg-gray-400',
    };
  }

  // Application readiness
  const isAutoApplyCapable = ['naukri', 'indeed'].includes((job.source || '').toLowerCase());

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.25, 0.46, 0.45, 0.94] }}
      onClick={onOpen}
      className={`job-card-discover group relative flex flex-col justify-between rounded-2xl border p-5 cursor-pointer transition-all duration-200 ${cardColorClass} hover:border-lime-500/50 hover:shadow-xl hover:scale-[1.01] min-h-[300px]`}
    >
      {/* Optional subtle pass/dismiss button */}
      {onPass && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPass();
          }}
          title="Don't show me this job again"
          className="absolute top-4 right-4 opacity-0 group-hover:opacity-100 p-1 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 transition-all z-10"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}

      {/* High-match glow ring */}
      {score >= 90 && (
        <div className="absolute inset-0 rounded-2xl ring-2 ring-emerald-500/20 pointer-events-none" />
      )}

      {/* Live status pulse */}
      {liveStatus && (
        <div className="absolute top-3 left-3">
          <span className="relative flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-lime-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-lime-500" />
          </span>
        </div>
      )}

      <div className="flex flex-col h-full gap-3.5">
        {/* Top Header: Company + Sponsorship Badge + Match Quality Pill */}
        <div className="flex items-center justify-between gap-2 pr-6">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <CompanyLogo
              company={companyName}
              size={24}
              logoUrl={job.companyLogo}
              /*
                Never pass a jobId in public mode. CompanyLogo persists a
                freshly-resolved logo with an authenticated PUT to
                `/api/jobs/:id`; on the anonymous Explore page that call would
                401 and leak an authenticated request from a public surface.
              */
              jobId={isPublic ? null : job._id || job.id || ''}
            />
            <span className="text-xs sm:text-sm font-bold text-gray-900 dark:text-white truncate">
              {companyName}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
            {job.sponsorshipInfo && (
              <TooltipProvider delayDuration={120}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={(e) => e.stopPropagation()}
                      className={
                        job.sponsorshipInfo.sponsors
                          ? `${CHIP_INLINE} bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300 border-emerald-500/35 font-semibold cursor-help`
                          : `${CHIP_INLINE} bg-slate-500/10 text-slate-600 dark:bg-white/5 dark:text-slate-400 border-slate-400/25 font-medium cursor-help`
                      }
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          job.sponsorshipInfo.sponsors ? 'bg-emerald-500' : 'bg-slate-400'
                        }`}
                      />
                      <span>{job.sponsorshipInfo.sponsors ? 'Sponsors' : 'No Sponsor'}</span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent
                    side="top"
                    align="center"
                    sideOffset={8}
                    collisionPadding={12}
                    className="z-[100] w-64 rounded-xl border border-gray-200 dark:border-white/15 bg-white dark:bg-[#141a12] p-3 shadow-xl text-left text-gray-900 dark:text-white"
                  >
                    <div className="flex items-center gap-1.5 mb-1">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          job.sponsorshipInfo.sponsors ? 'bg-emerald-500' : 'bg-slate-400'
                        }`}
                      />
                      <span className="text-[11px] font-bold text-gray-900 dark:text-white">
                        {job.sponsorshipInfo.tooltipTitle}
                      </span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-gray-600 dark:text-gray-300">
                      {job.sponsorshipInfo.tooltipDetail}
                    </p>
                    {job.sponsorshipInfo.source && (
                      <p className="mt-1.5 text-[10px] font-medium text-gray-400 dark:text-gray-500">
                        Source: {job.sponsorshipInfo.source}
                      </p>
                    )}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}

            {score > 0 && (
              <TooltipProvider delayDuration={120}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`${score}% ${matchTier.label}`}
                      className={`${metricTone(matchTier.tone)} cursor-help`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${matchTier.dotClass}`} />
                      <span>{score}%</span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent
                    side="top"
                    align="center"
                    sideOffset={6}
                    collisionPadding={12}
                    className="z-[100] rounded-lg border border-gray-200 dark:border-white/15 bg-white dark:bg-[#141a12] px-2.5 py-1.5 text-[11px] font-semibold text-gray-900 dark:text-white shadow-lg"
                  >
                    {matchTier.label}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}
          </div>
        </div>

        {/* Job Title & Location */}
        <div className="space-y-2">
          <h3 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white leading-snug line-clamp-2 group-hover:text-lime-600 dark:group-hover:text-[#013f2e] transition-colors">
            {job.title}
          </h3>

          {/* Location & Compensation */}
          <div className="space-y-1 text-xs text-gray-600 dark:text-gray-400 font-medium">
            <div className="flex items-center gap-1.5 truncate">
              <MapPin className="w-3.5 h-3.5 text-gray-400 shrink-0" />
              <span className="truncate">{job.location || 'Remote'}</span>
            </div>

            {(salaryStr || expYears !== null) && (
              <div className="flex items-center gap-1.5 truncate text-gray-900 dark:text-gray-300 font-semibold">
                {salaryStr && <span>{salaryStr}</span>}
                {salaryStr && expYears !== null && <span className="opacity-40">·</span>}
                {expYears !== null && <span>{expYears}+ yrs experience</span>}
              </div>
            )}
          </div>
        </div>

        {/* Keep card layout uniform — live queue/pipeline progress renders in the persistent bottom-right agent drawer */}
            {/*
              Tracked jobs trade the skills-tag row for a pipeline strip.
              The card's footprint must not grow, so this is a swap rather than
              an addition: one row out, one row in. `truncate` keeps it to a
              single line even with a long stage label and a date.
            */}
            {tracker ? (
              <div className="flex items-center gap-1.5 pt-1 min-w-0">
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-bold border shrink-0 ${trackerStageMeta(tracker.status).chip}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${trackerStageMeta(tracker.status).dot}`} />
                  {trackerStageMeta(tracker.status).label}
                </span>

                {typeof tracker.atsScore === 'number' && tracker.atsScore > 0 && (
                  <span
                    className={metricTone('neutral')}
                    title="ATS score of the tailored document for this job"
                  >
                    <ShieldCheck className="w-3 h-3" />
                    ATS {tracker.atsScore}%
                  </span>
                )}

                {shortAge(tracker.applicationDate) && (
                  <span className="text-[11px] text-gray-600 dark:text-gray-400 font-medium truncate">
                    · {shortAge(tracker.applicationDate)}
                  </span>
                )}
              </div>
            ) : skills.length > 0 ? (
              /* Skills tags */
              <div className="flex flex-wrap gap-1.5 pt-1">
                {skills.map((skill, idx) => (
                  <span
                    key={idx}
                    className={`${CHIP_INLINE} ${CHIP_TONES.neutral} font-medium`}
                  >
                    {skill}
                  </span>
                ))}
              </div>
            ) : null}

            {/* Freshness timestamp */}
            <div className="text-[11px] text-gray-600 dark:text-gray-400 pt-0.5">
              Posted {timeAgo(job.postedDate)}
            </div>

            {/* Bottom Section: Readiness & Action Journey */}
            <div className="mt-auto pt-3 border-t border-black/8 dark:border-white/5 space-y-2.5">
              {/* Dynamic stage info (replaces "Ready to apply" once tracked) */}
              <div className="flex items-center justify-between text-xs">
                {isPublic && (job as any).openForApplication === false ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    <AlertCircle className="w-3 h-3" />
                    No longer accepting applications
                  </span>
                ) : tracker ? (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-gray-800 dark:text-gray-200">
                    <span className={`w-1.5 h-1.5 rounded-full ${trackerStageMeta(tracker.status).dot}`} />
                    <span>{trackerStageMeta(tracker.status).label}</span>
                  </span>
                ) : isSaved ? (
                  <span className="inline-flex items-center gap-1.5 font-bold text-lime-600 dark:text-[#013f2e]">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Saved in Staging
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] text-gray-700 dark:text-gray-300 font-medium">
                    <Target className="w-3 h-3 text-[#013f2e] dark:text-[#36D39B]" />
                    Ready to apply
                  </span>
                )}

                {/* Freshness indicator for recently posted jobs */}
                {!tracker && job.postedDate && (() => {
                  const ageMs = Date.now() - new Date(job.postedDate).getTime();
                  const ageHours = ageMs / (1000 * 60 * 60);
                  if (ageHours < 24) {
                    return (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-orange-600 dark:text-orange-400">
                        <Flame className="w-3 h-3" />
                        {ageHours < 1 ? 'Just posted' : `${Math.round(ageHours)}h ago`}
                      </span>
                    );
                  }
                  return null;
                })()}
              </div>

              {/* Primary Action Buttons */}
              {isPublic ? (
                /*
                  Anonymous visitor. Two actions only:
                    - "View details"  → the public job page (no auth needed)
                    - "Apply with AIResume" → begins the authentication handoff
                  No Save, no tracker, no match, no quota — those are user-scoped.
                */
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpen();
                    }}
                    className="px-3 py-2.5 rounded-xl border border-black/10 dark:border-white/10 bg-white/80 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-gray-800 dark:text-gray-200 text-xs font-bold transition-all flex items-center justify-center gap-1.5"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>View details</span>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onApply();
                    }}
                    disabled={(job as any).openForApplication === false}
                    className={`px-3 py-2.5 rounded-xl text-white text-xs font-bold transition-all shadow-sm flex justify-center items-center gap-1.5 ${
                      (job as any).openForApplication === false
                        ? 'bg-gray-400 cursor-not-allowed'
                        : 'bg-gray-900 hover:bg-black dark:bg-[#013f2e] dark:hover:brightness-95'
                    }`}
                  >
                    <MoriAssistantIcon className="w-3.5 h-3.5" />
                    <span>Apply with AIResume</span>
                  </button>
                </div>
              ) : isApplied ? (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled
                    className="px-3 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold shadow-sm flex justify-center items-center gap-1.5 cursor-default"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Applied</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      (onOpenTracker || onOpen)();
                    }}
                    className="px-3 py-2.5 rounded-xl border border-black/10 dark:border-white/10 bg-white/80 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-gray-800 dark:text-gray-200 text-xs font-bold transition-all flex items-center justify-center gap-1.5"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>View</span>
                  </button>
                </div>
              ) : isSaved && tracker ? (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isInFlight) return;
                      onApply();
                    }}
                    disabled={isInFlight}
                    title={isInFlight ? 'A task is already running for this job' : undefined}
                    className={`px-3 py-2.5 rounded-xl text-white dark:text-black text-xs font-bold transition-all shadow-sm flex justify-center items-center gap-1.5 ${
                      isInFlight
                        ? 'bg-gray-400 dark:bg-gray-500 cursor-not-allowed'
                        : 'bg-[#013f2e] hover:bg-[#02523c] dark:bg-lime-500 dark:hover:bg-lime-400'
                    }`}
                  >
                    {isInFlight ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{effectiveProgressPercent ? `${effectiveProgressPercent}%` : 'Working…'}</span>
                      </>
                    ) : (
                      <>
                        <Briefcase className="w-3.5 h-3.5" />
                        <span>
                          {tracker.status === 'saved' || tracker.status === 'draft'
                            ? applicationMode === 'automatic'
                              ? 'Auto Apply'
                              : 'Prepare'
                            : 'Tracker'}
                        </span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      (onOpenTracker || onOpen)();
                    }}
                    className="px-3 py-2.5 rounded-xl border border-black/10 dark:border-white/10 bg-white/80 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-gray-800 dark:text-gray-200 text-xs font-bold transition-all flex items-center justify-center gap-1.5"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>{tracker.hasCV || tracker.hasCoverLetter ? 'Documents' : 'Open'}</span>
                  </button>
                </div>
              ) : isSaved && !savedViaApply ? (
                /*
                  Saved via the Save button — show a filled "Saved" pill + Apply.
                  The user explicitly saved this job, so keep the bookmark visible.
                */
                <div className="grid grid-cols-2 gap-2">
                  <span className="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5 cursor-default">
                    <Bookmark className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                    <span>Saved</span>
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isInFlight) return;
                      onApply();
                    }}
                    disabled={isInFlight}
                    className={`px-3 py-2.5 rounded-xl text-white dark:text-black text-xs font-bold transition-all shadow-sm flex justify-center items-center gap-1.5 ${
                      isInFlight
                        ? 'bg-gray-400 dark:bg-gray-500 cursor-not-allowed'
                        : 'bg-[#013f2e] hover:bg-[#02523c] dark:bg-lime-500 dark:hover:bg-lime-400'
                    }`}
                  >
                    {isInFlight ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{effectiveProgressPercent ? `${effectiveProgressPercent}%` : 'Working…'}</span>
                      </>
                    ) : (
                      <>
                        <Briefcase className="w-3.5 h-3.5" />
                        <span>{applicationMode === 'automatic' ? 'Auto Apply' : 'Apply'}</span>
                      </>
                    )}
                  </button>
                </div>
              ) : isSaved ? (
                /*
                  Saved via Apply (or unknown origin) — full-width Apply only,
                  no save button cluttering the card.
                */
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isInFlight) return;
                    onApply();
                  }}
                  disabled={isInFlight}
                  className={`col-span-2 w-full px-4 py-2.5 rounded-xl text-white dark:text-black text-xs font-bold transition-all shadow-sm flex justify-center items-center gap-1.5 ${
                    isInFlight
                      ? 'bg-gray-400 dark:bg-gray-500 cursor-not-allowed'
                      : 'bg-[#013f2e] hover:bg-[#02523c] dark:bg-lime-500 dark:hover:bg-lime-400'
                  }`}
                >
                  {isInFlight ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{effectiveProgressPercent ? `${effectiveProgressPercent}%` : 'Working…'}</span>
                    </>
                  ) : (
                    <>
                      <Briefcase className="w-3.5 h-3.5" />
                      <span>{applicationMode === 'automatic' ? 'Auto Apply' : 'Prepare Application'}</span>
                    </>
                  )}
                </button>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSave();
                    }}
                    disabled={saving}
                    className="px-3.5 py-2 rounded-xl border border-black/10 dark:border-white/10 hover:border-lime-500 dark:hover:border-lime-500 text-gray-800 dark:text-gray-200 text-xs font-bold transition-all flex items-center justify-center gap-1.5 bg-white/80 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 shadow-2xs"
                  >
                    {saving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-lime-500" />
                    ) : (
                      <>
                        <Bookmark className="w-3.5 h-3.5 text-gray-600 dark:text-gray-400" />
                        <span>Save</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isInFlight) return;
                      onApply();
                    }}
                    disabled={isInFlight}
                    className={`px-3.5 py-2 rounded-xl text-white text-xs font-bold transition-all shadow-sm flex justify-center items-center gap-1 ${
                      isInFlight
                        ? 'bg-gray-400 cursor-not-allowed'
                        : 'bg-gray-900 hover:bg-black dark:bg-[#013f2e] dark:hover:brightness-95'
                    }`}
                  >
                    {isInFlight ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{effectiveProgressPercent ? `${effectiveProgressPercent}%` : 'Working…'}</span>
                      </>
                    ) : (
                      <span>{applicationMode === 'automatic' ? 'Auto Apply' : 'Apply'}</span>
                    )}
                  </button>
                </div>
              )}

              {/* In-flight explanation — a disabled button with no reason reads as a bug */}
              {isInFlight && effectiveProgressLabel && (
                <p className="text-[10px] text-gray-500 dark:text-gray-400 text-center leading-snug line-clamp-1">
                  {effectiveProgressLabel}
                </p>
              )}
            </div>
      </div>
    </motion.div>
  );
}
