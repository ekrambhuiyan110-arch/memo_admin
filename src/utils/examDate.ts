import type { ExamStatus } from '../types/memorizer';

/**
 * Returns today's calendar date in YYYY-MM-DD format (local timezone).
 */
export function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Adds `days` to a YYYY-MM-DD string (or today) and returns YYYY-MM-DD.
 */
export function addDaysToDateString(baseDateStr: string, days: number): string {
  const normalized = normalizeIsoDate(baseDateStr) || getTodayDateString();
  const [y, m, d] = normalized.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Normalizes strings, ISO timestamps, or Excel serial date numbers to YYYY-MM-DD.
 * Returns empty string if input is empty.
 */
export function normalizeIsoDate(value: unknown): string {
  if (value === null || value === undefined) return '';

  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 100000) {
    // Excel 1900 date serial number
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(value) * 86400000;
    const dt = new Date(utcMs);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const raw = String(value).trim();
  if (!raw) return '';

  // Pure numeric string representing Excel serial date
  if (/^\d{5}$/.test(raw)) {
    const serial = Number(raw);
    if (serial > 20000 && serial < 100000) {
      return normalizeIsoDate(serial);
    }
  }

  // YYYY-MM-DD or YYYY/MM/DD (optionally followed by T... or time)
  const ymdMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymdMatch) {
    const y = ymdMatch[1];
    const m = ymdMatch[2].padStart(2, '0');
    const d = ymdMatch[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // DD-MM-YYYY or DD/MM/YYYY
  const dmyMatch = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const d = dmyMatch[1].padStart(2, '0');
    const m = dmyMatch[2].padStart(2, '0');
    const y = dmyMatch[3];
    return `${y}-${m}-${d}`;
  }

  return raw;
}

export function isIsoDateString(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
}

/**
 * Detects the classic Google Sheets US-locale flip where dd/MM/yyyy dates
 * (e.g. 01/01/2027..12/01/2027) get silently stored as MM/dd/yyyy
 * (2027-01-01, 2027-02-01, 2027-03-01, ...).
 * Returns affected ISO date strings grouped by year when >= 3 distinct months
 * in the same year all fall on day "01" (including >= 2 consecutive months).
 */
export function detectInvertedMonthlyDates(
  dates: Array<string | undefined | null>
): { suspicious: boolean; year: string | null; sampleDates: string[] } {
  const byYear = new Map<string, Set<string>>();
  dates.forEach((raw) => {
    const clean = normalizeIsoDate(raw);
    const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return;
    const [, y, m, d] = match;
    if (d !== '01') return;
    const set = byYear.get(y) ?? new Set<string>();
    set.add(`${y}-${m}-01`);
    byYear.set(y, set);
  });

  for (const [year, isoSet] of byYear.entries()) {
    if (isoSet.size < 3) continue;
    const sorted = Array.from(isoSet).sort();
    const months = sorted.map((s) => Number(s.slice(5, 7)));
    let maxRun = 1;
    let run = 1;
    for (let i = 1; i < months.length; i += 1) {
      if (months[i] === months[i - 1] + 1) {
        run += 1;
        if (run > maxRun) maxRun = run;
      } else {
        run = 1;
      }
    }
    if (maxRun >= 2) {
      return {
        suspicious: true,
        year,
        sampleDates: sorted.slice(0, 6),
      };
    }
  }

  return { suspicious: false, year: null, sampleDates: [] };
}

/**
 * Auto-calculates ExamStatus from RunningDate & explicit status:
 * 1. Explicit status === 'Archive' -> 'Archive'
 * 2. Valid runningDate (YYYY-MM-DD):
 *    - today < runningDate  -> 'Upcoming'
 *    - today === runningDate -> 'Running'
 *    - today > runningDate  -> 'Archive'
 * 3. Otherwise fallback to explicit/default status ('Upcoming' if unset).
 */
export function resolveExamStatusByDate(
  explicitStatus: ExamStatus | string | undefined,
  runningDate: string,
  today: string = getTodayDateString()
): ExamStatus {
  const normalizedExplicit = String(explicitStatus ?? '').trim().toLowerCase();
  if (
    normalizedExplicit === 'archive' ||
    normalizedExplicit === 'archived' ||
    normalizedExplicit === 'past' ||
    normalizedExplicit === 'completed' ||
    normalizedExplicit === 'ended' ||
    normalizedExplicit === 'closed' ||
    normalizedExplicit === 'finished'
  ) {
    return 'Archive';
  }

  const cleanDate = normalizeIsoDate(runningDate);
  if (isIsoDateString(cleanDate)) {
    if (today < cleanDate) return 'Upcoming';
    if (today === cleanDate) return 'Running';
    return 'Archive';
  }

  if (
    normalizedExplicit === 'running' ||
    normalizedExplicit === 'live' ||
    normalizedExplicit === 'active'
  ) {
    return 'Running';
  }

  return 'Upcoming';
}

/**
 * Normalizes, deduplicates, and sorts valid YYYY-MM-DD running dates.
 */
export function normalizeRunningDates(
  dates: unknown,
  fallbackSingle?: string
): string[] {
  const result = new Set<string>();
  if (Array.isArray(dates)) {
    dates.forEach((raw) => {
      const clean = normalizeIsoDate(raw);
      if (isIsoDateString(clean)) result.add(clean);
    });
  } else if (typeof dates === 'string' && dates.trim()) {
    dates
      .split(/[,;\n]+/)
      .map((part) => normalizeIsoDate(part))
      .filter(isIsoDateString)
      .forEach((d) => result.add(d));
  }
  if (fallbackSingle) {
    const cleanFallback = normalizeIsoDate(fallbackSingle);
    if (isIsoDateString(cleanFallback)) result.add(cleanFallback);
  }
  return Array.from(result).sort();
}

/**
 * Picks the single effective/active RunningDate from a list of run dates:
 * 1. If today is scheduled -> today (Running)
 * 2. Else if any future date exists -> nearest upcoming date (Upcoming)
 * 3. Else if past dates exist -> latest past date (Archive)
 * 4. Otherwise -> '' (Upcoming / unscheduled)
 */
export function resolvePrimaryRunningDate(
  runningDates: string[],
  today: string = getTodayDateString()
): string {
  const sorted = normalizeRunningDates(runningDates);
  if (sorted.length === 0) return '';
  if (sorted.includes(today)) return today;
  const future = sorted.find((d) => d > today);
  if (future) return future;
  return sorted[sorted.length - 1];
}

/**
 * Resolves ExamStatus across one or multiple running dates (supports re-runs).
 */
export function resolveExamStatusByDates(
  explicitStatus: ExamStatus | string | undefined,
  runningDates: string[],
  today: string = getTodayDateString(),
  questionCount?: number
): ExamStatus {
  const normalizedExplicit = String(explicitStatus ?? '').trim().toLowerCase();
  if (
    normalizedExplicit === 'archive' ||
    normalizedExplicit === 'archived' ||
    normalizedExplicit === 'past' ||
    normalizedExplicit === 'completed' ||
    normalizedExplicit === 'ended' ||
    normalizedExplicit === 'closed' ||
    normalizedExplicit === 'finished'
  ) {
    return 'Archive';
  }
  const primary = resolvePrimaryRunningDate(runningDates, today);
  const status = resolveExamStatusByDate(explicitStatus, primary, today);
  if (status === 'Running' && typeof questionCount === 'number' && questionCount <= 0) {
    return 'Upcoming';
  }
  return status;
}
