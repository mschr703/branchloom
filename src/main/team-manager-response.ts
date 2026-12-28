import { validConflict } from '../shared/team-conflict';
import { TEAM_AGREEMENT_LIMIT, TEAM_CARD_LIMIT, TEAM_HISTORY_LIMIT, TEAM_MESSAGE_LIMIT } from '../shared/team-coordination';
import { validManagerCheck, validManagerId } from '../shared/team-manager-check-validation';
import type { TeamManagerCheck, TeamManagerCoordinationOverview, TeamManagerGroupStatus, TeamManagerProposal,
  TeamManagerRunStatus, TeamManagerScope } from '../shared/team-manager-coordination';
import { checkedCoordinationText } from './team-coordination';
import { validManagerJointChecks } from '../shared/team-manager-joint-checks';
import { checkedWorkAreas } from '../shared/team-work-areas';

function invalid(): never { throw new Error('Ungültige Team-Manager-Antwort.'); }

function record(value: unknown, fields: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
    Object.keys(value).some((key) => !fields.includes(key))) invalid();
  return value as Record<string, unknown>;
}

function text(value: unknown, limit: number) {
  try { return checkedCoordinationText(value, limit); } catch { return invalid(); }
}

function count(value: unknown, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) invalid();
  return value;
}

function uniqueId(value: unknown, seen: Set<string>) {
  if (!validManagerId(value) || seen.has(value.toLowerCase())) invalid();
  seen.add(value.toLowerCase());
  return value;
}

function selection(group: Record<string, unknown>, assigned: Set<string>, stale = false) {
  if (!Array.isArray(group.cardIds) || group.cardIds.length < 2 || group.cardIds.length > TEAM_CARD_LIMIT) invalid();
  const cardIds = Array.from(group.cardIds, (id) => uniqueId(id, assigned));
  const expected = record(group.expectedCards, cardIds);
  if (!stale && Object.keys(expected).length !== cardIds.length) invalid();
  const expectedCards = Object.fromEntries(Object.entries(expected).map(([id, revision]) => [id, count(revision)]));
  return { cardIds, expectedCards, agreement: text(group.agreement, TEAM_AGREEMENT_LIMIT) };
}

export function checkedManagerProposals(value: unknown, source: TeamManagerProposal['source']): TeamManagerProposal[] {
  if (!Array.isArray(value) || value.length > 8 || (source !== 'manager' && source !== 'evidence')) invalid();
  const assigned = new Set<string>();
  return Array.from(value, (entry) => {
    const item = record(entry, ['cardIds', 'expectedCards', 'agreement', 'reason', 'source',
      ...(source === 'manager' ? ['suggestedPredecessorId'] : [])]);
    if (item.source !== source) invalid();
    const pair = selection(item, assigned);
    const result = { ...pair, reason: text(item.reason, TEAM_MESSAGE_LIMIT), source };
    if (!Object.hasOwn(item, 'suggestedPredecessorId')) return result;
    if (pair.cardIds.length !== 2 || !validManagerId(item.suggestedPredecessorId)
      || !pair.cardIds.includes(item.suggestedPredecessorId)) invalid();
    return { ...result, suggestedPredecessorId: item.suggestedPredecessorId };
  });
}

function checkedRun(value: unknown, remaining: Set<string>, seenRuns: Set<string>, hasCheck: boolean): TeamManagerRunStatus {
  const item = record(value, ['cardId', 'runId', 'state', 'at', 'digest']);
  const { cardId, state, at, digest } = item;
  if (!validManagerId(cardId) || !remaining.delete(cardId)) invalid();
  if (Object.hasOwn(item, 'digest') && (!hasCheck || state !== 'finished' ||
    typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest))) invalid();
  if (state === 'waiting') {
    if (item.runId !== null || at !== null) invalid();
    return { cardId, state, runId: null, at: null };
  }
  if (state !== 'running' && state !== 'uncertain' && state !== 'finished' && state !== 'failed') invalid();
  const runId = uniqueId(item.runId, seenRuns);
  // A removed historical session can leave a failed binding without a timestamp.
  if (at === null && state === 'failed') return { cardId, state, runId, at };
  if (typeof at !== 'string' || at.length > 40 || !Number.isFinite(Date.parse(at)) || new Date(at).toISOString() !== at) invalid();
  return { cardId, state, runId, at, ...(typeof digest === 'string' ? { digest } : {}) };
}

/** Match managerGroupResult's precedence. Only a checked pair with two actual receipts can pass. */
function checkedState(group: TeamManagerGroupStatus) {
  const { runs, state } = group;
  const failed = runs.some((run) => run.state === 'failed');
  const running = runs.some((run) => run.state === 'running');
  const waiting = runs.some((run) => run.state === 'waiting');
  if (group.combinedTest) {
    if (group.stale || group.combinedTest.state !== state || runs.some((r) => r.state !== 'finished'
      || (group.check && !r.digest) || !r.at || r.at > group.combinedTest!.at)) invalid();
    return;
  }
  if (running && !group.locked) invalid();
  if (runs.some((run) => run.state === 'uncertain') && (!group.locked || state !== 'blocked')) invalid();
  if (state === 'blocked') return;
  if (group.stale) invalid();
  if (failed || running || waiting) {
    if (state !== (failed ? 'failed' : running ? 'running' : 'waiting')) invalid();
    return;
  }
  if (state === 'unchecked') return;
  if (!group.check || (state !== 'failed' && state !== 'passed')) invalid();
  if (state === 'passed' && !runs.every((run) => run.digest)) invalid();
}

