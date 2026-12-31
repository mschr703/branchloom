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

async function localMenu(layout: 'kanban' | 'table', initial = base, owner = false, activity = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const confirm = vi.fn(() => true);
  const effects = vi.fn(async () => ({ projectId: 'p', cardId: 'active', locked: false, trello: 'none', discussions: 0, drafts: 0,
    dependencies: 0, proofs: 0, other: false }));
  const item = { id: 'active', title: 'Active', columnName: 'To Do', stamp: 'entry', archived: true, deletedAt: stamp };
  let trashed = !!initial.trash;
  const trash = vi.fn(async ({ action }: { action: string }) => {
    if (action !== 'list') trashed = action === 'move';
    return { projectId: 'p', items: trashed ? [item] : [] };
  });
  const archive = vi.fn(async ({ id, archived }: { id: string; archived: boolean }) =>
    ({ ...base.cards.find(card => card.id === id)!, archivedAt: archived ? stamp : null }));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('confirm', confirm);
  const teamEffects = vi.fn(async (input: object) => ({ ...input, revision: 4, archiveStamp: 'a'.repeat(32), archivedAt: null as string | null, deletedAt: null,
    locked: false, trello: 'none', discussions: 0, drafts: 1, dependencies: 0, proofs: 0, other: false }));
  const teamChange = vi.fn(async (_command: object) => ({}));
  const teamTrash = vi.fn(async (scope: object) => ({ ...scope, next: null, requests: [], cards: [{ id: 'old', title: 'Old', columnName: 'To Do',
    revision: 2, archiveStamp: 'b'.repeat(32), archived: false, deletedAt: stamp, plannedDueDate: null, completedAt: null }] }));
  const changed = vi.fn();
  vi.stubGlobal('studio', {
    queueOutlook: async () => null, queueWidth: async () => ({ cards: 1, set: 1, reason: null }),
    teamCardTrash: teamTrash, teamCardTrashEffects: teamEffects, changeTeamCardTrash: teamChange,
    setCardArchived: archive,
    localCardTrash: trash,
    localCardTrashEffects: effects,
    cardRunGate: async (cardId: string) => ({ projectId: 'p', cardId, dependencies: [] }),
    hostedTeamMemberActivity: async () => owner ? { ownerMemberId: 'owner', observedAt: stamp, runs: [], recent: [], ...activity } : null,
  });
  const proto = HTMLDialogElement.prototype, show = proto.showModal, close = proto.close;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  saveBoardLayout(localStorage, 'p', layout);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    proto.showModal = show; proto.close = close;
    host.remove(); localStorage.clear(); vi.unstubAllGlobals();
  });
  const render = (snapshot: ProjectSnapshot) => act(async () => { root.render(<BoardView snapshot={snapshot} mutate={mutate} onTeamCardChanged={changed} />); });
  const click = (button: HTMLButtonElement) => act(async () => button.click());
  const command = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.card-quick-actions button')]
    .find(button => button.textContent?.trim() === label)!;
  const open = () => click(host.querySelector<HTMLButtonElement>('.card-quick-trigger')!);
  await render(initial);
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('dialog.card-trash-change button')]
    .find(entry => entry.textContent?.trim() === label)!;
  return { host, confirm, archive, effects, trash, render, click, open, command, button, teamEffects, teamChange, teamTrash, changed };
}

