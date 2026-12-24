import type { Db } from 'mongodb';
import { ROLE_TAXONOMY, resolveRoleFamily } from '@/lib/taxonomy/roleTaxonomy';

/**
 * Workplace and employment-type labels that must NEVER be treated as skills.
 * They belong strictly in workplace/location filters.
 */
export const NON_SKILL_WORKPLACE_TOKENS = new Set<string>([
  'remote',
  'hybrid',
  'onsite',
  'on-site',
  'on site',
  'work from home',
  'wfh',
  'worldwide',
  'global',
  'anywhere',
  'full time',
  'full-time',
  'fulltime',
  'part time',
  'part-time',
  'parttime',
  'contract',
  'contractor',
  'temporary',
  'freelance',
  'internship',
  'intern',
  'permanent',
  'visa sponsorship',
  'sponsorship',
  'relocation',
  'flexible',
  'benefits',
  'hiring',
  'urgent',
]);

export function isRealSkillToken(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (cleaned.length < 2 || cleaned.length > 48) return false;
  if (NON_SKILL_WORKPLACE_TOKENS.has(cleaned)) return false;
  return true;
}

export function cleanSkillList(rawList: unknown): string[] {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawList) {
    if (!isRealSkillToken(item)) continue;
    const trimmed = String(item).trim();
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

/**
 * Removes trailing workplace/location qualifiers from target role strings,
 * e.g. "Product (Remote)" -> "Product", "Data Analyst - Hybrid" -> "Data Analyst".
 */
export function stripWorkplaceFromRole(role: string): string {
  return String(role || '')
    .replace(/\((?:remote|hybrid|on-?site|worldwide|global)[^)]*\)/gi, '')
    .replace(/\b(?:remote|hybrid|on-?site)\b/gi, '')
    .replace(/[\s·\-–|/]+$/g, '')
    .replace(/^[\s·\-–|/]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extended canonical skill lists per role family + role title patterns.
 * Covers analytical, engineering, product, design, operations, and business roles.
 */
export const ROLE_FAMILY_EXTENDED_SKILLS: Record<string, string[]> = {
  DATA_ANALYTICS: [
    'SQL', 'Python', 'Power BI', 'Tableau', 'Excel', 'Looker', 'R', 'DAX',
    'Power Query', 'Google Analytics', 'Snowflake', 'BigQuery', 'dbt', 'ETL',
    'Pandas', 'NumPy', 'Statistics', 'A/B Testing', 'Data Visualization',
    'Data Modeling', 'PostgreSQL', 'MySQL', 'Redshift', 'Metabase', 'Qlik',
  ],
  DATA_SCIENCE: [
    'Python', 'SQL', 'R', 'Machine Learning', 'Pandas', 'NumPy', 'Scikit-learn',
    'TensorFlow', 'PyTorch', 'Statistics', 'A/B Testing', 'Feature Engineering',
    'Data Modeling', 'NLP', 'Deep Learning', 'Jupyter', 'Spark', 'Tableau',
  ],
  DATA_ENGINEERING: [
    'Python', 'SQL', 'Apache Spark', 'Kafka', 'Airflow', 'dbt', 'Snowflake',
    'Databricks', 'BigQuery', 'Redshift', 'AWS', 'ETL', 'ELT', 'Data Warehouse',
    'Docker', 'Kubernetes', 'Terraform', 'PostgreSQL', 'Scala',
  ],
  BUSINESS_ANALYST: [
    'SQL', 'Excel', 'Power BI', 'Tableau', 'JIRA', 'Confluence', 'BPMN',
    'Requirements Gathering', 'Stakeholder Management', 'Data Analysis',
    'User Stories', 'KPIs', 'Salesforce', 'SAP', 'Python',
  ],
  PRODUCT_MANAGEMENT: [
    'Product Strategy', 'Roadmapping', 'A/B Testing', 'SQL', 'Product Analytics',
    'Amplitude', 'Mixpanel', 'JIRA', 'Figma', 'User Research', 'OKRs',
    'Agile', 'Scrum', 'Go-to-Market', 'PRDs', 'Prioritization',
  ],
  SOFTWARE_ENGINEERING: [
    'TypeScript', 'JavaScript', 'Python', 'Java', 'Go', 'React', 'Node.js',
    'SQL', 'PostgreSQL', 'Docker', 'Kubernetes', 'AWS', 'Git', 'REST API',
    'GraphQL', 'CI/CD', 'Microservices', 'Redis',
  ],
  FRONTEND: [
    'React', 'TypeScript', 'JavaScript', 'Next.js', 'HTML', 'CSS', 'Tailwind CSS',
    'Vue', 'Angular', 'GraphQL', 'Webpack', 'Vite', 'Jest', 'Playwright', 'Accessibility',
  ],
  BACKEND: [
    'Node.js', 'Python', 'Java', 'Go', 'Rust', 'SQL', 'PostgreSQL', 'MongoDB',
    'Redis', 'Kafka', 'Docker', 'Kubernetes', 'AWS', 'REST API', 'gRPC', 'GraphQL',
  ],
  FULLSTACK: [
    'TypeScript', 'JavaScript', 'React', 'Next.js', 'Node.js', 'Python',
    'PostgreSQL', 'MongoDB', 'Docker', 'AWS', 'Tailwind CSS', 'REST API', 'GraphQL',
  ],
  DEVOPS: [
    'AWS', 'Azure', 'GCP', 'Kubernetes', 'Docker', 'Terraform', 'CI/CD',
    'Linux', 'Python', 'Bash', 'Prometheus', 'Grafana', 'Helm', 'Ansible',
    'GitHub Actions', 'ArgoCD',
  ],
  ML_ENGINEERING: [
    'Python', 'PyTorch', 'TensorFlow', 'Scikit-learn', 'LLM', 'RAG', 'Transformers',
    'MLflow', 'Kubeflow', 'Docker', 'Kubernetes', 'FastAPI', 'Vector Databases', 'CUDA',
  ],
  QA: [
    'Playwright', 'Cypress', 'Selenium', 'Jest', 'pytest', 'Postman',
    'Test Automation', 'CI/CD', 'API Testing', 'JIRA', 'TypeScript', 'Python',
  ],
  SECURITY: [
    'SIEM', 'OWASP', 'Penetration Testing', 'IAM', 'Zero Trust', 'SOC',
    'Vulnerability Management', 'Cloud Security', 'AWS', 'Python', 'Linux', 'Terraform',
  ],
  MOBILE: [
    'Swift', 'Kotlin', 'React Native', 'Flutter', 'iOS', 'Android', 'TypeScript',
    'Dart', 'SwiftUI', 'Jetpack Compose', 'GraphQL',
  ],
  UI_UX_DESIGN: [
    'Figma', 'Design Systems', 'User Research', 'Prototyping', 'Wireframing',
    'Usability Testing', 'Accessibility', 'Adobe XD', 'Sketch', 'Interaction Design',
  ],
  UX_DESIGN: [
    'Figma', 'User Research', 'Prototyping', 'Wireframing', 'Usability Testing',
    'Information Architecture', 'Accessibility', 'Design Systems', 'Adobe XD', 'Sketch',
  ],
  UI_DESIGN: [
    'Figma', 'Design Systems', 'Sketch', 'Adobe XD', 'Photoshop', 'Illustrator',
    'CSS', 'Typography', 'Prototyping', 'Interaction Design',
  ],
  PRODUCT_DESIGN: [
    'Figma', 'Design Systems', 'User Research', 'Prototyping', 'Wireframing',
    'Interaction Design', 'Usability Testing', 'Product Strategy', 'A/B Testing',
  ],
  DATA_PLATFORM: [
    'Spark', 'Kafka', 'Airflow', 'Snowflake', 'Databricks', 'AWS', 'Python', 'SQL', 'dbt', 'Terraform',
  ],
  ENGINEERING_MANAGEMENT: [
    'System Design', 'Architecture', 'Agile', 'Scrum', 'CI/CD', 'TypeScript', 'Python', 'AWS', 'Microservices',
  ],
  SOLUTIONS_ARCHITECT: [
    'AWS', 'Azure', 'GCP', 'System Design', 'Microservices', 'Kubernetes', 'Terraform', 'Security', 'REST API',
  ],
  SYSADMIN: [
    'Linux', 'Windows Server', 'Active Directory', 'Networking', 'Bash', 'AWS', 'VMware', 'Docker',
  ],
  DIGITAL_MARKETING: [
    'Google Ads', 'Facebook Ads', 'SEO', 'Google Analytics', 'HubSpot', 'Email Marketing', 'CRM',
  ],
  CONTENT_MARKETING: [
    'SEO', 'WordPress', 'Copywriting', 'Content Strategy', 'Google Analytics', 'Editorial',
  ],
  SEO: [
    'Google Search Console', 'Ahrefs', 'SEMrush', 'Screaming Frog', 'Google Analytics', 'Technical SEO',
  ],
  GROWTH_MARKETING: [
    'A/B Testing', 'SQL', 'Google Analytics', 'Mixpanel', 'Amplitude', 'HubSpot', 'Python',
  ],
  SALES: [
    'Salesforce', 'CRM', 'Pipeline Management', 'HubSpot', 'B2B Sales', 'Negotiation',
  ],
  ACCOUNT_EXECUTIVE: [
    'Salesforce', 'CRM', 'Enterprise Sales', 'Account Management', 'Contract Negotiation',
  ],
  CUSTOMER_SUCCESS: [
    'Salesforce', 'Intercom', 'Zendesk', 'Onboarding', 'Account Management', 'CRM',
  ],
  CUSTOMER_SUPPORT: [
    'Zendesk', 'Intercom', 'Freshdesk', 'Ticketing', 'Troubleshooting',
  ],
  OPERATIONS: [
    'Excel', 'SQL', 'Process Improvement', 'Six Sigma', 'Supply Chain', 'KPIs',
  ],
  FINANCE: [
    'Excel', 'Financial Modeling', 'SQL', 'SAP', 'Oracle', 'GAAP', 'IFRS', 'Forecasting',
  ],
  ACCOUNTING: [
    'QuickBooks', 'SAP', 'Excel', 'GAAP', 'IFRS', 'Audit', 'Tax Preparation',
  ],
  HR: [
    'HRIS', 'Workday', 'BambooHR', 'Employee Relations', 'Compliance', 'Talent Management',
  ],
  RECRUITING: [
    'LinkedIn Recruiter', 'Greenhouse', 'Lever', 'ATS', 'Boolean Search', 'Technical Recruiting',
  ],
  IT_SUPPORT: [
    'Active Directory', 'Microsoft 365', 'Windows', 'Networking', 'TCP/IP', 'DNS', 'ServiceNow',
  ],
  DESKTOP_SUPPORT: [
    'Windows', 'macOS', 'Active Directory', 'SCCM', 'Hardware Troubleshooting',
  ],
  SERVICE_DESK: [
    'ITIL', 'ServiceNow', 'JIRA Service Desk', 'Incident Management', 'Active Directory',
  ],
  NETWORK_SUPPORT: [
    'Cisco', 'Firewall', 'TCP/IP', 'DNS', 'VPN', 'MPLS', 'LAN', 'WAN',
  ],
  EMBEDDED_SYSTEMS: [
    'C', 'C++', 'Rust', 'RTOS', 'ARM', 'Linux', 'SPI', 'I2C', 'UART',
  ],
  GAME_DEVELOPMENT: [
    'Unity', 'Unreal Engine', 'C#', 'C++', 'Python', 'Graphics Programming',
  ],
  TECHNICAL_WRITER: [
    'Markdown', 'Git', 'API Documentation', 'Confluence', 'OpenAPI',
  ],
  DEVELOPER_ADVOCATE: [
    'JavaScript', 'Python', 'Technical Writing', 'Public Speaking', 'REST API',
  ],
  PROJECT_MANAGEMENT: [
    'Agile', 'Scrum', 'JIRA', 'Confluence', 'Risk Management', 'Roadmapping',
    'PMP', 'Stakeholder Management', 'Budgeting', 'Kanban', 'Asana',
  ],
};

/**
 * Curated related-skills neighborhood map: maps a canonical skill to its
 * strongest domain-adjacent skills so skill recommendations generalize smoothly.
 */
export const RELATED_SKILLS_MAP: Record<string, string[]> = {
  'data analyst': ['sql', 'python', 'power bi', 'tableau', 'excel', 'looker', 'statistics', 'a/b testing'],
  'sql': ['postgresql', 'mysql', 'snowflake', 'bigquery', 'dbt', 'power bi', 'tableau', 'python', 'excel'],
  'python': ['sql', 'pandas', 'numpy', 'scikit-learn', 'airflow', 'etl', 'power bi', 'pytorch', 'fastapi'],
  'power bi': ['sql', 'dax', 'power query', 'tableau', 'excel', 'looker', 'data visualization', 'python'],
  'tableau': ['sql', 'power bi', 'looker', 'excel', 'data visualization', 'python', 'google analytics'],
  'excel': ['sql', 'power bi', 'tableau', 'vba', 'power query', 'reporting', 'pivot tables'],
  'looker': ['sql', 'dbt', 'bigquery', 'tableau', 'power bi', 'data modeling'],
  'pandas': ['python', 'numpy', 'sql', 'jupyter', 'scikit-learn', 'etl'],
  'dbt': ['sql', 'snowflake', 'bigquery', 'airflow', 'python', 'data modeling'],
  'snowflake': ['sql', 'dbt', 'python', 'airflow', 'aws', 'etl', 'tableau'],
  'bigquery': ['sql', 'dbt', 'looker', 'python', 'gcp', 'google analytics'],
  'react': ['typescript', 'javascript', 'next.js', 'tailwind css', 'html', 'css', 'redux', 'node.js'],
  'next.js': ['react', 'typescript', 'javascript', 'tailwind css', 'node.js', 'vercel'],
  'typescript': ['javascript', 'react', 'node.js', 'next.js', 'graphql', 'postgresql'],
  'node.js': ['typescript', 'javascript', 'express', 'postgresql', 'mongodb', 'redis', 'docker', 'rest api'],
  'aws': ['docker', 'kubernetes', 'terraform', 'ci/cd', 'python', 'linux', 'iam'],
  'kubernetes': ['docker', 'aws', 'gcp', 'terraform', 'helm', 'linux', 'ci/cd'],
  'docker': ['kubernetes', 'ci/cd', 'linux', 'aws', 'terraform', 'python', 'node.js'],
  'pytorch': ['python', 'tensorflow', 'scikit-learn', 'llm', 'machine learning', 'nlp'],
  'figma': ['design systems', 'prototyping', 'user research', 'wireframing', 'accessibility'],
};

// Title keyword hints beyond strict taxonomy IDs (e.g. "Product (Remote)", "Design", "Marketing")
const ROLE_KEYWORD_SKILL_HINTS: Array<{ match: RegExp; family: string; extraSkills?: string[] }> = [
  { match: /\b(data analyst|analytics|bi analyst|business intelligence|reporting)\b/i, family: 'DATA_ANALYTICS' },
  { match: /\b(data scientist|applied scientist|quant)\b/i, family: 'DATA_SCIENCE' },
  { match: /\b(data engineer|etl|analytics engineer)\b/i, family: 'DATA_ENGINEERING' },
  { match: /\b(business analyst|functional analyst)\b/i, family: 'BUSINESS_ANALYST' },
  { match: /\b(product manager|product owner|product lead|\bproduct\b)\b/i, family: 'PRODUCT_MANAGEMENT' },
  { match: /\b(ux|ui|product designer|designer)\b/i, family: 'UI_UX_DESIGN' },
  { match: /\b(devops|sre|platform engineer|cloud|infrastructure)\b/i, family: 'DEVOPS' },
  { match: /\b(machine learning|ml engineer|ai engineer)\b/i, family: 'ML_ENGINEERING' },
  { match: /\b(frontend|front-end|react developer|ui engineer)\b/i, family: 'FRONTEND' },
  { match: /\b(backend|back-end|api engineer)\b/i, family: 'BACKEND' },
  { match: /\b(full\s*stack|software engineer|software developer|programmer)\b/i, family: 'SOFTWARE_ENGINEERING' },
  { match: /\b(qa|quality assurance|sdet|test engineer)\b/i, family: 'QA' },
  { match: /\b(security|cybersecurity|infosec|appsec)\b/i, family: 'SECURITY' },
  { match: /\b(mobile|ios|android|flutter|react native)\b/i, family: 'MOBILE' },
  { match: /\b(project manager|scrum master|delivery manager|program manager)\b/i, family: 'PROJECT_MANAGEMENT' },
];

/**
 * Canonical skill dictionary built across all role families + curated map for fast extraction
 * from job descriptions when postings omit explicit `keywords[]` / `skills[]`.
 */
const CANONICAL_SKILLS_LIST: string[] = Array.from(
  new Set([
    ...Object.values(ROLE_FAMILY_EXTENDED_SKILLS).flat(),
    ...Object.values(ROLE_TAXONOMY).flatMap((f) => f.skills || []),
  ])
);

const SKILL_MATCHERS: Array<{ skill: string; regex: RegExp }> = CANONICAL_SKILLS_LIST.map((skill) => {
  const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    skill,
    regex: new RegExp(`(?:^|[^a-z0-9+])${escaped}(?:$|[^a-z0-9+])`, 'i'),
  };
});

/**
 * Extract real, non-workplace skills from a job listing (`keywords`, `skills`, title, description).
 */
export function extractJobRealSkills(
  job: {
    skills?: unknown;
    keywords?: unknown;
    title?: string;
    normalizedTitle?: string;
    description?: string;
    descriptionText?: string;
  },
  maxCount = 5
): string[] {
  const rawCombined = [
    ...(Array.isArray(job.skills) ? job.skills : []),
    ...(Array.isArray(job.keywords) ? job.keywords : []),
  ];
  const cleaned = cleanSkillList(rawCombined);
  const seen = new Set(cleaned.map((s) => s.toLowerCase()));
  const out = [...cleaned];

  if (out.length < maxCount) {
    const body = `${job.title || job.normalizedTitle || ''} ${String(job.descriptionText || job.description || '')
      .replace(/<[^>]+>/g, ' ')
      .slice(0, 6000)}`;
    if (body.trim().length > 2) {
      for (const { skill, regex } of SKILL_MATCHERS) {
        if (seen.has(skill.toLowerCase())) continue;
        if (regex.test(body)) {
          seen.add(skill.toLowerCase());
          out.push(skill);
          if (out.length >= maxCount) break;
        }
      }
    }
  }

  return out.slice(0, maxCount);
}

// ── Dynamic DB-Backed Skills Map (30-min TTL in-memory cache) ───────────────

export interface DynamicRoleSkillsMap {
  byFamily: Map<string, string[]>;
  byTitleTerm: Map<string, string[]>;
  skillCooccurrence: Map<string, string[]>;
  builtAt: number;
}

const DB_SKILLS_TTL_MS = 30 * 60 * 1000;
let cachedDynamicMap: DynamicRoleSkillsMap | null = null;
let inFlightBuild: Promise<DynamicRoleSkillsMap> | null = null;

/**
 * Aggregates active jobs across the entire database to learn:
 * 1) Which real skills co-occur most frequently with each role family / title token
 * 2) Skill -> related co-occurring skills neighborhood
 */
export async function getDynamicRoleSkillsMap(db: Db): Promise<DynamicRoleSkillsMap> {
  if (cachedDynamicMap && Date.now() - cachedDynamicMap.builtAt < DB_SKILLS_TTL_MS) {
    return cachedDynamicMap;
  }
  if (inFlightBuild) return inFlightBuild;

  inFlightBuild = (async () => {
    const byFamilyCounts = new Map<string, Map<string, number>>();
    const byTitleTermCounts = new Map<string, Map<string, number>>();
    const cooccurCounts = new Map<string, Map<string, number>>();

    const bump = (map: Map<string, Map<string, number>>, key: string, skill: string) => {
      let inner = map.get(key);
      if (!inner) {
        inner = new Map<string, number>();
        map.set(key, inner);
      }
      inner.set(skill, (inner.get(skill) || 0) + 1);
    };

    try {
      const jobs = await db
        .collection('jobs')
        .find(
          { status: { $in: ['active', 'new'] } },
          {
            projection: {
              roleFamily: 1,
              normalizedTitle: 1,
              title: 1,
              skills: 1,
              keywords: 1,
            },
          }
        )
        .sort({ postedAt: -1 })
        .limit(8000)
        .toArray();

      for (const job of jobs as any[]) {
        const rawSkills = [
          ...(Array.isArray(job.skills) ? job.skills : []),
          ...(Array.isArray(job.keywords) ? job.keywords : []),
        ];
        const validSkills = cleanSkillList(rawSkills).map((s) => s.toLowerCase());
        if (validSkills.length === 0) continue;

        const title = String(job.normalizedTitle || job.title || '').toLowerCase();
        const family =
          (typeof job.roleFamily === 'string' && job.roleFamily.toUpperCase()) ||
          resolveRoleFamily(title) ||
          undefined;

        if (family) {
          for (const skill of validSkills) {
            bump(byFamilyCounts, family, skill);
          }
        }

        // Index meaningful multi-word and single-word role terms (e.g. "data analyst", "analyst")
        const cleanTitle = stripWorkplaceFromRole(title);
        if (cleanTitle.length >= 3) {
          const words = cleanTitle.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
          const grams = new Set<string>(words);
          for (let i = 0; i + 1 < words.length; i++) {
            grams.add(`${words[i]} ${words[i + 1]}`);
          }
          for (const term of grams) {
            for (const skill of validSkills) {
              bump(byTitleTermCounts, term, skill);
            }
          }
        }

        // Co-occurrence graph (up to first 12 skills per posting to stay fast)
        const capped = validSkills.slice(0, 12);
        for (let i = 0; i < capped.length; i++) {
          for (let j = i + 1; j < capped.length; j++) {
            bump(cooccurCounts, capped[i], capped[j]);
            bump(cooccurCounts, capped[j], capped[i]);
          }
        }
      }
    } catch (err) {
      console.warn('[roleSkillsMap] DB aggregation skipped:', err);
    }

    const toSortedMap = (source: Map<string, Map<string, number>>, limit: number) => {
      const out = new Map<string, string[]>();
      for (const [k, counts] of source.entries()) {
        const sorted = Array.from(counts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, limit)
          .map(([skill]) => skill);
        if (sorted.length > 0) out.set(k, sorted);
      }
      return out;
    };

    const built: DynamicRoleSkillsMap = {
      byFamily: toSortedMap(byFamilyCounts, 25),
      byTitleTerm: toSortedMap(byTitleTermCounts, 20),
      skillCooccurrence: toSortedMap(cooccurCounts, 12),
      builtAt: Date.now(),
    };

    cachedDynamicMap = built;
    inFlightBuild = null;
    return built;
  })();

  return inFlightBuild;
}

const CANONICAL_CASE_BY_LOWER = new Map<string, string>(
  CANONICAL_SKILLS_LIST.map((s) => [s.toLowerCase(), s])
);

/**
 * Broad cross-discipline tokens that cause excessive false positives when used in
 * MongoDB `$in` skill queries (e.g. matching "Git" or "Agile" pulls unrelated roles).
 * They remain valid for scoring in `deterministicScoring.ts`.
 */
const GENERIC_QUERY_SKILLS = new Set<string>([
  'git',
  'agile',
  'scrum',
  'jira',
  'confluence',
  'communication',
  'problem solving',
  'leadership',
  'teamwork',
  'mentoring',
  'stakeholder management',
  'prioritization',
  'reporting',
  'kpis',
  'okrs',
  'onboarding',
  'negotiation',
]);

/**
 * Filters a skill list for MongoDB `$in` filtering, keeping domain-specific skills
 * first and falling back to the cleaned list only when nothing specific exists.
 */
export function filterSpecificSkillsForQuery(skills: string[]): string[] {
  const cleaned = cleanSkillList(skills);
  const specific = cleaned.filter((s) => !GENERIC_QUERY_SKILLS.has(s.toLowerCase()));
  return specific.length > 0 ? specific : cleaned;
}

/**
 * Generates common casing variants for indexed MongoDB `$in` queries on `skills` / `keywords`
 * so lowercase tokens like `"power bi"` or `"sql"` match `"Power BI"`, `"SQL"`, `"Power Bi"`, etc.
 */
export function expandSkillCaseVariants(skills: string[], maxBaseSkills = 32): string[] {
  const out = new Set<string>();
  for (const raw of skills.slice(0, maxBaseSkills)) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    out.add(lower);
    out.add(clean);
    const canonical = CANONICAL_CASE_BY_LOWER.get(lower);
    if (canonical) out.add(canonical);
    if (lower.length <= 4) {
      out.add(lower.toUpperCase());
    }
    const titleCased = lower.replace(/\b\w/g, (ch) => ch.toUpperCase());
    out.add(titleCased);
  }
  return Array.from(out);
}

