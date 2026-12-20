import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Ban,
  BookOpen,
  CalendarClock,
  Check,
  Clock,
  Copy,
  CreditCard,
  Eraser,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  FileSpreadsheet,
  FolderSync,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  LayoutPanelTop,
  Link2,
  Package,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Store,
  Tag,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import firestoreRulesRaw from '../../../firestore.rules?raw';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  extractDriveFileId,
  isCourseOrQbSpreadsheet,
  listDriveFolderFiles,
  resolveCourseIdMatch,
} from '../../services/driveService';
import {
  approveOrGrantPackageEnrollment,
  deletePackageItem,
  fetchAllPackageEnrollments,
  getCategorySourceUrls,
  isApprovedEnrollmentStatus,
  rejectPackageEnrollmentAdmin,
  revokePackageEnrollmentAdmin,
  savePackageItem,
  savePaymentConfig,
  syncDriveFilesToCatalog,
  testBackupFolderScan,
  togglePackageActive,
  updatePackageDisplayOrder,
  type BackupScanTestResult,
} from '../../services/memorizerService';
import {
  DEFAULT_CONTENT_SOURCES,
  PACKAGE_FEATURE_OPTIONS,
  PACKAGE_ROUTE_OPTIONS,
  type ContentCatalogItem,
  type ContentSourcesConfig,
  type DriveFileItem,
  type ExamControlItem,
  type ExamCourseCatalogItem,
  type PackageBannerMode,
  type PackageBundleItem,
  type PackageEnrollmentRecord,
  type PackageItem,
  type PackageTargetRoute,
  type PaymentAccountMethod,
  type PaymentConfig,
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
import {
  formatDateTime,
  formatRelativeTime,
  isSafeHttpUrl,
  sanitizeDocId,
} from '../../utils/firestore';
import { SECTION_THEME } from '../../utils/sectionTheme';
import { ConfirmDialog } from '../ConfirmDialog';
import { StatusBadge } from '../StatusBadge';

export type AdminPackagesTab = 'packages' | 'payment' | 'enrollments' | 'setup';

interface PackagesViewProps {
  loading: boolean;
  initialTab?: AdminPackagesTab;
  packages: PackageItem[];
  contentCatalog: ContentCatalogItem[];
  examCourses: ExamCourseCatalogItem[];
  examControls: ExamControlItem[];
  sources: ContentSourcesConfig;
  paymentConfig: PaymentConfig;
  onPackagesChange: (next: PackageItem[]) => void;
  onContentCatalogChange: (next: ContentCatalogItem[]) => void;
  onPaymentConfigChange: (next: PaymentConfig) => void;
  onCatalogVersionBumped: (nextVersion: number | null) => void;
  onOpenStorefront: (packageId?: string) => void;
}

type StatusFilter = 'all' | 'active' | 'hidden';
type ModeFilter = 'all' | PackageBannerMode;
type ComboPickerTab = 'course' | 'qb' | 'poster' | 'exam';

const ANDROID_SYNC_KOTLIN_SNIPPET = `// 1) Read Package Entitlements on Login / Home Resume / Sync Button
// Reads BOTH users/{uid}/sync/packageEntitlements AND emailEntitlements/{emailLower}
suspend fun syncPackageEntitlements(uid: String, email: String?, db: FirebaseFirestore) {
    val syncDoc = db.collection("users").document(uid)
        .collection("sync").document("packageEntitlements")
        .get().await()

    val emailLower = email?.trim()?.lowercase().orEmpty()
    val emailEntDoc = if (emailLower.isNotEmpty()) {
        runCatching { db.collection("emailEntitlements").document(emailLower).get().await() }.getOrNull()
    } else null

    val isEmailEntActive = emailEntDoc != null &&
        emailEntDoc.exists() &&
        emailEntDoc.getBoolean("isActive") != false &&
        (emailEntDoc.getString("status") ?: "approved").lowercase() in setOf("approved", "active")

    fun collectSet(field: String, lower: Boolean = false): Set<String> {
        val fromUid = (syncDoc.get(field) as? List<*>)?.mapNotNull { it?.toString()?.trim() } ?: emptyList()
        val fromEmail = if (isEmailEntActive) {
            (emailEntDoc?.get(field) as? List<*>)?.mapNotNull { it?.toString()?.trim() } ?: emptyList()
        } else emptyList()
        return (fromUid + fromEmail).filter { it.isNotEmpty() }.map { if (lower) it.lowercase() else it }.toSet()
    }

    val unlockedCourseIds = collectSet("unlockedCourseIds")
    val unlockedCourseKeys = collectSet("unlockedCourseKeys", lower = true)
    val unlockedDriveIds = collectSet("unlockedCourseDriveFileIds")
    val unlockedQbIds = collectSet("unlockedQbIds")
    val unlockedQbDriveIds = collectSet("unlockedQbDriveFileIds")
    val unlockedPosterIds = collectSet("unlockedPosterIds")
    val unlockedPosterDriveIds = collectSet("unlockedPosterDriveFileIds")
    val unlockedExamCourseIds = collectSet("unlockedExamCourseIds")
    val unlockedExamIds = collectSet("unlockedExamIds")

    // Also read users/{uid}/courses and users/{uid}/examEnrollments where isEnrolled == true
    val enrolledCourseDocs = db.collection("users").document(uid)
        .collection("courses").whereEqualTo("isEnrolled", true)
        .get().await()
    val directCourseIds = enrolledCourseDocs.documents.map { it.id }.toSet()

    val enrolledExamCourseDocs = db.collection("users").document(uid)
        .collection("examEnrollments").whereEqualTo("isEnrolled", true)
        .get().await()
    val directExamCourseIds = enrolledExamCourseDocs.documents.map { it.id }.toSet()
    val allUnlockedExamCourseIds = unlockedExamCourseIds + directExamCourseIds

    // IMPORTANT: Do NOT auto-unlock exams from examCourseCatalog.defaultEnrolled.
    // Unlock an exam whenever its parent Exam Course is linked to an active package/enrollment:
    // isCourseUnlocked = course.id in unlockedCourseIds || course.id in directCourseIds ||
    //                    course.driveFileId in unlockedDriveIds || course.courseKey.lowercase() in unlockedCourseKeys
    // isQbUnlocked     = qb.id in unlockedQbIds || qb.driveFileId in unlockedQbDriveIds
    // isPosterUnlocked = poster.id in unlockedPosterIds || poster.driveFileId in unlockedPosterDriveIds
    // isExamUnlocked   = exam.courseId in allUnlockedExamCourseIds ||
    //                    exam.courseIds.any { it in allUnlockedExamCourseIds } ||
    //                    exam.id in unlockedExamIds
}

// 2) Handle "Free Access" directly inside Android App (when priceText is Free and actionUrl is blank)
suspend fun activateFreePackageInApp(pkg: PackageDto, uid: String, email: String, db: FirebaseFirestore) {
    val now = System.currentTimeMillis()
    val batch = db.batch()
    pkg.includedCourseIds.forEach { courseId ->
        batch.set(
            db.collection("users").document(uid).collection("courses").document(courseId),
            mapOf("id" to courseId, "courseId" to courseId, "isEnrolled" to true, "enrolledViaPackageId" to pkg.id, "enrolledAt" to now),
            SetOptions.merge()
        )
    }
    pkg.includedExamCourseIds.forEach { ecId ->
        batch.set(
            db.collection("users").document(uid).collection("examEnrollments").document(ecId),
            mapOf("id" to ecId, "courseId" to ecId, "isEnrolled" to true, "enrolledViaPackageId" to pkg.id, "enrolledAt" to now),
            SetOptions.merge()
        )
    }
    val summary = mapOf(
        "userId" to uid,
        "userEmail" to email,
        "lastVerifiedPackageId" to pkg.id,
        "lastVerifiedTransactionId" to "FREE_\${pkg.id}_\${uid.take(12)}",
        "activePackageIds" to FieldValue.arrayUnion(pkg.id),
        "unlockedCourseIds" to FieldValue.arrayUnion(*pkg.includedCourseIds.toTypedArray()),
        "unlockedQbIds" to FieldValue.arrayUnion(*pkg.includedQbIds.toTypedArray()),
        "unlockedPosterIds" to FieldValue.arrayUnion(*pkg.includedPosterIds.toTypedArray()),
        "unlockedExamCourseIds" to FieldValue.arrayUnion(*pkg.includedExamCourseIds.toTypedArray()),
        "unlockedExamIds" to FieldValue.arrayUnion(*pkg.includedExamIds.toTypedArray()),
        "updatedAt" to now
    )
    batch.set(db.collection("users").document(uid).collection("sync").document("packageEntitlements"), summary, SetOptions.merge())
    batch.set(db.collection("users").document(uid).collection("packageEntitlements").document("summary"), summary, SetOptions.merge())
    batch.commit().await()
}`;

const ACCENT_COLOR_PRESETS = [
  '#4F46E5',
  '#059669',
  '#D97706',
  '#DC2626',
  '#0284C7',
  '#7C3AED',
];

function slugifyPackageId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0980-\u09FF]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 64) || `pkg_${Date.now().toString(36)}`;
}

