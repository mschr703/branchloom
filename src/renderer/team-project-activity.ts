import { projectActivityText, type ActivityLabels } from './team-project-language';
import { codexTokenUsage, type LocalTeamUsagePage } from '../shared/usage';
import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { TeamActiveMemberRunPage, TeamMemberRunEvent } from '../main/team-workspace';
import { MEMBER_RUN_STALE_AFTER_MS } from '../shared/member-run-freshness';
import type { JointOverview } from '../shared/team-joint-result';
import { validJointCheckStatus, type JointCheckStatus } from '../shared/team-joint-check-status';
import type { ReviewBaseHistory } from '../shared/team-review-base';
import type { TeamManagerCoordinationOverview, TeamManagerGroupStatus } from '../shared/team-manager-coordination';

import { jointTest, mayHaveReport, reportTime, validOid } from './team-manager-evidence';

type Board = Pick<CollaborativeTeamBoard, 'cards' | 'observedAt' | 'recentMemberRuns'>;
type Kind = TeamMemberRunEvent['kind'];
export type ActivityTone = 'start' | 'report' | 'success' | 'attention' | 'failed' | 'review' | 'git' | 'base';
export interface ProjectEvent {
  id: string;
  at: number;
  tone: ActivityTone;
  title: string;
  source: string;
  cardIds: string[];
  actor?: { id: string; name: string };
  /** Only a worker report identifies the owner of the run. */
  ownRun?: string;
  /** A local inspection can be requested. The coordinator and this device must still confirm this exact run. */
  inspectable?: boolean;
  runId?: string;
  commit?: string;
  /** Only the explicitly shared, text-free counts for this report. Never the local observations. */
  checks?: JointCheckStatus;
  current?: 'fresh' | 'uncertain' | 'stopping';
}

export interface ProjectHistory {
  events: TeamMemberRunEvent[];
  hasMore: boolean;
  active: TeamActiveMemberRunPage;
}

/** Git evidence keeps the original run IDs. Later runs on the same cards have different actors. */
export interface TeamGitEvent extends ProjectEvent {
  commit: string;
  sources: Array<{ cardId: string; runId: string; actorId?: string }>;
  revision?: number;
  reportBase?: string;
}

const labels: Record<Kind, [ActivityTone, keyof ActivityLabels]> = {
  reserved: ['start', 'reserved'],
  dispatching: ['start', 'dispatching'],
  running: ['report', 'running'],
  succeeded: ['success', 'succeeded'],
  failed: ['failed', 'error'],
  cancelled: ['attention', 'cancelled'],
  expired: ['attention', 'expired'],
  stop_requested: ['attention', 'stop'],
  owner_resolved: ['attention', 'resolved'],
};
const terminal = new Set<Kind>(['succeeded', 'failed', 'cancelled', 'expired', 'owner_resolved']);
const workerReport = (kind: Kind) => kind !== 'owner_resolved' && kind !== 'stop_requested';
export { validOid };
const validTime = (at: number, observed: number) => Number.isFinite(at) && at <= observed;

export function currentRead(started: number, now: number): boolean {
  const age = now - started;
  return age >= 0 && age <= MEMBER_RUN_STALE_AFTER_MS;
}

/** The board only contains the five most recent results project-wide. Absence there is inconclusive.
 * Newer activity on this card, in contrast, must immediately withdraw an open inspection. */
