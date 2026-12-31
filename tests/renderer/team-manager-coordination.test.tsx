// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { MANAGER_CODE_HIDDEN, type TeamManagerCheck, type TeamManagerCoordinationOverview, type TeamManagerGroupStatus,
  type TeamManagerProposal } from '../../src/shared/team-manager-coordination';
import type { TeamCoordinationSave, TeamCoordinationTarget } from '../../src/shared/team-coordination';
import { TEAM_BASE_GROUPED } from '../../src/shared/team-card-base';
import { checkedAgreementOrder, TEAM_ORDER_CYCLE } from '../../src/shared/team-run-order';
import { TeamManagerAttention } from '../../src/renderer/components/TeamManagerAttention';
import { managerSignals, managerReportKey } from '../../src/renderer/team-manager-attention';
import { managerMoments } from '../../src/renderer/manager-moments';
import { mayHaveReport } from '../../src/renderer/team-manager-evidence';
import { TEAM_RUN_READY, TEAM_RUN_WAITING } from '../../src/shared/team-run-gate';
import { DeviceTeamManager } from '../../src/renderer/components/DeviceTeamManager';
import { TeamMemoryView } from '../../src/renderer/components/TeamMemoryView';

const scope = { projectId: 'project', workspaceId: 'workspace' };
const managerScope = { ...scope, expectedMemberId: 'manager' };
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

