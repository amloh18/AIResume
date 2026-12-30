'use client';

import React, { useState } from 'react';
import { CheckCircle2, Loader2, ShieldCheck, Monitor } from 'lucide-react';
import toast from '@/lib/hot-toast';
import LiveWatchDrawer from './LiveWatchDrawer';

interface ReviewSnapshotQuestion {
  label: string;
  draftedAnswer?: string;
}

interface ReviewApprovalGatePanelProps {
  applicationId: string;
  jobTitle?: string;
  company?: string;
  internalStatus?: string;
  reviewSnapshot?: {
    atsBeforeScore?: number;
    atsAfterScore?: number;
    pinnedKeywords?: string[];
    skippedKeywords?: string[];
    draftedAnswers?: ReviewSnapshotQuestion[];
  };
  onApproved?: () => void;
}

export default function ReviewApprovalGatePanel({
  applicationId,
  jobTitle,
  company,
  internalStatus,
  reviewSnapshot,
  onApproved,
}: ReviewApprovalGatePanelProps) {
  const [answers, setAnswers] = useState<ReviewSnapshotQuestion[]>(
    () => reviewSnapshot?.draftedAnswers || []
  );
  const [submitting, setSubmitting] = useState(false);
  const [watchOpen, setWatchOpen] = useState(false);

  const isReviewOrPaused =
    internalStatus === 'review_required' ||
    internalStatus === 'action_required' ||
    internalStatus === 'paused_for_human' ||
    Boolean(reviewSnapshot);

  if (!isReviewOrPaused || !applicationId) return null;

  const handleApprove = async () => {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(applicationId)}/approve-review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ editedAnswers: answers }),
      });
      if (res.ok) {
        toast.success('Approved — queued for automated submission');
        onApproved?.();
      } else {
        const d = await res.json().catch(() => null);
        toast.error(d?.error || 'Could not approve application');
      }
    } catch {
      toast.error('Failed approving application');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-xl border border-[#DDD8CE] dark:border-white/15 bg-[#F7F5F0] dark:bg-[#191c1b] p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#013F2E] dark:text-[#84CC16]" />
          <span className="text-xs font-bold text-gray-900 dark:text-white">
            Review & Approve Materials
          </span>
        </div>
        {typeof reviewSnapshot?.atsAfterScore === 'number' && (
          <span className="text-[11px] font-bold text-[#013F2E] dark:text-[#84CC16]">
            ATS {reviewSnapshot.atsBeforeScore ?? '—'}% → {reviewSnapshot.atsAfterScore}%
          </span>
        )}
      </div>

      {reviewSnapshot?.pinnedKeywords && reviewSnapshot.pinnedKeywords.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {reviewSnapshot.pinnedKeywords.slice(0, 8).map((kw) => (
            <span
              key={kw}
              className="px-2 py-0.5 rounded bg-white dark:bg-white/10 border border-gray-200 dark:border-white/10 text-[10px] font-medium text-gray-700 dark:text-gray-200"
            >
              {kw}
            </span>
          ))}
        </div>
      )}

      {answers.length > 0 && (
        <div className="space-y-2">
          {answers.slice(0, 5).map((q, idx) => (
            <div key={idx} className="space-y-1">
              <div className="text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                {q.label}
              </div>
              <textarea
                rows={2}
                value={q.draftedAnswer || ''}
                onChange={(e) => {
                  const next = [...answers];
                  next[idx] = { ...q, draftedAnswer: e.target.value };
                  setAnswers(next);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-xs text-gray-900 dark:text-white"
              />
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onClick={handleApprove}
          disabled={submitting}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#013F2E] hover:bg-[#02523C] text-white text-xs font-semibold disabled:opacity-50"
        >
          {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
          Approve & Submit
        </button>
        <button
          type="button"
          onClick={() => setWatchOpen(true)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-white/10 border border-gray-200 dark:border-white/15 text-xs font-semibold text-gray-800 dark:text-white"
        >
          <Monitor className="w-3.5 h-3.5" />
          Watch Live
        </button>
      </div>

      <LiveWatchDrawer
        applicationId={applicationId}
        jobTitle={jobTitle}
        company={company}
        isOpen={watchOpen}
        onClose={() => setWatchOpen(false)}
      />
    </div>
  );
}
