import { columnLook, columnNameKey, COLUMN_LIMIT, COLUMN_NAME_LIMIT, validColumnPurpose, type ColumnPlanEntry } from '../shared/column-plan';
import { validColumnTint } from '../shared/team-board-column';
import type { ProjectQueue } from '../shared/types';

/** A column while people edit it. The key stays the same, even before a new column has an ID. */
export type DraftColumn = ColumnPlanEntry & { key: string };
export type ColumnField = 'name' | 'purpose' | 'symbol' | 'tint';
export const COLUMN_FIELDS: readonly ColumnField[] = ['name', 'purpose', 'symbol', 'tint'];
/** Positions count from 1, the way people read them. */
export type ColumnChange =
  | { key: string; kind: 'added'; to: number }
  | { key: string; kind: 'moved'; from: number; to: number }
  | { key: string; kind: 'changed'; field: ColumnField; from: string; to: string };
export type ColumnProblem = 'empty' | 'long' | 'taken' | 'queue';
export type ColumnSetup = { source: string; columns: Omit<ColumnPlanEntry, 'id'>[] };

export function draftColumns(columns: { id: string; name: string; purpose?: string; symbol?: string; tint?: DraftColumn['tint'] }[]): DraftColumn[] {
  return columns.map(({ id, name, tint = 'default', ...look }) => ({ key: id, id, name, purpose: '', symbol: 'default', ...columnLook(look), tint }));
}

export function moveColumn(columns: DraftColumn[], key: string, to: number): DraftColumn[] {
  const item = columns.find(column => column.key === key);
  const target = Math.max(0, Math.min(columns.length - 1, to));
  if (!item || columns[target] === item) return columns;
  const rest = columns.filter(column => column !== item);
  return [...rest.slice(0, target), item, ...rest.slice(target)];
}

/** Keys that keep their order. Everything outside this longest run counts as moved.
 * After a swap of two neighbours both answers are right, so the one people took hold of counts. */
function steadyKeys(order: string[], position: Map<string, number>, held: ReadonlySet<string>): Set<string> {
  const best: { keys: string[]; weight: number }[] = [];
  order.forEach((key, index) => {
    let run = { keys: [] as string[], weight: 0 };
    for (let before = 0; before < index; before++)
      if (position.get(order[before]!)! < position.get(key)! && best[before]!.weight > run.weight) run = best[before]!;
    best.push({ keys: [...run.keys, key], weight: run.weight + (held.has(key) ? 0.99 : 1) });
  });
  return new Set(best.reduce((longest, run) => run.weight > longest.weight ? run : longest, { keys: [], weight: 0 }).keys);
}

export function columnChanges(base: DraftColumn[], draft: DraftColumn[], held: ReadonlySet<string> = new Set()): ColumnChange[] {
  const position = new Map(base.map((column, index) => [column.key, index]));
  const steady = steadyKeys(draft.filter(column => position.has(column.key)).map(column => column.key), position, held);
  return draft.flatMap((column, index): ColumnChange[] => {
    const { key } = column, at = position.get(key);
    if (at === undefined) return [{ key, kind: 'added', to: index + 1 }];
    const old = base[at]!;
    return [
      ...(steady.has(key) ? [] : [{ key, kind: 'moved' as const, from: at + 1, to: index + 1 }]),
      ...COLUMN_FIELDS.filter(field => column[field].trim() !== old[field])
        .map(field => ({ key, kind: 'changed' as const, field, from: old[field], to: column[field].trim() })),
    ];
  });
}

/** Carries own changes over to a newer saved board. Fields and columns nobody touched here follow the newer one,
 * so two people who sort at the same time both keep their move. */
