import { readFileSync } from 'node:fs';

export interface WorkerHealthPayload {
  ok: boolean;
  role: string;
  pid: number;
  commit: string;
  buildTime: string;
  startedAt: string;
  uptimeSeconds: number;
  memoryRssMb: number;
  loops: Record<string, unknown>;
}

/** Read the build timestamp written by the Dockerfile at build time. */
export function resolveBuildTime(filePath = '/app/.build-time'): string {
  try {
    return readFileSync(filePath, 'utf8').trim() || 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Resolve the private worker service URL when configured. */
export function getWorkerHealthUrl(
  env: Record<string, string | undefined> = process.env
): string | null {
  const raw = (env.WORKER_HEALTH_URL || env.APPLICATION_WORKER_URL || '').trim();
  return raw === '' ? null : raw.replace(/\/+$/, '');
}

/** Probe the external worker service health endpoint; returns null if unconfigured or unreachable. */
export async function probeWorkerHealth(
  url: string | null,
  { timeoutMs = 2000, fetchImpl = fetch }: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<WorkerHealthPayload | null> {
  if (!url) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(`${url}/health`, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return (await res.json()) as WorkerHealthPayload;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Web-tier role metadata (background loops run in the separate worker service). */
export function getWebWorkerInfo(): { role: string; loops: string[] } {
  return {
    role: 'web',
    loops: [],
  };
}
