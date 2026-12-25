import { useSyncExternalStore } from 'react';
import { comboOf, isCombo, mouseCombo, type Combo, type KeyPress } from '../shared/shortcuts';
import type { View } from './project-views';

/** Where a shortcut listens. The same key may do different things in areas that never listen together. */
export type ShortcutArea = 'app' | 'board' | 'text' | 'terminal' | 'whiteboard';

export const shortcutViews = ['board', 'ideas', 'whiteboard', 'workflows', 'calendar', 'chat', 'team', 'decisions', 'memory', 'design',
  'agents', 'terminal', 'browser', 'settings'] as const satisfies readonly View[];
export type ShortcutId = 'search' | `open:${typeof shortcutViews[number]}` | 'moveCard' | 'send' | 'dictate' | 'linkNote' | 'leaveTerminal' | 'feedbackPhoto'
  | `wb:${'selectAll' | 'fit' | 'note' | 'text' | 'column' | 'list' | 'line' | 'connect' | 'undo' | 'redo' | 'full' | 'help'}`;

interface Shortcut {
  id: ShortcutId; area: ShortcutArea; keys: Combo[];
  /** Shown and respected, but not adjustable. */
  fixed?: true;
  /** Wins inside its own field, so another use of the same keys is no conflict. */
  local?: true;
  /** Without a key, nobody could reach what comes next. */
  required?: true;
  /** Works for as long as it is held down, so it may also be a mouse button. */
  hold?: true;
}
const whiteboard = (id: ShortcutId, ...keys: Combo[]): Shortcut => ({ id, area: 'whiteboard', keys });

/** Every new action starts without a key. An update must not give a known key a new meaning.
 * The photo has one because it only works while a feedback round runs, and a game leaves no other way to press a button. */
const table: Shortcut[] = [
  { id: 'search', area: 'app', keys: ['Mod+K'] },
  ...shortcutViews.map((view): Shortcut => ({ id: `open:${view}`, area: 'app', keys: [] })),
  { id: 'feedbackPhoto', area: 'app', keys: ['F4'] },
  { id: 'moveCard', area: 'board', keys: ['M'] },
  { id: 'send', area: 'text', keys: ['Mod+Enter'] },
  { id: 'dictate', area: 'text', keys: [], hold: true },
  { id: 'linkNote', area: 'text', keys: ['Mod+K'], fixed: true, local: true },
  { id: 'leaveTerminal', area: 'terminal', keys: ['F6'], required: true },
  whiteboard('wb:selectAll', 'Mod+A'), whiteboard('wb:fit', 'F'), whiteboard('wb:note', 'N'), whiteboard('wb:text', 'T'),
  whiteboard('wb:column', 'C'), whiteboard('wb:list', 'K'), whiteboard('wb:line', 'L'), whiteboard('wb:connect', 'V'),
  whiteboard('wb:undo', 'Mod+Z'), whiteboard('wb:redo', 'Mod+Shift+Z', 'Mod+Y'), whiteboard('wb:full'), whiteboard('wb:help', '?'),
];
const byId = new Map(table.map(entry => [entry.id, entry]));
export const shortcutIds = table.map(entry => entry.id);
export const shortcutArea = (id: ShortcutId) => byId.get(id)!.area;
export const shortcutDefaults = (id: ShortcutId): readonly Combo[] => byId.get(id)!.keys;
export const isFixed = (id: ShortcutId) => byId.get(id)!.fixed === true;
export const isRequired = (id: ShortcutId) => byId.get(id)!.required === true;
export const isHold = (id: ShortcutId) => byId.get(id)!.hold === true;

/** One key and one alternative. */
export const MAX_SHORTCUTS = 2;

/** Text editing, the window menu of Electron and Windows itself. */
const reserved = new Set(['Mod+C', 'Mod+V', 'Mod+Shift+V', 'Mod+Shift+C', 'Mod+X', 'Mod+A', 'Mod+Z', 'Mod+Shift+Z', 'Mod+Y', 'Mod+R', 'Mod+Shift+R',
  'Mod+Shift+I', 'Mod+W', 'Mod+Q', 'Mod+M', 'Mod+H', 'Mod+0', 'Mod+Plus', 'Mod+-', 'F10', 'F11', 'F12', 'Alt+F4', 'Alt+Space', 'Alt+Enter',
  'Alt+ArrowLeft', 'Alt+ArrowRight', 'Alt+F', 'Alt+E', 'Alt+V', 'Alt+W', 'Alt+H', 'Mod+ArrowLeft', 'Mod+ArrowRight', 'Mod+Shift+ArrowLeft',
  'Mod+Shift+ArrowRight', 'Mod+Home', 'Mod+End', 'Mod+Delete', 'Shift+Insert', 'Shift+Delete', 'Mod+Insert']);
