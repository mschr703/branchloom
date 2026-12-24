// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { ideasCopy } from '../../src/renderer/components/ideas-language';
import { ideaTextParts, type Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';

const projectId = 'garden';
const t = ideasCopy.de;
const idea = (id: string, more: Partial<Idea> = {}): Idea => ({ id, projectId, title: 'Idea ' + id, body: 'Text ' + id, category: 'idea', turns: [],
  cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', ...more });
const snapshot = { project: { id: projectId, name: 'Garden', path: '/garden', createdAt: '' },
  columns: [{ id: 'todo', projectId, name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [], sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as unknown as ProjectSnapshot;
let host: HTMLElement, root: Root, saveIdea: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('main'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren(); vi.unstubAllGlobals();
});

async function show(ideas: Idea[], more: object = {}, props: object = {}) {
  saveIdea = vi.fn(async (input: object) => ({ ...ideas[0], ...input }));
  vi.stubGlobal('studio', { ideas: async () => ideas, saveIdea, ...more });
  await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async action => action()} onOpenCard={() => undefined} {...props} />); });
}
const at = <E extends HTMLElement>(css: string) => host.querySelector<E>(css);
const click = (css: string) => act(async () => at(css)!.click());
const opener = (id: string) => `[data-idea="${id}"] .ideas-note-open`;
const field = () => at<HTMLTextAreaElement>('.ideas-note-field textarea');
const type = (element: HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
});
const press = (element: Element, key: string) => act(async () => { element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });

it('opens a note beside the list with everything that belongs to it', async () => {
  await show([idea('a'), idea('b')]);
  expect(at('.ideas-open')).toBeNull();
  await click(opener('b'));
  const panel = at('.ideas-side .ideas-open')!;
  expect(panel.getAttribute('aria-label')).toBe('Idea b');
  expect(panel.contains(field())).toBe(true);
  expect(field()!.value).toBe('Text b');
  expect(panel.querySelector('.ideas-convert')).not.toBeNull();
  expect(document.activeElement).toBe(panel);
  // One way to talk about this note, not a second free conversation below it.
  expect(host.querySelectorAll('.ideas-conversation')).toHaveLength(1);
  expect(panel.querySelector('.ideas-conversation')).not.toBeNull();
  // Above the list stays the small field for the next thought.
  expect(at('.ideas-capture')!.textContent).toBe(t.placeholder);
});

it.each(['button', 'key'])('closes the note by %s and gives the focus back to its block', async way => {
  await show([idea('a'), idea('b')]);
  await click(opener('b'));
  if (way === 'button') await click('.ideas-open-close');
  else await press(field()!, 'Escape');
  expect(at('.ideas-open')).toBeNull();
  expect(at('.ideas-side > .ideas-conversation')).not.toBeNull();
  expect(document.activeElement).toBe(at(opener('b')));
  expect(at('.ideas-editor')!.classList).toContain('compact');
});

it('asks before unsaved changes are closed', async () => {
  await show([idea('a')]);
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  await click(opener('a'));
  await type(field()!, 'Changed');
  await press(field()!, 'Escape');
  expect([confirm.mock.calls, field()!.value]).toEqual([[[t.discard]], 'Changed']);
  // The block that is already open leaves the text alone and asks nothing.
  await click(opener('a'));
  expect([confirm.mock.calls.length, field()!.value]).toEqual([1, 'Changed']);
  confirm.mockReturnValue(true);
  await click('.ideas-capture');
  expect(at('.ideas-open')).toBeNull();
  expect(document.activeElement).toBe(field());
  expect(field()!.value).toBe('');
});

it('changes the title in place', async () => {
  await show([idea('a')]);
  await click(opener('a'));
  const title = at<HTMLInputElement>('.ideas-open-title')!;
  expect(title.value).toBe('Idea a');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Better');
    title.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('.ideas-editor button[type=submit]');
  expect(saveIdea).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', title: 'Better', body: 'Text a' }));
  expect(at('.ideas-open .ideas-dirty')!.textContent).toBe(t.saved);
  expect(at('.ideas-open button[type=submit]:not(.ideas-ask *)')).toBeNull();
});

