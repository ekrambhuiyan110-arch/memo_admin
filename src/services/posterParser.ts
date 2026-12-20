import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import type {
  DriveFileItem,
  PosterEntry,
  PosterFact,
  PosterSection,
  PosterTableRow,
  PosterValidationWarning,
} from '../types/memorizer';
import {
  extractDriveFileId,
  isDriveFolderMime,
  stripFileExtension,
} from './driveService';

export interface ParsedPosterFileResult {
  posters: PosterEntry[];
  warnings: PosterValidationWarning[];
  defaultGroupName: string;
  skippedCount: number;
  sheetNames: string[];
  format: 'xlsx' | 'csv' | 'docx';
}

export const POSTER_TEMPLATE_HEADERS = [
  'Id',
  'Title',
  'Source',
  'Group',
  'MainIdea',
  'Fact1',
  'Fact2',
  'Fact3',
  'Fact4',
  'Keywords',
  'Sec1_Head',
  'Sec1_Text',
  'Sec2_Head',
  'Sec2_Text',
  'Sec3_Head',
  'Sec3_Text',
  'Sec4_Head',
  'Sec4_Text',
  'Sec5_Head',
  'Sec5_Text',
  'Sec6_Head',
  'Sec6_Text',
  'Sec7_Head',
  'Sec7_Text',
  'Sec8_Head',
  'Sec8_Text',
  'Table',
  'ExamPoints',
  'Opinion',
] as const;

export function isPosterDriveFile(file: DriveFileItem): boolean {
  if (isDriveFolderMime(file.mimeType)) return false;
  const lower = file.name.toLowerCase();
  const mime = (file.mimeType || '').toLowerCase();
  if (
    mime === 'application/vnd.google-apps.spreadsheet' ||
    mime === 'application/vnd.google-apps.document' ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mime === 'application/vnd.ms-excel' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mime === 'text/csv' ||
    mime === 'application/csv' ||
    mime === 'text/tab-separated-values' ||
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.csv') ||
    lower.endsWith('.tsv') ||
    lower.endsWith('.docx')
  ) {
    return true;
  }
  return false;
}

export function detectPosterFileFormat(
  fileName: string,
  mimeType?: string
): 'xlsx' | 'csv' | 'docx' {
  const lower = fileName.toLowerCase();
  const mime = (mimeType || '').toLowerCase();
  if (
    mime === 'application/vnd.google-apps.document' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lower.endsWith('.docx')
  ) {
    return 'docx';
  }
  if (
    mime === 'text/csv' ||
    mime === 'application/csv' ||
    mime === 'text/tab-separated-values' ||
    lower.endsWith('.csv') ||
    lower.endsWith('.tsv')
  ) {
    return 'csv';
  }
  return 'xlsx';
}

