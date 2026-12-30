import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth-helpers';
import { getConnection } from '@/lib/database';
import { JobApplication } from '@/models';
import { mixedIdFilter } from '@/lib/utils/mixed-id';
import { getWorkerHealthUrl } from '@/lib/worker-health';
import { getCronSecrets } from '@/lib/auth/cronAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(
  request: NextRequest,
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

  const body = await request.json().catch(() => ({}));
  const action = body.action === 'input' || body.action === 'resume' || body.action === 'abort' ? body.action : null;
  if (!action) {
    return NextResponse.json({ error: 'Invalid control action' }, { status: 400 });
  }

  const workerUrl = getWorkerHealthUrl();
  const secret = getCronSecrets()[0];
  if (!workerUrl || !secret) {
    return NextResponse.json({ error: 'Worker control unavailable' }, { status: 503 });
  }

  const upstream = await fetch(
    `${workerUrl}/live/${encodeURIComponent(applicationId)}/${action}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body.payload || {}),
      signal: AbortSignal.timeout(5000),
    }
  );

  const data = await upstream.json().catch(() => ({ ok: upstream.ok }));
  return NextResponse.json(data, { status: upstream.ok ? 200 : upstream.status });
}
