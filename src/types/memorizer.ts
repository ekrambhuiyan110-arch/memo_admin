import type { Timestamp } from 'firebase/firestore';

export const PRIMARY_ADMIN_EMAIL = 'mohammad.001ekram@gmail.com';
export const ADMIN_EMAILS = [
  'mohammad.001ekram@gmail.com',
  'ekram.bhuiyan110@gmail.com',
] as const;

export type AuthMethod = 'google' | 'email' | 'phone' | 'guest';
export type UserRole = 'user' | 'admin';
export type ExamStatus = 'Running' | 'Archive' | 'Upcoming';

export type FirestoreDateValue = Timestamp | number | string | null | undefined;

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  phoneNumber: string;
  authMethod: AuthMethod;
  role: UserRole;
  isAdmin: boolean;
  isSuspended: boolean;
  dailyWordGoal: number;
  targetExam: string;
  bio: string;
  lastActiveAt: number;
  updatedAt?: FirestoreDateValue;
}

export interface ExamEnrollment {
  id: string;
  title: string;
  isEnrolled: boolean;
  updatedAt?: FirestoreDateValue;
}

export interface ExamAttempt {
  id: string;
  examId?: string;
  examCourseId?: string;
  examTitle: string;
  obtainedMarks: number;
  totalMarks: number;
  passed: boolean;
  isRunningAttempt: boolean;
  attemptedAt?: FirestoreDateValue;
}

export interface UserCourseProgress {
  id: string;
  title: string;
  createdAt?: FirestoreDateValue;
  updatedAt?: FirestoreDateValue;
}

export interface UserBookProgress {
  id: string;
  title: string;
  lastReadPage: number;
  totalPages: number;
  updatedAt?: FirestoreDateValue;
}

export type ContentCatalogType = 'course' | 'qb' | 'book' | 'article';
export type BookKind = 'ebook' | 'summary';

export interface ContentCatalogItem {
  id: string;
  type: ContentCatalogType;
  title: string;
  subtitle: string;
  category: string;
  sourceUrl: string;
  isPublished: boolean;
  isActive?: boolean;
  isDeleted?: boolean;
  driveFileId?: string;
  fileName?: string;
  sheetName?: string;
  courseKey?: string;
  bookKind?: BookKind;
  splitBySheet?: boolean;
  sortOrder: number;
  linkedBookIds?: string[];
  linkedBookTitles?: string[];
  updatedBy?: string;
  updatedAt?: FirestoreDateValue;
}

export interface CourseEnrolledUserStat {
  uid: string;
  displayName: string;
  email: string;
  enrolledAt: FirestoreDateValue;
  knowCount: number;
  totalWords: number;
  learningPercent: number;
}

export interface CourseAnalyticsResult {
  totalEnrolled: number;
  avgLearningPercent: number;
  totalWordsTracked: number;
  totalWordsKnown: number;
  users: CourseEnrolledUserStat[];
}

export interface BookReaderStat {
  uid: string;
  displayName: string;
  email: string;
  lastReadPage: number;
  totalPages: number;
  progressPercent: number;
  updatedAt: FirestoreDateValue;
}

export interface BookAnalyticsResult {
  totalReaders: number;
  avgProgressPercent: number;
  users: BookReaderStat[];
}

export interface QbPractitionerStat {
  uid: string;
  displayName: string;
  email: string;
  answeredCount: number;
  correctCount: number;
  accuracyPercent: number;
  updatedAt: FirestoreDateValue;
}

export interface QbAnalyticsResult {
  totalPracticedUsers: number;
  totalQuestionsAnswered: number;
  avgAccuracyPercent: number;
  users: QbPractitionerStat[];
}

export interface ExamEnrolledUserStat {
  uid: string;
  displayName: string;
  email: string;
  enrolledAt: FirestoreDateValue;
}

export interface ExamParticipantStat {
  uid: string;
  displayName: string;
  email: string;
  examId?: string;
  examTitle: string;
  subject?: string;
  obtainedMarks: number;
  totalMarks: number;
  scorePercent: number;
  passed: boolean;
  attemptedAt: FirestoreDateValue;
}

export interface ExamSubjectBreakdownStat {
  subject: string;
  examCount: number;
  attemptCount: number;
  totalObtainedMarks: number;
  totalPossibleMarks: number;
  avgScorePercent: number;
  passRatePercent: number;
  passedCount: number;
  correctCount?: number;
  wrongCount?: number;
  skippedCount?: number;
}