function latestSuccess(event: TeamMemberRunEvent, history: ProjectHistory, board: Board) {
  const { cardId, runId, actorId } = event;
  const card = board.cards.find(item => item.id === cardId);
  if (!card || card.memberRun || card.runningSince ||
    history.active.runs.some(run => run.cardId === cardId || run.runId === runId)) return false;
  const at = Date.parse(event.occurredAt);
  if (history.events.some(other => other !== event && (
    other.cardId === cardId && other.sequence >= event.sequence ||
    other.runId === runId && (other.cardId !== cardId || workerReport(other.kind) && other.actorId !== actorId ||
      terminal.has(other.kind))))) return false;
  if (history.active.checkpoints?.some(check => check.runId === runId
    ? check.cardId !== cardId || check.actorId !== actorId : check.cardId === cardId && Date.parse(check.reportedAt) >= at)) return false;
  return !board.recentMemberRuns.some(run => run.runId === runId
    ? run.actorId !== actorId || run.cardId !== cardId || run.state !== 'succeeded' || run.exitCode !== 0
    : run.cardId === cardId && Date.parse(run.updatedAt) >= at);
}

/** All source times are on the coordinator clock. Local wall time is used only for elapsed time since the read started. */
export function projectHistory(history: ProjectHistory, board: Board, memberId: string, elapsed: number,
  t = projectActivityText.de): ProjectEvent[] {
  const visible = new Set(board.cards.map(card => card.id));
  const { events, active } = history;
  const observed = Math.max(Date.parse(board.observedAt), Date.parse(active.observedAt));
  const entries: ProjectEvent[] = [];
  const ended = new Set(board.recentMemberRuns.map(run => run.runId));
  const stops = new Map<string, number>();
  const reported = new Map<string, ProjectEvent>();
  for (const event of events) {
    const { cardId, runId, actorId, actorName, kind, sequence, reviewMove } = event;
    if (!visible.has(cardId)) continue;
    if (terminal.has(kind)) ended.add(runId);
    const at = Date.parse(event.occurredAt);
    if (!validTime(at, observed)) continue;
    const [tone, title] = kind === 'failed' && stops.has(runId) ? ['attention', 'stopped'] as const : labels[kind];
    const record: ProjectEvent = {
      id: 'event-' + sequence, at, tone, title: t[title], source: t.coordinator + ' #' + sequence, cardIds: [cardId], runId,
      actor: { id: actorId, name: actorName }, ownRun: workerReport(kind) && memberId === actorId ? runId : undefined,
    };
    if (kind === 'succeeded' && record.ownRun && latestSuccess(event, history, board)) record.inspectable = true;
    entries.push(record);
    reported.set(runId, record);
    if (kind === 'stop_requested') stops.set(runId, at);
    if (kind === 'succeeded' && reviewMove) {
      const moved = Date.parse(reviewMove.movedAt);
      if (validTime(moved, observed) && moved >= at) entries.push({
        id: 'move-' + sequence, at: moved, tone: 'review', cardIds: [cardId], runId,
        title: reviewMove.afterGroupCheck ? t.movedAfter : t.moved,
        source: t.cardRevision + ' ' + reviewMove.committedRevision + ' · ' + t.event + ' #' + sequence,
      });
    }
  }
  for (const check of active.checkpoints ?? []) {
    const at = Date.parse(check.reportedAt);
    if (!visible.has(check.cardId) || !validTime(at, Date.parse(active.observedAt))) continue;
    const record: ProjectEvent = {
      id: 'device-' + check.sourceId, at, tone: 'report', title: t.device,
      source: t.checkpoint + ' G#' + check.sourceId, actor: { id: check.actorId, name: check.actorName },
      cardIds: [check.cardId], runId: check.runId, ownRun: check.actorId === memberId ? check.runId : undefined,
    };
    entries.push(record);
    if (at > (reported.get(check.runId)?.at ?? -Infinity)) reported.set(check.runId, record);
  }
  // An older poll must never revive a closed run or turn a stop request into a confirmed end.
  for (const run of active.runs) {
    if (!visible.has(run.cardId) || ended.has(run.runId)) continue;
    const stop = run.stopRequestedAt ? Date.parse(run.stopRequestedAt) : stops.get(run.runId);
    const updated = Date.parse(run.updatedAt);
    const at = stop ?? updated;
    const clock = Date.parse(active.observedAt);
    if (!validTime(at, observed)) continue;
    const uncertain = !validTime(updated, clock) || !currentRead(updated, Math.max(observed, clock + elapsed));
    const current = stop != null ? 'stopping' : uncertain ? 'uncertain' : 'fresh';
    const title = current === 'stopping' ? t.pending
      : current === 'uncertain' ? t.staleRun
      : run.state === 'running' ? t.active : t[labels[run.state][1]];
    const previous = reported.get(run.runId);
    if (previous?.at === at && previous.cardIds[0] === run.cardId) {
      previous.current = current;
      previous.title = title;
      if (current !== 'fresh') previous.tone = 'attention';
    } else {
      entries.push({
        id: 'active-' + run.runId, at, title, current, tone: current === 'fresh' ? labels[run.state][0] : 'attention',
        cardIds: [run.cardId], runId: run.runId, source: t.last,
        // Without a stop event the coordinator knows the worker, not who requested the stop.
        actor: stop == null ? { id: run.actorId, name: run.actorName } : undefined,
        ownRun: run.actorId === memberId ? run.runId : undefined,
      });
    }
  }
  return entries;
}

