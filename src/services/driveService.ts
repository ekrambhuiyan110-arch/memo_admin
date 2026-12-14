import * as XLSX from 'xlsx';
import type {
  DriveFileItem,
  ExamControlItem,
  ExamCourseCatalogItem,
  ExamStatus,
  ParsedExamQuestion,
} from '../types/memorizer';
import { normalizeIsoDate, resolveExamStatusByDate } from '../utils/examDate';
import { sanitizeDocId } from '../utils/firestore';

export class DriveAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export interface OneDriveDownloadHints {
  shareUrl?: string;
  oneDriveShareUrl?: string;
  itemId?: string;
  oneDriveItemId?: string;
  driveId?: string;
  oneDriveDriveId?: string;
  downloadUrl?: string;
  fileName?: string;
}

export function isOneDriveUrl(urlOrId: string): boolean {
  const trimmed = urlOrId.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return (
      host === '1drv.ms' ||
      host.endsWith('.1drv.ms') ||
      host === '1drv.com' ||
      host.endsWith('.1drv.com') ||
      host === 'onedrive.live.com' ||
      host.endsWith('.onedrive.live.com') ||
      host.endsWith('.sharepoint.com') ||
      host === 'api.onedrive.com' ||
      host === 'my.microsoftpersonalcontent.com'
    );
  } catch {
    return false;
  }
}

