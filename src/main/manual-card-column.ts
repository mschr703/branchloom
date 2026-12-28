import { queueTakesFrom } from '../shared/queue-route';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';

export const MANUAL_COLUMN_REQUIRED = 'Choose a manual column in the selected project.';
export const MANUAL_CARD_UNSUPPORTED = 'Update the team server to create cards without starting agents automatically.';

/** The queue or the column can change while the person chooses a starter pack or a block. Check in the same transaction that creates the cards. */
export function requireManualColumn(store: StudioStore, projectId: string, columnId: string): void {
  const column = store.column(columnId);
  if (column.projectId !== projectId || column.autoStart || queueTakesFrom(store.projectQueue(projectId).state, column)) throw new Error(MANUAL_COLUMN_REQUIRED);
}

/** Check the board on each attempt. The coordinator repeats this check in the write transaction. */
export async function createManualTeamCard(remote: Pick<TeamRemoteClient, 'board' | 'createCard'>, input: Parameters<TeamRemoteClient['createCard']>[0], beforeDispatch?: () => void) {
  const { workspaceId, projectId, expectedMemberId, columnId } = input;
  const board = await remote.board({ workspaceId, projectId, expectedMemberId });
  const column = board.columns.find(item => item.id === columnId);
  if (!column || column.startsAgent || queueTakesFrom(board.queueState, column)) throw new Error(MANUAL_COLUMN_REQUIRED);
  beforeDispatch?.();
  return remote.createCard({ ...input, manualOnly: true }, false);
}
