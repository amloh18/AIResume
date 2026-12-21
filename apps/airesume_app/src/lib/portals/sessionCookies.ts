import { decryptToken, encryptToken } from '@/lib/auth/token-encryption';
import { getConnection } from '@/lib/database';
import User from '@/models/User';

export interface PortalCookieRecord {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}

export interface ParsedPortalSession {
  cookieHeader: string;
  cookies: PortalCookieRecord[];
  hasSession: boolean;
}

function normalizeSameSite(value: unknown): 'Strict' | 'Lax' | 'None' | undefined {
  if (typeof value !== 'string') return undefined;
  const lower = value.trim().toLowerCase();
  if (lower === 'strict') return 'Strict';
  if (lower === 'lax') return 'Lax';
  if (lower === 'none' || lower === 'no_restriction') return 'None';
  return undefined;
}

function parseCookieHeaderString(header: string, defaultDomain: string): PortalCookieRecord[] {
  const cleaned = header.replace(/^cookie:\s*/i, '').trim();
  if (!cleaned) return [];

  const result: PortalCookieRecord[] = [];
  for (const part of cleaned.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim();
    if (!name) continue;
    result.push({
      name,
      value,
      domain: defaultDomain,
      path: '/',
    });
  }
  return result;
}

/**
 * Parse decrypted session material (JSON `{ cookies, cookieHeader }` or raw HTTP `Cookie` string)
 * into a deduplicated Playwright-ready cookie list and HTTP `Cookie` header.
 */
export function parsePortalSessionPayload(
  raw: unknown,
  defaultDomain: string
): ParsedPortalSession {
  let payload: any = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { cookieHeader: '', cookies: [], hasSession: false };
    }
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        payload = JSON.parse(trimmed);
      } catch {
        payload = trimmed;
      }
    }
  }

  const deduped = new Map<string, PortalCookieRecord>();
  const addCookie = (c: Partial<PortalCookieRecord>) => {
    if (!c.name) return;
    const domain = String(c.domain || defaultDomain).trim() || defaultDomain;
    const path = String(c.path || '/').trim() || '/';
    const key = `${domain}|${c.name}|${path}`;
    deduped.set(key, {
      name: String(c.name),
      value: String(c.value ?? ''),
      domain,
      path,
      ...(typeof c.expires === 'number' && Number.isFinite(c.expires) ? { expires: c.expires } : {}),
      ...(typeof c.httpOnly === 'boolean' ? { httpOnly: c.httpOnly } : {}),
      ...(typeof c.secure === 'boolean' ? { secure: c.secure } : {}),
      ...(normalizeSameSite(c.sameSite) ? { sameSite: normalizeSameSite(c.sameSite) } : {}),
    });
  };

  if (typeof payload === 'string') {
    for (const c of parseCookieHeaderString(payload, defaultDomain)) addCookie(c);
  } else if (Array.isArray(payload)) {
    for (const c of payload) addCookie(c || {});
  } else if (payload && typeof payload === 'object') {
    if (Array.isArray(payload.cookies)) {
      for (const c of payload.cookies) addCookie(c || {});
    }
    if (typeof payload.cookieHeader === 'string' && deduped.size === 0) {
      for (const c of parseCookieHeaderString(payload.cookieHeader, defaultDomain)) addCookie(c);
    }
  }

  const cookies = Array.from(deduped.values());
  const headerByName = new Map<string, string>();
  for (const c of cookies) {
    headerByName.set(c.name, `${c.name}=${c.value}`);
  }
  const cookieHeader = Array.from(headerByName.values()).join('; ');

  return {
    cookieHeader,
    cookies,
    hasSession: cookies.length > 0,
  };
}

export function toPlaywrightCookies(cookies: PortalCookieRecord[]) {
  return cookies.map((c) => ({
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path || '/',
    ...(typeof c.expires === 'number' ? { expires: c.expires } : {}),
    ...(typeof c.httpOnly === 'boolean' ? { httpOnly: c.httpOnly } : {}),
    ...(typeof c.secure === 'boolean' ? { secure: c.secure } : {}),
    ...(c.sameSite ? { sameSite: c.sameSite } : {}),
  }));
}

/**
 * Load user session cookies for Naukri/Indeed from `PortalConnection.encryptedSessionState`
 * or fall back to legacy `User.naukriIntegration` / `User.indeedIntegration`.
 */
