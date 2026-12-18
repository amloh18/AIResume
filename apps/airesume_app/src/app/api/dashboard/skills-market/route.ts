import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/lib/database';
import { getAuthenticatedUser } from '@/lib/auth-helpers';
import mongoose from 'mongoose';
import CV from '@/models/CV';
import Job from '@/models/Job';
import { mixedIdFilter } from '@/lib/utils/mixed-id';

export async function GET(request: NextRequest) {
  try {
    await getConnection();

    const authResult = await getAuthenticatedUser();
    if (!authResult) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { userId } = authResult;

    // Fetch user's CVs and extract real skills (checking both cvData.skills and sections)
    const cvs = await CV.find({ userId: mixedIdFilter(userId) })
      .select('sections cvData.skills cvData.sections')
      .lean();

    const skillsMap = new Map<string, number>();
    const recordSkill = (skill: any) => {
      const raw = typeof skill === 'string' ? skill : skill?.name || skill?.title;
      const name = typeof raw === 'string' ? raw.trim() : '';
      if (name && name.length <= 40) {
        skillsMap.set(name, (skillsMap.get(name) || 0) + 1);
      }
    };

    cvs.forEach((cv: any) => {
      if (Array.isArray(cv?.cvData?.skills)) {
        cv.cvData.skills.forEach((grp: any) => {
          if (Array.isArray(grp?.keywords)) grp.keywords.forEach(recordSkill);
          else recordSkill(grp);
        });
      }
      const sections = cv.cvData?.sections || cv.sections || [];
      if (Array.isArray(sections)) {
        const skillsSection = sections.find((s: any) => s?.type === 'skills');
        if (Array.isArray(skillsSection?.content?.items)) {
          skillsSection.content.items.forEach(recordSkill);
        }
      }
    });

    const userSkills = Array.from(skillsMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([name]) => name);

    if (userSkills.length === 0) {
      return NextResponse.json({
        success: true,
        data: {
          skills: [],
          marketDemand: 0,
        },
      });
    }

    // Measure live demand across the most recent active catalog jobs
    const recentJobs = await Job.find({ status: 'active' })
      .sort({ scrapedAt: -1 })
      .limit(250)
      .select('title requirements skills descriptionText')
      .lean();

    const jobTexts = recentJobs.map((j: any) =>
      `${j.title || ''} ${(j.skills || []).join(' ')} ${(j.requirements || []).join(' ')} ${(j.descriptionText || '').slice(0, 1500)}`.toLowerCase()
    );
    const totalSampled = jobTexts.length;

    const topSkills = userSkills.map((name) => {
      const needle = name.toLowerCase();
      const hits = totalSampled > 0 ? jobTexts.filter((t) => t.includes(needle)).length : 0;
      const demand = totalSampled > 0 ? Math.min(100, Math.round((hits / totalSampled) * 100)) : 0;
      return {
        name,
        demand,
        matchedJobs: hits,
        trend: demand >= 25 ? 'up' : 'stable',
      };
    });

    const marketDemand =
      topSkills.length > 0
        ? Math.round(topSkills.reduce((sum, s) => sum + s.demand, 0) / topSkills.length)
        : 0;

    return NextResponse.json({
      success: true,
      data: {
        skills: topSkills,
        marketDemand,
        sampledJobs: totalSampled,
      },
    });

  } catch (error: any) {
    console.error('Skills market data error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch skills market data' },
      { status: 500 }
    );
  }
}