export interface ExamAnalyticsResult {
  enrolledCount: number;
  participatedCount: number;
  avgScorePercent: number;
  passRatePercent: number;
  enrolledUsers: ExamEnrolledUserStat[];
  participants: ExamParticipantStat[];
  subjectBreakdown: ExamSubjectBreakdownStat[];
  hasAttemptLevelSubjects: boolean;
}

export interface CourseTheme {
  accent: string;
  tint: string;
}

export interface ExamCourseSourceFile {
  driveFileId: string;
  sourceUrl: string;
  fileName?: string;
  modifiedTime?: string;
  contentHash?: string;
}

export interface ExamCourseDefaultSettings {
  runningDateMode?: 'same' | 'step';
  startDate?: string; // YYYY-MM-DD (base/start date)
  stepDays?: number; // >= 0 (days between consecutive exams in step mode)
  durationMode?: 'fixed' | 'perQuestion';
  durationMinutes?: number; // fixed minutes per exam
  minutesPerQuestion?: number; // 0.2..5 (default 0.5)
  marksPerQuestion?: number;
  negativeMark?: number;
}

export interface ExamCourseCatalogItem {
  courseId: string;
  excelCourseId?: string;
  title: string;
  subtitle: string;
  description: string;
  sourceUrl: string;
  driveFileId?: string;
  fileName?: string;
  sourceFiles?: ExamCourseSourceFile[];
  isPublished: boolean;
  isActive?: boolean;
  defaultEnrolled: boolean;
  examCount?: number;
  linkedBookIds?: string[];
  linkedBookTitles?: string[];
  examSettings?: ExamCourseDefaultSettings;
  theme?: CourseTheme;
  themeAccentHex?: string;
  revision?: number;
  contentHash?: string;
  sortOrder: number;
  updatedBy?: string;
  updatedAt?: FirestoreDateValue;
}

export type ExamWorkbookWarningKind =
  | 'invalid_answer'
  | 'missing_explanation'
  | 'duplicate_id'
  | 'date_inversion'
  | 'missing_course_id';

export interface ExamWorkbookValidationWarning {
  kind: ExamWorkbookWarningKind;
  examId: string;
  examTitle: string;
  sheetName?: string;
  fileName?: string;
  count: number;
  sampleQuestionIds: string[];
  message: string;
}

export interface ParsedExamQuestion {
  id: string;
  question: string;
  options: string[]; // 4 options when Opt5 is empty/missing; 5 options when Opt5 is populated
  ans: string;
  explanation: string;
  stem: string;
  subject?: string;
}

export interface ExamDefaultsConfig {
  durationMinutes: number;
  marksPerQuestion: number;
  negativeMark: number;
}

export const DEFAULT_EXAM_DEFAULTS: ExamDefaultsConfig = {
  durationMinutes: 30,
  marksPerQuestion: 1,
  negativeMark: 0.25,
};

export interface ExamControlItem {
  docId?: string; // Real Firestore document ID (runtime only, used for safe delete/update)
  examId: string;
  courseId: string;
  courseIds?: string[];
  title: string;
  subject: string;
  serialNumber: number;
  status: ExamStatus;
  storedStatus?: ExamStatus;
  manualArchive?: boolean; // True only when Admin explicitly archived the exam
  runningDate: string; // YYYY-MM-DD (active/effective date derived from runningDates)
  examDate: string; // YYYY-MM-DD (kept in sync with runningDate for compatibility)
  runningDates?: string[]; // Sorted unique YYYY-MM-DD dates supporting multiple/re-run schedules
  hasExplicitDate?: boolean; // True when Admin explicitly sets or clears examDate (honored by Android)
  excelRunningDate?: string; // Legacy field (Excel RunningDate is now ignored)
  adminScheduleOverride?: boolean; // Legacy override flag (all schedule/marking is now Admin-controlled)
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  durationMinutes?: number;
  marksPerQuestion?: number;
  negativeMark?: number;
  negativeMarkPerWrong?: number;
  sheetName?: string;
  questionCount?: number;
  sourceUrl?: string;
  driveFileId?: string;
  fileName?: string;
  syllabus: string;
  instruction?: string;
  isPublished: boolean;
  isActive?: boolean;
  updatedBy?: string;
  updatedAt?: FirestoreDateValue;
}