describe('local trash', () => {
  const change = () => document.querySelector('dialog.card-trash-change');

  it.each(['kanban', 'table'] as const)('shows what hangs on the card and moves it only after confirmation in %s', async layout => {
    const { host, command, open, click, effects, trash, archive, button } = await localMenu(layout);
    await open();
    effects.mockResolvedValueOnce({ ...await effects(), dependencies: 2, proofs: 1, other: true, trello: 'again' });
    effects.mockClear();
    await click(command('In den Papierkorb'));
    expect(effects).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', cardId: 'active' });
    expect(change()?.textContent).toContain('Active');
    expect(change()?.textContent).toMatch(/Abhängigkeiten2.*Läufe und Nachweise1.*Weitere verknüpfte Arbeit.*bleibt erhalten.*Trello-Import/);
    await click(button('Abbrechen'));
    expect(change()).toBeNull();
    expect(trash).not.toHaveBeenCalled();
    await open();
    await click(command('In den Papierkorb'));
    expect(change()?.textContent).toContain('keine weitere Arbeit');
    await click(button('In den Papierkorb'));
    expect(trash).toHaveBeenCalledExactlyOnceWith({ action: 'move', projectId: 'p', cardId: 'active', confirmed: true,
      expected: { title: 'Active', columnId: 'todo', updatedAt: stamp, archivedAt: null } });
    expect(change()).toBeNull();
    expect(archive).not.toHaveBeenCalled();
    expect(host.querySelector('.board-bulk-result')?.textContent).toContain('Papierkorb');
  });

  it('keeps a card in active work on the board and explains why', async () => {
    const { command, open, click, effects, trash, button } = await localMenu('kanban');
    await open();
    effects.mockResolvedValueOnce({ ...await effects(), locked: true });
    await click(command('In den Papierkorb'));
    expect(change()?.querySelector('[role=alert]')?.textContent).toContain('laufende');
    expect(button('In den Papierkorb').disabled).toBe(true);
    await click(button('Abbrechen'));
    await open();
    await click(command('In den Papierkorb'));
    trash.mockRejectedValueOnce(Error('Kartenstand geändert. Prüfe den Papierkorb erneut.'));
    await click(button('In den Papierkorb'));
    expect(change()?.querySelector('[role=alert]')?.textContent).toContain('geändert');
    expect(button('In den Papierkorb').disabled).toBe(true);
  });

  it('restores the listed card and deletes it for good only after a second look', async () => {
    const { host, click, render, trash, effects, button } = await localMenu('table', { ...base, trash: { count: 1, columnIds: ['todo'] } });
    await click([...host.querySelectorAll<HTMLButtonElement>('.board-more-tools button')].find(entry => entry.textContent?.includes('Papierkorb (1)'))!);
    expect(trash).toHaveBeenCalledExactlyOnceWith({ action: 'list', projectId: 'p' });
    const dialog = document.querySelector<HTMLDialogElement>('dialog.card-trash[open]')!;
    const action = (label: string) => [...dialog.querySelectorAll<HTMLButtonElement>('li button')].find(entry => entry.textContent?.trim() === label)!;
    expect(dialog.textContent).toContain('Archiv · To Do');
    await render({ ...base, queue: { ...base.queue, state: 'running' } });
    expect(action('Wiederherstellen').disabled).toBe(true);
    expect(dialog.textContent).toContain('Warteschlange');
    await render(base);

    effects.mockResolvedValueOnce({ ...await effects(), discussions: 3 });
    await click(action('Endgültig löschen'));
    expect(change()?.textContent).toContain('Beiträge in Gesprächen3');
    expect(button('Endgültig löschen')).toBeUndefined();
    await click(button('Abbrechen'));
    await click(action('Endgültig löschen'));
    expect(change()?.textContent).toContain('nicht rückgängig');
    expect(trash).toHaveBeenCalledTimes(1);
    trash.mockRejectedValueOnce(Error('An dieser Karte hängt noch verknüpfte Arbeit. Sie bleibt im Papierkorb.'));
    await click(button('Endgültig löschen'));
    expect(trash).toHaveBeenLastCalledWith({ action: 'purge', permanent: true, projectId: 'p', cardId: 'active', stamp: 'entry', confirmed: true });
    expect(change()?.querySelector('[role=alert]')?.textContent).toContain('bleibt im Papierkorb');
    await click(button('Abbrechen'));

    await click(action('Wiederherstellen'));
    expect(change()?.textContent).toContain('Archiv · To Do');
    await click(button('Wiederherstellen'));
    expect(trash).toHaveBeenCalledWith({ action: 'restore', projectId: 'p', cardId: 'active', stamp: 'entry', confirmed: true });
    expect(dialog.textContent).toContain('Active · Karte wiederhergestellt');
    expect(dialog.textContent).toContain('Papierkorb ist leer');
  });
});

