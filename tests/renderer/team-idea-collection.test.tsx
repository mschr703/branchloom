// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SharedIdeasView } from '../../src/renderer/components/SharedIdeasView';
import { TeamIdeaCollection } from '../../src/renderer/components/TeamIdeaCollection';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { teamTrelloText } from '../../src/renderer/components/team-trello-import-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { TeamIdeaList, TeamIdeaRow } from '../../src/shared/team-trello';
import { filterChoice } from './filter-choice';

const scope = { projectId: 'p', workspaceId: 'w', expectedMemberId: 'reader' };
const row = (id: string, extra: Partial<TeamIdeaRow> = {}): TeamIdeaRow => ({ id, title: 'Idea ' + id, list: 'World', collectedAt: '2026-03-01T10:00:00Z', taken: false, ...extra });
const reader = [row('a'), row('b', { list: 'Rules' }), row('c', { taken: true, cardId: 'card-c' }), row('d', { taken: true }), row('e', { list: null })];

function setup(list: TeamIdeaList | undefined, language: LanguagePreference = 'de') {
  const member = { id: 'reader', workspaceId: 'w', role: 'viewer', revokedAt: null };
  const api = { teamWorkspace: vi.fn().mockResolvedValue({ member, projects: [{ id: 'p', canEditDraft: false }] }), agents: vi.fn().mockResolvedValue([]),
    teamBoard: vi.fn(), teamWhiteboard: vi.fn().mockResolvedValue({ projectId: 'p', nodes: [] }),
    teamIdeas: vi.fn().mockResolvedValue(list), teamIdeaText: vi.fn() };
  const card = vi.fn(), host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = () => act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <SharedIdeasView {...scope} onOpenWhiteboard={vi.fn()} onOpenCard={card} /></UiLanguageContext.Provider>));
  const change = (selector: string, value: string) => act(async () => {
    const field = host.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  const titles = () => [...host.querySelectorAll('.team-ideas li strong')].map(item => item.textContent);
  const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('.team-ideas button')].find(item => item.textContent?.includes(text))!;
  const click = (element: Element) => act(async () => (element as HTMLElement).click());
  return { host, root, api, card, render, change, titles, button, click };
}

it('shows every reader the open ideas by title and list and leads a transferred one to its card', async () => {
  const f = setup({ projectId: 'p', texts: false, ideas: reader });
  await f.render();
  expect(f.api.teamIdeas).toHaveBeenCalledExactlyOnceWith(scope);
  expect(f.titles()).toEqual(['Idea a', 'Idea b', 'Idea e']);
  expect(f.host.querySelector('.team-ideas')!.textContent).toContain('Beschreibungen sehen Besitzer und Admins');
  expect(f.host.querySelector('.team-ideas li [aria-expanded]')).toBeNull();
  await filterChoice(f.host, 'Herkunft').choose('Rules (1)');
  expect(f.titles()).toEqual(['Idea b']);
  expect(f.host.querySelector('.active-filter')?.textContent).toBe('Herkunft: Rules');
  await f.click(f.host.querySelector('[aria-label="Alle Filter zurücksetzen"]'));
  expect(f.titles()).toEqual(['Idea a', 'Idea b', 'Idea e']);
  await f.click(f.button('Im Board'));
  expect(f.titles()).toEqual(['Idea c', 'Idea d']);
  const open = [...f.host.querySelectorAll<HTMLButtonElement>('.team-ideas li button')];
  expect(open.map(item => item.getAttribute('aria-label'))).toEqual(['„Idea c“ im Board öffnen']);
  await f.click(open[0]!);
  expect(f.card).toHaveBeenCalledExactlyOnceWith('card-c');
  await f.change('.team-ideas input', 'nothing like it');
  expect(f.titles()).toEqual([]);
  expect(f.host.querySelector('.team-ideas')!.textContent).toContain('Keine Notizen für diese Suche');
  expect(f.api.teamIdeaText).not.toHaveBeenCalled();
});

