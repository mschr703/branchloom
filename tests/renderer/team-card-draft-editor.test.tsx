// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { TeamCardDraftEditor } from '../../src/renderer/components/TeamCardDraftEditor';
import type { TeamDraftWindowEvent } from '../../src/shared/types';
import type { TeamProjectMember } from '../../src/main/team-remote-client';

const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');

const encoded = (doc: Y.Doc) => btoa(String.fromCharCode(...Y.encodeStateAsUpdate(doc)));
const decoded = (update: string) => Uint8Array.from(atob(update), (character) => character.charCodeAt(0));
const setInput = (field: HTMLTextAreaElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
};

afterEach(() => {
  if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
  else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function setup(update = vi.fn().mockResolvedValue({ update: '', revision: 1, repeated: false })) {
  let onEvent: ((event: TeamDraftWindowEvent) => void) | null = null;
  const start = vi.fn().mockResolvedValue(undefined);
  const resume = vi.fn().mockResolvedValue(0);
  const draft = vi.fn().mockResolvedValue({ update: '', revision: 0 });
  const pending = vi.fn().mockResolvedValue([]);
  const stage = vi.fn().mockResolvedValue(undefined);
  const teamConnections = vi.fn().mockResolvedValue([{ workspaceId: 'workspace', memberId: 'member-a' }]);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections,
    pendingTeamCardDraftUpdates: pending, teamCardDraft: draft,
    stageTeamCardDraftUpdate: stage,
    updateTeamCardDraft: update, resumeTeamCardDraftUpdates: resume,
    onTeamDraftEvent: (callback: (event: TeamDraftWindowEvent) => void) => { onEvent = callback; return () => { onEvent = null; }; },
    startTeamDraftWatch: start, stopTeamDraftWatch: vi.fn().mockResolvedValue(undefined),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const emit = (payload: Omit<TeamDraftWindowEvent, 'watchId'>) => {
    const watchId = start.mock.calls[0]?.[0]?.watchId;
    if (!watchId || !onEvent) throw new Error('Team watch was not started.');
    onEvent({ watchId, ...payload } as TeamDraftWindowEvent);
  };
  return { host, root, update, resume, draft, pending, stage, emit, teamConnections, start,
    async cleanup() { await act(async () => { root.unmount(); }); host.remove(); } };
}

it('keeps the drawer focused on other collaborators and separates draft text from the agreed description', async () => {
  const view = setup();
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Example" canEdit ownMemberId="member-a" language="de" />); });
    await act(async () => { view.emit({ type: 'connected' }); view.emit({ event: { type: 'presence', members: [
      { memberId: 'member-a', displayName: 'Alex' }, { memberId: 'member-b', displayName: 'Sam', editing: true },
    ] } }); });
    expect(view.host.querySelector('.team-card-presence')?.textContent).not.toContain('Alex');
    expect(view.host.querySelector('.team-card-presence-editing')?.textContent).toContain('Sam');
    expect(view.host.querySelector('h4')?.textContent).toBe('Gemeinsamer Entwurf');
    expect(view.host.querySelector('textarea')?.placeholder).toContain('vorschlagen');
  } finally { await view.cleanup(); }
});

it('stays quiet inside a card that names the lost connection itself, and keeps what was typed', async () => {
  const outage = new Error("Error invoking remote method 'studio:updateTeamCardDraft': Error: Hosted team: Coordinator is unavailable.");
  const view = setup(vi.fn().mockRejectedValue(outage));
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Example" canEdit embedded ownMemberId="member-a" language="de" />); });
    await act(async () => { view.emit({ type: 'connected' }); setInput(view.host.querySelector('textarea')!, 'Offline note'); });
    await act(async () => { view.emit({ type: 'error', message: 'Connection lost' }); });
    expect(view.host.querySelector('textarea')!.value).toBe('Offline note');
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
    expect(view.host.textContent).not.toContain('Live-Verbindung unterbrochen');
    expect(view.host.querySelector('.team-card-save-state')!.textContent).toBe('Nicht synchronisiert');
  } finally { await view.cleanup(); }
});

it('still names any other refusal inside a card', async () => {
  const view = setup(vi.fn().mockRejectedValue(new Error('Draft storage is full.')));
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Example" canEdit embedded ownMemberId="member-a" language="de" />); });
    await act(async () => { setInput(view.host.querySelector('textarea')!, 'Note'); });
    expect(view.host.querySelector('[role="alert"]')).not.toBeNull();
  } finally { await view.cleanup(); }
});