export function rebaseColumns(base: DraftColumn[], draft: DraftColumn[], next: DraftColumn[], held?: ReadonlySet<string>): DraftColumn[] {
  const old = new Map(base.map(column => [column.key, column]));
  const mine = new Map(draft.map(column => [column.key, column]));
  const moved = new Set(columnChanges(base, draft, held).flatMap(change => change.kind === 'moved' ? change.key : []));
  const merged = new Map(next.map(column => {
    const before = old.get(column.key), own = mine.get(column.key);
    const changed = before && own ? COLUMN_FIELDS.filter(field => own[field] !== before[field]) : [];
    return [column.key, { ...column, ...Object.fromEntries(changed.map(field => [field, own![field]])) } as DraftColumn];
  }));
  const result = [...merged.values()].filter(column => !moved.has(column.key));
  const place = (key: string) => result.findIndex(item => item.key === key);
  // Own moves and new columns stand at the end or behind the column they followed here.
  draft.forEach((own, index) => {
    const column = own.id === null ? own : merged.get(own.key);
    if (!column || place(column.key) >= 0) return;
    const last = index === draft.length - 1 || draft.slice(index + 1).every(item => item.id === null);
    const behind = draft.slice(0, index).reverse().find(item => place(item.key) >= 0);
    result.splice(last ? result.length : behind ? place(behind.key) + 1 : 0, 0, column);
  });
  return result;
}

const isTodo = (name = '') => columnNameKey(name) === 'to do';

export function columnProblems(base: DraftColumn[], draft: DraftColumn[], queue: ProjectQueue['state']): Record<string, ColumnProblem> {
  const nameOf = (column: DraftColumn) => base.find(item => item.key === column.key)?.name;
  // Names nobody touched never block, even when two protected ones look the same here.
  const taken = (name: string) => {
    const same = draft.filter(column => columnNameKey(column.name) === columnNameKey(name));
    return same.length > 1 && same.some(column => column.name.trim() !== nameOf(column));
  };
  return Object.fromEntries(draft.flatMap((column): [string, ColumnProblem][] => {
    const name = column.name.trim(), old = nameOf(column);
    const problem = !name ? 'empty' : taken(name) ? 'taken' : name === old ? undefined :
      name.length > COLUMN_NAME_LIMIT ? 'long' : queue !== 'off' && (isTodo(name) || isTodo(old)) ? 'queue' : undefined;
    return problem ? [[column.key, problem]] : [];
  }));
}

const SETUP = 'branchloom:column-setup:v1';

/** Stays on this device. It holds no IDs, cards, agents or automatic starts. */
export function copySetup(source: string, columns: DraftColumn[]): void {
  localStorage.setItem(SETUP, JSON.stringify({ source,
    columns: columns.map(({ name, purpose, symbol, tint }) => ({ name: name.trim(), purpose: purpose.trim(), symbol, tint })) } satisfies ColumnSetup));
}

export function storedSetup(): ColumnSetup | null {
  try {
    const value = JSON.parse(localStorage.getItem(SETUP) ?? 'null') as ColumnSetup | null;
    if (!value || typeof value.source !== 'string' || !Array.isArray(value.columns) || !value.columns.length ||
      value.columns.length > COLUMN_LIMIT || !value.columns.every(({ name, purpose, symbol, tint }) => typeof name === 'string' && name.trim() &&
        name.length <= COLUMN_NAME_LIMIT && validColumnPurpose(purpose) && columnLook({ symbol }).symbol === (symbol === 'default' ? undefined : symbol) &&
        validColumnTint(tint))) return null;
    return { source: value.source, columns: value.columns.map(({ name, purpose, symbol, tint }) => ({ name, purpose, symbol, tint })) };
  } catch { return null; }
}

/** Columns with the same name take over look and order, missing ones are added, all others stay behind them. */
export function insertSetup(columns: DraftColumn[], setup: ColumnSetup, newKey: () => string): DraftColumn[] {
  const rest = [...columns];
  const placed = setup.columns.map(item => {
    const at = rest.findIndex(column => columnNameKey(column.name) === columnNameKey(item.name));
    if (at < 0) return { ...item, key: newKey(), id: null };
    const [column] = rest.splice(at, 1);
    return { ...column!, purpose: item.purpose, symbol: item.symbol, tint: item.tint };
  });
  return [...placed, ...rest];
}
