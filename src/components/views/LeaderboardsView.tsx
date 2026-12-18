import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, Search, Trash2, Trophy } from 'lucide-react';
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
import { SECTION_THEME } from '../../utils/sectionTheme';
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
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [refreshingQuietly, setRefreshingQuietly] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);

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

  const loadLeaderboard = useCallback(
    async (targetRawId: string, currentMode: LeaderboardMode, silent = false) => {
      const docId = sanitizeDocId(targetRawId);
      if (!docId) {
        setExamEntries([]);
        setCourseEntries([]);
        return;
      }
      if (silent) {
        setRefreshingQuietly(true);
      } else {
        setLoadingEntries(true);
      }
      try {
        if (currentMode === 'exam') {
          const rows = await fetchExamLeaderboard(docId);
          setExamEntries(rows);
        } else {
          const rows = await fetchCourseLeaderboard(docId);
          setCourseEntries(rows);
        }
        setLastUpdatedAt(new Date());
      } catch (err) {
        if (!silent) {
          showToast(
            'Failed to load leaderboard',
            'error',
            err instanceof Error ? err.message : undefined
          );
        }
      } finally {
        if (silent) {
          setRefreshingQuietly(false);
        } else {
          setLoadingEntries(false);
        }
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (selectedId) {
      void loadLeaderboard(selectedId, mode);
    }
  }, [selectedId, mode, loadLeaderboard]);

  // Auto-refresh active leaderboard every 30 seconds when enabled and tab is visible
  useEffect(() => {
    if (!autoRefresh || !selectedId) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void loadLeaderboard(selectedId, mode, true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, selectedId, mode, loadLeaderboard]);

  const handleModeSwitch = (nextMode: LeaderboardMode) => {
    setMode(nextMode);
    const defaultId =
      nextMode === 'exam' ? examControls[0]?.examId || '' : courses[0]?.courseId || '';
    setSelectedId(defaultId);
    setManualId(defaultId);
    setExamEntries([]);
    setCourseEntries([]);
    setLastUpdatedAt(null);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const docId = sanitizeDocId(manualId);
    if (!docId) return;
    setSelectedId(docId);
    void loadLeaderboard(docId, mode);
  };

  const escapeCsvCell = (value: string | number | boolean): string => {
    const str = String(value ?? '');
    const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    return `"${neutralized.replace(/"/g, '""')}"`;
  };

  const handleExportCsv = () => {
    const docId = sanitizeDocId(selectedId);
    if (!docId) return;

    let headers: string[] = [];
    let rows: Array<Array<string | number | boolean>> = [];

    if (mode === 'exam') {
      if (examEntries.length === 0) {
        showToast('No leaderboard entries to export', 'info');
        return;
      }
      headers = [
        'Rank',
        'Participant',
        'User ID',
        'Obtained Marks',
        'Total Marks',
        'Correct',
        'Wrong',
        'Skipped',
        'Duration',
        'Result',
        'Attempted At',
      ];
      rows = examEntries.map((entry, idx) => [
        idx + 1,
        entry.participantName,
        entry.userId,
        entry.obtainedMarks,
        entry.totalMarks,
        entry.correctCount,
        entry.wrongCount,
        entry.skippedCount,
        formatDuration(entry.durationSecondsUsed),
        entry.passed ? 'Passed' : 'Failed',
        formatDateTime(entry.attemptedAt),
      ]);
    } else {
      if (courseEntries.length === 0) {
        showToast('No leaderboard entries to export', 'info');
        return;
      }
      headers = [
        'Rank',
        'Participant',
        'User ID',
        'Total Obtained Marks',
        'Total Possible Marks',
        'Exams Participated',
        'Avg Accuracy (%)',
        'Total Duration',
        'Updated At',
      ];
      rows = courseEntries.map((entry, idx) => [
        idx + 1,
        entry.participantName,
        entry.userId,
        entry.totalObtainedMarks,
        entry.totalPossibleMarks,
        entry.examsParticipated,
        entry.avgAccuracyPercent.toFixed(1),
        formatDuration(entry.totalDurationSeconds),
        formatDateTime(entry.updatedAt),
      ]);
    }

    const csvContent =
      '\uFEFF' +
      [headers, ...rows]
        .map((row) => row.map(escapeCsvCell).join(','))
        .join('\r\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `leaderboard_${mode}_${docId}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('Leaderboard CSV exported', 'success', `${rows.length} row(s) downloaded`);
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
      <div className="space-y-3.5 rounded-xl border border-slate-200/85 bg-white p-4 dark:border-slate-800 dark:bg-[#11141B]">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <span className={`inline-flex h-7 w-7 items-center justify-center rounded-lg ${SECTION_THEME.leaderboards.iconChip}`}>
              <Trophy className="h-3.5 w-3.5" />
            </span>
            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => handleModeSwitch('exam')}
                className={`h-7 rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                  mode === 'exam'
                    ? 'bg-orange-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Per-Exam Leaderboard
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('course')}
                className={`h-7 rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                  mode === 'course'
                    ? 'bg-orange-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Course Leaderboard
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {lastUpdatedAt && (
              <span className="mr-1 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                Updated {lastUpdatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            )}
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              aria-pressed={autoRefresh}
              data-tip="Toggle auto-refresh every 30s"
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                autoRefresh
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${autoRefresh && refreshingQuietly ? 'animate-spin' : ''}`}
              />
              {autoRefresh ? 'Auto: On (30s)' : 'Auto: Off'}
            </button>
            <button
              type="button"
              disabled={!selectedId || loadingEntries || refreshingQuietly}
              onClick={() => void loadLeaderboard(selectedId, mode, true)}
              aria-label="Refresh Leaderboard"
              data-tip="Refresh Leaderboard"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshingQuietly ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              disabled={
                !selectedId ||
                loadingEntries ||
                (mode === 'exam' ? examEntries.length === 0 : courseEntries.length === 0)
              }
              onClick={handleExportCsv}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-orange-600 px-3 text-xs font-medium text-white shadow-xs transition-colors hover:bg-orange-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              {mode === 'exam' ? 'Browse Exam Controls' : 'Browse Exam Courses'}
            </label>
            <select
              value={selectedId}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setManualId(e.target.value);
              }}
              className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 focus:border-orange-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-950"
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
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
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
                className="h-8 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="submit"
                aria-label="Load Leaderboard"
                data-tip="Load Leaderboard"
                className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${SECTION_THEME.leaderboards.solidBtn}`}
              >
                <Search className="h-3.5 w-3.5" />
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
              No entries in {activeDocId}.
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
                        <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                          {entry.userId}
                        </p>
                      </td>
                      <td
                        className={`${EXCEL_TD} text-right font-semibold text-zinc-900 tabular-nums whitespace-nowrap dark:text-zinc-100`}
                      >
                        {entry.obtainedMarks} / {entry.totalMarks}
                      </td>
                      <td
                        className={`${EXCEL_TD} text-right text-zinc-600 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                      >
                        {entry.correctCount} / {entry.wrongCount} / {entry.skippedCount}
                      </td>
                      <td
                        className={`${EXCEL_TD} text-right text-zinc-600 tabular-nums whitespace-nowrap dark:text-zinc-400`}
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
                        className={`${EXCEL_TD} text-right text-[11px] text-zinc-500 tabular-nums whitespace-nowrap dark:text-zinc-400`}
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
                          data-tip="Delete Entry"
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
            No entries in {activeDocId}.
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
                      <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                        {entry.userId}
                      </p>
                    </td>
                    <td
                      className={`${EXCEL_TD} text-right font-semibold text-zinc-900 tabular-nums whitespace-nowrap dark:text-zinc-100`}
                    >
                      {entry.totalObtainedMarks} / {entry.totalPossibleMarks}
                    </td>
                    <td
                      className={`${EXCEL_TD} text-right text-zinc-700 tabular-nums dark:text-zinc-300`}
                    >
                      {entry.examsParticipated}
                    </td>
                    <td
                      className={`${EXCEL_TD} text-right text-zinc-700 tabular-nums dark:text-zinc-300`}
                    >
                      {entry.avgAccuracyPercent.toFixed(1)}%
                    </td>
                    <td
                      className={`${EXCEL_TD} text-right text-zinc-600 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                    >
                      {formatDuration(entry.totalDurationSeconds)}
                    </td>
                    <td
                      className={`${EXCEL_TD} text-right text-[11px] text-zinc-500 tabular-nums whitespace-nowrap dark:text-zinc-400`}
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
                        data-tip="Delete Entry"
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
