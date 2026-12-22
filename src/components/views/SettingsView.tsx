import { useEffect, useState } from 'react';
import { Check, Copy, Palette, RefreshCw, RotateCcw, Save, Settings, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  saveGlobalConfig,
  saveReaderSettings,
  triggerForceCatalogRefresh,
} from '../../services/memorizerService';
import {
  DEFAULT_HEADING_COLORS,
  type GlobalAppConfig,
  type HeadingColors,
  type ReaderSettings,
} from '../../types/memorizer';
import { formatDateTime } from '../../utils/firestore';
import { SECTION_THEME } from '../../utils/sectionTheme';

interface SettingsViewProps {
  loading: boolean;
  globalConfig: GlobalAppConfig;
  readerSettings: ReaderSettings;
  onGlobalConfigChange: (next: GlobalAppConfig) => void;
  onReaderSettingsChange: (next: ReaderSettings) => void;
  onCatalogVersionBumped: (nextVersion: number | null) => void;
}

const FIRESTORE_RULES_SNIPPET = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    function isSignedIn() {
      return request.auth != null;
    }

    function isOwner(userId) {
      return isSignedIn() && request.auth.uid == userId;
    }

    function isAdmin() {
      return isSignedIn()
        && request.auth.token.email is string
        && request.auth.token.email.lower() in [
          "mohammad.001ekram@gmail.com",
          "ekram.bhuiyan110@gmail.com"
        ]
        && request.auth.token.email_verified == true;
    }

    function isNotSuspended(userId) {
      return !exists(/databases/$(database)/documents/users/$(userId))
        || get(/databases/$(database)/documents/users/$(userId)).data.isSuspended != true;
    }

    function hasVerifiedTransactionClaim(userId, trxId) {
      return trxId is string
        && trxId.size() >= 4
        && exists(/databases/$(database)/documents/transactionClaims/$(trxId))
        && get(/databases/$(database)/documents/transactionClaims/$(trxId)).data.claimedByUid == userId;
    }

    function isFreePackageDoc(packageId) {
      return packageId is string
        && packageId.size() > 0
        && exists(/databases/$(database)/documents/packages/$(packageId))
        && get(/databases/$(database)/documents/packages/$(packageId)).data.isActive == true
        && get(/databases/$(database)/documents/packages/$(packageId)).data.priceText in [
          'Free', 'free', 'FREE', 'Free Access', 'free access', 'ফ্রি',
          '0', '0.0', '0.00', '৳0', '৳ 0', 'BDT 0', '0 TK'
        ];
    }

    function isValidUserDoc(data, userId) {
      return data.keys().hasAll(['uid', 'displayName', 'authMethod', 'role', 'isAdmin', 'isSuspended'])
        && data.uid is string
        && data.uid == userId
        && data.displayName is string
        && data.displayName.size() > 0
        && data.displayName.size() <= 120
        && data.authMethod in ['google', 'email', 'phone', 'guest']
        && data.role in ['user', 'admin']
        && data.isAdmin is bool
        && data.isSuspended is bool
        && (!('dailyWordGoal' in data) || (data.dailyWordGoal is int && data.dailyWordGoal >= 5 && data.dailyWordGoal <= 500));
    }

    function isValidSelfUserCreate(userId) {
      let data = request.resource.data;
      return isValidUserDoc(data, userId)
        && data.isSuspended == false
        && (
          (isAdmin() && data.isAdmin == true && data.role == 'admin')
          || (!isAdmin() && data.isAdmin == false && data.role == 'user')
        );
    }

    function isValidSelfUserUpdate(userId) {
      let data = request.resource.data;
      let existing = resource.data;
      return isValidUserDoc(data, userId)
        && data.isSuspended == existing.isSuspended
        && (
          (isAdmin() && data.isAdmin == true && data.role == 'admin')
          || (data.isAdmin == existing.isAdmin && data.role == existing.role)
        );
    }

    match /users/{userId} {
      allow get: if isOwner(userId) || isAdmin();
      allow list: if isAdmin();
      allow create: if (isOwner(userId) && isValidSelfUserCreate(userId)) || isAdmin();
      allow update: if (isOwner(userId) && isValidSelfUserUpdate(userId)) || isAdmin();
      allow delete: if isAdmin();

      match /sync/{docId} {
        allow read: if isOwner(userId) || isAdmin();
        allow write: if (isOwner(userId) && isNotSuspended(userId)) || isAdmin();
      }

      match /packageEntitlements/{docId} {
        allow read: if isOwner(userId) || isAdmin();
        allow write: if isAdmin() || (
          isOwner(userId)
          && isNotSuspended(userId)
          && (
            hasVerifiedTransactionClaim(userId, request.resource.data.lastVerifiedTransactionId)
            || (
              'lastVerifiedPackageId' in request.resource.data
              && isFreePackageDoc(request.resource.data.lastVerifiedPackageId)
            )
          )
        );
      }

      match /courses/{courseId} {
        allow read: if isOwner(userId) || isAdmin();
        allow write: if (isOwner(userId) && isNotSuspended(userId)) || isAdmin();
      }

      match /words/{wordId} {
        allow read: if isOwner(userId) || isAdmin();
        allow write: if (isOwner(userId) && isNotSuspended(userId)) || isAdmin();
      }

      match /qbProgress/{questionId} {
        allow read: if isOwner(userId) || isAdmin();
        allow write: if (isOwner(userId) && isNotSuspended(userId)) || isAdmin();
      }

      match /articles/{articleId} {
        allow read: if isOwner(userId) || isAdmin();
        allow write: if (isOwner(userId) && isNotSuspended(userId)) || isAdmin();
      }

      match /books/{bookId} {
        allow read: if isOwner(userId) || isAdmin();
        allow write: if (isOwner(userId) && isNotSuspended(userId)) || isAdmin();
      }

      match /examEnrollments/{courseId} {
        allow read: if isOwner(userId) || isAdmin();
        allow write: if (isOwner(userId) && isNotSuspended(userId)) || isAdmin();
      }

      match /examAttempts/{attemptId} {
        allow read: if isOwner(userId) || isAdmin();
        allow write: if (isOwner(userId) && isNotSuspended(userId)) || isAdmin();
      }

      match /enrolledPackages/{packageId} {
        allow read: if isOwner(userId) || isAdmin();
        allow write: if isAdmin() || (
          isOwner(userId)
          && isNotSuspended(userId)
          && request.resource.data.packageId == packageId
          && (
            hasVerifiedTransactionClaim(userId, request.resource.data.normalizedTransactionId)
            || isFreePackageDoc(packageId)
          )
        );
      }
    }

    match /examLeaderboards/{examId}/entries/{userId} {
      allow read: if isSignedIn();
      allow create, update: if (isOwner(userId) && isNotSuspended(userId)
        && request.resource.data.userId == userId
        && request.resource.data.examId == examId
        && request.resource.data.participantName is string
        && request.resource.data.participantName.size() > 0
        && request.resource.data.participantName.size() <= 120) || isAdmin();
      allow delete: if isOwner(userId) || isAdmin();
    }

    match /examCourseLeaderboards/{courseId}/entries/{userId} {
      allow read: if isSignedIn();
      allow create, update: if (isOwner(userId) && isNotSuspended(userId)
        && request.resource.data.userId == userId
        && request.resource.data.courseId == courseId
        && request.resource.data.participantName is string
        && request.resource.data.participantName.size() > 0
        && request.resource.data.participantName.size() <= 120) || isAdmin();
      allow delete: if isOwner(userId) || isAdmin();
    }

    // Single-document aggregate per-exam question stats (1 write & 1 read per exam; no personal data exposed)
    match /examQuestionStats/{examId} {
      allow read: if isSignedIn();
      allow create: if (isSignedIn() && isNotSuspended(request.auth.uid)
        && request.resource.data.keys().hasAll(['examId', 'totalSubmissions', 'stats'])
        && request.resource.data.examId == examId
        && request.resource.data.totalSubmissions is int && request.resource.data.totalSubmissions == 1
        && request.resource.data.stats is map && request.resource.data.stats.size() <= 1000)
        || isAdmin();
      allow update: if (isSignedIn() && isNotSuspended(request.auth.uid)
        && request.resource.data.examId == examId
        && request.resource.data.totalSubmissions is int
        && (!('totalSubmissions' in resource.data) || request.resource.data.totalSubmissions == resource.data.totalSubmissions + 1)
        && request.resource.data.stats is map && request.resource.data.stats.size() <= 1000)
        || isAdmin();
      allow delete: if isAdmin();
    }

    // Legacy per-question subcollection kept read-only for backward compatibility with older exams
    match /examQuestionStats/{examId}/questions/{questionId} {
      allow read: if isSignedIn();
      allow write: if isAdmin();
    }

    match /appConfig/{configId} {
      allow read: if true;
      allow write: if isAdmin();
    }

    match /contentCatalog/{itemId} {
      allow read: if true;
      allow write: if isAdmin();
    }

    match /examCourseCatalog/{courseId} {
      allow read: if true;
      allow write: if isAdmin();
    }

    match /examControls/{examId} {
      allow read: if true;
      allow write: if isAdmin();
    }

    match /packages/{packageId} {
      allow read: if true;
      allow write: if isAdmin();
    }

    match /transactionClaims/{trxId} {
      allow get: if isSignedIn();
      allow list: if isAdmin();
      allow create: if isSignedIn()
        && request.resource.data.claimedByUid == request.auth.uid
        && request.resource.data.claimedByEmail is string
        && request.auth.token.email is string
        && request.resource.data.claimedByEmail.lower() == request.auth.token.email.lower()
        && request.resource.data.transactionId is string
        && request.resource.data.packageId is string;
      allow update, delete: if isAdmin();
    }

    match /emailEntitlements/{emailLower} {
      allow get: if isSignedIn()
        && request.auth.token.email is string
        && request.auth.token.email.lower() == emailLower;
      allow list, create, update, delete: if isAdmin();
    }

    match /packageEnrollments/{enrollmentId} {
      allow get, list: if isAdmin() || (
        isSignedIn() && (
          resource.data.userId == request.auth.uid
          || (
            request.auth.token.email is string
            && (
              resource.data.userEmailLower == request.auth.token.email.lower()
              || (resource.data.userEmail is string && resource.data.userEmail.lower() == request.auth.token.email.lower())
            )
          )
        )
      );
      allow create: if isAdmin() || (
        isSignedIn()
        && isNotSuspended(request.auth.uid)
        && request.resource.data.status == 'pending'
        && (
          request.resource.data.userId == request.auth.uid
          || (
            request.auth.token.email is string
            && request.resource.data.userEmailLower is string
            && request.resource.data.userEmailLower == request.auth.token.email.lower()
          )
        )
      );
      allow update, delete: if isAdmin();
    }

    match /{path=**}/courses/{docId} {
      allow read: if isAdmin();
    }

    match /{path=**}/words/{docId} {
      allow read: if isAdmin();
    }

    match /{path=**}/books/{docId} {
      allow read: if isAdmin();
    }

    match /{path=**}/qbProgress/{docId} {
      allow read: if isAdmin();
    }

    match /{path=**}/examEnrollments/{docId} {
      allow read: if isAdmin();
    }

    match /{path=**}/examAttempts/{docId} {
      allow read: if isAdmin();
    }

    match /{document=**} {
      allow read, write: if false;
    }
  }
}`;

export function SettingsView({
  loading,
  globalConfig,
  readerSettings,
  onGlobalConfigChange,
  onReaderSettingsChange,
  onCatalogVersionBumped,
}: SettingsViewProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [form, setForm] = useState<GlobalAppConfig>(globalConfig);
  const [headingColors, setHeadingColors] = useState<HeadingColors>(readerSettings.headingColors);
  const [saving, setSaving] = useState(false);
  const [savingHeadings, setSavingHeadings] = useState(false);
  const [forcingRefresh, setForcingRefresh] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setForm(globalConfig);
  }, [globalConfig]);

  useEffect(() => {
    setHeadingColors(readerSettings.headingColors);
  }, [readerSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email) return;

    if (
      !Number.isFinite(form.defaultDailyWordGoal) ||
      form.defaultDailyWordGoal < 5 ||
      form.defaultDailyWordGoal > 500
    ) {
      showToast('Invalid word goal', 'error', 'Default daily word goal must be 5–500.');
      return;
    }

    setSaving(true);
    try {
      await saveGlobalConfig(form, user.email);
      onGlobalConfigChange({
        ...form,
        defaultDailyWordGoal: Math.round(form.defaultDailyWordGoal),
        maintenanceNotice: form.maintenanceNotice.trim(),
        updatedBy: user.email,
      });
      showToast('Global config saved to appConfig/global', 'success');
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleForceRefresh = async () => {
    if (!user?.email || !user?.uid) return;
    setForcingRefresh(true);
    try {
      const nextVersion = await triggerForceCatalogRefresh(user.email, user.uid);
      onGlobalConfigChange({
        ...globalConfig,
        forceCatalogRefreshAt: Date.now(),
        updatedBy: user.email,
      });
      onCatalogVersionBumped(nextVersion);
      showToast(
        'Force catalog refresh signaled',
        'success',
        nextVersion
          ? `forceCatalogRefreshAt updated · Catalog v${nextVersion}`
          : 'forceCatalogRefreshAt updated'
      );
    } catch (err) {
      showToast('Refresh signal failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setForcingRefresh(false);
    }
  };

  const handleCopyRules = async () => {
    try {
      await navigator.clipboard.writeText(FIRESTORE_RULES_SNIPPET);
      setCopied(true);
      showToast('Security rules copied to clipboard', 'success');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast('Copy failed', 'error', 'Select and copy the snippet manually.');
    }
  };

  const isValidHexColor = (value: string) => /^#[0-9A-Fa-f]{6}$/.test(value.trim());

  const handleSaveHeadingColors = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email) return;

    const normalized: HeadingColors = {
      h1: headingColors.h1.trim().toUpperCase(),
      h2: headingColors.h2.trim().toUpperCase(),
      h3: headingColors.h3.trim().toUpperCase(),
    };

    if (
      !isValidHexColor(normalized.h1) ||
      !isValidHexColor(normalized.h2) ||
      !isValidHexColor(normalized.h3)
    ) {
      showToast(
        'Invalid hex colour',
        'error',
        'Each heading colour must be a valid 6-digit hex code (e.g. #1A4E8A).'
      );
      return;
    }

    setSavingHeadings(true);
    try {
      const saved = await saveReaderSettings(normalized, user.email);
      setHeadingColors(saved.headingColors);
      onReaderSettingsChange(saved);
      showToast('Heading colours saved to appConfig/readerSettings', 'success');
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingHeadings(false);
    }
  };

  const handleResetHeadingColors = async () => {
    const defaults = { ...DEFAULT_HEADING_COLORS };
    setHeadingColors(defaults);
    if (!user?.email) {
      showToast('Reset to default heading colours', 'info');
      return;
    }
    setSavingHeadings(true);
    try {
      const saved = await saveReaderSettings(defaults, user.email);
      setHeadingColors(saved.headingColors);
      onReaderSettingsChange(saved);
      showToast(
        'Heading colours reset to defaults',
        'success',
        `H1 ${defaults.h1} · H2 ${defaults.h2} · H3 ${defaults.h3}`
      );
    } catch (err) {
      showToast('Reset failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingHeadings(false);
    }
  };

  return (
    <div className="space-y-4">
      <form
        onSubmit={handleSave}
        className="rounded-xl border border-slate-200/85 bg-white p-4.5 dark:border-slate-800 dark:bg-[#11141B]"
      >
        <div className="flex items-center justify-between gap-2.5 border-b border-slate-100 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className={`inline-flex h-7 w-7 items-center justify-center rounded-lg ${SECTION_THEME.settings.iconChip}`}>
              <Settings className="h-3.5 w-3.5" />
            </span>
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Global Config
              </h2>
              {globalConfig.updatedBy && (
                <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                  Updated by {globalConfig.updatedBy}
                  {globalConfig.updatedAt ? ` (${formatDateTime(globalConfig.updatedAt)})` : ''}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={forcingRefresh || loading}
              onClick={handleForceRefresh}
              aria-label="Force Catalog Refresh"
              data-tip="Force Catalog Refresh"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-200/80 bg-cyan-50 text-cyan-700 transition-colors hover:bg-cyan-100 disabled:opacity-60 dark:border-cyan-800/60 dark:bg-cyan-950/50 dark:text-cyan-300 dark:hover:bg-cyan-950"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${forcingRefresh ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="submit"
              disabled={saving || loading}
              aria-label="Save Global Config"
              data-tip={saving ? 'Saving...' : 'Save Global Config'}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white shadow-xs transition-colors hover:bg-blue-700 disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-3">
            <div>
              <label
                htmlFor="default-word-goal"
                className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300"
              >
                Default Daily Word Goal (5 – 500)
              </label>
              <input
                id="default-word-goal"
                type="number"
                min={5}
                max={500}
                required
                value={form.defaultDailyWordGoal}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    defaultDailyWordGoal: Number(e.target.value),
                  }))
                }
                className="mt-1 h-8 w-full max-w-xs rounded-md border border-zinc-200 bg-white px-2.5 text-xs tabular-nums text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>

            <div className="space-y-2 pt-0.5">
              <label className="flex cursor-pointer items-center justify-between rounded-md border border-zinc-200 px-3 py-2.5 dark:border-zinc-800">
                <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                  Default Card Flip Animation
                </span>
                <input
                  type="checkbox"
                  checked={form.defaultFlipAnimation}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      defaultFlipAnimation: e.target.checked,
                    }))
                  }
                  className="h-4 w-4 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500 dark:border-zinc-700"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between rounded-md border border-zinc-200 px-3 py-2.5 dark:border-zinc-800">
                <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                  Default Haptic Feedback
                </span>
                <input
                  type="checkbox"
                  checked={form.defaultHaptic}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, defaultHaptic: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500 dark:border-zinc-700"
                />
              </label>
            </div>

            <div className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 text-[11px] text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">
              <span className="font-medium text-zinc-800 dark:text-zinc-200">
                Last Force Refresh:{' '}
              </span>
              <span className="tabular-nums">
                {formatDateTime(globalConfig.forceCatalogRefreshAt)}
              </span>
            </div>
          </div>

          <div>
            <label
              htmlFor="maintenance-notice"
              className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300"
            >
              Maintenance Notice
            </label>
            <textarea
              id="maintenance-notice"
              rows={6}
              value={form.maintenanceNotice}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, maintenanceNotice: e.target.value }))
              }
              placeholder="Optional announcement banner"
              className="mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
          </div>
        </div>
      </form>

      {/* Heading colours (appConfig/readerSettings) */}
      <form
        onSubmit={handleSaveHeadingColors}
        className="rounded-xl border border-slate-200/85 bg-white p-4.5 dark:border-slate-800 dark:bg-[#11141B]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-100 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
              <Palette className="h-3.5 w-3.5" />
            </span>
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Heading colours
              </h2>
              <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                Saved to appConfig/readerSettings
                {readerSettings.updatedBy ? ` · Updated by ${readerSettings.updatedBy}` : ''}
                {readerSettings.updatedAt ? ` (${formatDateTime(readerSettings.updatedAt)})` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={savingHeadings || loading}
              onClick={handleResetHeadingColors}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset</span>
            </button>
            <button
              type="submit"
              disabled={savingHeadings || loading}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white shadow-xs transition-colors hover:bg-blue-700 disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingHeadings ? 'Saving...' : 'Save'}</span>
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          {(
            [
              { key: 'h1', label: 'Heading 1 (h1)', defaultHex: DEFAULT_HEADING_COLORS.h1 },
              { key: 'h2', label: 'Heading 2 (h2)', defaultHex: DEFAULT_HEADING_COLORS.h2 },
              { key: 'h3', label: 'Heading 3 (h3)', defaultHex: DEFAULT_HEADING_COLORS.h3 },
            ] as const
          ).map(({ key, label, defaultHex }) => {
            const val = headingColors[key];
            const valid = isValidHexColor(val);
            return (
              <div
                key={key}
                className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/60"
              >
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={`heading-color-${key}`}
                    className="text-xs font-semibold text-zinc-800 dark:text-zinc-200"
                  >
                    {label}
                  </label>
                  <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                    Default {defaultHex}
                  </span>
                </div>
                <div className="mt-2.5 flex items-center gap-2">
                  <input
                    id={`heading-color-${key}`}
                    type="color"
                    value={valid ? val : defaultHex}
                    onChange={(e) =>
                      setHeadingColors((prev) => ({
                        ...prev,
                        [key]: e.target.value.toUpperCase(),
                      }))
                    }
                    aria-label={`${label} colour picker`}
                    className="h-9 w-11 shrink-0 cursor-pointer rounded border border-zinc-300 bg-white p-0.5 dark:border-zinc-700 dark:bg-zinc-900"
                  />
                  <input
                    type="text"
                    value={val}
                    maxLength={7}
                    onChange={(e) =>
                      setHeadingColors((prev) => ({
                        ...prev,
                        [key]: e.target.value.toUpperCase(),
                      }))
                    }
                    aria-label={`${label} hex value`}
                    placeholder={defaultHex}
                    className={`h-9 w-full rounded-md border bg-white px-2.5 font-mono text-xs uppercase text-zinc-900 focus:outline-none dark:bg-zinc-900 dark:text-zinc-100 ${
                      valid
                        ? 'border-zinc-200 focus:border-blue-500 dark:border-zinc-700'
                        : 'border-red-400 focus:border-red-500 dark:border-red-600'
                    }`}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {/* Live miniature preview */}
        <div className="mt-3.5 rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-zinc-400 dark:text-zinc-500">
            Reader Heading Preview
          </p>
          <div className="space-y-1.5">
            <h3
              className="font-display text-lg font-bold"
              style={{
                color: isValidHexColor(headingColors.h1)
                  ? headingColors.h1
                  : DEFAULT_HEADING_COLORS.h1,
              }}
            >
              অধ্যায় ১: বাংলা ভাষার ইতিহাস (H1)
            </h3>
            <h4
              className="font-display text-sm font-semibold"
              style={{
                color: isValidHexColor(headingColors.h2)
                  ? headingColors.h2
                  : DEFAULT_HEADING_COLORS.h2,
              }}
            >
              ১.১ প্রাচীন ও মধ্যযুগের ধারা (H2)
            </h4>
            <h5
              className="font-display text-xs font-semibold"
              style={{
                color: isValidHexColor(headingColors.h3)
                  ? headingColors.h3
                  : DEFAULT_HEADING_COLORS.h3,
              }}
            >
              গুরুত্বপূর্ণ নোট ও পরীক্ষার টিপস (H3)
            </h5>
          </div>
        </div>
      </form>

      {/* Firestore Security Rule Snippets */}
      <section className="rounded-xl border border-slate-200/85 bg-white p-4.5 dark:border-slate-800 dark:bg-[#11141B]">
        <div className="flex items-center justify-between gap-2.5 border-b border-slate-100 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            </span>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Firestore Security Rules
            </h2>
          </div>

          <button
            type="button"
            onClick={handleCopyRules}
            aria-label="Copy Firestore Rules"
            data-tip={copied ? 'Copied' : 'Copy Rules'}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <pre className="mt-3 overflow-x-auto rounded-md border border-zinc-200 bg-zinc-950 p-3.5 font-mono text-[11px] leading-relaxed text-zinc-100 dark:border-zinc-800">
          <code>{FIRESTORE_RULES_SNIPPET}</code>
        </pre>
      </section>
    </div>
  );
}
