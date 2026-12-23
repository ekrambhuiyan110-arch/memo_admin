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
  GraduationCap,
  HardDrive,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Palette,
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
import { SECTION_THEME } from '../utils/sectionTheme';

export interface NavItem {
  id: AdminSection;
  label: string;
  shortLabel: string;
  group: 'workspace' | 'catalog' | 'operations';
  icon: React.ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', shortLabel: 'Overview', group: 'workspace', icon: LayoutDashboard },
  { id: 'packages', label: 'Packages', shortLabel: 'Packages', group: 'workspace', icon: Package },
  { id: 'users', label: 'Users', shortLabel: 'Users', group: 'workspace', icon: Users },
  { id: 'courses_catalog', label: 'Courses', shortLabel: 'Courses', group: 'catalog', icon: BookOpen },
  { id: 'exams', label: 'Exams', shortLabel: 'Exams', group: 'catalog', icon: CalendarClock },
  { id: 'course_themes', label: 'Course Themes', shortLabel: 'Themes', group: 'catalog', icon: Palette },
  { id: 'books_catalog', label: 'Books', shortLabel: 'Books', group: 'catalog', icon: BookMarked },
  { id: 'qb_catalog', label: 'Question Bank', shortLabel: 'Q. Bank', group: 'catalog', icon: HelpCircle },
  { id: 'articles_catalog', label: 'Articles', shortLabel: 'Articles', group: 'catalog', icon: FileText },
  { id: 'leaderboards', label: 'Leaderboards', shortLabel: 'Ranks', group: 'operations', icon: Trophy },
  { id: 'templates', label: 'Templates & Guide', shortLabel: 'Templates', group: 'operations', icon: FileSpreadsheet },
  { id: 'sources', label: 'Drive Sources', shortLabel: 'Sources', group: 'operations', icon: FolderKanban },
  { id: 'settings', label: 'Global Config', shortLabel: 'Config', group: 'operations', icon: Settings },
];

const NAV_GROUPS: { id: NavItem['group']; title: string }[] = [
  { id: 'workspace', title: 'Workspace' },
  { id: 'catalog', title: 'Catalog' },
  { id: 'operations', title: 'Operations' },
];

interface AdminLayoutProps {
  activeSection: AdminSection;
  catalogVersion: number;
  onSelectSection: (section: AdminSection) => void;
  onRefreshAll: () => void;
  isRefreshing: boolean;
  onOpenStorefront?: () => void;
  onOpenExamsPortal?: () => void;
  children: React.ReactNode;
}

