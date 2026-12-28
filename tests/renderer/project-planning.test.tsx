// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PlanningCard, PlanningSuggestion, ProjectPlanningRequest, ProjectPlanningState } from '../../src/shared/project-planning';
import { planningLimitation, ProjectPlanningButton } from '../../src/renderer/components/ProjectPlanning';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { SharedIdeasView } from '../../src/renderer/components/SharedIdeasView';
import type { ProjectSnapshot } from '../../src/shared/types';
import { planningPreview } from '../../src/renderer/components/project-planning-preview';

const local = { projectId: 'private-project' };
const team = { ...local, team: { workspaceId: 'workspace', expectedMemberId: 'member' } };
const cards = ['Keyboard', 'Check tab order', 'Colour options', 'Device check'].map((title, i): PlanningCard => ({
  id: 'card' + i, title, column: i === 3 ? 'Review' : 'To do', columnId: i === 3 ? 'review' : 'todo',
  priority: 'none', after: i === 3 ? ['card1'] : [],
}));
const make = (n: number): PlanningSuggestion => ({
  id: cards[n]!.id, priority: 'none', after: [], phase: n === 3 ? '' : 'Accessibility', reason: n === 3 ? '' : 'Verify navigation.',
  role: 'test', reviewer: null, duplicateOf: null,
});
const initial: ProjectPlanningState = {
  status: 'idle', digest: 'first', cards, completed: 0, covered: 0, batches: 2, total: 4, excluded: { archived: 3, completed: 2, locked: 1 },
  canApply: true, canPlan: true, agents: [{ id: 'A', name: 'Planner', kind: 'codex', model: 'example-model' },
    { id: 'B', name: 'Second', kind: 'claude', model: null }], preferredAgentId: 'A', suggestions: [], unclassified: [],
};
const ideaColumns = [{ id: 'todo', name: 'To do' }, { id: 'triage', name: 'Triage' }];
const ideaScope = { ...local, source: 'ideas' } as const;
const running: ProjectPlanningState = { ...initial, status: 'running', jobId: 'job', jobAgentId: 'B', jobGoal: 'Release' };
const ready: ProjectPlanningState = { ...running, status: 'ready', completed: 3, covered: 4, unclassified: ['card3'],
  suggestions: [{ ...make(2), priority: 'high', after: ['card1'], agentName: 'Test agent', reviewer: 'qa',
    reviewerName: 'Reviewer', duplicateOf: 'card0' }, make(1), make(0), make(3)] };

