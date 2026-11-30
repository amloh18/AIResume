import { UnifiedCVDataStructure } from '@/types/unified-cv-schema';
import { ITemplate } from '@/types/template';
import { templateRendererService } from './templateRendererService';
import { rendererHealthService } from './rendererHealthService';
import { pdfCacheService } from './pdfCacheService';
import { fileProtectionService } from './fileProtectionService';
import { BaseService } from './baseService';
import { puppeteerPoolService } from './puppeteerPoolService';
import { configService } from './configService';
import { metricsService } from './metricsService';
import { logger } from '@/lib/structured-logger';
import { getPageDimensions, PaperSize } from '@/lib/templates/page-dimensions';
import { formatDateRange } from '@/lib/utils/date-range';

export interface PDFGenerationOptions {
  paperSize?: 'A4' | 'Letter';
  orientation?: 'portrait' | 'landscape';
  format?: 'pdf' | 'docx' | 'doc';
  password?: string;
  sectionOrder?: string[];
  sectionVisibility?: Record<string, boolean>;
  htmlContent?: string;
}

/**
 * Raised when a caller supplied rendered canvas markup (a designed CV) but this
 * process has no headless browser to print it with.
 *
 * The text-only jsPDF fallback cannot represent a designed document, so
 * returning it would silently hand the user a different document than the one
 * on screen. Callers that can do better (the editor falls back to a high-DPI
 * raster capture of the live canvas) must be able to tell this apart from a
 * generic failure.
 */
export class PDFRendererUnavailableError extends Error {
  readonly code = 'PDF_RENDERER_UNAVAILABLE';

  constructor(message = 'No headless renderer is configured for HTML PDF export') {
    super(message);
    this.name = 'PDFRendererUnavailableError';
  }
}

export class PDFService extends BaseService {
  private static instance: PDFService;

  private constructor() {
    super('PDFService');
  }

  static getInstance(): PDFService {
    if (!PDFService.instance) {
      PDFService.instance = new PDFService();
    }
    return PDFService.instance;
  }

  /**
   * Generate PDF from CV data and template (enhanced version)
   * Uses TemplateRenderer to match preview exactly
   */
  static async generatePDF(
    cvData: UnifiedCVDataStructure,
    template: ITemplate,
    options: PDFGenerationOptions = {}
  ): Promise<Blob> {
    const instance = PDFService.getInstance();
    return instance.generatePDFInternal(cvData, template, options);
  }

