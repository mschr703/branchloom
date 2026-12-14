// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamManagerCheck, TeamManagerCoordinationOverview, TeamManagerGroupStatus, TeamManagerProposal } from '../../src/shared/team-manager-coordination';
import type { TeamCoordinationSave, TeamCoordinationTarget } from '../../src/shared/team-coordination';
import { TeamMemoryView } from '../../src/renderer/components/TeamMemoryView';

const scope = { projectId: 'project', workspaceId: 'workspace' };
const shop = '10000000-0000-4000-8000-000000000001';
const stock = '20000000-0000-4000-8000-000000000002';
const docs = '30000000-0000-4000-8000-000000000003';
const stamp = '2026-03-01T10:00:00Z';
const card = (id: string, title: string) => ({
  id, title, columnId: 'todo', priority: 'none' as const, planningArea: null, nextStep: null,
  runningSince: null, revision: 1, assigneeMemberId: null, plannedDueDate: null, completedAt: null, memberRun: null,
});
const board: CollaborativeTeamBoard = {
  projectName: 'Markt', observedAt: stamp, columns: [{ id: 'todo', name: 'Offen' }],
  queueState: 'off', projectPauseState: 'active', recentMemberRuns: [], truncated: false,
  cards: [card(shop, 'Shop'), card(stock, 'Inventar'), card(docs, 'Handbuch')],
};
const proposal: TeamManagerProposal = { cardIds: [shop, stock], expectedCards: { [shop]: 1, [stock]: 1 },
  agreement: 'Nutze das Bestandsfeld.', reason: 'Gemeinsame Schnittstelle im Plan', source: 'evidence' };
const overview: TeamManagerCoordinationOverview = { ...scope, canManage: true, canAnalyze: false, truncated: false,
  groups: [], proposals: [proposal] };
const group: TeamManagerGroupStatus = { groupId: 'group', revision: 4, locked: false, stale: false,
  cardIds: proposal.cardIds, expectedCards: proposal.expectedCards, agreement: proposal.agreement, expectedMessages: 3,
  state: 'blocked', detail: 'Rückfrage aus dem Shop offen.', runs: [
    { cardId: shop, state: 'finished', at: stamp, runId: 'shop-run' },
    { cardId: stock, state: 'waiting', at: null, runId: null },
  ] };
const check: TeamManagerCheck = { kind: 'json-fields', mappingCardId: shop, recordsCardId: stock,
  mappingFile: 'shop.json', recordsFile: 'inventory.json' };
const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