/** The canvas holds no text, so these keys are free to act on boxes there. */
const onCanvas = new Set(['Mod+A', 'Mod+Z', 'Mod+Shift+Z', 'Mod+Y']);
const functionKey = /(?:^|\+)F\d+$/;
const navigationKey = /^(?:Shift\+)?(?:Enter|Space|Arrow\w+|Home|End|Page\w+)$/;

export type ShortcutProblem = { kind: 'taken'; combo: Combo; by: ShortcutId }
  | { kind: 'reserved' | 'modifier' | 'navigation' | 'canvas' | 'shell' | 'required'; combo: Combo };
type Saved = Partial<Record<ShortcutId, Combo[]>>;

function unsuitable({ area, hold }: Shortcut, combo: Combo): ShortcutProblem | null {
  if (combo.startsWith('Mouse')) return hold ? null : { kind: 'reserved', combo };
  if (reserved.has(combo) && !(area === 'whiteboard' && onCanvas.has(combo))) return { kind: 'reserved', combo };
  if (area === 'terminal') return functionKey.test(combo) || combo.startsWith('Mod+Shift+') ? null : { kind: 'shell', combo };
  if (area === 'board') return navigationKey.test(combo) ? { kind: 'navigation', combo } : null;
  if (area === 'whiteboard') return navigationKey.test(combo) || combo === 'Delete' ? { kind: 'canvas', combo } : null;
  return functionKey.test(combo) || /^(?:Mod|Alt)\+/.test(combo) ? null : { kind: 'modifier', combo };
}

/** App shortcuts also work on the board, on the whiteboard and while writing. A terminal keeps every key but its own. */
const together = (one: ShortcutArea, other: ShortcutArea) => one === other || (one === 'app' || other === 'app') && one !== 'terminal' && other !== 'terminal';

function takenBy(entry: Shortcut, combo: Combo, keys: (id: ShortcutId) => readonly Combo[]): ShortcutId | null {
  return table.find(other => other !== entry && !other.local && together(entry.area, other.area) && keys(other.id).includes(combo))?.id ?? null;
}

