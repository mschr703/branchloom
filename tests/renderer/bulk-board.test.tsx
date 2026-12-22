// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { saveBoardLayout } from '../../src/renderer/board-view-preference';
import { BoardView, BulkArchiveConfirmation, BulkPriorityConfirmation } from '../../src/renderer/components/BoardView';
import type { ProjectSnapshot } from '../../src/shared/types';

const stamp = '2026-01-01T00:00:00.000Z';
const base: ProjectSnapshot = {
  project: { id: 'p', name: 'Synthetic', path: 'C:\\synthetic', createdAt: stamp },
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: true, agentId: 'agent', model: null, effort: null }],
  cards: [
    { id: 'active', projectId: 'p', columnId: 'todo', title: 'Active', description: '', priority: 'none', labels: [], position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null },
    { id: 'archived', projectId: 'p', columnId: 'todo', title: 'Archived', description: '', priority: 'none', labels: [], position: 1, createdAt: stamp, updatedAt: stamp, archivedAt: stamp },
  ],
  agents: [{ id: 'agent', name: 'Synthetic agent', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
};
const mutate = async <T,>(action: () => Promise<T>) => action();

async function localMenu(layout: 'kanban' | 'table', initial = base, owner = false) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const confirm = vi.fn(() => true);
  const preview = vi.fn(async (): Promise<{ canDelete: boolean; reason: string | null }> => ({ canDelete: true, reason: null }));
  const item = { id: 'active', title: 'Active', columnName: 'To Do', stamp: 'entry', archived: true, deletedAt: stamp };
  const trash = vi.fn(async ({ action }: { action: string }) => ({ projectId: 'p', items: action === 'restore' ? [] : [item] }));
  const archive = vi.fn(async ({ id, archived }: { id: string; archived: boolean }) =>
    ({ ...base.cards.find(card => card.id === id)!, archivedAt: archived ? stamp : null }));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('confirm', confirm);
  vi.stubGlobal('studio', {
    setCardArchived: archive,
    previewCardDeletion: preview,
    localCardTrash: trash,
    cardRunGate: async (cardId: string) => ({ projectId: 'p', cardId, dependencies: [] }),
    hostedTeamMemberActivity: async () => owner ? { ownerMemberId: 'owner', observedAt: stamp, runs: [], recent: [] } : null,
  });
  saveBoardLayout(localStorage, 'p', layout);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); localStorage.clear(); vi.unstubAllGlobals();
  });
  const render = (snapshot: ProjectSnapshot) => act(async () => { root.render(<BoardView snapshot={snapshot} mutate={mutate} />); });
  const click = (button: HTMLButtonElement) => act(async () => button.click());
  const command = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.card-quick-actions button')]
    .find(button => button.textContent?.trim() === label)!;
  const open = () => click(host.querySelector<HTMLButtonElement>('.card-quick-trigger')!);
  await render(initial);
  return { host, confirm, archive, preview, trash, render, click, open, command };
}

