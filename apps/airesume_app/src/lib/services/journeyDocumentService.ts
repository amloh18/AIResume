import { log } from '@/lib/structured-logger';
import mongoose from 'mongoose';
import { mixedIdFilter } from '@/lib/utils/mixed-id';
import { ApplicationJourney, CV, CoverLetter, JobApplication } from '@/models';
import { callAIWithFallback } from '@/lib/utils/ai-api-helper';
import { UnifiedCVDataStructure } from '@/types/unified-cv-schema';
import creditService from '@/lib/services/creditService';
import { aiCoverLetterService } from '@/lib/services/aiCoverLetterService';
import {
  createCompletedGenerationState,
  createFailedGenerationState,
  createInProgressGenerationState,
  getJourneyGenerationEntitlement,
  serializeExperienceForPrompt
} from '@/lib/utils/journey-generation';
import { formatCoverLetterHeader, formatCoverLetterFooter, mergeCoverLetterContent } from '@/lib/utils/coverLetterUtils';
import { getUserCvTailoringMode } from '@/lib/cv-tailoring/getUserCvTailoringMode';
import {
  buildCoverLetterTailoringPrompt,
  buildCvTailoringPrompt,
  extractAtsKeywords,
  applyDeterministicAtsPass,
  type CvTailoringMode,
  type CvRefinementSeedInput,
} from '@/lib/cv-tailoring/tailoringMode';
import { repairTailoredCv } from '@/lib/cv-tailoring/tailoringRepair';
import { parseJsonObjectLoose } from '@/lib/utils/json-extract';
import { diffCVData } from '@/types/cv-edit-ops';
import {
  enrichAndPersistJobDescription,
  isThinJobDescription,
} from '@/lib/jobs/enrichJobDescription';
import {
  buildGenerationContext,
  summarizeGenerationContext,
  type GenerationContext,
} from '@/lib/job-landing';
import {
  getTemplateById,
  resolveAtsSafeTemplateId,
} from '@/lib/templates/template-utils';
import { reportApplicationProgress } from '@/lib/applications/progress-reporter';
import { masterCVFilter } from '@/lib/cv/master-cv';

export interface CreateJourneyDocumentsOptions {
  /**
   * When true (explicitly confirmed by the user), fall back to copying the
   * user's Profile CV & generating a deterministic cover letter draft if AI
   * tailoring fails. When false/omitted, AI failure stops cleanly and asks the
   * user whether they want to copy their Profile CV instead.
   */
  allowProfileCopyFallback?: boolean;
}

export interface CreateJourneyDocumentsResult {
  success: boolean;
  cvId: string | null;
  coverLetterId: string | null;
  error?: string;
  needsProfileCopyConfirmation?: boolean;
  generationState?: any;
}

function hasUsableCvContent(cvData: any): boolean {
  if (!cvData || typeof cvData !== 'object') return false;
  const basics = cvData.basics || {};
  const hasIdentity = Boolean(
    (typeof basics.name === 'string' && basics.name.trim()) ||
      (typeof basics.email === 'string' && basics.email.trim())
  );
  const hasHistory =
    (Array.isArray(cvData.work) && cvData.work.length > 0) ||
    (Array.isArray(cvData.experience) && cvData.experience.length > 0) ||
    (Array.isArray(cvData.education) && cvData.education.length > 0) ||
    (Array.isArray(cvData.projects) && cvData.projects.length > 0);
  return hasIdentity || hasHistory;
}

function buildDeterministicCoverLetterBody(
  cvData: any,
  jobTitle: string,
  company: string,
  recipientName: string
): string {
  const workList = Array.isArray(cvData?.work)
    ? cvData.work
    : Array.isArray(cvData?.experience)
      ? cvData.experience
      : [];
  const latestRole = workList[0];
  const latestTitle = latestRole?.position || latestRole?.title || cvData?.basics?.label || '';
  const latestCompany = latestRole?.name || latestRole?.company || '';
  const skills = Array.isArray(cvData?.skills)
    ? cvData.skills
        .map((s: any) => (typeof s === 'string' ? s : s?.name || s?.title || ''))
        .filter(Boolean)
        .slice(0, 6)
    : [];

  const experienceSentence = latestTitle
    ? latestCompany
      ? `In my recent role as ${latestTitle} at ${latestCompany}, I built hands-on experience directly relevant to this position.`
      : `In my recent work as ${latestTitle}, I built hands-on experience directly relevant to this position.`
    : 'My background includes hands-on experience directly relevant to this position.';

  const skillsSentence =
    skills.length > 0
      ? `Key areas I bring include ${skills.join(', ')}.`
      : 'I bring strong execution, collaboration, and problem-solving skills to deliver measurable results.';

  const summarySentence =
    typeof cvData?.basics?.summary === 'string' && cvData.basics.summary.trim()
      ? cvData.basics.summary.trim()
      : '';

  return [
    `Dear ${recipientName},`,
    `I am writing to express my interest in the ${jobTitle} position at ${company}.`,
    [experienceSentence, skillsSentence, summarySentence].filter(Boolean).join(' '),
    `Thank you for your time and consideration. I would welcome the opportunity to discuss how my experience can contribute to ${company}.`,
  ].join('\n\n');
}

/**
 * Fields on `CV.metadata` that describe a *specific scoring run* or a
 * *specific document's lifecycle*. They must never be inherited by a derived
 * document: a freshly generated Journey CV that carries the Profile CV's
 * `atsScore` would display a score it was never measured against.
 */
const NON_INHERITABLE_CV_METADATA = [
  'atsScore',
  'atsScoreDate',
  'atsScoreHash',
  'atsScoreBreakdown',
  'atsScoreCap',
  'knockOutFactors',
  'templateAtsSafety',
  'templatePinnedFrom',
  'aiAnalysis',
  'analysisSnapshot',
  'surgeonAnalysis',
  'cvScore',
  'isUserMaster',
  'thumbnailUrl',
  'thumbnailGeneratedAt',
  'frozenAt',
  'frozenReason',
  'isFrozen',
  'pinnedKeywords',
  'refinementSeedFrom',
  'refinementSeedConfidence',
  'generationMode',
  'generationReason',
  'fallbackCreation',
] as const;

