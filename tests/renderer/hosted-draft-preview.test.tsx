// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HostedDraftPreview } from '../../src/renderer/components/HostedDraftPreview';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { SharedIdeasView } from '../../src/renderer/components/SharedIdeasView';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot = { project: { id: 'one', name: 'Test', path: '/synthetic', createdAt: '' },
  columns: [], cards: [], agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as ProjectSnapshot;
const working = { member: { id: 'alice', workspaceId: 'ws', role: 'owner' },
  projects: [{ id: 'one', name: 'Hafen', canEditDraft: true }] };
const editor = { ...working, member: { ...working.member, role: 'editor' } };
const readOnly = { ...editor, projects: [{ ...working.projects[0]!, canEditDraft: false }] };

let root: ReturnType<typeof createRoot>;
const share = vi.fn(async (_input: unknown) => 'team-node');
const workspace = vi.fn(async () => working);
const link = vi.fn(async () => ({ workspaceId: 'ws' }));
const onShared = vi.fn();
const onLocal = vi.fn();
function field(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
function button(title: string, scope: ParentNode = document) {
  const match = [...scope.querySelectorAll('button')].find(item => item.textContent?.trim() === title);
  if (!match) throw new Error('Missing button ' + title);
  return match;
}
const preview = <HostedDraftPreview projectId="one" workspaceId="ws" title="Hafen" body="Ein Anleger"
  onDismiss={() => {}} onShared={onShared} />;

const dialogMethods = Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype);
beforeEach(() => {
  vi.clearAllMocks();
  workspace.mockReset().mockResolvedValue(working);
  share.mockReset().mockResolvedValue('team-node');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    agents: async () => [], brainstormIdeas: vi.fn(),
    workflowAgentSettings: async () => ({ agentId: 'codex', model: null, effort: null }),
    conversationAgent: async () => ({ settings: { agentId: 'codex' }, workflowId: 'codex', overrideId: null }),
    teamProjectLink: link, teamWorkspace: workspace, shareBrainstormFeature: share,
    ideas: async () => [{ id: 'local-idea', title: 'Hafen', body: 'Ein Anleger', projectId: 'one', category: 'idea',
      updatedAt: '2026-01-02T00:00:00Z', turns: [{ role: 'assistant', text: 'Private idea transcript' }] }],
    discussProject: async () => ({ answer: 'Private answer', sources: [{ kind: 'task', sourceId: 'private-id',
      title: 'Local note', snippet: 'Private details', updatedAt: '2026-01-02T00:00:00Z' }],
      index: { projectId: 'one', state: 'ready', indexedAt: '2026-01-02T00:00:00Z' },
      suggestion: { kind: 'canvas', title: 'Hafen', body: 'Ein Anleger', steps: ['Treppen'] } }),
    createWhiteboardNode: onLocal, hostedTeamProject: onLocal,
  });
  // JSDOM does not implement native dialog focus or showModal.
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value() { this.open = true; } },
    close: { configurable: true, value() { this.open = false; } },
  });
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  for (const name of ['showModal', 'close'] as const) {
    const descriptor = dialogMethods[name];
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  }
  document.body.replaceChildren();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it('previews a copy of a saved idea, supports cancellation and only submits the revised content once', async () => {
  await act(async () => root.render(<IdeasView snapshot={snapshot} workspaceId="ws"
    mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => {}} onOpenWhiteboard={onShared} />));
  await act(async () => button('Fürs Team prüfen').click());
  const modal = document.querySelector<HTMLDialogElement>('dialog.hosted-draft[open]')!;
  expect(modal.textContent).not.toContain('Private idea transcript');
  await act(async () => button('Abbrechen', modal).click());
  expect(document.querySelector('dialog')).toBeNull();
  expect(share).not.toHaveBeenCalled();
  await act(async () => button('Fürs Team prüfen').click());
  const text = document.querySelector<HTMLTextAreaElement>('dialog textarea')!;
  expect(text.value).toBe('Ein Anleger');
  await act(async () => field(text, 'x'.repeat(601)));
  expect(button('Im Team-Whiteboard teilen').disabled).toBe(true);
  await act(async () => field(text, 'Eine Fähre'));
  const save = button('Im Team-Whiteboard teilen');
  await act(async () => { save.click(); save.click(); });
  expect(share).toHaveBeenCalledOnce();
  expect(share).toHaveBeenCalledWith({ projectId: 'one', workspaceId: 'ws', expectedMemberId: 'alice',
    title: 'Hafen', body: 'Eine Fähre', mutationId: expect.any(String) });
  expect(onShared).toHaveBeenCalledWith('team-node');
  expect(onLocal).not.toHaveBeenCalled();
});

