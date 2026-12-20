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
  const render = (identity: typeof scope & { initialPlanId?: string } = scope) => act(async () => root.render(<TeamWorkflowView {...identity}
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

function templates(role = 'admin') {
  const f = setup(role);
  const step = { columnId: 'planning', role: 'design', requireApproval: true, instruction: 'Use the shared spacing.' };
  const task = { id: 'one', title: 'Komponente', description: 'Layout', after: [], steps: [step] };
  const plan = { name: 'Neue Seite', tasks: [task, { ...task, id: 'two', title: 'Abnahme', after: ['one'] }] };
  const source = { name: plan.name, id: 'template', active: false, size: 2, revision: 1 };
  const selected = { ...source, plan, cards: [] };
  const reply = { ...scope, memberId: f.member.id, entries: [source], selected: null, receipt: null, supportsConfirmedSteps: true };
  Object.assign(f.board, { supportsWorkflowPlans: true, observedAt: '2026-03-04T10:00:00Z',
    columns: [{ id: 'planning', name: 'Planning', startsAgent: false }, { id: 'run', name: 'Executing', startsAgent: true }] });
  const api = vi.fn().mockResolvedValueOnce(reply).mockResolvedValue({ ...reply, selected });
  Object.assign(f.api, { teamWorkflowPlans: api });
  return { ...f, plans: api, selected };
}


it('sends only an explicit goal and the team scope to the local planner, then waits for a separate team save', async () => {
  const f = templates();
  const suggest = vi.fn().mockResolvedValue({ status: 'ready', plan: f.selected.plan });
  Object.assign(f.api, { suggestWorkflowPlan: suggest });
  await f.render();
  await f.click('Vorlage erstellen');
  await f.click('Aus einem Satz planen');
  await act(async () => {
    const field = f.host.querySelector<HTMLTextAreaElement>('.wf-plan-editor textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Eine neue Seite entwickeln');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await f.click('Plan vorschlagen');
  expect(suggest).toHaveBeenCalledWith({ projectId: scope.projectId, team: { workspaceId: scope.workspaceId,
    expectedMemberId: scope.expectedMemberId }, requestId: expect.any(String), language: 'de', request: 'Eine neue Seite entwickeln' });
  expect(f.host.querySelector('.wf-plan-inspector')?.textContent).toContain('Use the shared spacing.');
  await f.click('In Entwurf übernehmen');
  expect(f.plans.mock.calls.every(([request]) => request.operation.action === 'read')).toBe(true);
  await f.click('Vorlage speichern');
  expect(f.plans).toHaveBeenLastCalledWith({ ...scope, operation: { action: 'save', confirmed: true, mutationId: expect.any(String),
    previous: null, plan: f.selected.plan } });
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
});

it('shares the template editor with role selection only and keeps automatic columns out', async () => {
  const f = templates();
  await f.render();
  await f.click('Bearbeiten');
  expect(f.host.querySelector('.wf-plan-editor')).toBeTruthy();
  expect(f.host.querySelectorAll('.wf-plan-graph .wf-plan-node')).toHaveLength(2);
  expect(f.host.querySelector('.wf-plan-step option[value="run"]')).toBeNull();
  expect(f.host.querySelector('.wf-plan-step option[value="design"]')).toBeTruthy();
  expect(f.host.querySelector<HTMLInputElement>('.wf-plan-step input[type="checkbox"]')?.disabled).toBe(true);
  await f.click('Vorlage speichern');
  expect(f.plans).toHaveBeenLastCalledWith({ ...scope, operation: { action: 'save', confirmed: true, mutationId: expect.any(String),
    previous: { id: 'template', revision: 1 }, plan: f.selected.plan } });
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
});

it('previews shared assignments, freezes the request on lost reply and retries with the same mutation ID', async () => {
  const f = templates();
  await f.render();
  await f.click('Ablauf ansehen');
  await f.click('Karten zuordnen');
  await f.select('.wf-plan-binding select', 'first');
  expect(f.host.querySelectorAll<HTMLOptionElement>('.wf-plan-binding option[value="first"]')[1]?.disabled).toBe(true);
  expect(f.plans).toHaveBeenCalledTimes(2);
  f.plans.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await f.click('Karten und Ablauf übernehmen');
  const sent = f.plans.mock.calls.at(-1)![0];
  expect(sent).toEqual({ ...scope, operation: { action: 'apply', confirmed: true, mutationId: expect.any(String),
    source: { id: 'template', revision: 1 }, bindings: [{ cardId: 'first', revision: 2 }, null], columnId: 'planning' } });
  expect(f.host.querySelector('.wf-plan-binding select')?.matches(':disabled')).toBe(true);
  const again = f.host.querySelector<HTMLButtonElement>('.wf-plan-library [role="alert"] button')!;
  expect(again).toBeTruthy();
  await act(async () => again.click());
  expect(f.plans).toHaveBeenLastCalledWith(sent);
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
});

it('allows project readers to see a graph without any write controls', async () => {
  const f = templates('developer');
  await f.render();
  await f.click('Ablauf ansehen');
  expect(f.host.querySelectorAll('.wf-plan-graph .wf-plan-node')).toHaveLength(2);
  expect(f.button('Vorlage erstellen')).toBeUndefined();
  expect(f.button('Aus einem Satz planen')).toBeUndefined();
  expect(f.button('Karten zuordnen')).toBeUndefined();
  expect(f.host.querySelector('.wf-plan-library')?.textContent).not.toContain('Bearbeiten');
  expect(f.plans.mock.calls.every(([request]) => request.operation.action === 'read')).toBe(true);
});

it('does not expose team templates to an older server or offer a device-local fallback', async () => {
  const f = setup();
  await f.render();
  expect(f.host.textContent).toContain('Teamserver ein Update');
  expect(f.button('Vorlage erstellen')).toBeUndefined();
  expect(f.api.snapshot).not.toHaveBeenCalled();
});

it('offers the same game plan in a team without copying any local profiles or starting work', async () => {
  const f = templates();
  await f.render();
  await f.select('.wf-plan-start select', 'game');
  await f.click('Vorlage erstellen');
  expect(f.host.querySelectorAll('.wf-plan-node')).toHaveLength(4);
  expect(f.host.querySelectorAll('[data-selected]')).toHaveLength(4);
  expect(f.plans).toHaveBeenCalledTimes(1);
  await f.click('Vorlage speichern');
  const request = f.plans.mock.calls.at(-1)![0];
  expect(request.operation.previous).toBeNull();
  const tasks = request.operation.plan.tasks;
  expect(tasks.map((task: { steps: { role: string }[] }) => task.steps[0]?.role)).toEqual(['planning', 'coding', 'design', 'testing']);
  expect(tasks[3].after).toEqual([tasks[1].id, tasks[2].id]);
  expect(JSON.stringify(tasks)).not.toContain('agentId');
  expect(tasks.every((task: { steps: { requireApproval: boolean }[] }) => task.steps[0]?.requireApproval)).toBe(true);
  expect(f.api.snapshot).not.toHaveBeenCalled();
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
});

it('cannot replace an open editor with a late library poll', async () => {
  const f = templates();
  await f.render();
  let resolve!: (value: object) => void;
  f.plans.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  f.api.teamBoard.mockResolvedValueOnce({ ...f.board, observedAt: '2026-03-04T10:01:00Z' });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(f.plans).toHaveBeenCalledTimes(2);
  await f.click('Vorlage erstellen');
  const input = f.host.querySelector<HTMLInputElement>('.wf-plan-editor input')!;
  expect(input).toBeTruthy();
  await act(async () => { resolve({ entries: [], selected: null, receipt: null }); });
  expect(f.host.querySelector('.wf-plan-editor input')).toBe(input);
});

async function choosePair() {
  const f = templates();
  await f.render();
  await f.click('Vorhandene Karten verbinden');
  await f.select('.wf-link-order label:first-child select', 'first');
  await f.select('.wf-link-order label:last-child select', 'next');
  return f;
}

it('adds exactly the selected team prerequisite with an idempotent retry, without an agent start', async () => {
  const f = await choosePair();
  f.api.changeTeamRunOrder.mockRejectedValueOnce(new Error('lost response'));
  expect(f.api.changeTeamRunOrder).not.toHaveBeenCalled();
  await f.click('Verbinden');
  expect(f.host.querySelector('[role="alert"]')).toBeTruthy();
  await f.click('Verbinden');
  const command = f.api.changeTeamRunOrder.mock.calls[0]![0];
  expect(command).toEqual({ ...scope, childCardId: 'next', expectedChildRevision: 3, prerequisiteCardId: 'first',
    expectedPrerequisiteRevision: 2, action: 'add', mutationId: expect.any(String), confirmed: true });
  expect(f.api.changeTeamRunOrder).toHaveBeenNthCalledWith(2, command);
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
  expect(f.plans.mock.calls.every(([request]) => request.operation.action === 'read')).toBe(true);
});

it('keeps the team draft and the binding decision separate, including after a lost save acknowledgement', async () => {
  const f = await choosePair();
  await f.click('Schritte planen');
  f.plans.mockRejectedValueOnce(new Error('lost response')).mockImplementationOnce(async ({ operation }) => ({
    entries: [], selected: { ...f.selected, plan: operation.plan }, receipt: { mutationId: operation.mutationId, repeated: true },
    supportsConfirmedSteps: true,
  }));
  await f.click('Vorlage speichern und prüfen');
  const save = f.plans.mock.calls.at(-1)![0];
  expect(save.operation.action).toBe('save');
  expect(save.operation.plan.tasks[1].after).toEqual([save.operation.plan.tasks[0].id]);
  await act(async () => f.host.querySelector<HTMLButtonElement>('.wf-plan-library [role="alert"] button')!.click());
  expect(f.plans.mock.calls.at(-1)![0]).toEqual(save);
  expect(f.host.querySelector('.wf-card-total')?.textContent).toContain('Neue Karten 0');
  expect(f.host.querySelector('.wf-plan-review')?.textContent).not.toContain('Startspalte für neue Karten');
  await f.click('Karten und Ablauf übernehmen');
  expect(f.plans.mock.calls.at(-1)![0].operation).toMatchObject({ action: 'apply',
    bindings: [{ cardId: 'first', revision: 2 }, { cardId: 'next', revision: 3 }] });
  expect(f.api.changeTeamRunOrder).not.toHaveBeenCalled();
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
});

it('does not expose the pair command to a member who cannot accept a plan', async () => {
  const f = templates('developer');
  await f.render();
  expect(f.button('Vorhandene Karten verbinden')).toBeUndefined();
});

it('shows actual dependencies in one place and only offers to remove an independent manual edge', async () => {
  const f = templates();
  const dependency = { prerequisiteCardId: 'first', status: 'blocked', source: 'manual', detail: 'Prüfung steht aus.' };
  Object.assign(f.board.cards[1]!, { runGate: { canStart: false, dependencies: [dependency] } });
  await f.render();
  expect(f.host.querySelector('.wf-order')?.textContent).toContain('Prüfung steht aus.');
  await act(async () => f.host.querySelector<HTMLButtonElement>('.wf-order .icon-button')!.click());
  expect(f.api.changeTeamRunOrder).not.toHaveBeenCalled();
  await f.click('Verbindung lösen');
  expect(f.api.changeTeamRunOrder).toHaveBeenCalledWith({ ...scope, childCardId: 'next', expectedChildRevision: 3,
    prerequisiteCardId: 'first', expectedPrerequisiteRevision: 2, action: 'remove', mutationId: expect.any(String), confirmed: true });
  dependency.source = 'plan';
  await f.render();
  expect(f.host.querySelector('.wf-order .icon-button')).toBeNull();
});

function activeRoute(state: 'stale' | 'selected' | 'confirmed' | 'legacy', role = 'admin') {
  const f = templates(role);
  const columns = ['To do', 'Build', 'Review'].map((name, i) => ({ id: 'phase-' + i, name, startsAgent: false }));
  Object.assign(f.board, { columns });
  const columnId = state === 'stale' ? columns[0]!.id : columns[1]!.id;
  Object.assign(f.board.cards[0]!, { columnId });
  const steps = columns.map(column => ({ columnId: column.id, role: null, requireApproval: false, instruction: '' }));
  const task = { id: 'one', title: 'Card', description: 'Check', after: [], steps };
  const entry = { id: 'live', name: 'Test route', active: true, size: 1, revision: 5 };
  const progress = state === 'legacy' ? undefined : { revision: 12, state, columnId, cardRevision: 2, needsRun: false };
  const selected = { ...entry, plan: { name: entry.name, tasks: [task] }, cards: [{ cardId: 'first', step: 2, progress }] };
  f.plans.mockReset().mockImplementation(async ({ operation }) => ({ ...scope, memberId: f.member.id, entries: [entry],
    supportsConfirmedSteps: state === 'legacy' ? undefined : true,
    selected: operation.select ? selected : null, receipt: null }));
  return f;
}

it('never offers step three or a current-step marker after the card moved back on the board', async () => {
  const f = activeRoute('stale');
  await f.render();
  await f.click('Ablauf ansehen');
  const panel = f.host.querySelector('.wf-plan-inspector')!;
  expect(panel.textContent).toContain('Kartenstand geändert');
  expect(panel.textContent).toContain('To do');
  expect(panel.querySelector('[aria-current=step]')).toBeNull();
  expect(f.button('Karte verschieben')).toBeUndefined();
  expect(f.button('Schritt als erledigt bestätigen')).toBeUndefined();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    await f.click('Schritte zurücksetzen');
    expect(f.plans.mock.calls.every(([call]) => call.operation.action === 'read')).toBe(true);
    await f.click('Schritte zurücksetzen');
    expect(f.plans.mock.calls.find(([call]) => call.operation.action === 'restart')?.[0].operation)
      .toMatchObject({ step: 2, stepRevision: 12, card: { cardId: 'first', revision: 2 }, source: { id: 'live', revision: 5 } });
  } finally { confirm.mockRestore(); }
});

it('binds confirmation to the visible card, stage and plan without starting or selecting the next stage', async () => {
  const f = activeRoute('selected');
  await f.render();
  await f.click('Ablauf ansehen');
  expect(f.host.querySelector('[aria-current=step]')?.textContent).toContain('Build');
  expect(f.button('Karte verschieben')).toBeUndefined();
  await f.click('Schritt als erledigt bestätigen');
  expect(f.plans.mock.calls.find(([call]) => call.operation.action === 'confirm')?.[0].operation)
    .toMatchObject({ step: 2, stepRevision: 12, card: { cardId: 'first', revision: 2 }, source: { id: 'live', revision: 5 } });
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
});

it('only suggests the third step after confirmation and makes legacy counters read-only', async () => {
  const f = activeRoute('confirmed');
  await f.render();
  await f.click('Ablauf ansehen');
  expect(f.button('Karte verschieben')?.textContent).toContain('Review');
  expect(f.button('Schritt als erledigt bestätigen')).toBeUndefined();
});

it('never offers advancement on a legacy server with just an old cursor', async () => {
  const f = activeRoute('legacy');
  await f.render();
  await f.click('Ablauf ansehen');
  expect(f.host.textContent).toContain('Teamserver muss aktualisiert werden');
  expect(f.button('Karte verschieben')).toBeUndefined();
  expect(f.button('Schritt als erledigt bestätigen')).toBeUndefined();
  expect(f.button('Schritte zurücksetzen')).toBeUndefined();
});

it.each([true, false])('only shows an example when both the team library and all direct dependencies are empty (linked=%s)', async linked => {
  const f = templates();
  f.plans.mockReset().mockResolvedValue({ ...scope, memberId: f.member.id, entries: [], selected: null, receipt: null, supportsConfirmedSteps: true });
  if (linked) Object.assign(f.board.cards[1]!, { runGate: { canStart: false, dependencies: [
    { prerequisiteCardId: 'first', status: 'blocked', source: 'manual', detail: 'Waiting', runId: null },
  ] } });
  else f.board.cards.length = 0;
  await f.render();
  expect(!!f.host.querySelector('.wf-sample')).toBe(!linked);
});

it('opens a searched team plan directly in a read-only graph without altering the project', async () => {
  const f = templates('viewer');
  f.plans.mockReset().mockResolvedValue({ ...scope, memberId: 'reader', entries: [f.selected], selected: f.selected, receipt: null });
  await f.render({ ...scope, initialPlanId: 'template' });
  expect(f.plans).toHaveBeenCalledWith({ ...scope, operation: { action: 'read', select: 'template' } });
  expect(f.host.querySelector('.wf-plan-graph')?.textContent).toContain('Komponente');
  expect(f.host.querySelector('.wf-plan-inspector button.primary-button')).toBeNull();
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
});

it('does not open a different plan in place of a removed search result', async () => {
  const f = templates();
  f.plans.mockReset().mockResolvedValue({ ...scope, memberId: 'reader', entries: [], selected: f.selected, receipt: null });
  await f.render({ ...scope, initialPlanId: 'missing' });
  expect(f.host.querySelector('.wf-plan-graph')).toBeNull();
  expect(f.host.querySelector('[role=alert]')).toBeTruthy();
  expect(f.host.textContent).not.toContain('Komponente');
});