export async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Minimal deterministic fallback for non-secure contexts without Web Crypto
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i += 1) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (bytes[i] + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}_${bytes.length}`;
}

export async function downloadPosterDriveBuffer(
  fileIdOrUrl: string,
  mimeType: string | undefined,
  accessToken?: string | null
): Promise<ArrayBuffer> {
  const fileId = extractDriveFileId(fileIdOrUrl);
  if (!fileId) {
    throw new Error('Could not extract a valid Google Drive file ID.');
  }

  const isGoogleSheet =
    mimeType === 'application/vnd.google-apps.spreadsheet' ||
    fileIdOrUrl.includes('docs.google.com/spreadsheets');
  const isGoogleDoc =
    mimeType === 'application/vnd.google-apps.document' ||
    fileIdOrUrl.includes('docs.google.com/document');

  const fetchViaProxy = async () => {
    const resolvedMime = isGoogleSheet
      ? 'application/vnd.google-apps.spreadsheet'
      : isGoogleDoc
        ? 'application/vnd.google-apps.document'
        : mimeType;
    const params = new URLSearchParams({ fileId, _ts: String(Date.now()) });
    if (resolvedMime) params.set('mimeType', resolvedMime);
    const res = await fetch(`/api/drive/public-file?${params.toString()}`, {
      cache: 'no-store',
    });
    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(payload.error || `Failed to download poster file (${res.status}).`);
    }
    return await res.arrayBuffer();
  };

  if (!accessToken) {
    return await fetchViaProxy();
  }

  const exportUrl = isGoogleSheet
    ? `https://www.googleapis.com/drive/v3/files/${fileId}/export?mimeType=${encodeURIComponent(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      )}`
    : isGoogleDoc
      ? `https://www.googleapis.com/drive/v3/files/${fileId}/export?mimeType=${encodeURIComponent(
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        )}`
      : `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;

  const response = await fetch(exportUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (response.status === 401 || response.status === 403) {
    return await fetchViaProxy();
  }
  if (!response.ok) {
    const errText = await response.text().catch(() => response.statusText);
    throw new Error(`Failed to download poster file (${response.status}): ${errText}`);
  }
  return await response.arrayBuffer();
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

function normalizeRow(row: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  Object.entries(row).forEach(([k, v]) => {
    const norm = normalizeHeaderKey(k);
    if (!norm) return;
    out[norm] = v === undefined || v === null ? '' : String(v).trim();
  });
  return out;
}

function pickField(norm: Record<string, string>, ...keys: string[]): string {
  for (const k of keys) {
    if (norm[k]) return norm[k];
  }
  return '';
}

function parseFact(raw: string): PosterFact | null {
  const clean = raw.trim();
  if (!clean) return null;
  const pipeIdx = clean.indexOf('|');
  if (pipeIdx !== -1) {
    const value = clean.slice(0, pipeIdx).trim();
    const label = clean.slice(pipeIdx + 1).trim();
    if (!value && !label) return null;
    return { value, label };
  }
  const colonIdx = clean.indexOf(':');
  if (colonIdx !== -1) {
    const label = clean.slice(0, colonIdx).trim();
    const value = clean.slice(colonIdx + 1).trim();
    if (value && label) return { value, label };
  }
  return { value: clean, label: '' };
}

function parseKeywords(raw: string): string[] {
  const clean = raw.trim();
  if (!clean) return [];
  return clean
    .split(/[,،;\n]+/)
    .map((k) => k.trim())
    .filter(Boolean);
}

function parseTableRows(raw: string): PosterTableRow[] {
  const clean = raw.trim();
  if (!clean) return [];
  return clean
    .split(/[;\n]+/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const colonIdx = entry.indexOf(':');
      if (colonIdx !== -1) {
        return {
          key: entry.slice(0, colonIdx).trim(),
          value: entry.slice(colonIdx + 1).trim(),
        };
      }
      const pipeIdx = entry.indexOf('|');
      if (pipeIdx !== -1) {
        return {
          key: entry.slice(0, pipeIdx).trim(),
          value: entry.slice(pipeIdx + 1).trim(),
        };
      }
      return { key: entry, value: '' };
    })
    .filter((row) => row.key || row.value);
}

function parseExamPoints(raw: string): string[] {
  const clean = raw.trim();
  if (!clean) return [];
  return clean
    .split(/\r?\n+/)
    .map((line) => line.replace(/^[\s•\-*·▪►]+/, '').trim())
    .filter(Boolean);
}

function buildPosterFromNormalizedRow(
  norm: Record<string, string>,
  collectionName: string
): { poster?: PosterEntry; emptyRow: boolean; missingId: boolean } {
  const id = pickField(norm, 'id', 'posterid');
  const title = pickField(norm, 'title', 'headline', 'name');
  const source = pickField(norm, 'source', 'reference', 'ref');
  const group = pickField(norm, 'group', 'category', 'subject') || collectionName;
  const mainIdea = pickField(norm, 'mainidea', 'summary', 'coreidea');
  const opinion = pickField(norm, 'opinion', 'conclusion', 'analysis', 'comment');

  const facts: PosterFact[] = [];
  for (let i = 1; i <= 4; i += 1) {
    const f = parseFact(pickField(norm, `fact${i}`, `facts${i}`));
    if (f) facts.push(f);
  }

  const keywords = parseKeywords(pickField(norm, 'keywords', 'keyword', 'tags'));

  const sections: PosterSection[] = [];
  for (let i = 1; i <= 8; i += 1) {
    const heading = pickField(norm, `sec${i}head`, `sec${i}heading`, `section${i}head`, `section${i}heading`);
    const text = pickField(norm, `sec${i}text`, `sec${i}body`, `section${i}text`, `section${i}body`);
    if (heading || text) {
      sections.push({ heading, text });
    }
  }

  const tableRows = parseTableRows(pickField(norm, 'table', 'tablerows', 'tabledata'));
  const examPoints = parseExamPoints(pickField(norm, 'exampoints', 'exampoint', 'keypoints', 'bullets'));

  const hasAnyContent =
    Boolean(title) ||
    Boolean(source) ||
    Boolean(mainIdea) ||
    Boolean(opinion) ||
    facts.length > 0 ||
    keywords.length > 0 ||
    sections.length > 0 ||
    tableRows.length > 0 ||
    examPoints.length > 0;

  if (!id && !hasAnyContent) {
    return { emptyRow: true, missingId: false };
  }

  if (!id) {
    return { emptyRow: false, missingId: true };
  }

  return {
    emptyRow: false,
    missingId: false,
    poster: {
      id,
      collection: collectionName,
      title,
      source,
      group,
      mainIdea,
      facts,
      keywords,
      sections,
      tableRows,
      examPoints,
      opinion,
    },
  };
}

function appendValidatedRows(
  rawRows: Record<string, unknown>[],
  collectionName: string,
  fileName: string,
  seenIds: Set<string>,
  posters: PosterEntry[],
  warnings: PosterValidationWarning[],
  startRowNumber = 2
): number {
  let skipped = 0;

  rawRows.forEach((raw, idx) => {
    const rowNumber = startRowNumber + idx;
    const norm = normalizeRow(raw);
    const result = buildPosterFromNormalizedRow(norm, collectionName);
    if (result.emptyRow) return;

    if (result.missingId) {
      skipped += 1;
      const hint = pickField(norm, 'title', 'headline', 'name');
      warnings.push({
        kind: 'missing_id',
        sheetName: collectionName,
        rowNumber,
        fileName,
        message: `[${collectionName}] Row ${rowNumber}: Id is required (skipped${hint ? ` — "${hint.slice(0, 40)}"` : ''}).`,
      });
      return;
    }

    const poster = result.poster!;
    const idKey = poster.id.toLowerCase();
    if (seenIds.has(idKey)) {
      skipped += 1;
      warnings.push({
        kind: 'duplicate_id',
        sheetName: collectionName,
        rowNumber,
        posterId: poster.id,
        fileName,
        message: `[${collectionName}] Row ${rowNumber}: Duplicate Id "${poster.id}" (skipped).`,
      });
      return;
    }

    seenIds.add(idKey);
    posters.push(poster);
  });

  return skipped;
}

export function parsePosterSpreadsheetBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  format: 'xlsx' | 'csv' = 'xlsx'
): ParsedPosterFileResult {
  const isCsv =
    format === 'csv' ||
    fileName.toLowerCase().endsWith('.csv') ||
    fileName.toLowerCase().endsWith('.tsv');

  const workbook = isCsv
    ? XLSX.read(new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, ''), {
        type: 'string',
      })
    : XLSX.read(buffer, { type: 'array' });

  const sheetNames = Array.isArray(workbook.SheetNames) ? workbook.SheetNames : [];
  const baseName = stripFileExtension(fileName) || 'Posters';
  const posters: PosterEntry[] = [];
  const warnings: PosterValidationWarning[] = [];
  const seenIds = new Set<string>();
  let skippedCount = 0;

  sheetNames.forEach((sheetName) => {
    const ws = workbook.Sheets[sheetName];
    if (!ws) return;
    const collectionName = isCsv && /^sheet\d*$/i.test(sheetName) ? baseName : sheetName.trim() || baseName;
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, {
      defval: '',
      raw: false,
    });
    if (rows.length === 0) return;

    const firstRowNorm = normalizeRow(rows[0]);
    const hasIdCol = Object.keys(firstRowNorm).some((k) => k === 'id' || k === 'posterid');
    if (!hasIdCol) {
      warnings.push({
        kind: 'parse_warning',
        sheetName: collectionName,
        fileName,
        message: `[${collectionName}] Missing "Id" column header — rows without Id are skipped.`,
      });
    }

    skippedCount += appendValidatedRows(rows, collectionName, fileName, seenIds, posters, warnings, 2);
  });

  const defaultGroupName =
    posters.find((p) => p.group)?.group ||
    sheetNames.find((s) => !/^sheet\d*$/i.test(s)) ||
    baseName;

  return {
    posters,
    warnings,
    defaultGroupName,
    skippedCount,
    sheetNames,
    format: isCsv ? 'csv' : 'xlsx',
  };
}

function extractParagraphText(pEl: Element): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 1) {
      const el = node as Element;
      const local = el.localName;
      if (local === 't') {
        parts.push(el.textContent || '');
        return;
      }
      if (local === 'tab') {
        parts.push('\t');
        return;
      }
      if (local === 'br' || local === 'cr') {
        parts.push('\n');
        return;
      }
      el.childNodes.forEach(walk);
    }
  };
  pEl.childNodes.forEach(walk);
  return parts.join('').replace(/\u00a0/g, ' ').trim();
}

export async function parsePosterDocxBuffer(
  buffer: ArrayBuffer,
  fileName: string
): Promise<ParsedPosterFileResult> {
  const baseName = stripFileExtension(fileName) || 'Posters';
  const posters: PosterEntry[] = [];
  const warnings: PosterValidationWarning[] = [];
  const seenIds = new Set<string>();
  let skippedCount = 0;

  const zip = await JSZip.loadAsync(buffer);
  const docXmlFile = zip.file('word/document.xml');
  if (!docXmlFile) {
    throw new Error('Invalid Word (.docx) file: word/document.xml not found.');
  }

  const xmlText = await docXmlFile.async('text');
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  const body = xmlDoc.getElementsByTagNameNS('*', 'body')[0];
  if (!body) {
    return {
      posters: [],
      warnings: [
        {
          kind: 'parse_warning',
          sheetName: baseName,
          fileName,
          message: `No readable document body found in ${fileName}.`,
        },
      ],
      defaultGroupName: baseName,
      skippedCount: 0,
      sheetNames: [baseName],
      format: 'docx',
    };
  }

  // Strategy 1: If the Word doc contains poster tables (header row has "Id"), parse them like Excel
  const tables = Array.from(body.children).filter((el) => el.localName === 'tbl');
  let parsedFromTables = false;

  tables.forEach((tbl, tIdx) => {
    const trList = Array.from(tbl.children).filter((el) => el.localName === 'tr');
    if (trList.length < 2) return;

    const extractRowCells = (tr: Element): string[] =>
      Array.from(tr.children)
        .filter((el) => el.localName === 'tc')
        .map((tc) =>
          Array.from(tc.children)
            .filter((child) => child.localName === 'p')
            .map(extractParagraphText)
            .filter(Boolean)
            .join('\n')
            .trim()
        );

    const headers = extractRowCells(trList[0]);
    const hasIdHeader = headers.some((h) => {
      const k = normalizeHeaderKey(h);
      return k === 'id' || k === 'posterid';
    });
    if (!hasIdHeader) return;

    parsedFromTables = true;
    const rawRows: Record<string, unknown>[] = trList.slice(1).map((tr) => {
      const cells = extractRowCells(tr);
      const rowObj: Record<string, unknown> = {};
      headers.forEach((h, i) => {
        if (h) rowObj[h] = cells[i] ?? '';
      });
      return rowObj;
    });

    const collectionName = tables.length > 1 ? `${baseName} ${tIdx + 1}` : baseName;
    skippedCount += appendValidatedRows(rawRows, collectionName, fileName, seenIds, posters, warnings, 2);
  });

  // Strategy 2: Parse Key: Value blocks separated by "---" lines
  if (!parsedFromTables) {
    const paragraphs = Array.from(body.children)
      .filter((el) => el.localName === 'p')
      .map(extractParagraphText);

    const rawBlocks: Record<string, unknown>[] = [];
    let currentObj: Record<string, string> = {};
    let currentKey = '';

    const flushBlock = () => {
      if (Object.keys(currentObj).length > 0) {
        rawBlocks.push(currentObj);
        currentObj = {};
      }
      currentKey = '';
    };

    const KNOWN_KEYS = new Set([
      'id',
      'posterid',
      'collection',
      'title',
      'headline',
      'name',
      'source',
      'reference',
      'group',
      'category',
      'subject',
      'mainidea',
      'summary',
      'fact1',
      'fact2',
      'fact3',
      'fact4',
      'keywords',
      'keyword',
      'tags',
      'table',
      'tablerows',
      'exampoints',
      'exampoint',
      'keypoints',
      'opinion',
      'conclusion',
      'analysis',
      ...Array.from({ length: 8 }, (_, i) => [
        `sec${i + 1}head`,
        `sec${i + 1}heading`,
        `sec${i + 1}text`,
        `sec${i + 1}body`,
        `section${i + 1}head`,
        `section${i + 1}text`,
      ]).flat(),
    ]);

    paragraphs.forEach((lineRaw) => {
      const lines = lineRaw.split('\n');
      lines.forEach((line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        if (/^[-=*_]{3,}$/.test(trimmed)) {
          flushBlock();
          return;
        }
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          const maybeKey = trimmed.slice(0, colonIdx).trim();
          const normKey = normalizeHeaderKey(maybeKey);
          if (KNOWN_KEYS.has(normKey)) {
            if (normKey === 'id' && currentObj.id) {
              flushBlock();
            }
            currentKey = normKey;
            currentObj[normKey] = trimmed.slice(colonIdx + 1).trim();
            return;
          }
        }
        if (currentKey) {
          currentObj[currentKey] = currentObj[currentKey]
            ? `${currentObj[currentKey]}\n${trimmed}`
            : trimmed;
        }
      });
    });
    flushBlock();

    if (rawBlocks.length === 0) {
      warnings.push({
        kind: 'parse_warning',
        sheetName: baseName,
        fileName,
        message: `No poster table or Key:Value blocks found in ${fileName}.`,
      });
    } else {
      rawBlocks.forEach((block, idx) => {
        const coll =
          typeof block.collection === 'string' && block.collection.trim()
            ? block.collection.trim()
            : baseName;
        skippedCount += appendValidatedRows(
          [block],
          coll,
          fileName,
          seenIds,
          posters,
          warnings,
          idx + 1
        );
      });
    }
  }

  const defaultGroupName = posters.find((p) => p.group)?.group || baseName;

  return {
    posters,
    warnings,
    defaultGroupName,
    skippedCount,
    sheetNames: [defaultGroupName],
    format: 'docx',
  };
}

export async function parsePosterFileBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  mimeType?: string
): Promise<ParsedPosterFileResult> {
  const format = detectPosterFileFormat(fileName, mimeType);
  if (format === 'docx') {
    return await parsePosterDocxBuffer(buffer, fileName);
  }
  return parsePosterSpreadsheetBuffer(buffer, fileName, format);
}

export function parsePosterJsonSafe(raw?: string): PosterEntry[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PosterEntry =>
        Boolean(item) && typeof item === 'object' && typeof item.id === 'string'
    );
  } catch {
    return [];
  }
}

export function downloadPosterExcelTemplate(): void {
  const wb = XLSX.utils.book_new();
  const sampleRow = [
    'BIMSTEC-2026-12-20',
    'বিমসটেক সম্মেলন ও বাংলাদেশের কৌশলগত অবস্থান',
    'প্রথম আলো • ২০ ডিসেম্বর ২০২৬',
    'আন্তর্জাতিক',
    'আঞ্চলিক সংযোগ ও বাণিজ্যে বিমসটেক বাংলাদেশের জন্য গুরুত্বপূর্ণ প্ল্যাটফর্ম।',
    '১৯৯৭ | প্রতিষ্ঠা',
    '৭ | সদস্য দেশ',
    '২০১৪ | ঢাকায় সচিবালয়',
    '',
    'BIMSTEC, কানেক্টিভিটি, বাণিজ্য',
    'পটভূমি',
    '১৯৯৭ সালের ব্যাংকক ঘোষণার মাধ্যমে যাত্রা শুরু।',
    'বাংলাদেশের গুরুত্ব',
    'সদর দপ্তর ঢাকায় অবস্থিত এবং বাণিজ্য ও পরিবহন খাতে নেতৃত্ব দিচ্ছে।',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    'বাংলাদেশ: বাণিজ্য ও পরিবহন ; ভারত: নিরাপত্তা ও জ্বালানি',
    'সদর দপ্তর: ঢাকা, বাংলাদেশ\nসদস্য সংখ্যা: ৭টি দেশ',
    'আঞ্চলিক সহযোগিতা বাড়াতে সচিবালয়কে আরও কার্যকর করতে হবে।',
  ];

  const ws = XLSX.utils.aoa_to_sheet([[...POSTER_TEMPLATE_HEADERS], sampleRow]);
  ws['!cols'] = POSTER_TEMPLATE_HEADERS.map((h) => ({
    wch:
      h === 'Title' || h === 'MainIdea' || h === 'Opinion' || h === 'Table' || h === 'ExamPoints'
        ? 36
        : h.endsWith('_Text')
          ? 34
          : 18,
  }));
  XLSX.utils.book_append_sheet(wb, ws, 'আন্তর্জাতিক');
  XLSX.writeFile(wb, 'Memorizer_Posters_Template.xlsx');
}
