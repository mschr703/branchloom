// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamPromptSources } from '../../src/renderer/components/TeamPromptSources';
import { teamPromptSourcesText } from '../../src/renderer/components/team-prompt-sources-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';

const scope = { workspaceId: 'orchard', projectId: 'garden', expectedMemberId: 'reader' };
const question = 'What should we review?';
const member = { workspaceId: scope.workspaceId, id: scope.expectedMemberId, role: 'viewer', revokedAt: null };
const project = { id: scope.projectId, canEditDraft: false, canReadCode: false };
const workspace = { member, projects: [project] };
const agent = { kind: 'codex', model: 'example-v2', effort: 'high', profile: 'Private profile' };
const board = {
  columns: [
    { id: 'one', name: 'Planning', agent, purpose: 'More details' },
    { id: 'two', name: 'Testing', agent: { kind: 'claude', model: null, effort: null } },
    { id: 'three', name: 'Waiting' },
  ],
  cards: [{ id: 'card', title: 'Card title', columnId: 'one', agent: { kind: 'codex', model: 'fixed-model' } }],
};
const idea = { id: 'seed', title: 'Plant a tree', taken: false, excerpt: 'Idea description', review: { area: 'My notes' } };
const ideas = { projectId: scope.projectId, ideas: [idea, { id: 'pond', title: 'Fill the pond', taken: false }] };
type Props = Partial<ComponentProps<typeof TeamPromptSources>>;

async function setup(props: Props = {}, language: LanguagePreference = 'en') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const teamWorkspace = vi.fn(async (): Promise<unknown> => workspace);
  const teamBoard = vi.fn(async (): Promise<unknown> => board);
  const teamIdeas = vi.fn(async (): Promise<unknown> => ideas);
  const send = vi.fn(), onDraft = vi.fn();
  vi.stubGlobal('studio', { teamWorkspace, teamBoard, teamIdeas, postTeamProjectMessage: send, startDeviceManager: send });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const render = (next: Props = {}) => act(async () => root.render(
    <UiLanguageContext.Provider value={language}>
      <form onSubmit={event => { event.preventDefault(); send(); }}>
        <TeamPromptSources scope={scope} kind="ideas" question={question} limit={600} disabled={false}
          onDraft={onDraft} {...props} {...next} />
      </form>
    </UiLanguageContext.Provider>
  ));
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  await render();
  expect(teamWorkspace).not.toHaveBeenCalled();
  expect(teamBoard).not.toHaveBeenCalled();
  expect(teamIdeas).not.toHaveBeenCalled();
  return { teamWorkspace, teamBoard, teamIdeas, send, onDraft, render };
}

