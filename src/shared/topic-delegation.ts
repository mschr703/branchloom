import type { TeamManagerGroupStatus } from './team-manager-coordination';
import { validManagerId as uuid } from './team-manager-check-validation';

export interface Delegation { now: boolean; minutes: number | null }
export interface Detail {
  groupId: string; revision: number; runs: [string, string]; commit: string; checkRevision: number; checkedAt: string;
}
export const DELIVERY_WINDOW = 60_000;
export interface Deadline {
  groupId: string; due: number | null; remaining: number; state: 'ask' | 'pending' | 'delivery' | 'wait' | 'object' | 'managed' | 'answered' | 'expired';
}
export type DetailCommand = { kind: 'detail'; rule: string; detail: Detail; timing: 'ask' | 'now' | 'later' }
  | { kind: 'settle'; id: string } | { kind: 'retire'; id: string } | { kind: 'wait'; id: string; reason: 'wait' | 'object' };

function keys(value: unknown, ...names: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === names.length
    && names.every(key => Object.hasOwn(value, key));
}
export function validDelegation(v: unknown): v is Delegation {
  return keys(v, 'now', 'minutes') && typeof v.now === 'boolean' &&
    (v.minutes === null ? v.now : typeof v.minutes === 'number' && Number.isSafeInteger(v.minutes) && v.minutes >= 1 && v.minutes <= 1440);
}
export function validDeadline(v: unknown): v is Deadline {
  return keys(v, 'groupId', 'due', 'state', 'remaining') && uuid(v.groupId) &&
    typeof v.remaining === 'number' && Number.isSafeInteger(v.remaining) &&
    (v.state === 'pending' ? v.remaining >= 1 && v.remaining <= 86_400_000 : v.remaining === 0) &&
    (v.due === null ? v.state === 'ask' || v.state === 'answered' : typeof v.due === 'number' && Number.isSafeInteger(v.due)
      && v.due > 0 && v.due < 8_640_000_000_000_000) &&
    ['ask', 'pending', 'delivery', 'wait', 'object', 'managed', 'answered', 'expired'].some(state => state === v.state);
}
export function validDetailCommand(v: unknown): v is DetailCommand {
  if (keys(v, 'kind', 'id')) return (v.kind === 'settle' || v.kind === 'retire') && uuid(v.id);
  if (keys(v, 'kind', 'id', 'reason')) return v.kind === 'wait' && uuid(v.id) && (v.reason === 'wait' || v.reason === 'object');
  if (!keys(v, 'kind', 'rule', 'detail', 'timing') || v.kind !== 'detail' || !uuid(v.rule)
      || !['ask', 'now', 'later'].some(mode => v.timing === mode)) return false;
  const item = v.detail;
  return keys(item, 'groupId', 'revision', 'runs', 'commit', 'checkRevision', 'checkedAt') && uuid(item.groupId) &&
    typeof item.revision === 'number' && Number.isSafeInteger(item.revision) && item.revision > 0 &&
    Array.isArray(item.runs) && item.runs.length === 2 && item.runs.every(uuid) && item.runs[0] !== item.runs[1] &&
    typeof item.commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(item.commit) &&
    typeof item.checkRevision === 'number' && Number.isSafeInteger(item.checkRevision) && item.checkRevision >= 0 &&
    typeof item.checkedAt === 'string' && item.checkedAt.length === 24 && Number.isFinite(Date.parse(item.checkedAt));
}

/** The server repeats this check using its own current receipts. No text can define a scope or a winner. */
export function testedDetail(group: TeamManagerGroupStatus): Detail | undefined {
  if (group.stale || group.locked || group.conflict || group.state !== 'passed' || group.check?.kind !== 'join-point' ||
      group.runs.length !== 2 || !group.runs.every(run => run.state === 'finished' && run.runId && run.digest)) return;
  const [a, b] = group.cardIds.map(id => group.runs.find(run => run.cardId === id)?.runId);
  if (!a || !b) return;
  const current = group.sharedChecks, combined = group.combinedTest;
  const base = { groupId: group.groupId, revision: group.revision, runs: [a, b] as [string, string] };
  if (combined?.state === 'passed') return { ...base, commit: combined.head, checkedAt: combined.at, checkRevision: 0 };
  if (current?.outcome !== 'fields-passed') return;
  const { manual, route } = current.status.summary;
  const counts = [...(manual ? [manual.counts] : []), ...(route ? [route.desktop, route.mobile] : [])];
  if (!counts.length || !counts.every(step => step.passed > 0 && step.failed === 0 && step.open === 0)) return;
  return { ...base, commit: current.commit, checkedAt: current.status.sharedAt, checkRevision: current.status.revision };
}
