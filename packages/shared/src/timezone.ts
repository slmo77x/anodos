/**
 * Timezone-aware date calculation utilities using native Intl APIs.
 * All calendar days, streaks, and activity buckets respect the user's configured IANA timezone.
 */

const timezoneValidityCache = new Map<string, boolean>([['UTC', true]]);
const dateFormatterCache = new Map<string, { formatter: Intl.DateTimeFormat; directIso: boolean }>();

export function isValidTimezone(tz: string): boolean {
  if (!tz || typeof tz !== 'string' || tz.length > 64) return false;
  const cached = timezoneValidityCache.get(tz);
  if (cached !== undefined) return cached;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    timezoneValidityCache.set(tz, true);
    return true;
  } catch {
    timezoneValidityCache.set(tz, false);
    return false;
  }
}

export function normalizeTimezone(tz?: string | null): string {
  if (tz === 'device') {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
  }
  if (!tz) return 'UTC';
  if (tz === 'UTC') return 'UTC';
  if (isValidTimezone(tz)) {
    return tz;
  }
  return 'UTC';
}

function getFormatter(timezone: string): { formatter: Intl.DateTimeFormat; directIso: boolean } {
  const cached = dateFormatterCache.get(timezone);
  if (cached) return cached;
  const safeTz = normalizeTimezone(timezone);
  const existing = dateFormatterCache.get(safeTz);
  if (existing) {
    dateFormatterCache.set(timezone, existing);
    return existing;
  }
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const sample = formatter.format(new Date(0));
  const entry = { formatter, directIso: /^\d{4}-\d{2}-\d{2}$/.test(sample) };
  dateFormatterCache.set(safeTz, entry);
  dateFormatterCache.set(timezone, entry);
  return entry;
}

/**
 * Converts a Unix timestamp in seconds into a local calendar date string `YYYY-MM-DD`
 * in the specified IANA timezone.
 */
export function unixSecondsToLocalDate(unixSeconds: number, timezone: string): string {
  if (timezone === 'UTC' || !timezone) {
    const d = new Date(unixSeconds * 1000);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    return `${y}-${m < 10 ? '0' : ''}${m}-${day < 10 ? '0' : ''}${day}`;
  }
  const date = new Date(unixSeconds * 1000);
  const { formatter, directIso } = getFormatter(timezone);
  if (directIso) {
    return formatter.format(date);
  }
  const parts = formatter.formatToParts(date);
  let year = '1970';
  let month = '01';
  let day = '01';
  for (const part of parts) {
    if (part.type === 'year') year = part.value;
    else if (part.type === 'month') month = part.value;
    else if (part.type === 'day') day = part.value;
  }
  return `${year}-${month}-${day}`;
}

export function msToLocalDate(timestampMs: number, timezone: string): string {
  return unixSecondsToLocalDate(Math.floor(timestampMs / 1000), timezone);
}

export function getTodayLocalDate(timezone: string, nowMs: number = Date.now()): string {
  return msToLocalDate(nowMs, timezone);
}

/**
 * Parses a `YYYY-MM-DD` string into UTC midnight milliseconds for pure calendar arithmetic.
 */
export function parseLocalDateToUtcMs(localDate: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate);
  if (!match || !match[1] || !match[2] || !match[3]) {
    throw new Error(`Invalid localDate format: ${localDate}`);
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  return Date.UTC(year, month - 1, day);
}

export function formatUtcMsToLocalDate(utcMs: number): string {
  const d = new Date(utcMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addCalendarDays(localDate: string, deltaDays: number): string {
  const ms = parseLocalDateToUtcMs(localDate);
  return formatUtcMsToLocalDate(ms + deltaDays * 86_400_000);
}

/**
 * Returns exact calendar day difference: `dateB - dateA`.
 */
export function diffCalendarDays(dateA: string, dateB: string): number {
  const msA = parseLocalDateToUtcMs(dateA);
  const msB = parseLocalDateToUtcMs(dateB);
  return Math.round((msB - msA) / 86_400_000);
}

/**
 * Returns day of week for a `YYYY-MM-DD` string: 0 = Sunday, 1 = Monday ... 6 = Saturday.
 */
export function getDayOfWeek(localDate: string): number {
  return new Date(parseLocalDateToUtcMs(localDate)).getUTCDay();
}

/**
 * Returns ISO week start date (Monday) for a `YYYY-MM-DD` string.
 */
export function getWeekStartMonday(localDate: string): string {
  const dow = getDayOfWeek(localDate); // 0=Sun, 1=Mon...
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  return addCalendarDays(localDate, diffToMonday);
}

export function getMonthKey(localDate: string): string {
  return localDate.slice(0, 7); // YYYY-MM
}

export function enumerateCalendarDays(startDate: string, endDate: string): string[] {
  const days: string[] = [];
  const total = diffCalendarDays(startDate, endDate);
  if (total < 0) return days;
  for (let i = 0; i <= total; i++) {
    days.push(addCalendarDays(startDate, i));
  }
  return days;
}
