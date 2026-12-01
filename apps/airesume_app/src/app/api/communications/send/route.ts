import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getConnection } from '@/lib/database/connection-manager';
import User from '@/models/User';
import { Communication } from '@/models/Communication';
import { sendEmailViaSmtp } from '@/lib/services/jmapService';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    await getConnection();
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const userId = session.user.id;
    const body = await request.json();

    const { cc, bcc, subject, body: textBody, htmlBody, jobId, applicationId, inReplyTo, replyTo, threadId } = body;

    /*
      Normalise and validate addresses here rather than trusting the client.

      A typo used to reach nodemailer and come back as a 500 "Failed to send email", which
      reads like a broken mailbox. A 400 naming the bad address is actionable.
    */
    const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const normalise = (value: unknown): string[] =>
      (Array.isArray(value) ? value : typeof value === 'string' ? [value] : [])
        .map((entry) => String(entry).trim())
        .filter(Boolean);

    const to = Array.from(new Set(normalise(body?.to)));
    const ccList = Array.from(new Set(normalise(cc)));
    const bccList = Array.from(new Set(normalise(bcc)));
    const invalid = [...to, ...ccList, ...bccList].filter((email) => !EMAIL_PATTERN.test(email));

    if (invalid.length) {
      return NextResponse.json(
        { success: false, error: `Invalid email address: ${invalid[0]}` },
        { status: 400 }
      );
    }

    let resolvedThreadId = threadId;
    if (!resolvedThreadId && inReplyTo) {
      try {
        const parentComm: any = await Communication.findOne({ messageId: inReplyTo, userId }).select('threadId _id').lean();
        if (parentComm) {
          resolvedThreadId = parentComm.threadId || parentComm._id;
        }
      } catch {
        // ignore lookup errors
      }
    }

    if (!to || !Array.isArray(to) || to.length === 0) {
      return NextResponse.json({ success: false, error: 'At least one recipient is required' }, { status: 400 });
    }

    if (!subject) {
      return NextResponse.json({ success: false, error: 'Subject is required' }, { status: 400 });
    }

    if (!textBody) {
      return NextResponse.json({ success: false, error: 'Body is required' }, { status: 400 });
    }

    // Resolve candidate identity
    const user: any = await User.findById(userId).select('stalwartEmail firstName lastName email').lean();
    const senderEmail = user?.stalwartEmail || process.env.APPLICATION_SENDER_EMAIL || 'admin@morigrid.com';
    const senderName = (user?.firstName && user?.lastName)
      ? `${user.firstName} ${user.lastName}`
      : (process.env.APPLICATION_SENDER_NAME || 'BuildAIResume');

    const sendResult = await sendEmailViaSmtp({
      from: senderEmail,
      fromName: senderName,
      to,
      cc: ccList.length ? ccList : undefined,
      bcc: bccList.length ? bccList : undefined,
      subject,
      textBody,
      htmlBody,
      replyTo: replyTo || senderEmail,
      inReplyTo,
    });

    if (!sendResult.success) {
      return NextResponse.json(
        { success: false, error: sendResult.error || 'Failed to send email' },
        { status: 500 }
      );
    }

    const recipients: Array<{ email: string; type: 'to' | 'cc' | 'bcc' }> = to.map((email: string) => ({ email, type: 'to' }));
    ccList.forEach((email) => recipients.push({ email, type: 'cc' }));
    bccList.forEach((email) => recipients.push({ email, type: 'bcc' }));

    const communication = await Communication.create({
      userId,
      messageId: sendResult.messageId || `<${Date.now()}@buildairesume.com>`,
      inReplyTo,
      direction: 'outbound',
      type: 'user_composed',
      status: 'sent',
      subject,
      bodySnippet: textBody.substring(0, 500),
      textBody,
      htmlBody,
      senderEmail,
      senderName,
      recipients,
      replyTo: replyTo || senderEmail,
      jobId: jobId || undefined,
      applicationId: applicationId || undefined,
      threadId: resolvedThreadId || undefined,
      classification: 'UNKNOWN',
      classificationConfidence: 0,
      matchConfidence: 'unmatched',
      isRead: true,
      isStarred: false,
      hasAttachments: false,
      attachments: [],
      isAutomated: false,
      sentAt: new Date(),
      receivedAt: new Date(),
    });

    /*
      A brand-new message is its own thread root.

      Nothing set `threadId` on a fresh compose, so the employer's reply was matched to a
      thread of one and a follow-up from the same company landed as an unrelated entry.
      Seeding it with the message's own id gives the reply lookup in this route (and the
      ingestion matcher) something to join on.
    */
    if (!communication.threadId) {
      communication.threadId = String(communication._id);
      await communication.save();
    }

    return NextResponse.json({ success: true, data: communication });
  } catch (error: any) {
    console.error('Communications send error:', error);
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
