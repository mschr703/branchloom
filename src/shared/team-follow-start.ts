import { validManagerId as uuid } from './team-manager-check-validation';

export const FOLLOW_MINUTES = [5, 15, 30] as const;
export type FollowScope = { workspaceId: string; projectId: string; memberId: string; cardId: string };
export type FollowRequest = FollowScope & { deviceId: string } & (
  | { action: 'inspect' }
  | { action: 'permit'; confirmed: true; seal: string; minutes: number; sourceId: string }
  | { action: 'reserve'; permitId: string; mutationId: string }
  | { action: 'stop'; permitId: string }
);
const phases = ['available', 'waiting', 'ready', 'reserved', 'running', 'spent', 'stopped', 'expired', 'stale'] as const;
export type FollowStatus = FollowScope & {
  groupId: string; revision: number; cardRevision: number; sourceCardId: string; sourceId: string; sourceRevision: number;
  baseCommit: string; baseRevision: number; seal: string; phase: typeof phases[number]; mine: boolean; canStop: boolean;
  discussionPending?: true;
  permitId: string | null; runId: string | null; expiresAt: string | null; serverTime: string;
};

const timestamp = (value: unknown): value is string => typeof value === 'string' && value.length === 24
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const revisionNumber = (value: number) => Number.isSafeInteger(value) && value >= 0;

/** Project the server response explicitly. Even the caller's scope may carry device or local profile fields. */
export function checkedFollowStatus(value: unknown, scope: FollowScope): FollowStatus | null {
  if (value === null) return null;
  const row = value as FollowStatus;
  if (!row || typeof row !== 'object' || Array.isArray(row)
    || ![row.workspaceId, row.projectId, row.memberId, row.cardId, row.groupId, row.sourceId, row.sourceCardId].every(uuid)
    || row.workspaceId !== scope.workspaceId || row.projectId !== scope.projectId
    || row.cardId !== scope.cardId || row.memberId !== scope.memberId || row.sourceCardId === row.cardId
    || ![row.revision, row.cardRevision, row.sourceRevision, row.baseRevision].every(revisionNumber) || row.revision === 0
    || typeof row.baseCommit !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(row.baseCommit) || /^0+$/.test(row.baseCommit)
    || typeof row.seal !== 'string' || !/^[a-f0-9]{64}$/.test(row.seal)
    || (row.discussionPending !== undefined && (row.discussionPending !== true || row.phase !== 'running'))
    || typeof row.mine !== 'boolean' || typeof row.canStop !== 'boolean' || !phases.includes(row.phase)
    || !timestamp(row.serverTime) || (row.runId !== null && (!uuid(row.runId) || row.runId === row.sourceId))
    || (row.phase === 'available' ? row.permitId !== null || row.expiresAt !== null || row.canStop
      : !uuid(row.permitId) || !timestamp(row.expiresAt))
    || (['available', 'waiting', 'ready'].includes(row.phase) && row.runId !== null)
    || (['reserved', 'running', 'spent'].includes(row.phase) && row.runId === null)
    || (['waiting', 'ready', 'reserved', 'running'].includes(row.phase) && (!row.expiresAt || row.serverTime >= row.expiresAt
      || Date.parse(row.expiresAt) - Date.parse(row.serverTime) > 30 * 60_000)))
    throw new Error('Die Vormerkung passt nicht zum aktuellen Projekt. Bitte neu laden.');
  const { workspaceId, projectId, memberId, cardId, groupId, revision, cardRevision, sourceCardId, sourceId, sourceRevision,
    baseCommit, baseRevision, seal, phase, mine, canStop, permitId, runId, expiresAt, serverTime } = row;
  return { workspaceId, projectId, memberId, cardId, groupId, revision, cardRevision, sourceCardId, sourceId, sourceRevision,
    baseCommit, baseRevision, seal, phase, mine, canStop, permitId, runId, expiresAt, serverTime,
    ...(row.discussionPending ? { discussionPending: true } : {}) };
}
