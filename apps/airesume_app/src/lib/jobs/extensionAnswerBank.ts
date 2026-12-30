import mongoose from 'mongoose';
import { getConnection } from '@/lib/database';
import { JobApplication, User } from '@/models';
import { mixedIdFilter } from '@/lib/utils/mixed-id';

export type AnswerBankSource = 'manual' | 'ai' | 'auto_apply' | 'copied';

export interface AnswerBankEntry {
  id?: string;
  question: string;
  answer: string;
  category?: string;
  source?: AnswerBankSource;
  applicationId?: string;
  jobTitle?: string;
  company?: string;
  copiedAt?: string;
  updatedAt?: string;
}

export interface ScreeningAnswerRecord {
  id?: string;
  question: string;
  answer: string;
  source: AnswerBankSource;
  confidence?: number;
  copiedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_ENTRIES = 250;
const MAX_QUESTION_LEN = 1000;
const MAX_ANSWER_LEN = 5000;
const VALID_SOURCES = new Set<AnswerBankSource>(['manual', 'ai', 'auto_apply', 'copied']);

function trimStr(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

function normalizeSource(value: unknown, fallback: AnswerBankSource = 'manual'): AnswerBankSource {
  if (typeof value === 'string' && VALID_SOURCES.has(value as AnswerBankSource)) {
    return value as AnswerBankSource;
  }
  return fallback;
}

/**
 * Normalize an answerBank value (either an array of Q&A items or a legacy
 * `{ [question]: answer }` dictionary) into the canonical array shape:
 * `Array<{ question, answer, ... }>`.
 */
export function normalizeAnswerBankArray(input: unknown): AnswerBankEntry[] {
  if (!input || typeof input !== 'object') return [];

  const result: AnswerBankEntry[] = [];
  const seen = new Map<string, number>();

  const pushEntry = (raw: AnswerBankEntry) => {
    const question = trimStr(raw.question, MAX_QUESTION_LEN);
    const answer = trimStr(raw.answer, MAX_ANSWER_LEN);
    if (!question) return;
    const key = question.toLowerCase();
    const entry: AnswerBankEntry = {
      ...(raw.id ? { id: trimStr(raw.id, 120) } : {}),
      question,
      answer,
      ...(raw.category ? { category: trimStr(raw.category, 80) } : {}),
      ...(raw.source ? { source: normalizeSource(raw.source) } : {}),
      ...(raw.applicationId ? { applicationId: trimStr(raw.applicationId, 80) } : {}),
      ...(raw.jobTitle ? { jobTitle: trimStr(raw.jobTitle, 150) } : {}),
      ...(raw.company ? { company: trimStr(raw.company, 150) } : {}),
      ...(raw.copiedAt ? { copiedAt: trimStr(raw.copiedAt, 50) } : {}),
      ...(raw.updatedAt ? { updatedAt: trimStr(raw.updatedAt, 50) } : {}),
    };

    const existingIdx = seen.get(key);
    if (existingIdx !== undefined) {
      result[existingIdx] = { ...result[existingIdx], ...entry };
    } else if (result.length < MAX_ENTRIES) {
      seen.set(key, result.length);
      result.push(entry);
    }
  };

  if (Array.isArray(input)) {
    for (const item of input) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const question = trimStr(obj.question ?? obj.q ?? obj.label, MAX_QUESTION_LEN);
      const rawAns = obj.answer ?? obj.a ?? obj.value;
      const answer =
        typeof rawAns === 'string'
          ? rawAns
          : typeof rawAns === 'number' || typeof rawAns === 'boolean'
            ? String(rawAns)
            : '';
      if (!question) continue;
      pushEntry({
        id: typeof obj.id === 'string' ? obj.id : undefined,
        question,
        answer,
        category: typeof obj.category === 'string' ? obj.category : undefined,
        source: typeof obj.source === 'string' ? normalizeSource(obj.source) : undefined,
        applicationId: typeof obj.applicationId === 'string' ? obj.applicationId : undefined,
        jobTitle: typeof obj.jobTitle === 'string' ? obj.jobTitle : undefined,
        company: typeof obj.company === 'string' ? obj.company : undefined,
        copiedAt: typeof obj.copiedAt === 'string' ? obj.copiedAt : undefined,
        updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
      });
    }
    return result;
  }

  // Legacy dictionary shape: { "Are you authorized to work?": "Yes" }
  for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const question = trimStr(key, MAX_QUESTION_LEN);
    if (!question) continue;
    const answer =
      typeof val === 'string'
        ? val
        : typeof val === 'number' || typeof val === 'boolean'
          ? String(val)
          : '';
    pushEntry({ question, answer, source: 'manual' });
  }

