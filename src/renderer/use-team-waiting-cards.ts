import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { TeamCardInbox, TeamWhiteboardOperation } from '../shared/team-whiteboard';
import type { WaitingCard } from '../shared/whiteboard-inbox';

type Names = ReadonlyMap<string, WaitingCard>;

/** A board may show only a part of its cards, so names from an earlier one stay. */
function withBoard(names: Names, { columns, cards }: CollaborativeTeamBoard): Names {
  const columnNames = new Map(columns.map(column => [column.id, column.name]));
  return new Map([...names, ...cards.map(({ id, title, columnId }) => [id, { id, title, columnId, columnName: columnNames.get(columnId) ?? '' }] as const)]);
}

/** The host names the waiting cards by id. Their titles and columns come from the board this member may read.
 * A card in an unconfirmed request does not wait. It would get a second place otherwise. */
export function useTeamWaitingCards(inbox: TeamCardInbox | undefined, board: CollaborativeTeamBoard | null,
  unconfirmed: readonly { operation: TeamWhiteboardOperation }[], readBoard: () => Promise<CollaborativeTeamBoard | null>) {
  const [known, setKnown] = useState<{ board: CollaborativeTeamBoard | null; names: Names }>({ board: null, names: new Map() });
  if (board && board !== known.board) setKnown({ board, names: withBoard(known.names, board) });
  const { names } = known;
  const { waiting, hidden } = useMemo(() => {
    const underway = new Set(unconfirmed.flatMap(({ operation }) => operation.kind === 'change-set'
      ? operation.changes.flatMap(change => change.kind === 'create-node' && change.cardId ? [change.cardId] : []) : []));
    const named = (ids: readonly string[] = []) => ids.flatMap(id => names.get(id) ?? []);
    return { waiting: named(inbox?.waiting).filter(card => !underway.has(card.id)), hidden: named(inbox?.hidden) };
  }, [inbox, names, unconfirmed]);

  /** Which unknown cards the last board that arrived could not name either. */
  const unnamed = useRef('');
  const [opened, setOpened] = useState(0);
  const missing = useMemo(() => [...inbox?.waiting ?? [], ...inbox?.hidden ?? []].filter(id => !names.has(id)).join(), [inbox, names]);
  const read = useEffectEvent(async () => {
    const current = await readBoard();
    if (!current) return;
    unnamed.current = missing;
    setKnown(({ board, names }) => ({ board, names: withBoard(names, current) }));
  });
  // Every new answer of the host is a moment to try again.
  useEffect(() => { if (missing && missing !== unnamed.current) void read(); }, [inbox, missing]);
  useEffect(() => { if (opened) void read(); }, [opened]);

  return { waiting, hidden, /** Someone may have renamed or moved a card since. */ readNames: () => setOpened(count => count + 1) };
}
