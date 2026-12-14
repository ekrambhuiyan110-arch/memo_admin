import { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookMarked,
  BookOpen,
  CalendarCheck2,
  Eraser,
  ExternalLink,
  FolderKanban,
  HelpCircle,
  Megaphone,
  Package,
  Plus,
  Send,
  Settings,
  Users,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { saveMaintenanceNoticeOnly } from '../../services/memorizerService';
import type {
  AdminSection,
  ContentCatalogItem,
  ContentSourcesConfig,
  ExamControlItem,
  ExamCourseCatalogItem,
  GlobalAppConfig,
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
import { formatRelativeTime, isSafeHttpUrl } from '../../utils/firestore';
import { SECTION_THEME } from '../../utils/sectionTheme';
import { StatusBadge, examStatusToTone } from '../StatusBadge';

interface OverviewViewProps {
  loading: boolean;
  users: UserProfile[];
  contentCatalog: ContentCatalogItem[];
  courses: ExamCourseCatalogItem[];
  examControls: ExamControlItem[];
  sources: ContentSourcesConfig;
  globalConfig: GlobalAppConfig;
  onNavigate: (section: AdminSection) => void;
  onGlobalConfigUpdated: (next: GlobalAppConfig) => void;
}

export function OverviewView({
  loading,
  users,
  contentCatalog,
  courses,
  examControls,
  sources,
  globalConfig,
  onNavigate,
  onGlobalConfigUpdated,
}: OverviewViewProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [noticeDraft, setNoticeDraft] = useState(globalConfig.maintenanceNotice);
  const [savingNotice, setSavingNotice] = useState(false);

  useEffect(() => {
    setNoticeDraft(globalConfig.maintenanceNotice);
  }, [globalConfig.maintenanceNotice]);

  const totalUsers = users.length;
  const activeAdmins = users.filter((u) => u.isAdmin || u.role === 'admin').length;
  const suspendedUsers = users.filter((u) => u.isSuspended).length;

  const courseItems = contentCatalog.filter((c) => c.type === 'course' && !c.isDeleted);
  const bookItems = contentCatalog.filter((c) => c.type === 'book' && !c.isDeleted);
  const qbItems = contentCatalog.filter((c) => c.type === 'qb' && !c.isDeleted);

  const sourceEntries = [
    {
      key: 'coursesDriveUrl',
      label: 'Courses Folder',
      url: sources.coursesDriveUrl,
      oneDriveUrl: sources.coursesOneDriveUrl,
    },
    {
      key: 'questionBankDriveUrl',
      label: 'Question Bank Folder',
      url: sources.questionBankDriveUrl,
      oneDriveUrl: sources.questionBankOneDriveUrl,
    },
    {
      key: 'booksDriveUrl',
      label: 'Books Folder',
      url: sources.booksDriveUrl,
      oneDriveUrl: sources.booksOneDriveUrl,
    },
    {
      key: 'apkUploadDriveUrl',
      label: 'APK Upload Drive',
      url: sources.apkUploadDriveUrl,
      oneDriveUrl: sources.apkUploadOneDriveUrl,
    },
    {
      key: 'articlesSourceUrl',
      label: 'Articles Source',
      url: sources.articlesSourceUrl,
      oneDriveUrl: sources.articlesOneDriveUrl,
    },
    {
      key: 'examsSourceUrl',
      label: 'Exams Source',
      url: sources.examsSourceUrl,
      oneDriveUrl: sources.examsOneDriveUrl,
    },
  ];

  const publishedCoursesCount = courses.filter((c) => c.isPublished).length;
  const runningExamsCount = examControls.filter((e) => e.status === 'Running').length;

  const handleSaveNotice = async (nextText: string) => {
    if (!user?.email) return;
    setSavingNotice(true);
    try {
      await saveMaintenanceNoticeOnly(nextText, user.email);
      setNoticeDraft(nextText);
      onGlobalConfigUpdated({
        ...globalConfig,
        maintenanceNotice: nextText.trim(),
        updatedBy: user.email,
      });
      showToast(
        nextText.trim() ? 'Maintenance notice published' : 'Maintenance notice cleared',
        'success'
      );
    } catch (err) {
      showToast(
        'Failed to update maintenance notice',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setSavingNotice(false);
    }
  };

  const quickLaunchSections: {
    section: AdminSection;
    label: string;
    icon: typeof BookOpen;
  }[] = [
    { section: 'courses_catalog', label: 'Courses', icon: BookOpen },
    { section: 'exams', label: 'Exams', icon: CalendarCheck2 },
    { section: 'qb_catalog', label: 'Q. Bank', icon: HelpCircle },
    { section: 'books_catalog', label: 'Books', icon: BookMarked },
    { section: 'packages', label: 'Packages', icon: Package },
    { section: 'sources', label: 'Sources', icon: FolderKanban },
  ];

  const summaryCards: {
    section: AdminSection;
    label: string;
    shortLabel: string;
    value: string;
    desktopValue: string;
    subtext: string;
    icon: typeof BookOpen;
  }[] = [
    {
      section: 'courses_catalog',
      label: 'Courses',
      shortLabel: 'Courses',
      value: `${courseItems.filter((c) => c.isPublished).length}/${courseItems.length}`,
      desktopValue: `${courseItems.filter((c) => c.isPublished).length} / ${courseItems.length}`,
      subtext: 'Active / total',
      icon: BookOpen,
    },
    {
      section: 'exams',
      label: 'Exams & Running',
      shortLabel: 'Exams',
      value: `${publishedCoursesCount}/${runningExamsCount}`,
      desktopValue: `${publishedCoursesCount} / ${runningExamsCount}`,
      subtext: `${examControls.length} exams`,
      icon: CalendarCheck2,
    },
    {
      section: 'users',
      label: 'Users',
      shortLabel: 'Users',
      value: String(totalUsers),
      desktopValue: String(totalUsers),
      subtext: `${activeAdmins} admins · ${suspendedUsers} suspended`,
      icon: Users,
    },
    {
      section: 'books_catalog',
      label: 'Books',
      shortLabel: 'Books',
      value: `${bookItems.filter((b) => b.isPublished).length}/${bookItems.length}`,
      desktopValue: `${bookItems.filter((b) => b.isPublished).length} / ${bookItems.length}`,
      subtext: 'Active / total',
      icon: BookMarked,
    },
    {
      section: 'qb_catalog',
      label: 'Question Bank',
      shortLabel: 'QBank',
      value: `${qbItems.filter((q) => q.isPublished).length}/${qbItems.length}`,
      desktopValue: `${qbItems.filter((q) => q.isPublished).length} / ${qbItems.length}`,
      subtext: 'Active / total',
      icon: HelpCircle,
    },
  ];

  return (
    <div className="space-y-4">
      {/* Able Pro Inspired Compact Blue Hero + Colorized Section Launchpad */}
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-blue-600 via-blue-600 to-indigo-600 p-4 text-white shadow-xs sm:p-5">
        <svg
          aria-hidden="true"
          viewBox="0 0 420 140"
          className="pointer-events-none absolute -right-8 -top-6 h-44 w-auto opacity-15"
        >
          <circle cx="320" cy="70" r="90" fill="currentColor" />
          <circle cx="240" cy="110" r="65" fill="currentColor" />
        </svg>

        <div className="relative flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold tracking-tight text-white sm:text-lg">
              Memorizer Control Center
            </h2>
            <p className="mt-0.5 text-xs text-blue-100 tabular-nums">
              {courseItems.length} courses · {examControls.length} exams · {totalUsers} users · Catalog v{sources.catalogVersion}
            </p>
          </div>

          {/* Colorized Section Quick-Jump Buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            {quickLaunchSections.map((item) => {
              const Icon = item.icon;
              const tokens = SECTION_THEME[item.section];
              return (
                <button
                  key={item.section}
                  type="button"
                  onClick={() => onNavigate(item.section)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-white/95 px-2.5 text-xs font-medium text-slate-800 shadow-xs transition-all duration-150 hover:-translate-y-0.5 hover:bg-white dark:bg-slate-900/95 dark:text-slate-100 dark:hover:bg-slate-900"
                >
                  <span
                    className={`inline-flex h-5 w-5 items-center justify-center rounded-md ${tokens.iconChip}`}
                  >
                    <Icon className="h-3 w-3" />
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Compact Colorized Summary KPI Strip */}
      <section aria-label="Summary Metrics">
        <div className="grid grid-cols-5 gap-1.5 sm:gap-3">
          {loading
            ? Array.from({ length: 5 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-[74px] animate-pulse rounded-xl border border-slate-200/85 bg-white p-2.5 sm:h-[92px] sm:p-3.5 dark:border-slate-800 dark:bg-[#11141B]"
                >
                  <div className="h-2.5 w-10 rounded bg-slate-200 sm:w-16 dark:bg-slate-800" />
                  <div className="mt-3 h-4 w-8 rounded bg-slate-200 sm:h-5 sm:w-14 dark:bg-slate-800" />
                </div>
              ))
            : summaryCards.map((card) => {
                const Icon = card.icon;
                const tokens = SECTION_THEME[card.section];
                return (
                  <button
                    key={card.label}
                    type="button"
                    onClick={() => onNavigate(card.section)}
                    className={`group flex min-w-0 flex-col items-center justify-between rounded-xl border border-slate-200/85 bg-white px-1.5 py-2.5 text-center transition-all duration-150 hover:-translate-y-0.5 sm:items-stretch sm:p-3.5 sm:text-left dark:border-slate-800 dark:bg-[#11141B] ${tokens.cardHover}`}
                  >
                    <div className="flex w-full flex-col items-center gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                      <span className="w-full truncate text-[10px] font-medium leading-tight text-slate-500 sm:order-1 sm:w-auto sm:text-xs dark:text-slate-400">
                        <span className="sm:hidden">{card.shortLabel}</span>
                        <span className="hidden sm:inline">{card.label}</span>
                      </span>
                      <span
                        className={`order-first inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-transform duration-150 group-hover:scale-105 sm:order-2 sm:h-8 sm:w-8 ${tokens.iconChip}`}
                      >
                        <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                      </span>
                    </div>
                    <div className="mt-1 font-display text-xs font-semibold tracking-tight text-slate-900 tabular-nums sm:mt-2 sm:text-xl dark:text-slate-100">
                      <span className="sm:hidden">{card.value}</span>
                      <span className="hidden sm:inline">{card.desktopValue}</span>
                    </div>
                    <p className="mt-0.5 hidden truncate text-[11px] text-slate-500 sm:block dark:text-slate-400">
                      {card.subtext}
                    </p>
                  </button>
                );
              })}
        </div>
      </section>

      {/* Drive Sources Table + Maintenance Notice */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className={`${EXCEL_TABLE_WRAPPER} lg:col-span-7`}>
          <div className="flex items-center justify-between gap-4 border-b border-slate-200/80 bg-slate-50/70 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex h-6 w-6 items-center justify-center rounded-lg ${SECTION_THEME.sources.iconChip}`}
              >
                <FolderKanban className="h-3.5 w-3.5" />
              </span>
              <h2 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                Drive Sources
              </h2>
              <span className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                v{sources.catalogVersion}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('sources')}
              aria-label="Manage Sources"
              data-tip="Manage Sources"
              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${SECTION_THEME.sources.softBtn}`}
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className={EXCEL_TABLE}>
              <thead>
                <tr className={EXCEL_THEAD_ROW}>
                  <th className={EXCEL_TH_INDEX}>#</th>
                  <th className={EXCEL_TH}>Source</th>
                  <th className={EXCEL_TH}>URL</th>
                  <th className={`${EXCEL_TH} text-right`}>Link</th>
                </tr>
              </thead>
              <tbody className={EXCEL_TBODY}>
                {sourceEntries.map((item, idx) => {
                  const hasGoogle = item.url.trim().length > 0 && isSafeHttpUrl(item.url);
                  const hasOneDrive =
                    item.oneDriveUrl.trim().length > 0 && isSafeHttpUrl(item.oneDriveUrl);
                  return (
                    <tr key={item.key} className={EXCEL_TR}>
                      <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                      <td
                        className={`${EXCEL_TD} font-medium text-slate-900 whitespace-nowrap dark:text-slate-100`}
                      >
                        {item.label}
                      </td>
                      <td
                        className={`${EXCEL_TD} max-w-[260px] text-[11px] text-slate-500 dark:text-slate-400`}
                      >
                        {!hasGoogle && !hasOneDrive ? (
                          'Not set'
                        ) : (
                          <div className="space-y-0.5">
                            {hasGoogle && (
                              <p className="truncate" title={item.url}>
                                {item.url}
                              </p>
                            )}
                            {hasOneDrive && (
                              <p
                                className="truncate text-sky-600 dark:text-sky-400"
                                title={item.oneDriveUrl}
                              >
                                OneDrive: {item.oneDriveUrl}
                              </p>
                            )}
                          </div>
                        )}
                      </td>
                      <td className={`${EXCEL_TD} text-right whitespace-nowrap`}>
                        {hasGoogle || hasOneDrive ? (
                          <div className="inline-flex items-center justify-end gap-1">
                            {hasGoogle && (
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Open ${item.label} in Google Drive`}
                                data-tip="Open in Google Drive"
                                className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition-colors ${SECTION_THEME.sources.softBtn}`}
                              >
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                            {hasOneDrive && (
                              <a
                                href={item.oneDriveUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Open ${item.label} in OneDrive`}
                                data-tip="Open in OneDrive"
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-sky-50 text-sky-600 transition-colors hover:bg-sky-100 dark:bg-sky-950/60 dark:text-sky-400 dark:hover:bg-sky-900/60"
                              >
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onNavigate('sources')}
                            aria-label={`Set ${item.label}`}
                            data-tip="Set Source URL"
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="flex flex-col justify-between rounded-xl border border-slate-200/85 bg-white p-4 lg:col-span-5 dark:border-slate-800 dark:bg-[#11141B]">
          <div>
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-2.5 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
                  <Megaphone className="h-3.5 w-3.5" />
                </span>
                <h2 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Maintenance Notice
                </h2>
              </div>
              <StatusBadge
                tone={globalConfig.maintenanceNotice.trim() ? 'upcoming' : 'archive'}
                label={globalConfig.maintenanceNotice.trim() ? 'Active' : 'Inactive'}
              />
            </div>

            <textarea
              value={noticeDraft}
              onChange={(e) => setNoticeDraft(e.target.value)}
              rows={4}
              placeholder="Notice message (optional)"
              className="mt-3 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-950"
            />
          </div>

          <div className="mt-3 flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={savingNotice || !globalConfig.maintenanceNotice.trim()}
              onClick={() => handleSaveNotice('')}
              aria-label="Clear Notice"
              data-tip="Clear Notice"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
            >
              <Eraser className="h-3.5 w-3.5" />
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                aria-label="Global Settings"
                data-tip="Global Settings"
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${SECTION_THEME.settings.softBtn}`}
              >
                <Settings className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={savingNotice}
                onClick={() => handleSaveNotice(noticeDraft)}
                aria-label="Publish Notice"
                data-tip={savingNotice ? 'Publishing...' : 'Publish Notice'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white shadow-xs transition-colors hover:bg-blue-700 disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Recent Exams & Learners Tables */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className={EXCEL_TABLE_WRAPPER}>
          <div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50/70 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex h-6 w-6 items-center justify-center rounded-lg ${SECTION_THEME.exams.iconChip}`}
              >
                <CalendarCheck2 className="h-3.5 w-3.5" />
              </span>
              <h2 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                Exams ({examControls.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('exams')}
              aria-label="Manage Exams"
              data-tip="Manage Exams"
              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${SECTION_THEME.exams.softBtn}`}
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {loading ? (
            <div className="space-y-2 p-3.5">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-7 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
              ))}
            </div>
          ) : examControls.length === 0 ? (
            <p className="py-7 text-center text-xs text-slate-500 dark:text-slate-400">
              No exams configured.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className={EXCEL_TABLE}>
                <thead>
                  <tr className={EXCEL_THEAD_ROW}>
                    <th className={EXCEL_TH_INDEX}>#</th>
                    <th className={EXCEL_TH}>Exam</th>
                    <th className={EXCEL_TH}>Subject</th>
                    <th className={EXCEL_TH}>RunningDate</th>
                    <th className={EXCEL_TH}>Status</th>
                  </tr>
                </thead>
                <tbody className={EXCEL_TBODY}>
                  {examControls.slice(0, 6).map((exam) => (
                    <tr key={exam.examId} className={EXCEL_TR}>
                      <td className={EXCEL_TD_INDEX}>{exam.serialNumber}</td>
                      <td className={`${EXCEL_TD} font-medium text-slate-900 dark:text-slate-100`}>
                        <span className="block max-w-[180px] truncate">{exam.title}</span>
                      </td>
                      <td
                        className={`${EXCEL_TD} text-slate-600 whitespace-nowrap dark:text-slate-400`}
                      >
                        {exam.subject}
                      </td>
                      <td
                        className={`${EXCEL_TD} text-[11px] text-slate-600 tabular-nums whitespace-nowrap dark:text-slate-400`}
                      >
                        {exam.runningDate || exam.examDate || '—'}
                      </td>
                      <td className={`${EXCEL_TD} whitespace-nowrap`}>
                        <StatusBadge tone={examStatusToTone(exam.status)} label={exam.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className={EXCEL_TABLE_WRAPPER}>
          <div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50/70 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex h-6 w-6 items-center justify-center rounded-lg ${SECTION_THEME.users.iconChip}`}
              >
                <Users className="h-3.5 w-3.5" />
              </span>
              <h2 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                Recent Users ({users.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('users')}
              aria-label="View All Users"
              data-tip="View All Users"
              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${SECTION_THEME.users.softBtn}`}
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {loading ? (
            <div className="space-y-2 p-3.5">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-7 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
              ))}
            </div>
          ) : users.length === 0 ? (
            <p className="py-7 text-center text-xs text-slate-500 dark:text-slate-400">
              No users found.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className={EXCEL_TABLE}>
                <thead>
                  <tr className={EXCEL_THEAD_ROW}>
                    <th className={EXCEL_TH_INDEX}>#</th>
                    <th className={EXCEL_TH}>Learner</th>
                    <th className={EXCEL_TH}>Auth</th>
                    <th className={`${EXCEL_TH} text-right`}>Active</th>
                  </tr>
                </thead>
                <tbody className={EXCEL_TBODY}>
                  {users.slice(0, 6).map((u, idx) => (
                    <tr key={u.uid} className={EXCEL_TR}>
                      <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                      <td className={EXCEL_TD}>
                        <p className="max-w-[180px] truncate font-medium text-slate-900 dark:text-slate-100">
                          {u.displayName || 'Unnamed'}
                        </p>
                        <p className="max-w-[180px] truncate text-[10px] text-slate-500 dark:text-slate-400">
                          {u.email || u.phoneNumber || u.uid}
                        </p>
                      </td>
                      <td
                        className={`${EXCEL_TD} capitalize text-slate-600 whitespace-nowrap dark:text-slate-400`}
                      >
                        {u.authMethod}
                      </td>
                      <td
                        className={`${EXCEL_TD} text-right text-[11px] text-slate-500 tabular-nums whitespace-nowrap dark:text-slate-400`}
                      >
                        {formatRelativeTime(u.lastActiveAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