const KEY = 'branchloom:shortcuts';
function read(): Saved {
  let raw: unknown;
  try { raw = JSON.parse(window.localStorage.getItem(KEY) ?? 'null'); } catch { return {}; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const saved: Saved = {};
  for (const entry of table) {
    const value = (raw as Record<string, unknown>)[entry.id];
    if (entry.fixed || !Array.isArray(value)) continue;
    const keys = [...new Set(value.filter(isCombo))].slice(0, MAX_SHORTCUTS)
      .filter(combo => !unsuitable(entry, combo) && !takenBy(entry, combo, id => isFixed(id) ? shortcutDefaults(id) : saved[id] ?? []));
    if (keys.length || !value.length && !entry.required) saved[entry.id] = keys;
  }
  return saved;
}

/** The person's own choice wins over a default that a later version may bring along. */
function resolve(saved: Saved): Record<ShortcutId, readonly Combo[]> {
  return Object.fromEntries(table.map(entry => [entry.id, saved[entry.id]
    ?? entry.keys.filter(combo => entry.fixed || !takenBy(entry, combo, id => saved[id] ?? []))])) as unknown as Record<ShortcutId, readonly Combo[]>;
}

let saved: Saved = typeof window === 'undefined' ? {} : read();
let active = resolve(saved);
const watchers = new Set<() => void>();

function change(next: Saved) {
  saved = next;
  active = resolve(next);
  try { if (Object.keys(next).length) window.localStorage.setItem(KEY, JSON.stringify(next)); else window.localStorage.removeItem(KEY); }
  catch { /* The change applies until the app closes. */ }
  watchers.forEach(notify => notify());
}

export const shortcutKeys = (id: ShortcutId) => active[id];
const watch = (notify: () => void) => { watchers.add(notify); return () => { watchers.delete(notify); }; };
/** All keys in use. Renders again after a change. */
export const useShortcuts = () => useSyncExternalStore(watch, () => active, () => active);

export const changedShortcuts = () => Object.keys(saved) as ShortcutId[];

export function shortcutProblem(id: ShortcutId, combo: Combo): ShortcutProblem | null {
  const entry = byId.get(id)!;
  const by = takenBy(entry, combo, shortcutKeys);
  return unsuitable(entry, combo) ?? (by ? { kind: 'taken', combo, by } : null);
}

function problemOf(id: ShortcutId, keys: readonly Combo[]): ShortcutProblem | null {
  if (!keys.length && isRequired(id)) return { kind: 'required', combo: '' };
  const twice = keys.find((combo, index) => keys.indexOf(combo) !== index);
  if (twice) return { kind: 'taken', combo: twice, by: id };
  for (const combo of keys) {
    const problem = shortcutProblem(id, combo);
    if (problem) return problem;
  }
  return null;
}

/** Saves only when nothing else would lose its key. Otherwise says why and changes nothing. */
export function saveShortcut(id: ShortcutId, keys: readonly Combo[]): ShortcutProblem | null {
  const problem = problemOf(id, keys);
  if (problem) return problem;
  const { [id]: _own, ...rest } = saved;
  const next = keys.slice(0, MAX_SHORTCUTS);
  change(next.join() === shortcutDefaults(id).join() ? rest : { ...rest, [id]: next });
  return null;
}

export const resetShortcut = (id: ShortcutId) => saveShortcut(id, shortcutDefaults(id));

/** Hands back what was set, for the way back. */
export function resetAllShortcuts() { const before = saved; change({}); return before; }
export const restoreShortcuts = (before: ReturnType<typeof resetAllShortcuts>) => change(before);

/** Up to two free combinations close to the one that did not work. */
export function freeShortcuts(id: ShortcutId, combo: Combo): Combo[] {
  const key = combo.replace(/^(?:Mod\+|Alt\+)?(?:Shift\+)?/, '');
  const near = [...(shortcutArea(id) === 'whiteboard' ? [`Shift+${key}`] : []), `Mod+Shift+${key}`, `Alt+${key}`, `Alt+Shift+${key}`, 'F8', 'F9', 'F7'];
  return near.filter(option => isCombo(option) && !shortcutProblem(id, option)).slice(0, 2);
}

type AnyKeyPress = KeyPress & { isComposing?: boolean; keyCode?: number; nativeEvent?: { isComposing?: boolean; keyCode?: number } };
/** An input method builds a character from several keys. Until it is done, no key may trigger anything. */
export function composing(event: Pick<AnyKeyPress, 'isComposing' | 'keyCode' | 'nativeEvent'>): boolean {
  const { isComposing, keyCode } = event.nativeEvent ?? event;
  return isComposing === true || keyCode === 229;
}

let recording = false;
/** While the settings record a key, it belongs to them alone. */
export const holdShortcuts = (on: boolean) => { recording = on; };

export function isShortcut(id: ShortcutId, event: AnyKeyPress): boolean {
  const combo = recording || composing(event) ? null : comboOf(event);
  return combo !== null && active[id].includes(combo);
}

/** Enter sends a chat message, Shift + Enter starts a new line. The chosen key for sending works as well. */
export function sendsMessage(event: AnyKeyPress): boolean {
  return isShortcut('send', event) || (event.key === 'Enter' && !composing(event) &&
    !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey);
}

export function isMouseShortcut(id: ShortcutId, event: Pick<MouseEvent, 'button'>): boolean {
  const combo = recording ? null : mouseCombo(event.button);
  return combo !== null && active[id].includes(combo);
}

/** The app-wide action of a key press, unless a field already used the key or a terminal owns it. */
export function appShortcut(event: KeyboardEvent): ShortcutId | null {
  if (event.defaultPrevented || event.target instanceof Element && event.target.closest('.xterm')) return null;
  // The running round listens to its key itself, on the whole computer.
  return table.find(entry => entry.area === 'app' && entry.id !== 'feedbackPhoto' && isShortcut(entry.id, event))?.id ?? null;
}

/** For aria-keyshortcuts. Screen readers know both spellings of the main modifier. */
export function ariaShortcut(id: ShortcutId): string | undefined {
  return active[id].flatMap(combo => combo.startsWith('Mod+') ? ['Control' + combo.slice(3), 'Meta' + combo.slice(3)] : [combo]).join(' ') || undefined;
}
