import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  BookMarked,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Eraser,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Globe,
  HardDrive,
  Palette,
  Pencil,
  Play,
  Plus,
  Power,
  RefreshCw,
  Search,
  Share2,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Trophy,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  computeWorkbookHash,
  downloadDriveWorkbookBuffer,
  DriveAuthError,
  extractDriveFileId,
  extractDriveFolderId,
  isCourseOrQbSpreadsheet,
  listDriveFolderFiles,
  parseExamWorkbookBuffer,
  resolveCourseIdMatch,
  type ParsedExamWorkbookResult,
} from '../../services/driveService';
import {
  bulkUpdateExamControls,
  deleteExamControl,
  deleteExamCourse,
  fetchExamDefaults,
  importParsedExamWorkbook,
  pruneMissingDriveExamData,
  saveExamControl,
  saveExamCourse,
  saveExamDefaults,
  saveWebExamSnapshots,
  syncDailyExamStatuses,
  syncExamCourseCounts,
  syncLinkedPackagesForExamCourses,
  toggleCoursePublished,
  toggleExamControlPublished,
  updateExamStatus,
  type BulkExamControlUpdates,
} from '../../services/memorizerService';
import {
  downloadExamMultiSheetTemplate,
} from '../../services/templateGenerator';
import {
  DEFAULT_EXAM_DEFAULTS,
  type ContentCatalogItem,
  type DriveFileItem,
  type ExamControlItem,
  type ExamCourseCatalogItem,
  type ExamCourseDefaultSettings,
  type ExamCourseSourceFile,
  type ExamDefaultsConfig,
  type ExamStatus,
  type ExamWorkbookValidationWarning,
  type FirestoreDateValue,
  type PackageItem,
  type UserProfile,
} from '../../types/memorizer';
import {
  buildCourseTheme,
  COURSE_THEME_PRESETS,
  DEFAULT_COURSE_THEME,
  normalizeHexColor,
  resolveCourseTheme,
} from '../../utils/courseTheme';
import {
  addDaysToDateString,
  getTodayDateString,
  normalizeIsoDate,
  normalizeRunningDates,
  resolveExamStatusByDate,
  resolveExamStatusByDates,
  resolvePrimaryRunningDate,
} from '../../utils/examDate';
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
import { MobileExamViewModal } from '../MobileExamViewModal';
import { StatusBadge, examStatusToTone } from '../StatusBadge';
import { ExamAnalyticsDrawer } from './AnalyticsDrawers';

interface ExamsHierarchyViewProps {
  loading: boolean;
  examsSourceUrl: string;
  extraExamUrls?: string[];
  courses: ExamCourseCatalogItem[];
  examControls: ExamControlItem[];
  contentCatalog?: ContentCatalogItem[];
  packages?: PackageItem[];
  users: UserProfile[];
  onCoursesChange: (next: ExamCourseCatalogItem[]) => void;
  onExamControlsChange: (next: ExamControlItem[]) => void;
  onPackagesChange?: (next: PackageItem[]) => void;
  onCatalogVersionBumped: (nextVersion: number | null) => void;
  onOpenExamLeaderboard: (examId: string) => void;
  onOpenTemplatesGuide?: (tab: 'exam') => void;
  onOpenCourseThemes?: (courseId?: string) => void;
  onOpenExamsPortal?: (examId?: string, courseId?: string) => void;
}

const EMPTY_COURSE_FORM: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'> = {
  courseId: '',
  excelCourseId: '',
  title: '',
  subtitle: '',
  description: '',
  sourceUrl: '',
  isPublished: true,
  defaultEnrolled: false,
  linkedBookIds: [],
  linkedBookTitles: [],
  theme: { ...DEFAULT_COURSE_THEME },
  sortOrder: 1,
};

const EXAM_COL_WIDTH_STORAGE_KEY = 'memorizer_exam_col_width_px_v1';
const DEFAULT_EXAM_COL_WIDTH = 240;
const MIN_EXAM_COL_WIDTH = 140;
const MAX_EXAM_COL_WIDTH = 520;
const FIXED_OTHER_COLS_WIDTH = 34 + 42 + 72 + 102 + 56 + 96 + 118 + 176 + 58 + 256;

function readInitialExamColWidth(): number {
  if (typeof window === 'undefined') return DEFAULT_EXAM_COL_WIDTH;
  try {
    const raw = window.localStorage.getItem(EXAM_COL_WIDTH_STORAGE_KEY);
    const num = raw ? Number(raw) : NaN;
    if (Number.isFinite(num)) {
      return Math.min(MAX_EXAM_COL_WIDTH, Math.max(MIN_EXAM_COL_WIDTH, Math.round(num)));
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_EXAM_COL_WIDTH;
}

const EMPTY_CONTROL_FORM: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'> = {
  examId: '',
  courseId: '',
  courseIds: [],
  title: '',
  subject: 'General',
  serialNumber: 1,
  status: 'Upcoming',
  manualArchive: false,
  runningDate: '',
  examDate: '',
  runningDates: [],
  adminScheduleOverride: true,
  startTime: '10:00',
  endTime: '11:00',
  durationMinutes: DEFAULT_EXAM_DEFAULTS.durationMinutes,
  marksPerQuestion: DEFAULT_EXAM_DEFAULTS.marksPerQuestion,
  negativeMark: DEFAULT_EXAM_DEFAULTS.negativeMark,
  sheetName: '',
  questionCount: 0,
  syllabus: '',
  instruction: '',
  isPublished: true,
};

const SUGGESTED_SUBJECTS = ['English', 'Bangla', 'Math', 'GK', 'Model Test', 'General'];

function toExamUpdatedEpochMs(val: FirestoreDateValue): number {
  if (val == null) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof val === 'object') {
    if ('toMillis' in val && typeof val.toMillis === 'function') return val.toMillis();
    if ('seconds' in val && typeof val.seconds === 'number') return val.seconds * 1000;
  }
  return 0;
}

function mergeCourseSourceFiles(
  existing: ExamCourseSourceFile[] | undefined,
  incoming: ExamCourseSourceFile | undefined
): ExamCourseSourceFile[] {
  const byKey = new Map<string, ExamCourseSourceFile>();
  (existing ?? []).forEach((f) => {
    const k = f.driveFileId || f.sourceUrl;
    if (k) byKey.set(k, { ...f });
  });
  if (incoming) {
    const k = incoming.driveFileId || incoming.sourceUrl;
    if (k) {
      const prev = byKey.get(k);
      byKey.set(k, {
        ...(prev ?? {}),
        ...incoming,
      });
    }
  }
  return Array.from(byKey.values());
}

function serializeSourceFilesSignature(files: ExamCourseSourceFile[] | undefined): string {
  return (files ?? [])
    .map((f) => `${f.driveFileId}|${f.sourceUrl}|${f.fileName ?? ''}|${f.modifiedTime ?? ''}|${f.contentHash ?? ''}`)
    .sort()
    .join(';');
}

const DISMISSED_MISSING_URL_KEY = 'memorizer_dismissed_missing_url_sig_v1';
const DISMISSED_MISSING_DRIVE_KEY = 'memorizer_dismissed_missing_drive_sig_v1';

function readStoredDismissKey(storageKey: string): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(storageKey) || '';
  } catch {
    return '';
  }
}

function writeStoredDismissKey(storageKey: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (value) window.localStorage.setItem(storageKey, value);
    else window.localStorage.removeItem(storageKey);
  } catch {
    // Ignore storage errors
  }
}

function resolveNewExamDefaultsFromCourse(
  course: ExamCourseCatalogItem | undefined,
  globalDefaults: ExamDefaultsConfig,
  questionCount: number | undefined,
  slotIndex: number
): {
  runningDates: string[];
  runningDate: string;
  hasExplicitDate: boolean;
  status: ExamStatus;
  durationMinutes: number;
  marksPerQuestion: number;
  negativeMark: number;
} {
  const settings = course?.examSettings;
  const marksPerQuestion =
    typeof settings?.marksPerQuestion === 'number' && Number.isFinite(settings.marksPerQuestion)
      ? Math.max(0, settings.marksPerQuestion)
      : globalDefaults.marksPerQuestion;
  const negativeMark =
    typeof settings?.negativeMark === 'number' && Number.isFinite(settings.negativeMark)
      ? Math.max(0, settings.negativeMark)
      : globalDefaults.negativeMark;

  let durationMinutes =
    typeof settings?.durationMinutes === 'number' && Number.isFinite(settings.durationMinutes)
      ? Math.max(1, Math.round(settings.durationMinutes))
      : globalDefaults.durationMinutes;
  if (settings?.durationMode === 'perQuestion') {
    const mpq =
      typeof settings.minutesPerQuestion === 'number' &&
      Number.isFinite(settings.minutesPerQuestion)
        ? Math.min(5, Math.max(0.2, settings.minutesPerQuestion))
        : 0.5;
    if (typeof questionCount === 'number' && questionCount > 0) {
      durationMinutes = Math.max(1, Math.round(questionCount * mpq));
    }
  }

  let runningDates: string[] = [];
  if (settings?.startDate) {
    const baseDate = normalizeIsoDate(settings.startDate);
    if (/^\d{4}-\d{2}-\d{2}$/.test(baseDate)) {
      const assignedDate =
        settings.runningDateMode === 'step'
          ? addDaysToDateString(
              baseDate,
              Math.max(0, slotIndex) * Math.max(0, settings.stepDays ?? 1)
            )
          : baseDate;
      runningDates = normalizeRunningDates([assignedDate]);
    }
  }
  const runningDate = resolvePrimaryRunningDate(runningDates);
  const hasExplicitDate = runningDates.length > 0;
  const status =
    runningDates.length > 0
      ? resolveExamStatusByDates('Upcoming', runningDates, undefined, questionCount)
      : 'Upcoming';

  return {
    runningDates,
    runningDate,
    hasExplicitDate,
    status,
    durationMinutes,
    marksPerQuestion,
    negativeMark,
  };
}