async function setup(report = overview, index = board) {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const read = vi.fn(async (_input: typeof scope) => report);
  const profile = vi.fn(async () => ({ workspaceId: scope.workspaceId, revision: 2, agentId: 'manager',
    agentName: 'Ada', agentKind: 'codex', agentEnabled: true }));
  const analyze = vi.fn(async (): Promise<TeamManagerProposal[]> => []);
  const save = vi.fn(async (input: TeamCoordinationSave) => ({
    ...scope, cardId: input.cardId, canManage: true, group: { id: input.groupId ?? 'new', revision: input.expectedRevision + 1 },
  }));
  const teamBoard = vi.fn(async () => index);
  const teamWorkspace = vi.fn(async () => ({
    member: { workspaceId: scope.workspaceId, id: 'manager', role: 'admin', revokedAt: null },
    projects: [{ id: scope.projectId, canAcceptPlan: true }, { id: 'other', canAcceptPlan: true }],
  }));
  const teamCoordination = vi.fn(async (target: TeamCoordinationTarget) => ({ ...target, canManage: true, group: null }));
  vi.stubGlobal('studio', { teamWorkspace, teamBoard, teamCoordination, saveTeamCoordination: save,
    teamManagerCoordination: read, analyzeTeamCoordination: analyze, teamManagerSettings: profile });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  });
  const onEditing = vi.fn();
  const onOpenCard = vi.fn();
  const render = (next = scope) => act(async () => {
    root.render(<TeamMemoryView {...next} onEditing={onEditing} onOpenCard={onOpenCard} />);
  });
  await render();
  const panel = () => host.querySelector<HTMLElement>('.team-manager-coordination')!;
  const toggle = () => panel().querySelector<HTMLButtonElement>('.manager-toggle')!;
  const button = (name: string) => [...panel().querySelectorAll('button')].find(item => item.textContent?.trim() === name)!;
  const click = (node: HTMLElement) => act(async () => { node.click(); });
  const enter = (selector: string, value: string) => act(async () => {
    const field = panel().querySelector(selector)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  const chooseCheck = async () => {
    await enter('select', shop);
    await enter('[placeholder="shop.json"]', check.mappingFile);
    await enter('[placeholder="inventory.json"]', check.recordsFile);
  };
  return { host, panel, render, click, enter, chooseCheck, button, toggle, read, profile, analyze, save, teamBoard,
    teamWorkspace, teamCoordination, onEditing, onOpenCard };
}

it('loads deterministic suggestions in a collapsed row for members without an AI or write request', async () => {
  const ui = await setup({ ...overview, canManage: false, proposals: [proposal, { ...proposal, cardIds: [stock, shop] }] });
  expect(ui.read).toHaveBeenCalledExactlyOnceWith(scope);
  expect(ui.toggle().getAttribute('aria-expanded')).toBe('false');
  expect(ui.toggle().textContent).toContain('1 Vorschlag');
  await ui.click(ui.toggle());
  expect(ui.panel().textContent).toContain('Automatisch erkannt');
  expect(ui.panel().textContent).toContain(proposal.reason);
  expect(ui.panel().querySelectorAll('li')).toHaveLength(1);
  await ui.click(ui.button('Inventar'));
  expect(ui.onOpenCard).toHaveBeenCalledExactlyOnceWith(stock);
  expect(ui.button('Vorschlag prüfen')).toBeUndefined();
  await tick();
  expect(ui.read).toHaveBeenCalledTimes(2);
  expect(ui.profile).not.toHaveBeenCalled();
  expect(ui.analyze).not.toHaveBeenCalled();
  expect(ui.save).not.toHaveBeenCalled();
});

it('requires a separate confirmation and sends the reviewed agreement and exact revisions without starting a model', async () => {
  const ui = await setup();
  await ui.click(ui.toggle());
  await ui.click(ui.button('Vorschlag prüfen'));
  expect(ui.onEditing).toHaveBeenLastCalledWith(true);
  expect(ui.host.querySelector('.team-coordination')).toBeNull();
  expect(ui.panel().querySelector('textarea')?.value).toBe(proposal.agreement);
  await ui.enter('textarea', '  Eine konkrete Absprache  ');
  expect(ui.save).not.toHaveBeenCalled();
  await ui.click(ui.button('Absprache bestätigen'));
  expect(ui.save).toHaveBeenCalledExactlyOnceWith({ ...scope, cardId: shop, groupId: null, expectedRevision: 0,
    cardIds: [shop, stock], expectedCards: proposal.expectedCards, agreement: 'Eine konkrete Absprache' });
  expect(ui.onEditing).toHaveBeenLastCalledWith(false);
  expect(ui.host.querySelector('.team-coordination')).not.toBeNull();
  expect(ui.analyze).not.toHaveBeenCalled();
});

it('requires two explicit file roles and safe distinct paths before sharing a field check', async () => {
  const ui = await setup();
  await ui.click(ui.toggle());
  await ui.click(ui.button('Vorschlag prüfen'));
  await ui.click(ui.panel().querySelector('input[type=checkbox]')!);
  expect(ui.button('Absprache bestätigen').disabled).toBe(true);
  expect(ui.panel().textContent).toContain('Hashes der Feldnamen');
  expect(ui.panel().textContent).toContain('beide Karten neu');
  await ui.chooseCheck();
  expect(ui.panel().textContent).toContain('Datensätzen · Inventar');
  for (const path of ['../shop.json', 'C:\\private.json', 'config.json', 'SHOP.json']) {
    await ui.enter('[placeholder="inventory.json"]', path);
    expect(ui.button('Absprache bestätigen').disabled).toBe(true);
  }
  expect(ui.save).not.toHaveBeenCalled();
  await ui.enter('[placeholder="inventory.json"]', 'inventory.json');
  await ui.click(ui.button('Absprache bestätigen'));
  expect(ui.save).toHaveBeenCalledExactlyOnceWith({ ...scope, cardId: shop, groupId: null, expectedRevision: 0,
    cardIds: [shop, stock], expectedCards: proposal.expectedCards, agreement: proposal.agreement, check, expectedMessages: 0 });
});

it('offers a check for an existing pair with a history warning and guards its message count', async () => {
  const ui = await setup({ ...overview, groups: [group] });
  await ui.click(ui.toggle());
  expect(ui.button('Vorschlag prüfen')).toBeUndefined();
  await ui.click(ui.button('Feldprüfung einrichten'));
  expect(ui.panel().textContent).toContain('neue Version');
  expect(ui.panel().textContent).toContain('offene Fragen');
  await ui.chooseCheck();
  await ui.click(ui.button('Absprache bestätigen'));
  expect(ui.save).toHaveBeenCalledExactlyOnceWith({ ...scope, cardId: shop, groupId: 'group', expectedRevision: 4,
    expectedMessages: 3, cardIds: [shop, stock], expectedCards: proposal.expectedCards, agreement: proposal.agreement, check });
});

it('disables an existing field check only when the admin explicitly removes and confirms it', async () => {
  const ui = await setup({ ...overview, groups: [{ ...group, check }] });
  await ui.click(ui.toggle());
  await ui.click(ui.button('Feldprüfung ändern'));
  expect(ui.button('Absprache bestätigen').disabled).toBe(true);
  await ui.click(ui.panel().querySelector('input[type=checkbox]')!);
  expect(ui.panel().textContent).toContain('entfernt die bisherige Feldprüfung');
  await ui.click(ui.button('Absprache bestätigen'));
  expect(ui.save).toHaveBeenCalledWith(expect.objectContaining({ check: null, expectedMessages: 3 }));
});

it('shows who waits for whom and supporting run facts without turning a finished run into integration success', async () => {
  const ui = await setup({ ...overview, groups: [group] }, { ...board, cards: board.cards.map(card => ({
    ...card, coordination: card.id === docs ? undefined : { id: group.groupId, openQuestions: 1, askedHere: card.id === shop ? 1 : 0 },
  })) });
  await ui.click(ui.toggle());
  expect(ui.panel().textContent).toContain('Shop wartet auf Inventar');
  expect(ui.panel().textContent).toContain(group.detail);
  expect(ui.panel().textContent).toContain('Lauf #shop-run');
  expect(ui.panel().textContent).not.toContain('stimmen überein');
  ui.read.mockResolvedValue({ ...overview, groups: [{ ...group, check, state: 'passed', detail: 'Vergleich' }] });
  await tick();
  expect(ui.panel().textContent).toContain('Prüfbeleg fehlt');
  expect(ui.panel().textContent).not.toContain('stimmen überein');
  ui.read.mockResolvedValue({ ...overview, groups: [{ ...group, check, state: 'passed', detail: 'Vergleich',
    runs: group.runs.map(run => ({ ...run, state: 'finished', digest: 'c'.repeat(64), runId: 'new-run' })) }] });
  await tick();
  expect(ui.panel().textContent).toContain('Feldnamen stimmen überein');
  expect(ui.panel().textContent).toContain('muss ein Test zeigen');
  ui.read.mockResolvedValue({ ...overview, groups: [{ ...group, state: 'passed',
    combinedTest: { head: 'd'.repeat(40), state: 'passed', at: new Date().toISOString(), detail: 'npm-Test' },
    runs: group.runs.map(run => ({ ...run, state: 'finished', runId: 'new-run' })) }] });
  await tick();
  expect(ui.panel().textContent).toContain('Gemeinsamer Test bestanden');
  expect(ui.panel().textContent).toContain('dddddddddd');
  expect(ui.panel().textContent).not.toContain('Feldnamen stimmen');
});

it('keeps automatic evidence visible while an explicit, profile-bound analysis runs and deduplicates results', async () => {
  const ui = await setup({ ...overview, canAnalyze: true });
  const result = deferred<TeamManagerProposal[]>();
  ui.analyze.mockReturnValue(result.promise);
  expect(ui.analyze).not.toHaveBeenCalled();
  await ui.click(ui.toggle());
  expect(ui.profile).toHaveBeenCalledWith(scope.workspaceId);
  expect(ui.panel().textContent).toContain('Kosten');
  expect(ui.analyze).not.toHaveBeenCalled();
  await ui.click(ui.button('KI-Vorschläge anfordern'));
  expect(ui.analyze).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedManagerId: 'manager', expectedManagerRevision: 2 });
  expect(ui.panel().textContent).toContain(proposal.reason);
  expect(ui.button('Analysiert…').disabled).toBe(true);
  await act(async () => { result.resolve([{ ...proposal, cardIds: [stock, shop], source: 'manager' },
    { ...proposal, cardIds: [shop, docs], expectedCards: { [shop]: 1, [docs]: 1 }, source: 'manager', reason: 'KI-Begründung' }]); });
  expect(ui.panel().querySelectorAll('li')).toHaveLength(2);
  expect(ui.panel().textContent).toContain('KI-Begründung');
  expect(ui.save).not.toHaveBeenCalled();
});

