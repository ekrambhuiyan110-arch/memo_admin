import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FolderKanban,
  Plus,
  Power,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  initializeDefaultSources,
  saveContentSources,
} from '../../services/memorizerService';
import {
  DEFAULT_CONTENT_SOURCES,
  type ContentSourcesConfig,
  type ExtraSourceCategory,
  type ExtraSourceItem,
} from '../../types/memorizer';
import {
  EXCEL_TABLE,
  EXCEL_TABLE_WRAPPER,
  EXCEL_TBODY,
  EXCEL_TD,
  EXCEL_TD_INDEX,
  EXCEL_TH,
  EXCEL_TH_INDEX,
  EXCEL_THEAD_ROW,
  EXCEL_TR,
} from '../../utils/excelStyles';
import { formatDateTime, isSafeHttpUrl } from '../../utils/firestore';
import { SECTION_THEME } from '../../utils/sectionTheme';
import { StatusBadge } from '../StatusBadge';

interface SourcesViewProps {
  loading: boolean;
  sources: ContentSourcesConfig;
  onSourcesChange: (next: ContentSourcesConfig) => void;
}

type GoogleSourceFieldKey =
  | 'coursesDriveUrl'
  | 'questionBankDriveUrl'
  | 'booksDriveUrl'
  | 'apkUploadDriveUrl'
  | 'articlesSourceUrl'
  | 'examsSourceUrl';

type OneDriveSourceFieldKey =
  | 'coursesOneDriveUrl'
  | 'questionBankOneDriveUrl'
  | 'booksOneDriveUrl'
  | 'apkUploadOneDriveUrl'
  | 'articlesOneDriveUrl'
  | 'examsOneDriveUrl';

type PrimarySourceFieldKey = GoogleSourceFieldKey | OneDriveSourceFieldKey;

const SOURCE_ROWS: {
  key: GoogleSourceFieldKey;
  oneDriveKey: OneDriveSourceFieldKey;
  title: string;
  placeholder: string;
  oneDrivePlaceholder: string;
  defaultUrl?: string;
}[] = [
  {
    key: 'coursesDriveUrl',
    oneDriveKey: 'coursesOneDriveUrl',
    title: 'Courses Folder',
    placeholder: 'https://drive.google.com/drive/folders/...',
    oneDrivePlaceholder: 'https://1drv.ms/f/... or https://onedrive.live.com/...',
    defaultUrl: DEFAULT_CONTENT_SOURCES.coursesDriveUrl,
  },
  {
    key: 'questionBankDriveUrl',
    oneDriveKey: 'questionBankOneDriveUrl',
    title: 'Question Bank Folder',
    placeholder: 'https://drive.google.com/drive/folders/...',
    oneDrivePlaceholder: 'https://1drv.ms/f/... or https://onedrive.live.com/...',
    defaultUrl: DEFAULT_CONTENT_SOURCES.questionBankDriveUrl,
  },
  {
    key: 'booksDriveUrl',
    oneDriveKey: 'booksOneDriveUrl',
    title: 'Books Folder',
    placeholder: 'https://drive.google.com/drive/folders/...',
    oneDrivePlaceholder: 'https://1drv.ms/f/... or https://onedrive.live.com/...',
    defaultUrl: DEFAULT_CONTENT_SOURCES.booksDriveUrl,
  },
  {
    key: 'apkUploadDriveUrl',
    oneDriveKey: 'apkUploadOneDriveUrl',
    title: 'APK Upload Folder',
    placeholder: 'https://drive.google.com/drive/folders/...',
    oneDrivePlaceholder: 'https://1drv.ms/f/... or https://onedrive.live.com/...',
    defaultUrl: DEFAULT_CONTENT_SOURCES.apkUploadDriveUrl,
  },
  {
    key: 'articlesSourceUrl',
    oneDriveKey: 'articlesOneDriveUrl',
    title: 'Articles Source',
    placeholder: 'https://drive.google.com/drive/folders/...',
    oneDrivePlaceholder: 'https://1drv.ms/f/... or https://onedrive.live.com/...',
  },
  {
    key: 'examsSourceUrl',
    oneDriveKey: 'examsOneDriveUrl',
    title: 'Exams Source',
    placeholder: 'https://drive.google.com/drive/folders/... or https://docs.google.com/spreadsheets/d/...',
    oneDrivePlaceholder: 'https://1drv.ms/f/... or SharePoint Excel link...',
  },
];

const EXTRA_CATEGORY_OPTIONS: { value: ExtraSourceCategory; label: string }[] = [
  { value: 'course', label: 'Course' },
  { value: 'qb', label: 'Question Bank' },
  { value: 'book', label: 'Book' },
  { value: 'article', label: 'Article' },
  { value: 'exam', label: 'Exam' },
];

