/**
 * Email Ingestion Service
 *
 * Polls Stalwart JMAP for new inbound emails, processes them through:
 * 1. Parse/extract headers
 * 2. Classify intent (interview, rejection, offer, etc.)
 * 3. Match to existing applications
 * 4. Create/update Communication records
 * 5. Update application status if high-confidence
 * 6. Trigger notifications
 */

import mongoose from 'mongoose';
import { getEmails, searchEmails, markAsRead, resolveBodyText, type JmapEmail } from '@/lib/services/jmapService';
import { Communication, type CommunicationClassification, type MatchConfidence } from '@/models/Communication';
import User from '@/models/User';
import { EmailAccount } from '@/models/TrackerEmail';
import { log } from '@/lib/structured-logger';


// ============================================================================
// Configuration
// ============================================================================

const INGESTION_CONFIG = {
  POLL_INTERVAL_MS: 30000, // 30 seconds
  BATCH_SIZE: 20,
  MAX_CONCURRENT: 1,
  RETRY_DELAY_MS: 5000,
  MAX_RETRIES: 3,
  /**
   * Ceiling for the failure backoff. The poll loop used to be a fixed `setInterval(30s)` that logged a
   * full stack trace on every tick, so an unreachable JMAP host produced an unbounded stream of
   * identical errors and hammered a dead endpoint forever. Backoff replaces that.
   */
  MAX_BACKOFF_MS: 300_000, // 5 minutes
  /** Delay before the first poll after boot, so MongoDB has a chance to connect. */
  STARTUP_DELAY_MS: 5000,
};

// ============================================================================
// Classification
// ============================================================================

interface ClassificationResult {
  classification: CommunicationClassification;
  confidence: number;
  reasons: string[];
}

const CLASSIFICATION_PATTERNS: Array<{
  classification: CommunicationClassification;
  patterns: RegExp[];
  confidence: number;
}> = [
  {
    classification: 'INTERVIEW_INVITATION',
    patterns: [
      /\b(interview|schedule a call|phone screen|technical screen|calendly|goodtime\.io|invite you to|would love to speak)\b/i,
    ],
    confidence: 0.95,
  },
  {
    classification: 'OFFER',
    patterns: [
      /\b(offer of employment|job offer|pleased to offer|formal offer|compensation details|welcome to the team)\b/i,
    ],
    confidence: 0.96,
  },
  {
    classification: 'REJECTION',
    patterns: [
      /\b(not moving forward|pursue other candidates|decided not to proceed|regret to inform|unsuccessful|position has been filled)\b/i,
    ],
    confidence: 0.96,
  },
  {
    classification: 'APPLICATION_ACKNOWLEDGEMENT',
    patterns: [
      /\b(thank you for applying|received your application|application received|we have received your resume)\b/i,
    ],
    confidence: 0.98,
  },
  {
    classification: 'RECRUITER_MESSAGE',
    patterns: [
      /\b(recruiter|talent acquisition|human resources|hr team|hiring manager)\b/i,
    ],
    confidence: 0.7,
  },
  {
    classification: 'FOLLOW_UP',
    patterns: [
      /\b(follow up|following up|checking in|just checking|any updates|following-up)\b/i,
    ],
    confidence: 0.85,
  },
  {
    classification: 'ASSESSMENT',
    patterns: [
      /\b(assessment|test|challenge|assignment|coding|technical test|hackerrank|codility)\b/i,
    ],
    confidence: 0.85,
  },
  {
    classification: 'REQUEST_FOR_INFORMATION',
    patterns: [
      /\b(could you provide|please send|additional information|references|background check)\b/i,
    ],
    confidence: 0.8,
  },
];

function classifyEmail(subject: string, body: string): ClassificationResult {
  const combined = `${subject}\n${body}`;
  const reasons: string[] = [];

  for (const { classification, patterns, confidence } of CLASSIFICATION_PATTERNS) {
    for (const pattern of patterns) {
      if (pattern.test(combined)) {
        reasons.push(`Pattern matched: ${pattern.source.substring(0, 50)}`);
        return { classification, confidence, reasons };
      }
    }
  }

  return {
    classification: 'UNKNOWN',
    confidence: 0.3,
    reasons: ['No classification pattern matched'],
  };
}

// ============================================================================
// Matching
// ============================================================================

interface MatchResult {
  jobId: string | null;
  applicationId: string | null;
  confidence: MatchConfidence;
  score: number;
}

const UNMATCHED: MatchResult = { jobId: null, applicationId: null, confidence: 'unmatched', score: 0 };

