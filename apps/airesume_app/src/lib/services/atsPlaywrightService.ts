/**
 * ATS Playwright Automation Service
 *
 * Deterministic, robust browser automation for filling ATS application forms
 * (Greenhouse, Lever, Ashby, Workable).
 *
 * FEATURES & BEST PRACTICES:
 * - Anti-bot & Stealth: Ignores invisible/hidden CAPTCHA scripts (v3/Turnstile 0x0)
 * - Intelligent Custom Question Answering: Work authorization, Visa sponsorship,
 *   EEO demographics (Gender, Race, Veteran, Disability), Location, Notice period, etc.
 * - Form Element Agnostic: Accurately handles <select> dropdowns, radio button groups,
 *   checkboxes, textareas, and text/email/tel/url inputs.
 * - Safe Submission Verification: Ensures confirmed submissions are never falsely flagged.
 * - Document Uploads: Handles tailored Resume PDF and Cover Letter PDF / text.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  answerFormFieldsWithAgy,
  matchOptionText,
  type FormFieldPromptDescriptor,
} from './aiFormFillerService';

// Playwright types loaded dynamically at runtime
type Page = any;
type Browser = any;
type BrowserContext = any;

export interface ATSField {
  name: string;
  type: string;
  required: boolean;
  selector: string;
  label: string;
  value?: string;
}

export interface CandidateData {
  firstName?: string;
  lastName?: string;
  fullName?: string;
  email: string;
  phone?: string;
  linkedin?: string;
  portfolio?: string;
  location?: string;
  city?: string;
  country?: string;
  address?: string;
  postalCode?: string;
  workAuthorization?: boolean;
  visaSponsorship?: boolean;
  salaryExpectation?: string;
  noticePeriod?: string;
  yearsOfExperience?: string | number;
  workStartMonth?: string;
  workStartYear?: string;
  workEndMonth?: string;
  workEndYear?: string;
  isCurrentRole?: boolean;
  resumePdf?: Buffer;
  resumeFileName?: string;
  coverLetterPdf?: Buffer;
  coverLetterFileName?: string;
  coverLetterText?: string;
  currentCompany?: string;
  jobTitle?: string;
  degree?: string;
  school?: string;
  summary?: string;
  skills?: string[];
  experienceHighlights?: string[];
  targetJobTitle?: string;
  targetCompany?: string;
  targetJobDescription?: string;
  screeningAnswers?: Array<{ question: string; answer: string | number | boolean }>;
  /** Populated per-page by `prefetchAiFieldAnswersForPage` (keyed by selector & normalized label). */
  aiFieldAnswers?: Record<string, string>;
}

export interface ATSDetectionResult {
  atsType: string;
  formDetected: boolean;
  fields: ATSField[];
  hasCAPTCHA: boolean;
  captchaType?: string;
  screenshot?: Buffer;
}

export interface ATSFillResult {
  fieldsFilled: number;
  fieldsSkipped: number;
  skippedFields: Array<{ name: string; reason: string }>;
  errors: string[];
}

export interface ATSSubmissionResult {
  success: boolean;
  confirmed: boolean;
  confirmationId?: string;
  confirmationUrl?: string;
  confirmationText?: string;
  error?: string;
  hasCAPTCHA: boolean;
  screenshot?: Buffer;
  evidence: {
    submitButtonClicked: boolean;
    navigationOccurred: boolean;
    successTextFound: boolean;
    confirmationUrlMatched: boolean;
    responseStatus?: number;
  };
}

/**
 * Detect user-blocking CAPTCHA on page.
 * Returns true ONLY if an interactive, visible CAPTCHA challenge is actually blocking the user.
 * Invisible reCAPTCHA v3 or Cloudflare background script tags (0x0 or hidden) are ignored.
 */
export async function detectCAPTCHA(page: Page): Promise<{ detected: boolean; type?: string }> {
  // 1. Check for active/visible challenge iframes or modals
  const activeChallengeSelectors = [
    { selector: 'iframe[src*="recaptcha/api2/bframe"]', type: 'reCAPTCHA Challenge' },
    { selector: 'iframe[src*="recaptcha/enterprise/bframe"]', type: 'reCAPTCHA Challenge' },
    { selector: 'iframe[title*="recaptcha challenge" i]', type: 'reCAPTCHA Challenge' },
    { selector: 'iframe[src*="hcaptcha.com"][src*="challenge"]', type: 'hCaptcha Challenge' },
    { selector: 'iframe[src*="challenges.cloudflare.com"]', type: 'Cloudflare Turnstile' },
    { selector: '.g-recaptcha-bubble-arrow', type: 'reCAPTCHA Bubble' },
    { selector: '#cf-turnstile-wrapper', type: 'Cloudflare Turnstile' },
    { selector: 'div[class*="captcha-modal"]', type: 'CAPTCHA Modal' },
  ];

  for (const { selector, type } of activeChallengeSelectors) {
    try {
      const el = await page.$(selector);
      if (el) {
        const isVisible = await el.isVisible().catch(() => false);
        if (isVisible) {
          const box = await el.boundingBox().catch(() => null);
          if (box && box.width >= 40 && box.height >= 40) {
            return { detected: true, type };
          }
        }
      }
    } catch {
      // Continue
    }
  }

  // 2. Check standard captcha containers, but verify they are VISIBLE and interactive size
  // and NOT a passive invisible verification badge (like reCAPTCHA Enterprise size=invisible)
  const standardSelectors = [
    { selector: 'iframe[src*="recaptcha"]:not([src*="size=invisible"])', type: 'reCAPTCHA' },
    { selector: '.g-recaptcha:not([data-size="invisible"])', type: 'reCAPTCHA' },
    { selector: '#captcha', type: 'CAPTCHA' },
    { selector: 'iframe[src*="hcaptcha"]:not([src*="invisible"])', type: 'hCaptcha' },
    { selector: '.h-captcha:not([data-size="invisible"])', type: 'hCaptcha' },
  ];

  for (const { selector, type } of standardSelectors) {
    try {
      const els = await page.$$(selector);
      for (const el of els) {
        const src = (await el.getAttribute('src').catch(() => '')) || '';
        if (src.includes('size=invisible') || src.includes('enterprise/anchor')) {
          continue;
        }

        const isInsideBadge = await el.evaluate((e: any) => !!e.closest('.grecaptcha-badge, [class*="recaptcha-badge"]')).catch(() => false);
        if (isInsideBadge) continue;

        const isVisible = await el.isVisible().catch(() => false);
        if (isVisible) {
          const box = await el.boundingBox().catch(() => null);
          // A real interactive CAPTCHA checkbox has minimum width ~100px and height ~40px
          if (box && box.width >= 100 && box.height >= 40) {
            return { detected: true, type };
          }
        }
      }
    } catch {
      // Continue
    }
  }

  return { detected: false };
}

/**
 * Wait for a client-rendered ATS form (React/SPA) to hydrate and expose interactive inputs.
 */
export async function waitForAtsFormReady(page: Page, timeoutMs = 12_000): Promise<void> {
  try {
    await page.waitForSelector(
      'form input:not([type="hidden"]), form textarea, form select, input[name="_systemfield_name"], input[name="email"], #first_name, #email, input[type="file"]',
      { timeout: timeoutMs }
    );
    await page.waitForTimeout(400);
  } catch {
    // Best-effort: caller proceeds to field detection and handles missing forms cleanly
  }
}

/**
 * Upload a PDF buffer using Playwright's auto-retrying Locator API so React re-renders
 * never fail with "Cannot set input files to detached element".
 */
export async function uploadFileToInput(
  page: Page,
  selectors: string[],
  buffer: Buffer | undefined,
  fileName: string,
  opts?: { excludeDataUi?: string[] }
): Promise<{ found: boolean; uploaded: boolean; error?: string }> {
  if (!buffer) {
    return { found: false, uploaded: false, error: 'Missing PDF buffer' };
  }

  const normalizedBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const excluded = new Set((opts?.excludeDataUi || []).map((v) => v.toLowerCase()));

  for (const selector of selectors) {
    try {
      const count = await page.locator(selector).count().catch(() => 0);
      if (count === 0) continue;

      for (let i = 0; i < count; i++) {
        const loc = page.locator(selector).nth(i);
        const meta = await loc
          .evaluate((el: HTMLElement) => ({
            tag: el.tagName.toLowerCase(),
            type: el.getAttribute('type')?.toLowerCase() || '',
            dataUi: (el.getAttribute('data-ui') || el.getAttribute('data-qa') || '').toLowerCase(),
            accept: (el.getAttribute('accept') || '').toLowerCase(),
          }))
          .catch(() => null);

        if (!meta || meta.tag !== 'input' || meta.type !== 'file') continue;
        if (meta.dataUi && excluded.has(meta.dataUi)) continue;
        // Never upload a resume PDF into an image-only avatar uploader
        if (meta.accept && !meta.accept.includes('pdf') && /image\/|\.(jpg|jpeg|png|gif)/i.test(meta.accept)) {
          continue;
        }

        await loc.setInputFiles({
          name: fileName,
          mimeType: 'application/pdf',
          buffer: normalizedBuffer,
        });
        await page.waitForTimeout(1500);
        return { found: true, uploaded: true };
      }
    } catch (err: any) {
      return { found: true, uploaded: false, error: err?.message || String(err) };
    }
  }

  return { found: false, uploaded: false };
}

/**
 * Resolve candidate value for a given field label (deterministic first, then AI-resolved via agy_bridge).
 */
