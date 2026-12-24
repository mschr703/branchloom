// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { IdeaGroups } from '../../src/renderer/components/IdeaGroups';
import { TeamIdeaCollection } from '../../src/renderer/components/TeamIdeaCollection';
import { groupIdeas, ideaGroupings, readIdeaSorting } from '../../src/renderer/idea-groups';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { Idea } from '../../src/shared/ideas';
import type { TeamIdeaRow } from '../../src/shared/team-trello';
import type { ProjectSnapshot } from '../../src/shared/types';

beforeEach(() => localStorage.clear());

const row = (id: string, list: string | null, review?: TeamIdeaRow['review']): TeamIdeaRow =>
  ({ id, title: 'Idea ' + id, list, collectedAt: '2026-03-01T10:00:00Z', taken: false, ...(review && { review }) });
const rows = (count: number, list: string, from = 0) => Array.from({ length: count }, (_, index) => row(list.toLowerCase() + (from + index), list));

async function mount(view: React.ReactNode, api: Record<string, unknown>, language: LanguagePreference = 'de') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<UiLanguageContext.Provider value={language}>{view}</UiLanguageContext.Provider>));
  const click = (element: Element | null | undefined) => act(async () => (element as HTMLElement).click());
  const change = (field: HTMLInputElement | HTMLSelectElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  /** Every group with its number and the titles that are in view. */
  const groups = () => [...host.querySelectorAll('.idea-group')].map(group => [group.querySelector('.idea-group-name')?.textContent,
    [...group.querySelectorAll('.team-idea-title strong, .ideas-note-open strong')].map(item => item.textContent!.replace('Idea ', ''))]);
  const more = (group: number) => host.querySelectorAll('.idea-group')[group]!.querySelector<HTMLButtonElement>('.idea-more button');
  return { host, click, change, groups, more };
}
async function team(ideas: TeamIdeaRow[], arrange = false, language: LanguagePreference = 'de') {
  const teamWorkspace = vi.fn().mockResolvedValue({ member: { id: 'm', workspaceId: 'w', role: 'owner', revokedAt: null }, projects: [{ id: 'p', canEditDraft: true }] });
  const f = await mount(<TeamIdeaCollection projectId="p" workspaceId="w" expectedMemberId="m" />,
    { teamWorkspace, teamIdeas: vi.fn().mockResolvedValue({ projectId: 'p', texts: true, arrange, ideas }), orderTeamIdea: vi.fn() }, language);
  return { ...f, sort: () => f.host.querySelector<HTMLSelectElement>('select.idea-grouping') };
}

it('groups by what the ideas really carry and keeps the rest together at the end', () => {
  const ideas = [row('a', 'Later'), row('b', null, { priority: 'none' }), row('c', 'Now', { kind: 'concept', priority: 'high' }), row('d', 'Later', { kind: 'task', priority: 'urgent' })];
  const ids = (by: Parameters<typeof groupIdeas>[1]) => groupIdeas(ideas, by, ideas).map(group => group.key + ':' + group.ideas.map(idea => idea.id).join(''));
  expect(ids('list')).toEqual(['Later:ad', 'Now:c', ':b']);
  expect(ids('kind')).toEqual(['task:d', 'concept:c', ':ab']);
  expect(ids('priority')).toEqual(['urgent:d', 'high:c', ':ab']);
  // A search shortens the groups, but never changes their order.
  expect(groupIdeas([ideas[2]!, ideas[0]!], 'list', ideas).map(group => group.key)).toEqual(['Later', 'Now']);
  expect(ideaGroupings(ideas)).toEqual(['list', 'kind', 'priority']);
  // One list for everything sorts nothing.
  expect(ideaGroupings([row('a', 'Later'), row('b', 'Later')])).toEqual([]);
});

it('shows the open team ideas in blocks under their list, with the first ones of each', async () => {
  const f = await team([...rows(12, 'Later'), ...rows(8, 'Now'), row('own', null)]);
  const later = Array.from({ length: 12 }, (_, index) => 'later' + index), now = Array.from({ length: 8 }, (_, index) => 'now' + index);
  expect(f.groups()).toEqual([['Later 12', later.slice(0, 7)], ['Now 8', now], ['Ohne Liste 1', ['own']]]);
  // The heading already names the list.
  expect(f.host.querySelector('.idea-group li')!.textContent).not.toContain('Later');
  expect(f.more(0)!.textContent).toBe('5 weitere');
  await f.click(f.more(0));
  expect(f.groups()[0]).toEqual(['Later 12', later]);
  // The keyboard goes on with the first idea that has come into view.
  expect(document.activeElement?.closest('[data-idea]')?.getAttribute('data-idea')).toBe('later7');
  const heading = f.host.querySelector<HTMLButtonElement>('.idea-group-name button')!;
  expect(heading.getAttribute('aria-expanded')).toBe('true');
  await f.click(heading);
  expect(heading.getAttribute('aria-expanded')).toBe('false');
  expect(f.groups()[0]).toEqual(['Later 12', []]);
});

it('brings a requested idea into view once, out of a closed group too', async () => {
  const next = { current: undefined as string | undefined }, groups = [{ key: 'Later', ideas: rows(12, 'Later') }, { key: 'Now', ideas: rows(2, 'Now') }];
  let again = () => {};
  const Page = () => {
    const [, draw] = useState(0);
    again = () => draw(count => count + 1);
    return <IdeaGroups groups={groups} name={key => key} next={next}>{idea => <li key={idea.id} data-idea={idea.id}><button data-open>{idea.id}</button></li>}</IdeaGroups>;
  };
  const f = await mount(<Page />, {}), heading = f.host.querySelector<HTMLButtonElement>('.idea-group-name button')!;
  await f.click(heading);
  expect(heading.getAttribute('aria-expanded')).toBe('false');
  next.current = 'later10';
  await act(async () => again());
  expect(document.activeElement?.textContent).toBe('later10');
  expect(heading.getAttribute('aria-expanded')).toBe('true');
  // Whatever the person does next keeps the focus.
  heading.focus();
  await act(async () => again());
  expect(document.activeElement).toBe(heading);
});

