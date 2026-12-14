import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Download,
  ExternalLink,
  FileSpreadsheet,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { downloadDriveWorkbookBuffer, DriveAuthError } from '../services/driveService';
import type { ContentCatalogItem, ExamCourseCatalogItem } from '../types/memorizer';
import { isSafeHttpUrl } from '../utils/firestore';

interface ExcelSheetPreviewModalProps {
  target: ContentCatalogItem | ExamCourseCatalogItem | null;
  onClose: () => void;
}

export function ExcelSheetPreviewModal({ target, onClose }: ExcelSheetPreviewModalProps) {
  const { driveAccessToken, clearDriveToken } = useAuth();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [activeSheet, setActiveSheet] = useState<string>('');
  const [sheetData, setSheetData] = useState<Record<string, unknown>[]>([]);
  const [filterQuery, setFilterQuery] = useState<string>('');
  const [workbookBuffer, setWorkbookBuffer] = useState<ArrayBuffer | null>(null);

  const title = target ? ((target as any).title || (target as any).courseId || '') : '';
  const sourceUrl = target ? target.sourceUrl : '';
  const driveFileId = target ? (target as any).driveFileId : undefined;
  const downloadUrl = target ? (target as any).downloadUrl : undefined;
  const oneDriveShareUrl = target ? (target as any).oneDriveShareUrl : undefined;
  const oneDriveItemId = target ? (target as any).oneDriveItemId : undefined;
  const oneDriveDriveId = target ? (target as any).oneDriveDriveId : undefined;
  const fileName = target ? (target as any).fileName : undefined;

  useEffect(() => {
    if (!target || !sourceUrl.trim()) return;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setError(null);
      setSheetNames([]);
      setSheetData([]);
      setActiveSheet('');
      setFilterQuery('');

      try {
        const buffer = await downloadDriveWorkbookBuffer(
          driveFileId || sourceUrl,
          undefined,
          driveAccessToken,
          oneDriveShareUrl || oneDriveItemId || downloadUrl
            ? {
                shareUrl: oneDriveShareUrl || sourceUrl,
                itemId: oneDriveItemId,
                driveId: oneDriveDriveId,
                downloadUrl,
                fileName,
              }
            : undefined
        );
        if (cancelled) return;
        setWorkbookBuffer(buffer);

        const workbook = XLSX.read(buffer, { type: 'array' });
        const names = workbook.SheetNames || [];
        if (names.length === 0) {
          throw new Error('Workbook contains no sheets.');
        }
        setSheetNames(names);
        const firstSheet = names[0];
        setActiveSheet(firstSheet);

        const ws = workbook.Sheets[firstSheet];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
        setSheetData(rows);
      } catch (err) {
        if (!cancelled) {
          if (err instanceof DriveAuthError) {
            clearDriveToken();
          }
          setError(err instanceof Error ? err.message : 'Failed to parse workbook.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [
    target,
    sourceUrl,
    driveFileId,
    downloadUrl,
    oneDriveShareUrl,
    oneDriveItemId,
    oneDriveDriveId,
    fileName,
    driveAccessToken,
    clearDriveToken,
  ]);

  const handleSelectSheet = (sheetName: string) => {
    if (!workbookBuffer) return;
    setActiveSheet(sheetName);
    setFilterQuery('');
    try {
      const workbook = XLSX.read(workbookBuffer, { type: 'array' });
      const ws = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
      setSheetData(rows);
    } catch (err) {
      showToast('Error switching sheet', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDownloadCopyXlsx = () => {
    if (!workbookBuffer) return;
    try {
      const blob = new Blob([workbookBuffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${title.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'exported_data'}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('Excel workbook downloaded', 'success');
    } catch {
      showToast('Download failed', 'error');
    }
  };

  if (!target) return null;

  const columns = sheetData.length > 0 ? Object.keys(sheetData[0]) : [];
  const filteredRows = sheetData.filter((row) => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return true;
    return Object.values(row).some((val) =>
      String(val ?? '')
        .toLowerCase()
        .includes(q)
    );
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 p-3 sm:p-5 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        {/* Modal Header */}
        <div className="flex flex-col gap-2.5 border-b border-zinc-200 bg-zinc-50/80 px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-950/60">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Spreadsheet Preview</span>
            </div>
            <h3 className="mt-0.5 truncate font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {title}
            </h3>
            <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
              {sourceUrl || 'Local or Drive source'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {sourceUrl.trim() && isSafeHttpUrl(sourceUrl) && (
              <a
                href={sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-tip="Open in Drive"
                aria-label="Open in Google Drive"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-indigo-500 dark:hover:text-indigo-300"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            {workbookBuffer && (
              <button
                type="button"
                onClick={handleDownloadCopyXlsx}
                data-tip="Download .xlsx"
                aria-label="Download .xlsx"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-indigo-500 dark:hover:text-indigo-300"
              >
                <Download className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              data-tip="Close"
              className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              aria-label="Close preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Sheet Tabs & Search Bar */}
        {!loading && !error && sheetNames.length > 0 && (
          <div className="flex flex-col gap-2.5 border-b border-zinc-200 bg-white px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex flex-wrap items-center gap-1 overflow-x-auto">
              <span className="mr-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                Sheets:
              </span>
              {sheetNames.map((name) => {
                const active = activeSheet === name;
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => handleSelectSheet(name)}
                    className={`h-7 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-indigo-600 text-white'
                        : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700'
                    }`}
                  >
                    {name}
                  </button>
                );
              })}
            </div>

            <div className="relative sm:max-w-xs w-full">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                type="search"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder="Search rows..."
                className="h-8 w-full rounded-md border border-zinc-200 bg-zinc-50 pl-8 pr-2.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:bg-zinc-950"
              />
            </div>
          </div>
        )}

        {/* Main Content Area: Excel Grid Table */}
        <div className="flex-1 overflow-auto bg-zinc-50/50 p-4 dark:bg-zinc-950/60">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                <div>
                  <p className="font-semibold">Unable to preview spreadsheet</p>
                  <p className="mt-1">{error}</p>
                  <p className="mt-1 opacity-90">
                    Ensure the file is shared as <strong>Anyone with the link can view</strong> in
                    Google Drive or Microsoft OneDrive.
                  </p>
                </div>
              </div>
            </div>
          )}

          {loading && (
            <div className="space-y-2.5 py-12 text-center">
              <RefreshCw className="mx-auto h-6 w-6 animate-spin text-indigo-600 dark:text-indigo-400" />
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Downloading &amp; parsing workbook...
              </p>
            </div>
          )}

          {!loading && !error && sheetData.length === 0 && (
            <div className="rounded-lg border border-zinc-200 bg-white p-10 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
              This sheet is empty or contains no tabular rows.
            </div>
          )}

          {!loading && !error && sheetData.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left font-sans text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200 bg-zinc-100/80 text-zinc-700 font-medium dark:border-zinc-800 dark:bg-zinc-950/70 dark:text-zinc-300">
                      <th className="w-10 border-r border-zinc-200 bg-zinc-200/50 px-2.5 py-1.5 text-center text-[11px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500">
                        #
                      </th>
                      {columns.map((col) => (
                        <th
                          key={col}
                          className="border-r border-zinc-200 px-3 py-1.5 text-[11px] font-semibold text-zinc-800 whitespace-nowrap dark:border-zinc-800 dark:text-zinc-200"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/80 dark:divide-zinc-800">
                    {filteredRows.map((row, idx) => (
                      <tr
                        key={idx}
                        className="transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800/45"
                      >
                        <td className="border-r border-zinc-200/80 bg-zinc-50/70 px-2.5 py-1.5 text-center text-[11px] text-zinc-400 tabular-nums dark:border-zinc-800 dark:bg-zinc-950/40 dark:text-zinc-500">
                          {idx + 1}
                        </td>
                        {columns.map((col) => {
                          const val = row[col];
                          const strVal = val !== undefined && val !== null ? String(val) : '';
                          return (
                            <td
                              key={col}
                              className="border-r border-zinc-200/80 px-3 py-1.5 text-zinc-800 max-w-xs truncate dark:border-zinc-800 dark:text-zinc-200"
                              title={strVal}
                            >
                              {strVal}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between border-t border-zinc-200 bg-white px-4 py-2.5 text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
          <p className="text-[11px] tabular-nums">
            Showing {filteredRows.length} of {sheetData.length} row(s){' '}
            {activeSheet ? `(${activeSheet})` : ''}
          </p>
          <button
            type="button"
            onClick={onClose}
            data-tip="Close"
            aria-label="Close preview"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
