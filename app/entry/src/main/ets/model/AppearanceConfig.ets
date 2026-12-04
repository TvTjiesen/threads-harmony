export type ThemeMode = 'system' | 'light' | 'dark';
export type ThemeAccent = 'ink' | 'teal' | 'crimson' | 'slate';
export type MotionStyle = 'fluid' | 'gentle' | 'crisp';

export const THEME_MODE_KEY = 'theme_mode';
export const THEME_ACCENT_KEY = 'theme_accent';
export const MOTION_STYLE_KEY = 'motion_style';

export interface ThemeModeOption {
  id: ThemeMode;
  label: string;
}

export interface AccentPalette {
  id: ThemeAccent;
  label: string;
  description: string;
}

export interface MotionPreset {
  id: MotionStyle;
  label: string;
  description: string;
  durationMs: number;
  pageAnimated: boolean;
  bounceEnabled: boolean;
}

export const THEME_MODE_OPTIONS: ThemeModeOption[] = [
  { id: 'system', label: '跟随系统' },
  { id: 'light', label: '浅色' },
  { id: 'dark', label: '深色' }
];

export const ACCENT_PALETTES: AccentPalette[] = [
  { id: 'ink', label: '暖墨纸感', description: '沉稳克制的暖纸与墨色' },
  { id: 'teal', label: '松青温纸', description: '温润纸底与松青强调色' },
  { id: 'crimson', label: '绯红经典', description: '经典绯红高亮与清晰层次' },
  { id: 'slate', label: '雾蓝清境', description: '清朗雾蓝与冷静阅读氛围' }
];

export const MOTION_PRESETS: MotionPreset[] = [
  { id: 'fluid', label: '灵动自然', description: '自然弹性与连贯页面转场', durationMs: 320,
    pageAnimated: true, bounceEnabled: true },
  { id: 'gentle', label: '柔和舒缓', description: '从容舒缓的过渡节奏与轻柔反馈', durationMs: 440,
    pageAnimated: true, bounceEnabled: true },
  { id: 'crisp', label: '干脆利落', description: '干脆利落的直达响应，无多余回弹', durationMs: 220,
    pageAnimated: true, bounceEnabled: false }
];

export function normalizeThemeMode(raw: Object | string | undefined): ThemeMode {
  if (raw === 'light') { return 'light'; }
  if (raw === 'dark') { return 'dark'; }
  return 'system';
}

export function normalizeThemeAccent(raw: Object | string | undefined): ThemeAccent {
  if (raw === 'teal') { return 'teal'; }
  if (raw === 'crimson') { return 'crimson'; }
  if (raw === 'slate') { return 'slate'; }
  return 'ink';
}

export function normalizeMotionStyle(raw: Object | string | undefined): MotionStyle {
  if (raw === 'gentle') { return 'gentle'; }
  if (raw === 'crisp') { return 'crisp'; }
  return 'fluid';
}

export function accentPaletteOf(accent: ThemeAccent): AccentPalette {
  const palette = ACCENT_PALETTES.find((item: AccentPalette): boolean => item.id === accent);
  return palette ?? ACCENT_PALETTES[0];
}

export function motionPresetOf(style: MotionStyle): MotionPreset {
  const preset = MOTION_PRESETS.find((item: MotionPreset): boolean => item.id === style);
  return preset ?? MOTION_PRESETS[0];
}

export function accentColorResource(accent: ThemeAccent): Resource {
  if (accent === 'teal') { return $r('app.color.theme_accent_teal'); }
  if (accent === 'crimson') { return $r('app.color.theme_accent_crimson'); }
  if (accent === 'slate') { return $r('app.color.theme_accent_slate'); }
  return $r('app.color.theme_accent_ink');
}

export function onAccentColorResource(accent: ThemeAccent): Resource {
  if (accent === 'teal') { return $r('app.color.theme_on_accent_teal'); }
  if (accent === 'crimson') { return $r('app.color.theme_on_accent_crimson'); }
  if (accent === 'slate') { return $r('app.color.theme_on_accent_slate'); }
  return $r('app.color.theme_on_accent_ink');
}