describe('trash of a team on this device', () => {
  const hosted = { ...base, team: { workspaceId: 'local', revisions: { active: 4, archived: 7 } } };
  const scope = { workspaceId: 'local', projectId: 'p', expectedMemberId: 'owner' };
  const change = () => document.querySelector('dialog.card-trash-change');

  it('sends the exact card through the team server and refreshes the board', async () => {
    const { command, open, click, button, teamEffects, teamChange, trash, changed, host } = await localMenu('kanban', hosted, true);
    await open();
    await click(command('In den Papierkorb'));
    expect(teamEffects).toHaveBeenCalledExactlyOnceWith({ ...scope, cardId: 'active' });
    expect(change()?.textContent).toContain('verschwindet für alle vom Board');
    expect(teamChange).not.toHaveBeenCalled();
    await click(button('In den Papierkorb'));
    expect(teamChange).toHaveBeenCalledExactlyOnceWith({ ...scope, cardId: 'active', action: 'trash', expectedRevision: 4,
      expectedArchiveStamp: 'a'.repeat(32), expectedArchivedAt: null, confirmed: true, mutationId: expect.any(String) });
    expect(trash).not.toHaveBeenCalled();
    expect(changed).toHaveBeenCalled();
    expect(host.querySelector('.board-bulk-result')?.textContent).toContain('Papierkorb');
  });

  it('stops when the card changed after the board was read', async () => {
    const { command, open, click, button, teamEffects, teamChange } = await localMenu('table', hosted, true);
    teamEffects.mockResolvedValueOnce({ ...await teamEffects({}), revision: 5 });
    await open();
    await click(command('In den Papierkorb'));
    expect(change()?.querySelector('[role=alert]')?.textContent).toContain('geändert');
    expect(button('In den Papierkorb').disabled).toBe(true);
    expect(teamChange).not.toHaveBeenCalled();
  });

  it('opens the shared trash from the board menu and marks waiting suggestions', async () => {
    const { host, click, teamTrash } = await localMenu('kanban', hosted, true, { pendingTrashRequests: true, pendingArchiveRequests: true });
    const entry = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('.board-more-tools button')].find(item => item.textContent?.includes(text));
    expect(host.querySelector('.board-archive-pending')?.textContent).toContain('Archiv, Papierkorb');
    expect(entry('Archiv · Review nötig')).toBeDefined();
    await click(entry('Papierkorb')!);
    expect(teamTrash).toHaveBeenCalledExactlyOnceWith(scope);
    expect(document.querySelector('dialog.card-trash[open]')?.textContent).toContain('Old');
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

  it('keeps the selection button in its place while a filter hides every card', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => { root.render(<BoardView snapshot={base} mutate={mutate} />); });
      const toggle = () => host.querySelector<HTMLButtonElement>('.board-selection-toggle')!;
      const search = async (value: string) => act(async () => {
        const field = host.querySelector<HTMLInputElement>('.board-search input')!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await search('gibt es nicht');
      expect(host.querySelector('.task-card')).toBeNull();
      expect(toggle().disabled).toBe(true);
      await search('');
      await act(async () => { toggle().click(); });
      await search('gibt es nicht');
      // Leaving the selection stays possible.
      expect(toggle().disabled).toBe(false);
      await act(async () => { toggle().click(); });
      expect(toggle().getAttribute('aria-pressed')).toBe('false');
    } finally {
      await act(async () => { root.unmount(); });
      host.remove(); vi.unstubAllGlobals();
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
