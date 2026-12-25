import { useMemo, useState } from 'react';
import type { WhiteboardFreeLine, WhiteboardSnapshot } from '../shared/types';
import { whiteboardMoveKey, whiteboardMovePlan, type WhiteboardMoveItems } from '../shared/whiteboard-move';

export type MarkedItems = Required<Pick<WhiteboardMoveItems, 'nodeIds' | 'sectionIds' | 'lineIds'>>;
type Draft = { of: string; /** Chosen level. The id of a new sub-board exists before the board does. */ to: string | null; fresh: string; name: string };

/** Moving the marked items to another level. It ends by itself when something else is marked or another level opens. */
export function useWhiteboardMove({ whole, from, marked }: {
  whole: WhiteboardSnapshot & { lines?: readonly WhiteboardFreeLine[] }; from: string | null; marked: MarkedItems;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const key = (items: MarkedItems) => JSON.stringify([from, items.nodeIds, items.sectionIds, items.lineIds].map(part => Array.isArray(part) ? [...part].sort() : part));
  const open = draft?.of === key(marked) ? draft : null;
  const target = open && { ...marked, boardId: open.to, ...(open.to === open.fresh && { newBoard: open.name.trim() }) };
  const wanted = JSON.stringify(target);
  const plan = useMemo(() => target && whiteboardMovePlan(whole, target), [whole, wanted]);
  const ready = plan && typeof plan !== 'string' && !plan.blocked.length && target!.newBoard !== '' ? plan : null;
  /** Connections that would cross the levels, marked on the canvas while the person decides. */
  const changing = useMemo(() => new Set(plan && typeof plan !== 'string'
    ? [...plan.joined.flatMap(pair => pair.from), ...plan.removed, ...plan.blocked].map(edge => edge.id) : []), [plan]);
  return {
    open, plan, changing,
    /** Ready to be saved exactly as shown. */
    input: ready && target ? { ...target, expected: whiteboardMoveKey(ready) } : null,
    /** Without a level it goes into a new whiteboard, null is the main one. */
    begin: (items: MarkedItems, name: string, to?: string | null) => { const fresh = crypto.randomUUID(); setDraft({ of: key(items), to: to === undefined ? fresh : to, fresh, name }); },
    choose: (to: string | null) => setDraft(current => current && { ...current, to }),
    rename: (name: string) => setDraft(current => current && { ...current, name }),
    close: () => setDraft(null),
  };
}
