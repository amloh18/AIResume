/**
 * Cover letter rendering — one designed implementation matching the canvas.
 *
 * Renders designed HTML (via `buildCoverLetterHtml`) through `PDFService` headless Chromium
 * so downloaded PDFs match the canvas typography, header layout, accent color, and margins.
 */
import { PDFService } from './pdfService';
import {
  buildCoverLetterHtml,
  extractCleanCoverLetterParagraphs,
  parseCoverLetterHeaderInfo,
  type CoverLetterRenderInput,
  type RenderCoverLetterPdfOptions,
} from './coverLetterHtmlBuilder';

export {
  buildCoverLetterHtml,
  type CoverLetterRenderInput,
  type RenderCoverLetterPdfOptions,
};

export async function renderCoverLetterPdf(
  coverLetter: CoverLetterRenderInput,
  options: RenderCoverLetterPdfOptions = {}
): Promise<Blob> {
  const { paperSize = 'A4', orientation = 'portrait' } = options;

  try {
    const htmlContent = buildCoverLetterHtml(coverLetter, options);
    const minimalTemplate = {
      id: 'cover-letter-canvas',
      name: 'Cover Letter',
      globalStyles: {},
      availableSections: [],
    } as any;
    return await PDFService.generatePDF({} as any, minimalTemplate, {
      paperSize,
      orientation,
      format: 'pdf',
      htmlContent,
    });
  } catch (err) {
    console.warn(
      '[coverLetterRenderService] Headless HTML PDF unavailable, using clean jsPDF fallback:',
      err
    );
  }

  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({
    orientation: orientation === 'landscape' ? 'landscape' : 'portrait',
    unit: 'mm',
    format: paperSize === 'Letter' ? 'letter' : 'a4',
  });

  const headerInfo = parseCoverLetterHeaderInfo(
    coverLetter,
    options.cvData || coverLetter.cvData,
    options.signatureName
  );
  const { paragraphs, hasClosingInBody } = extractCleanCoverLetterParagraphs(coverLetter);

  const margin = 20;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - margin * 2;
  let yPos = margin + 4;

  doc.setFontSize(16);
  doc.setTextColor(17, 24, 39);
  doc.text(headerInfo.name, margin, yPos);
  yPos += 6;

  const contactLine = [headerInfo.email, headerInfo.phone, headerInfo.location]
    .filter(Boolean)
    .join('  •  ');
  if (contactLine) {
    doc.setFontSize(9.5);
    doc.setTextColor(100, 116, 139);
    doc.text(contactLine, margin, yPos);
    yPos += 6;
  }

  doc.setFontSize(10);
  doc.setTextColor(100, 100, 100);
  doc.text(headerInfo.date, pageWidth - margin - doc.getTextWidth(headerInfo.date), margin + 4);

  if (headerInfo.companyName) {
    yPos += 4;
    doc.setFontSize(10.5);
    doc.setTextColor(31, 41, 55);
    doc.text(headerInfo.companyName, margin, yPos);
    yPos += 6;
  }

  yPos += 4;
  if (!(paragraphs[0] && /^dear\s+/i.test(paragraphs[0]))) {
    doc.setFontSize(11);
    doc.setTextColor(17, 24, 39);
    doc.text(`Dear ${headerInfo.recipientName},`, margin, yPos);
    yPos += 8;
  }

  doc.setFontSize(10.5);
  doc.setTextColor(17, 24, 39);
  for (const paragraph of paragraphs) {
    const lines = doc.splitTextToSize(paragraph, contentWidth);
    if (yPos + lines.length * 5.2 > pageHeight - margin - 16) {
      doc.addPage();
      yPos = margin;
    }
    doc.text(lines, margin, yPos);
    yPos += lines.length * 5.2 + 4.5;
  }

  if (!hasClosingInBody) {
    if (yPos > pageHeight - margin - 24) {
      doc.addPage();
      yPos = margin;
    }
    yPos += 6;
    doc.text('Sincerely,', margin, yPos);
    yPos += 7;
    doc.text(headerInfo.name, margin, yPos);
  }

  return doc.output('blob');
}

export function coverLetterFileName(candidateName?: string | null): string {
  const raw = String(candidateName || 'Candidate').trim();
  const safe = raw.replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '-') || 'Candidate';
  return `${safe}-Cover-Letter.pdf`;
}
