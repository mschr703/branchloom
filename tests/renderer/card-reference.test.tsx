// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { saveBoardLayout } from '../../src/renderer/board-view-preference';
import { filterBoardCards } from '../../src/renderer/board-filters';
import { BoardView } from '../../src/renderer/components/BoardView';
import { CardReferenceNotice } from '../../src/renderer/components/CardReference';
import type { ReferencePreview, ReferenceRequest } from '../../src/shared/card-reference';
import type { Card, ProjectSnapshot } from '../../src/shared/types';

const stamp = '2026-01-01T00:00:00.000Z';
const card = (id: string, title: string, position: number): Card => ({ id, projectId: 'p', columnId: 'todo', title, description: '',
  priority: 'none', labels: [], position, createdAt: stamp, updatedAt: stamp, archivedAt: null }) as unknown as Card;
const base: ProjectSnapshot = {
  project: { id: 'p', name: 'Synthetic', path: 'C:\\synthetic', createdAt: stamp },
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: true, agentId: 'agent', model: null, effort: null }],
  cards: [card('coin', 'Currency', 0), card('map', 'Map', 1), card('shop', 'Shop', 2)],
  agents: [{ id: 'agent', name: 'Synthetic agent', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} as unknown as ProjectSnapshot;
const row = (id: string, more: Partial<ReferencePreview> = {}): ReferencePreview => ({ id, title: base.cards.find(item => item.id === id)!.title,
  columnName: 'To Do', stamp: 'stamp-' + id, reference: false, protection: null, waiting: [], runs: 0, ...more });

async function board(initial = base, layout: 'kanban' | 'table' = 'kanban', ownerMemberId?: string) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let rows = [row('coin'), row('map'), row('shop')];
  let fail = false;
  const calls: ReferenceRequest[] = [];
  const request = vi.fn(async (input: ReferenceRequest) => {
    calls.push(input);
    if (input.action === 'preview') return { projectId: 'p', items: [], preview: rows.filter(item => input.cardIds.includes(item.id)) };
    if (fail) throw Error('Kartenstand geändert.');
    return { projectId: 'p', items: input.action === 'convert' ? rows.filter(item => input.cards.some(c => c.id === item.id)) : [] };
  });
  const show = HTMLDialogElement.prototype.showModal, close = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const shared = vi.fn((input: { workspaceId: string; expectedMemberId: string; request: ReferenceRequest }) => request(input.request));
  const onTeamCardChanged = vi.fn(async () => undefined);
  vi.stubGlobal('studio', { localCardReferences: request, teamCardReferences: shared,
    hostedTeamMemberActivity: async () => ownerMemberId ? { ownerMemberId, observedAt: stamp, runs: [] } : null,
    cardRunGate: async (cardId: string) => ({ projectId: 'p', cardId, dependencies: [] }) });
  saveBoardLayout(localStorage, 'p', layout);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); localStorage.clear(); vi.unstubAllGlobals();
    HTMLDialogElement.prototype.showModal = show; HTMLDialogElement.prototype.close = close;
  });
  // The app reports a failed change itself and returns null.
  const mutate = async <T,>(action: () => Promise<T>) => { try { return await action(); } catch { return null; } };
  const render = (snapshot: ProjectSnapshot) => act(async () => { root.render(<BoardView snapshot={snapshot} mutate={mutate} onTeamCardChanged={onTeamCardChanged} />); });
  await render(initial);
  const button = (label: string, scope: ParentNode = document) =>
    [...scope.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === label);
  const dialog = () => document.querySelector<HTMLDialogElement>('dialog.card-reference')!;
  return { host, render, button, dialog, calls, request, shared, onTeamCardChanged, setRows(next: ReferencePreview[]) { rows = next; }, setFail(next: boolean) { fail = next; },
    changes: () => calls.filter(call => call.action === 'convert' || call.action === 'restore'),
    click: (label: string, scope?: ParentNode) => act(async () => { button(label, scope)!.click(); }),
    menu: (index = 0) => act(async () => { host.querySelectorAll<HTMLButtonElement>('.card-quick-trigger')[index]!.click(); }) };
}

