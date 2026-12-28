import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BarChart3,
  BookMarked,
  BookOpen,
  CheckCircle2,
  CheckSquare,
  Copy,
  Download,
  Eraser,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  HardDrive,
  HelpCircle,
  Layers,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  DriveAuthError,
  extractDriveFileId,
  extractDriveFolderId,
  getDriveWorkbookSheetNames,
  isBookDocument,
  isCourseOrQbSpreadsheet,
  isDriveFolderMime,
  listDriveFolderFiles,
  normalizeCourseKey,
} from '../../services/driveService';
import {
  batchToggleCatalogPublished,
  deduplicateCatalogItems,
  deleteContentCatalogItem,
  getCatalogDuplicateIds,
  mergeCourseSheetsIntoWholeFile,
  permanentlyDeleteContentCatalogItem,
  removeBrokenFolderCatalogItems,
  restoreContentCatalogItem,
  saveContentCatalogItem,
  splitCourseFileIntoSheets,
  syncDriveFilesToCatalog,
  toggleContentCatalogPublished,
  updateBookKind,
} from '../../services/memorizerService';
import {
  downloadBookStarterTemplate,
  downloadCourseTemplate,
  downloadQbTemplate,
} from '../../services/templateGenerator';
import type {
  AdminSection,
  BookKind,
  ContentCatalogItem,
  ContentCatalogType,
  DriveFileItem,
  UserProfile,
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
import { isSafeHttpUrl, sanitizeDocId } from '../../utils/firestore';
import { SECTION_THEME } from '../../utils/sectionTheme';
import { ConfirmDialog } from '../ConfirmDialog';
import { ExcelSheetPreviewModal } from '../ExcelSheetPreviewModal';
import { StatusBadge } from '../StatusBadge';
import { CatalogItemAnalyticsDrawer } from './AnalyticsDrawers';

type StatusFilter = 'all' | 'active' | 'inactive' | 'deleted';

interface DriveCatalogConfig {
  heading: string;
  singular: string;
  addLabel: string;
  emptyDescription: string;
  supportsDriveScan: boolean;
  suggestedCategories: string[];
}

const CONFIG_BY_TYPE: Record<ContentCatalogType, DriveCatalogConfig> = {
  course: {
    heading: 'Courses',
    singular: 'Course',
    addLabel: '+ Add Course Link',
    emptyDescription: 'No courses found.',
    supportsDriveScan: true,
    suggestedCategories: ['BCS', 'Bank', 'GRE', 'IELTS', 'SSC', 'Bangla', 'Vocabulary'],
  },
  book: {
    heading: 'Books',
    singular: 'Book',
    addLabel: '+ Add Book URL',
    emptyDescription: 'No books found.',
    supportsDriveScan: true,
    suggestedCategories: ['Literature', 'Grammar', 'Guide', 'BCS', 'English', 'Bangla'],
  },
  qb: {
    heading: 'Question Bank',
    singular: 'Q. Bank',
    addLabel: '+ Add Q.Bank Link',
    emptyDescription: 'No question banks found.',
    supportsDriveScan: true,
    suggestedCategories: ['BCS', 'GRE', 'IBA', 'TOEFL', 'Bank', 'General'],
  },
  article: {
    heading: 'Articles',
    singular: 'Article',
    addLabel: '+ Add Article Link',
    emptyDescription: 'No articles found.',
    supportsDriveScan: true,
    suggestedCategories: ['Editorial', 'Vocabulary', 'Grammar', 'BCS', 'IELTS'],
  },
};

function isPdfOrWordBookItem(item: ContentCatalogItem): boolean {
  const haystack = `${item.fileName || ''} ${item.subtitle || ''} ${item.title || ''}`.toLowerCase();
  if (/\.(pdf|docx|doc|rtf)(\b|$)/i.test(haystack)) return true;
  if ((item.sourceUrl || '').toLowerCase().includes('docs.google.com/document')) return true;
  return false;
}

interface DriveCatalogViewProps {
  type: ContentCatalogType;
  folderUrl: string;
  extraFolderUrls?: string[];
  loading: boolean;
  items: ContentCatalogItem[];
  users: UserProfile[];
  catalogError: string | null;
  onItemsChange: (next: ContentCatalogItem[]) => void;
  onCatalogVersionBumped: (nextVersion: number | null) => void;
  onRetryLoad: () => void;
  onOpenTemplatesGuide?: (tab: 'course' | 'qb' | 'book') => void;
}

export function DriveCatalogView({
  type,
  folderUrl,
  extraFolderUrls,
  loading,
  items,
  users,
  catalogError,
  onItemsChange,
  onCatalogVersionBumped,
  onRetryLoad,
  onOpenTemplatesGuide,
}: DriveCatalogViewProps) {
  const { user, driveAccessToken, reconnectGoogleDrive, clearDriveToken, reconnectingDrive } =
    useAuth();
  const { showToast } = useToast();

  const meta = CONFIG_BY_TYPE[type];
  const sectionMap: Record<ContentCatalogType, AdminSection> = {
    course: 'courses_catalog',
    book: 'books_catalog',
    qb: 'qb_catalog',
    article: 'articles_catalog',
  };
  const sectionTheme = SECTION_THEME[sectionMap[type]];
  const HeaderIcon =
    type === 'book'
      ? BookMarked
      : type === 'qb'
        ? HelpCircle
        : type === 'article'
          ? FileText
          : BookOpen;
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [bookKindFilter, setBookKindFilter] = useState<'all' | BookKind>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [scanningDrive, setScanningDrive] = useState(false);
  const [driveScanError, setDriveScanError] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [analyticsItem, setAnalyticsItem] = useState<ContentCatalogItem | null>(null);
  const [previewItem, setPreviewItem] = useState<ContentCatalogItem | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [savingModal, setSavingModal] = useState(false);
  const [deletingTarget, setDeletingTarget] = useState<{
    item: ContentCatalogItem;
    permanent: boolean;
  } | null>(null);

  const [bookSearchQuery, setBookSearchQuery] = useState('');
  const [form, setForm] = useState<Omit<ContentCatalogItem, 'updatedAt' | 'updatedBy'>>({
    id: '',
    type,
    title: '',
    subtitle: '',
    category: '',
    sourceUrl: '',
    isPublished: true,
    isDeleted: false,
    sheetName: '',
    courseKey: '',
    linkedBookIds: [],
    linkedBookTitles: [],
    bookKind: 'ebook',
    sortOrder: 1,
  });

  const autoScannedKeysRef = useRef<Set<string>>(new Set());
  const scanningRef = useRef(false);
  const itemsRef = useRef<ContentCatalogItem[]>(items);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const itemsOfType = useMemo(
    () =>
      items
        .filter((i) => i.type === type)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)),
    [items, type]
  );

  const activeCatalogItems = useMemo(
    () => itemsOfType.filter((i) => !i.isDeleted),
    [itemsOfType]
  );

  const activeBooks = useMemo(
    () =>
      items
        .filter((i) => i.type === 'book' && !i.isDeleted && i.isPublished)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)),
    [items]
  );

  const selectableBooks = useMemo(() => {
    const byId = new Map(activeBooks.map((b) => [b.id, b]));
    const selectedIdsList = form.linkedBookIds ?? [];
    const selectedTitlesList = form.linkedBookTitles ?? [];
    const merged: Array<{ id: string; title: string; category: string; inactive?: boolean }> =
      activeBooks.map((b) => ({
        id: b.id,
        title: b.title,
        category: b.category || 'Book',
      }));

    selectedIdsList.forEach((bookId, idx) => {
      if (!byId.has(bookId)) {
        const existingBook = items.find((i) => i.type === 'book' && i.id === bookId);
        merged.push({
          id: bookId,
          title: existingBook?.title || selectedTitlesList[idx] || bookId,
          category: existingBook?.category || 'Inactive / Missing',
          inactive: true,
        });
      }
    });

    const q = bookSearchQuery.trim().toLowerCase();
    if (!q) return merged;
    return merged.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.category.toLowerCase().includes(q) ||
        b.id.toLowerCase().includes(q)
    );
  }, [activeBooks, form.linkedBookIds, form.linkedBookTitles, items, bookSearchQuery]);

  const duplicateIds = useMemo(() => getCatalogDuplicateIds(type, items), [type, items]);
  const brokenFolderItems = useMemo(
    () =>
      itemsOfType.filter(
        (i) => !i.driveFileId && i.sourceUrl.includes('/drive/folders/')
      ),
    [itemsOfType]
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    activeCatalogItems.forEach((item) => {
      if (item.category.trim()) set.add(item.category.trim());
    });
    return Array.from(set).sort();
  }, [activeCatalogItems]);

  const counts = useMemo(
    () => ({
      all: activeCatalogItems.length,
      active: activeCatalogItems.filter((i) => i.isPublished).length,
      inactive: activeCatalogItems.filter((i) => !i.isPublished).length,
      deleted: itemsOfType.filter((i) => i.isDeleted).length,
    }),
    [activeCatalogItems, itemsOfType]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return itemsOfType.filter((item) => {
      if (statusFilter === 'deleted') {
        if (!item.isDeleted) return false;
      } else {
        if (item.isDeleted) return false;
        if (statusFilter === 'active' && !item.isPublished) return false;
        if (statusFilter === 'inactive' && item.isPublished) return false;
      }
      if (categoryFilter !== 'all' && item.category.trim() !== categoryFilter) return false;
      if (type === 'book' && bookKindFilter !== 'all') {
        const effectiveKind: BookKind = item.bookKind === 'summary' ? 'summary' : 'ebook';
        if (effectiveKind !== bookKindFilter) return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.sheetName || '').toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [itemsOfType, statusFilter, categoryFilter, bookKindFilter, searchQuery, type]);

  // Reset filters/selection when switching between Courses / Books / Question Bank / Articles
  useEffect(() => {
    setSearchQuery('');
    setStatusFilter('all');
    setCategoryFilter('all');
    setBookKindFilter('all');
    setSelectedIds(new Set());
    setDriveScanError(null);
    setAnalyticsItem(null);
  }, [type]);

  const boundSourceUrls = useMemo(
    () =>
      Array.from(
        new Set(
          [folderUrl, ...(extraFolderUrls ?? [])].map((u) => u.trim()).filter(Boolean)
        )
      ),
    [folderUrl, extraFolderUrls]
  );

  const handleScanAndSyncDrive = useCallback(
    async (explicitToken?: string, silentIfMissingFolder = false) => {
      if (!user?.email || !user?.uid) return;
      if (scanningRef.current) return;
      if (boundSourceUrls.length === 0) {
        if (!silentIfMissingFolder) {
          showToast('Drive source URL not set', 'error', 'Set it under Drive Sources.');
        }
        return;
      }

      const token = explicitToken ?? driveAccessToken;
      scanningRef.current = true;
      setScanningDrive(true);
      setDriveScanError(null);
      try {
        const filesById = new Map<string, DriveFileItem>();

        for (const sourceUrl of boundSourceUrls) {
          if (extractDriveFolderId(sourceUrl)) {
            const folderFiles = await listDriveFolderFiles(sourceUrl, token, {
              includeSubfolders: type === 'book' || type === 'article',
            });
            folderFiles.forEach((f) => {
              if (!filesById.has(f.id)) filesById.set(f.id, f);
            });
          } else {
            const fileId = extractDriveFileId(sourceUrl);
            if (fileId && !filesById.has(fileId)) {
              const isSheet = sourceUrl.includes('docs.google.com/spreadsheets');
              const isDoc = sourceUrl.includes('docs.google.com/document');
              filesById.set(fileId, {
                id: fileId,
                name: `${meta.singular}_${fileId.slice(0, 6)}`,
                mimeType: isSheet
                  ? 'application/vnd.google-apps.spreadsheet'
                  : isDoc
                    ? 'application/vnd.google-apps.document'
                    : type === 'book'
                      ? 'application/pdf'
                      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                webViewLink: sourceUrl,
              });
            }
          }
        }

        const rawFiles = Array.from(filesById.values());
        const filteredFiles =
          type === 'course' || type === 'qb'
            ? rawFiles.filter(isCourseOrQbSpreadsheet)
            : type === 'book'
              ? rawFiles.filter(isBookDocument)
              : rawFiles.filter((f) => !isDriveFolderMime(f.mimeType));

        if (rawFiles.length > 0 && filteredFiles.length === 0) {
          const sampleNames = rawFiles
            .slice(0, 3)
            .map((f) => f.name)
            .join(', ');
          const msg = `Found ${rawFiles.length} item(s) in Drive folder (${sampleNames}), but none matched supported ${meta.singular.toLowerCase()} formats.`;
          setDriveScanError(msg);
          if (!silentIfMissingFolder) {
            showToast('No matching files found', 'error', msg);
          }
          return;
        }

        const currentItems = itemsRef.current;
        const hasDriveSyncedItems = currentItems.some(
          (it) => it.type === type && it.id.startsWith(`${type}_drive_`)
        );

        if (rawFiles.length === 0 && (silentIfMissingFolder || !hasDriveSyncedItems)) {
          if (!silentIfMissingFolder) {
            showToast(
              'No files found in Drive folder',
              'info',
              'Make sure files are uploaded inside the folder and shared as "Anyone with the link can view".'
            );
          }
          return;
        }

        const {
          mergedItems,
          addedCount,
          updatedUrlCount,
          removedCount,
          skippedDeletedCount,
          nextVersion,
        } = await syncDriveFilesToCatalog(type, filteredFiles, currentItems, user.email, user.uid);

        const hasChanges = addedCount > 0 || updatedUrlCount > 0 || removedCount > 0;
        if (hasChanges) {
          onItemsChange(mergedItems);
        }
        if (nextVersion !== null) {
          onCatalogVersionBumped(nextVersion);
        }

        if (!hasChanges && skippedDeletedCount > 0) {
          if (!silentIfMissingFolder) {
            showToast(
              `${skippedDeletedCount} file(s) skipped (soft-deleted)`,
              'info',
              'Open the Deleted tab and click Restore to publish them to the website and app.'
            );
          }
        } else if (rawFiles.length === 0 && removedCount === 0) {
          if (!silentIfMissingFolder) {
            showToast(
              'No files found in Drive folder',
              'info',
              'Make sure files are uploaded inside the folder and shared as "Anyone with the link can view".'
            );
          }
        } else if (hasChanges || !silentIfMissingFolder) {
          showToast(
            `Synced ${filteredFiles.length} file(s)`,
            'success',
            `${addedCount} added · ${updatedUrlCount} updated${
              removedCount > 0 ? ` · ${removedCount} removed` : ''
            }${skippedDeletedCount > 0 ? ` · ${skippedDeletedCount} skipped` : ''}`
          );
        }
      } catch (err) {
        if (err instanceof DriveAuthError) {
          if (err.tokenExpired) clearDriveToken();
          setDriveScanError(err.message);
        } else {
          const msg = err instanceof Error ? err.message : 'Drive scan failed.';
          setDriveScanError(msg);
          if (!silentIfMissingFolder) {
            showToast('Drive scan failed', 'error', msg);
          }
        }
      } finally {
        scanningRef.current = false;
        setScanningDrive(false);
      }
    },
    [
      user?.email,
      user?.uid,
      boundSourceUrls,
      driveAccessToken,
      meta.singular,
      type,
      onItemsChange,
      onCatalogVersionBumped,
      clearDriveToken,
      showToast,
    ]
  );

  // Auto-scan shared Drive source(s) on load
  useEffect(() => {
    if (loading || catalogError) return;
    if (!user?.email || !user?.uid) return;
    if (boundSourceUrls.length === 0) return;

    const scanKey = `${type}::${boundSourceUrls.join('|')}`;
    if (autoScannedKeysRef.current.has(scanKey)) return;
    autoScannedKeysRef.current.add(scanKey);
    void handleScanAndSyncDrive(driveAccessToken ?? undefined, true);
  }, [
    loading,
    catalogError,
    user?.email,
    user?.uid,
    driveAccessToken,
    boundSourceUrls,
    type,
    handleScanAndSyncDrive,
  ]);

  // Auto-sync when returning to this browser tab (throttled to once every 5 minutes)
  useEffect(() => {
    if (loading || catalogError) return;
    if (!user?.email || !user?.uid) return;
    if (boundSourceUrls.length === 0) return;

    let lastSyncAt = Date.now();
    const triggerSilentSync = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastSyncAt < 300_000) return;
      lastSyncAt = Date.now();
      void handleScanAndSyncDrive(driveAccessToken ?? undefined, true);
    };

    window.addEventListener('focus', triggerSilentSync);
    document.addEventListener('visibilitychange', triggerSilentSync);

    return () => {
      window.removeEventListener('focus', triggerSilentSync);
      document.removeEventListener('visibilitychange', triggerSilentSync);
    };
  }, [
    loading,
    catalogError,
    user?.email,
    user?.uid,
    boundSourceUrls,
    driveAccessToken,
    handleScanAndSyncDrive,
  ]);

  const handleReconnectAndScan = async () => {
    const scanKey = `${type}::${boundSourceUrls.join('|')}`;
    autoScannedKeysRef.current.add(scanKey);
    const token = await reconnectGoogleDrive();
    if (token && boundSourceUrls.length > 0) {
      await handleScanAndSyncDrive(token, false);
    }
  };

  const handleRemoveDuplicates = async () => {
    if (!user?.uid || duplicateIds.size === 0) return;
    setBulkBusy(true);
    try {
      const { mergedItems, removedCount, nextVersion } = await deduplicateCatalogItems(
        type,
        items,
        user.uid
      );
      onItemsChange(mergedItems);
      if (nextVersion !== null) onCatalogVersionBumped(nextVersion);
      setSelectedIds(new Set());
      showToast(
        `Removed ${removedCount} duplicate entry(s)`,
        'success',
        'Kept Drive-linked records and bumped catalogVersion.'
      );
    } catch (err) {
      showToast('Cleanup failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleRemoveBrokenFolderItems = async () => {
    if (!user?.uid || brokenFolderItems.length === 0) return;
    setBulkBusy(true);
    try {
      const { mergedItems, removedCount, nextVersion } = await removeBrokenFolderCatalogItems(
        type,
        items,
        user.uid
      );
      onItemsChange(mergedItems);
      if (nextVersion !== null) onCatalogVersionBumped(nextVersion);
      setSelectedIds(new Set());
      showToast(
        `Removed ${removedCount} broken folder record(s)`,
        'success',
        'Cleaned legacy folder-only entries that cannot be downloaded by the Android app.'
      );
    } catch (err) {
      showToast('Cleanup failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleQuickDownloadTemplate = () => {
    if (type === 'course') {
      downloadCourseTemplate('xlsx');
      showToast('Course template downloaded', 'success', 'Memorizer_Course_Template.xlsx');
    } else if (type === 'qb') {
      downloadQbTemplate('xlsx');
      showToast('Question Bank template downloaded', 'success', 'Memorizer_QuestionBank_Template.xlsx');
    } else if (type === 'book') {
      downloadBookStarterTemplate('html');
      showToast('Book starter template downloaded', 'success', 'Memorizer_Book_Starter_Template.html');
    }
  };

  const handleTogglePublished = async (item: ContentCatalogItem) => {
    if (!user?.email || !user?.uid) return;
    const nextPublished = !item.isPublished;
    setBusyId(item.id);
    try {
      const nextVersion = await toggleContentCatalogPublished(
        item.id,
        nextPublished,
        user.email,
        user.uid
      );
      onItemsChange(
        items.map((it) => (it.id === item.id ? { ...it, isPublished: nextPublished } : it))
      );
      onCatalogVersionBumped(nextVersion);
      showToast(
        nextPublished ? `${meta.singular} activated` : `${meta.singular} deactivated`,
        'success',
        item.title
      );
    } catch (err) {
      showToast('Toggle failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleChangeBookKind = async (item: ContentCatalogItem, nextKind: BookKind) => {
    if (!user?.email || !user?.uid) return;
    const currentKind: BookKind = item.bookKind === 'summary' ? 'summary' : 'ebook';
    if (currentKind === nextKind) return;

    setBusyId(item.id);
    try {
      const nextVersion = await updateBookKind(item.id, nextKind, user.email, user.uid);
      onItemsChange(
        items.map((it) => (it.id === item.id ? { ...it, bookKind: nextKind } : it))
      );
      onCatalogVersionBumped(nextVersion);
      showToast(
        nextKind === 'summary' ? 'Marked as Summary' : 'Marked as eBook',
        'success',
        item.title
      );
    } catch (err) {
      showToast('Update failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleActivateAll = async () => {
    if (!user?.email || !user?.uid) return;
    const inactiveIds = activeCatalogItems.filter((i) => !i.isPublished).map((i) => i.id);
    if (inactiveIds.length === 0) {
      showToast(`All ${meta.heading.toLowerCase()} are already active`, 'info');
      return;
    }
    setBulkBusy(true);
    try {
      const nextVersion = await batchToggleCatalogPublished(
        inactiveIds,
        true,
        user.email,
        user.uid
      );
      const idSet = new Set(inactiveIds);
      onItemsChange(
        items.map((it) => (idSet.has(it.id) ? { ...it, isPublished: true } : it))
      );
      onCatalogVersionBumped(nextVersion);
      showToast(`Activated ${inactiveIds.length} item(s)`, 'success');
    } catch (err) {
      showToast('Bulk activate failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleDeactivateSelected = async () => {
    if (!user?.email || !user?.uid || selectedIds.size === 0) return;
    const targetIds = Array.from(selectedIds);
    setBulkBusy(true);
    try {
      const nextVersion = await batchToggleCatalogPublished(
        targetIds,
        false,
        user.email,
        user.uid
      );
      onItemsChange(
        items.map((it) => (selectedIds.has(it.id) ? { ...it, isPublished: false } : it))
      );
      onCatalogVersionBumped(nextVersion);
      setSelectedIds(new Set());
      showToast(`Deactivated ${targetIds.length} selected item(s)`, 'success');
    } catch (err) {
      showToast('Bulk deactivate failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleCopyLink = async (item: ContentCatalogItem) => {
    if (!item.sourceUrl.trim()) return;
    try {
      await navigator.clipboard.writeText(item.sourceUrl);
      showToast('Source link copied', 'success', item.title);
    } catch {
      showToast('Copy failed', 'error');
    }
  };

  const handleToggleSheetMode = async (item: ContentCatalogItem) => {
    if (!user?.email || !user?.uid) return;
    const driveFileId = item.driveFileId;
    if (!driveFileId) return;

    if (item.splitBySheet || item.sheetName) {
      setBusyId(item.id);
      try {
        const { mergedItems, nextVersion } = await mergeCourseSheetsIntoWholeFile(
          driveFileId,
          items,
          user.email,
          user.uid
        );
        onItemsChange(mergedItems);
        if (nextVersion !== null) onCatalogVersionBumped(nextVersion);
        showToast('Switched to Whole File as 1 Course', 'success');
      } catch (err) {
        showToast('Switch failed', 'error', err instanceof Error ? err.message : undefined);
      } finally {
        setBusyId(null);
      }
      return;
    }

    setBusyId(item.id);
    try {
      const sheetNames = await getDriveWorkbookSheetNames(
        driveFileId,
        undefined,
        driveAccessToken
      );
      if (sheetNames.length === 0) {
        showToast('No sheets detected', 'info');
        return;
      }
      const { mergedItems, createdCount, nextVersion } = await splitCourseFileIntoSheets(
        item,
        sheetNames,
        items,
        user.email,
        user.uid
      );
      onItemsChange(mergedItems);
      if (nextVersion !== null) onCatalogVersionBumped(nextVersion);
      showToast(
        'Switched to 1 Course per Sheet',
        'success',
        `${createdCount} sheet course(s) synced (${sheetNames.join(', ')})`
      );
    } catch (err) {
      if (err instanceof DriveAuthError && err.tokenExpired) {
        clearDriveToken();
      }
      showToast('Sheet scan failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleRestoreItem = async (item: ContentCatalogItem) => {
    if (!user?.email || !user?.uid) return;
    setBusyId(item.id);
    try {
      const nextVersion = await restoreContentCatalogItem(item.id, user.email, user.uid);
      onItemsChange(
        items.map((it) =>
          it.id === item.id ? { ...it, isDeleted: false, isPublished: true } : it
        )
      );
      onCatalogVersionBumped(nextVersion);
      showToast(`${meta.singular} restored`, 'success', item.title);
    } catch (err) {
      showToast('Restore failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const toggleSelectAllVisible = () => {
    const visibleIds = filteredItems.map((i) => i.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleIds));
    }
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openAddModal = () => {
    setEditingId(null);
    setBookSearchQuery('');
    setForm({
      id: `${type}_${Date.now().toString(36)}`,
      type,
      title: '',
      subtitle: '',
      category: meta.suggestedCategories[0] || '',
      sourceUrl: '',
      isPublished: true,
      isDeleted: false,
      sheetName: '',
      courseKey: '',
      linkedBookIds: [],
      linkedBookTitles: [],
      bookKind: 'ebook',
      sortOrder: activeCatalogItems.length + 1,
    });
    setModalOpen(true);
  };

  const openEditModal = (item: ContentCatalogItem) => {
    setEditingId(item.id);
    setBookSearchQuery('');
    setForm({
      id: item.id,
      type: item.type,
      title: item.title,
      subtitle: item.subtitle,
      category: item.category,
      sourceUrl: item.sourceUrl,
      isPublished: item.isPublished,
      isDeleted: Boolean(item.isDeleted),
      driveFileId: item.driveFileId,
      fileName: item.fileName,
      sheetName: item.sheetName || '',
      courseKey: item.courseKey || normalizeCourseKey(item.title),
      splitBySheet: item.splitBySheet,
      linkedBookIds: item.linkedBookIds ? [...item.linkedBookIds] : [],
      linkedBookTitles: item.linkedBookTitles ? [...item.linkedBookTitles] : [],
      bookKind: item.type === 'book' ? (item.bookKind === 'summary' ? 'summary' : 'ebook') : undefined,
      sortOrder: item.sortOrder,
    });
    setModalOpen(true);
  };

  const toggleLinkedBook = (bookId: string, bookTitle: string) => {
    setForm((prev) => {
      const currentIds = prev.linkedBookIds ?? [];
      const currentTitles = prev.linkedBookTitles ?? [];
      const exists = currentIds.includes(bookId);
      if (exists) {
        const nextIds: string[] = [];
        const nextTitles: string[] = [];
        currentIds.forEach((idVal, idx) => {
          if (idVal !== bookId) {
            nextIds.push(idVal);
            if (currentTitles[idx]) {
              nextTitles.push(currentTitles[idx]);
            }
          }
        });
        // Re-resolve titles from selectable/all books when available
        const cleanTitles = nextIds.map((idVal, idx) => {
          const match = items.find((it) => it.type === 'book' && it.id === idVal);
          return match?.title || nextTitles[idx] || idVal;
        });
        return {
          ...prev,
          linkedBookIds: nextIds,
          linkedBookTitles: cleanTitles,
        };
      }
      const nextIds = [...currentIds, bookId];
      const nextTitles = nextIds.map((idVal, idx) => {
        if (idVal === bookId) return bookTitle;
        const match = items.find((it) => it.type === 'book' && it.id === idVal);
        return match?.title || currentTitles[idx] || idVal;
      });
      return {
        ...prev,
        linkedBookIds: nextIds,
        linkedBookTitles: nextTitles,
      };
    });
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email || !user?.uid) return;
    const sanitized = sanitizeDocId(form.id);
    if (!sanitized || !form.title.trim()) {
      showToast('ID and title are required', 'error');
      return;
    }
    if (form.sourceUrl.trim() && !isSafeHttpUrl(form.sourceUrl)) {
      showToast('Invalid URL', 'error', 'URL must start with https:// or http://');
      return;
    }

    setSavingModal(true);
    try {
      const { id, nextVersion } = await saveContentCatalogItem(form, user.email, user.uid);
      const nextLinkedBookIds =
        type === 'qb' ? (form.linkedBookIds ?? []).filter(Boolean) : undefined;
      const nextLinkedBookTitles =
        type === 'qb' ? (form.linkedBookTitles ?? []).filter(Boolean) : undefined;
      const nextItem: ContentCatalogItem = {
        ...form,
        id,
        title: form.title.trim(),
        subtitle: form.subtitle.trim(),
        category: form.category.trim(),
        sourceUrl: form.sourceUrl.trim(),
        sheetName: form.sheetName?.trim() || undefined,
        courseKey: form.courseKey?.trim() || normalizeCourseKey(form.title),
        ...(type === 'qb'
          ? {
              linkedBookIds: nextLinkedBookIds,
              linkedBookTitles: nextLinkedBookTitles,
            }
          : {}),
        ...(type === 'book'
          ? {
              bookKind: form.bookKind === 'summary' ? 'summary' : 'ebook',
            }
          : {}),
        updatedBy: user.email,
      };
      const exists = items.some((it) => it.id === id);
      const nextList = exists
        ? items.map((it) => (it.id === id ? nextItem : it))
        : [...items, nextItem];
      onItemsChange(
        nextList.sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title))
      );
      onCatalogVersionBumped(nextVersion);
      showToast(exists ? `${meta.singular} updated` : `${meta.singular} added`, 'success');
      setModalOpen(false);
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingModal(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingTarget || !user?.email || !user?.uid) return;
    const { item, permanent } = deletingTarget;
    setBusyId(item.id);
    try {
      const nextVersion = permanent
        ? await permanentlyDeleteContentCatalogItem(item.id, user.uid)
        : await deleteContentCatalogItem(item.id, user.email, user.uid);

      if (permanent) {
        onItemsChange(items.filter((it) => it.id !== item.id));
      } else {
        onItemsChange(
          items.map((it) =>
            it.id === item.id ? { ...it, isDeleted: true, isPublished: false } : it
          )
        );
      }
      onCatalogVersionBumped(nextVersion);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      showToast(
        permanent ? `${meta.singular} permanently deleted` : `${meta.singular} soft-deleted`,
        'success',
        permanent
          ? 'Removed from Firestore. Click Sync Drive if the file is still in Google Drive.'
          : 'Blocked from future Drive rescans and hidden in Android app.'
      );
      setDeletingTarget(null);
    } catch (err) {
      showToast('Delete failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const allVisibleSelected =
    filteredItems.length > 0 && filteredItems.every((i) => selectedIds.has(i.id));

  return (
    <div className="space-y-3.5">
      {/* Rules Alert if needed */}
      {catalogError && (
        <div
          role="alert"
          className="rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/50 dark:bg-amber-950/35"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
            <div className="min-w-0 flex-1 space-y-2">
              <h3 className="font-display text-xs font-semibold text-amber-950 dark:text-amber-100">
                Firestore Rules Required
              </h3>
              <p className="text-xs text-amber-900 dark:text-amber-200">{catalogError}</p>
              <button
                type="button"
                onClick={onRetryLoad}
                data-tip="Retry"
                aria-label="Retry loading catalog"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-amber-300 bg-white text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-zinc-900 dark:text-amber-200 dark:hover:bg-amber-950"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Drive Sync Header Card */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200/85 bg-white px-4 py-3 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800 dark:bg-[#11141B]">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${sectionTheme.iconChip}`}>
            <HeaderIcon className="h-4 w-4" />
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {meta.heading}
            </h2>
            <span className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
              {counts.active} active · {counts.inactive} inactive
            </span>
            {boundSourceUrls.length > 1 && (
              <span className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-600 tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                {boundSourceUrls.length} sources
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {meta.supportsDriveScan && (
            <>
              <button
                type="button"
                onClick={() => handleScanAndSyncDrive(undefined, false)}
                disabled={scanningDrive || boundSourceUrls.length === 0}
                data-tip={scanningDrive ? 'Syncing Sources...' : 'Sync Sources'}
                aria-label="Sync Sources"
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:opacity-60 ${sectionTheme.softBtn}`}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${scanningDrive ? 'animate-spin' : ''}`} />
              </button>
              {!driveAccessToken && (
                <button
                  type="button"
                  onClick={handleReconnectAndScan}
                  disabled={reconnectingDrive || scanningDrive}
                  data-tip={
                    reconnectingDrive
                      ? 'Connecting Drive...'
                      : 'Public sync active · Click for private Drive files'
                  }
                  aria-label="Connect private Google Drive"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-blue-800 dark:hover:bg-blue-950/50 dark:hover:text-blue-300"
                >
                  <HardDrive className="h-3.5 w-3.5" />
                </button>
              )}
            </>
          )}

          {type !== 'article' && (
            <>
              <button
                type="button"
                onClick={handleQuickDownloadTemplate}
                data-tip="Download Template"
                aria-label="Download Template"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
              </button>
              {onOpenTemplatesGuide && (type === 'course' || type === 'qb' || type === 'book') && (
                <button
                  type="button"
                  onClick={() => onOpenTemplatesGuide(type)}
                  data-tip="Templates Guide"
                  aria-label="Templates Guide"
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${SECTION_THEME.templates.softBtn}`}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={openAddModal}
            data-tip={meta.addLabel.replace(/^\+\s*/, '')}
            aria-label={meta.addLabel.replace(/^\+\s*/, '')}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${sectionTheme.solidBtn}`}
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Broken Folder-URL Cleanup Banner */}
      {brokenFolderItems.length > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 dark:border-red-900/50 dark:bg-red-950/35">
          <p className="text-xs font-medium text-red-900 dark:text-red-200">
            {brokenFolderItems.length} broken folder-URL entry(s)
          </p>
          <button
            type="button"
            disabled={bulkBusy}
            onClick={handleRemoveBrokenFolderItems}
            data-tip={`Clean ${brokenFolderItems.length} Broken Entries`}
            aria-label="Clean broken entries"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-red-300 bg-white text-red-900 hover:bg-red-100 disabled:opacity-50 dark:border-red-800 dark:bg-zinc-900 dark:text-red-200 dark:hover:bg-red-950"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Duplicate Records Cleanup Banner */}
      {duplicateIds.size > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 dark:border-amber-900/50 dark:bg-amber-950/35">
          <p className="text-xs font-medium text-amber-900 dark:text-amber-200">
            {duplicateIds.size} duplicate entry(s)
          </p>
          <button
            type="button"
            disabled={bulkBusy}
            onClick={handleRemoveDuplicates}
            data-tip={`Remove ${duplicateIds.size} Duplicates`}
            aria-label="Remove duplicates"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-amber-300 bg-white text-amber-950 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800 dark:bg-zinc-900 dark:text-amber-200 dark:hover:bg-amber-950"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Drive Auth / Scan Error Banner */}
      {driveScanError && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 dark:border-amber-900/50 dark:bg-amber-950/35">
          <p className="text-xs text-amber-900 dark:text-amber-200">{driveScanError}</p>
          <button
            type="button"
            onClick={handleReconnectAndScan}
            disabled={reconnectingDrive}
            data-tip="Reconnect Google Drive"
            aria-label="Reconnect Google Drive"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-amber-300 bg-white text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-zinc-900 dark:text-amber-200 dark:hover:bg-amber-950"
          >
            <HardDrive className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Search, Filters & Bulk Actions */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200/85 bg-white p-3 dark:border-slate-800 dark:bg-[#11141B]">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:flex-1">
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${meta.heading.toLowerCase()}...`}
                className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-950"
              />
            </div>

            {categories.length > 0 && (
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:focus:bg-slate-950"
              >
                <option value="all">All Categories</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            )}

            {type === 'book' && (
              <select
                value={bookKindFilter}
                onChange={(e) => setBookKindFilter(e.target.value as 'all' | BookKind)}
                aria-label="Filter by book kind"
                className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:focus:bg-slate-950"
              >
                <option value="all">All Types</option>
                <option value="ebook">eBook</option>
                <option value="summary">Summary</option>
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
              {(
                [
                  { id: 'all', label: `All (${counts.all})`, activeCls: sectionTheme.solidBtn },
                  { id: 'active', label: `Active (${counts.active})`, activeCls: 'bg-emerald-600 text-white shadow-xs' },
                  { id: 'inactive', label: `Inactive (${counts.inactive})`, activeCls: 'bg-slate-700 text-white shadow-xs' },
                  ...(counts.deleted > 0 || statusFilter === 'deleted'
                    ? [{ id: 'deleted' as const, label: `Deleted (${counts.deleted})`, activeCls: 'bg-rose-600 text-white shadow-xs' }]
                    : []),
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`h-7 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    statusFilter === tab.id
                      ? tab.activeCls
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={bulkBusy || counts.inactive === 0}
              onClick={handleActivateAll}
              data-tip="Activate All"
              aria-label="Activate All"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-emerald-700 hover:bg-emerald-50 disabled:opacity-45 dark:border-zinc-700 dark:bg-zinc-950 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
            </button>

            {selectedIds.size > 0 && (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={handleDeactivateSelected}
                data-tip={`Deactivate Selected (${selectedIds.size})`}
                aria-label={`Deactivate Selected (${selectedIds.size})`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-950"
              >
                <Ban className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Excel-Style Catalog Table */}
      <div className={EXCEL_TABLE_WRAPPER}>
        {loading ? (
          <div className="space-y-2 p-3.5">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="h-8 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800"
              />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2.5 p-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
            <p>{meta.emptyDescription}</p>
            {statusFilter !== 'deleted' && counts.deleted > 0 && (
              <div className="flex flex-col items-center gap-2 pt-1">
                <p className="text-amber-700 dark:text-amber-300">
                  {counts.deleted} {meta.singular.toLowerCase()} entry is currently in the{' '}
                  <span className="font-semibold">Deleted</span> tab and skipped during Drive
                  sync. Restore it to publish on the website and Android app.
                </p>
                <button
                  type="button"
                  onClick={() => setStatusFilter('deleted')}
                  data-tip={`View Deleted (${counts.deleted})`}
                  aria-label="View deleted items"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className={EXCEL_TABLE}>
              <thead>
                <tr className={EXCEL_THEAD_ROW}>
                  <th className="w-9 bg-zinc-100/80 px-2.5 py-1.5 text-center dark:bg-zinc-900">
                    <button
                      type="button"
                      onClick={toggleSelectAllVisible}
                      data-tip={allVisibleSelected ? 'Deselect All' : 'Select All'}
                      className="flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                      aria-label={allVisibleSelected ? 'Deselect all' : 'Select all'}
                    >
                      {allVisibleSelected ? (
                        <CheckSquare className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                      ) : (
                        <Square className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </th>
                  <th className={EXCEL_TH_INDEX}>#</th>
                  <th className={EXCEL_TH}>Title</th>
                  <th className={EXCEL_TH}>Category</th>
                  {type === 'book' && <th className={EXCEL_TH}>Type</th>}
                  <th className={EXCEL_TH}>Status</th>
                  <th className={`${EXCEL_TH} text-right`}>Actions</th>
                </tr>
              </thead>
              <tbody className={EXCEL_TBODY}>
                {filteredItems.map((item, idx) => {
                  const selected = selectedIds.has(item.id);
                  const isBusy = busyId === item.id;
                  const validUrl = item.sourceUrl.trim() && isSafeHttpUrl(item.sourceUrl);

                  return (
                    <tr
                      key={item.id}
                      className={`${EXCEL_TR} ${
                        selected ? 'bg-indigo-50/70 dark:bg-indigo-950/35' : ''
                      }`}
                    >
                      <td className="bg-zinc-50/70 px-2.5 py-1.5 text-center dark:bg-zinc-950/40">
                        <button
                          type="button"
                          onClick={() => toggleSelectRow(item.id)}
                          data-tip={selected ? 'Deselect' : 'Select'}
                          className="flex items-center justify-center text-zinc-400 hover:text-zinc-800 dark:text-zinc-500 dark:hover:text-zinc-200"
                          aria-label={`Select ${item.title}`}
                        >
                          {selected ? (
                            <CheckSquare className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                          ) : (
                            <Square className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </td>
                      <td className={EXCEL_TD_INDEX}>{item.sortOrder || idx + 1}</td>
                      <td className={EXCEL_TD}>
                        <button
                          type="button"
                          onClick={() => setAnalyticsItem(item)}
                          className="group min-w-0 text-left"
                        >
                          <p className="truncate font-medium text-zinc-900 transition-colors group-hover:text-indigo-600 dark:text-zinc-100 dark:group-hover:text-indigo-400">
                            {item.title}
                          </p>
                          {(item.subtitle || item.sheetName) && (
                            <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                              {item.subtitle || item.id}
                              {item.sheetName ? ` · ${item.sheetName}` : ''}
                            </p>
                          )}
                          {type === 'qb' && (item.linkedBookTitles?.length ?? 0) > 0 && (
                            <p className="mt-0.5 truncate text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                              {item.linkedBookTitles?.join(', ')}
                            </p>
                          )}
                        </button>
                      </td>
                      <td
                        className={`${EXCEL_TD} font-medium text-zinc-700 whitespace-nowrap dark:text-zinc-300`}
                      >
                        {item.category || 'General'}
                      </td>
                      {type === 'book' && (
                        <td className={`${EXCEL_TD} whitespace-nowrap`}>
                          {isPdfOrWordBookItem(item) ? (
                            <select
                              value={item.bookKind === 'summary' ? 'summary' : 'ebook'}
                              disabled={isBusy || item.isDeleted}
                              onChange={(e) =>
                                void handleChangeBookKind(item, e.target.value as BookKind)
                              }
                              aria-label={`Book type for ${item.title}`}
                              className={`h-7 rounded-md border px-2 text-[11px] font-medium focus:outline-none disabled:opacity-55 ${
                                item.bookKind === 'summary'
                                  ? 'border-amber-200 bg-amber-50 text-amber-800 focus:border-amber-400 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300'
                                  : 'border-slate-200 bg-white text-slate-700 focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200'
                              }`}
                            >
                              <option value="ebook">ebook</option>
                              <option value="summary">summary</option>
                            </select>
                          ) : (
                            <span className="text-[11px] text-zinc-400 dark:text-zinc-500">—</span>
                          )}
                        </td>
                      )}
                      <td className={`${EXCEL_TD} whitespace-nowrap`}>
                        <StatusBadge
                          tone={
                            item.isDeleted
                              ? 'suspended'
                              : item.isPublished
                                ? 'published'
                                : 'archive'
                          }
                          label={
                            item.isDeleted
                              ? 'Deleted'
                              : item.isPublished
                                ? 'Active'
                                : 'Inactive'
                          }
                        />
                      </td>
                      <td className={EXCEL_TD}>
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setAnalyticsItem(item)}
                            data-tip="Analytics"
                            aria-label={`Analytics for ${item.title}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-indigo-700 dark:hover:text-indigo-300"
                          >
                            <BarChart3 className="h-3.5 w-3.5" />
                          </button>

                          {type === 'course' && Boolean(item.driveFileId) && !item.isDeleted && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleToggleSheetMode(item)}
                              data-tip={
                                item.splitBySheet || item.sheetName
                                  ? 'Merge as Whole File'
                                  : 'Split into Per-Sheet Courses'
                              }
                              aria-label="Toggle per-sheet mode"
                              className={`inline-flex h-7 w-7 items-center justify-center rounded border ${
                                item.splitBySheet || item.sheetName
                                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950'
                                  : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800'
                              }`}
                            >
                              <Layers className="h-3.5 w-3.5" />
                            </button>
                          )}

                          {(type === 'course' || type === 'qb') && validUrl && (
                            <button
                              type="button"
                              onClick={() => setPreviewItem(item)}
                              data-tip="Preview Spreadsheet"
                              aria-label={`Preview ${item.title}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950"
                            >
                              <FileSpreadsheet className="h-3.5 w-3.5" />
                            </button>
                          )}

                          {item.isDeleted ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRestoreItem(item)}
                              data-tip="Restore"
                              aria-label={`Restore ${item.title}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleTogglePublished(item)}
                              data-tip={item.isPublished ? 'Deactivate' : 'Activate'}
                              aria-label={item.isPublished ? `Deactivate ${item.title}` : `Activate ${item.title}`}
                              className={`inline-flex h-7 w-7 items-center justify-center rounded border transition-colors ${
                                item.isPublished
                                  ? 'border-zinc-200 bg-white text-emerald-600 hover:bg-amber-50 hover:text-amber-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-emerald-400 dark:hover:bg-amber-950/40 dark:hover:text-amber-300'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950'
                              }`}
                            >
                              <Power className="h-3.5 w-3.5" />
                            </button>
                          )}

                          {validUrl && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleCopyLink(item)}
                                data-tip="Copy Source Link"
                                aria-label={`Copy URL for ${item.title}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-500 hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-indigo-700 dark:hover:text-indigo-300"
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </button>
                              <a
                                href={item.sourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                data-tip="Open in Drive"
                                aria-label={`Open ${item.title}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-indigo-700 dark:hover:text-indigo-300"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            data-tip="Edit"
                            aria-label={`Edit ${item.title}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              setDeletingTarget({ item, permanent: Boolean(item.isDeleted) })
                            }
                            data-tip={item.isDeleted ? 'Delete Permanently' : 'Delete'}
                            aria-label={`Delete ${item.title}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:text-zinc-500 dark:hover:bg-red-950/40 dark:hover:text-red-400"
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

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveModal}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-zinc-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {editingId ? `Edit ${meta.singular}` : `Add ${meta.singular}`}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                data-tip="Close"
                aria-label="Close modal"
                className="rounded p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3.5 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Item ID
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingId)}
                    value={form.id}
                    onChange={(e) => setForm({ ...form, id: e.target.value })}
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 disabled:bg-zinc-50 disabled:text-zinc-500 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:disabled:bg-zinc-900 dark:disabled:text-zinc-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Sort Order
                  </label>
                  <input
                    type="number"
                    value={form.sortOrder}
                    onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })}
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Display Title
                </label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Category / Group
                  </label>
                  <input
                    type="text"
                    list={`cat-suggestions-${type}`}
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                  <datalist id={`cat-suggestions-${type}`}>
                    {meta.suggestedCategories.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Subtitle / Filename
                  </label>
                  <input
                    type="text"
                    value={form.subtitle}
                    onChange={(e) => setForm({ ...form, subtitle: e.target.value })}
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Google Drive / Document URL
                </label>
                <input
                  type="url"
                  required
                  value={form.sourceUrl}
                  onChange={(e) => setForm({ ...form, sourceUrl: e.target.value })}
                  placeholder="https://drive.google.com/... or https://docs.google.com/..."
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              {type === 'book' && (
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Book Kind (bookKind)
                  </label>
                  <select
                    value={form.bookKind === 'summary' ? 'summary' : 'ebook'}
                    onChange={(e) =>
                      setForm({ ...form, bookKind: e.target.value as BookKind })
                    }
                    className="mt-1 h-8 w-full max-w-xs rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  >
                    <option value="ebook">ebook (default)</option>
                    <option value="summary">summary</option>
                  </select>
                  <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                    Preserved automatically when re-syncing from Google Drive.
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                    For <strong>summary</strong> files: in <strong>DOCX</strong>, separate summaries with standalone <code className="font-mono">###SUMMARY###</code> lines (takes priority and is hidden) or top-level <code className="font-mono">Heading 1</code> (excluding document Title; never H2/H3/bold). In <strong>PDF</strong>, use standalone <code className="font-mono">###SUMMARY###</code> lines.
                  </p>
                </div>
              )}

              {type === 'course' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Sheet Name (optional, for multi-sheet files)
                    </label>
                    <input
                      type="text"
                      value={form.sheetName || ''}
                      onChange={(e) => setForm({ ...form, sheetName: e.target.value })}
                      placeholder="Leave blank for whole file"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Stable Course Key (Android match)
                    </label>
                    <input
                      type="text"
                      value={form.courseKey || ''}
                      onChange={(e) => setForm({ ...form, courseKey: e.target.value })}
                      placeholder="Auto-normalized from title"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                </div>
              )}

              {type === 'qb' && (
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-zinc-800 dark:text-zinc-200">
                        Linked eBooks ({form.linkedBookIds?.length ?? 0} selected)
                      </label>
                    </div>
                    {(form.linkedBookIds?.length ?? 0) > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            linkedBookIds: [],
                            linkedBookTitles: [],
                          }))
                        }
                        data-tip="Clear Linked eBooks"
                        aria-label="Clear Linked eBooks"
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                      >
                        <Eraser className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="relative mt-2">
                    <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-400" />
                    <input
                      type="search"
                      value={bookSearchQuery}
                      onChange={(e) => setBookSearchQuery(e.target.value)}
                      placeholder="Search active books..."
                      className="h-7 w-full rounded border border-zinc-200 bg-white pl-6 pr-2 text-[11px] text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                    />
                  </div>

                  <div className="mt-2 max-h-36 overflow-y-auto rounded-md border border-zinc-200 bg-white p-1 dark:border-zinc-800 dark:bg-zinc-900">
                    {selectableBooks.length === 0 ? (
                      <p className="py-3 text-center text-[11px] text-zinc-500 dark:text-zinc-400">
                        {activeBooks.length === 0
                          ? 'No active books found.'
                          : 'No books match your search.'}
                      </p>
                    ) : (
                      <div className="space-y-0.5">
                        {selectableBooks.map((book) => {
                          const checked = (form.linkedBookIds ?? []).includes(book.id);
                          return (
                            <label
                              key={book.id}
                              className={`flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-xs transition-colors ${
                                checked
                                  ? 'bg-indigo-50/80 text-indigo-950 dark:bg-indigo-950/40 dark:text-indigo-200'
                                  : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/60'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleLinkedBook(book.id, book.title)}
                                  className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
                                />
                                <span className="truncate font-medium">{book.title}</span>
                              </div>
                              <span className="shrink-0 text-[10px] text-zinc-400">
                                {book.inactive ? 'Inactive' : book.category}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <label className="inline-flex cursor-pointer items-center gap-2 pt-1 text-xs text-zinc-700 dark:text-zinc-300">
                <input
                  type="checkbox"
                  checked={form.isPublished}
                  onChange={(e) => setForm({ ...form, isPublished: e.target.checked })}
                  className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500 dark:border-zinc-700 dark:bg-zinc-950"
                />
                Active (published in app)
              </label>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingModal}
                className="h-8 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {savingModal ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      <CatalogItemAnalyticsDrawer
        item={analyticsItem}
        users={users}
        onClose={() => setAnalyticsItem(null)}
      />

      <ExcelSheetPreviewModal
        target={previewItem}
        onClose={() => setPreviewItem(null)}
      />

      <ConfirmDialog
        open={Boolean(deletingTarget)}
        title={
          deletingTarget?.permanent
            ? `Permanently Delete ${meta.singular}?`
            : `Delete ${meta.singular}?`
        }
        description={
          deletingTarget?.permanent
            ? `Permanently delete "${deletingTarget.item.title}" (${deletingTarget.item.id}) from Firestore? If the file still exists in Google Drive, Sync Drive will re-import it.`
            : `Soft-delete "${deletingTarget?.item.title}" (${deletingTarget?.item.id})? It will be marked isDeleted: true and isPublished: false so Drive rescans won't bring it back and the Android app hides it.`
        }
        confirmLabel={deletingTarget?.permanent ? 'Delete Forever' : 'Soft Delete'}
        loading={Boolean(deletingTarget && busyId === deletingTarget.item.id)}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingTarget(null)}
      />
    </div>
  );
}
