// @vitest-environment jsdom
import { act } from 'react';
import './native-dialog';
import { chooseEffort, effortSlider } from './effort-slider';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { SharedIdeasView } from '../../src/renderer/components/SharedIdeasView';
import { ideasCopy } from '../../src/renderer/components/ideas-language';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';

const t = ideasCopy.de;
let projectId: string, idea: Idea;
const agent = (id: string, name: string, more: object = {}) => ({ id, name, kind: 'codex', command: 'codex-' + id, args: [], model: null, enabled: true, ...more });
const one = agent('one', 'Codex'), two = agent('two', 'Claude Code', { kind: 'claude', role: 'planning' });
const nobody = { settings: { agentId: null }, workflowId: null, overrideId: null };
let host: HTMLElement, root: Root, order: string[];

beforeEach(() => {
  // Conversations survive an unmount in this window. Each scenario needs its own project.
  projectId = crypto.randomUUID();
  idea = { id: 'a', projectId, title: 'Water', body: 'Daily', category: 'idea', turns: [], cardId: null, acceptedPlanNodeId: null,
    mergedIntoIdeaId: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('main'));
  root = createRoot(host); order = [];
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

function api(more: object = {}) {
  const studio = {
    ideas: async () => [idea],
    conversationAgent: vi.fn(async () => nobody as object),
    saveConversationAgent: vi.fn(async ({ agentId }: { agentId: string }) => { order.push('choose ' + agentId); return { settings: { agentId }, workflowId: null, overrideId: agentId }; }),
    brainstormIdeas: vi.fn(async () => { order.push('ask'); return { reply: 'Sure.', features: [] }; }),
    workflowAgentSettings: vi.fn(async () => ({ agentId: null, model: null, effort: null })),
    saveWorkflowAgentSettings: vi.fn(async (input: { agentId: string }) => { order.push('choose ' + input.agentId); return input; }),
    discussIdea: vi.fn(async () => { order.push('ask'); return { reply: 'How often?', suggestedTitle: '', suggestedBody: '', suggestedCategory: null }; }),
    ...more,
  };
  vi.stubGlobal('studio', studio);
  return studio;
}
const snapshot = (agents: object[]) => ({ project: { id: projectId, name: 'Garden', path: '/garden', createdAt: '' },
  columns: [], cards: [], agents, sessions: [], workflows: [], notes: [], queue: { state: 'off' } }) as unknown as ProjectSnapshot;
const local = (agents: object[], props: object = {}) => act(async () => { root.render(<IdeasView snapshot={snapshot(agents)} mutate={async action => action()} onOpenCard={() => undefined} {...props} />); });
const at = <E extends HTMLElement>(css: string) => document.querySelector<E>(css);
const click = (css: string) => act(async () => at(css)!.click());
const field = () => at<HTMLTextAreaElement>('.ideas-ask textarea')!;
const type = (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value);
  field().dispatchEvent(new Event('input', { bubbles: true }));
});
const enter = (more: KeyboardEventInit = {}) => act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...more })); });
const send = () => at<HTMLButtonElement>('.ideas-ask button[type=submit]')!;
const chip = () => at<HTMLButtonElement>('.ideas-ask .project-agent-trigger')!;

