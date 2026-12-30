import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/lib/database';
import { User } from '@/models';
import { authenticateRequest } from '@/lib/utils/auth-helpers-api';
import { handleCorsPreflight, setCorsHeaders } from '@/lib/utils/cors-helpers';
import { getExtensionPlanStatus, recordExtensionAiUsage } from '@/lib/jobs/extensionPlanStatus';
import {
  generateExtensionQuestionAnswers,
  normalizeExtensionQuestions,
  normalizeJobContext,
} from '@/lib/jobs/extensionAnswerQuestions';
import { persistQuestionAnswers } from '@/lib/jobs/extensionAnswerBank';

export const dynamic = 'force-dynamic';

const PRIVATE_HEADERS = { 'Cache-Control': 'no-store, private' };

export async function OPTIONS(req: NextRequest) {
  return handleCorsPreflight(req);
}

/**
 * POST /api/extension/answer-questions
 *
 * Generates AI-grounded answers for custom job-application form fields on behalf
 * of the browser extension. Enforces paid plan eligibility (Starter Yearly or
 * Focused) and remaining AI quota before running AI inference.
 */
export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateRequest(req);
    if (!auth?.userId) {
      return setCorsHeaders(
        NextResponse.json(
          { success: false, error: 'UNAUTHORIZED', message: 'Please sign in to use AI question answering.' },
          { status: 401 }
        ),
        req
      );
    }

    await getConnection();
    const user = await User.findById(auth.userId)
      .select('role currentPlanKey subscription credits gracePeriod dayPassPurchases extensionAiUsage answerBank')
      .lean<any>();

    if (!user) {
      return setCorsHeaders(
        NextResponse.json(
          { success: false, error: 'NOT_FOUND', message: 'User not found.' },
          { status: 404 }
        ),
        req
      );
    }

    // 1. Server-side paid plan & AI quota enforcement
    const planStatus = await getExtensionPlanStatus(auth.userId, user);
    if (!planStatus.aiAllowed) {
      return setCorsHeaders(
        NextResponse.json(
          {
            success: false,
            requiresUpgrade: true,
            plan: planStatus.plan,
            limit: planStatus.limit,
            currentUsage: planStatus.currentUsage,
            message:
              planStatus.denialReason ||
              'AI question answering requires a paid Starter Yearly or Focused plan. Upgrade to unlock.',
          },
          { status: 403, headers: PRIVATE_HEADERS }
        ),
        req
      );
    }

    // 2. Validate request payload
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return setCorsHeaders(
        NextResponse.json(
          { success: false, error: 'INVALID_REQUEST', message: 'Request body must be a JSON object.' },
          { status: 400 }
        ),
        req
      );
    }

    const questions = normalizeExtensionQuestions(body.questions);
    if (questions.length === 0) {
      return setCorsHeaders(
        NextResponse.json(
          {
            success: false,
            error: 'INVALID_REQUEST',
            message: 'questions must be a non-empty array of fields with fieldId and label.',
          },
          { status: 400 }
        ),
        req
      );
    }

    const jobContext = normalizeJobContext(body as Record<string, unknown>);

    // 3. Generate grounded AI answers
    let answers;
    try {
      answers = await generateExtensionQuestionAnswers(
        auth.userId,
        questions,
        jobContext,
        user.answerBank ?? {}
      );
    } catch (aiErr: any) {
      console.error('POST /api/extension/answer-questions AI Error:', aiErr);
      return setCorsHeaders(
        NextResponse.json(
          {
            success: false,
            error: 'AI_UNAVAILABLE',
            message: aiErr?.message || 'Unable to generate AI answers right now. Please try again.',
          },
          { status: 503 }
        ),
        req
      );
    }

    // 4. Record usage & save generated Q&As to Answer Bank / matching JobApplication
    const labelByFieldId = new Map(questions.map((q) => [q.fieldId, q.label]));
    const generatedEntries = answers
      .filter((a) => a.answer && labelByFieldId.get(a.fieldId))
      .map((a) => ({
        id: a.fieldId,
        question: labelByFieldId.get(a.fieldId)!,
        answer: a.answer,
        source: 'ai' as const,
        confidence: a.confidence,
      }));

    await Promise.all([
      recordExtensionAiUsage(auth.userId),
      generatedEntries.length > 0
        ? persistQuestionAnswers({
            userId: auth.userId,
            entries: generatedEntries,
            source: 'ai',
            applicationId: typeof body.applicationId === 'string' ? body.applicationId : undefined,
            jobId: typeof body.jobId === 'string' ? body.jobId : undefined,
            jobUrl: jobContext.url,
            jobTitle: jobContext.title,
            company: jobContext.company,
          }).catch((saveErr) => {
            console.warn('POST /api/extension/answer-questions AnswerBank sync warning:', saveErr);
          })
        : Promise.resolve(),
    ]);
    const updatedPlanStatus = await getExtensionPlanStatus(auth.userId);

    return setCorsHeaders(
      NextResponse.json(
        {
          success: true,
          answers,
          planStatus: updatedPlanStatus,
        },
        { headers: PRIVATE_HEADERS }
      ),
      req
    );
  } catch (err: any) {
    console.error('POST /api/extension/answer-questions Error:', err);
    return setCorsHeaders(
      NextResponse.json(
        { success: false, error: err?.message || 'Failed to answer questions' },
        { status: 500 }
      ),
      req
    );
  }
}