function resolveCandidateValueForLabel(
  label: string,
  candidateData: CandidateData,
  selector?: string
): string {
  const lowerLabel = (label || '').toLowerCase().trim();

  // 1. Check explicit screening answers first
  if (candidateData.screeningAnswers && candidateData.screeningAnswers.length > 0) {
    for (const sa of candidateData.screeningAnswers) {
      const qLower = (sa.question || '').toLowerCase().trim();
      if (qLower && (lowerLabel.includes(qLower) || qLower.includes(lowerLabel))) {
        return String(sa.answer);
      }
    }
  }

  // 2. Name fields
  if (/^(legal\s*)?first\s*name/i.test(lowerLabel) || /given\s*name/i.test(lowerLabel)) {
    return candidateData.firstName || '';
  }
  if (/^(legal\s*)?last\s*name/i.test(lowerLabel) || /surname/i.test(lowerLabel) || /family\s*name/i.test(lowerLabel)) {
    return candidateData.lastName || '';
  }
  if (/\bfull\s*name\b/i.test(lowerLabel) || /\byour\s*name\b/i.test(lowerLabel) || /^name$/i.test(lowerLabel)) {
    return candidateData.fullName || `${candidateData.firstName || ''} ${candidateData.lastName || ''}`.trim();
  }

  // 3. Contact details
  if (/email/i.test(lowerLabel)) {
    return candidateData.email || '';
  }
  if (/phone|mobile|cell/i.test(lowerLabel)) {
    return candidateData.phone || '';
  }

  // 4. Links & Portfolios
  if (/linkedin/i.test(lowerLabel)) {
    return candidateData.linkedin || '';
  }
  if (/portfolio|website|github|blog/i.test(lowerLabel)) {
    return candidateData.portfolio || candidateData.linkedin || '';
  }

  // 5. Work Authorization & Sponsorship (Critical ATS gate)
  if (/legally authorized|authorized to work|eligible to work|work authorization|right to work/i.test(lowerLabel)) {
    return candidateData.workAuthorization !== false ? 'Yes' : 'No';
  }
  if (/sponsorship|require.*visa|visa.*require|need.*sponsorship|require.*sponsorship/i.test(lowerLabel)) {
    return candidateData.visaSponsorship === true ? 'Yes' : 'No';
  }

  // 6. Age verification
  if (/18 years|age of 18|legal age|are you 18/i.test(lowerLabel)) {
    return 'Yes';
  }

  // 7. Employment history & compliance questions
  if (/employed by|worked\s+(?:for|at)|previous.*employee/i.test(lowerLabel)) {
    return 'No';
  }
  if (/relative|family.*employed|conflict of interest/i.test(lowerLabel)) {
    return 'No';
  }
  if (/government|public official/i.test(lowerLabel)) {
    return 'No';
  }
  if (/^(current\s*)?(employer|company(\s*name)?|organization)$/i.test(lowerLabel)) {
    return candidateData.currentCompany || '';
  }
  if (/^(current\s*)?(job\s*title|role|position|title)$/i.test(lowerLabel)) {
    return candidateData.jobTitle || '';
  }
  if (/start\s*date\s*month/i.test(lowerLabel) && candidateData.workStartMonth) {
    return candidateData.workStartMonth;
  }
  if (/start\s*date\s*year/i.test(lowerLabel) && candidateData.workStartYear) {
    return candidateData.workStartYear;
  }
  if (/end\s*date\s*month/i.test(lowerLabel) && candidateData.workEndMonth) {
    return candidateData.workEndMonth;
  }
  if (/end\s*date\s*year/i.test(lowerLabel) && candidateData.workEndYear) {
    return candidateData.workEndYear;
  }
  if (/^(school|university|institution|college)$/i.test(lowerLabel)) {
    return candidateData.school || '';
  }
  if (/^(degree|education level)$/i.test(lowerLabel)) {
    return candidateData.degree || '';
  }
  if (/whatsapp|sms|text message/i.test(lowerLabel)) {
    return 'Yes';
  }

  // 8. Location / Residence (never fabricate a default city)
  if (/^country$|country.*reside|country.*live|residence|current.*country/i.test(lowerLabel)) {
    return candidateData.country || '';
  }
  if (/^(location|city|current\s*location|current\s*city|preferred.*location)$/i.test(lowerLabel)) {
    return candidateData.city || candidateData.location || '';
  }
  if (/^(street\s*)?address$/i.test(lowerLabel)) {
    return candidateData.address || candidateData.location || candidateData.city || '';
  }
  if (/^(post(al)?\s*code|zip(\s*code)?)$/i.test(lowerLabel)) {
    return candidateData.postalCode || '';
  }

  // 9. EEO / Demographics (Standard compliance fields)
  if (/^gender$|\bgender\b|\bsex\b/i.test(lowerLabel)) {
    return 'Decline to self-identify';
  }
  if (/race|ethnicity|hispanic|latino/i.test(lowerLabel)) {
    return 'Decline to self-identify';
  }
  if (/veteran|military/i.test(lowerLabel)) {
    return 'I am not a protected veteran';
  }
  if (/disabilit|handicap|impairment/i.test(lowerLabel)) {
    return 'No, I do not have a disability';
  }

  // 10. Work parameters & Preferences (simple exact matches)
  if (/notice\s*period|availability|earliest start/i.test(lowerLabel)) {
    return candidateData.noticePeriod || 'Immediately';
  }
  if (/total.*years.*experience|years.*experience/i.test(lowerLabel) && candidateData.yearsOfExperience) {
    return String(candidateData.yearsOfExperience);
  }
  if (/salary|compensation|expected pay|desired pay/i.test(lowerLabel) && candidateData.salaryExpectation) {
    return candidateData.salaryExpectation;
  }
  if (/how did you hear/i.test(lowerLabel)) {
    return 'Online Job Board';
  }

  // 11. Check AI-resolved custom field answers from agy_bridge
  if (candidateData.aiFieldAnswers) {
    if (selector && candidateData.aiFieldAnswers[selector]) {
      return candidateData.aiFieldAnswers[selector];
    }
    if (lowerLabel && candidateData.aiFieldAnswers[lowerLabel]) {
      return candidateData.aiFieldAnswers[lowerLabel];
    }
  }

  return '';
}

/**
 * Inspect detected form fields + live DOM controls on the current ATS page and
 * batch-query VPS `agy_bridge` once for any non-trivial / custom / open-ended fields.
 */
async function prefetchAiFieldAnswersForPage(
  page: Page,
  fields: ATSField[],
  candidateData: CandidateData
): Promise<CandidateData> {
  try {
    const unresolved: Array<{ descriptor: FormFieldPromptDescriptor; lookupKeys: string[] }> = [];
    const seenKeys = new Set<string>();

    for (const field of fields) {
      if (field.type === 'file') continue;
      const label = (field.label || field.name || '').trim();
      if (!label) continue;
      const deterministic = resolveCandidateValueForLabel(label, { ...candidateData, aiFieldAnswers: undefined });
      if (deterministic) continue;

      const key = field.selector || label.toLowerCase();
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      let options: string[] | undefined;
      let maxLength: number | undefined;
      let placeholder: string | undefined;

      try {
        const meta = await page.$eval(field.selector, (el: any) => {
          const tag = el.tagName?.toLowerCase();
          const ph = el.getAttribute?.('placeholder') || undefined;
          const mlRaw = el.getAttribute?.('maxlength');
          const ml = mlRaw ? parseInt(mlRaw, 10) : undefined;
          let opts: string[] | undefined;
          if (tag === 'select') {
            opts = Array.from((el as HTMLSelectElement).options || [])
              .map((o) => o.text.trim())
              .filter(Boolean);
          } else if (el.getAttribute?.('role') === 'combobox') {
            const pairedId = el.getAttribute?.('data-form-field-input-id');
            const pairedSelect = pairedId ? document.getElementById(pairedId) : null;
            if (pairedSelect && pairedSelect.tagName?.toLowerCase() === 'select') {
              opts = Array.from((pairedSelect as HTMLSelectElement).options || [])
                .map((o) => o.text.trim())
                .filter((t) => Boolean(t) && !/^select(\s+an?\s+option)?$/i.test(t));
            }
          } else if (el.getAttribute?.('type') === 'radio') {
            const name = el.getAttribute('name');
            if (name) {
              opts = Array.from(document.querySelectorAll(`input[type="radio"][name="${name}"]`)).map((r: any) => {
                const rid = r.getAttribute('id');
                const lbl = rid ? document.querySelector(`label[for="${rid}"]`)?.textContent : r.parentElement?.textContent;
                return (lbl || r.value || '').trim();
              }).filter(Boolean);
            }
          }
          return { opts, ml: Number.isFinite(ml) ? ml : undefined, ph };
        }).catch(() => null);

        if (meta?.opts && meta.opts.length > 0) options = meta.opts;
        if (meta?.ml) maxLength = meta.ml;
        if (meta?.ph) placeholder = meta.ph;
      } catch {}

      unresolved.push({
        descriptor: {
          key,
          label,
          type: field.type || 'text',
          required: Boolean(field.required),
          options,
          placeholder,
          maxLength,
        },
        lookupKeys: [key, label.toLowerCase()],
      });
    }

    // Also scan extra container questions (e.g. React-Selects / button groups / unlabeled wrappers)
    const extraDescriptors = await page.evaluate(() => {
      const found: Array<{ key: string; label: string; type: string; required: boolean; options?: string[] }> = [];
      const containers = document.querySelectorAll(
        '.field-wrapper, .field, .text-input-wrapper, .select, .application-question, [id^="job_application_answers_attributes"], div[data-ui="field"], div[data-ui="form-field"], div[class*="ashby-application-form-field-entry"], div[class*="fieldEntry"]'
      );
      containers.forEach((c: Element, idx: number) => {
        const lbl = c.querySelector('label, [class*="label"], legend');
        const labelText = (lbl?.textContent || '').replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim();
        if (!labelText || /leave this field blank|do not fill|honeypot/i.test(labelText)) return;
        const input = c.querySelector('input:not([type="hidden"]):not([type="file"]):not(.iti__search-input), textarea, select, [role="combobox"]');
        if (!input) return;
        const id = input.getAttribute('id') || '';
        const name = input.getAttribute('name') || '';
        if (/honeypot|nickname_/i.test(id) || /honeypot/i.test(name)) return;
        const key = id ? `#${id}` : name ? `[name="${name}"]` : `wrapper_${idx}`;
        const tag = input.tagName.toLowerCase();
        const type = input.getAttribute('role') === 'combobox'
          ? 'combobox'
          : tag === 'select'
            ? 'select'
            : tag === 'textarea'
              ? 'textarea'
              : input.getAttribute('type') || 'text';
        const required = input.hasAttribute('required') || input.getAttribute('aria-required') === 'true' || (c.textContent || '').includes('*');
        let options: string[] | undefined;
        if (tag === 'select') {
          options = Array.from((input as HTMLSelectElement).options).map((o) => o.text.trim()).filter(Boolean);
        }
        found.push({ key, label: labelText, type, required, options });
      });
      return found;
    }).catch(() => []);

    for (const ex of extraDescriptors) {
      const deterministic = resolveCandidateValueForLabel(ex.label, { ...candidateData, aiFieldAnswers: undefined });
      if (deterministic || seenKeys.has(ex.key)) continue;
      seenKeys.add(ex.key);
      unresolved.push({
        descriptor: ex,
        lookupKeys: [ex.key, ex.label.toLowerCase()],
      });
    }

    if (unresolved.length === 0) return candidateData;

    const resolvedMap = await answerFormFieldsWithAgy(
      unresolved.map((u) => u.descriptor),
      candidateData
    );

    const mergedAnswers: Record<string, string> = { ...(candidateData.aiFieldAnswers || {}) };
    for (const item of unresolved) {
      const val = resolvedMap[item.descriptor.key];
      if (!val) continue;
      for (const lk of item.lookupKeys) {
        if (!mergedAnswers[lk]) mergedAnswers[lk] = val;
      }
    }

    return { ...candidateData, aiFieldAnswers: mergedAnswers };
  } catch {
    return candidateData;
  }
}

/**
 * Universal field filler helper.
 * Correctly interacts with <select>, radio buttons, checkboxes, textareas, and text inputs.
 */
