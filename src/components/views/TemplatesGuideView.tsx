import { useState } from 'react';
import {
  ArrowRight,
  BookMarked,
  BookOpen,
  CalendarClock,
  Check,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileCode2,
  FileSpreadsheet,
  FolderKanban,
  HelpCircle,
  ListChecks,
  Package,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import { AiPromptStudio } from './AiPromptStudio';
import { AppStructureReferenceSection } from './AppStructureReferenceSection';
import {
  COURSE_TEMPLATE_HEADERS,
  downloadBookStarterTemplate,
  downloadCourseTemplate,
  downloadExamMultiSheetTemplate,
  downloadExamSingleSheetCsvTemplate,
  downloadQbTemplate,
  EXAM_CSV_HEADERS,
  EXAM_QUESTIONS_HEADERS,
  EXAM_ROUTINE_HEADERS,
  QB_TEMPLATE_HEADERS,
} from '../../services/templateGenerator';
import type { AdminSection, ContentSourcesConfig } from '../../types/memorizer';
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
import { isSafeHttpUrl } from '../../utils/firestore';
import { SECTION_THEME } from '../../utils/sectionTheme';

export type TemplateGuideTab =
  | 'course'
  | 'qb'
  | 'exam'
  | 'book'
  | 'prompts'
  | 'workflow'
  | 'guidelines'
  | 'app_structure';

interface TemplatesGuideViewProps {
  sources: ContentSourcesConfig;
  activeTab: TemplateGuideTab;
  onTabChange: (tab: TemplateGuideTab) => void;
  onNavigate: (section: AdminSection) => void;
}

interface ColumnSpecRow {
  column: string;
  required: boolean;
  rule: string;
  example: string;
}

const TABS: {
  id: TemplateGuideTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  activeCls: string;
  chipCls: string;
}[] = [
  {
    id: 'course',
    label: 'Course Template',
    icon: BookOpen,
    activeCls: 'bg-indigo-600 text-white shadow-xs',
    chipCls: 'text-indigo-600 dark:text-indigo-400',
  },
  {
    id: 'qb',
    label: 'Question Bank (QB)',
    icon: HelpCircle,
    activeCls: 'bg-violet-600 text-white shadow-xs',
    chipCls: 'text-violet-600 dark:text-violet-400',
  },
  {
    id: 'exam',
    label: 'Exam Workbook',
    icon: CalendarClock,
    activeCls: 'bg-emerald-600 text-white shadow-xs',
    chipCls: 'text-emerald-600 dark:text-emerald-400',
  },
  {
    id: 'book',
    label: 'E-Book Guidelines',
    icon: BookMarked,
    activeCls: 'bg-amber-600 text-white shadow-xs',
    chipCls: 'text-amber-600 dark:text-amber-400',
  },
  {
    id: 'prompts',
    label: 'AI Prompts',
    icon: Terminal,
    activeCls: 'bg-blue-600 text-white shadow-xs',
    chipCls: 'text-blue-600 dark:text-blue-400',
  },
  {
    id: 'workflow',
    label: 'Drive & Workflow',
    icon: ListChecks,
    activeCls: 'bg-cyan-600 text-white shadow-xs',
    chipCls: 'text-cyan-600 dark:text-cyan-400',
  },
  {
    id: 'guidelines',
    label: 'Admin Guidelines',
    icon: ShieldCheck,
    activeCls: 'bg-teal-600 text-white shadow-xs',
    chipCls: 'text-teal-600 dark:text-teal-400',
  },
  {
    id: 'app_structure',
    label: 'App Structure Reference',
    icon: Database,
    activeCls: 'bg-slate-700 text-white shadow-xs',
    chipCls: 'text-slate-600 dark:text-slate-400',
  },
];

const COURSE_SPECS: ColumnSpecRow[] = [
  {
    column: 'Id',
    required: true,
    rule: 'Unique ID per row inside a sheet (1, 2, 3...). Blank or duplicate Id rows are skipped automatically.',
    example: '1',
  },
  {
    column: 'place1:Label .. place6:Label',
    required: true,
    rule: 'Dynamic 1–6 flashcard columns. Only include the place# columns you use; Android renders custom labels from the header.',
    example: 'place1:Word, place2:Meaning, place3:Synonyms, place4:Example, place5:Mnemonic',
  },
  {
    column: 'group / group1:Name / group2:Name',
    required: false,
    rule: 'Optional single or multi-axis grouping. Rows with blank group automatically fall under (গ্রুপ নেই).',
    example: 'group1:Topic, group2:Level',
  },
  {
    column: 'CourseId / Status',
    required: false,
    rule: 'Optional custom Course ID override and Active/Inactive status flag.',
    example: 'Active',
  },
];

const QB_SPECS: ColumnSpecRow[] = [
  {
    column: 'Id',
    required: true,
    rule: 'Unique question ID per sheet tab. Note: each sheet tab name becomes the bankName (e.g., English, Analytical).',
    example: '1',
  },
  {
    column: 'Question (or Ques / Prompt / Question Text)',
    required: true,
    rule: 'Main question text shown to learners.',
    example: 'Choose the word most nearly opposite in meaning to "LUCID".',
  },
  {
    column: 'Opt1 .. Opt5',
    required: true,
    rule: 'Answer options (2 to 5 choices). Leave Opt5 blank for 4-option MCQs.',
    example: 'Opt1: Clear, Opt2: Obscure, Opt3: Bright, Opt4: Simple',
  },
  {
    column: 'Ans (or Answer)',
    required: true,
    rule: 'Strict parser: must be A–E (case-insensitive) OR 1–5.',
    example: 'B  (or 2)',
  },
  {
    column: 'Explanation',
    required: false,
    rule: 'Detailed solution note displayed after answering.',
    example: 'Lucid means clear; its antonym is Obscure.',
  },
  {
    column: 'Stem',
    required: false,
    rule: 'Two-pass passage/puzzle reuse: put "Passage1: <full text>" on Q1, and only "Passage1" on Q2, Q3...',
    example: 'Passage1: Urban areas... (next row: Passage1)',
  },
  {
    column: 'filter1:Label .. filter3:Label',
    required: false,
    rule: 'Optional multi-filter chips inside Question Bank (up to 3).',
    example: 'filter1:Subject, filter2:Year',
  },
  {
    column: 'Status',
    required: false,
    rule: 'Optional Active/Inactive row flag.',
    example: 'Active',
  },
];

function SpecTable({ rows }: { rows: ColumnSpecRow[] }) {
  return (
    <div className={EXCEL_TABLE_WRAPPER}>
      <div className="overflow-x-auto">
        <table className={EXCEL_TABLE}>
          <thead>
            <tr className={EXCEL_THEAD_ROW}>
              <th className={EXCEL_TH_INDEX}>#</th>
              <th className={EXCEL_TH}>Column</th>
              <th className={EXCEL_TH}>Rule</th>
              <th className={EXCEL_TH}>Parser Behavior</th>
              <th className={EXCEL_TH}>Example</th>
            </tr>
          </thead>
          <tbody className={EXCEL_TBODY}>
            {rows.map((row, idx) => (
              <tr key={row.column} className={`${EXCEL_TR} align-top`}>
                <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                <td
                  className={`${EXCEL_TD} font-semibold text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
                >
                  {row.column}
                </td>
                <td className={`${EXCEL_TD} whitespace-nowrap`}>
                  <span
                    className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                      row.required
                        ? 'border border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300'
                        : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'
                    }`}
                  >
                    {row.required ? 'Mandatory' : 'Optional'}
                  </span>
                </td>
                <td className={`${EXCEL_TD} leading-relaxed text-zinc-700 dark:text-zinc-300`}>
                  {row.rule}
                </td>
                <td
                  className={`${EXCEL_TD} text-[11px] text-zinc-500 dark:text-zinc-400`}
                >
                  {row.example}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function HeaderCopyStrip({
  label,
  headers,
  copiedKey,
  onCopy,
}: {
  label: string;
  headers: string[];
  copiedKey: string | null;
  onCopy: (key: string, headers: string[]) => void;
}) {
  const isCopied = copiedKey === label;
  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-3.5 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">{label}</span>
        <button
          type="button"
          onClick={() => onCopy(label, headers)}
          data-tip={isCopied ? 'Copied' : 'Copy Column Headers'}
          aria-label={isCopied ? 'Copied' : 'Copy Column Headers'}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-zinc-50 text-zinc-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:border-indigo-700 dark:hover:bg-indigo-950/40 dark:hover:text-indigo-300"
        >
          {isCopied ? (
            <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
      <div className="mt-2 overflow-x-auto rounded-md border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-[11px] text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
        {headers.join('  |  ')}
      </div>
    </div>
  );
}

export function TemplatesGuideView({
  sources,
  activeTab,
  onTabChange,
  onNavigate,
}: TemplatesGuideViewProps) {
  const { showToast } = useToast();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopyHeaders = async (key: string, headers: string[]) => {
    try {
      // Tab-separated pastes directly across cells in Google Sheets & Excel
      await navigator.clipboard.writeText(headers.join('\t'));
      setCopiedKey(key);
      showToast(
        'Column headers copied',
        'success',
        'Paste directly into row 1 of Google Sheets or Excel.'
      );
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2200);
    } catch {
      showToast('Clipboard copy failed', 'error');
    }
  };

  const renderDriveBanner = (
    title: string,
    url: string,
    targetSection: AdminSection,
    sectionLabel: string
  ) => {
    const valid = Boolean(url.trim() && isSafeHttpUrl(url));
    return (
      <div className="flex flex-col gap-2.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">{title}</p>
          <p className="mt-0.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
            {url || 'Not configured yet — set URL in Drive Sources'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {valid && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              data-tip="Open Google Drive Folder"
              aria-label="Open Google Drive Folder"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:border-indigo-700 dark:hover:text-indigo-300"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          <button
            type="button"
            onClick={() => onNavigate(targetSection)}
            data-tip={`Go to ${sectionLabel}`}
            aria-label={`Go to ${sectionLabel}`}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3.5">
      {/* Header & Colorized Tabs */}
      <div className="rounded-xl border border-slate-200/85 bg-white p-4 dark:border-slate-800 dark:bg-[#11141B]">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <span className={`inline-flex h-7 w-7 items-center justify-center rounded-lg ${SECTION_THEME.templates.iconChip}`}>
              <FileSpreadsheet className="h-3.5 w-3.5" />
            </span>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Templates &amp; Column Specs
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('sources')}
            data-tip="Drive Sources"
            data-tip-pos="bottom"
            aria-label="Drive Sources"
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${SECTION_THEME.sources.softBtn}`}
          >
            <FolderKanban className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3 flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? tab.activeCls
                    : 'text-slate-600 hover:bg-white/60 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${
                    active ? 'text-white' : tab.chipCls
                  }`}
                />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: Course Template */}
      {activeTab === 'course' && (
        <div className="space-y-3">
          {renderDriveBanner(
            'Courses Folder (Google Drive)',
            sources.coursesDriveUrl,
            'courses_catalog',
            'Courses'
          )}

          <div className="flex items-center justify-between gap-2.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-900">
            <h3 className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Course Template
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => downloadCourseTemplate('xlsx')}
                data-tip="Download .xlsx"
                aria-label="Download .xlsx"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-indigo-600 text-white hover:bg-indigo-700"
              >
                <FileSpreadsheet className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => downloadCourseTemplate('csv')}
                data-tip="Download .csv"
                aria-label="Download .csv"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Download className="h-4 w-4" />
              </button>
            </div>
          </div>

          <HeaderCopyStrip
            label="Course Headers"
            headers={COURSE_TEMPLATE_HEADERS}
            copiedKey={copiedKey}
            onCopy={handleCopyHeaders}
          />

          <SpecTable rows={COURSE_SPECS} />

          <AiPromptStudio
            sectionIds={['course']}
            title="Course AI Prompts (Single-Sheet Excel / CSV)"
            subtitle="যেকোনো AI মডেল দিয়ে ফ্ল্যাশকার্ড Course ফাইল বানানোর ২টি প্রম্পট।"
          />
        </div>
      )}

      {/* TAB 2: Question Bank (QB) Template */}
      {activeTab === 'qb' && (
        <div className="space-y-3">
          {renderDriveBanner(
            'Question Bank Folder (Google Drive)',
            sources.questionBankDriveUrl,
            'qb_catalog',
            'Question Bank'
          )}

          <div className="flex items-center justify-between gap-2.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-900">
            <h3 className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Question Bank Template
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => downloadQbTemplate('xlsx')}
                data-tip="Download .xlsx"
                aria-label="Download .xlsx"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-indigo-600 text-white hover:bg-indigo-700"
              >
                <FileSpreadsheet className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => downloadQbTemplate('csv')}
                data-tip="Download .csv"
                aria-label="Download .csv"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Download className="h-4 w-4" />
              </button>
            </div>
          </div>

          <HeaderCopyStrip
            label="Question Bank Headers"
            headers={QB_TEMPLATE_HEADERS}
            copiedKey={copiedKey}
            onCopy={handleCopyHeaders}
          />

          <SpecTable rows={QB_SPECS} />

          <AiPromptStudio
            sectionIds={['qb']}
            title="Question Bank (QB) AI Prompts (Multi-Sheet .xlsx / Single .csv)"
            subtitle="যেকোনো AI মডেল দিয়ে Question Bank ফাইল বানানোর ২টি প্রম্পট।"
          />
        </div>
      )}

      {/* TAB 3: Exam Workbook Template */}
      {activeTab === 'exam' && (
        <div className="space-y-3">
          {renderDriveBanner(
            'Exams Folder (Google Drive)',
            sources.examsSourceUrl,
            'exams',
            'Exams'
          )}

          <div className="flex items-center justify-between gap-2.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-900">
            <h3 className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Exam Workbook Template
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={downloadExamMultiSheetTemplate}
                data-tip="Download Multi-Sheet .xlsx"
                aria-label="Download Multi-Sheet .xlsx"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-indigo-600 text-white hover:bg-indigo-700"
              >
                <FileSpreadsheet className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={downloadExamSingleSheetCsvTemplate}
                data-tip="Download .csv"
                aria-label="Download .csv"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Download className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-indigo-200/80 bg-indigo-50/40 p-3.5 text-xs leading-relaxed text-zinc-700 dark:border-indigo-900/50 dark:bg-indigo-950/25 dark:text-zinc-300">
            <p className="font-semibold text-indigo-950 dark:text-indigo-200">
              Multi-Sheet &amp; Single-Sheet (CSV / Excel) Exam Structure
            </p>
            <ul className="mt-1.5 space-y-1.5">
              <li>
                • <span className="font-semibold">Sheet 1 (Exams):</span>{' '}
                <code className="font-mono text-[11px]">
                  ExamID | CourseID | Course | Serial | ExamTitle | Subject | SheetName | Syllabus | instruction
                </code>
                {' '}— <span className="font-medium">Course</span> ও <span className="font-medium">Serial</span> ঐচ্ছিক; নতুন <code className="font-mono">CourseID</code>-তে <code className="font-mono">Course</code> না দিলে <code className="font-mono">CourseID</code>-টিই কোর্সের নাম হিসেবে ব্যবহৃত হবে। ওভারল্যাপ এড়াতে প্রতিটি পরীক্ষার <code className="font-mono">ExamID</code> ইউনিক রাখুন।
              </li>
              <li>
                • <span className="font-semibold">Sheet 2+ (&lt;SheetName&gt;):</span>{' '}
                <code className="font-mono text-[11px]">
                  Id | Question | Opt1 | Opt2 | Opt3 | Opt4 | Opt5 | Ans | Explanation | Stem | Subject
                </code>
                {' '}— এখানে প্রতিটি সারিতে আলাদা <code className="font-mono">ExamID</code> দেওয়ার প্রয়োজন নেই; Sheet 1-এর <code className="font-mono">SheetName</code>-এর সাথে ট্যাব নাম হুবহু মিল থাকতে হবে।
              </li>
              <li>
                • <span className="font-semibold">Single-Sheet CSV / Excel:</span>{' '}
                <code className="font-mono text-[11px]">
                  ExamID | Id | CourseID | Course | Serial | ExamTitle | Subject | Syllabus | Question | Opt1 | Opt2 | Opt3 | Opt4 | Opt5 | Answer | Explanation | Stem
                </code>
                {' '}— প্রতিটি প্রশ্নের সারিতে <span className="font-semibold">ExamID বাধ্যতামূলক</span> এবং এটিই প্রতিটি এক্সাম নির্ধারণ করে (<code className="font-mono">bcs_01</code> ও <code className="font-mono">exam_bcs_01</code> উভয়ই <code className="font-mono">exam_bcs_01</code> হিসেবে নরমালাইজ হয়)। <code className="font-mono">Serial</code> শুধু দেখানোর ক্রম/সর্টিংয়ের জন্য (Admin Panel থেকেও পরিবর্তনযোগ্য)। <code className="font-mono">Id</code> ও <code className="font-mono">Opt5</code> ঐচ্ছিক। <code className="font-mono">instruction</code> বর্তমানে শুধু মাল্টি-শিট Sheet 1-এ সাপোর্টেড।
              </li>
              <li>
                • <span className="font-semibold">Admin-Only Schedule &amp; Scoring:</span>{' '}
                <code className="font-mono">RunningDate</code>, <code className="font-mono">Duration</code>, <code className="font-mono">Marks</code> / <code className="font-mono">MarksPerQuestion</code> ও <code className="font-mono">NegMarks</code> / <code className="font-mono">NegativeMark</code> এখন আর Excel/CSV থেকে পড়া হয় না (পুরনো ফাইলে থাকলে স্বয়ংক্রিয়ভাবে উপেক্ষিত হয়)। সবগুলো Admin Panel থেকে একক, বাল্ক, স্টেপ শিডিউল ও ডিফল্ট সেটিংস দিয়ে নিয়ন্ত্রিত হয় এবং রি-রানের জন্য একাধিক <code className="font-mono">runningDates</code> সেট করা যায়।
              </li>
              <li>
                • <span className="font-semibold">CourseID Matching:</span>{' '}
                <code className="font-mono">CourseID</code> অন্য কোনো ফাইলের <code className="font-mono">courseId</code>-এর সাথে মিললে এক্সামগুলো সেই বিদ্যমান কোর্সে যুক্ত হবে (কমা দিয়ে একাধিক দিলে সবগুলোতে দেখাবে)।
              </li>
              <li>
                • <span className="font-semibold">Answers Format:</span>{' '}
                অবশ্যই <code className="font-mono">A/B/C/D/E</code>, <code className="font-mono">1–5</code> অথবা অপশনের হুবহু টেক্সট ব্যবহার করুন (বাংলা <code className="font-mono">ক/খ/গ/ঘ</code> এড়িয়ে চলুন)।
              </li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <HeaderCopyStrip
              label="Sheet 1 — Exams (Routine, Multi-CourseID & Instruction)"
              headers={EXAM_ROUTINE_HEADERS}
              copiedKey={copiedKey}
              onCopy={handleCopyHeaders}
            />
            <HeaderCopyStrip
              label="Sheet 2+ — Questions (<SheetName>)"
              headers={EXAM_QUESTIONS_HEADERS}
              copiedKey={copiedKey}
              onCopy={handleCopyHeaders}
            />
            <HeaderCopyStrip
              label="Single-Sheet CSV / Excel"
              headers={EXAM_CSV_HEADERS}
              copiedKey={copiedKey}
              onCopy={handleCopyHeaders}
            />
          </div>

          <div className={EXCEL_TABLE_WRAPPER}>
            <div className="overflow-x-auto">
              <table className={EXCEL_TABLE}>
                <thead>
                  <tr className={EXCEL_THEAD_ROW}>
                    <th className={EXCEL_TH_INDEX}>#</th>
                    <th className={EXCEL_TH}>Status</th>
                    <th className={EXCEL_TH}>Admin RunningDates Rule (multi-date re-run supported)</th>
                  </tr>
                </thead>
                <tbody className={EXCEL_TBODY}>
                  <tr className={EXCEL_TR}>
                    <td className={EXCEL_TD_INDEX}>1</td>
                    <td
                      className={`${EXCEL_TD} font-semibold text-indigo-600 whitespace-nowrap dark:text-indigo-400`}
                    >
                      Upcoming
                    </td>
                    <td className={`${EXCEL_TD} text-zinc-700 dark:text-zinc-300`}>
                      কোনো তারিখ সেট করা নেই অথবা নিকটতম তারিখ আজকের পরে (Today &lt; next date)
                    </td>
                  </tr>
                  <tr className={EXCEL_TR}>
                    <td className={EXCEL_TD_INDEX}>2</td>
                    <td
                      className={`${EXCEL_TD} font-semibold text-emerald-600 whitespace-nowrap dark:text-emerald-400`}
                    >
                      Running
                    </td>
                    <td className={`${EXCEL_TD} text-zinc-700 dark:text-zinc-300`}>
                      Today ∈ runningDates (কমপক্ষে ১টি প্রশ্ন থাকলে; ০ প্রশ্ন হলে Upcoming থাকে)
                    </td>
                  </tr>
                  <tr className={EXCEL_TR}>
                    <td className={EXCEL_TD_INDEX}>3</td>
                    <td
                      className={`${EXCEL_TD} font-semibold text-zinc-700 whitespace-nowrap dark:text-zinc-300`}
                    >
                      Archive
                    </td>
                    <td className={`${EXCEL_TD} text-zinc-700 dark:text-zinc-300`}>
                      সব runningDates অতীত হয়ে গেলে (Today &gt; latest date) অথবা ম্যানুয়াল Archive
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/70 p-3.5 text-xs leading-relaxed text-indigo-950 dark:border-indigo-900/50 dark:bg-indigo-950/30 dark:text-indigo-100">
            <p className="font-semibold">
              পুরনো Excel ফাইলে তারিখ / Duration / Marks থাকলেও সমস্যা নেই:
            </p>
            <p className="mt-1 text-indigo-900/90 dark:text-indigo-200/90">
              Excel বা Google Sheets-এর <code>RunningDate</code>, <code>Duration</code>, <code>Marks</code>, <code>NegMarks</code> কলামগুলো সিঙ্কের সময় উপেক্ষা করা হয়। নতুন এক্সামগুলোতে Admin Panel-এর <strong>Default Exam Settings</strong> থেকে ডিফল্ট সময় ও নম্বর বসে এবং পরবর্তীতে একক বা বাল্ক এডিট (Step schedule: +1/+2/+3/+4 দিন) দিয়ে তারিখ ও রি-রান নিয়ন্ত্রণ করা যায়।
            </p>
          </div>

          <AiPromptStudio
            sectionIds={['exam_single', 'exam_multi']}
            defaultSectionId="exam_single"
            title="Exam Workbook AI Prompts (Single-Sheet & Multi-Sheet)"
            subtitle="Single-Sheet (.csv/.xlsx) অথবা Multi-Sheet (.xlsx) সিলেক্ট করে ২ মোডের প্রম্পট কপি করুন।"
          />
        </div>
      )}

      {/* TAB 4: E-Book Guidelines */}
      {activeTab === 'book' && (
        <div className="space-y-3">
          {renderDriveBanner(
            'Books Folder (Google Drive)',
            sources.booksDriveUrl,
            'books_catalog',
            'Books'
          )}

          <div className="flex items-center justify-between gap-2.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-900">
            <h3 className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              E-Book Starter Templates
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => downloadBookStarterTemplate('html')}
                data-tip="Download .html"
                aria-label="Download .html"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-indigo-600 text-white hover:bg-indigo-700"
              >
                <FileCode2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => downloadBookStarterTemplate('md')}
                data-tip="Download .md"
                aria-label="Download .md"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Download className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className={EXCEL_TABLE_WRAPPER}>
            <div className="overflow-x-auto">
              <table className={EXCEL_TABLE}>
                <thead>
                  <tr className={EXCEL_THEAD_ROW}>
                    <th className={EXCEL_TH_INDEX}>#</th>
                    <th className={EXCEL_TH}>Spec</th>
                    <th className={EXCEL_TH}>Requirement</th>
                  </tr>
                </thead>
                <tbody className={EXCEL_TBODY}>
                  <tr className={EXCEL_TR}>
                    <td className={EXCEL_TD_INDEX}>1</td>
                    <td
                      className={`${EXCEL_TD} font-semibold text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
                    >
                      Formats
                    </td>
                    <td className={`${EXCEL_TD} text-zinc-700 dark:text-zinc-300`}>
                      .pdf, .docx, .doc, .rtf, Google Docs, .html, .md, .txt
                    </td>
                  </tr>
                  <tr className={EXCEL_TR}>
                    <td className={EXCEL_TD_INDEX}>2</td>
                    <td
                      className={`${EXCEL_TD} font-semibold text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
                    >
                      Book Kind (bookKind)
                    </td>
                    <td className={`${EXCEL_TD} text-zinc-700 dark:text-zinc-300`}>
                      Books ক্যাটালগে প্রতিটি PDF ও Word (.docx/.doc/.rtf) ফাইলের পাশে <code className="font-mono">ebook</code> (ডিফল্ট) বা <code className="font-mono">summary</code> সিলেক্ট করা যাবে; Drive re-sync করার সময় আগের সেভ করা মান অক্ষুণ্ণ থাকে।
                    </td>
                  </tr>
                  <tr className={EXCEL_TR}>
                    <td className={EXCEL_TD_INDEX}>3</td>
                    <td
                      className={`${EXCEL_TD} font-semibold text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
                    >
                      Heading Colours
                    </td>
                    <td className={`${EXCEL_TD} text-zinc-700 dark:text-zinc-300`}>
                      Settings → Heading colours থেকে গ্লোবাল H1 (<code className="font-mono">#1A4E8A</code>), H2 (<code className="font-mono">#1B6B45</code>) ও H3 (<code className="font-mono">#8A2D3B</code>) রঙ নিয়ন্ত্রণ করুন (<code className="font-mono">appConfig/readerSettings</code>)।
                    </td>
                  </tr>
                  <tr className={EXCEL_TR}>
                    <td className={EXCEL_TD_INDEX}>4</td>
                    <td
                      className={`${EXCEL_TD} font-semibold text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
                    >
                      Encoding
                    </td>
                    <td className={`${EXCEL_TD} text-zinc-700 dark:text-zinc-300`}>
                      UTF-8 Unicode (Avro / Noto Sans Bengali)
                    </td>
                  </tr>
                  <tr className={EXCEL_TR}>
                    <td className={EXCEL_TD_INDEX}>5</td>
                    <td
                      className={`${EXCEL_TD} font-semibold text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
                    >
                      Structure
                    </td>
                    <td className={`${EXCEL_TD} text-zinc-700 dark:text-zinc-300`}>
                      Heading 1 chapters, Heading 2 sub-topics, Heading 3 notes, clean filename
                    </td>
                  </tr>
                  <tr className={EXCEL_TR}>
                    <td className={EXCEL_TD_INDEX}>6</td>
                    <td
                      className={`${EXCEL_TD} font-semibold text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
                    >
                      Summary Split Rule
                    </td>
                    <td className={`${EXCEL_TD} space-y-1 text-zinc-700 dark:text-zinc-300`}>
                      <div>
                        <span className="font-semibold">DOCX:</span> আলাদা লাইনে <code className="font-mono">###SUMMARY###</code> অথবা <code className="font-mono">Heading 1</code> দিয়ে প্রতিটি Poster/Summary আলাদা করুন। ডকুমেন্টে কোথাও <code className="font-mono">###SUMMARY###</code> থাকলে <strong>শুধু</strong> ওই মার্কারেই ভাগ হবে (মার্কার লাইনটি কখনো দেখাবে না)। কোনো মার্কার না থাকলে শুধু টপ-লেভেল <code className="font-mono">Heading 1</code> (ডকুমেন্টের Title স্টাইল <code className="font-mono">.word-doc-title</code> বাদে) অনুযায়ী ভাগ হবে এবং শিরোনামটি দৃশ্যমান থাকবে। <code className="font-mono">Heading 2</code>, <code className="font-mono">Heading 3</code> বা বোল্ড সাবহেডিংয়ে কখনো ভাগ হবে না।
                      </div>
                      <div>
                        <span className="font-semibold">PDF:</span> আগের মতোই আলাদা লাইনে <code className="font-mono">###SUMMARY###</code> ব্যবহার করুন।
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <AiPromptStudio
            sectionIds={['book']}
            title="E-Book AI Prompts (HTML / Markdown)"
            subtitle="Excel ছাড়া সরাসরি UTF-8 Unicode ইবুক ও সামারি কনটেন্ট বানানোর ২টি প্রম্পট।"
          />
        </div>
      )}

      {/* TAB: Dedicated All-in-One AI Prompts Studio */}
      {activeTab === 'prompts' && (
        <AiPromptStudio
          sectionIds={['course', 'qb', 'exam_single', 'exam_multi', 'book']}
          defaultSectionId="course"
          title="All-in-One AI Prompt Library"
          subtitle="Course, Question Bank, Exam (Single-Sheet / Multi-Sheet) এবং E-Book—প্রতিটি সেকশনের ২টি করে কপিযোগ্য প্রম্পট।"
        />
      )}

      {/* TAB 5: Drive Sharing & Admin Workflow */}
      {activeTab === 'workflow' && (
        <div className={EXCEL_TABLE_WRAPPER}>
          <div className="overflow-x-auto">
            <table className={EXCEL_TABLE}>
              <thead>
                <tr className={EXCEL_THEAD_ROW}>
                  <th className={EXCEL_TH_INDEX}>#</th>
                  <th className={EXCEL_TH}>Step</th>
                  <th className={EXCEL_TH}>Action</th>
                  <th className={`${EXCEL_TH} text-right`}>Shortcut</th>
                </tr>
              </thead>
              <tbody className={EXCEL_TBODY}>
                <tr className={EXCEL_TR}>
                  <td className={EXCEL_TD_INDEX}>1</td>
                  <td
                    className={`${EXCEL_TD} font-semibold text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
                  >
                    Share Google Drive Folders
                  </td>
                  <td className={`${EXCEL_TD} text-zinc-600 dark:text-zinc-400`}>
                    Anyone with the link → Viewer
                  </td>
                  <td className={`${EXCEL_TD} text-right whitespace-nowrap`}>
                    <button
                      type="button"
                      onClick={() => onNavigate('sources')}
                      data-tip="Drive Sources"
                      aria-label="Drive Sources"
                      className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      <FolderKanban className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
                <tr className={EXCEL_TR}>
                  <td className={EXCEL_TD_INDEX}>2</td>
                  <td
                    className={`${EXCEL_TD} font-semibold text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
                  >
                    Scan &amp; Sync
                  </td>
                  <td className={`${EXCEL_TD} text-zinc-600 dark:text-zinc-400`}>
                    Auto-sync Courses, Books, QB, Articles
                  </td>
                  <td className={`${EXCEL_TD} text-right whitespace-nowrap`}>
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onNavigate('courses_catalog')}
                        data-tip="Courses"
                        aria-label="Courses"
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('qb_catalog')}
                        data-tip="Question Bank"
                        aria-label="Question Bank"
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      >
                        <HelpCircle className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('books_catalog')}
                        data-tip="Books"
                        aria-label="Books"
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      >
                        <BookMarked className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
                <tr className={EXCEL_TR}>
                  <td className={EXCEL_TD_INDEX}>3</td>
                  <td
                    className={`${EXCEL_TD} font-semibold text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
                  >
                    Exam Controls
                  </td>
                  <td className={`${EXCEL_TD} text-zinc-600 dark:text-zinc-400`}>
                    Upcoming / Running / Archive by RunningDate
                  </td>
                  <td className={`${EXCEL_TD} text-right whitespace-nowrap`}>
                    <button
                      type="button"
                      onClick={() => onNavigate('exams')}
                      data-tip="Exams"
                      aria-label="Exams"
                      className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      <CalendarClock className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
                <tr className={EXCEL_TR}>
                  <td className={EXCEL_TD_INDEX}>4</td>
                  <td
                    className={`${EXCEL_TD} font-semibold text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
                  >
                    Catalog Sync
                  </td>
                  <td className={`${EXCEL_TD} text-zinc-600 tabular-nums dark:text-zinc-400`}>
                    Catalog v{sources.catalogVersion}
                  </td>
                  <td className={`${EXCEL_TD} text-right text-zinc-400 dark:text-zinc-500`}>
                    Auto
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 6: Admin Guidelines — Content, eBook Linking & Packages */}
      {activeTab === 'guidelines' && (
        <div className="space-y-3.5">
          <div className="rounded-lg border border-zinc-200 bg-white p-4 sm:p-5 dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex flex-col gap-2 border-b border-zinc-100 pb-3 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Admin Guidelines — Content, eBook Linking &amp; Packages
                </h3>
              </div>
              <span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                Catalog v{sources.catalogVersion}
              </span>
            </div>

            <div className="mt-4 space-y-3.5">
              <div className="rounded-lg border border-indigo-200/80 bg-indigo-50/40 p-3.5 dark:border-indigo-900/50 dark:bg-indigo-950/25">
                <h4 className="text-xs font-semibold text-indigo-950 dark:text-indigo-200">
                  1. Question Bank ↔ eBook Linking
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                  যেকোনো Question Bank (<span className="font-medium">type == &quot;qb&quot;</span>) এডিট করার সময়{' '}
                  <span className="font-semibold">Linked eBooks</span> থেকে অ্যাক্টিভ বইগুলো সিলেক্ট করুন। ফাইলের নামের ভেতরে আর{' '}
                  <span className="font-medium">id-</span> লেখা বা আলাদা কোনো কোড যোগ করার প্রয়োজন নেই — সেভ করলেই অ্যাপে সরাসরি প্রশ্নব্যাংকের সাথে সংশ্লিষ্ট বইগুলো লিঙ্কড দেখাবে।
                </p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => onNavigate('qb_catalog')}
                    data-tip="Open Question Bank"
                    aria-label="Open Question Bank"
                    className="inline-flex h-7 w-7 items-center justify-center rounded border border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-zinc-900 dark:text-indigo-300"
                  >
                    <HelpCircle className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('books_catalog')}
                    data-tip="Open Books"
                    aria-label="Open Books"
                    className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                  >
                    <BookMarked className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/40 p-3.5 dark:border-emerald-900/50 dark:bg-emerald-950/25">
                <h4 className="text-xs font-semibold text-emerald-950 dark:text-emerald-200">
                  2. Free &amp; Paid Package Visibility
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                  অন্তত একটি ফ্রি প্যাকেজ (<span className="font-medium">priceText: &quot;Free&quot;</span> বা{' '}
                  <span className="font-medium">&quot;0&quot;</span>) <span className="font-semibold">Active</span> রাখুন এবং সেখানে নতুন ইউজারদের জন্য কোন কোন কোর্স, QB ও এক্সাম ফ্রি থাকবে তা সিলেক্ট করুন। ফ্রি প্যাকেজে সিলেক্ট করা কনটেন্টের বাইরের সব প্রিমিয়াম কনটেন্ট পেইড প্যাকেজগুলোতে রাখলে নতুন ও প্রিমিয়াম উভয় ইউজার অ্যাপে পরিষ্কারভাবে নিজেদের কনটেন্ট আলাদা দেখতে পাবে।
                </p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => onNavigate('packages')}
                    data-tip="Manage Packages"
                    aria-label="Manage Packages"
                    className="inline-flex h-7 w-7 items-center justify-center rounded border border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-zinc-900 dark:text-emerald-300"
                  >
                    <Package className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-amber-200/80 bg-amber-50/40 p-3.5 dark:border-amber-900/50 dark:bg-amber-950/25">
                <h4 className="text-xs font-semibold text-amber-950 dark:text-amber-200">
                  3. Exam Count &amp; Package Breakdown
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                  প্রতিটি Exam Course-এর মোট পরীক্ষার সংখ্যা (<span className="font-medium">examCount</span>) অটো-সেভ রাখা হয়েছে যাতে প্যাকেজ কার্ডে কয়টি কোর্স, কয়টি QB ও মোট কয়টি এক্সাম আছে তা নিখুঁতভাবে দেখায় (যেমন{' '}
                  <span className="font-semibold tabular-nums">17 Exams</span>)।
                </p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => onNavigate('exams')}
                    data-tip="Open Exams"
                    aria-label="Open Exams"
                    className="inline-flex h-7 w-7 items-center justify-center rounded border border-amber-200 bg-white text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-zinc-900 dark:text-amber-300"
                  >
                    <CalendarClock className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('settings')}
                    data-tip="View Security Rules"
                    aria-label="View Security Rules"
                    className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-cyan-200/80 bg-cyan-50/40 p-3.5 dark:border-cyan-900/50 dark:bg-cyan-950/25">
                <h4 className="text-xs font-semibold text-cyan-950 dark:text-cyan-200">
                  4. Book Kind (ebook / summary) &amp; Global Heading Colours
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                  Books ক্যাটালগে প্রতিটি PDF ও Word (.docx/.doc/.rtf) ফাইলের পাশে <code className="font-mono">bookKind</code> সিলেক্টর থেকে <code className="font-mono">ebook</code> (ডিফল্ট) বা <code className="font-mono">summary</code> সেট করুন—Drive re-sync করলে আগের মান অক্ষুণ্ণ থাকে। গ্লোবাল H1/H2/H3 রঙ Settings → Heading colours থেকে সেভ হয় (<code className="font-mono">appConfig/readerSettings</code>)।
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                  <span className="font-semibold">Poster / Summary ভাগ করার নিয়ম:</span>{' '}
                  <strong>DOCX</strong> ফাইলে প্রতিটি সামারি আলাদা করতে আলাদা লাইনে <code className="font-mono">###SUMMARY###</code> অথবা <code className="font-mono">Heading 1</code> ব্যবহার করুন (কোনো <code className="font-mono">###SUMMARY###</code> থাকলে শুধু ওই মার্কারেই ভাগ হবে ও মার্কার লুকানো থাকবে; না থাকলে টপ-লেভেল <code className="font-mono">Heading 1</code>, <code className="font-mono">.word-doc-title</code> বাদে, দিয়ে ভাগ হবে এবং শিরোনাম দৃশ্যমান থাকবে; H2/H3/বোল্ডে ভাগ হবে না)। <strong>PDF</strong> ফাইলে আলাদা লাইনে <code className="font-mono">###SUMMARY###</code> ব্যবহার করুন।
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 8: App Structure Reference */}
      {activeTab === 'app_structure' && <AppStructureReferenceSection />}
    </div>
  );
}
