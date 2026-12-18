import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/utils/auth-helpers-api';
import { getDb } from '@/lib/db';
import { enrichAndPersistJobDescription } from '@/lib/jobs/enrichJobDescription';

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request);
    if (!auth?.userId) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const jobId = typeof body.jobId === 'string' ? body.jobId.trim() : undefined;
    const jobApplicationId = typeof body.jobApplicationId === 'string' ? body.jobApplicationId.trim() : undefined;
    const jobUrl = typeof body.jobUrl === 'string' ? body.jobUrl.trim() : undefined;

    if (!jobId && !jobApplicationId && !jobUrl) {
      return NextResponse.json(
        { success: false, error: 'Provide jobId, jobApplicationId, or jobUrl' },
        { status: 400 }
      );
    }

    const db = await getDb();
    const enriched = await enrichAndPersistJobDescription({
      db,
      jobId,
      jobApplicationId,
      jobUrl,
      userId: auth.userId,
    });

    if (!enriched) {
      return NextResponse.json({ success: false, enriched: false });
    }

    return NextResponse.json({
      success: true,
      enriched: true,
      description: enriched.html,
      descriptionText: enriched.text,
      source: enriched.source,
    });
  } catch (error: any) {
    console.error('[API] POST /api/jobs/enrich-description error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to enrich job description' },
      { status: 500 }
    );
  }
}
