// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { BoardView } from '../../src/renderer/components/BoardView';
import { CardReferenceNotice } from '../../src/renderer/components/CardReference';
import type { CardKnowledge, KnowledgeCard, KnowledgeRequest } from '../../src/shared/card-knowledge';
import type { Card, ProjectSnapshot } from '../../src/shared/types';

const stamp = '2026-01-01T12:00:00.000Z';
const card = (id: string, title: string, position: number): Card => ({ id, projectId: 'p', columnId: 'todo', title, description: '',
  priority: 'none', labels: [], position, createdAt: stamp, updatedAt: stamp, archivedAt: null }) as unknown as Card;
const base = {
  project: { id: 'p', name: 'Synthetic', path: 'C:\\synthetic', createdAt: stamp },
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [card('coin', 'Münze', 0), card('map', 'Karte', 1), card('shop', 'Laden bauen', 2)], references: ['coin', 'map'],
  agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} as unknown as ProjectSnapshot;
const hosted = { workspaceId: 'w', revisions: { coin: 1, map: 1, shop: 1 } };

function fixture() {
  let rows: Record<string, Partial<KnowledgeCard>> = {}, fail = false, next: Promise<void> | undefined;
  const calls: { request: KnowledgeRequest; team?: { workspaceId: string; expectedMemberId: string } }[] = [];
  const state = (id: string): KnowledgeCard => ({ id, stamp: 'stamp-' + id, title: base.cards.find(item => item.id === id)!.title, state: 'open',
    releasedAt: null, text: 'Text zu ' + id, truncated: false, ...rows[id] });
  const cardKnowledge = vi.fn(async (input: (typeof calls)[number]): Promise<CardKnowledge | undefined> => {
    calls.push(input);
    const { request } = input;
    await next;
    if (fail) throw Error('Kartenstand geändert.');
    if (request.action === 'release') for (const { id } of request.cards) rows[id] = { ...rows[id], state: 'released', releasedAt: stamp };
    if (request.action === 'withdraw') for (const { id } of request.cards) rows[id] = { ...rows[id], state: 'open', releasedAt: null };
    return { projectId: 'p', cards: (request.action === 'knowledge' ? request.cardIds : request.cards.map(item => item.id)).map(state) };
  });
  const show = HTMLDialogElement.prototype.showModal, close = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { cardKnowledge, localCardReferences: vi.fn(), teamCardReferences: vi.fn(),
    hostedTeamMemberActivity: async () => null, cardRunGate: async (cardId: string) => ({ projectId: 'p', cardId, dependencies: [] }) });
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); localStorage.clear(); vi.unstubAllGlobals();
    HTMLDialogElement.prototype.showModal = show; HTMLDialogElement.prototype.close = close;
  });
  const mutate = async <T,>(action: () => Promise<T>) => { try { return await action(); } catch { return null; } };
  const button = (label: string, scope: ParentNode = document) =>
    [...scope.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === label);
  return { host, calls, button, cardKnowledge,
    notice: (snapshot = base, more: Partial<Parameters<typeof CardReferenceNotice>[0]> = {}) => act(async () => {
      root.render(<CardReferenceNotice card={snapshot.cards[0]!} snapshot={snapshot} language="de" mutate={mutate} {...more} />); }),
    board: () => act(async () => { root.render(<BoardView snapshot={base} mutate={mutate} />); }),
    changes: () => calls.map(call => call.request).filter(request => request.action !== 'knowledge'),
    click: (label: string, scope?: ParentNode) => act(async () => { button(label, scope)!.click(); }),
    dialog: () => document.querySelector<HTMLDialogElement>('dialog.card-reference')!,
    set: (value: typeof rows) => { rows = value; }, setFail: (value: boolean) => { fail = value; }, wait: (value?: Promise<void>) => { next = value; } };
}

it('shows the exact text first and releases it only after the confirmation', async () => {
  const f = fixture();
  await f.notice();
  expect(f.host.textContent).toContain('Noch nicht als Projektwissen freigegeben.');
  await f.click('Als Projektwissen freigeben …');
  expect(f.dialog().open).toBe(true);
  expect(f.dialog().textContent).toContain('Text zu coin');
  expect(f.dialog().textContent).toContain('Ein Lauf bekommt ihn nur mit dieser Auswahl.');
  expect(f.dialog().textContent).not.toContain('Das gilt für alle im Projekt.');
  await f.click('Abbrechen', f.dialog());
  expect(f.changes()).toEqual([]);
  expect(f.host.textContent).toContain('Noch nicht als Projektwissen freigegeben.');

  await f.click('Als Projektwissen freigeben …');
  await f.click('Freigeben (1)', f.dialog());
  expect(f.changes()).toEqual([{ action: 'release', projectId: 'p', confirmed: true, cards: [{ id: 'coin', stamp: 'stamp-coin' }] }]);
  expect(f.dialog()).toBeNull();
  expect(f.host.querySelector('[role=status]')?.textContent).toBe('Freigegebenes Projektwissen seit 1. Jan. 2026. Vor dem Agentenstart auswählbar.');
  expect(f.button('Als Projektwissen freigeben …')).toBeUndefined();
  expect(f.button('Wieder zur Aufgabe machen …')).toBeTruthy();
});

