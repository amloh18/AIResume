import JobApplication from '@/models/JobApplication';

export const AUTO_ARCHIVE_AFTER_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Resolve when a job application actually entered the `applied` stage.
 *
 * Precedence:
 * 1. Explicit `appliedAt` timestamp recorded on transition to an applied-like stage
 * 2. Latest `statusHistory` / `stageHistory` entry for `'applied'`
 * 3. `applicationDate`
 * 4. `updatedAt` / `createdAt` fallback for legacy documents
 */
export function resolveAppliedStageDate(job: {
  appliedAt?: Date | string | null;
  applicationDate?: Date | string | null;
  statusHistory?: Array<{ status?: string; changedAt?: Date | string }>;
  stageHistory?: Array<{ stage?: string; changedAt?: Date | string }>;
  updatedAt?: Date | string | null;
  createdAt?: Date | string | null;
}): Date | null {
  const candidates: Array<Date | string | null | undefined> = [];

  if (job.appliedAt) candidates.push(job.appliedAt);

  if (Array.isArray(job.statusHistory)) {
    for (let i = job.statusHistory.length - 1; i >= 0; i -= 1) {
      const entry = job.statusHistory[i];
      if (entry?.status === 'applied' && entry.changedAt) {
        candidates.push(entry.changedAt);
        break;
      }
    }
  }

  if (Array.isArray(job.stageHistory)) {
    for (let i = job.stageHistory.length - 1; i >= 0; i -= 1) {
      const entry = job.stageHistory[i];
      if (entry?.stage === 'applied' && entry.changedAt) {
        candidates.push(entry.changedAt);
        break;
      }
    }
  }

  if (job.applicationDate) candidates.push(job.applicationDate);
  if (job.updatedAt) candidates.push(job.updatedAt);
  if (job.createdAt) candidates.push(job.createdAt);

  for (const raw of candidates) {
    if (!raw) continue;
    const parsed = raw instanceof Date ? raw : new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }

  return null;
}

/**
 * Automatically move `applied` jobs older than 30 days (since entering `applied`)
 * into `status: 'archived'` + `isArchived: true`.
 */
export async function autoArchiveStaleAppliedJobs(
  options?: { userFilter?: unknown; now?: Date; daysThreshold?: number }
): Promise<{ archivedCount: number; archivedIds: string[] }> {
  const now = options?.now ?? new Date();
  const days = options?.daysThreshold ?? AUTO_ARCHIVE_AFTER_DAYS;
  const cutoff = new Date(now.getTime() - days * DAY_MS);

  const query: Record<string, unknown> = {
    status: 'applied',
    $or: [
      { appliedAt: { $lte: cutoff } },
      {
        $and: [
          { $or: [{ appliedAt: { $exists: false } }, { appliedAt: null }] },
          {
            $or: [
              { applicationDate: { $lte: cutoff } },
              { updatedAt: { $lte: cutoff } },
              { createdAt: { $lte: cutoff } },
            ],
          },
        ],
      },
    ],
  };

  if (options?.userFilter !== undefined) {
    query.userId = options.userFilter;
  }

  const candidates = await JobApplication.find(query)
    .select('_id appliedAt applicationDate statusHistory stageHistory updatedAt createdAt')
    .lean() as Array<Record<string, any>>;

  if (!candidates || candidates.length === 0) {
    return { archivedCount: 0, archivedIds: [] };
  }

  const staleIds = candidates
    .filter((doc) => {
      const movedAt = resolveAppliedStageDate(doc);
      return movedAt !== null && movedAt.getTime() <= cutoff.getTime();
    })
    .map((doc) => doc._id);

  if (staleIds.length === 0) {
    return { archivedCount: 0, archivedIds: [] };
  }

  const reason = `Automatically archived ${days} days after moving to Applied stage`;

  const result = await JobApplication.updateMany(
    { _id: { $in: staleIds }, status: 'applied' },
    {
      $set: {
        status: 'archived',
        isArchived: true,
        archivedAt: now,
        archiveReason: 'auto_archived_after_30_days',
        updatedAt: now,
      },
      $push: {
        statusHistory: {
          status: 'archived',
          changedAt: now,
          previousStatus: 'applied',
          notes: reason,
        },
        stageHistory: {
          stage: 'archived',
          internalStatus: 'archived',
          changedAt: now,
          reason,
          source: 'system',
        },
      },
    }
  );

  return {
    archivedCount: result.modifiedCount ?? 0,
    archivedIds: staleIds.map((id) => String(id)),
  };
}