it.each([false, true])('opens the manager entry without fetching or sending and keeps private inputs behind the ideas choice (team %s)', async team => {
  const project = crypto.randomUUID(), agents = [agent('speaker', 'Nora', { kind: 'claude' })];
  const projectPlanning = vi.fn(), taskTransfer = vi.fn(), starterCards = vi.fn();
  const studio = api({
    ideas: async () => [{ ...idea, projectId: project }],
    teamWorkspace: async () => ({ member: { workspaceId: 'w', id: 'm', role: 'owner' }, projects: [
      { id: project, canEditDraft: true, canAcceptPlan: true, canManageTask: true, canStartAgent: true },
    ] }),
    agents: async () => agents, projectPlanning, taskTransfer, starterCards,
  });
  if (team) await act(async () => root.render(<SharedIdeasView workspaceId="w" projectId={project} />));
  else await local(agents, { snapshot: { ...snapshot(agents), project: { ...snapshot(agents).project, id: project } } });
  const manager = at<HTMLButtonElement>('.idea-plan-entry .primary-button')!;
  expect(manager.textContent).toBe('Mit dem Teammanager planen');
  expect([...host.querySelectorAll('button')].filter(item => item.textContent === manager.textContent)).toEqual([manager]);
  expect(manager.getAttribute('aria-haspopup')).toBe('dialog');
  expect(document.getElementById(manager.getAttribute('aria-describedby')!)?.textContent).toContain('Ein Satz reicht.');
  expect(at('.pp-open')?.textContent).toBe('Ideen fürs Board auswählen');
  expect(at('.idea-plan-entry [role="status"]')?.textContent).toBe('Keine Idee ausgewählt');
  if (!team) {
    await click('.ideas-note-select input');
    expect(at('.idea-plan-entry [role="status"]')?.textContent).toBe('Ausgewählte Ideen · 1');
  }
  const toggle = at<HTMLButtonElement>('button.brainstorm-toggle')!;
  expect(toggle.textContent).toBe('Mit dem Ideenagenten weiterdenken');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(field()).toBeNull();
  expect(studio.conversationAgent).not.toHaveBeenCalled();
  toggle.focus();
  await act(async () => toggle.click());
  expect(document.activeElement).toBe(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(document.getElementById(toggle.getAttribute('aria-controls')!)?.contains(field())).toBe(true);
  expect(chip().textContent).toBe('Nora · Claude Code');
  expect(studio.saveConversationAgent).not.toHaveBeenCalled();
  expect(studio.brainstormIdeas).not.toHaveBeenCalled();
  await type('Private question'); await enter();
  expect(studio.brainstormIdeas).toHaveBeenCalledOnce();
  expect(at<HTMLInputElement>('.idea-plan-entry input')?.checked).toBe(false);
  await type('Not sent');
  await act(async () => toggle.click());
  const planning = () => [...host.querySelectorAll('button')]
    .filter(button => button.textContent === 'Mit dem Teammanager planen' || button.classList.contains('pp-open'))
    .map(button => button.disabled);
  // Only the local case selected a note and has a planning shortcut next to the selection.
  expect(planning()).toEqual(team ? [true, true] : [true, true, true]);
  expect(at<HTMLInputElement>('.idea-plan-entry input')?.disabled).toBe(true);
  expect(at('.brainstorm-compose')!.hidden).toBe(true);
  expect(at('.idea-plan-entry')!.textContent).toContain('Nachricht im Ideenchat');
  expect(at('.brainstorm-log')?.textContent).toContain('Private question');
  await act(async () => toggle.click());
  expect(field().value).toBe('Not sent');
  await type('');
  expect(planning()).toEqual(team ? [false, false] : [false, false, false]);
  expect(studio.conversationAgent).toHaveBeenCalledOnce();
  expect(studio.workflowAgentSettings).not.toHaveBeenCalled();
  expect(projectPlanning).not.toHaveBeenCalled();
  expect(taskTransfer).not.toHaveBeenCalled();
  expect(starterCards).not.toHaveBeenCalled();
});

it.each(['ok', 'failed', 'missing', 'changed', 'switched'])('saves one new local note and prepares only its own preview (%s)', async outcome => {
  const project = crypto.randomUUID(), body = 'Schichtplan für drei Helfer', saved = { ...idea, projectId: project, id: crypto.randomUUID(), title: body, body };
  const existing = { ...idea, projectId: project };
  const ideas = vi.fn(async () => [existing]);
  const pending = Promise.withResolvers<Idea>();
  const saveIdea = vi.fn(() => pending.promise);
  const projectPlanning = vi.fn(async () => ({ status: 'idle', taskText: body, taskSources: [{ id: saved.id, text: body }],
    canPlan: true, canApply: true, digest: 'stamp', agents: [], ideaColumns: [] }));
  const starterCards = vi.fn(), taskTransfer = vi.fn(async () => null);
  const studio = api({ ideas, projectPlanning, starterCards, taskTransfer, saveIdea });
  const render = (id: string) => local([one], { snapshot: { ...snapshot([one]), project: { ...snapshot([one]).project, id } } });
  await render(project);
  const text = at<HTMLTextAreaElement>('.ideas-note-field textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(text, body);
    text.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const manager = at<HTMLButtonElement>('.idea-plan-entry .primary-button')!;
  expect(manager.textContent).toBe('Notiz speichern und planen');
  expect(manager.disabled).toBe(false);
  expect(saveIdea).not.toHaveBeenCalled();
  await act(async () => { manager.click(); manager.click(); });
  expect(saveIdea).toHaveBeenCalledOnce();
  expect(saveIdea).toHaveBeenCalledWith(expect.objectContaining({ projectId: project, body }));
  expect(manager.disabled).toBe(true);
  expect(projectPlanning).not.toHaveBeenCalled();
  if (outcome === 'switched') await render(crypto.randomUUID());
  if (outcome !== 'missing') ideas.mockResolvedValue([existing, { ...saved, body: outcome === 'changed' ? 'Other task' : body }]);
  await act(async () => {
    if (outcome === 'failed') pending.reject(Error('Storage unavailable'));
    else pending.resolve(saved);
  });
  if (outcome === 'ok') {
    expect(projectPlanning).toHaveBeenCalledOnce();
    expect(projectPlanning).toHaveBeenCalledWith(expect.objectContaining({ action: 'prepareTasks', projectId: project, ideaIds: [saved.id] }));
    expect(at<HTMLTextAreaElement>('.itp-dialog textarea')?.value).toBe(body);
    expect(at('.idea-plan-entry [role="status"]')?.textContent).toBe('Ausgewählte Ideen · 1');
  } else {
    expect(projectPlanning).not.toHaveBeenCalled();
    expect(taskTransfer).not.toHaveBeenCalled();
    expect(at('.itp-dialog')).toBeNull();
    if (outcome === 'failed') {
      expect(text.value).toBe(body);
      expect(manager.disabled).toBe(false);
    }
    if (outcome === 'switched') expect(host.textContent).not.toContain(body);
  }
  expect(studio.brainstormIdeas).not.toHaveBeenCalled();
  expect(starterCards).not.toHaveBeenCalled();
});

it('keeps the existing private ideas field available to read-only members without offering manager access', async () => {
  const projectPlanning = vi.fn(), starterCards = vi.fn();
  api({ projectPlanning, starterCards, agents: async () => [one],
    teamWorkspace: async () => ({ member: { workspaceId: 'w', id: 'm', role: 'member' }, projects: [
      { id: projectId, canEditDraft: false, canManageTask: false, canStartAgent: false, canAcceptPlan: false },
    ] }) });
  await act(async () => root.render(<SharedIdeasView workspaceId="w" projectId={projectId} />));
  expect(at('.idea-plan-entry')).toBeNull();
  expect(at('.brainstorm-toggle')).toBeNull();
  expect(at('.brainstorm-compose')!.hidden).toBe(false);
  expect(field().disabled).toBe(false);
  expect(host.textContent).toContain(t.readOnly);
  expect(projectPlanning).not.toHaveBeenCalled();
  expect(starterCards).not.toHaveBeenCalled();
});

it('asks at once with an agent that is named before, and stores it with the first question', async () => {
  const studio = api();
  await local([one, two]);
  expect(chip().textContent).toBe('Claude Code');
  expect(at('.conversation-agent')).toBeNull();
  expect(send().disabled).toBe(true);
  await type('What next?');
  expect(studio.saveConversationAgent).not.toHaveBeenCalled();
  await enter();
  expect(order).toEqual(['choose two', 'ask']);
  expect(studio.saveConversationAgent).toHaveBeenCalledExactlyOnceWith({ scope: { role: 'ideas', projectId }, agentId: 'two' });
  expect(field().value).toBe('');
  await type('And then?');
  await click('.ideas-ask button[type=submit]');
  expect(order).toEqual(['choose two', 'ask', 'ask']);
});

it.each(['stays', 'goes elsewhere'])('returns to the field after the answer only when the person %s', async where => {
  let answer!: (value: object) => void;
  api({ brainstormIdeas: () => new Promise(resolve => { answer = resolve; }) });
  await local([two]);
  await type('What next?');
  await enter();
  expect(field().disabled).toBe(false);
  expect(field().value).toBe('');
  expect(at('.idea-outgoing')!.textContent).toContain('What next?');
  expect(send().disabled).toBe(true);
  const search = at<HTMLInputElement>('.ideas-search-label input')!;
  if (where !== 'stays') search.focus();
  await act(async () => answer({ reply: 'Sure.', features: [] }));
  expect(document.activeElement).toBe(where === 'stays' ? field() : search);
});

it('closes the small window of the agent as soon as the question is on its way', async () => {
  const pending = Promise.withResolvers<object>();
  api({ brainstormIdeas: () => pending.promise });
  await local([two]);
  await type('What next?');
  await click('.ideas-ask .project-agent-trigger');
  expect(at('.project-agent-picker')).not.toBeNull();
  await enter();
  expect(at('.project-agent-picker')).toBeNull();
  expect(at('.idea-outgoing')).not.toBeNull();
  await act(async () => pending.resolve({ reply: 'All set.', features: [] }));
  expect(at('.idea-outgoing')).toBeNull();
});

it.each(['brainstorm', 'note', 'team'])('keeps new typing while a %s message fails and is retried in place', async mode => {
  const pending = Promise.withResolvers<never>();
  const request = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ reply: 'All set.', features: [] });
  api({
    teamWorkspace: async () => ({ member: { workspaceId: 'retry-team', id: 'm' }, projects: [{ id: projectId, canEditDraft: true }] }),
    agents: async () => [two], brainstormIdeas: request, discussIdea: request,
  });
  if (mode === 'team') await act(async () => root.render(<SharedIdeasView workspaceId="retry-team" projectId={projectId} />));
  else await local([two]);
  if (mode === 'note') await click('.ideas-note-open');
  await type('Which seeds?');
  await act(async () => { field().form!.requestSubmit(); field().form!.requestSubmit(); });
  expect(at('.idea-outgoing .idea-question')?.textContent).toContain('Which seeds?');
  expect(field().value).toBe('');
  expect(field().disabled).toBe(false);
  await type('Which seeds? And how many?');
  await enter();
  expect(request).toHaveBeenCalledOnce();
  await act(async () => pending.reject(Error('offline')));
  expect(field().value).toBe('Which seeds? And how many?');
  await click('.idea-outgoing [role=alert] button');
  expect(request.mock.calls[1]![0]).toEqual(request.mock.calls[0]![0]);
  expect(field().value).toBe('Which seeds? And how many?');
  expect(at('.idea-outgoing')).toBeNull();
  expect(host.textContent).toContain('All set.');
});

