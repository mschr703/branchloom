// @vitest-environment jsdom
import './native-dialog';
import { IdeaTaskPlan } from '../../src/renderer/components/IdeaTaskPlan';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { SectionContent, TaskTransfer, TaskTransferRequest } from '../../src/shared/idea-task-plan';
import type { ProjectPlanningRequest } from '../../src/shared/project-planning';
import type { StarterCardsCall } from '../../src/shared/starter-pack';
import { TEAM_ORDER_CHANGED } from '../../src/shared/team-run-order';
import { TeamWorkflowView } from '../../src/renderer/components/TeamWorkflowView';
import { ConversationPlanProvider } from '../../src/renderer/components/ConversationPlan';
import { DeviceTeamManager } from '../../src/renderer/components/DeviceTeamManager';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';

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
  return { api, root, board, member, workspace, project, host, render, click, button, select, open, leave: () => guard?.() };
}

it('shows the rules of a hosted project to people who may start agents, and lets only the owner change them', async () => {
  const rules = { revision: 1, rules: [{ body: 'Preise immer in Cent.', enabled: true }] };
  const show = async (role: string, canStartAgent: boolean, supported = true, archived = false) => {
    const f = setup(role), teamAgentRules = vi.fn().mockResolvedValue(rules);
    Object.assign(f.api, { teamAgentRules });
    Object.assign(f.project, { canStartAgent, archived });
    Object.assign(f.board, { supportsAgentContext: supported });
    await f.render();
    return { ...f, asked: teamAgentRules.mock.calls };
  };
  const owner = await show('owner', true);
  expect(owner.asked).toEqual([[scope]]);
  expect(owner.host.textContent).toContain('Preise immer in Cent.');
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  await owner.click('Regel hinzufügen');
  expect(owner.leave()).toBe(true);
  await act(async () => {
    const field = owner.host.querySelector('.review-rules textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Tests zuerst.');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  // A rule that is not saved yet must not get lost by leaving.
  expect(owner.leave()).toBe(false);
  const developer = await show('developer', true);
  expect(developer.host.textContent).toContain('Preise immer in Cent.');
  expect(developer.button('Regel hinzufügen')).toBeUndefined();
  expect((await show('admin', true)).button('Regel hinzufügen')).toBeUndefined();
  for (const without of [await show('developer', false), await show('owner', true, false), await show('owner', true, true, true)]) {
    expect(without.asked).toEqual([]);
    expect(without.host.textContent).not.toContain('Projektregeln');
  }
});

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

it.each(['Coordinator is unavailable.', 'Coordinator request failed (HTTP 502).'])('freezes an unsaved agreement while the team server does not answer (%s), recovers it for the same reader and drops it on revocation', async silence => {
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
  f.api.teamBoard.mockRejectedValueOnce(new Error(silence));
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


it('explains assignment and a shared preview before choosing the first team step', async () => {
  const f = templates('owner');
  const entry = { id: 'live', name: 'Neue Seite', active: true, size: 2, revision: 1 };
  for (const card of f.board.cards) Object.assign(card, { columnId: 'planning', workflowBound: true });
  const selected = { ...f.selected, ...entry, cards: f.board.cards.map(card => ({
    cardId: card.id, step: 0, progress: { state: 'waiting', columnId: 'planning', cardRevision: card.revision, revision: 1 },
  })) };
  f.plans.mockReset().mockResolvedValue({ ...scope, memberId: f.member.id, entries: [entry],
    selected, receipt: null, supportsConfirmedSteps: true });
  await act(async () => f.root.render(<TeamWorkflowView {...scope} initialPlanId="live" initialCardId="first"
    onOpenWorkflowCard={vi.fn()} onOpenCard={f.open} onOpenAgents={vi.fn()} onOpenDecisions={vi.fn()} />));
  const panel = f.host.querySelector('.wf-plan-inspector')!.textContent!;
  expect(panel).toContain('die zuständige Person');
  expect(panel).toContain('Gespräch → Team-Memory');
  expect(panel).toContain('Board → Ergebnisse');
  expect(panel.indexOf('Schritt wählen')).toBeGreaterThan(panel.indexOf('die zuständige Person'));
  expect(f.api.saveTeamCoordination).not.toHaveBeenCalled();
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
});

it('returns to the same team workflow card and names only its visible, still blocked prerequisite', async () => {
  const f = templates('editor');
  const target = vi.fn();
  const entry = { id: 'live', name: 'Neue Seite', active: true, size: 2, revision: 1 };
  const selected = { ...f.selected, ...entry, cards: f.board.cards.map(card => ({
    cardId: card.id, step: 0, progress: { state: 'waiting', columnId: 'planning', cardRevision: card.revision, revision: 1 },
  })) };
  for (const card of f.board.cards) Object.assign(card, { columnId: 'planning', workflowBound: true });
  Object.assign(f.board.cards[1]!, { runGate: { cardId: 'next', canStart: false, dependencies: [
    { prerequisiteCardId: 'first', status: 'blocked', source: 'manual' },
    { prerequisiteCardId: 'missing', status: 'blocked', source: 'manual' },
  ] } });
  f.plans.mockReset().mockResolvedValue({ ...scope, memberId: f.member.id, entries: [entry],
    selected, receipt: null, supportsConfirmedSteps: true });
  await act(async () => f.root.render(<TeamWorkflowView {...scope} initialPlanId="live" initialCardId="next"
    onOpenWorkflowCard={target} onOpenCard={f.open} onOpenAgents={vi.fn()} onOpenDecisions={vi.fn()} />));
  const inspector = f.host.querySelector('.wf-plan-inspector')!;
  expect(inspector.querySelector('strong')?.textContent).toContain('Anzeige');
  expect(document.activeElement).toBe(inspector);
  expect(inspector.textContent).toContain('Wartet auf Preis festlegen');
  expect(inspector.textContent).not.toContain('Gespräch → Team-Memory');
  expect(inspector.textContent).not.toContain('missing');
  await f.click('Zur Karte');
  expect(target).toHaveBeenCalledExactlyOnceWith('next', 'live');
  const predecessor = inspector.querySelector<HTMLButtonElement>('.team-plan-waits button');
  expect(predecessor?.textContent).toContain('Preis festlegen');
  await act(async () => predecessor!.click());
  expect(inspector.querySelector('strong')?.textContent).toContain('Preis festlegen');
  expect(document.activeElement).toBe(inspector);
  expect(f.open).not.toHaveBeenCalled();
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
  expect(f.plans.mock.calls.every(([call]) => call.operation.action === 'read')).toBe(true);
});

it('distinguishes a team template from the running workflow with the same name', async () => {
  const f = templates('editor');
  const template = { name: 'Kurskalender', id: 'template', active: false, size: 2, revision: 1 };
  f.plans.mockReset().mockResolvedValue({ ...scope, memberId: f.member.id, selected: null, receipt: null,
    entries: [template, { ...template, id: 'active', active: true }], supportsConfirmedSteps: true });
  await f.render();
  const view = f.host.querySelector('.wf-plan-library')!;
  expect(view.textContent).toContain('Übernommene Abläufe');
  expect(view.textContent).toContain('Wiederverwendbare Vorlagen');
  expect(view.textContent).toContain('Mit Freigabe');
  const actions = [...view.querySelectorAll('button')].map(button => button.getAttribute('aria-label'));
  expect(actions).toContain('Ablauf ansehen · Kurskalender');
  expect(actions).toContain('Vorlage ansehen · Kurskalender');
  expect(f.button('Vorlage erstellen')).toBeUndefined();
});

type TeamHandoffMode = 'fresh' | 'stale' | 'resume' | 'uncertain' | 'missing' | 'paused' | 'bound' | 'denied' | 'offline'
  | 'outside' | 'masked' | 'old-gate' | 'absent-parent'
  | 'partial' | 'archived' | 'foreign' | 'no-gate' | 'old' | 'discarded' | 'retry' | 'changed' | 'switched';
async function handoff(mode: TeamHandoffMode, role = 'owner', restored?: 'new' | 'repeated') {
  const f = templates(role);
  Object.assign(f.board, { projectName: 'Kurskalender' });
  const links = [{ taskId: 'one', cardId: 'first', revision: 2 }, { taskId: 'two', cardId: 'next', revision: 3 }];
  const source = { id: 'template', revision: 1 };
  const saved = ['resume', 'uncertain', 'stale', 'discarded'].includes(mode);
  const receipt = { state: 'complete', planId: 'agreed', cardIds: ['first', 'next'],
    ...(saved && { teamDraft: { links, ...(mode !== 'uncertain' && { source }) } }) };
  const transfer = vi.fn(async request => request.action === 'read' ? receipt : null);
  const suggest = vi.fn(), create = vi.fn(), cards = vi.fn(), planner = vi.fn();
  const launch = vi.fn(() => mode !== 'denied');
  Object.assign(f.api, { taskTransfer: transfer, starterCards: cards, projectPlanning: planner, createWorkflow: create,
    suggestWorkflowPlan: suggest });
  Object.assign(f.board.cards[0]!, { columnId: 'planning', description: 'Private details',
    workflowBound: mode === 'no-gate' ? undefined : mode === 'bound' });
  Object.assign(f.board.cards[1]!, { columnId: 'planning', workflowBound: false, revision: mode === 'stale' || restored ? 8 : 3,
    runGate: { dependencies: [{ source: 'manual', prerequisiteCardId: mode === 'foreign' ? 'unknown' : 'first' }] } });
  if (['outside', 'masked', 'old-gate', 'absent-parent'].includes(mode)) {
    if (mode !== 'old-gate') Object.assign(f.board, { supportsExternalWorkflowGates: true });
    if (mode !== 'absent-parent') f.board.cards.push({ id: 'outside', revision: 4,
      title: mode === 'masked' ? '[Sensitive title hidden]' : 'Frühere Abnahme' });
    Object.assign(f.board.cards[0]!, { runGate: { cardId: 'first', canStart: false,
      dependencies: [{ source: 'manual', prerequisiteCardId: 'outside', status: 'blocked', runId: null }] } });
  }
  if (mode === 'missing') f.board.cards.pop();
  if (mode === 'partial') Object.assign(f.board, { truncated: true });
  if (mode === 'paused') f.board.projectPauseState = 'paused';
  if (mode === 'archived') Object.assign(f.project, { archived: true });
  const reply = { ...scope, memberId: f.member.id, entries: [f.selected], selected: null, receipt: null,
    supportsConfirmedSteps: mode !== 'old' };
  let draft = f.selected;
  let attempt = 0;
  f.plans.mockReset().mockImplementation(async ({ operation: op }) => {
    if (mode === 'offline') throw Error('Coordinator is unavailable.');
    if (op.action === 'read') return { ...reply, selected: op.select ?
      { ...draft, revision: mode === 'discarded' ? 2 : 1 } : null };
    if (op.action === 'save') {
      if (mode === 'retry' && !attempt++) throw Error('Reply lost');
      draft = { ...draft, plan: op.plan };
    }
    const selected = op.action === 'apply' ? { ...draft, active: true,
      cards: links.map(item => ({ cardId: item.cardId, step: 0 })) } : draft;
    return { ...reply, selected, receipt: { mutationId: op.mutationId,
      repeated: mode === 'retry' || restored === 'repeated' && op.action === 'save' } };
  });
  function Manager() {
    const [workflows, show] = useState(false);
    const team = { workspaceId: scope.workspaceId, expectedMemberId: scope.expectedMemberId };
    return <ConversationPlanProvider workflows={workflows}
      open={() => { if (!launch()) return false; show(true); return true; }}
      pageKey={JSON.stringify([scope.workspaceId, scope.projectId, scope.expectedMemberId])}>
      {workflows ? <TeamWorkflowView {...scope} onOpenCard={f.open} onOpenAgents={vi.fn()} onOpenDecisions={vi.fn()} /> :
        <IdeaTaskPlan scope={{ projectId: scope.projectId, team }} goal="Private discussion" />}
    </ConversationPlanProvider>;
  }
  await act(async () => f.root.render(<Manager />));
  await f.click('Mit dem Teammanager planen');
  if (mode === 'changed') transfer.mockResolvedValueOnce({ ...receipt, cardIds: ['other', 'next'] });
  if (mode === 'switched') transfer.mockRejectedValueOnce(Error('Team account changed'));
  const cta = document.querySelector<HTMLButtonElement>('.itp-receipt button.primary-button')!;
  expect(cta.textContent).toContain(saved ? 'Zuordnung prüfen' : 'Workflow planen');
  expect(cta.hasAttribute('aria-haspopup')).toBe(false);
  await act(async () => cta.click());
  expect(planner).not.toHaveBeenCalled();
  expect(cards).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
  expect(suggest).not.toHaveBeenCalled();
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
  expect(f.api.changeTeamRunOrder).not.toHaveBeenCalled();
  expect(transfer.mock.calls.every(([call]) => call.action === 'read')).toBe(true);
  expect(f.plans.mock.calls.every(([request]) => request.operation.action === 'read')).toBe(true);
  return { ...f, transfer, launch, links, cards, create, suggest, bindings: () =>
    Array.from(f.host.querySelectorAll<HTMLSelectElement>('.wf-plan-binding select'), select => select.value) };
}

it('links 38 train tasks in two explicit templates and resumes the deferred work on the same device', async () => {
  const f = templates('owner'), first = crypto.randomUUID(), second = crypto.randomUUID(), id = crypto.randomUUID();
  const confirm = vi.fn((_message?: string) => true);
  vi.stubGlobal('confirm', confirm);
  f.api.teamManagerCoordination.mockResolvedValue({ ...scope, groups: [], proposals: [], canManage: true, canAnalyze: false });
  Object.assign(f.board, { projectName: 'Bahnreise', supportsExternalWorkflowGates: true, cards: [] });
  const task = (key: string, title: string, after: string[] = []) => ({
    key, title, result: title + ' sichtbar', test: 'Im Zug prüfen', role: 'code', priority: 'high', later: false, after,
  });
  const stops = Array.from({ length: 19 }, (_, i) => task('s' + i, 'Bahnhof ' + i));
  const visits = stops.map(({ key }, i) => task('v' + i, 'Besuch ' + i, i === 18 ? [key, 'v0'] : [key]));
  const plan = { concept: 'Im Zug', question: '', tasks: [...stops, ...visits] };
  const page = { canApply: true, canPlan: true, digest: 'stamp', taskSelection: 'origin', taskText: 'Bahnreise',
    agents: [{ id: 'manager', name: 'Lou', kind: 'codex' }], recipients: { manager: 'exact' },
    profile: { agentId: 'manager', origin: 'device' }, ideaColumns: [{ id: 'planning', name: 'Planning' }] };
  const row = { id, transferId: first, label: 'Bahnreise', count: 38, bound: false };
  let saved: SectionContent | undefined;
  let receipt: TaskTransfer | null = null;
  const applied = stops.map(({ key, title }) => ({ key, cardId: crypto.randomUUID(), currentTitle: title, revision: 2 }));
  const planner = vi.fn(async (call: ProjectPlanningRequest) => {
    const current = { ...page, taskSections: saved ? [row] : [] };
    if (call.action === 'draftTasks') return { ...current, status: 'ready', taskPlan: plan };
    if (call.action === 'taskSection' && call.operation === 'save') {
      saved = call.section;
      return { ...page, taskSavedId: id, taskSections: [row] };
    }
    if (call.action === 'taskSection' && call.operation === 'open' && call.id === id && saved)
      return { ...current, taskSection: saved, taskIdentity: { transferId: first, bound: true, reserved: stops.map(t => t.key), applied } };
    if (call.action === 'prepareTasks') {
      if (!call.checkAncestors) return current;
      return { ...current, taskIdentity: { transferId: second, bound: false, reserved: [] },
        taskSection: { ancestors: call.checkAncestors.map(link => ({ ...link, ...applied.find(a => a.cardId === link.cardId) })) } };
    }
    throw Error();
  });
  const transfer = vi.fn(async (call: TaskTransferRequest) => {
    if (call.action === 'read') return receipt;
    if (call.action !== 'acknowledge' || !receipt || call.planId !== receipt.planId) throw Error();
    receipt = null;
    return null;
  });
  const cards = vi.fn(async (call: StarterCardsCall) => {
    if (call.action !== 'create' || !call.plan || receipt) throw Error();
    const early = call.plan.id === first;
    const created = call.cards.map(({ key, title }, i) => ({ key, title, cardId: early ? applied[i]!.cardId : crypto.randomUUID() }));
    for (const [i, { title, cardId }] of created.entries()) {
      const { after, existing } = call.cards[i]!;
      const parents = [...after.map(key => created.find(c => c.key === key)!.cardId), ...(existing ?? []).map(c => c.cardId)];
      const update = { id: cardId, title, revision: 2, workflowBound: false, columnId: call.columnId,
        runGate: { cardId, canStart: !parents.length, dependencies: parents.map(prerequisiteCardId => ({ prerequisiteCardId, source: 'manual' })) } };
      f.board.cards.push(update);
    }
    row.bound = true;
    receipt = { state: 'complete', planId: call.plan.id, cardIds: created.map(c => c.cardId), ...(early && { deferredCount: 19 }) };
    return { cards: created };
  });
  Object.assign(f.api, { taskTransfer: transfer, starterCards: cards, projectPlanning: planner });
  let draft = f.selected;
  f.plans.mockReset().mockImplementation(async ({ operation: op }) => {
    const reply = { ...scope, memberId: f.member.id, entries: [], supportsConfirmedSteps: true };
    if (op.action === 'read') return { ...reply, receipt: null, selected: null };
    if (op.action === 'save') draft = { ...draft, id: crypto.randomUUID(), size: 19, plan: op.plan };
    const selected = op.action === 'apply' ? { ...draft, active: true,
      cards: op.bindings.map(({ cardId }: { cardId: string }) => ({ cardId, step: 0 })) } : draft;
    return { ...reply, selected, receipt: { mutationId: op.mutationId, repeated: false } };
  });
  function Manager() {
    const [workflows, show] = useState(false);
    const team = { workspaceId: scope.workspaceId, expectedMemberId: scope.expectedMemberId };
    return <ConversationPlanProvider workflows={workflows} open={() => { show(true); return true; }}
      pageKey={JSON.stringify([scope.workspaceId, scope.projectId, scope.expectedMemberId])}>
      {workflows ? <TeamWorkflowView {...scope} onOpenCard={f.open} onOpenAgents={vi.fn()} onOpenDecisions={vi.fn()} /> :
        <IdeaTaskPlan scope={{ projectId: scope.projectId, team }} onOpenCard={f.open} />}
    </ConversationPlanProvider>;
  }
  const inDialog = (label: string) => act(async () => Array.from(document.querySelectorAll<HTMLButtonElement>('dialog button'))
    .find(button => button.textContent?.startsWith(label))!.click());
  const link = async (planId: string) => {
    const ids = f.board.cards.slice(-19).map(c => c.id);
    await inDialog('Workflow planen');
    await f.click('Vorlage speichern und prüfen');
    expect(f.plans.mock.calls.at(-1)![0].operation.mutationId).toBe(planId);
    expect(Array.from(f.host.querySelectorAll<HTMLSelectElement>('.wf-plan-binding select'), el => el.value)).toEqual(ids);
    expect(receipt).toMatchObject({ planId, cardIds: ids });
    expect(f.button('Karten und Ablauf übernehmen')?.disabled).toBe(false);
    await f.click('Karten und Ablauf übernehmen');
    expect(transfer).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'acknowledge', planId }));
    for (const card of f.board.cards) Object.assign(card, { workflowBound: true });
  };

  await act(async () => f.root.render(<Manager key="first" />));
  await f.click('Mit dem Teammanager planen');
  await inDialog('Vorschlag anfordern');
  await inDialog('Erste Etappe auswählen (19)');
  await inDialog('Ins Kanban übernehmen (19)');
  const save = planner.mock.calls.find(([call]) => call.action === 'taskSection')?.[0];
  if (save?.action !== 'taskSection' || save.operation !== 'save') throw Error();
  expect(save.section.plan.tasks.filter(node => node.later).map(node => node.key)).toEqual(visits.map(v => v.key));
  expect(document.querySelector('.itp-receipt')?.textContent).toContain('Etappen auf diesem Gerät');
  for (const label of ['Zurückgestellte Aufgaben bearbeiten', 'Erste Aufgabe öffnen']) {
    confirm.mockReturnValueOnce(false);
    await inDialog(label);
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('Ohne Zuordnung'));
    expect(transfer.mock.calls.every(([call]) => call.action === 'read')).toBe(true);
    expect(f.open).not.toHaveBeenCalled();
  }
  await link(first);
  await act(async () => f.root.render(<Manager key="second" />));
  await f.click('Mit dem Teammanager planen');
  expect(document.querySelector('.itp-saved[open]')).not.toBeNull();
  await inDialog('Bahnreise (38)');
  await inDialog('Zurückgestellte Aufgaben bearbeiten (19)');
  expect(document.querySelector('.itp-node input:checked')).toBeNull();
  await inDialog('Nächste Etappe auswählen (19)');
  expect(document.querySelectorAll('.itp-ancestors dt')).toHaveLength(19);
  await inDialog('Auswahl aufheben');
  expect(document.querySelector('.itp-node input:checked')).toBeNull();
  await inDialog('Nächste Etappe auswählen (19)');
  expect(cards).toHaveBeenCalledOnce();
  expect(planner.mock.calls.filter(([call]) => call.action === 'draftTasks')).toHaveLength(1);
  await inDialog('Ins Kanban übernehmen (19)');
  expect(cards).toHaveBeenLastCalledWith(expect.objectContaining({ cards: visits.map(({ key }, i) =>
    expect.objectContaining({ key, after: i === 18 ? ['v0'] : [], existing: [{ cardId: applied[i]!.cardId, revision: 2 }] })) }));
  await link(second);
  expect(f.plans.mock.calls.filter(([call]) => call.operation.action !== 'read').map(([call]) => call.operation.action))
    .toEqual(['save', 'apply', 'save', 'apply']);
  expect(cards).toHaveBeenCalledTimes(2);
  expect(new Set(f.board.cards.map(c => c.id)).size).toBe(38);
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
});