async function fillFieldIntelligently(
  page: Page,
  selector: string,
  label: string,
  isRequired: boolean,
  fieldType: string,
  candidateData: CandidateData
): Promise<boolean> {
  const el = await page.$(selector).catch(() => null);
  if (!el) return false;

  const isHoneypot = await el
    .evaluate((n: HTMLElement) => {
      const id = (n.id || '').toLowerCase();
      const name = (n.getAttribute('name') || '').toLowerCase();
      const ariaHidden = n.getAttribute('aria-hidden') === 'true';
      const tabIndex = n.getAttribute('tabindex') === '-1';
      if (id.includes('honeypot') || name.includes('honeypot') || /^nickname_/.test(id)) return true;
      if (ariaHidden && tabIndex) return true;
      const lbl = (n.closest('label')?.textContent || '').toLowerCase();
      return /leave this field blank|do not fill|honeypot/i.test(lbl);
    })
    .catch(() => false);
  if (isHoneypot) return false;

  const isVisible = await el.isVisible().catch(() => false);
  if (!isVisible && fieldType !== 'file' && fieldType !== 'radio' && fieldType !== 'checkbox') {
    return false;
  }

  const tagName = await el.evaluate((n: HTMLElement) => n.tagName.toLowerCase()).catch(() => '');
  const inputType = await el.evaluate((n: HTMLElement) => n.getAttribute('type')?.toLowerCase() || '').catch(() => '');
  const roleAttr = await el.evaluate((n: HTMLElement) => n.getAttribute('role')?.toLowerCase() || '').catch(() => '');
  const effectiveType =
    roleAttr === 'combobox' || fieldType === 'combobox'
      ? 'combobox'
      : tagName === 'select'
        ? 'select'
        : tagName === 'textarea'
          ? 'textarea'
          : inputType || fieldType || 'text';

  const lowerLabel = (label || '').toLowerCase();
  const answer = resolveCandidateValueForLabel(lowerLabel, candidateData, selector);

  // 0. Custom ARIA Combobox (Ashby / Workable / modern React dropdowns)
  if (effectiveType === 'combobox') {
    try {
      await el.click().catch(() => {});
      await page.waitForTimeout(350);

      const optionTexts: string[] = await page.evaluate(() => {
        const els = Array.from(
          document.querySelectorAll('[role="listbox"] [role="option"], [role="option"], .select__option, [class*="select__option"]')
        );
        return els.map((o) => (o.textContent || '').trim()).filter(Boolean);
      }).catch(() => []);

      let chosenText = answer ? matchOptionText(optionTexts, answer) : null;
      if (!chosenText && optionTexts.length > 0 && label) {
        const aiChoice = await answerFormFieldsWithAgy(
          [{ key: 'cb', label, type: 'select', required: isRequired, options: optionTexts }],
          candidateData,
          35_000
        );
        if (aiChoice.cb) chosenText = matchOptionText(optionTexts, aiChoice.cb);
      }

      if (chosenText) {
        const optEls = await page.$$('[role="listbox"] [role="option"], [role="option"], .select__option, [class*="select__option"]');
        for (const optEl of optEls) {
          const isOptVisible = await optEl.isVisible().catch(() => true);
          if (!isOptVisible) continue;
          const txt = ((await optEl.textContent().catch(() => '')) || '').trim();
          if (txt === chosenText) {
            await optEl.scrollIntoViewIfNeeded().catch(() => {});
            await optEl.click().catch(() => {});
            await page.waitForTimeout(250);
            return true;
          }
        }
      } else if (answer && tagName === 'input') {
        await el.fill(answer).catch(() => {});
        await page.waitForTimeout(500);
        await page.keyboard.press('Enter').catch(() => {});
        return true;
      }
      await page.keyboard.press('Escape').catch(() => {});
    } catch {}
    return false;
  }

  // 1. Select / Dropdown elements
  if (effectiveType === 'select') {
    const options: Array<{ value: string; text: string }> = await el.evaluate((sel: HTMLSelectElement) =>
      Array.from(sel.options).map(o => ({ value: o.value, text: o.text.trim() }))
    ).catch(() => []);

    if (options.length === 0) return false;

    let matchedVal = '';

    if (/yes|authorized|eligible/i.test(answer)) {
      const opt = options.find(o => /^(yes|authorized|eligible|i am authorized)/i.test(o.text) || /^(yes|1|true)$/i.test(o.value));
      if (opt) matchedVal = opt.value;
    } else if (/no|not require|do not/i.test(answer)) {
      const opt = options.find(o => /^(no|will not|do not require|not require|no sponsorship)/i.test(o.text) || /^(no|0|false)$/i.test(o.value));
      if (opt) matchedVal = opt.value;
    } else if (/decline|prefer not|not wish|not disclose/i.test(answer)) {
      const opt = options.find(o => /decline|prefer not|wish not|not disclose|choose not/i.test(o.text) || /decline/i.test(o.value));
      if (opt) matchedVal = opt.value;
    } else if (answer) {
      const matchedLabel = matchOptionText(options.map((o) => o.text), answer);
      const opt = matchedLabel
        ? options.find((o) => o.text === matchedLabel)
        : options.find(o => o.text.toLowerCase().includes(answer.toLowerCase()) || o.value.toLowerCase() === answer.toLowerCase());
      if (opt) matchedVal = opt.value;
    }

    // Required or demographic fallback
    if (!matchedVal && (isRequired || /gender|race|veteran|disability/i.test(lowerLabel))) {
      const declineOpt = options.find(o => /decline|prefer not|wish not|not disclose/i.test(o.text));
      if (declineOpt) {
        matchedVal = declineOpt.value;
      } else {
        const validOpt = options.find(o => o.value !== '' && !/select|choose|please/i.test(o.text));
        if (validOpt) matchedVal = validOpt.value;
      }
    }

    if (matchedVal) {
      await el.selectOption(matchedVal).catch(async () => {
        await el.evaluate((sel: HTMLSelectElement, val: string) => {
          sel.value = val;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }, matchedVal).catch(() => {});
      });
      return true;
    }
    return false;
  }

  // 2. Radio buttons
  if (effectiveType === 'radio') {
    const name = await el.getAttribute('name').catch(() => '');
    if (name) {
      const radios = await page.$$(`input[type="radio"][name="${name}"]`).catch(() => []);
      for (const radio of radios) {
        const val = (await radio.getAttribute('value') || '').toLowerCase();
        const id = await radio.getAttribute('id') || '';
        let rText = val;
        if (id) {
          rText += ' ' + (await page.$eval(`label[for="${id}"]`, (l: any) => l.textContent || '').catch(() => ''));
        }
        const wrappedLabel = await radio.evaluate((r: HTMLElement) => r.closest('label')?.textContent || '').catch(() => '');
        if (wrappedLabel) rText += ' ' + wrappedLabel;
        rText = rText.trim().toLowerCase();

        let shouldCheck = false;
        if (answer && (rText === answer.toLowerCase() || val === answer.toLowerCase() || rText.includes(answer.toLowerCase()))) {
          shouldCheck = true;
        } else if (/yes|authorized/i.test(answer) && (/yes|1|authorized|true/.test(val) || /yes|authorized/.test(rText))) {
          shouldCheck = true;
        } else if (/no|not require/i.test(answer) && (/no|0|false/.test(val) || /no|do not/.test(rText))) {
          shouldCheck = true;
        } else if (/decline|prefer not/i.test(answer) && (/decline|prefer not|not wish/.test(rText))) {
          shouldCheck = true;
        }

        if (shouldCheck) {
          await radio.check().catch(async () => await radio.click().catch(() => {}));
          return true;
        }
      }
    }
    return false;
  }

  // 3. Checkboxes
  if (effectiveType === 'checkbox') {
    const cbLabel = await el
      .evaluate((c: HTMLElement) => {
        const id = c.id;
        const forLbl = id ? document.querySelector(`label[for="${id}"]`)?.textContent : '';
        return (forLbl || c.closest('label')?.textContent || '').trim();
      })
      .catch(() => '');
    const effectiveLabel = `${lowerLabel} ${cbLabel.toLowerCase()}`;
    if (answer === 'true' || answer.toLowerCase() === 'yes' || isRequired || /agree|consent|certify|acknowledge|terms|privacy/i.test(effectiveLabel)) {
      await el.check().catch(async () => await el.click().catch(() => {}));
      return true;
    }
    return false;
  }

  // 4. Textarea
  if (effectiveType === 'textarea') {
    if (/cover.*letter/i.test(lowerLabel) && candidateData.coverLetterText) {
      await el.fill(candidateData.coverLetterText);
      return true;
    }
    if (answer) {
      await el.fill(answer);
      return true;
    }
    if (isRequired && candidateData.coverLetterText) {
      await el.fill(candidateData.coverLetterText.slice(0, 600));
      return true;
    }
    return false;
  }

  // 5. Text / Email / Phone / URL / Number inputs
  if (answer) {
    await el.fill(answer);
    return true;
  }
  if (isRequired) {
    if (/salary|compensation|pay/i.test(lowerLabel) && candidateData.salaryExpectation) {
      await el.fill(candidateData.salaryExpectation);
      return true;
    }
    if (/experience|years/i.test(lowerLabel) && candidateData.yearsOfExperience) {
      await el.fill(String(candidateData.yearsOfExperience));
      return true;
    }
    if (/city|location|state|country|address/i.test(lowerLabel) && (candidateData.city || candidateData.location || candidateData.country)) {
      await el.fill(candidateData.city || candidateData.location || candidateData.country || '');
      return true;
    }
  }

  return false;
}

// ==========================================
// GREENHOUSE
// ==========================================

export async function detectGreenhouseFields(page: Page): Promise<ATSDetectionResult> {
  const fields: ATSField[] = [];
  let hasCAPTCHA = false;
  let captchaType: string | undefined;

  const captchaResult = await detectCAPTCHA(page);
  if (captchaResult.detected) {
    hasCAPTCHA = true;
    captchaType = captchaResult.type;
  }

  const greenhouseSelectors: Array<{ name: string; type: string; selector: string; label: string; required: boolean }> = [
    { name: 'first_name', type: 'text', selector: '#first_name', label: 'First Name', required: true },
    { name: 'last_name', type: 'text', selector: '#last_name', label: 'Last Name', required: true },
    { name: 'email', type: 'email', selector: '#email', label: 'Email', required: true },
    { name: 'phone', type: 'tel', selector: '#phone', label: 'Phone', required: false },
    { name: 'resume', type: 'file', selector: 'input[data-qa="resume"], input[name*="resume"], input[type="file"][accept*="pdf"]', label: 'Resume/CV', required: true },
    { name: 'cover_letter', type: 'file', selector: 'input[data-qa="cover_letter"], input[name*="cover"]', label: 'Cover Letter', required: false },
    { name: 'linkedin', type: 'url', selector: 'input[data-qa="linkedin"], input[id*="linkedin"]', label: 'LinkedIn', required: false },
    { name: 'portfolio', type: 'url', selector: 'input[data-qa="portfolio"], input[id*="website"]', label: 'Portfolio', required: false },
  ];

  for (const fieldDef of greenhouseSelectors) {
    try {
      const el = await page.$(fieldDef.selector);
      if (el) {
        fields.push({
          name: fieldDef.name,
          type: fieldDef.type,
          required: fieldDef.required,
          selector: fieldDef.selector,
          label: fieldDef.label,
        });
      }
    } catch {
      // Continue
    }
  }

  // Detect custom questions and compliance fields (supports both legacy .field/.field-wrapper and new React .text-input-wrapper/.select/.checkbox)
  try {
    const detectedCustom = await page.evaluate(() => {
      const items: Array<{ id: string; name: string; label: string; type: string; required: boolean; selector: string }> = [];
      const fieldContainers = document.querySelectorAll(
        '.field-wrapper, .field, [id^="job_application_answers_attributes"], .application-question, .text-input-wrapper, .select, .checkbox'
      );

      fieldContainers.forEach((container) => {
        const labelEl = container.querySelector('label');
        const labelText = (labelEl?.textContent || '').trim().replace(/\s*\*\s*$/, '').trim();
        const inputEl = container.querySelector(
          'input:not([type="hidden"]):not(.iti__search-input):not([class*="requiredInput"]), select, textarea, [role="combobox"]'
        );
        if (!inputEl) return;

        const id = inputEl.getAttribute('id') || '';
        const name = inputEl.getAttribute('name') || '';
        const tagName = inputEl.tagName.toLowerCase();
        const inputType = inputEl.getAttribute('type')?.toLowerCase() || '';
        const role = inputEl.getAttribute('role')?.toLowerCase() || '';
        const type = role === 'combobox'
          ? 'combobox'
          : tagName === 'select'
            ? 'select'
            : (tagName === 'textarea' ? 'textarea' : (inputType || 'text'));
        const required = inputEl.hasAttribute('required') ||
                         inputEl.getAttribute('aria-required') === 'true' ||
                         (labelEl?.textContent || '').includes('*');

        const selector = id ? `#${id}` : (name ? `[name="${name}"]` : '');
        if (selector && labelText) {
          items.push({ id, name, label: labelText, type, required, selector });
        }
      });
      return items;
    });

    for (const cf of detectedCustom) {
      if (!fields.find(f => f.selector === cf.selector)) {
        fields.push({
          name: cf.name || cf.label.toLowerCase().replace(/[^a-z0-9]/g, '_'),
          type: cf.type,
          required: cf.required,
          selector: cf.selector,
          label: cf.label,
        });
      }
    }
  } catch {
    // Custom field detection failed
  }

  return {
    atsType: 'greenhouse',
    formDetected: fields.length > 0,
    fields,
    hasCAPTCHA,
    captchaType,
  };
}