const button = (text: string) => [...document.querySelectorAll('button')].find(item => item.textContent === text)!;
const choices = () => [...document.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
const click = (text: string) => act(async () => button(text).click());
const select = (index = 0) => act(async () => choices()[index]!.click());
const content = () => document.body.textContent;
const open = 'Choose idea titles', insert = 'Insert into draft';

it('reads only on demand, shows missing settings and copies only rechecked column defaults to the private draft', async () => {
  const { teamBoard, teamIdeas, teamWorkspace, onDraft, send } = await setup({ kind: 'models' });
  await click('Choose columns');
  expect(teamBoard).toHaveBeenCalledExactlyOnceWith({ ...scope, cards: 'first' });
  expect(choices()).toHaveLength(3);
  expect(choices().every(input => !input.checked && !input.form)).toBe(true);
  expect(button(insert).disabled).toBe(true);
  expect(content()).toContain('Claude Code · Model not specified · Effort not specified');
  expect(content()).toContain('Agent not specified');
  expect(content()).not.toMatch(/More details|Private profile|Card title|fixed-model/);
  await select(2);
  await select(0);
  expect(onDraft).not.toHaveBeenCalled();
  const apply = button(insert);
  await act(async () => { apply.click(); apply.click(); });
  expect(onDraft).toHaveBeenCalledExactlyOnceWith(question +
    '\n\nTeam column settings. Individual cards may differ.\n- "Planning" · Codex · example-v2 · High\n- "Waiting" · Agent not specified');
  expect(teamBoard).toHaveBeenCalledTimes(2);
  expect(teamBoard).toHaveBeenLastCalledWith({ ...scope, cards: 'first' });
  expect(teamWorkspace).toHaveBeenCalledTimes(4);
  expect(teamIdeas).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(choices()).toHaveLength(0);
});

it('offers only open, visible titles and disregards unrelated changes on recheck', async () => {
  const { teamIdeas, teamBoard, onDraft, send } = await setup();
  teamIdeas.mockResolvedValueOnce({ ...ideas, ideas: [...ideas.ideas,
    { ...idea, id: 'done', title: 'Already taken', taken: true },
    { ...idea, id: 'hidden', title: 'Hidden description', hidden: true },
    { ...idea, id: 'masked', title: '[Sensitive title hidden]' },
    { ...idea, id: 'split', title: 'Original', split: { role: 'source' } },
    { ...idea, id: 'broken', title: 'Extra\nline' },
  ] });
  await click(open);
  expect(choices()).toHaveLength(2);
  expect(content()).not.toMatch(/Already taken|Hidden|Sensitive|Original|Extra|Idea description|My notes/);
  await select();
  teamIdeas.mockResolvedValueOnce({ ...ideas, ideas: [{ ...idea, excerpt: 'Updated' }] });
  await click(insert);
  expect(teamIdeas.mock.calls).toEqual([[scope], [scope]]);
  expect(teamBoard).not.toHaveBeenCalled();
  expect(onDraft).toHaveBeenCalledExactlyOnceWith(question + '\n\nOpen team ideas · titles only\n- "Plant a tree"');
  expect(send).not.toHaveBeenCalled();
});

it('measures the complete draft and allows an exact fit without trimming any title', async () => {
  const exact = question + '\n\nOpen team ideas · titles only\n- "Plant a tree"';
  const { teamIdeas, onDraft } = await setup({ limit: exact.length });
  await click(open);
  await select();
  await select(1);
  expect(content()).toContain('Draft too long');
  expect(button(insert).disabled).toBe(true);
  await click(insert);
  expect(teamIdeas).toHaveBeenCalledTimes(1);
  expect(onDraft).not.toHaveBeenCalled();
  await select(1);
  await click(insert);
  expect(onDraft).toHaveBeenCalledExactlyOnceWith(exact);
});

it.each([{ title: 'New name' }, { taken: true }, { hidden: true }, { id: 'replacement' }])(
  'clears the entire selection if an idea changes before insertion, case %#', async patch => {
    const { teamIdeas, onDraft } = await setup();
    await click(open);
    await select();
    await select(1);
    teamIdeas.mockResolvedValueOnce({ ...ideas, ideas: [{ ...idea, ...patch }, ideas.ideas[1]] });
    await click(insert);
    expect(document.querySelector('[role=alert]')?.textContent).toContain('selection changed');
    expect(content()).not.toMatch(/Plant a tree|New name|Fill the pond/);
    expect(onDraft).not.toHaveBeenCalled();
    await click('Reload');
    expect(choices()).toHaveLength(2);
    expect(choices().some(input => input.checked)).toBe(false);
  });

it('rejects a changed column assignment even when its name is unchanged', async () => {
  const { teamBoard, onDraft } = await setup({ kind: 'models' });
  await click('Choose columns');
  await select();
  teamBoard.mockResolvedValueOnce({ columns: [{ ...board.columns[0], agent: { ...agent, effort: 'medium' } }] });
  await click(insert);
  expect(content()).toContain('selection changed');
  expect(content()).not.toContain('Planning');
  expect(onDraft).not.toHaveBeenCalled();
});

it.each([undefined, { ...ideas, projectId: 'another-project' }, { ...ideas, ideas: [idea, idea] }])(
  'rejects missing or inconsistent idea lists and supports an empty retry, case %#', async response => {
    const { teamIdeas, onDraft } = await setup();
    teamIdeas.mockResolvedValueOnce(response);
    await click(open);
    expect(content()).toContain('Choices unavailable');
    expect(content()).not.toContain('Plant a tree');
    teamIdeas.mockResolvedValueOnce({ ...ideas, ideas: [] });
    await click('Reload');
    expect(content()).toContain('No open idea titles available.');
    expect(onDraft).not.toHaveBeenCalled();
  });

it.each([
  { ...workspace, member: { ...member, id: 'another-reader' } },
  { ...workspace, member: { ...member, revokedAt: '2026-01-02' } },
  { ...workspace, projects: [] },
  { ...workspace, projects: [{ ...project, archived: true }] },
  { ...workspace, projects: [{ ...project, canReadCode: true }] },
])('drops the preview on access changes before the final read, case %#', async access => {
  const { teamIdeas, teamWorkspace, onDraft } = await setup();
  await click(open);
  await select();
  teamWorkspace.mockResolvedValueOnce(access);
  await click(insert);
  expect(teamIdeas).toHaveBeenCalledTimes(1);
  expect(content()).toContain('Choices unavailable');
  expect(content()).not.toContain('Plant a tree');
  expect(onDraft).not.toHaveBeenCalled();
});

it('drops the selection when a successful final access check reports a new role', async () => {
  const { teamWorkspace, teamIdeas, onDraft } = await setup();
  await click(open);
  await select();
  teamWorkspace.mockResolvedValueOnce(workspace)
    .mockResolvedValueOnce({ ...workspace, member: { ...member, role: 'admin' } });
  await click(insert);
  expect(teamIdeas).toHaveBeenCalledTimes(2);
  expect(teamWorkspace).toHaveBeenCalledTimes(4);
  expect(content()).toContain('Choices unavailable');
  expect(content()).not.toContain('Plant a tree');
  expect(onDraft).not.toHaveBeenCalled();
});

it('reconfirms the reader after the last source read and hides internal failures', async () => {
  const { teamWorkspace, onDraft } = await setup();
  await click(open);
  await select();
  teamWorkspace.mockResolvedValueOnce(workspace).mockRejectedValueOnce(Error('Internal detail'));
  await click(insert);
  expect(content()).toContain('Choices unavailable');
  expect(content()).not.toMatch(/Plant a tree|Internal detail/);
  expect(onDraft).not.toHaveBeenCalled();
});

it.each<Props>([
  { disabled: true }, { question: 'Edited question' }, { kind: 'models' }, { limit: 500 },
  { scope: { ...scope, expectedMemberId: 'next-reader' } }, { scope: { ...scope, projectId: 'next-project' } },
  { scope: { ...scope, workspaceId: 'next-workspace' } },
])('discards late insertions after leaving and returning to a draft, case %#', async next => {
  const { teamIdeas, render, onDraft } = await setup();
  await click(open);
  await select();
  let resolve!: (value: unknown) => void;
  teamIdeas.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await click(insert);
  await render(next);
  await render();
  await act(async () => resolve(ideas));
  expect(choices()).toHaveLength(0);
  expect(button(open).getAttribute('aria-expanded')).toBe('false');
  expect(onDraft).not.toHaveBeenCalled();
});

it('reveals more choices locally, preserves the selection and focuses the first new option', async () => {
  const { teamIdeas, send } = await setup();
  teamIdeas.mockResolvedValueOnce({ ...ideas, ideas: Array.from({ length: 40 }, (_, index) =>
    ({ id: 'item-' + index, title: 'Garden ' + index, taken: false })) });
  await click(open);
  const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true, bubbles: true });
  button('Close selection').dispatchEvent(held);
  expect(held.defaultPrevented).toBe(true);
  await select();
  const count = choices().length;
  await click('Show more');
  expect(choices()).toHaveLength(40);
  expect(document.activeElement).toBe(choices()[count]);
  expect(choices()[0]?.checked).toBe(true);
  expect(teamIdeas).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
});

it('cancels a pending check with Escape, restores focus and ignores the result after reopening', async () => {
  const { teamIdeas, onDraft } = await setup();
  await click(open);
  await select();
  let resolve!: (value: unknown) => void;
  teamIdeas.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await click(insert);
  await act(async () => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(document.activeElement).toBe(button(open));
  await click(open);
  await select(1);
  await act(async () => resolve(ideas));
  expect(choices().map(input => input.checked)).toEqual([false, true]);
  expect(onDraft).not.toHaveBeenCalled();
});

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('uses the %s labels and heading in the draft', async language => {
  const { onDraft } = await setup({}, language);
  const t = teamPromptSourcesText(language);
  await click(t('ideas'));
  await select();
  await click(t('insert'));
  expect(onDraft).toHaveBeenCalledExactlyOnceWith(question + '\n\n' + t('ideasHint') + '\n- "Plant a tree"');
});
