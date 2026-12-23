// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { CloudPrivateChat } from '../../src/renderer/components/CloudPrivateChat';
import { managerPromptText } from '../../src/renderer/components/manager-prompt-language';
import type { PrivateChatRequest, PrivateChatView } from '../../src/shared/cloud-private-chat';
import { deviceManagerErrors as codes } from '../../src/shared/device-manager';
import type { PersonalPromptRequest, PersonalPromptResult } from '../../src/shared/personal-prompts';

const scope = { projectId: 'project', workspaceId: 'workspace', memberId: 'member' };
const target = { projectId: scope.projectId, team: { workspaceId: scope.workspaceId, expectedMemberId: scope.memberId } };
const toggle = '.manager-prompts-toggle';
const apply = '.personal-prompts .primary-button';
const question = 'Review Waterwheel.';

function fixture({ selected = true, mayOrder }: { selected?: boolean; mayOrder?: boolean } = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const cloudPrivateChat = vi.fn(async (command: PrivateChatRequest): Promise<PrivateChatView | null> => {
    if (command.action !== 'open' && command.action !== 'select') return null;
    return { ...scope, memberId: command.memberId, ticket: 'ticket', mayOrder,
      agentId: command.action === 'select' ? command.agentId : selected ? 'agent' : null,
      profiles: [{ id: 'agent', name: 'Lou', model: 'synthetic' }, { id: 'second', name: 'Sam', model: null }],
      attempts: 0, limit: 5, truncated: false,
      descriptions: 'included', cards: [{ id: 'card', title: 'Bridge', column: 'Review' }] };
  });
  const personalPrompts = vi.fn(async (request: PersonalPromptRequest): Promise<PersonalPromptResult> =>
    request.action === 'prepare' ? { text: question } : { library: { revision: 'v1', prompts: [
      { id: 'one', name: 'Review', message: 'Review {project}.', icon: 'check', favorite: false },
    ] } });
  const postTeamProjectMessage = vi.fn(), projectPlanning = vi.fn(), onPrivateWork = vi.fn();
  vi.stubGlobal('studio', { cloudPrivateChat, personalPrompts, postTeamProjectMessage, projectPlanning });
  const host = document.body.appendChild(document.createElement('main'));
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
    expect(cloudPrivateChat.mock.calls.map(([command]) => command.action)).not.toContain('ask');
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
    expect(projectPlanning).not.toHaveBeenCalled();
  });
  const show = ({ active = true, memberId = scope.memberId, projectName = 'Waterwheel', initialQuestion = '' } = {}) =>
    act(async () => root.render(<CloudPrivateChat {...scope} memberId={memberId} projectName={projectName}
      active={active} initialQuestion={initialQuestion} onPrivateWork={onPrivateWork} />));
  const field = () => host.querySelector<HTMLTextAreaElement>('#cloud-private-message')!;
  const click = (selector: string) => act(async () => document.querySelector<HTMLButtonElement>(selector)!.click());
  const select = (index: number, value: string) => act(async () => {
    const node = host.querySelectorAll('select')[index]!;
    node.value = value;
    node.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const preview = async () => {
    await click('.personal-prompt-open');
    await click('.personal-prompt-list button');
  };
  return { host, show, field, click, select, preview, personalPrompts, cloudPrivateChat, onPrivateWork };
}

it('waits for the project name and agent, then keeps Enter auto-repeat from sending the chosen draft', async () => {
  const f = fixture({ selected: false });
  await f.show();
  expect(f.host.querySelector(toggle)).toBeNull();
  await f.show({ projectName: '' });
  await f.select(0, 'agent');
  await f.select(1, 'card');
  expect(f.host.querySelector(toggle)).toBeNull();
  await f.show();
  await f.click(toggle);
  expect([...f.host.querySelectorAll<HTMLElement>('[data-question]')].map(row => row.dataset.question))
    .toEqual(['board', 'models', 'ideas', 'repeats']);
  const enter = (node: Element, repeat: boolean) => act(async () => {
    node.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', repeat }));
  });
  await enter(f.host.querySelector('[role=combobox]')!, false);
  expect(document.activeElement).toBe(f.field());
  await enter(f.field(), true);
  expect(f.field().value).toBe(managerPromptText('de')('boardQuestion'));
  expect(f.host.querySelectorAll('select')[1]!.value).toBe('card');
  expect(f.onPrivateWork).toHaveBeenLastCalledWith(true);
  expect(f.personalPrompts).not.toHaveBeenCalled();
});

it('reads and prepares a personal prompt only for the current member and inserts it privately', async () => {
  const f = fixture();
  await f.show();
  await f.click(toggle);
  expect(f.personalPrompts).not.toHaveBeenCalled();
  await f.preview();
  expect(f.personalPrompts).toHaveBeenCalledExactlyOnceWith({ ...target, action: 'read' });
  expect(document.querySelector('.personal-prompt-preview p')?.textContent).toBe(question);
  expect(f.field().value).toBe('');
  await f.click(apply);
  expect(f.personalPrompts).toHaveBeenLastCalledWith({ ...target, action: 'prepare', revision: 'v1', id: 'one', values: {} });
  expect(f.field().value).toBe(question);
  expect(document.activeElement).toBe(f.field());
});

it('keeps an existing draft when choosing either kind of prompt', async () => {
  const f = fixture();
  await f.show({ initialQuestion: 'My draft' });
  await f.click(toggle);
  await f.click('[data-question=models]');
  await f.preview();
  expect(document.querySelector<HTMLButtonElement>(apply)!.disabled).toBe(true);
  await f.click(apply);
  expect(f.personalPrompts).toHaveBeenCalledExactlyOnceWith({ ...target, action: 'read' });
  expect(f.field().value).toBe('My draft');
});

it('hides prompts without a member, in the background, during the access check and offline', async () => {
  const f = fixture();
  await f.show({ memberId: '' });
  expect(f.host.querySelector(toggle)).toBeNull();
  await f.show({ active: false });
  expect(f.host.querySelector(toggle)).toBeNull();
  const check = Promise.withResolvers<null>();
  f.cloudPrivateChat.mockReturnValueOnce(check.promise);
  await f.show();
  expect(f.host.querySelector(toggle)).toBeNull();
  await act(async () => { check.reject(Error(codes.unavailable)); });
  expect(f.host.querySelector(toggle)).toBeNull();
  expect(f.personalPrompts).not.toHaveBeenCalled();
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await f.click(toggle);
  await f.preview();
  await f.show({ active: false });
  expect(document.querySelector('.personal-prompts')).toBeNull();
});

it.each(['member', 'agent', 'card'])('discards a late preparation after a change of %s', async change => {
  const f = fixture();
  await f.show();
  await f.click(toggle);
  await f.preview();
  const pending = Promise.withResolvers<PersonalPromptResult>();
  f.personalPrompts.mockReturnValueOnce(pending.promise);
  await f.click(apply);
  if (change === 'member') await f.show({ memberId: 'other' });
  if (change === 'agent') await f.select(0, 'second');
  if (change === 'card') await f.select(1, 'card');
  await act(async () => { pending.resolve({ text: question }); });
  expect(document.querySelector('.personal-prompts')).toBeNull();
  expect(f.field().value).toBe('');
  await f.click(toggle);
  await f.click('.personal-prompt-open');
  const expectedMemberId = change === 'member' ? 'other' : scope.memberId;
  expect(f.personalPrompts).toHaveBeenLastCalledWith({ ...target, team: { ...target.team, expectedMemberId }, action: 'read' });
});

it.each([true, false, undefined])('offers idea planning only with explicit ordering permission (%s)', async mayOrder => {
  const f = fixture({ mayOrder });
  await f.show();
  await f.click(toggle);
  await f.click('[data-question=ideas]');
  expect(f.field().value).toBe(managerPromptText('de')('ideasQuestion'));
  expect(!!f.host.querySelector('.manager-prompts-note .pp-open')).toBe(mayOrder === true);
});