it('shows only authenticated current viewers while the live card stream is connected', async () => {
  const view = setup();
  const colorRoster: TeamProjectMember[] = [{ id: 'member-a', displayName: 'Alex', role: 'editor', roleRevision: 0,
    projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: false, colorKey: 'blue', colorRevision: 1 }];
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan the flow" canEdit projectMembers={colorRoster} />); });
    expect(view.host.textContent).toContain('Live-Verbindung wird aufgebaut');
    await act(async () => { view.emit({ type: 'connected' }); view.emit({ event: { type: 'presence', members: [
      { memberId: 'member-a', displayName: 'Alex' }, { memberId: 'member-b', displayName: 'Sam' },
    ] } }); });
    expect(view.host.textContent).toContain('Geöffnet von: Alex, Sam');
    expect(view.host.querySelector('[data-color="blue"]')?.textContent).toBe('Alex');
    expect([...view.host.querySelectorAll('.team-card-presence-person')].find((item) => item.textContent?.includes('Sam'))?.hasAttribute('data-color')).toBe(false);
    expect(view.host.textContent).toContain('Live verbunden');
    await act(async () => { view.emit({ event: { type: 'presence', members: [
      { memberId: 'member-a', displayName: 'Alex', editing: true },
      { memberId: 'member-b', displayName: 'Sam' },
    ] } }); });
    expect(view.host.textContent).toContain('Bearbeitet gerade: Alex');
    expect(view.host.querySelector('.team-card-presence-editing [data-color="blue"]')?.textContent).toBe('Alex');
    expect(view.host.textContent).toContain('Geöffnet von: Sam');
    expect(view.host.textContent).not.toContain('Geöffnet von: Alex');
    await act(async () => { view.emit({ event: { type: 'presence', members: [
      { memberId: 'member-a', displayName: 'Alex' }, { memberId: 'member-b', displayName: 'Sam' },
    ] } }); });
    expect(view.host.textContent).not.toContain('Bearbeitet gerade');
    await act(async () => { view.emit({ type: 'error', message: 'Connection lost' }); });
    expect(view.host.textContent).not.toContain('Geöffnet von: Alex, Sam');
    expect(view.host.textContent).toContain('Live-Verbindung unterbrochen');
  } finally { await view.cleanup(); }
});

