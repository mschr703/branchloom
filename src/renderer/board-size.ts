import { useSyncExternalStore } from 'react';

/** How much room the board takes on this device. It never changes the shared columns. */
export interface BoardSize {
  /** Width of every column without a width of its own, in CSS pixels. */
  width: number;
  /** Widths a person has given to single columns, oldest first. */
  columns: Readonly<Record<string, number>>;
  narrowEmpty: boolean;
  cardText: boolean;
  statusBar: boolean;
  runs: boolean;
  /** Width of an opened card and height of a terminal, or null for the usual size. */
  card: number | null;
  terminal: number | null;
}

export const columnWidths = { narrow: 232, normal: 276, wide: 340, widest: 420 } as const;
export const COLUMN_MIN = 200, COLUMN_MAX = 720;
export const panelSizes = { card: { min: 380, max: 1200 }, terminal: { min: 200, max: 1400 } } as const;
type Panel = keyof typeof panelSizes;
/** Ids of deleted columns are never reported, so only the most recent choices stay. */
const REMEMBERED = 300;
const KEY = 'branchloom:board-size';

export const boardSizeDefaults: BoardSize = Object.freeze({
  width: columnWidths.normal, columns: Object.freeze({}), narrowEmpty: false, cardText: true, statusBar: true, runs: true,
  card: null, terminal: null,
});

const isWidth = (value: unknown): value is number => typeof value === 'number' && value >= COLUMN_MIN && value <= COLUMN_MAX;
const within = (value: number) => Math.round(Math.min(COLUMN_MAX, Math.max(COLUMN_MIN, value)));

function read(): BoardSize {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    const flag = (name: 'narrowEmpty' | 'cardText' | 'statusBar' | 'runs') =>
      typeof saved[name] === 'boolean' ? saved[name] : boardSizeDefaults[name];
    const panel = (name: Panel) => typeof saved[name] === 'number' && saved[name] >= panelSizes[name].min && saved[name] <= panelSizes[name].max ? saved[name] : null;
    return { width: isWidth(saved.width) ? saved.width : boardSizeDefaults.width,
      columns: Object.fromEntries(Object.entries(saved.columns ?? {}).filter((entry): entry is [string, number] => isWidth(entry[1]))),
      narrowEmpty: flag('narrowEmpty'), cardText: flag('cardText'), statusBar: flag('statusBar'), runs: flag('runs'),
      card: panel('card'), terminal: panel('terminal') };
  } catch { return boardSizeDefaults; }
}

const watchers = new Set<() => void>();
let current = typeof window === 'undefined' ? boardSizeDefaults : read();

/** Shows a size on every open panel of this kind without storing it. */
export function showPanelSize(panel: Panel, value?: number | null) {
  const { style, dataset } = document.documentElement;
  const [property, mark] = panel === 'card' ? ['--card-panel-width', 'cardWidth'] : ['--terminal-height', 'terminalHeight'];
  if (value) { style.setProperty(property, `${value}px`); dataset[mark] = 'own'; }
  else { style.removeProperty(property); delete dataset[mark]; }
}

function apply() {
  if (typeof document === 'undefined') return;
  const { style, dataset } = document.documentElement;
  if (current.width === boardSizeDefaults.width) style.removeProperty('--column-width');
  else style.setProperty('--column-width', `${current.width}px`);
  if (current.cardText) delete dataset.cardText;
  else dataset.cardText = 'off';
  showPanelSize('card', current.card); showPanelSize('terminal', current.terminal);
}
apply();

export const boardSize = () => current;
export const isDefaultBoardSize = (size: BoardSize) => !Object.keys(size.columns).length &&
  (['width', 'narrowEmpty', 'cardText', 'statusBar', 'runs', 'card', 'terminal'] as const).every(name => size[name] === boardSizeDefaults[name]);

export function setBoardSize(change: Partial<BoardSize>) {
  current = { ...current, ...change };
  apply();
  try {
    if (isDefaultBoardSize(current)) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(current));
  } catch { /* The choice applies until the app closes. */ }
  watchers.forEach(notify => notify());
}

/** `null` gives the column the common width again. */
export function setColumnWidth(columnId: string, width: number | null) {
  const { [columnId]: _, ...others } = current.columns;
  const kept = Object.entries(others).slice(width === null ? 0 : -(REMEMBERED - 1));
  setBoardSize({ columns: Object.fromEntries(width === null ? kept : [...kept, [columnId, within(width)]]) });
}

const watch = (notify: () => void) => { watchers.add(notify); return () => { watchers.delete(notify); }; };
export const useBoardSize = () => useSyncExternalStore(watch, boardSize, boardSize);
