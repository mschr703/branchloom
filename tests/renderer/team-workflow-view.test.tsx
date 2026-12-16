// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamWorkflowView } from '../../src/renderer/components/TeamWorkflowView';

const scope = { workspaceId: 'ws', projectId: 'project', expectedMemberId: 'reader' };
const suggestion = { cardIds: ['first', 'next'], expectedCards: { first: 2, next: 3 },
  source: 'evidence', reason: 'Gleicher Datenbestand', agreement: 'Lies den abgestimmten Preis.' };

function setup(role = 'admin') {
  const member = { id: scope.expectedMemberId, role, workspaceId: scope.workspaceId };
  const project = { id: scope.projectId, canManageTask: true, canAcceptPlan: true };
  const workspace = { member, projects: [project] };
  const board = {
    projectPauseState: 'active', queueState: 'off', recentMemberRuns: [], columns: [],
    cards: [{ id: 'first', title: 'Preis festlegen', revision: 2 },
      { id: 'next', title: 'Anzeige', revision: 3 }],
  };
  const api = {
    teamWorkspace: vi.fn().mockResolvedValue(workspace),
    teamBoard: vi.fn().mockResolvedValue(board),
    teamManagerCoordination: vi.fn().mockResolvedValue({ ...scope, groups: [], proposals: [suggestion],
      canManage: true, canAnalyze: true }),
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId: scope.workspaceId,
      agentId: 'local', agentName: 'Ada', agentKind: 'codex', revision: 7 }),
    analyzeTeamCoordination: vi.fn().mockResolvedValue([]),
    saveTeamCoordination: vi.fn().mockResolvedValue({ ...scope, cardId: 'first', group: { id: 'group' } }),
    changeTeamRunOrder: vi.fn().mockResolvedValue({ repeated: false }),
    startTeamFollow: vi.fn(), snapshot: vi.fn(), startWorkflow: vi.fn(),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
  });
  const open = vi.fn();
  let guard: (() => boolean) | undefined;
  const register = (fn: () => boolean) => { guard = fn; return () => { guard = undefined; }; };
  const render = (identity = scope) => act(async () => root.render(<TeamWorkflowView {...identity}
    onOpenCard={open} onOpenAgents={vi.fn()} onOpenDecisions={vi.fn()} registerLeaveGuard={register} />));
  const select = (css: string, value: string) => act(async () => {
    const field = host.querySelector<HTMLSelectElement>(css)!;
    field.value = value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const button = (text: string) => Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes(text));
  const click = (text: string) => act(async () => button(text)!.click());
  return { api, board, member, workspace, project, host, render, click, button, select, open, leave: () => guard?.() };
}

it('previews a manager agreement and its optional dependency, then saves them in one confirmed command', async () => {
  const f = setup();
  await f.render();
  expect(f.api.teamBoard).toHaveBeenCalledWith(scope);
  expect(f.api.teamManagerCoordination).toHaveBeenCalledWith(scope);
  expect(f.api.analyzeTeamCoordination).not.toHaveBeenCalled();
  await f.click('Vorschlag prüfen');
  expect(f.host.textContent).toContain('Die Absprache allein legt keine Reihenfolge fest');
  await f.select('.manager-order-choice select', 'first');
  expect(f.host.textContent).toContain('„Anzeige“ wartet auf das bestätigte Ergebnis von „Preis festlegen“');
  expect(f.api.saveTeamCoordination).not.toHaveBeenCalled();
  const confirm = vi.fn().mockReturnValue(false);
  vi.stubGlobal('confirm', confirm);
  expect(f.leave()).toBe(false);
  await f.click('Absprache und Reihenfolge bestätigen');
  expect(f.api.saveTeamCoordination).toHaveBeenCalledTimes(1);
  expect(f.api.saveTeamCoordination).toHaveBeenCalledWith(expect.objectContaining({
    ...scope, expectedCards: suggestion.expectedCards, agreement: suggestion.agreement,
    order: expect.objectContaining({ ...scope, action: 'add', confirmed: true, childCardId: 'next', prerequisiteCardId: 'first' }),
  }));
  expect(f.leave()).toBe(true);
  expect(f.api.changeTeamRunOrder).not.toHaveBeenCalled();
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
  expect(f.api.snapshot).not.toHaveBeenCalled();
});

it('edits a manual edge only after confirmation and blocks leaving while the server is writing', async () => {
  const f = setup();
  let finish!: () => void;
  f.api.changeTeamRunOrder.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  await f.render();
  await f.select('.workflow-select select', 'next');
  await f.select('.team-order-editor select', 'first');
  expect(f.button('Vorschlag prüfen')?.disabled).toBe(true);
  expect(f.api.changeTeamRunOrder).not.toHaveBeenCalled();
  await f.click('Reihenfolge bestätigen');
  expect(f.leave()).toBe(false);
  expect(f.api.changeTeamRunOrder).toHaveBeenCalledWith(expect.objectContaining({
    ...scope, childCardId: 'next', expectedChildRevision: 3, prerequisiteCardId: 'first', expectedPrerequisiteRevision: 2 }));
  await act(async () => finish());
  expect(f.leave()).toBe(true);
  expect(f.api.teamBoard.mock.calls.length).toBeGreaterThan(1);
});

