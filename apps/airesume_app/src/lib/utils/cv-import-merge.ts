import { UnifiedCVDataStructure } from '@/types/unified-cv-schema';

export interface MergeImportSummary {
  updatedBasics: boolean;
  addedCounts: Record<string, number>;
  amendedCounts: Record<string, number>;
  totalChanges: number;
}

export interface MergeImportResult {
  merged: UnifiedCVDataStructure;
  summary: MergeImportSummary;
}

function norm(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normKey(value: unknown): string {
  return norm(value).toLowerCase().replace(/\s+/g, ' ');
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function pickOverwrittenString(existing: unknown, incoming: unknown): { value: string; changed: boolean } {
  const inc = norm(incoming);
  const ext = norm(existing);
  if (inc.length > 0) {
    return { value: inc, changed: inc !== ext };
  }
  return { value: ext, changed: false };
}

function mergeUniqueStrings(existing: unknown, incoming: unknown): { values: string[]; added: number } {
  const baseList = Array.isArray(existing) ? existing.map(norm).filter(Boolean) : [];
  const nextList = Array.isArray(incoming) ? incoming.map(norm).filter(Boolean) : [];
  const seen = new Set(baseList.map((s) => s.toLowerCase()));
  const out = [...baseList];
  let added = 0;

  for (const item of nextList) {
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
      added++;
    }
  }

  return { values: out, added };
}

function mergeDescriptions(existing: any, incoming: any): any[] | undefined {
  const base = Array.isArray(existing) ? existing : [];
  const next = Array.isArray(incoming) ? incoming : [];
  if (base.length === 0 && next.length === 0) return undefined;
  if (base.length === 0) return next;
  if (next.length === 0) return base;

  const seen = new Set(base.map((b: any) => normKey(b?.text || b?.content || JSON.stringify(b))));
  const out = [...base];
  for (const block of next) {
    const k = normKey(block?.text || block?.content || JSON.stringify(block));
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(block);
    }
  }
  return out;
}

/**
 * Intelligently merges parsed CV data into an existing Profile CV:
 * - Single-entry / scalar sections (basics, basics.location, summary, stats):
 *   overwrites non-empty incoming fields while keeping existing fields if incoming is blank.
 * - List sections (work, volunteer, education, projects, skills, certificates,
 *   awards, publications, languages, interests, references, profiles):
 *   matches existing entries, amends missing/enriched fields & deduplicates highlights/skills,
 *   and appends genuinely new entries.
 */
