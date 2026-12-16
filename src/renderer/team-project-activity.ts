import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { TeamActiveMemberRunPage, TeamMemberRunEvent } from '../main/team-workspace';
import { MEMBER_RUN_STALE_AFTER_MS } from '../shared/member-run-freshness';
import type { JointOverview } from '../shared/team-joint-result';
import type { ReviewBaseHistory } from '../shared/team-review-base';
import type { TeamManagerCoordinationOverview, TeamManagerGroupStatus } from '../shared/team-manager-coordination';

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
  runId?: string;
  commit?: string;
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

/** Match the six-character board references. In sorted order only neighbours can share a longer prefix. */
export function activityCardNumbers(cards: Board['cards']) {
  const ids = cards.map(card => card.id).sort();
  return new Map(ids.map((id, i) => {
    let length = 6;
    while (length < id.length && (ids[i - 1]?.startsWith(id.slice(0, length)) ||
      ids[i + 1]?.startsWith(id.slice(0, length)))) length++;
    return [id, '#' + id.slice(0, length)];
  }));
}

const labels: Record<Kind, [ActivityTone, string]> = {
  reserved: ['start', 'Start reserviert'],
  dispatching: ['start', 'Start übernommen'],
  running: ['report', 'Lauf gemeldet'],
  succeeded: ['success', 'Erfolg gemeldet'],
  failed: ['failed', 'Fehler gemeldet'],
  cancelled: ['attention', 'Vor dem Start abgebrochen'],
  expired: ['attention', 'Reservierung abgelaufen'],
  stop_requested: ['attention', 'Stopp angefordert'],
  owner_resolved: ['attention', 'Ungewissen Lauf als Owner geklärt'],
};
const terminal = new Set<Kind>(['succeeded', 'failed', 'cancelled', 'expired', 'owner_resolved']);
const workerReport = (kind: Kind) => kind !== 'owner_resolved' && kind !== 'stop_requested';
export const validOid = (head: string) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head) && !/^0+$/.test(head);
const validTime = (at: number, observed: number) => Number.isFinite(at) && at <= observed;

export function currentRead(started: number, now: number): boolean {
  const age = now - started;
  return age >= 0 && age <= MEMBER_RUN_STALE_AFTER_MS;
}

