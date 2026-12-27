// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { CloudPrivateChat, type QuestionForManager } from '../../src/renderer/components/CloudPrivateChat';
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
      profiles: [{ id: 'agent', name: 'Lou', kind: 'codex', model: 'synthetic' }, { id: 'second', name: 'Sam', kind: 'codex', model: null }],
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
  const handed = new Map<string, { text: string }>();
  const handOver = (text: string) => handed.get(text) ?? handed.set(text, { text }).get(text)!;
  const show = ({ active = true, memberId = scope.memberId, projectName = 'Waterwheel', initialQuestion }: {
    active?: boolean; memberId?: string; projectName?: string; initialQuestion?: string | QuestionForManager;
  } = {}) =>
    act(async () => root.render(<CloudPrivateChat {...scope} memberId={memberId} projectName={projectName}
      active={active} initialQuestion={typeof initialQuestion === 'string' ? handOver(initialQuestion) : initialQuestion}
      onPrivateWork={onPrivateWork} />));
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

it('keeps the repeats draft and selected card when access is restored after an interruption', async () => {
  const f = fixture();
  await f.show();
  await f.select(1, 'card');
  await f.click(toggle);
  const search = f.host.querySelector('[role=combobox]')!;
  const press = (key: string) => act(async () => {
    search.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
  await press('ArrowUp');
  expect(f.host.querySelector('[data-question=repeats]')?.getAttribute('aria-selected')).toBe('true');
  await press('Enter');
  const draft = managerPromptText('de')('repeatsQuestion');
  expect(f.field().value).toBe(draft);
  expect(document.activeElement).toBe(f.field());

  await f.show({ active: false });
  f.cloudPrivateChat.mockRejectedValueOnce(Error(codes.unavailable));
  await f.show();
  expect(f.host.querySelector(toggle)).toBeNull();
  expect(f.field().value).toBe(draft);
  const access = Promise.withResolvers<null>();
  f.cloudPrivateChat.mockReturnValueOnce(access.promise);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(f.cloudPrivateChat).toHaveBeenLastCalledWith({ ...scope, action: 'check', ticket: 'ticket' });
  expect(f.host.querySelector(toggle)).toBeNull();
  expect(f.host.querySelector<HTMLButtonElement>('[data-dictation-send=private]')!.disabled).toBe(true);
  await act(async () => { access.resolve(null); });
  expect(f.host.querySelectorAll('select')[1]!.value).toBe('card');
  await f.click(toggle);
  await f.click('[data-question=board]');
  expect(f.field().value).toBe(draft);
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

it.each(['personal', 'manager'])('keeps a %s prompt as a draft when its text matches a discarded send request', async kind => {
  const f = fixture();
  const text = kind === 'personal' ? question : managerPromptText('de')('boardQuestion');
  await f.show({ initialQuestion: 'My draft' });
  await f.show({ initialQuestion: { text, cardId: null, send: true } });
  expect(f.field().value).toBe('My draft\n\n' + text);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(f.field(), '');
    f.field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(f.field().value).toBe('');
  await f.click(toggle);
  if (kind === 'personal') {
    await f.preview();
    await f.click(apply);
  } else await f.click('[data-question=board]');
  expect(f.cloudPrivateChat.mock.calls.map(([command]) => command.action)).not.toContain('ask');
  expect(f.field().value).toBe(text);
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

it('retries the new ticket even when the previous agent check is still pending', async () => {
  vi.useFakeTimers();
  onTestFinished(() => { vi.useRealTimers(); });
  const f = fixture();
  await f.show({ initialQuestion: question });
  const select = Promise.withResolvers<PrivateChatView>();
  const earlier = Promise.withResolvers<null>();
  f.cloudPrivateChat.mockReturnValueOnce(select.promise).mockReturnValueOnce(earlier.promise)
    .mockRejectedValueOnce(Error(codes.unavailable));
  await f.select(0, 'second');
  await f.show({ active: false });
  await f.show();
  await act(async () => select.resolve({ ...scope, ticket: 'new', agentId: 'second',
    profiles: [{ id: 'second', name: 'Sam', kind: 'codex', model: null }], attempts: 0, limit: 5, truncated: false,
    descriptions: 'included', cards: [] }));
  const checked = () => f.cloudPrivateChat.mock.calls.flatMap(([command]) => command.action === 'check' ? [command.ticket] : []);
  expect(checked()).toEqual(['ticket', 'new']);
  expect(f.host.querySelector(toggle)).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
  expect(checked()).toEqual(['ticket', 'new', 'new']);
  expect(f.host.querySelector(toggle)).not.toBeNull();
  await act(async () => earlier.reject(Error(codes.denied)));
  expect(f.host.querySelector(toggle)).not.toBeNull();
  expect(f.field().value).toBe(question);
});

it('requires a separate decision for an existing private draft when the agent changes', async () => {
  const f = fixture();
  await f.show({ initialQuestion: question });
  await f.select(0, 'second');
  const button = () => f.host.querySelector<HTMLButtonElement>('[data-dictation-send=private]')!;
  expect(button().disabled).toBe(true);
  await act(async () => { f.field().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })); });
  await f.click('.cloud-private-compose [role=alert] button');
  expect(f.field().value).toBe(question);
  expect(button().disabled).toBe(false);
});

it('pauses commands when the window is hidden and checks again on return', async () => {
  const f = fixture();
  await f.show({ initialQuestion: question });
  let hidden = true;
  const visibility = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  onTestFinished(() => { visibility.mockRestore(); });
  const changed = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await changed();
  expect(f.host.querySelector(toggle)).toBeNull();
  const access = Promise.withResolvers<null>();
  f.cloudPrivateChat.mockReturnValueOnce(access.promise);
  hidden = false;
  await changed();
  expect(f.host.querySelector(toggle)).toBeNull();
  await act(async () => access.resolve(null));
  expect(f.host.querySelector(toggle)).not.toBeNull();
  expect(f.field().value).toBe(question);
});

async function overlappingChecks() {
  const f = fixture();
  await f.show({ initialQuestion: question });
  const previous = Promise.withResolvers<null>(), current = Promise.withResolvers<null>();
  f.cloudPrivateChat.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await f.show({ active: false });
  await f.show();
  expect(f.cloudPrivateChat.mock.calls.map(([command]) => command.action)).toEqual(['open', 'check', 'check']);
  const send = () => f.host.querySelector<HTMLButtonElement>('[data-dictation-send=private]')!;
  expect(f.host.querySelector(toggle)).toBeNull();
  expect(send().disabled).toBe(true);
  return { ...f, previous, current, send };
}

it.each(['pending', 'offline'])('ignores an earlier grant while the check on return is %s', async state => {
  const f = await overlappingChecks();
  if (state === 'offline') await act(async () => { f.current.reject(Error(codes.unavailable)); });
  await act(async () => { f.previous.resolve(null); });
  expect(f.host.querySelector(toggle)).toBeNull();
  expect(f.send().disabled).toBe(true);
  expect(f.field().value).toBe(question);
  if (state === 'pending') {
    await act(async () => { f.current.resolve(null); });
    expect(f.host.querySelector(toggle)).not.toBeNull();
    expect(f.send().disabled).toBe(false);
  }
});

it.each([codes.unavailable, codes.denied, codes.changed])('keeps the newer grant after an older check fails with %s', async code => {
  const f = await overlappingChecks();
  await act(async () => { f.current.resolve(null); });
  expect(f.send().disabled).toBe(false);
  await act(async () => { f.previous.reject(Error(code)); });
  expect(f.host.querySelector(toggle)).not.toBeNull();
  expect(f.send().disabled).toBe(false);
  expect(f.field().value).toBe(question);
  expect(f.cloudPrivateChat.mock.calls.map(([command]) => command.action)).not.toContain('close');
});

const sourceTrigger = '.team-prompt-sources > button';
const choice = '.team-prompt-options input[type=checkbox]';

it.each(['ideas', 'models'] as const)('restores the unchanged %s command but rereads choices only on demand', async kind => {
  const f = fixture();
  let title = 'Original title';
  const teamWorkspace = vi.fn(async () => ({
    member: { id: scope.memberId, workspaceId: scope.workspaceId, role: 'viewer', revokedAt: null },
    projects: [{ id: scope.projectId, archived: false }],
  }));
  const teamIdeas = vi.fn(async () => ({ projectId: scope.projectId, ideas: [{ id: 'one', title, taken: false }] }));
  const teamBoard = vi.fn(async () => ({ columns: [{ id: 'one', name: title }] }));
  Object.assign(window.studio, { teamWorkspace, teamIdeas, teamBoard });
  const read = kind === 'ideas' ? teamIdeas : teamBoard;
  await f.show();
  await f.select(1, 'card');
  await f.click(toggle);
  await f.click('[data-question=' + kind + ']');
  const original = managerPromptText('de')(kind === 'ideas' ? 'ideasQuestion' : 'modelsQuestion');
  expect(f.field().value).toBe(original);
  await f.click(sourceTrigger);
  await f.click(choice);
  expect(f.host.querySelector<HTMLInputElement>(choice)?.checked).toBe(true);
  expect(f.host.textContent).toContain(title);
  await f.show({ active: false });
  expect(f.host.textContent).not.toContain(title);
  title = 'Revised title';
  const access = Promise.withResolvers<null>();
  f.cloudPrivateChat.mockReturnValueOnce(access.promise);
  await f.show();
  expect(f.host.querySelector(sourceTrigger)).toBeNull();
  await act(async () => { access.resolve(null); });
  expect(f.field().value).toBe(original);
  expect(f.host.querySelector(sourceTrigger)?.getAttribute('aria-expanded')).toBe('false');
  expect(f.host.querySelector(choice)).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
  await f.click(sourceTrigger);
  expect(read).toHaveBeenCalledTimes(2);
  expect(f.host.textContent).toContain(title);
  expect(f.host.textContent).not.toContain('Original title');
  expect(f.host.querySelector<HTMLInputElement>(choice)?.checked).toBe(false);
  expect(f.field().value).toBe(original);
});

it.each(['ideasQuestion', 'modelsQuestion'] as const)('does not turn a manually typed %s into a command on return', async key => {
  const f = fixture();
  await f.show();
  const typed = managerPromptText('de')(key);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(f.field(), typed);
    f.field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(f.host.querySelector(sourceTrigger)).toBeNull();
  await f.show({ active: false });
  await f.show();
  expect(f.host.querySelector(toggle)).not.toBeNull();
  expect(f.host.querySelector(sourceTrigger)).toBeNull();
  expect(f.field().value).toBe(typed);
});