  return result;
}

/**
 * Upsert incoming Q&A entries into an existing Answer Bank array without
 * dropping unrelated entries. Entries with empty answers are skipped unless
 * explicitly allowed.
 */
export function mergeAnswerBankEntries(
  existingRaw: unknown,
  incoming: AnswerBankEntry[],
  options?: { allowEmptyAnswer?: boolean }
): AnswerBankEntry[] {
  const existing = normalizeAnswerBankArray(existingRaw);
  const byQuestion = new Map<string, AnswerBankEntry>();
  for (const item of existing) {
    byQuestion.set(item.question.toLowerCase(), item);
  }

  const nowIso = new Date().toISOString();
  for (const raw of incoming) {
    const question = trimStr(raw.question, MAX_QUESTION_LEN);
    const answer = trimStr(raw.answer, MAX_ANSWER_LEN);
    if (!question) continue;
    if (!answer && !options?.allowEmptyAnswer) continue;

    const key = question.toLowerCase();
    const prev = byQuestion.get(key);
    byQuestion.set(key, {
      ...prev,
      ...raw,
      question,
      answer,
      source: normalizeSource(raw.source, prev?.source || 'manual'),
      updatedAt: raw.updatedAt || nowIso,
    });
  }

  return Array.from(byQuestion.values()).slice(0, MAX_ENTRIES);
}

/**
 * Merge screening answers for a single JobApplication, deduplicating by
 * lowercase question while preserving existing copied/generated metadata.
 */
export function mergeScreeningAnswerRecords(
  existingRaw: unknown,
  incoming: Array<{
    id?: string;
    question: string;
    answer: string;
    source?: AnswerBankSource;
    confidence?: number;
    copiedAt?: Date | string;
  }>,
  defaultSource: AnswerBankSource = 'auto_apply'
): ScreeningAnswerRecord[] {
  const now = new Date();
  const byQuestion = new Map<string, ScreeningAnswerRecord>();

  if (Array.isArray(existingRaw)) {
    for (const item of existingRaw) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const question = trimStr(obj.question, MAX_QUESTION_LEN);
      if (!question) continue;
      byQuestion.set(question.toLowerCase(), {
        id: typeof obj.id === 'string' ? obj.id : undefined,
        question,
        answer: trimStr(obj.answer, MAX_ANSWER_LEN),
        source: normalizeSource(obj.source, defaultSource),
        confidence: typeof obj.confidence === 'number' ? obj.confidence : undefined,
        copiedAt: obj.copiedAt ? new Date(String(obj.copiedAt)) : undefined,
        createdAt: obj.createdAt ? new Date(String(obj.createdAt)) : now,
        updatedAt: obj.updatedAt ? new Date(String(obj.updatedAt)) : now,
      });
    }
  }

  for (const item of incoming) {
    const question = trimStr(item.question, MAX_QUESTION_LEN);
    const answer = trimStr(item.answer, MAX_ANSWER_LEN);
    if (!question || !answer) continue;
    const key = question.toLowerCase();
    const prev = byQuestion.get(key);
    const source = normalizeSource(item.source, defaultSource);
    const copiedAt = item.copiedAt
      ? new Date(item.copiedAt)
      : source === 'copied'
        ? now
        : prev?.copiedAt;

    byQuestion.set(key, {
      id: item.id ? trimStr(item.id, 120) : prev?.id,
      question,
      answer,
      source,
      confidence: typeof item.confidence === 'number' ? item.confidence : prev?.confidence,
      ...(copiedAt ? { copiedAt } : {}),
      createdAt: prev?.createdAt || now,
      updatedAt: now,
    });
  }

  return Array.from(byQuestion.values()).slice(0, 100);
}

