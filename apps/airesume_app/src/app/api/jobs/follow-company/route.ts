import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth-helpers';
import { getCronSecrets } from '@/lib/auth/cronAuth';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const auth = await getAuthenticatedUser();
  if (!auth?.userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const companyUrlOrSlug = String(body.url || body.companyName || '').trim();
  if (!companyUrlOrSlug) {
    return NextResponse.json({ error: 'url or companyName is required' }, { status: 400 });
  }

  const ingestionUrl = (
    process.env.INGESTION_WORKER_URL ||
    process.env.WORKER_INGESTION_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const secret = getCronSecrets()[0];

  if (!ingestionUrl || !secret) {
    return NextResponse.json({ error: 'Ingestion worker unavailable' }, { status: 503 });
  }

  const upstream = await fetch(`${ingestionUrl}/api/targets`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      url: body.url,
      atsType: body.atsType,
      slugOrTenant: body.slugOrTenant,
      companyName: body.companyName,
      tier: 'hot',
    }),
    signal: AbortSignal.timeout(5000),
  });

  const data = await upstream.json().catch(() => ({ ok: upstream.ok }));
  return NextResponse.json(data, { status: upstream.ok ? 200 : upstream.status });
}
