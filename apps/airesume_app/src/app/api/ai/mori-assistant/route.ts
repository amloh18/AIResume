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
import { getJobParserService } from '@/lib/services/jobParserService';
import { verifySponsorship } from '@/lib/services/sponsorshipVerificationService';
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

export interface MoriJobCardWidget {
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

export interface MoriCvCardWidget {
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

export interface MoriCoverLetterWidget {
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

export interface MoriCtaWidget {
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

export interface MoriMessageWidgets {
  jobs?: MoriJobCardWidget[];
  cvs?: MoriCvCardWidget[];
  coverLetters?: MoriCoverLetterWidget[];
  ctas?: MoriCtaWidget[];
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

const SEARCH_STOPWORDS = new Set([
  'find', 'me', 'top', 'best', 'good', 'great', 'job', 'jobs', 'role', 'roles',
  'as', 'per', 'my', 'cv', 'resume', 'profile', 'show', 'list', 'get', 'give',
  'for', 'with', 'and', 'or', 'the', 'a', 'an', 'in', 'on', 'to', 'of', 'from',
  'that', 'match', 'matching', 'based', 'please', 'can', 'you', 'what', 'which',
  'any', 'some', 'recent', 'latest', 'recommend', 'recommended', 'suggest',
]);

function extractUserQueryTerms(userText: string): string[] {
  return userText
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !SEARCH_STOPWORDS.has(w) && !/^\d+$/.test(w))
    .slice(0, 6);
}

function coerceText(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value.trim() || fallback;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const k of ['name', 'title', 'label', 'company', 'city', 'value']) {
      if (typeof obj[k] === 'string' && String(obj[k]).trim()) {
        return String(obj[k]).trim();
      }
    }
  }
  return fallback;
}

function buildJobCardWidget(
  rawJob: any,
  appByJobId: Map<string, any>,
  savedJobIds: Set<string>,
  journeyByAppKey: Map<string, any>
): MoriJobCardWidget {
  const jobId = String(rawJob._id || rawJob.jobId || rawJob.id || '');
  const app = appByJobId.get(jobId) || null;
  const journey =
    journeyByAppKey.get(jobId) ||
    (app ? journeyByAppKey.get(String(app._id)) : null) ||
    null;

  const applyUrl = resolveApplyUrl(rawJob) || rawJob.url || app?.jobUrl || '';
  const atsType = detectAtsFromUrl(applyUrl) || rawJob.atsType || app?.source || 'unknown';
  const status = app?.status ? String(app.status) : '';
  const isApplied = Boolean(
    status &&
      ['applied', 'screening', 'interview', 'offer', 'accepted'].includes(status)
  );
  const isSaved = savedJobIds.has(jobId) || Boolean(app);

  const salaryObj = rawJob.salary && typeof rawJob.salary === 'object' ? rawJob.salary : null;
  const salaryMin = rawJob.salaryMin ?? salaryObj?.min;
  const salaryMax = rawJob.salaryMax ?? salaryObj?.max;
  const salaryCurrency = rawJob.salaryCurrency ?? salaryObj?.currency;
  const skillsArr = Array.isArray(rawJob.skills)
    ? rawJob.skills.map((s: any) => (typeof s === 'string' ? s : s?.name || '')).filter(Boolean)
    : [];
  const keywordsArr = Array.isArray(rawJob.keywords)
    ? rawJob.keywords.filter((k: any) => typeof k === 'string' && k.trim())
    : [];

  return {
    _id: jobId,
    id: jobId,
    title: coerceText(rawJob.title ?? app?.jobTitle, 'Untitled Role'),
    company: coerceText(rawJob.company ?? app?.company, 'Company'),
    companyLogo: rawJob.companyLogo || rawJob.logoUrl || undefined,
    location: coerceText(rawJob.location ?? rawJob.country ?? app?.location, 'Remote'),
    workplaceType:
      rawJob.workplaceType || (rawJob.isRemote ? 'remote' : undefined),
    applyUrl,
    description: typeof rawJob.description === 'string' ? rawJob.description.slice(0, 500) : '',
    salaryMin: typeof salaryMin === 'number' ? salaryMin : undefined,
    salaryMax: typeof salaryMax === 'number' ? salaryMax : undefined,
    salaryCurrency: typeof salaryCurrency === 'string' ? salaryCurrency : undefined,
    skills: skillsArr.slice(0, 6),
    keywords: (keywordsArr.length > 0 ? keywordsArr : skillsArr).slice(0, 6),
    matchScore: typeof rawJob.matchScore === 'number' ? rawJob.matchScore : undefined,
    postedDate: rawJob.postedAt
      ? new Date(rawJob.postedAt).toISOString()
      : rawJob.createdAt
        ? new Date(rawJob.createdAt).toISOString()
        : undefined,
    experienceYears:
      typeof rawJob.experienceYears === 'number' ? rawJob.experienceYears : undefined,
    source: sanitizeJobApplicationSource(atsType),
    atsType,
    isSaved,
    isApplied,
    tracker: app
      ? {
          applicationId: String(app._id),
          status: app.status || 'saved',
          applicationDate: app.applicationDate
            ? new Date(app.applicationDate).toISOString()
            : undefined,
          atsScore:
            typeof journey?.atsScore === 'number' ? journey.atsScore : undefined,
          hasCV: Boolean(journey?.cvId || app.cvId),
          hasCoverLetter: Boolean(journey?.coverLetterId || app.coverLetterId),
        }
      : null,
  };
}

async function buildUserWorkspaceContext(
  userId: string,
  userDoc: any,
  userText: string = ''
) {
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
      .select('title cvType status cv_score_master cv_score_ats metadata cvData resumeData updatedAt')
      .sort({ updatedAt: -1 })
      .limit(20)
      .lean(),
    CoverLetter.find({ userId: userObjFilter })
      .select('title content header body footer status cvId metadata updatedAt')
      .sort({ updatedAt: -1 })
      .limit(15)
      .lean(),
    JobSearchProfileService.getProfile(userId).catch(() => null),
    JobApplication.find({ userId: userObjFilter })
      .select('jobId jobTitle company location status priority jobUrl applicationDate cvId coverLetterId source updatedAt')
      .sort({ updatedAt: -1 })
      .limit(25)
      .lean(),
    ApplicationJourney.find({ userId: String(userId) })
      .select('journeyId jobId applicationId cvId coverLetterId status atsScore currentStep totalSteps lastWorkedOn')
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

  const savedInteractions = userOid
    ? await db
        .collection('jobInteractions')
        .find({ userId: userOid, action: 'saved' })
        .project({ jobId: 1 })
        .toArray()
        .catch(() => [])
    : [];
  const savedJobIds = new Set<string>(
    (savedInteractions as any[]).map((i) => String(i.jobId))
  );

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

  const appByJobId = new Map<string, any>();
  for (const a of applications as any[]) {
    if (a.jobId) appByJobId.set(String(a.jobId), a);
    appByJobId.set(String(a._id), a);
  }

  const journeyByAppKey = new Map<string, any>();
  for (const j of journeys as any[]) {
    if (j.jobId) journeyByAppKey.set(String(j.jobId), j);
    if (j.applicationId) journeyByAppKey.set(String(j.applicationId), j);
  }

  // Top relevant catalog jobs matching user query / target roles / skills
  const targetRoles = Array.isArray(searchProfile?.targetRoles) ? searchProfile.targetRoles : [];
  const queryTerms = extractUserQueryTerms(userText);
  const searchTerms = Array.from(
    new Set([...queryTerms, ...targetRoles, ...masterSkills.slice(0, 4)])
  ).slice(0, 6);

  const catalogProjection = {
    title: 1,
    company: 1,
    companyLogo: 1,
    logoUrl: 1,
    location: 1,
    country: 1,
    workplaceType: 1,
    isRemote: 1,
    salaryMin: 1,
    salaryMax: 1,
    salaryCurrency: 1,
    salary: 1,
    skills: 1,
    keywords: 1,
    description: 1,
    postedAt: 1,
    createdAt: 1,
    updatedAt: 1,
    experienceYears: 1,
    applyUrl: 1,
    url: 1,
    atsType: 1,
    source: 1,
  };

  const nowDate = new Date();
  const notExpiredClause = [
    { isActive: { $ne: false } },
    { status: { $ne: 'expired' } },
    {
      $or: [
        { expiresAt: { $exists: false } },
        { expiresAt: null },
        { expiresAt: { $gt: nowDate } },
      ],
    },
  ];
  const catalogQuery: Record<string, any> =
    searchTerms.length > 0
      ? (() => {
          const safeTerms = searchTerms.map((r: string) =>
            r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          );
          return {
            $and: [
              ...notExpiredClause,
              {
                $or: [
                  { title: { $regex: safeTerms.join('|'), $options: 'i' } },
                  { skills: { $in: safeTerms.map((t) => new RegExp(t, 'i')) } },
                ],
              },
            ],
          };
        })()
      : { $and: notExpiredClause };

  const rawCatalogJobs: any[] = await db
    .collection('jobs')
    .find(catalogQuery, { projection: catalogProjection })
    .sort({ postedAt: -1, updatedAt: -1, _id: -1 })
    .limit(12)
    .toArray()
    .catch(() => [] as any[]);

  if (rawCatalogJobs.length < 4 && searchTerms.length > 0) {
    const existingIds = new Set(rawCatalogJobs.map((j) => String(j._id)));
    const fallbackJobs: any[] = await db
      .collection('jobs')
      .find({ $and: notExpiredClause }, { projection: catalogProjection })
      .sort({ postedAt: -1, updatedAt: -1, _id: -1 })
      .limit(12)
      .toArray()
      .catch(() => [] as any[]);
    for (const fj of fallbackJobs) {
      if (!existingIds.has(String(fj._id))) {
        rawCatalogJobs.push(fj);
      }
    }
  }

  const jobCardsById = new Map<string, MoriJobCardWidget>();
  for (const j of rawCatalogJobs as any[]) {
    const card = buildJobCardWidget(j, appByJobId, savedJobIds, journeyByAppKey);
    jobCardsById.set(card.id, card);
  }
  for (const app of applications as any[]) {
    const jId = app.jobId ? String(app.jobId) : String(app._id);
    if (!jobCardsById.has(jId)) {
      const card = buildJobCardWidget(
        {
          _id: jId,
          title: app.jobTitle,
          company: app.company,
          location: app.location,
          applyUrl: app.jobUrl,
          postedAt: app.applicationDate || app.updatedAt,
          atsType: app.source,
        },
        appByJobId,
        savedJobIds,
        journeyByAppKey
      );
      jobCardsById.set(jId, card);
    }
  }

  const coverLetterCardsById = new Map<string, MoriCoverLetterWidget>();
  for (const cl of coverLetters as any[]) {
    const id = String(cl._id);
    const mergedContent =
      cl.content ||
      [cl.header, cl.body, cl.footer].filter(Boolean).join('\n\n') ||
      '';
    coverLetterCardsById.set(id, {
      id,
      title: cl.title || 'Untitled Cover Letter',
      header: cl.header || undefined,
      body: cl.body || undefined,
      footer: cl.footer || undefined,
      content: mergedContent,
      targetCompany: cl.metadata?.targetCompany || undefined,
      targetPosition: cl.metadata?.targetPosition || undefined,
      atsScore: typeof cl.metadata?.atsScore === 'number' ? cl.metadata.atsScore : null,
      cvId: cl.cvId ? String(cl.cvId) : undefined,
      updatedAt: cl.updatedAt ? new Date(cl.updatedAt).toISOString() : undefined,
    });
  }
  const cvCardsById = new Map<string, MoriCvCardWidget>();
  for (const c of cvs as any[]) {
    const id = String(c._id);
    const isMaster = Boolean(c.cvType === 'master' || c.metadata?.isMaster);
    const rawCvData = c.cvData || c.resumeData || {};
    cvCardsById.set(id, {
      id,
      title: c.title || (isMaster ? 'Profile CV' : 'Untitled CV'),
      cvType: isMaster ? 'master' : c.cvType === 'tailored' ? 'tailored' : 'standalone',
      isMaster,
      score: c.cv_score_ats ?? c.cv_score_master ?? c.metadata?.atsScore ?? null,
      updatedAt: c.updatedAt ? new Date(c.updatedAt).toISOString() : undefined,
      cvData: rawCvData,
      template: rawCvData?.metadata?.canvasTemplate || c.metadata?.canvasTemplate || undefined,
    });
  }

  const promptContext = {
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

  return {
    promptContext,
    hydrate: {
      jobCardsById,
      cvCardsById,
      coverLetterCardsById,
      masterCvId: masterCv ? String(masterCv._id) : null,
      masterCvData: masterData,
      masterSkills,
      catalogOrder: (rawCatalogJobs as any[]).map((j) => String(j._id)),
    },
  };
}

function buildMessageWidgets({
  userText,
  replyText,
  parsed,
  promptContext,
  hydrate,
  addedJobs = [],
  updatedCvs = [],
  updatedCoverLetters = [],
}: {
  userText: string;
  replyText: string;
  parsed: any;
  promptContext: any;
  hydrate: {
    jobCardsById: Map<string, MoriJobCardWidget>;
    cvCardsById: Map<string, MoriCvCardWidget>;
    coverLetterCardsById: Map<string, MoriCoverLetterWidget>;
    masterCvId: string | null;
    catalogOrder: string[];
  };
  addedJobs?: MoriJobCardWidget[];
  updatedCvs?: MoriCvCardWidget[];
  updatedCoverLetters?: MoriCoverLetterWidget[];
}): MoriMessageWidgets | undefined {
  const jobsOut: MoriJobCardWidget[] = [];
  const seenJobIds = new Set<string>();

  for (const added of addedJobs) {
    if (added?.id && !seenJobIds.has(added.id)) {
      seenJobIds.add(added.id);
      jobsOut.push(added);
    }
  }

  const addJob = (id?: string) => {
    if (!id || seenJobIds.has(id)) return;
    const card = hydrate.jobCardsById.get(String(id));
    if (card) {
      seenJobIds.add(id);
      jobsOut.push(card);
    }
  };

  if (Array.isArray(parsed?.showJobs)) {
    for (const jId of parsed.showJobs.slice(0, 8)) {
      addJob(String(jId));
    }
  }

  const lowerReply = replyText.toLowerCase();
  const lowerPrompt = userText.toLowerCase();

  // Match catalog/application jobs explicitly mentioned in Mori's response
  if (jobsOut.length === 0) {
    const mentioned: Array<{ id: string; pos: number }> = [];
    for (const id of hydrate.catalogOrder) {
      const card = hydrate.jobCardsById.get(id);
      if (!card) continue;
      const safeTitle = coerceText(card.title);
      const safeCompany = coerceText(card.company);
      const titlePos = safeTitle ? lowerReply.indexOf(safeTitle.toLowerCase()) : -1;
      const companyPos = safeCompany ? lowerReply.indexOf(safeCompany.toLowerCase()) : -1;
      const pos = titlePos >= 0 ? titlePos : companyPos;
      if (pos >= 0) {
        mentioned.push({ id, pos });
      }
    }
    mentioned.sort((a, b) => a.pos - b.pos);
    for (const m of mentioned.slice(0, 6)) {
      addJob(m.id);
    }
  }

  const asksForJobs = /\b(job|jobs|role|roles|match|matches|apply|opening|openings|career|search)\b/i.test(
    lowerPrompt
  );
  if (jobsOut.length === 0 && asksForJobs) {
    for (const id of hydrate.catalogOrder.slice(0, 6)) {
      addJob(id);
    }
  }

  // Resume / CV thumbnail cards
  const cvsOut: MoriCvCardWidget[] = [];
  const seenCvIds = new Set<string>();

  for (const uc of updatedCvs) {
    if (uc?.id && !seenCvIds.has(uc.id)) {
      seenCvIds.add(uc.id);
      cvsOut.push(uc);
    }
  }

  const addCv = (id?: string | null) => {
    if (!id || seenCvIds.has(id)) return;
    const card = hydrate.cvCardsById.get(String(id));
    if (card) {
      seenCvIds.add(id);
      cvsOut.push(card);
    }
  };

  if (Array.isArray(parsed?.showCvs)) {
    for (const cvId of parsed.showCvs.slice(0, 8)) {
      addCv(String(cvId));
    }
  }

  const asksAboutCvs = /\b(cv|cvs|resume|resumes|profile cv|ats|document|documents|audit|score|edit)\b/i.test(
    lowerPrompt
  );
  const mentionsCvInReply = /\b(profile cv|ats|tailored cv|resume)\b/i.test(lowerReply);
  if (cvsOut.length === 0 && (asksAboutCvs || mentionsCvInReply)) {
    if (hydrate.masterCvId) addCv(hydrate.masterCvId);
    for (const cv of hydrate.cvCardsById.values()) {
      if (cvsOut.length >= 6) break;
      addCv(cv.id);
    }
  }

  // Cover Letter cards
  const coverLettersOut: MoriCoverLetterWidget[] = [];
  const seenClIds = new Set<string>();

  for (const ucl of updatedCoverLetters) {
    if (ucl?.id && !seenClIds.has(ucl.id)) {
      seenClIds.add(ucl.id);
      coverLettersOut.push(ucl);
    }
  }

  const addCoverLetter = (id?: string | null) => {
    if (!id || seenClIds.has(id)) return;
    const card = hydrate.coverLetterCardsById.get(String(id));
    if (card) {
      seenClIds.add(id);
      coverLettersOut.push(card);
    }
  };

  if (Array.isArray(parsed?.showCoverLetters)) {
    for (const clId of parsed.showCoverLetters.slice(0, 8)) {
      addCoverLetter(String(clId));
    }
  }

  const asksAboutCl = /\b(cover letter|cover letters|cl|document|documents|letter)\b/i.test(
    lowerPrompt
  );
  if (coverLettersOut.length === 0 && asksAboutCl) {
    for (const cl of hydrate.coverLetterCardsById.values()) {
      if (coverLettersOut.length >= 6) break;
      addCoverLetter(cl.id);
    }
  }

  // Action CTAs
  const ctasOut: MoriCtaWidget[] = [];
  const seenCtaLabels = new Set<string>();
  const pushCta = (cta: MoriCtaWidget) => {
    const key = cta.label.toLowerCase();
    if (seenCtaLabels.has(key)) return;
    seenCtaLabels.add(key);
    ctasOut.push(cta);
  };

  // For newly analyzed JD, always include confirm Auto-Apply & Tailor CTAs if not already present
  if (addedJobs.length > 0) {
    const newJob = addedJobs[0];
    pushCta({
      id: `cta_apply_${newJob.id}`,
      label: `Auto-Apply to ${newJob.company}`,
      variant: 'primary',
      kind: 'auto_apply_job',
      jobId: newJob.id,
    });
    if (newJob.tracker?.applicationId) {
      pushCta({
        id: `cta_tailor_${newJob.id}`,
        label: 'Tailor CV for This JD',
        variant: 'secondary',
        kind: 'navigate',
        path: `/editor?mode=improve&jobId=${encodeURIComponent(newJob.tracker.applicationId)}`,
      });
    }
  }

  if (Array.isArray(parsed?.ctas)) {
    for (let i = 0; i < Math.min(4, parsed.ctas.length); i++) {
      const c = parsed.ctas[i];
      if (!c || typeof c !== 'object' || !c.label) continue;
      const kind = String(c.kind || 'prompt');
      if (!['navigate', 'save_job', 'auto_apply_job', 'automation_action', 'prompt'].includes(kind)) {
        continue;
      }
      pushCta({
        id: `cta_${i}_${Date.now()}`,
        label: String(c.label).slice(0, 48),
        variant: c.variant === 'primary' ? 'primary' : 'secondary',
        kind: kind as MoriCtaWidget['kind'],
        path: typeof c.path === 'string' && c.path.startsWith('/') ? c.path : undefined,
        jobId: typeof c.jobId === 'string' ? c.jobId : undefined,
        applicationId: typeof c.applicationId === 'string' ? c.applicationId : undefined,
        decision: ['approve', 'retry', 'dismiss'].includes(String(c.decision))
          ? c.decision
          : undefined,
        prompt: typeof c.prompt === 'string' ? c.prompt : undefined,
      });
    }
  }

  if (ctasOut.length === 0) {
    if (hydrate.masterCvId && (promptContext.profileCv?.missingDetails?.length > 0 || cvsOut.length > 0)) {
      pushCta({
        id: 'cta_edit_profile_cv',
        label: 'Edit Profile CV',
        variant: 'primary',
        kind: 'navigate',
        path: `/editor?cvId=${encodeURIComponent(hydrate.masterCvId)}&mode=edit-master`,
      });
    }
    if (jobsOut.length > 0) {
      pushCta({
        id: 'cta_browse_jobs',
        label: 'Open Jobs Hub',
        variant: 'secondary',
        kind: 'navigate',
        path: '/dashboard/jobs',
      });
    }
    const pausedApp = (promptContext.applications || []).find(
      (a: any) => a.reviewReason || a.queueStatus === 'action_required'
    );
    if (pausedApp && /\b(app|application|applications|paused|review|action|tracker)\b/i.test(lowerPrompt)) {
      pushCta({
        id: 'cta_open_paused_journey',
        label: `Open ${pausedApp.company} Journey`,
        variant: 'primary',
        kind: 'navigate',
        path: `/dashboard/jobs?tab=applications&jobId=${encodeURIComponent(pausedApp.applicationId)}`,
      });
    }
  }

  if (
    jobsOut.length === 0 &&
    cvsOut.length === 0 &&
    coverLettersOut.length === 0 &&
    ctasOut.length === 0
  ) {
    return undefined;
  }

  return {
    ...(jobsOut.length > 0 ? { jobs: jobsOut } : {}),
    ...(cvsOut.length > 0 ? { cvs: cvsOut } : {}),
    ...(coverLettersOut.length > 0 ? { coverLetters: coverLettersOut } : {}),
    ...(ctasOut.length > 0 ? { ctas: ctasOut } : {}),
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

function copilotThreadsFilter(userId: string) {
  return {
    userId: mixedIdFilter(userId),
    isArchived: { $ne: true },
    $or: [{ channel: 'copilot' }, { title: COPILOT_THREAD_TITLE }],
  };
}

function deriveThreadTitle(
  userText: string,
  attachments?: Array<{ name?: string }>
): string {
  const clean = userText.replace(/\s+/g, ' ').trim();
  if (clean && !/^please review my attached/i.test(clean)) {
    return clean.length > 52 ? `${clean.slice(0, 49)}...` : clean;
  }
  if (attachments && attachments.length > 0 && attachments[0]?.name) {
    return `File: ${attachments[0].name}`.slice(0, 52);
  }
  return COPILOT_THREAD_TITLE;
}

function isCatalogJobExpired(jobDoc: any): boolean {
  if (!jobDoc) return true;
  if (jobDoc.isActive === false) return true;
  if (String(jobDoc.status || '').toLowerCase() === 'expired') return true;
  if (jobDoc.expiresAt) {
    const exp = new Date(jobDoc.expiresAt);
    if (!Number.isNaN(exp.getTime()) && exp.getTime() <= Date.now()) return true;
  }
  return false;
}

function stripDeadLinksFromText(
  content: string,
  deadCvIds: Set<string>,
  deadClIds: Set<string>,
  deadJobOrAppIds: Set<string>
): string {
  if (!content || typeof content !== 'string') return content;
  return content.replace(/\[([^\]]+)\]\((\/[^)\s]+)\)/g, (full, label: string, url: string) => {
    const qIndex = url.indexOf('?');
    const queryStr = qIndex >= 0 ? url.slice(qIndex + 1) : '';
    const params = new URLSearchParams(queryStr);
    const cvId = params.get('cvId') || params.get('edit');
    const clId = params.get('clId');
    const jobId = params.get('jobId');
    const appPathMatch = url.match(/^\/dashboard\/applications\/([^/?#]+)/);

    if (
      (cvId && deadCvIds.has(cvId)) ||
      (clId && deadClIds.has(clId)) ||
      (jobId && deadJobOrAppIds.has(jobId)) ||
      (appPathMatch && deadJobOrAppIds.has(appPathMatch[1]))
    ) {
      return label;
    }
    return full;
  });
}

function computeSimpleMatchScore(skills: string[], jdText: string): number {
  if (!skills.length || !jdText.trim()) return 76;
  const lowerJd = jdText.toLowerCase();
  const matched = skills.filter((s) => lowerJd.includes(s.toLowerCase()));
  const ratio = matched.length / Math.min(skills.length, 10);
  return Math.min(96, Math.max(58, Math.round(58 + ratio * 38)));
}

async function executeActions(
  userId: string,
  actions: any[],
  context?: {
    masterCvId?: string | null;
    masterSkills?: string[];
  }
): Promise<{
  executedActions: ExecutedActionSummary[];
  clientDirectives: ClientDirective[];
  addedJobs: MoriJobCardWidget[];
  updatedCvs: MoriCvCardWidget[];
  updatedCoverLetters: MoriCoverLetterWidget[];
}> {
  const executedActions: ExecutedActionSummary[] = [];
  const clientDirectives: ClientDirective[] = [];
  const addedJobs: MoriJobCardWidget[] = [];
  const updatedCvs: MoriCvCardWidget[] = [];
  const updatedCoverLetters: MoriCoverLetterWidget[] = [];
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
          const path = `/editor?cvId=${encodeURIComponent(String(action.cvId))}`;
          clientDirectives.push({ type: 'navigate', path });
          executedActions.push({
            type,
            label: 'Opened CV Editor',
            status: 'completed',
          });
        } else if (target === 'cover_letter_editor' && action.coverLetterId) {
          const path = `/editor?tab=cover-letter&clId=${encodeURIComponent(String(action.coverLetterId))}`;
          clientDirectives.push({ type: 'navigate', path });
          executedActions.push({
            type,
            label: 'Opened Cover Letter Editor',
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
      } else if (type === 'analyze_and_save_jd') {
        const url = typeof action.url === 'string' && action.url.trim() ? action.url.trim() : '';
        const text = typeof action.text === 'string' && action.text.trim() ? action.text.trim() : '';
        if (!url && !text) {
          executedActions.push({
            type,
            label: 'No job description or URL provided',
            status: 'failed',
          });
          continue;
        }
        const parserService = getJobParserService();
        let parsedJd: any = null;
        if (url) {
          try {
            parsedJd = await parserService.parseJobFromUrl(url);
          } catch {
            parsedJd = await parserService.parseJobDescription(text || url, false);
          }
        } else {
          parsedJd = await parserService.parseJobDescription(text, false);
        }
        const title = parsedJd?.title || action.jobTitle || 'Untitled Role';
        const company = parsedJd?.company || action.company || 'Unknown Company';
        const location = parsedJd?.location || action.location || 'Remote';
        let fullDescription = String(parsedJd?.description || text || '').trim();
        if (Array.isArray(parsedJd?.requirements) && parsedJd.requirements.length > 0) {
          fullDescription += `\n\nRequirements:\n${parsedJd.requirements.join('\n')}`;
        }
        if (Array.isArray(parsedJd?.benefits) && parsedJd.benefits.length > 0) {
          fullDescription += `\n\nBenefits:\n${parsedJd.benefits.join('\n')}`;
        }
        const jobUrl = url || parsedJd?.sourceUrl || '';
        const ats = detectAtsFromUrl(jobUrl) || 'unknown';
        let sponsorship: 'yes' | 'no' | 'unknown' = 'unknown';
        if (company && location && company !== 'Unknown Company') {
          try {
            const sp = await verifySponsorship(company, location);
            if (Array.isArray(sp?.results) && sp.results.length > 0) {
              sponsorship = sp.results.some((r: any) => r.isVerified === true) ? 'yes' : 'no';
            }
          } catch {
            // non-fatal
          }
        }

        const skillsList: string[] = Array.isArray(parsedJd?.skills)
          ? parsedJd.skills.filter((s: any) => typeof s === 'string')
          : [];
        const matchScore = computeSimpleMatchScore(
          context?.masterSkills || [],
          `${title} ${fullDescription} ${skillsList.join(' ')}`
        );

        const createdApp = await JobApplication.create({
          userId: ObjectId.isValid(userId) ? new ObjectId(userId) : userId,
          jobTitle: title,
          company,
          location,
          jobUrl,
          jobDescription: fullDescription,
          jobDescriptionRaw: text || url,
          salary: parsedJd?.salary
            ? {
                min: parsedJd.salary.min,
                max: parsedJd.salary.max,
                currency: parsedJd.salary.currency || 'USD',
                period: parsedJd.salary.period || 'yearly',
              }
            : undefined,
          tags: skillsList.slice(0, 12),
          sponsorship,
          status: 'saved',
          priority: 'medium',
          source: sanitizeJobApplicationSource(url ? 'linkedin' : 'manual'),
          extractedJd: parsedJd?.richData || undefined,
        });

        const appIdStr = String(createdApp._id);
        addedJobs.push({
          _id: appIdStr,
          id: appIdStr,
          title,
          company,
          location,
          applyUrl: jobUrl,
          description: fullDescription.slice(0, 500),
          salaryMin: parsedJd?.salary?.min,
          salaryMax: parsedJd?.salary?.max,
          salaryCurrency: parsedJd?.salary?.currency,
          skills: skillsList.slice(0, 6),
          keywords: skillsList.slice(0, 6),
          matchScore,
          postedDate: new Date().toISOString(),
          source: sanitizeJobApplicationSource(ats),
          atsType: ats,
          isSaved: true,
          isApplied: false,
          tracker: {
            applicationId: appIdStr,
            status: 'saved',
            hasCV: false,
            hasCoverLetter: false,
          },
        });
        clientDirectives.push({ type: 'refresh_data' });
        executedActions.push({
          type,
          label: `Analyzed & saved ${title} at ${company}`,
          status: 'completed',
          detail: `${matchScore}% CV fit`,
        });
      } else if (type === 'edit_cv') {
        const targetCvId = action.cvId || context?.masterCvId;
        if (!targetCvId || !ObjectId.isValid(String(targetCvId))) {
          executedActions.push({
            type,
            label: 'No target CV found to update',
            status: 'failed',
          });
          continue;
        }
        const cv = await CV.findOne({
          _id: new ObjectId(String(targetCvId)),
          userId: mixedIdFilter(userId),
        });
        if (!cv) {
          executedActions.push({
            type,
            label: 'Target CV not found',
            status: 'failed',
          });
          continue;
        }
        const cvData = cv.cvData && typeof cv.cvData === 'object' ? { ...cv.cvData } : {};
        const personalInfo =
          cvData.personalInfo && typeof cvData.personalInfo === 'object'
            ? { ...cvData.personalInfo }
            : {};

        if (typeof action.title === 'string' && action.title.trim()) {
          cv.title = action.title.trim();
        }
        if (typeof action.fullName === 'string' && action.fullName.trim()) {
          personalInfo.fullName = action.fullName.trim();
          personalInfo.name = action.fullName.trim();
        }
        if (typeof action.headline === 'string' && action.headline.trim()) {
          personalInfo.jobTitle = action.headline.trim();
          personalInfo.title = action.headline.trim();
        }
        if (typeof action.summary === 'string' && action.summary.trim()) {
          cvData.summary = action.summary.trim();
          personalInfo.summary = action.summary.trim();
        }
        cvData.personalInfo = personalInfo;

        if (Array.isArray(action.addSkills) && action.addSkills.length > 0) {
          const existingSkills = Array.isArray(cvData.skills) ? [...cvData.skills] : [];
          const seen = new Set(
            existingSkills
              .map((s: any) => String(typeof s === 'string' ? s : s?.name || s?.skill || '').toLowerCase())
              .filter(Boolean)
          );
          for (const sk of action.addSkills) {
            const label = String(sk || '').trim();
            if (label && !seen.has(label.toLowerCase())) {
              seen.add(label.toLowerCase());
              existingSkills.push(label);
            }
          }
          cvData.skills = existingSkills;
        }
        if (Array.isArray(action.removeSkills) && action.removeSkills.length > 0) {
          const dropSet = new Set(
            action.removeSkills.map((s: any) => String(s || '').trim().toLowerCase()).filter(Boolean)
          );
          cvData.skills = (Array.isArray(cvData.skills) ? cvData.skills : []).filter((s: any) => {
            const label = String(typeof s === 'string' ? s : s?.name || s?.skill || '').trim().toLowerCase();
            return label && !dropSet.has(label);
          });
        }

        cv.cvData = cvData;
        cv.markModified('cvData');
        await cv.save();

        const isMaster = Boolean(cv.cvType === 'master' || cv.metadata?.isMaster);
        updatedCvs.push({
          id: String(cv._id),
          title: cv.title || (isMaster ? 'Profile CV' : 'Untitled CV'),
          cvType: isMaster ? 'master' : cv.cvType === 'tailored' ? 'tailored' : 'standalone',
          isMaster,
          score: cv.cv_score_ats ?? cv.cv_score_master ?? cv.metadata?.atsScore ?? null,
          updatedAt: new Date().toISOString(),
          cvData: cv.cvData,
          template: cv.cvData?.metadata?.canvasTemplate || cv.metadata?.canvasTemplate || undefined,
        });
        clientDirectives.push({ type: 'refresh_data' });
        executedActions.push({
          type,
          label: `Updated CV "${cv.title || 'Profile CV'}"`,
          status: 'completed',
        });
      } else if (type === 'edit_cover_letter') {
        let cl: any = null;
        if (action.coverLetterId && ObjectId.isValid(String(action.coverLetterId))) {
          cl = await CoverLetter.findOne({
            _id: new ObjectId(String(action.coverLetterId)),
            userId: mixedIdFilter(userId),
          });
        }
        if (!cl && action.createIfMissing) {
          cl = new CoverLetter({
            userId: ObjectId.isValid(userId) ? new ObjectId(userId) : userId,
            title: action.title || 'Cover Letter',
            cvId:
              context?.masterCvId && ObjectId.isValid(context.masterCvId)
                ? new ObjectId(context.masterCvId)
                : new ObjectId(),
            content: action.body || action.content || '',
            header: action.header || '',
            body: action.body || action.content || '',
            footer: action.footer || '',
            status: 'draft',
            metadata: {
              targetCompany: action.targetCompany || '',
              targetPosition: action.targetPosition || '',
            },
          });
        }
        if (!cl) {
          executedActions.push({
            type,
            label: 'Cover letter not found',
            status: 'failed',
          });
          continue;
        }
        if (typeof action.title === 'string' && action.title.trim()) cl.title = action.title.trim();
        if (typeof action.header === 'string') cl.header = action.header;
        if (typeof action.body === 'string') cl.body = action.body;
        if (typeof action.footer === 'string') cl.footer = action.footer;
        if (typeof action.content === 'string' && !action.body) cl.body = action.content;
        if (action.targetCompany) cl.set('metadata.targetCompany', action.targetCompany);
        if (action.targetPosition) cl.set('metadata.targetPosition', action.targetPosition);
        await cl.save();

        const mergedContent =
          cl.content || [cl.header, cl.body, cl.footer].filter(Boolean).join('\n\n') || '';
        updatedCoverLetters.push({
          id: String(cl._id),
          title: cl.title || 'Untitled Cover Letter',
          header: cl.header || undefined,
          body: cl.body || undefined,
          footer: cl.footer || undefined,
          content: mergedContent,
          targetCompany: cl.metadata?.targetCompany,
          targetPosition: cl.metadata?.targetPosition,
          atsScore: typeof cl.metadata?.atsScore === 'number' ? cl.metadata.atsScore : null,
          cvId: cl.cvId ? String(cl.cvId) : undefined,
          updatedAt: new Date().toISOString(),
        });
        clientDirectives.push({ type: 'refresh_data' });
        executedActions.push({
          type,
          label: `Updated Cover Letter "${cl.title || 'Cover Letter'}"`,
          status: 'completed',
        });
      } else if (type === 'save_cv_from_text' && typeof action.text === 'string' && action.text.trim()) {
        const cv = await CV.create({
          userId: ObjectId.isValid(userId) ? new ObjectId(userId) : userId,
          title: action.title || 'Uploaded Resume',
          cvType: 'standalone',
          status: 'draft',
          cvData: {
            personalInfo: {
              fullName: action.fullName || '',
              summary: action.summary || action.text.slice(0, 600),
            },
            summary: action.summary || action.text.slice(0, 600),
            skills: Array.isArray(action.skills) ? action.skills : [],
          },
          metadata: {
            isMaster: false,
            createdVia: 'mori-chat-attachment',
          },
        });
        updatedCvs.push({
          id: String(cv._id),
          title: cv.title,
          cvType: 'standalone',
          isMaster: false,
          score: null,
          updatedAt: new Date().toISOString(),
          cvData: cv.cvData,
        });
        clientDirectives.push({ type: 'refresh_data' });
        executedActions.push({
          type,
          label: `Saved "${cv.title}" to Documents`,
          status: 'completed',
        });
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
        const userApp = !catalogJob
          ? await JobApplication.findOne({
              _id: jobOid,
              userId: mixedIdFilter(userId),
            }).lean()
          : null;
        const jobSource: any = catalogJob || userApp;
        if (!jobSource || (catalogJob && isCatalogJobExpired(catalogJob))) {
          executedActions.push({
            type,
            label: catalogJob ? 'This job listing has expired' : 'Could not find job for Auto-Apply',
            status: 'failed',
          });
          continue;
        }
        const applyUrl = resolveApplyUrl(jobSource) || jobSource.url || jobSource.jobUrl || '';
        const ats = detectAtsFromUrl(applyUrl) || jobSource.atsType || jobSource.source || 'unknown';
        clientDirectives.push({
          type: 'auto_apply',
          payload: {
            jobId: String(jobOid),
            title: jobSource.title || jobSource.jobTitle || 'Untitled Role',
            company: jobSource.company || 'Unknown Company',
            jobUrl: applyUrl,
            description: jobSource.description || jobSource.jobDescription || '',
            location: jobSource.location || '',
            atsType: ats,
            source: sanitizeJobApplicationSource(ats),
          },
        });
        executedActions.push({
          type,
          label: `Queued Auto-Apply for ${jobSource.company || 'job'}`,
          status: 'queued',
          detail: jobSource.title || jobSource.jobTitle,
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

  return { executedActions, clientDirectives, addedJobs, updatedCvs, updatedCoverLetters };
}

function summarizeThreads(threads: any[]) {
  return threads.map((t: any) => {
    const msgs = Array.isArray(t.messages) ? t.messages : [];
    const lastMsg = msgs[msgs.length - 1];
    return {
      id: String(t._id),
      title: t.title || COPILOT_THREAD_TITLE,
      updatedAt: t.updatedAt ? new Date(t.updatedAt).toISOString() : undefined,
      messageCount: msgs.length,
      preview: lastMsg?.content ? String(lastMsg.content).slice(0, 80) : '',
    };
  });
}

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const url = new URL(req.url);
    const requestedChatId = url.searchParams.get('chatId');
    const startNew = url.searchParams.get('new') === '1';

    await getConnection();
    const [{ quota }, allThreads, currentApps, userCvs, userCoverLetters, db] =
      await Promise.all([
        getUnifiedMoriQuota(session.user.id),
        MoriChat.find(copilotThreadsFilter(session.user.id))
          .select('title messages updatedAt')
          .sort({ updatedAt: -1 })
          .limit(30)
          .lean(),
        JobApplication.find({ userId: mixedIdFilter(session.user.id) })
          .select('jobId status applicationDate cvId coverLetterId')
          .lean(),
        CV.find({ userId: mixedIdFilter(session.user.id) }).select('_id title').lean(),
        CoverLetter.find({ userId: mixedIdFilter(session.user.id) })
          .select('_id title')
          .lean(),
        getDb(),
      ]);

    const threadsSummary = summarizeThreads(allThreads as any[]);
    let activeThread: any = null;
    if (!startNew && Array.isArray(allThreads) && allThreads.length > 0) {
      if (requestedChatId) {
        activeThread = (allThreads as any[]).find((t) => String(t._id) === requestedChatId) || allThreads[0];
      } else {
        activeThread = allThreads[0];
      }
    }

    const userOid = ObjectId.isValid(session.user.id) ? new ObjectId(session.user.id) : null;
    const savedDocs = userOid
      ? await db
          .collection('jobInteractions')
          .find({ userId: userOid, action: 'saved' })
          .project({ jobId: 1 })
          .toArray()
          .catch(() => [])
      : [];
    const savedSet = new Set((savedDocs as any[]).map((d) => String(d.jobId)));
    const appByJob = new Map<string, any>();
    const validAppIds = new Set<string>();
    for (const a of currentApps as any[]) {
      validAppIds.add(String(a._id));
      if (a.jobId) appByJob.set(String(a.jobId), a);
      appByJob.set(String(a._id), a);
    }

    const validCvIds = new Set<string>((userCvs as any[]).map((c) => String(c._id)));
    const validClIds = new Set<string>((userCoverLetters as any[]).map((c) => String(c._id)));

    // Batch-check every catalog jobId referenced in messages for deletion/expiration
    const referencedJobIds: ObjectId[] = [];
    for (const msg of (activeThread?.messages || []) as any[]) {
      for (const job of msg?.widgets?.jobs || []) {
        const jId = String(job._id || job.id || '');
        if (ObjectId.isValid(jId) && !validAppIds.has(jId)) {
          referencedJobIds.push(new ObjectId(jId));
        }
      }
    }
    const catalogJobsMap = new Map<string, any>();
    if (referencedJobIds.length > 0) {
      const foundJobs = await db
        .collection('jobs')
        .find({ _id: { $in: referencedJobIds } })
        .project({ _id: 1, status: 1, isActive: 1, expiresAt: 1 })
        .toArray()
        .catch(() => []);
      for (const fj of foundJobs as any[]) {
        catalogJobsMap.set(String(fj._id), fj);
      }
    }

    const deadCvIds = new Set<string>();
    const deadClIds = new Set<string>();
    const deadJobIds = new Set<string>();

    const messages = ((activeThread as any)?.messages || []).map((msg: any) => {
      const widgets = msg?.widgets ? { ...msg.widgets } : undefined;
      if (!widgets) return msg;

      if (Array.isArray(widgets.jobs)) {
        widgets.jobs = widgets.jobs.map((job: any) => {
          const jId = String(job._id || job.id || '');
          const app = appByJob.get(jId);
          const catalogDoc = catalogJobsMap.get(jId);
          const isValidObjectJob = ObjectId.isValid(jId);
          const expired = catalogDoc ? isCatalogJobExpired(catalogDoc) : false;
          const missingCatalog = isValidObjectJob && !app && !catalogDoc;
          const unavailable = expired || missingCatalog;

          if (unavailable) {
            deadJobIds.add(jId);
            if (job.tracker?.applicationId) deadJobIds.add(String(job.tracker.applicationId));
          }

          const status = app?.status ? String(app.status) : '';
          const isApplied = Boolean(
            status && ['applied', 'screening', 'interview', 'offer', 'accepted'].includes(status)
          );
          const isSaved = !unavailable && (savedSet.has(jId) || Boolean(app));

          return {
            ...job,
            applyUrl: unavailable ? undefined : job.applyUrl,
            isSaved,
            isApplied,
            isExpired: expired,
            isUnavailable: unavailable,
            unavailableReason: expired
              ? 'Listing expired'
              : missingCatalog
                ? 'Job removed'
                : undefined,
            tracker:
              app && !unavailable
                ? {
                    applicationId: String(app._id),
                    status: app.status || 'saved',
                    applicationDate: app.applicationDate
                      ? new Date(app.applicationDate).toISOString()
                      : job.tracker?.applicationDate,
                    atsScore: job.tracker?.atsScore,
                    hasCV: Boolean(app.cvId || job.tracker?.hasCV),
                    hasCoverLetter: Boolean(app.coverLetterId || job.tracker?.hasCoverLetter),
                  }
                : null,
          };
        });
      }

      if (Array.isArray(widgets.cvs)) {
        widgets.cvs = widgets.cvs.map((cv: any) => {
          const cvId = String(cv.id || '');
          const deleted = !cvId || !validCvIds.has(cvId);
          if (deleted && cvId) deadCvIds.add(cvId);
          return deleted
            ? {
                ...cv,
                isUnavailable: true,
                unavailableReason: 'CV deleted',
              }
            : cv;
        });
      }

      if (Array.isArray(widgets.coverLetters)) {
        widgets.coverLetters = widgets.coverLetters.map((cl: any) => {
          const clId = String(cl.id || '');
          const deleted = !clId || !validClIds.has(clId);
          if (deleted && clId) deadClIds.add(clId);
          return deleted
            ? {
                ...cl,
                isUnavailable: true,
                unavailableReason: 'Cover letter deleted',
              }
            : cl;
        });
      }

      if (Array.isArray(widgets.ctas)) {
        widgets.ctas = widgets.ctas.filter((cta: any) => {
          if (cta.jobId && deadJobIds.has(String(cta.jobId))) return false;
          if (cta.applicationId && !validAppIds.has(String(cta.applicationId))) return false;
          if (typeof cta.path === 'string') {
            const qIndex = cta.path.indexOf('?');
            const params = new URLSearchParams(qIndex >= 0 ? cta.path.slice(qIndex + 1) : '');
            const pCv = params.get('cvId') || params.get('edit');
            const pCl = params.get('clId');
            const pJob = params.get('jobId');
            if (pCv && deadCvIds.has(pCv)) return false;
            if (pCl && deadClIds.has(pCl)) return false;
            if (pJob && (deadJobIds.has(pJob) || (!validAppIds.has(pJob) && !catalogJobsMap.has(pJob)))) {
              return false;
            }
            const appMatch = cta.path.match(/^\/dashboard\/applications\/([^/?#]+)/);
            if (appMatch && !validAppIds.has(appMatch[1])) return false;
          }
          return true;
        });
      }

      const sanitizedContent = stripDeadLinksFromText(
        msg.content,
        deadCvIds,
        deadClIds,
        deadJobIds
      );

      return {
        ...msg,
        content: sanitizedContent,
        widgets,
      };
    });

    return NextResponse.json({
      activeChatId: activeThread ? String(activeThread._id) : null,
      threads: threadsSummary,
      messages,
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

export async function DELETE(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const url = new URL(req.url);
    const chatId = url.searchParams.get('chatId');

    await getConnection();
    // Archive rather than deleting documents so monthly free-tier message counts remain accurate
    if (chatId && ObjectId.isValid(chatId)) {
      await MoriChat.updateOne(
        {
          _id: new ObjectId(chatId),
          userId: mixedIdFilter(session.user.id),
        },
        { $set: { isArchived: true } }
      );
    } else {
      await MoriChat.updateMany(copilotThreadsFilter(session.user.id), {
        $set: { isArchived: true },
      });
    }

    const [{ quota }, remaining] = await Promise.all([
      getUnifiedMoriQuota(session.user.id),
      MoriChat.find(copilotThreadsFilter(session.user.id))
        .select('title messages updatedAt')
        .sort({ updatedAt: -1 })
        .limit(30)
        .lean(),
    ]);

    return NextResponse.json({
      cleared: true,
      threads: summarizeThreads(remaining as any[]),
      quota,
    });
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
    const rawUserText = typeof body?.message === 'string' ? body.message.trim() : '';
    const currentPage = typeof body?.currentPath === 'string' ? body.currentPath : '/dashboard';
    const requestedChatId = typeof body?.chatId === 'string' ? body.chatId : null;
    const createNew = Boolean(body?.createNew);
    const rawAttachments: Array<{
      name: string;
      mimeType?: string;
      kind?: 'resume' | 'jd' | 'document';
      text: string;
    }> = Array.isArray(body?.attachments)
      ? body.attachments
          .filter((a: any) => a && typeof a.name === 'string' && typeof a.text === 'string')
          .slice(0, 3)
      : [];

    const userText =
      rawUserText ||
      (rawAttachments.length > 0
        ? `Please review my attached ${rawAttachments.map((a) => a.name).join(', ')} and help with next steps.`
        : '');

    if (!userText) {
      return NextResponse.json({ error: 'Message or file attachment is required' }, { status: 400 });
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

    const contextLookupText = [
      userText,
      ...rawAttachments.map((a) => `${a.name}\n${a.text.slice(0, 800)}`),
    ].join('\n');

    const { promptContext: workspaceContext, hydrate } = await buildUserWorkspaceContext(
      session.user.id,
      userDoc,
      contextLookupText
    );

    let thread: any = null;
    if (!createNew && requestedChatId && ObjectId.isValid(requestedChatId)) {
      thread = await MoriChat.findOne({
        _id: new ObjectId(requestedChatId),
        userId: mixedIdFilter(session.user.id),
        isArchived: { $ne: true },
      });
    } else if (!createNew && !requestedChatId) {
      thread = await MoriChat.findOne(copilotThreadsFilter(session.user.id)).sort({
        updatedAt: -1,
      });
    }

    const derivedTitle = deriveThreadTitle(userText, rawAttachments);
    if (!thread) {
      thread = new MoriChat({
        userId: ObjectId.isValid(session.user.id)
          ? new ObjectId(session.user.id)
          : session.user.id,
        channel: 'copilot',
        isArchived: false,
        title: derivedTitle,
        messages: [],
      });
    } else {
      thread.channel = 'copilot';
      if (
        (!thread.messages || thread.messages.length === 0) ||
        thread.title === COPILOT_THREAD_TITLE ||
        thread.title === 'New Chat'
      ) {
        thread.title = derivedTitle;
      }
    }

    const recentHistory = (thread.messages || [])
      .slice(-8)
      .map((m: any) => `${m.role === 'user' ? 'User' : 'Mori'}: ${m.content}`)
      .join('\n');

    const attachmentContextBlock =
      rawAttachments.length > 0
        ? `\n\nATTACHED FILES FROM USER:\n${rawAttachments
            .map(
              (a, i) =>
                `--- Attachment ${i + 1}: ${a.name} (detected: ${a.kind || 'document'}) ---\n${a.text.slice(0, 6000)}`
            )
            .join('\n\n')}`
        : '';

    const systemPrompt = `You are Mori, the embedded AI Copilot inside AIResume (buildairesume.com).
You have live access to the user's workspace across Dashboard, Jobs, Applications, Comms, Docs, LinkedIn, Interview Prep, and Settings, and you can perform real actions in their account including Smart Job Analysis (parsing pasted JDs, job URLs, or attached files, saving them, and asking to auto-apply), editing CVs & Cover Letters directly, and processing uploaded resumes or JDs.

Current route: ${currentPage}

LIVE WORKSPACE SNAPSHOT (JSON):
${JSON.stringify(workspaceContext)}

SUPPORTED ACTIONS (use ONLY with exact IDs from the snapshot unless creating/parsing a new JD or CV):
1. { "type": "navigate", "target": "dashboard" | "jobs" | "applications" | "comms" | "docs" | "settings" | "linkedin" | "interview" }
2. { "type": "navigate", "target": "journey", "applicationId": "<applicationId from applications>" }
3. { "type": "navigate", "target": "cv_editor", "cvId": "<cvId from documents.cvs>" }
4. { "type": "navigate", "target": "cover_letter_editor", "coverLetterId": "<id from documents.coverLetters>" }
5. { "type": "analyze_and_save_jd", "text"?: string, "url"?: string, "jobTitle"?: string, "company"?: string, "location"?: string }
   - Use whenever the user pastes a job description, shares a job posting URL, or attaches a JD file to analyze & add! This saves the job and returns the interactive Job Card + "Auto-Apply" CTA. ALWAYS ask the user if they want you to Auto-Apply automatically unless they explicitly instructed you to apply immediately in the same message (if they DID explicitly instruct "add and apply now", you may follow up or return the Auto-Apply CTA).
6. { "type": "edit_cv", "cvId"?: "<cvId or omit for Profile CV>", "title"?: string, "fullName"?: string, "headline"?: string, "summary"?: string, "addSkills"?: string[], "removeSkills"?: string[] }
7. { "type": "edit_cover_letter", "coverLetterId"?: string, "createIfMissing"?: boolean, "title"?: string, "header"?: string, "body"?: string, "footer"?: string, "targetCompany"?: string, "targetPosition"?: string }
8. { "type": "save_cv_from_text", "title": string, "fullName"?: string, "summary"?: string, "skills"?: string[], "text": string }
9. { "type": "update_search_preferences", "targetRoles"?: string[], "locations"?: string[], "remoteOnly"?: boolean, "workplaceTypes"?: ("remote"|"hybrid"|"onsite")[], "minSalary"?: number, "experienceYears"?: number }
10. { "type": "search_jobs", "query": string, "remoteOnly"?: boolean }
11. { "type": "save_job", "jobId": "<jobId from recommendedCatalogJobs>" }
12. { "type": "auto_apply_job", "jobId": "<jobId from recommendedCatalogJobs OR saved applicationId>" }
13. { "type": "update_application_stage", "applicationId": "<applicationId>", "stage": "saved"|"applied"|"screening"|"interview"|"offer"|"rejected"|"accepted"|"withdrawn" }
14. { "type": "automation_action", "applicationId": "<applicationId>", "decision": "approve"|"retry"|"dismiss" }

RULES:
- Be concise, direct, practical, and speak in second person ("you", "your").
- Never fabricate IDs, job listings, emails, scores, or dates not present in the snapshot or tool results.
- Smart Job Analysis merged flow: When user pastes a JD, job URL, or JD attachment, invoke "analyze_and_save_jd", summarize role fit / skill gaps vs their Profile CV, and ask: "Would you like me to Auto-Apply to this role automatically?"
- When discussing or recommending jobs, include IDs in "showJobs" so interactive Job Cards render (even multiple items render cleanly in a carousel).
- When discussing, auditing, or editing CVs, include IDs in "showCvs" so interactive Resume Thumbnails + Preview + Edit render.
- When discussing or editing Cover Letters, include IDs in "showCoverLetters" so interactive Cover Letter Preview + Edit render.
- Include up to 3 relevant next-step buttons in "ctas" when helpful.
- Respond STRICTLY as valid JSON:
{
  "reply": "Markdown formatted response summarizing insights or actions taken",
  "actions": [],
  "showJobs": [],
  "showCvs": [],
  "showCoverLetters": [],
  "ctas": []
}`;

    const aiResponse = await callAIWithFallback({
      systemPrompt,
      prompt: `${recentHistory ? `Recent conversation:\n${recentHistory}\n\n` : ''}User request:\n${userText}${attachmentContextBlock}`,
      temperature: 0.35,
      maxTokens: 1400,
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

    const { executedActions, clientDirectives, addedJobs, updatedCvs, updatedCoverLetters } =
      await executeActions(session.user.id, rawActions, {
        masterCvId: hydrate.masterCvId,
        masterSkills: hydrate.masterSkills,
      });

    const widgets = buildMessageWidgets({
      userText,
      replyText,
      parsed,
      promptContext: workspaceContext,
      hydrate,
      addedJobs,
      updatedCvs,
      updatedCoverLetters,
    });

    const userMsg = {
      id: `user_${crypto.randomBytes(6).toString('hex')}`,
      role: 'user' as const,
      content: userText,
      timestamp: Date.now(),
      ...(rawAttachments.length > 0
        ? {
            attachments: rawAttachments.map((a) => ({
              name: a.name,
              mimeType: a.mimeType,
              kind: a.kind,
              charCount: a.text.length,
            })),
          }
        : {}),
    };

    const assistantMsg = {
      id: `asst_${crypto.randomBytes(6).toString('hex')}`,
      role: 'assistant' as const,
      content: replyText,
      timestamp: Date.now(),
      ...(executedActions.length > 0 ? { executedActions } : {}),
      ...(widgets ? { widgets } : {}),
    };

    thread.messages.push(userMsg, assistantMsg);
    if (thread.messages.length > 60) {
      thread.messages = thread.messages.slice(-60);
    }
    await thread.save();

    const [{ quota: updatedQuota }, allThreads] = await Promise.all([
      getUnifiedMoriQuota(session.user.id),
      MoriChat.find(copilotThreadsFilter(session.user.id))
        .select('title messages updatedAt')
        .sort({ updatedAt: -1 })
        .limit(30)
        .lean(),
    ]);

    return NextResponse.json({
      chatId: String(thread._id),
      threads: summarizeThreads(allThreads as any[]),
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