it('waits for the offered agent and keeps a second message separate even before the choice is stored', async () => {
  const choice = Promise.withResolvers<unknown>();
  const studio = api({ saveConversationAgent: () => choice.promise });
  await local([two]);
  await type('One');
  await enter();
  expect(at('.idea-outgoing .idea-question')?.textContent).toContain('One');
  await type('Two');
  await act(async () => choice.resolve({ settings: { agentId: 'two' }, workflowId: null, overrideId: 'two' }));
  expect(studio.brainstormIdeas).toHaveBeenCalledOnce();
  expect(field().value).toBe('Two');
});

it('does not send a draft or retry a failed question after the recipient changes', async () => {
  const request = vi.fn().mockRejectedValueOnce(Error('offline'));
  api({ brainstormIdeas: request });
  await local([one, two]);
  await type('Just for you');
  await enter();
  await click('.ideas-ask .project-agent-trigger');
  const picker = at('.project-agent-picker')!, select = picker.querySelector('select')!;
  await act(async () => { select.value = 'one'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => picker.querySelector<HTMLButtonElement>('.secondary-button')!.click());
  expect(send().disabled).toBe(true);
  expect(at<HTMLButtonElement>('.idea-outgoing button')!.disabled).toBe(true);
  await enter();
  expect(request).toHaveBeenCalledOnce();
  expect(field().value).toBe('Just for you');
});

it('sends nothing when the choice cannot be stored, and keeps the question', async () => {
  const studio = api({ saveConversationAgent: vi.fn(async () => { throw new Error('locked'); }) });
  await local([two]);
  await type('What next?');
  await enter();
  expect(studio.brainstormIdeas).not.toHaveBeenCalled();
  expect(field().value).toBe('What next?');
  expect(field().disabled).toBe(false);
  expect(host.querySelectorAll('[role=alert]')).toHaveLength(1);
});

it('never replaces an agent that was chosen and is gone', async () => {
  const studio = api({ conversationAgent: async () => ({ settings: { agentId: 'gone' }, workflowId: 'gone', overrideId: null }) });
  await local([two]);
  expect(chip().textContent).toBe('Agent auswählen');
  await type('What next?');
  await enter();
  expect(send().disabled).toBe(true);
  expect([studio.saveConversationAgent, studio.brainstormIdeas].map(call => call.mock.calls.length)).toEqual([0, 0]);
});

it('chooses another agent in the small window and returns to it afterwards', async () => {
  const studio = api();
  await local([one, two]);
  await click('.ideas-ask .project-agent-trigger');
  const picker = at('.project-agent-picker')!;
  const select = picker.querySelector('select')!;
  await act(async () => { select.value = 'one'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => picker.querySelector<HTMLButtonElement>('.secondary-button')!.click());
  expect(studio.saveConversationAgent).toHaveBeenCalledExactlyOnceWith({ scope: { role: 'ideas', projectId }, agentId: 'one' });
  expect(at('.project-agent-picker')).toBeNull();
  expect(chip().textContent).toBe('Codex');
  expect(document.activeElement).toBe(chip());
});

it('sets a reasoning level for free ideas without changing the saved note workflow', async () => {
  const studio = api();
  await local([one, two]);
  await click('.ideas-ask .project-agent-trigger');
  const picker = at('.project-agent-picker')!;
  expect(picker.querySelector('details')!.open).toBe(true);
  await act(async () => chooseEffort(effortSlider(picker), 'high'));
  await act(async () => picker.querySelector<HTMLButtonElement>('.secondary-button')!.click());
  expect(studio.saveConversationAgent).toHaveBeenCalledExactlyOnceWith({ scope: { role: 'ideas', projectId }, agentId: 'two', model: null, effort: 'high' });
  expect(studio.saveWorkflowAgentSettings).not.toHaveBeenCalled();
});

it('forgets a choice that was only looked at', async () => {
  api({ conversationAgent: async () => ({ settings: { agentId: 'one' }, workflowId: null, overrideId: 'one' }) });
  await local([one, two]);
  await click('.ideas-ask .project-agent-trigger');
  const select = at('.project-agent-picker')!.querySelector('select')!;
  await act(async () => { select.value = 'two'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  expect(at('.project-agent-picker')).toBeNull();
  await type('What next?');
  expect(send().disabled).toBe(false);
  expect(chip().textContent).toBe('Codex');
});

it('writes a new line instead of sending while a word is being composed', async () => {
  const studio = api();
  await local([two]);
  await type('What next?');
  await enter({ isComposing: true });
  await enter({ shiftKey: true });
  await enter({ repeat: true });
  expect(studio.brainstormIdeas).not.toHaveBeenCalled();
});

it('talks about the open note with the agent of the workflow and shows the conversation in the note', async () => {
  const studio = api();
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { return 40 * [...this.parentElement!.children].indexOf(this); });
  await local([two]);
  await click('.ideas-note-open');
  expect(host.querySelectorAll('.ideas-ask')).toHaveLength(1);
  expect(at('.ideas-open')!.contains(field())).toBe(true);
  expect(chip().textContent).toBe('Claude Code');
  await type('How often?');
  await enter();
  expect(order).toEqual(['choose two', 'ask']);
  expect(studio.saveWorkflowAgentSettings).toHaveBeenCalledExactlyOnceWith({ agentId: 'two', model: null, effort: null });
  expect(studio.saveConversationAgent).not.toHaveBeenCalled();
  expect([...host.querySelectorAll('.idea-turns .chat-who')].map(item => item.textContent)).toEqual(['Du', 'Agent']);
  expect([...host.querySelectorAll('.idea-turns p')].map(item => item.textContent)).toEqual(['How often?', 'How often?']);
  // The answer begins at the top of its own area, however long the talk is.
  expect(at('.idea-turns')!.scrollTop).toBe(40);
});

it('says in one short line what may go along and keeps the full list one click away', async () => {
  api();
  await local([two]);
  expect(at('.brainstorm-context')!.textContent).toBe(t.localContext);
  expect(t.localContext.length).toBeLessThan(25);
  expect(at('.ideas-disclosure')!.textContent).toContain('300 Kartentitel');
});

it('asks privately in the team with the same field', async () => {
  const studio = api({
    teamWorkspace: async () => ({ member: { workspaceId: 'w', id: 'm' }, projects: [{ id: projectId, canEditDraft: true }] }), agents: async () => [two],
  });
  await act(async () => { root.render(<SharedIdeasView workspaceId="w" projectId={projectId} />); });
  expect(chip().textContent).toBe('Claude Code');
  await type('What next?');
  await enter();
  const team = { workspaceId: 'w', expectedMemberId: 'm' };
  expect(studio.saveConversationAgent).toHaveBeenCalledExactlyOnceWith({ scope: { role: 'ideas', projectId, team }, agentId: 'two' });
  expect(studio.brainstormIdeas).toHaveBeenCalledExactlyOnceWith({ projectId, team, includeProject: false, turns: [{ role: 'user', text: 'What next?' }] });
});

it('lets a question about a changed note be written, but sends it only after the note is saved', async () => {
  const studio = api();
  await local([two]);
  await click('.ideas-note-open');
  await click('.ideas-note-select input');
  const text = at<HTMLTextAreaElement>('.ideas-note-field textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(text, 'Twice a day');
    text.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await type('Is that too much?');
  expect(document.body.textContent).toContain(t.saveFirst);
  expect(send().disabled).toBe(true);
  await enter();
  expect(order).toEqual([]);
  expect(studio.saveConversationAgent).not.toHaveBeenCalled();
  expect(field().value).toBe('Is that too much?');
});
