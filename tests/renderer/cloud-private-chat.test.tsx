// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { CloudPrivateChat } from '../../src/renderer/components/CloudPrivateChat';
import type { PrivateChatRequest, PrivateChatView } from '../../src/shared/cloud-private-chat';
import { deviceManagerErrors as codes } from '../../src/shared/device-manager';

async function fixture(initialQuestion = '', selected = false) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const scope = { projectId: 'project', workspaceId: 'workspace', memberId: 'member' };
  const profile: PrivateChatView = { ...scope, ticket: 'ticket', agentId: selected ? 'agent' : null,
    profiles: [{ id: 'agent', name: 'Lou', model: 'synthetic' }], attempts: 0, limit: 5, truncated: false,
    cards: [{ id: 'card', title: 'Waterwheel', column: 'Review' }] };
  const api = vi.fn(async (command: PrivateChatRequest): Promise<PrivateChatView | null> => {
    if (command.action === 'check' || command.action === 'close') return null;
    if (command.action === 'select') return { ...profile, ticket: 'selected', agentId: command.agentId };
    if (command.action === 'ask') return { ...profile, agentId: command.agentId, ticket: 'answered',
      answer: 'Only this reader', attempts: 1 };
    return profile;
  });
  const postTeamProjectMessage = vi.fn(), listTeamProjectMessages = vi.fn(), onPrivateWork = vi.fn();
  vi.stubGlobal('studio', { cloudPrivateChat: api, postTeamProjectMessage, listTeamProjectMessages });
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  const show = (memberId = scope.memberId) => act(async () => root.render(
    <CloudPrivateChat {...scope} memberId={memberId} initialQuestion={initialQuestion} onPrivateWork={onPrivateWork} />));
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
    expect(listTeamProjectMessages).not.toHaveBeenCalled();
  });
  await show();
  const field = () => host.querySelector<HTMLTextAreaElement>('#cloud-private-message')!;
  const enter = (options?: KeyboardEventInit) => act(async () => {
    field().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', ...options }));
  });
  const type = (value: string, element: HTMLTextAreaElement | HTMLSelectElement = field()) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  return { scope, profile, api, onPrivateWork, host, field, enter, type, show };
}

it('opens an empty private composer, selects a local profile and sends only deliberately submitted messages', async () => {
  const f = await fixture();
  expect(f.host.textContent).toContain('Nur für dich');
  expect(f.field().value).toBe('');
  await f.type('First question');
  await f.enter();
  expect(f.api).toHaveBeenCalledOnce();
  await f.type('agent', f.host.querySelector('select')!);
  expect(f.api).toHaveBeenLastCalledWith({ ...f.scope, action: 'select', agentId: 'agent', ticket: 'ticket' });
  await f.enter({ shiftKey: true }); await f.enter({ isComposing: true });
  expect(f.api).toHaveBeenCalledTimes(2);
  await f.enter();
  expect(f.api).toHaveBeenLastCalledWith({ ...f.scope, action: 'ask', ticket: 'selected',
    agentId: 'agent', question: 'First question', confirmed: true });
  expect(f.field().value).toBe('');
  expect(f.host.textContent).toContain('Only this reader');
  await f.type('card', f.host.querySelectorAll('select')[1]!);
  await f.type('Second question'); await f.enter();
  expect(f.api).toHaveBeenLastCalledWith({ ...f.scope, action: 'ask', ticket: 'answered',
    agentId: 'agent', question: 'Second question', cardId: 'card', confirmed: true });
  expect(f.host.textContent).toContain('Waterwheel');
  expect(f.onPrivateWork).toHaveBeenLastCalledWith(true);
});

it('retains the explicit handoff as a draft, then hides all private text on loss of project access', async () => {
  const f = await fixture('Private draft', true);
  expect(f.api).toHaveBeenCalledOnce();
  expect(f.field().value).toBe('Private draft');
  await f.enter();
  expect(f.host.textContent).toContain('Only this reader');
  f.api.mockRejectedValueOnce(Error(codes.denied));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(f.host.textContent).not.toMatch(/Private draft|Only this reader|Waterwheel/);
  expect(f.host.querySelector('[role=alert]')).toBeTruthy();
  expect(f.host.querySelector('textarea')).toBeNull();
  expect(f.host.querySelector('#team-discussion-body')).toBeNull();
});

it('stops a request and ignores its late answer without replaying it', async () => {
  const f = await fixture('A private question', true);
  const waiting = Promise.withResolvers<PrivateChatView>();
  f.api.mockReturnValueOnce(waiting.promise);
  await f.enter();
  await act(async () => { f.host.querySelector<HTMLButtonElement>('.secondary-button')!.click(); });
  expect(f.api).toHaveBeenLastCalledWith({ ...f.scope, action: 'close', ticket: 'ticket' });
  await act(async () => { waiting.resolve({ ...f.profile, ticket: 'late', answer: 'Do not display this' }); });
  expect(f.host.textContent).not.toContain('Do not display this');
  expect(f.api.mock.calls.filter(([input]) => input.action === 'ask')).toHaveLength(1);
});

it('waits for the original call and reports an unconfirmed stop', async () => {
  const f = await fixture('A private question', true);
  const waiting = Promise.withResolvers<PrivateChatView>();
  f.api.mockReturnValueOnce(waiting.promise);
  await f.enter();
  await act(async () => { f.host.querySelector<HTMLButtonElement>('.secondary-button')!.click(); });
  expect(f.host.querySelector('[role=alert]')).toBeNull();
  await act(async () => { waiting.reject(Error(codes.stop)); });
  expect(f.host.querySelector('[role=alert]')?.textContent).toContain('bestätigt');
  expect(f.host.textContent).not.toContain('Anfrage abgebrochen');
});
