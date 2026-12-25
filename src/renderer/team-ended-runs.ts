import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { TeamMemberRunEvent } from '../main/team-workspace';

export interface EndedRun {
  runId: string; actorId: string; actorName: string; at: string;
  /** Stopped means that somebody asked for it and that the run then ended without a result. */
  state: 'succeeded' | 'failed' | 'stopped';
}
type Board = Pick<CollaborativeTeamBoard, 'recentMemberRuns'> & { cards: readonly Pick<CollaborativeTeamBoard['cards'][number], 'id' | 'lastMemberRun'>[] };

/** How the last run of each card ended. The board only names the latest runs of the whole project, the events reach further back,
 * and a newer team server says it for every card. */
export function endedRuns(board: Board, events: readonly TeamMemberRunEvent[]): Map<string, EndedRun> {
  const asked = new Set(events.flatMap(event => event.kind === 'stop_requested' ? [event.runId] : []));
  const found = new Map<string, EndedRun>();
  const add = (cardId: string, run: Omit<EndedRun, 'state'>, state: 'succeeded' | 'failed', stopped?: string | null) => {
    const known = found.get(cardId);
    if (known && Date.parse(known.at) > Date.parse(run.at)) return;
    const { runId, actorId, actorName, at } = run;
    found.set(cardId, { runId, actorId, actorName, at, state: state === 'failed' && (stopped || asked.has(runId)) ? 'stopped' : state });
  };
  for (const event of events) if (event.kind === 'succeeded' || event.kind === 'failed') add(event.cardId, { ...event, at: event.occurredAt }, event.kind);
  const reports = [...board.recentMemberRuns ?? [], ...board.cards.flatMap(card => card.lastMemberRun ? [{ ...card.lastMemberRun, cardId: card.id }] : [])];
  for (const run of reports) add(run.cardId, { ...run, at: run.updatedAt }, run.state, run.stopRequestedAt);
  return found;
}

/** The last result that somebody handed over, unless the card went on after it. One that waits stays until the owner decided. */
export const shownResult = (card: Pick<CollaborativeTeamBoard['cards'][number], 'lastResult' | 'memberRun' | 'runningSince' | 'completedAt'>, ended?: Pick<EndedRun, 'runId' | 'at'>) => {
  const { lastResult } = card;
  if (!lastResult || card.memberRun || card.runningSince) return undefined;
  if (lastResult.decision === null) return lastResult;
  return card.completedAt || ended && ended.runId !== lastResult.runId && Date.parse(ended.at) > Date.parse(lastResult.receivedAt) ? undefined : lastResult;
};