/** All source times are on the coordinator clock. Local wall time is used only for elapsed time since the read started. */
export function projectHistory(history: ProjectHistory, board: Board, memberId: string, elapsed: number): ProjectEvent[] {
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
    const [tone, title] = labels[kind];
    const record: ProjectEvent = {
      id: 'event-' + sequence, at, tone, title, source: 'Koordinator #' + sequence, cardIds: [cardId], runId,
      actor: { id: actorId, name: actorName }, ownRun: workerReport(kind) && memberId === actorId ? runId : undefined,
    };
    entries.push(record);
    reported.set(runId, record);
    if (kind === 'stop_requested') stops.set(runId, at);
    if (kind === 'succeeded' && reviewMove) {
      const moved = Date.parse(reviewMove.movedAt);
      if (validTime(moved, observed) && moved >= at) entries.push({
        id: 'move-' + sequence, at: moved, tone: 'review', cardIds: [cardId], runId,
        title: reviewMove.afterGroupCheck ? 'Nach gemeinsamer Prüfung in Review' : 'In Review verschoben',
        source: 'Kartenrevision ' + reviewMove.committedRevision + ' · Meldung #' + sequence,
      });
    }
  }
  for (const check of active.checkpoints ?? []) {
    const at = Date.parse(check.reportedAt);
    if (!visible.has(check.cardId) || !validTime(at, Date.parse(active.observedAt))) continue;
    const record: ProjectEvent = {
      id: 'device-' + check.sourceId, at, tone: 'report', title: 'Gerät meldete laufenden Agenten',
      source: 'Gerätemeldung G#' + check.sourceId, actor: { id: check.actorId, name: check.actorName },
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
    const title = current === 'stopping' ? 'Stopp angefordert · Bestätigung offen'
      : current === 'uncertain' ? 'Zustand ungewiss · keine aktuelle Meldung'
      : run.state === 'running' ? 'Laufend gemeldet' : labels[run.state][1];
    const previous = reported.get(run.runId);
    if (previous?.at === at && previous.cardIds[0] === run.cardId) {
      previous.current = current;
      previous.title = title;
      if (current !== 'fresh') previous.tone = 'attention';
    } else {
      entries.push({
        id: 'active-' + run.runId, at, title, current, tone: current === 'fresh' ? labels[run.state][0] : 'attention',
        cardIds: [run.cardId], runId: run.runId, source: 'Letzte Meldung zum offenen Lauf',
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

const complete = (group: TeamManagerGroupStatus) => !group.stale && !group.locked &&
  group.runs.length === group.cardIds.length && group.cardIds.every(id =>
    group.runs.some(run => run.cardId === id && run.runId && run.state === 'finished'));

export function combinedTests(overview: TeamManagerCoordinationOverview): TeamGitEvent[] {
  return overview.groups.flatMap(group => {
    const test = group.combinedTest;
    if (!test || !complete(group) || !validOid(test.head) || group.state !== test.state) return [];
    return [{
      id: 'test-' + group.groupId + '-' + test.head, at: Date.parse(test.at), commit: test.head,
      sources: group.runs.map(run => ({ cardId: run.cardId, runId: run.runId! })),
      cardIds: group.cardIds, tone: test.state === 'passed' ? 'git' : 'failed',
      title: test.state === 'passed' ? 'Gemeinsamer npm-Test bestanden' : 'Gemeinsamer npm-Test fehlgeschlagen',
      source: 'Testbeleg am gemeinsamen Git-Stand',
    }];
  });
}

/** A board hint is not an authorization or a Git result. Only re-read currently advertised groups. */
export function reportTargets(overview: TeamManagerCoordinationOverview, board: Board) {
  const cards = new Map(board.cards.map(card => [card.id, card.coordination]));
  return overview.groups.flatMap(group => {
    if (!complete(group) || !(group.state === 'passed' || group.state === 'unchecked' && !group.check)) return [];
    const sharedAt = cards.get(group.cardIds[0]!)?.reportSharedAt;
    if (!sharedAt || !Number.isFinite(Date.parse(sharedAt)) || !group.cardIds.every(id =>
      cards.get(id)?.id === group.groupId && cards.get(id)?.reportSharedAt === sharedAt)) return [];
    return [{ group, sharedAt }];
  }).sort((a, b) => Date.parse(b.sharedAt) - Date.parse(a.sharedAt));
}

export function sharedGitReport(value: JointOverview, overview: TeamManagerCoordinationOverview,
  memberId: string, { group, sharedAt }: ReturnType<typeof reportTargets>[number]): TeamGitEvent | null {
  const { report } = value;
  if (!report || !value.fingerprint || report.sharedAt !== sharedAt || !validOid(report.commit) ||
    value.memberId !== memberId || value.workspaceId !== overview.workspaceId || value.projectId !== overview.projectId ||
    value.groupId !== group.groupId || value.revision !== group.revision || value.parts.length !== group.runs.length ||
    !group.runs.every(run => value.parts.some(part => part.cardId === run.cardId && part.runId === run.runId && part.sharedAt)))
    return null;
  const title = { 'fields-passed': 'JSON-Test bestanden', 'fields-failed': 'JSON-Test fehlgeschlagen',
    assembled: 'Git-Kopie erstellt' }[report.outcome];
  return { id: 'owner-' + group.groupId + '-' + report.commit, at: Date.parse(sharedAt), cardIds: group.cardIds,
    sources: value.parts.map(({ cardId, runId, actorId }) => ({ cardId, runId, actorId })),
    reportBase: validOid(value.baseCommit) ? value.baseCommit : undefined,
    commit: report.commit, tone: report.outcome === 'fields-failed' ? 'failed' : 'git',
    title, source: 'Vom Owner geteilter Prüfbericht' };
}

/** Only this project-scoped record confirms adoption. File shares and the current base may already have changed. */
export function adoptedBases(history: ReviewBaseHistory, projectId: string, board: Board): TeamGitEvent[] {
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
      title: 'Prüfstand als Projektbasis übernommen', source: 'Basisrevision ' + revision });
  }
  return events;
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
export function activityLanes({ from, to, points }: ReturnType<typeof activityWindow>, width: number) {
  const lanes = new Map<string, ActivityLane>();
  for (const point of [...points].reverse()) {
    const actor = point.actor;
    const id = actor ? 'member-' + actor.id : point.tone === 'base' ? 'base' : point.commit ? 'checks' : 'system';
    const title = actor?.name ?? (point.tone === 'base' ? 'Projektbasis' : point.commit ? 'Prüfungen' : 'Koordinator');
    const lane: ActivityLane = lanes.get(id) ?? { id, title, clusters: [], points: [] };
    const x = (point.at - from) / (to - from);
    lane.points.push(x);
    const previous = lane.clusters.at(-1);
    if (previous && (x - previous.x) * width < 44) previous.items.push(point);
    else lane.clusters.push({ x, items: [point] });
    lanes.set(id, lane);
  }
  return [...lanes.values()].sort((a, b) => Number(b.id.startsWith('member-')) - Number(a.id.startsWith('member-')) ||
    a.title.localeCompare(b.title, 'de') || a.id.localeCompare(b.id));
}
