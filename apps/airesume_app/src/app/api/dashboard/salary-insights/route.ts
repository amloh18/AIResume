import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/lib/database';
import { getAuthenticatedUser } from '@/lib/auth-helpers';
import mongoose from 'mongoose';
import Job from '@/models/Job';
import JobApplication from '@/models/JobApplication';
import { mixedIdFilter } from '@/lib/utils/mixed-id';

export async function GET(request: NextRequest) {
  try {
    await getConnection();

    const authResult = await getAuthenticatedUser();
    if (!authResult) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { userId } = authResult;
    const userObjectId = new mongoose.Types.ObjectId(userId);
    const userFilter = mixedIdFilter(userId);

    const User = mongoose.models.User;
    const user = (await User.findById(userObjectId).select('region location country subscription').lean()) as any;

    const regionRaw = String(user?.country || user?.region || user?.location || '').toLowerCase();
    const currency =
      /\b(india|ind)\b/i.test(regionRaw)
        ? 'INR'
        : /\b(uk|united kingdom|gb|britain)\b/i.test(regionRaw)
          ? 'GBP'
          : 'USD';

    // 1. Prefer real salaries from user's tracked job applications
    const appJobs = await JobApplication.find({
      userId: userFilter,
      'salary.min': { $gt: 0 },
    })
      .select('salary jobTitle company')
      .lean();

    let sourceSalaries: number[] = appJobs
      .map((j: any) => (j.salary.min + (j.salary.max || j.salary.min)) / 2)
      .filter((n: number) => Number.isFinite(n) && n > 0);
    let resolvedCurrency = appJobs[0]?.salary?.currency || currency;

    // 2. If user has no tracked jobs with salary, derive real market figures from active catalog listings
    if (sourceSalaries.length === 0) {
      const catalogQuery: Record<string, any> = {
        status: 'active',
        'salary.min': { $gt: 0 },
      };
      if (resolvedCurrency !== 'USD') {
        catalogQuery['salary.currency'] = resolvedCurrency;
      }
      const catalogJobs = await Job.find(catalogQuery)
        .sort({ scrapedAt: -1 })
        .limit(200)
        .select('salary')
        .lean();

      sourceSalaries = catalogJobs
        .map((j: any) => (j.salary.min + (j.salary.max || j.salary.min)) / 2)
        .filter((n: number) => Number.isFinite(n) && n > 0);

      if (sourceSalaries.length > 0 && catalogJobs[0]?.salary?.currency) {
        resolvedCurrency = catalogJobs[0].salary.currency;
      }
    }

    if (sourceSalaries.length === 0) {
      return NextResponse.json({
        success: true,
        data: {
          average: 0,
          min: 0,
          max: 0,
          currency: resolvedCurrency,
          percentile: null,
          sampleSize: 0,
        },
      });
    }

    const sorted = [...sourceSalaries].sort((a, b) => a - b);
    const averageSalary = sorted.reduce((a, b) => a + b, 0) / sorted.length;
    const minSalary = sorted[0];
    const maxSalary = sorted[sorted.length - 1];
    const belowOrEqualAvg = sorted.filter((s) => s <= averageSalary).length;
    const percentile = sorted.length >= 3 ? Math.round((belowOrEqualAvg / sorted.length) * 100) : null;

    return NextResponse.json({
      success: true,
      data: {
        average: Math.round(averageSalary),
        min: Math.round(minSalary),
        max: Math.round(maxSalary),
        currency: resolvedCurrency,
        percentile,
        sampleSize: sorted.length,
      },
    });

  } catch (error: any) {
    console.error('Salary insights error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch salary insights' },
      { status: 500 }
    );
  }
}