export function mergeImportedCVData(
  existingRaw: Partial<UnifiedCVDataStructure> | null | undefined,
  importedRaw: Record<string, any> | null | undefined
): MergeImportResult {
  const existing = (existingRaw || {}) as any;
  const imported = (importedRaw?.cvData || importedRaw || {}) as any;

  let updatedBasics = false;
  const addedCounts: Record<string, number> = {};
  const amendedCounts: Record<string, number> = {};
  let totalChanges = 0;

  const recordAdd = (section: string, count = 1) => {
    if (count <= 0) return;
    addedCounts[section] = (addedCounts[section] || 0) + count;
    totalChanges += count;
  };

  const recordAmend = (section: string, count = 1) => {
    if (count <= 0) return;
    amendedCounts[section] = (amendedCounts[section] || 0) + count;
    totalChanges += count;
  };

  // 1. Basics & Profile Summary (single-entry -> overwrite non-empty fields)
  const extBasics = existing.basics || {};
  const impBasics = imported.basics || {};

  const scalarKeys = ['name', 'label', 'image', 'email', 'phone', 'url', 'summary'] as const;
  const mergedBasics: any = { ...extBasics };
  for (const key of scalarKeys) {
    const res = pickOverwrittenString(extBasics[key], impBasics[key]);
    mergedBasics[key] = res.value;
    if (res.changed) {
      updatedBasics = true;
      totalChanges++;
    }
  }

  const extLoc = extBasics.location || {};
  const impLoc = impBasics.location || {};
  const locKeys = ['address', 'postalCode', 'city', 'countryCode', 'region'] as const;
  const mergedLoc: any = { ...extLoc };
  for (const key of locKeys) {
    const res = pickOverwrittenString(extLoc[key], impLoc[key]);
    mergedLoc[key] = res.value;
    if (res.changed) {
      updatedBasics = true;
      totalChanges++;
    }
  }
  mergedBasics.location = mergedLoc;

  // Basics profiles
  const extProfiles: any[] = Array.isArray(extBasics.profiles) ? [...extBasics.profiles] : [];
  const impProfiles: any[] = Array.isArray(impBasics.profiles) ? impBasics.profiles : [];
  for (const impProf of impProfiles) {
    if (!impProf || (!hasText(impProf.network) && !hasText(impProf.url))) continue;
    const impNet = normKey(impProf.network);
    const impUrl = normKey(impProf.url);
    const idx = extProfiles.findIndex(
      (p) => (impNet && normKey(p?.network) === impNet) || (impUrl && normKey(p?.url) === impUrl)
    );
    if (idx === -1) {
      extProfiles.push({
        network: norm(impProf.network),
        username: norm(impProf.username),
        url: norm(impProf.url),
      });
      updatedBasics = true;
      totalChanges++;
    } else {
      const cur = { ...extProfiles[idx] };
      let changed = false;
      for (const f of ['network', 'username', 'url']) {
        if (hasText(impProf[f]) && norm(impProf[f]) !== norm(cur[f])) {
          cur[f] = norm(impProf[f]);
          changed = true;
        }
      }
      if (changed) {
        extProfiles[idx] = cur;
        updatedBasics = true;
        totalChanges++;
      }
    }
  }
  mergedBasics.profiles = extProfiles;

  // 2. Work Experience (accept work or experience alias from parser)
  const extWork: any[] = Array.isArray(existing.work) ? existing.work.map((w: any) => ({ ...w })) : [];
  const impWork: any[] = Array.isArray(imported.work)
    ? imported.work
    : Array.isArray(imported.experience)
      ? imported.experience
      : [];

  for (const iw of impWork) {
    if (!iw || (!hasText(iw.name) && !hasText(iw.company) && !hasText(iw.position))) continue;
    const iName = normKey(iw.name || iw.company);
    const iPos = normKey(iw.position || iw.title);
    const matchIdx = extWork.findIndex((ew) => {
      const eName = normKey(ew?.name || ew?.company);
      const ePos = normKey(ew?.position || ew?.title);
      if (iName && eName && iPos && ePos) return iName === eName && iPos === ePos;
      if (iName && eName && !iPos && !ePos) return iName === eName;
      return false;
    });

    if (matchIdx === -1) {
      extWork.push({
        name: norm(iw.name || iw.company),
        position: norm(iw.position || iw.title),
        url: norm(iw.url),
        startDate: norm(iw.startDate),
        endDate: norm(iw.endDate),
        summary: norm(iw.summary),
        highlights: Array.isArray(iw.highlights) ? iw.highlights.map(norm).filter(Boolean) : [],
        ...(Array.isArray(iw.descriptions) ? { descriptions: iw.descriptions } : {}),
      });
      recordAdd('work');
    } else {
      const ew = { ...extWork[matchIdx] };
      let amended = false;
      for (const f of ['url', 'startDate', 'endDate', 'summary']) {
        if (hasText(iw[f]) && !hasText(ew[f])) {
          ew[f] = norm(iw[f]);
          amended = true;
        } else if (f === 'summary' && hasText(iw.summary) && norm(iw.summary).length > norm(ew.summary).length) {
          ew.summary = norm(iw.summary);
          amended = true;
        }
      }
      const hlRes = mergeUniqueStrings(ew.highlights, iw.highlights);
      if (hlRes.added > 0) {
        ew.highlights = hlRes.values;
        amended = true;
      }
      if (Array.isArray(iw.descriptions)) {
        const mergedDesc = mergeDescriptions(ew.descriptions, iw.descriptions);
        if (mergedDesc && mergedDesc.length > (ew.descriptions?.length || 0)) {
          ew.descriptions = mergedDesc;
          amended = true;
        }
      }
      if (amended) {
        extWork[matchIdx] = ew;
        recordAmend('work');
      }
    }
  }

  // 3. Volunteer
  const extVol: any[] = Array.isArray(existing.volunteer) ? existing.volunteer.map((v: any) => ({ ...v })) : [];
  const impVol: any[] = Array.isArray(imported.volunteer) ? imported.volunteer : [];
  for (const iv of impVol) {
    if (!iv || (!hasText(iv.organization) && !hasText(iv.position))) continue;
    const iOrg = normKey(iv.organization);
    const iPos = normKey(iv.position);
    const idx = extVol.findIndex(
      (ev) => normKey(ev?.organization) === iOrg && normKey(ev?.position) === iPos
    );
    if (idx === -1) {
      extVol.push({
        organization: norm(iv.organization),
        position: norm(iv.position),
        url: norm(iv.url),
        startDate: norm(iv.startDate),
        endDate: norm(iv.endDate),
        summary: norm(iv.summary),
        highlights: Array.isArray(iv.highlights) ? iv.highlights.map(norm).filter(Boolean) : [],
        ...(Array.isArray(iv.descriptions) ? { descriptions: iv.descriptions } : {}),
      });
      recordAdd('volunteer');
    } else {
      const ev = { ...extVol[idx] };
      let amended = false;
      for (const f of ['url', 'startDate', 'endDate', 'summary']) {
        if (hasText(iv[f]) && !hasText(ev[f])) {
          ev[f] = norm(iv[f]);
          amended = true;
        }
      }
      const hlRes = mergeUniqueStrings(ev.highlights, iv.highlights);
      if (hlRes.added > 0) {
        ev.highlights = hlRes.values;
        amended = true;
      }
      if (amended) {
        extVol[idx] = ev;
        recordAmend('volunteer');
      }
    }
  }

  // 4. Education
  const extEdu: any[] = Array.isArray(existing.education) ? existing.education.map((e: any) => ({ ...e })) : [];
  const impEdu: any[] = Array.isArray(imported.education) ? imported.education : [];
  for (const ie of impEdu) {
    if (!ie || (!hasText(ie.institution) && !hasText(ie.area) && !hasText(ie.studyType))) continue;
    const iInst = normKey(ie.institution);
    const iArea = normKey(ie.area);
    const iType = normKey(ie.studyType);
    const idx = extEdu.findIndex((ee) => {
      const eInst = normKey(ee?.institution);
      if (!iInst || eInst !== iInst) return false;
      const eArea = normKey(ee?.area);
      const eType = normKey(ee?.studyType);
      return (!iArea && !iType) || eArea === iArea || eType === iType;
    });
    if (idx === -1) {
      extEdu.push({
        institution: norm(ie.institution),
        url: norm(ie.url),
        area: norm(ie.area),
        studyType: norm(ie.studyType),
        startDate: norm(ie.startDate),
        endDate: norm(ie.endDate),
        score: norm(ie.score),
        courses: Array.isArray(ie.courses) ? ie.courses.map(norm).filter(Boolean) : [],
        ...(hasText(ie.description) ? { description: norm(ie.description) } : {}),
      });
      recordAdd('education');
    } else {
      const ee = { ...extEdu[idx] };
      let amended = false;
      for (const f of ['url', 'area', 'studyType', 'startDate', 'endDate', 'score', 'description']) {
        if (hasText(ie[f]) && !hasText(ee[f])) {
          ee[f] = norm(ie[f]);
          amended = true;
        }
      }
      const cRes = mergeUniqueStrings(ee.courses, ie.courses);
      if (cRes.added > 0) {
        ee.courses = cRes.values;
        amended = true;
      }
      if (amended) {
        extEdu[idx] = ee;
        recordAmend('education');
      }
    }
  }

  // 5. Projects
  const extProj: any[] = Array.isArray(existing.projects) ? existing.projects.map((p: any) => ({ ...p })) : [];
  const impProj: any[] = Array.isArray(imported.projects) ? imported.projects : [];
  for (const ip of impProj) {
    if (!ip || !hasText(ip.name)) continue;
    const iName = normKey(ip.name);
    const idx = extProj.findIndex((ep) => normKey(ep?.name) === iName);
    if (idx === -1) {
      extProj.push({
        name: norm(ip.name),
        startDate: norm(ip.startDate),
        endDate: norm(ip.endDate),
        description: norm(ip.description),
        highlights: Array.isArray(ip.highlights) ? ip.highlights.map(norm).filter(Boolean) : [],
        keywords: Array.isArray(ip.keywords) ? ip.keywords.map(norm).filter(Boolean) : [],
        url: norm(ip.url),
        ...(Array.isArray(ip.descriptions) ? { descriptions: ip.descriptions } : {}),
      });
      recordAdd('projects');
    } else {
      const ep = { ...extProj[idx] };
      let amended = false;
      for (const f of ['startDate', 'endDate', 'description', 'url']) {
        if (hasText(ip[f]) && !hasText(ep[f])) {
          ep[f] = norm(ip[f]);
          amended = true;
        }
      }
      const hRes = mergeUniqueStrings(ep.highlights, ip.highlights);
      if (hRes.added > 0) {
        ep.highlights = hRes.values;
        amended = true;
      }
      const kRes = mergeUniqueStrings(ep.keywords, ip.keywords);
      if (kRes.added > 0) {
        ep.keywords = kRes.values;
        amended = true;
      }
      if (amended) {
        extProj[idx] = ep;
        recordAmend('projects');
      }
    }
  }

  // 6. Skills (merge by category, deduplicating skill tags)
  const extSkills: any[] = Array.isArray(existing.skills) ? existing.skills.map((s: any) => ({ ...s })) : [];
  const impSkills: any[] = Array.isArray(imported.skills) ? imported.skills : [];
  for (const is of impSkills) {
    if (!is) continue;
    const cat = norm(is.category) || 'General';
    const rawList = Array.isArray(is.skills)
      ? is.skills
      : Array.isArray(is.keywords)
        ? is.keywords
        : hasText(is.name)
          ? [is.name]
          : [];
    const cleanedSkills = rawList.map(norm).filter(Boolean);
    if (cleanedSkills.length === 0) continue;

    const idx = extSkills.findIndex((es) => normKey(es?.category) === normKey(cat));
    if (idx === -1) {
      extSkills.push({
        category: cat,
        skills: Array.from(new Set(cleanedSkills)),
        ...(Array.isArray(is.levels) ? { levels: is.levels } : {}),
        ...(typeof is.rating === 'number' ? { rating: is.rating } : {}),
      });
      recordAdd('skills', cleanedSkills.length);
    } else {
      const es = { ...extSkills[idx] };
      const sRes = mergeUniqueStrings(es.skills, cleanedSkills);
      if (sRes.added > 0) {
        es.skills = sRes.values;
        extSkills[idx] = es;
        recordAmend('skills', sRes.added);
      }
    }
  }

  // 7. Certificates (supports certificates or certifications alias)
  const extCerts: any[] = Array.isArray(existing.certificates) ? existing.certificates.map((c: any) => ({ ...c })) : [];
  const impCerts: any[] = Array.isArray(imported.certificates)
    ? imported.certificates
    : Array.isArray(imported.certifications)
      ? imported.certifications
      : [];
  for (const ic of impCerts) {
    if (!ic || !hasText(ic.name)) continue;
    const idx = extCerts.findIndex((ec) => normKey(ec?.name) === normKey(ic.name));
    if (idx === -1) {
      extCerts.push({
        name: norm(ic.name),
        date: norm(ic.date),
        issuer: norm(ic.issuer),
        url: norm(ic.url),
        description: norm(ic.description),
      });
      recordAdd('certificates');
    } else {
      const ec = { ...extCerts[idx] };
      let amended = false;
      for (const f of ['date', 'issuer', 'url', 'description']) {
        if (hasText(ic[f]) && !hasText(ec[f])) {
          ec[f] = norm(ic[f]);
          amended = true;
        }
      }
      if (amended) {
        extCerts[idx] = ec;
        recordAmend('certificates');
      }
    }
  }

  // 8. Awards
  const extAwards: any[] = Array.isArray(existing.awards) ? existing.awards.map((a: any) => ({ ...a })) : [];
  const impAwards: any[] = Array.isArray(imported.awards) ? imported.awards : [];
  for (const ia of impAwards) {
    if (!ia || !hasText(ia.title)) continue;
    const idx = extAwards.findIndex((ea) => normKey(ea?.title) === normKey(ia.title));
    if (idx === -1) {
      extAwards.push({
        title: norm(ia.title),
        date: norm(ia.date),
        awarder: norm(ia.awarder),
        summary: norm(ia.summary),
      });
      recordAdd('awards');
    } else {
      const ea = { ...extAwards[idx] };
      let amended = false;
      for (const f of ['date', 'awarder', 'summary']) {
        if (hasText(ia[f]) && !hasText(ea[f])) {
          ea[f] = norm(ia[f]);
          amended = true;
        }
      }
      if (amended) {
        extAwards[idx] = ea;
        recordAmend('awards');
      }
    }
  }

  // 9. Publications
  const extPubs: any[] = Array.isArray(existing.publications) ? existing.publications.map((p: any) => ({ ...p })) : [];
  const impPubs: any[] = Array.isArray(imported.publications) ? imported.publications : [];
  for (const ipu of impPubs) {
    if (!ipu || !hasText(ipu.name)) continue;
    const idx = extPubs.findIndex((epu) => normKey(epu?.name) === normKey(ipu.name));
    if (idx === -1) {
      extPubs.push({
        name: norm(ipu.name),
        publisher: norm(ipu.publisher),
        releaseDate: norm(ipu.releaseDate),
        url: norm(ipu.url),
        summary: norm(ipu.summary),
      });
      recordAdd('publications');
    } else {
      const epu = { ...extPubs[idx] };
      let amended = false;
      for (const f of ['publisher', 'releaseDate', 'url', 'summary']) {
        if (hasText(ipu[f]) && !hasText(epu[f])) {
          epu[f] = norm(ipu[f]);
          amended = true;
        }
      }
      if (amended) {
        extPubs[idx] = epu;
        recordAmend('publications');
      }
    }
  }

  // 10. Languages
  const extLangs: any[] = Array.isArray(existing.languages) ? existing.languages.map((l: any) => ({ ...l })) : [];
  const impLangs: any[] = Array.isArray(imported.languages) ? imported.languages : [];
  for (const il of impLangs) {
    const langName = typeof il === 'string' ? norm(il) : norm(il?.language || il?.name);
    if (!langName) continue;
    const idx = extLangs.findIndex((el) => normKey(el?.language || el?.name) === normKey(langName));
    if (idx === -1) {
      extLangs.push(
        typeof il === 'string'
          ? { language: langName, fluency: 'Intermediate' }
          : {
              language: langName,
              fluency: norm(il.fluency) || 'Intermediate',
              ...(typeof il.level === 'number' ? { level: il.level } : {}),
            }
      );
      recordAdd('languages');
    } else if (typeof il !== 'string') {
      const el = { ...extLangs[idx] };
      let amended = false;
      if (hasText(il.fluency) && !hasText(el.fluency)) {
        el.fluency = norm(il.fluency);
        amended = true;
      }
      if (typeof il.level === 'number' && typeof el.level !== 'number') {
        el.level = il.level;
        amended = true;
      }
      if (amended) {
        extLangs[idx] = el;
        recordAmend('languages');
      }
    }
  }

  // 11. Interests
  const extInts: any[] = Array.isArray(existing.interests) ? existing.interests.map((i: any) => ({ ...i })) : [];
  const impInts: any[] = Array.isArray(imported.interests) ? imported.interests : [];
  for (const ii of impInts) {
    const iName = typeof ii === 'string' ? norm(ii) : norm(ii?.name);
    if (!iName) continue;
    const idx = extInts.findIndex((ei) => normKey(ei?.name) === normKey(iName));
    if (idx === -1) {
      extInts.push(
        typeof ii === 'string'
          ? { name: iName, keywords: [] }
          : { name: iName, keywords: Array.isArray(ii.keywords) ? ii.keywords.map(norm).filter(Boolean) : [] }
      );
      recordAdd('interests');
    } else if (typeof ii !== 'string') {
      const ei = { ...extInts[idx] };
      const kwRes = mergeUniqueStrings(ei.keywords, ii.keywords);
      if (kwRes.added > 0) {
        ei.keywords = kwRes.values;
        extInts[idx] = ei;
        recordAmend('interests');
      }
    }
  }

  // 12. References
  const extRefs: any[] = Array.isArray(existing.references) ? existing.references.map((r: any) => ({ ...r })) : [];
  const impRefs: any[] = Array.isArray(imported.references) ? imported.references : [];
  for (const ir of impRefs) {
    if (!ir || !hasText(ir.name)) continue;
    const idx = extRefs.findIndex((er) => normKey(er?.name) === normKey(ir.name));
    if (idx === -1) {
      extRefs.push({ name: norm(ir.name), reference: norm(ir.reference) });
      recordAdd('references');
    } else if (hasText(ir.reference) && !hasText(extRefs[idx]?.reference)) {
      extRefs[idx] = { ...extRefs[idx], reference: norm(ir.reference) };
      recordAmend('references');
    }
  }

  // 13. Stats (single-entry overwrite non-empty)
  let mergedStats = existing.stats;
  if (imported.stats && typeof imported.stats === 'object') {
    mergedStats = {
      ...(existing.stats || {}),
      ...(hasText(imported.stats.years) ? { years: norm(imported.stats.years) } : {}),
      ...(hasText(imported.stats.projects) ? { projects: norm(imported.stats.projects) } : {}),
      ...(hasText(imported.stats.industries) ? { industries: norm(imported.stats.industries) } : {}),
    };
  }

  const merged: UnifiedCVDataStructure = {
    ...existing,
    basics: mergedBasics,
    work: extWork,
    volunteer: extVol,
    education: extEdu,
    awards: extAwards,
    certificates: extCerts,
    publications: extPubs,
    skills: extSkills,
    languages: extLangs,
    interests: extInts,
    references: extRefs,
    projects: extProj,
    ...(mergedStats ? { stats: mergedStats } : {}),
  };

  return {
    merged,
    summary: {
      updatedBasics,
      addedCounts,
      amendedCounts,
      totalChanges,
    },
  };
}

export function formatImportMergeMessage(summary: MergeImportSummary): string {
  const parts: string[] = [];
  if (summary.updatedBasics) parts.push('profile details');
  const addedEntries = Object.entries(summary.addedCounts);
  if (addedEntries.length > 0) {
    parts.push(
      addedEntries
        .map(([sec, count]) => `${count} new ${sec}`)
        .slice(0, 3)
        .join(', ')
    );
  }
  const amendedEntries = Object.entries(summary.amendedCounts);
  if (amendedEntries.length > 0 && parts.length < 3) {
    parts.push(
      amendedEntries
        .map(([sec]) => `amended ${sec}`)
        .slice(0, 2)
        .join(', ')
    );
  }
  if (parts.length === 0) {
    return 'Profile CV is already up to date with the imported document.';
  }
  return `Imported & merged into Profile CV: ${parts.join(', ')}.`;
}
