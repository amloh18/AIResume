import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { getConnection } from '@/lib/database';
import { JobApplication } from '@/models';
import { authenticateRequest } from '@/lib/utils/auth-helpers-api';
import { mixedIdFilter } from '@/lib/utils/mixed-id';
import {
  persistQuestionAnswers,
  type AnswerBankSource,
} from '@/lib/jobs/extensionAnswerBank';

export const dynamic = 'force-dynamic';

/**
 * POST /api/jobs/[id]/answers
 *
 * Saves or marks as copied one or more question-answers on the given job
 * application (`JobApplication.screeningAnswers`) and mirrors them to the
 * user's reusable `User.answerBank`.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateRequest(request);
    if (!auth?.userId) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, error: 'Invalid job application id' }, { status: 400 });
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400 });
    }

    await getConnection();

    const jobApp = await JobApplication.findOne({
      _id: new mongoose.Types.ObjectId(id),
      userId: mixedIdFilter(auth.userId),
    }).lean<any>();

    if (!jobApp) {
      return NextResponse.json({ success: false, error: 'Job application not found' }, { status: 404 });
    }

    const rawList = Array.isArray(body.answers)
      ? body.answers
      : body.question && body.answer
        ? [
            {
              id: body.id,
              question: body.question,
              answer: body.answer,
              source: body.source,
              confidence: body.confidence,
              copiedAt: body.markCopied ? new Date() : body.copiedAt,
            },
          ]
        : [];

    if (rawList.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Provide question and answer (or answers array)' },
        { status: 400 }
      );
    }

    const validSource: AnswerBankSource =
      body.source === 'auto_apply' || body.source === 'ai' || body.source === 'copied' || body.source === 'manual'
        ? body.source
        : body.markCopied
          ? 'copied'
          : 'manual';

    const entries = rawList
      .filter((item: any) => typeof item?.question === 'string' && typeof item?.answer === 'string')
      .map((item: any) => ({
        id: typeof item.id === 'string' ? item.id : undefined,
        question: item.question,
        answer: item.answer,
        source:
          item.source === 'auto_apply' || item.source === 'ai' || item.source === 'copied' || item.source === 'manual'
            ? item.source
            : validSource,
        confidence: typeof item.confidence === 'number' ? item.confidence : undefined,
        copiedAt: item.copiedAt || (body.markCopied ? new Date() : undefined),
      }));

    const result = await persistQuestionAnswers({
      userId: auth.userId,
      entries,
      source: validSource,
      applicationId: String(jobApp._id),
      jobTitle: jobApp.jobTitle,
      company: jobApp.company,
      saveToUserBank: body.saveToUserBank !== false,
    });

    return NextResponse.json({
      success: true,
      screeningAnswers: result.screeningAnswers,
    });
  } catch (err: any) {
    console.error('POST /api/jobs/[id]/answers Error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to save answers' },
      { status: 500 }
    );
  }
}
