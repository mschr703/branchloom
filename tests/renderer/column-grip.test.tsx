// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { BoardView } from '../../src/renderer/components/BoardView';
import type { ProjectSnapshot } from '../../src/shared/types';

const columns = ['Backlog', 'Ready', 'Review', 'Done'].map((name, position) => ({
  id: 'c' + position, projectId: 'p', name, position, autoStart: false, agentId: null, model: null, effort: null,
}));
const base: ProjectSnapshot = {
  project: { id: 'p', name: 'Example', path: 'C:\\example', createdAt: '2026-01-01T00:00:00Z' },
  columns, columnOrderRevision: 'a'.repeat(64), cards: [], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
};

async function setup() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const move = vi.fn(async () => ({ ...columns[0], position: 2 }));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { reorderColumn: move, hostedTeamMemberActivity: async () => null, queueOutlook: async () => null, queueWidth: async () => ({ cards: 1, set: 1, reason: null }) });
  const render = (snapshot: ProjectSnapshot) => act(async () => {
    root.render(<BoardView snapshot={snapshot} mutate={async action => action()} />);
  });
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
  });
  await render(base);
  const grip = host.querySelector<HTMLButtonElement>('.column-grip')!;
  const rect = (left: number, width: number) => new DOMRect(left, 0, width, 380);
  host.querySelector<HTMLElement>('.board-scroll')!.getBoundingClientRect = () => rect(0, 1000);
  host.querySelectorAll<HTMLElement>('.board-column').forEach((node, i) => {
    node.getBoundingClientRect = () => rect(i * 250, 236);
  });
  grip.setPointerCapture = vi.fn();
  const pointer = (type: string, x: number) => act(async () => {
    const event = new MouseEvent('pointer' + type, { bubbles: true, clientX: x, clientY: 28 });
    Object.defineProperty(event, 'pointerId', { value: 4 });
    grip.dispatchEvent(event);
  });
  const key = (key: string) => act(async () => { grip.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key })); });
  return { host, move, render, grip, pointer, key };
}

it('previews a pointer move by the six-dot column grip and writes once on release', async () => {
  const { host, grip, move, pointer } = await setup();
  expect(grip.nextElementSibling?.className).toBe('column-indicator');
  expect(grip.querySelectorAll('circle')).toHaveLength(6);
  expect(host.querySelectorAll('.column-settings-trigger')).toHaveLength(4);
  expect(host.querySelectorAll('.column-header-add')).toHaveLength(4);
  await pointer('down', 20);
  await pointer('move', 510);
  expect(host.querySelector('[data-column-id="c2"] .column-grip')?.getAttribute('data-insert')).toBe('after');
  expect(document.querySelector('.column-grip-preview')?.textContent).toContain('Backlog nach Review');
  expect(move).not.toHaveBeenCalled();
  await pointer('up', 570);
  expect(move).toHaveBeenCalledExactlyOnceWith({ id: 'c0', targetColumnId: 'c2', expectedOrder: base.columnOrderRevision,
    projectId: 'p', workspaceId: null });
  expect(document.querySelector('.column-grip-preview')).toBeNull();
});

it('cancels a column drag outside the board, on pointer cancellation, Escape, or after a concurrent edit', async () => {
  const { move, pointer, key, render } = await setup();
  for (const reason of ['outside', 'cancel', 'escape', 'stale']) {
    await pointer('down', 20); await pointer('move', 570);
    if (reason === 'cancel') await pointer('cancel', 540);
    if (reason === 'escape') await key('Escape');
    if (reason === 'stale') await render({ ...base, columnOrderRevision: 'b'.repeat(64) });
    await pointer('up', reason === 'outside' ? 1004 : 540);
    expect(document.querySelector('.column-grip-preview')).toBeNull();
  }
  expect(move).not.toHaveBeenCalled();
});

it('lets the keyboard preview, cancel and confirm without changing the displayed order on failure', async () => {
  const { key, move, grip, host } = await setup();
  grip.focus();
  await key('Enter'); await key('ArrowRight'); await key('Escape');
  expect(grip.getAttribute('aria-pressed')).toBe('false');
  await key('ArrowLeft'); await key('Enter');
  expect(move).not.toHaveBeenCalled();
  await key('End'); await key('ArrowLeft');
  expect(document.querySelector('.column-grip-preview')?.textContent).toContain('3 / 4');
  move.mockRejectedValueOnce(Error('conflict'));
  await key('Enter');
  expect(move).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'c0', targetColumnId: 'c2' }));
  expect(host.textContent).toContain('Spaltenreihenfolge nicht bestätigt');
  expect(host.querySelector('.column-title h3')?.textContent).toBe('Backlog');
});

it('hides the column grip for a single column, a running queue or an unconfirmed local team', async () => {
  const { render, host } = await setup();
  await render({ ...base, columns: [columns[0]!] });
  expect(host.querySelector('.column-grip')).toBeNull();
  await render({ ...base, queue: { ...base.queue, state: 'running' } });
  expect(host.querySelector('.column-grip')).toBeNull();
  await render({ ...base, team: { workspaceId: 'w', revisions: {} } });
  expect(host.querySelector('.column-grip')).toBeNull();
});
