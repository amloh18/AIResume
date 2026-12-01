/**
 * RecommendedJobsService — queries the ingested `jobs` collection
 * and scores them against a user's JobSearchProfile.
 *
 * This is the primary feed for the job discovery UI.
 */

import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { computeSmartMatch, type SmartMatchResult } from '@/lib/services/smartSkillMatcher';
import { scoreJobForCandidate } from '@/matching/deterministicScoring';
import { masterCVFilter } from '@/lib/cv/master-cv';

// ── Types ──────────────────────────────────────────────────────────────

export interface RecommendedJob {
  _id: string;
  title: string;
  normalizedTitle: string;
  company: { name: string; normalizedName: string; domain?: string; logoUrl?: string };
  description: string;
  descriptionText: string;
  location: { city: string; state?: string; country: string; countryCode: string; remote: boolean; remoteType?: string };
  department?: string;
  category?: string;
  employmentType: string;
  seniority?: string;
  salary: { min?: number; max?: number; currency?: string; period?: string };
  skills: string[];
  postedAt: Date;
  source: { primary: string; secondary?: string; sourceUrl: string; applicationUrl: string };
  matchScore: number;
  matchBreakdown?: {
    skills: number;
    title: number;
    location: number;
    recency: number;
  };
  userInteractions?: {
    saved: boolean;
    applied: boolean;
    dismissed: boolean;
  };
}

export interface RecommendedJobsResult {
  jobs: RecommendedJob[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  facets: {
    sources: Array<{ name: string; count: number }>;
    seniorities: Array<{ name: string; count: number }>;
    locations: Array<{ name: string; count: number }>;
    departments: Array<{ name: string; count: number }>;
  };
}

export interface RecommendedJobsQuery {
  userId?: string;
  page?: number;
  pageSize?: number;
  // Filters
  search?: string;
  sources?: string[];
  seniorities?: string[];
  locations?: string[];
  departments?: string[];
  remoteOnly?: boolean;
  minSalary?: number;
  // Sorting
  sortBy?: 'matchScore' | 'postedAt' | 'company';
  sortOrder?: 'asc' | 'desc';
}

// ── Service ────────────────────────────────────────────────────────────

export class RecommendedJobsService {
  /**
   * Get recommended jobs for a user, scored against their profile.
   */
  static async getRecommended(query: RecommendedJobsQuery): Promise<RecommendedJobsResult> {
    const db = await getDb();
    const jobsColl = db.collection('jobs');
    const page = Math.max(query.page || 1, 1);
    const pageSize = Math.min(Math.max(query.pageSize || 20, 1), 100);
    const skip = (page - 1) * pageSize;

    // Build MongoDB filter
    const filter: any = {
      status: { $in: ['active', 'new'] },
    };

    if (query.search) {
      const escaped = query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$text = { $search: query.search };
    }

    if (query.sources?.length) {
      filter['source.primary'] = { $in: query.sources };
    }

    if (query.seniorities?.length) {
      filter.seniority = { $in: query.seniorities };
    }

    if (query.locations?.length) {
      filter['location.countryCode'] = { $in: query.locations };
    }

    if (query.departments?.length) {
      filter.department = { $in: query.departments };
    }

    if (query.remoteOnly) {
      filter['location.remote'] = true;
    }

    if (query.minSalary) {
      filter['salary.max'] = { $gte: query.minSalary };
    }

    /*
      Dismissed and already-applied jobs are excluded in the QUERY, not after paging.

      They used to be removed from the page after it had been fetched, so a page could
      come back with four jobs instead of twenty, `hasMore` lied about what was left,
      and the same dismissed jobs were re-fetched (and re-filtered) on every page.
    */
    if (query.userId) {
      const excluded = await this.getExcludedJobIds(query.userId);
      if (excluded.length) {
        filter._id = { $nin: excluded };
      }
    }

    // Sort
    const sort: any = {};
    if (query.search && !query.sortBy) {
      // Text search defaults to text score
      sort.score = { $meta: 'textScore' };
    } else if (query.sortBy === 'postedAt') {
      sort.postedAt = query.sortOrder === 'asc' ? 1 : -1;
    } else if (query.sortBy === 'company') {
      sort['company.normalizedName'] = query.sortOrder === 'asc' ? 1 : -1;
    } else {
      // Default: postedAt descending (freshest first)
      sort.postedAt = -1;
    }

    // Execute query
    const projection = query.search ? { score: { $meta: 'textScore' } } : {};

    /*
      Ranking pool.

      "Recommended" used to mean "newest": the list was sorted by `postedAt`, the match
      scores were computed for the twenty rows that happened to be newest, and the sort
      dropdown offered a score order that only re-sorted those twenty. A job scored 95
      from three days ago could never appear above a job scored 20 posted this morning.

      For a signed-in user we now score a pool of the freshest MAX_RANKING_POOL listings
      and order the page by score (recency breaks ties). Without a candidate profile there
      is nothing to rank by, so browsing stays chronological.
    */
    const MAX_RANKING_POOL = 200;
    const ranksByScore =
      Boolean(query.userId) && query.sortBy !== 'postedAt' && query.sortBy !== 'company';

    let rawJobs: any[];
    let total: number;
    let hasMore: boolean;

    if (ranksByScore && skip < MAX_RANKING_POOL) {
      [rawJobs, total] = await Promise.all([
        jobsColl.find(filter).project(projection).sort(sort).limit(MAX_RANKING_POOL).toArray(),
        jobsColl.countDocuments(filter),
      ]);
      // Resolved after ranking — the page is a slice of the scored pool.
      hasMore = false;
    } else {
      [rawJobs, total] = await Promise.all([
        jobsColl
          .find(filter)
          .project(projection)
          .sort(sort)
          .skip(skip)
          .limit(pageSize + 1) // fetch one extra to check hasMore
          .toArray(),
        jobsColl.countDocuments(filter),
      ]);

      hasMore = rawJobs.length > pageSize;
      rawJobs = rawJobs.slice(0, pageSize);
    }

    // Score against user profile
    let scoredJobs: RecommendedJob[];
    if (query.userId) {
      scoredJobs = await this.scoreJobs(rawJobs, query.userId);
    } else {
      // Unauthenticated: return jobs without scores
      scoredJobs = rawJobs.map((job) => this.mapToRecommended(job, 0, undefined));
    }

    // Fetch user interactions if authenticated
    if (query.userId) {
      await this.enrichWithInteractions(scoredJobs, query.userId);
    }

    if (ranksByScore && skip < MAX_RANKING_POOL) {
      scoredJobs.sort((a, b) => {
        if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
        return new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime();
      });

      hasMore = scoredJobs.length > skip + pageSize || total > MAX_RANKING_POOL;
      scoredJobs = scoredJobs.slice(skip, skip + pageSize);
    } else if (ranksByScore) {
      /*
        Beyond the ranking pool the score order has run out; fall back to recency for the
        remaining pages rather than returning an empty page, and let `hasMore` come from
        the unranked query.
      */
      const rest = await jobsColl
        .find(filter)
        .project(projection)
        .sort({ postedAt: -1 })
        .skip(skip)
        .limit(pageSize + 1)
        .toArray();

      hasMore = rest.length > pageSize;
      scoredJobs = await this.scoreJobs(rest.slice(0, pageSize), query.userId!);
      await this.enrichWithInteractions(scoredJobs, query.userId!);
    }

    // Compute facets from total (using aggregation on a sample for performance)
    const facets = await this.computeFacets(filter);

    return {
      jobs: scoredJobs,
      total,
      page,
      pageSize,
      hasMore,
      facets,
    };
  }