export function AdminLayout({
  activeSection,
  catalogVersion,
  onSelectSection,
  onRefreshAll,
  isRefreshing,
  onOpenStorefront,
  onOpenExamsPortal,
  children,
}: AdminLayoutProps) {
  const {
    user,
    signOutUser,
    driveAccessToken,
    driveTokenExpiresAt,
    reconnectGoogleDrive,
    reconnectingDrive,
  } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const currentNav = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0];
  const CurrentNavIcon = currentNav.icon;
  const currentTheme = SECTION_THEME[currentNav.id];
  const userInitial = (user?.displayName || user?.email || 'A').trim().charAt(0).toUpperCase();

  const handleNavClick = (section: AdminSection) => {
    onSelectSection(section);
    setMobileDrawerOpen(false);
  };

  const driveMinutesLeft = driveTokenExpiresAt
    ? Math.max(1, Math.round((driveTokenExpiresAt - Date.now()) / 60000))
    : null;

  const handleReconnectDrive = async () => {
    const token = await reconnectGoogleDrive();
    if (token) {
      showToast('Google Drive connected', 'success', 'Private & shared Drive scanning active (~55 min).');
    }
  };

  const renderNavItem = (item: NavItem, collapsed: boolean, mobile = false) => {
    const Icon = item.icon;
    const active = item.id === activeSection;
    const tokens = SECTION_THEME[item.id];
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => handleNavClick(item.id)}
        data-tip={collapsed ? item.label : undefined}
        className={`group flex w-full items-center gap-2.5 rounded-xl transition-all duration-150 whitespace-nowrap ${
          mobile ? 'h-10 px-2.5 text-[13px]' : 'h-9 px-2 text-[13px]'
        } ${
          active
            ? tokens.navActive
            : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100'
        } ${collapsed ? 'justify-center px-0' : ''}`}
      >
        <span
          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg transition-colors ${
            active ? tokens.iconChipActive : `${tokens.iconChip} group-hover:scale-[1.03]`
          }`}
        >
          <Icon className="h-3.5 w-3.5" />
        </span>
        {!collapsed && <span className="truncate">{item.label}</span>}
      </button>
    );
  };

  return (
    <div className="flex min-h-screen bg-[#F5F7FB] text-slate-900 dark:bg-[#0B0E14] dark:text-slate-100">
      {/* Desktop Minimal Sidebar */}
      <aside
        className={`hidden md:flex md:flex-col md:sticky md:top-0 md:h-screen md:shrink-0 border-r border-slate-200/80 bg-white transition-[width] duration-150 dark:border-slate-800/80 dark:bg-[#11141B] ${
          sidebarCollapsed ? 'md:w-[66px]' : 'md:w-[232px]'
        }`}
      >
        <div className="flex h-13 items-center justify-between border-b border-slate-100 px-3 dark:border-slate-800/80">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs">
              <BookOpenCheck className="h-4 w-4" />
            </div>
            {!sidebarCollapsed && (
              <span className="truncate font-display text-[15px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Memorizer
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((prev) => !prev)}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            data-tip={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            data-tip-pos="bottom"
          >
            {sidebarCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5" />
            ) : (
              <ChevronLeft className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Clean Admin Profile Card (Able Pro style) */}
        {!sidebarCollapsed && (
          <div className="px-2.5 pt-3">
            <div className="flex items-center gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/70 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-xs font-semibold text-white">
                {userInitial}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {user?.displayName || 'Administrator'}
                </p>
                <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                  {user?.email || 'Admin Console'}
                </p>
              </div>
            </div>
          </div>
        )}

        <nav className="flex-1 space-y-3 overflow-y-auto px-2.5 py-3" aria-label="Main Navigation">
          {NAV_GROUPS.map((group) => {
            const itemsInGroup = NAV_ITEMS.filter((item) => item.group === group.id);
            return (
              <div key={group.id} className="space-y-1">
                {!sidebarCollapsed && (
                  <p className="px-2 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    {group.title}
                  </p>
                )}
                <div className="space-y-0.5">
                  {itemsInGroup.map((item) => renderNavItem(item, sidebarCollapsed))}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="border-t border-slate-100 p-2.5 dark:border-slate-800/80">
          <button
            type="button"
            onClick={signOutUser}
            data-tip={sidebarCollapsed ? 'Sign Out' : undefined}
            className={`flex h-9 w-full items-center gap-2.5 rounded-xl px-2 text-[13px] font-medium text-slate-600 transition-colors hover:bg-rose-50 hover:text-rose-700 whitespace-nowrap dark:text-slate-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-300 ${
              sidebarCollapsed ? 'justify-center px-0' : ''
            }`}
          >
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
              <LogOut className="h-3.5 w-3.5" />
            </span>
            {!sidebarCollapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Slide-Out Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-slate-950/45 backdrop-blur-[2px]"
            onClick={() => setMobileDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex w-68 max-w-[84vw] flex-col border-r border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-[#11141B]">
            <div className="flex h-13 items-center justify-between border-b border-slate-100 px-3.5 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-600 text-white">
                  <BookOpenCheck className="h-4 w-4" />
                </div>
                <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Memorizer Admin
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                aria-label="Close navigation menu"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <nav className="flex-1 space-y-3 overflow-y-auto p-3">
              {NAV_GROUPS.map((group) => {
                const itemsInGroup = NAV_ITEMS.filter((item) => item.group === group.id);
                return (
                  <div key={group.id} className="space-y-1">
                    <p className="px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      {group.title}
                    </p>
                    <div className="space-y-0.5">
                      {itemsInGroup.map((item) => renderNavItem(item, false, true))}
                    </div>
                  </div>
                );
              })}
            </nav>

            <div className="border-t border-slate-100 p-3 dark:border-slate-800">
              <div className="flex items-center gap-2.5 rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-xs font-semibold text-white">
                  {userInitial}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                    {user?.displayName || 'Administrator'}
                  </p>
                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {user?.email}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={signOutUser}
                className="mt-2.5 flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-rose-200/80 bg-rose-50 px-3 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300"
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
        {/* Minimal Sticky Top Header */}
        <header className="sticky top-0 z-30 flex h-13 items-center justify-between gap-4 border-b border-slate-200/80 bg-white/85 px-3.5 backdrop-blur-md md:px-5 dark:border-slate-800/80 dark:bg-[#11141B]/85">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50 md:hidden dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Open menu"
              data-tip="Menu"
              data-tip-pos="bottom"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span
              className={`hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg sm:inline-flex ${currentTheme.iconChip}`}
            >
              <CurrentNavIcon className="h-3.5 w-3.5" />
            </span>
            <h1 className="truncate font-display text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {currentNav.label}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span
              className="hidden rounded-lg border border-slate-200/80 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-500 lg:inline tabular-nums dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
              data-tip="Catalog Version"
              data-tip-pos="bottom"
            >
              v{catalogVersion}
            </span>

            {!driveAccessToken ? (
              <button
                type="button"
                onClick={handleReconnectDrive}
                disabled={reconnectingDrive}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/90 bg-slate-50 text-slate-600 transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-blue-800 dark:hover:bg-blue-950/50 dark:hover:text-blue-300"
                aria-label={reconnectingDrive ? 'Connecting Drive' : 'Connect private Drive'}
                data-tip={
                  reconnectingDrive
                    ? 'Connecting Drive...'
                    : 'Shared sync active · Click for private Drive'
                }
                data-tip-pos="bottom"
              >
                <HardDrive className={`h-3.5 w-3.5 ${reconnectingDrive ? 'animate-pulse' : ''}`} />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleReconnectDrive}
                disabled={reconnectingDrive}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200/80 bg-emerald-50 text-emerald-600 transition-colors hover:bg-emerald-100 disabled:opacity-60 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-400 dark:hover:bg-emerald-950"
                aria-label="Drive Connected"
                data-tip={
                  driveMinutesLeft
                    ? `Drive Connected (~${driveMinutesLeft}m left) · Click to refresh`
                    : 'Drive Connected'
                }
                data-tip-pos="bottom"
              >
                <HardDrive className={`h-3.5 w-3.5 ${reconnectingDrive ? 'animate-pulse' : ''}`} />
              </button>
            )}

            {onOpenExamsPortal && (
              <button
                type="button"
                onClick={onOpenExamsPortal}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-200/80 bg-indigo-50 text-indigo-600 transition-colors hover:bg-indigo-100 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-400 dark:hover:bg-indigo-950"
                aria-label="Web Exams Portal"
                data-tip="Web Exams Portal"
                data-tip-pos="bottom"
              >
                <GraduationCap className="h-3.5 w-3.5" />
              </button>
            )}

            {onOpenStorefront && (
              <button
                type="button"
                onClick={onOpenStorefront}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-blue-200/80 bg-blue-50 text-blue-600 transition-colors hover:bg-blue-100 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-400 dark:hover:bg-blue-950"
                aria-label="Student Storefront"
                data-tip="Student Storefront"
                data-tip-pos="bottom"
              >
                <Store className="h-3.5 w-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/80 bg-white text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              aria-label={theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
              data-tip={theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
              data-tip-pos="bottom"
            >
              {theme === 'dark' ? (
                <Sun className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <Moon className="h-3.5 w-3.5 text-slate-600" />
              )}
            </button>

            <button
              type="button"
              onClick={onRefreshAll}
              disabled={isRefreshing}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:opacity-60 ${currentTheme.solidBtn}`}
              aria-label="Sync Firestore"
              data-tip="Sync Firestore"
              data-tip-pos="bottom"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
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
        className="fixed bottom-0 left-0 right-0 z-30 grid h-13 grid-cols-5 border-t border-slate-200/80 bg-white/95 backdrop-blur-md md:hidden dark:border-slate-800 dark:bg-[#11141B]/95"
      >
        {NAV_ITEMS.slice(0, 4).map((item) => {
          const Icon = item.icon;
          const active = item.id === activeSection;
          const tokens = SECTION_THEME[item.id];
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                active ? tokens.mobileActive : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <span
                className={`inline-flex h-5 w-8 items-center justify-center rounded-md ${
                  active ? tokens.iconChip : ''
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
              </span>
              <span className="truncate">{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileDrawerOpen(true)}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
            !NAV_ITEMS.slice(0, 4).some((n) => n.id === activeSection)
              ? currentTheme.mobileActive
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <span className="inline-flex h-5 w-8 items-center justify-center rounded-md">
            <Menu className="h-3.5 w-3.5" />
          </span>
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
