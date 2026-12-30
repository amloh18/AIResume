import mongoose from 'mongoose';
import { getConnection } from '@/lib/database';
import { CV, User } from '@/models';
import { JobSearchProfileService } from '@/lib/services/jobSearchProfileService';
import { buildAutofillProfile, loadMasterCV, splitName } from '@/lib/jobs/autofillProfile';
import type { AutofillProfile } from '@/lib/jobs/autofillProfile';
import { normalizeAnswerBankArray, type AnswerBankEntry } from '@/lib/jobs/extensionAnswerBank';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_ANSWER_BANK_ENTRIES = 250;
const MAX_STRING_LENGTH = 5000;

const EXPERIENCE_LEVELS = new Set(['entry', 'mid', 'senior', 'executive']);
const WORKPLACE_TYPES = new Set(['remote', 'hybrid', 'onsite']);
const VALID_CURRENCIES = new Set(['GBP', 'USD', 'EUR', 'INR', 'INR_LPA']);

function cleanStr(value: unknown, maxLen: number = MAX_STRING_LENGTH): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.trim().slice(0, maxLen);
}

function cleanStringArray(value: unknown, maxItems: number = 50, maxLen: number = 200): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, maxLen);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

/**
 * Sanitize an answerBank payload (supports either a key/value dictionary or an
 * array of structured Q&A entries). Guards against prototype pollution and
 * unbounded payload sizes.
 */
export function sanitizeAnswerBank(input: unknown, depth: number = 0): any {
  if (input === null || input === undefined) return {};
  if (depth > 4) return undefined;

  if (typeof input === 'string') {
    return input.trim().slice(0, MAX_STRING_LENGTH);
  }
  if (typeof input === 'number' || typeof input === 'boolean') {
    return input;
  }

  if (Array.isArray(input)) {
    const sanitized: any[] = [];
    for (const item of input.slice(0, MAX_ANSWER_BANK_ENTRIES)) {
      const cleanItem = sanitizeAnswerBank(item, depth + 1);
      if (cleanItem !== undefined) sanitized.push(cleanItem);
    }
    return sanitized;
  }

  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      const cleanKey = key.trim().slice(0, 500);
      if (!cleanKey) continue;
      const cleanVal = sanitizeAnswerBank(value, depth + 1);
      if (cleanVal !== undefined) {
        out[cleanKey] = cleanVal;
        count++;
      }
      if (count >= MAX_ANSWER_BANK_ENTRIES) break;
    }
    return out;
  }

  return undefined;
}

/**
 * Merge a flat skills list back into the Master CV's `cvData.skills` while
 * preserving existing `{ category, skills[] }` groupings where possible.
 */
function mergeSkillsIntoCvFormat(existingSkills: unknown, incomingSkills: string[]): any[] {
  const incomingLower = new Map<string, string>();
  for (const s of incomingSkills) {
    incomingLower.set(s.toLowerCase(), s);
  }

  if (!Array.isArray(existingSkills) || existingSkills.length === 0) {
    return incomingSkills.length > 0 ? [{ category: 'Skills', skills: incomingSkills }] : [];
  }

  const isGrouped = existingSkills.some(
    (entry) => entry && typeof entry === 'object' && Array.isArray((entry as any).skills)
  );

  if (!isGrouped) {
    return incomingSkills;
  }

  const matchedLower = new Set<string>();
  const updatedGroups: Array<{ category: string; skills: string[] }> = [];

  for (const group of existingSkills) {
    if (!group || typeof group !== 'object') continue;
    const category = typeof (group as any).category === 'string' && (group as any).category.trim()
      ? (group as any).category.trim()
      : 'Skills';
    const rawList: unknown[] = Array.isArray((group as any).skills) ? (group as any).skills : [];
    const kept: string[] = [];
    for (const rawSkill of rawList) {
      if (typeof rawSkill !== 'string') continue;
      const canonical = incomingLower.get(rawSkill.trim().toLowerCase());
      if (canonical) {
        kept.push(canonical);
        matchedLower.add(canonical.toLowerCase());
      }
    }
    if (kept.length > 0) {
      updatedGroups.push({ category, skills: kept });
    }
  }

  const additions = incomingSkills.filter((s) => !matchedLower.has(s.toLowerCase()));
  if (additions.length > 0) {
    if (updatedGroups.length > 0) {
      updatedGroups[0].skills.push(...additions);
    } else {
      updatedGroups.push({ category: 'Skills', skills: additions });
    }
  }

  return updatedGroups;
}

