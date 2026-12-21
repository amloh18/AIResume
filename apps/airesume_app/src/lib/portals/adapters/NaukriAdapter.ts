import { BasePortalAdapter } from './BasePortalAdapter';
import {
  PortalCapabilities,
  PortalConnectionCompleteRequest,
  PortalConnectionValidationResult,
  PortalSyncOptions,
  NormalizedPortalJob,
} from '../types';
import {
  PortalProvider,
  PortalAuthMethod,
  IPortalConnection,
} from '@/models/PortalConnection';
import {
  loadPortalSession,
  mirrorSessionToUserIntegration,
  toPlaywrightCookies,
} from '@/lib/portals/sessionCookies';
import { acquirePlaywrightBrowser, createStealthContext } from '@/lib/services/browserService';

function toNaukriSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeNaukriApiJob(item: any): NormalizedPortalJob | null {
  if (!item || !item.title) return null;
  const rawId = item.jobId ?? item.id ?? '';
  const externalId = rawId ? `naukri-${String(rawId)}` : `naukri-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const jdUrl = typeof item.jdURL === 'string' && item.jdURL.length > 0
    ? (item.jdURL.startsWith('http') ? item.jdURL : `https://www.naukri.com${item.jdURL.startsWith('/') ? '' : '/'}${item.jdURL}`)
    : `https://www.naukri.com/job-listings-${rawId}`;

  const placeholders = Array.isArray(item.placeholders) ? item.placeholders : [];
  const findPlaceholder = (type: string) =>
    placeholders.find((p: any) => p?.type === type)?.label || '';

  const location = findPlaceholder('location') || item.location || 'India';
  const salaryLabel = findPlaceholder('salary') || item.salary || '';
  const expLabel = findPlaceholder('experience') || item.experience || '';
  const tags = typeof item.tagsAndSkills === 'string'
    ? item.tagsAndSkills.split(',').map((s: string) => s.trim()).filter(Boolean)
    : [];

  const descParts = [
    item.jobDescription ? String(item.jobDescription).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '',
    expLabel ? `Experience: ${expLabel}` : '',
    salaryLabel ? `Salary: ${salaryLabel}` : '',
    tags.length > 0 ? `Skills: ${tags.join(', ')}` : '',
  ].filter(Boolean);

  return {
    externalId,
    provider: 'naukri',
    title: String(item.title).trim(),
    company: String(item.companyName || 'Employer on Naukri').trim(),
    companyLogo: typeof item.logoPathV3 === 'string' ? item.logoPathV3 : item.logoPath || undefined,
    location: String(location).trim() || 'India',
    description: descParts.join('\n\n') || `${item.title} at ${item.companyName || 'Employer'}`,
    jobUrl: jdUrl,
    remote: /remote|work from home|wfh/i.test(`${location} ${item.title}`),
    atsType: 'naukri',
    postedDate: item.createdDate ? new Date(Number(item.createdDate) || item.createdDate) : new Date(),
    metadata: {
      keywords: tags,
      country: 'IN',
      experience: expLabel || undefined,
      salaryText: salaryLabel || undefined,
    },
  };
}

export class NaukriAdapter extends BasePortalAdapter {
  readonly provider: PortalProvider = 'naukri';
  readonly defaultAuthMethod: PortalAuthMethod = 'browser_session';

  getCapabilities(): PortalCapabilities {
    return {
      jobDiscovery: true,
      jobDetails: true,
      jobSave: true,
      application: true,
      applicationStatus: true,
      messaging: false,
    };
  }

  async completeConnection(
    userId: string,
    request: PortalConnectionCompleteRequest
  ): Promise<{
    connection: IPortalConnection;
    validation: PortalConnectionValidationResult;
  }> {
    const email = request.accountEmail?.trim() || undefined;
    const displayName = request.displayName?.trim() || undefined;

    const connection = await this.markConnected(userId, {
      authMethod: this.defaultAuthMethod,
      account: {
        email,
        displayName,
        portalUserId: email,
      },
      sessionPayload: request.sessionPayload,
      sessionTtlDays: 30,
      syncIntervalMinutes: 30,
      preferences: {
        targetTitles: request.preferences?.targetTitles?.length
          ? request.preferences.targetTitles
          : ['Software Engineer', 'Full Stack Developer', 'Frontend Developer', 'Backend Developer'],
        targetLocations: request.preferences?.targetLocations?.length
          ? request.preferences.targetLocations
          : ['Bangalore', 'Remote', 'Hyderabad', 'Mumbai', 'Pune'],
        experienceYears: request.preferences?.experienceYears ?? 3,
        minSalary: request.preferences?.minSalary ?? 0,
        dailyLimit: request.preferences?.dailyLimit ?? 25,
        autoApplyEnabled: false,
      },
    });

    await mirrorSessionToUserIntegration(userId, 'naukri', {
      sessionPayload: request.sessionPayload,
      email,
      preferences: request.preferences,
    });

    return {
      connection,
      validation: {
        valid: true,
        status: 'connected',
        health: 'healthy',
        account: {
          email,
          displayName,
          portalUserId: email,
        },
      },
    };
  }

