// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BoardViewGlide } from '../../src/renderer/components/BoardViewGlide';
import { ListGlide } from '../../src/renderer/components/ListGlide';
import { setReduceMotion } from '../../src/renderer/motion';

let host: HTMLElement, root: Root;
let played: { name: string; from: Keyframe; ms: number }[];
/** What a frame around the cards does while they travel. */ let held: Record<string, Keyframe>;
/** Frames that scroll at rest, with the size of what is in them. */ let long: Record<string, { width?: number; height?: number }>;
const take = () => { const now = played; played = []; return Object.fromEntries(now.map(item => [item.name, item.from.transform ?? 'fade'])); };

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  played = []; held = {}; long = {};
  for (const side of ['Width', 'Height'] as const) {
    vi.spyOn(Element.prototype, `client${side}`, 'get').mockReturnValue(500);
    vi.spyOn(Element.prototype, `scroll${side}`, 'get').mockImplementation(function (this: Element) { return long[this.className]?.[side === 'Width' ? 'width' : 'height'] ?? 500; });
  }
  // Columns are 300 px apart, everything in them, every row and every block is 100 px high.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('.column-body')) return new DOMRect([...document.querySelectorAll('.column-body')].indexOf(this) * 300, 0, 276, 250);
    if (this.matches('.board-scroll, .planner-table-view')) return new DOMRect(0, 0, 500, 700);
    if (this.matches('td:first-child')) return new DOMRect(0, 0, 200, 90);
    const column = this.closest<HTMLElement>('.board-column');
    const place = this.closest('tr') ?? this;
    return new DOMRect(column ? [...column.parentElement!.children].indexOf(column) * 300 : 0, [...place.parentElement!.children].indexOf(place) * 100, 276, 90);
  });
  Object.assign(Element.prototype, { animate(this: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) {
    if ('overflowX' in frames[0]! || 'overflowY' in frames[0]!) { held[this.className] = frames[0]!; return { id: '', cancel: () => {} }; }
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

type Card = [id: string, column: 'a' | 'b' | 'c'];
function Board({ cards, layout, view = '' }: { cards: Card[]; layout: 'kanban' | 'table'; view?: string }) {
  return <div>{layout === 'kanban'
    ? <div className="board-scroll">{(['a', 'b', 'c'] as const).map(id => <section className="board-column" key={id}><div className="column-body">{cards.filter(card => card[1] === id).map(([name]) => <div className="board-card-wrap" data-card-id={name} key={name} />)}</div></section>)}</div>
    : <div className="planner-table-view"><div className="table-frame"><table><tbody>{cards.map(([name]) => <tr data-card-id={name} key={name}><td /><td /></tr>)}</tbody></table></div></div>}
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

it('does not take a card from a column that was scrolled out of the board', async () => {
  // The board shows 500 px, and the third column starts at 600 px.
  await board([['1', 'b'], ['2', 'c']]);
  await board([['1', 'b'], ['2', 'c']], 'table');
  expect(take()).toEqual({ 'rest of 1': 'fade', 'title of 1': 'translate(300px, 0px)', 2: 'translate(0px, 6px)' });
});

it('lets no column start to scroll while its cards close up', async () => {
  await board(all);
  await board([['3', 'a']], 'kanban', 'high');
  expect(held).toEqual({ 'column-body': { overflowX: 'hidden', overflowY: 'hidden' }, 'board-scroll': { overflowX: 'hidden', overflowY: 'hidden' } });
});

it('keeps the scrollbar of a column that needs one', async () => {
  await board(all);
  long = { 'column-body': { height: 900 } };
  await board([['3', 'a']], 'kanban', 'high');
  expect(held['column-body']).toEqual({ overflowX: 'hidden' });
});

it('lets titles leave their table without a scrollbar and without being cut off', async () => {
  await board(all);
  await board(all, 'table');
  expect(held).toEqual({ 'table-frame': { overflowX: 'clip', overflowY: 'visible' }, 'planner-table-view': { overflowX: 'hidden', overflowY: 'hidden' } });
});

it('keeps the size of a narrow table that scrolls sideways', async () => {
  await board([['1', 'b']]);
  long = { 'table-frame': { width: 760 } };
  await board([['1', 'b']], 'table');
  expect(held['table-frame']).toEqual({ overflowY: 'hidden' });
  // The row ends at 276 px and its title at 200 px, so the title may start at most 76 px further right.
  expect(take()).toMatchObject({ 'title of 1': 'translate(76px, 0px)' });
});

it('starts no title left of the table, where it would be cut off', async () => {
  // The board was scrolled, so its first column stands 40 px further left than the table will.
  const second = '.board-card-wrap + .board-card-wrap, tr + tr, tr + tr *';
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('.board-scroll, .column-body, .planner-table-view')) return new DOMRect(0, 0, 500, 700);
    return new DOMRect(this.closest('.board-column') ? -40 : 0, this.matches(second) ? (this.closest('table') ? 60 : 100) : 0, 276, 50);
  });
  await board([['1', 'a'], ['2', 'a']]);
  await board([['1', 'a'], ['2', 'a']], 'table');
  expect(take()).toEqual({ 'rest of 1': 'fade', 'rest of 2': 'fade', 'title of 2': 'translate(0px, 40px)' });
});

it('leaves out whoever ends up outside of the table or the window', async () => {
  const many = ['1', '2', '3', '4', '5', '6', '7'].map((id): Card => [id, 'c']);
  // The eighth row starts at 700 px, where the table ends.
  await board([...many, ['8', 'a']]);
  await board([...many, ['8', 'a']], 'table');
  expect(take()).not.toHaveProperty('title of 8');
  vi.stubGlobal('innerHeight', 150);
  await board(all, 'table', 'board');
  take();
  await board([...all].reverse(), 'table', 'title');
  expect(take()).toEqual({ 3: 'translate(0px, 6px)', 4: 'translate(0px, 6px)' });
});

it('ends the last movement and its hold on the frames before the next one', async () => {
  const running = new Map<string, { id: string; cancel: ReturnType<typeof vi.fn> }[]>();
  Object.assign(Element.prototype, { getAnimations(this: HTMLElement) {
    const name = this.dataset.cardId ?? this.className;
    if (!running.has(name)) running.set(name, ['board-view-glide', 'board-glide'].map(id => ({ id, cancel: vi.fn() })));
    return running.get(name)!;
  } });
  await board(all, 'table', 'board');
  await board([...all].reverse(), 'table', 'title');
  for (const name of ['1', 'table-frame', 'planner-table-view']) {
    const [own, other] = running.get(name)!;
    expect(own!.cancel, name).toHaveBeenCalled();
    expect(other!.cancel, name).not.toHaveBeenCalled();
  }
});

it('does not touch a frame that scrolls both ways', async () => {
  await board(all);
  long = { 'column-body': { width: 900, height: 900 } };
  await board([['3', 'a']], 'kanban', 'high');
  expect(held).not.toHaveProperty('column-body');
  expect(take()).toEqual({ 3: 'translate(0px, 200px)' });
});

it('leaves the frames alone when nothing travels', async () => {
  await board(all, 'table', 'board');
  await board(all, 'table', 'title');
  expect(held).toEqual({});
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
