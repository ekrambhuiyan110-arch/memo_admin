import { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookMarked,
  BookOpen,
  CalendarCheck2,
  Eraser,
  ExternalLink,
  HelpCircle,
  Megaphone,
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
    { key: 'coursesDriveUrl', label: 'Courses Folder', url: sources.coursesDriveUrl },
    {
      key: 'questionBankDriveUrl',
      label: 'Question Bank Folder',
      url: sources.questionBankDriveUrl,
    },
    { key: 'booksDriveUrl', label: 'Books Folder', url: sources.booksDriveUrl },
    { key: 'apkUploadDriveUrl', label: 'APK Upload Drive', url: sources.apkUploadDriveUrl },
    { key: 'articlesSourceUrl', label: 'Articles Source', url: sources.articlesSourceUrl },
    { key: 'examsSourceUrl', label: 'Exams Source', url: sources.examsSourceUrl },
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

  const summaryCards = [
    {
      label: 'Courses',
      shortLabel: 'Courses',
      value: `${courseItems.filter((c) => c.isPublished).length}/${courseItems.length}`,
      desktopValue: `${courseItems.filter((c) => c.isPublished).length} / ${courseItems.length}`,
      subtext: 'Active / total',
      icon: BookOpen,
      iconBadgeClass:
        'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400',
      onClick: () => onNavigate('courses_catalog'),
    },
    {
      label: 'Exams & Running',
      shortLabel: 'Exams',
      value: `${publishedCoursesCount}/${runningExamsCount}`,
      desktopValue: `${publishedCoursesCount} / ${runningExamsCount}`,
      subtext: `${examControls.length} exams`,
      icon: CalendarCheck2,
      iconBadgeClass:
        'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400',
      onClick: () => onNavigate('exams'),
    },
    {
      label: 'Users',
      shortLabel: 'Users',
      value: String(totalUsers),
      desktopValue: String(totalUsers),
      subtext: `${activeAdmins} admins · ${suspendedUsers} suspended`,
      icon: Users,
      iconBadgeClass:
        'bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400',
      onClick: () => onNavigate('users'),
    },
    {
      label: 'Books',
      shortLabel: 'Books',
      value: `${bookItems.filter((b) => b.isPublished).length}/${bookItems.length}`,
      desktopValue: `${bookItems.filter((b) => b.isPublished).length} / ${bookItems.length}`,
      subtext: 'Active / total',
      icon: BookMarked,
      iconBadgeClass:
        'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400',
      onClick: () => onNavigate('books_catalog'),
    },
    {
      label: 'Question Bank',
      shortLabel: 'QBank',
      value: `${qbItems.filter((q) => q.isPublished).length}/${qbItems.length}`,
      desktopValue: `${qbItems.filter((q) => q.isPublished).length} / ${qbItems.length}`,
      subtext: 'Active / total',
      icon: HelpCircle,
      iconBadgeClass:
        'bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400',
      onClick: () => onNavigate('qb_catalog'),
    },
  ];

  return (
    <div className="space-y-4">
      {/* Compact Summary KPI Strip */}
      <section aria-label="Summary Metrics">
        <div className="grid grid-cols-5 gap-1.5 sm:gap-2.5">
          {loading
            ? Array.from({ length: 5 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-[68px] animate-pulse rounded-lg border border-zinc-200 bg-white p-2 sm:h-[82px] sm:p-3 dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <div className="h-2.5 w-10 rounded bg-zinc-200 sm:w-16 dark:bg-zinc-800" />
                  <div className="mt-2.5 h-4 w-8 rounded bg-zinc-200 sm:h-5 sm:w-14 dark:bg-zinc-800" />
                </div>
              ))
            : summaryCards.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.label}
                    type="button"
                    onClick={card.onClick}
                    className="group flex min-w-0 flex-col items-center justify-between rounded-lg border border-zinc-200 bg-white px-1.5 py-2 text-center transition-colors hover:border-indigo-400 sm:items-stretch sm:p-3 sm:text-left dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-indigo-500/70"
                  >
                    <div className="flex w-full flex-col items-center gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                      <span className="w-full truncate text-[10px] font-medium leading-tight text-zinc-500 sm:order-1 sm:w-auto sm:text-[11px] dark:text-zinc-400">
                        <span className="sm:hidden">{card.shortLabel}</span>
                        <span className="hidden sm:inline">{card.label}</span>
                      </span>
                      <span
                        className={`order-first inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md sm:order-2 sm:h-6 sm:w-6 ${card.iconBadgeClass}`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                    </div>
                    <div className="mt-1 font-display text-xs font-semibold tracking-tight text-zinc-900 tabular-nums sm:mt-1.5 sm:text-xl dark:text-zinc-100">
                      <span className="sm:hidden">{card.value}</span>
                      <span className="hidden sm:inline">{card.desktopValue}</span>
                    </div>
                    <p className="mt-0.5 hidden truncate text-[11px] text-zinc-500 sm:block dark:text-zinc-400">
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
          <div className="flex items-center justify-between gap-4 border-b border-zinc-200 bg-zinc-50/80 px-3.5 py-2 dark:border-zinc-800 dark:bg-zinc-950/60">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Drive Sources
              </h2>
              <span className="text-[11px] text-zinc-500 tabular-nums dark:text-zinc-400">
                v{sources.catalogVersion}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('sources')}
              aria-label="Manage Sources"
              data-tip="Manage Sources"
              className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-indigo-600 hover:bg-indigo-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-indigo-400 dark:hover:bg-indigo-950/50"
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
                  const hasUrl = item.url.trim().length > 0 && isSafeHttpUrl(item.url);
                  return (
                    <tr key={item.key} className={EXCEL_TR}>
                      <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                      <td
                        className={`${EXCEL_TD} font-medium text-zinc-900 whitespace-nowrap dark:text-zinc-100`}
                      >
                        {item.label}
                      </td>
                      <td
                        className={`${EXCEL_TD} max-w-[260px] truncate text-[11px] text-zinc-500 dark:text-zinc-400`}
                      >
                        {hasUrl ? item.url : 'Not set'}
                      </td>
                      <td className={`${EXCEL_TD} text-right whitespace-nowrap`}>
                        {hasUrl ? (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open ${item.label}`}
                            data-tip="Open in Drive"
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:border-indigo-500 dark:hover:text-indigo-300"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onNavigate('sources')}
                            aria-label={`Set ${item.label}`}
                            data-tip="Set Source URL"
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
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

        <section className="flex flex-col justify-between rounded-lg border border-zinc-200 bg-white p-3.5 lg:col-span-5 dark:border-zinc-800 dark:bg-zinc-900">
          <div>
            <div className="flex items-center justify-between gap-3 border-b border-zinc-100 pb-2.5 dark:border-zinc-800">
              <div className="flex items-center gap-1.5">
                <Megaphone className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                <h2 className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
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
              className="mt-2.5 w-full rounded-md border border-zinc-200 bg-zinc-50/70 px-2.5 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:bg-zinc-950"
            />
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={savingNotice || !globalConfig.maintenanceNotice.trim()}
              onClick={() => handleSaveNotice('')}
              aria-label="Clear Notice"
              data-tip="Clear Notice"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 disabled:opacity-45 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              <Eraser className="h-3.5 w-3.5" />
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                aria-label="Global Settings"
                data-tip="Global Settings"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
              >
                <Settings className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={savingNotice}
                onClick={() => handleSaveNotice(noticeDraft)}
                aria-label="Publish Notice"
                data-tip={savingNotice ? 'Publishing...' : 'Publish Notice'}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60"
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
          <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-50/80 px-3.5 py-2 dark:border-zinc-800 dark:bg-zinc-950/60">
            <h2 className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Exams ({examControls.length})
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('exams')}
              aria-label="Manage Exams"
              data-tip="Manage Exams"
              className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-indigo-600 hover:bg-indigo-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-indigo-400 dark:hover:bg-indigo-950/50"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {loading ? (
            <div className="space-y-2 p-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-7 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
              ))}
            </div>
          ) : examControls.length === 0 ? (
            <p className="py-7 text-center text-xs text-zinc-500 dark:text-zinc-400">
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
                      <td className={`${EXCEL_TD} font-medium text-zinc-900 dark:text-zinc-100`}>
                        <span className="block max-w-[180px] truncate">{exam.title}</span>
                      </td>
                      <td
                        className={`${EXCEL_TD} text-zinc-600 whitespace-nowrap dark:text-zinc-400`}
                      >
                        {exam.subject}
                      </td>
                      <td
                        className={`${EXCEL_TD} text-[11px] text-zinc-600 tabular-nums whitespace-nowrap dark:text-zinc-400`}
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
          <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-50/80 px-3.5 py-2 dark:border-zinc-800 dark:bg-zinc-950/60">
            <h2 className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Recent Users ({users.length})
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('users')}
              aria-label="View All Users"
              data-tip="View All Users"
              className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-indigo-600 hover:bg-indigo-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-indigo-400 dark:hover:bg-indigo-950/50"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {loading ? (
            <div className="space-y-2 p-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-7 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
              ))}
            </div>
          ) : users.length === 0 ? (
            <p className="py-7 text-center text-xs text-zinc-500 dark:text-zinc-400">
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
                        <p className="max-w-[180px] truncate font-medium text-zinc-900 dark:text-zinc-100">
                          {u.displayName || 'Unnamed'}
                        </p>
                        <p className="max-w-[180px] truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                          {u.email || u.phoneNumber || u.uid}
                        </p>
                      </td>
                      <td
                        className={`${EXCEL_TD} capitalize text-zinc-600 whitespace-nowrap dark:text-zinc-400`}
                      >
                        {u.authMethod}
                      </td>
                      <td
                        className={`${EXCEL_TD} text-right text-[11px] text-zinc-500 tabular-nums whitespace-nowrap dark:text-zinc-400`}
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
