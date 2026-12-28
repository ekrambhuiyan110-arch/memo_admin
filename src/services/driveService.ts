import * as XLSX from 'xlsx';
import type {
  DriveFileItem,
  ExamControlItem,
  ExamCourseCatalogItem,
  ExamStatus,
  ExamWorkbookValidationWarning,
  ParsedExamQuestion,
} from '../types/memorizer';
import {
  detectInvertedMonthlyDates,
  normalizeIsoDate,
  resolveExamStatusByDate,
} from '../utils/examDate';
import { sanitizeDocId } from '../utils/firestore';

export class DriveAuthError extends Error {
  readonly tokenExpired: boolean;
  constructor(message: string, tokenExpired = false) {
    super(message);
    this.name = 'DriveAuthError';
    this.tokenExpired = tokenExpired;
  }
}

export function isDriveFolderMime(mimeType?: string): boolean {
  return mimeType === 'application/vnd.google-apps.folder';
}

export function extractDriveFolderId(urlOrId: string): string | null {
  const trimmed = urlOrId.trim();
  if (!trimmed) return null;
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch?.[1]) return folderMatch[1];
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch?.[1] && trimmed.toLowerCase().includes('folder')) return idParamMatch[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return trimmed;
  return null;
}

export function extractDriveFileId(urlOrId: string): string | null {
  const trimmed = urlOrId.trim();
  if (!trimmed) return null;
  const fileMatch = trimmed.match(/\/(?:file|spreadsheets|document|presentation)\/d\/([a-zA-Z0-9_-]+)/);
  if (fileMatch?.[1]) return fileMatch[1];
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch?.[1] && !trimmed.toLowerCase().includes('folder')) return idParamMatch[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return trimmed;
  return null;
}

async function fetchPublicDriveFolderViaProxy(
  folderId: string,
  tokenExpired = false
): Promise<DriveFileItem[]> {
  const res = await fetch(
    `/api/drive/public-folder?folderId=${encodeURIComponent(folderId)}&_ts=${Date.now()}`,
    {
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    }
  );
  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    const msg = payload.error || `Drive folder scan failed (${res.status}).`;
    if (res.status === 401 || res.status === 403) {
      throw new DriveAuthError(msg, tokenExpired);
    }
    throw new Error(msg);
  }
  const payload = (await res.json()) as { files?: DriveFileItem[] };
  return Array.isArray(payload.files) ? payload.files : [];
}

async function tryDirectPublicDriveDownload(
  fileId: string,
  mimeType?: string
): Promise<ArrayBuffer | null> {
  const isGoogleSheet = mimeType === 'application/vnd.google-apps.spreadsheet';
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
      const res = await fetch(url, { mode: 'cors', redirect: 'follow' });
      if (!res.ok) continue;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const buf = await res.arrayBuffer();
      if (buf.byteLength === 0) continue;
      if (contentType.includes('text/html')) {
        const preview = new TextDecoder().decode(buf.slice(0, 512)).toLowerCase();
        if (preview.includes('<html') || preview.includes('<!doctype')) continue;
      }
      return buf;
    } catch {
      // Likely CORS-blocked in browser; try next candidate
    }
  }
  return null;
}

async function fetchPublicDriveFileViaProxy(
  fileId: string,
  mimeType?: string,
  tokenExpired = false
): Promise<ArrayBuffer> {
  const params = new URLSearchParams({ fileId, _ts: String(Date.now()) });
  if (mimeType) params.set('mimeType', mimeType);
  let proxyStatus: number | null = null;
  let proxyMessage: string | null = null;

  try {
    const res = await fetch(`/api/drive/public-file?${params.toString()}`, {
      cache: 'no-store',
    });
    if (res.ok) {
      return await res.arrayBuffer();
    }
    proxyStatus = res.status;
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    proxyMessage = payload.error || null;
  } catch {
    proxyStatus = null;
  }

  // Fallback for static/shared preview deployments where /api/drive/public-file is unavailable (e.g. 404)
  const directBuf = await tryDirectPublicDriveDownload(fileId, mimeType);
  if (directBuf) {
    return directBuf;
  }

  const msg =
    proxyMessage ||
    (proxyStatus === 404
      ? 'ওয়েব এক্সাম প্রশ্ন এখনো Firestore-এ সংরক্ষিত হয়নি এবং এই হোস্টে Drive proxy পাওয়া যায়নি (404)।'
      : `Failed to download Drive file (${proxyStatus ?? 'network error'}).`);
  if (proxyStatus === 401 || proxyStatus === 403) {
    throw new DriveAuthError(msg, tokenExpired);
  }
  throw new Error(msg);
}

async function listSingleDriveFolderFiles(
  folderId: string,
  accessToken?: string | null
): Promise<DriveFileItem[]> {
  // If no OAuth token is active, automatically scan shared ("Anyone with the link") folder via backend proxy
  if (!accessToken) {
    return await fetchPublicDriveFolderViaProxy(folderId);
  }

  const allFiles: DriveFileItem[] = [];
  let pageToken: string | undefined = undefined;

  do {
    const query = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
    const fields = encodeURIComponent(
      'nextPageToken,files(id,name,mimeType,modifiedTime,webViewLink,size)'
    );
    const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const url = `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&pageSize=200${pageParam}`;

    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });

    if (response.status === 401 || response.status === 403) {
      // Only mark tokenExpired when Google actually returns 401 (expired/revoked token).
      // A 403 on one folder must not destroy a valid OAuth token used by other folders.
      return await fetchPublicDriveFolderViaProxy(folderId, response.status === 401);
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => response.statusText);
      throw new Error(`Google Drive API error (${response.status}): ${errorText}`);
    }

    const payload = (await response.json()) as {
      files?: DriveFileItem[];
      nextPageToken?: string;
    };
    if (Array.isArray(payload.files)) {
      allFiles.push(...payload.files);
    }
    pageToken = payload.nextPageToken;
  } while (pageToken);

  return allFiles.sort((a, b) => a.name.localeCompare(b.name));
}