function upsertCvProfileLink(profiles: any[], networkName: string, url: string | undefined): any[] {
  if (url === undefined) return profiles;
  const target = networkName.toLowerCase();
  const filtered = profiles.filter(
    (p) => typeof p?.network !== 'string' || !p.network.toLowerCase().includes(target)
  );
  if (url) {
    filtered.push({ network: networkName, url });
  }
  return filtered;
}

export interface ExtensionProfileUpdateInput {
  profile?: Partial<AutofillProfile> & Record<string, any>;
  answerBank?: unknown;
}

/**
 * Persist edits from the extension's My Account Form tab across User,
 * JobSearchProfile, and the user's Master CV (if one exists) so changes sync
 * bidirectionally with the web app.
 */
export async function saveExtensionProfileAndAnswerBank(
  userId: string,
  payload: ExtensionProfileUpdateInput
): Promise<{
  profile: AutofillProfile;
  answerBank: AnswerBankEntry[];
  user: any;
}> {
  await getConnection();

  const user = await User.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }

  const userSet: Record<string, any> = {};
  const jobSearchUpdates: Record<string, any> = {};
  const profileInput = payload.profile && typeof payload.profile === 'object' ? payload.profile : undefined;

  // ── 1. Answer Bank (accepts top-level answerBank or profile.answerBank) ─
  const rawAnswerBank = payload.answerBank !== undefined ? payload.answerBank : profileInput?.answerBank;
  if (rawAnswerBank !== undefined) {
    userSet.answerBank = normalizeAnswerBankArray(rawAnswerBank);
  }

  // ── 2. Identity, Address, Links, Headline, Preferences ────────────────────
  let fullNameForCv: string | undefined;
  let phoneForCv: string | undefined;
  let summaryForCv: string | undefined;
  let titleForCv: string | undefined;
  let websiteForCv: string | undefined;

  if (profileInput) {
    const identity = profileInput.identity && typeof profileInput.identity === 'object'
      ? profileInput.identity
      : undefined;

    if (identity) {
      let firstName = cleanStr(identity.firstName, 50);
      let lastName = cleanStr(identity.lastName, 50);
      const fullName = cleanStr(identity.fullName, 100);

      if (firstName === undefined && lastName === undefined && fullName) {
        const split = splitName(fullName);
        firstName = split.firstName;
        lastName = split.lastName;
      }

      if (firstName !== undefined && firstName.length > 0) userSet.firstName = firstName;
      if (lastName !== undefined) userSet.lastName = lastName;

      const resolvedFirst = firstName ?? user.firstName ?? '';
      const resolvedLast = lastName ?? user.lastName ?? '';
      fullNameForCv = fullName || [resolvedFirst, resolvedLast].filter(Boolean).join(' ').trim() || undefined;

      const phone = cleanStr(identity.phone, 20);
      if (phone !== undefined) {
        userSet.phone = phone;
        phoneForCv = phone;
      }

      const dob = cleanStr(identity.dateOfBirth, 40);
      if (dob !== undefined) userSet.dateOfBirth = dob;

      const gender = cleanStr(identity.gender, 50);
      if (gender !== undefined) userSet.gender = gender;

      const nationality = cleanStr(identity.nationality, 80);
      if (nationality !== undefined) userSet.nationality = nationality;
    }

    const address = profileInput.address && typeof profileInput.address === 'object'
      ? profileInput.address
      : undefined;

    if (address) {
      const line1 = cleanStr(address.line1, 200);
      const raw = cleanStr(address.raw, 100);
      const city = cleanStr(address.city, 100);
      const state = cleanStr(address.state, 100);
      const postalCode = cleanStr(address.postalCode, 30);
      const country = cleanStr(address.country, 100);
      const countryCode = cleanStr(address.countryCode, 10);

      if (line1 !== undefined) userSet.address = line1;
      if (raw !== undefined) {
        userSet.location = raw;
      } else if (city !== undefined || state !== undefined || country !== undefined) {
        const composed = [city, state, country].filter(Boolean).join(', ').slice(0, 100);
        if (composed) userSet.location = composed;
      }

      if (city !== undefined) userSet['addressDetails.city'] = city;
      if (state !== undefined) userSet['addressDetails.state'] = state;
      if (postalCode !== undefined) userSet['addressDetails.postalCode'] = postalCode;
      if (country !== undefined) userSet['addressDetails.country'] = country;
      if (countryCode !== undefined) userSet['addressDetails.countryCode'] = countryCode;
    }

    const links = profileInput.links && typeof profileInput.links === 'object'
      ? profileInput.links
      : undefined;

    if (links) {
      const linkedin = cleanStr(links.linkedin, 200);
      const github = cleanStr(links.github, 200);
      const website = cleanStr(links.website, 200);
      const portfolio = cleanStr(links.portfolio, 200);

      if (linkedin !== undefined) userSet.linkedin = linkedin;
      if (github !== undefined) userSet.github = github;
      if (website !== undefined) {
        userSet.website = website;
        websiteForCv = website;
      }
      if (portfolio !== undefined) userSet.portfolio = portfolio;
    }

    const headline = profileInput.headline && typeof profileInput.headline === 'object'
      ? profileInput.headline
      : undefined;

    if (headline) {
      const currentTitle = cleanStr(headline.currentTitle, 100);
      const currentCompany = cleanStr(headline.currentCompany, 100);
      const summary = cleanStr(headline.summary, 1000);
      const industry = cleanStr(headline.industry, 100);
      const experienceLevel = cleanStr(headline.experienceLevel, 40);

      if (currentTitle !== undefined) {
        userSet.jobTitle = currentTitle;
        titleForCv = currentTitle;
      }
      if (currentCompany !== undefined) userSet.company = currentCompany;
      if (summary !== undefined) {
        userSet.summary = summary;
        summaryForCv = summary;
      }
      if (industry !== undefined) userSet.industry = industry;
      if (experienceLevel !== undefined) {
        userSet['onboarding.experience_level'] = experienceLevel;
        if (EXPERIENCE_LEVELS.has(experienceLevel.toLowerCase())) {
          userSet.experience = experienceLevel.toLowerCase();
        }
      }
    }

    const preferences = profileInput.preferences && typeof profileInput.preferences === 'object'
      ? profileInput.preferences
      : undefined;

    if (preferences) {
      const expectedSalary = cleanStr(preferences.expectedSalary, 100);
      if (expectedSalary !== undefined) userSet['onboarding.salary_range'] = expectedSalary;

      if (typeof preferences.salaryMin === 'number' && Number.isFinite(preferences.salaryMin) && preferences.salaryMin >= 0) {
        const clampedSalary = Math.min(1_000_000, Math.round(preferences.salaryMin));
        userSet['onboarding.salary_min'] = clampedSalary;
        userSet['autoApplyPreferences.minSalary'] = clampedSalary;
        jobSearchUpdates.minSalary = clampedSalary;
      }

      const salaryCurrency = cleanStr(preferences.salaryCurrency, 10)?.toUpperCase();
      if (salaryCurrency && VALID_CURRENCIES.has(salaryCurrency)) {
        userSet['onboarding.salary_currency'] = salaryCurrency;
        userSet['autoApplyPreferences.salaryCurrency'] = salaryCurrency;
        jobSearchUpdates.salaryCurrency = salaryCurrency;
      }

      if (
        typeof preferences.noticePeriodDays === 'number' &&
        Number.isFinite(preferences.noticePeriodDays) &&
        preferences.noticePeriodDays >= 0
      ) {
        const clampedDays = Math.min(365, Math.round(preferences.noticePeriodDays));
        userSet['onboarding.max_notice_period_days'] = clampedDays;
        userSet['autoApplyPreferences.maxNoticePeriodDays'] = clampedDays;
        jobSearchUpdates.maxNoticePeriodDays = clampedDays;
      }

      if (typeof preferences.needsSponsorship === 'boolean') {
        userSet['onboarding.visa_required'] = preferences.needsSponsorship;
      }

      if (typeof preferences.willingToRelocate === 'boolean') {
        userSet['onboarding.willing_to_relocate'] = preferences.willingToRelocate;
      }

      const targetRoles = cleanStringArray(preferences.targetRoles, 20, 100);
      if (targetRoles !== undefined) {
        userSet['onboarding.target_roles'] = targetRoles;
        userSet['autoApplyPreferences.targetRoles'] = targetRoles;
        if (targetRoles.length > 0) {
          jobSearchUpdates.targetRoles = targetRoles;
        }
      }

      const rawWorkplace = cleanStringArray(preferences.workplaceTypes, 5, 30);
      if (rawWorkplace !== undefined) {
        const validWorkplace = rawWorkplace
          .map((w) => w.toLowerCase())
          .filter((w): w is 'remote' | 'hybrid' | 'onsite' => WORKPLACE_TYPES.has(w));
        userSet['onboarding.workplace_types'] = validWorkplace;
        userSet['autoApplyPreferences.workplaceTypes'] = validWorkplace;
        jobSearchUpdates.workplaceTypes = validWorkplace;
      }

      const locations = cleanStringArray(preferences.locations, 20, 100);
      if (locations !== undefined) {
        userSet['onboarding.locations'] = locations;
        userSet['autoApplyPreferences.locations'] = locations;
        jobSearchUpdates.locations = locations;
      }
    }
  }

  let updatedUser: any = user;
  if (Object.keys(userSet).length > 0) {
    updatedUser = await User.findByIdAndUpdate(
      userId,
      { $set: userSet },
      { new: true, runValidators: true }
    );
    if (updatedUser?.email) {
      global.userCache?.delete(`user_${updatedUser.email}`);
    }
  }

  // ── 3. Sync JobSearchProfile (if matching preferences were edited) ─────────
  if (Object.keys(jobSearchUpdates).length > 0 && mongoose.Types.ObjectId.isValid(userId)) {
    try {
      await JobSearchProfileService.patchProfile(userId, jobSearchUpdates);
    } catch (syncErr) {
      console.warn('[extensionProfileSync] Non-fatal JobSearchProfile sync error:', syncErr);
    }
  }

  // ── 4. Sync Master CV if one exists ───────────────────────────────────────
  if (profileInput) {
    const masterCvDoc = await loadMasterCV(userId);
    if (masterCvDoc?._id) {
      const cv = await CV.findById(masterCvDoc._id);
      if (cv) {
        const cvData = cv.cvData && typeof cv.cvData === 'object' ? { ...cv.cvData } : {};
        const basics = cvData.basics && typeof cvData.basics === 'object' ? { ...cvData.basics } : {};
        let cvModified = false;

        if (fullNameForCv !== undefined) {
          basics.name = fullNameForCv;
          cvModified = true;
        }
        if (phoneForCv !== undefined) {
          basics.phone = phoneForCv;
          cvModified = true;
        }
        if (titleForCv !== undefined) {
          basics.label = titleForCv;
          cvModified = true;
        }
        if (summaryForCv !== undefined) {
          basics.summary = summaryForCv;
          cvModified = true;
        }
        if (websiteForCv !== undefined) {
          basics.url = websiteForCv;
          cvModified = true;
        }

        if (profileInput.address && typeof profileInput.address === 'object') {
          const loc = basics.location && typeof basics.location === 'object' ? { ...basics.location } : {};
          const city = cleanStr(profileInput.address.city, 100);
          const state = cleanStr(profileInput.address.state, 100);
          const postalCode = cleanStr(profileInput.address.postalCode, 30);
          const countryCode = cleanStr(profileInput.address.countryCode, 10) ?? cleanStr(profileInput.address.country, 10);
          if (city !== undefined) { loc.city = city; cvModified = true; }
          if (state !== undefined) { loc.region = state; cvModified = true; }
          if (postalCode !== undefined) { loc.postalCode = postalCode; cvModified = true; }
          if (countryCode !== undefined) { loc.countryCode = countryCode; cvModified = true; }
          basics.location = loc;
        }

        if (profileInput.links && typeof profileInput.links === 'object') {
          let profiles = Array.isArray(basics.profiles) ? [...basics.profiles] : [];
          const linkedin = cleanStr(profileInput.links.linkedin, 200);
          const github = cleanStr(profileInput.links.github, 200);
          const portfolio = cleanStr(profileInput.links.portfolio, 200);
          if (linkedin !== undefined) { profiles = upsertCvProfileLink(profiles, 'LinkedIn', linkedin); cvModified = true; }
          if (github !== undefined) { profiles = upsertCvProfileLink(profiles, 'GitHub', github); cvModified = true; }
          if (portfolio !== undefined) { profiles = upsertCvProfileLink(profiles, 'Portfolio', portfolio); cvModified = true; }
          basics.profiles = profiles;
        }

        cvData.basics = basics;

        if (Array.isArray(profileInput.work)) {
          cvData.work = profileInput.work.slice(0, 15).map((entry: any) => ({
            name: cleanStr(entry?.company, 150) || '',
            position: cleanStr(entry?.title, 150) || '',
            location: cleanStr(entry?.location, 150) || '',
            startDate: cleanStr(entry?.startDate, 40) || '',
            endDate: entry?.current ? (cleanStr(entry?.endDate, 40) || 'Present') : (cleanStr(entry?.endDate, 40) || ''),
            summary: cleanStr(entry?.description, 3000) || '',
          })).filter((w: any) => w.name || w.position);
          cvModified = true;
        }

        if (Array.isArray(profileInput.education)) {
          cvData.education = profileInput.education.slice(0, 10).map((entry: any) => ({
            institution: cleanStr(entry?.institution, 150) || '',
            studyType: cleanStr(entry?.degree, 100) || '',
            area: cleanStr(entry?.fieldOfStudy, 150) || '',
            startDate: cleanStr(entry?.startDate, 40) || '',
            endDate: cleanStr(entry?.endDate, 40) || '',
            score: cleanStr(entry?.grade, 40) || '',
            location: cleanStr(entry?.location, 150) || '',
          })).filter((e: any) => e.institution);
          cvModified = true;
        }

        if (Array.isArray(profileInput.skills)) {
          const sanitizedSkills = cleanStringArray(profileInput.skills, 60, 100) || [];
          cvData.skills = mergeSkillsIntoCvFormat(cvData.skills, sanitizedSkills);
          cvModified = true;
        }

        if (Array.isArray(profileInput.certifications)) {
          cvData.certificates = profileInput.certifications.slice(0, 20).map((cert: any) => ({
            name: cleanStr(cert?.name, 150) || '',
            issuer: cleanStr(cert?.issuer, 150) || '',
            date: cleanStr(cert?.date, 40) || '',
          })).filter((c: any) => c.name);
          cvModified = true;
        }

        if (Array.isArray(profileInput.languages)) {
          cvData.languages = profileInput.languages.slice(0, 10).map((lang: any) => ({
            language: cleanStr(lang?.language, 80) || '',
            fluency: cleanStr(lang?.fluency, 80) || '',
          })).filter((l: any) => l.language);
          cvModified = true;
        }

        if (cvModified) {
          cv.cvData = cvData;
          cv.markModified('cvData');
          await cv.save();
        }
      }
    }
  }

  const freshProfile = await buildAutofillProfile(userId);
  const freshAnswerBank = normalizeAnswerBankArray(updatedUser?.answerBank);

  return {
    profile: freshProfile,
    answerBank: freshAnswerBank,
    user: updatedUser,
  };
}