it('keeps drafts offline, prevents stale confirmation when a message arrives and clears denied data', async () => {
  const ui = await setup({ ...overview, groups: [group] });
  await ui.click(ui.toggle());
  await ui.click(ui.button('Feldprüfung einrichten'));
  await ui.chooseCheck();
  await ui.enter('textarea', 'Mein Entwurf');
  ui.read.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await tick();
  expect(ui.panel().textContent).toContain('Offline');
  expect(ui.button('Absprache bestätigen').disabled).toBe(true);
  ui.read.mockResolvedValue({ ...overview, groups: [{ ...group, expectedMessages: 4 }] });
  await tick();
  expect(ui.panel().querySelector('textarea')?.value).toBe('Mein Entwurf');
  expect(ui.panel().textContent).toContain('Teamstand hat sich geändert');
  expect(ui.button('Absprache bestätigen').disabled).toBe(true);
  ui.read.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  await tick();
  expect(ui.host.querySelector('.team-manager-coordination')).toBeNull();
  expect(ui.host.textContent).not.toContain('Mein Entwurf');
  expect(ui.save).not.toHaveBeenCalled();
});

it('prevents a second editor, respects active locks and offers JSON checks only for a pair', async () => {
  const trio = { ...proposal, cardIds: [shop, stock, docs], expectedCards: { ...proposal.expectedCards, [docs]: 1 } };
  const ui = await setup({ ...overview, proposals: [trio] });
  await ui.click(ui.toggle());
  await ui.click([...ui.host.querySelectorAll('button')].find(node => node.textContent === 'Karten verbinden')!);
  expect(ui.button('Vorschlag prüfen').disabled).toBe(true);
  await ui.click(ui.host.querySelector('.team-coordination-editor .text-button')!);
  await ui.click(ui.button('Vorschlag prüfen'));
  expect(ui.panel().querySelector('input[type=checkbox]')).toBeNull();
  await ui.click(ui.button('Abbrechen'));
  ui.read.mockResolvedValue({ ...overview, groups: [{ ...group, locked: true }] });
  await tick();
  expect(ui.button('Feldprüfung einrichten').disabled).toBe(true);
});

