// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProjectPlanningRequest } from '../../src/shared/project-planning';
import type { TaskTransfer, TaskTransferRequest } from '../../src/shared/idea-task-plan';
import type { StarterCards, StarterCardsCall } from '../../src/shared/starter-pack';
import type { ProjectSnapshot } from '../../src/shared/types';
import { ConversationPlanProvider } from '../../src/renderer/components/ConversationPlan';
import { IdeaTaskPlan, waitingTasks } from '../../src/renderer/components/IdeaTaskPlan';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { questionText } from '../../src/renderer/question-text';

let root: ReturnType<typeof createRoot>, host: HTMLDivElement, restore: Array<() => void>;
const card = (key: string, title: string, after: string[] = []) => ({
  key, title, result: title + ' sichtbar', test: 'Einmal prüfen', priority: 'high', role: 'code', after, later: false,
});
const initial = [card('seat', 'Zum Fensterplatz gehen'), card('ride', 'Am Bahnhof halten', ['seat']),
  card('coffee', 'Kaffee bestellen', ['seat']), card('cup', 'Eine Tasse bekommen', ['coffee'])];

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  restore = (['showModal', 'close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, method);
    Object.defineProperty(HTMLDialogElement.prototype, method, { configurable: true, value() { this.open = method === 'showModal'; } });
    return () => saved ? Object.defineProperty(HTMLDialogElement.prototype, method, saved) : Reflect.deleteProperty(HTMLDialogElement.prototype, method);
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); restore.forEach(undo => undo()); vi.unstubAllGlobals(); });
const button = (text: string) => [...document.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent).startsWith(text))!;
const click = (text: string) => act(async () => button(text).click());
const type = (selector: string, value: string) => act(async () => {
  const field = document.querySelector(selector)!;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});

async function fixture(team: boolean, configured: boolean, recover: (request: TaskTransferRequest) => Promise<TaskTransfer | null> = async () => null) {
  const scope = { projectId: crypto.randomUUID(), ...(team && { team: { workspaceId: 'w', expectedMemberId: 'm' } }) };
  const pageKey = team ? JSON.stringify(['w', scope.projectId, 'm']) : scope.projectId;
  const open = vi.fn(() => true), editWorkflow = vi.fn(), onOpenCard = vi.fn(), onApplied = vi.fn();
  const confirm = vi.fn((_message?: string) => true);
  const inventory = {
    status: 'idle', taskText: 'Gewählte Idee', taskSources: [{ id: 'idea', text: 'Gewählte Idee' }], canPlan: true, canApply: true, digest: 'stamp',
    agents: [{ id: 'manager', name: 'Lou', kind: 'codex', model: 'chosen' }], recipients: { manager: 'exact' },
    profile: configured ? { agentId: 'manager', model: 'project', effort: 'high', origin: team ? 'device' : 'saved' } : undefined,
    ideaColumns: [{ id: 'safe', name: 'To Do' }], taskChanges: undefined as string[] | undefined,
  };
  const api = {
    taskTransfer: vi.fn(recover),
    projectPlanning: vi.fn(async (call: ProjectPlanningRequest) => {
      if (call.action === 'prepareTasks') return { ...inventory };
      if (call.action !== 'draftTasks') throw Error();
      const tasks = call.plan?.tasks.map(node => ({ ...node, later: ['coffee', 'cup'].includes(node.key) })) ?? initial;
      return { ...inventory, status: 'ready', taskPlan: { concept: 'Im Zug', question: '', tasks } };
    }),
    starterCards: vi.fn(async (call: StarterCardsCall): Promise<StarterCards> => ({ cards: call.action !== 'create' ? [] :
      call.cards.map(({ key, title }) => ({ cardId: 'card-' + key, key, title })) })),
    suggestWorkflowPlan: editWorkflow,
  };
  vi.stubGlobal('studio', api); vi.stubGlobal('confirm', confirm);
  const render = (current = scope, language: LanguagePreference = 'de') => act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <ConversationPlanProvider pageKey={pageKey} open={open} workflows={false}>
      <IdeaTaskPlan scope={current} chosen={['idea']} goal="Meine Fahrt" onOpenCard={onOpenCard} onApplied={onApplied} />
    </ConversationPlanProvider>
  </UiLanguageContext.Provider>));
  await render();
  await click('Mit dem Teammanager planen');
  return { ...api, open, onApplied, onOpenCard, confirm, scope, inventory, render };
}

it.each([false, true])('keeps the first decision and the model recipient outside the scrolling fields (team %s)', async team => {
  const f = await fixture(team, false);
  const footer = document.querySelector('.itp-dialog > footer');
  const start = button('Vorschlag anfordern');
  expect(footer).not.toBeNull();
  expect(footer).toBe(start.closest('footer'));
  const source = document.querySelector<HTMLTextAreaElement>('.itp-dialog > .itp-fields[data-initial] > fieldset .itp-talk textarea')!;
  source.scrollIntoView = vi.fn();
  await act(async () => source.focus());
  expect(source.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  expect(button('Selbst planen').closest('footer')).toBe(footer);
  expect(start.disabled).toBe(true);
  await click('Profil auswählen');
  expect(document.activeElement).toBe(document.querySelector('.itp-recipient select'));
  await type('.itp-recipient select', 'manager');
  const recipient = document.getElementById(start.getAttribute('aria-describedby')!);
  expect(recipient?.textContent).toContain('Teammanager · Lou · Codex');
  expect(recipient?.textContent).toContain('Ein Modellaufruf mit deinem Text');
  expect(start.disabled).toBe(false);
  await click('Selbst planen');
  expect(document.querySelector('.itp-first-actions')).toBeNull();
  expect(document.querySelector('.itp-talk')?.textContent).toContain('Bei Änderungen');
  expect(button('Entwurf ändern').closest('.itp-talk')).not.toBeNull();
  expect(f.projectPlanning).toHaveBeenCalledTimes(1);
  expect(f.starterCards).not.toHaveBeenCalled();
});

it.each([
  ['timeout', undefined, 'nicht rechtzeitig fertig'],
  ['offline', undefined, 'Teamserver hat zu lange nicht geantwortet'],
  ['answer', undefined, 'nicht als Plan verwenden'],
  ['reserve', undefined, 'Codex-Reserve'],
  ['agent', 'login', 'Claude Code ist nicht angemeldet'],
  ['agent', undefined, 'Prüfe Profil und Anmeldung'],
] as const)('says what kept the proposal away and leaves the text ready for another try (%s, %s)', async (error, cause, sentence) => {
  const f = await fixture(false, true);
  await type('.itp-talk textarea', 'Eine Bahnfahrt mit Speisewagen');
  f.projectPlanning.mockImplementationOnce(async () => ({ ...f.inventory, status: 'failed', error, cause }));
  await click('Vorschlag anfordern');
  expect(document.querySelector('[role=alert]')?.textContent).toContain(sentence);
  expect(document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')!.value).toBe('Eine Bahnfahrt mit Speisewagen');
  await click('Vorschlag anfordern');
  expect(document.querySelector('[role=alert]')).toBeNull();
  expect(document.querySelector('.itp-dialog')!.textContent).toContain('Zum Fensterplatz gehen');
});

it.each([false, true])('checks program paths locally without running the manager or losing a draft (team %s)', async team => {
  const f = await fixture(team, true);
  await click('Schließen');
  const lookup = Promise.withResolvers<unknown[]>();
  const locateAgents = vi.fn().mockReturnValueOnce(lookup.promise).mockResolvedValue([{ profileId: 'manager', kind: 'codex',
    command: 'local-only', status: 'found', available: true }]);
  Object.assign(window.studio, { locateAgents });
  await click('Mit dem Teammanager planen');
  expect(locateAgents).toHaveBeenCalledExactlyOnceWith({ profileIds: ['manager'], refresh: false });
  expect(button('Vorschlag anfordern').disabled).toBe(true);
  await type('.itp-talk textarea', 'Text bleibt lokal');
  await act(async () => lookup.resolve([{ profileId: 'manager', kind: 'codex', command: 'local-only', status: 'missing', available: false }]));
  expect(document.querySelector('.itp-recipient option:checked')?.textContent).toContain('Programm fehlt');
  expect(document.body.textContent).not.toContain('local-only');
  expect(button('Vorschlag anfordern').disabled).toBe(true);
  expect(button('Selbst planen').disabled).toBe(false);
  expect(document.querySelector('.itp-first-actions')?.textContent).toContain('Du kannst auch ohne Agenten selbst planen.');
  const retry = button('Pfad erneut prüfen');
  retry.focus();
  await click('Pfad erneut prüfen');
  expect(document.activeElement).toBe(retry);
  expect(document.querySelector('.itp-first-actions')?.textContent).toContain('Ein Modellaufruf mit deinem Text');
  expect(locateAgents).toHaveBeenLastCalledWith({ profileIds: ['manager'], refresh: true });
  expect(document.querySelector('.itp-recipient option:checked')?.textContent).toContain('Programm gefunden');
  expect(button('Vorschlag anfordern').disabled).toBe(false);
  expect(f.projectPlanning.mock.calls.every(([call]) => call.action === 'prepareTasks')).toBe(true);
  await click('Vorschlag anfordern');
  expect(f.projectPlanning).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'draftTasks', text: 'Text bleibt lokal' }));
  expect(document.activeElement).toBe(document.querySelector('.itp-node button[aria-pressed=true]'));
  expect(f.starterCards).not.toHaveBeenCalled();
});

it.each(['confirmed', 'retry', 'late'] as const)('waits for the manager to stop, ignores late proposals and retains edits (%s)', async mode => {
  const f = await fixture(false, true);
  type Answer = Awaited<ReturnType<typeof f.projectPlanning>>;
  const reply = Promise.withResolvers<Answer>(), stop = Promise.withResolvers<Answer>();
  f.projectPlanning.mockReturnValueOnce(reply.promise);
  if (mode === 'retry') f.projectPlanning.mockRejectedValueOnce(Error('No reply'));
  f.projectPlanning.mockReturnValueOnce(stop.promise);
  await type('.itp-talk textarea', 'Bitte bewahren');
  await click('Vorschlag anfordern');
  expect(document.activeElement).toBe(button('Anfrage stoppen'));
  expect(button('Vorschlag anfordern').closest('[hidden]')).not.toBeNull();
  expect(button('Selbst planen').matches(':disabled')).toBe(true);
  expect(document.querySelector('.itp-dialog header')?.textContent).not.toContain('Noch nichts gestartet');
  const call = f.projectPlanning.mock.calls.at(-1)![0];
  if (call.action !== 'draftTasks') throw Error();
  if (mode === 'retry') {
    await click('Anfrage stoppen');
    expect(document.querySelector('.itp-dialog [role=alert]')?.textContent).toContain('erneut');
    expect(button('Anfrage stoppen').disabled).toBe(false);
  }
  await act(async () => { const trigger = button('Anfrage stoppen'); trigger.click(); trigger.click(); });
  expect(f.projectPlanning).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'stopTasks', requestId: call.requestId }));
  expect(f.projectPlanning.mock.calls.filter(([op]) => op.action === 'stopTasks')).toHaveLength(mode === 'retry' ? 2 : 1);
  expect(document.body.textContent).toContain('Anfrage wird gestoppt');
  expect(document.body.textContent).not.toContain('Planung gestoppt');
  const stopped = { ...f.inventory, status: 'stopped' };
  await act(async () => { stop.resolve(stopped); });
  expect(button('Vorschlag anfordern').matches(':disabled')).toBe(true);
  await act(async () => { reply.resolve(mode === 'late'
    ? { ...f.inventory, status: 'ready', taskPlan: { concept: 'Im Zug', question: '', tasks: initial } }
    : stopped); });
  expect(document.querySelector('.itp-node')).toBeNull();
  expect(document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')?.value).toBe('Bitte bewahren');
  expect(button('Vorschlag anfordern').disabled).toBe(false);
  expect(document.body.textContent).toContain(mode === 'late' ? 'Antwort verworfen' : 'Planung gestoppt');
  expect(document.querySelector('.itp-message')?.getAttribute('role')).toBe('status');
  expect(document.querySelector('.itp-message button')).toBeNull();
  expect(f.starterCards).not.toHaveBeenCalled();
});