  private async generatePDFInternal(
    cvData: UnifiedCVDataStructure,
    template: ITemplate,
    options: PDFGenerationOptions = {}
  ): Promise<Blob> {
    return this.timeOperation('generatePDF', async () => {
      const config = configService.getPDFConfig();
      const cacheConfig = config.cache;

      // Check cache first - bypass for custom WYSIWYG editor HTML content
      const cacheKey = options.htmlContent
        ? null
        : pdfCacheService.generateCacheKey(
            cvData,
            template,
            options.paperSize || 'A4',
            options.format || 'pdf'
          );

      if (cacheKey) {
        const cached = await pdfCacheService.get(cacheKey);
        if (cached) {
          await metricsService.trackOperation(
            this.serviceName,
            'generatePDF',
            0,
            true,
            undefined,
            { cached: true }
          );
          return cached;
        }
      }

      // A designed CV arrives as pre-rendered canvas markup. Printing it with
      // a headless browser is the ONLY way to keep the design as vector text;
      // the jsPDF fallback below draws plain Helvetica sections and would hand
      // the user a completely different document. Fail loudly instead so the
      // editor can use its design-preserving raster capture.
      const requiresHtmlFidelity = !!options.htmlContent;

      // Generate PDF with retry logic
      const renderPdf = async () => {
        // Check renderer health
        const isHealthy = await rendererHealthService.checkHealth();
        if (!isHealthy) {
          if (requiresHtmlFidelity) {
            throw new PDFRendererUnavailableError(
              'Renderer health check failed; refusing to emit a text-only PDF for a designed CV'
            );
          }
          logger.warn(`${this.serviceName}: Renderer health check failed, using fallback`);
          return await this.generatePDFFallback(cvData, template, options);
        }
        // Render template to HTML
        logger.info('PDF Generation - Rendering template to HTML', {
          templateName: template?.name,
          templateId: template?.id || template?._id,
          customRenderer: template?.customRenderer,
          hasCustomRenderer: !!template?.customRenderer,
          paperSize: options.paperSize || 'A4',
          hasCustomHtml: !!options.htmlContent
        });

        const html = options.htmlContent || await templateRendererService.renderToHTML(cvData, template, {
          paperSize: options.paperSize || 'A4',
          orientation: options.orientation || 'portrait',
          sectionOrder: options.sectionOrder,
          sectionVisibility: options.sectionVisibility
        });

        // Log the first 500 chars of HTML for debugging template identification
        logger.info('PDF Generation - HTML rendered', {
          htmlLength: html.length,
          htmlPreview: html.substring(0, 500),
          containsCustomTemplateClass: html.includes('data-driven-pro-template') ||
            html.includes('tech-pro-blue-template') ||
            html.includes('elegant-timeline-template'),
          containsGenericCV: html.includes('cv-container')
        });

        // Generate PDF from HTML using Puppeteer pool
        let pdfBuffer: Buffer;
        try {
          pdfBuffer = await this.generatePDFFromHTML(cvData, html, options);
        } catch (puppeteerError) {
          logger.error(`${this.serviceName}: Puppeteer PDF generation failed`, puppeteerError instanceof Error ? puppeteerError : new Error(String(puppeteerError)), {
            templateName: template?.name,
            customRenderer: template?.customRenderer
          });
          if (requiresHtmlFidelity) {
            throw new PDFRendererUnavailableError(
              `Headless rendering failed: ${puppeteerError instanceof Error ? puppeteerError.message : String(puppeteerError)}`
            );
          }
          // Fallback to alternative method
          logger.warn('Falling back to jsPDF (template styling will NOT be applied)');
          return await this.generatePDFFallback(cvData, template, options);
        }

        // Apply protection if password provided
        if (options.password) {
          pdfBuffer = await fileProtectionService.protectPDF(pdfBuffer, options.password);
        }

        const blob = new Blob([new Uint8Array(pdfBuffer)], { type: 'application/pdf' });

        // Cache the result
        if (cacheKey) {
          await pdfCacheService.set(cacheKey, blob, cacheConfig.ttl);
        }

        return blob;
      };

      // An unavailable browser is not transient, and the editor has a
      // design-preserving fallback of its own — retrying only delays it. It also
      // keeps PDFRendererUnavailableError intact: `withRetry` wraps failures in
      // a generic ServiceError, which the export route would no longer be able
      // to recognise.
      if (requiresHtmlFidelity) {
        return renderPdf();
      }

      return this.withRetry(
        renderPdf,
        configService.getRetryConfig(),
        { cvId: (cvData as any).id, templateId: template?.id || template?._id }
      );
    });
  }