let root: Root, state: ProjectPlanningState;
const applied = vi.fn();
const api = vi.fn(async (request: ProjectPlanningRequest): Promise<ProjectPlanningState> => {
  if (request.action === 'start') state = running;
  if (request.action === 'stop') state = { ...running, status: 'stopped' };
  if (request.action === 'discard') state = initial;
  if (request.action === 'apply') state = { ...initial, status: 'applied', applied: request.edits.length,
    ...(request.source === 'ideas' && { ideaColumns: state.ideaColumns }) };
  return state;
});
function get<T extends HTMLElement = HTMLElement>(selector: string) {
  const element = document.querySelector<T>(selector);
  if (!element) throw Error('Missing ' + selector);
  return element;
}
const click = (selector: string) => act(async () => get(selector).click());
function input(selector: string, value: string) {
  return act(async () => {
    const field = get<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
async function open(scope: typeof local | typeof team = local, language: 'de' | 'en' | 'fr' | 'ru' | 'zh-CN' = 'de') {
  await act(async () => root.render(<ProjectPlanningButton scope={scope} language={language} onApplied={applied} />));
  await click('.pp-open');
}
const tick = () => act(async () => { vi.advanceTimersByTime(1501); });
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(window, 'studio', { configurable: true, value: { projectPlanning: api } });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  state = initial;
  api.mockClear(); applied.mockClear();
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(window, 'studio');
  document.body.replaceChildren();
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

it('shows the verified device manager, actual model and effort without making a second profile choice', async () => {
  state = { ...initial, profile: { origin: 'device', agentId: 'A', model: 'selected-model', effort: 'high', key: 'revision' } };
  await open(team);
  expect(get('.pp-inspector').textContent).toContain('Team-Manager auf diesem Gerät');
  expect(get('.pp-inspector').textContent).toContain('Planner');
  expect(get('.pp-inspector').textContent).toContain('Codex · selected-model · Denkstufe High');
  expect(document.querySelector('.pp-field select')).toBeNull();
  expect(api).toHaveBeenCalledExactlyOnceWith({ ...team, action: 'read' });
  await click('.pp-dialog footer .primary-button');
  expect(api).toHaveBeenLastCalledWith({ ...team, action: 'start', agentId: 'A', profileKey: 'revision',
    digest: initial.digest, confirmed: true, goal: '', includeDescriptions: true });
});

it('creates a local Codex profile without closing the plan, assigning a manager or automatically starting', async () => {
  const prototype = HTMLDialogElement.prototype;
  const stubDialog = !prototype.showModal;
  if (stubDialog) {
    prototype.showModal = function () { this.open = true; };
    prototype.close = function () { this.open = false; };
  }
  try {
    state = { ...initial, agents: [], preferredAgentId: undefined };
    const saveAgent = vi.fn(async (profile: { name: string; kind: 'codex' | 'claude'; model: string | null }) => {
      const saved = { ...profile, id: 'new' };
      state = { ...state, agents: [saved] };
      return saved;
    });
    const saveDeviceManager = vi.fn();
    Object.assign(window.studio, { saveAgent, saveDeviceManager });
    await open(team);
    await input('.pp-field textarea', 'Anleitung gliedern');
    await click('.member-profile-add');
    await act(async () => { get('.member-profile-dialog').dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(document.querySelector('.member-profile-dialog')).toBeNull();
    expect(get('.pp-dialog[open]')).toBeTruthy();
    await click('.member-profile-add');
    await input('.member-profile-dialog input[name="name"]', 'Mein Planer');
    await click('.member-profile-dialog button[type="submit"]');
    expect(saveAgent).toHaveBeenCalledWith(expect.objectContaining({ name: 'Mein Planer', command: 'codex', kind: 'codex' }));
    expect(saveDeviceManager).not.toHaveBeenCalled();
    expect(get<HTMLTextAreaElement>('.pp-field textarea').value).toBe('Anleitung gliedern');
    expect(get('.pp-field select').textContent).toContain('Mein Planer');
    expect(get<HTMLSelectElement>('.pp-field select').value).toBe('');
    expect(api.mock.calls.map(([request]) => request.action)).toEqual(['read', 'read']);
    await click('.pp-dialog > header button');
  } finally {
    if (stubDialog) { Reflect.deleteProperty(prototype, 'showModal'); Reflect.deleteProperty(prototype, 'close'); }
  }
});

it('names the missing manager, where it was chosen and what applies instead', async () => {
  const off = { id: 'gone', name: 'Nora', kind: 'codex', command: 'codex', args: [], model: null, enabled: false };
  Object.assign(window.studio, { agents: vi.fn(async () => [off]), saveAgent: vi.fn(async (agent: object) => agent) });
  state = { ...initial, preferredAgentId: undefined, profileUnavailable: true, profileGap: { origin: 'device', agentId: 'gone' } };
  await open(team);
  const gap = () => get('.pp-inspector .manager-gap').textContent;
  expect(get('.pp-inspector').textContent).toContain('Team-Manager auf diesem Gerät');
  expect(gap()).toContain('Nora ist unter „Agenten“ ausgeschaltet. Schalte ihn ein oder wähle einen anderen. Von selbst springt keiner ein.');
  expect(get('.pp-inspector').textContent).not.toContain('Die bisherige Auswahl');
  expect(get<HTMLSelectElement>('.pp-field select').value).toBe('');
  const reads = api.mock.calls.filter(([request]) => request.action === 'read').length;
  await click('.pp-inspector .manager-gap button');
  expect(window.studio.saveAgent).toHaveBeenCalledExactlyOnceWith({ ...off, enabled: true });
  expect(api.mock.calls.filter(([request]) => request.action === 'read')).toHaveLength(reads + 1);
  expect(api.mock.calls.some(([request]) => request.action === 'start')).toBe(false);
});

it('does not ask for a choice while a remembered one applies, and speaks the language of the dialog', async () => {
  Object.assign(window.studio, { agents: vi.fn(async () => [
    { id: 'gone', name: 'Kim', kind: 'gemini', command: 'gemini', args: [], model: null, enabled: true }]) });
  state = { ...initial, profileUnavailable: true, profileGap: { origin: 'workflow', agentId: 'gone' },
    profile: { origin: 'saved', agentId: 'A', model: null, effort: 'low', key: 'key' } };
  await open(local, 'fr');
  const text = get('.pp-inspector .manager-gap').textContent;
  expect(text).toBe('Kim (Gemini CLI) ne peut pas encore s’en charger ici. Pour l’instant, seuls Codex CLI et Claude Code conviennent.');
  expect(get('.pp-inspector').textContent).toContain('Planner');
});

it('never selects a lone replacement silently and saves it only with separate consent on start', async () => {
  state = { ...initial, agents: initial.agents.slice(0, 1), preferredAgentId: undefined, profileUnavailable: true };
  await open(team);
  expect(get('.pp-inspector').textContent).toContain('Codex CLI');
  expect(get<HTMLSelectElement>('.pp-field select').value).toBe('');
  expect(get<HTMLButtonElement>('.pp-dialog footer .primary-button').disabled).toBe(true);
  await input('.pp-field select', 'A');
  const remember = [...document.querySelectorAll<HTMLLabelElement>('.pp-choice')]
    .find(label => label.textContent?.includes('Board und Ideen'))!.querySelector('input')!;
  expect(remember.checked).toBe(false);
  await act(async () => remember.click());
  expect(api).toHaveBeenCalledTimes(1);
  await click('.pp-dialog footer .primary-button');
  expect(api).toHaveBeenLastCalledWith({ ...team, action: 'start', agentId: 'A', rememberProfile: true,
    digest: initial.digest, confirmed: true, goal: '', includeDescriptions: true });
});

it('uses an editable chat request only after confirmation and leaves the board unchanged through preview edits', async () => {
  const goal = 'Sortiere unser Spiel und trenne die Erklärungen';
  await act(async () => root.render(<ProjectPlanningButton scope={team} chatGoal={goal} />));
  await click('.pp-open');
  expect(api).toHaveBeenCalledExactlyOnceWith({ ...team, action: 'read' });
  expect(get<HTMLTextAreaElement>('.pp-field textarea').value).toBe(goal);
  const revised = goal + ' von den Aufgaben.';
  await input('.pp-field textarea', revised);
  await click('.pp-dialog footer .primary-button');
  expect(api).toHaveBeenLastCalledWith({ ...team, action: 'start', agentId: 'A', goal: revised,
    confirmed: true, digest: initial.digest, includeDescriptions: true });
  state = { ...ready, jobGoal: revised };
  await tick();
  expect(api).toHaveBeenLastCalledWith({ ...team, action: 'status', jobId: 'job' });
  await input('.pp-inspector select', 'urgent');
  await click('.pp-dialog footer .primary-button');
  expect(get('.pp-confirm').textContent).toContain('Dringend');
  expect(api.mock.calls.map(([request]) => request.action)).toEqual(['read', 'start', 'status']);
});

it('protects an earlier plan and never silently truncates a long chat goal', async () => {
  state = ready;
  const goal = 'Sortiere die Aufgaben für unser Spiel. '.repeat(32);
  await act(async () => root.render(<ProjectPlanningButton scope={team} chatGoal={goal} />));
  await click('.pp-open');
  expect(get('.pp-dialog').textContent).toContain('anderer Plan offen');
  expect(document.querySelector('.pp-inspector')).toBeNull();
  const consent = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  await click('.pp-dialog footer .text-button');
  expect(api).toHaveBeenCalledTimes(1);
  await click('.pp-dialog footer .text-button');
  expect(consent).toHaveBeenCalledTimes(2);
  expect(api).toHaveBeenLastCalledWith({ ...team, action: 'discard', jobId: 'job' });
  expect(get<HTMLTextAreaElement>('.pp-field textarea').value).toBe(goal);
  expect(get('[role="alert"]').textContent).toContain('1.000');
  expect(get<HTMLButtonElement>('.pp-dialog footer .primary-button').disabled).toBe(true);
  await input('.pp-field textarea', 'Erklärungen getrennt planen');
  expect(get<HTMLButtonElement>('.pp-dialog footer .primary-button').disabled).toBe(false);
  expect(api).toHaveBeenCalledTimes(2);
});

it('previews the complete source, profile, exclusions and call limit before authorizing a team request', async () => {
  await open(team);
  expect(api).toHaveBeenCalledExactlyOnceWith({ ...team, action: 'read' });
  expect(get('.pp-dialog').textContent).toContain('Maximale Aufrufe · 4');
  expect(get('.pp-budget').textContent).toContain('Kartenabschnitte · 2 / Abgleiche · 1 / Wiederholung, falls ein Aufruf misslingt · 1');
  expect(get('.pp-inspector').textContent).toContain('Archiviert · 3');
  expect(get('.pp-scroll').textContent).toContain('Bestehende Vorgänger · #2');
  expect(get('.pp-scroll').textContent).not.toContain('card1');
  expect(get<HTMLSelectElement>('.pp-field select').value).toBe('A');
  await input('.pp-field select', 'B');
  await input('.pp-field textarea', ' Release ');
  await input('.pp-search input', 'Keyboard');
  expect(document.querySelectorAll('.pp-row')).toHaveLength(1);
  expect(api).toHaveBeenCalledTimes(1);
  await click('footer .primary-button');
  expect(api).toHaveBeenLastCalledWith({ ...team, action: 'start', digest: 'first', goal: 'Release', confirmed: true, includeDescriptions: true, agentId: 'B' });
  state = { ...running, completed: 1, covered: 2, sorted: 1 };
  await tick();
  expect(api).toHaveBeenLastCalledWith({ ...team, action: 'status', jobId: 'job' });
  expect(get('.pp-inspector').textContent).toContain('Bearbeitete Karten · 2 / 4');
  expect(get('.pp-counts').textContent).toContain('Kartenabschnitte · 1 / 2');
  state = { ...running, completed: 2, covered: 4, sorted: 2 };
  await tick();
  expect(get('.pp-counts').textContent).toContain('Abgleiche · 0 / 1');
  await click('footer .primary-button');
  expect(document.querySelector('.pp-dialog')).toBeNull();
  state = ready;
  await click('.pp-open');
  expect(api).toHaveBeenLastCalledWith({ ...team, action: 'read' });
  expect(get('.pp-edit').textContent).toContain('Accessibility');
  expect(get('.pp-edit').textContent).toContain('Ohne KI-Zuordnung');
  expect(document.querySelectorAll('.pp-row input:checked')).toHaveLength(0);
});

it('distinguishes proposals, review and read-only access without fetching any restricted cards', async () => {
  const rights = { canManageTask: true, canProposePlan: true, canAcceptPlan: true, canStartAgent: true };
  for (const [limitation, text] of [
    [planningLimitation(false, rights), 'Planänderung vorzuschlagen'],
    [planningLimitation(false, { ...rights, canProposePlan: false }), 'Änderungsvorschläge fehlen'],
    [planningLimitation(true, { ...rights, canStartAgent: false }), 'einzelner Karten freigeben'],
  ] as const) {
    await act(async () => root.render(<ProjectPlanningButton scope={team} language="de" limitation={limitation} />));
    await click('.pp-open');
    expect(get('.pp-center').textContent).toContain(text);
    expect(document.querySelector('.pp-field')).toBeNull();
    await click('footer .primary-button');
  }
  expect(api).not.toHaveBeenCalled();
  await act(async () => root.render(<ProjectPlanningButton scope={team} language="de" limitation={planningLimitation(true, rights)} />));
  await click('.pp-open');
  expect(api).toHaveBeenCalledExactlyOnceWith({ ...team, action: 'read' });
  await act(async () => root.render(<ProjectPlanningButton scope={team} language="de" limitation="proposal" />));
  expect(document.querySelector('.pp-dialog')).toBeNull();
});

it('says what the button does before anything is asked, under one name everywhere', async () => {
  const what = 'Du prüfst den Vorschlag, vorher ändert sich nichts.';
  await act(async () => root.render(<ProjectPlanningButton scope={local} language="de" boardMenu />));
  expect(get('.pp-open').textContent).toBe('Board ordnen');
  expect(get('.pp-open').title).toContain(what);
  await open();
  expect(get('.pp-open').textContent).toBe('Board ordnen');
  expect(get('.pp-dialog h2').textContent).toBe('Board ordnen');
  expect(get('.pp-what').textContent).toContain(what);
  // Privacy and cost stay one click away.
  expect(get<HTMLDetailsElement>('details.pp-advice').open).toBe(false);
  state = running;
  await click('footer .primary-button');
  expect(document.querySelector('.pp-what')).toBeNull();
});

it('can stop while a poll is outstanding and ignores the late reply', async () => {
  state = running;
  await open();
  const delayed = Promise.withResolvers<ProjectPlanningState>();
  api.mockImplementationOnce(() => delayed.promise);
  await tick();
  await click('footer .secondary-button');
  expect(api).toHaveBeenLastCalledWith({ ...local, action: 'stop', jobId: 'job' });
  await act(async () => delayed.resolve(ready));
  expect(get('.pp-dialog').textContent).toContain('Planung gestoppt');
  await click('footer .secondary-button');
  expect(api).toHaveBeenLastCalledWith({ ...local, action: 'discard', jobId: 'job' });
  expect(get('.pp-dialog textarea')).toBeTruthy();
});

it('leaves the running job reachable if status fails and allows closing', async () => {
  state = running;
  await open();
  api.mockRejectedValueOnce(new Error('private service detail'));
  await tick();
  expect(get('[role="alert"]').textContent).not.toContain('private service detail');
  await click('.pp-dialog header button');
  expect(document.querySelector('.pp-dialog')).toBeNull();
  await click('.pp-open');
  expect(get('.pp-inspector progress')).toBeTruthy();
});

it('reviews selected positions only and excludes unchanged cards and advisory data from the confirmed edits', async () => {
  state = ready;
  await open(team);
  expect(get('.pp-inspector').textContent).toContain('Test agent');
  expect(get('.pp-inspector').textContent).toContain('Funktion · Reviewer');
  expect(get('.pp-inspector').textContent).toContain('Keyboard');
  await click('.pp-actions label:first-child input');
  await input('.pp-inspector select', 'urgent');
  await click('.pp-links input');
  await click('footer .primary-button');
  expect(api).toHaveBeenCalledTimes(1);
  expect(document.querySelectorAll('.pp-confirm [data-unchanged]')).toHaveLength(2);
  expect(get('.pp-confirm').textContent).toContain('3 → 1');
  expect(get('.pp-confirm').textContent).toContain('Keine → Dringend');
  await click('footer .primary-button');
  expect(api).toHaveBeenLastCalledWith({ ...team, action: 'apply', jobId: 'job', confirmed: true, digest: 'first',
    reorder: true, edits: [{ id: 'card2', priority: 'urgent', after: [] }, { id: 'card0', priority: 'none', after: [] }] });
  expect(applied).toHaveBeenCalledOnce();
  expect(get('.pp-dialog').textContent).toContain('Board aktualisiert');
});

it('filters and edits a single card without adding its unselected prerequisite to the change list', async () => {
  state = ready;
  await open();
  await input('.pp-tools select', 'similarOnly');
  expect(document.querySelectorAll('.pp-card')).toHaveLength(1);
  await input('.pp-inspector select', 'none');
  await click('.pp-links input');
  expect(get('.pp-inspector').textContent).toContain('Bleibt unverändert');
  expect(get<HTMLButtonElement>('footer .primary-button').disabled).toBe(true);
  await click('.pp-links input');
  await click('footer .primary-button');
  expect(get('.pp-confirm').textContent).toContain('Check tab order');
  await click('footer .primary-button');
  expect(api).toHaveBeenLastCalledWith({ ...local, action: 'apply', jobId: 'job', confirmed: true, digest: 'first',
    reorder: false, edits: [{ id: 'card2', priority: 'none', after: ['card1'] }] });
});

it('permits manual ordering and opting out, while rejecting a stale apply without clearing the selection', async () => {
  state = ready;
  await open();
  await click('.pp-actions label:first-child input');
  await click('.pp-order button:last-child');
  expect(get('.pp-card').textContent).toContain('Check tab order');
  await click('.pp-actions label:last-child input');
  await click('footer .primary-button');
  expect(get('.pp-confirm').textContent).toContain('Positionen · 0');
  api.mockRejectedValueOnce(new Error('stale'));
  await click('footer .primary-button');
  expect(applied).not.toHaveBeenCalled();
  expect(get('[role="alert"]').textContent).toContain('Übernahme fehlgeschlagen');
  await click('footer .secondary-button');
  expect(document.querySelectorAll('.pp-row input:checked')).toHaveLength(4);
  state = { ...running, status: 'stale' };
  await click('.pp-message button');
  expect(get('.pp-center').textContent).toContain('Das Board hat sich geändert');
});

it('keeps large inventories searchable beyond their first page and requires an eligible profile', async () => {
  state = { ...initial, agents: [], preferredAgentId: undefined, cards: Array.from({ length: 5000 }, (_, i) =>
    ({ ...cards[0]!, id: 'n' + i, title: 'Source ' + i })) };
  await open(local, 'en');
  expect(document.querySelectorAll('.pp-row')).toHaveLength(40);
  await input('.pp-search input', 'Source 4999');
  expect(get('.pp-scroll').textContent).toContain('#5000');
  expect(get<HTMLButtonElement>('footer .primary-button').disabled).toBe(true);
  expect(api).toHaveBeenCalledTimes(1);
});

it('keeps focus on the same proposal when a manual move crosses a page boundary', async () => {
  const source = Array.from({ length: 41 }, (_, i) => ({ ...cards[0]!, id: 'n' + i, title: 'Source ' + i }));
  state = { ...ready, cards: source, unclassified: [], suggestions: source.map(c => ({ ...make(0), id: c.id })) };
  await open();
  await click('.pp-actions label:first-child input');
  await click('.pp-scroll > :last-child .pp-card');
  await click('.pp-order button:last-child');
  expect(get('.pp-inspector h3').textContent).toBe('Source 39');
  expect(get('.pp-pages').textContent).toContain('2 / 2');
  expect(get('.pp-order').textContent).toContain('40 → 41');
  await click('.pp-order button:first-child');
  expect(get('.pp-pages').textContent).toContain('1 / 2');
  expect(get('.pp-inspector h3').textContent).toBe('Source 39');
});

it('selects only the first tasks and requires reclassification and an explicit choice for a concept', async () => {
  const suggestions: PlanningSuggestion[] = [
    { ...make(0), kind: 'task', timing: 'now' },
    { ...make(1), kind: 'concept', timing: 'later' },
    { ...make(2), kind: 'task', timing: 'later' },
    { ...make(3), kind: 'task', timing: 'now', duplicateOf: cards[0]!.id },
  ];
  state = { ...ready, suggestions, ideaColumns, unclassified: [] };
  await open(ideaScope);
  expect(get('.pp-actions').textContent).toContain('Erste Aufgaben auswählen (1)');
  await click('.pp-actions input');
  expect(document.querySelectorAll('.pp-select input:checked')).toHaveLength(1);
  await input('.pp-tools select', 'concept');
  expect(get<HTMLButtonElement>('.pp-select input').disabled).toBe(true);
  expect(get('.pp-inspector').textContent).toContain('Nur Aufgaben');
  await input('.pp-kind', 'task');
  await input('.pp-tools select', '');
  expect(document.querySelectorAll('.pp-select input:checked')).toHaveLength(1);
  await click('.pp-scroll > :nth-child(2) .pp-select input');
  await click('.pp-dialog > footer .primary-button');
  expect(get('.pp-summary').textContent).toContain('nur im Entwurf');
  expect(document.querySelectorAll('.pp-confirm .pp-row')).toHaveLength(2);
  expect(api).toHaveBeenCalledTimes(1);
  await click('.pp-dialog > footer .primary-button');
  expect(api.mock.calls[1]![0]).toMatchObject({ action:'apply', confirmed:true, edits:[{id:'card0'}, {id:'card1'}],
    choices:[{id:'card0',kind:'task'}, {id:'card1',kind:'task'}, {id:'card2',timing:'later'}, {id:'card3',timing:'now'}] });
});

it('takes a chosen concept to the board as a reference and opens the first real task afterwards', async () => {
  const opened = vi.fn();
  const suggestions: PlanningSuggestion[] = [
    { ...make(1), kind: 'concept', timing: 'later', priority: 'high' },
    { ...make(0), kind: 'task', timing: 'now', after: ['card1'] },
    { ...make(2), kind: 'reference', timing: 'later' },
    { ...make(3), kind: 'mixed', timing: 'later' },
  ];
  state = { ...ready, cardReferences: true, placement: true, suggestions, ideaColumns, unclassified: [] };
  await act(async () => root.render(<ProjectPlanningButton scope={ideaScope} language="de" onApplied={applied} onOpenCard={opened} />));
  await click('.pp-open');
  // The usual first step still offers tasks only, and nothing is chosen in advance.
  expect(get('.pp-tools select').textContent).toContain('Zu prüfen (3)');
  expect(chosen()).toEqual([]);
  await click('.pp-actions input');
  expect(document.querySelectorAll('.pp-select input:checked')).toHaveLength(1);
  await input('.pp-tools select', 'mixed');
  expect(get<HTMLButtonElement>('.pp-select input').disabled).toBe(true);
  expect(get('.pp-inspector').textContent).toContain('Lege zuerst den Typ fest');
  await input('.pp-tools select', 'concept');
  expect(get('.pp-inspector').textContent).toContain('Kommt als Referenz ins Board');
  expect(get('.pp-inspector').textContent).not.toContain('Priorität');
  expect(get('.pp-actions').textContent).toContain('Alle Treffer (1)');
  await click('.pp-actions input');
  await input('.pp-tools select', '');
  expect(document.querySelectorAll('.pp-select input:checked')).toHaveLength(2);
  await click('.pp-dialog > footer .primary-button');
  expect(get('.pp-summary').textContent).toContain('Referenz · 1');
  expect([...document.querySelectorAll('.pp-confirm .pp-diff')].map(row => row.textContent)).toEqual([
    'Als Referenz', expect.stringContaining('nicht als Aufgabe ausgewählt')]);
  api.mockResolvedValueOnce({ ...initial, digest: 'second', ideaColumns, status: 'applied', created: 2, applied: 2, cardIds: ['info', 'work'] });
  await click('.pp-dialog > footer .primary-button');
  expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'apply', edits: [
    { id: 'card1', priority: 'none', after: [], reference: true }, { id: 'card0', priority: 'none', after: [] }] }));
  await click('.pp-receipt button');
  expect(opened).toHaveBeenCalledExactlyOnceWith('work');
});

const boardPlan = (): ProjectPlanningState => {
  const extra = ['Coin rules', 'Checked rules', 'Old note', 'Harbour note'].map((title, i): PlanningCard => ({
    id: 'more' + i, title, column: 'To do', columnId: 'todo', priority: 'low', after: [] }));
  const row = (id: string, kind: PlanningSuggestion['kind'], more: Partial<PlanningSuggestion> = {}): PlanningSuggestion =>
    ({ ...make(0), id, kind, timing: 'later', ...more });
  return { ...ready, cardReferences: true, unclassified: [], cards: [...cards, ...extra], suggestions: [
    row('card1', 'task', { priority: 'high' }), row('more0', 'concept', { priority: 'high' }), row('card0', 'task', { timing: 'now' }),
    row('card2', 'mixed'), row('card3', 'task', { duplicateOf: 'card0' }), row('more1', 'concept', { protected: 'reviewed' }),
    row('more2', 'reference', { incomplete: true }), row('more3', 'concept', { waiting: [{ id: 'card2', title: 'Colour options' }] }),
  ] };
};
const chosen = () => [...document.querySelectorAll<HTMLInputElement>('.pp-select input:checked')].map(box => box.getAttribute('aria-label')!.split(' · ')[1]);

it('covers all clear tasks and explanations of an existing board with one confirmation', async () => {
  state = boardPlan();
  await open();
  // Duplicates, mixed, shortened or protected cards and explanations that block a task need a look first.
  expect(chosen()).toEqual(['Check tab order', 'Coin rules', 'Keyboard']);
  expect(get('.pp-actions').textContent).toContain('Alle eindeutigen (3)');
  expect(get('.pp-tools select').textContent).toContain('Zu prüfen (5)');
  await click('.pp-dialog > footer .primary-button');
  expect(get('.pp-summary').textContent).toContain('Referenz · 1');
  expect(get('.pp-summary').textContent).toContain('Aufgaben bleiben startbar');
  const diffs = [...document.querySelectorAll('.pp-confirm .pp-row')].map(row => row.textContent);
  expect(diffs[1]).toBe('Coin rulesTo doAls Referenz');
  api.mockResolvedValueOnce({ ...initial, status: 'applied', applied: 3 });
  await click('.pp-dialog > footer .primary-button');
  expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'apply', confirmed: true, reorder: true, edits: [
    { id: 'card1', priority: 'high', after: [] }, { id: 'more0', priority: 'low', after: [], reference: true }, { id: 'card0', priority: 'none', after: [] }] }));
  expect(api.mock.calls.at(-1)![0]).toMatchObject({ choices: expect.arrayContaining([expect.objectContaining({ id: 'more0', kind: 'concept' })]) });
  expect(get('.pp-center').textContent).toContain('Referenz · 1');
  expect(get('.pp-center').textContent).toContain('wieder zu Aufgaben machen');
});