it.each(['owner', 'admin'])('opens a reversible team workflow from the exact accepted cards (%s)', async role => {
  const f = await handoff('fresh', role);
  expect(f.host.querySelectorAll('.wf-plan-node')).toHaveLength(2);
  await f.click('Vorlage speichern und prüfen');
  const sent = f.plans.mock.calls.at(-1)![0];
  const [first, next] = sent.operation.plan.tasks;
  expect(sent.operation.plan.name).toBe('Kurskalender');
  expect(sent).toMatchObject({ ...scope, operation: { action: 'save', confirmed: true, mutationId: 'agreed', previous: null },
    fromTaskPlan: [{ taskId: first.id, cardId: 'first', revision: 2 }, { taskId: next.id, cardId: 'next', revision: 3 }] });
  expect(first).toMatchObject({ title: 'Preis festlegen', description: '', after: [],
    steps: [{ columnId: 'planning', role: null, requireApproval: true, instruction: '' }] });
  expect(next).toMatchObject({ title: 'Anzeige', after: [first.id] });
  expect(JSON.stringify(sent)).not.toContain('Private');
  expect(f.bindings()).toEqual(['first', 'next']);
  const assignment = f.host.querySelector('.team-plan-assign')!;
  expect(document.activeElement).toBe(assignment.querySelector('h3'));
  expect(assignment.querySelector('select')?.getAttribute('aria-label')).toBe('Karte auf dem Board · Preis festlegen');
  expect(assignment.textContent).not.toContain('Mögliche bestehende Karte');
  expect(assignment.textContent?.match(/bisherigen Nachweis/g)).toHaveLength(1);
  expect(f.transfer.mock.calls).toHaveLength(2);
  await f.click('Karten und Ablauf übernehmen');
  expect(f.plans.mock.calls.find(([call]) => call.operation.action === 'apply')?.[0].operation.bindings)
    .toEqual([{ cardId: 'first', revision: 2 }, { cardId: 'next', revision: 3 }]);
  expect(f.transfer).toHaveBeenLastCalledWith({ projectId: scope.projectId, team: { workspaceId: scope.workspaceId,
    expectedMemberId: scope.expectedMemberId }, action: 'acknowledge', planId: 'agreed' });
  expect(f.cards).not.toHaveBeenCalled();
  expect(f.create).not.toHaveBeenCalled();
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
});

