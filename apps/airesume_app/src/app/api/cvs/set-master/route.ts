import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getConnection } from '@/lib/database';
import { CV } from '@/models';
import { createErrorResponse } from '@/lib/db-utils';
import { AS_MASTER_PATCH, NOT_MASTER_PATCH } from '@/lib/cv/master-cv';
import mongoose from 'mongoose';

// PUT - Set a CV as profile CV
export async function PUT(request: NextRequest) {
  try {
    console.log('🔍 Set Profile CV API - Starting request');

    // Check authentication
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    await getConnection();
    console.log('🔍 Set Profile CV API - Database connected');
    
    const body = await request.json();
    const { cvId } = body;
    
    console.log('🔍 Set Profile CV API - Request body:', { cvId });

    if (!cvId) {
      return NextResponse.json(
        {
          success: false,
          message: 'CV ID is required'
        },
        { status: 400 }
      );
    }

    // Validate CV ID format
    let objectIdCvId;
    try {
      objectIdCvId = new mongoose.Types.ObjectId(cvId);
      console.log('🔍 Set Profile CV API - Valid CV ID:', objectIdCvId);
    } catch (error: any) {
      console.error('❌ Set Profile CV API - Invalid CV ID format:', cvId);
      return NextResponse.json(
        {
          success: false,
          message: 'Invalid CV ID format'
        },
        { status: 400 }
      );
    }

    // Find the CV to set as master
    const cvToSetMaster = await CV.findById(objectIdCvId);
    if (!cvToSetMaster) {
      return NextResponse.json(
        {
          success: false,
          message: 'CV not found'
        },
        { status: 404 }
      );
    }

    console.log('🔍 Set Profile CV API - Found CV:', cvToSetMaster.title);

    /*
      Demote every other profile.

      This only used to clear `metadata.isMaster`. It left `cvType: 'master'` on the
      old profile and never set it on the new one, so after "make primary" the app held
      two contradictory answers: the flag pointed at the new CV while every typed filter
      (the Documents tab's "Profile CV" view, tailoring, the apply pipeline) still
      resolved the old one — or, for a CV duplicated from a profile, nothing at all.
      Journey CVs keep their type; they are not profiles.
    */
    const othersQuery = {
      userId: cvToSetMaster.userId,
      _id: { $ne: objectIdCvId },
      $or: [
        { 'metadata.isMaster': true },
        { 'metadata.isMaster': 'true' },
        { isMaster: true },
        { isMaster: 'true' },
        { cvType: 'master' },
      ],
    };

    // Clear the flags everywhere first (a journey CV may carry a stale flag).
    await CV.updateMany(othersQuery, {
      $set: { 'metadata.isMaster': false, isMaster: false },
    });

    // Only a former profile is retyped. Journey CVs keep `cvType: 'journey'`, which is
    // what keeps them out of the user's document library.
    await CV.updateMany(
      { ...othersQuery, cvType: 'master' },
      { $set: { cvType: NOT_MASTER_PATCH.cvType } }
    );

    // Set the selected CV as master: flag *and* typed field, so every reader agrees.
    await CV.updateOne(
      { _id: objectIdCvId },
      { $set: { ...AS_MASTER_PATCH } }
    );
    cvToSetMaster.metadata.isMaster = true;
    cvToSetMaster.cvType = 'master';

    console.log('🔍 Set Profile CV API - Successfully set profile CV');

    return NextResponse.json({
      success: true,
      message: 'Profile CV set successfully',
      data: {
        cv: {
          id: cvToSetMaster._id,
          title: cvToSetMaster.title,
          isMaster: cvToSetMaster.metadata.isMaster,
          cvType: cvToSetMaster.cvType
        }
      }
    });

  } catch (error: any) {
    console.error('Set Profile CV error:', error);
    const errorResponse = createErrorResponse(error);
    
    return NextResponse.json(
      errorResponse,
      { status: errorResponse.statusCode || 500 }
    );
  }
}
