import { NextRequest, NextResponse } from 'next/server';
import { runCron } from '@/lib/cron/runCron';
import { dailyAutoApplyService } from '@/lib/services/dailyAutoApplyService';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Scheduled Daily Job Application cron endpoint.
 * Runs every ~10 minutes to:
 *  1. Paced-queue matching jobs inside each Focused user's configured time window
 *  2. Count applications from the user's daily Auto-Apply quota
 *  3. Send the user's daily metrics report email after their window closes
 */
export async function GET(request: NextRequest) {
  return runCron('daily-auto-apply', request, async () => {
    try {
      const result = await dailyAutoApplyService.runDailyAutoApplyTick();
      return NextResponse.json({
        success: true,
        timestamp: new Date().toISOString(),
        ...result,
      });
    } catch (error: any) {
      return NextResponse.json(
        {
          success: false,
          error: error?.message || 'Daily Auto-Apply cron failed',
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