describe('local trash', () => {
  it.each(['kanban', 'table'] as const)('checks eligibility and requires confirmation in %s', async layout => {
    const { host, command, open, click, preview, trash, archive, confirm } = await localMenu(layout);
    await open();
    preview.mockResolvedValueOnce({ canDelete: false, reason: 'Used in project chat' });
    await click(command('In den Papierkorb'));
    expect(document.querySelector('.card-quick-error')?.textContent).toContain('Used in project chat');
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockReturnValueOnce(false);
    await click(command('In den Papierkorb'));
    expect(trash).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Active'));
    await click(command('In den Papierkorb'));
    expect(trash).toHaveBeenCalledExactlyOnceWith({ action: 'move', projectId: 'p', cardId: 'active', confirmed: true,
      expected: { title: 'Active', columnId: 'todo', updatedAt: stamp, archivedAt: null } });
    expect(archive).not.toHaveBeenCalled();
    expect(host.querySelector('.board-bulk-result')?.textContent).toContain('Papierkorb');
  });

  it('restores a single archived card using the listed stamp, with no purge action', async () => {
    const { host, click, render, trash, confirm } = await localMenu('table', { ...base, trash: { count: 1, columnIds: ['todo'] } });
    const show = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    onTestFinished(() => { HTMLDialogElement.prototype.showModal = show; });
    const entry = [...host.querySelectorAll<HTMLButtonElement>('.board-more-tools button')].find(button => button.textContent?.includes('Papierkorb (1)'))!;
    await click(entry);
    expect(trash).toHaveBeenCalledExactlyOnceWith({ action: 'list', projectId: 'p' });
    const dialog = document.querySelector<HTMLDialogElement>('dialog.card-trash[open]')!;
    expect(dialog.textContent).toContain('Archiv · To Do');
    expect(dialog.textContent).not.toMatch(/leeren|endgültig/i);
    const restore = dialog.querySelector<HTMLButtonElement>('li button')!;
    await render({ ...base, queue: { ...base.queue, state: 'running' } });
    expect(restore.disabled).toBe(true);
    await render(base);
    confirm.mockReturnValueOnce(false);
    await click(restore);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Archiv · To Do'));
    expect(trash).toHaveBeenCalledTimes(1);
    trash.mockRejectedValueOnce(Error('stale'));
    await click(restore);
    expect(restore.disabled).toBe(true);
    await click(dialog.querySelector<HTMLButtonElement>('[role="alert"] button')!);
    await click(dialog.querySelector<HTMLButtonElement>('li button')!);
    expect(trash).toHaveBeenLastCalledWith({ action: 'restore', projectId: 'p', cardId: 'active', stamp: 'entry', confirmed: true });
    expect(dialog.textContent).toContain('Papierkorb ist leer');
  });
});

describe('local archive menu', () => {
  it.each(['kanban', 'table'] as const)('confirms archive and restore in the %s menu', async layout => {
    const { host, confirm, archive, click, open, command } = await localMenu(layout);
    expect(!!host.querySelector('.planner-table-view')).toBe(layout === 'table');
    await open();
    confirm.mockReturnValueOnce(false);
    await click(command('Karte archivieren'));
    expect(archive).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('Active'));
    await click(command('Karte archivieren'));
    expect(archive).toHaveBeenCalledExactlyOnceWith({ id: 'active', archived: true, expected: {
      projectId: 'p', title: 'Active', columnId: 'todo', updatedAt: stamp, archivedAt: null, team: null,
    } });
    expect(document.querySelector('.card-quick-actions')).toBeNull();
    await click([...host.querySelectorAll<HTMLButtonElement>('.board-more-tools button')].find(button => button.textContent?.includes('Archiv ('))!);
    await open();
    confirm.mockReturnValueOnce(false);
    await click(command('Wiederherstellen'));
    expect(archive).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('Archived'));
    await click(command('Wiederherstellen'));
    expect(archive).toHaveBeenLastCalledWith({ id: 'archived', archived: false, expected: expect.objectContaining({ archivedAt: stamp }) });
    expect(host.querySelector('.board-bulk-result')?.textContent).toContain('wiederhergestellt');
  });

  it('blocks stale menus, running agents and unconfirmed local team access', async () => {
    const { render, open, command, confirm, archive } = await localMenu('kanban');
    await open();
    await render({ ...base, cards: [{ ...base.cards[0]!, title: 'Changed' }] });
    expect(command('Karte archivieren').disabled).toBe(true);
    expect(document.querySelector('.local-archive-lock')?.textContent).toContain('geändert');
    await render({ ...base, sessions: [{ id: 's', projectId: 'p', agentId: 'agent', cardId: 'active', state: 'running',
      startedAt: stamp, endedAt: null, exitCode: null, output: '' }] });
    expect(command('Karte archivieren').disabled).toBe(true);
    expect(document.querySelector('.local-archive-lock')?.textContent).toContain('aktiven Lauf');
    expect(command('In den Papierkorb').disabled).toBe(true);
    await open();
    await render({ ...base, team: { workspaceId: 'w', revisions: { active: 3 } } });
    await open();
    expect(command('Karte archivieren').disabled).toBe(true);
    expect(document.querySelector('.local-archive-lock')?.textContent).toContain('Teamzugriff');
    expect(command('In den Papierkorb')).toBeUndefined();
    expect(document.querySelector('.board-more-tools')?.textContent).not.toContain('Papierkorb');
    expect(confirm).not.toHaveBeenCalled();
    expect(archive).not.toHaveBeenCalled();
  });

  it('confirms the team impact and binds the exact hosted revision', async () => {
    const { confirm, archive, click, open, command } = await localMenu('table', {
      ...base, team: { workspaceId: 'local', revisions: { active: 4, archived: 7 } },
    }, true);
    await open();
    expect(command('In den Papierkorb')).toBeUndefined();
    await click(command('Karte archivieren'));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('alle im Team'));
    expect(archive).toHaveBeenCalledWith(expect.objectContaining({ expected: expect.objectContaining({
      team: { workspaceId: 'local', revision: 4 },
    }) }));
  });
});

