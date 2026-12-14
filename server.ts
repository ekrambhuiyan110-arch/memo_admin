import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const FIREBASE_PROJECT_ID = 'memorizer-app-ddec5';
const ADMIN_EMAILS = new Set(['mohammad.001ekram@gmail.com', 'ekram.bhuiyan110@gmail.com']);
const DRIVE_ID_REGEX = /^[a-zA-Z0-9_-]{10,120}$/;
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

interface PublicDriveFileEntry {
  id: string;
  name: string;
  mimeType: string;
  webViewLink: string;
  provider?: 'google' | 'onedrive';
  downloadUrl?: string;
  oneDriveShareUrl?: string;
  oneDriveItemId?: string;
  oneDriveDriveId?: string;
  size?: string;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

interface StoredTransactionClaim {
  normalizedTransactionId: string;
  transactionId: string;
  claimedByUid: string;
  claimedByEmail: string;
  packageId: string;
  packageTitle: string;
  paymentMethod: string;
  senderPhone?: string;
  matchedAmount?: number;
  matchedFileName?: string;
  claimedAt: number;
}

interface ParsedDriveTrxRecord {
  trxId: string;
  normalizedTrxId: string;
  amount?: number;
  email?: string;
  status?: string;
  method?: string;
  sender?: string;
  fileName: string;
  sheetName?: string;
}

/* ============================================================
 * Firebase ID Token Verification (Google public x509 certs)
 * ============================================================ */
let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && now < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
    { signal: AbortSignal.timeout(10000) }
  );
  if (!res.ok) {
    throw new Error('Unable to fetch Firebase verification certificates.');
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  cachedCerts = { certs, expiresAt: now + maxAgeSec * 1000 };
  return certs;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as Record<string, unknown>;
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid Firebase ID token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);

  const kid = typeof header.kid === 'string' ? header.kid : '';
  if (header.alg !== 'RS256' || !kid) {
    throw new Error('Unsupported authentication token algorithm.');
  }

  const certs = await getFirebasePublicCerts();
  const certPem = certs[kid];
  if (!certPem) {
    cachedCerts = null;
    const freshCerts = await getFirebasePublicCerts();
    if (!freshCerts[kid]) {
      throw new Error('Authentication certificate not found.');
    }
  }
  const activeCert = (await getFirebasePublicCerts())[kid];

  const sigNormalized = sigB64.replace(/-/g, '+').replace(/_/g, '/');
  const sigBuf = Buffer.from(sigNormalized + '='.repeat((4 - (sigNormalized.length % 4)) % 4), 'base64');
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  if (!verifier.verify(activeCert, sigBuf)) {
    throw new Error('Invalid authentication signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const iat = typeof payload.iat === 'number' ? payload.iat : 0;
  const aud = String(payload.aud ?? '');
  const iss = String(payload.iss ?? '');
  const sub = String(payload.sub ?? '').trim();
  const email = String(payload.email ?? '').trim();
  const emailVerified = payload.email_verified === true;

  if (aud !== FIREBASE_PROJECT_ID || iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Token project mismatch.');
  }
  if (!sub || exp <= nowSec || iat > nowSec + 300) {
    throw new Error('Authentication token expired. Please sign in again.');
  }
  if (!email || !emailVerified) {
    throw new Error('Verified Google Gmail account is required.');
  }

  return {
    uid: sub,
    email,
    emailVerified,
    name: typeof payload.name === 'string' ? payload.name : undefined,
  };
}

/* ============================================================
 * Firestore REST Helpers (authenticated with user's idToken)
 * ============================================================ */
function decodeFirestoreValue(val: unknown): unknown {
  if (!val || typeof val !== 'object') return undefined;
  const v = val as Record<string, unknown>;
  if ('stringValue' in v) return String(v.stringValue ?? '');
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return String(v.timestampValue ?? '');
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) {
    const arr = (v.arrayValue as { values?: unknown[] })?.values;
    return Array.isArray(arr) ? arr.map(decodeFirestoreValue) : [];
  }
  if ('mapValue' in v) {
    const fields = (v.mapValue as { fields?: Record<string, unknown> })?.fields || {};
    const out: Record<string, unknown> = {};
    Object.entries(fields).forEach(([k, child]) => {
      out[k] = decodeFirestoreValue(child);
    });
    return out;
  }
  return undefined;
}

function decodeFirestoreFields(fields: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  Object.entries(fields).forEach(([k, v]) => {
    out[k] = decodeFirestoreValue(v);
  });
  return out;
}

async function fetchFirestoreDocument(
  docPath: string,
  idToken: string
): Promise<{ exists: boolean; status: number; data: Record<string, unknown> | null }> {
  const cleanPath = docPath.replace(/^\/+/, '');
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/${cleanPath}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
    signal: AbortSignal.timeout(10000),
  });
  if (res.status === 404) {
    return { exists: false, status: 404, data: null };
  }
  if (!res.ok) {
    return { exists: false, status: res.status, data: null };
  }
  const json = (await res.json()) as { fields?: Record<string, unknown> };
  return { exists: true, status: res.status, data: decodeFirestoreFields(json.fields) };
}

async function createTransactionClaimInFirestore(
  claim: StoredTransactionClaim,
  idToken: string
): Promise<'created' | 'already_exists' | 'permission_denied' | 'error'> {
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/transactionClaims?documentId=${encodeURIComponent(
    claim.normalizedTransactionId
  )}`;
  const body = {
    fields: {
      normalizedTransactionId: { stringValue: claim.normalizedTransactionId },
      transactionId: { stringValue: claim.transactionId },
      claimedByUid: { stringValue: claim.claimedByUid },
      claimedByEmail: { stringValue: claim.claimedByEmail },
      packageId: { stringValue: claim.packageId },
      packageTitle: { stringValue: claim.packageTitle },
      paymentMethod: { stringValue: claim.paymentMethod },
      ...(claim.senderPhone ? { senderPhone: { stringValue: claim.senderPhone } } : {}),
      ...(typeof claim.matchedAmount === 'number'
        ? { matchedAmount: { doubleValue: claim.matchedAmount } }
        : {}),
      ...(claim.matchedFileName ? { matchedFileName: { stringValue: claim.matchedFileName } } : {}),
      claimedAt: { integerValue: String(claim.claimedAt) },
    },
  };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) return 'created';
    if (res.status === 409) return 'already_exists';
    if (res.status === 403) return 'permission_denied';
    return 'error';
  } catch {
    return 'error';
  }
}

/* ============================================================
 * Local Persistent Claim Store (.data/trx-claims.json)
 * ============================================================ */
const CLAIMS_FILE_PATH = path.resolve(__dirname, '.data', 'trx-claims.json');
let claimsLockQueue: Promise<unknown> = Promise.resolve();

function withClaimsLock<T>(task: () => Promise<T>): Promise<T> {
  const run = claimsLockQueue.then(task, task);
  claimsLockQueue = run.catch(() => undefined);
  return run;
}

async function readLocalClaimsMap(): Promise<Record<string, StoredTransactionClaim>> {
  try {
    const raw = await fs.readFile(CLAIMS_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, StoredTransactionClaim>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeLocalClaimsMap(map: Record<string, StoredTransactionClaim>): Promise<void> {
  await fs.mkdir(path.dirname(CLAIMS_FILE_PATH), { recursive: true });
  await fs.writeFile(CLAIMS_FILE_PATH, JSON.stringify(map, null, 2), 'utf8');
}

/* ============================================================
 * Google Drive Scanning & Backup File Parsing
 * ============================================================ */
function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    });
}

function inferMimeTypeFromEntry(name: string, chunk: string): string {
  const lowerName = name.toLowerCase();
  const lowerChunk = chunk.toLowerCase();

  if (lowerName.endsWith('.json')) {
    return 'application/json';
  }
  if (lowerName.endsWith('.xlsx')) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (lowerName.endsWith('.xls')) {
    return 'application/vnd.ms-excel';
  }
  if (lowerName.endsWith('.csv')) {
    return 'text/csv';
  }
  if (lowerName.endsWith('.tsv')) {
    return 'text/tab-separated-values';
  }
  if (lowerName.endsWith('.pdf')) {
    return 'application/pdf';
  }
  if (lowerName.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (lowerName.endsWith('.doc')) {
    return 'application/msword';
  }
  if (lowerName.endsWith('.rtf')) {
    return 'application/rtf';
  }
  if (lowerName.endsWith('.txt')) {
    return 'text/plain';
  }
  if (lowerName.endsWith('.html') || lowerName.endsWith('.htm')) {
    return 'text/html';
  }
  if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown')) {
    return 'text/markdown';
  }
  if (lowerName.endsWith('.epub')) {
    return 'application/epub+zip';
  }
  if (lowerName.endsWith('.mobi')) {
    return 'application/x-mobipocket-ebook';
  }
  if (lowerName.endsWith('.odt')) {
    return 'application/vnd.oasis.opendocument.text';
  }
  if (lowerName.endsWith('.pptx')) {
    return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  }
  if (lowerName.endsWith('.ppt')) {
    return 'application/vnd.ms-powerpoint';
  }
  if (
    lowerChunk.includes('/folders/') ||
    lowerChunk.includes('folderview') ||
    lowerChunk.includes('alt="folder"') ||
    lowerChunk.includes('alt="google drive folder"')
  ) {
    return 'application/vnd.google-apps.folder';
  }
  if (lowerChunk.includes('/spreadsheets/') || lowerChunk.includes('spreadsheet')) {
    return 'application/vnd.google-apps.spreadsheet';
  }
  if (
    lowerChunk.includes('/document/') ||
    lowerChunk.includes('docs.google.com/document') ||
    lowerChunk.includes('kix') ||
    lowerChunk.includes('google docs') ||
    lowerChunk.includes('google document')
  ) {
    return 'application/vnd.google-apps.document';
  }
  return 'application/octet-stream';
}

function parseEmbeddedFolderHtml(html: string, folderId: string): PublicDriveFileEntry[] {
  const entries: PublicDriveFileEntry[] = [];
  const seenIds = new Set<string>();

  const entryMarkerRegex = /id=["']entry-([a-zA-Z0-9_-]{10,})["']/g;
  const matches = Array.from(html.matchAll(entryMarkerRegex));

  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    const fileId = match[1]?.trim();
    if (!fileId || fileId === folderId || seenIds.has(fileId)) continue;

    const startIdx = match.index ?? 0;
    const endIdx =
      i + 1 < matches.length
        ? (matches[i + 1].index ?? html.length)
        : Math.min(html.length, startIdx + 3500);
    const chunk = html.slice(startIdx, endIdx);

    const titleMatch = chunk.match(
      /class=["'][^"']*flip-entry-title[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
    );
    const strippedTagTitle = titleMatch?.[1]?.replace(/<[^>]+>/g, '').trim() || '';
    const fallbackMatch = chunk.match(
      /class=["'][^"']*flip-entry-title[^"']*["'][^>]*>([^<]+)</i
    );
    const rawTitle = strippedTagTitle || fallbackMatch?.[1]?.trim() || '';
    const cleanTitle = decodeHtmlEntities(rawTitle).trim();
    if (!cleanTitle) continue;

    const mimeType = inferMimeTypeFromEntry(cleanTitle, chunk);
    const isGoogleSheet = mimeType === 'application/vnd.google-apps.spreadsheet';
    const isGoogleDoc = mimeType === 'application/vnd.google-apps.document';
    const isFolder = mimeType === 'application/vnd.google-apps.folder';
    const webViewLink = isFolder
      ? `https://drive.google.com/drive/folders/${fileId}`
      : isGoogleSheet
        ? `https://docs.google.com/spreadsheets/d/${fileId}/edit`
        : isGoogleDoc
          ? `https://docs.google.com/document/d/${fileId}/edit`
          : `https://drive.google.com/file/d/${fileId}/view`;

    seenIds.add(fileId);
    entries.push({
      id: fileId,
      name: cleanTitle,
      mimeType,
      webViewLink,
    });
  }

  return entries;
}

