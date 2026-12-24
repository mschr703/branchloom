// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { managerPromptText } from '../../src/renderer/components/manager-prompt-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { ProjectSnapshot } from '../../src/shared/types';

const recipient = { key: 'a'.repeat(64), name: 'Local', kind: 'codex', model: 'model-a', effort: 'low' };
const owner = { ownerMemberId: 'owner' };
const t = managerPromptText('en');
const toggle = '.manager-prompts-toggle';
const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
const click = (selector: string) => act(async () => document.querySelector<HTMLElement>(selector)!.click());
const field = () => document.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
const enter = (target: HTMLElement, repeat = false) => act(async () => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, repeat }));
});
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), text);
  field().dispatchEvent(new Event('input', { bubbles: true }));
});

function snapshot(id = 'project', workspaceId: string | null = 'team') {
  return { project: { id, name: 'Orchard' }, columns: [], cards: [{ id: 'card', projectId: id, title: 'Water trees' }],
    sessions: [], workflows: [], notes: [], queue: { state: 'off' },
    agents: [{ id: 'agent', name: recipient.name, kind: 'codex', enabled: true, command: 'codex', args: [] }],
    ...(workspaceId !== null && { team: { workspaceId, revisions: {} } }),
  } as unknown as ProjectSnapshot;
}

function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = {
    workflowAgentSettings: vi.fn().mockResolvedValue({ agentId: 'agent', model: null, effort: null, recipient }),
    hostedTeamMemberActivity: vi.fn().mockResolvedValue(owner),
    personalPrompts: vi.fn().mockResolvedValue({ library: { revision: null, prompts: [] } }),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: 'owner', workspaceId: 'team', role: 'owner', revokedAt: null },
      projects: [{ id: 'project', archived: false }] }),
    teamIdeas: vi.fn().mockResolvedValue({ projectId: 'project', texts: true, ideas: [
      { id: 'idea', title: 'Collect rainwater', list: null, collectedAt: '2026-01-01T10:00:00Z', taken: false,
        excerpt: 'Idea description', review: { area: 'Private review text' } },
    ] }),
    teamPrompts: vi.fn(), projectPlanning: vi.fn(), discussProject: vi.fn(), postTeamProjectMessage: vi.fn(),
    listProjectChatThreads: vi.fn().mockResolvedValue([]),
    getProjectChatThread: vi.fn(async ({ id }: { id: string }) => ({ id, turns: [] })),
  };
  vi.stubGlobal('studio', api);
  const mount = document.body.appendChild(document.createElement('div'));
  const root = createRoot(mount);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    mount.remove();
    vi.unstubAllGlobals();
  });
  const render = (props: Partial<Parameters<typeof ProjectChat>[0]> = {}) => act(async () => root.render(
    <UiLanguageContext.Provider value="en"><ProjectChat snapshot={snapshot()} {...props} /></UiLanguageContext.Provider>
  ));
  return { api, render };
}

it('offers host commands for a private draft, keeps typed text and scopes the library to the owner', async () => {
  const { api, render } = setup();
  await render({ workspaceId: 'team' });
  expect(api.hostedTeamMemberActivity).toHaveBeenCalledWith('project');
  const submit = vi.fn();
  field().form!.addEventListener('submit', submit);
  await click(toggle);
  expect(button('[data-question=models]').textContent).toContain(t('ownModels'));
  expect(button('[data-question=board]').textContent).toContain(t('boardHint'));
  const search = document.querySelector<HTMLInputElement>('.manager-prompts [role=combobox]')!;
  expect(document.activeElement).toBe(search);
  await enter(search);
  expect(field().value).toBe(t('boardQuestion'));
  expect(document.activeElement).toBe(field());
  await enter(field(), true);
  await type('My unfinished question');
  await click(toggle);
  expect(button('[data-question=board]').disabled).toBe(true);
  await click('[data-question=board]');
  expect(field().value).toBe('My unfinished question');
  expect(api.personalPrompts).not.toHaveBeenCalled();
  await click('.personal-prompt-open');
  expect(api.personalPrompts).toHaveBeenCalledExactlyOnceWith({ action: 'read', projectId: 'project',
    team: { workspaceId: 'team', expectedMemberId: 'owner' } });
  expect(document.querySelector('dialog.personal-prompts .team-prompt-open')).not.toBeNull();
  for (const action of [submit, api.discussProject, api.postTeamProjectMessage, api.teamPrompts, api.projectPlanning])
    expect(action).not.toHaveBeenCalled();
});

