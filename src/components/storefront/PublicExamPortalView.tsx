import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  FileText,
  GraduationCap,
  HelpCircle,
  LayoutDashboard,
  List,
  LogIn,
  LogOut,
  MinusCircle,
  Moon,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Share2,
  Store,
  Sun,
  Trophy,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useToast } from '../../contexts/ToastContext';
import {
  downloadDriveWorkbookBuffer,
  DriveAuthError,
  parseExamQuestionsFromRows,
  parseExamWorkbookBuffer,
  resolveCourseIdMatch,
} from '../../services/driveService';
import {
  fetchExamControls,
  fetchExamCourseCatalog,
  fetchExamLeaderboard,
  fetchWebExamSnapshot,
  saveWebExamSnapshot,
  submitWebExamAttempt,
} from '../../services/memorizerService';
import type {
  ExamControlItem,
  ExamCourseCatalogItem,
  ExamLeaderboardEntry,
  ExamStatus,
  ParsedExamQuestion,
} from '../../types/memorizer';
import { formatDuration } from '../../utils/firestore';
import { StatusBadge, examStatusToTone } from '../StatusBadge';

interface PublicExamPortalViewProps {
  initialExamId?: string | null;
  initialCourseId?: string | null;
  isAdmin?: boolean;
  onOpenAdminPanel?: () => void;
  onOpenStorefront?: () => void;
  onNavigateUrl?: (examId: string | null, courseId: string | null) => void;
}

type ExamStage = 'lobby' | 'running' | 'submitted';
type ReviewFilter = 'all' | 'correct' | 'wrong' | 'skipped';
type ResultTab = 'review' | 'leaderboard';
type RunnerMode = 'single' | 'all';

