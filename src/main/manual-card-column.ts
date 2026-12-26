import { queueTakesFrom } from '../shared/queue-route';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';

export const MANUAL_COLUMN_REQUIRED = 'Choose a manual column in the selected project.';

/** The queue or the column can change while the person chooses a starter pack or a block. Check in the same transaction that creates the cards. */
export function requireManualColumn(store: StudioStore, projectId: string, columnId: string): void {
  const column = store.column(columnId);
  if (column.projectId !== projectId || column.autoStart || queueTakesFrom(store.projectQueue(projectId).state, column)) throw new Error(MANUAL_COLUMN_REQUIRED);
}

/** Older servers ignore manualOnly. Check their board before every send as well, including on retries. */
export async function createManualTeamCard(remote: Pick<TeamRemoteClient, 'board' | 'createCard'>, input: Parameters<TeamRemoteClient['createCard']>[0]) {
  const { workspaceId, projectId, expectedMemberId, columnId } = input;
  const board = await remote.board({ workspaceId, projectId, expectedMemberId });
  const column = board.columns.find(item => item.id === columnId);
  if (!column || column.startsAgent || queueTakesFrom(board.queueState, column)) throw new Error(MANUAL_COLUMN_REQUIRED);
  return remote.createCard({ ...input, manualOnly: true }, false);
}