it('shares a reviewed chat sketch without its private citations, answer or question', async () => {
  await act(async () => root.render(<ProjectChat snapshot={snapshot} workspaceId="ws"
    onSharedDraft={onShared} onSaveCanvas={onLocal} />));
  await act(async () => field(document.querySelector<HTMLTextAreaElement>('#project-chat-message')!, 'Private question'));
  await act(async () => { document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await act(async () => button('Fürs Team-Whiteboard prüfen').click());
  expect(share).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLTextAreaElement>('dialog textarea')?.value).toBe('Ein Anleger\n- Treppen');
  await act(async () => button('Im Team-Whiteboard teilen').click());
  expect(share).toHaveBeenCalledWith({ projectId: 'one', workspaceId: 'ws', expectedMemberId: 'alice',
    title: 'Hafen', body: 'Ein Anleger\n- Treppen', mutationId: expect.any(String) });
  expect(onShared).toHaveBeenCalledWith('team-node');
  expect(onLocal).not.toHaveBeenCalled();
});

it.each([{ ...working, member: { ...working.member, id: 'other' } },
  editor,
  { ...working, projects: [{ ...working.projects[0], canEditDraft: false }] },
  { ...working, member: { ...working.member, workspaceId: 'changed' } },
])('refuses a session or scope change after review %#', async (changed) => {
  await act(async () => root.render(preview));
  workspace.mockResolvedValueOnce(changed);
  await act(async () => button('Im Team-Whiteboard teilen').click());
  expect(share).not.toHaveBeenCalled();
  expect(onShared).not.toHaveBeenCalled();
  expect(document.querySelector('[role=alert]')).toBeTruthy();
});

it('retries the same mutation after a lost response and never falls back to local creation', async () => {
  share.mockRejectedValueOnce(new Error('offline'));
  await act(async () => root.render(preview));
  await act(async () => button('Im Team-Whiteboard teilen').click());
  expect(onShared).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLTextAreaElement>('dialog textarea')?.readOnly).toBe(true);
  await act(async () => button('Erneut versuchen').click());
  expect(share.mock.calls[0]).toEqual(share.mock.calls[1]);
  expect(onShared).toHaveBeenCalledOnce();
  expect(onLocal).not.toHaveBeenCalled();
});

it('keeps local copies restricted to the linked owner even when an editor can write drafts', async () => {
  workspace.mockResolvedValue(editor);
  await act(async () => root.render(preview));
  expect(document.querySelector('dialog input')).toBeNull();
  expect(document.querySelector('dialog')?.textContent).not.toContain('Ein Anleger');
  await act(async () => root.render(null));
  workspace.mockResolvedValue(working);
  await act(async () => root.render(preview));
  link.mockResolvedValueOnce({ workspaceId: 'another' });
  await act(async () => button('Im Team-Whiteboard teilen').click());
  expect(document.querySelector('dialog input')).toBeNull();
  expect(share).not.toHaveBeenCalled();
});

function teamView(expectedMemberId = editor.member.id, projectId = 'one') {
  let canLeave: (() => boolean) | undefined;
  const view = <SharedIdeasView workspaceId="ws" projectId={projectId} expectedMemberId={expectedMemberId}
    registerLeaveGuard={guard => { canLeave = guard; return () => { canLeave = undefined; }; }} onOpenWhiteboard={onShared} />;
  return { render: () => act(async () => root.render(view)), canLeave: () => canLeave?.() };
}
const write = () => act(async () => button('Eigene Idee schreiben').click());
const title = () => document.querySelector<HTMLInputElement>('dialog input')!;
const body = () => document.querySelector<HTMLTextAreaElement>('dialog textarea')!;
const fill = (name = 'Anlegestelle', text = 'Kurzer Weg') => act(async () => {
  field(title(), name);
  field(body(), text);
});

