import type { AdminSection } from '../types/memorizer';

export interface SectionColorTokens {
  /** Soft pastel chip for section icon badges */
  iconChip: string;
  /** Vivid solid chip when item/section is active */
  iconChipActive: string;
  /** Sidebar active row surface & text */
  navActive: string;
  /** Mobile bottom nav active text */
  mobileActive: string;
  /** Primary solid CTA button for this section */
  solidBtn: string;
  /** Soft pastel secondary section button */
  softBtn: string;
  /** Subtle border hover highlight on KPI / quick cards */
  cardHover: string;
  /** Muted text/link accent */
  textAccent: string;
}

export const SECTION_THEME: Record<AdminSection, SectionColorTokens> = {
  overview: {
    iconChip:
      'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400',
    iconChipActive:
      'bg-blue-600 text-white shadow-xs dark:bg-blue-500',
    navActive:
      'bg-blue-50/90 text-blue-700 font-medium ring-1 ring-blue-200/70 dark:bg-blue-950/50 dark:text-blue-300 dark:ring-blue-800/50',
    mobileActive: 'text-blue-600 dark:text-blue-400',
    solidBtn:
      'bg-blue-600 text-white hover:bg-blue-700 shadow-xs focus-visible:outline-blue-600',
    softBtn:
      'border border-blue-200/80 bg-blue-50 text-blue-700 hover:bg-blue-100/80 dark:border-blue-800/60 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950/80',
    cardHover: 'hover:border-blue-300 dark:hover:border-blue-700/80',
    textAccent: 'text-blue-600 dark:text-blue-400',
  },
  courses_catalog: {
    iconChip:
      'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400',
    iconChipActive:
      'bg-indigo-600 text-white shadow-xs dark:bg-indigo-500',
    navActive:
      'bg-indigo-50/90 text-indigo-700 font-medium ring-1 ring-indigo-200/70 dark:bg-indigo-950/50 dark:text-indigo-300 dark:ring-indigo-800/50',
    mobileActive: 'text-indigo-600 dark:text-indigo-400',
    solidBtn:
      'bg-indigo-600 text-white hover:bg-indigo-700 shadow-xs focus-visible:outline-indigo-600',
    softBtn:
      'border border-indigo-200/80 bg-indigo-50 text-indigo-700 hover:bg-indigo-100/80 dark:border-indigo-800/60 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950/80',
    cardHover: 'hover:border-indigo-300 dark:hover:border-indigo-700/80',
    textAccent: 'text-indigo-600 dark:text-indigo-400',
  },
  exams: {
    iconChip:
      'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400',
    iconChipActive:
      'bg-emerald-600 text-white shadow-xs dark:bg-emerald-500',
    navActive:
      'bg-emerald-50/90 text-emerald-700 font-medium ring-1 ring-emerald-200/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-800/50',
    mobileActive: 'text-emerald-600 dark:text-emerald-400',
    solidBtn:
      'bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs focus-visible:outline-emerald-600',
    softBtn:
      'border border-emerald-200/80 bg-emerald-50 text-emerald-700 hover:bg-emerald-100/80 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950/80',
    cardHover: 'hover:border-emerald-300 dark:hover:border-emerald-700/80',
    textAccent: 'text-emerald-600 dark:text-emerald-400',
  },
  course_themes: {
    iconChip:
      'bg-slate-100 text-slate-700 dark:bg-slate-800/70 dark:text-slate-300',
    iconChipActive:
      'bg-slate-900 text-white shadow-xs dark:bg-slate-100 dark:text-slate-900',
    navActive:
      'bg-slate-100 text-slate-900 font-medium ring-1 ring-slate-200/80 dark:bg-slate-800/80 dark:text-slate-100 dark:ring-slate-700',
    mobileActive: 'text-slate-900 dark:text-slate-100',
    solidBtn:
      'bg-slate-900 text-white hover:bg-slate-800 shadow-xs focus-visible:outline-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white',
    softBtn:
      'border border-slate-200/80 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800',
    cardHover: 'hover:border-slate-300 dark:hover:border-slate-700',
    textAccent: 'text-slate-700 dark:text-slate-300',
  },
  users: {
    iconChip:
      'bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400',
    iconChipActive:
      'bg-sky-600 text-white shadow-xs dark:bg-sky-500',
    navActive:
      'bg-sky-50/90 text-sky-700 font-medium ring-1 ring-sky-200/70 dark:bg-sky-950/50 dark:text-sky-300 dark:ring-sky-800/50',
    mobileActive: 'text-sky-600 dark:text-sky-400',
    solidBtn:
      'bg-sky-600 text-white hover:bg-sky-700 shadow-xs focus-visible:outline-sky-600',
    softBtn:
      'border border-sky-200/80 bg-sky-50 text-sky-700 hover:bg-sky-100/80 dark:border-sky-800/60 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-950/80',
    cardHover: 'hover:border-sky-300 dark:hover:border-sky-700/80',
    textAccent: 'text-sky-600 dark:text-sky-400',
  },
  books_catalog: {
    iconChip:
      'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400',
    iconChipActive:
      'bg-amber-500 text-white shadow-xs dark:bg-amber-500',
    navActive:
      'bg-amber-50/90 text-amber-800 font-medium ring-1 ring-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-800/50',
    mobileActive: 'text-amber-600 dark:text-amber-400',
    solidBtn:
      'bg-amber-600 text-white hover:bg-amber-700 shadow-xs focus-visible:outline-amber-600',
    softBtn:
      'border border-amber-200/80 bg-amber-50 text-amber-800 hover:bg-amber-100/80 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-950/80',
    cardHover: 'hover:border-amber-300 dark:hover:border-amber-700/80',
    textAccent: 'text-amber-600 dark:text-amber-400',
  },
  posters_catalog: {
    iconChip:
      'bg-fuchsia-50 text-fuchsia-600 dark:bg-fuchsia-950/60 dark:text-fuchsia-400',
    iconChipActive:
      'bg-fuchsia-600 text-white shadow-xs dark:bg-fuchsia-500',
    navActive:
      'bg-fuchsia-50/90 text-fuchsia-700 font-medium ring-1 ring-fuchsia-200/70 dark:bg-fuchsia-950/50 dark:text-fuchsia-300 dark:ring-fuchsia-800/50',
    mobileActive: 'text-fuchsia-600 dark:text-fuchsia-400',
    solidBtn:
      'bg-fuchsia-600 text-white hover:bg-fuchsia-700 shadow-xs focus-visible:outline-fuchsia-600',
    softBtn:
      'border border-fuchsia-200/80 bg-fuchsia-50 text-fuchsia-700 hover:bg-fuchsia-100/80 dark:border-fuchsia-800/60 dark:bg-fuchsia-950/50 dark:text-fuchsia-300 dark:hover:bg-fuchsia-950/80',
    cardHover: 'hover:border-fuchsia-300 dark:hover:border-fuchsia-700/80',
    textAccent: 'text-fuchsia-600 dark:text-fuchsia-400',
  },
  qb_catalog: {
    iconChip:
      'bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400',
    iconChipActive:
      'bg-violet-600 text-white shadow-xs dark:bg-violet-500',
    navActive:
      'bg-violet-50/90 text-violet-700 font-medium ring-1 ring-violet-200/70 dark:bg-violet-950/50 dark:text-violet-300 dark:ring-violet-800/50',
    mobileActive: 'text-violet-600 dark:text-violet-400',
    solidBtn:
      'bg-violet-600 text-white hover:bg-violet-700 shadow-xs focus-visible:outline-violet-600',
    softBtn:
      'border border-violet-200/80 bg-violet-50 text-violet-700 hover:bg-violet-100/80 dark:border-violet-800/60 dark:bg-violet-950/50 dark:text-violet-300 dark:hover:bg-violet-950/80',
    cardHover: 'hover:border-violet-300 dark:hover:border-violet-700/80',
    textAccent: 'text-violet-600 dark:text-violet-400',
  },
  articles_catalog: {
    iconChip:
      'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400',
    iconChipActive:
      'bg-rose-600 text-white shadow-xs dark:bg-rose-500',
    navActive:
      'bg-rose-50/90 text-rose-700 font-medium ring-1 ring-rose-200/70 dark:bg-rose-950/50 dark:text-rose-300 dark:ring-rose-800/50',
    mobileActive: 'text-rose-600 dark:text-rose-400',
    solidBtn:
      'bg-rose-600 text-white hover:bg-rose-700 shadow-xs focus-visible:outline-rose-600',
    softBtn:
      'border border-rose-200/80 bg-rose-50 text-rose-700 hover:bg-rose-100/80 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-950/80',
    cardHover: 'hover:border-rose-300 dark:hover:border-rose-700/80',
    textAccent: 'text-rose-600 dark:text-rose-400',
  },
  packages: {
    iconChip:
      'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400',
    iconChipActive:
      'bg-blue-600 text-white shadow-xs dark:bg-blue-500',
    navActive:
      'bg-blue-50/90 text-blue-700 font-medium ring-1 ring-blue-200/70 dark:bg-blue-950/50 dark:text-blue-300 dark:ring-blue-800/50',
    mobileActive: 'text-blue-600 dark:text-blue-400',
    solidBtn:
      'bg-blue-600 text-white hover:bg-blue-700 shadow-xs focus-visible:outline-blue-600',
    softBtn:
      'border border-blue-200/80 bg-blue-50 text-blue-700 hover:bg-blue-100/80 dark:border-blue-800/60 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950/80',
    cardHover: 'hover:border-blue-300 dark:hover:border-blue-700/80',
    textAccent: 'text-blue-600 dark:text-blue-400',
  },
  leaderboards: {
    iconChip:
      'bg-orange-50 text-orange-600 dark:bg-orange-950/60 dark:text-orange-400',
    iconChipActive:
      'bg-orange-500 text-white shadow-xs dark:bg-orange-500',
    navActive:
      'bg-orange-50/90 text-orange-700 font-medium ring-1 ring-orange-200/70 dark:bg-orange-950/50 dark:text-orange-300 dark:ring-orange-800/50',
    mobileActive: 'text-orange-600 dark:text-orange-400',
    solidBtn:
      'bg-orange-600 text-white hover:bg-orange-700 shadow-xs focus-visible:outline-orange-600',
    softBtn:
      'border border-orange-200/80 bg-orange-50 text-orange-700 hover:bg-orange-100/80 dark:border-orange-800/60 dark:bg-orange-950/50 dark:text-orange-300 dark:hover:bg-orange-950/80',
    cardHover: 'hover:border-orange-300 dark:hover:border-orange-700/80',
    textAccent: 'text-orange-600 dark:text-orange-400',
  },
  templates: {
    iconChip:
      'bg-teal-50 text-teal-600 dark:bg-teal-950/60 dark:text-teal-400',
    iconChipActive:
      'bg-teal-600 text-white shadow-xs dark:bg-teal-500',
    navActive:
      'bg-teal-50/90 text-teal-700 font-medium ring-1 ring-teal-200/70 dark:bg-teal-950/50 dark:text-teal-300 dark:ring-teal-800/50',
    mobileActive: 'text-teal-600 dark:text-teal-400',
    solidBtn:
      'bg-teal-600 text-white hover:bg-teal-700 shadow-xs focus-visible:outline-teal-600',
    softBtn:
      'border border-teal-200/80 bg-teal-50 text-teal-700 hover:bg-teal-100/80 dark:border-teal-800/60 dark:bg-teal-950/50 dark:text-teal-300 dark:hover:bg-teal-950/80',
    cardHover: 'hover:border-teal-300 dark:hover:border-teal-700/80',
    textAccent: 'text-teal-600 dark:text-teal-400',
  },
  sources: {
    iconChip:
      'bg-cyan-50 text-cyan-600 dark:bg-cyan-950/60 dark:text-cyan-400',
    iconChipActive:
      'bg-cyan-600 text-white shadow-xs dark:bg-cyan-500',
    navActive:
      'bg-cyan-50/90 text-cyan-700 font-medium ring-1 ring-cyan-200/70 dark:bg-cyan-950/50 dark:text-cyan-300 dark:ring-cyan-800/50',
    mobileActive: 'text-cyan-600 dark:text-cyan-400',
    solidBtn:
      'bg-cyan-600 text-white hover:bg-cyan-700 shadow-xs focus-visible:outline-cyan-600',
    softBtn:
      'border border-cyan-200/80 bg-cyan-50 text-cyan-700 hover:bg-cyan-100/80 dark:border-cyan-800/60 dark:bg-cyan-950/50 dark:text-cyan-300 dark:hover:bg-cyan-950/80',
    cardHover: 'hover:border-cyan-300 dark:hover:border-cyan-700/80',
    textAccent: 'text-cyan-600 dark:text-cyan-400',
  },
  settings: {
    iconChip:
      'bg-slate-100 text-slate-600 dark:bg-slate-800/70 dark:text-slate-300',
    iconChipActive:
      'bg-slate-800 text-white shadow-xs dark:bg-slate-200 dark:text-slate-900',
    navActive:
      'bg-slate-100 text-slate-900 font-medium ring-1 ring-slate-200/80 dark:bg-slate-800/80 dark:text-slate-100 dark:ring-slate-700',
    mobileActive: 'text-slate-900 dark:text-slate-100',
    solidBtn:
      'bg-slate-800 text-white hover:bg-slate-900 shadow-xs dark:bg-blue-600 dark:hover:bg-blue-700',
    softBtn:
      'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700',
    cardHover: 'hover:border-slate-300 dark:hover:border-slate-700',
    textAccent: 'text-slate-700 dark:text-slate-300',
  },
};