/**
 * Persist generated or copied question-answers to both the matching
 * JobApplication (`screeningAnswers`) and the user's reusable `User.answerBank`.
 */
export async function persistQuestionAnswers(params: {
  userId: string;
  entries: Array<{
    id?: string;
    question: string;
    answer: string;
    source?: AnswerBankSource;
    confidence?: number;
    copiedAt?: Date | string;
  }>;
  source?: AnswerBankSource;
  applicationId?: string;
  jobId?: string;
  jobUrl?: string;
  jobTitle?: string;
  company?: string;
  saveToUserBank?: boolean;
}): Promise<{
  applicationId?: string;
  screeningAnswers: ScreeningAnswerRecord[];
}> {
  const defaultSource = params.source || 'auto_apply';
  const validEntries = params.entries.filter(
    (e) => trimStr(e.question, MAX_QUESTION_LEN) && trimStr(e.answer, MAX_ANSWER_LEN)
  );
  if (validEntries.length === 0) {
    return { applicationId: params.applicationId, screeningAnswers: [] };
  }

  await getConnection();
  const userFilter = mixedIdFilter(params.userId);

  // 1. Find matching JobApplication if any identifier is available
  let jobApp: any = null;
  if (params.applicationId && mongoose.Types.ObjectId.isValid(params.applicationId)) {
    jobApp = await JobApplication.findOne({
      _id: new mongoose.Types.ObjectId(params.applicationId),
      userId: userFilter,
    });
  }
  if (!jobApp && params.jobId) {
    if (mongoose.Types.ObjectId.isValid(params.jobId)) {
      jobApp = await JobApplication.findOne({
        _id: new mongoose.Types.ObjectId(params.jobId),
        userId: userFilter,
      });
    }
    if (!jobApp) {
      jobApp = await JobApplication.findOne({
        jobId: params.jobId,
        userId: userFilter,
      });
    }
  }
  if (!jobApp && params.jobUrl) {
    jobApp = await JobApplication.findOne({
      jobUrl: params.jobUrl.trim(),
      userId: userFilter,
    });
  }
  if (!jobApp && params.company && params.jobTitle) {
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    jobApp = await JobApplication.findOne({
      userId: userFilter,
      company: { $regex: new RegExp(`^${esc(params.company.trim())}$`, 'i') },
      jobTitle: { $regex: new RegExp(`^${esc(params.jobTitle.trim())}$`, 'i') },
    });
  }

  let savedScreeningAnswers: ScreeningAnswerRecord[] = [];
  if (jobApp) {
    savedScreeningAnswers = mergeScreeningAnswerRecords(
      jobApp.screeningAnswers,
      validEntries,
      defaultSource
    );
    await JobApplication.updateOne(
      { _id: jobApp._id },
      { $set: { screeningAnswers: savedScreeningAnswers } }
    );
  }

  // 2. Sync to User.answerBank
  if (params.saveToUserBank !== false) {
    const user = await User.findById(params.userId).select('answerBank email').lean<any>();
    if (user) {
      const mergedBank = mergeAnswerBankEntries(
        user.answerBank,
        validEntries.map((e) => ({
          id: e.id,
          question: e.question,
          answer: e.answer,
          source: e.source || defaultSource,
          applicationId: jobApp ? String(jobApp._id) : params.applicationId,
          jobTitle: params.jobTitle || jobApp?.jobTitle,
          company: params.company || jobApp?.company,
          copiedAt: e.copiedAt ? new Date(e.copiedAt).toISOString() : undefined,
        }))
      );
      await User.findByIdAndUpdate(params.userId, { $set: { answerBank: mergedBank } });
      if (user.email) {
        global.userCache?.delete(`user_${user.email}`);
      }
    }
  }

  return {
    applicationId: jobApp ? String(jobApp._id) : undefined,
    screeningAnswers: savedScreeningAnswers,
  };
}