export async function listDriveFolderFiles(
  folderUrlOrId: string,
  accessToken?: string | null,
  options?: { includeSubfolders?: boolean }
): Promise<DriveFileItem[]> {
  const folderId = extractDriveFolderId(folderUrlOrId);
  if (!folderId) {
    throw new Error('Could not extract a valid Google Drive folder ID or URL.');
  }

  const rootEntries = await listSingleDriveFolderFiles(folderId, accessToken);
  if (!options?.includeSubfolders) {
    return rootEntries;
  }

  const filesById = new Map<string, DriveFileItem>();
  const subfolderIds: string[] = [];

  rootEntries.forEach((entry) => {
    if (isDriveFolderMime(entry.mimeType)) {
      subfolderIds.push(entry.id);
    } else if (!filesById.has(entry.id)) {
      filesById.set(entry.id, entry);
    }
  });

  // Scan up to 15 immediate subfolders so books organized inside subject folders are discovered too
  for (const subId of subfolderIds.slice(0, 15)) {
    try {
      const childEntries = await listSingleDriveFolderFiles(subId, accessToken);
      childEntries.forEach((child) => {
        if (!isDriveFolderMime(child.mimeType) && !filesById.has(child.id)) {
          filesById.set(child.id, child);
        }
      });
    } catch {
      // Skip inaccessible individual subfolder without failing the parent scan
    }
  }

  return Array.from(filesById.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export async function downloadDriveWorkbookBuffer(
  fileIdOrUrl: string,
  mimeType: string | undefined,
  accessToken?: string | null
): Promise<ArrayBuffer> {
  const fileId = extractDriveFileId(fileIdOrUrl);
  if (!fileId) {
    throw new Error('Could not extract a valid Google Drive or Google Sheet file ID.');
  }

  const isGoogleSheet =
    mimeType === 'application/vnd.google-apps.spreadsheet' ||
    fileIdOrUrl.includes('docs.google.com/spreadsheets');

  if (!accessToken) {
    return await fetchPublicDriveFileViaProxy(
      fileId,
      isGoogleSheet ? 'application/vnd.google-apps.spreadsheet' : mimeType
    );
  }

  const url = isGoogleSheet
    ? `https://www.googleapis.com/drive/v3/files/${fileId}/export?mimeType=${encodeURIComponent(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      )}`
    : `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (response.status === 401 || response.status === 403) {
    return await fetchPublicDriveFileViaProxy(
      fileId,
      isGoogleSheet ? 'application/vnd.google-apps.spreadsheet' : mimeType,
      response.status === 401
    );
  }
  if (!response.ok) {
    const errText = await response.text().catch(() => response.statusText);
    throw new Error(`Failed to download workbook (${response.status}): ${errText}`);
  }

  return await response.arrayBuffer();
}

export function isCourseOrQbSpreadsheet(file: DriveFileItem): boolean {
  const lower = file.name.toLowerCase();
  if (isDriveFolderMime(file.mimeType)) return false;
  if (
    file.mimeType === 'application/vnd.google-apps.spreadsheet' ||
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.csv') ||
    lower.endsWith('.tsv')
  ) {
    return true;
  }
  // Google Sheets in embeddedfolderview sometimes appear without an extension and generic mimeType
  const isOtherDoc =
    lower.endsWith('.pdf') ||
    lower.endsWith('.docx') ||
    lower.endsWith('.doc') ||
    lower.endsWith('.rtf') ||
    lower.endsWith('.apk') ||
    lower.endsWith('.zip') ||
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg');
  return !isOtherDoc && !lower.includes('.');
}

export function isBookDocument(file: DriveFileItem): boolean {
  if (isDriveFolderMime(file.mimeType)) return false;
  const lower = file.name.toLowerCase();
  const mime = (file.mimeType || '').toLowerCase();
  if (
    mime === 'application/vnd.google-apps.document' ||
    mime === 'application/pdf' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mime === 'application/msword' ||
    mime === 'application/rtf' ||
    mime === 'text/rtf' ||
    mime === 'text/plain' ||
    mime === 'text/html' ||
    mime === 'text/markdown' ||
    mime === 'application/epub+zip' ||
    mime === 'application/x-mobipocket-ebook' ||
    mime === 'application/vnd.oasis.opendocument.text' ||
    lower.endsWith('.pdf') ||
    lower.endsWith('.docx') ||
    lower.endsWith('.doc') ||
    lower.endsWith('.rtf') ||
    lower.endsWith('.txt') ||
    lower.endsWith('.html') ||
    lower.endsWith('.htm') ||
    lower.endsWith('.md') ||
    lower.endsWith('.markdown') ||
    lower.endsWith('.epub') ||
    lower.endsWith('.mobi') ||
    lower.endsWith('.odt')
  ) {
    return true;
  }

  // Google Docs in embeddedfolderview can appear without a file extension and with generic mimeType
  const isNonBookAsset =
    mime === 'application/vnd.google-apps.spreadsheet' ||
    mime.startsWith('image/') ||
    mime.startsWith('video/') ||
    mime.startsWith('audio/') ||
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.csv') ||
    lower.endsWith('.tsv') ||
    lower.endsWith('.apk') ||
    lower.endsWith('.zip') ||
    lower.endsWith('.rar') ||
    lower.endsWith('.7z') ||
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.gif') ||
    lower.endsWith('.webp') ||
    lower.endsWith('.mp3') ||
    lower.endsWith('.mp4');

  return !isNonBookAsset && !lower.includes('.');
}

export function inferCategoryFromFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.includes('bcs') && lower.includes('gre')) return 'BCS · Bank · GRE';
  if (lower.includes('bcs')) return 'BCS';
  if (lower.includes('gre')) return 'GRE';
  if (lower.includes('ielts')) return 'IELTS';
  if (lower.includes('toefl')) return 'TOEFL';
  if (lower.includes('iba')) return 'IBA';
  if (lower.includes('ssc')) return 'SSC';
  if (lower.includes('barron') || lower.includes('word smart')) return 'Vocabulary';
  if (/[অ-হ]/.test(filename)) return 'Bangla';
  return 'General';
}

export function stripFileExtension(filename: string): string {
  return filename
    .replace(/\.(xlsx|xls|csv|tsv|pdf|docx|doc|rtf|txt|html|htm|md|markdown|epub|mobi|odt)$/i, '')
    .trim();
}

export function normalizeCourseKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\.(xlsx|xls|csv|tsv|pdf|docx|doc|rtf|txt|html|htm|md|markdown|epub|mobi|odt)$/i, '')
    .replace(/[\s/\\_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export async function getDriveWorkbookSheetNames(
  fileIdOrUrl: string,
  mimeType: string | undefined,
  accessToken?: string | null
): Promise<string[]> {
  const buffer = await downloadDriveWorkbookBuffer(fileIdOrUrl, mimeType, accessToken);
  const workbook = XLSX.read(buffer, { type: 'array', bookSheets: true });
  return Array.isArray(workbook.SheetNames) ? workbook.SheetNames : [];
}

export function computeWorkbookHash(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (b + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}_${bytes.length}`;
}

export interface ParsedExamWorkbookResult {
  courses: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'>[];
  exams: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'>[];
  questionCountsByExamId: Record<string, number>;
  questionsByExamId: Record<string, ParsedExamQuestion[]>;
  sheetNames: string[];
  warnings: ExamWorkbookValidationWarning[];
}

function androidSlugId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0980-\u09FF]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned ? cleaned.slice(0, 64) : sanitizeDocId(raw) || 'item';
}

function toAndroidExamCourseId(rawIdOrTitle: string): string {
  const clean = rawIdOrTitle.trim();
  if (!clean) return 'exam_course_general_exams';
  if (clean.startsWith('exam_course_')) return sanitizeDocId(clean);
  return sanitizeDocId(`exam_course_${androidSlugId(clean)}`);
}

function toAndroidExamId(rawIdOrTitle: string): string {
  const clean = rawIdOrTitle.trim();
  if (!clean) return 'exam_untitled';
  const stripped = clean.replace(/^(?:exam_)+/i, '').trim();
  return sanitizeDocId(`exam_${androidSlugId(stripped || clean)}`);
}

function normalizeRowKeys(row: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  Object.entries(row).forEach(([k, v]) => {
    const cleanKey = k
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, '');
    normalized[cleanKey] = v;
  });
  return normalized;
}

function pickStr(norm: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = norm[key];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
}

function pickBool(norm: Record<string, unknown>, defaultVal: boolean, ...keys: string[]): boolean {
  for (const key of keys) {
    const val = norm[key];
    if (val === undefined || val === null || val === '') continue;
    if (typeof val === 'boolean') return val;
    const str = String(val).trim().toLowerCase();
    if (['true', '1', 'yes', 'active', 'published'].includes(str)) return true;
    if (['false', '0', 'no', 'inactive', 'hidden', 'draft'].includes(str)) return false;
  }
  return defaultVal;
}

function pickNum(norm: Record<string, unknown>, defaultVal: number, ...keys: string[]): number {
  for (const key of keys) {
    const val = norm[key];
    if (val !== undefined && val !== null && val !== '') {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return defaultVal;
}

function pickRaw(norm: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    const val = norm[key];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return val;
    }
  }
  return '';
}