it('shows simultaneous work only for overlapping confirmed draft edits and clears the claim on reconnect', async () => {
  const view = setup();
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan the flow" canEdit />); });
    const editors = [{ memberId: 'member-a', displayName: 'Alex', editing: true as const },
      { memberId: 'member-b', displayName: 'Sam', editing: true as const }];
    await act(async () => {
      view.emit({ type: 'connected' });
      view.emit({ event: { type: 'presence', members: [...editors, { memberId: 'member-c', displayName: 'Mila' }] } });
    });
    expect(view.host.querySelector('[data-together="true"]')?.textContent).toBe('Alex und Sam bearbeiten gemeinsam den Entwurf.');
    expect(view.host.textContent).toContain('Geöffnet von: Mila');
    await act(async () => { view.emit({ event: { type: 'presence', members: [editors[0]!] } }); });
    expect(view.host.querySelector('[data-together="true"]')).toBeNull();
    await act(async () => { view.emit({ type: 'connected' }); });
    expect(view.host.textContent).not.toContain('Bearbeitet gerade');
    expect(view.update).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('expires a silent stream even while draft reads succeed and waits for fresh presence after visibility or connection changes', async () => {
  const hidden = Object.getOwnPropertyDescriptor(document, 'hidden');
  const visibility = (value: boolean) => {
    Object.defineProperty(document, 'hidden', { value, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  vi.useFakeTimers();
  const view = setup();
  const pulse = () => view.emit({ event: { type: 'presence', members: [
    { memberId: 'member-a', displayName: 'Alex', editing: true },
    { memberId: 'member-b', displayName: 'Sam', editing: true },
  ] } });
  const together = () => view.host.querySelector('[data-together="true"]');
  const present = () => view.host.querySelectorAll('.team-card-presence-person');
  try {
    await act(async () => view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan the flow" canEdit />));
    await act(async () => { visibility(false); view.emit({ type: 'connected' }); pulse(); });
    expect(together()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); pulse(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5_001); });
    expect(together()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(together()).toBeNull();
    expect(view.host.textContent).toContain('Geöffnet von: Alex, Sam');
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(present()).toHaveLength(0);
    expect(view.host.textContent).toContain('Live-Verbindung unterbrochen');
    await act(async () => pulse());
    expect(together()).not.toBeNull();
    await act(async () => { visibility(true); pulse(); visibility(false); });
    expect(present()).toHaveLength(0);
    await act(async () => { view.emit({ type: 'error', message: 'Connection lost' }); pulse(); });
    expect(present()).toHaveLength(0);
    await act(async () => { view.emit({ type: 'connected' }); pulse(); });
    expect(together()).not.toBeNull();
    expect(view.update).not.toHaveBeenCalled();
  } finally {
    await view.cleanup(); vi.useRealTimers();
    if (hidden) Object.defineProperty(document, 'hidden', hidden); else Reflect.deleteProperty(document, 'hidden');
  }
});

it('keeps an unconfirmed local edit visible and retries the original mutation without remounting', async () => {
  const update = vi.fn().mockRejectedValueOnce(new Error('Coordinator unavailable'))
    .mockResolvedValueOnce({ update: '', revision: 1, repeated: true });
  const view = setup(update);
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan the flow" canEdit />); });
    const input = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Shared plan');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(input.value).toBe('Shared plan');
    expect(view.host.querySelector('[role="alert"]')?.textContent).toContain('Host-Bestätigung');
    expect(view.host.querySelector('[role="alert"]')?.textContent).toContain('Geschütztes lokales Speichern kann');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-card-sync-error button')!.click(); });
    expect(view.resume).toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[1]?.[0].mutationId).toBe(update.mock.calls[0]?.[0].mutationId);
    expect(input.value).toBe('Shared plan');
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
    expect(view.host.textContent).toContain('Synchronisiert · Stand 1');
  } finally { await view.cleanup(); }
});

it('pins retries to the opening account and clears local text before reconnecting as another member', async () => {
  const update = vi.fn().mockRejectedValueOnce(new Error('Coordinator unavailable'))
    .mockRejectedValueOnce(new Error('Team account changed before the request was sent.'));
  const view = setup(update);
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan" canEdit />); });
    const field = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => setInput(field, 'Unsent local text'));
    expect(field.value).toBe('Unsent local text');
    view.teamConnections.mockResolvedValue([{ workspaceId: 'workspace', memberId: 'member-b' }]);
    await act(async () => { view.emit({ type: 'connected' }); });
    expect(update.mock.calls.map(([input]) => input.expectedMemberId)).toEqual(['member-a', 'member-a']);
    expect(view.start.mock.calls[0]![0].expectedMemberId).toBe('member-a');
    expect(field.value).toBe('');
    expect(field.disabled).toBe(true);
    expect(view.host.textContent).toContain('Teamzugang hat sich geändert');
    expect(view.host.textContent).not.toContain('bleiben hier sichtbar');
    await act(async () => { view.emit({ type: 'connected' }); });
    expect(update).toHaveBeenCalledTimes(2);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-card-sync-error button')!.click(); });
    expect(view.start.mock.calls[1]![0].expectedMemberId).toBe('member-b');
    expect(view.pending.mock.calls.at(-1)![0].expectedMemberId).toBe('member-b');
    expect(field.value).toBe('');
    expect(field.disabled).toBe(false);
    expect(view.resume).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('does not load or replay saved edits before confirming access to the card', async () => {
  const view = setup();
  view.draft.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan" canEdit />); });
    expect(view.draft.mock.calls[0]![0].expectedMemberId).toBe('member-a');
    expect(view.pending).not.toHaveBeenCalled();
    expect(view.resume).not.toHaveBeenCalled();
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(true);
    expect(view.host.textContent).toContain('Zugang geändert');
  } finally { await view.cleanup(); }
});

it('clears a composition and presence when the live connection reports revoked access', async () => {
  const view = setup();
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan" canEdit />); });
    const field = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => {
      view.emit({ type: 'connected' });
      view.emit({ event: { type: 'presence', members: [{ memberId: 'member-b', displayName: 'Sam' }] } });
      field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      setInput(field, 'Unsent composition');
    });
    expect(field.value).toBe('Unsent composition');
    await act(async () => { view.emit({ type: 'error', message: 'Team access was revoked or is unavailable.' }); });
    await act(async () => { field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); });
    expect(field.value).toBe('');
    expect(field.disabled).toBe(true);
    expect(view.host.textContent).not.toContain('Sam');
    expect(view.update).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('persists successive keystrokes before a stalled upload returns, even if the card is closed', async () => {
  const view = setup(vi.fn(() => new Promise(() => {})));
  const restored = new Y.Doc();
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan the flow" canEdit />); });
    const field = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => {
      for (const text of ['A', 'AB', 'ABC', 'AC', 'AC!']) setInput(field, text);
    });
    await act(async () => { view.root.render(null); });
    expect(view.update).toHaveBeenCalledTimes(1);
    expect(view.stage).toHaveBeenCalledTimes(4);
    const first = view.update.mock.calls[0]![0];
    const last = view.stage.mock.calls.at(-1)![0];
    expect(first.expectedMemberId).toBe('member-a');
    expect(last).toMatchObject({ workspaceId: 'workspace', projectId: 'project', cardId: 'card', expectedMemberId: 'member-a',
      supersedes: view.stage.mock.calls.at(-2)![0].mutationId });
    expect(last.predecessors).toEqual([{ mutationId: first.mutationId, update: first.update }]);
    expect(last.mutationId).not.toBe(first.mutationId);
    Y.applyUpdate(restored, decoded(first.update));
    Y.applyUpdate(restored, decoded(last.update));
    expect(restored.getText('body').toString()).toBe('AC!');
  } finally { restored.destroy(); await view.cleanup(); }
});

it('retries the original and a compact tail once each after an offline typing burst', async () => {
  const update = vi.fn().mockRejectedValueOnce(new Error('Coordinator unavailable'))
    .mockResolvedValue({ update: '', revision: 2, repeated: false });
  const view = setup(update);
  const restored = new Y.Doc();
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan the flow" canEdit />); });
    const field = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => { setInput(field, 'A'); });
    await act(async () => {
      for (const letter of 'abcd'.repeat(32)) setInput(field, field.value + letter);
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(view.stage).toHaveBeenCalledTimes(128);
    await act(async () => { view.emit({ type: 'connected' }); });
    expect(update).toHaveBeenCalledTimes(3);
    expect(update.mock.calls[0]![0]).toEqual(update.mock.calls[1]![0]);
    expect(update.mock.calls[2]![0].mutationId).toBe(view.stage.mock.calls.at(-1)![0].mutationId);
    for (const [sent] of update.mock.calls) Y.applyUpdate(restored, decoded(sent.update));
    expect(restored.getText('body').toString()).toBe('A' + 'abcd'.repeat(32));
    expect(view.host.textContent).toContain('Synchronisiert · Stand 2');
  } finally { restored.destroy(); await view.cleanup(); }
});

it('waits for pending updates from an earlier editor before accepting new changes', async () => {
  const view = setup();
  const offline = new Y.Doc();
  offline.getText('body').insert(0, 'Saved locally');
  const queued = encoded(offline);
  offline.destroy();
  let release!: () => void;
  view.pending.mockResolvedValue([{ mutationId: 'saved', update: queued }]);
  view.resume.mockReturnValueOnce(new Promise<void>((resolve) => { release = resolve; }));
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan the flow" canEdit />); });
    const field = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(field.value).toBe('Saved locally');
    expect(field.disabled).toBe(true);
    await act(async () => { release(); });
    expect(field.disabled).toBe(false);
    expect(field.value).toBe('Saved locally');
    expect(view.update).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('keeps the local caret on its text when a colleague inserts before it', async () => {
  const view = setup();
  const initial = new Y.Doc(); initial.getText('body').insert(0, 'Alpha Beta');
  const colleague = new Y.Doc(); Y.applyUpdate(colleague, Y.encodeStateAsUpdate(initial));
  colleague.getText('body').insert(0, 'New ');
  view.draft.mockResolvedValueOnce({ update: encoded(initial), revision: 1 });
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan the flow" canEdit />); });
    const field = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    field.focus(); field.setSelectionRange(6, 6);
    view.draft.mockResolvedValueOnce({ update: encoded(colleague), revision: 2 });
    await act(async () => { view.emit({ event: { type: 'draft', revision: 2 } }); });
    expect(field.value).toBe('New Alpha Beta');
    expect(field.selectionStart).toBe(10);
    expect(field.selectionEnd).toBe(10);
    await act(async () => setInput(field, `${field.value.slice(0, field.selectionStart)}plan ${field.value.slice(field.selectionEnd)}`));
    const sent = view.update.mock.calls.at(-1)?.[0] as { update: string };
    expect(sent).toBeDefined();
    const joined = new Y.Doc();
    Y.applyUpdate(joined, Y.encodeStateAsUpdate(colleague));
    Y.applyUpdate(joined, decoded(sent.update));
    expect(joined.getText('body').toString()).toBe('New Alpha plan Beta');
    joined.destroy();
  } finally { await view.cleanup(); initial.destroy(); colleague.destroy(); }
});

it('keeps a colleague insertion when local typing arrives before the remote render commits', async () => {
  const view = setup();
  const initial = new Y.Doc(); initial.getText('body').insert(0, 'Alpha Beta');
  const colleague = new Y.Doc(); Y.applyUpdate(colleague, Y.encodeStateAsUpdate(initial));
  colleague.getText('body').insert(0, 'New ');
  view.draft.mockResolvedValueOnce({ update: encoded(initial), revision: 1 });
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan" canEdit />); });
    const field = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    view.draft.mockResolvedValueOnce({ update: encoded(colleague), revision: 2 });
    await act(async () => {
      view.emit({ event: { type: 'draft', revision: 2 } });
      await Promise.resolve();
      expect(field.value).toBe('Alpha Beta');
      setInput(field, 'Alpha plan Beta');
    });
    expect(field.value).toBe('New Alpha plan Beta');
    const sent = view.update.mock.calls.at(-1)?.[0] as { update: string };
    const joined = new Y.Doc();
    Y.applyUpdate(joined, Y.encodeStateAsUpdate(colleague));
    Y.applyUpdate(joined, decoded(sent.update));
    expect(joined.getText('body').toString()).toBe('New Alpha plan Beta');
    joined.destroy();
  } finally { await view.cleanup(); initial.destroy(); colleague.destroy(); }
});

it('holds an overlapping stale input for review without sending or silently discarding it', async () => {
  const view = setup();
  const initial = new Y.Doc(); initial.getText('body').insert(0, 'Alpha Beta');
  const colleague = new Y.Doc(); Y.applyUpdate(colleague, Y.encodeStateAsUpdate(initial));
  colleague.getText('body').insert(8, 'X');
  view.draft.mockResolvedValueOnce({ update: encoded(initial), revision: 1 });
  const previousConfirm = Object.getOwnPropertyDescriptor(window, 'confirm');
  const confirm = vi.fn(() => false);
  Object.defineProperty(window, 'confirm', { configurable: true, value: confirm });
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan" canEdit />); });
    const field = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    view.draft.mockResolvedValueOnce({ update: encoded(colleague), revision: 2 });
    await act(async () => {
      view.emit({ event: { type: 'draft', revision: 2 } });
      await Promise.resolve();
      setInput(field, 'Alpha Gamma');
    });
    expect(view.update).not.toHaveBeenCalled();
    expect(field.value).toBe('Alpha Gamma');
    expect(field.readOnly).toBe(true);
    expect(view.host.querySelector('[role="alert"]')?.textContent).toContain('nicht gesendet');
    expect(view.host.textContent).toContain('Konflikt · nicht synchronisiert');
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan" canEdit={false} />); });
    expect(field.value).toBe('Alpha Gamma');
    expect(field.readOnly).toBe(true);
    expect(view.host.querySelector('[role="alert"]')?.textContent).toContain('nicht gesendet');
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan" canEdit />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-card-sync-error button')!.click(); });
    expect(confirm).toHaveBeenCalledOnce();
    expect(field.value).toBe('Alpha Gamma');
    confirm.mockReturnValue(true);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-card-sync-error button')!.click(); });
    expect(field.value).toBe('Alpha BeXta');
    expect(field.readOnly).toBe(false);
  } finally {
    await view.cleanup(); initial.destroy(); colleague.destroy();
    if (previousConfirm) Object.defineProperty(window, 'confirm', previousConfirm); else Reflect.deleteProperty(window, 'confirm');
  }
});