it('presents the active prerequisite and jumps to the canonical card without local lookup', async () => {
  const f = setup('editor');
  f.api.teamBoard.mockResolvedValue({ ...f.board, cards: [f.board.cards[0], {
    ...f.board.cards[1], runGate: { canStart: false, dependencies: [{
      status: 'blocked', prerequisiteCardId: 'first', source: 'manual', detail: 'Das Ergebnis ist noch offen.',
    }] },
  }] });
  await f.render();
  expect(f.host.textContent).toContain('Das Ergebnis ist noch offen.');
  await f.click('Preis festlegen');
  expect(f.open).toHaveBeenCalledWith('first');
  await f.select('.workflow-select select', 'next');
  expect(f.host.querySelector('.team-order-editor')).toBeNull();
  expect(f.button('Vorschlag prüfen')).toBeUndefined();
  expect(f.api.teamManagerSettings).not.toHaveBeenCalled();
  expect(f.api.snapshot).not.toHaveBeenCalled();
});

it('limits a manager analysis to the current assignment and one deliberate request', async () => {
  const f = setup();
  await f.render();
  expect(f.api.analyzeTeamCoordination).not.toHaveBeenCalled();
  await f.click('KI-Vorschläge anfordern');
  expect(f.api.analyzeTeamCoordination).toHaveBeenCalledTimes(1);
  expect(f.api.analyzeTeamCoordination).toHaveBeenCalledWith({ ...scope, expectedManagerId: 'local', expectedManagerRevision: 7 });
  expect(f.api.saveTeamCoordination).not.toHaveBeenCalled();
});

it('drops all previous card contents on a changed account, including an in-flight reply', async () => {
  const f = setup();
  await f.render();
  expect(f.host.textContent).toContain('Preis festlegen');
  let finish!: () => void;
  f.api.teamBoard.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(f.board); }));
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await f.render({ ...scope, expectedMemberId: 'other' });
  await act(async () => finish());
  expect(f.host.textContent).not.toContain('Preis festlegen');
  expect(f.host.querySelector('[role=alert]')).toBeTruthy();
  expect(f.api.teamBoard).toHaveBeenCalledTimes(2);
});

it('freezes an unsaved agreement during an outage, recovers it for the same reader and drops it on revocation', async () => {
  const f = setup();
  await f.render();
  await f.click('Vorschlag prüfen');
  const field = () => f.host.querySelector<HTMLTextAreaElement>('.manager-agreement textarea')!;
  const text = 'Preis in Cent';
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  const refresh = () => act(async () => { window.dispatchEvent(new Event('focus')); });
  f.api.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await refresh();
  expect(f.host.textContent).toContain('Verbindung unterbrochen');
  expect(field().closest('[inert][hidden]')).toBeTruthy();
  expect(f.button('Absprache bestätigen')?.disabled).toBe(true);
  await refresh();
  expect(field().closest('[hidden]')).toBeNull();
  expect(field().value).toBe(text);
  f.api.teamWorkspace.mockResolvedValueOnce({ ...f.workspace, member: { ...f.member, revokedAt: '2026-03-07T10:00:00Z' } });
  await refresh();
  expect(field()).toBeNull();
  expect(f.host.textContent).not.toContain(text);
  expect(f.api.saveTeamCoordination).not.toHaveBeenCalled();
});

it('unlocks the picker if a pending prerequisite disappears on another device', async () => {
  const f = setup();
  await f.render();
  await f.select('.workflow-select select', 'next');
  await f.select('.team-order-editor select', 'first');
  f.api.teamBoard.mockResolvedValue({ ...f.board, cards: [f.board.cards[1]] });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(f.host.querySelector<HTMLSelectElement>('.workflow-select select')?.disabled).toBe(false);
  expect(f.host.querySelector('.team-order-editor')).toBeNull();
  expect(f.leave()).toBe(true);
  expect(f.api.changeTeamRunOrder).not.toHaveBeenCalled();
});

it('does not offer to order cards with approval rights alone', async () => {
  const f = setup();
  f.project.canManageTask = false;
  await f.render();
  await f.click('Vorschlag prüfen');
  expect(f.host.querySelector('.manager-order-choice')).toBeNull();
  expect(f.button('Absprache bestätigen')).toBeTruthy();
});

it('rejects stale grants if role changes while the board loads', async () => {
  const f = setup();
  f.api.teamWorkspace.mockResolvedValueOnce(f.workspace)
    .mockResolvedValueOnce({ ...f.workspace, member: { ...f.member, role: 'viewer' } });
  await f.render();
  expect(f.host.querySelector('[role=alert]')).toBeTruthy();
  expect(f.host.textContent).not.toContain('Preis festlegen');
  expect(f.api.teamManagerCoordination).not.toHaveBeenCalled();
});
