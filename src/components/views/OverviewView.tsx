import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookMarked,
  BookOpen,
  CalendarCheck2,
  Check,
  CheckCircle2,
  Clock,
  Eraser,
  ExternalLink,
  FolderKanban,
  HelpCircle,
  LayoutPanelTop,
  Megaphone,
  Package,
  Plus,
  RefreshCw,
  Send,
  Settings,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { resolveCourseIdMatch } from '../../services/driveService';
import {
  approveOrGrantPackageEnrollment,
  rejectPackageEnrollmentAdmin,
  saveMaintenanceNoticeOnly,
  syncDailyExamStatuses,
} from '../../services/memorizerService';
import type {
  AdminSection,
  ContentCatalogItem,
  ContentSourcesConfig,
  ExamControlItem,
  ExamCourseCatalogItem,
  GlobalAppConfig,
  PackageEnrollmentRecord,
  PackageItem,
  UserProfile,
} from '../../types/memorizer';
import { getTodayDateString } from '../../utils/examDate';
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
import { ConfirmDialog } from '../ConfirmDialog';
import { StatusBadge, examStatusToTone } from '../StatusBadge';

interface OverviewViewProps {
  loading: boolean;
  users: UserProfile[];
  contentCatalog: ContentCatalogItem[];
  courses: ExamCourseCatalogItem[];
  examControls: ExamControlItem[];
  packages: PackageItem[];
  enrollments: PackageEnrollmentRecord[];
  sources: ContentSourcesConfig;
  globalConfig: GlobalAppConfig;
  onNavigate: (section: AdminSection) => void;
  onOpenPendingEnrollments: () => void;
  onOpenExamLeaderboard: (examId: string) => void;
  onEnrollmentsChange: (next: PackageEnrollmentRecord[]) => void;
  onExamControlsChange: (next: ExamControlItem[]) => void;
  onCatalogVersionBumped: (nextVersion: number | null) => void;
  onGlobalConfigUpdated: (next: GlobalAppConfig) => void;
}

