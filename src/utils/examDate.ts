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
    normalizedExplicit === 'completed'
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