it('keeps a remote insertion when IME starts before the remote render commits', async () => {
  const view = setup();
  const initial = new Y.Doc(); initial.getText('body').insert(0, 'Alpha Beta');
  const colleague = new Y.Doc(); Y.applyUpdate(colleague, Y.encodeStateAsUpdate(initial));
  colleague.getText('body').insert(0, 'New ');
  view.draft.mockResolvedValueOnce({ update: encoded(initial), revision: 1 });
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan" canEdit />); });
    const field = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    view.draft.mockResolvedValueOnce({ update: encoded(colleague), revision: 2 });
    await act(async () => {
      view.emit({ event: { type: 'draft', revision: 2 } });
      await Promise.resolve();
      field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      setInput(field, 'Alpha Beta!');
      field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    expect(field.value).toBe('New Alpha Beta!');
    const sent = view.update.mock.calls.at(-1)?.[0] as { update: string };
    const joined = new Y.Doc();
    Y.applyUpdate(joined, Y.encodeStateAsUpdate(colleague));
    Y.applyUpdate(joined, decoded(sent.update));
    expect(joined.getText('body').toString()).toBe('New Alpha Beta!');
    joined.destroy();
  } finally { await view.cleanup(); initial.destroy(); colleague.destroy(); }
});

it('merges a remote update during IME composition without dropping the composed input', async () => {
  const view = setup();
  const initial = new Y.Doc(); initial.getText('body').insert(0, 'Alpha Beta');
  const colleague = new Y.Doc(); Y.applyUpdate(colleague, Y.encodeStateAsUpdate(initial));
  colleague.getText('body').insert(0, 'New ');
  view.draft.mockResolvedValueOnce({ update: encoded(initial), revision: 1 });
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Compose the plan" canEdit />); });
    const field = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    field.focus(); field.setSelectionRange(field.value.length, field.value.length);
    await act(async () => { field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); });
    await act(async () => setInput(field, 'Alpha Beta!'));
    view.draft.mockResolvedValueOnce({ update: encoded(colleague), revision: 2 });
    await act(async () => { view.emit({ event: { type: 'draft', revision: 2 } }); });
    expect(field.value).toBe('Alpha Beta!');
    field.setSelectionRange(field.value.length, field.value.length);
    await act(async () => { field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); });
    expect(field.value).toBe('New Alpha Beta!');
    expect(field.selectionStart).toBe(field.value.length);
    const sent = view.update.mock.calls.at(-1)?.[0] as { update: string };
    expect(sent).toBeDefined();
    const joined = new Y.Doc();
    Y.applyUpdate(joined, Y.encodeStateAsUpdate(colleague));
    Y.applyUpdate(joined, decoded(sent.update));
    expect(joined.getText('body').toString()).toBe('New Alpha Beta!');
    joined.destroy();
  } finally { await view.cleanup(); initial.destroy(); colleague.destroy(); }
});

