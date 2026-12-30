import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { getConnection } from '@/lib/database';
import { getWorkerHealthUrl } from '@/lib/worker-health';
import { getCronSecrets } from '@/lib/auth/cronAuth';

export interface CommunicationEmailIntent {
  idempotencyKey?: string;
  category: 'system' | 'notification' | 'lifecycle';
  sourceType:
    | 'auth'
    | 'automation'
    | 'notification'
    | 'daily_report'
    | 'workday_notice'
    | 'recruiter_mirror'
    | 'admin_test';
  templateKey: string;
  priority?: 0 | 1 | 2 | 3;
  toEmail: string;
  userId?: string;
  subjectOverride?: string;
  fromName?: string;
  fromEmail?: string;
  replyTo?: string;
  payload?: Record<string, any>;
  scheduledFor?: Date;
}

/**
 * Enqueue-only bridge from public AIResume web app to the private worker.
 * Zero SMTP configuration, zero nodemailer transport, zero email HTML templates live here.
 */
export async function enqueueCommunicationEmailIntent(
  intent: CommunicationEmailIntent
): Promise<{ success: boolean; queuedId?: string; error?: string }> {
  const email = String(intent.toEmail || '').trim().toLowerCase();
  if (!email || !email.includes('@')) {
    return { success: false, error: 'Valid recipient email is required' };
  }

  const idempotencyKey =
    intent.idempotencyKey || `web:${intent.templateKey}:${email}:${crypto.randomUUID()}`;

  try {
    await getConnection();
    const db = mongoose.connection.db;
    if (db) {
      const now = new Date();
      await db.collection('communicationemailqueues').updateOne(
        { idempotencyKey },
        {
          $setOnInsert: {
            idempotencyKey,
            category: intent.category,
            sourceType: intent.sourceType,
            templateKey: intent.templateKey,
            priority: intent.priority ?? (intent.category === 'system' ? 0 : 1),
            toEmail: email,
            userId: intent.userId,
            subjectOverride: intent.subjectOverride,
            fromName: intent.fromName,
            fromEmail: intent.fromEmail,
            replyTo: intent.replyTo,
            payload: intent.payload || {},
            scheduledFor: intent.scheduledFor || now,
            status: 'queued',
            attempts: 0,
            maxAttempts: 3,
            lockedAt: null,
            lockedBy: null,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true }
      );
    }

    // Wake the private worker immediately when configured (P0 auth codes deliver <2s)
    const workerUrl = getWorkerHealthUrl();
    const secret = getCronSecrets()[0];
    if (workerUrl && secret) {
      void fetch(`${workerUrl}/trigger/communication-email`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
        },
        body: db ? '{}' : JSON.stringify({ ...intent, idempotencyKey, toEmail: email }),
        signal: AbortSignal.timeout(4000),
      }).catch(() => {});
    }

    return { success: true, queuedId: idempotencyKey };
  } catch (error: any) {
    return { success: false, error: error?.message || 'Failed queuing communication email' };
  }
}