export function SourcesView({ loading, sources, onSourcesChange }: SourcesViewProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [form, setForm] = useState<ContentSourcesConfig>(sources);
  const [dirty, setDirty] = useState(false);
  const [cachedPrimaryUrls, setCachedPrimaryUrls] = useState<
    Partial<Record<PrimarySourceFieldKey, string>>
  >({});
  const [saving, setSaving] = useState(false);
  const [initializing, setInitializing] = useState(false);

  useEffect(() => {
    if (!dirty) {
      setForm(sources);
    }
  }, [sources, dirty]);

  const updatePrimaryUrl = (key: PrimarySourceFieldKey, value: string) => {
    setDirty(true);
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleTogglePrimaryActive = (key: PrimarySourceFieldKey, defaultUrl?: string) => {
    const current = form[key].trim();
    setDirty(true);
    if (current) {
      setCachedPrimaryUrls((prev) => ({ ...prev, [key]: current }));
      setForm((prev) => ({ ...prev, [key]: '' }));
    } else {
      const restored = cachedPrimaryUrls[key] || defaultUrl || '';
      setForm((prev) => ({ ...prev, [key]: restored }));
    }
  };

  const handleAddExtraSource = () => {
    const nextItem: ExtraSourceItem = {
      id: `src_${Date.now().toString(36)}`,
      category: 'course',
      label: '',
      url: '',
      isActive: true,
    };
    setDirty(true);
    setForm((prev) => ({
      ...prev,
      extraSources: [...prev.extraSources, nextItem],
    }));
  };

  const handleUpdateExtraSource = (
    id: string,
    patch: Partial<Omit<ExtraSourceItem, 'id'>>
  ) => {
    setDirty(true);
    setForm((prev) => ({
      ...prev,
      extraSources: prev.extraSources.map((item) =>
        item.id === id ? { ...item, ...patch } : item
      ),
    }));
  };

  const handleRemoveExtraSource = (id: string) => {
    setDirty(true);
    setForm((prev) => ({
      ...prev,
      extraSources: prev.extraSources.filter((item) => item.id !== id),
    }));
  };

  const handleInitializeDefaults = async () => {
    if (!user?.uid) return;
    setInitializing(true);
    try {
      const initialized = await initializeDefaultSources(user.uid, false);
      setDirty(false);
      setForm(initialized);
      onSourcesChange(initialized);
      showToast(
        'Missing default links filled',
        'success',
        `appConfig/sources · v${initialized.catalogVersion}`
      );
    } catch (err) {
      showToast('Initialization failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setInitializing(false);
    }
  };

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.uid) return;

    for (const row of SOURCE_ROWS) {
      const googleVal = form[row.key].trim();
      if (googleVal && !isSafeHttpUrl(googleVal)) {
        showToast(
          `Invalid Google Drive URL for ${row.title}`,
          'error',
          'Must start with https:// or http://'
        );
        return;
      }
      const oneDriveVal = form[row.oneDriveKey].trim();
      if (oneDriveVal && !isSafeHttpUrl(oneDriveVal)) {
        showToast(
          `Invalid OneDrive URL for ${row.title}`,
          'error',
          'Must start with https:// or http://'
        );
        return;
      }
    }

    for (const extra of form.extraSources) {
      if (!extra.label.trim()) {
        showToast('Extra source label required', 'error');
        return;
      }
      if (!extra.url.trim() || !isSafeHttpUrl(extra.url)) {
        showToast(`Invalid URL for "${extra.label || 'Extra Source'}"`, 'error');
        return;
      }
    }

    setSaving(true);
    try {
      const nextVersion = await saveContentSources(form, user.uid);
      const updated: ContentSourcesConfig = {
        ...form,
        catalogVersion: nextVersion,
        existsInFirestore: true,
        updatedBy: user.uid,
        updatedAt: Date.now(),
      };
      setDirty(false);
      setForm(updated);
      onSourcesChange(updated);
      showToast('Drive & OneDrive sources saved', 'success', `Catalog v${nextVersion}`);
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSaveAll} className="space-y-3.5">
      {!loading && sources.existsInFirestore === false && (
        <div className="flex items-center justify-between gap-2.5 rounded-xl border border-cyan-200 bg-cyan-50/70 px-4 py-3 dark:border-cyan-900/70 dark:bg-cyan-950/40">
          <p className="text-xs font-medium text-cyan-950 dark:text-cyan-200">
            Default sources not initialized yet.
          </p>
          <button
            type="button"
            disabled={initializing}
            onClick={handleInitializeDefaults}
            aria-label="Initialize Default Links"
            data-tip={initializing ? 'Initializing...' : 'Initialize Default Links'}
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg disabled:opacity-60 ${SECTION_THEME.sources.solidBtn}`}
          >
            <Sparkles className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Compact Action Bar */}
      <div className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200/85 bg-white px-4 py-3 dark:border-slate-800 dark:bg-[#11141B]">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className={`inline-flex h-7 w-7 items-center justify-center rounded-lg ${SECTION_THEME.sources.iconChip}`}>
            <FolderKanban className="h-3.5 w-3.5" />
          </span>
          <h2 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
            Cloud Sources (Drive &amp; OneDrive)
          </h2>
          <span className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-700 tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            v{form.catalogVersion}
          </span>
          {sources.updatedAt ? (
            <span className="text-[11px] text-slate-400 tabular-nums dark:text-slate-500">
              {formatDateTime(sources.updatedAt)}
            </span>
          ) : null}
          {dirty && (
            <span className="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300">
              Unsaved
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={initializing || saving || loading}
            onClick={handleInitializeDefaults}
            aria-label="Fill Defaults"
            data-tip="Fill Defaults"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <button
            type="submit"
            disabled={saving || loading}
            aria-label="Save & Publish"
            data-tip={saving ? 'Saving...' : 'Save & Publish'}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:opacity-60 ${SECTION_THEME.sources.solidBtn}`}
          >
            <Save className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Primary Cloud Sources Table */}
      <div className={EXCEL_TABLE_WRAPPER}>
        <div className="overflow-x-auto">
          <table className={EXCEL_TABLE}>
            <thead>
              <tr className={EXCEL_THEAD_ROW}>
                <th className={EXCEL_TH_INDEX}>#</th>
                <th className={EXCEL_TH}>Source</th>
                <th className={`${EXCEL_TH} min-w-[260px]`}>Google Drive URL</th>
                <th className={`${EXCEL_TH} min-w-[260px]`}>Microsoft OneDrive URL</th>
                <th className={EXCEL_TH}>Status</th>
                <th className={`${EXCEL_TH} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody className={EXCEL_TBODY}>
              {SOURCE_ROWS.map((row, idx) => {
                const googleVal = form[row.key];
                const oneDriveVal = form[row.oneDriveKey];
                const hasGoogle = googleVal.trim().length > 0;
                const hasOneDrive = oneDriveVal.trim().length > 0;
                const isActive = hasGoogle || hasOneDrive;
                const isValidGoogle = hasGoogle && isSafeHttpUrl(googleVal);
                const isValidOneDrive = hasOneDrive && isSafeHttpUrl(oneDriveVal);

                return (
                  <tr key={row.key} className={EXCEL_TR}>
                    <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                    <td
                      className={`${EXCEL_TD} font-medium text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
                    >
                      <p>{row.title}</p>
                      <p className="text-[10px] font-normal text-zinc-400 dark:text-zinc-500">
                        {row.key}
                      </p>
                    </td>
                    <td className={EXCEL_TD}>
                      <input
                        type="url"
                        value={googleVal}
                        onChange={(e) => updatePrimaryUrl(row.key, e.target.value)}
                        placeholder={row.placeholder}
                        className="w-full rounded border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                      />
                    </td>
                    <td className={EXCEL_TD}>
                      <input
                        type="url"
                        value={oneDriveVal}
                        onChange={(e) => updatePrimaryUrl(row.oneDriveKey, e.target.value)}
                        placeholder={row.oneDrivePlaceholder}
                        className="w-full rounded border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-900 focus:border-sky-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                      />
                    </td>
                    <td className={`${EXCEL_TD} whitespace-nowrap`}>
                      <StatusBadge
                        tone={isActive ? 'published' : 'archive'}
                        label={
                          hasGoogle && hasOneDrive
                            ? 'Drive + OneDrive'
                            : hasOneDrive
                              ? 'OneDrive'
                              : hasGoogle
                                ? 'Drive'
                                : 'Inactive'
                        }
                      />
                    </td>
                    <td className={`${EXCEL_TD} text-right whitespace-nowrap`}>
                      <div className="inline-flex items-center justify-end gap-1">
                        {row.defaultUrl && googleVal !== row.defaultUrl && (
                          <button
                            type="button"
                            onClick={() => updatePrimaryUrl(row.key, row.defaultUrl!)}
                            aria-label="Use Default Google Drive URL"
                            data-tip="Use Default Drive URL"
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:text-indigo-300"
                          >
                            <RotateCcw className="h-3 w-3" />
                          </button>
                        )}
                        {(hasGoogle || cachedPrimaryUrls[row.key] || row.defaultUrl) && (
                          <button
                            type="button"
                            onClick={() => handleTogglePrimaryActive(row.key, row.defaultUrl)}
                            aria-label={hasGoogle ? 'Disable Google Drive' : 'Enable Google Drive'}
                            data-tip={hasGoogle ? 'Disable Google Drive' : 'Enable Google Drive'}
                            className={`inline-flex h-6 w-6 items-center justify-center rounded border ${
                              hasGoogle
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                                : 'border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-700'
                            }`}
                          >
                            <Power className="h-3 w-3" />
                          </button>
                        )}
                        {isValidGoogle && (
                          <a
                            href={googleVal.trim()}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="Open Google Drive Link"
                            data-tip="Open Google Drive"
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:border-indigo-500 dark:hover:text-indigo-300"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {(hasOneDrive || cachedPrimaryUrls[row.oneDriveKey]) && (
                          <button
                            type="button"
                            onClick={() => handleTogglePrimaryActive(row.oneDriveKey)}
                            aria-label={hasOneDrive ? 'Disable OneDrive' : 'Enable OneDrive'}
                            data-tip={hasOneDrive ? 'Disable OneDrive' : 'Enable OneDrive'}
                            className={`inline-flex h-6 w-6 items-center justify-center rounded border ${
                              hasOneDrive
                                ? 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300'
                                : 'border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-700'
                            }`}
                          >
                            <Power className="h-3 w-3" />
                          </button>
                        )}
                        {isValidOneDrive && (
                          <a
                            href={oneDriveVal.trim()}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="Open OneDrive Link"
                            data-tip="Open Microsoft OneDrive"
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Extra Source Links Table */}
      <section className={EXCEL_TABLE_WRAPPER}>
        <div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50/70 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/50">
          <h3 className="font-display text-xs font-semibold text-slate-800 dark:text-slate-200">
            Extra Source Links ({form.extraSources.length})
          </h3>
          <button
            type="button"
            onClick={handleAddExtraSource}
            aria-label="Add Source"
            data-tip="Add Source"
            className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${SECTION_THEME.sources.softBtn}`}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {form.extraSources.length === 0 ? (
          <p className="py-5 text-center text-xs text-zinc-500 dark:text-zinc-400">
            No extra source links.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className={EXCEL_TABLE}>
              <thead>
                <tr className={EXCEL_THEAD_ROW}>
                  <th className={EXCEL_TH_INDEX}>#</th>
                  <th className={EXCEL_TH}>Category</th>
                  <th className={EXCEL_TH}>Label</th>
                  <th className={`${EXCEL_TH} min-w-[260px]`}>Drive / OneDrive / Sheet URL</th>
                  <th className={EXCEL_TH}>Status</th>
                  <th className={`${EXCEL_TH} text-right`}>Actions</th>
                </tr>
              </thead>
              <tbody className={EXCEL_TBODY}>
                {form.extraSources.map((extra, idx) => {
                  const validExtraUrl = extra.url.trim() && isSafeHttpUrl(extra.url);
                  return (
                    <tr key={extra.id} className={EXCEL_TR}>
                      <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                      <td className={EXCEL_TD}>
                        <select
                          value={extra.category}
                          onChange={(e) =>
                            handleUpdateExtraSource(extra.id, {
                              category: e.target.value as ExtraSourceCategory,
                            })
                          }
                          className="w-full rounded border border-zinc-200 bg-white px-2 py-1 text-xs font-medium text-zinc-800 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                        >
                          {EXTRA_CATEGORY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className={EXCEL_TD}>
                        <input
                          type="text"
                          value={extra.label}
                          onChange={(e) =>
                            handleUpdateExtraSource(extra.id, { label: e.target.value })
                          }
                          placeholder="Label"
                          className="w-full rounded border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                        />
                      </td>
                      <td className={EXCEL_TD}>
                        <input
                          type="url"
                          value={extra.url}
                          onChange={(e) =>
                            handleUpdateExtraSource(extra.id, { url: e.target.value })
                          }
                          placeholder="https://drive.google.com/... or https://1drv.ms/..."
                          className="w-full rounded border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                        />
                      </td>
                      <td className={`${EXCEL_TD} whitespace-nowrap`}>
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateExtraSource(extra.id, { isActive: !extra.isActive })
                          }
                          aria-label={extra.isActive ? 'Disable Source' : 'Enable Source'}
                          data-tip={extra.isActive ? 'Active (Click to Disable)' : 'Inactive (Click to Enable)'}
                          className={`inline-flex h-6 w-6 items-center justify-center rounded border ${
                            extra.isActive
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : 'border-zinc-200 bg-white text-zinc-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-500'
                          }`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                      <td className={`${EXCEL_TD} text-right whitespace-nowrap`}>
                        <div className="inline-flex items-center justify-end gap-1">
                          {validExtraUrl && (
                            <a
                              href={extra.url.trim()}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label="Open Source Link"
                              data-tip="Open Source Link"
                              className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:text-indigo-300"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveExtraSource(extra.id)}
                            aria-label="Remove extra source"
                            data-tip="Remove Source"
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-500 dark:hover:border-red-900 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </form>
  );
}
