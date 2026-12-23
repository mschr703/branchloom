// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamIdeaCollection } from '../../src/renderer/components/TeamIdeaCollection';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { IdeaPart } from '../../src/shared/idea-split';
import { TEAM_ORDER_LOCKED } from '../../src/shared/team-run-order';
import type { TeamIdeaList, TeamIdeaRow } from '../../src/shared/team-trello';

const scope = { projectId: 'p', workspaceId: 'w', expectedMemberId: 'owner' };
const mixed = 'Der Automat nimmt nur Münzen. Zeige den Preis vor dem Kauf an.';
const row = (id: string, extra: Partial<TeamIdeaRow> = {}): TeamIdeaRow => ({ id, title: 'Idea ' + id, list: 'World', collectedAt: '2026-03-01T10:00:00Z', taken: false, ...extra });
const start = [row('a'), row('b', { title: 'Automat', excerpt: mixed }), row('c', { excerpt: 'One sentence only.' }), row('d', { taken: true, cardId: 'card' })];

async function setup({ ideas = start, divide = true, language = 'de' as LanguagePreference } = {}) {
  let saved = ideas;
  const update = (id: string, extra: Partial<TeamIdeaRow>) => saved.map(idea => idea.id === id ? { ...idea, ...extra } : idea);
  // The same rule as in the team service, on artificial ideas.
  const splitTeamIdea = vi.fn(async ({ ideaId, task, rule }: { ideaId: string; task: IdeaPart; rule: IdeaPart }) => {
    const list = update(ideaId, { taken: true, split: { role: 'source', taskId: 'task', ruleId: 'rule', undo: true } }), at = list.findIndex(idea => idea.id === ideaId) + 1;
    saved = [...list.slice(0, at), row('rule', { title: rule.title, excerpt: rule.body, split: { role: 'rule', sourceId: ideaId } }),
      row('task', { title: task.title, excerpt: task.body, split: { role: 'task', sourceId: ideaId } }), ...list.slice(at)];
    return { taskId: 'task', ruleId: 'rule' };
  });
  const undoTeamIdeaSplit = vi.fn(async ({ ideaId }: { ideaId: string }) => { saved = update(ideaId, { taken: false, split: undefined }).filter(idea => !['task', 'rule'].includes(idea.id)); });
  const teamIdeas = vi.fn(async (): Promise<TeamIdeaList> => ({ projectId: 'p', texts: true, arrange: true, ...(divide && { divide: true as const }), ideas: saved }));
  const teamIdeaText = vi.fn(async ({ ideaId }: { ideaId: string }) => ({ id: ideaId, description: mixed }));
  const member = { id: 'owner', workspaceId: 'w', role: 'owner', revokedAt: null };
  vi.stubGlobal('studio', { teamIdeas, teamIdeaText, splitTeamIdea, undoTeamIdeaSplit, teamWorkspace: async () => ({ member, projects: [{ id: 'p' }] }) });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><TeamIdeaCollection {...scope} /></UiLanguageContext.Provider>));
  const titles = () => [...host.querySelectorAll('li strong bdi')].map(item => item.textContent);
  const button = (label: string) => [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent)?.trim() === label)!;
  const press = (label: string) => act(async () => { button(label).focus(); button(label).click(); });
  const tick = (index: number) => act(async () => host.querySelectorAll<HTMLInputElement>('.idea-split-passages input')[index]!.click());
  const search = (value: string) => act(async () => {
    const field = host.querySelector<HTMLInputElement>('input[type=search]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { host, titles, button, press, tick, search, teamIdeas, splitTeamIdea, undoTeamIdeaSplit, text: () => host.textContent! };
}
/** The row that has the focus. */
const here = () => document.activeElement?.closest('li')?.querySelector('strong')?.textContent;

it('splits a mixed idea for the whole team and leads from the original to both parts and back', async () => {
  const f = await setup();
  // Only a text with more than one passage opens at all, and nothing is offered before it is open.
  expect([...f.host.querySelectorAll('li [aria-expanded]')].map(item => item.textContent)).toEqual(['Automat']);
  expect(f.button('Aufteilen')).toBeUndefined();
  await f.search('automat');
  await f.press('Automat');
  await f.press('Aufteilen');
  expect(f.host.querySelector('.team-idea-text')).toBeNull();
  expect(f.button('Zwei Ideen anlegen').disabled).toBe(true);
  await f.tick(1);
  await f.press('Zwei Ideen anlegen');
  expect(f.splitTeamIdea).toHaveBeenCalledExactlyOnceWith({ ...scope, ideaId: 'b', rule: { title: 'Automat', body: 'Der Automat nimmt nur Münzen.' },
    task: { title: 'Zeige den Preis vor dem Kauf an', body: 'Zeige den Preis vor dem Kauf an.' } });
  // The search would hide a part, so the list opens up and shows both at the place of the original.
  expect(f.titles()).toEqual(['Idea a', 'Automat', 'Zeige den Preis vor dem Kauf an', 'Idea c']);
  expect(here()).toBe('Automat');
  expect(f.host.querySelector('[aria-live]')!.textContent).toBe('Regel und Aufgabe sind angelegt.');
  expect(f.text()).toContain('Regel aus');
  await f.press('Aufgabe aus: Automat');
  // The original is on no board. It stays under "Alle" with its text and both parts.
  expect(f.button('Alle 6').getAttribute('aria-pressed')).toBe('true');
  expect(f.button('Im Board 1')).toBeDefined();
  expect(document.activeElement!.closest('li')!.textContent).toContain('Aufgeteilt');
  expect(document.activeElement!.closest('li')!.textContent).toContain(mixed);
  await f.press('Aufgabe: Zeige den Preis vor dem Kauf an');
  expect(f.button('Offen 4').getAttribute('aria-pressed')).toBe('true');
  expect(here()).toBe('Zeige den Preis vor dem Kauf an');
});

it('takes a split back from the original and keeps the way back away once a part is used', async () => {
  const f = await setup();
  await f.press('Automat'); await f.press('Aufteilen'); await f.tick(0); await f.press('Zwei Ideen anlegen');
  await f.press('Alle 6');
  await f.press('Teilung zurücknehmen');
  expect(f.undoTeamIdeaSplit).toHaveBeenCalledExactlyOnceWith({ ...scope, ideaId: 'b' });
  expect(f.titles()).toEqual(['Idea a', 'Automat', 'Idea c']);
  expect(here()).toBe('Automat');
  const used = await setup({ ideas: [row('s', { taken: true, split: { role: 'source', taskId: 't', ruleId: 'gone', undo: false } }), row('t', { taken: true, cardId: 'card', split: { role: 'task', sourceId: 's' } })] });
  await used.press('Alle 2');
  expect(used.button('Teilung zurücknehmen')).toBeUndefined();
  // A part that is missing in the list gets no dead link.
  expect(used.host.querySelectorAll('.team-idea-parts button')).toHaveLength(2);
  await used.press('Aufgabe: Idea t');
  expect(used.button('Im Board 1').getAttribute('aria-pressed')).toBe('true');
});

it('keeps the selection when the team server does not confirm and says what blocks a running project', async () => {
  const f = await setup();
  await f.press('Automat'); await f.press('Aufteilen'); await f.tick(1);
  expect(f.button('Ordnen')).toBeUndefined();
  f.splitTeamIdea.mockRejectedValueOnce(Error('offline')).mockRejectedValueOnce(Error('Error invoking remote method: ' + TEAM_ORDER_LOCKED));
  const loads = f.teamIdeas.mock.calls.length;
  await f.press('Zwei Ideen anlegen');
  expect(f.host.querySelector('[role=alert]')!.textContent).toBe('Die Teilung wurde nicht bestätigt. Prüfe die Verbindung und versuche es erneut.');
  // The answer may have been lost after the team server had saved it, so the list is read again.
  expect(f.teamIdeas.mock.calls.length).toBe(loads + 1);
  expect(f.host.querySelectorAll<HTMLInputElement>('.idea-split-passages input')[1]!.checked).toBe(true);
  await f.press('Zwei Ideen anlegen');
  expect(f.host.querySelector('[role=alert]')!.textContent).toContain('Warteschlange');
  await f.press('Abbrechen');
  expect(f.host.querySelector('.team-idea-text')!.textContent).toBe(mixed);
  expect(document.activeElement).toBe(f.button('Aufteilen'));
  expect(f.button('Ordnen')).toBeDefined();
});

it('shows the parts of an idea far down a long list that only a search had brought up', async () => {
  const f = await setup({ ideas: [...Array.from({ length: 40 }, (_, index) => row('n' + index)), row('b', { title: 'Automat', excerpt: mixed })] });
  await f.search('automat');
  await f.press('Automat'); await f.press('Aufteilen'); await f.tick(1); await f.press('Zwei Ideen anlegen');
  expect(f.titles()).toHaveLength(41);
  expect(here()).toBe('Automat');
});

it('offers no split without the right, while arranging, or for an idea that is already used', async () => {
  const reader = await setup({ divide: false });
  expect(reader.host.querySelector('li [aria-expanded]')).toBeNull();
  const f = await setup({ ideas: [row('b', { title: 'Automat', excerpt: mixed, more: true }), row('d', { title: 'Used', excerpt: mixed, more: true, taken: true })] });
  await f.press('Automat');
  expect(f.button('Aufteilen')).toBeDefined();
  await f.press('Alle 2');
  await f.press('Used');
  expect([...f.host.querySelectorAll('button')].filter(item => item.textContent?.trim() === 'Aufteilen')).toHaveLength(1);
  const two = await setup();
  await two.press('Automat');
  await two.press('Ordnen');
  expect(two.button('Aufteilen')).toBeUndefined();
});

it.each(LANGUAGE_OPTIONS.filter(option => option.value !== 'de'))('names the split in $value', async ({ value }) => {
  const ideas = [row('s', { title: 'S', taken: true, excerpt: 'x', split: { role: 'source', taskId: 't', ruleId: 'r', undo: true } }), row('r', { title: 'R', split: { role: 'rule', sourceId: 's' } }),
    row('t', { title: 'T', split: { role: 'task', sourceId: 's' } }), row('b', { title: 'B', excerpt: mixed })];
  const f = await setup({ ideas, language: value });
  await f.press('B');
  await act(async () => f.host.querySelector<HTMLButtonElement>('.team-idea-divide button')!.click());
  await act(async () => f.host.querySelectorAll<HTMLButtonElement>('.ideas-stage-filter button')[2]!.click());
  expect(f.host.querySelectorAll('.team-idea-parts')).toHaveLength(3);
  expect(f.text().replaceAll(mixed, '').replaceAll('Der Automat nimmt nur Münzen.', '').replaceAll('Zeige den Preis vor dem Kauf an.', '')).not.toMatch(/Regel|Aufgabe|Teilung|Idee|Original|Aufgeteilt|undefined/);
});
