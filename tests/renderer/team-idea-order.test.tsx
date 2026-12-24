// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamIdeaCollection } from '../../src/renderer/components/TeamIdeaCollection';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { TeamIdeaList, TeamIdeaOrder, TeamIdeaRow } from '../../src/shared/team-trello';
import { filterChoice } from './filter-choice';

const scope = { projectId: 'p', workspaceId: 'w', expectedMemberId: 'owner' };
const row = (id: string, extra: Partial<TeamIdeaRow> = {}): TeamIdeaRow => ({ id, title: 'Idea ' + id, list: 'World', collectedAt: '2026-03-01T10:00:00Z', taken: false, ...extra });
const four = [row('a'), row('b', { list: 'Rules' }), row('c'), row('d')];

async function setup(ideas: TeamIdeaRow[], arrange = true, language: LanguagePreference = 'de') {
  let saved = ideas;
  // The same rule as in the team service, on artificial ideas.
  const orderTeamIdea = vi.fn(async ({ ideaId, targetId, after }: Omit<TeamIdeaOrder, 'action'>) => {
    const moved = saved.find(idea => idea.id === ideaId)!;
    saved = saved.filter(idea => idea !== moved);
    saved.splice(saved.findIndex(idea => idea.id === targetId) + (after ? 1 : 0), 0, moved);
  });
  const teamIdeas = vi.fn(async (): Promise<TeamIdeaList> => ({ projectId: 'p', texts: true, ...(arrange && { arrange: true as const }), ideas: saved }));
  const member = { id: 'owner', workspaceId: 'w', role: 'owner', revokedAt: null };
  vi.stubGlobal('studio', { teamIdeas, orderTeamIdea, teamWorkspace: async () => ({ member, projects: [{ id: 'p' }] }) });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><TeamIdeaCollection {...scope} /></UiLanguageContext.Provider>));
  const titles = () => [...host.querySelectorAll('li strong')].map(item => item.textContent!.replace('Idea ', '')).join('');
  const button = (label: string) => [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent)?.trim() === label)!;
  const press = (label: string) => act(async () => { button(label).focus(); button(label).click(); });
  const key = (name: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
  const choose = (label: string, value: string) => act(async () => {
    const field = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return { host, titles, button, press, key, choose, teamIdeas, orderTeamIdea, order: () => saved.map(idea => idea.id).join('') };
}
const focused = () => document.activeElement?.getAttribute('aria-label');

it('arranges the shared list with buttons and keys and keeps the focus on the moved idea', async () => {
  const f = await setup(four);
  expect(f.button('Nach unten: Idea a')).toBeUndefined();
  await f.press('Ordnen');
  expect(f.button('Fertig').hasAttribute('aria-pressed')).toBe(false);
  expect(f.host.textContent).toContain('Die Reihenfolge gilt für das ganze Team.');
  expect(f.button('Nach oben: Idea a').disabled).toBe(true);
  await f.press('Nach unten: Idea a');
  expect(f.orderTeamIdea.mock.lastCall?.[0]).toEqual({ ...scope, ideaId: 'a', targetId: 'b', after: true });
  expect(f.titles()).toBe('bacd');
  expect(focused()).toBe('Nach unten: Idea a');
  expect(f.host.querySelector('[aria-live]')?.textContent).toBe('Idea a: Platz 2 von 4');
  await f.key('End');
  expect(f.titles()).toBe('bcda');
  expect(focused()).toBe('Nach oben: Idea a');
  await f.key('Home');
  await f.key('ArrowDown');
  expect(f.titles()).toBe('bacd');
  expect(f.order()).toBe('bacd');
  // The list was not loaded again for any of this.
  expect(f.teamIdeas).toHaveBeenCalledTimes(1);
  await f.press('Fertig');
  expect(f.button('Nach unten: Idea a')).toBeUndefined();
});

it('answers at once and sends quick moves one after the other', async () => {
  const f = await setup(four);
  await f.press('Ordnen');
  let release = () => {};
  const send = f.orderTeamIdea.getMockImplementation()!;
  f.orderTeamIdea.mockImplementationOnce(async change => { await new Promise<void>(resolve => { release = resolve; }); await send(change); });
  await f.press('Nach unten: Idea a');
  await f.key('ArrowDown'); await f.key('ArrowDown');
  expect(f.titles()).toBe('bcda');
  expect(f.orderTeamIdea).toHaveBeenCalledTimes(1);
  await act(async () => release());
  expect(f.orderTeamIdea).toHaveBeenCalledTimes(3);
  expect(f.order()).toBe('bcda');
});

it('keeps a move when the list is loaded again before the team server has confirmed it', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => { vi.useRealTimers(); });
  const f = await setup(four);
  await f.press('Ordnen');
  let release = () => {};
  const send = f.orderTeamIdea.getMockImplementation()!;
  f.orderTeamIdea.mockImplementationOnce(async change => { await new Promise<void>(resolve => { release = resolve; }); await send(change); });
  await f.press('Nach unten: Idea a');
  vi.setSystemTime(Date.now() + 61_000);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(f.teamIdeas).toHaveBeenCalledTimes(2);
  expect(f.titles()).toBe('bacd');
  await act(async () => release());
  expect(f.titles()).toBe('bacd');
  vi.setSystemTime(Date.now() + 61_000);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(f.teamIdeas).toHaveBeenCalledTimes(3);
  expect(f.titles()).toBe('bacd');
});

