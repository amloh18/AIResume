export type AnalysisHighlightSeverity = 'critical' | 'warning' | 'strength' | 'action' | 'info';

export interface AnalysisCanvasHighlightDetail {
  section: string;
  severity: AnalysisHighlightSeverity;
  label?: string;
  queryText?: string;
  sourceClientY?: number;
}

export const SECTION_LABELS: Record<string, string> = {
  'basics': 'Header & Contact',
  'basics.summary': 'Profile Summary',
  'experience': 'Work Experience',
  'education': 'Education',
  'skills': 'Skills',
  'projects': 'Projects',
  'certifications': 'Certifications',
  'awards': 'Awards',
  'publications': 'Publications',
  'languages': 'Languages',
  'volunteer': 'Volunteer',
  'references': 'References',
};

const VALID_SECTIONS = new Set(Object.keys(SECTION_LABELS));

/**
 * Normalizes arbitrary section labels/aliases from AI output or heuristics
 * to canonical `[data-json-section]` identifiers on the CV canvas.
 */
export function normalizeCvSectionKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (VALID_SECTIONS.has(s)) return s;

  if (s === 'summary' || s.includes('professional summary') || s.includes('profile summary') || s.includes('about')) {
    return 'basics.summary';
  }
  if (
    s === 'header' ||
    s === 'contact' ||
    s === 'personal' ||
    s.includes('personal detail') ||
    s.includes('contact info')
  ) {
    return 'basics';
  }
  if (s === 'work' || s.includes('experience') || s.includes('employment') || s.includes('career') || s.includes('role')) {
    return 'experience';
  }
  if (s.includes('education') || s.includes('degree') || s.includes('university') || s.includes('academic')) {
    return 'education';
  }
  if (s.includes('skill') || s.includes('keyword') || s.includes('competenc') || s.includes('tech stack')) {
    return 'skills';
  }
  if (s.includes('project') || s.includes('portfolio')) {
    return 'projects';
  }
  if (s.includes('certif') || s.includes('license') || s.includes('credential')) {
    return 'certifications';
  }
  if (s.includes('award') || s.includes('honor') || s.includes('recognition')) {
    return 'awards';
  }
  if (s.includes('publicat') || s.includes('paper') || s.includes('article')) {
    return 'publications';
  }
  if (s.includes('language')) {
    return 'languages';
  }
  if (s.includes('volunteer')) {
    return 'volunteer';
  }
  if (s.includes('reference')) {
    return 'references';
  }
  return null;
}

/**
 * Resolves the CV canvas section targeted by any analysis item
 * (category score, strength, gap, action, rewrite suggestion, or keyword).
 */
export function resolveCvSectionTarget(item: any, fallback = 'experience'): string {
  if (!item) return fallback;
  const explicit =
    normalizeCvSectionKey(item.target_section) ||
    normalizeCvSectionKey(item.section) ||
    normalizeCvSectionKey(item.sectionPath);
  if (explicit) return explicit;

  const text = [
    item.name,
    item.title,
    item.label,
    item.detail,
    item.reason,
    item.jd_requirement,
    item.rationale,
  ]
    .filter((v) => typeof v === 'string' && v.trim().length > 0)
    .join(' ')
    .toLowerCase();

  if (!text) return fallback;

  if (/\b(summary|headline|objective|profile statement|about me|career narrative)\b/.test(text)) {
    return 'basics.summary';
  }
  if (/\b(email|phone|linkedin|github|portfolio|location|contact detail|candidate name|header)\b/.test(text)) {
    return 'basics';
  }
  if (/\b(certificat|license|aws certified|pmp|credential)\b/.test(text)) {
    return 'certifications';
  }
  if (/\b(education|degree|university|college|bachelor|master|gpa|coursework)\b/.test(text)) {
    return 'education';
  }
  if (/\b(project|built|shipped app|github repo)\b/.test(text)) {
    return 'projects';
  }
  if (/\b(award|honor|prize)\b/.test(text)) {
    return 'awards';
  }
  if (/\b(language|fluent|bilingual|proficiency)\b/.test(text)) {
    return 'languages';
  }
  if (/\b(publication|journal|research paper)\b/.test(text)) {
    return 'publications';
  }
  if (/\b(volunteer|non-profit|community)\b/.test(text)) {
    return 'volunteer';
  }
  if (/\b(skill|keyword|ghost skill|tool|stack|framework|programming|competenc|completeness)\b/.test(text) && !/\b(bullet|role|work|quantif|action verb|impact|scope|experience)\b/.test(text)) {
    return 'skills';
  }
  if (/\b(bullet|quantif|metric|experience|role|employment|tenure|action verb|work|impact|ownership|leadership|derivation)\b/.test(text)) {
    return 'experience';
  }
  if (/\b(structure|readability|format|section|layout)\b/.test(text)) {
    return 'basics.summary';
  }

  return fallback;
}

export function getSectionDisplayLabel(sectionKey: string): string {
  return SECTION_LABELS[sectionKey] || 'CV Section';
}

export function dispatchAnalysisHighlight(detail: AnalysisCanvasHighlightDetail | null): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('analysis-highlight-hover', { detail }));
}