  /**
   * Generate PDF from HTML using Puppeteer pool
   */
  private async generatePDFFromHTML(
    cvData: UnifiedCVDataStructure,
    html: string,
    options: PDFGenerationOptions
  ): Promise<Buffer> {
    const config = configService.getPDFConfig().puppeteer;
    const browser = await puppeteerPoolService.getBrowser();

    try {
      const page = await browser.newPage();

      try {
        // Set timeout
        page.setDefaultTimeout(config.timeout);

        // Set viewport to match the @page CSS dimensions EXACTLY.
        // Single source of truth: page-dimensions.ts (used by the canvas too).
        const paper = getPageDimensions((options.paperSize || 'A4') as PaperSize);
        const viewportWidth = Math.round(paper.widthPx);

        // Validate viewport matches expected dimensions
        const expectedWidthMM = paper.widthMm;
        const actualWidthMM = Math.round((viewportWidth / 96) * 25.4); // Convert px to mm
        
        logger.info('PDF Generation - Viewport Configuration', {
          paperSize: options.paperSize || 'A4',
          viewportWidthPx: viewportWidth,
          expectedWidthMM,
          actualWidthMM,
          widthMatches: Math.abs(expectedWidthMM - actualWidthMM) <= 2 // Allow 2mm tolerance
        });
        
        await page.setViewport({
          width: viewportWidth,
          height: 10000, // Very tall to allow all content
          deviceScaleFactor: 1 // No scaling to match CSS exactly
        });

        // Set content
        await page.setContent(html, {
          waitUntil: ['load', 'domcontentloaded', 'networkidle0']
        });

        // Wait for fonts to be fully loaded to prevent spacing/metric mismatches
        try {
          await page.evaluateHandle('document.fonts.ready');
        } catch (fontError) {
          logger.warn('Failed to wait for fonts to load:', fontError instanceof Error ? fontError : new Error(String(fontError)));
        }

        // Wait for document to be fully laid out and calculate body height
        const bodyHeight = await page.evaluate(() => {
          // Force layout recalculation
          document.body.offsetHeight;
          return document.body.scrollHeight;
        });

        logger.info('PDF Generation - Body height measured', { bodyHeight, expectedMinHeight: Math.round(getPageDimensions((options.paperSize || 'A4') as PaperSize).heightPx) });

        // Extract name for PDF metadata
        const name = (cvData.basics?.name || 'Resume').trim();
        const title = `${name} - Resume`;

        // Generate text-based PDF (not image-based) for ATS compatibility
        const pdfBuffer = await page.pdf({
          format: options.paperSize || 'A4',
          landscape: options.orientation === 'landscape',
          printBackground: true,
          // CRITICAL: Margins set to 0mm because @page CSS rule in HTML provides the actual margins
          // The HTML contains: @page { margin: 12mm 15mm 12mm 15mm; }
          // Setting margins here would ADD to those CSS margins, causing double padding
          margin: {
            top: '0mm',
            right: '0mm',
            bottom: '0mm',
            left: '0mm'
          },
          // Add metadata for ATS compatibility (Critical Action Item - Edge Case #36)
          displayHeaderFooter: false,
          // Ensure proper encoding
          tagged: true, // PDF/A compliance for better ATS parsing
          // Inject PDF metadata for ATS compatibility
          title: title,
          author: name,
          subject: 'Resume',
          keywords: 'Resume, CV, Curriculum Vitae',
          creator: 'AIResume',
          producer: 'AIResume'
        });

        return Buffer.from(pdfBuffer);
      } finally {
        await page.close();
      }
    } finally {
      await puppeteerPoolService.releaseBrowser(browser);
    }
  }