/** Drop unavailable cards before exposing links, manager hints or a test receipt. */
export function visibleCoordination(overview: TeamManagerCoordinationOverview, board: Board): TeamManagerCoordinationOverview {
  const cards = new Map(board.cards.map(card => [card.id, card]));
  const matches = (id: string, expected: Record<string, number>) =>
    cards.has(id) && Number.isSafeInteger(expected[id]) && cards.get(id)?.revision === expected[id];
  const groups = overview.groups.filter(group => {
    const linked = board.cards.filter(card => card.coordination?.id === group.groupId);
    return linked.length === group.cardIds.length && linked.every(card => {
      if (!group.cardIds.includes(card.id) || !matches(card.id, group.expectedCards)) return false;
      const run = group.runs.find(item => item.cardId === card.id);
      if (!run) return false;
      if (card.memberRun) return card.memberRun.runId === run.runId && (run.state === 'running' || run.state === 'uncertain');
      return !card.runningSince || run.state === 'running';
    });
  });
  const proposals = overview.proposals.filter(proposal => proposal.cardIds.every(id => matches(id, proposal.expectedCards)));
  return { ...overview, groups, proposals, truncated: overview.truncated || groups.length < overview.groups.length };
}

export function combinedTests(overview: TeamManagerCoordinationOverview, t = projectActivityText.de): TeamGitEvent[] {
  return overview.groups.flatMap(group => {
    const test = jointTest(group);
    if (!test) return [];
    return [{
      id: 'test-' + group.groupId + '-' + test.head, at: Date.parse(test.at), commit: test.head,
      sources: group.runs.map(run => ({ cardId: run.cardId, runId: run.runId! })),
      cardIds: group.cardIds, tone: test.state === 'passed' ? 'git' : 'failed',
      title: test.state === 'passed' ? t.npmOk : t.npmFailed,
      source: t.npm,
    }];
  });
}

/** A board hint is not an authorization or a Git result. Only re-read currently advertised groups. */
export function reportTargets(overview: TeamManagerCoordinationOverview, board: Board) {
  const cards = new Map(board.cards.map(card => [card.id, card.coordination]));
  return overview.groups.flatMap(group => {
    if (!mayHaveReport(group)) return [];
    const sharedAt = reportTime(group, cards);
    if (!sharedAt) return [];
    return [{ group, sharedAt, observedAt: Date.parse(board.observedAt) }];
  }).sort((a, b) => Date.parse(b.sharedAt) - Date.parse(a.sharedAt));
}