  /**
   * Score jobs against a user's profile using SmartSkillMatcher.
   *
   * Two defects are fixed here, both of which made the feed rank nothing:
   *
   *   1. The candidate's skills were read with `isMaster: true`, the legacy root flag only.
   *      A profile written by the current code stores `metadata.isMaster`, so the lookup found
   *      nothing, every job scored ~0 on skills, and the "match" column was noise.
   *   2. With no JobSearchProfile the method returned every job at score 0 — the most common
   *      state for a new user, who has a profile CV but has never filled in the search form.
   *      The target role is already on the CV, so it is used as a fallback.
   */
  private static async scoreJobs(rawJobs: any[], userId: string): Promise<RecommendedJob[]> {
    const { JobSearchProfileService } = await import('@/lib/services/jobSearchProfileService');
    const profile = await JobSearchProfileService.getProfile(userId).catch(() => null);

    // Extract user skills and fallback target roles from the profile CV.
    let userSkills: string[] = [];
    let cvTargetRoles: string[] = [];
    try {
      const { extractUserSkills } = await import('@/lib/services/smartSkillMatcher');
      const { default: CV } = await import('@/models/CV');
      const profileCv = (await CV.findOne({
        userId: new ObjectId(userId),
        ...masterCVFilter(),
      }).lean()) as any;

      if (profileCv) {
        userSkills = extractUserSkills(profileCv.cvData || profileCv);
        cvTargetRoles = this.deriveTargetRoles(profileCv);
      }
    } catch {
      // CV may not exist yet
    }

    const userTitles = profile?.targetRoles?.length ? profile.targetRoles : cvTargetRoles;
    const userLocations = profile?.locations || [];
    const userRemoteOnly = profile?.remoteOnly || false;

    if (userTitles.length === 0 && userSkills.length === 0) {
      return rawJobs.map((job) => this.mapToRecommended(job, 0, undefined));
    }

    return rawJobs
      .map((job) => {
        const jobSkills = job.skills || [];
        const jobTitle = job.title || '';
        const jobLocation = job.location
          ? `${job.location.city || ''}, ${job.location.country || ''}`
          : '';
        const jobRemote = job.location?.remote || false;

        // Unified deterministic score with hard constraint checking (SB-31, INV9)
        const scoreResult = scoreJobForCandidate(
          {
            title: jobTitle,
            skills: jobSkills,
            location: job.location,
            salary: job.salary,
            experience: { level: job.seniority },
            seniority: job.seniority,
            postedAt: job.postedAt,
            applyUrl: job.source?.applicationUrl || job.source?.sourceUrl,
          },
          {
            targetRoles: userTitles,
            skills: userSkills,
            targetLocations: userLocations,
            hardConstraints: { remoteOnly: userRemoteOnly, minSalary: profile?.minSalary || 0 },
            workplacePreference: userRemoteOnly ? 'remote' : 'any',
          }
        );

        const hardConstraintViolations = scoreResult.hardConstraintViolations;
        if (hardConstraintViolations.length > 0) {
          // Hard constraint violation (e.g. remote-only or min salary) - filter from recommendations
          return null;
        }

        const result: SmartMatchResult = computeSmartMatch(
          userSkills,
          jobSkills,
          userTitles,
          jobTitle,
          jobLocation,
          userLocations,
          jobRemote,
          userRemoteOnly,
          job.postedAt
        );

        return this.mapToRecommended(job, scoreResult.score, {
          skills: scoreResult.breakdown.skills,
          title: scoreResult.breakdown.roleAlignment,
          location: scoreResult.breakdown.location,
          recency: result.breakdown.recency,
        });
      })
      .filter((j): j is RecommendedJob => j !== null);
  }

