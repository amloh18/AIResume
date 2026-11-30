/**
 * TEMPORARY dev-only export route — removed after the PDF verification.
 * Prints the real rendered mock-CV page with Chromium, the same browser
 * engine the product's PDFService uses.
 */
import { NextResponse } from 'next/server';
import puppeteer from 'puppeteer';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (process.env.NODE_ENV === 'production') {
    return new NextResponse('Not found', { status: 404 });
  }

  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--font-render-hinting=none', '--force-color-profile=srgb'],
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1200, height: 1400, deviceScaleFactor: 2 });
    // `networkidle0` never settles in `next dev` (HMR keeps a socket open).
    await page.goto('http://127.0.0.1:3100/dev-cv-mock', { waitUntil: 'load', timeout: 60000 });
    await page.waitForSelector('.cv-snapshot-wrapper', { timeout: 30000 });
    // Wait out hydration (it re-creates the page) and font loading.
    await page.evaluate(async () => {
      await (document as any).fonts.ready;
      await new Promise((resolve) => setTimeout(resolve, 1200));
    });
    // The app's global print styles target the editor canvas; print the screen
    // layout with only the A4 snapshot left in the document.
    await page.emulateMediaType('screen');
    await page.evaluate(async () => {
      document.querySelectorAll('[data-dev-toolbar], nextjs-portal').forEach((el) => el.remove());
      // Cookie banner / dev overlays are position:fixed and must not print.
      document.querySelectorAll('body *').forEach((el) => {
        if (el.closest('.cv-snapshot-wrapper')) return;
        if (window.getComputedStyle(el as Element).position === 'fixed') el.remove();
      });
      document.documentElement.style.cssText = 'margin:0;padding:0;background:#fff;overflow:hidden';
      document.body.style.cssText = 'margin:0;padding:0;background:#fff;overflow:hidden';
      const main = document.querySelector('main') as HTMLElement | null;
      if (main) main.style.cssText = 'margin:0;padding:0;background:#fff;min-height:0;width:794px';
      const holder = document.querySelector('main > div:last-child') as HTMLElement | null;
      if (holder) holder.style.cssText = 'width:794px;margin:0;box-shadow:none';
      document.querySelectorAll<HTMLElement>('.cv-snapshot-wrapper').forEach((el) => {
        el.style.margin = '0';
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
    });

    // Cookie consent can mount after hydration; clear fixed overlays once more
    // immediately before printing.
    await page.evaluate(() => {
      document.querySelectorAll('body *').forEach((el) => {
        if (el.closest('.cv-snapshot-wrapper')) return;
        if (window.getComputedStyle(el as Element).position === 'fixed') el.remove();
        else if (window.getComputedStyle(el as Element).position === 'sticky') el.remove();
      });
    });
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 150)));

    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
    });

    return new NextResponse(Buffer.from(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="mock-cv.pdf"',
        'Cache-Control': 'no-store',
      },
    });
  } finally {
    await browser.close();
  }
}
