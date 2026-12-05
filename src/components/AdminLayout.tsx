import React, { useState } from 'react';
import {
  BookMarked,
  BookOpen,
  BookOpenCheck,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  HelpCircle,
  HardDrive,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  RefreshCw,
  Settings,
  Store,
  Sun,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import type { AdminSection } from '../types/memorizer';

export interface NavItem {
  id: AdminSection;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', shortLabel: 'Overview', icon: LayoutDashboard },
  { id: 'courses_catalog', label: 'Courses', shortLabel: 'Courses', icon: BookOpen },
  { id: 'exams', label: 'Exams', shortLabel: 'Exams', icon: CalendarClock },
  { id: 'users', label: 'Users', shortLabel: 'Users', icon: Users },
  { id: 'books_catalog', label: 'Books', shortLabel: 'Books', icon: BookMarked },
  { id: 'qb_catalog', label: 'Question Bank', shortLabel: 'Q. Bank', icon: HelpCircle },
  { id: 'articles_catalog', label: 'Articles', shortLabel: 'Articles', icon: FileText },
  { id: 'packages', label: 'Packages', shortLabel: 'Packages', icon: Package },
  { id: 'leaderboards', label: 'Leaderboards', shortLabel: 'Ranks', icon: Trophy },
  { id: 'templates', label: 'Templates & Guide', shortLabel: 'Templates', icon: FileSpreadsheet },
  { id: 'sources', label: 'Drive Sources', shortLabel: 'Sources', icon: FolderKanban },
  { id: 'settings', label: 'Global Config', shortLabel: 'Config', icon: Settings },
];

interface AdminLayoutProps {
  activeSection: AdminSection;
  catalogVersion: number;
  onSelectSection: (section: AdminSection) => void;
  onRefreshAll: () => void;
  isRefreshing: boolean;
  onOpenStorefront?: () => void;
  children: React.ReactNode;
}

export function AdminLayout({
  activeSection,
  catalogVersion,
  onSelectSection,
  onRefreshAll,
  isRefreshing,
  onOpenStorefront,
  children,
}: AdminLayoutProps) {
  const { user, signOutUser, driveAccessToken, reconnectGoogleDrive, reconnectingDrive } =
    useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const currentNav = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0];

  const handleNavClick = (section: AdminSection) => {
    onSelectSection(section);
    setMobileDrawerOpen(false);
  };

  const handleReconnectDrive = async () => {
    const token = await reconnectGoogleDrive();
    if (token) {
      showToast('Google Drive connected', 'success', 'Read-only Drive scanning is active.');
    }
  };

  return (
    <div className="flex min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      {/* Desktop Compact Sidebar */}
      <aside
        className={`hidden md:flex md:flex-col md:sticky md:top-0 md:h-screen md:shrink-0 border-r border-zinc-200 bg-white transition-[width] duration-150 dark:border-zinc-800 dark:bg-zinc-900 ${
          sidebarCollapsed ? 'md:w-[60px]' : 'md:w-[216px]'
        }`}
      >
        <div className="flex h-12 items-center justify-between border-b border-zinc-200 px-3 dark:border-zinc-800">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-indigo-600 text-white">
              <BookOpenCheck className="h-3.5 w-3.5" />
            </div>
            {!sidebarCollapsed && (
              <span className="truncate font-display text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                Memorizer
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((prev) => !prev)}
            className="rounded p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5" />
            ) : (
              <ChevronLeft className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto p-2" aria-label="Main Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeSection;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                title={sidebarCollapsed ? item.label : undefined}
                className={`flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-[13px] transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-zinc-100 font-medium text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50'
                    : 'text-zinc-600 hover:bg-zinc-100/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/50 dark:hover:text-zinc-100'
                } ${sidebarCollapsed ? 'justify-center px-0' : ''}`}
              >
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 ${
                    active
                      ? 'text-indigo-600 dark:text-indigo-400'
                      : 'text-zinc-400 dark:text-zinc-500'
                  }`}
                />
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-zinc-200 p-2 dark:border-zinc-800">
          {!sidebarCollapsed && (
            <div className="mb-1.5 rounded-md bg-zinc-50 px-2.5 py-1.5 dark:bg-zinc-950/60">
              <p className="truncate text-[11px] font-medium text-zinc-900 dark:text-zinc-100">
                {user?.displayName || 'Administrator'}
              </p>
              <p className="truncate font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                {user?.email}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={signOutUser}
            title={sidebarCollapsed ? 'Sign Out' : undefined}
            className={`flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium text-zinc-600 transition-colors hover:bg-red-50 hover:text-red-700 whitespace-nowrap dark:text-zinc-400 dark:hover:bg-red-950/50 dark:hover:text-red-300 ${
              sidebarCollapsed ? 'justify-center px-0' : ''
            }`}
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" />
            {!sidebarCollapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Slide-Out Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-zinc-950/50 backdrop-blur-[1px]"
            onClick={() => setMobileDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex w-64 max-w-[82vw] flex-col border-r border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex h-12 items-center justify-between border-b border-zinc-200 px-3.5 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-white">
                  <BookOpenCheck className="h-3.5 w-3.5" />
                </div>
                <span className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Memorizer Admin
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                aria-label="Close navigation menu"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <nav className="flex-1 space-y-0.5 overflow-y-auto p-2.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = item.id === activeSection;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    className={`flex h-10 w-full items-center gap-2.5 rounded-md px-3 text-[13px] transition-colors ${
                      active
                        ? 'bg-zinc-100 font-medium text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50'
                        : 'text-zinc-600 hover:bg-zinc-100/70 dark:text-zinc-400 dark:hover:bg-zinc-800/50'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        active
                          ? 'text-indigo-600 dark:text-indigo-400'
                          : 'text-zinc-400 dark:text-zinc-500'
                      }`}
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="border-t border-zinc-200 p-3 dark:border-zinc-800">
              <p className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                {user?.displayName || 'Administrator'}
              </p>
              <p className="truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                {user?.email}
              </p>
              <button
                type="button"
                onClick={signOutUser}
                className="mt-2.5 flex h-9 w-full items-center justify-center gap-2 rounded-md border border-zinc-200 px-3 text-xs font-medium text-zinc-700 hover:bg-red-50 hover:text-red-700 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-red-950/50 dark:hover:text-red-300"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Sticky Top Header */}
        <header className="sticky top-0 z-30 flex h-12 items-center justify-between gap-4 border-b border-zinc-200 bg-white/95 px-3.5 backdrop-blur-sm md:px-5 dark:border-zinc-800 dark:bg-zinc-900/95">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-zinc-600 hover:bg-zinc-100 md:hidden dark:text-zinc-400 dark:hover:bg-zinc-800"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-1.5 text-xs">
              <span className="hidden text-zinc-400 sm:inline dark:text-zinc-500">Memorizer</span>
              <span className="hidden text-zinc-300 sm:inline dark:text-zinc-700">/</span>
              <h1 className="truncate font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {currentNav.label}
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden font-mono text-[11px] text-zinc-500 lg:inline tabular-nums dark:text-zinc-400">
              v{catalogVersion}
            </span>

            {!driveAccessToken ? (
              <button
                type="button"
                onClick={handleReconnectDrive}
                disabled={reconnectingDrive}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100 disabled:opacity-60 whitespace-nowrap dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-950/80"
              >
                <HardDrive className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">
                  {reconnectingDrive ? 'Connecting...' : 'Reconnect Drive'}
                </span>
                <span className="sm:hidden">Drive</span>
              </button>
            ) : (
              <span className="hidden items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 sm:inline-flex whitespace-nowrap dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                <HardDrive className="h-3 w-3" />
                Drive Connected
              </span>
            )}

            {onOpenStorefront && (
              <button
                type="button"
                onClick={onOpenStorefront}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                title="Open Student Packages Storefront"
              >
                <Store className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                <span className="hidden lg:inline">Storefront</span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
            >
              {theme === 'dark' ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onRefreshAll}
              disabled={isRefreshing}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 disabled:opacity-60 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Sync Firestore</span>
              <span className="sm:hidden">Sync</span>
            </button>
          </div>
        </header>

        {/* Scrollable Viewport */}
        <main className="mx-auto w-full max-w-[1400px] flex-1 p-3.5 pb-20 md:p-5 md:pb-6">
          {children}
        </main>
      </div>

      {/* Compact Mobile Bottom Nav */}
      <nav
        aria-label="Mobile Quick Navigation"
        className="fixed bottom-0 left-0 right-0 z-30 grid h-12 grid-cols-5 border-t border-zinc-200 bg-white md:hidden dark:border-zinc-800 dark:bg-zinc-900"
      >
        {NAV_ITEMS.slice(0, 4).map((item) => {
          const Icon = item.icon;
          const active = item.id === activeSection;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                active
                  ? 'text-indigo-600 dark:text-indigo-400'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span className="truncate">{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileDrawerOpen(true)}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
            !NAV_ITEMS.slice(0, 4).some((n) => n.id === activeSection)
              ? 'text-indigo-600 dark:text-indigo-400'
              : 'text-zinc-500 dark:text-zinc-400'
          }`}
        >
          <Menu className="h-3.5 w-3.5" />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