async function setup(report = overview, index = board, rights = {}) {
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
    projects: [{ id: scope.projectId, canAcceptPlan: true, ...rights }, { id: 'other', canAcceptPlan: true }],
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
  expect(ui.read).toHaveBeenCalledExactlyOnceWith(managerScope);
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
  expect(ui.panel().querySelector('.manager-order-choice')).toBeNull();
  await ui.enter('textarea', '  Eine konkrete Absprache  ');
  expect(ui.save).not.toHaveBeenCalled();
  await ui.click(ui.button('Absprache bestätigen'));
  expect(ui.save).toHaveBeenCalledExactlyOnceWith({ ...managerScope, cardId: shop, groupId: null, expectedRevision: 0,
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
  expect(ui.panel().textContent).toContain('beide Karten einen Lauf mit dieser Absprache');
  await ui.chooseCheck();
  expect(ui.panel().textContent).toContain('Datensätzen · Inventar');
  for (const path of ['../shop.json', 'C:\\private.json', 'config.json', 'SHOP.json']) {
    await ui.enter('[placeholder="inventory.json"]', path);
    expect(ui.button('Absprache bestätigen').disabled).toBe(true);
  }
  expect(ui.save).not.toHaveBeenCalled();
  await ui.enter('[placeholder="inventory.json"]', 'inventory.json');
  await ui.click(ui.button('Absprache bestätigen'));
  expect(ui.save).toHaveBeenCalledExactlyOnceWith({ ...managerScope, cardId: shop, groupId: null, expectedRevision: 0,
    cardIds: [shop, stock], expectedCards: proposal.expectedCards, agreement: proposal.agreement, check, expectedMessages: 0 });
});

it('requires a complete spatial agreement and an explicit choice of transition owner before saving', async () => {
  const ui = await setup({ ...overview, groups: [group] });
  await ui.click(ui.toggle());
  await ui.click(ui.button('Feldprüfung einrichten'));
  await ui.click(ui.button('Anschluss'));
  await ui.enter('select', shop);
  await ui.enter('[placeholder="station.json"]', 'station.json');
  await ui.enter('[placeholder="track.json"]', 'track.json');
  expect(ui.button('Absprache bestätigen').disabled).toBe(true);
  const position = { x: 0, y: -3, z: 12, heading: 350, width: 5, height: 8 };
  for (const [field, n] of Object.entries(position)) await ui.enter('input[name="' + field + '"]', String(n));
  await ui.enter('input[name=heading]', '360');
  expect(ui.button('Absprache bestätigen').disabled).toBe(true);
  await ui.enter('input[name=heading]', '350');
  await ui.click(ui.button('Absprache bestätigen'));
  expect(ui.save).toHaveBeenCalledWith(expect.objectContaining({ check: {
    kind: 'join-point', mappingCardId: shop, recordsCardId: stock, mappingFile: 'station.json', recordsFile: 'track.json',
    point: { ...position, unit: 'stud' },
  } }));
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
  expect(ui.save).toHaveBeenCalledExactlyOnceWith({ ...managerScope, cardId: shop, groupId: 'group', expectedRevision: 4,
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

it('states that results need code access instead of calling them unchecked or offering a check', async () => {
  const ended = { ...group, state: 'unchecked' as const, detail: MANAGER_CODE_HIDDEN,
    runs: group.runs.map(run => ({ ...run, state: 'finished' as const, at: stamp, runId: 'run-' + run.cardId })) };
  const ui = await setup({ ...overview, groups: [ended] }, board, { canReadCode: false });
  await ui.click(ui.toggle());
  expect(ui.panel().querySelector('small')?.textContent).toBe('Läufe beendet');
  expect(ui.panel().textContent).toContain(MANAGER_CODE_HIDDEN);
  expect(ui.panel().textContent).toContain(group.agreement);
  expect(ui.panel().textContent).not.toMatch(/Ungeprüft|Feldprüfung|Test zeigen/);
  ui.read.mockResolvedValue({ ...overview, groups: [{ ...ended, state: 'waiting', detail: 'Startet jede Karte.', runs: group.runs }] });
  await tick();
  expect(ui.panel().textContent).toContain('Wartet');
  expect(ui.panel().textContent).not.toContain('Feldprüfung');
});

it('keeps automatic evidence visible while an explicit, profile-bound analysis runs and deduplicates results', async () => {
  const ui = await setup({ ...overview, canAnalyze: true });
  const result = deferred<TeamManagerProposal[]>();
  ui.analyze.mockReturnValue(result.promise);
  expect(ui.analyze).not.toHaveBeenCalled();
  await ui.click(ui.toggle());
  expect(ui.profile).toHaveBeenCalledWith(scope.workspaceId, managerScope.expectedMemberId);
  expect(ui.panel().textContent).toContain('Kosten');
  expect(ui.analyze).not.toHaveBeenCalled();
  await ui.click(ui.button('KI-Vorschläge anfordern'));
  expect(ui.analyze).toHaveBeenCalledExactlyOnceWith({ ...managerScope, expectedManagerId: 'manager', expectedManagerRevision: 2 });
  expect(ui.panel().textContent).toContain(proposal.reason);
  expect(ui.button('Analysiert…').disabled).toBe(true);
  await act(async () => { result.resolve([{ ...proposal, cardIds: [stock, shop], source: 'manager' },
    { ...proposal, cardIds: [shop, docs], expectedCards: { [shop]: 1, [docs]: 1 }, source: 'manager', reason: 'KI-Begründung' }]); });
  expect(ui.panel().querySelectorAll('li')).toHaveLength(2);
  expect(ui.panel().textContent).toContain('KI-Begründung');
  expect(ui.save).not.toHaveBeenCalled();
});

it('offers the analysis to a manager with Claude Code, and to no other program', async () => {
  const ui = await setup({ ...overview, canAnalyze: true });
  const chosen = await ui.profile();
  ui.profile.mockResolvedValue({ ...chosen, agentKind: 'claude' });
  await ui.click(ui.toggle());
  expect(ui.button('KI-Vorschläge anfordern')).toBeDefined();
  await ui.click(ui.toggle());
  ui.profile.mockResolvedValue({ ...chosen, agentKind: 'gemini' });
  await ui.click(ui.toggle());
  expect(ui.button('KI-Vorschläge anfordern')).toBeUndefined();
});

it('shows a host manager direction once alongside the matching local evidence and invalidates withdrawn advice', async () => {
  const ui = await setup({ ...overview, canAnalyze: true });
  ui.analyze.mockResolvedValue([{ ...proposal, source: 'manager', suggestedPredecessorId: stock,
    cardIds: [stock, shop], reason: 'Abhängigkeit möglich', agreement: 'Lieferung prüfen' }]);
  await ui.click(ui.toggle());
  await ui.click(ui.button('KI-Vorschläge anfordern'));
  expect(ui.panel().querySelectorAll('li')).toHaveLength(1);
  expect(ui.panel().textContent).toContain(proposal.reason);
  expect(ui.panel().textContent).toContain('Inventar vor Shop');
  await ui.click(ui.button('Vorschlag prüfen'));
  expect(ui.panel().querySelector('textarea')?.value).toBe('Lieferung prüfen');
  await ui.enter('textarea', 'Die Übergabe festhalten.');
  await act(async () => { window.dispatchEvent(new CustomEvent('branchloom:team-manager-settings-changed',
    { detail: { workspaceId: scope.workspaceId } })); });
  expect(ui.button('Absprache bestätigen').disabled).toBe(true);
  expect(ui.panel().querySelector('textarea')?.value).toBe('Die Übergabe festhalten.');
  expect(ui.save).not.toHaveBeenCalled();
  expect(ui.analyze).toHaveBeenCalledOnce();
});

it('does not expose a partial pair as a reviewable suggestion', async () => {
  const ui = await setup(overview, { ...board, truncated: true, cards: board.cards.filter(c => c.id !== stock) });
  await ui.click(ui.toggle());
  expect(ui.button('Vorschlag prüfen')).toBeUndefined();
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

const device = { workspaceId: '40000000-0000-4000-8000-000000000004', projectId: '50000000-0000-4000-8000-000000000005',
  memberId: '60000000-0000-4000-8000-000000000006' };
const pair = { ...proposal, expectedCards: { [shop]: 4, [stock]: 9 } };
const current = { ...board, cards: board.cards.map(c => ({ ...c, revision: c.id === shop ? 4 : c.id === stock ? 9 : 1 })) };
const orderSelect = '.manager-order-choice select';

async function deviceSetup(index: CollaborativeTeamBoard = current, report: Partial<TeamManagerCoordinationOverview> = {}) {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const settings = { ...device, revision: 1, agentId: 'local', attempts: 0, limit: 5,
    profiles: [{ id: 'local', name: 'Manager', kind: 'codex', model: null }] };
  const answer = { ...device, attempts: 1, limit: 5, answer: 'Zuerst das Inventar prüfen.', references: [stock],
    proposals: [{ ...pair, suggestedPredecessorId: stock, source: 'manager' }] };
  const api = {
    deviceManagerSettings: vi.fn(async (identity: typeof device) => ({ ...settings, ...identity })),
    previewDeviceManager: vi.fn(async () => ({ ...settings, question: 'Prüfen', approval: 'review', cards: [] })),
    startDeviceManager: vi.fn(async () => answer),
    teamManagerCoordination: vi.fn(async () => ({ ...overview, projectId: device.projectId, workspaceId: device.workspaceId,
      proposals: [pair], ...report })),
    saveTeamCoordination: vi.fn(async (input: TeamCoordinationSave) => ({ ...device, cardId: input.cardId, group: { id: 'created' } })),
    changeTeamRunOrder: vi.fn(), startTeamMemberAgent: vi.fn(), startTeamFollow: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  });
  const render = (snapshot = index, memberId = device.memberId, offline = false) => act(async () => {
    root.render(<DeviceTeamManager {...device} memberId={memberId} board={snapshot} offline={offline} />);
  });
  const click = (name: string) => act(async () => {
    [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === name)!.click();
  });
  const choice = () => host.querySelector<HTMLSelectElement>(orderSelect);
  const submit = () => host.querySelector<HTMLButtonElement>('.manager-agreement button[type=submit]')!;
  const choose = (id: string) => act(async () => {
    const select = choice()!;
    select.value = id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await render();
  return { api, click, host, render, choice, choose, submit };
}

it('treats the private manager direction as advice only and sends the unchanged agreement by default', async () => {
  const ui = await deviceSetup();
  await ui.click('Vorschau ansehen');
  await ui.click('An den Agenten senden');
  await ui.click('Vorschlag prüfen');
  expect(ui.host.querySelector('.manager-order-preview')?.textContent).toContain('„Inventar“ als Vorgänger');
  expect(ui.choice()?.value).toBe('');
  expect([...ui.choice()!.options].map(option => option.value)).toEqual(['', shop, stock]);
  await ui.choose(stock);
  await ui.choose('');
  expect(ui.api.saveTeamCoordination).not.toHaveBeenCalled();
  await ui.click('Absprache bestätigen');
  expect(ui.api.saveTeamCoordination).toHaveBeenCalledExactlyOnceWith({ workspaceId: device.workspaceId, expectedMemberId: device.memberId,
    projectId: device.projectId, groupId: null, expectedRevision: 0, cardIds: [shop, stock],
    cardId: shop, expectedCards: pair.expectedCards, agreement: pair.agreement });
});

it.each([[shop, stock, 'Inventar', 'Shop', 4, 9], [stock, shop, 'Shop', 'Inventar', 9, 4]] as const)(
  'saves the reviewed direction starting with %s in the same request without launching any agent',
  async (before, after, consumer, producer, beforeRevision, afterRevision) => {
    const ui = await deviceSetup();
    await ui.click('Vorschlag prüfen');
    await ui.choose(before);
    expect(ui.host.querySelector('.manager-order-preview')?.textContent)
      .toContain('„' + consumer + '“ wartet auf das bestätigte Ergebnis von „' + producer + '“');
    expect(ui.host.textContent).toContain('Es startet kein Lauf');
    expect(ui.api.saveTeamCoordination).not.toHaveBeenCalled();
    expect(ui.submit().textContent).toBe('Absprache und Reihenfolge bestätigen');
    await act(async () => { ui.submit().click(); ui.submit().click(); });
    expect(ui.api.saveTeamCoordination).toHaveBeenCalledOnce();
    const saved = ui.api.saveTeamCoordination.mock.calls[0]![0];
    expect(saved).toMatchObject({ cardIds: [shop, stock], cardId: shop, expectedCards: pair.expectedCards,
      agreement: pair.agreement, expectedRevision: 0, expectedMessages: 0 });
    expect(checkedAgreementOrder(saved)).toEqual({ workspaceId: device.workspaceId, projectId: device.projectId,
      expectedMemberId: device.memberId, childCardId: after, prerequisiteCardId: before, action: 'add', confirmed: true,
      expectedChildRevision: afterRevision, expectedPrerequisiteRevision: beforeRevision, mutationId: expect.any(String) });
    for (const action of [ui.api.changeTeamRunOrder, ui.api.startDeviceManager, ui.api.startTeamMemberAgent, ui.api.startTeamFollow])
      expect(action).not.toHaveBeenCalled();
  });

function linked(source: 'manual' | 'split' | 'whiteboard'): CollaborativeTeamBoard {
  return { ...current, cards: current.cards.map(c => c.id !== shop ? c : { ...c, runGate: {
    cardId: shop, canStart: false, dependencies: [{ source, prerequisiteCardId: stock, status: 'blocked',
      detail: TEAM_RUN_WAITING.missing, runId: null }] } }) };
}

it.each(['manual', 'split', 'whiteboard'] as const)('leaves the existing %s order alone', async source => {
  const ui = await deviceSetup(linked(source));
  await ui.click('Vorschlag prüfen');
  expect(ui.choice()).toBeNull();
  expect(ui.host.querySelector('.manager-order-preview')?.textContent).toContain('bestehende Reihenfolge bleibt erhalten');
  await ui.click('Absprache bestätigen');
  expect(ui.api.saveTeamCoordination.mock.calls[0]![0]).not.toHaveProperty('order');
});

it('never silently drops an explicit direction on stale, missing, locked or offline cards or transfers it to another member', async () => {
  const ui = await deviceSetup();
  await ui.click('Vorschlag prüfen');
  await ui.choose(stock);
  await ui.render(current, device.memberId, true);
  expect(ui.submit().disabled).toBe(true);
  for (const snapshot of [board, { ...current, truncated: true, cards: current.cards.filter(c => c.id !== stock) },
    linked('manual'), { ...current, queueState: 'running' as const }]) {
    await ui.render(snapshot);
    expect(ui.submit().disabled).toBe(true);
    await act(async () => ui.submit().click());
  }
  await ui.render(current, 'another-member');
  expect(ui.choice()).toBeNull();
  await ui.click('Vorschlag prüfen');
  expect(ui.choice()?.value).toBe('');
  expect(ui.api.saveTeamCoordination).not.toHaveBeenCalled();
});

it('keeps the editor after a rejected direction and requires another confirmation for a different order', async () => {
  const ui = await deviceSetup();
  await ui.click('Vorschlag prüfen');
  await ui.choose(shop);
  ui.api.saveTeamCoordination.mockRejectedValueOnce(new Error(TEAM_ORDER_CYCLE));
  await ui.click('Absprache und Reihenfolge bestätigen');
  expect(ui.host.textContent).toContain('Kreis');
  expect(ui.choice()?.value).toBe(shop);
  expect(ui.api.saveTeamCoordination).toHaveBeenCalledOnce();
  await ui.choose(stock);
  ui.api.saveTeamCoordination.mockRejectedValueOnce(new Error(TEAM_BASE_GROUPED));
  await ui.click('Absprache und Reihenfolge bestätigen');
  expect(ui.host.textContent).toContain('Eine der Karten hat eine eigene Basis.');
  await ui.choose(stock);
  await ui.click('Absprache und Reihenfolge bestätigen');
  const orders = ui.api.saveTeamCoordination.mock.calls.map(([input]) => checkedAgreementOrder(input));
  expect(orders.map(order => order.prerequisiteCardId)).toEqual([shop, stock, stock]);
  expect(orders[0]!.mutationId).not.toBe(orders[1]!.mutationId);
});

it('keeps a saved group outside the new-pair order editor', async () => {
  const ui = await deviceSetup(board, { proposals: [], groups: [group] });
  await ui.click('Feldprüfung einrichten');
  expect(ui.choice()).toBeNull();
  expect(ui.host.querySelector('.manager-check')).not.toBeNull();
});

function linkedBoard(): CollaborativeTeamBoard {
  return { ...board, cards: board.cards.slice(0, 2).map(c => ({ ...c, coordination: { id: group.groupId, openQuestions: 0 } })) };
}

it('flags an actual repeated title conservatively and does not infer a duplicate from topics, archived work or explicit order', () => {
  const title = 'Inventar im Shop auslesen';
  const data = { ...board, cards: [card(shop, title), card(stock, '  Inventar im   SHOP auslesen  ')] };
  expect(managerSignals(data, null)).toMatchObject([{ kind: 'duplicate' }]);
  for (const patch of [{ title: 'Inventar im Shop schreiben' }, { completedAt: stamp }, { columnId: 'done' },
    { coordination: { id: 'group', openQuestions: 0 } }]) {
    expect(managerSignals({ ...data, columns: [...data.columns, { id: 'done', name: 'Done' }],
      cards: [data.cards[0]!, { ...data.cards[1]!, ...patch }] }, null)).toEqual([]);
  }
  expect(managerSignals({ ...board, cards: [card(shop, 'UI'), card(stock, 'UI')] }, null)).toEqual([]);
  expect(managerSignals({ ...data, cards: [data.cards[0]!, { ...data.cards[1]!, runGate: {
    cardId: stock, canStart: false, dependencies: [{ source: 'manual', prerequisiteCardId: shop,
      status: 'blocked', detail: TEAM_RUN_WAITING.missing, runId: null }] } }] }, null)).toEqual([]);
});

it('links the proof to the correct card, hides pre-change reports and never marks a completed worker as accepted', () => {
  const data = linkedBoard();
  const report: TeamManagerCoordinationOverview = { ...overview, proposals: [], groups: [{ ...group, check,
    state: 'failed', detail: 'Verschiedene Typen', runs: group.runs.map(r => ({ ...r, state: 'finished', runId: r.cardId })) }] };
  expect(managerSignals(data, report)).toMatchObject([{ kind: 'failed', target: stock, reason: 'Verschiedene Typen' }]);
  data.cards[0]!.revision++;
  expect(managerSignals(data, report)).toEqual([]);
  data.cards[0]!.revision--;
  report.groups[0]!.runs[0]!.state = 'uncertain';
  expect(managerSignals(data, report)).toMatchObject([{ kind: 'uncertain', target: shop }]);
  data.cards[0]!.coordination = { id: group.groupId, openQuestions: 1, askedHere: 1 };
  data.cards[1]!.coordination = { id: group.groupId, openQuestions: 1, askedHere: 0 };
  expect(managerSignals(data, report)).toMatchObject([{ kind: 'question', target: stock }]);
  expect(managerSignals({ ...data, cards: [data.cards[0]!] }, report)).toMatchObject([{ kind: 'question', target: shop }]);
});

it('requires the exact latest producer for a handoff and never suggests starting during a pause', () => {
  const data = linkedBoard();
  const report: TeamManagerCoordinationOverview = { ...overview, proposals: [], groups: [{ ...group, state: 'waiting' }] };
  const predecessor = { source: 'manual' as const, prerequisiteCardId: shop, status: 'member' as const,
    detail: TEAM_RUN_READY.member, runId: 'shop-run' };
  data.cards[1]!.runGate = { cardId: stock, canStart: true, dependencies: [predecessor] };
  expect(managerSignals(data, report)).toMatchObject([{ kind: 'handoff', target: stock }]);
  expect(managerSignals({ ...data, projectPauseState: 'paused' }, report)).toEqual([]);
  expect(managerSignals({ ...data, queueState: 'running' }, report)).toEqual([]);
  predecessor.runId = 'later';
  expect(managerSignals(data, report)).toEqual([]);
  expect(managerReportKey({ ...data, observedAt: 'later' })).toBe(managerReportKey(data));
});

function finished(overrides: Partial<TeamManagerGroupStatus> = {}): TeamManagerGroupStatus {
  return { ...group, state: 'passed', check, detail: 'Die Feldnamen stimmen überein.',
    runs: group.runs.map(r => ({ ...r, state: 'finished', runId: r.cardId + '-result' })), ...overrides };
}

it('separates field matches, shared reports and current combined tests for the same set of runs', () => {
  const data = linkedBoard();
  const linked = (value: TeamManagerGroupStatus) => managerSignals(data, { ...overview, groups: [value] });
  const result = finished();
  expect(linked(result)).toMatchObject([{ kind: 'check', results: 'review', title: 'Felder passen · Funktionstest offen' }]);
  data.cards[0]!.coordination!.reportSharedAt = stamp;
  expect(linked(result)[0]?.results).toBe('review');
  data.cards[1]!.coordination!.reportSharedAt = stamp;
  expect(linked(result)).toMatchObject([{ kind: 'check', results: 'report', title: 'Prüfbericht geteilt' }]);
  const combinedTest = { state: 'passed' as const, head: 'a'.repeat(40), at: stamp, detail: 'npm-Test' };
  expect(linked(finished({ combinedTest }))).toEqual([]);
  expect(linked(finished({ combinedTest: { ...combinedTest, head: '0'.repeat(40) } }))[0]?.title).toBe('Prüfnachweis fehlt');
  expect(linked(finished({ locked: true }))).toEqual([]);
  expect(linked(finished({ runs: result.runs.map(r => ({ ...r, runId: 'duplicate' })) }))).toEqual([]);
  expect(linked(finished({ runs: result.runs.map(r => ({ ...r, runId: null })) }))).toEqual([]);
  expect(linked(finished({ state: 'unchecked' }))[0]?.results).toBeUndefined();
  expect(linked(finished({ state: 'unchecked', check: undefined }))[0]?.results).toBe('report');
  // Without code access there is nothing to review and no report to open.
  const hidden = finished({ state: 'unchecked', check: undefined, detail: MANAGER_CODE_HIDDEN });
  expect(linked(hidden)).toEqual([]);
  expect(mayHaveReport(hidden)).toBe(false);
  data.cards[0]!.revision++;
  expect(linked(result)).toEqual([]);
});

it('opens only the indicated group with fresh membership checks and leaves the grants untouched', async () => {
  const ui = await attention();
  const report = { ...overview, groups: [finished()] };
  const readResult = vi.fn(async () => { throw Error('unavailable'); });
  const share = vi.fn();
  Object.assign(window.studio, { teamJointOverview: readResult, teamJointShare: share });
  ui.read.mockResolvedValue({ ...report, groups: [finished({ groupId: 'another' }), finished()] });
  await ui.render('member', report, linkedBoard());
  expect(readResult).not.toHaveBeenCalled();
  await ui.click('.manager-signal-summary');
  expect(ui.find('.manager-signal-results')?.textContent).toBe('Ergebnisse ansehen');
  await ui.click('.manager-signal-results');
  expect(ui.read).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: 'member' });
  expect(readResult).toHaveBeenCalledExactlyOnceWith({ ...scope, memberId: 'member', groupId: 'group', revision: 4 });
  expect(ui.find('.joint-sheet [role=alert]')?.textContent).toContain('Projektberechtigung');
  await ui.render('other', report, linkedBoard());
  expect(ui.find('.joint-sheet')).toBeNull();
  expect(ui.find('.manager-signal-dialog')).toBeNull();
  expect(share).not.toHaveBeenCalled();
  expect(ui.save).not.toHaveBeenCalled();
  expect(ui.analyze).not.toHaveBeenCalled();
});

it('keeps the active member result open as publishing changes the board key and temporarily clears manager evidence', async () => {
  const ui = await attention();
  const report = { ...overview, canManage: false, groups: [finished()] };
  const readResult = vi.fn(async () => { throw Error('unavailable'); });
  Object.assign(window.studio, { teamJointOverview: readResult });
  ui.read.mockResolvedValue(report);
  const data = linkedBoard();
  await ui.render('member', undefined, data);
  await ui.advance();
  await ui.click('.manager-signal-summary');
  await ui.click('.manager-signal-results');
  const dialog = ui.find('.joint-sheet');
  expect(dialog).not.toBeNull();
  const next = linkedBoard();
  for (const card of next.cards) card.coordination!.reportSharedAt = stamp;
  await ui.render('member', undefined, next);
  expect(ui.find('.joint-sheet')).toBe(dialog);
  await ui.advance();
  expect(ui.find('.joint-sheet')).toBe(dialog);
  await ui.click('.joint-sheet [aria-label="Ergebnisse schließen"]');
  expect(ui.find('.manager-signal-results')?.textContent).toBe('Prüfbericht ansehen');
});

it('does not silently switch to another result when the group disappears after the report was shared', async () => {
  const ui = await attention();
  const readResult = vi.fn();
  Object.assign(window.studio, { teamJointOverview: readResult });
  const data = linkedBoard();
  for (const card of data.cards) card.coordination!.reportSharedAt = stamp;
  ui.read.mockResolvedValue({ ...overview, groups: [finished({ groupId: 'newer' })] });
  await ui.render('member', { ...overview, groups: [finished()] }, data);
  await ui.click('.manager-signal-summary');
  expect(ui.find('.manager-signal-results')?.textContent).toBe('Prüfbericht ansehen');
  await ui.click('.manager-signal-results');
  expect(ui.find('.joint-sheet')?.textContent).toContain('Absprache nicht mehr verfügbar');
  expect(readResult).not.toHaveBeenCalled();
  await ui.click('.joint-sheet [aria-label="Ergebnisse schließen"]');
  expect(ui.find('.joint-sheet')).toBeNull();
  expect(ui.find('.manager-signal-dialog')).not.toBeNull();
});

async function attention() {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const oldShow = HTMLDialogElement.prototype.showModal;
  const oldClose = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const read = vi.fn(async () => overview);
  const save = vi.fn(async (input: TeamCoordinationSave) => ({ ...scope, cardId: input.cardId, group: { id: 'new' } }));
  const analyze = vi.fn();
  const open = vi.fn();
  vi.stubGlobal('studio', { teamManagerCoordination: read, saveTeamCoordination: save, analyzeTeamCoordination: analyze });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    HTMLDialogElement.prototype.showModal = oldShow; HTMLDialogElement.prototype.close = oldClose;
    host.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
  });
  const render = (memberId = 'owner', latest: TeamManagerCoordinationOverview | undefined | null = undefined,
    data = board, offline = false) => act(async () => root.render(
      <TeamManagerAttention {...scope} board={data} memberId={memberId} offline={offline} overview={latest} onOpenCard={open} />));
  const find = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
  const click = (selector: string) => act(async () => find(selector)!.click());
  const advance = () => act(async () => { await vi.advanceTimersByTimeAsync(250); });
  return { render, read, save, analyze, open, find, click, advance };
}

it('shares repeated guidance but keeps each pair, its own reason and its exact review action', async () => {
  const ui = await attention();
  const design = '40000000-0000-4000-8000-000000000004';
  const data = { ...board, cards: [...board.cards, card(design, 'Gestaltung')] };
  const second = { ...proposal, cardIds: [docs, design], expectedCards: { [docs]: 1, [design]: 1 },
    agreement: 'Verwende die gemeinsame Vorlage.' };
  const report = { ...overview, proposals: [proposal, second] };
  await ui.render('owner', report, data);
  await ui.click('.manager-signal-summary');
  const group = ui.find('.manager-signal-group')!;
  expect(group.querySelector('strong')?.textContent).toBe('Absprache vorgeschlagen · 2');
  expect(group.querySelectorAll('p')).toHaveLength(2);
  expect(group.textContent?.split(proposal.reason)).toHaveLength(2);
  expect(group.querySelectorAll('.manager-signal-cards button')).toHaveLength(4);
  expect(group.querySelectorAll('.manager-signal-review')).toHaveLength(2);
  const distinct = { ...report, proposals: [proposal, { ...second, reason: 'Gleiche Dokumentvorlage' }] };
  await ui.render('owner', distinct, data);
  expect(group.querySelectorAll('p')).toHaveLength(3);
  expect(group.querySelector(':scope > ul > li:first-child > p')?.textContent).toBe(proposal.reason);
  expect(group.querySelector(':scope > ul > li:last-child > p')?.textContent).toBe('Gleiche Dokumentvorlage');
  ui.read.mockResolvedValue(distinct);
  await ui.click('.manager-signal-group li:last-child .manager-signal-review');
  expect(ui.find('.manager-agreement textarea')?.value).toBe(second.agreement);
  expect(ui.save).not.toHaveBeenCalled();
  expect(ui.analyze).not.toHaveBeenCalled();
});

it('keeps blocked cards individually visible when a proposal shares their prerequisite', async () => {
  const ui = await attention();
  const data: CollaborativeTeamBoard = { ...board, cards: board.cards.map(c => c.id === shop ? c : { ...c, runGate: {
    cardId: c.id, canStart: false, dependencies: [{ source: 'manual', prerequisiteCardId: shop, status: 'blocked',
      detail: TEAM_RUN_WAITING.failed, runId: null }],
  } }) };
  await ui.render('owner', overview, data);
  expect(ui.find('.manager-signal-reason')?.textContent).toBe('Voraussetzung offen');
  await ui.click('.manager-signal-summary');
  const rows = [...document.querySelectorAll('.manager-signal-dialog > ul > li')];
  expect(rows.map(row => row.querySelector('strong')?.textContent)).toEqual([
    'Voraussetzung offen', 'Voraussetzung offen', 'Absprache vorgeschlagen',
  ]);
  expect(rows[0]?.textContent).toContain('Inventar');
  expect(rows[1]?.textContent).toContain('Handbuch');
  expect(ui.find('.manager-signal-review')).not.toBeNull();
  await ui.click('.manager-signal-dialog > ul > li:nth-child(2) .manager-signal-cards button:last-child');
  expect(ui.open).toHaveBeenCalledExactlyOnceWith(docs);
});

it('reviews the exact evidence suggestion through the existing editor without an implicit save or model call', async () => {
  const ui = await attention();
  await ui.render();
  await ui.advance();
  expect(ui.read).toHaveBeenCalledWith({ ...scope, expectedMemberId: 'owner' });
  await ui.click('.manager-signal-summary');
  await ui.click('.manager-signal-review');
  expect(ui.read).toHaveBeenCalledTimes(2);
  expect(ui.find('.manager-agreement textarea')?.value).toBe(proposal.agreement);
  expect(ui.save).not.toHaveBeenCalled();
  await ui.click('.manager-agreement button[type=submit]');
  expect(ui.save).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: 'owner', cardId: shop,
    expectedCards: proposal.expectedCards, cardIds: [shop, stock], groupId: null, expectedRevision: 0, agreement: proposal.agreement });
  expect(ui.analyze).not.toHaveBeenCalled();
  expect(ui.find('.manager-signal-saved')).not.toBeNull();
});

it('reuses the timeline overview, never offers a member a binding action, and checks access again on editing', async () => {
  const ui = await attention();
  await ui.render('member', { ...overview, canManage: false });
  await ui.click('.manager-signal-summary');
  expect(ui.find('.manager-signal-review')).toBeNull();
  expect(ui.read).not.toHaveBeenCalled();
  await ui.click('.manager-signal-cards button');
  expect(ui.open).toHaveBeenCalledWith(shop);
  await ui.render('owner', overview);
  await ui.click('.manager-signal-summary');
  ui.read.mockResolvedValueOnce({ ...overview, proposals: [] });
  await ui.click('.manager-signal-review');
  expect(ui.find('.manager-agreement button[type=submit]')?.disabled).toBe(true);
  await ui.render('owner', overview, board, true);
  expect(ui.find('.manager-agreement button[type=submit]')?.disabled).toBe(true);
  await ui.render('member', { ...overview, canManage: false });
  expect(ui.find('.manager-signal-dialog')).toBeNull();
  expect(ui.save).not.toHaveBeenCalled();
});

it('keeps an agreement in preparation, but not the way to confirm it, while the team server does not answer', async () => {
  const ui = await attention();
  // The board itself knows of an open question, whatever happens to the list of suggestions.
  const asking = { ...board, cards: [...board.cards.slice(0, 2), { ...board.cards[2]!, coordination: { id: 'other', openQuestions: 1 } }] };
  await ui.render('owner', overview, asking);
  await ui.click('.manager-signal-summary');
  await ui.click('.manager-signal-review');
  await enterAgreement('Both keep to the shared list.');
  const text = () => (ui.find('.manager-agreement textarea') as HTMLTextAreaElement | null)?.value;
  expect(ui.find('.manager-agreement button[type=submit]')?.disabled).toBe(false);
  await ui.render('owner', null, asking, true);
  expect(text()).toBe('Both keep to the shared list.');
  // Nobody knows of a change, so nothing claims one.
  expect(ui.find('.manager-agreement [role=alert]')).toBeNull();
  expect(ui.find('.manager-agreement button[type=submit]')?.disabled).toBe(true);
  // Nothing new can be opened from hints that nobody confirms.
  expect(ui.find('.manager-signal-summary')).toBeNull();
  await ui.render('owner', overview, asking);
  expect(ui.find('.manager-signal-summary')).not.toBeNull();
  await act(async () => { await Promise.resolve(); });
  expect(text()).toBe('Both keep to the shared list.');
  expect(ui.save).not.toHaveBeenCalled();
  await ui.click('.manager-agreement button[type=submit]');
  expect(ui.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ agreement: 'Both keep to the shared list.' }));
});