describe('turning cards into references on the board', () => {
  it.each(['kanban', 'table'] as const)('names the consequences first and saves only after confirmation in %s', async layout => {
    const f = await board(base, layout);
    f.setRows([row('coin', { waiting: [{ id: 'shop', title: 'Shop' }], runs: 2 })]);
    await f.menu();
    await f.click('Zur Referenz machen …');
    expect(f.dialog().open).toBe(true);
    expect(f.dialog().textContent).toContain('Kein Agent kann sie starten');
    expect(f.dialog().textContent).toContain('Darauf warten: Shop');
    expect(f.dialog().textContent).toContain('Frühere Läufe bleiben im Verlauf: 2');
    await f.click('Abbrechen', f.dialog());
    expect(f.dialog()).toBeNull();
    expect(f.changes()).toEqual([]);

    await f.menu();
    await f.click('Zur Referenz machen …');
    await f.click('Zur Referenz machen (1)', f.dialog());
    expect(f.changes()).toEqual([{ action: 'convert', projectId: 'p', confirmed: true, cards: [{ id: 'coin', stamp: 'stamp-coin' }] }]);
    expect(f.dialog()).toBeNull();
    expect(f.host.querySelector('.board-bulk-result')?.textContent).toBe('Zur Referenz gemacht: 1');
  });

  it('leaves protected cards and existing references out of a selection and says why', async () => {
    const f = await board({ ...base, cards: [...base.cards, card('tip', 'Tip', 3)], references: ['tip'] });
    f.setRows([row('coin'), row('map', { protection: 'planned' }), row('shop', { protection: 'reviewed' }), { ...row('coin'), id: 'tip', title: 'Tip', reference: true }]);
    await f.click('Karten auswählen');
    await act(async () => { f.host.querySelector<HTMLInputElement>('.board-bulk-all input')!.click(); });
    await f.click('Zur Referenz machen …', f.host.querySelector('.board-bulk-actions')!);
    expect(f.dialog().querySelector('.card-reference-summary')?.textContent).toBe('Wird geändert: 1 · Bleibt Aufgabe: 2 · Schon Referenz: 1');
    const kept = f.dialog().querySelector('[data-kept]')!;
    expect(kept.textContent).toContain('Map');
    expect(kept.textContent).toContain('Gehört zu einem offenen Ablauf');
    expect(kept.textContent).toContain('Bereits geprüft oder freigegeben');
    await f.click('Zur Referenz machen (1)', f.dialog());
    expect(f.changes()).toMatchObject([{ cards: [{ id: 'coin' }] }]);
  });

  it('offers nothing to confirm when every card is protected', async () => {
    const f = await board();
    f.setRows([row('coin', { protection: 'running' })]);
    await f.menu();
    await f.click('Zur Referenz machen …');
    expect(f.dialog().textContent).toContain('Ein Agent arbeitet daran');
    expect(f.button('Zur Referenz machen (0)', f.dialog())!.disabled).toBe(true);
  });

  it('writes nothing after a conflict and asks for a new check', async () => {
    const f = await board();
    await f.menu();
    await f.click('Zur Referenz machen …');
    f.setFail(true);
    await f.click('Zur Referenz machen (1)', f.dialog());
    expect(f.dialog().querySelector('[role="alert"]')?.textContent).toContain('Es wurde nichts übernommen');
    expect(f.button('Zur Referenz machen (1)', f.dialog())).toBeUndefined();
    f.setFail(false);
    f.setRows([row('coin', { stamp: 'fresh' })]);
    await f.click('Neu prüfen', f.dialog());
    await f.click('Zur Referenz machen (1)', f.dialog());
    expect(f.changes().at(-1)).toMatchObject({ cards: [{ id: 'coin', stamp: 'fresh' }] });
  });

  it('marks a reference, filters for it and turns it back into a task', async () => {
    const f = await board({ ...base, references: ['map'] });
    const marked = f.host.querySelector('[data-card-id="map"]')!;
    expect(marked.querySelector('.card-reference-mark')?.textContent).toBe('Referenz');
    expect(marked.textContent).not.toContain('Synthetic agent');
    expect(f.host.querySelectorAll('.card-reference-mark')).toHaveLength(1);
    const status = f.host.querySelector<HTMLSelectElement>('select[aria-label="Archivstatus filtern"]')!;
    expect([...status.options].map(option => option.textContent)).toContain('Referenzen (1)');
    await act(async () => { status.value = 'references'; status.dispatchEvent(new Event('change', { bubbles: true })); });
    expect([...f.host.querySelectorAll('.board-card-wrap')].map(item => item.getAttribute('data-card-id'))).toEqual(['map']);

    f.setRows([row('map', { reference: true, stamp: 'marker' })]);
    await f.menu();
    expect(f.button('Zur Referenz machen …')).toBeUndefined();
    await f.click('Wieder zur Aufgabe machen …');
    expect(f.dialog().textContent).toContain('Jetzt startet nichts');
    await f.click('Wieder zur Aufgabe machen (1)', f.dialog());
    expect(f.changes()).toEqual([{ action: 'restore', projectId: 'p', confirmed: true, cards: [{ id: 'map', stamp: 'marker' }] }]);
    expect(f.host.querySelector('.board-bulk-result')?.textContent).toBe('Wieder Aufgabe: 1');
  });

  it('does not offer an undo while the queue could claim the card', async () => {
    const f = await board({ ...base, references: ['coin'], queue: { ...base.queue, state: 'running' } });
    f.setRows([row('coin', { reference: true })]);
    await f.menu();
    await f.click('Wieder zur Aufgabe machen …');
    expect(f.dialog().textContent).toContain('Pausiere zuerst die Warteschlange');
    expect(f.button('Wieder zur Aufgabe machen (1)', f.dialog())!.disabled).toBe(true);
  });

  it('stays out of team projects', async () => {
    const f = await board({ ...base, team: { workspaceId: 'w', revisions: { coin: 1, map: 1, shop: 1 } } });
    await f.menu();
    expect(f.button('Zur Referenz machen …')).toBeUndefined();
  });

  it.each(['kanban', 'table'] as const)('takes the way of the team when this device hosts it in %s', async layout => {
    const team = { workspaceId: 'w', revisions: { coin: 1, map: 1, shop: 1 } };
    const f = await board({ ...base, team }, layout, 'owner');
    await f.menu();
    await f.click('Zur Referenz machen …');
    expect(f.dialog().textContent).toContain('Das gilt für alle im Projekt.');
    await f.click('Zur Referenz machen (1)', f.dialog());
    // The team server checks the owner again. The local shortcut stays closed for a shared project.
    expect(f.shared.mock.calls.map(([input]) => [input.workspaceId, input.expectedMemberId, input.request.action])).toEqual([['w', 'owner', 'preview'], ['w', 'owner', 'convert']]);
    expect(f.request).toHaveBeenCalledTimes(2);
    expect(f.onTeamCardChanged).toHaveBeenCalledOnce();
    await f.render({ ...base, team, references: ['coin'] });
    await f.menu();
    f.setRows([row('coin', { reference: true })]);
    await f.click('Wieder zur Aufgabe machen …');
    await f.click('Wieder zur Aufgabe machen (1)', f.dialog());
    expect(f.shared.mock.lastCall?.[0]).toMatchObject({ workspaceId: 'w', request: { action: 'restore', cards: [{ id: 'coin' }] } });
  });

  it('changes a selection of the hosted team in one step', async () => {
    const f = await board({ ...base, team: { workspaceId: 'w', revisions: { coin: 1, map: 1, shop: 1 } } }, 'kanban', 'owner');
    await f.click('Karten auswählen');
    await act(async () => { f.host.querySelector<HTMLInputElement>('.board-bulk-all input')!.click(); });
    await f.click('Zur Referenz machen …', f.host.querySelector('.board-bulk-actions')!);
    f.setFail(true);
    await f.click('Zur Referenz machen (3)', f.dialog());
    expect(f.dialog().querySelector('[role=alert]')?.textContent).toContain('Es wurde nichts übernommen');
    expect(f.onTeamCardChanged).not.toHaveBeenCalled();
    f.setFail(false);
    await f.click('Neu prüfen', f.dialog());
    await f.click('Zur Referenz machen (3)', f.dialog());
    expect(f.shared.mock.lastCall?.[0].request).toMatchObject({ action: 'convert', cards: [{ id: 'coin' }, { id: 'map' }, { id: 'shop' }] });
    expect(f.onTeamCardChanged).toHaveBeenCalledOnce();
  });

  it('offers the way back on the opened card only where this device hosts the team', async () => {
    const f = await board({ ...base, team: { workspaceId: 'w', revisions: { coin: 1 } } }, 'kanban', 'owner');
    const host = document.createElement('div'), root = createRoot(host);
    document.body.append(host);
    onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); });
    const show = (ownerMemberId?: string) => act(async () => {
      root.render(<CardReferenceNotice card={base.cards[0]!} language="de" mutate={async action => action()} ownerMemberId={ownerMemberId} onTeamChange={() => void f.onTeamCardChanged()}
        snapshot={{ ...base, team: { workspaceId: 'w', revisions: { coin: 1 } }, references: ['coin'] }} />);
    });
    await show();
    expect(host.textContent).toContain('Kein Agent kann diese Karte starten');
    expect(host.querySelector('button')).toBeNull();
    await show('owner');
    f.setRows([row('coin', { reference: true })]);
    await f.click('Wieder zur Aufgabe machen …', host);
    await f.click('Wieder zur Aufgabe machen (1)', f.dialog());
    expect(f.shared.mock.lastCall?.[0].request).toMatchObject({ action: 'restore' });
    expect(f.onTeamCardChanged).toHaveBeenCalledOnce();
  });

  it('keeps archived references out of the reference filter', () => {
    const cards = [base.cards[0]!, { ...base.cards[1]!, archivedAt: stamp }, base.cards[2]!];
    expect(filterBoardCards(cards, { query: '', columnId: '', visibility: 'references', references: new Set(['coin', 'map']) })
      .map(item => item.id)).toEqual(['coin']);
  });
});
