import type { User } from 'firebase/auth';
import { Timestamp } from 'firebase/firestore';
import { ADMIN_EMAILS, PRIMARY_ADMIN_EMAIL, type FirestoreDateValue } from '../types/memorizer';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
  };
}

export function formatFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  currentUser: User | null
): Error {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const info: FirestoreErrorInfo = {
    error: rawMessage,
    operationType,
    path,
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
    },
  };
  console.error('Firestore operation error:', info);

  const lower = rawMessage.toLowerCase();
  if (lower.includes('missing or insufficient permissions')) {
    return new Error(
      `Permission denied on "${path ?? 'Firestore'}" (${operationType}). Verify your Firestore security rules grant admin write/read access.`
    );
  }
  if (lower.includes('quota exceeded') || lower.includes('resource-exhausted') || lower.includes('resource_exhausted')) {
    return new Error(
      'Firebase daily Firestore quota exceeded (Spark plan: 20,000 writes/day). Wait for the daily reset at midnight PT or upgrade to Firebase Blaze in Firebase Console → Usage & Billing.'
    );
  }
  return new Error(rawMessage || `Failed to ${operationType} ${path ?? 'document'}.`);
}

/**
 * Matches the Android app's sanitizeDocId helper:
 * trim whitespace and replace "/" with "_"
 */
export function sanitizeDocId(rawId: string): string {
  return rawId.trim().replace(/\//g, '_');
}

export function isPrimaryAdminEmail(email?: string | null): boolean {
  return (email ?? '').trim().toLowerCase() === PRIMARY_ADMIN_EMAIL.toLowerCase();
}

export function isAdminEmail(email?: string | null): boolean {
  const normalized = (email ?? '').trim().toLowerCase();
  if (!normalized) return false;
  return ADMIN_EMAILS.some((adminEmail) => adminEmail.toLowerCase() === normalized);
}

export function isAuthorizedAdminUser(user: User | null): boolean {
  if (!user) return false;
  return isAdminEmail(user.email) && user.emailVerified === true;
}

export function isSafeHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function toMillis(value: FirestoreDateValue): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (value instanceof Timestamp) {
    return value.toMillis();
  }
  const maybeTimestamp = value as { toMillis?: () => number };
  if (typeof maybeTimestamp === 'object' && typeof maybeTimestamp.toMillis === 'function') {
    return maybeTimestamp.toMillis();
  }
  return null;
}

export function formatDateTime(value: FirestoreDateValue): string {
  const ms = toMillis(value);
  if (!ms) return 'Never';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ms));
}

export function formatRelativeTime(value: FirestoreDateValue): string {
  const ms = toMillis(value);
  if (!ms) return 'No activity';
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return formatDateTime(ms);
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0s';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  if (mins === 0) return `${secs}s`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs > 0) return `${hrs}h ${remMins}m ${secs}s`;
  return `${mins}m ${secs}s`;
}