function normalizeExamStatus(raw: string): ExamStatus | undefined {
  const lower = raw.trim().toLowerCase();
  if (!lower) return undefined;
  if (lower === 'running' || lower === 'live' || lower === 'active') return 'Running';
  if (lower === 'archive' || lower === 'archived' || lower === 'past' || lower === 'completed')
    return 'Archive';
  if (lower === 'upcoming' || lower === 'scheduled' || lower === 'routine') return 'Upcoming';
  return undefined;
}

const KNOWN_EXAM_HEADER_KEYS = new Set([
  'courseid',
  'cid',
  'coursecode',
  'course',
  'coursetitle',
  'coursename',
  'coursetittle',
  'serial',
  'serialnumber',
  'examid',
  'eid',
  'examtitle',
  'examname',
  'examtittle',
  'testtitle',
  'testname',
  'sheetname',
  'runningdate',
  'examdate',
  'question',
  'questiontext',
  'ques',
  'opt1',
  'option1',
  'opt2',
  'opt3',
  'opt4',
  'answer',
  'ans',
  'explanation',
  'stem',
  'marks',
  'marksperquestion',
  'negmarks',
  'negmark',
  'negativemark',
  'negativemarks',
  'subject',
  'questionsubject',
  'qsubject',
  'section',
  'topic',
  'part',
  'syllabus',
  'instruction',
  'instructions',
  'inst',
  'duration',
  'durationminutes',
  'title',
  'name',
  'exam',
  'id',
]);

function readWorksheetSmart(ws: XLSX.WorkSheet | undefined): {
  rows: Record<string, unknown>[];
  headers: string[];
} {
  if (!ws) return { rows: [], headers: [] };

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  let headerRowIndex = 0;
  let firstNonEmptyRowIndex = -1;

  for (let i = 0; i < Math.min(matrix.length, 6); i += 1) {
    const row = Array.isArray(matrix[i]) ? matrix[i] : [];
    const normalizedCells = row
      .map((cell) =>
        String(cell ?? '')
          .trim()
          .toLowerCase()
          .replace(/[\s_-]+/g, '')
      )
      .filter(Boolean);

    if (normalizedCells.length === 0) continue;
    if (firstNonEmptyRowIndex === -1) firstNonEmptyRowIndex = i;

    const matchCount = normalizedCells.filter((c) => KNOWN_EXAM_HEADER_KEYS.has(c)).length;
    if (matchCount >= 2 || (matchCount >= 1 && normalizedCells.length >= 2)) {
      headerRowIndex = i;
      break;
    }
  }

  if (headerRowIndex === 0 && firstNonEmptyRowIndex > 0) {
    headerRowIndex = firstNonEmptyRowIndex;
  }

  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, {
    defval: '',
    range: headerRowIndex,
  });
  const headers = rows.length > 0 ? Object.keys(normalizeRowKeys(rows[0])) : [];
  return { rows, headers };
}

export function resolveCourseIdMatch(
  rawCourseRef: string,
  courses: Array<{ courseId: string; title: string; excelCourseId?: string }>
): string | undefined {
  const trimmed = rawCourseRef.trim();
  if (!trimmed || courses.length === 0) return undefined;

  const exactExcel = courses.find(
    (c) => c.excelCourseId && c.excelCourseId.trim().toLowerCase() === trimmed.toLowerCase()
  );
  if (exactExcel) return exactExcel.courseId;

  const exact = courses.find((c) => c.courseId === trimmed);
  if (exact) return exact.courseId;

  const lookup = new Map<string, string>();
  const addTokens = (val: string, targetCourseId: string) => {
    const t = val.trim();
    if (!t) return;
    const lower = t.toLowerCase();
    const unprefixed = lower.replace(/^exam_course_/, '');
    const norm = normalizeCourseKey(t);
    const normUnprefixed = normalizeCourseKey(unprefixed);
    const compact = lower.replace(/[^a-z0-9\u0980-\u09FF]+/g, '');
    const compactUnprefixed = unprefixed.replace(/[^a-z0-9\u0980-\u09FF]+/g, '');
    const androidId = toAndroidExamCourseId(t).toLowerCase();
    [lower, unprefixed, norm, normUnprefixed, compact, compactUnprefixed, androidId].forEach(
      (key) => {
        if (key && !lookup.has(key)) {
          lookup.set(key, targetCourseId);
        }
      }
    );
  };

  courses.forEach((c) => {
    if (c.excelCourseId) addTokens(c.excelCourseId, c.courseId);
  });
  courses.forEach((c) => addTokens(c.courseId, c.courseId));
  courses.forEach((c) => addTokens(c.title, c.courseId));

  const qLower = trimmed.toLowerCase();
  const qUnprefixed = qLower.replace(/^exam_course_/, '');
  const queryCandidates = [
    qLower,
    qUnprefixed,
    normalizeCourseKey(trimmed),
    normalizeCourseKey(qUnprefixed),
    qLower.replace(/[^a-z0-9\u0980-\u09FF]+/g, ''),
    qUnprefixed.replace(/[^a-z0-9\u0980-\u09FF]+/g, ''),
    toAndroidExamCourseId(trimmed).toLowerCase(),
  ];

  for (const key of queryCandidates) {
    const match = key ? lookup.get(key) : undefined;
    if (match) return match;
  }
  return undefined;
}

export interface ExamQuestionsValidationResult {
  questions: ParsedExamQuestion[];
  duplicateIds: string[];
  invalidAnswerIds: string[];
  missingExplanationIds: string[];
}

function isValidExamAnswer(ansRaw: string, options: string[]): boolean {
  const trimmed = ansRaw.trim();
  if (!trimmed) return false;

  const letterMatch = trimmed.match(/^[a-e]$/i);
  if (letterMatch) {
    const idx = trimmed.toUpperCase().charCodeAt(0) - 65;
    return idx >= 0 && idx < options.length && options[idx].trim() !== '';
  }

  const numMatch = trimmed.match(/^[1-5]$/);
  if (numMatch) {
    const idx = Number(trimmed) - 1;
    return idx >= 0 && idx < options.length && options[idx].trim() !== '';
  }

  const optLabelMatch = trimmed.match(/^opt(?:ion)?\s*([1-5])$/i);
  if (optLabelMatch) {
    const idx = Number(optLabelMatch[1]) - 1;
    return idx >= 0 && idx < options.length && options[idx].trim() !== '';
  }

  const lower = trimmed.toLowerCase();
  return options.some((opt) => opt.trim() !== '' && opt.trim().toLowerCase() === lower);
}