it('lets an editor without an agent write a separate blank draft and open only the confirmed node', async () => {
  workspace.mockResolvedValue(editor);
  const view = teamView();
  await view.render();
  const message = document.querySelector<HTMLTextAreaElement>('.ideas-ask textarea')!;
  await act(async () => field(message, 'Unsent personal question'));
  expect(document.querySelector<HTMLButtonElement>('.ideas-ask [aria-label="Privat besprechen"]')!.disabled).toBe(true);
  await write();
  expect(view.canLeave()).toBe(false);
  expect(document.activeElement).toBe(title());
  expect([title().value, body().value]).toEqual(['', '']);
  const save = button('Im Team-Whiteboard teilen');
  expect(save.disabled).toBe(true);
  await fill('a'.repeat(121));
  expect(save.disabled).toBe(true);
  await fill('Name', 'b'.repeat(601));
  expect(save.disabled).toBe(true);
  await fill(' Anlegestelle ', ' Kurzer Weg ');
  expect(share).not.toHaveBeenCalled();
  await act(async () => { save.click(); save.click(); });
  expect(share).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'ws', projectId: 'one', expectedMemberId: editor.member.id,
    title: 'Anlegestelle', body: 'Kurzer Weg', mutationId: expect.any(String) });
  expect(message.value).toBe('Unsent personal question');
  expect(document.querySelector('.shared-idea-saved')?.getAttribute('data-node-id')).toBe('team-node');
  expect(document.querySelector('.shared-idea-saved')?.textContent).toContain('Anlegestelle');
  expect(onShared).not.toHaveBeenCalled();
  await act(async () => button('Entwurf im Whiteboard öffnen').click());
  expect(onShared).toHaveBeenCalledExactlyOnceWith('team-node');
  expect(window.studio.brainstormIdeas).not.toHaveBeenCalled();
  expect(onLocal).not.toHaveBeenCalled();
  expect(link).not.toHaveBeenCalled();
  await act(async () => field(message, ''));
});