it('names the reason for a protected card and the tasks that an explanation would block', async () => {
  state = boardPlan();
  await open();
  await input('.pp-tools select', 'concept');
  // Choosing every match never includes a protected card.
  expect(get('.pp-actions').textContent).toContain('Alle Treffer (2)');
  await click('.pp-scroll > :nth-child(2) .pp-card');
  expect(get('.pp-row[data-current]').textContent).toContain('Bleibt Aufgabe');
  expect(get<HTMLInputElement>('.pp-row[data-current] input').disabled).toBe(true);
  expect(get('.pp-inspector').textContent).toContain('Bereits geprüft oder freigegeben');
  await click('.pp-scroll > :nth-child(3) .pp-card');
  expect(get('.pp-inspector').textContent).toContain('Darauf warten: Colour options');
  await click('.pp-row[data-current] .pp-select input');
  await click('.pp-dialog > footer .primary-button');
  expect(get('.pp-confirm').textContent).toContain('Darauf warten: Colour options');
});

it('corrects a single card from task to information and back, and keeps its place', async () => {
  state = boardPlan();
  await open();
  await input('.pp-tools input', 'Colour');
  expect(get('.pp-inspector').textContent).toContain('Lege zuerst den Typ fest');
  await input('.pp-kind', 'reference');
  // The person has just decided this card, so it belongs to the confirmation.
  expect(chosen()).toEqual(['Colour options']);
  expect(get('.pp-inspector').textContent).toContain('Karte und Text bleiben gleich');
  expect(document.querySelector('.pp-order')).toBeNull();
  await input('.pp-kind', 'mixed');
  expect(chosen()).toEqual([]);
  await input('.pp-kind', 'task');
  expect(chosen()).toEqual(['Colour options']);
  expect(document.querySelector('.pp-order')).toBeTruthy();
});

it('warns only about waiting cards that stay tasks, and swaps tasks past an explanation', async () => {
  const plan = boardPlan();
  state = { ...plan, suggestions: plan.suggestions.map(item => item.id === 'more3' ? { ...item, waiting: [{ id: 'more0', title: 'Coin rules' }] } : item) };
  await open();
  expect(chosen()).toEqual(['Check tab order', 'Coin rules', 'Keyboard', 'Harbour note']);
  expect(document.querySelector('.pp-scroll .pp-skipped')).toBeNull();
  expect(get('.pp-order').textContent).toContain('2 → 1');
  await click('.pp-order button:last-child');
  expect(get('.pp-inspector h3').textContent).toBe('Check tab order');
  expect(get('.pp-order b').textContent).toBe('Reihenfolge · 2');
});

it('keeps explanations out of the selection when the team server cannot store them', async () => {
  state = { ...boardPlan(), cardReferences: undefined };
  await open(team);
  expect(chosen()).toEqual(['Check tab order', 'Keyboard']);
  await input('.pp-tools select', 'concept');
  expect(get('.pp-inspector').textContent).toContain('Nur Aufgaben lassen sich übernehmen');
  expect(get<HTMLInputElement>('.pp-actions input').disabled).toBe(true);
});

it('moves only tasks between the chosen places of a column', () => {
  const draft = [{ ...make(2), priority: 'high' as const }, { ...make(1), reference: true as const, after: ['card0'] }, { ...make(0), after: ['card1'] }];
  const view = planningPreview(cards, draft, new Set(['card0', 'card1', 'card2']), true);
  expect(view.rows.map(row => [row.card.id, row.from, row.to])).toEqual([['card2', 3, 1], ['card1', 2, 2], ['card0', 1, 3]]);
  expect(view).toMatchObject({ moved: 2, priorities: 1, links: 0, skipped: 1, references: 1 });
  expect(view.edits).toEqual([{ id: 'card2', priority: 'high', after: [] }, { id: 'card1', priority: 'none', after: [], reference: true },
    { id: 'card0', priority: 'none', after: [] }]);
});

const boardColumns = [{ id: 'todo', name: 'To do' }, { id: 'bugs', name: 'Bugs' }, { id: 'review', name: 'Review' }];
/** Two moves, one new area, one area that the card already has, and a card in a column that stays closed. */
const sortedPlan = (): ProjectPlanningState => ({ ...ready, cardReferences: true, areas: true, boardColumns, unclassified: [],
  cards: [...cards.map((card, i) => i === 1 ? { ...card, area: 'Input' } : card), { ...cards[0]!, id: 'auto', title: 'Automatic', column: 'Agent', columnId: 'agent' }],
  suggestions: [{ ...make(0), kind: 'task', timing: 'now', columnId: 'bugs', area: 'Input' }, { ...make(1), kind: 'task', timing: 'later', area: 'Input' },
    { ...make(2), kind: 'concept', timing: 'later', columnId: 'bugs', area: 'Look' }, { ...make(3), kind: 'task', timing: 'later' },
    { ...make(0), id: 'auto', kind: 'task', timing: 'later' }] });

it('shows a proposed column and area before confirming, and sends only what changes', async () => {
  state = sortedPlan();
  await open();
  // The order of work stays the heading. The area is a property of the card.
  expect([...document.querySelectorAll('.pp-scroll h3')].map(row => row.textContent)).toEqual(['Accessibility', 'Ohne KI-Zuordnung', 'Accessibility']);
  expect(get('.pp-scroll .pp-title small').textContent).toContain('To do → Bugs');
  expect(get<HTMLSelectElement>('.pp-column').value).toBe('bugs');
  expect([...get('.pp-column').children].map(option => option.textContent)).toEqual(['To do · Bisher', 'Bugs', 'Review']);
  expect(get('.pp-inspector').textContent).toContain('Verschobene Karten kommen ans Ende der neuen Spalte');
  expect(document.querySelector('.pp-order')).toBeNull();
  expect(get<HTMLInputElement>('.pp-area').value).toBe('Input');
  await click('.pp-dialog > footer .primary-button');
  const summary = get('.pp-summary').textContent;
  expect(summary).toContain('Spaltenwechsel · 2');
  expect(summary).toContain('Planungsbereich · 2');
  expect(summary).toContain('Spalte und Planungsbereich werden auf der Karte gespeichert');
  const diffs = [...document.querySelectorAll('.pp-confirm .pp-diff')].map(row => row.textContent);
  expect(diffs.slice(0, 3)).toEqual(['Spalte · To do → BugsPlanungsbereich · Input', 'Bleibt unverändert', 'Als ReferenzSpalte · To do → BugsPlanungsbereich · Look']);
  await click('.pp-dialog > footer .primary-button');
  const request = api.mock.calls.at(-1)![0];
  expect(request).toMatchObject({ action: 'apply', edits: [{ id: 'card0', priority: 'none', after: [], area: 'Input', columnId: 'bugs' },
    { id: 'card2', priority: 'none', after: [], area: 'Look', columnId: 'bugs', reference: true }] });
  expect(JSON.stringify((request as { choices: unknown }).choices)).not.toContain('area');
});

