/**
 * AI Form-Filling Service (powered by VPS agy_bridge via ai-gateway-client).
 *
 * Resolves custom ATS screening questions, unfamiliar dropdowns/comboboxes,
 * radio groups, checkboxes, and open-ended prompts ("Why this company?",
 * "Describe a relevant project", etc.) in a single batched LLM call per page
 * using the candidate's real CV/profile and target job description.
 */

import {
  GATEWAY_FAST_MODEL,
  gatewayChat,
  isGatewayConfigured,
} from '@/lib/utils/ai-gateway-client';

export interface FormFieldPromptDescriptor {
  key: string;
  label: string;
  type: string;
  required: boolean;
  options?: string[];
  placeholder?: string;
  maxLength?: number;
}

export interface CandidateFormContext {
  firstName?: string;
  lastName?: string;
  fullName?: string;
  email?: string;
  phone?: string;
  linkedin?: string;
  portfolio?: string;
  location?: string;
  city?: string;
  country?: string;
  workAuthorization?: boolean;
  visaSponsorship?: boolean;
  salaryExpectation?: string;
  noticePeriod?: string;
  yearsOfExperience?: string | number;
  currentCompany?: string;
  jobTitle?: string;
  degree?: string;
  school?: string;
  summary?: string;
  skills?: string[];
  experienceHighlights?: string[];
  coverLetterText?: string;
  targetJobTitle?: string;
  targetCompany?: string;
  targetJobDescription?: string;
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;

  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Pick the best matching option from a list of visible option strings
 * given a target answer string.
 */
export function matchOptionText(options: string[], answer: string): string | null {
  const trimmed = String(answer || '').trim();
  if (!trimmed || options.length === 0) return null;

  const lower = trimmed.toLowerCase();
  const nonEmpty = options.filter((o) => {
    const t = o.trim().toLowerCase();
    return t.length > 0 && !/^(select|choose|please select|--)/i.test(t);
  });
  const pool = nonEmpty.length > 0 ? nonEmpty : options;

  const exact = pool.find((o) => o.trim().toLowerCase() === lower);
  if (exact) return exact;

  const starts = pool.find((o) => o.trim().toLowerCase().startsWith(lower) || lower.startsWith(o.trim().toLowerCase()));
  if (starts) return starts;

  const contains = pool.find((o) => {
    const ol = o.trim().toLowerCase();
    return ol.includes(lower) || lower.includes(ol);
  });
  return contains || null;
}

/**
 * Batch-resolve unresolved ATS form fields using VPS `agy_bridge`.
 * Returns a map `{ [field.key]: resolvedString }`. Never throws.
 */
export async function answerFormFieldsWithAgy(
  fields: FormFieldPromptDescriptor[],
  candidate: CandidateFormContext,
  timeoutMs = 25_000
): Promise<Record<string, string>> {
  if (!fields.length || !isGatewayConfigured()) {
    return {};
  }

  const candidateSnapshot = {
    name: candidate.fullName || `${candidate.firstName || ''} ${candidate.lastName || ''}`.trim(),
    email: candidate.email || '',
    phone: candidate.phone || '',
    city: candidate.city || '',
    country: candidate.country || '',
    location: candidate.location || '',
    currentTitle: candidate.jobTitle || '',
    currentCompany: candidate.currentCompany || '',
    yearsOfExperience: candidate.yearsOfExperience ?? '',
    degree: candidate.degree || '',
    school: candidate.school || '',
    workAuthorized: candidate.workAuthorization !== false,
    requiresVisaSponsorship: Boolean(candidate.visaSponsorship),
    noticePeriod: candidate.noticePeriod || '',
    salaryExpectation: candidate.salaryExpectation || '',
    skills: (candidate.skills || []).slice(0, 20),
    summary: (candidate.summary || '').slice(0, 500),
    experienceHighlights: (candidate.experienceHighlights || []).slice(0, 6),
    coverLetterExcerpt: (candidate.coverLetterText || '').slice(0, 600),
  };

  const jobSnapshot = {
    title: candidate.targetJobTitle || '',
    company: candidate.targetCompany || '',
    descriptionExcerpt: (candidate.targetJobDescription || '').slice(0, 1000),
  };

  const fieldsPayload = fields.slice(0, 25).map((f) => ({
    key: f.key,
    label: f.label.slice(0, 300),
    type: f.type,
    required: f.required,
    ...(f.options && f.options.length > 0 ? { options: f.options.slice(0, 40) } : {}),
    ...(f.placeholder ? { placeholder: f.placeholder.slice(0, 100) } : {}),
    ...(f.maxLength ? { maxLength: f.maxLength } : {}),
  }));

  const systemPrompt = [
    'You are filling out a live employer ATS job application form on behalf of a real candidate.',
    'Return ONLY a single valid JSON object mapping each field "key" to the exact string answer.',
    'Rules:',
    '1. Only use truthful facts from Candidate Profile. Never invent employers, degrees, certifications, or fake metrics.',
    '2. When "options" is provided, return ONE exact string copied verbatim from "options".',
    '3. For numeric questions (years of experience, notice days, salary), return a clean number or short value matching the prompt.',
    '4. For open-ended questions ("Why this company", "Tell us about..."), write 2-4 crisp first-person sentences tailored to the Job + Candidate.',
    '5. For EEO / gender / ethnicity / veteran / disability, prefer "Decline to self-identify" / "Prefer not to answer" / "No" option if listed.',
    '6. For checkboxes asking to agree/consent/acknowledge privacy terms, return "true".',
    '7. If a non-required field cannot be answered truthfully, return "".',
  ].join('\n');

  const userPrompt = JSON.stringify({
    candidate: candidateSnapshot,
    job: jobSnapshot,
    fields: fieldsPayload,
  });

  try {
    const res = await gatewayChat({
      model: process.env.WORKER_FORM_AI_MODEL?.trim() || GATEWAY_FAST_MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.2,
      maxTokens: 1800,
      timeoutMs,
    });

    const parsed = extractJsonObject(res.content);
    if (!parsed) return {};

    const out: Record<string, string> = {};
    for (const field of fields) {
      const raw = parsed[field.key];
      if (raw === undefined || raw === null) continue;
      let val = typeof raw === 'boolean' ? (raw ? 'true' : 'false') : String(raw).trim();
      if (!val) continue;

      if (field.options && field.options.length > 0) {
        const matched = matchOptionText(field.options, val);
        if (matched) val = matched;
      }
      if (field.maxLength && field.maxLength > 0 && val.length > field.maxLength) {
        val = val.slice(0, field.maxLength).trim();
      }
      out[field.key] = val;
    }

    return out;
  } catch (err: any) {
    console.warn(
      '[aiFormFillerService] agy_bridge form-fill fallback:',
      err instanceof Error ? err.message : String(err)
    );
    return {};
  }
}
