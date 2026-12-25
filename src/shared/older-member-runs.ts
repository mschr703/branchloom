import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { TeamMemberRunEvent } from '../main/team-workspace';

type Board = Pick<CollaborativeTeamBoard, 'recentMemberRuns'>;
/** The team server sends no more than this many ended runs along with a board. */
export const BOARD_RUNS = 5;

/** A board together with the ended runs that its events still know. Otherwise a finished card looks untouched after five other runs. */
export async function withOlderRuns<Shown extends Board>(board: Shown, events: () => Promise<{ events: readonly TeamMemberRunEvent[] }>): Promise<Shown> {
  const recent = board.recentMemberRuns ?? [];
  if (recent.length < BOARD_RUNS) return board;
  let older: Awaited<ReturnType<typeof events>>;
  // Then the board alone has to do.
  try { older = await events(); } catch { return board; }
  const known = new Set(recent.map(run => run.runId));
  return { ...board, recentMemberRuns: [...recent, ...older.events.flatMap(({ kind, runId, cardId, actorId, actorName, occurredAt }) =>
    (kind === 'succeeded' || kind === 'failed') && !known.has(runId) ? [{ runId, cardId, actorId, actorName, state: kind, updatedAt: occurredAt, exitCode: null }] : [])] };
}