it('sorts the blocks by type or priority or in the own order and remembers that', async () => {
  const ideas = [row('a', 'Later', { priority: 'low' }), row('b', 'Now', { kind: 'reference', priority: 'high' }), row('c', 'Now')];
  const f = await team(ideas);
  expect([...f.sort()!.options].map(item => item.textContent)).toEqual(['Trello-Liste', 'Typ', 'Priorität', 'Eigene Reihenfolge']);
  await f.change(f.sort()!, 'priority');
  expect(f.groups()).toEqual([['Hoch 1', ['b']], ['Niedrig 1', ['a']], ['Ohne Priorität 1', ['c']]]);
  expect(f.host.querySelector('.idea-group li')!.textContent).toContain('Now');
  await f.change(f.sort()!, 'kind');
  expect(f.groups().map(([name]) => name)).toEqual(['Referenz 1', 'Noch nicht eingeordnet 2']);
  await f.change(f.sort()!, 'own');
  expect(f.groups()).toEqual([[undefined, ['a', 'b', 'c']]]);
  expect((await team(ideas)).groups()).toEqual([[undefined, ['a', 'b', 'c']]]);
  // Another project keeps its own way.
  expect([readIdeaSorting('p'), readIdeaSorting('other')]).toEqual(['own', null]);
});

it('arranges in one plain list and goes back to the blocks afterwards', async () => {
  const f = await team([row('a', 'Later'), row('b', 'Now'), row('c', 'Later')], true);
  expect(f.groups()).toEqual([['Later 2', ['a', 'c']], ['Now 1', ['b']]]);
  const arrange = () => f.host.querySelector('.team-idea-arrange');
  await f.click(arrange());
  expect(f.host.querySelector('ul.arranging')).not.toBeNull();
  expect(f.groups()).toEqual([[undefined, ['a', 'b', 'c']]]);
  expect(f.sort()).toBeNull();
  await f.click(arrange());
  expect(f.groups()).toHaveLength(2);
});

it('leaves a collection without lists and choices in plain blocks', async () => {
  const f = await team(rows(30, 'Later'));
  expect(f.sort()).toBeNull();
  expect(f.groups()).toEqual([[undefined, Array.from({ length: 24 }, (_, index) => 'later' + index)]]);
  expect(f.host.querySelector('.team-idea-more')!.textContent).toContain('6');
});

const snapshot = { project: { id: 'p', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '' },
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [], sessions: [], workflows: [], notes: [] } as unknown as ProjectSnapshot;
const note = (id: string, extra: Partial<Idea> = {}): Idea => ({ id, projectId: 'p', title: 'Idea ' + id, body: 'Text ' + id, category: 'backlog', turns: [],
  cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...extra });
const local = (ideas: Idea[]) => mount(<IdeasView snapshot={snapshot} mutate={async action => action()} onOpenCard={vi.fn()} />, { ideas: vi.fn().mockResolvedValue(ideas) });

it('puts the own notes and the imported ones of this device in the same blocks', async () => {
  const f = await local([note('own'), note('b', { trelloList: 'Now', position: 1 }), note('a', { trelloList: 'Later', position: 0 }), note('c', { trelloList: 'Now', position: 2 })]);
  expect(f.groups()).toEqual([['Eigene Notizen 1', ['own']], ['Later 1', ['a']], ['Now 2', ['b', 'c']]]);
  const sort = f.host.querySelector<HTMLSelectElement>('select[aria-label="Reihenfolge"]')!;
  expect([...sort.options].map(item => item.textContent)).toEqual(['Trello-Liste', 'Zuletzt geändert', 'Eigene Reihenfolge']);
  await f.change(sort, 'recent');
  expect(f.groups()).toEqual([[undefined, ['own', 'b', 'a', 'c']]]);
  expect(f.host.querySelector('.ideas-note-move')).toBeNull();
  await f.change(sort, 'own');
  expect(f.host.querySelector('.ideas-note-move')).not.toBeNull();
  expect(readIdeaSorting('p')).toBe('own');
});

it('keeps the lists of this device in their place when an idea changes or gets a new place', async () => {
  const at = (day: number) => `2026-01-0${day}T00:00:00Z`;
  const ideas = [note('b', { trelloList: 'Later', createdAt: at(2), updatedAt: at(9) }), note('own', { createdAt: at(5), updatedAt: at(5) }),
    note('c', { trelloList: 'Done', createdAt: at(3), updatedAt: at(3) }), note('a', { trelloList: 'Now', createdAt: at(1), updatedAt: at(1) })];
  const order = ['Eigene Notizen 1', 'Now 1', 'Later 1', 'Done 1'];
  expect((await local(ideas)).groups().map(([name]) => name)).toEqual(order);
  expect((await local(ideas.map((idea, position) => ({ ...idea, position })))).groups().map(([name]) => name)).toEqual(order);
});

it('names the blocks in every language', async () => {
  const names = [];
  for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) {
    const f = await team([...rows(9, 'Later'), row('x', null)], false, language);
    names.push([f.groups()[1]![0], f.more(0)!.textContent]);
    f.host.remove();
  }
  expect(names).toEqual([['Without a list 1', '2 more'], ['Sans liste 1', '2 de plus'], ['无列表 1', '还有 2 条'], ['Без списка 1', 'Ещё 2']]);
});
