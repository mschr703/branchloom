// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ColumnCards } from '../../src/renderer/components/ColumnCards';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const cards = (count: number, prefix = 'c') => Array.from({ length: count }, (_, index) => ({ id: prefix + index }));
const render = (items: { id: string }[], show: (string | null | undefined)[] = []) => act(async () => root.render(
  <ColumnCards language="de" cards={items} show={show}>{card =>
    <div className="board-card-wrap" data-card-id={card.id} key={card.id}><button className="task-card">{card.id}</button></div>}
  </ColumnCards>));
const shown = () => [...host.querySelectorAll<HTMLElement>('[data-card-id]')].map(item => item.dataset.cardId);
const more = () => host.querySelector<HTMLButtonElement>('.column-more button');

it('shows short columns completely and without another control', async () => {
  await render(cards(60));
  expect(shown()).toHaveLength(60);
  expect(more()).toBeNull();
});

it('adds the next cards at the end, keeps the rows above and moves on to the first new card', async () => {
  await render(cards(140));
  expect(shown()).toHaveLength(60);
  expect(host.textContent).toContain('60 von 140 Karten');
  expect(more()!.textContent).toBe('Weitere 60 anzeigen');
  const first = host.querySelector('[data-card-id="c0"]');
  await act(async () => more()!.click());
  expect(shown()).toEqual(cards(120).map(card => card.id));
  expect(host.querySelector('[data-card-id="c0"]')).toBe(first);
  expect(document.activeElement?.textContent).toBe('c60');
  expect(more()!.textContent).toBe('Weitere 20 anzeigen');
  await act(async () => more()!.click());
  expect(shown()).toHaveLength(140);
  expect(document.activeElement?.textContent).toBe('c120');
  expect(more()).toBeNull();
});

it('reaches an open card further down and never takes rows away again', async () => {
  await render(cards(140));
  await render(cards(140), ['c130', null, undefined]);
  expect(shown()).toHaveLength(140);
  expect(document.activeElement).toBe(document.body);
  await render(cards(140));
  expect(shown()).toHaveLength(140);
  await render(cards(10));
  await render(cards(140));
  expect(shown()).toHaveLength(140);
});

it('ignores a card from another column and does not grow by itself when the board refreshes', async () => {
  await render(cards(140), ['elsewhere']);
  await render([{ id: 'new' }, ...cards(140)], ['elsewhere']);
  expect(shown()).toEqual(['new', ...cards(59).map(card => card.id)]);
  expect(host.textContent).toContain('60 von 141 Karten');
});