/** Below this, a match is noise: it would set an association the UI would then show as fact. */
const MIN_MATCH_SCORE = 30;

/**
 * Whole-word (well, whole-token) containment.
 *
 * The previous matcher used `emailText.includes(companyNorm)`, which scores "Meta" against
 * "metadata" and a company called "AI" against every message that mentions email. A wrong match is
 * worse than no match — it files a stranger's mail under a real application — so terms are only
 * counted when they appear as a standalone token, and only when long enough to be distinctive.
 */
function containsTerm(haystack: string, term: string): boolean {
  if (term.length < 3) return false;
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(haystack);
}

/** "Build AI Resume" → "buildairesume", so a company name can be compared against a sender domain. */
function domainSlug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * The user's identity keys, in every form the data may hold.
 *
 * `JobApplication.userId` is declared `Schema.Types.Mixed`, and Mongoose applies **no casting** to a
 * Mixed path: a query written with a string never matches a document that stored an ObjectId, and
 * every create path stores an ObjectId. Querying both forms is what makes this join work at all —
 * without it the application list came back empty and every email was `unmatched`.
 */
function userKeysFor(userId: string | mongoose.Types.ObjectId): (string | mongoose.Types.ObjectId)[] {
  if (typeof userId !== 'string') return [userId];
  return mongoose.Types.ObjectId.isValid(userId)
    ? [userId, new mongoose.Types.ObjectId(userId)]
    : [userId];
}

/** `Communication.userId` is a real ObjectId path, so it casts — feed it only valid keys or it throws. */
function objectIdKeysFor(userId: string | mongoose.Types.ObjectId): mongoose.Types.ObjectId[] {
  if (userId instanceof mongoose.Types.ObjectId) return [userId];
  return mongoose.Types.ObjectId.isValid(userId) ? [new mongoose.Types.ObjectId(userId)] : [];
}

/**
 * Resolve an inbound email to one of the user's applications.
 *
 * Matching is done against `JobApplication` — the fields the application already carries. The
 * previous implementation joined through the `Job` catalog collection using `JobApplication.jobId`
 * as a Mongo `_id`, which could not work:
 *   - no create path in the app ever writes `JobApplication.jobId`, so the `$in` was always empty;
 *   - the `Job` documents it then read expose `jobTitle` / `company` as **strings** and contacts as
 *     `contacts[]`, while the matcher read `job.title`, `job.company.name` and
 *     `job.contactDetails.email` — three paths that do not exist, so every score was 0.
 * Both faults produced the same symptom: every message came back `unmatched`, which is why nothing
 * ever appeared under a job in the tracker.
 *
 * Throughout this codebase `jobId` denotes the `JobApplication._id` (`ApplicationJourney.jobId`,
 * `EmailMessage.jobId`, `StageChangeLog.jobId`, the `/api/jobs` tracker listing), so that is what is
 * returned for both keys — every consumer that filters on either one then finds the message.
 */
