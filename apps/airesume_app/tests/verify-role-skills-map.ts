import assert from 'node:assert/strict';
import {
  cleanSkillList,
  stripWorkplaceFromRole,
  extractJobRealSkills,
  resolveRecommendedSkillsForTargets,
  expandSkillCaseVariants,
} from '../src/lib/jobs/roleSkillsMap';
import { buildRoleRelevanceClause } from '../src/lib/jobs/roleRelevance';
import { scoreJobForCandidate } from '../src/matching/deterministicScoring';

let passed = 0;
let failed = 0;

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function main() {
  console.log('\ncleanSkillList & extractJobRealSkills');
  const cleaned = cleanSkillList(['Remote', 'Python', 'Full-Time', 'SQL', 'Hybrid', 'Power BI']);
  check('excludes Remote/Full-Time/Hybrid from skills', !cleaned.includes('Remote') && !cleaned.includes('Full-Time') && !cleaned.includes('Hybrid'), JSON.stringify(cleaned));
  check('keeps Python, SQL, Power BI', cleaned.includes('Python') && cleaned.includes('SQL') && cleaned.includes('Power BI'), JSON.stringify(cleaned));

  const extractedFromBody = extractJobRealSkills({
    title: 'BI & Reporting Specialist',
    keywords: ['Remote', 'Full Time'],
    descriptionText: 'Looking for someone strong in Python, Power BI, SQL, Tableau, and Excel dashboards.',
  }, 5);
  check('extractJobRealSkills never outputs Remote or Full Time', !extractedFromBody.some((s) => /remote|full time/i.test(s)), JSON.stringify(extractedFromBody));
  check('extractJobRealSkills extracts real skills from description when keywords only had noise', extractedFromBody.includes('Python') && extractedFromBody.includes('Power BI') && extractedFromBody.includes('SQL'), JSON.stringify(extractedFromBody));

  console.log('\nstripWorkplaceFromRole & resolveRecommendedSkillsForTargets');
  check('strips (Remote) suffix from Product (Remote)', stripWorkplaceFromRole('Product (Remote)') === 'Product');
  const daResolution = resolveRecommendedSkillsForTargets(['Data Analyst', 'Product (Remote)']);
  check('Data Analyst resolves SQL, Python, Power BI', daResolution.directSkills.includes('sql') && daResolution.directSkills.includes('python') && daResolution.directSkills.includes('power bi'), JSON.stringify(daResolution.directSkills.slice(0, 10)));
  check('Remote is never in allSkills', !daResolution.allSkills.includes('remote'));

  const variants = expandSkillCaseVariants(['power bi', 'sql']);
  check('expandSkillCaseVariants includes canonical Power BI and SQL', variants.includes('Power BI') && variants.includes('SQL'), JSON.stringify(variants));

  const skillRelevanceClause = buildRoleRelevanceClause(['Data Analyst'], [], daResolution.allSkills);
  const jsonClause = JSON.stringify(skillRelevanceClause);
  check('buildRoleRelevanceClause with expandedSkills queries skills and keywords arrays', jsonClause.includes('"skills"') && jsonClause.includes('"keywords"') && jsonClause.includes('normalizedTitle'));

  console.log('\nSkill-backed scoring for Data Analyst target role');
  const analystProfile = {
    userId: 'u_da',
    targetRoles: ['Data Analyst'],
    roleFamilies: ['DATA_ANALYTICS'],
    skills: ['SQL', 'Python', 'Power BI'],
    targetLocations: ['Remote'],
    remotePreference: 'any',
    workplacePreference: 'any',
    experienceLevel: 'mid',
    hardConstraints: { remoteOnly: false, minSalary: 0, locations: [], visaRequired: false },
    softPreferences: { preferredIndustries: [], preferredCompanySizes: [], preferredWorkplace: 'any' },
  };
  const variantTitlePosting = {
    title: 'BI & Reporting Specialist',
    normalizedTitle: 'bi & reporting specialist',
    skills: ['Remote', 'SQL', 'Python', 'Power BI', 'Tableau'],
    seniority: 'mid',
    location: { city: '', country: 'Global', remote: true },
    description: 'Build automated dashboards with Power BI, Python, SQL and Tableau.',
  };
  const scored = scoreJobForCandidate(variantTitlePosting, analystProfile, daResolution);
  check('BI Specialist with SQL/Python/Power BI scores high for Data Analyst (>= 65)', scored.score >= 65, `score=${scored.score} role=${scored.breakdown.roleAlignment} skills=${scored.breakdown.skills}`);
  check('Skill-backed role alignment lifts role points (>= 19)', scored.breakdown.roleAlignment >= 19, `roleAlignment=${scored.breakdown.roleAlignment}`);

  assert.equal(failed, 0, `${failed} check(s) failed`);
  console.log(`\n${passed} passed, ${failed} failed`);
}

main();
