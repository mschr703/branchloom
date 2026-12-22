import { validManagerId } from './team-manager-check-validation';
import type { ColumnTint } from './types';
import type { TeamBoardSnapshot } from './team-board';

export const TEAM_COLUMN_BYTES = 2048;
export const TEAM_COLUMN_CONFLICT = 'Team data changed. Reload before retrying.';
export const TEAM_COLUMN_TINTS = ['default', 'lilac', 'blue', 'sand', 'coral'] as const satisfies readonly ColumnTint[];
export type TeamBoardColumn = TeamBoardSnapshot['columns'][number] & { revision?: number; tint?: ColumnTint };
export type TeamColumnChange = {
  workspaceId: string; projectId: string; expectedMemberId: string; columnId: string;
  expectedRevision: number; name?: string; tint?: ColumnTint;
};
export type TeamColumnReceipt = { columnId: string; revision: number; name: string; tint: ColumnTint };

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
