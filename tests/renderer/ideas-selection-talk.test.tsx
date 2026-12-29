// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { ideaSelectionCount, ideaSelectionText } from '../../src/renderer/components/idea-selection-language';
import { ideasCopy } from '../../src/renderer/components/ideas-language';
import type { Idea, IdeaReply } from '../../src/shared/ideas';
import type { DraftTurn } from '../../src/shared/task-draft';
import type { ProjectSnapshot } from '../../src/shared/types';

const projectId = 'garden', t = ideasCopy.de, s = ideaSelectionText('de');
const agent = { id: 'one', name: 'Codex', kind: 'codex', command: '/usr/bin/codex', args: [], model: null, enabled: true, detected: true };
const snapshot = { project: { id: projectId, name: 'Garden', path: '/garden', createdAt: '' },
  columns: [{ id: 'todo', projectId, name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [agent], sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as unknown as ProjectSnapshot;
type Ask = { ideaIds: string[]; previewToken: string; turns: DraftTurn[] };
let host: HTMLElement, root: Root, ideas: Idea[], hold: Promise<void> | undefined, count = 0;
let confirm: ReturnType<typeof vi.fn>, leave: () => boolean;
const studio = {
  ideas: async () => ideas,
  workflowAgentSettings: async () => ({ agentId: 'one', model: null, effort: null }),
  saveIdea: vi.fn(async (input: Partial<Idea>) => {
    const next = { ...ideas.find(item => item.id === input.id)!, ...input, updatedAt: '2026-02-01T00:00:00.000Z' };
    ideas = ideas.map(item => item.id === next.id ? next : item); return next;
  }),
  previewIdeaSelection: vi.fn(async ({ ideaIds }: { ideaIds: string[] }) => {
    const chosen = ideaIds.map(id => ideas.find(item => item.id === id)!);
    return { projectId, ideas: chosen, previewToken: chosen.map(item => item.id + item.updatedAt).join() };
  }),
  discussIdeaSelection: vi.fn(async ({ ideaIds, previewToken, turns }: Ask): Promise<IdeaReply> => {
    await hold;
    if (ideaIds.map(id => id + ideas.find(item => item.id === id)!.updatedAt).join() !== previewToken) throw new Error('Eine ausgewählte Idee hat sich seit der Vorschau geändert. Bitte erneut prüfen.');
    return { reply: 'Reply to ' + turns.at(-1)!.text, suggestedTitle: 'Joint note', suggestedBody: 'Both', suggestedCategory: 'idea' };
  }),
  previewIdeaSynthesis: vi.fn(async (input: { title: string; body: string }) => ({ projectId, sourceIdeas: [], category: 'idea', previewToken: 'draft', ...input })),
  saveIdeaSynthesis: vi.fn(async ({ title, body }: { title: string; body: string }) => {
    const saved = { ...ideas[0]!, id: 'joint' + count, title, body }; ideas = [saved, ...ideas]; return saved;
  }),
  conversationAgent: async () => ({ settings: { agentId: 'one' }, workflowId: null, overrideId: 'one' }),
  brainstormIdeas: vi.fn(async () => ({ reply: 'One thought', features: [] })),
};

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  confirm = vi.fn(() => false); vi.stubGlobal('confirm', confirm); vi.stubGlobal('studio', studio);
  hold = undefined; vi.clearAllMocks(); count++;
  ideas = ['a', 'b', 'c'].map(name => ({ id: name + count, projectId, title: 'Idea ' + name, body: 'Text ' + name, category: 'idea', turns: [],
    cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }));
  host = document.body.appendChild(document.createElement('main'));
  await enter();
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });

const enter = async (openIdeaId?: string) => {
  root = createRoot(host);
  await act(async () => { root.render(<IdeasView openIdeaId={openIdeaId} snapshot={snapshot} mutate={async action => action()} onOpenCard={() => undefined}
    registerLeaveGuard={guard => { leave = guard; return () => undefined; }} />); });
};
/** Another area takes the place of the ideas room, and the person comes back. */
const away = () => act(async () => root.unmount());
const at = <E extends HTMLElement>(css: string) => host.querySelector<E>(css);
const click = (css: string) => act(async () => at(css)!.click());
const press = (text: string) => act(async () => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === text)!.click());
const check = (name: string) => click(`[data-idea="${name + count}"] input`);
const checked = () => [...host.querySelectorAll<HTMLElement>('[data-idea]')].filter(item => item.querySelector('input:checked')).map(item => item.dataset.idea![0]);
const type = (css: string, value: string) => act(async () => {
  const field = at<HTMLTextAreaElement | HTMLInputElement>(css)!;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});
const question = '.ideas-selection-discussion .ideas-ask textarea', draft = '.ideas-selection-suggestion input';
const field = () => at<HTMLTextAreaElement>(question);
const ask = async (text: string) => { await type(question, text); await click('.ideas-ask-send'); };
const talk = () => [...host.querySelectorAll('.ideas-selection-discussion .idea-turns p')].map(item => item.lastChild!.textContent);
const sent = () => studio.discussIdeaSelection.mock.lastCall![0];
const begin = async () => { await check('a'); await check('b'); await press(s('review')); };