it('lets people correct the column and area of one card or leave out all of them', async () => {
  state = sortedPlan();
  await open();
  await input('.pp-column', 'todo');
  expect(get('.pp-scroll .pp-title small').textContent).not.toContain('→');
  expect(get('.pp-order')).toBeTruthy();
  await input('.pp-column', 'review');
  await click('.pp-scroll > :nth-child(2) .pp-card');
  await input('.pp-area', 'Keys');
  await act(async () => get('.pp-area').dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  await click('.pp-dialog > footer .primary-button');
  expect(get('.pp-confirm').textContent).toContain('Spalte · To do → Review');
  expect(get('.pp-confirm').textContent).toContain('Planungsbereich · Input → Keys');
  await click('.pp-dialog > footer .secondary-button');
  // One click keeps every card in its column or every area as it is.
  expect(get('.pp-actions').textContent).toContain('Spaltenwechsel (2)');
  expect(get('.pp-actions').textContent).toContain('Planungsbereich (3)');
  await click('.pp-take-columns');
  await click('.pp-take-areas');
  await click('.pp-dialog > footer .primary-button');
  expect(get('.pp-summary').textContent).not.toMatch(/Spaltenwechsel|Planungsbereich ·/);
  await click('.pp-dialog > footer .primary-button');
  expect(JSON.stringify((api.mock.calls.at(-1)![0] as { edits: unknown }).edits)).not.toMatch(/columnId|area/);
});

it('brings all proposed areas back, finds cards by area and never empties a saved one', async () => {
  state = sortedPlan();
  await open();
  await click('.pp-take-areas');
  expect(get('.pp-actions').textContent).toContain('Planungsbereich (0)');
  expect(get<HTMLInputElement>('.pp-area').value).toBe('');
  await click('.pp-take-areas');
  expect(get<HTMLInputElement>('.pp-area').value).toBe('Input');
  await input('.pp-search input', 'look');
  expect([...document.querySelectorAll('.pp-scroll .pp-card')].map(row => row.textContent)).toEqual([expect.stringContaining('Colour options')]);
  await input('.pp-search input', 'tab order');
  await input('.pp-area', ' ');
  await act(async () => get('.pp-area').dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(get<HTMLInputElement>('.pp-area').value).toBe('Input');
  expect(get('.pp-actions').textContent).toContain('Planungsbereich (2)');
});

it('keeps a card in a column that starts agents, and offers neither columns nor areas on an older team server', async () => {
  state = sortedPlan();
  await open();
  await click('.pp-scroll > :nth-child(5) .pp-card');
  expect(document.querySelector('.pp-column')).toBeNull();
  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const plan = sortedPlan();
  state = { ...plan, areas: undefined, boardColumns: undefined, suggestions: plan.suggestions.map(({ columnId: _c, area: _a, ...rest }) => rest) };
  await open(team);
  expect(document.querySelector('.pp-column, .pp-area, .pp-take-columns, .pp-take-areas')).toBeNull();
});

/** A normal board without topic columns. Only what the text of a card states leads to another column. */
const statedPlan = (): ProjectPlanningState => ({ ...sortedPlan(), boardColumns: [{ id: 'todo', name: 'To do' }, { id: 'test', name: 'Testing' }, { id: 'done', name: 'Done' }],
  cards: cards.map(card => ({ ...card, column: 'To do', columnId: 'todo' })),
  suggestions: [{ ...make(0), kind: 'task', timing: 'later', columnId: 'test', passage: 'Wird gerade geprüft.' }, { ...make(1), kind: 'task', timing: 'later', columnId: 'done', passage: 'Ist fertig.' },
    { ...make(2), kind: 'unclear', timing: 'later', priority: 'high', columnId: 'test', passage: 'Der Test läuft noch.' }, { ...make(3), kind: 'unclear', timing: 'later' }] });

it('shows the passage behind a proposed state in the list, the card and the confirmation', async () => {
  state = statedPlan();
  await open();
  expect([...document.querySelectorAll('.pp-scroll .pp-evidence')].map(row => row.textContent)).toEqual(['Wird gerade geprüft.', 'Ist fertig.', 'Der Test läuft noch.']);
  expect(get('.pp-inspector .pp-evidence').textContent).toBe('Wird gerade geprüft.');
  expect(get('.pp-inspector').textContent).toContain('Kein Agentenlauf und keine Prüfung');
  // Another column is the decision of the person. The passage says nothing about it.
  await input('.pp-column', 'done');
  expect(document.querySelector('.pp-inspector .pp-evidence')).toBeNull();
  await input('.pp-column', 'test');
  expect(get('.pp-inspector .pp-evidence').textContent).toBe('Wird gerade geprüft.');
  await click('.pp-take-columns');
  expect(document.querySelector('.pp-evidence')).toBeNull();
  await click('.pp-take-columns');
  await click('.pp-dialog > footer .primary-button');
  expect([...document.querySelectorAll('.pp-confirm .pp-diff')].map(row => row.textContent)).toEqual(['Spalte · To do → TestingWird gerade geprüft.']);
  expect(get('.pp-summary').textContent).toContain('Kein Agentenlauf und keine Prüfung');
  await click('.pp-dialog > footer .primary-button');
  expect(api.mock.calls.at(-1)![0]).toMatchObject({ edits: [{ id: 'card0', columnId: 'test', passage: 'Wird gerade geprüft.' }] });
});

it('never preselects finished work, and says that a person has to check it', async () => {
  state = statedPlan();
  await open();
  const chosen = () => [...document.querySelectorAll<HTMLInputElement>('.pp-scroll .pp-select input')].map(box => box.checked);
  expect(chosen()).toEqual([true, false, false, false]);
  await click('.pp-actions input');
  await click('.pp-actions input');
  expect(chosen()).toEqual([true, false, false, false]);
  await click('.pp-scroll > :nth-child(2) .pp-card');
  expect(get('.pp-inspector').textContent).toContain('„Done“ wird nie vorausgewählt');
  // Setting the type again is no decision about finished work either.
  await input('.pp-kind', 'unclear');
  await input('.pp-kind', 'task');
  expect(chosen()).toEqual([true, false, false, false]);
  await input('.pp-tools select', 'toReview');
  expect([...document.querySelectorAll('.pp-scroll .pp-title')].map(row => row.textContent)).toEqual([expect.stringContaining('Done'), expect.stringContaining('Testing'), expect.anything()]);
  await input('.pp-tools select', 'columnMoves');
  expect(document.querySelectorAll('.pp-scroll .pp-row')).toHaveLength(3);
  await click('.pp-scroll > :nth-child(2) .pp-select input');
  await click('.pp-dialog > footer .primary-button');
  await click('.pp-dialog > footer .primary-button');
  expect(api.mock.calls.at(-1)![0]).toMatchObject({ edits: [{ id: 'card0' }, { id: 'card1', columnId: 'done', passage: 'Ist fertig.' }] });
});

it('moves an unclear card without deciding its type, and changes nothing else on it', async () => {
  state = statedPlan();
  await open();
  await click('.pp-scroll > :nth-child(3) .pp-card');
  expect(get('.pp-inspector').textContent).toContain('Nur Spalte und Bereich werden übernommen');
  expect(document.querySelector('.pp-inspector .pp-order')).toBeNull();
  await input('.pp-tools select', 'unclear');
  await click('.pp-actions input');
  await input('.pp-tools select', '');
  // Nothing is proposed for the last card. A person can still choose its column.
  const last = () => get<HTMLInputElement>('.pp-scroll > :nth-child(4) .pp-select input');
  expect([last().disabled, last().checked]).toEqual([true, false]);
  await click('.pp-scroll > :nth-child(4) .pp-card');
  await input('.pp-column', 'test');
  expect([last().disabled, last().checked]).toEqual([false, false]);
  await click('.pp-dialog > footer .primary-button');
  await click('.pp-dialog > footer .primary-button');
  const request = api.mock.calls.at(-1)![0] as unknown as { edits: unknown[]; choices: { id: string; kind: string }[] };
  expect(request.edits[1]).toEqual({ id: 'card2', priority: cards[2]!.priority, after: [], columnId: 'test', passage: 'Der Test läuft noch.' });
  expect(request.edits).toHaveLength(2);
  expect(request.choices[2]).toMatchObject({ id: 'card2', kind: 'unclear' });
});

/** Ideas with their Trello list. One target takes them all, unless the plan or a person names another column. */
const columnPlan = (): ProjectPlanningState => ({ ...ready, areas: true, placement: true, cardReferences: true, unclassified: [], ideaColumns,
  boardColumns: [...ideaColumns, { id: 'test', name: 'Testing' }, { id: 'done', name: 'Done' }],
  cards: ['Roadmap', 'In Prüfung', 'Done', 'Rules'].map((column, i) => ({ ...cards[i]!, column, columnId: 'ideas', after: [] })),
  suggestions: [{ ...make(0), kind: 'task', timing: 'now' }, { ...make(1), kind: 'task', timing: 'later', columnId: 'test', passage: 'Trello-Liste: In Prüfung' },
    { ...make(2), kind: 'task', timing: 'later', columnId: 'done', passage: 'Trello-Liste: Done' }, { ...make(3), kind: 'concept', timing: 'later', columnId: 'triage' }] });

it('shows where each new card goes and names every column in the confirmation and afterwards', async () => {
  state = columnPlan();
  await open(ideaScope);
  expect([...document.querySelectorAll('.pp-scroll .pp-title small')].map(row => row.firstChild!.textContent))
    .toEqual(['Roadmap', 'In Prüfung → Testing', '→ Done', 'Rules → Triage']);
  expect([...document.querySelectorAll('.pp-scroll .pp-evidence')].map(row => row.textContent)).toEqual(['Trello-Liste: In Prüfung', 'Trello-Liste: Done']);
  expect(get('.pp-actions').textContent).toContain('Eigene Spalte (3)');
  // Every clear card can be taken with one click. Finished work and explanations still need a look.
  await input('.pp-tools select', 'columnMoves');
  await click('.pp-actions input');
  expect(chosen()).toEqual([cards[1]!.title]);
  await input('.pp-tools select', 'task');
  expect(get('.pp-actions').textContent).toContain('Alle eindeutigen (2)');
  await click('.pp-actions input');
  expect(chosen()).toEqual([cards[0]!.title, cards[1]!.title]);
  await input('.pp-tools select', '');
  await click('.pp-scroll > :nth-child(3) .pp-card');
  expect(get('.pp-inspector').textContent).toContain('„Done“ wird nie vorausgewählt');
  expect(get('.pp-inspector').textContent).toContain('aus dem Eintrag oder seiner Trello-Liste');
  await click('.pp-scroll > :nth-child(3) .pp-select input');
  await click('.pp-dialog > footer .primary-button');
  expect([...document.querySelectorAll('.pp-summary p > span')].map(row => row.textContent).slice(0, 3)).toEqual(['Zielspalte · To do · 1', 'Testing · 1', 'Done · 1']);
  expect(get('.pp-summary').textContent).not.toContain('Verschobene Karten');
  expect([...document.querySelectorAll('.pp-confirm .pp-title')].map(row => row.firstChild!.textContent)).toEqual(['#1 · ', '#1 · ', '#1 · ']);
  expect([...document.querySelectorAll('.pp-confirm .pp-diff')].map(row => row.textContent)).toEqual([expect.not.stringContaining('Spalte'),
    expect.stringContaining('Spalte · TestingTrello-Liste: In Prüfung'), expect.stringContaining('Spalte · DoneTrello-Liste: Done')]);
  api.mockResolvedValueOnce({ ...initial, digest: 'second', ideaColumns, status: 'applied', created: 3, applied: 3, cardIds: ['a', 'b', 'c'] });
  await click('.pp-dialog > footer .primary-button');
  expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'apply', columnId: 'todo', edits: [{ id: 'card0', priority: 'none', after: [] },
    { id: 'card1', priority: 'none', after: [], columnId: 'test', passage: 'Trello-Liste: In Prüfung' }, { id: 'card2', priority: 'none', after: [], columnId: 'done', passage: 'Trello-Liste: Done' }] }));
  expect(get('.pp-receipt').textContent).toContain('Karten angelegt · 3 · To do 1 · Testing 1 · Done 1');
});