export async function fillGreenhouseFields(
  page: Page,
  fields: ATSField[],
  candidateData: CandidateData
): Promise<ATSFillResult> {
  const result: ATSFillResult = {
    fieldsFilled: 0,
    fieldsSkipped: 0,
    skippedFields: [],
    errors: [],
  };

  // Batch-resolve custom/unknown form questions via VPS agy_bridge before filling
  candidateData = await prefetchAiFieldAnswersForPage(page, fields, candidateData);

  const standardSelectors: Record<string, string> = {
    '#first_name': candidateData.firstName || '',
    '#last_name': candidateData.lastName || '',
    '#email': candidateData.email || '',
    '#phone': candidateData.phone || '',
    'input[data-qa="linkedin"]': candidateData.linkedin || '',
    'input[data-qa="portfolio"]': candidateData.portfolio || '',
  };

  // 1. Standard text fields (handle intl-tel-input country selector if present before #phone)
  if (candidateData.country) {
    try {
      const itiFlagBtn = await page.$('.iti__selected-country, button.iti__selected-dial-code');
      if (itiFlagBtn) {
        await itiFlagBtn.click().catch(() => {});
        await page.waitForTimeout(250);
        const searchInp = await page.$('#iti-0__search-input, input.iti__search-input');
        if (searchInp) {
          await searchInp.fill(candidateData.country).catch(() => {});
          await page.waitForTimeout(250);
          const firstCountry = await page.$('.iti__country-list .iti__country:not([aria-hidden="true"]), .iti__country-list li.iti__country');
          if (firstCountry) {
            await firstCountry.click().catch(() => {});
            await page.waitForTimeout(200);
          }
        }
      }
    } catch {}
  }

  for (const [sel, val] of Object.entries(standardSelectors)) {
    if (!val) continue;
    try {
      const el = await page.$(sel);
      if (el) {
        await el.fill(val);
        result.fieldsFilled++;
      }
    } catch {}
  }

  // 2. Candidate Location (City) React-Select if present
  try {
    const loc = await page.$('#candidate-location');
    if (loc && candidateData.city) {
      await loc.click();
      await page.waitForTimeout(300);
      await page.keyboard.type(candidateData.city, { delay: 100 });
      await page.waitForTimeout(1500);
      const locOpt = await page.$('.select__menu .select__option, [class*="select__menu"] [class*="select__option"]');
      if (locOpt) {
        await locOpt.click();
        await page.waitForTimeout(300);
        result.fieldsFilled++;
      }
    }
  } catch {}

  // 2.5. Resume File Upload (Locator-based so detached React nodes re-query automatically)
  const resumeUpload = await uploadFileToInput(
    page,
    [
      'input#resume',
      'input[data-qa="resume"]',
      'input[name*="resume"]',
      'input[id*="resume"]',
      'input[type="file"][accept*="pdf"]',
      'input[type="file"]',
    ],
    candidateData.resumePdf,
    candidateData.resumeFileName || 'Resume.pdf'
  );
  if (resumeUpload.uploaded) {
    result.fieldsFilled++;
  } else if (resumeUpload.found && resumeUpload.error) {
    result.errors.push(`Failed to upload resume: ${resumeUpload.error}`);
  }

  // 3. Education Fields (School and Degree)
  try {
    const schoolInput = await page.$('#school--0, input[id*="school"]');
    if (schoolInput) {
      const isFilled = await page.evaluate(() => {
        const s = document.getElementById('school--0') || document.querySelector('input[id*="school"]');
        return !!s?.closest('.select')?.querySelector('.select__single-value');
      }).catch(() => false);

      if (!isFilled) {
        await schoolInput.click();
        await page.waitForTimeout(300);

        let schoolFound = false;
        if (candidateData.school && candidateData.school.length < 30) {
          await page.keyboard.type(candidateData.school, { delay: 60 });
          await page.waitForTimeout(1000);
          const opt = await page.$('.select__menu .select__option');
          if (opt) schoolFound = true;
        }

        if (!schoolFound) {
          await page.evaluate(() => {
            const el = document.getElementById('school--0') as HTMLInputElement;
            if (el) { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }
          });
          await page.keyboard.press('ControlOrMeta+A');
          await page.keyboard.press('Backspace');
          await page.keyboard.type('University', { delay: 60 });
          await page.waitForTimeout(1200);
        }

        const schoolOpt = await page.$('.select__menu .select__option');
        if (schoolOpt) {
          await schoolOpt.click();
          await page.waitForTimeout(400);
          result.fieldsFilled++;
        }
      }
    }

    const degreeInput = await page.$('#degree--0, input[id*="degree"]');
    if (degreeInput) {
      const isFilled = await page.evaluate(() => {
        const d = document.getElementById('degree--0') || document.querySelector('input[id*="degree"]');
        return !!d?.closest('.select')?.querySelector('.select__single-value');
      }).catch(() => false);

      if (!isFilled) {
        await degreeInput.click();
        await page.waitForTimeout(300);
        const degType = /master|m\.sc|ms|mba|mtech/i.test(candidateData.degree || '') ? 'Master' : 'Bachelor';
        await page.keyboard.type(degType, { delay: 60 });
        await page.waitForTimeout(800);
        const opt = await page.$('.select__menu .select__option');
        if (opt) {
          await opt.click();
          await page.waitForTimeout(300);
          result.fieldsFilled++;
        }
      }
    }
  } catch (err: any) {
    // Non-fatal education autofill error
  }

  // 4. Scan all field wrappers (both legacy .field/.field-wrapper and new React .text-input-wrapper/.select/.checkbox)
  try {
    const wrappers = await page.$$(
      '.field-wrapper, .field, [id^="job_application_answers_attributes"], .application-question, .text-input-wrapper, .select, .checkbox'
    );
    const handledInputKeys = new Set<string>([
      'first_name',
      'last_name',
      'email',
      'phone',
      'candidate-location',
      'school--0',
      'degree--0',
    ]);

    for (const wrapper of wrappers) {
      const info = await wrapper.evaluate((el: HTMLElement) => {
        const lbl = el.querySelector('label');
        const textInput = el.querySelector(
          'input:not([type="hidden"]):not([type="file"]):not([class*="select__input"]):not([type="checkbox"]):not([type="radio"]):not(.iti__search-input):not([class*="requiredInput"])'
        );
        const fileInput = el.querySelector('input[type="file"]');
        const reactSelect = el.querySelector('.select__input, [role="combobox"]:not(.iti__search-input)');
        const select = el.querySelector('select');
        const checkboxes = Array.from(el.querySelectorAll('input[type="checkbox"]')).map(c => ({
          id: c.id,
          label: el.querySelector(`label[for="${c.id}"]`)?.textContent?.trim() || c.parentElement?.textContent?.trim() || ''
        }));
        const textarea = el.querySelector('textarea');
        const isRequired = el.textContent?.includes('*') || !!el.querySelector('[required], [aria-required="true"]');

        return {
          label: lbl ? (lbl.textContent || '').trim().replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '') : '',
          hasTextInput: !!textInput,
          textInputId: textInput?.id || '',
          hasFileInput: !!fileInput,
          hasReactSelect: !!reactSelect,
          reactSelectId: reactSelect?.id || '',
          hasSelect: !!select,
          selectId: select?.id || '',
          hasCheckboxes: checkboxes.length > 0,
          checkboxes,
          hasTextarea: !!textarea,
          textareaId: textarea?.id || '',
          isRequired
        };
      }).catch(() => null);

      if (!info) continue;
      const labelLower = info.label.toLowerCase();

      // Skip file input and standard/already-handled fields
      if (info.hasFileInput) continue;
      if (info.textInputId?.startsWith('school--') || info.textInputId?.startsWith('degree--')) continue;
      const dedupeKey = info.reactSelectId || info.textInputId || info.selectId || info.textareaId || '';
      if (dedupeKey && handledInputKeys.has(dedupeKey)) continue;
      if (dedupeKey) handledInputKeys.add(dedupeKey);

      // 3A. React-Select Dropdowns
      if (info.hasReactSelect && info.reactSelectId) {
        try {
          const control = await wrapper.$('.select__control, [role="combobox"]');
          if (control) {
            await control.click();
            await page.waitForTimeout(400);

            const options: string[] = await page.evaluate(() => {
              const menu = document.querySelector('.select__menu, [class*="select__menu"]');
              if (!menu) return [];
              return Array.from(menu.querySelectorAll('.select__option, [class*="select__option"]')).map(o => (o.textContent || '').trim());
            }).catch(() => []);

            let chosenIdx = -1;
            const resolvedHint = resolveCandidateValueForLabel(info.label, candidateData, info.reactSelectId ? `#${info.reactSelectId}` : undefined);
            if (resolvedHint && options.length > 0) {
              const matched = matchOptionText(options, resolvedHint);
              if (matched) chosenIdx = options.indexOf(matched);
            }
            if (chosenIdx === -1) {
              if (/authorized|eligible/i.test(labelLower)) {
                chosenIdx = options.findIndex(o => /^yes/i.test(o));
              } else if (/sponsor/i.test(labelLower) || /employed by/i.test(labelLower) || /relative/i.test(labelLower) || /government/i.test(labelLower)) {
                chosenIdx = options.findIndex(o => /^no/i.test(o));
              } else if (/^country$|country.*reside|residence/i.test(labelLower)) {
                if (candidateData.country) {
                  chosenIdx = options.findIndex(o => new RegExp(`^${candidateData.country!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(o) || new RegExp(candidateData.country!, 'i').test(o));
                }
              } else if (/degree/i.test(labelLower)) {
                chosenIdx = options.findIndex(o => /master|bachelor/i.test(o));
              } else if (/whatsapp/i.test(labelLower)) {
                chosenIdx = options.findIndex(o => /^yes/i.test(o));
              }
            }

            // Last-resort: ask agy_bridge with the live dropdown options if still unresolved
            if (chosenIdx === -1 && options.length > 0 && info.label) {
              const aiChoice = await answerFormFieldsWithAgy(
                [{ key: 'sel', label: info.label, type: 'select', required: info.isRequired, options }],
                candidateData,
                35_000
              );
              if (aiChoice.sel) {
                const matched = matchOptionText(options, aiChoice.sel);
                if (matched) chosenIdx = options.indexOf(matched);
              }
            }

            if (chosenIdx === -1 && options.length > 0 && info.isRequired) {
              const nonPlaceholder = options.findIndex(o => !/select|choose|please/i.test(o));
              chosenIdx = nonPlaceholder !== -1 ? nonPlaceholder : 0;
            }

            if (chosenIdx !== -1) {
              const optEls = await page.$$('.select__menu .select__option, [class*="select__menu"] [class*="select__option"]');
              if (optEls[chosenIdx]) {
                await optEls[chosenIdx].click();
                await page.waitForTimeout(300);
                result.fieldsFilled++;
              }
            }
          }
        } catch (e: any) {
          result.errors.push(`ReactSelect "${info.label}": ${e.message}`);
        }
      }

      // 3B. Multi-checkboxes (using label[for="..."] to reliably trigger React state updates)
      else if (info.hasCheckboxes) {
        try {
          const targetLocation = `${candidateData.country || ''}|${candidateData.city || ''}|remote`;
          const locRegex = new RegExp(targetLocation, 'i');
          let anyChecked = false;
          for (const cb of info.checkboxes) {
            if (
              locRegex.test(cb.label) ||
              /agree|consent|certify|acknowledge/i.test(cb.label) ||
              (candidateData.isCurrentRole && /current\s*role/i.test(cb.label))
            ) {
              const lbl = await wrapper.$(`label[for="${cb.id}"]`);
              if (lbl) {
                await lbl.click().catch(() => {});
                result.fieldsFilled++;
                anyChecked = true;
              } else {
                const el = await page.$(`[id="${cb.id}"]`);
                if (el) {
                  await el.check({ force: true }).catch(async () => await el.click({ force: true }));
                  result.fieldsFilled++;
                  anyChecked = true;
                }
              }
            }
          }
          if (info.isRequired && !anyChecked && info.checkboxes.length > 0) {
            const first = info.checkboxes[0];
            const lbl = await wrapper.$(`label[for="${first.id}"]`);
            if (lbl) await lbl.click().catch(() => {});
            result.fieldsFilled++;
          }
        } catch {}
      }

      // 3C. Regular text inputs
      else if (info.hasTextInput && info.textInputId) {
        try {
          const inp = await wrapper.$(`[id="${info.textInputId}"]`);
          if (inp) {
            const currentVal = await inp.inputValue().catch(() => '');
            if (!currentVal) {
              let val = resolveCandidateValueForLabel(info.label, candidateData, `#${info.textInputId}`);
              if (!val) {
                if (/linkedin/i.test(labelLower)) val = candidateData.linkedin || '';
                else if (/employer|company/i.test(labelLower)) val = candidateData.currentCompany || '';
                else if (/title|role|position/i.test(labelLower)) val = candidateData.jobTitle || '';
                else if (/school|university/i.test(labelLower)) val = candidateData.school || '';
                else if (/city|location/i.test(labelLower)) val = candidateData.city || candidateData.location || '';
              }
              if (val) {
                await inp.fill(val);
                result.fieldsFilled++;
              }
            }
          }
        } catch {}
      }

      // 3D. Standard <select>
      else if (info.hasSelect && info.selectId) {
        try {
          const sel = await wrapper.$(`[id="${info.selectId}"]`);
          if (sel) {
            const filled = await fillFieldIntelligently(page, `[id="${info.selectId}"]`, info.label, info.isRequired, 'select', candidateData);
            if (filled) result.fieldsFilled++;
          }
        } catch {}
      }

      // 3E. Textarea
      else if (info.hasTextarea && info.textareaId) {
        try {
          const txt = await wrapper.$(`[id="${info.textareaId}"]`);
          if (txt) {
            const currentVal = await txt.inputValue().catch(() => '');
            if (!currentVal) {
              const resolved = resolveCandidateValueForLabel(info.label, candidateData, `#${info.textareaId}`);
              const val = resolved || candidateData.coverLetterText || '';
              if (val) {
                await txt.fill(val);
                result.fieldsFilled++;
              }
            }
          }
        } catch {}
      }
    }
  } catch (err: any) {
    // Non-fatal wrapper scan failure
  }


  // 5. Handle cover letter file upload
  if (candidateData.coverLetterPdf) {
    const clUpload = await uploadFileToInput(
      page,
      ['input#cover_letter', 'input[data-qa="cover_letter"]', 'input[name*="cover"]', 'input[id*="cover"]'],
      candidateData.coverLetterPdf,
      candidateData.coverLetterFileName || 'Cover-Letter.pdf'
    );
    if (clUpload.uploaded) result.fieldsFilled++;
  }

  return result;
}

export async function verifyGreenhouseSubmission(page: Page): Promise<ATSSubmissionResult['evidence']> {
  const evidence: ATSSubmissionResult['evidence'] = {
    submitButtonClicked: false,
    navigationOccurred: false,
    successTextFound: false,
    confirmationUrlMatched: false,
  };

  try {
    const text = (await page.textContent('body')) || '';
    const url = page.url();
    const lowerText = text.toLowerCase();

    const successPhrases = [
      'thank you for applying',
      'application submitted',
      'we have received your application',
      'your application has been submitted',
      'application received',
      'thank you for your interest',
      'thanks for applying',
      'we’ve received your application',
      'we\'ve received your application',
    ];
    evidence.successTextFound = successPhrases.some((phrase) => lowerText.includes(phrase));
    evidence.confirmationUrlMatched = url.includes('/confirmation') || url.includes('/thank_you') || url.includes('/success');
    return evidence;
  } catch {
    return evidence;
  }
}

export async function submitGreenhouseForm(page: Page): Promise<ATSSubmissionResult> {
  const evidence: ATSSubmissionResult['evidence'] = {
    submitButtonClicked: false,
    navigationOccurred: false,
    successTextFound: false,
    confirmationUrlMatched: false,
  };

  const captchaCheck = await detectCAPTCHA(page);
  if (captchaCheck.detected) {
    return {
      success: false,
      confirmed: false,
      hasCAPTCHA: true,
      error: `CAPTCHA detected (${captchaCheck.type}) — manual intervention required`,
      evidence,
    };
  }

  try {
    const submitSelectors = [
      'button[type="submit"]:has-text("Submit application")',
      'button[type="submit"].btn--rounded',
      'button[type="submit"]',
      '#submit_app',
      'input[type="submit"]',
      'input[data-qa="submit-button"]',
      'button[data-qa="submit-button"]',
      '.submit-btn',
    ];

    let submitButton: any = null;
    for (const selector of submitSelectors) {
      submitButton = await page.$(selector);
      if (submitButton) break;
    }

    if (!submitButton) {
      return {
        success: false,
        confirmed: false,
        hasCAPTCHA: false,
        error: 'Submit button not found',
        evidence,
      };
    }

    let greenhouseSecurityCheck: any = null;
    const responseHandler = async (res: any) => {
      try {
        if (res.request().method() === 'POST' && res.status() === 428) {
          const body = await res.json().catch(() => null);
          if (body?.code === 'captcha-failed' || body?.security_code_recipient) {
            greenhouseSecurityCheck = body;
          }
        }
      } catch {}
    };
    page.on('response', responseHandler);

    const preSubmitErrors = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('.error, [class*="error"], [aria-invalid="true"]')).map(e => (e.textContent || '').trim()).filter(Boolean);
    }).catch(() => []);
    if (preSubmitErrors.length > 0) {
      console.warn('[submitGreenhouseForm] Pre-submit validation errors:', preSubmitErrors);
    }

    await submitButton.click();
    evidence.submitButtonClicked = true;

    try {
      await page.waitForNavigation({ timeout: 10000 });
      evidence.navigationOccurred = true;
    } catch {
      // AJAX or in-place confirmation
    }

    // Wait up to 10s for submission/AJAX to complete or redirect
    for (let i = 0; i < 10; i++) {
      if (greenhouseSecurityCheck) break;
      await page.waitForTimeout(1000);
      const currentUrl = page.url();
      if (currentUrl.includes('/confirmation') || currentUrl.includes('/thank_you') || currentUrl.includes('/success')) {
        break;
      }
      const body = (await page.textContent('body')) || '';
      if (/thank you for applying|application submitted|we have received your application|your application has been submitted|application received/i.test(body)) {
        break;
      }
    }

    page.off('response', responseHandler);

    if (greenhouseSecurityCheck) {
      const recipient = greenhouseSecurityCheck.security_code_recipient || 'your email';
      return {
        success: false,
        confirmed: false,
        hasCAPTCHA: true,
        error: `Greenhouse security verification required. A security verification code was sent to ${recipient}.`,
        evidence,
      };
    }

    const verificationEvidence = await verifyGreenhouseSubmission(page);
    Object.assign(evidence, verificationEvidence);

    const confirmed = evidence.successTextFound || evidence.confirmationUrlMatched;

    let confirmationId: string | undefined;
    try {
      const text = (await page.textContent('body')) || '';
      const idMatch = text.match(
        /(?:(?:application|confirmation|submission)\s+)?(?:reference|id|number|code|#)\s*(?:is|:|#|-)?\s*([a-zA-Z0-9_-]{4,30})/i
      );
      if (idMatch) confirmationId = idMatch[1];
    } catch {}

    if (confirmed) {
      return {
        success: true,
        confirmed: true,
        confirmationId,
        confirmationUrl: page.url(),
        hasCAPTCHA: false,
        evidence,
      };
    }

    const pageBody = ((await page.textContent('body')) || '').toLowerCase();
    if (pageBody.includes('unable to verify your captcha') || pageBody.includes('security code')) {
      return {
        success: false,
        confirmed: false,
        hasCAPTCHA: true,
        error: `Greenhouse security verification required. Please check your email for the verification code.`,
        evidence,
      };
    }

    // Only if not confirmed, check if a blocking challenge appeared
    const postSubmitCaptcha = await detectCAPTCHA(page);
    if (postSubmitCaptcha.detected) {
      return {
        success: false,
        confirmed: false,
        hasCAPTCHA: true,
        error: `CAPTCHA appeared after submission attempt (${postSubmitCaptcha.type})`,
        evidence,
      };
    }

    const postSubmitErrors = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('.error, [class*="error"], [aria-invalid="true"]')).map(e => (e.textContent || '').trim()).filter(Boolean);
    }).catch(() => []);
    const errorDetails = postSubmitErrors.length > 0 ? ` Validation errors: ${postSubmitErrors.slice(0, 3).join(', ')}` : '';

    return {
      success: false,
      confirmed: false,
      confirmationId,
      confirmationUrl: page.url(),
      hasCAPTCHA: false,
      error: `Form submitted but confirmation could not be verified.${errorDetails}`,
      evidence,
    };
  } catch (error: any) {
    return {
      success: false,
      confirmed: false,
      hasCAPTCHA: false,
      error: error.message,
      evidence,
    };
  }
}

