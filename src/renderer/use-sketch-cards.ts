import { useEffect, useMemo, useState } from 'react';
import type { SketchRequest } from './chat-sketch-layout';

/** The open cards that a sketch can place, with the titles they have now. Null while they are being read.
 * The board beside the whiteboard can be older than the conversation, so this reads it again. Where the answer is not complete,
 * the cards of the sketch stay in, because the team server checks each one before it saves. */
export function useSketchCards(sketch: SketchRequest | null | undefined, { workspaceId, projectId, memberId }: { workspaceId: string; projectId: string; memberId: string }): ReadonlyMap<string, string> | null {
  const named = useMemo(() => sketch?.projectId === projectId ? new Map(sketch.sketch.boxes.flatMap(({ cardId, title }) => cardId === undefined ? [] : [[cardId, title] as const])) : new Map<string, string>(), [sketch, projectId]);
  const [read, setRead] = useState<{ named: ReadonlyMap<string, string>; cards: ReadonlyMap<string, string> } | null>(null);
  useEffect(() => {
    if (!named.size) return;
    let active = true;
    void window.studio.teamBoard({ workspaceId, projectId, expectedMemberId: memberId })
      .then(({ cards, truncated }) => new Map([...truncated ? named : [], ...cards.map(card => [card.id, card.title] as const)]), () => named)
      .then(cards => { if (active) setRead({ named, cards }); });
    return () => { active = false; };
  }, [named, workspaceId, projectId, memberId]);
  return !named.size ? named : read?.named === named ? read.cards : null;
}
