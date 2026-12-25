export interface TimezoneOption {
  value: string;
  label: string;
}

const LEGACY_TIMEZONE_MAP: Record<string, string> = {
  'UTC +07:00 - Asia / Jakarta': 'Asia/Jakarta',
  'UTC -05:00 - America / New York': 'America/New_York',
  'UTC +00:00 - Europe / London': 'Europe/London',
  'UTC +08:00 - Asia / Singapore': 'Asia/Singapore',
};

const CURATED_TIMEZONES: string[] = [
  'UTC',
  'Asia/Kolkata',
  'Europe/London',
  'Europe/Dublin',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Amsterdam',
  'Europe/Madrid',
  'Europe/Rome',
  'Europe/Zurich',
  'Europe/Stockholm',
  'Europe/Warsaw',
  'Europe/Athens',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'America/Vancouver',
  'America/Mexico_City',
  'America/Sao_Paulo',
  'Asia/Dubai',
  'Asia/Riyadh',
  'Asia/Karachi',
  'Asia/Dhaka',
  'Asia/Bangkok',
  'Asia/Jakarta',
  'Asia/Singapore',
  'Asia/Hong_Kong',
  'Asia/Shanghai',
  'Asia/Seoul',
  'Asia/Tokyo',
  'Australia/Perth',
  'Australia/Sydney',
  'Australia/Melbourne',
  'Pacific/Auckland',
  'Africa/Johannesburg',
  'Africa/Cairo',
  'Africa/Lagos',
];

function formatTimezoneOffset(timeZone: string): string {
  if (timeZone === 'UTC') return 'UTC +00:00';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    }).formatToParts(new Date());
    const gmt = parts.find((p) => p.type === 'timeZoneName')?.value || 'GMT';
    if (gmt === 'GMT' || gmt === 'UTC') return 'UTC +00:00';
    const match = gmt.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
    if (!match) return gmt.replace('GMT', 'UTC');
    const sign = match[1];
    const hours = match[2].padStart(2, '0');
    const mins = (match[3] || '00').padStart(2, '0');
    return `UTC ${sign}${hours}:${mins}`;
  } catch {
    return 'UTC';
  }
}

export function formatTimezoneLabel(timeZone: string): string {
  if (timeZone === 'UTC') return 'UTC (+00:00) — Coordinated Universal Time';
  const offset = formatTimezoneOffset(timeZone);
  const pretty = timeZone.replace(/_/g, ' ').replace(/\//g, ' / ');
  return `${offset} — ${pretty}`;
}

export function detectBrowserTimezone(): string {
  if (typeof Intl !== 'undefined') {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz) return tz;
    } catch {}
  }
  return 'UTC';
}

export function normalizeTimezoneValue(
  raw?: string | null,
  fallbackToBrowser = false
): string {
  if (raw && typeof raw === 'string') {
    const trimmed = raw.trim();
    if (LEGACY_TIMEZONE_MAP[trimmed]) {
      return LEGACY_TIMEZONE_MAP[trimmed];
    }
    if (trimmed && (!fallbackToBrowser || trimmed !== 'UTC')) {
      return trimmed;
    }
  }
  return fallbackToBrowser ? detectBrowserTimezone() : 'UTC';
}

export function getTimezoneOptions(selectedTimezone?: string): TimezoneOption[] {
  const seen = new Set<string>();
  const ordered: string[] = [];

  const addTz = (tz?: string) => {
    if (!tz) return;
    const normalized = LEGACY_TIMEZONE_MAP[tz] || tz;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      ordered.push(normalized);
    }
  };

  addTz(selectedTimezone);
  const intlWithSupported = Intl as typeof Intl & {
    supportedValuesOf?: (key: string) => string[];
  };
  if (typeof Intl !== 'undefined' && typeof intlWithSupported.supportedValuesOf === 'function') {
    try {
      const supported = intlWithSupported.supportedValuesOf('timeZone');
      CURATED_TIMEZONES.forEach(addTz);
      supported.forEach(addTz);
    } catch {
      CURATED_TIMEZONES.forEach(addTz);
    }
  } else {
    CURATED_TIMEZONES.forEach(addTz);
  }

  return ordered.map((tz) => ({
    value: tz,
    label: formatTimezoneLabel(tz),
  }));
}