export interface ExamLeaderboardEntry {
  userId: string;
  examId: string;
  rawExamId: string;
  examCourseId: string;
  participantName: string;
  obtainedMarks: number;
  totalMarks: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  durationSecondsUsed: number;
  passed: boolean;
  attemptedAt?: FirestoreDateValue;
  updatedAt?: FirestoreDateValue;
}

export interface CourseLeaderboardEntry {
  userId: string;
  courseId: string;
  rawCourseId: string;
  participantName: string;
  totalObtainedMarks: number;
  totalPossibleMarks: number;
  examsParticipated: number;
  avgAccuracyPercent: number;
  totalDurationSeconds: number;
  updatedAt?: FirestoreDateValue;
}

export type ExtraSourceCategory = 'course' | 'qb' | 'book' | 'article' | 'exam';

export interface ExtraSourceItem {
  id: string;
  category: ExtraSourceCategory;
  label: string;
  url: string;
  isActive: boolean;
}

export interface ContentSourcesConfig {
  coursesDriveUrl: string;
  questionBankDriveUrl: string;
  booksDriveUrl: string;
  apkUploadDriveUrl: string;
  articlesSourceUrl: string;
  examsSourceUrl: string;
  extraSources: ExtraSourceItem[];
  catalogVersion: number;
  existsInFirestore?: boolean;
  updatedBy?: string;
  updatedAt?: FirestoreDateValue;
}

export const DEFAULT_CONTENT_SOURCES: ContentSourcesConfig = {
  coursesDriveUrl: 'https://drive.google.com/drive/folders/1FTKJCe98AEK3VzIyNK8t1siQEXdTUcJ9',
  questionBankDriveUrl: 'https://drive.google.com/drive/folders/1DMmfgwslw7oEdZDm-moxDJRXQ3QGdd75',
  booksDriveUrl: 'https://drive.google.com/drive/folders/1mUInz6xBqp6B4w7--k7nrbleiZaG8fW3',
  apkUploadDriveUrl: 'https://drive.google.com/drive/folders/1XqaL7V1Mtnq3XD77nGXuiXRYb9BXza6P',
  articlesSourceUrl: '',
  examsSourceUrl: '',
  extraSources: [],
  catalogVersion: 1,
  existsInFirestore: false,
};

export interface HeadingColors {
  h1: string;
  h2: string;
  h3: string;
}

export const DEFAULT_HEADING_COLORS: HeadingColors = {
  h1: '#1A4E8A',
  h2: '#1B6B45',
  h3: '#8A2D3B',
};

export interface ReaderSettings {
  headingColors: HeadingColors;
  updatedBy?: string;
  updatedAt?: FirestoreDateValue;
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  headingColors: { ...DEFAULT_HEADING_COLORS },
};

export type CustomAiPromptCategory =
  | 'general'
  | 'course'
  | 'qb'
  | 'exam_single'
  | 'exam_multi'
  | 'book';

export interface CustomAiPromptItem {
  id: string;
  title: string;
  category: CustomAiPromptCategory;
  note?: string;
  content: string;
  chatUrl?: string;
  chatLabel?: string;
  updatedBy?: string;
  updatedAt: number;
}

export interface AiChatLinkItem {
  id: string;
  label: string;
  provider: string;
  url: string;
  note?: string;
  updatedBy?: string;
  updatedAt: number;
}

export interface GlobalAppConfig {
  defaultDailyWordGoal: number;
  defaultFlipAnimation: boolean;
  defaultHaptic: boolean;
  maintenanceNotice: string;
  forceCatalogRefreshAt?: FirestoreDateValue;
  updatedBy?: string;
  updatedAt?: FirestoreDateValue;
}

export const DEFAULT_GLOBAL_CONFIG: GlobalAppConfig = {
  defaultDailyWordGoal: 20,
  defaultFlipAnimation: true,
  defaultHaptic: true,
  maintenanceNotice: '',
  forceCatalogRefreshAt: null,
};

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  webViewLink?: string;
  size?: string;
}

export type PackageBannerMode = 'template' | 'image';

export type PackageTargetRoute =
  | 'courses'
  | 'question_bank'
  | 'exam'
  | 'books'
  | 'article_reader'
  | 'confusion_set';

