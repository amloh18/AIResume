// /api/cron/auto-apply — nudges the external private application worker and reports queue counts.
//
// Background processing lives in the separate private worker service (resumebuilder-worker), which
// polls `ApplicationQueue` continuously and accepts `POST /trigger/auto-apply` on its internal
// health/control port when `WORKER_HEALTH_URL` (or `APPLICATION_WORKER_URL`) is configured.

import { NextRequest, NextResponse } from 'next/server';
import { runCron } from '@/lib/cron/runCron';
import { ensureConnection } from '@/lib/database';
import { getCronSecrets } from '@/lib/auth/cronAuth';
import { getWorkerHealthUrl } from '@/lib/worker-health';
import ApplicationQueue from '@/models/ApplicationQueue';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function triggerAndSummarize() {
  const startedAt = Date.now();
  await ensureConnection();

  const [queued, processing, failed] = await Promise.all([
    ApplicationQueue.countDocuments({ status: 'queued' }),
    ApplicationQueue.countDocuments({ status: 'processing' }),
    ApplicationQueue.countDocuments({ status: 'failed' }),
  ]);

  const workerUrl = getWorkerHealthUrl();
  const secret = getCronSecrets()[0];
  let triggered = false;
  let triggerStatus: number | null = null;
  let triggerError: string | undefined;

  if (workerUrl && secret) {
    try {
      const res = await fetch(`${workerUrl}/trigger/auto-apply`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(5000),
      });
      triggerStatus = res.status;
      triggered = res.ok;
      if (!res.ok) {
        triggerError = `Worker responded ${res.status}`;
      }
    } catch (err: any) {
      triggerError = err?.message || 'Worker unreachable';
    }
  }

  return {
    success: true,
    workerConfigured: Boolean(workerUrl),
    triggered,
    triggerStatus,
    ...(triggerError ? { triggerError } : {}),
    queue: { queued, processing, failed },
    durationMs: Date.now() - startedAt,
    timestamp: new Date().toISOString(),
  };
}

export async function GET(request: NextRequest) {
  return runCron('auto-apply', request, async () => {
    try {
      return NextResponse.json(await triggerAndSummarize());
    } catch (err: any) {
      return NextResponse.json(
        {
          success: false,
          error: err?.message || 'Failed to trigger application worker',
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
