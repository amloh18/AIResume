import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getConnection } from '@/lib/database/connection-manager';
import { Communication } from '@/models/Communication';
import { mixedIdFilter } from '@/lib/utils/mixed-id';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    await getConnection();
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const userId = session.user.id;
    const { searchParams } = new URL(request.url);

    const jobId = searchParams.get('jobId');
    const applicationId = searchParams.get('applicationId');
    const direction = searchParams.get('direction') as 'inbound' | 'outbound' | null;
    const classification = searchParams.get('classification');
    const status = searchParams.get('status');
    const limit = Math.min(parseInt(searchParams.get('limit') || '50', 10), 100);
    const skip = parseInt(searchParams.get('skip') || '0', 10);
    const sort = searchParams.get('sort') === 'asc' ? 1 : -1;

    /*
      `jobId` / `applicationId` are `Mixed` on the model, because writers store them in
      different shapes: the ingestion matcher saves the catalog id as a string, while the
      seeded and older rows hold an ObjectId. Filtering on the string form alone therefore
      silently returned nothing when the panel's "All tracker jobs" picker sent an id — the
      list looked empty rather than unfiltered. Match both shapes.
    */
    const idVariants = (value: string): any[] => {
      const variants: any[] = [value];
      if (mongoose.Types.ObjectId.isValid(value)) {
        variants.push(new mongoose.Types.ObjectId(value));
      }
      return variants;
    };

    const userFilter = mixedIdFilter(userId);
    const query: Record<string, any> = { userId: userFilter };
    if (jobId) query.jobId = { $in: idVariants(jobId) };
    if (applicationId) query.applicationId = { $in: idVariants(applicationId) };
    if (direction) query.direction = direction;
    if (classification) query.classification = classification;
    if (status) query.status = status;

    const [communications, total, unreadCount] = await Promise.all([
      Communication.find(query)
        .sort({ receivedAt: sort })
        .skip(skip)
        .limit(limit)
        .lean(),
      Communication.countDocuments(query),
      Communication.countDocuments({ userId: userFilter, isRead: false, direction: 'inbound' }),
    ]);

    return NextResponse.json({
      success: true,
      communications,
      total,
      unreadCount,
      data: { communications, total, unreadCount },
    });
  } catch (error: any) {
    console.error('Communications GET error:', error);
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
