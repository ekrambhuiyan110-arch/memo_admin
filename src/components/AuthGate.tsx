import React from 'react';
import { BookOpenCheck, LogOut, Moon, ShieldAlert, ShieldCheck, Store, Sun, KeyRound } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { isFirebaseConfigured, missingFirebaseEnvKeys } from '../lib/firebase';
import { ADMIN_EMAILS } from '../types/memorizer';

export function AuthGate({
  onOpenStorefront,
  children,
}: {
  onOpenStorefront?: () => void;
  children: React.ReactNode;
}) {
  const {
    user,
    loading,
    isAuthorizedAdmin,
    authError,
    signInWithGoogle,
    signOutUser,
  } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const themeToggle = (
    <button
      type="button"
      onClick={toggleTheme}
      className="fixed right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
      aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
    >
      {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );

  if (!isFirebaseConfigured) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 p-4 dark:bg-zinc-950">
        {themeToggle}
        <div className="w-full max-w-md rounded-lg border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex h-9 w-9 items-center justify-center rounded-md bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
            <KeyRound className="h-4 w-4" />
          </div>
          <h1 className="mt-4 text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            Firebase Environment Variables Required
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
            Connect this dashboard to{' '}
            <span className="font-mono font-medium text-zinc-800 dark:text-zinc-200">
              memorizer-app-ddec5
            </span>{' '}
            in <span className="font-mono font-medium text-zinc-800 dark:text-zinc-200">.env</span>.
          </p>
          <div className="mt-4 rounded-md border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
            <p className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
              Missing variables
            </p>
            <ul className="mt-1.5 space-y-1 font-mono text-[11px] text-zinc-600 dark:text-zinc-400">
              {missingFirebaseEnvKeys.map((envKey) => (
                <li key={envKey}>{envKey}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 p-4 dark:bg-zinc-950">
        {themeToggle}
        <div className="w-full max-w-xs rounded-lg border border-zinc-200 bg-white p-6 text-center dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-zinc-200 border-t-indigo-600 dark:border-zinc-800 dark:border-t-indigo-400" />
          <p className="mt-3 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            Verifying administrator session...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 p-4 dark:bg-zinc-950">
        {themeToggle}
        <div className="w-full max-w-sm rounded-lg border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-indigo-600 text-white">
              <BookOpenCheck className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                Memorizer Admin
              </h1>
              <p className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                memorizer-app-ddec5
              </p>
            </div>
          </div>

          <div className="mt-5 border-t border-zinc-100 pt-5 dark:border-zinc-800">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Administrator Sign-In
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
              Sign in with the verified Google admin account to manage users, exam schedules,
              leaderboards, and Drive content.
            </p>

            {authError && (
              <div
                role="alert"
                className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
              >
                {authError}
              </div>
            )}

            <button
              type="button"
              onClick={signInWithGoogle}
              className="mt-4 flex h-9 w-full items-center justify-center gap-2.5 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white transition-colors hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27c3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10c5.35 0 9.25-3.67 9.25-9.09c0-1.15-.15-1.81-.15-1.81"
                />
              </svg>
              Sign in with Google
            </button>

            {onOpenStorefront && (
              <button
                type="button"
                onClick={onOpenStorefront}
                className="mt-2.5 flex h-9 w-full items-center justify-center gap-2 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                <Store className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                Browse Packages & Enroll
              </button>
            )}

            <div className="mt-4 flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" />
              <span>Verified administrator access only</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthorizedAdmin) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 p-4 dark:bg-zinc-950">
        {themeToggle}
        <div className="w-full max-w-sm rounded-lg border border-red-200 bg-white p-6 dark:border-red-900/70 dark:bg-zinc-900">
          <div className="flex h-9 w-9 items-center justify-center rounded-md bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400">
            <ShieldAlert className="h-4 w-4" />
          </div>
          <h1 className="mt-4 text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            Access Denied — Admin Only
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
            Admin console access is restricted to authorized administrators ({ADMIN_EMAILS.join(', ')}).
          </p>

          <div className="mt-3.5 rounded-md border border-zinc-200 bg-zinc-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-950">
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">Account</span>
              <span className="truncate font-mono text-[11px] font-medium text-zinc-900 dark:text-zinc-100">
                {user.email || 'No email'}
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">Email status</span>
              <span className="text-[11px] font-medium text-zinc-900 dark:text-zinc-100">
                {user.emailVerified ? 'Verified' : 'Unverified'}
              </span>
            </div>
          </div>

          {onOpenStorefront && (
            <button
              type="button"
              onClick={onOpenStorefront}
              className="mt-4 flex h-9 w-full items-center justify-center gap-2 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white transition-colors hover:bg-indigo-700"
            >
              <Store className="h-3.5 w-3.5" />
              Browse Packages & Enroll
            </button>
          )}

          <button
            type="button"
            onClick={signOutUser}
            className="mt-2.5 flex h-9 w-full items-center justify-center gap-2 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
