// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boardSizeDefaults, setBoardSize } from '../../src/renderer/board-size';
import { BoardGlide } from '../../src/renderer/components/BoardGlide';
import { ColumnFrame } from '../../src/renderer/components/ColumnFrame';
import { setReduceMotion } from '../../src/renderer/motion';

type Card = { id: string; columnId: string; position?: number; title?: string };
const columns = ['a', 'b', 'c'];
const board: { current: HTMLDivElement | null } = { current: null };
const landing: { current: { cardId: string } | null } = { current: null };
let host: HTMLElement, root: Root;
let played: { name: string; frames: Keyframe[]; options: KeyframeAnimationOptions }[];

function Board({ cards }: { cards: Card[] }) {
  return <div ref={board}>{columns.map(id => <section className="board-column" data-column-id={id} key={id}>
    {cards.filter(card => card.columnId === id).sort((x, y) => (x.position ?? 0) - (y.position ?? 0)).map(card => <div className="board-card-wrap" data-card-id={card.id} key={card.id} />)}
  </section>)}<BoardGlide cards={cards} root={board} landing={landing} /></div>;
}
const show = (cards: Card[]) => act(async () => root.render(<Board cards={cards} />));
const take = () => { const now = played; played = []; return now; };
const list = (columnId: string, ...ids: string[]) => ids.map((id, position) => ({ id, columnId, position }));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  played = []; landing.current = null;
  // Columns are 300 px apart and every card is 100 px high.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const column = this.closest<HTMLElement>('.board-column');
    if (!column) return new DOMRect(0, 0, 1000, 600);
    const left = columns.indexOf(column.dataset.columnId!) * 300;
    if (this === column) return new DOMRect(left, 0, 276, 600);
    return new DOMRect(left, [...column.children].indexOf(this) * 100, 276, 90);
  });
  Object.assign(Element.prototype, { animate(this: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) {
    played.push({ name: this.dataset.cardId ?? this.dataset.columnId!, frames, options });
    return { id: '', cancel: () => {} };
  }, getAnimations: () => [] });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); setReduceMotion(false); setBoardSize(boardSizeDefaults); });
  host.remove(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'animate'); Reflect.deleteProperty(Element.prototype, 'getAnimations');
});

