import { useSyncExternalStore } from 'react';
import type { ITheme } from '@xterm/xterm';
import type { CommandShell } from '../shared/types';

/** How every terminal of this device looks. Programs in it notice nothing but a changed number of columns. */
export interface TerminalLook {
  /** In CSS pixels. */
  size: number;
  /** A font of this device, or empty for the usual one. */
  font: string;
  cursor: 'bar' | 'block' | 'underline';
  blink: boolean;
  /** Lines that stay reachable above the screen. */
  scrollback: number;
  colors: 'dark' | 'light' | 'app';
  /** Offered first when a command terminal is started. */
  shell: CommandShell;
}

export const TERMINAL_SIZES = [10, 11, 12, 13, 14, 15, 16, 18, 20, 24] as const;
export const TERMINAL_LINES = [1_000, 5_000, 20_000, 50_000] as const;
export const defaultTerminalLook: Readonly<TerminalLook> = Object.freeze({
  size: 13, font: '', cursor: 'block', blink: true, scrollback: 5_000, colors: 'dark', shell: 'powershell',
});
const allowed: { [K in Exclude<keyof TerminalLook, 'font'>]: readonly TerminalLook[K][] } = {
  size: TERMINAL_SIZES, cursor: ['bar', 'block', 'underline'], blink: [true, false], scrollback: TERMINAL_LINES,
  colors: ['dark', 'light', 'app'], shell: ['powershell', 'cmd'],
};

const KEY = 'branchloom:terminal-look';
/** A family name goes into CSS, so it must not be able to end the value. */
const FONT = /^[\p{L}\p{N} ._-]{1,60}$/u;

function read(): TerminalLook {
  let saved: Record<string, unknown> = {};
  try { saved = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { /* Start with the defaults. */ }
  const known = Object.entries(allowed).map(([key, values]) =>
    [key, (values as readonly unknown[]).includes(saved[key]) ? saved[key] : defaultTerminalLook[key as keyof TerminalLook]]);
  return { ...Object.fromEntries(known), font: typeof saved.font === 'string' && FONT.test(saved.font) ? saved.font : '' } as TerminalLook;
}

const watchers = new Set<() => void>();
let current: TerminalLook = typeof window === 'undefined' ? defaultTerminalLook : read();
export const terminalLook = (): TerminalLook => current;
const watch = (notify: () => void) => { watchers.add(notify); return () => { watchers.delete(notify); }; };
export const useTerminalLook = (): TerminalLook => useSyncExternalStore(watch, terminalLook, terminalLook);

export const isDefaultTerminalLook = (look: TerminalLook): boolean =>
  (Object.keys(defaultTerminalLook) as (keyof TerminalLook)[]).every(key => look[key] === defaultTerminalLook[key]);

export function setTerminalLook(change: Partial<TerminalLook>): void {
  current = { ...current, ...change };
  try {
    if (isDefaultTerminalLook(current)) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(current));
  } catch { /* The choice applies until the app closes. */ }
  watchers.forEach(notify => notify());
}

const usual = "'Cascadia Code', Consolas, monospace";
export const terminalFont = ({ font }: Pick<TerminalLook, 'font'>): string => font ? `'${font}', ${usual}` : usual;

const dark = { background: '#1b1d1a', foreground: '#f0efe7', cursor: '#d2a574', selectionBackground: '#67543d' };
const light = { background: '#fbfaf6', foreground: '#23261f', cursor: '#8a5a26', selectionBackground: '#e3d2ba' };

/** Programs choose their colours for a dark console. On light paper the terminal darkens those that would be hard to read. */
export function terminalColors(colors: TerminalLook['colors'], app: 'light' | 'dark'): { theme: ITheme & typeof dark; minimumContrastRatio: number } {
  return (colors === 'app' ? app : colors) === 'light' ? { theme: light, minimumContrastRatio: 4.5 } : { theme: dark, minimumContrastRatio: 1 };
}

const monospaced = ['Cascadia Code', 'Cascadia Mono', 'Consolas', 'Courier New', 'DejaVu Sans Mono', 'Fira Code', 'Hack', 'IBM Plex Mono',
  'JetBrains Mono', 'Liberation Mono', 'Lucida Console', 'Menlo', 'Monaco', 'SF Mono', 'Source Code Pro', 'Ubuntu Mono'];
let found: string[] | undefined;

/** Common fonts for code that this device really has. A missing one is drawn exactly like the font behind it. */
export function installedTerminalFonts(): string[] {
  if (found) return found;
  const pen = window.CanvasRenderingContext2D && document.createElement('canvas').getContext('2d');
  if (!pen) return [];
  const width = (font: string) => { pen.font = `72px ${font}`; return pen.measureText('mmmMMMiiiWW01{}').width; };
  const plain = { serif: width('serif'), 'sans-serif': width('sans-serif') };
  return found = monospaced.filter(name => Object.entries(plain).every(([base, usualWidth]) => width(`'${name}', ${base}`) !== usualWidth));
}
