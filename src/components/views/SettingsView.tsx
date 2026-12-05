import { useEffect, useState } from 'react';
import { Check, Copy, RefreshCw, Save, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  saveGlobalConfig,
  triggerForceCatalogRefresh,
} from '../../services/memorizerService';
import type { GlobalAppConfig } from '../../types/memorizer';
import { formatDateTime } from '../../utils/firestore';

interface SettingsViewProps {
  loading: boolean;
  globalConfig: GlobalAppConfig;
  onGlobalConfigChange: (next: GlobalAppConfig) => void;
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
          && hasVerifiedTransactionClaim(userId, request.resource.data.lastVerifiedTransactionId)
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
          && hasVerifiedTransactionClaim(userId, request.resource.data.normalizedTransactionId)
          && request.resource.data.packageId == packageId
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

    match /appConfig/{configId} {
      allow read: if configId == 'payment' || isSignedIn();
      allow write: if isAdmin();
    }

    // Remote Catalogs & Exam Controls managed from Web Admin Console
    match /contentCatalog/{itemId} {
      allow read: if isSignedIn();
      allow write: if isAdmin();
    }

    match /examCourseCatalog/{courseId} {
      allow read: if isSignedIn();
      allow write: if isAdmin();
    }

    match /examControls/{examId} {
      allow read: if isSignedIn();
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

    match /packageEnrollments/{enrollmentId} {
      allow get: if isSignedIn() && (resource.data.userId == request.auth.uid || isAdmin());
      allow list: if isAdmin() || (isSignedIn() && resource.data.userId == request.auth.uid);
      allow create, update: if (isSignedIn()
        && request.resource.data.userId == request.auth.uid
        && request.resource.data.userEmail is string
        && request.auth.token.email is string
        && request.resource.data.userEmail.lower() == request.auth.token.email.lower()
        && isNotSuspended(request.auth.uid)) || isAdmin();
      allow delete: if isAdmin();
    }

    // Admin CollectionGroup Read Rules for Cross-User Analytics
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
  onGlobalConfigChange,
  onCatalogVersionBumped,
}: SettingsViewProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [form, setForm] = useState<GlobalAppConfig>(globalConfig);
  const [saving, setSaving] = useState(false);
  const [forcingRefresh, setForcingRefresh] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setForm(globalConfig);
  }, [globalConfig]);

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

  return (
    <div className="space-y-4">
      <form
        onSubmit={handleSave}
        className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex flex-col gap-2.5 border-b border-zinc-100 pb-3 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
          <div>
            <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Global Config (<span className="font-mono text-xs">appConfig/global</span>)
            </h2>
            {globalConfig.updatedBy && (
              <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                Updated by {globalConfig.updatedBy}
                {globalConfig.updatedAt ? ` (${formatDateTime(globalConfig.updatedAt)})` : ''}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={forcingRefresh || loading}
              onClick={handleForceRefresh}
              className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 disabled:opacity-60 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${forcingRefresh ? 'animate-spin' : ''}`} />
              Force Catalog Refresh
            </button>

            <button
              type="submit"
              disabled={saving || loading}
              className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-60 whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Global Config'}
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
                className="mt-1 h-8 w-full max-w-xs rounded-md border border-zinc-200 bg-white px-2.5 font-mono text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>

            <div className="space-y-2 pt-0.5">
              <label className="flex cursor-pointer items-center justify-between rounded-md border border-zinc-200 px-3 py-2.5 dark:border-zinc-800">
                <div>
                  <span className="block text-xs font-medium text-zinc-900 dark:text-zinc-100">
                    Default Card Flip Animation
                  </span>
                  <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                    Enable 3D flashcard flip motion for new installs
                  </span>
                </div>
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
                <div>
                  <span className="block text-xs font-medium text-zinc-900 dark:text-zinc-100">
                    Default Haptic Feedback
                  </span>
                  <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                    Enable subtle tactile vibration on card review &amp; quiz selection
                  </span>
                </div>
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
                Last Force Catalog Refresh:{' '}
              </span>
              <span className="font-mono tabular-nums">
                {formatDateTime(globalConfig.forceCatalogRefreshAt)}
              </span>
            </div>
          </div>

          <div>
            <label
              htmlFor="maintenance-notice"
              className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300"
            >
              Maintenance Notice Announcement
            </label>
            <textarea
              id="maintenance-notice"
              rows={7}
              value={form.maintenanceNotice}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, maintenanceNotice: e.target.value }))
              }
              placeholder="Leave empty when no maintenance banner should appear in the app."
              className="mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
          </div>
        </div>
      </form>

      {/* Firestore Security Rule Snippets */}
      <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-col gap-2.5 border-b border-zinc-100 pb-3 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Firestore Security Rules
            </h2>
          </div>

          <button
            type="button"
            onClick={handleCopyRules}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Rules
              </>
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
