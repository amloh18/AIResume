import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { getConnection } from '@/lib/database';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function verifyUnsubscribeToken(payload: string, sig: string): boolean {
  const secret = (
    process.env.EMAIL_TRACKING_SECRET ||
    process.env.CRON_SECRET ||
    process.env.CRON_API_KEY ||
    ''
  ).trim();
  if (!secret || !sig) return !secret; // Allow dev when signing secret is unset
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  if (expected.length !== sig.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
}

async function applyUnsubscribe(email: string, scope: string, campaignId?: string, deliveryId?: string) {
  await getConnection();
  const db = mongoose.connection.db;
  if (!db) throw new Error('Database unavailable');

  const normalized = email.trim().toLowerCase();
  const now = new Date();
  const effectiveScope = scope === 'all_non_security' ? 'all_non_security' : 'marketing_and_lifecycle';

  await Promise.all([
    db.collection('emailsuppressions').updateOne(
      { email: normalized },
      {
        $set: {
          email: normalized,
          reason: effectiveScope === 'all_non_security' ? 'unsubscribed_all' : 'unsubscribed_marketing',
          scope: effectiveScope,
          sourceCampaignId: campaignId || undefined,
          sourceDeliveryId: deliveryId || undefined,
          suppressedAt: now,
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true }
    ),
    db.collection('users').updateOne(
      { email: normalized },
      { $set: { 'settings.notifications.email': false, updatedAt: now } }
    ),
    db.collection('adminusers').updateOne(
      { email: normalized },
      {
        $set: {
          'emailCampaigns.unsubscribed': true,
          'emailCampaigns.unsubscribedAt': now,
        },
      }
    ),
    ...(campaignId && mongoose.isValidObjectId(campaignId)
      ? [
          db.collection('emailcampaigns').updateOne(
            { _id: new mongoose.Types.ObjectId(campaignId) },
            { $inc: { 'performance.unsubscribed': 1, unsubscribedCount: 1 } }
          ),
        ]
      : []),
  ]);
}

export async function POST(request: NextRequest) {
  try {
    const search = request.nextUrl.searchParams;
    let body: Record<string, any> = {};
    const contentType = request.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      body = await request.json().catch(() => ({}));
    } else if (contentType.includes('application/x-www-form-urlencoded')) {
      const form = await request.formData().catch(() => null);
      if (form) {
        form.forEach((v, k) => {
          body[k] = String(v);
        });
      }
    }

    const email = String(search.get('email') || body.email || '').trim().toLowerCase();
    const scope = String(search.get('scope') || body.scope || 'marketing_and_lifecycle');
    const campaignId = String(search.get('c') || body.c || '');
    const deliveryId = String(search.get('d') || body.d || '');
    const sig = String(search.get('sig') || body.sig || '');

    if (!email || !email.includes('@')) {
      return NextResponse.json({ success: false, error: 'Invalid email address' }, { status: 400 });
    }

    if (!verifyUnsubscribeToken(`${email}:${scope}:${campaignId}`, sig)) {
      return NextResponse.json({ success: false, error: 'Invalid or expired unsubscribe token' }, { status: 403 });
    }

    await applyUnsubscribe(email, scope, campaignId || undefined, deliveryId || undefined);
    return NextResponse.json({ success: true, email, unsubscribed: true });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error?.message || 'Unsubscribe failed' }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  const search = request.nextUrl.searchParams;
  const email = String(search.get('email') || '').trim().toLowerCase();
  const scope = String(search.get('scope') || 'marketing_and_lifecycle');
  const campaignId = String(search.get('c') || '');
  const deliveryId = String(search.get('d') || '');
  const sig = String(search.get('sig') || '');

  if (!email || !sig || !verifyUnsubscribeToken(`${email}:${scope}:${campaignId}`, sig)) {
    return NextResponse.json({ success: false, error: 'Invalid unsubscribe request' }, { status: 400 });
  }

  await applyUnsubscribe(email, scope, campaignId || undefined, deliveryId || undefined);
  return NextResponse.json({ success: true, email, unsubscribed: true });
}