it('keeps an unfinished composition copyable after edit rights are removed without sending it', async () => {
  const view = setup();
  const initial = new Y.Doc(); initial.getText('body').insert(0, 'Shared plan');
  view.draft.mockResolvedValueOnce({ update: encoded(initial), revision: 1 });
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan" canEdit />); });
    const field = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => { field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); });
    await act(async () => setInput(field, 'Shared plan unsent'));
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan" canEdit={false} />); });
    expect(field.value).toBe('Shared plan unsent');
    expect(field.getAttribute('aria-label')).toBe('Nicht gesendeten Kartenentwurf kopieren');
    expect(view.host.querySelector('[role="alert"]')?.textContent).toContain('nicht abgeschlossen');
    await act(async () => { field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); });
    expect(field.value).toBe('Shared plan unsent');
    expect(field.readOnly).toBe(true);
    expect(view.update).not.toHaveBeenCalled();
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan" canEdit />); });
    expect(field.value).toBe('Shared plan unsent');
    expect(field.readOnly).toBe(true);
    expect(view.update).not.toHaveBeenCalled();
  } finally { await view.cleanup(); initial.destroy(); }
});

it('shows the newer shared text when rights disappear during an unchanged composition', async () => {
  const view = setup();
  const initial = new Y.Doc(); initial.getText('body').insert(0, 'Shared plan');
  const colleague = new Y.Doc(); Y.applyUpdate(colleague, Y.encodeStateAsUpdate(initial));
  colleague.getText('body').insert(0, 'New ');
  view.draft.mockResolvedValueOnce({ update: encoded(initial), revision: 1 });
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan" canEdit />); });
    const field = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => { field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); });
    view.draft.mockResolvedValueOnce({ update: encoded(colleague), revision: 2 });
    await act(async () => { view.emit({ event: { type: 'draft', revision: 2 } }); });
    expect(field.value).toBe('Shared plan');
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Plan" canEdit={false} />); });
    expect(field.value).toBe('New Shared plan');
    expect(field.readOnly).toBe(true);
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
    expect(view.update).not.toHaveBeenCalled();
  } finally { await view.cleanup(); initial.destroy(); colleague.destroy(); }
});

