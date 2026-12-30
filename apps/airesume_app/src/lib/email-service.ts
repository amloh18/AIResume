import {
  EMAIL_BRAND,
  getVerificationCopy,
  resolveVerificationPurpose,
  VerificationPurpose,
} from './email-templates';
import { enqueueCommunicationEmailIntent } from './worker-email-client';

export interface VerificationEmailContext {
  firstName?: string;
  expiryMinutes?: number;
  maxAttempts?: number;
  requestedAt?: Date;
  device?: string;
  ipAddress?: string;
  isSetup?: boolean;
}

/**
 * Web app email transport is strictly enqueue-only: it never opens SMTP connections or renders
 * proprietary email templates. Private rendering and delivery run in resumebuilder-worker.
 */
export const createTransporter = (): null => null;

export async function sendEmailVerification(email: string, verificationLink: string, firstName: string) {
  return enqueueCommunicationEmailIntent({
    category: 'system',
    sourceType: 'auth',
    templateKey: 'email_verification',
    priority: 0,
    toEmail: email,
    payload: {
      firstName,
      link: verificationLink,
    },
  });
}

export async function sendPasswordResetEmail(email: string, resetLink: string, firstName: string) {
  return enqueueCommunicationEmailIntent({
    category: 'system',
    sourceType: 'auth',
    templateKey: 'password_reset',
    priority: 0,
    toEmail: email,
    payload: {
      firstName,
      link: resetLink,
    },
  });
}

export async function testEmailService() {
  return {
    success: true,
    message: 'Web tier delegates email delivery to private resumebuilder-worker',
  };
}

export async function sendEmail({
  to,
  subject,
  text,
  html,
  from,
}: {
  to: string;
  subject: string;
  text: string;
  html: string;
  from?: string;
}) {
  return enqueueCommunicationEmailIntent({
    category: 'notification',
    sourceType: 'notification',
    templateKey: 'notification',
    priority: 1,
    toEmail: to,
    subjectOverride: subject,
    fromEmail: from,
    payload: {
      htmlContent: html,
      textContent: text,
      subject,
    },
  });
}

export function getEmailServiceStatus() {
  return {
    configured: Boolean(process.env.WORKER_HEALTH_URL || process.env.APPLICATION_WORKER_URL),
    provider: 'resumebuilder-worker',
    message: `Communication emails delegate to private worker (${EMAIL_BRAND.productName})`,
  };
}

export async function sendVerificationCode(
  email: string,
  code: string,
  type: VerificationPurpose = 'passwordless-login',
  context: VerificationEmailContext = {}
): Promise<{ success: boolean; error?: string }> {
  const purpose = resolveVerificationPurpose(type, context.isSetup);
  const copy = getVerificationCopy(purpose);

  return enqueueCommunicationEmailIntent({
    category: 'system',
    sourceType: 'auth',
    templateKey: 'verification_code',
    priority: 0,
    toEmail: email,
    subjectOverride: copy.subject,
    payload: {
      code,
      purpose,
      firstName: context.firstName,
      expiryMinutes: context.expiryMinutes ?? 10,
      maxAttempts: context.maxAttempts,
      requestedAt: (context.requestedAt ?? new Date()).toISOString(),
      device: context.device,
      ipAddress: context.ipAddress,
      isSetup: context.isSetup,
    },
  });
}
