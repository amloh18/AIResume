/**
 * Pure cover-letter HTML builder mirroring `CoverLetterLayoutEngine` + `HeaderSnippets`.
 * Kept free of Node/server-only PDF runtime imports so it can be shared and tested cleanly.
 */
import { getPageDimensions } from '@/lib/templates/page-dimensions';
import { getDocumentFontStack, DOCUMENT_GOOGLE_FONTS_URL } from '@/lib/templates/document-fonts';

export interface CoverLetterRenderInput {
  content?: string;
  header?: string;
  body?: string;
  footer?: string;
  title?: string;
  cvData?: any;
  metadata?: {
    targetCompany?: string;
    targetPosition?: string;
    templateType?: string;
    design?: {
      fontSize?: number;
      lineHeight?: number;
      pageMargin?: number;
      accentColor?: string;
      fontFamily?: string;
    };
    structuredBody?: any;
  } | null;
}

export interface RenderCoverLetterPdfOptions {
  paperSize?: 'A4' | 'Letter';
  orientation?: 'portrait' | 'landscape';
  signatureName?: string;
  cvData?: any;
  templateType?: string;
  design?: {
    fontSize?: number;
    lineHeight?: number;
    pageMargin?: number;
    accentColor?: string;
    fontFamily?: string;
  };
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function parseCoverLetterHeaderInfo(
  coverLetter: CoverLetterRenderInput,
  cvData?: any,
  signatureName?: string
) {
  const basics = cvData?.basics || {};
  const headerLines = String(coverLetter.header || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const locObj = basics.location || {};
  const locFromCv =
    typeof basics.location === 'string'
      ? basics.location
      : [locObj.city, locObj.region, locObj.countryCode].filter(Boolean).join(', ');

  let name = basics.name || basics.fullName || signatureName || '';
  let email = basics.email || '';
  let phone = basics.phone || '';
  let location = locFromCv || '';
  let date = '';
  let recipientName = '';
  let companyName = coverLetter.metadata?.targetCompany || '';

  for (const line of headerLines) {
    const emailMatch = line.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    if (!email && emailMatch) email = emailMatch[0];
    if (!phone && /(\+?\d[\d\s()-]{6,}\d)/.test(line)) {
      const m = line.match(/(\+?\d[\d\s()-]{6,}\d)/);
      if (m) phone = m[1].trim();
    }
    if (
      !date &&
      (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(line) ||
        /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|\w+ \d{1,2}, \d{4})/i.test(line))
    ) {
      date = line;
      continue;
    }
    if (!name && !emailMatch && !/hiring manager|dear /i.test(line) && line !== companyName) {
      name = line;
    } else if (!recipientName && /hiring|recruiter|talent|team/i.test(line)) {
      recipientName = line;
    }
  }

  if (!date) {
    date = new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  }

  const structuredHeader = coverLetter.metadata?.structuredBody?.header;
  if (structuredHeader && typeof structuredHeader === 'object') {
    name = name || structuredHeader.senderName || '';
    email = email || structuredHeader.senderEmail || '';
    phone = phone || structuredHeader.senderPhone || '';
    location = location || structuredHeader.senderLocation || '';
    recipientName = recipientName || structuredHeader.recipientName || '';
    companyName = companyName || structuredHeader.companyName || '';
  }

  const linkedinProfile = Array.isArray(basics.profiles)
    ? basics.profiles.find((p: any) => String(p?.network || '').toLowerCase() === 'linkedin')?.url
    : undefined;

  return {
    name: name || signatureName || 'Candidate',
    email,
    phone,
    location,
    linkedin: basics.linkedin || linkedinProfile || '',
    date,
    recipientName: recipientName || 'Hiring Manager',
    companyName,
  };
}

export function extractCleanCoverLetterParagraphs(coverLetter: CoverLetterRenderInput): {
  paragraphs: string[];
  hasClosingInBody: boolean;
} {
  let raw = (coverLetter.body || '').trim();
  if (!raw && coverLetter.content) {
    raw = String(coverLetter.content).trim();
    const hdr = String(coverLetter.header || '').trim();
    const ftr = String(coverLetter.footer || '').trim();
    if (hdr && raw.startsWith(hdr)) {
      raw = raw.slice(hdr.length).trim();
    }
    if (ftr && raw.endsWith(ftr)) {
      raw = raw.slice(0, raw.length - ftr.length).trim();
    }
  }

  const hasHtml = /<(p|div|br|li)\b/i.test(raw);
  let paragraphs: string[];
  if (hasHtml) {
    paragraphs = raw
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li)>/gi, '\n\n')
      .replace(/<[^>]+>/g, '')
      .split(/\n{2,}/)
      .map((p) => p.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean);
  } else {
    paragraphs = raw
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
  }

  const closingRegex = /\b(sincerely|best regards|warm regards|respectfully|kind regards|yours truly)\b/i;
  const last = paragraphs[paragraphs.length - 1] || '';
  const prev = paragraphs[paragraphs.length - 2] || '';
  const hasClosingInBody = closingRegex.test(last) || closingRegex.test(prev);

  return { paragraphs, hasClosingInBody };
}