function stripInheritedScoreMetadata(metadata: Record<string, any> | undefined): Record<string, any> {
  if (!metadata) return {};
  const clone: Record<string, any> = { ...metadata };
  for (const key of NON_INHERITABLE_CV_METADATA) {
    delete clone[key];
  }
  return clone;
}

function getTrackerCvGenerationReason(options: {
  wasTailored: boolean;
  tailoringRequested: boolean;
}) {
  if (options.wasTailored) {
    return 'Generated from tracker prompt using Profile CV and job description';
  }

  if (options.tailoringRequested) {
    return 'Generated from Profile CV after tailored generation could not be completed';
  }

  return 'Generated as a non-tailored fallback from Profile CV';
}

function getTrackerCoverLetterGenerationReason(options: {
  wasTailored: boolean;
  tailoringRequested: boolean;
}) {
  if (options.wasTailored) {
    return 'Generated with tracker cover letter prompt using verified CV and job data';
  }

  if (options.tailoringRequested) {
    return 'Created as a fallback draft after tailored cover letter generation could not be completed';
  }

  return 'Created as a non-tailored fallback draft with header only from Profile CV context';
}

/**
 * Service to create CV and cover letter documents for a journey
 * This can be called directly from API routes without HTTP requests
 */
export async function createJourneyDocuments(
  journeyId: string,
  userId: string,
  options?: CreateJourneyDocumentsOptions
): Promise<CreateJourneyDocumentsResult> {
  const allowProfileCopyFallback = Boolean(options?.allowProfileCopyFallback);
  try {
    // Find the journey
    const journey = await ApplicationJourney.findById(journeyId);

    if (!journey) {
      log.error('❌ Journey Document Service - Journey not found:', undefined, { journeyId });
      return {
        success: false,
        cvId: null,
        coverLetterId: null,
        error: 'Journey not found'
      };
    }

    // Verify ownership
    const journeyUserId = journey.userId?.toString();
    if (journeyUserId !== userId) {
      log.error('❌ Journey Document Service - Ownership mismatch:', undefined, { journeyUserId, userId });
      return {
        success: false,
        cvId: null,
        coverLetterId: null,
        error: 'Unauthorized'
      };
    }

    // Check if documents already exist - refresh journey from DB to get latest state
    const freshJourney = await ApplicationJourney.findById(journey._id);
    if (freshJourney && freshJourney.cvId && freshJourney.coverLetterId) {
      /*
        Idempotency used to be unconditional: once a journey had a CV and a
        letter, every later call returned those ids and nothing was ever
        rewritten. A journey whose first generation fell back to a copy of the
        Profile CV was therefore stuck with it forever — the retry returned the
        same untailored document and reported success. Only short-circuit when
        the linked CV was actually tailored; otherwise fall through so the
        repair pass below can tailor it in place (once — it is marked after).
      */
      const linkedCv = await CV.findById(freshJourney.cvId).lean();
      const linkedCvDoc = Array.isArray(linkedCv) ? linkedCv[0] : linkedCv;
      const linkedCvWasTailored = (linkedCvDoc?.metadata as any)?.generationMode === 'tailored';

      if (linkedCvWasTailored) {
        freshJourney.status = 'ready';
        freshJourney.metadata.updatedAt = new Date();
        await freshJourney.save();

        try {
          const { AutoApplyQuotaService } = await import('@/lib/services/autoApplyQuotaService');
          await AutoApplyQuotaService.consumeForApplication(userId, {
            applicationId: String(freshJourney.jobId),
            journeyId: String(freshJourney._id),
          });
        } catch (quotaErr) {
          log.warn('⚠️ Journey Document Service - Failed to meter Auto-Apply quota on existing docs', {
            error: (quotaErr as Error).message,
          });
        }

        return {
          success: true,
          cvId: freshJourney.cvId,
          coverLetterId: freshJourney.coverLetterId
        };
      }

      log.info(
        '🔧 Journey Document Service - Linked CV was never tailored; re-running tailoring for this journey',
        { cvId: freshJourney.cvId }
      );
    }

    // Update journey reference to use fresh data
    const currentJourney = freshJourney || journey;
    let generationEntitlement = await getJourneyGenerationEntitlement(userId);
    const usesMeteredTailoring = generationEntitlement.isTailoredEligible && generationEntitlement.aiCreditsLimit !== -1;
    if (usesMeteredTailoring) {
      const aiCreditSpent = await creditService.spendCredit(userId, 'ai_generation');
      if (!aiCreditSpent) {
        generationEntitlement = await getJourneyGenerationEntitlement(userId);
      }
    }
    const shouldTailorDocuments = generationEntitlement.mode === 'tailored';
    const tailoringMode = shouldTailorDocuments
      ? await getUserCvTailoringMode(userId)
      : 'standard';
    currentJourney.generationState = createInProgressGenerationState(generationEntitlement);
    currentJourney.metadata.updatedAt = new Date();
    await currentJourney.save();

    // Get job details
    const job = await JobApplication.findById(currentJourney.jobId);

    if (!job) {
      currentJourney.status = 'creation_failed';
      currentJourney.generationState = createFailedGenerationState(
        generationEntitlement,
        'The job description for this journey could not be found.',
        { fallbackCreated: false }
      );
      currentJourney.metadata.updatedAt = new Date();
      await currentJourney.save();

      return {
        success: false,
        cvId: null,
        coverLetterId: null,
        error: 'Job not found'
      };
    }

    // Hydrate 1-line placeholder descriptions from the live job URL before building
    // intelligence context or tailoring CV/cover letter.
    if (shouldTailorDocuments && isThinJobDescription(job.jobDescription) && job.jobUrl) {
      try {
        const db = mongoose.connection.db;
        if (db) {
          const enriched = await enrichAndPersistJobDescription({
            db,
            jobApplicationId: job._id.toString(),
            jobId: (job as any).jobId ? String((job as any).jobId) : undefined,
            jobUrl: job.jobUrl,
            userId,
          });
          if (enriched?.html) {
            job.jobDescription = enriched.html;
          }
        }
      } catch (enrichErr) {
        log.warn('⚠️ Journey Document Service - On-demand JD enrichment skipped', {
          error: (enrichErr as Error).message,
        });
      }
    }

    /*
      Announce the first real step of staging.

      `staging_cv_generating` has been a declared value of
      `JobApplication.internalStatus` since the state machine was written, and
      nothing ever set it — so from the user's side staging was one opaque jump
      from "saved" to "documents ready", and the progress bar had nothing to
      show. Reporting here is what turns the document phase into visible
      substeps (Tailoring your CV → Writing your cover letter → ATS check).
      Best-effort: the reporter never throws.
    */
    await reportApplicationProgress({
      applicationId: String(currentJourney.jobId),
      userId,
      internalStatus: 'staging_cv_generating',
      reason: `Tailoring your CV for ${(job as any).jobTitle || 'this role'}…`,
      source: 'system',
      metadata: { journeyId: String(currentJourney._id), tailored: shouldTailorDocuments },
    });

    let cvId: string | null = currentJourney.cvId;
    let coverLetterId: string | null = currentJourney.coverLetterId;
    let usedFallbackContent = !shouldTailorDocuments;
    let cvWasTailored = false;
    let coverLetterWasTailored = false;

    /*
      Repair an existing, untailored journey CV in place. This is the other half
      of the idempotency fix above: the fall-through arrives here with `cvId`
      already set, so the creation branch below is skipped and the document
      would otherwise stay a copy of the Profile CV. It is gated on the same
      `generationMode !== 'tailored'` marker, so a document the user has edited
      after a successful tailoring is never overwritten.
    */
    if (cvId && shouldTailorDocuments) {
      try {
        const existingCv = await CV.findById(cvId);
        const existingMetadata = (existingCv?.metadata as any) || {};

        if (existingCv?.cvData && existingMetadata.generationMode !== 'tailored') {
          log.info('🔧 Journey Document Service - Tailoring existing journey CV in place…', { cvId });
          const repair = await tailorCVContent(
            existingCv.cvData as unknown as UnifiedCVDataStructure,
            job,
            tailoringMode
          );

          if (repair) {
            existingCv.cvData = repair.cvData as any;
            existingCv.markModified('cvData');
            existingCv.metadata = {
              ...existingMetadata,
              lastModified: new Date(),
              generationMode: 'tailored',
              generationReason: 'Re-tailored for this job after an earlier fallback copy',
              pinnedKeywords: repair.pinnedKeywords,
            } as any;
            await existingCv.save();
            cvWasTailored = true;
            log.info('✅ Journey Document Service - Existing CV tailored in place', {
              cvId,
              pinnedKeywords: repair.pinnedKeywords.length,
            });
          } else {
            usedFallbackContent = true;
            log.warn('⚠️ Journey Document Service - In-place tailoring failed; keeping existing CV');
          }
        }
      } catch (repairError) {
        usedFallbackContent = true;
        log.error('⚠️ Journey Document Service - In-place tailoring errored:', repairError as Error);
      }
    }

    // ─── JOB-LANDING INTELLIGENCE LAYER ──────────────────────────────
    // Build structured intelligence to guide document generation.
    // This replaces the pattern of sending raw Profile CV JSON to AI.
    let generationContext: GenerationContext | null = null;
    if (shouldTailorDocuments) {
      try {
        // Find profile CV for evidence extraction
        const masterCVForIntel = await CV.findOne(
          masterCVFilter({ userId: new mongoose.Types.ObjectId(userId) })
        );

        if (masterCVForIntel?.cvData) {
          generationContext = await buildGenerationContext({
            jobTitle: currentJourney.jobTitle || job.jobTitle,
            company: currentJourney.company || job.company,
            jobDescription: job.jobDescription || '',
            location: job.location,
            masterCvData: masterCVForIntel.cvData as UnifiedCVDataStructure,
            masterCvId: masterCVForIntel._id.toString(),
            userId,
            jobId: job._id.toString(),
            mode: tailoringMode,
          });

          log.info('📊 Journey Document Service - Intelligence layer built:\n' +
            summarizeGenerationContext(generationContext));

          // Persist intelligence on journey for future reference
          currentJourney.set('intelligence', {
            tailoringMode,
            overallMatch: generationContext.gapAnalysis.overallMatch,
            hardRequirementMatch: generationContext.gapAnalysis.hardRequirementMatch,
            keywordCoverage: generationContext.gapAnalysis.keywordCoverage,
            totalKeywords: generationContext.keywordStrategy.totalKeywords,
            // Refinement seed (not a reuse decision — see cvReuseEngine).
            refinementSeedFrom: generationContext.reuseEvaluation?.refinementSeed?.seedCVId || null,
            refinementSeedConfidence:
              generationContext.reuseEvaluation?.refinementSeed?.confidence ?? 0,
          });
        }
      } catch (intelError) {
        log.warn('⚠️ Journey Document Service - Intelligence layer failed, continuing without:', { intelError: String(intelError) });
        generationContext = null;
      }
    }
    // ─── END INTELLIGENCE LAYER ──────────────────────────────────────

    // EDGE CASE 1: Race Condition - Check if CV is already linked (atomic check)
    // Refresh journey from DB one more time to get latest state before checking
    const latestJourney = await ApplicationJourney.findById(currentJourney._id);
    if (latestJourney && latestJourney.cvId) {
      cvId = latestJourney.cvId.toString();
      log.info('✅ Journey Document Service - CV already linked to journey (race condition handled):', { cvId });
    }

    // Create CV if not exists
    if (!cvId) {
      // Check if a CV already exists for this journey (atomic check)
      const existingJourneyCV = await CV.findOne({
        journeyId: currentJourney._id.toString(),
        userId: new mongoose.Types.ObjectId(userId)
      });

      if (existingJourneyCV) {
        cvId = existingJourneyCV._id.toString();
        log.info('✅ Journey Document Service - Found existing CV for journey:', { cvId });
      }
    }

    if (!cvId) {
      // Find profile CV
      const masterCVQuery: Record<string, any> = masterCVFilter({
        userId: new mongoose.Types.ObjectId(userId),
      });

      const masterCV = await CV.findOne(masterCVQuery);

      if (masterCV) {
        // Double-check one more time before creating (race condition protection)
        const finalCheck = await CV.findOne({
          journeyId: currentJourney._id.toString(),
          userId: new mongoose.Types.ObjectId(userId)
        });

        if (finalCheck) {
          cvId = finalCheck._id.toString();
          log.info('✅ Journey Document Service - CV found in final check (race condition prevented):', { cvId });
        } else {
          // Duplicate profile CV
          const cvTitle = `${currentJourney.company}_${currentJourney.jobTitle} | CV`;

          // ─── TEMPLATE PINNING ────────────────────────────────────────
          // Journey CVs are applied to real jobs, so they must be parseable
          // by ATS software. A Profile CV is a personal design choice — if it
          // uses a multi-column/sidebar/creative layout, inheriting it would
          // silently cap every generated document. We therefore only inherit
          // the Master template when it is already ATS-safe, and otherwise
          // pin to the ATS-safe default and record the override.
          const templateResolution = resolveAtsSafeTemplateId(masterCV.templateId);
          const templateId = templateResolution.templateId;
          let templateName = masterCV.templateName;
          let templateData = masterCV.templateData;

          if (templateResolution.templateId !== masterCV.templateId) {
            // Template changed — the Master's templateData/styling belong to
            // the old template and must not leak into the new one.
            const resolvedTemplate = getTemplateById(templateResolution.templateId);
            templateName = resolvedTemplate?.name || 'Modern Minimal';
            templateData = undefined;
          }

          if (templateResolution.pinnedFrom) {
            log.info(
              `📐 Journey Document Service - Pinned ATS-safe template '${templateId}' ` +
              `(Master used '${templateResolution.pinnedFrom}', ${templateResolution.profile.reason})`
            );
          } else {
            log.info(
              `📐 Journey Document Service - Master template '${templateId}' is ATS-safe ` +
              `(${templateResolution.profile.layoutType})`
            );
          }
          // ─── END TEMPLATE PINNING ────────────────────────────────────

          // Deep copy cvData to preserve structure/content map.
          let duplicatedCvData = masterCV.cvData ? JSON.parse(JSON.stringify(masterCV.cvData)) : masterCV.cvData;

          // Refinement seed: a comparable prior CV, used ONLY as a keyword
          // target list. It never causes this journey to share another
          // journey's CV — every job still gets its own tailored document.
          const refinementSeed = generationContext?.reuseEvaluation?.refinementSeed || null;
          if (refinementSeed) {
            log.info(
              `🌱 Journey Document Service - Refining from prior CV "${refinementSeed.seedCVTitle}" ` +
              `(${Math.round(refinementSeed.confidence * 100)}% comparable): ` +
              `${refinementSeed.alreadyEvidencedKeywords.length} keywords already evidenced, ` +
              `${refinementSeed.stillMissingKeywords.length} still unevidenced`
            );
          }

          let pinnedKeywords: string[] = [];
          let skippedKeywords: string[] = [];

          if (shouldTailorDocuments) {
            try {
              log.info('🚀 Journey Document Service - Tailoring CV content for job...');
              const tailoringResult = await tailorCVContent(
                duplicatedCvData,
                job,
                tailoringMode,
                refinementSeed
              );
              if (tailoringResult && hasUsableCvContent(tailoringResult.cvData)) {
                duplicatedCvData = tailoringResult.cvData;
                pinnedKeywords = tailoringResult.pinnedKeywords;
                skippedKeywords = tailoringResult.skippedKeywords;
                cvWasTailored = true;
                log.info(
                  `✅ Journey Document Service - CV content tailored successfully ` +
                  `(${pinnedKeywords.length} keywords pinned from evidence, ` +
                  `${skippedKeywords.length} skipped as unevidenced)`
                );
                if (pinnedKeywords.length > 0) {
                  log.info(`📌 Pinned keywords: ${pinnedKeywords.join(', ')}`);
                }
              } else {
                usedFallbackContent = true;
                log.warn('⚠️ Journey Document Service - AI tailoring returned no usable tailored CV');
              }
            } catch (tailorError) {
              log.error('⚠️ Journey Document Service - Failed to tailor CV content:', tailorError as Error);
              usedFallbackContent = true;
            }

            if (!cvWasTailored && !allowProfileCopyFallback) {
              const promptMessage =
                'AI failed to tailor your CV for this job. Would you like to copy your Profile CV as-is instead, or retry AI tailoring?';
              currentJourney.status = 'creation_failed';
              currentJourney.generationState = createFailedGenerationState(
                generationEntitlement,
                promptMessage,
                {
                  fallbackCreated: false,
                  canOfferProfileCopy: true,
                  cvCreated: false,
                  coverLetterCreated: false,
                }
              );
              currentJourney.metadata.updatedAt = new Date();
              await currentJourney.save();

              return {
                success: false,
                cvId: null,
                coverLetterId: null,
                needsProfileCopyConfirmation: true,
                error: promptMessage,
                generationState: currentJourney.generationState,
              };
            }
          } else {
            log.info('ℹ️ Journey Document Service - Creating non-tailored CV fallback from profile CV');
          }

          if (duplicatedCvData && !duplicatedCvData.structure) {
            log.info('⚠️ Journey Document Service - Profile CV missing structure, will be initialized in studio');
          }

          const duplicatedCV = new CV({
            title: cvTitle,
            cvData: duplicatedCvData, // Tailored or Master content
            data: masterCV.data ? JSON.parse(JSON.stringify(masterCV.data)) : masterCV.data, // Deep copy legacy data
            status: 'draft',
            isMaster: false,
            journeyId: currentJourney._id.toString(),
            cvType: 'journey', // CVs created in journey context are journey-based
            templateId: templateId,
            templateName: templateName,
            templateData: templateData ? JSON.parse(JSON.stringify(templateData)) : templateData, // Deep copy template data
            styling: masterCV.styling ? JSON.parse(JSON.stringify(masterCV.styling)) : masterCV.styling, // Deep copy styling
            userId: new mongoose.Types.ObjectId(userId),
            metadata: {
              ...stripInheritedScoreMetadata(masterCV.metadata),
              isMaster: false,
              createdVia: 'journey',
              lastModified: new Date(),
              createdFrom: masterCV._id,
              viewCount: 0,
              downloadCount: 0,
              generationMode: cvWasTailored ? 'tailored' : 'fallback',
              generationReason: getTrackerCvGenerationReason({
                wasTailored: cvWasTailored,
                tailoringRequested: shouldTailorDocuments
              }),
              // Template audit trail: what we pinned to, why, and the ATS ceiling
              // that template imposes. CentralScoreManager caps the score with it.
              templateAtsSafety: templateResolution.profile.safety,
              templatePinnedFrom: templateResolution.pinnedFrom,
              atsScoreCap: templateResolution.profile.cap,
              // Refinement audit trail: which JD keywords the deterministic pass
              // added from evidence, and which one were skipped because nothing
              // in the CV supported them. Makes "why isn't X on my CV?" answerable.
              pinnedKeywords,
              refinementSeedFrom: refinementSeed?.seedCVId,
              refinementSeedConfidence: refinementSeed?.confidence,
            }
          });

          const savedCV = await duplicatedCV.save();
          cvId = savedCV._id.toString();

          log.info('✅ Journey Document Service - CV created with preserved structure:', {
            cvId,
            hasStructure: !!(savedCV.cvData?.structure),
            hasContent: !!(savedCV.cvData?.content),
            templateId: savedCV.templateId,
            templateName: savedCV.templateName
          });
          // Note: Thumbnail will be generated when CV is opened in studio and exited
        }
      } else {
        // EDGE CASE 5: No Profile CV - Clone standalone CV if available (never mutate in-place)
        log.warn('⚠️ Journey Document Service - Profile CV not found, checking for standalone CVs...');

        const standaloneCVs = await CV.find({
          userId: new mongoose.Types.ObjectId(userId),
          cvType: 'standalone',
          journeyId: null
        }).sort({ updatedAt: -1 }).limit(1);

        if (standaloneCVs.length > 0 && hasUsableCvContent(standaloneCVs[0].cvData)) {
          const standaloneCV = standaloneCVs[0];
          log.info('✅ Journey Document Service - Cloning standalone CV as source:', { cvId: standaloneCV._id });

          if (shouldTailorDocuments && !allowProfileCopyFallback) {
            // Still ask before copying if tailoring isn't confirmed/possible, or attempt tailoring on clone
            const tailoringResult = await tailorCVContent(
              JSON.parse(JSON.stringify(standaloneCV.cvData)),
              job,
              tailoringMode,
              generationContext?.reuseEvaluation?.refinementSeed || null
            );
            if (!tailoringResult || !hasUsableCvContent(tailoringResult.cvData)) {
              const promptMessage =
                'AI failed to tailor your CV for this job. Would you like to copy your Profile CV as-is instead, or retry AI tailoring?';
              currentJourney.status = 'creation_failed';
              currentJourney.generationState = createFailedGenerationState(
                generationEntitlement,
                promptMessage,
                {
                  fallbackCreated: false,
                  canOfferProfileCopy: true,
                  cvCreated: false,
                  coverLetterCreated: false,
                }
              );
              currentJourney.metadata.updatedAt = new Date();
              await currentJourney.save();

              return {
                success: false,
                cvId: null,
                coverLetterId: null,
                needsProfileCopyConfirmation: true,
                error: promptMessage,
                generationState: currentJourney.generationState,
              };
            }
          }

          const standaloneTemplateResolution = resolveAtsSafeTemplateId(standaloneCV.templateId);
          const resolvedStandaloneTemplate = getTemplateById(standaloneTemplateResolution.templateId);
          const clonedCvData = standaloneCV.cvData ? JSON.parse(JSON.stringify(standaloneCV.cvData)) : standaloneCV.cvData;

          const clonedStandaloneCV = new CV({
            title: `${currentJourney.company}_${currentJourney.jobTitle} | CV`,
            cvData: clonedCvData,
            data: standaloneCV.data ? JSON.parse(JSON.stringify(standaloneCV.data)) : standaloneCV.data,
            status: 'draft',
            isMaster: false,
            journeyId: currentJourney._id.toString(),
            cvType: 'journey',
            templateId: standaloneTemplateResolution.templateId,
            templateName: resolvedStandaloneTemplate?.name || standaloneCV.templateName || 'Modern Minimal',
            templateData: standaloneTemplateResolution.templateId === standaloneCV.templateId && standaloneCV.templateData
              ? JSON.parse(JSON.stringify(standaloneCV.templateData))
              : undefined,
            styling: standaloneCV.styling ? JSON.parse(JSON.stringify(standaloneCV.styling)) : standaloneCV.styling,
            userId: new mongoose.Types.ObjectId(userId),
            metadata: {
              ...stripInheritedScoreMetadata(standaloneCV.metadata),
              isMaster: false,
              createdVia: 'journey',
              createdFrom: standaloneCV._id,
              lastModified: new Date(),
              viewCount: 0,
              downloadCount: 0,
              generationMode: 'fallback',
              templateAtsSafety: standaloneTemplateResolution.profile.safety,
              templatePinnedFrom: standaloneTemplateResolution.pinnedFrom,
              atsScoreCap: standaloneTemplateResolution.profile.cap,
            }
          });

          const savedCV = await clonedStandaloneCV.save();
          cvId = savedCV._id.toString();
          currentJourney.cvId = cvId;
          await currentJourney.save();
          usedFallbackContent = true;
        } else {
          // Do NOT create an empty/blank CV skeleton — ask user to complete/create their Profile CV first.
          log.error('❌ Journey Document Service - No usable Profile CV or standalone CV found');
          const missingCvMessage = 'Your Profile CV is missing or empty. Please complete your Profile CV before generating job documents.';
          currentJourney.status = 'creation_failed';
          currentJourney.generationState = createFailedGenerationState(
            generationEntitlement,
            missingCvMessage,
            {
              fallbackCreated: false,
              cvCreated: false,
              coverLetterCreated: false,
            }
          );
          currentJourney.generationState.reasonCode = 'master_cv_missing';
          currentJourney.metadata.updatedAt = new Date();
          await currentJourney.save();

          return {
            success: false,
            cvId: null,
            coverLetterId: null,
            error: missingCvMessage,
            generationState: currentJourney.generationState,
          };
        }
      }
    }

    // Create Cover Letter if not exists
    if (!coverLetterId) {
      // Check if a cover letter already exists for this journey (atomic check)
      const existingJourneyCoverLetter = await CoverLetter.findOne({
        journeyId: mixedIdFilter(currentJourney._id),
        userId: new mongoose.Types.ObjectId(userId)
      });

      if (existingJourneyCoverLetter) {
        coverLetterId = existingJourneyCoverLetter._id.toString();
        log.info('✅ Journey Document Service - Found existing cover letter for journey:', { coverLetterId });
      }
    }

    if (!coverLetterId) {
      // Second staging substep — see the note on the CV report above.
      await reportApplicationProgress({
        applicationId: String(currentJourney.jobId),
        userId,
        internalStatus: 'staging_cover_letter_generating',
        reason: `Writing your cover letter for ${(job as any).company || 'this company'}…`,
        source: 'system',
        metadata: { journeyId: String(currentJourney._id) },
      });

      // CRITICAL: Ensure CV exists and has data before generating cover letter
      if (!cvId) {
        log.error('❌ Journey Document Service - Cannot create cover letter: CV must be created first');
        throw new Error('CV must be created before cover letter');
      }

      // Fetch CV to get cvData and ensure it has content
      const cvDocument = await CV.findById(cvId);
      if (!cvDocument || !cvDocument.cvData) {
        log.error('❌ Journey Document Service - CV not found or has no data:', undefined, { cvId });
        throw new Error('CV not found or has no data');
      }

      // Include metadata in cvData for cover letter generation
      const cvDataWithAnalysis = {
        ...cvDocument.cvData,
        metadata: cvDocument.metadata
      };

      // Generate header from CV and job data
      let header = '';
      let footer = '';
      let body = '';

      const jobAny = job as any;
      const jobObj = job && typeof (job as any).toObject === 'function' ? (job as any).toObject() : (job || {});

      try {
        // Generate header
        header = formatCoverLetterHeader(cvDataWithAnalysis, {
          ...jobObj,
          title: currentJourney.jobTitle,
          company: currentJourney.company,
          jobDescription: jobAny?.jobDescription || jobAny?.description || '',
          location: jobAny?.location || '',
          contactPerson: jobAny?.contactDetails?.name || 'Hiring Manager',
        });

        // Generate footer
        footer = formatCoverLetterFooter(cvDataWithAnalysis);

        log.info('✅ Journey Document Service - Generated header and footer from CV/job data');
      } catch (headerFooterError) {
        log.error('⚠️ Journey Document Service - Failed to generate header/footer:', headerFooterError as Error);
      }

      if (shouldTailorDocuments) {
        try {
          log.info('🚀 Journey Document Service - Generating tailored cover letter body with AI...');
          const jobDescText = jobAny?.jobDescription || jobAny?.description || '';

          // Build enhanced prompt with intelligence context
          const atsKeywords = generationContext?.keywordStrategy
            ? generationContext.keywordStrategy.tiers.flatMap(t => t.keywords)
            : extractAtsKeywords(jobDescText);

          const promptOverride = buildCoverLetterTailoringPrompt({
            mode: tailoringMode,
            jobTitle: currentJourney.jobTitle,
            company: currentJourney.company,
            experience: serializeExperienceForPrompt(cvDataWithAnalysis),
            jobDescription: jobDescText,
            atsKeywords,
          });

          // Enhance prompt with gap analysis if available
          let enhancedPrompt = promptOverride;
          if (generationContext?.gapAnalysis) {
            const { gapAnalysis } = generationContext;
            const strengthSummary = gapAnalysis.strengths.slice(0, 5).join('; ');
            const gapSummary = gapAnalysis.gaps.slice(0, 3).join('; ');

            enhancedPrompt += `\n\n### INTELLIGENCE LAYER`;
            enhancedPrompt += `\nCandidate Strengths for This Role: ${strengthSummary || 'None identified'}`;
            enhancedPrompt += `\nGaps to Address: ${gapSummary || 'None identified'}`;
            enhancedPrompt += `\nOverall Match: ${gapAnalysis.overallMatch}%`;
            enhancedPrompt += `\nDifferentiators: ${gapAnalysis.differentiators.slice(0, 3).join(', ') || 'None identified'}`;
            enhancedPrompt += `\n\nUse the strengths to build compelling evidence bridges. Address gaps honestly but positively. Emphasize differentiators.`;
          }

          const generatedCoverLetter = await aiCoverLetterService.generateModularCoverLetter({
            cvData: cvDataWithAnalysis,
            jobData: {
              ...jobObj,
              title: currentJourney.jobTitle,
              company: currentJourney.company,
              jobDescription: jobDescText,
            },
            recipientName: 'Hiring Manager',
            companyName: currentJourney.company,
            promptOverride: enhancedPrompt
          });

          body = generatedCoverLetter.legacyBody;
          coverLetterWasTailored = true;
          log.info('✅ Journey Document Service - Tailored cover letter body generated successfully');
        } catch (generateError) {
          log.error('⚠️ Journey Document Service - Failed to generate tailored cover letter body, using fallback:', generateError as Error);
          usedFallbackContent = true;
        }
      }

      if (!body || !body.trim()) {
        usedFallbackContent = true;
        const recipientName = job?.contactDetails?.name || currentJourney.contactPerson || 'Hiring Manager';
        body = buildDeterministicCoverLetterBody(
          cvDataWithAnalysis,
          currentJourney.jobTitle,
          currentJourney.company,
          recipientName
        );
        log.info('✅ Journey Document Service - Built deterministic non-blank cover letter body fallback');
      }

      // Merge header, body, footer into content for schema validation
      // The separate fields are still stored for editing purposes

      const coverLetterTitle = `${currentJourney.company}_${currentJourney.jobTitle} | Cover Letter`;

      // Double-check one more time before creating (race condition protection)
      const finalCheck = await CoverLetter.findOne({
        journeyId: mixedIdFilter(currentJourney._id),
        userId: new mongoose.Types.ObjectId(userId)
      });

      if (finalCheck) {
        coverLetterId = finalCheck._id.toString();
        log.info('✅ Journey Document Service - Cover letter found in final check (race condition prevented):', { coverLetterId });
      } else {
        // Merge header, body, footer for the content field (required by schema)
        const mergedContent = mergeCoverLetterContent(header || '', body || '', footer || '');

        const duplicatedCoverLetter = new CoverLetter({
          title: coverLetterTitle,
          content: mergedContent || body || 'Cover letter content will be generated.', // Fallback for validation
          header: header || undefined,
          body: body || undefined,
          footer: footer || undefined,
          status: 'draft',
          userId: new mongoose.Types.ObjectId(userId),
          jobId: currentJourney.jobId,
          // Link the letter to the CV it was written from, exactly as the studio's
          // save path does. Without it a generated letter had a job and a journey
          // but no CV, so the documents page could not pair it with its resume and
          // the two halves of one application read as unrelated documents.
          cvId,
          journeyId: currentJourney._id.toString(),
          metadata: {
            lastModified: new Date(),
            viewCount: 0,
            downloadCount: 0,
            // Same target fields the studio save writes, so Docs and the dashboard's
            // "My Cover Letters" table can name the role instead of showing blanks.
            targetCompany: currentJourney.company,
            targetPosition: currentJourney.jobTitle,
            generatedWithAI: coverLetterWasTailored,
            generationMode: coverLetterWasTailored ? 'tailored' : 'fallback',
            generationReason: getTrackerCoverLetterGenerationReason({
              wasTailored: coverLetterWasTailored,
              tailoringRequested: shouldTailorDocuments
            })
          }
        });

        const savedCoverLetter = await duplicatedCoverLetter.save();
        coverLetterId = savedCoverLetter._id.toString();

        log.info('✅ Journey Document Service - Cover letter created:', { coverLetterId });
      }
    }

    // Update journey with created documents - ensure proper linking
    currentJourney.cvId = cvId;
    currentJourney.coverLetterId = coverLetterId;
    currentJourney.status = 'ready';
    currentJourney.generationState = shouldTailorDocuments && usedFallbackContent
      ? createFailedGenerationState(
        generationEntitlement,
        'We could not finish tailored generation, but fallback drafts were created instead.',
        {
          fallbackCreated: true,
          cvCreated: Boolean(cvId),
          coverLetterCreated: Boolean(coverLetterId)
        }
      )
      : createCompletedGenerationState(generationEntitlement, {
        fallbackCreated: usedFallbackContent,
        cvCreated: Boolean(cvId),
        coverLetterCreated: Boolean(coverLetterId)
      });
    currentJourney.currentStep = Math.max(currentJourney.currentStep, 4); // At least step 4 (CV and Cover Letter created)

    // Update step statuses (mapping: Step 2 = CV, Step 3 = ATS, Step 4 = Cover Letter)
    if (currentJourney.steps && Array.isArray(currentJourney.steps)) {
      // Mark step 2 (CV) as completed
      const step2 = currentJourney.steps.find((s: any) => s.stepId === 2);
      if (step2) {
        step2.status = 'completed';
        step2.completedAt = new Date();
      }

      // Mark step 4 (Cover Letter) as completed
      const step4 = currentJourney.steps.find((s: any) => s.stepId === 4);
      if (step4) {
        step4.status = 'completed';
        step4.completedAt = new Date();
      }

      // Mark step 3 (ATS Check) as active (user needs to calculate manually)
      const step3 = currentJourney.steps.find((s: any) => s.stepId === 3);
      if (step3) {
        step3.status = 'active';
      }
    }

    currentJourney.metadata.updatedAt = new Date();

    // Save journey and verify it was saved correctly
    const savedJourney = await currentJourney.save();
    log.info('✅ Journey Document Service - Journey updated:', {
      journeyId: savedJourney._id,
      cvId: savedJourney.cvId,
      coverLetterId: savedJourney.coverLetterId,
      status: savedJourney.status
    });

    // Verify the save
    if (!savedJourney.cvId || !savedJourney.coverLetterId) {
      log.error('❌ Journey Document Service - Journey not properly updated:', undefined, {
        cvId: savedJourney.cvId,
        coverLetterId: savedJourney.coverLetterId
      });
      throw new Error('Journey documents were created but not properly linked');
    }

    log.info('✅ Journey Document Service - Documents created successfully for journey:', { journeyId });

    /*
      Staging is done. `staging_ready` is the value the "Ready to apply" state
      reads — without it the row kept whatever status the run happened to leave
      behind, so a fully prepared application could still render as "Saved".
    */
    await reportApplicationProgress({
      applicationId: String(currentJourney.jobId),
      userId,
      internalStatus: 'staging_ready',
      reason: 'Your tailored documents are ready.',
      source: 'system',
      metadata: {
        journeyId: String(currentJourney._id),
        cvId: savedJourney.cvId,
        coverLetterId: savedJourney.coverLetterId,
        fallbackCreated: usedFallbackContent,
      },
    });

    // Meter one Auto-Apply slot now that tailored documents exist for this application.
    try {
      const { AutoApplyQuotaService } = await import('@/lib/services/autoApplyQuotaService');
      const quotaResult = await AutoApplyQuotaService.consumeForApplication(userId, {
        applicationId: String(currentJourney.jobId),
        journeyId: String(currentJourney._id),
      });
      if (!quotaResult.consumed) {
        log.warn('⚠️ Journey Document Service - Auto-Apply quota not consumed after doc creation', {
          journeyId,
          reason: quotaResult.reason,
        });
      }
    } catch (quotaErr) {
      log.warn('⚠️ Journey Document Service - Quota consume call errored', {
        error: (quotaErr as Error).message,
      });
    }

    // Send notification that documents are ready
    try {
      const notificationService = (await import('./notificationService')).default;
      const { JobApplication } = await import('@/models');

      // Get job details for notification
      const job = await JobApplication.findById(currentJourney.jobId);
      if (job) {
        const documentsReadyMessage = shouldTailorDocuments && !usedFallbackContent
          ? `Your tailored CV and tailored cover letter for ${job.jobTitle} at ${job.company} are ready. Review them in Studio before you apply.`
          : shouldTailorDocuments
            ? `We created fallback application drafts for ${job.jobTitle} at ${job.company} after tailored generation ran into a problem. Review them now or retry later.`
            : `Your non-tailored fallback CV and cover letter for ${job.jobTitle} at ${job.company} are ready to review.`;

        await notificationService.createNotification({
          userId: userId,
          type: 'documents_ready',
          title: shouldTailorDocuments && !usedFallbackContent ? 'Your Tailored Documents Are Ready' : 'Your Tracker Documents Are Ready',
          message: documentsReadyMessage,
          actionType: 'review_job',
          actionData: {
            jobId: job._id.toString(),
            journeyId: journeyId,
            url: `/studio?journeyId=${journeyId}`,
          },
          interactive: true,
          priority: 'high',
          channels: ['in-app'],
          persistent: false,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // Expires in 7 days
          metadata: {
            jobId: job._id.toString(),
            journeyId: journeyId,
            jobTitle: job.jobTitle,
            company: job.company,
            generationMode: currentJourney.generationState?.mode,
            generationStatus: currentJourney.generationState?.status,
          },
        });
        log.info('✅ Journey Document Service - Notification sent for documents ready');
      }
    } catch (notificationError) {
      log.error('⚠️ Journey Document Service - Failed to send notification (non-critical):', notificationError as Error);
      // Don't fail document creation if notification fails
    }

    return {
      success: true,
      cvId,
      coverLetterId,
      generationState: currentJourney.generationState
    };

  } catch (error) {
    log.error('❌ Journey Document Service - Error creating documents:', error as Error);

    // Update journey status to failed
    try {
      const journey = await ApplicationJourney.findById(journeyId);
      if (journey) {
        journey.status = 'creation_failed';
        const failedEntitlement = await getJourneyGenerationEntitlement(userId);
        journey.generationState = createFailedGenerationState(
          failedEntitlement,
          error instanceof Error ? error.message : 'Unknown error',
          {
            fallbackCreated: Boolean(journey.cvId || journey.coverLetterId),
            cvCreated: Boolean(journey.cvId),
            coverLetterCreated: Boolean(journey.coverLetterId)
          }
        );
        journey.metadata.updatedAt = new Date();
        await journey.save();
      }
    } catch (updateError) {
      log.error('❌ Journey Document Service - Failed to update journey status:', updateError as Error);
    }

    return {
      success: false,
      cvId: null,
      coverLetterId: null,
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}

/**
 * Tailor CV content using AI based on job requirements
 */
async function tailorCVContent(
  cvData: UnifiedCVDataStructure,
  jobData: any,
  mode: CvTailoringMode,
  refinementSeed?: CvRefinementSeedInput | null
): Promise<{
  cvData: UnifiedCVDataStructure;
  pinnedKeywords: string[];
  skippedKeywords: string[];
} | null> {
  try {
    const jobDescription = jobData.jobDescription || jobData.description || '';
    const jobTitle = jobData.title || jobData.jobTitle || 'Target Role';
    const company = jobData.company || jobData.companyName || 'Target Company';
    const atsKeywords = extractAtsKeywords(jobDescription);
    const prompt = buildCvTailoringPrompt({
      mode,
      cvData,
      jobTitle,
      company,
      jobDescription,
      atsKeywords,
      refinementSeed,
    });

    const aiResponse = await callAIWithFallback({
      prompt,
      systemPrompt: 'You are a JSON-only API. You must return valid JSON matching the UnifiedCVDataStructure schema.',
      temperature: 0.4,
      // 4000 was the original budget and it truncated realistic CVs — the model
      // dropped trailing sections (education, certificates, projects) purely to
      // fit. The repair pass below now guarantees those come back, but a budget
      // that lets the model finish is the better first line of defence.
      maxTokens: 8000,
      responseMimeType: 'application/json',
      /**
       * Journey generation must not hand back the Profile CV with a new
       * timestamp. A local model that echoes the input produces valid JSON, so
       * validity alone is not enough: this checks that real content changed in
       * the sections a tailored CV is made of. A rejected answer makes
       * `ai-router` continue on Gemini and then the gateway.
       */
      validate: (content) => {
        const parsed = parseJsonObjectLoose(content);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return 'tailored CV was not a JSON object';
        }
        const candidate = parsed as any;
        if (!candidate.basics && !Array.isArray(candidate.work) && !Array.isArray(candidate.experience)) {
          return 'tailored CV has neither basics nor work experience';
        }
        const changed = diffCVData(cvData, candidate).filter(
          (entry) => entry.path !== 'metadata' && !entry.path.endsWith('.id')
        );
        if (changed.length < 4) return 'model returned the Profile CV unchanged';
        const tailoredAreas = changed.filter((entry) =>
          /^(basics\.(summary|label)|work|experience|projects|skills|volunteer)/.test(entry.path)
        );
        if (tailoredAreas.length < 2) return 'no section-level tailoring was applied';
        return true;
      }
    });

    // Parse the response
    const parsed = parseJsonObjectLoose(aiResponse.content);
    if (parsed) {
      const passResult = applyDeterministicAtsPass(parsed, {
        mode,
        jobTitle,
        atsKeywords,
      });

      /*
        `applyDeterministicAtsPass` can only ADD pinned keywords. Nothing so far
        has compared the model's output against the Profile CV, so every section,
        entry and bullet the model omitted was silently lost — which is how a
        submission-ready CV ended up with education entries carrying no bullet
        points. `repairTailoredCv` restores those deterministically; see
        `@/lib/cv-tailoring/tailoringRepair` for the mode semantics.
      */
      const repair = repairTailoredCv(passResult.cvData, cvData, mode);

      if (
        repair.restoredSections.length > 0 ||
        repair.restoredShapeKeys.length > 0 ||
        repair.restoredEntries > 0
      ) {
        log.info(
          `🔧 Journey Document Service - Tailoring repair (${mode}): restored sections [${repair.restoredSections.join(', ') || 'none'}], shape [${repair.restoredShapeKeys.join(', ') || 'none'}], entries ${repair.restoredEntries}`
        );
      }

      return {
        cvData: repair.cvData,
        pinnedKeywords: passResult.pinnedKeywords,
        skippedKeywords: passResult.skippedKeywords,
      };
    }

    return null;
  } catch (error) {
    log.error('Error tailoring CV content:', error as Error);
    return null;
  }
}