async function matchToApplication(
  userId: string | mongoose.Types.ObjectId,
  senderEmail: string,
  senderDomain: string,
  subject: string,
  threadMessageIds: string[] = []
): Promise<MatchResult> {
  try {
    // Dynamic model import to avoid circular dependencies
    const JobApplication = mongoose.model('JobApplication');
    const userKeys = userKeysFor(userId);

    // Most-recent-first, so a long application history cannot push the relevant record past the limit.
    const applications = await JobApplication.find({ userId: { $in: userKeys } })
      .sort({ updatedAt: -1 })
      .limit(200)
      .lean();

    if (applications.length === 0) return UNMATCHED;

    // ── 1. Thread continuity ────────────────────────────────────────────
    // The highest-precision signal, and the only one that survives a recruiter replying from a
    // different domain: if this message answers mail already tied to an application, it belongs to
    // that same application.
    const commUserKeys = objectIdKeysFor(userId);
    if (threadMessageIds.length > 0 && commUserKeys.length > 0) {
      // The explicit result type is required: `Communication` is exported as a union of two `Model`
      // branches, so `findOne(...).lean()` otherwise resolves to a union that includes an array.
      const prior = (await Communication.findOne({
        userId: { $in: commUserKeys },
        messageId: { $in: threadMessageIds },
        applicationId: { $ne: null },
      })
        .sort({ receivedAt: -1 })
        .lean()) as { applicationId?: unknown } | null;

      const priorAppId = prior?.applicationId ? String(prior.applicationId) : null;
      if (priorAppId && applications.some(a => String(a._id) === priorAppId)) {
        return { jobId: priorAppId, applicationId: priorAppId, confidence: 'high', score: 100 };
      }
    }

    // ── 2. Field scoring, entirely against the application ─────────────
    const sender = senderEmail.toLowerCase();
    const domain = senderDomain.toLowerCase();
    const emailText = `${subject} ${sender}`.toLowerCase();

    let best: MatchResult = UNMATCHED;

    for (const app of applications) {
      const companyNorm = String(app.company || '').toLowerCase().trim();
      const titleNorm = String(app.jobTitle || '').toLowerCase().trim();

      let score = 0;

      // Company named in the subject or sender address.
      if (companyNorm && containsTerm(emailText, companyNorm)) score += 60;

      // Company name echoed by the sender's domain (no-reply@stripe.com for "Stripe").
      const slug = domainSlug(companyNorm);
      if (slug.length >= 4 && domain.includes(slug)) score += 30;

      // Role named in the subject.
      if (titleNorm && containsTerm(emailText, titleNorm)) score += 20;

      // A recruiter writing from an address already recorded on the application.
      const knownContacts = [
        app.contactDetails?.email,
        ...(Array.isArray(app.contacts) ? app.contacts.map((c: any) => c?.email) : []),
      ]
        .filter(Boolean)
        .map((e: any) => String(e).toLowerCase());
      if (knownContacts.includes(sender)) score += 40;

      // Keep the invariant `jobId === null` ⇔ `confidence === 'unmatched'`, so callers can never
      // read a weak guess as an association.
      if (score < MIN_MATCH_SCORE || score <= best.score) continue;

      const id = String(app._id);
      best = {
        jobId: id,
        applicationId: id,
        confidence: score >= 80 ? 'high' : score >= 50 ? 'medium' : 'low',
        score,
      };
    }

    return best;
  } catch (error) {
    log.error('Match error:', error as Error);
    return UNMATCHED;
  }
}

// ============================================================================
// Email Processing
// ============================================================================

interface ProcessedEmail {
  communicationId: string;
  classification: CommunicationClassification;
  classificationConfidence: number;
  matchConfidence: MatchConfidence;
  jobId?: string;
  applicationId?: string;
}

