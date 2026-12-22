// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import type { IdeaTransfer } from '../../src/shared/idea-transfer';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot = {
  project: { id: 'p', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '' },
  columns: [], cards: [], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} as unknown as ProjectSnapshot;
const idea = (id: string, cardId: string | null): Idea => ({ id, projectId: 'p', title: 'Note ' + id, body: '', category: 'backlog', turns: [],
  cardId, acceptedPlanNodeId: null, mergedIntoIdeaId: null, createdAt: '', updatedAt: '2026-01-01T00:00:00Z' });
const preview: IdeaTransfer = { at: '2026-01-02T10:00:00Z', stamp: 'one', back: [{ ideaId: 'a', cardId: 'ka', title: 'Note a' }, { ideaId: 'b', cardId: 'kb', title: 'Note b' }],
  stay: [{ cardId: 'kc', title: 'Note c', reason: 'edited' }, { cardId: 'kd', title: 'Note d', reason: 'needed' }] };

let host: HTMLDivElement, root: Root, saved: Idea[], current: IdeaTransfer | null;
const ideaTransfer = vi.fn(async (input: { action: string }) => {
  if (input.action === 'undo') { saved = saved.map(item => ({ ...item, cardId: ['a', 'b'].includes(item.id) ? null : item.cardId })); current = null; }
  return current;
});
const onOpenCard = vi.fn(), onPlanApplied = vi.fn();
beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  saved = [idea('a', 'ka'), idea('b', 'kb'), idea('c', 'kc'), idea('d', 'kd'), idea('e', null)]; current = preview;
  for (const mock of [ideaTransfer, onOpenCard, onPlanApplied]) mock.mockClear();
});
afterEach(async () => { await act(async () => root.unmount()); Reflect.deleteProperty(window, 'studio'); document.body.replaceChildren(); });

async function show(extra: Partial<ProjectSnapshot> = {}) {
  Object.defineProperty(window, 'studio', { configurable: true, value: { ideas: async () => saved, ideaTransfer } });
  await act(async () => { root.render(<IdeasView snapshot={{ ...snapshot, ...extra }} mutate={async action => action()} onOpenCard={onOpenCard} onPlanApplied={onPlanApplied} />); });
}
const button = (label: string, inside: ParentNode = host) => [...inside.querySelectorAll('button')].find(item => item.textContent!.trim().startsWith(label))!;
const click = (item: HTMLElement) => act(async () => { item.focus(); item.click(); });
const panel = () => host.querySelector<HTMLElement>('.idea-transfer');
const stage = (label: string) => click(button(label, host.querySelector('.ideas-stage-filter')!));

it('shows what goes back and what stays before anything changes', async () => {
  await show();
  expect(panel()).toBeNull();
  await stage('Verarbeitet');
  expect(panel()!.textContent).toContain('Zuletzt ins Board übernommen: 4');
  await click(button('Zurücknehmen', panel()!));
  expect(ideaTransfer.mock.calls.every(([input]) => input.action === 'read')).toBe(true);
  expect([...panel()!.querySelectorAll('h4')].map(item => item.textContent)).toEqual(['Zurück in den Ideenraum (2)', 'Bleiben auf dem Board (2)']);
  expect([...panel()!.querySelectorAll('li')].map(item => item.textContent)).toEqual(['Note a', 'Note b', 'Note cseitdem geändert', 'Note dGrundlage für eine Karte, die bleibt']);
  await click(button('Note c', panel()!));
  expect(onOpenCard).toHaveBeenCalledWith('kc');
  await click(button('Abbrechen', panel()!));
  expect(document.activeElement).toBe(button('Zurücknehmen', panel()!));
  expect(ideaTransfer.mock.calls.some(([input]) => input.action === 'undo')).toBe(false);
});

it('takes the shown cards back, refreshes the board and leads to the open notes', async () => {
  await show();
  await stage('Verarbeitet');
  await click(button('Zurücknehmen', panel()!));
  await click(button('Zurücknehmen (2)', panel()!));
  expect(ideaTransfer).toHaveBeenCalledWith({ projectId: 'p', action: 'undo', stamp: 'one', confirmed: true });
  expect(onPlanApplied).toHaveBeenCalledOnce();
  expect(panel()!.querySelector('[role=status]')!.textContent).toBe('Wieder offen: 2');
  expect(panel()!.contains(document.activeElement)).toBe(true);
  await click(button('Offene Notizen zeigen', panel()!));
  expect([...host.querySelectorAll('.ideas-note-open strong')].map(item => item.textContent)).toEqual(['Note a', 'Note b', 'Note e']);
  expect(panel()).toBeNull();
});

it('keeps the panel open with the reason and the new state when a card changed meanwhile', async () => {
  await show();
  await stage('Verarbeitet');
  await click(button('Zurücknehmen', panel()!));
  ideaTransfer.mockImplementationOnce(async () => { current = { ...preview, stamp: 'two', back: preview.back.slice(0, 1) };
    throw new Error("Error invoking remote method 'ideaTransfer': Error: An den Karten hat sich etwas geändert. Bitte erneut prüfen."); });
  await click(button('Zurücknehmen (2)', panel()!));
  expect(panel()!.querySelector('[role=alert]')!.textContent).toBe('An den Karten hat sich etwas geändert. Bitte erneut prüfen.');
  expect(button('Zurücknehmen (1)', panel()!).disabled).toBe(false);
  expect(onPlanApplied).not.toHaveBeenCalled();
});

it('stays away without a transfer, in a shared project and when the question fails', async () => {
  current = null;
  await show();
  await stage('Verarbeitet');
  expect(panel()).toBeNull();
  await act(async () => root.unmount()); root = createRoot(host); ideaTransfer.mockClear(); current = preview;
  await show({ team: { workspaceId: 'w' } } as never);
  await stage('Verarbeitet');
  expect([panel(), ideaTransfer.mock.calls.length]).toEqual([null, 0]);
  // The offer is an extra. A failing answer never takes the notes away.
  for (const broken of [undefined, async () => { throw new Error('Synthetic stop'); }]) {
    await act(async () => root.unmount()); root = createRoot(host);
    Object.defineProperty(window, 'studio', { configurable: true, value: { ideas: async () => saved, ideaTransfer: broken } });
    await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async action => action()} onOpenCard={onOpenCard} />); });
    await stage('Verarbeitet');
    expect([panel(), host.querySelectorAll('.ideas-note').length]).toEqual([null, 4]);
  }
});
