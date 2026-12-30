import {
  arrayUnion,
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import {
  DEFAULT_CONTENT_SOURCES,
  DEFAULT_EXAM_DEFAULTS,
  DEFAULT_GLOBAL_CONFIG,
  DEFAULT_HEADING_COLORS,
  DEFAULT_PAYMENT_CONFIG,
  DEFAULT_READER_SETTINGS,
  type AiChatLinkItem,
  type BookAnalyticsResult,
  type BookKind,
  type BookReaderStat,
  type ContentCatalogItem,
  type ContentCatalogType,
  type ContentSourcesConfig,
  type CourseAnalyticsResult,
  type CourseEnrolledUserStat,
  type CourseLeaderboardEntry,
  type CourseTheme,
  type CustomAiPromptCategory,
  type CustomAiPromptItem,
  type DriveFileItem,
  type ExamAnalyticsResult,
  type ExamAttempt,
  type ExamControlItem,
  type ExamCourseCatalogItem,
  type ExamCourseDefaultSettings,
  type ExamCourseSourceFile,
  type ExamDefaultsConfig,
  type ExamEnrolledUserStat,
  type ExamEnrollment,
  type ExamLeaderboardEntry,
  type ExamParticipantStat,
  type ExamStatus,
  type ExamSubjectBreakdownStat,
  type ExtraSourceCategory,
  type ExtraSourceItem,
  type FirestoreDateValue,
  type GlobalAppConfig,
  type HeadingColors,
  type PackageBannerMode,
  type PackageBundleItem,
  type PackageEnrollmentRecord,
  type PackageEnrollmentStatus,
  type PackageItem,
  type PackageTargetRoute,
  type PaymentAccountMethod,
  type PaymentConfig,
  type QbAnalyticsResult,
  type QbPractitionerStat,
  type ReaderSettings,
  type UserBookProgress,
  type UserCourseProgress,
  type UserProfile,
} from '../types/memorizer';
import {
  buildCourseTheme,
  DEFAULT_COURSE_THEME,
  parseStoredCourseTheme,
  resolveCourseTheme,
} from '../utils/courseTheme';
import {
  addDaysToDateString,
  normalizeIsoDate,
  normalizeRunningDates,
  resolveExamStatusByDate,
  resolveExamStatusByDates,
  resolvePrimaryRunningDate,
} from '../utils/examDate';
import {
  formatFirestoreError,
  isAdminEmail,
  isSafeHttpUrl,
  OperationType,
  sanitizeDocId,
  toMillis,
} from '../utils/firestore';
import {
  commitWritesViaRest,
  getDocViaRest,
  type RestWriteSpec,
} from '../utils/firestoreRest';
import {
  extractDriveFileId,
  inferCategoryFromFilename,
  normalizeCourseKey,
  resolveCourseIdMatch,
  stripFileExtension,
} from './driveService';

export const FALLBACK_COURSE_FILENAMES = [
  'Bank-BCS-GRE.xlsx',
  'Barron.xlsx',
  'Idiom and phrases.xlsx',
  'IELTS.xlsx',
  'One word sub.xlsx',
  'Previous year exam vocabulary.xlsx',
  'SSC.xlsx',
  'Word smart I .xlsx',
  'এক কথায় প্রকাশ.xlsx',
  'ণ-ত্ব ও ষ-ত্ব বানান পরীক্ষা.xlsx',
  'ধ্বনি পরিবর্তন.xlsx',
  'পরিভাষা.xlsx',
  'বাংলা বাগধারা.xlsx',
  'বানান চেক.xlsx',
  'সকল সমাস পরীক্ষা.xlsx',
];

export const FALLBACK_QB_FILENAMES = [
  'BCS Q.Bank.xlsx',
  'GRE analytical practice.xlsx',
  'GRE analytical T1 S1-S4.xlsx',
  'IBA English QB.xlsx',
  'TOEFL All Exercise.xlsx',
];

function requireDb() {
  if (!db) {
    throw new Error('Firebase is not configured. Check your VITE_FIREBASE_* environment variables.');
  }
  return db;
}

function getCurrentUser() {
  return auth?.currentUser ?? null;
}

function withFirestoreTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      reject(
        new Error(
          `${label} timed out after ${Math.round(ms / 1000)}s. Check your network connection or Firestore rules and try again.`
        )
      );
    }, ms);
    promise.then(
      (val) => {
        globalThis.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        globalThis.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

const SDK_WRITE_FAST_TIMEOUT_MS = 4500;
let preferRestWriteFallback = false;

function isTransientOrTimeoutError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('unavailable') ||
    msg.includes('deadline-exceeded') ||
    msg.includes('aborted')
  );
}

async function runResilientWrite(
  label: string,
  runSdkWrite: () => Promise<void>,
  restWrites: RestWriteSpec[]
): Promise<void> {
  if (!preferRestWriteFallback) {
    try {
      await withFirestoreTimeout(runSdkWrite(), SDK_WRITE_FAST_TIMEOUT_MS, label);
      return;
    } catch (err) {
      if (!isTransientOrTimeoutError(err)) {
        throw err;
      }
      preferRestWriteFallback = true;
    }
  }
  await commitWritesViaRest(restWrites, 12000);
}

async function readDocDataResilient(docPath: string): Promise<Record<string, unknown> | null> {
  const firestore = requireDb();
  const segments = docPath.split('/').filter(Boolean);
  if (!preferRestWriteFallback && segments.length >= 2 && segments.length % 2 === 0) {
    try {
      const snap = await withFirestoreTimeout(
        getDoc(doc(firestore, segments[0], ...segments.slice(1))),
        4000,
        'Reading Firestore document'
      );
      return snap.exists() ? snap.data() : null;
    } catch (err) {
      if (!isTransientOrTimeoutError(err)) {
        throw err;
      }
    }
  }
  return await getDocViaRest(docPath, 8000);
}

function stripUndefinedFields<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  Object.entries(obj).forEach(([key, value]) => {
    if (value !== undefined) {
      clean[key] = value;
    }
  });
  return clean;
}

export async function bumpCatalogVersion(adminUid?: string): Promise<number | null> {
  const firestore = requireDb();
  const path = 'appConfig/sources';
  const uid = adminUid || getCurrentUser()?.uid || '';
  try {
    const existingData = (await readDocDataResilient(path)) ?? {};
    const patch: Record<string, unknown> = {
      catalogVersion: increment(1),
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    };
    const restFields: Record<string, unknown> = {
      updatedBy: uid,
    };

    if (typeof existingData.coursesDriveUrl !== 'string') {
      patch.coursesDriveUrl = DEFAULT_CONTENT_SOURCES.coursesDriveUrl;
      restFields.coursesDriveUrl = DEFAULT_CONTENT_SOURCES.coursesDriveUrl;
    }
    if (typeof existingData.questionBankDriveUrl !== 'string') {
      patch.questionBankDriveUrl = DEFAULT_CONTENT_SOURCES.questionBankDriveUrl;
      restFields.questionBankDriveUrl = DEFAULT_CONTENT_SOURCES.questionBankDriveUrl;
    }
    if (typeof existingData.booksDriveUrl !== 'string') {
      patch.booksDriveUrl = DEFAULT_CONTENT_SOURCES.booksDriveUrl;
      restFields.booksDriveUrl = DEFAULT_CONTENT_SOURCES.booksDriveUrl;
    }
    if (typeof existingData.apkUploadDriveUrl !== 'string') {
      patch.apkUploadDriveUrl = DEFAULT_CONTENT_SOURCES.apkUploadDriveUrl;
      restFields.apkUploadDriveUrl = DEFAULT_CONTENT_SOURCES.apkUploadDriveUrl;
    }

    await runResilientWrite(
      'Updating catalog version',
      () => setDoc(doc(firestore, 'appConfig', 'sources'), patch, { merge: true }),
      [
        {
          docPath: path,
          fields: restFields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
          incrementFields: [{ fieldPath: 'catalogVersion', by: 1 }],
        },
      ]
    );
    const updatedData = await readDocDataResilient(path);
    const ver = updatedData?.catalogVersion;
    return typeof ver === 'number' ? ver : null;
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

/* ============================================================
 * Users (users/{uid})
 * ============================================================ */
export async function fetchAllUsers(): Promise<UserProfile[]> {
  const firestore = requireDb();
  const path = 'users';
  try {
    const q = query(collection(firestore, path), orderBy('lastActiveAt', 'desc'));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const data = docSnap.data();
      return {
        uid: String(data.uid ?? docSnap.id),
        displayName: String(data.displayName ?? ''),
        email: String(data.email ?? ''),
        phoneNumber: String(data.phoneNumber ?? ''),
        authMethod: (data.authMethod ?? 'google') as UserProfile['authMethod'],
        role: (data.role ?? (data.isAdmin ? 'admin' : 'user')) as UserProfile['role'],
        isAdmin: Boolean(data.isAdmin),
        isSuspended: Boolean(data.isSuspended),
        dailyWordGoal: typeof data.dailyWordGoal === 'number' ? data.dailyWordGoal : 20,
        targetExam: String(data.targetExam ?? ''),
        bio: String(data.bio ?? ''),
        lastActiveAt: typeof data.lastActiveAt === 'number' ? data.lastActiveAt : 0,
        updatedAt: data.updatedAt ?? null,
      };
    });
  } catch (error) {
    throw formatFirestoreError(error, OperationType.LIST, path, getCurrentUser());
  }
}

export async function toggleUserSuspension(user: UserProfile, nextSuspended: boolean): Promise<void> {
  if (isAdminEmail(user.email)) {
    throw new Error('Protected admin accounts cannot be suspended.');
  }
  const firestore = requireDb();
  const path = `users/${user.uid}`;
  try {
    await runResilientWrite(
      'Update user status',
      () =>
        updateDoc(doc(firestore, 'users', user.uid), {
          isSuspended: nextSuspended,
          updatedAt: serverTimestamp(),
        }),
      [
        {
          docPath: path,
          fields: { isSuspended: nextSuspended },
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

export async function toggleUserAdminRole(user: UserProfile, makeAdmin: boolean): Promise<void> {
  if (isAdminEmail(user.email) && !makeAdmin) {
    throw new Error('Protected admin accounts cannot be demoted.');
  }
  const firestore = requireDb();
  const path = `users/${user.uid}`;
  try {
    const role = makeAdmin ? 'admin' : 'user';
    await runResilientWrite(
      'Update user role',
      () =>
        updateDoc(doc(firestore, 'users', user.uid), {
          isAdmin: makeAdmin,
          role,
          updatedAt: serverTimestamp(),
        }),
      [
        {
          docPath: path,
          fields: { isAdmin: makeAdmin, role },
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

export async function updateUserGoalAndExam(
  uid: string,
  dailyWordGoal: number,
  targetExam: string
): Promise<void> {
  const clampedGoal = Math.min(500, Math.max(5, Math.round(dailyWordGoal)));
  const cleanExam = targetExam.trim();
  const firestore = requireDb();
  const path = `users/${uid}`;
  try {
    await runResilientWrite(
      'Update user goal',
      () =>
        updateDoc(doc(firestore, 'users', uid), {
          dailyWordGoal: clampedGoal,
          targetExam: cleanExam,
          updatedAt: serverTimestamp(),
        }),
      [
        {
          docPath: path,
          fields: { dailyWordGoal: clampedGoal, targetExam: cleanExam },
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

export async function deleteUserRecord(user: UserProfile): Promise<void> {
  if (isAdminEmail(user.email)) {
    throw new Error('Protected admin accounts cannot be deleted.');
  }
  const firestore = requireDb();
  const path = `users/${user.uid}`;
  try {
    await runResilientWrite(
      'Delete user record',
      () => deleteDoc(doc(firestore, 'users', user.uid)),
      [{ docPath: path, deleteDoc: true }]
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.DELETE, path, getCurrentUser());
  }
}

export async function fetchUserActivity(uid: string): Promise<{
  enrollments: ExamEnrollment[];
  attempts: ExamAttempt[];
  courses: UserCourseProgress[];
  books: UserBookProgress[];
}> {
  const firestore = requireDb();
  const enrollmentsPath = `users/${uid}/examEnrollments`;
  const attemptsPath = `users/${uid}/examAttempts`;

  let enrollments: ExamEnrollment[] = [];
  let attempts: ExamAttempt[] = [];
  let courses: UserCourseProgress[] = [];
  let books: UserBookProgress[] = [];

  try {
    const enrollSnap = await getDocs(collection(firestore, 'users', uid, 'examEnrollments'));
    enrollments = enrollSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id ?? d.id),
        title: String(data.title ?? d.id),
        isEnrolled: Boolean(data.isEnrolled),
        updatedAt: data.updatedAt ?? null,
      };
    });
  } catch (error) {
    throw formatFirestoreError(error, OperationType.LIST, enrollmentsPath, getCurrentUser());
  }

  try {
    const attemptsSnap = await getDocs(collection(firestore, 'users', uid, 'examAttempts'));
    attempts = attemptsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        examId: data.examId ? String(data.examId) : undefined,
        examCourseId: data.examCourseId ? String(data.examCourseId) : undefined,
        examTitle: String(data.examTitle ?? 'Untitled Exam'),
        obtainedMarks: Number(data.obtainedMarks ?? 0),
        totalMarks: Number(data.totalMarks ?? 0),
        passed: Boolean(data.passed),
        isRunningAttempt: Boolean(data.isRunningAttempt),
        attemptedAt: data.attemptedAt ?? null,
      };
    });
  } catch (error) {
    throw formatFirestoreError(error, OperationType.LIST, attemptsPath, getCurrentUser());
  }

  try {
    const coursesSnap = await getDocs(collection(firestore, 'users', uid, 'courses'));
    courses = coursesSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id ?? d.id),
        title: String(data.title ?? data.name ?? d.id),
        createdAt: data.createdAt ?? data.enrolledAt ?? null,
        updatedAt: data.updatedAt ?? null,
      };
    });
  } catch {
    // Gracefully keep empty if subcollection doesn't exist
  }

  try {
    const booksSnap = await getDocs(collection(firestore, 'users', uid, 'books'));
    books = booksSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id ?? d.id),
        title: String(data.title ?? data.name ?? d.id),
        lastReadPage: Number(data.lastReadPage ?? 0),
        totalPages: Number(data.totalPages ?? 0),
        updatedAt: data.updatedAt ?? null,
      };
    });
  } catch {
    // Gracefully keep empty if subcollection doesn't exist
  }

  return { enrollments, attempts, courses, books };
}

/* ============================================================
 * Unified Content Catalog (contentCatalog/{itemId})
 * ============================================================ */
export async function fetchContentCatalog(): Promise<ContentCatalogItem[]> {
  const firestore = requireDb();
  const path = 'contentCatalog';
  try {
    const snap = await getDocs(collection(firestore, path));
    const items: ContentCatalogItem[] = [];
    snap.docs.forEach((d) => {
      const data = d.data();
      const rawType = String(data.type ?? 'course');
      // Never convert legacy poster documents into courses; keep them untouched in Firestore.
      if (rawType === 'poster') return;
      const type: ContentCatalogType =
        rawType === 'course' ||
        rawType === 'qb' ||
        rawType === 'book' ||
        rawType === 'article'
          ? rawType
          : 'course';
      const sourceUrl = String(data.sourceUrl ?? '');
      const inferredDriveId =
        typeof data.driveFileId === 'string' && data.driveFileId.trim()
          ? data.driveFileId.trim()
          : sourceUrl && !sourceUrl.includes('/drive/folders/')
            ? (extractDriveFileId(sourceUrl) ?? undefined)
            : undefined;
      const isActive =
        typeof data.isActive === 'boolean' ? data.isActive : Boolean(data.isPublished);
      const bookKind: BookKind | undefined =
        type === 'book'
          ? String(data.bookKind ?? '').trim().toLowerCase() === 'summary'
            ? 'summary'
            : 'ebook'
          : undefined;
      items.push({
        id: String(data.id ?? d.id),
        type,
        title: String(data.title ?? ''),
        subtitle: String(data.subtitle ?? ''),
        category: String(data.category ?? ''),
        sourceUrl,
        isPublished: Boolean(data.isPublished),
        ...(typeof data.isActive === 'boolean' ? { isActive } : {}),
        isDeleted: Boolean(data.isDeleted),
        driveFileId: inferredDriveId,
        fileName:
          typeof data.fileName === 'string' && data.fileName.trim()
            ? data.fileName.trim()
            : undefined,
        sheetName:
          typeof data.sheetName === 'string' && data.sheetName.trim()
            ? data.sheetName.trim()
            : undefined,
        courseKey:
          typeof data.courseKey === 'string' && data.courseKey.trim()
            ? data.courseKey.trim()
            : normalizeCourseKey(String(data.title ?? d.id)),
        ...(bookKind ? { bookKind } : {}),
        splitBySheet: Boolean(data.splitBySheet),
        sortOrder: typeof data.sortOrder === 'number' ? data.sortOrder : 0,
        linkedBookIds: Array.isArray(data.linkedBookIds)
          ? Array.from(
              new Set(data.linkedBookIds.map((v: unknown) => String(v ?? '').trim()).filter(Boolean))
            )
          : undefined,
        linkedBookTitles: Array.isArray(data.linkedBookTitles)
          ? Array.from(
              new Set(
                data.linkedBookTitles.map((v: unknown) => String(v ?? '').trim()).filter(Boolean)
              )
            )
          : undefined,
        updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
        updatedAt: data.updatedAt ?? null,
      });
    });
    return items.sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
  } catch (error) {
    throw formatFirestoreError(error, OperationType.LIST, path, getCurrentUser());
  }
}