export const PACKAGE_FEATURE_OPTIONS = [
  { key: 'includeCourses', label: 'Courses' },
  { key: 'includeQb', label: 'Question Bank' },
  { key: 'includeExams', label: 'Exams' },
  { key: 'includeBooks', label: 'eBooks' },
  { key: 'includeArticles', label: 'Articles' },
] as const;

export const PACKAGE_ROUTE_OPTIONS: { value: PackageTargetRoute; label: string }[] = [
  { value: 'courses', label: 'Courses (courses)' },
  { value: 'question_bank', label: 'Question Bank (question_bank)' },
  { value: 'exam', label: 'Exams (exam)' },
  { value: 'books', label: 'eBooks (books)' },
  { value: 'article_reader', label: 'Article Reader (article_reader)' },
  { value: 'confusion_set', label: 'Confusion Set (confusion_set)' },
];

export interface PackageBundleItem {
  id: string;
  type: 'course' | 'qb' | 'exam_course' | 'exam';
  title: string;
  subtitle?: string;
  courseKey?: string;
  driveFileId?: string;
  parentCourseId?: string;
  examCount?: number;
}

export interface PackageItem {
  id: string;
  bannerMode: PackageBannerMode;
  title: string;
  subtitle: string;
  badgeText: string;
  features: string[];
  includeCourses: boolean;
  includeQb: boolean;
  includeExams: boolean;
  includeBooks: boolean;
  includeArticles: boolean;
  includedCourseIds: string[];
  includedQbIds: string[];
  includedExamCourseIds: string[];
  includedExamIds: string[];
  bundleItems: PackageBundleItem[];
  priceText: string;
  originalPriceText: string;
  accentColorHex: string;
  ctaLabel: string;
  description: string;
  imageUrl: string;
  targetRoute: PackageTargetRoute;
  actionUrl: string;
  displayOrder: number;
  isActive: boolean;
  updatedAt: number;
  updatedBy?: string;
}

export interface PaymentAccountMethod {
  id: string;
  provider: string;
  accountType: string;
  number: string;
  note?: string;
}

export interface PaymentConfig {
  paymentMethods: PaymentAccountMethod[];
  primaryNumber: string;
  qrCodeImageUrl: string;
  memorizerBackupFolderUrl: string;
  paymentInstructions: string;
  updatedBy?: string;
  updatedAt?: FirestoreDateValue;
}

export const DEFAULT_PAYMENT_CONFIG: PaymentConfig = {
  paymentMethods: [
    {
      id: 'bkash_primary',
      provider: 'bKash',
      accountType: 'Personal',
      number: '',
      note: 'Send Money',
    },
  ],
  primaryNumber: '',
  qrCodeImageUrl: '',
  memorizerBackupFolderUrl: '',
  paymentInstructions:
    'নিচের নাম্বারে Send Money বা QR কোড স্ক্যান করে পেমেন্ট সম্পন্ন করুন। এরপর পেমেন্টের Transaction ID (TrxID) সাবমিট করে সাথে সাথে কোর্স আনলক করুন।',
};

export type PackageEnrollmentStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'active'
  | 'revoked';

export interface PackageEnrollmentRecord {
  id: string;
  packageId: string;
  packageTitle: string;
  priceText: string;
  userId: string;
  userEmail: string;
  userEmailLower?: string;
  userName: string;
  transactionId: string;
  normalizedTransactionId: string;
  paymentMethod: string;
  senderPhone?: string;
  matchedAmount?: number;
  matchedFileName?: string;
  note?: string;
  includedCourseIds: string[];
  includedQbIds: string[];
  includedExamCourseIds: string[];
  includedExamIds: string[];
  bundleItems: PackageBundleItem[];
  unlockedCourseIds?: string[];
  unlockedCourseKeys?: string[];
  unlockedCourseDriveFileIds?: string[];
  unlockedQbIds?: string[];
  unlockedQbDriveFileIds?: string[];
  unlockedExamCourseIds?: string[];
  unlockedExamIds?: string[];
  status: PackageEnrollmentStatus;
  isActive?: boolean;
  approvedBy?: string;
  approvedAt?: number;
  createdAt?: number;
  enrolledAt: number;
}

export type AdminSection =
  | 'overview'
  | 'courses_catalog'
  | 'exams'
  | 'course_themes'
  | 'users'
  | 'books_catalog'
  | 'qb_catalog'
  | 'articles_catalog'
  | 'packages'
  | 'leaderboards'
  | 'templates'
  | 'sources'
  | 'settings';