it.each([['a hint', 'Team access was revoked or is unavailable.'], ['the list', 'Team access was revoked or is unavailable.'], ['the list', 'Invalid team data']] as const)(
'keeps shared results opened from %s while the team server does not answer, but not after "%s"', async (place, answer) => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  const { data, report } = discrepancyFixture();
  const sheet = () => document.querySelector('.joint-sheet');
  const outage = Error('Coordinator is unavailable.'), refusal = Error(answer);
  const inspect = vi.fn(async () => { throw outage; });
  let again: (reason?: Error) => Promise<void>;
  if (place === 'a hint') {
    const ui = await attention();
    Object.assign(window.studio, { teamJointOverview: inspect });
    ui.read.mockResolvedValue(report);
    await ui.render('owner', report, data);
    await ui.click('.manager-signal-summary');
    await ui.click('.manager-signal-results');
    again = reason => reason === refusal ? ui.render('owner', { ...report, projectId: 'other' }, data)
      : ui.render('owner', reason ? null : report, data, !!reason);
  } else {
    const ui = await setup(report, data);
    Object.assign(window.studio, { teamJointOverview: inspect });
    await ui.click(ui.toggle());
    await ui.click(ui.panel().querySelector<HTMLElement>('.manager-actions [aria-haspopup=dialog]')!);
    again = async reason => {
      if (reason) ui.read.mockRejectedValue(reason); else ui.read.mockResolvedValue(report);
      await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
    };
  }
  const opened = sheet();
  expect(opened).not.toBeNull();
  await again(outage);
  expect(sheet() === opened).toBe(true);
  await again();
  expect(sheet() === opened).toBe(true);
  await again(refusal);
  expect(sheet()).toBeNull();
});

