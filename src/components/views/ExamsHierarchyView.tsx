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
  FolderPlus,
  HardDrive,
  Palette,
  Pencil,
  Play,
  Plus,
  Power,
  RefreshCw,
  Search,
  Smartphone,
  Trash2,
  Trophy,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  downloadDriveWorkbookBuffer,
  DriveAuthError,
  extractDriveFileId,
  extractDriveFolderId,
  isCourseOrQbSpreadsheet,
  isOneDriveFolderUrl,
  isOneDriveUrl,
  listDriveFolderFiles,
  parseExamWorkbookBuffer,
  resolveCourseIdMatch,
  type OneDriveDownloadHints,
  type ParsedExamWorkbookResult,
} from '../../services/driveService';
import {
  deleteExamControl,
  deleteExamCourse,
  importParsedExamWorkbook,
  saveExamControl,
  saveExamCourse,
  syncDailyExamStatuses,
  syncExamCourseCounts,
  toggleCourseDefaultEnrolled,
  toggleCoursePublished,
  toggleExamControlPublished,
  updateExamStatus,
} from '../../services/memorizerService';
import {
  downloadExamMultiSheetTemplate,
  downloadExamSingleSheetCsvTemplate,
} from '../../services/templateGenerator';
import type {
  ContentCatalogItem,
  DriveFileItem,
  ExamControlItem,
  ExamCourseCatalogItem,
  ExamStatus,
  UserProfile,
} from '../../types/memorizer';
import {
  buildCourseTheme,
  COURSE_THEME_PRESETS,
  DEFAULT_COURSE_THEME,
  normalizeHexColor,
  resolveCourseTheme,
} from '../../utils/courseTheme';
import {
  getTodayDateString,
  normalizeIsoDate,
  resolveExamStatusByDate,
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
  users: UserProfile[];
  onCoursesChange: (next: ExamCourseCatalogItem[]) => void;
  onExamControlsChange: (next: ExamControlItem[]) => void;
  onCatalogVersionBumped: (nextVersion: number | null) => void;
  onOpenExamLeaderboard: (examId: string) => void;
  onOpenTemplatesGuide?: (tab: 'exam') => void;
  onOpenCourseThemes?: (courseId?: string) => void;
}

const EMPTY_COURSE_FORM: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'> = {
  courseId: '',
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

const EMPTY_CONTROL_FORM: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'> = {
  examId: '',
  courseId: '',
  courseIds: [],
  title: '',
  subject: 'General',
  serialNumber: 1,
  status: 'Running',
  runningDate: getTodayDateString(),
  examDate: getTodayDateString(),
  startTime: '10:00',
  endTime: '11:00',
  durationMinutes: 30,
  marksPerQuestion: 1,
  negativeMark: 0,
  sheetName: '',
  questionCount: 0,
  syllabus: '',
  instruction: '',
  isPublished: true,
};

const SUGGESTED_SUBJECTS = ['English', 'Bangla', 'Math', 'GK', 'Model Test', 'General'];

