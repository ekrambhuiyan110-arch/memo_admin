import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Trash2,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import {
  deleteCourseLeaderboardEntry,
  deleteExamLeaderboardEntry,
  fetchBookAnalytics,
  fetchCourseAnalytics,
  fetchCourseLeaderboard,
  fetchExamAnalytics,
  fetchExamLeaderboard,
  fetchQbAnalytics,
} from '../../services/memorizerService';
import type {
  BookAnalyticsResult,
  ContentCatalogItem,
  CourseAnalyticsResult,
  CourseLeaderboardEntry,
  ExamAnalyticsResult,
  ExamControlItem,
  ExamCourseCatalogItem,
  ExamLeaderboardEntry,
  QbAnalyticsResult,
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
import { formatDateTime, formatDuration } from '../../utils/firestore';
import { ConfirmDialog } from '../ConfirmDialog';
import { StatusBadge } from '../StatusBadge';

/* ============================================================
 * Catalog Item Analytics Drawer (Course / E-Book / Q.Bank)
 * ============================================================ */
interface CatalogItemAnalyticsDrawerProps {
  item: ContentCatalogItem | null;
  users: UserProfile[];
  onClose: () => void;
}

export function CatalogItemAnalyticsDrawer({
  item,
  users,
  onClose,
}: CatalogItemAnalyticsDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [courseStats, setCourseStats] = useState<CourseAnalyticsResult | null>(null);
  const [bookStats, setBookStats] = useState<BookAnalyticsResult | null>(null);
  const [qbStats, setQbStats] = useState<QbAnalyticsResult | null>(null);

  useEffect(() => {
    if (!item) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setCourseStats(null);
    setBookStats(null);
    setQbStats(null);

    const run = async () => {
      try {
        if (item.type === 'course') {
          const res = await fetchCourseAnalytics(item, users);
          if (!cancelled) setCourseStats(res);
        } else if (item.type === 'book') {
          const res = await fetchBookAnalytics(item, users);
          if (!cancelled) setBookStats(res);
        } else if (item.type === 'qb') {
          const res = await fetchQbAnalytics(item, users);
          if (!cancelled) setQbStats(res);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Unable to load cross-user analytics. Ensure updated firestore.rules are deployed.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [item, users]);

  if (!item) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-zinc-950/50 backdrop-blur-[2px]">
      <div
        className="flex h-full w-full max-w-2xl flex-col border-l border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
        role="dialog"
        aria-modal="true"
        aria-labelledby="catalog-analytics-title"
      >
        <div className="flex items-start justify-between gap-3 border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
              <BarChart3 className="h-3.5 w-3.5" />
              <span>
                {item.type === 'course'
                  ? 'Course Learning Analytics'
                  : item.type === 'book'
                    ? 'E-Book Reading Analytics'
                    : item.type === 'qb'
                      ? 'Question Bank Practice Analytics'
                      : 'Article Details'}
              </span>
            </div>
            <h3
              id="catalog-analytics-title"
              className="mt-0.5 truncate font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100"
            >
              {item.title}
            </h3>
            <p className="mt-0.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
              {item.id}
              {item.sheetName ? ` · Sheet: ${item.sheetName}` : ''}
              {item.courseKey ? ` · Key: ${item.courseKey}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            data-tip="Close"
            className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            aria-label="Close analytics drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 dark:border-amber-900/50 dark:bg-amber-950/35"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                <div className="text-xs text-amber-900 dark:text-amber-200">
                  <p className="font-semibold">Analytics Query Error</p>
                  <p className="mt-1">{error}</p>
                  <p className="mt-1 text-amber-800 dark:text-amber-300/90">
                    Ensure admin read rules are deployed to Firebase.
                  </p>
                </div>
              </div>
            </div>
          )}

          {loading && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2.5">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-16 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800"
                  />
                ))}
              </div>
              <div className="space-y-2">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-10 animate-pulse rounded-md bg-zinc-100 dark:bg-zinc-800"
                  />
                ))}
              </div>
            </div>
          )}

          {/* Course Analytics */}
          {!loading && item.type === 'course' && courseStats && (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Enrolled Users
                  </p>
                  <p className="mt-0.5 font-display text-xl font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                    {courseStats.totalEnrolled}
                  </p>
                </div>
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Avg Learning %
                  </p>
                  <p className="mt-0.5 font-display text-xl font-semibold text-indigo-600 tabular-nums dark:text-indigo-400">
                    {courseStats.avgLearningPercent}%
                  </p>
                </div>
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Known / Total Words
                  </p>
                  <p className="mt-0.5 font-display text-xl font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                    {courseStats.totalWordsKnown}{' '}
                    <span className="text-xs font-normal text-zinc-500 dark:text-zinc-400">
                      / {courseStats.totalWordsTracked}
                    </span>
                  </p>
                </div>
              </div>

              <div>
                <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Enrolled Learners ({courseStats.users.length})
                </h4>
                {courseStats.users.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-zinc-200 p-6 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                    No learners have enrolled in or synced words for this course yet.
                  </div>
                ) : (
                  <div className={EXCEL_TABLE_WRAPPER}>
                    <div className="overflow-x-auto">
                      <table className={EXCEL_TABLE}>
                        <thead>
                          <tr className={EXCEL_THEAD_ROW}>
                            <th className={EXCEL_TH_INDEX}>#</th>
                            <th className={EXCEL_TH}>Learner</th>
                            <th className={EXCEL_TH}>Enrolled</th>
                            <th className={`${EXCEL_TH} text-right`}>Known</th>
                            <th className={`${EXCEL_TH} text-right`}>%</th>
                          </tr>
                        </thead>
                        <tbody className={EXCEL_TBODY}>
                          {courseStats.users.map((u, idx) => (
                            <tr key={u.uid} className={EXCEL_TR}>
                              <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                              <td className={EXCEL_TD}>
                                <p className="font-medium text-zinc-900 dark:text-zinc-100">
                                  {u.displayName}
                                </p>
                                <p className="truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                                  {u.email}
                                </p>
                              </td>
                              <td
                                className={`${EXCEL_TD} text-[11px] text-zinc-500 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                              >
                                {formatDateTime(u.enrolledAt)}
                              </td>
                              <td
                                className={`${EXCEL_TD} text-right text-zinc-700 tabular-nums whitespace-nowrap dark:text-zinc-300`}
                              >
                                {u.knowCount}/{u.totalWords}
                              </td>
                              <td
                                className={`${EXCEL_TD} text-right font-semibold text-indigo-600 tabular-nums whitespace-nowrap dark:text-indigo-400`}
                              >
                                {u.learningPercent}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {/* E-Book Analytics */}
          {!loading && item.type === 'book' && bookStats && (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Users Who Opened Book
                  </p>
                  <p className="mt-0.5 font-display text-xl font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                    {bookStats.totalReaders}
                  </p>
                </div>
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Avg Reading Progress
                  </p>
                  <p className="mt-0.5 font-display text-xl font-semibold text-indigo-600 tabular-nums dark:text-indigo-400">
                    {bookStats.avgProgressPercent}%
                  </p>
                </div>
              </div>

              <div>
                <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Readers ({bookStats.users.length})
                </h4>
                {bookStats.users.length === 0 ? (
                  <div className="rounded-lg border border-zinc-200 p-6 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                    No readers yet.
                  </div>
                ) : (
                  <div className={EXCEL_TABLE_WRAPPER}>
                    <div className="overflow-x-auto">
                      <table className={EXCEL_TABLE}>
                        <thead>
                          <tr className={EXCEL_THEAD_ROW}>
                            <th className={EXCEL_TH_INDEX}>#</th>
                            <th className={EXCEL_TH}>Reader</th>
                            <th className={`${EXCEL_TH} text-right`}>Pages</th>
                            <th className={`${EXCEL_TH} text-right`}>Progress</th>
                            <th className={`${EXCEL_TH} text-right`}>Last Read</th>
                          </tr>
                        </thead>
                        <tbody className={EXCEL_TBODY}>
                          {bookStats.users.map((r, idx) => (
                            <tr key={r.uid} className={EXCEL_TR}>
                              <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                              <td className={EXCEL_TD}>
                                <p className="font-medium text-zinc-900 dark:text-zinc-100">
                                  {r.displayName}
                                </p>
                                <p className="truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                                  {r.email}
                                </p>
                              </td>
                              <td
                                className={`${EXCEL_TD} text-right text-zinc-700 tabular-nums whitespace-nowrap dark:text-zinc-300`}
                              >
                                {r.lastReadPage}/{r.totalPages || '—'}
                              </td>
                              <td
                                className={`${EXCEL_TD} text-right font-semibold text-indigo-600 tabular-nums whitespace-nowrap dark:text-indigo-400`}
                              >
                                {r.progressPercent}%
                              </td>
                              <td
                                className={`${EXCEL_TD} text-right text-[11px] text-zinc-500 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                              >
                                {formatDateTime(r.updatedAt)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {/* Question Bank Analytics */}
          {!loading && item.type === 'qb' && qbStats && (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Practiced Users
                  </p>
                  <p className="mt-0.5 font-display text-xl font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                    {qbStats.totalPracticedUsers}
                  </p>
                </div>
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Questions Answered
                  </p>
                  <p className="mt-0.5 font-display text-xl font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                    {qbStats.totalQuestionsAnswered}
                  </p>
                </div>
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Avg Accuracy %
                  </p>
                  <p className="mt-0.5 font-display text-xl font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">
                    {qbStats.avgAccuracyPercent}%
                  </p>
                </div>
              </div>

              <div>
                <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Learner Practice Breakdown ({qbStats.users.length})
                </h4>
                {qbStats.users.length === 0 ? (
                  <div className="rounded-lg border border-zinc-200 p-6 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                    No practice records yet.
                  </div>
                ) : (
                  <div className={EXCEL_TABLE_WRAPPER}>
                    <div className="overflow-x-auto">
                      <table className={EXCEL_TABLE}>
                        <thead>
                          <tr className={EXCEL_THEAD_ROW}>
                            <th className={EXCEL_TH_INDEX}>#</th>
                            <th className={EXCEL_TH}>Learner</th>
                            <th className={`${EXCEL_TH} text-right`}>Answered</th>
                            <th className={`${EXCEL_TH} text-right`}>Correct</th>
                            <th className={`${EXCEL_TH} text-right`}>Accuracy</th>
                          </tr>
                        </thead>
                        <tbody className={EXCEL_TBODY}>
                          {qbStats.users.map((p, idx) => (
                            <tr key={p.uid} className={EXCEL_TR}>
                              <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                              <td className={EXCEL_TD}>
                                <p className="font-medium text-zinc-900 dark:text-zinc-100">
                                  {p.displayName}
                                </p>
                                <p className="truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                                  {p.email}
                                </p>
                              </td>
                              <td
                                className={`${EXCEL_TD} text-right text-zinc-700 tabular-nums dark:text-zinc-300`}
                              >
                                {p.answeredCount}
                              </td>
                              <td
                                className={`${EXCEL_TD} text-right text-zinc-700 tabular-nums dark:text-zinc-300`}
                              >
                                {p.correctCount}
                              </td>
                              <td
                                className={`${EXCEL_TD} text-right font-semibold text-emerald-600 tabular-nums dark:text-emerald-400`}
                              >
                                {p.accuracyPercent}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {!loading && item.type === 'article' && (
            <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-4 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
              <p className="font-medium text-zinc-900 dark:text-zinc-100">
                Article Catalog Entry
              </p>
              <p className="mt-1">Category: {item.category || 'General'}</p>
              <p className="mt-1 break-all text-[11px] text-zinc-500 dark:text-zinc-400">
                {item.sourceUrl || 'No URL'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================
 * Exam Course / Exam Analytics & Leaderboard Drawer
 * ============================================================ */
interface ExamAnalyticsDrawerProps {
  target:
    | { kind: 'course'; course: ExamCourseCatalogItem }
    | { kind: 'exam'; exam: ExamControlItem }
    | null;
  courseExams?: ExamControlItem[];
  users: UserProfile[];
  onClose: () => void;
}

export function ExamAnalyticsDrawer({
  target,
  courseExams,
  users,
  onClose,
}: ExamAnalyticsDrawerProps) {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'participants' | 'subjects' | 'enrolled' | 'leaderboard'>(
    'participants'
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<ExamAnalyticsResult | null>(null);
  const [examLeaderboard, setExamLeaderboard] = useState<ExamLeaderboardEntry[]>([]);
  const [courseLeaderboard, setCourseLeaderboard] = useState<CourseLeaderboardEntry[]>([]);
  const [removingEntryUid, setRemovingEntryUid] = useState<string | null>(null);
  const [confirmRemoveUid, setConfirmRemoveUid] = useState<{
    userId: string;
    name: string;
  } | null>(null);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setAnalytics(null);
    setExamLeaderboard([]);
    setCourseLeaderboard([]);

    const run = async () => {
      try {
        const [stats, lb] = await Promise.all([
          fetchExamAnalytics({
            course: target.kind === 'course' ? target.course : undefined,
            exam: target.kind === 'exam' ? target.exam : undefined,
            courseExams,
            users,
          }),
          target.kind === 'exam'
            ? fetchExamLeaderboard(target.exam.examId)
            : fetchCourseLeaderboard(target.course.courseId),
        ]);

        if (cancelled) return;
        setAnalytics(stats);
        if (target.kind === 'exam') {
          setExamLeaderboard(lb as ExamLeaderboardEntry[]);
        } else {
          setCourseLeaderboard(lb as CourseLeaderboardEntry[]);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load exam analytics.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [target, courseExams, users]);

  if (!target) return null;

  const title = target.kind === 'course' ? target.course.title : target.exam.title;
  const subId = target.kind === 'course' ? target.course.courseId : target.exam.examId;

  const handleConfirmRemoveLeaderboardEntry = async () => {
    if (!confirmRemoveUid) return;
    setRemovingEntryUid(confirmRemoveUid.userId);
    try {
      if (target.kind === 'exam') {
        await deleteExamLeaderboardEntry(target.exam.examId, confirmRemoveUid.userId);
        setExamLeaderboard((prev) => prev.filter((e) => e.userId !== confirmRemoveUid.userId));
      } else {
        await deleteCourseLeaderboardEntry(target.course.courseId, confirmRemoveUid.userId);
        setCourseLeaderboard((prev) => prev.filter((e) => e.userId !== confirmRemoveUid.userId));
      }
      showToast('Leaderboard entry removed', 'success', confirmRemoveUid.name);
      setConfirmRemoveUid(null);
    } catch (err) {
      showToast('Remove failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setRemovingEntryUid(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-zinc-950/50 backdrop-blur-[2px]">
      <div
        className="flex h-full w-full max-w-2xl flex-col border-l border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
        role="dialog"
        aria-modal="true"
        aria-labelledby="exam-analytics-title"
      >
        <div className="flex items-start justify-between gap-3 border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
              <Trophy className="h-3.5 w-3.5" />
              <span>
                {target.kind === 'course'
                  ? 'Exam Course Group Analytics'
                  : 'Exam Analytics & Ranks'}
              </span>
            </div>
            <h3
              id="exam-analytics-title"
              className="mt-0.5 truncate font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100"
            >
              {title}
            </h3>
            <p className="mt-0.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
              {subId}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            data-tip="Close"
            className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            aria-label="Close exam analytics drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200"
            >
              {error}
            </div>
          )}

          {loading ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-16 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800"
                  />
                ))}
              </div>
              <div className="h-44 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800" />
            </div>
          ) : (
            analytics && (
              <>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      Enrolled
                    </p>
                    <p className="mt-0.5 font-display text-lg font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                      {analytics.enrolledCount}
                    </p>
                  </div>
                  <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      Participated
                    </p>
                    <p className="mt-0.5 font-display text-lg font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                      {analytics.participatedCount}
                    </p>
                  </div>
                  <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      Avg Marks
                    </p>
                    <p className="mt-0.5 font-display text-lg font-semibold text-indigo-600 tabular-nums dark:text-indigo-400">
                      {analytics.avgScorePercent}%
                    </p>
                  </div>
                  <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      Pass Rate
                    </p>
                    <p className="mt-0.5 font-display text-lg font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">
                      {analytics.passRatePercent}%
                    </p>
                  </div>
                </div>

                {/* Segmented Tabs */}
                <div className="flex flex-wrap items-center gap-0.5 rounded-md bg-zinc-100 p-0.5 dark:bg-zinc-950">
                  <button
                    type="button"
                    onClick={() => setTab('participants')}
                    className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      tab === 'participants'
                        ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                        : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Participated ({analytics.participants.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('subjects')}
                    className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      tab === 'subjects'
                        ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                        : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                    }`}
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    Subjects ({analytics.subjectBreakdown.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('enrolled')}
                    className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      tab === 'enrolled'
                        ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                        : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                    }`}
                  >
                    <Users className="h-3.5 w-3.5" />
                    Enrolled ({analytics.enrolledUsers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('leaderboard')}
                    className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      tab === 'leaderboard'
                        ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                        : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                    }`}
                  >
                    <Trophy className="h-3.5 w-3.5" />
                    Leaderboard (
                    {target.kind === 'exam' ? examLeaderboard.length : courseLeaderboard.length})
                  </button>
                </div>

                {tab === 'participants' &&
                  (analytics.participants.length === 0 ? (
                    <div className="rounded-lg border border-zinc-200 p-6 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                      No exam attempts yet.
                    </div>
                  ) : (
                    <div className={EXCEL_TABLE_WRAPPER}>
                      <div className="overflow-x-auto">
                        <table className={EXCEL_TABLE}>
                          <thead>
                            <tr className={EXCEL_THEAD_ROW}>
                              <th className={EXCEL_TH_INDEX}>#</th>
                              <th className={EXCEL_TH}>Participant</th>
                              <th className={`${EXCEL_TH} text-right`}>Marks</th>
                              <th className={EXCEL_TH}>Result</th>
                              <th className={`${EXCEL_TH} text-right`}>Attempted</th>
                            </tr>
                          </thead>
                          <tbody className={EXCEL_TBODY}>
                            {analytics.participants.map((p, idx) => (
                              <tr key={`${p.uid}-${idx}`} className={EXCEL_TR}>
                                <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                                <td className={EXCEL_TD}>
                                  <p className="font-medium text-zinc-900 dark:text-zinc-100">
                                    {p.displayName}
                                  </p>
                                  <p className="truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                                    {p.email} · {p.examTitle}
                                    {p.subject ? ` · ${p.subject}` : ''}
                                  </p>
                                </td>
                                <td
                                  className={`${EXCEL_TD} text-right text-zinc-800 tabular-nums whitespace-nowrap dark:text-zinc-200`}
                                >
                                  {p.obtainedMarks}/{p.totalMarks} ({p.scorePercent}%)
                                </td>
                                <td className={`${EXCEL_TD} whitespace-nowrap`}>
                                  <StatusBadge
                                    tone={p.passed ? 'passed' : 'failed'}
                                    label={p.passed ? 'Passed' : 'Failed'}
                                  />
                                </td>
                                <td
                                  className={`${EXCEL_TD} text-right text-[11px] text-zinc-500 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                                >
                                  {formatDateTime(p.attemptedAt)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}

                {tab === 'subjects' &&
                  (analytics.subjectBreakdown.length === 0 ? (
                    <div className="rounded-lg border border-zinc-200 p-6 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                      No subject-wise exam data available yet.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {analytics.hasAttemptLevelSubjects
                          ? 'Aggregated from per-subject attempt results submitted by students.'
                          : target.kind === 'course'
                            ? 'Grouped by exam subject across this course. Multi-subject attempts with per-subject scores also split automatically.'
                            : 'Grouped by exam subject. Multi-subject attempts with subjectStats will split automatically when submitted.'}
                      </p>
                      <div className={EXCEL_TABLE_WRAPPER}>
                        <div className="overflow-x-auto">
                          <table className={EXCEL_TABLE}>
                            <thead>
                              <tr className={EXCEL_THEAD_ROW}>
                                <th className={EXCEL_TH_INDEX}>#</th>
                                <th className={EXCEL_TH}>Subject</th>
                                {target.kind === 'course' && (
                                  <th className={`${EXCEL_TH} text-right`}>Exams</th>
                                )}
                                <th className={`${EXCEL_TH} text-right`}>Attempts</th>
                                <th className={`${EXCEL_TH} text-right`}>Avg Score</th>
                                <th className={`${EXCEL_TH} text-right`}>Pass Rate</th>
                                <th className={`${EXCEL_TH} text-right`}>C / W / S</th>
                              </tr>
                            </thead>
                            <tbody className={EXCEL_TBODY}>
                              {analytics.subjectBreakdown.map((sb, idx) => {
                                const hasCounts = sb.correctCount !== undefined;
                                return (
                                  <tr key={sb.subject} className={EXCEL_TR}>
                                    <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                                    <td className={EXCEL_TD}>
                                      <p className="font-medium text-zinc-900 dark:text-zinc-100">
                                        {sb.subject}
                                      </p>
                                      {sb.attemptCount > 0 && (
                                        <div className="mt-1 flex items-center gap-2">
                                          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                                            <div
                                              className="h-full rounded-full bg-indigo-500"
                                              style={{
                                                width: `${Math.max(0, Math.min(100, sb.avgScorePercent))}%`,
                                              }}
                                            />
                                          </div>
                                          <span className="text-[10px] text-zinc-500 tabular-nums dark:text-zinc-400">
                                            {sb.totalObtainedMarks}/{sb.totalPossibleMarks}
                                          </span>
                                        </div>
                                      )}
                                    </td>
                                    {target.kind === 'course' && (
                                      <td
                                        className={`${EXCEL_TD} text-right text-zinc-700 tabular-nums whitespace-nowrap dark:text-zinc-300`}
                                      >
                                        {sb.examCount}
                                      </td>
                                    )}
                                    <td
                                      className={`${EXCEL_TD} text-right text-zinc-800 tabular-nums whitespace-nowrap dark:text-zinc-200`}
                                    >
                                      {sb.attemptCount}
                                    </td>
                                    <td
                                      className={`${EXCEL_TD} text-right font-semibold text-indigo-600 tabular-nums whitespace-nowrap dark:text-indigo-400`}
                                    >
                                      {sb.attemptCount > 0 ? `${sb.avgScorePercent}%` : '—'}
                                    </td>
                                    <td
                                      className={`${EXCEL_TD} text-right text-emerald-600 tabular-nums whitespace-nowrap dark:text-emerald-400`}
                                    >
                                      {sb.attemptCount > 0 ? `${sb.passRatePercent}%` : '—'}
                                    </td>
                                    <td
                                      className={`${EXCEL_TD} text-right text-[11px] text-zinc-600 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                                    >
                                      {hasCounts
                                        ? `${sb.correctCount ?? 0} / ${sb.wrongCount ?? 0} / ${sb.skippedCount ?? 0}`
                                        : '—'}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  ))}

                {tab === 'enrolled' &&
                  (analytics.enrolledUsers.length === 0 ? (
                    <div className="rounded-lg border border-zinc-200 p-6 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                      No enrolled users yet.
                    </div>
                  ) : (
                    <div className={EXCEL_TABLE_WRAPPER}>
                      <div className="overflow-x-auto">
                        <table className={EXCEL_TABLE}>
                          <thead>
                            <tr className={EXCEL_THEAD_ROW}>
                              <th className={EXCEL_TH_INDEX}>#</th>
                              <th className={EXCEL_TH}>Learner</th>
                              <th className={`${EXCEL_TH} text-right`}>Enrolled Date</th>
                            </tr>
                          </thead>
                          <tbody className={EXCEL_TBODY}>
                            {analytics.enrolledUsers.map((u, idx) => (
                              <tr key={u.uid} className={EXCEL_TR}>
                                <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                                <td className={EXCEL_TD}>
                                  <p className="font-medium text-zinc-900 dark:text-zinc-100">
                                    {u.displayName}
                                  </p>
                                  <p className="truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                                    {u.email}
                                  </p>
                                </td>
                                <td
                                  className={`${EXCEL_TD} text-right text-[11px] text-zinc-500 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                                >
                                  {formatDateTime(u.enrolledAt)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}

                {tab === 'leaderboard' &&
                  (target.kind === 'exam' ? (
                    examLeaderboard.length === 0 ? (
                      <div className="rounded-lg border border-zinc-200 p-6 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                        No leaderboard entries yet.
                      </div>
                    ) : (
                      <div className={EXCEL_TABLE_WRAPPER}>
                        <div className="overflow-x-auto">
                          <table className={EXCEL_TABLE}>
                            <thead>
                              <tr className={EXCEL_THEAD_ROW}>
                                <th className={EXCEL_TH_INDEX}>#</th>
                                <th className={EXCEL_TH}>Participant</th>
                                <th className={`${EXCEL_TH} text-right`}>Marks</th>
                                <th className={`${EXCEL_TH} text-right`}>Time</th>
                                <th className={`${EXCEL_TH} text-right`}>Action</th>
                              </tr>
                            </thead>
                            <tbody className={EXCEL_TBODY}>
                              {examLeaderboard.map((entry, idx) => (
                                <tr key={entry.userId} className={EXCEL_TR}>
                                  <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                                  <td className={EXCEL_TD}>
                                    <p className="font-medium text-zinc-900 dark:text-zinc-100">
                                      {entry.participantName}
                                    </p>
                                    <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                                      {entry.userId}
                                    </p>
                                  </td>
                                  <td
                                    className={`${EXCEL_TD} text-right font-semibold text-zinc-800 tabular-nums whitespace-nowrap dark:text-zinc-200`}
                                  >
                                    {entry.obtainedMarks}/{entry.totalMarks}
                                  </td>
                                  <td
                                    className={`${EXCEL_TD} text-right text-zinc-500 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                                  >
                                    {formatDuration(entry.durationSecondsUsed)}
                                  </td>
                                  <td className={`${EXCEL_TD} text-right`}>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmRemoveUid({
                                          userId: entry.userId,
                                          name: entry.participantName,
                                        })
                                      }
                                      className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-red-900/60 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                                      data-tip="Remove Entry"
                                      aria-label={`Remove ${entry.participantName}`}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )
                  ) : courseLeaderboard.length === 0 ? (
                    <div className="rounded-lg border border-zinc-200 p-6 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                      No course leaderboard entries yet.
                    </div>
                  ) : (
                    <div className={EXCEL_TABLE_WRAPPER}>
                      <div className="overflow-x-auto">
                        <table className={EXCEL_TABLE}>
                          <thead>
                            <tr className={EXCEL_THEAD_ROW}>
                              <th className={EXCEL_TH_INDEX}>#</th>
                              <th className={EXCEL_TH}>Participant</th>
                              <th className={`${EXCEL_TH} text-right`}>Total Marks</th>
                              <th className={`${EXCEL_TH} text-right`}>Accuracy</th>
                              <th className={`${EXCEL_TH} text-right`}>Action</th>
                            </tr>
                          </thead>
                          <tbody className={EXCEL_TBODY}>
                            {courseLeaderboard.map((entry, idx) => (
                              <tr key={entry.userId} className={EXCEL_TR}>
                                <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                                <td className={EXCEL_TD}>
                                  <p className="font-medium text-zinc-900 dark:text-zinc-100">
                                    {entry.participantName}
                                  </p>
                                  <p className="text-[10px] text-zinc-500 tabular-nums dark:text-zinc-400">
                                    {entry.examsParticipated} exam(s)
                                  </p>
                                </td>
                                <td
                                  className={`${EXCEL_TD} text-right font-semibold text-zinc-800 tabular-nums whitespace-nowrap dark:text-zinc-200`}
                                >
                                  {entry.totalObtainedMarks}/{entry.totalPossibleMarks}
                                </td>
                                <td
                                  className={`${EXCEL_TD} text-right text-emerald-600 tabular-nums whitespace-nowrap dark:text-emerald-400`}
                                >
                                  {entry.avgAccuracyPercent.toFixed(1)}%
                                </td>
                                <td className={`${EXCEL_TD} text-right`}>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmRemoveUid({
                                        userId: entry.userId,
                                        name: entry.participantName,
                                      })
                                    }
                                    className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-red-900/60 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                                    data-tip="Remove Entry"
                                    aria-label={`Remove ${entry.participantName}`}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
              </>
            )
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmRemoveUid)}
        title="Remove leaderboard entry?"
        description={`Remove "${confirmRemoveUid?.name}" from this live leaderboard?`}
        confirmLabel="Remove Entry"
        loading={Boolean(removingEntryUid)}
        onConfirm={handleConfirmRemoveLeaderboardEntry}
        onCancel={() => setConfirmRemoveUid(null)}
      />
    </div>
  );
}