function formatCourseExamSettingsSummary(
  settings: ExamCourseDefaultSettings | undefined
): string | null {
  if (!settings) return null;
  const parts: string[] = [];
  if (settings.startDate) {
    parts.push(
      settings.runningDateMode === 'step'
        ? `${settings.startDate} (+${settings.stepDays ?? 1}d)`
        : settings.startDate
    );
  }
  if (settings.durationMode === 'perQuestion') {
    parts.push(`${settings.minutesPerQuestion ?? 0.5}m/Q`);
  } else if (typeof settings.durationMinutes === 'number') {
    parts.push(`${settings.durationMinutes}m`);
  }
  if (
    typeof settings.marksPerQuestion === 'number' ||
    typeof settings.negativeMark === 'number'
  ) {
    const marksStr =
      typeof settings.marksPerQuestion === 'number' ? `+${settings.marksPerQuestion}` : '+—';
    const negStr =
      typeof settings.negativeMark === 'number' ? `-${settings.negativeMark}` : '-—';
    parts.push(`${marksStr} / ${negStr}`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

function serializeCourseExamSettings(s: ExamCourseDefaultSettings | undefined): string {
  if (!s) return '';
  return JSON.stringify({
    runningDateMode: s.runningDateMode ?? '',
    startDate: s.startDate ?? '',
    stepDays: s.stepDays ?? '',
    durationMode: s.durationMode ?? '',
    durationMinutes: s.durationMinutes ?? '',
    minutesPerQuestion: s.minutesPerQuestion ?? '',
    marksPerQuestion: s.marksPerQuestion ?? '',
    negativeMark: s.negativeMark ?? '',
  });
}

function hasCourseDocChanged(
  prev: ExamCourseCatalogItem | undefined,
  next: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'>
): boolean {
  if (!prev) return true;
  if ((prev.excelCourseId ?? '').trim() !== (next.excelCourseId ?? '').trim()) return true;
  if (prev.title.trim() !== next.title.trim()) return true;
  if (prev.subtitle.trim() !== next.subtitle.trim()) return true;
  if (prev.description.trim() !== next.description.trim()) return true;
  if (prev.sourceUrl.trim() !== next.sourceUrl.trim()) return true;
  if ((prev.driveFileId ?? '') !== (next.driveFileId ?? '')) return true;
  if ((prev.fileName ?? '') !== (next.fileName ?? '')) return true;
  if (Boolean(prev.isPublished) !== Boolean(next.isPublished)) return true;
  if ((prev.sortOrder ?? 0) !== (next.sortOrder ?? 0)) return true;
  if (typeof next.examCount === 'number' && (prev.examCount ?? 0) !== next.examCount) return true;
  if (serializeSourceFilesSignature(prev.sourceFiles) !== serializeSourceFilesSignature(next.sourceFiles))
    return true;
  if (
    serializeCourseExamSettings(prev.examSettings) !==
    serializeCourseExamSettings(next.examSettings)
  ) {
    return true;
  }
  const prevTheme = resolveCourseTheme(prev.theme);
  const nextTheme = resolveCourseTheme(next.theme);
  if (prevTheme.accent !== nextTheme.accent || prevTheme.tint !== nextTheme.tint) return true;
  return false;
}

function hasExamDocChanged(
  prev: ExamControlItem | undefined,
  next: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'>
): boolean {
  if (!prev) return true;
  if (prev.courseId !== next.courseId) return true;
  if ((prev.courseIds ?? [prev.courseId]).join(',') !== (next.courseIds ?? [next.courseId]).join(','))
    return true;
  if (prev.title.trim() !== next.title.trim()) return true;
  if ((prev.subject.trim() || 'General') !== (next.subject.trim() || 'General')) return true;
  if ((prev.serialNumber ?? 1) !== (next.serialNumber ?? 1)) return true;
  if (prev.status !== next.status) return true;
  if ((prev.runningDate || prev.examDate || '') !== (next.runningDate || next.examDate || ''))
    return true;
  if (
    normalizeRunningDates(prev.runningDates, prev.runningDate || prev.examDate).join(',') !==
    normalizeRunningDates(next.runningDates, next.runningDate || next.examDate).join(',')
  )
    return true;
  if (Boolean(prev.adminScheduleOverride) !== Boolean(next.adminScheduleOverride)) return true;
  if (prev.startTime.trim() !== next.startTime.trim()) return true;
  if (prev.endTime.trim() !== next.endTime.trim()) return true;
  if (
    (prev.durationMinutes ?? DEFAULT_EXAM_DEFAULTS.durationMinutes) !==
    (next.durationMinutes ?? DEFAULT_EXAM_DEFAULTS.durationMinutes)
  )
    return true;
  if (
    (prev.marksPerQuestion ?? DEFAULT_EXAM_DEFAULTS.marksPerQuestion) !==
    (next.marksPerQuestion ?? DEFAULT_EXAM_DEFAULTS.marksPerQuestion)
  )
    return true;
  if (
    (prev.negativeMark ?? DEFAULT_EXAM_DEFAULTS.negativeMark) !==
    (next.negativeMark ?? DEFAULT_EXAM_DEFAULTS.negativeMark)
  )
    return true;
  if ((prev.sheetName?.trim() ?? '') !== (next.sheetName?.trim() ?? '')) return true;
  if ((prev.questionCount ?? null) !== (next.questionCount ?? null)) return true;
  if ((prev.sourceUrl?.trim() ?? '') !== (next.sourceUrl?.trim() ?? '')) return true;
  if ((prev.driveFileId?.trim() ?? '') !== (next.driveFileId?.trim() ?? '')) return true;
  if ((prev.fileName?.trim() ?? '') !== (next.fileName?.trim() ?? '')) return true;
  if (prev.syllabus.trim() !== next.syllabus.trim()) return true;
  if ((prev.instruction ?? '').trim() !== (next.instruction ?? '').trim()) return true;
  if (Boolean(prev.isPublished) !== Boolean(next.isPublished)) return true;
  return false;
}

export function ExamsHierarchyView({
  loading,
  examsSourceUrl,
  extraExamUrls,
  courses,
  examControls,
  contentCatalog = [],
  packages = [],
  users,
  onCoursesChange,
  onExamControlsChange,
  onPackagesChange,
  onCatalogVersionBumped,
  onOpenExamLeaderboard,
  onOpenTemplatesGuide,
  onOpenCourseThemes,
  onOpenExamsPortal,
}: ExamsHierarchyViewProps) {
  const { user, driveAccessToken, reconnectGoogleDrive, clearDriveToken, reconnectingDrive } =
    useAuth();
  const { showToast } = useToast();

  const [analyticsTarget, setAnalyticsTarget] = useState<
    | { kind: 'course'; course: ExamCourseCatalogItem }
    | { kind: 'exam'; exam: ExamControlItem }
    | null
  >(null);
  const [mobileViewCourse, setMobileViewCourse] = useState<ExamCourseCatalogItem | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<ExamStatus | 'all'>('all');
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [syllabusModalExam, setSyllabusModalExam] = useState<ExamControlItem | null>(null);
  const [collapsedSubgroups, setCollapsedSubgroups] = useState<Set<string>>(new Set());
  const [subgroupFilterByCourse, setSubgroupFilterByCourse] = useState<Record<string, string>>({});
  const [examColWidth, setExamColWidth] = useState<number>(() => readInitialExamColWidth());
  const [isResizingExamCol, setIsResizingExamCol] = useState(false);

  const persistExamColWidth = (nextWidth: number) => {
    try {
      window.localStorage.setItem(EXAM_COL_WIDTH_STORAGE_KEY, String(nextWidth));
    } catch {
      // Ignore storage errors
    }
  };

  const handleStartExamColResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = examColWidth;
    setIsResizingExamCol(true);
    let latestWidth = startWidth;

    const handleMove = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientX - startX;
      latestWidth = Math.min(
        MAX_EXAM_COL_WIDTH,
        Math.max(MIN_EXAM_COL_WIDTH, Math.round(startWidth + delta))
      );
      setExamColWidth(latestWidth);
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setIsResizingExamCol(false);
      persistExamColWidth(latestWidth);
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const handleResetExamColWidth = () => {
    setExamColWidth(DEFAULT_EXAM_COL_WIDTH);
    persistExamColWidth(DEFAULT_EXAM_COL_WIDTH);
  };

  // Unified Course Settings & Bulk Exam Rules modal
  const [courseModalOpen, setCourseModalOpen] = useState(false);
  const [courseModalTab, setCourseModalTab] = useState<'details' | 'rules'>('details');
  const [rulesScope, setRulesScope] = useState<'course' | 'selected'>('course');
  const [rulesSaveAsCourseDefault, setRulesSaveAsCourseDefault] = useState(true);
  const [bulkOnlyMode, setBulkOnlyMode] = useState(false);
  const [rulesCourseId, setRulesCourseId] = useState<string | null>(null);
  const [courseForm, setCourseForm] = useState(EMPTY_COURSE_FORM);
  const [courseThemeHexDraft, setCourseThemeHexDraft] = useState(DEFAULT_COURSE_THEME.accent);
  const [bookSearchQuery, setBookSearchQuery] = useState('');
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null);
  const [savingCourse, setSavingCourse] = useState(false);
  const [deletingCourse, setDeletingCourse] = useState<ExamCourseCatalogItem | null>(null);

  // Global Exam Defaults (Duration, Marks, Negative Mark) stored at appConfig/examDefaults
  const [examDefaults, setExamDefaults] = useState<ExamDefaultsConfig>({
    ...DEFAULT_EXAM_DEFAULTS,
  });
  const [defaultsModalOpen, setDefaultsModalOpen] = useState(false);
  const [defaultsDraft, setDefaultsDraft] = useState<ExamDefaultsConfig>({
    ...DEFAULT_EXAM_DEFAULTS,
  });
  const [savingDefaults, setSavingDefaults] = useState(false);

  // Exam modal
  const [controlModalOpen, setControlModalOpen] = useState(false);
  const [controlForm, setControlForm] = useState(EMPTY_CONTROL_FORM);
  const [controlDateInput, setControlDateInput] = useState('');
  const [editingExamId, setEditingExamId] = useState<string | null>(null);
  const [savingControl, setSavingControl] = useState(false);
  const [deletingControl, setDeletingControl] = useState<ExamControlItem | null>(null);

  // Inline routine editor
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [inlineDateInput, setInlineDateInput] = useState('');
  const [inlineDraft, setInlineDraft] = useState({
    serialNumber: 1,
    subject: 'General',
    runningDate: '',
    runningDates: [] as string[],
    startTime: '',
    endTime: '',
    durationMinutes: DEFAULT_EXAM_DEFAULTS.durationMinutes,
    marksPerQuestion: DEFAULT_EXAM_DEFAULTS.marksPerQuestion,
    negativeMark: DEFAULT_EXAM_DEFAULTS.negativeMark,
    sheetName: '',
    syllabus: '',
    instruction: '',
    markArchive: false,
    adminScheduleOverride: true,
  });

  // Import from Drive / Excel modal
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importSourceUrl, setImportSourceUrl] = useState(examsSourceUrl);
  const [driveFolderFiles, setDriveFolderFiles] = useState<DriveFileItem[]>([]);
  const [scanningImport, setScanningImport] = useState(false);
  const [parsedResult, setParsedResult] = useState<ParsedExamWorkbookResult | null>(null);
  const [importingToFirestore, setImportingToFirestore] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [syncingDaily, setSyncingDaily] = useState(false);
  const [syncingFolderAll, setSyncingFolderAll] = useState(false);
  const syncingFolderRef = useRef(false);
  const [syncValidationWarnings, setSyncValidationWarnings] = useState<
    ExamWorkbookValidationWarning[]
  >([]);
  const [showSyncWarningsDetails, setShowSyncWarningsDetails] = useState(false);

  // Bulk select & rules draft (shared inside unified Course Settings modal)
  const [selectedExamIds, setSelectedExamIds] = useState<Set<string>>(new Set());
  const [bulkDraft, setBulkDraft] = useState({
    applyRunningDate: false,
    runningDateMode: 'step' as 'same' | 'step',
    runningDate: getTodayDateString(),
    stepDays: 1,
    appendRunningDate: false,
    clearRunningDates: false,
    applyAutoSerial: false,
    autoSerialStart: 1,
    applyStatus: false,
    status: 'Running' as ExamStatus,
    applyDuration: false,
    durationMode: 'fixed' as 'fixed' | 'perQuestion',
    durationMinutes: DEFAULT_EXAM_DEFAULTS.durationMinutes,
    minutesPerQuestion: 0.5,
    applyMarksPerQuestion: false,
    marksPerQuestion: DEFAULT_EXAM_DEFAULTS.marksPerQuestion,
    applyNegativeMark: false,
    negativeMark: DEFAULT_EXAM_DEFAULTS.negativeMark,
    applyPublished: false,
    isPublished: true,
    adminScheduleOverride: true,
  });

  useEffect(() => {
    let active = true;
    void fetchExamDefaults()
      .then((cfg) => {
        if (active) setExamDefaults(cfg);
      })
      .catch(() => {
        // Keep built-in defaults
      });
    return () => {
      active = false;
    };
  }, []);

  const [missingFromDrive, setMissingFromDrive] = useState<{
    courseIds: string[];
    examIds: string[];
    titles: string[];
  } | null>(null);
  const [pruningDriveMissing, setPruningDriveMissing] = useState(false);
  const [pendingDriveFileRemoval, setPendingDriveFileRemoval] = useState<{
    course: ExamCourseCatalogItem;
    targetFileId: string;
    updatedCourse: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'>;
    orphanedExams: ExamControlItem[];
  } | null>(null);
  const [confirmPruneDriveOpen, setConfirmPruneDriveOpen] = useState(false);
  const [deletingAllOrphans, setDeletingAllOrphans] = useState(false);
  const [confirmDeleteOrphansOpen, setConfirmDeleteOrphansOpen] = useState(false);
  const [deletingDuplicates, setDeletingDuplicates] = useState(false);
  const [confirmDeleteDuplicatesOpen, setConfirmDeleteDuplicatesOpen] = useState(false);
  const [dismissedDuplicatesKey, setDismissedDuplicatesKey] = useState('');
  const [dismissedMissingUrlKey, setDismissedMissingUrlKey] = useState(() =>
    readStoredDismissKey(DISMISSED_MISSING_URL_KEY)
  );
  const [dismissedMissingDriveKey, setDismissedMissingDriveKey] = useState(() =>
    readStoredDismissKey(DISMISSED_MISSING_DRIVE_KEY)
  );
  const [previewCourse, setPreviewCourse] = useState<ExamCourseCatalogItem | null>(null);
  const autoScannedFolderRef = useRef<string>('');
  const syncedCountsSignatureRef = useRef<string>('');

  useEffect(() => {
    setSelectedExamIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(examControls.map((e) => e.examId));
      const next = new Set(Array.from(prev).filter((id) => validIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [examControls]);

  const boundExamUrls = useMemo(
    () =>
      Array.from(
        new Set(
          [examsSourceUrl, ...(extraExamUrls ?? [])].map((u) => u.trim()).filter(Boolean)
        )
      ),
    [examsSourceUrl, extraExamUrls]
  );

  useEffect(() => {
    if (examsSourceUrl.trim()) {
      setImportSourceUrl((prev) => prev || examsSourceUrl);
    }
  }, [examsSourceUrl]);

  const resolveExamCourseId = useMemo(() => {
    const cache = new Map<string, string>();
    return (rawCourseId: string): string => {
      const cached = cache.get(rawCourseId);
      if (cached !== undefined) return cached;
      const matched = resolveCourseIdMatch(rawCourseId, courses) || rawCourseId;
      cache.set(rawCourseId, matched);
      return matched;
    };
  }, [courses]);

  const getExamCourseIdsList = (
    ex: Pick<ExamControlItem, 'courseId' | 'courseIds'>
  ): string[] => (ex.courseIds?.length ? ex.courseIds : ex.courseId ? [ex.courseId] : []);

  const examBelongsToCourse = (
    ex: Pick<ExamControlItem, 'courseId' | 'courseIds'>,
    targetCourseId: string
  ): boolean =>
    getExamCourseIdsList(ex).some(
      (cid) => cid === targetCourseId || resolveExamCourseId(cid) === targetCourseId
    );

  const syncCourseExamCountsSafe = async (
    targetCourses: ExamCourseCatalogItem[],
    nextExams: ExamControlItem[],
    actorEmail: string
  ) => {
    try {
      const synced = await syncExamCourseCounts(targetCourses, nextExams, actorEmail);
      const changed = synced.some((c, idx) => c.examCount !== targetCourses[idx]?.examCount);
      if (changed) {
        onCoursesChange(synced);
      }
    } catch {
      // Non-blocking background count sync
    }
  };

  const syncLinkedPackagesSafe = async (
    affectedCourseIds: string[],
    targetCourses: ExamCourseCatalogItem[],
    nextExams: ExamControlItem[],
    actorEmail: string
  ) => {
    if (affectedCourseIds.length === 0) return;
    try {
      const updatedPackages = await syncLinkedPackagesForExamCourses({
        affectedCourseIds,
        examCourses: targetCourses,
        examControls: nextExams,
        adminActor: actorEmail,
        packages: packages.length > 0 ? packages : undefined,
      });
      onPackagesChange?.(updatedPackages);
    } catch {
      // Non-blocking sync so exam saving succeeds even if package sync encounters a transient error
    }
  };

  useEffect(() => {
    if (loading || !user?.email || courses.length === 0) return;
    const signature = [
      courses.map((c) => `${c.courseId}:${c.examCount ?? 'u'}`).join(','),
      examControls
        .map(
          (e) =>
            `${e.examId}:${e.courseIds?.join('+') || e.courseId}:${e.isPublished ? 1 : 0}`
        )
        .join(','),
    ].join('|');
    if (syncedCountsSignatureRef.current === signature) return;
    syncedCountsSignatureRef.current = signature;
    void syncCourseExamCountsSafe(courses, examControls, user.email);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, user?.email, courses, examControls]);

  const activeBooks = useMemo(
    () =>
      contentCatalog
        .filter((i) => i.type === 'book' && !i.isDeleted && i.isPublished)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)),
    [contentCatalog]
  );

  const selectableBooks = useMemo(() => {
    const byId = new Map(activeBooks.map((b) => [b.id, b]));
    const selectedIdsList = courseForm.linkedBookIds ?? [];
    const selectedTitlesList = courseForm.linkedBookTitles ?? [];
    const merged: Array<{ id: string; title: string; category: string; inactive?: boolean }> =
      activeBooks.map((b) => ({
        id: b.id,
        title: b.title,
        category: b.category || 'Book',
      }));

    selectedIdsList.forEach((bookId, idx) => {
      if (!byId.has(bookId)) {
        const existingBook = contentCatalog.find(
          (i) => i.type === 'book' && (i.id === bookId || i.driveFileId === bookId)
        );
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
  }, [
    activeBooks,
    courseForm.linkedBookIds,
    courseForm.linkedBookTitles,
    contentCatalog,
    bookSearchQuery,
  ]);

  const courseIdsSet = useMemo(() => new Set(courses.map((c) => c.courseId)), [courses]);
  const coursesMissingSourceUrl = useMemo(
    () => courses.filter((c) => !c.sourceUrl.trim()),
    [courses]
  );
  const missingSourceUrlSignature = useMemo(
    () =>
      coursesMissingSourceUrl
        .map((c) => c.courseId)
        .sort()
        .join(','),
    [coursesMissingSourceUrl]
  );
  const staleStatusCount = useMemo(
    () => examControls.filter((ex) => ex.storedStatus && ex.storedStatus !== ex.status).length,
    [examControls]
  );

  const filteredExams = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return examControls.filter((exam) => {
      if (statusFilter !== 'all' && exam.status !== statusFilter) return false;
      if (!q) return true;
      return (
        exam.title.toLowerCase().includes(q) ||
        exam.subject.toLowerCase().includes(q) ||
        exam.courseId.toLowerCase().includes(q) ||
        (exam.courseIds || []).some((cid) => cid.toLowerCase().includes(q)) ||
        (exam.instruction || '').toLowerCase().includes(q) ||
        exam.examId.toLowerCase().includes(q)
      );
    });
  }, [examControls, statusFilter, searchQuery]);

  // Orphaned exams whose courseId(s) do not match any course in examCourseCatalog
  const orphanExams = useMemo(
    () =>
      filteredExams.filter(
        (e) => !getExamCourseIdsList(e).some((cid) => courseIdsSet.has(resolveExamCourseId(cid)))
      ),
    [filteredExams, courseIdsSet, resolveExamCourseId]
  );

  // Duplicate exams sharing the same courseId + non-empty sheetName (typically left behind after renaming ExamTitle in Excel)
  const duplicateSheetExams = useMemo(() => {
    const groups = new Map<string, ExamControlItem[]>();
    examControls.forEach((ex) => {
      const cleanSheet = ex.sheetName?.trim().toLowerCase();
      if (!cleanSheet) return;
      const cids = getExamCourseIdsList(ex).map((cid) => resolveExamCourseId(cid));
      const primaryCid = cids[0] || ex.courseId || '';
      if (!primaryCid) return;
      const key = `${primaryCid}::${cleanSheet}`;
      const list = groups.get(key) ?? [];
      list.push(ex);
      groups.set(key, list);
    });

    const staleSet = new Set<string>();
    const staleTitles: string[] = [];
    groups.forEach((list) => {
      if (list.length <= 1) return;
      const sorted = [...list].sort((a, b) => {
        const timeDiff = toExamUpdatedEpochMs(b.updatedAt) - toExamUpdatedEpochMs(a.updatedAt);
        if (timeDiff !== 0) return timeDiff;
        const pubDiff = (b.isPublished !== false ? 1 : 0) - (a.isPublished !== false ? 1 : 0);
        if (pubDiff !== 0) return pubDiff;
        return (b.questionCount ?? 0) - (a.questionCount ?? 0);
      });
      sorted.slice(1).forEach((dup) => {
        if (!staleSet.has(dup.examId)) {
          staleSet.add(dup.examId);
          staleTitles.push(dup.title || dup.examId);
        }
      });
    });

    const examIds = Array.from(staleSet);
    return {
      examIds,
      titles: staleTitles,
      signature: examIds.slice().sort().join('|'),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examControls, resolveExamCourseId]);

  // Detect same Drive file linked across 2+ distinct courses (common accidental copy/sync mistake)
  const duplicateCourseDriveLinks = useMemo(() => {
    const fileMap = new Map<
      string,
      { fileId: string; fileName: string; courses: ExamCourseCatalogItem[] }
    >();
    courses.forEach((course) => {
      const seenForCourse = new Set<string>();
      const registerFile = (rawId: string | undefined, rawUrl: string | undefined, rawName?: string) => {
        const cleanUrl = (rawUrl ?? '').trim();
        if (cleanUrl && cleanUrl.includes('/drive/folders/')) return;
        const fid = (rawId ?? '').trim() || (cleanUrl ? extractDriveFileId(cleanUrl) ?? '' : '');
        if (!fid || seenForCourse.has(fid)) return;
        seenForCourse.add(fid);
        const existing = fileMap.get(fid) ?? {
          fileId: fid,
          fileName: (rawName ?? '').trim() || fid,
          courses: [],
        };
        if (existing.fileName === fid && rawName?.trim()) {
          existing.fileName = rawName.trim();
        }
        existing.courses.push(course);
        fileMap.set(fid, existing);
      };
      registerFile(course.driveFileId, course.sourceUrl, course.fileName);
      (course.sourceFiles ?? []).forEach((sf) => registerFile(sf.driveFileId, sf.sourceUrl, sf.fileName));
    });
    return Array.from(fileMap.values()).filter((entry) => entry.courses.length >= 2);
  }, [courses]);

  const duplicateCourseTitles = useMemo(() => {
    const counts = new Map<string, number>();
    courses.forEach((c) => {
      const key = c.title.trim().toLowerCase();
      if (!key) return;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
    const dupes = new Set<string>();
    counts.forEach((n, key) => {
      if (n >= 2) dupes.add(key);
    });
    return dupes;
  }, [courses]);

  // Excel RunningDate is ignored; dates are strictly managed in the Admin Panel.

  useEffect(() => {
    if (courses.length === 0) {
      if (orphanExams.length > 0) {
        setSelectedCourseId('__unlinked__');
      } else {
        setSelectedCourseId(null);
      }
      return;
    }
    if (selectedCourseId === '__unlinked__') {
      if (orphanExams.length === 0) {
        setSelectedCourseId(courses[0].courseId);
      }
      return;
    }
    if (!selectedCourseId || !courses.some((c) => c.courseId === selectedCourseId)) {
      setSelectedCourseId(courses[0].courseId);
    }
  }, [courses, orphanExams.length, selectedCourseId]);

  const toggleSubgroupCollapse = (key: string) => {
    setCollapsedSubgroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const buildRulesDraftFromCourse = (c?: ExamCourseCatalogItem) => {
    const s = c?.examSettings;
    return {
      applyRunningDate: false,
      runningDateMode: (s?.runningDateMode ?? 'step') as 'same' | 'step',
      runningDate: s?.startDate ?? getTodayDateString(),
      stepDays: typeof s?.stepDays === 'number' ? s.stepDays : 1,
      appendRunningDate: false,
      clearRunningDates: false,
      applyAutoSerial: false,
      autoSerialStart: 1,
      applyStatus: false,
      status: 'Running' as ExamStatus,
      applyDuration: false,
      durationMode: (s?.durationMode ?? 'fixed') as 'fixed' | 'perQuestion',
      durationMinutes:
        typeof s?.durationMinutes === 'number' ? s.durationMinutes : examDefaults.durationMinutes,
      minutesPerQuestion:
        typeof s?.minutesPerQuestion === 'number' ? s.minutesPerQuestion : 0.5,
      applyMarksPerQuestion: false,
      marksPerQuestion:
        typeof s?.marksPerQuestion === 'number'
          ? s.marksPerQuestion
          : examDefaults.marksPerQuestion,
      applyNegativeMark: false,
      negativeMark:
        typeof s?.negativeMark === 'number' ? s.negativeMark : examDefaults.negativeMark,
      applyPublished: false,
      isPublished: true,
      adminScheduleOverride: true,
    };
  };

  /* ---- Course Handlers ---- */
  const openAddCourse = () => {
    setEditingCourseId(null);
    setRulesCourseId(null);
    setBulkOnlyMode(false);
    setCourseModalTab('details');
    setRulesScope('course');
    setRulesSaveAsCourseDefault(true);
    setBookSearchQuery('');
    setCourseForm({ ...EMPTY_COURSE_FORM, sortOrder: courses.length + 1 });
    setCourseThemeHexDraft(DEFAULT_COURSE_THEME.accent);
    setBulkDraft(buildRulesDraftFromCourse(undefined));
    setCourseModalOpen(true);
  };

  const openEditCourse = (c: ExamCourseCatalogItem, initialTab: 'details' | 'rules' = 'details') => {
    const resolvedTheme = resolveCourseTheme(c.theme);
    setEditingCourseId(c.courseId);
    setRulesCourseId(c.courseId);
    setBulkOnlyMode(false);
    setCourseModalTab(initialTab);
    setRulesScope('course');
    setRulesSaveAsCourseDefault(true);
    setBookSearchQuery('');
    setCourseThemeHexDraft(resolvedTheme.accent);
    setCourseForm({
      courseId: c.courseId,
      excelCourseId: c.excelCourseId ?? '',
      title: c.title,
      subtitle: c.subtitle,
      description: c.description,
      sourceUrl: c.sourceUrl,
      driveFileId: c.driveFileId,
      fileName: c.fileName,
      sourceFiles: c.sourceFiles ? c.sourceFiles.map((f) => ({ ...f })) : undefined,
      isPublished: c.isPublished,
      defaultEnrolled: false,
      linkedBookIds: c.linkedBookIds ? [...c.linkedBookIds] : [],
      linkedBookTitles: c.linkedBookTitles ? [...c.linkedBookTitles] : [],
      examSettings: c.examSettings ? { ...c.examSettings } : undefined,
      theme: resolvedTheme,
      sortOrder: c.sortOrder,
    });
    setBulkDraft(buildRulesDraftFromCourse(c));
    setCourseModalOpen(true);
  };

  const toggleCourseLinkedBook = (bookId: string, bookTitle: string) => {
    setCourseForm((prev) => {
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
        const cleanTitles = nextIds.map((idVal, idx) => {
          const match = contentCatalog.find(
            (it) => it.type === 'book' && (it.id === idVal || it.driveFileId === idVal)
          );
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
        const match = contentCatalog.find(
          (it) => it.type === 'book' && (it.id === idVal || it.driveFileId === idVal)
        );
        return match?.title || currentTitles[idx] || idVal;
      });
      return {
        ...prev,
        linkedBookIds: nextIds,
        linkedBookTitles: nextTitles,
      };
    });
  };

  const handleSaveCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email || !user?.uid) return;

    // Validate & build rule updates from the unified Schedule & Exam Rules tab
    const updates: BulkExamControlUpdates = {};
    if (bulkDraft.applyRunningDate) {
      if (bulkDraft.clearRunningDates) {
        updates.clearRunningDates = true;
      } else {
        updates.runningDate = normalizeIsoDate(bulkDraft.runningDate);
        updates.runningDateMode = bulkDraft.runningDateMode;
        updates.stepDays = Math.max(0, Math.floor(Number(bulkDraft.stepDays) || 0));
        updates.appendRunningDate = bulkDraft.appendRunningDate;
      }
    }
    if (bulkDraft.applyAutoSerial) {
      updates.autoSerialStart = Math.max(1, Math.floor(Number(bulkDraft.autoSerialStart) || 1));
    }
    if (bulkDraft.applyStatus) {
      updates.status = bulkDraft.status;
    }
    if (bulkDraft.applyDuration) {
      if (bulkDraft.durationMode === 'perQuestion') {
        const rawMpq = Number(bulkDraft.minutesPerQuestion);
        if (!Number.isFinite(rawMpq) || rawMpq < 0.2 || rawMpq > 5) {
          showToast('Min / question must be between 0.2 and 5', 'error');
          return;
        }
        updates.durationMode = 'perQuestion';
        updates.minutesPerQuestion = rawMpq;
      } else {
        updates.durationMode = 'fixed';
        updates.durationMinutes = Math.max(
          1,
          Number(bulkDraft.durationMinutes) || examDefaults.durationMinutes
        );
      }
    }
    if (bulkDraft.applyMarksPerQuestion) {
      updates.marksPerQuestion = Math.max(
        0,
        Number.isFinite(Number(bulkDraft.marksPerQuestion))
          ? Number(bulkDraft.marksPerQuestion)
          : examDefaults.marksPerQuestion
      );
    }
    if (bulkDraft.applyNegativeMark) {
      updates.negativeMark = Math.max(
        0,
        Number.isFinite(Number(bulkDraft.negativeMark))
          ? Number(bulkDraft.negativeMark)
          : examDefaults.negativeMark
      );
    }
    if (bulkDraft.applyPublished) {
      updates.isPublished = bulkDraft.isPublished;
    }
    if (bulkDraft.applyRunningDate || bulkDraft.applyStatus) {
      updates.adminScheduleOverride = true;
    }
    const hasRuleUpdates = Object.keys(updates).length > 0;

    if (bulkOnlyMode) {
      if (!hasRuleUpdates) {
        showToast('Select at least one field to update', 'info');
        return;
      }
      const targetExams = examControls
        .filter((ex) => selectedExamIds.has(ex.examId))
        .sort(
          (a, b) =>
            a.courseId.localeCompare(b.courseId) ||
            a.serialNumber - b.serialNumber ||
            a.examId.localeCompare(b.examId)
        );
      if (targetExams.length === 0) return;

      setSavingCourse(true);
      try {
        const { updatedExams, nextVersion } = await bulkUpdateExamControls({
          exams: targetExams,
          updates,
          adminEmail: user.email,
          adminUid: user.uid,
        });
        const updatedById = new Map(updatedExams.map((ex) => [ex.examId, ex]));
        const nextExams = examControls
          .map((ex) => updatedById.get(ex.examId) ?? ex)
          .sort(
            (a, b) =>
              a.courseId.localeCompare(b.courseId) ||
              a.serialNumber - b.serialNumber ||
              a.examId.localeCompare(b.examId)
          );
        onExamControlsChange(nextExams);
        const affectedCourseIds = Array.from(
          new Set(
            updatedExams
              .flatMap((ex) => getExamCourseIdsList(ex))
              .map((cid) => resolveExamCourseId(cid))
          )
        );
        if (bulkDraft.applyPublished) {
          void syncCourseExamCountsSafe(courses, nextExams, user.email);
        }
        void syncLinkedPackagesSafe(affectedCourseIds, courses, nextExams, user.email);
        onCatalogVersionBumped(nextVersion);
        setCourseModalOpen(false);
        setSelectedExamIds(new Set());
        showToast('Bulk edit complete', 'success', `Updated ${updatedExams.length} exam(s)`);
      } catch (err) {
        showToast('Bulk update failed', 'error', err instanceof Error ? err.message : undefined);
      } finally {
        setSavingCourse(false);
      }
      return;
    }

    const sanitized = sanitizeDocId(courseForm.courseId);
    if (!sanitized || !courseForm.title.trim()) {
      setCourseModalTab('details');
      showToast('Course ID and Title are required', 'error');
      return;
    }
    if (courseForm.sourceUrl.trim() && !isSafeHttpUrl(courseForm.sourceUrl)) {
      setCourseModalTab('details');
      showToast('Invalid Source URL', 'error', 'Only http:// and https:// URLs are allowed.');
      return;
    }

    setSavingCourse(true);
    try {
      // Build updated course-level default examSettings when saving defaults
      let nextExamSettings: ExamCourseDefaultSettings | undefined = courseForm.examSettings
        ? { ...courseForm.examSettings }
        : undefined;
      if (rulesSaveAsCourseDefault && (bulkDraft.applyRunningDate || bulkDraft.applyDuration || bulkDraft.applyMarksPerQuestion || bulkDraft.applyNegativeMark)) {
        const merged: ExamCourseDefaultSettings = { ...(nextExamSettings ?? {}) };
        if (bulkDraft.applyRunningDate) {
          if (bulkDraft.clearRunningDates) {
            delete merged.startDate;
            delete merged.runningDateMode;
            delete merged.stepDays;
          } else {
            const cleanDate = normalizeIsoDate(bulkDraft.runningDate);
            if (cleanDate) {
              merged.startDate = cleanDate;
              merged.runningDateMode = bulkDraft.runningDateMode;
              merged.stepDays = Math.max(0, Math.floor(Number(bulkDraft.stepDays) || 0));
            }
          }
        }
        if (bulkDraft.applyDuration) {
          merged.durationMode = bulkDraft.durationMode;
          if (bulkDraft.durationMode === 'perQuestion') {
            merged.minutesPerQuestion = Math.min(
              5,
              Math.max(0.2, Number(bulkDraft.minutesPerQuestion) || 0.5)
            );
          } else {
            merged.durationMinutes = Math.max(
              1,
              Math.round(Number(bulkDraft.durationMinutes) || examDefaults.durationMinutes)
            );
          }
        }
        if (bulkDraft.applyMarksPerQuestion) {
          merged.marksPerQuestion = Math.max(
            0,
            Number.isFinite(Number(bulkDraft.marksPerQuestion))
              ? Number(bulkDraft.marksPerQuestion)
              : examDefaults.marksPerQuestion
          );
        }
        if (bulkDraft.applyNegativeMark) {
          merged.negativeMark = Math.max(
            0,
            Number.isFinite(Number(bulkDraft.negativeMark))
              ? Number(bulkDraft.negativeMark)
              : examDefaults.negativeMark
          );
        }
        nextExamSettings = Object.keys(merged).length > 0 ? merged : undefined;
      }

      const courseTargetExams = editingCourseId
        ? examControls
            .filter((ex) => examBelongsToCourse(ex, sanitized))
            .sort((a, b) => a.serialNumber - b.serialNumber || a.examId.localeCompare(b.examId))
        : [];
      const selectedTargetExams = examControls
        .filter((ex) => selectedExamIds.has(ex.examId))
        .sort(
          (a, b) =>
            a.courseId.localeCompare(b.courseId) ||
            a.serialNumber - b.serialNumber ||
            a.examId.localeCompare(b.examId)
        );
      const targetExamsForRules =
        hasRuleUpdates && editingCourseId
          ? rulesScope === 'selected' && selectedTargetExams.length > 0
            ? selectedTargetExams
            : courseTargetExams
          : [];

      const activeExamCount = examControls.filter(
        (ex) => ex.isPublished !== false && examBelongsToCourse(ex, sanitized)
      ).length;
      const cleanLinkedBookIds = (courseForm.linkedBookIds ?? []).filter(Boolean);
      const cleanLinkedBookTitles = (courseForm.linkedBookTitles ?? []).filter(Boolean);
      const resolvedTheme = resolveCourseTheme(courseForm.theme);
      const cleanExcelCourseId = courseForm.excelCourseId?.trim() || undefined;
      const { courseId: savedId, nextVersion: courseNextVersion } = await saveExamCourse(
        {
          ...courseForm,
          excelCourseId: cleanExcelCourseId,
          defaultEnrolled: false,
          linkedBookIds: cleanLinkedBookIds,
          linkedBookTitles: cleanLinkedBookTitles,
          examSettings: nextExamSettings,
          theme: resolvedTheme,
          examCount: activeExamCount,
        },
        user.email,
        user.uid
      );

      let finalVersion = courseNextVersion;
      let nextExamsState = examControls;
      let appliedExamCount = 0;

      if (targetExamsForRules.length > 0) {
        const { updatedExams, nextVersion: bulkVersion } = await bulkUpdateExamControls({
          exams: targetExamsForRules,
          updates,
          adminEmail: user.email,
          adminUid: user.uid,
        });
        if (bulkVersion !== null) finalVersion = bulkVersion;
        appliedExamCount = updatedExams.length;
        const updatedById = new Map(updatedExams.map((ex) => [ex.examId, ex]));
        nextExamsState = examControls
          .map((ex) => updatedById.get(ex.examId) ?? ex)
          .sort(
            (a, b) =>
              a.courseId.localeCompare(b.courseId) ||
              a.serialNumber - b.serialNumber ||
              a.examId.localeCompare(b.examId)
          );
        onExamControlsChange(nextExamsState);
      }

      const nextUrl = courseForm.sourceUrl.trim();
      const nextDriveId = nextUrl
        ? (nextUrl.includes('/drive/folders/') ? '' : (extractDriveFileId(nextUrl) ?? '')) ||
          courseForm.driveFileId
        : undefined;
      const nextActiveCount = nextExamsState.filter(
        (ex) => ex.isPublished !== false && examBelongsToCourse(ex, savedId)
      ).length;
      const nextItem: ExamCourseCatalogItem = {
        ...courseForm,
        courseId: savedId,
        excelCourseId: cleanExcelCourseId,
        defaultEnrolled: false,
        title: courseForm.title.trim(),
        subtitle: courseForm.subtitle.trim(),
        description: courseForm.description.trim(),
        sourceUrl: nextUrl,
        driveFileId: nextDriveId,
        linkedBookIds: cleanLinkedBookIds,
        linkedBookTitles: cleanLinkedBookTitles,
        examSettings: nextExamSettings,
        theme: resolvedTheme,
        examCount: nextActiveCount,
        updatedBy: user.email,
      };
      const exists = courses.some((c) => c.courseId === savedId);
      const updatedCourses = (
        exists ? courses.map((c) => (c.courseId === savedId ? nextItem : c)) : [...courses, nextItem]
      ).sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
      onCoursesChange(updatedCourses);
      if (appliedExamCount > 0 && bulkDraft.applyPublished) {
        void syncCourseExamCountsSafe(updatedCourses, nextExamsState, user.email);
      }
      if (appliedExamCount > 0) {
        void syncLinkedPackagesSafe([savedId], updatedCourses, nextExamsState, user.email);
      }
      setSelectedCourseId(savedId);
      if (rulesScope === 'selected' && appliedExamCount > 0) {
        setSelectedExamIds(new Set());
      }
      onCatalogVersionBumped(finalVersion);
      showToast(
        exists ? 'Course settings saved' : 'Exam course created',
        'success',
        appliedExamCount > 0
          ? `Applied rules to ${appliedExamCount} exam(s)`
          : undefined
      );
      setCourseModalOpen(false);
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingCourse(false);
    }
  };

  const executeRemoveDriveFileFromCourse = async (params: {
    course: ExamCourseCatalogItem;
    updatedCourse: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'>;
    orphanedExams: ExamControlItem[];
  }) => {
    if (!user?.email || !user?.uid) return;
    const adminEmail = user.email;
    const adminUid = user.uid;
    const { course, updatedCourse, orphanedExams } = params;
    setBusyId(course.courseId);
    try {
      const orphanedIds = orphanedExams.map((ex) => ex.examId);
      const orphanedIdSet = new Set(orphanedIds);
      const nextExams =
        orphanedIds.length > 0
          ? examControls.filter((ex) => !orphanedIdSet.has(ex.examId))
          : examControls;
      const nextCourseCount = nextExams.filter(
        (ex) => ex.isPublished !== false && examBelongsToCourse(ex, course.courseId)
      ).length;
      const coursePayload: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'> = {
        ...updatedCourse,
        examCount: nextCourseCount,
      };
      const { nextVersion: saveVersion } = await saveExamCourse(
        coursePayload,
        adminEmail,
        adminUid
      );
      let finalVersion = saveVersion;
      if (orphanedIds.length > 0) {
        const pruneVersion = await pruneMissingDriveExamData([], orphanedIds, adminUid);
        finalVersion = pruneVersion ?? saveVersion;
      }
      const nextCourses = courses.map((c) =>
        c.courseId === course.courseId
          ? { ...coursePayload, updatedBy: adminEmail, updatedAt: c.updatedAt }
          : c
      );
      onCoursesChange(nextCourses);
      if (orphanedIds.length > 0) {
        onExamControlsChange(nextExams);
        void syncCourseExamCountsSafe(nextCourses, nextExams, adminEmail);
        void syncLinkedPackagesSafe([course.courseId], nextCourses, nextExams, adminEmail);
      }
      onCatalogVersionBumped(finalVersion);
      setPendingDriveFileRemoval(null);
      showToast(
        orphanedIds.length > 0 ? 'Drive file & orphaned exams removed' : 'Drive file link removed',
        'success',
        orphanedIds.length > 0
          ? `${course.title} · ${orphanedIds.length} exam(s) deleted`
          : course.title
      );
    } catch (err) {
      showToast(
        'Failed to remove Drive link',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveDriveFileFromCourse = async (
    course: ExamCourseCatalogItem,
    targetFileId: string
  ) => {
    if (!user?.email || !user?.uid) return;
    const getEffectiveFileId = (item: { driveFileId?: string; sourceUrl?: string }) =>
      item.driveFileId?.trim() ||
      (item.sourceUrl && !item.sourceUrl.includes('/drive/folders/')
        ? (extractDriveFileId(item.sourceUrl) ?? '')
        : '');

    const remainingFiles = (course.sourceFiles ?? []).filter(
      (sf) => getEffectiveFileId(sf) !== targetFileId
    );
    const primaryFid = getEffectiveFileId(course);
    const nextPrimary =
      primaryFid === targetFileId
        ? remainingFiles[0]
        : {
            driveFileId: primaryFid,
            sourceUrl: course.sourceUrl,
            fileName: course.fileName,
          };
    const updatedCourse: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'> = {
      ...course,
      sourceUrl: nextPrimary?.sourceUrl ?? '',
      driveFileId: nextPrimary?.driveFileId || undefined,
      fileName: nextPrimary?.fileName || undefined,
      sourceFiles: remainingFiles,
    };

    const remainingFileIds = new Set<string>(
      remainingFiles.map((sf) => getEffectiveFileId(sf)).filter(Boolean)
    );
    if (nextPrimary?.driveFileId?.trim()) {
      remainingFileIds.add(nextPrimary.driveFileId.trim());
    }
    const otherCoursesKeepingFile = new Set<string>(
      courses
        .filter((other) => other.courseId !== course.courseId)
        .filter((other) => {
          const otherIds = new Set<string>();
          const op = getEffectiveFileId(other);
          if (op) otherIds.add(op);
          (other.sourceFiles ?? []).forEach((sf) => {
            const fid = getEffectiveFileId(sf);
            if (fid) otherIds.add(fid);
          });
          return otherIds.has(targetFileId);
        })
        .map((other) => other.courseId)
    );

    const orphanedExams = examControls.filter((ex) => {
      if (!examBelongsToCourse(ex, course.courseId)) return false;
      const exFid = getEffectiveFileId(ex);
      if (!exFid || exFid !== targetFileId || remainingFileIds.has(exFid)) return false;
      // Preserve shared exams still backed by another course that keeps this Drive file
      const stillBackedElsewhere = Array.from(otherCoursesKeepingFile).some((otherCid) =>
        examBelongsToCourse(ex, otherCid)
      );
      return !stillBackedElsewhere;
    });

    if (orphanedExams.length > 0) {
      setPendingDriveFileRemoval({ course, targetFileId, updatedCourse, orphanedExams });
      return;
    }

    await executeRemoveDriveFileFromCourse({ course, updatedCourse, orphanedExams: [] });
  };

  const handleToggleCoursePublished = async (course: ExamCourseCatalogItem) => {
    if (!user?.email || !user?.uid) return;
    const nextPublished = !course.isPublished;
    setBusyId(course.courseId);
    try {
      const nextVersion = await toggleCoursePublished(
        course.courseId,
        nextPublished,
        user.email,
        user.uid
      );
      onCoursesChange(
        courses.map((c) =>
          c.courseId === course.courseId ? { ...c, isPublished: nextPublished } : c
        )
      );
      onCatalogVersionBumped(nextVersion);
      showToast(
        nextPublished ? 'Exam course activated' : 'Exam course deactivated',
        'success',
        course.title
      );
    } catch (err) {
      showToast('Toggle failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const exclusiveExamsForDeletingCourse = useMemo(() => {
    if (!deletingCourse) return [];
    const targetId = deletingCourse.courseId;
    const otherCourses = courses.filter((c) => c.courseId !== targetId);
    return examControls.filter((ex) => {
      if (!examBelongsToCourse(ex, targetId)) return false;
      return !otherCourses.some((other) => examBelongsToCourse(ex, other.courseId));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deletingCourse, courses, examControls]);

  const handleConfirmDeleteCourse = async () => {
    if (!deletingCourse || !user?.uid) return;
    setBusyId(deletingCourse.courseId);
    try {
      const cascadeIds = exclusiveExamsForDeletingCourse.map((e) => e.examId);
      const cascadeSet = new Set(cascadeIds);
      const nextVersion = await deleteExamCourse(deletingCourse.courseId, user.uid, cascadeIds);
      const nextCourses = courses.filter((c) => c.courseId !== deletingCourse.courseId);
      const nextExams = examControls.filter((e) => !cascadeSet.has(e.examId));
      onCoursesChange(nextCourses);
      onExamControlsChange(nextExams);
      if (user.email) {
        void syncLinkedPackagesSafe([deletingCourse.courseId], nextCourses, nextExams, user.email);
      }
      onCatalogVersionBumped(nextVersion);
      showToast(
        'Exam course deleted',
        'success',
        cascadeIds.length > 0
          ? `${deletingCourse.title} (+${cascadeIds.length} exam(s))`
          : deletingCourse.title
      );
      setDeletingCourse(null);
    } catch (err) {
      showToast('Delete failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  /* ---- Exam Defaults Handlers ---- */
  const openDefaultsModal = () => {
    setDefaultsDraft({ ...examDefaults });
    setDefaultsModalOpen(true);
  };

  const handleSaveDefaults = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email || !user?.uid) return;
    setSavingDefaults(true);
    try {
      const { saved, nextVersion } = await saveExamDefaults(
        defaultsDraft,
        user.email,
        user.uid
      );
      setExamDefaults(saved);
      onCatalogVersionBumped(nextVersion);
      setDefaultsModalOpen(false);
      showToast(
        'Exam defaults saved',
        'success',
        `${saved.durationMinutes}m · +${saved.marksPerQuestion} / -${saved.negativeMark}`
      );
    } catch (err) {
      showToast('Failed to save defaults', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingDefaults(false);
    }
  };

  /* ---- Exam Handlers ---- */
  const openAddControl = (defaultCourseId = '') => {
    setEditingExamId(null);
    const targetCourse = defaultCourseId || courses[0]?.courseId || '';
    const targetCourseObj = courses.find((c) => c.courseId === targetCourse);
    const countInCourse = examControls.filter((e) => examBelongsToCourse(e, targetCourse)).length;
    const inherited = resolveNewExamDefaultsFromCourse(
      targetCourseObj,
      examDefaults,
      undefined,
      countInCourse
    );
    setControlDateInput('');
    setControlForm({
      ...EMPTY_CONTROL_FORM,
      courseId: targetCourse,
      courseIds: targetCourse ? [targetCourse] : [],
      serialNumber: countInCourse + 1,
      runningDate: inherited.runningDate,
      examDate: inherited.runningDate,
      runningDates: inherited.runningDates,
      hasExplicitDate: inherited.hasExplicitDate,
      durationMinutes: inherited.durationMinutes,
      marksPerQuestion: inherited.marksPerQuestion,
      negativeMark: inherited.negativeMark,
      status: inherited.status,
    });
    setControlModalOpen(true);
  };

  const openEditControl = (item: ExamControlItem) => {
    setEditingExamId(item.examId);
    const dates = normalizeRunningDates(item.runningDates, item.runningDate || item.examDate);
    const primaryDate = resolvePrimaryRunningDate(dates);
    const allCids = getExamCourseIdsList(item);
    setControlDateInput('');
    setControlForm({
      examId: item.examId,
      courseId: allCids.join(', '),
      courseIds: allCids,
      title: item.title,
      subject: item.subject || 'General',
      serialNumber: item.serialNumber,
      status: item.status,
      manualArchive: Boolean(item.manualArchive),
      runningDate: primaryDate,
      examDate: primaryDate,
      runningDates: dates,
      adminScheduleOverride: true,
      startTime: item.startTime,
      endTime: item.endTime,
      durationMinutes: item.durationMinutes ?? examDefaults.durationMinutes,
      marksPerQuestion: item.marksPerQuestion ?? examDefaults.marksPerQuestion,
      negativeMark: item.negativeMark ?? examDefaults.negativeMark,
      sheetName: item.sheetName ?? '',
      questionCount: item.questionCount ?? 0,
      syllabus: item.syllabus,
      instruction: item.instruction ?? '',
      isPublished: item.isPublished,
    });
    setControlModalOpen(true);
  };

  const handleSaveControl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email || !user?.uid) return;
    const sanitizedExam = sanitizeDocId(controlForm.examId);
    const parsedCourseIds = Array.from(
      new Set(
        controlForm.courseId
          .split(',')
          .map((part) => sanitizeDocId(part.trim()))
          .filter(Boolean)
      )
    );
    const sanitizedCourse = parsedCourseIds[0] || '';
    if (!sanitizedExam || !controlForm.title.trim()) {
      showToast('Exam ID and title are required', 'error');
      return;
    }

    setSavingControl(true);
    try {
      const existingExam = examControls.find((c) => c.examId === sanitizedExam);
      const prevDates = existingExam
        ? normalizeRunningDates(
            existingExam.runningDates,
            existingExam.runningDate || existingExam.examDate
          )
        : [];
      const pendingDate = normalizeIsoDate(controlDateInput);
      const nextDates = normalizeRunningDates(
        pendingDate
          ? [...(controlForm.runningDates ?? []), pendingDate]
          : controlForm.runningDates ?? [],
        controlForm.runningDate || controlForm.examDate
      );
      const primaryDate = resolvePrimaryRunningDate(nextDates);
      const dateExplicitlyCleared = prevDates.length > 0 && nextDates.length === 0;
      const hasExplicitDate = nextDates.length > 0 || dateExplicitlyCleared;
      const {
        examId: savedId,
        status: savedStatus,
        runningDate: savedDate,
        runningDates: savedDates,
        nextVersion,
      } = await saveExamControl(
        {
          ...controlForm,
          courseId: sanitizedCourse,
          courseIds: parsedCourseIds,
          instruction: controlForm.instruction?.trim() || undefined,
          runningDates: nextDates,
          runningDate: primaryDate,
          examDate: primaryDate,
          hasExplicitDate,
          manualArchive: Boolean(controlForm.manualArchive),
          adminScheduleOverride: true,
        },
        user.email,
        user.uid,
        { dateExplicitlyCleared }
      );
      const nextItem: ExamControlItem = {
        ...controlForm,
        examId: savedId,
        courseId: sanitizedCourse,
        courseIds: parsedCourseIds,
        title: controlForm.title.trim(),
        subject: controlForm.subject.trim() || 'General',
        status: savedStatus,
        storedStatus: savedStatus,
        manualArchive: Boolean(controlForm.manualArchive),
        runningDate: savedDate,
        examDate: savedDate,
        runningDates: savedDates,
        hasExplicitDate,
        adminScheduleOverride: true,
        syllabus: controlForm.syllabus.trim(),
        instruction: controlForm.instruction?.trim() || undefined,
        updatedBy: user.email,
      };
      const exists = Boolean(existingExam);
      const updated = exists
        ? examControls.map((c) => (c.examId === savedId ? nextItem : c))
        : [...examControls, nextItem];
      const sortedNextExams = updated.sort(
        (a, b) => a.courseId.localeCompare(b.courseId) || a.serialNumber - b.serialNumber
      );
      const affectedCourseIds = Array.from(
        new Set([
          ...parsedCourseIds,
          ...(existingExam ? getExamCourseIdsList(existingExam).map((c) => resolveExamCourseId(c)) : []),
        ])
      );
      onExamControlsChange(sortedNextExams);
      void syncCourseExamCountsSafe(courses, sortedNextExams, user.email);
      void syncLinkedPackagesSafe(affectedCourseIds, courses, sortedNextExams, user.email);
      onCatalogVersionBumped(nextVersion);
      showToast(exists ? 'Exam updated' : 'Exam added', 'success', `Status: ${savedStatus}`);
      setControlModalOpen(false);
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingControl(false);
    }
  };

  const handleQuickStatus = async (item: ExamControlItem, nextStatus: ExamStatus) => {
    if (!user?.email || !user?.uid) return;
    const today = getTodayDateString();

    if (nextStatus === 'Archive') {
      if (item.status === 'Archive' && item.storedStatus === 'Archive' && item.manualArchive) return;
      setBusyId(item.examId);
      try {
        const nextVersion = await updateExamStatus(item.examId, 'Archive', user.email, user.uid);
        onExamControlsChange(
          examControls.map((c) =>
            c.examId === item.examId
              ? {
                  ...c,
                  status: 'Archive',
                  storedStatus: 'Archive',
                  manualArchive: true,
                  adminScheduleOverride: true,
                }
              : c
          )
        );
        onCatalogVersionBumped(nextVersion);
        showToast('Exam archived', 'success', item.title);
      } catch (err) {
        showToast('Archive failed', 'error', err instanceof Error ? err.message : undefined);
      } finally {
        setBusyId(null);
      }
      return;
    }

    if (nextStatus === 'Running') {
      setBusyId(item.examId);
      try {
        const existingDates = normalizeRunningDates(
          item.runningDates,
          item.runningDate || item.examDate
        );
        const mergedDates = normalizeRunningDates([...existingDates, today]);
        const payload: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'> = {
          examId: item.examId,
          courseId: item.courseId,
          courseIds: item.courseIds,
          title: item.title,
          subject: item.subject,
          serialNumber: item.serialNumber,
          status: 'Running',
          manualArchive: false,
          runningDates: mergedDates,
          runningDate: today,
          examDate: today,
          hasExplicitDate: true,
          adminScheduleOverride: true,
          startTime: item.startTime,
          endTime: item.endTime,
          durationMinutes: item.durationMinutes ?? examDefaults.durationMinutes,
          marksPerQuestion: item.marksPerQuestion ?? examDefaults.marksPerQuestion,
          negativeMark: item.negativeMark ?? examDefaults.negativeMark,
          sheetName: item.sheetName,
          questionCount: item.questionCount,
          sourceUrl: item.sourceUrl,
          driveFileId: item.driveFileId,
          fileName: item.fileName,
          syllabus: item.syllabus,
          instruction: item.instruction,
          isPublished: item.isPublished,
        };
        const { nextVersion } = await saveExamControl(payload, user.email, user.uid);
        onExamControlsChange(
          examControls.map((c) =>
            c.examId === item.examId
              ? {
                  ...c,
                  status: 'Running',
                  storedStatus: 'Running',
                  manualArchive: false,
                  runningDates: mergedDates,
                  runningDate: today,
                  examDate: today,
                  hasExplicitDate: true,
                  adminScheduleOverride: true,
                }
              : c
          )
        );
        onCatalogVersionBumped(nextVersion);
        showToast(
          'Exam set to Running',
          'success',
          mergedDates.length > 1
            ? `RunningDate: ${today} (${mergedDates.length} dates scheduled)`
            : `RunningDate: ${today}`
        );
      } catch (err) {
        showToast('Update failed', 'error', err instanceof Error ? err.message : undefined);
      } finally {
        setBusyId(null);
      }
      return;
    }

    // Upcoming: only valid when a future RunningDate is scheduled (today < date)
    const existingDates = normalizeRunningDates(
      item.runningDates,
      item.runningDate || item.examDate
    );
    const futureDate = existingDates.find((d) => d > today);
    if (!futureDate) {
      openInlineRoutine(item);
      showToast(
        'Set a future RunningDate',
        'info',
        `Choose a date after ${today} for Upcoming status.`
      );
      return;
    }

    setBusyId(item.examId);
    try {
      const payload: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'> = {
        examId: item.examId,
        courseId: item.courseId,
        courseIds: item.courseIds,
        title: item.title,
        subject: item.subject,
        serialNumber: item.serialNumber,
        status: 'Upcoming',
        manualArchive: false,
        runningDates: existingDates,
        runningDate: futureDate,
        examDate: futureDate,
        hasExplicitDate: true,
        adminScheduleOverride: true,
        startTime: item.startTime,
        endTime: item.endTime,
        durationMinutes: item.durationMinutes ?? examDefaults.durationMinutes,
        marksPerQuestion: item.marksPerQuestion ?? examDefaults.marksPerQuestion,
        negativeMark: item.negativeMark ?? examDefaults.negativeMark,
        sheetName: item.sheetName,
        questionCount: item.questionCount,
        sourceUrl: item.sourceUrl,
        driveFileId: item.driveFileId,
        fileName: item.fileName,
        syllabus: item.syllabus,
        instruction: item.instruction,
        isPublished: item.isPublished,
      };
      const { nextVersion } = await saveExamControl(payload, user.email, user.uid);
      onExamControlsChange(
        examControls.map((c) =>
          c.examId === item.examId
            ? {
                ...c,
                status: 'Upcoming',
                storedStatus: 'Upcoming',
                manualArchive: false,
                runningDate: futureDate,
                examDate: futureDate,
                runningDates: existingDates,
                adminScheduleOverride: true,
              }
            : c
        )
      );
      onCatalogVersionBumped(nextVersion);
      showToast('Exam set to Upcoming', 'success', `RunningDate: ${futureDate}`);
    } catch (err) {
      showToast('Update failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleSyncDailyStatuses = async () => {
    if (!user?.email || !user?.uid || staleStatusCount === 0) return;
    setSyncingDaily(true);
    try {
      const { updatedCount, nextVersion } = await syncDailyExamStatuses(
        examControls,
        user.email,
        user.uid
      );
      onExamControlsChange(
        examControls.map((ex) => ({
          ...ex,
          storedStatus: ex.status,
        }))
      );
      if (nextVersion !== null) onCatalogVersionBumped(nextVersion);
      showToast(
        `Synced ${updatedCount} exam status(es) to Firestore`,
        'success',
        `Updated for today (${getTodayDateString()})`
      );
    } catch (err) {
      showToast('Daily sync failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSyncingDaily(false);
    }
  };

  const handleToggleExamPublished = async (item: ExamControlItem) => {
    if (!user?.email || !user?.uid) return;
    const nextPublished = !item.isPublished;
    setBusyId(item.examId);
    try {
      const nextVersion = await toggleExamControlPublished(
        item.examId,
        nextPublished,
        user.email,
        user.uid
      );
      const nextExams = examControls.map((c) =>
        c.examId === item.examId ? { ...c, isPublished: nextPublished } : c
      );
      onExamControlsChange(nextExams);
      void syncCourseExamCountsSafe(courses, nextExams, user.email);
      onCatalogVersionBumped(nextVersion);
      showToast(
        nextPublished ? 'Exam activated' : 'Exam deactivated',
        'success',
        item.title
      );
    } catch (err) {
      showToast('Toggle failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const openInlineRoutine = (item: ExamControlItem) => {
    const dates = normalizeRunningDates(item.runningDates, item.runningDate || item.examDate);
    const primaryDate = resolvePrimaryRunningDate(dates);
    setInlineDateInput('');
    setInlineEditId(item.examId);
    setInlineDraft({
      serialNumber: item.serialNumber,
      subject: item.subject || 'General',
      runningDate: primaryDate,
      runningDates: dates,
      startTime: item.startTime,
      endTime: item.endTime,
      durationMinutes: item.durationMinutes ?? examDefaults.durationMinutes,
      marksPerQuestion: item.marksPerQuestion ?? examDefaults.marksPerQuestion,
      negativeMark: item.negativeMark ?? examDefaults.negativeMark,
      sheetName: item.sheetName ?? '',
      syllabus: item.syllabus,
      instruction: item.instruction ?? '',
      markArchive: Boolean(item.manualArchive),
      adminScheduleOverride: true,
    });
  };

  const handleSaveInlineRoutine = async (item: ExamControlItem) => {
    if (!user?.email || !user?.uid) return;
    setBusyId(item.examId);
    try {
      const prevDates = normalizeRunningDates(
        item.runningDates,
        item.runningDate || item.examDate
      );
      const pendingDate = normalizeIsoDate(inlineDateInput);
      const nextDates = normalizeRunningDates(
        pendingDate ? [...inlineDraft.runningDates, pendingDate] : inlineDraft.runningDates,
        inlineDraft.runningDate
      );
      const primaryDate = resolvePrimaryRunningDate(nextDates);
      const dateExplicitlyCleared = prevDates.length > 0 && nextDates.length === 0;
      const hasExplicitDate = nextDates.length > 0 || dateExplicitlyCleared;
      const nextStatus = resolveExamStatusByDates(
        inlineDraft.markArchive ? 'Archive' : 'Upcoming',
        nextDates,
        undefined,
        item.questionCount
      );
      const updatedInput: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'> = {
        examId: item.examId,
        courseId: item.courseId,
        courseIds: item.courseIds,
        title: item.title,
        status: nextStatus,
        manualArchive: inlineDraft.markArchive,
        runningDates: nextDates,
        runningDate: primaryDate,
        examDate: primaryDate,
        hasExplicitDate,
        adminScheduleOverride: true,
        isPublished: item.isPublished,
        serialNumber: Math.max(1, Number(inlineDraft.serialNumber) || 1),
        subject: inlineDraft.subject.trim() || 'General',
        startTime: inlineDraft.startTime,
        endTime: inlineDraft.endTime,
        durationMinutes: Math.max(
          1,
          Number(inlineDraft.durationMinutes) || examDefaults.durationMinutes
        ),
        marksPerQuestion: Math.max(
          0,
          Number.isFinite(Number(inlineDraft.marksPerQuestion))
            ? Number(inlineDraft.marksPerQuestion)
            : examDefaults.marksPerQuestion
        ),
        negativeMark: Math.max(
          0,
          Number.isFinite(Number(inlineDraft.negativeMark))
            ? Number(inlineDraft.negativeMark)
            : examDefaults.negativeMark
        ),
        sheetName: inlineDraft.sheetName.trim() || undefined,
        questionCount: item.questionCount,
        sourceUrl: item.sourceUrl,
        driveFileId: item.driveFileId,
        fileName: item.fileName,
        syllabus: inlineDraft.syllabus,
        instruction: inlineDraft.instruction.trim() || undefined,
      };
      const {
        status: savedStatus,
        runningDate: savedDate,
        runningDates: savedDates,
        nextVersion,
      } = await saveExamControl(updatedInput, user.email, user.uid, { dateExplicitlyCleared });
      onExamControlsChange(
        examControls
          .map((c) =>
            c.examId === item.examId
              ? {
                  ...c,
                  ...updatedInput,
                  status: savedStatus,
                  storedStatus: savedStatus,
                  manualArchive: inlineDraft.markArchive,
                  runningDate: savedDate,
                  examDate: savedDate,
                  runningDates: savedDates,
                  hasExplicitDate,
                  adminScheduleOverride: true,
                }
              : c
          )
          .sort((a, b) => a.courseId.localeCompare(b.courseId) || a.serialNumber - b.serialNumber)
      );
      onCatalogVersionBumped(nextVersion);
      setInlineEditId(null);
      setInlineDateInput('');
      showToast('Routine saved', 'success', `${item.title} (${savedStatus})`);
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDeleteControl = async () => {
    if (!deletingControl || !user?.uid) return;
    setBusyId(deletingControl.examId);
    try {
      const nextVersion = await deleteExamControl(deletingControl.examId, user.uid);
      const nextExams = examControls.filter((c) => c.examId !== deletingControl.examId);
      onExamControlsChange(nextExams);
      if (user.email) {
        const affectedCids = Array.from(
          new Set(getExamCourseIdsList(deletingControl).map((c) => resolveExamCourseId(c)))
        );
        void syncCourseExamCountsSafe(courses, nextExams, user.email);
        void syncLinkedPackagesSafe(affectedCids, courses, nextExams, user.email);
      }
      onCatalogVersionBumped(nextVersion);
      showToast('Exam deleted', 'success', deletingControl.title);
      setDeletingControl(null);
    } catch (err) {
      showToast('Delete failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const toggleSelectExamId = (examId: string) => {
    setSelectedExamIds((prev) => {
      const next = new Set(prev);
      if (next.has(examId)) next.delete(examId);
      else next.add(examId);
      return next;
    });
  };

  const toggleSelectExamList = (list: ExamControlItem[]) => {
    if (list.length === 0) return;
    setSelectedExamIds((prev) => {
      const next = new Set(prev);
      const allSelected = list.every((ex) => next.has(ex.examId));
      if (allSelected) {
        list.forEach((ex) => next.delete(ex.examId));
      } else {
        list.forEach((ex) => next.add(ex.examId));
      }
      return next;
    });
  };

  const openBulkEditModal = () => {
    if (selectedExamIds.size === 0) return;
    const selectedExams = examControls.filter((ex) => selectedExamIds.has(ex.examId));
    const uniqueCourseIds = Array.from(
      new Set(
        selectedExams
          .flatMap((ex) => getExamCourseIdsList(ex))
          .map((cid) => resolveExamCourseId(cid))
          .filter(Boolean)
      )
    );
    if (uniqueCourseIds.length === 1) {
      const targetCourse = courses.find((c) => c.courseId === uniqueCourseIds[0]);
      if (targetCourse) {
        openEditCourse(targetCourse, 'rules');
        setRulesScope('selected');
        setRulesSaveAsCourseDefault(true);
        return;
      }
    }
    setEditingCourseId(null);
    setRulesCourseId(null);
    setBulkOnlyMode(true);
    setCourseModalTab('rules');
    setRulesScope('selected');
    setRulesSaveAsCourseDefault(false);
    setBulkDraft(buildRulesDraftFromCourse(undefined));
    setCourseModalOpen(true);
  };

  /* ---- Import / Sync Exams from Drive or Excel ---- */
  const handleSyncAllFromExamFolder = async (
    silentIfEmpty = false,
    onlyNewOrModified = false
  ) => {
    if (syncingFolderRef.current) return;
    if (boundExamUrls.length === 0 || !user?.email || !user?.uid) {
      if (!silentIfEmpty) {
        showToast('Exam source URL not set', 'info', 'Set examsSourceUrl under Drive Sources.');
      }
      return;
    }

    syncingFolderRef.current = true;
    setSyncingFolderAll(true);
    try {
      const workbooksMap = new Map<
        string,
        {
          url: string;
          fileId?: string;
          fileName?: string;
          mimeType?: string;
          modifiedTime?: string;
        }
      >();
      let hasSuccessfulFolderScan = false;
      const scannedDriveFileIds = new Set<string>();
      const scannedUrls = new Set<string>();

      for (const sourceUrl of boundExamUrls) {
        if (extractDriveFolderId(sourceUrl)) {
          const files = await listDriveFolderFiles(sourceUrl, driveAccessToken);
          hasSuccessfulFolderScan = true;
          const sheets = files.filter(isCourseOrQbSpreadsheet);
          sheets.forEach((f) => {
            scannedDriveFileIds.add(f.id);
            const fallbackViewUrl = `https://drive.google.com/file/d/${f.id}/view`;
            if (f.webViewLink) scannedUrls.add(f.webViewLink);
            scannedUrls.add(fallbackViewUrl);
            if (!workbooksMap.has(f.id)) {
              workbooksMap.set(f.id, {
                url: f.webViewLink || fallbackViewUrl,
                fileId: f.id,
                fileName: f.name,
                mimeType: f.mimeType,
                modifiedTime: f.modifiedTime,
              });
            }
          });
        } else {
          const fid = extractDriveFileId(sourceUrl) ?? undefined;
          if (fid) scannedDriveFileIds.add(fid);
          scannedUrls.add(sourceUrl);
          const key = fid || sourceUrl;
          if (!workbooksMap.has(key)) {
            workbooksMap.set(key, { url: sourceUrl, fileId: fid });
          }
        }
      }

      const detectMissingDriveItems = (
        targetCourses: ExamCourseCatalogItem[],
        targetExams: ExamControlItem[]
      ) => {
        if (!hasSuccessfulFolderScan) return;
        const missingCourseSet = new Set<string>();
        const missingTitles: string[] = [];

        targetCourses.forEach((c) => {
          const candidateFiles =
            c.sourceFiles && c.sourceFiles.length > 0
              ? c.sourceFiles
              : c.driveFileId?.trim() || extractDriveFileId(c.sourceUrl || '')
                ? [
                    {
                      driveFileId:
                        c.driveFileId?.trim() || extractDriveFileId(c.sourceUrl || '') || '',
                      sourceUrl: c.sourceUrl.trim(),
                    },
                  ]
                : [];
          if (candidateFiles.length === 0) return;
          const anyFileSurvives = candidateFiles.some(
            (sf) =>
              (sf.driveFileId && scannedDriveFileIds.has(sf.driveFileId)) ||
              (sf.sourceUrl && scannedUrls.has(sf.sourceUrl.trim()))
          );
          if (!anyFileSurvives) {
            missingCourseSet.add(c.courseId);
            missingTitles.push(c.title || c.courseId);
          }
        });

        const survivingCourses = targetCourses.filter((c) => !missingCourseSet.has(c.courseId));
        const missingExamSet = new Set<string>();

        targetExams.forEach((ex) => {
          const fid = ex.driveFileId?.trim() || extractDriveFileId(ex.sourceUrl || '') || '';
          const missingFile =
            Boolean(fid) &&
            !scannedDriveFileIds.has(fid) &&
            !scannedUrls.has((ex.sourceUrl || '').trim());
          const belongsOnlyToMissingCourse =
            getExamCourseIdsList(ex).some((cid) =>
              missingCourseSet.has(resolveCourseIdMatch(cid, targetCourses) || cid)
            ) &&
            !survivingCourses.some((sc) =>
              getExamCourseIdsList(ex).some(
                (cid) =>
                  cid === sc.courseId ||
                  resolveCourseIdMatch(cid, targetCourses) === sc.courseId
              )
            );
          if (missingFile || belongsOnlyToMissingCourse) {
            missingExamSet.add(ex.examId);
            if (!belongsOnlyToMissingCourse) {
              missingTitles.push(ex.title || ex.examId);
            }
          }
        });

        const nextCourseIds = Array.from(missingCourseSet).sort();
        const nextExamIds = Array.from(missingExamSet).sort();
        const missingSig = `${nextCourseIds.join(',')}|${nextExamIds.join(',')}`;
        if (
          (nextCourseIds.length > 0 || nextExamIds.length > 0) &&
          missingSig !== readStoredDismissKey(DISMISSED_MISSING_DRIVE_KEY)
        ) {
          setMissingFromDrive({
            courseIds: nextCourseIds,
            examIds: nextExamIds,
            titles: Array.from(new Set(missingTitles)),
          });
        } else {
          setMissingFromDrive(null);
        }
      };

      let workbooksToParse = Array.from(workbooksMap.values());
      if (onlyNewOrModified) {
        workbooksToParse = workbooksToParse.filter((wb) => {
          const linkedCourses = courses.filter(
            (c) =>
              (wb.fileId && c.driveFileId === wb.fileId) ||
              c.sourceUrl === wb.url ||
              (c.sourceFiles ?? []).some(
                (sf) =>
                  (wb.fileId && sf.driveFileId === wb.fileId) ||
                  (wb.url && sf.sourceUrl === wb.url)
              )
          );
          const hasLinkedExamDirectly = examControls.some(
            (ex) =>
              (wb.fileId && ex.driveFileId === wb.fileId) ||
              ex.sourceUrl === wb.url
          );
          const hasAnyLinkedExam =
            hasLinkedExamDirectly ||
            linkedCourses.some((lc) =>
              examControls.some((ex) => examBelongsToCourse(ex, lc.courseId))
            );

          if (!hasAnyLinkedExam) return true;

          // If Drive returned modifiedTime (OAuth connected), skip downloading only when stored modifiedTime + contentHash match
          const matchingSourceFiles = linkedCourses.flatMap((c) =>
            (c.sourceFiles ?? []).filter(
              (sf) =>
                (wb.fileId && sf.driveFileId === wb.fileId) ||
                (wb.url && sf.sourceUrl === wb.url)
            )
          );

          if (wb.modifiedTime) {
            const upToDateByTimestamp = matchingSourceFiles.some(
              (sf) =>
                sf.modifiedTime === wb.modifiedTime && Boolean(sf.contentHash)
            );
            return !upToDateByTimestamp;
          }

          // When modifiedTime is absent (public folder proxy), download & verify contentHash inside loop
          return true;
        });
        if (workbooksToParse.length === 0) {
          detectMissingDriveItems(courses, examControls);
          return;
        }
      }

      if (workbooksToParse.length === 0) {
        detectMissingDriveItems(courses, examControls);
        if (!silentIfEmpty) {
          showToast('No exam spreadsheets found', 'info');
        }
        return;
      }

      const originalCoursesById = new Map(courses.map((c) => [c.courseId, c]));
      const originalExamsById = new Map(examControls.map((ex) => [ex.examId, ex]));
      const mergedCoursesMap = new Map(courses.map((c) => [c.courseId, c]));
      const mergedExamsMap = new Map(examControls.map((ex) => [ex.examId, ex]));
      const parsedCourseIdsTouched = new Set<string>();
      const parsedExamIdsTouched = new Set<string>();
      const collectedValidationWarnings: ExamWorkbookValidationWarning[] = [];
      const collectedWebSnapshots: Record<
        string,
        ParsedExamWorkbookResult['questionsByExamId'][string]
      > = {};
      const parsedWorkbooksMeta: Array<{
        fileId?: string;
        url: string;
        claimedExamIds: Set<string>;
      }> = [];
      let lastNextVersion: number | null = null;

      for (const wb of workbooksToParse) {
        const buffer = await downloadDriveWorkbookBuffer(
          wb.fileId || wb.url,
          wb.mimeType,
          driveAccessToken
        );
        const contentHash = computeWorkbookHash(buffer);

        if (onlyNewOrModified) {
          const existingMatchingSourceFiles = courses.flatMap((c) =>
            (c.sourceFiles ?? []).filter(
              (sf) =>
                (wb.fileId && sf.driveFileId === wb.fileId) ||
                (wb.url && sf.sourceUrl === wb.url)
            )
          );
          const sameContentHash =
            existingMatchingSourceFiles.length > 0 &&
            existingMatchingSourceFiles.some((sf) => sf.contentHash === contentHash);
          const hasAnyLinkedExam =
            examControls.some(
              (ex) =>
                (wb.fileId && ex.driveFileId === wb.fileId) ||
                ex.sourceUrl === wb.url
            ) ||
            courses.some(
              (c) =>
                ((wb.fileId && c.driveFileId === wb.fileId) ||
                  c.sourceUrl === wb.url ||
                  (c.sourceFiles ?? []).some(
                    (sf) =>
                      (wb.fileId && sf.driveFileId === wb.fileId) ||
                      (wb.url && sf.sourceUrl === wb.url)
                  )) &&
                examControls.some((ex) => examBelongsToCourse(ex, c.courseId))
            );

          if (sameContentHash && hasAnyLinkedExam && !wb.modifiedTime) {
            continue;
          }
        }

        const wbSourceEntry: ExamCourseSourceFile | undefined =
          wb.fileId || wb.url
            ? {
                driveFileId: wb.fileId || extractDriveFileId(wb.url) || '',
                sourceUrl: wb.url,
                ...(wb.fileName ? { fileName: wb.fileName } : {}),
                ...(wb.modifiedTime ? { modifiedTime: wb.modifiedTime } : {}),
                contentHash,
              }
            : undefined;

        const parsed = parseExamWorkbookBuffer(
          buffer,
          wb.url,
          wb.fileId,
          wb.fileName
        );
        if (parsed.warnings.length > 0) {
          collectedValidationWarnings.push(...parsed.warnings);
        }
        parsed.courses.forEach((c) => {
          const currentCourses = Array.from(mergedCoursesMap.values());
          const matchedId =
            resolveCourseIdMatch(c.courseId, currentCourses) ||
            (c.title ? resolveCourseIdMatch(c.title, currentCourses) : undefined);
          const existingCourse = matchedId ? mergedCoursesMap.get(matchedId) : undefined;
          const isDifferentSourceFile = Boolean(
            existingCourse &&
              ((c.driveFileId &&
                existingCourse.driveFileId &&
                existingCourse.driveFileId !== c.driveFileId) ||
                (c.sourceUrl &&
                  existingCourse.sourceUrl &&
                  existingCourse.sourceUrl !== c.sourceUrl) ||
                (!c.driveFileId &&
                  !c.sourceUrl &&
                  (existingCourse.driveFileId || existingCourse.sourceUrl)))
          );

          const targetCid = existingCourse ? existingCourse.courseId : c.courseId;
          const mergedFiles = mergeCourseSourceFiles(
            existingCourse?.sourceFiles ??
              (existingCourse && (existingCourse.driveFileId || existingCourse.sourceUrl)
                ? [
                    {
                      driveFileId: existingCourse.driveFileId || '',
                      sourceUrl: existingCourse.sourceUrl,
                      ...(existingCourse.fileName ? { fileName: existingCourse.fileName } : {}),
                    },
                  ]
                : []),
            wbSourceEntry
          );

          if (isDifferentSourceFile && existingCourse) {
            // Preserve primary course metadata & append/update this workbook in sourceFiles
            mergedCoursesMap.set(targetCid, {
              ...existingCourse,
              sourceFiles: mergedFiles,
              updatedBy: user.email!,
            });
            parsedCourseIdsTouched.add(targetCid);
            return;
          }

          const coursePayload: ExamCourseCatalogItem = {
            ...c,
            courseId: targetCid,
            sourceFiles: mergedFiles,
            linkedBookIds: existingCourse?.linkedBookIds,
            linkedBookTitles: existingCourse?.linkedBookTitles,
            examSettings: existingCourse?.examSettings,
            theme: existingCourse?.theme ?? { ...DEFAULT_COURSE_THEME },
            revision: existingCourse?.revision,
            contentHash: existingCourse?.contentHash,
            updatedBy: user.email!,
            updatedAt: existingCourse?.updatedAt,
          };
          mergedCoursesMap.set(targetCid, coursePayload);
          parsedCourseIdsTouched.add(targetCid);
        });

        const allKnownCourses = Array.from(mergedCoursesMap.values());
        const claimedExamIds = new Set<string>();
        const wbReferencedCourseIds = new Set<string>();

        parsed.exams.forEach((rawEx) => {
          const rawCourseIds = getExamCourseIdsList(rawEx);
          const resolvedCourseIds = Array.from(
            new Set(
              rawCourseIds.map((cid) => resolveCourseIdMatch(cid, allKnownCourses) || cid)
            )
          );
          const resolvedCid = resolvedCourseIds[0] || rawEx.courseId;
          resolvedCourseIds.forEach((cid) => wbReferencedCourseIds.add(cid));
          let resolvedEid = rawEx.examId;
          const existingCollision = mergedExamsMap.get(resolvedEid);
          const exactSameCourseCollision =
            existingCollision &&
            getExamCourseIdsList(existingCollision).some(
              (cid) => (resolveCourseIdMatch(cid, allKnownCourses) || cid) === resolvedCid
            );

          if (existingCollision && !exactSameCourseCollision) {
            const courseSlug = resolvedCid.replace(/^exam_course_/, '');
            const strippedEid = resolvedEid.replace(/^exam_/, '');
            resolvedEid = sanitizeDocId(`exam_${courseSlug}_${strippedEid}`);
          } else if (!existingCollision && rawEx.sheetName?.trim()) {
            // Reconcile renamed exams in-place when SheetName + courseId + workbook match an existing doc
            const targetSheetLower = rawEx.sheetName.trim().toLowerCase();
            const sheetCandidates = Array.from(mergedExamsMap.values()).filter((ex) => {
              if (claimedExamIds.has(ex.examId)) return false;
              if ((ex.sheetName?.trim().toLowerCase() || '') !== targetSheetLower) return false;
              const matchesCourse = getExamCourseIdsList(ex).some(
                (cid) => (resolveCourseIdMatch(cid, allKnownCourses) || cid) === resolvedCid
              );
              if (!matchesCourse) return false;
              if (wb.fileId && ex.driveFileId && ex.driveFileId !== wb.fileId) return false;
              return true;
            });
            if (sheetCandidates.length > 0) {
              sheetCandidates.sort((a, b) => {
                const aTitleMatch = a.title.trim() === rawEx.title.trim() ? 1 : 0;
                const bTitleMatch = b.title.trim() === rawEx.title.trim() ? 1 : 0;
                if (bTitleMatch !== aTitleMatch) return bTitleMatch - aTitleMatch;
                return toExamUpdatedEpochMs(b.updatedAt) - toExamUpdatedEpochMs(a.updatedAt);
              });
              resolvedEid = sheetCandidates[0].examId;
            }
          }

          claimedExamIds.add(resolvedEid);
          const prevExam = mergedExamsMap.get(resolvedEid);
          // Admin owns RunningDate(s), Status, Serial, Duration, Marks & NegativeMark;
          // preserve existing values on sync, and auto-inherit course examSettings for NEW exams.
          const targetCourseObj = mergedCoursesMap.get(resolvedCid);
          const existingCountInCourse = Array.from(mergedExamsMap.values()).filter((ex) =>
            getExamCourseIdsList(ex).some(
              (cid) => (resolveCourseIdMatch(cid, allKnownCourses) || cid) === resolvedCid
            )
          ).length;
          const newDefaults = !prevExam
            ? resolveNewExamDefaultsFromCourse(
                targetCourseObj,
                examDefaults,
                rawEx.questionCount,
                existingCountInCourse
              )
            : null;
          const preservedDates = prevExam
            ? normalizeRunningDates(
                prevExam.runningDates,
                prevExam.runningDate || prevExam.examDate
              )
            : newDefaults!.runningDates;
          const preservedPrimaryDate = prevExam
            ? resolvePrimaryRunningDate(preservedDates)
            : newDefaults!.runningDate;
          const preservedStatus = prevExam
            ? resolveExamStatusByDates(
                prevExam.manualArchive || preservedDates.length === 0
                  ? prevExam.storedStatus || prevExam.status
                  : 'Upcoming',
                preservedDates,
                undefined,
                rawEx.questionCount ?? prevExam.questionCount
              )
            : newDefaults!.status;
          const finalExam: ExamControlItem = {
            ...rawEx,
            examId: resolvedEid,
            courseId: resolvedCid,
            courseIds: resolvedCourseIds,
            subject:
              prevExam?.subject && prevExam.subject.trim() && prevExam.subject !== 'General' && rawEx.subject === 'General'
                ? prevExam.subject
                : rawEx.subject,
            serialNumber: prevExam ? prevExam.serialNumber : rawEx.serialNumber,
            runningDates: preservedDates,
            runningDate: preservedPrimaryDate,
            examDate: preservedPrimaryDate,
            hasExplicitDate: prevExam
              ? Boolean(prevExam.hasExplicitDate || preservedDates.length > 0)
              : newDefaults!.hasExplicitDate,
            status: preservedStatus,
            storedStatus: prevExam?.storedStatus ?? preservedStatus,
            manualArchive: Boolean(prevExam?.manualArchive),
            durationMinutes: prevExam?.durationMinutes ?? newDefaults!.durationMinutes,
            marksPerQuestion: prevExam?.marksPerQuestion ?? newDefaults!.marksPerQuestion,
            negativeMark: prevExam?.negativeMark ?? newDefaults!.negativeMark,
            negativeMarkPerWrong: prevExam?.negativeMark ?? newDefaults!.negativeMark,
            adminScheduleOverride: true,
            updatedBy: user.email!,
            updatedAt: prevExam?.updatedAt,
          };
          mergedExamsMap.set(resolvedEid, finalExam);
          parsedExamIdsTouched.add(resolvedEid);
          const parsedQuestionsForExam = parsed.questionsByExamId[rawEx.examId];
          if (parsedQuestionsForExam && parsedQuestionsForExam.length > 0) {
            collectedWebSnapshots[resolvedEid] = parsedQuestionsForExam;
          }
        });

        // Ensure courses without a dedicated Courses sheet still record every contributing file in sourceFiles
        if (wbSourceEntry) {
          wbReferencedCourseIds.forEach((cid) => {
            const targetCourse = mergedCoursesMap.get(cid);
            if (!targetCourse) return;
            const mergedFiles = mergeCourseSourceFiles(
              targetCourse.sourceFiles ??
                (targetCourse.driveFileId || targetCourse.sourceUrl
                  ? [
                      {
                        driveFileId: targetCourse.driveFileId || '',
                        sourceUrl: targetCourse.sourceUrl,
                        ...(targetCourse.fileName ? { fileName: targetCourse.fileName } : {}),
                      },
                    ]
                  : []),
              wbSourceEntry
            );
            mergedCoursesMap.set(cid, {
              ...targetCourse,
              sourceUrl: targetCourse.sourceUrl || wb.url,
              driveFileId: targetCourse.driveFileId || wbSourceEntry.driveFileId || undefined,
              fileName: targetCourse.fileName || wb.fileName,
              sourceFiles: mergedFiles,
            });
            parsedCourseIdsTouched.add(cid);
          });
        }

        parsedWorkbooksMeta.push({
          fileId: wb.fileId,
          url: wb.url,
          claimedExamIds,
        });
      }

      if (parsedCourseIdsTouched.size > 0 || parsedExamIdsTouched.size > 0) {
        // Detect any stale/renamed exams that still point to a freshly parsed workbook but were not in this parse
        const staleWorkbookExamIds: string[] = [];
        parsedWorkbooksMeta.forEach((meta) => {
          Array.from(mergedExamsMap.values()).forEach((ex) => {
            if (meta.claimedExamIds.has(ex.examId)) return;
            const belongsToParsedWb =
              (meta.fileId && ex.driveFileId === meta.fileId) ||
              (meta.url && ex.sourceUrl === meta.url);
            if (belongsToParsedWb) {
              staleWorkbookExamIds.push(ex.examId);
            }
          });
        });

        const uniqueStaleIds = Array.from(new Set(staleWorkbookExamIds));
        // On manual Sync Drive Exams, automatically remove old/renamed stale rows from the re-parsed workbook
        const autoPruneStale = !silentIfEmpty && uniqueStaleIds.length > 0;
        if (autoPruneStale) {
          uniqueStaleIds.forEach((eid) => {
            mergedExamsMap.delete(eid);
            parsedExamIdsTouched.delete(eid);
          });
        }

        const allMergedCourses = Array.from(mergedCoursesMap.values());
        const allMergedExams = Array.from(mergedExamsMap.values());
        const countsByCourse = new Map<string, number>();
        allMergedCourses.forEach((c) => countsByCourse.set(c.courseId, 0));
        allMergedExams.forEach((ex) => {
          if (ex.isPublished === false) return;
          const resolvedCids = Array.from(
            new Set(
              getExamCourseIdsList(ex).map(
                (cid) => resolveCourseIdMatch(cid, allMergedCourses) || cid
              )
            )
          );
          resolvedCids.forEach((resolvedCid) => {
            countsByCourse.set(resolvedCid, (countsByCourse.get(resolvedCid) ?? 0) + 1);
          });
        });

        // Diff-before-write: only write courses & exams that are new or changed
        const changedCoursesToWrite = allMergedCourses
          .map((c) => ({
            ...c,
            examCount: countsByCourse.get(c.courseId) ?? c.examCount ?? 0,
          }))
          .filter(
            (c) =>
              parsedCourseIdsTouched.has(c.courseId) &&
              hasCourseDocChanged(originalCoursesById.get(c.courseId), c)
          );
        const changedExamsToWrite = Array.from(parsedExamIdsTouched)
          .map((eid) => mergedExamsMap.get(eid))
          .filter((ex): ex is ExamControlItem =>
            Boolean(ex && hasExamDocChanged(originalExamsById.get(ex.examId), ex))
          );

        if (!silentIfEmpty) {
          setSyncValidationWarnings(collectedValidationWarnings);
        } else if (collectedValidationWarnings.length > 0) {
          setSyncValidationWarnings(collectedValidationWarnings);
        }

        if (Object.keys(collectedWebSnapshots).length > 0) {
          void saveWebExamSnapshots(collectedWebSnapshots);
        }

        if (
          changedCoursesToWrite.length === 0 &&
          changedExamsToWrite.length === 0 &&
          !autoPruneStale
        ) {
          detectMissingDriveItems(courses, examControls);
          if (!silentIfEmpty) {
            showToast(
              'Already up to date',
              'info',
              `${workbooksToParse.length} workbook(s) checked · 0 Firestore writes`
            );
          }
          return;
        }

        if (changedCoursesToWrite.length > 0 || changedExamsToWrite.length > 0) {
          lastNextVersion = await importParsedExamWorkbook(
            changedCoursesToWrite,
            changedExamsToWrite,
            user.email,
            user.uid,
            countsByCourse
          );
        }

        if (autoPruneStale) {
          const pruneVersion = await pruneMissingDriveExamData([], uniqueStaleIds, user.uid);
          if (pruneVersion !== null) {
            lastNextVersion = pruneVersion;
          }
        }

        const nextCoursesSorted = allMergedCourses
          .map((c) => ({
            ...c,
            examCount: countsByCourse.get(c.courseId) ?? c.examCount ?? 0,
          }))
          .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
        const nextExamsSorted = allMergedExams.sort(
          (a, b) => a.courseId.localeCompare(b.courseId) || a.serialNumber - b.serialNumber
        );

        onCoursesChange(nextCoursesSorted);
        onExamControlsChange(nextExamsSorted);
        detectMissingDriveItems(nextCoursesSorted, nextExamsSorted);
        void syncCourseExamCountsSafe(nextCoursesSorted, nextExamsSorted, user.email);
        const syncedCourseIds = Array.from(
          new Set([
            ...changedCoursesToWrite.map((c) => c.courseId),
            ...changedExamsToWrite.flatMap((ex) => getExamCourseIdsList(ex)),
          ])
        );
        void syncLinkedPackagesSafe(syncedCourseIds, nextCoursesSorted, nextExamsSorted, user.email);
        onCatalogVersionBumped(lastNextVersion);
        showToast(
          silentIfEmpty
            ? 'Auto-synced updated Drive workbook(s)'
            : `Synced ${workbooksToParse.length} Exam workbook(s)`,
          'success',
          `${changedCoursesToWrite.length} course(s) · ${changedExamsToWrite.length} exam(s) updated${
            autoPruneStale ? ` · removed ${uniqueStaleIds.length} old duplicate(s)` : ''
          }`
        );
      } else {
        if (!silentIfEmpty) {
          setSyncValidationWarnings([]);
        }
        detectMissingDriveItems(courses, examControls);
      }
    } catch (err) {
      if (err instanceof DriveAuthError && err.tokenExpired) {
        clearDriveToken();
      }
      if (!silentIfEmpty) {
        showToast('Exam sync failed', 'error', err instanceof Error ? err.message : undefined);
      }
    } finally {
      syncingFolderRef.current = false;
      setSyncingFolderAll(false);
    }
  };

  const handlePruneMissingFromDrive = async () => {
    if (!missingFromDrive || !user?.uid) return;
    setPruningDriveMissing(true);
    try {
      const courseSet = new Set(missingFromDrive.courseIds);
      const examSet = new Set(missingFromDrive.examIds);
      const rawExamDocIds = examControls
        .filter((e) => examSet.has(e.examId) && e.docId)
        .map((e) => e.docId as string);
      const nextVersion = await pruneMissingDriveExamData(
        missingFromDrive.courseIds,
        missingFromDrive.examIds,
        user.uid,
        rawExamDocIds
      );
      const nextCourses = courses.filter((c) => !courseSet.has(c.courseId));
      const nextExams = examControls.filter((e) => !examSet.has(e.examId));
      onCoursesChange(nextCourses);
      onExamControlsChange(nextExams);
      if (user.email) {
        void syncCourseExamCountsSafe(nextCourses, nextExams, user.email);
        void syncLinkedPackagesSafe(missingFromDrive.courseIds, nextCourses, nextExams, user.email);
      }
      onCatalogVersionBumped(nextVersion);
      showToast(
        'Missing Drive items removed',
        'success',
        `${missingFromDrive.courseIds.length} course(s) · ${missingFromDrive.examIds.length} exam(s)`
      );
      writeStoredDismissKey(DISMISSED_MISSING_DRIVE_KEY, '');
      setDismissedMissingDriveKey('');
      setMissingFromDrive(null);
      setConfirmPruneDriveOpen(false);
    } catch (err) {
      showToast('Cleanup failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setPruningDriveMissing(false);
    }
  };

  const handleDeleteAllOrphanExams = async () => {
    if (orphanExams.length === 0 || !user?.uid) return;
    setDeletingAllOrphans(true);
    try {
      const orphanIds = orphanExams.map((e) => e.examId);
      const orphanSet = new Set(orphanIds);
      const nextVersion = await pruneMissingDriveExamData([], orphanIds, user.uid);
      const nextExams = examControls.filter((e) => !orphanSet.has(e.examId));
      onExamControlsChange(nextExams);
      onCatalogVersionBumped(nextVersion);
      showToast('Unlinked exams deleted', 'success', `${orphanIds.length} exam(s) removed`);
      setConfirmDeleteOrphansOpen(false);
    } catch (err) {
      showToast('Delete failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setDeletingAllOrphans(false);
    }
  };

  const handleDeleteDuplicateSheetExams = async () => {
    if (duplicateSheetExams.examIds.length === 0 || !user?.uid) return;
    setDeletingDuplicates(true);
    try {
      const dupIds = duplicateSheetExams.examIds;
      const dupSet = new Set(dupIds);
      const affectedCids = Array.from(
        new Set(
          examControls
            .filter((e) => dupSet.has(e.examId))
            .flatMap((e) => getExamCourseIdsList(e))
            .map((cid) => resolveExamCourseId(cid))
        )
      );
      const nextVersion = await pruneMissingDriveExamData([], dupIds, user.uid);
      const nextExams = examControls.filter((e) => !dupSet.has(e.examId));
      onExamControlsChange(nextExams);
      if (user.email) {
        void syncCourseExamCountsSafe(courses, nextExams, user.email);
        void syncLinkedPackagesSafe(affectedCids, courses, nextExams, user.email);
      }
      onCatalogVersionBumped(nextVersion);
      showToast('Duplicate exams removed', 'success', `${dupIds.length} older duplicate(s) removed`);
      setConfirmDeleteDuplicatesOpen(false);
    } catch (err) {
      showToast('Cleanup failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setDeletingDuplicates(false);
    }
  };

  // Auto-sync configured Exam Drive sources on load and tab return (throttled to every 5 minutes)
  useEffect(() => {
    if (loading || !user?.email || !user?.uid) return;
    if (boundExamUrls.length === 0) return;
    const scanKey = boundExamUrls.join('|');
    if (autoScannedFolderRef.current !== scanKey) {
      autoScannedFolderRef.current = scanKey;
      void handleSyncAllFromExamFolder(true, courses.length > 0);
    }

    let lastCheckAt = Date.now();
    const triggerCheck = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastCheckAt < 300_000) return;
      lastCheckAt = Date.now();
      void handleSyncAllFromExamFolder(true, true);
    };

    window.addEventListener('focus', triggerCheck);
    document.addEventListener('visibilitychange', triggerCheck);

    return () => {
      window.removeEventListener('focus', triggerCheck);
      document.removeEventListener('visibilitychange', triggerCheck);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, boundExamUrls, user?.email, user?.uid, courses.length]);

  const openImportModal = () => {
    setImportSourceUrl(examsSourceUrl);
    setDriveFolderFiles([]);
    setParsedResult(null);
    setImportError(null);
    setImportModalOpen(true);
  };

  const handleScanImportSource = async (explicitToken?: string) => {
    const url = importSourceUrl.trim();
    if (!url) {
      setImportError(
        'Enter a Google Drive Folder/File URL, Google Sheet URL, or upload a local .xlsx file.'
      );
      return;
    }
    const token = explicitToken ?? driveAccessToken;

    setScanningImport(true);
    setImportError(null);
    setDriveFolderFiles([]);
    setParsedResult(null);

    try {
      if (extractDriveFolderId(url)) {
        const files = await listDriveFolderFiles(url, token);
        const workbooks = files.filter(isCourseOrQbSpreadsheet);
        if (workbooks.length === 0) {
          setImportError('No .xlsx, .csv, or Google Sheet files found inside this Drive folder.');
        } else {
          setDriveFolderFiles(workbooks);
        }
      } else {
        const fileId = extractDriveFileId(url) ?? undefined;
        const buffer = await downloadDriveWorkbookBuffer(url, undefined, token);
        const parsed = parseExamWorkbookBuffer(buffer, url, fileId);
        const contentHash = computeWorkbookHash(buffer);
        const entry: ExamCourseSourceFile | undefined =
          fileId || url
            ? { driveFileId: fileId ?? '', sourceUrl: url, contentHash }
            : undefined;
        if (entry) {
          parsed.courses = parsed.courses.map((c) => ({
            ...c,
            sourceFiles: mergeCourseSourceFiles(c.sourceFiles, entry),
          }));
        }
        setParsedResult(parsed);
      }
    } catch (err) {
      if (err instanceof DriveAuthError && err.tokenExpired) {
        clearDriveToken();
      }
      setImportError(err instanceof Error ? err.message : 'Unable to scan Drive source.');
    } finally {
      setScanningImport(false);
    }
  };

  const handleSelectDriveWorkbook = async (file: DriveFileItem) => {
    setScanningImport(true);
    setImportError(null);
    try {
      const shareUrl = file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`;
      const buffer = await downloadDriveWorkbookBuffer(
        file.id,
        file.mimeType,
        driveAccessToken
      );
      const parsed = parseExamWorkbookBuffer(
        buffer,
        shareUrl,
        file.id,
        file.name
      );
      const entry: ExamCourseSourceFile = {
        driveFileId: file.id,
        sourceUrl: shareUrl,
        fileName: file.name,
        ...(file.modifiedTime ? { modifiedTime: file.modifiedTime } : {}),
        contentHash: computeWorkbookHash(buffer),
      };
      parsed.courses = parsed.courses.map((c) => ({
        ...c,
        sourceFiles: mergeCourseSourceFiles(c.sourceFiles, entry),
      }));
      setParsedResult(parsed);
    } catch (err) {
      if (err instanceof DriveAuthError && err.tokenExpired) {
        clearDriveToken();
      }
      setImportError(err instanceof Error ? err.message : 'Unable to parse selected workbook.');
    } finally {
      setScanningImport(false);
    }
  };

  const handleLocalExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    try {
      const buffer = await file.arrayBuffer();
      const trimmedInput = importSourceUrl.trim();
      const fallbackUrl =
        trimmedInput && !extractDriveFolderId(trimmedInput)
          ? trimmedInput
          : '';
      const fallbackFileId = fallbackUrl ? (extractDriveFileId(fallbackUrl) ?? undefined) : undefined;
      const parsed = parseExamWorkbookBuffer(
        buffer,
        fallbackUrl,
        fallbackFileId,
        file.name
      );
      if (fallbackFileId || fallbackUrl) {
        const entry: ExamCourseSourceFile = {
          driveFileId: fallbackFileId ?? '',
          sourceUrl: fallbackUrl,
          fileName: file.name,
          contentHash: computeWorkbookHash(buffer),
        };
        parsed.courses = parsed.courses.map((c) => ({
          ...c,
          sourceFiles: mergeCourseSourceFiles(c.sourceFiles, entry),
        }));
      }
      setParsedResult(parsed);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Could not parse Excel/CSV file.');
    }
  };

  const handleCommitImportedWorkbook = async () => {
    if (!parsedResult || !user?.email || !user?.uid) return;
    setImportingToFirestore(true);
    try {
      const originalCoursesById = new Map(courses.map((c) => [c.courseId, c]));
      const originalExamsById = new Map(examControls.map((ex) => [ex.examId, ex]));
      // Merge locally first so matched CourseIDs attach exams to existing courses without overwriting other files
      const courseMap = new Map(courses.map((c) => [c.courseId, c]));
      const touchedCourseIds = new Set<string>();
      const touchedExamIds = new Set<string>();

      const importedSampleCourse = parsedResult.courses[0];
      const importedSourceEntry: ExamCourseSourceFile | undefined =
        importedSampleCourse?.sourceFiles?.[0] ||
        (parsedResult.exams[0]?.driveFileId || parsedResult.exams[0]?.sourceUrl
          ? {
              driveFileId: parsedResult.exams[0].driveFileId ?? '',
              sourceUrl: parsedResult.exams[0].sourceUrl ?? '',
              ...(parsedResult.exams[0].fileName ? { fileName: parsedResult.exams[0].fileName } : {}),
            }
          : undefined);

      parsedResult.courses.forEach((c) => {
        const currentCourses = Array.from(courseMap.values());
        const matchedId =
          resolveCourseIdMatch(c.courseId, currentCourses) ||
          (c.title ? resolveCourseIdMatch(c.title, currentCourses) : undefined);
        const existingCourse = matchedId ? courseMap.get(matchedId) : undefined;
        const isDifferentSourceFile = Boolean(
          existingCourse &&
            ((c.driveFileId &&
              existingCourse.driveFileId &&
              existingCourse.driveFileId !== c.driveFileId) ||
              (c.sourceUrl &&
                existingCourse.sourceUrl &&
                existingCourse.sourceUrl !== c.sourceUrl) ||
              (!c.driveFileId &&
                !c.sourceUrl &&
                (existingCourse.driveFileId || existingCourse.sourceUrl)))
        );

        const targetCid = existingCourse ? existingCourse.courseId : c.courseId;
        const incomingEntry =
          c.sourceFiles?.[0] ||
          (c.driveFileId || c.sourceUrl
            ? {
                driveFileId: c.driveFileId ?? '',
                sourceUrl: c.sourceUrl,
                ...(c.fileName ? { fileName: c.fileName } : {}),
              }
            : undefined);
        const mergedFiles = mergeCourseSourceFiles(
          existingCourse?.sourceFiles ??
            (existingCourse && (existingCourse.driveFileId || existingCourse.sourceUrl)
              ? [
                  {
                    driveFileId: existingCourse.driveFileId || '',
                    sourceUrl: existingCourse.sourceUrl,
                    ...(existingCourse.fileName ? { fileName: existingCourse.fileName } : {}),
                  },
                ]
              : []),
          incomingEntry
        );

        if (isDifferentSourceFile && existingCourse) {
          courseMap.set(targetCid, {
            ...existingCourse,
            sourceFiles: mergedFiles,
            updatedBy: user.email!,
          });
          touchedCourseIds.add(targetCid);
          return;
        }

        const coursePayload: ExamCourseCatalogItem = {
          ...c,
          courseId: targetCid,
          sourceFiles: mergedFiles,
          linkedBookIds: existingCourse?.linkedBookIds,
          linkedBookTitles: existingCourse?.linkedBookTitles,
          examSettings: existingCourse?.examSettings,
          theme: existingCourse?.theme ?? { ...DEFAULT_COURSE_THEME },
          updatedBy: user.email!,
          updatedAt: existingCourse?.updatedAt,
        };
        courseMap.set(targetCid, coursePayload);
        touchedCourseIds.add(targetCid);
      });

      const allCoursesSnapshot = Array.from(courseMap.values());
      const examMap = new Map(examControls.map((ex) => [ex.examId, ex]));
      const claimedImportIds = new Set<string>();
      const importedDriveFileId =
        importedSourceEntry?.driveFileId || parsedResult.exams.find((e) => e.driveFileId)?.driveFileId;
      const importedSourceUrl =
        importedSourceEntry?.sourceUrl || parsedResult.exams.find((e) => e.sourceUrl)?.sourceUrl;
      const importedReferencedCourseIds = new Set<string>();

      parsedResult.exams.forEach((rawEx) => {
        const rawCourseIds = getExamCourseIdsList(rawEx);
        const resolvedCourseIds = Array.from(
          new Set(
            rawCourseIds.map((cid) => resolveCourseIdMatch(cid, allCoursesSnapshot) || cid)
          )
        );
        const resolvedCid = resolvedCourseIds[0] || rawEx.courseId;
        resolvedCourseIds.forEach((cid) => importedReferencedCourseIds.add(cid));
        let resolvedEid = rawEx.examId;
        const existingCollision = examMap.get(resolvedEid);
        const exactSameCourseCollision =
          existingCollision &&
          getExamCourseIdsList(existingCollision).some(
            (cid) => (resolveCourseIdMatch(cid, allCoursesSnapshot) || cid) === resolvedCid
          );

        if (existingCollision && !exactSameCourseCollision) {
          const courseSlug = resolvedCid.replace(/^exam_course_/, '');
          const strippedEid = resolvedEid.replace(/^exam_/, '');
          resolvedEid = sanitizeDocId(`exam_${courseSlug}_${strippedEid}`);
        } else if (!existingCollision && rawEx.sheetName?.trim()) {
          const targetSheetLower = rawEx.sheetName.trim().toLowerCase();
          const sheetCandidates = Array.from(examMap.values()).filter((ex) => {
            if (claimedImportIds.has(ex.examId)) return false;
            if ((ex.sheetName?.trim().toLowerCase() || '') !== targetSheetLower) return false;
            const matchesCourse = getExamCourseIdsList(ex).some(
              (cid) => (resolveCourseIdMatch(cid, allCoursesSnapshot) || cid) === resolvedCid
            );
            if (!matchesCourse) return false;
            if (importedDriveFileId && ex.driveFileId && ex.driveFileId !== importedDriveFileId)
              return false;
            return true;
          });
          if (sheetCandidates.length > 0) {
            sheetCandidates.sort((a, b) => {
              const aTitleMatch = a.title.trim() === rawEx.title.trim() ? 1 : 0;
              const bTitleMatch = b.title.trim() === rawEx.title.trim() ? 1 : 0;
              if (bTitleMatch !== aTitleMatch) return bTitleMatch - aTitleMatch;
              return toExamUpdatedEpochMs(b.updatedAt) - toExamUpdatedEpochMs(a.updatedAt);
            });
            resolvedEid = sheetCandidates[0].examId;
          }
        }

        claimedImportIds.add(resolvedEid);
        const prevExam = examMap.get(resolvedEid);
        // Admin owns RunningDate(s), Status, Serial, Duration, Marks & NegativeMark;
        // preserve existing values on import, and auto-inherit course examSettings for NEW exams.
        const targetCourseObj = courseMap.get(resolvedCid);
        const existingCountInCourse = Array.from(examMap.values()).filter((ex) =>
          getExamCourseIdsList(ex).some(
            (cid) => (resolveCourseIdMatch(cid, allCoursesSnapshot) || cid) === resolvedCid
          )
        ).length;
        const newDefaults = !prevExam
          ? resolveNewExamDefaultsFromCourse(
              targetCourseObj,
              examDefaults,
              rawEx.questionCount,
              existingCountInCourse
            )
          : null;
        const preservedDates = prevExam
          ? normalizeRunningDates(
              prevExam.runningDates,
              prevExam.runningDate || prevExam.examDate
            )
          : newDefaults!.runningDates;
        const preservedPrimaryDate = prevExam
          ? resolvePrimaryRunningDate(preservedDates)
          : newDefaults!.runningDate;
        const preservedStatus = prevExam
          ? resolveExamStatusByDates(
              prevExam.manualArchive || preservedDates.length === 0
                ? prevExam.storedStatus || prevExam.status
                : 'Upcoming',
              preservedDates,
              undefined,
              rawEx.questionCount ?? prevExam.questionCount
            )
          : newDefaults!.status;
        const finalExam: ExamControlItem = {
          ...rawEx,
          examId: resolvedEid,
          courseId: resolvedCid,
          courseIds: resolvedCourseIds,
          subject:
            prevExam?.subject && prevExam.subject.trim() && prevExam.subject !== 'General' && rawEx.subject === 'General'
              ? prevExam.subject
              : rawEx.subject,
          serialNumber: prevExam ? prevExam.serialNumber : rawEx.serialNumber,
          runningDates: preservedDates,
          runningDate: preservedPrimaryDate,
          examDate: preservedPrimaryDate,
          hasExplicitDate: prevExam
            ? Boolean(prevExam.hasExplicitDate || preservedDates.length > 0)
            : newDefaults!.hasExplicitDate,
          status: preservedStatus,
          storedStatus: prevExam?.storedStatus ?? preservedStatus,
          manualArchive: Boolean(prevExam?.manualArchive),
          durationMinutes: prevExam?.durationMinutes ?? newDefaults!.durationMinutes,
          marksPerQuestion: prevExam?.marksPerQuestion ?? newDefaults!.marksPerQuestion,
          negativeMark: prevExam?.negativeMark ?? newDefaults!.negativeMark,
          negativeMarkPerWrong: prevExam?.negativeMark ?? newDefaults!.negativeMark,
          adminScheduleOverride: true,
          updatedBy: user.email!,
          updatedAt: prevExam?.updatedAt,
        };
        examMap.set(resolvedEid, finalExam);
        touchedExamIds.add(resolvedEid);
      });

      if (importedSourceEntry) {
        importedReferencedCourseIds.forEach((cid) => {
          const targetCourse = courseMap.get(cid);
          if (!targetCourse) return;
          const mergedFiles = mergeCourseSourceFiles(
            targetCourse.sourceFiles ??
              (targetCourse.driveFileId || targetCourse.sourceUrl
                ? [
                    {
                      driveFileId: targetCourse.driveFileId || '',
                      sourceUrl: targetCourse.sourceUrl,
                      ...(targetCourse.fileName ? { fileName: targetCourse.fileName } : {}),
                    },
                  ]
                : []),
            importedSourceEntry
          );
          courseMap.set(cid, {
            ...targetCourse,
            sourceUrl: targetCourse.sourceUrl || importedSourceEntry.sourceUrl,
            driveFileId: targetCourse.driveFileId || importedSourceEntry.driveFileId || undefined,
            fileName: targetCourse.fileName || importedSourceEntry.fileName,
            sourceFiles: mergedFiles,
          });
          touchedCourseIds.add(cid);
        });
      }

      const staleImportedExamIds: string[] = [];
      if (importedDriveFileId || importedSourceUrl) {
        Array.from(examMap.values()).forEach((ex) => {
          if (claimedImportIds.has(ex.examId)) return;
          const belongsToImportedWb =
            (importedDriveFileId && ex.driveFileId === importedDriveFileId) ||
            (importedSourceUrl && ex.sourceUrl === importedSourceUrl);
          if (belongsToImportedWb) {
            staleImportedExamIds.push(ex.examId);
            examMap.delete(ex.examId);
            touchedExamIds.delete(ex.examId);
          }
        });
      }

      const allCourses = Array.from(courseMap.values());
      const allExams = Array.from(examMap.values());
      const countsByCourse = new Map<string, number>();
      allCourses.forEach((c) => countsByCourse.set(c.courseId, 0));
      allExams.forEach((ex) => {
        if (ex.isPublished === false) return;
        const resolvedCids = Array.from(
          new Set(
            getExamCourseIdsList(ex).map((cid) => resolveCourseIdMatch(cid, allCourses) || cid)
          )
        );
        resolvedCids.forEach((resolvedCid) => {
          countsByCourse.set(resolvedCid, (countsByCourse.get(resolvedCid) ?? 0) + 1);
        });
      });

      const coursesToWrite = allCourses
        .map((c) => ({
          ...c,
          examCount: countsByCourse.get(c.courseId) ?? c.examCount ?? 0,
        }))
        .filter(
          (c) =>
            touchedCourseIds.has(c.courseId) &&
            hasCourseDocChanged(originalCoursesById.get(c.courseId), c)
        );
      const examsToWrite = Array.from(touchedExamIds)
        .map((eid) => examMap.get(eid))
        .filter((ex): ex is ExamControlItem =>
          Boolean(ex && hasExamDocChanged(originalExamsById.get(ex.examId), ex))
        );

      let nextVersion: number | null = null;
      if (coursesToWrite.length > 0 || examsToWrite.length > 0) {
        nextVersion = await importParsedExamWorkbook(
          coursesToWrite,
          examsToWrite,
          user.email,
          user.uid,
          countsByCourse
        );
      }
      if (Object.keys(parsedResult.questionsByExamId).length > 0) {
        void saveWebExamSnapshots(parsedResult.questionsByExamId);
      }
      if (staleImportedExamIds.length > 0) {
        const pruneVersion = await pruneMissingDriveExamData([], staleImportedExamIds, user.uid);
        if (pruneVersion !== null) {
          nextVersion = pruneVersion;
        }
      }

      const nextCoursesSorted = allCourses
        .map((c) => ({
          ...c,
          examCount: countsByCourse.get(c.courseId) ?? c.examCount ?? 0,
        }))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
      const nextExamsSorted = allExams.sort(
        (a, b) => a.courseId.localeCompare(b.courseId) || a.serialNumber - b.serialNumber
      );

      onCoursesChange(nextCoursesSorted);
      onExamControlsChange(nextExamsSorted);
      void syncCourseExamCountsSafe(nextCoursesSorted, nextExamsSorted, user.email);
      const importedCourseIds = Array.from(
        new Set([
          ...coursesToWrite.map((c) => c.courseId),
          ...examsToWrite.flatMap((ex) => getExamCourseIdsList(ex)),
        ])
      );
      void syncLinkedPackagesSafe(importedCourseIds, nextCoursesSorted, nextExamsSorted, user.email);

      onCatalogVersionBumped(nextVersion);
      showToast(
        'Exam workbook imported to Firestore',
        'success',
        `${parsedResult.courses.length} course(s), ${parsedResult.exams.length} exam(s)`
      );
      setImportModalOpen(false);
    } catch (err) {
      showToast('Import failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setImportingToFirestore(false);
    }
  };

  const renderExamTable = (list: ExamControlItem[]) => {
    if (list.length === 0) return null;
    const allInListSelected = list.every((item) => selectedExamIds.has(item.examId));

    return (
      <div className="overflow-x-auto">
        <table
          className={`${EXCEL_TABLE} table-fixed`}
          style={{ minWidth: `${FIXED_OTHER_COLS_WIDTH + examColWidth}px` }}
        >
          <colgroup>
            <col style={{ width: '34px' }} />
            <col style={{ width: '42px' }} />
            <col style={{ width: `${examColWidth}px` }} />
            <col style={{ width: '72px' }} />
            <col style={{ width: '102px' }} />
            <col style={{ width: '56px' }} />
            <col style={{ width: '96px' }} />
            <col style={{ width: '118px' }} />
            <col style={{ width: '176px' }} />
            <col style={{ width: '58px' }} />
            <col style={{ width: '256px' }} />
          </colgroup>
          <thead>
            <tr className={EXCEL_THEAD_ROW}>
              <th className="w-[34px] border-b border-r border-slate-200/80 px-2 py-2 text-center dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={allInListSelected}
                  onChange={() => toggleSelectExamList(list)}
                  aria-label="Select all exams in section"
                  className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500 dark:border-zinc-700 dark:bg-zinc-950"
                />
              </th>
              <th className={EXCEL_TH_INDEX}>#</th>
              <th className={`${EXCEL_TH} relative select-none overflow-hidden`}>
                <span className="block truncate pr-2">Exam</span>
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize Exam column width"
                  title={`Drag to resize Exam column (${examColWidth}px · double-click to reset)`}
                  onPointerDown={handleStartExamColResize}
                  onDoubleClick={handleResetExamColWidth}
                  className={`group absolute inset-y-0 right-0 z-10 flex w-2.5 cursor-col-resize items-center justify-center transition-colors hover:bg-indigo-500/20 ${
                    isResizingExamCol ? 'bg-indigo-500/25' : ''
                  }`}
                >
                  <span
                    className={`h-4 w-[2px] rounded-full transition-colors ${
                      isResizingExamCol
                        ? 'bg-indigo-600 dark:bg-indigo-400'
                        : 'bg-slate-300/90 group-hover:bg-indigo-500 dark:bg-slate-700 dark:group-hover:bg-indigo-400'
                    }`}
                  />
                </div>
              </th>
              <th className={`${EXCEL_TH} text-center`}>Syllabus</th>
              <th className={EXCEL_TH}>RunningDate</th>
              <th className={EXCEL_TH}>Dur</th>
              <th className={EXCEL_TH}>Marks / Neg</th>
              <th className={EXCEL_TH}>Sheet</th>
              <th className={EXCEL_TH}>Status</th>
              <th className={EXCEL_TH}>App</th>
              <th className={`${EXCEL_TH} text-right`}>Actions</th>
            </tr>
          </thead>
          <tbody className={EXCEL_TBODY}>
            {list.map((item) => {
              const isBusy = busyId === item.examId;
              const isEditingInline = inlineEditId === item.examId;
              const isChecked = selectedExamIds.has(item.examId);
              const hasSyllabusOrInstruction = Boolean(
                item.syllabus.trim() || item.instruction?.trim()
              );

              return [
                <tr
                  key={item.examId}
                  className={`${EXCEL_TR} ${
                    isChecked ? 'bg-indigo-50/50 dark:bg-indigo-950/25' : ''
                  }`}
                >
                  <td className="w-8 border-b border-r border-slate-200/70 px-2 py-2 text-center dark:border-slate-800/80">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleSelectExamId(item.examId)}
                      aria-label={`Select ${item.title}`}
                      className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500 dark:border-zinc-700 dark:bg-zinc-950"
                    />
                  </td>
                  <td className={EXCEL_TD_INDEX}>{item.serialNumber}</td>
                  <td className={`${EXCEL_TD} overflow-hidden`}>
                    <button
                      type="button"
                      onClick={() => setAnalyticsTarget({ kind: 'exam', exam: item })}
                      title={item.title}
                      className="block w-full max-w-full overflow-hidden text-left font-medium text-zinc-900 hover:text-indigo-600 dark:text-zinc-100 dark:hover:text-indigo-400"
                    >
                      <span className="block truncate">
                        {item.title}
                        {(item.courseIds?.length ?? 0) > 1 && (
                          <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 tabular-nums dark:bg-indigo-950/60 dark:text-indigo-300">
                            {item.courseIds!.length} courses
                          </span>
                        )}
                      </span>
                    </button>
                  </td>
                  <td className={`${EXCEL_TD} text-center whitespace-nowrap`}>
                    <button
                      type="button"
                      onClick={() => setSyllabusModalExam(item)}
                      data-tip={
                        hasSyllabusOrInstruction
                          ? 'View Syllabus'
                          : 'No Syllabus (Click to add/view)'
                      }
                      aria-label={`View syllabus for ${item.title}`}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded border transition-colors ${
                        hasSyllabusOrInstruction
                          ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950'
                          : 'border-zinc-200 bg-white text-zinc-400 hover:bg-zinc-50 hover:text-zinc-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-300'
                      }`}
                    >
                      <FileText className="h-3.5 w-3.5" />
                    </button>
                  </td>
                  {(() => {
                    const allDates = normalizeRunningDates(
                      item.runningDates,
                      item.runningDate || item.examDate
                    );
                    const primary = item.runningDate || item.examDate || '—';
                    return (
                      <td
                        title={
                          allDates.length > 1
                            ? `Scheduled dates (${allDates.length}): ${allDates.join(', ')}`
                            : allDates.length === 1
                              ? `Scheduled: ${allDates[0]}`
                              : 'No RunningDate scheduled'
                        }
                        className={`${EXCEL_TD} text-[11px] text-zinc-700 tabular-nums whitespace-nowrap dark:text-zinc-300`}
                      >
                        <span className="inline-flex items-center gap-1">
                          <span>{primary}</span>
                          {allDates.length > 1 && (
                            <span className="rounded bg-indigo-100 px-1 py-0.5 text-[9px] font-semibold text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300">
                              +{allDates.length - 1}
                            </span>
                          )}
                        </span>
                      </td>
                    );
                  })()}
                  <td
                    className={`${EXCEL_TD} text-[11px] text-zinc-700 tabular-nums whitespace-nowrap dark:text-zinc-300`}
                  >
                    {item.durationMinutes ?? examDefaults.durationMinutes}m
                  </td>
                  <td
                    className={`${EXCEL_TD} text-[11px] text-zinc-700 tabular-nums whitespace-nowrap dark:text-zinc-300`}
                  >
                    +{item.marksPerQuestion ?? examDefaults.marksPerQuestion} / -
                    {item.negativeMark ?? examDefaults.negativeMark}
                  </td>
                  <td
                    title={`${item.sheetName || '—'}${item.questionCount ? ` (${item.questionCount}Q)` : ''}`}
                    className={`${EXCEL_TD} overflow-hidden text-ellipsis text-[11px] text-zinc-600 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                  >
                    {item.sheetName || '—'}
                    {item.questionCount ? ` (${item.questionCount}Q)` : ''}
                  </td>
                  <td className={`${EXCEL_TD} whitespace-nowrap`}>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge tone={examStatusToTone(item.status)} label={item.status} />
                      <div className="inline-flex items-center rounded border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-700 dark:bg-zinc-950">
                        {(
                          [
                            { id: 'Running' as const, icon: Play, tip: 'Set Running' },
                            { id: 'Upcoming' as const, icon: Clock, tip: 'Set Upcoming' },
                            { id: 'Archive' as const, icon: Archive, tip: 'Set Archive' },
                          ] as const
                        ).map((opt) => {
                          const Icon = opt.icon;
                          const selected = item.status === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleQuickStatus(item, opt.id)}
                              data-tip={opt.tip}
                              aria-label={opt.tip}
                              className={`inline-flex h-5 w-5 items-center justify-center rounded ${
                                selected
                                  ? 'bg-white text-indigo-600 shadow-xs dark:bg-zinc-800 dark:text-indigo-400'
                                  : 'text-zinc-400 hover:text-zinc-900 dark:text-zinc-500 dark:hover:text-zinc-200'
                              }`}
                            >
                              <Icon className="h-3 w-3" />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </td>
                  <td className={`${EXCEL_TD} whitespace-nowrap`}>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleToggleExamPublished(item)}
                      data-tip={item.isPublished ? 'Active — Click to Deactivate' : 'Inactive — Click to Activate'}
                      aria-label={item.isPublished ? 'Deactivate exam' : 'Activate exam'}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded border ${
                        item.isPublished
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : 'border-zinc-200 bg-white text-zinc-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-500'
                      }`}
                    >
                      <Power className="h-3.5 w-3.5" />
                    </button>
                  </td>
                  <td className={`${EXCEL_TD} text-right whitespace-nowrap`}>
                    <div className="inline-flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          isEditingInline ? setInlineEditId(null) : openInlineRoutine(item)
                        }
                        data-tip="Schedule / Routine"
                        aria-label={`Schedule ${item.title}`}
                        className={`inline-flex h-7 w-7 items-center justify-center rounded border ${
                          isEditingInline
                            ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                            : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800'
                        }`}
                      >
                        <Calendar className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setAnalyticsTarget({ kind: 'exam', exam: item })}
                        data-tip="Analytics"
                        aria-label={`Analytics for ${item.title}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-indigo-700 dark:hover:text-indigo-300"
                      >
                        <BarChart3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const shareUrl = `${window.location.origin}/?exam=${encodeURIComponent(item.examId)}`;
                          try {
                            await navigator.clipboard.writeText(shareUrl);
                            showToast('Web Exam link copied', 'success');
                          } catch {
                            showToast('Copy failed', 'error');
                          }
                        }}
                        data-tip="Copy Web Exam Link"
                        aria-label={`Copy web exam link for ${item.title}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                      </button>
                      {onOpenExamsPortal ? (
                        <button
                          type="button"
                          onClick={() => onOpenExamsPortal(item.examId)}
                          data-tip="Open Web Exam"
                          aria-label={`Open web exam ${item.title}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:border-emerald-300 hover:text-emerald-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-emerald-700 dark:hover:text-emerald-300"
                        >
                          <Globe className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <a
                          href={`/?exam=${encodeURIComponent(item.examId)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-tip="Open Web Exam"
                          aria-label={`Open web exam ${item.title}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:border-emerald-300 hover:text-emerald-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-emerald-700 dark:hover:text-emerald-300"
                        >
                          <Globe className="h-3.5 w-3.5" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenExamLeaderboard(item.examId)}
                        data-tip="Leaderboard"
                        aria-label={`Leaderboard for ${item.title}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-indigo-700 dark:hover:text-indigo-300"
                      >
                        <Trophy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditControl(item)}
                        data-tip="Edit Exam"
                        aria-label={`Edit ${item.title}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setDeletingControl(item)}
                        data-tip="Delete Exam"
                        aria-label={`Delete ${item.title}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-500 dark:hover:border-red-900/60 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>,
                isEditingInline ? (
                  <tr
                    key={`${item.examId}-inline`}
                    className="bg-zinc-50/90 dark:bg-zinc-950/60"
                  >
                    <td colSpan={11} className="px-3.5 py-2.5">
                      <div className="space-y-2.5 rounded-md border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                              Serial #
                            </label>
                            <input
                              type="number"
                              min={1}
                              value={inlineDraft.serialNumber}
                              onChange={(e) =>
                                setInlineDraft((d) => ({
                                  ...d,
                                  serialNumber: Number(e.target.value),
                                }))
                              }
                              className="mt-1 h-7 w-full rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                              Subject
                            </label>
                            <input
                              type="text"
                              list="subject-suggestions"
                              value={inlineDraft.subject}
                              onChange={(e) =>
                                setInlineDraft((d) => ({ ...d, subject: e.target.value }))
                              }
                              className="mt-1 h-7 w-full rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                              RunningDates (re-run supported)
                            </label>
                            <div className="mt-1 flex items-center gap-1">
                              <input
                                type="date"
                                value={inlineDateInput}
                                onChange={(e) => setInlineDateInput(e.target.value)}
                                className="h-7 min-w-0 flex-1 rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const clean = normalizeIsoDate(inlineDateInput);
                                  if (!clean) return;
                                  setInlineDraft((d) => {
                                    const nextDates = normalizeRunningDates([
                                      ...d.runningDates,
                                      clean,
                                    ]);
                                    return {
                                      ...d,
                                      runningDates: nextDates,
                                      runningDate: resolvePrimaryRunningDate(nextDates),
                                      markArchive: false,
                                    };
                                  });
                                  setInlineDateInput('');
                                }}
                                className="h-7 shrink-0 rounded border border-indigo-200 bg-indigo-50 px-2 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300"
                              >
                                Add
                              </button>
                            </div>
                            {inlineDraft.runningDates.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {inlineDraft.runningDates.map((dt) => (
                                  <span
                                    key={dt}
                                    className="inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 tabular-nums dark:bg-indigo-950/60 dark:text-indigo-300"
                                  >
                                    {dt}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setInlineDraft((d) => {
                                          const nextDates = d.runningDates.filter((x) => x !== dt);
                                          return {
                                            ...d,
                                            runningDates: nextDates,
                                            runningDate: resolvePrimaryRunningDate(nextDates),
                                          };
                                        })
                                      }
                                      aria-label={`Remove date ${dt}`}
                                      className="text-indigo-500 hover:text-red-600 dark:hover:text-red-400"
                                    >
                                      <X className="h-2.5 w-2.5" />
                                    </button>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                              Dur (min)
                            </label>
                            <input
                              type="number"
                              min={1}
                              value={inlineDraft.durationMinutes}
                              onChange={(e) =>
                                setInlineDraft((d) => ({
                                  ...d,
                                  durationMinutes: Number(e.target.value),
                                }))
                              }
                              className="mt-1 h-7 w-full rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                              Marks / Q
                            </label>
                            <input
                              type="number"
                              step="0.25"
                              min={0}
                              value={inlineDraft.marksPerQuestion}
                              onChange={(e) =>
                                setInlineDraft((d) => ({
                                  ...d,
                                  marksPerQuestion: Number(e.target.value),
                                }))
                              }
                              className="mt-1 h-7 w-full rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                              Neg Mark
                            </label>
                            <input
                              type="number"
                              step="0.25"
                              min={0}
                              value={inlineDraft.negativeMark}
                              onChange={(e) =>
                                setInlineDraft((d) => ({
                                  ...d,
                                  negativeMark: Number(e.target.value),
                                }))
                              }
                              className="mt-1 h-7 w-full rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                              Start
                            </label>
                            <input
                              type="time"
                              value={inlineDraft.startTime}
                              onChange={(e) =>
                                setInlineDraft((d) => ({ ...d, startTime: e.target.value }))
                              }
                              className="mt-1 h-7 w-full rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                              End
                            </label>
                            <input
                              type="time"
                              value={inlineDraft.endTime}
                              onChange={(e) =>
                                setInlineDraft((d) => ({ ...d, endTime: e.target.value }))
                              }
                              className="mt-1 h-7 w-full rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                              SheetName
                            </label>
                            <input
                              type="text"
                              value={inlineDraft.sheetName}
                              onChange={(e) =>
                                setInlineDraft((d) => ({ ...d, sheetName: e.target.value }))
                              }
                              className="mt-1 h-7 w-full rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                              Syllabus
                            </label>
                            <input
                              type="text"
                              value={inlineDraft.syllabus}
                              onChange={(e) =>
                                setInlineDraft((d) => ({ ...d, syllabus: e.target.value }))
                              }
                              className="mt-1 h-7 w-full rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                              Instruction
                            </label>
                            <input
                              type="text"
                              value={inlineDraft.instruction}
                              onChange={(e) =>
                                setInlineDraft((d) => ({ ...d, instruction: e.target.value }))
                              }
                              placeholder="Exam notice / rule..."
                              className="mt-1 h-7 w-full rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-3 text-xs text-zinc-600 dark:text-zinc-400">
                            <span>
                              Auto:{' '}
                              <strong className="text-zinc-900 dark:text-zinc-100">
                                {resolveExamStatusByDates(
                                  inlineDraft.markArchive ? 'Archive' : 'Upcoming',
                                  inlineDraft.runningDates,
                                  undefined,
                                  item.questionCount
                                )}
                              </strong>
                            </span>
                            <label className="inline-flex cursor-pointer items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={inlineDraft.markArchive}
                                onChange={(e) =>
                                  setInlineDraft((d) => ({
                                    ...d,
                                    markArchive: e.target.checked,
                                    adminScheduleOverride: true,
                                  }))
                                }
                                className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 dark:border-zinc-700 dark:bg-zinc-950"
                              />
                              Manual Archive
                            </label>
                          </div>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInlineEditId(null)}
                              data-tip="Cancel"
                              aria-label="Cancel inline edit"
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleSaveInlineRoutine(item)}
                              data-tip="Save Routine"
                              aria-label="Save routine"
                              className="inline-flex h-7 w-7 items-center justify-center rounded bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </td>
                  </tr>
                ) : null,
              ];
            })}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="space-y-3.5">
      {/* Top Toolbar */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200/85 bg-white p-3.5 dark:border-slate-800 dark:bg-[#11141B]">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:flex-1">
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search exams, subjects, courses..."
                className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-950"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
              {(
                [
                  { id: 'all', label: 'All', activeCls: SECTION_THEME.exams.solidBtn },
                  { id: 'Running', label: 'Running', activeCls: 'bg-emerald-600 text-white shadow-xs' },
                  { id: 'Upcoming', label: 'Upcoming', activeCls: 'bg-amber-500 text-white shadow-xs' },
                  { id: 'Archive', label: 'Archive', activeCls: 'bg-slate-700 text-white shadow-xs' },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id)}
                  className={`h-7 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    statusFilter === st.id
                      ? st.activeCls
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenCourseThemes && (
              <button
                type="button"
                onClick={() => onOpenCourseThemes()}
                data-tip="Course Themes"
                aria-label="Course Themes"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Palette className="h-3.5 w-3.5" />
              </button>
            )}
            {courses.length > 0 && (
              <button
                type="button"
                onClick={() => setMobileViewCourse(courses[0])}
                data-tip="Mobile Exam View"
                aria-label="Mobile Exam View"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-sky-200/80 bg-sky-50 text-sky-700 hover:bg-sky-100 dark:border-sky-800/60 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-950"
              >
                <Smartphone className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={openDefaultsModal}
              data-tip={`Exam Defaults (${examDefaults.durationMinutes}m · +${examDefaults.marksPerQuestion} / -${examDefaults.negativeMark})`}
              aria-label="Exam Defaults"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                downloadExamMultiSheetTemplate();
                showToast('Exam workbook template downloaded', 'success');
              }}
              data-tip="Download .xlsx Template"
              aria-label="Download .xlsx Template"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
            </button>
            {onOpenTemplatesGuide && (
              <button
                type="button"
                onClick={() => onOpenTemplatesGuide('exam')}
                data-tip="Exam Workbook Guide"
                aria-label="Exam Workbook Guide"
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${SECTION_THEME.templates.softBtn}`}
              >
                <BookOpen className="h-3.5 w-3.5" />
              </button>
            )}
            {boundExamUrls.length > 0 && (
              <button
                type="button"
                disabled={syncingFolderAll}
                onClick={() => handleSyncAllFromExamFolder(false, false)}
                data-tip={syncingFolderAll ? 'Syncing Drive Exams...' : 'Sync Drive Exams'}
                aria-label="Sync Drive Exams"
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:opacity-60 ${SECTION_THEME.exams.softBtn}`}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingFolderAll ? 'animate-spin' : ''}`} />
              </button>
            )}
            <button
              type="button"
              onClick={openImportModal}
              data-tip="Import Workbook"
              aria-label="Import Workbook"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${SECTION_THEME.sources.softBtn}`}
            >
              <Upload className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={openAddCourse}
              data-tip="Add Exam Course"
              aria-label="Add Exam Course"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${SECTION_THEME.courses_catalog.softBtn}`}
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => openAddControl()}
              data-tip="Add Exam"
              aria-label="Add Exam"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${SECTION_THEME.exams.solidBtn}`}
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Concise Status Alerts */}
      {boundExamUrls.length === 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
          <span>Exam Google Drive source URL not configured.</span>
        </div>
      )}

      {coursesMissingSourceUrl.length > 0 &&
        dismissedMissingUrlKey !== missingSourceUrlSignature && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-900 dark:border-red-900/50 dark:bg-red-950/35 dark:text-red-200">
            <div className="flex min-w-0 items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-400" />
              <span>
                {coursesMissingSourceUrl.length} exam course(s) have no Drive/Sheet URL (created manually or uploaded from local Excel).
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                writeStoredDismissKey(DISMISSED_MISSING_URL_KEY, missingSourceUrlSignature);
                setDismissedMissingUrlKey(missingSourceUrlSignature);
              }}
              data-tip="Dismiss"
              aria-label="Dismiss missing URL alert"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-red-200 bg-white text-red-700 hover:bg-red-100 dark:border-red-800 dark:bg-zinc-900 dark:text-red-300 dark:hover:bg-red-950"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

      {missingFromDrive && (missingFromDrive.courseIds.length > 0 || missingFromDrive.examIds.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200">
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
            <span className="truncate">
              {missingFromDrive.courseIds.length > 0
                ? `${missingFromDrive.courseIds.length} course(s)`
                : ''}
              {missingFromDrive.courseIds.length > 0 && missingFromDrive.examIds.length > 0
                ? ' & '
                : ''}
              {missingFromDrive.examIds.length > 0
                ? `${missingFromDrive.examIds.length} exam(s)`
                : ''}{' '}
              no longer exist in the Google Drive Exam folder
              {missingFromDrive.titles.length > 0
                ? ` (${missingFromDrive.titles.slice(0, 3).join(', ')}${missingFromDrive.titles.length > 3 ? ` +${missingFromDrive.titles.length - 3}` : ''})`
                : ''}.
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={pruningDriveMissing}
              onClick={() => setConfirmPruneDriveOpen(true)}
              className="inline-flex h-7 items-center gap-1 rounded border border-red-300 bg-white px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:bg-zinc-900 dark:text-red-300 dark:hover:bg-red-950/60"
            >
              <Trash2 className="h-3 w-3" />
              Remove Missing
            </button>
            <button
              type="button"
              onClick={() => {
                const sig = `${[...missingFromDrive.courseIds].sort().join(',')}|${[...missingFromDrive.examIds].sort().join(',')}`;
                writeStoredDismissKey(DISMISSED_MISSING_DRIVE_KEY, sig);
                setDismissedMissingDriveKey(sig);
                setMissingFromDrive(null);
              }}
              data-tip="Dismiss (remembered)"
              aria-label="Dismiss missing Drive alert"
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-amber-300 bg-white text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-zinc-900 dark:text-amber-200 dark:hover:bg-amber-950"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {duplicateSheetExams.examIds.length > 0 &&
        dismissedDuplicatesKey !== duplicateSheetExams.signature && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200">
            <div className="flex min-w-0 items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
              <span className="truncate">
                {duplicateSheetExams.examIds.length} duplicate exam(s) share the same SheetName (e.g. after renaming exam titles in Excel).
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {boundExamUrls.length > 0 && (
                <button
                  type="button"
                  disabled={syncingFolderAll}
                  onClick={() => handleSyncAllFromExamFolder(false, false)}
                  className="inline-flex h-7 items-center gap-1 rounded border border-indigo-300 bg-white px-2.5 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50 dark:border-indigo-800 dark:bg-zinc-900 dark:text-indigo-300 dark:hover:bg-indigo-950/60"
                >
                  <RefreshCw className={`h-3 w-3 ${syncingFolderAll ? 'animate-spin' : ''}`} />
                  Sync &amp; Clean from Sheet
                </button>
              )}
              <button
                type="button"
                disabled={deletingDuplicates}
                onClick={() => setConfirmDeleteDuplicatesOpen(true)}
                className="inline-flex h-7 items-center gap-1 rounded border border-red-300 bg-white px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:bg-zinc-900 dark:text-red-300 dark:hover:bg-red-950/60"
              >
                <Trash2 className="h-3 w-3" />
                Remove Older Duplicates
              </button>
              <button
                type="button"
                onClick={() => setDismissedDuplicatesKey(duplicateSheetExams.signature)}
                data-tip="Dismiss"
                aria-label="Dismiss duplicate exams alert"
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-amber-300 bg-white text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-zinc-900 dark:text-amber-200 dark:hover:bg-amber-950"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

      {duplicateCourseDriveLinks.length > 0 && (
        <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-100">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>
              Same Google Drive file is linked to multiple courses ({duplicateCourseDriveLinks.length}) — remove any incorrect link:
            </span>
          </div>
          <div className="space-y-1.5 pl-5">
            {duplicateCourseDriveLinks.map((entry) => (
              <div
                key={entry.fileId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-200/80 bg-white/80 px-2.5 py-1.5 dark:border-rose-900/50 dark:bg-zinc-900/70"
              >
                <div className="min-w-0">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">
                    {entry.fileName}
                  </span>
                  <span className="ml-1.5 font-mono text-[10px] text-zinc-500">
                    ({entry.fileId.slice(0, 12)}…)
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {entry.courses.map((c) => {
                    const cExamCount = examControls.filter((e) =>
                      examBelongsToCourse(e, c.courseId)
                    ).length;
                    const isDupTitle = duplicateCourseTitles.has(c.title.trim().toLowerCase());
                    return (
                      <button
                        key={`${entry.fileId}_${c.courseId}`}
                        type="button"
                        disabled={busyId === c.courseId}
                        data-tip={`CourseID: ${c.courseId}${c.excelCourseId ? ` · excelCourseId: ${c.excelCourseId}` : ''} · ${cExamCount} exam(s)`}
                        onClick={() => handleRemoveDriveFileFromCourse(c, entry.fileId)}
                        className="inline-flex items-center gap-1 rounded border border-rose-300 bg-white px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800 dark:bg-zinc-950 dark:text-rose-300 dark:hover:bg-rose-950/60"
                      >
                        <X className="h-3 w-3 shrink-0" />
                        <span>
                          Remove from {c.title} ({cExamCount} exam{cExamCount === 1 ? '' : 's'}
                          {isDupTitle ? ` · ${c.courseId}` : ''})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {staleStatusCount > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 dark:border-amber-900/50 dark:bg-amber-950/35">
          <p className="text-xs font-medium text-amber-950 dark:text-amber-200">
            {staleStatusCount} exam status update(s) ready for {getTodayDateString()}
          </p>
          <button
            type="button"
            disabled={syncingDaily}
            onClick={handleSyncDailyStatuses}
            data-tip={syncingDaily ? 'Syncing Rollover...' : `Sync Rollover (${staleStatusCount})`}
            aria-label="Sync Status Rollover"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-amber-300 bg-white text-amber-950 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800 dark:bg-zinc-900 dark:text-amber-200 dark:hover:bg-amber-950"
          >
            <Check className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {syncValidationWarnings.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/90 px-3.5 py-2 text-xs text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
              <span className="truncate font-medium">
                Workbook check found {syncValidationWarnings.length} issue group(s) (
                {syncValidationWarnings
                  .filter((w) => w.kind === 'invalid_answer')
                  .reduce((a, w) => a + w.count, 0)}{' '}
                invalid ans ·{' '}
                {syncValidationWarnings
                  .filter((w) => w.kind === 'missing_explanation')
                  .reduce((a, w) => a + w.count, 0)}{' '}
                missing explanation ·{' '}
                {syncValidationWarnings
                  .filter((w) => w.kind === 'duplicate_id')
                  .reduce((a, w) => a + w.count, 0)}{' '}
                duplicate ID
                {(() => {
                  const missingCidCount = syncValidationWarnings
                    .filter((w) => w.kind === 'missing_course_id')
                    .reduce((a, w) => a + w.count, 0);
                  return missingCidCount > 0 ? ` · ${missingCidCount} missing CourseID` : '';
                })()}
                {(() => {
                  const dateFlipCount = syncValidationWarnings
                    .filter((w) => w.kind === 'date_inversion')
                    .reduce((a, w) => a + w.count, 0);
                  return dateFlipCount > 0 ? ` · ${dateFlipCount} date flip` : '';
                })()}
                )
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowSyncWarningsDetails((v) => !v)}
                className="h-7 rounded border border-amber-300 bg-white px-2 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-zinc-900 dark:text-amber-200 dark:hover:bg-amber-950"
              >
                {showSyncWarningsDetails ? 'Hide Details' : 'View Details'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSyncValidationWarnings([]);
                  setShowSyncWarningsDetails(false);
                }}
                data-tip="Dismiss"
                aria-label="Dismiss workbook validation warnings"
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-amber-300 bg-white text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-zinc-900 dark:text-amber-200 dark:hover:bg-amber-950"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          {showSyncWarningsDetails && (
            <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto border-t border-amber-200/80 pt-2 text-[11px] dark:border-amber-900/50">
              {syncValidationWarnings.map((w, idx) => (
                <li key={`${w.examId}-${w.kind}-${idx}`} className="flex items-start gap-1.5">
                  <span className="mt-0.5 shrink-0 rounded bg-amber-200/80 px-1 py-0.5 text-[9px] font-semibold uppercase text-amber-950 dark:bg-amber-900/70 dark:text-amber-100">
                    {w.kind === 'invalid_answer'
                      ? 'Ans'
                      : w.kind === 'missing_explanation'
                        ? 'Expl'
                        : w.kind === 'missing_course_id'
                          ? 'CourseID'
                          : w.kind === 'date_inversion'
                            ? 'Date'
                            : 'Dup ID'}
                  </span>
                  <span>
                    {w.message}
                    {w.fileName ? ` [${w.fileName}]` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Master-Detail Split Layout: Left Course List -> Right Selected Course Exams */}
      {loading ? (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[270px_minmax(0,1fr)]">
          <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-zinc-900" />
          <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-zinc-900" />
        </div>
      ) : courses.length === 0 && filteredExams.length === 0 ? (
        <div className="rounded-lg border border-zinc-200 bg-white p-8 text-center dark:border-zinc-800 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
            No exam courses or exams found.
          </p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={openImportModal}
              data-tip="Import Workbook"
              aria-label="Import Workbook"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-indigo-600 text-white hover:bg-indigo-700"
            >
              <Upload className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={openAddCourse}
              data-tip="Add Exam Course"
              aria-label="Add Exam Course"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3.5 lg:flex-row">
          {/* Left Panel: Exam Courses List */}
          <aside className="w-full shrink-0 overflow-hidden rounded-xl border border-slate-200/85 bg-white lg:sticky lg:top-4 lg:w-72 xl:w-80 dark:border-slate-800 dark:bg-[#11141B]">
            <div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50/80 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900/60">
              <span className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Exam Courses
              </span>
              <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 tabular-nums dark:bg-slate-800 dark:text-slate-300">
                {courses.length}
              </span>
            </div>

            <div className="max-h-[42vh] divide-y divide-slate-100 overflow-y-auto lg:max-h-[calc(100vh-14rem)] dark:divide-slate-800/80">
              {courses.map((course) => {
                const totalCourseExamsCount = examControls.filter((e) =>
                  examBelongsToCourse(e, course.courseId)
                ).length;
                const matchedCourseExamsCount = filteredExams.filter((e) =>
                  examBelongsToCourse(e, course.courseId)
                ).length;
                const isSelected = selectedCourseId === course.courseId;
                const hasFilterActive = statusFilter !== 'all' || searchQuery.trim() !== '';
                const courseAccent = resolveCourseTheme(course.theme).accent;

                return (
                  <button
                    key={course.courseId}
                    type="button"
                    onClick={() => setSelectedCourseId(course.courseId)}
                    className={`flex w-full items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-emerald-50/90 text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/15"
                        style={{ backgroundColor: courseAccent }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p
                          className={`truncate text-xs font-semibold ${
                            isSelected
                              ? 'text-emerald-950 dark:text-emerald-100'
                              : 'text-zinc-900 dark:text-zinc-100'
                          }`}
                        >
                          {course.title}
                        </p>
                        {duplicateCourseTitles.has(course.title.trim().toLowerCase()) && (
                          <p className="truncate font-mono text-[10px] text-amber-700 dark:text-amber-400">
                            {course.courseId}
                            {course.excelCourseId ? ` (${course.excelCourseId})` : ''}
                          </p>
                        )}
                        <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-zinc-500 dark:text-zinc-400">
                          <span
                            className={
                              course.isPublished
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-zinc-400 dark:text-zinc-500'
                            }
                          >
                            {course.isPublished ? 'Active' : 'Inactive'}
                          </span>
                          <span>·</span>
                          <span className="tabular-nums">
                            {hasFilterActive && matchedCourseExamsCount !== totalCourseExamsCount
                              ? `${matchedCourseExamsCount}/${totalCourseExamsCount}`
                              : `${totalCourseExamsCount}`}{' '}
                            exam{totalCourseExamsCount === 1 ? '' : 's'}
                          </span>
                        </div>
                      </div>
                    </div>
                    <ChevronRight
                      className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                        isSelected
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-zinc-300 dark:text-zinc-600'
                      }`}
                    />
                  </button>
                );
              })}

              {orphanExams.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedCourseId('__unlinked__')}
                  className={`flex w-full items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition-colors ${
                    selectedCourseId === '__unlinked__'
                      ? 'bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-amber-800 dark:text-amber-300">
                      Unlinked Exams
                    </p>
                    <p className="mt-0.5 text-[10px] text-amber-700/80 tabular-nums dark:text-amber-400/80">
                      {orphanExams.length} exam{orphanExams.length === 1 ? '' : 's'}
                    </p>
                  </div>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                </button>
              )}
            </div>
          </aside>

          {/* Right Panel: Selected Course Exams */}
          <div className="min-w-0 flex-1 w-full space-y-3">
            {selectedExamIds.size > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/90 px-3.5 py-2 text-xs text-indigo-950 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-100">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-indigo-600 px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums">
                    {selectedExamIds.size} selected
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedExamIds(new Set())}
                    className="text-[11px] font-medium text-indigo-700 hover:underline dark:text-indigo-300"
                  >
                    Clear selection
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={openBulkEditModal}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md bg-indigo-600 px-3 text-[11px] font-semibold text-white hover:bg-indigo-700"
                  >
                    <Pencil className="h-3 w-3" />
                    Course Settings &amp; Bulk Edit
                  </button>
                </div>
              </div>
            )}

            {selectedCourseId === '__unlinked__' && orphanExams.length > 0 ? (
              <section className={EXCEL_TABLE_WRAPPER}>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-100/80 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/70">
                  <div>
                    <h3 className="font-display text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      Unlinked Exams ({orphanExams.length})
                    </h3>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      CourseID did not match any active course, or its parent course was deleted earlier.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={deletingAllOrphans}
                    onClick={() => setConfirmDeleteOrphansOpen(true)}
                    className="inline-flex h-7 items-center gap-1 rounded border border-red-200 bg-white px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/60 dark:bg-zinc-900 dark:text-red-300 dark:hover:bg-red-950/50"
                  >
                    <Trash2 className="h-3 w-3" />
                    Delete All Unlinked
                  </button>
                </div>
                {renderExamTable(orphanExams)}
              </section>
            ) : (
              (() => {
                const course =
                  courses.find((c) => c.courseId === selectedCourseId) ?? courses[0] ?? null;
                if (!course) {
                  return (
                    <div className="rounded-lg border border-zinc-200 bg-white p-8 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                      Select an exam course from the left list to view its exams.
                    </div>
                  );
                }

                const totalCourseExamsCount = examControls.filter((e) =>
                  examBelongsToCourse(e, course.courseId)
                ).length;
                const courseExams = filteredExams.filter((e) =>
                  examBelongsToCourse(e, course.courseId)
                );
                const isBusy = busyId === course.courseId;
                const safeSource = course.sourceUrl.trim() && isSafeHttpUrl(course.sourceUrl);

                const subgroups = Array.from(
                  new Set(courseExams.map((e) => e.subject || 'General'))
                ).sort();
                const activeSubgroupFilter = subgroupFilterByCourse[course.courseId] || 'all';
                const visibleSubgroups =
                  activeSubgroupFilter === 'all'
                    ? subgroups
                    : subgroups.filter((s) => s === activeSubgroupFilter);

                return (
                  <section key={course.courseId} className={EXCEL_TABLE_WRAPPER}>
                    {/* Course Group Header */}
                    <div className="flex flex-col justify-between gap-2 border-b border-slate-200/80 bg-slate-50/80 px-4 py-2.5 lg:flex-row lg:items-center dark:border-slate-800 dark:bg-slate-900/60">
                      <div className="flex min-w-0 items-center gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            {onOpenCourseThemes ? (
                              <button
                                type="button"
                                onClick={() => onOpenCourseThemes(course.courseId)}
                                data-tip={`Theme: ${resolveCourseTheme(course.theme).accent}`}
                                aria-label={`Edit theme for ${course.title}`}
                                className="h-3 w-3 shrink-0 rounded-full ring-1 ring-black/15 transition-transform hover:scale-110"
                                style={{ backgroundColor: resolveCourseTheme(course.theme).accent }}
                              />
                            ) : (
                              <span
                                className="h-3 w-3 shrink-0 rounded-full ring-1 ring-black/15"
                                style={{ backgroundColor: resolveCourseTheme(course.theme).accent }}
                                aria-hidden="true"
                              />
                            )}
                            <button
                              type="button"
                              onClick={() => setAnalyticsTarget({ kind: 'course', course })}
                              className="truncate text-left font-display text-sm font-semibold text-zinc-900 hover:text-indigo-600 dark:text-zinc-100 dark:hover:text-indigo-400"
                            >
                              {course.title}
                            </button>
                            <StatusBadge
                              tone={course.isPublished ? 'published' : 'archive'}
                              label={course.isPublished ? 'Active' : 'Inactive'}
                            />
                            {course.excelCourseId && (
                              <span
                                data-tip="excelCourseId matched during sync"
                                className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300"
                              >
                                {course.excelCourseId}
                              </span>
                            )}
                            {duplicateCourseTitles.has(course.title.trim().toLowerCase()) && (
                              <span
                                data-tip="Duplicate course title — unique Firestore courseId"
                                className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
                              >
                                {course.courseId}
                              </span>
                            )}
                            <span className="text-[11px] text-zinc-500 tabular-nums dark:text-zinc-400">
                              {courseExams.length === totalCourseExamsCount
                                ? `${totalCourseExamsCount} exam(s)`
                                : `${courseExams.length}/${totalCourseExamsCount} exam(s)`}
                            </span>
                          </div>
                          {(course.linkedBookTitles?.length ?? 0) > 0 && (
                            <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                              <BookMarked className="h-3 w-3 shrink-0" />
                              <span className="truncate">{course.linkedBookTitles?.join(', ')}</span>
                            </p>
                          )}
                          {(() => {
                            const rulesSummary = formatCourseExamSettingsSummary(course.examSettings);
                            if (!rulesSummary) return null;
                            return (
                              <button
                                type="button"
                                onClick={() => openEditCourse(course, 'rules')}
                                data-tip="Edit course schedule & exam defaults"
                                className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-slate-600 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-300"
                              >
                                <SlidersHorizontal className="h-3 w-3 shrink-0" />
                                <span className="truncate tabular-nums">Rules: {rulesSummary}</span>
                              </button>
                            );
                          })()}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setMobileViewCourse(course)}
                          data-tip="Mobile Preview"
                          aria-label={`Mobile preview for ${course.title}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded border border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50 dark:border-indigo-900/60 dark:bg-zinc-900 dark:text-indigo-300 dark:hover:bg-indigo-950/50"
                        >
                          <Smartphone className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => setAnalyticsTarget({ kind: 'course', course })}
                          data-tip="Course Analytics"
                          aria-label={`Analytics for ${course.title}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-indigo-700 dark:hover:text-indigo-300"
                        >
                          <BarChart3 className="h-3.5 w-3.5" />
                        </button>

                        {safeSource && (
                          <button
                            type="button"
                            onClick={() => setPreviewCourse(course)}
                            data-tip="Preview Workbook"
                            aria-label={`Preview workbook for ${course.title}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950"
                          >
                            <FileSpreadsheet className="h-3.5 w-3.5" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={async () => {
                            const shareUrl = `${window.location.origin}/?examCourse=${encodeURIComponent(course.courseId)}`;
                            try {
                              await navigator.clipboard.writeText(shareUrl);
                              showToast('Course web exam link copied', 'success');
                            } catch {
                              showToast('Copy failed', 'error');
                            }
                          }}
                          data-tip="Copy Course Exam Link"
                          aria-label={`Copy web exam link for course ${course.title}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                        </button>
                        {onOpenExamsPortal && (
                          <button
                            type="button"
                            onClick={() => onOpenExamsPortal(undefined, course.courseId)}
                            data-tip="Open Course Web Exams"
                            aria-label={`Open web exams for course ${course.title}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:border-emerald-300 hover:text-emerald-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-emerald-700 dark:hover:text-emerald-300"
                          >
                            <Globe className="h-3.5 w-3.5" />
                          </button>
                        )}

                        {safeSource && (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(course.sourceUrl);
                                  showToast('Sheet URL copied', 'success');
                                } catch {
                                  showToast('Copy failed', 'error');
                                }
                              }}
                              data-tip="Copy Sheet URL"
                              aria-label={`Copy URL for ${course.title}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-500 hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-indigo-700 dark:hover:text-indigo-300"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <a
                              href={course.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-tip="Open Sheet in Drive"
                              aria-label={`Open sheet for ${course.title}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          </>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleToggleCoursePublished(course)}
                          data-tip={course.isPublished ? 'Deactivate Course' : 'Activate Course'}
                          aria-label={course.isPublished ? `Deactivate ${course.title}` : `Activate ${course.title}`}
                          className={`inline-flex h-7 w-7 items-center justify-center rounded border ${
                            course.isPublished
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : 'border-zinc-200 bg-white text-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-500'
                          }`}
                        >
                          <Power className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => openAddControl(course.courseId)}
                          data-tip="Add Exam to Course"
                          aria-label={`Add exam to ${course.title}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded border border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50 dark:border-indigo-900/60 dark:bg-zinc-900 dark:text-indigo-300 dark:hover:bg-indigo-950/50"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => openEditCourse(course)}
                          data-tip="Course Settings & Exam Rules"
                          aria-label={`Edit ${course.title}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setDeletingCourse(course)}
                          data-tip="Delete Course"
                          aria-label={`Delete ${course.title}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-500 dark:hover:border-red-900/60 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Selected Course Body */}
                    <div className="border-t border-zinc-200 dark:border-zinc-800">
                      {subgroups.length > 1 && (
                        <div className="flex flex-wrap items-center gap-1 border-b border-zinc-200 bg-white px-3.5 py-1.5 dark:border-zinc-800 dark:bg-zinc-900">
                          <span className="mr-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                            Subject:
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setSubgroupFilterByCourse((prev) => ({
                                ...prev,
                                [course.courseId]: 'all',
                              }))
                            }
                            className={`rounded px-2 py-0.5 text-xs font-medium ${
                              activeSubgroupFilter === 'all'
                                ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                                : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
                            }`}
                          >
                            All ({courseExams.length})
                          </button>
                          {subgroups.map((sg) => {
                            const count = courseExams.filter(
                              (e) => (e.subject || 'General') === sg
                            ).length;
                            const active = activeSubgroupFilter === sg;
                            return (
                              <button
                                key={sg}
                                type="button"
                                onClick={() =>
                                  setSubgroupFilterByCourse((prev) => ({
                                    ...prev,
                                    [course.courseId]: sg,
                                  }))
                                }
                                className={`rounded px-2 py-0.5 text-xs font-medium ${
                                  active
                                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                                    : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
                                }`}
                              >
                                {sg} ({count})
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {courseExams.length === 0 ? (
                        <div className="px-4 py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
                          {totalCourseExamsCount === 0
                            ? 'No exams found in this course yet.'
                            : 'No exams match current filter.'}
                        </div>
                      ) : (
                        <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                          {visibleSubgroups.map((sg) => {
                            const sgKey = `${course.courseId}::${sg}`;
                            const sgCollapsed = collapsedSubgroups.has(sgKey);
                            const sgExams = courseExams
                              .filter((e) => (e.subject || 'General') === sg)
                              .sort((a, b) => a.serialNumber - b.serialNumber);

                            return (
                              <div key={sgKey}>
                                <button
                                  type="button"
                                  onClick={() => toggleSubgroupCollapse(sgKey)}
                                  className="flex w-full items-center justify-between border-b border-zinc-200 bg-zinc-50 px-3.5 py-1.5 text-left text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950/50 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
                                >
                                  <span className="flex items-center gap-1.5">
                                    {sgCollapsed ? (
                                      <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
                                    ) : (
                                      <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                                    )}
                                    {sg}
                                  </span>
                                  <span className="text-[11px] font-normal text-zinc-500 tabular-nums dark:text-zinc-400">
                                    {sgExams.length}
                                  </span>
                                </button>
                                {!sgCollapsed && renderExamTable(sgExams)}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </section>
                );
              })()
            )}
          </div>
        </div>
      )}

      {/* Import / Sync Exams Modal */}
      {importModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-zinc-200 bg-white p-5 shadow-xl space-y-4 dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Import / Sync Exam Workbook
              </h3>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                data-tip="Close"
                aria-label="Close modal"
                className="rounded p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Option A: Google Drive Folder or Sheet URL */}
            <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3.5 space-y-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
              <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                1. Scan Google Drive Folder or Spreadsheet URL
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="url"
                  value={importSourceUrl}
                  onChange={(e) => setImportSourceUrl(e.target.value)}
                  placeholder="https://drive.google.com/... or https://docs.google.com/spreadsheets/..."
                  className="h-8 flex-1 rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
                <button
                  type="button"
                  disabled={scanningImport}
                  onClick={() => handleScanImportSource()}
                  data-tip={scanningImport ? 'Scanning Drive...' : 'Scan Drive'}
                  aria-label="Scan Drive"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${scanningImport ? 'animate-spin' : ''}`} />
                </button>
                {!driveAccessToken && (
                  <button
                    type="button"
                    disabled={reconnectingDrive}
                    onClick={async () => {
                      const token = await reconnectGoogleDrive();
                      if (token && importSourceUrl.trim()) {
                        await handleScanImportSource(token);
                      }
                    }}
                    data-tip="Connect Google Drive"
                    aria-label="Connect Google Drive"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <HardDrive className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {driveFolderFiles.length > 0 && (
                <div className="pt-1.5">
                  <p className="mb-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    Select a workbook to parse:
                  </p>
                  <div className="max-h-40 divide-y divide-zinc-100 overflow-y-auto rounded-md border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
                    {driveFolderFiles.map((file) => (
                      <button
                        key={file.id}
                        type="button"
                        disabled={scanningImport}
                        onClick={() => handleSelectDriveWorkbook(file)}
                        className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-indigo-50 dark:hover:bg-indigo-950/40"
                      >
                        <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">
                          {file.name}
                        </span>
                        <span className="shrink-0 text-indigo-600 dark:text-indigo-400">
                          Parse →
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Option B: Local Excel / CSV Upload */}
            <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/60">
              <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                2. Or Upload Local Multi-Sheet .xlsx / .xls File
              </label>
              <label className="mt-2 inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800">
                <Upload className="h-3.5 w-3.5" />
                Choose Workbook File
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={handleLocalExcelUpload}
                  className="sr-only"
                />
              </label>
            </div>

            {importError && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                {importError}
              </div>
            )}

            {/* Preview Parsed Results */}
            {parsedResult && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3.5 space-y-1.5 dark:border-emerald-900/50 dark:bg-emerald-950/30">
                <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                  Workbook Parsed Successfully
                </p>
                <p className="text-xs text-emerald-800 dark:text-emerald-300">
                  Sheets: <span className="font-medium">{parsedResult.sheetNames.join(', ')}</span>
                </p>
                <div className="flex flex-wrap gap-4 pt-0.5 text-xs text-emerald-950 tabular-nums dark:text-emerald-100">
                  <span>{parsedResult.courses.length} Course Group(s)</span>
                  <span>{parsedResult.exams.length} Exam(s)</span>
                  <span>
                    {Object.values(parsedResult.questionCountsByExamId).reduce(
                      (acc, n) => acc + n,
                      0
                    )}{' '}
                    Question row(s)
                  </span>
                </div>
                {parsedResult.courses.some((c) => !c.sourceUrl.trim()) && (
                  <p className="mt-1.5 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
                    Warning: Local files have no Drive URL. Paste the Google Drive URL in step 1 (or edit the course later) so app users can download the exam questions.
                  </p>
                )}
                {parsedResult.warnings.length > 0 && (
                  <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/45 dark:text-amber-100">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
                      <span>
                        Safety Check: {parsedResult.warnings.length} warning group(s) detected
                      </span>
                    </div>
                    <ul className="mt-1.5 max-h-32 space-y-1 overflow-y-auto pl-1">
                      {parsedResult.warnings.map((w, idx) => (
                        <li key={`${w.examId}-${w.kind}-${idx}`} className="flex items-start gap-1.5">
                          <span className="mt-0.5 shrink-0 rounded bg-amber-200/80 px-1 py-0.5 text-[9px] font-semibold uppercase text-amber-950 dark:bg-amber-900 dark:text-amber-100">
                            {w.kind === 'invalid_answer'
                              ? 'Ans'
                              : w.kind === 'missing_explanation'
                                ? 'Expl'
                                : w.kind === 'missing_course_id'
                                  ? 'CourseID'
                                  : w.kind === 'date_inversion'
                                    ? 'Date'
                                    : 'Dup ID'}
                          </span>
                          <span>{w.message}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-zinc-200 pt-3.5 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                Close
              </button>
              <button
                type="button"
                disabled={!parsedResult || importingToFirestore}
                onClick={handleCommitImportedWorkbook}
                className="h-8 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {importingToFirestore ? 'Importing...' : 'Import & Sync'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unified Course Settings & Bulk Exam Rules Modal */}
      {courseModalOpen && (() => {
        const activeCourseExams = editingCourseId
          ? examControls
              .filter((ex) => examBelongsToCourse(ex, sanitizeDocId(courseForm.courseId || editingCourseId)))
              .sort((a, b) => a.serialNumber - b.serialNumber || a.examId.localeCompare(b.examId))
          : [];
        const activeSelectedExams = examControls
          .filter((ex) => selectedExamIds.has(ex.examId))
          .sort(
            (a, b) =>
              a.courseId.localeCompare(b.courseId) ||
              a.serialNumber - b.serialNumber ||
              a.examId.localeCompare(b.examId)
          );
        const previewTargetExams =
          bulkOnlyMode || (rulesScope === 'selected' && activeSelectedExams.length > 0)
            ? activeSelectedExams
            : activeCourseExams;
        const hasAnyRuleTicked =
          bulkDraft.applyRunningDate ||
          bulkDraft.applyAutoSerial ||
          bulkDraft.applyStatus ||
          bulkDraft.applyDuration ||
          bulkDraft.applyMarksPerQuestion ||
          bulkDraft.applyNegativeMark ||
          bulkDraft.applyPublished;
        const submitLabel = savingCourse
          ? 'Saving...'
          : bulkOnlyMode
            ? `Apply to ${activeSelectedExams.length} Exam(s)`
            : editingCourseId
              ? hasAnyRuleTicked && previewTargetExams.length > 0
                ? `Save & Apply (${previewTargetExams.length})`
                : 'Save Course'
              : 'Create Course';

        return (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveCourse}
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-lg border border-zinc-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {bulkOnlyMode
                    ? `Bulk Edit Exams (${activeSelectedExams.length} selected)`
                    : editingCourseId
                      ? 'Course Settings & Exam Rules'
                      : 'Add Exam Course Group'}
                </h3>
                {!bulkOnlyMode && editingCourseId && (
                  <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                    {courseForm.title || editingCourseId}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setCourseModalOpen(false)}
                data-tip="Close"
                aria-label="Close modal"
                className="rounded p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!bulkOnlyMode && (
              <div className="mt-3 flex gap-1 border-b border-zinc-200 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setCourseModalTab('details')}
                  className={`border-b-2 px-3 py-1.5 text-xs font-medium transition-colors ${
                    courseModalTab === 'details'
                      ? 'border-indigo-600 text-indigo-700 dark:border-indigo-400 dark:text-indigo-300'
                      : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                  }`}
                >
                  Course Details
                </button>
                <button
                  type="button"
                  onClick={() => setCourseModalTab('rules')}
                  className={`border-b-2 px-3 py-1.5 text-xs font-medium transition-colors ${
                    courseModalTab === 'rules'
                      ? 'border-indigo-600 text-indigo-700 dark:border-indigo-400 dark:text-indigo-300'
                      : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                  }`}
                >
                  Schedule &amp; Exam Rules
                  {hasAnyRuleTicked && (
                    <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-indigo-600 align-middle" />
                  )}
                </button>
              </div>
            )}

            <div className={`mt-3.5 space-y-3 ${!bulkOnlyMode && courseModalTab === 'details' ? '' : 'hidden'}`}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Course ID
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingCourseId)}
                    value={courseForm.courseId}
                    onChange={(e) => setCourseForm({ ...courseForm, courseId: e.target.value })}
                    placeholder="e.g. bcs_47_preliminary"
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 disabled:bg-zinc-50 disabled:text-zinc-500 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:disabled:bg-zinc-900 dark:disabled:text-zinc-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Sort Order
                  </label>
                  <input
                    type="number"
                    value={courseForm.sortOrder}
                    onChange={(e) =>
                      setCourseForm({ ...courseForm, sortOrder: Number(e.target.value) })
                    }
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Title
                </label>
                <input
                  type="text"
                  required
                  value={courseForm.title}
                  onChange={(e) => setCourseForm({ ...courseForm, title: e.target.value })}
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Subtitle
                </label>
                <input
                  type="text"
                  value={courseForm.subtitle}
                  onChange={(e) => setCourseForm({ ...courseForm, subtitle: e.target.value })}
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Excel Course ID (<span className="font-mono">excelCourseId</span>)
                </label>
                <input
                  type="text"
                  value={courseForm.excelCourseId ?? ''}
                  onChange={(e) => setCourseForm({ ...courseForm, excelCourseId: e.target.value })}
                  placeholder="e.g. bcs-prev-full or bcs-model"
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 font-mono text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
                <p className="mt-0.5 text-[10px] text-zinc-500 dark:text-zinc-400">
                  Matches the <span className="font-mono">CourseID</span> column in Excel/Sheets (e.g. <span className="font-mono">bcs-prev-full</span>, <span className="font-mono">bcs-model</span>).
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Excel / Google Sheet Source URL
                </label>
                <input
                  type="url"
                  value={courseForm.sourceUrl}
                  onChange={(e) => {
                    const nextUrl = e.target.value;
                    const nextFid =
                      nextUrl.trim() && !nextUrl.includes('/drive/folders/')
                        ? (extractDriveFileId(nextUrl) ?? undefined)
                        : undefined;
                    setCourseForm({
                      ...courseForm,
                      sourceUrl: nextUrl,
                      driveFileId: nextFid,
                    });
                  }}
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              {(courseForm.sourceFiles?.length ?? 0) > 0 && (
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                      Linked Drive Files ({courseForm.sourceFiles?.length ?? 0})
                    </span>
                  </div>
                  <div className="space-y-1">
                    {(courseForm.sourceFiles ?? []).map((sf, idx) => {
                      const label = sf.fileName || sf.driveFileId || sf.sourceUrl;
                      return (
                        <div
                          key={`${sf.driveFileId}_${sf.sourceUrl}_${idx}`}
                          className="flex items-center justify-between gap-2 rounded border border-zinc-200 bg-white px-2 py-1 text-[11px] dark:border-zinc-800 dark:bg-zinc-900"
                        >
                          <span className="truncate font-mono text-zinc-700 dark:text-zinc-300">
                            {label}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const nextFiles = (courseForm.sourceFiles ?? []).filter(
                                (_, i) => i !== idx
                              );
                              const removedFid =
                                sf.driveFileId ||
                                (sf.sourceUrl ? (extractDriveFileId(sf.sourceUrl) ?? '') : '');
                              const currentFid =
                                courseForm.driveFileId ||
                                (courseForm.sourceUrl
                                  ? (extractDriveFileId(courseForm.sourceUrl) ?? '')
                                  : '');
                              if (removedFid && removedFid === currentFid) {
                                const fallback = nextFiles[0];
                                setCourseForm({
                                  ...courseForm,
                                  sourceFiles: nextFiles,
                                  sourceUrl: fallback?.sourceUrl ?? '',
                                  driveFileId: fallback?.driveFileId || undefined,
                                  fileName: fallback?.fileName || undefined,
                                });
                              } else {
                                setCourseForm({ ...courseForm, sourceFiles: nextFiles });
                              }
                            }}
                            className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
                          >
                            Remove
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={courseForm.description}
                  onChange={(e) => setCourseForm({ ...courseForm, description: e.target.value })}
                  className="mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              {/* Single Accent Course Theme Selector */}
              {(() => {
                const modalTheme = resolveCourseTheme(courseForm.theme);
                return (
                  <div className="rounded-xl border border-[#EEF0F3] bg-[#F6F7F9] p-3.5 space-y-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[#111827] dark:text-slate-200">
                        Course Theme (Single Accent)
                      </span>
                      <span className="font-mono text-[11px] text-[#6B7280] dark:text-slate-400">
                        {modalTheme.accent} · tint {modalTheme.tint}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {COURSE_THEME_PRESETS.map((preset) => {
                        const selected = modalTheme.accent === preset.accent;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              const nextTheme = buildCourseTheme(preset.accent);
                              setCourseThemeHexDraft(nextTheme.accent);
                              setCourseForm((prev) => ({
                                ...prev,
                                theme: nextTheme,
                              }));
                            }}
                            aria-label={`Use ${preset.name} (${preset.accent})`}
                            data-tip={`${preset.name} · ${preset.accent}`}
                            className="flex h-6 w-6 items-center justify-center rounded-full"
                            style={{
                              backgroundColor: preset.accent,
                              boxShadow: selected
                                ? `0 0 0 2px #FFFFFF, 0 0 0 3.5px ${preset.accent}`
                                : 'inset 0 0 0 1px rgba(17,24,39,0.12)',
                            }}
                          >
                            {selected && <Check className="h-3 w-3 text-white" />}
                          </button>
                        );
                      })}

                      <div className="ml-auto flex h-7 items-center gap-1.5 rounded-lg border border-[#EEF0F3] bg-white px-2 dark:border-slate-700 dark:bg-slate-900">
                        <input
                          type="color"
                          value={modalTheme.accent}
                          onChange={(e) => {
                            const nextTheme = buildCourseTheme(e.target.value);
                            setCourseThemeHexDraft(nextTheme.accent);
                            setCourseForm((prev) => ({
                              ...prev,
                              theme: nextTheme,
                            }));
                          }}
                          aria-label="Custom course accent color"
                          className="h-4 w-4 shrink-0 cursor-pointer border-0 bg-transparent p-0"
                        />
                        <input
                          type="text"
                          maxLength={7}
                          value={courseThemeHexDraft}
                          onChange={(e) => {
                            const rawVal = e.target.value;
                            setCourseThemeHexDraft(rawVal);
                            const normalized = normalizeHexColor(rawVal);
                            if (normalized) {
                              setCourseForm((prev) => ({
                                ...prev,
                                theme: buildCourseTheme(normalized),
                              }));
                            }
                          }}
                          onBlur={() => setCourseThemeHexDraft(modalTheme.accent)}
                          className="w-16 bg-transparent font-mono text-[11px] uppercase text-[#111827] focus:outline-none dark:text-slate-100"
                        />
                      </div>
                    </div>
                  </div>
                );
              })()}

              <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-[11px] font-semibold text-zinc-800 dark:text-zinc-200">
                    Link Explanation Ebooks ({courseForm.linkedBookIds?.length ?? 0} selected)
                  </label>
                  {(courseForm.linkedBookIds?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setCourseForm((prev) => ({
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
                    placeholder="Search active ebooks..."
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
                        const checked = (courseForm.linkedBookIds ?? []).includes(book.id);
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
                                onChange={() => toggleCourseLinkedBook(book.id, book.title)}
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

              <div className="flex flex-wrap gap-4 pt-1">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={courseForm.isPublished}
                    onChange={(e) =>
                      setCourseForm({ ...courseForm, isPublished: e.target.checked })
                    }
                    className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 dark:border-zinc-700 dark:bg-zinc-950"
                  />
                  Active in App
                </label>
              </div>
            </div>

            {/* Tab 2: Unified Schedule & Exam Rules (Course Defaults + Bulk Apply) */}
            {(bulkOnlyMode || courseModalTab === 'rules') && (
              <div className="mt-3.5 space-y-3">
                {bulkOnlyMode && (
                  <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                    Selected exams belong to multiple courses — changes apply only to the selected exams.
                  </p>
                )}

                {!bulkOnlyMode && editingCourseId && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-200 bg-zinc-50/70 px-2.5 py-2 dark:border-zinc-800 dark:bg-zinc-950/50">
                    <span className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Apply to:
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setRulesScope('course')}
                        className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                          rulesScope === 'course'
                            ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200'
                            : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
                        }`}
                      >
                        All {activeCourseExams.length} exam(s) in course
                      </button>
                      {activeSelectedExams.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setRulesScope('selected')}
                          className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                            rulesScope === 'selected'
                              ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200'
                              : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
                          }`}
                        >
                          {activeSelectedExams.length} selected exam(s)
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {!bulkOnlyMode && (
                  <label className="flex cursor-pointer items-start gap-2 rounded-md border border-indigo-200 bg-indigo-50/50 px-2.5 py-2 text-[11px] text-indigo-950 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-200">
                    <input
                      type="checkbox"
                      checked={rulesSaveAsCourseDefault}
                      onChange={(e) => setRulesSaveAsCourseDefault(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 rounded border-indigo-300 text-indigo-600 dark:border-indigo-700"
                    />
                    <span>
                      <strong>Save as course default</strong> — ticked RunningDate schedule, duration, marks &amp; negative mark will automatically apply to newly added exams in this course.
                    </span>
                  </label>
                )}

                {/* RunningDate Scheduling (Same / Step / Clear + Re-run) */}
                <div className="space-y-2.5 rounded-md border border-zinc-200 p-2.5 dark:border-zinc-800">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                    <input
                      type="checkbox"
                      checked={bulkDraft.applyRunningDate}
                      onChange={(e) =>
                        setBulkDraft((d) => ({ ...d, applyRunningDate: e.target.checked }))
                      }
                      className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 dark:border-zinc-700"
                    />
                    Update RunningDate(s)
                  </label>

                  {bulkDraft.applyRunningDate && (
                    <div className="space-y-2 border-t border-zinc-100 pt-2 dark:border-zinc-800">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(
                          [
                            { id: 'same' as const, label: 'Same date' },
                            { id: 'step' as const, label: 'Step schedule' },
                            { id: 'clear' as const, label: 'Clear dates' },
                          ] as const
                        ).map((modeOpt) => {
                          const active =
                            modeOpt.id === 'clear'
                              ? bulkDraft.clearRunningDates
                              : !bulkDraft.clearRunningDates &&
                                bulkDraft.runningDateMode === modeOpt.id;
                          return (
                            <button
                              key={modeOpt.id}
                              type="button"
                              onClick={() =>
                                setBulkDraft((d) => ({
                                  ...d,
                                  clearRunningDates: modeOpt.id === 'clear',
                                  runningDateMode: modeOpt.id === 'step' ? 'step' : 'same',
                                }))
                              }
                              className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                                active
                                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200'
                                  : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300'
                              }`}
                            >
                              {modeOpt.label}
                            </button>
                          );
                        })}
                      </div>

                      {!bulkDraft.clearRunningDates && (
                        <>
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="text-[11px] text-zinc-600 dark:text-zinc-400">
                              {bulkDraft.runningDateMode === 'step' ? 'Start date:' : 'Date:'}
                            </label>
                            <input
                              type="date"
                              value={bulkDraft.runningDate}
                              onChange={(e) =>
                                setBulkDraft((d) => ({ ...d, runningDate: e.target.value }))
                              }
                              className="h-7 rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            />
                            {bulkDraft.runningDateMode === 'step' && (
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="text-[11px] text-zinc-600 dark:text-zinc-400">
                                  Every
                                </span>
                                <input
                                  type="number"
                                  min={1}
                                  value={bulkDraft.stepDays}
                                  onChange={(e) =>
                                    setBulkDraft((d) => ({
                                      ...d,
                                      stepDays: Math.max(1, Number(e.target.value) || 1),
                                    }))
                                  }
                                  className="h-7 w-14 rounded border border-zinc-200 bg-white px-1.5 text-xs text-zinc-900 tabular-nums dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                                />
                                <span className="text-[11px] text-zinc-600 dark:text-zinc-400">
                                  day(s)
                                </span>
                                {[1, 2, 3, 4].map((preset) => (
                                  <button
                                    key={preset}
                                    type="button"
                                    onClick={() =>
                                      setBulkDraft((d) => ({ ...d, stepDays: preset }))
                                    }
                                    className={`h-6 rounded border px-1.5 text-[10px] font-semibold tabular-nums ${
                                      bulkDraft.stepDays === preset
                                        ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200'
                                        : 'border-zinc-200 bg-white text-zinc-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400'
                                    }`}
                                  >
                                    +{preset}d
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          {bulkDraft.runningDateMode === 'step' &&
                            bulkDraft.runningDate &&
                            previewTargetExams.length > 0 && (
                              <p className="text-[11px] text-indigo-700 tabular-nums dark:text-indigo-300">
                                Preview:{' '}
                                {Array.from({ length: Math.min(4, previewTargetExams.length) })
                                  .map((_, i) =>
                                    addDaysToDateString(
                                      bulkDraft.runningDate,
                                      i * Math.max(1, bulkDraft.stepDays)
                                    )
                                  )
                                  .join(' → ')}
                                {previewTargetExams.length > 4
                                  ? ` → … (${previewTargetExams.length} total)`
                                  : ''}
                              </p>
                            )}

                          <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-zinc-700 dark:text-zinc-300">
                            <input
                              type="checkbox"
                              checked={bulkDraft.appendRunningDate}
                              onChange={(e) =>
                                setBulkDraft((d) => ({
                                  ...d,
                                  appendRunningDate: e.target.checked,
                                }))
                              }
                              className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 dark:border-zinc-700"
                            />
                            Add as re-run date (keep existing dates)
                          </label>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Auto-number Serial */}
                <div className="rounded-md border border-zinc-200 p-2.5 dark:border-zinc-800">
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={bulkDraft.applyAutoSerial}
                        onChange={(e) =>
                          setBulkDraft((d) => ({ ...d, applyAutoSerial: e.target.checked }))
                        }
                        className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 dark:border-zinc-700"
                      />
                      Auto-number Serial
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-normal text-zinc-500">Start from</span>
                      <input
                        type="number"
                        min={1}
                        disabled={!bulkDraft.applyAutoSerial}
                        value={bulkDraft.autoSerialStart}
                        onChange={(e) =>
                          setBulkDraft((d) => ({
                            ...d,
                            autoSerialStart: Math.max(1, Number(e.target.value) || 1),
                          }))
                        }
                        className="h-7 w-16 rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                    </div>
                  </label>
                </div>

                {/* Status */}
                <div className="rounded-md border border-zinc-200 p-2.5 dark:border-zinc-800">
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={bulkDraft.applyStatus}
                        onChange={(e) =>
                          setBulkDraft((d) => ({ ...d, applyStatus: e.target.checked }))
                        }
                        className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 dark:border-zinc-700"
                      />
                      Update Status
                    </span>
                    <select
                      disabled={!bulkDraft.applyStatus}
                      value={bulkDraft.status}
                      onChange={(e) =>
                        setBulkDraft((d) => ({ ...d, status: e.target.value as ExamStatus }))
                      }
                      className="h-7 rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    >
                      <option value="Running">Running</option>
                      <option value="Upcoming">Upcoming</option>
                      <option value="Archive">Archive</option>
                    </select>
                  </label>
                </div>

                {/* Duration */}
                <div className="space-y-2 rounded-md border border-zinc-200 p-2.5 dark:border-zinc-800">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                    <input
                      type="checkbox"
                      checked={bulkDraft.applyDuration}
                      onChange={(e) =>
                        setBulkDraft((d) => ({ ...d, applyDuration: e.target.checked }))
                      }
                      className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 dark:border-zinc-700"
                    />
                    Update Duration
                  </label>

                  {bulkDraft.applyDuration && (
                    <div className="space-y-2 border-t border-zinc-100 pt-2 dark:border-zinc-800">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(
                          [
                            { id: 'fixed' as const, label: 'Fixed (min)' },
                            { id: 'perQuestion' as const, label: 'Min / Question' },
                          ] as const
                        ).map((modeOpt) => {
                          const active = bulkDraft.durationMode === modeOpt.id;
                          return (
                            <button
                              key={modeOpt.id}
                              type="button"
                              onClick={() =>
                                setBulkDraft((d) => ({
                                  ...d,
                                  durationMode: modeOpt.id,
                                  ...(modeOpt.id === 'perQuestion' &&
                                  !Number.isFinite(d.minutesPerQuestion)
                                    ? { minutesPerQuestion: 0.5 }
                                    : {}),
                                }))
                              }
                              className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                                active
                                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200'
                                  : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300'
                              }`}
                            >
                              {modeOpt.label}
                            </button>
                          );
                        })}
                      </div>

                      {bulkDraft.durationMode === 'fixed' ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="text-[11px] text-zinc-600 dark:text-zinc-400">
                            Minutes:
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={bulkDraft.durationMinutes}
                            onChange={(e) =>
                              setBulkDraft((d) => ({
                                ...d,
                                durationMinutes: Number(e.target.value),
                              }))
                            }
                            className="h-7 w-24 rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                          />
                          <span className="text-[10px] text-zinc-400">
                            Default: {examDefaults.durationMinutes}m
                          </span>
                        </div>
                      ) : (
                        (() => {
                          const rawMpq = Number(bulkDraft.minutesPerQuestion);
                          const isValidMpq =
                            Number.isFinite(rawMpq) && rawMpq >= 0.2 && rawMpq <= 5;
                          const withQuestions = previewTargetExams.filter(
                            (ex) => typeof ex.questionCount === 'number' && ex.questionCount > 0
                          );
                          const withoutQuestionsCount =
                            previewTargetExams.length - withQuestions.length;
                          return (
                            <div className="space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <label className="text-[11px] text-zinc-600 dark:text-zinc-400">
                                  Min / Q:
                                </label>
                                <input
                                  type="number"
                                  step="0.1"
                                  min={0.2}
                                  max={5}
                                  value={bulkDraft.minutesPerQuestion}
                                  onChange={(e) =>
                                    setBulkDraft((d) => ({
                                      ...d,
                                      minutesPerQuestion: Number(e.target.value),
                                    }))
                                  }
                                  className="h-7 w-24 rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                                />
                                <span className="text-[10px] text-zinc-400">
                                  0.2 – 5 (default: 0.5)
                                </span>
                              </div>
                              {!isValidMpq ? (
                                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                                  Enter a value between 0.2 and 5 minutes per question.
                                </p>
                              ) : previewTargetExams.length > 0 ? (
                                <div className="rounded bg-zinc-50 px-2 py-1 text-[10px] text-zinc-600 dark:bg-zinc-950/60 dark:text-zinc-400">
                                  {withQuestions.length > 0 ? (
                                    <>
                                      Preview:{' '}
                                      {withQuestions
                                        .slice(0, 4)
                                        .map((ex) => {
                                          const q = ex.questionCount ?? 0;
                                          return `${q}Q → ${Math.max(1, Math.round(q * rawMpq))}m`;
                                        })
                                        .join(', ')}
                                      {withQuestions.length > 4
                                        ? ` (+${withQuestions.length - 4} more)`
                                        : ''}
                                      {withoutQuestionsCount > 0
                                        ? ` · ${withoutQuestionsCount} with 0Q keep current duration`
                                        : ''}
                                    </>
                                  ) : (
                                    'Target exams have 0 questions — current durations will be kept.'
                                  )}
                                </div>
                              ) : null}
                            </div>
                          );
                        })()
                      )}
                    </div>
                  )}
                </div>

                {/* Marks & Negative Mark */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="rounded-md border border-zinc-200 p-2.5 dark:border-zinc-800">
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      <input
                        type="checkbox"
                        checked={bulkDraft.applyMarksPerQuestion}
                        onChange={(e) =>
                          setBulkDraft((d) => ({
                            ...d,
                            applyMarksPerQuestion: e.target.checked,
                          }))
                        }
                        className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 dark:border-zinc-700"
                      />
                      Marks / Q
                    </label>
                    <input
                      type="number"
                      step="0.25"
                      min={0}
                      disabled={!bulkDraft.applyMarksPerQuestion}
                      value={bulkDraft.marksPerQuestion}
                      onChange={(e) =>
                        setBulkDraft((d) => ({ ...d, marksPerQuestion: Number(e.target.value) }))
                      }
                      className="mt-1.5 h-7 w-full rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                    <span className="mt-1 block text-[10px] text-zinc-400">
                      Default: {examDefaults.marksPerQuestion}
                    </span>
                  </div>

                  <div className="rounded-md border border-zinc-200 p-2.5 dark:border-zinc-800">
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      <input
                        type="checkbox"
                        checked={bulkDraft.applyNegativeMark}
                        onChange={(e) =>
                          setBulkDraft((d) => ({ ...d, applyNegativeMark: e.target.checked }))
                        }
                        className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 dark:border-zinc-700"
                      />
                      Negative Mark
                    </label>
                    <input
                      type="number"
                      step="0.25"
                      min={0}
                      disabled={!bulkDraft.applyNegativeMark}
                      value={bulkDraft.negativeMark}
                      onChange={(e) =>
                        setBulkDraft((d) => ({ ...d, negativeMark: Number(e.target.value) }))
                      }
                      className="mt-1.5 h-7 w-full rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                    <span className="mt-1 block text-[10px] text-zinc-400">
                      Default: {examDefaults.negativeMark}
                    </span>
                  </div>
                </div>

                {/* App Visibility */}
                <div className="rounded-md border border-zinc-200 p-2.5 dark:border-zinc-800">
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={bulkDraft.applyPublished}
                        onChange={(e) =>
                          setBulkDraft((d) => ({ ...d, applyPublished: e.target.checked }))
                        }
                        className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 dark:border-zinc-700"
                      />
                      Update App Visibility
                    </span>
                    <select
                      disabled={!bulkDraft.applyPublished}
                      value={bulkDraft.isPublished ? 'active' : 'inactive'}
                      onChange={(e) =>
                        setBulkDraft((d) => ({ ...d, isPublished: e.target.value === 'active' }))
                      }
                      className="h-7 rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    >
                      <option value="active">Active in App</option>
                      <option value="inactive">Hidden / Inactive</option>
                    </select>
                  </label>
                </div>
              </div>
            )}

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCourseModalOpen(false)}
                className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCourse}
                className="h-8 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {submitLabel}
              </button>
            </div>
          </form>
        </div>
        );
      })()}

      {/* Exam Control Modal */}
      {controlModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveControl}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-zinc-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {editingExamId ? 'Edit Exam' : 'Add Exam'}
              </h3>
              <button
                type="button"
                onClick={() => setControlModalOpen(false)}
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
                    Exam ID
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingExamId)}
                    value={controlForm.examId}
                    onChange={(e) => setControlForm({ ...controlForm, examId: e.target.value })}
                    placeholder="e.g. bcs47_eng_01"
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 disabled:bg-zinc-50 disabled:text-zinc-500 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:disabled:bg-zinc-900 dark:disabled:text-zinc-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Serial #
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={controlForm.serialNumber}
                    onChange={(e) =>
                      setControlForm({ ...controlForm, serialNumber: Number(e.target.value) })
                    }
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Course Group ID(s) (comma-separated)
                  </label>
                  <input
                    type="text"
                    list="exam-group-ids"
                    value={controlForm.courseId}
                    onChange={(e) => setControlForm({ ...controlForm, courseId: e.target.value })}
                    placeholder="e.g. bcs_47, bank_prep"
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                  <datalist id="exam-group-ids">
                    {courses.map((c) => (
                      <option key={c.courseId} value={c.courseId}>
                        {c.title}
                      </option>
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Subject / Subgroup
                  </label>
                  <input
                    type="text"
                    list="subject-suggestions"
                    value={controlForm.subject}
                    onChange={(e) => setControlForm({ ...controlForm, subject: e.target.value })}
                    placeholder="English, Bangla, Math, GK..."
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                  <datalist id="subject-suggestions">
                    {SUGGESTED_SUBJECTS.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Exam Title
                  </label>
                  <input
                    type="text"
                    required
                    value={controlForm.title}
                    onChange={(e) => setControlForm({ ...controlForm, title: e.target.value })}
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Status
                  </label>
                  <select
                    value={controlForm.status}
                    onChange={(e) => {
                      const chosen = e.target.value as ExamStatus;
                      if (chosen === 'Archive') {
                        setControlForm({ ...controlForm, status: 'Archive', manualArchive: true });
                      } else {
                        const autoFromDate = resolveExamStatusByDates(
                          chosen,
                          controlForm.runningDates ?? [],
                          undefined,
                          controlForm.questionCount
                        );
                        setControlForm({
                          ...controlForm,
                          status: autoFromDate,
                          manualArchive: false,
                        });
                      }
                    }}
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  >
                    <option value="Running">Running (by date)</option>
                    <option value="Upcoming">Upcoming (by date)</option>
                    <option value="Archive">Archive (manual / past)</option>
                  </select>
                </div>
              </div>

              <div className="rounded-md border border-zinc-200 bg-zinc-50/70 p-2.5 dark:border-zinc-800 dark:bg-zinc-950/40">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    RunningDates (YYYY-MM-DD — একাধিক তারিখ দিয়ে রি-রান করা যাবে)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      value={controlDateInput}
                      onChange={(e) => setControlDateInput(e.target.value)}
                      className="h-7 rounded-md border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = normalizeIsoDate(controlDateInput);
                        if (!clean) return;
                        setControlForm((prev) => {
                          const nextDates = normalizeRunningDates([
                            ...(prev.runningDates ?? []),
                            clean,
                          ]);
                          const primaryDate = resolvePrimaryRunningDate(nextDates);
                          const nextStatus = resolveExamStatusByDates(
                            'Upcoming',
                            nextDates,
                            undefined,
                            prev.questionCount
                          );
                          return {
                            ...prev,
                            runningDates: nextDates,
                            runningDate: primaryDate,
                            examDate: primaryDate,
                            status: nextStatus,
                            manualArchive: false,
                          };
                        });
                        setControlDateInput('');
                      }}
                      className="h-7 rounded-md bg-indigo-600 px-2.5 text-[11px] font-semibold text-white hover:bg-indigo-700"
                    >
                      Add Date
                    </button>
                  </div>
                </div>
                {(controlForm.runningDates ?? []).length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {(controlForm.runningDates ?? []).map((dt) => {
                      const isPrimary = dt === controlForm.runningDate;
                      return (
                        <span
                          key={dt}
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                            isPrimary
                              ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200'
                              : 'border-zinc-200 bg-white text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
                          }`}
                        >
                          {dt}
                          {isPrimary && (
                            <span className="text-[9px] font-semibold uppercase tracking-wide opacity-75">
                              active
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setControlForm((prev) => {
                                const nextDates = (prev.runningDates ?? []).filter((d) => d !== dt);
                                const primaryDate = resolvePrimaryRunningDate(nextDates);
                                const nextStatus = resolveExamStatusByDates(
                                  'Upcoming',
                                  nextDates,
                                  undefined,
                                  prev.questionCount
                                );
                                return {
                                  ...prev,
                                  runningDates: nextDates,
                                  runningDate: primaryDate,
                                  examDate: primaryDate,
                                  status: nextStatus,
                                  manualArchive: false,
                                };
                              })
                            }
                            aria-label={`Remove ${dt}`}
                            className="text-zinc-400 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                    কোনো তারিখ সেট করা নেই (Upcoming থাকবে)।
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Start Time
                  </label>
                  <input
                    type="time"
                    value={controlForm.startTime}
                    onChange={(e) => setControlForm({ ...controlForm, startTime: e.target.value })}
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    End Time
                  </label>
                  <input
                    type="time"
                    value={controlForm.endTime}
                    onChange={(e) => setControlForm({ ...controlForm, endTime: e.target.value })}
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Duration (min)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={controlForm.durationMinutes ?? 30}
                    onChange={(e) =>
                      setControlForm({
                        ...controlForm,
                        durationMinutes: Number(e.target.value),
                      })
                    }
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Marks / Q
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    min={0}
                    value={controlForm.marksPerQuestion ?? 1}
                    onChange={(e) =>
                      setControlForm({
                        ...controlForm,
                        marksPerQuestion: Number(e.target.value),
                      })
                    }
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Negative Mark
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    min={0}
                    value={controlForm.negativeMark ?? 0}
                    onChange={(e) =>
                      setControlForm({
                        ...controlForm,
                        negativeMark: Number(e.target.value),
                      })
                    }
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    SheetName
                  </label>
                  <input
                    type="text"
                    value={controlForm.sheetName || ''}
                    onChange={(e) =>
                      setControlForm({ ...controlForm, sheetName: e.target.value })
                    }
                    placeholder="e.g. Exam1"
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Syllabus
                </label>
                <textarea
                  rows={2}
                  value={controlForm.syllabus}
                  onChange={(e) => setControlForm({ ...controlForm, syllabus: e.target.value })}
                  className="mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Instruction (pre-exam notice / rules shown to students)
                </label>
                <textarea
                  rows={2}
                  value={controlForm.instruction || ''}
                  onChange={(e) => setControlForm({ ...controlForm, instruction: e.target.value })}
                  placeholder="e.g. প্রতিটি সঠিক উত্তরের জন্য ১ নম্বর, ভুল উত্তরে ০.২৫ কাটা যাবে..."
                  className="mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={controlForm.isPublished}
                    onChange={(e) =>
                      setControlForm({ ...controlForm, isPublished: e.target.checked })
                    }
                    className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 dark:border-zinc-700 dark:bg-zinc-950"
                  />
                  Active in App
                </label>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Date, Serial, Duration, Marks &amp; Neg Mark are preserved across Excel sync.
                </span>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setControlModalOpen(false)}
                className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingControl}
                className="h-8 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {savingControl ? 'Saving...' : 'Save Exam'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Syllabus Popup Modal */}
      {syllabusModalExam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => setSyllabusModalExam(null)}
        >
          <div
            className="w-full max-w-lg rounded-lg border border-zinc-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-zinc-100 pb-3 dark:border-zinc-800">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
                  <h3 className="truncate font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {syllabusModalExam.title}
                  </h3>
                </div>
                <p className="mt-1 text-[11px] text-zinc-500 tabular-nums dark:text-zinc-400">
                  {syllabusModalExam.subject || 'General'} ·{' '}
                  {syllabusModalExam.runningDate || syllabusModalExam.examDate || 'No date'} ·{' '}
                  {syllabusModalExam.durationMinutes ?? 30}m · +
                  {syllabusModalExam.marksPerQuestion ?? 1} / -
                  {syllabusModalExam.negativeMark ?? 0}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSyllabusModalExam(null)}
                aria-label="Close syllabus modal"
                className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  Syllabus
                </p>
                <div className="mt-1 rounded-md border border-zinc-200 bg-zinc-50 p-3 text-xs leading-relaxed whitespace-pre-wrap text-zinc-800 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200">
                  {syllabusModalExam.syllabus.trim() || 'No syllabus added for this exam yet.'}
                </div>
              </div>

              {syllabusModalExam.instruction?.trim() && (
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                    Instruction
                  </p>
                  <div className="mt-1 rounded-md border border-indigo-200/70 bg-indigo-50/60 p-3 text-xs leading-relaxed whitespace-pre-wrap text-indigo-950 dark:border-indigo-900/60 dark:bg-indigo-950/35 dark:text-indigo-200">
                    {syllabusModalExam.instruction}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const target = syllabusModalExam;
                  setSyllabusModalExam(null);
                  openEditControl(target);
                }}
                className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                Edit Exam
              </button>
              <button
                type="button"
                onClick={() => setSyllabusModalExam(null)}
                className="h-8 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}



      {/* Exam Defaults Modal */}
      {defaultsModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveDefaults}
            className="w-full max-w-md rounded-lg border border-zinc-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Default Exam Settings
                </h3>
                <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                  Stored at appConfig/examDefaults for new exams and app fallbacks.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDefaultsModalOpen(false)}
                aria-label="Close defaults modal"
                className="rounded p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Duration (min)
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={defaultsDraft.durationMinutes}
                  onChange={(e) =>
                    setDefaultsDraft((d) => ({
                      ...d,
                      durationMinutes: Math.max(1, Number(e.target.value) || 1),
                    }))
                  }
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Marks / Q
                </label>
                <input
                  type="number"
                  step="0.25"
                  min={0}
                  required
                  value={defaultsDraft.marksPerQuestion}
                  onChange={(e) =>
                    setDefaultsDraft((d) => ({
                      ...d,
                      marksPerQuestion: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Negative Mark
                </label>
                <input
                  type="number"
                  step="0.25"
                  min={0}
                  required
                  value={defaultsDraft.negativeMark}
                  onChange={(e) =>
                    setDefaultsDraft((d) => ({
                      ...d,
                      negativeMark: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDefaultsModalOpen(false)}
                className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingDefaults}
                className="h-8 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {savingDefaults ? 'Saving...' : 'Save Defaults'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmations */}
      <ConfirmDialog
        open={Boolean(deletingCourse)}
        title="Delete exam course group?"
        description={`Remove "${deletingCourse?.title}" (${deletingCourse?.courseId}) from examCourseCatalog${
          exclusiveExamsForDeletingCourse.length > 0
            ? ` along with its ${exclusiveExamsForDeletingCourse.length} exclusive exam(s)`
            : ''
        }?`}
        confirmLabel="Delete Course"
        loading={Boolean(deletingCourse && busyId === deletingCourse.courseId)}
        onConfirm={handleConfirmDeleteCourse}
        onCancel={() => setDeletingCourse(null)}
      />

      <ConfirmDialog
        open={Boolean(pendingDriveFileRemoval)}
        title="Remove Drive file & orphaned exams?"
        description={
          pendingDriveFileRemoval
            ? `Remove this Google Drive file from "${pendingDriveFileRemoval.course.title}" and delete ${pendingDriveFileRemoval.orphanedExams.length} exam(s) backed only by this file (${pendingDriveFileRemoval.orphanedExams
                .slice(0, 5)
                .map((e) => e.title)
                .join(', ')}${pendingDriveFileRemoval.orphanedExams.length > 5 ? ', …' : ''})?`
            : ''
        }
        confirmLabel="Remove Link & Exams"
        loading={Boolean(
          pendingDriveFileRemoval && busyId === pendingDriveFileRemoval.course.courseId
        )}
        onConfirm={() => {
          if (pendingDriveFileRemoval) {
            void executeRemoveDriveFileFromCourse(pendingDriveFileRemoval);
          }
        }}
        onCancel={() => setPendingDriveFileRemoval(null)}
      />

      <ConfirmDialog
        open={confirmPruneDriveOpen && Boolean(missingFromDrive)}
        title="Remove items missing from Google Drive?"
        description={`Delete ${missingFromDrive?.courseIds.length ?? 0} exam course(s) and ${
          missingFromDrive?.examIds.length ?? 0
        } exam(s) that are no longer present in your Google Drive Exam folder(s)?`}
        confirmLabel="Remove Missing"
        loading={pruningDriveMissing}
        onConfirm={handlePruneMissingFromDrive}
        onCancel={() => setConfirmPruneDriveOpen(false)}
      />

      <ConfirmDialog
        open={confirmDeleteOrphansOpen && orphanExams.length > 0}
        title="Delete all unlinked exams?"
        description={`Remove all ${orphanExams.length} unlinked exam(s) that are not linked to any active exam course?`}
        confirmLabel="Delete All"
        loading={deletingAllOrphans}
        onConfirm={handleDeleteAllOrphanExams}
        onCancel={() => setConfirmDeleteOrphansOpen(false)}
      />

      <ConfirmDialog
        open={confirmDeleteDuplicatesOpen && duplicateSheetExams.examIds.length > 0}
        title="Remove older duplicate exams?"
        description={`Remove ${duplicateSheetExams.examIds.length} older duplicate exam(s) (${duplicateSheetExams.titles
          .slice(0, 3)
          .join(', ')}${
          duplicateSheetExams.titles.length > 3
            ? ` +${duplicateSheetExams.titles.length - 3} more`
            : ''
        }) that share the same SheetName with a newer entry?`}
        confirmLabel="Remove Duplicates"
        loading={deletingDuplicates}
        onConfirm={handleDeleteDuplicateSheetExams}
        onCancel={() => setConfirmDeleteDuplicatesOpen(false)}
      />

      <ExamAnalyticsDrawer
        target={analyticsTarget}
        courseExams={
          analyticsTarget?.kind === 'course'
            ? examControls.filter((e) =>
                examBelongsToCourse(e, analyticsTarget.course.courseId)
              )
            : undefined
        }
        users={users}
        onClose={() => setAnalyticsTarget(null)}
      />

      <ExcelSheetPreviewModal
        target={previewCourse}
        onClose={() => setPreviewCourse(null)}
      />

      <MobileExamViewModal
        course={mobileViewCourse}
        exams={examControls}
        users={users}
        onClose={() => setMobileViewCourse(null)}
      />

      <ConfirmDialog
        open={Boolean(deletingControl)}
        title="Delete exam?"
        description={`Remove "${deletingControl?.title}" (${deletingControl?.examId}) from examControls?`}
        confirmLabel="Delete Exam"
        loading={Boolean(deletingControl && busyId === deletingControl.examId)}
        onConfirm={handleConfirmDeleteControl}
        onCancel={() => setDeletingControl(null)}
      />
    </div>
  );
}