it('lets a person choose another column for one idea or return it to the common one', async () => {
  state = columnPlan();
  await open(ideaScope);
  const edits = () => (api.mock.calls.at(-1)![0] as unknown as { edits: { id: string; columnId?: string; passage?: string }[] }).edits.map(({ id, columnId, passage }) => [id, columnId, passage]);
  expect(get<HTMLSelectElement>('.pp-column').value).toBe('todo');
  expect(get('.pp-column option:checked').textContent).toBe('To do · Zielspalte');
  await input('.pp-column', 'test');
  expect(get('.pp-inspector > small').textContent).toContain('Roadmap → Testing');
  // The passage of another card is no reason here, and the common target may change without moving this one.
  expect(document.querySelector('.pp-inspector .pp-evidence')).toBeNull();
  await input('.pp-target select', 'triage');
  await click('.pp-scroll > :nth-child(1) .pp-select input');
  // The order counts within one column.
  await click('.pp-scroll > :nth-child(2) .pp-card');
  await click('.pp-inspector > .pp-choice input');
  expect(get('.pp-order b').textContent).toBe('Reihenfolge · 2');
  await click('.pp-order button');
  await input('.pp-column', 'triage');
  expect(document.querySelector('.pp-inspector .pp-evidence')).toBeNull();
  // The other chosen card stands in another column, so there is nothing to swap with.
  expect([...document.querySelectorAll<HTMLButtonElement>('.pp-order button')].map(button => button.disabled)).toEqual([true, true]);
  await click('.pp-scroll > :nth-child(4) .pp-select input');
  // This card follows the common column again. The last one keeps the column from the proposal.
  await input('.pp-target select', 'todo');
  await click('.pp-dialog > footer .primary-button');
  await click('.pp-dialog > footer .primary-button');
  expect(edits()).toEqual([['card1', undefined, undefined], ['card0', 'test', undefined], ['card3', 'triage', undefined]]);
});

it('returns all ideas to the common column and brings the proposed ones back', async () => {
  state = columnPlan();
  await open(ideaScope);
  await click('.pp-take-columns');
  expect(document.querySelector('.pp-evidence')).toBeNull();
  expect(get('.pp-scroll').textContent).not.toContain('→');
  // Without the finished column nothing speaks against this card any more.
  await input('.pp-tools select', 'task');
  expect(get('.pp-actions').textContent).toContain('Alle eindeutigen (3)');
  await click('.pp-take-columns');
  expect(get('.pp-actions').textContent).toContain('Alle eindeutigen (2)');
  expect(document.querySelectorAll('.pp-scroll .pp-evidence')).toHaveLength(2);
});

it('offers no own column with an older team server', async () => {
  const { boardColumns: _, ...older } = columnPlan();
  state = { ...older, suggestions: older.suggestions.map(({ columnId: _c, passage: _p, ...row }) => row) };
  await open(ideaScope);
  for (const selector of ['.pp-column', '.pp-take-columns']) expect(document.querySelector(selector)).toBeNull();
});

it('counts places without the cards that leave a column', () => {
  const draft = [{ ...make(0), columnId: 'review' }, { ...make(2), priority: 'high' as const }, make(1)];
  const view = planningPreview(cards, draft, new Set(['card0', 'card1', 'card2']), true);
  expect(view.rows.map(row => [row.card.id, row.from, row.to, row.target])).toEqual([['card0', 1, 1, 'review'], ['card2', 2, 1, undefined], ['card1', 1, 2, undefined]]);
  expect(view).toMatchObject({ moved: 2, columns: 1, areas: 0 });
  // A card without a clear type keeps its place, its priority and its links while the others swap around it.
  const open = planningPreview(cards, [{ ...make(2), area: 'Look' }, { ...make(1), area: 'Look', priority: 'high', after: ['card0'], still: true }, make(0)], new Set(['card0', 'card1', 'card2']), true);
  expect(open.rows.map(row => [row.card.id, row.from, row.to])).toEqual([['card2', 3, 1], ['card1', 2, 2], ['card0', 1, 3]]);
  expect(open.edits[1]).toEqual({ id: 'card1', priority: 'none', after: [], area: 'Look' });
});

it('lets people decide without a model which ideas become references', async () => {
  state = { ...initial, cardReferences: true, ideaColumns, held: { changed: false, rows: [
    { id: 'card1', kind: 'concept', timing: 'later', priority: 'high' }, { id: 'card2', kind: 'mixed', timing: 'later', priority: 'medium' },
  ] } };
  await open(ideaScope);
  await click('.pp-actions input');
  await click('.pp-transfer-open');
  await click('.pp-destinations button');
  const selects = () => [...document.querySelectorAll<HTMLSelectElement>('.pp-transfer .pp-as')].map(select => select.value);
  // A known concept is preset and shown again before confirmation. A mixed entry needs a decision.
  expect(selects()).toEqual(['reference', '', 'task', 'task']);
  expect(get<HTMLButtonElement>('.pp-dialog > footer .primary-button').disabled).toBe(true);
  await input('.pp-transfer .pp-row:nth-child(2) .pp-as', 'task');
  await input('.pp-transfer .pp-row:nth-child(4) .pp-as', 'reference');
  await click('.pp-dialog > footer .primary-button');
  expect(get('.pp-summary').textContent).toContain('Referenz · 2');
  api.mockResolvedValueOnce({ ...state, held: undefined, status: 'applied', applied: 4, created: 4 });
  await click('.pp-dialog > footer .primary-button');
  expect(api).toHaveBeenLastCalledWith({ ...ideaScope, action: 'transfer', digest: 'first', columnId: 'todo', confirmed: true,
    ideaIds: ['card1', 'card2', 'card0', 'card3'], reviewed: ['card2'], references: ['card1', 'card3'] });
});

it('shows held sources in order on a fresh read and blocks manual conversion of a mixed note without review', async () => {
  state = { ...initial, ideaColumns, held: { changed:false, rows:[
    {id:'card2',kind:'mixed',timing:'later',priority:'medium'}, {id:'card0',kind:'task',timing:'later',priority:'high'},
  ] } };
  await open(ideaScope);
  expect(get('.pp-message').textContent).toContain('Auf diesem Gerät zurückgestellt · 2');
  expect(get('.pp-row .pp-title').textContent).toContain('Colour options');
  expect(get('.pp-row .pp-title').textContent).toContain('Gemischt');
  await click('.pp-row input');
  await click('.pp-transfer-open');
  await click('.pp-destinations button');
  expect(get<HTMLButtonElement>('.pp-dialog > footer .primary-button').disabled).toBe(true);
  await input('.pp-transfer .pp-as', 'task');
  await click('.pp-dialog > footer .primary-button');
  expect(api).toHaveBeenCalledTimes(1);
  api.mockResolvedValueOnce({ ...state, status:'applied', applied:1, created:1 });
  await click('.pp-dialog > footer .primary-button');
  expect(api).toHaveBeenLastCalledWith({ ...ideaScope,action:'transfer',digest:'first',columnId:'todo',
    confirmed:true,ideaIds:['card2'],reviewed:['card2'] });
});

