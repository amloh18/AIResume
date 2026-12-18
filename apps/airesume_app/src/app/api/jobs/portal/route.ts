/**
 * API Route: /api/jobs/portal
 * 
 * Fetches jobs from external job portals:
 * - Apify LinkedIn
 * - Apify Indeed
 * - SerpAPI Google Jobs
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth-helpers';
import PortalFetcherService, { JobSearchCriteria, JobListing } from '@/lib/services/portal-fetcher-service';
import QuotaService from '@/lib/services/quota-service';

export async function GET(request: NextRequest) {
  try {
    /*
      Identity from the session. The header path and the `demo-user-<timestamp>` fallback are gone: the
      fallback meant every call queried a brand-new, empty identity, so the response was fiction rather
      than anyone's real search.
    */
    const auth = await getAuthenticatedUser(request);
    if (!auth?.userId) {
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'User authentication required' } },
        { status: 401 }
      );
    }
    const userId = auth.userId;

    const searchParams = request.nextUrl.searchParams;

    // Parse query parameters
    const keywords = searchParams.get('keywords')?.split(',').filter(Boolean) || [];
    const location = searchParams.get('location') || '';
    const region = (searchParams.get('region') as 'UK' | 'India') || 'UK';
    const remoteOnly = searchParams.get('remote') === 'true';
    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '20');
    const useCache = searchParams.get('cache') !== 'false';
    const action = searchParams.get('action');

    // Build search criteria
    const criteria: JobSearchCriteria = {
      keywords: keywords.length > 0 ? keywords : ['software engineer', 'developer'],
      location,
      region,
      remoteOnly,
      page,
      limit,
    };

    // Get user's plan type (would come from user data in production)
    const planType = 'free' as const;

    let jobs: JobListing[] = [];
    let errorMessage = '';

    // Try to fetch from external APIs
    try {
      if (useCache) {
        try {
          jobs = await PortalFetcherService.fetchJobs(criteria, userId, planType);
        } catch (apiError: any) {
          errorMessage = apiError.message;
          console.error('Error fetching from external APIs:', apiError);
          // Fall back to cached jobs or sample data
          try {
            jobs = await PortalFetcherService.getCachedJobs(criteria);
          } catch {
            jobs = [];
          }
        }
      } else {
        jobs = await PortalFetcherService.fetchJobs(criteria, userId, planType);
      }
    } catch (apiError: any) {
      errorMessage = apiError.message;
      console.error('API fetch error:', apiError);
    }

    // Return real cached/live jobs only — never substitute fabricated sample listings.

    // Get quota status for response headers
    let quotaStatus;
    try {
      quotaStatus = await QuotaService.getQuotaDisplay(userId, planType);
    } catch {
      // Fallback if quota service fails
      quotaStatus = {
        hourly: { limit: 50, remaining: 50, used: 0 },
        daily: { limit: 100, remaining: 100, used: 0 },
        monthly: { limit: 500, remaining: 500, used: 0 },
        plan: 'free'
      };
    }

    // Return success response
    return NextResponse.json(
      {
        success: true,
        jobs: jobs.slice(0, limit),
        total: jobs.length,
        page,
        limit,
        hasMore: jobs.length > limit,
        quota: quotaStatus,
        message: errorMessage || null,
      },
      {
        status: 200,
        headers: {
          'X-RateLimit-Limit-Hourly': quotaStatus.hourly.limit.toString(),
          'X-RateLimit-Remaining-Hourly': quotaStatus.hourly.remaining.toString(),
          'X-RateLimit-Limit-Daily': quotaStatus.daily.limit.toString(),
          'X-RateLimit-Remaining-Daily': quotaStatus.daily.remaining.toString(),
        },
      }
    );

  } catch (error: any) {
    console.error('Error in jobs/portal API:', error);

    // Check if it's a quota error
    if (error.message?.includes('quota')) {
      return NextResponse.json(
        {
          success: false,
          error: error.message,
          code: 'QUOTA_EXCEEDED',
        },
        { status: 429 }
      );
    }

    return NextResponse.json(
      {
        success: false,
        jobs: [],
        total: 0,
        error: error.message || 'Failed to fetch portal jobs',
      },
      { status: 500 }
    );
  }
}

/**
 * POST /api/jobs/portal
 * 
 * Trigger a fresh fetch from external portals
 */
export async function POST(request: NextRequest) {
  try {
    // Identity from the session — see the note on GET.
    const auth = await getAuthenticatedUser(request);
    if (!auth?.userId) {
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'User authentication required' } },
        { status: 401 }
      );
    }
    const userId = auth.userId;

    const body = await request.json();

    const { keywords, location, region, remoteOnly } = body;

    // Build search criteria
    const criteria: JobSearchCriteria = {
      keywords: keywords || ['software engineer'],
      location: location || '',
      region: region || 'UK',
      remoteOnly: remoteOnly || false,
      limit: 50,
    };

    // Get plan type
    const planType = 'free' as const;

    const jobs: JobListing[] = await PortalFetcherService.fetchJobs(criteria, userId, planType);

    return NextResponse.json({
      success: true,
      jobs,
      count: jobs.length,
      message: `Fetched ${jobs.length} live jobs`,
    });

  } catch (error: any) {
    console.error('Error in jobs/portal POST:', error);

    return NextResponse.json(
      {
        success: false,
        jobs: [],
        count: 0,
        error: error?.message || 'Failed to fetch portal jobs',
      },
      { status: 502 }
    );
  }
}