it.each(['outside', 'masked'] as const)('keeps a board prerequisite outside the reusable template (%s)', async mode => {
  const f = await handoff(mode);
  const title = mode === 'masked' ? 'Titel nicht sichtbar' : 'Frühere Abnahme';
  expect(f.host.querySelectorAll('.wf-plan-node')).toHaveLength(2);
  expect(f.host.textContent).toContain('Vorgänger auf dem Board bleibt erforderlich');
  expect(f.host.textContent).toContain(title);
  await f.click('Vorlage speichern und prüfen');
  const sent = f.plans.mock.calls.at(-1)![0];
  expect(sent.operation.plan.tasks[0].after).toEqual([]);
  expect(sent.operation.plan.tasks[1].after).toEqual([sent.operation.plan.tasks[0].id]);
  expect(JSON.stringify(sent)).not.toContain('Frühere Abnahme');
  expect(JSON.stringify(sent)).not.toContain('outside');
  expect(f.bindings()).toEqual(['first', 'next']);
  const summary = f.host.querySelector('.wf-plan-binding .wf-plan-inspector')!;
  expect(summary.textContent).toContain(title);
  expect(f.button('Karten und Ablauf übernehmen')!.disabled).toBe(false);
  await f.select('.wf-plan-binding select', '');
  expect(f.button('Karten und Ablauf übernehmen')!.disabled).toBe(true);
  await f.select('.wf-plan-binding select', 'first');
  expect(f.button('Karten und Ablauf übernehmen')!.disabled).toBe(false);
  await f.click('Karten und Ablauf übernehmen');
  expect(f.plans.mock.calls.find(([call]) => call.operation.action === 'apply')?.[0].operation.bindings)
    .toEqual([{ cardId: 'first', revision: 2 }, { cardId: 'next', revision: 3 }]);
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
});