/** Copy only the bounded projection. No private proofs, result payloads or unrecognized server fields reach IPC. */
export function checkedManagerOverview(value: unknown, scope: TeamManagerScope & { expectedMemberId?: string; includeWorkAreas?: true }): TeamManagerCoordinationOverview {
  const item = record(value, ['workspaceId', 'projectId', 'canManage', 'canAnalyze', 'truncated', 'proposals', 'groups', 'workAreas']);
  const { workspaceId, projectId, canManage, canAnalyze, truncated } = item;
  if (!validManagerId(workspaceId) || !validManagerId(projectId) || workspaceId !== scope.workspaceId ||
    projectId !== scope.projectId || typeof canManage !== 'boolean' || typeof canAnalyze !== 'boolean' ||
    (canAnalyze && !canManage) || typeof truncated !== 'boolean' || !Array.isArray(item.groups) ||
    item.groups.length > 40 || (truncated && item.groups.length !== 40)) invalid();
  const proposals = checkedManagerProposals(item.proposals, 'evidence');
  const assigned = new Set(proposals.flatMap((p) => p.cardIds.map((id) => id.toLowerCase())));
  const seenGroups = new Set<string>(), seenRuns = new Set<string>();
  const groups = Array.from(item.groups, (entry) => {
    const group = record(entry, ['groupId', 'revision', 'cardIds', 'expectedCards', 'expectedMessages', 'agreement',
      'locked', 'stale', 'check', 'runs', 'state', 'detail', 'combinedTest', 'sharedChecks', 'conflict']);
    const { stale, locked, state } = group;
    if (typeof stale !== 'boolean' || typeof locked !== 'boolean' ||
      (state !== 'waiting' && state !== 'running' && state !== 'blocked' &&
        state !== 'unchecked' && state !== 'passed' && state !== 'failed')) invalid();
    const selected = selection(group, assigned, stale);
    let check: TeamManagerCheck | undefined;
    if (Object.hasOwn(group, 'check')) {
      if (selected.cardIds.length !== 2 || !validManagerCheck(group.check, selected.cardIds)) invalid();
      check = { ...group.check };
    }
    const remaining = new Set(selected.cardIds);
    if (!Array.isArray(group.runs) || group.runs.length !== remaining.size) invalid();
    const runs = Array.from(group.runs, (run) => checkedRun(run, remaining, seenRuns, Boolean(check)));
    const result: TeamManagerGroupStatus = { ...selected, stale, locked, state, runs,
      groupId: uniqueId(group.groupId, seenGroups), revision: count(group.revision, 1),
      expectedMessages: count(group.expectedMessages, 0, TEAM_HISTORY_LIMIT), detail: text(group.detail, TEAM_MESSAGE_LIMIT),
      ...(check ? { check } : {}) };
    if (Object.hasOwn(group, 'combinedTest')) {
      const { state, head, at, detail } = record(group.combinedTest, ['state', 'head', 'at', 'detail']);
      if ((state !== 'passed' && state !== 'failed') || typeof head !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)
        || typeof at !== 'string' || !Number.isFinite(Date.parse(at)) || new Date(at).toISOString() !== at
        || detail !== result.detail) invalid();
      result.combinedTest = { state, head, at, detail };
    }
    checkedState(result);
    if (Object.hasOwn(group, 'conflict')) {
      if (stale || result.expectedMessages < 2 || !validConflict(group.conflict, result.cardIds)) invalid();
      if (group.conflict.measurements !== 'missing' && check?.kind !== 'join-point') invalid();
      text(group.conflict.first, TEAM_MESSAGE_LIMIT);
      text(group.conflict.second, TEAM_MESSAGE_LIMIT);
      for (const topic of group.conflict.topics) if (topic) text(topic, 40);
      result.conflict = structuredClone(group.conflict);
    }
    if (Object.hasOwn(group, 'sharedChecks')) {
      if (stale || locked || result.combinedTest || result.state !== (check ? 'passed' : 'unchecked') ||
        runs.some(run => run.state !== 'finished') || !validManagerJointChecks(group.sharedChecks, !!check)) invalid();
      result.sharedChecks = structuredClone(group.sharedChecks);
    }
    return result;
  });
  const workAreas = Object.hasOwn(item, 'workAreas') ? checkedWorkAreas(item.workAreas, scope) : undefined;
  if (workAreas && (scope.includeWorkAreas !== true || (workAreas.canManage && !canManage))) invalid();
  return { workspaceId, projectId, canManage, canAnalyze, truncated, proposals, groups, ...(workAreas && { workAreas }) };
}