it('explains why a stopped revision needs attention before accepting the unmodified plan', async () => {
  const f = await fixture(false, true);
  await click('Vorschlag anfordern');
  await click('Gespräch');
  await type('.itp-change', 'Keine Bahnhöfe vergessen');
  const reply = Promise.withResolvers<Awaited<ReturnType<typeof f.projectPlanning>>>();
  const stopped = { ...f.inventory, status: 'stopped' };
  f.projectPlanning.mockReturnValueOnce(reply.promise).mockResolvedValueOnce(stopped);
  await click('Entwurf ändern');
  await click('Anfrage stoppen');
  await act(async () => reply.resolve(stopped));
  expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  await click('Bearbeiten');
  await click('Nachricht senden oder leeren');
  const message = document.querySelector<HTMLTextAreaElement>('.itp-change')!;
  expect(document.activeElement).toBe(message);
  expect(message.value).toBe('Keine Bahnhöfe vergessen');
  await type('.itp-change', '');
  expect(document.querySelector('.itp-message')).toBeNull();
  expect(document.querySelector('.itp-repair')).toBeNull();
  expect(button('Ins Kanban übernehmen').disabled).toBe(false);
  expect(f.starterCards).not.toHaveBeenCalled();
  expect(f.projectPlanning.mock.calls.filter(([call]) => call.action === 'draftTasks')).toHaveLength(2);
});

it('points to invalid edits, normalizes pasted lines and draws long links around intervening tasks', async () => {
  const f = await fixture(false, true);
  const items = [...initial, card('end', 'Aussteigen', ['ride', 'cup'])];
  f.projectPlanning.mockResolvedValueOnce({ ...f.inventory, status: 'ready', taskPlan: { concept: 'Im Zug', question: '', tasks: items } });
  await click('Vorschlag anfordern');
  expect(document.querySelectorAll('.itp-map circle')).toHaveLength(5);
  expect(document.querySelectorAll('.itp-map path')).toHaveLength(5);
  expect(document.querySelectorAll('.itp-map path[data-bypass]')).toHaveLength(1);
  await type('.itp-editor textarea[data-field=result]', 'Im Café\n  sitzen\tund bestellen');
  await type('.itp-editor textarea[data-field=test]', 'Kurz\nprüfen');
  await type('.itp-title', 'AM BAHNHOF HALTEN');
  expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  await click('3. Kaffee bestellen');
  const issue = document.querySelector<HTMLButtonElement>('.itp-repair')!;
  expect(issue.textContent).toContain('#1');
  expect(issue.textContent).toContain('Titel bereits vergeben');
  await act(async () => issue.click());
  expect(document.activeElement).toBe(document.querySelector('.itp-title'));
  expect(document.activeElement?.getAttribute('aria-describedby')).toBe(issue.id);
  await type('.itp-title', 'Einsteigen');
  await type('.itp-editor textarea[data-field=test]', ' ');
  expect(document.querySelector('.itp-repair')?.textContent).toContain('Kurzer Test');
  await act(async () => document.querySelector<HTMLButtonElement>('.itp-repair')!.click());
  expect(document.activeElement).toBe(document.querySelector('.itp-editor textarea[data-field=test]'));
  await type('.itp-editor textarea[data-field=test]', 'Kurz\nprüfen');
  expect(document.querySelector('.itp-repair')).toBeNull();
  await click('Ins Kanban übernehmen');
  expect(f.starterCards).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cards: expect.arrayContaining([
    expect.objectContaining({ title: 'Einsteigen', description: expect.stringContaining('Im Café sitzen und bestellen'), criterion: 'Kurz prüfen' }),
    expect.objectContaining({ key: 'end', after: ['ride', 'cup'] }),
  ]) }));
});

it.each([false, true])('previews handoff separately from private discussion and rechecks the selection (team %s)', async team => {
  const f = await fixture(team, true);
  await click('Schließen');
  f.projectPlanning.mockClear();
  function Room({ id }: { id: string }) {
    const [approved, include] = useState<string>();
    const handoff = { discussion: 'Nur hier besprochen', approved, include };
    return <UiLanguageContext.Provider value="de">
      <IdeaTaskPlan scope={f.scope} chosen={[id]} handoff={handoff} />
      <IdeaTaskPlan scope={f.scope} chosen={[id]} inRoom handoff={handoff} />
    </UiLanguageContext.Provider>;
  }
  const render = (id: string) => act(async () => root.render(<Room id={id} />));
  await render('idea');
  const include = () => host.querySelector<HTMLInputElement>('.idea-plan-entry input')!;
  expect(include().checked).toBe(false);
  await act(async () => host.querySelector<HTMLButtonElement>('.idea-plan-entry button')!.click());
  const source = () => document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')!.value;
  expect(source()).toBe('Gewählte Idee');
  expect(document.querySelector('.itp-recipient')?.textContent).toContain('Lou');
  await click('Schließen');
  await act(async () => include().click());
  await render('other');
  expect(include().checked).toBe(false);
  await render('idea');
  expect(include().checked).toBe(false);
  await render('other');
  await act(async () => include().click());
  await click('Mit dem Teammanager planen');
  expect(source()).toBe('Nur hier besprochen\n\nGewählte Idee');
  expect(f.projectPlanning.mock.calls.map(([call]) => call.action)).toEqual(['prepareTasks', 'prepareTasks']);
  await type('.itp-talk textarea', 'Nur der überprüfte Teil');
  await click('Vorschlag anfordern');
  expect(f.projectPlanning.mock.calls.at(-1)![0]).toMatchObject({
    ...f.scope, action: 'draftTasks', ideaIds: ['other'], agentId: 'manager', text: 'Nur der überprüfte Teil',
  });
  expect(f.starterCards).not.toHaveBeenCalled();
  expect(f.suggestWorkflowPlan).not.toHaveBeenCalled();
});