describe('bulk board controls', () => {
  it('keeps bulk controls out of the default reading path', () => {
    const html = renderToStaticMarkup(createElement(BoardView, { snapshot: base, mutate }));
    expect(html).toContain('Karten auswählen');
    expect(html).not.toContain('Sichtbare aktive Karten auswählen');
    expect(html).not.toContain('„Active“ für Sammelaktion auswählen');
    expect(html).not.toContain('„Archived“ für Sammelaktion auswählen');
    expect(html).not.toContain('Sammelverschieben startet keine Spaltenagenten.');
    expect(html).not.toContain('Archivierung bestätigen');
  });

  it('reveals active-card selection on request and clears it when leaving selection mode', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<BoardView snapshot={base} mutate={mutate} />); });
      const toggle = host.querySelector<HTMLButtonElement>('.board-selection-toggle')!;
      expect(host.querySelector('.board-bulk-actions')).toBeNull();
      await act(async () => { toggle.click(); });
      expect(toggle.getAttribute('aria-pressed')).toBe('true');
      expect(host.querySelector('.board-bulk-actions')).not.toBeNull();
      expect(host.querySelectorAll('.board-bulk-card-select')).toHaveLength(1);
      await act(async () => { host.querySelector<HTMLInputElement>('.board-bulk-card-select input')!.click(); });
      expect(host.querySelector('.board-bulk-actions')?.textContent).toContain('1 ausgewählt');
      await act(async () => { toggle.click(); });
      expect(host.querySelector('.board-bulk-actions')).toBeNull();
      expect(host.querySelector('.board-bulk-card-select')).toBeNull();
    } finally {
      await act(async () => { root.unmount(); });
      host.remove();
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    }
  });

  it('shows a bounded priority confirmation with the affected count and cancel path', () => {
    const confirmation = renderToStaticMarkup(createElement(BulkPriorityConfirmation, { selectedCount: 3, changeCount: 2, priorityLabel: 'Hoch', busy: false, onConfirm: () => undefined, onCancel: () => undefined }));
    expect(confirmation).toContain('3 Karten auf „Hoch“ setzen?');
    expect(confirmation).toContain('2 davon ändern sich. Kein Agent wird gestartet.');
    expect(confirmation).toContain('Priorität setzen');
    expect(confirmation).toContain('Abbrechen');
  });

  it('shows queue pause requirement and explicit two-step archive confirmation', () => {
    const html = renderToStaticMarkup(createElement(BoardView, { snapshot: { ...base, queue: { ...base.queue, state: 'running' } }, mutate }));
    expect(html).toContain('Karten auswählen');
    const confirmation = renderToStaticMarkup(createElement(BulkArchiveConfirmation, { count: 2, busy: false, onConfirm: () => undefined, onCancel: () => undefined }));
    expect(confirmation).toContain('2 Karten archivieren?');
    expect(confirmation).toContain('Archivierung bestätigen');
    expect(confirmation).toContain('Abbrechen');
    expect(confirmation).toContain('wiederherstellbar');
  });
});
