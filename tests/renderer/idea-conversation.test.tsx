// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { ideasCopy } from '../../src/renderer/components/ideas-language';
import type { Idea, IdeaReply } from '../../src/shared/ideas';
import type { DraftTurn } from '../../src/shared/task-draft';
import type { ProjectSnapshot } from '../../src/shared/types';

const projectId = 'garden', t = ideasCopy.de;
const agent = { id: 'one', name: 'Codex', kind: 'codex', command: '/usr/bin/codex', args: [], model: null, enabled: true, detected: true };
const snapshot = { project: { id: projectId, name: 'Garden', path: '/garden', createdAt: '' },
  columns: [{ id: 'todo', projectId, name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [agent], sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as unknown as ProjectSnapshot;
let host: HTMLElement, root: Root, ideas: Idea[], stored: boolean, proposal: Partial<IdeaReply>, count = 0;
let confirm: ReturnType<typeof vi.fn>, leave: () => boolean;
const studio = {
  ideas: async () => ideas,
  workflowAgentSettings: async () => ({ agentId: 'one', model: null, effort: null }),
  saveIdea: vi.fn(async (input: Partial<Idea>) => { const next = { ...ideas.find(item => item.id === input.id)!, ...input }; ideas = ideas.map(item => item.id === next.id ? next : item); return next; }),
  discussIdea: vi.fn(async ({ ideaId, turns }: { ideaId?: string; turns: DraftTurn[] }): Promise<IdeaReply> => {
    const reply = 'Reply to ' + turns.at(-1)!.text, note = ideas.find(item => item.id === ideaId);
    const talk = stored && note ? [...note.turns, turns.at(-1)!, { role: 'assistant' as const, text: reply }] : undefined;
    if (talk) ideas = ideas.map(item => item === note ? { ...item, turns: talk } : item);
    return { reply, suggestedTitle: '', suggestedBody: '', suggestedCategory: null, ...proposal, ...(talk && { turns: talk }) };
  }),
};

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  confirm = vi.fn(() => false); vi.stubGlobal('confirm', confirm); vi.stubGlobal('studio', studio);
  stored = true; proposal = {}; vi.clearAllMocks(); count++;
  ideas = ['a', 'b'].map(name => ({ id: name + count, projectId, title: 'Idea ' + name, body: 'Text ' + name, category: 'idea', turns: [],
    cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }));
  host = document.body.appendChild(document.createElement('main')); root = createRoot(host);
  await show();
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });

const show = (openIdeaId?: string) => act(async () => { root.render(<IdeasView openIdeaId={openIdeaId} snapshot={snapshot} mutate={async action => action()} onOpenCard={() => undefined}
  registerLeaveGuard={guard => { leave = guard; return () => undefined; }} />); });
const at = <E extends HTMLElement>(css: string) => host.querySelector<E>(css);
const click = (css: string) => act(async () => at(css)!.click());
const open = (name: string) => click(`[data-idea="${name + count}"] .ideas-note-open`);
const type = (css: string, value: string) => act(async () => {
  const field = at<HTMLTextAreaElement>(css)!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});
const ask = async (text: string) => { await type('.ideas-ask textarea', text); await click('.ideas-ask-send'); };
const talk = () => [...host.querySelectorAll('.idea-turns p')].map(item => item.lastChild!.textContent);
const saveButton = () => at('.ideas-open .ideas-editor-foot button');

it('saves the talk about a note on its own and asks nothing when the note is closed', async () => {
  await open('a');
  await ask('How often?');
  expect(studio.discussIdea).toHaveBeenCalledWith(expect.objectContaining({ ideaId: 'a' + count, turns: [{ role: 'user', text: 'How often?' }] }));
  expect(talk()).toEqual(['How often?', 'Reply to How often?']);
  expect([saveButton(), at('.ideas-open .ideas-dirty')!.textContent, leave()]).toEqual([null, '', true]);
  await click('.ideas-open-close');
  expect(at('.ideas-open')).toBeNull();
  await open('b');
  expect(talk()).toEqual([]);
  // The list was not read again, and the talk is there all the same.
  await open('a');
  expect(talk()).toEqual(['How often?', 'Reply to How often?']);
  expect([confirm.mock.calls, studio.saveIdea.mock.calls]).toEqual([[], []]);
});

it('shows the whole talk and hands only the latest part to the agent', async () => {
  await open('a');
  for (let round = 1; round <= 7; round++) await ask('Question ' + round);
  expect(talk()).toHaveLength(14);
  expect(talk()[0]).toBe('Question 1');
  const { turns } = studio.discussIdea.mock.lastCall![0];
  expect([turns.length, turns[0]!.text, turns.at(-1)!.text]).toEqual([11, 'Question 2', 'Question 7']);
});

it('still protects text that was changed next to the talk', async () => {
  await open('a');
  await type('.ideas-note-field textarea', 'Changed');
  await ask('How often?');
  expect(ideas[0]).toMatchObject({ body: 'Text a', turns: [{ text: 'How often?' }, { text: 'Reply to How often?' }] });
  expect(saveButton()!.textContent).toBe(t.save);
  // The button already says it. The words beside it are read aloud, but take no room from it.
  expect([at('.ideas-open .ideas-dirty'), at('.ideas-open .ideas-editor-foot .sr-only')!.textContent]).toEqual([null, t.unsaved]);
  await click('.ideas-open-close');
  expect(confirm.mock.calls).toEqual([[t.discard]]);
  await click('.ideas-open .ideas-editor-foot button');
  expect(studio.saveIdea).toHaveBeenCalledWith(expect.objectContaining({ body: 'Changed', turns: ideas[0]!.turns }));
  expect([ideas[0]!.turns.length, saveButton()]).toEqual([2, null]);
});

it('says that a talk is not saved when the note could not take it', async () => {
  stored = false;
  await open('a');
  await ask('How often?');
  expect(talk()).toEqual(['How often?', 'Reply to How often?']);
  expect([saveButton()!.textContent, leave()]).toEqual([t.save, false]);
  for (let round = 2; round <= 7; round++) await ask('Question ' + round);
  expect([talk().length, talk()[0]]).toEqual([14, 'How often?']);
});

it('keeps the proposal of the agent a draft, also after the note was closed, until somebody takes it', async () => {
  proposal = { suggestedTitle: 'Water in the evening', suggestedBody: 'Less is lost.', suggestedCategory: 'roadmap' };
  await open('a');
  await ask('How often?');
  expect(ideas[0]).toMatchObject({ title: 'Idea a', body: 'Text a', category: 'idea' });
  await open('b');
  expect(at('.ideas-suggestion')).toBeNull();
  // Also when the person was somewhere else in the app meanwhile.
  await act(async () => root.unmount()); root = createRoot(host); await show();
  await open('a');
  expect(at('.ideas-suggestion p')!.textContent).toBe('Water in the evening');
  await open('b');
  // And when a link from the board or the search opens the note.
  await show('a' + count);
  expect(at('.ideas-suggestion p')!.textContent).toBe('Water in the evening');
  await click('.ideas-suggestion button');
  expect([at<HTMLInputElement>('.ideas-open-title')!.value, at<HTMLTextAreaElement>('.ideas-note-field textarea')!.value]).toEqual(['Water in the evening', 'Less is lost.']);
  expect([at('.ideas-suggestion'), saveButton()!.textContent, studio.saveIdea.mock.calls]).toEqual([null, t.save, []]);
  confirm.mockReturnValue(true);
  await open('b'); await open('a');
  expect(at('.ideas-suggestion')).toBeNull();
});

it('does not offer an old proposal for a note that is already used', async () => {
  proposal = { suggestedTitle: 'Water in the evening' };
  await open('a'); await ask('How often?');
  ideas = ideas.map(item => item.id === 'a' + count ? { ...item, mergedIntoIdeaId: 'b' + count } : item);
  await act(async () => root.unmount()); root = createRoot(host); await show();
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('.ideas-stage-filter button')].find(item => item.textContent!.startsWith(t.all))!.click());
  await open('a');
  expect([at('.ideas-open') !== null, at('.ideas-suggestion')]).toEqual([true, null]);
});

it('does not count stored Windows line endings as a change once the text is as before', async () => {
  const body = 'First line\r\nSecond line';
  ideas = ideas.map(item => ({ ...item, body }));
  await act(async () => root.unmount()); root = createRoot(host); await show();
  await open('a');
  const field = '.ideas-open .ideas-note-field textarea', text = at<HTMLTextAreaElement>(field)!.value;
  await type(field, text + '!');
  expect([Boolean(saveButton()), leave()]).toEqual([true, false]);
  await type(field, text);
  expect([saveButton(), leave()]).toEqual([null, true]);
  expect(confirm).toHaveBeenCalledOnce();
  expect(studio.saveIdea).not.toHaveBeenCalled();
  // Another line break is a change.
  await type(field, text + '\n');
  expect(saveButton()).not.toBeNull();
});
