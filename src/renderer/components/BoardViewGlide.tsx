import { Component, createRef } from 'react';
import { reducedMotion } from '../motion';
import { keepFrameStill } from '../still-frames';

interface Props {
  layout: 'kanban' | 'table';
  /** Everything a person can choose about what is shown and in which order. */ view: string;
}
type Places = Map<string, DOMRect>;

const NAME = 'board-view-glide';
const EASING = 'cubic-bezier(.2, 0, 0, 1)';
const FRAMES = '.column-body, .board-scroll, .planner-table-view, .team-planner-table';
const scrolls = (table: HTMLElement) => table.scrollWidth > table.clientWidth;
const near = (value: number, most: number) => Math.min(most, Math.max(-most, value));

/** Everything around a card that can hide it by scrolling. */
function framesOf(card: HTMLElement) {
  const frames: HTMLElement[] = [];
  for (let frame = card.closest<HTMLElement>(FRAMES); frame; frame = frame.parentElement?.closest<HTMLElement>(FRAMES) ?? null) frames.push(frame);
  return frames;
}

/** Whoever is scrolled out of a column or of the board is not seen, so it has no place to come from. */
const seen = (card: HTMLElement, place: DOMRect) => place.bottom > 0 && place.top < window.innerHeight && framesOf(card).every(frame => {
  const { left, right, top, bottom } = frame.getBoundingClientRect();
  return place.right > left && place.left < right && place.bottom > top && place.top < bottom;
});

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
    return new Map(this.cards().filter(({ card, place }) => seen(card, place)).map(({ id, place }) => [id, place]));
  }

  override componentDidUpdate(before: Props, _: unknown, places: Places | null) {
    if (!places) return;
    const table = this.props.layout === 'table', changed = before.layout !== this.props.layout;
    const cancel = (running: Animation) => { if (running.id === NAME) running.cancel(); };
    // A card that is still on its way starts from where it is seen, so its old movement must not count twice.
    for (const { card } of this.cards()) {
      card.getAnimations?.({ subtree: true }).forEach(cancel);
      for (const frame of [...framesOf(card), card.closest('table')?.parentElement]) frame?.getAnimations?.().forEach(cancel);
    }
    const frames = new Set<HTMLElement>(), tables = new Set<HTMLElement>(), start: (() => void)[] = [];
    for (const { card, id, place } of this.cards()) {
      const from = places.get(id);
      if (!card.animate || !seen(card, place)) continue;
      const play = (part: HTMLElement, x: number, y: number, duration: number, opacity?: number) => {
        framesOf(card).forEach(frame => frames.add(frame));
        if (table) tables.add(card.closest('table')!.parentElement!);
        start.push(() => part.animate([
          { transform: `translate(${x}px, ${y}px)`, ...(opacity !== undefined && { opacity }) }, { transform: 'none', ...(opacity !== undefined && { opacity: 1 }) },
        ], { id: NAME, duration, easing: EASING }));
      };
      if (!from) { play(card, 0, 6, 180, 0); continue; }
      const x = from.left - place.left, y = from.top - place.top;
      if (changed && table) {
        // A whole row would sweep across the page. Its title is enough to follow.
        const [title, ...rest] = card.querySelectorAll<HTMLElement>(':scope > td');
        for (const cell of rest) start.push(() => cell.animate([{ opacity: 0 }, { opacity: 1 }], { id: NAME, duration: 240, easing: 'ease-out' }));
        // Left of the table a title would be cut off. One that started behind the end would make a table longer that scrolls sideways.
        const most = scrolls(card.closest('table')!.parentElement!) ? place.right - title!.getBoundingClientRect().right : Infinity;
        const aside = Math.min(Math.max(x, 0), most);
        if (aside >= 1 || Math.abs(y) >= 1) play(title!, aside, y, 240);
      } else if (changed) play(card, near(x, 48), near(y, 24), 220, 0);
      // A column hides what is outside of it.
      else if (Math.abs(x) >= 1 || Math.abs(y) >= 1) play(card, table ? x : near(x, 48), y, 220);
    }
    const hold = { id: NAME, duration: 240 };
    frames.forEach(frame => keepFrameStill(frame, hold));
    for (const frame of tables) {
      // Rows and titles may pass from one table to the next, unless this one needs its scrollbar.
      const held = scrolls(frame) ? { overflowY: 'hidden' } : { overflowX: 'clip', overflowY: 'visible' };
      frame.animate([held, held], hold);
    }
    start.forEach(begin => begin());
  }

  override render() { return <i ref={this.mark} hidden />; }
}
