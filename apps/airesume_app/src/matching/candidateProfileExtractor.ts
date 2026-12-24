/**
 * Candidate Profile Extractor
 *
 * Extracts a structured candidate matching profile from the database.
 * Primary source: JobSearchProfile (canonical model)
 * Fallback: legacy onboardingPreferences/careerPreferences + Profile CV
 *
 * Classifies constraints as:
 * - Hard: remoteOnly, minSalary, locations (if explicitly restricted), visa
 * - Soft: targetRoles, skills, workplace preference, industry preference
 */

import { Db, ObjectId } from 'mongodb';
import { resolveRoleFamily } from '@/lib/taxonomy/roleTaxonomy';
import { masterCVFilter } from '@/lib/cv/master-cv';
import {
  deriveRemoteOnly,
  deriveWorkplacePreference,
  normalizeWorkplaceTypes,
  workplaceLabelToId,
} from '@/lib/jobs/workplace';

// ── Types ───────────────────────────────────────────────────────────────────

export interface CandidateMatchingProfile {
  userId: string;
  targetRoles: string[];
  roleFamilies: string[];           // resolved from targetRoles
  targetLocations: string[];
  remotePreference: 'remote' | 'hybrid' | 'onsite' | 'any';
  workplacePreference: 'remote' | 'hybrid' | 'onsite' | 'any';
  experienceLevel: 'entry' | 'mid' | 'senior' | 'lead' | 'executive';
  experienceYears: number;
  minSalary: number;
  salaryCurrency: string;
  skills: string[];
  needsVisaSponsorship: boolean;
  preferredIndustries: string[];
  // Hard constraints
  hardConstraints: {
    remoteOnly: boolean;
    minSalary: number;
    locations: string[];
    visaRequired: boolean;
  };
  // Soft preferences
  softPreferences: {
    preferredIndustries: string[];
    preferredCompanySizes: string[];
    preferredWorkplace: string;
  };
}

// ── Extractor ───────────────────────────────────────────────────────────────

/**
 * Extract candidate profile from database.
 * Uses JobSearchProfile as primary source, with legacy fallback.
 */
