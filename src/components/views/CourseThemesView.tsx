import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Check, ExternalLink, RotateCcw, Search } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  initializeDefaultExamCourseThemes,
  updateExamCourseTheme,
} from '../../services/memorizerService';
import type { ExamControlItem, ExamCourseCatalogItem } from '../../types/memorizer';
import {
  buildCourseTheme,
  COURSE_THEME_PRESETS,
  DEFAULT_COURSE_THEME,
  getContrastRatio,
  getPresetName,
  normalizeHexColor,
  resolveCourseTheme,
} from '../../utils/courseTheme';

interface CourseThemesViewProps {
  loading: boolean;
  courses: ExamCourseCatalogItem[];
  examControls: ExamControlItem[];
  initialSelectedCourseId?: string | null;
  onCoursesChange: (next: ExamCourseCatalogItem[]) => void;
  onCatalogVersionBumped: (nextVersion: number | null) => void;
  onOpenExamsView?: () => void;
}

type ThemeFilter = 'all' | 'published' | 'customized' | 'default';

export function CourseThemesView({
  loading,
  courses,
  examControls,
  initialSelectedCourseId,
  onCoursesChange,
  onCatalogVersionBumped,
  onOpenExamsView,
}: CourseThemesViewProps) {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<ThemeFilter>('all');
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [draftAccent, setDraftAccent] = useState<string>(DEFAULT_COURSE_THEME.accent);
  const [hexInput, setHexInput] = useState<string>(DEFAULT_COURSE_THEME.accent);
  const [saving, setSaving] = useState(false);
  const [initializingDefaults, setInitializingDefaults] = useState(false);

  const examCountByCourse = useMemo(() => {
    const counts = new Map<string, number>();
    courses.forEach((c) => counts.set(c.courseId, c.examCount ?? 0));
    if (examControls.length > 0) {
      const liveCounts = new Map<string, number>();
      examControls.forEach((ex) => {
        if (ex.isPublished === false) return;
        const cids = ex.courseIds?.length ? ex.courseIds : ex.courseId ? [ex.courseId] : [];
        cids.forEach((cid) => {
          liveCounts.set(cid, (liveCounts.get(cid) ?? 0) + 1);
        });
      });
      courses.forEach((c) => {
        if (liveCounts.has(c.courseId)) {
          counts.set(c.courseId, liveCounts.get(c.courseId) ?? 0);
        }
      });
    }
    return counts;
  }, [courses, examControls]);

  const missingThemeCount = useMemo(
    () => courses.filter((c) => !c.theme?.accent).length,
    [courses]
  );

  const customizedCount = useMemo(
    () =>
      courses.filter(
        (c) =>
          Boolean(c.theme?.accent) &&
          resolveCourseTheme(c.theme).accent !== DEFAULT_COURSE_THEME.accent
      ).length,
    [courses]
  );

  const filteredCourses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return courses.filter((c) => {
      const resolved = resolveCourseTheme(c.theme);
      const isCustomized =
        Boolean(c.theme?.accent) && resolved.accent !== DEFAULT_COURSE_THEME.accent;

      if (filter === 'published' && !c.isPublished) return false;
      if (filter === 'customized' && !isCustomized) return false;
      if (filter === 'default' && isCustomized) return false;

      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.subtitle.toLowerCase().includes(q) ||
        c.courseId.toLowerCase().includes(q) ||
        resolved.accent.toLowerCase().includes(q)
      );
    });
  }, [courses, searchQuery, filter]);

  useEffect(() => {
    if (initialSelectedCourseId && courses.some((c) => c.courseId === initialSelectedCourseId)) {
      setSelectedCourseId(initialSelectedCourseId);
    }
  }, [initialSelectedCourseId, courses]);

  useEffect(() => {
    if (courses.length === 0) {
      setSelectedCourseId('');
      return;
    }
    if (!selectedCourseId || !courses.some((c) => c.courseId === selectedCourseId)) {
      const fallback = filteredCourses[0]?.courseId ?? courses[0].courseId;
      setSelectedCourseId(fallback);
    }
  }, [courses, filteredCourses, selectedCourseId]);

  const selectedCourse = useMemo(
    () => courses.find((c) => c.courseId === selectedCourseId) ?? null,
    [courses, selectedCourseId]
  );

  const selectedCourseIdValue = selectedCourse?.courseId ?? '';
  const selectedThemeAccent = selectedCourse?.theme?.accent ?? '';
  const selectedThemeTint = selectedCourse?.theme?.tint ?? '';

  useEffect(() => {
    if (!selectedCourseIdValue) return;
    const resolved = resolveCourseTheme(
      selectedThemeAccent
        ? { accent: selectedThemeAccent, tint: selectedThemeTint }
        : undefined
    );
    setDraftAccent(resolved.accent);
    setHexInput(resolved.accent);
  }, [selectedCourseIdValue, selectedThemeAccent, selectedThemeTint]);

  const savedTheme = useMemo(
    () => resolveCourseTheme(selectedCourse?.theme),
    [selectedCourse]
  );
  const draftTheme = useMemo(() => buildCourseTheme(draftAccent), [draftAccent]);
  const hasUnsavedChanges = Boolean(
    selectedCourse &&
      (draftTheme.accent !== savedTheme.accent || !selectedCourse.theme?.accent)
  );
  const contrastOnWhite = useMemo(
    () => getContrastRatio(draftTheme.accent, '#FFFFFF'),
    [draftTheme.accent]
  );
  const buttonTextColor = useMemo(
    () => (getContrastRatio(draftTheme.accent, '#FFFFFF') >= 3.2 ? '#FFFFFF' : '#111827'),
    [draftTheme.accent]
  );
  const activePresetName = useMemo(() => getPresetName(draftTheme.accent), [draftTheme.accent]);

  const handleSelectAccent = (hex: string) => {
    const normalized = normalizeHexColor(hex);
    if (!normalized) return;
    setDraftAccent(normalized);
    setHexInput(normalized);
  };

  const handleHexInputChange = (value: string) => {
    setHexInput(value);
    const normalized = normalizeHexColor(value);
    if (normalized) {
      setDraftAccent(normalized);
    }
  };

  const handleHexInputBlur = () => {
    const normalized = normalizeHexColor(hexInput);
    if (normalized) {
      setHexInput(normalized);
      setDraftAccent(normalized);
    } else {
      setHexInput(draftTheme.accent);
    }
  };

  const handleSaveTheme = async () => {
    if (!selectedCourse || !user?.email || !user?.uid) return;
    const normalized = normalizeHexColor(hexInput) ?? draftTheme.accent;
    setSaving(true);
    try {
      const { theme, nextVersion } = await updateExamCourseTheme(
        selectedCourse.courseId,
        normalized,
        user.email,
        user.uid
      );
      onCoursesChange(
        courses.map((c) =>
          c.courseId === selectedCourse.courseId
            ? { ...c, theme, updatedBy: user.email ?? undefined }
            : c
        )
      );
      onCatalogVersionBumped(nextVersion);
      setDraftAccent(theme.accent);
      setHexInput(theme.accent);
      showToast('Course theme saved', 'success', `${selectedCourse.title} · ${theme.accent}`);
    } catch (err) {
      showToast('Failed to save theme', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleResetToDefault = () => {
    setDraftAccent(DEFAULT_COURSE_THEME.accent);
    setHexInput(DEFAULT_COURSE_THEME.accent);
  };

  const handleInitializeDefaults = async () => {
    if (!user?.email || !user?.uid || missingThemeCount === 0) return;
    setInitializingDefaults(true);
    try {
      const { updatedCount, nextVersion } = await initializeDefaultExamCourseThemes(
        courses,
        user.email,
        user.uid
      );
      onCoursesChange(
        courses.map((c) =>
          c.theme?.accent
            ? c
            : { ...c, theme: { ...DEFAULT_COURSE_THEME }, updatedBy: user.email ?? undefined }
        )
      );
      if (nextVersion !== null) {
        onCatalogVersionBumped(nextVersion);
      }
      showToast(
        'Default themes initialized',
        'success',
        `${updatedCount} course(s) updated with ${DEFAULT_COURSE_THEME.accent}`
      );
    } catch (err) {
      showToast(
        'Initialization failed',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setInitializingDefaults(false);
    }
  };

  return (
    <div
      style={{ fontFamily: "'Inter', 'Kalpurush', ui-sans-serif, system-ui, sans-serif" }}
      className="-m-3.5 min-h-[calc(100vh-3.5rem)] bg-[#F6F7F9] p-4 text-[#111827] sm:p-6 md:-m-5 dark:bg-[#0B0E14] dark:text-slate-100"
    >
      <div className="mx-auto max-w-[1200px] space-y-5">
        {/* Page Header */}
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-[#111827] dark:text-slate-100">
              Course Themes
            </h2>
            <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
              Assign a single accent color per exam course. The mobile app derives soft tint surfaces automatically.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs text-[#6B7280] tabular-nums dark:text-slate-400">
              {courses.length} courses
              <span aria-hidden="true" className="mx-1.5 text-[#9CA3AF]">
                ·
              </span>
              {customizedCount} customized
            </span>

            {missingThemeCount > 0 && (
              <button
                type="button"
                disabled={initializingDefaults}
                onClick={handleInitializeDefaults}
                className="inline-flex h-9 items-center justify-center rounded-[10px] border border-[#EEF0F3] bg-white px-3.5 text-xs font-medium text-[#111827] shadow-[0_1px_2px_rgba(17,24,39,0.04)] transition-colors hover:bg-[#F6F7F9] disabled:opacity-50 whitespace-nowrap dark:border-slate-800 dark:bg-[#11141B] dark:text-slate-100 dark:hover:bg-slate-800"
              >
                {initializingDefaults
                  ? 'Initializing...'
                  : `Sync ${missingThemeCount} default${missingThemeCount > 1 ? 's' : ''}`}
              </button>
            )}

            {onOpenExamsView && (
              <button
                type="button"
                onClick={onOpenExamsView}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#EEF0F3] bg-white px-3.5 text-xs font-medium text-[#111827] shadow-[0_1px_2px_rgba(17,24,39,0.04)] transition-colors hover:bg-[#F6F7F9] whitespace-nowrap dark:border-slate-800 dark:bg-[#11141B] dark:text-slate-100 dark:hover:bg-slate-800"
              >
                <span>Exam Courses</span>
                <ExternalLink className="h-3.5 w-3.5 text-[#6B7280]" />
              </button>
            )}
          </div>
        </div>

        {/* Loading / Empty / Main Split */}
        {loading ? (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="h-[420px] animate-pulse rounded-[16px] bg-white shadow-[0_1px_3px_rgba(17,24,39,0.05),0_1px_2px_rgba(17,24,39,0.03)] lg:col-span-7 dark:bg-[#11141B]" />
            <div className="h-[420px] animate-pulse rounded-[16px] bg-white shadow-[0_1px_3px_rgba(17,24,39,0.05),0_1px_2px_rgba(17,24,39,0.03)] lg:col-span-5 dark:bg-[#11141B]" />
          </div>
        ) : courses.length === 0 ? (
          <div className="rounded-[16px] bg-white p-10 text-center shadow-[0_1px_3px_rgba(17,24,39,0.05),0_1px_2px_rgba(17,24,39,0.03)] dark:bg-[#11141B]">
            <p className="text-sm font-medium text-[#111827] dark:text-slate-100">
              No exam courses available
            </p>
            <p className="mt-1 text-xs text-[#6B7280] dark:text-slate-400">
              Create or import an exam course first to assign a theme accent color.
            </p>
            {onOpenExamsView && (
              <button
                type="button"
                onClick={onOpenExamsView}
                className="mt-4 inline-flex h-9 items-center justify-center rounded-[10px] bg-[#111827] px-4 text-xs font-medium text-white transition-colors hover:bg-[#1F2937] dark:bg-slate-100 dark:text-[#111827] dark:hover:bg-white"
              >
                Go to Exams
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
            {/* Left Column: Course List */}
            <div className="overflow-hidden rounded-[16px] bg-white shadow-[0_1px_3px_rgba(17,24,39,0.05),0_1px_2px_rgba(17,24,39,0.03)] lg:col-span-7 dark:border dark:border-slate-800 dark:bg-[#11141B]">
              {/* Search & Segmented Filter Toolbar */}
              <div className="flex flex-col gap-3 border-b border-[#EEF0F3] p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                <div className="relative flex-1 sm:max-w-xs">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search courses..."
                    className="h-9 w-full rounded-[10px] border border-[#EEF0F3] bg-[#F6F7F9] pl-8.5 pr-3 text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-slate-500"
                  />
                </div>

                <div className="inline-flex items-center gap-0.5 rounded-[10px] bg-[#F6F7F9] p-1 dark:bg-slate-900">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'published', label: 'Active' },
                      { id: 'customized', label: 'Custom' },
                      { id: 'default', label: 'Default' },
                    ] as const
                  ).map((item) => {
                    const active = filter === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setFilter(item.id)}
                        className={`h-7 rounded-[7px] px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white text-[#111827] shadow-[0_1px_2px_rgba(17,24,39,0.06)] dark:bg-slate-800 dark:text-slate-100'
                            : 'text-[#6B7280] hover:text-[#111827] dark:text-slate-400 dark:hover:text-slate-200'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Course Rows */}
              {filteredCourses.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <p className="text-sm font-medium text-[#111827] dark:text-slate-100">
                    No matching courses
                  </p>
                  <p className="mt-1 text-xs text-[#6B7280] dark:text-slate-400">
                    Adjust your search or filter to view exam courses.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[#EEF0F3] dark:divide-slate-800">
                  {filteredCourses.map((course) => {
                    const isSelected = course.courseId === selectedCourseId;
                    const resolved = resolveCourseTheme(course.theme);
                    const examCount = examCountByCourse.get(course.courseId) ?? course.examCount ?? 0;
                    const hasExplicitTheme = Boolean(course.theme?.accent);

                    return (
                      <button
                        key={course.courseId}
                        type="button"
                        onClick={() => setSelectedCourseId(course.courseId)}
                        className={`flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left transition-colors ${
                          isSelected
                            ? 'bg-[#F6F7F9]/90 dark:bg-slate-900/70'
                            : 'bg-white hover:bg-[#F6F7F9]/55 dark:bg-[#11141B] dark:hover:bg-slate-900/40'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3.5">
                          <span
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px]"
                            style={{
                              backgroundColor: resolved.tint,
                              color: resolved.accent,
                            }}
                          >
                            <BookOpen className="h-4 w-4" />
                          </span>

                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-[#111827] dark:text-slate-100">
                              {course.title}
                            </p>
                            <p className="mt-0.5 truncate text-xs text-[#6B7280] tabular-nums dark:text-slate-400">
                              <span>{course.courseId}</span>
                              <span aria-hidden="true" className="mx-1.5 text-[#9CA3AF]">
                                ·
                              </span>
                              <span>{examCount} exams</span>
                              {!course.isPublished && (
                                <>
                                  <span aria-hidden="true" className="mx-1.5 text-[#9CA3AF]">
                                    ·
                                  </span>
                                  <span className="text-[#9CA3AF]">Inactive</span>
                                </>
                              )}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2.5">
                          <span className="hidden font-mono text-xs text-[#6B7280] tabular-nums sm:inline dark:text-slate-400">
                            {resolved.accent}
                          </span>
                          <span
                            className="h-3.5 w-3.5 rounded-full ring-1 ring-black/10"
                            style={{ backgroundColor: resolved.accent }}
                            aria-hidden="true"
                          />
                          {!hasExplicitTheme && (
                            <span className="text-[11px] text-[#9CA3AF] dark:text-slate-500">
                              Default
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Column: Theme Editor & Mobile Preview */}
            {selectedCourse && (
              <div className="overflow-hidden rounded-[16px] bg-white shadow-[0_1px_3px_rgba(17,24,39,0.05),0_1px_2px_rgba(17,24,39,0.03)] lg:sticky lg:top-18 lg:col-span-5 dark:border dark:border-slate-800 dark:bg-[#11141B]">
                {/* Editor Header */}
                <div className="border-b border-[#EEF0F3] p-5 dark:border-slate-800">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#9CA3AF]">Selected Course</p>
                      <h3 className="mt-1 truncate text-base font-semibold text-[#111827] dark:text-slate-100">
                        {selectedCourse.title}
                      </h3>
                      <p className="mt-0.5 truncate text-xs text-[#6B7280] tabular-nums dark:text-slate-400">
                        {selectedCourse.courseId}
                        <span aria-hidden="true" className="mx-1.5 text-[#9CA3AF]">
                          ·
                        </span>
                        {examCountByCourse.get(selectedCourse.courseId) ??
                          selectedCourse.examCount ??
                          0}{' '}
                        exams
                      </p>
                    </div>
                    <span
                      className="h-9 w-9 shrink-0 rounded-[12px] ring-1 ring-black/5"
                      style={{ backgroundColor: draftTheme.accent }}
                      aria-hidden="true"
                    />
                  </div>
                </div>

                {/* Single Accent Color Picker */}
                <div className="space-y-4 border-b border-[#EEF0F3] p-5 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#111827] dark:text-slate-200">
                      Accent Color
                    </span>
                    <span className="text-xs text-[#6B7280] dark:text-slate-400">
                      {activePresetName ?? 'Custom color'}
                    </span>
                  </div>

                  {/* Curated Swatches */}
                  <div className="grid grid-cols-5 gap-3 sm:grid-cols-10 lg:grid-cols-5">
                    {COURSE_THEME_PRESETS.map((preset) => {
                      const selected = draftTheme.accent === preset.accent;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleSelectAccent(preset.accent)}
                          aria-label={`Select ${preset.name} (${preset.accent})`}
                          aria-pressed={selected}
                          data-tip={`${preset.name} · ${preset.accent}`}
                          className="group flex h-9 w-9 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111827]"
                          style={{
                            backgroundColor: preset.accent,
                            boxShadow: selected
                              ? `0 0 0 2px #FFFFFF, 0 0 0 4px ${preset.accent}`
                              : 'inset 0 0 0 1px rgba(17,24,39,0.12)',
                          }}
                        >
                          {selected && <Check className="h-3.5 w-3.5 text-white" />}
                        </button>
                      );
                    })}
                  </div>

                  {/* Custom Hex Input & Derived Tint */}
                  <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="course-theme-hex"
                        className="block text-[11px] font-medium text-[#6B7280] dark:text-slate-400"
                      >
                        Accent Hex
                      </label>
                      <div className="mt-1.5 flex h-9 items-center gap-2 rounded-[10px] border border-[#EEF0F3] bg-[#F6F7F9] px-2.5 focus-within:border-[#111827] focus-within:bg-white dark:border-slate-800 dark:bg-slate-900">
                        <input
                          type="color"
                          value={draftTheme.accent}
                          onChange={(e) => handleSelectAccent(e.target.value)}
                          aria-label="Pick custom accent color"
                          className="h-5 w-5 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                        />
                        <input
                          id="course-theme-hex"
                          type="text"
                          value={hexInput}
                          onChange={(e) => handleHexInputChange(e.target.value)}
                          onBlur={handleHexInputBlur}
                          maxLength={7}
                          placeholder="#4F46E5"
                          className="w-full bg-transparent font-mono text-xs uppercase text-[#111827] focus:outline-none dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <div>
                      <span className="block text-[11px] font-medium text-[#6B7280] dark:text-slate-400">
                        Derived Soft Tint
                      </span>
                      <div className="mt-1.5 flex h-9 items-center justify-between gap-2 rounded-[10px] border border-[#EEF0F3] bg-[#F6F7F9] px-2.5 dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-4 w-4 shrink-0 rounded-full ring-1 ring-black/10"
                            style={{ backgroundColor: draftTheme.tint }}
                            aria-hidden="true"
                          />
                          <span className="font-mono text-xs uppercase text-[#111827] dark:text-slate-100">
                            {draftTheme.tint}
                          </span>
                        </div>
                        <span className="text-[11px] text-[#9CA3AF]">Auto</span>
                      </div>
                    </div>
                  </div>

                  {contrastOnWhite < 3 && (
                    <p className="text-xs text-[#6B7280] dark:text-slate-400">
                      This color is light on white surfaces. A deeper shade improves legibility in the mobile app.
                    </p>
                  )}
                </div>

                {/* Live Mobile Surface Preview (No gradients, pure flat tint + single accent) */}
                <div className="space-y-2.5 border-b border-[#EEF0F3] p-5 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#6B7280] dark:text-slate-400">
                      Mobile App Preview
                    </span>
                    <span className="font-mono text-[11px] text-[#9CA3AF]">
                      course.theme.accent
                    </span>
                  </div>

                  <div className="rounded-[14px] border border-[#EEF0F3] bg-[#F6F7F9] p-3.5 dark:border-slate-800 dark:bg-slate-950/70">
                    <div className="rounded-[12px] bg-white p-3.5 shadow-[0_1px_2px_rgba(17,24,39,0.04)] dark:bg-[#11141B]">
                      <div
                        className="flex items-center justify-between gap-3 rounded-[10px] p-3"
                        style={{ backgroundColor: draftTheme.tint }}
                      >
                        <div className="min-w-0">
                          <p
                            className="text-[11px] font-medium"
                            style={{ color: draftTheme.accent }}
                          >
                            Exam Course
                          </p>
                          <p className="mt-0.5 truncate text-sm font-semibold text-[#111827] dark:text-slate-100">
                            {selectedCourse.title}
                          </p>
                        </div>
                        <span
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px]"
                          style={{
                            backgroundColor: draftTheme.accent,
                            color: buttonTextColor,
                          }}
                        >
                          <BookOpen className="h-4 w-4" />
                        </span>
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-3">
                        <span className="text-xs text-[#6B7280] tabular-nums dark:text-slate-400">
                          {examCountByCourse.get(selectedCourse.courseId) ??
                            selectedCourse.examCount ??
                            0}{' '}
                          exams
                          <span aria-hidden="true" className="mx-1.5 text-[#9CA3AF]">
                            ·
                          </span>
                          {selectedCourse.subtitle || 'Ready in app'}
                        </span>
                        <span
                          className="inline-flex h-7 shrink-0 items-center rounded-[8px] px-3 text-[11px] font-medium"
                          style={{
                            backgroundColor: draftTheme.accent,
                            color: buttonTextColor,
                          }}
                        >
                          Open
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Save / Reset Footer */}
                <div className="flex items-center justify-between gap-3 p-5">
                  <span className="text-xs text-[#9CA3AF] tabular-nums">
                    {hasUnsavedChanges ? 'Unsaved change' : 'Synced'}
                  </span>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={saving || draftTheme.accent === DEFAULT_COURSE_THEME.accent}
                      onClick={handleResetToDefault}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#EEF0F3] bg-white px-3.5 text-xs font-medium text-[#111827] transition-colors hover:bg-[#F6F7F9] disabled:opacity-45 whitespace-nowrap dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-[#6B7280]" />
                      <span>Reset</span>
                    </button>
                    <button
                      type="button"
                      disabled={saving || !hasUnsavedChanges}
                      onClick={handleSaveTheme}
                      className="inline-flex h-9 items-center justify-center rounded-[10px] bg-[#111827] px-4 text-xs font-medium text-white transition-colors hover:bg-[#1F2937] disabled:opacity-45 whitespace-nowrap dark:bg-slate-100 dark:text-[#111827] dark:hover:bg-white"
                    >
                      {saving ? 'Saving...' : 'Save Theme'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