/* ============================================================
 * Microsoft OneDrive & SharePoint Public Link Resolution
 * ============================================================ */
const ONEDRIVE_BADGER_APP_ID = '5cbed6ac-a083-4e14-b191-b4ba07653de2';
let cachedBadgerToken: { token: string; expiresAt: number } | null = null;

function isAllowedOneDriveHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ||
    host.includes(':')
  ) {
    return false;
  }
  return (
    host === '1drv.ms' ||
    host.endsWith('.1drv.ms') ||
    host === '1drv.com' ||
    host.endsWith('.1drv.com') ||
    host === 'onedrive.live.com' ||
    host.endsWith('.onedrive.live.com') ||
    host === 'api.onedrive.com' ||
    host === 'my.microsoftpersonalcontent.com' ||
    host === 'graph.microsoft.com' ||
    host.endsWith('.svc.ms') ||
    host.endsWith('.sharepoint.com') ||
    host.endsWith('.sharepoint-df.com') ||
    host.endsWith('.users.storage.live.com') ||
    host.endsWith('.livefilestore.com') ||
    host.endsWith('.msocdn.com')
  );
}

function isAllowedOneDriveUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return isAllowedOneDriveHost(parsed.hostname);
  } catch {
    return false;
  }
}

function isOneDriveUrlServer(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return false;
  return isAllowedOneDriveUrl(trimmed);
}

function encodeOneDriveShareToken(shareUrl: string): string {
  const b64 = Buffer.from(shareUrl.trim(), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `u!${b64}`;
}

function shortOneDriveHash(input: string): string {
  return crypto.createHash('sha1').update(input).digest('hex').slice(0, 10);
}

function makeOneDriveEntryId(shareUrl: string, rawItemId: string): string {
  const cleanItem = rawItemId.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+|_+$/g, '').slice(0, 48);
  return `od_${shortOneDriveHash(shareUrl)}_${cleanItem || 'item'}`;
}

function isCloudFolderMime(mimeType: string | undefined): boolean {
  return (
    mimeType === 'application/vnd.google-apps.folder' ||
    mimeType === 'application/vnd.onedrive.folder'
  );
}

async function getOneDriveBadgerToken(forceRefresh = false): Promise<string | null> {
  const now = Date.now();
  if (!forceRefresh && cachedBadgerToken && now < cachedBadgerToken.expiresAt) {
    return cachedBadgerToken.token;
  }
  try {
    const res = await fetch('https://api-badgerp.svc.ms/v1.0/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': BROWSER_USER_AGENT,
      },
      body: JSON.stringify({ appId: ONEDRIVE_BADGER_APP_ID }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { token?: string; expiryTimeUtc?: string };
    if (!json.token) return null;
    let expiresAt = now + 15 * 60 * 1000;
    if (json.expiryTimeUtc) {
      const parsedExp = Date.parse(json.expiryTimeUtc);
      if (Number.isFinite(parsedExp) && parsedExp > now + 60_000) {
        expiresAt = parsedExp - 60_000;
      }
    }
    cachedBadgerToken = { token: json.token, expiresAt };
    return json.token;
  } catch {
    return null;
  }
}

function collectResponseCookies(res: Response, cookieJar: Map<string, string>) {
  const anyHeaders = res.headers as unknown as {
    getSetCookie?: () => string[];
    get?: (k: string) => string | null;
  };
  const rawList =
    typeof anyHeaders.getSetCookie === 'function'
      ? anyHeaders.getSetCookie()
      : res.headers.get('set-cookie')
        ? [res.headers.get('set-cookie') as string]
        : [];
  rawList.forEach((raw) => {
    const firstPart = raw.split(';')[0] || '';
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx > 0) {
      const name = firstPart.slice(0, eqIdx).trim();
      const val = firstPart.slice(eqIdx + 1).trim();
      if (name) cookieJar.set(name, val);
    }
  });
}

