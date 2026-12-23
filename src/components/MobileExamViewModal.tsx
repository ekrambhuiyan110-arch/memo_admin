import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  RefreshCw,
  Trophy,
  X,
  XCircle,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAuth } from '../contexts/AuthContext';
import {
  downloadDriveWorkbookBuffer,
  DriveAuthError,
  parseExamQuestionsFromRows,
  parseExamWorkbookBuffer,
  resolveCourseIdMatch,
} from '../services/driveService';
import { fetchCourseLeaderboard, fetchExamAnalytics } from '../services/memorizerService';
import type {
  CourseLeaderboardEntry,
  ExamControlItem,
  ExamCourseCatalogItem,
  ExamParticipantStat,
  ParsedExamQuestion,
  UserProfile,
} from '../types/memorizer';
import { resolveCourseTheme } from '../utils/courseTheme';
import { formatDuration } from '../utils/firestore';
import { StatusBadge, examStatusToTone } from './StatusBadge';

type MobileExamTab = 'Running' | 'Archive' | 'Participated' | 'Routine' | 'Leaderboard';

const TABS: MobileExamTab[] = ['Running', 'Archive', 'Participated', 'Routine', 'Leaderboard'];
const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;

function resolveCorrectIndex(ansRaw: string, optionsCount: number): number {
  const clean = ansRaw.trim().toUpperCase();
  if (!clean) return -1;
  const letterIdx = OPTION_LETTERS.indexOf(clean as (typeof OPTION_LETTERS)[number]);
  if (letterIdx >= 0 && letterIdx < optionsCount) return letterIdx;
  const num = Number(clean);
  if (Number.isInteger(num) && num >= 1 && num <= optionsCount) return num - 1;
  return -1;
}

interface MobileExamViewModalProps {
  course: ExamCourseCatalogItem | null;
  exams: ExamControlItem[];
  users: UserProfile[];
  onClose: () => void;
}