export function parseAndValidateExamQuestionsFromRows(
  rawRows: Record<string, unknown>[]
): ExamQuestionsValidationResult {
  const stemDefinitions = new Map<string, string>();
  const seenIds = new Set<string>();
  const parsed: ParsedExamQuestion[] = [];
  const duplicateIds: string[] = [];
  const invalidAnswerIds: string[] = [];
  const missingExplanationIds: string[] = [];

  // Pass 1: collect named Stem definitions (e.g. "Passage1: full text...")
  rawRows.forEach((raw) => {
    const n = normalizeRowKeys(raw);
    const stemRaw = pickStr(n, 'stem', 'passage', 'context');
    if (!stemRaw) return;
    const colonIdx = stemRaw.indexOf(':');
    if (colonIdx > 0) {
      const key = stemRaw.slice(0, colonIdx).trim();
      const body = stemRaw.slice(colonIdx + 1).trim();
      if (key && body) {
        stemDefinitions.set(key.toLowerCase(), body);
      }
    }
  });

  // Pass 2: parse rows (auto-number when Id column is absent in Single-Sheet format) and resolve Opt5 conditionally (4 vs 5 options)
  rawRows.forEach((raw) => {
    const n = normalizeRowKeys(raw);
    const explicitId = pickStr(n, 'id', 'qid', 'questionid', 'sl', 'no');
    const question = pickStr(n, 'question', 'ques', 'prompt', 'questiontext');
    if (!question) return;
    if (explicitId) {
      if (seenIds.has(explicitId)) {
        duplicateIds.push(explicitId);
        return;
      }
      seenIds.add(explicitId);
    }
    const id = explicitId || String(parsed.length + 1);

    const opt1 = pickStr(n, 'opt1', 'option1', 'a');
    const opt2 = pickStr(n, 'opt2', 'option2', 'b');
    const opt3 = pickStr(n, 'opt3', 'option3', 'c');
    const opt4 = pickStr(n, 'opt4', 'option4', 'd');
    const opt5 = pickStr(n, 'opt5', 'option5', 'e');

    const options = [opt1, opt2, opt3, opt4];
    if (opt5 !== '') {
      options.push(opt5);
    }

    const ans = pickStr(n, 'ans', 'answer', 'correct', 'correctans');
    const explanation = pickStr(n, 'explanation', 'explain', 'solution', 'note');

    if (!isValidExamAnswer(ans, options)) {
      invalidAnswerIds.push(id);
    }
    if (!explanation.trim()) {
      missingExplanationIds.push(id);
    }

    const stemRaw = pickStr(n, 'stem', 'passage', 'context');
    let resolvedStem = stemRaw;
    if (stemRaw) {
      const colonIdx = stemRaw.indexOf(':');
      if (colonIdx > 0) {
        resolvedStem = stemRaw.slice(colonIdx + 1).trim() || stemRaw;
      } else {
        const mapped = stemDefinitions.get(stemRaw.trim().toLowerCase());
        if (mapped) resolvedStem = mapped;
      }
    }

    const qSubject = pickStr(
      n,
      'questionsubject',
      'qsubject',
      'subject',
      'section',
      'topic',
      'part'
    );

    parsed.push({
      id,
      question,
      options,
      ans,
      explanation,
      stem: resolvedStem,
      ...(qSubject ? { subject: qSubject } : {}),
    });
  });

  return {
    questions: parsed,
    duplicateIds,
    invalidAnswerIds,
    missingExplanationIds,
  };
}

export function parseExamQuestionsFromRows(
  rawRows: Record<string, unknown>[]
): ParsedExamQuestion[] {
  return parseAndValidateExamQuestionsFromRows(rawRows).questions;
}

