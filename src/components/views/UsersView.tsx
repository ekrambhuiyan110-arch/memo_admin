import { useMemo, useState } from 'react';
import {
  Activity,
  Ban,
  CheckCircle2,
  Pencil,
  Search,
  Shield,
  ShieldOff,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import {
  deleteUserRecord,
  fetchUserActivity,
  toggleUserAdminRole,
  toggleUserSuspension,
  updateUserGoalAndExam,
} from '../../services/memorizerService';
import type {
  ExamAttempt,
  ExamEnrollment,
  UserBookProgress,
  UserCourseProgress,
  UserProfile,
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
  isAdminEmail,
  isPrimaryAdminEmail,
} from '../../utils/firestore';
import { ConfirmDialog } from '../ConfirmDialog';
import { StatusBadge } from '../StatusBadge';

type UserFilter = 'all' | 'active' | 'admins' | 'suspended';

interface UsersViewProps {
  loading: boolean;
  users: UserProfile[];
  onUsersChange: (users: UserProfile[]) => void;
}

export function UsersView({ loading, users, onUsersChange }: UsersViewProps) {
  const { showToast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<UserFilter>('all');
  const [busyUid, setBusyUid] = useState<string | null>(null);

  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [goalInput, setGoalInput] = useState<number>(20);
  const [targetExamInput, setTargetExamInput] = useState<string>('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [deletingUser, setDeletingUser] = useState<UserProfile | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const [activityUser, setActivityUser] = useState<UserProfile | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const [enrollments, setEnrollments] = useState<ExamEnrollment[]>([]);
  const [attempts, setAttempts] = useState<ExamAttempt[]>([]);
  const [userCourses, setUserCourses] = useState<UserCourseProgress[]>([]);
  const [userBooks, setUserBooks] = useState<UserBookProgress[]>([]);

  const counts = useMemo(
    () => ({
      all: users.length,
      active: users.filter((u) => !u.isSuspended).length,
      admins: users.filter((u) => u.isAdmin || u.role === 'admin').length,
      suspended: users.filter((u) => u.isSuspended).length,
    }),
    [users]
  );

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (filter === 'active' && u.isSuspended) return false;
      if (filter === 'admins' && !(u.isAdmin || u.role === 'admin')) return false;
      if (filter === 'suspended' && !u.isSuspended) return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.phoneNumber.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
      );
    });
  }, [users, searchQuery, filter]);

  const handleToggleSuspend = async (target: UserProfile) => {
    if (isAdminEmail(target.email)) {
      showToast('Protected account', 'error', 'Authorized admin accounts cannot be suspended.');
      return;
    }
    const nextSuspended = !target.isSuspended;
    setBusyUid(target.uid);
    try {
      await toggleUserSuspension(target, nextSuspended);
      onUsersChange(
        users.map((u) => (u.uid === target.uid ? { ...u, isSuspended: nextSuspended } : u))
      );
      showToast(
        nextSuspended ? 'User suspended' : 'User activated',
        'success',
        target.displayName || target.email || target.uid
      );
    } catch (err) {
      showToast('Update failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyUid(null);
    }
  };

  const handleToggleAdmin = async (target: UserProfile) => {
    const currentlyAdmin = target.isAdmin || target.role === 'admin';
    if (isAdminEmail(target.email) && currentlyAdmin) {
      showToast('Protected account', 'error', 'Authorized admin accounts cannot be demoted.');
      return;
    }
    const makeAdmin = !currentlyAdmin;
    setBusyUid(target.uid);
    try {
      await toggleUserAdminRole(target, makeAdmin);
      onUsersChange(
        users.map((u) =>
          u.uid === target.uid
            ? { ...u, isAdmin: makeAdmin, role: makeAdmin ? 'admin' : 'user' }
            : u
        )
      );
      showToast(
        makeAdmin ? 'Admin role granted' : 'Admin role removed',
        'success',
        target.displayName || target.email || target.uid
      );
    } catch (err) {
      showToast('Role update failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyUid(null);
    }
  };

  const openEditModal = (target: UserProfile) => {
    setEditingUser(target);
    setGoalInput(target.dailyWordGoal || 20);
    setTargetExamInput(target.targetExam || '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    if (!Number.isFinite(goalInput) || goalInput < 5 || goalInput > 500) {
      showToast('Invalid daily word goal', 'error', 'Enter a value between 5 and 500.');
      return;
    }
    setSavingEdit(true);
    try {
      await updateUserGoalAndExam(editingUser.uid, goalInput, targetExamInput);
      onUsersChange(
        users.map((u) =>
          u.uid === editingUser.uid
            ? {
                ...u,
                dailyWordGoal: Math.round(goalInput),
                targetExam: targetExamInput.trim(),
              }
            : u
        )
      );
      showToast('Learner profile updated', 'success');
      setEditingUser(null);
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingUser) return;
    setDeletingBusy(true);
    try {
      await deleteUserRecord(deletingUser);
      onUsersChange(users.filter((u) => u.uid !== deletingUser.uid));
      showToast('User record deleted', 'success', deletingUser.email || deletingUser.uid);
      setDeletingUser(null);
    } catch (err) {
      showToast('Delete failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setDeletingBusy(false);
    }
  };

  const openActivityDrawer = async (target: UserProfile) => {
    setActivityUser(target);
    setActivityLoading(true);
    setEnrollments([]);
    setAttempts([]);
    setUserCourses([]);
    setUserBooks([]);
    try {
      const result = await fetchUserActivity(target.uid);
      setEnrollments(result.enrollments);
      setAttempts(result.attempts);
      setUserCourses(result.courses);
      setUserBooks(result.books);
    } catch (err) {
      showToast(
        'Could not load user activity',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setActivityLoading(false);
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Compact Colorized Summary Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {[
          {
            label: 'Total Users',
            value: counts.all,
            icon: Users,
            chip: 'bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400',
          },
          {
            label: 'Active',
            value: counts.active,
            icon: CheckCircle2,
            chip: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400',
          },
          {
            label: 'Admins',
            value: counts.admins,
            icon: Shield,
            chip: 'bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400',
          },
          {
            label: 'Suspended',
            value: counts.suspended,
            icon: Ban,
            chip: 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400',
          },
        ].map((stat) => {
          const StatIcon = stat.icon;
          return (
            <div
              key={stat.label}
              className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/85 bg-white px-3.5 py-3 dark:border-slate-800 dark:bg-[#11141B]"
            >
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {stat.label}
                </p>
                <p className="mt-0.5 font-display text-lg font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                  {loading ? '—' : stat.value}
                </p>
              </div>
              <span className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${stat.chip}`}>
                <StatIcon className="h-4 w-4" />
              </span>
            </div>
          );
        })}
      </div>

      {/* Search & Colorized Filter Toolbar */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200/85 bg-white p-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-[#11141B]">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, email, or phone..."
            className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-950"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
          {(
            [
              { id: 'all', label: `All (${counts.all})`, activeCls: 'bg-sky-600 text-white shadow-xs' },
              { id: 'active', label: `Active (${counts.active})`, activeCls: 'bg-emerald-600 text-white shadow-xs' },
              { id: 'admins', label: `Admins (${counts.admins})`, activeCls: 'bg-violet-600 text-white shadow-xs' },
              { id: 'suspended', label: `Suspended (${counts.suspended})`, activeCls: 'bg-rose-600 text-white shadow-xs' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`h-7 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === tab.id
                  ? tab.activeCls
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Users Table */}
      <div className={EXCEL_TABLE_WRAPPER}>
        <div className="overflow-x-auto">
          <table className={EXCEL_TABLE}>
            <thead>
              <tr className={EXCEL_THEAD_ROW}>
                <th className={EXCEL_TH_INDEX}>#</th>
                <th className={EXCEL_TH}>User</th>
                <th className={EXCEL_TH}>Auth · Status</th>
                <th className={`${EXCEL_TH} text-right`}>Goal</th>
                <th className={EXCEL_TH}>Target Exam</th>
                <th className={`${EXCEL_TH} text-right`}>Last Active</th>
                <th className={`${EXCEL_TH} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody className={EXCEL_TBODY}>
              {loading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={7} className="px-3 py-2">
                      <div className="h-5 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
                    </td>
                  </tr>
                ))
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-8 text-center text-xs text-zinc-500 dark:text-zinc-400"
                  >
                    No users match your filter.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u, idx) => {
                  const isPrimary = isPrimaryAdminEmail(u.email);
                  const isProtectedAdmin = isAdminEmail(u.email);
                  const isAdminUser = u.isAdmin || u.role === 'admin';
                  const busy = busyUid === u.uid;

                  return (
                    <tr key={u.uid} className={EXCEL_TR}>
                      <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                      <td className={EXCEL_TD}>
                        <div className="min-w-0">
                          <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                            {u.displayName || 'Unnamed User'}
                          </p>
                          <p className="truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                            {u.email || u.phoneNumber || u.uid}
                          </p>
                        </div>
                      </td>
                      <td className={EXCEL_TD}>
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="capitalize text-zinc-600 dark:text-zinc-400">
                            {u.authMethod}
                          </span>
                          {isAdminUser && (
                            <StatusBadge
                              tone="admin"
                              label={isPrimary ? 'Primary' : 'Admin'}
                            />
                          )}
                          <StatusBadge
                            tone={u.isSuspended ? 'suspended' : 'published'}
                            label={u.isSuspended ? 'Suspended' : 'Active'}
                          />
                        </div>
                      </td>
                      <td
                        className={`${EXCEL_TD} text-right text-zinc-700 tabular-nums whitespace-nowrap dark:text-zinc-300`}
                      >
                        {u.dailyWordGoal}/d
                      </td>
                      <td className={EXCEL_TD}>
                        <span className="block max-w-[140px] truncate text-zinc-600 dark:text-zinc-400">
                          {u.targetExam || '—'}
                        </span>
                      </td>
                      <td
                        className={`${EXCEL_TD} text-right text-[11px] text-zinc-500 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                      >
                        {formatRelativeTime(u.lastActiveAt)}
                      </td>
                      <td className={`${EXCEL_TD} whitespace-nowrap`}>
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            disabled={busy || isProtectedAdmin}
                            onClick={() => handleToggleSuspend(u)}
                            aria-label={u.isSuspended ? 'Activate User' : 'Suspend User'}
                            data-tip={u.isSuspended ? 'Activate User' : 'Suspend User'}
                            className={`inline-flex h-6 w-6 items-center justify-center rounded border disabled:cursor-not-allowed disabled:opacity-35 ${
                              u.isSuspended
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                                : 'border-zinc-200 bg-white text-amber-700 hover:bg-amber-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-amber-300 dark:hover:bg-amber-950/50'
                            }`}
                          >
                            {u.isSuspended ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : (
                              <Ban className="h-3 w-3" />
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={busy || (isProtectedAdmin && isAdminUser)}
                            onClick={() => handleToggleAdmin(u)}
                            aria-label={isAdminUser ? 'Remove Admin Role' : 'Grant Admin Role'}
                            data-tip={isAdminUser ? 'Remove Admin Role' : 'Grant Admin Role'}
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-600 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-35 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-300"
                          >
                            {isAdminUser ? (
                              <ShieldOff className="h-3 w-3" />
                            ) : (
                              <Shield className="h-3 w-3" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => openActivityDrawer(u)}
                            aria-label="User Activity"
                            data-tip="User Activity"
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-indigo-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-indigo-400 dark:hover:bg-zinc-700"
                          >
                            <Activity className="h-3 w-3" />
                          </button>

                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            aria-label={`Edit ${u.displayName || u.email}`}
                            data-tip="Edit Learner"
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>

                          <button
                            type="button"
                            disabled={busy || isProtectedAdmin}
                            onClick={() => setDeletingUser(u)}
                            aria-label="Delete user"
                            data-tip="Delete User"
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-zinc-400 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-35 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-500 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Goal & Target Exam Modal */}
      {editingUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-user-title"
        >
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-sm rounded-lg border border-zinc-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="edit-user-title"
                  className="text-sm font-semibold text-zinc-900 dark:text-zinc-100"
                >
                  Edit Learner Settings
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  {editingUser.displayName || editingUser.email || editingUser.uid}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                aria-label="Close"
                data-tip="Close"
                className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="daily-word-goal"
                  className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300"
                >
                  Daily Word Goal (5 – 500)
                </label>
                <input
                  id="daily-word-goal"
                  type="number"
                  min={5}
                  max={500}
                  required
                  value={goalInput}
                  onChange={(e) => setGoalInput(Number(e.target.value))}
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs tabular-nums text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div>
                <label
                  htmlFor="target-exam"
                  className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300"
                >
                  Target Exam
                </label>
                <input
                  id="target-exam"
                  type="text"
                  maxLength={120}
                  value={targetExamInput}
                  onChange={(e) => setTargetExamInput(e.target.value)}
                  placeholder="e.g. BCS 47th, IELTS Academic"
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="h-8 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Activity Side Drawer */}
      {activityUser && (
        <div className="fixed inset-0 z-50 flex justify-end bg-zinc-950/50 backdrop-blur-[2px]">
          <div
            className="flex h-full w-full max-w-lg flex-col border-l border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
            role="dialog"
            aria-modal="true"
            aria-labelledby="activity-drawer-title"
          >
            <div className="flex items-start justify-between gap-3 border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
              <div className="min-w-0">
                <h3
                  id="activity-drawer-title"
                  className="truncate font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100"
                >
                  {activityUser.displayName || 'User Activity'}
                </h3>
                <p className="mt-0.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                  {activityUser.email || activityUser.phoneNumber || activityUser.uid}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActivityUser(null)}
                className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                aria-label="Close activity drawer"
                data-tip="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              {activityUser.bio && (
                <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">Bio: </span>
                  {activityUser.bio}
                </div>
              )}

              <section>
                <h4 className="mb-2 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                  Exam Enrollments ({enrollments.length})
                </h4>
                {activityLoading ? (
                  <div className="h-10 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
                ) : enrollments.length === 0 ? (
                  <p className="rounded-md border border-zinc-200 py-3.5 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                    None recorded.
                  </p>
                ) : (
                  <div className={EXCEL_TABLE_WRAPPER}>
                    <table className={EXCEL_TABLE}>
                      <thead>
                        <tr className={EXCEL_THEAD_ROW}>
                          <th className={EXCEL_TH_INDEX}>#</th>
                          <th className={EXCEL_TH}>Course</th>
                          <th className={EXCEL_TH}>Status</th>
                        </tr>
                      </thead>
                      <tbody className={EXCEL_TBODY}>
                        {enrollments.map((enr, idx) => (
                          <tr key={enr.id} className={EXCEL_TR}>
                            <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                            <td className={EXCEL_TD}>
                              <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                                {enr.title}
                              </p>
                              <p className="truncate text-[10px] text-zinc-500 tabular-nums dark:text-zinc-400">
                                {enr.id} · {formatDateTime(enr.updatedAt)}
                              </p>
                            </td>
                            <td className={`${EXCEL_TD} whitespace-nowrap`}>
                              <StatusBadge
                                tone={enr.isEnrolled ? 'published' : 'archive'}
                                label={enr.isEnrolled ? 'Enrolled' : 'Unenrolled'}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section>
                <h4 className="mb-2 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                  Courses ({userCourses.length})
                </h4>
                {activityLoading ? (
                  <div className="h-10 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
                ) : userCourses.length === 0 ? (
                  <p className="rounded-md border border-zinc-200 py-3.5 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                    None synced.
                  </p>
                ) : (
                  <div className={EXCEL_TABLE_WRAPPER}>
                    <table className={EXCEL_TABLE}>
                      <thead>
                        <tr className={EXCEL_THEAD_ROW}>
                          <th className={EXCEL_TH_INDEX}>#</th>
                          <th className={EXCEL_TH}>Title</th>
                          <th className={`${EXCEL_TH} text-right`}>Updated</th>
                        </tr>
                      </thead>
                      <tbody className={EXCEL_TBODY}>
                        {userCourses.map((c, idx) => (
                          <tr key={c.id} className={EXCEL_TR}>
                            <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                            <td
                              className={`${EXCEL_TD} font-medium text-zinc-900 dark:text-zinc-100`}
                            >
                              {c.title}
                            </td>
                            <td
                              className={`${EXCEL_TD} text-right text-[11px] text-zinc-500 tabular-nums whitespace-nowrap dark:text-zinc-400`}
                            >
                              {formatDateTime(c.updatedAt || c.createdAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section>
                <h4 className="mb-2 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                  Books ({userBooks.length})
                </h4>
                {activityLoading ? (
                  <div className="h-10 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
                ) : userBooks.length === 0 ? (
                  <p className="rounded-md border border-zinc-200 py-3.5 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                    None synced.
                  </p>
                ) : (
                  <div className={EXCEL_TABLE_WRAPPER}>
                    <table className={EXCEL_TABLE}>
                      <thead>
                        <tr className={EXCEL_THEAD_ROW}>
                          <th className={EXCEL_TH_INDEX}>#</th>
                          <th className={EXCEL_TH}>Book</th>
                          <th className={`${EXCEL_TH} text-right`}>Page</th>
                          <th className={`${EXCEL_TH} text-right`}>%</th>
                        </tr>
                      </thead>
                      <tbody className={EXCEL_TBODY}>
                        {userBooks.map((b, idx) => {
                          const pct =
                            b.totalPages > 0
                              ? Math.min(100, Math.round((b.lastReadPage / b.totalPages) * 1000) / 10)
                              : 0;
                          return (
                            <tr key={b.id} className={EXCEL_TR}>
                              <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                              <td
                                className={`${EXCEL_TD} font-medium text-zinc-900 dark:text-zinc-100`}
                              >
                                {b.title}
                              </td>
                              <td
                                className={`${EXCEL_TD} text-right text-[11px] text-zinc-600 tabular-nums dark:text-zinc-400`}
                              >
                                {b.lastReadPage}/{b.totalPages || '—'}
                              </td>
                              <td
                                className={`${EXCEL_TD} text-right font-semibold text-indigo-700 tabular-nums dark:text-indigo-400`}
                              >
                                {pct}%
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section>
                <h4 className="mb-2 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                  Exam Attempts ({attempts.length})
                </h4>
                {activityLoading ? (
                  <div className="h-12 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
                ) : attempts.length === 0 ? (
                  <p className="rounded-md border border-zinc-200 py-3.5 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                    None recorded.
                  </p>
                ) : (
                  <div className={EXCEL_TABLE_WRAPPER}>
                    <table className={EXCEL_TABLE}>
                      <thead>
                        <tr className={EXCEL_THEAD_ROW}>
                          <th className={EXCEL_TH_INDEX}>#</th>
                          <th className={EXCEL_TH}>Exam</th>
                          <th className={`${EXCEL_TH} text-right`}>Marks</th>
                          <th className={EXCEL_TH}>Result</th>
                        </tr>
                      </thead>
                      <tbody className={EXCEL_TBODY}>
                        {attempts.map((att, idx) => (
                          <tr key={att.id} className={EXCEL_TR}>
                            <td className={EXCEL_TD_INDEX}>{idx + 1}</td>
                            <td className={EXCEL_TD}>
                              <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                                {att.examTitle}
                              </p>
                              <p className="text-[10px] text-zinc-500 tabular-nums dark:text-zinc-400">
                                {formatDateTime(att.attemptedAt)}
                              </p>
                            </td>
                            <td
                              className={`${EXCEL_TD} text-right tabular-nums whitespace-nowrap`}
                            >
                              {att.obtainedMarks}/{att.totalMarks}
                            </td>
                            <td className={`${EXCEL_TD} whitespace-nowrap`}>
                              <StatusBadge
                                tone={att.passed ? 'passed' : 'failed'}
                                label={att.passed ? 'Passed' : 'Failed'}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingUser)}
        title="Delete user record?"
        description={`This permanently removes the Firestore profile for ${
          deletingUser?.displayName || deletingUser?.email || deletingUser?.uid
        }. Authentication credentials are not altered.`}
        confirmLabel="Delete User"
        loading={deletingBusy}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingUser(null)}
      />
    </div>
  );
}
