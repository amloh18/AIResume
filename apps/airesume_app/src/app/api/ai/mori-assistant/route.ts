import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import mongoose from 'mongoose';
import { ObjectId } from 'mongodb';
import crypto from 'crypto';
import { authOptions } from '@/lib/auth';
import { getConnection } from '@/lib/database';
import { getDb } from '@/lib/db';
import MoriChat from '@/models/MoriChat';
import User from '@/models/User';
import CV from '@/models/CV';
import CoverLetter from '@/models/CoverLetter';
import JobApplication from '@/models/JobApplication';
import ApplicationJourney from '@/models/ApplicationJourney';
import ApplicationQueue from '@/models/ApplicationQueue';
import ApplicationEvent from '@/models/ApplicationEvent';
import { EmailMessage } from '@/models/TrackerEmail';
import Notification from '@/models/Notification';
import { JobSearchProfileService } from '@/lib/services/jobSearchProfileService';
import { performAutomationAction } from '@/lib/services/applicationAutomationActionService';
import { formatUserFacingReviewReason } from '@/lib/applications/live-progress';
import { detectAtsFromUrl, resolveApplyUrl } from '@/lib/jobs/autoApplySupport';
import { sanitizeJobApplicationSource } from '@/lib/jobs/jobApplicationSource';
import { isFreeTierPlan } from '@/lib/utils/subscription-helpers';
import { mixedIdFilter } from '@/lib/utils/mixed-id';
import { callAIWithFallback } from '@/lib/utils/ai-api-helper';
import { parseJsonObjectLoose } from '@/lib/utils/json-extract';

const COPILOT_THREAD_TITLE = 'Mori Copilot';
const COPILOT_ARCHIVED_TITLE = 'Mori Copilot (Archived)';
const FREE_MESSAGE_LIMIT = 5;

export interface MoriAssistantQuota {
  used: number;
  limit: number; // -1 = unlimited
  remaining: number; // -1 = unlimited
  limitExhausted: boolean;
  isUnlimited: boolean;
  planKey: string;
}

export interface ExecutedActionSummary {
  type: string;
  label: string;
  status: 'completed' | 'queued' | 'failed';
  detail?: string;
}

export interface ClientDirective {
  type: 'navigate' | 'open_journey' | 'auto_apply' | 'refresh_data';
  path?: string;
  applicationId?: string;
  payload?: Record<string, any>;
}

async function getUnifiedMoriQuota(userId: string): Promise<{
  quota: MoriAssistantQuota;
  userDoc: any;
}> {
  const userDoc = (await User.findById(userId)
    .select('name email role currentPlanKey credits.lastResetDate')
    .lean()) as any;

  const planKey = userDoc?.currentPlanKey || 'free';
  const isAdmin = userDoc?.role === 'admin' || userDoc?.role === 'superadmin';
  const isUnlimited = isAdmin || !isFreeTierPlan(planKey);

  if (isUnlimited) {
    return {
      userDoc,
      quota: {
        used: 0,
        limit: -1,
        remaining: -1,
        limitExhausted: false,
        isUnlimited: true,
        planKey,
      },
    };
  }

  const lastResetDate =
    userDoc?.credits?.lastResetDate ||
    new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const userChats = await MoriChat.find({
    userId: mixedIdFilter(userId),
    updatedAt: { $gte: lastResetDate },
  })
    .select('messages.id messages.role')
    .lean();

  let inwardCount = 0;
  let outwardCount = 0;

  for (const chat of userChats as any[]) {
    if (!Array.isArray(chat.messages)) continue;
    for (const msg of chat.messages) {
      if (msg.id === 'welcome') continue;
      if (msg.role === 'user') inwardCount++;
      else if (msg.role === 'assistant') outwardCount++;
    }
  }

  const used = Math.max(inwardCount, outwardCount);
  const limitExhausted =
    inwardCount >= FREE_MESSAGE_LIMIT || outwardCount >= FREE_MESSAGE_LIMIT;

  return {
    userDoc,
    quota: {
      used,
      limit: FREE_MESSAGE_LIMIT,
      remaining: Math.max(0, FREE_MESSAGE_LIMIT - used),
      limitExhausted,
      isUnlimited: false,
      planKey,
    },
  };
}