export interface TargetRoleSkillsResolution {
  /** Cleaned role strings with workplace qualifiers stripped. */
  cleanedRoles: string[];
  /** Primary skills directly tied to the user's targeting roles (taxonomy + DB). */
  directSkills: string[];
  /** Related skills (1-hop adjacent taxonomy / DB co-occurring skills). */
  relatedSkills: string[];
  /** Combined ordered list (direct first, then related). */
  allSkills: string[];
}

/**
 * Resolves the full skills & related-skills graph for a user's "Roles You're Targeting",
 * merging curated role mappings, DB-mined role skill frequencies, and skill co-occurrence.
 */
export function resolveRecommendedSkillsForTargets(
  targetRoles: string[],
  roleFamilies: string[] = [],
  dbMap?: DynamicRoleSkillsMap | null
): TargetRoleSkillsResolution {
  const cleanedRoles = Array.from(
    new Set(
      (targetRoles || [])
        .map(stripWorkplaceFromRole)
        .filter((r) => r.length >= 2)
    )
  );

  const resolvedFamilies = new Set<string>(
    (roleFamilies || []).map((f) => String(f || '').toUpperCase()).filter(Boolean)
  );

  for (const role of cleanedRoles) {
    const fam = resolveRoleFamily(role);
    if (fam) resolvedFamilies.add(fam.toUpperCase());
    for (const hint of ROLE_KEYWORD_SKILL_HINTS) {
      if (hint.match.test(role)) {
        resolvedFamilies.add(hint.family);
      }
    }
  }

  const directSet = new Set<string>();
  const relatedSet = new Set<string>();

  const addDirect = (s: string) => {
    if (!isRealSkillToken(s)) return;
    directSet.add(s.trim().toLowerCase());
  };
  const addRelated = (s: string) => {
    if (!isRealSkillToken(s)) return;
    const norm = s.trim().toLowerCase();
    if (!directSet.has(norm)) relatedSet.add(norm);
  };

  // 1. Curated taxonomy + extended skills per family
  for (const fam of resolvedFamilies) {
    for (const s of ROLE_FAMILY_EXTENDED_SKILLS[fam] || []) addDirect(s);
    const tax = ROLE_TAXONOMY[fam as keyof typeof ROLE_TAXONOMY];
    if (tax) {
      for (const s of tax.skills || []) addDirect(s);
      for (const adj of tax.adjacent || []) {
        const adjFam = resolveRoleFamily(adj);
        if (adjFam) {
          for (const s of ROLE_FAMILY_EXTENDED_SKILLS[adjFam] || []) addRelated(s);
          for (const s of ROLE_TAXONOMY[adjFam]?.skills || []) addRelated(s);
        }
      }
    }
  }

  // 2. Role keyword -> direct lookup in RELATED_SKILLS_MAP & DB aggregations
  for (const role of cleanedRoles) {
    const normRole = role.toLowerCase();
    for (const rel of RELATED_SKILLS_MAP[normRole] || []) addDirect(rel);

    if (dbMap) {
      for (const s of dbMap.byTitleTerm.get(normRole) || []) addDirect(s);
      const tokens = normRole.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
      for (const tok of tokens) {
        for (const s of dbMap.byTitleTerm.get(tok) || []) addRelated(s);
      }
    }
  }

  if (dbMap) {
    for (const fam of resolvedFamilies) {
      for (const s of dbMap.byFamily.get(fam) || []) addDirect(s);
    }
    // 1-hop co-occurring related skills from DB + curated RELATED_SKILLS_MAP
    for (const d of Array.from(directSet).slice(0, 15)) {
      for (const rel of RELATED_SKILLS_MAP[d] || []) addRelated(rel);
      for (const rel of dbMap.skillCooccurrence.get(d) || []) addRelated(rel);
    }
  } else {
    for (const d of Array.from(directSet).slice(0, 15)) {
      for (const rel of RELATED_SKILLS_MAP[d] || []) addRelated(rel);
    }
  }

  const directSkills = Array.from(directSet);
  const relatedSkills = Array.from(relatedSet);
  return {
    cleanedRoles,
    directSkills,
    relatedSkills,
    allSkills: [...directSkills, ...relatedSkills],
  };
}