describe('cards on the board', () => {
  it('close the gap and make room when one of them changes its column', async () => {
    await show([...list('a', '1', '2', '3'), ...list('b', '4')]);
    expect(played).toEqual([]);
    await show([...list('a', '2', '3'), ...list('b', '1', '4')]);
    const moves = take();
    expect(moves.map(item => item.name).sort()).toEqual(['1', '2', '3', '4']);
    const start = (name: string) => moves.find(item => item.name === name)!.frames[0]!;
    expect(start('2').transform).toBe('translate(0px, 100px)');
    expect(start('4').transform).toBe('translate(0px, -100px)');
    // The moved card comes from the side it was on, without crossing the whole board.
    expect(start('1').transform).toBe('translate(-48px, 0px)');
    expect(start('1').opacity).toBeGreaterThan(0);
    expect(moves.every(item => (item.options.duration as number) <= 240)).toBe(true);
  });

  it('stand still above the gap and go on from where they are when the next change comes early', async () => {
    await show(list('a', '1', '2', '3'));
    await show([...list('a', '1', '3'), ...list('b', '2')]);
    expect(take().map(item => item.name).sort()).toEqual(['2', '3']);
    const cancel = vi.fn(), other = vi.fn();
    Object.assign(Element.prototype, { getAnimations: () => [{ id: 'board-glide', cancel }, { id: '', cancel: other }] });
    await show([...list('a', '1'), ...list('b', '2', '3')]);
    expect(cancel).toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
  });

  it('stand still while only their text changes', async () => {
    await show(list('a', '1', '2'));
    await show(list('a', '1', '2').map(card => ({ ...card, title: 'Neu' })));
    expect(played).toEqual([]);
  });

  it('leave the landing of a dropped card to the drop itself', async () => {
    await show([...list('a', '1', '2'), ...list('b', '4')]);
    landing.current = { cardId: '1' };
    await show([...list('a', '2'), ...list('b', '1', '4')]);
    expect(take().map(item => item.name).sort()).toEqual(['2', '4']);
  });

  it('follow a new order inside a column and make room for a new card', async () => {
    await show(list('a', '1', '2', '3'));
    await show(list('a', '3', '1', '2'));
    expect(take().map(item => [item.name, item.frames[0]!.transform]).sort()).toEqual([
      ['1', 'translate(0px, -100px)'], ['2', 'translate(0px, -100px)'], ['3', 'translate(0px, 200px)']]);
    await show(list('a', '9', '3', '1', '2'));
    const added = take();
    expect(added.map(item => item.name).sort()).toEqual(['1', '2', '3', '9']);
    expect(added.find(item => item.name === '9')!.frames[0]!.transform).toBeUndefined();
  });

  it('appear at once when many change together, as after an import or a change of project', async () => {
    const many = Array.from({ length: 12 }, (_, i) => String(i));
    await show(list('a', ...many));
    await show(list('b', ...many));
    await show(list('c', ...many.map(id => 'x' + id)));
    expect(played).toEqual([]);
  });

  it('skip what nobody can see', async () => {
    const many = Array.from({ length: 30 }, (_, i) => String(i));
    vi.stubGlobal('innerHeight', 600);
    await show(list('a', ...many));
    await show([...list('a', ...many.slice(1)), ...list('b', '0')]);
    // Card 7 was below the window and only comes into view. It is not new.
    expect(take().map(item => item.name).sort()).toEqual(['0', '1', '2', '3', '4', '5', '6']);
  });

  it('do not move at all with reduced motion', async () => {
    await show([...list('a', '1', '2')]);
    setReduceMotion(true);
    await show([...list('a', '2'), ...list('b', '1')]);
    expect(played).toEqual([]);
  });
});

describe('columns beside a narrow one', () => {
  const Frames = ({ target }: { target?: boolean }) => <div className="board-columns">{columns.map(id =>
    <ColumnFrame key={id} column={{ id, name: id }} language="de" empty={id === 'b'} dragging={!!target} dropTarget={!!target && id === 'b'} data-column-id={id}>
      <header /></ColumnFrame>)}</div>;
  beforeEach(() => { Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return this.classList.contains('is-narrow') ? 44 : 276; } }); });
  afterEach(() => { Reflect.deleteProperty(HTMLElement.prototype, 'offsetWidth'); });

  it('slide aside when it opens and back when it closes', async () => {
    setBoardSize({ narrowEmpty: true });
    await act(async () => root.render(<Frames />));
    expect(played).toEqual([]);
    await act(async () => host.querySelector<HTMLElement>('.column-narrow-toggle')!.click());
    expect(take().map(item => [item.name, item.frames[0]!.transform])).toEqual([['c', 'translateX(-232px)']]);
    await act(async () => host.querySelector<HTMLElement>('.column-narrow-toggle')!.click());
    expect(take().map(item => [item.name, item.frames[0]!.transform])).toEqual([['c', 'translateX(232px)']]);
  });

  it('also slide aside for a dragged card', async () => {
    setBoardSize({ narrowEmpty: true });
    await act(async () => root.render(<Frames />));
    await act(async () => root.render(<Frames target />));
    expect(take().map(item => item.name)).toEqual(['c']);
  });

  it('stay where they are with reduced motion', async () => {
    setBoardSize({ narrowEmpty: true }); setReduceMotion(true);
    await act(async () => root.render(<Frames />));
    await act(async () => host.querySelector<HTMLElement>('.column-narrow-toggle')!.click());
    expect(host.querySelector('.is-narrow')).toBeNull();
    expect(played).toEqual([]);
  });
});