interface SavedWebExamSession {
  answers: Record<string, number>;
  startedAtMs: number;
  endsAtMs: number | null;
  stage: 'running' | 'submitted';
  finishedAtMs?: number;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;
const PASS_PERCENTAGE = 40;

function resolveCorrectIndex(ansRaw: string, optionsCount: number): number {
  const clean = ansRaw.trim().toUpperCase();
  if (!clean) return -1;
  const letterIdx = OPTION_LETTERS.indexOf(clean as (typeof OPTION_LETTERS)[number]);
  if (letterIdx >= 0 && letterIdx < optionsCount) return letterIdx;
  const num = Number(clean);
  if (Number.isInteger(num) && num >= 1 && num <= optionsCount) return num - 1;
  return -1;
}

function getStorageKey(examId: string): string {
  return `memorizer_web_exam_v1_${examId}`;
}

function readSavedSession(examId: string): SavedWebExamSession | null {
  try {
    const raw = window.localStorage.getItem(getStorageKey(examId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedWebExamSession>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      answers: parsed.answers && typeof parsed.answers === 'object' ? parsed.answers : {},
      startedAtMs: typeof parsed.startedAtMs === 'number' ? parsed.startedAtMs : Date.now(),
      endsAtMs: typeof parsed.endsAtMs === 'number' ? parsed.endsAtMs : null,
      stage: parsed.stage === 'submitted' ? 'submitted' : 'running',
      finishedAtMs: typeof parsed.finishedAtMs === 'number' ? parsed.finishedAtMs : undefined,
    };
  } catch {
    return null;
  }
}

function writeSavedSession(examId: string, session: SavedWebExamSession | null) {
  try {
    if (!session) {
      window.localStorage.removeItem(getStorageKey(examId));
    } else {
      window.localStorage.setItem(getStorageKey(examId), JSON.stringify(session));
    }
  } catch {
    // Ignore storage errors
  }
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatMarks(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '');
}

function buildExamShareUrl(examId: string): string {
  if (typeof window === 'undefined') return `/?exam=${encodeURIComponent(examId)}`;
  return `${window.location.origin}/?exam=${encodeURIComponent(examId)}`;
}

function buildCourseShareUrl(courseId: string): string {
  if (typeof window === 'undefined') return `/?examCourse=${encodeURIComponent(courseId)}`;
  return `${window.location.origin}/?examCourse=${encodeURIComponent(courseId)}`;
}

export function PublicExamPortalView({
  initialExamId = null,
  initialCourseId = null,
  isAdmin = false,
  onOpenAdminPanel,
  onOpenStorefront,
  onNavigateUrl,
}: PublicExamPortalViewProps) {
  const {
    user,
    driveAccessToken,
    clearDriveToken,
    reconnectGoogleDrive,
    reconnectingDrive,
    signInBasicWithGoogle,
    signOutUser,
  } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [courses, setCourses] = useState<ExamCourseCatalogItem[]>([]);
  const [exams, setExams] = useState<ExamControlItem[]>([]);

  const [selectedCourseId, setSelectedCourseId] = useState<string>(initialCourseId || 'all');
  const [statusFilter, setStatusFilter] = useState<ExamStatus | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [activeExamId, setActiveExamId] = useState<string | null>(initialExamId);
  const [examStage, setExamStage] = useState<ExamStage>('lobby');
  const [questionsLoading, setQuestionsLoading] = useState(false);
  const [questionsError, setQuestionsError] = useState<string | null>(null);
  const [questions, setQuestions] = useState<ParsedExamQuestion[]>([]);

  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [currentQuestionIdx, setCurrentQuestionIdx] = useState(0);
  const [runnerMode, setRunnerMode] = useState<RunnerMode>('single');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [startedAtMs, setStartedAtMs] = useState<number | null>(null);
  const [endsAtMs, setEndsAtMs] = useState<number | null>(null);
  const [finishedAtMs, setFinishedAtMs] = useState<number | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);

  const [resultTab, setResultTab] = useState<ResultTab>('review');
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('all');
  const [savingResult, setSavingResult] = useState(false);
  const [savedResultInfo, setSavedResultInfo] = useState<{
    saved: boolean;
    isNewBest?: boolean;
    leaderboardUpdated?: boolean;
    error?: string;
  } | null>(null);
  const [signingInStudent, setSigningInStudent] = useState(false);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [leaderboardEntries, setLeaderboardEntries] = useState<ExamLeaderboardEntry[]>([]);

  const autoSubmittedExamRef = useRef<string | null>(null);
  const loadedExamRef = useRef<string | null>(null);
  const lastSubmittedAttemptUserRef = useRef<string | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [fetchedCourses, fetchedExams] = await Promise.all([
        fetchExamCourseCatalog(),
        fetchExamControls(),
      ]);
      setCourses(fetchedCourses);
      setExams(fetchedExams);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'পরীক্ষার তালিকা লোড করা যায়নি। আবার চেষ্টা করুন।'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  const visibleCourses = useMemo(
    () =>
      courses
        .filter((c) => c.isPublished || isAdmin)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)),
    [courses, isAdmin]
  );

  const visibleCourseMap = useMemo(() => {
    const map = new Map<string, ExamCourseCatalogItem>();
    courses.forEach((c) => map.set(c.courseId, c));
    return map;
  }, [courses]);

  const visibleExams = useMemo(() => {
    return exams
      .filter((e) => {
        if (isAdmin) return true;
        if (!e.isPublished) return false;
        const course = visibleCourseMap.get(e.courseId);
        if (course && !course.isPublished) return false;
        return true;
      })
      .sort((a, b) => {
        const statusRank: Record<ExamStatus, number> = { Running: 0, Upcoming: 1, Archive: 2 };
        return (
          statusRank[a.status] - statusRank[b.status] ||
          (b.runningDate || '').localeCompare(a.runningDate || '') ||
          a.serialNumber - b.serialNumber
        );
      });
  }, [exams, isAdmin, visibleCourseMap]);

  const activeExam = useMemo(() => {
    if (!activeExamId) return null;
    return (
      exams.find((e) => e.examId === activeExamId) ??
      exams.find((e) => e.examId.toLowerCase() === activeExamId.toLowerCase()) ??
      null
    );
  }, [activeExamId, exams]);

  const activeCourse = useMemo(() => {
    if (!activeExam) return null;
    const direct = visibleCourseMap.get(activeExam.courseId);
    if (direct) return direct;
    const matchedId = resolveCourseIdMatch(activeExam.courseId, courses);
    return matchedId ? visibleCourseMap.get(matchedId) ?? null : null;
  }, [activeExam, courses, visibleCourseMap]);

  const activeExamIsBlocked = useMemo(() => {
    if (!activeExam || isAdmin) return false;
    if (!activeExam.isPublished) return true;
    if (activeCourse && !activeCourse.isPublished) return true;
    return false;
  }, [activeCourse, activeExam, isAdmin]);

  const filteredExams = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleExams.filter((ex) => {
      if (selectedCourseId !== 'all') {
        const cids = ex.courseIds?.length ? ex.courseIds : [ex.courseId];
        const targetCourse = visibleCourseMap.get(selectedCourseId);
        const matchesCourse = cids.some(
          (raw) =>
            raw === selectedCourseId ||
            (targetCourse && resolveCourseIdMatch(raw, [targetCourse]) === selectedCourseId)
        );
        if (!matchesCourse) return false;
      }
      if (statusFilter !== 'all' && ex.status !== statusFilter) return false;
      if (q) {
        const courseTitle = visibleCourseMap.get(ex.courseId)?.title ?? '';
        const haystack = [ex.title, ex.subject, ex.syllabus, courseTitle, ex.examId]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [visibleExams, selectedCourseId, statusFilter, searchQuery, visibleCourseMap]);

  const statusCounts = useMemo(() => {
    const base = visibleExams.filter((ex) => {
      if (selectedCourseId === 'all') return true;
      const cids = ex.courseIds?.length ? ex.courseIds : [ex.courseId];
      const targetCourse = visibleCourseMap.get(selectedCourseId);
      return cids.some(
        (raw) =>
          raw === selectedCourseId ||
          (targetCourse && resolveCourseIdMatch(raw, [targetCourse]) === selectedCourseId)
      );
    });
    return {
      all: base.length,
      Running: base.filter((e) => e.status === 'Running').length,
      Upcoming: base.filter((e) => e.status === 'Upcoming').length,
      Archive: base.filter((e) => e.status === 'Archive').length,
    };
  }, [selectedCourseId, visibleCourseMap, visibleExams]);

  const handleCopyLink = useCallback(
    async (url: string, key: string, label: string) => {
      try {
        await navigator.clipboard.writeText(url);
        setCopiedId(key);
        showToast(`${label} কপি হয়েছে`, 'success');
        window.setTimeout(() => {
          setCopiedId((prev) => (prev === key ? null : prev));
        }, 1800);
      } catch {
        showToast('লিংক কপি করা যায়নি', 'error');
      }
    },
    [showToast]
  );

  const loadQuestionsForExam = useCallback(
    async (
      exam: ExamControlItem,
      course: ExamCourseCatalogItem | null,
      overrideDriveToken?: string | null
    ) => {
      const fileRef =
        exam.driveFileId ||
        exam.sourceUrl?.trim() ||
        course?.driveFileId ||
        course?.sourceUrl?.trim();

      const activeToken =
        overrideDriveToken !== undefined
          ? overrideDriveToken
          : isAdmin
          ? driveAccessToken
          : null;

      setQuestionsLoading(true);
      setQuestionsError(null);

      const loadFromDrive = async (): Promise<ParsedExamQuestion[] | null> => {
        if (!fileRef) return null;
        const buffer = await downloadDriveWorkbookBuffer(fileRef, undefined, activeToken);
        const parsed = parseExamWorkbookBuffer(
          buffer,
          exam.sourceUrl || course?.sourceUrl || '',
          exam.driveFileId || course?.driveFileId || '',
          exam.fileName || course?.fileName || ''
        );

        let resolved = parsed.questionsByExamId[exam.examId] ?? [];

        if (resolved.length === 0) {
          const matchedParsedExam =
            parsed.exams.find(
              (pe) =>
                pe.serialNumber === exam.serialNumber &&
                pe.title.trim().toLowerCase() === exam.title.trim().toLowerCase()
            ) ??
            parsed.exams.find(
              (pe) => pe.title.trim().toLowerCase() === exam.title.trim().toLowerCase()
            ) ??
            parsed.exams.find((pe) => pe.serialNumber === exam.serialNumber);
          if (matchedParsedExam) {
            resolved = parsed.questionsByExamId[matchedParsedExam.examId] ?? [];
          }
        }

        if (resolved.length === 0 && exam.sheetName) {
          const wb = XLSX.read(buffer, { type: 'array' });
          const exactTab = wb.SheetNames.find(
            (n) => n.trim().toLowerCase() === exam.sheetName!.trim().toLowerCase()
          );
          if (exactTab) {
            const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[exactTab], {
              defval: '',
            });
            resolved = parseExamQuestionsFromRows(rows);
          }
        }

        return resolved;
      };

      try {
        // 1) For non-admin visitors (or when admin has no active Drive token),
        // load instantly from Firestore snapshot first (works on every host with zero 404/CORS issues).
        if (!activeToken) {
          const cached = await fetchWebExamSnapshot(exam.examId);
          if (cached && cached.length > 0) {
            setQuestions(cached);
            setQuestionsLoading(false);
            return;
          }
        }

        // 2) Try Drive (with admin OAuth token when available, or public export fallback)
        if (!fileRef) {
          const cached = await fetchWebExamSnapshot(exam.examId);
          if (cached && cached.length > 0) {
            setQuestions(cached);
          } else {
            setQuestions([]);
            setQuestionsError('এই পরীক্ষার প্রশ্ন ফাইলটি এখনো যুক্ত করা হয়নি।');
          }
          return;
        }

        try {
          const fromDrive = await loadFromDrive();
          if (fromDrive && fromDrive.length > 0) {
            setQuestions(fromDrive);
            // Automatically publish/refresh snapshot in Firestore when admin loads from Drive
            if (isAdmin) {
              void saveWebExamSnapshot(exam.examId, fromDrive);
            }
            return;
          }
        } catch (driveErr) {
          if (driveErr instanceof DriveAuthError && driveErr.tokenExpired && isAdmin) {
            clearDriveToken();
          }
          // 3) If live Drive failed (e.g. 404 proxy or private file), fall back to Firestore snapshot
          const fallbackCached = await fetchWebExamSnapshot(exam.examId);
          if (fallbackCached && fallbackCached.length > 0) {
            setQuestions(fallbackCached);
            return;
          }
          throw driveErr;
        }

        // Drive returned 0 matching rows; check snapshot as final fallback
        const fallbackCached = await fetchWebExamSnapshot(exam.examId);
        if (fallbackCached && fallbackCached.length > 0) {
          setQuestions(fallbackCached);
          return;
        }

        setQuestions([]);
        setQuestionsError('এই পরীক্ষার জন্য কোনো প্রশ্ন পাওয়া যায়নি।');
      } catch (err) {
        setQuestions([]);
        setQuestionsError(
          err instanceof Error
            ? isAdmin
              ? `প্রশ্ন লোড করা যায়নি (${err.message})। নিচের বাটন থেকে Google Drive সংযুক্ত করে লোড করলে প্রশ্নগুলো সবার জন্য ওয়েবসাইটে সেভ হয়ে যাবে।`
              : 'এই পরীক্ষার প্রশ্ন এখনো ওয়েবসাইটে প্রস্তুত হয়নি। অনুগ্রহ করে অ্যাডমিনকে Sync করতে বলুন অথবা পরে আবার চেষ্টা করুন।'
            : 'প্রশ্ন লোড করা যায়নি। পরে আবার চেষ্টা করুন।'
        );
      } finally {
        setQuestionsLoading(false);
      }
    },
    [clearDriveToken, driveAccessToken, isAdmin]
  );

  // Sync activeExamId when prop changes or initial exam loads
  useEffect(() => {
    if (!activeExam || activeExamIsBlocked) return;
    if (loadedExamRef.current === activeExam.examId) return;
    loadedExamRef.current = activeExam.examId;

    const saved = readSavedSession(activeExam.examId);
    setAnswers(saved?.answers ?? {});
    setStartedAtMs(saved?.startedAtMs ?? null);
    setEndsAtMs(saved?.endsAtMs ?? null);
    setFinishedAtMs(saved?.finishedAtMs ?? null);
    setCurrentQuestionIdx(0);
    setResultTab('review');
    setReviewFilter('all');
    setSavedResultInfo(null);
    setLeaderboardEntries([]);
    setLeaderboardError(null);
    lastSubmittedAttemptUserRef.current = null;
    autoSubmittedExamRef.current = null;
    setExamStage(saved?.stage === 'submitted' ? 'submitted' : 'lobby');

    loadQuestionsForExam(activeExam, activeCourse);
  }, [activeCourse, activeExam, activeExamIsBlocked, loadQuestionsForExam]);

  const openExam = useCallback(
    (examId: string) => {
      loadedExamRef.current = null;
      setActiveExamId(examId);
      setQuestions([]);
      setQuestionsError(null);
      setExamStage('lobby');
      setConfirmSubmitOpen(false);
      onNavigateUrl?.(examId, null);
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [onNavigateUrl]
  );

  const backToPortal = useCallback(() => {
    loadedExamRef.current = null;
    setActiveExamId(null);
    setQuestions([]);
    setQuestionsError(null);
    setExamStage('lobby');
    setConfirmSubmitOpen(false);
    setRemainingSeconds(null);
    onNavigateUrl?.(null, selectedCourseId === 'all' ? null : selectedCourseId);
  }, [onNavigateUrl, selectedCourseId]);

  const selectCourse = useCallback(
    (courseId: string) => {
      setSelectedCourseId(courseId);
      onNavigateUrl?.(null, courseId === 'all' ? null : courseId);
    },
    [onNavigateUrl]
  );

  // Saved progress info for lobby resume button
  const savedLobbySession = useMemo(() => {
    if (!activeExam) return null;
    const saved = readSavedSession(activeExam.examId);
    if (!saved) return null;
    const answeredCount = Object.keys(saved.answers).length;
    if (saved.stage === 'running' && answeredCount > 0) return { type: 'resume' as const, answeredCount };
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeExam, examStage]);

  // Compute marksheet stats
  const marksheet = useMemo(() => {
    if (!activeExam || questions.length === 0) return null;
    const pos = activeExam.marksPerQuestion ?? 1;
    const neg = activeExam.negativeMark ?? 0;
    const defaultSubject = activeExam.subject?.trim() || 'সাধারণ';

    let correct = 0;
    let wrong = 0;
    let skipped = 0;

    const subjectMap = new Map<
      string,
      {
        subject: string;
        total: number;
        correct: number;
        wrong: number;
        skipped: number;
        obtained: number;
        maxMarks: number;
      }
    >();

    questions.forEach((q) => {
      const subj = q.subject?.trim() || defaultSubject;
      const entry = subjectMap.get(subj) ?? {
        subject: subj,
        total: 0,
        correct: 0,
        wrong: 0,
        skipped: 0,
        obtained: 0,
        maxMarks: 0,
      };
      entry.total += 1;
      entry.maxMarks += pos;

      const selectedIdx = answers[q.id];
      const correctIdx = resolveCorrectIndex(q.ans, q.options.length);

      if (selectedIdx === undefined) {
        skipped += 1;
        entry.skipped += 1;
      } else if (selectedIdx === correctIdx) {
        correct += 1;
        entry.correct += 1;
        entry.obtained += pos;
      } else {
        wrong += 1;
        entry.wrong += 1;
        entry.obtained -= neg;
      }
      subjectMap.set(subj, entry);
    });

    const totalMarks = questions.length * pos;
    const obtainedMarks = correct * pos - wrong * neg;
    const negativeDeducted = wrong * neg;
    const answered = correct + wrong;
    const accuracyPercent = answered > 0 ? Math.round((correct / answered) * 100) : 0;
    const scorePercent = totalMarks > 0 ? Math.max(0, (obtainedMarks / totalMarks) * 100) : 0;
    const passed = scorePercent >= PASS_PERCENTAGE;
    const durationSecondsUsed =
      startedAtMs && finishedAtMs
        ? Math.max(1, Math.round((finishedAtMs - startedAtMs) / 1000))
        : 0;

    return {
      pos,
      neg,
      totalQuestions: questions.length,
      answered,
      correct,
      wrong,
      skipped,
      totalMarks,
      obtainedMarks,
      negativeDeducted,
      accuracyPercent,
      scorePercent,
      passed,
      durationSecondsUsed,
      subjects: Array.from(subjectMap.values()),
    };
  }, [activeExam, answers, finishedAtMs, questions, startedAtMs]);

  const loadLeaderboard = useCallback(async (examId: string) => {
    setLeaderboardLoading(true);
    setLeaderboardError(null);
    try {
      const entries = await fetchExamLeaderboard(examId);
      setLeaderboardEntries(entries);
    } catch (err) {
      setLeaderboardError(
        err instanceof Error ? err.message : 'লিডারবোর্ড লোড করা যায়নি।'
      );
    } finally {
      setLeaderboardLoading(false);
    }
  }, []);

  const persistAttemptForUser = useCallback(
    async (targetUser: { uid: string; displayName: string | null; email: string | null }) => {
      if (!activeExam || !marksheet) return;
      const attemptKey = `${targetUser.uid}_${activeExam.examId}_${finishedAtMs ?? 0}`;
      if (lastSubmittedAttemptUserRef.current === attemptKey) return;
      lastSubmittedAttemptUserRef.current = attemptKey;

      setSavingResult(true);
      try {
        const result = await submitWebExamAttempt({
          userId: targetUser.uid,
          participantName:
            targetUser.displayName?.trim() ||
            targetUser.email?.split('@')[0] ||
            'Student',
          exam: activeExam,
          obtainedMarks: marksheet.obtainedMarks,
          totalMarks: marksheet.totalMarks,
          correctCount: marksheet.correct,
          wrongCount: marksheet.wrong,
          skippedCount: marksheet.skipped,
          durationSecondsUsed: marksheet.durationSecondsUsed,
          passed: marksheet.passed,
        });
        setSavedResultInfo({
          saved: true,
          isNewBest: result.isNewBest,
          leaderboardUpdated: result.leaderboardUpdated,
        });
        if (result.leaderboardUpdated) {
          showToast('ফলাফল ও লিডারবোর্ডে সংরক্ষিত হয়েছে', 'success');
        } else {
          showToast('ফলাফল সংরক্ষিত হয়েছে (আগের সেরা স্কোর অক্ষুণ্ণ আছে)', 'info');
        }
        loadLeaderboard(activeExam.examId);
      } catch (err) {
        lastSubmittedAttemptUserRef.current = null;
        setSavedResultInfo({
          saved: false,
          error: err instanceof Error ? err.message : 'ফলাফল সংরক্ষণ করা যায়নি।',
        });
      } finally {
        setSavingResult(false);
      }
    },
    [activeExam, finishedAtMs, loadLeaderboard, marksheet, showToast]
  );

  const finalizeSubmit = useCallback(() => {
    if (!activeExam) return;
    const now = Date.now();
    setConfirmSubmitOpen(false);
    setFinishedAtMs(now);
    setRemainingSeconds(null);
    setExamStage('submitted');
    setResultTab('review');
    setReviewFilter('all');

    const start = startedAtMs ?? now;
    writeSavedSession(activeExam.examId, {
      answers,
      startedAtMs: start,
      endsAtMs,
      stage: 'submitted',
      finishedAtMs: now,
    });

    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [activeExam, answers, endsAtMs, startedAtMs]);

  // Auto-save result once submitted and user is signed in
  useEffect(() => {
    if (examStage !== 'submitted' || !user || !activeExam || !marksheet) return;
    if (savedResultInfo?.saved) return;
    persistAttemptForUser(user);
  }, [activeExam, examStage, marksheet, persistAttemptForUser, savedResultInfo?.saved, user]);

  // Load leaderboard when user switches to leaderboard tab while signed in
  useEffect(() => {
    if (examStage === 'submitted' && resultTab === 'leaderboard' && user && activeExam) {
      loadLeaderboard(activeExam.examId);
    }
  }, [activeExam, examStage, loadLeaderboard, resultTab, user]);

  // Countdown timer loop
  useEffect(() => {
    if (examStage !== 'running' || !endsAtMs || !activeExam) {
      setRemainingSeconds(null);
      return;
    }

    const tick = () => {
      const diffSec = Math.max(0, Math.ceil((endsAtMs - Date.now()) / 1000));
      setRemainingSeconds(diffSec);
      if (diffSec === 0 && autoSubmittedExamRef.current !== activeExam.examId) {
        autoSubmittedExamRef.current = activeExam.examId;
        showToast('সময় শেষ! আপনার পরীক্ষা স্বয়ংক্রিয়ভাবে জমা নেওয়া হয়েছে।', 'info');
        finalizeSubmit();
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [activeExam, endsAtMs, examStage, finalizeSubmit, showToast]);

  const handleStartExam = (fresh = false) => {
    if (!activeExam || questions.length === 0) return;
    const saved = fresh ? null : readSavedSession(activeExam.examId);
    const now = Date.now();
    const durationMin = activeExam.durationMinutes && activeExam.durationMinutes > 0 ? activeExam.durationMinutes : 0;

    if (saved && saved.stage === 'running') {
      setAnswers(saved.answers);
      setStartedAtMs(saved.startedAtMs);
      setEndsAtMs(saved.endsAtMs);
      setFinishedAtMs(null);
    } else {
      const nextEnds = durationMin > 0 ? now + durationMin * 60 * 1000 : null;
      setAnswers({});
      setStartedAtMs(now);
      setEndsAtMs(nextEnds);
      setFinishedAtMs(null);
      setSavedResultInfo(null);
      lastSubmittedAttemptUserRef.current = null;
      autoSubmittedExamRef.current = null;
      writeSavedSession(activeExam.examId, {
        answers: {},
        startedAtMs: now,
        endsAtMs: nextEnds,
        stage: 'running',
      });
    }
    setCurrentQuestionIdx(0);
    setExamStage('running');
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectOption = useCallback(
    (questionId: string, optionIdx: number) => {
      if (!activeExam || examStage !== 'running') return;
      setAnswers((prev) => {
        const next = { ...prev, [questionId]: optionIdx };
        writeSavedSession(activeExam.examId, {
          answers: next,
          startedAtMs: startedAtMs ?? Date.now(),
          endsAtMs,
          stage: 'running',
        });
        return next;
      });
    },
    [activeExam, endsAtMs, examStage, startedAtMs]
  );

  const handleClearOption = useCallback(
    (questionId: string) => {
      if (!activeExam || examStage !== 'running') return;
      setAnswers((prev) => {
        if (prev[questionId] === undefined) return prev;
        const next = { ...prev };
        delete next[questionId];
        writeSavedSession(activeExam.examId, {
          answers: next,
          startedAtMs: startedAtMs ?? Date.now(),
          endsAtMs,
          stage: 'running',
        });
        return next;
      });
    },
    [activeExam, endsAtMs, examStage, startedAtMs]
  );

  // Keyboard shortcuts during single-question mode
  useEffect(() => {
    if (examStage !== 'running' || runnerMode !== 'single' || confirmSubmitOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      const q = questions[currentQuestionIdx];
      if (!q) return;
      if (event.key === 'ArrowRight') {
        setCurrentQuestionIdx((i) => Math.min(questions.length - 1, i + 1));
      } else if (event.key === 'ArrowLeft') {
        setCurrentQuestionIdx((i) => Math.max(0, i - 1));
      } else {
        const lower = event.key.toLowerCase();
        const letterMap: Record<string, number> = { a: 0, b: 1, c: 2, d: 3, e: 4 };
        if (lower in letterMap && letterMap[lower] < q.options.length) {
          handleSelectOption(q.id, letterMap[lower]);
        } else if (/^[1-5]$/.test(event.key)) {
          const idx = Number(event.key) - 1;
          if (idx < q.options.length) handleSelectOption(q.id, idx);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmSubmitOpen, currentQuestionIdx, examStage, handleSelectOption, questions, runnerMode]);

  const handleRetake = () => {
    if (!activeExam) return;
    writeSavedSession(activeExam.examId, null);
    handleStartExam(true);
  };

  const handleStudentSignIn = async () => {
    setSigningInStudent(true);
    try {
      const signedIn = await signInBasicWithGoogle();
      if (signedIn && examStage === 'submitted') {
        await persistAttemptForUser(signedIn);
      }
    } finally {
      setSigningInStudent(false);
    }
  };

  const answeredCount = useMemo(
    () => questions.reduce((acc, q) => acc + (answers[q.id] !== undefined ? 1 : 0), 0),
    [answers, questions]
  );

  const filteredReviewQuestions = useMemo(() => {
    return questions
      .map((q, index) => {
        const selectedIdx = answers[q.id];
        const correctIdx = resolveCorrectIndex(q.ans, q.options.length);
        const state: 'correct' | 'wrong' | 'skipped' =
          selectedIdx === undefined ? 'skipped' : selectedIdx === correctIdx ? 'correct' : 'wrong';
        return { q, index, selectedIdx, correctIdx, state };
      })
      .filter((item) => reviewFilter === 'all' || item.state === reviewFilter);
  }, [answers, questions, reviewFilter]);

  const currentQuestion = questions[currentQuestionIdx] ?? null;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md dark:border-slate-800/80 dark:bg-slate-950/90">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            {activeExam ? (
              <button
                type="button"
                onClick={backToPortal}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                aria-label="সব পরীক্ষায় ফিরুন"
                data-tip="সব পরীক্ষায় ফিরুন"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            ) : (
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white shadow-sm">
                <GraduationCap className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-bold tracking-tight text-slate-900 sm:text-base dark:text-white">
                  {activeExam ? activeExam.title : 'Memorizer Online Exams'}
                </span>
                {activeExam && examStage === 'running' && (
                  <span className="hidden rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700 sm:inline-flex dark:bg-rose-950/60 dark:text-rose-300">
                    চলছে
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {activeExam
                  ? activeCourse?.title || activeExam.subject || 'অনলাইন পরীক্ষা'
                  : 'যেকোনো পরীক্ষা সরাসরি ওয়েবসাইট থেকে দিন'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Live Timer when exam is running */}
            {activeExam && examStage === 'running' && remainingSeconds !== null && (
              <div
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-mono text-sm font-bold tabular-nums ${
                  remainingSeconds <= 60
                    ? 'animate-pulse border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-300'
                    : remainingSeconds <= 300
                    ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                    : 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                {formatCountdown(remainingSeconds)}
              </div>
            )}

            {activeExam && examStage === 'running' && (
              <button
                type="button"
                onClick={() => setConfirmSubmitOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-emerald-700 sm:px-3.5 sm:text-sm"
              >
                <Send className="h-3.5 w-3.5" />
                <span>জমা দিন</span>
              </button>
            )}

            {!activeExam && onOpenStorefront && (
              <button
                type="button"
                onClick={onOpenStorefront}
                className="hidden items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 sm:inline-flex dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Store className="h-3.5 w-3.5" />
                প্যাকেজসমূহ
              </button>
            )}

            {isAdmin && onOpenAdminPanel && (
              <button
                type="button"
                onClick={onOpenAdminPanel}
                className="hidden items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 md:inline-flex dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300"
              >
                <LayoutDashboard className="h-3.5 w-3.5" />
                অ্যাডমিন
              </button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="থিম পরিবর্তন করুন"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            {examStage !== 'running' && (
              user ? (
                <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white pl-2.5 pr-1 py-1 dark:border-slate-800 dark:bg-slate-900">
                  <UserCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="hidden max-w-[110px] truncate text-xs font-medium text-slate-700 sm:inline dark:text-slate-200">
                    {user.displayName || user.email?.split('@')[0] || 'Student'}
                  </span>
                  <button
                    type="button"
                    onClick={() => signOutUser()}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-rose-600 dark:hover:bg-slate-800"
                    aria-label="সাইন আউট"
                    data-tip="সাইন আউট"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleStudentSignIn}
                  disabled={signingInStudent}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 disabled:opacity-60 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">
                    {signingInStudent ? 'সাইন-ইন হচ্ছে...' : 'সাইন ইন'}
                  </span>
                </button>
              )
            )}
          </div>
        </div>
        {/* Thin progress bar during running exam */}
        {activeExam && examStage === 'running' && questions.length > 0 && (
          <div className="h-1 w-full bg-slate-200 dark:bg-slate-800">
            <div
              className="h-full bg-gradient-to-r from-indigo-500 to-emerald-500 transition-all duration-300"
              style={{ width: `${Math.round((answeredCount / questions.length) * 100)}%` }}
            />
          </div>
        )}
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {/* Global Loading */}
        {loading && (
          <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-slate-500">
            <RefreshCw className="h-7 w-7 animate-spin text-indigo-600" />
            <p className="text-sm font-medium">পরীক্ষাগুলো লোড হচ্ছে...</p>
          </div>
        )}

        {/* Global Error */}
        {!loading && loadError && (
          <div className="mx-auto max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm dark:border-rose-900/60 dark:bg-slate-900">
            <AlertTriangle className="mx-auto h-10 w-10 text-rose-500" />
            <h2 className="mt-3 text-base font-bold">ডেটা লোড করা যায়নি</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{loadError}</p>
            <button
              type="button"
              onClick={loadCatalog}
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              <RefreshCw className="h-4 w-4" />
              আবার চেষ্টা করুন
            </button>
          </div>
        )}

        {/* Direct Exam Not Found / Unpublished */}
        {!loading && !loadError && activeExamId && (!activeExam || activeExamIsBlocked) && (
          <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <HelpCircle className="mx-auto h-12 w-12 text-amber-500" />
            <h2 className="mt-3 text-lg font-bold">
              {!activeExam ? 'পরীক্ষাটি খুঁজে পাওয়া যায়নি' : 'এই পরীক্ষাটি বর্তমানে প্রকাশিত নয়'}
            </h2>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              {!activeExam
                ? 'লিংকটি সঠিক কিনা যাচাই করুন অথবা নিচের বাটনে ক্লিক করে সব প্রকাশিত পরীক্ষা দেখুন।'
                : 'অ্যাডমিন পরীক্ষাটি প্রকাশ করলে আপনি এখানেই অংশ নিতে পারবেন।'}
            </p>
            <button
              type="button"
              onClick={backToPortal}
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              <ArrowLeft className="h-4 w-4" />
              সব পরীক্ষা দেখুন
            </button>
          </div>
        )}

        {/* ============================================================
            PORTAL HOME — Courses & Exam Cards
        ============================================================ */}
        {!loading && !loadError && !activeExamId && (
          <div className="space-y-6">
            {/* Hero Intro */}
            <section className="overflow-hidden rounded-3xl border border-indigo-100 bg-gradient-to-br from-indigo-600 via-blue-600 to-indigo-800 p-6 text-white shadow-lg sm:p-8 dark:border-indigo-900/50">
              <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="max-w-2xl space-y-2.5">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur">
                    <Award className="h-3.5 w-3.5" />
                    লাইভ ও আর্কাইভ অনলাইন পরীক্ষা
                  </span>
                  <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
                    যেকোনো জায়গা থেকে সরাসরি ওয়েবসাইটে পরীক্ষা দিন
                  </h1>
                  <p className="text-sm leading-relaxed text-indigo-100 sm:text-base">
                    লগইন ছাড়াই পরীক্ষা দিয়ে সাথে সাথে মার্কশিট ও ব্যাখ্যাসহ উত্তর দেখুন। Google দিয়ে সাইন-ইন করলে ফলাফল সংরক্ষিত থাকবে এবং লিডারবোর্ডে আপনার র‍্যাংক দেখাবে।
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2.5 sm:gap-3 lg:min-w-[300px]">
                  <div className="rounded-2xl bg-white/15 p-3 text-center backdrop-blur">
                    <div className="text-xl font-extrabold sm:text-2xl">{statusCounts.Running}</div>
                    <div className="text-[11px] font-medium text-indigo-100">চলমান</div>
                  </div>
                  <div className="rounded-2xl bg-white/15 p-3 text-center backdrop-blur">
                    <div className="text-xl font-extrabold sm:text-2xl">{statusCounts.Upcoming}</div>
                    <div className="text-[11px] font-medium text-indigo-100">আসন্ন</div>
                  </div>
                  <div className="rounded-2xl bg-white/15 p-3 text-center backdrop-blur">
                    <div className="text-xl font-extrabold sm:text-2xl">{statusCounts.Archive}</div>
                    <div className="text-[11px] font-medium text-indigo-100">আর্কাইভ</div>
                  </div>
                </div>
              </div>
            </section>

            {/* Course Filter Strip */}
            {visibleCourses.length > 0 && (
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    এক্সাম কোর্সসমূহ
                  </h2>
                  {selectedCourseId !== 'all' && (
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyLink(
                          buildCourseShareUrl(selectedCourseId),
                          `course_${selectedCourseId}`,
                          'কোর্স লিংক'
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300"
                    >
                      {copiedId === `course_${selectedCourseId}` ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Share2 className="h-3.5 w-3.5" />
                      )}
                      এই কোর্সের লিংক কপি করুন
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => selectCourse('all')}
                    className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors sm:text-sm ${
                      selectedCourseId === 'all'
                        ? 'border-indigo-600 bg-indigo-600 text-white shadow-sm'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    সব কোর্স ({visibleExams.length})
                  </button>
                  {visibleCourses.map((course) => {
                    const count = visibleExams.filter((e) => {
                      const cids = e.courseIds?.length ? e.courseIds : [e.courseId];
                      return cids.some(
                        (cid) =>
                          cid === course.courseId ||
                          resolveCourseIdMatch(cid, [course]) === course.courseId
                      );
                    }).length;
                    const active = selectedCourseId === course.courseId;
                    return (
                      <button
                        key={course.courseId}
                        type="button"
                        onClick={() => selectCourse(course.courseId)}
                        className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors sm:text-sm ${
                          active
                            ? 'border-indigo-600 bg-indigo-600 text-white shadow-sm'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {course.title} ({count})
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Status Tabs + Search */}
            <section className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap gap-1.5 rounded-2xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
                {(
                  [
                    { key: 'all', label: 'সব', count: statusCounts.all },
                    { key: 'Running', label: 'চলমান', count: statusCounts.Running },
                    { key: 'Upcoming', label: 'আসন্ন', count: statusCounts.Upcoming },
                    { key: 'Archive', label: 'আর্কাইভ', count: statusCounts.Archive },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setStatusFilter(tab.key)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                      statusFilter === tab.key
                        ? 'bg-slate-900 text-white dark:bg-indigo-600'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    {tab.label} ({tab.count})
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="পরীক্ষার নাম বা বিষয় খুঁজুন..."
                  className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm outline-none transition-colors focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-800 dark:bg-slate-900"
                />
              </div>
            </section>

            {/* Exam Grid */}
            {filteredExams.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
                <FileText className="mx-auto h-10 w-10 text-slate-400" />
                <h3 className="mt-3 text-base font-bold">কোনো পরীক্ষা পাওয়া যায়নি</h3>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  অন্য ফিল্টার বা সার্চ শব্দ দিয়ে চেষ্টা করুন।
                </p>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredExams.map((exam) => {
                  const course = visibleCourseMap.get(exam.courseId);
                  const saved = readSavedSession(exam.examId);
                  const isCopied = copiedId === `exam_${exam.examId}`;
                  return (
                    <article
                      key={exam.examId}
                      className="group flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-700"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge
                              tone={examStatusToTone(exam.status)}
                              label={
                                exam.status === 'Running'
                                  ? 'চলমান'
                                  : exam.status === 'Upcoming'
                                  ? 'আসন্ন'
                                  : 'আর্কাইভ'
                              }
                            />
                            {!exam.isPublished && isAdmin && (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                Draft
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyLink(
                                buildExamShareUrl(exam.examId),
                                `exam_${exam.examId}`,
                                'পরীক্ষার লিংক'
                              )
                            }
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
                            aria-label="লিংক কপি করুন"
                            data-tip="পরীক্ষার লিংক কপি করুন"
                          >
                            {isCopied ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>

                        <div>
                          {course && (
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
                              {course.title}
                            </p>
                          )}
                          <h3 className="mt-1 line-clamp-2 text-base font-bold text-slate-900 dark:text-white">
                            {exam.title}
                          </h3>
                          {exam.subject && (
                            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                              বিষয়: {exam.subject}
                            </p>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/60">
                          <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                            <Clock className="h-3.5 w-3.5 text-indigo-500" />
                            <span>
                              {exam.durationMinutes ? `${exam.durationMinutes} মিনিট` : 'সময়সীমা নেই'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                            <BookOpen className="h-3.5 w-3.5 text-emerald-500" />
                            <span>
                              {exam.questionCount ? `${exam.questionCount} প্রশ্ন` : 'MCQ'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                            <Calendar className="h-3.5 w-3.5 text-blue-500" />
                            <span>{exam.runningDate || 'তারিখ নির্ধারিত নয়'}</span>
                          </div>
                          <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                            <MinusCircle className="h-3.5 w-3.5 text-rose-500" />
                            <span>নেগেটিভ: {exam.negativeMark ?? 0}</span>
                          </div>
                        </div>
                      </div>

                      <div className="mt-4 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openExam(exam.examId)}
                          className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700"
                        >
                          <Play className="h-4 w-4" />
                          {saved?.stage === 'submitted'
                            ? 'ফলাফল দেখুন / আবার দিন'
                            : saved?.stage === 'running' && Object.keys(saved.answers).length > 0
                            ? 'চালিয়ে যান'
                            : 'পরীক্ষা দিন'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ============================================================
            SINGLE EXAM — Lobby / Instructions
        ============================================================ */}
        {!loading && !loadError && activeExam && !activeExamIsBlocked && examStage === 'lobby' && (
          <div className="mx-auto max-w-3xl space-y-5">
            <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="border-b border-slate-100 bg-gradient-to-r from-indigo-50/90 to-blue-50/60 p-6 dark:border-slate-800 dark:from-indigo-950/40 dark:to-slate-900">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge
                        tone={examStatusToTone(activeExam.status)}
                        label={
                          activeExam.status === 'Running'
                            ? 'চলমান'
                            : activeExam.status === 'Upcoming'
                            ? 'আসন্ন'
                            : 'আর্কাইভ'
                        }
                      />
                      {activeCourse && (
                        <span className="rounded-full bg-white/80 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-slate-800 dark:text-indigo-300">
                          {activeCourse.title}
                        </span>
                      )}
                      {!activeExam.isPublished && isAdmin && (
                        <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                          অ্যাডমিন প্রিভিউ (অপ্রকাশিত)
                        </span>
                      )}
                    </div>
                    <h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl dark:text-white">
                      {activeExam.title}
                    </h1>
                    {activeExam.subject && (
                      <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                        বিষয়: {activeExam.subject}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      handleCopyLink(
                        buildExamShareUrl(activeExam.examId),
                        `exam_${activeExam.examId}`,
                        'পরীক্ষার লিংক'
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-3 py-2 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-50 dark:border-indigo-800 dark:bg-slate-800 dark:text-indigo-300"
                  >
                    {copiedId === `exam_${activeExam.examId}` ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Share2 className="h-3.5 w-3.5" />
                    )}
                    লিংক শেয়ার করুন
                  </button>
                </div>
              </div>

              <div className="space-y-6 p-6">
                {/* Key Stats */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-2xl bg-slate-50 p-3.5 text-center dark:bg-slate-800/70">
                    <div className="text-lg font-extrabold text-indigo-600 dark:text-indigo-400">
                      {questionsLoading ? '...' : questions.length || activeExam.questionCount || '—'}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">মোট প্রশ্ন</div>
                  </div>
                  <div className="rounded-2xl bg-slate-50 p-3.5 text-center dark:bg-slate-800/70">
                    <div className="text-lg font-extrabold text-emerald-600 dark:text-emerald-400">
                      {activeExam.durationMinutes ? `${activeExam.durationMinutes} মি.` : 'আনলিমিটেড'}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">সময়সীমা</div>
                  </div>
                  <div className="rounded-2xl bg-slate-50 p-3.5 text-center dark:bg-slate-800/70">
                    <div className="text-lg font-extrabold text-blue-600 dark:text-blue-400">
                      {formatMarks(
                        (questions.length || activeExam.questionCount || 0) *
                          (activeExam.marksPerQuestion ?? 1)
                      )}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">পূর্ণমান</div>
                  </div>
                  <div className="rounded-2xl bg-slate-50 p-3.5 text-center dark:bg-slate-800/70">
                    <div className="text-lg font-extrabold text-rose-600 dark:text-rose-400">
                      -{formatMarks(activeExam.negativeMark ?? 0)}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">ভুল উত্তরে কাটা</div>
                  </div>
                </div>

                {(activeExam.runningDate || activeExam.startTime || activeExam.endTime) && (
                  <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 px-4 py-3 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300">
                    <Calendar className="h-4 w-4 text-indigo-500" />
                    <span>তারিখ: <strong>{activeExam.runningDate || 'নির্ধারিত নয়'}</strong></span>
                    {(activeExam.startTime || activeExam.endTime) && (
                      <span className="text-slate-400">•</span>
                    )}
                    {(activeExam.startTime || activeExam.endTime) && (
                      <span>
                        সময়: <strong>{activeExam.startTime || '—'} – {activeExam.endTime || '—'}</strong>
                      </span>
                    )}
                  </div>
                )}

                {activeExam.syllabus && (
                  <div className="space-y-1.5">
                    <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">সিলেবাস</h2>
                    <p className="whitespace-pre-line rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4 text-sm leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300">
                      {activeExam.syllabus}
                    </p>
                  </div>
                )}

                {activeExam.instruction && (
                  <div className="space-y-1.5">
                    <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">নির্দেশনা</h2>
                    <p className="whitespace-pre-line rounded-2xl border border-amber-200/70 bg-amber-50/60 p-4 text-sm leading-relaxed text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-100">
                      {activeExam.instruction}
                    </p>
                  </div>
                )}

                {/* Question Loading / Error State */}
                {questionsLoading && (
                  <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-indigo-200/70 bg-indigo-50/60 p-4 text-sm font-medium text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300">
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    প্রশ্নপত্র প্রস্তুত হচ্ছে...
                  </div>
                )}

                {!questionsLoading && questionsError && (
                  <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <div className="space-y-2.5">
                        <p>{questionsError}</p>
                        <div className="flex flex-wrap items-center gap-2">
                          {isAdmin && (
                            <button
                              type="button"
                              disabled={reconnectingDrive}
                              onClick={async () => {
                                const token = await reconnectGoogleDrive();
                                if (token) {
                                  await loadQuestionsForExam(activeExam, activeCourse, token);
                                  showToast('প্রশ্ন লোড ও ওয়েবসাইটে প্রকাশ করা হয়েছে', 'success');
                                }
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                            >
                              <RefreshCw
                                className={`h-3.5 w-3.5 ${reconnectingDrive ? 'animate-spin' : ''}`}
                              />
                              {reconnectingDrive
                                ? 'Drive সংযুক্ত হচ্ছে...'
                                : 'Google Drive সংযুক্ত করে প্রকাশ করুন'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => loadQuestionsForExam(activeExam, activeCourse)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            আবার লোড করুন
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Sign-in optional hint */}
                {!user && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300">
                    <span>
                      লগইন ছাড়াই পরীক্ষা দিতে পারবেন। Google দিয়ে সাইন-ইন করলে ফলাফল লিডারবোর্ডে যুক্ত হবে।
                    </span>
                    <button
                      type="button"
                      onClick={handleStudentSignIn}
                      className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      <LogIn className="h-3.5 w-3.5" />
                      সাইন ইন
                    </button>
                  </div>
                )}

                {/* Start / Resume Actions */}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {savedLobbySession ? (
                    <>
                      <button
                        type="button"
                        disabled={questionsLoading || questions.length === 0}
                        onClick={() => handleStartExam(false)}
                        className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3.5 text-sm font-bold text-white shadow-md transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Play className="h-4 w-4" />
                        চালিয়ে যান ({savedLobbySession.answeredCount}/{questions.length || '?'} উত্তর দেওয়া)
                      </button>
                      <button
                        type="button"
                        disabled={questionsLoading || questions.length === 0}
                        onClick={() => handleStartExam(true)}
                        className="inline-flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <RotateCcw className="h-4 w-4" />
                        নতুন করে শুরু
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={questionsLoading || questions.length === 0}
                      onClick={() => handleStartExam(true)}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3.5 text-base font-bold text-white shadow-md transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Play className="h-5 w-5" />
                      পরীক্ষা শুরু করুন
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================
            SINGLE EXAM — Running
        ============================================================ */}
        {!loading && !loadError && activeExam && !activeExamIsBlocked && examStage === 'running' && (
          <div className="space-y-4">
            {/* Runner Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-3 text-xs font-semibold sm:text-sm">
                <span className="text-slate-700 dark:text-slate-200">
                  উত্তর দেওয়া হয়েছে:{' '}
                  <span className="text-emerald-600 dark:text-emerald-400">{answeredCount}</span> /{' '}
                  {questions.length}
                </span>
                <span className="hidden text-slate-400 sm:inline">•</span>
                <span className="hidden text-slate-500 sm:inline dark:text-slate-400">
                  বাকি: {questions.length - answeredCount}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRunnerMode((m) => (m === 'single' ? 'all' : 'single'))}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <List className="h-3.5 w-3.5" />
                  {runnerMode === 'single' ? 'সব প্রশ্ন একসাথে' : 'একটি করে প্রশ্ন'}
                </button>
                <button
                  type="button"
                  onClick={() => setPaletteOpen((o) => !o)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 lg:hidden dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <span>নম্বর</span>
                  {paletteOpen ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div className="grid gap-5 lg:grid-cols-[1fr_280px]">
              {/* Question Panel */}
              <div className="space-y-4">
                {runnerMode === 'single' && currentQuestion ? (
                  <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7 dark:border-slate-800 dark:bg-slate-900">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                        প্রশ্ন {currentQuestionIdx + 1} / {questions.length}
                      </span>
                      <div className="flex items-center gap-2">
                        {currentQuestion.subject && (
                          <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {currentQuestion.subject}
                          </span>
                        )}
                        {answers[currentQuestion.id] !== undefined && (
                          <button
                            type="button"
                            onClick={() => handleClearOption(currentQuestion.id)}
                            className="text-xs font-semibold text-rose-600 hover:underline dark:text-rose-400"
                          >
                            মুছে ফেলুন
                          </button>
                        )}
                      </div>
                    </div>

                    {currentQuestion.stem && (
                      <div className="mb-4 whitespace-pre-line rounded-2xl border border-blue-200/70 bg-blue-50/60 p-4 text-sm leading-relaxed text-slate-800 dark:border-blue-900/50 dark:bg-blue-950/30 dark:text-blue-100">
                        {currentQuestion.stem}
                      </div>
                    )}

                    <h2 className="whitespace-pre-line text-base font-bold leading-relaxed text-slate-900 sm:text-lg dark:text-white">
                      {currentQuestion.question}
                    </h2>

                    <div className="mt-5 space-y-2.5">
                      {currentQuestion.options.map((opt, idx) => {
                        const selected = answers[currentQuestion.id] === idx;
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => handleSelectOption(currentQuestion.id, idx)}
                            className={`flex w-full items-start gap-3 rounded-2xl border p-3.5 text-left text-sm transition-all sm:p-4 sm:text-base ${
                              selected
                                ? 'border-indigo-500 bg-indigo-50/90 text-indigo-950 shadow-sm ring-2 ring-indigo-500/20 dark:border-indigo-500 dark:bg-indigo-950/60 dark:text-indigo-100'
                                : 'border-slate-200 bg-white text-slate-800 hover:border-indigo-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800/70'
                            }`}
                          >
                            <span
                              className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                                selected
                                  ? 'bg-indigo-600 text-white'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {OPTION_LETTERS[idx] ?? idx + 1}
                            </span>
                            <span className="flex-1 leading-relaxed">{opt}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-6 flex items-center justify-between gap-3 border-t border-slate-100 pt-5 dark:border-slate-800">
                      <button
                        type="button"
                        disabled={currentQuestionIdx === 0}
                        onClick={() => setCurrentQuestionIdx((i) => Math.max(0, i - 1))}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <ArrowLeft className="h-4 w-4" />
                        আগেরটি
                      </button>

                      {currentQuestionIdx < questions.length - 1 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setCurrentQuestionIdx((i) => Math.min(questions.length - 1, i + 1))
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
                        >
                          পরেরটি
                          <ArrowRight className="h-4 w-4" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmSubmitOpen(true)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
                        >
                          <Send className="h-4 w-4" />
                          জমা দিন
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {questions.map((q, qIdx) => (
                      <div
                        key={q.id}
                        id={`web-exam-q-${qIdx}`}
                        className="scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                          <span className="rounded-lg bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            প্রশ্ন {qIdx + 1}
                          </span>
                          <div className="flex items-center gap-2">
                            {q.subject && (
                              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                {q.subject}
                              </span>
                            )}
                            {answers[q.id] !== undefined && (
                              <button
                                type="button"
                                onClick={() => handleClearOption(q.id)}
                                className="text-[11px] font-semibold text-rose-600 hover:underline dark:text-rose-400"
                              >
                                মুছুন
                              </button>
                            )}
                          </div>
                        </div>
                        {q.stem && (
                          <div className="mb-3 whitespace-pre-line rounded-xl border border-blue-200/70 bg-blue-50/60 p-3 text-sm text-slate-800 dark:border-blue-900/50 dark:bg-blue-950/30 dark:text-blue-100">
                            {q.stem}
                          </div>
                        )}
                        <h3 className="whitespace-pre-line text-sm font-bold leading-relaxed text-slate-900 sm:text-base dark:text-white">
                          {q.question}
                        </h3>
                        <div className="mt-3.5 grid gap-2 sm:grid-cols-2">
                          {q.options.map((opt, idx) => {
                            const selected = answers[q.id] === idx;
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => handleSelectOption(q.id, idx)}
                                className={`flex items-start gap-2.5 rounded-xl border p-3 text-left text-sm transition-all ${
                                  selected
                                    ? 'border-indigo-500 bg-indigo-50 font-medium text-indigo-950 dark:border-indigo-500 dark:bg-indigo-950/60 dark:text-indigo-100'
                                    : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                                }`}
                              >
                                <span
                                  className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-bold ${
                                    selected
                                      ? 'bg-indigo-600 text-white'
                                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                  }`}
                                >
                                  {OPTION_LETTERS[idx] ?? idx + 1}
                                </span>
                                <span className="flex-1">{opt}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Question Navigator Palette */}
              <aside
                className={`${
                  paletteOpen ? 'block' : 'hidden'
                } lg:block lg:sticky lg:top-24 lg:self-start`}
              >
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-bold">প্রশ্ন তালিকা</h3>
                    <span className="text-xs font-medium text-slate-500">
                      {answeredCount}/{questions.length}
                    </span>
                  </div>
                  <div className="grid max-h-[55vh] grid-cols-5 gap-1.5 overflow-y-auto pr-0.5">
                    {questions.map((q, idx) => {
                      const isAnswered = answers[q.id] !== undefined;
                      const isCurrent = runnerMode === 'single' && idx === currentQuestionIdx;
                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => {
                            if (runnerMode === 'single') {
                              setCurrentQuestionIdx(idx);
                            } else {
                              document
                                .getElementById(`web-exam-q-${idx}`)
                                ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            }
                            setPaletteOpen(false);
                          }}
                          className={`h-9 rounded-lg text-xs font-bold transition-all ${
                            isCurrent
                              ? 'bg-indigo-600 text-white ring-2 ring-indigo-300 dark:ring-indigo-700'
                              : isAnswered
                              ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {idx + 1}
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-[11px] text-slate-500 dark:border-slate-800">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2.5 w-2.5 rounded bg-emerald-400" /> উত্তরিত
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2.5 w-2.5 rounded bg-slate-300 dark:bg-slate-700" /> বাকি
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2.5 w-2.5 rounded bg-indigo-600" /> বর্তমান
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setConfirmSubmitOpen(true)}
                    className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
                  >
                    <Send className="h-4 w-4" />
                    পরীক্ষা জমা দিন
                  </button>
                </div>
              </aside>
            </div>
          </div>
        )}

        {/* ============================================================
            SINGLE EXAM — Results, Review & Leaderboard
        ============================================================ */}
        {!loading &&
          !loadError &&
          activeExam &&
          !activeExamIsBlocked &&
          examStage === 'submitted' &&
          marksheet && (
            <div className="mx-auto max-w-4xl space-y-6">
              {/* Result Summary Card */}
              <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <div
                  className={`p-6 text-white sm:p-8 ${
                    marksheet.passed
                      ? 'bg-gradient-to-br from-emerald-600 via-teal-600 to-emerald-700'
                      : 'bg-gradient-to-br from-slate-700 via-slate-800 to-rose-900'
                  }`}
                >
                  <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-xs font-bold">
                        {marksheet.passed ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5" />
                        )}
                        {marksheet.passed ? 'উত্তীর্ণ' : 'আরও অনুশীলন প্রয়োজন'}
                      </span>
                      <h1 className="text-2xl font-extrabold sm:text-3xl">{activeExam.title}</h1>
                      <p className="text-sm text-white/85">
                        সময় লেগেছে: {formatDuration(marksheet.durationSecondsUsed)} • সঠিকতা:{' '}
                        {marksheet.accuracyPercent}%
                      </p>
                    </div>
                    <div className="rounded-2xl bg-white/15 px-6 py-4 text-center backdrop-blur">
                      <div className="text-3xl font-black sm:text-4xl">
                        {formatMarks(marksheet.obtainedMarks)}
                      </div>
                      <div className="text-xs font-semibold text-white/85">
                        মোট {formatMarks(marksheet.totalMarks)} নম্বরের মধ্যে
                      </div>
                    </div>
                  </div>
                </div>

                <div className="space-y-5 p-5 sm:p-6">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-2xl bg-emerald-50 p-3.5 text-center dark:bg-emerald-950/40">
                      <div className="text-xl font-extrabold text-emerald-700 dark:text-emerald-300">
                        {marksheet.correct}
                      </div>
                      <div className="text-xs font-medium text-emerald-700/80 dark:text-emerald-300/80">
                        সঠিক
                      </div>
                    </div>
                    <div className="rounded-2xl bg-rose-50 p-3.5 text-center dark:bg-rose-950/40">
                      <div className="text-xl font-extrabold text-rose-700 dark:text-rose-300">
                        {marksheet.wrong}
                      </div>
                      <div className="text-xs font-medium text-rose-700/80 dark:text-rose-300/80">
                        ভুল
                      </div>
                    </div>
                    <div className="rounded-2xl bg-slate-100 p-3.5 text-center dark:bg-slate-800/70">
                      <div className="text-xl font-extrabold text-slate-700 dark:text-slate-200">
                        {marksheet.skipped}
                      </div>
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        উত্তর দেননি
                      </div>
                    </div>
                    <div className="rounded-2xl bg-amber-50 p-3.5 text-center dark:bg-amber-950/40">
                      <div className="text-xl font-extrabold text-amber-700 dark:text-amber-300">
                        -{formatMarks(marksheet.negativeDeducted)}
                      </div>
                      <div className="text-xs font-medium text-amber-700/80 dark:text-amber-300/80">
                        নেগেটিভ কাটা
                      </div>
                    </div>
                  </div>

                  {/* Save / Sign-In Banner */}
                  {!user ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/80 p-4 dark:border-indigo-900/60 dark:bg-indigo-950/40">
                      <div className="space-y-0.5">
                        <h3 className="text-sm font-bold text-indigo-950 dark:text-indigo-100">
                          ফলাফল সেভ করুন ও লিডারবোর্ডে নাম যোগ করুন
                        </h3>
                        <p className="text-xs text-indigo-800/80 dark:text-indigo-300/80">
                          Google দিয়ে সাইন-ইন করলে এই ফলাফল আপনার অ্যাকাউন্ট ও লিডারবোর্ডে সংরক্ষিত হবে।
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleStudentSignIn}
                        disabled={signingInStudent}
                        className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
                      >
                        <LogIn className="h-3.5 w-3.5" />
                        {signingInStudent ? 'সাইন-ইন হচ্ছে...' : 'Google দিয়ে সেভ করুন'}
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs font-medium text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                      {savingResult ? (
                        <span className="inline-flex items-center gap-2">
                          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                          ফলাফল সংরক্ষণ করা হচ্ছে...
                        </span>
                      ) : savedResultInfo?.saved ? (
                        <span className="inline-flex items-center gap-2">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          {savedResultInfo.leaderboardUpdated
                            ? 'আপনার ফলাফল অ্যাকাউন্ট ও লিডারবোর্ডে সংরক্ষিত হয়েছে।'
                            : 'চেষ্টাটি সংরক্ষিত হয়েছে (লিডারবোর্ডে আপনার আগের সেরা স্কোর অক্ষুণ্ণ আছে)।'}
                        </span>
                      ) : savedResultInfo?.error ? (
                        <span className="text-rose-700 dark:text-rose-300">
                          সংরক্ষণ ব্যর্থ: {savedResultInfo.error}
                        </span>
                      ) : (
                        <span>অ্যাকাউন্টে যুক্ত আছে</span>
                      )}
                    </div>
                  )}

                  {/* Subject Breakdown */}
                  {marksheet.subjects.length > 1 && (
                    <div className="space-y-2">
                      <h3 className="text-sm font-bold">বিষয়ভিত্তিক ফলাফল</h3>
                      <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                        <table className="w-full text-left text-xs sm:text-sm">
                          <thead className="bg-slate-50 text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
                            <tr>
                              <th className="px-4 py-2.5 font-semibold">বিষয়</th>
                              <th className="px-3 py-2.5 text-center font-semibold">সঠিক</th>
                              <th className="px-3 py-2.5 text-center font-semibold">ভুল</th>
                              <th className="px-3 py-2.5 text-center font-semibold">বাকি</th>
                              <th className="px-4 py-2.5 text-right font-semibold">নম্বর</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {marksheet.subjects.map((sub) => (
                              <tr key={sub.subject}>
                                <td className="px-4 py-2.5 font-medium">{sub.subject}</td>
                                <td className="px-3 py-2.5 text-center font-semibold text-emerald-600">
                                  {sub.correct}
                                </td>
                                <td className="px-3 py-2.5 text-center font-semibold text-rose-600">
                                  {sub.wrong}
                                </td>
                                <td className="px-3 py-2.5 text-center text-slate-500">
                                  {sub.skipped}
                                </td>
                                <td className="px-4 py-2.5 text-right font-bold">
                                  {formatMarks(sub.obtained)} / {formatMarks(sub.maxMarks)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Result Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleRetake}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
                    >
                      <RotateCcw className="h-4 w-4" />
                      আবার পরীক্ষা দিন
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyLink(
                          buildExamShareUrl(activeExam.examId),
                          `exam_${activeExam.examId}`,
                          'পরীক্ষার লিংক'
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Share2 className="h-4 w-4" />
                      লিংক শেয়ার করুন
                    </button>
                    <button
                      type="button"
                      onClick={backToPortal}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <ArrowLeft className="h-4 w-4" />
                      সব পরীক্ষা
                    </button>
                  </div>
                </div>
              </section>

              {/* Review / Leaderboard Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex gap-1.5 rounded-2xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
                  <button
                    type="button"
                    onClick={() => setResultTab('review')}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold sm:text-sm ${
                      resultTab === 'review'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <BookOpen className="h-4 w-4" />
                    উত্তর ও ব্যাখ্যা
                  </button>
                  <button
                    type="button"
                    onClick={() => setResultTab('leaderboard')}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold sm:text-sm ${
                      resultTab === 'leaderboard'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Trophy className="h-4 w-4" />
                    লিডারবোর্ড
                  </button>
                </div>

                {resultTab === 'review' && (
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { key: 'all', label: `সব (${marksheet.totalQuestions})` },
                        { key: 'correct', label: `সঠিক (${marksheet.correct})` },
                        { key: 'wrong', label: `ভুল (${marksheet.wrong})` },
                        { key: 'skipped', label: `বাকি (${marksheet.skipped})` },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setReviewFilter(f.key)}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                          reviewFilter === f.key
                            ? 'border-slate-900 bg-slate-900 text-white dark:border-indigo-500 dark:bg-indigo-600'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Review List */}
              {resultTab === 'review' && (
                <div className="space-y-4">
                  {filteredReviewQuestions.length === 0 ? (
                    <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                      এই ফিল্টারে কোনো প্রশ্ন নেই।
                    </div>
                  ) : (
                    filteredReviewQuestions.map(({ q, index, selectedIdx, correctIdx, state }) => (
                      <article
                        key={q.id}
                        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="rounded-lg bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                              প্রশ্ন {index + 1}
                            </span>
                            {q.subject && (
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                {q.subject}
                              </span>
                            )}
                          </div>
                          {state === 'correct' && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                              <CheckCircle2 className="h-3.5 w-3.5" /> সঠিক
                            </span>
                          )}
                          {state === 'wrong' && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                              <XCircle className="h-3.5 w-3.5" /> ভুল
                            </span>
                          )}
                          {state === 'skipped' && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              <MinusCircle className="h-3.5 w-3.5" /> উত্তর দেননি
                            </span>
                          )}
                        </div>

                        {q.stem && (
                          <div className="mb-3 whitespace-pre-line rounded-xl bg-blue-50/70 p-3 text-sm text-slate-800 dark:bg-blue-950/30 dark:text-blue-100">
                            {q.stem}
                          </div>
                        )}

                        <h3 className="whitespace-pre-line text-sm font-bold leading-relaxed sm:text-base">
                          {q.question}
                        </h3>

                        <div className="mt-3.5 space-y-2">
                          {q.options.map((opt, idx) => {
                            const isCorrect = idx === correctIdx;
                            const isUserPick = idx === selectedIdx;
                            return (
                              <div
                                key={idx}
                                className={`flex items-start gap-2.5 rounded-xl border p-3 text-sm ${
                                  isCorrect
                                    ? 'border-emerald-300 bg-emerald-50/80 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100'
                                    : isUserPick
                                    ? 'border-rose-300 bg-rose-50/80 text-rose-950 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100'
                                    : 'border-slate-200/80 bg-slate-50/40 text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                                }`}
                              >
                                <span
                                  className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-bold ${
                                    isCorrect
                                      ? 'bg-emerald-600 text-white'
                                      : isUserPick
                                      ? 'bg-rose-600 text-white'
                                      : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                  }`}
                                >
                                  {OPTION_LETTERS[idx] ?? idx + 1}
                                </span>
                                <span className="flex-1">{opt}</span>
                                {isCorrect && (
                                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                                )}
                                {isUserPick && !isCorrect && (
                                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {q.explanation && (
                          <div className="mt-3.5 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3.5 text-sm leading-relaxed text-slate-800 dark:border-indigo-900/50 dark:bg-indigo-950/30 dark:text-indigo-100">
                            <span className="font-bold text-indigo-700 dark:text-indigo-300">
                              ব্যাখ্যা:{' '}
                            </span>
                            <span className="whitespace-pre-line">{q.explanation}</span>
                          </div>
                        )}
                      </article>
                    ))
                  )}
                </div>
              )}

              {/* Leaderboard Tab */}
              {resultTab === 'leaderboard' && (
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
                  {!user ? (
                    <div className="p-8 text-center">
                      <Trophy className="mx-auto h-10 w-10 text-amber-500" />
                      <h3 className="mt-3 text-base font-bold">লিডারবোর্ড দেখতে সাইন-ইন করুন</h3>
                      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                        সাইন-ইন করলে অন্য পরীক্ষার্থীদের র‍্যাংক ও আপনার অবস্থান দেখতে পাবেন।
                      </p>
                      <button
                        type="button"
                        onClick={handleStudentSignIn}
                        className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
                      >
                        <LogIn className="h-4 w-4" />
                        Google দিয়ে সাইন-ইন
                      </button>
                    </div>
                  ) : leaderboardLoading ? (
                    <div className="flex items-center justify-center gap-2 p-8 text-sm text-slate-500">
                      <RefreshCw className="h-4 w-4 animate-spin text-indigo-600" />
                      লিডারবোর্ড লোড হচ্ছে...
                    </div>
                  ) : leaderboardError ? (
                    <div className="p-8 text-center text-sm text-rose-600">{leaderboardError}</div>
                  ) : leaderboardEntries.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500">
                      এখনো কোনো লিডারবোর্ড এন্ট্রি নেই।
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs sm:text-sm">
                        <thead className="bg-slate-50 text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
                          <tr>
                            <th className="px-4 py-3 font-semibold">#</th>
                            <th className="px-4 py-3 font-semibold">নাম</th>
                            <th className="px-3 py-3 text-center font-semibold">সঠিক/ভুল</th>
                            <th className="px-3 py-3 text-center font-semibold">সময়</th>
                            <th className="px-4 py-3 text-right font-semibold">নম্বর</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {leaderboardEntries.map((entry, idx) => {
                            const isMe = user.uid === entry.userId;
                            return (
                              <tr
                                key={entry.userId}
                                className={
                                  isMe ? 'bg-indigo-50/70 dark:bg-indigo-950/40' : undefined
                                }
                              >
                                <td className="px-4 py-3 font-bold">
                                  {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : idx + 1}
                                </td>
                                <td className="px-4 py-3 font-semibold">
                                  {entry.participantName}
                                  {isMe && (
                                    <span className="ml-2 rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                      আপনি
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-3 text-center text-xs">
                                  <span className="font-semibold text-emerald-600">
                                    {entry.correctCount}
                                  </span>{' '}
                                  / <span className="font-semibold text-rose-600">{entry.wrongCount}</span>
                                </td>
                                <td className="px-3 py-3 text-center text-xs text-slate-500">
                                  {formatDuration(entry.durationSecondsUsed)}
                                </td>
                                <td className="px-4 py-3 text-right font-extrabold text-indigo-700 dark:text-indigo-300">
                                  {formatMarks(entry.obtainedMarks)} / {formatMarks(entry.totalMarks)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
      </main>

      {/* Submit Confirmation Modal */}
      {confirmSubmitOpen && activeExam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-lg font-extrabold">পরীক্ষা জমা দেবেন?</h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              মোট <strong>{questions.length}</strong> টি প্রশ্নের মধ্যে{' '}
              <strong className="text-emerald-600">{answeredCount}</strong> টি উত্তর দিয়েছেন এবং{' '}
              <strong className="text-rose-600">{questions.length - answeredCount}</strong> টি বাকি আছে।
            </p>
            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmSubmitOpen(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                ফিরে যান
              </button>
              <button
                type="button"
                onClick={finalizeSubmit}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700"
              >
                <Send className="h-4 w-4" />
                জমা দিন
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