export function parseExamWorkbookBuffer(
  buffer: ArrayBuffer,
  fallbackSourceUrl = '',
  driveFileId = '',
  fileName = ''
): ParsedExamWorkbookResult {
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheetNames = workbook.SheetNames;

  const resolvedDriveId =
    driveFileId || (fallbackSourceUrl ? extractDriveFileId(fallbackSourceUrl) || '' : '');

  const courses: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'>[] = [];
  const exams: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'>[] = [];
  const questionCountsByExamId: Record<string, number> = {};
  const questionsByExamId: Record<string, ParsedExamQuestion[]> = {};
  const warningsByKey = new Map<string, ExamWorkbookValidationWarning>();

  const recordValidationWarnings = (
    examId: string,
    examTitle: string,
    sheetName: string | undefined,
    validation: ExamQuestionsValidationResult
  ) => {
    const addWarning = (
      kind: ExamWorkbookValidationWarning['kind'],
      ids: string[],
      label: string
    ) => {
      if (ids.length === 0) return;
      const key = `${examId}::${kind}`;
      const sample = ids.slice(0, 6);
      warningsByKey.set(key, {
        kind,
        examId,
        examTitle: examTitle || examId,
        ...(sheetName ? { sheetName } : {}),
        ...(fileName ? { fileName } : {}),
        count: ids.length,
        sampleQuestionIds: sample,
        message: `${examTitle || examId}: ${ids.length} ${label} (ID: ${sample.join(', ')}${
          ids.length > sample.length ? ` +${ids.length - sample.length}` : ''
        })`,
      });
    };

    addWarning('duplicate_id', validation.duplicateIds, 'duplicate question ID(s)');
    addWarning('invalid_answer', validation.invalidAnswerIds, 'invalid/empty answer(s)');
    addWarning('missing_explanation', validation.missingExplanationIds, 'missing explanation(s)');
  };

  const parsedSheets = new Map<
    string,
    { rows: Record<string, unknown>[]; headers: string[] }
  >();
  sheetNames.forEach((name) => {
    parsedSheets.set(name, readWorksheetSmart(workbook.Sheets[name]));
  });

  const hasAnyHeader = (sheetName: string | undefined, candidates: string[]) => {
    if (!sheetName) return false;
    const headers = parsedSheets.get(sheetName)?.headers ?? [];
    return candidates.some((c) => headers.includes(c));
  };

  const isQuestionSheet = (sheetName: string) =>
    hasAnyHeader(sheetName, ['question', 'questiontext', 'ques', 'opt1', 'option1']) &&
    !hasAnyHeader(sheetName, ['examtitle', 'examname', 'examtittle', 'coursetitle', 'coursename']);

  const isSingleSheetExamQuestions = (sheetName: string | undefined) =>
    Boolean(sheetName) &&
    hasAnyHeader(sheetName, ['question', 'questiontext', 'ques', 'opt1', 'option1']) &&
    hasAnyHeader(sheetName, [
      'courseid',
      'cid',
      'course',
      'serial',
      'serialnumber',
      'examtitle',
      'examname',
      'examtittle',
      'runningdate',
      'examdate',
    ]);

  const findSheet = (candidates: string[], exclude?: Set<string>) =>
    sheetNames.find((name) => {
      if (exclude?.has(name)) return false;
      const lower = name.trim().toLowerCase();
      return candidates.some((c) => lower.includes(c));
    });

  // Sheet 1 detection: explicit course sheet OR Sheet 1 with course headers (legacy 2-metadata format)
  // Note: Single-Sheet exam+question files and single-file-per-exam-course files must NOT be misdetected as Courses sheet.
  let coursesSheetName = sheetNames.find((name) => {
    if (isSingleSheetExamQuestions(name)) return false;
    const lower = name.trim().toLowerCase();
    if (!lower.includes('course')) return false;
    if (
      (lower.includes('exam') ||
        lower.includes('routine') ||
        lower.includes('schedule') ||
        hasAnyHeader(name, ['examtitle', 'examname', 'examtittle'])) &&
      !hasAnyHeader(name, ['coursetitle', 'coursename', 'coursetittle'])
    ) {
      return false;
    }
    return true;
  });

  if (!coursesSheetName) {
    coursesSheetName = sheetNames.find(
      (name) =>
        !isSingleSheetExamQuestions(name) &&
        hasAnyHeader(name, ['coursetitle', 'coursename', 'coursetittle'])
    );
  }

  if (!coursesSheetName && sheetNames.length >= 2) {
    const first = sheetNames[0];
    const firstRows = parsedSheets.get(first)?.rows ?? [];
    const firstIsPureQuestions = isQuestionSheet(first);
    const firstIsSingleSheet = isSingleSheetExamQuestions(first);
    const firstIsExamOnly =
      hasAnyHeader(first, ['examtitle', 'examname', 'examtittle', 'examid', 'runningdate', 'sheetname']) &&
      !hasAnyHeader(first, ['coursetitle', 'coursename', 'coursetittle']);

    if (
      !firstIsPureQuestions &&
      !firstIsSingleSheet &&
      !firstIsExamOnly &&
      (hasAnyHeader(first, ['courseid', 'cid', 'coursecode', 'title', 'name', 'id']) ||
        firstRows.length > 0)
    ) {
      coursesSheetName = first;
    }
  }

  // Sheet 2 detection (never collide with coursesSheetName): explicit name OR exam headers OR Sheet 2 positional fallback
  const excludeCourseSheet = new Set<string>(coursesSheetName ? [coursesSheetName] : []);

  let examsSheetName = sheetNames.find((name) => {
    if (excludeCourseSheet.has(name)) return false;
    const lower = name.trim().toLowerCase();
    const matchesKeyword = ['exam', 'routine', 'schedule', 'test'].some((k) => lower.includes(k));
    if (!matchesKeyword) return false;
    if (lower.includes('question') && !hasAnyHeader(name, ['examtitle', 'examname', 'runningdate'])) {
      return false;
    }
    return true;
  });

  if (!examsSheetName) {
    examsSheetName = sheetNames.find((name) => {
      if (excludeCourseSheet.has(name) || isQuestionSheet(name)) return false;
      return hasAnyHeader(name, [
        'examtitle',
        'examname',
        'examtittle',
        'testtitle',
        'testname',
        'examid',
        'sheetname',
        'runningdate',
        'examdate',
        'exam',
        'title',
        'name',
      ]);
    });
  }

  if (!examsSheetName && sheetNames.length >= 2) {
    examsSheetName = sheetNames.find((name) => {
      if (excludeCourseSheet.has(name) || isQuestionSheet(name)) return false;
      return (parsedSheets.get(name)?.rows.length ?? 0) > 0;
    });
  }

  const questionsSheetName = findSheet(['question'], excludeCourseSheet);

  // Build normalized lookup map from Sheet 1 (courseID + course title -> canonical courseId)
  const courseLookup = new Map<string, string>();
  const rawCourseEntries: Array<{ courseId: string; rawId: string; title: string }> = [];

  const registerLookupTokens = (token: string, resolvedCourseId: string) => {
    const trimmed = token.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    const unprefixed = lower.replace(/^exam_course_/, '');
    const norm = normalizeCourseKey(trimmed);
    const normUnprefixed = normalizeCourseKey(unprefixed);
    const compact = lower.replace(/[^a-z0-9\u0980-\u09FF]+/g, '');
    const compactUnprefixed = unprefixed.replace(/[^a-z0-9\u0980-\u09FF]+/g, '');
    const androidId = toAndroidExamCourseId(trimmed).toLowerCase();
    [lower, unprefixed, norm, normUnprefixed, compact, compactUnprefixed, androidId].forEach(
      (key) => {
        if (key && !courseLookup.has(key)) {
          courseLookup.set(key, resolvedCourseId);
        }
      }
    );
  };

  if (coursesSheetName) {
    const rawRows = parsedSheets.get(coursesSheetName)?.rows ?? [];
    const seenCourseIds = new Set<string>();

    rawRows.forEach((raw, idx) => {
      const n = normalizeRowKeys(raw);
      const title = pickStr(
        n,
        'coursetitle',
        'coursename',
        'coursetittle',
        'title',
        'name',
        'course'
      );
      const rawId = pickStr(n, 'courseid', 'cid', 'coursecode', 'id', 'code') || title;
      if (!rawId && !title) return;
      const courseId = toAndroidExamCourseId(rawId || `course_${idx + 1}`);

      rawCourseEntries.push({ courseId, rawId, title });
      if (seenCourseIds.has(courseId)) return;
      seenCourseIds.add(courseId);

      courses.push({
        courseId,
        excelCourseId: rawId || undefined,
        title: title || rawId,
        subtitle: pickStr(n, 'subtitle', 'tagline', 'summary'),
        description: pickStr(n, 'description', 'details', 'desc'),
        sourceUrl: pickStr(n, 'sourceurl', 'url', 'sheeturl', 'link') || fallbackSourceUrl,
        driveFileId: resolvedDriveId || undefined,
        fileName: fileName || undefined,
        isPublished: pickBool(n, true, 'ispublished', 'published', 'active', 'isactive'),
        defaultEnrolled: false,
        sortOrder: pickNum(n, idx + 1, 'sortorder', 'order', 'serial', 'sl'),
      });
    });

    // Prioritize matching Sheet 2 courseID against Sheet 1 courseIDs first, then course titles
    rawCourseEntries.forEach((entry) => {
      registerLookupTokens(entry.rawId, entry.courseId);
      registerLookupTokens(entry.courseId, entry.courseId);
    });
    rawCourseEntries.forEach((entry) => {
      if (entry.title) {
        registerLookupTokens(entry.title, entry.courseId);
      }
    });
  }

  const resolveSheet1CourseId = (rawVal: string): string | undefined => {
    const trimmed = rawVal.trim();
    if (!trimmed) return undefined;
    const lower = trimmed.toLowerCase();
    const unprefixed = lower.replace(/^exam_course_/, '');
    const candidates = [
      lower,
      unprefixed,
      normalizeCourseKey(trimmed),
      normalizeCourseKey(unprefixed),
      lower.replace(/[^a-z0-9\u0980-\u09FF]+/g, ''),
      unprefixed.replace(/[^a-z0-9\u0980-\u09FF]+/g, ''),
      toAndroidExamCourseId(trimmed).toLowerCase(),
    ];
    for (const key of candidates) {
      const hit = key ? courseLookup.get(key) : undefined;
      if (hit) return hit;
    }
    return undefined;
  };

  const targetExamSheet =
    examsSheetName ||
    sheetNames.find((name) => !excludeCourseSheet.has(name) && isSingleSheetExamQuestions(name)) ||
    (!coursesSheetName && !questionsSheetName ? sheetNames[0] : undefined);

  const sheetToExamId = new Map<string, string>();
  const courseTitlesById = new Map<string, string>();

  if (targetExamSheet) {
    const rawRows = parsedSheets.get(targetExamSheet)?.rows ?? [];
    const singleSheetMode =
      isSingleSheetExamQuestions(targetExamSheet) ||
      rawRows.some((r) => {
        const nr = normalizeRowKeys(r);
        return pickStr(nr, 'question', 'ques', 'prompt', 'questiontext') !== '';
      });

    if (singleSheetMode) {
      // Single-Sheet CSV / Excel mode:
      // ExamID is MANDATORY on every question row and strictly defines each exam.
      // Serial is used strictly for display order/sorting.
      const hasExamIdCol = hasAnyHeader(targetExamSheet, ['examid', 'eid', 'testid']);
      if (!hasExamIdCol) {
        throw new Error(
          `Single-sheet exam file "${fileName || targetExamSheet}" is missing the required ExamID column. Every question row must include ExamID (Serial is only for display order).`
        );
      }

      interface SingleSheetExamGroup {
        key: string;
        examId: string;
        courseId: string;
        courseIds: string[];
        rows: Record<string, unknown>[];
        normalizedRows: Record<string, unknown>[];
      }

      const groups = new Map<string, SingleSheetExamGroup>();
      const blankExamIdRows: string[] = [];
      let lastCourseRaw = '';
      const distinctSheet1Courses = new Set<string>();
      rawRows.forEach((raw) => {
        const n = normalizeRowKeys(raw);
        const cidRaw =
          pickStr(n, 'courseid', 'cid', 'coursecode', 'examcourseid') ||
          pickStr(n, 'course', 'coursetitle', 'coursename', 'coursetittle', 'group');
        if (!cidRaw) return;
        cidRaw
          .split(',')
          .map((tok) => tok.trim())
          .filter(Boolean)
          .forEach((tok) => {
            const resolved = resolveSheet1CourseId(tok) || toAndroidExamCourseId(tok);
            if (resolved) distinctSheet1Courses.add(resolved);
          });
      });
      const isMultiCourseSheet1 = courses.length > 1 || distinctSheet1Courses.size > 1;
      const blankCourseSheet1Samples: string[] = [];
      let blankCourseSheet1Count = 0;

      rawRows.forEach((raw, idx) => {
        const n = normalizeRowKeys(raw);
        const explicitCourseId = pickStr(n, 'courseid', 'cid', 'coursecode', 'examcourseid');
        const explicitCourseName = pickStr(
          n,
          'course',
          'coursetitle',
          'coursename',
          'coursetittle',
          'group'
        );
        const rawSerial = pickStr(n, 'serial', 'serialnumber', 'sl', 'no', 'order');
        const rowTitle = pickStr(
          n,
          'examtitle',
          'examname',
          'examtittle',
          'testtitle',
          'testname',
          'title',
          'name',
          'exam'
        );
        const explicitExamId = pickStr(n, 'examid', 'eid', 'testid');
        const hasQuestion =
          pickStr(n, 'question', 'ques', 'prompt', 'questiontext') !== '';

        if (
          !explicitCourseId &&
          !explicitCourseName &&
          !rawSerial &&
          !rowTitle &&
          !explicitExamId &&
          !hasQuestion
        ) {
          return;
        }

        if (!explicitExamId) {
          blankExamIdRows.push(
            `Row ${idx + 2}${rowTitle ? ` (${rowTitle})` : ''}`
          );
          return;
        }

        const missingCourseOnRow =
          !explicitCourseId && !explicitCourseName && !lastCourseRaw;
        const effectiveCourseRaw =
          explicitCourseId ||
          explicitCourseName ||
          lastCourseRaw ||
          (fileName ? stripFileExtension(fileName) : '');
        if (explicitCourseId || explicitCourseName) {
          lastCourseRaw = explicitCourseId || explicitCourseName;
        }

        const rawCourseTokens = effectiveCourseRaw
          ? effectiveCourseRaw
              .split(',')
              .map((tok) => tok.trim())
              .filter(Boolean)
          : [];
        const resolvedCourseIdsList = Array.from(
          new Set(
            rawCourseTokens
              .map((tok) => resolveSheet1CourseId(tok) || toAndroidExamCourseId(tok))
              .filter(Boolean)
          )
        );
        const courseId =
          resolvedCourseIdsList[0] ||
          courses[0]?.courseId ||
          'exam_course_general_exams';
        if (missingCourseOnRow && isMultiCourseSheet1 && (rowTitle || explicitExamId)) {
          blankCourseSheet1Count += 1;
          if (blankCourseSheet1Samples.length < 8) {
            blankCourseSheet1Samples.push(`Row ${idx + 2}: ${rowTitle || explicitExamId}`);
          }
        }
        const courseIds =
          resolvedCourseIdsList.length > 0 ? resolvedCourseIdsList : [courseId];

        if (explicitCourseName) {
          courseIds.forEach((cid) => {
            if (!courseTitlesById.has(cid)) {
              courseTitlesById.set(cid, explicitCourseName);
            }
          });
        } else if (explicitCourseId) {
          courseIds.forEach((cid) => {
            if (!courseTitlesById.has(cid)) {
              courseTitlesById.set(cid, explicitCourseId.split(',')[0].trim());
            }
          });
        }

        const normalizedExamId = toAndroidExamId(explicitExamId);
        let group = groups.get(normalizedExamId);
        if (!group) {
          group = {
            key: normalizedExamId,
            examId: normalizedExamId,
            courseId,
            courseIds,
            rows: [],
            normalizedRows: [],
          };
          groups.set(normalizedExamId, group);
        } else {
          courseIds.forEach((cid) => {
            if (!group!.courseIds.includes(cid)) group!.courseIds.push(cid);
          });
        }
        group.rows.push(raw);
        group.normalizedRows.push(n);
      });

      if (blankExamIdRows.length > 0) {
        const sample = blankExamIdRows.slice(0, 8).join(', ');
        const extra =
          blankExamIdRows.length > 8 ? ` (+${blankExamIdRows.length - 8} more)` : '';
        throw new Error(
          `Single-sheet exam file "${fileName || targetExamSheet}" has ${blankExamIdRows.length} row(s) with a blank ExamID: ${sample}${extra}. ExamID is required on every question row (Serial is only for display order).`
        );
      }

      const serialCounterByCourse = new Map<string, number>();

      Array.from(groups.values()).forEach((group, groupIdx) => {
        const pickGroupStr = (...keys: string[]): string => {
          for (const nr of group.normalizedRows) {
            const val = pickStr(nr, ...keys);
            if (val) return val;
          }
          return '';
        };
        const pickGroupNum = (defaultVal: number, ...keys: string[]): number => {
          for (const nr of group.normalizedRows) {
            for (const k of keys) {
              const rawVal = nr[k];
              if (rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== '') {
                const parsedNum = Number(rawVal);
                if (Number.isFinite(parsedNum)) return parsedNum;
              }
            }
          }
          return defaultVal;
        };
        const pickGroupBool = (defaultVal: boolean, ...keys: string[]): boolean => {
          for (const nr of group.normalizedRows) {
            for (const k of keys) {
              const rawVal = nr[k];
              if (rawVal !== undefined && rawVal !== null && rawVal !== '') {
                return pickBool(nr, defaultVal, k);
              }
            }
          }
          return defaultVal;
        };
        const pickGroupRaw = (...keys: string[]): unknown => {
          for (const nr of group.normalizedRows) {
            const val = pickRaw(nr, ...keys);
            if (val !== undefined && val !== null && String(val).trim() !== '') {
              return val;
            }
          }
          return '';
        };

        const parsedSerial = pickGroupNum(0, 'serial', 'serialnumber', 'sl', 'no', 'order');
        const nextCourseSerial = (serialCounterByCourse.get(group.courseId) ?? 0) + 1;
        const serialNumber =
          Number.isFinite(parsedSerial) && parsedSerial > 0 ? parsedSerial : nextCourseSerial;
        serialCounterByCourse.set(
          group.courseId,
          Math.max(nextCourseSerial, serialNumber)
        );

        const examId = group.examId;
        const courseFriendlyTitle = courseTitlesById.get(group.courseId) || '';
        const title =
          pickGroupStr(
            'examtitle',
            'examname',
            'examtittle',
            'testtitle',
            'testname',
            'title',
            'name',
            'exam'
          ) ||
          (courseFriendlyTitle
            ? `${courseFriendlyTitle} · Exam ${serialNumber || groupIdx + 1}`
            : `Exam ${serialNumber || groupIdx + 1}`);

        const sheetTabName = pickGroupStr('sheetname', 'sheet', 'tab', 'questionsheet');
        if (sheetTabName) {
          sheetToExamId.set(sheetTabName.trim().toLowerCase(), examId);
        }

        const subject =
          pickGroupStr('subject', 'subgroup', 'topic', 'section', 'category') || 'General';
        const runningDate = normalizeIsoDate(
          pickGroupRaw('runningdate', 'examdate', 'date')
        );
        const explicitStatus = normalizeExamStatus(pickGroupStr('status', 'state'));
        const durationMinutes = pickGroupNum(30, 'duration', 'durationminutes', 'time', 'minutes');
        const marksPerQuestion = pickGroupNum(1, 'marksperquestion', 'marks', 'mark', 'positive');
        const negativeMark = pickGroupNum(
          0,
          'negmarks',
          'negmark',
          'negativemark',
          'negativemarks',
          'negative',
          'neg',
          'penalty'
        );
        const instruction = pickGroupStr('instruction', 'instructions', 'inst');
        const syllabus = pickGroupStr('syllabus', 'topics', 'description');

        const parsedValidation = parseAndValidateExamQuestionsFromRows(group.rows);
        const parsedQs = parsedValidation.questions;
        const rawStatus = resolveExamStatusByDate(explicitStatus, runningDate);
        const status: ExamStatus =
          rawStatus === 'Running' && parsedQs.length === 0 ? 'Upcoming' : rawStatus;
        questionsByExamId[examId] = parsedQs;
        questionCountsByExamId[examId] = parsedQs.length;
        recordValidationWarnings(examId, title, sheetTabName || targetExamSheet, parsedValidation);

        exams.push({
          examId,
          courseId: group.courseId,
          courseIds: group.courseIds,
          title,
          subject,
          serialNumber,
          status,
          runningDate,
          examDate: runningDate,
          startTime: pickGroupStr('starttime', 'start') || '10:00',
          endTime: pickGroupStr('endtime', 'end') || '11:00',
          durationMinutes,
          marksPerQuestion,
          negativeMark,
          sheetName: sheetTabName || undefined,
          questionCount: parsedQs.length,
          sourceUrl: fallbackSourceUrl || undefined,
          driveFileId: resolvedDriveId || undefined,
          fileName: fileName || undefined,
          syllabus,
          instruction: instruction || undefined,
          isPublished: pickGroupBool(true, 'ispublished', 'published', 'active', 'isactive'),
        });
      });

      if (blankCourseSheet1Count > 0) {
        const fallbackLabel =
          courses[0]?.title || courses[0]?.courseId || stripFileExtension(fileName || '') || 'first course';
        warningsByKey.set(`missing_course_id::${fileName || resolvedDriveId || targetExamSheet}`, {
          kind: 'missing_course_id',
          examId: 'missing_course_id',
          examTitle: targetExamSheet || 'Exams Sheet',
          sheetName: targetExamSheet,
          ...(fileName ? { fileName } : {}),
          count: blankCourseSheet1Count,
          sampleQuestionIds: blankCourseSheet1Samples,
          message: `${fileName || 'Workbook'} (${targetExamSheet}): ${blankCourseSheet1Count} exam row(s) had a blank CourseID in a multi-course workbook and fell back to "${fallbackLabel}" (${blankCourseSheet1Samples.join(', ')}). Fill CourseID on each row to avoid importing into the wrong course.`,
        });
      }
    } else {
      const seenExamIds = new Set<string>();
      const singleSheetQuestionsByExam = new Map<string, Record<string, unknown>[]>();
      const distinctExamsSheetCourses = new Set<string>();
      rawRows.forEach((raw) => {
        const n = normalizeRowKeys(raw);
        const cidRaw = pickStr(
          n,
          'courseid',
          'cid',
          'coursecode',
          'examcourseid',
          'course',
          'group',
          'coursetitle',
          'coursename'
        );
        if (!cidRaw) return;
        cidRaw
          .split(',')
          .map((tok) => tok.trim())
          .filter(Boolean)
          .forEach((tok) => {
            const resolved = resolveSheet1CourseId(tok) || toAndroidExamCourseId(tok);
            if (resolved) distinctExamsSheetCourses.add(resolved);
          });
      });
      const isMultiCourseExamsSheet = courses.length > 1 || distinctExamsSheetCourses.size > 1;
      const blankCourseExamSamples: string[] = [];
      let blankCourseExamCount = 0;

      rawRows.forEach((raw, idx) => {
        const n = normalizeRowKeys(raw);
        const sheetTabName = pickStr(n, 'sheetname', 'sheet', 'tab', 'questionsheet');
        const title = pickStr(
          n,
          'examtitle',
          'examname',
          'examtittle',
          'testtitle',
          'testname',
          'title',
          'name',
          'exam'
        );
        const explicitExamId = pickStr(n, 'examid', 'eid', 'code', 'testid');
        const hasQuestionCol = pickStr(n, 'question', 'ques', 'prompt', 'questiontext') !== '';
        const explicitCourseName = pickStr(
          n,
          'course',
          'coursetitle',
          'coursename',
          'coursetittle',
          'group'
        );
        const rawCourseId = pickStr(
          n,
          'courseid',
          'cid',
          'coursecode',
          'examcourseid',
          'course',
          'group',
          'coursetitle',
          'coursename'
        );

        const rawCourseTokens = rawCourseId
          ? rawCourseId
              .split(',')
              .map((tok) => tok.trim())
              .filter(Boolean)
          : [];
        const resolvedCourseIdsList = Array.from(
          new Set(
            rawCourseTokens
              .map((tok) => resolveSheet1CourseId(tok) || toAndroidExamCourseId(tok))
              .filter(Boolean)
          )
        );
        if (isMultiCourseExamsSheet && rawCourseTokens.length === 0 && (title || explicitExamId || sheetTabName)) {
          blankCourseExamCount += 1;
          if (blankCourseExamSamples.length < 8) {
            blankCourseExamSamples.push(
              `Row ${idx + 2}: ${title || sheetTabName || explicitExamId}`
            );
          }
        }
        const courseId =
          resolvedCourseIdsList[0] ||
          courses[0]?.courseId ||
          'exam_course_general_exams';
        const courseIds =
          resolvedCourseIdsList.length > 0 ? resolvedCourseIdsList : [courseId];

        if (explicitCourseName) {
          courseIds.forEach((cid) => {
            if (!courseTitlesById.has(cid)) {
              courseTitlesById.set(cid, explicitCourseName);
            }
          });
        }

        const rawExamRef = explicitExamId || sheetTabName || title || `${idx + 1}`;
        if (!title && !explicitExamId && !sheetTabName) return;

        let examId = toAndroidExamId(rawExamRef);

        if (seenExamIds.has(examId)) {
          if (hasQuestionCol) {
            const list = singleSheetQuestionsByExam.get(examId) ?? [];
            list.push(raw);
            singleSheetQuestionsByExam.set(examId, list);
            return;
          }
          const courseSlug = courseId.replace(/^exam_course_/, '');
          const scopedId = toAndroidExamId(`${courseSlug}_${rawExamRef}`);
          examId = seenExamIds.has(scopedId)
            ? toAndroidExamId(`${courseSlug}_${rawExamRef}_${idx + 1}`)
            : scopedId;
        }
        seenExamIds.add(examId);

        if (sheetTabName) {
          sheetToExamId.set(sheetTabName.trim().toLowerCase(), examId);
        }

        if (hasQuestionCol) {
          const list = singleSheetQuestionsByExam.get(examId) ?? [];
          list.push(raw);
          singleSheetQuestionsByExam.set(examId, list);
        }

        const subject =
          pickStr(n, 'subject', 'subgroup', 'topic', 'section', 'category') || 'General';
        const runningDate = normalizeIsoDate(
          pickRaw(n, 'runningdate', 'examdate', 'date')
        );
        const explicitStatus = normalizeExamStatus(pickStr(n, 'status', 'state'));
        const status = resolveExamStatusByDate(explicitStatus, runningDate);
        const durationMinutes = pickNum(n, 30, 'duration', 'durationminutes', 'time', 'minutes');
        const marksPerQuestion = pickNum(n, 1, 'marksperquestion', 'marks', 'mark', 'positive');
        const negativeMark = pickNum(
          n,
          0,
          'negmarks',
          'negmark',
          'negativemark',
          'negativemarks',
          'negative',
          'neg',
          'penalty'
        );
        const instruction = pickStr(n, 'instruction', 'instructions', 'inst');

        exams.push({
          examId,
          courseId,
          courseIds,
          title: title || sheetTabName || examId,
          subject,
          serialNumber: pickNum(n, idx + 1, 'serialnumber', 'serial', 'sl', 'no', 'order'),
          status,
          runningDate,
          examDate: runningDate,
          startTime: pickStr(n, 'starttime', 'start') || '10:00',
          endTime: pickStr(n, 'endtime', 'end') || '11:00',
          durationMinutes,
          marksPerQuestion,
          negativeMark,
          sheetName: sheetTabName || undefined,
          sourceUrl: fallbackSourceUrl || undefined,
          driveFileId: resolvedDriveId || undefined,
          fileName: fileName || undefined,
          syllabus: pickStr(n, 'syllabus', 'topics', 'description'),
          instruction: instruction || undefined,
          isPublished: pickBool(n, true, 'ispublished', 'published', 'active', 'isactive'),
        });
      });

      const examMetaById = new Map(exams.map((e) => [e.examId, e]));
      singleSheetQuestionsByExam.forEach((rows, eid) => {
        const parsedValidation = parseAndValidateExamQuestionsFromRows(rows);
        const parsedQs = parsedValidation.questions;
        questionsByExamId[eid] = parsedQs;
        questionCountsByExamId[eid] = parsedQs.length;
        const meta = examMetaById.get(eid);
        recordValidationWarnings(
          eid,
          meta?.title || eid,
          meta?.sheetName || targetExamSheet,
          parsedValidation
        );
      });

      if (blankCourseExamCount > 0) {
        const fallbackLabel =
          courses[0]?.title || courses[0]?.courseId || 'exam_course_general_exams';
        warningsByKey.set(`missing_course_id::${fileName || resolvedDriveId || targetExamSheet}`, {
          kind: 'missing_course_id',
          examId: 'missing_course_id',
          examTitle: targetExamSheet || 'Exams Sheet',
          sheetName: targetExamSheet,
          ...(fileName ? { fileName } : {}),
          count: blankCourseExamCount,
          sampleQuestionIds: blankCourseExamSamples,
          message: `${fileName || 'Workbook'} (${targetExamSheet}): ${blankCourseExamCount} exam row(s) had a blank CourseID in a multi-course workbook and fell back to "${fallbackLabel}" (${blankCourseExamSamples.join(', ')}). Fill CourseID on each row to avoid importing into the wrong course.`,
        });
      }
    }
  }

  // Parse questions from SheetName-matched question tabs (Sheet 3+)
  const examMetaById = new Map(exams.map((e) => [e.examId, e]));
  sheetNames.forEach((tabName) => {
    const mappedExamId = sheetToExamId.get(tabName.trim().toLowerCase());
    if (!mappedExamId) return;
    const rawRows = parsedSheets.get(tabName)?.rows ?? [];
    const parsedValidation = parseAndValidateExamQuestionsFromRows(rawRows);
    const parsedQs = parsedValidation.questions;
    if (parsedQs.length > 0) {
      questionsByExamId[mappedExamId] = parsedQs;
      questionCountsByExamId[mappedExamId] = parsedQs.length;
      const meta = examMetaById.get(mappedExamId);
      recordValidationWarnings(
        mappedExamId,
        meta?.title || mappedExamId,
        tabName,
        parsedValidation
      );
    }
  });

  // Fallback for combined "Questions" sheet with ExamId column
  if (questionsSheetName && questionsSheetName !== targetExamSheet) {
    const rawRows = parsedSheets.get(questionsSheetName)?.rows ?? [];
    const grouped = new Map<string, Record<string, unknown>[]>();
    rawRows.forEach((raw) => {
      const n = normalizeRowKeys(raw);
      const rawExamId = pickStr(n, 'examid', 'exam', 'examtitle', 'testid');
      if (rawExamId) {
        const examId = toAndroidExamId(rawExamId);
        const list = grouped.get(examId) ?? [];
        list.push(raw);
        grouped.set(examId, list);
      }
    });
    grouped.forEach((rows, eid) => {
      const parsedValidation = parseAndValidateExamQuestionsFromRows(rows);
      const parsedQs = parsedValidation.questions;
      if (parsedQs.length > 0) {
        questionsByExamId[eid] = parsedQs;
        questionCountsByExamId[eid] = parsedQs.length;
        const meta = examMetaById.get(eid);
        recordValidationWarnings(
          eid,
          meta?.title || eid,
          questionsSheetName,
          parsedValidation
        );
      }
    });
  }

  // Detect potential US-locale Google Sheets date inversion (e.g. 01/01/2027..12/01/2027 -> Jan 1, Feb 1, Mar 1...)
  const dateFlip = detectInvertedMonthlyDates(exams.map((ex) => ex.runningDate));
  if (dateFlip.suspicious) {
    warningsByKey.set(`date_inversion::${fileName || resolvedDriveId || 'workbook'}`, {
      kind: 'date_inversion',
      examId: 'date_inversion',
      examTitle: fileName || 'Workbook RunningDate',
      ...(fileName ? { fileName } : {}),
      count: dateFlip.sampleDates.length,
      sampleQuestionIds: dateFlip.sampleDates,
      message: `${fileName || 'Sheet'}: Possible US-locale date flip (${dateFlip.sampleDates.join(', ')}). In Google Sheets set File → Settings → Locale → United Kingdom, format RunningDate as Plain text, or use YYYY-MM-DD.`,
    });
  }

  // Attach parsed questionCount back onto each ExamControlItem and keep 0-question Running exams as Upcoming
  exams.forEach((ex) => {
    if (questionCountsByExamId[ex.examId] !== undefined) {
      ex.questionCount = questionCountsByExamId[ex.examId];
    }
    if (ex.status === 'Running' && (ex.questionCount ?? 0) === 0) {
      ex.status = 'Upcoming';
    }
  });

  // Ensure every courseId referenced in exams (including comma-separated courseIds) has a corresponding course entry if Courses sheet wasn't present
  if (courses.length === 0 && exams.length > 0) {
    const uniqueCourseIds = Array.from(
      new Set(
        exams
          .flatMap((e) => (e.courseIds && e.courseIds.length > 0 ? e.courseIds : [e.courseId]))
          .filter(Boolean)
      )
    );
    uniqueCourseIds.forEach((cid, idx) => {
      const slugTitle = cid
        .replace(/^exam_course_/, '')
        .replace(/[_-]+/g, ' ')
        .trim();
      const explicitCourseTitle = courseTitlesById.get(cid);
      const fallbackTitle =
        explicitCourseTitle ||
        (uniqueCourseIds.length === 1 && fileName
          ? stripFileExtension(fileName).replace(/[_-]+/g, ' ')
          : slugTitle.replace(/\b\w/g, (ch) => ch.toUpperCase()) || cid);
      const matchingExamCount = exams.filter((e) =>
        (e.courseIds && e.courseIds.length > 0 ? e.courseIds : [e.courseId]).includes(cid)
      ).length;
      courses.push({
        courseId: cid,
        title: fallbackTitle,
        subtitle: `${matchingExamCount} exam${matchingExamCount === 1 ? '' : 's'} imported`,
        description: '',
        sourceUrl: fallbackSourceUrl,
        driveFileId: resolvedDriveId || undefined,
        fileName: fileName || undefined,
        isPublished: true,
        defaultEnrolled: false,
        sortOrder: idx + 1,
      });
    });
  }

  return {
    courses,
    exams,
    questionCountsByExamId,
    questionsByExamId,
    sheetNames,
    warnings: Array.from(warningsByKey.values()),
  };
}