it('never sends a composition from the previously opened card after switching cards', async () => {
  const view = setup();
  const initial = new Y.Doc(); initial.getText('body').insert(0, 'Old card draft');
  view.draft.mockResolvedValueOnce({ update: encoded(initial), revision: 1 });
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="old-card" cardTitle="Old card" canEdit />); });
    const field = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => { field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); });
    await act(async () => setInput(field, 'Old card draft unsent'));
    view.draft.mockReturnValueOnce(new Promise(() => undefined));
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="new-card" cardTitle="New card" canEdit />); });
    await act(async () => { field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); });
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('');
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(true);
    expect(view.update).not.toHaveBeenCalled();
  } finally { await view.cleanup(); initial.destroy(); }
});

it('keeps a read-only guest out of draft writes', async () => {
  const view = setup();
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Read-only card" canEdit={false} />); });
    const input = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(input.readOnly).toBe(true);
    expect(view.host.textContent).toContain('Zugang auf Lesen begrenzt');
    expect(view.pending).not.toHaveBeenCalled();
    expect(view.resume).not.toHaveBeenCalled();
    expect(view.update).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('lets a member retry a failed initial draft load before editing', async () => {
  const view = setup();
  view.draft.mockRejectedValueOnce(new Error('Coordinator unavailable'));
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Retry card" canEdit />); });
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(true);
    expect(view.host.querySelector('[role="alert"]')?.textContent).toContain('Coordinator unavailable');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-card-sync-error button')!.click(); });
    expect(view.draft).toHaveBeenCalledTimes(2);
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(false);
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
  } finally { await view.cleanup(); }
});

it('loads the initial draft when the live connection returns after an offline mount', async () => {
  const view = setup();
  const unsent = new Y.Doc(); unsent.getText('body').insert(0, 'Unsent local plan');
  view.pending.mockResolvedValue([{ mutationId: 'pending', update: encoded(unsent) }]);
  view.draft.mockRejectedValueOnce(new Error('Coordinator unavailable'));
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Reconnect card" canEdit />); });
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(true);
    await act(async () => { view.emit({ type: 'connected' }); });
    expect(view.draft).toHaveBeenCalledTimes(3);
    expect(view.resume).toHaveBeenCalledTimes(1);
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(false);
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Unsent local plan');
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
  } finally { await view.cleanup(); unsent.destroy(); }
});

