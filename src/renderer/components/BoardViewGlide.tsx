import { Component, createRef } from 'react';
import { reducedMotion } from '../motion';

interface Props {
  layout: 'kanban' | 'table';
  /** Everything a person can choose about what is shown and in which order. */ view: string;
}
type Places = Map<string, DOMRect>;

const NAME = 'board-view-glide';
const EASING = 'cubic-bezier(.2, 0, 0, 1)';
const inView = ({ top, bottom }: DOMRect) => bottom > 0 && top < window.innerHeight;
const near = (value: number, most: number) => Math.min(most, Math.max(-most, value));

/** Shows that filters, sorting and the change between board and table keep the same cards. `BoardGlide` does this for cards
 * that change by themselves. This one only answers to a choice, so it may move everything in view. It belongs behind both layouts. */
export class BoardViewGlide extends Component<Props> {
  private mark = createRef<HTMLElement>();

  private cards() {
    const all = this.mark.current?.parentElement?.querySelectorAll<HTMLElement>(':is(.board-card-wrap, tr)[data-card-id]') ?? [];
    return [...all].map(card => ({ card, id: card.dataset.cardId!, place: card.getBoundingClientRect() }));
  }

  override getSnapshotBeforeUpdate(before: Props): Places | null {
    if (before.layout === this.props.layout && before.view === this.props.view || reducedMotion()) return null;
    // Whoever was hidden in a long column was not seen, so it has no place to come from.
    const shown = ({ card, place }: { card: HTMLElement; place: DOMRect }) => {
      const column = card.closest('.column-body')?.getBoundingClientRect();
      return inView(place) && (!column || place.bottom > column.top && place.top < column.bottom);
    };
    return new Map(this.cards().filter(shown).map(({ id, place }) => [id, place]));
  }

  override componentDidUpdate(before: Props, _: unknown, places: Places | null) {
    if (!places) return;
    const table = this.props.layout === 'table', changed = before.layout !== this.props.layout;
    // A card that is still on its way starts from where it is seen, so its old movement must not count twice.
    for (const { card } of this.cards()) for (const running of card.getAnimations?.({ subtree: true }) ?? []) if (running.id === NAME) running.cancel();
    for (const { card, id, place } of this.cards()) {
      const from = places.get(id);
      if (!card.animate || !inView(place)) continue;
      const play = (part: HTMLElement, x: number, y: number, duration: number, opacity?: number) => part.animate([
        { transform: `translate(${x}px, ${y}px)`, ...(opacity !== undefined && { opacity }) }, { transform: 'none', ...(opacity !== undefined && { opacity: 1 }) },
      ], { id: NAME, duration, easing: EASING });
      if (!from) { play(card, 0, 6, 180, 0); continue; }
      const x = from.left - place.left, y = from.top - place.top;
      if (changed && table) {
        // A whole row would sweep across the page. Its title is enough to follow.
        const [title, ...rest] = card.querySelectorAll<HTMLElement>(':scope > td');
        for (const cell of rest) cell.animate([{ opacity: 0 }, { opacity: 1 }], { id: NAME, duration: 240, easing: 'ease-out' });
        if (Math.abs(x) >= 1 || Math.abs(y) >= 1) play(title!, x, y, 240);
      } else if (changed) play(card, near(x, 48), near(y, 24), 220, 0);
      // A column hides what is outside of it.
      else if (Math.abs(x) >= 1 || Math.abs(y) >= 1) play(card, table ? x : near(x, 48), y, 220);
    }
  }

  override render() { return <i ref={this.mark} hidden />; }
}
