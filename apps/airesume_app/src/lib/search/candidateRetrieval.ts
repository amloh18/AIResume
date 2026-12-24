/**
 * Candidate Retrieval
 *
 * Multi-stage, tiered candidate retrieval from the jobs collection.
 * Replaces the single-pool retrieval with a progressive broadening strategy:
 *
 *   Layer 1: Exact title/text match (MongoDB $text index / Title Regex)
 *   Layer 2: Role family match (roleFamily index)
 *   Layer 3: Synonym/related role expansion
 *   Layer 4: Skill-based matching
 *   Layer 5: Bounded semantic fallback
 *   Layer 6: Adjacent opportunities (only when very few results)
 *
 * Each layer assigns a MatchTier that is used downstream for
 * result grouping and display.
 */

import { getDb } from '@/lib/db';
import { ObjectId } from 'mongodb';
import { NormalizedQuery, normalizeQuery } from '@/lib/search/queryNormalizer';
import { ROLE_TAXONOMY, resolveRoleFamily, getRelatedFamilies } from '@/lib/taxonomy/roleTaxonomy';
import { COUNTRIES_LIST } from '@/lib/config/job-constants';
import { extractJobRealSkills } from '@/lib/jobs/roleSkillsMap';

// ── Types ───────────────────────────────────────────────────────────────────

export type MatchTier = 'EXACT' | 'CLOSE' | 'RELATED' | 'ADJACENT';

export interface RetrievedCandidate {
  _id: string;
  title: string;
  normalizedTitle: string;
  company: string;
  companyLogo?: string;
  location: string;
  remote: boolean;
  country: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  source: string;
  atsType: string;
  applyUrl: string;
  postedDate?: Date | string;
  description?: string;
  keywords: string[];
  matchTier: MatchTier;
  roleFamily?: string;
  seniority?: string;
}

export interface TieredCandidates {
  exact: RetrievedCandidate[];
  close: RetrievedCandidate[];
  related: RetrievedCandidate[];
  adjacent: RetrievedCandidate[];
  totalCandidates: number;
  searchMeta: {
    query: NormalizedQuery;
    tiersUsed: string[];
    fallbackTriggered: boolean;
    totalInDatabase: number;
  };
}

export interface RetrievalOptions {
  limit: number;
  offset?: number;
  countryFilter?: string[];
  remoteOnly?: boolean;
  excludeJobIds?: Set<string>;
}

// ── Helpers for Filtering ───────────────────────────────────────────────────

// Macro-region / continent expansions so selecting "Europe", "Asia", etc.
// matches jobs stored under member countries in MongoDB.
const REGION_COUNTRY_EXPANSIONS: Record<string, string[]> = {
  EUROPE: ['GB', 'DE', 'NL', 'IE', 'CH', 'FR', 'SE', 'PL', 'ES', 'IT', 'PT', 'BE', 'AT', 'DK', 'NO', 'FI', 'CZ', 'RO', 'UA'],
  EU: ['GB', 'DE', 'NL', 'IE', 'CH', 'FR', 'SE', 'PL', 'ES', 'IT', 'PT', 'BE', 'AT', 'DK', 'NO', 'FI', 'CZ', 'RO', 'UA'],
  ASIA: ['IN', 'CN', 'SG', 'JP', 'KR', 'PH', 'ID', 'MY', 'TH', 'VN', 'TW', 'HK'],
  APAC: ['IN', 'CN', 'SG', 'JP', 'KR', 'AU', 'NZ', 'PH', 'ID', 'MY', 'TH', 'VN', 'TW', 'HK'],
  'ASIA-PACIFIC': ['IN', 'CN', 'SG', 'JP', 'KR', 'AU', 'NZ', 'PH', 'ID', 'MY', 'TH', 'VN', 'TW', 'HK'],
  'NORTH AMERICA': ['US', 'CA', 'MX'],
  NA: ['US', 'CA', 'MX'],
  'LATIN AMERICA': ['BR', 'MX', 'AR', 'CO', 'CL', 'PE'],
  LATAM: ['BR', 'MX', 'AR', 'CO', 'CL', 'PE'],
  'SOUTH AMERICA': ['BR', 'AR', 'CO', 'CL', 'PE'],
  'MIDDLE EAST & AFRICA': ['AE', 'ZA', 'SA', 'IL', 'QA', 'EG', 'NG', 'KE'],
  MEA: ['AE', 'ZA', 'SA', 'IL', 'QA', 'EG', 'NG', 'KE'],
};

