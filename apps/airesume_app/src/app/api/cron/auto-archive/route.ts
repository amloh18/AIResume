import { NextRequest, NextResponse } from 'next/server';
import { runCron } from '@/lib/cron/runCron';
import { ensureConnection } from '@/lib/database';
import { autoArchiveStaleAppliedJobs, AUTO_ARCHIVE_AFTER_DAYS } from '@/lib/services/autoArchiveAppliedJobsService';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * GET / POST /api/cron/auto-archive
 *
 * Automatically moves applications that have remained in `applied` stage
 * for >= 30 days into the `archived` state.
 */
export async function GET(request: NextRequest) {
  return runCron('auto-archive', request, async () => {
    try {
      await ensureConnection();
      const result = await autoArchiveStaleAppliedJobs({
        daysThreshold: AUTO_ARCHIVE_AFTER_DAYS,
      });

      return NextResponse.json({
        success: true,
        thresholdDays: AUTO_ARCHIVE_AFTER_DAYS,
        archivedCount: result.archivedCount,
        archivedIds: result.archivedIds,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      return NextResponse.json(
        {
          success: false,
          error: err?.message || 'Failed to auto-archive stale applied jobs',
          timestamp: new Date().toISOString(),
        },
        { status: 500 }
      );
    }
  });
}

export async function POST(request: NextRequest) {
  return GET(request);
}