it.each(['child', 'parent', 'completed', 'older server'] as const)(
  'keeps the original card assignment pending when the board changes during a save (%s)', async change => {
    const f = await handoff('outside', 'owner');
    const save = f.plans.getMockImplementation()!;
    f.plans.mockImplementationOnce(async input => {
      const response = await save(input);
      if (change === 'older server') Object.assign(f.board, { supportsExternalWorkflowGates: undefined });
      else if (change === 'completed') Object.assign(f.board.cards[0]!, { completedAt: '2027-01-01T00:00:00.000Z' });
      else f.board.cards = f.board.cards.filter(row => row.id !== (change === 'parent' ? 'outside' : 'first'));
      return response;
    });
    await f.click('Vorlage speichern und prüfen');
    expect(f.bindings()).toEqual(['first', 'next']);
    expect(f.button('Karten und Ablauf übernehmen')?.disabled).toBe(true);
    await f.click('Abbrechen');
    expect(f.host.querySelector('.team-plan-assign')).toBeNull();
    expect(f.transfer.mock.calls.every(([call]) => call.action === 'read')).toBe(true);
    expect(f.plans.mock.calls.filter(([call]) => call.operation.action !== 'read').map(([call]) => call.operation.action)).toEqual(['save']);
    expect(f.cards).not.toHaveBeenCalled();
    expect(f.api.startTeamFollow).not.toHaveBeenCalled();
  });