it('clears private manager proposals and the leave guard when the signed-in member changes', async () => {
  const ui = await setup();
  await ui.click(ui.toggle());
  await ui.click(ui.button('Vorschlag prüfen'));
  await ui.enter('textarea', 'Private manager draft');
  expect(ui.onEditing).toHaveBeenLastCalledWith(true);
  ui.teamWorkspace.mockResolvedValue({ member: { workspaceId: scope.workspaceId, id: 'other-manager', role: 'admin', revokedAt: null },
    projects: [{ id: scope.projectId, canAcceptPlan: true }] });
  await tick();
  expect(ui.panel().querySelector('textarea')).toBeNull();
  expect(ui.onEditing).toHaveBeenLastCalledWith(false);
  await ui.click(ui.toggle());
  await ui.click(ui.button('Vorschlag prüfen'));
  expect(ui.panel().querySelector('textarea')?.value).toBe(proposal.agreement);
  expect(ui.save).not.toHaveBeenCalled();
});

it('ignores a late AI response after switching to another project', async () => {
  const ui = await setup({ ...overview, canAnalyze: true });
  const result = deferred<TeamManagerProposal[]>();
  ui.analyze.mockReturnValue(result.promise);
  await ui.click(ui.toggle());
  await ui.click(ui.button('KI-Vorschläge anfordern'));
  const next = { ...scope, projectId: 'other' };
  ui.read.mockResolvedValue({ ...next, groups: [], proposals: [], canManage: false, canAnalyze: false, truncated: false });
  await ui.render(next);
  await act(async () => { result.resolve([{ ...proposal, source: 'manager', reason: 'Alter Vorschlag' }]); });
  await ui.click(ui.toggle());
  expect(ui.panel().textContent).not.toContain('Alter Vorschlag');
  expect(ui.panel().textContent).not.toContain(proposal.reason);
  expect(ui.analyze).toHaveBeenCalledOnce();
});

it('leaves the selected card and its editor usable if an older host lacks the manager route', async () => {
  const ui = await setup();
  await ui.click([...ui.host.querySelectorAll('button')].find(node => node.textContent === 'Karten verbinden')!);
  const editor = ui.host.querySelector('.team-coordination-editor textarea');
  expect(editor).not.toBeNull();
  ui.read.mockRejectedValue(new Error('Dieser Teamserver unterstützt noch keine Agentenabsprachen.'));
  await tick();
  expect(ui.panel()).toBeNull();
  expect(ui.host.querySelector('.team-coordination-editor textarea')).toBe(editor);
  await tick();
  expect(ui.read).toHaveBeenCalledTimes(2);
  expect(ui.host.querySelector('.team-memory-list')).not.toBeNull();
});

it('invalidates an old proposal when a newer board version arrives, even if the manager is still polling', async () => {
  const ui = await setup();
  await ui.click(ui.toggle());
  await ui.click(ui.button('Vorschlag prüfen'));
  await ui.enter('textarea', 'Angepasst');
  const old = deferred<TeamManagerCoordinationOverview>();
  ui.read.mockReturnValueOnce(old.promise);
  ui.teamBoard.mockResolvedValue({ ...board, cards: board.cards.map(card => card.id === shop ? { ...card, revision: 2 } : card) });
  await tick();
  expect(ui.button('Absprache bestätigen').disabled).toBe(true);
  await act(async () => { old.resolve(overview); });
  expect(ui.button('Absprache bestätigen').disabled).toBe(true);
  expect(ui.panel().querySelector('textarea')?.value).toBe('Angepasst');
  expect(ui.save).not.toHaveBeenCalled();
});