function renderHeaderHtml(
  templateType: string,
  h: ReturnType<typeof parseCoverLetterHeaderInfo>,
  accent: string
): string {
  const contactParts = [h.email, h.phone, h.location, h.linkedin].filter(Boolean);

  switch (templateType) {
    case 'classic':
      return `
        <div style="margin-bottom:20px;border-bottom:2px solid #1f2937;padding-bottom:14px;color:#1f2937;">
          <div style="text-align:center;">
            <h1 style="font-size:26px;font-weight:700;text-transform:uppercase;letter-spacing:0.12em;margin:0 0 6px;">${escapeHtml(h.name)}</h1>
            <div style="font-size:12px;color:#4b5563;">${contactParts.map(escapeHtml).join(' &bull; ')}</div>
          </div>
          <div style="margin-top:14px;font-size:12.5px;">
            <div style="margin:0;">${escapeHtml(h.date)}</div>
            ${h.recipientName ? `<div style="font-weight:700;margin-top:6px;">${escapeHtml(h.recipientName)}</div>` : ''}
            ${h.companyName ? `<div>${escapeHtml(h.companyName)}</div>` : ''}
          </div>
        </div>`;
    case 'minimal':
      return `
        <div style="margin-bottom:22px;color:#1f2937;">
          <h1 style="font-size:22px;font-weight:600;margin:0 0 8px;">${escapeHtml(h.name)}</h1>
          <div style="font-size:12.5px;color:#4b5563;line-height:1.45;margin-bottom:14px;">
            ${contactParts.map((c) => `<div>${escapeHtml(c)}</div>`).join('')}
          </div>
          <div style="font-size:12.5px;">
            <div style="margin-bottom:6px;">${escapeHtml(h.date)}</div>
            ${h.recipientName ? `<div style="font-weight:700;">${escapeHtml(h.recipientName)}</div>` : ''}
            ${h.companyName ? `<div>${escapeHtml(h.companyName)}</div>` : ''}
          </div>
        </div>`;
    case 'typographic':
      return `
        <div style="margin-bottom:24px;color:#1f2937;">
          <h1 style="font-size:34px;font-weight:900;line-height:1;letter-spacing:-0.04em;text-transform:uppercase;font-style:italic;margin:0 0 10px;">${escapeHtml(h.name)}</h1>
          <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px;">
            <div style="height:2px;width:44px;background:${accent};"></div>
            <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.12em;color:#6b7280;">${contactParts.map(escapeHtml).join(' &nbsp;&bull;&nbsp; ')}</div>
          </div>
          <div style="border-left:2px solid #e5e7eb;padding-left:14px;font-size:12.5px;">
            <div style="font-weight:700;">${escapeHtml(h.date)}</div>
            ${h.recipientName ? `<div style="font-weight:700;margin-top:4px;">${escapeHtml(h.recipientName)}</div>` : ''}
            ${h.companyName ? `<div style="color:#4b5563;">${escapeHtml(h.companyName)}</div>` : ''}
          </div>
        </div>`;
    case 'column-split':
      return `
        <div style="margin-bottom:24px;display:flex;justify-content:space-between;align-items:flex-start;gap:24px;padding-bottom:14px;border-bottom:1px solid #e5e7eb;color:#1f2937;">
          <div>
            <h1 style="font-size:26px;font-weight:800;letter-spacing:-0.02em;margin:0 0 4px;">${escapeHtml(h.name)}</h1>
            <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.18em;color:${accent};margin-bottom:12px;">Cover Letter</div>
            <div style="font-size:12.5px;">
              <div style="font-weight:700;">${escapeHtml(h.date)}</div>
              ${h.recipientName ? `<div style="font-weight:700;margin-top:6px;">${escapeHtml(h.recipientName)}</div>` : ''}
              ${h.companyName ? `<div style="color:#4b5563;">${escapeHtml(h.companyName)}</div>` : ''}
            </div>
          </div>
          <div style="text-align:right;font-size:11px;color:#6b7280;line-height:1.5;">
            ${contactParts.map((c) => `<div>${escapeHtml(c)}</div>`).join('')}
          </div>
        </div>`;
    case 'accent-banner':
      return `
        <div style="margin-bottom:24px;color:#1f2937;">
          <div style="background:#111827;border-radius:8px;padding:18px 22px;margin-bottom:14px;color:#ffffff;">
            <h1 style="font-size:26px;font-weight:900;letter-spacing:-0.02em;margin:0 0 6px;">${escapeHtml(h.name)}</h1>
            <div style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:0.12em;color:${accent};">${contactParts.map(escapeHtml).join(' &nbsp;&nbsp; ')}</div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:1px solid #e5e7eb;padding-bottom:12px;font-size:12.5px;">
            <div>
              ${h.recipientName ? `<div style="font-weight:700;color:#111827;">${escapeHtml(h.recipientName)}</div>` : ''}
              ${h.companyName ? `<div style="color:#4b5563;">${escapeHtml(h.companyName)}</div>` : ''}
            </div>
            <div style="font-size:11.5px;font-weight:700;color:#6b7280;">${escapeHtml(h.date)}</div>
          </div>
        </div>`;
    case 'creative-edge':
      return `
        <div style="margin-bottom:22px;color:#1f2937;">
          <div style="text-align:center;margin-bottom:16px;">
            <h1 style="font-size:26px;font-weight:300;text-transform:uppercase;letter-spacing:0.22em;margin:0 0 8px;">${escapeHtml(h.name)}</h1>
            <div style="height:1px;width:88px;background:${accent};margin:0 auto 10px;"></div>
            <div style="font-size:11.5px;color:#6b7280;">${contactParts.map(escapeHtml).join(' &nbsp;|&nbsp; ')}</div>
          </div>
          <div style="background:#f8fafc;border-left:4px solid ${accent};padding:12px 14px;border-radius:0 8px 8px 0;">
            <div style="font-size:10px;font-weight:700;color:#9ca3af;text-transform:uppercase;letter-spacing:0.12em;margin-bottom:4px;">${escapeHtml(h.date)}</div>
            ${h.recipientName ? `<div style="font-weight:800;font-size:13px;color:#111827;">${escapeHtml(h.recipientName)}</div>` : ''}
            ${h.companyName ? `<div style="font-size:12.5px;color:#4b5563;">${escapeHtml(h.companyName)}</div>` : ''}
          </div>
        </div>`;
    case 'executive-slate':
      return `
        <div style="margin-bottom:24px;color:#1f2937;">
          <div style="border-bottom:4px solid #334155;padding-bottom:10px;margin-bottom:14px;">
            <h1 style="font-size:28px;font-weight:800;letter-spacing:-0.02em;color:#1e293b;text-transform:uppercase;margin:0;">${escapeHtml(h.name)}</h1>
            <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.14em;color:#64748b;margin-top:4px;">Official Candidacy</div>
          </div>
          <div style="display:flex;justify-content:space-between;gap:16px;font-size:11.5px;">
            <div style="color:#4b5563;">
              <div style="font-weight:700;color:#0f172a;">Application Date:</div>
              <div>${escapeHtml(h.date)}</div>
              ${h.recipientName ? `<div style="font-weight:700;color:#0f172a;margin-top:6px;">Attention:</div><div style="font-weight:600;">${escapeHtml(h.recipientName)}</div>` : ''}
              ${h.companyName ? `<div>${escapeHtml(h.companyName)}</div>` : ''}
            </div>
            <div style="text-align:right;color:#4b5563;border-left:1px solid #e2e8f0;padding-left:14px;">
              <div style="font-weight:700;color:#0f172a;">Contact Details:</div>
              ${contactParts.map((c) => `<div>${escapeHtml(c)}</div>`).join('')}
            </div>
          </div>
        </div>`;
    case 'modern':
    default:
      return `
        <div style="margin-bottom:20px;display:flex;justify-content:space-between;align-items:flex-start;border-left:4px solid ${accent};padding-left:20px;padding-top:4px;padding-bottom:4px;color:#1f2937;">
          <div>
            <h1 style="font-size:28px;font-weight:900;letter-spacing:-0.03em;margin:0 0 6px;">${escapeHtml(h.name)}</h1>
            <div style="font-size:12.5px;color:#4b5563;line-height:1.45;">
              ${h.recipientName ? `<div style="font-weight:600;color:#374151;margin-top:4px;">To: ${escapeHtml(h.recipientName)}</div>` : ''}
              ${h.companyName ? `<div>${escapeHtml(h.companyName)}</div>` : ''}
              <div style="margin-top:2px;">${escapeHtml(h.date)}</div>
            </div>
          </div>
          <div style="text-align:right;font-size:12px;color:#4b5563;line-height:1.5;">
            ${contactParts.map((c) => `<div>${escapeHtml(c)}</div>`).join('')}
          </div>
        </div>`;
  }
}

