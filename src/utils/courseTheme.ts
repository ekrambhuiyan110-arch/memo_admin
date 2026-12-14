import type { CourseTheme } from '../types/memorizer';

export interface CourseThemePreset {
  id: string;
  name: string;
  accent: string;
  tint: string;
}

export const COURSE_THEME_PRESETS: readonly CourseThemePreset[] = [
  { id: 'indigo', name: 'Indigo', accent: '#4F46E5', tint: '#EEF0FF' },
  { id: 'blue', name: 'Cobalt Blue', accent: '#2563EB', tint: '#EFF6FF' },
  { id: 'sky', name: 'Ocean Sky', accent: '#0284C7', tint: '#F0F9FF' },
  { id: 'teal', name: 'Teal', accent: '#0D9488', tint: '#F0FDFA' },
  { id: 'emerald', name: 'Emerald', accent: '#059669', tint: '#ECFDF5' },
  { id: 'amber', name: 'Warm Amber', accent: '#D97706', tint: '#FFFBEB' },
  { id: 'orange', name: 'Terracotta', accent: '#EA580C', tint: '#FFF7ED' },
  { id: 'rose', name: 'Rose', accent: '#E11D48', tint: '#FFF1F2' },
  { id: 'violet', name: 'Violet', accent: '#7C3AED', tint: '#F5F3FF' },
  { id: 'slate', name: 'Graphite', accent: '#334155', tint: '#F1F5F9' },
] as const;

export const DEFAULT_COURSE_THEME: CourseTheme = {
  accent: '#4F46E5',
  tint: '#EEF0FF',
};

/**
 * Normalizes a 3-digit or 6-digit hex color string into uppercase `#RRGGBB`.
 * Returns null if the input is not a valid hex color.
 */
export function normalizeHexColor(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const expanded = cleaned
      .split('')
      .map((ch) => ch + ch)
      .join('');
    return `#${expanded.toUpperCase()}`;
  }
  return null;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const norm = normalizeHexColor(hex);
  if (!norm) return null;
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

/**
 * Computes a calm soft tint surface (~9% accent over #FFFFFF) matching preset surfaces.
 */
export function deriveTintFromAccent(accentHex: string): string {
  const norm = normalizeHexColor(accentHex);
  if (!norm) return DEFAULT_COURSE_THEME.tint;

  const preset = COURSE_THEME_PRESETS.find((p) => p.accent === norm);
  if (preset) return preset.tint;

  const rgb = hexToRgb(norm);
  if (!rgb) return DEFAULT_COURSE_THEME.tint;

  const mixWeight = 0.085;
  return rgbToHex(
    255 * (1 - mixWeight) + rgb.r * mixWeight,
    255 * (1 - mixWeight) + rgb.g * mixWeight,
    255 * (1 - mixWeight) + rgb.b * mixWeight
  );
}

export function buildCourseTheme(accentHex: string): CourseTheme {
  const accent = normalizeHexColor(accentHex) ?? DEFAULT_COURSE_THEME.accent;
  const tint = deriveTintFromAccent(accent);
  return { accent, tint };
}

export function parseStoredCourseTheme(raw: unknown): CourseTheme | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const accent = normalizeHexColor(typeof obj.accent === 'string' ? obj.accent : null);
  if (!accent) return undefined;
  const explicitTint = normalizeHexColor(typeof obj.tint === 'string' ? obj.tint : null);
  return {
    accent,
    tint: explicitTint ?? deriveTintFromAccent(accent),
  };
}

export function resolveCourseTheme(theme?: CourseTheme | null): CourseTheme {
  if (!theme) return DEFAULT_COURSE_THEME;
  const accent = normalizeHexColor(theme.accent) ?? DEFAULT_COURSE_THEME.accent;
  const tint = normalizeHexColor(theme.tint) ?? deriveTintFromAccent(accent);
  return { accent, tint };
}

function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b);
}

export function getContrastRatio(hexA: string, hexB = '#FFFFFF'): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function getPresetName(accentHex: string): string | null {
  const norm = normalizeHexColor(accentHex);
  if (!norm) return null;
  return COURSE_THEME_PRESETS.find((p) => p.accent === norm)?.name ?? null;
}