it('shows the area of each new card before confirmation and lets people correct it', async () => {
  const suggestions: PlanningSuggestion[] = [
    { ...make(0), kind: 'task', timing: 'now', area: 'Accessibility' },
    { ...make(1), kind: 'task', timing: 'now', area: 'Accessibility' },
    { ...make(2), kind: 'task', timing: 'later', phase: 'Look', area: 'Look' },
  ];
  state = { ...ready, areas: true, suggestions, ideaColumns, cards: cards.slice(0, 3), unclassified: [] };
  await open(ideaScope);
  const headings = () => [...document.querySelectorAll('.pp-scroll h3')].map(row => row.textContent);
  expect(headings()).toEqual(['Accessibility', 'Look']);
  await click('.pp-actions input');
  await click('.pp-scroll > :nth-child(2) .pp-card');
  expect(get<HTMLInputElement>('.pp-area').value).toBe('Accessibility');
  expect(get<HTMLInputElement>('.pp-area').maxLength).toBe(80);
  await input('.pp-area', '  Eingabe ');
  await act(async () => get('.pp-area').dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(headings()).toEqual(['Accessibility', 'Eingabe', 'Look']);
  expect(document.querySelectorAll('.pp-select input:checked')).toHaveLength(2);
  await click('.pp-dialog > footer .primary-button');
  expect([...document.querySelectorAll('.pp-confirm .pp-diff')].map(row => row.textContent)).toEqual([
    expect.stringContaining('Planungsbereich · Accessibility'), expect.stringContaining('Planungsbereich · Eingabe')]);
  expect(get('.pp-summary').textContent).toContain('Der Planungsbereich wird auf der Karte gespeichert');
  expect(get('.pp-summary').textContent).not.toContain('nur im Entwurf');
  await click('.pp-dialog > footer .primary-button');
  expect(api.mock.calls[1]![0]).toMatchObject({ action: 'apply',
    edits: [{ id: 'card0', area: 'Accessibility' }, { id: 'card1', area: 'Eingabe' }],
    choices: [{ id: 'card0', area: 'Accessibility' }, { id: 'card1', area: 'Eingabe' }, { id: 'card2', area: 'Look' }] });
});

it('omits a cleared area and promises none when the coordinator cannot store it', async () => {
  const suggestions: PlanningSuggestion[] = [{ ...make(0), kind: 'task', timing: 'now', area: 'Accessibility' }];
  state = { ...ready, areas: true, suggestions, ideaColumns, cards: cards.slice(0, 1), unclassified: [] };
  await open(ideaScope);
  await click('.pp-actions input');
  await input('.pp-area', ' ');
  await act(async () => get('.pp-area').dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(get('.pp-scroll h3').textContent).toBe('Ohne Bereich');
  await click('.pp-dialog > footer .primary-button');
  expect(get('.pp-confirm .pp-diff').textContent).not.toContain('Planungsbereich');
  await click('.pp-dialog > footer .primary-button');
  expect(api.mock.calls[1]![0]).toMatchObject({ edits: [{ id: 'card0', priority: 'none', after: [] }] });
  expect(JSON.stringify(api.mock.calls[1]![0])).not.toContain('area');

  await act(async () => root.render(<div />));
  const { area: _, ...older } = suggestions[0]!;
  state = { ...ready, suggestions: [older], ideaColumns, cards: cards.slice(0, 1), unclassified: [] };
  await open(ideaScope);
  expect(get('.pp-scroll h3').textContent).toBe('Accessibility');
  expect(document.querySelector('.pp-area')).toBeNull();
  await click('.pp-actions input');
  await click('.pp-dialog > footer .primary-button');
  expect(get('.pp-summary').textContent).toContain('Themen gelten nur im Entwurf');
});

it('filters remembered ideas by area and carries it into a transfer without a model', async () => {
  state = { ...initial, areas: true, ideaColumns, held: { changed: true, rows: [
    { id: 'card2', kind: 'task', timing: 'later', priority: 'medium', area: 'Look' },
    { id: 'card0', kind: 'task', timing: 'later', priority: 'high', area: 'Accessibility' },
    { id: 'card1', kind: 'concept', timing: 'later', priority: 'none' },
  ] } };
  await open(ideaScope);
  expect([...document.querySelectorAll('.pp-scroll h3')].map(row => row.textContent)).toEqual(['Look', 'Accessibility', 'Ohne Bereich']);
  expect(get('.pp-row .pp-title').textContent).toBe('Colour optionsTo do · Unklar');
  await input('.pp-tools input', 'look');
  expect(document.querySelectorAll('.pp-row')).toHaveLength(1);
  await input('.pp-tools input', '');
  expect([...get<HTMLSelectElement>('.pp-tools .pp-areas').options].map(option => option.text)).toEqual(
    ['Alle Bereiche', 'Accessibility (1)', 'Look (1)', 'Ohne Bereich (2)']);
  await input('.pp-tools .pp-areas', 'Accessibility');
  expect(document.querySelectorAll('.pp-row')).toHaveLength(1);
  expect(get('.pp-row .pp-title').textContent).toContain('Keyboard');
  await click('.pp-row input');
  await click('.pp-transfer-open');
  await input('.pp-transfer .pp-as', 'task');
  await click('.pp-destinations button');
  await click('.pp-dialog > footer .primary-button');
  expect(get('.pp-confirm .pp-diff').textContent).toContain('Planungsbereich · Accessibility');
});

it('names the way from ideas to the board the same with and without chosen ideas', async () => {
  const label = async (chosen?: string[]) => {
    await act(async () => root.render(<ProjectPlanningButton scope={ideaScope} ideaPicker language="de" chosen={chosen} onApplied={applied} />));
    return get('.pp-open').textContent;
  };
  expect([await label(), await label([]), await label(['card1'])]).toEqual(Array(3).fill('Ideen fürs Board auswählen'));
});

it('takes eight of 300 ideas to a chosen column in reviewed order, without sending anything to a planner', async () => {
  const sources = Array.from({ length: 300 }, (_, i) =>
    ({ ...cards[0]!, id: 'item' + i, title: 'Source ' + i, columnId: 'ideas', column: i < 292 ? 'Later' : 'Pilot' }));
  state = { ...initial, agents: [], preferredAgentId: undefined, ideaColumns, cards: sources };
  await open(ideaScope);
  expect(document.querySelector('.pp-transfer-open')).toBeNull();
  await input('.pp-tools select', 'Pilot');
  await click('.pp-actions input');
  await click('.pp-transfer-open');
  expect(document.querySelectorAll('.pp-transfer .pp-row')).toHaveLength(8);
  expect(get<HTMLButtonElement>('.pp-dialog > footer .primary-button').disabled).toBe(true);
  await click('.pp-transfer .pp-row:first-child button:last-child');
  expect(get('.pp-transfer .pp-row bdi').textContent).toBe('Source 293');
  await click('.pp-dialog > footer .secondary-button');
  expect(get<HTMLSelectElement>('.pp-tools select').value).toBe('Pilot');
  expect(get('.pp-transfer-open').textContent).toBe('Manuell ins Board (8)');
  await click('.pp-transfer-open');
  await act(async () => {
    const drag = new Event('dragstart', { bubbles: true });
    Object.defineProperty(drag, 'dataTransfer', { value: { setData: vi.fn() } });
    get('.pp-transfer .pp-row:last-child').dispatchEvent(drag);
    get('.pp-transfer .pp-row:first-child').dispatchEvent(new Event('drop', { bubbles: true }));
  });
  expect(get('.pp-transfer .pp-row bdi').textContent).toBe('Source 299');
  await click('.pp-destinations button:last-child');
  await click('.pp-dialog > footer .primary-button');
  expect(get('.pp-confirm .pp-summary').textContent).toContain('Triage');
  expect(document.querySelectorAll('.pp-confirm .pp-row')).toHaveLength(8);
  expect(get('.pp-confirm .pp-row').textContent).toContain('#1 · Source 299');
  expect(api).toHaveBeenCalledExactlyOnceWith({ ...ideaScope, action: 'read' });
  api.mockResolvedValueOnce({ ...state, status: 'applied', applied: 8, created: 8, cards: sources.slice(0, 292) });
  await click('.pp-dialog > footer .primary-button');
  expect(api).toHaveBeenCalledTimes(2);
  expect(api).toHaveBeenLastCalledWith({ ...ideaScope, action: 'transfer', columnId: 'triage', digest: 'first',
    confirmed: true, ideaIds: [299, 293, 292, 294, 295, 296, 297, 298].map(i => 'item' + i) });
  expect(applied).toHaveBeenCalledOnce();
  expect(get('.pp-caption').textContent).toContain('Offene Ideen · 292');
});

it('allows authorized manual transfer without start permission and blocks retries after a stale preview', async () => {
  const scope = { ...team, source: 'ideas' } as const;
  state = { ...initial, ideaColumns, cards: cards.slice(0, 1), canPlan: false };
  await act(async () => root.render(<ProjectPlanningButton scope={scope} language="de" limitation="noStart" onApplied={applied} />));
  await click('.pp-open');
  expect(get('.pp-inspector').textContent).toContain('ohne Agenten');
  expect(document.querySelector('.pp-field')).toBeNull();
  await click('.pp-row input');
  await click('.pp-transfer-open');
  await act(async () => {
    const drag = new Event('dragstart', { bubbles: true });
    Object.defineProperty(drag, 'dataTransfer', { value: { setData: vi.fn() } });
    get('.pp-transfer .pp-row').dispatchEvent(drag);
    get('.pp-destinations button').dispatchEvent(new Event('drop', { bubbles: true }));
  });
  await click('.pp-dialog > footer .primary-button');
  expect(get('.pp-confirm .pp-summary').textContent).toContain('To do');
  api.mockRejectedValueOnce(Error('Rejected'));
  await click('.pp-dialog > footer .primary-button');
  expect(api).toHaveBeenLastCalledWith({ ...scope, action: 'transfer', columnId: 'todo', digest: 'first',
    confirmed: true, ideaIds: ['card0'] });
  expect(get('.pp-message').getAttribute('role')).toBe('alert');
  expect(get<HTMLButtonElement>('.pp-transfer-open').disabled).toBe(true);
  expect(applied).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledTimes(2);
});

async function transfer(...rows: number[]) {
  for (const row of rows) await click(`.pp-scroll > :nth-child(${row}) .pp-row input`);
  await click('.pp-transfer-open');
  await click('.pp-destinations button');
  await click('.pp-dialog > footer .primary-button');
  await click('.pp-dialog > footer .primary-button');
}

it('asks for a check after a lost answer, then reports what the current inventory confirms', async () => {
  const scope = { ...team, source: 'ideas' } as const;
  state = { ...initial, ideaColumns, cards: cards.slice(0, 3).map(card => ({ ...card, after: [] })) };
  await open(scope);
  api.mockImplementationOnce(async () => ({ ...state, interrupted: 'unknown' }));
  await transfer(1, 2);
  const alert = get('.pp-message[role="alert"]');
  expect(alert.textContent).toContain('noch offen');
  expect(get<HTMLButtonElement>('.pp-transfer-open').disabled).toBe(true);
  expect(get<HTMLButtonElement>('.pp-dialog > footer .primary-button').disabled).toBe(true);
  expect(document.querySelectorAll('.pp-row input:checked')).toHaveLength(2);
  expect(applied).not.toHaveBeenCalled();
  api.mockImplementationOnce(async () => ({ ...state, interrupted: 'unsaved' }));
  await click('.pp-message button');
  expect(api).toHaveBeenLastCalledWith({ ...scope, action: 'read' });
  expect(get('.pp-message[role="status"]').textContent).toContain('keine Karten angelegt');
  expect(document.querySelectorAll('.pp-row input:checked')).toHaveLength(2);
  expect(get<HTMLButtonElement>('.pp-transfer-open').disabled).toBe(false);
});

it('opens with the confirmed result of an earlier transfer and refreshes the board once', async () => {
  state = { ...initial, ideaColumns, status: 'applied', applied: 8, interrupted: 'saved' };
  await open({ ...team, source: 'ideas' } as typeof team);
  expect(get('.pp-receipt').textContent).toContain('Karten angelegt · 8');
  expect(get('.pp-receipt').textContent).toContain('Laut aktuellem Stand');
  // The answer with the new card IDs was lost, so there is nothing reliable to open.
  expect(document.querySelector('.pp-receipt button')).toBeNull();
  expect(applied).toHaveBeenCalledOnce();
  expect(document.querySelectorAll('.pp-row')).toHaveLength(4);
  await click('.pp-row input');
  expect(get('.pp-transfer-open').textContent).toBe('Manuell ins Board (1)');
  expect(applied).toHaveBeenCalledOnce();
});

it('places new cards first on request, then opens the first one from the list that stays open', async () => {
  const opened = vi.fn();
  state = { ...initial, ideaColumns, placement: true, cards: cards.map(card => ({ ...card, after: [] })) };
  await act(async () => root.render(<ProjectPlanningButton scope={ideaScope} language="de" onApplied={applied} onOpenCard={opened} />));
  await click('.pp-open');
  for (const row of [1, 2]) await click(`.pp-scroll > :nth-child(${row}) .pp-select input`);
  await click('.pp-transfer-open');
  await click('.pp-destinations button:last-child');
  await click('.pp-dialog > footer .primary-button');
  expect(get<HTMLSelectElement>('.pp-place').value).toBe('end');
  expect(get('.pp-summary').textContent).not.toContain('rücken nach hinten');
  await input('.pp-place', 'start');
  expect(get('.pp-summary').textContent).toContain('Vorhandene Karten rücken nach hinten');
  api.mockResolvedValueOnce({ ...state, digest: 'second', status: 'applied', applied: 2, created: 2, cardIds: ['new-1', 'new-2'],
    cards: state.cards.slice(2) });
  await click('.pp-dialog > footer .primary-button');
  expect(api).toHaveBeenLastCalledWith({ ...ideaScope, action: 'transfer', digest: 'first', columnId: 'triage', confirmed: true,
    ideaIds: ['card0', 'card1'], place: 'start' });
  expect(api).toHaveBeenCalledTimes(2);
  expect(get('.pp-receipt').textContent).toContain('Karten angelegt · 2 · Triage');
  expect(document.activeElement).toBe(get('.pp-receipt button'));
  expect(document.querySelectorAll('.pp-row')).toHaveLength(2);
  expect(document.querySelectorAll('.pp-row input:checked')).toHaveLength(0);
  expect(opened).not.toHaveBeenCalled();
  await click('.pp-receipt button');
  expect(document.querySelector('.pp-dialog')).toBeNull();
  expect(opened).toHaveBeenCalledExactlyOnceWith('new-1');
});

it('names the fixed place when the coordinator can only append, and drops the receipt with the next action', async () => {
  state = { ...initial, ideaColumns, cards: cards.map(card => ({ ...card, after: [] })) };
  await open(ideaScope);
  await click('.pp-row input');
  await click('.pp-transfer-open');
  await click('.pp-destinations button');
  await click('.pp-dialog > footer .primary-button');
  expect(document.querySelector('.pp-place')).toBeNull();
  expect(get('.pp-summary').textContent).toContain('Am Ende der Spalte');
  api.mockResolvedValueOnce({ ...state, digest: 'second', status: 'applied', applied: 1, created: 1, cards: state.cards.slice(1) });
  await click('.pp-dialog > footer .primary-button');
  expect(JSON.stringify(api.mock.lastCall)).not.toContain('place');
  expect(get('.pp-receipt').textContent).toContain('Karten angelegt · 1');
  await click('.pp-row input');
  api.mockRejectedValueOnce(Error('Team data changed. Reload before retrying.'));
  await click('.pp-transfer-open');
  await click('.pp-destinations button');
  await click('.pp-dialog > footer .primary-button');
  await click('.pp-dialog > footer .primary-button');
  expect(get('.pp-message[role="alert"]').textContent).toContain('Übernahme fehlgeschlagen');
  expect(document.querySelector('.pp-receipt')).toBeNull();
});

it('keeps the remaining selection and counts ideas that another device used first', async () => {
  state = { ...initial, ideaColumns, cards: cards.map(card => ({ ...card, after: [] })) };
  await open(ideaScope as typeof local);
  api.mockRejectedValueOnce(Error('Team data changed. Reload before retrying.'));
  await transfer(1, 2, 3);
  expect(get('.pp-message[role="alert"]').textContent).toContain('Übernahme fehlgeschlagen');
  const added = { ...cards[0]!, id: 'added', title: 'Added later' };
  state = { ...state, digest: 'second', cards: [added, ...state.cards.slice(2)] };
  await click('.pp-message button');
  expect(get('.pp-message[role="status"]').textContent).toContain('nicht mehr offen · 2');
  expect(get('.pp-transfer-open').textContent).toBe('Manuell ins Board (1)');
  expect(get('.pp-row:has(input:checked)').textContent).toContain('Colour options');
  await click('.pp-row input');
  expect(document.querySelector('.pp-message')).toBeNull();
});

it('budgets and sends only deliberately selected idea sources including entire imported lists', async () => {
  const sources = Array.from({ length: 83 }, (_, index) =>
    ({ ...cards[0]!, id: 'note' + index, title: 'Source ' + index, columnId: 'ideas', column: index < 81 ? 'Inbox' : 'Other' }));
  state = { ...initial, ideaColumns, cards: sources };
  await open(ideaScope);
  expect(api).toHaveBeenCalledExactlyOnceWith({ ...ideaScope, action: 'read' });
  expect(get('.pp-dialog').textContent).toContain('Backlog im Ideenraum');
  expect(get('.pp-budget').textContent).toContain('Maximale Aufrufe · 0');
  expect(document.querySelector('.pp-dialog > footer button')).toBeNull();
  await input('.pp-tools select', 'Inbox');
  await click('.pp-actions input');
  expect(get('.pp-dialog > footer .primary-button').textContent).toBe('Mit Manager planen');
  expect(get('.pp-budget').textContent).toContain('Ausgewählt · 81 / Maximale Aufrufe · 4');
  await click('.pp-row input');
  expect(get('.pp-budget').textContent).toContain('Ausgewählt · 80 / Maximale Aufrufe · 2');
  await input('.pp-tools select', 'Other');
  expect(get('.pp-pages').textContent).toContain('Quellen · 2');
  await click('.pp-actions button');
  expect(get('.pp-pages').textContent).toContain('Quellen · 80');
  expect(get('.pp-row .pp-title').textContent).toBe('Source 1');
  expect(api).toHaveBeenCalledTimes(1);
  api.mockResolvedValueOnce({ ...running, cards: sources.slice(1, 81), ideaColumns, total: 2, batches: 1 });
  await click('.pp-dialog footer .primary-button');
  expect(api).toHaveBeenLastCalledWith({ ...ideaScope, action: 'start', agentId: 'A', goal: '', digest: 'first',
    confirmed: true, includeDescriptions: true, ideaIds: sources.slice(1, 81).map(row => row.id) });
  expect(get('.pp-caption').textContent).toContain('Offene Ideen · 80');
  expect(document.querySelector('.pp-actions')).toBeNull();
});

it('counts the calls by the length of the chosen texts and says how much of each text is read', async () => {
  const sources = Array.from({ length: 90 }, (_, index) => ({ ...cards[0]!, id: 'note' + index, title: 'Source ' + index, columnId: 'ideas', column: 'Inbox', size: 6_000 }));
  state = { ...initial, ideaColumns, cards: sources, textLimit: 20_000 };
  await open(ideaScope);
  await click('.pp-actions input');
  // 40 of these texts fill one call. Without them, 80 titles do.
  expect(get('.pp-budget').textContent).toContain('Ausgewählt · 90 / Maximale Aufrufe · 5');
  expect(get('.pp-inspector').textContent).toContain('Texte bis 20.000 Zeichen werden ganz gelesen. Bei längeren werden Anfang und Ende verwendet.');
  await click('.pp-advice .pp-choice input');
  expect(get('.pp-budget').textContent).toContain('Ausgewählt · 90 / Maximale Aufrufe · 4');
  await click('.pp-row input');
  await click('.pp-advice .pp-choice input');
  expect(get('.pp-budget').textContent).toContain('Ausgewählt · 89 / Maximale Aufrufe · 5');
});

it('names the smaller limit of a team server that was not updated yet, and follows the choice on a board', async () => {
  state = { ...initial, cards: Array.from({ length: 41 }, (_, index) => ({ ...cards[0]!, id: 'card' + index, size: 6_000 })), batches: 2, total: 4 };
  await open(team);
  expect(get('.pp-inspector').textContent).toContain('Texte bis 1.600 Zeichen werden ganz gelesen.');
  expect(get('.pp-budget').textContent).toContain('Maximale Aufrufe · 4');
  await click('.pp-advice .pp-choice input');
  expect(get('.pp-budget').textContent).toContain('Maximale Aufrufe · 2');
});

it.each([true, false])('lets the manager plan again without adding new sources or opting back into notes (same inventory %s)', async unchanged => {
  const scope = { ...team, source: 'ideas' } as const;
  state = { ...ready, ideaColumns, cards: cards.slice(0, 2), suggestions: [make(0), make(1)], unclassified: [] };
  await open(scope);
  const consent = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  await click('.pp-revise');
  expect(api).toHaveBeenCalledTimes(1);
  api.mockResolvedValueOnce({ ...initial, ideaColumns, digest: unchanged ? 'first' : 'different' });
  await click('.pp-revise');
  expect(consent).toHaveBeenCalledTimes(2);
  expect(api).toHaveBeenLastCalledWith({ ...scope, action: 'discard', jobId: 'job' });
  expect(get<HTMLTextAreaElement>('.pp-field textarea').value).toBe('Release');
  expect(get<HTMLSelectElement>('.pp-field select').value).toBe('B');
  expect(get('.pp-budget').textContent).toContain('Ausgewählt · ' + (unchanged ? 2 : 0));
  if (unchanged) expect(get<HTMLButtonElement>('.pp-dialog footer .primary-button').disabled).toBe(false);
  else expect(document.querySelector('.pp-dialog > footer button')).toBeNull();
  expect(api).toHaveBeenCalledTimes(2);
  if (!unchanged) return;
  await input('.pp-field textarea', 'First playable round');
  api.mockResolvedValueOnce({ ...running, ideaColumns, cards: cards.slice(0, 2) });
  await click('.pp-dialog footer .primary-button');
  expect(api).toHaveBeenLastCalledWith({ ...scope, action: 'start', agentId: 'B', goal: 'First playable round',
    digest: 'first', confirmed: true, includeDescriptions: false, ideaIds: ['card0', 'card1'] });
});

it('creates cards only after destination confirmation and warns about unselected prerequisites', async () => {
  state = { ...ready, ideaColumns, suggestions: [{ ...make(2), after: ['card1', 'card0'] }, make(1), make(0), make(3)] };
  const notes = vi.fn(async () => []);
  Object.assign(window.studio, { ideas: notes });
  const snapshot = { project: { id: local.projectId }, columns: [], cards: [], agents: [] } as unknown as ProjectSnapshot;
  await act(async () => root.render(<IdeasView snapshot={snapshot} onOpenCard={vi.fn()} onPlanApplied={applied}
    mutate={async action => action()} language="de" />));
  await click('.ideas-import-actions .pp-open');
  expect(get<HTMLSelectElement>('.pp-target select').value).toBe('todo');
  expect(document.querySelectorAll('.pp-actions input')).toHaveLength(1);
  await input('.pp-target select', 'triage');
  await click('.pp-row input');
  await click('.pp-scroll > :nth-child(2) .pp-row input');
  expect(get('.pp-inspector').textContent).toContain('Diese Vorgänger sind nicht als Aufgabe ausgewählt');
  await click('.pp-order button:last-child');
  await click('.pp-dialog footer .primary-button');
  expect(api).toHaveBeenCalledExactlyOnceWith({ ...ideaScope, action: 'read' });
  expect(get('.pp-summary').textContent).toContain('Zielspalte · Triage');
  expect(get('.pp-summary').textContent).toContain('Vorgänger ohne Verknüpfung · 1');
  expect(get('.pp-confirm .pp-row').textContent).toContain('#1 · Check tab order');
  expect(get('.pp-confirm').textContent).toContain('Neue Vorgänger · Check tab order');
  expect(get('.pp-confirm .pp-diff .pp-skipped').textContent).toContain('Keyboard');
  api.mockResolvedValueOnce({ ...initial, status: 'applied', created: 2, ideaColumns });
  await click('.pp-dialog footer .primary-button');
  expect(api).toHaveBeenLastCalledWith({ ...ideaScope, action: 'apply', jobId: 'job', digest: 'first',
    columnId: 'triage', reorder: true, confirmed: true,
    edits: [{ id: 'card1', priority: 'none', after: [] }, { id: 'card2', priority: 'none', after: ['card1'] }] });
  expect(get('.pp-receipt').textContent).toContain('Karten angelegt · 2 · Triage');
  expect(notes).toHaveBeenCalledTimes(2);
  expect(applied).toHaveBeenCalledOnce();
});

it('uses the pinned team identity and refreshes shared drafts on explicit creation', async () => {
  const { workspaceId, expectedMemberId } = team.team;
  const teamWhiteboard = vi.fn(async () => ({ projectId: team.projectId, nodes: [] }));
  const ideas = vi.fn();
  Object.assign(window.studio, { teamWhiteboard, ideas, agents: async () => [],
    teamWorkspace: async () => ({ member: { workspaceId, id: expectedMemberId, role: 'owner', revokedAt: null },
      projects: [{ id: team.projectId, canEditDraft: true, canAcceptPlan: true, canManageTask: true, canStartAgent: true }] }) });
  state = { ...initial, ideaColumns };
  await act(async () => root.render(<SharedIdeasView {...team.team} projectId={team.projectId} onOpenWhiteboard={vi.fn()} />));
  await click('.shared-idea-entry .pp-open');
  expect(api).toHaveBeenCalledExactlyOnceWith({ ...team, source: 'ideas', action: 'read' });
  expect(get('.pp-inspector').textContent).toContain('Whiteboard');
  expect(document.querySelectorAll('.pp-row input:checked')).toHaveLength(0);
  await click('.pp-row input');
  api.mockResolvedValueOnce({ ...ready, cards: cards.slice(0, 1), ideaColumns, suggestions: [make(0)] });
  await click('.pp-dialog footer .primary-button');
  expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ ...team, source: 'ideas', action: 'start', ideaIds: ['card0'] }));
  await click('.pp-row input');
  await click('.pp-dialog footer .primary-button');
  expect(teamWhiteboard).toHaveBeenCalledOnce();
  await click('.pp-dialog footer .primary-button');
  expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ ...team, source: 'ideas', action: 'apply',
    columnId: 'todo', reorder: true, edits: [{ id: 'card0', priority: 'none', after: [] }] }));
  expect(teamWhiteboard).toHaveBeenCalledTimes(2);
  expect(ideas).not.toHaveBeenCalled();
});

