/**
 * Normalized Profile CV extraction across all stored CV data schemas:
 * - Unified schema (`cvData.basics`, `cvData.work`, `cvData.skills` with `{ category, skills[] }`)
 * - Legacy/enhancer schema (`cvData.personalInfo` / `personal`, `cvData.experience`, flat `skills`)
 * - Wrapped/nested canvas payloads (`cvData.content`, `resumeData`)
 */

export interface NormalizedProfileCvSummary {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  headline: string;
  experience: Array<{
    title: string;
    company: string;
    duration: string;
  }>;
  skills: string[];
  missingDetails: string[];
  score: number | null;
}

function firstNonEmpty(...values: unknown[]): string {
  for (const val of values) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return '';
}

function formatLocation(loc: any): string {
  if (!loc) return '';
  if (typeof loc === 'string') return loc.trim();
  if (typeof loc === 'object') {
    const parts = [loc.city, loc.region || loc.state, loc.country, loc.countryCode].filter(
      (p) => typeof p === 'string' && p.trim().length > 0
    );
    return parts.join(', ');
  }
  return '';
}

export function resolveCanonicalCvScore(cv: any): number | null {
  if (!cv) return null;
  const candidates = [
    cv.metadata?.surgeonAnalysis?.scoreReport?.overall_score,
    cv.scoreReport?.overall_score,
    cv.scoreReport?.overall,
    cv.cv_score_ats,
    cv.cv_score_master,
    cv.metadata?.cvScore,
    cv.metadata?.atsScore,
  ];

  // Prefer the first positive score so a stale default 0 doesn't mask a real score
  for (const raw of candidates) {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      return Math.round(raw);
    }
  }
  for (const raw of candidates) {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return Math.round(raw);
    }
  }
  return null;
}

export function extractNormalizedProfileCv(cv: any): NormalizedProfileCvSummary {
  if (!cv) {
    return {
      fullName: '',
      email: '',
      phone: '',
      location: '',
      headline: '',
      experience: [],
      skills: [],
      missingDetails: ['No Profile CV created yet'],
      score: null,
    };
  }

  const rootData = cv.cvData || cv.resumeData || {};
  const data =
    rootData?.content && typeof rootData.content === 'object' && !Array.isArray(rootData.content)
      ? { ...rootData.content, ...rootData }
      : rootData;

  const basics = data.basics || {};
  const personalInfo = data.personalInfo || data.personal || {};

  const combinedPersonalName = [
    personalInfo.firstName || basics.firstName,
    personalInfo.lastName || basics.lastName,
  ]
    .filter((p) => typeof p === 'string' && p.trim().length > 0)
    .join(' ');

  const fullName = firstNonEmpty(
    basics.name,
    basics.fullName,
    personalInfo.fullName,
    personalInfo.name,
    combinedPersonalName
  );
  const email = firstNonEmpty(basics.email, personalInfo.email);
  const phone = firstNonEmpty(basics.phone, personalInfo.phone);
  const location = firstNonEmpty(
    formatLocation(basics.location),
    formatLocation(personalInfo.location),
    formatLocation(personalInfo.address)
  );
  const headline = firstNonEmpty(
    basics.label,
    personalInfo.jobTitle,
    personalInfo.title,
    personalInfo.headline
  );

  // Merge work experience from unified (`work`) and legacy (`experience`) arrays
  const rawExperienceList =
    Array.isArray(data.work) && data.work.length > 0
      ? data.work
      : Array.isArray(data.experience)
        ? data.experience
        : [];

  const experience = rawExperienceList
    .filter((e: any) => e && (e.position || e.title || e.role || e.company || e.name || e.organization))
    .slice(0, 8)
    .map((e: any) => ({
      title: firstNonEmpty(e.position, e.title, e.role),
      company: firstNonEmpty(e.name, e.company, e.organization),
      duration: firstNonEmpty(
        e.duration,
        [e.startDate, e.endDate || (e.current ? 'Present' : '')].filter(Boolean).join(' - ')
      ),
    }));

  // Flatten skills across string[], `{ category, skills[] }`, and `{ name, keywords[] }`
  const rawSkills = Array.isArray(data.skills) ? data.skills : [];
  const skillSet = new Set<string>();
  for (const s of rawSkills) {
    if (typeof s === 'string' && s.trim()) {
      skillSet.add(s.trim());
    } else if (s && typeof s === 'object') {
      if (Array.isArray(s.skills)) {
        for (const item of s.skills) {
          if (typeof item === 'string' && item.trim()) skillSet.add(item.trim());
        }
      }
      if (Array.isArray(s.keywords)) {
        for (const item of s.keywords) {
          if (typeof item === 'string' && item.trim()) skillSet.add(item.trim());
        }
      }
      if (typeof s.skill === 'string' && s.skill.trim()) skillSet.add(s.skill.trim());
      if (typeof s.name === 'string' && s.name.trim() && !Array.isArray(s.keywords)) {
        skillSet.add(s.name.trim());
      }
      if (typeof s.category === 'string' && s.category.trim() && !Array.isArray(s.skills)) {
        skillSet.add(s.category.trim());
      }
    }
  }
  const skills = Array.from(skillSet).slice(0, 30);

  const missingDetails: string[] = [];
  if (!fullName) missingDetails.push('Missing candidate name');
  if (!email) missingDetails.push('Missing contact email');
  if (rawExperienceList.length === 0) missingDetails.push('No work experience entries');
  if (skills.length === 0) missingDetails.push('No skills listed');

  return {
    fullName,
    email,
    phone,
    location,
    headline,
    experience,
    skills,
    missingDetails,
    score: resolveCanonicalCvScore(cv),
  };
}
