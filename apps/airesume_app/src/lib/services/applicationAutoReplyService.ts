/**
 * Auto-reply to employer email that arrives on a user's application mailbox.
 *
 * The assigned Stalwart address exists so employers can reach the candidate. Most
 * acknowledgement and scheduling mails need no reply at all, but leaving them
 * unanswered reads as silence; this sends a single, strictly factual acknowledgement
 * so the recruiter knows the message arrived and is being handled.
 *
 * Rules (all enforced here, not by callers):
 *   - only mail that matched one of the user's applications;
 *   - never to no-reply / bounce / automated senders — nothing reads it;
 *   - never to a rejection or an offer. A canned "thanks, I'll follow up" in response
 *     to a decision is worse than silence, and it is the one place a wrong answer
 *     costs the candidate the role;
 *   - at most one automatic reply per thread, so a recruiter's follow-up chain cannot
 *     turn into a loop between two auto-responders;
 *   - the body invents nothing: no dates, no documents, no availability — only that
 *     the message was received and will be answered personally.
 *
 * The outbound message is also recorded as a Communication so it appears in the
 * Comms tab next to the message it answers.
 */

import mongoose from 'mongoose';
import Communication, { type CommunicationClassification } from '@/models/Communication';
import JobApplication from '@/models/JobApplication';
import User from '@/models/User';
import { log } from '@/lib/structured-logger';

export const AUTO_REPLY_AUTOMATION_ID = 'application-auto-reply';

/** Senders that never have a human reading the reply. */
const NO_REPLY_PATTERN =
  /^(no-?reply|do-?not-?reply|donotreply|notifications?|automated|mailer-daemon|postmaster|bounce[s]?)([+._-].*)?@/i;

/** Classifications that must never receive an automatic answer. */
const NEVER_AUTO_REPLY: CommunicationClassification[] = ['REJECTION', 'OFFER', 'MARKETING', 'SYSTEM'];

export interface AutoReplyInput {
  userId: string;
  /** The inbound message that was just stored. */
  message: {
    /** RFC 5322 Message-ID of the inbound mail. */
    messageId: string;
    /** JMAP thread id, when the server exposes one. */
    threadId?: string;
    subject: string;
    senderEmail: string;
    senderName?: string;
  };
  classification: CommunicationClassification;
  applicationId?: string;
  jobId?: string;
  /** Id of the stored inbound Communication, for logging/linking. */
  communicationId?: string;
}

export interface AutoReplyResult {
  sent: boolean;
  reason?: string;
}

function replySubject(subject: string): string {
  const base = (subject || '').replace(/^\s*((re|aw|fw|fwd)\s*:\s*)+/i, '').trim();
  return `Re: ${base || 'Your message'}`;
}

/**
 * Send the acknowledgement if every rule allows it. Never throws: ingestion must not
 * fail because an automatic reply could not be delivered.
 */