it('cancels the existing team card route without consuming the receipt', async () => {
  const f = await handoff('fresh');
  await f.click('Abbrechen');
  expect(f.host.querySelector('.wf-plan-editor')).toBeNull();
  expect(f.transfer.mock.calls).toHaveLength(2);
  expect(f.plans.mock.calls.every(([call]) => call.operation.action === 'read')).toBe(true);
});

it.each(['resume', 'uncertain', 'stale'] as const)('recovers the stored team card IDs and their original revisions (%s)', async mode => {
  const f = await handoff(mode);
  if (mode === 'uncertain') {
    expect(f.host.textContent).toContain('Antwort beim Speichern fehlt');
    await f.click('Neue Seite');
  }
  expect(f.host.querySelector('.wf-plan-editor')).toBeNull();
  expect(f.bindings()).toEqual(['first', 'next']);
  expect(f.button('Karten und Ablauf übernehmen')?.disabled).toBe(mode === 'stale');
  if (mode === 'stale') {
    await f.click('Aktuellen Stand verwenden');
    expect(document.activeElement).toBe(f.host.querySelectorAll('.wf-plan-binding select')[1]);
    expect(f.bindings()).toEqual(['first', 'next']);
    expect(f.button('Karten und Ablauf übernehmen')?.disabled).toBe(false);
  }
  expect(f.plans.mock.calls.every(([call]) => call.operation.action === 'read')).toBe(true);
  expect(f.transfer.mock.calls).toHaveLength(2);
});

it.each(['new', 'repeated'] as const)('checks the right card revisions after a %s team draft save', async state => {
  const f = await handoff('uncertain', 'owner', state);
  await f.click('Entwurf aus Karten öffnen');
  await f.click('Vorlage speichern und prüfen');
  expect(f.plans.mock.calls.at(-1)![0]).toMatchObject({ operation: { action: 'save', mutationId: 'agreed' },
    fromTaskPlan: [f.links[0], { ...f.links[1]!, revision: 8 }] });
  expect(f.bindings()).toEqual(['first', 'next']);
  expect(f.button('Karten und Ablauf übernehmen')?.disabled).toBe(state === 'repeated');
  if (state === 'repeated') await f.click('Aktuellen Stand verwenden');
  expect(f.button('Karten und Ablauf übernehmen')?.disabled).toBe(false);
  expect(f.plans.mock.calls.some(([request]) => request.operation.action === 'apply')).toBe(false);
});

it('unlocks the editor when a card changed before retrying an uncertain team save', async () => {
  const f = await handoff('retry');
  await f.click('Vorlage speichern und prüfen');
  const fieldset = f.host.querySelector<HTMLFieldSetElement>('.team-plan-content')!;
  expect(fieldset.disabled).toBe(true);
  f.board.cards[1] = { ...f.board.cards[1]!, revision: 8 };
  await act(async () => f.host.querySelector<HTMLButtonElement>('.wf-plan-library [role=alert] button')!.click());
  expect(f.plans.mock.calls.filter(([call]) => call.operation.action === 'save')).toHaveLength(1);
  expect(fieldset.disabled).toBe(false);
  expect(f.host.querySelector('.wf-plan-editor')).toBeTruthy();
});

it('retries an uncertain team template save with the exact request before showing the assignment', async () => {
  const f = await handoff('retry');
  await f.click('Vorlage speichern und prüfen');
  const sent = f.plans.mock.calls.at(-1)![0];
  await act(async () => f.host.querySelector<HTMLButtonElement>('.wf-plan-library [role=alert] button')!.click());
  expect(f.plans.mock.calls.at(-1)![0]).toEqual(sent);
  expect(f.bindings()).toEqual(['first', 'next']);
  expect(document.activeElement).toBe(f.host.querySelector('.team-plan-assign h3'));
  expect(f.transfer.mock.calls).toHaveLength(2);
});

it.each(['missing', 'paused', 'bound', 'denied', 'offline', 'partial', 'archived', 'foreign', 'no-gate', 'old',
  'old-gate', 'absent-parent',
  'discarded', 'changed', 'switched', 'member'] as const)('does not open a stale or inaccessible team assignment (%s)', async mode => {
  const f = mode === 'member' ? await handoff('fresh', 'member') : await handoff(mode);
  expect(f.host.querySelector('.wf-plan-editor, .wf-plan-binding')).toBeNull();
  if (mode === 'changed' || mode === 'switched') expect(f.launch).not.toHaveBeenCalled();
});

it.each([false, true])('transfers a manager goal with an optional private answer to the team plan editor (%s)', async answered => {
  const f = templates('owner');
  const managerScope = { workspaceId: scope.workspaceId, projectId: scope.projectId, memberId: scope.expectedMemberId };
  const profile = { ...managerScope, revision: 1, agentId: 'local', attempts: 0, limit: 5,
    profiles: [{ id: 'local', name: 'Lou', kind: 'codex', model: null }] };
  const question = 'Eine neue Seite entwickeln';
  const answer = 'Die Abnahme gehört zum letzten Schritt.';
  f.api.teamManagerCoordination.mockResolvedValue({ ...scope, groups: [], proposals: [], canManage: true, canAnalyze: false });
  const start = vi.fn(async () => ({ ...managerScope, answer, attempts: 1, limit: 5, references: [], proposals: [] }));
  const suggest = vi.fn().mockResolvedValue({ status: 'ready', plan: f.selected.plan });
  Object.assign(f.api, { deviceManagerSettings: async () => profile, startDeviceManager: start, suggestWorkflowPlan: suggest,
    previewDeviceManager: async () => ({ ...profile, question, truncated: false, approval: 'scope', cards: [], bytes: 80 }) });
  function Manager() {
    const [workflows, show] = useState(false);
    return <ConversationPlanProvider workflows={workflows} open={() => { show(true); return true; }}
      pageKey={JSON.stringify([scope.workspaceId, scope.projectId, scope.expectedMemberId])}>
      {workflows ? <TeamWorkflowView {...scope} onOpenCard={f.open} onOpenAgents={vi.fn()} onOpenDecisions={vi.fn()} /> :
        <DeviceTeamManager {...managerScope} initialQuestion={question} board={f.board as unknown as CollaborativeTeamBoard} />}
    </ConversationPlanProvider>;
  }
  await act(async () => f.root.render(<Manager />));
  if (answered) {
    await f.click('Vorschau ansehen');
    await f.click('An den Agenten senden');
  }
  await f.click('Gespräch als Plan entwerfen');
  const request = answered ? question + '\n\n' + answer : question;
  expect(f.host.querySelector<HTMLTextAreaElement>('.wf-plan-editor textarea')?.value).toBe(request);
  expect(suggest).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledTimes(answered ? 1 : 0);
  await f.click('Plan vorschlagen');
  expect(suggest).toHaveBeenCalledExactlyOnceWith({ projectId: scope.projectId, team: { workspaceId: scope.workspaceId,
    expectedMemberId: scope.expectedMemberId }, requestId: expect.any(String), language: 'de', request });
  await f.click('In Entwurf übernehmen');
  expect(f.plans.mock.calls.every(([call]) => call.operation.action === 'read')).toBe(true);
  await f.click('Vorlage speichern');
  expect(f.host.querySelector('.wf-plan-review')).toBeTruthy();
  expect(f.plans).toHaveBeenLastCalledWith({ ...scope, operation: { action: 'save', confirmed: true, mutationId: expect.any(String),
    previous: null, plan: f.selected.plan } });
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
});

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