it('goes to the question of the note that is already open and keeps its unsaved text', async () => {
  await show([idea('a')], { workflowAgentSettings: async () => ({ agentId: null, model: null, effort: null }) });
  await click(opener('a'));
  await type(field()!, 'Changed');
  await act(async () => {
    [...host.querySelectorAll<HTMLButtonElement>('.ideas-note-foot button')].find(button => button.textContent!.includes(t.explore))!.click();
    await new Promise(resolve => requestAnimationFrame(resolve));
  });
  expect(document.activeElement).toBe(at('.ideas-ask textarea'));
  expect(field()!.value).toBe('Changed');
});

it('keeps the origin of an imported note out of the text and does not lose it', async () => {
  const origin = 'Trello-Liste: Backlog\nTrello-Labels: Shop';
  await show([idea('a', { body: 'Water\n\n' + origin, trelloList: 'Backlog', labels: 'Shop' }), idea('b', { body: origin, trelloList: 'Backlog', labels: 'Shop' })]);
  await click(opener('a'));
  expect(field()!.value).toBe('Water');
  expect(at('.ideas-open-origin')!.textContent).toContain('Backlog');
  await type(field()!, 'Water daily ');
  expect(field()!.value).toBe('Water daily ');
  await click('.ideas-editor button[type=submit]');
  expect(saveIdea).toHaveBeenLastCalledWith(expect.objectContaining({ body: 'Water daily \n\n' + origin }));
  await click('.ideas-open-close');
  await click(opener('b'));
  expect(field()!.value).toBe('');
});

it('splits an imported text exactly, whatever stands before the origin', () => {
  const trelloList = 'Backlog', source = 'Trello-Liste: Backlog';
  expect(ideaTextParts({ body: 'One\n\n\n' + source, trelloList })).toEqual({ text: 'One\n', source });
  expect(ideaTextParts({ body: source, trelloList })).toEqual({ text: '', source });
  expect(ideaTextParts({ body: 'One' })).toEqual({ text: 'One', source: '' });
  // A person who wrote on below the origin sees the whole text.
  expect(ideaTextParts({ body: source + '\n\nMore', trelloList })).toEqual({ text: source + '\n\nMore', source: '' });
});

it('brings a note into view that is opened from elsewhere', async () => {
  const many = Array.from({ length: 12 }, (_, index) => idea('n' + index, { trelloList: 'Backlog', body: 'Trello-Liste: Backlog' })), shown: unknown[] = [];
  HTMLElement.prototype.scrollIntoView = function () { shown.push(this.dataset.idea); };
  try {
    await show([...many, idea('own')], {}, { openIdeaId: 'n11' });
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    expect(at(opener('n11'))).not.toBeNull();
    expect(shown).toEqual(['n11']);
    expect(document.activeElement).toBe(field());
  } finally { Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView'); }
});

it('leaves the talk to the selected notes while one of them is open', async () => {
  await show([idea('a'), idea('b')]);
  await click(opener('a'));
  await act(async () => host.querySelectorAll<HTMLInputElement>('.ideas-note-select input').forEach(input => input.click()));
  expect(at('.ideas-open')).not.toBeNull();
  expect(at('.ideas-open .ideas-conversation')).toBeNull();
  expect(host.querySelectorAll('.ideas-side > .ideas-conversation')).toHaveLength(1);
});

it('opens a used note to read, without a field to talk about it', async () => {
  await show([idea('a'), idea('used', { cardId: 'card' })]);
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('.ideas-stage-filter button')].find(button => button.textContent!.startsWith(t.processed))!.click());
  await click(opener('used'));
  expect(at('.ideas-open')!.textContent).toContain(t.usedNote);
  expect(field()!.disabled).toBe(true);
  expect(at('.ideas-ask')).toBeNull();
});

it('closes only the small window of the agent with Escape, not the note around it', async () => {
  const agents = [{ id: 'one', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true, role: 'planning' }];
  await show([idea('a')], { workflowAgentSettings: async () => ({ agentId: 'one', model: null, effort: null }) }, { snapshot: { ...snapshot, agents } });
  await click(opener('a'));
  await click('.ideas-open .project-agent-trigger');
  await press(document.querySelector('.project-agent-picker select')!, 'Escape');
  expect(document.querySelector('.project-agent-picker')).toBeNull();
  expect(at('.ideas-open')).not.toBeNull();
  await press(field()!, 'Escape');
  expect(at('.ideas-open')).toBeNull();
});

it('leaves Escape to the keyboard of somebody who is composing a word', async () => {
  await show([idea('a')]);
  await click(opener('a'));
  await act(async () => { field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true })); });
  expect(at('.ideas-open')).not.toBeNull();
});
