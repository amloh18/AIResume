import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { authenticateRequest } from '@/lib/utils/auth-helpers-api';
import { getConnection } from '@/lib/database';
import AtsCredential from '@/models/AtsCredential';
import { decryptToken } from '@/lib/auth/token-encryption';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

function normalizeHost(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  try {
    return new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`).hostname.toLowerCase();
  } catch {
    return trimmed.replace(/^https?:\/\//, '').split('/')[0] || '';
  }
}

/**
 * GET /api/applications/credentials
 *
 * Lists the authenticated user's saved per-tenant ATS credentials (e.g. Workday).
 * Pass `?reveal=1&host=<tenantHost>` or `?reveal=1&id=<credentialId>` to decrypt
 * and return the password on explicit user action (never included in list mode).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request);
    if (!auth?.userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
    }

    await getConnection();

    const userIdFilter = mongoose.Types.ObjectId.isValid(auth.userId)
      ? { $in: [auth.userId, new mongoose.Types.ObjectId(auth.userId)] }
      : auth.userId;

    const host = normalizeHost(request.nextUrl.searchParams.get('host'));
    const id = (request.nextUrl.searchParams.get('id') || '').trim();
    const reveal = request.nextUrl.searchParams.get('reveal') === '1';

    if (reveal && (host || id)) {
      const query: Record<string, unknown> = { userId: userIdFilter };
      if (id && mongoose.Types.ObjectId.isValid(id)) {
        query._id = new mongoose.Types.ObjectId(id);
      } else if (host) {
        query.tenantHost = host;
      }

      const doc = (await AtsCredential.findOne(query).lean()) as any;
      if (!doc) {
        return NextResponse.json(
          { success: false, error: 'No saved employer login found' },
          { status: 404, headers: NO_STORE }
        );
      }

      let password = '';
      try {
        password = decryptToken(doc.encryptedPassword);
      } catch {
        return NextResponse.json(
          { success: false, error: 'Could not decrypt saved password' },
          { status: 500, headers: NO_STORE }
        );
      }

      return NextResponse.json(
        {
          success: true,
          credential: {
            id: String(doc._id),
            atsType: doc.atsType,
            tenantHost: doc.tenantHost,
            company: doc.company,
            email: doc.email,
            password,
            status: doc.status,
            verifiedAt: doc.verifiedAt,
            lastUsedAt: doc.lastUsedAt,
          },
        },
        { headers: NO_STORE }
      );
    }

    const filter: Record<string, unknown> = { userId: userIdFilter };
    if (host) filter.tenantHost = host;

    const docs = await AtsCredential.find(filter)
      .select({ encryptedPassword: 0 })
      .sort({ updatedAt: -1 })
      .lean();

    return NextResponse.json(
      {
        success: true,
        credentials: (docs as any[]).map((doc) => ({
          id: String(doc._id),
          atsType: doc.atsType,
          tenantHost: doc.tenantHost,
          company: doc.company,
          email: doc.email,
          status: doc.status,
          verifiedAt: doc.verifiedAt,
          lastUsedAt: doc.lastUsedAt,
          updatedAt: doc.updatedAt,
        })),
      },
      { headers: NO_STORE }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load saved credentials' },
      { status: 500, headers: NO_STORE }
    );
  }
}