it('takes a release back at once and says so when that fails', async () => {
  const f = fixture();
  f.set({ coin: { state: 'released', releasedAt: stamp } });
  await f.notice();
  f.setFail(true);
  await f.click('Freigabe zurücknehmen');
  expect(f.host.querySelector('[role=alert]')?.textContent).toContain('Es wurde nichts übernommen');
  f.setFail(false);
  await f.click('Neu prüfen', f.host);
  await f.click('Freigabe zurücknehmen');
  expect(f.changes().at(-1)).toEqual({ action: 'withdraw', projectId: 'p', confirmed: true, cards: [{ id: 'coin', stamp: 'stamp-coin' }] });
  expect(f.host.textContent).toContain('Noch nicht als Projektwissen freigegeben.');
});

it('keeps the keyboard at the card when the used button disappears', async () => {
  const f = fixture();
  await f.notice();
  // Opening a card never moves the keyboard here.
  expect(document.activeElement).toBe(document.body);
  await f.click('Als Projektwissen freigeben …');
  await f.click('Freigeben (1)', f.dialog());
  expect(document.activeElement).toBe(f.button('Freigabe zurücknehmen'));
  f.setFail(true);
  await f.click('Freigabe zurücknehmen');
  expect(document.activeElement).toBe(f.button('Neu prüfen'));
  f.setFail(false);
  await f.click('Neu prüfen', f.host);
  expect(document.activeElement).toBe(f.button('Freigabe zurücknehmen'));
  // Someone who already went on stays there.
  let answer!: () => void;
  f.wait(new Promise(resolve => { answer = resolve; }));
  await f.click('Freigabe zurücknehmen');
  const elsewhere = f.button('Wieder zur Aufgabe machen …')!;
  elsewhere.focus();
  await act(async () => answer());
  expect(f.host.textContent).toContain('Noch nicht als Projektwissen freigegeben.');
  expect(document.activeElement).toBe(elsewhere);
});

it('names a changed and a protected text and offers only what is possible', async () => {
  const f = fixture();
  f.set({ coin: { state: 'changed', releasedAt: stamp } });
  await f.notice();
  expect(f.host.textContent).toContain('Der Text hat sich seit der Freigabe geändert');
  expect(f.button('Als Projektwissen freigeben …')).toBeTruthy();
  expect(f.button('Freigabe zurücknehmen')).toBeTruthy();
  f.set({ coin: { state: 'protected', releasedAt: null, text: null } });
  await f.notice({ ...base, cards: [{ ...base.cards[0]!, updatedAt: '2026-01-02T12:00:00.000Z' }, ...base.cards.slice(1)] });
  expect(f.host.textContent).toContain('möglicherweise Zugangsdaten');
  expect(f.button('Als Projektwissen freigeben …')).toBeUndefined();
  expect(f.button('Freigabe zurücknehmen')).toBeUndefined();
});

it('asks for a new check after a conflict and shows the new text', async () => {
  const f = fixture();
  await f.notice();
  await f.click('Als Projektwissen freigeben …');
  f.setFail(true);
  await f.click('Freigeben (1)', f.dialog());
  expect(f.dialog().querySelector('[role=alert]')?.textContent).toContain('Es wurde nichts übernommen');
  expect(f.dialog().textContent).not.toContain('Text zu coin');
  f.setFail(false);
  f.set({ coin: { text: 'Neuer Text', stamp: 'fresh', truncated: true } });
  await f.click('Neu prüfen', f.dialog());
  expect(f.dialog().textContent).toContain('Neuer Text');
  expect(f.dialog().textContent).toContain('Gekürzt. Ein Agent bekommt nur diesen Teil.');
  await f.click('Freigeben (1)', f.dialog());
  expect(f.changes().at(-1)).toMatchObject({ cards: [{ id: 'coin', stamp: 'fresh' }] });
});

