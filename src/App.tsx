import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from './components/AdminLayout';
import { AuthGate } from './components/AuthGate';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GlobalTooltip } from './components/GlobalTooltip';
import { PackageStorefrontView } from './components/storefront/PackageStorefrontView';
import { PublicExamPortalView } from './components/storefront/PublicExamPortalView';
import { CourseThemesView } from './components/views/CourseThemesView';
import { DriveCatalogView } from './components/views/DriveCatalogView';
import { ExamsHierarchyView } from './components/views/ExamsHierarchyView';
import { LeaderboardsView } from './components/views/LeaderboardsView';
import { OverviewView } from './components/views/OverviewView';
import { PackagesView, type AdminPackagesTab } from './components/views/PackagesView';
import { SettingsView } from './components/views/SettingsView';
import { SourcesView } from './components/views/SourcesView';
import { TemplatesGuideView, type TemplateGuideTab } from './components/views/TemplatesGuideView';
import { UsersView } from './components/views/UsersView';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider, useToast } from './contexts/ToastContext';
import {
  fetchAllPackageEnrollments,
  fetchAllUsers,
  fetchContentCatalog,
  fetchContentSources,
  fetchExamControls,
  fetchExamCourseCatalog,
  fetchGlobalConfig,
  fetchPackages,
  fetchPaymentConfig,
  fetchReaderSettings,
  getCategorySourceUrls,
  readCachedContentSources,
  writeCachedContentSources,
} from './services/memorizerService';
import {
  DEFAULT_CONTENT_SOURCES,
  DEFAULT_GLOBAL_CONFIG,
  DEFAULT_PAYMENT_CONFIG,
  DEFAULT_READER_SETTINGS,
  type AdminSection,
  type ContentCatalogItem,
  type ContentSourcesConfig,
  type ExamControlItem,
  type ExamCourseCatalogItem,
  type GlobalAppConfig,
  type PackageEnrollmentRecord,
  type PackageItem,
  type PaymentConfig,
  type ReaderSettings,
  type UserProfile,
} from './types/memorizer';

function detectInitialRouteState(): {
  viewMode: 'admin' | 'storefront' | 'exams';
  packageId: string | null;
  examId: string | null;
  examCourseId: string | null;
} {
  if (typeof window === 'undefined') {
    return { viewMode: 'admin', packageId: null, examId: null, examCourseId: null };
  }
  const url = new URL(window.location.href);
  const path = url.pathname.toLowerCase();

  // Public Web Exam Portal routes
  const examParam = url.searchParams.get('exam');
  const examCourseParam = url.searchParams.get('examCourse') || url.searchParams.get('examcourse');
  const examsFlag = url.searchParams.get('exams');
  const pathExamMatch = url.pathname.match(/^\/exams\/([^/]+)\/?$/i);

  if (pathExamMatch?.[1]) {
    let decoded = pathExamMatch[1];
    try {
      decoded = decodeURIComponent(pathExamMatch[1]);
    } catch {
      // Keep raw segment
    }
    return {
      viewMode: 'exams',
      packageId: null,
      examId: decoded.trim() || null,
      examCourseId: null,
    };
  }

  if (examParam || examCourseParam || examsFlag !== null || path === '/exams' || path === '/exams/') {
    return {
      viewMode: 'exams',
      packageId: null,
      examId: examParam ? examParam.trim() : null,
      examCourseId: examCourseParam ? examCourseParam.trim() : null,
    };
  }

  // Public Storefront routes
  const enrollParam = url.searchParams.get('enroll') || url.searchParams.get('package');
  const packagesFlag = url.searchParams.get('packages') || url.searchParams.get('store');

  if (
    enrollParam ||
    packagesFlag !== null ||
    path.startsWith('/enroll') ||
    path.startsWith('/packages') ||
    path.startsWith('/checkout')
  ) {
    return {
      viewMode: 'storefront',
      packageId: enrollParam ? enrollParam.trim() : null,
      examId: null,
      examCourseId: null,
    };
  }
  return { viewMode: 'admin', packageId: null, examId: null, examCourseId: null };
}