async function processInboundEmail(
  userId: string | mongoose.Types.ObjectId,
  email: JmapEmail
): Promise<ProcessedEmail | null> {
  try {
    const senderEmail = email.from?.[0]?.email || '';
    const senderName = email.from?.[0]?.name || '';
    const senderDomain = senderEmail.split('@')[1] || '';
    const subject = email.subject || '(No Subject)';

    // Resolve JMAP EmailBodyPart[] descriptors → plain text.
    // Must happen before bodySnippet and before the Communication constructor —
    // passing an EmailBodyPart[] directly causes a Mongoose CastError on String fields.
    const textBody = resolveBodyText(email.textBody, email.bodyValues);
    const htmlBody = resolveBodyText(email.htmlBody, email.bodyValues);

    // Non-empty fallback required: bodySnippet is { required: true } and Mongoose
    // treats '' the same as undefined for required Strings (fails validation).
    const bodySnippet = email.preview || textBody.substring(0, 500) || '(no text body)';

    // 1. Check idempotency across both jmapEmailId and Message-ID header
    const messageIdHeader = email.headers?.find(h => h.name.toLowerCase() === 'message-id')?.value || email.id;
    const existing = await Communication.findOne({
      userId,
      $or: [
        { jmapEmailId: email.id },
        { messageId: email.id },
        { messageId: messageIdHeader },
      ],
    });
    if (existing) {
      return null; // Already processed
    }

    // 2. Extract headers
    const inReplyTo = email.headers?.find(h => h.name.toLowerCase() === 'in-reply-to')?.value;
    const references = email.headers?.find(h => h.name.toLowerCase() === 'references')?.value?.split(/\s+/) || [];

    // 3. Classify
    const classification = classifyEmail(subject, bodySnippet);

    // 4. Match to application.
    //    In-Reply-To / References are passed through so that a reply inside a known thread resolves
    //    to the same application even when neither the sender address nor the subject names the
    //    company — the common case for a recruiter answering from a shared inbox.
    const threadMessageIds = [inReplyTo, ...references].filter(Boolean) as string[];
    const match = await matchToApplication(userId, senderEmail, senderDomain, subject, threadMessageIds);

    // 5. Determine communication type
    let commType: any = 'unknown';
    if (classification.classification === 'INTERVIEW_INVITATION') commType = 'interview_invitation';
    else if (classification.classification === 'OFFER') commType = 'offer';
    else if (classification.classification === 'REJECTION') commType = 'rejection';
    else if (classification.classification === 'APPLICATION_ACKNOWLEDGEMENT') commType = 'employer_response';
    else if (classification.classification === 'RECRUITER_MESSAGE') commType = 'recruiter_outreach';
    else if (classification.classification === 'FOLLOW_UP') commType = 'follow_up';
    else if (classification.classification === 'ASSESSMENT') commType = 'employer_response';

    // 6. Create Communication record
    const communication = new Communication({
      userId,
      jmapEmailId: email.id,
      jmapThreadId: email.threadId,
      messageId: messageIdHeader,
      inReplyTo,
      references,
      direction: 'inbound',
      type: commType,
      status: 'unread',
      subject,
      bodySnippet,
      textBody,
      htmlBody,
      senderEmail,
      senderName,
      recipients: (email.to || []).map(r => ({ email: r.email, name: r.name, type: 'to' as const })),
      jobId: match.jobId,
      applicationId: match.applicationId,
      classification: classification.classification,
      classificationConfidence: classification.confidence,
      classificationReasons: classification.reasons,
      matchConfidence: match.confidence,
      matchScore: match.score,
      isRead: false,
      isStarred: false,
      hasAttachments: false,
      isAutomated: false,
      receivedAt: new Date(email.receivedAt),
      stalwartMailboxIds: Object.keys(email.mailboxIds || {}),
      stalwartKeywords: email.keywords,
    });

    await communication.save();


    // ── Phase 7: Trigger state transition on matched application ──────
    if (match.applicationId && classification.confidence >= 0.85) {
      try {
        const { applicationStateMachine } = await import('@/lib/application-state/stateMachine');
        const { recordApplicationOutcome } = await import('@/lib/services/applicationOutcomeService');

        const userIdStr = typeof userId === 'string' ? userId : String(userId);
        let targetStage: 'interview' | 'offer' | 'rejected' | 'applied' | null = null;
        let eventType: string = 'status_update';

        if (classification.classification === 'INTERVIEW_INVITATION') {
          targetStage = 'interview';
          eventType = 'INTERVIEW_DETECTED';
        } else if (classification.classification === 'OFFER') {
          targetStage = 'offer';
          eventType = 'OFFER_DETECTED';
        } else if (classification.classification === 'REJECTION') {
          targetStage = 'rejected';
          eventType = 'REJECTION_DETECTED';
        } else if (classification.classification === 'APPLICATION_ACKNOWLEDGEMENT') {
          targetStage = 'applied';
          eventType = 'SUBMISSION_CONFIRMED';
        }

        if (targetStage) {
          await applicationStateMachine.transition({
            applicationId: match.applicationId,
            userId: userIdStr,
            targetStage,
            targetStatus: targetStage,
            eventType: eventType as any,
            source: 'email_intelligence',
            reason: `Email classification: ${classification.classification} (${Math.round(classification.confidence * 100)}% confidence)`,
            evidence: {
              emailMessageId: email.id,
              confirmationText: subject,
              verificationConfidence: classification.confidence,
            },
          });

          // Record outcome for learning
          const outcomeMap: Record<string, string> = {
            INTERVIEW_INVITATION: 'interview_scheduled',
            OFFER: 'offer_received',
            REJECTION: 'rejected',
            APPLICATION_ACKNOWLEDGEMENT: 'response_received',
          };
          const outcome = outcomeMap[classification.classification];
          if (outcome) {
            await recordApplicationOutcome({
              userId: userIdStr,
              jobId: match.jobId || '',
              applicationId: match.applicationId,
              outcome: outcome as any,
              atsType: 'email_intelligence',
              source: 'email_ingestion',
              matchScore: match.score,
            });
          }
        }
      } catch (transitionErr: any) {
        log.warn('[EmailIngestion] State transition failed:', transitionErr.message);
      }
    }

    /*
      ── Phase 8: mirror the mail to the user's personal inbox ──

      The assigned mailbox is where employers write, but the user does not live in
      the Comms tab. Forwarding used to be limited to four "important" classes, so a
      recruiter asking a question, a request for information, or a follow-up sat in
      the product unseen until the user happened to open it. Everything the mailbox
      receives is mirrored; only marketing and system noise is dropped.
    */
    const NOT_FORWARDED: CommunicationClassification[] = ['MARKETING', 'SYSTEM'];

    if (!NOT_FORWARDED.includes(classification.classification)) {
      try {
        await forwardEmailToPersonal(userId, {
          subject,
          senderName,
          senderEmail,
          bodySnippet,
          htmlBody,
          textBody,
          classification: classification.classification,
          receivedAt: new Date(email.receivedAt),
        });
      } catch (fwdErr: any) {
        log.warn('[EmailIngestion] Auto-forwarding failed:', fwdErr.message);
      }
    }

    /*
      ── Phase 9: acknowledge employer mail on the assigned address ──

      See lib/services/applicationAutoReplyService for the guards (application match,
      no-reply senders, rejections/offers, one reply per thread). Best-effort: a failed
      acknowledgement must never stop ingestion.
    */
    if (match.applicationId) {
      try {
        const { maybeAutoReplyToApplicationEmail } = await import(
          '@/lib/services/applicationAutoReplyService'
        );
        await maybeAutoReplyToApplicationEmail({
          userId: String(userId),
          message: {
            messageId: messageIdHeader,
            threadId: email.threadId,
            subject,
            senderEmail,
            senderName,
          },
          classification: classification.classification,
          applicationId: match.applicationId ? String(match.applicationId) : undefined,
          jobId: match.jobId ? String(match.jobId) : undefined,
          communicationId: String(communication._id),
        });
      } catch (replyErr: any) {
        log.warn('[EmailIngestion] Auto-reply failed:', replyErr.message);
      }
    }

    return {
      communicationId: String(communication._id),
      classification: classification.classification,
      classificationConfidence: classification.confidence,
      matchConfidence: match.confidence,
      jobId: match.jobId || undefined,
      applicationId: match.applicationId || undefined,
    };
  } catch (error: any) {
    if (error.code === 11000) {
      // Duplicate key - already processed
      return null;
    }
    log.error('Error processing email:', error);
    throw error;
  }
}

