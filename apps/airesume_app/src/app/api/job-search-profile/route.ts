/**
 * API Route: /api/job-search-profile
 * 
 * Canonical API for job-search preferences.
 * All job-search preference mutations must go through this endpoint.
 * 
 * GET: Retrieve user's job-search profile
 * PATCH: Update user's job-search profile (partial update)
 * POST: Create or replace user's job-search profile
 */

import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/utils/auth-helpers-api';
import { getConnection } from '@/lib/database';
import { JobSearchProfileService } from '@/lib/services/jobSearchProfileService';
import { AutoApplyQuotaService } from '@/lib/services/autoApplyQuotaService';
import User from '@/models/User';
import { isFeatureFlagEnabled, FEATURE_FLAGS } from '@/lib/feature-flags';

// Fields that must never be written by the client
const SYSTEM_FIELDS = new Set([
  '_id', 'id', 'userId', '__v', 'profileVersion', 'createdAt', 'updatedAt',
]);

async function prepareDailyAutoApplyFields(
  userId: string,
  payload: Record<string, any>
): Promise<{ error?: string; status?: number; sanitized: Record<string, any> }> {
  const clean = { ...payload };
  const daily = clean.dailyAutoApply;
  if (!daily || typeof daily !== 'object') {
    return { sanitized: clean };
  }

  delete clean.dailyAutoApply;

  const user = await User.findById(userId).select('subscription').lean();
  const plan = AutoApplyQuotaService.resolvePlan(user);

  if (daily.enabled === true && plan !== 'focused') {
    return {
      error: 'Daily automated job application is available on the Focused plan only.',
      status: 403,
      sanitized: clean,
    };
  }

  // If general Auto-Apply is being turned off explicitly, pause scheduled daily runs too
  const effectiveAutoApply = clean.autoApplyEnabled ?? clean.enabled;
  const effectiveDailyEnabled =
    effectiveAutoApply === false ? false : plan === 'focused' ? Boolean(daily.enabled) : false;

  clean['dailyAutoApply.enabled'] = effectiveDailyEnabled;
  if (typeof daily.dailyLimit === 'number') {
    clean['dailyAutoApply.dailyLimit'] = Math.max(1, Math.min(50, Math.round(daily.dailyLimit)));
  }
  if (typeof daily.windowStart === 'string') {
    clean['dailyAutoApply.windowStart'] = daily.windowStart.trim();
  }
  if (typeof daily.windowEnd === 'string') {
    clean['dailyAutoApply.windowEnd'] = daily.windowEnd.trim();
  }
  if (typeof daily.timezone === 'string' && daily.timezone.trim()) {
    clean['dailyAutoApply.timezone'] = daily.timezone.trim();
  }
  if (typeof daily.emailReportEnabled === 'boolean') {
    clean['dailyAutoApply.emailReportEnabled'] = daily.emailReportEnabled;
  }

  return { sanitized: clean };
}

function stripSystemFields(obj: Record<string, any>): Record<string, any> {
  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (!SYSTEM_FIELDS.has(key)) {
      clean[key] = value;
    }
  }
  return clean;
}

/**
 * GET /api/job-search-profile
 * Returns the user's job-search profile.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request);
    if (!auth || !auth.userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await getConnection();
    
    const profile = await JobSearchProfileService.getProfile(auth.userId);
    
    if (!profile) {
      return NextResponse.json({
        success: true,
        profile: null,
        message: 'No job-search profile found. Complete onboarding to create one.',
      });
    }

    return NextResponse.json({
      success: true,
      profile,
    });
  } catch (error: any) {
    console.error('Error fetching job-search profile:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch job-search profile' },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/job-search-profile
 * Partially update user's job-search profile.
 * Only the provided fields are updated.
 */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request);
    if (!auth || !auth.userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { updates } = body;

    if (!updates || typeof updates !== 'object') {
      return NextResponse.json(
        { error: 'Updates object required' },
        { status: 400 }
      );
    }

    await getConnection();

    // Strip system fields that must not be written by the client
    const cleanUpdates = stripSystemFields(updates);

    // Validate the updates
    const validationErrors = JobSearchProfileService.validateProfile(cleanUpdates);
    if (validationErrors.length > 0) {
      return NextResponse.json(
        { error: 'Validation failed', details: validationErrors },
        { status: 400 }
      );
    }

    const prepared = await prepareDailyAutoApplyFields(auth.userId, cleanUpdates);
    if (prepared.error) {
      return NextResponse.json(
        { error: prepared.error, code: 'FOCUSED_PLAN_REQUIRED' },
        { status: prepared.status || 403 }
      );
    }

    const profile = await JobSearchProfileService.patchProfile(auth.userId, prepared.sanitized);

    return NextResponse.json({
      success: true,
      profile,
      message: 'Job-search profile updated successfully',
    });
  } catch (error: any) {
    console.error('Error updating job-search profile:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to update job-search profile' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/job-search-profile
 * Create or replace user's job-search profile.
 * Used during onboarding to create initial profile.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request);
    if (!auth || !auth.userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { profileData } = body;

    if (!profileData || typeof profileData !== 'object') {
      return NextResponse.json(
        { error: 'Profile data object required' },
        { status: 400 }
      );
    }

    await getConnection();

    // Strip system fields that must not be written by the client
    const cleanProfileData = stripSystemFields(profileData);

    // Validate the profile data
    const validationErrors = JobSearchProfileService.validateProfile(cleanProfileData);
    if (validationErrors.length > 0) {
      return NextResponse.json(
        { error: 'Validation failed', details: validationErrors },
        { status: 400 }
      );
    }

    const prepared = await prepareDailyAutoApplyFields(auth.userId, cleanProfileData);
    if (prepared.error) {
      return NextResponse.json(
        { error: prepared.error, code: 'FOCUSED_PLAN_REQUIRED' },
        { status: prepared.status || 403 }
      );
    }

    const profile = await JobSearchProfileService.updateProfile(auth.userId, prepared.sanitized);

    return NextResponse.json({
      success: true,
      profile,
      message: 'Job-search profile created/updated successfully',
    });
  } catch (error: any) {
    console.error('Error creating job-search profile:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to create job-search profile' },
      { status: 500 }
    );
  }
}
