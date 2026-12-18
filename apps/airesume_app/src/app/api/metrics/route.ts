import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/lib/database';
import { User, Job, JobApplication } from '@/models';

export async function GET(request: NextRequest) {
  try {
    await getConnection();

    const [
      totalUsers,
      activeUsers,
      totalJobs,
      totalApplications,
      positiveOutcomes,
      landedOffers,
    ] = await Promise.all([
      User.countDocuments({}),
      User.countDocuments({ 'subscription.status': 'active' }),
      Job.countDocuments({}),
      JobApplication.countDocuments({}),
      JobApplication.countDocuments({
        $or: [
          { currentStage: { $in: ['interview', 'offer', 'accepted'] } },
          { status: { $in: ['interview', 'offer', 'accepted'] } },
        ],
      }),
      JobApplication.countDocuments({
        $or: [
          { currentStage: { $in: ['offer', 'accepted'] } },
          { status: { $in: ['offer', 'accepted'] } },
        ],
      }),
    ]);

    const successRate =
      totalApplications > 0 ? Math.round((positiveOutcomes / totalApplications) * 100) : 0;

    const metrics = {
      totalUsers,
      activeUsers,
      totalJobs,
      totalApplications,
      successRate,
      jobsLanded: landedOffers,
    };

    return NextResponse.json(metrics);
  } catch (error) {
    console.error('Error fetching metrics:', error);
    return NextResponse.json(
      { error: 'Failed to fetch metrics' },
      { status: 500 }
    );
  }
}