  /**
   * Fallback PDF generation using jsPDF (simpler but less accurate)
   */
  private async generatePDFFallback(
    cvData: UnifiedCVDataStructure,
    template: ITemplate,
    options: PDFGenerationOptions
  ): Promise<Blob> {
    console.log('Using fallback PDF generation');

    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF({
      orientation: options.orientation === 'landscape' ? 'landscape' : 'portrait',
      unit: 'mm',
      format: options.paperSize === 'Letter' ? 'letter' : 'a4'
    });

    // Set font
    doc.setFont('helvetica');

    const basics = cvData?.basics || {} as any;

    // Header
    doc.setFontSize(24);
    doc.setTextColor(37, 99, 235);
    doc.text(String(basics.name || 'Candidate'), 20, 30);

    // Contact info
    doc.setFontSize(12);
    doc.setTextColor(100, 100, 100);
    let yPos = 40;
    if (basics.email) {
      doc.text(String(basics.email), 20, yPos);
      yPos += 7;
    }
    if (basics.phone) {
      doc.text(String(basics.phone), 20, yPos);
      yPos += 7;
    }
    if (basics.location?.city) {
      doc.text(String(basics.location.city), 20, yPos);
      yPos += 7;
    }

    // Summary
    if (basics.summary) {
      yPos += 10;
      doc.setFontSize(16);
      doc.setTextColor(37, 99, 235);
      doc.text('Professional Summary', 20, yPos);
      yPos += 10;
      doc.setFontSize(12);
      doc.setTextColor(50, 50, 50);
      const summaryLines = doc.splitTextToSize(String(basics.summary), 170);
      doc.text(summaryLines, 20, yPos);
      yPos += summaryLines.length * 7 + 10;
    }

    // Experience
    if (Array.isArray(cvData?.work) && cvData.work.length > 0) {
      doc.setFontSize(16);
      doc.setTextColor(37, 99, 235);
      doc.text('Work Experience', 20, yPos);
      yPos += 10;

      cvData.work.forEach((exp: any) => {
        if (!exp) return;
        if (yPos > 250) {
          doc.addPage();
          yPos = 20;
        }

        const roleTitle = String(exp.position || exp.title || exp.role || 'Position');
        const companyName = String(exp.name || exp.company || 'Company');
        const dateRange = formatDateRange(exp.startDate, exp.endDate);

        doc.setFontSize(14);
        doc.setTextColor(50, 50, 50);
        doc.text(roleTitle, 20, yPos);
        yPos += 7;

        doc.setFontSize(12);
        doc.setTextColor(100, 100, 100);
        doc.text([companyName, dateRange].filter(Boolean).join(' | '), 20, yPos);
        yPos += 7;

        const summaryText = exp.summary || (Array.isArray(exp.highlights) ? exp.highlights.join(' ') : '');
        if (summaryText) {
          const descLines = doc.splitTextToSize(String(summaryText), 170);
          doc.text(descLines, 20, yPos);
          yPos += descLines.length * 7;
        }

        yPos += 5;
      });
    }

    // Education
    if (Array.isArray(cvData?.education) && cvData.education.length > 0) {
      if (yPos > 250) {
        doc.addPage();
        yPos = 20;
      }

      doc.setFontSize(16);
      doc.setTextColor(37, 99, 235);
      doc.text('Education', 20, yPos);
      yPos += 10;

      cvData.education.forEach((edu: any) => {
        if (!edu) return;
        if (yPos > 250) {
          doc.addPage();
          yPos = 20;
        }

        const degreeStr = [edu.studyType, edu.area ? `in ${edu.area}` : ''].filter(Boolean).join(' ') || edu.degree || 'Degree';
        doc.setFontSize(14);
        doc.setTextColor(50, 50, 50);
        doc.text(String(degreeStr), 20, yPos);
        yPos += 7;

        doc.setFontSize(12);
        doc.setTextColor(100, 100, 100);
        const instStr = [edu.institution || edu.school || 'University', formatDateRange(edu.startDate, edu.endDate)].filter(Boolean).join(' | ');
        doc.text(String(instStr), 20, yPos);
        yPos += 10;
      });
    }

    // Skills
    if (Array.isArray(cvData?.skills) && cvData.skills.length > 0) {
      if (yPos > 250) {
        doc.addPage();
        yPos = 20;
      }

      doc.setFontSize(16);
      doc.setTextColor(37, 99, 235);
      doc.text('Skills', 20, yPos);
      yPos += 10;

      cvData.skills.forEach((skill) => {
        if (!skill) return;
        if (yPos > 250) {
          doc.addPage();
          yPos = 20;
        }

        doc.setFontSize(12);
        doc.setTextColor(50, 50, 50);
        const skillAny = skill as any;
        const skillCategory = skillAny.category || skillAny.name || 'Skills';
        const skillItems = Array.isArray(skillAny.skills) ? skillAny.skills : Array.isArray(skillAny.keywords) ? skillAny.keywords : [];
        doc.text(`${skillCategory}: ${skillItems.join(', ')}`, 20, yPos);
        yPos += 7;
      });
    }

    return doc.output('blob');
  }

  static downloadPDF(blob: Blob, filename: string = 'cv.pdf') {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
}