export function sharedGitReport(value: JointOverview, overview: TeamManagerCoordinationOverview,
  memberId: string, { group, sharedAt, observedAt }: ReturnType<typeof reportTargets>[number], t = projectActivityText.de): TeamGitEvent | null {
  const { report } = value;
  if (!report || !value.fingerprint || report.sharedAt !== sharedAt || !validOid(report.commit) ||
    value.memberId !== memberId || value.workspaceId !== overview.workspaceId || value.projectId !== overview.projectId ||
    value.groupId !== group.groupId || value.revision !== group.revision || value.parts.length !== group.runs.length ||
    !group.runs.every(run => value.parts.some(part => part.cardId === run.cardId && part.runId === run.runId && part.sharedAt)))
    return null;
  const gitTitle = { 'fields-passed': value.check?.point ? t.joinOk : t.jsonOk,
    'fields-failed': value.check?.point ? t.joinFailed : t.jsonFailed,
    assembled: t.assembled }[report.outcome];
  // The Git report survives a check withdrawal. A missing, malformed or newer summary
  // cannot make the Git result stand for a browser test.
  const status = value.checkStatus;
  const checks = validJointCheckStatus(status) && status.summary && status.sharedAt &&
    Date.parse(status.sharedAt) >= Date.parse(sharedAt) && Date.parse(status.sharedAt) <= observedAt ? status : undefined;
  const summary = checks?.summary;
  const rows = [[t.mobileCheck, summary?.route?.mobile], [t.desktopCheck, summary?.route?.desktop],
    [t.manualCheck, summary?.manual?.counts]] as const;
  const failed = rows.filter(([, counts]) => counts?.failed).map(([name]) => name);
  const pending = rows.filter(([, counts]) => counts?.open).map(([name]) => name);
  const label = failed.length ? [t.discrepancy, ...failed] : pending.length ? [t.pendingCheck, ...pending] :
    checks ? [t.sharedChecks] : [];
  // Equal Git hashes can occur in two reports. Never carry an open detail over to a different selection.
  const id = JSON.stringify(['owner', group.groupId, group.revision, value.fingerprint, sharedAt, report.commit]);
  return { id, at: Date.parse(sharedAt), cardIds: group.cardIds,
    sources: value.parts.map(({ cardId, runId, actorId }) => ({ cardId, runId, actorId })),
    reportBase: validOid(value.baseCommit) ? value.baseCommit : undefined,
    commit: report.commit, tone: report.outcome === 'fields-failed' || failed.length ? 'failed' : pending.length ? 'attention' : 'git',
    checks, title: [...label, gitTitle].join(' · '), source: t.owner };
}

/** Only this project-scoped record confirms adoption. File shares and the current base may already have changed. */
export function adoptedBases(history: ReviewBaseHistory, projectId: string, board: Board, t = projectActivityText.de): TeamGitEvent[] {
  if (history.projectId !== projectId || !Array.isArray(history.entries)) throw Error();
  const visible = new Set(board.cards.map(card => card.id));
  const revisions = new Set<number>();
  const events: TeamGitEvent[] = [];
  for (const { revision, commit, sources, adoptedAt } of history.entries) {
    const at = Date.parse(adoptedAt);
    if (!Number.isSafeInteger(revision) || revision < 2 || revisions.has(revision) || !validOid(commit) ||
      !Number.isFinite(at) || !Array.isArray(sources) || sources.length < 2 || sources.some(source => !source.runId) ||
      new Set(sources.map(source => source.runId)).size !== sources.length)
      throw Error();
    const cardIds = sources.map(source => source.cardId);
    if (new Set(cardIds).size !== cardIds.length) throw Error();
    revisions.add(revision);
    if (!cardIds.every(id => visible.has(id))) continue;
    events.push({ id: 'base-' + revision + '-' + commit, at, tone: 'base', cardIds, commit, revision, sources,
      title: t.promoted, source: t.revision + ' ' + revision });
  }
  return events;
}

export const activityStatuses = ['all', 'open', 'success', 'failed', 'attention', 'review', 'start', 'report', 'checks', 'base'] as const;
export type ActivityStatus = typeof activityStatuses[number];