/**
 * Forward important emails (interviews, offers, assessments, acknowledgements)
 * to candidate's personal verified email address.
 */
async function forwardEmailToPersonal(
  userId: string | mongoose.Types.ObjectId,
  info: {
    subject: string;
    senderName: string;
    senderEmail: string;
    bodySnippet: string;
    htmlBody?: string;
    textBody?: string;
    classification: string;
    receivedAt: Date;
  }
): Promise<void> {
  const user = await User.findById(userId).select('email firstName lastName stalwartEmail');
  if (!user || !user.email) return;

  // Don't forward if personal email is identical to the stalwart email
  if (user.stalwartEmail && user.email.toLowerCase() === user.stalwartEmail.toLowerCase()) {
    return;
  }

  const { createTransporter } = await import('@/lib/email-service');
  const transporter = createTransporter();
  if (!transporter) {
    log.warn('[EmailIngestion] No transporter configured for email forwarding');
    return;
  }

  const badgeLabels: Record<string, string> = {
    INTERVIEW_INVITATION: '🎯 Interview Invitation',
    OFFER: '🎉 Job Offer Received',
    ASSESSMENT: '📝 Technical Assessment',
    APPLICATION_ACKNOWLEDGEMENT: '📬 Application Update',
  };
  const categoryLabel = badgeLabels[info.classification] || 'Important Application Update';

  const recipientName = user.firstName ? `${user.firstName}` : 'Candidate';
  const fwdSubject = `[Action Required: ${categoryLabel}] ${info.subject}`;

  const forwardHtml = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 650px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff; color: #1a202c;">
      <div style="border-bottom: 2px solid #3b82f6; padding-bottom: 16px; margin-bottom: 20px;">
        <span style="display: inline-block; background-color: #ebf8ff; color: #2b6cb0; font-weight: 600; font-size: 13px; padding: 4px 12px; border-radius: 9999px; margin-bottom: 8px;">
          ${categoryLabel}
        </span>
        <h2 style="margin: 8px 0 4px 0; color: #1a202c; font-size: 20px;">${info.subject}</h2>
        <p style="margin: 0; color: #718096; font-size: 13px;">
          Received on your application email (<strong>${user.stalwartEmail || 'morigrid.com'}</strong>) from <strong>${info.senderName || info.senderEmail}</strong> &lt;${info.senderEmail}&gt;
        </p>
      </div>

      <div style="padding: 12px 16px; background-color: #f7fafc; border-left: 4px solid #3b82f6; border-radius: 4px; margin-bottom: 24px;">
        <p style="margin: 0; font-size: 14px; color: #4a5568;">
          Hello ${recipientName}, you received a new priority communication regarding your job applications. A copy of the message is provided below:
        </p>
      </div>

      <div style="background-color: #ffffff; padding: 16px; border: 1px solid #edf2f7; border-radius: 8px; font-size: 14px; line-height: 1.6; color: #2d3748; margin-bottom: 24px;">
        ${info.htmlBody ? info.htmlBody : `<pre style="white-space: pre-wrap; font-family: inherit; margin: 0;">${info.textBody || info.bodySnippet}</pre>`}
      </div>

      <div style="border-top: 1px solid #e2e8f0; padding-top: 16px; font-size: 12px; color: #a0aec0; text-align: center;">
        <p style="margin: 0;">Sent via BuildAIResume Application Intelligence Engine • <a href="https://buildairesume.com" style="color: #3b82f6; text-decoration: none;">View in Comms Dashboard</a></p>
      </div>
    </div>
  `;

  const forwardText = `[${categoryLabel}] ${info.subject}\n\nFrom: ${info.senderName || info.senderEmail} <${info.senderEmail}>\nTo: ${user.stalwartEmail}\nDate: ${info.receivedAt.toUTCString()}\n\n---\n\n${info.textBody || info.bodySnippet}\n\n---\nView this message in your BuildAIResume Comms tab.`;

  await transporter.sendMail({
    from: `"BuildAIResume Alerts" <${process.env.EMAIL_FROM || 'verify@morigrid.com'}>`,
    to: user.email,
    subject: fwdSubject,
    text: forwardText,
    html: forwardHtml,
  });

  log.info(`[EmailIngestion] 🚀 Forwarded ${info.classification} email to personal inbox ${user.email}`);
}

/**
 * Resolve which user owns an inbound email by inspecting recipient addresses.
 */
async function resolveRecipientUser(email: JmapEmail, fallbackOwnerId?: string): Promise<string | null> {
  const recipients: string[] = [];
  if (Array.isArray(email.to)) {
    for (const r of email.to) {
      if (r?.email) recipients.push(r.email.toLowerCase().trim());
    }
  }
  if (Array.isArray(email.cc)) {
    for (const r of email.cc) {
      if (r?.email) recipients.push(r.email.toLowerCase().trim());
    }
  }

  for (const address of recipients) {
    // 1. Direct match on User.stalwartEmail
    const user: any = await User.findOne({ stalwartEmail: address }).select('_id').lean();
    if (user?._id) return String(user._id);

    // 2. Direct match on EmailAccount
    const account: any = await EmailAccount.findOne({ emailAddress: address }).select('userId').lean();
    if (account?.userId) return String(account.userId);
  }

  // 3. Fallback to configured owner ID or first user
  if (fallbackOwnerId && mongoose.isValidObjectId(fallbackOwnerId)) {
    return fallbackOwnerId;
  }

  const fallbackUser: any = await User.findOne().select('_id').lean();
  return fallbackUser?._id ? String(fallbackUser._id) : null;
}

// ============================================================================
// Ingestion Worker
// ============================================================================

let isIngesting = false;
let pollTimer: NodeJS.Timeout | null = null;
let workerStopped = false;
let consecutiveFailures = 0;
let lastError: { message: string; code?: string; at: string } | null = null;
let nextPollAt: number | null = null;

const configurationError: string | null = null;
let configurationErrorLogged = false;

function describeError(error: unknown): { message: string; code?: string } {
  const err = error as { message?: string; code?: string; cause?: { message?: string; code?: string } };
  const cause = err?.cause;
  const code = cause?.code || err?.code;
  const message = err?.message || String(error);
  const detail = cause?.message && cause.message !== message ? ` — ${cause.message}` : '';
  return { message: `${message}${detail}`, code };
}

/** @returns true if the poll completed, false if it failed and should back off. */
async function pollInbox(): Promise<boolean> {
  if (isIngesting) return true;
  isIngesting = true;

  try {
    const defaultOwnerId = process.env.STALWART_USER_ID;

    // Search for unread inbound emails
    const emails = await searchEmails({
      limit: INGESTION_CONFIG.BATCH_SIZE,
      mailboxRole: 'inbox',
    });

    let processed = 0;
    for (const email of emails) {
      try {
        const ownerId = await resolveRecipientUser(email, defaultOwnerId);
        if (!ownerId) {
          log.warn(`[EmailIngestion] Could not match inbound email to any user; skipping:`, { emailId: email.id });
          continue;
        }

        const result = await processInboundEmail(ownerId, email);
        if (result) processed++;
      } catch (error) {
        log.error('Failed to process email:', error as Error, { emailId: email.id });
      }
    }

    if (processed > 0) {
      log.info(`📧 Ingested ${processed} new emails`);
    }
    return true;
  } catch (error) {
    const { message, code } = describeError(error);
    consecutiveFailures++;

    // Log the full error only on the first failure of a streak. Repeating an identical stack trace on
    // every tick buries the signal; one line is enough to show it is still failing.
    if (consecutiveFailures === 1) {
      log.error('Ingestion poll failed:', error as Error);
    } else {
      log.warn(
        `[EmailIngestion] Still failing (${consecutiveFailures}x): ${message}${code ? ` [${code}]` : ''}`
      );
    }

    lastError = { message, code, at: new Date().toISOString() };
    return false;
  } finally {
    isIngesting = false;
  }
}

function scheduleNextPoll(delayMs: number): void {
  if (workerStopped) return;
  nextPollAt = Date.now() + delayMs;
  pollTimer = setTimeout(() => {
    void runPollCycle();
  }, delayMs);
}

async function runPollCycle(): Promise<void> {
  if (workerStopped) return;

  const ok = await pollInbox();

  if (ok) {
    if (consecutiveFailures > 0) {
      log.info(
        `[EmailIngestion] Recovered after ${consecutiveFailures} failed poll(s); ` +
          `resuming ${INGESTION_CONFIG.POLL_INTERVAL_MS / 1000}s interval`
      );
    }
    consecutiveFailures = 0;
    lastError = null;
    scheduleNextPoll(INGESTION_CONFIG.POLL_INTERVAL_MS);
    return;
  }

  // Exponential backoff: 30s → 60s → 120s → 240s, capped at 5 min.
  const backoff = Math.min(
    INGESTION_CONFIG.POLL_INTERVAL_MS * 2 ** (consecutiveFailures - 1),
    INGESTION_CONFIG.MAX_BACKOFF_MS
  );
  log.warn(`[EmailIngestion] Next poll in ${Math.round(backoff / 1000)}s`);
  scheduleNextPoll(backoff);
}

export function startIngestionWorker(): void {
  if (pollTimer) return;

  workerStopped = false;
  consecutiveFailures = 0;
  lastError = null;
  configurationErrorLogged = false; // Re-announce a misconfiguration after a restart.

  log.info('🚀 Starting email ingestion worker...');
  scheduleNextPoll(INGESTION_CONFIG.STARTUP_DELAY_MS);
}

export function stopIngestionWorker(): void {
  workerStopped = true;
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  nextPollAt = null;
  log.info('🛑 Email ingestion worker stopped');
}

export function getIngestionStatus() {
  return {
    isRunning: !!pollTimer,
    isIngesting,
    /** Non-zero means the last poll(s) failed and the loop is backing off. */
    consecutiveFailures,
    lastError,
    /**
     * Non-null means ingestion is disabled by configuration, not by an outage — the loop is not
     * retrying because retrying cannot help. Currently only set when `STALWART_USER_ID` is missing.
     */
    configurationError,
    nextPollAt: nextPollAt ? new Date(nextPollAt).toISOString() : null,
    pollIntervalMs: INGESTION_CONFIG.POLL_INTERVAL_MS,
    maxBackoffMs: INGESTION_CONFIG.MAX_BACKOFF_MS,
  };
}

// ============================================================================
// Manual Ingestion
// ============================================================================

/**
 * Resolve all email addresses owned by a user (Stalwart application address, login email,
 * and connected EmailAccount addresses).
 */
async function getUserKnownAddresses(userId: string): Promise<Set<string>> {
  const [userDoc, accounts] = await Promise.all([
    User.findById(userId).select('email stalwartEmail').lean() as Promise<any>,
    EmailAccount.find({ userId }).select('emailAddress').lean() as Promise<any[]>,
  ]);

  const addresses = new Set<string>();
  const add = (addr?: string | null) => {
    if (typeof addr === 'string' && addr.includes('@')) {
      addresses.add(addr.toLowerCase().trim());
    }
  };

  add(userDoc?.stalwartEmail);
  add(userDoc?.email);
  for (const acc of accounts || []) {
    add(acc?.emailAddress);
  }
  return addresses;
}

function extractEmailAddresses(list?: Array<{ email?: string }>): string[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((r) => (typeof r?.email === 'string' ? r.email.toLowerCase().trim() : ''))
    .filter(Boolean);
}

/**
 * Manually trigger live JMAP sync for a specific user.
 * Strictly scopes messages to those addressed to (inbox) or sent from (sent) this user.
 */
export async function ingestForUser(userId: string): Promise<{
  processed: number;
  errors: number;
  lastError?: string;
}> {
  let processed = 0;
  let errors = 0;
  let lastError: string | undefined;

  try {
    const defaultOwnerId = process.env.STALWART_USER_ID;
    const knownAddresses = await getUserKnownAddresses(userId);
    const isSingleOwner = Boolean(
      defaultOwnerId && mongoose.isValidObjectId(defaultOwnerId) && String(defaultOwnerId) === String(userId)
    );

    const [inboxEmails, sentEmails] = await Promise.all([
      searchEmails({ limit: 50, mailboxRole: 'inbox' }),
      searchEmails({ limit: 50, mailboxRole: 'sent' }).catch(() => [] as JmapEmail[]),
    ]);

    for (const email of inboxEmails) {
      try {
        const recipientAddresses = [
          ...extractEmailAddresses(email.to),
          ...extractEmailAddresses(email.cc),
        ];
        const addressedToUser = recipientAddresses.some((addr) => knownAddresses.has(addr));
        const resolvedOwner = addressedToUser
          ? String(userId)
          : await resolveRecipientUser(email, defaultOwnerId);

        // Only ingest into this user's inbox when addressed to them or when this user is the explicit single-owner mailbox fallback.
        if (!addressedToUser && !(isSingleOwner && resolvedOwner === String(userId))) {
          continue;
        }

        const result = await processInboundEmail(userId, email);
        if (result) processed++;
      } catch (error) {
        errors++;
        log.error('Ingestion error:', error as Error);
      }
    }

    // Sync outbound messages present in Sent mailbox matching this user's addresses
    for (const email of sentEmails) {
      try {
        const senderEmail = email.from?.[0]?.email?.toLowerCase().trim() || '';
        if (!senderEmail || (!knownAddresses.has(senderEmail) && !isSingleOwner)) {
          continue;
        }

        const messageIdHeader = email.headers?.find((h) => h.name.toLowerCase() === 'message-id')?.value || email.id;
        const existing = await Communication.findOne({
          userId,
          $or: [{ jmapEmailId: email.id }, { messageId: email.id }, { messageId: messageIdHeader }],
        }).select('_id').lean();
        if (existing) continue;

        const textBody = resolveBodyText(email.textBody, email.bodyValues);
        const htmlBody = resolveBodyText(email.htmlBody, email.bodyValues);
        const bodySnippet = email.preview || textBody.substring(0, 500) || '(no text body)';
        const subject = email.subject || '(No Subject)';
        const inReplyTo = email.headers?.find((h) => h.name.toLowerCase() === 'in-reply-to')?.value;
        const references = email.headers?.find((h) => h.name.toLowerCase() === 'references')?.value?.split(/\s+/) || [];
        const firstRecipient = email.to?.[0]?.email || '';
        const recipientDomain = firstRecipient.split('@')[1] || '';
        const match = await matchToApplication(userId, firstRecipient, recipientDomain, subject, [inReplyTo, ...references].filter(Boolean) as string[]);

        await Communication.create({
          userId,
          jmapEmailId: email.id,
          jmapThreadId: email.threadId,
          messageId: messageIdHeader,
          inReplyTo,
          references,
          direction: 'outbound',
          type: 'user_composed',
          status: 'sent',
          subject,
          bodySnippet,
          textBody,
          htmlBody,
          senderEmail,
          senderName: email.from?.[0]?.name || '',
          recipients: (email.to || []).map((r) => ({ email: r.email, name: r.name, type: 'to' as const })),
          jobId: match.jobId,
          applicationId: match.applicationId,
          isRead: true,
          isStarred: false,
          hasAttachments: false,
          isAutomated: false,
          receivedAt: new Date(email.receivedAt),
          stalwartMailboxIds: Object.keys(email.mailboxIds || {}),
          stalwartKeywords: email.keywords,
        });
        processed++;
      } catch (error) {
        errors++;
        log.error('Sent mail sync error:', error as Error);
      }
    }

    await EmailAccount.updateOne(
      { userId, provider: 'stalwart' },
      { $set: { lastSyncedAt: new Date(), syncStatus: 'connected' } }
    ).catch(() => {});
  } catch (error: any) {
    errors++;
    lastError = error?.message || String(error);
    log.error('Ingestion batch error:', error as Error);
  }

  return { processed, errors, lastError };
}

export default {
  startIngestionWorker,
  stopIngestionWorker,
  getIngestionStatus,
  ingestForUser,
  processInboundEmail,
};
