import { NextResponse } from 'next/server';

/**
 * Legacy mock CV parser removed — callers must use `/api/cv/parse`
 * which performs live PDF, DOCX, and OCR parsing.
 */
export async function POST() {
  return NextResponse.json(
    {
      success: false,
      error: 'Deprecated endpoint: use /api/cv/parse for live document parsing.',
    },
    { status: 410 }
  );
}
