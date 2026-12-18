import { ObjectId } from 'mongodb';
import { extractAtsKeywords } from '@/lib/cv-tailoring/tailoringMode';

const MIN_USABLE_DESCRIPTION_CHARS = 220;
const FETCH_TIMEOUT_MS = 7000;
const MAX_HTML_BYTES = 1_500_000;

export interface EnrichedDescription {
  html: string;
  text: string;
  source: 'ats_api' | 'json_ld' | 'html_extract';
}

/**
 * True when a stored job description is missing or is just a 1-line metadata
 * stub synthesized during bulk index sync (e.g. Feashliaa CDN entries).
 */
export function isThinJobDescription(desc?: string | null): boolean {
  if (!desc || typeof desc !== 'string') return true;
  const plain = stripHtmlToText(desc);
  if (plain.length < MIN_USABLE_DESCRIPTION_CHARS) return true;
  if (
    plain.length < 400 &&
    (/\bATS Platform:/i.test(plain) ||
      /\.\s*(?:Dept|Department|Office|Type|Skill Level):/i.test(plain))
  ) {
    return true;
  }
  return false;
}

export function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeDescriptionHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '')
    .trim();
}

function isSafeExternalJobUrl(rawUrl?: string | null): URL | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '::1' ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^0\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isValidExtractedText(text: string): boolean {
  if (text.length < MIN_USABLE_DESCRIPTION_CHARS) return false;
  if (
    text.length < 600 &&
    /(enable javascript|just a moment|checking your browser|access denied|attention required|captcha)/i.test(text)
  ) {
    return false;
  }
  return true;
}

async function fetchJsonWithTimeout(url: string): Promise<any | null> {
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; BuildAIResume/1.0)',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchTextWithLimit(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok || !res.body) return null;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let total = 0;
    let html = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      html += decoder.decode(value, { stream: true });
      if (total >= MAX_HTML_BYTES) {
        reader.cancel().catch(() => {});
        break;
      }
    }
    html += decoder.decode();
    return html;
  } catch {
    return null;
  }
}

function findJobPostingDescriptionInJsonLd(node: any): string | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findJobPostingDescriptionInJsonLd(item);
      if (found) return found;
    }
    return null;
  }
  const typeVal = node['@type'];
  const isJobPosting =
    typeVal === 'JobPosting' ||
    (Array.isArray(typeVal) && typeVal.includes('JobPosting'));
  if (isJobPosting && typeof node.description === 'string' && node.description.trim()) {
    return node.description;
  }
  if (node['@graph']) {
    return findJobPostingDescriptionInJsonLd(node['@graph']);
  }
  return null;
}