export async function updateBookKind(
  itemId: string,
  bookKind: BookKind,
  adminActor: string,
  adminUid: string
): Promise<number | null> {
  const firestore = requireDb();
  const docId = sanitizeDocId(itemId);
  if (!docId) {
    throw new Error('Book ID is required.');
  }
  const normalizedKind: BookKind = bookKind === 'summary' ? 'summary' : 'ebook';
  const path = `contentCatalog/${docId}`;
  const fields = {
    bookKind: normalizedKind,
    updatedBy: adminActor,
  };
  try {
    await runResilientWrite(
      'Updating book kind',
      () =>
        setDoc(
          doc(firestore, 'contentCatalog', docId),
          {
            ...fields,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    return await bumpCatalogVersion(adminUid);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

export async function saveContentCatalogItem(
  input: Omit<ContentCatalogItem, 'updatedAt' | 'updatedBy'>,
  adminActor: string,
  adminUid: string
): Promise<{ id: string; nextVersion: number | null }> {
  const firestore = requireDb();
  const docId = sanitizeDocId(input.id);
  if (!docId) {
    throw new Error('Item ID is required.');
  }
  const cleanUrl = input.sourceUrl.trim();
  const driveFileId =
    input.driveFileId?.trim() ||
    (cleanUrl && !cleanUrl.includes('/drive/folders/') ? (extractDriveFileId(cleanUrl) ?? '') : '');
  const inferredFileName =
    input.fileName?.trim() ||
    (/\.(xlsx|xls|csv|tsv|docx|doc|rtf|txt|html?|md|markdown|epub|mobi|odt|pdf)$/i.test(
      input.subtitle.trim()
    )
      ? input.subtitle.trim()
      : '');
  const courseKey = input.courseKey?.trim() || normalizeCourseKey(input.title || docId);
  const linkedBookIds = Array.isArray(input.linkedBookIds)
    ? Array.from(new Set(input.linkedBookIds.map((id) => id.trim()).filter(Boolean)))
    : [];
  const linkedBookTitles = Array.isArray(input.linkedBookTitles)
    ? Array.from(new Set(input.linkedBookTitles.map((t) => t.trim()).filter(Boolean)))
    : [];

  const path = `contentCatalog/${docId}`;
  const catalogFields: Record<string, unknown> = {
    id: docId,
    type: input.type,
    title: input.title.trim(),
    subtitle: input.subtitle.trim(),
    category: input.category.trim(),
    sourceUrl: cleanUrl,
    isPublished: Boolean(input.isPublished),
    isDeleted: Boolean(input.isDeleted),
    driveFileId: driveFileId || null,
    fileName: inferredFileName || null,
    sheetName: input.sheetName?.trim() || null,
    courseKey,
    splitBySheet: Boolean(input.splitBySheet),
    sortOrder: Number.isFinite(input.sortOrder) ? input.sortOrder : 0,
    ...(input.type === 'book'
      ? { bookKind: input.bookKind === 'summary' ? 'summary' : 'ebook' }
      : {}),
    ...(input.type === 'qb' || linkedBookIds.length > 0 || linkedBookTitles.length > 0
      ? { linkedBookIds, linkedBookTitles }
      : {}),
    updatedBy: adminActor,
  };
  try {
    await runResilientWrite(
      'Saving catalog item',
      () =>
        setDoc(
          doc(firestore, 'contentCatalog', docId),
          {
            ...catalogFields,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields: catalogFields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    const nextVersion = await bumpCatalogVersion(adminUid);
    return { id: docId, nextVersion };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

export async function toggleContentCatalogPublished(
  itemId: string,
  isPublished: boolean,
  adminActor: string,
  adminUid: string
): Promise<number | null> {
  const firestore = requireDb();
  const docId = sanitizeDocId(itemId);
  const path = `contentCatalog/${docId}`;
  try {
    await runResilientWrite(
      'Updating publish status',
      () =>
        updateDoc(doc(firestore, 'contentCatalog', docId), {
          isPublished,
          updatedBy: adminActor,
          updatedAt: serverTimestamp(),
        }),
      [
        {
          docPath: path,
          fields: { isPublished, updatedBy: adminActor },
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    return await bumpCatalogVersion(adminUid);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

export async function batchToggleCatalogPublished(
  itemIds: string[],
  isPublished: boolean,
  adminActor: string,
  adminUid: string
): Promise<number | null> {
  if (itemIds.length === 0) return null;
  const firestore = requireDb();
  const path = 'contentCatalog';
  try {
    await runResilientWrite(
      'Updating selected items',
      async () => {
        const batch = writeBatch(firestore);
        itemIds.forEach((rawId) => {
          const docId = sanitizeDocId(rawId);
          batch.update(doc(firestore, 'contentCatalog', docId), {
            isPublished,
            updatedBy: adminActor,
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      },
      itemIds.map((rawId) => ({
        docPath: `contentCatalog/${sanitizeDocId(rawId)}`,
        fields: { isPublished, updatedBy: adminActor },
        merge: true,
        serverTimestampFields: ['updatedAt'],
      }))
    );
    return await bumpCatalogVersion(adminUid);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

export async function deleteContentCatalogItem(
  itemId: string,
  adminActor: string,
  adminUid: string
): Promise<number | null> {
  const firestore = requireDb();
  const docId = sanitizeDocId(itemId);
  const path = `contentCatalog/${docId}`;
  try {
    await runResilientWrite(
      'Deleting catalog item',
      () =>
        setDoc(
          doc(firestore, 'contentCatalog', docId),
          {
            isDeleted: true,
            isPublished: false,
            deletedAt: serverTimestamp(),
            updatedBy: adminActor,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields: {
            isDeleted: true,
            isPublished: false,
            updatedBy: adminActor,
          },
          merge: true,
          serverTimestampFields: ['deletedAt', 'updatedAt'],
        },
      ]
    );
    return await bumpCatalogVersion(adminUid);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

export async function restoreContentCatalogItem(
  itemId: string,
  adminActor: string,
  adminUid: string
): Promise<number | null> {
  const firestore = requireDb();
  const docId = sanitizeDocId(itemId);
  const path = `contentCatalog/${docId}`;
  try {
    await runResilientWrite(
      'Restoring catalog item',
      () =>
        setDoc(
          doc(firestore, 'contentCatalog', docId),
          {
            isDeleted: false,
            isPublished: true,
            updatedBy: adminActor,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields: {
            isDeleted: false,
            isPublished: true,
            updatedBy: adminActor,
          },
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    return await bumpCatalogVersion(adminUid);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

export async function permanentlyDeleteContentCatalogItem(
  itemId: string,
  adminUid: string
): Promise<number | null> {
  const firestore = requireDb();
  const docId = sanitizeDocId(itemId);
  const path = `contentCatalog/${docId}`;
  try {
    await runResilientWrite(
      'Permanently deleting item',
      () => deleteDoc(doc(firestore, 'contentCatalog', docId)),
      [{ docPath: path, deleteDoc: true }]
    );
    return await bumpCatalogVersion(adminUid);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.DELETE, path, getCurrentUser());
  }
}

function buildCatalogDocIdFromFilename(type: ContentCatalogType, filename: string): string {
  const base = stripFileExtension(filename)
    .replace(/\s+/g, '_')
    .replace(/[^\p{L}\p{N}_-]+/gu, '_')
    .replace(/^_+|_+$/g, '');
  return sanitizeDocId(`${type}_${base || Date.now().toString(36)}`);
}

export async function syncDriveFilesToCatalog(
  type: ContentCatalogType,
  driveFiles: DriveFileItem[],
  existingItems: ContentCatalogItem[],
  adminActor: string,
  adminUid: string
): Promise<{
  mergedItems: ContentCatalogItem[];
  addedCount: number;
  updatedUrlCount: number;
  removedCount: number;
  skippedDeletedCount: number;
  nextVersion: number | null;
}> {
  const firestore = requireDb();
  const path = 'contentCatalog';
  const existingOfType = existingItems.filter((i) => i.type === type);

  const byDriveFileIdWhole = new Map<string, ContentCatalogItem>();
  const splitDriveFileIds = new Set<string>();
  const byNormalizedTitle = new Map<string, ContentCatalogItem>();

  existingOfType.forEach((item) => {
    const driveId =
      item.driveFileId ||
      (!item.sourceUrl.includes('/drive/folders/') ? extractDriveFileId(item.sourceUrl) : null);
    if (driveId) {
      if (item.splitBySheet || item.sheetName) {
        splitDriveFileIds.add(driveId);
      } else {
        byDriveFileIdWhole.set(driveId, item);
      }
    }

    if (!item.sheetName) {
      const titleKey = normalizeCourseKey(item.title);
      const prev = byNormalizedTitle.get(titleKey);
      const hasDriveLink = Boolean(item.driveFileId);
      const prevHasDriveLink = Boolean(prev?.driveFileId);
      if (!prev || (!prevHasDriveLink && hasDriveLink) || (prev.isDeleted && !item.isDeleted)) {
        byNormalizedTitle.set(titleKey, item);
      }
    }
  });

  const pendingWrites: Array<{
    op: 'set' | 'delete';
    docId: string;
    payload?: Record<string, unknown>;
    merge?: boolean;
  }> = [];
  let addedCount = 0;
  let updatedUrlCount = 0;
  let removedCount = 0;
  let skippedDeletedCount = 0;
  let maxSortOrder = existingOfType.reduce((max, i) => Math.max(max, i.sortOrder), 0);
  const nextById = new Map<string, ContentCatalogItem>(
    existingItems.map((item) => [item.id, item])
  );

  const scannedDriveIds = new Set<string>();

  driveFiles.forEach((file) => {
    scannedDriveIds.add(file.id);
    // If this Drive file has already been switched to multi-sheet mode, skip whole-file import
    if (splitDriveFileIds.has(file.id)) {
      return;
    }

    const cleanTitle = stripFileExtension(file.name) || file.name.trim();
    const incomingNormKey = normalizeCourseKey(cleanTitle);
    const canonicalDocId = sanitizeDocId(`${type}_drive_${file.id}`);
    const shareOrWebUrl = file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`;

    const existing =
      byDriveFileIdWhole.get(file.id) ||
      existingOfType.find((it) => it.id === canonicalDocId) ||
      byNormalizedTitle.get(incomingNormKey);

    if (existing) {
      const existingNormKey = normalizeCourseKey(
        existing.title || stripFileExtension(existing.fileName || '')
      );
      const isSameBookTitle = existingNormKey === incomingNormKey;

      // Never resurrect soft-deleted items when it is still the same deleted book,
      // but if the Drive file was renamed/replaced with a different book, import the new one.
      if (existing.isDeleted && isSameBookTitle) {
        skippedDeletedCount += 1;
        return;
      }

      if (existing.isDeleted && !isSameBookTitle) {
        if (existing.id === canonicalDocId) {
          const replacedItem: ContentCatalogItem = {
            ...existing,
            driveFileId: file.id,
            title: cleanTitle,
            subtitle: file.name,
            category: inferCategoryFromFilename(file.name),
            sourceUrl: shareOrWebUrl,
            isPublished: true,
            isDeleted: false,
            fileName: file.name,
            courseKey: incomingNormKey,
            updatedBy: adminActor,
          };
          pendingWrites.push({
            op: 'set',
            docId: existing.id,
            payload: {
              title: replacedItem.title,
              subtitle: replacedItem.subtitle,
              category: replacedItem.category,
              sourceUrl: shareOrWebUrl,
              isPublished: true,
              isDeleted: false,
              deletedAt: null,
              driveFileId: file.id,
              fileName: file.name,
              courseKey: incomingNormKey,
              updatedBy: adminActor,
              updatedAt: serverTimestamp(),
            },
            merge: true,
          });
          nextById.set(existing.id, replacedItem);
          addedCount += 1;
          return;
        }

        // Legacy deleted doc with a different ID: detach its driveFileId and create a clean keyed item
        pendingWrites.push({
          op: 'set',
          docId: existing.id,
          payload: {
            driveFileId: null,
            updatedBy: adminActor,
            updatedAt: serverTimestamp(),
          },
          merge: true,
        });
        nextById.set(existing.id, { ...existing, driveFileId: undefined });

        maxSortOrder += 1;
        const newItem: ContentCatalogItem = {
          id: canonicalDocId,
          type,
          title: cleanTitle,
          subtitle: file.name,
          category: inferCategoryFromFilename(file.name),
          sourceUrl: shareOrWebUrl,
          isPublished: true,
          isDeleted: false,
          driveFileId: file.id,
          fileName: file.name,
          courseKey: incomingNormKey,
          ...(type === 'book' ? { bookKind: 'ebook' as const } : {}),
          splitBySheet: false,
          sortOrder: maxSortOrder,
          updatedBy: adminActor,
        };
        pendingWrites.push({
          op: 'set',
          docId: canonicalDocId,
          payload: {
            ...newItem,
            updatedAt: serverTimestamp(),
          },
          merge: false,
        });
        nextById.set(canonicalDocId, newItem);
        addedCount += 1;
        return;
      }

      const wasRenamedInDrive =
        (Boolean(existing.fileName) && existing.fileName !== file.name) ||
        (!existing.fileName &&
          existing.id.startsWith(`${type}_drive_`) &&
          normalizeCourseKey(existing.title) !== incomingNormKey);

      const needsUpdate =
        !existing.sourceUrl ||
        existing.sourceUrl.includes('/drive/folders/') ||
        existing.sourceUrl !== shareOrWebUrl ||
        !existing.driveFileId ||
        !existing.fileName ||
        existing.fileName !== file.name ||
        wasRenamedInDrive ||
        !existing.title;

      if (needsUpdate) {
        const nextTitle = wasRenamedInDrive ? cleanTitle : existing.title || cleanTitle;
        const updatedItem: ContentCatalogItem = {
          ...existing,
          driveFileId: file.id,
          title: nextTitle,
          subtitle: wasRenamedInDrive ? file.name : existing.subtitle || file.name,
          category: wasRenamedInDrive ? inferCategoryFromFilename(file.name) : existing.category,
          sourceUrl: shareOrWebUrl,
          fileName: file.name,
          courseKey: wasRenamedInDrive
            ? incomingNormKey
            : existing.courseKey || normalizeCourseKey(nextTitle),
          updatedBy: adminActor,
        };
        pendingWrites.push({
          op: 'set',
          docId: existing.id,
          payload: {
            title: updatedItem.title,
            subtitle: updatedItem.subtitle,
            category: updatedItem.category,
            sourceUrl: shareOrWebUrl,
            driveFileId: file.id,
            fileName: file.name,
            courseKey: updatedItem.courseKey,
            updatedBy: adminActor,
            updatedAt: serverTimestamp(),
          },
          merge: true,
        });
        nextById.set(existing.id, updatedItem);
        updatedUrlCount += 1;
      }
    } else {
      maxSortOrder += 1;
      const docId = canonicalDocId;
      const newItem: ContentCatalogItem = {
        id: docId,
        type,
        title: cleanTitle,
        subtitle: file.name,
        category: inferCategoryFromFilename(file.name),
        sourceUrl: shareOrWebUrl,
        isPublished: true,
        isDeleted: false,
        driveFileId: file.id,
        fileName: file.name,
        courseKey: incomingNormKey,
        ...(type === 'book' ? { bookKind: 'ebook' as const } : {}),
        splitBySheet: false,
        sortOrder: maxSortOrder,
        updatedBy: adminActor,
      };
      pendingWrites.push({
        op: 'set',
        docId,
        payload: {
          ...newItem,
          updatedAt: serverTimestamp(),
        },
        merge: false,
      });
      nextById.set(docId, newItem);
      addedCount += 1;
    }
  });

  // Remove synced catalog entries whose source file was deleted or moved out of Drive
  existingOfType.forEach((existing) => {
    if (!existing.id.startsWith(`${type}_drive_`)) return;
    if (splitDriveFileIds.has(existing.driveFileId || '')) return;
    const itemDriveId =
      existing.driveFileId ||
      (!existing.sourceUrl.includes('/drive/folders/')
        ? extractDriveFileId(existing.sourceUrl)
        : null);
    if (!itemDriveId || !scannedDriveIds.has(itemDriveId)) {
      pendingWrites.push({ op: 'delete', docId: existing.id });
      nextById.delete(existing.id);
      removedCount += 1;
    }
  });

  try {
    if (addedCount > 0 || updatedUrlCount > 0 || removedCount > 0) {
      const BATCH_LIMIT = 400;
      for (let i = 0; i < pendingWrites.length; i += BATCH_LIMIT) {
        const chunk = pendingWrites.slice(i, i + BATCH_LIMIT);
        const restSpecs: RestWriteSpec[] = chunk.map((op) => {
          const docPath = `contentCatalog/${op.docId}`;
          if (op.op === 'delete') {
            return { docPath, deleteDoc: true };
          }
          const cleanFields = stripUndefinedFields(op.payload ?? {});
          delete cleanFields.updatedAt;
          return {
            docPath,
            fields: cleanFields,
            merge: Boolean(op.merge),
            serverTimestampFields: ['updatedAt'],
          };
        });
        await runResilientWrite(
          'Sync Drive files to catalog',
          async () => {
            const batch = writeBatch(firestore);
            chunk.forEach((op) => {
              const ref = doc(firestore, 'contentCatalog', op.docId);
              if (op.op === 'delete') {
                batch.delete(ref);
              } else if (op.merge) {
                batch.set(ref, stripUndefinedFields(op.payload ?? {}), { merge: true });
              } else {
                batch.set(ref, stripUndefinedFields(op.payload ?? {}));
              }
            });
            await batch.commit();
          },
          restSpecs
        );
      }
      const nextVersion = await bumpCatalogVersion(adminUid);
      return {
        mergedItems: Array.from(nextById.values()).sort(
          (a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)
        ),
        addedCount,
        updatedUrlCount,
        removedCount,
        skippedDeletedCount,
        nextVersion,
      };
    }
    return {
      mergedItems: existingItems,
      addedCount: 0,
      updatedUrlCount: 0,
      removedCount: 0,
      skippedDeletedCount,
      nextVersion: null,
    };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

export function getCatalogDuplicateIds(
  type: ContentCatalogType,
  items: ContentCatalogItem[]
): Set<string> {
  const activeOfType = items.filter((i) => i.type === type && !i.isDeleted);
  const groups = new Map<string, ContentCatalogItem[]>();

  activeOfType.forEach((item) => {
    const baseKey = normalizeCourseKey(item.title || item.subtitle || item.id);
    const key = item.sheetName
      ? `sheet::${item.driveFileId || baseKey}::${item.sheetName.trim().toLowerCase()}`
      : `whole::${baseKey}`;
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  });

  const duplicateIds = new Set<string>();
  const scoreItem = (item: ContentCatalogItem): number => {
    let score = 0;
    if (item.driveFileId) score += 100;
    if (item.id.startsWith(`${type}_drive_`)) score += 20;
    if (item.isPublished) score += 10;
    if (item.sourceUrl && !item.sourceUrl.includes('/drive/folders/')) {
      score += 5;
    }
    return score;
  };

  groups.forEach((group) => {
    if (group.length <= 1) return;
    const sorted = [...group].sort(
      (a, b) => scoreItem(b) - scoreItem(a) || a.sortOrder - b.sortOrder || a.id.localeCompare(b.id)
    );
    sorted.slice(1).forEach((dup) => duplicateIds.add(dup.id));
  });

  return duplicateIds;
}

export async function deduplicateCatalogItems(
  type: ContentCatalogType,
  existingItems: ContentCatalogItem[],
  adminUid: string
): Promise<{
  mergedItems: ContentCatalogItem[];
  removedCount: number;
  nextVersion: number | null;
}> {
  const firestore = requireDb();
  const duplicateIds = getCatalogDuplicateIds(type, existingItems);
  if (duplicateIds.size === 0) {
    return { mergedItems: existingItems, removedCount: 0, nextVersion: null };
  }

  const duplicateIdList = Array.from(duplicateIds);
  try {
    await runResilientWrite(
      'Deduplicate catalog items',
      async () => {
        const batch = writeBatch(firestore);
        duplicateIdList.forEach((docId) => {
          batch.delete(doc(firestore, 'contentCatalog', docId));
        });
        await batch.commit();
      },
      duplicateIdList.map((docId) => ({
        docPath: `contentCatalog/${docId}`,
        deleteDoc: true,
      }))
    );
    const nextVersion = await bumpCatalogVersion(adminUid);
    return {
      mergedItems: existingItems.filter((item) => !duplicateIds.has(item.id)),
      removedCount: duplicateIds.size,
      nextVersion,
    };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.DELETE, 'contentCatalog', getCurrentUser());
  }
}

export async function removeBrokenFolderCatalogItems(
  type: ContentCatalogType,
  existingItems: ContentCatalogItem[],
  adminUid: string
): Promise<{
  mergedItems: ContentCatalogItem[];
  removedCount: number;
  nextVersion: number | null;
}> {
  const firestore = requireDb();
  const brokenIds = new Set(
    existingItems
      .filter(
        (item) =>
          item.type === type &&
          !item.driveFileId &&
          item.sourceUrl.includes('/drive/folders/')
      )
      .map((item) => item.id)
  );

  if (brokenIds.size === 0) {
    return { mergedItems: existingItems, removedCount: 0, nextVersion: null };
  }

  const brokenIdList = Array.from(brokenIds);
  try {
    await runResilientWrite(
      'Remove broken catalog items',
      async () => {
        const batch = writeBatch(firestore);
        brokenIdList.forEach((docId) => {
          batch.delete(doc(firestore, 'contentCatalog', docId));
        });
        await batch.commit();
      },
      brokenIdList.map((docId) => ({
        docPath: `contentCatalog/${docId}`,
        deleteDoc: true,
      }))
    );
    const nextVersion = await bumpCatalogVersion(adminUid);
    return {
      mergedItems: existingItems.filter((item) => !brokenIds.has(item.id)),
      removedCount: brokenIds.size,
      nextVersion,
    };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.DELETE, 'contentCatalog', getCurrentUser());
  }
}

export async function splitCourseFileIntoSheets(
  sourceItem: ContentCatalogItem,
  sheetNames: string[],
  existingItems: ContentCatalogItem[],
  adminActor: string,
  adminUid: string
): Promise<{
  mergedItems: ContentCatalogItem[];
  createdCount: number;
  nextVersion: number | null;
}> {
  const firestore = requireDb();
  const driveFileId =
    sourceItem.driveFileId ||
    (!sourceItem.sourceUrl.includes('/drive/folders/')
      ? extractDriveFileId(sourceItem.sourceUrl)
      : null);

  if (!driveFileId) {
    throw new Error('This course does not have a Google Drive file ID to split by sheet.');
  }
  if (sheetNames.length === 0) {
    throw new Error('No sheets were found inside this workbook.');
  }

  const splitOps: Array<{ docId: string; data: Record<string, unknown>; merge: boolean }> = [];
  const nextById = new Map<string, ContentCatalogItem>(
    existingItems.map((item) => [item.id, item])
  );
  let maxSort = existingItems
    .filter((i) => i.type === 'course')
    .reduce((max, i) => Math.max(max, i.sortOrder), 0);

  // Soft-delete any whole-file item for this Drive file so only per-sheet courses remain active
  existingItems.forEach((it) => {
    if (
      it.type === 'course' &&
      (it.id === sourceItem.id || it.driveFileId === driveFileId) &&
      !it.sheetName
    ) {
      splitOps.push({
        docId: it.id,
        data: {
          isDeleted: true,
          isPublished: false,
          splitBySheet: true,
          updatedBy: adminActor,
        },
        merge: true,
      });
      nextById.set(it.id, {
        ...it,
        isDeleted: true,
        isPublished: false,
        splitBySheet: true,
        updatedBy: adminActor,
      });
    }
  });

  const baseFileLabel = stripFileExtension(sourceItem.subtitle || sourceItem.title);
  let createdCount = 0;

  sheetNames.forEach((rawSheetName) => {
    const cleanSheet = rawSheetName.trim();
    if (!cleanSheet) return;
    const sheetSlug = cleanSheet
      .replace(/\s+/g, '_')
      .replace(/[^\p{L}\p{N}_-]+/gu, '_')
      .replace(/^_+|_+$/g, '');
    const docId = sanitizeDocId(`course_drive_${driveFileId}_${sheetSlug || 'sheet'}`);
    const existingSheetItem = nextById.get(docId);

    if (existingSheetItem) {
      if (existingSheetItem.isDeleted) {
        // Reactivate previously merged sheet item
        const restored: ContentCatalogItem = {
          ...existingSheetItem,
          driveFileId,
          isDeleted: false,
          isPublished: true,
          splitBySheet: true,
          sheetName: cleanSheet,
          updatedBy: adminActor,
        };
        splitOps.push({
          docId,
          data: {
            isDeleted: false,
            isPublished: true,
            splitBySheet: true,
            driveFileId,
            sheetName: cleanSheet,
            updatedBy: adminActor,
          },
          merge: true,
        });
        nextById.set(docId, restored);
        createdCount += 1;
      }
      return;
    }

    maxSort += 1;
    const displayTitle =
      sheetNames.length === 1 ? baseFileLabel : `${baseFileLabel} — ${cleanSheet}`;
    const newItem: ContentCatalogItem = {
      id: docId,
      type: 'course',
      title: displayTitle,
      subtitle: `${sourceItem.subtitle || baseFileLabel} [${cleanSheet}]`,
      category: sourceItem.category || inferCategoryFromFilename(cleanSheet),
      sourceUrl: sourceItem.sourceUrl,
      fileName: sourceItem.fileName,
      isPublished: true,
      isDeleted: false,
      driveFileId,
      sheetName: cleanSheet,
      courseKey: normalizeCourseKey(displayTitle),
      splitBySheet: true,
      sortOrder: maxSort,
      updatedBy: adminActor,
    };
    splitOps.push({
      docId,
      data: stripUndefinedFields({ ...newItem }),
      merge: false,
    });
    nextById.set(docId, newItem);
    createdCount += 1;
  });

  try {
    if (splitOps.length > 0) {
      await runResilientWrite(
        'Split course sheets',
        async () => {
          const batch = writeBatch(firestore);
          splitOps.forEach((op) => {
            const ref = doc(firestore, 'contentCatalog', op.docId);
            const payload = { ...op.data, updatedAt: serverTimestamp() };
            if (op.merge) {
              batch.set(ref, payload, { merge: true });
            } else {
              batch.set(ref, payload);
            }
          });
          await batch.commit();
        },
        splitOps.map((op) => ({
          docPath: `contentCatalog/${op.docId}`,
          fields: op.data,
          merge: op.merge,
          serverTimestampFields: ['updatedAt'],
        }))
      );
    }
    const nextVersion = await bumpCatalogVersion(adminUid);
    return {
      mergedItems: Array.from(nextById.values()).sort(
        (a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)
      ),
      createdCount,
      nextVersion,
    };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, 'contentCatalog', getCurrentUser());
  }
}

export async function mergeCourseSheetsIntoWholeFile(
  driveFileId: string,
  existingItems: ContentCatalogItem[],
  adminActor: string,
  adminUid: string
): Promise<{
  mergedItems: ContentCatalogItem[];
  nextVersion: number | null;
}> {
  const firestore = requireDb();
  const nextById = new Map<string, ContentCatalogItem>(
    existingItems.map((item) => [item.id, item])
  );

  const related = existingItems.filter(
    (it) => it.type === 'course' && it.driveFileId === driveFileId
  );
  const sample = related[0];
  if (!sample) {
    return { mergedItems: existingItems, nextVersion: null };
  }

  const mergeOps: Array<{ docId: string; data: Record<string, unknown> }> = [];

  // Soft-delete per-sheet rows
  related.forEach((it) => {
    if (it.sheetName) {
      mergeOps.push({
        docId: it.id,
        data: {
          isDeleted: true,
          isPublished: false,
          splitBySheet: false,
          updatedBy: adminActor,
        },
      });
      nextById.set(it.id, {
        ...it,
        isDeleted: true,
        isPublished: false,
        splitBySheet: false,
        updatedBy: adminActor,
      });
    }
  });

  // Restore or create whole-file doc
  const wholeDocId = sanitizeDocId(`course_drive_${driveFileId}`);
  const existingWhole = nextById.get(wholeDocId);
  const rawFilename = sample.subtitle.replace(/\s*\[[^\]]+\]\s*$/, '').trim() || sample.title;
  const cleanTitle = stripFileExtension(rawFilename);

  const wholeItem: ContentCatalogItem = existingWhole
    ? {
        ...existingWhole,
        driveFileId,
        isDeleted: false,
        isPublished: true,
        splitBySheet: false,
        sheetName: undefined,
        updatedBy: adminActor,
      }
    : {
        id: wholeDocId,
        type: 'course',
        title: cleanTitle,
        subtitle: rawFilename,
        category: sample.category || inferCategoryFromFilename(rawFilename),
        sourceUrl: sample.sourceUrl,
        fileName: sample.fileName,
        isPublished: true,
        isDeleted: false,
        driveFileId,
        courseKey: normalizeCourseKey(cleanTitle),
        splitBySheet: false,
        sortOrder: sample.sortOrder,
        updatedBy: adminActor,
      };

  mergeOps.push({
    docId: wholeDocId,
    data: stripUndefinedFields({
      ...wholeItem,
      sheetName: null,
    }),
  });
  nextById.set(wholeDocId, wholeItem);

  try {
    await runResilientWrite(
      'Merge course sheets',
      async () => {
        const batch = writeBatch(firestore);
        mergeOps.forEach((op) => {
          batch.set(
            doc(firestore, 'contentCatalog', op.docId),
            { ...op.data, updatedAt: serverTimestamp() },
            { merge: true }
          );
        });
        await batch.commit();
      },
      mergeOps.map((op) => ({
        docPath: `contentCatalog/${op.docId}`,
        fields: op.data,
        merge: true,
        serverTimestampFields: ['updatedAt'],
      }))
    );
    const nextVersion = await bumpCatalogVersion(adminUid);
    return {
      mergedItems: Array.from(nextById.values()).sort(
        (a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)
      ),
      nextVersion,
    };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, 'contentCatalog', getCurrentUser());
  }
}

export async function seedFallbackCatalogItems(
  type: 'course' | 'qb',
  filenames: string[],
  folderUrl: string,
  existingItems: ContentCatalogItem[],
  adminActor: string,
  adminUid: string
): Promise<{
  mergedItems: ContentCatalogItem[];
  seededCount: number;
  nextVersion: number | null;
}> {
  const firestore = requireDb();
  const path = 'contentCatalog';
  const existingOfType = existingItems.filter((i) => i.type === type);
  const existingTitles = new Set(existingOfType.map((i) => i.title.trim().toLowerCase()));

  const seedOps: Array<{ docId: string; data: Record<string, unknown> }> = [];
  let seededCount = 0;
  let sortCursor = existingOfType.reduce((max, i) => Math.max(max, i.sortOrder), 0);
  const nextById = new Map<string, ContentCatalogItem>(
    existingItems.map((item) => [item.id, item])
  );

  filenames.forEach((filename) => {
    const cleanTitle = stripFileExtension(filename);
    if (existingTitles.has(cleanTitle.toLowerCase())) return;
    sortCursor += 1;
    const docId = buildCatalogDocIdFromFilename(type, filename);
    if (nextById.has(docId)) return;

    const item: ContentCatalogItem = {
      id: docId,
      type,
      title: cleanTitle,
      subtitle: filename,
      category: inferCategoryFromFilename(filename),
      sourceUrl: folderUrl,
      isPublished: true,
      sortOrder: sortCursor,
      updatedBy: adminActor,
    };
    seedOps.push({
      docId,
      data: stripUndefinedFields({ ...item }),
    });
    nextById.set(docId, item);
    seededCount += 1;
  });

  try {
    if (seededCount > 0) {
      await runResilientWrite(
        'Seed catalog items',
        async () => {
          const batch = writeBatch(firestore);
          seedOps.forEach((op) => {
            batch.set(doc(firestore, 'contentCatalog', op.docId), {
              ...op.data,
              updatedAt: serverTimestamp(),
            });
          });
          await batch.commit();
        },
        seedOps.map((op) => ({
          docPath: `contentCatalog/${op.docId}`,
          fields: op.data,
          merge: false,
          serverTimestampFields: ['updatedAt'],
        }))
      );
      const nextVersion = await bumpCatalogVersion(adminUid);
      return {
        mergedItems: Array.from(nextById.values()).sort(
          (a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)
        ),
        seededCount,
        nextVersion,
      };
    }
    return { mergedItems: existingItems, seededCount: 0, nextVersion: null };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

/* ============================================================
 * Exam Course Catalog (examCourseCatalog/{courseId})
 * ============================================================ */
function sanitizeExamSourceFiles(raw: unknown): ExamCourseSourceFile[] {
  if (!Array.isArray(raw)) return [];
  const byKey = new Map<string, ExamCourseSourceFile>();
  raw.forEach((entry) => {
    if (!entry || typeof entry !== 'object') return;
    const rec = entry as Record<string, unknown>;
    const sourceUrl = String(rec.sourceUrl ?? '').trim();
    const driveFileId =
      String(rec.driveFileId ?? '').trim() ||
      (sourceUrl && !sourceUrl.includes('/drive/folders/')
        ? (extractDriveFileId(sourceUrl) ?? '')
        : '');
    const key = driveFileId || sourceUrl;
    if (!key) return;
    const fileName = typeof rec.fileName === 'string' && rec.fileName.trim() ? rec.fileName.trim() : undefined;
    const modifiedTime =
      typeof rec.modifiedTime === 'string' && rec.modifiedTime.trim() ? rec.modifiedTime.trim() : undefined;
    const contentHash =
      typeof rec.contentHash === 'string' && rec.contentHash.trim() ? rec.contentHash.trim() : undefined;
    byKey.set(key, {
      driveFileId,
      sourceUrl,
      ...(fileName ? { fileName } : {}),
      ...(modifiedTime ? { modifiedTime } : {}),
      ...(contentHash ? { contentHash } : {}),
    });
  });
  return Array.from(byKey.values());
}

function serializeExamSourceFiles(files: ExamCourseSourceFile[]): Array<Record<string, string>> {
  return files.map((f) => ({
    driveFileId: f.driveFileId,
    sourceUrl: f.sourceUrl,
    ...(f.fileName ? { fileName: f.fileName } : {}),
    ...(f.modifiedTime ? { modifiedTime: f.modifiedTime } : {}),
    ...(f.contentHash ? { contentHash: f.contentHash } : {}),
  }));
}

function deriveCourseContentHash(
  explicitHash: string | undefined,
  sourceFiles: ExamCourseSourceFile[]
): string | undefined {
  const cleanExplicit = explicitHash?.trim();
  if (cleanExplicit) return cleanExplicit;
  const hashes = Array.from(
    new Set(sourceFiles.map((f) => f.contentHash?.trim() || '').filter(Boolean))
  ).sort();
  if (hashes.length === 0) return undefined;
  if (hashes.length === 1) return hashes[0];
  const joined = hashes.join('|');
  let h1 = 0x811c9dc5;
  for (let i = 0; i < joined.length; i += 1) {
    h1 ^= joined.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
  }
  return `multi_${hashes.length}_${h1.toString(16).padStart(8, '0')}`;
}

async function getNextExamCourseRevision(docId: string, hintRevision?: number): Promise<number> {
  if (typeof hintRevision === 'number' && Number.isFinite(hintRevision) && hintRevision >= 0) {
    return Math.floor(hintRevision) + 1;
  }
  try {
    const firestore = requireDb();
    const snap = await getDoc(doc(firestore, 'examCourseCatalog', docId));
    if (snap.exists()) {
      const cur = snap.data()?.revision;
      if (typeof cur === 'number' && Number.isFinite(cur) && cur >= 0) {
        return Math.floor(cur) + 1;
      }
    }
  } catch {
    // Default to revision 1 if existing doc cannot be read
  }
  return 1;
}

function sanitizeCourseExamSettings(raw: unknown): ExamCourseDefaultSettings | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out: ExamCourseDefaultSettings = {};
  if (obj.runningDateMode === 'same' || obj.runningDateMode === 'step') {
    out.runningDateMode = obj.runningDateMode;
  }
  if (typeof obj.startDate === 'string' && obj.startDate.trim()) {
    const cleanDate = normalizeIsoDate(obj.startDate);
    if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      out.startDate = cleanDate;
    }
  }
  if (typeof obj.stepDays === 'number' && Number.isFinite(obj.stepDays)) {
    out.stepDays = Math.max(0, Math.floor(obj.stepDays));
  }
  if (obj.durationMode === 'fixed' || obj.durationMode === 'perQuestion') {
    out.durationMode = obj.durationMode;
  }
  if (typeof obj.durationMinutes === 'number' && Number.isFinite(obj.durationMinutes)) {
    out.durationMinutes = Math.max(1, Math.round(obj.durationMinutes));
  }
  if (typeof obj.minutesPerQuestion === 'number' && Number.isFinite(obj.minutesPerQuestion)) {
    out.minutesPerQuestion = Math.min(5, Math.max(0.2, obj.minutesPerQuestion));
  }
  if (typeof obj.marksPerQuestion === 'number' && Number.isFinite(obj.marksPerQuestion)) {
    out.marksPerQuestion = Math.max(0, obj.marksPerQuestion);
  }
  if (typeof obj.negativeMark === 'number' && Number.isFinite(obj.negativeMark)) {
    out.negativeMark = Math.max(0, obj.negativeMark);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export async function fetchExamCourseCatalog(): Promise<ExamCourseCatalogItem[]> {
  const firestore = requireDb();
  const path = 'examCourseCatalog';
  try {
    const snap = await getDocs(collection(firestore, path));
    const items = snap.docs.map((d) => {
      const data = d.data();
      const sourceUrl = String(data.sourceUrl ?? '');
      const driveFileId =
        typeof data.driveFileId === 'string' && data.driveFileId.trim()
          ? data.driveFileId.trim()
          : undefined;
      const fileName =
        typeof data.fileName === 'string' && data.fileName.trim()
          ? data.fileName.trim()
          : undefined;
      const parsedSourceFiles = sanitizeExamSourceFiles(data.sourceFiles);
      const sourceFiles =
        parsedSourceFiles.length > 0
          ? parsedSourceFiles
          : driveFileId || sourceUrl.trim()
            ? [
                {
                  driveFileId:
                    driveFileId ||
                    (sourceUrl.trim() && !sourceUrl.includes('/drive/folders/')
                      ? (extractDriveFileId(sourceUrl) ?? '')
                      : ''),
                  sourceUrl: sourceUrl.trim(),
                  ...(fileName ? { fileName } : {}),
                },
              ]
            : undefined;
      const excelCourseId =
        typeof data.excelCourseId === 'string' && data.excelCourseId.trim()
          ? data.excelCourseId.trim()
          : undefined;
      const resolvedTheme = parseStoredCourseTheme(data.theme);
      const themeAccentHex =
        typeof data.themeAccentHex === 'string' && data.themeAccentHex.trim()
          ? data.themeAccentHex.trim()
          : resolvedTheme?.accent;
      const isPublished =
        typeof data.isPublished === 'boolean'
          ? data.isPublished
          : typeof data.isActive === 'boolean'
            ? data.isActive
            : true;
      const revision =
        typeof data.revision === 'number' && Number.isFinite(data.revision)
          ? Math.max(0, Math.floor(data.revision))
          : undefined;
      const contentHash =
        typeof data.contentHash === 'string' && data.contentHash.trim()
          ? data.contentHash.trim()
          : undefined;
      return {
        courseId: String(data.courseId ?? data.id ?? d.id),
        ...(excelCourseId ? { excelCourseId } : {}),
        title: String(data.title ?? ''),
        subtitle: String(data.subtitle ?? ''),
        description: String(data.description ?? ''),
        sourceUrl,
        driveFileId,
        fileName,
        sourceFiles,
        isPublished,
        isActive: typeof data.isActive === 'boolean' ? data.isActive : isPublished,
        defaultEnrolled: false,
        examCount:
          typeof data.examCount === 'number' && Number.isFinite(data.examCount)
            ? data.examCount
            : undefined,
        linkedBookIds: Array.isArray(data.linkedBookIds ?? data.ebookIds)
          ? Array.from(
              new Set<string>(
                ((data.linkedBookIds ?? data.ebookIds) as unknown[])
                  .map((v) => String(v ?? '').trim())
                  .filter(Boolean)
              )
            )
          : undefined,
        linkedBookTitles: Array.isArray(data.linkedBookTitles ?? data.ebookTitles)
          ? Array.from(
              new Set<string>(
                ((data.linkedBookTitles ?? data.ebookTitles) as unknown[])
                  .map((v) => String(v ?? '').trim())
                  .filter(Boolean)
              )
            )
          : undefined,
        theme: resolvedTheme,
        ...(sanitizeCourseExamSettings(data.examSettings)
          ? { examSettings: sanitizeCourseExamSettings(data.examSettings) }
          : {}),
        ...(themeAccentHex ? { themeAccentHex } : {}),
        ...(revision !== undefined ? { revision } : {}),
        ...(contentHash ? { contentHash } : {}),
        sortOrder: typeof data.sortOrder === 'number' ? data.sortOrder : 0,
        updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
        updatedAt: data.updatedAt ?? null,
      };
    });
    return items.sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
  } catch (error) {
    throw formatFirestoreError(error, OperationType.LIST, path, getCurrentUser());
  }
}

export async function saveExamCourse(
  input: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'>,
  adminEmail: string,
  adminUid: string
): Promise<{ courseId: string; nextVersion: number | null }> {
  const firestore = requireDb();
  const docId = sanitizeDocId(input.courseId);
  if (!docId) {
    throw new Error('Course ID is required.');
  }
  const cleanUrl = input.sourceUrl.trim();
  const urlExtractedFileId =
    cleanUrl && !cleanUrl.includes('/drive/folders/') ? (extractDriveFileId(cleanUrl) ?? '') : '';
  const driveFileId = cleanUrl ? (urlExtractedFileId || input.driveFileId?.trim() || '') : '';
  const baseSourceFiles = sanitizeExamSourceFiles(input.sourceFiles);
  if (driveFileId || cleanUrl) {
    const existingIdx = baseSourceFiles.findIndex(
      (f) => (driveFileId && f.driveFileId === driveFileId) || (cleanUrl && f.sourceUrl === cleanUrl)
    );
    const primaryEntry: ExamCourseSourceFile = {
      driveFileId,
      sourceUrl: cleanUrl,
      ...(input.fileName?.trim() ? { fileName: input.fileName.trim() } : {}),
    };
    if (existingIdx >= 0) {
      baseSourceFiles[existingIdx] = { ...baseSourceFiles[existingIdx], ...primaryEntry };
    } else {
      baseSourceFiles.unshift(primaryEntry);
    }
  }
  const linkedBookIds = Array.isArray(input.linkedBookIds)
    ? Array.from(new Set(input.linkedBookIds.map((id) => id.trim()).filter(Boolean)))
    : [];
  const linkedBookTitles = Array.isArray(input.linkedBookTitles)
    ? Array.from(new Set(input.linkedBookTitles.map((t) => t.trim()).filter(Boolean)))
    : [];
  const resolvedTheme = resolveCourseTheme(input.theme);
  const nextRevision = await getNextExamCourseRevision(docId, input.revision);
  const derivedHash = deriveCourseContentHash(input.contentHash, baseSourceFiles);
  const isActive = Boolean(input.isPublished);
  const path = `examCourseCatalog/${docId}`;
  const courseFields: Record<string, unknown> = {
    id: docId,
    courseId: docId,
    excelCourseId: input.excelCourseId?.trim() || null,
    title: input.title.trim(),
    subtitle: input.subtitle.trim(),
    description: input.description.trim(),
    sourceUrl: cleanUrl,
    driveFileId: driveFileId || null,
    fileName: input.fileName?.trim() || null,
    sourceFiles: serializeExamSourceFiles(baseSourceFiles),
    isPublished: isActive,
    isActive,
    defaultEnrolled: false,
    ...(typeof input.examCount === 'number' && Number.isFinite(input.examCount)
      ? { examCount: Math.max(0, Math.round(input.examCount)) }
      : {}),
    linkedBookIds,
    linkedBookTitles,
    theme: {
      accent: resolvedTheme.accent,
      tint: resolvedTheme.tint,
    },
    themeAccentHex: resolvedTheme.accent,
    ...(input.examSettings !== undefined
      ? { examSettings: sanitizeCourseExamSettings(input.examSettings) ?? null }
      : {}),
    revision: nextRevision,
    ...(derivedHash ? { contentHash: derivedHash } : {}),
    sortOrder: Number.isFinite(input.sortOrder) ? input.sortOrder : 0,
    updatedBy: adminEmail,
  };
  try {
    await runResilientWrite(
      'Saving exam course',
      () =>
        setDoc(
          doc(firestore, 'examCourseCatalog', docId),
          {
            ...courseFields,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields: courseFields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    const nextVersion = await bumpCatalogVersion(adminUid);
    return { courseId: docId, nextVersion };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

export async function updateExamCourseTheme(
  courseId: string,
  accentHex: string,
  adminEmail: string,
  adminUid: string
): Promise<{ theme: CourseTheme; nextVersion: number | null }> {
  const firestore = requireDb();
  const docId = sanitizeDocId(courseId);
  if (!docId) {
    throw new Error('Course ID is required.');
  }
  const theme = buildCourseTheme(accentHex);
  const path = `examCourseCatalog/${docId}`;
  const nextRevision = await getNextExamCourseRevision(docId);
  const themeFields: Record<string, unknown> = {
    id: docId,
    courseId: docId,
    theme: {
      accent: theme.accent,
      tint: theme.tint,
    },
    themeAccentHex: theme.accent,
    revision: nextRevision,
    updatedBy: adminEmail,
  };
  try {
    await runResilientWrite(
      'Saving course theme',
      () =>
        setDoc(
          doc(firestore, 'examCourseCatalog', docId),
          {
            ...themeFields,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields: themeFields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    let nextVersion: number | null = null;
    try {
      nextVersion = await bumpCatalogVersion(adminUid);
    } catch {
      nextVersion = null;
    }
    return { theme, nextVersion };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

export async function initializeDefaultExamCourseThemes(
  courses: ExamCourseCatalogItem[],
  adminEmail: string,
  adminUid: string
): Promise<{ updatedCount: number; nextVersion: number | null }> {
  const missing = courses.filter((c) => !c.theme?.accent);
  if (missing.length === 0) {
    return { updatedCount: 0, nextVersion: null };
  }
  const firestore = requireDb();
  const path = 'examCourseCatalog';
  try {
    const restWrites: RestWriteSpec[] = missing
      .map((c) => sanitizeDocId(c.courseId))
      .filter(Boolean)
      .map((docId) => ({
        docPath: `examCourseCatalog/${docId}`,
        fields: {
          id: docId,
          courseId: docId,
          theme: {
            accent: DEFAULT_COURSE_THEME.accent,
            tint: DEFAULT_COURSE_THEME.tint,
          },
          themeAccentHex: DEFAULT_COURSE_THEME.accent,
          updatedBy: adminEmail,
        },
        merge: true,
        serverTimestampFields: ['updatedAt'],
      }));

    await runResilientWrite(
      'Initializing default themes',
      async () => {
        for (let i = 0; i < missing.length; i += 400) {
          const chunk = missing.slice(i, i + 400);
          const batch = writeBatch(firestore);
          chunk.forEach((c) => {
            const docId = sanitizeDocId(c.courseId);
            if (!docId) return;
            batch.set(
              doc(firestore, 'examCourseCatalog', docId),
              {
                id: docId,
                courseId: docId,
                theme: {
                  accent: DEFAULT_COURSE_THEME.accent,
                  tint: DEFAULT_COURSE_THEME.tint,
                },
                themeAccentHex: DEFAULT_COURSE_THEME.accent,
                updatedBy: adminEmail,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          });
          await batch.commit();
        }
      },
      restWrites
    );
    let nextVersion: number | null = null;
    try {
      nextVersion = await bumpCatalogVersion(adminUid);
    } catch {
      nextVersion = null;
    }
    return { updatedCount: missing.length, nextVersion };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

export async function toggleCoursePublished(
  courseId: string,
  isPublished: boolean,
  adminEmail: string,
  adminUid: string
): Promise<number | null> {
  const firestore = requireDb();
  const docId = sanitizeDocId(courseId);
  const path = `examCourseCatalog/${docId}`;
  const nextRevision = await getNextExamCourseRevision(docId);
  try {
    await runResilientWrite(
      'Updating course status',
      () =>
        updateDoc(doc(firestore, 'examCourseCatalog', docId), {
          id: docId,
          isPublished,
          isActive: isPublished,
          revision: nextRevision,
          updatedBy: adminEmail,
          updatedAt: serverTimestamp(),
        }),
      [
        {
          docPath: path,
          fields: { id: docId, isPublished, isActive: isPublished, revision: nextRevision, updatedBy: adminEmail },
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    return await bumpCatalogVersion(adminUid);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

export async function deleteExamCourse(
  courseId: string,
  adminUid: string,
  cascadeExamIds: string[] = []
): Promise<number | null> {
  const firestore = requireDb();
  const docId = sanitizeDocId(courseId);
  const path = `examCourseCatalog/${docId}`;
  const cleanExamIds = Array.from(
    new Set(cascadeExamIds.map((id) => sanitizeDocId(id)).filter(Boolean))
  );

  try {
    if (cleanExamIds.length === 0) {
      await runResilientWrite(
        'Deleting exam course',
        () => deleteDoc(doc(firestore, 'examCourseCatalog', docId)),
        [{ docPath: path, deleteDoc: true }]
      );
    } else {
      const targets: Array<{ collectionName: 'examCourseCatalog' | 'examControls'; docId: string }> = [
        { collectionName: 'examCourseCatalog', docId },
        ...cleanExamIds.map((eid) => ({ collectionName: 'examControls' as const, docId: eid })),
      ];
      for (let i = 0; i < targets.length; i += 400) {
        const slice = targets.slice(i, i + 400);
        await runResilientWrite(
          'Deleting exam course and its exams',
          async () => {
            const batch = writeBatch(firestore);
            slice.forEach((t) => {
              batch.delete(doc(firestore, t.collectionName, t.docId));
            });
            await batch.commit();
          },
          slice.map((t) => ({
            docPath: `${t.collectionName}/${t.docId}`,
            deleteDoc: true,
          }))
        );
      }
    }
    return await bumpCatalogVersion(adminUid);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.DELETE, path, getCurrentUser());
  }
}

export async function pruneMissingDriveExamData(
  courseIds: string[],
  examIds: string[],
  adminUid: string,
  rawExamDocIds?: string[]
): Promise<number | null> {
  const firestore = requireDb();
  const cleanCourseIds = Array.from(new Set(courseIds.map((id) => sanitizeDocId(id)).filter(Boolean)));
  const cleanExamDocIds = Array.from(
    new Set(
      [
        ...examIds.map((id) => sanitizeDocId(id)),
        ...(rawExamDocIds ?? []).map((id) => String(id ?? '').trim()),
      ].filter(Boolean)
    )
  );
  const targets: Array<{ collectionName: 'examCourseCatalog' | 'examControls'; docId: string }> = [
    ...cleanCourseIds.map((cid) => ({ collectionName: 'examCourseCatalog' as const, docId: cid })),
    ...cleanExamDocIds.map((eid) => ({ collectionName: 'examControls' as const, docId: eid })),
  ];
  if (targets.length === 0) return null;

  try {
    for (let i = 0; i < targets.length; i += 400) {
      const slice = targets.slice(i, i + 400);
      await runResilientWrite(
        'Cleanup missing exam catalog items',
        async () => {
          const batch = writeBatch(firestore);
          slice.forEach((t) => {
            batch.delete(doc(firestore, t.collectionName, t.docId));
          });
          await batch.commit();
        },
        slice.map((t) => ({
          docPath: `${t.collectionName}/${t.docId}`,
          deleteDoc: true,
        }))
      );
    }
    return await bumpCatalogVersion(adminUid);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.DELETE, 'examControls', getCurrentUser());
  }
}

/* ============================================================
 * Exam Default Settings (appConfig/examDefaults)
 * ============================================================ */
export async function fetchExamDefaults(): Promise<ExamDefaultsConfig> {
  const firestore = requireDb();
  const path = 'appConfig/examDefaults';
  try {
    const snap = await getDoc(doc(firestore, 'appConfig', 'examDefaults'));
    if (!snap.exists()) {
      return { ...DEFAULT_EXAM_DEFAULTS };
    }
    const data = snap.data();
    return {
      durationMinutes:
        typeof data.durationMinutes === 'number' &&
        Number.isFinite(data.durationMinutes) &&
        data.durationMinutes >= 1
          ? data.durationMinutes
          : DEFAULT_EXAM_DEFAULTS.durationMinutes,
      marksPerQuestion:
        typeof data.marksPerQuestion === 'number' &&
        Number.isFinite(data.marksPerQuestion) &&
        data.marksPerQuestion >= 0
          ? data.marksPerQuestion
          : DEFAULT_EXAM_DEFAULTS.marksPerQuestion,
      negativeMark:
        typeof data.negativeMark === 'number' &&
        Number.isFinite(data.negativeMark) &&
        data.negativeMark >= 0
          ? data.negativeMark
          : typeof data.negativeMarkPerWrong === 'number' &&
              Number.isFinite(data.negativeMarkPerWrong) &&
              data.negativeMarkPerWrong >= 0
            ? data.negativeMarkPerWrong
            : DEFAULT_EXAM_DEFAULTS.negativeMark,
    };
  } catch (error) {
    console.warn('Could not fetch exam defaults, using built-in defaults:', error);
    return { ...DEFAULT_EXAM_DEFAULTS };
  }
}

export async function saveExamDefaults(
  defaults: ExamDefaultsConfig,
  adminEmail: string,
  adminUid: string
): Promise<{ saved: ExamDefaultsConfig; nextVersion: number | null }> {
  const firestore = requireDb();
  const path = 'appConfig/examDefaults';
  const saved: ExamDefaultsConfig = {
    durationMinutes:
      Number.isFinite(defaults.durationMinutes) && defaults.durationMinutes >= 1
        ? Math.round(defaults.durationMinutes)
        : DEFAULT_EXAM_DEFAULTS.durationMinutes,
    marksPerQuestion:
      Number.isFinite(defaults.marksPerQuestion) && defaults.marksPerQuestion >= 0
        ? defaults.marksPerQuestion
        : DEFAULT_EXAM_DEFAULTS.marksPerQuestion,
    negativeMark:
      Number.isFinite(defaults.negativeMark) && defaults.negativeMark >= 0
        ? defaults.negativeMark
        : DEFAULT_EXAM_DEFAULTS.negativeMark,
  };
  const payloadFields: Record<string, unknown> = {
    durationMinutes: saved.durationMinutes,
    marksPerQuestion: saved.marksPerQuestion,
    negativeMark: saved.negativeMark,
    negativeMarkPerWrong: saved.negativeMark,
    updatedBy: adminEmail,
  };
  try {
    await runResilientWrite(
      'Save exam defaults',
      () =>
        setDoc(
          doc(firestore, 'appConfig', 'examDefaults'),
          {
            ...payloadFields,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields: payloadFields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    const nextVersion = await bumpCatalogVersion(adminUid);
    return { saved, nextVersion };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

/* ============================================================
 * Exam Controls & Routine (examControls/{examId})
 * ============================================================ */
export async function fetchExamControls(): Promise<ExamControlItem[]> {
  const firestore = requireDb();
  const path = 'examControls';
  try {
    const snap = await getDocs(collection(firestore, path));
    const items = snap.docs.map((d) => {
      const data = d.data();
      const rawStatus = String(data.status ?? 'Upcoming');
      const storedStatus: ExamStatus =
        rawStatus === 'Running' || rawStatus === 'Archive' || rawStatus === 'Upcoming'
          ? rawStatus
          : 'Upcoming';
      const fallbackSingleDate = normalizeIsoDate(data.runningDate || data.examDate || '');
      const runningDates = normalizeRunningDates(data.runningDates, fallbackSingleDate);
      const runningDate =
        runningDates.length > 0 ? resolvePrimaryRunningDate(runningDates) : fallbackSingleDate;
      const examDate = runningDate || normalizeIsoDate(data.examDate || '');
      const questionCount =
        typeof data.questionCount === 'number' ? data.questionCount : undefined;
      const manualArchive = Boolean(data.manualArchive);
      const status = resolveExamStatusByDates(
        manualArchive || runningDates.length === 0 ? storedStatus : 'Upcoming',
        runningDates,
        undefined,
        questionCount
      );
      const subject = String(data.subject ?? data.subgroup ?? '').trim() || 'General';
      const primaryCourseId = String(data.courseId ?? '').trim();
      const rawCourseIds = Array.isArray(data.courseIds)
        ? data.courseIds.map((c) => sanitizeDocId(String(c ?? ''))).filter(Boolean)
        : [];
      const courseIds = Array.from(
        new Set([primaryCourseId ? sanitizeDocId(primaryCourseId) : '', ...rawCourseIds].filter(Boolean))
      );
      const sourceUrl =
        typeof data.sourceUrl === 'string' && data.sourceUrl.trim()
          ? data.sourceUrl.trim()
          : undefined;
      const negativeMarkValue =
        typeof data.negativeMark === 'number'
          ? data.negativeMark
          : typeof data.negativeMarkPerWrong === 'number'
            ? data.negativeMarkPerWrong
            : undefined;
      const isPublished =
        typeof data.isPublished === 'boolean'
          ? data.isPublished
          : typeof data.isActive === 'boolean'
            ? data.isActive
            : true;
      return {
        docId: d.id,
        examId: String(data.examId ?? data.id ?? d.id),
        courseId: primaryCourseId || courseIds[0] || '',
        courseIds: courseIds.length > 0 ? courseIds : undefined,
        title: String(data.title ?? ''),
        subject,
        serialNumber: typeof data.serialNumber === 'number' ? data.serialNumber : 1,
        status,
        storedStatus,
        manualArchive,
        runningDate,
        examDate,
        runningDates,
        hasExplicitDate:
          typeof data.hasExplicitDate === 'boolean'
            ? data.hasExplicitDate
            : runningDates.length > 0 || Boolean(runningDate),
        ...(typeof data.excelRunningDate === 'string' && data.excelRunningDate.trim()
          ? { excelRunningDate: normalizeIsoDate(data.excelRunningDate) }
          : {}),
        adminScheduleOverride: Boolean(data.adminScheduleOverride),
        startTime: String(data.startTime ?? ''),
        endTime: String(data.endTime ?? ''),
        durationMinutes:
          typeof data.durationMinutes === 'number'
            ? data.durationMinutes
            : typeof data.duration === 'number'
              ? data.duration
              : undefined,
        marksPerQuestion:
          typeof data.marksPerQuestion === 'number' ? data.marksPerQuestion : undefined,
        negativeMark: negativeMarkValue,
        negativeMarkPerWrong: negativeMarkValue,
        sheetName:
          typeof data.sheetName === 'string' && data.sheetName.trim()
            ? data.sheetName.trim()
            : undefined,
        questionCount,
        sourceUrl,
        driveFileId:
          typeof data.driveFileId === 'string' && data.driveFileId.trim()
            ? data.driveFileId.trim()
            : undefined,
        fileName:
          typeof data.fileName === 'string' && data.fileName.trim()
            ? data.fileName.trim()
            : undefined,
        syllabus: String(data.syllabus ?? ''),
        instruction: typeof data.instruction === 'string' ? data.instruction : '',
        isPublished,
        isActive: typeof data.isActive === 'boolean' ? data.isActive : isPublished,
        updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
        updatedAt: data.updatedAt ?? null,
      };
    });
    return items.sort(
      (a, b) => a.courseId.localeCompare(b.courseId) || a.serialNumber - b.serialNumber
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.LIST, path, getCurrentUser());
  }
}

export async function saveExamControl(
  input: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'>,
  adminEmail: string,
  adminUid: string,
  options?: { dateExplicitlyCleared?: boolean }
): Promise<{
  examId: string;
  status: ExamStatus;
  runningDate: string;
  runningDates: string[];
  nextVersion: number | null;
}> {
  const firestore = requireDb();
  const docId = sanitizeDocId(input.examId);
  const sanitizedCourseId = sanitizeDocId(input.courseId);
  const sanitizedCourseIds = Array.from(
    new Set(
      [
        sanitizedCourseId,
        ...(Array.isArray(input.courseIds) ? input.courseIds.map((c) => sanitizeDocId(c)) : []),
      ].filter(Boolean)
    )
  );
  if (!docId) {
    throw new Error('Exam ID is required.');
  }
  const cleanSubject = input.subject.trim() || 'General';
  const normalizedDates = normalizeRunningDates(
    input.runningDates,
    input.runningDate || input.examDate
  );
  const primaryDate = resolvePrimaryRunningDate(normalizedDates);
  const dateExplicitlyCleared = Boolean(
    options?.dateExplicitlyCleared || (input.hasExplicitDate === true && normalizedDates.length === 0)
  );
  const hasExplicitDate = normalizedDates.length > 0 || dateExplicitlyCleared;
  const manualArchive =
    input.manualArchive !== undefined
      ? Boolean(input.manualArchive)
      : input.status === 'Archive' && normalizedDates.length === 0;
  const effectiveExplicitStatus =
    input.manualArchive === true
      ? 'Archive'
      : input.manualArchive === false && input.status === 'Archive'
        ? 'Upcoming'
        : input.status;
  const computedStatus = resolveExamStatusByDates(
    effectiveExplicitStatus,
    normalizedDates,
    undefined,
    typeof input.questionCount === 'number' ? input.questionCount : undefined
  );
  const adminScheduleOverride =
    input.adminScheduleOverride !== undefined
      ? Boolean(input.adminScheduleOverride)
      : true;
  const negativeMarkValue =
    typeof input.negativeMark === 'number' && Number.isFinite(input.negativeMark)
      ? input.negativeMark
      : typeof input.negativeMarkPerWrong === 'number' && Number.isFinite(input.negativeMarkPerWrong)
        ? input.negativeMarkPerWrong
        : DEFAULT_EXAM_DEFAULTS.negativeMark;
  const durationValue =
    typeof input.durationMinutes === 'number' && Number.isFinite(input.durationMinutes)
      ? input.durationMinutes
      : DEFAULT_EXAM_DEFAULTS.durationMinutes;
  const marksValue =
    typeof input.marksPerQuestion === 'number' && Number.isFinite(input.marksPerQuestion)
      ? input.marksPerQuestion
      : DEFAULT_EXAM_DEFAULTS.marksPerQuestion;
  const isActive = Boolean(input.isPublished);
  const path = `examControls/${docId}`;
  const payloadFields: Record<string, unknown> = {
    id: docId,
    examId: docId,
    courseId: sanitizedCourseId || sanitizedCourseIds[0] || '',
    courseIds: sanitizedCourseIds,
    title: input.title.trim(),
    subject: cleanSubject,
    subgroup: cleanSubject,
    serialNumber: Number.isFinite(input.serialNumber) ? input.serialNumber : 1,
    status: computedStatus,
    manualArchive,
    ...(normalizedDates.length > 0 || dateExplicitlyCleared
      ? {
          runningDates: normalizedDates,
          runningDate: primaryDate,
          examDate: primaryDate,
        }
      : {}),
    hasExplicitDate,
    adminScheduleOverride,
    startTime: input.startTime.trim(),
    endTime: input.endTime.trim(),
    durationMinutes: durationValue,
    duration: durationValue,
    marksPerQuestion: marksValue,
    negativeMark: negativeMarkValue,
    negativeMarkPerWrong: negativeMarkValue,
    sheetName: input.sheetName?.trim() || null,
    questionCount:
      typeof input.questionCount === 'number' && Number.isFinite(input.questionCount)
        ? input.questionCount
        : null,
    ...(input.sourceUrl?.trim() ? { sourceUrl: input.sourceUrl.trim() } : {}),
    ...(input.driveFileId?.trim() ? { driveFileId: input.driveFileId.trim() } : {}),
    ...(input.fileName?.trim() ? { fileName: input.fileName.trim() } : {}),
    syllabus: input.syllabus.trim(),
    instruction: (input.instruction ?? '').trim(),
    isPublished: isActive,
    isActive,
    updatedBy: adminEmail,
  };
  try {
    await runResilientWrite(
      'Save exam',
      () =>
        setDoc(
          doc(firestore, 'examControls', docId),
          {
            ...payloadFields,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields: payloadFields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    const nextVersion = await bumpCatalogVersion(adminUid);
    return {
      examId: docId,
      status: computedStatus,
      runningDate: primaryDate,
      runningDates: normalizedDates,
      nextVersion,
    };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

export async function updateExamStatus(
  examId: string,
  status: ExamStatus,
  adminEmail: string,
  adminUid: string
): Promise<number | null> {
  const firestore = requireDb();
  const docId = sanitizeDocId(examId);
  const path = `examControls/${docId}`;
  try {
    await runResilientWrite(
      'Update exam status',
      () =>
        updateDoc(doc(firestore, 'examControls', docId), {
          id: docId,
          status,
          manualArchive: status === 'Archive',
          adminScheduleOverride: true,
          updatedBy: adminEmail,
          updatedAt: serverTimestamp(),
        }),
      [
        {
          docPath: path,
          fields: {
            id: docId,
            status,
            manualArchive: status === 'Archive',
            adminScheduleOverride: true,
            updatedBy: adminEmail,
          },
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    return await bumpCatalogVersion(adminUid);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

export interface BulkExamControlUpdates {
  runningDate?: string;
  runningDateMode?: 'same' | 'step';
  stepDays?: number;
  appendRunningDate?: boolean;
  clearRunningDates?: boolean;
  autoSerialStart?: number;
  status?: ExamStatus;
  durationMinutes?: number;
  durationMode?: 'fixed' | 'perQuestion';
  minutesPerQuestion?: number;
  marksPerQuestion?: number;
  negativeMark?: number;
  isPublished?: boolean;
  adminScheduleOverride?: boolean;
}

export async function bulkUpdateExamControls(params: {
  exams: ExamControlItem[];
  updates: BulkExamControlUpdates;
  adminEmail: string;
  adminUid: string;
}): Promise<{ updatedExams: ExamControlItem[]; nextVersion: number | null }> {
  if (params.exams.length === 0) {
    return { updatedExams: [], nextVersion: null };
  }
  const firestore = requireDb();
  const path = 'examControls';

  const dateUpdateRequested =
    Boolean(params.updates.clearRunningDates) || params.updates.runningDate !== undefined;
  const dateMode = params.updates.runningDateMode === 'step' ? 'step' : 'same';
  const stepDays =
    typeof params.updates.stepDays === 'number' && Number.isFinite(params.updates.stepDays)
      ? Math.max(0, Math.floor(params.updates.stepDays))
      : 1;
  const appendRunningDate = Boolean(params.updates.appendRunningDate);
  const autoSerialStart =
    typeof params.updates.autoSerialStart === 'number' &&
    Number.isFinite(params.updates.autoSerialStart)
      ? Math.max(1, Math.floor(params.updates.autoSerialStart))
      : undefined;

  const updatedExams: ExamControlItem[] = params.exams.map((ex, index) => {
    const existingDates = normalizeRunningDates(ex.runningDates, ex.runningDate || ex.examDate);
    let nextDates = existingDates;
    let nextPrimaryDate =
      existingDates.length > 0
        ? resolvePrimaryRunningDate(existingDates)
        : normalizeIsoDate(ex.runningDate || ex.examDate);

    if (params.updates.clearRunningDates) {
      nextDates = [];
      nextPrimaryDate = '';
    } else if (params.updates.runningDate !== undefined) {
      const baseDate = normalizeIsoDate(params.updates.runningDate);
      if (baseDate) {
        const assignedDate =
          dateMode === 'step' ? addDaysToDateString(baseDate, index * stepDays) : baseDate;
        nextDates = appendRunningDate
          ? normalizeRunningDates([...existingDates, assignedDate])
          : normalizeRunningDates([assignedDate]);
        nextPrimaryDate = resolvePrimaryRunningDate(nextDates);
      } else {
        nextDates = [];
        nextPrimaryDate = '';
      }
    }

    const nextSerialNumber =
      autoSerialStart !== undefined ? autoSerialStart + index : ex.serialNumber;

    let nextStatus: ExamStatus = ex.status;
    let nextManualArchive = Boolean(ex.manualArchive);
    if (params.updates.clearRunningDates) {
      nextManualArchive = params.updates.status === 'Archive';
      nextStatus =
        params.updates.status === 'Archive' ? 'Archive' : (params.updates.status ?? 'Upcoming');
    } else if (params.updates.status !== undefined) {
      if (params.updates.status === 'Archive') {
        nextManualArchive = true;
        nextStatus = 'Archive';
      } else if (dateUpdateRequested) {
        nextManualArchive = false;
        nextStatus = resolveExamStatusByDates(
          params.updates.status,
          nextDates,
          undefined,
          ex.questionCount
        );
      } else {
        nextManualArchive = false;
        nextStatus = params.updates.status;
      }
    } else if (dateUpdateRequested) {
      nextManualArchive = false;
      nextStatus = resolveExamStatusByDates('Upcoming', nextDates, undefined, ex.questionCount);
    }

    let durationMinutes = ex.durationMinutes ?? DEFAULT_EXAM_DEFAULTS.durationMinutes;
    if (params.updates.durationMode === 'perQuestion') {
      const rawMpq = params.updates.minutesPerQuestion;
      const mpq =
        typeof rawMpq === 'number' && Number.isFinite(rawMpq)
          ? Math.min(5, Math.max(0.2, rawMpq))
          : 0.5;
      if (typeof ex.questionCount === 'number' && ex.questionCount > 0) {
        durationMinutes = Math.max(1, Math.round(ex.questionCount * mpq));
      }
    } else if (
      params.updates.durationMinutes !== undefined &&
      Number.isFinite(params.updates.durationMinutes)
    ) {
      durationMinutes = Math.max(1, params.updates.durationMinutes);
    }

    const marksPerQuestion =
      params.updates.marksPerQuestion !== undefined &&
      Number.isFinite(params.updates.marksPerQuestion)
        ? Math.max(0, params.updates.marksPerQuestion)
        : (ex.marksPerQuestion ?? DEFAULT_EXAM_DEFAULTS.marksPerQuestion);

    const negativeMark =
      params.updates.negativeMark !== undefined && Number.isFinite(params.updates.negativeMark)
        ? Math.max(0, params.updates.negativeMark)
        : (ex.negativeMark ?? DEFAULT_EXAM_DEFAULTS.negativeMark);

    const isPublished =
      params.updates.isPublished !== undefined ? params.updates.isPublished : ex.isPublished;

    const adminScheduleOverride =
      params.updates.adminScheduleOverride !== undefined
        ? params.updates.adminScheduleOverride
        : dateUpdateRequested || params.updates.status !== undefined
          ? true
          : Boolean(ex.adminScheduleOverride);

    return {
      ...ex,
      serialNumber: nextSerialNumber,
      runningDates: nextDates,
      runningDate: nextPrimaryDate,
      examDate: nextPrimaryDate,
      hasExplicitDate: dateUpdateRequested
        ? true
        : Boolean(ex.hasExplicitDate || nextDates.length > 0),
      status: nextStatus,
      storedStatus: nextStatus,
      manualArchive: nextManualArchive,
      durationMinutes,
      marksPerQuestion,
      negativeMark,
      negativeMarkPerWrong: negativeMark,
      isPublished,
      isActive: isPublished,
      adminScheduleOverride,
      updatedBy: params.adminEmail,
    };
  });

  const writes = updatedExams.map((ex) => {
    const docId = ex.docId?.trim() || sanitizeDocId(ex.examId);
    const negVal = ex.negativeMark ?? DEFAULT_EXAM_DEFAULTS.negativeMark;
    const durVal = ex.durationMinutes ?? DEFAULT_EXAM_DEFAULTS.durationMinutes;
    const marksVal = ex.marksPerQuestion ?? DEFAULT_EXAM_DEFAULTS.marksPerQuestion;
    const isActive = Boolean(ex.isPublished);
    const normalizedDates = normalizeRunningDates(ex.runningDates, ex.runningDate || ex.examDate);
    const fields: Record<string, unknown> = {
      id: docId,
      examId: docId,
      serialNumber: ex.serialNumber,
      ...(dateUpdateRequested || normalizedDates.length > 0
        ? {
            runningDates: normalizedDates,
            runningDate: ex.runningDate,
            examDate: ex.examDate,
          }
        : {}),
      hasExplicitDate: Boolean(ex.hasExplicitDate || normalizedDates.length > 0),
      status: ex.status,
      manualArchive: Boolean(ex.manualArchive),
      durationMinutes: durVal,
      duration: durVal,
      marksPerQuestion: marksVal,
      negativeMark: negVal,
      negativeMarkPerWrong: negVal,
      isPublished: isActive,
      isActive,
      adminScheduleOverride: Boolean(ex.adminScheduleOverride),
      updatedBy: params.adminEmail,
    };
    return { docId, fields };
  });

  try {
    const BATCH_LIMIT = 400;
    for (let i = 0; i < writes.length; i += BATCH_LIMIT) {
      const chunk = writes.slice(i, i + BATCH_LIMIT);
      await runResilientWrite(
        'Bulk update exam controls',
        async () => {
          const batch = writeBatch(firestore);
          chunk.forEach(({ docId, fields }) => {
            batch.set(
              doc(firestore, 'examControls', docId),
              { ...fields, updatedAt: serverTimestamp() },
              { merge: true }
            );
          });
          await batch.commit();
        },
        chunk.map(({ docId, fields }) => ({
          docPath: `examControls/${docId}`,
          fields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        }))
      );
    }
    const nextVersion = await bumpCatalogVersion(params.adminUid);
    return { updatedExams, nextVersion };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

export async function syncDailyExamStatuses(
  exams: ExamControlItem[],
  adminEmail: string,
  adminUid: string
): Promise<{ updatedCount: number; nextVersion: number | null }> {
  const firestore = requireDb();
  const stale = exams.filter((ex) => ex.storedStatus && ex.storedStatus !== ex.status);
  if (stale.length === 0) {
    return { updatedCount: 0, nextVersion: null };
  }

  const updates = stale.map((ex) => {
    const docId = ex.docId?.trim() || sanitizeDocId(ex.examId);
    const normalizedDates = normalizeRunningDates(ex.runningDates, ex.runningDate || ex.examDate);
    const primaryDate =
      normalizedDates.length > 0
        ? resolvePrimaryRunningDate(normalizedDates)
        : normalizeIsoDate(ex.runningDate || ex.examDate);
    return {
      docId,
      fields: {
        id: docId,
        status: ex.status,
        ...(normalizedDates.length > 0
          ? {
              runningDates: normalizedDates,
              runningDate: primaryDate,
              examDate: primaryDate,
            }
          : {}),
        updatedBy: adminEmail,
      },
    };
  });

  try {
    await runResilientWrite(
      'Sync daily exam statuses',
      async () => {
        const batch = writeBatch(firestore);
        updates.forEach((u) => {
          batch.set(
            doc(firestore, 'examControls', u.docId),
            {
              ...u.fields,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        });
        await batch.commit();
      },
      updates.map((u) => ({
        docPath: `examControls/${u.docId}`,
        fields: u.fields,
        merge: true,
        serverTimestampFields: ['updatedAt'],
      }))
    );
    const nextVersion = await bumpCatalogVersion(adminUid);
    return { updatedCount: stale.length, nextVersion };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, 'examControls', getCurrentUser());
  }
}

export async function toggleExamControlPublished(
  examId: string,
  isPublished: boolean,
  adminEmail: string,
  adminUid: string
): Promise<number | null> {
  const firestore = requireDb();
  const docId = sanitizeDocId(examId);
  const path = `examControls/${docId}`;
  try {
    await runResilientWrite(
      'Toggle exam visibility',
      () =>
        updateDoc(doc(firestore, 'examControls', docId), {
          id: docId,
          isPublished,
          isActive: isPublished,
          updatedBy: adminEmail,
          updatedAt: serverTimestamp(),
        }),
      [
        {
          docPath: path,
          fields: { id: docId, isPublished, isActive: isPublished, updatedBy: adminEmail },
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    return await bumpCatalogVersion(adminUid);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

export async function deleteExamControl(examId: string, adminUid: string): Promise<number | null> {
  const firestore = requireDb();
  const docId = sanitizeDocId(examId);
  const path = `examControls/${docId}`;
  try {
    await runResilientWrite(
      'Delete exam',
      () => deleteDoc(doc(firestore, 'examControls', docId)),
      [{ docPath: path, deleteDoc: true }]
    );
    return await bumpCatalogVersion(adminUid);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.DELETE, path, getCurrentUser());
  }
}

export async function syncExamCourseCounts(
  courses: ExamCourseCatalogItem[],
  examControls: ExamControlItem[],
  adminEmail: string
): Promise<ExamCourseCatalogItem[]> {
  if (courses.length === 0) return courses;
  const firestore = requireDb();

  const normalizeKey = (raw: string) =>
    raw
      .trim()
      .toLowerCase()
      .replace(/^exam_course_/, '')
      .replace(/[^a-z0-9\u0980-\u09FF]+/g, '');

  const courseLookup = new Map<string, string>();
  courses.forEach((c) => {
    courseLookup.set(c.courseId, c.courseId);
    courseLookup.set(c.courseId.toLowerCase(), c.courseId);
    const nk = normalizeKey(c.courseId);
    if (nk) courseLookup.set(nk, c.courseId);
    if (c.excelCourseId?.trim()) {
      const exId = c.excelCourseId.trim();
      courseLookup.set(exId, c.courseId);
      courseLookup.set(exId.toLowerCase(), c.courseId);
      const ne = normalizeKey(exId);
      if (ne) courseLookup.set(ne, c.courseId);
    }
    const nt = normalizeKey(c.title);
    if (nt && !courseLookup.has(nt)) courseLookup.set(nt, c.courseId);
  });

  const activeCounts = new Map<string, number>();
  courses.forEach((c) => activeCounts.set(c.courseId, 0));

  examControls.forEach((ex) => {
    if (ex.isPublished === false) return;
    const rawRefs =
      ex.courseIds && ex.courseIds.length > 0 ? ex.courseIds : [ex.courseId];
    const resolvedSet = new Set<string>();
    rawRefs.forEach((rawRef) => {
      const raw = rawRef.trim();
      if (!raw) return;
      const resolved =
        courseLookup.get(raw) ||
        courseLookup.get(raw.toLowerCase()) ||
        courseLookup.get(normalizeKey(raw));
      if (resolved) resolvedSet.add(resolved);
    });
    resolvedSet.forEach((resolved) => {
      activeCounts.set(resolved, (activeCounts.get(resolved) ?? 0) + 1);
    });
  });

  const staleCourses = courses.filter((c) => c.examCount !== (activeCounts.get(c.courseId) ?? 0));
  if (staleCourses.length === 0) return courses;

  const updates = staleCourses.map((c) => ({
    docId: sanitizeDocId(c.courseId),
    fields: {
      examCount: activeCounts.get(c.courseId) ?? 0,
      updatedBy: adminEmail,
    },
  }));
  await runResilientWrite(
    'Sync exam course counts',
    async () => {
      const batch = writeBatch(firestore);
      updates.forEach((u) => {
        batch.set(
          doc(firestore, 'examCourseCatalog', u.docId),
          { ...u.fields, updatedAt: serverTimestamp() },
          { merge: true }
        );
      });
      await batch.commit();
    },
    updates.map((u) => ({
      docPath: `examCourseCatalog/${u.docId}`,
      fields: u.fields,
      merge: true,
      serverTimestampFields: ['updatedAt'],
    }))
  );

  return courses.map((c) => ({
    ...c,
    examCount: activeCounts.get(c.courseId) ?? 0,
  }));
}

export async function importParsedExamWorkbook(
  parsedCourses: Omit<ExamCourseCatalogItem, 'updatedAt' | 'updatedBy'>[],
  parsedExams: Omit<ExamControlItem, 'updatedAt' | 'updatedBy'>[],
  adminEmail: string,
  adminUid: string,
  examCountsByCourse?: Map<string, number>
): Promise<number | null> {
  const firestore = requireDb();
  const path = 'examCourseCatalog & examControls';
  try {
    const writes: Array<{
      col: 'examCourseCatalog' | 'examControls';
      docId: string;
      data: Record<string, unknown>;
    }> = [];

    const fallbackCounts = new Map<string, number>();
    parsedExams.forEach((ex) => {
      if (ex.isPublished === false) return;
      const cids = Array.from(
        new Set(
          (ex.courseIds && ex.courseIds.length > 0 ? ex.courseIds : [ex.courseId])
            .map((c) => sanitizeDocId(c))
            .filter(Boolean)
        )
      );
      cids.forEach((cid) => {
        fallbackCounts.set(cid, (fallbackCounts.get(cid) ?? 0) + 1);
      });
    });

    const existingRevisions = new Map<string, number>();
    const missingHintIds = parsedCourses
      .map((c) => sanitizeDocId(c.courseId))
      .filter((cid) => cid && typeof parsedCourses.find((pc) => sanitizeDocId(pc.courseId) === cid)?.revision !== 'number');
    if (missingHintIds.length > 0) {
      try {
        const existingSnap = await getDocs(collection(firestore, 'examCourseCatalog'));
        existingSnap.docs.forEach((d) => {
          const rev = d.data()?.revision;
          if (typeof rev === 'number' && Number.isFinite(rev) && rev >= 0) {
            existingRevisions.set(d.id, Math.floor(rev));
          }
        });
      } catch {
        // Fallback to revision 1 if listing existing docs fails
      }
    }

    parsedCourses.forEach((course) => {
      const cid = sanitizeDocId(course.courseId);
      if (!cid) return;
      const cleanUrl = course.sourceUrl.trim();
      const driveFileId =
        course.driveFileId?.trim() ||
        (cleanUrl && !cleanUrl.includes('/drive/folders/')
          ? (extractDriveFileId(cleanUrl) ?? '')
          : '');
      const normalizedSourceFiles = sanitizeExamSourceFiles(course.sourceFiles);
      if (driveFileId || cleanUrl) {
        const hasPrimary = normalizedSourceFiles.some(
          (f) => (driveFileId && f.driveFileId === driveFileId) || (cleanUrl && f.sourceUrl === cleanUrl)
        );
        if (!hasPrimary) {
          normalizedSourceFiles.unshift({
            driveFileId,
            sourceUrl: cleanUrl,
            ...(course.fileName?.trim() ? { fileName: course.fileName.trim() } : {}),
          });
        }
      }
      const computedCount = examCountsByCourse?.get(cid) ?? fallbackCounts.get(cid);
      const isActive = Boolean(course.isPublished);
      const resolvedCourseTheme = course.theme ? resolveCourseTheme(course.theme) : undefined;
      const themeAccentHex = resolvedCourseTheme?.accent ?? course.themeAccentHex?.trim();
      const baseRevision =
        typeof course.revision === 'number' && Number.isFinite(course.revision) && course.revision >= 0
          ? Math.floor(course.revision)
          : (existingRevisions.get(cid) ?? 0);
      const nextRevision = baseRevision + 1;
      const contentHash = deriveCourseContentHash(course.contentHash, normalizedSourceFiles);
      writes.push({
        col: 'examCourseCatalog',
        docId: cid,
        data: {
          id: cid,
          courseId: cid,
          ...(course.excelCourseId?.trim() ? { excelCourseId: course.excelCourseId.trim() } : {}),
          title: course.title.trim(),
          subtitle: course.subtitle.trim(),
          description: course.description.trim(),
          sourceUrl: cleanUrl,
          driveFileId: driveFileId || null,
          fileName: course.fileName?.trim() || null,
          sourceFiles: serializeExamSourceFiles(normalizedSourceFiles),
          isPublished: isActive,
          isActive,
          defaultEnrolled: false,
          ...(typeof computedCount === 'number' ? { examCount: computedCount } : {}),
          ...(resolvedCourseTheme
            ? {
                theme: {
                  accent: resolvedCourseTheme.accent,
                  tint: resolvedCourseTheme.tint,
                },
              }
            : {}),
          ...(themeAccentHex ? { themeAccentHex } : {}),
          ...(course.examSettings !== undefined
            ? { examSettings: sanitizeCourseExamSettings(course.examSettings) ?? null }
            : {}),
          revision: nextRevision,
          ...(contentHash ? { contentHash } : {}),
          sortOrder: Number.isFinite(course.sortOrder) ? course.sortOrder : 1,
          updatedBy: adminEmail,
        },
      });
    });

    parsedExams.forEach((exam) => {
      const eid = sanitizeDocId(exam.examId);
      const cid = sanitizeDocId(exam.courseId);
      const courseIds = Array.from(
        new Set(
          [
            cid,
            ...(exam.courseIds ? exam.courseIds.map((c) => sanitizeDocId(c)) : []),
          ].filter(Boolean)
        )
      );
      if (!eid) return;
      const cleanSubject = exam.subject.trim() || 'General';
      const normalizedDates = normalizeRunningDates(
        exam.runningDates,
        exam.runningDate || exam.examDate
      );
      const primaryDate = resolvePrimaryRunningDate(normalizedDates);
      const computedStatus = resolveExamStatusByDates(
        exam.manualArchive || normalizedDates.length === 0 ? exam.status : 'Upcoming',
        normalizedDates,
        undefined,
        typeof exam.questionCount === 'number' ? exam.questionCount : undefined
      );
      const hasDuration =
        typeof exam.durationMinutes === 'number' && Number.isFinite(exam.durationMinutes);
      const hasMarks =
        typeof exam.marksPerQuestion === 'number' && Number.isFinite(exam.marksPerQuestion);
      const negativeMarkValue =
        typeof exam.negativeMark === 'number' && Number.isFinite(exam.negativeMark)
          ? exam.negativeMark
          : typeof exam.negativeMarkPerWrong === 'number' && Number.isFinite(exam.negativeMarkPerWrong)
            ? exam.negativeMarkPerWrong
            : undefined;
      const isActive = Boolean(exam.isPublished);
      const hasExplicitDate =
        exam.hasExplicitDate !== undefined
          ? Boolean(exam.hasExplicitDate)
          : normalizedDates.length > 0;
      writes.push({
        col: 'examControls',
        docId: eid,
        data: {
          id: eid,
          examId: eid,
          courseId: cid || courseIds[0] || '',
          courseIds,
          title: exam.title.trim(),
          subject: cleanSubject,
          subgroup: cleanSubject,
          serialNumber: Number.isFinite(exam.serialNumber) ? exam.serialNumber : 1,
          status: computedStatus,
          manualArchive: Boolean(exam.manualArchive),
          runningDates: normalizedDates,
          runningDate: primaryDate,
          examDate: primaryDate,
          hasExplicitDate,
          adminScheduleOverride: Boolean(exam.adminScheduleOverride),
          startTime: exam.startTime.trim(),
          endTime: exam.endTime.trim(),
          ...(hasDuration
            ? {
                durationMinutes: exam.durationMinutes,
                duration: exam.durationMinutes,
              }
            : {}),
          ...(hasMarks ? { marksPerQuestion: exam.marksPerQuestion } : {}),
          ...(negativeMarkValue !== undefined
            ? {
                negativeMark: negativeMarkValue,
                negativeMarkPerWrong: negativeMarkValue,
              }
            : {}),
          sheetName: exam.sheetName?.trim() || null,
          questionCount:
            typeof exam.questionCount === 'number' && Number.isFinite(exam.questionCount)
              ? exam.questionCount
              : null,
          ...(exam.sourceUrl?.trim() ? { sourceUrl: exam.sourceUrl.trim() } : {}),
          ...(exam.driveFileId?.trim() ? { driveFileId: exam.driveFileId.trim() } : {}),
          ...(exam.fileName?.trim() ? { fileName: exam.fileName.trim() } : {}),
          syllabus: exam.syllabus.trim(),
          instruction: (exam.instruction ?? '').trim(),
          isPublished: isActive,
          isActive,
          updatedBy: adminEmail,
        },
      });
    });

    const BATCH_LIMIT = 400;
    for (let i = 0; i < writes.length; i += BATCH_LIMIT) {
      const chunk = writes.slice(i, i + BATCH_LIMIT);
      await runResilientWrite(
        'Import exam workbook',
        async () => {
          const batch = writeBatch(firestore);
          chunk.forEach(({ col, docId, data }) => {
            batch.set(
              doc(firestore, col, docId),
              { ...data, updatedAt: serverTimestamp() },
              { merge: true }
            );
          });
          await batch.commit();
        },
        chunk.map(({ col, docId, data }) => ({
          docPath: `${col}/${docId}`,
          fields: data,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        }))
      );
    }

    return await bumpCatalogVersion(adminUid);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

/* ============================================================
 * Leaderboards Moderation
 * ============================================================ */
export async function fetchExamLeaderboard(examId: string): Promise<ExamLeaderboardEntry[]> {
  const firestore = requireDb();
  const docId = sanitizeDocId(examId);
  if (!docId) return [];
  const path = `examLeaderboards/${docId}/entries`;
  try {
    const snap = await getDocs(collection(firestore, 'examLeaderboards', docId, 'entries'));
    const entries = snap.docs.map((d) => {
      const data = d.data();
      return {
        userId: String(data.userId ?? d.id),
        examId: String(data.examId ?? docId),
        rawExamId: String(data.rawExamId ?? examId),
        examCourseId: String(data.examCourseId ?? ''),
        participantName: String(data.participantName ?? 'Anonymous'),
        obtainedMarks: Number(data.obtainedMarks ?? 0),
        totalMarks: Number(data.totalMarks ?? 0),
        correctCount: Number(data.correctCount ?? 0),
        wrongCount: Number(data.wrongCount ?? 0),
        skippedCount: Number(data.skippedCount ?? 0),
        durationSecondsUsed: Number(data.durationSecondsUsed ?? 0),
        passed: Boolean(data.passed),
        attemptedAt: data.attemptedAt ?? null,
        updatedAt: data.updatedAt ?? null,
      };
    });
    return entries.sort(
      (a, b) =>
        b.obtainedMarks - a.obtainedMarks || a.durationSecondsUsed - b.durationSecondsUsed
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.LIST, path, getCurrentUser());
  }
}

export async function deleteExamLeaderboardEntry(examId: string, userId: string): Promise<void> {
  const firestore = requireDb();
  const docId = sanitizeDocId(examId);
  const path = `examLeaderboards/${docId}/entries/${userId}`;
  try {
    await runResilientWrite(
      'Delete exam leaderboard entry',
      () => deleteDoc(doc(firestore, 'examLeaderboards', docId, 'entries', userId)),
      [{ docPath: path, deleteDoc: true }]
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.DELETE, path, getCurrentUser());
  }
}

export async function fetchCourseLeaderboard(courseId: string): Promise<CourseLeaderboardEntry[]> {
  const firestore = requireDb();
  const docId = sanitizeDocId(courseId);
  if (!docId) return [];
  const path = `examCourseLeaderboards/${docId}/entries`;
  try {
    const snap = await getDocs(
      collection(firestore, 'examCourseLeaderboards', docId, 'entries')
    );
    const entries = snap.docs.map((d) => {
      const data = d.data();
      return {
        userId: String(data.userId ?? d.id),
        courseId: String(data.courseId ?? docId),
        rawCourseId: String(data.rawCourseId ?? courseId),
        participantName: String(data.participantName ?? 'Anonymous'),
        totalObtainedMarks: Number(data.totalObtainedMarks ?? 0),
        totalPossibleMarks: Number(data.totalPossibleMarks ?? 0),
        examsParticipated: Number(data.examsParticipated ?? 0),
        avgAccuracyPercent: Number(data.avgAccuracyPercent ?? 0),
        totalDurationSeconds: Number(data.totalDurationSeconds ?? 0),
        updatedAt: data.updatedAt ?? null,
      };
    });
    return entries.sort(
      (a, b) =>
        b.totalObtainedMarks - a.totalObtainedMarks ||
        a.totalDurationSeconds - b.totalDurationSeconds
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.LIST, path, getCurrentUser());
  }
}

export async function deleteCourseLeaderboardEntry(
  courseId: string,
  userId: string
): Promise<void> {
  const firestore = requireDb();
  const docId = sanitizeDocId(courseId);
  const path = `examCourseLeaderboards/${docId}/entries/${userId}`;
  try {
    await runResilientWrite(
      'Delete course leaderboard entry',
      () => deleteDoc(doc(firestore, 'examCourseLeaderboards', docId, 'entries', userId)),
      [{ docPath: path, deleteDoc: true }]
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.DELETE, path, getCurrentUser());
  }
}

/* ============================================================
 * Remote Drive & Content Sources (appConfig/sources)
 * ============================================================ */
function normalizeExtraSources(raw: unknown): ExtraSourceItem[] {
  if (!Array.isArray(raw)) return [];
  const validCategories = new Set<ExtraSourceCategory>([
    'course',
    'qb',
    'book',
    'article',
    'exam',
  ]);
  return raw
    .filter((entry): entry is Record<string, unknown> => {
      if (!entry || typeof entry !== 'object') return false;
      // Ignore legacy poster source entries instead of recategorizing them as courses.
      return String((entry as Record<string, unknown>).category ?? '') !== 'poster';
    })
    .map((entry, idx) => {
      const rawCat = String(entry.category ?? 'course') as ExtraSourceCategory;
      return {
        id: String(entry.id ?? `extra_${idx + 1}`),
        category: validCategories.has(rawCat) ? rawCat : 'course',
        label: String(entry.label ?? ''),
        url: String(entry.url ?? ''),
        isActive: typeof entry.isActive === 'boolean' ? entry.isActive : true,
      };
    });
}

const SOURCES_CACHE_KEY = 'memorizer_admin_drive_sources_v1';

export function readCachedContentSources(): ContentSourcesConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SOURCES_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ContentSourcesConfig>;
    return {
      coursesDriveUrl:
        typeof parsed.coursesDriveUrl === 'string'
          ? parsed.coursesDriveUrl
          : DEFAULT_CONTENT_SOURCES.coursesDriveUrl,
      questionBankDriveUrl:
        typeof parsed.questionBankDriveUrl === 'string'
          ? parsed.questionBankDriveUrl
          : DEFAULT_CONTENT_SOURCES.questionBankDriveUrl,
      booksDriveUrl:
        typeof parsed.booksDriveUrl === 'string'
          ? parsed.booksDriveUrl
          : DEFAULT_CONTENT_SOURCES.booksDriveUrl,
      apkUploadDriveUrl:
        typeof parsed.apkUploadDriveUrl === 'string'
          ? parsed.apkUploadDriveUrl
          : DEFAULT_CONTENT_SOURCES.apkUploadDriveUrl,
      articlesSourceUrl:
        typeof parsed.articlesSourceUrl === 'string' ? parsed.articlesSourceUrl : '',
      examsSourceUrl: typeof parsed.examsSourceUrl === 'string' ? parsed.examsSourceUrl : '',
      extraSources: normalizeExtraSources(parsed.extraSources),
      catalogVersion: typeof parsed.catalogVersion === 'number' ? parsed.catalogVersion : 1,
      existsInFirestore: Boolean(parsed.existsInFirestore),
    };
  } catch {
    return null;
  }
}

export function writeCachedContentSources(sources: ContentSourcesConfig): void {
  if (typeof window === 'undefined') return;
  try {
    const serializable = {
      coursesDriveUrl: sources.coursesDriveUrl,
      questionBankDriveUrl: sources.questionBankDriveUrl,
      booksDriveUrl: sources.booksDriveUrl,
      apkUploadDriveUrl: sources.apkUploadDriveUrl,
      articlesSourceUrl: sources.articlesSourceUrl,
      examsSourceUrl: sources.examsSourceUrl,
      extraSources: sources.extraSources,
      catalogVersion: sources.catalogVersion,
      existsInFirestore: Boolean(sources.existsInFirestore),
    };
    window.localStorage.setItem(SOURCES_CACHE_KEY, JSON.stringify(serializable));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCategorySourceUrls(
  sources: ContentSourcesConfig,
  category: ExtraSourceCategory
): string[] {
  const primaryMap: Record<ExtraSourceCategory, string> = {
    course: sources.coursesDriveUrl,
    qb: sources.questionBankDriveUrl,
    book: sources.booksDriveUrl,
    article: sources.articlesSourceUrl,
    exam: sources.examsSourceUrl,
  };
  const urls: string[] = [];
  const pushUnique = (raw?: string) => {
    const u = (raw || '').trim();
    if (u && !urls.includes(u)) urls.push(u);
  };
  pushUnique(primaryMap[category]);
  sources.extraSources
    .filter((ex) => ex.isActive && ex.category === category && ex.url.trim())
    .forEach((ex) => pushUnique(ex.url));
  return urls;
}

export async function fetchContentSources(): Promise<ContentSourcesConfig> {
  const firestore = requireDb();
  const path = 'appConfig/sources';
  try {
    const snap = await getDoc(doc(firestore, 'appConfig', 'sources'));
    if (!snap.exists()) {
      const cached = readCachedContentSources();
      return cached ? { ...cached, existsInFirestore: false } : { ...DEFAULT_CONTENT_SOURCES, existsInFirestore: false };
    }
    const data = snap.data();
    const resolved: ContentSourcesConfig = {
      coursesDriveUrl:
        typeof data.coursesDriveUrl === 'string'
          ? data.coursesDriveUrl
          : DEFAULT_CONTENT_SOURCES.coursesDriveUrl,
      questionBankDriveUrl:
        typeof data.questionBankDriveUrl === 'string'
          ? data.questionBankDriveUrl
          : DEFAULT_CONTENT_SOURCES.questionBankDriveUrl,
      booksDriveUrl:
        typeof data.booksDriveUrl === 'string'
          ? data.booksDriveUrl
          : DEFAULT_CONTENT_SOURCES.booksDriveUrl,
      apkUploadDriveUrl:
        typeof data.apkUploadDriveUrl === 'string'
          ? data.apkUploadDriveUrl
          : DEFAULT_CONTENT_SOURCES.apkUploadDriveUrl,
      articlesSourceUrl:
        typeof data.articlesSourceUrl === 'string'
          ? data.articlesSourceUrl
          : typeof data.articlesDriveUrl === 'string'
            ? data.articlesDriveUrl
            : '',
      examsSourceUrl: typeof data.examsSourceUrl === 'string' ? data.examsSourceUrl : '',
      extraSources: normalizeExtraSources(data.extraSources),
      catalogVersion: typeof data.catalogVersion === 'number' ? data.catalogVersion : 1,
      existsInFirestore: true,
      updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
      updatedAt: data.updatedAt ?? null,
    };
    writeCachedContentSources(resolved);
    return resolved;
  } catch (error) {
    throw formatFirestoreError(error, OperationType.GET, path, getCurrentUser());
  }
}

export async function saveContentSources(
  sources: Omit<ContentSourcesConfig, 'updatedAt' | 'updatedBy' | 'existsInFirestore'>,
  adminUid: string
): Promise<number> {
  const firestore = requireDb();
  const path = 'appConfig/sources';
  try {
    const cleanExtras = sources.extraSources.map((item) => ({
      id: item.id,
      category: item.category,
      label: item.label.trim(),
      url: item.url.trim(),
      isActive: Boolean(item.isActive),
    }));

    const baseFields = {
      coursesDriveUrl: sources.coursesDriveUrl.trim(),
      questionBankDriveUrl: sources.questionBankDriveUrl.trim(),
      booksDriveUrl: sources.booksDriveUrl.trim(),
      apkUploadDriveUrl: sources.apkUploadDriveUrl.trim(),
      articlesSourceUrl: sources.articlesSourceUrl.trim(),
      examsSourceUrl: sources.examsSourceUrl.trim(),
      extraSources: cleanExtras,
      updatedBy: adminUid,
    };

    await runResilientWrite(
      'Save Drive sources',
      () =>
        setDoc(
          doc(firestore, 'appConfig', 'sources'),
          {
            ...baseFields,
            catalogVersion: increment(1),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields: baseFields,
          merge: true,
          incrementFields: [{ fieldPath: 'catalogVersion', by: 1 }],
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );

    const updatedData = await readDocDataResilient(path);
    const nextVer = updatedData?.catalogVersion;
    const finalVersion = typeof nextVer === 'number' ? nextVer : sources.catalogVersion + 1;
    writeCachedContentSources({
      ...sources,
      extraSources: cleanExtras,
      catalogVersion: finalVersion,
      existsInFirestore: true,
    });
    return finalVersion;
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

export async function initializeDefaultSources(
  adminUid: string,
  forceReset = false
): Promise<ContentSourcesConfig> {
  const firestore = requireDb();
  const path = 'appConfig/sources';
  try {
    const existingData = (await readDocDataResilient(path)) ?? {};
    const hasVersion = typeof existingData?.catalogVersion === 'number';

    const pickPreservedOrDefault = (current: unknown, fallback: string): string => {
      if (forceReset) return fallback;
      return typeof current === 'string' && current.trim() ? current.trim() : fallback;
    };

    const existingExtras = forceReset ? [] : normalizeExtraSources(existingData?.extraSources);

    const baseFields: Record<string, unknown> = {
      coursesDriveUrl: pickPreservedOrDefault(
        existingData?.coursesDriveUrl,
        DEFAULT_CONTENT_SOURCES.coursesDriveUrl
      ),
      questionBankDriveUrl: pickPreservedOrDefault(
        existingData?.questionBankDriveUrl,
        DEFAULT_CONTENT_SOURCES.questionBankDriveUrl
      ),
      booksDriveUrl: pickPreservedOrDefault(
        existingData?.booksDriveUrl,
        DEFAULT_CONTENT_SOURCES.booksDriveUrl
      ),
      apkUploadDriveUrl: pickPreservedOrDefault(
        existingData?.apkUploadDriveUrl,
        DEFAULT_CONTENT_SOURCES.apkUploadDriveUrl
      ),
      articlesSourceUrl: pickPreservedOrDefault(
        existingData?.articlesSourceUrl,
        DEFAULT_CONTENT_SOURCES.articlesSourceUrl
      ),
      examsSourceUrl: pickPreservedOrDefault(
        existingData?.examsSourceUrl,
        DEFAULT_CONTENT_SOURCES.examsSourceUrl
      ),
      extraSources: existingExtras,
      updatedBy: adminUid,
      ...(hasVersion ? {} : { catalogVersion: 1 }),
    };

    await runResilientWrite(
      'Initialize Drive sources',
      () =>
        setDoc(
          doc(firestore, 'appConfig', 'sources'),
          {
            ...baseFields,
            catalogVersion: hasVersion ? increment(1) : 1,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields: baseFields,
          merge: true,
          ...(hasVersion ? { incrementFields: [{ fieldPath: 'catalogVersion', by: 1 }] } : {}),
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    return await fetchContentSources();
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

/* ============================================================
 * Global App Config & Maintenance (appConfig/global)
 * ============================================================ */
export async function fetchGlobalConfig(): Promise<GlobalAppConfig> {
  const firestore = requireDb();
  const path = 'appConfig/global';
  try {
    const snap = await getDoc(doc(firestore, 'appConfig', 'global'));
    if (!snap.exists()) {
      return { ...DEFAULT_GLOBAL_CONFIG };
    }
    const data = snap.data();
    return {
      defaultDailyWordGoal:
        typeof data.defaultDailyWordGoal === 'number'
          ? data.defaultDailyWordGoal
          : DEFAULT_GLOBAL_CONFIG.defaultDailyWordGoal,
      defaultFlipAnimation:
        typeof data.defaultFlipAnimation === 'boolean'
          ? data.defaultFlipAnimation
          : DEFAULT_GLOBAL_CONFIG.defaultFlipAnimation,
      defaultHaptic:
        typeof data.defaultHaptic === 'boolean'
          ? data.defaultHaptic
          : DEFAULT_GLOBAL_CONFIG.defaultHaptic,
      maintenanceNotice:
        typeof data.maintenanceNotice === 'string' ? data.maintenanceNotice : '',
      forceCatalogRefreshAt: data.forceCatalogRefreshAt ?? null,
      updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
      updatedAt: data.updatedAt ?? null,
    };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.GET, path, getCurrentUser());
  }
}

export async function saveGlobalConfig(
  config: Omit<GlobalAppConfig, 'updatedAt' | 'updatedBy' | 'forceCatalogRefreshAt'>,
  adminEmail: string
): Promise<void> {
  const firestore = requireDb();
  const path = 'appConfig/global';
  const clampedGoal = Math.min(500, Math.max(5, Math.round(config.defaultDailyWordGoal)));
  const fields = {
    defaultDailyWordGoal: clampedGoal,
    defaultFlipAnimation: Boolean(config.defaultFlipAnimation),
    defaultHaptic: Boolean(config.defaultHaptic),
    maintenanceNotice: config.maintenanceNotice.trim(),
    updatedBy: adminEmail,
  };
  try {
    await runResilientWrite(
      'Save global config',
      () =>
        setDoc(
          doc(firestore, 'appConfig', 'global'),
          {
            ...fields,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

export async function triggerForceCatalogRefresh(
  adminEmail: string,
  adminUid: string
): Promise<number | null> {
  const firestore = requireDb();
  const path = 'appConfig/global';
  try {
    await runResilientWrite(
      'Force catalog refresh',
      () =>
        setDoc(
          doc(firestore, 'appConfig', 'global'),
          {
            forceCatalogRefreshAt: serverTimestamp(),
            updatedBy: adminEmail,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields: { updatedBy: adminEmail },
          merge: true,
          serverTimestampFields: ['forceCatalogRefreshAt', 'updatedAt'],
        },
      ]
    );
    return await bumpCatalogVersion(adminUid);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

/* ============================================================
 * Reader Heading Colours (appConfig/readerSettings)
 * ============================================================ */
function normalizeHeadingHex(value: unknown, fallback: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return /^#[0-9A-Fa-f]{6}$/.test(trimmed) ? trimmed.toUpperCase() : fallback;
}

function parseHeadingColors(raw: unknown): HeadingColors {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_HEADING_COLORS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    h1: normalizeHeadingHex(obj.h1, DEFAULT_HEADING_COLORS.h1),
    h2: normalizeHeadingHex(obj.h2, DEFAULT_HEADING_COLORS.h2),
    h3: normalizeHeadingHex(obj.h3, DEFAULT_HEADING_COLORS.h3),
  };
}

export async function fetchReaderSettings(): Promise<ReaderSettings> {
  const firestore = requireDb();
  const path = 'appConfig/readerSettings';
  try {
    const snap = await getDoc(doc(firestore, 'appConfig', 'readerSettings'));
    if (snap.exists()) {
      const data = snap.data();
      return {
        headingColors: parseHeadingColors(data.headingColors),
        updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
        updatedAt: data.updatedAt ?? null,
      };
    }
    // Fallback to appConfig/sources headingColors if readerSettings has not been saved yet
    try {
      const sourcesSnap = await getDoc(doc(firestore, 'appConfig', 'sources'));
      if (sourcesSnap.exists()) {
        const sData = sourcesSnap.data();
        if (sData.headingColors && typeof sData.headingColors === 'object') {
          return {
            headingColors: parseHeadingColors(sData.headingColors),
          };
        }
      }
    } catch {
      // Ignore fallback read failure
    }
    return { ...DEFAULT_READER_SETTINGS, headingColors: { ...DEFAULT_HEADING_COLORS } };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.GET, path, getCurrentUser());
  }
}

export async function saveReaderSettings(
  headingColors: HeadingColors,
  adminEmail: string
): Promise<ReaderSettings> {
  const firestore = requireDb();
  const path = 'appConfig/readerSettings';
  const normalized: HeadingColors = parseHeadingColors(headingColors);
  const fields = {
    headingColors: normalized,
    updatedBy: adminEmail,
  };
  try {
    await runResilientWrite(
      'Save reader heading colours',
      () =>
        setDoc(
          doc(firestore, 'appConfig', 'readerSettings'),
          {
            ...fields,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    return {
      headingColors: normalized,
      updatedBy: adminEmail,
      updatedAt: Date.now(),
    };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

/* ============================================================
 * Custom AI Prompts (appConfig/customAiPrompts)
 * ============================================================ */
const VALID_CUSTOM_PROMPT_CATEGORIES: CustomAiPromptCategory[] = [
  'general',
  'course',
  'qb',
  'exam_single',
  'exam_multi',
  'book',
];

function parseCustomAiPromptCategory(value: unknown): CustomAiPromptCategory {
  const raw = typeof value === 'string' ? value.trim() : '';
  return VALID_CUSTOM_PROMPT_CATEGORIES.includes(raw as CustomAiPromptCategory)
    ? (raw as CustomAiPromptCategory)
    : 'general';
}

function normalizeCustomAiPrompts(raw: unknown): CustomAiPromptItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const items: CustomAiPromptItem[] = [];
  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as Record<string, unknown>;
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    const content = typeof obj.content === 'string' ? obj.content : '';
    if (!title || !content.trim()) return;
    const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
    const id = rawId && !seen.has(rawId) ? rawId : `prompt_${Date.now().toString(36)}_${idx}`;
    seen.add(id);
    const rawChatUrl = typeof obj.chatUrl === 'string' ? obj.chatUrl.trim() : '';
    const chatUrl = rawChatUrl && isSafeHttpUrl(rawChatUrl) ? rawChatUrl : undefined;
    const chatLabel =
      typeof obj.chatLabel === 'string' && obj.chatLabel.trim() ? obj.chatLabel.trim() : undefined;
    items.push({
      id,
      title,
      category: parseCustomAiPromptCategory(obj.category),
      note: typeof obj.note === 'string' && obj.note.trim() ? obj.note.trim() : undefined,
      content,
      ...(chatUrl ? { chatUrl } : {}),
      ...(chatUrl && chatLabel ? { chatLabel } : {}),
      updatedBy: typeof obj.updatedBy === 'string' && obj.updatedBy.trim() ? obj.updatedBy.trim() : undefined,
      updatedAt: toMillis(obj.updatedAt as FirestoreDateValue) || Date.now(),
    });
  });
  return items.sort((a, b) => b.updatedAt - a.updatedAt);
}

function normalizeAiChatLinks(raw: unknown): AiChatLinkItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const items: AiChatLinkItem[] = [];
  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as Record<string, unknown>;
    const label = typeof obj.label === 'string' ? obj.label.trim() : '';
    const rawUrl = typeof obj.url === 'string' ? obj.url.trim() : '';
    if (!label || !rawUrl || !isSafeHttpUrl(rawUrl)) return;
    const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
    const id = rawId && !seen.has(rawId) ? rawId : `chat_${Date.now().toString(36)}_${idx}`;
    seen.add(id);
    const provider =
      typeof obj.provider === 'string' && obj.provider.trim() ? obj.provider.trim() : 'AI';
    items.push({
      id,
      label,
      provider,
      url: rawUrl,
      note: typeof obj.note === 'string' && obj.note.trim() ? obj.note.trim() : undefined,
      updatedBy: typeof obj.updatedBy === 'string' && obj.updatedBy.trim() ? obj.updatedBy.trim() : undefined,
      updatedAt: toMillis(obj.updatedAt as FirestoreDateValue) || Date.now(),
    });
  });
  return items.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function fetchAiPromptWorkspace(): Promise<{
  prompts: CustomAiPromptItem[];
  chatLinks: AiChatLinkItem[];
}> {
  const firestore = requireDb();
  const path = 'appConfig/customAiPrompts';
  try {
    const snap = await getDoc(doc(firestore, 'appConfig', 'customAiPrompts'));
    if (!snap.exists()) return { prompts: [], chatLinks: [] };
    const data = snap.data();
    return {
      prompts: normalizeCustomAiPrompts(data.prompts),
      chatLinks: normalizeAiChatLinks(data.chatLinks),
    };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.GET, path, getCurrentUser());
  }
}

export async function fetchCustomAiPrompts(): Promise<CustomAiPromptItem[]> {
  const { prompts } = await fetchAiPromptWorkspace();
  return prompts;
}

export async function saveCustomAiPrompts(
  prompts: CustomAiPromptItem[],
  adminEmail: string
): Promise<CustomAiPromptItem[]> {
  const firestore = requireDb();
  const path = 'appConfig/customAiPrompts';
  const cleaned = normalizeCustomAiPrompts(prompts).map((item) => ({
    id: item.id,
    title: item.title,
    category: item.category,
    ...(item.note ? { note: item.note } : {}),
    content: item.content,
    ...(item.chatUrl ? { chatUrl: item.chatUrl } : {}),
    ...(item.chatUrl && item.chatLabel ? { chatLabel: item.chatLabel } : {}),
    updatedBy: item.updatedBy || adminEmail,
    updatedAt: item.updatedAt || Date.now(),
  }));

  const fields = {
    prompts: cleaned,
    updatedBy: adminEmail,
  };

  try {
    await runResilientWrite(
      'Save custom AI prompts',
      () =>
        setDoc(
          doc(firestore, 'appConfig', 'customAiPrompts'),
          {
            ...fields,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    return cleaned;
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

export async function saveAiChatLinks(
  chatLinks: AiChatLinkItem[],
  adminEmail: string
): Promise<AiChatLinkItem[]> {
  const firestore = requireDb();
  const path = 'appConfig/customAiPrompts';
  const cleaned = normalizeAiChatLinks(chatLinks).map((item) => ({
    id: item.id,
    label: item.label,
    provider: item.provider,
    url: item.url,
    ...(item.note ? { note: item.note } : {}),
    updatedBy: item.updatedBy || adminEmail,
    updatedAt: item.updatedAt || Date.now(),
  }));

  const fields = {
    chatLinks: cleaned,
    updatedBy: adminEmail,
  };

  try {
    await runResilientWrite(
      'Save AI chatbot links',
      () =>
        setDoc(
          doc(firestore, 'appConfig', 'customAiPrompts'),
          {
            ...fields,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    return cleaned;
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

export async function saveMaintenanceNoticeOnly(
  maintenanceNotice: string,
  adminEmail: string
): Promise<void> {
  const firestore = requireDb();
  const path = 'appConfig/global';
  const fields = {
    maintenanceNotice: maintenanceNotice.trim(),
    updatedBy: adminEmail,
  };
  try {
    await runResilientWrite(
      'Save maintenance notice',
      () =>
        setDoc(
          doc(firestore, 'appConfig', 'global'),
          {
            ...fields,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

/* ============================================================
 * Cross-User CollectionGroup Analytics
 * ============================================================ */
function buildUserLookup(users: UserProfile[]): Map<string, UserProfile> {
  const map = new Map<string, UserProfile>();
  users.forEach((u) => map.set(u.uid, u));
  return map;
}

function getUidFromDocRef(ref: { parent?: { parent?: { id?: string } | null } | null }): string {
  return ref.parent?.parent?.id ?? 'unknown';
}

function buildMatchTokens(values: Array<string | undefined>): Set<string> {
  const set = new Set<string>();
  values.forEach((val) => {
    if (!val) return;
    const raw = val.trim().toLowerCase();
    if (raw) set.add(raw);
    const norm = normalizeCourseKey(val);
    if (norm) set.add(norm);
    const stripped = stripFileExtension(val).trim().toLowerCase();
    if (stripped) set.add(stripped);
  });
  return set;
}

export async function fetchCourseAnalytics(
  item: ContentCatalogItem,
  users: UserProfile[]
): Promise<CourseAnalyticsResult> {
  const firestore = requireDb();
  const userMap = buildUserLookup(users);
  const tokens = buildMatchTokens([
    item.id,
    item.courseKey,
    item.title,
    item.sheetName,
    stripFileExtension(item.subtitle),
  ]);

  let coursesSnap;
  let wordsSnap;
  try {
    [coursesSnap, wordsSnap] = await Promise.all([
      getDocs(collectionGroup(firestore, 'courses')),
      getDocs(collectionGroup(firestore, 'words')),
    ]);
  } catch (error) {
    throw formatFirestoreError(error, OperationType.LIST, 'collectionGroup(courses|words)', getCurrentUser());
  }

  const enrolledByUid = new Map<
    string,
    { userCourseId: string; enrolledAt: unknown }
  >();

  coursesSnap.docs.forEach((d) => {
    const data = d.data();
    const uid = getUidFromDocRef(d.ref);
    const cid = String(data.id ?? d.id);
    const ctitle = String(data.title ?? data.name ?? '');
    const ckey = String(data.courseKey ?? '');

    const candidateTokens = [
      cid.trim().toLowerCase(),
      normalizeCourseKey(cid),
      ctitle.trim().toLowerCase(),
      normalizeCourseKey(ctitle),
      ckey.trim().toLowerCase(),
      normalizeCourseKey(ckey),
    ];

    if (candidateTokens.some((t) => t && tokens.has(t))) {
      enrolledByUid.set(uid, {
        userCourseId: cid,
        enrolledAt: data.createdAt ?? data.enrolledAt ?? data.updatedAt ?? null,
      });
    }
  });

  const wordStatsByUid = new Map<string, { knowCount: number; totalWords: number }>();

  wordsSnap.docs.forEach((d) => {
    const data = d.data();
    const uid = getUidFromDocRef(d.ref);
    const enrolledInfo = enrolledByUid.get(uid);
    const wCourseId = String(data.courseId ?? '');
    const wCourseTitle = String(data.courseTitle ?? '');

    const matchesEnrolledId =
      enrolledInfo &&
      (wCourseId === enrolledInfo.userCourseId ||
        normalizeCourseKey(wCourseId) === normalizeCourseKey(enrolledInfo.userCourseId));

    const matchesCatalogTokens =
      tokens.has(wCourseId.trim().toLowerCase()) ||
      tokens.has(normalizeCourseKey(wCourseId)) ||
      (wCourseTitle &&
        (tokens.has(wCourseTitle.trim().toLowerCase()) ||
          tokens.has(normalizeCourseKey(wCourseTitle))));

    if (!matchesEnrolledId && !matchesCatalogTokens) return;

    if (!enrolledByUid.has(uid)) {
      enrolledByUid.set(uid, { userCourseId: wCourseId || item.id, enrolledAt: data.updatedAt ?? null });
    }

    const current = wordStatsByUid.get(uid) ?? { knowCount: 0, totalWords: 0 };
    current.totalWords += 1;
    if (String(data.status ?? '').toLowerCase() === 'know') {
      current.knowCount += 1;
    }
    wordStatsByUid.set(uid, current);
  });

  const stats: CourseEnrolledUserStat[] = Array.from(enrolledByUid.entries()).map(
    ([uid, info]) => {
      const profile = userMap.get(uid);
      const wordStat = wordStatsByUid.get(uid) ?? { knowCount: 0, totalWords: 0 };
      const learningPercent =
        wordStat.totalWords > 0
          ? Math.round((wordStat.knowCount / wordStat.totalWords) * 1000) / 10
          : 0;
      return {
        uid,
        displayName: profile?.displayName || 'Unknown User',
        email: profile?.email || profile?.phoneNumber || uid,
        enrolledAt: info.enrolledAt as CourseEnrolledUserStat['enrolledAt'],
        knowCount: wordStat.knowCount,
        totalWords: wordStat.totalWords,
        learningPercent,
      };
    }
  );

  stats.sort((a, b) => b.learningPercent - a.learningPercent || b.totalWords - a.totalWords);

  const totalEnrolled = stats.length;
  const totalWordsTracked = stats.reduce((acc, s) => acc + s.totalWords, 0);
  const totalWordsKnown = stats.reduce((acc, s) => acc + s.knowCount, 0);
  const avgLearningPercent =
    totalEnrolled > 0
      ? Math.round((stats.reduce((acc, s) => acc + s.learningPercent, 0) / totalEnrolled) * 10) /
        10
      : 0;

  return {
    totalEnrolled,
    avgLearningPercent,
    totalWordsTracked,
    totalWordsKnown,
    users: stats,
  };
}

export async function fetchBookAnalytics(
  item: ContentCatalogItem,
  users: UserProfile[]
): Promise<BookAnalyticsResult> {
  const firestore = requireDb();
  const userMap = buildUserLookup(users);
  const tokens = buildMatchTokens([
    item.id,
    item.driveFileId,
    item.title,
    stripFileExtension(item.subtitle),
  ]);

  let booksSnap;
  try {
    booksSnap = await getDocs(collectionGroup(firestore, 'books'));
  } catch (error) {
    throw formatFirestoreError(error, OperationType.LIST, 'collectionGroup(books)', getCurrentUser());
  }

  const readers: BookReaderStat[] = [];
  booksSnap.docs.forEach((d) => {
    const data = d.data();
    const uid = getUidFromDocRef(d.ref);
    const bid = String(data.id ?? d.id);
    const btitle = String(data.title ?? data.name ?? '');
    const bDriveId = String(data.driveFileId ?? '');

    const candidates = [
      bid.trim().toLowerCase(),
      normalizeCourseKey(bid),
      btitle.trim().toLowerCase(),
      normalizeCourseKey(btitle),
      bDriveId.trim().toLowerCase(),
    ];

    if (!candidates.some((t) => t && tokens.has(t))) return;

    const lastReadPage = Math.max(0, Number(data.lastReadPage ?? 0));
    const totalPages = Math.max(0, Number(data.totalPages ?? 0));
    const rawPct = totalPages > 0 ? Math.min(100, (lastReadPage / totalPages) * 100) : 0;
    const progressPercent = Math.round(rawPct * 10) / 10;
    const profile = userMap.get(uid);

    readers.push({
      uid,
      displayName: profile?.displayName || 'Unknown User',
      email: profile?.email || profile?.phoneNumber || uid,
      lastReadPage,
      totalPages,
      progressPercent,
      updatedAt: (data.updatedAt ?? data.lastReadAt ?? null) as BookReaderStat['updatedAt'],
    });
  });

  readers.sort((a, b) => b.progressPercent - a.progressPercent);

  const totalReaders = readers.length;
  const avgProgressPercent =
    totalReaders > 0
      ? Math.round((readers.reduce((acc, r) => acc + r.progressPercent, 0) / totalReaders) * 10) /
        10
      : 0;

  return { totalReaders, avgProgressPercent, users: readers };
}

export async function fetchQbAnalytics(
  item: ContentCatalogItem,
  users: UserProfile[]
): Promise<QbAnalyticsResult> {
  const firestore = requireDb();
  const userMap = buildUserLookup(users);
  const tokens = buildMatchTokens([
    item.id,
    item.title,
    item.subtitle,
    stripFileExtension(item.subtitle),
  ]);

  let qbSnap;
  try {
    qbSnap = await getDocs(collectionGroup(firestore, 'qbProgress'));
  } catch (error) {
    throw formatFirestoreError(
      error,
      OperationType.LIST,
      'collectionGroup(qbProgress)',
      getCurrentUser()
    );
  }

  const byUid = new Map<
    string,
    { answeredCount: number; correctCount: number; updatedAt: unknown }
  >();

  qbSnap.docs.forEach((d) => {
    const data = d.data();
    const uid = getUidFromDocRef(d.ref);
    const bankName = String(data.bankName ?? data.questionBank ?? data.title ?? '');
    const bankId = String(data.bankId ?? '');

    const candidates = [
      bankName.trim().toLowerCase(),
      normalizeCourseKey(bankName),
      stripFileExtension(bankName).trim().toLowerCase(),
      bankId.trim().toLowerCase(),
      normalizeCourseKey(bankId),
    ];

    if (!candidates.some((t) => t && tokens.has(t))) return;

    const current = byUid.get(uid) ?? { answeredCount: 0, correctCount: 0, updatedAt: null };
    if (typeof data.answeredCount === 'number' || typeof data.totalAnswered === 'number') {
      current.answeredCount += Number(data.answeredCount ?? data.totalAnswered ?? 0);
      current.correctCount += Number(data.correctCount ?? 0);
    } else {
      current.answeredCount += 1;
      const isCorrect =
        data.isCorrect === true ||
        data.correct === true ||
        String(data.status ?? '').toLowerCase() === 'correct';
      if (isCorrect) current.correctCount += 1;
    }
    current.updatedAt = data.updatedAt ?? data.answeredAt ?? current.updatedAt;
    byUid.set(uid, current);
  });

  const practitioners: QbPractitionerStat[] = Array.from(byUid.entries()).map(([uid, val]) => {
    const profile = userMap.get(uid);
    const accuracyPercent =
      val.answeredCount > 0
        ? Math.round((val.correctCount / val.answeredCount) * 1000) / 10
        : 0;
    return {
      uid,
      displayName: profile?.displayName || 'Unknown User',
      email: profile?.email || profile?.phoneNumber || uid,
      answeredCount: val.answeredCount,
      correctCount: val.correctCount,
      accuracyPercent,
      updatedAt: val.updatedAt as QbPractitionerStat['updatedAt'],
    };
  });

  practitioners.sort((a, b) => b.answeredCount - a.answeredCount || b.accuracyPercent - a.accuracyPercent);

  const totalPracticedUsers = practitioners.length;
  const totalQuestionsAnswered = practitioners.reduce((acc, p) => acc + p.answeredCount, 0);
  const avgAccuracyPercent =
    totalPracticedUsers > 0
      ? Math.round(
          (practitioners.reduce((acc, p) => acc + p.accuracyPercent, 0) / totalPracticedUsers) * 10
        ) / 10
      : 0;

  return {
    totalPracticedUsers,
    totalQuestionsAnswered,
    avgAccuracyPercent,
    users: practitioners,
  };
}

export async function fetchExamAnalytics(params: {
  course?: ExamCourseCatalogItem;
  exam?: ExamControlItem;
  courseExams?: ExamControlItem[];
  users: UserProfile[];
}): Promise<ExamAnalyticsResult> {
  const firestore = requireDb();
  const userMap = buildUserLookup(params.users);
  const targetCourseId = params.course?.courseId || params.exam?.courseId || '';
  const targetExamId = params.exam?.examId || '';

  const courseTokens = buildMatchTokens([targetCourseId, params.course?.title]);
  const examTokens = buildMatchTokens([targetExamId, params.exam?.title]);

  const referenceExams = params.courseExams ?? (params.exam ? [params.exam] : []);
  const examLookup = new Map<string, ExamControlItem>();
  const examCountBySubject = new Map<string, number>();

  referenceExams.forEach((ex) => {
    const subj = ex.subject.trim() || 'General';
    examCountBySubject.set(subj, (examCountBySubject.get(subj) ?? 0) + 1);
    const tokens = [
      ex.examId.trim().toLowerCase(),
      normalizeCourseKey(ex.examId),
      ex.title.trim().toLowerCase(),
      normalizeCourseKey(ex.title),
    ];
    tokens.forEach((t) => {
      if (t && !examLookup.has(t)) {
        examLookup.set(t, ex);
      }
    });
  });

  let enrollSnap;
  let attemptSnap;
  try {
    [enrollSnap, attemptSnap] = await Promise.all([
      getDocs(collectionGroup(firestore, 'examEnrollments')),
      getDocs(collectionGroup(firestore, 'examAttempts')),
    ]);
  } catch (error) {
    throw formatFirestoreError(
      error,
      OperationType.LIST,
      'collectionGroup(examEnrollments|examAttempts)',
      getCurrentUser()
    );
  }

  const enrolledUsers: ExamEnrolledUserStat[] = [];
  const seenEnrolledUids = new Set<string>();

  enrollSnap.docs.forEach((d) => {
    const data = d.data();
    if (data.isEnrolled === false) return;
    const uid = getUidFromDocRef(d.ref);
    const eid = String(data.id ?? data.courseId ?? d.id);
    const etitle = String(data.title ?? '');
    const candidates = [
      eid.trim().toLowerCase(),
      normalizeCourseKey(eid),
      etitle.trim().toLowerCase(),
      normalizeCourseKey(etitle),
    ];

    if (candidates.some((t) => t && courseTokens.has(t)) && !seenEnrolledUids.has(uid)) {
      seenEnrolledUids.add(uid);
      const profile = userMap.get(uid);
      enrolledUsers.push({
        uid,
        displayName: profile?.displayName || 'Unknown User',
        email: profile?.email || profile?.phoneNumber || uid,
        enrolledAt: (data.updatedAt ?? null) as ExamEnrolledUserStat['enrolledAt'],
      });
    }
  });

  interface SubjectMutableAgg {
    subject: string;
    attemptCount: number;
    scorePercentSum: number;
    passedCount: number;
    totalObtainedMarks: number;
    totalPossibleMarks: number;
    correctCount: number;
    wrongCount: number;
    skippedCount: number;
    hasQuestionCounts: boolean;
  }

  const subjectAggMap = new Map<string, SubjectMutableAgg>();
  let hasAttemptLevelSubjects = false;

  const ensureSubjectAgg = (subjectName: string): SubjectMutableAgg => {
    const clean = subjectName.trim() || 'General';
    let entry = subjectAggMap.get(clean);
    if (!entry) {
      entry = {
        subject: clean,
        attemptCount: 0,
        scorePercentSum: 0,
        passedCount: 0,
        totalObtainedMarks: 0,
        totalPossibleMarks: 0,
        correctCount: 0,
        wrongCount: 0,
        skippedCount: 0,
        hasQuestionCounts: false,
      };
      subjectAggMap.set(clean, entry);
    }
    return entry;
  };

  if (params.course) {
    examCountBySubject.forEach((_, subj) => {
      ensureSubjectAgg(subj);
    });
  }

  const participants: ExamParticipantStat[] = [];
  attemptSnap.docs.forEach((d) => {
    const data = d.data();
    const uid = getUidFromDocRef(d.ref);
    const attExamId = String(data.examId ?? d.id);
    const attCourseId = String(data.examCourseId ?? data.courseId ?? '');
    const attExamTitle = String(data.examTitle ?? '');

    let matches = false;
    if (params.exam) {
      const cands = [
        attExamId.trim().toLowerCase(),
        normalizeCourseKey(attExamId),
        attExamTitle.trim().toLowerCase(),
        normalizeCourseKey(attExamTitle),
      ];
      matches = cands.some((t) => t && examTokens.has(t));
    } else if (params.course) {
      const cands = [
        attCourseId.trim().toLowerCase(),
        normalizeCourseKey(attCourseId),
      ];
      matches = cands.some((t) => t && courseTokens.has(t));
    }

    if (!matches) return;

    const matchedExam =
      examLookup.get(attExamId.trim().toLowerCase()) ||
      examLookup.get(normalizeCourseKey(attExamId)) ||
      examLookup.get(attExamTitle.trim().toLowerCase()) ||
      examLookup.get(normalizeCourseKey(attExamTitle)) ||
      params.exam;

    const examSubject =
      String(data.subject ?? '').trim() ||
      matchedExam?.subject?.trim() ||
      'General';

    const obtainedMarks = Number(data.obtainedMarks ?? 0);
    const totalMarks = Number(data.totalMarks ?? 0);
    const scorePercent =
      totalMarks > 0 ? Math.round((obtainedMarks / totalMarks) * 1000) / 10 : 0;
    const passed = Boolean(data.passed);
    const profile = userMap.get(uid);

    participants.push({
      uid,
      displayName: profile?.displayName || 'Unknown User',
      email: profile?.email || profile?.phoneNumber || uid,
      examId: attExamId,
      examTitle: attExamTitle || matchedExam?.title || targetExamId || 'Exam',
      subject: examSubject,
      obtainedMarks,
      totalMarks,
      scorePercent,
      passed,
      attemptedAt: (data.attemptedAt ?? null) as ExamParticipantStat['attemptedAt'],
    });

    // Extract attempt-level subject breakdown when present (multi-subject exams)
    const rawSubjectContainer =
      data.subjectStats ?? data.subjectBreakdown ?? data.subjectResults ?? data.subjects;
    const extractedSlices: Array<{
      subject: string;
      obtainedMarks: number;
      totalMarks: number;
      correctCount?: number;
      wrongCount?: number;
      skippedCount?: number;
    }> = [];

    if (Array.isArray(rawSubjectContainer)) {
      rawSubjectContainer.forEach((entry) => {
        if (!entry || typeof entry !== 'object') return;
        const obj = entry as Record<string, unknown>;
        const subj = String(obj.subject ?? obj.name ?? obj.title ?? '').trim();
        if (!subj) return;
        const obt = Number(obj.obtainedMarks ?? obj.marks ?? obj.score ?? 0);
        const tot = Number(obj.totalMarks ?? obj.maxMarks ?? obj.fullMarks ?? 0);
        const cor =
          obj.correctCount !== undefined || obj.correct !== undefined
            ? Number(obj.correctCount ?? obj.correct ?? 0)
            : undefined;
        const wrg =
          obj.wrongCount !== undefined || obj.wrong !== undefined
            ? Number(obj.wrongCount ?? obj.wrong ?? 0)
            : undefined;
        const skp =
          obj.skippedCount !== undefined || obj.skipped !== undefined
            ? Number(obj.skippedCount ?? obj.skipped ?? 0)
            : undefined;
        extractedSlices.push({
          subject: subj,
          obtainedMarks: Number.isFinite(obt) ? obt : 0,
          totalMarks: Number.isFinite(tot) ? tot : 0,
          ...(cor !== undefined && Number.isFinite(cor) ? { correctCount: cor } : {}),
          ...(wrg !== undefined && Number.isFinite(wrg) ? { wrongCount: wrg } : {}),
          ...(skp !== undefined && Number.isFinite(skp) ? { skippedCount: skp } : {}),
        });
      });
    } else if (rawSubjectContainer && typeof rawSubjectContainer === 'object') {
      Object.entries(rawSubjectContainer as Record<string, unknown>).forEach(([subjKey, val]) => {
        if (!val || typeof val !== 'object') return;
        const obj = val as Record<string, unknown>;
        const subj = String(obj.subject ?? subjKey).trim();
        if (!subj) return;
        const obt = Number(obj.obtainedMarks ?? obj.marks ?? obj.score ?? 0);
        const tot = Number(obj.totalMarks ?? obj.maxMarks ?? obj.fullMarks ?? 0);
        const cor =
          obj.correctCount !== undefined || obj.correct !== undefined
            ? Number(obj.correctCount ?? obj.correct ?? 0)
            : undefined;
        const wrg =
          obj.wrongCount !== undefined || obj.wrong !== undefined
            ? Number(obj.wrongCount ?? obj.wrong ?? 0)
            : undefined;
        const skp =
          obj.skippedCount !== undefined || obj.skipped !== undefined
            ? Number(obj.skippedCount ?? obj.skipped ?? 0)
            : undefined;
        extractedSlices.push({
          subject: subj,
          obtainedMarks: Number.isFinite(obt) ? obt : 0,
          totalMarks: Number.isFinite(tot) ? tot : 0,
          ...(cor !== undefined && Number.isFinite(cor) ? { correctCount: cor } : {}),
          ...(wrg !== undefined && Number.isFinite(wrg) ? { wrongCount: wrg } : {}),
          ...(skp !== undefined && Number.isFinite(skp) ? { skippedCount: skp } : {}),
        });
      });
    }

    if (extractedSlices.length > 0) {
      hasAttemptLevelSubjects = true;
      extractedSlices.forEach((slice) => {
        const agg = ensureSubjectAgg(slice.subject);
        const pct = slice.totalMarks > 0 ? (slice.obtainedMarks / slice.totalMarks) * 100 : 0;
        agg.attemptCount += 1;
        agg.scorePercentSum += pct;
        agg.totalObtainedMarks += slice.obtainedMarks;
        agg.totalPossibleMarks += slice.totalMarks;
        if (slice.totalMarks > 0 ? slice.obtainedMarks / slice.totalMarks >= 0.4 : passed) {
          agg.passedCount += 1;
        }
        if (slice.correctCount !== undefined) {
          agg.correctCount += slice.correctCount;
          agg.hasQuestionCounts = true;
        }
        if (slice.wrongCount !== undefined) {
          agg.wrongCount += slice.wrongCount;
          agg.hasQuestionCounts = true;
        }
        if (slice.skippedCount !== undefined) {
          agg.skippedCount += slice.skippedCount;
          agg.hasQuestionCounts = true;
        }
      });
    } else {
      const agg = ensureSubjectAgg(examSubject);
      agg.attemptCount += 1;
      agg.scorePercentSum += scorePercent;
      agg.totalObtainedMarks += obtainedMarks;
      agg.totalPossibleMarks += totalMarks;
      if (passed) agg.passedCount += 1;
      if (data.correctCount !== undefined) {
        agg.correctCount += Number(data.correctCount ?? 0);
        agg.hasQuestionCounts = true;
      }
      if (data.wrongCount !== undefined) {
        agg.wrongCount += Number(data.wrongCount ?? 0);
        agg.hasQuestionCounts = true;
      }
      if (data.skippedCount !== undefined) {
        agg.skippedCount += Number(data.skippedCount ?? 0);
        agg.hasQuestionCounts = true;
      }
    }
  });

  participants.sort((a, b) => b.scorePercent - a.scorePercent);

  const subjectBreakdown: ExamSubjectBreakdownStat[] = Array.from(subjectAggMap.values())
    .map((agg) => ({
      subject: agg.subject,
      examCount: examCountBySubject.get(agg.subject) ?? (agg.attemptCount > 0 ? 1 : 0),
      attemptCount: agg.attemptCount,
      totalObtainedMarks: Math.round(agg.totalObtainedMarks * 100) / 100,
      totalPossibleMarks: Math.round(agg.totalPossibleMarks * 100) / 100,
      avgScorePercent:
        agg.attemptCount > 0
          ? Math.round((agg.scorePercentSum / agg.attemptCount) * 10) / 10
          : 0,
      passRatePercent:
        agg.attemptCount > 0
          ? Math.round((agg.passedCount / agg.attemptCount) * 1000) / 10
          : 0,
      passedCount: agg.passedCount,
      ...(agg.hasQuestionCounts
        ? {
            correctCount: agg.correctCount,
            wrongCount: agg.wrongCount,
            skippedCount: agg.skippedCount,
          }
        : {}),
    }))
    .sort((a, b) => {
      if (b.attemptCount !== a.attemptCount) return b.attemptCount - a.attemptCount;
      if (b.avgScorePercent !== a.avgScorePercent) return b.avgScorePercent - a.avgScorePercent;
      return a.subject.localeCompare(b.subject);
    });

  const participatedCount = participants.length;
  const avgScorePercent =
    participatedCount > 0
      ? Math.round(
          (participants.reduce((acc, p) => acc + p.scorePercent, 0) / participatedCount) * 10
        ) / 10
      : 0;
  const passRatePercent =
    participatedCount > 0
      ? Math.round(
          (participants.filter((p) => p.passed).length / participatedCount) * 1000
        ) / 10
      : 0;

  return {
    enrolledCount: enrolledUsers.length,
    participatedCount,
    avgScorePercent,
    passRatePercent,
    enrolledUsers,
    participants,
    subjectBreakdown,
    hasAttemptLevelSubjects,
  };
}

/* ============================================================
 * Packages & Promotional Banners (packages/{packageId})
 * ============================================================ */
const VALID_PACKAGE_ROUTES = new Set<PackageTargetRoute>([
  'courses',
  'question_bank',
  'exam',
  'books',
  'article_reader',
  'confusion_set',
]);

function normalizePackagePriceText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase() === 'free') return 'Free';
  if (trimmed === '0') return '0';
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return `৳${trimmed}`;
  }
  return trimmed;
}

function normalizeStringIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.map((v) => String(v ?? '').trim()).filter(Boolean)));
}

function normalizeBundleItems(raw: unknown): PackageBundleItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const list: PackageBundleItem[] = [];
  raw.forEach((entry) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as Record<string, unknown>;
    const id = String(obj.id ?? '').trim();
    const rawType = String(obj.type ?? '').trim();
    // Skip legacy poster bundle items instead of mapping them to courses.
    if (rawType === 'poster') return;
    const type: PackageBundleItem['type'] =
      rawType === 'course' ||
      rawType === 'qb' ||
      rawType === 'exam_course' ||
      rawType === 'exam'
        ? rawType
        : 'course';
    const title = String(obj.title ?? '').trim() || id;
    if (!id) return;
    const dedupeKey = `${type}:${id}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    list.push({
      id,
      type,
      title,
      ...(obj.subtitle ? { subtitle: String(obj.subtitle) } : {}),
      ...(obj.courseKey ? { courseKey: String(obj.courseKey) } : {}),
      ...(obj.driveFileId ? { driveFileId: String(obj.driveFileId) } : {}),
      ...(obj.parentCourseId ? { parentCourseId: String(obj.parentCourseId) } : {}),
      ...(typeof obj.examCount === 'number' && Number.isFinite(obj.examCount)
        ? { examCount: obj.examCount }
        : {}),
    });
  });
  return list;
}

export async function fetchPackages(): Promise<PackageItem[]> {
  const firestore = requireDb();
  const path = 'packages';
  try {
    const snap = await getDocs(collection(firestore, path));
    const items = snap.docs.map((d): PackageItem => {
      const data = d.data();
      const rawFeatures = Array.isArray(data.features)
        ? data.features.map((f) => String(f ?? '').trim()).filter(Boolean)
        : [];
      const includedCourseIds = normalizeStringIdList(data.includedCourseIds);
      const includedQbIds = normalizeStringIdList(data.includedQbIds);
      const includedExamCourseIds = normalizeStringIdList(data.includedExamCourseIds);
      const includedExamIds = normalizeStringIdList(data.includedExamIds);
      const bundleItems = normalizeBundleItems(data.bundleItems);

      const includeCourses =
        typeof data.includeCourses === 'boolean'
          ? data.includeCourses || includedCourseIds.length > 0
          : includedCourseIds.length > 0 ||
            rawFeatures.some((f) => f.toLowerCase().includes('course'));
      const includeQb =
        typeof data.includeQb === 'boolean'
          ? data.includeQb || includedQbIds.length > 0
          : includedQbIds.length > 0 ||
            rawFeatures.some((f) => f.toLowerCase().includes('question') || f.toLowerCase() === 'qb');
      const includeExams =
        typeof data.includeExams === 'boolean'
          ? data.includeExams || includedExamCourseIds.length > 0 || includedExamIds.length > 0
          : includedExamCourseIds.length > 0 ||
            includedExamIds.length > 0 ||
            rawFeatures.some((f) => f.toLowerCase().includes('exam'));
      const includeBooks =
        typeof data.includeBooks === 'boolean'
          ? data.includeBooks
          : rawFeatures.some((f) => f.toLowerCase().includes('book'));
      const includeArticles =
        typeof data.includeArticles === 'boolean'
          ? data.includeArticles
          : rawFeatures.some((f) => f.toLowerCase().includes('article'));

      const derivedFeatures = [...rawFeatures];
      if (derivedFeatures.length === 0) {
        if (includeCourses) derivedFeatures.push('Courses');
        if (includeQb) derivedFeatures.push('Question Bank');
        if (includeExams) derivedFeatures.push('Exams');
        if (includeBooks) derivedFeatures.push('eBooks');
        if (includeArticles) derivedFeatures.push('Articles');
      }

      const rawRoute = String(data.targetRoute ?? 'courses').trim() as PackageTargetRoute;
      const targetRoute: PackageTargetRoute = VALID_PACKAGE_ROUTES.has(rawRoute)
        ? rawRoute
        : 'courses';
      const bannerMode: PackageBannerMode =
        String(data.bannerMode ?? '').trim().toLowerCase() === 'image' ? 'image' : 'template';

      return {
        id: sanitizeDocId(String(data.id ?? d.id)),
        bannerMode,
        title: String(data.title ?? ''),
        subtitle: String(data.subtitle ?? ''),
        badgeText: String(data.badgeText ?? ''),
        features: derivedFeatures,
        includeCourses,
        includeQb,
        includeExams,
        includeBooks,
        includeArticles,
        includedCourseIds,
        includedQbIds,
        includedExamCourseIds,
        includedExamIds,
        bundleItems,
        priceText: String(data.priceText ?? ''),
        originalPriceText: String(data.originalPriceText ?? ''),
        accentColorHex: String(data.accentColorHex ?? '#4F46E5') || '#4F46E5',
        ctaLabel: String(data.ctaLabel ?? 'Enroll Now'),
        description: String(data.description ?? ''),
        imageUrl: String(data.imageUrl ?? ''),
        targetRoute,
        actionUrl: String(data.actionUrl ?? ''),
        displayOrder:
          typeof data.displayOrder === 'number' && Number.isFinite(data.displayOrder)
            ? data.displayOrder
            : 1,
        isActive: data.isActive !== false,
        updatedAt: toMillis(data.updatedAt) ?? 0,
        updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
      };
    });

    return items.sort(
      (a, b) => a.displayOrder - b.displayOrder || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.LIST, path, getCurrentUser());
  }
}

export async function savePackageItem(
  input: Omit<PackageItem, 'updatedAt' | 'updatedBy'>,
  adminActor: string
): Promise<PackageItem> {
  const firestore = requireDb();
  const docId = sanitizeDocId(input.id);
  if (!docId) {
    throw new Error('Package ID is required.');
  }

  const nowMs = Date.now();
  const cleanFeatures = Array.from(
    new Set(input.features.map((f) => f.trim()).filter(Boolean))
  );
  const includedCourseIds = normalizeStringIdList(input.includedCourseIds);
  const includedQbIds = normalizeStringIdList(input.includedQbIds);
  const includedExamCourseIds = normalizeStringIdList(input.includedExamCourseIds);
  const includedExamIds = normalizeStringIdList(input.includedExamIds);
  const bundleItems = normalizeBundleItems(input.bundleItems);

  const includeCourses = Boolean(input.includeCourses) || includedCourseIds.length > 0;
  const includeQb = Boolean(input.includeQb) || includedQbIds.length > 0;
  const includeExams =
    Boolean(input.includeExams) || includedExamCourseIds.length > 0 || includedExamIds.length > 0;

  const priceText = normalizePackagePriceText(input.priceText);
  if (!priceText) {
    throw new Error('Package price is required (enter "Free" for free packages or e.g. "৳499").');
  }
  const originalPriceText = normalizePackagePriceText(input.originalPriceText);
  const accentColorHex = /^#[0-9a-fA-F]{6}$/.test(input.accentColorHex.trim())
    ? input.accentColorHex.trim().toUpperCase()
    : '#4F46E5';
  const displayOrder =
    Number.isFinite(input.displayOrder) && input.displayOrder > 0
      ? Math.round(input.displayOrder)
      : 1;

  const saved: PackageItem = {
    id: docId,
    bannerMode: input.bannerMode === 'image' ? 'image' : 'template',
    title: input.title.trim(),
    subtitle: input.subtitle.trim(),
    badgeText: input.badgeText.trim(),
    features: cleanFeatures,
    includeCourses,
    includeQb,
    includeExams,
    includeBooks: Boolean(input.includeBooks),
    includeArticles: Boolean(input.includeArticles),
    includedCourseIds,
    includedQbIds,
    includedExamCourseIds,
    includedExamIds,
    bundleItems,
    priceText,
    originalPriceText,
    accentColorHex,
    ctaLabel: input.ctaLabel.trim() || 'Enroll Now',
    description: input.description.trim(),
    imageUrl: input.imageUrl.trim(),
    targetRoute: VALID_PACKAGE_ROUTES.has(input.targetRoute) ? input.targetRoute : 'courses',
    actionUrl: input.actionUrl.trim(),
    displayOrder,
    isActive: Boolean(input.isActive),
    updatedAt: nowMs,
    updatedBy: adminActor,
  };

  const path = `packages/${docId}`;
  const packagePayload: Record<string, unknown> = {
    id: saved.id,
    bannerMode: saved.bannerMode,
    title: saved.title,
    subtitle: saved.subtitle,
    badgeText: saved.badgeText,
    features: saved.features,
    includeCourses: saved.includeCourses,
    includeQb: saved.includeQb,
    includeExams: saved.includeExams,
    includeBooks: saved.includeBooks,
    includeArticles: saved.includeArticles,
    includedCourseIds: saved.includedCourseIds,
    includedQbIds: saved.includedQbIds,
    includedExamCourseIds: saved.includedExamCourseIds,
    includedExamIds: saved.includedExamIds,
    bundleItems: saved.bundleItems,
    priceText: saved.priceText,
    originalPriceText: saved.originalPriceText,
    accentColorHex: saved.accentColorHex,
    ctaLabel: saved.ctaLabel,
    description: saved.description,
    imageUrl: saved.imageUrl,
    targetRoute: saved.targetRoute,
    actionUrl: saved.actionUrl,
    displayOrder: saved.displayOrder,
    isActive: saved.isActive,
    updatedAt: saved.updatedAt,
    updatedBy: adminActor,
  };
  try {
    await runResilientWrite(
      'Save package',
      () => setDoc(doc(firestore, 'packages', docId), packagePayload, { merge: true }),
      [
        {
          docPath: path,
          fields: packagePayload,
          merge: true,
        },
      ]
    );
    return saved;
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

export async function togglePackageActive(
  packageId: string,
  isActive: boolean,
  adminActor: string
): Promise<number> {
  const firestore = requireDb();
  const docId = sanitizeDocId(packageId);
  const path = `packages/${docId}`;
  const nowMs = Date.now();
  try {
    await runResilientWrite(
      'Toggle package status',
      () =>
        updateDoc(doc(firestore, 'packages', docId), {
          isActive,
          updatedAt: nowMs,
          updatedBy: adminActor,
        }),
      [
        {
          docPath: path,
          fields: { isActive, updatedAt: nowMs, updatedBy: adminActor },
          merge: true,
        },
      ]
    );
    return nowMs;
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

export async function updatePackageDisplayOrder(
  packageId: string,
  displayOrder: number,
  adminActor: string
): Promise<number> {
  const firestore = requireDb();
  const docId = sanitizeDocId(packageId);
  const path = `packages/${docId}`;
  const nowMs = Date.now();
  const safeOrder = Number.isFinite(displayOrder) && displayOrder > 0 ? Math.round(displayOrder) : 1;
  try {
    await runResilientWrite(
      'Update package order',
      () =>
        updateDoc(doc(firestore, 'packages', docId), {
          displayOrder: safeOrder,
          updatedAt: nowMs,
          updatedBy: adminActor,
        }),
      [
        {
          docPath: path,
          fields: { displayOrder: safeOrder, updatedAt: nowMs, updatedBy: adminActor },
          merge: true,
        },
      ]
    );
    return nowMs;
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

export async function deletePackageItem(packageId: string): Promise<void> {
  const firestore = requireDb();
  const docId = sanitizeDocId(packageId);
  const path = `packages/${docId}`;
  try {
    await runResilientWrite(
      'Delete package',
      () => deleteDoc(doc(firestore, 'packages', docId)),
      [{ docPath: path, deleteDoc: true }]
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.DELETE, path, getCurrentUser());
  }
}

function getExamsForCourseIds(
  courseIds: string[],
  examControls: ExamControlItem[],
  examCourses: ExamCourseCatalogItem[] = []
): ExamControlItem[] {
  const cleanCourseIds = Array.from(
    new Set(courseIds.map((c) => c.trim()).filter(Boolean))
  );
  if (cleanCourseIds.length === 0 || examControls.length === 0) return [];
  const targetSet = new Set(cleanCourseIds);
  const normalizedTargetKeys = new Set(
    cleanCourseIds.map((cid) => normalizeCourseKey(cid)).filter(Boolean)
  );

  return examControls.filter((ex) => {
    const rawCids = ex.courseIds?.length ? ex.courseIds : [ex.courseId];
    return rawCids.some((rawCid) => {
      const trimmed = rawCid.trim();
      if (!trimmed) return false;
      if (targetSet.has(trimmed)) return true;
      const sanitized = sanitizeDocId(trimmed);
      if (sanitized && targetSet.has(sanitized)) return true;
      if (examCourses.length > 0) {
        const matched = resolveCourseIdMatch(trimmed, examCourses);
        if (matched && targetSet.has(matched)) return true;
      }
      const norm = normalizeCourseKey(trimmed);
      return Boolean(norm && normalizedTargetKeys.has(norm));
    });
  });
}

export async function syncLinkedPackagesForExamCourses(params: {
  affectedCourseIds: string[];
  examCourses: ExamCourseCatalogItem[];
  examControls: ExamControlItem[];
  adminActor: string;
  packages?: PackageItem[];
}): Promise<PackageItem[]> {
  const cleanAffected = Array.from(
    new Set(params.affectedCourseIds.map((c) => c.trim()).filter(Boolean))
  );
  const packagesList = params.packages ?? (await fetchPackages());
  if (cleanAffected.length === 0 || packagesList.length === 0) {
    return packagesList;
  }

  const affectedSet = new Set(cleanAffected);
  const examById = new Map(params.examControls.map((ex) => [ex.examId, ex]));
  const examCourseById = new Map(params.examCourses.map((ec) => [ec.courseId, ec]));

  const updatedPackages: PackageItem[] = [];
  const changedPackages: PackageItem[] = [];
  const nowMs = Date.now();

  packagesList.forEach((pkg) => {
    const linkedCourses = pkg.includedExamCourseIds ?? [];
    if (!linkedCourses.some((cid) => affectedSet.has(cid))) {
      updatedPackages.push(pkg);
      return;
    }

    const linkedSet = new Set(linkedCourses);
    const childExams = getExamsForCourseIds(
      linkedCourses,
      params.examControls,
      params.examCourses
    );
    const childExamIds = childExams.map((ex) => ex.examId);
    const existingExamBundleById = new Map(
      pkg.bundleItems.filter((b) => b.type === 'exam').map((b) => [b.id, b])
    );

    const retainedExistingExamIds = pkg.includedExamIds.filter((exId) => {
      if (examById.has(exId)) return true;
      const prevBundle = existingExamBundleById.get(exId);
      // Drop deleted exam IDs that belonged to one of the linked courses
      return !(prevBundle?.parentCourseId && linkedSet.has(prevBundle.parentCourseId));
    });

    const nextExamIds = Array.from(new Set([...retainedExistingExamIds, ...childExamIds]));

    const nonExamBundleItems = pkg.bundleItems.filter(
      (b) => b.type !== 'exam_course' && b.type !== 'exam'
    );
    const nextExamCourseBundleItems: PackageBundleItem[] = linkedCourses.map((ecId) => {
      const ec = examCourseById.get(ecId);
      const existing = pkg.bundleItems.find((b) => b.type === 'exam_course' && b.id === ecId);
      const activeCount = getExamsForCourseIds([ecId], params.examControls, params.examCourses).filter(
        (ex) => ex.isPublished !== false
      ).length;
      const ecExamCount = activeCount > 0 ? activeCount : (ec?.examCount ?? existing?.examCount ?? 0);
      return {
        id: ecId,
        type: 'exam_course',
        title: ec?.title || existing?.title || ecId,
        subtitle:
          ec?.subtitle || (ecExamCount > 0 ? `${ecExamCount} Exams` : existing?.subtitle),
        driveFileId: ec?.driveFileId || existing?.driveFileId,
        examCount: ecExamCount,
      };
    });
    const nextExamBundleItems: PackageBundleItem[] = nextExamIds.map((exId) => {
      const ex = examById.get(exId);
      const existing = existingExamBundleById.get(exId);
      return {
        id: exId,
        type: 'exam',
        title: ex?.title || existing?.title || exId,
        subtitle: ex?.subject || existing?.subtitle,
        parentCourseId: ex?.courseId || existing?.parentCourseId,
      };
    });

    const nextBundleItems = [
      ...nonExamBundleItems,
      ...nextExamCourseBundleItems,
      ...nextExamBundleItems,
    ];

    const examIdsChanged =
      nextExamIds.length !== pkg.includedExamIds.length ||
      nextExamIds.some((id, idx) => pkg.includedExamIds[idx] !== id);
    const bundleItemsChanged =
      JSON.stringify(nextBundleItems) !== JSON.stringify(pkg.bundleItems);

    if (!examIdsChanged && !bundleItemsChanged) {
      updatedPackages.push(pkg);
      return;
    }

    const nextPkg: PackageItem = {
      ...pkg,
      includeExams: Boolean(pkg.includeExams) || linkedCourses.length > 0 || nextExamIds.length > 0,
      includedExamIds: nextExamIds,
      bundleItems: nextBundleItems,
      updatedAt: nowMs,
      updatedBy: params.adminActor,
    };
    updatedPackages.push(nextPkg);
    changedPackages.push(nextPkg);
  });

  if (changedPackages.length === 0) {
    return packagesList;
  }

  const firestore = requireDb();
  await runResilientWrite(
    'Sync package exams for linked courses',
    async () => {
      const batch = writeBatch(firestore);
      changedPackages.forEach((p) => {
        const docId = sanitizeDocId(p.id);
        batch.set(
          doc(firestore, 'packages', docId),
          {
            includeExams: p.includeExams,
            includedExamIds: p.includedExamIds,
            bundleItems: p.bundleItems,
            updatedAt: p.updatedAt,
            updatedBy: params.adminActor,
          },
          { merge: true }
        );
      });
      await batch.commit();
    },
    changedPackages.map((p) => ({
      docPath: `packages/${sanitizeDocId(p.id)}`,
      fields: {
        includeExams: p.includeExams,
        includedExamIds: p.includedExamIds,
        bundleItems: p.bundleItems,
        updatedAt: p.updatedAt,
        updatedBy: params.adminActor,
      },
      merge: true,
    }))
  );

  return updatedPackages;
}

/* ============================================================
 * Payment Settings (appConfig/payment) & Package Enrollment
 * ============================================================ */
function normalizePaymentMethods(raw: unknown, fallbackPrimary: string): PaymentAccountMethod[] {
  if (Array.isArray(raw)) {
    const cleaned = raw
      .map((item, idx): PaymentAccountMethod | null => {
        if (!item || typeof item !== 'object') return null;
        const obj = item as Record<string, unknown>;
        const number = String(obj.number ?? '').trim();
        const provider = String(obj.provider ?? 'bKash').trim() || 'bKash';
        const accountType = String(obj.accountType ?? 'Personal').trim() || 'Personal';
        const note = String(obj.note ?? '').trim();
        return {
          id: String(obj.id ?? `method_${idx + 1}`),
          provider,
          accountType,
          number,
          ...(note ? { note } : {}),
        };
      })
      .filter((m): m is PaymentAccountMethod => Boolean(m));
    if (cleaned.length > 0) return cleaned;
  }
  if (fallbackPrimary.trim()) {
    return [
      {
        id: 'bkash_primary',
        provider: 'bKash',
        accountType: 'Personal',
        number: fallbackPrimary.trim(),
        note: 'Send Money',
      },
    ];
  }
  return DEFAULT_PAYMENT_CONFIG.paymentMethods.map((m) => ({ ...m }));
}

export async function fetchPaymentConfig(): Promise<PaymentConfig> {
  const firestore = requireDb();
  const path = 'appConfig/payment';
  try {
    const snap = await getDoc(doc(firestore, 'appConfig', 'payment'));
    if (!snap.exists()) {
      return {
        ...DEFAULT_PAYMENT_CONFIG,
        paymentMethods: DEFAULT_PAYMENT_CONFIG.paymentMethods.map((m) => ({ ...m })),
      };
    }
    const data = snap.data();
    const primaryNumber = String(data.primaryNumber ?? '').trim();
    const paymentMethods = normalizePaymentMethods(data.paymentMethods, primaryNumber);
    return {
      paymentMethods,
      primaryNumber: primaryNumber || paymentMethods[0]?.number || '',
      qrCodeImageUrl: String(data.qrCodeImageUrl ?? '').trim(),
      memorizerBackupFolderUrl: String(data.memorizerBackupFolderUrl ?? '').trim(),
      paymentInstructions:
        typeof data.paymentInstructions === 'string' && data.paymentInstructions.trim()
          ? data.paymentInstructions.trim()
          : DEFAULT_PAYMENT_CONFIG.paymentInstructions,
      updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
      updatedAt: data.updatedAt ?? null,
    };
  } catch (error) {
    throw formatFirestoreError(error, OperationType.GET, path, getCurrentUser());
  }
}

export async function savePaymentConfig(
  config: Omit<PaymentConfig, 'updatedAt' | 'updatedBy'>,
  adminActor: string
): Promise<PaymentConfig> {
  const firestore = requireDb();
  const path = 'appConfig/payment';
  const cleanedMethods = config.paymentMethods
    .map((m, idx) => ({
      id: m.id || `method_${idx + 1}`,
      provider: m.provider.trim() || 'bKash',
      accountType: m.accountType.trim() || 'Personal',
      number: m.number.trim(),
      note: (m.note || '').trim(),
    }))
    .filter((m) => m.number.length > 0 || m.provider.length > 0);

  const primaryNumber =
    config.primaryNumber.trim() || cleanedMethods.find((m) => m.number)?.number || '';
  const payload: PaymentConfig = {
    paymentMethods: cleanedMethods.length > 0 ? cleanedMethods : DEFAULT_PAYMENT_CONFIG.paymentMethods,
    primaryNumber,
    qrCodeImageUrl: config.qrCodeImageUrl.trim(),
    memorizerBackupFolderUrl: config.memorizerBackupFolderUrl.trim(),
    paymentInstructions:
      config.paymentInstructions.trim() || DEFAULT_PAYMENT_CONFIG.paymentInstructions,
    updatedBy: adminActor,
    updatedAt: Date.now(),
  };

  const paymentFields = {
    paymentMethods: payload.paymentMethods,
    primaryNumber: payload.primaryNumber,
    qrCodeImageUrl: payload.qrCodeImageUrl,
    memorizerBackupFolderUrl: payload.memorizerBackupFolderUrl,
    paymentInstructions: payload.paymentInstructions,
    updatedBy: adminActor,
  };

  try {
    await runResilientWrite(
      'Save payment config',
      () =>
        setDoc(
          doc(firestore, 'appConfig', 'payment'),
          {
            ...paymentFields,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: path,
          fields: paymentFields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    return payload;
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, getCurrentUser());
  }
}

function normalizeEnrollmentStatus(raw: unknown): PackageEnrollmentStatus {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'pending') return 'pending';
  if (s === 'approved') return 'approved';
  if (s === 'rejected') return 'rejected';
  if (s === 'revoked') return 'revoked';
  return 'active';
}

export function isApprovedEnrollmentStatus(status: PackageEnrollmentStatus): boolean {
  return status === 'approved' || status === 'active';
}

function parsePackageEnrollmentDoc(id: string, data: Record<string, unknown>): PackageEnrollmentRecord {
  const userEmail = String(data.userEmail ?? '');
  const userEmailLower = String(data.userEmailLower ?? userEmail).trim().toLowerCase();
  const createdMs = toMillis(data.createdAt as FirestoreDateValue);
  const enrolledMs = toMillis(data.enrolledAt as FirestoreDateValue);
  return {
    id,
    packageId: String(data.packageId ?? ''),
    packageTitle: String(data.packageTitle ?? data.packageId ?? ''),
    priceText: String(data.priceText ?? ''),
    userId: String(data.userId ?? ''),
    userEmail,
    userEmailLower,
    userName: String(data.userName ?? ''),
    transactionId: String(data.transactionId ?? ''),
    normalizedTransactionId: String(data.normalizedTransactionId ?? data.transactionId ?? ''),
    paymentMethod: String(data.paymentMethod ?? 'bKash'),
    senderPhone: data.senderPhone ? String(data.senderPhone) : undefined,
    matchedAmount: typeof data.matchedAmount === 'number' ? data.matchedAmount : undefined,
    matchedFileName: data.matchedFileName ? String(data.matchedFileName) : undefined,
    note: data.note ? String(data.note) : undefined,
    includedCourseIds: normalizeStringIdList(data.includedCourseIds),
    includedQbIds: normalizeStringIdList(data.includedQbIds),
    includedExamCourseIds: normalizeStringIdList(data.includedExamCourseIds),
    includedExamIds: normalizeStringIdList(data.includedExamIds),
    bundleItems: normalizeBundleItems(data.bundleItems),
    unlockedCourseIds: normalizeStringIdList(data.unlockedCourseIds),
    unlockedCourseKeys: normalizeStringIdList(data.unlockedCourseKeys),
    unlockedCourseDriveFileIds: normalizeStringIdList(data.unlockedCourseDriveFileIds),
    unlockedQbIds: normalizeStringIdList(data.unlockedQbIds),
    unlockedQbDriveFileIds: normalizeStringIdList(data.unlockedQbDriveFileIds),
    unlockedExamCourseIds: normalizeStringIdList(data.unlockedExamCourseIds),
    unlockedExamIds: normalizeStringIdList(data.unlockedExamIds),
    status: normalizeEnrollmentStatus(data.status),
    isActive: typeof data.isActive === 'boolean' ? data.isActive : undefined,
    approvedBy: data.approvedBy ? String(data.approvedBy) : undefined,
    approvedAt: toMillis(data.approvedAt as FirestoreDateValue) ?? undefined,
    createdAt: createdMs ?? undefined,
    enrolledAt: enrolledMs ?? createdMs ?? 0,
  };
}

export async function fetchUserEnrolledPackages(
  uid: string,
  emailOverride?: string
): Promise<PackageEnrollmentRecord[]> {
  const firestore = requireDb();
  const byDocOrPkgKey = new Map<string, PackageEnrollmentRecord>();
  const resolvedEmailLower = (emailOverride || getCurrentUser()?.email || '').trim().toLowerCase();

  // 1. Read user's consolidated packageEntitlements/summary and sync/packageEntitlements
  try {
    const [summarySnap, syncSnap] = await Promise.all([
      getDoc(doc(firestore, 'users', uid, 'packageEntitlements', 'summary')),
      getDoc(doc(firestore, 'users', uid, 'sync', 'packageEntitlements')),
    ]);
    [syncSnap, summarySnap].forEach((snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      if (Array.isArray(data.enrollments)) {
        data.enrollments.forEach((raw) => {
          if (!raw || typeof raw !== 'object') return;
          const rec = parsePackageEnrollmentDoc(
            String((raw as Record<string, unknown>).packageId ?? ''),
            raw as Record<string, unknown>
          );
          if (rec.packageId && isApprovedEnrollmentStatus(rec.status)) {
            byDocOrPkgKey.set(`pkg:${rec.packageId}`, rec);
          }
        });
      }
    });
  } catch {
    // Continue to subcollection / emailEntitlements / packageEnrollments reads
  }

  // 2. Read users/{uid}/enrolledPackages subcollection if rules permit
  try {
    const subSnap = await getDocs(collection(firestore, 'users', uid, 'enrolledPackages'));
    subSnap.docs.forEach((d) => {
      const rec = parsePackageEnrollmentDoc(d.id, d.data());
      const key = `pkg:${rec.packageId || d.id}`;
      if (isApprovedEnrollmentStatus(rec.status)) {
        byDocOrPkgKey.set(key, rec);
      } else {
        byDocOrPkgKey.delete(key);
      }
    });
  } catch {
    // Gracefully skip if rule not deployed yet
  }

  // 3. Read packageEnrollments by userId and by userEmailLower (includes pending, approved, rejected)
  const enrollmentDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
  try {
    const qByUid = query(collection(firestore, 'packageEnrollments'), where('userId', '==', uid));
    const snapUid = await getDocs(qByUid);
    snapUid.docs.forEach((d) => enrollmentDocs.push({ id: d.id, data: d.data() }));
  } catch {
    // Gracefully skip
  }

  if (resolvedEmailLower) {
    try {
      const qByEmail = query(
        collection(firestore, 'packageEnrollments'),
        where('userEmailLower', '==', resolvedEmailLower)
      );
      const snapEmail = await getDocs(qByEmail);
      snapEmail.docs.forEach((d) => enrollmentDocs.push({ id: d.id, data: d.data() }));
    } catch {
      // Gracefully skip if rule not deployed yet
    }
  }

  enrollmentDocs.forEach(({ id, data }) => {
    const rec = parsePackageEnrollmentDoc(id, data);
    if (!rec.packageId) return;
    const pkgKey = `pkg:${rec.packageId}`;
    const existing = byDocOrPkgKey.get(pkgKey);
    if (isApprovedEnrollmentStatus(rec.status)) {
      byDocOrPkgKey.set(pkgKey, rec);
    } else if (rec.status === 'pending') {
      // Keep pending entry unless user already has an approved record for the same package
      if (!existing || !isApprovedEnrollmentStatus(existing.status)) {
        byDocOrPkgKey.set(`pend:${rec.id}`, rec);
      }
    } else if (rec.status === 'revoked' || rec.status === 'rejected') {
      if (!existing || existing.id === rec.id) {
        byDocOrPkgKey.delete(pkgKey);
      }
    }
  });

  // 4. Read emailEntitlements/{emailLower} for pre-login Gmail manual grants
  if (resolvedEmailLower) {
    try {
      const entSnap = await getDoc(doc(firestore, 'emailEntitlements', resolvedEmailLower));
      if (entSnap.exists()) {
        const data = entSnap.data();
        const isEntActive =
          data.isActive !== false &&
          isApprovedEnrollmentStatus(normalizeEnrollmentStatus(data.status || 'approved'));
        if (isEntActive) {
          const activeIds = normalizeStringIdList(data.activePackageIds);
          activeIds.forEach((pkgId) => {
            if (!byDocOrPkgKey.has(`pkg:${pkgId}`)) {
              byDocOrPkgKey.set(`pkg:${pkgId}`, {
                id: `ent_${resolvedEmailLower}_${pkgId}`,
                packageId: pkgId,
                packageTitle: pkgId,
                priceText: '',
                userId: uid,
                userEmail: String(data.userEmail ?? resolvedEmailLower),
                userEmailLower: resolvedEmailLower,
                userName: '',
                transactionId: String(data.lastVerifiedTransactionId ?? 'ADMIN_GRANT'),
                normalizedTransactionId: String(data.lastVerifiedTransactionId ?? 'ADMIN_GRANT'),
                paymentMethod: 'Admin Approval',
                includedCourseIds: normalizeStringIdList(data.unlockedCourseIds),
                includedQbIds: normalizeStringIdList(data.unlockedQbIds),
                includedExamCourseIds: normalizeStringIdList(data.unlockedExamCourseIds),
                includedExamIds: normalizeStringIdList(data.unlockedExamIds),
                bundleItems: [],
                unlockedCourseIds: normalizeStringIdList(data.unlockedCourseIds),
                unlockedCourseKeys: normalizeStringIdList(data.unlockedCourseKeys),
                unlockedCourseDriveFileIds: normalizeStringIdList(data.unlockedCourseDriveFileIds),
                unlockedQbIds: normalizeStringIdList(data.unlockedQbIds),
                unlockedQbDriveFileIds: normalizeStringIdList(data.unlockedQbDriveFileIds),
                unlockedExamCourseIds: normalizeStringIdList(data.unlockedExamCourseIds),
                unlockedExamIds: normalizeStringIdList(data.unlockedExamIds),
                status: 'approved',
                isActive: true,
                enrolledAt: toMillis(data.updatedAt as FirestoreDateValue) ?? Date.now(),
              });
            }
          });
        }
      }
    } catch {
      // Gracefully skip if emailEntitlements rule not yet published
    }
  }

  return Array.from(byDocOrPkgKey.values()).sort((a, b) => b.enrolledAt - a.enrolledAt);
}

export async function fetchAllPackageEnrollments(): Promise<PackageEnrollmentRecord[]> {
  const firestore = requireDb();
  try {
    const snap = await getDocs(collection(firestore, 'packageEnrollments'));
    return snap.docs
      .map((d) => parsePackageEnrollmentDoc(d.id, d.data()))
      .sort((a, b) => b.enrolledAt - a.enrolledAt);
  } catch {
    return [];
  }
}

export interface SubmitPendingEnrollmentInput {
  pkg: PackageItem;
  transactionId: string;
  paymentMethod: string;
  senderPhone?: string;
  userEmail?: string;
}

export interface ApproveOrGrantPackageInput {
  pkg: PackageItem;
  userEmail: string;
  adminEmail: string;
  transactionId?: string;
  paymentMethod?: string;
  senderPhone?: string;
  note?: string;
  existingEnrollmentId?: string;
  existingUserId?: string;
  contentCatalog?: ContentCatalogItem[];
  examControls?: ExamControlItem[];
  examCourses?: ExamCourseCatalogItem[];
}

export interface VerifyAndEnrollInput {
  pkg: PackageItem;
  transactionId: string;
  paymentMethod: string;
  senderPhone?: string;
}

export interface VerifyAndEnrollResult {
  enrollment: PackageEnrollmentRecord;
  alreadyEnrolled: boolean;
  unlockedCounts: {
    courses: number;
    qb: number;
    examCourses: number;
    exams: number;
  };
  matchedFileName?: string;
  matchedAmount?: number;
}

function buildResolvedPackageUnlocks(
  pkg: PackageItem,
  contentCatalog: ContentCatalogItem[] = [],
  examControls: ExamControlItem[] = [],
  examCourses: ExamCourseCatalogItem[] = []
) {
  const catalogById = new Map(contentCatalog.map((item) => [item.id, item]));
  const bundleByKey = new Map(pkg.bundleItems.map((b) => [`${b.type}:${b.id}`, b]));

  const includedCourseIds = Array.from(
    new Set([
      ...pkg.includedCourseIds,
      ...pkg.bundleItems.filter((b) => b.type === 'course').map((b) => b.id),
    ])
  );
  const includedQbIds = Array.from(
    new Set([
      ...pkg.includedQbIds,
      ...pkg.bundleItems.filter((b) => b.type === 'qb').map((b) => b.id),
    ])
  );
  const includedExamCourseIds = Array.from(
    new Set([
      ...pkg.includedExamCourseIds,
      ...pkg.bundleItems.filter((b) => b.type === 'exam_course').map((b) => b.id),
    ])
  );
  const linkedCourseExams = getExamsForCourseIds(
    includedExamCourseIds,
    examControls,
    examCourses
  );
  const includedExamIds = Array.from(
    new Set([
      ...pkg.includedExamIds,
      ...pkg.bundleItems.filter((b) => b.type === 'exam').map((b) => b.id),
      ...linkedCourseExams.map((ex) => ex.examId),
    ])
  );

  const enrichedBundleItems: PackageBundleItem[] = pkg.bundleItems.map((b) => {
    const cat = catalogById.get(b.id);
    if (!cat) return b;
    return {
      ...b,
      title: b.title || cat.title,
      courseKey: b.courseKey || cat.courseKey || normalizeCourseKey(cat.title),
      driveFileId: b.driveFileId || cat.driveFileId,
    };
  });

  // Ensure every selected course/qb/examCourse/exam without bundleItems entry still contributes metadata
  const existingKeys = new Set(enrichedBundleItems.map((b) => `${b.type}:${b.id}`));
  includedCourseIds.forEach((cid) => {
    if (existingKeys.has(`course:${cid}`)) return;
    const cat = catalogById.get(cid);
    if (cat) {
      enrichedBundleItems.push({
        id: cid,
        type: 'course',
        title: cat.title || cid,
        subtitle: cat.category,
        courseKey: cat.courseKey || normalizeCourseKey(cat.title),
        driveFileId: cat.driveFileId,
      });
      existingKeys.add(`course:${cid}`);
    }
  });
  includedQbIds.forEach((qid) => {
    if (existingKeys.has(`qb:${qid}`)) return;
    const cat = catalogById.get(qid);
    if (cat) {
      enrichedBundleItems.push({
        id: qid,
        type: 'qb',
        title: cat.title || qid,
        subtitle: cat.category,
        courseKey: cat.courseKey || normalizeCourseKey(cat.title),
        driveFileId: cat.driveFileId,
      });
      existingKeys.add(`qb:${qid}`);
    }
  });
  const examCourseById = new Map(examCourses.map((ec) => [ec.courseId, ec]));
  includedExamCourseIds.forEach((ecId) => {
    if (existingKeys.has(`exam_course:${ecId}`)) return;
    const ec = examCourseById.get(ecId);
    enrichedBundleItems.push({
      id: ecId,
      type: 'exam_course',
      title: ec?.title || ecId,
      subtitle: ec?.subtitle,
      driveFileId: ec?.driveFileId,
      examCount: ec?.examCount,
    });
    existingKeys.add(`exam_course:${ecId}`);
  });
  const examById = new Map(examControls.map((ex) => [ex.examId, ex]));
  includedExamIds.forEach((exId) => {
    if (existingKeys.has(`exam:${exId}`)) return;
    const ex = examById.get(exId);
    if (ex) {
      enrichedBundleItems.push({
        id: exId,
        type: 'exam',
        title: ex.title || exId,
        subtitle: ex.subject,
        parentCourseId: ex.courseId,
      });
      existingKeys.add(`exam:${exId}`);
    }
  });

  const unlockedCourseKeys = Array.from(
    new Set(
      includedCourseIds
        .map((cid) => {
          const b = bundleByKey.get(`course:${cid}`);
          const cat = catalogById.get(cid);
          return (
            b?.courseKey ||
            cat?.courseKey ||
            normalizeCourseKey(b?.title || cat?.title || cid)
          ).trim();
        })
        .filter(Boolean)
    )
  );

  const unlockedCourseDriveFileIds = Array.from(
    new Set(
      includedCourseIds
        .map((cid) => {
          const b = bundleByKey.get(`course:${cid}`);
          const cat = catalogById.get(cid);
          return String(b?.driveFileId || cat?.driveFileId || '').trim();
        })
        .filter(Boolean)
    )
  );

  const unlockedQbDriveFileIds = Array.from(
    new Set(
      includedQbIds
        .map((qid) => {
          const b = bundleByKey.get(`qb:${qid}`);
          const cat = catalogById.get(qid);
          return String(b?.driveFileId || cat?.driveFileId || '').trim();
        })
        .filter(Boolean)
    )
  );

  return {
    includedCourseIds,
    includedQbIds,
    includedExamCourseIds,
    includedExamIds,
    bundleItems: enrichedBundleItems,
    unlockedCourseIds: includedCourseIds,
    unlockedCourseKeys,
    unlockedCourseDriveFileIds,
    unlockedQbIds: includedQbIds,
    unlockedQbDriveFileIds,
    unlockedExamCourseIds: includedExamCourseIds,
    unlockedExamIds: includedExamIds,
  };
}

export async function submitPendingPackageEnrollment(
  input: SubmitPendingEnrollmentInput
): Promise<PackageEnrollmentRecord> {
  const firestore = requireDb();
  const currentUser = getCurrentUser();
  if (!currentUser || !currentUser.email) {
    throw new Error('প্রথমে আপনার Google (Gmail) অ্যাকাউন্ট দিয়ে সাইন ইন করুন।');
  }

  const trimmedEmail = (input.userEmail || currentUser.email).trim();
  const userEmailLower = trimmedEmail.toLowerCase();
  if (!userEmailLower || !userEmailLower.includes('@')) {
    throw new Error('সঠিক Gmail ঠিকানা লিখুন।');
  }

  const trimmedTrx = input.transactionId.trim();
  if (trimmedTrx.length < 4) {
    throw new Error('সঠিক Transaction ID লিখুন (কমপক্ষে ৪ অক্ষর)।');
  }

  const normalizedTransactionId = trimmedTrx.toUpperCase();
  const nowMs = Date.now();
  const userName = currentUser.displayName || trimmedEmail.split('@')[0] || 'Student';
  const unlocks = buildResolvedPackageUnlocks(input.pkg);

  const docRef = doc(collection(firestore, 'packageEnrollments'));
  const path = `packageEnrollments/${docRef.id}`;

  const payload = {
    id: docRef.id,
    packageId: input.pkg.id,
    packageTitle: input.pkg.title || input.pkg.id,
    priceText: input.pkg.priceText || 'Paid',
    userEmail: trimmedEmail,
    userEmailLower,
    userId: currentUser.uid,
    userName,
    transactionId: trimmedTrx,
    normalizedTransactionId,
    paymentMethod: input.paymentMethod.trim() || 'bKash',
    ...(input.senderPhone?.trim() ? { senderPhone: input.senderPhone.trim() } : {}),
    includedCourseIds: unlocks.includedCourseIds,
    includedQbIds: unlocks.includedQbIds,
    includedExamCourseIds: unlocks.includedExamCourseIds,
    includedExamIds: unlocks.includedExamIds,
    bundleItems: unlocks.bundleItems,
    status: 'pending' as const,
    isActive: true,
    enrolledAt: nowMs,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const restFields: Record<string, unknown> = {
    id: docRef.id,
    packageId: payload.packageId,
    packageTitle: payload.packageTitle,
    priceText: payload.priceText,
    userEmail: payload.userEmail,
    userEmailLower: payload.userEmailLower,
    userId: payload.userId,
    userName: payload.userName,
    transactionId: payload.transactionId,
    normalizedTransactionId: payload.normalizedTransactionId,
    paymentMethod: payload.paymentMethod,
    ...(input.senderPhone?.trim() ? { senderPhone: input.senderPhone.trim() } : {}),
    includedCourseIds: unlocks.includedCourseIds,
    includedQbIds: unlocks.includedQbIds,
    includedExamCourseIds: unlocks.includedExamCourseIds,
    includedExamIds: unlocks.includedExamIds,
    bundleItems: unlocks.bundleItems,
    status: 'pending',
    isActive: true,
    enrolledAt: nowMs,
  };

  try {
    await runResilientWrite(
      'Submit package enrollment',
      () => setDoc(docRef, payload),
      [
        {
          docPath: path,
          fields: restFields,
          merge: false,
          serverTimestampFields: ['createdAt', 'updatedAt'],
        },
      ]
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.WRITE, path, currentUser);
  }

  return {
    id: docRef.id,
    packageId: payload.packageId,
    packageTitle: payload.packageTitle,
    priceText: payload.priceText,
    userId: payload.userId,
    userEmail: payload.userEmail,
    userEmailLower: payload.userEmailLower,
    userName: payload.userName,
    transactionId: payload.transactionId,
    normalizedTransactionId: payload.normalizedTransactionId,
    paymentMethod: payload.paymentMethod,
    senderPhone: input.senderPhone?.trim() || undefined,
    includedCourseIds: unlocks.includedCourseIds,
    includedQbIds: unlocks.includedQbIds,
    includedExamCourseIds: unlocks.includedExamCourseIds,
    includedExamIds: unlocks.includedExamIds,
    bundleItems: unlocks.bundleItems,
    status: 'pending',
    isActive: true,
    createdAt: nowMs,
    enrolledAt: nowMs,
  };
}

async function lookupUidByEmail(emailLower: string, rawEmail: string): Promise<string> {
  const firestore = requireDb();
  const candidates = Array.from(new Set([emailLower, rawEmail].filter(Boolean)));
  for (const cand of candidates) {
    try {
      const snap = await getDocs(query(collection(firestore, 'users'), where('email', '==', cand)));
      if (!snap.empty) {
        return snap.docs[0].id;
      }
    } catch {
      // Ignore query errors and continue
    }
  }
  return '';
}

async function syncUserSubcollectionsForGrant(params: {
  uid: string;
  userEmail: string;
  userEmailLower: string;
  pkg: PackageItem;
  unlocks: ReturnType<typeof buildResolvedPackageUnlocks>;
  enrollmentRecord: PackageEnrollmentRecord;
}) {
  const firestore = requireDb();
  const { uid, userEmail, userEmailLower, pkg, unlocks, enrollmentRecord } = params;
  const nowMs = enrollmentRecord.enrolledAt || Date.now();
  const bundleByKey = new Map(unlocks.bundleItems.map((b) => [`${b.type}:${b.id}`, b]));

  const grantWrites: Array<{
    docPath: string;
    sdkPathSegments: [string, ...string[]];
    fields: Record<string, unknown>;
    serverTimestampFields?: string[];
  }> = [];

  unlocks.includedCourseIds.forEach((courseId) => {
    const safeId = sanitizeDocId(courseId);
    if (!safeId) return;
    const itemMeta = bundleByKey.get(`course:${courseId}`);
    const resolvedTitle = itemMeta?.title || courseId;
    grantWrites.push({
      docPath: `users/${uid}/courses/${safeId}`,
      sdkPathSegments: ['users', uid, 'courses', safeId],
      fields: {
        id: safeId,
        courseId: safeId,
        title: resolvedTitle,
        name: resolvedTitle,
        courseKey: itemMeta?.courseKey || normalizeCourseKey(resolvedTitle),
        driveFileId: itemMeta?.driveFileId || null,
        isEnrolled: true,
        enrolledViaPackageId: pkg.id,
        transactionId: enrollmentRecord.normalizedTransactionId,
        createdAt: nowMs,
        enrolledAt: nowMs,
      },
      serverTimestampFields: ['updatedAt'],
    });
  });

  const examCourseMetaMap = new Map<string, { title: string }>();
  unlocks.includedExamCourseIds.forEach((ecId) => {
    const meta = bundleByKey.get(`exam_course:${ecId}`);
    examCourseMetaMap.set(ecId, { title: meta?.title || ecId });
  });
  unlocks.includedExamIds.forEach((exId) => {
    const meta = bundleByKey.get(`exam:${exId}`);
    if (meta?.parentCourseId && !examCourseMetaMap.has(meta.parentCourseId)) {
      const parentMeta = bundleByKey.get(`exam_course:${meta.parentCourseId}`);
      examCourseMetaMap.set(meta.parentCourseId, {
        title: parentMeta?.title || meta.parentCourseId,
      });
    }
  });

  examCourseMetaMap.forEach((meta, ecId) => {
    const safeEcId = sanitizeDocId(ecId);
    if (!safeEcId) return;
    grantWrites.push({
      docPath: `users/${uid}/examEnrollments/${safeEcId}`,
      sdkPathSegments: ['users', uid, 'examEnrollments', safeEcId],
      fields: {
        id: safeEcId,
        courseId: safeEcId,
        title: meta.title,
        isEnrolled: true,
        enrolledViaPackageId: pkg.id,
        transactionId: enrollmentRecord.normalizedTransactionId,
        enrolledAt: nowMs,
      },
      serverTimestampFields: ['updatedAt'],
    });
  });

  const existingUserEnrollments = await fetchUserEnrolledPackages(uid, userEmailLower).catch(() => []);
  const approvedExisting = existingUserEnrollments.filter(
    (e) => isApprovedEnrollmentStatus(e.status) && e.packageId !== pkg.id
  );
  const mergedEnrollments = [enrollmentRecord, ...approvedExisting];

  const unlockedCourseIds = Array.from(
    new Set(mergedEnrollments.flatMap((e) => e.unlockedCourseIds ?? e.includedCourseIds))
  );
  const unlockedQbIds = Array.from(
    new Set(mergedEnrollments.flatMap((e) => e.unlockedQbIds ?? e.includedQbIds))
  );
  const unlockedExamCourseIds = Array.from(
    new Set(mergedEnrollments.flatMap((e) => e.unlockedExamCourseIds ?? e.includedExamCourseIds))
  );
  const unlockedExamIds = Array.from(
    new Set(mergedEnrollments.flatMap((e) => e.unlockedExamIds ?? e.includedExamIds))
  );
  const unlockedCourseKeys = Array.from(
    new Set([
      ...unlocks.unlockedCourseKeys,
      ...mergedEnrollments.flatMap((e) => [
        ...(e.unlockedCourseKeys ?? []),
        ...e.bundleItems
          .filter((b) => b.type === 'course')
          .map((b) => (b.courseKey || normalizeCourseKey(b.title)).trim())
          .filter(Boolean),
      ]),
    ])
  );
  const unlockedCourseDriveFileIds = Array.from(
    new Set([
      ...unlocks.unlockedCourseDriveFileIds,
      ...mergedEnrollments.flatMap((e) => [
        ...(e.unlockedCourseDriveFileIds ?? []),
        ...e.bundleItems
          .filter((b) => b.type === 'course' && b.driveFileId)
          .map((b) => String(b.driveFileId).trim())
          .filter(Boolean),
      ]),
    ])
  );
  const unlockedQbDriveFileIds = Array.from(
    new Set([
      ...unlocks.unlockedQbDriveFileIds,
      ...mergedEnrollments.flatMap((e) => [
        ...(e.unlockedQbDriveFileIds ?? []),
        ...e.bundleItems
          .filter((b) => b.type === 'qb' && b.driveFileId)
          .map((b) => String(b.driveFileId).trim())
          .filter(Boolean),
      ]),
    ])
  );
  const summaryPayload = {
    userId: uid,
    userEmail,
    userEmailLower,
    status: 'approved',
    isActive: true,
    lastVerifiedTransactionId: enrollmentRecord.normalizedTransactionId,
    lastVerifiedPackageId: pkg.id,
    activePackageIds: mergedEnrollments.map((e) => e.packageId),
    unlockedCourseIds,
    unlockedCourseKeys,
    unlockedCourseDriveFileIds,
    unlockedQbIds,
    unlockedQbDriveFileIds,
    unlockedExamCourseIds,
    unlockedExamIds,
    enrollments: mergedEnrollments,
    updatedAt: nowMs,
  };

  grantWrites.push(
    {
      docPath: `users/${uid}/sync/packageEntitlements`,
      sdkPathSegments: ['users', uid, 'sync', 'packageEntitlements'],
      fields: summaryPayload,
    },
    {
      docPath: `users/${uid}/packageEntitlements/summary`,
      sdkPathSegments: ['users', uid, 'packageEntitlements', 'summary'],
      fields: summaryPayload,
    },
    {
      docPath: `users/${uid}/enrolledPackages/${sanitizeDocId(pkg.id)}`,
      sdkPathSegments: ['users', uid, 'enrolledPackages', sanitizeDocId(pkg.id)],
      fields: { ...enrollmentRecord },
      serverTimestampFields: ['updatedAt'],
    }
  );

  await runResilientWrite(
    'Sync user package entitlements',
    async () => {
      const batch = writeBatch(firestore);
      grantWrites.forEach((gw) => {
        const [col, ...rest] = gw.sdkPathSegments;
        const payload = gw.serverTimestampFields
          ? { ...gw.fields, updatedAt: serverTimestamp() }
          : gw.fields;
        batch.set(doc(firestore, col, ...rest), payload, { merge: true });
      });
      await batch.commit();
    },
    grantWrites.map((gw) => ({
      docPath: gw.docPath,
      fields: gw.fields,
      merge: true,
      serverTimestampFields: gw.serverTimestampFields,
    }))
  );
}

export async function approveOrGrantPackageEnrollment(
  input: ApproveOrGrantPackageInput
): Promise<PackageEnrollmentRecord> {
  const firestore = requireDb();
  const trimmedEmail = input.userEmail.trim();
  const userEmailLower = trimmedEmail.toLowerCase();
  if (!userEmailLower || !userEmailLower.includes('@')) {
    throw new Error('Valid Gmail address is required.');
  }

  const resolvedExamControls =
    input.examControls ??
    (input.pkg.includedExamCourseIds.length > 0 ? await fetchExamControls().catch(() => []) : []);
  const unlocks = buildResolvedPackageUnlocks(
    input.pkg,
    input.contentCatalog ?? [],
    resolvedExamControls,
    input.examCourses ?? []
  );
  const nowMs = Date.now();
  const trxRaw = (input.transactionId || '').trim() || `MANUAL_${nowMs.toString(36).toUpperCase()}`;
  const normalizedTrx = trxRaw.toUpperCase();
  const enrollmentId =
    input.existingEnrollmentId?.trim() ||
    sanitizeDocId(`grant_${userEmailLower.replace(/[^a-z0-9]/g, '_').slice(0, 28)}_${input.pkg.id}_${nowMs.toString(36)}`);

  const resolvedUid =
    input.existingUserId?.trim() || (await lookupUidByEmail(userEmailLower, trimmedEmail));
  const userName = trimmedEmail.split('@')[0] || 'Student';

  const enrollmentRecord: PackageEnrollmentRecord = {
    id: enrollmentId,
    packageId: input.pkg.id,
    packageTitle: input.pkg.title || input.pkg.id,
    priceText: input.pkg.priceText,
    userId: resolvedUid,
    userEmail: trimmedEmail,
    userEmailLower,
    userName,
    transactionId: trxRaw,
    normalizedTransactionId: normalizedTrx,
    paymentMethod: (input.paymentMethod || '').trim() || 'Admin Grant',
    senderPhone: input.senderPhone?.trim() || undefined,
    note: input.note?.trim() || undefined,
    includedCourseIds: unlocks.includedCourseIds,
    includedQbIds: unlocks.includedQbIds,
    includedExamCourseIds: unlocks.includedExamCourseIds,
    includedExamIds: unlocks.includedExamIds,
    bundleItems: unlocks.bundleItems,
    unlockedCourseIds: unlocks.unlockedCourseIds,
    unlockedCourseKeys: unlocks.unlockedCourseKeys,
    unlockedCourseDriveFileIds: unlocks.unlockedCourseDriveFileIds,
    unlockedQbIds: unlocks.unlockedQbIds,
    unlockedQbDriveFileIds: unlocks.unlockedQbDriveFileIds,
    unlockedExamCourseIds: unlocks.unlockedExamCourseIds,
    unlockedExamIds: unlocks.unlockedExamIds,
    status: 'approved',
    isActive: true,
    approvedBy: input.adminEmail,
    approvedAt: nowMs,
    createdAt: nowMs,
    enrolledAt: nowMs,
  };

  // 1. Update/Create packageEnrollments/{docId}
  const enrollRef = doc(firestore, 'packageEnrollments', enrollmentId);
  const enrollBaseFields: Record<string, unknown> = {
    id: enrollmentId,
    packageId: enrollmentRecord.packageId,
    packageTitle: enrollmentRecord.packageTitle,
    priceText: enrollmentRecord.priceText,
    userId: resolvedUid,
    userEmail: trimmedEmail,
    userEmailLower,
    userName,
    transactionId: trxRaw,
    normalizedTransactionId: normalizedTrx,
    paymentMethod: enrollmentRecord.paymentMethod,
    ...(enrollmentRecord.senderPhone ? { senderPhone: enrollmentRecord.senderPhone } : {}),
    ...(enrollmentRecord.note ? { note: enrollmentRecord.note } : {}),
    includedCourseIds: unlocks.includedCourseIds,
    includedQbIds: unlocks.includedQbIds,
    includedExamCourseIds: unlocks.includedExamCourseIds,
    includedExamIds: unlocks.includedExamIds,
    bundleItems: unlocks.bundleItems,
    unlockedCourseIds: unlocks.unlockedCourseIds,
    unlockedCourseKeys: unlocks.unlockedCourseKeys,
    unlockedCourseDriveFileIds: unlocks.unlockedCourseDriveFileIds,
    unlockedQbIds: unlocks.unlockedQbIds,
    unlockedQbDriveFileIds: unlocks.unlockedQbDriveFileIds,
    unlockedExamCourseIds: unlocks.unlockedExamCourseIds,
    unlockedExamIds: unlocks.unlockedExamIds,
    status: 'approved',
    isActive: true,
    approvedBy: input.adminEmail,
    ...(input.existingEnrollmentId ? {} : { enrolledAt: nowMs }),
  };

  await runResilientWrite(
    'Approve package enrollment',
    () =>
      setDoc(
        enrollRef,
        {
          ...enrollBaseFields,
          approvedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          ...(input.existingEnrollmentId ? {} : { createdAt: serverTimestamp() }),
        },
        { merge: true }
      ),
    [
      {
        docPath: `packageEnrollments/${enrollmentId}`,
        fields: enrollBaseFields,
        merge: true,
        serverTimestampFields: [
          'approvedAt',
          'updatedAt',
          ...(input.existingEnrollmentId ? [] : ['createdAt']),
        ],
      },
    ]
  );

  // 2. Upsert emailEntitlements/{userEmailLower} using set(..., { merge: true }) & safe arrayUnion
  const entRef = doc(firestore, 'emailEntitlements', userEmailLower);
  const existingEntData = await readDocDataResilient(`emailEntitlements/${userEmailLower}`);
  const entExists = existingEntData !== null;

  const entBaseFields: Record<string, unknown> = {
    userEmail: trimmedEmail,
    userEmailLower,
    status: 'approved',
    isActive: true,
    lastVerifiedPackageId: input.pkg.id,
    lastVerifiedTransactionId: normalizedTrx,
    approvedBy: input.adminEmail,
    updatedBy: input.adminEmail,
  };
  const entPayload: Record<string, unknown> = {
    ...entBaseFields,
    activePackageIds: arrayUnion(input.pkg.id),
    approvedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const restArrayUnions: Array<{ fieldPath: string; elements: unknown[] }> = [
    { fieldPath: 'activePackageIds', elements: [input.pkg.id] },
  ];

  const applyUnlockUnion = (fieldPath: string, values: string[]) => {
    if (values.length > 0) {
      entPayload[fieldPath] = arrayUnion(...values);
      restArrayUnions.push({ fieldPath, elements: values });
    } else if (!entExists) {
      entPayload[fieldPath] = [];
      entBaseFields[fieldPath] = [];
    }
  };

  applyUnlockUnion('unlockedCourseIds', unlocks.unlockedCourseIds);
  applyUnlockUnion('unlockedCourseKeys', unlocks.unlockedCourseKeys);
  applyUnlockUnion('unlockedCourseDriveFileIds', unlocks.unlockedCourseDriveFileIds);
  applyUnlockUnion('unlockedQbIds', unlocks.unlockedQbIds);
  applyUnlockUnion('unlockedQbDriveFileIds', unlocks.unlockedQbDriveFileIds);
  applyUnlockUnion('unlockedExamCourseIds', unlocks.unlockedExamCourseIds);
  applyUnlockUnion('unlockedExamIds', unlocks.unlockedExamIds);

  await runResilientWrite(
    'Update email entitlements',
    () => setDoc(entRef, entPayload, { merge: true }),
    [
      {
        docPath: `emailEntitlements/${userEmailLower}`,
        fields: entBaseFields,
        merge: true,
        serverTimestampFields: ['approvedAt', 'updatedAt'],
        arrayUnionFields: restArrayUnions,
      },
    ]
  );

  // 3. Also sync users/{uid}/sync/packageEntitlements & subcollections when UID is known
  if (resolvedUid) {
    await syncUserSubcollectionsForGrant({
      uid: resolvedUid,
      userEmail: trimmedEmail,
      userEmailLower,
      pkg: input.pkg,
      unlocks,
      enrollmentRecord,
    }).catch(() => null);
  }

  return enrollmentRecord;
}

export async function rejectPackageEnrollmentAdmin(
  record: PackageEnrollmentRecord,
  adminEmail: string,
  note?: string
): Promise<void> {
  const firestore = requireDb();
  const path = `packageEnrollments/${record.id}`;
  const rejectFields: Record<string, unknown> = {
    status: 'rejected',
    isActive: false,
    ...(note?.trim() ? { note: note.trim() } : {}),
    rejectedBy: adminEmail,
  };
  try {
    await runResilientWrite(
      'Reject package enrollment',
      () =>
        updateDoc(doc(firestore, 'packageEnrollments', record.id), {
          ...rejectFields,
          rejectedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      [
        {
          docPath: path,
          fields: rejectFields,
          merge: true,
          serverTimestampFields: ['rejectedAt', 'updatedAt'],
        },
      ]
    );
  } catch (error) {
    throw formatFirestoreError(error, OperationType.UPDATE, path, getCurrentUser());
  }
}

async function persistPackageEntitlements(params: {
  pkg: PackageItem;
  uid: string;
  userEmail: string;
  userName: string;
  transactionId: string;
  normalizedTransactionId: string;
  paymentMethod: string;
  senderPhone?: string;
  matchedAmount?: number;
  matchedFileName?: string;
  enrolledAt: number;
  alreadyClaimedByUser: boolean;
  firestoreClaimPersisted?: boolean;
}): Promise<VerifyAndEnrollResult> {
  const firestore = requireDb();
  const {
    pkg,
    uid,
    userEmail,
    userName,
    transactionId,
    normalizedTransactionId,
    paymentMethod,
    senderPhone,
    matchedAmount,
    matchedFileName,
    enrolledAt,
    alreadyClaimedByUser,
    firestoreClaimPersisted,
  } = params;

  const userEmailLower = userEmail.trim().toLowerCase();
  const resolvedExamControls =
    pkg.includedExamCourseIds.length > 0 ? await fetchExamControls().catch(() => []) : [];
  const unlocks = buildResolvedPackageUnlocks(pkg, [], resolvedExamControls);

  const enrollmentRecord: PackageEnrollmentRecord = {
    id: `${uid}_${pkg.id}`,
    packageId: pkg.id,
    packageTitle: pkg.title || pkg.id,
    priceText: pkg.priceText,
    userId: uid,
    userEmail,
    userEmailLower,
    userName,
    transactionId,
    normalizedTransactionId,
    paymentMethod,
    senderPhone,
    matchedAmount,
    matchedFileName,
    includedCourseIds: unlocks.includedCourseIds,
    includedQbIds: unlocks.includedQbIds,
    includedExamCourseIds: unlocks.includedExamCourseIds,
    includedExamIds: unlocks.includedExamIds,
    bundleItems: unlocks.bundleItems,
    unlockedCourseIds: unlocks.unlockedCourseIds,
    unlockedCourseKeys: unlocks.unlockedCourseKeys,
    unlockedCourseDriveFileIds: unlocks.unlockedCourseDriveFileIds,
    unlockedQbIds: unlocks.unlockedQbIds,
    unlockedQbDriveFileIds: unlocks.unlockedQbDriveFileIds,
    unlockedExamCourseIds: unlocks.unlockedExamCourseIds,
    unlockedExamIds: unlocks.unlockedExamIds,
    status: 'active',
    isActive: true,
    enrolledAt,
  };

  // Ensure transactionClaims/{normalizedTransactionId} exists if server REST call couldn't create it
  if (!firestoreClaimPersisted) {
    try {
      const claimId = sanitizeDocId(normalizedTransactionId);
      const claimRef = doc(firestore, 'transactionClaims', claimId);
      const existingClaimData = await readDocDataResilient(`transactionClaims/${claimId}`);
      if (existingClaimData === null) {
        const claimFields = {
          normalizedTransactionId: claimId,
          transactionId,
          claimedByUid: uid,
          claimedByEmail: userEmail,
          packageId: pkg.id,
          packageTitle: pkg.title || pkg.id,
          paymentMethod,
          ...(typeof matchedAmount === 'number' ? { matchedAmount } : {}),
          claimedAt: enrolledAt,
        };
        await runResilientWrite(
          'Create transaction claim',
          () => setDoc(claimRef, claimFields),
          [{ docPath: `transactionClaims/${claimId}`, fields: claimFields, merge: false }]
        );
      }
    } catch {
      // Non-fatal fallback; users/{uid}/sync/packageEntitlements & users/{uid}/courses still persist
    }
  }

  await syncUserSubcollectionsForGrant({
    uid,
    userEmail,
    userEmailLower,
    pkg,
    unlocks,
    enrollmentRecord,
  });

  // Also persist packageEnrollments for Free package instant tracking (best-effort)
  try {
    const enrollDocId = sanitizeDocId(`${uid}_${pkg.id}`);
    const enrollFields = {
      ...enrollmentRecord,
      status: 'pending', // Note: non-admin client rule allows status: 'pending' create; admin sync uses Free rules
    };
    await runResilientWrite(
      'Save enrollment record',
      () =>
        setDoc(
          doc(firestore, 'packageEnrollments', enrollDocId),
          {
            ...enrollFields,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      [
        {
          docPath: `packageEnrollments/${enrollDocId}`,
          fields: enrollFields,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
  } catch {
    // Non-fatal if client doesn't have admin update rights on existing doc
  }

  return {
    enrollment: enrollmentRecord,
    alreadyEnrolled: alreadyClaimedByUser,
    unlockedCounts: {
      courses: unlocks.includedCourseIds.length,
      qb: unlocks.includedQbIds.length,
      examCourses: unlocks.includedExamCourseIds.length,
      exams: unlocks.includedExamIds.length,
    },
    matchedFileName,
    matchedAmount,
  };
}

export async function verifyAndEnrollPackageWithTransaction(
  input: VerifyAndEnrollInput
): Promise<VerifyAndEnrollResult> {
  const currentUser = getCurrentUser();
  if (!currentUser || !currentUser.email) {
    throw new Error('প্রথমে আপনার Google (Gmail) অ্যাকাউন্ট দিয়ে সাইন ইন করুন।');
  }

  const trimmedTrx = input.transactionId.trim();
  if (trimmedTrx.length < 4) {
    throw new Error('সঠিক Transaction ID লিখুন (কমপক্ষে ৪ অক্ষর)।');
  }

  const idToken = await currentUser.getIdToken(true);

  const response = await fetch('/api/payments/verify-transaction', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      packageId: input.pkg.id,
      transactionId: trimmedTrx,
      paymentMethod: input.paymentMethod.trim() || 'bKash',
      senderPhone: (input.senderPhone || '').trim(),
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    verified?: boolean;
    alreadyClaimedByUser?: boolean;
    claim?: {
      normalizedTransactionId: string;
      transactionId: string;
      claimedAt: number;
    };
    matchedRecord?: {
      amount?: number;
      fileName?: string;
    };
  };

  if (!response.ok || !payload.verified) {
    throw new Error(payload.error || 'Transaction ID যাচাই করা যায়নি।');
  }

  const userEmail = currentUser.email;
  const userName = currentUser.displayName || userEmail.split('@')[0] || 'Learner';
  return persistPackageEntitlements({
    pkg: input.pkg,
    uid: currentUser.uid,
    userEmail,
    userName,
    transactionId: trimmedTrx,
    normalizedTransactionId: payload.claim?.normalizedTransactionId || trimmedTrx.toUpperCase(),
    paymentMethod: input.paymentMethod.trim() || 'bKash',
    senderPhone: input.senderPhone?.trim() || undefined,
    matchedAmount: payload.matchedRecord?.amount,
    matchedFileName: payload.matchedRecord?.fileName,
    enrolledAt: payload.claim?.claimedAt || Date.now(),
    alreadyClaimedByUser: Boolean(payload.alreadyClaimedByUser),
    firestoreClaimPersisted: true,
  });
}

export async function enrollFreePackage(pkg: PackageItem): Promise<VerifyAndEnrollResult> {
  const currentUser = getCurrentUser();
  if (!currentUser || !currentUser.email) {
    throw new Error('প্রথমে আপনার Google (Gmail) অ্যাকাউন্ট দিয়ে সাইন ইন করুন।');
  }

  const idToken = await currentUser.getIdToken(true);
  const response = await fetch('/api/payments/enroll-free', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      packageId: pkg.id,
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    verified?: boolean;
    alreadyClaimedByUser?: boolean;
    firestoreClaimPersisted?: boolean;
    claim?: {
      normalizedTransactionId: string;
      transactionId: string;
      claimedAt: number;
    };
  };

  if (!response.ok || !payload.verified || !payload.claim?.normalizedTransactionId) {
    throw new Error(payload.error || 'ফ্রি প্যাকেজ অ্যাক্টিভ করা যায়নি।');
  }

  const userEmail = currentUser.email;
  const userName = currentUser.displayName || userEmail.split('@')[0] || 'Learner';
  return persistPackageEntitlements({
    pkg,
    uid: currentUser.uid,
    userEmail,
    userName,
    transactionId: payload.claim.transactionId || 'FREE',
    normalizedTransactionId: payload.claim.normalizedTransactionId,
    paymentMethod: 'Free',
    matchedAmount: 0,
    enrolledAt: payload.claim.claimedAt || Date.now(),
    alreadyClaimedByUser: Boolean(payload.alreadyClaimedByUser),
    firestoreClaimPersisted: Boolean(payload.firestoreClaimPersisted),
  });
}

export async function revokePackageEnrollmentAdmin(record: PackageEnrollmentRecord): Promise<void> {
  const firestore = requireDb();
  const currentUser = getCurrentUser();
  if (!currentUser) {
    throw new Error('Administrator sign-in required.');
  }

  const idToken = await currentUser.getIdToken();
  const emailLower = (record.userEmailLower || record.userEmail || '').trim().toLowerCase();

  // Release claim lock on server if any
  if (record.normalizedTransactionId || record.transactionId) {
    await fetch(
      `/api/payments/claims/${encodeURIComponent(record.normalizedTransactionId || record.transactionId)}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      }
    ).catch(() => null);
  }

  const revokeRestWrites: RestWriteSpec[] = [
    {
      docPath: `packageEnrollments/${record.id}`,
      fields: { status: 'revoked', isActive: false },
      merge: true,
      serverTimestampFields: ['updatedAt'],
    },
  ];
  const ops: Promise<unknown>[] = [
    runResilientWrite(
      'Revoke package enrollment',
      () =>
        updateDoc(doc(firestore, 'packageEnrollments', record.id), {
          status: 'revoked',
          isActive: false,
          updatedAt: serverTimestamp(),
        }),
      [revokeRestWrites[0]]
    ),
  ];

  if (record.normalizedTransactionId || record.transactionId) {
    const claimDocId = sanitizeDocId(record.normalizedTransactionId || record.transactionId);
    if (claimDocId) {
      ops.push(
        runResilientWrite(
          'Delete transaction claim',
          () => deleteDoc(doc(firestore, 'transactionClaims', claimDocId)),
          [{ docPath: `transactionClaims/${claimDocId}`, deleteDoc: true }]
        )
      );
    }
  }

  if (record.userId && record.packageId) {
    const pkgDocId = sanitizeDocId(record.packageId);
    ops.push(
      runResilientWrite(
        'Remove user enrolled package',
        () =>
          deleteDoc(doc(firestore, 'users', record.userId, 'enrolledPackages', pkgDocId)),
        [{ docPath: `users/${record.userId}/enrolledPackages/${pkgDocId}`, deleteDoc: true }]
      )
    );
  }

  await Promise.allSettled(ops);

  // Recompute remaining approved enrollments for emailEntitlements/{emailLower} & users/{uid}/sync/packageEntitlements
  if (emailLower) {
    try {
      const snap = await getDocs(
        query(collection(firestore, 'packageEnrollments'), where('userEmailLower', '==', emailLower))
      );
      const remaining = snap.docs
        .map((d) => parsePackageEnrollmentDoc(d.id, d.data()))
        .filter((e) => e.id !== record.id && isApprovedEnrollmentStatus(e.status));

      const activePackageIds = Array.from(new Set(remaining.map((e) => e.packageId).filter(Boolean)));
      const unlockedCourseIds = Array.from(
        new Set(remaining.flatMap((e) => e.unlockedCourseIds ?? e.includedCourseIds))
      );
      const unlockedCourseKeys = Array.from(
        new Set(remaining.flatMap((e) => e.unlockedCourseKeys ?? []))
      );
      const unlockedCourseDriveFileIds = Array.from(
        new Set(remaining.flatMap((e) => e.unlockedCourseDriveFileIds ?? []))
      );
      const unlockedQbIds = Array.from(
        new Set(remaining.flatMap((e) => e.unlockedQbIds ?? e.includedQbIds))
      );
      const unlockedQbDriveFileIds = Array.from(
        new Set(remaining.flatMap((e) => e.unlockedQbDriveFileIds ?? []))
      );
      const unlockedExamCourseIds = Array.from(
        new Set(remaining.flatMap((e) => e.unlockedExamCourseIds ?? e.includedExamCourseIds))
      );
      const unlockedExamIds = Array.from(
        new Set(remaining.flatMap((e) => e.unlockedExamIds ?? e.includedExamIds))
      );

      const entRevokeFields = {
        userEmailLower: emailLower,
        status: remaining.length > 0 ? 'approved' : 'revoked',
        isActive: remaining.length > 0,
        activePackageIds,
        unlockedCourseIds,
        unlockedCourseKeys,
        unlockedCourseDriveFileIds,
        unlockedQbIds,
        unlockedQbDriveFileIds,
        unlockedExamCourseIds,
        unlockedExamIds,
        updatedBy: currentUser.email || 'admin',
      };

      await runResilientWrite(
        'Recompute email entitlements',
        () =>
          setDoc(
            doc(firestore, 'emailEntitlements', emailLower),
            { ...entRevokeFields, updatedAt: serverTimestamp() },
            { merge: true }
          ),
        [
          {
            docPath: `emailEntitlements/${emailLower}`,
            fields: entRevokeFields,
            merge: true,
            serverTimestampFields: ['updatedAt'],
          },
        ]
      );

      if (record.userId) {
        const userSyncPayload = {
          userId: record.userId,
          userEmail: record.userEmail,
          userEmailLower: emailLower,
          status: remaining.length > 0 ? 'approved' : 'revoked',
          isActive: remaining.length > 0,
          activePackageIds,
          unlockedCourseIds,
          unlockedCourseKeys,
          unlockedCourseDriveFileIds,
          unlockedQbIds,
          unlockedQbDriveFileIds,
          unlockedExamCourseIds,
          unlockedExamIds,
          enrollments: remaining,
          updatedAt: Date.now(),
        };
        await Promise.allSettled([
          runResilientWrite(
            'Update user sync entitlements',
            () =>
              setDoc(
                doc(firestore, 'users', record.userId, 'sync', 'packageEntitlements'),
                userSyncPayload,
                { merge: true }
              ),
            [
              {
                docPath: `users/${record.userId}/sync/packageEntitlements`,
                fields: userSyncPayload,
                merge: true,
              },
            ]
          ),
          runResilientWrite(
            'Update user summary entitlements',
            () =>
              setDoc(
                doc(firestore, 'users', record.userId, 'packageEntitlements', 'summary'),
                userSyncPayload,
                { merge: true }
              ),
            [
              {
                docPath: `users/${record.userId}/packageEntitlements/summary`,
                fields: userSyncPayload,
                merge: true,
              },
            ]
          ),
        ]);
      }
    } catch {
      // Non-fatal recompute error
    }
  }
}

export interface BackupScanTestResult {
  filesCount: number;
  totalRecords: number;
  files: Array<{
    id: string;
    name: string;
    mimeType: string;
    recordCount: number;
    error?: string;
  }>;
}

export async function testBackupFolderScan(
  backupFolderUrl: string,
  driveAccessToken?: string | null
): Promise<BackupScanTestResult> {
  const currentUser = getCurrentUser();
  if (!currentUser) {
    throw new Error('Administrator sign-in required.');
  }
  const idToken = await currentUser.getIdToken();
  const res = await fetch('/api/payments/test-backup-scan', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      backupFolderUrl: backupFolderUrl.trim(),
      driveAccessToken: driveAccessToken || undefined,
    }),
  });
  const payload = (await res.json().catch(() => ({}))) as BackupScanTestResult & { error?: string };
  if (!res.ok) {
    throw new Error(payload.error || 'Failed to scan memorizer backup folder.');
  }
  return payload;
}

export interface SubmitWebExamAttemptInput {
  userId: string;
  participantName: string;
  exam: ExamControlItem;
  obtainedMarks: number;
  totalMarks: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  durationSecondsUsed: number;
  passed: boolean;
}

export interface SubmitWebExamAttemptResult {
  attemptId: string;
  leaderboardUpdated: boolean;
  courseLeaderboardUpdated: boolean;
  isNewBest: boolean;
}

/**
 * Persists a signed-in student's web exam attempt and updates the exam/course leaderboards.
 * Uses only client-side Firestore SDK calls compliant with existing firestore.rules.
 */
export async function submitWebExamAttempt(
  input: SubmitWebExamAttemptInput
): Promise<SubmitWebExamAttemptResult> {
  const firestore = requireDb();
  const uid = input.userId.trim();
  if (!uid) {
    throw new Error('Sign in required to save exam result.');
  }

  const safeName = (input.participantName.trim() || 'Student').slice(0, 120);
  const examDocId = sanitizeDocId(input.exam.examId);
  if (!examDocId) {
    throw new Error('Invalid exam ID.');
  }
  const courseDocId = sanitizeDocId(input.exam.courseId || '');
  const obtainedMarks = Number(input.obtainedMarks.toFixed(2));
  const totalMarks = Number(input.totalMarks.toFixed(2));
  const durationSecondsUsed = Math.max(0, Math.round(input.durationSecondsUsed));
  const nowAttemptId = `web_${examDocId}_${Date.now()}`;
  const isRunningAttempt = input.exam.status === 'Running';

  await setDoc(doc(firestore, 'users', uid, 'examAttempts', nowAttemptId), {
    id: nowAttemptId,
    examId: input.exam.examId,
    examDocId,
    examCourseId: input.exam.courseId || '',
    examTitle: input.exam.title,
    obtainedMarks,
    totalMarks,
    correctCount: input.correctCount,
    wrongCount: input.wrongCount,
    skippedCount: input.skippedCount,
    durationSecondsUsed,
    passed: input.passed,
    isRunningAttempt,
    source: 'web',
    attemptedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  let leaderboardUpdated = false;
  let isNewBest = true;

  try {
    const lbRef = doc(firestore, 'examLeaderboards', examDocId, 'entries', uid);
    const existingSnap = await getDoc(lbRef);
    if (existingSnap.exists()) {
      const prev = existingSnap.data();
      const prevMarks = Number(prev.obtainedMarks ?? -Infinity);
      const prevDur = Number(prev.durationSecondsUsed ?? Infinity);
      isNewBest =
        obtainedMarks > prevMarks ||
        (obtainedMarks === prevMarks && durationSecondsUsed <= prevDur);
    }

    if (isNewBest) {
      await setDoc(
        lbRef,
        {
          userId: uid,
          examId: examDocId,
          rawExamId: input.exam.examId,
          examCourseId: input.exam.courseId || '',
          participantName: safeName,
          obtainedMarks,
          totalMarks,
          correctCount: input.correctCount,
          wrongCount: input.wrongCount,
          skippedCount: input.skippedCount,
          durationSecondsUsed,
          passed: input.passed,
          attemptedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      leaderboardUpdated = true;
    }
  } catch {
    // Attempt is already saved even if leaderboard write fails
  }

  let courseLeaderboardUpdated = false;
  if (courseDocId && input.exam.courseId) {
    try {
      const attemptsSnap = await getDocs(
        query(
          collection(firestore, 'users', uid, 'examAttempts'),
          where('examCourseId', '==', input.exam.courseId)
        )
      );
      const bestByExam = new Map<
        string,
        {
          obtainedMarks: number;
          totalMarks: number;
          durationSecondsUsed: number;
          correctCount: number;
          wrongCount: number;
        }
      >();
      attemptsSnap.docs.forEach((d) => {
        const data = d.data();
        const key = sanitizeDocId(String(data.examId ?? d.id));
        if (!key) return;
        const candMarks = Number(data.obtainedMarks ?? 0);
        const candTotal = Number(data.totalMarks ?? 0);
        const candDur = Math.max(0, Number(data.durationSecondsUsed ?? 0));
        const candCorrect = Math.max(0, Number(data.correctCount ?? 0));
        const candWrong = Math.max(0, Number(data.wrongCount ?? 0));
        const prev = bestByExam.get(key);
        if (
          !prev ||
          candMarks > prev.obtainedMarks ||
          (candMarks === prev.obtainedMarks && candDur < prev.durationSecondsUsed)
        ) {
          bestByExam.set(key, {
            obtainedMarks: candMarks,
            totalMarks: candTotal,
            durationSecondsUsed: candDur,
            correctCount: candCorrect,
            wrongCount: candWrong,
          });
        }
      });

      let totalObtained = 0;
      let totalPossible = 0;
      let totalDuration = 0;
      let totalCorrect = 0;
      let totalAttempted = 0;
      bestByExam.forEach((entry) => {
        totalObtained += entry.obtainedMarks;
        totalPossible += entry.totalMarks;
        totalDuration += entry.durationSecondsUsed;
        totalCorrect += entry.correctCount;
        totalAttempted += entry.correctCount + entry.wrongCount;
      });
      const avgAccuracyPercent =
        totalAttempted > 0
          ? Number(((totalCorrect / totalAttempted) * 100).toFixed(1))
          : totalPossible > 0
          ? Number(Math.max(0, (totalObtained / totalPossible) * 100).toFixed(1))
          : 0;

      await setDoc(
        doc(firestore, 'examCourseLeaderboards', courseDocId, 'entries', uid),
        {
          userId: uid,
          courseId: courseDocId,
          rawCourseId: input.exam.courseId,
          participantName: safeName,
          totalObtainedMarks: Number(totalObtained.toFixed(2)),
          totalPossibleMarks: Number(totalPossible.toFixed(2)),
          examsParticipated: bestByExam.size,
          avgAccuracyPercent,
          totalDurationSeconds: Math.round(totalDuration),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      courseLeaderboardUpdated = true;
    } catch {
      // Non-fatal
    }
  }

  return {
    attemptId: nowAttemptId,
    leaderboardUpdated,
    courseLeaderboardUpdated,
    isNewBest,
  };
}

/* ============================================================
 * Web Exam Question Snapshots (appConfig/webExam_<examDocId>)
 * Uses existing appConfig rule (allow read: if true; allow write: if isAdmin();)
 * so public website exam links work instantaneously on every host without Drive proxy errors.
 * ============================================================ */
const MAX_WEB_EXAM_SNAPSHOT_BYTES = 850_000;

export interface WebExamQuestionCompact {
  id: string;
  question: string;
  options: string[];
  ans: string;
  explanation: string;
  stem: string;
  subject?: string;
}

export async function fetchWebExamSnapshot(
  examId: string
): Promise<WebExamQuestionCompact[] | null> {
  const firestore = requireDb();
  const examDocId = sanitizeDocId(examId);
  if (!examDocId) return null;
  try {
    const snap = await getDoc(doc(firestore, 'appConfig', `webExam_${examDocId}`));
    if (!snap.exists()) return null;
    const data = snap.data();
    const raw = data?.questions;
    if (!Array.isArray(raw) || raw.length === 0) return null;
    const normalized: WebExamQuestionCompact[] = raw
      .map((item, idx) => {
        if (!item || typeof item !== 'object') return null;
        const obj = item as Record<string, unknown>;
        const options = Array.isArray(obj.options)
          ? obj.options.map((o) => String(o ?? ''))
          : [];
        const questionText = String(obj.question ?? '').trim();
        if (!questionText || options.length === 0) return null;
        return {
          id: String(obj.id ?? `q_${idx + 1}`),
          question: questionText,
          options,
          ans: String(obj.ans ?? ''),
          explanation: typeof obj.explanation === 'string' ? obj.explanation : '',
          stem: typeof obj.stem === 'string' ? obj.stem : '',
          subject: typeof obj.subject === 'string' && obj.subject.trim() ? obj.subject.trim() : undefined,
        };
      })
      .filter((q): q is NonNullable<typeof q> => q !== null);
    return normalized.length > 0 ? normalized : null;
  } catch {
    return null;
  }
}

export async function saveWebExamSnapshot(
  examId: string,
  questions: Array<{
    id: string;
    question: string;
    options: string[];
    ans: string;
    explanation?: string;
    stem?: string;
    subject?: string;
  }>
): Promise<boolean> {
  const firestore = requireDb();
  const examDocId = sanitizeDocId(examId);
  if (!examDocId || !Array.isArray(questions) || questions.length === 0) return false;

  const compact = questions.map((q) => ({
    id: q.id,
    question: q.question,
    options: q.options,
    ans: q.ans,
    ...(q.explanation ? { explanation: q.explanation } : {}),
    ...(q.stem ? { stem: q.stem } : {}),
    ...(q.subject ? { subject: q.subject } : {}),
  }));

  const payload = {
    examId,
    examDocId,
    questionCount: compact.length,
    questions: compact,
  };

  try {
    const serializedSize = new TextEncoder().encode(JSON.stringify(payload)).byteLength;
    if (serializedSize > MAX_WEB_EXAM_SNAPSHOT_BYTES) {
      return false;
    }
    await runResilientWrite(
      'Save web exam snapshot',
      () =>
        setDoc(
          doc(firestore, 'appConfig', `webExam_${examDocId}`),
          { ...payload, updatedAt: serverTimestamp() },
          { merge: true }
        ),
      [
        {
          docPath: `appConfig/webExam_${examDocId}`,
          fields: payload,
          merge: true,
          serverTimestampFields: ['updatedAt'],
        },
      ]
    );
    return true;
  } catch {
    return false;
  }
}

export async function saveWebExamSnapshots(
  questionsByExamId: Record<
    string,
    Array<{
      id: string;
      question: string;
      options: string[];
      ans: string;
      explanation?: string;
      stem?: string;
      subject?: string;
    }>
  >
): Promise<number> {
  const entries = Object.entries(questionsByExamId).filter(
    ([id, list]) => Boolean(id.trim()) && Array.isArray(list) && list.length > 0
  );
  if (entries.length === 0) return 0;

  let savedCount = 0;
  const CONCURRENCY = 5;
  for (let i = 0; i < entries.length; i += CONCURRENCY) {
    const chunk = entries.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      chunk.map(([examId, list]) => saveWebExamSnapshot(examId, list))
    );
    savedCount += results.filter(Boolean).length;
  }
  return savedCount;
}

