'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Mail,
  Send,
  RefreshCw,
  Loader2,
  AlertCircle,
  CheckCircle,
  Plus,
  ExternalLink,
  MessageSquare,
  RotateCcw,
} from 'lucide-react';
import MoriAssistantIcon from '@/components/mori/MoriAssistantIcon';
import { EmailDetail, type Communication } from './CommsPanel';
import { readSessionCache, writeSessionCache } from '@/lib/utils/session-cache';
import {
  commsAccountCacheKey,
  commsListCacheKey,
} from '@/lib/utils/comms-cache-keys';

interface JobSidebarCommsTabProps {
  job: {
    _id?: string;
    id?: string;
    jobTitle?: string;
    title?: string;
    company?: string;
    status?: string;
    contactDetails?: {
      name?: string;
      email?: string;
      role?: string;
    };
  };
  userId?: string;
  candidateName: string;
  onOpenCommsTab: () => void;
  onStageReverted?: () => void;
}

export default function JobSidebarCommsTab({
  job,
  userId,
  candidateName,
  onOpenCommsTab,
  onStageReverted,
}: JobSidebarCommsTabProps) {
  const jobId = String(job._id || job.id || '');
  const jobTitle = job.jobTitle || job.title || 'the role';
  const companyName = typeof job.company === 'string' ? job.company : (job.company as any)?.name || 'Company';

  const [communications, setCommunications] = useState<Communication[]>([]);
  const [selectedCommId, setSelectedCommId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [revertingStage, setRevertingStage] = useState(false);

  const [assignedEmail, setAssignedEmail] = useState<string>('');
  const [generatingEmail, setGeneratingEmail] = useState(false);

  const [composing, setComposing] = useState(false);
  const [composeTo, setComposeTo] = useState<string>(job.contactDetails?.email || '');
  const [composeSubject, setComposeSubject] = useState<string>(
    job.status === 'applied' || job.status === 'interview'
      ? `Following up: ${jobTitle} at ${companyName}`
      : `Application for ${jobTitle} at ${companyName}`
  );
  const [composeBody, setComposeBody] = useState<string>('');
  const [sending, setSending] = useState(false);
  const [draftingAi, setDraftingAi] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const fetchAccount = useCallback(async () => {
    if (userId) {
      const cached = readSessionCache<{ assignedEmail?: string | null }>(commsAccountCacheKey(userId));
      if (cached?.assignedEmail) {
        setAssignedEmail(cached.assignedEmail);
      }
    }
    try {
      const res = await fetch('/api/communications/account');
      if (res.ok) {
        const data = await res.json();
        const email = data?.assignedEmail || '';
        setAssignedEmail(email);
        if (userId && email) {
          writeSessionCache(commsAccountCacheKey(userId), {
            assignedEmail: email,
            suggestedEmail: data.suggestedEmail || null,
            status: data.status || 'active',
          });
        }
      }
    } catch {
      // Non-critical
    }
  }, [userId]);

  const fetchJobComms = useCallback(async () => {
    if (!jobId) {
      setCommunications([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`/api/communications?jobId=${encodeURIComponent(jobId)}&limit=100`);
      if (res.ok) {
        const data = await res.json();
        const list: Communication[] = data?.communications || data?.data || [];
        setCommunications(list);
        if (list.length > 0) {
          setSelectedCommId((prev) =>
            prev && list.some((c) => c._id === prev) ? prev : list[0]._id
          );
        }
      }
    } catch (err) {
      console.error('Failed to load job communications:', err);
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    void fetchAccount();
    void fetchJobComms();
  }, [fetchAccount, fetchJobComms]);

  useEffect(() => {
    setComposeTo(job.contactDetails?.email || '');
    setComposeSubject(
      job.status === 'applied' || job.status === 'interview'
        ? `Following up: ${jobTitle} at ${companyName}`
        : `Application for ${jobTitle} at ${companyName}`
    );
    setComposeBody('');
    setNotice(null);
  }, [jobId, job.contactDetails?.email, job.status, jobTitle, companyName]);

  const handleGenerateEmail = async () => {
    setGeneratingEmail(true);
    setNotice(null);
    try {
      const res = await fetch('/api/communications/account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.assignedEmail) {
        setAssignedEmail(data.assignedEmail);
        if (userId) {
          writeSessionCache(commsAccountCacheKey(userId), {
            assignedEmail: data.assignedEmail,
            suggestedEmail: null,
            status: data.status || 'active',
          });
        }
        setNotice({ type: 'success', message: 'Application inbox activated and ready.' });
      } else {
        setNotice({ type: 'error', message: data?.error || 'Could not create application email.' });
      }
    } catch {
      setNotice({ type: 'error', message: 'Failed to create application email.' });
    } finally {
      setGeneratingEmail(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setNotice(null);
    try {
      const res = await fetch('/api/communications/sync', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      await fetchJobComms();
      if (res.ok) {
        const processed = data?.data?.processed ?? 0;
        setNotice({
          type: 'success',
          message: processed > 0 ? `Synced ${processed} new email(s)` : 'Inbox is up to date',
        });
      } else {
        setNotice({ type: 'error', message: data?.error || 'Could not sync inbox.' });
      }
    } catch {
      setNotice({ type: 'error', message: 'Failed to sync inbox.' });
    } finally {
      setSyncing(false);
    }
  };

  const handleUndoAutoStage = async () => {
    if (!jobId) return;
    setRevertingStage(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/undo-stage`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setNotice({
          type: 'success',
          message: `Stage reverted${data.restoredStatus ? ` to ${data.restoredStatus}` : ''}.`,
        });
        onStageReverted?.();
      } else {
        setNotice({
          type: 'error',
          message: data?.error || 'No recent automated stage transition to undo.',
        });
      }
    } catch {
      setNotice({ type: 'error', message: 'Failed to revert automated stage.' });
    } finally {
      setRevertingStage(false);
    }
  };

  const handleDraftWithAI = async () => {
    setDraftingAi(true);
    setNotice(null);
    try {
      const isApplied = job.status === 'applied' || job.status === 'screening' || job.status === 'interview';
      const res = await fetch('/api/tracker/emails/ai-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actionType: isApplied ? 'followup_no_response' : 'initial_outreach',
          variables: {
            CANDIDATE_NAME: candidateName || 'Candidate',
            RECRUITER_NAME: job.contactDetails?.name || 'Hiring Team',
            JOB_TITLE: jobTitle,
            COMPANY_NAME: companyName,
            TONE_PREFERENCE: 'formal',
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        if (data.subject) setComposeSubject(data.subject);
        if (data.body) setComposeBody(data.body);
      } else {
        setNotice({ type: 'error', message: data?.error || 'Failed to generate AI draft.' });
      }
    } catch {
      setNotice({ type: 'error', message: 'Failed to generate AI draft.' });
    } finally {
      setDraftingAi(false);
    }
  };

  const handleSendNewEmail = async () => {
    const to = composeTo
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (to.length === 0) {
      setNotice({ type: 'error', message: 'Enter at least one recipient email address.' });
      return;
    }
    if (!composeSubject.trim()) {
      setNotice({ type: 'error', message: 'Subject cannot be empty.' });
      return;
    }
    if (!composeBody.trim()) {
      setNotice({ type: 'error', message: 'Message body cannot be empty.' });
      return;
    }

    setSending(true);
    setNotice(null);
    try {
      const res = await fetch('/api/communications/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to,
          subject: composeSubject.trim(),
          body: composeBody,
          jobId,
          applicationId: jobId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setNotice({ type: 'error', message: data?.error || 'Failed to send email.' });
        return;
      }

      setComposeBody('');
      setComposing(false);
      setNotice({ type: 'success', message: 'Email sent and linked to this job!' });

      // Clear Comms list session cache so switching to ?tab=comms shows the new message immediately
      if (userId && typeof window !== 'undefined') {
        try {
          window.sessionStorage.removeItem(commsListCacheKey(userId, {}));
        } catch {
          // Ignore storage errors
        }
      }

      await fetchJobComms();
      if (data?.data?._id) {
        setSelectedCommId(String(data.data._id));
      }
    } catch {
      setNotice({ type: 'error', message: 'Failed to send email. Check your connection.' });
    } finally {
      setSending(false);
    }
  };

  const handleToggleStar = async (comm: Communication) => {
    const nextStar = !comm.isStarred;
    setCommunications((prev) =>
      prev.map((c) => (c._id === comm._id ? { ...c, isStarred: nextStar } : c))
    );
    try {
      const res = await fetch(`/api/communications/${comm._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isStarred: nextStar }),
      });
      if (!res.ok) throw new Error('Failed');
    } catch {
      setCommunications((prev) =>
        prev.map((c) => (c._id === comm._id ? { ...c, isStarred: !nextStar } : c))
      );
    }
  };

  const handleSetReadState = async (comm: Communication, isRead: boolean) => {
    if (comm.isRead === isRead) return;
    setCommunications((prev) =>
      prev.map((c) => (c._id === comm._id ? { ...c, isRead } : c))
    );
    try {
      await fetch(`/api/communications/${comm._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isRead }),
      });
    } catch {
      // Ignore rollback noise in sidebar
    }
  };

  const selectedComm = useMemo(
    () => communications.find((c) => c._id === selectedCommId) || communications[0] || null,
    [communications, selectedCommId]
  );

  const normalizedJobForDetail = useMemo(
    () => [
      {
        _id: jobId,
        jobTitle,
        title: jobTitle,
        company: companyName,
        contactDetails: job.contactDetails,
      },
    ],
    [jobId, jobTitle, companyName, job.contactDetails]
  );

  const showComposer = composing || (!loading && communications.length === 0);

  return (
    <div className="space-y-4">
      {/* Top Bar: Application Email Status & Sync / Compose / Open Comms */}
      <div className="rounded-2xl border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.02] p-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/50 flex items-center justify-center text-[#013f2e] dark:text-[#36D39B] shrink-0">
            <Mail className="w-3.5 h-3.5" />
          </div>
          {assignedEmail ? (
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-xs font-medium text-gray-900 dark:text-white truncate">
                Application Inbox Connected
              </span>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleGenerateEmail}
              disabled={generatingEmail}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#013f2e] text-white dark:bg-[#36D39B] dark:text-gray-950 hover:opacity-90 disabled:opacity-60"
            >
              {generatingEmail ? <Loader2 className="w-3 h-3 animate-spin" /> : <MoriAssistantIcon className="w-3 h-3" />}
              <span>{generatingEmail ? 'Activating…' : 'Activate Application Inbox'}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {communications.length > 0 && (
            <button
              type="button"
              onClick={() => setComposing((prev) => !prev)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/10"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{composing ? 'Back to Thread' : 'New Email'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleSync}
            disabled={syncing}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/10 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing…' : 'Sync'}</span>
          </button>
          <button
            type="button"
            onClick={handleUndoAutoStage}
            disabled={revertingStage}
            title="Revert the most recent automated email stage transition"
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/10 disabled:opacity-50"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${revertingStage ? 'animate-spin' : ''}`} />
            <span>{revertingStage ? 'Reverting…' : 'Undo Stage'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenCommsTab}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#013f2e] dark:text-[#36D39B] hover:underline"
          >
            <span>Open Comms</span>
            <ExternalLink className="w-3 h-3" />
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`px-3 py-2 rounded-xl text-xs flex items-center gap-2 border ${
            notice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300'
          }`}
        >
          {notice.type === 'success' ? (
            <CheckCircle className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{notice.message}</span>
        </div>
      )}

      {loading ? (
        <div className="p-8 text-center text-xs text-gray-500 dark:text-gray-400 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Loading job email threads…</span>
        </div>
      ) : showComposer ? (
        <div className="rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-[#121811] p-4 space-y-3 shadow-2xs">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h4 className="text-sm font-bold text-gray-900 dark:text-white">
                {communications.length === 0 ? `Email ${companyName}` : 'Compose New Email'}
              </h4>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                Sent directly from your application inbox and saved to Comms.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDraftWithAI}
              disabled={draftingAi}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 dark:bg-[#36D39B] text-white dark:text-gray-950 text-xs font-bold hover:opacity-95 disabled:opacity-50"
            >
              {draftingAi ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MoriAssistantIcon className="w-3.5 h-3.5" />}
              <span>{draftingAi ? 'Drafting…' : 'Draft with AI'}</span>
            </button>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <span className="w-16 text-xs font-semibold text-gray-500 dark:text-gray-400">To:</span>
              <input
                type="email"
                value={composeTo}
                onChange={(e) => setComposeTo(e.target.value)}
                placeholder="recruiter@company.com"
                className="flex-1 text-xs px-3 py-1.5 rounded-lg bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white focus:outline-none focus:border-[#013f2e] dark:focus:border-[#36D39B]"
              />
            </div>

            <div className="flex items-center gap-2">
              <span className="w-16 text-xs font-semibold text-gray-500 dark:text-gray-400">Subject:</span>
              <input
                type="text"
                value={composeSubject}
                onChange={(e) => setComposeSubject(e.target.value)}
                className="flex-1 text-xs px-3 py-1.5 rounded-lg bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white focus:outline-none focus:border-[#013f2e] dark:focus:border-[#36D39B]"
              />
            </div>

            <textarea
              value={composeBody}
              onChange={(e) => setComposeBody(e.target.value)}
              rows={8}
              placeholder={`Write an email about ${jobTitle} at ${companyName}, or click "Draft with AI" above…`}
              className="w-full text-xs sm:text-[13px] leading-relaxed p-3 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white focus:outline-none focus:border-[#013f2e] dark:focus:border-[#36D39B] resize-y"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            {composing && communications.length > 0 && (
              <button
                type="button"
                onClick={() => setComposing(false)}
                className="px-3 py-1.5 text-xs font-medium text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-white/10 rounded-lg hover:bg-gray-200 dark:hover:bg-white/20"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              onClick={handleSendNewEmail}
              disabled={sending}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#013f2e] dark:bg-[#36D39B] text-white dark:text-gray-950 text-xs font-bold hover:opacity-90 disabled:opacity-50"
            >
              {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>{sending ? 'Sending…' : 'Send Email'}</span>
            </button>
          </div>
        </div>
      ) : selectedComm ? (
        <div className="space-y-3">
          {communications.length > 1 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-500 dark:text-gray-400 mr-1">
                <MessageSquare className="w-3 h-3" />
                Threads:
              </span>
              {communications.map((c) => {
                const active = c._id === selectedComm._id;
                return (
                  <button
                    key={c._id}
                    type="button"
                    onClick={() => {
                      setSelectedCommId(c._id);
                      if (!c.isRead) void handleSetReadState(c, true);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border truncate max-w-[220px] transition ${
                      active
                        ? 'bg-[#013f2e] text-white border-[#013f2e] dark:bg-[#36D39B] dark:text-gray-950 dark:border-[#36D39B]'
                        : 'bg-white dark:bg-white/5 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-white/10 hover:bg-gray-50 dark:hover:bg-white/10'
                    }`}
                  >
                    {c.subject || '(no subject)'}
                  </button>
                );
              })}
            </div>
          )}

          <div className="rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-[#121811] overflow-hidden">
            <EmailDetail
              communication={selectedComm}
              allCommunications={communications}
              jobs={normalizedJobForDetail}
              assignedEmail={assignedEmail}
              candidateName={candidateName}
              onToggleStar={() => void handleToggleStar(selectedComm)}
              onSetReadState={(isRead) => void handleSetReadState(selectedComm, isRead)}
              onThreadUpdated={async () => {
                if (userId && typeof window !== 'undefined') {
                  try {
                    window.sessionStorage.removeItem(commsListCacheKey(userId, {}));
                  } catch {
                    // Ignore storage errors
                  }
                }
                await fetchJobComms();
              }}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
