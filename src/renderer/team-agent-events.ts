import type { TeamActiveMemberRunPage, TeamMemberRunEvent } from '../main/team-workspace';
import { MEMBER_RUN_STALE_AFTER_MS } from '../shared/member-run-freshness';
import type { AgentFeedItem, FeedState } from './agent-feed-types';
import type { TeamReadScope } from './components/useTeamProjectRead';
import type { LanguagePreference } from './language';
import { projectActivityText, type ActivityLabels } from './team-project-language';

type Status = [FeedState, keyof ActivityLabels];
const transitions: Record<TeamMemberRunEvent['kind'], Status> = {
  reserved: ['update', 'reserved'], dispatching: ['update', 'dispatching'], running: ['update', 'running'],
  succeeded: ['finished', 'succeeded'], failed: ['attention', 'error'], cancelled: ['stopped', 'cancelled'],
  expired: ['attention', 'expired'], stop_requested: ['attention', 'pending'], owner_resolved: ['update', 'resolved'],
};
const closed = new Set(['succeeded', 'failed', 'cancelled', 'expired', 'owner_resolved']);

export interface TeamFeedFact {
  id: string;
  projectId: string;
  cardId: string;
  cardTitle: string;
  runId: string;
  worker?: string;
  personId?: string;
  starting?: boolean;
  at: string;
  state: FeedState;
  label: keyof ActivityLabels;
  detail?: 'movedAfter' | 'moved';
  reviewMovedAt?: string;
  superseded?: boolean;
  canOpenCard: boolean;
}

/** One status per run. Only coordinator transitions can confirm an outcome. A heartbeat can
 * establish freshness but must not generate a new unread event every time the device checks in. */
export function teamAgentEvents(scope: Required<TeamReadScope>, events: TeamMemberRunEvent[],
  active: TeamActiveMemberRunPage, elapsed: number): TeamFeedFact[] {
  const { workspaceId, projectId, expectedMemberId } = scope;
  const observed = Date.parse(active.observedAt);
  const valid = (time: string) => Date.parse(time) <= observed;
  if (!Number.isFinite(observed) || elapsed < 0) throw Error();
  const last = new Map<string, TeamMemberRunEvent>();
  const workers = new Map<string, { cardId: string; actorId: string; actorName: string }>();
  const stops = new Map<string, string>();
  const worker = (source: { runId: string; cardId: string; actorId: string; actorName: string }) => {
    const prior = workers.get(source.runId);
    if (prior && (prior.cardId !== source.cardId || prior.actorId !== source.actorId)) throw Error();
    workers.set(source.runId, source);
  };
  for (const check of active.checkpoints ?? []) {
    if (check.projectId !== projectId || !valid(check.reportedAt)) throw Error();
    worker(check);
  }
  for (const event of events) {
    const prior = last.get(event.runId);
    if (event.projectId !== projectId || !valid(event.occurredAt) ||
      prior && (prior.cardId !== event.cardId || closed.has(prior.kind) || prior.sequence >= event.sequence)) throw Error();
    // A stop or owner resolution identifies the administrator, not the worker.
    if (event.kind === 'stop_requested') stops.set(event.runId, event.occurredAt);
    else if (event.kind !== 'owner_resolved') worker(event);
    last.set(event.runId, event);
  }

  const live = new Map(active.runs.map(run => [run.runId, run]));
  const facts: TeamFeedFact[] = [];
  for (const runId of new Set([...last.keys(), ...live.keys()])) {
    const event = last.get(runId);
    const run = live.get(runId);
    const { cardId, cardTitle } = run ?? event!;
    const known = workers.get(runId);
    if (event && event.cardId !== cardId || known && known.cardId !== cardId) throw Error();
    if (run) {
      if ('projectId' in run && run.projectId !== projectId) throw Error();
      worker(run);
    }
    const ended = event && closed.has(event.kind);
    const stop = run?.stopRequestedAt ?? stops.get(runId);
    let at = event?.occurredAt ?? run!.updatedAt;
    // A failure after a request to stop is what was asked for.
    let [state, label]: Status = event?.kind === 'failed' && stop ? ['stopped', 'stopped'] : transitions[event?.kind ?? run!.state];
    if (!ended && stop) {
      if (!valid(stop)) throw Error();
      state = 'attention'; label = 'pending'; at = stop;
    } else if (!ended && run) {
      if (!valid(run.updatedAt)) throw Error();
      const age = observed - Date.parse(run.updatedAt) + elapsed;
      if (age > MEMBER_RUN_STALE_AFTER_MS) {
        state = 'attention'; label = 'staleRun'; at = run.updatedAt;
      } else {
        [state, label] = run.state === 'running' ? ['running', 'active'] : transitions[run.state];
        if (event?.kind !== run.state) at = run.updatedAt;
      }
    }
    const move = event?.kind === 'succeeded' ? event.reviewMove : undefined;
    const reviewed = move && valid(move.movedAt) && Date.parse(move.movedAt) >= Date.parse(at);
    facts.push({
      id: ['team', workspaceId, projectId, expectedMemberId, runId, label].join(':'),
      projectId, runId, cardId, cardTitle, worker: workers.get(runId)?.actorName, personId: workers.get(runId)?.actorId, at, state, label,
      ...((label === 'reserved' || label === 'dispatching') && { starting: true }),
      ...(reviewed && { detail: move.afterGroupCheck ? 'movedAfter' : 'moved',
        reviewMovedAt: new Date(move.movedAt).toISOString() }),
      // Active reports are read from a scoped endpoint. A deep link also needs an explicit project receipt.
      canOpenCard: !!event || !!known,
    });
  }
  facts.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) ||
    (last.get(b.runId)?.sequence ?? 0) - (last.get(a.runId)?.sequence ?? 0));
  const seen = new Set<string>();
  for (const fact of facts) {
    if (seen.has(fact.cardId)) fact.superseded = true;
    seen.add(fact.cardId);
    // Date the update by its receipt only after choosing the current attempt.
    // A delayed review of an earlier run must never replace a newer run.
    if (fact.reviewMovedAt) fact.at = fact.reviewMovedAt;
  }
  return facts.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function teamAgentItems(facts: TeamFeedFact[], language: LanguagePreference): AgentFeedItem[] {
  const t = projectActivityText[language];
  return facts.map(({ worker, label, detail, ...fields }) => ({
    ...fields, source: 'team', agentName: worker ?? t.coordinator, label: t[label],
    ...(detail ? { detail: t[detail] } : {}),
  }));
}
