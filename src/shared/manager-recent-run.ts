import type { CollaborativeTeamBoard } from '../main/team-remote-client';

/** Never surface an older failure once a newer report or a new attempt supersedes it. */
export function recentReport(board: CollaborativeTeamBoard, card: CollaborativeTeamBoard['cards'][number]) {
  if (card.memberRun || card.runningSince || card.completedAt) return;
  const rows = board.recentMemberRuns.filter(row => row.cardId === card.id);
  const observed = Date.parse(board.observedAt);
  if (!Number.isFinite(observed) || rows.some(row => !Number.isFinite(Date.parse(row.updatedAt))
    || Date.parse(row.updatedAt) > observed)) return;
  const [last, older] = rows.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  if (last && observed - Date.parse(last.updatedAt) <= 24 * 60 * 60_000
    && (!older || Date.parse(last.updatedAt) > Date.parse(older.updatedAt))) return last;
}

export function recentFailure(board: CollaborativeTeamBoard, card: CollaborativeTeamBoard['cards'][number]) {
  const report = recentReport(board, card);
  // Nobody has to look into a run that somebody stopped.
  return report?.state === 'failed' && !report.stopRequestedAt ? report : undefined;
}