it('keeps the talk about several notes and the edited draft when the person goes elsewhere', async () => {
  await begin();
  await ask('What fits?');
  await type(draft, 'My own title');
  expect(leave()).toBe(true);
  await away(); await enter();
  expect(checked()).toEqual(['a', 'b']);
  expect(talk()).toEqual(['What fits?', 'Reply to What fits?']);
  expect(at<HTMLInputElement>(draft)!.value).toBe('My own title');
  await ask('And then?');
  expect(sent().turns.map(turn => turn.text)).toEqual(['What fits?', 'Reply to What fits?', 'And then?']);
  expect(studio.previewIdeaSelection).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
});

it('lets more notes be planned than one talk takes, and only the talk names its limit', async () => {
  await away();
  const names = [...'abcdefg'], limit = s('tooMany', { n: 6 });
  ideas = names.map(name => ({ ...ideas[0]!, id: name + count, title: 'Idea ' + name }));
  vi.stubGlobal('studio', { ...studio, projectPlanning: vi.fn(), taskTransfer: vi.fn(), starterCards: vi.fn() });
  await enter();
  for (const name of names) await check(name);
  const review = () => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === s('review'))!;
  expect(checked().sort()).toEqual(names);
  expect(at('.idea-plan-entry [role="status"]')?.textContent).toBe('Ausgewählte Ideen · 7');
  expect(at<HTMLButtonElement>('.idea-plan-entry .primary-button')!.disabled).toBe(false);
  expect(review().disabled).toBe(true);
  expect(host.textContent).toContain(limit);
  await check('g');
  expect(host.textContent).not.toContain(limit);
  await press(s('review'));
  expect(studio.previewIdeaSelection).toHaveBeenCalledOnce();
  expect(ideaSelectionCount('ru', 21)).toBe('Выбрана 21 сохранённая идея.');
});

it('takes in an answer that arrives while the person is elsewhere', async () => {
  await begin();
  let answer = () => {}; hold = new Promise(done => { answer = done; });
  await ask('Takes long?');
  expect(leave()).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
  await away(); await enter();
  expect([field()!.value, field()!.disabled]).toEqual(['Takes long?', true]);
  await act(async () => answer());
  expect(talk()).toEqual(['Takes long?', 'Reply to Takes long?']);
  expect([field()!.value, field()!.disabled]).toEqual(['', false]);

  hold = new Promise(done => { answer = done; });
  await ask('Again?');
  await away(); await act(async () => answer()); await enter();
  expect(talk().slice(2)).toEqual(['Again?', 'Reply to Again?']);
});

it('gives the question back when the agent failed while the person was elsewhere', async () => {
  await begin();
  let fail = () => {}; hold = new Promise((_, no) => { fail = () => no(new Error('offline')); });
  await ask('Will it work?');
  await away(); await act(async () => fail()); await enter();
  expect(field()!.value).toBe('Will it work?');
  expect(at('.ideas-selection-discussion [role=alert]')).not.toBeNull();
  expect(leave()).toBe(false);
  expect(confirm).toHaveBeenCalledWith(t.discard);
  // Given up on purpose, so neither comes back.
  await away(); await enter();
  expect([field()!.value, at('.ideas-selection-discussion [role=alert]')]).toEqual(['', null]);
});

it('asks for a new review when the agent side knows a newer note than the list', async () => {
  await begin();
  ideas = ideas.map(item => ({ ...item, updatedAt: '2026-03-01T00:00:00.000Z' }));
  await ask('What fits?');
  expect(field()).toBeNull();
  expect(leave()).toBe(false);
  await press(s('review'));
  expect(field()!.value).toBe('What fits?');
  await click('.ideas-ask-send');
  expect(talk()).toEqual(['What fits?', 'Reply to What fits?']);
});

it('drops only the unsent message that the person agreed to discard', async () => {
  await begin();
  await ask('What fits?');
  await type(question, 'Not sent');
  confirm.mockReturnValue(true);
  expect(leave()).toBe(true);
  expect(confirm).toHaveBeenCalledOnce();
  await away(); await enter();
  expect(talk()).toHaveLength(2);
  expect(field()!.value).toBe('');
});

it('finds the talk again for the same notes in any order, and never for other notes', async () => {
  await begin();
  await ask('What fits?');
  const { ideaIds, previewToken } = sent();
  await check('c');
  expect([talk(), field()]).toEqual([[], null]);
  await press(s('review')); await ask('All three?');
  await press(t.clear);
  expect(at('.ideas-selection-discussion')).toBeNull();
  await check('b'); await check('a');
  expect(talk()).toHaveLength(2);
  await ask('And then?');
  expect(sent()).toMatchObject({ ideaIds, previewToken });
  expect(confirm).not.toHaveBeenCalled();
});

