import { specialistRoles, type SpecialistRole } from './card-specialists';
import type { RoleMode } from './custom-roles';
import { maxCriteria, maxCriteriaLength, type ReviewSkill } from './review-skills';
import { validManagerId as uuid } from './team-manager-check-validation';
import { samePinnedSkill, skillKey, validPinnedSkill, type PinnedSkill, type ProjectSkill } from './skill-library';
import { profileNameKey, validProfileName } from './team-profile';

/** What counts for everybody in a project. The list never carries an account, an agent or a text that a device would run. */
export type TeamExtensionItem =
  /** Required: whoever has not allowed it on their own device starts no agents in this project until then. */
  | { kind: 'plugin'; id: string; name: string; version: string; required?: true }
  /** Only the fixed source. Every device loads the text from its author and compares it. */
  | { kind: 'agent-skill' } & PinnedSkill
  | { kind: 'role'; name: string; mission: string; mode: Exclude<RoleMode, 'required'> }
  | { kind: 'skill'; role: SpecialistRole; criteria: string[]; source: ReviewSkill['source']; origin: string | null };
export type TeamExtensionKind = TeamExtensionItem['kind'];
export type TeamExtensionScope = { workspaceId: string; projectId: string; expectedMemberId: string };
/** `expected` is the stamp of the entry this person looked at, or null for a new one. */
export type TeamExtensionOperation =
  | { action: 'read' }
  | { action: 'put'; item: TeamExtensionItem; expected: string | null }
  | { action: 'remove'; kind: TeamExtensionKind; key: string; expected: string };
/** What the own device says about the plugins the project requires. Older team servers do not know it. */
export type PluginConsentOperation = { action: 'consents' } | { action: 'consent'; plugin: string; version: string; given: boolean };
export type PluginConsentRequest = TeamExtensionScope & { operation: PluginConsentOperation };
export type PluginConsent = { id: string; version: string; given: boolean; /** Names of those who are still paused. Only for owners and admins. */ waiting: string[] };
/** `exempt`: the owner decides about the plugins and is never held up by them. */
export type PluginConsentList = TeamExtensionScope & { exempt: boolean; plugins: PluginConsent[] };
/** `here`: allowed on this device as well. */
export type PluginDuty = { exempt: boolean; plugins: (PluginConsent & { here: boolean })[] };
export const pausedPlugins = (duty: PluginDuty | undefined) => !duty || duty.exempt ? [] : duty.plugins.filter(plugin => !plugin.here || !plugin.given);
export type TeamExtensionRequest = TeamExtensionScope & { operation: TeamExtensionOperation };
export type TeamExtensionEntry = {
  item: TeamExtensionItem; stamp: string; addedBy: string | null; updatedAt: number; canEdit: boolean;
};
export type TeamExtensionList = TeamExtensionScope & { canAdd: boolean; entries: TeamExtensionEntry[] };
export type TeamExtensionResult = { list: TeamExtensionList; hidden: number; duty?: PluginDuty; skills?: ProjectSkill[] } |
  { error: 'unsupported' | 'changed' | 'unsafe' | 'full' | 'denied' | 'failed' };

export const teamExtensionLimit = 40;
export const teamExtensionBytes = 12 * 1024;
export const teamExtensionConflict = 'Team data changed. Reload before retrying.';
export const teamExtensionFull = 'Project extension limit reached.';
export const teamExtensionUnsafe = 'Project extension contains private content.';
export const teamExtensionUnsupported = 'This team server has no project extensions yet.';
export const pluginConsentMissing = 'A plugin this project requires is not allowed on this device yet.';
/** The same for the person who wanted to start an agent. */
export const pluginPaused = 'Dieses Projekt verlangt ein Plugin, das du noch nicht erlaubt hast. Öffne „Erweiterungen“ und erlaube es, dann kannst du hier wieder Agenten starten.';
const kinds: readonly TeamExtensionKind[] = ['plugin', 'agent-skill', 'role', 'skill'];

function exact(value: unknown, fields: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}
const slug = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+){0,7}$/.test(value) && value.length <= 64;
const version = (value: unknown): value is string => typeof value === 'string' && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(value);
const plain = (value: string) => value === value.trim() && !/[\0-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]|\p{Cs}/u.test(value);
/** Only a fixed revision of a public file. A branch could later show something else. */
const fixedOrigin = (value: unknown) => typeof value === 'string' && value.length <= 480 &&
  /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\/blob\/[a-f0-9]{40}\/(?:[A-Za-z0-9_.-]+\/){0,14}SKILL\.md$/.test(value);

export function validTeamExtensionItem(value: unknown): value is TeamExtensionItem {
  if (exact(value, ['kind', 'id', 'name', 'version']) || exact(value, ['kind', 'id', 'name', 'version', 'required']) && value.required === true) {
    return value.kind === 'plugin' && slug(value.id) && validProfileName(value.name) && value.name.length <= 64 &&
      version(value.version);
  }
  if (exact(value, ['kind', 'title', 'repository', 'revision', 'path', 'files', 'digest', 'license'])) return value.kind === 'agent-skill' && validPinnedSkill(value);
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

/** One entry per plugin, per role name, per set of questions and per skill. */
export function teamExtensionKey(item: TeamExtensionItem): string {
  return item.kind === 'plugin' ? item.id : item.kind === 'agent-skill' ? skillKey(item) : item.kind === 'role' ? profileNameKey(item.name) : item.role;
}

/** Field order does not count. */
export function sameTeamExtension(a: TeamExtensionItem, b: TeamExtensionItem): boolean {
  if (a.kind === 'plugin') return b.kind === 'plugin' && a.id === b.id && a.name === b.name && a.version === b.version && a.required === b.required;
  if (a.kind === 'agent-skill') return b.kind === 'agent-skill' && samePinnedSkill(a, b);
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

export const isPluginConsent = (value: unknown): value is PluginConsentRequest => !!value && typeof value === 'object' && 'operation' in value && !!value.operation && typeof value.operation === 'object'
  && 'action' in value.operation && (value.operation.action === 'consents' || value.operation.action === 'consent');
export function checkedPluginConsentRequest(value: unknown): PluginConsentRequest {
  const op = exact(value, ['workspaceId', 'projectId', 'expectedMemberId', 'operation']) && [value.workspaceId, value.projectId, value.expectedMemberId].every(uuid) ? value.operation : null;
  if (!(exact(op, ['action']) && op.action === 'consents' || exact(op, ['action', 'plugin', 'version', 'given']) && op.action === 'consent' && slug(op.plugin) &&
    version(op.version) && typeof op.given === 'boolean')) throw Error('Invalid request body');
  return value as PluginConsentRequest;
}
export function checkedPluginConsents(value: unknown, input: TeamExtensionScope): PluginConsentList {
  if (!exact(value, ['workspaceId', 'projectId', 'expectedMemberId', 'exempt', 'plugins']) || typeof value.exempt !== 'boolean' || value.workspaceId !== input.workspaceId || value.projectId !== input.projectId ||
    value.expectedMemberId !== input.expectedMemberId || !Array.isArray(value.plugins) || value.plugins.length > teamExtensionLimit ||
    value.plugins.some(item => !exact(item, ['id', 'version', 'given', 'waiting']) || !slug(item.id) || !version(item.version) || typeof item.given !== 'boolean' ||
      !Array.isArray(item.waiting) || item.waiting.length > 500 || !item.waiting.every(validProfileName))) throw Error('Invalid plugin list.');
  return value as PluginConsentList;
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
