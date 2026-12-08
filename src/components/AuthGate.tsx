import React from 'react';
import {
  BookOpenCheck,
  KeyRound,
  LogOut,
  Moon,
  ShieldAlert,
  ShieldCheck,
  Store,
  Sun,
} from 'lucide-react';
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
      className="fixed right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/80 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-slate-800 dark:bg-[#11141B] dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
      aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      data-tip={theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
      data-tip-pos="bottom"
    >
      {theme === 'dark' ? (
        <Sun className="h-4 w-4 text-amber-400" />
      ) : (
        <Moon className="h-4 w-4" />
      )}
    </button>
  );

  if (!isFirebaseConfigured) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FB] p-4 dark:bg-[#0B0E14]">
        {themeToggle}
        <div className="w-full max-w-md rounded-2xl border border-slate-200/85 bg-white p-7 dark:border-slate-800 dark:bg-[#11141B]">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
            <KeyRound className="h-5 w-5" />
          </div>
          <h1 className="mt-4 font-display text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Firebase Environment Variables Required
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Connect this dashboard to{' '}
            <span className="font-medium text-slate-800 dark:text-slate-200">
              memorizer-app-ddec5
            </span>{' '}
            in <span className="font-medium text-slate-800 dark:text-slate-200">.env</span>.
          </p>
          <div className="mt-4 rounded-xl border border-slate-200/80 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
            <p className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
              Missing variables
            </p>
            <ul className="mt-1.5 space-y-1 font-mono text-[11px] text-slate-600 dark:text-slate-400">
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
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FB] p-4 dark:bg-[#0B0E14]">
        {themeToggle}
        <div className="w-full max-w-xs rounded-2xl border border-slate-200/85 bg-white p-7 text-center dark:border-slate-800 dark:bg-[#11141B]">
          <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-slate-200 border-t-blue-600 dark:border-slate-800 dark:border-t-blue-400" />
          <p className="mt-3 text-xs font-medium text-slate-600 dark:text-slate-400">
            Verifying administrator session...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FB] p-4 dark:bg-[#0B0E14]">
        {themeToggle}
        <div className="w-full max-w-sm rounded-2xl border border-slate-200/85 bg-white p-7 dark:border-slate-800 dark:bg-[#11141B]">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs">
              <BookOpenCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Memorizer Admin
              </h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                memorizer-app-ddec5
              </p>
            </div>
          </div>

          <div className="mt-6 border-t border-slate-100 pt-5 dark:border-slate-800">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Administrator Sign-In
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Sign in with the verified Google admin account to manage users, exam schedules,
              leaderboards, and Drive content.
            </p>

            {authError && (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-300"
              >
                {authError}
              </div>
            )}

            <button
              type="button"
              onClick={signInWithGoogle}
              className="mt-5 flex h-10 w-full items-center justify-center gap-2.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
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
                className="mt-2.5 flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-blue-200/80 bg-blue-50/70 px-4 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100/80 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-950/70"
              >
                <Store className="h-3.5 w-3.5" />
                Browse Packages &amp; Enroll
              </button>
            )}

            <div className="mt-4 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>Verified administrator access only</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthorizedAdmin) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FB] p-4 dark:bg-[#0B0E14]">
        {themeToggle}
        <div className="w-full max-w-sm rounded-2xl border border-rose-200/80 bg-white p-7 dark:border-rose-900/70 dark:bg-[#11141B]">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <h1 className="mt-4 font-display text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Access Denied — Admin Only
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Admin console access is restricted to authorized administrators ({ADMIN_EMAILS.join(', ')}).
          </p>

          <div className="mt-4 rounded-xl border border-slate-200/80 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Account</span>
              <span className="truncate text-[11px] font-medium text-slate-900 dark:text-slate-100">
                {user.email || 'No email'}
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Email status</span>
              <span className="text-[11px] font-medium text-slate-900 dark:text-slate-100">
                {user.emailVerified ? 'Verified' : 'Unverified'}
              </span>
            </div>
          </div>

          {onOpenStorefront && (
            <button
              type="button"
              onClick={onOpenStorefront}
              className="mt-4 flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700"
            >
              <Store className="h-3.5 w-3.5" />
              Browse Packages &amp; Enroll
            </button>
          )}

          <button
            type="button"
            onClick={signOutUser}
            className="mt-2.5 flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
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