export function ExamsHierarchyView({
  loading,
  examsSourceUrl,
  extraExamUrls,
  courses,
  examControls,
  contentCatalog = [],
  users,
  onCoursesChange,
  onExamControlsChange,
  onCatalogVersionBumped,
  onOpenExamLeaderboard,
  onOpenTemplatesGuide,
  onOpenCourseThemes,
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
  const [collapsedCourses, setCollapsedCourses] = useState<Set<string>>(new Set());
  const [collapsedSubgroups, setCollapsedSubgroups] = useState<Set<string>>(new Set());
  const [subgroupFilterByCourse, setSubgroupFilterByCourse] = useState<Record<string, string>>({});

  // Course modal
  const [courseModalOpen, setCourseModalOpen] = useState(false);
  const [courseForm, setCourseForm] = useState(EMPTY_COURSE_FORM);
  const [courseThemeHexDraft, setCourseThemeHexDraft] = useState(DEFAULT_COURSE_THEME.accent);
  const [bookSearchQuery, setBookSearchQuery] = useState('');
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null);
  const [savingCourse, setSavingCourse] = useState(false);
  const [deletingCourse, setDeletingCourse] = useState<ExamCourseCatalogItem | null>(null);

  // Exam modal
  const [controlModalOpen, setControlModalOpen] = useState(false);
  const [controlForm, setControlForm] = useState(EMPTY_CONTROL_FORM);
  const [editingExamId, setEditingExamId] = useState<string | null>(null);
  const [savingControl, setSavingControl] = useState(false);
  const [deletingControl, setDeletingControl] = useState<ExamControlItem | null>(null);

  // Inline routine editor
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [inlineDraft, setInlineDraft] = useState({
    serialNumber: 1,
    subject: 'General',
    runningDate: '',
    startTime: '',
    endTime: '',
    durationMinutes: 30,
    marksPerQuestion: 1,
    negativeMark: 0,
    sheetName: '',
    syllabus: '',
    instruction: '',
    markArchive: false,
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
  const [previewCourse, setPreviewCourse] = useState<ExamCourseCatalogItem | null>(null);
  const autoScannedFolderRef = useRef<string>('');
  const syncedCountsSignatureRef = useRef<string>('');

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

  const toggleCourseCollapse = (courseId: string) => {
    setCollapsedCourses((prev) => {
      const next = new Set(prev);
      if (next.has(courseId)) next.delete(courseId);
      else next.add(courseId);
      return next;
    });
  };

  const toggleSubgroupCollapse = (key: string) => {
    setCollapsedSubgroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  /* ---- Course Handlers ---- */
  const openAddCourse = () => {
    setEditingCourseId(null);
    setBookSearchQuery('');
    setCourseForm({ ...EMPTY_COURSE_FORM, sortOrder: courses.length + 1 });
    setCourseThemeHexDraft(DEFAULT_COURSE_THEME.accent);
    setCourseModalOpen(true);
  };

  const openEditCourse = (c: ExamCourseCatalogItem) => {
    const resolvedTheme = resolveCourseTheme(c.theme);
    setEditingCourseId(c.courseId);
    setBookSearchQuery('');
    setCourseThemeHexDraft(resolvedTheme.accent);
    setCourseForm({
      courseId: c.courseId,
      title: c.title,
      subtitle: c.subtitle,
      description: c.description,
      sourceUrl: c.sourceUrl,
      driveFileId: c.driveFileId,
      fileName: c.fileName,
      storageProvider: c.storageProvider,
      downloadUrl: c.downloadUrl,
      oneDriveShareUrl: c.oneDriveShareUrl,
      oneDriveItemId: c.oneDriveItemId,
      oneDriveDriveId: c.oneDriveDriveId,
      isPublished: c.isPublished,
      defaultEnrolled: c.defaultEnrolled,
      linkedBookIds: c.linkedBookIds ? [...c.linkedBookIds] : [],
      linkedBookTitles: c.linkedBookTitles ? [...c.linkedBookTitles] : [],
      theme: resolvedTheme,
      sortOrder: c.sortOrder,
    });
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
    const sanitized = sanitizeDocId(courseForm.courseId);
    if (!sanitized || !courseForm.title.trim()) {
      showToast('Course ID and Title are required', 'error');
      return;
    }
    if (courseForm.sourceUrl.trim() && !isSafeHttpUrl(courseForm.sourceUrl)) {
      showToast('Invalid Source URL', 'error', 'Only http:// and https:// URLs are allowed.');
      return;
    }

    setSavingCourse(true);
    try {
      const activeExamCount = examControls.filter(
        (ex) => ex.isPublished !== false && examBelongsToCourse(ex, sanitized)
      ).length;
      const cleanLinkedBookIds = (courseForm.linkedBookIds ?? []).filter(Boolean);
      const cleanLinkedBookTitles = (courseForm.linkedBookTitles ?? []).filter(Boolean);
      const resolvedTheme = resolveCourseTheme(courseForm.theme);
      const { courseId: savedId, nextVersion } = await saveExamCourse(
        {
          ...courseForm,
          linkedBookIds: cleanLinkedBookIds,
          linkedBookTitles: cleanLinkedBookTitles,
          theme: resolvedTheme,
          examCount: activeExamCount,
        },
        user.email,
        user.uid
      );
      const nextItem: ExamCourseCatalogItem = {
        ...courseForm,
        courseId: savedId,
        title: courseForm.title.trim(),
        subtitle: courseForm.subtitle.trim(),
        description: courseForm.description.trim(),
        sourceUrl: courseForm.sourceUrl.trim(),
        linkedBookIds: cleanLinkedBookIds,
        linkedBookTitles: cleanLinkedBookTitles,
        theme: resolvedTheme,
        examCount: activeExamCount,
        updatedBy: user.email,
      };
      const exists = courses.some((c) => c.courseId === savedId);
      const updated = exists
        ? courses.map((c) => (c.courseId === savedId ? nextItem : c))
        : [...courses, nextItem];
      onCoursesChange(
        updated.sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title))
      );
      onCatalogVersionBumped(nextVersion);
      showToast(exists ? 'Exam course updated' : 'Exam course created', 'success');
      setCourseModalOpen(false);
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingCourse(false);
    }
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

  const handleToggleDefaultEnrolled = async (course: ExamCourseCatalogItem) => {
    if (!user?.email || !user?.uid) return;
    const nextEnrolled = !course.defaultEnrolled;
    setBusyId(course.courseId);
    try {
      const nextVersion = await toggleCourseDefaultEnrolled(
        course.courseId,
        nextEnrolled,
        user.email,
        user.uid
      );
      onCoursesChange(
        courses.map((c) =>
          c.courseId === course.courseId ? { ...c, defaultEnrolled: nextEnrolled } : c
        )
      );
      onCatalogVersionBumped(nextVersion);
      showToast(
        nextEnrolled ? 'Auto-enroll enabled' : 'Auto-enroll disabled',
        'success',
        course.title
      );
    } catch (err) {
      showToast('Toggle failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDeleteCourse = async () => {
    if (!deletingCourse || !user?.uid) return;
    setBusyId(deletingCourse.courseId);
    try {
      const nextVersion = await deleteExamCourse(deletingCourse.courseId, user.uid);
      onCoursesChange(courses.filter((c) => c.courseId !== deletingCourse.courseId));
      onCatalogVersionBumped(nextVersion);
      showToast('Exam course deleted', 'success', deletingCourse.title);
      setDeletingCourse(null);
    } catch (err) {
      showToast('Delete failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  /* ---- Exam Handlers ---- */
  const openAddControl = (defaultCourseId = '') => {
    setEditingExamId(null);
    const targetCourse = defaultCourseId || courses[0]?.courseId || '';
    const countInCourse = examControls.filter((e) => examBelongsToCourse(e, targetCourse)).length;
    const today = getTodayDateString();
    setControlForm({
      ...EMPTY_CONTROL_FORM,
      courseId: targetCourse,
      courseIds: targetCourse ? [targetCourse] : [],
      serialNumber: countInCourse + 1,
      runningDate: today,
      examDate: today,
      status: 'Running',
    });
    setControlModalOpen(true);
  };

  const openEditControl = (item: ExamControlItem) => {
    setEditingExamId(item.examId);
    const dateVal = normalizeIsoDate(item.runningDate || item.examDate);
    const allCids = getExamCourseIdsList(item);
    setControlForm({
      examId: item.examId,
      courseId: allCids.join(', '),
      courseIds: allCids,
      title: item.title,
      subject: item.subject || 'General',
      serialNumber: item.serialNumber,
      status: item.status,
      runningDate: dateVal,
      examDate: dateVal,
      startTime: item.startTime,
      endTime: item.endTime,
      durationMinutes: item.durationMinutes ?? 30,
      marksPerQuestion: item.marksPerQuestion ?? 1,
      negativeMark: item.negativeMark ?? 0,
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
      const cleanDate = normalizeIsoDate(controlForm.runningDate || controlForm.examDate);
      const { examId: savedId, status: savedStatus, runningDate: savedDate, nextVersion } =
        await saveExamControl(
          {
            ...controlForm,
            courseId: sanitizedCourse,
            courseIds: parsedCourseIds,
            instruction: controlForm.instruction?.trim() || undefined,
            runningDate: cleanDate,
            examDate: cleanDate,
          },
          user.email,
          user.uid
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
        runningDate: savedDate,
        examDate: savedDate,
        syllabus: controlForm.syllabus.trim(),
        instruction: controlForm.instruction?.trim() || undefined,
        updatedBy: user.email,
      };
      const exists = examControls.some((c) => c.examId === savedId);
      const updated = exists
        ? examControls.map((c) => (c.examId === savedId ? nextItem : c))
        : [...examControls, nextItem];
      const sortedNextExams = updated.sort(
        (a, b) => a.courseId.localeCompare(b.courseId) || a.serialNumber - b.serialNumber
      );
      onExamControlsChange(sortedNextExams);
      void syncCourseExamCountsSafe(courses, sortedNextExams, user.email);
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
      if (item.status === 'Archive' && item.storedStatus === 'Archive') return;
      setBusyId(item.examId);
      try {
        const nextVersion = await updateExamStatus(item.examId, 'Archive', user.email, user.uid);
        onExamControlsChange(
          examControls.map((c) =>
            c.examId === item.examId ? { ...c, status: 'Archive', storedStatus: 'Archive' } : c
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
        const payload: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'> = {
          examId: item.examId,
          courseId: item.courseId,
          courseIds: item.courseIds,
          title: item.title,
          subject: item.subject,
          serialNumber: item.serialNumber,
          status: 'Running',
          runningDate: today,
          examDate: today,
          startTime: item.startTime,
          endTime: item.endTime,
          durationMinutes: item.durationMinutes,
          marksPerQuestion: item.marksPerQuestion,
          negativeMark: item.negativeMark,
          sheetName: item.sheetName,
          questionCount: item.questionCount,
          sourceUrl: item.sourceUrl,
          driveFileId: item.driveFileId,
          fileName: item.fileName,
          storageProvider: item.storageProvider,
          downloadUrl: item.downloadUrl,
          oneDriveShareUrl: item.oneDriveShareUrl,
          oneDriveItemId: item.oneDriveItemId,
          oneDriveDriveId: item.oneDriveDriveId,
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
                  runningDate: today,
                  examDate: today,
                }
              : c
          )
        );
        onCatalogVersionBumped(nextVersion);
        showToast('Exam set to Running', 'success', `RunningDate: ${today}`);
      } catch (err) {
        showToast('Update failed', 'error', err instanceof Error ? err.message : undefined);
      } finally {
        setBusyId(null);
      }
      return;
    }

    // Upcoming: only valid when RunningDate is in the future (today < runningDate)
    const currentDate = normalizeIsoDate(item.runningDate || item.examDate);
    if (!currentDate || today >= currentDate) {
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
        runningDate: currentDate,
        examDate: currentDate,
        startTime: item.startTime,
        endTime: item.endTime,
        durationMinutes: item.durationMinutes,
        marksPerQuestion: item.marksPerQuestion,
        negativeMark: item.negativeMark,
        sheetName: item.sheetName,
        questionCount: item.questionCount,
        sourceUrl: item.sourceUrl,
        driveFileId: item.driveFileId,
        fileName: item.fileName,
        storageProvider: item.storageProvider,
        downloadUrl: item.downloadUrl,
        oneDriveShareUrl: item.oneDriveShareUrl,
        oneDriveItemId: item.oneDriveItemId,
        oneDriveDriveId: item.oneDriveDriveId,
        syllabus: item.syllabus,
        instruction: item.instruction,
        isPublished: item.isPublished,
      };
      const { nextVersion } = await saveExamControl(payload, user.email, user.uid);
      onExamControlsChange(
        examControls.map((c) =>
          c.examId === item.examId
            ? { ...c, status: 'Upcoming', storedStatus: 'Upcoming' }
            : c
        )
      );
      onCatalogVersionBumped(nextVersion);
      showToast('Exam set to Upcoming', 'success', `RunningDate: ${currentDate}`);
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
    const cleanDate = normalizeIsoDate(item.runningDate || item.examDate);
    setInlineEditId(item.examId);
    setInlineDraft({
      serialNumber: item.serialNumber,
      subject: item.subject || 'General',
      runningDate: cleanDate,
      startTime: item.startTime,
      endTime: item.endTime,
      durationMinutes: item.durationMinutes ?? 30,
      marksPerQuestion: item.marksPerQuestion ?? 1,
      negativeMark: item.negativeMark ?? 0,
      sheetName: item.sheetName ?? '',
      syllabus: item.syllabus,
      instruction: item.instruction ?? '',
      markArchive: item.status === 'Archive' && (!cleanDate || getTodayDateString() <= cleanDate),
    });
  };

  const handleSaveInlineRoutine = async (item: ExamControlItem) => {
    if (!user?.email || !user?.uid) return;
    setBusyId(item.examId);
    try {
      const cleanDate = normalizeIsoDate(inlineDraft.runningDate);
      const nextStatus = resolveExamStatusByDate(
        inlineDraft.markArchive ? 'Archive' : 'Upcoming',
        cleanDate
      );
      const updatedInput: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'> = {
        examId: item.examId,
        courseId: item.courseId,
        courseIds: item.courseIds,
        title: item.title,
        status: nextStatus,
        runningDate: cleanDate,
        examDate: cleanDate,
        isPublished: item.isPublished,
        serialNumber: inlineDraft.serialNumber,
        subject: inlineDraft.subject.trim() || 'General',
        startTime: inlineDraft.startTime,
        endTime: inlineDraft.endTime,
        durationMinutes: Number(inlineDraft.durationMinutes) || 30,
        marksPerQuestion: Number(inlineDraft.marksPerQuestion) || 1,
        negativeMark: Number(inlineDraft.negativeMark) || 0,
        sheetName: inlineDraft.sheetName.trim() || undefined,
        questionCount: item.questionCount,
        sourceUrl: item.sourceUrl,
        driveFileId: item.driveFileId,
        fileName: item.fileName,
        storageProvider: item.storageProvider,
        downloadUrl: item.downloadUrl,
        oneDriveShareUrl: item.oneDriveShareUrl,
        oneDriveItemId: item.oneDriveItemId,
        oneDriveDriveId: item.oneDriveDriveId,
        syllabus: inlineDraft.syllabus,
        instruction: inlineDraft.instruction.trim() || undefined,
      };
      const { status: savedStatus, runningDate: savedDate, nextVersion } = await saveExamControl(
        updatedInput,
        user.email,
        user.uid
      );
      onExamControlsChange(
        examControls
          .map((c) =>
            c.examId === item.examId
              ? {
                  ...c,
                  ...updatedInput,
                  status: savedStatus,
                  storedStatus: savedStatus,
                  runningDate: savedDate,
                  examDate: savedDate,
                }
              : c
          )
          .sort((a, b) => a.courseId.localeCompare(b.courseId) || a.serialNumber - b.serialNumber)
      );
      onCatalogVersionBumped(nextVersion);
      setInlineEditId(null);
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
        void syncCourseExamCountsSafe(courses, nextExams, user.email);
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

  /* ---- Import / Sync Exams from Drive or Excel ---- */
  const handleSyncAllFromExamFolder = async (
    silentIfEmpty = false,
    onlyNewWorkbooks = false
  ) => {
    if (boundExamUrls.length === 0 || !user?.email || !user?.uid) {
      if (!silentIfEmpty) {
        showToast('Exam source URL not set', 'info', 'Set examsSourceUrl or examsOneDriveUrl under Drive Sources.');
      }
      return;
    }

    setSyncingFolderAll(true);
    try {
      const workbooksMap = new Map<
        string,
        {
          url: string;
          fileId?: string;
          fileName?: string;
          mimeType?: string;
          provider?: 'google' | 'onedrive';
          downloadUrl?: string;
          oneDriveShareUrl?: string;
          oneDriveItemId?: string;
          oneDriveDriveId?: string;
        }
      >();

      for (const sourceUrl of boundExamUrls) {
        if (isOneDriveUrl(sourceUrl)) {
          const files = await listDriveFolderFiles(sourceUrl, driveAccessToken);
          const sheets = files.filter(isCourseOrQbSpreadsheet);
          sheets.forEach((f) => {
            if (!workbooksMap.has(f.id)) {
              workbooksMap.set(f.id, {
                url: f.oneDriveShareUrl || f.webViewLink || f.downloadUrl || sourceUrl,
                fileName: f.name,
                mimeType: f.mimeType,
                provider: 'onedrive',
                downloadUrl: f.downloadUrl,
                oneDriveShareUrl: f.oneDriveShareUrl || f.webViewLink || sourceUrl,
                oneDriveItemId: f.oneDriveItemId || f.id,
                oneDriveDriveId: f.oneDriveDriveId,
              });
            }
          });
        } else if (extractDriveFolderId(sourceUrl)) {
          const files = await listDriveFolderFiles(sourceUrl, driveAccessToken);
          const sheets = files.filter(isCourseOrQbSpreadsheet);
          sheets.forEach((f) => {
            if (!workbooksMap.has(f.id)) {
              workbooksMap.set(f.id, {
                url: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
                fileId: f.id,
                fileName: f.name,
                mimeType: f.mimeType,
                provider: 'google',
              });
            }
          });
        } else {
          const fid = extractDriveFileId(sourceUrl) ?? undefined;
          const key = fid || sourceUrl;
          if (!workbooksMap.has(key)) {
            workbooksMap.set(key, { url: sourceUrl, fileId: fid, provider: 'google' });
          }
        }
      }

      let workbooksToParse = Array.from(workbooksMap.values());
      if (onlyNewWorkbooks) {
        workbooksToParse = workbooksToParse.filter((wb) => {
          const hasLinkedExamDirectly = examControls.some(
            (ex) =>
              (wb.fileId && ex.driveFileId === wb.fileId) ||
              (wb.oneDriveItemId && ex.oneDriveItemId === wb.oneDriveItemId) ||
              (wb.oneDriveShareUrl && ex.oneDriveShareUrl === wb.oneDriveShareUrl) ||
              ex.sourceUrl === wb.url
          );
          if (hasLinkedExamDirectly) return false;
          const linkedCourses = courses.filter(
            (c) =>
              (wb.fileId && c.driveFileId === wb.fileId) ||
              (wb.oneDriveItemId && c.oneDriveItemId === wb.oneDriveItemId) ||
              (wb.oneDriveShareUrl && c.oneDriveShareUrl === wb.oneDriveShareUrl) ||
              c.sourceUrl === wb.url
          );
          if (linkedCourses.length === 0) return true;
          const hasAnyLinkedExam = linkedCourses.some((lc) =>
            examControls.some((ex) => examBelongsToCourse(ex, lc.courseId))
          );
          return !hasAnyLinkedExam;
        });
        if (workbooksToParse.length === 0) return;
      }

      if (workbooksToParse.length === 0) {
        if (!silentIfEmpty) {
          showToast('No exam spreadsheets found', 'info');
        }
        return;
      }

      const mergedCoursesMap = new Map(courses.map((c) => [c.courseId, c]));
      const mergedExamsMap = new Map(examControls.map((ex) => [ex.examId, ex]));
      const parsedCoursesBatch: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'>[] = [];
      const parsedExamsBatch: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'>[] = [];
      let lastNextVersion: number | null = null;

      for (const wb of workbooksToParse) {
        const isOd = wb.provider === 'onedrive' || isOneDriveUrl(wb.url);
        const odHints: OneDriveDownloadHints | undefined = isOd
          ? {
              shareUrl: wb.oneDriveShareUrl || wb.url,
              itemId: wb.oneDriveItemId,
              driveId: wb.oneDriveDriveId,
              downloadUrl: wb.downloadUrl,
              fileName: wb.fileName,
            }
          : undefined;
        const buffer = await downloadDriveWorkbookBuffer(
          isOd ? wb.oneDriveShareUrl || wb.url : wb.fileId || wb.url,
          wb.mimeType,
          driveAccessToken,
          odHints
        );
        const parsed = parseExamWorkbookBuffer(
          buffer,
          wb.url,
          isOd ? undefined : wb.fileId,
          wb.fileName,
          isOd
            ? {
                storageProvider: 'onedrive',
                downloadUrl: wb.downloadUrl,
                oneDriveShareUrl: wb.oneDriveShareUrl || wb.url,
                oneDriveItemId: wb.oneDriveItemId,
                oneDriveDriveId: wb.oneDriveDriveId,
              }
            : undefined
        );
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

          if (isDifferentSourceFile && existingCourse) {
            // Matched an existing course from another file: merge exams into it without overwriting its metadata
            return;
          }

          const targetCid = existingCourse ? existingCourse.courseId : c.courseId;
          const coursePayload: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'> = {
            ...c,
            courseId: targetCid,
            linkedBookIds: existingCourse?.linkedBookIds,
            linkedBookTitles: existingCourse?.linkedBookTitles,
            theme: existingCourse?.theme ?? { ...DEFAULT_COURSE_THEME },
          };
          parsedCoursesBatch.push(coursePayload);
          mergedCoursesMap.set(targetCid, {
            ...coursePayload,
            updatedBy: user.email!,
          });
        });

        const allKnownCourses = Array.from(mergedCoursesMap.values());
        parsed.exams.forEach((rawEx) => {
          const rawCourseIds = getExamCourseIdsList(rawEx);
          const resolvedCourseIds = Array.from(
            new Set(
              rawCourseIds.map((cid) => resolveCourseIdMatch(cid, allKnownCourses) || cid)
            )
          );
          const resolvedCid = resolvedCourseIds[0] || rawEx.courseId;
          let resolvedEid = rawEx.examId;
          const existingCollision = mergedExamsMap.get(resolvedEid);
          if (
            existingCollision &&
            !getExamCourseIdsList(existingCollision).some(
              (cid) => (resolveCourseIdMatch(cid, allKnownCourses) || cid) === resolvedCid
            )
          ) {
            const courseSlug = resolvedCid.replace(/^exam_course_/, '');
            const strippedEid = resolvedEid.replace(/^exam_/, '');
            resolvedEid = sanitizeDocId(`exam_${courseSlug}_${strippedEid}`);
          }
          const finalExam: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'> = {
            ...rawEx,
            examId: resolvedEid,
            courseId: resolvedCid,
            courseIds: resolvedCourseIds,
          };
          parsedExamsBatch.push(finalExam);
          mergedExamsMap.set(resolvedEid, { ...finalExam, updatedBy: user.email! });
        });
      }

      if (parsedCoursesBatch.length > 0 || parsedExamsBatch.length > 0) {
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

        lastNextVersion = await importParsedExamWorkbook(
          parsedCoursesBatch,
          parsedExamsBatch,
          user.email,
          user.uid,
          countsByCourse
        );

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
        void syncCourseExamCountsSafe(nextCoursesSorted, nextExamsSorted, user.email);
        onCatalogVersionBumped(lastNextVersion);
        showToast(
          `Synced ${workbooksToParse.length} Exam workbook(s)`,
          'success',
          `${parsedCoursesBatch.length} course(s) · ${parsedExamsBatch.length} exam(s)`
        );
      }
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearDriveToken();
      }
      if (!silentIfEmpty) {
        showToast('Exam sync failed', 'error', err instanceof Error ? err.message : undefined);
      }
    } finally {
      setSyncingFolderAll(false);
    }
  };

  // Auto-sync configured Exam Drive sources on load, tab focus, and every 30s for new workbooks
  useEffect(() => {
    if (loading || !user?.email || !user?.uid) return;
    if (boundExamUrls.length === 0) return;
    const scanKey = boundExamUrls.join('|');
    if (autoScannedFolderRef.current !== scanKey) {
      autoScannedFolderRef.current = scanKey;
      void handleSyncAllFromExamFolder(true, courses.length > 0);
    }

    const triggerCheck = () => {
      if (document.visibilityState === 'visible') {
        void handleSyncAllFromExamFolder(true, true);
      }
    };

    window.addEventListener('focus', triggerCheck);
    document.addEventListener('visibilitychange', triggerCheck);
    const intervalId = window.setInterval(triggerCheck, 30_000);

    return () => {
      window.removeEventListener('focus', triggerCheck);
      document.removeEventListener('visibilitychange', triggerCheck);
      window.clearInterval(intervalId);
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
        'Enter a Google Drive or Microsoft OneDrive Folder/File URL, Google Sheet URL, or upload a local .xlsx file.'
      );
      return;
    }
    const token = explicitToken ?? driveAccessToken;

    setScanningImport(true);
    setImportError(null);
    setDriveFolderFiles([]);
    setParsedResult(null);

    try {
      if (isOneDriveUrl(url)) {
        const files = await listDriveFolderFiles(url, token);
        const workbooks = files.filter(isCourseOrQbSpreadsheet);
        if (workbooks.length === 0) {
          setImportError('No .xlsx, .xls, or .csv files found at this OneDrive link.');
        } else if (workbooks.length === 1 && !isOneDriveFolderUrl(url)) {
          await handleSelectDriveWorkbook(workbooks[0]);
        } else {
          setDriveFolderFiles(workbooks);
        }
      } else if (extractDriveFolderId(url)) {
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
        setParsedResult(parsed);
      }
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearDriveToken();
      }
      setImportError(err instanceof Error ? err.message : 'Unable to scan cloud source.');
    } finally {
      setScanningImport(false);
    }
  };

  const handleSelectDriveWorkbook = async (file: DriveFileItem) => {
    setScanningImport(true);
    setImportError(null);
    try {
      const isOd =
        file.provider === 'onedrive' ||
        isOneDriveUrl(file.oneDriveShareUrl || file.webViewLink || '');
      const shareUrl = isOd
        ? file.oneDriveShareUrl || file.webViewLink || file.downloadUrl || ''
        : file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`;
      const odHints: OneDriveDownloadHints | undefined = isOd
        ? {
            shareUrl,
            itemId: file.oneDriveItemId || file.id,
            driveId: file.oneDriveDriveId,
            downloadUrl: file.downloadUrl,
            fileName: file.name,
          }
        : undefined;
      const buffer = await downloadDriveWorkbookBuffer(
        isOd ? shareUrl || file.id : file.id,
        file.mimeType,
        driveAccessToken,
        odHints
      );
      const parsed = parseExamWorkbookBuffer(
        buffer,
        shareUrl,
        isOd ? undefined : file.id,
        file.name,
        isOd
          ? {
              storageProvider: 'onedrive',
              downloadUrl: file.downloadUrl,
              oneDriveShareUrl: shareUrl || undefined,
              oneDriveItemId: file.oneDriveItemId || file.id,
              oneDriveDriveId: file.oneDriveDriveId,
            }
          : undefined
      );
      setParsedResult(parsed);
    } catch (err) {
      if (err instanceof DriveAuthError) {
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
        trimmedInput && !extractDriveFolderId(trimmedInput) && !isOneDriveFolderUrl(trimmedInput)
          ? trimmedInput
          : '';
      const isOdFallback = Boolean(fallbackUrl && isOneDriveUrl(fallbackUrl));
      const parsed = parseExamWorkbookBuffer(
        buffer,
        fallbackUrl,
        fallbackUrl && !isOdFallback ? (extractDriveFileId(fallbackUrl) ?? undefined) : undefined,
        file.name,
        isOdFallback
          ? {
              storageProvider: 'onedrive',
              oneDriveShareUrl: fallbackUrl,
            }
          : undefined
      );
      setParsedResult(parsed);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Could not parse Excel/CSV file.');
    }
  };

  const handleCommitImportedWorkbook = async () => {
    if (!parsedResult || !user?.email || !user?.uid) return;
    setImportingToFirestore(true);
    try {
      // Merge locally first so matched CourseIDs attach exams to existing courses without overwriting other files
      const courseMap = new Map(courses.map((c) => [c.courseId, c]));
      const coursesToWrite: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'>[] = [];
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

        if (isDifferentSourceFile && existingCourse) {
          return;
        }

        const targetCid = existingCourse ? existingCourse.courseId : c.courseId;
        const coursePayload: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'> = {
          ...c,
          courseId: targetCid,
          linkedBookIds: existingCourse?.linkedBookIds,
          linkedBookTitles: existingCourse?.linkedBookTitles,
          theme: existingCourse?.theme ?? { ...DEFAULT_COURSE_THEME },
        };
        coursesToWrite.push(coursePayload);
        courseMap.set(targetCid, {
          ...coursePayload,
          updatedBy: user.email!,
        });
      });

      const allCoursesSnapshot = Array.from(courseMap.values());
      const examMap = new Map(examControls.map((ex) => [ex.examId, ex]));
      const examsToWrite: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'>[] = [];
      parsedResult.exams.forEach((rawEx) => {
        const rawCourseIds = getExamCourseIdsList(rawEx);
        const resolvedCourseIds = Array.from(
          new Set(
            rawCourseIds.map((cid) => resolveCourseIdMatch(cid, allCoursesSnapshot) || cid)
          )
        );
        const resolvedCid = resolvedCourseIds[0] || rawEx.courseId;
        const finalExam: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'> = {
          ...rawEx,
          courseId: resolvedCid,
          courseIds: resolvedCourseIds,
        };
        examsToWrite.push(finalExam);
        examMap.set(finalExam.examId, { ...finalExam, updatedBy: user.email! });
      });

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

      const nextVersion = await importParsedExamWorkbook(
        coursesToWrite,
        examsToWrite,
        user.email,
        user.uid,
        countsByCourse
      );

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

    return (
      <div className="overflow-x-auto">
        <table className={EXCEL_TABLE}>
          <thead>
            <tr className={EXCEL_THEAD_ROW}>
              <th className={EXCEL_TH_INDEX}>#</th>
              <th className={EXCEL_TH}>Exam</th>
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

              return [
                <tr key={item.examId} className={EXCEL_TR}>
                  <td className={EXCEL_TD_INDEX}>{item.serialNumber}</td>
                  <td className={EXCEL_TD}>
                    <button
                      type="button"
                      onClick={() => setAnalyticsTarget({ kind: 'exam', exam: item })}
                      className="min-w-0 text-left font-medium text-zinc-900 hover:text-indigo-600 dark:text-zinc-100 dark:hover:text-indigo-400"
                    >
                      <span className="block truncate">
                        {item.title}
                        {(item.courseIds?.length ?? 0) > 1 && (
                          <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 tabular-nums dark:bg-indigo-950/60 dark:text-indigo-300">
                            {item.courseIds!.length} courses
                          </span>
                        )}
                      </span>
                      {(item.syllabus || item.examId) && (
                        <span className="block truncate text-[11px] font-normal text-zinc-500 dark:text-zinc-400">
                          {item.syllabus || item.examId}
                        </span>
                      )}
                      {item.instruction && (
                        <span className="block truncate text-[10px] font-normal text-indigo-600 dark:text-indigo-400">
                          {item.instruction}
                        </span>
                      )}
                    </button>
                  </td>
                  <td
                    className={`${EXCEL_TD} text-[11px] text-zinc-700 tabular-nums whitespace-nowrap dark:text-zinc-300`}
                  >
                    {item.runningDate || item.examDate || '—'}
                    {item.startTime && item.endTime ? (
                      <span className="ml-1 text-zinc-400 dark:text-zinc-500">
                        ({item.startTime}–{item.endTime})
                      </span>
                    ) : null}
                  </td>
                  <td
                    className={`${EXCEL_TD} text-[11px] text-zinc-700 tabular-nums whitespace-nowrap dark:text-zinc-300`}
                  >
                    {item.durationMinutes ?? 30}m
                  </td>
                  <td
                    className={`${EXCEL_TD} text-[11px] text-zinc-700 tabular-nums whitespace-nowrap dark:text-zinc-300`}
                  >
                    +{item.marksPerQuestion ?? 1} / -{item.negativeMark ?? 0}
                  </td>
                  <td
                    className={`${EXCEL_TD} text-[11px] text-zinc-600 tabular-nums whitespace-nowrap dark:text-zinc-400`}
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
                    <td colSpan={9} className="px-3.5 py-2.5">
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
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                              RunningDate
                            </label>
                            <input
                              type="date"
                              value={inlineDraft.runningDate}
                              onChange={(e) =>
                                setInlineDraft((d) => ({
                                  ...d,
                                  runningDate: e.target.value,
                                  markArchive: false,
                                }))
                              }
                              className="mt-1 h-7 w-full rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            />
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
                                {resolveExamStatusByDate(
                                  inlineDraft.markArchive ? 'Archive' : 'Upcoming',
                                  inlineDraft.runningDate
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
            <button
              type="button"
              onClick={() => {
                downloadExamSingleSheetCsvTemplate();
                showToast('Exam CSV template downloaded', 'success');
              }}
              data-tip="Download .csv Template"
              aria-label="Download .csv Template"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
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
          <span>Exam Google Drive / OneDrive source URL not configured.</span>
        </div>
      )}

      {coursesMissingSourceUrl.length > 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-900 dark:border-red-900/50 dark:bg-red-950/35 dark:text-red-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-400" />
          <span>{coursesMissingSourceUrl.length} exam course(s) missing source URL.</span>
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

      {/* Grouped Hierarchy: Course -> Subject -> Excel Exam Table */}
      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="h-28 animate-pulse rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
            />
          ))}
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
        <div className="space-y-3.5">
          {courses.map((course) => {
            const totalCourseExamsCount = examControls.filter((e) =>
              examBelongsToCourse(e, course.courseId)
            ).length;
            const courseExams = filteredExams.filter((e) =>
              examBelongsToCourse(e, course.courseId)
            );
            const isCollapsed = collapsedCourses.has(course.courseId);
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
                    <button
                      type="button"
                      onClick={() => toggleCourseCollapse(course.courseId)}
                      data-tip={isCollapsed ? 'Expand Course' : 'Collapse Course'}
                      className="rounded p-1 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                      aria-label={isCollapsed ? 'Expand course' : 'Collapse course'}
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </button>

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
                      onClick={() => handleToggleDefaultEnrolled(course)}
                      data-tip={course.defaultEnrolled ? 'Auto-Enroll Enabled' : 'Manual Enroll'}
                      aria-label={course.defaultEnrolled ? 'Switch to Manual Enroll' : 'Enable Auto-Enroll'}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded border ${
                        course.defaultEnrolled
                          ? 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300'
                          : 'border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800'
                      }`}
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                    </button>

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
                      data-tip="Edit Course"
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

                {/* Expanded Course Body */}
                {!isCollapsed && (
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
                      <div className="px-4 py-5 text-center text-xs text-zinc-500 dark:text-zinc-400">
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
                )}
              </section>
            );
          })}

          {orphanExams.length > 0 && (
            <section className={EXCEL_TABLE_WRAPPER}>
              <div className="border-b border-zinc-200 bg-zinc-100/80 px-3.5 py-2 dark:border-zinc-800 dark:bg-zinc-950/70">
                <h3 className="font-display text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Unlinked Exams ({orphanExams.length})
                </h3>
              </div>
              {renderExamTable(orphanExams)}
            </section>
          )}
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
                1. Scan Google Drive / Microsoft OneDrive Folder or Spreadsheet URL
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="url"
                  value={importSourceUrl}
                  onChange={(e) => setImportSourceUrl(e.target.value)}
                  placeholder="https://drive.google.com/... or https://1drv.ms/..."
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
                2. Or Upload Local .xlsx / .xls / .csv File (Multi-Sheet or Single-Sheet)
              </label>
              <label className="mt-2 inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800">
                <Upload className="h-3.5 w-3.5" />
                Choose Workbook File
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,.tsv"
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
                    Warning: Local files have no cloud URL. Paste the Google Drive / OneDrive URL in step 1 (or edit the course later) so app users can download the exam questions.
                  </p>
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

      {/* Course Modal */}
      {courseModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveCourse}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-zinc-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {editingCourseId ? 'Edit Exam Course Group' : 'Add Exam Course Group'}
              </h3>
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

            <div className="mt-3.5 space-y-3">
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
                  Excel / Google Sheet Source URL
                </label>
                <input
                  type="url"
                  value={courseForm.sourceUrl}
                  onChange={(e) => setCourseForm({ ...courseForm, sourceUrl: e.target.value })}
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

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
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={courseForm.defaultEnrolled}
                    onChange={(e) =>
                      setCourseForm({ ...courseForm, defaultEnrolled: e.target.checked })
                    }
                    className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 dark:border-zinc-700 dark:bg-zinc-950"
                  />
                  Default Enrolled
                </label>
              </div>
            </div>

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
                {savingCourse ? 'Saving...' : 'Save Course'}
              </button>
            </div>
          </form>
        </div>
      )}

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
                        setControlForm({ ...controlForm, status: 'Archive' });
                      } else {
                        const autoFromDate = resolveExamStatusByDate(chosen, controlForm.runningDate);
                        setControlForm({ ...controlForm, status: autoFromDate });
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

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    RunningDate (YYYY-MM-DD)
                  </label>
                  <input
                    type="date"
                    value={controlForm.runningDate}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      const nextStatus = resolveExamStatusByDate(
                        controlForm.status === 'Archive' ? undefined : controlForm.status,
                        nextDate
                      );
                      setControlForm({
                        ...controlForm,
                        runningDate: nextDate,
                        examDate: nextDate,
                        status: nextStatus,
                      });
                    }}
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 tabular-nums focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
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

      {/* Delete Confirmations */}
      <ConfirmDialog
        open={Boolean(deletingCourse)}
        title="Delete exam course group?"
        description={`Remove "${deletingCourse?.title}" (${deletingCourse?.courseId}) from examCourseCatalog?`}
        confirmLabel="Delete Course"
        loading={Boolean(deletingCourse && busyId === deletingCourse.courseId)}
        onConfirm={handleConfirmDeleteCourse}
        onCancel={() => setDeletingCourse(null)}
      />

      <ExamAnalyticsDrawer
        target={analyticsTarget}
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
