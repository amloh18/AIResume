import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { getAuthenticatedUser } from '@/lib/auth-helpers';
import { getConnection } from '@/lib/database';
import { JobApplication } from '@/models';
import { mixedIdFilter } from '@/lib/utils/mixed-id';
import { getWorkerHealthUrl } from '@/lib/worker-health';
import { getCronSecrets } from '@/lib/auth/cronAuth';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await getAuthenticatedUser();
  if (!auth?.userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  await getConnection();
  const db = mongoose.connection.db;
  if (!db) return NextResponse.json({ error: 'DB unavailable' }, { status: 500 });

  const jobApp = await JobApplication.findOne({
    _id: id,
    userId: mixedIdFilter(auth.userId),
  }).lean() as any;

  if (!jobApp) {
    return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  }

  const now = new Date();
  const editedAnswers = Array.isArray(body.editedAnswers) ? body.editedAnswers : [];

  await db.collection('applicationqueues').updateMany(
    { applicationId: String(id) },
    {
      $set: {
        mode: 'auto',
        status: 'pending',
        ...(editedAnswers.length > 0 ? { 'metadata.approvedAnswers': editedAnswers } : {}),
        updatedAt: now,
      },
    }
  );

  await JobApplication.updateOne(
    { _id: id },
    { $set: { internalStatus: 'queued', updatedAt: now } }
  );

  const workerUrl = getWorkerHealthUrl();
  const secret = getCronSecrets()[0];
  let triggered = false;
  if (workerUrl && secret) {
    const res = await fetch(`${workerUrl}/trigger/auto-apply`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(4000),
    }).catch(() => null);
    triggered = Boolean(res?.ok);
  }

  return NextResponse.json({ success: true, workerTriggered: triggered });
}