// ==========================================
// LEVER
// ==========================================

export async function detectLeverFields(page: Page): Promise<ATSDetectionResult> {
  const fields: ATSField[] = [];
  let hasCAPTCHA = false;
  let captchaType: string | undefined;

  const captchaResult = await detectCAPTCHA(page);
  if (captchaResult.detected) {
    hasCAPTCHA = true;
    captchaType = captchaResult.type;
  }

  const leverSelectors: Array<{ name: string; type: string; selector: string; label: string; required: boolean }> = [
    { name: 'name', type: 'text', selector: 'input[name="name"]', label: 'Full Name', required: true },
    { name: 'email', type: 'email', selector: 'input[name="email"]', label: 'Email', required: true },
    { name: 'phone', type: 'tel', selector: 'input[name="phone"]', label: 'Phone', required: false },
    { name: 'org', type: 'text', selector: 'input[name="org"]', label: 'Current Company', required: false },
    { name: 'resume', type: 'file', selector: 'input[name="resume"]', label: 'Resume/CV', required: true },
    { name: 'cover_letter', type: 'file', selector: 'input[name="cover_letter"], textarea[name="comments"]', label: 'Cover Letter', required: false },
    { name: 'linkedin', type: 'url', selector: 'input[name="urls[LinkedIn]"]', label: 'LinkedIn', required: false },
    { name: 'portfolio', type: 'url', selector: 'input[name="urls[Portfolio]"], input[name="urls[Website]"]', label: 'Portfolio', required: false },
  ];

  for (const fieldDef of leverSelectors) {
    try {
      const el = await page.$(fieldDef.selector);
      if (el) {
        fields.push({
          name: fieldDef.name,
          type: fieldDef.type,
          required: fieldDef.required,
          selector: fieldDef.selector,
          label: fieldDef.label,
        });
      }
    } catch {}
  }

  // Detect custom questions (Lever wraps questions in li.application-question or .custom-question)
  try {
    const customFields = await page.$$eval('li.application-question, div.field, div.custom-question, .application-question', (divs: any[]) => {
      return divs.map((div: any) => {
        const label = div.querySelector('label, .application-label, .label');
        const input = div.querySelector('input:not([type="hidden"]):not([type="file"]), textarea, select');
        if (!label || !input) return null;
        const name = input.getAttribute('name') || '';
        const id = input.getAttribute('id') || '';
        if (!name && !id) return null;
        const tagName = input.tagName.toLowerCase();
        const inputType = input.getAttribute('type')?.toLowerCase() || '';
        return {
          name,
          selector: inputType === 'radio' && name ? `input[type="radio"][name="${name}"]` : (name ? `[name="${name}"]` : `#${id}`),
          label: (label.textContent || '').replace(/\s+/g, ' ').replace(/\s*[\*✱]\s*$/, '').trim(),
          type: tagName === 'select' ? 'select' : (tagName === 'textarea' ? 'textarea' : inputType || 'text'),
          required: input.hasAttribute('required') || (label.textContent || '').includes('*') || (div.textContent || '').includes('✱'),
        };
      }).filter(Boolean);
    });

    for (const cf of customFields) {
      if (cf && !fields.find((f) => f.selector === cf.selector || (cf.name && f.selector.includes(cf.name)))) {
        fields.push({
          name: cf.name || cf.label.toLowerCase().replace(/[^a-z0-9]/g, '_'),
          type: cf.type,
          required: cf.required,
          selector: cf.selector,
          label: cf.label,
        });
      }
    }
  } catch {}

  return {
    atsType: 'lever',
    formDetected: fields.length > 0,
    fields,
    hasCAPTCHA,
    captchaType,
  };
}

export async function fillLeverFields(
  page: Page,
  fields: ATSField[],
  candidateData: CandidateData
): Promise<ATSFillResult> {
  const result: ATSFillResult = {
    fieldsFilled: 0,
    fieldsSkipped: 0,
    skippedFields: [],
    errors: [],
  };

  candidateData = await prefetchAiFieldAnswersForPage(page, fields, candidateData);

  const fieldMap: Record<string, string | undefined> = {
    'input[name="name"]': candidateData.fullName || `${candidateData.firstName || ''} ${candidateData.lastName || ''}`.trim(),
    'input[name="email"]': candidateData.email,
    'input[name="phone"]': candidateData.phone,
    'input[name="org"]': candidateData.currentCompany,
    'input[name="urls[LinkedIn]"]': candidateData.linkedin,
    'input[name="urls[Portfolio]"]': candidateData.portfolio,
    'input[name="urls[Website]"]': candidateData.portfolio,
  };

  for (const [sel, val] of Object.entries(fieldMap)) {
    if (!val) continue;
    try {
      const el = await page.$(sel);
      if (el) {
        await el.fill(val);
        result.fieldsFilled++;
      }
    } catch {}
  }

  for (const field of fields) {
    if (field.type === 'file') {
      result.skippedFields.push({ name: field.name, reason: 'File upload handled separately' });
      result.fieldsSkipped++;
      continue;
    }
    if (field.selector in fieldMap && fieldMap[field.selector]) {
      continue;
    }
    try {
      const filled = await fillFieldIntelligently(
        page,
        field.selector,
        field.label || field.name,
        field.required,
        field.type,
        candidateData
      );
      if (filled) {
        result.fieldsFilled++;
      } else if (field.required) {
        result.errors.push(`Required field "${field.label}" could not be auto-filled`);
      } else {
        result.fieldsSkipped++;
      }
    } catch (err: any) {
      if (field.required) {
        result.errors.push(`Failed to fill "${field.label}": ${err.message}`);
      }
    }
  }

  // File uploads (Locator-based)
  const leverResume = await uploadFileToInput(
    page,
    ['input[name="resume"]', 'input#resume-upload-input', 'input[type="file"][accept*="pdf"]'],
    candidateData.resumePdf,
    candidateData.resumeFileName || 'Resume.pdf'
  );
  if (leverResume.uploaded) {
    result.fieldsFilled++;
  } else if (leverResume.found && leverResume.error) {
    result.errors.push(`Failed to upload resume: ${leverResume.error}`);
  }

  if (candidateData.coverLetterPdf) {
    const leverCl = await uploadFileToInput(
      page,
      ['input[name="cover_letter"]'],
      candidateData.coverLetterPdf,
      candidateData.coverLetterFileName || 'Cover-Letter.pdf'
    );
    if (leverCl.uploaded) result.fieldsFilled++;
  }

  return result;
}

