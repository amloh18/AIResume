import { getConnection } from '@/lib/database';
import UKSponsor from '@/models/UKSponsor';
import USH1BEmployer from '@/models/USH1BEmployer';
import { normalizeCompanyName } from '@/lib/utils/company-name-normalizer';
import type { SponsorshipBadgeInfo } from '@/types/automation-schema';

export type SponsorshipCountry = 'UK' | 'US';

const UK_COUNTRY_VALUES = new Set([
  'UK',
  'U.K.',
  'GB',
  'GBR',
  'UNITED KINGDOM',
  'GREAT BRITAIN',
  'ENGLAND',
  'SCOTLAND',
  'WALES',
  'NORTHERN IRELAND',
]);

const US_COUNTRY_VALUES = new Set([
  'US',
  'U.S.',
  'USA',
  'U.S.A.',
  'UNITED STATES',
  'UNITED STATES OF AMERICA',
]);

const GENERIC_COUNTRY_VALUES = new Set([
  '',
  'REMOTE',
  'WORLDWIDE',
  'GLOBAL',
  'ANYWHERE',
  'UNKNOWN',
]);

const NON_UK_US_LOCATION_PATTERN =
  /\b(india|bangalore|bengaluru|mumbai|hyderabad|pune|chennai|delhi|noida|gurgaon|canada|toronto|vancouver|montreal|ottawa|ontario|alberta|quebec|british columbia|germany|berlin|munich|frankfurt|france|paris|lyon|australia|sydney|melbourne|brisbane|singapore|netherlands|amsterdam|rotterdam|ireland|dublin|spain|madrid|barcelona|italy|milan|rome|poland|warsaw|krakow|switzerland|zurich|geneva|sweden|stockholm|norway|oslo|denmark|copenhagen|finland|helsinki|austria|vienna|belgium|brussels|portugal|lisbon|brazil|mexico|uae|dubai|abu dhabi|saudi arabia|riyadh|japan|tokyo|south korea|seoul)\b/i;

const UK_LOCATION_PATTERN =
  /\b(uk|u\.k\.|united kingdom|great britain|england|scotland|wales|northern ireland|london|manchester|edinburgh|birmingham|bristol|leeds|glasgow|cambridge|oxford|reading|belfast|cardiff|liverpool|sheffield|nottingham|newcastle|southampton|brighton)\b/i;

const US_LOCATION_PATTERN =
  /\b(usa|u\.s\.a\.|u\.s\.|united states|united states of america|new york|san francisco|seattle|austin|boston|chicago|los angeles|san diego|san jose|atlanta|denver|miami|dallas|houston|philadelphia|phoenix|portland|palo alto|mountain view|menlo park|sunnyvale|california|texas|florida|washington|massachusetts|illinois|new jersey|virginia|north carolina|georgia|colorado|maryland|pennsylvania|minnesota|ohio|michigan|tennessee|indiana|arizona|oregon|utah|connecticut|wisconsin|nevada)\b/i;

const US_STATE_ABBR_PATTERN =
  /,\s*(us|usa|ny|ca|tx|wa|ma|il|fl|ga|co|va|nc|nj|pa|az|or|ut|mn|oh|mi|tn|in|mo|md|ct|wi|nv|dc)\b/i;

/**
 * Determine if a job belongs to UK or USA (the two registries in our sponsorship DB).
 * Returns `null` for any country outside UK/USA so no sponsorship badge is shown.
 */
export function resolveSponsorshipRegion(
  country?: string | null,
  location?: string | null
): SponsorshipCountry | null {
  const normalizedCountry = (country || '').trim().toUpperCase();

  if (normalizedCountry && !GENERIC_COUNTRY_VALUES.has(normalizedCountry)) {
    if (UK_COUNTRY_VALUES.has(normalizedCountry)) return 'UK';
    if (US_COUNTRY_VALUES.has(normalizedCountry)) return 'US';
    return null;
  }

  const loc = (location || '').trim();
  if (!loc) return null;

  if (NON_UK_US_LOCATION_PATTERN.test(loc)) {
    return null;
  }

  if (UK_LOCATION_PATTERN.test(loc)) {
    return 'UK';
  }

  if (US_LOCATION_PATTERN.test(loc) || US_STATE_ABBR_PATTERN.test(loc)) {
    return 'US';
  }

  return null;
}

/**
 * Build display + tooltip metadata for a UK/USA sponsorship lookup outcome.
 */
