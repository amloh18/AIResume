export interface EvaluatedSchedule {
  inWindow: boolean;
  afterWindow: boolean;
  windowDateKey: string;
  elapsedMins: number;
  totalWindowMins: number;
  remainingWindowMins: number;
  windowStartUtc: Date;
  localDateLabel: string;
}

function parseHHMM(raw: string | undefined, fallbackMins: number): number {
  if (!raw) return fallbackMins;
  const match = raw.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) return fallbackMins;
  return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
}

function getLocalClockParts(now: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  todayKey: string;
  yesterdayKey: string;
  localDateLabel: string;
} {
  let validTz = 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    validTz = timeZone;
  } catch {
    validTz = 'UTC';
  }

  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: validTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const year = parseInt(parts.year, 10);
  const month = parseInt(parts.month, 10);
  const day = parseInt(parts.day, 10);
  const hour = parseInt(parts.hour, 10) % 24;
  const minute = parseInt(parts.minute, 10);
  const todayKey = `${parts.year}-${parts.month}-${parts.day}`;

  const yestUtc = new Date(Date.UTC(year, month - 1, day) - 24 * 60 * 60 * 1000);
  const yesterdayKey = yestUtc.toISOString().slice(0, 10);
  const localDateLabel = new Intl.DateTimeFormat('en-US', {
    timeZone: validTz,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(now);

  return { year, month, day, hour, minute, todayKey, yesterdayKey, localDateLabel };
}

/**
 * Evaluate whether `now` falls inside the user's configured `[windowStart, windowEnd]`
 * in their local timezone, and calculate pacing progress inside that window.
 */
export function evaluateScheduleWindow(
  windowStart: string | undefined,
  windowEnd: string | undefined,
  timezone: string | undefined,
  now = new Date()
): EvaluatedSchedule {
  const startMins = parseHHMM(windowStart, 9 * 60);
  const endMins = parseHHMM(windowEnd, 18 * 60);
  const { hour, minute, todayKey, yesterdayKey, localDateLabel } = getLocalClockParts(
    now,
    timezone || 'UTC'
  );
  const nowMins = hour * 60 + minute;

  if (startMins < endMins) {
    const totalWindowMins = Math.max(1, endMins - startMins);
    const inWindow = nowMins >= startMins && nowMins < endMins;
    const afterWindow = nowMins >= endMins;
    const elapsedMins = inWindow
      ? nowMins - startMins
      : afterWindow
        ? totalWindowMins
        : 0;
    const remainingWindowMins = Math.max(0, totalWindowMins - elapsedMins);
    const windowStartUtc = new Date(
      now.getTime() - (nowMins - startMins) * 60 * 1000
    );
    return {
      inWindow,
      afterWindow,
      windowDateKey: todayKey,
      elapsedMins,
      totalWindowMins,
      remainingWindowMins,
      windowStartUtc,
      localDateLabel,
    };
  }

  // Overnight window (e.g. 22:00 -> 06:00)
  const totalWindowMins = Math.max(1, 1440 - startMins + endMins);
  const inNightFirstHalf = nowMins >= startMins;
  const inNightSecondHalf = nowMins < endMins;
  const inWindow = inNightFirstHalf || inNightSecondHalf;
  const afterWindow = nowMins >= endMins && nowMins < startMins;

  const elapsedMins = inNightFirstHalf
    ? nowMins - startMins
    : inNightSecondHalf
      ? 1440 - startMins + nowMins
      : totalWindowMins;
  const remainingWindowMins = Math.max(0, totalWindowMins - elapsedMins);
  const windowDateKey = inNightFirstHalf ? todayKey : yesterdayKey;
  const windowStartUtc = new Date(now.getTime() - elapsedMins * 60 * 1000);

  return {
    inWindow,
    afterWindow,
    windowDateKey,
    elapsedMins,
    totalWindowMins,
    remainingWindowMins,
    windowStartUtc,
    localDateLabel,
  };
}
