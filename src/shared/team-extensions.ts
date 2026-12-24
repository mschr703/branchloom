import { specialistRoles, type SpecialistRole } from './card-specialists';
import type { RoleMode } from './custom-roles';
import { maxCriteria, maxCriteriaLength, type ReviewSkill } from './review-skills';
import { validManagerId as uuid } from './team-manager-check-validation';
import { profileNameKey, validProfileName } from './team-profile';

/** What a project uses, kept with the project. The list never installs anything and never carries an account or an agent. */
export type TeamExtensionItem =
  | { kind: 'plugin'; id: string; name: string; version: string }
  | { kind: 'role'; name: string; mission: string; mode: Exclude<RoleMode, 'required'> }
  | { kind: 'skill'; role: SpecialistRole; criteria: string[]; source: ReviewSkill['source']; origin: string | null };
export type TeamExtensionKind = TeamExtensionItem['kind'];
export type TeamExtensionScope = { workspaceId: string; projectId: string; expectedMemberId: string };
/** `expected` is the stamp of the entry this person looked at, or null for a new one. */
export type TeamExtensionOperation =
  | { action: 'read' }
  | { action: 'put'; item: TeamExtensionItem; expected: string | null }
  | { action: 'remove'; kind: TeamExtensionKind; key: string; expected: string };
export type TeamExtensionRequest = TeamExtensionScope & { operation: TeamExtensionOperation };
export type TeamExtensionEntry = {
  item: TeamExtensionItem; stamp: string; addedBy: string | null; updatedAt: number; canEdit: boolean;
};
export type TeamExtensionList = TeamExtensionScope & { canAdd: boolean; entries: TeamExtensionEntry[] };
export type TeamExtensionResult = { list: TeamExtensionList; hidden: number } |
  { error: 'unsupported' | 'changed' | 'unsafe' | 'full' | 'denied' | 'failed' };

export const teamExtensionLimit = 40;
export const teamExtensionBytes = 12 * 1024;
export const teamExtensionConflict = 'Team data changed. Reload before retrying.';
export const teamExtensionFull = 'Project extension limit reached.';
export const teamExtensionUnsafe = 'Project extension contains private content.';
export const teamExtensionUnsupported = 'This team server has no project extensions yet.';
const kinds: readonly TeamExtensionKind[] = ['plugin', 'role', 'skill'];

function exact(value: unknown, fields: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}
const slug = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+){0,7}$/.test(value) && value.length <= 64;
const plain = (value: string) => value === value.trim() && !/[\0-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]|\p{Cs}/u.test(value);
/** Only a fixed revision of a public file. A branch could later show something else. */
const fixedOrigin = (value: unknown) => typeof value === 'string' && value.length <= 480 &&
  /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\/blob\/[a-f0-9]{40}\/(?:[A-Za-z0-9_.-]+\/){0,14}SKILL\.md$/.test(value);

export function validTeamExtensionItem(value: unknown): value is TeamExtensionItem {
  if (exact(value, ['kind', 'id', 'name', 'version'])) {
    return value.kind === 'plugin' && slug(value.id) && validProfileName(value.name) && value.name.length <= 64 &&
      typeof value.version === 'string' && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(value.version);
  }
  if (exact(value, ['kind', 'name', 'mission', 'mode'])) {
    return value.kind === 'role' && validProfileName(value.name) && value.name.length <= 64 && !!profileNameKey(value.name) &&
      typeof value.mission === 'string' && value.mission.length > 0 && value.mission.length <= 1400 && plain(value.mission) &&
      (value.mode === 'manual' || value.mode === 'context');
  }
  return exact(value, ['kind', 'role', 'criteria', 'source', 'origin']) && value.kind === 'skill' &&
    specialistRoles.some(role => role === value.role) && Array.isArray(value.criteria) &&
    value.criteria.length > 0 && value.criteria.length <= maxCriteria &&
    value.criteria.every(line => typeof line === 'string' && line.length > 0 && plain(line) && !line.includes('\n')) &&
    value.criteria.join('\n').length <= maxCriteriaLength &&
    (value.source === 'github' ? fixedOrigin(value.origin) : (value.source === 'built-in' || value.source === 'file') && value.origin === null);
}