it('reads selected team ideas under the owner identity and inserts only a title into the private chat', async () => {
  const { api, render } = setup();
  await render();
  await click(toggle);
  await click('[data-question=ideas]');
  expect(field().value).toBe(t('ideasQuestion'));
  expect(api.teamIdeas).not.toHaveBeenCalled();
  await click('.team-prompt-sources > button');
  const target = { projectId: 'project', workspaceId: 'team', expectedMemberId: 'owner' };
  expect(api.teamIdeas).toHaveBeenCalledExactlyOnceWith(target);
  await click('.team-prompt-options input');
  expect(field().value).toBe(t('ideasQuestion'));
  await click('.team-prompt-insert button');
  expect(api.teamIdeas.mock.calls).toEqual([[target], [target]]);
  expect(field().value).toContain('Collect rainwater');
  expect(field().value).not.toMatch(/Private review text|Idea description/);
  expect(document.activeElement).toBe(field());
  expect(api.discussProject).not.toHaveBeenCalled();
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
  expect(api.projectPlanning).not.toHaveBeenCalled();
});

it('never offers an unscoped fallback for missing ownership or conflicting workspace information', async () => {
  const { api, render } = setup();
  api.hostedTeamMemberActivity.mockResolvedValueOnce(null).mockRejectedValueOnce(Error('Offline'))
    .mockResolvedValueOnce({ ownerMemberId: ' ' });
  for (const id of ['absent', 'offline', 'invalid']) {
    await render({ snapshot: snapshot(id) });
    expect(button(toggle)).toBeNull();
  }
  await render({ snapshot: snapshot('project', '') });
  expect(button(toggle)).toBeNull();
  await render({ workspaceId: 'another-team' });
  expect(button(toggle)).toBeNull();
  await render({ workspaceId: 'team', snapshot: snapshot('project', null) });
  expect(button(toggle)).toBeNull();
  expect(api.personalPrompts).not.toHaveBeenCalled();
  api.hostedTeamMemberActivity.mockClear();
  await render({ snapshot: snapshot('project', null) });
  await click(toggle);
  await click('.personal-prompt-open');
  expect(api.hostedTeamMemberActivity).not.toHaveBeenCalled();
  expect(api.personalPrompts).toHaveBeenCalledExactlyOnceWith({ action: 'read', projectId: 'project' });
  expect(document.querySelector('.team-prompt-open')).toBeNull();
});

it('drops the previous library and rejects late checks even on returning to the same project', async () => {
  const { api, render } = setup();
  await render();
  await click(toggle);
  await click('.personal-prompt-open');
  expect(document.querySelector('dialog.personal-prompts')).not.toBeNull();
  const previous = Promise.withResolvers<typeof owner>();
  const current = Promise.withResolvers<typeof owner>();
  api.hostedTeamMemberActivity.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise);
  await render({ snapshot: snapshot('other') });
  expect(document.querySelector('dialog.personal-prompts')).toBeNull();
  await render();
  expect(button(toggle)).toBeNull();
  await act(async () => previous.resolve(owner));
  expect(button(toggle)).toBeNull();
  await act(async () => current.resolve({ ownerMemberId: 'current' }));
  await click(toggle);
  await click('.personal-prompt-open');
  expect(api.personalPrompts).toHaveBeenLastCalledWith({ action: 'read', projectId: 'project',
    team: { workspaceId: 'team', expectedMemberId: 'current' } });
});

