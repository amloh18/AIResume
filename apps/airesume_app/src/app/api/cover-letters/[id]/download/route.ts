// @ts-nocheck pre-existing type escape — removal tracked as R14 in docs/application-automation/fix-tasks.md
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { CoverLetter, CV } from '@/models';
import { downloadAnalyticsService } from '@/lib/services/downloadAnalyticsService';
import mongoose from 'mongoose';
// jsPDF will be imported dynamically
import { Document, Packer, Paragraph, TextRun, AlignmentType } from 'docx';
import redisRateLimiter from '@/lib/redis-rate-limiter';
import { configService } from '@/lib/services/configService';
import { validateDownloadParams, sanitizeFilename, validateFileSize } from '@/lib/utils/downloadValidation';
import { renderCoverLetterPdf } from '@/lib/services/coverLetterRenderService';
import { logger } from '@/lib/structured-logger';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const startTime = Date.now();
  let userId: string | undefined;

  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    userId = session.user.id;
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const ipAddress = request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || 'unknown';

    // Validate parameters
    const validation = validateDownloadParams(
      searchParams.get('format'),
      searchParams.get('paperSize'),
      searchParams.get('orientation')
    );

    if (!validation.valid) {
      logger.warn('Invalid download parameters', {
        userId,
        coverLetterId: id,
        errors: validation.errors
      });
      return NextResponse.json({ error: validation.errors.join(', ') }, { status: 400 });
    }

    const format = validation.format!;
    const paperSize = validation.paperSize!;
    const orientation = validation.orientation!;

    // Rate limiting
    const downloadConfig = configService.getDownloadConfig();
    const rateLimitConfig = downloadConfig.rateLimit;

    // Per-user rate limiting
    const userLimitResult = await redisRateLimiter.checkLimit(
      `download:user:${userId}`,
      {
        windowMs: 3600000, // 1 hour
        maxRequests: rateLimitConfig.perUser
      }
    );

    if (!userLimitResult.allowed) {
      logger.warn('Download rate limit exceeded (user)', {
        userId,
        coverLetterId: id,
        remaining: userLimitResult.remaining
      });
      return NextResponse.json(
        {
          error: 'Rate limit exceeded. Please try again later.',
          resetTime: userLimitResult.resetTime
        },
        {
          status: 429,
          headers: {
            'X-RateLimit-Limit': rateLimitConfig.perUser.toString(),
            'X-RateLimit-Remaining': userLimitResult.remaining.toString(),
            'X-RateLimit-Reset': userLimitResult.resetTime.toString()
          }
        }
      );
    }

    // Per-IP rate limiting
    const ipLimitResult = await redisRateLimiter.checkLimit(
      `download:ip:${ipAddress}`,
      {
        windowMs: 3600000, // 1 hour
        maxRequests: rateLimitConfig.perIP
      }
    );

    if (!ipLimitResult.allowed) {
      logger.warn('Download rate limit exceeded (IP)', {
        userId,
        ipAddress,
        coverLetterId: id,
        remaining: ipLimitResult.remaining
      });
      return NextResponse.json(
        {
          error: 'Rate limit exceeded. Please try again later.',
          resetTime: ipLimitResult.resetTime
        },
        {
          status: 429,
          headers: {
            'X-RateLimit-Limit': rateLimitConfig.perIP.toString(),
            'X-RateLimit-Remaining': ipLimitResult.remaining.toString(),
            'X-RateLimit-Reset': ipLimitResult.resetTime.toString()
          }
        }
      );
    }

    // Get cover letter
    const coverLetter = await CoverLetter.findOne({
      _id: id,
      userId: new mongoose.Types.ObjectId(session.user.id)
    });

    if (!coverLetter) {
      return NextResponse.json({ error: 'Cover letter not found' }, { status: 404 });
    }

    // Generate filename based on cover letter title, then job title, then fallback
    const jobTitle = searchParams.get('jobTitle');
    const coverLetterTitle = coverLetter.title;
    const baseName = sanitizeFilename(
      coverLetterTitle
        ? coverLetterTitle
        : jobTitle
          ? jobTitle
          : 'CoverLetter'
    );

    let fileBlob: Blob;
    let mimeType: string;
    let filename: string;

    if (format === 'pdf') {
      const linkedCv = coverLetter.cvId
        ? await CV.findById(coverLetter.cvId).select('cvData templateId').lean().catch(() => null)
        : null;
      const cvData = (linkedCv as any)?.cvData || null;
      fileBlob = await renderCoverLetterPdf(
        {
          content: coverLetter.content,
          header: coverLetter.header,
          body: coverLetter.body,
          footer: coverLetter.footer,
          title: coverLetter.title,
          metadata: coverLetter.metadata,
          cvData,
        },
        {
          paperSize,
          orientation,
          cvData,
          templateType: coverLetter.metadata?.templateType,
          design: coverLetter.metadata?.design,
        }
      );
      mimeType = 'application/pdf';
      filename = `${baseName}|CoverLetter.pdf`;
    } else if (format === 'docx' || format === 'doc') {
      fileBlob = await generateCoverLetterDOCX(coverLetter, format);
      mimeType = format === 'doc'
        ? 'application/msword'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      filename = `${baseName}|CoverLetter.${format}`;
    } else {
      return NextResponse.json({ error: 'Unsupported format' }, { status: 400 });
    }

    // Log download analytics
    try {
      // Validate file size
      const fileSizeValidation = validateFileSize(fileBlob.size);
      if (!fileSizeValidation.valid) {
        logger.warn('File size validation failed', {
          userId,
          coverLetterId: id,
          fileSize: fileBlob.size,
          error: fileSizeValidation.error
        });
        return NextResponse.json({ error: fileSizeValidation.error }, { status: 413 });
      }

      const duration = Date.now() - startTime;

      await downloadAnalyticsService.logDownload({
        userId: session.user.id,
        coverLetterId: id,
        format,
        paperSize,
        fileSize: fileBlob.size,
        success: true
      });

      logger.info('Cover letter download successful', {
        userId,
        coverLetterId: id,
        format,
        fileSize: fileBlob.size,
        duration
      });
    } catch (analyticsError) {
      console.error('Failed to log download analytics:', analyticsError);
    }

    // Return file
    return new NextResponse(fileBlob, {
      headers: {
        'Content-Type': mimeType,
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': fileBlob.size.toString()
      }
    });

  } catch (error: any) {
    console.error('Cover letter download error:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to generate cover letter file' },
      { status: 500 }
    );
  }
}

