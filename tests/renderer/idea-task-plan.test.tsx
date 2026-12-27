// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProjectPlanningRequest } from '../../src/shared/project-planning';
import type { StarterCardsCall } from '../../src/shared/starter-pack';
import { ConversationPlanProvider } from '../../src/renderer/components/ConversationPlan';
import { IdeaTaskPlan } from '../../src/renderer/components/IdeaTaskPlan';
import { UiLanguageContext } from '../../src/renderer/ui-language';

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

async function fixture(team: boolean, configured: boolean) {
  const scope = { projectId: crypto.randomUUID(), ...(team && { team: { workspaceId: 'w', expectedMemberId: 'm' } }) };
  const pageKey = team ? JSON.stringify(['w', scope.projectId, 'm']) : scope.projectId;
  const open = vi.fn(() => true), editWorkflow = vi.fn(), onOpenCard = vi.fn(), onApplied = vi.fn();
  const confirm = vi.fn(() => true);
  const api = {
    projectPlanning: vi.fn(async (call: ProjectPlanningRequest) => {
      if (call.action === 'prepareTasks') return {
        status: 'idle', taskText: 'Gewählte Idee', canPlan: true, canApply: true, digest: 'stamp',
        agents: [{ id: 'manager', name: 'Lou', kind: 'codex', model: 'chosen' }], recipients: { manager: 'exact' },
        profile: configured ? { agentId: 'manager', model: 'project', effort: 'high', origin: team ? 'device' : 'saved' } : undefined,
        ideaColumns: [{ id: 'safe', name: 'To Do' }],
      };
      if (call.action !== 'draftTasks') throw Error();
      const tasks = call.plan?.tasks.map(node => ({ ...node, later: ['coffee', 'cup'].includes(node.key) })) ?? initial;
      return { status: 'ready', taskPlan: { concept: 'Im Zug', question: '', tasks } };
    }),
    starterCards: vi.fn(async (call: StarterCardsCall) => ({ cards: call.action !== 'create' ? [] :
      call.cards.map(({ key, title }) => ({ cardId: 'card-' + key, key, title })) })),
    suggestWorkflowPlan: editWorkflow,
  };
  vi.stubGlobal('studio', api); vi.stubGlobal('confirm', confirm);
  await act(async () => root.render(<UiLanguageContext.Provider value="de">
    <ConversationPlanProvider pageKey={pageKey} open={open} workflows={false}>
      <IdeaTaskPlan scope={scope} chosen={['idea']} goal="Meine Fahrt" onOpenCard={onOpenCard} onApplied={onApplied} />
    </ConversationPlanProvider>
  </UiLanguageContext.Provider>));
  await click('Mit dem Teammanager planen');
  return { ...api, open, onApplied, onOpenCard, confirm, scope };
}

it.each([[false, false], [false, true], [true, false], [true, true]])('reviews, revises and creates selected tasks once (team %s, manager %s)', async (team, configured) => {
  const f = await fixture(team!, configured!);
  expect(f.projectPlanning).toHaveBeenCalledExactlyOnceWith({ ...f.scope, action: 'prepareTasks', source: 'ideas', ideaIds: ['idea'] });
  expect(document.querySelector<HTMLTextAreaElement>('.itp-talk textarea')!.value).toBe('Meine Fahrt\n\nGewählte Idee');
  expect(button('Vorschlag anfordern').disabled).toBe(!configured);
  if (!configured) await type('.itp-talk select', 'manager');
  await click('Vorschlag anfordern');
  expect(f.projectPlanning.mock.calls[1]![0]).toMatchObject({ ...f.scope, action: 'draftTasks', confirmed: true, agentId: 'manager', recipient: 'exact' });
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
    cards: [expect.objectContaining({ title: 'Vom Einstieg zum Sitz', priority: 'high', description: expect.stringContaining('Kurzer Test') }),
      expect.objectContaining({ key: 'ride', after: ['seat'] })] }));
  expect(f.onApplied).toHaveBeenCalledOnce();
  await click('Erste Aufgabe öffnen');
  expect(f.onOpenCard).toHaveBeenCalledExactlyOnceWith('card-seat');
  expect(f.open).not.toHaveBeenCalled();
  expect(f.suggestWorkflowPlan).not.toHaveBeenCalled();
});

it('defers dependants together, checks a missing prerequisite and keeps workflow creation separate', async () => {
  const f = await fixture(false, true);
  await click('Vorschlag anfordern');
  const box = (row: number) => document.querySelectorAll<HTMLInputElement>('.itp-node input')[row]!;
  await act(async () => box(0).click());
  expect(document.querySelector('.itp-list')!.textContent).toContain('Später · 4');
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

it('allows a verifiable manual task without requesting a model', async () => {
  const f = await fixture(false, false);
  await click('Selbst planen'); await click('Aufgabe hinzufügen');
  expect(button('Ins Kanban übernehmen').disabled).toBe(true);
  await type('.itp-title', 'Fahrkarte scannen');
  await type('.itp-editor label:nth-of-type(2) textarea', 'Am Tor erscheint der Zug.');
  await type('.itp-editor label:nth-of-type(3) textarea', 'Nach dem Scan öffnet das Tor einmal.');
  await click('Ins Kanban übernehmen');
  expect(f.starterCards).toHaveBeenCalledOnce();
  expect(f.projectPlanning).toHaveBeenCalledOnce();
});
