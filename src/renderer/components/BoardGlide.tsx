import { Component, type RefObject } from 'react';
import { reducedMotion } from '../motion';

interface GlideCard { id: string; columnId: string; position?: number | null; archivedAt?: string | null }
interface Props {
  cards: readonly GlideCard[];
  root: RefObject<HTMLElement | null>;
  /** A dropped card already travels from the pointer to its place. */
  landing: RefObject<{ cardId: string } | null>;
}
type Places = { columns: Set<string>; cards: Map<string, { columnId: string; left: number; top: number }> };

/** An import or another project replaces the board. That is a new view and not a movement. */
const TOGETHER = 5;
const NAME = 'board-glide';

function byColumn(cards: readonly GlideCard[]) {
  const columns = new Map<string, GlideCard[]>();
  for (const card of cards) if (!card.archivedAt) columns.set(card.columnId, [...columns.get(card.columnId) ?? [], card]);
  return new Map([...columns].map(([id, list]) => [id, list.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map(card => card.id).join('\n')]));
}

/** The columns whose cards have changed place, or null if nothing should move. */
function changedColumns(before: readonly GlideCard[], now: readonly GlideCard[]) {
  const old = new Map(before.filter(card => !card.archivedAt).map(card => [card.id, card.columnId]));
  let changed = 0;
  for (const card of now) {
    if (card.archivedAt) continue;
    if (old.get(card.id) !== card.columnId) changed++;
    else old.delete(card.id);
  }
  const gone = [...old.keys()].filter(id => !now.some(card => card.id === id && !card.archivedAt)).length;
  if (changed + gone > TOGETHER) return null;
  const a = byColumn(before), b = byColumn(now);
  const columns = new Set([...a.keys(), ...b.keys()].filter(id => a.get(id) !== b.get(id)));
  return columns.size ? columns : null;
}

/** Shows where cards go when they change place, no matter who moved them. It belongs behind the columns,
 * because it has to look at the board right before and right after React changes it. */
export class BoardGlide extends Component<Props> {
  private *seen(columns: Set<string>) {
    const board = this.props.root.current;
    if (!board) return;
    const view = board.getBoundingClientRect();
    for (const column of board.querySelectorAll<HTMLElement>('.board-column')) {
      if (!columns.has(column.dataset.columnId!)) continue;
      const { left, right } = column.getBoundingClientRect();
      if (right < view.left || left > view.right) continue;
      for (const card of column.querySelectorAll<HTMLElement>('.board-card-wrap[data-card-id]')) {
        const place = card.getBoundingClientRect();
        if (place.top > window.innerHeight) break;
        if (place.bottom >= 0) yield { card, place, columnId: column.dataset.columnId! };
      }
    }
  }

  override getSnapshotBeforeUpdate(before: Props): Places | null {
    if (before.cards === this.props.cards || reducedMotion()) return null;
    const columns = changedColumns(before.cards, this.props.cards);
    if (!columns) return null;
    const cards: Places['cards'] = new Map();
    for (const { card, place, columnId } of this.seen(columns)) cards.set(card.dataset.cardId!, { columnId, left: place.left, top: place.top });
    return { columns, cards };
  }

  override componentDidUpdate(before: Props, _: unknown, places: Places | null) {
    if (!places) return;
    const known = new Set(before.cards.map(card => card.id));
    // A card that is still on its way starts from where it is seen, so its old movement must not count twice.
    for (const { card } of this.seen(places.columns)) for (const running of card.getAnimations?.() ?? []) if (running.id === NAME) running.cancel();
    for (const { card, place, columnId } of [...this.seen(places.columns)]) {
      const id = card.dataset.cardId!, from = places.cards.get(id);
      if (this.props.landing.current?.cardId === id || !card.animate) continue;
      const x = from ? from.left - place.left : 0, y = from ? from.top - place.top : 0;
      if (from?.columnId === columnId) {
        if (Math.abs(x) >= 1 || Math.abs(y) >= 1)
          card.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { id: NAME, duration: 180, easing: 'ease-out' });
      } else if (from) {
        // Its column clips the way across the board. A short way still shows from which side it came.
        const near = (value: number, most: number) => Math.min(most, Math.max(-most, value));
        card.animate([{ transform: `translate(${near(x, 48)}px, ${near(y, 24)}px)`, opacity: .35 }, { transform: 'none', opacity: 1 }], { id: NAME, duration: 220, easing: 'ease-out' });
      } else if (!known.has(id)) card.animate([{ opacity: .35 }, { opacity: 1 }], { id: NAME, duration: 160, easing: 'ease-out' });
    }
  }

  override render() { return null; }
}