export function buildCoverLetterHtml(
  coverLetter: CoverLetterRenderInput,
  options: RenderCoverLetterPdfOptions = {}
): string {
  const { paperSize = 'A4', signatureName } = options;
  const designMeta = options.design || coverLetter.metadata?.design || {};
  const templateType =
    options.templateType || coverLetter.metadata?.templateType || 'modern';

  const fontSize = Math.min(18, Math.max(12, Number(designMeta.fontSize) || 14));
  const lineHeight = Math.min(2.0, Math.max(1.25, Number(designMeta.lineHeight) || 1.55));
  const pageMarginCqw = Math.min(12, Math.max(4, Number(designMeta.pageMargin) || 7));
  const accentColor = designMeta.accentColor || '#013f2e';
  const fontStack = getDocumentFontStack(designMeta.fontFamily || 'font-sans');

  const dims = getPageDimensions(paperSize);
  const headerInfo = parseCoverLetterHeaderInfo(
    coverLetter,
    options.cvData || coverLetter.cvData,
    signatureName
  );
  const { paragraphs, hasClosingInBody } = extractCleanCoverLetterParagraphs(coverLetter);

  const paddingPx = Math.round((pageMarginCqw / 100) * dims.widthPx);
  const hasGreeting = paragraphs.length > 0 && /^dear\s+/i.test(paragraphs[0]);

  const bodyHtml = paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 13px;line-height:${lineHeight};font-size:${fontSize}px;color:#111827;">${escapeHtml(p)}</p>`
    )
    .join('\n');

  const closingHtml = !hasClosingInBody
    ? `<div style="margin-top:20px;font-size:${fontSize}px;line-height:${lineHeight};color:#111827;">
         <p style="margin:0 0 10px;">Sincerely,</p>
         <p style="margin:0;font-weight:600;">${escapeHtml(headerInfo.name)}</p>
       </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <link rel="stylesheet" href="${DOCUMENT_GOOGLE_FONTS_URL}" />
  <style>
    @page { size: ${paperSize}; margin: 0; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #111827;
      font-family: ${fontStack};
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .page-sheet {
      --cv-accent: ${accentColor};
      width: ${dims.widthPx}px;
      min-height: ${dims.heightPx}px;
      padding: ${paddingPx}px;
      margin: 0 auto;
      background: #ffffff;
    }
  </style>
</head>
<body>
  <div class="page-sheet">
    ${renderHeaderHtml(templateType, headerInfo, accentColor)}
    ${!hasGreeting ? `<p style="margin:0 0 14px;font-size:${fontSize}px;line-height:${lineHeight};color:#111827;">Dear ${escapeHtml(headerInfo.recipientName)},</p>` : ''}
    ${bodyHtml}
    ${closingHtml}
  </div>
</body>
</html>`;
}