it('keeps unsent text on escape until discard is confirmed and retries an uncertain share with one mutation', async () => {
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal('confirm', confirm);
  workspace.mockResolvedValue(editor);
  await teamView().render(); await write(); await fill();
  await act(async () => { document.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(title().value).toBe('Anlegestelle');
  await act(async () => button('Abbrechen').click());
  expect(document.querySelector('dialog')).toBeNull();
  expect(share).not.toHaveBeenCalled();
  await write(); await fill();
  share.mockRejectedValueOnce(new Error('offline'));
  await act(async () => button('Im Team-Whiteboard teilen').click());
  expect(document.querySelector('.shared-idea-saved')).toBeNull();
  expect(body().readOnly).toBe(true);
  await act(async () => button('Erneut versuchen').click());
  expect(share.mock.calls[0]).toEqual(share.mock.calls[1]);
  expect(document.querySelector('.shared-idea-saved')).toBeTruthy();
});

it('offers no manual sharing to readers and clears an open draft when editing rights disappear', async () => {
  workspace.mockResolvedValue(editor);
  await teamView().render(); await write(); await fill();
  workspace.mockResolvedValue(readOnly);
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(document.querySelector('dialog, .shared-idea-new')).toBeNull();
  expect(document.querySelector('.ideas-ask textarea')).not.toBeNull();
  workspace.mockResolvedValue(editor);
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(document.querySelector('dialog')).toBeNull();
  await write();
  expect([title().value, body().value]).toEqual(['', '']);
  expect(share).not.toHaveBeenCalled();
});

const focus = () => act(async () => window.dispatchEvent(new Event('focus')));

it.each(['Coordinator is unavailable.', 'Coordinator request failed (HTTP 502).'])(
  'keeps an unsent idea while the team server does not answer (%s) and shares it only after a fresh check', async silence => {
    workspace.mockResolvedValue(editor);
    const view = teamView();
    await view.render(); await write(); await fill();
    workspace.mockRejectedValue(new Error("Error invoking remote method 'studio:teamWorkspace': Error: " + silence));
    await focus(); await focus();
    // The page behind stays out of reach until the same reader is confirmed again.
    expect(document.querySelector('.shared-ideas[role="alert"]')).not.toBeNull();
    expect(document.querySelector('.ideas-ask')?.closest('[hidden][inert]')).toBeTruthy();
    expect([title().value, body().value]).toEqual(['Anlegestelle', 'Kurzer Weg']);
    expect(view.canLeave()).toBe(false);
    await act(async () => button('Im Team-Whiteboard teilen').click());
    expect(share).not.toHaveBeenCalled();
    expect(body().value).toBe('Kurzer Weg');
    workspace.mockResolvedValue(editor);
    await focus();
    expect(document.querySelector('.shared-ideas[role="alert"]')).toBeNull();
    expect(document.querySelector('.ideas-ask')!.closest('[hidden]')).toBeNull();
    await act(async () => button('Im Team-Whiteboard teilen').click());
    expect(share).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Anlegestelle', body: 'Kurzer Weg' }));
  });

it.each([
  ['a refusal', () => { workspace.mockRejectedValue(new Error('Team access was revoked or is unavailable.')); return focus(); }],
  ['another signed-in member', () => { workspace.mockResolvedValue({ ...editor, member: { ...editor.member, id: 'next' } }); return focus(); }],
  ['a switch to another member and back', async () => { await teamView('next').render(); await teamView().render(); }],
  ['a switch to another member whose check is still running', () => { workspace.mockReturnValue(new Promise(() => undefined)); return teamView('next').render(); }],
  ['a switch to another project', () => teamView(undefined, 'two').render()],
] as const)('drops an unsent idea after %s, even during an outage, and never brings it back', async (_, change) => {
  workspace.mockResolvedValue(editor);
  await teamView().render(); await write(); await fill();
  const outage = () => workspace.mockRejectedValue(new Error('Coordinator is unavailable.'));
  outage(); await focus();
  expect(body().value).toBe('Kurzer Weg');
  await change();
  expect(document.querySelector('dialog, .ideas-ask')).toBeNull();
  outage(); await focus();
  expect(document.querySelector('dialog, .ideas-ask')).toBeNull();
  expect(share).not.toHaveBeenCalled();
});

it.each([readOnly, { ...editor, projects: [] }, { ...editor, member: { ...editor.member, id: 'next' } },
  { ...editor, member: { ...editor.member, revokedAt: '2026-01-02T00:00:00Z' } },
])('rechecks the original writer, project and rights at the share click %#', async (changed) => {
  workspace.mockResolvedValue(editor);
  await teamView().render(); await write(); await fill();
  workspace.mockResolvedValue(changed);
  await act(async () => button('Im Team-Whiteboard teilen').click());
  expect(document.querySelector('dialog [role="alert"]')).toBeTruthy();
  expect(title()).toBeNull();
  expect(share).not.toHaveBeenCalled();
  expect(onShared).not.toHaveBeenCalled();
});

it('does not expose a late confirmation to a different team member', async () => {
  workspace.mockResolvedValue(editor);
  let finish!: (id: string) => void;
  share.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await teamView().render(); await write(); await fill();
  await act(async () => button('Im Team-Whiteboard teilen').click());
  expect(button('Schließen').disabled).toBe(true);
  workspace.mockResolvedValue({ ...editor, member: { ...editor.member, id: 'next' } });
  await teamView('next').render();
  await act(async () => finish('delayed'));
  expect(document.querySelector('dialog, .shared-idea-saved')).toBeNull();
  expect(onShared).not.toHaveBeenCalled();
  await write();
  expect([title().value, body().value]).toEqual(['', '']);
});

it('hides the reviewed draft after an explicit denial from the final write guard', async () => {
  workspace.mockResolvedValue(editor);
  share.mockRejectedValueOnce(new Error('Zugriff oder Teamkonto hat sich geändert. Bitte neu laden.'));
  await teamView().render(); await write(); await fill();
  await act(async () => button('Im Team-Whiteboard teilen').click());
  expect(document.querySelector('dialog [role="alert"]')).toBeTruthy();
  expect(document.querySelector('dialog input, dialog textarea, dialog .primary-button, .shared-idea-saved')).toBeNull();
  expect(onShared).not.toHaveBeenCalled();
});

it('allows writing while profiles are pending and cancels a late access check before sending', async () => {
  vi.spyOn(window.studio, 'agents').mockImplementation(() => new Promise(() => {}));
  workspace.mockResolvedValue(editor);
  await teamView().render(); await write(); await fill();
  let confirm!: (value: typeof editor) => void;
  workspace.mockImplementationOnce(() => new Promise(resolve => { confirm = resolve; }));
  await act(async () => button('Im Team-Whiteboard teilen').click());
  workspace.mockResolvedValue({ ...editor, member: { ...editor.member, id: 'next' } });
  await teamView('next').render();
  await act(async () => confirm(editor));
  expect(document.querySelector('dialog, .shared-idea-saved')).toBeNull();
  expect(share).not.toHaveBeenCalled();
  expect(onShared).not.toHaveBeenCalled();
});