it('keeps an open note and two reviewed selections distinct without changing their previous recipient', async () => {
  const f = await fixture(false, true);
  await click('Schließen');
  f.projectPlanning.mockClear();
  const projectId = f.scope.projectId;
  const ideas = ['a', 'b', 'c'].map(id => ({
    id, projectId, title: 'Idea ' + id, body: 'Text ' + id, category: 'idea',
    turns: id === 'a' ? [{ role: 'user', text: 'Old private note' }] : [],
    cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null, createdAt: '2026-01-01', updatedAt: '2026-01-01',
  }));
  const snapshot = { project: { id: projectId, name: 'Garden', path: '/garden' }, columns: [], cards: [], agents: [
    { id: 'legacy', name: 'Kim', kind: 'claude', command: 'claude', args: [], enabled: true },
  ], sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as unknown as ProjectSnapshot;
  const save = vi.fn(), free = vi.fn();
  let release = () => {}, hold: Promise<void> | undefined;
  vi.stubGlobal('studio', { ...window.studio, ideas: async () => ideas, saveWorkflowAgentSettings: save, conversationAgent: free,
    workflowAgentSettings: async () => ({ agentId: 'legacy', model: null, effort: null }),
    previewIdeaSelection: async ({ ideaIds }: { ideaIds: string[] }) => ({
      projectId, ideas: ideaIds.map(id => ideas.find(item => item.id === id)), previewToken: ideaIds.join(),
    }),
    discussIdeaSelection: async () => { await hold; return { reply: 'Response' }; },
  });
  await act(async () => root.render(<IdeasView snapshot={snapshot} mutate={async call => call()} onOpenCard={f.onOpenCard} />));
  const tap = (css: string) => act(async () => host.querySelector<HTMLElement>(css)!.click());
  const check = (id: string) => tap('[data-idea="' + id + '"] .ideas-note-select input');
  const consent = () => host.querySelector<HTMLInputElement>('.idea-plan-entry input')!;
  const source = () => document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')!.value;
  await tap('[data-idea="a"] .ideas-note-open');
  expect(host.querySelector('.ideas-ask .agent-chip')?.textContent).toBe('Kim · Claude Code');
  expect(consent().checked).toBe(false);
  expect(f.projectPlanning).not.toHaveBeenCalled();
  await tap('.idea-plan-entry button');
  expect(source()).toBe('Gewählte Idee');
  expect(f.projectPlanning.mock.lastCall![0]).toMatchObject({ action: 'prepareTasks', ideaIds: ['a'] });
  await click('Schließen');
  await tap('.idea-plan-entry input');
  await click('Mit dem Teammanager planen');
  expect(source()).toBe('Old private note\n\nGewählte Idee');
  await click('Schließen');
  await check('a');
  for (const id of ['b', 'c']) {
    await check(id);
    expect(consent()).toBeNull();
    await tap('.ideas-selection-discussion > button');
    expect(host.querySelector('.ideas-ask .agent-chip')?.textContent).toBe('Kim · Claude Code');
    await type('.ideas-selection-discussion .ideas-ask textarea', 'Question ' + id);
    await tap('.ideas-ask-send');
    expect(consent().checked).toBe(false);
    await tap('.idea-plan-entry input');
    await click('Mit dem Teammanager planen');
    expect(source()).toBe('Question ' + id + '\n\nResponse\n\nGewählte Idee');
    expect(f.projectPlanning.mock.lastCall![0]).toMatchObject({ action: 'prepareTasks', ideaIds: ['a', id] });
    await click('Schließen');
    await check(id);
  }
  await check('b');
  expect(consent().checked).toBe(false);
  expect(host.querySelector('.ideas-selection-discussion .idea-turns')?.textContent).toContain('Question b');
  const planning = () => [...host.querySelectorAll('button')]
    .filter(button => button.textContent === 'Mit dem Teammanager planen' || button.classList.contains('pp-open'))
    .map(button => button.disabled);
  await tap('.idea-plan-entry input');
  await type('.ideas-selection-discussion .ideas-ask textarea', 'Further question');
  expect(planning()).toEqual([true, true, true, true]);
  hold = new Promise<void>(resolve => { release = resolve; });
  await tap('.ideas-ask-send');
  expect(planning()).toEqual([true, true, true, true]);
  expect(consent().disabled).toBe(true);
  await act(async () => release());
  expect(consent().checked).toBe(false);
  expect(planning()).toEqual([false, false, false, false]);
  expect(save).not.toHaveBeenCalled();
  expect(free).not.toHaveBeenCalled();
  expect(f.starterCards).not.toHaveBeenCalled();
  expect(f.suggestWorkflowPlan).not.toHaveBeenCalled();
});

it('names the limit instead of a failure when more ideas are chosen than one plan takes', async () => {
  const f = await fixture(false, true);
  await click('Schließen');
  f.projectPlanning.mockClear();
  const plan = async (count: number) => {
    await act(async () => root.render(<UiLanguageContext.Provider value="de">
      <IdeaTaskPlan scope={f.scope} chosen={Array.from({ length: count }, (_, index) => 'idea' + index)} />
    </UiLanguageContext.Provider>));
    await click('Mit dem Teammanager planen');
    return document.querySelector('.itp-dialog [role="alert"]')?.textContent;
  };
  expect(await plan(81)).toContain('Bitte kürze die Auswahl oder den Text.');
  expect(f.projectPlanning).not.toHaveBeenCalled();
  await click('Schließen');
  expect(await plan(80)).toBeUndefined();
  expect(f.projectPlanning).toHaveBeenCalledOnce();
});

/** Everything the window held is gone, only what the profile keeps is left. */
async function restartApp(scope: Awaited<ReturnType<typeof fixture>>['scope'], onApplied?: () => void) {
  window.dispatchEvent(new Event('pagehide'));
  await act(async () => root.unmount());
  vi.resetModules();
  const { IdeaTaskPlan: Next } = await import('../../src/renderer/components/IdeaTaskPlan'), { UiLanguageContext: Language } = await import('../../src/renderer/ui-language');
  root = createRoot(host);
  await act(async () => root.render(<Language.Provider value="de"><Next inRoom scope={scope} chosen={['idea']} goal="Meine Fahrt" onApplied={onApplied} /></Language.Provider>));
}

it.each([false, true])('finds a draft again after the app was closed, unless it is meant for a team (team %s)', async team => {
  const f = await fixture(team, true);
  await click('Vorschlag anfordern');
  expect(document.querySelector('.itp-dialog')!.textContent).toContain('Kaffee bestellen');
  await restartApp(f.scope);
  expect(host.textContent!.includes('Dein Entwurf liegt hier bereit. Aufgaben darin: 4')).toBe(!team);
  await click('Mit dem Teammanager planen');
  expect(document.querySelector('.itp-dialog')!.textContent!.includes('Kaffee bestellen')).toBe(!team);
  expect(f.projectPlanning.mock.calls.filter(([call]) => call.action === 'draftTasks')).toHaveLength(1);
});

it('keeps the first project goal in the ordinary room on reopen, scoped to this project', async () => {
  const f = await fixture(false, true);
  await click('Schließen');
  const start = { goal: 'Fahrt im Zug', firstProject: true as const, consumed: vi.fn() };
  const render = (scope: typeof f.scope, first = false) => act(async () => root.render(
    <UiLanguageContext.Provider value="de">
      <IdeaTaskPlan scope={scope} starterPlan={first ? start : undefined} />
    </UiLanguageContext.Provider>));
  const goal = () => document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')!.value;
  await render(f.scope, true);
  expect(start.consumed).toHaveBeenCalledOnce();
  expect(goal()).toContain(start.goal);
  await render(f.scope);
  await type('.itp-talk textarea', 'Fahrt durch den Wald');
  await click('Schließen');
  await click('Mit dem Teammanager planen');
  expect(goal()).toBe('Fahrt durch den Wald');
  await click('Schließen');
  await render({ projectId: crypto.randomUUID() });
  await click('Mit dem Teammanager planen');
  expect(goal()).not.toContain('Fahrt durch den Wald');
  expect(f.projectPlanning.mock.calls.every(([call]) => call.action === 'prepareTasks')).toBe(true);
});

it('says how many tasks wait in a draft, and how many were put aside once the others are cards', async () => {
  const f = await fixture(false, true);
  await click('Schließen');
  await act(async () => root.render(<UiLanguageContext.Provider value="de"><IdeaTaskPlan inRoom scope={f.scope} /></UiLanguageContext.Provider>));
  expect(waitingTasks(f.scope.projectId)).toBe(0);
  await click('Mit dem Teammanager planen');
  await type('.itp-talk textarea', 'Fahrt im Zug');
  await click('Vorschlag anfordern');
  expect(waitingTasks(f.scope.projectId)).toBe(4);
  expect(waitingTasks(crypto.randomUUID())).toBe(0);
  await type('.itp-change', 'Kaffee kommt später');
  await click('Entwurf ändern');
  await click('Ins Kanban übernehmen');
  expect(waitingTasks(f.scope.projectId)).toBe(0);
  await click('Schließen');
  expect(host.textContent).toContain('Zurückgestellte Aufgaben liegen hier bereit: 2');
});

it.each([false, true])('says when a part of the answer was left out (%s)', async missing => {
  const f = await fixture(false, true);
  const taskPlan = { concept: 'Bahnhof', question: '', tasks: [card('gate', missing ? 'Zugang mit […]' : 'Zugang')] };
  f.projectPlanning.mockImplementation(async call => ({ ...f.inventory, ...(call.action === 'draftTasks' && { status: 'ready' as const, taskPlan }) }));
  await click('Vorschlag anfordern');
  expect(document.querySelectorAll('.itp-node')).toHaveLength(1);
  expect(document.querySelector('.itp-talk')!.textContent!.includes('Diese Stelle fehlt im Entwurf.')).toBe(missing);
});

it('selects a complete team stage without writing and saves the full editable draft only on confirmation', async () => {
  const f = await fixture(true, true);
  vi.stubGlobal('studio', { ...window.studio, teamWorkflowPlans: vi.fn() });
  const start = card('start', 'Abfahrt');
  const stops = Array.from({ length: 15 }, (_, i) => card('s' + i, 'Bahnhof ' + i, ['start']));
  const visits = stops.map((item, i) => card('v' + i, 'Besuch ' + i, [item.key]));
  const parked = { ...card('optional', 'Reisebericht'), later: true };
  const proposal = { stage: 'Reise', concept: 'Im Zug', question: '', assumptions: ['Einsteigen'], next: ['Heimweg'],
    tasks: [start, parked, ...stops, ...visits] };
  const current = { ...f.inventory, taskSelection: 'origin', ideaColumns: [...f.inventory.ideaColumns, { id: 'later', name: 'Warteliste' }] };
  const transferId = crypto.randomUUID();
  f.projectPlanning.mockImplementation(async call => {
    if (call.action === 'draftTasks') return { ...current, status: 'ready', taskPlan: proposal };
    if (call.action === 'prepareTasks') return current;
    if (call.action === 'taskSection' && call.operation === 'save') return { ...current, taskSavedId: call.id,
      taskSections: [{ id: call.id, transferId, label: proposal.stage, count: proposal.tasks.length, bound: false }] };
    throw Error();
  });
  await type('.itp-talk select:has(option[value="full"])', 'full');
  await click('Vorschlag anfordern');
  await type('footer select', 'later');
  const first = button('Erste Etappe auswählen (16)');
  first.focus();
  await click('Erste Etappe auswählen');
  expect(document.activeElement).toBe(button('Auswahl wiederherstellen (31)'));
  expect(button('Ins Kanban übernehmen (16)').disabled).toBe(false);
  await click('Auswahl wiederherstellen');
  expect(button('Ins Kanban übernehmen (31)').disabled).toBe(false);
  await click('Erste Etappe auswählen');
  expect(f.projectPlanning).toHaveBeenCalledTimes(2);
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.starterCards).not.toHaveBeenCalled();
  expect(f.open).not.toHaveBeenCalled();
  f.confirm.mockReturnValueOnce(false);
  await click('Ins Kanban übernehmen');
  expect(f.starterCards).not.toHaveBeenCalled();
  expect(f.projectPlanning.mock.calls.some(([call]) => call.action === 'taskSection')).toBe(false);
  await click('Ins Kanban übernehmen');
  const saved = f.projectPlanning.mock.calls.at(-1)?.[0];
  expect(saved).toMatchObject({ action: 'taskSection', operation: 'save', selection: 'origin',
    section: { depth: 'full', text: 'Meine Fahrt\n\nGewählte Idee', plan: { ...proposal,
      tasks: [start, parked, ...stops, ...visits.map(item => ({ ...item, later: true }))] } } });
  expect(f.starterCards).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    columnId: 'later', ordered: true, plan: expect.objectContaining({ id: transferId, sourceIds: ['idea'] }),
    cards: [start, ...stops].map(({ key, title, test, after }) => expect.objectContaining({
      key, title, after, description: expect.stringContaining(test),
    })),
  }));
  expect(button('Workflow planen')).toBeDefined();
  expect(f.open).not.toHaveBeenCalled();
});

it('splits a wide team layer without stranding a fourth template and keeps deferred tasks editable', async () => {
  const f = await fixture(true, true);
  const roots = [card('a', 'Abfahrt'), card('b', 'Fahrplan')];
  const rest = Array.from({ length: 62 }, (_, i) => card('s' + i, 'Bahnhof ' + i, ['a', 'b']));
  f.projectPlanning.mockResolvedValueOnce({ ...f.inventory, status: 'ready',
    taskPlan: { concept: 'Fahrt', question: '', tasks: [...roots, ...rest] } });
  await click('Vorschlag anfordern');
  await click('Erste Etappe auswählen (21)');
  expect(button('Ins Kanban übernehmen (21)').disabled).toBe(false);
  await click('22. Bahnhof 19');
  await type('.itp-title', 'Bahnhof im Wald');
  expect(document.querySelector('.itp-list')?.textContent).toContain('Bahnhof im Wald');
  expect(button('Ins Kanban übernehmen (21)').disabled).toBe(false);
  expect(f.starterCards).not.toHaveBeenCalled();
});

it.each([{ team: true, count: 31 }, { team: true, count: 30 }, { team: false, count: 31 }])(
  'keeps all cards selectable and limits only the team template (team $team, $count cards)', async ({ team, count }) => {
    const f = await fixture(team, true);
    vi.stubGlobal('studio', { ...window.studio, teamWorkflowPlans: vi.fn(), createWorkflow: vi.fn() });
    const tasks = Array.from({ length: count }, (_, i) => card('s' + i, 'Bahnhof ' + i));
    f.projectPlanning.mockResolvedValueOnce({ ...f.inventory, status: 'ready', taskPlan: { concept: 'Fahrt', question: '', tasks } });
    await click('Vorschlag anfordern');
    const over = team && count > 30;
    expect(!!button('Erste Etappe auswählen')).toBe(over);
    if (over) {
      f.confirm.mockReturnValueOnce(false);
      await click('Ins Kanban übernehmen (' + count + ')');
      expect(f.confirm).toHaveBeenLastCalledWith(expect.stringContaining('entfällt die direkte Zuordnung zum Workflow'));
      expect(f.starterCards).not.toHaveBeenCalled();
      expect(button('Erste Etappe auswählen')).toBeDefined();
    }
    await click('Ins Kanban übernehmen (' + count + ')');
    expect(f.starterCards.mock.calls[0]?.[0]).toMatchObject({ cards: tasks.map(({ key }) => ({ key })) });
    expect(!!button('Workflow planen')).toBe(!over);
    expect(document.body.textContent?.includes('Für Agenten wählst du bei „Wer übernimmt?“ eine Rolle.')).toBe(team && !over);
    expect(document.querySelector('.itp-receipt')?.textContent?.includes('höchstens 30 Aufgaben')).toBe(over);
    await click('Erste Aufgabe öffnen');
    expect(f.onOpenCard).toHaveBeenCalledExactlyOnceWith('card-s0');
    expect(f.open).not.toHaveBeenCalled();
  });

