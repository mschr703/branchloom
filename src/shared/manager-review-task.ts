import { validCalendarDate } from './card-schedule';
import type { FollowupScope, FollowupSource } from './manager-followup';
import { obviousTerminalColumnName } from './review-destination';
import { validManagerId as uuid } from './team-manager-check-validation';
import { TEAM_ORDER_INVALID } from './team-run-order';
import type { CardPriority } from './types';

export const reviewTaskNotSent = 'REVIEW_TASK_NOT_SENT';

export type ReviewSource = Pick<FollowupSource, 'cardId' | 'revision' | 'sequence' | 'runId' | 'occurredAt' | 'grouped'>;
export interface ReviewTaskFields {
  title: string; nextStep: string; priority: CardPriority; plannedDueDate: string | null;
  columnId: string; columnName: string;
  assigneeMemberId: string; assigneeName: string; roleRevision: number; profileRevision: number;
}
export interface ReviewTaskPreview {
  action: 'preview'; approval: string; mutationId: string; source: ReviewSource; fields: ReviewTaskFields;
}
export type ManagerReviewTaskRequest = FollowupScope & (
  { action: 'prepare'; runId: string; fields: ReviewTaskFields } |
  { action: 'create'; approval: string; confirmed: true } |
  { action: 'status'; mutationId: string }
);
type Target = {
  workspaceId: string; projectId: string; expectedMemberId: string; mutationId: string;
  assignmentId: string | null; assignmentRevision: number | null;
};
export type ReviewTaskCreate = Target & { action: 'create'; confirmed: true; source: ReviewSource; fields: ReviewTaskFields };
export type ReviewTaskCommand = ReviewTaskCreate | (Target & { action: 'status' });
export interface ReviewTaskReceipt {
  action: 'created'; mutationId: string; projectId: string; cardId: string; revision: number;
  repeated: boolean; source: ReviewSource; digest: string;
}

export function reviewDestination(name: string) {
  return !!name.trim() && name.trim().toLowerCase() !== 'review' && !obviousTerminalColumnName(name);
}

export function reviewRecipient(person: { role: string; projectAccess: string }) {
  return person.projectAccess === 'edit' && person.role !== 'viewer';
}

function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
const count = (n: unknown, min = 0): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= min;
const line = (s: unknown, max: number): s is string => typeof s === 'string' && !!s && s === s.trim() && s.length <= max &&
  !/[\x00-\x1f\x7f\u2028-\u202e\u2066-\u2069]/u.test(s);

export function checkedReviewFields(v: unknown): ReviewTaskFields {
  if (!exact(v, ['title', 'nextStep', 'priority', 'plannedDueDate', 'columnId', 'columnName', 'assigneeMemberId',
    'assigneeName', 'roleRevision', 'profileRevision']) || !line(v.title, 160) || !line(v.nextStep, 240) ||
    !uuid(v.columnId) || !line(v.columnName, 120) || !reviewDestination(v.columnName) ||
    !uuid(v.assigneeMemberId) || !line(v.assigneeName, 120) || !count(v.roleRevision) || !count(v.profileRevision) ||
    typeof v.priority !== 'string' || !['none', 'low', 'medium', 'high', 'urgent'].includes(v.priority) ||
    !(v.plannedDueDate === null || typeof v.plannedDueDate === 'string' && validCalendarDate(v.plannedDueDate)))
    throw Error(TEAM_ORDER_INVALID);
  return { title: v.title, nextStep: v.nextStep, priority: v.priority as CardPriority, plannedDueDate: v.plannedDueDate,
    columnId: v.columnId, columnName: v.columnName, assigneeMemberId: v.assigneeMemberId, assigneeName: v.assigneeName,
    roleRevision: v.roleRevision, profileRevision: v.profileRevision };
}

export function checkedReviewSource(v: unknown): ReviewSource {
  if (!exact(v, ['cardId', 'revision', 'sequence', 'runId', 'occurredAt', 'grouped']) ||
    !uuid(v.cardId) || !uuid(v.runId) || !count(v.revision, 1) || !count(v.sequence, 1) ||
    !line(v.occurredAt, 30) || !Number.isFinite(Date.parse(v.occurredAt)) ||
    new Date(v.occurredAt).toISOString() !== v.occurredAt || typeof v.grouped !== 'boolean') throw Error(TEAM_ORDER_INVALID);
  return { cardId: v.cardId, revision: v.revision, sequence: v.sequence, runId: v.runId,
    occurredAt: v.occurredAt, grouped: v.grouped };
}

/** The private view, specialist role and answer are never valid fields of an HTTP command. */
export function checkedReviewCommand(v: unknown): ReviewTaskCommand {
  const keys = ['action', 'workspaceId', 'projectId', 'expectedMemberId', 'mutationId', 'assignmentId', 'assignmentRevision'];
  const create = !!v && typeof v === 'object' && 'action' in v && v.action === 'create';
  if (!exact(v, create ? [...keys, 'confirmed', 'source', 'fields'] : keys) ||
    ![v.workspaceId, v.projectId, v.expectedMemberId, v.mutationId].every(uuid) ||
    !(v.assignmentId === null && v.assignmentRevision === null || uuid(v.assignmentId) && count(v.assignmentRevision, 1)))
    throw Error(TEAM_ORDER_INVALID);
  const target = { workspaceId: v.workspaceId, projectId: v.projectId, expectedMemberId: v.expectedMemberId,
    mutationId: v.mutationId, assignmentId: v.assignmentId, assignmentRevision: v.assignmentRevision } as Target;
  if (v.action === 'status') return { ...target, action: 'status' };
  if (!create || v.confirmed !== true) throw Error(TEAM_ORDER_INVALID);
  return { ...target, action: 'create', confirmed: true, source: checkedReviewSource(v.source), fields: checkedReviewFields(v.fields) };
}

export function checkedReviewReceipt(v: unknown, command: ReviewTaskCommand): ReviewTaskReceipt | null {
  if (v === null && command.action === 'status') return null;
  if (!exact(v, ['action', 'mutationId', 'projectId', 'cardId', 'revision', 'source', 'repeated', 'digest']) ||
    v.action !== 'created' || v.mutationId !== command.mutationId || v.projectId !== command.projectId ||
    !uuid(v.cardId) || !count(v.revision, 1) || typeof v.repeated !== 'boolean' || typeof v.digest !== 'string' ||
    !/^[0-9a-f]{64}$/.test(v.digest)) throw Error(TEAM_ORDER_INVALID);
  const source = checkedReviewSource(v.source);
  if (source.cardId === v.cardId || command.action === 'create' &&
    JSON.stringify(source) !== JSON.stringify(command.source)) throw Error(TEAM_ORDER_INVALID);
  return { action: 'created', mutationId: command.mutationId, projectId: command.projectId, cardId: v.cardId,
    revision: v.revision, repeated: v.repeated, source, digest: v.digest };
}