  /**
   * Target roles to match against when the user has no saved JobSearchProfile.
   *
   * The profile CV already states what the candidate is: an explicit target role, the
   * headline in `basics`, or the title of their current/most recent role.
   */
  private static deriveTargetRoles(profileCv: any): string[] {
    const cvData = profileCv?.cvData || {};
    const candidates = [
      cvData.targetRole,
      profileCv?.targetRole,
      cvData.basics?.label,
      cvData.headline,
      ...(Array.isArray(cvData.experience)
        ? cvData.experience.slice(0, 2).map((exp: any) => exp?.title || exp?.position)
        : []),
    ];

    return Array.from(
      new Set(
        candidates
          .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
          .map((value) => value.trim())
      )
    ).slice(0, 4);
  }

  /**
   * Job ids that must not be recommended: dismissed, or already applied to.
   *
   * `jobapplications` stores the catalog id as a string and a pre-submission status means
   * "saved", which stays recommendable (with its bookmark shown) — only real applications
   * are removed.
   */
  private static async getExcludedJobIds(userId: string): Promise<ObjectId[]> {
    const db = await getDb();

    const userKeys: any[] = [String(userId)];
    try {
      userKeys.push(new ObjectId(userId));
    } catch {
      // Not an ObjectId — the string form is the only usable key.
    }

    const [applicationDocs, passedDocs] = await Promise.all([
      db
        .collection('jobapplications')
        .find({ userId: { $in: userKeys } })
        .project({ jobId: 1, status: 1 })
        .toArray()
        .catch(() => []),
      db
        .collection('passed_jobs')
        .find({ userId: { $in: userKeys } })
        .project({ jobId: 1 })
        .toArray()
        .catch(() => []),
    ]);

    const PRE_SUBMISSION_STATUSES = new Set(['saved', 'created', 'draft']);
    const ids = new Set<string>();

    for (const doc of applicationDocs as any[]) {
      const key = doc?.jobId?.toString();
      if (!key) continue;
      if (!PRE_SUBMISSION_STATUSES.has(String(doc.status))) ids.add(key);
    }
    for (const doc of passedDocs as any[]) {
      const key = doc?.jobId?.toString();
      if (key) ids.add(key);
    }

    return Array.from(ids)
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));
  }

  /**
   * Enrich jobs with user interaction status (saved, applied, dismissed).
   */
  private static async enrichWithInteractions(jobs: RecommendedJob[], userId: string): Promise<void> {
    const db = await getDb();
    const jobIds = jobs.map((j) => new ObjectId(j._id));
    const jobIdStrings = jobs.map((j) => j._id);

    const userKeys: any[] = [String(userId)];
    try {
      userKeys.push(new ObjectId(userId));
    } catch {
      /* Not an ObjectId — the string form is the only usable key. */
    }

    /*
      Saved and applied state live in `jobapplications`, keyed by the catalog job id as a STRING.

      Three bugs used to sit here:

        - The saved lookup counted `jobs` documents by `status: 'saved'`. The catalog collection has no
          `status` field, so it could never match — and its result was discarded anyway in favour of the
          hard-coded `saved: false` below. Every saved job rendered as unsaved, so the bookmark never
          filled in.
        - The applied lookup queried a collection named `applications`, which does not exist. The model is
          `JobApplication` → `jobapplications`, so that set was always empty too.
        - `new ObjectId(userId)` was unguarded, so a non-ObjectId caller id threw instead of degrading.

      `passed_jobs` keeps its ObjectId form — it stores ObjectIds and was not part of this defect.
    */
    const [applicationDocs, passedDocs] = await Promise.all([
      db
        .collection('jobapplications')
        .find({ userId: { $in: userKeys }, jobId: { $in: jobIdStrings } })
        .project({ jobId: 1, status: 1 })
        .toArray()
        .catch(() => []),
      db.collection('passed_jobs').find({
        userId: { $in: userKeys },
        jobId: { $in: jobIds },
      }).project({ jobId: 1 }).toArray().catch(() => []),
    ]);

    /*
      A `jobapplications` row means "saved" only while it is still in a pre-submission state; anything
      past that has actually been applied to. Conflating the two is what made the saved flag meaningless.
    */
    const PRE_SUBMISSION_STATUSES = new Set(['saved', 'created', 'draft']);
    const savedSet = new Set<string>();
    const appliedSet = new Set<string>();

    for (const doc of applicationDocs as any[]) {
      const key = doc?.jobId?.toString();
      if (!key) continue;
      if (PRE_SUBMISSION_STATUSES.has(String(doc.status))) savedSet.add(key);
      else appliedSet.add(key);
    }

    const passedSet = new Set((passedDocs as any[]).map((d) => d?.jobId?.toString()));

    for (const job of jobs) {
      job.userInteractions = {
        saved: savedSet.has(job._id),
        applied: appliedSet.has(job._id),
        dismissed: passedSet.has(job._id),
      };
    }
  }

  /**
   * Compute facets for filter UI.
   */
  private static async computeFacets(baseFilter: any): Promise<RecommendedJobsResult['facets']> {
    const db = await getDb();
    const jobsColl = db.collection('jobs');

    const facetFilter = { ...baseFilter };

    const [sourceFacets, seniorityFacets, locationFacets, departmentFacets] = await Promise.all([
      jobsColl.aggregate([
        { $match: facetFilter },
        { $group: { _id: '$source.primary', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 20 },
      ]).toArray(),
      jobsColl.aggregate([
        { $match: facetFilter },
        { $group: { _id: '$seniority', count: { $sum: 1 } } },
        { $match: { _id: { $ne: null } } },
        { $sort: { count: -1 } },
        { $limit: 10 },
      ]).toArray(),
      jobsColl.aggregate([
        { $match: facetFilter },
        { $group: { _id: '$location.countryCode', count: { $sum: 1 } } },
        { $match: { _id: { $ne: null } } },
        { $sort: { count: -1 } },
        { $limit: 15 },
      ]).toArray(),
      jobsColl.aggregate([
        { $match: facetFilter },
        { $group: { _id: '$department', count: { $sum: 1 } } },
        { $match: { _id: { $ne: null } } },
        { $sort: { count: -1 } },
        { $limit: 15 },
      ]).toArray(),
    ]);

    return {
      sources: sourceFacets.map((f: any) => ({ name: f._id || 'unknown', count: f.count })),
      seniorities: seniorityFacets.map((f: any) => ({ name: f._id, count: f.count })),
      locations: locationFacets.map((f: any) => ({ name: f._id, count: f.count })),
      departments: departmentFacets.map((f: any) => ({ name: f._id, count: f.count })),
    };
  }

  /**
   * Map a raw MongoDB document to a RecommendedJob.
   */
  private static mapToRecommended(
    doc: any,
    matchScore: number,
    matchBreakdown?: { skills: number; title: number; location: number; recency: number }
  ): RecommendedJob {
    return {
      _id: doc._id.toString(),
      title: doc.title,
      normalizedTitle: doc.normalizedTitle,
      company: doc.company,
      description: doc.description,
      descriptionText: doc.descriptionText,
      location: doc.location,
      department: doc.department,
      category: doc.category,
      employmentType: doc.employmentType,
      seniority: doc.seniority,
      salary: doc.salary,
      skills: doc.skills || [],
      postedAt: doc.postedAt,
      source: {
        primary: doc.source?.primary || 'unknown',
        secondary: doc.source?.secondary,
        sourceUrl: doc.source?.sourceUrl || '',
        applicationUrl: doc.source?.applicationUrl || '',
      },
      matchScore,
      matchBreakdown,
    };
  }
}
