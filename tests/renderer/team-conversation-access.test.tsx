// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SharedDesignView } from '../../src/renderer/components/SharedDesignView';
import { SharedIdeasView } from '../../src/renderer/components/SharedIdeasView';

function fixture(overrides: object) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const scope = { projectId: 'private-test', workspaceId: 'team' };
  let guard: (() => boolean) | undefined;
  const registerLeaveGuard = (next: () => boolean) => {
    guard = next;
    return () => { if (next === guard) guard = undefined; };
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('confirm', vi.fn(() => true));
  vi.stubGlobal('studio', {
    agents: async () => [{ id: 'planner', enabled: true, name: 'Local', kind: 'codex' }],
    conversationAgent: async () => ({ settings: { agentId: 'planner' }, overrideId: 'planner', workflowId: null }),
    ...overrides,
  });
  const button = (text: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === text)!;
  const field = (selector: string) => host.querySelector<HTMLTextAreaElement>(selector)!;
  const type = (selector: string, value: string) => act(async () => {
    const input = field(selector);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const focus = () => act(async () => { window.dispatchEvent(new Event('focus')); });
  const close = async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
  };
  return { host, root, scope, field, button, type, close, focus, canLeave: () => guard?.(), registerLeaveGuard };
}

it('never restores consent, a deleted history or a cleared question from another mount', async () => {
  let complete!: (value: object) => void;
  const ask = vi.fn().mockResolvedValueOnce({ reply: 'First answer', features: [] })
    .mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  let account = 'first';
  const f = fixture({ brainstormIdeas: ask, teamWorkspace: async () => ({
    member: { workspaceId: 'team', id: account }, projects: [{ id: 'private-test', canEditDraft: true }],
  }) });
  const view = (member?: string) => <SharedIdeasView {...f.scope} registerLeaveGuard={f.registerLeaveGuard} expectedMemberId={member} />;
  const checkbox = () => f.host.querySelector<HTMLInputElement>('.brainstorm-context input')!;
  const field = '.ideas-ask textarea';
  const send = () => f.host.querySelector<HTMLButtonElement>('.ideas-ask [aria-label="Privat besprechen"]')!;
  try {
    await act(async () => f.root.render(view('first')));
    await act(async () => checkbox().click());
    await f.type(field, 'Original');
    await act(async () => send().click());
    await f.type(field, 'Pending');
    await act(async () => send().click());
    expect(f.canLeave()).toBe(true);
    expect(send().disabled).toBe(true);
    await act(async () => f.root.render(null));
    await act(async () => f.root.render(view('first')));
    await act(async () => f.host.querySelector<HTMLButtonElement>('[aria-label="Gespräch löschen"]')!.click());
    await f.type(field, 'New unsent draft');
    await act(async () => complete({ reply: 'Stale answer', features: [] }));
    await act(async () => f.root.render(null));
    await act(async () => f.root.render(view('first')));
    expect(f.field(field).value).toBe('New unsent draft');
    expect(f.host.textContent).not.toContain('Stale answer');
    expect(checkbox().checked).toBe(false);
    await act(async () => f.root.render(view()));
    expect(f.field(field).value).toBe('New unsent draft');
    account = 'other';
    await f.focus();
    expect(f.host.querySelector(field)).toBeNull();
    await act(async () => f.root.render(view('other')));
    expect(f.field(field).value).toBe('');
    expect(checkbox().checked).toBe(false);
  } finally { await f.close(); }
});

it('preserves owner edits across refresh, shows conflicts and hides all private data after loss of access', async () => {
  let allowed = true, owner = true, revision = 1;
  const data = { projectId: 'private-test', workspaceId: 'team', memberId: 'designer' };
  const load = vi.fn(async () => {
    if (!allowed) throw new Error('denied');
    return { ...data, projectName: 'Sample', approved: null, ownerGuide: owner ? { ...data, revision, approved: null,
      history: [{ question: 'Private question', reply: 'Private answer' }],
      draft: { text: 'Server ' + revision, requestScreenshot: false } } : undefined };
  });
  const f = fixture({ teamDesignGuide: load,
    teamWorkspace: async () => ({ member: { id: data.memberId }, projects: [{ id: data.projectId }] }) });
  const view = (member?: string) => <SharedDesignView {...f.scope} expectedMemberId={member} registerLeaveGuard={f.registerLeaveGuard} />;
  const field = '#design-rule-text';
  try {
    await act(async () => f.root.render(view('designer')));
    await f.type(field, 'My draft');
    await f.type('form textarea', 'Unsent question');
    expect(f.canLeave()).toBe(true);
    expect(window.confirm).toHaveBeenCalled();
    await act(async () => f.root.render(view()));
    expect(f.field(field).value).toBe('My draft');
    revision++;
    await act(async () => f.button('Aktualisieren').click());
    expect(f.host.textContent).toContain('Server 2');
    expect(f.field(field).value).toBe('My draft');
    expect(f.button('Entwurf speichern').disabled).toBe(true);
    await act(async () => f.button('Meinen Entwurf behalten').click());
    expect(f.button('Entwurf speichern').disabled).toBe(false);
    owner = false;
    await f.focus();
    expect(f.host.textContent).not.toContain('Private answer');
    expect(f.host.querySelector(field)).toBeNull();
    owner = true;
    await f.focus();
    expect(f.field(field).value).toBe('My draft');
    expect(f.field('form textarea').value).toBe('Unsent question');
    allowed = false;
    await f.focus();
    expect(f.host.textContent).not.toContain('Private answer');
    expect(f.host.querySelector(field)).toBeNull();
    expect(f.host.textContent).toContain('Projektzugriff');
    allowed = true; revision++;
    await f.focus();
    expect(f.field(field).value).toBe('My draft');
    await act(async () => f.button('Serverentwurf übernehmen').click());
    expect(f.field(field).value).toBe('Server 3');
    expect(f.field('form textarea').value).toBe('Unsent question');
  } finally { await f.close(); }
});