export async function submitLeverForm(page: Page): Promise<ATSSubmissionResult> {
  const evidence: ATSSubmissionResult['evidence'] = {
    submitButtonClicked: false,
    navigationOccurred: false,
    successTextFound: false,
    confirmationUrlMatched: false,
  };

  const captchaCheck = await detectCAPTCHA(page);
  if (captchaCheck.detected) {
    return {
      success: false,
      confirmed: false,
      hasCAPTCHA: true,
      error: `CAPTCHA detected (${captchaCheck.type}) — manual intervention required`,
      evidence,
    };
  }

  try {
    const submitSelectors = [
      'button[data-qa="btn-submit"]',
      'button[type="submit"]',
      'input[type="submit"]',
      '.btn-submit',
      '#btn-submit',
    ];

    let submitButton: any = null;
    for (const selector of submitSelectors) {
      submitButton = await page.$(selector);
      if (submitButton) break;
    }

    if (!submitButton) {
      return {
        success: false,
        confirmed: false,
        hasCAPTCHA: false,
        error: 'Submit button not found',
        evidence,
      };
    }

    await submitButton.click();
    evidence.submitButtonClicked = true;

    try {
      await page.waitForNavigation({ timeout: 10000 });
      evidence.navigationOccurred = true;
    } catch {}

    await page.waitForTimeout(2500);

    try {
      const text = (await page.textContent('body')) || '';
      const url = page.url();
      const lowerText = text.toLowerCase();

      const successPhrases = [
        'thank you for applying',
        'application submitted',
        'we have received your application',
        'your application has been submitted',
      ];
      evidence.successTextFound = successPhrases.some((phrase) => lowerText.includes(phrase));
      evidence.confirmationUrlMatched = url.includes('/thank') || url.includes('/success') || url.includes('/applied');
    } catch {}

    const confirmed = evidence.successTextFound || evidence.confirmationUrlMatched;

    let confirmationId: string | undefined;
    try {
      const text = (await page.textContent('body')) || '';
      const idMatch = text.match(/(?:application|confirmation|reference)\s*(?:id|number|#)?\s*[:=]?\s*([a-zA-Z0-9_-]{4,30})/i);
      if (idMatch) confirmationId = idMatch[1];
    } catch {}

    if (confirmed) {
      return {
        success: true,
        confirmed: true,
        confirmationId,
        confirmationUrl: page.url(),
        hasCAPTCHA: false,
        evidence,
      };
    }

    const postSubmitCaptcha = await detectCAPTCHA(page);
    if (postSubmitCaptcha.detected) {
      return {
        success: false,
        confirmed: false,
        hasCAPTCHA: true,
        error: `CAPTCHA appeared after submission attempt (${postSubmitCaptcha.type})`,
        evidence,
      };
    }

    return {
      success: false,
      confirmed: false,
      confirmationId,
      confirmationUrl: page.url(),
      hasCAPTCHA: false,
      evidence,
    };
  } catch (error: any) {
    return {
      success: false,
      confirmed: false,
      hasCAPTCHA: false,
      error: error.message,
      evidence,
    };
  }
}

// ==========================================
// ASHBY
// ==========================================

export async function detectAshbyFields(page: Page): Promise<ATSDetectionResult> {
  const fields: ATSField[] = [];
  let hasCAPTCHA = false;
  let captchaType: string | undefined;

  const captchaResult = await detectCAPTCHA(page);
  if (captchaResult.detected) {
    hasCAPTCHA = true;
    captchaType = captchaResult.type;
  }

  const ashbySelectors: Array<{ name: string; type: string; selector: string; label: string; required: boolean }> = [
    { name: 'name', type: 'text', selector: 'input[name="_systemfield_name"], input[name="name"]', label: 'Full Name', required: true },
    { name: 'email', type: 'email', selector: 'input[name="_systemfield_email"], input[name="email"]', label: 'Email', required: true },
    { name: 'phone', type: 'tel', selector: 'input[name="_systemfield_phone"], input[name="phone"]', label: 'Phone', required: false },
    { name: 'resume', type: 'file', selector: 'input[name="_systemfield_resume"], input[name="resume"], input[type="file"][accept*="pdf"]', label: 'Resume/CV', required: true },
    { name: 'cover_letter', type: 'file', selector: 'input[name="cover_letter"], textarea[name="coverLetter"]', label: 'Cover Letter', required: false },
    { name: 'linkedin', type: 'url', selector: 'input[name="linkedInUrl"]', label: 'LinkedIn', required: false },
    { name: 'portfolio', type: 'url', selector: 'input[name="website"]', label: 'Website', required: false },
  ];

  for (const fieldDef of ashbySelectors) {
    try {
      const el = await page.$(fieldDef.selector);
      if (el) {
        fields.push({
          name: fieldDef.name,
          type: fieldDef.type,
          required: fieldDef.required,
          selector: fieldDef.selector,
          label: fieldDef.label,
        });
      }
    } catch {}
  }

  // Detect custom questions (including unlabeled/nested Ashby field entries and radio groups)
  try {
    const customFields = await page.$$eval(
      'div[class*="ashby-application-form-field-entry"], div[class*="fieldEntry"], div[class*="field"], div[class*="form-group"], div[class*="question"]',
      (divs: any[]) => {
        const seenSelectors = new Set<string>();
        const out: any[] = [];
        for (const div of divs) {
          const label = div.querySelector('label, span[class*="label"], legend');
          const input = div.querySelector('input:not([type="hidden"]):not([type="file"]), textarea, select, [role="combobox"]');
          if (!label || !input) continue;
          const name = input.getAttribute('name') || '';
          const id = input.getAttribute('id') || '';
          if (!name && !id) continue;
          const selector = name && input.getAttribute('type') === 'radio'
            ? `input[type="radio"][name="${name}"]`
            : id
              ? `#${id}`
              : `[name="${name}"]`;
          if (seenSelectors.has(selector)) continue;
          seenSelectors.add(selector);
          const tagName = input.tagName.toLowerCase();
          out.push({
            name,
            selector,
            label: (label.textContent || '').replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim(),
            type: input.getAttribute('role') === 'combobox'
              ? 'combobox'
              : tagName === 'select'
                ? 'select'
                : (tagName === 'textarea' ? 'textarea' : input.getAttribute('type') || 'text'),
            required: input.hasAttribute('required') || input.getAttribute('aria-required') === 'true' || (label.textContent || '').includes('*'),
          });
        }
        return out;
      }
    );

    for (const cf of customFields) {
      if (cf && !fields.find((f) => f.selector === cf.selector || (cf.name && f.selector.includes(cf.name)))) {
        fields.push({
          name: cf.name || cf.label.toLowerCase().replace(/[^a-z0-9]/g, '_'),
          type: cf.type,
          required: cf.required,
          selector: cf.selector,
          label: cf.label,
        });
      }
    }
  } catch {}

  return {
    atsType: 'ashby',
    formDetected: fields.length > 0,
    fields,
    hasCAPTCHA,
    captchaType,
  };
}

export async function fillAshbyFields(
  page: Page,
  fields: ATSField[],
  candidateData: CandidateData
): Promise<ATSFillResult> {
  const result: ATSFillResult = {
    fieldsFilled: 0,
    fieldsSkipped: 0,
    skippedFields: [],
    errors: [],
  };

  candidateData = await prefetchAiFieldAnswersForPage(page, fields, candidateData);

  const fullNameVal = candidateData.fullName || `${candidateData.firstName || ''} ${candidateData.lastName || ''}`.trim();
  const fieldMap: Record<string, string | undefined> = {
    'input[name="_systemfield_name"], input[name="name"]': fullNameVal,
    'input[name="_systemfield_email"], input[name="email"]': candidateData.email,
    'input[name="_systemfield_phone"], input[name="phone"]': candidateData.phone,
    'input[name="name"]': fullNameVal,
    'input[name="email"]': candidateData.email,
    'input[name="phone"]': candidateData.phone,
    'input[name="linkedInUrl"]': candidateData.linkedin,
    'input[name="website"]': candidateData.portfolio,
  };

  for (const [sel, val] of Object.entries(fieldMap)) {
    if (!val) continue;
    try {
      const el = await page.$(sel);
      if (el) {
        await el.fill(val);
        result.fieldsFilled++;
      }
    } catch {}
  }

  for (const field of fields) {
    if (field.type === 'file') {
      result.skippedFields.push({ name: field.name, reason: 'File upload handled separately' });
      result.fieldsSkipped++;
      continue;
    }
    if (field.selector in fieldMap && fieldMap[field.selector]) {
      continue;
    }
    try {
      const filled = await fillFieldIntelligently(
        page,
        field.selector,
        field.label || field.name,
        field.required,
        field.type,
        candidateData
      );
      if (filled) {
        result.fieldsFilled++;
      } else if (field.required) {
        result.errors.push(`Required field "${field.label}" could not be auto-filled`);
      } else {
        result.fieldsSkipped++;
      }
    } catch (err: any) {
      if (field.required) {
        result.errors.push(`Failed to fill "${field.label}": ${err.message}`);
      }
    }
  }

  // File uploads (Locator-based)
  const ashbyResume = await uploadFileToInput(
    page,
    [
      'input[name="_systemfield_resume"]',
      'input#_systemfield_resume',
      'input[name="resume"]',
      'input[type="file"][accept*="pdf"]',
      'input[type="file"]',
    ],
    candidateData.resumePdf,
    candidateData.resumeFileName || 'Resume.pdf'
  );
  if (ashbyResume.uploaded) {
    result.fieldsFilled++;
  } else if (ashbyResume.found && ashbyResume.error) {
    result.errors.push(`Failed to upload resume: ${ashbyResume.error}`);
  }

  if (candidateData.coverLetterPdf) {
    const ashbyCl = await uploadFileToInput(
      page,
      ['input[name="cover_letter"]'],
      candidateData.coverLetterPdf,
      candidateData.coverLetterFileName || 'Cover-Letter.pdf'
    );
    if (ashbyCl.uploaded) result.fieldsFilled++;
  }

  return result;
}

export async function submitAshbyForm(page: Page): Promise<ATSSubmissionResult> {
  const evidence: ATSSubmissionResult['evidence'] = {
    submitButtonClicked: false,
    navigationOccurred: false,
    successTextFound: false,
    confirmationUrlMatched: false,
  };

  const captchaCheck = await detectCAPTCHA(page);
  if (captchaCheck.detected) {
    return {
      success: false,
      confirmed: false,
      hasCAPTCHA: true,
      error: `CAPTCHA detected (${captchaCheck.type}) — manual intervention required`,
      evidence,
    };
  }

  try {
    const submitSelectors = [
      'button[data-qa="btn-submit"]',
      'button[type="submit"]',
      'button[class*="SubmitButton"]',
      '.btn-submit',
    ];

    let submitButton: any = null;
    for (const selector of submitSelectors) {
      submitButton = await page.$(selector);
      if (submitButton) break;
    }

    if (!submitButton) {
      return {
        success: false,
        confirmed: false,
        hasCAPTCHA: false,
        error: 'Submit button not found',
        evidence,
      };
    }

    await submitButton.click();
    evidence.submitButtonClicked = true;

    try {
      await page.waitForNavigation({ timeout: 10000 });
      evidence.navigationOccurred = true;
    } catch {}

    await page.waitForTimeout(2500);

    try {
      const text = (await page.textContent('body')) || '';
      const url = page.url();
      const lowerText = text.toLowerCase();

      const successPhrases = [
        'thank you for applying',
        'application submitted',
        'we have received your application',
        'your application has been submitted',
      ];
      evidence.successTextFound = successPhrases.some((phrase) => lowerText.includes(phrase));
      evidence.confirmationUrlMatched = url.includes('/thank') || url.includes('/success') || url.includes('/applied');
    } catch {}

    const confirmed = evidence.successTextFound || evidence.confirmationUrlMatched;

    let confirmationId: string | undefined;
    try {
      const text = (await page.textContent('body')) || '';
      const idMatch = text.match(/(?:application|confirmation|reference)\s*(?:id|number|#)?\s*[:=]?\s*([a-zA-Z0-9_-]{4,30})/i);
      if (idMatch) confirmationId = idMatch[1];
    } catch {}

    if (confirmed) {
      return {
        success: true,
        confirmed: true,
        confirmationId,
        confirmationUrl: page.url(),
        hasCAPTCHA: false,
        evidence,
      };
    }

    const postSubmitCaptcha = await detectCAPTCHA(page);
    if (postSubmitCaptcha.detected) {
      return {
        success: false,
        confirmed: false,
        hasCAPTCHA: true,
        error: `CAPTCHA appeared after submission attempt (${postSubmitCaptcha.type})`,
        evidence,
      };
    }

    return {
      success: false,
      confirmed: false,
      confirmationId,
      confirmationUrl: page.url(),
      hasCAPTCHA: false,
      evidence,
    };
  } catch (error: any) {
    return {
      success: false,
      confirmed: false,
      hasCAPTCHA: false,
      error: error.message,
      evidence,
    };
  }
}

// ==========================================
// WORKABLE
// ==========================================

export async function detectWorkableFields(page: Page): Promise<ATSDetectionResult> {
  const fields: ATSField[] = [];
  let hasCAPTCHA = false;
  let captchaType: string | undefined;

  const captchaResult = await detectCAPTCHA(page);
  if (captchaResult.detected) {
    hasCAPTCHA = true;
    captchaType = captchaResult.type;
  }

  const workableSelectors: Array<{ name: string; type: string; selector: string; label: string; required: boolean }> = [
    { name: 'name', type: 'text', selector: 'input[name="name"], input[name="firstname"]', label: 'First Name', required: true },
    { name: 'lastname', type: 'text', selector: 'input[name="lastname"]', label: 'Last Name', required: false },
    { name: 'email', type: 'email', selector: 'input[name="email"]', label: 'Email', required: true },
    { name: 'phone', type: 'tel', selector: 'input[name="phone"]', label: 'Phone', required: false },
    { name: 'address', type: 'text', selector: 'input[name="address"]', label: 'Address', required: false },
    { name: 'city', type: 'text', selector: 'input[name="city"]', label: 'City', required: false },
    { name: 'postcode', type: 'text', selector: 'input[name="postcode"]', label: 'Postal Code', required: false },
    { name: 'country', type: 'text', selector: 'input[name="country"]', label: 'Country', required: false },
    { name: 'resume', type: 'file', selector: 'input[name="resume"], input[data-ui="resume"], input[data-qa="resume"], input[type="file"][accept*="pdf"]', label: 'Resume/CV', required: true },
    { name: 'cover_letter', type: 'file', selector: 'input[name="cover_letter"], textarea[name="cover_letter"]', label: 'Cover Letter', required: false },
  ];

  for (const fieldDef of workableSelectors) {
    try {
      const el = await page.$(fieldDef.selector);
      if (el) {
        fields.push({
          name: fieldDef.name,
          type: fieldDef.type,
          required: fieldDef.required,
          selector: fieldDef.selector,
          label: fieldDef.label,
        });
      }
    } catch {}
  }

  try {
    const customFields = await page.$$eval('div[data-ui="form-field"], div.field, fieldset', (divs: any[]) => {
      const seen = new Set<string>();
      const out: any[] = [];
      for (const div of divs) {
        const label = div.querySelector('label, legend, span[id*="label"]');
        const input = div.querySelector('input:not([type="hidden"]):not([type="file"]), textarea, select, [role="combobox"]');
        if (!label || !input) continue;
        const name = input.getAttribute('name') || '';
        const id = input.getAttribute('id') || '';
        if (!name && !id) continue;
        const selector = name && input.getAttribute('type') === 'radio'
          ? `input[type="radio"][name="${name}"]`
          : name
            ? `[name="${name}"]`
            : `#${id}`;
        if (seen.has(selector)) continue;
        seen.add(selector);
        const tagName = input.tagName.toLowerCase();
        out.push({
          name: name || id,
          selector,
          label: (label.textContent || '').replace(/\s+/g, ' ').replace(/^\*\s*|\s*\*$/g, '').trim(),
          type: input.getAttribute('role') === 'combobox'
            ? 'combobox'
            : tagName === 'select'
              ? 'select'
              : (tagName === 'textarea' ? 'textarea' : input.getAttribute('type') || 'text'),
          required: input.hasAttribute('required') || input.getAttribute('aria-required') === 'true' || (label.textContent || '').includes('*'),
        });
      }
      return out;
    });

    for (const cf of customFields) {
      if (cf && !fields.find((f) => f.selector === cf.selector || (cf.name && f.selector.includes(cf.name)))) {
        fields.push({
          name: cf.name,
          type: cf.type,
          required: cf.required,
          selector: cf.selector,
          label: cf.label,
        });
      }
    }
  } catch {}

  return {
    atsType: 'workable',
    formDetected: fields.length > 0,
    fields,
    hasCAPTCHA,
    captchaType,
  };
}

export async function fillWorkableFields(
  page: Page,
  fields: ATSField[],
  candidateData: CandidateData
): Promise<ATSFillResult> {
  const result: ATSFillResult = {
    fieldsFilled: 0,
    fieldsSkipped: 0,
    skippedFields: [],
    errors: [],
  };

  candidateData = await prefetchAiFieldAnswersForPage(page, fields, candidateData);

  const fieldMap: Record<string, string | undefined> = {
    'input[name="name"]': candidateData.fullName || `${candidateData.firstName || ''} ${candidateData.lastName || ''}`.trim(),
    'input[name="firstname"]': candidateData.firstName,
    'input[name="lastname"]': candidateData.lastName,
    'input[name="email"]': candidateData.email,
    'input[name="phone"]': candidateData.phone,
    'input[name="address"]': candidateData.address || candidateData.location || candidateData.city,
    'input[name="city"]': candidateData.city,
    'input[name="postcode"]': candidateData.postalCode,
    'input[name="country"]': candidateData.country,
  };

  for (const [sel, val] of Object.entries(fieldMap)) {
    if (!val) continue;
    try {
      const el = await page.$(sel);
      if (el) {
        await el.fill(val);
        result.fieldsFilled++;
      }
    } catch {}
  }

  for (const field of fields) {
    if (field.type === 'file') {
      result.skippedFields.push({ name: field.name, reason: 'File upload handled separately' });
      result.fieldsSkipped++;
      continue;
    }
    if (field.selector in fieldMap && fieldMap[field.selector]) {
      continue;
    }
    try {
      const filled = await fillFieldIntelligently(
        page,
        field.selector,
        field.label || field.name,
        field.required,
        field.type,
        candidateData
      );
      if (filled) {
        result.fieldsFilled++;
      } else if (field.required) {
        result.errors.push(`Required field "${field.label}" could not be auto-filled`);
      } else {
        result.fieldsSkipped++;
      }
    } catch (err: any) {
      if (field.required) {
        result.errors.push(`Failed to fill "${field.label}": ${err.message}`);
      }
    }
  }

  // File uploads (explicitly exclude Workable's image-only avatar uploader)
  const workableResume = await uploadFileToInput(
    page,
    ['input[name="resume"]', 'input[data-ui="resume"]', 'input[data-qa="resume"]', 'input[type="file"][accept*="pdf"]', 'input[type="file"]'],
    candidateData.resumePdf,
    candidateData.resumeFileName || 'Resume.pdf',
    { excludeDataUi: ['avatar'] }
  );
  if (workableResume.uploaded) {
    result.fieldsFilled++;
  } else if (workableResume.found && workableResume.error) {
    result.errors.push(`Failed to upload resume: ${workableResume.error}`);
  }

  if (candidateData.coverLetterPdf) {
    const workableCl = await uploadFileToInput(
      page,
      ['input[name="cover_letter"]', 'input[data-ui="cover_letter"]'],
      candidateData.coverLetterPdf,
      candidateData.coverLetterFileName || 'Cover-Letter.pdf',
      { excludeDataUi: ['avatar'] }
    );
    if (workableCl.uploaded) result.fieldsFilled++;
  }

  return result;
}

export async function submitWorkableForm(page: Page): Promise<ATSSubmissionResult> {
  const evidence: ATSSubmissionResult['evidence'] = {
    submitButtonClicked: false,
    navigationOccurred: false,
    successTextFound: false,
    confirmationUrlMatched: false,
  };

  const captchaCheck = await detectCAPTCHA(page);
  if (captchaCheck.detected) {
    return {
      success: false,
      confirmed: false,
      hasCAPTCHA: true,
      error: `CAPTCHA detected (${captchaCheck.type}) — manual intervention required`,
      evidence,
    };
  }

  try {
    const submitSelectors = [
      'button[type="submit"]',
      'input[type="submit"]',
      '.btn-submit',
      'button[data-testid="submit"]',
      'button[data-ui="submit-application"]',
    ];

    let submitButton: any = null;
    for (const selector of submitSelectors) {
      submitButton = await page.$(selector);
      if (submitButton) break;
    }

    if (!submitButton) {
      return {
        success: false,
        confirmed: false,
        hasCAPTCHA: false,
        error: 'Submit button not found',
        evidence,
      };
    }

    await submitButton.click();
    evidence.submitButtonClicked = true;

    try {
      await page.waitForNavigation({ timeout: 10000 });
      evidence.navigationOccurred = true;
    } catch {}

    await page.waitForTimeout(2500);

    try {
      const text = (await page.textContent('body')) || '';
      const url = page.url();
      const lowerText = text.toLowerCase();

      const successPhrases = [
        'thank you for applying',
        'application submitted',
        'we have received your application',
        'your application has been submitted',
        'thanks for your interest',
      ];
      evidence.successTextFound = successPhrases.some((phrase) => lowerText.includes(phrase));
      evidence.confirmationUrlMatched = url.includes('/thank') || url.includes('/success') || url.includes('/applied');
    } catch {}

    const confirmed = evidence.successTextFound || evidence.confirmationUrlMatched;

    let confirmationId: string | undefined;
    try {
      const text = (await page.textContent('body')) || '';
      const idMatch = text.match(/(?:application|confirmation|reference)\s*(?:id|number|#)?\s*[:=]?\s*([a-zA-Z0-9_-]{4,30})/i);
      if (idMatch) confirmationId = idMatch[1];
    } catch {}

    if (confirmed) {
      return {
        success: true,
        confirmed: true,
        confirmationId,
        confirmationUrl: page.url(),
        hasCAPTCHA: false,
        evidence,
      };
    }

    const postSubmitCaptcha = await detectCAPTCHA(page);
    if (postSubmitCaptcha.detected) {
      return {
        success: false,
        confirmed: false,
        hasCAPTCHA: true,
        error: `CAPTCHA appeared after submission attempt (${postSubmitCaptcha.type})`,
        evidence,
      };
    }

    return {
      success: false,
      confirmed: false,
      confirmationId,
      confirmationUrl: page.url(),
      hasCAPTCHA: false,
      evidence,
    };
  } catch (error: any) {
    return {
      success: false,
      confirmed: false,
      hasCAPTCHA: false,
      error: error.message,
      evidence,
    };
  }
}

// ==========================================
// STANDARD INGESTED ATS ADAPTERS (Personio, Recruitee, BambooHR)
// ==========================================

export interface StandardAtsConfig {
  atsType: 'personio' | 'recruitee' | 'bamboohr';
  resumeSelectors: string[];
  coverLetterSelectors: string[];
  submitSelectors: string[];
}

const STANDARD_ATS_CONFIGS: Record<StandardAtsConfig['atsType'], StandardAtsConfig> = {
  personio: {
    atsType: 'personio',
    resumeSelectors: ['#doc-input-cv', 'input[name="documents.cv"]', 'input[type="file"][accept*="pdf"]', 'input[type="file"]'],
    coverLetterSelectors: ['#doc-input-cover_letter', 'input[name*="cover"]', 'input[name*="motivation"]'],
    submitSelectors: ['button[type="submit"]:has-text("Submit")', 'button[type="submit"]', 'input[type="submit"]'],
  },
  recruitee: {
    atsType: 'recruitee',
    resumeSelectors: ['input[name*="cv"]', 'input[name*="resume"]', 'input[type="file"][accept*="pdf"]', 'input[type="file"]'],
    coverLetterSelectors: ['input[name*="cover"]'],
    submitSelectors: ['button[type="submit"]:has-text("Submit")', 'button[type="submit"]', 'input[type="submit"]'],
  },
  bamboohr: {
    atsType: 'bamboohr',
    resumeSelectors: ['input[name*="resume"]', 'input[type="file"][accept*="pdf"]', 'input[type="file"]'],
    coverLetterSelectors: ['input[name*="cover"]'],
    submitSelectors: ['button[type="submit"]:has-text("Submit")', 'button[type="submit"]', 'input[type="submit"]'],
  },
};

/**
 * Detect visible, non-honeypot form fields on standard HTML/SPA ATS pages (Personio, Recruitee, BambooHR).
 */
export async function detectStandardAtsFields(
  page: Page,
  atsType: StandardAtsConfig['atsType']
): Promise<ATSDetectionResult> {
  const captchaResult = await detectCAPTCHA(page);
  const fields = await page.evaluate(() => {
    const out: ATSField[] = [];
    const seen = new Set<string>();
    const elements = Array.from(
      document.querySelectorAll('form input:not([type="hidden"]), form select, form textarea, form [role="combobox"]')
    );

    for (let idx = 0; idx < elements.length; idx++) {
      const el = elements[idx] as HTMLElement;
      const id = el.id || '';
      const name = el.getAttribute('name') || '';
      const typeAttr = (el.getAttribute('type') || '').toLowerCase();
      const tag = el.tagName.toLowerCase();
      const role = (el.getAttribute('role') || '').toLowerCase();

      // Skip honeypots and hidden accessibility traps
      if (/honeypot|nickname_/i.test(id) || /honeypot/i.test(name)) continue;
      if (el.getAttribute('aria-hidden') === 'true' && el.getAttribute('tabindex') === '-1') continue;

      const dataFormFieldId = el.getAttribute('data-form-field-input-id') || '';
      const ariaLabelledBy = el.getAttribute('aria-labelledby') || '';
      let selector =
        typeAttr === 'radio' && name
          ? `input[type="radio"][name="${name}"]`
          : id
            ? `#${CSS.escape(id)}`
            : name
              ? `[name="${CSS.escape(name)}"]`
              : dataFormFieldId
                ? `[role="${CSS.escape(role)}"][data-form-field-input-id="${CSS.escape(dataFormFieldId)}"]`
                : ariaLabelledBy
                  ? `[role="${CSS.escape(role)}"][aria-labelledby="${CSS.escape(ariaLabelledBy)}"]`
                  : '';
      if (!selector) {
        el.setAttribute('data-ats-field-idx', String(idx));
        selector = `[data-ats-field-idx="${idx}"]`;
      }
      if (seen.has(selector)) continue;
      seen.add(selector);

      const container = el.closest('div[class*="field"], div[class*="Field"], div[class*="form"], fieldset, label, p, div');
      const forLabel = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent : '';
      const labelledByText = ariaLabelledBy
        ? ariaLabelledBy
            .trim()
            .split(/\s+/)
            .map((lid) => document.getElementById(lid)?.textContent || '')
            .join(' ')
            .trim()
        : '';
      const fieldsetLegend = el.closest('fieldset')?.querySelector('legend')?.textContent || '';
      const radioGroupLabelledBy = el.closest('[role="radiogroup"]')?.getAttribute('aria-labelledby') || '';
      const radioGroupLabel = radioGroupLabelledBy
        ? radioGroupLabelledBy
            .trim()
            .split(/\s+/)
            .map((lid) => document.getElementById(lid)?.textContent || '')
            .join(' ')
            .trim()
        : '';
      const containerLabel = container?.querySelector('label, legend')?.textContent || '';
      const ariaLabel = el.getAttribute('aria-label') || el.getAttribute('placeholder') || '';
      const rawLabel =
        typeAttr === 'radio'
          ? fieldsetLegend || radioGroupLabel || containerLabel || ariaLabel || forLabel || name || id || `field_${idx}`
          : forLabel || labelledByText || containerLabel || ariaLabel || name || id || `field_${idx}`;
      const label = rawLabel
        .replace(/\s+/g, ' ')
        .replace(/^\*\s*|\s*\*$/g, '')
        .trim();

      if (/leave this field blank|do not fill|honeypot/i.test(label)) continue;

      const type =
        role === 'combobox'
          ? 'combobox'
          : tag === 'select'
            ? 'select'
            : tag === 'textarea'
              ? 'textarea'
              : typeAttr || 'text';

      const required =
        el.hasAttribute('required') ||
        el.getAttribute('aria-required') === 'true' ||
        el.closest('[role="radiogroup"], fieldset')?.getAttribute('aria-required') === 'true' ||
        /\*/.test(rawLabel);

      out.push({
        name: name || id || `field_${idx}`,
        type,
        required,
        selector,
        label,
      });
    }
    return out;
  });

  return {
    atsType,
    formDetected: fields.length > 0,
    fields,
    hasCAPTCHA: captchaResult.detected,
    captchaType: captchaResult.type,
  };
}

/**
 * Fill fields and upload CV/cover letter on standard ATS boards (Personio, Recruitee, BambooHR).
 */
export async function fillStandardAtsFields(
  page: Page,
  fields: ATSField[],
  candidateData: CandidateData,
  atsType: StandardAtsConfig['atsType']
): Promise<ATSFillResult> {
  const cfg = STANDARD_ATS_CONFIGS[atsType];
  const result: ATSFillResult = {
    fieldsFilled: 0,
    fieldsSkipped: 0,
    skippedFields: [],
    errors: [],
  };

  candidateData = await prefetchAiFieldAnswersForPage(page, fields, candidateData);

  for (const field of fields) {
    if (field.type === 'file') {
      result.skippedFields.push({ name: field.name, reason: 'File upload handled separately' });
      result.fieldsSkipped++;
      continue;
    }

    try {
      const filled = await fillFieldIntelligently(
        page,
        field.selector,
        field.label || field.name,
        field.required,
        field.type,
        candidateData
      );
      if (filled) {
        result.fieldsFilled++;
      } else if (field.required) {
        result.errors.push(`Required field "${field.label}" could not be auto-filled`);
      } else {
        result.fieldsSkipped++;
      }
    } catch (err: any) {
      if (field.required) {
        result.errors.push(`Failed to fill "${field.label}": ${err?.message || String(err)}`);
      }
    }
  }

  const resumeUpload = await uploadFileToInput(
    page,
    cfg.resumeSelectors,
    candidateData.resumePdf,
    candidateData.resumeFileName || 'Resume.pdf'
  );
  if (resumeUpload.uploaded) {
    result.fieldsFilled++;
  } else if (resumeUpload.found && resumeUpload.error) {
    result.errors.push(`Failed to upload resume: ${resumeUpload.error}`);
  }

  if (candidateData.coverLetterPdf) {
    const clUpload = await uploadFileToInput(
      page,
      cfg.coverLetterSelectors,
      candidateData.coverLetterPdf,
      candidateData.coverLetterFileName || 'Cover-Letter.pdf'
    );
    if (clUpload.uploaded) result.fieldsFilled++;
  }

  return result;
}

/**
 * Submit and verify confirmation on standard ATS boards (Personio, Recruitee, BambooHR).
 */
export async function submitStandardAtsForm(
  page: Page,
  atsType: StandardAtsConfig['atsType']
): Promise<ATSSubmissionResult> {
  const cfg = STANDARD_ATS_CONFIGS[atsType];
  const evidence: ATSSubmissionResult['evidence'] = {
    submitButtonClicked: false,
    navigationOccurred: false,
    successTextFound: false,
    confirmationUrlMatched: false,
  };

  const captchaCheck = await detectCAPTCHA(page);
  if (captchaCheck.detected) {
    return {
      success: false,
      confirmed: false,
      hasCAPTCHA: true,
      error: `CAPTCHA detected (${captchaCheck.type}) — manual intervention required`,
      evidence,
    };
  }

  try {
    let submitButton: any = null;
    for (const selector of cfg.submitSelectors) {
      submitButton = await page.$(selector);
      if (submitButton) break;
    }

    if (!submitButton) {
      return {
        success: false,
        confirmed: false,
        hasCAPTCHA: false,
        error: 'Submit button not found',
        evidence,
      };
    }

    await submitButton.click();
    evidence.submitButtonClicked = true;

    try {
      await page.waitForNavigation({ timeout: 10000 });
      evidence.navigationOccurred = true;
    } catch {}

    await page.waitForTimeout(3000);

    const text = ((await page.textContent('body')) || '').toLowerCase();
    const url = page.url().toLowerCase();
    const successPhrases = [
      'thank you for applying',
      'thank you for your application',
      'thanks for your application',
      'application submitted',
      'we have received your application',
      'we received your application',
      'your application has been submitted',
      'your application has been received',
      'your application has been sent',
      'application has been sent',
      'application received',
      'thanks for applying',
      'vielen dank für ihre bewerbung',
      'bedankt voor je sollicitatie',
    ];
    evidence.successTextFound = successPhrases.some((phrase) => text.includes(phrase));
    evidence.confirmationUrlMatched =
      url.includes('/thank') || url.includes('/success') || url.includes('/submitted') || url.includes('/confirmation');

    if (evidence.successTextFound || evidence.confirmationUrlMatched) {
      return {
        success: true,
        confirmed: true,
        confirmationUrl: page.url(),
        hasCAPTCHA: false,
        evidence,
      };
    }

    const postSubmitCaptcha = await detectCAPTCHA(page);
    if (postSubmitCaptcha.detected) {
      return {
        success: false,
        confirmed: false,
        hasCAPTCHA: true,
        error: `CAPTCHA appeared after submission attempt (${postSubmitCaptcha.type})`,
        evidence,
      };
    }

    const validationInfo = await page
      .evaluate(() => {
        const invalidLabels: string[] = [];
        const seen = new Set<string>();
        const invalids = Array.from(
          document.querySelectorAll('form [aria-invalid="true"], form :invalid')
        );
        for (const el of invalids) {
          const id = el.id || '';
          const labelledBy = el.getAttribute('aria-labelledby') || '';
          const lbl =
            (id ? document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent : '') ||
            (labelledBy
              ? labelledBy
                  .trim()
                  .split(/\s+/)
                  .map((lid) => document.getElementById(lid)?.textContent || '')
                  .join(' ')
              : '') ||
            el.closest('fieldset')?.querySelector('legend')?.textContent ||
            el.getAttribute('name') ||
            '';
          const clean = lbl.replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim();
          if (clean && !seen.has(clean)) {
            seen.add(clean);
            invalidLabels.push(clean);
          }
        }
        const alerts = Array.from(
          document.querySelectorAll('form [role="alert"], form [class*="error" i]')
        )
          .map((a) => (a.textContent || '').replace(/\s+/g, ' ').trim())
          .filter((t) => t.length > 0 && t.length <= 120);
        return {
          invalidLabels: invalidLabels.slice(0, 6),
          alerts: Array.from(new Set(alerts)).slice(0, 4),
        };
      })
      .catch(() => ({ invalidLabels: [] as string[], alerts: [] as string[] }));

    const errorDetail =
      validationInfo.invalidLabels.length > 0
        ? `Validation errors: ${validationInfo.invalidLabels.join(', ')}`
        : validationInfo.alerts.length > 0
          ? `Validation errors: ${validationInfo.alerts.join('; ')}`
          : 'No confirmation text or redirect detected after submit';

    return {
      success: false,
      confirmed: false,
      confirmationUrl: page.url(),
      hasCAPTCHA: false,
      error: errorDetail,
      evidence,
    };
  } catch (error: any) {
    return {
      success: false,
      confirmed: false,
      hasCAPTCHA: false,
      error: error?.message || String(error),
      evidence,
    };
  }
}