it('recovers the initial draft by polling if the live stream stays unavailable', async () => {
  vi.useFakeTimers();
  const view = setup();
  view.draft.mockRejectedValueOnce(new Error('Coordinator unavailable'));
  try {
    await act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace" projectId="project"
      cardId="card" cardTitle="Polling card" canEdit />); });
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(view.draft).toHaveBeenCalledTimes(2);
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(false);
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
  } finally { await view.cleanup(); vi.useRealTimers(); }
});

it('takes the approved description over once when two people start at the same moment', async () => {
  const merged = new Y.Doc();
  const begin = async (typed: string) => {
    const view = setup();
    try {
      const render = (start?: { token: number; text: string }) => act(async () => { view.root.render(<TeamCardDraftEditor workspaceId="workspace"
        projectId="project" cardId="card" cardTitle="Example" canEdit embedded start={start} />); });
      await render();
      await act(async () => { view.emit({ type: 'connected' }); });
      await render({ token: 1, text: 'Approved text' });
      const field = view.host.querySelector('textarea')!;
      expect(field.value).toBe('Approved text');
      await act(async () => { setInput(field, 'Approved text' + typed); });
      // The same start again must not write into a draft that has text by now.
      await render({ token: 2, text: 'Approved text' });
      expect(field.value).toBe('Approved text' + typed);
      for (const [input] of view.update.mock.calls) Y.applyUpdate(merged, decoded(input.update));
    } finally { await view.cleanup(); }
  };
  await begin(' A');
  await begin(' B');
  const text = merged.getText('body').toString();
  expect(text.match(/Approved text/g)).toHaveLength(1);
  expect(text).toContain(' A');
  expect(text).toContain(' B');
});
