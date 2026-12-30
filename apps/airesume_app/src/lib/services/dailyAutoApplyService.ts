import { ObjectId } from 'mongodb';
import { getConnection } from '@/lib/database';
import { getDb } from '@/lib/db';
import JobSearchProfile, { type IJobSearchProfileDocument } from '@/models/JobSearchProfile';
import User from '@/models/User';
import CV from '@/models/CV';
import JobApplication from '@/models/JobApplication';
import ApplicationQueue from '@/models/ApplicationQueue';
import AutoApplyReservation from '@/models/AutoApplyReservation';
import { getPortalConnectionModel } from '@/models/PortalConnection';
import ActivityLog from '@/models/ActivityLog';
import { AutoApplyQuotaService } from '@/lib/services/autoApplyQuotaService';
import { makeApplicationDecision } from '@/lib/decision/engine';
import { buildDiscoverFeedPage } from '@/lib/jobs/discoverFeed';
import { PLAYWRIGHT_AUTOMATABLE_ATS, detectAtsFromUrl } from '@/lib/jobs/autoApplySupport';
import { extractCandidateProfile } from '@/matching/candidateProfileExtractor';
import { getOrComputeProfile, type NormalizedUserProfile } from '@/lib/search/userProfileCache';
import { masterCVFilter } from '@/lib/cv/master-cv';
import { mixedIdFilter } from '@/lib/utils/mixed-id';
import { sanitizeJobApplicationSource } from '@/lib/jobs/jobApplicationSource';
import { enqueueCommunicationEmailIntent } from '@/lib/worker-email-client';
import { getCronSecrets } from '@/lib/auth/cronAuth';
import { getWorkerHealthUrl } from '@/lib/worker-health';
import type { ATSType } from '@/types/automation-schema';
import {
  evaluateScheduleWindow,
  type EvaluatedSchedule,
} from '@/lib/services/dailyAutoApplySchedule';

export { evaluateScheduleWindow, type EvaluatedSchedule };

