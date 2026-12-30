import { NextRequest, NextResponse } from 'next/server';
import { runCron } from '@/lib/cron/runCron';
import { getWorkerHealthUrl } from '@/lib/worker-health';
import { getCronSecrets } from '@/lib/auth/cronAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Delegates relative/lifecycle EmailAutomation sweeps to private resumebuilder-worker.
 */
export async function GET(request: NextRequest) {
  return runCron('process-triggers', request, async () => {
    const workerUrl = getWorkerHealthUrl();
    const secret = getCronSecrets()[0];
    if (!workerUrl || !secret) {
      return NextResponse.json({ success: false, error: 'Worker trigger unconfigured' }, { status: 503 });
    }

    const res = await fetch(`${workerUrl}/trigger/campaigns?sweep=automations`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ forceAutomationSweep: true }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json().catch(() => ({ ok: res.ok }));
    return NextResponse.json({ success: res.ok, worker: data }, { status: res.ok ? 200 : 502 });
  });
}

export async function POST(request: NextRequest) {
  return GET(request);
}