function extractDescriptionFromHtml(html: string): EnrichedDescription | null {
  // 1. Structured JSON-LD JobPosting schema (Ashby, Join, Greenhouse, Workday, Lever, etc.)
  const ldMatches = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const match of ldMatches) {
    const rawJson = match[1]?.trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      const rawDesc = findJobPostingDescriptionInJsonLd(parsed);
      if (rawDesc) {
        // Decode escaped HTML entities common inside JSON-LD strings
        const decoded = rawDesc
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&amp;/g, '&')
          .replace(/&quot;/g, '"')
          .replace(/&#0?39;/g, "'");
        const cleanHtml = sanitizeDescriptionHtml(decoded);
        const text = stripHtmlToText(cleanHtml);
        if (isValidExtractedText(text)) {
          return { html: cleanHtml, text, source: 'json_ld' };
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  // 2. Fallback: extract main/article content
  const mainMatch =
    /<main[\s\S]*?<\/main>/i.exec(html) ||
    /<article[\s\S]*?<\/article>/i.exec(html);
  if (mainMatch) {
    const cleanMain = sanitizeDescriptionHtml(
      mainMatch[0].replace(/<nav[\s\S]*?<\/nav>/gi, '').replace(/<header[\s\S]*?<\/header>/gi, '').replace(/<footer[\s\S]*?<\/footer>/gi, '')
    );
    const text = stripHtmlToText(cleanMain);
    if (text.length >= 350 && isValidExtractedText(text)) {
      return { html: cleanMain.slice(0, 50_000), text: text.slice(0, 50_000), source: 'html_extract' };
    }
  }

  return null;
}

async function tryKnownAtsApi(url: URL): Promise<EnrichedDescription | null> {
  const host = url.hostname.toLowerCase();
  const pathname = url.pathname;

  // Greenhouse: https://boards.greenhouse.io/<board>/jobs/<id>
  const ghMatch = pathname.match(/^\/([^/]+)\/jobs\/(\d+)/);
  if ((host.includes('greenhouse.io')) && ghMatch) {
    const data = await fetchJsonWithTimeout(
      `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(ghMatch[1])}/jobs/${ghMatch[2]}`
    );
    if (data?.content) {
      const decoded = String(data.content)
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"');
      const cleanHtml = sanitizeDescriptionHtml(decoded);
      const text = stripHtmlToText(cleanHtml);
      if (isValidExtractedText(text)) return { html: cleanHtml, text, source: 'ats_api' };
    }
  }

  // Lever: https://jobs.lever.co/<company>/<id>
  const leverMatch = pathname.match(/^\/([^/]+)\/([a-f0-9-]{8,})/i);
  if (host === 'jobs.lever.co' && leverMatch) {
    const data = await fetchJsonWithTimeout(
      `https://api.lever.co/v0/postings/${encodeURIComponent(leverMatch[1])}/${encodeURIComponent(leverMatch[2])}`
    );
    if (data?.description || Array.isArray(data?.lists)) {
      const sections: string[] = [];
      if (data.description) sections.push(String(data.description));
      if (Array.isArray(data.lists)) {
        for (const list of data.lists) {
          if (list?.text) sections.push(`<h3>${list.text}</h3>`);
          if (list?.content) sections.push(String(list.content));
        }
      }
      if (data.additional) sections.push(String(data.additional));
      const cleanHtml = sanitizeDescriptionHtml(sections.join('\n'));
      const text = stripHtmlToText(cleanHtml);
      if (isValidExtractedText(text)) return { html: cleanHtml, text, source: 'ats_api' };
    }
  }

  // SmartRecruiters: https://jobs.smartrecruiters.com/<company>/<id>
  const srMatch = pathname.match(/^\/([^/]+)\/(\d+)/);
  if (host === 'jobs.smartrecruiters.com' && srMatch) {
    const data = await fetchJsonWithTimeout(
      `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(srMatch[1])}/postings/${srMatch[2]}`
    );
    const s = data?.jobAd?.sections || {};
    const parts = [s.companyDescription, s.jobDescription, s.qualifications, s.additionalInformation]
      .filter((sec: any) => sec?.text)
      .map((sec: any) => (sec.title ? `<h3>${sec.title}</h3>\n${sec.text}` : sec.text));
    if (parts.length > 0) {
      const cleanHtml = sanitizeDescriptionHtml(parts.join('\n'));
      const text = stripHtmlToText(cleanHtml);
      if (isValidExtractedText(text)) return { html: cleanHtml, text, source: 'ats_api' };
    }
  }

  // Workable: https://apply.workable.com/<company>/j/<shortcode>
  const wkMatch = pathname.match(/^\/([^/]+)\/j\/([A-Z0-9]+)/i);
  if (host === 'apply.workable.com' && wkMatch && wkMatch[1].toLowerCase() !== 'j') {
    const data = await fetchJsonWithTimeout(
      `https://apply.workable.com/api/v2/accounts/${encodeURIComponent(wkMatch[1])}/jobs/${encodeURIComponent(wkMatch[2])}`
    );
    const combined = [data?.description, data?.requirements, data?.benefits].filter(Boolean).join('\n');
    if (combined) {
      const cleanHtml = sanitizeDescriptionHtml(combined);
      const text = stripHtmlToText(cleanHtml);
      if (isValidExtractedText(text)) return { html: cleanHtml, text, source: 'ats_api' };
    }
  }

  // BambooHR: https://<sub >.bamboohr.com/careers/<id>
  const bhMatch = pathname.match(/^\/careers\/(\d+)/);
  if (host.endsWith('.bamboohr.com') && bhMatch) {
    const data = await fetchJsonWithTimeout(`https://${host}/careers/${bhMatch[1]}/detail`);
    const desc = data?.result?.jobOpening?.description;
    if (desc) {
      const cleanHtml = sanitizeDescriptionHtml(String(desc));
      const text = stripHtmlToText(cleanHtml);
      if (isValidExtractedText(text)) return { html: cleanHtml, text, source: 'ats_api' };
    }
  }

  return null;
}

export async function hydrateJobDescriptionFromUrl(rawUrl?: string | null): Promise<EnrichedDescription | null> {
  const safeUrl = isSafeExternalJobUrl(rawUrl);
  if (!safeUrl) return null;

  const fromApi = await tryKnownAtsApi(safeUrl);
  if (fromApi) return fromApi;

  const html = await fetchTextWithLimit(safeUrl.toString());
  if (!html) return null;

  return extractDescriptionFromHtml(html);
}

/**
 * Hydrate and persist a full job description into `jobs` (and `jobapplications`)
 * when a listing currently holds only a short 1-line placeholder.
 */
export async function enrichAndPersistJobDescription(params: {
  db: { collection: (name: string) => any };
  jobId?: string;
  jobApplicationId?: string;
  jobUrl?: string;
  userId?: string;
}): Promise<EnrichedDescription | null> {
  const { db, jobId, jobApplicationId, userId } = params;
  let targetUrl = params.jobUrl || '';
  let existingDesc = '';
  let resolvedJobObjectId: ObjectId | null = null;
  let resolvedAppObjectId: ObjectId | null = null;

  if (jobId && ObjectId.isValid(jobId)) {
    resolvedJobObjectId = new ObjectId(jobId);
    const catalogJob = await db.collection('jobs').findOne(
      { _id: resolvedJobObjectId },
      { projection: { description: 1, descriptionText: 1, 'source.applicationUrl': 1, 'source.sourceUrl': 1 } }
    );
    if (catalogJob) {
      existingDesc = catalogJob.description || catalogJob.descriptionText || '';
      targetUrl = targetUrl || catalogJob.source?.applicationUrl || catalogJob.source?.sourceUrl || '';
      if (!isThinJobDescription(existingDesc)) {
        return {
          html: existingDesc,
          text: catalogJob.descriptionText || stripHtmlToText(existingDesc),
          source: 'json_ld',
        };
      }
    }
  }

  if (jobApplicationId && ObjectId.isValid(jobApplicationId)) {
    resolvedAppObjectId = new ObjectId(jobApplicationId);
    const appQuery: Record<string, any> = { _id: resolvedAppObjectId };
    if (userId && ObjectId.isValid(userId)) {
      appQuery.$or = [{ userId: new ObjectId(userId) }, { userId: String(userId) }];
    }
    const appDoc = await db.collection('jobapplications').findOne(appQuery, {
      projection: { jobDescription: 1, jobUrl: 1, jobId: 1 },
    });
    if (appDoc) {
      existingDesc = appDoc.jobDescription || existingDesc;
      targetUrl = targetUrl || appDoc.jobUrl || '';
      if (!resolvedJobObjectId && appDoc.jobId && ObjectId.isValid(String(appDoc.jobId))) {
        resolvedJobObjectId = new ObjectId(String(appDoc.jobId));
      }
      if (!isThinJobDescription(existingDesc)) {
        return {
          html: existingDesc,
          text: stripHtmlToText(existingDesc),
          source: 'json_ld',
        };
      }
    }
  }

  if (!targetUrl) return null;

  const enriched = await hydrateJobDescriptionFromUrl(targetUrl);
  if (!enriched) return null;

  const now = new Date();
  const extractedSkills = extractAtsKeywords(enriched.text).slice(0, 25);

  if (resolvedJobObjectId) {
    await db.collection('jobs').updateOne(
      { _id: resolvedJobObjectId },
      {
        $set: {
          description: enriched.html,
          descriptionText: enriched.text,
          ...(extractedSkills.length > 0 ? { skills: extractedSkills } : {}),
          updatedAt: now,
        },
      }
    ).catch(() => {});
  } else if (targetUrl) {
    await db.collection('jobs').updateMany(
      { $or: [{ 'source.applicationUrl': targetUrl }, { 'source.sourceUrl': targetUrl }] },
      {
        $set: {
          description: enriched.html,
          descriptionText: enriched.text,
          updatedAt: now,
        },
      }
    ).catch(() => {});
  }

  if (resolvedAppObjectId) {
    await db.collection('jobapplications').updateOne(
      { _id: resolvedAppObjectId },
      { $set: { jobDescription: enriched.html, updatedAt: now } }
    ).catch(() => {});
  }

  return enriched;
}
