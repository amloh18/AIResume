import { callGeminiWithAllKeysFallback } from '@/lib/utils/gemini-api-fallback';
import { parseJsonObjectLoose } from '@/lib/utils/json-extract';
import { buildAutofillProfile, loadMasterCV } from '@/lib/jobs/autofillProfile';

export interface NormalizedQuestionOption {
  value: string;
  label: string;
}

export interface NormalizedExtensionQuestion {
  fieldId: string;
  label: string;
  type: string;
  required: boolean;
  options: NormalizedQuestionOption[];
  placeholder?: string;
  maxLength?: number;
  currentValue?: string;
}

export interface ExtensionJobContext {
  title?: string;
  company?: string;
  location?: string;
  description?: string;
  url?: string;
}

export interface ExtensionQuestionAnswer {
  fieldId: string;
  answer: string;
  source: 'ai';
  confidence: number;
}

const MAX_QUESTIONS_PER_REQUEST = 30;

function trimStr(value: unknown, maxLen: number = 1000): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

function normalizeOptions(rawOptions: unknown): NormalizedQuestionOption[] {
  if (!Array.isArray(rawOptions)) return [];
  const out: NormalizedQuestionOption[] = [];
  for (const opt of rawOptions.slice(0, 100)) {
    if (typeof opt === 'string') {
      const text = opt.trim().slice(0, 300);
      if (text) out.push({ value: text, label: text });
    } else if (opt && typeof opt === 'object') {
      const obj = opt as Record<string, unknown>;
      const label = trimStr(obj.label ?? obj.text ?? obj.value, 300);
      const value = trimStr(obj.value ?? obj.label ?? obj.text, 300);
      if (value || label) {
        out.push({ value: value || label, label: label || value });
      }
    }
  }
  return out;
}

/**
 * Validate and normalize incoming form questions from the extension.
 */
export function normalizeExtensionQuestions(rawQuestions: unknown): NormalizedExtensionQuestion[] {
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    return [];
  }

  const normalized: NormalizedExtensionQuestion[] = [];
  const seenIds = new Set<string>();

  for (const item of rawQuestions.slice(0, MAX_QUESTIONS_PER_REQUEST)) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const fieldId = trimStr(record.fieldId ?? record.id ?? record.name, 200);
    const label = trimStr(record.label ?? record.question ?? record.text ?? record.placeholder, 1000);
    if (!fieldId || !label || seenIds.has(fieldId)) continue;
    seenIds.add(fieldId);

    const rawMaxLen = Number(record.maxLength);
    const maxLength = Number.isFinite(rawMaxLen) && rawMaxLen > 0 ? Math.min(10000, Math.round(rawMaxLen)) : undefined;

    normalized.push({
      fieldId,
      label,
      type: trimStr(record.kind ?? record.type ?? record.fieldType, 50) || 'text',
      required: Boolean(record.required),
      options: normalizeOptions(record.options),
      placeholder: trimStr(record.placeholder, 300) || undefined,
      maxLength,
      currentValue: trimStr(record.currentValue, 1000) || undefined,
    });
  }

  return normalized;
}

export function normalizeJobContext(body: Record<string, unknown>): ExtensionJobContext {
  const nested =
    body.jobContext && typeof body.jobContext === 'object'
      ? (body.jobContext as Record<string, unknown>)
      : body.job && typeof body.job === 'object'
        ? (body.job as Record<string, unknown>)
        : {};
  return {
    title: trimStr(nested.title ?? nested.jobTitle ?? body.jobTitle ?? body.title, 200) || undefined,
    company: trimStr(nested.company ?? body.company, 200) || undefined,
    location: trimStr(nested.location ?? body.location, 200) || undefined,
    description: trimStr(nested.description ?? nested.jobDescription ?? body.jobDescription ?? body.description, 4000) || undefined,
    url: trimStr(nested.url ?? nested.jobUrl ?? body.jobUrl ?? body.url, 500) || undefined,
  };
}

function clampConfidence(raw: unknown, hasAnswer: boolean): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.round(Math.max(0, Math.min(1, raw)) * 100) / 100;
  }
  return hasAnswer ? 0.85 : 0;
}

function matchOptionValue(answer: string, options: NormalizedQuestionOption[]): string {
  if (!answer || options.length === 0) return answer;
  const exactValue = options.find((o) => o.value === answer);
  if (exactValue) return exactValue.value;

  const lower = answer.toLowerCase();
  const byValue = options.find((o) => o.value.toLowerCase() === lower);
  if (byValue) return byValue.value;

  const byLabel = options.find((o) => o.label.toLowerCase() === lower);
  if (byLabel) return byLabel.value;

  return answer;
}

/**
 * Parse and normalize the LLM JSON response into the canonical answer array.
 */
