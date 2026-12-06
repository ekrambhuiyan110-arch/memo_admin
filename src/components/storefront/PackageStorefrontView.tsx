import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  BookOpen,
  BookOpenCheck,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  HelpCircle,
  LayoutDashboard,
  Lock,
  LogOut,
  Moon,
  Package,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useToast } from '../../contexts/ToastContext';
import {
  enrollFreePackage,
  fetchPackages,
  fetchPaymentConfig,
  fetchUserEnrolledPackages,
  isApprovedEnrollmentStatus,
  submitPendingPackageEnrollment,
  type VerifyAndEnrollResult,
} from '../../services/memorizerService';
import {
  DEFAULT_PAYMENT_CONFIG,
  type PackageBundleItem,
  type PackageEnrollmentRecord,
  type PackageItem,
  type PaymentConfig,
} from '../../types/memorizer';
import { formatDateTime } from '../../utils/firestore';
import { isFreePackagePrice, resolvePreviewImageUrl } from '../views/PackagesView';

interface PackageStorefrontViewProps {
  initialPackageId?: string | null;
  isAdmin: boolean;
  onOpenAdminPanel?: () => void;
  onOpenAdminSignIn?: () => void;
}

type StorefrontTab = 'catalog' | 'enrollments';
type CategoryFilter = 'all' | 'course' | 'qb' | 'exam';

function formatPriceDisplay(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (isFreePackagePrice(trimmed)) return 'Free';
  return /^\d+(?:\.\d+)?$/.test(trimmed) ? `৳${trimmed}` : trimmed;
}

function getAccurateExamCount(pkg: PackageItem): number {
  const selectedCourseSet = new Set(pkg.includedExamCourseIds);
  const examCourseBundles = pkg.bundleItems.filter((b) => b.type === 'exam_course');
  if (examCourseBundles.length > 0 || pkg.includedExamCourseIds.length > 0) {
    let total = 0;
    const handledCourseIds = new Set<string>();
    examCourseBundles.forEach((b) => {
      handledCourseIds.add(b.id);
      if (typeof b.examCount === 'number' && b.examCount > 0) {
        total += b.examCount;
      } else {
        const nestedCount = pkg.bundleItems.filter(
          (ex) => ex.type === 'exam' && ex.parentCourseId === b.id
        ).length;
        total += nestedCount > 0 ? nestedCount : 1;
      }
    });
    pkg.includedExamCourseIds.forEach((cid) => {
      if (!handledCourseIds.has(cid)) {
        total += 1;
      }
    });
    pkg.bundleItems
      .filter(
        (b) =>
          b.type === 'exam' &&
          (!b.parentCourseId || !selectedCourseSet.has(b.parentCourseId))
      )
      .forEach(() => {
        total += 1;
      });
    return total;
  }
  return pkg.includedExamIds.length;
}

function summarizePackageBundle(pkg: PackageItem): string {
  const parts: string[] = [];
  const courseCount = pkg.includedCourseIds.length;
  const qbCount = pkg.includedQbIds.length;
  const examTotal = getAccurateExamCount(pkg);
  if (courseCount > 0) parts.push(`${courseCount} Course${courseCount === 1 ? '' : 's'}`);
  else if (pkg.includeCourses) parts.push('Courses');
  if (qbCount > 0) parts.push(`${qbCount} QB`);
  else if (pkg.includeQb) parts.push('Question Bank');
  if (examTotal > 0) parts.push(`${examTotal} Exam${examTotal === 1 ? '' : 's'}`);
  else if (pkg.includeExams) parts.push('Exams');
  if (pkg.includeBooks) parts.push('eBooks');
  if (pkg.includeArticles) parts.push('Articles');
  return parts.join(' · ') || 'Complete Bundle';
}

function groupBundleItems(items: PackageBundleItem[]) {
  const courses: PackageBundleItem[] = [];
  const qbs: PackageBundleItem[] = [];
  const examCourses: PackageBundleItem[] = [];
  const standaloneExams: PackageBundleItem[] = [];
  const examCourseIds = new Set<string>();

  items.forEach((item) => {
    if (item.type === 'exam_course') {
      examCourses.push(item);
      examCourseIds.add(item.id);
    }
  });

  items.forEach((item) => {
    if (item.type === 'course') courses.push(item);
    else if (item.type === 'qb') qbs.push(item);
    else if (item.type === 'exam') {
      if (!item.parentCourseId || !examCourseIds.has(item.parentCourseId)) {
        standaloneExams.push(item);
      }
    }
  });

  const exams = [...examCourses, ...standaloneExams];
  return { courses, qbs, examCourses, standaloneExams, exams };
}