it.each(['local', 'team', 'cancel', 'missing', 'wrong'])('identifies only a confirmed saved stage and keeps the next action reachable (%s)', async mode => {
  const f = await fixture(mode === 'team', true);
  await click('Schließen');
  const id = crypto.randomUUID();
  const version = { ...f.inventory, taskSelection: 'key', taskSections: [] };
  f.projectPlanning.mockImplementation(async (call: ProjectPlanningRequest) => {
    if (call.action === 'prepareTasks') return { ...version };
    if (call.action === 'draftTasks') return { ...version, status: 'ready', taskPlan: { concept: 'Im Zug', question: '', tasks: initial } };
    if (call.action !== 'taskSection' || call.operation !== 'save') throw Error();
    const row = { id, transferId: crypto.randomUUID(), label: 'Etappe 1', count: 4, bound: false };
    return { ...version, taskSavedId: mode === 'wrong' ? crypto.randomUUID() : id, taskSections: mode === 'missing' ? [] : [row] };
  });
  await click('Mit dem Teammanager planen');
  await click('Vorschlag anfordern');
  const save = button('Etappe speichern');
  const saved = () => document.querySelector<HTMLElement>('.itp-stage-saved[role="status"]');
  expect(save.disabled).toBe(false);
  expect(saved()).toBeNull();
  save.focus();
  if (mode === 'cancel') f.confirm.mockReturnValueOnce(false);
  await click('Etappe speichern');
  expect(f.starterCards).not.toHaveBeenCalled();
  if (mode === 'cancel') {
    expect(saved()).toBeNull();
    expect(document.activeElement).toBe(save);
    expect(f.projectPlanning.mock.calls.some(([request]) => request.action === 'taskSection')).toBe(false);
    return;
  }
  if (mode === 'missing' || mode === 'wrong') {
    expect(saved()).toBeNull();
    expect(document.querySelector('.itp-message[role="alert"]')).toBe(document.activeElement);
    expect(button('Etappe speichern').disabled).toBe(false);
    return;
  }
  expect(saved()?.textContent).toContain('auf diesem Gerät gespeichert');
  expect(document.activeElement).toBe(saved());
  expect(button('Etappe speichern')).toBeUndefined();
  expect(document.querySelector('.itp-dialog header')?.textContent).toContain('Noch keine Karten angelegt');
  await click('2. Am Bahnhof halten');
  expect(saved()).not.toBeNull();
  await type('.itp-title', 'Zum Gleis gehen');
  expect(saved()).toBeNull();
  expect(button('Etappe speichern').disabled).toBe(false);
  expect(f.starterCards).not.toHaveBeenCalled();
});