async function enterAgreement(value: string) {
  const field = document.querySelector<HTMLTextAreaElement>('.manager-agreement textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('discards late results for another account and consults the server only after material board changes', async () => {
  const ui = await attention();
  const pending = deferred<typeof overview>();
  ui.read.mockReturnValueOnce(pending.promise);
  await ui.render();
  await ui.advance();
  await ui.render('other');
  await act(async () => pending.resolve(overview));
  expect(ui.find('.manager-signal-summary')).toBeNull();
  ui.read.mockResolvedValueOnce({ ...overview, canManage: false });
  await ui.advance();
  await ui.render('other', undefined, { ...board, observedAt: 'later' });
  await ui.advance();
  expect(ui.read).toHaveBeenCalledTimes(2);
  expect(ui.find('.manager-signal-summary')).toBeTruthy();
  await ui.render('other', undefined, { ...board, cards: board.cards.map(c => ({ ...c, revision: 2 })) });
  expect(ui.find('.manager-signal-summary')).toBeNull();
  await ui.advance();
  expect(ui.find('.manager-signal-summary')).toBeNull();
  expect(ui.read).toHaveBeenCalledTimes(3);
});

function discrepancyFixture() {
  const data = linkedBoard();
  const at = new Date().toISOString();
  data.observedAt = at;
  for (const card of data.cards) card.coordination!.reportSharedAt = at;
  const value = finished({ sharedChecks: { commit: 'a123456789'.repeat(4), reportSharedAt: at, outcome: 'fields-passed',
    status: { revision: 1, sharedAt: at, summary: {
      manual: { checkedAt: at, counts: { passed: 0, failed: 1, open: 1 } },
      route: { checkedAt: at, desktop: { passed: 2, failed: 0, open: 0 }, mobile: { passed: 1, failed: 1, open: 0 } },
    } } } });
  value.runs.forEach(run => { run.digest = 'b'.repeat(64); run.at = at; });
  const report = { ...overview, groups: [value], proposals: [] };
  return { data, report, value, checks: value.sharedChecks! };
}

