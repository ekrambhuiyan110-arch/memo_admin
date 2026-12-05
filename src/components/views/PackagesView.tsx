import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  Eye,
  Image as ImageIcon,
  Layers,
  Package,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { extractDriveFileId } from '../../services/driveService';
import {
  deletePackageItem,
  savePackageItem,
  togglePackageActive,
  updatePackageDisplayOrder,
} from '../../services/memorizerService';
import {
  PACKAGE_FEATURE_OPTIONS,
  PACKAGE_ROUTE_OPTIONS,
  type PackageBannerMode,
  type PackageItem,
  type PackageTargetRoute,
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
import { formatRelativeTime, isSafeHttpUrl, sanitizeDocId } from '../../utils/firestore';
import { ConfirmDialog } from '../ConfirmDialog';
import { StatusBadge } from '../StatusBadge';

interface PackagesViewProps {
  loading: boolean;
  packages: PackageItem[];
  onPackagesChange: (next: PackageItem[]) => void;
}

type StatusFilter = 'all' | 'active' | 'hidden';
type ModeFilter = 'all' | PackageBannerMode;

const ACCENT_COLOR_PRESETS = [
  '#4F46E5',
  '#059669',
  '#D97706',
  '#DC2626',
  '#0284C7',
  '#7C3AED',
];

function slugifyPackageId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0980-\u09FF]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 64) || `pkg_${Date.now().toString(36)}`;
}

function resolvePreviewImageUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.includes('drive.google.com')) {
    const fileId = extractDriveFileId(trimmed);
    if (fileId) {
      return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1200`;
    }
  }
  return trimmed;
}

function formatPreviewPrice(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return /^\d+(?:\.\d+)?$/.test(trimmed) ? `৳${trimmed}` : trimmed;
}

function buildEmptyPackageForm(nextOrder: number): Omit<PackageItem, 'updatedAt' | 'updatedBy'> {
  return {
    id: '',
    bannerMode: 'template',
    title: '',
    subtitle: '',
    badgeText: 'BEST VALUE',
    features: ['Courses', 'Question Bank', 'Exams', 'eBooks', 'Articles'],
    includeCourses: true,
    includeQb: true,
    includeExams: true,
    includeBooks: true,
    includeArticles: true,
    priceText: '৳499',
    originalPriceText: '৳999',
    accentColorHex: '#4F46E5',
    ctaLabel: 'Enroll Now',
    description: '',
    imageUrl: '',
    targetRoute: 'courses',
    actionUrl: '',
    displayOrder: nextOrder,
    isActive: true,
  };
}

export function PackagesView({ loading, packages, onPackagesChange }: PackagesViewProps) {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [idTouched, setIdTouched] = useState(false);
  const [customFeatureInput, setCustomFeatureInput] = useState('');
  const [previewTab, setPreviewTab] = useState<'card' | 'dialog'>('card');
  const [previewImageFailed, setPreviewImageFailed] = useState(false);

  const [form, setForm] = useState<Omit<PackageItem, 'updatedAt' | 'updatedBy'>>(() =>
    buildEmptyPackageForm(1)
  );
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deletingPkg, setDeletingPkg] = useState<PackageItem | null>(null);
  const [quickPreviewPkg, setQuickPreviewPkg] = useState<PackageItem | null>(null);

  const sortedPackages = useMemo(
    () =>
      [...packages].sort(
        (a, b) => a.displayOrder - b.displayOrder || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)
      ),
    [packages]
  );

  const counts = useMemo(
    () => ({
      all: sortedPackages.length,
      active: sortedPackages.filter((p) => p.isActive).length,
      hidden: sortedPackages.filter((p) => !p.isActive).length,
    }),
    [sortedPackages]
  );

  const filteredPackages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedPackages.filter((pkg) => {
      if (statusFilter === 'active' && !pkg.isActive) return false;
      if (statusFilter === 'hidden' && pkg.isActive) return false;
      if (modeFilter !== 'all' && pkg.bannerMode !== modeFilter) return false;
      if (!q) return true;
      return (
        pkg.title.toLowerCase().includes(q) ||
        pkg.subtitle.toLowerCase().includes(q) ||
        pkg.badgeText.toLowerCase().includes(q) ||
        pkg.id.toLowerCase().includes(q) ||
        pkg.targetRoute.toLowerCase().includes(q) ||
        pkg.features.some((f) => f.toLowerCase().includes(q))
      );
    });
  }, [sortedPackages, statusFilter, modeFilter, searchQuery]);

  const openCreateModal = () => {
    const maxOrder = sortedPackages.reduce((max, p) => Math.max(max, p.displayOrder), 0);
    setEditingId(null);
    setIdTouched(false);
    setCustomFeatureInput('');
    setPreviewTab('card');
    setPreviewImageFailed(false);
    setForm(buildEmptyPackageForm(maxOrder + 1));
    setModalOpen(true);
  };

  const openEditModal = (pkg: PackageItem) => {
    setEditingId(pkg.id);
    setIdTouched(true);
    setCustomFeatureInput('');
    setPreviewTab('card');
    setPreviewImageFailed(false);
    setForm({
      id: pkg.id,
      bannerMode: pkg.bannerMode,
      title: pkg.title,
      subtitle: pkg.subtitle,
      badgeText: pkg.badgeText,
      features: [...pkg.features],
      includeCourses: pkg.includeCourses,
      includeQb: pkg.includeQb,
      includeExams: pkg.includeExams,
      includeBooks: pkg.includeBooks,
      includeArticles: pkg.includeArticles,
      priceText: pkg.priceText,
      originalPriceText: pkg.originalPriceText,
      accentColorHex: pkg.accentColorHex || '#4F46E5',
      ctaLabel: pkg.ctaLabel || 'Enroll Now',
      description: pkg.description,
      imageUrl: pkg.imageUrl,
      targetRoute: pkg.targetRoute,
      actionUrl: pkg.actionUrl,
      displayOrder: pkg.displayOrder,
      isActive: pkg.isActive,
    });
    setModalOpen(true);
  };

  const handleDuplicate = (pkg: PackageItem) => {
    const maxOrder = sortedPackages.reduce((max, p) => Math.max(max, p.displayOrder), 0);
    setEditingId(null);
    setIdTouched(true);
    setCustomFeatureInput('');
    setPreviewTab('card');
    setPreviewImageFailed(false);
    setForm({
      ...pkg,
      id: sanitizeDocId(`${pkg.id}_copy`),
      title: pkg.title ? `${pkg.title} (Copy)` : '',
      displayOrder: maxOrder + 1,
      isActive: false,
    });
    setModalOpen(true);
  };

  const handleToggleStandardFeature = (
    key: (typeof PACKAGE_FEATURE_OPTIONS)[number]['key'],
    label: string
  ) => {
    setForm((prev) => {
      const nextChecked = !prev[key];
      const hasLabel = prev.features.includes(label);
      const nextFeatures = nextChecked
        ? hasLabel
          ? prev.features
          : [...prev.features, label]
        : prev.features.filter((f) => f !== label);
      return {
        ...prev,
        [key]: nextChecked,
        features: nextFeatures,
      };
    });
  };

  const handleAddCustomFeature = () => {
    const trimmed = customFeatureInput.trim();
    if (!trimmed) return;
    setForm((prev) => ({
      ...prev,
      features: prev.features.includes(trimmed) ? prev.features : [...prev.features, trimmed],
    }));
    setCustomFeatureInput('');
  };

  const handleRemoveFeatureTag = (label: string) => {
    setForm((prev) => {
      const matchedOpt = PACKAGE_FEATURE_OPTIONS.find((opt) => opt.label === label);
      return {
        ...prev,
        ...(matchedOpt ? { [matchedOpt.key]: false } : {}),
        features: prev.features.filter((f) => f !== label),
      };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email) return;

    const finalId = sanitizeDocId(form.id || slugifyPackageId(form.title || 'package'));
    if (!finalId) {
      showToast('Package ID required', 'error');
      return;
    }

    if (form.bannerMode === 'template' && !form.title.trim()) {
      showToast('Package title required', 'error', 'Enter a title for template banner mode.');
      return;
    }

    if (form.bannerMode === 'image') {
      if (!form.imageUrl.trim()) {
        showToast('Banner image URL required', 'error', 'Provide an HTTPS or Google Drive image link.');
        return;
      }
      if (!isSafeHttpUrl(form.imageUrl)) {
        showToast('Invalid image URL', 'error', 'Image URL must start with https:// or http://.');
        return;
      }
    }

    if (form.actionUrl.trim() && !isSafeHttpUrl(form.actionUrl)) {
      showToast('Invalid action URL', 'error', 'Action URL must start with https:// or http://.');
      return;
    }

    setSaving(true);
    try {
      const saved = await savePackageItem({ ...form, id: finalId }, user.email);
      const exists = packages.some((p) => p.id === saved.id);
      const nextList = exists
        ? packages.map((p) => (p.id === saved.id ? saved : p))
        : [...packages, saved];
      onPackagesChange(
        nextList.sort((a, b) => a.displayOrder - b.displayOrder || b.updatedAt - a.updatedAt)
      );
      showToast(
        exists ? 'Package updated in Firestore' : 'Package published to Firestore',
        'success',
        `/packages/${saved.id}`
      );
      setModalOpen(false);
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (pkg: PackageItem) => {
    if (!user?.email) return;
    const nextActive = !pkg.isActive;
    setBusyId(pkg.id);
    try {
      const updatedAt = await togglePackageActive(pkg.id, nextActive, user.email);
      onPackagesChange(
        packages.map((p) =>
          p.id === pkg.id ? { ...p, isActive: nextActive, updatedAt, updatedBy: user.email! } : p
        )
      );
      showToast(nextActive ? 'Package activated' : 'Package hidden', 'success', pkg.title || pkg.id);
    } catch (err) {
      showToast('Status update failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleStepOrder = async (pkg: PackageItem, delta: number) => {
    if (!user?.email) return;
    const nextOrder = Math.max(1, pkg.displayOrder + delta);
    if (nextOrder === pkg.displayOrder) return;
    setBusyId(pkg.id);
    try {
      const updatedAt = await updatePackageDisplayOrder(pkg.id, nextOrder, user.email);
      onPackagesChange(
        packages.map((p) =>
          p.id === pkg.id ? { ...p, displayOrder: nextOrder, updatedAt, updatedBy: user.email! } : p
        )
      );
    } catch (err) {
      showToast('Order update failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingPkg) return;
    setBusyId(deletingPkg.id);
    try {
      await deletePackageItem(deletingPkg.id);
      onPackagesChange(packages.filter((p) => p.id !== deletingPkg.id));
      showToast('Package deleted', 'success', deletingPkg.title || deletingPkg.id);
      setDeletingPkg(null);
    } catch (err) {
      showToast('Delete failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      showToast('Package ID copied', 'success', id);
    } catch {
      showToast('Copy failed', 'error');
    }
  };

  const resolvedFormImage = resolvePreviewImageUrl(form.imageUrl);
  const safeAccent = /^#[0-9a-fA-F]{6}$/.test(form.accentColorHex.trim())
    ? form.accentColorHex.trim()
    : '#4F46E5';

  return (
    <div className="space-y-3.5">
      {/* Compact Header Card */}
      <div className="flex flex-col gap-2.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              App Packages &amp; Promotional Banners
            </h2>
            <span className="font-mono text-[11px] text-zinc-500 tabular-nums dark:text-zinc-400">
              {counts.active} active · {counts.hidden} hidden
            </span>
          </div>
          <p className="mt-0.5 truncate font-mono text-[11px] text-zinc-400 dark:text-zinc-500">
            Firestore: /packages/{'{packageId}'} · Auto-synced to Android home feed
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white transition-colors hover:bg-indigo-700 whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5" />
          New Package
        </button>
      </div>

      {/* Filters & Search Bar */}
      <div className="flex flex-col gap-2.5 rounded-lg border border-zinc-200 bg-white p-3 lg:flex-row lg:items-center lg:justify-between dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:flex-1">
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search packages, badges, routes..."
              className="h-8 w-full rounded-md border border-zinc-200 bg-zinc-50 pl-8 pr-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
          </div>

          <select
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value as ModeFilter)}
            aria-label="Filter by banner mode"
            className="h-8 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-xs font-medium text-zinc-800 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
          >
            <option value="all">All Banner Modes</option>
            <option value="template">Template Card</option>
            <option value="image">Image Banner</option>
          </select>
        </div>

        <div className="flex items-center gap-0.5 self-start rounded-md bg-zinc-100 p-0.5 lg:self-auto dark:bg-zinc-950">
          {(
            [
              { id: 'all', label: `All (${counts.all})` },
              { id: 'active', label: `Active (${counts.active})` },
              { id: 'hidden', label: `Hidden (${counts.hidden})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`h-7 rounded px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                statusFilter === tab.id
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Packages Table */}
      <div className={EXCEL_TABLE_WRAPPER}>
        {loading ? (
          <div className="space-y-2 p-3.5">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="h-10 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800"
              />
            ))}
          </div>
        ) : filteredPackages.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2.5 p-10 text-center">
            <Package className="h-7 w-7 text-zinc-300 dark:text-zinc-600" />
            <div className="space-y-1">
              <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                No packages found
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Create an auto-template bundle or image banner to advertise courses, eBooks, and exams in the app.
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-1 inline-flex h-8 items-center gap-1.5 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Create First Package
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className={EXCEL_TABLE}>
              <thead>
                <tr className={EXCEL_THEAD_ROW}>
                  <th className={EXCEL_TH_INDEX}>Order</th>
                  <th className={EXCEL_TH}>Package &amp; Mode</th>
                  <th className={EXCEL_TH}>Features / Route</th>
                  <th className={EXCEL_TH}>Price</th>
                  <th className={EXCEL_TH}>Status</th>
                  <th className={EXCEL_TH}>Updated</th>
                  <th className={`${EXCEL_TH} text-right`}>Actions</th>
                </tr>
              </thead>
              <tbody className={EXCEL_TBODY}>
                {filteredPackages.map((pkg) => {
                  const isBusy = busyId === pkg.id;
                  const imgPreview = resolvePreviewImageUrl(pkg.imageUrl);
                  return (
                    <tr key={pkg.id} className={EXCEL_TR}>
                      <td className={`${EXCEL_TD_INDEX} whitespace-nowrap`}>
                        <div className="inline-flex items-center gap-1">
                          <span className="min-w-[1.25rem] text-center font-mono text-xs font-semibold tabular-nums">
                            {pkg.displayOrder}
                          </span>
                          <div className="flex flex-col">
                            <button
                              type="button"
                              disabled={isBusy || pkg.displayOrder <= 1}
                              onClick={() => handleStepOrder(pkg, -1)}
                              className="rounded p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-800 disabled:opacity-30 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                              title="Move up (lower displayOrder)"
                              aria-label={`Move ${pkg.title || pkg.id} up`}
                            >
                              <ArrowUp className="h-2.5 w-2.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleStepOrder(pkg, 1)}
                              className="rounded p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-800 disabled:opacity-30 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                              title="Move down (higher displayOrder)"
                              aria-label={`Move ${pkg.title || pkg.id} down`}
                            >
                              <ArrowDown className="h-2.5 w-2.5" />
                            </button>
                          </div>
                        </div>
                      </td>

                      <td className={EXCEL_TD}>
                        <div className="flex items-center gap-2.5">
                          {pkg.bannerMode === 'image' && imgPreview ? (
                            <img
                              src={imgPreview}
                              alt={pkg.title || pkg.id}
                              referrerPolicy="no-referrer"
                              className="h-9 w-14 shrink-0 rounded border border-zinc-200 bg-zinc-100 object-cover dark:border-zinc-700 dark:bg-zinc-800"
                            />
                          ) : (
                            <div
                              className="flex h-9 w-11 shrink-0 items-center justify-center rounded border border-zinc-200/70 text-white dark:border-zinc-700"
                              style={{ backgroundColor: pkg.accentColorHex || '#4F46E5' }}
                            >
                              {pkg.bannerMode === 'image' ? (
                                <ImageIcon className="h-4 w-4" />
                              ) : (
                                <Sparkles className="h-4 w-4" />
                              )}
                            </div>
                          )}

                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditModal(pkg)}
                                className="truncate font-medium text-zinc-900 hover:text-indigo-600 dark:text-zinc-100 dark:hover:text-indigo-400"
                              >
                                {pkg.title || (pkg.bannerMode === 'image' ? 'Image Banner' : pkg.id)}
                              </button>
                              {pkg.badgeText && (
                                <span className="shrink-0 font-mono text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                                  · {pkg.badgeText}
                                </span>
                              )}
                            </div>
                            <p className="truncate font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                              {pkg.bannerMode === 'image' ? 'Image mode' : 'Template mode'} · {pkg.id}
                              {pkg.subtitle ? ` · ${pkg.subtitle}` : ''}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className={EXCEL_TD}>
                        <p className="max-w-[260px] truncate text-xs text-zinc-700 dark:text-zinc-300">
                          {pkg.features.length > 0 ? pkg.features.join(' · ') : 'No features listed'}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                          {pkg.actionUrl
                            ? `URL: ${pkg.actionUrl}`
                            : `Route: ${pkg.targetRoute}`}
                        </p>
                      </td>

                      <td className={`${EXCEL_TD} whitespace-nowrap`}>
                        <div className="font-mono text-xs font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                          {pkg.priceText || '—'}
                        </div>
                        {pkg.originalPriceText && (
                          <div className="font-mono text-[10px] text-zinc-400 line-through tabular-nums dark:text-zinc-500">
                            {pkg.originalPriceText}
                          </div>
                        )}
                      </td>

                      <td className={`${EXCEL_TD} whitespace-nowrap`}>
                        <StatusBadge
                          tone={pkg.isActive ? 'published' : 'archive'}
                          label={pkg.isActive ? 'Active' : 'Hidden'}
                        />
                      </td>

                      <td
                        className={`${EXCEL_TD} font-mono text-[11px] text-zinc-500 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                      >
                        {formatRelativeTime(pkg.updatedAt)}
                      </td>

                      <td className={EXCEL_TD}>
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setQuickPreviewPkg(pkg)}
                            className="inline-flex h-7 items-center gap-1 rounded border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-700 hover:border-indigo-300 hover:text-indigo-700 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:border-indigo-700 dark:hover:text-indigo-300"
                            title="Preview app card & tap dialog"
                          >
                            <Eye className="h-3 w-3" />
                            Preview
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleToggleActive(pkg)}
                            className={`h-7 rounded border px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                              pkg.isActive
                                ? 'border-zinc-200 bg-white text-zinc-700 hover:bg-amber-50 hover:text-amber-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-amber-950/40 dark:hover:text-amber-300'
                                : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950'
                            }`}
                          >
                            {pkg.isActive ? 'Hide' : 'Show'}
                          </button>

                          <button
                            type="button"
                            onClick={() => handleCopyId(pkg.id)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                            title="Copy package ID"
                            aria-label={`Copy ID for ${pkg.id}`}
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDuplicate(pkg)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                            title="Duplicate package"
                            aria-label={`Duplicate ${pkg.id}`}
                          >
                            <Layers className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => openEditModal(pkg)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                            title="Edit package"
                            aria-label={`Edit ${pkg.title || pkg.id}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setDeletingPkg(pkg)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:text-zinc-500 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                            title="Delete package"
                            aria-label={`Delete ${pkg.title || pkg.id}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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
      </div>

      {/* Add / Edit Package Modal with Live App Banner & Dialog Preview */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/55 p-3 sm:p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSave}
            className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
              <div>
                <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {editingId ? `Edit Package (${editingId})` : 'Create New App Package'}
                </h3>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Saves directly to Firestore <span className="font-mono">/packages/{'{packageId}'}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Split Body */}
            <div className="grid flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 lg:grid-cols-12">
              {/* Form Column */}
              <div className="space-y-4 lg:col-span-7">
                {/* Banner Mode Toggle */}
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Banner Display Mode (bannerMode)
                  </label>
                  <div className="mt-1 grid grid-cols-2 gap-1 rounded-md bg-zinc-100 p-1 dark:bg-zinc-950">
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, bannerMode: 'template' }))}
                      className={`flex h-8 items-center justify-center gap-1.5 rounded text-xs font-medium transition-colors ${
                        form.bannerMode === 'template'
                          ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                          : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                      }`}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Auto Template Card
                    </button>
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, bannerMode: 'image' }))}
                      className={`flex h-8 items-center justify-center gap-1.5 rounded text-xs font-medium transition-colors ${
                        form.bannerMode === 'image'
                          ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                          : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                      }`}
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      Image Banner
                    </button>
                  </div>
                </div>

                {/* Image URL Input (highlighted in Image mode) */}
                {form.bannerMode === 'image' && (
                  <div className="rounded-md border border-indigo-200/80 bg-indigo-50/40 p-3 dark:border-indigo-900/50 dark:bg-indigo-950/25">
                    <label className="block text-[11px] font-medium text-zinc-800 dark:text-zinc-200">
                      Banner Image URL (imageUrl) *
                    </label>
                    <input
                      type="url"
                      required
                      value={form.imageUrl}
                      onChange={(e) => {
                        setPreviewImageFailed(false);
                        setForm({ ...form, imageUrl: e.target.value });
                      }}
                      placeholder="https://... (Firebase Storage, CDN, or Google Drive share link)"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 font-mono text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                    <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                      Google Drive share links are automatically converted by the Android app to direct image URLs. Below fields are optional for tap-to-open detail dialog.
                    </p>
                  </div>
                )}

                {/* Identity, Order & Title */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Document ID (packageId)
                    </label>
                    <input
                      type="text"
                      value={form.id}
                      disabled={Boolean(editingId)}
                      onChange={(e) => {
                        setIdTouched(true);
                        setForm({ ...form, id: e.target.value });
                      }}
                      placeholder="e.g. bcs_47_bundle"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-zinc-50 px-2.5 font-mono text-xs text-zinc-900 focus:border-indigo-500 focus:bg-white focus:outline-none disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Display Order
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={form.displayOrder}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          displayOrder: Math.max(1, Number(e.target.value) || 1),
                        })
                      }
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 font-mono text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Badge Text
                    </label>
                    <input
                      type="text"
                      value={form.badgeText}
                      onChange={(e) => setForm({ ...form, badgeText: e.target.value })}
                      placeholder="BEST VALUE / NEW / 50% OFF"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Title {form.bannerMode === 'template' ? '*' : '(optional)'}
                    </label>
                    <input
                      type="text"
                      required={form.bannerMode === 'template'}
                      value={form.title}
                      onChange={(e) => {
                        const title = e.target.value;
                        setForm((prev) => ({
                          ...prev,
                          title,
                          id: !editingId && !idTouched ? slugifyPackageId(title) : prev.id,
                        }));
                      }}
                      placeholder="47th BCS Complete Bundle"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Subtitle {form.bannerMode === 'image' ? '(optional)' : ''}
                    </label>
                    <input
                      type="text"
                      value={form.subtitle}
                      onChange={(e) => setForm({ ...form, subtitle: e.target.value })}
                      placeholder="Full Prep + Live Model Tests"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                </div>

                {/* Pricing, Accent Color, CTA Label */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Price (priceText)
                    </label>
                    <input
                      type="text"
                      value={form.priceText}
                      onChange={(e) => setForm({ ...form, priceText: e.target.value })}
                      placeholder="৳499"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 font-mono text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Original Price
                    </label>
                    <input
                      type="text"
                      value={form.originalPriceText}
                      onChange={(e) => setForm({ ...form, originalPriceText: e.target.value })}
                      placeholder="৳999"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 font-mono text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      CTA Button Label
                    </label>
                    <input
                      type="text"
                      value={form.ctaLabel}
                      onChange={(e) => setForm({ ...form, ctaLabel: e.target.value })}
                      placeholder="Enroll Now"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Accent Color
                    </label>
                    <div className="mt-1 flex items-center gap-1.5">
                      <input
                        type="color"
                        value={safeAccent}
                        onChange={(e) => setForm({ ...form, accentColorHex: e.target.value })}
                        className="h-8 w-8 shrink-0 cursor-pointer rounded border border-zinc-200 bg-white p-0.5 dark:border-zinc-700 dark:bg-zinc-950"
                        aria-label="Pick accent color"
                      />
                      <input
                        type="text"
                        value={form.accentColorHex}
                        onChange={(e) => setForm({ ...form, accentColorHex: e.target.value })}
                        placeholder="#4F46E5"
                        className="h-8 w-full min-w-0 rounded-md border border-zinc-200 bg-white px-2 font-mono text-[11px] text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                    </div>
                  </div>
                </div>

                {/* Preset Color Swatches */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">Presets:</span>
                  {ACCENT_COLOR_PRESETS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, accentColorHex: hex }))}
                      className={`h-5 w-5 rounded border transition-transform hover:scale-110 ${
                        safeAccent.toUpperCase() === hex
                          ? 'ring-2 ring-indigo-500 ring-offset-1 dark:ring-offset-zinc-900'
                          : 'border-zinc-200 dark:border-zinc-700'
                      }`}
                      style={{ backgroundColor: hex }}
                      aria-label={`Select color ${hex}`}
                    />
                  ))}
                </div>

                {/* Features Multi-Select + Custom */}
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Included Features (features[] &amp; include* flags)
                  </label>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {PACKAGE_FEATURE_OPTIONS.map((opt) => {
                      const checked = Boolean(form[opt.key]);
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => handleToggleStandardFeature(opt.key, opt.label)}
                          className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                            checked
                              ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-500/70 dark:bg-indigo-950/60 dark:text-indigo-300'
                              : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800'
                          }`}
                        >
                          <Check className={`h-3 w-3 ${checked ? 'opacity-100' : 'opacity-25'}`} />
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Custom Feature Tags Input */}
                  <div className="mt-2 flex gap-1.5">
                    <input
                      type="text"
                      value={customFeatureInput}
                      onChange={(e) => setCustomFeatureInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCustomFeature();
                        }
                      }}
                      placeholder="Add extra feature (e.g. PDF Notes, Mentorship)..."
                      className="h-7 flex-1 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomFeature}
                      className="h-7 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                    >
                      Add
                    </button>
                  </div>

                  {form.features.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {form.features.map((feat) => (
                        <span
                          key={feat}
                          className="inline-flex items-center gap-1 rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] text-zinc-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300"
                        >
                          {feat}
                          <button
                            type="button"
                            onClick={() => handleRemoveFeatureTag(feat)}
                            className="text-zinc-400 hover:text-red-500"
                            aria-label={`Remove ${feat}`}
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Detailed Description */}
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Description (shown in detail dialog when tapped)
                  </label>
                  <textarea
                    rows={3}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    placeholder="Everything needed for 47th BCS preliminary + live weekly model tests..."
                    className="mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-2 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>

                {/* Navigation Route & Action URL */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      In-App Target Route (targetRoute)
                    </label>
                    <select
                      value={form.targetRoute}
                      onChange={(e) =>
                        setForm({ ...form, targetRoute: e.target.value as PackageTargetRoute })
                      }
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    >
                      {PACKAGE_ROUTE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      External / Payment Action URL (optional)
                    </label>
                    <input
                      type="url"
                      value={form.actionUrl}
                      onChange={(e) => setForm({ ...form, actionUrl: e.target.value })}
                      placeholder="https://... (overrides targetRoute)"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 font-mono text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 pt-1 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                    className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500 dark:border-zinc-700 dark:bg-zinc-950"
                  />
                  Active (visible in Android app)
                </label>
              </div>

              {/* Live Preview Column */}
              <div className="flex flex-col rounded-lg border border-zinc-200 bg-zinc-50 p-4 lg:col-span-5 dark:border-zinc-800 dark:bg-zinc-950">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    Live App Preview
                  </span>
                  <div className="flex items-center gap-0.5 rounded-md bg-zinc-200/70 p-0.5 dark:bg-zinc-800">
                    <button
                      type="button"
                      onClick={() => setPreviewTab('card')}
                      className={`h-6 rounded px-2 text-[11px] font-medium ${
                        previewTab === 'card'
                          ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                          : 'text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      Banner Card
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewTab('dialog')}
                      className={`h-6 rounded px-2 text-[11px] font-medium ${
                        previewTab === 'dialog'
                          ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                          : 'text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      Tap Dialog
                    </button>
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-center">
                  {previewTab === 'card' ? (
                    form.bannerMode === 'image' ? (
                      <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                        {resolvedFormImage && !previewImageFailed ? (
                          <img
                            src={resolvedFormImage}
                            alt={form.title || 'Package banner'}
                            referrerPolicy="no-referrer"
                            onError={() => setPreviewImageFailed(true)}
                            className="aspect-[16/9] w-full object-cover"
                          />
                        ) : (
                          <div className="flex aspect-[16/9] w-full flex-col items-center justify-center gap-1.5 bg-zinc-100 px-4 text-center dark:bg-zinc-800/80">
                            <ImageIcon className="h-6 w-6 text-zinc-400" />
                            <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                              {resolvedFormImage
                                ? 'Could not render image preview'
                                : 'Enter imageUrl to preview banner'}
                            </p>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div
                        className="relative overflow-hidden rounded-xl p-4 text-white shadow-sm"
                        style={{
                          background: `linear-gradient(135deg, ${safeAccent} 0%, ${safeAccent}dd 100%)`,
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            {form.badgeText && (
                              <span className="inline-block rounded bg-white/20 px-2 py-0.5 text-[10px] font-semibold tracking-wide uppercase">
                                {form.badgeText}
                              </span>
                            )}
                            <h4 className="mt-1.5 font-display text-base font-bold leading-snug">
                              {form.title || 'Package Title'}
                            </h4>
                            {form.subtitle && (
                              <p className="mt-0.5 text-xs text-white/85">{form.subtitle}</p>
                            )}
                          </div>
                          {(form.priceText || form.originalPriceText) && (
                            <div className="shrink-0 text-right">
                              {form.priceText && (
                                <div className="font-mono text-lg font-bold leading-none tabular-nums">
                                  {formatPreviewPrice(form.priceText)}
                                </div>
                              )}
                              {form.originalPriceText && (
                                <div className="mt-0.5 font-mono text-[11px] text-white/70 line-through tabular-nums">
                                  {formatPreviewPrice(form.originalPriceText)}
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {form.features.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {form.features.map((feat) => (
                              <span
                                key={feat}
                                className="inline-flex items-center gap-1 rounded bg-white/15 px-2 py-0.5 text-[11px] font-medium"
                              >
                                <Check className="h-2.5 w-2.5" />
                                {feat}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="mt-3.5 flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] text-white/75">
                            #{form.displayOrder} · {form.actionUrl ? 'External link' : form.targetRoute}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-zinc-900 shadow-xs">
                            {form.ctaLabel || 'Enroll Now'}
                            {form.actionUrl && <ExternalLink className="h-3 w-3" />}
                          </span>
                        </div>
                      </div>
                    )
                  ) : (
                    <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          {form.badgeText && (
                            <p
                              className="text-[10px] font-bold uppercase"
                              style={{ color: safeAccent }}
                            >
                              {form.badgeText}
                            </p>
                          )}
                          <h4 className="font-display text-sm font-bold text-zinc-900 dark:text-zinc-100">
                            {form.title || 'Package Details'}
                          </h4>
                          {form.subtitle && (
                            <p className="text-xs text-zinc-500 dark:text-zinc-400">
                              {form.subtitle}
                            </p>
                          )}
                        </div>
                        {form.priceText && (
                          <div className="text-right">
                            <span
                              className="font-mono text-base font-bold tabular-nums"
                              style={{ color: safeAccent }}
                            >
                              {formatPreviewPrice(form.priceText)}
                            </span>
                            {form.originalPriceText && (
                              <div className="font-mono text-[10px] text-zinc-400 line-through tabular-nums">
                                {formatPreviewPrice(form.originalPriceText)}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {form.description ? (
                        <p className="mt-2.5 whitespace-pre-line text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                          {form.description}
                        </p>
                      ) : (
                        <p className="mt-2.5 text-xs italic text-zinc-400">
                          No description added yet.
                        </p>
                      )}

                      {form.features.length > 0 && (
                        <ul className="mt-3 space-y-1">
                          {form.features.map((feat) => (
                            <li
                              key={feat}
                              className="flex items-center gap-1.5 text-xs text-zinc-700 dark:text-zinc-300"
                            >
                              <Check className="h-3.5 w-3.5 shrink-0" style={{ color: safeAccent }} />
                              <span>{feat}</span>
                            </li>
                          ))}
                        </ul>
                      )}

                      <div className="mt-4 flex justify-end">
                        <span
                          className="inline-flex h-8 items-center gap-1.5 rounded-md px-3.5 text-xs font-semibold text-white"
                          style={{ backgroundColor: safeAccent }}
                        >
                          {form.ctaLabel || 'Enroll Now'}
                          {form.actionUrl && <ExternalLink className="h-3 w-3" />}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                <div className="mt-4 space-y-1 border-t border-zinc-200 pt-3 font-mono text-[10px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                  <div>
                    Tap Action:{' '}
                    {form.actionUrl.trim()
                      ? `Open URL (${form.actionUrl.trim()})`
                      : `Navigate → ${form.targetRoute}`}
                  </div>
                  <div>
                    Flags: courses={String(form.includeCourses)} · qb={String(form.includeQb)} ·
                    exams={String(form.includeExams)} · books={String(form.includeBooks)} ·
                    articles={String(form.includeArticles)}
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end gap-2 border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-8 rounded-md bg-indigo-600 px-3.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {saving ? 'Saving...' : editingId ? 'Update Package' : 'Save & Publish'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Preview Modal from Table */}
      {quickPreviewPkg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
              <span className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Package Preview · {quickPreviewPkg.id}
              </span>
              <button
                type="button"
                onClick={() => setQuickPreviewPkg(null)}
                className="rounded p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-4">
              {quickPreviewPkg.bannerMode === 'image' && quickPreviewPkg.imageUrl ? (
                <img
                  src={resolvePreviewImageUrl(quickPreviewPkg.imageUrl)}
                  alt={quickPreviewPkg.title || quickPreviewPkg.id}
                  referrerPolicy="no-referrer"
                  className="aspect-[16/9] w-full rounded-lg border border-zinc-200 object-cover dark:border-zinc-800"
                />
              ) : (
                <div
                  className="rounded-xl p-4 text-white"
                  style={{ backgroundColor: quickPreviewPkg.accentColorHex || '#4F46E5' }}
                >
                  {quickPreviewPkg.badgeText && (
                    <span className="inline-block rounded bg-white/20 px-2 py-0.5 text-[10px] font-semibold uppercase">
                      {quickPreviewPkg.badgeText}
                    </span>
                  )}
                  <h4 className="mt-1 font-display text-base font-bold">
                    {quickPreviewPkg.title || 'Package'}
                  </h4>
                  {quickPreviewPkg.subtitle && (
                    <p className="text-xs text-white/85">{quickPreviewPkg.subtitle}</p>
                  )}
                </div>
              )}

              {(quickPreviewPkg.title || quickPreviewPkg.description) && (
                <div className="space-y-1.5 text-xs text-zinc-700 dark:text-zinc-300">
                  {quickPreviewPkg.title && (
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        {quickPreviewPkg.title}
                      </span>
                      {quickPreviewPkg.priceText && (
                        <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                          {formatPreviewPrice(quickPreviewPkg.priceText)}
                        </span>
                      )}
                    </div>
                  )}
                  {quickPreviewPkg.description && (
                    <p className="whitespace-pre-line text-zinc-600 dark:text-zinc-400">
                      {quickPreviewPkg.description}
                    </p>
                  )}
                </div>
              )}

              {quickPreviewPkg.features.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {quickPreviewPkg.features.map((f) => (
                    <span
                      key={f}
                      className="rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] text-zinc-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300"
                    >
                      {f}
                    </span>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between border-t border-zinc-100 pt-2.5 font-mono text-[10px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                <span>
                  {quickPreviewPkg.actionUrl
                    ? `URL: ${quickPreviewPkg.actionUrl}`
                    : `Route: ${quickPreviewPkg.targetRoute}`}
                </span>
                <span>Order #{quickPreviewPkg.displayOrder}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingPkg)}
        title="Delete Package?"
        description={`Delete "${deletingPkg?.title || deletingPkg?.id}" (/packages/${deletingPkg?.id}) from Firestore? It will immediately stop appearing in the Android app.`}
        confirmLabel="Delete Package"
        loading={Boolean(deletingPkg && busyId === deletingPkg.id)}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingPkg(null)}
      />
    </div>
  );
}