export async function maybeAutoReplyToApplicationEmail(
  input: AutoReplyInput
): Promise<AutoReplyResult> {
  const { userId, message, classification, applicationId, jobId, communicationId } = input;

  try {
    if (!message?.senderEmail || !message?.messageId) {
      return { sent: false, reason: 'missing sender or message id' };
    }

    if (NEVER_AUTO_REPLY.includes(classification)) {
      return { sent: false, reason: `classification ${classification} is never auto-answered` };
    }

    // An application is the evidence that this is a real employer conversation rather
    // than a newsletter that happened to land in the mailbox.
    if (!applicationId) {
      return { sent: false, reason: 'message is not linked to an application' };
    }

    if (NO_REPLY_PATTERN.test(message.senderEmail.trim())) {
      return { sent: false, reason: 'sender does not accept replies' };
    }

    const user: any = await User.findById(userId)
      .select('email firstName lastName stalwartEmail applicationEmail')
      .lean();
    if (!user) return { sent: false, reason: 'user not found' };

    if (user.applicationEmail?.autoReply === false) {
      return { sent: false, reason: 'disabled by the user' };
    }

    const from = user.stalwartEmail || user.email;
    if (!from || !String(from).includes('@')) {
      return { sent: false, reason: 'no application mailbox assigned' };
    }

    // One automatic reply per thread/candidate message, whichever identifier the
    // server gave us. A double-ingestion or a follow-up chain therefore cannot loop.
    const alreadyReplied = await Communication.findOne({
      userId,
      direction: 'outbound',
      automationId: AUTO_REPLY_AUTOMATION_ID,
      $or: [
        { inReplyTo: message.messageId },
        ...(message.threadId ? [{ jmapThreadId: message.threadId }] : []),
      ],
    })
      .select('_id')
      .lean();

    if (alreadyReplied) {
      return { sent: false, reason: 'thread already acknowledged' };
    }

    const application: any = applicationId
      ? await JobApplication.findById(applicationId).select('jobTitle company').lean()
      : null;

    const jobTitle = application?.jobTitle || '';
    const company = application?.company || '';
    const role = jobTitle && company ? `${jobTitle} at ${company}` : jobTitle || company;
    const candidateName = [user.firstName, user.lastName].filter(Boolean).join(' ') || 'the candidate';

    const textBody = [
      'Hello,',
      '',
      role
        ? `Thank you for your message regarding my application for ${role}. I have received it and will reply personally as soon as I can.`
        : 'Thank you for your message. I have received it and will reply personally as soon as I can.',
      '',
      'Kind regards,',
      candidateName,
    ].join('\n');

    const htmlBody = `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.6;color:#1a202c;">
        <p>Hello,</p>
        <p>
          ${
            role
              ? `Thank you for your message regarding my application for <strong>${escapeHtml(role)}</strong>.`
              : 'Thank you for your message.'
          }
          I have received it and will reply personally as soon as I can.
        </p>
        <p>Kind regards,<br>${escapeHtml(candidateName)}</p>
      </div>
    `;

    const { sendEmailViaJmap, sendEmailViaSmtp } = await import('@/lib/services/jmapService');

    const payload = {
      from,
      fromName: candidateName,
      to: [message.senderEmail],
      subject: replySubject(message.subject),
      textBody,
      htmlBody,
      inReplyTo: message.messageId,
      references: [message.messageId],
    };

    let sent = false;
    let providerMessageId: string | undefined;
    let failure: string | undefined;

    const jmapResult: { success: boolean; messageId?: string; error?: string } = await sendEmailViaJmap(
      payload
    ).catch((err: any) => ({ success: false, error: err?.message || 'JMAP send failed' }));
    if (jmapResult.success) {
      sent = true;
      providerMessageId = jmapResult.messageId;
    } else {
      failure = jmapResult.error;
      // SMTP submission is the fallback for setups where the JMAP account is not
      // reachable from the worker but the submission port is.
      const smtpResult: { success: boolean; messageId?: string; error?: string } = await sendEmailViaSmtp(
        payload
      ).catch((err: any) => ({ success: false, error: err?.message || 'SMTP send failed' }));
      if (smtpResult.success) {
        sent = true;
        providerMessageId = smtpResult.messageId;
      } else {
        failure = `${failure || 'JMAP failed'}; ${smtpResult.error || 'SMTP failed'}`;
      }
    }

    if (!sent) {
      log.warn(`[AutoReply] Could not answer ${message.senderEmail}: ${failure}`);
      return { sent: false, reason: failure };
    }

    // Record the sent reply so the Comms tab shows the full conversation and the
    // per-thread guard above stays accurate on later polls.
    await Communication.create({
      userId,
      jmapThreadId: message.threadId,
      messageId: providerMessageId || `${AUTO_REPLY_AUTOMATION_ID}-${message.messageId}`,
      inReplyTo: message.messageId,
      references: [message.messageId],
      direction: 'outbound',
      type: 'automated',
      status: 'sent',
      subject: replySubject(message.subject),
      bodySnippet: textBody.slice(0, 500),
      textBody,
      htmlBody,
      senderEmail: from,
      senderName: candidateName,
      recipients: [{ email: message.senderEmail, name: message.senderName, type: 'to' }],
      jobId,
      applicationId,
      classification,
      classificationConfidence: 1,
      matchConfidence: 'high',
      isRead: true,
      isStarred: false,
      hasAttachments: false,
      isAutomated: true,
      automationId: AUTO_REPLY_AUTOMATION_ID,
      sentAt: new Date(),
      receivedAt: new Date(),
      providerMessageId,
    }).catch((err: any) => {
      // The reply was delivered; a bookkeeping failure must not undo that.
      log.warn('[AutoReply] Reply sent but could not be recorded:', err?.message);
    });

    log.info(
      `[AutoReply] Acknowledged ${classification} from ${message.senderEmail}` +
        (communicationId ? ` (inbound ${communicationId})` : '')
    );

    return { sent: true };
  } catch (err: any) {
    log.warn('[AutoReply] Unexpected failure:', err?.message);
    return { sent: false, reason: err?.message };
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Type guard used by callers that already have a Mongoose document. */
export function isObjectId(value: unknown): boolean {
  return typeof value === 'string' && mongoose.Types.ObjectId.isValid(value);
}
