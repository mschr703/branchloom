// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SharedIdeasView } from '../../src/renderer/components/SharedIdeasView';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { ProjectPlanningRequest, ProjectPlanningState } from '../../src/shared/project-planning';
import type { TeamIdeaRow } from '../../src/shared/team-trello';

const scope = { projectId: 'p', workspaceId: 'w', expectedMemberId: 'lead' };
const row = (id: string, extra: Partial<TeamIdeaRow> = {}): TeamIdeaRow => ({ id, title: 'Idea ' + id, list: 'World', collectedAt: '2026-03-01T10:00:00Z', taken: false, ...extra });
const some = () => [row('a'), row('b', { list: 'Rules' }), row('c', { taken: true, cardId: 'card-c' }), row('d'), row('e', { taken: true, split: { role: 'source', task: 'a', rule: 'b' } as never })];

function setup({ ideas = some(), role = 'owner', rights = {}, language = 'de' as LanguagePreference } = {}) {
  const state = { ideas };
  const member = { id: 'lead', workspaceId: 'w', role, revokedAt: null };
  const project = { id: 'p', name: 'Synthetic', canEditDraft: true, canProposePlan: true, canAcceptPlan: true, canManageTask: true, canStartAgent: true, ...rights };
  const plan = (): ProjectPlanningState => ({ status: 'idle', digest: JSON.stringify(state.ideas), completed: 0, covered: 0, batches: 1, total: 2,
    cards: state.ideas.filter(idea => !idea.taken).map(({ id, title, list }) => ({ id, title, column: list!, columnId: 'ideas', priority: 'none', after: [] })),
    excluded: { archived: 0, completed: 0, locked: 0 }, ideaColumns: [{ id: 'todo', name: 'To do' }], canApply: true, canPlan: true,
    agents: [], suggestions: [], unclassified: [] });
  const projectPlanning = vi.fn(async (request: ProjectPlanningRequest): Promise<ProjectPlanningState> => {
    if (request.action !== 'transfer') return plan();
    state.ideas = state.ideas.map(idea => request.ideaIds.includes(idea.id) ? { ...idea, taken: true, cardId: 'card-' + idea.id } : idea);
    return { ...plan(), status: 'applied', applied: request.ideaIds.length, created: request.ideaIds.length, cardIds: request.ideaIds.map(id => 'card-' + id) };
  });
  const teamIdeas = vi.fn(async () => ({ projectId: 'p', texts: true, arrange: true as const, divide: true as const, ideas: state.ideas }));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { teamWorkspace: vi.fn(async () => ({ member, projects: [project] })), agents: vi.fn(async () => []), teamBoard: vi.fn(),
    teamWhiteboard: vi.fn(async () => ({ projectId: 'p', nodes: [] })), teamIdeas, teamIdeaText: vi.fn(async () => ({ id: 'a', description: 'One.\n\nTwo.' })), teamTransfer: vi.fn(async () => null), projectPlanning });
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  const close = async () => { await act(async () => root.unmount()); host.remove(); };
  onTestFinished(async () => { await close(); vi.unstubAllGlobals(); });
  const all = <T extends Element>(selector: string) => [...document.querySelectorAll<T>(selector)];
  const button = (text: string, inside = '.shared-ideas') => all<HTMLButtonElement>(inside + ' button').find(item => item.textContent!.trim().startsWith(text));
  const click = (element: HTMLElement | undefined | null) => act(async () => { element!.focus(); element!.click(); });
  const type = (value: string) => act(async () => {
    const field = document.querySelector<HTMLInputElement>('.team-idea-filter input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { state, projectPlanning, teamIdeas, button, click, type, close,
    render: () => act(async () => root.render(<UiLanguageContext.Provider value={language}>
      <SharedIdeasView {...scope} onOpenWhiteboard={vi.fn()} onOpenCard={vi.fn()} /></UiLanguageContext.Provider>)),
    box: (id: string) => all<HTMLInputElement>('.team-idea-pick input').find(item => item.getAttribute('aria-label')!.endsWith('Idea ' + id)),
    boxes: () => all('.team-idea-pick input').length,
    every: () => document.querySelector<HTMLInputElement>('.team-idea-every input'),
    bar: () => document.querySelector<HTMLElement>('.team-idea-chosen'),
    planned: () => all<HTMLInputElement>('.pp-select input:checked').map(item => item.getAttribute('aria-label')!.split(' · ')[1]),
    openPlans: () => all('.pp-open').length };
}

it('opens the planning with exactly the ideas chosen in the shared list', async () => {
  const f = setup();
  await f.render();
  expect(f.boxes()).toBe(0);
  await f.click(f.button('Auswählen'));
  // An idea on the board or a divided one cannot be planned again.
  expect(f.boxes()).toBe(3);
  expect(f.box('a')!.getAttribute('aria-label')).toBe('Auswählen · Idea a');
  expect(f.bar()!.textContent).toContain('Ausgewählt · 0');
  await f.click(f.box('a'));
  await f.click(f.box('d'));
  expect(f.bar()!.textContent).toContain('Ausgewählt · 2');
  // One way into the planning, right beside the choice.
  expect(f.openPlans()).toBe(1);
  await f.click(f.bar()!.querySelector<HTMLElement>('.pp-open'));
  expect(f.planned()).toEqual(['Idea a', 'Idea d']);
  expect(f.projectPlanning.mock.calls.every(([request]) => request.action === 'read')).toBe(true);
});

it('keeps the choice while searching and takes all matches, also those further down', async () => {
  const f = setup({ ideas: [...some(), ...Array.from({ length: 30 }, (_, i) => row('x' + i))] });
  await f.render();
  await f.click(f.button('Auswählen'));
  await f.click(f.box('b'));
  expect(f.every()!.indeterminate).toBe(true);
  await f.type('idea x');
  expect(f.every()!.closest('label')!.textContent).toBe('Alle Treffer 30');
  expect([f.every()!.checked, f.every()!.indeterminate]).toEqual([false, false]);
  await f.click(f.every());
  expect(f.bar()!.textContent).toContain('Ausgewählt · 31');
  await f.click(f.box('x0'));
  expect([f.every()!.checked, f.every()!.indeterminate]).toEqual([false, true]);
  await f.click(f.every());
  await f.click(f.every());
  expect(f.bar()!.textContent).toContain('Ausgewählt · 1');
  await f.type('');
  expect(f.box('b')!.checked).toBe(true);
  expect(f.box('a')!.checked).toBe(false);
  // Ideas on the board stay visible under all, but nobody can choose them.
  await f.click(f.button('Alle ', '.ideas-stage-filter'));
  expect([...document.querySelectorAll('.team-ideas li strong')].map(item => item.textContent)).toContain('Idea c');
  expect(f.box('c')).toBeUndefined();
  expect(f.every()!.closest('label')!.textContent).toBe('Alle Treffer 33');
});

it('drops what is no longer open and stays ready for the next choice after a transfer', async () => {
  const f = setup();
  await f.render();
  await f.click(f.button('Auswählen'));
  for (const id of ['a', 'b', 'd']) await f.click(f.box(id));
  f.state.ideas = f.state.ideas.map(idea => idea.id === 'b' ? { ...idea, taken: true } : idea);
  await f.click(document.querySelector<HTMLElement>('.team-ideas header .icon-button'));
  expect(f.bar()!.textContent).toContain('Ausgewählt · 2');
  await f.click(f.box('d'));
  await f.click(f.bar()!.querySelector<HTMLElement>('.pp-open'));
  for (const step of ['.pp-transfer-open', '.pp-destinations button', '.pp-dialog > footer .primary-button', '.pp-dialog > footer .primary-button'])
    await f.click(document.querySelector<HTMLElement>(step));
  expect(f.projectPlanning).toHaveBeenCalledWith(expect.objectContaining({ action: 'transfer', ideaIds: ['a'] }));
  // The result stays in view although the list behind it has changed.
  expect(document.querySelector('.pp-receipt')).not.toBeNull();
  expect(f.bar()!.textContent).toContain('Ausgewählt · 0');
  expect(f.boxes()).toBe(1);
});

it('survives a list that is out of reach for a moment', async () => {
  const f = setup();
  await f.render();
  await f.click(f.button('Auswählen'));
  await f.click(f.box('a'));
  f.teamIdeas.mockRejectedValueOnce(Error('offline'));
  await f.click(document.querySelector<HTMLElement>('.team-ideas header .icon-button'));
  expect(f.boxes()).toBe(0);
  await f.click(f.button('Erneut', '.team-ideas'));
  expect(f.box('a')!.checked).toBe(true);
});

it('ends with the keyboard where it began and never mixes with arranging or dividing', async () => {
  const f = setup({ ideas: [row('a', { excerpt: 'One. Two.', more: true }), row('d')] });
  await f.render();
  await f.click(f.button('Ordnen'));
  expect(f.button('Auswählen')).toBeUndefined();
  await f.click(f.button('Fertig'));
  await f.click(f.button('Auswählen'));
  expect(document.activeElement).toBe(f.every());
  expect(f.button('Ordnen')).toBeUndefined();
  const open = () => f.click(document.querySelector<HTMLElement>('button.team-idea-title'));
  await open();
  expect(document.querySelector('.team-idea-text')!.textContent).toContain('Two.');
  expect(f.button('Aufteilen')).toBeUndefined();
  await f.click(f.box('a'));
  await f.click(f.button('Auswahl leeren'));
  expect(f.bar()).toBeNull();
  expect(f.boxes()).toBe(0);
  expect(document.activeElement).toBe(f.button('Auswählen'));
  expect(f.button('Aufteilen')).toBeDefined();
  await f.click(f.button('Auswählen'));
  expect(f.box('a')!.checked).toBe(false);
});

it('offers the choice only to people who may take ideas to the board', async () => {
  for (const [role, rights, offered] of [['owner', { canStartAgent: false }, true], ['admin', { canAcceptPlan: false }, false],
    ['member', {}, false], ['owner', { archived: true }, false]] as const) {
    const f = setup({ role, rights });
    await f.render();
    expect(!!f.button('Auswählen')).toBe(offered);
    await f.close();
  }
});

it('names the choice in every language', async () => {
  for (const { value } of LANGUAGE_OPTIONS) {
    const f = setup({ language: value });
    await f.render();
    await f.click(document.querySelector<HTMLElement>('.team-idea-start'));
    expect(f.every()!.closest('label')!.textContent).toMatch(/\S 3$/);
    expect(f.bar()!.textContent).toMatch(/ · 0/);
    if (value !== 'de') expect(f.bar()!.textContent).not.toMatch(/Auswahl|Ausgewählt/);
    await f.close();
  }
});