it('returns to the saved order when the team server does not confirm a move', async () => {
  const f = await setup(four);
  await f.press('Ordnen');
  let fail = () => {};
  f.orderTeamIdea.mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(Error('offline')); }));
  await f.press('Nach unten: Idea a');
  await f.key('ArrowDown');
  expect(f.titles()).toBe('bcad');
  await act(async () => fail());
  // The second move built on the first one, so it is not sent on its own.
  expect(f.orderTeamIdea).toHaveBeenCalledTimes(1);
  expect(f.titles()).toBe('abcd');
  expect(f.host.querySelector('[role=alert]')?.textContent).toBe('Die Änderung wurde nicht bestätigt. Du siehst die gespeicherte Reihenfolge.');
  await f.press('Nach unten: Idea a');
  expect(f.host.querySelector('[role=alert]')).toBeNull();
  expect(f.order()).toBe('bacd');
});

it('drops an idea next to another one and passes the neighbour that a filter shows', async () => {
  const f = await setup(four);
  await f.press('Ordnen');
  const data = new Map<string, string>(), rows = () => [...f.host.querySelectorAll<HTMLElement>('li')];
  const transfer = { setData: (type: string, value: string) => data.set(type, value), getData: (type: string) => data.get(type) ?? '', effectAllowed: '', dropEffect: '' };
  const drag = (type: string, target: HTMLElement, clientY = 0) => act(async () => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
    Object.defineProperty(event, 'dataTransfer', { value: transfer });
    target.dispatchEvent(event);
  });
  await drag('dragstart', rows()[3]!);
  await drag('dragover', rows()[0]!, -1);
  expect(rows()[0]!.dataset.drop).toBe('before');
  await drag('drop', rows()[0]!, -1);
  expect(rows()[0]!.dataset.drop).toBeUndefined();
  expect(f.titles()).toBe('dabc');
  await filterChoice(document, 'Herkunft').choose('World (3)');
  await f.press('Nach oben: Idea c');
  expect(f.orderTeamIdea.mock.lastCall?.[0]).toMatchObject({ ideaId: 'c', targetId: 'a', after: false });
  await filterChoice(document, 'Herkunft').choose('World (3)');
  expect(f.titles()).toBe('dcab');
  // Something else that is dragged over the list changes nothing.
  data.clear();
  await drag('drop', rows()[0]!, 1);
  expect(f.titles()).toBe('dcab');
});

it('shows an idea that went to the end of a long list', async () => {
  const f = await setup(Array.from({ length: 60 }, (_, index) => row(String(index).padStart(2, '0'))));
  await f.press('Ordnen');
  expect(f.host.querySelectorAll('li')).toHaveLength(24);
  await act(async () => f.button('Nach unten: Idea 03').focus());
  await f.key('End');
  expect(f.host.querySelectorAll('li')).toHaveLength(60);
  expect(focused()).toBe('Nach oben: Idea 03');
});

it('offers no order without the right, for a single idea and for ideas on the board', async () => {
  expect((await setup(four, false)).button('Ordnen')).toBeUndefined();
  expect((await setup([row('a'), row('b', { taken: true })])).button('Ordnen')).toBeUndefined();
  const f = await setup([...four, row('e', { taken: true }), row('f', { taken: true })]);
  await f.press('Ordnen');
  await act(async () => [...f.host.querySelectorAll('button')].find(item => item.textContent!.startsWith('Im Board'))!.click());
  expect(f.button('Fertig')).toBeUndefined();
  expect(f.host.querySelector('[aria-label^="Nach unten"]')).toBeNull();
});

it.each(LANGUAGE_OPTIONS)('names the order in $value', async ({ value }) => {
  const f = await setup(four, true, value);
  await act(async () => f.host.querySelector<HTMLButtonElement>('header .text-button')!.click());
  const text = f.host.textContent!;
  if (value !== 'de') expect(text).not.toMatch(/Ordnen|Fertig|Reihenfolge/);
  expect(text).not.toContain('undefined');
});
