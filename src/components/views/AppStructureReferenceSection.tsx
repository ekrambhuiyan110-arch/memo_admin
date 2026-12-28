import { useState } from 'react';
import {
  BookOpen,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Database,
  HelpCircle,
  Lock,
} from 'lucide-react';

type CardId = 'flashcard' | 'exam' | 'qb';

interface CollapsibleCardProps {
  id: CardId;
  title: string;
  subtitle: string;
  badge: string;
  accentClass: string;
  iconBgClass: string;
  icon: React.ComponentType<{ className?: string }>;
  open: boolean;
  onToggle: (id: CardId) => void;
  children: React.ReactNode;
}

function CollapsibleCard({
  id,
  title,
  subtitle,
  badge,
  accentClass,
  iconBgClass,
  icon: Icon,
  open,
  onToggle,
  children,
}: CollapsibleCardProps) {
  return (
    <section
      className={`overflow-hidden rounded-xl border bg-white transition-colors dark:bg-zinc-900 ${
        open ? accentClass : 'border-zinc-200 dark:border-zinc-800'
      }`}
    >
      <button
        type="button"
        onClick={() => onToggle(id)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${iconBgClass}`}
          >
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {title}
              </h4>
              <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                {badge}
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
              {subtitle}
            </p>
          </div>
        </div>
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400">
          {open ? (
            <ChevronDown className="h-4 w-4" />
          ) : (
            <ChevronRight className="h-4 w-4" />
          )}
        </span>
      </button>

      {open && (
        <div className="space-y-3.5 border-t border-zinc-100 px-4 py-4 text-xs leading-relaxed text-zinc-700 sm:px-5 dark:border-zinc-800 dark:text-zinc-300">
          {children}
        </div>
      )}
    </section>
  );
}

function CodeBlock({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-[11px] leading-relaxed text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100">
      {children}
    </div>
  );
}

export function AppStructureReferenceSection() {
  const [openCards, setOpenCards] = useState<Set<CardId>>(
    () => new Set<CardId>(['flashcard', 'exam', 'qb'])
  );

  const toggleCard = (id: CardId) => {
    setOpenCards((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allOpen = openCards.size === 3;

  return (
    <div className="space-y-3.5">
      {/* Header */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-zinc-200 bg-white px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
            <Database className="h-3.5 w-3.5" />
          </span>
          <div>
            <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              App Structure Reference
            </h3>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Exact Android app data parsing, ID normalization, scheduling, and backup rules for Flashcard Sets, Exams, and Question Banks.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              setOpenCards(allOpen ? new Set() : new Set(['flashcard', 'exam', 'qb']))
            }
            className="h-7 rounded-md border border-zinc-200 bg-white px-2.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            {allOpen ? 'Collapse All' : 'Expand All'}
          </button>
        </div>
      </div>

      {/* 1. Flashcard Set */}
      <CollapsibleCard
        id="flashcard"
        title="1. Flashcard Set (Course & Vocabulary Words)"
        subtitle="Excel (.xlsx) / CSV — strict Id uniqueness, place1..place6 mapping, optional grouping"
        badge=".xlsx / .csv"
        accentClass="border-indigo-200 dark:border-indigo-900/60"
        iconBgClass="bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
        icon={BookOpen}
        open={openCards.has('flashcard')}
        onToggle={toggleCard}
      >
        <ul className="space-y-1.5">
          <li>
            • <span className="font-semibold text-zinc-900 dark:text-zinc-100">Format:</span>{' '}
            Excel (<code>.xlsx</code>) / CSV (supports multiple sheets or single sheet).
          </li>
          <li>
            • <span className="font-semibold text-zinc-900 dark:text-zinc-100">Header Row:</span>{' '}
            First row containing an exact <code>Id</code> column (banner/title rows above it are skipped).
          </li>
          <li>
            • <span className="font-semibold text-zinc-900 dark:text-zinc-100">Mandatory <code>Id</code>:</span>{' '}
            Unique per word/card. Leading/trailing spaces trimmed and <code>1.0</code> normalized to <code>1</code>. Blank or duplicate <code>Id</code> rows within a sheet are <strong>SKIPPED</strong> (never auto-generated).
          </li>
          <li>
            • <span className="font-semibold text-zinc-900 dark:text-zinc-100">Unknown columns:</span>{' '}
            Ignored.
          </li>
        </ul>

        <div className="space-y-2 rounded-lg border border-indigo-200/70 bg-indigo-50/40 p-3 dark:border-indigo-900/50 dark:bg-indigo-950/20">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-indigo-900 dark:text-indigo-200">
            Supported Columns
          </p>
          <ul className="space-y-1.5">
            <li>
              • <code>Id</code> <span className="font-semibold text-indigo-700 dark:text-indigo-300">(Required)</span>
            </li>
            <li>
              • <code>CourseId</code> (Optional; defaults to the Admin course ID)
            </li>
            <li>
              • <code>place1</code> .. <code>place6</code> (Optional custom label after colon, e.g.,{' '}
              <code>place1: Word</code>, <code>place2: Meaning</code>, <code>place3: Mnemonic</code>) — strictly mapped by place number (no fallback substitution). Rows with all <code>place</code> columns empty are skipped.
            </li>
            <li>
              • <code>group</code> or <code>group1</code> .. <code>groupN</code> (Optional custom label after colon, e.g.,{' '}
              <code>group1: Set</code>) — blank values stay ungrouped.
            </li>
            <li>
              • <code>Status</code> (Optional; defaults to <code>unrated</code>)
            </li>
            <li>
              • <code>IsReported</code>, <code>ReportReason</code> (Optional; <code>true</code> or <code>1</code>)
            </li>
          </ul>
        </div>
      </CollapsibleCard>

      {/* 2. Exam (Updated with latest Admin-only schedule/defaults & multi-date re-runs) */}
      <CollapsibleCard
        id="exam"
        title="2. Exam (Multi-Sheet & Single-Sheet CSV / Excel)"
        subtitle="Admin-controlled RunningDates (multi-date re-runs), Duration, Marks, NegMarks & Serial"
        badge="Updated"
        accentClass="border-emerald-200 dark:border-emerald-900/60"
        iconBgClass="bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
        icon={CalendarClock}
        open={openCards.has('exam')}
        onToggle={toggleCard}
      >
        {/* Unique Identifiers */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Unique Identifiers
          </p>
          <ul className="space-y-1.5">
            <li>
              • <span className="font-semibold text-zinc-900 dark:text-zinc-100">Course ID:</span>{' '}
              <code>CourseID</code> → normalized to <code>exam_course_&lt;slug&gt;</code>. Comma-separated <code>CourseID</code> values (e.g., <code>bcs_47, bank_prep</code>) attach the same exam to multiple courses.
            </li>
            <li>
              • <span className="font-semibold text-zinc-900 dark:text-zinc-100">Course Name:</span>{' '}
              Local Excel imports use <code>Course</code> / <code>Course Name</code> / <code>CourseTitle</code>; Admin-synced courses currently display the Admin course title (<code>item.title</code>) first.
            </li>
            <li>
              • <span className="font-semibold text-zinc-900 dark:text-zinc-100">Exam ID:</span>{' '}
              <code>ExamID</code> → strips leading <code>exam_</code> (if present) and prefixes <code>exam_</code> once (<code>exam_&lt;key&gt;</code>). Avoid placing the exact same <code>ExamID</code> inside two separate files for the same course (duplicate-file collision adds a hash suffix).
            </li>
            <li>
              • <span className="font-semibold text-zinc-900 dark:text-zinc-100">Question ID:</span>{' '}
              <code>Id</code> → <code>&lt;examId&gt;_q_&lt;id&gt;</code>. Always include a stable <code>Id</code> column so reordering questions does not break user history (without <code>Id</code>, row numbers are used).
            </li>
          </ul>
        </div>

        {/* Multi-Sheet Structure */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Multi-Sheet Structure (.xlsx)
          </p>
          <p>
            • <span className="font-semibold">Sheet 1 (<code>Exams</code> / meta sheet)</span> — <code>Course</code> and <code>Serial</code> are optional; keep <code>ExamID</code> unique per exam; <code>Serial</code> is only for display order and can be edited in Admin Panel:
          </p>
          <CodeBlock>
            ExamID | CourseID | Course | Serial | ExamTitle | Subject | SheetName | Syllabus | instruction
          </CodeBlock>
          <p>
            • <span className="font-semibold">Sheet 2+ (<code>&lt;SheetName&gt;</code> matching Sheet 1)</span> — no per-row <code>ExamID</code> needed here:
          </p>
          <CodeBlock>
            Id | Question | Opt1 | Opt2 | Opt3 | Opt4 | Opt5 | Ans | Explanation | Stem | Subject
          </CodeBlock>
        </div>

        {/* Single-Sheet Structure */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Single-Sheet Structure (CSV / Excel)
          </p>
          <p>
            • <code>ExamID</code> is <strong>MANDATORY</strong> on every question row (do NOT group by <code>Serial</code> or <code>CourseID + Serial</code>; <code>Serial</code> is only for display order and editable in Admin Panel). Missing <code>ExamID</code> column or blank <code>ExamID</code> rows are rejected with row numbers. <code>Id</code> and <code>Opt5</code> are optional; <code>instruction</code> currently applies only in multi-sheet Sheet 1.
          </p>
          <CodeBlock>
            ExamID | Id | CourseID | Course | Serial | ExamTitle | Subject | Syllabus | Question | Opt1 | Opt2 | Opt3 | Opt4 | Opt5 | Answer | Explanation | Stem
          </CodeBlock>
        </div>

        {/* Admin-Only Schedule & Scoring */}
        <div className="space-y-1.5 rounded-lg border border-emerald-200/80 bg-emerald-50/45 p-3 dark:border-emerald-900/50 dark:bg-emerald-950/20">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-900 dark:text-emerald-200">
            Admin-Only Schedule, Scoring &amp; Defaults
          </p>
          <ul className="space-y-1.5">
            <li>
              • <strong>Ignored Excel/CSV columns:</strong>{' '}
              <code>RunningDate</code> / <code>ExamDate</code> / <code>Date</code>, <code>Duration</code>, <code>Marks</code> / <code>MarksPerQuestion</code>, and <code>NegMarks</code> / <code>NegativeMark</code> are <strong>no longer read from Excel / CSV</strong> (ignored silently if present in older files and omitted from new files).
            </li>
            <li>
              • <strong>Global defaults (<code>appConfig/examDefaults</code>):</strong>{' '}
              <code>durationMinutes</code> (default <code>30</code>), <code>marksPerQuestion</code> (default <code>1</code>), and <code>negativeMark</code> / <code>negativeMarkPerWrong</code> (default <code>0.25</code>). Configured via Admin Panel → <strong>Default Exam Settings</strong>. If an <code>examControls</code> document omits these fields, apps fall back to <code>appConfig/examDefaults</code>.
            </li>
            <li>
              • <strong>Admin controls (<code>examControls/&#123;examId&#125;</code>):</strong>{' '}
              <code>runningDates: string[]</code>, <code>runningDate</code>, <code>examDate</code>, <code>hasExplicitDate</code>, <code>serialNumber</code>, <code>durationMinutes</code> / <code>duration</code>, <code>marksPerQuestion</code>, <code>negativeMark</code> / <code>negativeMarkPerWrong</code>, and <code>status</code> are all controlled from the Admin Panel (single, inline, and bulk edit with <strong>Step schedule</strong> <code>+1d/+2d/+3d/+4d</code>/custom, <strong>Add as re-run date</strong>, <strong>Clear dates</strong>, and <strong>Auto-number Serial</strong>).
            </li>
            <li>
              • <strong>Preserved on sync:</strong> Drive sync &amp; local Excel imports never overwrite Admin-managed dates, status, serial, duration, marks, or negative marks on existing exams.
            </li>
          </ul>
        </div>

        {/* Answers Format */}
        <p>
          • <span className="font-semibold text-zinc-900 dark:text-zinc-100">Answers Format:</span>{' '}
          Use <code>A–E</code>, <code>1–5</code>, or exact option text (avoid Bengali <code>ক/খ/গ/ঘ</code>).
        </p>

        {/* RunningDates Rule (Multi-Date Re-Run) */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            RunningDates Status Rule (YYYY-MM-DD — Multi-Date Re-Run)
          </p>
          <ul className="space-y-1">
            <li>
              • Manual <code>Archive</code> (<code>status</code> in <code>Archive</code> / <code>archived</code> / <code>ended</code> / <code>closed</code> / <code>finished</code> / <code>past</code> / <code>completed</code>) → always <code>Archive</code>.
            </li>
            <li>
              • Empty <code>runningDates</code> → <code>Upcoming</code>.
            </li>
            <li>
              • Backward-compatible <code>runningDate</code> &amp; <code>examDate</code> mirror the active primary date chosen from sorted unique <code>runningDates</code>:
              <div className="mt-1 space-y-0.5 pl-3 text-[11px]">
                <div>1. <code>Today ∈ runningDates</code> → primary = <code>Today</code> → <code>Running</code> (with ≥ 1 question; 0 questions stays <code>Upcoming</code>)</div>
                <div>2. Else if any future date exists → primary = nearest future date → <code>Upcoming</code></div>
                <div>3. Else (all dates in the past) → primary = latest past date → <code>Archive</code></div>
              </div>
            </li>
            <li>
              • Adding another date to <code>runningDates</code> re-runs the exam on that day; if legacy docs only have <code>runningDate</code> / <code>examDate</code>, treat it as a single-element list.
            </li>
          </ul>
        </div>

        {/* Backup & Privacy Rules */}
        <div className="space-y-1.5 rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/50">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-700 dark:text-zinc-300">
            <Lock className="h-3.5 w-3.5" />
            Backup &amp; Privacy Rules
          </p>
          <ul className="space-y-1.5">
            <li>
              • <span className="font-semibold">User Google Drive (<code>exam_progress.json</code>):</span>{' '}
              stores <code>id</code>, <code>examId</code>, <code>examTitle</code>, <code>examCourseId</code>, scores/counts/duration, question flags (<code>questionId</code>, <code>examId</code>, <code>courseId</code>, <code>tags</code>), and <code>answersJson</code> (<code>&#123;questionId: selectedOptionText&#125;</code>). Full <code>question</code>, <code>opt1..opt5</code>, <code>explanation</code>, and <code>stem</code> are <strong>NEVER</strong> backed up.
            </li>
            <li>
              • <span className="font-semibold">Firebase Firestore:</span>{' '}
              personal marksheets, practice/archive attempts, and <code>answersJson</code> are <strong>NOT</strong> sent to Firebase. Only Running (live) exam leaderboard summary fields (<code>obtainedMarks</code>, <code>totalMarks</code>, <code>correctCount</code>, <code>wrongCount</code>, <code>skippedCount</code>, <code>durationSecondsUsed</code>, <code>passed</code>, <code>participantName</code>, <code>participantPhotoUrl</code>) go to <code>examLeaderboards</code> and <code>examCourseLeaderboards</code>.
            </li>
          </ul>
        </div>
      </CollapsibleCard>

      {/* 3. Question Bank */}
      <CollapsibleCard
        id="qb"
        title="3. Question Bank"
        subtitle="Excel (.xlsx) / CSV / JSON — strict A–E answer check, two-pass Stem, Drive-only progress backup"
        badge=".xlsx / .csv / .json"
        accentClass="border-violet-200 dark:border-violet-900/60"
        iconBgClass="bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300"
        icon={HelpCircle}
        open={openCards.has('qb')}
        onToggle={toggleCard}
      >
        <ul className="space-y-1.5">
          <li>
            • <span className="font-semibold text-zinc-900 dark:text-zinc-100">Format:</span>{' '}
            Excel (<code>.xlsx</code>) / CSV / JSON.
          </li>
          <li>
            • <span className="font-semibold text-zinc-900 dark:text-zinc-100">Header Row:</span>{' '}
            First row containing an exact <code>Id</code> column.
          </li>
          <li>
            • <span className="font-semibold text-zinc-900 dark:text-zinc-100">Mandatory <code>Id</code>:</span>{' '}
            Unique per question (trimmed, <code>1.0</code> → <code>1</code>). Blank or duplicate <code>Id</code> rows within a sheet are <strong>SKIPPED</strong> (never auto-generated).
          </li>
        </ul>

        <div className="space-y-2 rounded-lg border border-violet-200/70 bg-violet-50/40 p-3 dark:border-violet-900/50 dark:bg-violet-950/20">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-violet-900 dark:text-violet-200">
            Supported Columns
          </p>
          <ul className="space-y-1.5">
            <li>
              • <code>Id</code> <span className="font-semibold text-violet-700 dark:text-violet-300">(Required)</span>
            </li>
            <li>
              • <code>Question</code> (aliases: <code>ques</code>, <code>prompt</code>, <code>question text</code>, <code>question_text</code>)
            </li>
            <li>
              • <code>Opt1</code> .. <code>Opt5</code> (option aliases supported)
            </li>
            <li>
              • <code>Ans</code> / <code>Answer</code> — strictly requires <code>A–E</code> pointing to a non-blank option; invalid/empty answers are flagged for review instead of defaulting to <code>Opt1</code>.
            </li>
            <li>
              • <code>Explanation</code> (aliases: <code>explain</code>, <code>exp</code>)
            </li>
            <li>
              • <code>Stem</code> (supports two-pass stem definition &amp; referencing regardless of row order)
            </li>
            <li>
              • <code>Status</code> (Optional)
            </li>
            <li>
              • <code>Filter1</code> .. <code>Filter3</code> (Optional custom label after colon, e.g., <code>Filter1: Subject</code>, <code>Filter2: Topic</code>, <code>Filter3: Year</code>)
            </li>
          </ul>
        </div>

        <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/50">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-700 dark:text-zinc-300">
            <Lock className="h-3.5 w-3.5" />
            Backup Rule (User Google Drive <code>qb_progress.json</code>)
          </p>
          <p className="mt-1">
            Stores <strong>ONLY</strong> question progress (<code>id</code>, <code>status</code>, <code>timesAnswered</code>, <code>lastAnsweredAt</code>, <code>bankName</code>) — <strong>NO</strong> question text, options, or explanations.
          </p>
        </div>
      </CollapsibleCard>
    </div>
  );
}