export function MobileExamViewModal({
  course,
  exams,
  users,
  onClose,
}: MobileExamViewModalProps) {
  const { driveAccessToken, clearDriveToken } = useAuth();
  const [activeTab, setActiveTab] = useState<MobileExamTab>('Running');

  const [metaLoading, setMetaLoading] = useState(false);
  const [participants, setParticipants] = useState<ExamParticipantStat[]>([]);
  const [leaderboard, setLeaderboard] = useState<CourseLeaderboardEntry[]>([]);

  const [selectedExam, setSelectedExam] = useState<ExamControlItem | null>(null);
  const [questionsLoading, setQuestionsLoading] = useState(false);
  const [questionsError, setQuestionsError] = useState<string | null>(null);
  const [questions, setQuestions] = useState<ParsedExamQuestion[]>([]);
  const [answersByQid, setAnswersByQid] = useState<Record<string, number>>({});

  const courseExams = useMemo(() => {
    if (!course) return [];
    return exams
      .filter((e) => {
        const cids = e.courseIds?.length ? e.courseIds : [e.courseId];
        return cids.some(
          (rawCid) =>
            rawCid === course.courseId ||
            resolveCourseIdMatch(rawCid, [course]) === course.courseId
        );
      })
      .sort((a, b) => a.serialNumber - b.serialNumber);
  }, [course, exams]);

  const runningExams = useMemo(
    () => courseExams.filter((e) => e.status === 'Running'),
    [courseExams]
  );
  const archiveExams = useMemo(
    () => courseExams.filter((e) => e.status === 'Archive'),
    [courseExams]
  );
  const routineExams = useMemo(
    () =>
      [...courseExams].sort(
        (a, b) =>
          (a.runningDate || '9999-99-99').localeCompare(b.runningDate || '9999-99-99') ||
          a.serialNumber - b.serialNumber
      ),
    [courseExams]
  );

  useEffect(() => {
    if (!course) return;
    setActiveTab('Running');
    setSelectedExam(null);
    setQuestions([]);
    setQuestionsError(null);

    let cancelled = false;
    setMetaLoading(true);
    Promise.all([
      fetchExamAnalytics({ course, users }).catch(() => null),
      fetchCourseLeaderboard(course.courseId).catch(() => []),
    ])
      .then(([analyticsRes, lbRes]) => {
        if (cancelled) return;
        setParticipants(analyticsRes?.participants ?? []);
        setLeaderboard(lbRes ?? []);
      })
      .finally(() => {
        if (!cancelled) setMetaLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [course, users]);

  const handleOpenExamQuestions = async (exam: ExamControlItem) => {
    setSelectedExam(exam);
    setQuestions([]);
    setQuestionsError(null);

    try {
      const saved = window.localStorage.getItem(`memorizer_exam_progress_${exam.examId}`);
      setAnswersByQid(saved ? (JSON.parse(saved) as Record<string, number>) : {});
    } catch {
      setAnswersByQid({});
    }

    const fileRef =
      exam.driveFileId ||
      exam.sourceUrl?.trim() ||
      course?.driveFileId ||
      course?.sourceUrl?.trim();
    if (!fileRef) {
      setQuestionsError('Course workbook URL is not configured.');
      return;
    }

    setQuestionsLoading(true);
    try {
      const buffer = await downloadDriveWorkbookBuffer(fileRef, undefined, driveAccessToken);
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

      setQuestions(resolved);
      if (resolved.length === 0) {
        setQuestionsError(
          exam.sheetName
            ? `No questions found in sheet "${exam.sheetName}".`
            : 'No question rows matched this exam.'
        );
      }
    } catch (err) {
      if (err instanceof DriveAuthError && err.tokenExpired) clearDriveToken();
      setQuestionsError(err instanceof Error ? err.message : 'Unable to load exam questions.');
    } finally {
      setQuestionsLoading(false);
    }
  };

  const handleSelectOption = (questionId: string, optionIdx: number) => {
    if (!selectedExam) return;
    setAnswersByQid((prev) => {
      const next = { ...prev, [questionId]: optionIdx };
      try {
        window.localStorage.setItem(
          `memorizer_exam_progress_${selectedExam.examId}`,
          JSON.stringify(next)
        );
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  if (!course) return null;

  const courseTheme = resolveCourseTheme(course.theme);
  const defaultExamSubject = selectedExam?.subject?.trim() || 'General';

  const marksheetStats = (() => {
    if (!selectedExam || questions.length === 0) return null;
    const pos = selectedExam.marksPerQuestion ?? 1;
    const neg = selectedExam.negativeMark ?? 0;

    let totalAnswered = 0;
    let totalCorrect = 0;
    let totalWrong = 0;
    let totalSkipped = 0;

    const bySubjectMap = new Map<
      string,
      {
        subject: string;
        totalQuestions: number;
        correct: number;
        wrong: number;
        skipped: number;
        obtainedMarks: number;
        totalMarks: number;
      }
    >();

    questions.forEach((q) => {
      const subj = q.subject?.trim() || defaultExamSubject;
      const bucket = bySubjectMap.get(subj) ?? {
        subject: subj,
        totalQuestions: 0,
        correct: 0,
        wrong: 0,
        skipped: 0,
        obtainedMarks: 0,
        totalMarks: 0,
      };
      bucket.totalQuestions += 1;
      bucket.totalMarks += pos;

      const chosen = answersByQid[q.id];
      const correctIdx = resolveCorrectIndex(q.ans, q.options.length);
      if (typeof chosen === 'number') {
        totalAnswered += 1;
        if (chosen === correctIdx) {
          totalCorrect += 1;
          bucket.correct += 1;
          bucket.obtainedMarks += pos;
        } else {
          totalWrong += 1;
          bucket.wrong += 1;
          bucket.obtainedMarks -= neg;
        }
      } else {
        totalSkipped += 1;
        bucket.skipped += 1;
      }

      bySubjectMap.set(subj, bucket);
    });

    const obtainedMarks = totalCorrect * pos - totalWrong * neg;
    const totalMarks = questions.length * pos;
    const subjectBreakdown = Array.from(bySubjectMap.values());

    return {
      totalAnswered,
      totalCorrect,
      totalWrong,
      totalSkipped,
      obtainedMarks,
      totalMarks,
      subjectBreakdown,
    };
  })();

  const renderExamCardList = (list: ExamControlItem[], emptyLabel: string) => {
    if (list.length === 0) {
      return (
        <div className="rounded-lg border border-zinc-200 bg-white px-4 py-8 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
          {emptyLabel}
        </div>
      );
    }
    return (
      <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white divide-y divide-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:divide-zinc-800">
        {list.map((exam) => (
          <div
            key={exam.examId}
            className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-medium text-zinc-400 tabular-nums dark:text-zinc-500">
                  #{exam.serialNumber}
                </span>
                <p className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  {exam.title}
                </p>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-zinc-500 tabular-nums dark:text-zinc-400">
                <span className="font-medium text-zinc-600 dark:text-zinc-300">
                  {exam.subject}
                </span>
                <span>·</span>
                <span>{exam.runningDate || exam.examDate || 'No date'}</span>
                <span>·</span>
                <span>{exam.durationMinutes ?? 30}m</span>
                <span>·</span>
                <span>
                  +{exam.marksPerQuestion ?? 1} / -{exam.negativeMark ?? 0}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleOpenExamQuestions(exam)}
              data-tip="Open Exam"
              aria-label={`Open ${exam.title}`}
              style={{ backgroundColor: courseTheme.accent }}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-white transition-opacity hover:opacity-90"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 p-2 sm:p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex h-[88vh] w-full max-w-[420px] flex-col overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100 shadow-2xl dark:border-zinc-800 dark:bg-zinc-950">
        {/* Top Bar */}
        <header
          style={!selectedExam ? { backgroundColor: courseTheme.tint } : undefined}
          className="border-b border-zinc-200 bg-white px-3.5 pt-3 pb-2.5 dark:border-zinc-800 dark:bg-zinc-900"
        >
          <div className="flex items-center justify-between gap-2">
            {selectedExam ? (
              <button
                type="button"
                onClick={() => setSelectedExam(null)}
                data-tip="Back"
                aria-label="Back to exam list"
                style={{ color: courseTheme.accent }}
                className="inline-flex h-7 w-7 items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
              </button>
            ) : (
              <span
                className="inline-flex items-center gap-1.5 text-[11px] font-medium tabular-nums"
                style={{ color: courseTheme.accent }}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: courseTheme.accent }}
                />
                {courseExams.length} exams
              </span>
            )}

            <h3 className="min-w-0 flex-1 truncate text-center font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              {selectedExam ? selectedExam.title : course.title}
            </h3>

            <button
              type="button"
              onClick={onClose}
              data-tip="Close"
              className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              aria-label="Close mobile exam view"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {!selectedExam && (
            <div className="mt-2.5 grid grid-cols-5 gap-0.5 rounded-md bg-zinc-100 p-0.5 dark:bg-zinc-950">
              {TABS.map((tab) => {
                const active = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveTab(tab)}
                    className={`rounded py-1 text-[10px] font-medium transition-colors truncate px-1 ${
                      active
                        ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                        : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                    }`}
                  >
                    {tab}
                  </button>
                );
              })}
            </div>
          )}
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          {selectedExam ? (
            <>
              <div className="flex items-center justify-between rounded-lg border border-zinc-200 bg-white px-3 py-2 text-[11px] text-zinc-600 tabular-nums dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3 text-zinc-400" />
                  {selectedExam.durationMinutes ?? 30}m
                </span>
                <span>
                  +{selectedExam.marksPerQuestion ?? 1} / -{selectedExam.negativeMark ?? 0}
                </span>
                <span>
                  {Object.keys(answersByQid).length}/{questions.length}
                </span>
              </div>

              {selectedExam.instruction && (
                <div className="rounded-lg border border-indigo-200/80 bg-indigo-50/70 px-3 py-2 text-[11px] leading-relaxed text-indigo-950 dark:border-indigo-900/60 dark:bg-indigo-950/35 dark:text-indigo-200">
                  <span className="font-semibold">Instruction: </span>
                  {selectedExam.instruction}
                </div>
              )}

              {questionsLoading && (
                <div className="rounded-lg border border-zinc-200 bg-white py-10 text-center dark:border-zinc-800 dark:bg-zinc-900">
                  <RefreshCw className="mx-auto h-5 w-5 animate-spin text-indigo-600 dark:text-indigo-400" />
                  <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
                    Loading questions...
                  </p>
                </div>
              )}

              {questionsError && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
                  <span>{questionsError}</span>
                </div>
              )}

              {marksheetStats && marksheetStats.totalAnswered > 0 && (
                <div className="rounded-lg border border-emerald-200/80 bg-white p-3 space-y-2 dark:border-emerald-900/50 dark:bg-zinc-900">
                  <div className="flex items-center justify-between gap-2 border-b border-zinc-100 pb-2 dark:border-zinc-800">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                        Overall Marksheet
                      </p>
                      <p className="text-xs font-bold text-zinc-900 tabular-nums dark:text-zinc-100">
                        {Number(marksheetStats.obtainedMarks.toFixed(2))} /{' '}
                        {Number(marksheetStats.totalMarks.toFixed(2))} Marks
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-[10px] font-medium tabular-nums">
                      <span className="text-emerald-700 dark:text-emerald-400">
                        ✓ {marksheetStats.totalCorrect}
                      </span>
                      <span className="text-red-600 dark:text-red-400">
                        ✕ {marksheetStats.totalWrong}
                      </span>
                      <span className="text-zinc-500 dark:text-zinc-400">
                        – {marksheetStats.totalSkipped}
                      </span>
                    </div>
                  </div>

                  {marksheetStats.subjectBreakdown.length > 1 && (
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                        Subject-wise Result
                      </p>
                      <div className="grid grid-cols-1 gap-1.5">
                        {marksheetStats.subjectBreakdown.map((sb) => (
                          <div
                            key={sb.subject}
                            className="flex items-center justify-between rounded-md border border-zinc-100 bg-zinc-50 px-2.5 py-1.5 text-[11px] dark:border-zinc-800 dark:bg-zinc-950"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-zinc-800 dark:text-zinc-200">
                                {sb.subject}
                              </p>
                              <p className="text-[10px] text-zinc-500 tabular-nums dark:text-zinc-400">
                                ✓{sb.correct} · ✕{sb.wrong} · –{sb.skipped} ({sb.totalQuestions}Q)
                              </p>
                            </div>
                            <span className="shrink-0 font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                              {Number(sb.obtainedMarks.toFixed(2))}/{Number(sb.totalMarks.toFixed(2))}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {!questionsLoading &&
                questions.map((q, qIdx) => {
                  const chosen = answersByQid[q.id];
                  const hasChosen = typeof chosen === 'number';
                  const correctIdx = resolveCorrectIndex(q.ans, q.options.length);

                  return (
                    <div
                      key={q.id}
                      className="rounded-lg border border-zinc-200 bg-white p-3.5 space-y-2.5 dark:border-zinc-800 dark:bg-zinc-900"
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400 tabular-nums dark:text-zinc-500">
                        <span className="flex items-center gap-1.5">
                          <span>Q{qIdx + 1}</span>
                          {q.subject && (
                            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                              {q.subject}
                            </span>
                          )}
                        </span>
                        <span>ID: {q.id}</span>
                      </div>

                      {q.stem && (
                        <div className="rounded-md border border-zinc-200 bg-zinc-50 p-2 text-xs leading-relaxed text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
                          {q.stem}
                        </div>
                      )}

                      <p className="text-xs font-medium leading-snug text-zinc-900 dark:text-zinc-100">
                        {q.question}
                      </p>

                      <div className="space-y-1.5">
                        {q.options.map((optText, optIdx) => {
                          const isSelected = chosen === optIdx;
                          const isCorrect = correctIdx === optIdx;

                          let btnClass =
                            'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800';
                          if (hasChosen) {
                            if (isCorrect) {
                              btnClass =
                                'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200';
                            } else if (isSelected && !isCorrect) {
                              btnClass =
                                'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200';
                            }
                          }

                          return (
                            <button
                              key={optIdx}
                              type="button"
                              onClick={() => handleSelectOption(q.id, optIdx)}
                              className={`flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors ${btnClass}`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <span className="font-semibold text-zinc-500 dark:text-zinc-400">
                                  {OPTION_LETTERS[optIdx]}.
                                </span>
                                <span className="break-words">{optText}</span>
                              </span>
                              {hasChosen && isCorrect && (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                              )}
                              {hasChosen && isSelected && !isCorrect && (
                                <XCircle className="h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {hasChosen && q.explanation && (
                        <div className="rounded-md border border-indigo-200/70 bg-indigo-50/60 px-2.5 py-2 text-[11px] text-zinc-700 dark:border-indigo-900/70 dark:bg-indigo-950/40 dark:text-zinc-300">
                          <span className="font-semibold text-indigo-800 dark:text-indigo-300">
                            Explanation:{' '}
                          </span>
                          {q.explanation}
                        </div>
                      )}
                    </div>
                  );
                })}
            </>
          ) : (
            <>
              {activeTab === 'Running' &&
                renderExamCardList(runningExams, 'No running exams today.')}

              {activeTab === 'Archive' &&
                renderExamCardList(archiveExams, 'No archived exams yet.')}

              {activeTab === 'Participated' &&
                (metaLoading ? (
                  <div className="rounded-lg border border-zinc-200 bg-white py-8 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                    Loading attempts...
                  </div>
                ) : participants.length === 0 ? (
                  <div className="rounded-lg border border-zinc-200 bg-white px-4 py-8 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                    No participated attempts recorded for this course.
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white divide-y divide-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:divide-zinc-800">
                    {participants.map((p, i) => (
                      <div
                        key={`${p.uid}-${i}`}
                        className="flex items-center justify-between gap-2 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                            {p.examTitle}
                          </p>
                          <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                            {p.displayName}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                            {p.obtainedMarks}/{p.totalMarks}
                          </span>
                          <StatusBadge
                            tone={p.passed ? 'passed' : 'failed'}
                            label={p.passed ? 'Pass' : 'Fail'}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ))}

              {activeTab === 'Routine' &&
                (routineExams.length === 0 ? (
                  <div className="rounded-lg border border-zinc-200 bg-white px-4 py-8 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                    No scheduled exams.
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white divide-y divide-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:divide-zinc-800">
                    {routineExams.map((ex) => (
                      <div key={ex.examId} className="px-3.5 py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                            #{ex.serialNumber} {ex.title}
                          </p>
                          <StatusBadge tone={examStatusToTone(ex.status)} label={ex.status} />
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 text-[10px] text-zinc-500 tabular-nums dark:text-zinc-400">
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="h-3 w-3" />
                            {ex.runningDate || 'TBD'}
                          </span>
                          <span>{ex.subject}</span>
                          <span>{ex.durationMinutes ?? 30}m</span>
                        </div>
                        {ex.syllabus && (
                          <p className="line-clamp-2 text-[11px] text-zinc-600 dark:text-zinc-400">
                            {ex.syllabus}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                ))}

              {activeTab === 'Leaderboard' &&
                (metaLoading ? (
                  <div className="rounded-lg border border-zinc-200 bg-white py-8 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                    Loading leaderboard...
                  </div>
                ) : leaderboard.length === 0 ? (
                  <div className="rounded-lg border border-zinc-200 bg-white px-4 py-8 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                    <Trophy className="mx-auto mb-2 h-5 w-5 text-zinc-300 dark:text-zinc-600" />
                    No course leaderboard entries yet.
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white divide-y divide-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:divide-zinc-800">
                    {leaderboard.map((entry, idx) => (
                      <div
                        key={entry.userId}
                        className="flex items-center justify-between gap-2 px-3.5 py-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-5 text-[11px] font-semibold text-zinc-500 tabular-nums dark:text-zinc-400">
                            #{idx + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                              {entry.participantName}
                            </p>
                            <p className="text-[10px] text-zinc-400 tabular-nums dark:text-zinc-500">
                              {entry.examsParticipated} exams ·{' '}
                              {formatDuration(entry.totalDurationSeconds)}
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0 tabular-nums">
                          <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                            {entry.totalObtainedMarks}/{entry.totalPossibleMarks}
                          </p>
                          <p className="text-[10px] text-emerald-700 dark:text-emerald-400">
                            {entry.avgAccuracyPercent.toFixed(1)}%
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