/**
 * Generate cover letter DOCX
 */
async function generateCoverLetterDOCX(
  coverLetter: any,
  format: 'docx' | 'doc'
): Promise<Blob> {
  const today = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  // Split content into paragraphs
  const paragraphs = coverLetter.content.split('\n\n').filter((p: string) => p.trim());

  const doc = new Document({
    sections: [{
      properties: {},
      children: [
        // Date
        new Paragraph({
          children: [
            new TextRun({
              text: today,
              size: 22 // 11pt
            })
          ],
          alignment: AlignmentType.RIGHT,
          spacing: { after: 200 }
        }),

        // Recipient (if available)
        ...(coverLetter.metadata?.targetCompany ? [
          new Paragraph({
            text: coverLetter.metadata.targetCompany,
            spacing: { after: 200 }
          })
        ] : []),

        // Greeting
        new Paragraph({
          text: 'Dear Hiring Manager,',
          spacing: { after: 400 }
        }),

        // Content paragraphs
        ...paragraphs.map((paragraph: string) =>
          new Paragraph({
            text: paragraph.trim(),
            spacing: { after: 300 }
          })
        ),

        // Closing
        new Paragraph({
          text: 'Sincerely,',
          spacing: { before: 400, after: 400 }
        }),

        new Paragraph({
          text: '[Your Name]'
        })
      ]
    }]
  });

  const buffer = await Packer.toBuffer(doc);
  return new Blob([buffer], {
    type: format === 'doc'
      ? 'application/msword'
      : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  });
}