export function buildSponsorshipBadgeInfo(params: {
  country: SponsorshipCountry;
  companyName: string;
  ukMatch?: { companyName: string; licenceNumber?: string; status?: string } | null;
  usMatch?: { employerName: string; lastFiledYear?: number } | null;
}): SponsorshipBadgeInfo {
  const { country, companyName, ukMatch, usMatch } = params;

  if (country === 'UK') {
    if (ukMatch) {
      const parts = [
        `Verified in UK Home Office Skilled Worker Sponsor Register`,
        ukMatch.companyName ? `Entity: ${ukMatch.companyName}` : null,
        ukMatch.licenceNumber ? `Licence: ${ukMatch.licenceNumber}` : null,
      ].filter(Boolean);
      return {
        eligibleCountry: 'UK',
        sponsors: true,
        label: 'Visa Sponsor',
        tooltipTitle: 'UK Licensed Sponsor',
        tooltipDetail: parts.join(' • '),
        registryName: ukMatch.companyName,
        licenceNumber: ukMatch.licenceNumber,
        source: 'UK Skilled Worker Register',
      };
    }

    return {
      eligibleCountry: 'UK',
      sponsors: false,
      label: 'No Sponsor Record',
      tooltipTitle: 'Not in UK Sponsor Register',
      tooltipDetail: `${companyName} was not found in our UK Licensed Sponsor company database.`,
      source: 'UK Skilled Worker Register',
    };
  }

  if (usMatch) {
    const parts = [
      `Verified in US DOL H-1B Sponsor Database`,
      usMatch.employerName ? `Employer: ${usMatch.employerName}` : null,
      usMatch.lastFiledYear ? `Latest LCA Filing: ${usMatch.lastFiledYear}` : null,
    ].filter(Boolean);
    return {
      eligibleCountry: 'US',
      sponsors: true,
      label: 'Visa Sponsor',
      tooltipTitle: 'US H-1B Visa Sponsor',
      tooltipDetail: parts.join(' • '),
      registryName: usMatch.employerName,
      lastFiledYear: usMatch.lastFiledYear,
      source: 'US DOL H-1B Registry',
    };
  }

  return {
    eligibleCountry: 'US',
    sponsors: false,
    label: 'No Sponsor Record',
    tooltipTitle: 'Not in US H-1B Database',
    tooltipDetail: `${companyName} was not found in our US H-1B employer database.`,
    source: 'US DOL H-1B Registry',
  };
}

/**
 * Batch-enrich a list of jobs with UK/USA sponsorship verification from MongoDB.
 * Non-UK/US jobs receive `sponsorshipInfo: null` (badge hidden).
 */
export async function enrichJobsWithSponsorship<
  T extends { company?: string; country?: string; location?: string }
>(jobs: T[]): Promise<Array<T & { sponsorshipInfo: SponsorshipBadgeInfo | null }>> {
  if (!Array.isArray(jobs) || jobs.length === 0) {
    return [];
  }

  const ukCompanyNames = new Set<string>();
  const usCompanyNames = new Set<string>();

  const resolvedMeta = jobs.map((job) => {
    const region = resolveSponsorshipRegion(job.country, job.location);
    const companyName = (job.company || '').trim();
    const normalized = normalizeCompanyName(companyName);
    if (region === 'UK' && normalized) {
      ukCompanyNames.add(normalized);
    } else if (region === 'US' && normalized) {
      usCompanyNames.add(normalized);
    }
    return { region, companyName, normalized };
  });

  if (ukCompanyNames.size === 0 && usCompanyNames.size === 0) {
    return jobs.map((job) => ({ ...job, sponsorshipInfo: null }));
  }

  const ukMap = new Map<string, { companyName: string; licenceNumber?: string; status?: string }>();
  const usMap = new Map<string, { employerName: string; lastFiledYear?: number }>();

  try {
    await getConnection();

    const [ukDocs, usDocs] = await Promise.all([
      ukCompanyNames.size > 0
        ? UKSponsor.find({
            normalizedName: { $in: Array.from(ukCompanyNames) },
            status: 'Active',
          })
            .select('companyName normalizedName licenceNumber status')
            .lean()
        : Promise.resolve([]),
      usCompanyNames.size > 0
        ? USH1BEmployer.find({
            normalizedName: { $in: Array.from(usCompanyNames) },
          })
            .sort({ lastFiledYear: -1 })
            .select('employerName normalizedName lastFiledYear')
            .lean()
        : Promise.resolve([]),
    ]);

    for (const doc of ukDocs as any[]) {
      if (doc?.normalizedName && !ukMap.has(doc.normalizedName)) {
        ukMap.set(doc.normalizedName, {
          companyName: doc.companyName,
          licenceNumber: doc.licenceNumber,
          status: doc.status,
        });
      }
    }

    for (const doc of usDocs as any[]) {
      if (doc?.normalizedName && !usMap.has(doc.normalizedName)) {
        usMap.set(doc.normalizedName, {
          employerName: doc.employerName,
          lastFiledYear: doc.lastFiledYear,
        });
      }
    }
  } catch (err) {
    console.warn('[SponsorshipLookup] Batch lookup failed (failing open):', (err as Error)?.message);
    return jobs.map((job) => ({ ...job, sponsorshipInfo: null }));
  }

  return jobs.map((job, idx) => {
    const meta = resolvedMeta[idx];
    if (!meta.region || !meta.normalized) {
      return { ...job, sponsorshipInfo: null };
    }

    const sponsorshipInfo = buildSponsorshipBadgeInfo({
      country: meta.region,
      companyName: meta.companyName || 'Company',
      ukMatch: meta.region === 'UK' ? ukMap.get(meta.normalized) ?? null : null,
      usMatch: meta.region === 'US' ? usMap.get(meta.normalized) ?? null : null,
    });

    return { ...job, sponsorshipInfo };
  });
}