function formatCookieHeader(cookieJar: Map<string, string>): string {
  return Array.from(cookieJar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function resolveOneDriveRedirects(
  initialUrl: string,
  fetchFinalBody = false
): Promise<{
  finalUrl: string;
  cookiesHeader: string;
  status: number;
  bodyText: string;
  contentType: string;
}> {
  const cookieJar = new Map<string, string>();
  let currentUrl = initialUrl.trim();
  if (currentUrl.startsWith('http://')) {
    currentUrl = `https://${currentUrl.slice(7)}`;
  }

  let finalStatus = 0;
  let bodyText = '';
  let contentType = '';

  for (let hop = 0; hop < 8; hop += 1) {
    if (!isAllowedOneDriveUrl(currentUrl)) {
      throw new Error('Blocked untrusted OneDrive/SharePoint redirect target.');
    }
    const cookieHeader = formatCookieHeader(cookieJar);
    const res = await fetch(currentUrl, {
      method: 'GET',
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
    });

    collectResponseCookies(res, cookieJar);
    finalStatus = res.status;
    contentType = (res.headers.get('content-type') || '').toLowerCase();

    const location = res.headers.get('location');
    if (location && res.status >= 300 && res.status < 400) {
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = nextUrl;
      continue;
    }

    if (fetchFinalBody) {
      bodyText = await res.text().catch(() => '');
    }
    break;
  }

  return {
    finalUrl: currentUrl,
    cookiesHeader: formatCookieHeader(cookieJar),
    status: finalStatus,
    bodyText,
    contentType,
  };
}

interface OneDriveDriveItemPayload {
  id?: string;
  name?: string;
  size?: number;
  webUrl?: string;
  folder?: { childCount?: number };
  file?: { mimeType?: string };
  parentReference?: { driveId?: string; id?: string; path?: string };
  children?: OneDriveDriveItemPayload[];
  value?: OneDriveDriveItemPayload[];
  '@content.downloadUrl'?: string;
  '@microsoft.graph.downloadUrl'?: string;
  '@odata.nextLink'?: string;
}

function mapOneDriveChildToEntry(
  item: OneDriveDriveItemPayload,
  shareUrl: string,
  fallbackAuthKey?: string,
  fallbackCid?: string
): PublicDriveFileEntry | null {
  const rawId = String(item.id || '').trim();
  const name = String(item.name || '').trim();
  if (!rawId || !name) return null;

  const isFolder = Boolean(item.folder);
  const inferredMime = isFolder
    ? 'application/vnd.onedrive.folder'
    : item.file?.mimeType || inferMimeTypeFromEntry(name, '');
  const driveId = item.parentReference?.driveId || fallbackCid || undefined;
  const cdnDownload =
    item['@content.downloadUrl'] || item['@microsoft.graph.downloadUrl'] || '';
  const apiContentDownload =
    driveId && fallbackAuthKey
      ? `https://api.onedrive.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(rawId)}/content?authkey=${encodeURIComponent(fallbackAuthKey)}`
      : `https://api.onedrive.com/v1.0/shares/${encodeOneDriveShareToken(shareUrl)}/items/${encodeURIComponent(rawId)}/content`;

  const downloadUrl = isFolder ? undefined : apiContentDownload || cdnDownload || undefined;
  const webViewLink =
    (item.webUrl && isAllowedOneDriveUrl(item.webUrl) ? item.webUrl : '') ||
    downloadUrl ||
    shareUrl;

  return {
    id: makeOneDriveEntryId(shareUrl, rawId),
    name,
    mimeType: inferredMime,
    webViewLink,
    provider: 'onedrive',
    downloadUrl,
    oneDriveShareUrl: shareUrl,
    oneDriveItemId: rawId,
    oneDriveDriveId: driveId,
    size: typeof item.size === 'number' ? String(item.size) : undefined,
  };
}

function buildOneDriveQueryCandidates(
  rawUrl: string,
  finalUrl: string,
  targetItemId?: string
): {
  shareTokens: string[];
  cid?: string;
  resid?: string;
  authkey?: string;
} {
  const urlCandidates = Array.from(
    new Set([rawUrl.trim(), finalUrl.trim()].filter((u) => u && isAllowedOneDriveUrl(u)))
  );

  let cid = '';
  let resid = '';
  let authkey = '';

  for (const candidate of urlCandidates) {
    try {
      const parsed = new URL(candidate);
      const qCid = parsed.searchParams.get('cid') || '';
      const qId = parsed.searchParams.get('id') || parsed.searchParams.get('resid') || '';
      const qAuth = parsed.searchParams.get('authkey') || '';
      const qRedeem = parsed.searchParams.get('redeem') || '';

      if (qCid && !cid) cid = qCid;
      if (qId && !resid) resid = qId;
      if (qAuth && !authkey) authkey = qAuth;

      if (qRedeem) {
        try {
          const decoded = Buffer.from(
            qRedeem.replace(/-/g, '+').replace(/_/g, '/'),
            'base64'
          ).toString('utf8');
          if (/^https?:\/\//i.test(decoded) && isAllowedOneDriveUrl(decoded)) {
            if (!urlCandidates.includes(decoded)) urlCandidates.push(decoded);
          }
        } catch {
          // ignore malformed redeem token
        }
      }

      // Check path-based /f/c/{cid}/{itemId}
      const pathMatch = parsed.pathname.match(/\/(?:f|u|x|b|w|p|t|i)\/c\/([^/]+)\/([^/?#]+)/i);
      if (pathMatch) {
        if (!cid) cid = pathMatch[1];
        if (!resid) resid = pathMatch[2];
      }
    } catch {
      // ignore invalid URL
    }
  }

  if (targetItemId) {
    resid = targetItemId;
  }

  return {
    shareTokens: urlCandidates.map(encodeOneDriveShareToken),
    cid: cid || undefined,
    resid: resid || undefined,
    authkey: authkey || undefined,
  };
}

async function fetchOneDriveChildrenJson(
  url: string,
  headers: Record<string, string>
): Promise<{
  rootItem: OneDriveDriveItemPayload;
  children: OneDriveDriveItemPayload[];
} | null> {
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': BROWSER_USER_AGENT,
      ...headers,
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) return null;

  const data = (await res.json().catch(() => null)) as OneDriveDriveItemPayload | null;
  if (!data || typeof data !== 'object') return null;

  const collected: OneDriveDriveItemPayload[] = Array.isArray(data.children)
    ? [...data.children]
    : Array.isArray(data.value)
      ? [...data.value]
      : [];

  let nextLink = data['@odata.nextLink'];
  let pages = 0;
  while (nextLink && pages < 5 && isAllowedOneDriveUrl(nextLink)) {
    pages += 1;
    const nextRes = await fetch(nextLink, {
      headers: {
        Accept: 'application/json',
        'User-Agent': BROWSER_USER_AGENT,
        ...headers,
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    });
    if (!nextRes.ok) break;
    const nextJson = (await nextRes.json().catch(() => null)) as OneDriveDriveItemPayload | null;
    if (!nextJson || !Array.isArray(nextJson.value)) break;
    collected.push(...nextJson.value);
    nextLink = nextJson['@odata.nextLink'];
  }

  return { rootItem: data, children: collected };
}

function extractSharePointListRowsFromHtml(html: string): Array<Record<string, unknown>> {
  const marker = 'g_listData';
  const idx = html.indexOf(marker);
  if (idx === -1) return [];
  const eqIdx = html.indexOf('=', idx);
  if (eqIdx === -1) return [];
  const braceStart = html.indexOf('{', eqIdx);
  if (braceStart === -1) return [];

  let depth = 0;
  let inString = false;
  let escaped = false;
  let endIdx = -1;

  for (let i = braceStart; i < Math.min(html.length, braceStart + 600_000); i += 1) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        endIdx = i + 1;
        break;
      }
    }
  }

  if (endIdx === -1) return [];
  try {
    const parsed = JSON.parse(html.slice(braceStart, endIdx)) as {
      ListData?: { Row?: Array<Record<string, unknown>> };
    };
    return Array.isArray(parsed.ListData?.Row) ? parsed.ListData!.Row! : [];
  } catch {
    return [];
  }
}

async function listSharePointAnonymousFolder(
  rawUrl: string,
  finalUrl: string,
  cookiesHeader: string,
  bodyText: string,
  overrideFolderPath?: string
): Promise<PublicDriveFileEntry[] | null> {
  const parsedFinal = new URL(finalUrl);
  if (!parsedFinal.hostname.toLowerCase().endsWith('.sharepoint.com')) {
    return null;
  }

  const origin = parsedFinal.origin;
  const folderPath =
    overrideFolderPath || parsedFinal.searchParams.get('id') || '';

  // Determine site path prefix (e.g. /personal/user_domain_com or /sites/sitename)
  const siteMatch = (folderPath || parsedFinal.pathname).match(/^(\/(?:personal|sites|teams)\/[^/]+)/i);
  const sitePath = siteMatch ? siteMatch[1] : '';

  const mapRowsToEntries = (rows: Array<Record<string, unknown>>): PublicDriveFileEntry[] => {
    const entries: PublicDriveFileEntry[] = [];
    rows.forEach((row) => {
      const name = String(row.FileLeafRef || row.LinkFilename || '').trim();
      const fileRef = String(row.FileRef || '').trim();
      const uniqueId = String(row.UniqueId || '').replace(/[{}]/g, '').trim();
      const isFolder = String(row.FSObjType ?? '') === '1';
      if (!name) return;

      const mimeType = isFolder
        ? 'application/vnd.onedrive.folder'
        : inferMimeTypeFromEntry(name, '');
      const downloadUrl = isFolder
        ? undefined
        : uniqueId
          ? `${origin}${sitePath}/_layouts/15/download.aspx?UniqueId=${encodeURIComponent(uniqueId)}`
          : fileRef
            ? `${origin}${sitePath}/_layouts/15/download.aspx?SourceUrl=${encodeURIComponent(fileRef)}`
            : undefined;
      const webViewLink = fileRef
        ? `${origin}${fileRef.startsWith('/') ? '' : '/'}${encodeURI(fileRef)}`
        : downloadUrl || rawUrl;

      entries.push({
        id: makeOneDriveEntryId(rawUrl, uniqueId || fileRef || name),
        name,
        mimeType,
        webViewLink,
        provider: 'onedrive',
        downloadUrl,
        oneDriveShareUrl: rawUrl,
        oneDriveItemId: fileRef || uniqueId || name,
        size: row.File_x0020_Size ? String(row.File_x0020_Size) : undefined,
      });
    });
    return entries.sort((a, b) => a.name.localeCompare(b.name));
  };

  if (!overrideFolderPath && bodyText) {
    const embeddedRows = extractSharePointListRowsFromHtml(bodyText);
    if (embeddedRows.length > 0) {
      return mapRowsToEntries(embeddedRows);
    }
  }

  if (folderPath) {
    const listRootMatch = folderPath.match(/^(\/(?:personal|sites|teams)\/[^/]+\/[^/]+)/i);
    const listRootUrl = listRootMatch ? listRootMatch[1] : `${sitePath}/Documents`;
    const renderEndpoint = `${origin}${sitePath}/_api/web/GetListUsingPath(DecodedUrl=@a1)/RenderListDataAsStream?@a1='${encodeURIComponent(
      listRootUrl
    )}'&RootFolder=${encodeURIComponent(folderPath)}`;
    try {
      const res = await fetch(renderEndpoint, {
        method: 'POST',
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json;odata=verbose',
          'Content-Type': 'application/json;odata=verbose',
          ...(cookiesHeader ? { Cookie: cookiesHeader } : {}),
        },
        body: JSON.stringify({
          parameters: {
            RenderOptions: 2,
            AllowMultipleValueFilterForTaxonomyFields: true,
            FolderServerRelativeUrl: folderPath,
          },
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as {
          ListData?: { Row?: Array<Record<string, unknown>> };
          d?: { RenderListDataAsStream?: { ListData?: { Row?: Array<Record<string, unknown>> } } };
        } | null;
        const rows =
          json?.ListData?.Row || json?.d?.RenderListDataAsStream?.ListData?.Row || [];
        if (Array.isArray(rows) && rows.length > 0) {
          return mapRowsToEntries(rows);
        }
      }
    } catch {
      // Fallback handled below
    }
  }

  return null;
}

async function listOneDriveFolderServer(
  rawUrl: string,
  targetItemId?: string,
  overrideFolderPath?: string
): Promise<{ files: PublicDriveFileEntry[]; isFolder: boolean }> {
  const cleanUrl = rawUrl.trim();
  if (!isAllowedOneDriveUrl(cleanUrl)) {
    throw new Error('Invalid Microsoft OneDrive / SharePoint URL.');
  }

  const resolved = await resolveOneDriveRedirects(cleanUrl, true);
  const { shareTokens, cid, resid, authkey } = buildOneDriveQueryCandidates(
    cleanUrl,
    resolved.finalUrl,
    targetItemId
  );

  // Strategy 1: Personal Content API v2.0 with Badger Token (supports 1drv.ms/f/c/, redeem links, modern shares)
  const badgerToken = await getOneDriveBadgerToken();
  if (badgerToken) {
    const badgerHeaders = {
      Authorization: `Badger ${badgerToken}`,
      Prefer: 'autoredeem',
    };

    const personalUrls: string[] = [];
    for (const token of shareTokens) {
      if (targetItemId) {
        personalUrls.push(
          `https://my.microsoftpersonalcontent.com/_api/v2.0/shares/${encodeURIComponent(token)}/items/${encodeURIComponent(targetItemId)}?$expand=children`,
          `https://my.microsoftpersonalcontent.com/_api/v2.0/shares/${encodeURIComponent(token)}/driveItem?$expand=children`
        );
      } else {
        personalUrls.push(
          `https://my.microsoftpersonalcontent.com/_api/v2.0/shares/${encodeURIComponent(token)}/driveItem?$expand=children`,
          `https://my.microsoftpersonalcontent.com/_api/v2.0/shares/${encodeURIComponent(token)}/root?$expand=children`
        );
      }
    }
    if (cid && resid) {
      const authParam = authkey ? `&authkey=${encodeURIComponent(authkey)}` : '';
      personalUrls.push(
        `https://my.microsoftpersonalcontent.com/_api/v2.0/drives/${encodeURIComponent(cid)}/items/${encodeURIComponent(resid)}?$expand=children${authParam}`
      );
    }

    for (const endpoint of personalUrls) {
      try {
        const res = await fetchOneDriveChildrenJson(endpoint, badgerHeaders);
        if (!res) continue;

        if (res.children.length > 0 || res.rootItem.folder) {
          const mapped = res.children
            .map((child) => mapOneDriveChildToEntry(child, cleanUrl, authkey, cid))
            .filter((x): x is PublicDriveFileEntry => Boolean(x))
            .sort((a, b) => a.name.localeCompare(b.name));
          return { files: mapped, isFolder: true };
        }

        if (res.rootItem.file && res.rootItem.id && res.rootItem.name) {
          const single = mapOneDriveChildToEntry(res.rootItem, cleanUrl, authkey, cid);
          return { files: single ? [single] : [], isFolder: false };
        }
      } catch {
        // Try next candidate
      }
    }
  }

  // Strategy 2: Legacy Consumer OneDrive Public Shares API (api.onedrive.com/v1.0)
  const legacyUrls: string[] = [];
  for (const token of shareTokens) {
    if (targetItemId) {
      legacyUrls.push(
        `https://api.onedrive.com/v1.0/shares/${encodeURIComponent(token)}/items/${encodeURIComponent(targetItemId)}?expand=children`,
        `https://api.onedrive.com/v1.0/shares/${encodeURIComponent(token)}/items/${encodeURIComponent(targetItemId)}/children`
      );
    } else {
      legacyUrls.push(
        `https://api.onedrive.com/v1.0/shares/${encodeURIComponent(token)}/driveItem?expand=children`,
        `https://api.onedrive.com/v1.0/shares/${encodeURIComponent(token)}/root?expand=children`
      );
    }
  }
  if (cid && resid && authkey) {
    legacyUrls.push(
      `https://api.onedrive.com/v1.0/drives/${encodeURIComponent(cid)}/items/${encodeURIComponent(resid)}?authkey=${encodeURIComponent(authkey)}&expand=children`
    );
  }

  for (const endpoint of legacyUrls) {
    try {
      const res = await fetchOneDriveChildrenJson(endpoint, {});
      if (!res) continue;
      if (res.children.length > 0 || res.rootItem.folder) {
        const mapped = res.children
          .map((child) => mapOneDriveChildToEntry(child, cleanUrl, authkey, cid))
          .filter((x): x is PublicDriveFileEntry => Boolean(x))
          .sort((a, b) => a.name.localeCompare(b.name));
        return { files: mapped, isFolder: true };
      }
      if (res.rootItem.file && res.rootItem.id && res.rootItem.name) {
        const single = mapOneDriveChildToEntry(res.rootItem, cleanUrl, authkey, cid);
        return { files: single ? [single] : [], isFolder: false };
      }
    } catch {
      // Try next candidate
    }
  }

  // Strategy 3: SharePoint / OneDrive for Business Anonymous Links
  const spFiles = await listSharePointAnonymousFolder(
    cleanUrl,
    resolved.finalUrl,
    resolved.cookiesHeader,
    resolved.bodyText,
    overrideFolderPath
  );
  if (spFiles) {
    return { files: spFiles, isFolder: true };
  }

  throw new Error(
    'Could not read Microsoft OneDrive folder. Ensure sharing is set to "Anyone with the link can view" (Consumer OneDrive 1drv.ms / onedrive.live.com).'
  );
}

async function fetchBinaryFromCandidateUrl(
  candidateUrl: string,
  allowHtmlFile: boolean,
  extraHeaders: Record<string, string> = {}
): Promise<{ buffer: Buffer; contentType: string } | null> {
  if (!candidateUrl || !isAllowedOneDriveUrl(candidateUrl)) return null;

  const cookieJar = new Map<string, string>();
  let currentUrl = candidateUrl;

  for (let hop = 0; hop < 8; hop += 1) {
    if (!isAllowedOneDriveUrl(currentUrl)) return null;
    const cookieStr = formatCookieHeader(cookieJar);
    const res = await fetch(currentUrl, {
      method: 'GET',
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        ...(cookieStr ? { Cookie: cookieStr } : {}),
        ...extraHeaders,
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
    });

    collectResponseCookies(res, cookieJar);
    const location = res.headers.get('location');
    if (location && res.status >= 300 && res.status < 400) {
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length === 0) return null;

    if (contentType.includes('text/html')) {
      const preview = buffer.subarray(0, 1024).toString('utf8').toLowerCase();
      const isAuthOrViewerHtml =
        preview.includes('login.microsoftonline.com') ||
        preview.includes('login.live.com') ||
        preview.includes('onedrive.aspx') ||
        preview.includes('sign in to your account');
      if (isAuthOrViewerHtml || !allowHtmlFile) {
        if (preview.includes('<html') || preview.includes('<!doctype')) {
          return null;
        }
      }
    }

    return { buffer, contentType };
  }

  return null;
}

async function downloadOneDriveFileServer(params: {
  url?: string;
  shareUrl?: string;
  itemId?: string;
  driveId?: string;
  downloadUrl?: string;
  fileName?: string;
}): Promise<{ buffer: Buffer; contentType: string }> {
  const lowerName = (params.fileName || '').toLowerCase();
  const allowHtmlFile = lowerName.endsWith('.html') || lowerName.endsWith('.htm');

  const rawPrimaryUrl = (params.shareUrl || params.url || params.downloadUrl || '').trim();
  const resolved =
    rawPrimaryUrl && isAllowedOneDriveUrl(rawPrimaryUrl)
      ? await resolveOneDriveRedirects(rawPrimaryUrl, false).catch(() => null)
      : null;

  const { shareTokens, cid, resid, authkey } = buildOneDriveQueryCandidates(
    rawPrimaryUrl || 'https://1drv.ms',
    resolved?.finalUrl || rawPrimaryUrl || 'https://1drv.ms',
    params.itemId
  );
  const resolvedDriveId = params.driveId || cid;
  const resolvedItemId = params.itemId || resid;

  // 1) Resolve fresh @content.downloadUrl via Badger Personal Content API v2.0
  const badgerToken = await getOneDriveBadgerToken();
  if (badgerToken) {
    const badgerHeaders = {
      Authorization: `Badger ${badgerToken}`,
      Prefer: 'autoredeem',
    };
    const metaCandidates: string[] = [];
    for (const token of shareTokens) {
      if (resolvedItemId) {
        metaCandidates.push(
          `https://my.microsoftpersonalcontent.com/_api/v2.0/shares/${encodeURIComponent(token)}/items/${encodeURIComponent(resolvedItemId)}?$select=id,name,@content.downloadUrl`
        );
      }
      metaCandidates.push(
        `https://my.microsoftpersonalcontent.com/_api/v2.0/shares/${encodeURIComponent(token)}/driveItem?$select=id,name,@content.downloadUrl`
      );
    }
    if (resolvedDriveId && resolvedItemId) {
      const authParam = authkey ? `&authkey=${encodeURIComponent(authkey)}` : '';
      metaCandidates.push(
        `https://my.microsoftpersonalcontent.com/_api/v2.0/drives/${encodeURIComponent(resolvedDriveId)}/items/${encodeURIComponent(resolvedItemId)}?$select=id,name,@content.downloadUrl${authParam}`
      );
    }

    for (const metaUrl of metaCandidates) {
      try {
        const metaRes = await fetch(metaUrl, {
          headers: {
            Accept: 'application/json',
            'User-Agent': BROWSER_USER_AGENT,
            ...badgerHeaders,
          },
          signal: AbortSignal.timeout(10000),
        });
        if (!metaRes.ok) continue;
        const metaJson = (await metaRes.json().catch(() => null)) as OneDriveDriveItemPayload | null;
        const freshDl =
          metaJson?.['@content.downloadUrl'] || metaJson?.['@microsoft.graph.downloadUrl'];
        if (freshDl) {
          const downloaded = await fetchBinaryFromCandidateUrl(freshDl, allowHtmlFile);
          if (downloaded) return downloaded;
        }
      } catch {
        // Try next candidate
      }
    }
  }

  // 2) Candidate direct & legacy OneDrive/SharePoint URLs
  const candidateUrls: string[] = [];
  if (params.downloadUrl && isAllowedOneDriveUrl(params.downloadUrl)) {
    candidateUrls.push(params.downloadUrl);
  }
  if (resolvedDriveId && resolvedItemId && authkey) {
    candidateUrls.push(
      `https://api.onedrive.com/v1.0/drives/${encodeURIComponent(resolvedDriveId)}/items/${encodeURIComponent(resolvedItemId)}/content?authkey=${encodeURIComponent(authkey)}`,
      `https://onedrive.live.com/download?cid=${encodeURIComponent(resolvedDriveId)}&resid=${encodeURIComponent(resolvedItemId)}&authkey=${encodeURIComponent(authkey)}`
    );
  }
  for (const token of shareTokens) {
    if (resolvedItemId) {
      candidateUrls.push(
        `https://api.onedrive.com/v1.0/shares/${encodeURIComponent(token)}/items/${encodeURIComponent(resolvedItemId)}/content`
      );
    }
    candidateUrls.push(
      `https://api.onedrive.com/v1.0/shares/${encodeURIComponent(token)}/root/content`
    );
  }
  if (params.url && isAllowedOneDriveUrl(params.url)) {
    try {
      const u = new URL(params.url);
      u.searchParams.set('download', '1');
      candidateUrls.push(u.toString());
    } catch {
      // ignore
    }
    candidateUrls.push(params.url);
  }

  const cookieHeaders: Record<string, string> = resolved?.cookiesHeader
    ? { Cookie: resolved.cookiesHeader }
    : {};

  for (const cand of Array.from(new Set(candidateUrls))) {
    const downloaded = await fetchBinaryFromCandidateUrl(cand, allowHtmlFile, cookieHeaders);
    if (downloaded) return downloaded;
  }

  throw new Error(
    'Could not download file from Microsoft OneDrive. Ensure the file/folder is shared as "Anyone with the link can view".'
  );
}

function extractDriveFolderIdServer(urlOrId: string): string | null {
  const trimmed = urlOrId.trim();
  if (!trimmed) return null;
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch?.[1]) return folderMatch[1];
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch?.[1]) return idParamMatch[1];
  if (DRIVE_ID_REGEX.test(trimmed)) return trimmed;
  return null;
}

async function listDriveFolderServer(
  folderId: string,
  driveAccessToken?: string
): Promise<PublicDriveFileEntry[]> {
  if (driveAccessToken) {
    try {
      const query = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
      const fields = encodeURIComponent('files(id,name,mimeType,webViewLink)');
      const apiRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&pageSize=200`,
        {
          headers: { Authorization: `Bearer ${driveAccessToken}` },
          signal: AbortSignal.timeout(12000),
        }
      );
      if (apiRes.ok) {
        const payload = (await apiRes.json()) as { files?: PublicDriveFileEntry[] };
        if (Array.isArray(payload.files)) {
          return payload.files;
        }
      }
    } catch {
      // Fallback to public embeddedfolderview
    }
  }

  const targetUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}`;
  const upstream = await fetch(targetUrl, {
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });
  if (!upstream.ok) {
    throw new Error(`Google Drive folder returned HTTP ${upstream.status}. Ensure sharing is "Anyone with the link can view".`);
  }
  const html = await upstream.text();
  if (
    html.includes('accounts.google.com/ServiceLogin') ||
    html.includes('Sign in - Google Accounts')
  ) {
    throw new Error('Google Drive memorizer backup folder is private. Set sharing to "Anyone with the link can view".');
  }
  return parseEmbeddedFolderHtml(html, folderId);
}

async function downloadDriveFileServer(
  fileId: string,
  mimeType: string,
  driveAccessToken?: string
): Promise<Buffer> {
  const isGoogleSheet = mimeType === 'application/vnd.google-apps.spreadsheet';
  if (driveAccessToken) {
    try {
      const apiUrl = isGoogleSheet
        ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            fileId
          )}/export?mimeType=${encodeURIComponent(
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          )}`
        : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
      const res = await fetch(apiUrl, {
        headers: { Authorization: `Bearer ${driveAccessToken}` },
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        return Buffer.from(await res.arrayBuffer());
      }
    } catch {
      // Fallback to public download URLs
    }
  }

  const candidateUrls = isGoogleSheet
    ? [
        `https://docs.google.com/spreadsheets/d/${encodeURIComponent(fileId)}/export?format=xlsx`,
        `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`,
      ]
    : [
        `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`,
        `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}&confirm=t`,
        `https://docs.google.com/spreadsheets/d/${encodeURIComponent(fileId)}/export?format=xlsx`,
      ];

  for (const url of candidateUrls) {
    try {
      const upstream = await fetch(url, {
        headers: { 'User-Agent': BROWSER_USER_AGENT },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
      if (!upstream.ok) continue;
      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      const buffer = Buffer.from(await upstream.arrayBuffer());
      if (contentType.includes('text/html')) {
        const preview = buffer.subarray(0, 512).toString('utf8').toLowerCase();
        if (preview.includes('<html') || preview.includes('<!doctype')) {
          continue;
        }
      }
      return buffer;
    } catch {
      // Try next URL
    }
  }
  throw new Error(`Could not download Drive file ${fileId}.`);
}

function normalizeTrxId(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

function parseNumericAmount(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[৳$,\sBDTtkTK]/gi, '').trim();
    if (/^\d+(?:\.\d+)?$/.test(cleaned)) {
      const n = Number(cleaned);
      if (Number.isFinite(n)) return n;
    }
  }
  return undefined;
}

function extractRecordsFromObjectArray(
  rows: unknown[],
  fileName: string,
  sheetName?: string
): ParsedDriveTrxRecord[] {
  const out: ParsedDriveTrxRecord[] = [];
  for (const item of rows) {
    if (typeof item === 'string' || typeof item === 'number') {
      const raw = String(item).trim();
      const norm = normalizeTrxId(raw);
      if (norm.length >= 4) {
        out.push({ trxId: raw, normalizedTrxId: norm, fileName, sheetName });
      }
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const normMap: Record<string, unknown> = {};
    Object.entries(obj).forEach(([k, v]) => {
      normMap[k.trim().toLowerCase().replace(/[\s_-]+/g, '')] = v;
    });

    const rawTrx = [
      'transactionid',
      'trxid',
      'txnid',
      'txid',
      'tid',
      'trx',
      'transaction',
      'paymentid',
      'reference',
      'ref',
      'code',
      'id',
    ]
      .map((k) => normMap[k])
      .find((v) => v !== undefined && v !== null && String(v).trim() !== '');

    if (rawTrx === undefined) continue;
    const trxStr = String(rawTrx).trim();
    const normTrx = normalizeTrxId(trxStr);
    if (normTrx.length < 4) continue;

    const rawAmount = ['amount', 'paidamount', 'price', 'fee', 'tk', 'taka']
      .map((k) => normMap[k])
      .find((v) => v !== undefined && v !== null && String(v).trim() !== '');
    const rawEmail = ['gmail', 'email', 'useremail', 'studentemail', 'account']
      .map((k) => normMap[k])
      .find((v) => v !== undefined && v !== null && String(v).trim() !== '');
    const rawStatus = ['status', 'state', 'verified']
      .map((k) => normMap[k])
      .find((v) => v !== undefined && v !== null && String(v).trim() !== '');
    const rawMethod = ['method', 'provider', 'gateway', 'channel', 'via']
      .map((k) => normMap[k])
      .find((v) => v !== undefined && v !== null && String(v).trim() !== '');
    const rawSender = ['sender', 'senderphone', 'phone', 'mobile', 'from', 'number']
      .map((k) => normMap[k])
      .find((v) => v !== undefined && v !== null && String(v).trim() !== '');

    out.push({
      trxId: trxStr,
      normalizedTrxId: normTrx,
      amount: parseNumericAmount(rawAmount),
      email: rawEmail ? String(rawEmail).trim() : undefined,
      status: rawStatus ? String(rawStatus).trim() : undefined,
      method: rawMethod ? String(rawMethod).trim() : undefined,
      sender: rawSender ? String(rawSender).trim() : undefined,
      fileName,
      sheetName,
    });
  }
  return out;
}

function isTransactionBackupFile(entry: PublicDriveFileEntry): boolean {
  if (isCloudFolderMime(entry.mimeType)) return false;
  const lower = entry.name.toLowerCase();
  const mime = entry.mimeType.toLowerCase();
  return (
    mime === 'application/json' ||
    mime === 'application/vnd.google-apps.spreadsheet' ||
    lower.endsWith('.json') ||
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.csv') ||
    lower.endsWith('.tsv') ||
    (!lower.includes('.') && mime === 'application/octet-stream')
  );
}

async function parseTransactionBuffer(
  fileName: string,
  mimeType: string,
  buffer: Buffer
): Promise<ParsedDriveTrxRecord[]> {
  const lower = fileName.toLowerCase();
  const isJson = mimeType === 'application/json' || lower.endsWith('.json');
  const trimmedText = buffer.toString('utf8').replace(/^\uFEFF/, '').trim();

  if (isJson || trimmedText.startsWith('[') || trimmedText.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmedText) as unknown;
      if (Array.isArray(parsed)) {
        return extractRecordsFromObjectArray(parsed, fileName);
      }
      if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        for (const arrayKey of [
          'transactions',
          'records',
          'payments',
          'data',
          'items',
          'rows',
          'list',
          'trxIds',
          'trx_ids',
        ]) {
          if (Array.isArray(obj[arrayKey])) {
            return extractRecordsFromObjectArray(obj[arrayKey] as unknown[], fileName);
          }
        }
        // Key-value map: { "TRX123": { amount: 499, gmail: "..." }, "TRX456": true }
        const records: ParsedDriveTrxRecord[] = [];
        Object.entries(obj).forEach(([key, val]) => {
          const norm = normalizeTrxId(key);
          if (norm.length < 4) return;
          if (val && typeof val === 'object' && !Array.isArray(val)) {
            const sub = extractRecordsFromObjectArray([{ trxId: key, ...(val as object) }], fileName);
            if (sub.length > 0) records.push(...sub);
          } else if (val) {
            records.push({ trxId: key, normalizedTrxId: norm, fileName });
          }
        });
        return records;
      }
    } catch {
      if (isJson) {
        throw new Error(`Invalid JSON syntax in ${fileName}`);
      }
    }
  }

  // Fallback to Excel / CSV / TSV / Google Sheet workbook parsing
  const XLSX = await import('xlsx');
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const records: ParsedDriveTrxRecord[] = [];
  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
    if (rows.length > 0) {
      const parsedRows = extractRecordsFromObjectArray(rows, fileName, sheetName);
      if (parsedRows.length > 0) {
        records.push(...parsedRows);
        continue;
      }
    }
    // Single-column headerless list fallback
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
    matrix.forEach((row) => {
      if (!Array.isArray(row)) return;
      row.forEach((cell) => {
        const s = String(cell ?? '').trim();
        const norm = normalizeTrxId(s);
        if (norm.length >= 6 && !/^(TRANSACTION|TRX|AMOUNT|EMAIL|GMAIL|STATUS|DATE)/i.test(norm)) {
          records.push({ trxId: s, normalizedTrxId: norm, fileName, sheetName });
        }
      });
    });
  }
  return records;
}

async function scanMemorizerBackupTransactions(
  folderUrlOrId: string,
  driveAccessToken?: string
): Promise<{
  records: ParsedDriveTrxRecord[];
  fileSummaries: Array<{
    id: string;
    name: string;
    mimeType: string;
    recordCount: number;
    error?: string;
  }>;
}> {
  const isOneDrive = isOneDriveUrlServer(folderUrlOrId);
  const filesById = new Map<string, PublicDriveFileEntry>();

  if (isOneDrive) {
    const rootRes = await listOneDriveFolderServer(folderUrlOrId);
    const subfolderEntries: PublicDriveFileEntry[] = [];
    rootRes.files.forEach((entry) => {
      if (isCloudFolderMime(entry.mimeType)) {
        subfolderEntries.push(entry);
      } else if (isTransactionBackupFile(entry)) {
        filesById.set(entry.id, entry);
      }
    });

    for (const sub of subfolderEntries.slice(0, 10)) {
      try {
        const subIsSpPath = Boolean(sub.oneDriveItemId?.startsWith('/'));
        const subRes = await listOneDriveFolderServer(
          sub.oneDriveShareUrl || folderUrlOrId,
          subIsSpPath ? undefined : sub.oneDriveItemId,
          subIsSpPath ? sub.oneDriveItemId : undefined
        );
        subRes.files.forEach((child) => {
          if (isTransactionBackupFile(child) && !filesById.has(child.id)) {
            filesById.set(child.id, child);
          }
        });
      } catch {
        // Skip inaccessible subfolder
      }
    }
  } else {
    const folderId = extractDriveFolderIdServer(folderUrlOrId);
    if (!folderId) {
      throw new Error('Invalid Google Drive or Microsoft OneDrive backup folder URL.');
    }

    const rootEntries = await listDriveFolderServer(folderId, driveAccessToken);
    const subfolderIds: string[] = [];

    rootEntries.forEach((entry) => {
      if (isCloudFolderMime(entry.mimeType)) {
        subfolderIds.push(entry.id);
      } else if (isTransactionBackupFile(entry)) {
        filesById.set(entry.id, entry);
      }
    });

    // Scan up to 10 immediate subfolders (e.g., if user organizes transactions by month/folder)
    for (const subId of subfolderIds.slice(0, 10)) {
      try {
        const children = await listDriveFolderServer(subId, driveAccessToken);
        children.forEach((child) => {
          if (isTransactionBackupFile(child) && !filesById.has(child.id)) {
            filesById.set(child.id, child);
          }
        });
      } catch {
        // Skip inaccessible subfolder
      }
    }
  }

  const targetFiles = Array.from(filesById.values());
  const records: ParsedDriveTrxRecord[] = [];
  const fileSummaries: Array<{
    id: string;
    name: string;
    mimeType: string;
    recordCount: number;
    error?: string;
  }> = [];

  for (const file of targetFiles) {
    try {
      const buffer =
        file.provider === 'onedrive'
          ? (
              await downloadOneDriveFileServer({
                url: file.webViewLink,
                shareUrl: file.oneDriveShareUrl,
                itemId: file.oneDriveItemId,
                driveId: file.oneDriveDriveId,
                downloadUrl: file.downloadUrl,
                fileName: file.name,
              })
            ).buffer
          : await downloadDriveFileServer(file.id, file.mimeType, driveAccessToken);
      const parsed = await parseTransactionBuffer(file.name, file.mimeType, buffer);
      records.push(...parsed);
      fileSummaries.push({
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        recordCount: parsed.length,
      });
    } catch (err) {
      fileSummaries.push({
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        recordCount: 0,
        error: err instanceof Error ? err.message : 'Parse error',
      });
    }
  }

  return { records, fileSummaries };
}

function parseNumericPriceText(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw ?? '').replace(/[৳$,\s]/g, '').trim();
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function isValidPackageIdParam(packageId: string): boolean {
  return (
    packageId.length >= 1 &&
    packageId.length <= 120 &&
    !/[\/\\?#]/.test(packageId) &&
    !packageId.includes('..')
  );
}

function isFreePriceTextServer(raw: unknown): boolean {
  const normalized = String(raw ?? '').trim().toLowerCase();
  if (!normalized) return false;
  const numericStripped = normalized
    .replace(/[৳$,\s]/g, '')
    .replace(/^(bdt|tk|taka)+/i, '')
    .replace(/(tk|taka)+$/i, '');
  return (
    normalized === 'free' ||
    normalized === 'free access' ||
    normalized === 'ফ্রি' ||
    numericStripped === '0' ||
    numericStripped === '0.0' ||
    numericStripped === '0.00'
  );
}

/* ============================================================
 * Express App Setup
 * ============================================================ */
async function createServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '1mb' }));

  // Public Google Drive folder scanner (uses embeddedfolderview for shared "Anyone with the link" folders)
  app.get('/api/drive/public-folder', async (req, res) => {
    const rawFolderId = typeof req.query.folderId === 'string' ? req.query.folderId.trim() : '';
    if (!DRIVE_ID_REGEX.test(rawFolderId)) {
      res.status(400).json({ error: 'Invalid Google Drive folderId.' });
      return;
    }

    try {
      const targetUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(rawFolderId)}`;
      const upstream = await fetch(targetUrl, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml',
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });

      if (!upstream.ok) {
        res.status(upstream.status).json({
          error: `Google Drive folder returned HTTP ${upstream.status}. Ensure sharing is "Anyone with the link can view".`,
        });
        return;
      }

      const html = await upstream.text();
      if (
        html.includes('accounts.google.com/ServiceLogin') ||
        html.includes('Sign in - Google Accounts')
      ) {
        res.status(403).json({
          error:
            'Google Drive folder is private. Set sharing to "Anyone with the link can view" or reconnect Google Drive.',
        });
        return;
      }

      const files = parseEmbeddedFolderHtml(html, rawFolderId);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json({ files });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to scan public Google Drive folder.';
      res.status(502).json({ error: message });
    }
  });

  // Public Google Drive file / Google Sheet exporter (bypasses browser CORS for shared links)
  app.get('/api/drive/public-file', async (req, res) => {
    const rawFileId = typeof req.query.fileId === 'string' ? req.query.fileId.trim() : '';
    const mimeType = typeof req.query.mimeType === 'string' ? req.query.mimeType.trim() : '';

    if (!DRIVE_ID_REGEX.test(rawFileId)) {
      res.status(400).json({ error: 'Invalid Google Drive fileId.' });
      return;
    }

    const isGoogleSheet = mimeType === 'application/vnd.google-apps.spreadsheet';
    const candidateUrls = isGoogleSheet
      ? [
          `https://docs.google.com/spreadsheets/d/${encodeURIComponent(rawFileId)}/export?format=xlsx`,
          `https://drive.usercontent.google.com/download?id=${encodeURIComponent(rawFileId)}&export=download&confirm=t`,
        ]
      : [
          `https://drive.usercontent.google.com/download?id=${encodeURIComponent(rawFileId)}&export=download&confirm=t`,
          `https://drive.google.com/uc?export=download&id=${encodeURIComponent(rawFileId)}&confirm=t`,
          `https://docs.google.com/spreadsheets/d/${encodeURIComponent(rawFileId)}/export?format=xlsx`,
        ];

    for (const url of candidateUrls) {
      try {
        const upstream = await fetch(url, {
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
          },
          redirect: 'follow',
        });

        if (!upstream.ok) continue;

        const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
        const arrayBuf = await upstream.arrayBuffer();
        const buffer = Buffer.from(arrayBuf);

        // Skip HTML login / virus-warning pages if we got an HTML response instead of file bytes
        if (contentType.includes('text/html')) {
          const preview = buffer.subarray(0, 512).toString('utf8').toLowerCase();
          if (preview.includes('<html') || preview.includes('<!doctype')) {
            continue;
          }
        }

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.setHeader(
          'Content-Type',
          contentType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        res.send(buffer);
        return;
      } catch {
        // Try next candidate URL
      }
    }

    res.status(403).json({
      error:
        'Could not download public Drive file. Ensure the file is shared as "Anyone with the link can view" or reconnect Google Drive.',
    });
  });

  // Public Microsoft OneDrive / SharePoint folder scanner
  app.get('/api/onedrive/public-folder', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const itemId = typeof req.query.itemId === 'string' ? req.query.itemId.trim() : undefined;
    const folderPath =
      typeof req.query.folderPath === 'string' ? req.query.folderPath.trim() : undefined;

    if (!rawUrl || !isAllowedOneDriveUrl(rawUrl)) {
      res.status(400).json({ error: 'Invalid Microsoft OneDrive / SharePoint URL.' });
      return;
    }

    try {
      const result = await listOneDriveFolderServer(rawUrl, itemId || undefined, folderPath || undefined);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to scan Microsoft OneDrive folder.';
      res.status(502).json({ error: message });
    }
  });

  // Public Microsoft OneDrive / SharePoint file downloader
  app.get('/api/onedrive/public-file', async (req, res) => {
    const url = typeof req.query.url === 'string' ? req.query.url.trim() : undefined;
    const shareUrl = typeof req.query.shareUrl === 'string' ? req.query.shareUrl.trim() : undefined;
    const itemId = typeof req.query.itemId === 'string' ? req.query.itemId.trim() : undefined;
    const driveId = typeof req.query.driveId === 'string' ? req.query.driveId.trim() : undefined;
    const downloadUrl =
      typeof req.query.downloadUrl === 'string' ? req.query.downloadUrl.trim() : undefined;
    const fileName = typeof req.query.fileName === 'string' ? req.query.fileName.trim() : undefined;

    const anyUrl = [url, shareUrl, downloadUrl].find((u) => u && isAllowedOneDriveUrl(u));
    if (!anyUrl) {
      res.status(400).json({ error: 'Invalid Microsoft OneDrive / SharePoint file URL.' });
      return;
    }

    try {
      const result = await downloadOneDriveFileServer({
        url,
        shareUrl,
        itemId,
        driveId,
        downloadUrl,
        fileName,
      });
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Content-Type', result.contentType || 'application/octet-stream');
      res.send(result.buffer);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not download public OneDrive file.';
      res.status(403).json({ error: message });
    }
  });

  // Verify student payment Transaction ID against Drive "memorizer backup" folder & lock 1 TrxID = 1 Gmail
  app.post('/api/payments/verify-transaction', async (req, res) => {
    const authHeader = String(req.headers.authorization || '');
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!idToken) {
      res.status(401).json({ error: 'অনুগ্রহ করে আপনার Gmail অ্যাকাউন্ট দিয়ে সাইন ইন করুন।' });
      return;
    }

    let verifiedUser: VerifiedFirebaseUser;
    try {
      verifiedUser = await verifyFirebaseIdToken(idToken);
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Authentication verification failed.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const rawTrxId = typeof body.transactionId === 'string' ? body.transactionId.trim() : '';
    const packageId = typeof body.packageId === 'string' ? body.packageId.trim() : '';
    const paymentMethod =
      typeof body.paymentMethod === 'string' && body.paymentMethod.trim()
        ? body.paymentMethod.trim()
        : 'bKash';
    const senderPhone = typeof body.senderPhone === 'string' ? body.senderPhone.trim() : '';

    const normalizedTrx = normalizeTrxId(rawTrxId);
    if (normalizedTrx.length < 4 || normalizedTrx.length > 80) {
      res.status(400).json({ error: 'সঠিক Transaction ID লিখুন (৪ থেকে ৮০ অক্ষরের মধ্যে)।' });
      return;
    }
    if (!isValidPackageIdParam(packageId)) {
      res.status(400).json({ error: 'Invalid package selected.' });
      return;
    }

    // Read authoritative Payment Config & Package doc from Firestore using the caller's verified token
    const [paymentConfigDoc, packageDoc] = await Promise.all([
      fetchFirestoreDocument('appConfig/payment', idToken),
      fetchFirestoreDocument(`packages/${encodeURIComponent(packageId)}`, idToken),
    ]);

    if (!packageDoc.exists || !packageDoc.data) {
      res.status(404).json({ error: 'প্যাকেজটি পাওয়া যায়নি।' });
      return;
    }
    if (packageDoc.data.isActive === false) {
      res.status(400).json({ error: 'এই প্যাকেজটি বর্তমানে সক্রিয় নয়।' });
      return;
    }

    const backupFolderUrl = String(paymentConfigDoc.data?.memorizerBackupFolderUrl ?? '').trim();
    if (!backupFolderUrl) {
      res.status(400).json({
        error:
          'অ্যাডমিন প্যানেল থেকে এখনো memorizer backup ড্রাইভ ফোল্ডার সেট করা হয়নি। অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করুন।',
      });
      return;
    }

    const packageTitle = String(packageDoc.data.title ?? packageId);
    const packagePrice = parseNumericPriceText(packageDoc.data.priceText);
    const callerEmailLower = verifiedUser.email.toLowerCase();

    try {
      const outcome = await withClaimsLock(async () => {
        const claimsMap = await readLocalClaimsMap();
        const existingLocal = claimsMap[normalizedTrx];

        // Check Firestore transactionClaims/{normalizedTrx} if rules allow reading
        const remoteClaimDoc = await fetchFirestoreDocument(
          `transactionClaims/${normalizedTrx}`,
          idToken
        );
        const existingRemoteEmail =
          remoteClaimDoc.exists && remoteClaimDoc.data?.claimedByEmail
            ? String(remoteClaimDoc.data.claimedByEmail).trim().toLowerCase()
            : null;
        const existingRemotePackage =
          remoteClaimDoc.exists && remoteClaimDoc.data?.packageId
            ? String(remoteClaimDoc.data.packageId).trim()
            : null;

        if (existingLocal && existingLocal.claimedByEmail.toLowerCase() !== callerEmailLower) {
          return {
            status: 409 as const,
            error:
              'এই Transaction ID টি ইতিমধ্যে অন্য একটি Gmail অ্যাকাউন্টের সাথে ম্যাচ হয়ে গেছে। একটি Transaction ID শুধুমাত্র একটি Gmail-এ ব্যবহার করা যাবে।',
          };
        }

        if (existingRemoteEmail && existingRemoteEmail !== callerEmailLower) {
          return {
            status: 409 as const,
            error:
              'এই Transaction ID টি ইতিমধ্যে অন্য একটি Gmail অ্যাকাউন্টের সাথে ম্যাচ হয়ে গেছে। একটি Transaction ID শুধুমাত্র একটি Gmail-এ ব্যবহার করা যাবে।',
          };
        }

        if (
          (existingLocal && existingLocal.packageId !== packageId) ||
          (existingRemotePackage && existingRemotePackage !== packageId)
        ) {
          return {
            status: 409 as const,
            error: 'এই Transaction ID টি ইতিমধ্যে অন্য একটি প্যাকেজে ব্যবহার করা হয়েছে।',
          };
        }

        if (existingLocal && existingLocal.claimedByEmail.toLowerCase() === callerEmailLower) {
          return {
            status: 200 as const,
            alreadyClaimedByUser: true,
            claim: existingLocal,
            matchedRecord: {
              amount: existingLocal.matchedAmount,
              fileName: existingLocal.matchedFileName,
            },
          };
        }

        if (existingRemoteEmail && existingRemoteEmail === callerEmailLower) {
          const syncedClaim: StoredTransactionClaim = {
            normalizedTransactionId: normalizedTrx,
            transactionId: rawTrxId,
            claimedByUid: verifiedUser.uid,
            claimedByEmail: verifiedUser.email,
            packageId,
            packageTitle,
            paymentMethod,
            senderPhone: senderPhone || undefined,
            matchedAmount:
              typeof remoteClaimDoc.data?.matchedAmount === 'number'
                ? remoteClaimDoc.data.matchedAmount
                : undefined,
            matchedFileName: remoteClaimDoc.data?.matchedFileName
              ? String(remoteClaimDoc.data.matchedFileName)
              : undefined,
            claimedAt:
              typeof remoteClaimDoc.data?.claimedAt === 'number'
                ? remoteClaimDoc.data.claimedAt
                : Date.now(),
          };
          claimsMap[normalizedTrx] = syncedClaim;
          await writeLocalClaimsMap(claimsMap);
          return {
            status: 200 as const,
            alreadyClaimedByUser: true,
            claim: syncedClaim,
            matchedRecord: {
              amount: syncedClaim.matchedAmount,
              fileName: syncedClaim.matchedFileName,
            },
          };
        }

        // Scan Google Drive memorizer backup folder
        const scanResult = await scanMemorizerBackupTransactions(backupFolderUrl);
        if (scanResult.fileSummaries.length === 0) {
          return {
            status: 400 as const,
            error:
              'memorizer backup ড্রাইভ ফোল্ডারে কোনো JSON বা Excel/CSV ট্রানজেকশন ফাইল পাওয়া যায়নি।',
          };
        }

        const matched = scanResult.records.find((r) => r.normalizedTrxId === normalizedTrx);
        if (!matched) {
          return {
            status: 404 as const,
            error:
              'ড্রাইভের memorizer backup ফাইলে এই Transaction ID টি পাওয়া যায়নি। অনুগ্রহ করে সঠিক TrxID যাচাই করে আবার চেষ্টা করুন।',
          };
        }

        if (
          matched.status &&
          ['rejected', 'failed', 'cancelled', 'canceled', 'refunded', 'invalid', 'void', 'false'].includes(
            matched.status.toLowerCase()
          )
        ) {
          return {
            status: 400 as const,
            error: `এই Transaction ID টি ফাইলে "${matched.status}" অবস্থায় রয়েছে এবং ব্যবহারযোগ্য নয়।`,
          };
        }

        if (matched.email && matched.email.toLowerCase() !== callerEmailLower) {
          return {
            status: 403 as const,
            error:
              'ড্রাইভের রেকর্ডে এই Transaction ID টি অন্য একটি Gmail-এর জন্য নির্ধারিত রয়েছে।',
          };
        }

        if (
          packagePrice !== null &&
          packagePrice > 0 &&
          typeof matched.amount === 'number' &&
          matched.amount > 0 &&
          matched.amount < packagePrice
        ) {
          return {
            status: 400 as const,
            error: `পরিশোধিত পরিমাণ (৳${matched.amount}) প্যাকেজের মূল্য (৳${packagePrice}) এর চেয়ে কম।`,
          };
        }

        const newClaim: StoredTransactionClaim = {
          normalizedTransactionId: normalizedTrx,
          transactionId: rawTrxId,
          claimedByUid: verifiedUser.uid,
          claimedByEmail: verifiedUser.email,
          packageId,
          packageTitle,
          paymentMethod: matched.method || paymentMethod,
          senderPhone: senderPhone || matched.sender || undefined,
          matchedAmount: matched.amount,
          matchedFileName: matched.fileName,
          claimedAt: Date.now(),
        };

        const firestoreResult = await createTransactionClaimInFirestore(newClaim, idToken);
        if (firestoreResult === 'already_exists') {
          return {
            status: 409 as const,
            error:
              'এই Transaction ID টি ইতিমধ্যে অন্য একটি Gmail অ্যাকাউন্টের সাথে ম্যাচ হয়ে গেছে।',
          };
        }

        claimsMap[normalizedTrx] = newClaim;
        await writeLocalClaimsMap(claimsMap);

        return {
          status: 200 as const,
          alreadyClaimedByUser: false,
          claim: newClaim,
          matchedRecord: {
            amount: matched.amount,
            fileName: matched.fileName,
          },
          firestoreClaimPersisted: firestoreResult === 'created',
        };
      });

      if (outcome.status !== 200) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }

      res.json({
        verified: true,
        alreadyClaimedByUser: outcome.alreadyClaimedByUser,
        claim: outcome.claim,
        matchedRecord: outcome.matchedRecord,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Transaction verification failed.';
      res.status(502).json({ error: message });
    }
  });

  // Activate a Free package (priceText: "Free" / "0" / "৳0") for a signed-in user without Transaction ID
  app.post('/api/payments/enroll-free', async (req, res) => {
    const authHeader = String(req.headers.authorization || '');
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!idToken) {
      res.status(401).json({ error: 'অনুগ্রহ করে আপনার Gmail অ্যাকাউন্ট দিয়ে সাইন ইন করুন।' });
      return;
    }

    let verifiedUser: VerifiedFirebaseUser;
    try {
      verifiedUser = await verifyFirebaseIdToken(idToken);
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Authentication verification failed.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const packageId = typeof body.packageId === 'string' ? body.packageId.trim() : '';
    if (!isValidPackageIdParam(packageId)) {
      res.status(400).json({ error: 'Invalid package selected.' });
      return;
    }

    const packageDoc = await fetchFirestoreDocument(
      `packages/${encodeURIComponent(packageId)}`,
      idToken
    );
    if (!packageDoc.exists || !packageDoc.data) {
      res.status(404).json({ error: 'প্যাকেজটি পাওয়া যায়নি।' });
      return;
    }
    if (packageDoc.data.isActive === false) {
      res.status(400).json({ error: 'এই প্যাকেজটি বর্তমানে সক্রিয় নয়।' });
      return;
    }
    if (!isFreePriceTextServer(packageDoc.data.priceText)) {
      res.status(400).json({
        error: 'এই প্যাকেজটি ফ্রি নয়। পেমেন্ট সম্পন্ন করে Transaction ID জমা দিন।',
      });
      return;
    }

    const packageTitle = String(packageDoc.data.title ?? packageId);
    const pkgHash = crypto.createHash('sha1').update(packageId).digest('hex').slice(0, 8).toUpperCase();
    const cleanPkgPart =
      packageId
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 24) || 'PKG';
    const cleanUidPart = verifiedUser.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'USER';
    const freeClaimId = `FREE_${cleanPkgPart}_${pkgHash}_${cleanUidPart}`;

    try {
      const outcome = await withClaimsLock(async () => {
        const claimsMap = await readLocalClaimsMap();
        const existingLocal = claimsMap[freeClaimId];
        const remoteClaimDoc = await fetchFirestoreDocument(
          `transactionClaims/${freeClaimId}`,
          idToken
        );

        const existingRemoteUid =
          remoteClaimDoc.exists && remoteClaimDoc.data?.claimedByUid
            ? String(remoteClaimDoc.data.claimedByUid).trim()
            : null;

        if (existingRemoteUid && existingRemoteUid !== verifiedUser.uid) {
          return {
            status: 409 as const,
            error: 'Free claim identifier conflict. Please try again.',
          };
        }

        const claimRecord: StoredTransactionClaim = {
          normalizedTransactionId: freeClaimId,
          transactionId: 'FREE',
          claimedByUid: verifiedUser.uid,
          claimedByEmail: verifiedUser.email,
          packageId,
          packageTitle,
          paymentMethod: 'Free',
          matchedAmount: 0,
          claimedAt:
            typeof remoteClaimDoc.data?.claimedAt === 'number'
              ? remoteClaimDoc.data.claimedAt
              : existingLocal?.claimedAt || Date.now(),
        };

        let firestoreClaimPersisted = Boolean(remoteClaimDoc.exists);
        if (!remoteClaimDoc.exists) {
          const firestoreResult = await createTransactionClaimInFirestore(claimRecord, idToken);
          if (firestoreResult === 'created') {
            firestoreClaimPersisted = true;
          } else if (firestoreResult === 'already_exists') {
            const recheck = await fetchFirestoreDocument(
              `transactionClaims/${freeClaimId}`,
              idToken
            );
            if (
              recheck.exists &&
              String(recheck.data?.claimedByUid ?? '').trim() !== verifiedUser.uid
            ) {
              return {
                status: 409 as const,
                error: 'Free claim identifier conflict.',
              };
            }
            firestoreClaimPersisted = true;
          }
        }

        claimsMap[freeClaimId] = claimRecord;
        await writeLocalClaimsMap(claimsMap);

        return {
          status: 200 as const,
          alreadyClaimedByUser: Boolean(remoteClaimDoc.exists || existingLocal),
          claim: claimRecord,
          firestoreClaimPersisted,
        };
      });

      if (outcome.status !== 200) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }

      res.json({
        verified: true,
        alreadyClaimedByUser: outcome.alreadyClaimedByUser,
        claim: outcome.claim,
        firestoreClaimPersisted: outcome.firestoreClaimPersisted,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Free package activation failed.';
      res.status(502).json({ error: message });
    }
  });

  // Admin-only endpoint to test scanning memorizer backup Drive folder
  app.post('/api/payments/test-backup-scan', async (req, res) => {
    const authHeader = String(req.headers.authorization || '');
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!idToken) {
      res.status(401).json({ error: 'Administrator sign-in required.' });
      return;
    }

    let verifiedUser: VerifiedFirebaseUser;
    try {
      verifiedUser = await verifyFirebaseIdToken(idToken);
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Invalid authentication token.',
      });
      return;
    }

    if (!ADMIN_EMAILS.has(verifiedUser.email.toLowerCase())) {
      res.status(403).json({ error: 'Administrator permission required.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const backupFolderUrl =
      typeof body.backupFolderUrl === 'string' ? body.backupFolderUrl.trim() : '';
    const driveAccessToken =
      typeof body.driveAccessToken === 'string' ? body.driveAccessToken.trim() : undefined;

    if (!backupFolderUrl) {
      res.status(400).json({ error: 'Enter the memorizer backup folder URL first.' });
      return;
    }

    try {
      const result = await scanMemorizerBackupTransactions(backupFolderUrl, driveAccessToken);
      res.json({
        filesCount: result.fileSummaries.length,
        totalRecords: result.records.length,
        files: result.fileSummaries,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to scan backup folder.',
      });
    }
  });

  // Admin-only endpoint to release a server-side claim lock when revoking an enrollment
  app.delete('/api/payments/claims/:trxId', async (req, res) => {
    const authHeader = String(req.headers.authorization || '');
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!idToken) {
      res.status(401).json({ error: 'Administrator sign-in required.' });
      return;
    }

    let verifiedUser: VerifiedFirebaseUser;
    try {
      verifiedUser = await verifyFirebaseIdToken(idToken);
    } catch {
      res.status(401).json({ error: 'Invalid authentication token.' });
      return;
    }

    if (!ADMIN_EMAILS.has(verifiedUser.email.toLowerCase())) {
      res.status(403).json({ error: 'Administrator permission required.' });
      return;
    }

    const norm = normalizeTrxId(String(req.params.trxId || ''));
    if (!norm) {
      res.status(400).json({ error: 'Invalid transaction ID.' });
      return;
    }

    await withClaimsLock(async () => {
      const map = await readLocalClaimsMap();
      delete map[norm];
      await writeLocalClaimsMap(map);
    });

    res.json({ released: true, normalizedTransactionId: norm });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vitePromise = (async () => {
      const { createServer: createViteServer } = await import('vite');
      return createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
    })();
    vitePromise.catch((err) => {
      console.error('Failed to initialize Vite middleware:', err);
    });
    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Memorizer Admin server running on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