it.each(['remove', 'continue', 'edit', 'next', 'depth'])('keeps saved stage identity distinct from further work (%s)', async action => {
  const f = await fixture(false, true);
  await click('Schließen');
  const id = crypto.randomUUID();
  const version = { ...f.inventory, taskSelection: 'key', taskSections: [
    { id, transferId: id, label: 'Etappe 1', count: 4, bound: action === 'remove' || action === 'continue' },
  ] };
  const proposal = { stage: 'Etappe 1', concept: 'Im Zug', question: '', gaps: ['Kosten'], assumptions: ['Einsteigen'],
    next: ['Waldstrecke'], tasks: initial.map(node => ({ ...node, later: ['cup', 'coffee'].includes(node.key) })) };
  f.projectPlanning.mockImplementation(async (call: ProjectPlanningRequest) => {
    if (call.action === 'prepareTasks') return { ...version };
    if (call.action !== 'taskSection') throw Error();
    if (call.operation === 'save') {
      const row = { ...version.taskSections[0]!, id: call.id, transferId: crypto.randomUUID() };
      return { ...version, taskSavedId: call.id, taskSections: [row] };
    }
    if (call.operation === 'remove') return { ...version, taskSections: [] };
    return { ...version, taskSection: { text: 'Ausgangsziel', plan: proposal, depth: 'full' } };
  });
  await click('Mit dem Teammanager planen');
  await click('Etappe 1 (4)');
  expect([...document.querySelectorAll<HTMLSelectElement>('.itp-talk select')].some(item => item.value === 'full')).toBe(true);
  if (action === 'remove') {
    await click('Gespeicherten Entwurf auf diesem Gerät löschen?');
    expect(button('Ins Kanban übernehmen')).toBeUndefined();
    expect(document.querySelector('.itp-map')).toBeNull();
    expect(document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')!.value).not.toContain('Ausgangsziel');
  } else if (action === 'continue') {
    await click('Zurückgestellte Aufgaben bearbeiten');
    expect(document.querySelectorAll('.itp-node')).toHaveLength(2);
    expect(document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')!.value).toContain('Zum Fensterplatz gehen');
    expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  } else if (action === 'depth') {
    expect(document.activeElement).toBe(document.querySelector('.itp-node button[aria-pressed="true"]'));
    expect(document.querySelector('.itp-stage-saved')).not.toBeNull();
    await type('.itp-talk select:has(option[value="full"])', 'quick');
    await click('Ins Kanban übernehmen');
    expect(f.starterCards.mock.calls[0]![0]).toMatchObject({ plan: { id } });
    return;
  } else if (action === 'edit') {
    await type('.itp-title', 'Platz auswählen');
    await click('Ins Kanban übernehmen');
    expect(f.starterCards.mock.calls[0]![0]).toMatchObject({ plan: { id: expect.not.stringMatching(id) } });
    expect(f.projectPlanning.mock.calls.at(-1)?.[0]).toMatchObject({ action: 'taskSection', operation: 'save',
      section: { plan: { next: ['Waldstrecke'], tasks: expect.arrayContaining([expect.objectContaining({ later: true })]) } } });
    expect(f.confirm).toHaveBeenLastCalledWith(expect.stringContaining('auf diesem Gerät gespeichert'));
  } else {
    await click('Waldstrecke');
    const text = document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')!.value;
    for (const included of ['Ausgangsziel', 'Waldstrecke', 'Kosten', 'Einsteigen']) expect(text).toContain(included);
    expect(text).not.toContain('Kaffee bestellen');
    expect(f.projectPlanning.mock.calls.some(([call]) => call.action === 'draftTasks')).toBe(false);
  }
  if (action !== 'edit') expect(f.starterCards).not.toHaveBeenCalled();
});

it('excludes already transferred items when reopening an overlapping draft and leaves the rest unselected', async () => {
  const f = await fixture(false, true);
  await click('Schließen');
  const id = crypto.randomUUID();
  const version = { ...f.inventory, taskSelection: 'key', taskSections: [
    { id, transferId: id, label: 'Etappe 1', count: 4, bound: false },
  ] };
  f.projectPlanning.mockImplementation(async (call: ProjectPlanningRequest) => {
    if (call.action === 'prepareTasks') return { ...version };
    if (call.action !== 'taskSection') throw Error();
    return { ...version, taskIdentity: { transferId: id, bound: false, reserved: initial.slice(0, 2).map(t => t.key) },
      taskSection: { text: 'Ausgangsziel', plan: { concept: 'Im Zug', question: '', tasks: initial }, depth: 'full' } };
  });
  await click('Mit dem Teammanager planen');
  await click('Etappe 1 (4)');
  expect(host.ownerDocument.body.textContent).toContain('Schon übertragen');
  expect(button('Ins Kanban übernehmen')).toBeUndefined();
  await click('Zurückgestellte Aufgaben bearbeiten');
  expect(document.querySelectorAll('.itp-node')).toHaveLength(2);
  expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  expect(f.starterCards).not.toHaveBeenCalled();
});

it.each(['interrupted', 'lost reply'])('reads the team order status on the first failure and waits for confirmation (%s)', async mode => {
  const f = await fixture(true, true);
  await click('Vorschlag anfordern');
  const writing = Promise.withResolvers<StarterCards>();
  f.starterCards.mockReturnValueOnce(writing.promise);
  await click('Ins Kanban übernehmen');
  expect(document.body.textContent).toContain('Branchloom überträgt die Karten');
  expect(document.body.textContent).not.toContain('Noch keine Karten angelegt');
  const call = f.starterCards.mock.calls[0]![0];
  if (call.action !== 'create' || !call.plan) throw Error();
  const planId = call.plan.id, deliveryId = crypto.randomUUID();
  f.taskTransfer.mockResolvedValueOnce({ state: 'pending', planId, deliveryId, orderPending: true, titles: call.cards.map(c => c.title) });
  await act(async () => {
    if (mode === 'lost reply') writing.reject(Error('Lost reply'));
    else writing.resolve({ cards: call.cards.map(({ key, title }) => ({ key, title, cardId: 'made-' + key })), unordered: true });
  });
  expect(f.taskTransfer.mock.calls.map(([call]) => call.action)).toEqual(['read', 'read']);
  expect(document.querySelector('.itp-receipt')?.textContent).toContain('Die Reihenfolge ist noch nicht bestätigt');
  expect(document.activeElement).toBe(document.querySelector('.itp-receipt [role=status]'));
  expect(button('Übernahme fortsetzen').disabled).toBe(false);
  expect(button('Ergänzung beiseitelegen')).toBeUndefined();
  f.confirm.mockReturnValueOnce(false);
  await click('Reihenfolge selbst festlegen');
  expect(f.confirm.mock.calls.at(-1)?.[0]).toContain('Karten und vorhandenen Verbindungen bleiben erhalten');
  expect(f.confirm.mock.calls.at(-1)?.[0]).toContain('fügt fehlende Verbindungen nicht mehr hinzu');
  expect(f.taskTransfer).toHaveBeenCalledTimes(2);
  expect(f.onApplied).not.toHaveBeenCalled();
  await click('Reihenfolge selbst festlegen');
  expect(f.taskTransfer).toHaveBeenLastCalledWith({ ...f.scope, action: 'keepCards', planId, deliveryId, confirmed: true });
  expect(f.taskTransfer).toHaveBeenCalledTimes(3);
  expect(f.starterCards).toHaveBeenCalledOnce();
  expect(f.onApplied).toHaveBeenCalledOnce();
  expect(document.querySelector('.itp-receipt')?.textContent).toContain('Übernahme beendet');
  expect(button('Übernahme fortsetzen')).toBeUndefined();
  await click('Zurück zum Entwurf');
  expect(button('Vorschlag anfordern').disabled).toBe(false);
  expect(button('Übernahme fortsetzen')).toBeUndefined();
});

it('rechecks the order after an uncertain decision and never repeats it without another confirmation', async () => {
  const planId = crypto.randomUUID(), deliveryId = crypto.randomUUID();
  const f = await fixture(true, true, async input => {
    if (input.action === 'read') return { state: 'pending', planId, deliveryId, orderPending: true, titles: ['A', 'B'] };
    if (input.action === 'resume') return { state: 'complete', planId, cardIds: ['a', 'b'] };
    throw Error('Private error');
  });
  await click('Reihenfolge selbst festlegen');
  expect(f.taskTransfer.mock.calls.map(([call]) => call.action)).toEqual(['read', 'keepCards', 'read']);
  expect(document.querySelector('.itp-dialog [role=alert]')?.textContent).toContain('nicht bestätigt');
  expect(document.body.textContent).not.toContain('Private error');
  expect(f.onApplied).not.toHaveBeenCalled();
  await click('Übernahme fortsetzen');
  expect(f.taskTransfer).toHaveBeenLastCalledWith({ ...f.scope, action: 'resume', planId, deliveryId });
  expect(f.onApplied).toHaveBeenCalledOnce();
  expect(f.starterCards).not.toHaveBeenCalled();
});

it.each(['partial', 'local', 'append', 'no delivery'])('offers no manual exit without a confirmed team order (%s)', async mode => {
  const planId = crypto.randomUUID();
  const f = await fixture(mode !== 'local', true, async () => ({ state: 'pending', planId, titles: ['A', 'B'],
    ...(mode !== 'partial' && { orderPending: true as const }), ...(mode === 'append' && { appended: true as const }),
    ...(mode !== 'no delivery' && { deliveryId: crypto.randomUUID() }) }));
  expect(button('Reihenfolge selbst festlegen')).toBeUndefined();
  expect(button('Übernahme fortsetzen').disabled).toBe(false);
  if (mode === 'append') expect(button('Ergänzung beiseitelegen')).toBeDefined();
  expect(f.taskTransfer).toHaveBeenCalledOnce();
  expect(f.starterCards).not.toHaveBeenCalled();
});

it('hides an unconfirmed order when a refresh no longer grants access to the same plan', async () => {
  const planId = crypto.randomUUID(), deliveryId = crypto.randomUUID();
  const f = await fixture(true, true, async () => ({ state: 'pending', planId, deliveryId, orderPending: true, titles: ['Original'] }));
  f.taskTransfer.mockRejectedValueOnce(Error('No reply')).mockResolvedValueOnce({
    state: 'pending', planId: crypto.randomUUID(), deliveryId, orderPending: true, titles: ['Different'],
  });
  await click('Reihenfolge selbst festlegen');
  expect(f.taskTransfer.mock.calls.map(([call]) => call.action)).toEqual(['read', 'keepCards', 'read']);
  expect(document.querySelector('.itp-receipt')).toBeNull();
  expect(document.body.textContent).not.toMatch(/Original|Different|Übernahme beendet/);
  expect(button('Reihenfolge selbst festlegen')).toBeUndefined();
  expect(f.onApplied).not.toHaveBeenCalled();
});

it('drops an order read that finishes after switching team members', async () => {
  const f = await fixture(true, true);
  await click('Vorschlag anfordern');
  const reading = Promise.withResolvers<TaskTransfer | null>();
  f.taskTransfer.mockReturnValueOnce(reading.promise);
  f.starterCards.mockRejectedValueOnce(Error('No reply'));
  await click('Ins Kanban übernehmen');
  const submitted = f.starterCards.mock.calls[0]![0];
  if (submitted.action !== 'create' || !submitted.plan) throw Error();
  const planId = submitted.plan.id;
  expect(f.taskTransfer).toHaveBeenCalledTimes(2);
  await f.render({ ...f.scope, team: { ...f.scope.team!, expectedMemberId: 'other' } });
  await act(async () => reading.resolve({ state: 'pending', planId, deliveryId: crypto.randomUUID(), orderPending: true, titles: ['Original'] }));
  expect(document.querySelector('.itp-dialog')).toBeNull();
  expect(f.taskTransfer.mock.calls.map(([call]) => call.action)).toEqual(['read', 'read']);
  expect(f.onApplied).not.toHaveBeenCalled();
});

it('asks before setting aside only the active addition and explains an unconfirmed stop', async () => {
  const planId = crypto.randomUUID(), deliveryId = crypto.randomUUID();
  let waiting = true;
  const f = await fixture(true, true, async input => {
    if (input.action === 'read') return waiting ? { state: 'pending', planId, deliveryId, appended: true, titles: ['Lamp'] } : null;
    if (input.action !== 'setAside') throw Error();
    waiting = false;
    return { state: 'aside', planId, appended: true, status: 'uncertain' };
  });
  f.confirm.mockReturnValueOnce(false);
  await click('Ergänzung beiseitelegen');
  expect(f.taskTransfer).toHaveBeenCalledOnce();
  await click('Ergänzung beiseitelegen');
  expect(f.taskTransfer).toHaveBeenLastCalledWith({ ...f.scope, action: 'setAside', planId, deliveryId, confirmed: true });
  expect(document.querySelector('.itp-receipt')?.textContent).toContain('Diese Aufgabe bleibt reserviert');
  expect(f.starterCards).not.toHaveBeenCalled();
  await click('Zurück zum Entwurf');
  expect(f.projectPlanning).toHaveBeenCalledOnce();
});

it('shows a saved receipt in a fresh window and only acknowledges it when the person acts', async () => {
  const planId = crypto.randomUUID();
  const f = await fixture(false, true, async input => input.action === 'read'
    ? { state: 'complete', planId, cardIds: ['first', 'second'] } : null);
  expect(f.taskTransfer).toHaveBeenCalledExactlyOnceWith({ ...f.scope, action: 'read' });
  expect(document.querySelector('.itp-receipt')?.textContent).toContain('Karten angelegt (2)');
  expect(f.projectPlanning).not.toHaveBeenCalled();
  expect(f.starterCards).not.toHaveBeenCalled();
  await click('Erste Aufgabe öffnen');
  expect(f.taskTransfer).toHaveBeenLastCalledWith({ ...f.scope, action: 'acknowledge', planId });
  expect(f.onOpenCard).toHaveBeenCalledExactlyOnceWith('first');
});

const restButton = 'Zurückgestellte Aufgaben bearbeiten (2)';
const restBox = (key: string) => document.querySelector<HTMLInputElement>('.itp-node input[data-task="' + key + '"]')!;
const selectRest = (key: string) => act(async () => restBox(key).click());
const selectionSummary = () => document.querySelector('.itp-dialog > header small[aria-live="polite"]')?.textContent;

it('distinguishes all 19 tasks from the 11 without prerequisites and updates both counts for the selection', async () => {
  const f = await fixture(true, true);
  const tasks = Array.from({ length: 19 }, (_, i) => card('t' + i, 'Bahnhof ' + i, i < 11 ? [] : ['t0', 't1']));
  tasks[10]!.role = 'manual';
  f.projectPlanning.mockResolvedValueOnce({ ...f.inventory, status: 'ready', taskPlan: { concept: 'Fahrt', question: '', tasks } });
  await click('Vorschlag anfordern');
  expect(selectionSummary()).toBe('19 von 19 ausgewählt · 11 ohne Vorgänger · 8 mit Vorgängern');
  expect(document.querySelector('.itp-dialog > header')?.textContent).toContain('Beim Übernehmen startet kein Agent.');
  await selectRest('t0');
  expect(selectionSummary()).toBe('10 von 19 ausgewählt · 10 ohne Vorgänger · 0 mit Vorgängern');
  expect(button('Ins Kanban übernehmen (10)').disabled).toBe(false);
  await selectRest('t11');
  expect(selectionSummary()).toBe('11 von 19 ausgewählt · 10 ohne Vorgänger · 1 mit Vorgängern');
  expect(button('Ins Kanban übernehmen (11)').disabled).toBe(true);
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.starterCards).not.toHaveBeenCalled();
});

it('translates the draft counts and keeps the total when the selection is empty', async () => {
  const f = await fixture(false, true);
  expect(selectionSummary()).toBeUndefined();
  await click('Vorschlag anfordern');
  for (const [language, counts, notice] of [
    ['en', '4 of 4 selected · 1 without prerequisites · 3 with prerequisites', 'Adding cards doesn’t start any agents.'],
    ['fr', '4 sur 4 sélectionnées · 1 sans prérequis · 3 avec prérequis', 'L’ajout de cartes ne lance aucun agent.'],
    ['zh-CN', '已选 4 项，共 4 项 · 1 项无前置任务 · 3 项有前置任务', '添加卡片不会启动智能体。'],
    ['ru', 'Выбрано 4 из 4 · 1 без зависимостей · 3 с зависимостями', 'При добавлении карточек агенты не запускаются.'],
  ] as const) {
    await f.render(f.scope, language);
    expect(selectionSummary()).toBe(counts);
    expect(document.querySelector('.itp-dialog > header')?.textContent).toContain(notice);
  }
  await f.render();
  await selectRest('seat');
  expect(selectionSummary()).toBe('0 von 4 ausgewählt');
  expect(button('Ins Kanban übernehmen (0)').disabled).toBe(true);
  expect(f.starterCards).not.toHaveBeenCalled();
});

async function splitReceipt(restarted = true) {
  const planId = crypto.randomUUID(), cardId = crypto.randomUUID(), id = crypto.randomUUID();
  const receipt = { state: 'complete' as const, planId, cardIds: [cardId], deferredCount: 2 };
  let unseen = restarted;
  const f = await fixture(restarted, true, async input => {
    if (input.action === 'read') return unseen ? receipt : null;
    if (input.action !== 'acknowledge' || input.planId !== planId) throw Error();
    unseen = false;
    return null;
  });
  const first = initial[0]!, ride = { ...initial[1]!, later: true };
  const coffee = { ...initial[2]!, after: ['seat', 'ride'], later: true };
  const plan = { concept: 'Im Zug', question: '', tasks: [first, ride, coffee] };
  const section = { id, transferId: planId, bound: restarted, label: first.title, count: 3 };
  const page = { ...f.inventory, taskSelection: 'chosen', taskSections: [section] };
  const original = { key: first.key, cardId, revision: 4, currentTitle: 'Fensterplatz links' };
  const opened = { ...page, taskIdentity: { transferId: planId, bound: true, reserved: [first.key], applied: [original] },
    taskSection: { plan, depth: 'full', text: 'Ausgangsziel' } };
  const refs = [ride, coffee].map(item => ({ child: item.key, key: first.key, title: first.title, transferId: planId, cardId }));
  const live = refs.map(ref => ({ ...ref, currentTitle: original.currentTitle, revision: original.revision }));
  const checked: { ancestors: typeof refs } = { ancestors: live };
  f.projectPlanning.mockImplementation(async call => {
    if (call.action === 'prepareTasks') return call.checkPlan ? { ...page,
      taskSection: { ...opened.taskSection, plan: call.checkPlan, ancestors: checked.ancestors } } : page;
    if (call.action === 'taskSection' && call.operation === 'open' && call.id === id) return opened;
    if (!restarted && call.action === 'draftTasks') return { ...page, status: 'ready', taskPlan: plan };
    if (!restarted && call.action === 'taskSection' && call.operation === 'save') return { ...page, taskSavedId: id };
    throw Error();
  });
  if (!restarted) {
    await click('Vorschlag anfordern');
    f.starterCards.mockResolvedValueOnce({ cards: [{ key: first.key, title: first.title, cardId }] });
    await click('Ins Kanban übernehmen (1)');
    expect(f.starterCards).toHaveBeenCalledOnce();
    section.bound = true;
    f.confirm.mockClear();
    f.starterCards.mockClear();
  }
  return { ...f, planId, id, cardId, page, opened, checked, refs, live };
}

it('selects only a bounded prefix of a wide team continuation and leaves internal prerequisites in place', async () => {
  const f = await fixture(true, true);
  await click('Schließen');
  const id = crypto.randomUUID(), transferId = crypto.randomUUID();
  const early = Array.from({ length: 21 }, (_, i) => card('s' + i, 'Bahnhof ' + i));
  const later = Array.from({ length: 43 }, (_, i) => ({ ...card('r' + i, 'Reise ' + i, i ? ['r0'] : []), later: true }));
  const page = { ...f.inventory, taskSelection: 'key', taskSections: [
    { id, transferId, label: 'Bahnhöfe', count: 64, bound: true },
  ] };
  f.projectPlanning.mockImplementation(async call => {
    if (call.action === 'prepareTasks') return page;
    if (call.action !== 'taskSection' || call.operation !== 'open') throw Error();
    return { ...page, taskIdentity: { transferId, bound: true, reserved: early.map(row => row.key),
      applied: early.map(({ key }) => ({ key, cardId: crypto.randomUUID() })) },
      taskSection: { text: 'Zug', plan: { concept: 'Fahrt', question: '', tasks: [...early, ...later] }, depth: 'full' } };
  });
  await click('Mit dem Teammanager planen');
  await click('Bahnhöfe (64)');
  await click('Zurückgestellte Aufgaben bearbeiten (43)');
  expect(document.activeElement).toBe(document.querySelector('.itp-node button[aria-pressed=true]'));
  const next = button('Nächste Etappe auswählen (22)');
  next.focus();
  await click('Nächste Etappe auswählen');
  expect(document.activeElement).toBe(button('Auswahl aufheben'));
  expect(document.querySelectorAll('.itp-node input:checked')).toHaveLength(22);
  expect(restBox('r0').checked).toBe(true);
  expect(restBox('r21').checked).toBe(true);
  expect(restBox('r22').checked).toBe(false);
  expect(button('Ins Kanban übernehmen (22)').disabled).toBe(false);
  await click('Auswahl aufheben');
  await selectRest('r21');
  expect(button('Ins Kanban übernehmen (1)').disabled).toBe(true);
  expect(button('Nächste Etappe auswählen')).toBeUndefined();
  expect(f.starterCards).not.toHaveBeenCalled();
  expect(f.taskTransfer.mock.calls.every(([call]) => call.action === 'read')).toBe(true);
});

it('offers a reversible local stage with earlier dependencies before any write', async () => {
  const f = await splitReceipt(false);
  await click(restButton);
  expect(document.querySelector('.itp-dialog header')?.textContent).toContain('Wähle die Aufgaben für die nächste Etappe.');
  expect(selectionSummary()).toBe('Nächste Etappe · 0 von 2 ausgewählt');
  expect(button('Ins Kanban übernehmen (0)').disabled).toBe(true);
  await click('Nächste Etappe auswählen (2)');
  expect(selectionSummary()).toBe('Nächste Etappe · 2 von 2 ausgewählt · 0 ohne Vorgänger · 2 mit Vorgängern');
  expect(button('Ins Kanban übernehmen (2)').disabled).toBe(false);
  expect(document.querySelectorAll('.itp-ancestors dd > bdi')).toHaveLength(2);
  await click('Auswahl aufheben');
  expect(document.querySelector('.itp-node input:checked, .itp-ancestors')).toBeNull();
  await selectRest('ride');
  expect(selectionSummary()).toBe('Nächste Etappe · 1 von 2 ausgewählt · 0 ohne Vorgänger · 1 mit Vorgängern');
  expect(button('Nächste Etappe auswählen')).toBeUndefined();
  expect(restBox('coffee').checked).toBe(false);
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.starterCards).not.toHaveBeenCalled();
});