function DashboardShell({
  onOpenStorefront,
  onOpenExamsPortal,
}: {
  onOpenStorefront: (packageId?: string) => void;
  onOpenExamsPortal: (examId?: string, courseId?: string) => void;
}) {
  const { isAuthorizedAdmin } = useAuth();
  const { showToast } = useToast();

  const [activeSection, setActiveSection] = useState<AdminSection>('overview');
  const [templateTab, setTemplateTab] = useState<TemplateGuideTab>('course');
  const [selectedLeaderboardExamId, setSelectedLeaderboardExamId] = useState<string | null>(
    null
  );
  const [selectedThemeCourseId, setSelectedThemeCourseId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [contentCatalog, setContentCatalog] = useState<ContentCatalogItem[]>([]);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [courses, setCourses] = useState<ExamCourseCatalogItem[]>([]);
  const [examControls, setExamControls] = useState<ExamControlItem[]>([]);
  const [sources, setSources] = useState<ContentSourcesConfig>(
    () => readCachedContentSources() ?? DEFAULT_CONTENT_SOURCES
  );
  const [globalConfig, setGlobalConfig] = useState<GlobalAppConfig>(DEFAULT_GLOBAL_CONFIG);
  const [readerSettings, setReaderSettings] = useState<ReaderSettings>(DEFAULT_READER_SETTINGS);
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [packageEnrollments, setPackageEnrollments] = useState<PackageEnrollmentRecord[]>([]);
  const [packagesInitialTab, setPackagesInitialTab] = useState<AdminPackagesTab | undefined>(
    undefined
  );
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig>(DEFAULT_PAYMENT_CONFIG);

  const handleCatalogVersionBumped = useCallback((nextVersion: number | null) => {
    setSources((prev) => {
      const next = {
        ...prev,
        existsInFirestore: true,
        catalogVersion: nextVersion ?? prev.catalogVersion + 1,
      };
      writeCachedContentSources(next);
      return next;
    });
  }, []);

  const loadAllData = useCallback(
    async (manual = false) => {
      if (!isAuthorizedAdmin) return;
      if (manual) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      const results = await Promise.allSettled([
        fetchAllUsers(),
        fetchContentCatalog(),
        fetchExamCourseCatalog(),
        fetchExamControls(),
        fetchContentSources(),
        fetchGlobalConfig(),
        fetchPackages(),
        fetchPaymentConfig(),
        fetchAllPackageEnrollments(),
        fetchReaderSettings(),
      ]);

      const errors: string[] = [];

      if (results[0].status === 'fulfilled') setUsers(results[0].value);
      else errors.push(results[0].reason?.message || 'Users');

      if (results[1].status === 'fulfilled') {
        setContentCatalog(results[1].value);
        setCatalogError(null);
      } else {
        const msg = results[1].reason?.message || 'Content Catalog';
        setCatalogError(msg);
        errors.push(msg);
      }

      if (results[2].status === 'fulfilled') setCourses(results[2].value);
      else errors.push(results[2].reason?.message || 'Exam Course Catalog');

      if (results[3].status === 'fulfilled') setExamControls(results[3].value);
      else errors.push(results[3].reason?.message || 'Exam Controls');

      if (results[4].status === 'fulfilled') setSources(results[4].value);
      else errors.push(results[4].reason?.message || 'Content Sources');

      if (results[5].status === 'fulfilled') setGlobalConfig(results[5].value);
      else errors.push(results[5].reason?.message || 'Global Config');

      if (results[6].status === 'fulfilled') setPackages(results[6].value);
      else errors.push(results[6].reason?.message || 'Packages');

      if (results[7].status === 'fulfilled') setPaymentConfig(results[7].value);
      if (results[8].status === 'fulfilled') setPackageEnrollments(results[8].value);
      if (results[9].status === 'fulfilled') setReaderSettings(results[9].value);
      else errors.push(results[9].reason?.message || 'Reader Settings');

      if (errors.length > 0) {
        showToast('Some Firestore collections failed to load', 'error', errors[0]);
      } else if (manual) {
        showToast('Synced with Firestore', 'success');
      }

      setLoading(false);
      setRefreshing(false);
    },
    [isAuthorizedAdmin, showToast]
  );

  useEffect(() => {
    if (isAuthorizedAdmin) {
      loadAllData(false);
    }
  }, [isAuthorizedAdmin, loadAllData]);

  const handleOpenExamLeaderboard = (examId: string) => {
    setSelectedLeaderboardExamId(examId);
    setActiveSection('leaderboards');
  };

  const handleOpenTemplatesGuide = (tab: TemplateGuideTab) => {
    setTemplateTab(tab);
    setActiveSection('templates');
  };

  const courseSourceUrls = getCategorySourceUrls(sources, 'course');
  const bookSourceUrls = getCategorySourceUrls(sources, 'book');
  const qbSourceUrls = getCategorySourceUrls(sources, 'qb');
  const articleSourceUrls = getCategorySourceUrls(sources, 'article');
  const examSourceUrls = getCategorySourceUrls(sources, 'exam');

  const coursePrimaryUrl =
    courseSourceUrls[0] || (!sources.existsInFirestore ? DEFAULT_CONTENT_SOURCES.coursesDriveUrl : '');
  const bookPrimaryUrl =
    bookSourceUrls[0] || (!sources.existsInFirestore ? DEFAULT_CONTENT_SOURCES.booksDriveUrl : '');
  const qbPrimaryUrl =
    qbSourceUrls[0] || (!sources.existsInFirestore ? DEFAULT_CONTENT_SOURCES.questionBankDriveUrl : '');
  const articlePrimaryUrl = articleSourceUrls[0] || '';
  const examPrimaryUrl = examSourceUrls[0] || '';

  return (
    <AdminLayout
      activeSection={activeSection}
      catalogVersion={sources.catalogVersion}
      onSelectSection={setActiveSection}
      onRefreshAll={() => loadAllData(true)}
      isRefreshing={refreshing}
      onOpenStorefront={() => onOpenStorefront()}
      onOpenExamsPortal={() => onOpenExamsPortal()}
    >
      {activeSection === 'overview' && (
        <OverviewView
          loading={loading}
          users={users}
          contentCatalog={contentCatalog}
          courses={courses}
          examControls={examControls}
          packages={packages}
          enrollments={packageEnrollments}
          sources={sources}
          globalConfig={globalConfig}
          onNavigate={setActiveSection}
          onOpenPendingEnrollments={() => {
            setPackagesInitialTab('enrollments');
            setActiveSection('packages');
          }}
          onOpenExamLeaderboard={handleOpenExamLeaderboard}
          onEnrollmentsChange={setPackageEnrollments}
          onExamControlsChange={setExamControls}
          onCatalogVersionBumped={handleCatalogVersionBumped}
          onGlobalConfigUpdated={setGlobalConfig}
        />
      )}

      {activeSection === 'courses_catalog' && (
        <DriveCatalogView
          key="course"
          type="course"
          folderUrl={coursePrimaryUrl}
          extraFolderUrls={courseSourceUrls.filter((u) => u !== coursePrimaryUrl)}
          loading={loading}
          items={contentCatalog}
          users={users}
          catalogError={catalogError}
          onItemsChange={setContentCatalog}
          onCatalogVersionBumped={handleCatalogVersionBumped}
          onRetryLoad={() => loadAllData(true)}
          onOpenTemplatesGuide={handleOpenTemplatesGuide}
        />
      )}

      {activeSection === 'exams' && (
        <ExamsHierarchyView
          loading={loading}
          examsSourceUrl={examPrimaryUrl}
          extraExamUrls={examSourceUrls.filter((u) => u !== examPrimaryUrl)}
          courses={courses}
          examControls={examControls}
          contentCatalog={contentCatalog}
          packages={packages}
          users={users}
          onCoursesChange={setCourses}
          onExamControlsChange={setExamControls}
          onPackagesChange={setPackages}
          onCatalogVersionBumped={handleCatalogVersionBumped}
          onOpenExamLeaderboard={handleOpenExamLeaderboard}
          onOpenTemplatesGuide={handleOpenTemplatesGuide}
          onOpenExamsPortal={onOpenExamsPortal}
          onOpenCourseThemes={(courseId) => {
            setSelectedThemeCourseId(courseId ?? null);
            setActiveSection('course_themes');
          }}
        />
      )}

      {activeSection === 'course_themes' && (
        <CourseThemesView
          loading={loading}
          courses={courses}
          examControls={examControls}
          initialSelectedCourseId={selectedThemeCourseId}
          onCoursesChange={setCourses}
          onCatalogVersionBumped={handleCatalogVersionBumped}
          onOpenExamsView={() => setActiveSection('exams')}
        />
      )}

      {activeSection === 'users' && (
        <UsersView loading={loading} users={users} onUsersChange={setUsers} />
      )}

      {activeSection === 'books_catalog' && (
        <DriveCatalogView
          key="book"
          type="book"
          folderUrl={bookPrimaryUrl}
          extraFolderUrls={bookSourceUrls.filter((u) => u !== bookPrimaryUrl)}
          loading={loading}
          items={contentCatalog}
          users={users}
          catalogError={catalogError}
          onItemsChange={setContentCatalog}
          onCatalogVersionBumped={handleCatalogVersionBumped}
          onRetryLoad={() => loadAllData(true)}
          onOpenTemplatesGuide={handleOpenTemplatesGuide}
        />
      )}

      {activeSection === 'qb_catalog' && (
        <DriveCatalogView
          key="qb"
          type="qb"
          folderUrl={qbPrimaryUrl}
          extraFolderUrls={qbSourceUrls.filter((u) => u !== qbPrimaryUrl)}
          loading={loading}
          items={contentCatalog}
          users={users}
          catalogError={catalogError}
          onItemsChange={setContentCatalog}
          onCatalogVersionBumped={handleCatalogVersionBumped}
          onRetryLoad={() => loadAllData(true)}
          onOpenTemplatesGuide={handleOpenTemplatesGuide}
        />
      )}

      {activeSection === 'articles_catalog' && (
        <DriveCatalogView
          key="article"
          type="article"
          folderUrl={articlePrimaryUrl}
          extraFolderUrls={articleSourceUrls.filter((u) => u !== articlePrimaryUrl)}
          loading={loading}
          items={contentCatalog}
          users={users}
          catalogError={catalogError}
          onItemsChange={setContentCatalog}
          onCatalogVersionBumped={handleCatalogVersionBumped}
          onRetryLoad={() => loadAllData(true)}
        />
      )}

      {activeSection === 'packages' && (
        <PackagesView
          loading={loading}
          initialTab={packagesInitialTab}
          packages={packages}
          contentCatalog={contentCatalog}
          examCourses={courses}
          examControls={examControls}
          sources={sources}
          paymentConfig={paymentConfig}
          onPackagesChange={setPackages}
          onContentCatalogChange={setContentCatalog}
          onPaymentConfigChange={setPaymentConfig}
          onCatalogVersionBumped={handleCatalogVersionBumped}
          onOpenStorefront={onOpenStorefront}
        />
      )}

      {activeSection === 'leaderboards' && (
        <LeaderboardsView
          initialExamId={selectedLeaderboardExamId}
          courses={courses}
          examControls={examControls}
        />
      )}

      {activeSection === 'templates' && (
        <TemplatesGuideView
          sources={sources}
          activeTab={templateTab}
          onTabChange={setTemplateTab}
          onNavigate={setActiveSection}
        />
      )}

      {activeSection === 'sources' && (
        <SourcesView
          loading={loading}
          sources={sources}
          onSourcesChange={setSources}
        />
      )}

      {activeSection === 'settings' && (
        <SettingsView
          loading={loading}
          globalConfig={globalConfig}
          readerSettings={readerSettings}
          onGlobalConfigChange={setGlobalConfig}
          onReaderSettingsChange={setReaderSettings}
          onCatalogVersionBumped={handleCatalogVersionBumped}
        />
      )}
    </AdminLayout>
  );
}

function AppRouter() {
  const { isAuthorizedAdmin } = useAuth();
  const [initialState] = useState(() => detectInitialRouteState());
  const [viewMode, setViewMode] = useState<'admin' | 'storefront' | 'exams'>(
    initialState.viewMode
  );
  const [storefrontPackageId, setStorefrontPackageId] = useState<string | null>(
    initialState.packageId
  );
  const [portalExamId, setPortalExamId] = useState<string | null>(initialState.examId);
  const [portalCourseId, setPortalCourseId] = useState<string | null>(initialState.examCourseId);

  const openStorefront = useCallback((packageId?: string) => {
    const cleanId = packageId?.trim() || null;
    setStorefrontPackageId(cleanId);
    setViewMode('storefront');
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('exam');
      url.searchParams.delete('examCourse');
      url.searchParams.delete('examcourse');
      url.searchParams.delete('exams');
      if (cleanId) {
        url.searchParams.set('enroll', cleanId);
        url.searchParams.delete('packages');
      } else {
        url.searchParams.delete('enroll');
        url.searchParams.set('packages', '1');
      }
      window.history.replaceState({}, '', `/${url.search}`);
    }
  }, []);

  const syncExamPortalUrl = useCallback((examId: string | null, courseId: string | null) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.origin + '/');
    if (examId) {
      url.searchParams.set('exam', examId);
    } else if (courseId) {
      url.searchParams.set('examCourse', courseId);
    } else {
      url.searchParams.set('exams', '1');
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}`);
  }, []);

  const openExamsPortal = useCallback(
    (examId?: string, courseId?: string) => {
      const cleanExamId = examId?.trim() || null;
      const cleanCourseId = courseId?.trim() || null;
      setPortalExamId(cleanExamId);
      setPortalCourseId(cleanCourseId);
      setViewMode('exams');
      syncExamPortalUrl(cleanExamId, cleanCourseId);
    },
    [syncExamPortalUrl]
  );

  const openAdmin = useCallback(() => {
    setViewMode('admin');
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', `/`);
    }
  }, []);

  if (viewMode === 'exams') {
    return (
      <PublicExamPortalView
        initialExamId={portalExamId}
        initialCourseId={portalCourseId}
        isAdmin={isAuthorizedAdmin}
        onOpenAdminPanel={openAdmin}
        onOpenStorefront={() => openStorefront()}
        onNavigateUrl={syncExamPortalUrl}
      />
    );
  }

  if (viewMode === 'storefront') {
    return (
      <PackageStorefrontView
        initialPackageId={storefrontPackageId}
        isAdmin={isAuthorizedAdmin}
        onOpenAdminPanel={openAdmin}
        onOpenAdminSignIn={openAdmin}
      />
    );
  }

  return (
    <AuthGate onOpenStorefront={() => openStorefront()}>
      <DashboardShell
        onOpenStorefront={openStorefront}
        onOpenExamsPortal={openExamsPortal}
      />
    </AuthGate>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <AppRouter />
            <GlobalTooltip />
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