it('distinguishes a reported discrepancy from a successful JSON comparison in each UI language', () => {
  const { data, report, value, checks } = discrepancyFixture();
  for (const [language, manual, mobile] of [['de', 'Manuelle Probe', 'Mobile Linkfolge'], ['en', 'Manual check', 'Mobile links'],
    ['fr', 'Essai manuel', 'Liens sur mobile'], ['zh-CN', '人工检查', '移动端链接'], ['ru', 'Ручная проверка', 'Ссылки на телефоне']] as const) {
    const [item] = managerSignals(data, report, language);
    expect(item).toMatchObject({ kind: 'joint', results: 'report', target: shop });
    expect(item!.title).toContain('Git a123456789');
    expect(item!.reason).toContain('JSON');
    expect(item!.reason).toContain(manual + ' 1');
    expect(item!.reason).toContain(mobile + ' 1');
    expect(item!.reason).not.toContain('Desktop');
  }
  const read = () => managerSignals(data, report)[0];
  expect(read()!.next).toContain('statische Seiten');
  expect(value.state).toBe('passed');
  checks.status.summary.route = null;
  expect(read()!.next).not.toContain('Linkfolge');
  checks.status.summary.manual!.counts = { passed: 1, failed: 0, open: 1 };
  expect(read()!.kind).toBe('check');
  checks.status.summary.manual!.counts.failed = 1;
  value.runs[1]!.digest = undefined;
  expect(read()?.kind).not.toBe('joint');
  value.runs[1]!.digest = 'd'.repeat(64);
  data.cards[1]!.coordination!.reportSharedAt = stamp;
  expect(read()?.kind).not.toBe('joint');
  data.cards[1]!.coordination!.reportSharedAt = checks.reportSharedAt;
  data.cards[1]!.revision++;
  expect(read()).toBeUndefined();
});

