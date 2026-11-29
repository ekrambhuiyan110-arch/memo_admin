import { useEffect, useState } from 'react';
import { Search, Trash2, Trophy } from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import {
  deleteCourseLeaderboardEntry,
  deleteExamLeaderboardEntry,
  fetchCourseLeaderboard,
  fetchExamLeaderboard,
} from '../../services/memorizerService';
import type {
  CourseLeaderboardEntry,
  ExamControlItem,
  ExamCourseCatalogItem,
  ExamLeaderboardEntry,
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
import { formatDateTime, formatDuration, sanitizeDocId } from '../../utils/firestore';
import { ConfirmDialog } from '../ConfirmDialog';
import { StatusBadge } from '../StatusBadge';

type LeaderboardMode = 'exam' | 'course';

interface LeaderboardsViewProps {
  initialExamId?: string | null;
  courses: ExamCourseCatalogItem[];
  examControls: ExamControlItem[];
}

export function LeaderboardsView({
  initialExamId,
  courses,
  examControls,
}: LeaderboardsViewProps) {
  const { showToast } = useToast();
  const [mode, setMode] = useState<LeaderboardMode>('exam');

  const [selectedId, setSelectedId] = useState<string>(initialExamId || '');
  const [manualId, setManualId] = useState<string>(initialExamId || '');
  const [loadingEntries, setLoadingEntries] = useState(false);

  const [examEntries, setExamEntries] = useState<ExamLeaderboardEntry[]>([]);
  const [courseEntries, setCourseEntries] = useState<CourseLeaderboardEntry[]>([]);

  const [deletingTarget, setDeletingTarget] = useState<{
    userId: string;
    participantName: string;
  } | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  useEffect(() => {
    if (initialExamId) {
      setMode('exam');
      setSelectedId(initialExamId);
      setManualId(initialExamId);
    }
  }, [initialExamId]);

  useEffect(() => {
    if (mode === 'exam' && !selectedId && examControls.length > 0) {
      setSelectedId(examControls[0].examId);
      setManualId(examControls[0].examId);
    } else if (mode === 'course' && !selectedId && courses.length > 0) {
      setSelectedId(courses[0].courseId);
      setManualId(courses[0].courseId);
    }
  }, [mode, selectedId, examControls, courses]);

  const loadLeaderboard = async (targetRawId: string, currentMode: LeaderboardMode) => {
    const docId = sanitizeDocId(targetRawId);
    if (!docId) {
      setExamEntries([]);
      setCourseEntries([]);
      return;
    }
    setLoadingEntries(true);
    try {
      if (currentMode === 'exam') {
        const rows = await fetchExamLeaderboard(docId);
        setExamEntries(rows);
      } else {
        const rows = await fetchCourseLeaderboard(docId);
        setCourseEntries(rows);
      }
    } catch (err) {
      showToast(
        'Failed to load leaderboard',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setLoadingEntries(false);
    }
  };

  useEffect(() => {
    if (selectedId) {
      loadLeaderboard(selectedId, mode);
    }
  }, [selectedId, mode]);

  const handleModeSwitch = (nextMode: LeaderboardMode) => {
    setMode(nextMode);
    const defaultId =
      nextMode === 'exam' ? examControls[0]?.examId || '' : courses[0]?.courseId || '';
    setSelectedId(defaultId);
    setManualId(defaultId);
    setExamEntries([]);
    setCourseEntries([]);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const docId = sanitizeDocId(manualId);
    if (!docId) return;
    setSelectedId(docId);
    loadLeaderboard(docId, mode);
  };

  const handleDeleteConfirm = async () => {
    if (!deletingTarget || !selectedId) return;
    setDeletingBusy(true);
    try {
      if (mode === 'exam') {
        await deleteExamLeaderboardEntry(selectedId, deletingTarget.userId);
        setExamEntries((prev) => prev.filter((e) => e.userId !== deletingTarget.userId));
      } else {
        await deleteCourseLeaderboardEntry(selectedId, deletingTarget.userId);
        setCourseEntries((prev) => prev.filter((e) => e.userId !== deletingTarget.userId));
      }
      showToast(
        'Leaderboard entry removed',
        'success',
        deletingTarget.participantName || deletingTarget.userId
      );
      setDeletingTarget(null);
    } catch (err) {
      showToast('Delete failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setDeletingBusy(false);
    }
  };

  const activeDocId = sanitizeDocId(selectedId);

  return (
    <div className="space-y-3.5">
      <div className="rounded-lg border border-zinc-200 bg-white p-3.5 space-y-3 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-0.5 self-start rounded-md bg-zinc-100 p-0.5 dark:bg-zinc-950">
            <button
              type="button"
              onClick={() => handleModeSwitch('exam')}
              className={`h-7 rounded px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'exam'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              Per-Exam Leaderboard
            </button>
            <button
              type="button"
              onClick={() => handleModeSwitch('course')}
              className={`h-7 rounded px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'course'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              Course Leaderboard
            </button>
          </div>

          {activeDocId && (
            <p className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
              {mode === 'exam'
                ? `examLeaderboards/${activeDocId}/entries`
                : `examCourseLeaderboards/${activeDocId}/entries`}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
              {mode === 'exam' ? 'Browse Exam Controls' : 'Browse Exam Courses'}
            </label>
            <select
              value={selectedId}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setManualId(e.target.value);
              }}
              className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-xs font-medium text-zinc-800 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:bg-zinc-950"
            >
              <option value="">
                {mode === 'exam' ? 'Select an exam...' : 'Select a course...'}
              </option>
              {mode === 'exam'
                ? examControls.map((ex) => (
                    <option key={ex.examId} value={ex.examId}>
                      #{ex.serialNumber} {ex.title} ({ex.examId})
                    </option>
                  ))
                : courses.map((c) => (
                    <option key={c.courseId} value={c.courseId}>
                      {c.title} ({c.courseId})
                    </option>
                  ))}
            </select>
          </div>

          <form onSubmit={handleManualSubmit}>
            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
              Or Enter Raw / Sanitized {mode === 'exam' ? 'Exam ID' : 'Course ID'}
            </label>
            <div className="mt-1 flex gap-2">
              <input
                type="text"
                value={manualId}
                onChange={(e) => setManualId(e.target.value)}
                placeholder={
                  mode === 'exam' ? 'e.g. bcs47/exam-01' : 'e.g. bcs_47_preliminary'
                }
                className="h-8 flex-1 rounded-md border border-zinc-200 bg-white px-2.5 font-mono text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
              <button
                type="submit"
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700 whitespace-nowrap"
              >
                <Search className="h-3.5 w-3.5" />
                Load
              </button>
            </div>
          </form>
        </div>
      </div>

      <div className={EXCEL_TABLE_WRAPPER}>
        {!activeDocId ? (
          <div className="p-8 text-center">
            <Trophy className="mx-auto h-6 w-6 text-zinc-300 dark:text-zinc-600" />
            <p className="mt-2 text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Select a {mode === 'exam' ? 'Exam' : 'Course'} above.
            </p>
          </div>
        ) : loadingEntries ? (
          <div className="space-y-2 p-3.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-7 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
            ))}
          </div>
        ) : mode === 'exam' ? (
          examEntries.length === 0 ? (
            <div className="p-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
              No entries in <span className="font-mono">{activeDocId}</span>.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className={EXCEL_TABLE}>
                <thead>
                  <tr className={EXCEL_THEAD_ROW}>
                    <th className={EXCEL_TH_INDEX}>#</th>
                    <th className={EXCEL_TH}>Participant</th>
                    <th className={`${EXCEL_TH} text-right`}>Marks</th>
                    <th className={`${EXCEL_TH} text-right`}>C / W / S</th>
                    <th className={`${EXCEL_TH} text-right`}>Duration</th>
                    <th className={EXCEL_TH}>Result</th>
                    <th className={`${EXCEL_TH} text-right`}>Attempted</th>
                    <th className={`${EXCEL_TH} text-right`}>Action</th>
                  </tr>
                </thead>
                <tbody className={EXCEL_TBODY}>
                  {examEntries.map((entry, idx) => (
                    <tr key={entry.userId} className={EXCEL_TR}>
                      <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                      <td className={EXCEL_TD}>
                        <p className="font-medium text-zinc-900 dark:text-zinc-100">
                          {entry.participantName}
                        </p>
                        <p className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                          {entry.userId}
                        </p>
                      </td>
                      <td
                        className={`${EXCEL_TD} text-right font-mono font-semibold text-zinc-900 tabular-nums whitespace-nowrap dark:text-zinc-100`}
                      >
                        {entry.obtainedMarks} / {entry.totalMarks}
                      </td>
                      <td
                        className={`${EXCEL_TD} text-right font-mono text-zinc-600 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                      >
                        {entry.correctCount} / {entry.wrongCount} / {entry.skippedCount}
                      </td>
                      <td
                        className={`${EXCEL_TD} text-right font-mono text-zinc-600 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                      >
                        {formatDuration(entry.durationSecondsUsed)}
                      </td>
                      <td className={`${EXCEL_TD} whitespace-nowrap`}>
                        <StatusBadge
                          tone={entry.passed ? 'passed' : 'failed'}
                          label={entry.passed ? 'Passed' : 'Failed'}
                        />
                      </td>
                      <td
                        className={`${EXCEL_TD} text-right font-mono text-[11px] text-zinc-500 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                      >
                        {formatDateTime(entry.attemptedAt)}
                      </td>
                      <td className={`${EXCEL_TD} text-right`}>
                        <button
                          type="button"
                          onClick={() =>
                            setDeletingTarget({
                              userId: entry.userId,
                              participantName: entry.participantName,
                            })
                          }
                          className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-500 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                          title="Delete entry"
                          aria-label={`Delete entry for ${entry.participantName}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : courseEntries.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
            No entries in <span className="font-mono">{activeDocId}</span>.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className={EXCEL_TABLE}>
              <thead>
                <tr className={EXCEL_THEAD_ROW}>
                  <th className={EXCEL_TH_INDEX}>#</th>
                  <th className={EXCEL_TH}>Participant</th>
                  <th className={`${EXCEL_TH} text-right`}>Total Marks</th>
                  <th className={`${EXCEL_TH} text-right`}>Exams</th>
                  <th className={`${EXCEL_TH} text-right`}>Accuracy</th>
                  <th className={`${EXCEL_TH} text-right`}>Duration</th>
                  <th className={`${EXCEL_TH} text-right`}>Updated</th>
                  <th className={`${EXCEL_TH} text-right`}>Action</th>
                </tr>
              </thead>
              <tbody className={EXCEL_TBODY}>
                {courseEntries.map((entry, idx) => (
                  <tr key={entry.userId} className={EXCEL_TR}>
                    <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                    <td className={EXCEL_TD}>
                      <p className="font-medium text-zinc-900 dark:text-zinc-100">
                        {entry.participantName}
                      </p>
                      <p className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                        {entry.userId}
                      </p>
                    </td>
                    <td
                      className={`${EXCEL_TD} text-right font-mono font-semibold text-zinc-900 tabular-nums whitespace-nowrap dark:text-zinc-100`}
                    >
                      {entry.totalObtainedMarks} / {entry.totalPossibleMarks}
                    </td>
                    <td
                      className={`${EXCEL_TD} text-right font-mono text-zinc-700 tabular-nums dark:text-zinc-300`}
                    >
                      {entry.examsParticipated}
                    </td>
                    <td
                      className={`${EXCEL_TD} text-right font-mono text-zinc-700 tabular-nums dark:text-zinc-300`}
                    >
                      {entry.avgAccuracyPercent.toFixed(1)}%
                    </td>
                    <td
                      className={`${EXCEL_TD} text-right font-mono text-zinc-600 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                    >
                      {formatDuration(entry.totalDurationSeconds)}
                    </td>
                    <td
                      className={`${EXCEL_TD} text-right font-mono text-[11px] text-zinc-500 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                    >
                      {formatDateTime(entry.updatedAt)}
                    </td>
                    <td className={`${EXCEL_TD} text-right`}>
                      <button
                        type="button"
                        onClick={() =>
                          setDeletingTarget({
                            userId: entry.userId,
                            participantName: entry.participantName,
                          })
                        }
                        className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-500 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                        title="Delete entry"
                        aria-label={`Delete entry for ${entry.participantName}`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deletingTarget)}
        title="Delete leaderboard entry?"
        description={`Remove ${deletingTarget?.participantName} (${deletingTarget?.userId}) from this leaderboard? This cannot be undone.`}
        confirmLabel="Remove Entry"
        loading={deletingBusy}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeletingTarget(null)}
      />
    </div>
  );
}
