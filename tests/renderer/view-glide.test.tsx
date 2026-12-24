// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BoardViewGlide } from '../../src/renderer/components/BoardViewGlide';
import { ListGlide } from '../../src/renderer/components/ListGlide';
import { setReduceMotion } from '../../src/renderer/motion';

let host: HTMLElement, root: Root;
let played: { name: string; from: Keyframe; ms: number }[];
const take = () => { const now = played; played = []; return Object.fromEntries(now.map(item => [item.name, item.from.transform ?? 'fade'])); };

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  played = [];
  // Columns are 300 px apart, everything in them, every row and every block is 100 px high.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('.column-body')) return new DOMRect(0, 0, 276, 250);
    const column = this.closest<HTMLElement>('.board-column');
    const place = this.closest('tr') ?? this;
    return new DOMRect(column ? [...column.parentElement!.children].indexOf(column) * 300 : 0, [...place.parentElement!.children].indexOf(place) * 100, 276, 90);
  });
  Object.assign(Element.prototype, { animate(this: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) {
    const name = this.dataset.cardId ?? this.id ?? '';
    played.push({ name: this.matches('td') ? (this.previousElementSibling ? 'rest of ' : 'title of ') + this.closest('tr')!.dataset.cardId : name, from: frames[0]!, ms: options.duration as number });
    return { id: '', cancel: () => {} };
  }, getAnimations: () => [] });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); setReduceMotion(false); });
  host.remove(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'animate'); Reflect.deleteProperty(Element.prototype, 'getAnimations');
});

type Card = [id: string, column: 'a' | 'b'];
function Board({ cards, layout, view = '' }: { cards: Card[]; layout: 'kanban' | 'table'; view?: string }) {
  return <div>{layout === 'kanban'
    ? <div>{(['a', 'b'] as const).map(id => <section className="board-column" key={id}><div className="column-body">{cards.filter(card => card[1] === id).map(([name]) => <div className="board-card-wrap" data-card-id={name} key={name} />)}</div></section>)}</div>
    : <table><tbody>{cards.map(([name]) => <tr data-card-id={name} key={name}><td /><td /></tr>)}</tbody></table>}
    <BoardViewGlide layout={layout} view={view} /></div>;
}
const board = (cards: Card[], layout: 'kanban' | 'table' = 'kanban', view = '') => act(async () => root.render(<Board cards={cards} layout={layout} view={view} />));
const all: Card[] = [['1', 'a'], ['2', 'a'], ['3', 'a'], ['4', 'b']];

it('closes the gaps when a filter hides cards and lets them come back softly', async () => {
  await board(all);
  expect(take()).toEqual({});
  await board([['2', 'a'], ['3', 'a'], ['4', 'b']], 'kanban', 'high');
  expect(take()).toEqual({ 2: 'translate(0px, 100px)', 3: 'translate(0px, 100px)' });
  await board(all);
  expect(take()).toEqual({ 1: 'translate(0px, 6px)', 2: 'translate(0px, -100px)', 3: 'translate(0px, -100px)' });
});

it('does not let a card fly in that nobody could see before', async () => {
  // A column shows 250 px, so the fourth card was hidden in it.
  await board([['1', 'a'], ['2', 'a'], ['3', 'a'], ['4', 'a']]);
  await board([['3', 'a'], ['4', 'a']], 'kanban', 'high');
  expect(take()).toEqual({ 3: 'translate(0px, 200px)', 4: 'translate(0px, 6px)' });
});

it('leaves cards alone that change without a new choice', async () => {
  await board(all);
  await board([['1', 'a'], ['3', 'a']]);
  expect(take()).toEqual({});
});

it('takes the titles along from the board into the table, and the cards back again', async () => {
  await board(all);
  await board(all, 'table');
  // The title comes from where its card was, and the rest of the row appears around it.
  expect(take()).toEqual({ 'rest of 1': 'fade', 'rest of 2': 'fade', 'rest of 3': 'fade', 'rest of 4': 'fade', 'title of 4': 'translate(300px, -300px)' });
  await board(all);
  // A column hides what is outside of it, so a short way has to do.
  expect(take()).toEqual({ 1: 'translate(0px, 0px)', 2: 'translate(0px, 0px)', 3: 'translate(0px, 0px)', 4: 'translate(-48px, 24px)' });
});

it('moves the rows when the table is sorted in another way', async () => {
  await board(all, 'table', 'board');
  await board([...all].reverse(), 'table', 'title');
  expect(take()).toEqual({ 1: 'translate(0px, -300px)', 2: 'translate(0px, -100px)', 3: 'translate(0px, 100px)', 4: 'translate(0px, 300px)' });
});

it('stays within a quarter of a second and stands still without motion', async () => {
  await board(all);
  await board(all, 'table');
  expect(Math.max(...played.map(item => item.ms))).toBeLessThanOrEqual(250);
  take();
  setReduceMotion(true);
  await board(all);
  await board([['2', 'a']], 'kanban', 'x');
  expect(take()).toEqual({});
});

const list = (...names: string[]) => page(names);
const page = (names: string[], above?: string) => act(async () => root.render(<div className="page">
  {above && <p>{above}</p>}{names.map(name => <article data-glide id={name} key={name} />)}<section><ListGlide on={names.join()} within=".page" /></section></div>));

it('lets the rest of a list move up when something is done', async () => {
  await list('a', 'b', 'c');
  expect(take()).toEqual({});
  await list('b', 'c');
  expect(take()).toEqual({ b: 'translate(0px, 100px)', c: 'translate(0px, 100px)' });
  // A note above it moves the list as well, but nothing of the list has changed.
  await page(['b', 'c'], 'Saved');
  expect(take()).toEqual({});
});