const COUNTRY_ALIASES_BY_CODE: Record<string, { codes: string[]; names: string[]; cities: string[] }> = {
  IN: {
    codes: ['IN', 'IND'],
    names: ['India', 'Bharat'],
    cities: ['Bengaluru', 'Bangalore', 'Delhi', 'New Delhi', 'Mumbai', 'Hyderabad', 'Pune', 'Chennai', 'Noida', 'Gurgaon', 'Gurugram', 'Kolkata', 'Ahmedabad', 'Jaipur', 'Kochi'],
  },
  US: {
    codes: ['US', 'USA'],
    names: ['United States', 'United States of America', 'USA', 'U.S.', 'U.S.A.'],
    cities: ['San Francisco', 'New York', 'Seattle', 'Austin', 'Boston', 'Chicago', 'Los Angeles', 'Denver', 'Atlanta', 'Dallas', 'Miami', 'San Diego', 'San Jose', 'Washington'],
  },
  GB: {
    codes: ['GB', 'UK', 'GBR'],
    names: ['United Kingdom', 'UK', 'Great Britain', 'England', 'Scotland', 'Wales', 'Northern Ireland'],
    cities: ['London', 'Manchester', 'Birmingham', 'Edinburgh', 'Bristol', 'Cambridge', 'Oxford', 'Leeds', 'Glasgow', 'Belfast'],
  },
  DE: {
    codes: ['DE', 'DEU'],
    names: ['Germany', 'Deutschland'],
    cities: ['Berlin', 'Munich', 'München', 'Frankfurt', 'Hamburg', 'Cologne', 'Stuttgart', 'Düsseldorf'],
  },
  CA: {
    codes: ['CA', 'CAN'],
    names: ['Canada'],
    cities: ['Toronto', 'Vancouver', 'Montreal', 'Montréal', 'Ottawa', 'Calgary', 'Waterloo'],
  },
  SG: {
    codes: ['SG', 'SGP'],
    names: ['Singapore'],
    cities: ['Singapore'],
  },
  AU: {
    codes: ['AU', 'AUS'],
    names: ['Australia'],
    cities: ['Sydney', 'Melbourne', 'Brisbane', 'Perth', 'Adelaide', 'Canberra'],
  },
  AE: {
    codes: ['AE', 'UAE', 'ARE'],
    names: ['United Arab Emirates', 'UAE'],
    cities: ['Dubai', 'Abu Dhabi', 'Sharjah'],
  },
  CN: {
    codes: ['CN', 'CHN', 'HK'],
    names: ['China', 'Hong Kong'],
    cities: ['Beijing', 'Shanghai', 'Shenzhen', 'Guangzhou', 'Hangzhou', 'Hong Kong'],
  },
  NL: {
    codes: ['NL', 'NLD'],
    names: ['Netherlands', 'The Netherlands', 'Holland'],
    cities: ['Amsterdam', 'Rotterdam', 'Utrecht', 'Eindhoven', 'The Hague'],
  },
  IE: {
    codes: ['IE', 'IRL'],
    names: ['Ireland'],
    cities: ['Dublin', 'Cork', 'Galway', 'Limerick'],
  },
  CH: {
    codes: ['CH', 'CHE'],
    names: ['Switzerland', 'Schweiz', 'Suisse'],
    cities: ['Zurich', 'Zürich', 'Geneva', 'Genève', 'Basel', 'Bern', 'Lausanne'],
  },
  FR: {
    codes: ['FR', 'FRA'],
    names: ['France'],
    cities: ['Paris', 'Lyon', 'Marseille', 'Toulouse', 'Nice', 'Nantes', 'Bordeaux'],
  },
  SE: {
    codes: ['SE', 'SWE'],
    names: ['Sweden'],
    cities: ['Stockholm', 'Gothenburg', 'Göteborg', 'Malmö'],
  },
  PL: {
    codes: ['PL', 'POL'],
    names: ['Poland'],
    cities: ['Warsaw', 'Warszawa', 'Krakow', 'Kraków', 'Wroclaw', 'Wrocław', 'Gdansk', 'Poznan'],
  },
  ES: {
    codes: ['ES', 'ESP'],
    names: ['Spain', 'España'],
    cities: ['Madrid', 'Barcelona', 'Valencia', 'Seville', 'Málaga'],
  },
  JP: {
    codes: ['JP', 'JPN'],
    names: ['Japan'],
    cities: ['Tokyo', 'Osaka', 'Yokohama', 'Kyoto', 'Fukuoka'],
  },
  KR: {
    codes: ['KR', 'KOR'],
    names: ['South Korea', 'Korea', 'Republic of Korea'],
    cities: ['Seoul', 'Busan', 'Pangyo', 'Incheon'],
  },
  BR: {
    codes: ['BR', 'BRA'],
    names: ['Brazil', 'Brasil'],
    cities: ['Sao Paulo', 'São Paulo', 'Rio de Janeiro', 'Belo Horizonte', 'Curitiba'],
  },
  ZA: {
    codes: ['ZA', 'ZAF'],
    names: ['South Africa'],
    cities: ['Cape Town', 'Johannesburg', 'Pretoria', 'Durban'],
  },
  NZ: {
    codes: ['NZ', 'NZL'],
    names: ['New Zealand'],
    cities: ['Auckland', 'Wellington', 'Christchurch'],
  },
  PH: { codes: ['PH', 'PHL'], names: ['Philippines'], cities: ['Manila', 'Makati', 'Cebu'] },
  MX: { codes: ['MX', 'MEX'], names: ['Mexico', 'México'], cities: ['Mexico City', 'Guadalajara', 'Monterrey'] },
  IT: { codes: ['IT', 'ITA'], names: ['Italy', 'Italia'], cities: ['Milan', 'Rome', 'Turin'] },
  PT: { codes: ['PT', 'PRT'], names: ['Portugal'], cities: ['Lisbon', 'Porto'] },
  BE: { codes: ['BE', 'BEL'], names: ['Belgium'], cities: ['Brussels', 'Antwerp', 'Ghent'] },
  AT: { codes: ['AT', 'AUT'], names: ['Austria'], cities: ['Vienna', 'Wien', 'Graz'] },
  DK: { codes: ['DK', 'DNK'], names: ['Denmark'], cities: ['Copenhagen', 'Aarhus'] },
  NO: { codes: ['NO', 'NOR'], names: ['Norway'], cities: ['Oslo', 'Bergen'] },
  FI: { codes: ['FI', 'FIN'], names: ['Finland'], cities: ['Helsinki', 'Espoo', 'Tampere'] },
  CZ: { codes: ['CZ', 'CZE'], names: ['Czech Republic', 'Czechia'], cities: ['Prague', 'Brno'] },
  RO: { codes: ['RO', 'ROU'], names: ['Romania'], cities: ['Bucharest', 'Cluj'] },
  UA: { codes: ['UA', 'UKR'], names: ['Ukraine'], cities: ['Kyiv', 'Lviv'] },
  SA: { codes: ['SA', 'SAU'], names: ['Saudi Arabia'], cities: ['Riyadh', 'Jeddah'] },
  IL: { codes: ['IL', 'ISR'], names: ['Israel'], cities: ['Tel Aviv', 'Jerusalem', 'Haifa'] },
  QA: { codes: ['QA', 'QAT'], names: ['Qatar'], cities: ['Doha'] },
  EG: { codes: ['EG', 'EGY'], names: ['Egypt'], cities: ['Cairo', 'Alexandria'] },
  NG: { codes: ['NG', 'NGA'], names: ['Nigeria'], cities: ['Lagos', 'Abuja'] },
  KE: { codes: ['KE', 'KEN'], names: ['Kenya'], cities: ['Nairobi'] },
  AR: { codes: ['AR', 'ARG'], names: ['Argentina'], cities: ['Buenos Aires'] },
  CO: { codes: ['CO', 'COL'], names: ['Colombia'], cities: ['Bogotá', 'Bogota', 'Medellín'] },
  CL: { codes: ['CL', 'CHL'], names: ['Chile'], cities: ['Santiago'] },
  PE: { codes: ['PE', 'PER'], names: ['Peru'], cities: ['Lima'] },
  ID: { codes: ['ID', 'IDN'], names: ['Indonesia'], cities: ['Jakarta', 'Bali'] },
  MY: { codes: ['MY', 'MYS'], names: ['Malaysia'], cities: ['Kuala Lumpur'] },
  TH: { codes: ['TH', 'THA'], names: ['Thailand'], cities: ['Bangkok'] },
  VN: { codes: ['VN', 'VNM'], names: ['Vietnam'], cities: ['Ho Chi Minh', 'Hanoi'] },
  TW: { codes: ['TW', 'TWN'], names: ['Taiwan'], cities: ['Taipei'] },
  HK: { codes: ['HK', 'HKG'], names: ['Hong Kong'], cities: ['Hong Kong'] },
};

function escapeLocationRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildLocationAndCountryFilter(options: RetrievalOptions): Record<string, any>[] {
  const clauses: Record<string, any>[] = [];

  if (options.remoteOnly) {
    clauses.push({
      $or: [
        { remote: true },
        { 'location.remote': true },
        { location: { $type: 'string', $regex: 'remote', $options: 'i' } },
        { 'location.city': { $regex: 'remote', $options: 'i' } },
        { country: 'Global' },
      ],
    });
  }

  if (options.countryFilter && options.countryFilter.length > 0) {
    const hasWorldwide = options.countryFilter.some((c) => {
      const upper = (c || '').trim().toUpperCase();
      return (
        upper === 'GLOBAL' ||
        upper === 'GLOBAL_REMOTE' ||
        upper === 'WORLDWIDE' ||
        upper === 'WORLDWIDE / REMOTE'
      );
    });

    // "Worldwide / Remote" means all countries (no country restriction).
    // Remote-only filtering, when desired, is handled by `options.remoteOnly`.
    if (hasWorldwide) {
      return clauses;
    }

    const matchedCodes = new Set<string>();
    const matchedNames = new Set<string>();
    const cityPatterns = new Set<string>();

    const expandCountryCode = (code: string) => {
      const upper = code.toUpperCase();
      const alias = COUNTRY_ALIASES_BY_CODE[upper];
      if (alias) {
        for (const c of alias.codes) matchedCodes.add(c);
        for (const n of alias.names) matchedNames.add(n);
        for (const city of alias.cities) cityPatterns.add(city);
      } else {
        matchedCodes.add(upper);
      }
      const listOpt = COUNTRIES_LIST.find((o) => o.code.toUpperCase() === upper);
      if (listOpt) matchedNames.add(listOpt.name);
    };

    for (const c of options.countryFilter) {
      if (!c) continue;
      const clean = c.trim();
      const upper = clean.toUpperCase();

      // Check macro-regions / continents first
      const regionMembers = REGION_COUNTRY_EXPANSIONS[upper];
      if (regionMembers) {
        matchedCodes.add(upper);
        matchedNames.add(clean);
        if (upper === 'EUROPE' || upper === 'EU') {
          matchedNames.add('Europe');
          matchedNames.add('EMEA');
          matchedCodes.add('EMEA');
        } else if (upper === 'ASIA-PACIFIC' || upper === 'APAC') {
          matchedNames.add('APAC');
          matchedNames.add('Asia-Pacific');
        } else if (upper === 'LATIN AMERICA' || upper === 'LATAM') {
          matchedNames.add('LATAM');
          matchedNames.add('Latin America');
        } else if (upper === 'MIDDLE EAST & AFRICA' || upper === 'MEA') {
          matchedNames.add('MEA');
          matchedNames.add('EMEA');
          matchedNames.add('Middle East');
        }
        for (const memberCode of regionMembers) {
          expandCountryCode(memberCode);
        }
        continue;
      }

      matchedCodes.add(clean);
      matchedCodes.add(upper);
      matchedNames.add(clean);

      const opt = COUNTRIES_LIST.find(
        (o) => o.name.toLowerCase() === clean.toLowerCase() || o.code.toLowerCase() === clean.toLowerCase()
      );
      if (opt) {
        if (REGION_COUNTRY_EXPANSIONS[opt.code.toUpperCase()]) {
          for (const memberCode of REGION_COUNTRY_EXPANSIONS[opt.code.toUpperCase()]) {
            expandCountryCode(memberCode);
          }
        } else {
          expandCountryCode(opt.code);
        }
        matchedNames.add(opt.name);
      } else if (COUNTRY_ALIASES_BY_CODE[upper]) {
        expandCountryCode(upper);
      }
    }

    const codeList = Array.from(matchedCodes);
    const nameList = Array.from(matchedNames);
    // Word-boundary regex prevents "India" from matching "Indiana" or "Indianapolis".
    const boundaryNameRegex = nameList
      .filter((n) => n.length >= 2)
      .map((n) => `(?:^|\\b)${escapeLocationRegex(n)}(?:\\b|$)`)
      .join('|');

    const countryOr: Record<string, any>[] = [
      { 'location.countryCode': { $in: codeList } },
      { 'location.country': { $in: nameList } },
      { country: { $in: nameList } },
    ];

    if (boundaryNameRegex) {
      countryOr.push({ country: { $regex: boundaryNameRegex, $options: 'i' } });
      countryOr.push({ 'location.country': { $regex: boundaryNameRegex, $options: 'i' } });
    }

    const cityList = Array.from(cityPatterns);
    if (cityList.length > 0) {
      const cityRegex = cityList.map((p) => `(?:^|\\b)${escapeLocationRegex(p)}(?:\\b|$)`).join('|');
      countryOr.push({ 'location.city': { $regex: cityRegex, $options: 'i' } });
      countryOr.push({
        location: {
          $type: 'string',
          $regex: boundaryNameRegex ? `${cityRegex}|${boundaryNameRegex}` : cityRegex,
          $options: 'i',
        },
      });
    } else if (boundaryNameRegex) {
      countryOr.push({
        location: {
          $type: 'string',
          $regex: boundaryNameRegex,
          $options: 'i',
        },
      });
    }

    clauses.push({ $or: countryOr });
  }

  return clauses;
}