it('opens the full text on request, keeps the search and offers another try after a failure', async () => {
  const f = setup({ projectId: 'p', texts: true, ideas: [row('a', { excerpt: 'Start of a long text', more: true }), row('b', { excerpt: 'Whole text' }), row('c', { hidden: true })] });
  f.api.teamIdeaText.mockRejectedValueOnce(Error('offline')).mockResolvedValue({ id: 'a', description: 'Start of a long text\n\nand its end' });
  await f.render();
  expect(f.host.querySelector('.team-ideas')!.textContent).not.toContain('Beschreibungen sehen Besitzer');
  expect(f.host.querySelector('.team-ideas')!.textContent).toContain('Text gesperrt');
  expect(f.host.querySelectorAll('.team-ideas li [aria-expanded]')).toHaveLength(1);
  await f.change('.team-ideas input', 'LONG');
  expect(f.titles()).toEqual(['Idea a']);
  const title = () => f.host.querySelector('.team-ideas li [aria-expanded]')!;
  await f.click(title());
  expect(f.host.querySelector('.team-ideas [role="alert"]')).not.toBeNull();
  await f.click(f.host.querySelector('.team-ideas [role="alert"] button')!);
  expect(title().getAttribute('aria-expanded')).toBe('true');
  expect(f.host.querySelector('.team-idea-text')!.textContent).toBe('Start of a long text\n\nand its end');
  expect(f.api.teamIdeaText).toHaveBeenLastCalledWith({ ...scope, ideaId: 'a' });
  expect(f.host.querySelector<HTMLInputElement>('.team-ideas input')!.value).toBe('LONG');
  await f.click(title());
  expect(f.host.querySelector('.team-idea-text')).toBeNull();
});

it('stays out of the way for an older team server', async () => {
  const f = setup(undefined);
  await f.render();
  expect(f.host.querySelector('.team-ideas')).toBeNull();
  expect(f.host.querySelector('.shared-boxes')).not.toBeNull();
});

it.each(LANGUAGE_OPTIONS)('has its place before anything was shared, with nothing to filter, in $value', async ({ value }) => {
  const f = setup({ projectId: 'p', texts: false, ideas: [] }, value);
  await f.render();
  const section = f.host.querySelector('.team-ideas')!;
  expect(section.querySelector('h2')!.textContent).toBe(section.getAttribute('aria-label'));
  expect([...section.querySelectorAll('p')].map(item => item.textContent)).toEqual([teamTrelloText(value)('noneYet')]);
  expect(section.querySelectorAll('button, input, select')).toHaveLength(1);
});

it('drops the list when it can no longer be confirmed and loads it again on request', async () => {
  const f = setup({ projectId: 'p', texts: false, ideas: reader });
  await f.render();
  f.api.teamIdeas.mockRejectedValueOnce(Error('offline'));
  await f.click(f.host.querySelector('.team-ideas header .icon-button')!);
  expect(f.titles()).toEqual([]);
  expect(f.host.querySelector('.team-ideas [role="alert"]')!.textContent).toContain('nicht verfügbar');
  await f.click(f.host.querySelector('.team-ideas [role="alert"] button')!);
  expect(f.titles()).toEqual(['Idea a', 'Idea b', 'Idea e']);
});

it('loads again after a transfer without losing the search', async () => {
  const f = setup({ projectId: 'p', texts: false, ideas: reader });
  const show = (version: string) => act(async () => f.root.render(<TeamIdeaCollection {...scope} version={version} />));
  await show('before');
  await f.change('.team-ideas input', 'idea A');
  expect(f.titles()).toEqual(['Idea a']);
  f.api.teamIdeas.mockResolvedValue({ projectId: 'p', texts: false, ideas: reader.map(idea => ({ ...idea, taken: true })) });
  await show('after');
  expect(f.titles()).toEqual([]);
  await f.click(f.button('Im Board'));
  expect(f.titles()).toEqual(['Idea a']);
  expect(f.api.teamIdeas).toHaveBeenCalledTimes(2);
});

it.each(LANGUAGE_OPTIONS)('names everything in $value', async ({ value }) => {
  const f = setup({ projectId: 'p', texts: false, ideas: reader }, value);
  await f.render();
  const text = f.host.querySelector('.team-ideas')!.textContent!;
  if (value !== 'de') expect(text).not.toMatch(/Beschreibungen|Herkunft|Im Board/);
  expect(text).not.toContain('undefined');
});