/** One entry per plugin, per role name and per skill. */
export function teamExtensionKey(item: TeamExtensionItem): string {
  return item.kind === 'plugin' ? item.id : item.kind === 'role' ? profileNameKey(item.name) : item.role;
}

/** Field order does not count. */
export function sameTeamExtension(a: TeamExtensionItem, b: TeamExtensionItem): boolean {
  if (a.kind === 'plugin') return b.kind === 'plugin' && a.id === b.id && a.name === b.name && a.version === b.version;
  if (a.kind === 'role') return b.kind === 'role' && a.name === b.name && a.mission === b.mission && a.mode === b.mode;
  return b.kind === 'skill' && a.role === b.role && a.source === b.source && a.origin === b.origin &&
    a.criteria.length === b.criteria.length && a.criteria.every((line, index) => line === b.criteria[index]);
}

function validOperation(op: unknown): op is TeamExtensionOperation {
  if (exact(op, ['action'])) return op.action === 'read';
  if (exact(op, ['action', 'item', 'expected']))
    return op.action === 'put' && (op.expected === null || uuid(op.expected)) && validTeamExtensionItem(op.item);
  return exact(op, ['action', 'kind', 'key', 'expected']) && op.action === 'remove' && kinds.some(kind => kind === op.kind) &&
    typeof op.key === 'string' && op.key.length > 0 && op.key.length <= 256 && uuid(op.expected);
}

export function checkedTeamExtensionRequest(value: unknown): TeamExtensionRequest {
  if (!exact(value, ['workspaceId', 'projectId', 'expectedMemberId', 'operation']) || !uuid(value.workspaceId) ||
    !uuid(value.projectId) || !uuid(value.expectedMemberId) || !validOperation(value.operation)) throw Error('Invalid request body');
  return value as TeamExtensionRequest;
}

/** Entries from a newer app are counted instead of breaking the list. Everything else has to match exactly. */
export function checkedTeamExtensionList(value: unknown, input: TeamExtensionRequest): { list: TeamExtensionList; hidden: number } {
  const invalid = () => Error('Invalid project extension list.');
  if (!exact(value, ['workspaceId', 'projectId', 'expectedMemberId', 'canAdd', 'entries']) || value.workspaceId !== input.workspaceId ||
    value.projectId !== input.projectId || value.expectedMemberId !== input.expectedMemberId || typeof value.canAdd !== 'boolean' ||
    !Array.isArray(value.entries) || value.entries.length > teamExtensionLimit) throw invalid();
  const entries: TeamExtensionEntry[] = [];
  const seen = new Set<string>();
  for (const entry of value.entries as unknown[]) {
    if (!exact(entry, ['item', 'stamp', 'addedBy', 'updatedAt', 'canEdit']) || !uuid(entry.stamp) || typeof entry.canEdit !== 'boolean' ||
      !(entry.addedBy === null || validProfileName(entry.addedBy)) || !Number.isSafeInteger(entry.updatedAt)) throw invalid();
    if (!validTeamExtensionItem(entry.item)) continue;
    const id = entry.item.kind + '/' + teamExtensionKey(entry.item);
    if (seen.has(id)) throw invalid();
    seen.add(id);
    entries.push(entry as TeamExtensionEntry);
  }
  const op = input.operation;
  if (op.action === 'put' && !entries.some(entry => sameTeamExtension(entry.item, op.item)) ||
    op.action === 'remove' && seen.has(op.kind + '/' + op.key)) throw invalid();
  return { list: { ...value, entries } as TeamExtensionList, hidden: value.entries.length - entries.length };
}
