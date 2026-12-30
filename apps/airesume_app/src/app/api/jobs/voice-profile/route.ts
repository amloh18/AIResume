import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { getAuthenticatedUser } from '@/lib/auth-helpers';
import { getConnection } from '@/lib/database';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await getAuthenticatedUser();
  if (!auth?.userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await getConnection();
  const db = mongoose.connection.db;
  if (!db) return NextResponse.json({ error: 'DB unavailable' }, { status: 500 });

  const profile = await db
    .collection('candidatevoiceprofiles')
    .findOne({ userId: String(auth.userId) });

  return NextResponse.json({
    success: true,
    profile: profile || {
      tonePreset: 'warm_conversational',
      styleNotes: '',
      writingSamples: [],
      rules: { neverMention: [], alwaysHighlight: [] },
      answerMemory: [],
    },
  });
}

export async function PUT(request: NextRequest) {
  const auth = await getAuthenticatedUser();
  if (!auth?.userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  await getConnection();
  const db = mongoose.connection.db;
  if (!db) return NextResponse.json({ error: 'DB unavailable' }, { status: 500 });

  const allowedTones = ['concise_direct', 'warm_conversational', 'technical_builder', 'executive'];
  const tonePreset = allowedTones.includes(body.tonePreset) ? body.tonePreset : 'warm_conversational';
  const now = new Date();

  const updateDoc = {
    userId: String(auth.userId),
    tonePreset,
    styleNotes: typeof body.styleNotes === 'string' ? body.styleNotes.slice(0, 1500) : '',
    writingSamples: Array.isArray(body.writingSamples) ? body.writingSamples.slice(0, 10) : [],
    rules: {
      neverMention: Array.isArray(body.rules?.neverMention) ? body.rules.neverMention.slice(0, 20) : [],
      alwaysHighlight: Array.isArray(body.rules?.alwaysHighlight) ? body.rules.alwaysHighlight.slice(0, 20) : [],
    },
    ...(Array.isArray(body.answerMemory) ? { answerMemory: body.answerMemory.slice(0, 100) } : {}),
    updatedAt: now,
  };

  const saved = await db.collection('candidatevoiceprofiles').findOneAndUpdate(
    { userId: String(auth.userId) },
    { $set: updateDoc, $setOnInsert: { createdAt: now } },
    { upsert: true, returnDocument: 'after' }
  );

  return NextResponse.json({ success: true, profile: saved });
}