function summarizeProfileAttention(profileCv: any): string[] {
  if (!profileCv) return ['No Profile CV created yet'];
  const data = profileCv.cvData || profileCv.resumeData || {};
  const info = data.personalInfo || data.personal || {};
  const issues: string[] = [];
  if (!info.fullName && !info.name && !info.firstName) issues.push('Missing candidate name');
  if (!info.email) issues.push('Missing contact email');
  if (!Array.isArray(data.experience) || data.experience.length === 0) {
    issues.push('No work experience entries');
  }
  if (!Array.isArray(data.skills) || data.skills.length === 0) {
    issues.push('No skills listed');
  }
  return issues;
}

async function buildUserWorkspaceContext(userId: string, userDoc: any) {
  const userObjFilter = mixedIdFilter(userId);
  const userOid = ObjectId.isValid(userId) ? new ObjectId(userId) : null;

  const [
    cvs,
    coverLetters,
    searchProfile,
    applications,
    journeys,
    queueItems,
    recentEmails,
    unreadNotifs,
    db,
  ] = await Promise.all([
    CV.find({ userId: userObjFilter })
      .select('title cvType status cv_score_master cv_score_ats metadata.isMaster metadata.atsScore cvData resumeData updatedAt')
      .sort({ updatedAt: -1 })
      .limit(20)
      .lean(),
    CoverLetter.find({ userId: userObjFilter })
      .select('title status metadata.targetCompany metadata.targetPosition metadata.atsScore updatedAt')
      .sort({ updatedAt: -1 })
      .limit(15)
      .lean(),
    JobSearchProfileService.getProfile(userId).catch(() => null),
    JobApplication.find({ userId: userObjFilter })
      .select('jobId jobTitle company location status priority jobUrl applicationDate source updatedAt')
      .sort({ updatedAt: -1 })
      .limit(25)
      .lean(),
    ApplicationJourney.find({ userId: String(userId) })
      .select('journeyId jobId cvId coverLetterId status atsScore currentStep totalSteps lastWorkedOn')
      .sort({ lastWorkedOn: -1 })
      .limit(20)
      .lean(),
    ApplicationQueue.find({ userId: userObjFilter })
      .select('applicationId status mode lastError updatedAt')
      .sort({ updatedAt: -1 })
      .limit(20)
      .lean(),
    userOid
      ? EmailMessage.find({ userId: userOid })
          .select('subject fromEmail fromName receivedAt classification snippet jobId')
          .sort({ receivedAt: -1 })
          .limit(12)
          .lean()
      : Promise.resolve([]),
    Notification.find({ userId: String(userId), read: false })
      .select('type title message createdAt')
      .sort({ createdAt: -1 })
      .limit(10)
      .lean(),
    getDb(),
  ]);

  const masterCv =
    (cvs as any[]).find((c) => c.cvType === 'master' || c.metadata?.isMaster) ||
    (cvs as any[])[0] ||
    null;

  const masterData = masterCv?.cvData || masterCv?.resumeData || {};
  const masterPersonal = masterData.personalInfo || masterData.personal || {};
  const masterExperience = Array.isArray(masterData.experience)
    ? masterData.experience.slice(0, 5).map((e: any) => ({
        title: e.position || e.title || e.role,
        company: e.company || e.organization,
        duration: e.duration || `${e.startDate || ''} - ${e.endDate || 'Present'}`,
      }))
    : [];
  const masterSkills = Array.isArray(masterData.skills)
    ? masterData.skills
        .slice(0, 20)
        .map((s: any) => (typeof s === 'string' ? s : s?.name || s?.skill))
        .filter(Boolean)
    : [];

  // Fetch recent review reasons for paused applications
  const appIds = (applications as any[])
    .map((a) => a._id)
    .filter((id) => mongoose.isValidObjectId(id));
  const reviewEvents = appIds.length
    ? await ApplicationEvent.find({
        applicationId: { $in: appIds },
        type: 'APPLICATION_REQUIRES_REVIEW',
      })
        .sort({ createdAt: -1 })
        .select('applicationId metadata.reason')
        .lean()
    : [];
  const reviewByAppId = new Map<string, string>();
  for (const ev of reviewEvents as any[]) {
    const key = String(ev.applicationId);
    if (!reviewByAppId.has(key) && ev.metadata?.reason) {
      const cleanReason = formatUserFacingReviewReason(String(ev.metadata.reason));
      if (cleanReason) {
        reviewByAppId.set(key, cleanReason);
      }
    }
  }

  const queueByAppId = new Map<string, any>();
  for (const q of queueItems as any[]) {
    const key = String(q.applicationId);
    if (!queueByAppId.has(key)) queueByAppId.set(key, q);
  }

  // Top relevant catalog jobs matching user target roles
  const targetRoles = Array.isArray(searchProfile?.targetRoles) ? searchProfile.targetRoles : [];
  const catalogQuery: Record<string, any> = {};
  if (targetRoles.length > 0) {
    const safeTerms = targetRoles
      .slice(0, 4)
      .map((r: string) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    catalogQuery.title = { $regex: safeTerms.join('|'), $options: 'i' };
  }
  const rawCatalogJobs = await db
    .collection('jobs')
    .find(catalogQuery)
    .sort({ postedAt: -1, updatedAt: -1, _id: -1 })
    .limit(12)
    .toArray()
    .catch(() => []);

  return {
    user: {
      name: userDoc?.name || masterPersonal.fullName || masterPersonal.name || 'User',
      email: userDoc?.email || masterPersonal.email || '',
      planKey: userDoc?.currentPlanKey || 'free',
    },
    profileCv: masterCv
      ? {
          id: String(masterCv._id),
          title: masterCv.title,
          name: masterPersonal.fullName || masterPersonal.name || '',
          email: masterPersonal.email || '',
          phone: masterPersonal.phone || '',
          location: masterPersonal.location || '',
          score: masterCv.cv_score_master ?? masterCv.metadata?.atsScore ?? null,
          skills: masterSkills,
          experience: masterExperience,
          missingDetails: summarizeProfileAttention(masterCv),
        }
      : { id: null, missingDetails: ['No Profile CV exists yet'] },
    documents: {
      cvs: (cvs as any[]).slice(0, 12).map((c) => ({
        id: String(c._id),
        title: c.title,
        type: c.cvType || (c.metadata?.isMaster ? 'master' : 'standalone'),
        score: c.cv_score_ats ?? c.cv_score_master ?? c.metadata?.atsScore ?? null,
      })),
      coverLetters: (coverLetters as any[]).slice(0, 10).map((cl) => ({
        id: String(cl._id),
        title: cl.title,
        targetCompany: cl.metadata?.targetCompany,
        targetPosition: cl.metadata?.targetPosition,
      })),
    },
    searchPreferences: searchProfile
      ? {
          targetRoles: searchProfile.targetRoles || [],
          locations: searchProfile.locations || [],
          workplaceTypes: searchProfile.workplaceTypes || [],
          remoteOnly: Boolean(searchProfile.remoteOnly),
          minSalary: searchProfile.minSalary || 0,
          salaryCurrency: searchProfile.salaryCurrency || 'GBP',
          experienceYears: searchProfile.experienceYears ?? 0,
        }
      : null,
    applications: (applications as any[]).slice(0, 20).map((app) => {
      const id = String(app._id);
      const q = queueByAppId.get(id);
      return {
        applicationId: id,
        jobId: app.jobId ? String(app.jobId) : undefined,
        title: app.jobTitle,
        company: app.company,
        location: app.location,
        status: app.status,
        queueStatus: q?.status || null,
        reviewReason: reviewByAppId.get(id) || null,
        updatedAt: app.updatedAt,
      };
    }),
    journeysCount: journeys.length,
    recentEmails: (recentEmails as any[]).slice(0, 8).map((e) => ({
      subject: e.subject,
      from: e.fromName || e.fromEmail,
      classification: e.classification || 'general',
      snippet: (e.snippet || '').slice(0, 120),
      receivedAt: e.receivedAt,
    })),
    unreadNotifications: (unreadNotifs as any[]).slice(0, 6).map((n) => ({
      type: n.type,
      title: n.title,
      message: (n.message || '').slice(0, 120),
    })),
    recommendedCatalogJobs: (rawCatalogJobs as any[]).slice(0, 10).map((j) => ({
      jobId: String(j._id),
      title: j.title,
      company: j.company,
      location: j.location || j.country || 'Remote',
      workplaceType: j.workplaceType || (j.isRemote ? 'remote' : 'onsite'),
      atsType: detectAtsFromUrl(resolveApplyUrl(j) || '') || j.atsType || 'unknown',
    })),
  };
}

const ROUTE_BY_TARGET: Record<string, string> = {
  dashboard: '/dashboard',
  jobs: '/dashboard/jobs',
  applications: '/dashboard/jobs?tab=applications',
  comms: '/dashboard/jobs?tab=comms',
  docs: '/dashboard/jobs?tab=documents',
  settings: '/dashboard/jobs?tab=settings',
  linkedin: '/linkedin-enhancer',
  interview: '/dashboard/interview',
};

const VALID_APP_STAGES = new Set([
  'saved',
  'created',
  'applied',
  'screening',
  'interview',
  'offer',
  'rejected',
  'accepted',
  'withdrawn',
]);

async function executeActions(
  userId: string,
  actions: any[]
): Promise<{
  executedActions: ExecutedActionSummary[];
  clientDirectives: ClientDirective[];
}> {
  const executedActions: ExecutedActionSummary[] = [];
  const clientDirectives: ClientDirective[] = [];
  const db = await getDb();

  for (const action of actions.slice(0, 5)) {
    if (!action || typeof action !== 'object') continue;
    const type = String(action.type || '');

    try {
      if (type === 'navigate') {
        const target = String(action.target || 'dashboard');
        if (target === 'journey' && action.applicationId) {
          const path = `/dashboard/jobs?tab=applications&jobId=${encodeURIComponent(String(action.applicationId))}`;
          clientDirectives.push({
            type: 'open_journey',
            path,
            applicationId: String(action.applicationId),
          });
          executedActions.push({
            type,
            label: 'Opened Application Journey',
            status: 'completed',
          });
        } else if (target === 'cv_editor' && action.cvId) {
          const path = `/dashboard/documents?edit=${encodeURIComponent(String(action.cvId))}`;
          clientDirectives.push({ type: 'navigate', path });
          executedActions.push({
            type,
            label: 'Opened CV Editor',
            status: 'completed',
          });
        } else {
          const path = ROUTE_BY_TARGET[target] || '/dashboard';
          clientDirectives.push({ type: 'navigate', path });
          executedActions.push({
            type,
            label: `Navigated to ${target.charAt(0).toUpperCase() + target.slice(1)}`,
            status: 'completed',
          });
        }
      } else if (type === 'update_search_preferences') {
        const patch: Record<string, any> = {};
        if (Array.isArray(action.targetRoles)) {
          patch.targetRoles = action.targetRoles
            .map((r: any) => String(r).trim())
            .filter(Boolean)
            .slice(0, 20);
        }
        if (Array.isArray(action.locations)) {
          patch.locations = action.locations
            .map((l: any) => String(l).trim())
            .filter(Boolean)
            .slice(0, 20);
        }
        if (typeof action.remoteOnly === 'boolean') {
          patch.remoteOnly = action.remoteOnly;
        }
        if (Array.isArray(action.workplaceTypes)) {
          patch.workplaceTypes = action.workplaceTypes.filter((w: any) =>
            ['remote', 'hybrid', 'onsite'].includes(String(w))
          );
        }
        if (typeof action.minSalary === 'number' && action.minSalary >= 0) {
          patch.minSalary = action.minSalary;
        }
        if (typeof action.experienceYears === 'number' && action.experienceYears >= 0) {
          patch.experienceYears = action.experienceYears;
        }

        if (Object.keys(patch).length > 0) {
          await JobSearchProfileService.patchProfile(userId, patch);
          clientDirectives.push({ type: 'refresh_data' });
          executedActions.push({
            type,
            label: 'Updated job preferences',
            status: 'completed',
            detail: patch.targetRoles
              ? `Target roles: ${patch.targetRoles.join(', ')}`
              : undefined,
          });
        }
      } else if (type === 'save_job' && action.jobId && ObjectId.isValid(String(action.jobId))) {
        const jobOid = new ObjectId(String(action.jobId));
        const userOid = new ObjectId(userId);
        const catalogJob = await db.collection('jobs').findOne({ _id: jobOid });
        if (!catalogJob) {
          executedActions.push({
            type,
            label: 'Could not find job to save',
            status: 'failed',
          });
          continue;
        }
        const now = new Date();
        await db.collection('jobInteractions').updateOne(
          { userId: userOid, jobId: jobOid },
          {
            $set: { userId: userOid, jobId: jobOid, action: 'saved', updatedAt: now },
            $setOnInsert: { createdAt: now },
          },
          { upsert: true }
        );
        const existingApp = await JobApplication.findOne({
          userId: mixedIdFilter(userId),
          jobId: String(jobOid),
        });
        if (!existingApp) {
          const applyUrl = resolveApplyUrl(catalogJob) || catalogJob.url || '';
          const ats = detectAtsFromUrl(applyUrl) || catalogJob.atsType || 'unknown';
          await JobApplication.create({
            userId: ObjectId.isValid(userId) ? new ObjectId(userId) : userId,
            jobId: String(jobOid),
            jobTitle: catalogJob.title || 'Untitled Role',
            company: catalogJob.company || 'Unknown Company',
            location: catalogJob.location || '',
            jobUrl: applyUrl,
            jobDescription: catalogJob.description || '',
            status: 'saved',
            priority: 'medium',
            source: sanitizeJobApplicationSource(ats),
          });
        }
        clientDirectives.push({ type: 'refresh_data' });
        executedActions.push({
          type,
          label: `Saved ${catalogJob.title} at ${catalogJob.company}`,
          status: 'completed',
        });
      } else if (type === 'auto_apply_job' && action.jobId && ObjectId.isValid(String(action.jobId))) {
        const jobOid = new ObjectId(String(action.jobId));
        const catalogJob = await db.collection('jobs').findOne({ _id: jobOid });
        if (!catalogJob) {
          executedActions.push({
            type,
            label: 'Could not find job for Auto-Apply',
            status: 'failed',
          });
          continue;
        }
        const applyUrl = resolveApplyUrl(catalogJob) || catalogJob.url || '';
        const ats = detectAtsFromUrl(applyUrl) || catalogJob.atsType || 'unknown';
        clientDirectives.push({
          type: 'auto_apply',
          payload: {
            jobId: String(jobOid),
            title: catalogJob.title,
            company: catalogJob.company,
            jobUrl: applyUrl,
            description: catalogJob.description || '',
            location: catalogJob.location || '',
            atsType: ats,
            source: sanitizeJobApplicationSource(ats),
          },
        });
        executedActions.push({
          type,
          label: `Queued Auto-Apply for ${catalogJob.company}`,
          status: 'queued',
          detail: catalogJob.title,
        });
      } else if (
        type === 'update_application_stage' &&
        action.applicationId &&
        mongoose.isValidObjectId(String(action.applicationId)) &&
        VALID_APP_STAGES.has(String(action.stage || '').toLowerCase())
      ) {
        const stage = String(action.stage).toLowerCase();
        const updated = await JobApplication.findOneAndUpdate(
          {
            _id: new mongoose.Types.ObjectId(String(action.applicationId)),
            userId: mixedIdFilter(userId),
          },
          { $set: { status: stage } },
          { new: true }
        );
        if (updated) {
          clientDirectives.push({ type: 'refresh_data' });
          executedActions.push({
            type,
            label: `Moved ${updated.company} to ${stage}`,
            status: 'completed',
          });
        }
      } else if (
        type === 'automation_action' &&
        action.applicationId &&
        ['approve', 'retry', 'dismiss'].includes(String(action.decision || ''))
      ) {
        const result = await performAutomationAction({
          userId,
          applicationId: String(action.applicationId),
          action: action.decision as 'approve' | 'retry' | 'dismiss',
        });
        clientDirectives.push({ type: 'refresh_data' });
        executedActions.push({
          type,
          label: result.message || `Automation ${action.decision} processed`,
          status: 'completed',
        });
      } else if (type === 'search_jobs' && action.query) {
        const q = String(action.query).trim();
        const params = new URLSearchParams();
        if (q) params.set('search', q);
        if (action.remoteOnly) params.set('workplace', 'remote');
        clientDirectives.push({
          type: 'navigate',
          path: `/dashboard/jobs?${params.toString()}`,
        });
        executedActions.push({
          type,
          label: `Searched jobs for "${q}"`,
          status: 'completed',
        });
      }
    } catch (actionErr: any) {
      executedActions.push({
        type,
        label: `Action ${type} could not complete`,
        status: 'failed',
        detail: actionErr?.message || 'Unexpected error',
      });
    }
  }

  return { executedActions, clientDirectives };
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await getConnection();
    const [{ quota }, thread] = await Promise.all([
      getUnifiedMoriQuota(session.user.id),
      MoriChat.findOne({
        userId: mixedIdFilter(session.user.id),
        title: COPILOT_THREAD_TITLE,
      })
        .select('messages updatedAt')
        .lean(),
    ]);

    return NextResponse.json({
      messages: (thread as any)?.messages || [],
      quota,
    });
  } catch (error: any) {
    console.error('[GET /api/ai/mori-assistant] Error:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to load Mori AI Assistant' },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await getConnection();
    // Archive rather than deleting documents so monthly free-tier message counts remain accurate
    await MoriChat.updateMany(
      {
        userId: mixedIdFilter(session.user.id),
        title: COPILOT_THREAD_TITLE,
      },
      { $set: { title: COPILOT_ARCHIVED_TITLE } }
    );

    const { quota } = await getUnifiedMoriQuota(session.user.id);
    return NextResponse.json({ cleared: true, quota });
  } catch (error: any) {
    console.error('[DELETE /api/ai/mori-assistant] Error:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to clear Mori AI conversation' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const userText = typeof body?.message === 'string' ? body.message.trim() : '';
    const currentPage = typeof body?.currentPath === 'string' ? body.currentPath : '/dashboard';

    if (!userText) {
      return NextResponse.json({ error: 'Message is required' }, { status: 400 });
    }

    await getConnection();

    const { quota, userDoc } = await getUnifiedMoriQuota(session.user.id);
    if (quota.limitExhausted) {
      return NextResponse.json(
        {
          error:
            'Mori Chat limit reached. Please upgrade your plan to continue using Mori AI.',
          limitExhausted: true,
          quota,
        },
        { status: 403 }
      );
    }

    const workspaceContext = await buildUserWorkspaceContext(session.user.id, userDoc);

    let thread = await MoriChat.findOne({
      userId: mixedIdFilter(session.user.id),
      title: COPILOT_THREAD_TITLE,
    });

    if (!thread) {
      thread = new MoriChat({
        userId: ObjectId.isValid(session.user.id)
          ? new ObjectId(session.user.id)
          : session.user.id,
        title: COPILOT_THREAD_TITLE,
        messages: [],
      });
    }

    const recentHistory = (thread.messages || [])
      .slice(-8)
      .map((m) => `${m.role === 'user' ? 'User' : 'Mori'}: ${m.content}`)
      .join('\n');

    const systemPrompt = `You are Mori, the embedded AI Copilot inside AIResume (buildairesume.com).
You have live access to the user's workspace across Dashboard, Jobs, Applications, Comms, Docs, LinkedIn, Interview Prep, and Settings, and you can perform real actions in their account.

Current route: ${currentPage}

LIVE WORKSPACE SNAPSHOT (JSON):
${JSON.stringify(workspaceContext)}

SUPPORTED ACTIONS (use ONLY when the user wants you to execute an action or open a page/view, and ONLY with exact IDs present in the snapshot above):
1. { "type": "navigate", "target": "dashboard" | "jobs" | "applications" | "comms" | "docs" | "settings" | "linkedin" | "interview" }
2. { "type": "navigate", "target": "journey", "applicationId": "<applicationId from applications>" }
3. { "type": "navigate", "target": "cv_editor", "cvId": "<cvId from documents.cvs>" }
4. { "type": "update_search_preferences", "targetRoles"?: string[], "locations"?: string[], "remoteOnly"?: boolean, "workplaceTypes"?: ("remote"|"hybrid"|"onsite")[], "minSalary"?: number, "experienceYears"?: number }
5. { "type": "search_jobs", "query": string, "remoteOnly"?: boolean }
6. { "type": "save_job", "jobId": "<jobId from recommendedCatalogJobs>" }
7. { "type": "auto_apply_job", "jobId": "<jobId from recommendedCatalogJobs>" }
8. { "type": "update_application_stage", "applicationId": "<applicationId>", "stage": "saved"|"applied"|"screening"|"interview"|"offer"|"rejected"|"accepted"|"withdrawn" }
9. { "type": "automation_action", "applicationId": "<applicationId>", "decision": "approve"|"retry"|"dismiss" }

RULES:
- Be concise, direct, practical, and speak in second person ("you", "your").
- Never fabricate IDs, job listings, emails, scores, or dates not present in the snapshot.
- If the user's Profile CV has missingDetails, gently point them out and offer to open their Profile CV editor.
- Respond STRICTLY as valid JSON:
{
  "reply": "Markdown formatted response summarizing insights or actions taken",
  "actions": []
}`;

    const aiResponse = await callAIWithFallback({
      systemPrompt,
      prompt: recentHistory
        ? `Recent conversation:\n${recentHistory}\n\nUser request:\n${userText}`
        : userText,
      temperature: 0.35,
      maxTokens: 1200,
      responseMimeType: 'application/json',
      userId: session.user.id,
      action: 'mori_copilot_assistant',
      endpoint: '/api/ai/mori-assistant',
    });

    const parsed = parseJsonObjectLoose<any>(aiResponse.content);
    const replyText =
      (parsed && typeof parsed.reply === 'string' && parsed.reply.trim()) ||
      aiResponse.content.trim() ||
      'I reviewed your workspace — let me know which task you want to tackle next.';
    const rawActions = Array.isArray(parsed?.actions) ? parsed.actions : [];

    const { executedActions, clientDirectives } = await executeActions(
      session.user.id,
      rawActions
    );

    const userMsg = {
      id: `user_${crypto.randomBytes(6).toString('hex')}`,
      role: 'user' as const,
      content: userText,
      timestamp: Date.now(),
    };

    const assistantMsg = {
      id: `asst_${crypto.randomBytes(6).toString('hex')}`,
      role: 'assistant' as const,
      content: replyText,
      timestamp: Date.now(),
    };

    thread.messages.push(userMsg, assistantMsg);
    if (thread.messages.length > 60) {
      thread.messages = thread.messages.slice(-60);
    }
    await thread.save();

    const { quota: updatedQuota } = await getUnifiedMoriQuota(session.user.id);

    return NextResponse.json({
      message: assistantMsg,
      executedActions,
      clientDirectives,
      quota: updatedQuota,
    });
  } catch (error: any) {
    console.error('[POST /api/ai/mori-assistant] Error:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to get response from Mori AI' },
      { status: 500 }
    );
  }
}