it('keeps joint discrepancies scoped to visible, current, unmuted sources and dismisses a single share revision', () => {
  const { data, report, value, checks } = discrepancyFixture();
  const read = (muted: string[] = [], hidden: string[] = []) => managerMoments(data, report,
    { muted, initiative: 'quiet', roster: [] }, hidden, stock);
  const [moment] = read();
  expect(moment).toMatchObject({ kind: 'joint', card: { id: stock }, source: 'Git a123456789', groupId: 'group' });
  expect(moment!.explanation).toContain('Mobile Linkfolge');
  expect(read([shop])).toEqual([]);
  expect(read([], [moment!.key])).toEqual([]);
  checks.status.revision++;
  expect(read([], [moment!.key])).toHaveLength(1);
  data.observedAt = new Date(Date.parse(checks.status.sharedAt) - 1000).toISOString();
  expect(read()).toEqual([]);
  data.observedAt = checks.status.sharedAt;
  value.sharedChecks = undefined;
  expect(read()).toEqual([]);
});

it('opens the exact discrepancy report as a member without starting an analysis or a repair', async () => {
  const ui = await attention();
  const { data, report } = discrepancyFixture();
  const inspect = vi.fn(async () => { throw Error('unavailable'); });
  Object.assign(window.studio, { teamJointOverview: inspect });
  ui.read.mockResolvedValue(report);
  await ui.render('member', { ...report, canManage: false }, data);
  expect(ui.find('.manager-signal-summary')?.textContent).toContain('Abweichung im Prüfbericht');
  await ui.click('.manager-signal-summary');
  expect(ui.find('.manager-signal-dialog')?.textContent).toContain('JSON-Felder stimmen überein.');
  expect(ui.find('.manager-signal-results')?.textContent).toBe('Prüfbericht ansehen');
  expect(inspect).not.toHaveBeenCalled();
  await ui.click('.manager-signal-results');
  expect(inspect).toHaveBeenCalledExactlyOnceWith({ ...scope, memberId: 'member', groupId: 'group', revision: 4 });
  expect(ui.analyze).not.toHaveBeenCalled();
  expect(ui.save).not.toHaveBeenCalled();
});