it('shows the old talk after a note was changed, but sends nothing of it before a new review', async () => {
  await begin();
  await ask('What fits?');
  await click(`[data-idea="a${count}"] .ideas-note-open`);
  await type('.ideas-open-title', 'Changed'); await click('.ideas-open .ideas-editor-foot button');
  await click('.ideas-open-close');
  await check('a'); await check('b');
  expect(talk()).toHaveLength(2);
  expect(field()).toBeNull();
  expect(at('.ideas-selection-discussion')!.textContent).toContain('hat sich seit der Vorschau geändert');
  await press(s('review'));
  await ask('Now?');
  expect(sent().turns.map(turn => turn.text)).toEqual(['Now?']);
  expect(sent().previewToken).toContain('2026-02-01');
});

it('starts over when the person deletes the talk', async () => {
  await begin();
  expect(at('.ideas-selection-discussion .icon-button')).toBeNull();
  await ask('What fits?');
  const remove = `.ideas-selection-discussion [aria-label="${t.deleteChat}"]`;
  await click(remove);
  expect(confirm).toHaveBeenCalledWith(t.discardChat);
  expect(talk()).toHaveLength(2);
  confirm.mockReturnValue(true);
  await click(remove);
  expect([talk(), at(draft)]).toEqual([[], null]);
  await ask('Fresh?');
  expect(sent().turns).toEqual([{ role: 'user', text: 'Fresh?' }]);
  expect(studio.previewIdeaSelection).toHaveBeenCalledOnce();
});

it('puts the draft away once it is a note and keeps the talk', async () => {
  await begin();
  await ask('What fits?');
  await press(s('checkDraft'));
  await type(question, 'Not sent'); confirm.mockReturnValue(true);
  await press(s('save'));
  expect(confirm).toHaveBeenCalledWith(s('discard'));
  expect(at<HTMLInputElement>('.ideas-open-title')!.value).toBe('Joint note');
  await away(); await enter();
  expect(checked()).toEqual([]);
  await check('a'); await check('b');
  expect(talk()).toHaveLength(2);
  expect([at(draft), field()!.value]).toEqual([null, '']);
});

it('leaves the notes unchecked when there was no talk, one is used up, or another note is opened', async () => {
  await check('a');
  await away(); await enter();
  expect(checked()).toEqual([]);
  await check('a'); await check('b');
  await away(); await enter();
  expect(checked()).toEqual([]);
  await begin();
  await away(); await enter('c' + count);
  expect(checked()).toEqual([]);
  expect(at<HTMLInputElement>('.ideas-open-title')!.value).toBe('Idea c');
  await check('a'); await check('b'); await check('c'); await press(s('review'));
  await away();
  ideas = ideas.map(item => item.title === 'Idea a' ? { ...item, cardId: 'card' } : item);
  await enter();
  expect(checked()).toEqual([]);
});

it('remembers the notes when the list could not be read once', async () => {
  await begin();
  await away();
  const read = studio.ideas; studio.ideas = async () => { throw new Error('offline'); };
  try { await enter(); await away(); } finally { studio.ideas = read; }
  await enter();
  expect(checked()).toEqual(['a', 'b']);
});

it('shows the talk with one checked note again as well', async () => {
  await check('a');
  await type('.ideas-ask textarea', 'And this one?'); await click('.ideas-ask-send');
  expect(at('.brainstorm-log')!.textContent).toContain('One thought');
  await away(); await enter();
  expect(checked()).toEqual(['a']);
  expect(at('.brainstorm-log')!.textContent).toContain('One thought');
});

it('shows the whole talk and hands only the latest part to the agent', async () => {
  await begin();
  for (let round = 1; round <= 7; round++) await ask('Question ' + round);
  expect([talk().length, talk()[0]]).toEqual([14, 'Question 1']);
  expect([sent().turns.length, sent().turns[0]!.text]).toEqual([11, 'Question 2']);
});

it('comes back to the latest answer, or to what went wrong', async () => {
  const top = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { return 40 * [...this.parentElement!.children].indexOf(this); });
  const shown: Element[] = [];
  Element.prototype.scrollIntoView = function () { shown.push(this); };
  try {
    await begin();
    await ask('One?'); await ask('Two?');
    expect(at('.ideas-selection-discussion .idea-turns')!.scrollTop).toBe(120);
    await away(); await enter();
    expect(at('.ideas-selection-discussion .idea-turns')!.scrollTop).toBe(120);
    expect(shown).toEqual([]);
    let fail = () => {}; hold = new Promise((_, no) => { fail = () => no(new Error('offline')); });
    await ask('Three?');
    await away(); await act(async () => fail()); await enter();
    expect(shown).toEqual([at('.ideas-selection-discussion [role=alert]')]);
  } finally { top.mockRestore(); Reflect.deleteProperty(Element.prototype, 'scrollIntoView'); }
});