export function parseAndNormalizeAnswers(
  rawContent: string,
  questions: NormalizedExtensionQuestion[]
): ExtensionQuestionAnswer[] | null {
  const parsed = parseJsonObjectLoose<{ answers?: unknown[] }>(rawContent);
  if (!parsed || !Array.isArray(parsed.answers)) {
    return null;
  }

  const byId = new Map<string, { answer: unknown; confidence: unknown }>();
  for (const item of parsed.answers) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = trimStr(obj.fieldId ?? obj.id, 200);
    if (!id) continue;
    byId.set(id, { answer: obj.answer, confidence: obj.confidence });
  }

  return questions.map((q) => {
    const match =
      byId.get(q.fieldId) ??
      Array.from(byId.entries()).find(([k]) => k.toLowerCase() === q.fieldId.toLowerCase())?.[1];

    let answerText = '';
    if (typeof match?.answer === 'string') {
      answerText = match.answer.trim();
    } else if (typeof match?.answer === 'number' || typeof match?.answer === 'boolean') {
      answerText = String(match.answer);
    }

    if (q.options.length > 0 && answerText) {
      answerText = matchOptionValue(answerText, q.options);
    }

    if (q.maxLength && answerText.length > q.maxLength) {
      answerText = answerText.slice(0, q.maxLength).trim();
    }

    return {
      fieldId: q.fieldId,
      answer: answerText,
      source: 'ai',
      confidence: clampConfidence(match?.confidence, answerText.length > 0),
    };
  });
}

function buildPrompt(
  questions: NormalizedExtensionQuestion[],
  context: {
    profile: unknown;
    answerBank: unknown;
    projects: unknown;
    job: ExtensionJobContext;
  }
): string {
  const profileJson = JSON.stringify(context.profile).slice(0, 12_000);
  const answerBankJson = JSON.stringify(context.answerBank ?? {}).slice(0, 4_000);
  const projectsJson = Array.isArray(context.projects) && context.projects.length > 0
    ? JSON.stringify(context.projects).slice(0, 3_000)
    : '[]';
  const jobJson = JSON.stringify(context.job).slice(0, 4_500);
  const questionsJson = JSON.stringify(questions).slice(0, 8_000);

  return `You are helping a candidate accurately fill out a job application form.

### Strict Grounding Rules
1. Answer ONLY from verified facts in the Candidate Profile, Master CV Projects, and Saved Answer Bank below.
2. NEVER fabricate employment, dates, skills, certifications, degrees, metrics, work authorization, visa status, or demographic information.
3. If the candidate data does NOT contain the factual information needed to answer a question truthfully, return "" (empty string) for "answer" and set "confidence" to 0.
4. If a question provides "options", choose the single best matching option "value" verbatim.
5. Write open-ended answers in natural, concise, professional first-person voice tailored to the job context when available, respecting any "maxLength".
6. For numeric or yes/no questions, output the exact value or option rather than an explanation.

### Candidate Profile
${profileJson}

### Master CV Projects
${projectsJson}

### Saved Answer Bank
${answerBankJson}

### Target Job Context
${jobJson}

### Application Form Questions
${questionsJson}

### Required Output JSON
Return ONLY valid JSON (no markdown fences or commentary) matching:
{
  "answers": [
    {
      "fieldId": "<exact fieldId from input>",
      "answer": "<string answer or empty string if unknown>",
      "confidence": <number between 0 and 1>
    }
  ]
}`;
}

/**
 * Generate grounded AI answers for extension application form fields.
 */
export async function generateExtensionQuestionAnswers(
  userId: string,
  questions: NormalizedExtensionQuestion[],
  job: ExtensionJobContext,
  answerBank: unknown
): Promise<ExtensionQuestionAnswer[]> {
  const [profile, masterCv] = await Promise.all([
    buildAutofillProfile(userId),
    loadMasterCV(userId),
  ]);

  const projects = Array.isArray(masterCv?.cvData?.projects) ? masterCv.cvData.projects.slice(0, 8) : [];
  const prompt = buildPrompt(questions, { profile, answerBank, projects, job });

  const rawContent = await callGeminiWithAllKeysFallback(prompt, {
    userId,
    temperature: 0.2,
    maxTokens: 3000,
    responseMimeType: 'application/json',
    action: 'extension_answer_questions',
    endpoint: '/api/extension/answer-questions',
    validate: (reply) => {
      const normalized = parseAndNormalizeAnswers(reply, questions);
      if (!normalized) return 'response did not contain a valid answers array';
      return true;
    },
  });

  const answers = parseAndNormalizeAnswers(rawContent, questions);
  if (!answers) {
    throw new Error('Failed to parse AI question answers');
  }

  return answers;
}