it('withdraws a device hint before the click can open old evidence and refreshes the coordination row', async () => {
  const { data, value } = discrepancyFixture();
  const ui = await deviceSetup(data, { groups: [value], proposals: [] });
  const inspect = vi.fn();
  Object.assign(ui.api, {
    teamJointOverview: inspect, listTeamTopicMutes: vi.fn(async () => []),
    teamProjectMembers: vi.fn(async () => [{ id: device.memberId, role: 'owner', canStartAgent: true,
      canManageTask: true, projectAccess: 'edit' }]),
    teamManagerSettings: vi.fn(async () => ({ workspaceId: device.workspaceId, repliesSupported: false, initiative: 'quiet' })),
  });
  await ui.render({ ...data });
  const row = () => ui.host.querySelector('.team-manager-coordination')?.textContent;
  expect(row()).toContain('Git a123456789');
  expect(row()).toContain('Mobile Linkfolge');
  const hint = ui.host.querySelector('.manager-moments')!;
  expect(hint.textContent).toContain('Git a123456789');
  expect(hint.textContent).not.toContain('Frage prüfen');
  ui.api.teamManagerCoordination.mockResolvedValue({ ...overview, ...device, proposals: [],
    groups: [{ ...value, sharedChecks: undefined }] });
  await act(async () => hint.querySelector<HTMLButtonElement>('.device-manager-actions button')!.click());
  expect(ui.host.querySelector('.manager-moments')).toBeNull();
  expect(inspect).not.toHaveBeenCalled();
  await tick();
  expect(row()).not.toContain('Git a123456789');
  expect(ui.api.previewDeviceManager).not.toHaveBeenCalled();
  expect(ui.api.startDeviceManager).not.toHaveBeenCalled();
  expect(ui.api.startTeamMemberAgent).not.toHaveBeenCalled();
});