it('rejects missing idea mode and blocks planning without an eligible destination', async () => {
  await open(ideaScope);
  expect(get('.pp-message[role="alert"]')).toBeTruthy();
  expect(document.querySelector('.pp-field')).toBeNull();
  state = { ...initial, ideaColumns: [], canApply: false, canPlan: false };
  await click('.pp-message button');
  await click('.pp-row input');
  expect(get('.pp-inspector').textContent).toContain('Spalte ohne automatischen Start');
  expect(document.querySelector('.pp-dialog > footer button')).toBeNull();
  expect(api).toHaveBeenCalledTimes(2);
});

it('computes selected slots separately in each column, even when a plan mixes columns', () => {
  const extra = { ...cards[3]!, id: 'other' };
  const draft = [{ ...make(3), id: 'other' }, make(2), make(3), make(1), make(0)];
  const chosen = new Set(['other','card0','card2','card3']);
  const view = planningPreview([...cards, extra], draft, chosen, true);
  expect(view.rows.map(row => [row.from, row.to])).toEqual([[2,1],[3,1],[1,2],[1,3]]);
  expect(planningPreview([...cards, extra], draft, chosen, false).edits).toEqual([]);
});

/** The second entry holds a rule and a task. The third one is mixed as well, but the plan did not say which sentence is the task. */
const dividedPlan = (): ProjectPlanningState => ({ ...columnPlan(), suggestions: [{ ...make(0), kind: 'task', timing: 'now' },
  { ...make(1), kind: 'mixed', timing: 'later', priority: 'high', after: ['card0'], passages: ['Nur Münzen.', 'Zeige den Preis.', 'Keine Scheine.'],
    division: { title: 'Preis anzeigen', ruleTitle: cards[1]!.title, task: [1] } },
  { ...make(2), kind: 'mixed', timing: 'later', passages: ['Der Steg ist lang.', 'Baue ein Geländer.'] }, { ...make(3), kind: 'mixed', timing: 'later' }] });
