import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { getAuthenticatedUser } from '@/lib/auth-helpers';
import { getConnection } from '@/lib/database';
import { JobApplication } from '@/models';
import { mixedIdFilter } from '@/lib/utils/mixed-id';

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

  const stageLogFilter: Record<string, any> = {
    applicationId: String(id),
    undoneAt: { $exists: false },
  };
  if (body.stageLogId && mongoose.isValidObjectId(body.stageLogId)) {
    stageLogFilter._id = new mongoose.Types.ObjectId(body.stageLogId);
  }

  const latestLog = await db
    .collection('stagechangelogs')
    .findOne(stageLogFilter, { sort: { createdAt: -1 } });

  if (!latestLog || !latestLog.previousStage) {
    return NextResponse.json({ error: 'No revertible stage change found' }, { status: 404 });
  }

  const now = new Date();
  await Promise.all([
    JobApplication.updateOne(
      { _id: id },
      { $set: { status: latestLog.previousStage, updatedAt: now } }
    ),
    db.collection('stagechangelogs').updateOne(
      { _id: latestLog._id },
      { $set: { undoneAt: now, undoneBy: String(auth.userId) } }
    ),
  ]);

  return NextResponse.json({
    success: true,
    revertedTo: latestLog.previousStage,
  });
}
