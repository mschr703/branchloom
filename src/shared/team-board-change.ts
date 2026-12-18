import { validManagerId } from './team-manager-check-validation';

export const BOARD_CHANGE_INVALID = 'Invalid team card positions.';
export const BOARD_CHANGE_STALE = 'Card changed. Reload before applying this team action.';
export const BOARD_CHANGE_BUSY = 'Team card is active. Pause the queue and finish its run before moving it.';
export const TEAM_MOVE_LIMIT = 50;

export type TeamPosition = { cardId: string; from: string; revision: number };
export type TeamBoardChange = {
  workspaceId: string;
  projectId: string;
  expectedMemberId: string;
  mutationId: string;
  action: 'move' | 'up' | 'down';
  columnId: string;
  cards: TeamPosition[];
};
export type TeamBoardReceipt = {
  mutationId: string;
  columnId: string;
  repeated: boolean;
  cards: Array<{ cardId: string; revision: number }>;
};

function fields(value: unknown, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key)))
    throw Error(BOARD_CHANGE_INVALID);
  return value as Record<string, unknown>;
}

// A reorder names the exact adjacent pair seen by the user. Never accept a replacement board.
export function checkedBoardChange(value: unknown): TeamBoardChange {
  const { workspaceId, projectId, expectedMemberId, mutationId, action, columnId, cards } = fields(value,
    ['workspaceId', 'projectId', 'expectedMemberId', 'mutationId', 'action', 'columnId', 'cards']);
  if (!validManagerId(workspaceId) || !validManagerId(projectId) || !validManagerId(expectedMemberId) ||
      !validManagerId(mutationId) || !validManagerId(columnId) ||
      (action !== 'move' && action !== 'up' && action !== 'down') ||
      !Array.isArray(cards) || cards.length < 1 || cards.length > TEAM_MOVE_LIMIT ||
      (action !== 'move' && cards.length !== 2)) throw Error(BOARD_CHANGE_INVALID);
  const seen = new Set<string>();
  const rows = Array.from(cards, row => {
    const { cardId, from, revision } = fields(row, ['cardId', 'from', 'revision']);
    if (!validManagerId(cardId) || !validManagerId(from) || seen.has(cardId) ||
        (action === 'move' ? from === columnId : from !== columnId) ||
        typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 ||
        revision === Number.MAX_SAFE_INTEGER) throw Error(BOARD_CHANGE_INVALID);
    seen.add(cardId);
    return { cardId, from, revision };
  });
  return { workspaceId, projectId, expectedMemberId, mutationId, action, columnId, cards: rows };
}

export function checkedBoardReceipt(value: unknown, change: TeamBoardChange): TeamBoardReceipt {
  const { mutationId, columnId, repeated, cards } = fields(value, ['mutationId', 'columnId', 'repeated', 'cards']);
  if (mutationId !== change.mutationId || columnId !== change.columnId || typeof repeated !== 'boolean' ||
      !Array.isArray(cards) || cards.length !== change.cards.length) throw Error(BOARD_CHANGE_INVALID);
  const rows = change.cards.map(({ cardId, revision }, index) => {
    const row = fields(cards[index], ['cardId', 'revision']);
    const expected = change.action === 'move' ? revision + 1 : revision;
    if (row.cardId !== cardId || row.revision !== expected) throw Error(BOARD_CHANGE_INVALID);
    return { cardId, revision: expected };
  });
  return { mutationId, columnId, repeated, cards: rows };
}
