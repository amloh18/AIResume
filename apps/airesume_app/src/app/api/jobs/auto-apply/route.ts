import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/utils/auth-helpers-api';
import { getConnection } from '@/lib/database';
import { sanitizeJobApplicationSource } from '@/lib/jobs/jobApplicationSource';
import {
  detectAtsFromUrl,
  normalizeJobCompany,
  normalizeJobLocation,
  normalizeJobTitle,
  resolveApplyUrl,
} from '@/lib/jobs/autoApplySupport';
import { AutoApplyQuotaService } from '@/lib/services/autoApplyQuotaService';
import type { ATSType } from '@/types/automation-schema';
import { log } from '@/lib/structured-logger';
import { toUserFacingMessage } from '@/lib/utils/user-facing-error';
import {
  CORRELATION_HEADER,
  getCorrelationId,
  resolveCorrelationId,
  runWithCorrelation,
} from '@/lib/observability/correlation';
import {
  normalizeAnswerBankArray,
  persistQuestionAnswers,
} from '@/lib/jobs/extensionAnswerBank';
import {
  generateExtensionQuestionAnswers,
  normalizeExtensionQuestions,
} from '@/lib/jobs/extensionAnswerQuestions';

/**
 * POST /api/jobs/auto-apply
 * ENQUEUE-ONLY endpoint. Creates/updates JobApplication + ApplicationQueue item.
 * The applicationWorker processes items in the background.
 *
 * Uses the unified AutoApplyQuotaService for atomic quota reservation.
 * Each request creates a reservation with a unique operationId for idempotency.
 */
export async function POST(request: NextRequest) {
  /*
    Correlation: one id for the whole enqueue, echoed on the response and persisted on the queue
    document, so the worker run that eventually submits this application can be joined back to this
    request. The handler body is unchanged — only the ambient context around it is new.
  */
  const correlationId = resolveCorrelationId(request.headers.get(CORRELATION_HEADER));
  const response = await runWithCorrelation({ correlationId }, () => enqueueAutoApply(request));
  response.headers.set(CORRELATION_HEADER, correlationId);
  return response;
}

