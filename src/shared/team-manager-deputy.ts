import type { DeviceManagerScope } from './device-manager';
import { validManagerId } from './team-manager-check-validation';

export const deputyTerms = [24, 72, 168] as const;
export type DeputyPeriod = typeof deputyTerms[number];
export type DeputyCommand = DeviceManagerScope & { expectedRevision: number } & (
  { action: 'offer'; deputyId: string; expectedRoleRevision: number; hours: DeputyPeriod } |
  { action: 'accept' | 'end'; assignmentId: string }
);
export interface DeputyAssignment {
  id: string;
  ownerId: string;
  ownerName: string;
  deputyId: string;
  deputyName: string;
  expiresAt: number;
  active: boolean;
}
export interface TeamManagerDeputy extends DeviceManagerScope {
  revision: number;
  assignment: DeputyAssignment | null;
}
export interface DeviceDeputy extends TeamManagerDeputy { acceptedHere: boolean }

export const deputyDenied = 'Team manager substitution is not permitted.';
export const deputyChanged = 'Team manager substitution changed. Reload before saving.';
const revision = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const validName = (v: unknown) => typeof v === 'string' && v.trim() && v.length <= 120 && !/[\x00-\x1f\x7f]/.test(v);

export function validDeputyCommand(value: unknown): value is DeputyCommand {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (![v.workspaceId, v.projectId, v.memberId].every(validManagerId) ||
    !revision(v.expectedRevision) || v.expectedRevision >= Number.MAX_SAFE_INTEGER) return false;
  if (v.action === 'offer') return Object.keys(v).length === 8 && validManagerId(v.deputyId)
    && v.deputyId !== v.memberId && revision(v.expectedRoleRevision) && deputyTerms.some(t => t === v.hours);
  return Object.keys(v).length === 6 && (v.action === 'accept' || v.action === 'end') && validManagerId(v.assignmentId);
}

export function checkedDeputy(value: unknown, scope: DeviceManagerScope, change?: DeputyCommand): TeamManagerDeputy {
  const invalid = () => { throw new Error(deputyChanged); };
  if (!value || typeof value !== 'object') return invalid();
  const v = value as TeamManagerDeputy;
  const { workspaceId, projectId, memberId } = scope;
  if (v.workspaceId !== workspaceId || v.projectId !== projectId || v.memberId !== memberId || !revision(v.revision)) return invalid();
  const item = v.assignment;
  if (item !== null && (!item || !v.revision || ![item.id, item.ownerId, item.deputyId].every(validManagerId)
    || item.ownerId === item.deputyId || ![item.ownerId, item.deputyId].includes(memberId)
    || !validName(item.ownerName) || !validName(item.deputyName) || !Number.isSafeInteger(item.expiresAt)
    || item.expiresAt <= 0 || typeof item.active !== 'boolean')) return invalid();
  if (change && (v.revision !== change.expectedRevision + 1 ||
    (change.action === 'end' ? item !== null : change.action === 'offer'
      ? !item || item.ownerId !== memberId || item.deputyId !== change.deputyId || item.active
      : !item || item.deputyId !== memberId || item.id !== change.assignmentId || !item.active))) return invalid();
  return { workspaceId, projectId, memberId, revision: v.revision, assignment: item && {
    id: item.id, ownerId: item.ownerId, ownerName: item.ownerName, deputyId: item.deputyId,
    deputyName: item.deputyName, expiresAt: item.expiresAt, active: item.active,
  } };
}
