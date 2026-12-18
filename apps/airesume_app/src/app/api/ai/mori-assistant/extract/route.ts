import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import mammoth from 'mammoth';
import { authOptions } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_EXTRACTED_CHARS = 18_000;

function detectDocumentKind(name: string, text: string): 'resume' | 'jd' | 'document' {
  const lower = `${name}\n${text.slice(0, 2500)}`.toLowerCase();
  const jdSignals = [
    'job description',
    'responsibilities',
    'requirements',
    'qualifications',
    'what you will do',
    'about the role',
    'equal opportunity',
    'compensation',
    'preferred qualifications',
  ];
  const resumeSignals = [
    'curriculum vitae',
    'resume',
    'work experience',
    'professional experience',
    'education',
    'skills',
    'certifications',
    'linkedin.com/in/',
  ];
  const jdScore = jdSignals.filter((s) => lower.includes(s)).length;
  const resumeScore = resumeSignals.filter((s) => lower.includes(s)).length;
  if (jdScore >= 2 && jdScore > resumeScore) return 'jd';
  if (resumeScore >= 2) return 'resume';
  if (name.toLowerCase().includes('jd') || name.toLowerCase().includes('job')) return 'jd';
  if (name.toLowerCase().includes('cv') || name.toLowerCase().includes('resume')) return 'resume';
  return 'document';
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const formData = await req.formData();
    const file = formData.get('file');
    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: 'No file attached' }, { status: 400 });
    }

    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: 'File exceeds the 10 MB attachment limit.' },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const name = file.name || 'attachment';
    const ext = name.split('.').pop()?.toLowerCase() || '';
    const mimeType = file.type || '';

    let extractedText = '';

    if (mimeType === 'application/pdf' || ext === 'pdf') {
      const pdfParse = (await import('pdf-parse')).default;
      const result = await pdfParse(buffer);
      extractedText = result.text || '';
    } else if (
      mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      ext === 'docx'
    ) {
      const result = await mammoth.extractRawText({ buffer });
      extractedText = result.value || '';
    } else if (
      mimeType.startsWith('text/') ||
      ['txt', 'md', 'csv', 'json', 'rtf'].includes(ext)
    ) {
      extractedText = buffer.toString('utf8');
    } else {
      return NextResponse.json(
        {
          error:
            'Unsupported file format. Please attach a PDF, DOCX, TXT, MD, or JSON file.',
        },
        { status: 400 }
      );
    }

    const cleaned = extractedText.replace(/\0/g, '').trim();
    if (!cleaned) {
      return NextResponse.json(
        {
          error:
            'Could not extract readable text from this file. If it is a scanned PDF, try pasting the text directly.',
        },
        { status: 422 }
      );
    }

    const truncated = cleaned.slice(0, MAX_EXTRACTED_CHARS);
    return NextResponse.json({
      fileName: name,
      mimeType,
      charCount: truncated.length,
      kind: detectDocumentKind(name, truncated),
      extractedText: truncated,
    });
  } catch (error: any) {
    console.error('[POST /api/ai/mori-assistant/extract] Error:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to read attached file' },
      { status: 500 }
    );
  }
}
