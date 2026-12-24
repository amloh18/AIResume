import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getConnection } from '@/lib/database';
import MoriChat from '@/models/MoriChat';
import { getUnifiedMoriQuota } from '@/lib/services/moriQuotaService';
import { mixedIdFilter } from '@/lib/utils/mixed-id';

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await getConnection();

    // Get CV ID from search params if needed, or just all chats for user
    const { searchParams } = new URL(req.url);
    const cvId = searchParams.get('cvId');

    // `MoriChat.userId` / `.cvId` are `Schema.Types.Mixed` and therefore uncast (SB-06).
    const query: any = { userId: mixedIdFilter(session.user.id) };
    if (cvId) {
      query.cvId = mixedIdFilter(cvId);
    }

    const [chats, { quota }] = await Promise.all([
      MoriChat.find(query)
        .select('_id title updatedAt cvId')
        .sort({ updatedAt: -1 })
        .lean(),
      getUnifiedMoriQuota(session.user.id),
    ]);

    return NextResponse.json({
      chats,
      limitExhausted: quota.limitExhausted,
      planKey: quota.planKey,
      quota,
    });
  } catch (error: any) {
    console.error('Failed to fetch Mori Chat history:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