// ── Core Retrieval ──────────────────────────────────────────────────────────

/**
 * Retrieve candidates using a multi-stage tiered strategy.
 * Results from each tier are deduplicated and ranked.
 */
export async function retrieveCandidates(
  rawQuery: string | string[],
  options: RetrievalOptions
): Promise<TieredCandidates> {
  const db = await getDb();
  const coll = db.collection('jobs');

  const queries = Array.isArray(rawQuery) ? rawQuery : [rawQuery];
  const normalizedQueries = queries.map((q) => normalizeQuery(q));
  const primaryQuery = normalizedQueries[0] || normalizeQuery('');

  // Collect all resolved role families across all queries
  const allRoleFamilies = new Set<string>();
  const allRelatedFamilies = new Set<string>();
  const allKeywords = new Set<string>();
  const allTokens = new Set<string>();
  const allSearchTexts: string[] = [];

  for (const nq of normalizedQueries) {
    if (nq.original) allSearchTexts.push(nq.original);
    if (nq.normalized) allSearchTexts.push(nq.normalized);
    if (nq.roleFamily) {
      allRoleFamilies.add(nq.roleFamily);
      const related = getRelatedFamilies(nq.roleFamily);
      for (const rf of related) allRelatedFamilies.add(rf);
    }
    for (const rf of nq.relatedFamilies) allRelatedFamilies.add(rf);
    for (const kw of nq.keywords) allKeywords.add(kw);
    for (const tok of nq.tokens) allTokens.add(tok);
  }

  // Also check if any raw query directly resolves to a role family
  for (const q of queries) {
    const rf = resolveRoleFamily(q);
    if (rf) {
      allRoleFamilies.add(rf);
      const related = getRelatedFamilies(rf);
      for (const r of related) allRelatedFamilies.add(r);
    }
  }

  const locationClauses = buildLocationAndCountryFilter(options);

  const statusClause: Record<string, any> = {
    $or: [
      { status: { $in: ['new', 'active'] } },
      { status: { $exists: false } },
    ],
  };

  const baseFilterClauses: Record<string, any>[] = [
    statusClause,
    ...locationClauses,
  ];

  if (options.excludeJobIds && options.excludeJobIds.size > 0) {
    const validExcludeIds = Array.from(options.excludeJobIds)
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));
    if (validExcludeIds.length > 0) {
      baseFilterClauses.push({ _id: { $nin: validExcludeIds } });
    }
  }

  const tiersUsed: string[] = [];
  let fallbackTriggered = false;
  const seenIds = new Set<string>();

  function buildTierFilter(additionalClauses: Record<string, any>[] = []): Record<string, any> {
    const seenExclude = seenIds.size > 0
      ? [{ _id: { $nin: Array.from(seenIds).filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id)) } }]
      : [];

    const allClauses = [
      ...baseFilterClauses,
      ...seenExclude,
      ...additionalClauses,
    ];
    return allClauses.length === 1 ? allClauses[0] : { $and: allClauses };
  }

  // Collect results from each tier
  const exactResults: RetrievedCandidate[] = [];
  const closeResults: RetrievedCandidate[] = [];
  const relatedResults: RetrievedCandidate[] = [];
  const adjacentResults: RetrievedCandidate[] = [];

  // ── Layer 1: Exact text / title match ────────────────────────────────────
  const textSearchQuery = allSearchTexts.filter(Boolean).join(' ');
  if (textSearchQuery) {
    try {
      const textResults = await coll
        .find(buildTierFilter([{ $text: { $search: textSearchQuery } }]))
        .sort({ score: { $meta: 'textScore' } })
        .limit(options.limit * 2)
        .toArray();

      for (const doc of textResults) {
        const id = doc._id.toString();
        if (seenIds.has(id)) continue;
        if (options.excludeJobIds?.has(id)) continue;
        seenIds.add(id);
        exactResults.push(mapToCandidate(doc, 'EXACT'));
      }

      if (exactResults.length > 0) tiersUsed.push('text');
    } catch {
      // Text index might not exist or text query syntax error
    }

    // Title Regex match for Exact / Direct title match
    const titleRegex = allSearchTexts
      .filter((t) => t.length > 2)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|');

    if (titleRegex && exactResults.length < options.limit * 2) {
      try {
        const titleDocs = await coll
          .find(
            buildTierFilter([
              {
                $or: [
                  { normalizedTitle: { $regex: titleRegex, $options: 'i' } },
                  { title: { $regex: titleRegex, $options: 'i' } },
                ],
              },
            ])
          )
          .sort({ postedAt: -1, postedDate: -1, createdAt: -1 })
          .limit(options.limit * 2)
          .toArray();

        for (const doc of titleDocs) {
          const id = doc._id.toString();
          if (seenIds.has(id)) continue;
          if (options.excludeJobIds?.has(id)) continue;
          seenIds.add(id);
          exactResults.push(mapToCandidate(doc, 'EXACT'));
        }

        if (titleDocs.length > 0 && !tiersUsed.includes('titleRegex')) {
          tiersUsed.push('titleRegex');
        }
      } catch {
        // Ignore regex search errors
      }
    }
  }

  // ── Layer 2: Role family match ──────────────────────────────────────────
  if (allRoleFamilies.size > 0) {
    const familyFilter = buildTierFilter([{ roleFamily: { $in: Array.from(allRoleFamilies) } }]);

    try {
      const familyResults = await coll
        .find(familyFilter)
        .sort({ postedAt: -1, postedDate: -1, createdAt: -1 })
        .limit(options.limit * 2)
        .toArray();

      for (const doc of familyResults) {
        const id = doc._id.toString();
        if (seenIds.has(id)) continue;
        if (options.excludeJobIds?.has(id)) continue;
        seenIds.add(id);

        const isClose = isRelatedTitle(doc.title || '', primaryQuery);
        const tier: MatchTier = isClose ? 'CLOSE' : 'CLOSE';
        closeResults.push(mapToCandidate(doc, tier));
      }

      if (familyResults.length > 0) tiersUsed.push('roleFamily');
    } catch {
      // Ignore
    }
  }

  // ── Layer 3: Synonym / related role expansion ───────────────────────────
  if (allRelatedFamilies.size > 0 && closeResults.length + exactResults.length < options.limit * 2) {
    const relatedFamilyFilter = buildTierFilter([{ roleFamily: { $in: Array.from(allRelatedFamilies) } }]);

    try {
      const relatedResultsRaw = await coll
        .find(relatedFamilyFilter)
        .sort({ postedAt: -1, postedDate: -1, createdAt: -1 })
        .limit(options.limit)
        .toArray();

      for (const doc of relatedResultsRaw) {
        const id = doc._id.toString();
        if (seenIds.has(id)) continue;
        if (options.excludeJobIds?.has(id)) continue;
        seenIds.add(id);
        relatedResults.push(mapToCandidate(doc, 'RELATED'));
      }

      if (relatedResultsRaw.length > 0) tiersUsed.push('relatedFamilies');
    } catch {
      // Ignore
    }
  }

  // ── Layer 4: Keyword expansion ──────────────────────────────────────────
  const totalSoFar = exactResults.length + closeResults.length + relatedResults.length + adjacentResults.length;
  if ((allKeywords.size > 0 || allTokens.size > 0) && totalSoFar < options.limit * 2) {
    const keywordsList = Array.from(allKeywords);
    const tokensList = Array.from(allTokens);
    const keywordRegex = keywordsList.map((kw) => kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');

    const keywordFilter = buildTierFilter([
      {
        $or: [
          ...(keywordRegex ? [{ normalizedTitle: { $regex: keywordRegex, $options: 'i' } }] : []),
          ...(keywordsList.length > 0 ? [{ roleFamilyKeywords: { $in: keywordsList } }] : []),
          ...(tokensList.length > 0 ? [{ skills: { $in: tokensList } }] : []),
          ...(keywordsList.length > 0 ? [{ keywords: { $in: keywordsList } }] : []),
        ],
      },
    ]);

    try {
      const keywordResults = await coll
        .find(keywordFilter)
        .sort({ postedAt: -1, postedDate: -1, createdAt: -1 })
        .limit(options.limit)
        .toArray();

      for (const doc of keywordResults) {
        const id = doc._id.toString();
        if (seenIds.has(id)) continue;
        if (options.excludeJobIds?.has(id)) continue;
        seenIds.add(id);
        relatedResults.push(mapToCandidate(doc, 'RELATED'));
      }

      if (keywordResults.length > 0) tiersUsed.push('keywords');
    } catch {
      // Ignore
    }
  }

  // ── Layer 5: Broad regex fallback (bounded) ─────────────────────────────
  if (exactResults.length + closeResults.length + relatedResults.length < Math.min(10, options.limit)) {
    fallbackTriggered = true;
    const broadTokens = Array.from(allTokens).filter((t) => t.length > 2);
    const broadRegex = broadTokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');

    if (broadRegex) {
      try {
        const broadFilter = buildTierFilter([
          {
            $or: [
              { normalizedTitle: { $regex: broadRegex, $options: 'i' } },
              { title: { $regex: broadRegex, $options: 'i' } },
              { descriptionText: { $regex: broadRegex, $options: 'i' } },
              { description: { $regex: broadRegex, $options: 'i' } },
            ],
          },
        ]);

        const broadResults = await coll
          .find(broadFilter)
          .sort({ postedAt: -1, postedDate: -1, createdAt: -1 })
          .limit(options.limit)
          .toArray();

        for (const doc of broadResults) {
          const id = doc._id.toString();
          if (seenIds.has(id)) continue;
          if (options.excludeJobIds?.has(id)) continue;
          seenIds.add(id);
          relatedResults.push(mapToCandidate(doc, 'RELATED'));
        }

        if (broadResults.length > 0) tiersUsed.push('broadRegex');
      } catch {
        // Ignore broad search failures
      }
    }
  }

  // ── Layer 6: Adjacent opportunities (only when very few results) ────────
  const totalExactClose = exactResults.length + closeResults.length;
  if (totalExactClose < 5 && allRoleFamilies.size > 0) {
    const adjacentFamilies: string[] = [];
    for (const rf of allRoleFamilies) {
      const family = ROLE_TAXONOMY[rf];
      if (family?.adjacent?.length > 0) {
        for (const kw of family.adjacent) {
          const resolved = resolveRoleFamily(kw);
          if (resolved && !allRoleFamilies.has(resolved) && !adjacentFamilies.includes(resolved)) {
            adjacentFamilies.push(resolved);
          }
        }
      }
    }

    if (adjacentFamilies.length > 0) {
      try {
        const adjacentFilter = buildTierFilter([{ roleFamily: { $in: adjacentFamilies.slice(0, 3) } }]);

        const adjacentResultsRaw = await coll
          .find(adjacentFilter)
          .sort({ postedAt: -1, postedDate: -1, createdAt: -1 })
          .limit(Math.max(5, options.limit - totalExactClose))
          .toArray();

        for (const doc of adjacentResultsRaw) {
          const id = doc._id.toString();
          if (seenIds.has(id)) continue;
          if (options.excludeJobIds?.has(id)) continue;
          seenIds.add(id);
          adjacentResults.push(mapToCandidate(doc, 'ADJACENT'));
        }

        if (adjacentResultsRaw.length > 0) tiersUsed.push('adjacent');
      } catch {
        // Ignore adjacent search failures
      }
    }
  }

  // ── Get total database count for metadata ───────────────────────────────
  const baseCountFilter = baseFilterClauses.length === 1 ? baseFilterClauses[0] : { $and: baseFilterClauses };
  let totalInDatabase = 0;
  try {
    totalInDatabase = await coll.countDocuments(baseCountFilter);
  } catch {
    // Ignore count errors
  }

  return {
    exact: exactResults,
    close: closeResults,
    related: relatedResults,
    adjacent: adjacentResults,
    totalCandidates: exactResults.length + closeResults.length + relatedResults.length + adjacentResults.length,
    searchMeta: {
      query: primaryQuery,
      tiersUsed,
      fallbackTriggered,
      totalInDatabase,
    },
  };
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Map a MongoDB document to a RetrievedCandidate.
 * Handles both flat schema and nested object formats stored in the jobs collection.
 */
export function mapToCandidate(doc: any, tier: MatchTier): RetrievedCandidate {
  const companyName = doc.company?.name || (typeof doc.company === 'string' ? doc.company : 'Unknown');
  const companyLogo = doc.company?.logoUrl || doc.companyLogo;

  let locationStr = 'Unknown';
  if (doc.location && typeof doc.location === 'object') {
    const locationParts = [doc.location.city, doc.location.country].filter(Boolean);
    locationStr = locationParts.join(', ') || 'Unknown';
  } else if (typeof doc.location === 'string' && doc.location.trim()) {
    locationStr = doc.location;
  } else if (typeof doc.country === 'string' && doc.country.trim()) {
    locationStr = doc.country;
  }

  const isRemote =
    doc.remote === true ||
    doc.location?.remote === true ||
    (typeof doc.location === 'string' && doc.location.toLowerCase().includes('remote'));

  const country = doc.country || doc.location?.country || doc.location?.countryCode || '';

  const salaryMin = doc.salaryMin ?? doc.salary?.min;
  const salaryMax = doc.salaryMax ?? doc.salary?.max;
  const salaryCurrency = doc.salaryCurrency || doc.salary?.currency || 'USD';

  const sourcePrimary =
    (typeof doc.source === 'object' ? doc.source?.primary : doc.source) || doc.atsType || 'discovery';
  const atsType =
    doc.atsType || (typeof doc.source === 'object' ? doc.source?.primary : doc.source) || 'discovery';
  const applyUrl = doc.applyUrl || doc.source?.applicationUrl || doc.source?.sourceUrl || '';

  const postedDate = doc.postedDate || doc.postedAt || doc.createdAt;
  const fullDescription = String(doc.descriptionText || doc.description || '');
  const description = fullDescription.slice(0, 6000);
  const keywords = extractJobRealSkills(
    {
      skills: doc.skills,
      keywords: doc.keywords,
      title: doc.title,
      normalizedTitle: doc.normalizedTitle,
      descriptionText: fullDescription,
    },
    8
  );

  return {
    _id: doc._id.toString(),
    title: doc.title || 'Untitled',
    normalizedTitle: doc.normalizedTitle || (doc.title ? doc.title.toLowerCase() : ''),
    company: companyName,
    companyLogo,
    location: locationStr,
    remote: isRemote,
    country,
    salaryMin,
    salaryMax,
    salaryCurrency,
    source: sourcePrimary,
    atsType,
    applyUrl,
    postedDate,
    description,
    keywords,
    matchTier: tier,
    roleFamily: doc.roleFamily,
    seniority: doc.seniority,
  };
}

/**
 * Determine if a job title is a "close" match to the query
 * (i.e., within the same role family's primary/related titles).
 */
function isRelatedTitle(jobTitle: string, query: NormalizedQuery): boolean {
  if (!query.roleFamily) return false;
  const family = ROLE_TAXONOMY[query.roleFamily];
  if (!family) return false;

  const normalized = jobTitle.toLowerCase().trim();

  // Check primary titles
  for (const title of family.primary) {
    if (normalized.includes(title) || title.includes(normalized)) return true;
  }

  // Check related titles
  for (const title of family.related) {
    if (normalized.includes(title) || title.includes(normalized)) return true;
  }

  return false;
}

/**
 * Flatten tiered candidates into a single array preserving tier metadata.
 * Orders by tier (EXACT first, then CLOSE, RELATED, ADJACENT).
 */
export function flattenTieredCandidates(tiered: TieredCandidates): RetrievedCandidate[] {
  return [
    ...tiered.exact,
    ...tiered.close,
    ...tiered.related,
    ...tiered.adjacent,
  ];
}

/**
 * Get tier summary counts.
 */
export function getTierSummary(tiered: TieredCandidates): {
  exact: number;
  close: number;
  related: number;
  adjacent: number;
  total: number;
} {
  return {
    exact: tiered.exact.length,
    close: tiered.close.length,
    related: tiered.related.length,
    adjacent: tiered.adjacent.length,
    total: tiered.totalCandidates,
  };
}

