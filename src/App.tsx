import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from './components/AdminLayout';
import { AuthGate } from './components/AuthGate';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GlobalTooltip } from './components/GlobalTooltip';
import { PackageStorefrontView } from './components/storefront/PackageStorefrontView';
import { CourseThemesView } from './components/views/CourseThemesView';
import { DriveCatalogView } from './components/views/DriveCatalogView';
import { ExamsHierarchyView } from './components/views/ExamsHierarchyView';
import { LeaderboardsView } from './components/views/LeaderboardsView';
import { OverviewView } from './components/views/OverviewView';
import { PackagesView, type AdminPackagesTab } from './components/views/PackagesView';
import { PostersCatalogView } from './components/views/PostersCatalogView';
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
  getCategorySourceUrls,
  readCachedContentSources,
  writeCachedContentSources,
} from './services/memorizerService';
import {
  DEFAULT_CONTENT_SOURCES,
  DEFAULT_GLOBAL_CONFIG,
  DEFAULT_PAYMENT_CONFIG,
  type AdminSection,
  type ContentCatalogItem,
  type ContentSourcesConfig,
  type ExamControlItem,
  type ExamCourseCatalogItem,
  type GlobalAppConfig,
  type PackageEnrollmentRecord,
  type PackageItem,
  type PaymentConfig,
  type UserProfile,
} from './types/memorizer';

function detectInitialStorefrontState(): {
  isStorefront: boolean;
  packageId: string | null;
} {
  if (typeof window === 'undefined') {
    return { isStorefront: false, packageId: null };
  }
  const url = new URL(window.location.href);
  const enrollParam = url.searchParams.get('enroll') || url.searchParams.get('package');
  const packagesFlag = url.searchParams.get('packages') || url.searchParams.get('store');
  const path = url.pathname.toLowerCase();

  if (
    enrollParam ||
    packagesFlag !== null ||
    path.startsWith('/enroll') ||
    path.startsWith('/packages') ||
    path.startsWith('/checkout')
  ) {
    return {
      isStorefront: true,
      packageId: enrollParam ? enrollParam.trim() : null,
    };
  }
  return { isStorefront: false, packageId: null };
}

function DashboardShell({
  onOpenStorefront,
}: {
  onOpenStorefront: (packageId?: string) => void;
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
  const posterSourceUrls = getCategorySourceUrls(sources, 'poster');
  const qbSourceUrls = getCategorySourceUrls(sources, 'qb');
  const articleSourceUrls = getCategorySourceUrls(sources, 'article');
  const examSourceUrls = getCategorySourceUrls(sources, 'exam');

  const coursePrimaryUrl =
    courseSourceUrls[0] || (!sources.existsInFirestore ? DEFAULT_CONTENT_SOURCES.coursesDriveUrl : '');
  const bookPrimaryUrl =
    bookSourceUrls[0] || (!sources.existsInFirestore ? DEFAULT_CONTENT_SOURCES.booksDriveUrl : '');
  const posterPrimaryUrl = posterSourceUrls[0] || '';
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

      {activeSection === 'posters_catalog' && (
        <PostersCatalogView
          folderUrl={posterPrimaryUrl}
          extraFolderUrls={posterSourceUrls.filter((u) => u !== posterPrimaryUrl)}
          loading={loading}
          items={contentCatalog}
          catalogError={catalogError}
          onItemsChange={setContentCatalog}
          onCatalogVersionBumped={handleCatalogVersionBumped}
          onRetryLoad={() => loadAllData(true)}
          onOpenSources={() => setActiveSection('sources')}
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
          onGlobalConfigChange={setGlobalConfig}
          onCatalogVersionBumped={handleCatalogVersionBumped}
        />
      )}
    </AdminLayout>
  );
}

function AppRouter() {
  const { isAuthorizedAdmin } = useAuth();
  const [initialState] = useState(() => detectInitialStorefrontState());
  const [viewMode, setViewMode] = useState<'admin' | 'storefront'>(() =>
    initialState.isStorefront ? 'storefront' : 'admin'
  );
  const [storefrontPackageId, setStorefrontPackageId] = useState<string | null>(
    initialState.packageId
  );

  const openStorefront = useCallback((packageId?: string) => {
    const cleanId = packageId?.trim() || null;
    setStorefrontPackageId(cleanId);
    setViewMode('storefront');
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (cleanId) {
        url.searchParams.set('enroll', cleanId);
        url.searchParams.delete('packages');
      } else {
        url.searchParams.delete('enroll');
        url.searchParams.set('packages', '1');
      }
      window.history.replaceState({}, '', `${url.pathname}${url.search}`);
    }
  }, []);

  const openAdmin = useCallback(() => {
    setViewMode('admin');
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('enroll');
      url.searchParams.delete('package');
      url.searchParams.delete('packages');
      window.history.replaceState({}, '', `/`);
    }
  }, []);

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
      <DashboardShell onOpenStorefront={openStorefront} />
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