it('rechecks earlier card access after selecting a complete continuation', async () => {
  const f = await splitReceipt();
  await click(restButton);
  await click('Nächste Etappe auswählen (2)');
  expect(button('Ins Kanban übernehmen (2)').disabled).toBe(false);
  f.checked.ancestors = f.refs;
  await click('Ins Kanban übernehmen (2)');
  expect(document.querySelector('.itp-ancestors [role=alert]')).not.toBeNull();
  expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.starterCards).not.toHaveBeenCalled();
});

it.each([false, true])('continues the exact receipt without selecting or duplicating cards (fresh window %s)', async restarted => {
  const f = await splitReceipt(restarted);
  if (restarted) expect(f.projectPlanning).not.toHaveBeenCalled();
  await click(restButton);
  expect(f.projectPlanning).toHaveBeenLastCalledWith({ ...f.scope, action: 'taskSection', operation: 'open',
    source: 'ideas', ideaIds: ['idea'], selection: 'chosen', id: f.id });
  expect(f.taskTransfer.mock.calls.map(([call]) => call.action)).toEqual(['read', 'acknowledge']);
  expect(f.taskTransfer).toHaveBeenLastCalledWith({ ...f.scope, action: 'acknowledge', planId: f.planId });
  expect(document.querySelectorAll('.itp-node')).toHaveLength(2);
  expect(document.querySelector('.itp-node input:checked, .itp-ancestors')).toBeNull();
  expect([...document.querySelectorAll('.itp-node button > span')].map(el => el.textContent))
    .toEqual(['Wartet auf Fensterplatz links', 'Wartet auf Am Bahnhof halten (#1), Fensterplatz links']);
  expect(button('Ins Kanban übernehmen (0)').disabled).toBe(true);
  await selectRest('coffee');
  expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  await act(async () => document.querySelector<HTMLButtonElement>('.itp-missing button')!.click());
  expect(restBox('ride').checked).toBe(true);
  expect(document.querySelector('.itp-list')?.textContent).not.toContain('Kann zuerst beginnen');
  expect([...document.querySelectorAll('.itp-ancestors dd > bdi')].map(el => el.textContent))
    .toEqual(['Fensterplatz links', 'Fensterplatz links']);
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.starterCards).not.toHaveBeenCalled();
  await click('Ins Kanban übernehmen (2)');
  const preflight = f.projectPlanning.mock.calls.at(-1)?.[0];
  expect(preflight?.action === 'prepareTasks' && preflight.checkAncestors).toEqual(f.refs);
  expect(f.confirm).toHaveBeenCalledOnce();
  const existing = [{ cardId: f.cardId, revision: 4 }];
  expect(f.starterCards).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'create', ...f.scope, cards: [
    expect.objectContaining({ key: 'ride', after: [], existing }),
    expect.objectContaining({ key: 'coffee', after: ['ride'], existing }),
  ] }));
  const wait = document.querySelector('.itp-created li:nth-child(2) small');
  expect(wait?.textContent).toBe('Wartet auf Am Bahnhof halten (#1), Fensterplatz links');
  expect([...wait!.querySelectorAll('bdi')].map(item => item.textContent)).toEqual(['Am Bahnhof halten (#1)', 'Fensterplatz links']);
});

it.each(['selection', 'ambiguous', 'other receipt', 'wrong key'])('does not acknowledge the wrong deferred plan (%s)', async reason => {
  const f = await splitReceipt();
  if (reason === 'selection') f.opened.taskSelection = 'new-choice';
  if (reason === 'ambiguous') f.page.taskSections.push({ ...f.page.taskSections[0]!, id: crypto.randomUUID() });
  if (reason === 'other receipt') f.opened.taskIdentity.applied[0]!.cardId = crypto.randomUUID();
  if (reason === 'wrong key') f.opened.taskIdentity.applied[0]!.key = 'other';
  await click(restButton);
  expect(f.taskTransfer).toHaveBeenCalledExactlyOnceWith({ ...f.scope, action: 'read' });
  expect(document.querySelector('.itp-node')).toBeNull();
  expect(button(restButton)).toBeDefined();
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.starterCards).not.toHaveBeenCalled();
});

it.each(['revoked', 'missing edge'])('keeps an unavailable prior card visible and blocks confirmation (%s)', async reason => {
  const f = await splitReceipt();
  await click(restButton);
  await selectRest('ride');
  await selectRest('coffee');
  f.checked.ancestors = reason === 'revoked' ? f.refs : f.live.slice(0, 1);
  await click('Ins Kanban übernehmen (2)');
  expect(f.projectPlanning.mock.calls.at(-1)?.[0]).toMatchObject({ action: 'prepareTasks', checkAncestors: f.refs });
  expect(document.querySelectorAll('.itp-ancestors dt')).toHaveLength(2);
  expect(document.querySelector('.itp-ancestors [role=alert]')).not.toBeNull();
  expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  await click('Schließen'); await click('Mit dem Teammanager planen');
  expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.starterCards).not.toHaveBeenCalled();
});

it.each(['same title', 'reactivated', 'reversed'])('protects prior links while allowing changes within the rest (%s)', async mode => {
  const f = await splitReceipt();
  await click(restButton);
  await selectRest('ride');
  expect(button('Vorhandene Karte ergänzen')).toBeUndefined();
  if (mode !== 'same title') await selectRest('coffee');
  if (mode === 'reactivated') await selectRest('coffee'); // Explicitly defer the reviewed task.
  const ride = card(mode === 'same title' ? 'new' : 'ride', initial[1]!.title, mode === 'reversed' ? ['coffee'] : []);
  const coffee = card('coffee', initial[2]!.title, mode === 'reversed' ? [] : [ride.key]);
  f.projectPlanning.mockResolvedValueOnce({ ...f.inventory, status: 'ready',
    taskPlan: { concept: 'Rückfahrt', question: '', tasks: [ride, coffee] } });
  await type('.itp-change', 'Bitte die Rückfahrt berücksichtigen');
  await click('Entwurf ändern');
  expect(f.projectPlanning.mock.calls.at(-1)?.[0].action).toBe('draftTasks');
  expect(f.starterCards).not.toHaveBeenCalled();
  if (mode !== 'reversed') {
    expect(restBox('ride').checked).toBe(true);
    expect(restBox('coffee').checked).toBe(false);
    expect(button('Vorhandene Karte ergänzen')).toBeUndefined();
    expect(document.querySelectorAll('.itp-ancestors dt')).toHaveLength(1);
    if (mode === 'same title') {
      expect(document.querySelector('.itp-dialog [role=alert]')).not.toBeNull();
      expect(button('Ins Kanban übernehmen').disabled).toBe(true);
    } else expect(document.querySelector('.itp-talk')?.textContent).toContain('Rückfahrt');
    expect(f.confirm).not.toHaveBeenCalled();
    return;
  }
  await click('Ins Kanban übernehmen (2)');
  const existing = [{ cardId: f.cardId, revision: 4 }];
  expect(f.starterCards).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cards: [
    expect.objectContaining({ key: 'coffee', after: [], existing }),
    expect.objectContaining({ key: 'ride', after: ['coffee'], existing }),
  ] }));
  expect(document.querySelector('.itp-created li:nth-child(2) small')?.textContent)
    .toBe('Wartet auf Kaffee bestellen (#1), Fensterplatz links');
});