export interface DailyAutoApplyRunSummary {
  usersEvaluated: number;
  usersInWindow: number;
  jobsQueued: number;
  reportsSent: number;
  skippedNoPlan: number;
  skippedPaused: number;
  errors: string[];
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeUrlKey(url?: string | null): string {
  return (url || '')
    .trim()
    .toLowerCase()
    .replace(/#.*$/, '')
    .replace(/\/+$/, '');
}

function companyTitleKey(company?: string, title?: string): string {
  const c = (company || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const t = (title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return `${c}___${t}`;
}

async function nudgeApplicationWorker(): Promise<void> {
  const workerUrl = getWorkerHealthUrl();
  const secret = getCronSecrets()[0];
  if (!workerUrl || !secret) return;
  try {
    await fetch(`${workerUrl}/trigger/auto-apply`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Non-fatal: the worker polls ApplicationQueue on its own cadence as well.
  }
}

class DailyAutoApplyService {
  /**
   * Run one tick of the scheduled Daily Job Application cron:
   * - Applies within each Focused user's configured time window & daily cap
   * - Counts strictly from each user's Auto-Apply quota via AutoApplyQuotaService
   * - Sends one daily metrics report email after each window completes
   */
  async runDailyAutoApplyTick(): Promise<DailyAutoApplyRunSummary> {
    await getConnection();
    const db = await getDb();
    const now = new Date();

    const summary: DailyAutoApplyRunSummary = {
      usersEvaluated: 0,
      usersInWindow: 0,
      jobsQueued: 0,
      reportsSent: 0,
      skippedNoPlan: 0,
      skippedPaused: 0,
      errors: [],
    };

    const profiles = (await JobSearchProfile.find({
      'dailyAutoApply.enabled': true,
    }).lean()) as unknown as IJobSearchProfileDocument[];

    for (const profile of profiles) {
      const userId = String(profile.userId);
      summary.usersEvaluated++;

      try {
        const user = (await User.findById(userId)
          .select('email firstName lastName subscription settings naukriIntegration indeedIntegration')
          .lean()) as any;
        if (!user) continue;

        const plan = AutoApplyQuotaService.resolvePlan(user);
        if (plan !== 'focused') {
          summary.skippedNoPlan++;
          // User is no longer on Focused — keep state honest and pause daily cron
          await JobSearchProfile.updateOne(
            { _id: (profile as any)._id },
            { $set: { 'dailyAutoApply.enabled': false } }
          );
          continue;
        }

        if (!profile.autoApplyEnabled) {
          summary.skippedPaused++;
          continue;
        }

        const daily = profile.dailyAutoApply || {
          enabled: false,
          dailyLimit: 10,
          windowStart: '09:00',
          windowEnd: '18:00',
          timezone: 'UTC',
          emailReportEnabled: true,
        };

        const schedule = evaluateScheduleWindow(
          daily.windowStart,
          daily.windowEnd,
          daily.timezone,
          now
        );

        // 1. Inside active time window -> pace & enqueue matching jobs
        if (schedule.inWindow) {
          summary.usersInWindow++;
          const queued = await this.enqueueForUserInWindow(db, user, profile, daily, schedule, now);
          summary.jobsQueued += queued;
        }

        // 2. After window closes (or prior unreported window) -> send daily metrics email
        const reportDateKey = schedule.afterWindow
          ? schedule.windowDateKey
          : daily.lastRunDate && daily.lastRunDate !== schedule.windowDateKey
            ? daily.lastRunDate
            : null;

        if (
          reportDateKey &&
          daily.emailReportEnabled !== false &&
          daily.lastReportDate !== reportDateKey &&
          user.email
        ) {
          const claimed = await JobSearchProfile.findOneAndUpdate(
            {
              _id: (profile as any)._id,
              'dailyAutoApply.lastReportDate': { $ne: reportDateKey },
            },
            {
              $set: {
                'dailyAutoApply.lastReportDate': reportDateKey,
                'dailyAutoApply.lastReportSentAt': now,
              },
            },
            { new: true }
          );

          if (claimed) {
            const reportSince = schedule.afterWindow
              ? schedule.windowStartUtc
              : new Date(now.getTime() - 24 * 60 * 60 * 1000);
            const sent = await this.sendDailyMetricsReport(
              user,
              profile,
              reportDateKey,
              schedule.localDateLabel,
              reportSince,
              now
            );
            if (sent) {
              summary.reportsSent++;
            } else {
              // Allow retry on next cron tick if SMTP delivery failed
              await JobSearchProfile.updateOne(
                { _id: (profile as any)._id, 'dailyAutoApply.lastReportDate': reportDateKey },
                { $unset: { 'dailyAutoApply.lastReportDate': 1 } }
              );
            }
          }
        }
      } catch (err: any) {
        summary.errors.push(`User ${userId}: ${err?.message || 'unknown error'}`);
      }
    }

    if (summary.jobsQueued > 0) {
      await nudgeApplicationWorker();
    }

    return summary;
  }

  private async enqueueForUserInWindow(
    db: any,
    user: any,
    profile: IJobSearchProfileDocument,
    daily: NonNullable<IJobSearchProfileDocument['dailyAutoApply']>,
    schedule: EvaluatedSchedule,
    now: Date
  ): Promise<number> {
    const userId = String(user._id);

    // Candidate must have a verified Master/source CV before automated applications can run
    const hasCv =
      (await CV.exists({ userId: mixedIdFilter(userId), ...masterCVFilter() })) ||
      (await CV.exists({ userId: mixedIdFilter(userId) }));
    if (!hasCv) return 0;

    const quota = await AutoApplyQuotaService.checkQuota(userId);
    if (!quota.allowed) return 0;

    const planRemaining = quota.remaining === null ? 50 : Math.max(0, quota.remaining);
    if (planRemaining <= 0) return 0;

    const configuredCap = Math.max(1, Math.min(50, Math.round(daily.dailyLimit || 10)));
    const activeReservationsInWindow = await AutoApplyReservation.countDocuments({
      userId,
      createdAt: { $gte: schedule.windowStartUtc },
      status: { $in: ['reserved', 'consumed'] },
    });

    const capRemaining = Math.max(0, configuredCap - activeReservationsInWindow);
    const availableToday = Math.min(planRemaining, capRemaining);
    if (availableToday <= 0) return 0;

    // Pacing across the user's window; drain remaining budget in the last 20 minutes
    const progressRatio = Math.min(1, Math.max(0.05, schedule.elapsedMins / schedule.totalWindowMins));
    const targetByNow =
      schedule.remainingWindowMins <= 20
        ? configuredCap
        : Math.max(1, Math.ceil(configuredCap * progressRatio));
    const neededNow = Math.max(0, targetByNow - activeReservationsInWindow);
    const batchTarget = Math.min(availableToday, neededNow, 5);
    if (batchTarget <= 0) return 0;

    // Check connected portal availability for Naukri / Indeed so we only auto-apply with active sessions
    const PortalConnection = await getPortalConnectionModel();
    const portalRecords = await PortalConnection.find({
      userId: mixedIdFilter(userId),
      provider: { $in: ['naukri', 'indeed'] },
      status: 'connected',
    })
      .select('provider encryptedSessionState')
      .lean();

    const activePortals = new Set<string>();
    for (const r of portalRecords as any[]) {
      if (r.encryptedSessionState) activePortals.add(r.provider);
    }
    if (user?.naukriIntegration?.sessionStatus === 'active' && user?.naukriIntegration?.encryptedCookieJar) {
      activePortals.add('naukri');
    }
    if (user?.indeedIntegration?.sessionStatus === 'active' && user?.indeedIntegration?.encryptedCookieJar) {
      activePortals.add('indeed');
    }

    // Build personalized profile & existing job exclusions
    let candidateProfile: any = null;
    const normalizedProfile: NormalizedUserProfile = await getOrComputeProfile(userId, async () => {
      candidateProfile = await extractCandidateProfile(db, userId);
      if (candidateProfile) {
        return {
          userId,
          targetRoles: candidateProfile.targetRoles,
          roleFamilies: candidateProfile.roleFamilies,
          skills: candidateProfile.skills,
          seniority: candidateProfile.experienceLevel,
          experienceYears: candidateProfile.experienceYears,
          locations: candidateProfile.targetLocations,
          remoteOnly: candidateProfile.hardConstraints.remoteOnly,
          workplacePreference: candidateProfile.workplacePreference,
          minSalary: candidateProfile.minSalary,
          salaryCurrency: candidateProfile.salaryCurrency,
          industries: candidateProfile.preferredIndustries,
          availability: '',
          hardConstraints: candidateProfile.hardConstraints,
          softPreferences: candidateProfile.softPreferences,
          computedAt: new Date(),
        };
      }
      return {
        userId,
        targetRoles: profile.targetRoles || [],
        roleFamilies: [],
        skills: [],
        seniority: '',
        experienceYears: profile.experienceYears || 2,
        locations: profile.locations || [],
        remoteOnly: Boolean(profile.remoteOnly),
        workplacePreference: 'any',
        minSalary: profile.minSalary || 0,
        salaryCurrency: profile.salaryCurrency || 'USD',
        industries: [],
        availability: '',
        hardConstraints: {
          remoteOnly: Boolean(profile.remoteOnly),
          minSalary: profile.minSalary || 0,
          locations: profile.locations || [],
          visaRequired: false,
        },
        softPreferences: {
          preferredIndustries: [],
          preferredCompanySizes: [],
          preferredWorkplace: 'any',
        },
        computedAt: new Date(),
      };
    });

    const existingApps = await JobApplication.find({ userId: mixedIdFilter(userId) })
      .select('jobId jobUrl company jobTitle')
      .lean();
    const excludeJobIds = new Set<string>();
    const existingUrls = new Set<string>();
    const existingCompanyTitles = new Set<string>();

    for (const app of existingApps as any[]) {
      if (app.jobId) excludeJobIds.add(String(app.jobId));
      const u = normalizeUrlKey(app.jobUrl);
      if (u) existingUrls.add(u);
      existingCompanyTitles.add(companyTitleKey(app.company, app.jobTitle));
    }

    const enabledPortalSet = new Set(
      (profile.enabledPortals && profile.enabledPortals.length > 0
        ? profile.enabledPortals
        : PLAYWRIGHT_AUTOMATABLE_ATS) as string[]
    );

    const feed = await buildDiscoverFeedPage({
      db,
      userId,
      profile: normalizedProfile,
      excludeJobIds,
      page: 1,
      limit: 30,
      unpersonalized: false,
      searchQuery: '',
      keywords: [],
      remoteOnly: Boolean(profile.remoteOnly || normalizedProfile.hardConstraints?.remoteOnly),
      countries: [],
      companies: [],
      locations: [],
      sources: [],
      atsTypes: [...PLAYWRIGHT_AUTOMATABLE_ATS],
      workplaceTypes: profile.workplaceTypes || [],
      roles: [],
      jobTypes: [],
      experienceLevels: [],
      datePosted: '14d',
      sponsorsVisa: false,
      easyApplyOnly: true,
      matchScoreMin: 55,
      matchScoreMax: 100,
      sortBy: 'matchScore',
      sortOrder: 'desc',
    });

    let queuedCount = 0;

    for (const job of feed.jobs) {
      if (queuedCount >= batchTarget) break;

      const jobUrl = (job.applyUrl || '').trim();
      if (!jobUrl) continue;

      const urlKey = normalizeUrlKey(jobUrl);
      const ctKey = companyTitleKey(job.company, job.title);
      if (existingUrls.has(urlKey) || existingCompanyTitles.has(ctKey)) continue;

      const rawAts =
        detectAtsFromUrl(jobUrl) ||
        (typeof job.atsType === 'string' ? job.atsType.toLowerCase() : '') ||
        (typeof job.source === 'string' ? job.source.toLowerCase() : '');

      if (!PLAYWRIGHT_AUTOMATABLE_ATS.includes(rawAts as any)) continue;
      if (!enabledPortalSet.has(rawAts)) continue;
      if ((rawAts === 'naukri' || rawAts === 'indeed') && !activePortals.has(rawAts)) continue;

      const resolvedAtsType = rawAts as ATSType;
      const decision = await makeApplicationDecision({
        userId,
        requestedMode: 'auto',
        job: {
          title: job.title,
          company: job.company,
          jobUrl,
          jobDescription: job.description || '',
          location: job.location,
          salary:
            job.salaryMin || job.salaryMax
              ? {
                  min: job.salaryMin,
                  max: job.salaryMax,
                  currency: job.salaryCurrency || 'USD',
                  period: 'yearly',
                }
              : undefined,
          atsType: resolvedAtsType,
        },
      });

      if (decision.mode === 'skip') continue;

      const jobIdStr = String(job._id || job.id || '');
      const operationId = `daily_aa_${userId}_${jobIdStr}_${schedule.windowDateKey}`;
      const reservation = await AutoApplyQuotaService.reserve(userId, operationId, {
        jobId: jobIdStr,
      });

      if (!reservation.success || !reservation.reservationId) {
        // Quota exhausted or limit hit — stop enqueueing for today
        break;
      }

      try {
        const userObjId = ObjectId.isValid(userId) ? new ObjectId(userId) : userId;
        const jobApp = await JobApplication.create({
          userId: userObjId,
          jobId: jobIdStr,
          jobTitle: job.title,
          company: job.company,
          jobUrl,
          jobDescription: job.description || '',
          location: job.location || 'Remote',
          source: sanitizeJobApplicationSource(job.source || resolvedAtsType),
          atsType: resolvedAtsType,
          status: 'created',
          currentStage: 'saved',
          internalStatus: 'queued',
          applicationMethod: 'auto',
          automationEnabled: true,
          priority: 'medium',
          matchScore: decision.matchScore ?? job.matchScore,
          salary:
            job.salaryMin || job.salaryMax
              ? {
                  min: job.salaryMin,
                  max: job.salaryMax,
                  currency: job.salaryCurrency || '$',
                  period: 'yearly',
                }
              : undefined,
          stageHistory: [
            {
              stage: 'saved',
              internalStatus: 'queued',
              changedAt: new Date(),
              reason: `Scheduled by Daily Job Application (${schedule.windowDateKey})`,
              source: 'daily_auto_apply',
            },
          ],
        });

        const idempotencyKey = `daily_${userId}_${jobApp._id}_${schedule.windowDateKey}`;
        const queueItem = await ApplicationQueue.create({
          applicationId: jobApp._id,
          userId,
          jobId: jobIdStr || jobApp._id.toString(),
          status: 'queued',
          mode: decision.mode,
          priority: 80,
          scheduledAt: new Date(Date.now() + queuedCount * 15_000),
          idempotencyKey,
          reservationId: reservation.reservationId,
        } as any);

        await AutoApplyQuotaService.linkReservation(reservation.reservationId, {
          applicationId: jobApp._id.toString(),
          queueItemId: queueItem._id.toString(),
        });

        existingUrls.add(urlKey);
        existingCompanyTitles.add(ctKey);
        queuedCount++;
      } catch (enqueueErr: any) {
        await AutoApplyQuotaService.releaseReservation(
          reservation.reservationId,
          `daily_enqueue_failed: ${enqueueErr?.message || 'error'}`
        );
      }
    }

    await JobSearchProfile.updateOne(
      { _id: (profile as any)._id },
      {
        $set: {
          'dailyAutoApply.lastRunDate': schedule.windowDateKey,
          'dailyAutoApply.lastRunAt': now,
        },
      }
    );

    return queuedCount;
  }

  private async sendDailyMetricsReport(
    user: any,
    profile: IJobSearchProfileDocument,
    reportDateKey: string,
    localDateLabel: string,
    sinceDate: Date,
    now: Date
  ): Promise<boolean> {
    const userId = String(user._id);
    const userFilter = mixedIdFilter(userId);
    const windowApps = (await JobApplication.find({
      userId: userFilter,
      createdAt: { $gte: sinceDate, $lte: now },
      applicationMethod: 'auto',
    })
      .select('_id jobTitle company status internalStatus atsType createdAt appliedAt')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean()) as any[];

    let appliedCount = 0;
    let needsActionCount = 0;
    let inProgressCount = 0;
    let failedCount = 0;

    for (const app of windowApps) {
      const s = app.internalStatus || app.status;
      if (app.status === 'applied' || s === 'applied') {
        appliedCount++;
      } else if (
        s === 'action_required' ||
        s === 'review_required' ||
        app.status === 'review_required'
      ) {
        needsActionCount++;
      } else if (s === 'failed' || s === 'automation_failed' || app.status === 'automation_failed') {
        failedCount++;
      } else {
        inProgressCount++;
      }
    }

    const quota = await AutoApplyQuotaService.checkQuota(userId);
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://buildairesume.com').replace(/\/+$/, '');
    const totalProcessed = windowApps.length;
    const subject = `Daily Job Application Report (${localDateLabel}): ${appliedCount} applied, ${totalProcessed} processed`;
    const dailyLimitSet = Math.min(50, profile.dailyAutoApply?.dailyLimit || 10);

    const emailResult = await enqueueCommunicationEmailIntent({
      idempotencyKey: `daily-report:${userId}:${reportDateKey}`,
      category: 'lifecycle',
      sourceType: 'daily_report',
      templateKey: 'daily_summary',
      priority: 2,
      toEmail: user.email,
      userId,
      subjectOverride: subject,
      payload: {
        firstName: user.firstName,
        localDateLabel,
        appliedCount,
        needsActionCount,
        processedCount: totalProcessed,
        quotaUsed: quota.used,
        quotaLimit: quota.limit > 0 ? quota.limit : 50,
        apps: windowApps.slice(0, 8).map((a) => ({
          title: a.jobTitle || 'Role',
          company: a.company || 'Company',
          status: a.internalStatus || a.status || 'Queued',
        })),
        trackerUrl: `${appUrl}/dashboard/jobs?tab=applications`,
      },
    });

    const sent = Boolean(emailResult?.success);

    if (sent) {
      await ActivityLog.create({
        userId: user._id,
        userEmail: user.email,
        action: 'system_email_sent',
        resource: {
          type: 'system_email',
          id: `automation:daily_auto_apply_report:${reportDateKey}`,
          name: subject,
        },
        details: {
          reportDateKey,
          appliedCount,
          needsActionCount,
          inProgressCount,
          failedCount,
          totalProcessed,
          quotaUsed: quota.used,
          quotaLimit: quota.limit,
        },
        timestamp: new Date(),
      }).catch(() => {});
    }

    return sent;
  }
}

export const dailyAutoApplyService = new DailyAutoApplyService();
export default dailyAutoApplyService;