export async function loadPortalSession(
  userId: string,
  provider: 'naukri' | 'indeed',
  connection?: { encryptedSessionState?: string } | null
): Promise<ParsedPortalSession> {
  const defaultDomain = provider === 'naukri' ? '.naukri.com' : '.indeed.com';

  if (connection?.encryptedSessionState) {
    try {
      const decrypted = decryptToken(connection.encryptedSessionState);
      const parsed = parsePortalSessionPayload(decrypted, defaultDomain);
      if (parsed.hasSession) return parsed;
    } catch (error) {
      console.warn(`[${provider}] Could not decrypt PortalConnection.encryptedSessionState:`, error);
    }
  }

  try {
    await getConnection();
    const field = provider === 'naukri' ? 'naukriIntegration' : 'indeedIntegration';
    const user = (await User.findById(userId).select(field).lean()) as any;
    const jar = user?.[field]?.encryptedCookieJar;
    if (jar) {
      const decrypted = decryptToken(jar);
      const parsed = parsePortalSessionPayload(decrypted, defaultDomain);
      if (parsed.hasSession) return parsed;
    }
  } catch (error) {
    console.warn(`[${provider}] Could not load legacy user session jar:`, error);
  }

  return { cookieHeader: '', cookies: [], hasSession: false };
}

/**
 * Mirror connection state & session cookies onto `User.naukriIntegration` / `User.indeedIntegration`
 * so both PortalConnection-aware and legacy worker paths see the active user session.
 */
export async function mirrorSessionToUserIntegration(
  userId: string,
  provider: 'naukri' | 'indeed',
  opts: {
    sessionPayload?: unknown;
    email?: string;
    preferences?: {
      targetTitles?: string[];
      targetLocations?: string[];
      experienceYears?: number;
      minSalary?: number;
      remoteOnly?: boolean;
      dailyLimit?: number;
    };
    disconnected?: boolean;
  }
): Promise<void> {
  try {
    await getConnection();
    const field = provider === 'naukri' ? 'naukriIntegration' : 'indeedIntegration';
    const defaultDomain = provider === 'naukri' ? '.naukri.com' : '.indeed.com';
    const now = new Date();

    if (opts.disconnected) {
      await User.updateOne(
        { _id: userId },
        {
          $set: {
            [`${field}.enabled`]: false,
            [`${field}.sessionStatus`]: 'disconnected',
          },
          $unset: {
            [`${field}.encryptedCookieJar`]: 1,
          },
        }
      );
      return;
    }

    const parsed = opts.sessionPayload
      ? parsePortalSessionPayload(opts.sessionPayload, defaultDomain)
      : { cookieHeader: '', cookies: [], hasSession: false };

    const updateSet: Record<string, unknown> = {
      [`${field}.enabled`]: true,
      [`${field}.connectedAt`]: now,
      [`${field}.sessionStatus`]: parsed.hasSession ? 'active' : 'expired',
    };

    if (opts.email) {
      updateSet[`${field}.userEmail`] = opts.email;
    }
    if (parsed.hasSession) {
      const serialized = JSON.stringify({
        cookieHeader: parsed.cookieHeader,
        cookies: parsed.cookies,
      });
      updateSet[`${field}.encryptedCookieJar`] = encryptToken(serialized);
    }
    if (opts.preferences?.targetTitles?.length) {
      updateSet[`${field}.preferences.targetTitles`] = opts.preferences.targetTitles;
    }
    if (opts.preferences?.targetLocations?.length) {
      updateSet[`${field}.preferences.targetLocations`] = opts.preferences.targetLocations;
    }
    if (typeof opts.preferences?.dailyLimit === 'number') {
      updateSet[`${field}.preferences.dailyLimit`] = opts.preferences.dailyLimit;
    }
    if (provider === 'naukri' && typeof opts.preferences?.experienceYears === 'number') {
      updateSet[`${field}.preferences.experienceYears`] = opts.preferences.experienceYears;
    }
    if (provider === 'indeed') {
      if (typeof opts.preferences?.minSalary === 'number') {
        updateSet[`${field}.preferences.minSalary`] = opts.preferences.minSalary;
      }
      if (typeof opts.preferences?.remoteOnly === 'boolean') {
        updateSet[`${field}.preferences.remoteOnly`] = opts.preferences.remoteOnly;
      }
    }

    await User.updateOne({ _id: userId }, { $set: updateSet });
  } catch (error) {
    console.warn(`[${provider}] Failed to mirror session to User integration:`, error);
  }
}