it.each([false, true])('previews an addition without disclosing the conversation or changing a card before confirmation (team %s)', async team => {
  const f = await fixture(team, true), cardId = crypto.randomUUID();
  f.projectPlanning.mockResolvedValueOnce({ ...f.inventory, status: 'ready',
    taskPlan: { concept: 'Im Zug', question: '', tasks: [initial[0]!] } });
  await click('Vorschlag anfordern');
  const target = { id: cardId, columnId: 'safe', revision: 3, source: 'stamp', board: 'board' };
  f.starterCards.mockImplementation(async call => {
    if (call.action === 'targets') return !call.cardId ? { cards: [], targets: [{ id: cardId, column: 'To Do', title: 'Reise löschen?' }] }
      : { cards: [], preview: { title: 'Reise löschen?', description: 'Schon geplant', target } };
    if (call.action !== 'create') throw Error();
    return { cards: call.cards.map(({ key, title }) => ({ key, title, cardId })) };
  });
  await click('Vorhandene Karte ergänzen');
  expect(document.activeElement).toBe(document.querySelector('.itp-target select'));
  expect(button('Beschreibung ergänzen').disabled).toBe(true);
  await type('.itp-target select', cardId);
  expect(document.querySelector('.itp-existing')?.textContent).toBe('Schon geplant');
  const addition = document.querySelector('.itp-target ins')?.textContent;
  expect(addition).toContain('Kurzer Test · Einmal prüfen');
  expect(JSON.stringify(f.starterCards.mock.calls)).not.toMatch(/Fensterplatz|Meine Fahrt/);
  f.confirm.mockReturnValueOnce(false);
  await click('Beschreibung ergänzen');
  const prompt = questionText(f.confirm.mock.calls.at(-1)![0]!, 'de');
  expect(prompt).toMatchObject({ title: 'Diesen Text an die Beschreibung der Karte anhängen?', yes: 'Anhängen', danger: false });
  expect(prompt.detail).toContain('To Do · Reise löschen?');
  expect(f.confirm).toHaveBeenLastCalledWith(expect.stringContaining('Diesen Text an die Beschreibung'));
  expect(f.confirm).not.toHaveBeenLastCalledWith(expect.stringContaining('Karten anlegen'));
  expect(f.starterCards.mock.calls.some(([request]) => request.action === 'create')).toBe(false);
  await click('Beschreibung ergänzen');
  expect(f.starterCards.mock.calls.at(-1)?.[0]).toMatchObject({ action: 'create', plan: { append: target, confirmed: true },
    cards: [{ description: addition }] });
  const appended = f.starterCards.mock.calls.at(-1)![0];
  if (appended.action !== 'create') throw Error('Expected a confirmed addition');
  expect(appended.cards[0]).not.toHaveProperty('criterion');
  expect(JSON.stringify(f.starterCards.mock.calls)).not.toMatch(/Meine Fahrt|Schon geplant/);
  expect(document.querySelector('#itp-heading')?.textContent).toBe('Beschreibung ergänzt');
  expect(f.onApplied).toHaveBeenCalledOnce();
  await click('Karte öffnen');
  expect(f.onOpenCard).toHaveBeenCalledExactlyOnceWith(cardId);
});

it('does not present protected text as an empty description or offer to overwrite it', async () => {
  const f = await fixture(true, true);
  f.projectPlanning.mockResolvedValueOnce({ ...f.inventory, status: 'ready',
    taskPlan: { concept: 'Im Zug', question: '', tasks: [initial[0]!] } });
  await click('Vorschlag anfordern');
  f.starterCards.mockResolvedValueOnce({ cards: [], unsupported: true });
  await click('Vorhandene Karte ergänzen');
  expect(document.querySelector('.itp-target [role="alert"]')?.textContent).toContain('Teamserver');
  expect(button('Beschreibung ergänzen').disabled).toBe(true);
  await click('Zurück zum Entwurf');
  f.starterCards.mockResolvedValueOnce({ cards: [], targets: [{ id: 'one', title: 'Route', column: 'To Do' }] })
    .mockResolvedValueOnce({ cards: [], protected: true });
  await click('Vorhandene Karte ergänzen');
  await type('.itp-target select', 'one');
  expect(document.querySelector('.itp-target [role="alert"]')?.textContent).toContain('vollständige Beschreibung');
  expect(document.querySelector('.itp-existing')).toBeNull();
  expect(button('Beschreibung ergänzen').disabled).toBe(true);
  await click('Zurück zum Entwurf');
  expect(document.querySelectorAll('.itp-node')).toHaveLength(1);
});

it('clears the preview while switching cards and requires another review when the board changes', async () => {
  const f = await fixture(false, true);
  f.projectPlanning.mockResolvedValueOnce({ ...f.inventory, status: 'ready',
    taskPlan: { concept: 'Im Zug', question: '', tasks: [initial[0]!] } });
  await click('Vorschlag anfordern');
  const entry = (id: string) => ({ id, title: id, column: 'To Do' });
  const preview = (id: string) => ({ cards: [], preview: { title: id, description: id + ' note',
    target: { id, columnId: 'safe', source: 'stamp', board: 'inventory', revision: 1 } } });
  let resolve!: (value: StarterCards) => void;
  f.starterCards.mockResolvedValueOnce({ cards: [], targets: [entry('one'), entry('two')] })
    .mockResolvedValueOnce(preview('one'))
    .mockImplementationOnce(() => new Promise<StarterCards>(done => { resolve = done; }));
  await click('Vorhandene Karte ergänzen');
  await type('.itp-target select', 'one');
  expect(document.querySelector('.itp-existing')?.textContent).toBe('one note');
  await type('.itp-target select', 'two');
  expect(document.querySelector('.itp-existing')).toBeNull();
  expect(button('Beschreibung ergänzen').disabled).toBe(true);
  await act(async () => { resolve(preview('two')); });
  expect(document.querySelector('.itp-existing')?.textContent).toBe('two note');
  f.projectPlanning.mockResolvedValueOnce({ ...f.inventory, digest: 'changed' });
  await click('Beschreibung ergänzen');
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.starterCards.mock.calls.some(([request]) => request.action === 'create')).toBe(false);
  expect(document.querySelector('.itp-existing')).toBeNull();
});

it('keeps the result across dismissal, then clears the old approval before starting a new plan', async () => {
  const f = await fixture(false, true);
  await click('Vorschlag anfordern');
  await click('Ins Kanban übernehmen');
  const submitted = f.starterCards.mock.calls[0]![0];
  if (submitted.action !== 'create' || !submitted.plan) throw Error();
  await click('Schließen');
  expect(f.taskTransfer).toHaveBeenCalledExactlyOnceWith({ ...f.scope, action: 'read' });
  f.taskTransfer.mockResolvedValueOnce({ state: 'complete', planId: submitted.plan.id, cardIds: ['first'] });
  await click('Mit dem Teammanager planen');
  await click('Neuer Entwurf');
  expect(f.taskTransfer.mock.calls.map(([call]) => call.action)).toEqual(['read', 'read', 'acknowledge', 'read']);
  expect(document.querySelector('.itp-receipt')).toBeNull();
  expect(document.querySelector('.itp-list')).toBeNull();
  expect(button('Vorschlag anfordern').disabled).toBe(false);
  expect(f.starterCards).toHaveBeenCalledOnce();
});

it('resumes only the original transfer on a click and hides it if the account loses access', async () => {
  const planId = crypto.randomUUID();
  const f = await fixture(true, true, async input => {
    if (input.action === 'read') return { state: 'pending', planId, titles: ['Original task'] };
    if (input.action === 'resume') return { state: 'complete', planId, cardIds: ['one'] };
    throw Error('Synthetic private diagnostic');
  });
  expect(f.taskTransfer).toHaveBeenCalledExactlyOnceWith({ ...f.scope, action: 'read' });
  expect(document.querySelector('.itp-receipt')?.textContent).toContain('Original task');
  expect(document.querySelector('.itp-main')).toBeNull();
  await click('Übernahme fortsetzen');
  expect(f.taskTransfer).toHaveBeenLastCalledWith({ ...f.scope, action: 'resume', planId });
  expect(f.onApplied).toHaveBeenCalledOnce();
  await click('Erste Aufgabe öffnen');
  expect(f.onOpenCard).not.toHaveBeenCalled();
  expect(document.querySelector('.itp-receipt')).toBeNull();
  expect(document.querySelector('.itp-dialog')?.textContent).not.toContain('private diagnostic');
  expect(f.projectPlanning).not.toHaveBeenCalled();
  expect(f.starterCards).not.toHaveBeenCalled();
});

it('ignores a late receipt after switching members without acknowledging the old transfer', async () => {
  let resolve!: (value: StarterCards) => void;
  const f = await fixture(true, true);
  await click('Vorschlag anfordern');
  f.starterCards.mockImplementationOnce(() => new Promise<StarterCards>(done => { resolve = done; }));
  await click('Ins Kanban übernehmen');
  await f.render({ ...f.scope, team: { ...f.scope.team!, expectedMemberId: 'other' } });
  await act(async () => resolve({ cards: initial.map(({ key, title }) => ({ cardId: key, key, title })) }));
  expect(f.taskTransfer).toHaveBeenCalledExactlyOnceWith({ ...f.scope, action: 'read' });
  expect(f.onApplied).not.toHaveBeenCalled();
  expect(document.querySelector('.itp-dialog')).toBeNull();
});

it.each([[false, false], [false, true], [true, false], [true, true]])('reviews, revises and creates selected tasks once (team %s, manager %s)', async (team, configured) => {
  const f = await fixture(team!, configured!);
  expect(f.projectPlanning).toHaveBeenCalledExactlyOnceWith({ ...f.scope, action: 'prepareTasks', source: 'ideas', ideaIds: ['idea'] });
  expect(document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')!.value).toBe('Meine Fahrt\n\nGewählte Idee');
  expect(button('Vorschlag anfordern').disabled).toBe(!configured);
  if (!configured) expect(document.querySelector('.itp-address')).toBeNull();
  if (!configured) await type('.itp-talk select', 'manager');
  expect(document.querySelector('.itp-address')!.textContent).toBe('Teammanager · Lou · Codex');
  await click('Vorschlag anfordern');
  expect(f.projectPlanning.mock.calls[1]![0]).toMatchObject({ ...f.scope, action: 'draftTasks', ideaIds: ['idea'], confirmed: true, agentId: 'manager', recipient: 'exact' });
  expect(document.querySelectorAll('.itp-map circle')).toHaveLength(4);
  expect(document.querySelectorAll('.itp-map path')).toHaveLength(3);
  expect(document.querySelector('.itp-list')!.textContent).toContain('Kann zuerst beginnen · 1');
  await type('.itp-title', 'Vom Einstieg zum Sitz');
  await type('.itp-talk textarea[rows="3"]', 'Plane die Kaffeebestellung für später');
  expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  await click('Entwurf ändern');
  expect(f.projectPlanning.mock.calls[2]![0]).toMatchObject({ message: 'Plane die Kaffeebestellung für später',
    plan: { tasks: expect.arrayContaining([expect.objectContaining({ title: 'Vom Einstieg zum Sitz' })]) } });
  expect(document.querySelector('.itp-list')!.textContent).toContain('Später · 2');
  expect(f.starterCards).not.toHaveBeenCalled();
  await click('Schließen'); await click('Mit dem Teammanager planen');
  f.confirm.mockReturnValueOnce(false);
  await click('Ins Kanban übernehmen');
  expect(f.starterCards).not.toHaveBeenCalled();
  await click('Ins Kanban übernehmen');
  expect(f.starterCards).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...f.scope, ordered: true, columnId: 'safe',
    plan: expect.objectContaining({ digest: 'stamp', confirmed: true }),
    cards: [expect.objectContaining({ title: 'Vom Einstieg zum Sitz', priority: 'high', description: expect.stringContaining('sichtbar') }),
      expect.objectContaining({ key: 'ride', after: ['seat'] })] }));
  expect(f.onApplied).toHaveBeenCalledOnce();
  const submitted = f.starterCards.mock.calls[0]![0];
  if (submitted.action !== 'create') throw Error('Expected new cards');
  for (const card of submitted.cards) {
    if (team) {
      expect(card).not.toHaveProperty('criterion');
      expect(card.description).toContain('Kurzer Test · Einmal prüfen');
    } else {
      expect(card.criterion).toBe('Einmal prüfen');
      expect(card.description).not.toContain('Einmal prüfen');
      expect(f.confirm.mock.calls.at(-1)?.[0]).toContain('Abnahmekriterium');
    }
  }
  expect(f.taskTransfer.mock.calls.map(([call]) => call.action)).toEqual(['read', 'read']);
  await click('Erste Aufgabe öffnen');
  expect(f.taskTransfer).toHaveBeenLastCalledWith({ ...f.scope, action: 'acknowledge', planId: submitted.action === 'create' && submitted.plan?.id });
  expect(f.onOpenCard).toHaveBeenCalledExactlyOnceWith('card-seat');
  expect(f.open).not.toHaveBeenCalled();
  expect(f.suggestWorkflowPlan).not.toHaveBeenCalled();
});

