import { validManagerId } from './team-manager-check-validation';

// Earlier servers compare the E01 Accept header verbatim. Keep it intact.
export const WORK_AREAS_HEADER = 'application/json; branchloom-work-areas=1';
export const AREA_CHANGED = 'This shared area changed. Reload before retrying.';
export const AREA_LIMIT = 8;
export const workAreas = ['dependencies', 'schema', 'navigation'] as const;
export const workReasons = ['add', 'change', 'remove'] as const;
export const workDurations = [1, 4, 24] as const;
export type WorkArea = typeof workAreas[number];
export type WorkReason = typeof workReasons[number];
export type WorkDuration = typeof workDurations[number];
export interface AreaRequest {
  id: string;
  cardId: string;
  cardRevision: number;
  mine: boolean;
  reason: WorkReason;
  requestedAt: number;
  startsAt: number | null;
  expiresAt: number;
  state: 'requested' | 'coordinating' | 'review' | 'expired';
}
export interface AreaList { area: WorkArea; revision: number; muted: boolean; requests: AreaRequest[] }
export interface TeamWorkAreas {
  memberId: string; workspaceId: string; projectId: string;
  canRequest: boolean; canManage: boolean; observedAt: number;
  lists: AreaList[];
}
export type AreaCommand = {
  workspaceId: string; projectId: string; expectedMemberId: string;
  area: WorkArea; expectedRevision: number; cardId: string; cardRevision: number; confirmed: true;
} & (
  { action: 'request'; reason: WorkReason } |
  { action: 'coordinate'; requestId: string; hours: WorkDuration } |
  { action: 'release' | 'withdraw' | 'dismiss'; requestId: string }
);

function exact(v: unknown, fields: string[]): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === fields.length &&
    fields.every(key => Object.hasOwn(v, key));
}
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const time = (value: unknown): value is number => count(value) && value > 0 && value <= 8_640_000_000_000_000;

export function areaCommand(value: unknown): AreaCommand {
  const cmd = value as AreaCommand;
  const keys = ['workspaceId', 'projectId', 'expectedMemberId', 'area', 'expectedRevision', 'action', 'cardId',
    'cardRevision', 'confirmed'];
  if (!cmd || ![cmd.workspaceId, cmd.projectId, cmd.expectedMemberId, cmd.cardId].every(validManagerId) ||
      !workAreas.includes(cmd.area) || !count(cmd.expectedRevision) || !count(cmd.cardRevision) ||
      cmd.confirmed !== true) throw Error('Invalid request body');
  if (cmd.action === 'request' && workReasons.includes(cmd.reason) && exact(value, [...keys, 'reason'])) return cmd;
  if (cmd.action !== 'request' && validManagerId(cmd.requestId)) {
    if (cmd.action === 'coordinate' && workDurations.includes(cmd.hours) && exact(value, [...keys, 'requestId', 'hours'])) return cmd;
    if (['release', 'withdraw', 'dismiss'].includes(cmd.action) && exact(value, [...keys, 'requestId'])) return cmd;
  }
  throw Error('Invalid request body');
}

/** Fixed vocabulary only. No path, text, repository data or other members' identities. */
export function checkedWorkAreas(value: unknown, scope: { workspaceId: string; projectId: string; expectedMemberId?: string }): TeamWorkAreas {
  const snapshot = value as TeamWorkAreas;
  const invalid = () => { throw Error('Invalid team area snapshot.'); };
  if (!exact(value, ['workspaceId', 'projectId', 'memberId', 'canRequest', 'canManage', 'observedAt', 'lists']) ||
    ![snapshot.workspaceId, snapshot.projectId, snapshot.memberId].every(validManagerId) ||
    snapshot.workspaceId !== scope.workspaceId || snapshot.projectId !== scope.projectId ||
    !scope.expectedMemberId || snapshot.memberId !== scope.expectedMemberId ||
    typeof snapshot.canRequest !== 'boolean' || typeof snapshot.canManage !== 'boolean' ||
    !time(snapshot.observedAt) || !Array.isArray(snapshot.lists) || snapshot.lists.length !== workAreas.length) invalid();
  const ids = new Set<string>();
  for (const [i, list] of snapshot.lists.entries()) {
    if (!exact(list, ['area', 'revision', 'muted', 'requests']) || list.area !== workAreas[i] || !count(list.revision) ||
      typeof list.muted !== 'boolean' ||
      !Array.isArray(list.requests) || list.requests.length > AREA_LIMIT || (list.requests.length && !list.revision)) invalid();
    const cards = new Set<string>();
    let assigned = false;
    for (const item of list.requests) {
      if (!exact(item, ['id', 'cardId', 'cardRevision', 'mine', 'reason', 'requestedAt', 'startsAt', 'expiresAt', 'state']) ||
        !validManagerId(item.id) || !validManagerId(item.cardId) || !count(item.cardRevision) ||
        ids.has(item.id) || cards.has(item.cardId) || typeof item.mine !== 'boolean' || !workReasons.includes(item.reason) ||
        !time(item.requestedAt) || item.requestedAt > snapshot.observedAt || !time(item.expiresAt)) invalid();
      ids.add(item.id); cards.add(item.cardId);
      if (item.startsAt === null) {
        if (item.state !== 'requested' || item.expiresAt !== item.requestedAt + 86_400_000 ||
          item.expiresAt <= snapshot.observedAt) invalid();
      } else {
        const start = item.startsAt;
        if (assigned || !time(start) || start < item.requestedAt || start > snapshot.observedAt ||
          !workDurations.some(hours => item.expiresAt === start + hours * 3_600_000) ||
          (item.state !== 'review' && item.state !== (item.expiresAt <= snapshot.observedAt ? 'expired' : 'coordinating'))) invalid();
        assigned = true;
      }
    }
  }
  return structuredClone(snapshot);
}