async function enqueueAutoApply(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request);
    if (!auth || !auth.userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const {
      jobId,
      title: rawTitle,
      company: rawCompany,
      jobUrl,
      description: rawDescription,
      location: rawLocation,
      salary,
      atsType,
      source,
      screeningQuestions = [],
      screeningAnswers = [],
      mode: requestedMode,
    } = body;

    let title = normalizeJobTitle(rawTitle);
    let company = normalizeJobCompany(rawCompany);
    let location = normalizeJobLocation(rawLocation);
    const description = typeof rawDescription === 'string' ? rawDescription : '';

    /*
      Routing is derived from the apply URL, not from the discovery source.

      `atsType` arrives from the client meaning *where the job was found* (adzuna, jobspy, remoteok…).
      The worker (`processApplication`) and `UnifiedApplyService` read the same field meaning *where
      the form is*. Those are not the same thing: a job discovered through an aggregator whose
      `applyUrl` is an ordinary Greenhouse board was parked as "not automatable" and could never
      auto-apply. The URL is the only evidence describing the submission target, so it wins; the
      client-supplied value is the fallback. See SB-03 in `server_bugs.md`.
    */
    const validAtsTypes: ATSType[] = [
      'greenhouse',
      'lever',
      'workable',
      'personio',
      'recruitee',
      'bamboohr',
      'smartrecruiters',
      'icims',
      'naukri',
      'indeed',
      'adzuna',
      'ashby',
      'workday',
      'unknown',
    ];

    await getConnection();

    /*
      …and the URL itself is resolved from the listing, not from the request body (SB-20).
      ...
    */
    const listing = await findListingForApply(jobId);
    if (!title) title = normalizeJobTitle(listing?.title);
    if (!company) company = normalizeJobCompany(listing?.company);
    if (!location) location = normalizeJobLocation(listing?.location);

    if (!title || !company) {
      return NextResponse.json(
        { error: 'Job title and company are required' },
        { status: 400 }
      );
    }

    const resolvedJobUrl = resolveApplyUrl(listing) || (typeof jobUrl === 'string' ? jobUrl.trim() : '');
    const listingSourcePrimary =
      listing?.source && typeof listing.source === 'object'
        ? (listing.source as { primary?: unknown }).primary
        : undefined;
    const listingAtsHint =
      typeof listing?.atsType === 'string' && validAtsTypes.includes(listing.atsType as ATSType)
        ? (listing.atsType as ATSType)
        : typeof listingSourcePrimary === 'string' && validAtsTypes.includes(listingSourcePrimary as ATSType)
          ? (listingSourcePrimary as ATSType)
          : undefined;

    const resolvedAtsType: ATSType =
      detectAtsFromUrl(resolvedJobUrl) ??
      listingAtsHint ??
      (validAtsTypes.includes(atsType) ? atsType : 'unknown');

    // Generate operationId for idempotency (deterministic from request data)
    const operationId = `aa_${auth.userId}_${jobId || title}_${Date.now()}`;

    // Atomic quota reservation using the unified AutoApplyQuotaService
    const reservation = await AutoApplyQuotaService.reserve(auth.userId, operationId, {
      jobId,
    });

    if (!reservation.success) {
      const quota = await AutoApplyQuotaService.checkQuota(auth.userId);
      const isLifetimeReached = quota.plan === 'free' && (quota.lifetimeUsed ?? 0) >= (quota.lifetimeLimit ?? 10);
      const code = isLifetimeReached ? 'AUTO_APPLY_LIFETIME_REACHED' : 'AUTO_APPLY_LIMIT_REACHED';
      const message = reservation.error || quota.reason || 'Auto-Apply quota exhausted';

      return NextResponse.json(
        {
          code,
          error: message,
          message,
          plan: quota.plan,
          usage: {
            used: quota.used,
            reserved: quota.reserved,
            limit: quota.limit,
            remaining: quota.remaining,
          },
          resetAt: quota.resetAt,
          lifetimeUsed: quota.lifetimeUsed,
          lifetimeLimit: quota.lifetimeLimit,
          recommendation: null,
          fallbackUrl: jobUrl || '',
        },
        { status: 403 }
      );
    }

    // Check per-source daily limits
    const User = (await import('@/models/User')).default;
    const user = await User.findById(auth.userId);
    const sourceName = source || resolvedAtsType;
    let sourceDailyLimit = 25;
    if (sourceName === 'naukri' && (user as any)?.naukriIntegration?.preferences?.dailyLimit) {
      sourceDailyLimit = (user as any).naukriIntegration.preferences.dailyLimit;
    } else if (sourceName === 'indeed' && (user as any)?.indeedIntegration?.preferences?.dailyLimit) {
      sourceDailyLimit = (user as any).indeedIntegration.preferences.dailyLimit;
    }

    const today = new Date().toISOString().split('T')[0];
    const todayStart = new Date(today + 'T00:00:00Z');
    const JobApplication = (await import('@/models/JobApplication')).default;
    const todayCount = await JobApplication.countDocuments({
      userId: auth.userId,
      source: sourceName,
      applicationDate: { $gte: todayStart },
    });

    if (todayCount >= sourceDailyLimit) {
      // The slot reserved above is only a hold — nothing was generated, so give it back.
      await AutoApplyQuotaService.releaseReservation(
        reservation.reservationId!,
        'source_daily_limit_reached'
      );
      return NextResponse.json(
        {
          error: `Daily limit for ${sourceName} reached (${sourceDailyLimit}/${sourceDailyLimit}). Try again tomorrow.`,
          limitInfo: { source: sourceName, dailyLimit: sourceDailyLimit, used: todayCount },
        },
        { status: 429 }
      );
    }

    const sanitizedSource = sanitizeJobApplicationSource(source || resolvedAtsType);

    // ── Decision Engine: evaluate before enqueuing ───────────────────
    const { makeApplicationDecision } = await import('@/lib/decision/engine');
    const decision = await makeApplicationDecision({
      userId: auth.userId,
      applicationId: jobId && typeof jobId === 'string' ? jobId : undefined,
      // An explicit `mode: 'auto'` in the body is the user's own approval (the "Approve & submit"
      // action on a staged application). The engine treats it as an override, which is what lets a
      // `review`-mode item be re-queued for real submission after the user has looked at it.
      requestedMode:
        requestedMode === 'auto' || requestedMode === 'manual' ? requestedMode : undefined,
      job: {
        title,
        company,
        jobUrl: resolvedJobUrl,
        jobDescription: description,
        location,
        salary,
        atsType: resolvedAtsType,
      },
    });

    if (decision.mode === 'skip') {
      // No documents will be tailored for a skipped application, so the hold must not survive.
      // Charging here was the old behaviour and it burned a slot per skipped job.
      await AutoApplyQuotaService.releaseReservation(
        reservation.reservationId!,
        `decision_skip: ${decision.reason || 'not automatable'}`
      );
      return NextResponse.json({
        success: false,
        status: 'skipped',
        message: decision.reason,
        warnings: decision.warnings,
      }, { status: 200 });
    }

    // ── Find or Create JobApplication ────────────────────────────────
    let userObjId: any = auth.userId;
    try {
      const mongoose = await import('mongoose');
      if (mongoose.default.Types.ObjectId.isValid(auth.userId)) {
        userObjId = new mongoose.default.Types.ObjectId(auth.userId);
      }
    } catch { /* use string */ }

    let jobApp;
    if (jobId) {
      try {
        const mongoose = await import('mongoose');
        if (mongoose.default.Types.ObjectId.isValid(jobId)) {
          jobApp = await JobApplication.findOne({
            _id: jobId,
            $or: [{ userId: userObjId }, { userId: String(auth.userId) }],
          });
        }
      } catch { /* fallback to title query */ }
    }

    if (!jobApp) {
      jobApp = await JobApplication.findOne({
        $or: [{ userId: userObjId }, { userId: String(auth.userId) }],
        company: { $regex: new RegExp(`^${company.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
        jobTitle: { $regex: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
      });
    }

    if (jobApp) {

      /*
        Repair an application that was enqueued before SB-20.

        An existing row may carry an empty `jobUrl` and `atsType: 'unknown'` — which is precisely what
        the bug wrote. The worker navigates to `jobApplication.jobUrl` (`processApplication:176`), so
        without this backfill the fix would only ever help applications created *after* it shipped,
        and the rows already parked as `unknown` would stay parked.

        Both fields are only ever filled in, never overwritten: a URL we already had is not replaced,
        and an ATS we already resolved is not downgraded to `unknown`.
      */
      const repairs: { jobUrl?: string; atsType?: ATSType } = {};
      if (!jobApp.jobUrl && resolvedJobUrl) repairs.jobUrl = resolvedJobUrl;
      if (jobApp.atsType === 'unknown' && resolvedAtsType !== 'unknown') repairs.atsType = resolvedAtsType;

      if (Object.keys(repairs).length > 0) {
        await JobApplication.findByIdAndUpdate(jobApp._id, { $set: repairs });
        if (repairs.jobUrl) jobApp.jobUrl = repairs.jobUrl;
        if (repairs.atsType) jobApp.atsType = repairs.atsType;
      }
    } else {
      jobApp = await JobApplication.create({
        userId: userObjId,
        jobId: jobId || `job_${Date.now()}`,
        jobTitle: title,
        company,
        jobUrl: resolvedJobUrl,
        jobDescription: description || '',
        location: location || 'Remote',
        source: sanitizedSource,
        atsType: resolvedAtsType,
        status: 'created',
        currentStage: 'saved',
        internalStatus: 'saved',
        applicationMethod: 'auto',
        automationEnabled: true,
        priority: 'high',
        salary: salary || undefined,
        matchScore: decision.matchScore,
        stageHistory: [{
          stage: 'saved',
          internalStatus: 'saved',
          changedAt: new Date(),
          reason: 'Enqueued for auto-apply',
          source: 'automation',
        }],
      });
    }

    // Save any screening question-answers supplied or generated during auto-apply
    // so they appear in the Journey Sidebar Answer Bank and User.answerBank.
    try {
      const providedAnswers = Array.isArray(screeningAnswers)
        ? screeningAnswers
            .filter((sa: any) => typeof sa?.question === 'string' && typeof sa?.answer === 'string' && sa.answer.trim())
            .map((sa: any) => ({
              question: sa.question.trim(),
              answer: sa.answer.trim(),
              source: 'auto_apply' as const,
              confidence: typeof sa.confidence === 'number' ? sa.confidence : undefined,
            }))
        : [];

      const generatedFromQuestions: Array<{
        question: string;
        answer: string;
        source: 'auto_apply';
        confidence?: number;
      }> = [];

      if (Array.isArray(screeningQuestions) && screeningQuestions.length > 0) {
        const userBank = normalizeAnswerBankArray((user as any)?.answerBank);
        const bankByQuestion = new Map(userBank.map((e) => [e.question.toLowerCase(), e.answer]));
        const normalizedQs = normalizeExtensionQuestions(
          screeningQuestions.map((q: any, idx: number) =>
            typeof q === 'string'
              ? { fieldId: `q_${idx}`, label: q }
              : { fieldId: q?.fieldId || q?.id || `q_${idx}`, label: q?.label || q?.question || '', ...q }
          )
        );

        const missingQs = [];
        for (const q of normalizedQs) {
          const existing = bankByQuestion.get(q.label.toLowerCase());
          if (existing) {
            generatedFromQuestions.push({
              question: q.label,
              answer: existing,
              source: 'auto_apply',
              confidence: 1,
            });
          } else {
            missingQs.push(q);
          }
        }

        if (missingQs.length > 0) {
          try {
            const aiAnswers = await generateExtensionQuestionAnswers(
              auth.userId,
              missingQs,
              { title, company, location, description, url: resolvedJobUrl },
              userBank
            );
            const labelById = new Map(missingQs.map((q) => [q.fieldId, q.label]));
            for (const ans of aiAnswers) {
              const qLabel = labelById.get(ans.fieldId);
              if (qLabel && ans.answer) {
                generatedFromQuestions.push({
                  question: qLabel,
                  answer: ans.answer,
                  source: 'auto_apply',
                  confidence: ans.confidence,
                });
              }
            }
          } catch {
            // Non-fatal: enqueue must proceed even if AI generation is unavailable
          }
        }
      }

      const combinedAnswers = [...providedAnswers, ...generatedFromQuestions];
      if (combinedAnswers.length > 0) {
        await persistQuestionAnswers({
          userId: auth.userId,
          entries: combinedAnswers,
          source: 'auto_apply',
          applicationId: jobApp._id.toString(),
          jobTitle: title,
          company,
        });
      }
    } catch (ansErr) {
      console.warn('Auto-apply AnswerBank persistence warning:', ansErr);
    }

    /*
      One submission per job.

      Nothing here stopped a re-apply: a row that had already been submitted was looked up,
      its URL/ATS repaired, and enqueued again — so the same job could be sent to the same
      employer repeatedly, each run spending tailoring work. The queue dedupe below only
      covers items that are still in flight.
    */
    const alreadySubmitted =
      jobApp.status === 'applied' ||
      jobApp.internalStatus === 'applied' ||
      jobApp.currentStage === 'applied' ||
      jobApp.currentStage === 'interview' ||
      jobApp.status === 'interview';

    // Check if tailored documents already exist for this application so we can meter immediately.
    const { ApplicationJourney } = await import('@/models');
    const existingJourneyWithDocs = await ApplicationJourney.findOne({
      jobId: jobApp._id.toString(),
      $or: [{ cvId: { $exists: true, $ne: null } }, { coverLetterId: { $exists: true, $ne: null } }],
    })
      .select('_id cvId coverLetterId')
      .lean() as any;
    const hasExistingDocs = Boolean(
      existingJourneyWithDocs?.cvId ||
      existingJourneyWithDocs?.coverLetterId ||
      (jobApp as any).cvId ||
      (jobApp as any).coverLetterId
    );

    if (alreadySubmitted) {
      if (hasExistingDocs) {
        await AutoApplyQuotaService.consumeForApplication(auth.userId, {
          applicationId: jobApp._id.toString(),
          journeyId: existingJourneyWithDocs?._id ? String(existingJourneyWithDocs._id) : undefined,
        }).catch(() => {});
      }
      await AutoApplyQuotaService.releaseReservation(
        reservation.reservationId!,
        'already_applied'
      );

      return NextResponse.json({
        success: true,
        status: 'already_applied',
        applicationId: jobApp._id.toString(),
        mode: decision.mode,
        matchScore: decision.matchScore,
        message: 'You have already applied to this job. Open the tracker to see its status.',
      }, { status: 200 });
    }

    // ── Enqueue into ApplicationQueue ────────────────────────────────
    const ApplicationQueue = (await import('@/models/ApplicationQueue')).default;

    /**
     * Deduplicate before enqueueing.
     *
     * The previous key was `${userId}_${jobApp._id}_${Date.now()}`. Because
     * `Date.now()` makes every call unique, the unique index on
     * `idempotencyKey` never deduped anything, so each repeated click enqueued
     * another row and the user saw the "application submitted" notification
     * several times for one job.
     *
     * Two layers now: an explicit active-queue lookup (the common case — a
     * double-click), and a coarse time-bucketed key so two requests that race
     * past each other still collide on the unique index. The bucket is
     * deliberately wide enough to absorb a double-submit but short enough that
     * a genuine re-apply later is still allowed.
     */
    const activeQueueItem = await ApplicationQueue.findOne({
      applicationId: jobApp._id,
      status: { $in: ['queued', 'processing'] },
    }).select('_id status');

    if (activeQueueItem) {
      if (hasExistingDocs) {
        await AutoApplyQuotaService.consumeForApplication(auth.userId, {
          applicationId: jobApp._id.toString(),
          journeyId: existingJourneyWithDocs?._id ? String(existingJourneyWithDocs._id) : undefined,
          queueItemId: activeQueueItem._id.toString(),
        }).catch(() => {});
      }
      // The job is already queued (and holds its own slot) — this request's hold is a duplicate.
      await AutoApplyQuotaService.releaseReservation(
        reservation.reservationId!,
        'already_queued'
      );
      return NextResponse.json({
        success: true,
        status: 'already_queued',
        applicationId: jobApp._id.toString(),
        queueItemId: activeQueueItem._id.toString(),
        mode: decision.mode,
        matchScore: decision.matchScore,
        message: 'This application is already queued for processing',
        warnings: decision.warnings,
      }, { status: 200 });
    }

    const submitBucket = Math.floor(Date.now() / (60 * 1000));
    const idempotencyKey = `${auth.userId}_${jobApp._id}_${submitBucket}`;

    let queueItem;
    let quotaCharged = false;
    let latestUsage = reservation.usage;
    try {
      queueItem = await ApplicationQueue.create({
        applicationId: jobApp._id,
        userId: auth.userId,
        jobId: jobApp.jobId || jobApp._id.toString(),
        status: 'queued',
        // The execution gate travels with the queue item. Priority alone cannot express it: a
        // `manual` decision and a `review` decision both got priority 30, and the worker had no way
        // to tell either apart from an `auto` application that was allowed to run Playwright.
        mode: decision.mode,
        // …and so does the trace id, for the same reason: without it the worker's logs could not be
        // joined to the request (or cron run) that queued this application.
        correlationId: getCorrelationId(),
        priority: decision.mode === 'auto' ? 90 : decision.mode === 'review' ? 60 : 30,
        scheduledAt: new Date(),
        idempotencyKey,
        // Link reservation to queue item
        reservationId: reservation.reservationId,
      } as any);

      /*
        Mirror the enqueue onto the tracker document. Nothing was writing `internalStatus: 'queued'`
        anywhere, so the watchdog's queued-stuck scan could never match a freshly enqueued application
        — an item lost in ApplicationQueue stayed invisible (it just looked `saved`). The worker's own
        `processing` transition overwrites this on claim.
      */
      await JobApplication.findByIdAndUpdate(jobApp._id, { internalStatus: 'queued' });

      // Link the hold to what it pays for; if documents already exist for this job,
      // consume the held slot immediately so quota reflects the created docs without waiting on worker.
      await AutoApplyQuotaService.linkReservation(reservation.reservationId!, {
        applicationId: jobApp._id.toString(),
        journeyId: existingJourneyWithDocs?._id ? String(existingJourneyWithDocs._id) : undefined,
        queueItemId: queueItem._id.toString(),
      });

      if (hasExistingDocs) {
        const consumeRes = await AutoApplyQuotaService.consumeForApplication(auth.userId, {
          applicationId: jobApp._id.toString(),
          journeyId: existingJourneyWithDocs?._id ? String(existingJourneyWithDocs._id) : undefined,
          queueItemId: queueItem._id.toString(),
          reservationId: reservation.reservationId,
        });
        quotaCharged = consumeRes.consumed;
        if (quotaCharged) {
          const refreshed = await AutoApplyQuotaService.getUsage(auth.userId);
          latestUsage = {
            used: refreshed.consumed,
            reserved: refreshed.reserved,
            limit: latestUsage?.limit ?? 10,
            remaining: latestUsage?.remaining ?? null,
          };
        }
      }
    } catch (queueErr: any) {
      // Duplicate key ⇒ a concurrent request won the race and already
      // enqueued this application. That is the desired outcome, not an error.
      if (queueErr?.code === 11000) {
        await AutoApplyQuotaService.releaseReservation(
          reservation.reservationId!,
          'duplicate_queue_item'
        );
        const existing = await ApplicationQueue.findOne({ idempotencyKey }).select('_id');
        return NextResponse.json({
          success: true,
          status: 'already_queued',
          applicationId: jobApp._id.toString(),
          queueItemId: existing?._id?.toString(),
          mode: decision.mode,
          matchScore: decision.matchScore,
          message: 'This application is already queued for processing',
          warnings: decision.warnings,
        }, { status: 200 });
      }
      await AutoApplyQuotaService.releaseReservation(
        reservation.reservationId!,
        `queue_create_failed: ${queueErr?.message || 'unknown error'}`
      );
      throw queueErr;
    }

    return NextResponse.json({
      success: true,
      status: 'queued',
      applicationId: jobApp._id.toString(),
      queueItemId: queueItem._id.toString(),
      operationId,
      reservationId: reservation.reservationId,
      mode: decision.mode,
      matchScore: decision.matchScore,
      riskLevel: decision.risk?.riskLevel,
      message: `Application queued for ${decision.mode} processing`,
      quotaCharged,
      quotaChargedOn: quotaCharged ? 'existing_documents' : 'documents_created',
      warnings: decision.warnings,
      usage: latestUsage,
    }, { status: 200 });

  } catch (error: any) {
    // Full detail stays in the server log; the client only ever sees the
    // sanitized message (infra errors must not surface in the UI).
    log.error('Error enqueueing auto-apply:', error, {
      correlationId: getCorrelationId(),
    });
    return NextResponse.json(
      { error: toUserFacingMessage(error, 'Failed to enqueue application') },
      { status: 500 }
    );
  }
}

/**
 * Load the discover listing an auto-apply request refers to.
 *
 * `jobId` is the `jobs` collection `_id` — the same value `JobApplication.jobId` stores — and it is
 * the only trustworthy description of where the form lives, because the `feashliaa` sync writes the
 * form URL to `source.applicationUrl` rather than `applyUrl` (SB-20).
 *
 * Returns `null` rather than throwing for every "there is no listing" case: a missing or non-ObjectId
 * `jobId`, a deleted listing, or a DB error. All of them are legitimate — manual and
 * browser-extension entries have no listing at all — and the caller falls back to the client value.
 * A routing lookup must never be able to fail the request.
 */
async function findListingForApply(
  jobId: unknown
): Promise<{
  title?: unknown;
  company?: unknown;
  location?: unknown;
  applyUrl?: unknown;
  source?: unknown;
  atsType?: unknown;
} | null> {
  if (typeof jobId !== 'string' || jobId.trim() === '') return null;

  try {
    const mongoose = await import('mongoose');
    if (!mongoose.default.Types.ObjectId.isValid(jobId)) return null;

    const Job = (await import('@/models/Job')).default;
    const listing = await Job.findById(jobId)
      .select('title company location applyUrl source.applicationUrl source.primary atsType')
      .lean();
    return (
      (listing as {
        title?: unknown;
        company?: unknown;
        location?: unknown;
        applyUrl?: unknown;
        source?: unknown;
        atsType?: unknown;
      }) ?? null
    );
  } catch {
    return null;
  }
}
