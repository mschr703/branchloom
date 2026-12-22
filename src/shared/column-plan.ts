import { validColumnOrder, validColumnTint } from './team-board-column';
import { validManagerId } from './team-manager-check-validation';
import type { ColumnTint } from './types';

/** Stored by key. A new symbol may be added, a stored one must keep its key. */
export const COLUMN_SYMBOLS = ['default', 'inbox', 'idea', 'list', 'design', 'code', 'test', 'review', 'wait', 'bug', 'ship', 'done'] as const;
export type ColumnSymbol = typeof COLUMN_SYMBOLS[number];
export const COLUMN_NAME_LIMIT = 80;
export const COLUMN_PURPOSE_LIMIT = 160;
export const COLUMN_LIMIT = 50;
export const TEAM_COLUMN_PLAN_BYTES = 64 * 1024;

export type ColumnLook = { purpose?: string; symbol?: ColumnSymbol };

/** One column of the wanted board. Without an ID it is new. Launch settings are deliberately not part of it. */
export type ColumnPlanEntry = { id: string | null; name: string; purpose: string; symbol: ColumnSymbol; tint: ColumnTint };
/** The whole wanted board in order. It applies completely or not at all, and only to the board that was compared. */
export type ColumnPlan = { projectId: string; workspaceId: string | null; expectedOrder: string; columns: ColumnPlanEntry[] };
export type TeamColumnPlan = ColumnPlan & { workspaceId: string; expectedMemberId: string };
export type ColumnPlanReceipt = { columnOrderRevision: string };
/** Reasons a board of this device can name. A shared board only answers that something changed. */
export const COLUMN_PLAN_REFUSED = { changed: 'COLUMN_PLAN_CHANGED', queue: 'COLUMN_PLAN_QUEUE', name: 'COLUMN_PLAN_NAME', limit: 'COLUMN_PLAN_LIMIT' } as const;

export const validColumnSymbol = (value: unknown): value is ColumnSymbol => COLUMN_SYMBOLS.some(symbol => symbol === value);
export const columnNameKey = (name: string) => name.trim().toLocaleLowerCase('de-DE');

const text = (value: unknown, limit: number): value is string => typeof value === 'string' && value.trim() === value &&
  value.length <= limit && !/[\x00-\x1f\x7f]/.test(value);
export const validColumnPurpose = (value: unknown): value is string => text(value, COLUMN_PURPOSE_LIMIT);

/** Absent means not set. An unknown symbol of a newer version falls back to the plain one. */
export function columnLook(row: { purpose?: unknown; symbol?: unknown }): ColumnLook {
  return { ...(typeof row.purpose === 'string' && row.purpose ? { purpose: row.purpose } : {}),
    ...(validColumnSymbol(row.symbol) && row.symbol !== 'default' ? { symbol: row.symbol } : {}) };
}

function fields(input: unknown, keys: string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== keys.length ||
    !keys.every(key => Object.hasOwn(input, key))) throw Error('Invalid request body');
  return input as Record<string, unknown>;
}

function entries(input: unknown): ColumnPlanEntry[] {
  if (!Array.isArray(input) || !input.length || input.length > COLUMN_LIMIT) throw Error('Invalid request body');
  const seen = new Set<string>();
  return input.map(raw => {
    const { id, name, purpose, symbol, tint } = fields(raw, ['id', 'name', 'purpose', 'symbol', 'tint']);
    // A longer name may come from an import. Only a changed name has to respect the shorter limit.
    if ((id !== null && (!validManagerId(id) || seen.has(id))) || !text(name, 200) || !name ||
      !validColumnPurpose(purpose) || !validColumnSymbol(symbol) || !validColumnTint(tint)) throw Error('Invalid request body');
    if (id !== null) seen.add(id);
    return { id, name, purpose, symbol, tint };
  });
}

export function checkedColumnPlan(input: unknown): ColumnPlan {
  const { projectId, workspaceId, expectedOrder, columns } = fields(input, ['projectId', 'workspaceId', 'expectedOrder', 'columns']);
  if (!validManagerId(projectId) || (workspaceId !== null && !validManagerId(workspaceId)) || !validColumnOrder(expectedOrder))
    throw Error('Invalid request body');
  return { projectId, workspaceId, expectedOrder, columns: entries(columns) };
}

export function checkedTeamColumnPlan(input: unknown): TeamColumnPlan {
  const { expectedMemberId, ...plan } = fields(input, ['projectId', 'workspaceId', 'expectedMemberId', 'expectedOrder', 'columns']);
  const { workspaceId, ...checked } = checkedColumnPlan(plan);
  if (workspaceId === null || !validManagerId(expectedMemberId)) throw Error('Invalid request body');
  return { ...checked, workspaceId, expectedMemberId };
}

export function checkedColumnPlanReceipt(value: unknown): ColumnPlanReceipt {
  const { columnOrderRevision } = fields(value, ['columnOrderRevision']);
  if (!validColumnOrder(columnOrderRevision)) throw Error('Invalid column plan receipt.');
  return { columnOrderRevision };
}