export function isOneDriveFolderUrl(urlOrId: string): boolean {
  const trimmed = urlOrId.trim();
  if (!isOneDriveUrl(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    const path = parsed.pathname.toLowerCase();
    const search = parsed.search.toLowerCase();
    if (/^\/:[xwpbutvi]:\//i.test(path)) return false;
    if (/\.(xlsx|xls|csv|tsv|pdf|docx?|rtf|txt|html?|md|epub|mobi|odt|json|apk)$/i.test(path)) {
      return false;
    }
    if (path.startsWith('/f/') || path.includes('/:f:/') || search.includes('folder')) {
      return true;
    }
    if (parsed.hostname.toLowerCase().endsWith('.sharepoint.com') && search.includes('id=')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isCloudFolderMime(mimeType?: string): boolean {
  return (
    mimeType === 'application/vnd.google-apps.folder' ||
    mimeType === 'application/vnd.onedrive.folder'
  );
}

export function extractDriveFolderId(urlOrId: string): string | null {
  const trimmed = urlOrId.trim();
  if (!trimmed || isOneDriveUrl(trimmed)) return null;
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch?.[1]) return folderMatch[1];
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch?.[1] && trimmed.toLowerCase().includes('folder')) return idParamMatch[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return trimmed;
  return null;
}

export function extractDriveFileId(urlOrId: string): string | null {
  const trimmed = urlOrId.trim();
  if (!trimmed || isOneDriveUrl(trimmed)) return null;
  const fileMatch = trimmed.match(/\/(?:file|spreadsheets|document|presentation)\/d\/([a-zA-Z0-9_-]+)/);
  if (fileMatch?.[1]) return fileMatch[1];
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch?.[1] && !trimmed.toLowerCase().includes('folder')) return idParamMatch[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return trimmed;
  return null;
}

async function fetchPublicDriveFolderViaProxy(folderId: string): Promise<DriveFileItem[]> {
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
      throw new DriveAuthError(msg);
    }
    throw new Error(msg);
  }
  const payload = (await res.json()) as { files?: DriveFileItem[] };
  return Array.isArray(payload.files) ? payload.files : [];
}

async function fetchPublicDriveFileViaProxy(
  fileId: string,
  mimeType?: string
): Promise<ArrayBuffer> {
  const params = new URLSearchParams({ fileId, _ts: String(Date.now()) });
  if (mimeType) params.set('mimeType', mimeType);
  const res = await fetch(`/api/drive/public-file?${params.toString()}`, {
    cache: 'no-store',
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    const msg = payload.error || `Failed to download Drive file (${res.status}).`;
    if (res.status === 401 || res.status === 403) {
      throw new DriveAuthError(msg);
    }
    throw new Error(msg);
  }
  return await res.arrayBuffer();
}

async function fetchPublicOneDriveFolderViaProxy(
  url: string,
  itemId?: string,
  folderPath?: string
): Promise<{ files: DriveFileItem[]; isFolder: boolean }> {
  const params = new URLSearchParams({ url, _ts: String(Date.now()) });
  if (itemId) params.set('itemId', itemId);
  if (folderPath) params.set('folderPath', folderPath);

  const res = await fetch(`/api/onedrive/public-folder?${params.toString()}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(payload.error || `OneDrive folder scan failed (${res.status}).`);
  }
  const payload = (await res.json()) as { files?: DriveFileItem[]; isFolder?: boolean };
  return {
    files: Array.isArray(payload.files) ? payload.files : [],
    isFolder: Boolean(payload.isFolder),
  };
}

async function fetchPublicOneDriveFileViaProxy(
  hints: OneDriveDownloadHints & { url?: string }
): Promise<ArrayBuffer> {
  const params = new URLSearchParams({ _ts: String(Date.now()) });
  const shareUrl = hints.shareUrl || hints.oneDriveShareUrl;
  const itemId = hints.itemId || hints.oneDriveItemId;
  const driveId = hints.driveId || hints.oneDriveDriveId;

  if (hints.url) params.set('url', hints.url);
  if (shareUrl) params.set('shareUrl', shareUrl);
  if (itemId) params.set('itemId', itemId);
  if (driveId) params.set('driveId', driveId);
  if (hints.downloadUrl) params.set('downloadUrl', hints.downloadUrl);
  if (hints.fileName) params.set('fileName', hints.fileName);

  const res = await fetch(`/api/onedrive/public-file?${params.toString()}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(payload.error || `Failed to download OneDrive file (${res.status}).`);
  }
  return await res.arrayBuffer();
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
      // OAuth token expired/insufficient -> fall back to public shared folder scan before failing
      return await fetchPublicDriveFolderViaProxy(folderId);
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
  if (isOneDriveUrl(folderUrlOrId)) {
    const rootRes = await fetchPublicOneDriveFolderViaProxy(folderUrlOrId);
    if (!options?.includeSubfolders) {
      return rootRes.files;
    }

    const filesById = new Map<string, DriveFileItem>();
    const subfolders: DriveFileItem[] = [];

    rootRes.files.forEach((entry) => {
      if (isCloudFolderMime(entry.mimeType)) {
        subfolders.push(entry);
      } else if (!filesById.has(entry.id)) {
        filesById.set(entry.id, entry);
      }
    });

    for (const sub of subfolders.slice(0, 15)) {
      try {
        const subRef = sub.oneDriveItemId || '';
        const childRes = subRef.startsWith('/')
          ? await fetchPublicOneDriveFolderViaProxy(folderUrlOrId, undefined, subRef)
          : await fetchPublicOneDriveFolderViaProxy(folderUrlOrId, subRef || sub.id);
        childRes.files.forEach((child) => {
          if (!isCloudFolderMime(child.mimeType) && !filesById.has(child.id)) {
            filesById.set(child.id, child);
          }
        });
      } catch {
        // Skip inaccessible OneDrive subfolder without failing the parent scan
      }
    }

    return Array.from(filesById.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  const folderId = extractDriveFolderId(folderUrlOrId);
  if (!folderId) {
    throw new Error('Could not extract a valid Google Drive or Microsoft OneDrive folder URL.');
  }

  const rootEntries = await listSingleDriveFolderFiles(folderId, accessToken);
  if (!options?.includeSubfolders) {
    return rootEntries;
  }

  const filesById = new Map<string, DriveFileItem>();
  const subfolderIds: string[] = [];

  rootEntries.forEach((entry) => {
    if (isCloudFolderMime(entry.mimeType)) {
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
        if (!isCloudFolderMime(child.mimeType) && !filesById.has(child.id)) {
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
  accessToken?: string | null,
  oneDriveHints?: OneDriveDownloadHints
): Promise<ArrayBuffer> {
  const isOneDriveSource =
    isOneDriveUrl(fileIdOrUrl) ||
    Boolean(
      oneDriveHints?.shareUrl ||
        oneDriveHints?.oneDriveShareUrl ||
        oneDriveHints?.downloadUrl ||
        oneDriveHints?.itemId ||
        oneDriveHints?.oneDriveItemId
    );

  if (isOneDriveSource) {
    const directUrl = isOneDriveUrl(fileIdOrUrl)
      ? fileIdOrUrl
      : oneDriveHints?.shareUrl || oneDriveHints?.oneDriveShareUrl || oneDriveHints?.downloadUrl;
    return await fetchPublicOneDriveFileViaProxy({
      ...oneDriveHints,
      url: directUrl,
    });
  }

  const fileId = extractDriveFileId(fileIdOrUrl);
  if (!fileId) {
    throw new Error('Could not extract a valid Google Drive, Google Sheet, or OneDrive file ID.');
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
      isGoogleSheet ? 'application/vnd.google-apps.spreadsheet' : mimeType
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
  if (isCloudFolderMime(file.mimeType)) return false;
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
  if (isCloudFolderMime(file.mimeType)) return false;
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
  accessToken?: string | null,
  oneDriveHints?: OneDriveDownloadHints
): Promise<string[]> {
  const buffer = await downloadDriveWorkbookBuffer(
    fileIdOrUrl,
    mimeType,
    accessToken,
    oneDriveHints
  );
  const workbook = XLSX.read(buffer, { type: 'array', bookSheets: true });
  return Array.isArray(workbook.SheetNames) ? workbook.SheetNames : [];
}

export interface ParsedExamWorkbookResult {
  courses: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'>[];
  exams: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'>[];
  questionCountsByExamId: Record<string, number>;
  questionsByExamId: Record<string, ParsedExamQuestion[]>;
  sheetNames: string[];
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
  if (clean.startsWith('exam_')) return sanitizeDocId(clean);
  return sanitizeDocId(`exam_${androidSlugId(clean)}`);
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
  courses: Array<{ courseId: string; title: string }>
): string | undefined {
  const trimmed = rawCourseRef.trim();
  if (!trimmed || courses.length === 0) return undefined;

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

export function parseExamQuestionsFromRows(
  rawRows: Record<string, unknown>[]
): ParsedExamQuestion[] {
  const stemDefinitions = new Map<string, string>();
  const seenIds = new Set<string>();
  const parsed: ParsedExamQuestion[] = [];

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
      if (seenIds.has(explicitId)) return;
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

    parsed.push({
      id,
      question,
      options,
      ans: pickStr(n, 'ans', 'answer', 'correct', 'correctans'),
      explanation: pickStr(n, 'explanation', 'explain', 'solution', 'note'),
      stem: resolvedStem,
    });
  });

  return parsed;
}

export interface ParsedExamOneDriveMeta {
  storageProvider?: 'google' | 'onedrive';
  downloadUrl?: string;
  oneDriveShareUrl?: string;
  oneDriveItemId?: string;
  oneDriveDriveId?: string;
}

export function parseExamWorkbookBuffer(
  buffer: ArrayBuffer,
  fallbackSourceUrl = '',
  driveFileId = '',
  fileName = '',
  oneDriveMeta?: ParsedExamOneDriveMeta
): ParsedExamWorkbookResult {
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheetNames = workbook.SheetNames;

  const isOneDriveSource =
    oneDriveMeta?.storageProvider === 'onedrive' ||
    isOneDriveUrl(fallbackSourceUrl) ||
    Boolean(
      oneDriveMeta?.oneDriveShareUrl || oneDriveMeta?.oneDriveItemId || oneDriveMeta?.downloadUrl
    );
  const resolvedDriveId = isOneDriveSource
    ? ''
    : driveFileId || (fallbackSourceUrl ? extractDriveFileId(fallbackSourceUrl) || '' : '');
  const resolvedStorageMeta: ParsedExamOneDriveMeta = isOneDriveSource
    ? {
        storageProvider: 'onedrive',
        ...(oneDriveMeta?.downloadUrl ? { downloadUrl: oneDriveMeta.downloadUrl } : {}),
        ...(oneDriveMeta?.oneDriveShareUrl || isOneDriveUrl(fallbackSourceUrl)
          ? {
              oneDriveShareUrl:
                oneDriveMeta?.oneDriveShareUrl ||
                (isOneDriveUrl(fallbackSourceUrl) ? fallbackSourceUrl : undefined),
            }
          : {}),
        ...(oneDriveMeta?.oneDriveItemId ? { oneDriveItemId: oneDriveMeta.oneDriveItemId } : {}),
        ...(oneDriveMeta?.oneDriveDriveId ? { oneDriveDriveId: oneDriveMeta.oneDriveDriveId } : {}),
      }
    : resolvedDriveId
      ? { storageProvider: 'google' }
      : {};

  const courses: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'>[] = [];
  const exams: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'>[] = [];
  const questionCountsByExamId: Record<string, number> = {};
  const questionsByExamId: Record<string, ParsedExamQuestion[]> = {};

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
        title: title || rawId,
        subtitle: pickStr(n, 'subtitle', 'tagline', 'summary'),
        description: pickStr(n, 'description', 'details', 'desc'),
        sourceUrl: pickStr(n, 'sourceurl', 'url', 'sheeturl', 'link') || fallbackSourceUrl,
        driveFileId: isOneDriveSource ? undefined : resolvedDriveId || undefined,
        ...resolvedStorageMeta,
        fileName: fileName || undefined,
        isPublished: pickBool(n, true, 'ispublished', 'published', 'active', 'isactive'),
        defaultEnrolled: pickBool(n, false, 'defaultenrolled', 'autoenroll', 'enrolled'),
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
      // Rows with the same Serial (within the same CourseID) combine into ONE exam.
      interface SingleSheetExamGroup {
        key: string;
        courseId: string;
        courseIds: string[];
        serialKey: string;
        rows: Record<string, unknown>[];
        normalizedRows: Record<string, unknown>[];
      }

      const groups = new Map<string, SingleSheetExamGroup>();
      let lastCourseRaw = '';
      let lastSerialKey = '';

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
        const explicitExamId = pickStr(n, 'examid', 'eid', 'code', 'testid');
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
        const courseIds =
          resolvedCourseIdsList.length > 0 ? resolvedCourseIdsList : [courseId];

        if (explicitCourseName) {
          courseIds.forEach((cid) => {
            if (!courseTitlesById.has(cid)) {
              courseTitlesById.set(cid, explicitCourseName);
            }
          });
        }

        let serialKey = '';
        if (rawSerial) {
          serialKey = rawSerial;
          lastSerialKey = rawSerial;
        } else if (hasQuestion && lastSerialKey && !rowTitle && !explicitExamId) {
          serialKey = lastSerialKey;
        } else if (explicitExamId || rowTitle) {
          serialKey = `ref_${toAndroidExamId(explicitExamId || rowTitle)}`;
          lastSerialKey = serialKey;
        } else {
          serialKey = `row_${idx + 1}`;
        }

        const groupKey = `${courseId}::${serialKey}`;
        let group = groups.get(groupKey);
        if (!group) {
          group = {
            key: groupKey,
            courseId,
            courseIds,
            serialKey,
            rows: [],
            normalizedRows: [],
          };
          groups.set(groupKey, group);
        } else {
          courseIds.forEach((cid) => {
            if (!group!.courseIds.includes(cid)) group!.courseIds.push(cid);
          });
        }
        group.rows.push(raw);
        group.normalizedRows.push(n);
      });

      const seenExamIds = new Set<string>();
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

        const parsedSerial = Number(group.serialKey);
        const nextCourseSerial = (serialCounterByCourse.get(group.courseId) ?? 0) + 1;
        const serialNumber =
          Number.isFinite(parsedSerial) && parsedSerial > 0 ? parsedSerial : nextCourseSerial;
        serialCounterByCourse.set(
          group.courseId,
          Math.max(nextCourseSerial, serialNumber)
        );

        const courseSlug = group.courseId.replace(/^exam_course_/, '');
        const explicitExamId = pickGroupStr('examid', 'eid', 'code', 'testid');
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
          ) || (courseFriendlyTitle ? `${courseFriendlyTitle} · Exam ${serialNumber}` : `Exam ${serialNumber}`);

        let examId = explicitExamId
          ? toAndroidExamId(explicitExamId)
          : toAndroidExamId(`${courseSlug}_s${serialNumber}_${title}`);
        if (seenExamIds.has(examId)) {
          examId = toAndroidExamId(`${courseSlug}_s${serialNumber}_${groupIdx + 1}`);
        }
        seenExamIds.add(examId);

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
        const status = resolveExamStatusByDate(explicitStatus, runningDate);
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

        const parsedQs = parseExamQuestionsFromRows(group.rows);
        questionsByExamId[examId] = parsedQs;
        questionCountsByExamId[examId] = parsedQs.length;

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
          driveFileId: isOneDriveSource ? undefined : resolvedDriveId || undefined,
          ...resolvedStorageMeta,
          fileName: fileName || undefined,
          syllabus,
          instruction: instruction || undefined,
          isPublished: pickGroupBool(true, 'ispublished', 'published', 'active', 'isactive'),
        });
      });
    } else {
      const seenExamIds = new Set<string>();
      const singleSheetQuestionsByExam = new Map<string, Record<string, unknown>[]>();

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

        const rawExamRef = explicitExamId || title || sheetTabName || `${idx + 1}`;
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
          driveFileId: isOneDriveSource ? undefined : resolvedDriveId || undefined,
          ...resolvedStorageMeta,
          fileName: fileName || undefined,
          syllabus: pickStr(n, 'syllabus', 'topics', 'description'),
          instruction: instruction || undefined,
          isPublished: pickBool(n, true, 'ispublished', 'published', 'active', 'isactive'),
        });
      });

      singleSheetQuestionsByExam.forEach((rows, eid) => {
        const parsedQs = parseExamQuestionsFromRows(rows);
        questionsByExamId[eid] = parsedQs;
        questionCountsByExamId[eid] = parsedQs.length;
      });
    }
  }

  // Parse questions from SheetName-matched question tabs (Sheet 3+)
  sheetNames.forEach((tabName) => {
    const mappedExamId = sheetToExamId.get(tabName.trim().toLowerCase());
    if (!mappedExamId) return;
    const rawRows = parsedSheets.get(tabName)?.rows ?? [];
    const parsedQs = parseExamQuestionsFromRows(rawRows);
    if (parsedQs.length > 0) {
      questionsByExamId[mappedExamId] = parsedQs;
      questionCountsByExamId[mappedExamId] = parsedQs.length;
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
      const parsedQs = parseExamQuestionsFromRows(rows);
      if (parsedQs.length > 0) {
        questionsByExamId[eid] = parsedQs;
        questionCountsByExamId[eid] = parsedQs.length;
      }
    });
  }

  // Attach parsed questionCount back onto each ExamControlItem
  exams.forEach((ex) => {
    if (questionCountsByExamId[ex.examId] !== undefined) {
      ex.questionCount = questionCountsByExamId[ex.examId];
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
        driveFileId: isOneDriveSource ? undefined : resolvedDriveId || undefined,
        ...resolvedStorageMeta,
        fileName: fileName || undefined,
        isPublished: true,
        defaultEnrolled: false,
        sortOrder: idx + 1,
      });
    });
  }

  return { courses, exams, questionCountsByExamId, questionsByExamId, sheetNames };
}
