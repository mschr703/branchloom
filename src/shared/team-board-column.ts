import { validManagerId } from './team-manager-check-validation';
import type { ColumnTint } from './types';
import type { TeamBoardSnapshot } from './team-board';

export const TEAM_COLUMN_BYTES = 2048;
export const TEAM_COLUMN_CONFLICT = 'Team data changed. Reload before retrying.';
export const TEAM_COLUMN_TINTS = ['default', 'lilac', 'blue', 'sand', 'coral'] as const satisfies readonly ColumnTint[];
export type TeamBoardColumn = TeamBoardSnapshot['columns'][number] & { revision?: number; tint?: ColumnTint; purpose?: string; symbol?: import('./column-plan').ColumnSymbol;
  /** What a start in this column would use on the coordinating device. */
  agent?: import('./team-card-agent').TeamAgentSetting;
  /** What happens when a card arrives, a run ends and a card leaves. */
  rules?: import('./team-phase-rules').TeamPhaseRules };
export type TeamColumnChange = {
  workspaceId: string; projectId: string; expectedMemberId: string; columnId: string;
  expectedRevision: number; name?: string; tint?: ColumnTint;
};
export type TeamColumnReceipt = { columnId: string; revision: number; name: string; tint: ColumnTint };

export type TeamColumnOrder = Pick<TeamColumnChange, 'workspaceId' | 'projectId' | 'expectedMemberId' | 'columnId'> & {
  targetColumnId: string; expectedOrder: string;
};
export type TeamColumnOrderReceipt = Pick<TeamColumnOrder, 'columnId' | 'targetColumnId'> & { columnOrderRevision: string };
export type LocalColumnMove = { id: string; direction: 'left' | 'right' } |
  { id: string; projectId: string; workspaceId: string | null; targetColumnId: string; expectedOrder: string };

export const validColumnOrder = (tag: unknown): tag is string => typeof tag === 'string' && /^[a-f0-9]{64}$/.test(tag);

export function checkedColumnOrder(input: unknown): TeamColumnOrder {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid request body');
  const { workspaceId, projectId, expectedMemberId, columnId, targetColumnId, expectedOrder } = input as Record<string, unknown>;
  const fields = ['workspaceId', 'projectId', 'expectedMemberId', 'columnId', 'targetColumnId', 'expectedOrder'];
  if (Object.keys(input).length !== fields.length || !fields.every(key => Object.hasOwn(input, key)) ||
    !validManagerId(workspaceId) || !validManagerId(projectId) || !validManagerId(expectedMemberId) ||
    !validManagerId(columnId) || !validManagerId(targetColumnId) || targetColumnId === columnId ||
    !validColumnOrder(expectedOrder)) throw Error('Invalid request body');
  return { workspaceId, projectId, expectedMemberId, columnId, targetColumnId, expectedOrder };
}

export function checkedColumnOrderReceipt(input: unknown, change: TeamColumnOrder): TeamColumnOrderReceipt {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid column order receipt.');
  const { columnId, targetColumnId, columnOrderRevision } = input as Record<string, unknown>;
  if (Object.keys(input).length !== 3 || !['columnId', 'targetColumnId', 'columnOrderRevision'].every(key => Object.hasOwn(input, key)) ||
    columnId !== change.columnId || targetColumnId !== change.targetColumnId ||
    !validColumnOrder(columnOrderRevision) || columnOrderRevision === change.expectedOrder) throw Error('Invalid column order receipt.');
  return { columnId, targetColumnId, columnOrderRevision };
}

export function validColumnRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;
}

export function validColumnTint(value: unknown): value is ColumnTint {
  return TEAM_COLUMN_TINTS.some(tint => tint === value);
}

export function checkedColumnChange(input: unknown): TeamColumnChange {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid request body');
  const { workspaceId, projectId, expectedMemberId, columnId, expectedRevision, name, tint } = input as Record<string, unknown>;
  const fields = ['workspaceId', 'projectId', 'expectedMemberId', 'columnId', 'expectedRevision'];
  if (name !== undefined) fields.push('name');
  if (tint !== undefined) fields.push('tint');
  if (Object.keys(input).length !== fields.length || !fields.every(key => Object.hasOwn(input, key)) ||
    !validManagerId(workspaceId) || !validManagerId(projectId) || !validManagerId(expectedMemberId) ||
    !validManagerId(columnId) || !validColumnRevision(expectedRevision) || (name === undefined && tint === undefined) ||
    (name !== undefined && (typeof name !== 'string' || name.trim() !== name || !name || name.length > 80 ||
      /[\x00-\x1f\x7f]/.test(name))) || (tint !== undefined && !validColumnTint(tint))) throw Error('Invalid request body');
  return { workspaceId, projectId, expectedMemberId, columnId, expectedRevision,
    ...(name !== undefined && { name }), ...(tint !== undefined && { tint }) };
}

export function checkedColumnReceipt(value: unknown, change: TeamColumnChange): TeamColumnReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid team column receipt.');
  const { columnId, revision, name, tint } = value as Record<string, unknown>;
  if (Object.keys(value).length !== 4 || !['columnId', 'revision', 'name', 'tint'].every(key => Object.hasOwn(value, key)) ||
    columnId !== change.columnId || revision !== change.expectedRevision + 1 || typeof name !== 'string' ||
    !name || name.length > 160 || !validColumnTint(tint) || (change.name !== undefined && name !== change.name) ||
    (change.tint !== undefined && tint !== change.tint)) throw Error('Invalid team column receipt.');
  return { columnId: change.columnId, revision: change.expectedRevision + 1, name, tint };
}
