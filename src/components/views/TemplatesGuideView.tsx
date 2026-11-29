import { useState } from 'react';
import {
  BookMarked,
  BookOpen,
  CalendarClock,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileSpreadsheet,
  FolderKanban,
  HelpCircle,
  ListChecks,
} from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import {
  COURSE_TEMPLATE_HEADERS,
  downloadBookStarterTemplate,
  downloadCourseTemplate,
  downloadExamMultiSheetTemplate,
  downloadExamSingleSheetCsvTemplate,
  downloadQbTemplate,
  EXAM_COURSES_HEADERS,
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

export type TemplateGuideTab = 'course' | 'qb' | 'exam' | 'book' | 'workflow';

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
}[] = [
  { id: 'course', label: 'Course Template', icon: BookOpen },
  { id: 'qb', label: 'Question Bank (QB)', icon: HelpCircle },
  { id: 'exam', label: 'Exam Workbook', icon: CalendarClock },
  { id: 'book', label: 'E-Book Guidelines', icon: BookMarked },
  { id: 'workflow', label: 'Drive & Workflow', icon: ListChecks },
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
                  className={`${EXCEL_TD} font-mono font-semibold text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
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
                  className={`${EXCEL_TD} font-mono text-[11px] text-zinc-500 dark:text-zinc-400`}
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
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-xs font-medium text-zinc-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:border-indigo-700 dark:hover:bg-indigo-950/40 dark:hover:text-indigo-300"
        >
          {isCopied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              Copied Tab-Separated
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              Copy Column Headers
            </>
          )}
        </button>
      </div>
      <div className="mt-2 overflow-x-auto rounded-md border border-zinc-200 bg-zinc-50 px-3 py-1.5 font-mono text-[11px] text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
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
          <p className="mt-0.5 truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
            {url || 'Not configured yet — set URL in Drive Sources'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {valid && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 hover:border-indigo-300 hover:text-indigo-700 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:border-indigo-700 dark:hover:text-indigo-300"
            >
              Open Drive Folder
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
          <button
            type="button"
            onClick={() => onNavigate(targetSection)}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 whitespace-nowrap dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950"
          >
            Go to {sectionLabel}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3.5">
      {/* Header & Tabs */}
      <div className="rounded-lg border border-zinc-200 bg-white p-3.5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Templates &amp; Column Specs
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('sources')}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <FolderKanban className="h-3.5 w-3.5" />
            Drive Sources
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap gap-0.5 rounded-md bg-zinc-100 p-0.5 dark:bg-zinc-950">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${
                    active ? 'text-indigo-600 dark:text-indigo-400' : 'text-zinc-400'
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
            'Courses Folder (coursesDriveUrl)',
            sources.coursesDriveUrl,
            'courses_catalog',
            'Courses'
          )}

          <div className="flex flex-col gap-2.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900">
            <h3 className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Course Template
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => downloadCourseTemplate('xlsx')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Download .xlsx
              </button>
              <button
                type="button"
                onClick={() => downloadCourseTemplate('csv')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Download className="h-3.5 w-3.5" />
                Download .csv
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
        </div>
      )}

      {/* TAB 2: Question Bank (QB) Template */}
      {activeTab === 'qb' && (
        <div className="space-y-3">
          {renderDriveBanner(
            'Question Bank Folder (questionBankDriveUrl)',
            sources.questionBankDriveUrl,
            'qb_catalog',
            'Question Bank'
          )}

          <div className="flex flex-col gap-2.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900">
            <h3 className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Question Bank Template
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => downloadQbTemplate('xlsx')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Download .xlsx
              </button>
              <button
                type="button"
                onClick={() => downloadQbTemplate('csv')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Download className="h-3.5 w-3.5" />
                Download .csv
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
        </div>
      )}

      {/* TAB 3: Exam Workbook Template */}
      {activeTab === 'exam' && (
        <div className="space-y-3">
          {renderDriveBanner(
            'Exams Folder (examsSourceUrl)',
            sources.examsSourceUrl,
            'exams',
            'Exams'
          )}

          <div className="flex flex-col gap-2.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900">
            <h3 className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Exam Workbook Template
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={downloadExamMultiSheetTemplate}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Download Multi-Sheet .xlsx
              </button>
              <button
                type="button"
                onClick={downloadExamSingleSheetCsvTemplate}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Download className="h-3.5 w-3.5" />
                Download .csv
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            <HeaderCopyStrip
              label="Sheet 1 — Courses"
              headers={EXAM_COURSES_HEADERS}
              copiedKey={copiedKey}
              onCopy={handleCopyHeaders}
            />
            <HeaderCopyStrip
              label="Sheet 2 — Routine / Exams"
              headers={EXAM_ROUTINE_HEADERS}
              copiedKey={copiedKey}
              onCopy={handleCopyHeaders}
            />
            <HeaderCopyStrip
              label="Sheet 3+ — Questions (<SheetName>)"
              headers={EXAM_QUESTIONS_HEADERS}
              copiedKey={copiedKey}
              onCopy={handleCopyHeaders}
            />
            <HeaderCopyStrip
              label="Single-Sheet CSV"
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
                    <th className={EXCEL_TH}>RunningDate Rule (YYYY-MM-DD)</th>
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
                    <td className={`${EXCEL_TD} font-mono text-zinc-700 dark:text-zinc-300`}>
                      Today &lt; RunningDate
                    </td>
                  </tr>
                  <tr className={EXCEL_TR}>
                    <td className={EXCEL_TD_INDEX}>2</td>
                    <td
                      className={`${EXCEL_TD} font-semibold text-emerald-600 whitespace-nowrap dark:text-emerald-400`}
                    >
                      Running
                    </td>
                    <td className={`${EXCEL_TD} font-mono text-zinc-700 dark:text-zinc-300`}>
                      Today === RunningDate
                    </td>
                  </tr>
                  <tr className={EXCEL_TR}>
                    <td className={EXCEL_TD_INDEX}>3</td>
                    <td
                      className={`${EXCEL_TD} font-semibold text-zinc-700 whitespace-nowrap dark:text-zinc-300`}
                    >
                      Archive
                    </td>
                    <td className={`${EXCEL_TD} font-mono text-zinc-700 dark:text-zinc-300`}>
                      Today &gt; RunningDate or manual Archive
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: E-Book Guidelines */}
      {activeTab === 'book' && (
        <div className="space-y-3">
          {renderDriveBanner(
            'Books Folder (booksDriveUrl)',
            sources.booksDriveUrl,
            'books_catalog',
            'Books'
          )}

          <div className="flex flex-col gap-2.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900">
            <h3 className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              E-Book Starter Templates
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => downloadBookStarterTemplate('html')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700 whitespace-nowrap"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                Download .html
              </button>
              <button
                type="button"
                onClick={() => downloadBookStarterTemplate('md')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Download className="h-3.5 w-3.5" />
                Download .md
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
                    <td className={`${EXCEL_TD} font-mono text-zinc-700 dark:text-zinc-300`}>
                      .pdf, .docx, Google Docs, .html, .md, .txt
                    </td>
                  </tr>
                  <tr className={EXCEL_TR}>
                    <td className={EXCEL_TD_INDEX}>2</td>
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
                    <td className={EXCEL_TD_INDEX}>3</td>
                    <td
                      className={`${EXCEL_TD} font-semibold text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
                    >
                      Structure
                    </td>
                    <td className={`${EXCEL_TD} text-zinc-700 dark:text-zinc-300`}>
                      Heading 1 chapters, Heading 2 sub-topics, clean filename
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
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
                    Share Drive Folders
                  </td>
                  <td className={`${EXCEL_TD} text-zinc-600 dark:text-zinc-400`}>
                    Anyone with the link → Viewer
                  </td>
                  <td className={`${EXCEL_TD} text-right whitespace-nowrap`}>
                    <button
                      type="button"
                      onClick={() => onNavigate('sources')}
                      className="rounded border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      Drive Sources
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
                        className="rounded border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      >
                        Courses
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('qb_catalog')}
                        className="rounded border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      >
                        QB
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('books_catalog')}
                        className="rounded border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      >
                        Books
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
                      className="rounded border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      Exams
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
                  <td className={`${EXCEL_TD} font-mono text-zinc-600 tabular-nums dark:text-zinc-400`}>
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
    </div>
  );
}
