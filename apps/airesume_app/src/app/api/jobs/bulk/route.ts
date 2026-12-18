// @ts-nocheck pre-existing type escape — removal tracked as R14 in docs/application-automation/fix-tasks.md
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/lib/database';
import { getAuthenticatedUser } from '@/lib/auth-helpers';
import { mixedIdFilter } from '@/lib/utils/mixed-id';
import JobApplication from '@/models/JobApplication';
import ApplicationJourney from '@/models/ApplicationJourney';
import CV from '@/models/CV';
import CoverLetter from '@/models/CoverLetter';
import TemporaryCVDraft from '@/models/TemporaryCVDraft';
import Notification from '@/models/Notification';
import ApplicationQueue from '@/models/ApplicationQueue';
import ApplicationEvent from '@/models/ApplicationEvent';
import { isMasterCV } from '@/lib/cv/master-cv';
import mongoose from 'mongoose';

export async function POST(request: NextRequest) {
  try {
    await getConnection();
    
    const authResult = await getAuthenticatedUser();
    if (!authResult) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const userId = authResult.userId;
    const body = await request.json();
    const { operation, jobIds, updates } = body;

    if (!operation || !jobIds || !Array.isArray(jobIds) || jobIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Invalid request. Operation and jobIds are required.' },
        { status: 400 }
      );
    }

    // Validate that all jobs belong to the user
    const jobs = await JobApplication.find({
      _id: { $in: jobIds.map((id: string) => new mongoose.Types.ObjectId(id)) },
      userId: mixedIdFilter(userId)
    });

    if (jobs.length !== jobIds.length) {
      return NextResponse.json(
        { success: false, error: 'Some jobs not found or unauthorized' },
        { status: 403 }
      );
    }

    let result;

    switch (operation) {
      case 'updateStatus':
        if (!updates?.status) {
          return NextResponse.json(
            { success: false, error: 'Status is required for updateStatus operation' },
            { status: 400 }
          );
        }
        result = await JobApplication.updateMany(
          { _id: { $in: jobIds.map((id: string) => new mongoose.Types.ObjectId(id)) } },
          { $set: { status: updates.status, updatedAt: new Date() } }
        );
        break;

      case 'updatePriority':
        if (!updates?.priority) {
          return NextResponse.json(
            { success: false, error: 'Priority is required for updatePriority operation' },
            { status: 400 }
          );
        }
        result = await JobApplication.updateMany(
          { _id: { $in: jobIds.map((id: string) => new mongoose.Types.ObjectId(id)) } },
          { $set: { priority: updates.priority, updatedAt: new Date() } }
        );
        break;

      case 'addTags':
        if (!updates?.tags || !Array.isArray(updates.tags)) {
          return NextResponse.json(
            { success: false, error: 'Tags array is required for addTags operation' },
            { status: 400 }
          );
        }
        result = await JobApplication.updateMany(
          { _id: { $in: jobIds.map((id: string) => new mongoose.Types.ObjectId(id)) } },
          { 
            $addToSet: { tags: { $each: updates.tags } },
            $set: { updatedAt: new Date() }
          }
        );
        break;

      case 'delete': {
        const objectIds = jobIds.map((id: string) => new mongoose.Types.ObjectId(id));
        const jobIdStrings = jobIds.map((id: string) => String(id));
        const jobIdCandidates = [...objectIds, ...jobIdStrings];

        // Cascade cleanup mirrors DELETE /api/jobs/[id] so bulk deletes never leave stale CVs/journeys behind
        const journeys = await ApplicationJourney.find({
          jobId: { $in: jobIdCandidates },
          userId: mixedIdFilter(userId),
        }).lean();

        const journeyIds = journeys.map((j: any) => j._id);
        const journeyIdCandidates = [...journeyIds, ...journeyIds.map((jId) => jId.toString())];

        const linkedCvIds = journeys
          .map((j: any) => j.cvId)
          .filter((id: any) => id && mongoose.isValidObjectId(String(id)))
          .map((id: any) => new mongoose.Types.ObjectId(String(id)));
        const linkedCoverLetterIds = journeys
          .map((j: any) => j.coverLetterId)
          .filter((id: any) => id && mongoose.isValidObjectId(String(id)))
          .map((id: any) => new mongoose.Types.ObjectId(String(id)));

        // Never delete a Profile/Master CV during cascade
        const cvOrConditions: any[] = [];
        if (linkedCvIds.length > 0) cvOrConditions.push({ _id: { $in: linkedCvIds } });
        if (journeyIdCandidates.length > 0) cvOrConditions.push({ journeyId: { $in: journeyIdCandidates } });

        if (cvOrConditions.length > 0) {
          const candidateCvs = await CV.find({
            userId: mixedIdFilter(userId),
            $or: cvOrConditions,
          }).select('_id cvType isMaster metadata.isMaster').lean();

          const deletableCvIds = candidateCvs
            .filter((cv: any) => !isMasterCV(cv))
            .map((cv: any) => cv._id);

          if (deletableCvIds.length > 0) {
            await CV.deleteMany({ _id: { $in: deletableCvIds } });
            const deletableCvCandidates = [...deletableCvIds, ...deletableCvIds.map((cid) => cid.toString())];
            await TemporaryCVDraft.deleteMany({
              userId: mixedIdFilter(userId),
              cvId: { $in: deletableCvCandidates },
            });
          }
        }

        const clOrConditions: any[] = [{ jobId: { $in: jobIdCandidates } }];
        if (linkedCoverLetterIds.length > 0) clOrConditions.push({ _id: { $in: linkedCoverLetterIds } });
        if (journeyIdCandidates.length > 0) clOrConditions.push({ journeyId: { $in: journeyIdCandidates } });
        await CoverLetter.deleteMany({ userId: mixedIdFilter(userId), $or: clOrConditions });

        if (journeyIds.length > 0) {
          await ApplicationJourney.deleteMany({ _id: { $in: journeyIds } });
        }

        await Promise.all([
          TemporaryCVDraft.deleteMany({
            userId: mixedIdFilter(userId),
            $or: [
              { jobId: { $in: jobIdCandidates } },
              ...(journeyIdCandidates.length > 0 ? [{ journeyId: { $in: journeyIdCandidates } }] : []),
            ],
          }),
          ApplicationQueue.deleteMany({
            userId: mixedIdFilter(userId),
            applicationId: { $in: jobIdCandidates },
          }),
          ApplicationEvent.deleteMany({
            userId: mixedIdFilter(userId),
            applicationId: { $in: jobIdCandidates },
          }),
          Notification.deleteMany({
            userId: String(userId),
            'metadata.jobId': { $in: jobIdStrings },
          }),
        ]);

        result = await JobApplication.deleteMany({
          _id: { $in: objectIds },
          userId: mixedIdFilter(userId),
        });
        break;
      }

      default:
        return NextResponse.json(
          { success: false, error: `Unknown operation: ${operation}` },
          { status: 400 }
        );
    }

    return NextResponse.json({
      success: true,
      data: {
        operation,
        affectedCount: result.modifiedCount || result.deletedCount || 0,
        jobIds
      }
    });
  } catch (error) {
    console.error('Error performing bulk operation:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to perform bulk operation' },
      { status: 500 }
    );
  }
}

