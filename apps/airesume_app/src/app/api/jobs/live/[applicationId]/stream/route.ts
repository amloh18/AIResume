import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth-helpers';
import { getConnection } from '@/lib/database';
import { JobApplication } from '@/models';
import { mixedIdFilter } from '@/lib/utils/mixed-id';
import { getWorkerHealthUrl } from '@/lib/worker-health';
import { getCronSecrets } from '@/lib/auth/cronAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ applicationId: string }> }
) {
  const auth = await getAuthenticatedUser();
  if (!auth?.userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { applicationId } = await params;
  await getConnection();
  const appDoc = await JobApplication.findOne({
    _id: applicationId,
    userId: mixedIdFilter(auth.userId),
  })
    .select('_id')
    .lean();

  if (!appDoc) {
    return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  }

  const workerUrl = getWorkerHealthUrl();
  const secret = getCronSecrets()[0];
  if (!workerUrl || !secret) {
    return NextResponse.json({ error: 'Live watch worker not configured' }, { status: 503 });
  }

  const upstream = await fetch(`${workerUrl}/live/${encodeURIComponent(applicationId)}/stream`, {
    headers: {
      Authorization: `Bearer ${secret}`,
      Accept: 'text/event-stream',
    },
    cache: 'no-store',
  });

  if (!upstream.ok || !upstream.body) {
    return NextResponse.json({ error: 'Live stream unavailable' }, { status: 502 });
  }

  return new NextResponse(upstream.body, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