it('checks the owner again on a thread switch and blocks commands while the conversation loads', async () => {
  const { api, render } = setup();
  api.listProjectChatThreads.mockResolvedValue([{ id: 'one', title: 'First' }, { id: 'two', title: 'Second' }]);
  await render();
  await click(toggle);
  const next = Promise.withResolvers<{ id: string; turns: never[] }>();
  api.getProjectChatThread.mockReturnValueOnce(next.promise);
  const access = Promise.withResolvers<typeof owner>();
  api.hostedTeamMemberActivity.mockReturnValueOnce(access.promise);
  const history = document.querySelector<HTMLSelectElement>('.project-chat-history-controls select')!;
  await act(async () => {
    history.value = 'two';
    history.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(button('[data-question=board]').disabled).toBe(true);
  await act(async () => next.resolve({ id: 'two', turns: [] }));
  expect(button(toggle)).toBeNull();
  await act(async () => access.resolve(owner));
  expect(button(toggle).getAttribute('aria-expanded')).toBe('false');
  expect(field().value).toBe('');
});

it('keeps commands out of inactive, unconfigured, run and queue contexts', async () => {
  const { api, render } = setup();
  await render({ active: false });
  expect(button(toggle)).toBeNull();
  api.workflowAgentSettings.mockResolvedValueOnce({ agentId: null, recipient: null });
  await render({ snapshot: { ...snapshot(), agents: [] } });
  expect(button(toggle)).toBeNull();
  await render({ active: false });
  await render({ followRun: { cardId: 'card', sessionId: 'run' } });
  expect(button(toggle)).toBeNull();
  expect(api.hostedTeamMemberActivity).not.toHaveBeenCalled();
  const onQueueCommand = vi.fn();
  await render({ onQueueCommand });
  expect(button(toggle)).not.toBeNull();
  await type('Work for one hour');
  expect(button(toggle)).toBeNull();
  expect(onQueueCommand).not.toHaveBeenCalled();
});

const sourceToggle = '.team-prompt-sources > button';

it('restores the unchanged host question after checking the owner and reloads idea titles only on request', async () => {
  const { api, render } = setup();
  await render();
  await click(toggle);
  await click('[data-question=ideas]');
  await click(sourceToggle);
  await click('.team-prompt-options input');
  expect(document.querySelector('.team-prompt-options')?.textContent).toContain('Collect rainwater');
  expect(button('.team-prompt-insert button').disabled).toBe(false);

  await render({ active: false });
  expect(button(sourceToggle)).toBeNull();
  const access = Promise.withResolvers<typeof owner>();
  api.hostedTeamMemberActivity.mockReturnValue(access.promise);
  api.teamIdeas.mockResolvedValue({ projectId: 'project', texts: true, ideas: [
    { id: 'idea', title: 'Measure rainfall', list: null, collectedAt: '2026-01-01T10:00:00Z', taken: false },
  ] });
  await render();
  expect(field().value).toBe(t('ideasQuestion'));
  expect(button(sourceToggle)).toBeNull();
  expect(document.body.textContent).not.toContain('Collect rainwater');
  await act(async () => access.resolve(owner));
  expect(button(sourceToggle)?.getAttribute('aria-expanded')).toBe('false');
  expect(api.teamIdeas).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).not.toContain('Collect rainwater');

  const membership = Promise.withResolvers<unknown>();
  api.teamWorkspace.mockReturnValueOnce(membership.promise);
  await click(sourceToggle);
  expect(api.teamIdeas).toHaveBeenCalledTimes(1);
  expect(document.querySelector('.team-prompt-options')).toBeNull();
  await act(async () => membership.resolve({
    member: { id: 'owner', workspaceId: 'team', role: 'owner', revokedAt: null },
    projects: [{ id: 'project', archived: false }],
  }));
  expect(api.teamIdeas).toHaveBeenLastCalledWith({ projectId: 'project', workspaceId: 'team', expectedMemberId: 'owner' });
  expect(document.querySelector('.team-prompt-options')?.textContent).toContain('Measure rainfall');
  expect(document.body.textContent).not.toContain('Collect rainwater');
  expect(button('.team-prompt-insert button').disabled).toBe(true);
  expect(field().value).toBe(t('ideasQuestion'));
  for (const action of [api.discussProject, api.postTeamProjectMessage, api.projectPlanning]) expect(action).not.toHaveBeenCalled();
});

it('does not infer a host command from the same question typed by hand after clearing a draft', async () => {
  const { api, render } = setup();
  await render();
  await click(toggle);
  await click('[data-question=models]');
  expect(button(sourceToggle)).not.toBeNull();
  await type('');
  await type(t('modelsQuestion'));
  expect(button(sourceToggle)).toBeNull();
  await render({ active: false });
  await render();
  expect(button(toggle)).not.toBeNull();
  expect(field().value).toBe(t('modelsQuestion'));
  expect(button(sourceToggle)).toBeNull();
  expect(api.teamWorkspace).not.toHaveBeenCalled();
});

it('does not reopen sources when a replaced question is retyped after a tab change', async () => {
  const { api, render } = setup();
  await render();
  await click(toggle);
  await click('[data-question=models]');
  expect(button(sourceToggle)).not.toBeNull();
  await type('A different draft');
  await render({ active: false });
  await render();
  await type(t('modelsQuestion'));
  expect(button(sourceToggle)).toBeNull();
  expect(api.teamWorkspace).not.toHaveBeenCalled();
});

it('drops the previous source picker when the host identity changes', async () => {
  const { api, render } = setup();
  await render();
  await click(toggle);
  await click('[data-question=ideas]');
  await click(sourceToggle);
  expect(document.querySelector('.team-prompt-options')?.textContent).toContain('Collect rainwater');
  await render({ active: false });
  api.hostedTeamMemberActivity.mockResolvedValue({ ownerMemberId: 'new-owner' });
  await render();
  expect(button(toggle)).not.toBeNull();
  expect(button(sourceToggle)).toBeNull();
  expect(document.body.textContent).not.toContain('Collect rainwater');
  expect(api.teamIdeas).toHaveBeenCalledTimes(1);
  await click(toggle);
  await click('.personal-prompt-open');
  expect(api.personalPrompts).toHaveBeenCalledExactlyOnceWith({ action: 'read', projectId: 'project',
    team: { workspaceId: 'team', expectedMemberId: 'new-owner' } });
});