it('takes the way of the team where this device hosts it and stays readable elsewhere', async () => {
  const f = fixture(), snapshot = { ...base, team: hosted } as ProjectSnapshot;
  await f.notice(snapshot);
  // Without the owner of this device there is no way to ask the team server.
  expect(f.calls).toEqual([]);
  expect(f.host.textContent).not.toContain('Projektwissen');
  await f.notice(snapshot, { ownerMemberId: 'owner' });
  await f.click('Als Projektwissen freigeben …');
  expect(f.dialog().textContent).toContain('Das gilt für alle im Projekt.');
  await f.click('Freigeben (1)', f.dialog());
  expect(f.calls.map(call => [call.team, call.request.action])).toEqual([
    [{ workspaceId: 'w', expectedMemberId: 'owner' }, 'knowledge'], [{ workspaceId: 'w', expectedMemberId: 'owner' }, 'knowledge'],
    [{ workspaceId: 'w', expectedMemberId: 'owner' }, 'release']]);
});

it('stays quiet for an older team server, an archived card and an ordinary task', async () => {
  const f = fixture();
  f.cardKnowledge.mockResolvedValueOnce(undefined);
  await f.notice({ ...base, team: hosted } as ProjectSnapshot, { ownerMemberId: 'owner' });
  expect(f.host.textContent).toContain('Kein Agent kann diese Karte starten.');
  expect(f.host.textContent).not.toContain('Projektwissen');
  f.cardKnowledge.mockClear();
  await f.notice({ ...base, cards: [{ ...base.cards[0]!, archivedAt: stamp }] } as ProjectSnapshot);
  await f.notice({ ...base, references: [] } as ProjectSnapshot);
  expect(f.cardKnowledge).not.toHaveBeenCalled();
});

it('ignores a late answer about the text before a change', async () => {
  const f = fixture();
  let answer!: () => void;
  f.wait(new Promise(resolve => { answer = resolve; }));
  f.set({ coin: { state: 'released', releasedAt: stamp } });
  await f.notice();
  expect(f.host.textContent).not.toContain('Projektwissen');
  f.wait();
  f.set({ coin: { state: 'changed', releasedAt: stamp } });
  await f.notice({ ...base, cards: [{ ...base.cards[0]!, updatedAt: '2026-01-02T12:00:00.000Z' }, ...base.cards.slice(1)] });
  f.set({ coin: { state: 'released', releasedAt: stamp } });
  await act(async () => answer());
  expect(f.host.textContent).toContain('Der Text hat sich seit der Freigabe geändert');
});

it('releases several references of a selection and leaves the rest out with a reason', async () => {
  const f = fixture();
  await f.board();
  await f.click('Karten auswählen');
  const boxes = () => [...f.host.querySelectorAll<HTMLInputElement>('.board-card-wrap input[type=checkbox], [data-card-id] input[type=checkbox]')];
  await act(async () => { f.host.querySelector<HTMLInputElement>('.board-bulk-all input')!.click(); });
  const actions = () => f.host.querySelector('.board-bulk-actions')!;
  // An ordinary task is part of the selection.
  expect(f.button('Als Projektwissen freigeben …', actions())).toBeUndefined();
  await act(async () => { boxes().at(-1)!.click(); });
  f.set({ map: { state: 'protected', text: null } });
  await f.click('Als Projektwissen freigeben …', actions());
  expect(f.dialog().querySelector('[data-kept]')?.textContent).toContain('Karte');
  expect(f.dialog().querySelector('[data-kept]')?.textContent).toContain('möglicherweise Zugangsdaten');
  await f.click('Freigeben (1)', f.dialog());
  expect(f.changes()).toMatchObject([{ action: 'release', cards: [{ id: 'coin' }] }]);
  expect(f.host.querySelector('.board-bulk-result')?.textContent).toBe('Als Projektwissen freigegeben: 1');
});

it('leaves out what is released already', async () => {
  const f = fixture();
  f.set({ map: { state: 'released', releasedAt: stamp } });
  await f.board();
  await f.click('Karten auswählen');
  for (const id of [0, 1]) await act(async () => { f.host.querySelectorAll<HTMLInputElement>('.board-card-wrap input[type=checkbox], [data-card-id] input[type=checkbox]')[id]!.click(); });
  await f.click('Als Projektwissen freigeben …', f.host.querySelector('.board-bulk-actions')!);
  expect(f.dialog().querySelector('.card-reference-summary')?.textContent).toBe('Wird freigegeben: 1 · Schon freigegeben: 1');
  await f.click('Freigeben (1)', f.dialog());
  expect(f.changes()).toMatchObject([{ action: 'release', cards: [{ id: 'coin' }] }]);
});