export async function extractCandidateProfile(db: Db, userId: string): Promise<CandidateMatchingProfile> {
  const usersColl = db.collection('users');
  const cvsColl = db.collection('cvs');
  // Mongoose writes JobSearchProfile to the lowercase `jobsearchprofiles` collection.
  const profilesColl = db.collection('jobsearchprofiles');

  let userObjId: ObjectId | null = null;
  try {
    userObjId = new ObjectId(userId);
  } catch {
    // string id
  }

  // ── Find user ──────────────────────────────────────────────────────────
  const queryFilters: any[] = [{ email: userId }, { id: userId }];
  if (userObjId) {
    queryFilters.push({ _id: userObjId });
  }

  const user = await usersColl.findOne({ $or: queryFilters });

  // ── Try JobSearchProfile first (canonical) ─────────────────────────────
  let profile: any = null;
  try {
    profile = await profilesColl.findOne({
      $or: [
        { userId: userId },
        { userId: String(user?._id || userId) },
        ...(userObjId ? [{ userId: userObjId }] : []),
      ],
    });
  } catch {
    // Collection might not exist
  }

  // ── Extract skills & fallback role from Profile CV ──────────────────────
  const cvSkills: string[] = [];
  const cvFallbackRoles: string[] = [];
  try {
    const ownerConditions: any[] = [{ userId: String(user?._id || userId) }, { userId: userId }];
    if (user?._id) ownerConditions.push({ userId: user._id });
    if (userObjId) ownerConditions.push({ userId: userObjId });

    const masterCv = await cvsColl.findOne(masterCVFilter({ $or: ownerConditions }));

    if (masterCv) {
      // Fallback role title from Master CV if JobSearchProfile has no targetRoles
      const cvData = masterCv.cvData || masterCv;
      const candidateTitles = [
        cvData?.basics?.label,
        cvData?.personalInfo?.jobTitle,
        cvData?.personalInfo?.title,
        cvData?.work?.[0]?.position,
        cvData?.experience?.[0]?.title,
        cvData?.experience?.[0]?.position,
      ];
      for (const t of candidateTitles) {
        if (typeof t === 'string' && t.trim().length >= 2) {
          cvFallbackRoles.push(t.trim());
          break;
        }
      }

      // Skills section — supports both unified { category, skills[] } and legacy { name, keywords[] }
      const skillsSource = masterCv.cvData?.skills || masterCv.skills || [];
      if (skillsSource && Array.isArray(skillsSource)) {
        for (const s of skillsSource) {
          if (typeof s === 'string') {
            cvSkills.push(s);
          } else if (s?.skills && Array.isArray(s.skills)) {
            // Unified format: { category, skills[] }
            cvSkills.push(...s.skills.filter((item: any) => typeof item === 'string' && item));
          } else if (s?.keywords && Array.isArray(s.keywords)) {
            // Legacy format: { name, keywords[] }
            cvSkills.push(...s.keywords.filter((item: any) => typeof item === 'string' && item));
          } else if (s?.category) {
            cvSkills.push(s.category);
          } else if (s?.name) {
            cvSkills.push(s.name);
          }
        }
      }

      // Also extract from work experience (unified cvData.work / cvData.experience and legacy masterCv.work)
      const workEntries = cvData?.work || cvData?.experience || masterCv.work || [];
      if (Array.isArray(workEntries)) {
        for (const exp of workEntries) {
          const highlights = exp?.highlights || exp?.bullets || [];
          if (Array.isArray(highlights)) {
            for (const h of highlights) {
              if (typeof h === 'string') {
                cvSkills.push(...extractTechTerms(h));
              }
            }
          }
          if (typeof exp?.summary === 'string') {
            cvSkills.push(...extractTechTerms(exp.summary));
          }
          if (typeof exp?.description === 'string') {
            cvSkills.push(...extractTechTerms(exp.description));
          }
        }
      }
    }
  } catch {
    // CV might not exist
  }

  // ── Build profile from canonical or legacy source ──────────────────────
  if (profile) {
    // Canonical JobSearchProfile — if targetRoles is empty, fall back to onboarding / CV title
    const onboardingFallback = (user as any)?.onboarding?.target_roles;
    const rawTargetRoles =
      Array.isArray(profile.targetRoles) && profile.targetRoles.length > 0
        ? profile.targetRoles
        : Array.isArray(onboardingFallback) && onboardingFallback.length > 0
          ? onboardingFallback
          : cvFallbackRoles.length > 0
            ? cvFallbackRoles
            : user?.headline
              ? [user.headline]
              : [];
    const targetRoles = rawTargetRoles.filter((r: any) => typeof r === 'string' && r.trim().length > 0);
    const roleFamilies = targetRoles
      .map((r: string) => resolveRoleFamily(r))
      .filter((f: string | null): f is string => !!f);

    // Workplace preference comes from the full `workplaceTypes` selection,
    // not just the first entry. Legacy label entries stored inside `locations`
    // are migrated into the selection and stripped from the city list.
    const workplaceTypes = normalizeWorkplaceTypes(profile.workplaceTypes);
    const rawLocations = Array.isArray(profile.locations) ? profile.locations : [];
    const targetLocations = rawLocations.filter(
      (l: string) => !workplaceLabelToId((l || '').trim())
    );
    // "Remote only" is a hard constraint when the user's selection is
    // exclusively remote — or when a legacy `remoteOnly: true` flag exists and
    // no explicit workplace selection has been made (the selection wins once
    // the user expresses one).
    const remoteOnly = deriveRemoteOnly(workplaceTypes, profile.remoteOnly === true);
    const workplacePreference = deriveWorkplacePreference(workplaceTypes);

    const profileSkills = Array.isArray(profile.skills) ? profile.skills : [];

    return {
      userId,
      targetRoles,
      roleFamilies,
      targetLocations,
      remotePreference: remoteOnly ? 'remote' : workplacePreference,
      workplacePreference,
      experienceLevel: mapExperienceLevel(profile.experienceYears),
      experienceYears: profile.experienceYears || 0,
      minSalary: profile.minSalary || 0,
      salaryCurrency: profile.salaryCurrency || 'GBP',
      skills: Array.from(new Set([...cvSkills, ...profileSkills])),
      needsVisaSponsorship: false,
      preferredIndustries: [],
      hardConstraints: {
        remoteOnly,
        minSalary: profile.minSalary || 0,
        locations: targetLocations,
        visaRequired: false,
      },
      softPreferences: {
        preferredIndustries: [],
        preferredCompanySizes: [],
        preferredWorkplace: remoteOnly ? 'remote' : workplacePreference,
      },
    };
  }

  // ── Fallback: legacy onboarding preferences on User document ────────────
  // Onboarding saves to user.onboarding.* (snake_case), not user.onboardingPreferences
  const onboarding = (user as any)?.onboarding || {};
  const autoApplyPrefs = (user as any)?.autoApplyPreferences || {};

  const targetRoles =
    (Array.isArray(onboarding.target_roles) && onboarding.target_roles.length > 0 ? onboarding.target_roles : null)
    || (Array.isArray(autoApplyPrefs.targetRoles) && autoApplyPrefs.targetRoles.length > 0 ? autoApplyPrefs.targetRoles : null)
    || (cvFallbackRoles.length > 0 ? cvFallbackRoles : null)
    || (user?.headline ? [user.headline] : ['Software Engineer']);
  const roleFamilies = targetRoles
    .map((r: string) => resolveRoleFamily(r))
    .filter((f: string | null): f is string => !!f);

  const workplaceTypes = normalizeWorkplaceTypes(
    onboarding.workplace_types || autoApplyPrefs.workplaceTypes
  );
  const remoteOnly = deriveRemoteOnly(workplaceTypes, autoApplyPrefs.remoteOnly === true);
  const workplacePreference = deriveWorkplacePreference(workplaceTypes);

  return {
    userId,
    targetRoles,
    roleFamilies,
    targetLocations: onboarding.locations || autoApplyPrefs.locations || ['Remote'],
    remotePreference: remoteOnly ? 'remote' : workplacePreference,
    workplacePreference,
    experienceLevel: (onboarding.experience_level || autoApplyPrefs.seniority || 'mid').toLowerCase(),
    experienceYears: onboarding.experience_years || autoApplyPrefs.experienceYears || 0,
    minSalary: onboarding.salary_min || autoApplyPrefs.minSalary || 0,
    salaryCurrency: onboarding.salary_currency || autoApplyPrefs.salaryCurrency || 'USD',
    skills: Array.from(new Set([...cvSkills, ...(autoApplyPrefs.skills || [])])),
    needsVisaSponsorship: onboarding.visa_required === true || autoApplyPrefs.requiresVisa === true,
    preferredIndustries: autoApplyPrefs.industries || [],
    hardConstraints: {
      remoteOnly,
      minSalary: onboarding.salary_min || autoApplyPrefs.minSalary || 0,
      locations: onboarding.locations || autoApplyPrefs.locations || [],
      visaRequired: onboarding.visa_required === true || autoApplyPrefs.requiresVisa === true,
    },
    softPreferences: {
      preferredIndustries: autoApplyPrefs.industries || [],
      preferredCompanySizes: autoApplyPrefs.companySizes || [],
      preferredWorkplace: remoteOnly ? 'remote' : workplacePreference,
    },
  };
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function mapExperienceLevel(years: number): CandidateMatchingProfile['experienceLevel'] {
  if (years <= 2) return 'entry';
  if (years <= 5) return 'mid';
  if (years <= 8) return 'senior';
  if (years <= 12) return 'lead';
  return 'executive';
}

function extractTechTerms(text: string): string[] {
  if (!text) return [];
  const knownTech = [
    'javascript', 'typescript', 'python', 'java', 'go', 'rust', 'c++', 'c#', 'ruby', 'php',
    'react', 'vue', 'angular', 'svelte', 'next.js', 'nextjs', 'node.js', 'nodejs', 'express',
    'django', 'flask', 'fastapi', 'spring', 'rails',
    'sql', 'mysql', 'postgresql', 'mongodb', 'redis', 'elasticsearch',
    'aws', 'azure', 'gcp', 'docker', 'kubernetes', 'terraform',
    'git', 'github', 'gitlab',
    'html', 'css', 'sass', 'tailwind',
    'graphql', 'rest', 'api',
    'agile', 'scrum', 'jira',
    'machine learning', 'ml', 'ai', 'tensorflow', 'pytorch',
    'linux', 'bash', 'shell',
    'ci/cd', 'jenkins', 'github actions',
  ];

  const lower = text.toLowerCase();
  return knownTech.filter((tech) => lower.includes(tech));
}