it('keeps an unsaved rule while somebody looks at a plan', async () => {
  const f = templates();
  Object.assign(f.api, { teamAgentRules: vi.fn().mockResolvedValue({ revision: 0, rules: [] }) });
  Object.assign(f.member, { role: 'owner' });
  Object.assign(f.project, { canStartAgent: true });
  Object.assign(f.board, { supportsAgentContext: true });
  await f.render();
  const rules = () => f.host.querySelector('.review-rules')!;
  expect(rules().closest('[hidden]')).toBeNull();
  await f.click('Bearbeiten');
  expect(f.host.querySelector('.wf-plan-editor')).toBeTruthy();
  expect(rules().closest('[hidden]')).toBeTruthy();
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

it('creates a separate shared copy with fresh task IDs and retries its exact save without creating cards', async () => {
  const f = templates();
  await f.render();
  await f.click('Vorlage ansehen');
  await f.click('Als neue Vorlage');
  expect(f.host.querySelector('.wf-plan-editor')?.textContent).toContain('ohne Karten oder Freigaben');
  expect(f.host.querySelector('.wf-plan-step option[value="run"]')).toBeNull();
  expect(f.host.querySelector<HTMLInputElement>('.wf-plan-step input[type="checkbox"]')?.disabled).toBe(true);
  expect(f.plans.mock.calls.every(([call]) => call.operation.action === 'read')).toBe(true);
  f.plans.mockRejectedValueOnce(new Error('lost response'));
  await f.click('Vorlage speichern');
  const sent = f.plans.mock.calls.at(-1)![0];
  expect(sent.operation).toMatchObject({ action: 'save', previous: null, confirmed: true, plan: { name: 'Kopie · Neue Seite' } });
  const [first, next] = sent.operation.plan.tasks;
  expect(first.id).not.toBe('one');
  expect(next.id).not.toBe('two');
  expect(next.after).toEqual([first.id]);
  expect(first.steps).toEqual([{ columnId: 'planning', role: 'design', requireApproval: true, instruction: 'Use the shared spacing.' }]);
  expect(first.description).toBe('Layout');
  expect(f.host.querySelector('.wf-draft-links button')?.matches(':disabled')).toBe(true);
  await act(async () => f.host.querySelector<HTMLButtonElement>('.wf-plan-library [role="alert"] button')!.click());
  expect(f.plans).toHaveBeenLastCalledWith(sent);
  expect(f.plans.mock.calls.some(([call]) => call.operation.action === 'apply')).toBe(false);
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
  expect(f.selected.plan.tasks[1]?.after).toEqual(['one']);
});

const openCopy = 'Änderungen als Kopie öffnen';

async function conflictingEdit(lostReply = false) {
  const f = templates();
  const edit = (selector: string, value: string) => act(async () => {
    const field = f.host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const reply = { ...scope, memberId: f.member.id, entries: [], selected: null, receipt: null, supportsConfirmedSteps: true };
  await f.render();
  await f.click('Bearbeiten');
  await edit('.wf-plan-inspector input', 'Mein Seitenkopf');
  if (lostReply) f.plans.mockRejectedValueOnce(Error('Coordinator is unavailable.'));
  f.plans.mockRejectedValueOnce(Error(TEAM_ORDER_CHANGED));
  await f.click('Vorlage speichern');
  const sent = f.plans.mock.calls.at(-1)![0];
  expect(sent.operation.previous).toEqual({ id: 'template', revision: 1 });
  if (lostReply) {
    expect(f.button(openCopy)).toBeUndefined();
    await act(async () => f.host.querySelector<HTMLButtonElement>('.wf-plan-library [role="alert"] button')!.click());
    expect(f.plans).toHaveBeenLastCalledWith(sent);
  }
  expect(f.host.textContent).toContain('geändert oder gelöscht');
  expect(f.button('Vorlage speichern')).toBeUndefined();
  f.plans.mockClear();
  f.api.teamWorkspace.mockClear();
  return { ...f, edit, sent, reply };
}

it('rescues the latest editor text after a confirmed conflict, then requires a separate save of a new unbound template', async () => {
  const f = await conflictingEdit(true);
  await f.edit('.wf-plan-step textarea', 'Danach noch ergänzt');
  f.plans.mockResolvedValueOnce({ ...f.reply, entries: [
    { id: 'template', revision: 2, active: false, size: 2, name: 'Fremder Stand' },
  ] });
  await f.click(openCopy);
  expect(f.api.teamWorkspace.mock.calls).toEqual([['ws'], ['ws']]);
  expect(f.plans.mock.calls).toEqual([[{ ...scope, operation: { action: 'read', select: null } }]]);
  expect(f.host.textContent).toContain('ohne Karten oder Freigaben');
  expect(f.host.querySelector<HTMLInputElement>('.wf-plan-inspector input')?.value).toBe('Mein Seitenkopf');
  expect(f.host.querySelector<HTMLTextAreaElement>('.wf-plan-step textarea')?.value).toBe('Danach noch ergänzt');
  expect(f.button('Rückgängig')?.disabled).toBe(true);
  const confirm = vi.fn().mockReturnValue(false);
  vi.stubGlobal('confirm', confirm);
  await f.click('Abbrechen');
  expect(confirm).toHaveBeenCalledOnce();
  expect(f.leave()).toBe(false);
  expect(f.plans).toHaveBeenCalledTimes(1);

  await f.click('Vorlage speichern');
  const request = f.plans.mock.calls.at(-1)![0];
  const [first, next] = request.operation.plan.tasks;
  expect(request.operation.mutationId).not.toBe(f.sent.operation.mutationId);
  expect([first.id, next.id]).not.toContain('one');
  expect([first.id, next.id]).not.toContain('two');
  expect(first.id).not.toBe(next.id);
  expect(request).toEqual({ ...scope, operation: { action: 'save', confirmed: true, mutationId: expect.any(String),
    previous: null, plan: { name: 'Kopie · Neue Seite', tasks: [
      { ...f.selected.plan.tasks[0], id: first.id, title: 'Mein Seitenkopf',
        steps: [{ columnId: 'planning', role: 'design', requireApproval: true, instruction: 'Danach noch ergänzt' }] },
      { ...f.selected.plan.tasks[1], id: next.id, after: [first.id] },
    ] } } });
  expect(f.plans).toHaveBeenCalledTimes(2);
  expect(f.api.changeTeamRunOrder).not.toHaveBeenCalled();
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
});

it('keeps unsaved text during failed checks and recovers a deleted template without clipping the name', async () => {
  const f = await conflictingEdit();
  const fullName = 'Lang'.repeat(22) + '42';
  await f.edit('.wf-plan-editor > .wf-plan-tools input', fullName);
  f.api.teamWorkspace.mockRejectedValueOnce(Error('Coordinator is unavailable.'));
  await f.click(openCopy);
  expect(f.plans).not.toHaveBeenCalled();
  expect(f.host.textContent).toContain('Änderungen sind noch hier');
  f.plans.mockResolvedValueOnce({ ...f.reply, supportsConfirmedSteps: undefined })
    .mockResolvedValueOnce({ ...f.reply, entries: Array.from({ length: 100 }, (_, id) => ({ id: String(id) })) })
    .mockResolvedValueOnce(f.reply);
  await f.click(openCopy);
  expect(f.host.textContent).toContain('Teamserver ein Update');
  await f.click(openCopy);
  expect(f.host.textContent).toContain('Vorlagenliste ist voll');
  await f.click(openCopy);
  expect(f.host.querySelector<HTMLInputElement>('.wf-plan-editor > .wf-plan-tools input')?.value).toBe(fullName);
  expect(f.host.querySelector<HTMLInputElement>('.wf-plan-inspector input')?.value).toBe('Mein Seitenkopf');
  expect(f.plans.mock.calls.every(([call]) => call.operation.action === 'read')).toBe(true);
  expect(f.button('Vorlage speichern')).toBeTruthy();
});

it.each([
  { member: { id: 'someone-else' } }, { member: { workspaceId: 'other-team' } },
  { member: { role: 'editor' } }, { member: { revokedAt: '2026-03-05' } },
  { project: { archived: true } }, { project: { id: 'different' } },
  { project: { canAcceptPlan: false } }, { project: { canManageTask: false } },
])('requires current membership and both project rights before rescue %j', async ({ member, project }) => {
  const f = await conflictingEdit();
  f.api.teamWorkspace.mockResolvedValueOnce({ member: { ...f.member, ...member }, projects: [{ ...f.project, ...project }] });
  await f.click(openCopy);
  expect(f.plans).not.toHaveBeenCalled();
  expect(f.host.querySelector('.wf-plan-editor')).toBeNull();
  expect(f.host.querySelector('[role=alert]')).toBeTruthy();
});

it.each(['memberId', 'workspaceId', 'projectId', 'permission'])('rejects a changed %s while checking a recovery', async key => {
  const f = await conflictingEdit();
  let resolve!: () => void;
  f.plans.mockReturnValueOnce(new Promise(done => { resolve = () => done(key === 'permission' ? f.reply : { ...f.reply, [key]: 'other' }); }));
  await f.click(openCopy);
  expect(f.leave()).toBe(false);
  expect(f.button('Prüfe Teamzugriff')?.matches(':disabled')).toBe(true);
  if (key === 'permission') f.api.teamWorkspace.mockResolvedValueOnce({ ...f.workspace, projects: [{ ...f.project, canManageTask: false }] });
  await act(async () => resolve());
  expect(f.host.querySelector('.wf-plan-editor')).toBeNull();
  expect(f.host.querySelector('[role=alert]')).toBeTruthy();
  expect(f.plans).toHaveBeenCalledTimes(1);
});

it('ignores a late rescue after the user switches projects', async () => {
  const f = await conflictingEdit();
  let resolve!: () => void;
  f.plans.mockReturnValueOnce(new Promise(done => { resolve = () => done(f.reply); }));
  await f.click(openCopy);
  const next = { ...scope, projectId: 'other' };
  f.api.teamWorkspace.mockResolvedValue({ ...f.workspace, projects: [f.project, { ...f.project, id: next.projectId }] });
  f.plans.mockResolvedValue({ ...f.reply, projectId: next.projectId });
  await f.render(next);
  await act(async () => resolve());
  expect(f.button('Vorlage erstellen')).toBeTruthy();
  expect(f.host.querySelector('.wf-plan-editor')).toBeNull();
  expect(f.host.textContent).not.toContain('Mein Seitenkopf');
  expect(f.plans.mock.calls.every(([call]) => call.operation.action === 'read')).toBe(true);
});

it('explains retained evidence requirements for an existing team edge before applying', async () => {
  const f = templates();
  Object.assign(f.board.cards[1]!, { runGate: { canStart: false, dependencies: [
    { prerequisiteCardId: 'first', source: 'manual', status: 'blocked', detail: 'Existing evidence needed' },
  ] } });
  await f.render();
  await f.click('Vorlage ansehen');
  await f.click('Karten zuordnen');
  await f.select('.wf-plan-binding select', 'first');
  await f.select('.wf-plan-binding + .wf-plan-binding select', 'next');
  expect(f.host.querySelector('.wf-plan-review')?.textContent).toContain('bisherigen Nachweis');
  await f.select('.wf-plan-binding select', '');
  expect(f.host.querySelector('.wf-plan-review')?.textContent).not.toContain('bisherigen Nachweis');
  expect(f.plans.mock.calls.every(([call]) => call.operation.action === 'read')).toBe(true);
});

it('previews shared assignments, freezes the request on lost reply and retries with the same mutation ID', async () => {
  const f = templates();
  await f.render();
  await f.click('Vorlage ansehen');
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
  await f.click('Vorlage ansehen');
  expect(f.host.querySelectorAll('.wf-plan-graph .wf-plan-node')).toHaveLength(2);
  expect(f.button('Vorlage erstellen')).toBeUndefined();
  expect(f.button('Aus einem Satz planen')).toBeUndefined();
  expect(f.button('Karten zuordnen')).toBeUndefined();
  expect(f.host.querySelector('.wf-plan-library')?.textContent).not.toContain('Bearbeiten');
  expect(f.button('Als neue Vorlage')).toBeUndefined();
  expect(f.host.querySelector('.wf-draft-wire, .wf-draft-links')).toBeNull();
  expect(f.plans.mock.calls.every(([request]) => request.operation.action === 'read')).toBe(true);
});

it('says when descriptions of a shared plan are left out for this member', async () => {
  const f = templates('admin'), note = 'Beschreibungen sehen hier nur Mitglieder, die Agenten starten dürfen.';
  await f.render();
  await f.click('Vorlage ansehen');
  expect(f.host.querySelector('.wf-plan-library')?.textContent).not.toContain(note);
  await f.click('Vorlagen');
  Object.assign(f.selected, { descriptionsWithheld: true });
  await f.click('Vorlage ansehen');
  expect(f.host.querySelector('.wf-plan-library [role="note"]')?.textContent).toContain(note);
  await f.click('Bearbeiten');
  expect(f.host.querySelector('.wf-plan-library [role="note"]')?.textContent).toContain('bleiben beim Speichern erhalten');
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

it('checks current plan occupancy after choosing a pair but leaves simple ordering available', async () => {
  const f = await choosePair();
  expect(f.button('Schritte planen')).toBeTruthy();
  f.api.teamBoard.mockResolvedValueOnce({ ...f.board, observedAt: '2026-03-04T10:01:00Z',
    cards: [{ ...f.board.cards[0], workflowBound: true }, f.board.cards[1]] });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(f.button('Schritte planen')).toBeUndefined();
  expect(f.host.textContent).toContain('gehört schon zu einem Ablauf');
  await f.click('Verbinden');
  expect(f.api.changeTeamRunOrder).toHaveBeenCalledTimes(1);
  expect(f.plans.mock.calls.every(([call]) => call.operation.action === 'read')).toBe(true);
});

it('shows occupied choices and blocks stale existing assignments even without a new card revision', async () => {
  const f = templates();
  Object.assign(f.board.cards[1]!, { workflowStep: { planId: 'earlier', step: 1 } });
  await f.render();
  await f.click('Vorlage ansehen');
  await f.click('Karten zuordnen');
  const field = () => f.host.querySelector<HTMLSelectElement>('.wf-plan-binding select')!;
  expect(field().querySelector<HTMLOptionElement>('option[value=next]')!.disabled).toBe(true);
  await f.select('.wf-plan-binding select', 'first');
  f.api.teamBoard.mockResolvedValueOnce({ ...f.board, observedAt: '2026-03-04T10:01:00Z',
    cards: [{ ...f.board.cards[0], workflowBound: true }, f.board.cards[1]] });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(field().value).toBe('first');
  expect(field().selectedOptions[0]!.textContent).toContain('Schon in einem Ablauf');
  expect(f.button('Karten und Ablauf übernehmen')!.disabled).toBe(true);
  await f.click('Karten und Ablauf übernehmen');
  expect(f.plans.mock.calls.every(([call]) => call.operation.action === 'read')).toBe(true);
  await f.select('.wf-plan-binding select', '');
  expect(f.button('Karten und Ablauf übernehmen')!.disabled).toBe(false);
});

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

it.each(['deleted', 'replaced'])('keeps the original pair draft separate when a replay returns a %s template', async change => {
  const f = await choosePair();
  await f.click('Schritte planen');
  f.plans.mockRejectedValueOnce(Error('lost response')).mockImplementationOnce(async ({ operation }) => ({
    ...scope, memberId: f.member.id, supportsConfirmedSteps: true,
    selected: change === 'deleted' ? null : { ...f.selected, revision: 2 },
    receipt: { mutationId: operation.mutationId, repeated: true },
  }));
  await f.click('Vorlage speichern und prüfen');
  const sent = f.plans.mock.calls.at(-1)![0];
  await act(async () => f.host.querySelector<HTMLButtonElement>('.wf-plan-library [role="alert"] button')!.click());
  expect(f.plans).toHaveBeenLastCalledWith(sent);
  expect(f.host.querySelector('.wf-plan-review')).toBeNull();
  expect(f.host.querySelector('.wf-plan-editor')).toBeTruthy();
  f.plans.mockClear().mockResolvedValueOnce({ ...scope, memberId: f.member.id, entries: [], selected: null, receipt: null,
    supportsConfirmedSteps: true });
  await f.click(openCopy);
  expect(f.plans.mock.calls).toEqual([[{ ...scope, operation: { action: 'read', select: null } }]]);
  expect(f.host.querySelector('.wf-link-identity')).toBeNull();
  expect(f.button('Vorlage speichern und prüfen')).toBeUndefined();
  await f.click('Vorlage speichern');
  const copy = f.plans.mock.calls.at(-1)![0].operation;
  expect(copy).toMatchObject({ previous: null, action: 'save', plan: { tasks: [
    { title: 'Preis festlegen', description: '' }, { title: 'Anzeige', description: '' },
  ] } });
  expect(copy.plan.tasks[0].id).not.toBe(sent.operation.plan.tasks[0].id);
  expect(copy.plan.tasks[1].after).toEqual([copy.plan.tasks[0].id]);
  expect(f.host.querySelector('.wf-plan-review')).toBeNull();
  expect(f.plans).toHaveBeenCalledTimes(2);
  expect(f.api.changeTeamRunOrder).not.toHaveBeenCalled();
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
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

it('copies only the displayed route of a stale shared run and never its cards, progress or hidden descriptions', async () => {
  const f = activeRoute('stale');
  await f.render();
  await f.click('Ablauf ansehen');
  await f.click('Als neue Vorlage');
  expect(f.host.querySelectorAll('.wf-plan-step')).toHaveLength(3);
  expect(f.host.querySelector<HTMLTextAreaElement>('.wf-plan-inspector > label textarea')!.value).toBe('');
  await f.click('Vorlage speichern');
  const saved = f.plans.mock.calls.at(-1)![0].operation;
  expect(saved).toMatchObject({ action: 'save', previous: null });
  expect(saved.plan.tasks[0]).toMatchObject({ title: 'Card', description: '' });
  expect(JSON.stringify(saved.plan)).not.toMatch(/Preis festlegen|Check|progress|cards|stepRevision|acceptedUnchanged|live/);
  expect(f.api.startWorkflow).not.toHaveBeenCalled();
  expect(f.api.startTeamFollow).not.toHaveBeenCalled();
});

it('withholds the copy action when a confirmed-step contract is unavailable', async () => {
  const f = activeRoute('legacy');
  await f.render();
  await f.click('Ablauf ansehen');
  expect(f.button('Als neue Vorlage')).toBeUndefined();
  expect(f.plans.mock.calls.every(([call]) => call.operation.action === 'read')).toBe(true);
});

it('never offers step three or a current-step marker after the card moved back on the board', async () => {
  const f = activeRoute('stale');
  await f.render();
  await f.click('Ablauf ansehen');
  const panel = f.host.querySelector('.wf-plan-inspector')!;
  expect(panel.textContent).toContain('Kartenstand geändert');
  expect(panel.textContent).toContain('Beim Zurücksetzen bleiben Karte und Dateien erhalten.');
  expect(panel.textContent).not.toContain('Gespräch → Team-Memory');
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
