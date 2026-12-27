// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { BoardDependencyTrace, tracePath } from '../../src/renderer/components/BoardDependencyTrace';
import type { Card, StudioAPI } from '../../src/shared/types';

it('shows a real prerequisite outside the visible board and opens its card', async () => {
  const mount = document.createElement('div');
  mount.className = 'board-page';
  mount.innerHTML = '<div class="board-card-wrap" data-card-id="dependent"><button id="board-card-dependent">Dependent task</button></div>';
  document.body.append(mount);
  const host = document.createElement('div');
  mount.append(host);
  const actualRoot = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const onOpenCard = vi.fn();
  const cardRunGate = vi.fn<StudioAPI['cardRunGate']>().mockResolvedValue({
    cardId: 'dependent', projectId: 'p', capacity: 2, runningCount: 0, running: [],
    dependency: null, blockers: ['Prerequisite pending'], canStart: false,
    dependencies: [
      { prerequisiteCardId: 'source', prerequisiteTitle: 'Prepare database', source: 'manual', status: 'blocked', approvalNote: null, reports: [] },
      { prerequisiteCardId: 'source-2', prerequisiteTitle: 'Confirm access', source: 'manual', status: 'blocked', approvalNote: null, reports: [] },
    ],
  });
  Object.defineProperty(window, 'studio', { configurable: true, value: { cardRunGate } });
  const cards: Card[] = [{ id: 'dependent', projectId: 'p', columnId: 'todo', title: 'Dependent task', description: '', priority: 'none', labels: [], wireframeRequired: false, position: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01', archivedAt: null }];
  try {
    await act(async () => { actualRoot.render(<BoardDependencyTrace projectId="p" cards={cards} onOpenCard={onOpenCard} />); });
    expect(mount.textContent).not.toContain('Prepare database');
    await act(async () => { mount.querySelector('#board-card-dependent')!.dispatchEvent(new Event('pointerover', { bubbles: true })); });
    expect(cardRunGate).toHaveBeenCalledWith('dependent');
    const prerequisite = mount.querySelector<HTMLButtonElement>('.board-dependency-hidden button');
    expect(prerequisite?.textContent).toContain('Prepare database');
    await act(async () => { prerequisite!.click(); });
    expect(onOpenCard).toHaveBeenCalledWith('source');
    const source = document.createElement('button');
    source.id = 'board-card-source';
    source.getBoundingClientRect = () => new DOMRect(20, 20, 100, 60);
    mount.querySelector('#board-card-dependent')!.getBoundingClientRect = () => new DOMRect(260, 120, 100, 60);
    mount.append(source);
    await act(async () => { mount.querySelector('#board-card-dependent')!.dispatchEvent(new Event('pointerout', { bubbles: true })); });
    await act(async () => { mount.querySelector('#board-card-dependent')!.dispatchEvent(new Event('pointerover', { bubbles: true })); });
    expect(document.body.querySelector('.board-dependency-line')).not.toBeNull();
    expect(document.body.querySelector('.board-dependency-pulse')).not.toBeNull();
    expect(document.body.querySelector('.board-dependency-overlay text')).toBeNull();
    expect(mount.querySelector('.board-dependency-hidden')).toBeNull();
    expect(source.classList.contains('dependency-source')).toBe(true);
    await act(async () => { mount.querySelector<HTMLButtonElement>('[aria-label="Nächsten Vorgänger zeigen"]')!.click(); });
    expect(mount.querySelector('.board-dependency-hidden')?.textContent).toContain('Confirm access');
    expect(document.body.querySelector('.board-dependency-line')).toBeNull();
    expect(source.classList.contains('dependency-source')).toBe(false);
    await act(async () => { actualRoot.render(<BoardDependencyTrace shared projectId="p" cards={[
      { ...cards[0], runGate: { dependencies: [{ prerequisiteCardId: 'source', status: 'blocked' }] } }
    ]} onOpenCard={onOpenCard} />); });
    expect(document.body.querySelector('.board-dependency-line')).not.toBeNull();
    expect(cardRunGate).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => { actualRoot.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});

it('connects adjacent cards in the gap and uses the facing edges when going left', () => {
  const a = new DOMRect(30, 20, 200, 80);
  expect(tracePath(a, new DOMRect(30, 114, 200, 80))).toBe('M 130 100 V 113');
  expect(tracePath(new DOMRect(300, 30, 200, 80), a)).toMatch(/^M 300 70 C .*232 60$/);
});

it.each([false, true])('keeps the arrow in visible gutters and links across intervening columns (shared: %s)', async shared => {
  const prerequisite = { prerequisiteCardId: 'earlier', prerequisiteTitle: 'Lay the track', status: 'blocked' };
  const gate = { projectId: 'p', cardId: 'later', dependencies: [prerequisite] };
  const cards = [{ id: 'earlier', title: prerequisite.prerequisiteTitle }, { id: 'later', title: 'Run the train', runGate: gate }];
  const open = vi.fn(), read = vi.fn(async () => gate);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { cardRunGate: read });
  const board = document.body.appendChild(document.createElement('div'));
  board.className = 'board-page';
  const root = createRoot(board.appendChild(document.createElement('div')));
  function column(id: string, rect: DOMRect) {
    const lane = board.appendChild(document.createElement('section'));
    lane.className = 'board-column';
    lane.style.overflow = 'auto';
    lane.getBoundingClientRect = () => rect;
    const wrap = lane.appendChild(document.createElement('div'));
    wrap.className = 'board-card-wrap';
    wrap.dataset.cardId = id;
    const card = wrap.appendChild(document.createElement('button'));
    card.id = 'board-card-' + id;
    return { lane, card };
  }
  const to = column('later', new DOMRect(10, 30, 230, 150));
  const from = column('earlier', new DOMRect(260, 30, 230, 150));
  from.card.getBoundingClientRect = () => new DOMRect(270, -40, 200, 100);
  to.card.getBoundingClientRect = () => new DOMRect(20, 160, 200, 100);
  const path = () => document.querySelector('.board-dependency-line')?.getAttribute('d');
  const scroll = () => act(async () => { to.lane.dispatchEvent(new Event('scroll')); });
  try {
    await act(async () => root.render(<BoardDependencyTrace shared={shared} projectId="p" cards={cards} onOpenCard={open} />));
    await act(async () => { to.card.dispatchEvent(new Event('pointerover', { bubbles: true })); });
    // The full centres are at 10 and 210. Only y=30..60 and y=160..180 are visible.
    expect(path()).toMatch(/^M 270 45 C .*222 170$/);
    to.card.getBoundingClientRect = () => new DOMRect(20, 176, 200, 100);
    await scroll();
    expect(path()).toBeUndefined();
    to.card.getBoundingClientRect = () => new DOMRect(20, 60, 200, 100);
    await scroll();
    expect(path()).toMatch(/^M 270 45 C .*222 110$/);
    const middle = column('middle', new DOMRect(250, 30, 230, 150));
    board.insertBefore(middle.lane, from.lane);
    from.lane.getBoundingClientRect = () => new DOMRect(500, 30, 230, 150);
    from.card.getBoundingClientRect = () => new DOMRect(510, 60, 200, 100);
    await scroll();
    expect(path()).toBeUndefined();
    const link = board.querySelector<HTMLButtonElement>('.board-dependency-hidden button')!;
    expect(link.textContent).toContain(prerequisite.prerequisiteTitle);
    await act(async () => { link.click(); });
    expect(open).toHaveBeenCalledExactlyOnceWith('earlier');
    expect(read).toHaveBeenCalledTimes(shared ? 0 : 1);
  } finally {
    await act(async () => root.unmount());
    board.remove();
    vi.unstubAllGlobals();
  }
});