export function codexReceipts(page: LocalTeamUsagePage, entries: ProjectEvent[]) {
  // A local receipt is the only provider evidence available. One without a program is older and comes from Codex. Never infer one from a profile or card assignment.
  const cards = new Map(entries.filter(item => item.ownRun && item.ownRun === item.runId && item.cardIds.length === 1)
    .map(item => [item.ownRun!, item.cardIds[0]]));
  const result = new Map<string, string>();
  if (page.truncated || new Set(page.runs.map(run => run.runId)).size !== page.runs.length) return result;
  for (const { runId, cardId, tokens, launch } of page.runs) {
    if ((launch?.provider ?? 'codex') === 'codex' && cards.get(runId) === cardId && tokens && codexTokenUsage(tokens.inputTokens, tokens.cachedInputTokens, tokens.outputTokens))
      result.set(runId, cardId);
  }
  return result;
}

export function filterActivity(entries: ProjectEvent[], board: Board, query: string, status: ActivityStatus,
  gitOnly: boolean, codex: ReadonlyMap<string, string> | undefined) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const titles = new Map(board.cards.map(card => [card.id, card.title]));
  return entries.filter(item => {
    if (gitOnly && !item.commit) return false;
    if (status === 'open' && !item.current) return false;
    if (status === 'checks' && (!item.commit || item.tone === 'base')) return false;
    if (status !== 'all' && status !== 'open' && status !== 'checks' && item.tone !== status) return false;
    if (!terms.length) return true;
    const provider = item.ownRun && codex?.get(item.ownRun) === item.cardIds[0] ? 'Codex' : '';
    const words = [item.title, item.source, item.actor?.name, item.runId, item.commit, provider,
      ...item.cardIds.flatMap(id => ['#' + id, titles.get(id)])].join(' ').toLowerCase();
    return terms.every(term => words.includes(term));
  });
}

export function activityWindow(entries: ProjectEvent[], observed: number, hours: number) {
  const points = entries.filter(entry => validTime(entry.at, observed) && (!hours || entry.at >= observed - hours * 3_600_000))
    .sort((a, b) => b.at - a.at || Number(Boolean(b.current)) - Number(Boolean(a.current)) ||
      b.id.localeCompare(a.id, 'en', { numeric: true }));
  const to = hours ? observed : points[0]?.at ?? observed;
  const from = hours ? to - hours * 3_600_000 : Math.min(points.at(-1)?.at ?? to, to - 60_000);
  return { points, from, to };
}

export interface TimeCluster { x: number; items: ProjectEvent[] }
export interface ActivityLane {
  id: string;
  title: string;
  points: number[];
  clusters: TimeCluster[];
}

/** Keep every timestamp in its exact position. Only the interactive hit areas may be grouped. */
export function activityLanes({ from, to, points }: ReturnType<typeof activityWindow>, width: number, t = projectActivityText.de) {
  const lanes = new Map<string, ActivityLane>();
  for (const point of [...points].reverse()) {
    const actor = point.actor;
    const id = actor ? 'member-' + actor.id : point.tone === 'base' ? 'base' : point.commit ? 'checks' : 'system';
    const title = actor?.name ?? (point.tone === 'base' ? t.base : point.commit ? t.checks : t.coordinator);
    const lane: ActivityLane = lanes.get(id) ?? { id, title, clusters: [], points: [] };
    const x = (point.at - from) / (to - from);
    lane.points.push(x);
    const previous = lane.clusters.at(-1);
    if (previous && (x - previous.x) * width < 44) previous.items.push(point);
    else lane.clusters.push({ x, items: [point] });
    lanes.set(id, lane);
  }
  return [...lanes.values()].sort((a, b) => Number(b.id.startsWith('member-')) - Number(a.id.startsWith('member-')) ||
    a.title.localeCompare(b.title, t.locale) || a.id.localeCompare(b.id));
}