export function resolvePreviewImageUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/')) return trimmed;
  if (trimmed.includes('drive.google.com')) {
    const fileId = extractDriveFileId(trimmed);
    if (fileId) {
      return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1200`;
    }
  }
  return trimmed;
}

export function isFreePackagePrice(raw: string): boolean {
  const compact = raw
    .trim()
    .toLowerCase()
    .replace(/[৳$]/g, '')
    .replace(/\b(bdt|tk|taka)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return (
    compact === 'free' ||
    compact === 'free access' ||
    compact === 'ফ্রি' ||
    compact === '0' ||
    compact === '0.0' ||
    compact === '0.00'
  );
}

function formatPreviewPrice(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (isFreePackagePrice(trimmed)) return 'Free';
  return /^\d+(?:\.\d+)?$/.test(trimmed) ? `৳${trimmed}` : trimmed;
}

function buildWebsiteEnrollUrl(packageId: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const safeId = sanitizeDocId(packageId || 'package');
  return origin ? `${origin}/?enroll=${encodeURIComponent(safeId)}` : `/?enroll=${encodeURIComponent(safeId)}`;
}

function buildEmptyPackageForm(nextOrder: number): Omit<PackageItem, 'updatedAt' | 'updatedBy'> {
  return {
    id: '',
    bannerMode: 'template',
    title: '',
    subtitle: '',
    badgeText: 'BEST VALUE',
    features: ['Courses', 'Question Bank', 'Exams'],
    includeCourses: false,
    includeQb: false,
    includeExams: false,
    includePosters: false,
    includeBooks: false,
    includeArticles: false,
    includedCourseIds: [],
    includedQbIds: [],
    includedPosterIds: [],
    includedExamCourseIds: [],
    includedExamIds: [],
    bundleItems: [],
    priceText: '৳499',
    originalPriceText: '৳999',
    accentColorHex: '#4F46E5',
    ctaLabel: 'Enroll Now',
    description: '',
    imageUrl: '',
    targetRoute: 'courses',
    actionUrl: '',
    displayOrder: nextOrder,
    isActive: true,
  };
}

function compressQrImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read QR image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxSide = 440;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/png', 0.9);
        if (dataUrl.length > 350000) {
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        } else {
          resolve(dataUrl);
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function PackagesView({
  loading,
  initialTab,
  packages,
  contentCatalog,
  examCourses,
  examControls,
  sources,
  paymentConfig,
  onPackagesChange,
  onContentCatalogChange,
  onPaymentConfigChange,
  onCatalogVersionBumped,
  onOpenStorefront,
}: PackagesViewProps) {
  const { user, driveAccessToken } = useAuth();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<AdminPackagesTab>(initialTab ?? 'packages');

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [idTouched, setIdTouched] = useState(false);
  const [actionUrlTouched, setActionUrlTouched] = useState(false);
  const [customFeatureInput, setCustomFeatureInput] = useState('');
  const [previewTab, setPreviewTab] = useState<'card' | 'dialog'>('card');
  const [previewImageFailed, setPreviewImageFailed] = useState(false);

  // Combo picker inside Add/Edit modal
  const [comboTab, setComboTab] = useState<ComboPickerTab>('course');
  const [comboSearch, setComboSearch] = useState('');
  const [syncingDriveCombo, setSyncingDriveCombo] = useState<ComboPickerTab | null>(null);

  const [form, setForm] = useState<Omit<PackageItem, 'updatedAt' | 'updatedBy'>>(() =>
    buildEmptyPackageForm(1)
  );
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deletingPkg, setDeletingPkg] = useState<PackageItem | null>(null);
  const [quickPreviewPkg, setQuickPreviewPkg] = useState<PackageItem | null>(null);

  // Payment & Backup Settings state
  const [payForm, setPayForm] = useState<PaymentConfig>(paymentConfig);
  const [savingPay, setSavingPay] = useState(false);
  const [testingBackup, setTestingBackup] = useState(false);
  const [backupTestResult, setBackupTestResult] = useState<BackupScanTestResult | null>(null);
  const [autoQrDataUrl, setAutoQrDataUrl] = useState<string>('');

  // Enrollments & Pending Approvals tab state
  const [enrollments, setEnrollments] = useState<PackageEnrollmentRecord[]>([]);
  const [enrollmentsLoading, setEnrollmentsLoading] = useState(false);
  const [enrollmentSearch, setEnrollmentSearch] = useState('');
  const [processingEnrollmentId, setProcessingEnrollmentId] = useState<string | null>(null);
  const [revokingRecord, setRevokingRecord] = useState<PackageEnrollmentRecord | null>(null);
  const [revokingBusy, setRevokingBusy] = useState(false);

  // Manual Grant by Gmail form state
  const [grantEmail, setGrantEmail] = useState('');
  const [grantPackageId, setGrantPackageId] = useState('');
  const [grantTrxId, setGrantTrxId] = useState('');
  const [grantNote, setGrantNote] = useState('');
  const [grantBusy, setGrantBusy] = useState(false);

  useEffect(() => {
    setPayForm(paymentConfig);
  }, [paymentConfig]);

  useEffect(() => {
    if (!grantPackageId && packages.length > 0) {
      setGrantPackageId(packages[0].id);
    }
  }, [grantPackageId, packages]);

  useEffect(() => {
    const num = (payForm.primaryNumber || payForm.paymentMethods[0]?.number || '').trim();
    if (!num) {
      setAutoQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(num, { width: 220, margin: 2 })
      .then((url) => {
        if (!cancelled) setAutoQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setAutoQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [payForm.primaryNumber, payForm.paymentMethods]);

  const loadEnrollments = async () => {
    setEnrollmentsLoading(true);
    try {
      const list = await fetchAllPackageEnrollments();
      setEnrollments(list);
    } catch {
      setEnrollments([]);
    } finally {
      setEnrollmentsLoading(false);
    }
  };

  useEffect(() => {
    loadEnrollments();
  }, []);

  useEffect(() => {
    if (activeTab === 'enrollments') {
      loadEnrollments();
    }
  }, [activeTab]);

  // Available Drive catalog items for package combo builder
  const availableCourses = useMemo(
    () => contentCatalog.filter((c) => c.type === 'course' && !c.isDeleted),
    [contentCatalog]
  );
  const availableQbs = useMemo(
    () => contentCatalog.filter((c) => c.type === 'qb' && !c.isDeleted),
    [contentCatalog]
  );
  const availablePosters = useMemo(
    () => contentCatalog.filter((c) => c.type === 'poster' && !c.isDeleted),
    [contentCatalog]
  );
  const examsByCourseId = useMemo(() => {
    const map = new Map<string, ExamControlItem[]>();
    examControls.forEach((ex) => {
      const cids = ex.courseIds?.length ? ex.courseIds : [ex.courseId];
      cids.forEach((rawCid) => {
        const trimmed = rawCid.trim();
        if (!trimmed) return;
        const cid = resolveCourseIdMatch(trimmed, examCourses) || trimmed;
        const list = map.get(cid) ?? [];
        if (!list.some((item) => item.examId === ex.examId)) {
          list.push(ex);
        }
        map.set(cid, list);
      });
    });
    map.forEach((list) => list.sort((a, b) => a.serialNumber - b.serialNumber));
    return map;
  }, [examControls, examCourses]);

  const activeExamsCountByCourseId = useMemo(() => {
    const map = new Map<string, number>();
    examCourses.forEach((ec) => {
      const childExams = examsByCourseId.get(ec.courseId) ?? [];
      const activeFromControls = childExams.filter((ex) => ex.isPublished !== false).length;
      const resolved = activeFromControls > 0 ? activeFromControls : (ec.examCount ?? 0);
      map.set(ec.courseId, resolved);
    });
    return map;
  }, [examCourses, examsByCourseId]);

  const computeAccurateExamCount = (
    pkg: Pick<PackageItem, 'includedExamCourseIds' | 'includedExamIds' | 'bundleItems'>
  ): number => {
    const selectedCourseSet = new Set(pkg.includedExamCourseIds);
    let total = 0;
    pkg.includedExamCourseIds.forEach((ecId) => {
      const fromMap = activeExamsCountByCourseId.get(ecId);
      const fromBundle = pkg.bundleItems.find(
        (b) => b.type === 'exam_course' && b.id === ecId
      )?.examCount;
      total += fromMap ?? fromBundle ?? 1;
    });
    const examById = new Map(examControls.map((ex) => [ex.examId, ex]));
    pkg.includedExamIds.forEach((exId) => {
      const ex = examById.get(exId);
      const bundleEx = pkg.bundleItems.find((b) => b.type === 'exam' && b.id === exId);
      const candidateCourses = ex?.courseIds?.length
        ? ex.courseIds
        : ex?.courseId
          ? [ex.courseId]
          : bundleEx?.parentCourseId
            ? [bundleEx.parentCourseId]
            : [];
      const coveredByCourse = candidateCourses.some((cid) => selectedCourseSet.has(cid));
      if (!coveredByCourse) {
        total += 1;
      }
    });
    return total;
  };

  const sortedPackages = useMemo(
    () =>
      [...packages].sort(
        (a, b) => a.displayOrder - b.displayOrder || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)
      ),
    [packages]
  );

  const counts = useMemo(
    () => ({
      all: sortedPackages.length,
      active: sortedPackages.filter((p) => p.isActive).length,
      hidden: sortedPackages.filter((p) => !p.isActive).length,
    }),
    [sortedPackages]
  );

  const filteredPackages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedPackages.filter((pkg) => {
      if (statusFilter === 'active' && !pkg.isActive) return false;
      if (statusFilter === 'hidden' && pkg.isActive) return false;
      if (modeFilter !== 'all' && pkg.bannerMode !== modeFilter) return false;
      if (!q) return true;
      return (
        pkg.title.toLowerCase().includes(q) ||
        pkg.subtitle.toLowerCase().includes(q) ||
        pkg.badgeText.toLowerCase().includes(q) ||
        pkg.id.toLowerCase().includes(q) ||
        pkg.targetRoute.toLowerCase().includes(q) ||
        pkg.features.some((f) => f.toLowerCase().includes(q)) ||
        pkg.bundleItems.some((b) => b.title.toLowerCase().includes(q))
      );
    });
  }, [sortedPackages, statusFilter, modeFilter, searchQuery]);

  const pendingEnrollments = useMemo(
    () => enrollments.filter((rec) => rec.status === 'pending'),
    [enrollments]
  );

  const filteredEnrollments = useMemo(() => {
    const q = enrollmentSearch.trim().toLowerCase();
    if (!q) return enrollments;
    return enrollments.filter(
      (rec) =>
        rec.userEmail.toLowerCase().includes(q) ||
        rec.transactionId.toLowerCase().includes(q) ||
        rec.packageTitle.toLowerCase().includes(q) ||
        rec.userName.toLowerCase().includes(q) ||
        (rec.note || '').toLowerCase().includes(q)
    );
  }, [enrollments, enrollmentSearch]);

  const filteredPendingEnrollments = useMemo(
    () => filteredEnrollments.filter((rec) => rec.status === 'pending'),
    [filteredEnrollments]
  );

  const filteredHistoryEnrollments = useMemo(
    () => filteredEnrollments.filter((rec) => rec.status !== 'pending'),
    [filteredEnrollments]
  );

  const rebuildBundleItemsFromIds = (
    nextCourseIds: string[],
    nextQbIds: string[],
    nextPosterIds: string[],
    nextExamCourseIds: string[],
    nextExamIds: string[],
    fallbackBundleItems: PackageBundleItem[] = form.bundleItems
  ): PackageBundleItem[] => {
    const items: PackageBundleItem[] = [];
    const courseById = new Map(availableCourses.map((c) => [c.id, c]));
    const qbById = new Map(availableQbs.map((q) => [q.id, q]));
    const posterById = new Map(availablePosters.map((p) => [p.id, p]));
    const examCourseById = new Map(examCourses.map((ec) => [ec.courseId, ec]));
    const examById = new Map(examControls.map((ex) => [ex.examId, ex]));

    nextCourseIds.forEach((cid) => {
      const c = courseById.get(cid);
      const existing = fallbackBundleItems.find((b) => b.type === 'course' && b.id === cid);
      items.push({
        id: cid,
        type: 'course',
        title: c?.title || existing?.title || cid,
        subtitle: c?.category || existing?.subtitle,
        courseKey: c?.courseKey || existing?.courseKey,
        driveFileId: c?.driveFileId || existing?.driveFileId,
      });
    });

    nextQbIds.forEach((qid) => {
      const q = qbById.get(qid);
      const existing = fallbackBundleItems.find((b) => b.type === 'qb' && b.id === qid);
      items.push({
        id: qid,
        type: 'qb',
        title: q?.title || existing?.title || qid,
        subtitle: q?.category || existing?.subtitle,
        courseKey: q?.courseKey || existing?.courseKey,
        driveFileId: q?.driveFileId || existing?.driveFileId,
      });
    });

    nextPosterIds.forEach((pid) => {
      const p = posterById.get(pid);
      const existing = fallbackBundleItems.find((b) => b.type === 'poster' && b.id === pid);
      items.push({
        id: pid,
        type: 'poster',
        title: p?.title || existing?.title || pid,
        subtitle: p?.groupName || p?.category || existing?.subtitle,
        driveFileId: p?.driveFileId || existing?.driveFileId,
      });
    });

    nextExamCourseIds.forEach((ecId) => {
      const ec = examCourseById.get(ecId);
      const existing = fallbackBundleItems.find((b) => b.type === 'exam_course' && b.id === ecId);
      const ecExamCount =
        activeExamsCountByCourseId.get(ecId) ?? ec?.examCount ?? existing?.examCount ?? 0;
      items.push({
        id: ecId,
        type: 'exam_course',
        title: ec?.title || existing?.title || ecId,
        subtitle:
          ec?.subtitle || (ecExamCount > 0 ? `${ecExamCount} Exams` : existing?.subtitle),
        driveFileId: ec?.driveFileId || existing?.driveFileId,
        examCount: ecExamCount,
      });
    });

    nextExamIds.forEach((exId) => {
      const ex = examById.get(exId);
      const existing = fallbackBundleItems.find((b) => b.type === 'exam' && b.id === exId);
      items.push({
        id: exId,
        type: 'exam',
        title: ex?.title || existing?.title || exId,
        subtitle: ex?.subject || existing?.subtitle,
        parentCourseId: ex?.courseId || existing?.parentCourseId,
      });
    });

    return items;
  };

  const expandLinkedCourseExamIds = (
    linkedExamCourseIds: string[],
    selectedExamIds: string[]
  ): string[] => {
    const childExamIds = linkedExamCourseIds.flatMap((cid) =>
      (examsByCourseId.get(cid) ?? []).map((ch) => ch.examId)
    );
    return Array.from(new Set([...selectedExamIds, ...childExamIds]));
  };

  const applyBundleSelections = (
    nextCourseIds: string[],
    nextQbIds: string[],
    nextPosterIds: string[],
    nextExamCourseIds: string[],
    nextExamIds: string[]
  ) => {
    const bundleItems = rebuildBundleItemsFromIds(
      nextCourseIds,
      nextQbIds,
      nextPosterIds,
      nextExamCourseIds,
      nextExamIds
    );
    setForm((prev) => ({
      ...prev,
      includedCourseIds: nextCourseIds,
      includedQbIds: nextQbIds,
      includedPosterIds: nextPosterIds,
      includedExamCourseIds: nextExamCourseIds,
      includedExamIds: nextExamIds,
      bundleItems,
      includeCourses: nextCourseIds.length > 0 ? true : prev.includeCourses,
      includeQb: nextQbIds.length > 0 ? true : prev.includeQb,
      includePosters: nextPosterIds.length > 0 ? true : prev.includePosters,
      includeExams:
        nextExamCourseIds.length > 0 || nextExamIds.length > 0 ? true : prev.includeExams,
    }));
  };

  const toggleCourseInBundle = (courseId: string) => {
    const exists = form.includedCourseIds.includes(courseId);
    const next = exists
      ? form.includedCourseIds.filter((id) => id !== courseId)
      : [...form.includedCourseIds, courseId];
    applyBundleSelections(
      next,
      form.includedQbIds,
      form.includedPosterIds,
      form.includedExamCourseIds,
      form.includedExamIds
    );
  };

  const toggleQbInBundle = (qbId: string) => {
    const exists = form.includedQbIds.includes(qbId);
    const next = exists
      ? form.includedQbIds.filter((id) => id !== qbId)
      : [...form.includedQbIds, qbId];
    applyBundleSelections(
      form.includedCourseIds,
      next,
      form.includedPosterIds,
      form.includedExamCourseIds,
      form.includedExamIds
    );
  };

  const togglePosterInBundle = (posterId: string) => {
    const exists = form.includedPosterIds.includes(posterId);
    const next = exists
      ? form.includedPosterIds.filter((id) => id !== posterId)
      : [...form.includedPosterIds, posterId];
    applyBundleSelections(
      form.includedCourseIds,
      form.includedQbIds,
      next,
      form.includedExamCourseIds,
      form.includedExamIds
    );
  };

  const toggleExamCourseInBundle = (courseId: string) => {
    const childExamIds = (examsByCourseId.get(courseId) ?? []).map((e) => e.examId);
    const courseIncluded = form.includedExamCourseIds.includes(courseId);
    const allChildrenSelected =
      childExamIds.length === 0 ||
      childExamIds.every((eid) => form.includedExamIds.includes(eid));

    // Selecting an Exam Course (or completing a partial selection) auto-selects all inner exams
    if (!courseIncluded || !allChildrenSelected) {
      const nextCourses = courseIncluded
        ? form.includedExamCourseIds
        : [...form.includedExamCourseIds, courseId];
      const nextExams = Array.from(new Set([...form.includedExamIds, ...childExamIds]));
      applyBundleSelections(
        form.includedCourseIds,
        form.includedQbIds,
        form.includedPosterIds,
        nextCourses,
        nextExams
      );
      return;
    }

    const nextCourses = form.includedExamCourseIds.filter((id) => id !== courseId);
    const remainingCourseExamIds = new Set(
      nextCourses.flatMap((cid) => (examsByCourseId.get(cid) ?? []).map((e) => e.examId))
    );
    const nextExams = form.includedExamIds.filter(
      (eid) => !childExamIds.includes(eid) || remainingCourseExamIds.has(eid)
    );
    applyBundleSelections(
      form.includedCourseIds,
      form.includedQbIds,
      form.includedPosterIds,
      nextCourses,
      nextExams
    );
  };

  const toggleSingleExamInBundle = (exam: ExamControlItem, parentCourseId?: string) => {
    const resolvedCourseId =
      parentCourseId || resolveCourseIdMatch(exam.courseId, examCourses) || exam.courseId;
    const exists = form.includedExamIds.includes(exam.examId);
    const nextExams = exists
      ? form.includedExamIds.filter((id) => id !== exam.examId)
      : [...form.includedExamIds, exam.examId];

    const childExamIds = (examsByCourseId.get(resolvedCourseId) ?? []).map((e) => e.examId);
    const allChildrenSelected =
      childExamIds.length > 0 && childExamIds.every((eid) => nextExams.includes(eid));

    let nextExamCourses = form.includedExamCourseIds;
    if (allChildrenSelected && !nextExamCourses.includes(resolvedCourseId)) {
      nextExamCourses = [...nextExamCourses, resolvedCourseId];
    } else if (!allChildrenSelected && nextExamCourses.includes(resolvedCourseId)) {
      nextExamCourses = nextExamCourses.filter((id) => id !== resolvedCourseId);
    }

    applyBundleSelections(
      form.includedCourseIds,
      form.includedQbIds,
      form.includedPosterIds,
      nextExamCourses,
      nextExams
    );
  };

  const handleSyncDriveFolderForCombo = async (target: ComboPickerTab) => {
    if (!user?.email || !user?.uid) return;
    if (target === 'exam') {
      showToast(
        'Exam items sync from Exams tab',
        'info',
        'Open Exams section to import new workbooks, or existing courses/exams below are ready.'
      );
      return;
    }
    if (target === 'poster') {
      showToast(
        'Posters sync from Posters tab',
        'info',
        'Open Posters section to parse & sync Excel/CSV/Word poster files.'
      );
      return;
    }

    const configuredUrls = getCategorySourceUrls(sources, target);
    const urlsToScan =
      configuredUrls.length > 0
        ? configuredUrls
        : !sources.existsInFirestore
          ? [
              target === 'course'
                ? DEFAULT_CONTENT_SOURCES.coursesDriveUrl
                : DEFAULT_CONTENT_SOURCES.questionBankDriveUrl,
            ]
          : [];

    if (urlsToScan.length === 0) {
      showToast('No folder URL configured', 'info', 'Add a Google Drive folder URL in Sources.');
      return;
    }

    setSyncingDriveCombo(target);
    try {
      const filesById = new Map<string, DriveFileItem>();

      for (const folderUrl of urlsToScan) {
        const files = await listDriveFolderFiles(folderUrl, driveAccessToken);
        files.filter(isCourseOrQbSpreadsheet).forEach((f) => {
          if (!filesById.has(f.id)) filesById.set(f.id, f);
        });
      }

      const validFiles = Array.from(filesById.values());
      const result = await syncDriveFilesToCatalog(
        target,
        validFiles,
        contentCatalog,
        user.email,
        user.uid
      );
      onContentCatalogChange(result.mergedItems);
      onCatalogVersionBumped(result.nextVersion);
      showToast(
        `Synced ${target === 'course' ? 'Courses' : 'Question Bank'} from Sources`,
        'success',
        `${validFiles.length} Drive file(s) checked (${result.addedCount} added)`
      );
    } catch (err) {
      showToast('Source sync failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSyncingDriveCombo(null);
    }
  };

  const openCreateModal = () => {
    const maxOrder = sortedPackages.reduce((max, p) => Math.max(max, p.displayOrder), 0);
    setEditingId(null);
    setIdTouched(false);
    setActionUrlTouched(false);
    setCustomFeatureInput('');
    setComboTab('course');
    setComboSearch('');
    setPreviewTab('card');
    setPreviewImageFailed(false);
    setForm(buildEmptyPackageForm(maxOrder + 1));
    setModalOpen(true);
  };

  const openCreateFreeStarterModal = () => {
    setEditingId(null);
    setIdTouched(true);
    setActionUrlTouched(false);
    setCustomFeatureInput('');
    setComboTab('course');
    setComboSearch('');
    setPreviewTab('card');
    setPreviewImageFailed(false);
    setForm({
      ...buildEmptyPackageForm(1),
      id: 'free_starter',
      title: 'Free Starter Bundle',
      subtitle: 'নতুন ইউজারদের জন্য ফ্রি কোর্স, প্রশ্নব্যাংক ও মডেল টেস্ট',
      badgeText: 'FREE',
      priceText: 'Free',
      originalPriceText: '',
      accentColorHex: '#059669',
      ctaLabel: 'Free Access',
      description:
        'অ্যাপে নতুন যুক্ত হওয়া শিক্ষার্থীদের জন্য ফ্রি স্টার্টার প্যাকেজ — এখান থেকে বাছাইকৃত কোর্স, QB ও এক্সাম আনলক থাকবে।',
      actionUrl: '',
      displayOrder: 1,
      isActive: true,
    });
    setModalOpen(true);
  };

  const openEditModal = (pkg: PackageItem) => {
    setEditingId(pkg.id);
    setIdTouched(true);
    setActionUrlTouched(Boolean(pkg.actionUrl));
    setCustomFeatureInput('');
    setComboTab('course');
    setComboSearch('');
    setPreviewTab('card');
    setPreviewImageFailed(false);
    const hydratedExamIds = expandLinkedCourseExamIds(
      pkg.includedExamCourseIds,
      pkg.includedExamIds
    );
    const hydratedBundleItems = rebuildBundleItemsFromIds(
      pkg.includedCourseIds,
      pkg.includedQbIds,
      pkg.includedPosterIds ?? [],
      pkg.includedExamCourseIds,
      hydratedExamIds,
      pkg.bundleItems
    );
    setForm({
      id: pkg.id,
      bannerMode: pkg.bannerMode,
      title: pkg.title,
      subtitle: pkg.subtitle,
      badgeText: pkg.badgeText,
      features: [...pkg.features],
      includeCourses: pkg.includeCourses,
      includeQb: pkg.includeQb,
      includeExams:
        pkg.includeExams || pkg.includedExamCourseIds.length > 0 || hydratedExamIds.length > 0,
      includePosters: pkg.includePosters || (pkg.includedPosterIds?.length ?? 0) > 0,
      includeBooks: pkg.includeBooks,
      includeArticles: pkg.includeArticles,
      includedCourseIds: [...pkg.includedCourseIds],
      includedQbIds: [...pkg.includedQbIds],
      includedPosterIds: [...(pkg.includedPosterIds ?? [])],
      includedExamCourseIds: [...pkg.includedExamCourseIds],
      includedExamIds: hydratedExamIds,
      bundleItems: hydratedBundleItems,
      priceText: pkg.priceText,
      originalPriceText: pkg.originalPriceText,
      accentColorHex: pkg.accentColorHex || '#4F46E5',
      ctaLabel: pkg.ctaLabel || 'Enroll Now',
      description: pkg.description,
      imageUrl: pkg.imageUrl,
      targetRoute: pkg.targetRoute,
      actionUrl: pkg.actionUrl,
      displayOrder: pkg.displayOrder,
      isActive: pkg.isActive,
    });
    setModalOpen(true);
  };

  const handleDuplicate = (pkg: PackageItem) => {
    const maxOrder = sortedPackages.reduce((max, p) => Math.max(max, p.displayOrder), 0);
    const nextId = sanitizeDocId(`${pkg.id}_copy`);
    const hydratedExamIds = expandLinkedCourseExamIds(
      pkg.includedExamCourseIds,
      pkg.includedExamIds
    );
    const hydratedBundleItems = rebuildBundleItemsFromIds(
      pkg.includedCourseIds,
      pkg.includedQbIds,
      pkg.includedPosterIds ?? [],
      pkg.includedExamCourseIds,
      hydratedExamIds,
      pkg.bundleItems
    );
    setEditingId(null);
    setIdTouched(true);
    setActionUrlTouched(false);
    setCustomFeatureInput('');
    setComboTab('course');
    setComboSearch('');
    setPreviewTab('card');
    setPreviewImageFailed(false);
    setForm({
      ...pkg,
      id: nextId,
      title: pkg.title ? `${pkg.title} (Copy)` : '',
      includedPosterIds: [...(pkg.includedPosterIds ?? [])],
      includedExamIds: hydratedExamIds,
      bundleItems: hydratedBundleItems,
      actionUrl: isFreePackagePrice(pkg.priceText) ? '' : buildWebsiteEnrollUrl(nextId),
      displayOrder: maxOrder + 1,
      isActive: false,
    });
    setModalOpen(true);
  };

  const handleToggleStandardFeature = (
    key: (typeof PACKAGE_FEATURE_OPTIONS)[number]['key'],
    label: string
  ) => {
    setForm((prev) => {
      const nextChecked = !prev[key];
      const hasLabel = prev.features.includes(label);
      const nextFeatures = nextChecked
        ? hasLabel
          ? prev.features
          : [...prev.features, label]
        : prev.features.filter((f) => f !== label);
      return {
        ...prev,
        [key]: nextChecked,
        features: nextFeatures,
      };
    });
  };

  const handleAddCustomFeature = () => {
    const trimmed = customFeatureInput.trim();
    if (!trimmed) return;
    setForm((prev) => ({
      ...prev,
      features: prev.features.includes(trimmed) ? prev.features : [...prev.features, trimmed],
    }));
    setCustomFeatureInput('');
  };

  const handleRemoveFeatureTag = (label: string) => {
    setForm((prev) => {
      const matchedOpt = PACKAGE_FEATURE_OPTIONS.find((opt) => opt.label === label);
      return {
        ...prev,
        ...(matchedOpt ? { [matchedOpt.key]: false } : {}),
        features: prev.features.filter((f) => f !== label),
      };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email) return;

    const finalId = sanitizeDocId(form.id || slugifyPackageId(form.title || 'package'));
    if (!finalId) {
      showToast('Package ID required', 'error');
      return;
    }

    if (form.bannerMode === 'template' && !form.title.trim()) {
      showToast('Package title required', 'error', 'Enter a title for template banner mode.');
      return;
    }

    if (form.bannerMode === 'image') {
      if (!form.imageUrl.trim()) {
        showToast('Banner image URL required', 'error', 'Provide an HTTPS or Google Drive image link.');
        return;
      }
      if (!isSafeHttpUrl(form.imageUrl)) {
        showToast('Invalid image URL', 'error', 'Image URL must start with https:// or http://.');
        return;
      }
    }

    if (!form.priceText.trim()) {
      showToast(
        'Price (priceText) required',
        'error',
        'Enter "Free" (or 0) for free access, or a price like "৳499".'
      );
      return;
    }

    const isFreePkg = isFreePackagePrice(form.priceText);
    const finalActionUrl = isFreePkg
      ? form.actionUrl.trim()
      : form.actionUrl.trim() || buildWebsiteEnrollUrl(finalId);
    if (finalActionUrl && !isSafeHttpUrl(finalActionUrl)) {
      showToast('Invalid action URL', 'error', 'Action URL must start with https:// or http://.');
      return;
    }

    setSaving(true);
    try {
      const finalIncludedExamIds = expandLinkedCourseExamIds(
        form.includedExamCourseIds,
        form.includedExamIds
      );
      const refreshedBundleItems = rebuildBundleItemsFromIds(
        form.includedCourseIds,
        form.includedQbIds,
        form.includedPosterIds,
        form.includedExamCourseIds,
        finalIncludedExamIds
      );
      const saved = await savePackageItem(
        {
          ...form,
          id: finalId,
          includedExamIds: finalIncludedExamIds,
          bundleItems: refreshedBundleItems,
          actionUrl: finalActionUrl,
        },
        user.email
      );
      const exists = packages.some((p) => p.id === saved.id);
      const nextList = exists
        ? packages.map((p) => (p.id === saved.id ? saved : p))
        : [...packages, saved];
      onPackagesChange(
        nextList.sort((a, b) => a.displayOrder - b.displayOrder || b.updatedAt - a.updatedAt)
      );
      showToast(
        exists ? 'Package updated in Firestore' : 'Package published to Firestore',
        'success',
        `/packages/${saved.id}`
      );
      setModalOpen(false);
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (pkg: PackageItem) => {
    if (!user?.email) return;
    const nextActive = !pkg.isActive;
    setBusyId(pkg.id);
    try {
      const updatedAt = await togglePackageActive(pkg.id, nextActive, user.email);
      onPackagesChange(
        packages.map((p) =>
          p.id === pkg.id ? { ...p, isActive: nextActive, updatedAt, updatedBy: user.email! } : p
        )
      );
      showToast(nextActive ? 'Package activated' : 'Package hidden', 'success', pkg.title || pkg.id);
    } catch (err) {
      showToast('Status update failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleStepOrder = async (pkg: PackageItem, delta: number) => {
    if (!user?.email) return;
    const nextOrder = Math.max(1, pkg.displayOrder + delta);
    if (nextOrder === pkg.displayOrder) return;
    setBusyId(pkg.id);
    try {
      const updatedAt = await updatePackageDisplayOrder(pkg.id, nextOrder, user.email);
      onPackagesChange(
        packages.map((p) =>
          p.id === pkg.id ? { ...p, displayOrder: nextOrder, updatedAt, updatedBy: user.email! } : p
        )
      );
    } catch (err) {
      showToast('Order update failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingPkg) return;
    setBusyId(deletingPkg.id);
    try {
      await deletePackageItem(deletingPkg.id);
      onPackagesChange(packages.filter((p) => p.id !== deletingPkg.id));
      showToast('Package deleted', 'success', deletingPkg.title || deletingPkg.id);
      setDeletingPkg(null);
    } catch (err) {
      showToast('Delete failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied`, 'success', text);
    } catch {
      showToast('Copy failed', 'error');
    }
  };

  /* ============================================================
   * Payment Config & Backup Folder Handlers
   * ============================================================ */
  const handleAddPaymentMethod = () => {
    const nextMethod: PaymentAccountMethod = {
      id: `method_${Date.now().toString(36)}`,
      provider: 'Nagad',
      accountType: 'Personal',
      number: '',
      note: 'Send Money',
    };
    setPayForm((prev) => ({
      ...prev,
      paymentMethods: [...prev.paymentMethods, nextMethod],
    }));
  };

  const handleUpdatePaymentMethod = (id: string, patch: Partial<PaymentAccountMethod>) => {
    setPayForm((prev) => {
      const nextMethods = prev.paymentMethods.map((m) => (m.id === id ? { ...m, ...patch } : m));
      return {
        ...prev,
        paymentMethods: nextMethods,
        primaryNumber: nextMethods[0]?.number || prev.primaryNumber,
      };
    });
  };

  const handleRemovePaymentMethod = (id: string) => {
    setPayForm((prev) => {
      const nextMethods = prev.paymentMethods.filter((m) => m.id !== id);
      return {
        ...prev,
        paymentMethods: nextMethods,
        primaryNumber: nextMethods[0]?.number || '',
      };
    });
  };

  const handleQrFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressQrImageFile(file);
      setPayForm((prev) => ({ ...prev, qrCodeImageUrl: compressed }));
      showToast('QR code image loaded', 'success', 'Click Save Payment Settings to publish.');
    } catch (err) {
      showToast('QR image failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      e.target.value = '';
    }
  };

  const handleSavePaymentConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email) return;

    if (
      payForm.qrCodeImageUrl.trim() &&
      !payForm.qrCodeImageUrl.trim().startsWith('data:image/') &&
      !isSafeHttpUrl(payForm.qrCodeImageUrl)
    ) {
      showToast('Invalid QR image URL', 'error', 'Use an HTTPS / Drive URL or upload an image file.');
      return;
    }

    if (payForm.memorizerBackupFolderUrl.trim() && !isSafeHttpUrl(payForm.memorizerBackupFolderUrl)) {
      showToast('Invalid Drive backup folder URL', 'error', 'Must start with https://');
      return;
    }

    setSavingPay(true);
    try {
      const saved = await savePaymentConfig(payForm, user.email);
      setPayForm(saved);
      onPaymentConfigChange(saved);
      showToast('Payment & backup settings saved', 'success', 'appConfig/payment updated');
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingPay(false);
    }
  };

  const handleTestBackupFolder = async () => {
    const folderUrl = payForm.memorizerBackupFolderUrl.trim();
    if (!folderUrl) {
      showToast('Enter backup folder URL first', 'error');
      return;
    }
    setTestingBackup(true);
    setBackupTestResult(null);
    try {
      const res = await testBackupFolderScan(folderUrl, driveAccessToken);
      setBackupTestResult(res);
      showToast(
        'Backup folder scanned',
        'success',
        `${res.filesCount} file(s) · ${res.totalRecords} TrxID record(s) found`
      );
    } catch (err) {
      showToast('Scan failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setTestingBackup(false);
    }
  };

  const handleDownloadSampleExcel = () => {
    const rows = [
      {
        transactionId: 'BKA9X23KLM1',
        amount: 499,
        method: 'bKash',
        sender: '017XXXXXXXX',
        gmail: '',
        status: 'verified',
        date: '2026-12-04',
      },
      {
        transactionId: 'NGD4P88RTQ9',
        amount: 999,
        method: 'Nagad',
        sender: '018XXXXXXXX',
        gmail: '',
        status: 'verified',
        date: '2026-12-04',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'transactions');
    XLSX.writeFile(wb, 'transactions_backup_template.xlsx');
  };

  const handleDownloadSampleJson = () => {
    const sample = {
      transactions: [
        {
          transactionId: 'BKA9X23KLM1',
          amount: 499,
          method: 'bKash',
          sender: '017XXXXXXXX',
          gmail: '',
          status: 'verified',
          date: '2026-12-04',
        },
        {
          transactionId: 'NGD4P88RTQ9',
          amount: 999,
          method: 'Nagad',
          sender: '018XXXXXXXX',
          gmail: '',
          status: 'verified',
          date: '2026-12-04',
        },
      ],
    };
    const blob = new Blob([JSON.stringify(sample, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'transactions.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleApprovePendingEnrollment = async (rec: PackageEnrollmentRecord) => {
    if (!user?.email) return;
    const pkg = packages.find((p) => p.id === rec.packageId);
    if (!pkg) {
      showToast(
        'Package definition not found',
        'error',
        `Package "${rec.packageId}" may have been deleted.`
      );
      return;
    }

    setProcessingEnrollmentId(rec.id);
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
        examCourses,
      });
      setEnrollments((prev) =>
        [approved, ...prev.filter((r) => r.id !== approved.id)].sort(
          (a, b) => b.enrolledAt - a.enrolledAt
        )
      );
      showToast(
        'Enrollment Approved!',
        'success',
        `${approved.packageTitle} unlocked for ${approved.userEmail}`
      );
    } catch (err) {
      showToast('Approval failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setProcessingEnrollmentId(null);
    }
  };

  const handleRejectPendingEnrollment = async (rec: PackageEnrollmentRecord) => {
    if (!user?.email) return;
    setProcessingEnrollmentId(rec.id);
    try {
      await rejectPackageEnrollmentAdmin(rec, user.email);
      setEnrollments((prev) =>
        prev.map((r) => (r.id === rec.id ? { ...r, status: 'rejected', isActive: false } : r))
      );
      showToast('Request Rejected', 'success', `${rec.userEmail} · ${rec.transactionId}`);
    } catch (err) {
      showToast('Reject failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setProcessingEnrollmentId(null);
    }
  };

  const handleManualGrantSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email) return;
    const trimmedEmail = grantEmail.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      showToast('Enter a valid student Gmail', 'error');
      return;
    }
    const pkg = packages.find((p) => p.id === grantPackageId);
    if (!pkg) {
      showToast('Select a package first', 'error');
      return;
    }

    setGrantBusy(true);
    try {
      const granted = await approveOrGrantPackageEnrollment({
        pkg,
        userEmail: trimmedEmail,
        adminEmail: user.email,
        transactionId: grantTrxId.trim() || undefined,
        paymentMethod: 'Admin Manual Grant',
        note: grantNote.trim() || undefined,
        contentCatalog,
        examControls,
        examCourses,
      });
      setEnrollments((prev) =>
        [granted, ...prev.filter((r) => r.id !== granted.id)].sort(
          (a, b) => b.enrolledAt - a.enrolledAt
        )
      );
      setGrantEmail('');
      setGrantTrxId('');
      setGrantNote('');
      showToast(
        'Package Granted by Gmail!',
        'success',
        `${pkg.title} → ${granted.userEmailLower}`
      );
    } catch (err) {
      showToast('Manual grant failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setGrantBusy(false);
    }
  };

  const handleConfirmRevokeEnrollment = async () => {
    if (!revokingRecord) return;
    setRevokingBusy(true);
    try {
      await revokePackageEnrollmentAdmin(revokingRecord);
      setEnrollments((prev) =>
        prev.map((r) =>
          r.id === revokingRecord.id ? { ...r, status: 'revoked', isActive: false } : r
        )
      );
      showToast(
        'Enrollment revoked & entitlement synced',
        'success',
        revokingRecord.userEmail
      );
      setRevokingRecord(null);
    } catch (err) {
      showToast('Revoke failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setRevokingBusy(false);
    }
  };

  const resolvedFormImage = resolvePreviewImageUrl(form.imageUrl);
  const resolvedConfigQr = resolvePreviewImageUrl(payForm.qrCodeImageUrl);
  const safeAccent = /^#[0-9a-fA-F]{6}$/.test(form.accentColorHex.trim())
    ? form.accentColorHex.trim()
    : '#4F46E5';

  const comboFilterQuery = comboSearch.trim().toLowerCase();
  const filteredComboCourses = availableCourses.filter(
    (c) =>
      !comboFilterQuery ||
      c.title.toLowerCase().includes(comboFilterQuery) ||
      c.category.toLowerCase().includes(comboFilterQuery)
  );
  const filteredComboQbs = availableQbs.filter(
    (q) =>
      !comboFilterQuery ||
      q.title.toLowerCase().includes(comboFilterQuery) ||
      q.category.toLowerCase().includes(comboFilterQuery)
  );
  const filteredComboPosters = availablePosters.filter(
    (p) =>
      !comboFilterQuery ||
      p.title.toLowerCase().includes(comboFilterQuery) ||
      (p.groupName || '').toLowerCase().includes(comboFilterQuery) ||
      p.category.toLowerCase().includes(comboFilterQuery)
  );
  const filteredComboExamCourses = examCourses.filter((ec) => {
    if (!comboFilterQuery) return true;
    const childExams = examsByCourseId.get(ec.courseId) ?? [];
    return (
      ec.title.toLowerCase().includes(comboFilterQuery) ||
      childExams.some((ex) => ex.title.toLowerCase().includes(comboFilterQuery))
    );
  });

  return (
    <div className="space-y-3.5">
      {/* Compact Header & Colorized Sub-Tabs */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200/85 bg-white px-4 py-3.5 dark:border-slate-800 dark:bg-[#11141B]">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${SECTION_THEME.packages.iconChip}`}>
              <Package className="h-4 w-4" />
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Packages &amp; Checkout
              </h2>
              <span className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                {counts.active} active · {counts.hidden} hidden
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenStorefront()}
              data-tip="Student Storefront"
              data-tip-pos="bottom"
              aria-label="Open Student Storefront"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${SECTION_THEME.packages.softBtn}`}
            >
              <Store className="h-3.5 w-3.5" />
            </button>

            {activeTab === 'packages' && (
              <button
                type="button"
                onClick={openCreateModal}
                data-tip="New Package"
                data-tip-pos="bottom"
                aria-label="Create New Package"
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${SECTION_THEME.packages.solidBtn}`}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Colorized Sub-navigation Tabs */}
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 self-start dark:bg-slate-900">
          {(
            [
              {
                id: 'packages',
                label: `Packages (${counts.all})`,
                icon: Package,
                activeCls: 'bg-blue-600 text-white shadow-xs',
                iconCls: 'text-blue-600 dark:text-blue-400',
              },
              {
                id: 'payment',
                label: 'Payment & Backup Drive',
                icon: CreditCard,
                activeCls: 'bg-emerald-600 text-white shadow-xs',
                iconCls: 'text-emerald-600 dark:text-emerald-400',
              },
              {
                id: 'enrollments',
                label: 'Approvals & Enrollments',
                icon: Users,
                badge: pendingEnrollments.length,
                activeCls: 'bg-amber-500 text-white shadow-xs',
                iconCls: 'text-amber-600 dark:text-amber-400',
              },
              {
                id: 'setup',
                label: 'Rules & App Sync',
                icon: ShieldCheck,
                activeCls: 'bg-violet-600 text-white shadow-xs',
                iconCls: 'text-violet-600 dark:text-violet-400',
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            const badgeCount = 'badge' in tab ? tab.badge : 0;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? tab.activeCls
                    : 'text-slate-600 hover:bg-white/60 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-white' : tab.iconCls}`} />
                {tab.label}
                {badgeCount > 0 && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                      active ? 'bg-white/25 text-white' : 'bg-amber-500 text-white'
                    }`}
                  >
                    {badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* ============================================================
          TAB 1: PACKAGES LIST
         ============================================================ */}
      {activeTab === 'packages' && (
        <>
          {!loading &&
            !sortedPackages.some((p) => p.isActive && isFreePackagePrice(p.priceText)) && (
              <div className="flex items-center justify-between gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 dark:border-emerald-900/50 dark:bg-emerald-950/30">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-emerald-950 dark:text-emerald-100">
                    Free Starter Package Missing
                  </p>
                  <p className="text-[11px] text-emerald-800 dark:text-emerald-300">
                    নতুন ইউজাররা যেন ফ্রি কোর্স/QB/এক্সাম শুরু করতে পারে সেজন্য অন্তত ১টি ফ্রি প্যাকেজ Active রাখুন।
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openCreateFreeStarterModal}
                  data-tip="Create Free Starter Package"
                  aria-label="Create Free Starter Package"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

          {!loading &&
            (() => {
              const incompleteFreePkg = sortedPackages.find(
                (p) =>
                  p.isActive &&
                  isFreePackagePrice(p.priceText) &&
                  p.includedCourseIds.length +
                    p.includedQbIds.length +
                    (p.includedPosterIds?.length ?? 0) +
                    p.includedExamCourseIds.length +
                    p.includedExamIds.length ===
                    0
              );
              if (!incompleteFreePkg) return null;
              return (
                <div className="flex items-center justify-between gap-2.5 rounded-lg border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 dark:border-amber-900/60 dark:bg-amber-950/30">
                  <div className="flex min-w-0 items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-amber-950 dark:text-amber-100">
                        Free Package &ldquo;{incompleteFreePkg.title || incompleteFreePkg.id}&rdquo; has 0 linked courses
                      </p>
                      <p className="text-[11px] text-amber-800 dark:text-amber-300">
                        এই ফ্রি প্যাকেজে কোনো Course, Question Bank বা Exam সিলেক্ট করা হয়নি—অন্তত ১টি কোর্স সিলেক্ট করুন।
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditModal(incompleteFreePkg)}
                    data-tip="Link Courses Now"
                    aria-label="Link Courses Now"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-amber-600 text-white hover:bg-amber-700"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })()}
          {!loading &&
            (() => {
              const missingPricePkg = sortedPackages.find((p) => !p.priceText.trim());
              if (!missingPricePkg) return null;
              return (
                <div className="flex items-center justify-between gap-2.5 rounded-lg border border-red-200 bg-red-50/80 px-3.5 py-2.5 dark:border-red-900/60 dark:bg-red-950/30">
                  <div className="flex min-w-0 items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-red-950 dark:text-red-100">
                        Price missing on &ldquo;{missingPricePkg.title || missingPricePkg.id}&rdquo;
                      </p>
                      <p className="text-[11px] text-red-800 dark:text-red-300">
                        খালি price রাখা যাবে না—৳499 বা Free সেট করুন।
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditModal(missingPricePkg)}
                    data-tip="Set Price Now"
                    aria-label="Set Price Now"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-red-600 text-white hover:bg-red-700"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })()}

          <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200/85 bg-white p-3 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800 dark:bg-[#11141B]">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:flex-1">
              <div className="relative flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search packages, courses, badges..."
                  className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>

              <select
                value={modeFilter}
                onChange={(e) => setModeFilter(e.target.value as ModeFilter)}
                aria-label="Filter by banner mode"
                className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="all">All Banner Modes</option>
                <option value="template">Template Card</option>
                <option value="image">Image Banner</option>
              </select>
            </div>

            <div className="flex items-center gap-1 self-start rounded-xl bg-slate-100 p-1 lg:self-auto dark:bg-slate-900">
              {(
                [
                  { id: 'all', label: `All (${counts.all})`, activeCls: 'bg-blue-600 text-white shadow-xs' },
                  { id: 'active', label: `Active (${counts.active})`, activeCls: 'bg-emerald-600 text-white shadow-xs' },
                  { id: 'hidden', label: `Hidden (${counts.hidden})`, activeCls: 'bg-slate-700 text-white shadow-xs' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`h-7 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    statusFilter === tab.id
                      ? tab.activeCls
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className={EXCEL_TABLE_WRAPPER}>
            {loading ? (
              <div className="space-y-2 p-3.5">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-10 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800"
                  />
                ))}
              </div>
            ) : filteredPackages.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2.5 p-10 text-center">
                <Package className="h-7 w-7 text-zinc-300 dark:text-zinc-600" />
                <div className="space-y-1">
                  <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    No packages found
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Create a package and select Courses, Question Banks, and Exams from your Drive folders.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openCreateModal}
                  data-tip="Create First Package"
                  aria-label="Create First Package"
                  className="mt-1 inline-flex h-8 w-8 items-center justify-center rounded-md bg-indigo-600 text-white hover:bg-indigo-700"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className={EXCEL_TABLE}>
                  <thead>
                    <tr className={EXCEL_THEAD_ROW}>
                      <th className={EXCEL_TH_INDEX}>Order</th>
                      <th className={EXCEL_TH}>Package &amp; Mode</th>
                      <th className={EXCEL_TH}>Drive Combination / Action</th>
                      <th className={EXCEL_TH}>Price</th>
                      <th className={EXCEL_TH}>Status</th>
                      <th className={EXCEL_TH}>Updated</th>
                      <th className={`${EXCEL_TH} text-right`}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className={EXCEL_TBODY}>
                    {filteredPackages.map((pkg) => {
                      const isBusy = busyId === pkg.id;
                      const imgPreview = resolvePreviewImageUrl(pkg.imageUrl);
                      const courseCount = pkg.includedCourseIds.length;
                      const qbCount = pkg.includedQbIds.length;
                      const posterCount = pkg.includedPosterIds?.length ?? 0;
                      const examCount = computeAccurateExamCount(pkg);
                      const enrollUrl = buildWebsiteEnrollUrl(pkg.id);

                      return (
                        <tr key={pkg.id} className={EXCEL_TR}>
                          <td className={`${EXCEL_TD_INDEX} whitespace-nowrap`}>
                            <div className="inline-flex items-center gap-1">
                              <span className="min-w-[1.25rem] text-center text-xs font-semibold tabular-nums">
                                {pkg.displayOrder}
                              </span>
                              <div className="flex flex-col">
                                <button
                                  type="button"
                                  disabled={isBusy || pkg.displayOrder <= 1}
                                  onClick={() => handleStepOrder(pkg, -1)}
                                  className="rounded p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-800 disabled:opacity-30 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                                  data-tip="Move Up"
                                  aria-label={`Move ${pkg.title || pkg.id} up`}
                                >
                                  <ArrowUp className="h-2.5 w-2.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleStepOrder(pkg, 1)}
                                  className="rounded p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-800 disabled:opacity-30 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                                  data-tip="Move Down"
                                  aria-label={`Move ${pkg.title || pkg.id} down`}
                                >
                                  <ArrowDown className="h-2.5 w-2.5" />
                                </button>
                              </div>
                            </div>
                          </td>

                          <td className={EXCEL_TD}>
                            <div className="flex items-center gap-2.5">
                              {pkg.bannerMode === 'image' && imgPreview ? (
                                <img
                                  src={imgPreview}
                                  alt={pkg.title || pkg.id}
                                  referrerPolicy="no-referrer"
                                  className="h-9 w-14 shrink-0 rounded border border-zinc-200 bg-zinc-100 object-cover dark:border-zinc-700 dark:bg-zinc-800"
                                />
                              ) : (
                                <div
                                  className="flex h-9 w-11 shrink-0 items-center justify-center rounded border border-zinc-200/70 text-white dark:border-zinc-700"
                                  style={{ backgroundColor: pkg.accentColorHex || '#4F46E5' }}
                                >
                                  {pkg.bannerMode === 'image' ? (
                                    <ImageIcon className="h-4 w-4" />
                                  ) : (
                                    <Sparkles className="h-4 w-4" />
                                  )}
                                </div>
                              )}

                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(pkg)}
                                    className="truncate font-medium text-zinc-900 hover:text-indigo-600 dark:text-zinc-100 dark:hover:text-indigo-400"
                                  >
                                    {pkg.title || (pkg.bannerMode === 'image' ? 'Image Banner' : pkg.id)}
                                  </button>
                                  {pkg.badgeText && (
                                    <span className="shrink-0 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                                      · {pkg.badgeText}
                                    </span>
                                  )}
                                </div>
                                <p className="truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                                  {pkg.bannerMode === 'image' ? 'Image mode' : 'Template mode'} · {pkg.id}
                                </p>
                              </div>
                            </div>
                          </td>

                          <td className={EXCEL_TD}>
                            {isFreePackagePrice(pkg.priceText) &&
                            courseCount + qbCount + posterCount + examCount === 0 ? (
                              <p className="max-w-[290px] truncate text-xs font-medium text-amber-700 dark:text-amber-300">
                                0 items linked — select Courses/QB/Posters/Exams
                              </p>
                            ) : (
                              <p className="max-w-[290px] truncate text-xs text-zinc-800 dark:text-zinc-200">
                                {courseCount + qbCount + posterCount + examCount > 0
                                  ? `${courseCount} Courses · ${qbCount} QB${posterCount > 0 ? ` · ${posterCount} Posters` : ''} · ${examCount} Exams`
                                  : pkg.features.join(' · ') || 'No items linked yet'}
                              </p>
                            )}
                            <p className="mt-0.5 max-w-[290px] truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                              {pkg.actionUrl
                                ? pkg.actionUrl
                                : isFreePackagePrice(pkg.priceText)
                                  ? `Direct In-App Free Access · Route: ${pkg.targetRoute}`
                                  : `Route: ${pkg.targetRoute}`}
                            </p>
                          </td>

                          <td className={`${EXCEL_TD} whitespace-nowrap`}>
                            <div className="text-xs font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                              {formatPreviewPrice(pkg.priceText) || '—'}
                            </div>
                            {pkg.originalPriceText && (
                              <div className="text-[10px] text-zinc-400 line-through tabular-nums dark:text-zinc-500">
                                {formatPreviewPrice(pkg.originalPriceText)}
                              </div>
                            )}
                          </td>

                          <td className={`${EXCEL_TD} whitespace-nowrap`}>
                            <StatusBadge
                              tone={pkg.isActive ? 'published' : 'archive'}
                              label={pkg.isActive ? 'Active' : 'Hidden'}
                            />
                          </td>

                          <td
                            className={`${EXCEL_TD} text-[11px] text-zinc-500 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                          >
                            {formatRelativeTime(pkg.updatedAt)}
                          </td>

                          <td className={EXCEL_TD}>
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => onOpenStorefront(pkg.id)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950"
                                data-tip="Open Checkout"
                                aria-label={`Open checkout for ${pkg.title || pkg.id}`}
                              >
                                <Store className="h-3.5 w-3.5" />
                              </button>

                              <button
                                type="button"
                                onClick={() => handleCopyText(enrollUrl, 'Enroll checkout link')}
                                className="inline-flex h-7 w-7 items-center justify-center rounded text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                                data-tip="Copy Enroll URL"
                                aria-label={`Copy enroll URL for ${pkg.id}`}
                              >
                                <Link2 className="h-3.5 w-3.5" />
                              </button>

                              <button
                                type="button"
                                onClick={() => setQuickPreviewPkg(pkg)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                                data-tip="Preview Card"
                                aria-label={`Preview ${pkg.id}`}
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleToggleActive(pkg)}
                                data-tip={pkg.isActive ? 'Hide Package' : 'Show Package'}
                                aria-label={pkg.isActive ? `Hide ${pkg.title || pkg.id}` : `Show ${pkg.title || pkg.id}`}
                                className={`inline-flex h-7 w-7 items-center justify-center rounded border transition-colors ${
                                  pkg.isActive
                                    ? 'border-zinc-200 bg-white text-zinc-700 hover:bg-amber-50 hover:text-amber-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-amber-950/40 dark:hover:text-amber-300'
                                    : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950'
                                }`}
                              >
                                {pkg.isActive ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              </button>

                              <button
                                type="button"
                                onClick={() => handleDuplicate(pkg)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                                data-tip="Duplicate"
                                aria-label={`Duplicate ${pkg.id}`}
                              >
                                <Layers className="h-3.5 w-3.5" />
                              </button>

                              <button
                                type="button"
                                onClick={() => openEditModal(pkg)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                                data-tip="Edit"
                                aria-label={`Edit ${pkg.title || pkg.id}`}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setDeletingPkg(pkg)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:text-zinc-500 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                                data-tip="Delete"
                                aria-label={`Delete ${pkg.title || pkg.id}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* ============================================================
          TAB 2: PAYMENT & MEMORIZER BACKUP DRIVE SETTINGS
         ============================================================ */}
      {activeTab === 'payment' && (
        <form onSubmit={handleSavePaymentConfig} className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Column: Payment Numbers + Instructions + Backup Folder */}
          <div className="space-y-4 lg:col-span-7">
            <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
              <div className="flex items-center justify-between gap-2 border-b border-zinc-100 pb-3 dark:border-zinc-800">
                <div>
                  <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Payment Numbers (bKash / Nagad / Rocket)
                  </h3>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Students see these numbers on the Enroll checkout screen.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddPaymentMethod}
                  data-tip="Add Payment Number"
                  aria-label="Add payment number"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-3 space-y-2.5">
                {payForm.paymentMethods.map((method) => (
                  <div
                    key={method.id}
                    className="grid grid-cols-1 gap-2 rounded-md border border-zinc-200 bg-zinc-50/70 p-2.5 sm:grid-cols-12 dark:border-zinc-800 dark:bg-zinc-950/60"
                  >
                    <div className="sm:col-span-3">
                      <select
                        value={method.provider}
                        onChange={(e) =>
                          handleUpdatePaymentMethod(method.id, { provider: e.target.value })
                        }
                        className="h-8 w-full rounded border border-zinc-200 bg-white px-2 text-xs font-medium text-zinc-800 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      >
                        <option value="bKash">bKash</option>
                        <option value="Nagad">Nagad</option>
                        <option value="Rocket">Rocket</option>
                        <option value="Upay">Upay</option>
                        <option value="Bank">Bank</option>
                      </select>
                    </div>
                    <div className="sm:col-span-3">
                      <select
                        value={method.accountType}
                        onChange={(e) =>
                          handleUpdatePaymentMethod(method.id, { accountType: e.target.value })
                        }
                        className="h-8 w-full rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-800 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      >
                        <option value="Personal">Personal</option>
                        <option value="Merchant">Merchant</option>
                        <option value="Agent">Agent</option>
                      </select>
                    </div>
                    <div className="sm:col-span-5">
                      <input
                        type="text"
                        value={method.number}
                        onChange={(e) =>
                          handleUpdatePaymentMethod(method.id, { number: e.target.value })
                        }
                        placeholder="017XXXXXXXX"
                        className="h-8 w-full rounded border border-zinc-200 bg-white px-2.5 text-xs tabular-nums text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                    <div className="flex items-center justify-end sm:col-span-1">
                      <button
                        type="button"
                        disabled={payForm.paymentMethods.length <= 1}
                        onClick={() => handleRemovePaymentMethod(method.id)}
                        data-tip="Remove Number"
                        aria-label="Remove payment number"
                        className="inline-flex h-8 w-8 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30 dark:border-zinc-700 dark:bg-zinc-900"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="sm:col-span-12">
                      <input
                        type="text"
                        value={method.note || ''}
                        onChange={(e) =>
                          handleUpdatePaymentMethod(method.id, { note: e.target.value })
                        }
                        placeholder="Note (e.g., Send Money / Cash Out fee not required)"
                        className="h-7 w-full rounded border border-zinc-200 bg-white px-2 text-[11px] text-zinc-700 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-3">
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Checkout Payment Instructions
                </label>
                <textarea
                  rows={3}
                  value={payForm.paymentInstructions}
                  onChange={(e) =>
                    setPayForm((prev) => ({ ...prev, paymentInstructions: e.target.value }))
                  }
                  className="mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-2 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
            </section>

            {/* memorizer backup Drive Folder Verification Config */}
            <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
              <div className="flex items-center justify-between gap-2 border-b border-zinc-100 pb-3 dark:border-zinc-800">
                <div>
                  <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Backup Google Drive Folder
                  </h3>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Share as Viewer for Transaction ID files (.json, .xlsx, .csv, Sheet).
                  </p>
                </div>
                <button
                  type="button"
                  disabled={testingBackup}
                  onClick={handleTestBackupFolder}
                  data-tip="Test Backup Folder"
                  aria-label="Test Scan Backup Folder"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${testingBackup ? 'animate-spin' : ''}`} />
                </button>
              </div>

              <div className="mt-3 space-y-3">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    memorizer backup Folder URL (Google Drive) *
                  </label>
                  <input
                    type="url"
                    value={payForm.memorizerBackupFolderUrl}
                    onChange={(e) =>
                      setPayForm((prev) => ({
                        ...prev,
                        memorizerBackupFolderUrl: e.target.value,
                      }))
                    }
                    placeholder="https://drive.google.com/drive/folders/..."
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>

                {backupTestResult && (
                  <div className="rounded-md border border-emerald-200 bg-emerald-50/70 p-3 text-xs dark:border-emerald-900/60 dark:bg-emerald-950/30">
                    <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                      Found {backupTestResult.filesCount} file(s) · {backupTestResult.totalRecords} Transaction ID record(s)
                    </p>
                    <ul className="mt-1.5 space-y-1 text-[11px] text-emerald-800 dark:text-emerald-300">
                      {backupTestResult.files.map((f) => (
                        <li key={f.id} className="flex items-center justify-between gap-2">
                          <span className="truncate">{f.name}</span>
                          <span className="shrink-0 tabular-nums">
                            {f.error ? `Error: ${f.error}` : `${f.recordCount} rows`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                  <span className="text-[11px] text-zinc-600 dark:text-zinc-400">
                    Sample files for memorizer backup:
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleDownloadSampleExcel}
                      data-tip="Download transactions.xlsx"
                      aria-label="Download sample transactions.xlsx"
                      className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadSampleJson}
                      data-tip="Download transactions.json"
                      aria-label="Download sample transactions.json"
                      className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                    >
                      <FileCode2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Right Column: QR Code Setup & Save */}
          <div className="space-y-4 lg:col-span-5">
            <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
              <div className="flex items-center justify-between gap-2 border-b border-zinc-100 pb-3 dark:border-zinc-800">
                <div className="flex items-center gap-2">
                  <QrCode className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                  <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Payment QR Code
                  </h3>
                </div>
                {payForm.qrCodeImageUrl && (
                  <button
                    type="button"
                    onClick={() => setPayForm((prev) => ({ ...prev, qrCodeImageUrl: '' }))}
                    data-tip="Clear Custom QR"
                    aria-label="Clear Custom QR"
                    className="inline-flex h-7 w-7 items-center justify-center rounded text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    <Eraser className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="mt-3 space-y-3">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    QR Image URL (Google Drive / HTTPS)
                  </label>
                  <input
                    type="text"
                    value={
                      payForm.qrCodeImageUrl.startsWith('data:image/')
                        ? '[Uploaded QR Image Attached]'
                        : payForm.qrCodeImageUrl
                    }
                    onChange={(e) =>
                      setPayForm((prev) => ({ ...prev, qrCodeImageUrl: e.target.value }))
                    }
                    placeholder="https://drive.google.com/file/d/... or upload below"
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>

                <label className="flex h-9 cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-zinc-300 bg-zinc-50 px-3 text-xs font-medium text-zinc-700 transition-colors hover:border-indigo-400 hover:bg-indigo-50/40 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:border-indigo-600">
                  <Upload className="h-3.5 w-3.5" />
                  Upload bKash / Nagad QR Screenshot
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleQrFileUpload}
                    className="hidden"
                  />
                </label>

                <div className="flex flex-col items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 p-4 text-center dark:border-zinc-800 dark:bg-zinc-950">
                  {resolvedConfigQr ? (
                    <>
                      <img
                        src={resolvedConfigQr}
                        alt="Admin Payment QR Code"
                        referrerPolicy="no-referrer"
                        className="h-44 w-44 rounded-lg border border-zinc-200 bg-white object-contain p-1.5 dark:border-zinc-700"
                      />
                      <span className="mt-2 text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                        Custom QR Image Preview
                      </span>
                    </>
                  ) : autoQrDataUrl ? (
                    <>
                      <img
                        src={autoQrDataUrl}
                        alt="Auto-generated Payment Number QR"
                        className="h-44 w-44 rounded-lg border border-zinc-200 bg-white object-contain p-2 dark:border-zinc-700"
                      />
                      <span className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                        Auto-generated QR from primary number ({payForm.primaryNumber || payForm.paymentMethods[0]?.number})
                      </span>
                    </>
                  ) : (
                    <div className="flex h-40 flex-col items-center justify-center gap-1.5 text-zinc-400">
                      <QrCode className="h-8 w-8" />
                      <span className="text-xs">Add a payment number or upload QR image</span>
                    </div>
                  )}
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingPay}
                    data-tip={savingPay ? 'Saving...' : 'Save Payment Settings'}
                    aria-label="Save Payment & Backup Settings"
                    className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-4 text-xs font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-60"
                  >
                    <Save className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </section>
          </div>
        </form>
      )}

      {/* ============================================================
          TAB 3: PENDING APPROVALS, MANUAL GRANT & ENROLLMENTS
         ============================================================ */}
      {activeTab === 'enrollments' && (
        <div className="space-y-4">
          {/* Manual Grant by Gmail Form */}
          <form
            onSubmit={handleManualGrantSubmit}
            className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-3 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                <div>
                  <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Manual Grant by Student Gmail
                  </h3>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    সরাসরি যেকোনো স্টুডেন্টের Gmail-এ প্যাকেজ আনলক করুন।
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-12">
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Student Gmail *
                </label>
                <input
                  type="email"
                  required
                  value={grantEmail}
                  onChange={(e) => setGrantEmail(e.target.value)}
                  placeholder="student@gmail.com"
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  Select Package *
                </label>
                <select
                  value={grantPackageId}
                  onChange={(e) => setGrantPackageId(e.target.value)}
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                >
                  {sortedPackages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title || p.id} ({formatPreviewPrice(p.priceText) || 'No price'})
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                  TrxID (Optional)
                </label>
                <input
                  type="text"
                  value={grantTrxId}
                  onChange={(e) => setGrantTrxId(e.target.value)}
                  placeholder="AUTO_GRANT"
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs uppercase text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div className="sm:col-span-3 flex items-end gap-2">
                <div className="flex-1">
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Note (Optional)
                  </label>
                  <input
                    type="text"
                    value={grantNote}
                    onChange={(e) => setGrantNote(e.target.value)}
                    placeholder="Cash / FB Inbox..."
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
                <button
                  type="submit"
                  disabled={grantBusy || sortedPackages.length === 0}
                  data-tip={grantBusy ? 'Granting...' : 'Grant Access'}
                  aria-label="Grant Access"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-white shadow-xs hover:bg-amber-600 disabled:opacity-60"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </form>

          {/* Search & Refresh Bar */}
          <div className="flex flex-col gap-2.5 rounded-lg border border-zinc-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900">
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                type="search"
                value={enrollmentSearch}
                onChange={(e) => setEnrollmentSearch(e.target.value)}
                placeholder="Search student Gmail, TrxID, package..."
                className="h-8 w-full rounded-md border border-zinc-200 bg-zinc-50 pl-8 pr-3 text-xs text-zinc-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] text-zinc-500 tabular-nums dark:text-zinc-400">
                Pending: {pendingEnrollments.length} · Total: {enrollments.length}
              </span>
              <button
                type="button"
                onClick={loadEnrollments}
                disabled={enrollmentsLoading}
                data-tip="Refresh Enrollments"
                aria-label="Refresh Enrollments"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${enrollmentsLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* Pending Approvals Queue */}
          <div className={EXCEL_TABLE_WRAPPER}>
            <div className="flex items-center justify-between border-b border-amber-200/70 bg-amber-50/70 px-3.5 py-2 dark:border-amber-900/40 dark:bg-amber-950/25">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <h3 className="font-display text-xs font-semibold text-amber-950 dark:text-amber-100">
                  Pending Approval Queue ({filteredPendingEnrollments.length})
                </h3>
              </div>
              <span className="text-[11px] text-amber-800 dark:text-amber-300">
                Verify payment TrxID &amp; approve to unlock
              </span>
            </div>

            {enrollmentsLoading ? (
              <div className="space-y-2 p-4">
                {Array.from({ length: 2 }).map((_, i) => (
                  <div key={i} className="h-9 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
                ))}
              </div>
            ) : filteredPendingEnrollments.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
                No pending enrollment requests right now.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className={EXCEL_TABLE}>
                  <thead>
                    <tr className={EXCEL_THEAD_ROW}>
                      <th className={EXCEL_TH_INDEX}>#</th>
                      <th className={EXCEL_TH}>Student Gmail</th>
                      <th className={EXCEL_TH}>Package</th>
                      <th className={EXCEL_TH}>Transaction ID</th>
                      <th className={EXCEL_TH}>Method · Sender</th>
                      <th className={EXCEL_TH}>Submitted At</th>
                      <th className={`${EXCEL_TH} text-right`}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className={EXCEL_TBODY}>
                    {filteredPendingEnrollments.map((rec, idx) => {
                      const busyRow = processingEnrollmentId === rec.id;
                      return (
                        <tr key={rec.id} className={EXCEL_TR}>
                          <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                          <td className={EXCEL_TD}>
                            <p className="font-medium text-zinc-900 dark:text-zinc-100">
                              {rec.userName || 'Student'}
                            </p>
                            <p className="text-[11px] text-zinc-600 dark:text-zinc-300">
                              {rec.userEmail}
                            </p>
                          </td>
                          <td className={EXCEL_TD}>
                            <p className="font-medium text-zinc-900 dark:text-zinc-100">
                              {rec.packageTitle}
                            </p>
                            <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                              {rec.priceText || rec.packageId}
                            </p>
                          </td>
                          <td className={`${EXCEL_TD} text-xs font-semibold text-indigo-700 dark:text-indigo-300`}>
                            {rec.normalizedTransactionId || rec.transactionId}
                          </td>
                          <td className={`${EXCEL_TD} text-xs tabular-nums`}>
                            {rec.paymentMethod}
                            {rec.senderPhone ? ` · ${rec.senderPhone}` : ''}
                          </td>
                          <td className={`${EXCEL_TD} text-[11px] text-zinc-500 tabular-nums`}>
                            {formatDateTime(rec.enrolledAt)}
                          </td>
                          <td className={`${EXCEL_TD} text-right whitespace-nowrap`}>
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                disabled={busyRow}
                                onClick={() => handleApprovePendingEnrollment(rec)}
                                data-tip={busyRow ? 'Approving...' : 'Approve'}
                                aria-label={`Approve ${rec.userEmail}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={busyRow}
                                onClick={() => handleRejectPendingEnrollment(rec)}
                                data-tip="Reject"
                                aria-label={`Reject ${rec.userEmail}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 disabled:opacity-60 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Approved & Enrollment History */}
          <div className={EXCEL_TABLE_WRAPPER}>
            <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-50 px-3.5 py-2 dark:border-zinc-800 dark:bg-zinc-950">
              <h3 className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Approved &amp; Past Enrollments ({filteredHistoryEnrollments.length})
              </h3>
            </div>

            {enrollmentsLoading ? (
              <div className="space-y-2 p-4">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="h-9 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
                ))}
              </div>
            ) : filteredHistoryEnrollments.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
                No approved or past package enrollments recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className={EXCEL_TABLE}>
                  <thead>
                    <tr className={EXCEL_THEAD_ROW}>
                      <th className={EXCEL_TH_INDEX}>#</th>
                      <th className={EXCEL_TH}>Student Gmail</th>
                      <th className={EXCEL_TH}>Package</th>
                      <th className={EXCEL_TH}>Transaction ID</th>
                      <th className={EXCEL_TH}>Method · Info</th>
                      <th className={EXCEL_TH}>Status</th>
                      <th className={EXCEL_TH}>Enrolled At</th>
                      <th className={`${EXCEL_TH} text-right`}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className={EXCEL_TBODY}>
                    {filteredHistoryEnrollments.map((rec, idx) => {
                      const approved = isApprovedEnrollmentStatus(rec.status);
                      return (
                        <tr key={rec.id} className={EXCEL_TR}>
                          <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                          <td className={EXCEL_TD}>
                            <p className="font-medium text-zinc-900 dark:text-zinc-100">
                              {rec.userName || 'Student'}
                            </p>
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                              {rec.userEmail}
                            </p>
                          </td>
                          <td className={EXCEL_TD}>
                            <p className="font-medium text-zinc-900 dark:text-zinc-100">
                              {rec.packageTitle}
                            </p>
                            <p className="text-[10px] text-zinc-500 tabular-nums dark:text-zinc-400">
                              {rec.includedCourseIds.length}C · {rec.includedQbIds.length}QB
                              {(rec.includedPosterIds?.length ?? 0) > 0
                                ? ` · ${rec.includedPosterIds.length}P`
                                : ''}{' '}
                              · {rec.includedExamCourseIds.length + rec.includedExamIds.length}E
                            </p>
                          </td>
                          <td className={`${EXCEL_TD} text-xs font-semibold text-indigo-700 dark:text-indigo-300`}>
                            {rec.normalizedTransactionId || rec.transactionId}
                          </td>
                          <td className={`${EXCEL_TD} text-xs tabular-nums`}>
                            <span>{rec.paymentMethod}</span>
                            {rec.matchedAmount
                              ? ` · ৳${rec.matchedAmount}`
                              : rec.priceText
                                ? ` · ${rec.priceText}`
                                : ''}
                            {rec.note && (
                              <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                                {rec.note}
                              </p>
                            )}
                          </td>
                          <td className={EXCEL_TD}>
                            <StatusBadge
                              tone={approved ? 'published' : 'suspended'}
                              label={
                                approved
                                  ? 'Approved'
                                  : rec.status === 'rejected'
                                    ? 'Rejected'
                                    : 'Revoked'
                              }
                            />
                          </td>
                          <td className={`${EXCEL_TD} text-[11px] text-zinc-500 tabular-nums`}>
                            {formatDateTime(rec.enrolledAt)}
                          </td>
                          <td className={`${EXCEL_TD} text-right`}>
                            {approved && (
                              <button
                                type="button"
                                onClick={() => setRevokingRecord(rec)}
                                data-tip="Revoke Enrollment"
                                aria-label={`Revoke ${rec.userEmail}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                              >
                                <Ban className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================
          TAB 4: FIREBASE RULES & ANDROID APP SYNC GUIDE
         ============================================================ */}
      {activeTab === 'setup' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left: Updated Firestore Rules */}
          <section className="space-y-3 rounded-lg border border-zinc-200 bg-white p-4 lg:col-span-6 dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between gap-2 border-b border-zinc-100 pb-3 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Updated Firestore Security Rules
                  </h3>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Firebase Console &rarr; Firestore Database &rarr; Rules-এ পেস্ট করে Publish করুন।
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleCopyText(firestoreRulesRaw, 'Updated firestore.rules')}
                data-tip="Copy Firestore Rules"
                aria-label="Copy Firestore Rules"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-indigo-600 text-white hover:bg-indigo-700"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
              নতুন রুলসে isFreePackageDoc(packageId) যোগ করা হয়েছে—ফলে Free প্যাকেজের ক্ষেত্রে ইউজার সরাসরি মোবাইল অ্যাপ বা ওয়েবসাইট থেকে packageEntitlements ও enrolledPackages লিখতে পারবে।
            </div>

            <pre className="max-h-96 overflow-auto rounded-md border border-zinc-200 bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-100 dark:border-zinc-800">
              <code>{firestoreRulesRaw}</code>
            </pre>
          </section>

          {/* Right: Android App Integration Structure */}
          <section className="space-y-3 rounded-lg border border-zinc-200 bg-white p-4 lg:col-span-6 dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between gap-2 border-b border-zinc-100 pb-3 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                <div>
                  <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Android App Sync &amp; Free Access Code
                  </h3>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Memorizer Android অ্যাপ প্রজেক্টে এনটাইটেলমেন্ট সিঙ্ক ও ডাইরেক্ট ফ্রি আনলক যুক্ত করুন।
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleCopyText(ANDROID_SYNC_KOTLIN_SNIPPET, 'Android Kotlin snippet')}
                data-tip="Copy Kotlin Code"
                aria-label="Copy Android Kotlin Code"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>

            <ul className="space-y-1.5 text-[11px] text-zinc-700 dark:text-zinc-300">
              <li>
                • <span className="font-semibold">App Launch / Sync:</span>{' '}
                users/{'{uid}'}/sync/packageEntitlements থেকে unlockedCourseIds, unlockedCourseKeys, unlockedCourseDriveFileIds, unlockedQbIds, unlockedPosterIds, unlockedPosterDriveFileIds, এবং unlockedExamCourseIds পড়ে কোর্স/পোস্টার আনলক করুন।
              </li>
              <li>
                • <span className="font-semibold">Free Package Tap:</span> প্যাকেজের priceText &quot;Free&quot; হলে ব্রাউজারে না পাঠিয়ে অ্যাপ থেকেই সরাসরি এনরোলমেন্ট সেভ করুন।
              </li>
            </ul>

            <pre className="max-h-80 overflow-auto rounded-md border border-zinc-200 bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-100 dark:border-zinc-800">
              <code>{ANDROID_SYNC_KOTLIN_SNIPPET}</code>
            </pre>
          </section>
        </div>
      )}

      {/* ============================================================
          ADD / EDIT PACKAGE MODAL WITH DRIVE COURSE/QB/EXAM PICKER
         ============================================================ */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/55 p-3 sm:p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSave}
            className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3 dark:border-zinc-800">
              <div>
                <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {editingId ? `Edit Package (${editingId})` : 'Create Package & Course Combination'}
                </h3>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Select Courses, Question Banks, and Exams from your Drive folders for this bundle.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                data-tip="Close"
                aria-label="Close package dialog"
                className="rounded p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Split Body */}
            <div className="grid flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 lg:grid-cols-12">
              {/* Form Column */}
              <div className="space-y-4 lg:col-span-7">
                {/* Banner Mode Toggle */}
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Banner Display Mode (bannerMode)
                  </label>
                  <div className="mt-1 grid grid-cols-2 gap-1 rounded-md bg-zinc-100 p-1 dark:bg-zinc-950">
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, bannerMode: 'template' }))}
                      className={`flex h-8 items-center justify-center gap-1.5 rounded text-xs font-medium transition-colors ${
                        form.bannerMode === 'template'
                          ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                          : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                      }`}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Auto Template Card
                    </button>
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, bannerMode: 'image' }))}
                      className={`flex h-8 items-center justify-center gap-1.5 rounded text-xs font-medium transition-colors ${
                        form.bannerMode === 'image'
                          ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                          : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                      }`}
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      Image Banner
                    </button>
                  </div>
                </div>

                {form.bannerMode === 'image' && (
                  <div className="rounded-md border border-indigo-200/80 bg-indigo-50/40 p-3 dark:border-indigo-900/50 dark:bg-indigo-950/25">
                    <label className="block text-[11px] font-medium text-zinc-800 dark:text-zinc-200">
                      Banner Image URL (imageUrl) *
                    </label>
                    <input
                      type="url"
                      required
                      value={form.imageUrl}
                      onChange={(e) => {
                        setPreviewImageFailed(false);
                        setForm({ ...form, imageUrl: e.target.value });
                      }}
                      placeholder="https://... (Firebase Storage, CDN, or Google Drive share link)"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                )}

                {/* Identity, Order & Title */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Document ID (packageId)
                    </label>
                    <input
                      type="text"
                      value={form.id}
                      disabled={Boolean(editingId)}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setIdTouched(true);
                        setForm((prev) => ({
                          ...prev,
                          id: nextId,
                          actionUrl:
                            !editingId && !actionUrlTouched && !isFreePackagePrice(prev.priceText)
                              ? buildWebsiteEnrollUrl(nextId)
                              : prev.actionUrl,
                        }));
                      }}
                      placeholder="e.g. bcs_47_bundle"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:bg-white focus:outline-none disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Display Order
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={form.displayOrder}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          displayOrder: Math.max(1, Number(e.target.value) || 1),
                        })
                      }
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs tabular-nums text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Badge Text
                    </label>
                    <input
                      type="text"
                      value={form.badgeText}
                      onChange={(e) => setForm({ ...form, badgeText: e.target.value })}
                      placeholder="BEST VALUE / NEW"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Title {form.bannerMode === 'template' ? '*' : '(optional)'}
                    </label>
                    <input
                      type="text"
                      required={form.bannerMode === 'template'}
                      value={form.title}
                      onChange={(e) => {
                        const title = e.target.value;
                        const slug = slugifyPackageId(title);
                        setForm((prev) => ({
                          ...prev,
                          title,
                          id: !editingId && !idTouched ? slug : prev.id,
                          actionUrl:
                            !editingId &&
                            !idTouched &&
                            !actionUrlTouched &&
                            !isFreePackagePrice(prev.priceText)
                              ? buildWebsiteEnrollUrl(slug)
                              : prev.actionUrl,
                        }));
                      }}
                      placeholder="47th BCS Complete Bundle"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Subtitle
                    </label>
                    <input
                      type="text"
                      value={form.subtitle}
                      onChange={(e) => setForm({ ...form, subtitle: e.target.value })}
                      placeholder="Full Prep + Live Model Tests"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                </div>

                {/* DRIVE COURSE / QB / EXAM COMBINATION BUILDER */}
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        Drive Course / QB / Poster / Exam Combination
                      </p>
                      <p className="text-[10px] text-zinc-500 tabular-nums dark:text-zinc-400">
                        {form.includedCourseIds.length} Courses · {form.includedQbIds.length} QB ·{' '}
                        {form.includedPosterIds.length} Posters ·{' '}
                        {form.includedExamCourseIds.length} Exam Courses · {form.includedExamIds.length} Exams selected
                      </p>
                    </div>
                    {comboTab !== 'exam' && comboTab !== 'poster' && (
                      <button
                        type="button"
                        disabled={syncingDriveCombo === comboTab}
                        onClick={() => handleSyncDriveFolderForCombo(comboTab)}
                        data-tip="Sync Drive List"
                        aria-label="Sync Drive List"
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-700 hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                      >
                        <FolderSync
                          className={`h-3.5 w-3.5 ${syncingDriveCombo === comboTab ? 'animate-spin' : ''}`}
                        />
                      </button>
                    )}
                  </div>

                  {isFreePackagePrice(form.priceText) &&
                    form.includedCourseIds.length +
                      form.includedQbIds.length +
                      form.includedPosterIds.length +
                      form.includedExamCourseIds.length +
                      form.includedExamIds.length ===
                      0 && (
                      <div className="mt-2 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        <span>
                          ফ্রি প্যাকেজে এখনো কোনো Course, QB, Poster বা Exam সিলেক্ট করা হয়নি। নিচের লিস্ট থেকে কমপক্ষে ১টি আইটেম টিক দিয়ে সেভ না করলে অ্যাপে কিছু আনলক হবে না।
                        </span>
                      </div>
                    )}

                  {/* Combo Picker Sub-tabs + Search */}
                  <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-0.5 rounded-md bg-zinc-200/70 p-0.5 dark:bg-zinc-800">
                      {(
                        [
                          { id: 'course', label: `Courses (${availableCourses.length})`, icon: BookOpen },
                          { id: 'qb', label: `QB (${availableQbs.length})`, icon: HelpCircle },
                          { id: 'poster', label: `Posters (${availablePosters.length})`, icon: LayoutPanelTop },
                          { id: 'exam', label: `Exams (${examCourses.length})`, icon: CalendarClock },
                        ] as const
                      ).map((t) => {
                        const Icon = t.icon;
                        const active = comboTab === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setComboTab(t.id)}
                            className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                                : 'text-zinc-600 dark:text-zinc-400'
                            }`}
                          >
                            <Icon className="h-3 w-3" />
                            {t.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="relative sm:w-44">
                      <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-400" />
                      <input
                        type="search"
                        value={comboSearch}
                        onChange={(e) => setComboSearch(e.target.value)}
                        placeholder="Filter list..."
                        className="h-7 w-full rounded border border-zinc-200 bg-white pl-6 pr-2 text-[11px] text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                  </div>

                  {/* Checklist Box */}
                  <div className="mt-2 max-h-44 overflow-y-auto rounded-md border border-zinc-200 bg-white p-1.5 dark:border-zinc-800 dark:bg-zinc-900">
                    {comboTab === 'course' &&
                      (filteredComboCourses.length === 0 ? (
                        <p className="py-4 text-center text-[11px] text-zinc-500">
                          No Drive courses found. Click &ldquo;Sync Drive List&rdquo; above.
                        </p>
                      ) : (
                        <div className="space-y-0.5">
                          {filteredComboCourses.map((c) => {
                            const checked = form.includedCourseIds.includes(c.id);
                            return (
                              <label
                                key={c.id}
                                className={`flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-xs transition-colors ${
                                  checked
                                    ? 'bg-indigo-50/80 text-indigo-950 dark:bg-indigo-950/40 dark:text-indigo-200'
                                    : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/60'
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleCourseInBundle(c.id)}
                                    className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
                                  />
                                  <span className="truncate font-medium">{c.title}</span>
                                </div>
                                <span className="shrink-0 text-[10px] text-zinc-400">
                                  {c.category || 'Course'}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      ))}

                    {comboTab === 'qb' &&
                      (filteredComboQbs.length === 0 ? (
                        <p className="py-4 text-center text-[11px] text-zinc-500">
                          No Question Bank items found. Sync Drive list above.
                        </p>
                      ) : (
                        <div className="space-y-0.5">
                          {filteredComboQbs.map((qb) => {
                            const checked = form.includedQbIds.includes(qb.id);
                            return (
                              <label
                                key={qb.id}
                                className={`flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-xs transition-colors ${
                                  checked
                                    ? 'bg-indigo-50/80 text-indigo-950 dark:bg-indigo-950/40 dark:text-indigo-200'
                                    : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/60'
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleQbInBundle(qb.id)}
                                    className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
                                  />
                                  <span className="truncate font-medium">{qb.title}</span>
                                </div>
                                <span className="shrink-0 text-[10px] text-zinc-400">
                                  {qb.category || 'QB'}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      ))}

                    {comboTab === 'poster' &&
                      (filteredComboPosters.length === 0 ? (
                        <p className="py-4 text-center text-[11px] text-zinc-500">
                          No posters synced yet. Sync new poster files from the Posters tab first.
                        </p>
                      ) : (
                        <div className="space-y-0.5">
                          <p className="px-1 text-[10px] text-zinc-500 dark:text-zinc-400">
                            Sync new poster files from the Posters tab so full JSON &amp; hash are saved.
                          </p>
                          {filteredComboPosters.map((poster) => {
                            const checked = form.includedPosterIds.includes(poster.id);
                            return (
                              <label
                                key={poster.id}
                                className={`flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-xs transition-colors ${
                                  checked
                                    ? 'bg-fuchsia-50/80 text-fuchsia-950 dark:bg-fuchsia-950/40 dark:text-fuchsia-200'
                                    : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/60'
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => togglePosterInBundle(poster.id)}
                                    className="h-3.5 w-3.5 rounded border-zinc-300 text-fuchsia-600 focus:ring-fuchsia-500"
                                  />
                                  <span className="truncate font-medium">{poster.title}</span>
                                </div>
                                <span className="shrink-0 text-[10px] text-zinc-400">
                                  {poster.groupName || poster.category || 'Poster'}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      ))}

                    {comboTab === 'exam' &&
                      (filteredComboExamCourses.length === 0 ? (
                        <p className="py-4 text-center text-[11px] text-zinc-500">
                          No Exam Courses synced yet. Sync workbooks from the Exams tab first.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          <p className="px-1 text-[10px] text-zinc-500 dark:text-zinc-400">
                            Linking an Exam Course automatically includes all of its exams by default.
                          </p>
                          {filteredComboExamCourses.map((ec) => {
                            const childExams = examsByCourseId.get(ec.courseId) ?? [];
                            const selectedChildCount = childExams.filter((ex) =>
                              form.includedExamIds.includes(ex.examId)
                            ).length;
                            const allChildrenSelected =
                              childExams.length > 0 && selectedChildCount === childExams.length;
                            const someChildrenSelected =
                              selectedChildCount > 0 && selectedChildCount < childExams.length;
                            const isCourseLinked = form.includedExamCourseIds.includes(ec.courseId);
                            const courseChecked =
                              childExams.length > 0
                                ? allChildrenSelected || isCourseLinked
                                : isCourseLinked;
                            return (
                              <div
                                key={ec.courseId}
                                className="rounded border border-zinc-100 p-1.5 dark:border-zinc-800"
                              >
                                <label className="flex cursor-pointer items-center justify-between gap-2 rounded px-1.5 py-1 text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800/60">
                                  <div className="flex min-w-0 items-center gap-2">
                                    <input
                                      type="checkbox"
                                      ref={(el) => {
                                        if (el) el.indeterminate = someChildrenSelected && !isCourseLinked;
                                      }}
                                      checked={courseChecked}
                                      onChange={() => toggleExamCourseInBundle(ec.courseId)}
                                      className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
                                    />
                                    <span className="truncate font-semibold text-zinc-900 dark:text-zinc-100">
                                      {ec.title}
                                    </span>
                                  </div>
                                  <span className="shrink-0 text-[10px] text-zinc-400 tabular-nums">
                                    {isCourseLinked
                                      ? `All ${childExams.length} exams`
                                      : selectedChildCount > 0
                                        ? `${selectedChildCount}/${childExams.length} exams`
                                        : `${childExams.length} exams`}
                                  </span>
                                </label>

                                {childExams.length > 0 && (
                                  <div className="mt-1 space-y-0.5 pl-6">
                                    {childExams.map((ex) => {
                                      const exChecked = form.includedExamIds.includes(ex.examId);
                                      return (
                                        <label
                                          key={ex.examId}
                                          className="flex cursor-pointer items-center justify-between gap-2 rounded px-1.5 py-1 text-[11px] text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/50"
                                        >
                                          <div className="flex min-w-0 items-center gap-1.5">
                                            <input
                                              type="checkbox"
                                              checked={exChecked}
                                              onChange={() =>
                                                toggleSingleExamInBundle(ex, ec.courseId)
                                              }
                                              className="h-3 w-3 rounded border-zinc-300 text-indigo-600"
                                            />
                                            <span className="truncate">{ex.title}</span>
                                          </div>
                                          <span className="shrink-0 text-[10px] text-zinc-400">
                                            {ex.status}
                                          </span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ))}
                  </div>
                </div>

                {/* Pricing, Accent Color, CTA Label */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                        Price (priceText) *
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            priceText: 'Free',
                            originalPriceText: '',
                            badgeText: prev.badgeText === 'BEST VALUE' || !prev.badgeText ? 'FREE' : prev.badgeText,
                            ctaLabel:
                              !prev.ctaLabel || prev.ctaLabel === 'Enroll Now'
                                ? 'Free Access'
                                : prev.ctaLabel,
                            actionUrl: !actionUrlTouched ? '' : prev.actionUrl,
                          }))
                        }
                        data-tip="Set Free Price"
                        aria-label="Set Free Price"
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
                      >
                        <Tag className="h-3 w-3" />
                      </button>
                    </div>
                    <input
                      type="text"
                      required
                      value={form.priceText}
                      onChange={(e) => setForm({ ...form, priceText: e.target.value })}
                      placeholder="৳499 or Free"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs tabular-nums text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Original Price
                    </label>
                    <input
                      type="text"
                      value={form.originalPriceText}
                      onChange={(e) => setForm({ ...form, originalPriceText: e.target.value })}
                      placeholder="৳999"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs tabular-nums text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      CTA Button Label
                    </label>
                    <input
                      type="text"
                      value={form.ctaLabel}
                      onChange={(e) => setForm({ ...form, ctaLabel: e.target.value })}
                      placeholder="Enroll Now"
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Accent Color
                    </label>
                    <div className="mt-1 flex items-center gap-1.5">
                      <input
                        type="color"
                        value={safeAccent}
                        onChange={(e) => setForm({ ...form, accentColorHex: e.target.value })}
                        className="h-8 w-8 shrink-0 cursor-pointer rounded border border-zinc-200 bg-white p-0.5 dark:border-zinc-700 dark:bg-zinc-950"
                        aria-label="Pick accent color"
                      />
                      <input
                        type="text"
                        value={form.accentColorHex}
                        onChange={(e) => setForm({ ...form, accentColorHex: e.target.value })}
                        placeholder="#4F46E5"
                        className="h-8 w-full min-w-0 rounded-md border border-zinc-200 bg-white px-2 text-[11px] text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                    </div>
                  </div>
                </div>

                {/* Preset Color Swatches */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">Presets:</span>
                  {ACCENT_COLOR_PRESETS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, accentColorHex: hex }))}
                      className={`h-5 w-5 rounded border transition-transform hover:scale-110 ${
                        safeAccent.toUpperCase() === hex
                          ? 'ring-2 ring-indigo-500 ring-offset-1 dark:ring-offset-zinc-900'
                          : 'border-zinc-200 dark:border-zinc-700'
                      }`}
                      style={{ backgroundColor: hex }}
                      aria-label={`Select color ${hex}`}
                    />
                  ))}
                </div>

                {/* Features */}
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Highlight Tags &amp; Included Module Flags
                  </label>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {PACKAGE_FEATURE_OPTIONS.map((opt) => {
                      const checked = Boolean(form[opt.key]);
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => handleToggleStandardFeature(opt.key, opt.label)}
                          className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                            checked
                              ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-500/70 dark:bg-indigo-950/60 dark:text-indigo-300'
                              : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800'
                          }`}
                        >
                          <Check className={`h-3 w-3 ${checked ? 'opacity-100' : 'opacity-25'}`} />
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-2 flex gap-1.5">
                    <input
                      type="text"
                      value={customFeatureInput}
                      onChange={(e) => setCustomFeatureInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCustomFeature();
                        }
                      }}
                      placeholder="Add extra feature (e.g. PDF Notes, Mentorship)..."
                      className="h-7 flex-1 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomFeature}
                      data-tip="Add Feature"
                      aria-label="Add extra feature"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {form.features.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {form.features.map((feat) => (
                        <span
                          key={feat}
                          className="inline-flex items-center gap-1 rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] text-zinc-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300"
                        >
                          {feat}
                          <button
                            type="button"
                            onClick={() => handleRemoveFeatureTag(feat)}
                            data-tip="Remove Feature"
                            className="text-zinc-400 hover:text-red-500"
                            aria-label={`Remove ${feat}`}
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Detailed Description */}
                <div>
                  <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Description (shown in app detail dialog &amp; website checkout)
                  </label>
                  <textarea
                    rows={2}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    placeholder="Everything needed for 47th BCS preliminary + live weekly model tests..."
                    className="mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-2 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>

                {/* Website Enroll URL & Route */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                        {isFreePackagePrice(form.priceText)
                          ? 'Enroll Action URL (Optional — empty opens in-app)'
                          : 'Enroll Action URL (opens Website Checkout)'}
                      </label>
                      <div className="flex items-center gap-1">
                        {form.actionUrl.trim() && (
                          <button
                            type="button"
                            onClick={() => {
                              setActionUrlTouched(true);
                              setForm((prev) => ({ ...prev, actionUrl: '' }));
                            }}
                            data-tip="Clear URL"
                            aria-label="Clear Enroll URL"
                            className="inline-flex h-5 w-5 items-center justify-center rounded text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                          >
                            <Eraser className="h-3 w-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const targetId = form.id || slugifyPackageId(form.title || 'package');
                            setActionUrlTouched(true);
                            setForm((prev) => ({
                              ...prev,
                              actionUrl: buildWebsiteEnrollUrl(targetId),
                            }));
                          }}
                          data-tip="Use Website URL"
                          aria-label="Use Website Checkout URL"
                          className="inline-flex h-5 w-5 items-center justify-center rounded text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950/40"
                        >
                          <Link2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    <input
                      type="url"
                      value={form.actionUrl}
                      onChange={(e) => {
                        setActionUrlTouched(true);
                        setForm({ ...form, actionUrl: e.target.value });
                      }}
                      placeholder={
                        isFreePackagePrice(form.priceText)
                          ? 'Leave empty for direct in-app Free access'
                          : buildWebsiteEnrollUrl(form.id || 'package')
                      }
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                    {isFreePackagePrice(form.priceText) && (
                      <p className="mt-1 text-[10px] text-emerald-700 dark:text-emerald-400">
                        ফ্রি প্যাকেজে URL খালি রাখলে অ্যাপ সরাসরি ব্রাউজারে না পাঠিয়ে অ্যাপের ভেতরেই খুলবে।
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      Fallback In-App Route (targetRoute)
                    </label>
                    <select
                      value={form.targetRoute}
                      onChange={(e) =>
                        setForm({ ...form, targetRoute: e.target.value as PackageTargetRoute })
                      }
                      className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    >
                      {PACKAGE_ROUTE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 pt-1 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                    className="h-3.5 w-3.5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500 dark:border-zinc-700 dark:bg-zinc-950"
                  />
                  Active (visible in Android app &amp; Website Storefront)
                </label>
              </div>

              {/* Live Preview Column */}
              <div className="flex flex-col rounded-lg border border-zinc-200 bg-zinc-50 p-4 lg:col-span-5 dark:border-zinc-800 dark:bg-zinc-950">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    Live App Preview
                  </span>
                  <div className="flex items-center gap-0.5 rounded-md bg-zinc-200/70 p-0.5 dark:bg-zinc-800">
                    <button
                      type="button"
                      onClick={() => setPreviewTab('card')}
                      className={`h-6 rounded px-2 text-[11px] font-medium ${
                        previewTab === 'card'
                          ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                          : 'text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      Banner Card
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewTab('dialog')}
                      className={`h-6 rounded px-2 text-[11px] font-medium ${
                        previewTab === 'dialog'
                          ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                          : 'text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      Tap Dialog
                    </button>
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-center">
                  {previewTab === 'card' ? (
                    form.bannerMode === 'image' ? (
                      <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                        {resolvedFormImage && !previewImageFailed ? (
                          <img
                            src={resolvedFormImage}
                            alt={form.title || 'Package banner'}
                            referrerPolicy="no-referrer"
                            onError={() => setPreviewImageFailed(true)}
                            className="aspect-[16/9] w-full object-cover"
                          />
                        ) : (
                          <div className="flex aspect-[16/9] w-full flex-col items-center justify-center gap-1.5 bg-zinc-100 px-4 text-center dark:bg-zinc-800/80">
                            <ImageIcon className="h-6 w-6 text-zinc-400" />
                            <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                              {resolvedFormImage
                                ? 'Could not render image preview'
                                : 'Enter imageUrl to preview banner'}
                            </p>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div
                        className="relative overflow-hidden rounded-xl p-4 text-white shadow-sm"
                        style={{
                          background: `linear-gradient(135deg, ${safeAccent} 0%, ${safeAccent}dd 100%)`,
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            {form.badgeText && (
                              <span className="inline-block rounded bg-white/20 px-2 py-0.5 text-[10px] font-semibold tracking-wide uppercase">
                                {form.badgeText}
                              </span>
                            )}
                            <h4 className="mt-1.5 font-display text-base font-bold leading-snug">
                              {form.title || 'Package Title'}
                            </h4>
                            {form.subtitle && (
                              <p className="mt-0.5 text-xs text-white/85">{form.subtitle}</p>
                            )}
                          </div>
                          {(form.priceText || form.originalPriceText) && (
                            <div className="shrink-0 text-right">
                              {form.priceText && (
                                <div className="text-lg font-bold leading-none tabular-nums">
                                  {formatPreviewPrice(form.priceText)}
                                </div>
                              )}
                              {form.originalPriceText && (
                                <div className="mt-0.5 text-[11px] text-white/70 line-through tabular-nums">
                                  {formatPreviewPrice(form.originalPriceText)}
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {form.bundleItems.length > 0 && (
                          <p className="mt-2.5 text-[11px] text-white/90">
                            Includes:{' '}
                            {form.bundleItems
                              .slice(0, 4)
                              .map((b) => b.title)
                              .join(', ')}
                            {form.bundleItems.length > 4
                              ? ` +${form.bundleItems.length - 4} more`
                              : ''}
                          </p>
                        )}

                        {form.features.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap gap-1.5">
                            {form.features.map((feat) => (
                              <span
                                key={feat}
                                className="inline-flex items-center gap-1 rounded bg-white/15 px-2 py-0.5 text-[11px] font-medium"
                              >
                                <Check className="h-2.5 w-2.5" />
                                {feat}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="mt-3.5 flex items-center justify-between gap-2">
                          <span className="text-[10px] text-white/75 tabular-nums">
                            #{form.displayOrder} ·{' '}
                            {isFreePackagePrice(form.priceText) && !form.actionUrl.trim()
                              ? 'Direct In-App Free'
                              : 'Website Checkout'}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-zinc-900 shadow-xs">
                            {form.ctaLabel || 'Enroll Now'}
                            <ExternalLink className="h-3 w-3" />
                          </span>
                        </div>
                      </div>
                    )
                  ) : (
                    <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          {form.badgeText && (
                            <p
                              className="text-[10px] font-bold uppercase"
                              style={{ color: safeAccent }}
                            >
                              {form.badgeText}
                            </p>
                          )}
                          <h4 className="font-display text-sm font-bold text-zinc-900 dark:text-zinc-100">
                            {form.title || 'Package Details'}
                          </h4>
                          {form.subtitle && (
                            <p className="text-xs text-zinc-500 dark:text-zinc-400">
                              {form.subtitle}
                            </p>
                          )}
                        </div>
                        {form.priceText && (
                          <div className="text-right">
                            <span
                              className="text-base font-bold tabular-nums"
                              style={{ color: safeAccent }}
                            >
                              {formatPreviewPrice(form.priceText)}
                            </span>
                            {form.originalPriceText && (
                              <div className="text-[10px] text-zinc-400 line-through tabular-nums">
                                {formatPreviewPrice(form.originalPriceText)}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {form.description && (
                        <p className="mt-2.5 whitespace-pre-line text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                          {form.description}
                        </p>
                      )}

                      {form.bundleItems.length > 0 && (() => {
                        const visiblePreviewItems = form.bundleItems.filter(
                          (b) =>
                            b.type !== 'exam' ||
                            !b.parentCourseId ||
                            !form.includedExamCourseIds.includes(b.parentCourseId)
                        );
                        return (
                          <div className="mt-3 rounded-md border border-zinc-200 bg-zinc-50 p-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                            <p className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-200">
                              Included Drive Content ({visiblePreviewItems.length}):
                            </p>
                            <ul className="mt-1.5 max-h-28 space-y-1 overflow-y-auto">
                              {visiblePreviewItems.map((b) => (
                                <li
                                  key={`${b.type}:${b.id}`}
                                  className="flex items-center justify-between gap-2 text-[11px] text-zinc-700 dark:text-zinc-300"
                                >
                                  <span className="truncate">
                                    {b.title}
                                    {b.type === 'exam_course' && typeof b.examCount === 'number' && b.examCount > 0
                                      ? ` (${b.examCount} Exams)`
                                      : ''}
                                  </span>
                                  <span className="shrink-0 text-[10px] text-zinc-400 uppercase">
                                    {b.type === 'exam_course' ? 'Exam Course' : b.type}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        );
                      })()}

                      <div className="mt-4 flex justify-end">
                        <span
                          className="inline-flex h-8 items-center gap-1.5 rounded-md px-3.5 text-xs font-semibold text-white"
                          style={{ backgroundColor: safeAccent }}
                        >
                          {form.ctaLabel || 'Enroll Now'}
                          <ExternalLink className="h-3 w-3" />
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                <div className="mt-4 space-y-1 border-t border-zinc-200 pt-3 text-[10px] text-zinc-500 tabular-nums dark:border-zinc-800 dark:text-zinc-400">
                  <div className="truncate">
                    Enroll URL: {form.actionUrl.trim() || buildWebsiteEnrollUrl(form.id || 'package')}
                  </div>
                  <div>
                    Bundle: {form.includedCourseIds.length} Courses · {form.includedQbIds.length} QB ·{' '}
                    {form.includedPosterIds.length} Posters ·{' '}
                    {form.includedExamCourseIds.length} Exam Courses ({computeAccurateExamCount(form)} Exams)
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end gap-2 border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-8 rounded-md bg-indigo-600 px-3.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {saving ? 'Saving...' : editingId ? 'Update Package' : 'Save & Publish'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Preview Modal from Table */}
      {quickPreviewPkg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
              <span className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Package Preview · {quickPreviewPkg.id}
              </span>
              <button
                type="button"
                onClick={() => setQuickPreviewPkg(null)}
                data-tip="Close"
                aria-label="Close preview"
                className="rounded p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-4">
              {quickPreviewPkg.bannerMode === 'image' && quickPreviewPkg.imageUrl ? (
                <img
                  src={resolvePreviewImageUrl(quickPreviewPkg.imageUrl)}
                  alt={quickPreviewPkg.title || quickPreviewPkg.id}
                  referrerPolicy="no-referrer"
                  className="aspect-[16/9] w-full rounded-lg border border-zinc-200 object-cover dark:border-zinc-800"
                />
              ) : (
                <div
                  className="rounded-xl p-4 text-white"
                  style={{ backgroundColor: quickPreviewPkg.accentColorHex || '#4F46E5' }}
                >
                  {quickPreviewPkg.badgeText && (
                    <span className="inline-block rounded bg-white/20 px-2 py-0.5 text-[10px] font-semibold uppercase">
                      {quickPreviewPkg.badgeText}
                    </span>
                  )}
                  <h4 className="mt-1 font-display text-base font-bold">
                    {quickPreviewPkg.title || 'Package'}
                  </h4>
                  {quickPreviewPkg.subtitle && (
                    <p className="text-xs text-white/85">{quickPreviewPkg.subtitle}</p>
                  )}
                </div>
              )}

              {quickPreviewPkg.bundleItems.length > 0 && (() => {
                const visibleQuickItems = quickPreviewPkg.bundleItems.filter(
                  (b) =>
                    b.type !== 'exam' ||
                    !b.parentCourseId ||
                    !quickPreviewPkg.includedExamCourseIds.includes(b.parentCourseId)
                );
                return (
                  <div className="rounded-md border border-zinc-200 bg-zinc-50 p-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                    <p className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-200">
                      Drive Bundle Items ({visibleQuickItems.length})
                    </p>
                    <ul className="mt-1 max-h-32 space-y-1 overflow-y-auto text-xs text-zinc-700 dark:text-zinc-300">
                      {visibleQuickItems.map((b) => (
                        <li key={`${b.type}:${b.id}`} className="flex items-center justify-between gap-2">
                          <span className="truncate">
                            {b.title}
                            {b.type === 'exam_course' && typeof b.examCount === 'number' && b.examCount > 0
                              ? ` (${b.examCount} Exams)`
                              : ''}
                          </span>
                          <span className="shrink-0 text-[10px] text-zinc-400 uppercase">
                            {b.type === 'exam_course' ? 'Exam Course' : b.type}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })()}

              <div className="flex items-center justify-between border-t border-zinc-100 pt-2.5 text-[10px] text-zinc-500 tabular-nums dark:border-zinc-800 dark:text-zinc-400">
                <button
                  type="button"
                  onClick={() => {
                    const id = quickPreviewPkg.id;
                    setQuickPreviewPkg(null);
                    onOpenStorefront(id);
                  }}
                  data-tip="Open Student Checkout"
                  aria-label="Open Student Checkout"
                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-indigo-200 bg-indigo-50 text-indigo-600 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-400"
                >
                  <Store className="h-3.5 w-3.5" />
                </button>
                <span>Order #{quickPreviewPkg.displayOrder}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingPkg)}
        title="Delete Package?"
        description={`Delete "${deletingPkg?.title || deletingPkg?.id}" (/packages/${deletingPkg?.id}) from Firestore? It will immediately stop appearing in the Android app and storefront.`}
        confirmLabel="Delete Package"
        loading={Boolean(deletingPkg && busyId === deletingPkg.id)}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingPkg(null)}
      />

      <ConfirmDialog
        open={Boolean(revokingRecord)}
        title="Revoke Enrollment & Release TrxID?"
        description={`Revoke ${revokingRecord?.userEmail}'s enrollment in "${revokingRecord?.packageTitle}" and release Transaction ID ${revokingRecord?.normalizedTransactionId}?`}
        confirmLabel="Revoke & Release"
        loading={revokingBusy}
        onConfirm={handleConfirmRevokeEnrollment}
        onCancel={() => setRevokingRecord(null)}
      />
    </div>
  );
}
