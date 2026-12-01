/**
 * Master (profile) CV identity.
 *
 * The profile CV is stored three different ways depending on when and where it
 * was written:
 *
 *   - `metadata.isMaster: true`  — what `/api/cvs/set-master` writes, and the flag
 *                                  most of the product reads
 *   - `isMaster: true`           — the legacy root field, still present on old documents
 *   - `cvType: 'master'`         — the Resume Enhancer's typed field, used by filters
 *
 * Both flags were also written as the *string* `'true'` at some point, so a query
 * that only matches the boolean misses real profiles.
 *
 * Reading only one of them is how a profile "disappears": choosing a new primary
 * profile set `metadata.isMaster` but left `cvType: 'standalone'`, so every screen
 * that filtered on `cvType` (the Documents tab's "Profile CV" filter, job
 * tailoring, the apply pipeline) stopped seeing a profile while the rest of the
 * app still believed one existed. Use these helpers instead of hand-rolled queries.
 */

export interface MasterCVCandidate {
  cvType?: string | null;
  isMaster?: unknown;
  metadata?: { isMaster?: unknown } | null;
}

/** Every stored representation of "this CV is the user's profile". */
export const MASTER_CV_CONDITIONS: Array<Record<string, unknown>> = [
  { 'metadata.isMaster': true },
  { 'metadata.isMaster': 'true' },
  { isMaster: true },
  { isMaster: 'true' },
  { cvType: 'master' },
];

/**
 * Build a Mongo filter that matches the user's Profile CV.
 *
 * `extra` is merged in. An existing `$or` is ANDed with the master conditions
 * rather than overwritten, so callers keep their own alternatives.
 */
export function masterCVFilter(extra: Record<string, any> = {}): Record<string, any> {
  const { $or, ...rest } = extra;

  if (!$or) {
    return { ...rest, $or: MASTER_CV_CONDITIONS };
  }

  return {
    ...rest,
    $and: [{ $or }, { $or: MASTER_CV_CONDITIONS }],
  };
}

/** Projection that keeps the fields the pipeline needs to tailor documents. */
export const MASTER_CV_PROJECTION =
  'title cvType templateId templateName templateData styling cvData metadata.isMaster metadata.updatedAt updatedAt';

/** In-memory equivalent of `masterCVFilter`, for documents already loaded. */
export function isMasterCV(cv: MasterCVCandidate | null | undefined): boolean {
  if (!cv) return false;
  const flag = cv.metadata?.isMaster;
  return (
    cv.cvType === 'master' ||
    flag === true ||
    flag === 'true' ||
    cv.isMaster === true ||
    cv.isMaster === 'true'
  );
}

/**
 * Patch that makes a CV the profile while keeping the typed field in step with
 * the flag. Applied by `/api/cvs/set-master`.
 */
export const AS_MASTER_PATCH = {
  'metadata.isMaster': true,
  isMaster: true,
  cvType: 'master',
} as const;

/**
 * Patch that demotes a profile that is no longer the primary one.
 *
 * Journey CVs are left alone: their type is what keeps them out of the user's
 * document library, and they are never Profile CVs to begin with.
 */
export const NOT_MASTER_PATCH = {
  'metadata.isMaster': false,
  isMaster: false,
  cvType: 'standalone',
} as const;