it.each([false, true])('keeps the original approval across a lost reply and reopening (team %s)', async team => {
  const f = await fixture(team, true);
  await click('Vorschlag anfordern');
  f.starterCards.mockRejectedValueOnce(new Error('Lost reply after commit'));
  await click('Ins Kanban übernehmen');
  expect(f.onApplied).not.toHaveBeenCalled();
  expect(document.querySelector('.itp-dialog [role=alert]')?.textContent).toContain('Übernahme ist offen');
  expect(document.querySelector<HTMLFieldSetElement>('.itp-main')!.disabled).toBe(true);
  await act(async () => document.querySelector<HTMLButtonElement>('.itp-dialog header button')!.click());
  f.inventory.digest = 'after-the-first-write';
  await click('Mit dem Teammanager planen');
  await click('Übernahme fortsetzen');
  expect(f.starterCards.mock.calls[0]![0]).toMatchObject({ plan: { digest: 'stamp' } });
  expect(f.starterCards.mock.calls[1]).toEqual(f.starterCards.mock.calls[0]);
  expect(f.confirm).toHaveBeenCalledOnce();
  expect(f.onApplied).toHaveBeenCalledOnce();
});

it('goes on with exactly the confirmed order after the app was closed in the middle of it', async () => {
  const f = await fixture(false, true);
  await click('Vorschlag anfordern');
  f.starterCards.mockRejectedValueOnce(new Error('Lost reply after commit'));
  await click('Ins Kanban übernehmen');
  await restartApp(f.scope, f.onApplied);
  await click('Mit dem Teammanager planen');
  await click('Übernahme fortsetzen');
  // The same identity again, so nothing is created twice.
  expect(f.starterCards.mock.calls[1]).toEqual(f.starterCards.mock.calls[0]);
  expect(f.onApplied).toHaveBeenCalledOnce();
  await restartApp(f.scope);
  expect(host.textContent).not.toContain('Dein Entwurf liegt hier bereit');
});

it('waits for a matching receipt and checks permissions again after the room is reopened', async () => {
  const f = await fixture(true, true);
  await click('Vorschlag anfordern');
  f.starterCards.mockImplementationOnce(async call => ({ cards: call.action !== 'create' ? [] :
    call.cards.map(({ key, title }) => ({ cardId: 'duplicate', key, title })) }));
  await click('Ins Kanban übernehmen');
  expect(f.onApplied).not.toHaveBeenCalled();
  await act(async () => document.querySelector<HTMLButtonElement>('.itp-dialog header button')!.click());
  f.inventory.canApply = false;
  await click('Mit dem Teammanager planen');
  expect(button('Übernahme fortsetzen').disabled).toBe(true);
  await click('Übernahme fortsetzen');
  expect(f.starterCards).toHaveBeenCalledOnce();
});

it('allows editing and requires another confirmation after a definite pre-write refusal', async () => {
  const f = await fixture(false, true);
  f.starterCards.mockResolvedValueOnce({ cards: [], notApplied: true });
  await click('Vorschlag anfordern');
  await click('Ins Kanban übernehmen');
  expect(document.querySelector<HTMLFieldSetElement>('.itp-main')!.disabled).toBe(false);
  expect(f.onApplied).not.toHaveBeenCalled();
  f.inventory.digest = 'new-board';
  await click('Ins Kanban übernehmen');
  expect(f.starterCards.mock.calls[1]![0]).toMatchObject({ plan: { digest: 'new-board' } });
  expect(f.confirm).toHaveBeenCalledTimes(2);
  expect(f.onApplied).toHaveBeenCalledOnce();
});

it('explains why a legacy team server cannot take the draft and resumes the same approval', async () => {
  const f = await fixture(true, true);
  f.starterCards.mockResolvedValueOnce({ cards: [], failure: 'Update the team server to create cards without starting agents automatically.' });
  await click('Vorschlag anfordern');
  await click('Ins Kanban übernehmen');
  expect(document.querySelector('.itp-dialog [role="alert"]')?.textContent).toContain('Aktualisiere den Teamserver');
  expect(f.onApplied).not.toHaveBeenCalled();
  await click('Übernahme fortsetzen');
  expect(f.starterCards.mock.calls[1]).toEqual(f.starterCards.mock.calls[0]);
  expect(f.confirm).toHaveBeenCalledOnce();
  expect(f.onApplied).toHaveBeenCalledOnce();
});

it('defers dependants together, checks a missing prerequisite and keeps workflow creation separate', async () => {
  const f = await fixture(false, true);
  await click('Vorschlag anfordern');
  const box = (row: number) => document.querySelectorAll<HTMLInputElement>('.itp-node input')[row]!;
  await act(async () => box(0).click());
  expect(document.querySelector('.itp-list')!.textContent).toContain('Später · 4');
  expect(button('Nächste Etappe auswählen')).toBeUndefined();
  await act(async () => box(1).click());
  expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  expect(document.querySelector('.itp-missing')!.textContent).toContain('Zum Fensterplatz gehen');
  await act(async () => document.querySelector<HTMLButtonElement>('.itp-missing button')!.click());
  expect(button('Ins Kanban übernehmen').disabled).toBe(false);
  await click('Schließen');
  expect(f.open).not.toHaveBeenCalled();
  await click('Als Workflow-Vorlage speichern');
  expect(f.open).toHaveBeenCalledOnce();
  expect(f.starterCards).not.toHaveBeenCalled();
});

it.each([false, true])('keeps the requested action in the heading when a task title asks a different question (team %s)', async team => {
  const f = await fixture(team, true);
  f.projectPlanning.mockResolvedValueOnce({ ...f.inventory, status: 'ready',
    taskPlan: { concept: 'Im Zug', question: '', tasks: [card('meal', 'Zutaten löschen?')] } });
  await click('Vorschlag anfordern');
  f.confirm.mockReturnValueOnce(false);
  const submit = button('Ins Kanban übernehmen');
  submit.focus();
  await click('Ins Kanban übernehmen');
  expect(document.activeElement).toBe(submit);
  const prompt = questionText(f.confirm.mock.calls.at(-1)![0]!, 'de');
  expect(prompt).toMatchObject({ title: 'Ausgewählte Aufgaben mit ihren Abhängigkeiten als neue Karten anlegen?',
    yes: 'Anlegen', danger: false });
  expect(prompt.detail).toContain('1. Zutaten löschen?\n\nZielspalte · To Do');
  expect(prompt.detail).toContain('Bestehende Karten bleiben unverändert.\n\n');
  expect(f.starterCards).not.toHaveBeenCalled();
});

it('allows a verifiable manual task without requesting a model', async () => {
  const f = await fixture(false, false);
  await click('Selbst planen'); await click('Aufgabe hinzufügen');
  expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  await type('.itp-title', 'Fahrkarte scannen');
  await type('.itp-editor label:nth-of-type(2) textarea', 'Am Tor erscheint der Zug.');
  await type('.itp-editor label:nth-of-type(3) textarea', 'Nach dem Scan öffnet das Tor einmal.');
  await click('Ins Kanban übernehmen');
  expect(f.starterCards).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(document.querySelector('.itp-created'));
  expect(f.projectPlanning.mock.calls.map(([call]) => call.action)).toEqual(['prepareTasks', 'prepareTasks']);
});

it.each(['answer', 'approval'])('marks a changed passage at %s without losing the answer or writing cards', async when => {
  const f = await fixture(true, true);
  if (when === 'answer') f.inventory.taskChanges = ['idea'];
  await click('Vorschlag anfordern');
  f.inventory.taskChanges = undefined;
  f.inventory.taskText = 'Anderer Stand';
  f.inventory.taskSources = [{ id: 'idea', text: 'Anderer Stand' }];
  if (when === 'approval') await click('Ins Kanban übernehmen');
  expect(document.querySelector('mark')?.textContent).toBe('Gewählte Idee');
  expect(document.querySelector('.itp-list')!.textContent).toContain('Zum Fensterplatz gehen');
  await type('.itp-talk textarea[rows="3"]', 'Bitte anpassen');
  expect(button('Entwurf ändern').disabled).toBe(true);
  expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.starterCards).not.toHaveBeenCalled();
  await click('Schließen'); await click('Mit dem Teammanager planen');
  expect(document.querySelector('mark')?.textContent).toBe('Gewählte Idee');
  await click('Neuer Entwurf');
  expect(document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')!.value).toBe('Meine Fahrt\n\nAnderer Stand');
  expect(document.querySelector('.itp-list')).toBeNull();
});

it('waits out a queue and confirms the fresh board revision only after the destination check', async () => {
  const f = await fixture(false, true);
  f.inventory.canApply = false;
  await click('Vorschlag anfordern');
  expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  f.inventory.canApply = true;
  await act(async () => document.querySelector<HTMLButtonElement>('.itp-dialog footer .itp-row button')!.click());
  f.inventory.digest = 'after-a-move';
  await click('Ins Kanban übernehmen');
  expect(f.starterCards).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ plan: expect.objectContaining({ digest: 'after-a-move' }) }));
});

it('does not silently retarget a draft when the chosen column disappears', async () => {
  const f = await fixture(false, true);
  await click('Vorschlag anfordern');
  f.inventory.ideaColumns = [{ id: 'other', name: 'Other' }];
  await click('Ins Kanban übernehmen');
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.starterCards).not.toHaveBeenCalled();
  expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  expect(document.querySelector<HTMLSelectElement>('.itp-dialog footer select')?.value).toBe('');
});
