import { useSyncExternalStore } from 'react';

export const lightThemes = ['light', 'stone', 'mist'] as const;
export const darkThemes = ['dark', 'umber', 'slate', 'ink'] as const;
export const themes = [...lightThemes, ...darkThemes] as const;
export type LightTheme = typeof lightThemes[number];
export type DarkTheme = typeof darkThemes[number];
export type ThemePreference = LightTheme | DarkTheme;

/** The last light and the last dark design stay remembered, so switching leads back to them. */
export interface ThemeChoice {
  theme: ThemePreference;
  light: LightTheme;
  dark: DarkTheme;
  /** Shows the light or the dark design as the operating system does. */
  system: boolean;
}

// Preserve the pre-rename key so users keep their chosen appearance.
export const THEME_STORAGE_KEY = 'jarvis-studio:theme';
const CHOICE_STORAGE_KEY = 'branchloom:theme-choice';

type ThemeStorage = Pick<Storage, 'getItem' | 'setItem'>;
const isLight = (value: unknown): value is LightTheme => lightThemes.some(theme => theme === value);
const isDark = (value: unknown): value is DarkTheme => darkThemes.some(theme => theme === value);

export function readThemePreference(storage: Pick<ThemeStorage, 'getItem'> | null): ThemePreference {
  try {
    const saved = storage?.getItem(THEME_STORAGE_KEY);
    if (isLight(saved) || isDark(saved)) return saved;
  } catch {
    // Storage can be unavailable in restricted desktop/browser contexts.
  }
  return 'light';
}

export function writeThemePreference(storage: Pick<ThemeStorage, 'setItem'> | null, theme: ThemePreference): void {
  try {
    storage?.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // The current choice still applies for this session if storage is blocked.
  }
}

export function themeColorScheme(theme: ThemePreference): 'light' | 'dark' {
  return isDark(theme) ? 'dark' : 'light';
}

export function themeToggleLabel(theme: ThemePreference): string {
  return themeColorScheme(theme) === 'dark' ? 'Helles Design aktivieren' : 'Dunkles Design aktivieren';
}

function browserStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

function readChoice(): ThemeChoice {
  const storage = browserStorage();
  const theme = readThemePreference(storage);
  let saved: { light?: unknown; dark?: unknown; system?: unknown } | null | undefined;
  try { saved = JSON.parse(storage?.getItem(CHOICE_STORAGE_KEY) ?? 'null'); } catch { /* The single design still applies. */ }
  return withTheme({ theme, light: isLight(saved?.light) ? saved.light : 'light', dark: isDark(saved?.dark) ? saved.dark : 'dark',
    system: saved?.system === true }, theme);
}

function withTheme(choice: ThemeChoice, theme: ThemePreference): ThemeChoice {
  return { ...choice, theme, ...(isDark(theme) ? { dark: theme } : { light: theme }) };
}

const initial: ThemeChoice = { theme: 'light', light: 'light', dark: 'dark', system: false };
let choice: ThemeChoice | null = null;
const watchers = new Set<() => void>();
const systemScheme = () => typeof window === 'undefined' ? undefined : window.matchMedia?.('(prefers-color-scheme: dark)');

const current = () => choice ??= typeof window === 'undefined' ? initial : readChoice();
function shown(): ThemePreference {
  const { system, theme, light, dark } = current();
  return system ? systemScheme()?.matches ? dark : light : theme;
}

export function setThemeChoice(next: ThemeChoice) {
  choice = next;
  const storage = browserStorage();
  // An older version reads only this one design. It gets the one that is visible now.
  writeThemePreference(storage, shown());
  try { storage?.setItem(CHOICE_STORAGE_KEY, JSON.stringify({ light: next.light, dark: next.dark, system: next.system })); }
  catch { /* The choice applies until the app closes. */ }
  watchers.forEach(notify => notify());
}

const setTheme = (theme: ThemePreference) => setThemeChoice(withTheme(current(), theme));
export const followSystem = (system: boolean) => setThemeChoice({ ...withTheme(current(), shown()), system });
/** The quick switch is a decision for now, so it also stops following the system. */
function toggleTheme() {
  const { light, dark } = current();
  setThemeChoice({ ...withTheme(current(), isDark(shown()) ? light : dark), system: false });
}

function watch(notify: () => void) {
  const scheme = systemScheme();
  // The page of a card can have a window of its own. A design is stored for all windows of the app.
  const stored = ({ key }: StorageEvent) => { if (key === THEME_STORAGE_KEY || key === CHOICE_STORAGE_KEY) { choice = readChoice(); notify(); } };
  watchers.add(notify);
  scheme?.addEventListener?.('change', notify);
  window.addEventListener('storage', stored);
  return () => { watchers.delete(notify); scheme?.removeEventListener?.('change', notify); window.removeEventListener('storage', stored); };
}

export const useThemeChoice = () => useSyncExternalStore(watch, current, () => initial);
/** The visible design, how to choose one, and the quick switch between light and dark. */
export const useTheme = () => [useSyncExternalStore(watch, shown, () => initial.theme), setTheme, toggleTheme] as const;
