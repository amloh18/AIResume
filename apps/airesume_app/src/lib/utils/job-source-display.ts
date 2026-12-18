/**
 * Normalizes internal ATS and aggregator identifiers (`greenhouse`, `feashliaa`,
 * `lever`, `ashby`, `workable`, `workday`, `adzuna`, `jobspy`, `remoteok`, etc.)
 * so user-facing UI surfaces (Jobs Hub, tracker, journey sidebar, dashboard)
 * never expose internal scraping/ATS vendor names and only show `"Extension"`
 * or `"ATS"`.
 */
export function formatUserJobSource(
  source?: string | null,
  atsType?: string | null
): 'Extension' | 'ATS' {
  const combined = `${source || ''} ${atsType || ''}`.toLowerCase();
  if (combined.includes('extension')) return 'Extension';
  return 'ATS';
}

export function isExtensionJobSource(
  source?: string | null,
  atsType?: string | null
): boolean {
  return formatUserJobSource(source, atsType) === 'Extension';
}