export function OverviewView({
  loading,
  users,
  contentCatalog,
  courses,
  examControls,
  packages,
  enrollments,
  sources,
  globalConfig,
  onNavigate,
  onOpenPendingEnrollments,
  onOpenExamLeaderboard,
  onEnrollmentsChange,
  onExamControlsChange,
  onCatalogVersionBumped,
  onGlobalConfigUpdated,
}: OverviewViewProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [noticeDraft, setNoticeDraft] = useState(globalConfig.maintenanceNotice);
  const [savingNotice, setSavingNotice] = useState(false);
  const [busyEnrollmentId, setBusyEnrollmentId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<PackageEnrollmentRecord | null>(null);
  const [syncingRollover, setSyncingRollover] = useState(false);

  useEffect(() => {
    setNoticeDraft(globalConfig.maintenanceNotice);
  }, [globalConfig.maintenanceNotice]);

  const totalUsers = users.length;
  const activeAdmins = users.filter((u) => u.isAdmin || u.role === 'admin').length;
  const suspendedUsers = users.filter((u) => u.isSuspended).length;

  const courseItems = contentCatalog.filter((c) => c.type === 'course' && !c.isDeleted);
  const bookItems = contentCatalog.filter((c) => c.type === 'book' && !c.isDeleted);
  const qbItems = contentCatalog.filter((c) => c.type === 'qb' && !c.isDeleted);

  const pendingEnrollments = useMemo(
    () =>
      enrollments
        .filter((rec) => rec.status === 'pending')
        .sort((a, b) => (b.enrolledAt || b.createdAt || 0) - (a.enrolledAt || a.createdAt || 0)),
    [enrollments]
  );

  const packageById = useMemo(
    () => new Map(packages.map((p) => [p.id, p])),
    [packages]
  );

  const healthMetrics = useMemo(() => {
    const courseIdsSet = new Set(courses.map((c) => c.courseId));
    const getCourseList = (ex: ExamControlItem) =>
      ex.courseIds?.length ? ex.courseIds : ex.courseId ? [ex.courseId] : [];
    const resolveCid = (raw: string) => resolveCourseIdMatch(raw, courses) || raw;

    const staleStatusExams = examControls.filter(
      (ex) => ex.storedStatus && ex.storedStatus !== ex.status
    );
    const orphanExams = examControls.filter(
      (ex) => !getCourseList(ex).some((cid) => courseIdsSet.has(resolveCid(cid)))
    );
    const coursesMissingSource = courses.filter((c) => !c.sourceUrl.trim());
    const runningTodayExams = examControls.filter(
      (ex) => ex.isPublished !== false && ex.status === 'Running'
    );

    const sheetGroupCounts = new Map<string, number>();
    examControls.forEach((ex) => {
      const cleanSheet = ex.sheetName?.trim().toLowerCase();
      if (!cleanSheet) return;
      const primaryCid = resolveCid(getCourseList(ex)[0] || ex.courseId || '');
      if (!primaryCid) return;
      const key = `${primaryCid}::${cleanSheet}`;
      sheetGroupCounts.set(key, (sheetGroupCounts.get(key) ?? 0) + 1);
    });
    let duplicateSheetCount = 0;
    sheetGroupCounts.forEach((count) => {
      if (count > 1) duplicateSheetCount += count - 1;
    });

    const missingCoreSources: string[] = [];
    if (!sources.coursesDriveUrl.trim()) missingCoreSources.push('Courses Folder');
    if (!sources.questionBankDriveUrl.trim()) missingCoreSources.push('Question Bank');
    if (!sources.booksDriveUrl.trim()) missingCoreSources.push('Books Folder');
    if (!sources.examsSourceUrl.trim()) missingCoreSources.push('Exams Source');

    const totalIssues =
      staleStatusExams.length +
      orphanExams.length +
      duplicateSheetCount +
      coursesMissingSource.length +
      missingCoreSources.length;

    return {
      staleStatusExams,
      orphanExams,
      duplicateSheetCount,
      coursesMissingSource,
      missingCoreSources,
      runningTodayExams,
      totalIssues,
    };
  }, [courses, examControls, sources]);

  const handleQuickApprove = async (rec: PackageEnrollmentRecord) => {
    if (!user?.email) return;
    const pkg = packageById.get(rec.packageId);
    if (!pkg) {
      onOpenPendingEnrollments();
      showToast('Package not found — open Enrollments to review', 'info');
      return;
    }
    setBusyEnrollmentId(rec.id);
    try {
      const approved = await approveOrGrantPackageEnrollment({
        pkg,
        userEmail: rec.userEmail,
        adminEmail: user.email,
        transactionId: rec.transactionId,
        paymentMethod: rec.paymentMethod,
        senderPhone: rec.senderPhone,
        note: rec.note,
        existingEnrollmentId: rec.id,
        existingUserId: rec.userId,
        contentCatalog,
        examControls,
        examCourses: courses,
      });
      onEnrollmentsChange(enrollments.map((e) => (e.id === rec.id ? approved : e)));
      showToast('Enrollment approved', 'success', `${rec.userName || rec.userEmail} · ${pkg.title}`);
    } catch (err) {
      showToast('Approval failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyEnrollmentId(null);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget || !user?.email) return;
    setBusyEnrollmentId(rejectTarget.id);
    try {
      await rejectPackageEnrollmentAdmin(rejectTarget, user.email, 'Rejected from Overview');
      onEnrollmentsChange(
        enrollments.map((e) =>
          e.id === rejectTarget.id ? { ...e, status: 'rejected', isActive: false } : e
        )
      );
      showToast('Enrollment rejected', 'info', rejectTarget.userName || rejectTarget.userEmail);
      setRejectTarget(null);
    } catch (err) {
      showToast('Reject failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyEnrollmentId(null);
    }
  };

  const handleQuickRollover = async () => {
    if (!user?.email || !user?.uid || healthMetrics.staleStatusExams.length === 0) return;
    setSyncingRollover(true);
    try {
      const { updatedCount, nextVersion } = await syncDailyExamStatuses(
        examControls,
        user.email,
        user.uid
      );
      onExamControlsChange(
        examControls.map((ex) =>
          ex.storedStatus && ex.storedStatus !== ex.status
            ? { ...ex, storedStatus: ex.status }
            : ex
        )
      );
      onCatalogVersionBumped(nextVersion);
      showToast(
        'Exam statuses rolled over',
        'success',
        `${updatedCount} exam(s) synced for ${getTodayDateString()}`
      );
    } catch (err) {
      showToast('Rollover failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSyncingRollover(false);
    }
  };

  const sourceEntries = [
    {
      key: 'coursesDriveUrl',
      label: 'Courses Folder',
      url: sources.coursesDriveUrl,
    },
    {
      key: 'questionBankDriveUrl',
      label: 'Question Bank Folder',
      url: sources.questionBankDriveUrl,
    },
    {
      key: 'booksDriveUrl',
      label: 'Books Folder',
      url: sources.booksDriveUrl,
    },
    {
      key: 'apkUploadDriveUrl',
      label: 'APK Upload Drive',
      url: sources.apkUploadDriveUrl,
    },
    {
      key: 'articlesSourceUrl',
      label: 'Articles Source',
      url: sources.articlesSourceUrl,
    },
    {
      key: 'examsSourceUrl',
      label: 'Exams Source',
      url: sources.examsSourceUrl,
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
    { section: 'posters_catalog', label: 'Posters', icon: LayoutPanelTop },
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
              {courseItems.length} courses · {examControls.length} exams · {totalUsers} users
              {pendingEnrollments.length > 0
                ? ` · ${pendingEnrollments.length} pending approval`
                : ''}
              {healthMetrics.totalIssues > 0
                ? ` · ${healthMetrics.totalIssues} alert(s)`
                : ''}{' '}
              · Catalog v{sources.catalogVersion}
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

      {/* Action Center: Pending Approvals + Exam Issues & Alerts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Pending Package Approvals */}
        <section className={`${EXCEL_TABLE_WRAPPER} lg:col-span-6`}>
          <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-slate-50/70 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex h-6 w-6 items-center justify-center rounded-lg ${
                  pendingEnrollments.length > 0
                    ? 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400'
                    : SECTION_THEME.packages.iconChip
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
              </span>
              <h2 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                Pending Approvals
              </h2>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                  pendingEnrollments.length > 0
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                    : 'bg-slate-200/70 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                {pendingEnrollments.length}
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenPendingEnrollments}
              className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
            >
              View All
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          {loading ? (
            <div className="space-y-2 p-3.5">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-10 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
              ))}
            </div>
          ) : pendingEnrollments.length === 0 ? (
            <div className="flex items-center gap-2.5 px-4 py-7 text-xs text-slate-500 dark:text-slate-400">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
              <span>All clear — no pending payment approvals waiting.</span>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {pendingEnrollments.slice(0, 5).map((rec) => {
                const isBusy = busyEnrollmentId === rec.id;
                return (
                  <div
                    key={rec.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {rec.userName || rec.userEmail}
                      </p>
                      <p className="truncate text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                        {rec.packageTitle} · {rec.paymentMethod || 'Payment'}
                        {rec.transactionId ? ` (${rec.transactionId})` : ''} ·{' '}
                        {formatRelativeTime(rec.enrolledAt || rec.createdAt || 0)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleQuickApprove(rec)}
                        data-tip="Approve & Unlock"
                        aria-label={`Approve ${rec.userEmail}`}
                        className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <Check className="h-3 w-3" />
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setRejectTarget(rec)}
                        data-tip="Reject Request"
                        aria-label={`Reject ${rec.userEmail}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:border-rose-900/60 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Exam Issues & System Alerts */}
        <section className={`${EXCEL_TABLE_WRAPPER} lg:col-span-6`}>
          <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-slate-50/70 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex h-6 w-6 items-center justify-center rounded-lg ${
                  healthMetrics.totalIssues > 0
                    ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400'
                    : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400'
                }`}
              >
                {healthMetrics.totalIssues > 0 ? (
                  <AlertTriangle className="h-3.5 w-3.5" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
              </span>
              <h2 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                Exam Issues &amp; Alerts
              </h2>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                  healthMetrics.totalIssues > 0
                    ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                }`}
              >
                {healthMetrics.totalIssues === 0 ? 'Healthy' : `${healthMetrics.totalIssues} item(s)`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('exams')}
              className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
            >
              Open Exams
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {healthMetrics.staleStatusExams.length > 0 && (
              <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                    {healthMetrics.staleStatusExams.length} exam status rollover(s) ready
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Stored status differs from today&apos;s schedule ({getTodayDateString()}).
                  </p>
                </div>
                <button
                  type="button"
                  disabled={syncingRollover}
                  onClick={() => void handleQuickRollover()}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
                >
                  <RefreshCw className={`h-3 w-3 ${syncingRollover ? 'animate-spin' : ''}`} />
                  Sync Now
                </button>
              </div>
            )}

            {healthMetrics.duplicateSheetCount > 0 && (
              <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                    {healthMetrics.duplicateSheetCount} duplicate exam row(s) detected
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Older entries share the same SheetName inside a course.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('exams')}
                  className="h-7 shrink-0 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  Clean Up
                </button>
              </div>
            )}

            {healthMetrics.orphanExams.length > 0 && (
              <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-rose-800 dark:text-rose-300">
                    {healthMetrics.orphanExams.length} unlinked exam(s)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Course ID does not match any active exam course.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('exams')}
                  className="h-7 shrink-0 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  Inspect
                </button>
              </div>
            )}

            {healthMetrics.coursesMissingSource.length > 0 && (
              <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-rose-800 dark:text-rose-300">
                    {healthMetrics.coursesMissingSource.length} exam course(s) missing Drive URL
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Students cannot download questions without a Drive link.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('exams')}
                  className="h-7 shrink-0 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  Fix Links
                </button>
              </div>
            )}

            {healthMetrics.missingCoreSources.length > 0 && (
              <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                    {healthMetrics.missingCoreSources.length} Drive source(s) not configured
                  </p>
                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    Missing: {healthMetrics.missingCoreSources.join(', ')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('sources')}
                  className="h-7 shrink-0 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  Configure
                </button>
              </div>
            )}

            {healthMetrics.totalIssues === 0 && (
              <div className="flex items-center gap-2.5 px-4 py-4 text-xs text-slate-500 dark:text-slate-400">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                <span>All exams, course links, and Drive sources look healthy.</span>
              </div>
            )}

            {healthMetrics.runningTodayExams.length > 0 && (
              <div className="flex items-center justify-between gap-3 bg-emerald-50/40 px-4 py-2.5 dark:bg-emerald-950/20">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                    {healthMetrics.runningTodayExams.length} live running exam(s)
                  </p>
                  <p className="truncate text-[11px] text-emerald-700/85 dark:text-emerald-300/80">
                    {healthMetrics.runningTodayExams
                      .slice(0, 2)
                      .map((ex) => ex.title)
                      .join(' · ')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenExamLeaderboard(healthMetrics.runningTodayExams[0].examId)}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-emerald-200 bg-white px-2.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300"
                >
                  <Trophy className="h-3 w-3" />
                  Leaderboard
                </button>
              </div>
            )}
          </div>
        </section>
      </div>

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
                        {!hasGoogle ? (
                          'Not set'
                        ) : (
                          <p className="truncate" title={item.url}>
                            {item.url}
                          </p>
                        )}
                      </td>
                      <td className={`${EXCEL_TD} text-right whitespace-nowrap`}>
                        {hasGoogle ? (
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

      <ConfirmDialog
        open={Boolean(rejectTarget)}
        title="Reject pending enrollment?"
        description={`Reject the request from ${rejectTarget?.userName || rejectTarget?.userEmail} for "${rejectTarget?.packageTitle}"?`}
        confirmLabel="Reject"
        loading={Boolean(rejectTarget && busyEnrollmentId === rejectTarget.id)}
        onConfirm={handleConfirmReject}
        onCancel={() => setRejectTarget(null)}
      />
    </div>
  );
}
