// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { WhiteboardBoardMap } from '../../src/renderer/components/WhiteboardBoardMap';
import type { Card, ProjectSnapshot, WhiteboardNode } from '../../src/shared/types';
import { MAX_WHITEBOARD_NODES } from '../../src/shared/whiteboard-board-map';

const card = (id: string, columnId = 'todo', position = 0) => ({
  id, title: 'Card ' + id, projectId: 'p', columnId, position, createdAt: '2026-01-01', updatedAt: '2026-01-01', archivedAt: null,
} as Card);
const node = (cardId: string) => ({ id: 'node-' + cardId, projectId: 'p', reference: { kind: 'card', cardId } } as WhiteboardNode);
const initial = {
  project: { id: 'p' },
  columns: [{ id: 'review', name: 'Review', position: 1, projectId: 'p' }, { id: 'todo', name: 'To do', position: 0, projectId: 'p' }],
  cards: [card('one')],
} as ProjectSnapshot;

function fixture() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const sync = vi.fn(async ({ cardIds }: { projectId: string; cardIds: string[] }) => ({ added: cardIds.length }));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { syncWhiteboardCards: sync });
  const onBusyChange = vi.fn();
  const onReload = vi.fn(async (_focus: boolean) => {});
  const render = async (snapshot = initial, nodes: WhiteboardNode[] = [], disabled = false) => {
    await act(async () => root.render(<StrictMode><WhiteboardBoardMap key={snapshot.project.id} snapshot={snapshot}
      board={{ nodes, edges: [] }} disabled={disabled} onBusyChange={onBusyChange} onReload={onReload} /></StrictMode>));
  };
  const field = (name: string) => host.querySelector<HTMLInputElement>(`[data-wb-board-map="${name}"]`)!;
  const click = async (name: string) => act(async () => field(name).click());
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  return { host, root, field, click, render, sync, onBusyChange, onReload };
}

describe('Whiteboard Board map', () => {
  it('previews active missing cards by Board column and sends just the reviewed IDs on click', async () => {
    const { host, field, render, click, sync, onBusyChange, onReload } = fixture();
    const snapshot = { ...initial, cards: [
      card('three', 'review'), card('two', 'todo', 1), card('one'), card('one'), card('placed'),
      { ...card('ignored'), archivedAt: '2026-01-03' }, { ...card('outside'), projectId: 'q' },
    ] };
    await render(snapshot, [node('placed')]);
    await click('preview');
    expect(field('auto').checked).toBe(false);
    expect(sync).not.toHaveBeenCalled();
    const list = host.querySelector('.wb-board-map-list')!;
    expect(Array.from(list.querySelectorAll('strong'), title => title.textContent)).toEqual(['To do · 2', 'Review · 1']);
    expect(Array.from(list.querySelectorAll('li'), title => title.textContent)).toEqual(['Card one', 'Card two', 'Card three']);
    await click('sync');
    expect(sync).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', cardIds: ['one', 'two', 'three'] });
    expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
    expect(onReload).toHaveBeenCalledWith(true);
    await render(snapshot, ['one', 'two', 'three', 'placed'].map(node));
    expect(host.textContent).toContain('Alle aktiven Karten sind verknüpft.');
    expect(field('sync')).toBeNull();
    await act(async () => { field('auto').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })); });
    expect(field('preview').getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(field('preview'));
  });

  it('neither offers nor adds cards a person has hidden from the whiteboard', async () => {
    const { host, root, field, click, sync } = fixture();
    const snapshot = { ...initial, cards: [card('one'), card('info', 'todo', 1)] };
    await act(async () => root.render(<WhiteboardBoardMap snapshot={snapshot} board={{ nodes: [], edges: [], hiddenCardIds: ['info'] }}
      disabled={false} onBusyChange={() => {}} onReload={async () => {}} label="Alle nach Spalten" />));
    expect(field('preview').textContent).toBe('Alle nach Spalten · 1');
    await click('preview');
    expect(Array.from(host.querySelectorAll('.wb-board-map-list li'), title => title.textContent)).toEqual(['Card one']);
    await click('auto');
    expect(sync).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', cardIds: ['one'] });
  });

  it('remembers opt-in only for this project, waits for edits to finish and avoids refilling a manual deletion immediately', async () => {
    const { render, field, click, sync, onReload } = fixture();
    await render();
    await click('preview');
    await click('auto');
    expect(sync).toHaveBeenCalledTimes(1);
    expect(onReload).toHaveBeenCalledWith(false);
    await render(initial, [node('one')]);
    await render();
    expect(sync).toHaveBeenCalledTimes(1);
    const next = { ...initial, cards: [card('one'), card('new', 'review')] };
    await render(next, [node('one')], true);
    expect(sync).toHaveBeenCalledTimes(1);
    await render(next, [node('one')]);
    expect(sync).toHaveBeenLastCalledWith({ projectId: 'p', cardIds: ['new'] });
    expect(sync).toHaveBeenCalledTimes(2);
    const other = { ...initial, project: { ...initial.project, id: 'q' },
      columns: initial.columns.map(column => ({ ...column, projectId: 'q' })), cards: [{ ...card('other'), projectId: 'q' }] };
    await render(other);
    await click('preview');
    expect(field('auto').checked).toBe(false);
    expect(sync).toHaveBeenCalledTimes(2);
    await render(initial);
    expect(sync).toHaveBeenCalledTimes(3);
    await click('preview');
    expect(field('auto').checked).toBe(true);
    await click('auto');
    await render(next);
    expect(sync).toHaveBeenCalledTimes(3);
  });

  it('shows a failed write without automatic retry, then allows a manual retry', async () => {
    const { host, render, click, sync, onReload } = fixture();
    sync.mockRejectedValueOnce(new Error('Synthetic conflict'));
    await render();
    await click('preview');
    await click('auto');
    await render({ ...initial, cards: initial.cards.slice() });
    expect(sync).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Synthetic conflict');
    expect(onReload).not.toHaveBeenCalled();
    await click('sync');
    expect(sync).toHaveBeenCalledTimes(2);
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('blocks partial overflow, unavailable preference storage and team writes', async () => {
    const { host, render, field, click, sync } = fixture();
    await render(initial, Array.from({ length: MAX_WHITEBOARD_NODES }, (_, i) => node(String(i))));
    await click('preview');
    expect(field('auto').disabled).toBe(true);
    expect(field('sync').disabled).toBe(true);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Frei · 0');
    await render();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage unavailable'); });
    await click('auto');
    expect(field('auto').checked).toBe(false);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('nicht gespeichert');
    await render({ ...initial, team: { workspaceId: 'shared', revisions: {} } });
    expect(field('preview')).toBeNull();
    expect(sync).not.toHaveBeenCalled();
  });
});