const nthCard = (row: number) => click(`.pp-scroll > :nth-child(${row}) .pp-card`);
const ticks = () => [...document.querySelectorAll<HTMLInputElement>('.pp-division li input')].map(box => box.checked);
const sent = () => (api.mock.calls.at(-1)![0] as unknown as { edits: unknown[] }).edits;
async function rename(field: string, value: string) {
  await input(field, value);
  await act(async () => get(field).dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
}

it('shows the task inside of a mixed note as a draft and takes it only after a person chose it', async () => {
  state = dividedPlan();
  await open(ideaScope);
  expect(get('.pp-scroll > :nth-child(2) .pp-title small').textContent).toContain('Aufgabe · Preis anzeigen');
  expect(get('.pp-scroll > :nth-child(3) .pp-title small').textContent).not.toContain('Aufgabe');
  // A proposal alone selects nothing, and the clear ones do not include it.
  expect(chosen()).toEqual([]);
  await input('.pp-tools select', 'later');
  expect(document.querySelectorAll('.pp-scroll .pp-card')).toHaveLength(0);
  // Whoever filters for mixed notes can take every division at once, but no note that is still undivided.
  await input('.pp-tools select', 'mixed');
  expect(get('.pp-actions').textContent).toContain('Alle Treffer (1)');
  await input('.pp-tools select', '');
  await nthCard(2);
  expect(ticks()).toEqual([false, true, false]);
  expect(get('.pp-division').textContent).toContain('Alles andere bleibt die Regel');
  expect(get('.pp-division').textContent).toContain('Nur die Aufgabe wird eine Karte');
  expect(get<HTMLInputElement>('.pp-task-title').value).toBe('Preis anzeigen');
  await click('.pp-scroll > :nth-child(1) .pp-select input');
  await click('.pp-scroll > :nth-child(2) .pp-select input');
  await click('.pp-dialog > footer .primary-button');
  const row = get('.pp-confirm .pp-row:nth-child(2)');
  expect(row.textContent).toContain('Aufgabe · Preis anzeigen');
  expect(row.querySelector('.pp-evidence')!.textContent).toBe('Zeige den Preis.');
  expect(row.textContent).toContain('Regel bleibt im Ideenraum · ' + cards[1]!.title);
  await click('.pp-dialog > footer .primary-button');
  expect(sent()).toEqual([{ id: 'card0', priority: 'none', after: [] },
    { id: 'card1', priority: 'high', after: ['card0'], division: { title: 'Preis anzeigen', ruleTitle: cards[1]!.title, task: [1] } }]);
});

it('lets a person correct the division and refuses one that leaves nothing for a part', async () => {
  state = dividedPlan();
  await open(ideaScope);
  await nthCard(2);
  await click('.pp-inspector > .pp-choice input');
  expect(chosen()).toEqual([cards[1]!.title]);
  await click('.pp-division li:nth-child(1) input');
  expect(get<HTMLInputElement>('.pp-task-title').value).toBe('Preis anzeigen');
  expect(chosen()).toEqual([cards[1]!.title]);
  await click('.pp-division li:nth-child(3) input');
  // Every sentence is the task now, so there is no rule left.
  expect(get('.pp-division').textContent).toContain('Lass mindestens eine Stelle für die Regel übrig');
  expect(chosen()).toEqual([]);
  expect(get<HTMLInputElement>('.pp-inspector > .pp-choice input').disabled).toBe(true);
  await click('.pp-division li:nth-child(3) input');
  await rename('.pp-task-title', ' Preis und Münzen ');
  await rename('.pp-rule-title', 'Scheine');
  // An empty title is not saved.
  await rename('.pp-task-title', '  ');
  expect(get<HTMLInputElement>('.pp-task-title').value).toBe('Preis und Münzen');
  await click('.pp-inspector > .pp-choice input');
  await click('.pp-dialog > footer .primary-button');
  await click('.pp-dialog > footer .primary-button');
  expect(sent()).toEqual([{ id: 'card1', priority: 'high', after: [], division: { title: 'Preis und Münzen', ruleTitle: 'Scheine', task: [0, 1] } }]);
});

it('lets a person divide a note without a proposal and keeps the division out of every other type', async () => {
  state = dividedPlan();
  await open(ideaScope);
  await nthCard(3);
  expect(ticks()).toEqual([false, false]);
  expect(get('.pp-division').textContent).toContain('Noch nichts angehakt');
  expect(document.querySelector('.pp-task-title')).toBeNull();
  expect(get<HTMLInputElement>('.pp-inspector > .pp-choice input').disabled).toBe(true);
  await click('.pp-division li:nth-child(1) input');
  expect(get<HTMLInputElement>('.pp-task-title').value).toBe('Der Steg ist lang');
  // The name follows the first ticked sentence until somebody writes another one.
  await click('.pp-division li:nth-child(1) input');
  await click('.pp-division li:nth-child(2) input');
  expect(get<HTMLInputElement>('.pp-task-title').value).toBe('Baue ein Geländer');
  expect(get<HTMLInputElement>('.pp-rule-title').value).toBe(cards[2]!.title);
  await input('.pp-kind', 'task');
  expect(document.querySelector('.pp-division')).toBeNull();
  await click('.pp-inspector > .pp-choice input');
  // Without its sentences, a mixed note still needs another type.
  await nthCard(4);
  expect(document.querySelector('.pp-division')).toBeNull();
  expect(get('.pp-inspector').textContent).toContain('Lege zuerst den Typ fest');
  await click('.pp-dialog > footer .primary-button');
  await click('.pp-dialog > footer .primary-button');
  expect(sent()).toEqual([{ id: 'card2', priority: 'none', after: [] }]);
});

it('starts with the ideas that were chosen before and leaves everything else open', async () => {
  state = { ...initial, ideaColumns };
  await act(async () => root.render(<ProjectPlanningButton scope={ideaScope} language="de" chosen={['card2', 'gone', 'card1']} onApplied={applied} />));
  await click('.pp-open');
  const picked = () => [...document.querySelectorAll('.pp-row')].filter(row => row.querySelector('input:checked')).map(row => cards.find(card => row.textContent!.includes(card.title))!.id);
  expect(picked().sort()).toEqual(['card1', 'card2']);
  // An idea that cannot be planned is not an idea that somebody took in the meantime.
  expect(get('.pp-dialog').textContent).not.toContain('nicht mehr offen');
  await click('.pp-select input:checked');
  const [left] = picked();
  await act(async () => root.render(<ProjectPlanningButton scope={ideaScope} language="de" chosen={['card3']} onApplied={applied} />));
  expect(picked()).toEqual([left]);
  await click('.pp-dialog footer .primary-button');
  expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'start', ideaIds: [left] }));
});

it('never brings an earlier choice back after a transfer', async () => {
  state = { ...initial, ideaColumns };
  await act(async () => root.render(<ProjectPlanningButton scope={ideaScope} language="de" chosen={['card1', 'card2']} onApplied={applied} />));
  await click('.pp-open');
  await click('.pp-select input:checked');
  await click('.pp-transfer-open');
  await click('.pp-destinations button');
  await click('.pp-dialog > footer .primary-button');
  api.mockResolvedValueOnce({ ...initial, digest: 'second', ideaColumns, status: 'applied', created: 1, applied: 1, cardIds: ['a'] });
  await click('.pp-dialog > footer .primary-button');
  expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'transfer' }));
  expect(document.querySelector('.pp-receipt')).not.toBeNull();
  expect(document.querySelectorAll('.pp-select input:checked')).toHaveLength(0);
});

const opened = vi.fn();
async function openForCards() {
  opened.mockClear();
  await act(async () => root.render(<ProjectPlanningButton scope={ideaScope} language="de" onApplied={applied} onOpenCard={opened} />));
  await click('.pp-open');
}

it('takes the last transfer back from its receipt after showing what will leave the board', async () => {
  const kept = { at: '2026-12-22T12:00:00.000Z', stamp: 's1', back: [{ ideaId: 'card0', cardId: 'a', title: cards[0]!.title }], stay: [{ cardId: 'b', title: cards[1]!.title, reason: 'edited' }] };
  const ideaTransfer = vi.fn(async (input: { action: string }) => input.action === 'read' && ideaTransfer.mock.calls.length < 3 ? kept : null);
  Object.assign(window.studio, { ideaTransfer });
  state = columnPlan();
  await openForCards();
  expect(ideaTransfer).not.toHaveBeenCalled();
  await click('.pp-scroll > :nth-child(1) .pp-select input');
  await click('.pp-dialog > footer .primary-button');
  api.mockResolvedValueOnce({ ...initial, digest: 'second', ideaColumns, status: 'applied', created: 2, applied: 2, cardIds: ['a', 'b'] });
  await click('.pp-dialog > footer .primary-button');
  expect(get('.pp-receipt').textContent).toContain('2');
  applied.mockClear();
  await click('.idea-transfer-line button');
  expect(get('.idea-transfer').textContent).toContain(cards[1]!.title);
  expect(opened).not.toHaveBeenCalled();
  let finish = (_: null) => {};
  ideaTransfer.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
  await click('.idea-transfer .primary-button');
  // The dialog stays open until the answer is there.
  expect(get<HTMLButtonElement>('.pp-dialog > header button').disabled).toBe(true);
  state = { ...initial, digest: 'third', ideaColumns };
  await act(async () => finish(null));
  expect(ideaTransfer).toHaveBeenCalledWith({ projectId: ideaScope.projectId, action: 'undo', stamp: 's1', confirmed: true });
  expect(document.querySelector('.pp-receipt')).toBeNull();
  expect(get('.idea-transfer').textContent).toContain('Wieder offen: 1');
  expect(applied).toHaveBeenCalledOnce();
  expect(api).toHaveBeenLastCalledWith({ ...ideaScope, action: 'read' });
  expect(get<HTMLButtonElement>('.pp-dialog > header button').disabled).toBe(false);
  // The next choice starts without the old result.
  await click('.pp-select input');
  await click('.pp-dialog > footer .primary-button');
  expect(document.querySelector('.idea-transfer')).toBeNull();
});

it.each([true, false])('offers no way back where the last transfer cannot be undone or shown', async openable => {
  const last = { at: '2026-12-22T12:00:00.000Z', stamp: 's1', back: [{ ideaId: 'card0', cardId: 'a', title: cards[0]!.title }], stay: [] };
  Object.assign(window.studio, { ideaTransfer: vi.fn(async () => openable ? null : last) });
  state = columnPlan();
  await (openable ? openForCards() : open(ideaScope));
  await click('.pp-scroll > :nth-child(1) .pp-select input');
  await click('.pp-dialog > footer .primary-button');
  api.mockResolvedValueOnce({ ...initial, digest: 'second', ideaColumns, status: 'applied', created: 1, applied: 1, cardIds: ['a'] });
  await click('.pp-dialog > footer .primary-button');
  expect(document.querySelector('.pp-receipt')).not.toBeNull();
  expect(document.querySelector('.idea-transfer')).toBeNull();
});

it('opens a card that has to stay on the board and closes the dialog for it', async () => {
  Object.assign(window.studio, { ideaTransfer: vi.fn(async () => ({ at: '2026-12-22T12:00:00.000Z', stamp: 's1', back: [], stay: [{ cardId: 'b', title: cards[1]!.title, reason: 'used' }] })) });
  state = columnPlan();
  await openForCards();
  await click('.pp-scroll > :nth-child(1) .pp-select input');
  await click('.pp-dialog > footer .primary-button');
  api.mockResolvedValueOnce({ ...initial, digest: 'second', ideaColumns, status: 'applied', created: 1, applied: 1, cardIds: ['b'] });
  await click('.pp-dialog > footer .primary-button');
  await click('.idea-transfer-line button');
  await click('.idea-transfer li button');
  expect(opened).toHaveBeenCalledExactlyOnceWith('b');
  expect(document.querySelector('.pp-dialog')).toBeNull();
});

it('opens the plan with the notes that are ticked in the collection', async () => {
  const notes = cards.map(card => ({ id: card.id, projectId: local.projectId, title: card.title, body: '', category: 'backlog', turns: [], cardId: null, createdAt: '2026-12-22T12:00:00.000Z', updatedAt: '2026-12-22T12:00:00.000Z' }));
  Object.assign(window.studio, { ideas: vi.fn(async () => notes) });
  state = { ...initial, ideaColumns };
  const snapshot = { project: { id: local.projectId }, columns: [], cards: [], agents: [] } as unknown as ProjectSnapshot;
  await act(async () => root.render(<IdeasView snapshot={snapshot} onOpenCard={vi.fn()} onPlanApplied={applied} mutate={async action => action()} language="de" />));
  await click('.ideas-note-select input');
  await click('.ideas-import-actions .pp-open');
  expect(document.querySelectorAll('.pp-select input:checked')).toHaveLength(1);
});

it('names the program that plans and why Claude Code gave no plan', async () => {
  state = { ...initial, status: 'failed', error: 'agent', cause: 'limit', jobId: 'job', jobAgentId: 'B', jobGoal: 'Release' };
  await open(team);
  expect(get('.pp-dialog').textContent).toMatch(/Claude Code.*Nutzungslimit|Nutzungslimit.*Claude Code/);
  expect(get('.pp-dialog').textContent).not.toContain('Der Agent konnte keinen vollständigen Plan erstellen.');
});

it('offers profiles of both programs for planning', async () => {
  state = { ...initial, preferredAgentId: undefined };
  await open(team);
  expect([...get<HTMLSelectElement>('.pp-field select').options].slice(1).map(option => option.textContent))
    .toEqual(['Planner · Codex', 'Second · Claude Code']);
  await act(async () => { const field = get<HTMLSelectElement>('.pp-field select'); field.value = 'B'; field.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(get('.pp-field').textContent).toContain('Claude Code · CLI-Standard');
});
