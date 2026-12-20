import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  HardDrive,
  LayoutPanelTop,
  Pencil,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  extractDriveFileId,
  listDriveFolderFiles,
  stripFileExtension,
} from '../../services/driveService';
import {
  deleteContentCatalogItem,
  permanentlyDeleteContentCatalogItem,
  restoreContentCatalogItem,
  togglePosterActive,
  upsertPosterCatalogItem,
} from '../../services/memorizerService';
import {
  computeSha256Hex,
  downloadPosterDriveBuffer,
  downloadPosterExcelTemplate,
  isPosterDriveFile,
  parsePosterFileBuffer,
  parsePosterJsonSafe,
  type ParsedPosterFileResult,
} from '../../services/posterParser';
import type {
  ContentCatalogItem,
  DriveFileItem,
  PosterEntry,
  PosterValidationWarning,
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
import { ConfirmDialog } from '../ConfirmDialog';
import { StatusBadge } from '../StatusBadge';

type StatusFilter = 'all' | 'active' | 'inactive' | 'deleted';
type PosterPreviewMode = 'compact' | 'phone' | 'exam';

interface PostersCatalogViewProps {
  folderUrl: string;
  extraFolderUrls?: string[];
  loading: boolean;
  items: ContentCatalogItem[];
  catalogError: string | null;
  onItemsChange: (next: ContentCatalogItem[]) => void;
  onCatalogVersionBumped: (nextVersion: number | null) => void;
  onRetryLoad: () => void;
  onOpenSources: () => void;
}

interface PendingUploadDraft {
  fileName: string;
  driveFileId: string;
  sourceUrl: string;
  title: string;
  groupName: string;
  isActive: boolean;
  contentHash: string;
  driveModifiedTime: string;
  existingItem?: ContentCatalogItem;
  parsed: ParsedPosterFileResult;
}

interface DriveChangeSummary {
  newFiles: DriveFileItem[];
  modifiedFiles: DriveFileItem[];
  totalPosterFiles: number;
  checkedAt: number;
}

function formatShortHash(hash?: string): string {
  if (!hash) return '—';
  return hash.length > 12 ? `${hash.slice(0, 8)}…${hash.slice(-4)}` : hash;
}

function formatUpdatedAt(val: ContentCatalogItem['updatedAt']): string {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return new Date(val).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return formatDateTime(val);
}

export function PostersCatalogView({
  folderUrl,
  extraFolderUrls = [],
  loading,
  items,
  catalogError,
  onItemsChange,
  onCatalogVersionBumped,
  onRetryLoad,
  onOpenSources,
}: PostersCatalogViewProps) {
  const { user, driveAccessToken, reconnectGoogleDrive, reconnectingDrive } = useAuth();
  const { showToast } = useToast();
  const theme = SECTION_THEME.posters_catalog;

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [groupFilter, setGroupFilter] = useState<string>('all');

  const [scanningDrive, setScanningDrive] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [driveScanError, setDriveScanError] = useState<string | null>(null);
  const [driveChanges, setDriveChanges] = useState<DriveChangeSummary | null>(null);
  const [lastWarnings, setLastWarnings] = useState<PosterValidationWarning[]>([]);
  const [showWarningsExpanded, setShowWarningsExpanded] = useState(true);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [deletingTarget, setDeletingTarget] = useState<{
    item: ContentCatalogItem;
    permanent: boolean;
  } | null>(null);

  const [previewItem, setPreviewItem] = useState<ContentCatalogItem | null>(null);
  const [previewMode, setPreviewMode] = useState<PosterPreviewMode>('phone');
  const [previewSearch, setPreviewSearch] = useState('');
  const [showRawJson, setShowRawJson] = useState(false);

  const [uploadDraft, setUploadDraft] = useState<PendingUploadDraft | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [singleLinkOpen, setSingleLinkOpen] = useState(false);
  const [singleLinkUrl, setSingleLinkUrl] = useState('');
  const [loadingSingleLink, setLoadingSingleLink] = useState(false);

  const [editingMeta, setEditingMeta] = useState<{
    item: ContentCatalogItem;
    title: string;
    groupName: string;
    sortOrder: string;
    isActive: boolean;
  } | null>(null);
  const [savingMeta, setSavingMeta] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const autoCheckInFlightRef = useRef(false);

  const allFolderUrls = useMemo(() => {
    const urls = [folderUrl, ...extraFolderUrls].map((u) => u.trim()).filter(Boolean);
    return Array.from(new Set(urls));
  }, [folderUrl, extraFolderUrls]);

  const posterItems = useMemo(
    () => items.filter((item) => item.type === 'poster'),
    [items]
  );

  const activePosterItems = useMemo(
    () => posterItems.filter((item) => !item.isDeleted),
    [posterItems]
  );

  const deletedPosterCount = useMemo(
    () => posterItems.filter((item) => item.isDeleted).length,
    [posterItems]
  );

  const totalPosterEntries = useMemo(
    () =>
      activePosterItems.reduce(
        (sum, item) => sum + (item.posterCount ?? parsePosterJsonSafe(item.parsedJson).length),
        0
      ),
    [activePosterItems]
  );

  const groupOptions = useMemo(() => {
    const set = new Set<string>();
    activePosterItems.forEach((item) => {
      const g = (item.groupName || item.category || '').trim();
      if (g) set.add(g);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activePosterItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return posterItems.filter((item) => {
      const isDel = Boolean(item.isDeleted);
      const isAct = typeof item.isActive === 'boolean' ? item.isActive : item.isPublished;
      if (statusFilter === 'deleted' && !isDel) return false;
      if (statusFilter !== 'deleted' && isDel) return false;
      if (statusFilter === 'active' && !isAct) return false;
      if (statusFilter === 'inactive' && isAct) return false;
      if (groupFilter !== 'all') {
        const g = (item.groupName || item.category || '').trim();
        if (g !== groupFilter) return false;
      }
      if (q) {
        const hay = `${item.title} ${item.fileName ?? ''} ${item.groupName ?? ''} ${item.driveFileId ?? ''} ${item.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [posterItems, statusFilter, groupFilter, searchQuery]);

  const existingByDriveId = useMemo(() => {
    const map = new Map<string, ContentCatalogItem>();
    activePosterItems.forEach((item) => {
      const id =
        item.driveFileId?.trim() ||
        (item.sourceUrl && !item.sourceUrl.includes('/drive/folders/')
          ? extractDriveFileId(item.sourceUrl) ?? ''
          : '');
      if (id) map.set(id, item);
    });
    return map;
  }, [activePosterItems]);

  const findExistingForFile = useCallback(
    (driveFile: DriveFileItem): ContentCatalogItem | undefined => {
      if (existingByDriveId.has(driveFile.id)) return existingByDriveId.get(driveFile.id);
      const lowerName = driveFile.name.trim().toLowerCase();
      return activePosterItems.find(
        (item) => item.fileName && item.fileName.trim().toLowerCase() === lowerName
      );
    },
    [existingByDriveId, activePosterItems]
  );

  const scanDriveForChanges = useCallback(
    async (silent = false) => {
      if (allFolderUrls.length === 0 || autoCheckInFlightRef.current) return;
      autoCheckInFlightRef.current = true;
      if (!silent) setScanningDrive(true);
      setDriveScanError(null);

      try {
        const filesById = new Map<string, DriveFileItem>();
        for (const url of allFolderUrls) {
          const files = await listDriveFolderFiles(url, driveAccessToken, {
            includeSubfolders: true,
          });
          files.filter(isPosterDriveFile).forEach((f) => {
            if (!filesById.has(f.id)) filesById.set(f.id, f);
          });
        }

        const posterFiles = Array.from(filesById.values());
        const newFiles: DriveFileItem[] = [];
        const modifiedFiles: DriveFileItem[] = [];

        posterFiles.forEach((file) => {
          const existing = findExistingForFile(file);
          if (!existing) {
            newFiles.push(file);
            return;
          }
          if (
            file.modifiedTime &&
            (!existing.driveModifiedTime || existing.driveModifiedTime !== file.modifiedTime)
          ) {
            modifiedFiles.push(file);
          }
        });

        setDriveChanges({
          newFiles,
          modifiedFiles,
          totalPosterFiles: posterFiles.length,
          checkedAt: Date.now(),
        });

        if (!silent) {
          if (newFiles.length === 0 && modifiedFiles.length === 0) {
            showToast(
              'Drive posters checked',
              'success',
              `${posterFiles.length} file(s) scanned — no pending changes detected.`
            );
          } else {
            showToast(
              `Found ${newFiles.length} new & ${modifiedFiles.length} updated file(s)`,
              'info',
              'Click "Sync Drive" to update Firestore and bump catalogVersion.'
            );
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to scan Posters Drive folder.';
        setDriveScanError(msg);
        if (!silent) showToast('Drive scan failed', 'error', msg);
      } finally {
        autoCheckInFlightRef.current = false;
        if (!silent) setScanningDrive(false);
      }
    },
    [allFolderUrls, driveAccessToken, findExistingForFile, showToast]
  );

  useEffect(() => {
    if (!loading && allFolderUrls.length > 0) {
      void scanDriveForChanges(true);
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible' && allFolderUrls.length > 0) {
        void scanDriveForChanges(true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [loading, allFolderUrls.length, scanDriveForChanges]);

  const handleSyncDriveFolder = async () => {
    if (!user?.uid || allFolderUrls.length === 0) return;
    setSyncingAll(true);
    setDriveScanError(null);
    const adminActor = user.displayName || user.email || user.uid;

    try {
      const filesById = new Map<string, DriveFileItem>();
      for (const url of allFolderUrls) {
        const files = await listDriveFolderFiles(url, driveAccessToken, {
          includeSubfolders: true,
        });
        files.filter(isPosterDriveFile).forEach((f) => {
          if (!filesById.has(f.id)) filesById.set(f.id, f);
        });
      }

      const posterFiles = Array.from(filesById.values());
      if (posterFiles.length === 0) {
        showToast('No poster files found', 'info', 'Upload .xlsx, Google Sheets, .csv, or .docx files to the folder.');
        setDriveChanges({ newFiles: [], modifiedFiles: [], totalPosterFiles: 0, checkedAt: Date.now() });
        return;
      }

      const nextWarnings: PosterValidationWarning[] = [];
      const updatedMap = new Map<string, ContentCatalogItem>(items.map((i) => [i.id, i]));
      let addedCount = 0;
      let updatedCount = 0;
      let skippedUnchanged = 0;
      let omittedJsonCount = 0;
      let lastNextVersion: number | null = null;

      for (let i = 0; i < posterFiles.length; i += 1) {
        const file = posterFiles[i];
        const existing = findExistingForFile(file);

        // Skip downloading when Drive modifiedTime matches and we already have a SHA-256 hash
        if (
          existing &&
          file.modifiedTime &&
          existing.driveModifiedTime === file.modifiedTime &&
          Boolean(existing.contentHash)
        ) {
          skippedUnchanged += 1;
          continue;
        }

        const buffer = await downloadPosterDriveBuffer(file.id, file.mimeType, driveAccessToken);
        const contentHash = await computeSha256Hex(buffer);

        if (existing && existing.contentHash === contentHash) {
          skippedUnchanged += 1;
          continue;
        }

        const parsed = await parsePosterFileBuffer(buffer, file.name, file.mimeType);
        nextWarnings.push(...parsed.warnings);

        const defaultTitle = existing?.title || stripFileExtension(file.name) || file.name;
        const defaultGroup = existing?.groupName || parsed.defaultGroupName || 'General';
        const isActive =
          existing && typeof existing.isActive === 'boolean'
            ? existing.isActive
            : existing
              ? existing.isPublished
              : true;

        const result = await upsertPosterCatalogItem(
          {
            docId: existing?.id,
            title: defaultTitle,
            groupName: defaultGroup,
            fileName: file.name,
            driveFileId: file.id,
            sourceUrl: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
            isActive,
            contentHash,
            driveModifiedTime: file.modifiedTime || '',
            existingRevision: existing?.revision,
            posters: parsed.posters,
            sortOrder: existing?.sortOrder ?? posterItems.length + i + 1,
          },
          adminActor,
          user.uid,
          { bumpVersion: false }
        );

        if (result.parsedJsonOmitted) omittedJsonCount += 1;
        updatedMap.set(result.item.id, result.item);
        if (existing) updatedCount += 1;
        else addedCount += 1;
      }

      if (addedCount > 0 || updatedCount > 0) {
        const { bumpCatalogVersion } = await import('../../services/memorizerService');
        lastNextVersion = await bumpCatalogVersion(user.uid);
        onCatalogVersionBumped(lastNextVersion);
        onItemsChange(
          Array.from(updatedMap.values()).sort(
            (a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)
          )
        );
      }

      setLastWarnings(nextWarnings);
      if (nextWarnings.length > 0) setShowWarningsExpanded(true);
      setDriveChanges({
        newFiles: [],
        modifiedFiles: [],
        totalPosterFiles: posterFiles.length,
        checkedAt: Date.now(),
      });

      const summary = [
        `${addedCount} added`,
        `${updatedCount} updated`,
        skippedUnchanged > 0 ? `${skippedUnchanged} unchanged` : '',
        nextWarnings.length > 0 ? `${nextWarnings.length} warning(s)` : '',
        omittedJsonCount > 0 ? `${omittedJsonCount} exceeded 850KB JSON limit` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      showToast(
        addedCount > 0 || updatedCount > 0
          ? 'Posters synced to Firestore'
          : 'All posters already up to date',
        addedCount > 0 || updatedCount > 0 ? 'success' : 'info',
        lastNextVersion ? `${summary} · v${lastNextVersion}` : summary
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Poster sync failed.';
      setDriveScanError(msg);
      showToast('Poster sync failed', 'error', msg);
    } finally {
      setSyncingAll(false);
    }
  };

  const handleResyncSingleItem = async (item: ContentCatalogItem) => {
    if (!user?.uid) return;
    const driveRef = item.driveFileId || item.sourceUrl;
    if (!driveRef) {
      showToast('No Drive file link', 'error', 'This poster collection has no Drive source URL.');
      return;
    }

    setBusyId(item.id);
    const adminActor = user.displayName || user.email || user.uid;
    try {
      const isSheet = item.sourceUrl.includes('docs.google.com/spreadsheets');
      const isDoc = item.sourceUrl.includes('docs.google.com/document');
      const mimeType = isSheet
        ? 'application/vnd.google-apps.spreadsheet'
        : isDoc
          ? 'application/vnd.google-apps.document'
          : undefined;
      const buffer = await downloadPosterDriveBuffer(driveRef, mimeType, driveAccessToken);
      const contentHash = await computeSha256Hex(buffer);

      if (item.contentHash && item.contentHash === contentHash) {
        showToast('No changes detected', 'info', 'SHA-256 hash matches the synced version.');
        return;
      }

      const fileName = item.fileName || `${item.title}.xlsx`;
      const parsed = await parsePosterFileBuffer(buffer, fileName, mimeType);
      const res = await upsertPosterCatalogItem(
        {
          docId: item.id,
          title: item.title,
          groupName: item.groupName || parsed.defaultGroupName || 'General',
          fileName,
          driveFileId: item.driveFileId,
          sourceUrl: item.sourceUrl,
          isActive: typeof item.isActive === 'boolean' ? item.isActive : item.isPublished,
          contentHash,
          driveModifiedTime: '',
          existingRevision: item.revision,
          posters: parsed.posters,
          sortOrder: item.sortOrder,
        },
        adminActor,
        user.uid
      );

      setLastWarnings(parsed.warnings);
      onItemsChange(items.map((x) => (x.id === item.id ? res.item : x)));
      onCatalogVersionBumped(res.nextVersion);
      showToast(
        `Updated "${item.title}" (rev ${res.item.revision})`,
        res.parsedJsonOmitted ? 'info' : 'success',
        res.parsedJsonOmitted
          ? 'File exceeded 850KB JSON cap — saved metadata without parsedJson.'
          : `${parsed.posters.length} poster(s) synced${parsed.warnings.length ? ` · ${parsed.warnings.length} warning(s)` : ''}`
      );
    } catch (err) {
      showToast('Re-sync failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleLocalFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      const contentHash = await computeSha256Hex(buffer);
      const parsed = await parsePosterFileBuffer(buffer, file.name, file.type);
      const existing = activePosterItems.find(
        (i) => i.fileName?.toLowerCase() === file.name.toLowerCase()
      );
      setUploadDraft({
        fileName: file.name,
        driveFileId: existing?.driveFileId || '',
        sourceUrl: existing?.sourceUrl || '',
        title: existing?.title || stripFileExtension(file.name) || file.name,
        groupName: existing?.groupName || parsed.defaultGroupName || 'General',
        isActive: existing ? (existing.isActive ?? existing.isPublished) : true,
        contentHash,
        driveModifiedTime: new Date(file.lastModified).toISOString(),
        existingItem: existing,
        parsed,
      });
    } catch (err) {
      showToast('Could not parse file', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleLoadSingleDriveLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = singleLinkUrl.trim();
    if (!cleanUrl || !isSafeHttpUrl(cleanUrl)) {
      showToast('Enter a valid Drive / Google Sheet URL', 'error');
      return;
    }
    const fileId = extractDriveFileId(cleanUrl);
    if (!fileId) {
      showToast('Could not detect a Drive file ID in this URL', 'error');
      return;
    }
    setLoadingSingleLink(true);
    try {
      const isSheet = cleanUrl.includes('docs.google.com/spreadsheets');
      const isDoc = cleanUrl.includes('docs.google.com/document');
      const mimeType = isSheet
        ? 'application/vnd.google-apps.spreadsheet'
        : isDoc
          ? 'application/vnd.google-apps.document'
          : undefined;
      const buffer = await downloadPosterDriveBuffer(fileId, mimeType, driveAccessToken);
      const contentHash = await computeSha256Hex(buffer);
      const inferredName = isDoc ? `posters_${fileId.slice(0, 6)}.docx` : `posters_${fileId.slice(0, 6)}.xlsx`;
      const parsed = await parsePosterFileBuffer(buffer, inferredName, mimeType);
      const existing = existingByDriveId.get(fileId);
      setSingleLinkOpen(false);
      setSingleLinkUrl('');
      setUploadDraft({
        fileName: existing?.fileName || inferredName,
        driveFileId: fileId,
        sourceUrl: cleanUrl,
        title: existing?.title || parsed.defaultGroupName || 'Poster Collection',
        groupName: existing?.groupName || parsed.defaultGroupName || 'General',
        isActive: existing ? (existing.isActive ?? existing.isPublished) : true,
        contentHash,
        driveModifiedTime: '',
        existingItem: existing,
        parsed,
      });
    } catch (err) {
      showToast('Failed to load Drive file', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoadingSingleLink(false);
    }
  };

  const handleConfirmSaveDraft = async () => {
    if (!user?.uid || !uploadDraft) return;
    if (!uploadDraft.title.trim()) {
      showToast('Title is required', 'error');
      return;
    }
    setSavingDraft(true);
    const adminActor = user.displayName || user.email || user.uid;
    try {
      const result = await upsertPosterCatalogItem(
        {
          docId: uploadDraft.existingItem?.id,
          title: uploadDraft.title.trim(),
          groupName: uploadDraft.groupName.trim() || 'General',
          fileName: uploadDraft.fileName,
          driveFileId: uploadDraft.driveFileId,
          sourceUrl: uploadDraft.sourceUrl,
          isActive: uploadDraft.isActive,
          contentHash: uploadDraft.contentHash,
          driveModifiedTime: uploadDraft.driveModifiedTime,
          existingRevision: uploadDraft.existingItem?.revision,
          posters: uploadDraft.parsed.posters,
          sortOrder: uploadDraft.existingItem?.sortOrder ?? posterItems.length + 1,
        },
        adminActor,
        user.uid
      );

      setLastWarnings(uploadDraft.parsed.warnings);
      const exists = items.some((x) => x.id === result.item.id);
      onItemsChange(
        exists
          ? items.map((x) => (x.id === result.item.id ? result.item : x))
          : [...items, result.item]
      );
      onCatalogVersionBumped(result.nextVersion);
      setUploadDraft(null);
      showToast(
        exists ? 'Poster collection updated' : 'Poster collection published',
        result.parsedJsonOmitted ? 'info' : 'success',
        result.parsedJsonOmitted
          ? 'JSON exceeded 850KB — saved without inline parsedJson.'
          : `${result.item.posterCount ?? 0} poster(s) · rev ${result.item.revision}`
      );
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingDraft(false);
    }
  };

  const handleToggleActive = async (item: ContentCatalogItem) => {
    if (!user?.uid) return;
    const current = typeof item.isActive === 'boolean' ? item.isActive : item.isPublished;
    const next = !current;
    setBusyId(item.id);
    const adminActor = user.displayName || user.email || user.uid;
    try {
      const { nextVersion, updatedAt } = await togglePosterActive(
        item.id,
        next,
        adminActor,
        user.uid
      );
      onItemsChange(
        items.map((x) =>
          x.id === item.id ? { ...x, isActive: next, isPublished: next, updatedAt } : x
        )
      );
      onCatalogVersionBumped(nextVersion);
      showToast(next ? 'Poster collection activated' : 'Poster collection paused', 'success');
    } catch (err) {
      showToast('Update failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.uid || !editingMeta) return;
    if (!editingMeta.title.trim()) {
      showToast('Title is required', 'error');
      return;
    }
    setSavingMeta(true);
    const adminActor = user.displayName || user.email || user.uid;
    try {
      const existingPosters = parsePosterJsonSafe(editingMeta.item.parsedJson);
      const parsedSort = Number(editingMeta.sortOrder);
      const res = await upsertPosterCatalogItem(
        {
          docId: editingMeta.item.id,
          title: editingMeta.title.trim(),
          groupName: editingMeta.groupName.trim() || 'General',
          fileName: editingMeta.item.fileName || editingMeta.item.subtitle || `${editingMeta.title}.xlsx`,
          driveFileId: editingMeta.item.driveFileId,
          sourceUrl: editingMeta.item.sourceUrl,
          isActive: editingMeta.isActive,
          contentHash: editingMeta.item.contentHash || '',
          driveModifiedTime: editingMeta.item.driveModifiedTime || '',
          existingRevision: editingMeta.item.revision,
          posters: existingPosters,
          sortOrder: Number.isFinite(parsedSort) ? parsedSort : editingMeta.item.sortOrder,
        },
        adminActor,
        user.uid
      );
      onItemsChange(items.map((x) => (x.id === res.item.id ? res.item : x)));
      onCatalogVersionBumped(res.nextVersion);
      setEditingMeta(null);
      showToast('Poster metadata saved', 'success');
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingMeta(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!user?.uid || !deletingTarget) return;
    const { item, permanent } = deletingTarget;
    setDeletingTarget(null);
    setBusyId(item.id);
    const adminActor = user.displayName || user.email || user.uid;
    try {
      if (permanent) {
        const nextVersion = await permanentlyDeleteContentCatalogItem(item.id, user.uid);
        onItemsChange(items.filter((x) => x.id !== item.id));
        onCatalogVersionBumped(nextVersion);
        showToast('Poster collection deleted permanently', 'success');
      } else {
        const nextVersion = await deleteContentCatalogItem(item.id, adminActor, user.uid);
        onItemsChange(
          items.map((x) =>
            x.id === item.id ? { ...x, isDeleted: true, isActive: false, isPublished: false } : x
          )
        );
        onCatalogVersionBumped(nextVersion);
        showToast('Moved to deleted', 'success');
      }
    } catch (err) {
      showToast('Delete failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleRestore = async (item: ContentCatalogItem) => {
    if (!user?.uid) return;
    setBusyId(item.id);
    const adminActor = user.displayName || user.email || user.uid;
    try {
      const nextVersion = await restoreContentCatalogItem(item.id, adminActor, user.uid);
      onItemsChange(items.map((x) => (x.id === item.id ? { ...x, isDeleted: false } : x)));
      onCatalogVersionBumped(nextVersion);
      showToast('Poster collection restored', 'success');
    } catch (err) {
      showToast('Restore failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const previewPosters = useMemo(() => {
    if (!previewItem) return [];
    const list = parsePosterJsonSafe(previewItem.parsedJson);
    const q = previewSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((p) => {
      const hay = `${p.id} ${p.title} ${p.group} ${p.collection} ${p.source} ${p.keywords.join(' ')} ${p.mainIdea}`.toLowerCase();
      return hay.includes(q);
    });
  }, [previewItem, previewSearch]);

  const pendingDriveCount =
    (driveChanges?.newFiles.length ?? 0) + (driveChanges?.modifiedFiles.length ?? 0);

  return (
    <div className="space-y-3.5">
      {/* Hidden local file picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv,.tsv,.docx"
        onChange={handleLocalFilePicked}
        className="hidden"
      />

      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200/85 bg-white px-4 py-3 dark:border-slate-800 dark:bg-[#11141B]">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className={`inline-flex h-7 w-7 items-center justify-center rounded-lg ${theme.iconChip}`}>
            <LayoutPanelTop className="h-3.5 w-3.5" />
          </span>
          <h2 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
            Posters
          </h2>
          <span className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-700 tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            {activePosterItems.length} file(s) · {totalPosterEntries} poster(s)
          </span>
          {driveChanges && (
            <span className="hidden text-[11px] text-slate-400 sm:inline tabular-nums dark:text-slate-500">
              Drive checked {new Date(driveChanges.checkedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={downloadPosterExcelTemplate}
            aria-label="Download Poster Excel Template"
            data-tip="Download Excel Template"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setSingleLinkOpen(true)}
            aria-label="Import from Drive URL"
            data-tip="Import Single Drive Link"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors ${theme.softBtn}`}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Upload</span>
          </button>

          {allFolderUrls.length > 0 ? (
            <button
              type="button"
              disabled={syncingAll || scanningDrive}
              onClick={handleSyncDriveFolder}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors disabled:opacity-60 ${theme.solidBtn}`}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingAll || scanningDrive ? 'animate-spin' : ''}`} />
              <span>{syncingAll ? 'Syncing...' : 'Sync Drive'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenSources}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors ${theme.solidBtn}`}
            >
              <FolderKanban className="h-3.5 w-3.5" />
              <span>Set Folder</span>
            </button>
          )}
        </div>
      </div>

      {/* Missing Drive folder callout */}
      {allFolderUrls.length === 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-fuchsia-200/80 bg-fuchsia-50/70 px-4 py-3 dark:border-fuchsia-900/60 dark:bg-fuchsia-950/30">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-fuchsia-950 dark:text-fuchsia-200">
              No Posters Google Drive folder connected yet.
            </p>
            <p className="mt-0.5 text-[11px] text-fuchsia-800/80 dark:text-fuchsia-300/80">
              Add your <code className="rounded bg-white/80 px-1 font-mono dark:bg-slate-900/70">postersDriveUrl</code> in Drive Sources for auto-sync, or upload .xlsx / .csv / .docx files directly.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSources}
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-medium ${theme.solidBtn}`}
          >
            <FolderKanban className="h-3.5 w-3.5" />
            <span>Open Drive Sources</span>
          </button>
        </div>
      )}

      {/* Pending Drive auto-detect banner */}
      {pendingDriveCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-2.5 dark:border-emerald-800/70 dark:bg-emerald-950/40">
          <div className="flex items-center gap-2 text-xs text-emerald-900 dark:text-emerald-200">
            <Sparkles className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>
              <strong>{driveChanges?.newFiles.length ?? 0}</strong> new and{' '}
              <strong>{driveChanges?.modifiedFiles.length ?? 0}</strong> modified poster file(s) detected on Drive.
            </span>
          </div>
          <button
            type="button"
            disabled={syncingAll}
            onClick={handleSyncDriveFolder}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            <RefreshCw className={`h-3 w-3 ${syncingAll ? 'animate-spin' : ''}`} />
            <span>Sync Changes</span>
          </button>
        </div>
      )}

      {/* Drive Error Banner */}
      {driveScanError && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{driveScanError}</span>
          </div>
          <div className="flex items-center gap-1.5">
            {!driveAccessToken && (
              <button
                type="button"
                disabled={reconnectingDrive}
                onClick={reconnectGoogleDrive}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300"
              >
                <HardDrive className="h-3 w-3" />
                <span>{reconnectingDrive ? 'Connecting...' : 'Reconnect Drive'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setDriveScanError(null)}
              className="rounded p-1 text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-900/50"
              aria-label="Dismiss error"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Catalog Load Error */}
      {catalogError && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200">
          <span>{catalogError}</span>
          <button
            type="button"
            onClick={onRetryLoad}
            className="rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
          >
            Retry
          </button>
        </div>
      )}

      {/* Validation Warnings Banner */}
      {lastWarnings.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 dark:border-amber-800/70 dark:bg-amber-950/40">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowWarningsExpanded((prev) => !prev)}
              className="flex items-center gap-2 text-left text-xs font-semibold text-amber-900 dark:text-amber-200"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>{lastWarnings.length} row validation warning(s) from last parse</span>
            </button>
            <button
              type="button"
              onClick={() => setLastWarnings([])}
              className="rounded p-1 text-amber-600 hover:bg-amber-100 dark:text-amber-400 dark:hover:bg-amber-900/50"
              aria-label="Clear warnings"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {showWarningsExpanded && (
            <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto border-t border-amber-200/70 pt-2 text-[11px] text-amber-900/90 dark:border-amber-800/60 dark:text-amber-200/90">
              {lastWarnings.slice(0, 30).map((w, idx) => (
                <li key={`${w.sheetName}-${w.rowNumber ?? idx}-${idx}`} className="font-mono">
                  {w.message}
                </li>
              ))}
              {lastWarnings.length > 30 && (
                <li className="italic">+ {lastWarnings.length - 30} more warning(s)</li>
              )}
            </ul>
          )}
        </div>
      )}

      {/* Search & Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 dark:border-slate-800 dark:bg-[#11141B]">
        <div className="relative min-w-[200px] flex-1 max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search poster collection, file, or group..."
            className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50/70 pl-8 pr-3 text-xs text-slate-900 focus:border-fuchsia-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            aria-label="Filter by group"
            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-fuchsia-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <option value="all">All groups ({groupOptions.length})</option>
            {groupOptions.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-900">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'active', label: 'Active' },
                { id: 'inactive', label: 'Inactive' },
                { id: 'deleted', label: `Deleted${deletedPosterCount ? ` (${deletedPosterCount})` : ''}` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  statusFilter === opt.id
                    ? 'bg-white text-fuchsia-700 shadow-xs dark:bg-slate-800 dark:text-fuchsia-300'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Collections Table */}
      <div className={EXCEL_TABLE_WRAPPER}>
        <div className="overflow-x-auto">
          <table className={EXCEL_TABLE}>
            <thead>
              <tr className={EXCEL_THEAD_ROW}>
                <th className={EXCEL_TH_INDEX}>#</th>
                <th className={`${EXCEL_TH} min-w-[230px]`}>Collection & File</th>
                <th className={EXCEL_TH}>Group</th>
                <th className={EXCEL_TH}>Posters</th>
                <th className={EXCEL_TH}>Rev</th>
                <th className={EXCEL_TH}>Hash / Updated</th>
                <th className={EXCEL_TH}>Status</th>
                <th className={`${EXCEL_TH} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody className={EXCEL_TBODY}>
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-xs text-slate-400">
                    Loading poster collections...
                  </td>
                </tr>
              ) : filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center">
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      No poster collections found.
                    </p>
                    <p className="mt-1 text-[11px] text-slate-400">
                      Upload an Excel (.xlsx), CSV, or Word (.docx) file, or sync your Google Drive folder.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredItems.map((item, idx) => {
                  const isAct =
                    typeof item.isActive === 'boolean' ? item.isActive : item.isPublished;
                  const count =
                    item.posterCount ?? parsePosterJsonSafe(item.parsedJson).length;
                  const hasValidUrl = Boolean(item.sourceUrl && isSafeHttpUrl(item.sourceUrl));
                  const busy = busyId === item.id;

                  return (
                    <tr key={item.id} className={EXCEL_TR}>
                      <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                      <td className={EXCEL_TD}>
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 dark:text-slate-100">
                            {item.title || item.id}
                          </p>
                          <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                            <FileText className="h-3 w-3 shrink-0" />
                            <span className="truncate">{item.fileName || item.subtitle || item.id}</span>
                          </p>
                        </div>
                      </td>
                      <td className={`${EXCEL_TD} whitespace-nowrap`}>
                        <span className="rounded-md border border-fuchsia-200/80 bg-fuchsia-50 px-2 py-0.5 text-[11px] font-medium text-fuchsia-700 dark:border-fuchsia-800/60 dark:bg-fuchsia-950/50 dark:text-fuchsia-300">
                          {item.groupName || item.category || 'General'}
                        </span>
                      </td>
                      <td className={`${EXCEL_TD} tabular-nums whitespace-nowrap font-medium text-slate-800 dark:text-slate-200`}>
                        {count}
                        {!item.parsedJson && (
                          <span
                            className="ml-1.5 text-[10px] font-normal text-amber-600 dark:text-amber-400"
                            data-tip="Inline parsedJson omitted (size > 850KB)"
                          >
                            link-only
                          </span>
                        )}
                      </td>
                      <td className={`${EXCEL_TD} tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300`}>
                        r{item.revision ?? 1}
                      </td>
                      <td className={`${EXCEL_TD} whitespace-nowrap`}>
                        <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {formatShortHash(item.contentHash)}
                        </p>
                        <p className="text-[10px] text-slate-400 tabular-nums">
                          {formatUpdatedAt(item.updatedAt)}
                        </p>
                      </td>
                      <td className={`${EXCEL_TD} whitespace-nowrap`}>
                        <StatusBadge
                          tone={item.isDeleted ? 'suspended' : isAct ? 'published' : 'archive'}
                          label={item.isDeleted ? 'Deleted' : isAct ? 'Active' : 'Inactive'}
                        />
                      </td>
                      <td className={`${EXCEL_TD} text-right whitespace-nowrap`}>
                        <div className="inline-flex items-center justify-end gap-1">
                          {!item.isDeleted && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setPreviewSearch('');
                                  setShowRawJson(false);
                                  setPreviewItem(item);
                                }}
                                aria-label="Preview posters"
                                data-tip="Preview Posters"
                                className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-fuchsia-600 hover:bg-fuchsia-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-fuchsia-400"
                              >
                                <Eye className="h-3 w-3" />
                              </button>

                              {hasValidUrl && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleResyncSingleItem(item)}
                                  aria-label="Re-sync from Drive"
                                  data-tip="Re-sync from Drive"
                                  className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-slate-300"
                                >
                                  <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} />
                                </button>
                              )}

                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleToggleActive(item)}
                                aria-label={isAct ? 'Deactivate' : 'Activate'}
                                data-tip={isAct ? 'Set Inactive' : 'Set Active'}
                                className={`inline-flex h-6 w-6 items-center justify-center rounded border disabled:opacity-50 ${
                                  isAct
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                                    : 'border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400'
                                }`}
                              >
                                <Power className="h-3 w-3" />
                              </button>

                              <button
                                type="button"
                                onClick={() =>
                                  setEditingMeta({
                                    item,
                                    title: item.title,
                                    groupName: item.groupName || item.category || 'General',
                                    sortOrder: String(item.sortOrder ?? 0),
                                    isActive: isAct,
                                  })
                                }
                                aria-label="Edit metadata"
                                data-tip="Edit Title / Group"
                                className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-slate-300"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>

                              {hasValidUrl && (
                                <a
                                  href={item.sourceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label="Open Drive file"
                                  data-tip="Open Drive File"
                                  className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-slate-300"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}

                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setDeletingTarget({ item, permanent: false })}
                                aria-label="Move to deleted"
                                data-tip="Delete"
                                className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:border-red-900 dark:hover:bg-red-950/50"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </>
                          )}

                          {item.isDeleted && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleRestore(item)}
                                aria-label="Restore"
                                data-tip="Restore"
                                className="inline-flex h-6 w-6 items-center justify-center rounded border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                              >
                                <RotateCcw className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setDeletingTarget({ item, permanent: true })}
                                aria-label="Delete permanently"
                                data-tip="Delete Permanently"
                                className="inline-flex h-6 w-6 items-center justify-center rounded border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 disabled:opacity-50"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Upload / Parse Review Modal */}
      {uploadDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]">
          <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#11141B]">
            <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-3.5 dark:border-slate-800">
              <div className="min-w-0">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {uploadDraft.existingItem ? 'Update Poster Collection' : 'Publish Poster Collection'}
                </h3>
                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {uploadDraft.fileName} · SHA-256 {formatShortHash(uploadDraft.contentHash)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUploadDraft(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5 overflow-y-auto px-5 py-4">
              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-2.5 dark:border-emerald-800/60 dark:bg-emerald-950/40">
                  <p className="text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {uploadDraft.parsed.posters.length}
                  </p>
                  <p className="text-[10px] font-medium uppercase text-emerald-800/70 dark:text-emerald-400">
                    Valid Posters
                  </p>
                </div>
                <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-2.5 dark:border-amber-800/60 dark:bg-amber-950/40">
                  <p className="text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                    {uploadDraft.parsed.skippedCount}
                  </p>
                  <p className="text-[10px] font-medium uppercase text-amber-800/70 dark:text-amber-400">
                    Skipped Rows
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-900">
                  <p className="text-lg font-semibold uppercase text-slate-700 dark:text-slate-200">
                    {uploadDraft.parsed.format}
                  </p>
                  <p className="text-[10px] font-medium uppercase text-slate-500">
                    {uploadDraft.parsed.sheetNames.length} sheet(s)
                  </p>
                </div>
              </div>

              {uploadDraft.parsed.warnings.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-800/60 dark:bg-amber-950/40">
                  <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                    Warnings ({uploadDraft.parsed.warnings.length})
                  </p>
                  <ul className="mt-1.5 max-h-28 space-y-0.5 overflow-y-auto text-[11px] font-mono text-amber-900/90 dark:text-amber-200/90">
                    {uploadDraft.parsed.warnings.slice(0, 20).map((w, i) => (
                      <li key={i}>{w.message}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="space-y-2.5">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Collection Title
                  </span>
                  <input
                    type="text"
                    value={uploadDraft.title}
                    onChange={(e) => setUploadDraft({ ...uploadDraft, title: e.target.value })}
                    className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:border-fuchsia-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Default Group (groupName)
                  </span>
                  <input
                    type="text"
                    value={uploadDraft.groupName}
                    onChange={(e) => setUploadDraft({ ...uploadDraft, groupName: e.target.value })}
                    className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:border-fuchsia-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>

                <label className="flex items-center gap-2 pt-1 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={uploadDraft.isActive}
                    onChange={(e) => setUploadDraft({ ...uploadDraft, isActive: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 text-fuchsia-600 focus:ring-fuchsia-500"
                  />
                  <span>Active in mobile app immediately</span>
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200/80 px-5 py-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setUploadDraft(null)}
                className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingDraft || uploadDraft.parsed.posters.length === 0}
                onClick={handleConfirmSaveDraft}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium disabled:opacity-50 ${theme.solidBtn}`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{savingDraft ? 'Saving...' : 'Save & Publish'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Single Drive URL Import Modal */}
      {singleLinkOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={handleLoadSingleDriveLink}
            className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#11141B]"
          >
            <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-3.5 dark:border-slate-800">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Import Poster File from Drive URL
              </h3>
              <button
                type="button"
                onClick={() => setSingleLinkOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 px-5 py-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Paste a Google Sheet, Google Doc, Excel (.xlsx), CSV, or Word (.docx) link shared as &ldquo;Anyone with the link can view&rdquo;.
              </p>
              <input
                type="url"
                required
                value={singleLinkUrl}
                onChange={(e) => setSingleLinkUrl(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/..."
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:border-fuchsia-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200/80 px-5 py-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSingleLinkOpen(false)}
                className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loadingSingleLink}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium disabled:opacity-60 ${theme.solidBtn}`}
              >
                {loadingSingleLink ? 'Fetching...' : 'Parse & Review'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Metadata Modal */}
      {editingMeta && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={handleSaveMeta}
            className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#11141B]"
          >
            <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-3.5 dark:border-slate-800">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Edit Poster Metadata
              </h3>
              <button
                type="button"
                onClick={() => setEditingMeta(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 px-5 py-4">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Title</span>
                <input
                  type="text"
                  required
                  value={editingMeta.title}
                  onChange={(e) => setEditingMeta({ ...editingMeta, title: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:border-fuchsia-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Group</span>
                <input
                  type="text"
                  value={editingMeta.groupName}
                  onChange={(e) => setEditingMeta({ ...editingMeta, groupName: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:border-fuchsia-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Sort Order
                </span>
                <input
                  type="number"
                  value={editingMeta.sortOrder}
                  onChange={(e) => setEditingMeta({ ...editingMeta, sortOrder: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:border-fuchsia-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>
              <label className="flex items-center gap-2 pt-1 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={editingMeta.isActive}
                  onChange={(e) => setEditingMeta({ ...editingMeta, isActive: e.target.checked })}
                  className="h-4 w-4 rounded border-slate-300 text-fuchsia-600 focus:ring-fuchsia-500"
                />
                <span>Active in mobile app</span>
              </label>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200/80 px-5 py-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setEditingMeta(null)}
                className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingMeta}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium disabled:opacity-60 ${theme.solidBtn}`}
              >
                {savingMeta ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Poster Preview Drawer/Modal */}
      {previewItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-[2px] md:p-5">
          <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#11141B]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-5 py-3 dark:border-slate-800">
              <div className="min-w-0">
                <h3 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {previewItem.title}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {previewPosters.length} poster(s) · rev {previewItem.revision ?? 1} · {previewItem.groupName || previewItem.category}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-900">
                  {(
                    [
                      { id: 'compact', label: 'Mini' },
                      { id: 'phone', label: 'Card 4:5' },
                      { id: 'exam', label: 'Exam Focus' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setShowRawJson(false);
                        setPreviewMode(m.id);
                      }}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium ${
                        !showRawJson && previewMode === m.id
                          ? 'bg-white text-fuchsia-700 shadow-xs dark:bg-slate-800 dark:text-fuchsia-300'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setShowRawJson((prev) => !prev)}
                  data-tip="Toggle Raw JSON"
                  className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border ${
                    showRawJson
                      ? 'border-fuchsia-300 bg-fuchsia-50 text-fuchsia-700'
                      : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewItem(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {!showRawJson && (
              <div className="border-b border-slate-100 bg-slate-50/70 px-5 py-2 dark:border-slate-800 dark:bg-slate-900/40">
                <div className="relative max-w-sm">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={previewSearch}
                    onChange={(e) => setPreviewSearch(e.target.value)}
                    placeholder="Filter by Id, title, or keyword..."
                    className="h-7 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-2.5 text-xs focus:border-fuchsia-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto bg-slate-50/60 p-4 dark:bg-[#0B0E14]">
              {showRawJson ? (
                <div className="space-y-2">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(previewItem.parsedJson || '[]');
                        showToast('Copied parsedJson', 'success');
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Copy className="h-3 w-3" />
                      <span>Copy JSON</span>
                    </button>
                  </div>
                  <pre className="max-h-[60vh] overflow-auto rounded-xl border border-slate-200 bg-slate-950 p-4 text-[11px] leading-relaxed text-emerald-300 dark:border-slate-800">
                    {JSON.stringify(parsePosterJsonSafe(previewItem.parsedJson), null, 2)}
                  </pre>
                </div>
              ) : previewPosters.length === 0 ? (
                <p className="py-12 text-center text-xs text-slate-400">
                  No posters stored inside <code className="font-mono">parsedJson</code>.
                </p>
              ) : (
                <div className="grid gap-3.5 md:grid-cols-2">
                  {previewPosters.map((poster: PosterEntry) => (
                    <article
                      key={poster.id}
                      className="flex flex-col gap-2.5 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#11141B]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-fuchsia-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-fuchsia-700 dark:bg-fuchsia-950/60 dark:text-fuchsia-300">
                              {poster.id}
                            </span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              {poster.group || poster.collection}
                            </span>
                          </div>
                          <h4 className="mt-1.5 text-sm font-semibold leading-snug text-slate-900 dark:text-slate-100">
                            {poster.title || '(Untitled Poster)'}
                          </h4>
                          {poster.source && (
                            <p className="mt-0.5 text-[11px] text-slate-400">{poster.source}</p>
                          )}
                        </div>
                      </div>

                      {poster.mainIdea && previewMode !== 'exam' && (
                        <p className="rounded-xl bg-fuchsia-50/60 px-3 py-2 text-xs leading-relaxed text-slate-800 dark:bg-fuchsia-950/30 dark:text-slate-200">
                          {poster.mainIdea}
                        </p>
                      )}

                      {poster.facts.length > 0 && (
                        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                          {poster.facts.map((f, i) => (
                            <div
                              key={i}
                              className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-2 py-1.5 text-center dark:border-slate-800 dark:bg-slate-900"
                            >
                              <p className="text-xs font-bold text-fuchsia-700 dark:text-fuchsia-300">
                                {f.value}
                              </p>
                              {f.label && (
                                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {f.label}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {previewMode === 'phone' && poster.sections.length > 0 && (
                        <div className="space-y-1.5">
                          {poster.sections.map((s, i) => (
                            <div key={i} className="text-xs leading-relaxed">
                              {s.heading && (
                                <p className="font-semibold text-slate-800 dark:text-slate-200">
                                  {s.heading}
                                </p>
                              )}
                              {s.text && (
                                <p className="text-slate-600 dark:text-slate-400">{s.text}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {previewMode === 'phone' && poster.tableRows.length > 0 && (
                        <div className="overflow-hidden rounded-lg border border-slate-200/80 dark:border-slate-800">
                          <table className="w-full text-[11px]">
                            <tbody>
                              {poster.tableRows.map((row, i) => (
                                <tr
                                  key={i}
                                  className="border-b border-slate-100 last:border-b-0 dark:border-slate-800"
                                >
                                  <td className="bg-slate-50 px-2.5 py-1 font-medium text-slate-700 dark:bg-slate-900 dark:text-slate-300">
                                    {row.key}
                                  </td>
                                  <td className="px-2.5 py-1 text-slate-600 dark:text-slate-400">
                                    {row.value}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {poster.examPoints.length > 0 && (previewMode === 'exam' || previewMode === 'phone') && (
                        <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-3 py-2 dark:border-emerald-900/60 dark:bg-emerald-950/30">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                            Exam Points
                          </p>
                          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-slate-700 dark:text-slate-300">
                            {poster.examPoints.map((pt, i) => (
                              <li key={i}>{pt}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {poster.opinion && previewMode !== 'compact' && (
                        <p className="border-l-2 border-fuchsia-400 pl-2.5 text-[11px] italic text-slate-600 dark:text-slate-400">
                          {poster.opinion}
                        </p>
                      )}

                      {poster.keywords.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {poster.keywords.map((kw, i) => (
                            <span
                              key={i}
                              className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                            >
                              #{kw}
                            </span>
                          ))}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingTarget)}
        title={deletingTarget?.permanent ? 'Delete permanently?' : 'Move poster collection to deleted?'}
        description={
          deletingTarget?.permanent
            ? `This permanently deletes "${deletingTarget.item.title}" from Firestore.`
            : `"${deletingTarget?.item.title}" will be hidden from the app and can be restored from Deleted filter.`
        }
        confirmLabel={deletingTarget?.permanent ? 'Delete Permanently' : 'Move to Deleted'}
        destructive
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingTarget(null)}
      />
    </div>
  );
}