export function PackageStorefrontView({
  initialPackageId,
  isAdmin,
  onOpenAdminPanel,
  onOpenAdminSignIn,
}: PackageStorefrontViewProps) {
  const { user, loading: authLoading, signInWithGoogle, signOutUser, authError } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();

  const [tab, setTab] = useState<StorefrontTab>('catalog');
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig>(DEFAULT_PAYMENT_CONFIG);
  const [enrollments, setEnrollments] = useState<PackageEnrollmentRecord[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [needsSignInForCatalog, setNeedsSignInForCatalog] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(
    initialPackageId || null
  );
  const [initialApplied, setInitialApplied] = useState(false);

  // Payment & pending checkout state
  const [checkoutEmail, setCheckoutEmail] = useState('');
  const [selectedMethod, setSelectedMethod] = useState('bKash');
  const [senderPhone, setSenderPhone] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [activatingFree, setActivatingFree] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [justVerified, setJustVerified] = useState<VerifyAndEnrollResult | null>(null);
  const [justSubmittedPending, setJustSubmittedPending] = useState<PackageEnrollmentRecord | null>(
    null
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [fallbackQrDataUrl, setFallbackQrDataUrl] = useState<string>('');
  const [qrImgFailed, setQrImgFailed] = useState(false);
  const autoActivatedPkgIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (user?.email) {
      setCheckoutEmail((prev) => prev || user.email || '');
    } else {
      setCheckoutEmail('');
    }
  }, [user?.email]);

  const loadStorefrontData = useCallback(async () => {
    setLoadingData(true);
    setLoadError(null);
    setNeedsSignInForCatalog(false);

    try {
      const [pkgResult, payResult, userEnrollResult] = await Promise.allSettled([
        fetchPackages(),
        fetchPaymentConfig(),
        user ? fetchUserEnrolledPackages(user.uid, user.email || undefined) : Promise.resolve([]),
      ]);

      if (pkgResult.status === 'fulfilled') {
        const activePkgs = pkgResult.value.filter((p) => p.isActive);
        setPackages(activePkgs);
      } else {
        const msg =
          pkgResult.reason instanceof Error
            ? pkgResult.reason.message
            : String(pkgResult.reason || '');
        if (msg.toLowerCase().includes('permission')) {
          setNeedsSignInForCatalog(true);
        } else {
          setLoadError(msg || 'Failed to load packages.');
        }
      }

      if (payResult.status === 'fulfilled') {
        setPaymentConfig(payResult.value);
        const firstMethod = payResult.value.paymentMethods.find((m) => m.number.trim());
        if (firstMethod) {
          setSelectedMethod(firstMethod.provider);
        }
      }

      if (userEnrollResult.status === 'fulfilled') {
        setEnrollments(userEnrollResult.value);
      }
    } finally {
      setLoadingData(false);
    }
  }, [user]);

  useEffect(() => {
    if (!authLoading) {
      loadStorefrontData();
    }
  }, [authLoading, loadStorefrontData]);

  useEffect(() => {
    if (!initialApplied && initialPackageId && packages.length > 0) {
      const match = packages.find(
        (p) => p.id.toLowerCase() === initialPackageId.trim().toLowerCase()
      );
      if (match) {
        setSelectedPackageId(match.id);
        setTab('catalog');
      }
      setInitialApplied(true);
    }
  }, [initialApplied, initialPackageId, packages]);

  const primaryPaymentNumber = useMemo(() => {
    return (
      paymentConfig.primaryNumber.trim() ||
      paymentConfig.paymentMethods.find((m) => m.number.trim())?.number.trim() ||
      ''
    );
  }, [paymentConfig]);

  useEffect(() => {
    setQrImgFailed(false);
  }, [paymentConfig.qrCodeImageUrl]);

  useEffect(() => {
    let cancelled = false;
    const target = primaryPaymentNumber || 'Memorizer Payment';
    QRCode.toDataURL(target, { width: 220, margin: 1 })
      .then((url) => {
        if (!cancelled) setFallbackQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setFallbackQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [primaryPaymentNumber]);

  const enrolledByPackageId = useMemo(() => {
    const map = new Map<string, PackageEnrollmentRecord>();
    enrollments.forEach((rec) => {
      if (isApprovedEnrollmentStatus(rec.status)) {
        map.set(rec.packageId, rec);
      }
    });
    return map;
  }, [enrollments]);

  const pendingByPackageId = useMemo(() => {
    const map = new Map<string, PackageEnrollmentRecord>();
    enrollments.forEach((rec) => {
      if (rec.status === 'pending' && !enrolledByPackageId.has(rec.packageId)) {
        map.set(rec.packageId, rec);
      }
    });
    return map;
  }, [enrollments, enrolledByPackageId]);

  const selectedPackage = useMemo(
    () => packages.find((p) => p.id === selectedPackageId) ?? null,
    [packages, selectedPackageId]
  );

  const selectedEnrollment = selectedPackage
    ? enrolledByPackageId.get(selectedPackage.id) ?? null
    : null;

  const selectedPendingEnrollment = selectedPackage
    ? pendingByPackageId.get(selectedPackage.id) ?? null
    : null;

  const filteredPackages = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return packages.filter((pkg) => {
      if (categoryFilter === 'course' && !pkg.includeCourses && pkg.includedCourseIds.length === 0) {
        return false;
      }
      if (categoryFilter === 'qb' && !pkg.includeQb && pkg.includedQbIds.length === 0) {
        return false;
      }
      if (
        categoryFilter === 'exam' &&
        !pkg.includeExams &&
        pkg.includedExamCourseIds.length === 0 &&
        pkg.includedExamIds.length === 0
      ) {
        return false;
      }
      if (!needle) return true;
      return (
        pkg.title.toLowerCase().includes(needle) ||
        pkg.subtitle.toLowerCase().includes(needle) ||
        pkg.description.toLowerCase().includes(needle) ||
        pkg.bundleItems.some((b) => b.title.toLowerCase().includes(needle))
      );
    });
  }, [packages, searchQuery, categoryFilter]);

  const handleOpenPackageCheckout = (pkg: PackageItem) => {
    setSelectedPackageId(pkg.id);
    setTab('catalog');
    setVerifyError(null);
    setJustVerified(null);
    setJustSubmittedPending(null);
    setTransactionId('');
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('enroll', pkg.id);
    window.history.replaceState({}, '', `${nextUrl.pathname}${nextUrl.search}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBackToCatalog = () => {
    setSelectedPackageId(null);
    setVerifyError(null);
    setJustVerified(null);
    setJustSubmittedPending(null);
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.delete('enroll');
    nextUrl.searchParams.delete('package');
    nextUrl.searchParams.set('packages', '1');
    window.history.replaceState({}, '', `${nextUrl.pathname}${nextUrl.search}`);
  };

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
      showToast('Copied', 'success', text);
    } catch {
      showToast('Copy failed', 'error');
    }
  };

  const handleSubmitPendingTransaction = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedPackage) return;
    if (!user) {
      await signInWithGoogle();
      return;
    }

    setVerifyError(null);
    setVerifying(true);
    try {
      const pendingRec = await submitPendingPackageEnrollment({
        pkg: selectedPackage,
        transactionId,
        paymentMethod: selectedMethod,
        senderPhone,
        userEmail: checkoutEmail.trim() || user.email || '',
      });

      setJustSubmittedPending(pendingRec);
      setTransactionId('');
      setEnrollments((prev) => [
        pendingRec,
        ...prev.filter((item) => item.id !== pendingRec.id),
      ]);
      showToast(
        'Request Submitted!',
        'success',
        `Pending Admin Approval for ${pendingRec.userEmail}`
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Transaction ID জমা দেওয়া যায়নি।';
      setVerifyError(message);
      showToast('Submission failed', 'error', message);
    } finally {
      setVerifying(false);
    }
  };

  const handleActivateFreePackage = useCallback(
    async (pkgOverride?: PackageItem) => {
      const targetPkg = pkgOverride || selectedPackage;
      if (!targetPkg) return;
      if (!user) {
        await signInWithGoogle();
        return;
      }

      setVerifyError(null);
      setActivatingFree(true);
      try {
        const result = await enrollFreePackage(targetPkg);
        setJustVerified(result);
        setEnrollments((prev) => [
          result.enrollment,
          ...prev.filter((item) => item.packageId !== result.enrollment.packageId),
        ]);
        showToast(
          'Free Package Activated!',
          'success',
          `${targetPkg.title} unlocked for ${user.email}`
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'ফ্রি প্যাকেজ অ্যাক্টিভ করা যায়নি।';
        setVerifyError(message);
        showToast('Activation failed', 'error', message);
      } finally {
        setActivatingFree(false);
      }
    },
    [selectedPackage, user, signInWithGoogle, showToast]
  );

  useEffect(() => {
    if (
      authLoading ||
      loadingData ||
      !user ||
      !selectedPackage ||
      !isFreePackagePrice(selectedPackage.priceText) ||
      selectedEnrollment ||
      activatingFree ||
      justVerified
    ) {
      return;
    }
    if (autoActivatedPkgIdsRef.current.has(selectedPackage.id)) {
      return;
    }
    autoActivatedPkgIdsRef.current.add(selectedPackage.id);
    void handleActivateFreePackage(selectedPackage);
  }, [
    authLoading,
    loadingData,
    user,
    selectedPackage,
    selectedEnrollment,
    activatingFree,
    justVerified,
    handleActivateFreePackage,
  ]);

  const customQrUrl = paymentConfig.qrCodeImageUrl.trim()
    ? resolvePreviewImageUrl(paymentConfig.qrCodeImageUrl)
    : '';
  const activeQrSrc = customQrUrl && !qrImgFailed ? customQrUrl : fallbackQrDataUrl;

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      {/* 3-Zone Clean Storefront Top Bar */}
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/95">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          {/* Zone 1: Brand */}
          <button
            type="button"
            onClick={() => {
              setTab('catalog');
              handleBackToCatalog();
            }}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-indigo-600 text-white">
              <BookOpenCheck className="h-4 w-4" />
            </div>
            <div>
              <span className="block font-display text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                Memorizer
              </span>
              <span className="hidden text-[10px] font-medium text-zinc-500 sm:block dark:text-zinc-400">
                Course & Exam Bundles
              </span>
            </div>
          </button>

          {/* Zone 2: Navigation Links */}
          <nav className="flex items-center gap-6 md:gap-8" aria-label="Storefront Navigation">
            <button
              type="button"
              onClick={() => {
                setTab('catalog');
                handleBackToCatalog();
              }}
              className={`whitespace-nowrap shrink-0 text-xs font-medium transition-colors ${
                tab === 'catalog'
                  ? 'text-indigo-600 dark:text-indigo-400'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              Packages
            </button>

            <button
              type="button"
              onClick={() => {
                setTab('enrollments');
                setSelectedPackageId(null);
              }}
              className={`whitespace-nowrap shrink-0 text-xs font-medium transition-colors ${
                tab === 'enrollments'
                  ? 'text-indigo-600 dark:text-indigo-400'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              My Enrollments
              {enrollments.length > 0 ? ` (${enrollments.length})` : ''}
            </button>

            {isAdmin && onOpenAdminPanel && (
              <button
                type="button"
                onClick={onOpenAdminPanel}
                className="hidden items-center gap-1.5 whitespace-nowrap shrink-0 text-xs font-medium text-zinc-600 transition-colors hover:text-zinc-900 sm:inline-flex dark:text-zinc-400 dark:hover:text-zinc-100"
              >
                <LayoutDashboard className="h-3.5 w-3.5" />
                Admin Panel
              </button>
            )}
          </nav>

          {/* Zone 3: Theme + Primary Account CTA */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              data-tip={theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
              data-tip-pos="bottom"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            {user ? (
              <div className="flex items-center gap-2">
                <div className="hidden text-right sm:block">
                  <p className="max-w-[140px] truncate text-[11px] font-medium text-zinc-900 dark:text-zinc-100">
                    {user.displayName || 'Student'}
                  </p>
                  <p className="max-w-[140px] truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                    {user.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={signOutUser}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Sign Out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={signInWithGoogle}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white transition-colors hover:bg-indigo-700 whitespace-nowrap shrink-0"
              >
                Sign in with Google
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {authError && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            {authError}
          </div>
        )}

        {/* Loading State */}
        {loadingData ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-72 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
              />
            ))}
          </div>
        ) : needsSignInForCatalog && !user ? (
          <div className="mx-auto max-w-lg rounded-xl border border-zinc-200 bg-white p-8 text-center dark:border-zinc-800 dark:bg-zinc-900">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
              <Lock className="h-5 w-5" />
            </div>
            <h1 className="mt-4 font-display text-lg font-semibold text-zinc-900 dark:text-zinc-100">
              Sign in with Gmail to View Packages & Enroll
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
              আপনার অ্যাপের Google (Gmail) অ্যাকাউন্ট দিয়ে সাইন ইন করলে প্যাকেজের তালিকা, পেমেন্ট নাম্বার ও কোর্স আনলক করার সুবিধা চালু হবে।
            </p>
            <button
              type="button"
              onClick={signInWithGoogle}
              className="mt-5 inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700"
            >
              Sign in with Google (Gmail)
            </button>
          </div>
        ) : loadError ? (
          <div className="rounded-xl border border-red-200 bg-white p-6 text-center dark:border-red-900/60 dark:bg-zinc-900">
            <p className="text-sm font-medium text-red-700 dark:text-red-300">{loadError}</p>
            <button
              type="button"
              onClick={loadStorefrontData}
              data-tip="Retry"
              aria-label="Retry"
              className="mt-3 inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : tab === 'enrollments' ? (
          /* ============================================================
           * MY ENROLLMENTS VIEW
           * ============================================================ */
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                  My Enrollments
                </h1>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  {user?.email
                    ? `Active course & exam bundles linked to ${user.email}`
                    : 'Sign in with your Google account to view unlocked bundles.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTab('catalog')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                Browse Packages
              </button>
            </div>

            {!user ? (
              <div className="rounded-xl border border-zinc-200 bg-white p-8 text-center dark:border-zinc-800 dark:bg-zinc-900">
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Sign in with Google to view your unlocked packages
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Your Transaction IDs and unlocked courses are tied directly to your Gmail account.
                </p>
                <button
                  type="button"
                  onClick={signInWithGoogle}
                  className="mt-4 inline-flex h-9 items-center gap-2 rounded-md bg-indigo-600 px-4 text-xs font-medium text-white hover:bg-indigo-700"
                >
                  Sign in with Google
                </button>
              </div>
            ) : enrollments.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-200 bg-white p-10 text-center dark:border-zinc-800 dark:bg-zinc-900">
                <Package className="mx-auto h-7 w-7 text-zinc-400" />
                <p className="mt-2.5 text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  No active package enrollments yet
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Choose a bundle from the Packages page and verify your payment Transaction ID to unlock it.
                </p>
                <button
                  type="button"
                  onClick={() => setTab('catalog')}
                  className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-md bg-indigo-600 px-3.5 text-xs font-medium text-white hover:bg-indigo-700"
                >
                  Explore Packages
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {enrollments.map((rec) => {
                  const grouped = groupBundleItems(rec.bundleItems);
                  const isApproved = isApprovedEnrollmentStatus(rec.status);
                  const isPending = rec.status === 'pending';
                  return (
                    <div
                      key={rec.id}
                      className={`rounded-xl border bg-white p-5 dark:bg-zinc-900 ${
                        isPending
                          ? 'border-amber-200 dark:border-amber-900/60'
                          : 'border-zinc-200 dark:border-zinc-800'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            {isApproved ? (
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Clock className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                            )}
                            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                              {rec.packageTitle}
                            </h2>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                isApproved
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : isPending
                                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                    : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'
                              }`}
                            >
                              {isApproved ? 'Approved' : isPending ? 'Pending Approval' : rec.status}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                            TrxID: {rec.transactionId} · {rec.paymentMethod}
                            {rec.priceText ? ` · ${formatPriceDisplay(rec.priceText)}` : ''}
                          </p>
                          <p className="mt-0.5 text-[10px] text-zinc-400 dark:text-zinc-500">
                            Gmail: {rec.userEmail}
                          </p>
                        </div>
                        <span className="shrink-0 text-[11px] text-zinc-500 dark:text-zinc-400">
                          {formatDateTime(rec.enrolledAt)}
                        </span>
                      </div>

                      <div className="mt-4 border-t border-zinc-100 pt-3 text-xs text-zinc-600 dark:border-zinc-800 dark:text-zinc-300">
                        <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          {isApproved ? 'Unlocked Combination' : 'Requested Package Combination'}
                        </p>
                        <div className="mt-2 space-y-1.5">
                          {grouped.courses.map((item) => (
                            <div key={`c_${item.id}`} className="flex items-center gap-2">
                              <BookOpen className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                              <span className="truncate">{item.title}</span>
                            </div>
                          ))}
                          {grouped.qbs.map((item) => (
                            <div key={`q_${item.id}`} className="flex items-center gap-2">
                              <HelpCircle className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                              <span className="truncate">{item.title}</span>
                            </div>
                          ))}
                          {grouped.exams.map((item) => (
                            <div key={`e_${item.id}`} className="flex items-center gap-2">
                              <CalendarClock className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                              <span className="truncate">
                                {item.title}
                                {item.type === 'exam_course' && typeof item.examCount === 'number' && item.examCount > 0
                                  ? ` (${item.examCount} Exams)`
                                  : ''}
                              </span>
                            </div>
                          ))}
                          {rec.bundleItems.length === 0 && (
                            <p className="text-[11px] text-zinc-500">
                              {rec.includedCourseIds.length} Courses · {rec.includedQbIds.length} QB ·{' '}
                              {rec.includedExamCourseIds.length + rec.includedExamIds.length} Exams
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : selectedPackage ? (
          /* ============================================================
           * PACKAGE CHECKOUT & PAYMENT VERIFICATION VIEW
           * ============================================================ */
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleBackToCatalog}
                data-tip="All Packages"
                data-tip-pos="bottom"
                aria-label="All Packages"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>

              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                1 Transaction ID = 1 Gmail Account Verification
              </p>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left Column: Package Summary & Drive Bundle Breakdown */}
              <div className="space-y-4 lg:col-span-5">
                <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
                  {selectedPackage.bannerMode === 'image' && selectedPackage.imageUrl ? (
                    <div className="relative h-44 w-full bg-zinc-100 dark:bg-zinc-800">
                      <img
                        src={resolvePreviewImageUrl(selectedPackage.imageUrl)}
                        alt={selectedPackage.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    </div>
                  ) : (
                    <div
                      className="p-5 text-white"
                      style={{
                        background: `linear-gradient(135deg, ${selectedPackage.accentColorHex || '#4F46E5'} 0%, #111827 100%)`,
                      }}
                    >
                      {selectedPackage.badgeText && (
                        <span className="inline-block text-[10px] font-semibold uppercase tracking-wider text-white/90">
                          {selectedPackage.badgeText}
                        </span>
                      )}
                      <h1 className="mt-1 font-display text-lg font-semibold leading-snug text-white">
                        {selectedPackage.title}
                      </h1>
                      {selectedPackage.subtitle && (
                        <p className="mt-1 text-xs text-white/85">{selectedPackage.subtitle}</p>
                      )}
                    </div>
                  )}

                  <div className="p-5">
                    {selectedPackage.bannerMode === 'image' && (
                      <>
                        <h1 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                          {selectedPackage.title}
                        </h1>
                        {selectedPackage.subtitle && (
                          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                            {selectedPackage.subtitle}
                          </p>
                        )}
                      </>
                    )}

                    <div className="mt-2 flex items-baseline gap-2.5">
                      <span className="font-display text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {formatPriceDisplay(selectedPackage.priceText) || '৳0'}
                      </span>
                      {selectedPackage.originalPriceText && (
                        <span className="text-sm tabular-nums text-zinc-400 line-through">
                          {formatPriceDisplay(selectedPackage.originalPriceText)}
                        </span>
                      )}
                    </div>

                    <p className="mt-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      {summarizePackageBundle(selectedPackage)}
                    </p>

                    {selectedPackage.description && (
                      <p className="mt-3 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                        {selectedPackage.description}
                      </p>
                    )}

                    {/* Included Courses / QB / Exams Breakdown */}
                    {(() => {
                      const grouped = groupBundleItems(selectedPackage.bundleItems);
                      const hasSpecific = selectedPackage.bundleItems.length > 0;
                      return (
                        <div className="mt-4 border-t border-zinc-100 pt-4 dark:border-zinc-800">
                          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                            Included in this package
                          </h2>

                          {!hasSpecific ? (
                            <ul className="mt-2.5 space-y-1.5 text-xs text-zinc-700 dark:text-zinc-300">
                              {selectedPackage.features.map((feat) => (
                                <li key={feat} className="flex items-center gap-2">
                                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                  <span>{feat}</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <div className="mt-3 space-y-3 text-xs">
                              {grouped.courses.length > 0 && (
                                <div>
                                  <p className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                                    <BookOpen className="h-3.5 w-3.5" />
                                    Courses ({grouped.courses.length})
                                  </p>
                                  <ul className="mt-1.5 space-y-1 text-zinc-700 dark:text-zinc-300">
                                    {grouped.courses.map((item) => (
                                      <li key={item.id} className="flex items-center gap-2">
                                        <Check className="h-3 w-3 shrink-0 text-emerald-500" />
                                        <span className="truncate">{item.title}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                              {grouped.qbs.length > 0 && (
                                <div>
                                  <p className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                    <HelpCircle className="h-3.5 w-3.5" />
                                    Question Banks ({grouped.qbs.length})
                                  </p>
                                  <ul className="mt-1.5 space-y-1 text-zinc-700 dark:text-zinc-300">
                                    {grouped.qbs.map((item) => (
                                      <li key={item.id} className="flex items-center gap-2">
                                        <Check className="h-3 w-3 shrink-0 text-emerald-500" />
                                        <span className="truncate">{item.title}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                              {grouped.exams.length > 0 && (
                                <div>
                                  <p className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                                    <CalendarClock className="h-3.5 w-3.5" />
                                    Exam Courses ({grouped.exams.length} · {getAccurateExamCount(selectedPackage)} Exams)
                                  </p>
                                  <ul className="mt-1.5 space-y-1 text-zinc-700 dark:text-zinc-300">
                                    {grouped.exams.map((item) => (
                                      <li key={item.id} className="flex items-center gap-2">
                                        <Check className="h-3 w-3 shrink-0 text-emerald-500" />
                                        <span className="truncate">
                                          {item.title}
                                          {item.type === 'exam_course' && typeof item.examCount === 'number' && item.examCount > 0
                                            ? ` (${item.examCount} Exams)`
                                            : ''}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </div>

              {/* Right Column: Gmail Binding + Payment Numbers + QR + TrxID Verification */}
              <div className="space-y-4 lg:col-span-7">
                {/* Step 1: Student Gmail Account */}
                <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                        Step 1 · Student Gmail Account
                      </span>
                      <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                        অ্যাডমিন অ্যাপ্রুভ করার পর এই Gmail-এই প্যাকেজটি আনলক হবে। অ্যাপে লগইন করা Gmail দিয়ে সাইন ইন করুন।
                      </p>
                    </div>
                    {user ? (
                      <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 dark:border-emerald-900/60 dark:bg-emerald-950/40">
                        <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        <div className="text-left">
                          <p className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100">
                            {user.email}
                          </p>
                          <p className="text-[10px] text-emerald-700 dark:text-emerald-300">
                            Signed-in Gmail Ready
                          </p>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={signInWithGoogle}
                        className="inline-flex h-9 items-center gap-2 rounded-md bg-indigo-600 px-3.5 text-xs font-medium text-white hover:bg-indigo-700"
                      >
                        Sign in with Gmail
                      </button>
                    )}
                  </div>

                  {user && !isFreePackagePrice(selectedPackage.priceText) && (
                    <div className="mt-3 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                      <label className="mb-1 block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                        App Login Gmail for Unlock *
                      </label>
                      <input
                        type="email"
                        required
                        value={checkoutEmail}
                        onChange={(e) => setCheckoutEmail(e.target.value)}
                        placeholder="student@gmail.com"
                        className="h-9 w-full rounded-md border border-zinc-200 bg-zinc-50 px-3 text-xs text-zinc-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                    </div>
                  )}
                </div>

                {/* Confirmed / Enrolled State OR Payment Form */}
                {justVerified || selectedEnrollment ? (
                  (() => {
                    const totalCourseCount = selectedPackage.includedCourseIds.length;
                    const totalQbCount = selectedPackage.includedQbIds.length;
                    const totalExamCount = getAccurateExamCount(selectedPackage);
                    const totalBundleCount = totalCourseCount + totalQbCount + totalExamCount;
                    const isFreePkg = isFreePackagePrice(selectedPackage.priceText);

                    return (
                      <div className="rounded-xl border border-emerald-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-zinc-900">
                        <div className="flex items-start gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                            <CheckCircle2 className="h-5 w-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                              Enrollment Confirmed & Unlocked!
                            </h2>
                            <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                              এই প্যাকেজের সব কোর্স/কুইজ/এক্সাম আপনার Gmail ({user?.email}) এর সাথে যুক্ত হয়েছে। Memorizer অ্যাপ ওপেন করে সিঙ্ক করলেই কন্টেন্ট আনলক পাবেন।
                            </p>

                            {isFreePkg && (
                              totalBundleCount > 0 ? (
                                <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
                                  Synced Bundle Access:{' '}
                                  <span className="font-semibold tabular-nums">
                                    {totalCourseCount} Course{totalCourseCount === 1 ? '' : 's'} ·{' '}
                                    {totalQbCount} QB · {totalExamCount} Exam
                                    {totalExamCount === 1 ? '' : 's'}
                                  </span>
                                </div>
                              ) : (
                                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                                  এই Free প্যাকেজে অ্যাডমিন প্যানেল থেকে এখনো কোনো Course, QB বা Exam লিংক করা হয়নি। অ্যাডমিন প্যানেলে গিয়ে প্যাকেজটিতে কোর্স সিলেক্ট করে সেভ করুন এবং তারপর নিচের &ldquo;Re-sync Bundle Access to App&rdquo; বাটনে ক্লিক করুন।
                                </div>
                              )
                            )}

                            {verifyError && (
                              <div
                                role="alert"
                                className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
                              >
                                {verifyError}
                              </div>
                            )}

                            <div className="mt-4 grid grid-cols-1 gap-2 rounded-lg border border-zinc-200 bg-zinc-50 p-3.5 text-xs sm:grid-cols-2 dark:border-zinc-800 dark:bg-zinc-950">
                              <div>
                                <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                                  Package
                                </span>
                                <p className="font-medium text-zinc-900 dark:text-zinc-100">
                                  {selectedPackage.title}
                                </p>
                              </div>
                              <div>
                                <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                                  Matched Transaction ID
                                </span>
                                <p className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                                  {justVerified?.enrollment.transactionId ||
                                    selectedEnrollment?.transactionId}
                                </p>
                              </div>
                              <div>
                                <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                                  Bound Gmail
                                </span>
                                <p className="truncate text-zinc-800 dark:text-zinc-200">
                                  {justVerified?.enrollment.userEmail ||
                                    selectedEnrollment?.userEmail ||
                                    user?.email}
                                </p>
                              </div>
                              <div>
                                <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                                  Payment Method
                                </span>
                                <p className="font-medium text-zinc-800 dark:text-zinc-200">
                                  {justVerified?.enrollment.paymentMethod ||
                                    selectedEnrollment?.paymentMethod}
                                </p>
                              </div>
                            </div>

                            <div className="mt-4 flex flex-wrap gap-2">
                              {isFreePkg && (
                                <button
                                  type="button"
                                  disabled={activatingFree}
                                  onClick={() => handleActivateFreePackage(selectedPackage)}
                                  data-tip={
                                    activatingFree
                                      ? 'Re-syncing Bundle...'
                                      : 'Re-sync Bundle Access to App'
                                  }
                                  aria-label="Re-sync Bundle Access to App"
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-60 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950"
                                >
                                  <RefreshCw
                                    className={`h-3.5 w-3.5 ${activatingFree ? 'animate-spin' : ''}`}
                                  />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setTab('enrollments');
                                  setSelectedPackageId(null);
                                }}
                                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 text-xs font-medium text-white hover:bg-emerald-700"
                              >
                                View My Enrollments
                              </button>
                              <button
                                type="button"
                                onClick={handleBackToCatalog}
                                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                              >
                                Browse Other Packages
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()
                ) : isFreePackagePrice(selectedPackage.priceText) ? (
                  <div className="rounded-xl border border-emerald-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-zinc-900">
                    <div className="flex items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                        <CheckCircle2 className="h-5 w-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                          Free Starter Package
                        </span>
                        <h2 className="mt-0.5 font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                          বিনামূল্যে অ্যাক্টিভ করুন (কোনো পেমেন্ট বা TrxID লাগবে না)
                        </h2>
                        <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                          এটি একটি ফ্রি প্যাকেজ (<span className="font-medium">Free</span>)। নিচের বাটনে ক্লিক করে আপনার Gmail অ্যাকাউন্টে প্যাকেজটি অ্যাক্টিভ করুন—অ্যাপে গিয়ে সিঙ্ক করলেই এর কোর্স, প্রশ্নব্যাংক ও এক্সামগুলো আনলক হয়ে যাবে।
                        </p>

                        {(verifyError || authError) && (
                          <div
                            role="alert"
                            className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
                          >
                            {verifyError || authError}
                          </div>
                        )}

                        <div className="mt-4 flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            disabled={activatingFree}
                            onClick={() => handleActivateFreePackage(selectedPackage)}
                            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
                          >
                            <CheckCircle2 className="h-4 w-4" />
                            {!user
                              ? 'Sign in with Gmail & Activate Free Package'
                              : activatingFree
                                ? 'Activating Free Package...'
                                : 'Activate Free Package Now'}
                          </button>

                          <button
                            type="button"
                            onClick={handleBackToCatalog}
                            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                          >
                            <ArrowLeft className="h-3.5 w-3.5" />
                            Browse All Packages
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Step 2: Admin Payment Numbers & QR Code */}
                    <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                        Step 2 · Payment Numbers & QR Code
                      </span>
                      <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        {paymentConfig.paymentInstructions}
                      </p>

                      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-12">
                        {/* Numbers List */}
                        <div className="space-y-2.5 sm:col-span-7">
                          {paymentConfig.paymentMethods.filter((m) => m.number.trim()).length ===
                          0 ? (
                            <div className="rounded-lg border border-dashed border-zinc-200 p-4 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                              Payment number is not configured yet. Please set payment numbers in
                              Admin &rarr; Packages &rarr; Payment & Backup.
                            </div>
                          ) : (
                            paymentConfig.paymentMethods
                              .filter((m) => m.number.trim())
                              .map((method) => (
                                <div
                                  key={method.id}
                                  className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-950"
                                >
                                  <div>
                                    <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                                      {method.provider}{' '}
                                      <span className="font-normal text-zinc-500 dark:text-zinc-400">
                                        ({method.accountType})
                                      </span>
                                    </p>
                                    <p className="mt-0.5 text-sm font-semibold tracking-tight tabular-nums text-indigo-600 dark:text-indigo-400">
                                      {method.number}
                                    </p>
                                    {method.note && (
                                      <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                                        {method.note}
                                      </p>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyText(method.id, method.number)}
                                    data-tip={copiedKey === method.id ? 'Copied' : 'Copy Number'}
                                    aria-label={copiedKey === method.id ? 'Copied' : 'Copy Number'}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                                  >
                                    {copiedKey === method.id ? (
                                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                                    ) : (
                                      <Copy className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                </div>
                              ))
                          )}
                        </div>

                        {/* Admin QR Code */}
                        <div className="flex flex-col items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-center sm:col-span-5 dark:border-zinc-800 dark:bg-zinc-950">
                          {activeQrSrc ? (
                            <img
                              src={activeQrSrc}
                              alt="Payment QR Code"
                              referrerPolicy="no-referrer"
                              onError={() => setQrImgFailed(true)}
                              className="h-36 w-36 rounded-md border border-zinc-200 bg-white object-contain p-1.5"
                            />
                          ) : (
                            <div className="flex h-36 w-36 flex-col items-center justify-center rounded-md border border-dashed border-zinc-300 bg-white text-zinc-400">
                              <QrCode className="h-8 w-8" />
                              <span className="mt-1 text-[10px]">QR Ready</span>
                            </div>
                          )}
                          <p className="mt-2 text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                            Scan QR to Pay {formatPriceDisplay(selectedPackage.priceText)}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Step 3: Pending State OR Submit Transaction ID */}
                    {justSubmittedPending || selectedPendingEnrollment ? (
                      (() => {
                        const activePending = justSubmittedPending || selectedPendingEnrollment!;
                        return (
                          <div className="rounded-xl border border-amber-200 bg-white p-6 dark:border-amber-900/60 dark:bg-zinc-900">
                            <div className="flex items-start gap-3">
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
                                <Clock className="h-5 w-5" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <span className="inline-block rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-800 dark:bg-amber-950/80 dark:text-amber-300">
                                  Pending Admin Approval
                                </span>
                                <h2 className="mt-1 font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                                  আপনার এনরোল রিকোয়েস্ট জমা হয়েছে
                                </h2>
                                <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                                  অ্যাডমিন আপনার পেমেন্ট ও Transaction ID ভেরিফাই করে Approve করলেই{' '}
                                  <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                                    {activePending.userEmail}
                                  </span>{' '}
                                  অ্যাকাউন্টে অ্যাপের কোর্স, প্রশ্নব্যাংক ও এক্সামগুলো স্বয়ংক্রিয়ভাবে আনলক হয়ে যাবে।
                                </p>

                                <div className="mt-4 grid grid-cols-1 gap-2 rounded-lg border border-zinc-200 bg-zinc-50 p-3.5 text-xs sm:grid-cols-2 dark:border-zinc-800 dark:bg-zinc-950">
                                  <div>
                                    <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                                      Submitted TrxID
                                    </span>
                                    <p className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                                      {activePending.transactionId}
                                    </p>
                                  </div>
                                  <div>
                                    <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                                      Target Gmail
                                    </span>
                                    <p className="truncate text-zinc-800 dark:text-zinc-200">
                                      {activePending.userEmail}
                                    </p>
                                  </div>
                                  <div>
                                    <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                                      Payment Method
                                    </span>
                                    <p className="font-medium text-zinc-800 dark:text-zinc-200">
                                      {activePending.paymentMethod}
                                      {activePending.senderPhone ? ` · ${activePending.senderPhone}` : ''}
                                    </p>
                                  </div>
                                  <div>
                                    <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                                      Status
                                    </span>
                                    <p className="font-semibold text-amber-700 dark:text-amber-300">
                                      Waiting for Admin Approval
                                    </p>
                                  </div>
                                </div>

                                <div className="mt-4 flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTab('enrollments');
                                      setSelectedPackageId(null);
                                    }}
                                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-amber-600 px-3.5 text-xs font-medium text-white hover:bg-amber-700"
                                  >
                                    View My Enrollments
                                  </button>
                                  <button
                                    type="button"
                                    onClick={loadStorefrontData}
                                    data-tip="Check Approval Status"
                                    aria-label="Check Approval Status"
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                                  >
                                    <RefreshCw className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setJustSubmittedPending(null);
                                      setEnrollments((prev) =>
                                        prev.filter((r) => r.id !== activePending.id)
                                      );
                                    }}
                                    className="inline-flex h-8 items-center rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                                  >
                                    Submit New TrxID
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })()
                    ) : (
                      <form
                        onSubmit={handleSubmitPendingTransaction}
                        className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
                      >
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                          Step 3 · Submit Transaction ID (TrxID)
                        </span>
                        <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                          পেমেন্ট সম্পন্ন করে আপনার Transaction ID নিচে সাবমিট করুন। অ্যাডমিন চেক করে অনুমোদন করলেই আপনার Gmail-এ প্যাকেজটি স্বয়ংক্রিয়ভাবে আনলক হবে।
                        </p>

                        {verifyError && (
                          <div
                            role="alert"
                            className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
                          >
                            {verifyError}
                          </div>
                        )}

                        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                              Payment Method
                            </label>
                            <select
                              value={selectedMethod}
                              onChange={(e) => setSelectedMethod(e.target.value)}
                              className="h-9 w-full rounded-md border border-zinc-200 bg-white px-3 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                            >
                              {Array.from(
                                new Set([
                                  ...paymentConfig.paymentMethods.map((m) => m.provider),
                                  'bKash',
                                  'Nagad',
                                  'Rocket',
                                  'Upay',
                                ])
                              ).map((provider) => (
                                <option key={provider} value={provider}>
                                  {provider}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                              Sender Mobile Number (Optional)
                            </label>
                            <input
                              type="tel"
                              value={senderPhone}
                              onChange={(e) => setSenderPhone(e.target.value)}
                              placeholder="01XXXXXXXXX"
                              className="h-9 w-full rounded-md border border-zinc-200 bg-white px-3 text-xs tabular-nums text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                            />
                          </div>
                        </div>

                        <div className="mt-3">
                          <label className="mb-1 block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                            Transaction ID (TrxID) *
                          </label>
                          <input
                            type="text"
                            required
                            value={transactionId}
                            onChange={(e) => setTransactionId(e.target.value)}
                            placeholder="e.g. BL94K7P2MX"
                            className="h-10 w-full rounded-md border border-zinc-200 bg-white px-3 text-sm font-medium uppercase tracking-wide tabular-nums text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                          />
                        </div>

                        <button
                          type="submit"
                          disabled={verifying}
                          className="mt-4 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60"
                        >
                          <CreditCard className="h-4 w-4" />
                          {!user
                            ? 'Sign in with Gmail & Submit TrxID'
                            : verifying
                              ? 'Submitting Enrollment Request...'
                              : 'Submit Transaction ID for Admin Approval'}
                        </button>
                      </form>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* ============================================================
           * PACKAGES STOREFRONT GRID VIEW
           * ============================================================ */
          <div className="space-y-6">
            {/* Compact Hero / Header */}
            <div className="flex flex-col justify-between gap-4 border-b border-zinc-200 pb-5 md:flex-row md:items-end dark:border-zinc-800">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                  <Sparkles className="h-3.5 w-3.5" />
                  Memorizer Official Bundles
                </div>
                <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                  Choose Your Preparation Package
                </h1>
                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                  প্রতিটি প্যাকেজে নির্দিষ্ট কোর্স, প্রশ্নব্যাংক ও মডেল টেস্ট কম্বিনেশন রয়েছে। Enroll Now ক্লিক করে পেমেন্ট সম্পন্ন ও Transaction ID ভেরিফাই করলেই আপনার Gmail-এ প্যাকেজ আনলক হবে।
                </p>
              </div>

              {onOpenAdminSignIn && !isAdmin && (
                <button
                  type="button"
                  onClick={onOpenAdminSignIn}
                  className="self-start text-[11px] font-medium text-zinc-500 underline-offset-4 hover:text-zinc-900 hover:underline dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  Admin Console
                </button>
              )}
            </div>

            {/* Filter & Search Bar */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'All Bundles' },
                    { id: 'course', label: 'Courses' },
                    { id: 'qb', label: 'Question Bank' },
                    { id: 'exam', label: 'Exams' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setCategoryFilter(item.id)}
                    className={`h-8 rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                      categoryFilter === item.id
                        ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                        : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-zinc-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search packages or courses..."
                  className="h-8 w-full rounded-md border border-zinc-200 bg-white pl-8 pr-3 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
                />
              </div>
            </div>

            {/* Packages Grid */}
            {filteredPackages.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-200 bg-white p-12 text-center dark:border-zinc-800 dark:bg-zinc-900">
                <Package className="mx-auto h-7 w-7 text-zinc-400" />
                <p className="mt-2.5 text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  No active packages found
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Check back soon or adjust your search filter.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {filteredPackages.map((pkg) => {
                  const enrolled = enrolledByPackageId.has(pkg.id);
                  const pending = !enrolled && pendingByPackageId.has(pkg.id);
                  const accent = pkg.accentColorHex || '#4F46E5';
                  return (
                    <article
                      key={pkg.id}
                      className="flex flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white transition-shadow hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900"
                    >
                      {pkg.bannerMode === 'image' && pkg.imageUrl ? (
                        <div className="relative aspect-[16/9] w-full bg-zinc-100 dark:bg-zinc-800">
                          <img
                            src={resolvePreviewImageUrl(pkg.imageUrl)}
                            alt={pkg.title}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        </div>
                      ) : (
                        <div
                          className="p-4 text-white"
                          style={{
                            background: `linear-gradient(135deg, ${accent} 0%, #111827 100%)`,
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-white/85">
                              {pkg.badgeText || 'COURSE BUNDLE'}
                            </span>
                            {enrolled ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" />
                                Enrolled
                              </span>
                            ) : pending ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-300">
                                <Clock className="h-3 w-3" />
                                Pending
                              </span>
                            ) : null}
                          </div>
                          <h2 className="mt-1.5 line-clamp-2 font-display text-base font-semibold leading-snug text-white">
                            {pkg.title}
                          </h2>
                          {pkg.subtitle && (
                            <p className="mt-1 line-clamp-1 text-xs text-white/80">
                              {pkg.subtitle}
                            </p>
                          )}
                        </div>
                      )}

                      <div className="flex flex-1 flex-col p-4">
                        {pkg.bannerMode === 'image' && (
                          <div className="mb-2">
                            <div className="flex items-center justify-between gap-2">
                              <h2 className="line-clamp-1 font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                                {pkg.title}
                              </h2>
                              {enrolled ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Enrolled
                                </span>
                              ) : pending ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                                  <Clock className="h-3 w-3" />
                                  Pending
                                </span>
                              ) : null}
                            </div>
                            {pkg.subtitle && (
                              <p className="mt-0.5 line-clamp-1 text-xs text-zinc-500 dark:text-zinc-400">
                                {pkg.subtitle}
                              </p>
                            )}
                          </div>
                        )}

                        <div className="flex items-baseline gap-2">
                          <span className="font-display text-xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                            {formatPriceDisplay(pkg.priceText) || '৳0'}
                          </span>
                          {pkg.originalPriceText && (
                            <span className="text-xs tabular-nums text-zinc-400 line-through">
                              {formatPriceDisplay(pkg.originalPriceText)}
                            </span>
                          )}
                        </div>

                        <p className="mt-1.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          {summarizePackageBundle(pkg)}
                        </p>

                        <div className="mt-3 flex-1 space-y-1.5 border-t border-zinc-100 pt-3 text-xs text-zinc-700 dark:border-zinc-800 dark:text-zinc-300">
                          {pkg.bundleItems.length > 0 ? (
                            (() => {
                              const groupedCard = groupBundleItems(pkg.bundleItems);
                              const topItems = [
                                ...groupedCard.courses,
                                ...groupedCard.qbs,
                                ...groupedCard.exams,
                              ];
                              return (
                                <>
                                  {topItems.slice(0, 4).map((item) => (
                                    <div
                                      key={`${item.type}_${item.id}`}
                                      className="flex items-center gap-2"
                                    >
                                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                                      <span className="truncate">
                                        {item.title}
                                        {item.type === 'exam_course' &&
                                        typeof item.examCount === 'number' &&
                                        item.examCount > 0
                                          ? ` (${item.examCount} Exams)`
                                          : ''}
                                      </span>
                                    </div>
                                  ))}
                                  {topItems.length > 4 && (
                                    <p className="pl-5 text-[11px] text-zinc-500 dark:text-zinc-400">
                                      +{topItems.length - 4} more included items
                                    </p>
                                  )}
                                </>
                              );
                            })()
                          ) : (
                            pkg.features.slice(0, 4).map((feat) => (
                              <div key={feat} className="flex items-center gap-2">
                                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                                <span className="truncate">{feat}</span>
                              </div>
                            ))
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => handleOpenPackageCheckout(pkg)}
                          className={`mt-4 flex h-9 w-full items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                            enrolled
                              ? 'border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                              : pending
                                ? 'border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300'
                                : isFreePackagePrice(pkg.priceText)
                                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                  : 'bg-indigo-600 text-white hover:bg-indigo-700'
                          }`}
                        >
                          {enrolled
                            ? 'Enrolled · View Details'
                            : pending
                              ? 'Pending Approval · View'
                              : pkg.ctaLabel ||
                                (isFreePackagePrice(pkg.priceText) ? 'Activate Free' : 'Enroll Now')}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
