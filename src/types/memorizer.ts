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

export type ContentCatalogType = 'course' | 'qb' | 'book' | 'article' | 'poster';

export interface PosterFact {
  value: string;
  label: string;
}

export interface PosterSection {
  heading: string;
  text: string;
}

export interface PosterTableRow {
  key: string;
  value: string;
}

export interface PosterEntry {
  id: string;
  collection: string;
  title: string;
  source: string;
  group: string;
  mainIdea: string;
  facts: PosterFact[];
  keywords: string[];
  sections: PosterSection[];
  tableRows: PosterTableRow[];
  examPoints: string[];
  opinion: string;
}

export type PosterValidationWarningKind = 'missing_id' | 'duplicate_id' | 'parse_warning';

export interface PosterValidationWarning {
  kind: PosterValidationWarningKind;
  sheetName: string;
  rowNumber?: number;
  posterId?: string;
  fileName?: string;
  message: string;
}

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
  groupName?: string;
  contentHash?: string;
  driveModifiedTime?: string;
  revision?: number;
  parsedJson?: string;
  posterCount?: number;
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

export interface ExamCourseCatalogItem {
  courseId: string;
  title: string;
  subtitle: string;
  description: string;
  sourceUrl: string;
  driveFileId?: string;
  fileName?: string;
  sourceFiles?: ExamCourseSourceFile[];
  isPublished: boolean;
  defaultEnrolled: boolean;
  examCount?: number;
  linkedBookIds?: string[];
  linkedBookTitles?: string[];
  theme?: CourseTheme;
  sortOrder: number;
  updatedBy?: string;
  updatedAt?: FirestoreDateValue;
}

export type ExamWorkbookWarningKind =
  | 'invalid_answer'
  | 'missing_explanation'
  | 'duplicate_id';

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

export interface ExamControlItem {
  examId: string;
  courseId: string;
  courseIds?: string[];
  title: string;
  subject: string;
  serialNumber: number;
  status: ExamStatus;
  storedStatus?: ExamStatus;
  runningDate: string; // YYYY-MM-DD (primary date field synced to Firestore & Android)
  examDate: string; // YYYY-MM-DD (kept in sync with runningDate for compatibility)
  excelRunningDate?: string; // Last RunningDate parsed from Excel/Drive sheet
  adminScheduleOverride?: boolean; // When true, Admin Panel date/status wins over Excel RunningDate on Sync
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  durationMinutes?: number;
  marksPerQuestion?: number;
  negativeMark?: number;
  sheetName?: string;
  questionCount?: number;
  sourceUrl?: string;
  driveFileId?: string;
  fileName?: string;
  syllabus: string;
  instruction?: string;
  isPublished: boolean;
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

export type ExtraSourceCategory = 'course' | 'qb' | 'book' | 'article' | 'exam' | 'poster';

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
  postersDriveUrl: string;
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
  postersDriveUrl: '',
  extraSources: [],
  catalogVersion: 1,
  existsInFirestore: false,
};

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
  | 'posters'
  | 'books'
  | 'article_reader'
  | 'confusion_set';

export const PACKAGE_FEATURE_OPTIONS = [
  { key: 'includeCourses', label: 'Courses' },
  { key: 'includeQb', label: 'Question Bank' },
  { key: 'includeExams', label: 'Exams' },
  { key: 'includePosters', label: 'Posters' },
  { key: 'includeBooks', label: 'eBooks' },
  { key: 'includeArticles', label: 'Articles' },
] as const;

export const PACKAGE_ROUTE_OPTIONS: { value: PackageTargetRoute; label: string }[] = [
  { value: 'courses', label: 'Courses (courses)' },
  { value: 'question_bank', label: 'Question Bank (question_bank)' },
  { value: 'exam', label: 'Exams (exam)' },
  { value: 'posters', label: 'Posters (posters)' },
  { value: 'books', label: 'eBooks (books)' },
  { value: 'article_reader', label: 'Article Reader (article_reader)' },
  { value: 'confusion_set', label: 'Confusion Set (confusion_set)' },
];

export interface PackageBundleItem {
  id: string;
  type: 'course' | 'qb' | 'poster' | 'exam_course' | 'exam';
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
  includePosters: boolean;
  includeBooks: boolean;
  includeArticles: boolean;
  includedCourseIds: string[];
  includedQbIds: string[];
  includedPosterIds: string[];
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
  includedPosterIds: string[];
  includedExamCourseIds: string[];
  includedExamIds: string[];
  bundleItems: PackageBundleItem[];
  unlockedCourseIds?: string[];
  unlockedCourseKeys?: string[];
  unlockedCourseDriveFileIds?: string[];
  unlockedQbIds?: string[];
  unlockedQbDriveFileIds?: string[];
  unlockedPosterIds?: string[];
  unlockedPosterDriveFileIds?: string[];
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
  | 'posters_catalog'
  | 'qb_catalog'
  | 'articles_catalog'
  | 'packages'
  | 'leaderboards'
  | 'templates'
  | 'sources'
  | 'settings';