  async validateConnection(
    connection: IPortalConnection
  ): Promise<PortalConnectionValidationResult> {
    const session = await loadPortalSession(String(connection.userId), 'naukri', connection);
    const isConnected = connection.status === 'connected';
    return {
      valid: isConnected,
      status: isConnected ? 'connected' : 'disconnected',
      health: !isConnected ? 'disconnected' : session.hasSession ? 'healthy' : 'reauth_required',
      account: connection.account,
      ...(isConnected && !session.hasSession
        ? {
            errorCode: 'SESSION_MISSING',
            errorMessage: 'Reconnect with your browser session so BuildAIResume can fetch Naukri jobs.',
            requiresUserAction: true,
          }
        : {}),
    };
  }

  async disconnect(connection: IPortalConnection): Promise<boolean> {
    const ok = await super.disconnect(connection);
    await mirrorSessionToUserIntegration(String(connection.userId), 'naukri', {
      disconnected: true,
    });
    return ok;
  }

  /**
   * Fetch Naukri jobs using the user's captured browser session cookies.
   * Tries Naukri's authenticated search JSON endpoint first, then falls back to Playwright
   * with the user's injected session cookies when anti-bot protection challenges plain fetch.
   */
  async fetchJobs(
    connection: IPortalConnection,
    options?: PortalSyncOptions
  ): Promise<{
    jobs: NormalizedPortalJob[];
    cursor?: string;
    hasMore?: boolean;
    sessionRequired?: boolean;
  }> {
    const session = await loadPortalSession(String(connection.userId), 'naukri', connection);
    if (!session.hasSession) {
      return { jobs: [], hasMore: false, sessionRequired: true };
    }

    const keywords =
      options?.searchCriteria?.keywords?.filter(Boolean) ||
      connection.preferences?.targetTitles?.filter(Boolean) ||
      ['Software Engineer'];
    const location =
      options?.searchCriteria?.locations?.[0] ||
      connection.preferences?.targetLocations?.[0] ||
      'India';
    const limit = Math.min(options?.limit || 25, 30);

    const results: NormalizedPortalJob[] = [];
    const seenIds = new Set<string>();

    for (const keyword of keywords.slice(0, 2)) {
      if (results.length >= limit) break;

      const batchLimit = Math.max(10, limit - results.length);
      let fetched = await this.fetchViaHttpApi(keyword, location, session.cookieHeader, batchLimit);
      if (fetched.length === 0) {
        fetched = await this.fetchViaPlaywright(keyword, location, session.cookies, batchLimit);
      }

      for (const job of fetched) {
        if (seenIds.has(job.externalId)) continue;
        seenIds.add(job.externalId);
        results.push(job);
        if (results.length >= limit) break;
      }
    }

    return {
      jobs: results,
      hasMore: results.length >= limit,
    };
  }

