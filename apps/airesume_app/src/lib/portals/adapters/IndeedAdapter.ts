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

function resolveIndeedLocale(location: string): { host: string; countryCode: string; jobSpyCountry: string } {
  const lower = location.toLowerCase();
  if (/india|bangalore|bengaluru|mumbai|delhi|hyderabad|pune|chennai|noida|gurgaon/.test(lower)) {
    return { host: 'in.indeed.com', countryCode: 'IN', jobSpyCountry: 'India' };
  }
  if (/\buk\b|united kingdom|london|manchester|birmingham/.test(lower)) {
    return { host: 'uk.indeed.com', countryCode: 'GB', jobSpyCountry: 'UK' };
  }
  if (/canada|toronto|vancouver|montreal/.test(lower)) {
    return { host: 'ca.indeed.com', countryCode: 'CA', jobSpyCountry: 'Canada' };
  }
  return { host: 'www.indeed.com', countryCode: 'US', jobSpyCountry: 'USA' };
}

export class IndeedAdapter extends BasePortalAdapter {
  readonly provider: PortalProvider = 'indeed';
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
          : ['Software Engineer', 'Full Stack Developer', 'Cloud Architect'],
        targetLocations: request.preferences?.targetLocations?.length
          ? request.preferences.targetLocations
          : ['India', 'Remote', 'United States'],
        experienceYears: request.preferences?.experienceYears ?? 3,
        minSalary: request.preferences?.minSalary ?? 0,
        dailyLimit: request.preferences?.dailyLimit ?? 25,
        autoApplyEnabled: false,
      },
    });

    await mirrorSessionToUserIntegration(userId, 'indeed', {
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
    const session = await loadPortalSession(String(connection.userId), 'indeed', connection);
    const isConnected = connection.status === 'connected';
    return {
      valid: isConnected,
      status: isConnected ? 'connected' : 'disconnected',
      health: !isConnected ? 'disconnected' : session.hasSession ? 'healthy' : 'degraded',
      account: connection.account,
    };
  }

  async disconnect(connection: IPortalConnection): Promise<boolean> {
    const ok = await super.disconnect(connection);
    await mirrorSessionToUserIntegration(String(connection.userId), 'indeed', {
      disconnected: true,
    });
    return ok;
  }

  /**
   * Fetch Indeed jobs using the user's captured browser session cookies via Playwright,
   * falling back to the VPS JobSpy ingestion worker when configured if session scraping yields 0.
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
    const session = await loadPortalSession(String(connection.userId), 'indeed', connection);
    const keywords =
      options?.searchCriteria?.keywords?.filter(Boolean) ||
      connection.preferences?.targetTitles?.filter(Boolean) ||
      ['Software Engineer'];
    const location =
      options?.searchCriteria?.locations?.[0] ||
      connection.preferences?.targetLocations?.[0] ||
      'Remote';
    const limit = Math.min(options?.limit || 25, 30);
    const locale = resolveIndeedLocale(location);

    const results: NormalizedPortalJob[] = [];
    const seenIds = new Set<string>();

    if (session.hasSession) {
      for (const keyword of keywords.slice(0, 2)) {
        if (results.length >= limit) break;
        const batch = await this.fetchViaPlaywright(
          keyword,
          location,
          locale,
          session.cookies,
          limit - results.length
        );
        for (const job of batch) {
          if (seenIds.has(job.externalId)) continue;
          seenIds.add(job.externalId);
          results.push(job);
          if (results.length >= limit) break;
        }
      }
    }

    if (results.length === 0) {
      const workerJobs = await this.fetchViaJobSpyWorker(
        keywords[0] || 'Software Engineer',
        location,
        locale,
        limit
      );
      for (const job of workerJobs) {
        if (seenIds.has(job.externalId)) continue;
        seenIds.add(job.externalId);
        results.push(job);
      }
    }

    return {
      jobs: results,
      hasMore: results.length >= limit,
      ...(results.length === 0 && !session.hasSession ? { sessionRequired: true } : {}),
    };
  }

  private async fetchViaPlaywright(
    keyword: string,
    location: string,
    locale: { host: string; countryCode: string; jobSpyCountry: string },
    cookies: any[],
    limit: number
  ): Promise<NormalizedPortalJob[]> {
    let browser: any = null;
    let ctx: any = null;
    let page: any = null;

    try {
      const acquired = await acquirePlaywrightBrowser();
      browser = acquired.browser;
      ctx = await createStealthContext(browser);

      if (cookies.length > 0) {
        await ctx.addCookies(toPlaywrightCookies(cookies));
      }

      page = await ctx.newPage();
      const searchUrl =
        `https://${locale.host}/jobs?q=${encodeURIComponent(keyword)}` +
        (location ? `&l=${encodeURIComponent(location)}` : '') +
        `&sort=date`;

      await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page
        .waitForSelector('.job_seen_beacon, [data-jk], .resultContent', { timeout: 6000 })
        .catch(() => {});

      const domJobs = await page.evaluate(
        ({ maxItems, host }: { maxItems: number; host: string }) => {
          const cards = Array.from(document.querySelectorAll('.job_seen_beacon, li > div[class*="cardOutline"]')).slice(
            0,
            maxItems
          );

          return cards.map((card) => {
            const linkEl = card.querySelector('a[data-jk], h2.jobTitle a') as HTMLAnchorElement | null;
            const titleEl = card.querySelector('h2.jobTitle span[title], h2.jobTitle, [data-testid="jobTitle"]') as HTMLElement | null;
            const companyEl = card.querySelector('[data-testid="company-name"], .companyName') as HTMLElement | null;
            const locEl = card.querySelector('[data-testid="text-location"], .companyLocation') as HTMLElement | null;
            const salEl = card.querySelector('[data-testid="attribute_snippet_testid"], .salary-snippet-container') as HTMLElement | null;
            const snippetEl = card.querySelector('.job-snippet, [data-testid="jobsnippet_footer"]') as HTMLElement | null;

            const jk =
              linkEl?.getAttribute('data-jk') ||
              card.getAttribute('data-jk') ||
              linkEl?.href?.match(/[?&]jk=([a-zA-Z0-9]+)/)?.[1] ||
              '';
            const jobUrl = jk ? `https://${host}/viewjob?jk=${jk}` : linkEl?.href || '';

            return {
              jk,
              title: titleEl?.textContent?.trim() || '',
              company: companyEl?.textContent?.trim() || '',
              location: locEl?.textContent?.trim() || 'Remote',
              salary: salEl?.textContent?.trim() || '',
              description: snippetEl?.textContent?.trim() || '',
              jobUrl,
            };
          });
        },
        { maxItems: limit, host: locale.host }
      );

      return domJobs
        .filter((j: any) => j.title && j.jobUrl)
        .map((j: any) => ({
          externalId: j.jk ? `indeed-${j.jk}` : `indeed-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          provider: 'indeed' as const,
          title: j.title,
          company: j.company || 'Employer on Indeed',
          location: j.location || location,
          description: [j.description, j.salary ? `Compensation: ${j.salary}` : '']
            .filter(Boolean)
            .join('\n\n') || `${j.title} at ${j.company || 'Employer'}`,
          jobUrl: j.jobUrl,
          remote: /remote/i.test(`${j.location} ${j.title}`),
          atsType: 'indeed',
          postedDate: new Date(),
          metadata: {
            country: locale.countryCode,
            salaryText: j.salary || undefined,
          },
        }));
    } catch (error: any) {
      console.warn('[IndeedAdapter] Playwright fetch error:', error?.message || error);
      return [];
    } finally {
      await page?.close().catch(() => {});
      await ctx?.close().catch(() => {});
      if (browser) {
        await browser.close().catch(() => {});
      }
    }
  }

  private async fetchViaJobSpyWorker(
    keyword: string,
    location: string,
    locale: { host: string; countryCode: string; jobSpyCountry: string },
    limit: number
  ): Promise<NormalizedPortalJob[]> {
    const baseUrl = (process.env.INGESTION_WORKER_URL || process.env.JOB_WORKER_URL || '').trim().replace(/\/+$/, '');
    if (!baseUrl) return [];

    const token =
      process.env.INGESTION_WORKER_TOKEN ||
      process.env.WORKER_SECRET ||
      process.env.CRON_SECRET ||
      '';

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 35000);
    try {
      const res = await fetch(`${baseUrl}/scrape`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          worker: 'jobspy',
          payload: {
            sites: ['indeed'],
            searchTerm: keyword,
            location,
            country: locale.jobSpyCountry,
            resultsWanted: limit,
            hoursOld: 72,
          },
          env: {},
        }),
        signal: controller.signal,
      });

      const body = await res.json().catch(() => null);
      const rawJobs = Array.isArray(body?.jobs) ? body.jobs : [];
      return rawJobs
        .filter((j: any) => j?.title && (j?.job_url || j?.url))
        .map((j: any) => {
          const jobUrl = j.job_url || j.url;
          const jkMatch = String(jobUrl).match(/[?&]jk=([a-zA-Z0-9]+)/);
          const id = j.id || jkMatch?.[1];
          return {
            externalId: id ? `indeed-${id}` : `indeed-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            provider: 'indeed' as const,
            title: String(j.title).trim(),
            company: String(j.company || 'Employer on Indeed').trim(),
            location: String(j.location || location).trim(),
            description: String(j.description || `${j.title} at ${j.company || 'Employer'}`),
            jobUrl,
            remote: Boolean(j.is_remote) || /remote/i.test(String(j.location || '')),
            atsType: 'indeed',
            postedDate: j.date_posted ? new Date(j.date_posted) : new Date(),
            metadata: {
              country: j.country || locale.countryCode,
            },
          };
        });
    } catch (error: any) {
      console.warn('[IndeedAdapter] JobSpy fallback error:', error?.message || error);
      return [];
    } finally {
      clearTimeout(timeout);
    }
  }
}
