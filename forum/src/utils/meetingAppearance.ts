export type MeetingThemeMode = 'dark' | 'light';

export type MeetingWaveColorId =
  | 'blue'
  | 'indigo'
  | 'teal'
  | 'emerald'
  | 'rose'
  | 'amber';

export interface MeetingWavePalette {
  id: MeetingWaveColorId;
  label: string;
  swatch: string;
  primary: string;
  secondary: string;
  tertiary: string;
  highlight: string;
}

export const MEETING_WAVE_PALETTES: MeetingWavePalette[] = [
  {
    id: 'blue',
    label: 'Gemini Blue',
    swatch: '#4285F4',
    primary: 'rgba(66, 133, 244, 0.34)',
    secondary: 'rgba(96, 165, 250, 0.30)',
    tertiary: 'rgba(129, 140, 248, 0.24)',
    highlight: 'rgba(56, 189, 248, 0.22)',
  },
  {
    id: 'indigo',
    label: 'Soft Indigo',
    swatch: '#6366F1',
    primary: 'rgba(99, 102, 241, 0.32)',
    secondary: 'rgba(139, 92, 246, 0.28)',
    tertiary: 'rgba(96, 165, 250, 0.24)',
    highlight: 'rgba(167, 139, 250, 0.22)',
  },
  {
    id: 'teal',
    label: 'Ocean Teal',
    swatch: '#0D9488',
    primary: 'rgba(13, 148, 136, 0.30)',
    secondary: 'rgba(45, 212, 191, 0.26)',
    tertiary: 'rgba(56, 189, 248, 0.24)',
    highlight: 'rgba(94, 234, 212, 0.20)',
  },
  {
    id: 'emerald',
    label: 'Sage Emerald',
    swatch: '#059669',
    primary: 'rgba(5, 150, 105, 0.28)',
    secondary: 'rgba(52, 211, 153, 0.25)',
    tertiary: 'rgba(20, 184, 166, 0.22)',
    highlight: 'rgba(110, 231, 183, 0.20)',
  },
  {
    id: 'rose',
    label: 'Warm Rose',
    swatch: '#E11D48',
    primary: 'rgba(225, 29, 72, 0.25)',
    secondary: 'rgba(251, 113, 133, 0.24)',
    tertiary: 'rgba(244, 114, 182, 0.22)',
    highlight: 'rgba(253, 164, 175, 0.20)',
  },
  {
    id: 'amber',
    label: 'Sunset Amber',
    swatch: '#D97706',
    primary: 'rgba(217, 119, 6, 0.25)',
    secondary: 'rgba(245, 158, 11, 0.24)',
    tertiary: 'rgba(251, 146, 60, 0.22)',
    highlight: 'rgba(252, 211, 77, 0.20)',
  },
];

export function isValidWaveColorId(val: unknown): val is MeetingWaveColorId {
  return (
    val === 'blue' ||
    val === 'indigo' ||
    val === 'teal' ||
    val === 'emerald' ||
    val === 'rose' ||
    val === 'amber'
  );
}

export function getWavePalette(colorId?: MeetingWaveColorId | null): MeetingWavePalette {
  return (
    MEETING_WAVE_PALETTES.find((p) => p.id === colorId) || MEETING_WAVE_PALETTES[0]
  );
}

export const MEETING_THEME_STORAGE_KEY = 'forum_meeting_theme_v1';
export const MEETING_WAVE_COLOR_STORAGE_KEY = 'forum_meeting_wave_color_v1';
export const MEETING_THEME_ROLLOUT_GUEST_KEY = 'forum_meeting_theme_rollout_guest_v1';
export const MEETING_THEME_HINT_BROWSER_KEY = 'forum_theme_hint_seen_browser_v1';

/**
 * Weighted random initial theme for first meeting rollout (Bright occurs more often than Dark).
 */
export function pickWeightedRandomMeetingTheme(): MeetingThemeMode {
  return Math.random() < 0.7 ? 'light' : 'dark';
}

export function getSavedMeetingTheme(): MeetingThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    const raw = localStorage.getItem(MEETING_THEME_STORAGE_KEY);
    if (raw === 'dark') return 'dark';
    if (raw === 'light') return 'light';
    return 'light';
  } catch {
    return 'light';
  }
}

export function saveMeetingTheme(next: MeetingThemeMode) {
  try {
    localStorage.setItem(MEETING_THEME_STORAGE_KEY, next);
  } catch {}
}

export function hasGuestThemeRolloutDone(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(MEETING_THEME_ROLLOUT_GUEST_KEY) === '1';
  } catch {
    return false;
  }
}

export function markGuestThemeRolloutDone(): void {
  try {
    localStorage.setItem(MEETING_THEME_ROLLOUT_GUEST_KEY, '1');
  } catch {}
}

export function hasBrowserSeenThemeHint(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(MEETING_THEME_HINT_BROWSER_KEY) === '1';
  } catch {
    return false;
  }
}

export function markBrowserSeenThemeHint(): void {
  try {
    localStorage.setItem(MEETING_THEME_HINT_BROWSER_KEY, '1');
  } catch {}
}

export function getSavedMeetingWaveColor(): MeetingWaveColorId {
  if (typeof window === 'undefined') return 'blue';
  try {
    const raw = localStorage.getItem(MEETING_WAVE_COLOR_STORAGE_KEY);
    return isValidWaveColorId(raw) ? raw : 'blue';
  } catch {
    return 'blue';
  }
}

export function saveMeetingWaveColor(next: MeetingWaveColorId) {
  try {
    localStorage.setItem(MEETING_WAVE_COLOR_STORAGE_KEY, next);
  } catch {}
}