  private async fetchViaHttpApi(
    keyword: string,
    location: string,
    cookieHeader: string,
    limit: number
  ): Promise<NormalizedPortalJob[]> {
    const slugKw = toNaukriSlug(keyword);
    const slugLoc = toNaukriSlug(location);
    const seoKey = slugLoc ? `${slugKw}-jobs-in-${slugLoc}` : `${slugKw}-jobs`;
    const url =
      `https://www.naukri.com/jobapi/v3/search?noOfResults=${limit}` +
      `&urlType=search_by_keyword&searchType=adv` +
      `&keyword=${encodeURIComponent(keyword)}` +
      (location && location.toLowerCase() !== 'remote' ? `&location=${encodeURIComponent(location)}` : '') +
      `&seoKey=${encodeURIComponent(seoKey)}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          appid: '109',
          systemid: 'Naukri',
          clientid: 'd3eb4292b02a',
          Cookie: cookieHeader,
          Referer: `https://www.naukri.com/${seoKey}`,
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        },
        signal: controller.signal,
      });
      if (!res.ok) return [];
      const data = await res.json().catch(() => null);
      const list = Array.isArray(data?.jobDetails) ? data.jobDetails : [];
      return list
        .map((item: any) => normalizeNaukriApiJob(item))
        .filter((j: NormalizedPortalJob | null): j is NormalizedPortalJob => Boolean(j));
    } catch {
      return [];
    } finally {
      clearTimeout(timeout);
    }
  }

  private async fetchViaPlaywright(
    keyword: string,
    location: string,
    cookies: ReturnType<typeof toPlaywrightCookies> extends infer T ? any[] : never,
    limit: number
  ): Promise<NormalizedPortalJob[]> {
    let browser: any = null;
    let ctx: any = null;
    let page: any = null;
    let mode: 'remote-cdp' | 'local-launch' = 'remote-cdp';

    try {
      const acquired = await acquirePlaywrightBrowser();
      browser = acquired.browser;
      mode = acquired.mode;

      ctx = await createStealthContext(browser);
      if (cookies.length > 0) {
        await ctx.addCookies(toPlaywrightCookies(cookies));
      }

      page = await ctx.newPage();
      const capturedApiJobs: NormalizedPortalJob[] = [];

      page.on('response', async (response: any) => {
        try {
          if (!response.url().includes('/jobapi/v3/search') || response.status() !== 200) return;
          const json = await response.json().catch(() => null);
          const list = Array.isArray(json?.jobDetails) ? json.jobDetails : [];
          for (const item of list) {
            const normalized = normalizeNaukriApiJob(item);
            if (normalized) capturedApiJobs.push(normalized);
          }
        } catch {
          // ignore response parse errors
        }
      });

      const slugKw = toNaukriSlug(keyword);
      const slugLoc = toNaukriSlug(location);
      const searchUrl =
        location && location.toLowerCase() !== 'remote'
          ? `https://www.naukri.com/${slugKw}-jobs-in-${slugLoc}`
          : `https://www.naukri.com/${slugKw}-jobs`;

      await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page
        .waitForSelector('.srp-jobtuple-wrapper, article.jobTuple, .cust-job-tuple', { timeout: 6000 })
        .catch(() => {});

      if (capturedApiJobs.length > 0) {
        return capturedApiJobs.slice(0, limit);
      }

      const domJobs = await page.evaluate((maxItems: number) => {
        const cards = Array.from(
          document.querySelectorAll('.srp-jobtuple-wrapper, article.jobTuple, .cust-job-tuple')
        ).slice(0, maxItems);

        return cards.map((card) => {
          const titleEl = card.querySelector('a.title, .row1 a, a[title]') as HTMLAnchorElement | null;
          const companyEl = card.querySelector('a.comp-name, .comp-name, .companyInfo a') as HTMLElement | null;
          const locEl = card.querySelector('.locWdth, .loc-wrap, .location') as HTMLElement | null;
          const salEl = card.querySelector('.sal-wrap, .salary') as HTMLElement | null;
          const expEl = card.querySelector('.expwdth, .exp') as HTMLElement | null;
          const descEl = card.querySelector('.job-desc') as HTMLElement | null;

          const href = titleEl?.href || '';
          const attrId = card.getAttribute('data-job-id') || '';
          const urlIdMatch = href.match(/-(\d{6,})(?:\?|$)/) || href.match(/jobId=([a-zA-Z0-9]+)/i);
          const id = attrId || urlIdMatch?.[1] || '';

          return {
            id,
            title: titleEl?.textContent?.trim() || '',
            company: companyEl?.textContent?.trim() || '',
            location: locEl?.textContent?.trim() || 'India',
            salary: salEl?.textContent?.trim() || '',
            experience: expEl?.textContent?.trim() || '',
            description: descEl?.textContent?.trim() || '',
            jobUrl: href,
          };
        });
      }, limit);

      return domJobs
        .filter((j: any) => j.title && j.jobUrl)
        .map((j: any) => ({
          externalId: j.id ? `naukri-${j.id}` : `naukri-${toNaukriSlug(j.company)}-${toNaukriSlug(j.title)}`,
          provider: 'naukri' as const,
          title: j.title,
          company: j.company || 'Employer on Naukri',
          location: j.location || 'India',
          description: [j.description, j.experience ? `Experience: ${j.experience}` : '', j.salary ? `Salary: ${j.salary}` : '']
            .filter(Boolean)
            .join('\n\n') || `${j.title} at ${j.company || 'Employer'}`,
          jobUrl: j.jobUrl,
          remote: /remote|work from home|wfh/i.test(`${j.location} ${j.title}`),
          atsType: 'naukri',
          postedDate: new Date(),
          metadata: {
            country: 'IN',
            experience: j.experience || undefined,
            salaryText: j.salary || undefined,
          },
        }));
    } catch (error: any) {
      console.warn('[NaukriAdapter] Playwright fetch error:', error?.message || error);
      return [];
    } finally {
      await page?.close().catch(() => {});
      await ctx?.close().catch(() => {});
      if (browser && mode === 'local-launch') {
        await browser.close().catch(() => {});
      } else if (browser && mode === 'remote-cdp') {
        await browser.close().catch(() => {});
      }
    }
  }
}
