// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GlobalInboxItem, GlobalInboxPage } from '../../src/shared/global-inbox';
import type { ReleaseUpdateState } from '../../src/shared/release-update';
import { NotificationCenter, hasActionableUpdate, loadTeamDiscussionNotices, notificationFingerprint, readSeenNotifications, readSeenTeamMessages, readTeamBaselines, recordSeenNotifications, teamNoticeFingerprint, unreadRecentCount } from '../../src/renderer/components/NotificationCenter';
import { NotificationSettingsPlace } from '../../src/renderer/components/NotificationSettings';
import { ReleaseUpdateNotice } from '../../src/renderer/components/ReleaseUpdateNotice';
import { releaseCopy } from '../../src/renderer/components/release-language';
import { DEFAULT_NOTIFICATION_PREFERENCES, readNotificationPreferences, saveNotificationPreferences, setAgentMuted, showInboxNotification } from '../../src/renderer/notification-preferences';

const item: GlobalInboxItem = {
  id: 'guest:sample', kind: 'guest', category: 'review', projectId: 'p', projectName: 'Synthetic',
  sourceId: 'card-a', title: 'Review card', detail: 'A test guest left feedback.', recordedAt: '2026-11-27T12:00:00.000Z',
};
const page: GlobalInboxPage = { items: [item], hasMore: false, limitReached: false };
const current: ReleaseUpdateState = { phase: 'current', currentVersion: '0.1.3', availableVersion: null, percent: null, message: null };
const workspaceId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const memberId = '33333333-3333-4333-8333-333333333333';
const peerId = '44444444-4444-4444-8444-444444444444';
const message = (id: string, authorId = peerId) => ({ id, projectId,
  mutationId: '55555555-5555-4555-8555-555555555555', authorId, authorName: authorId === memberId ? 'Me' : 'Peer',
  body: 'Review the plan', createdAt: '2026-11-29T05:00:00.000Z' });
const agentId = '66666666-6666-4666-8666-666666666666';

afterEach(() => { document.body.replaceChildren(); window.localStorage.clear(); });

describe('notification center', () => {
  it('migrates older local preferences and discards malformed or duplicate agent IDs', () => {
    window.localStorage.setItem('branchloom:notification-preferences:v1', JSON.stringify({
      agentRuns: false, mutedAgentIds: ['invalid', agentId, agentId, 42],
    }));
    expect(readNotificationPreferences(window.localStorage)).toEqual({
      ...DEFAULT_NOTIFICATION_PREFERENCES, agentRuns: false, mutedAgentIds: [agentId],
    });
    window.localStorage.setItem('branchloom:notification-preferences:v1', JSON.stringify({ reviews: false }));
    expect(readNotificationPreferences(window.localStorage)).toEqual({
      ...DEFAULT_NOTIFICATION_PREFERENCES, reviews: false,
    });
  });

  it('keeps muted source types out of the badge and restores the local preference', async () => {
    const host = document.createElement('div'); document.body.append(host);
    let root = createRoot(host);
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const interrupted: GlobalInboxItem = { ...item, id: 'session:synthetic', kind: 'session',
      title: 'Interrupted agent run', recordedAt: '2026-11-27T13:00:00.000Z' };
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      globalInboxItems: vi.fn().mockResolvedValue({ ...page, items: [item, interrupted] }),
      releaseUpdateState: vi.fn().mockResolvedValue(current),
      onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<><NotificationCenter onOpenItem={() => undefined} onOpenInbox={() => undefined} /><NotificationSettingsPlace /></>); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('2');
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      const option = [...host.querySelectorAll<HTMLLabelElement>('.notification-kinds label')]
        .find((label) => label.textContent?.includes('Unterbrochene Agentenläufe'))!;
      await act(async () => { option.querySelector<HTMLInputElement>('input')!.click(); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('1');
      expect(host.textContent).not.toContain('Interrupted agent run');
      expect(readNotificationPreferences(window.localStorage).agentRuns).toBe(false);
      expect(showInboxNotification(interrupted, readNotificationPreferences(window.localStorage))).toBe(false);
      expect(showInboxNotification(item, DEFAULT_NOTIFICATION_PREFERENCES)).toBe(true);
      await act(async () => { root.unmount(); });
      root = createRoot(host);
      await act(async () => { root.render(<><NotificationCenter onOpenItem={() => undefined} onOpenInbox={() => undefined} /><NotificationSettingsPlace /></>); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('1');
    } finally {
      await act(async () => { root.unmount(); });
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('mutes only notices with the exact persisted agent ID and keeps unattributed reviews visible', async () => {
    const host = document.createElement('div'); document.body.append(host);
    let root = createRoot(host);
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const interrupted: GlobalInboxItem = { ...item, id: 'session:one', kind: 'session', agentId,
      title: 'Run from Codex', recordedAt: '2026-11-27T13:00:00.000Z' };
    const other: GlobalInboxItem = { ...interrupted, id: 'session:other', agentId: '77777777-7777-4777-8777-777777777777',
      title: 'Run from another agent' };
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      globalInboxItems: vi.fn().mockResolvedValue({ ...page, items: [item, interrupted, other] }),
      agents: vi.fn().mockResolvedValue([{ id: agentId, name: 'Codex CLI', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }]),
      releaseUpdateState: vi.fn().mockResolvedValue(current),
      onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<><NotificationCenter onOpenItem={() => undefined} onOpenInbox={() => undefined} /><NotificationSettingsPlace /></>); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('3');
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      const option = [...host.querySelectorAll<HTMLLabelElement>('.notification-agent-settings label')]
        .find((label) => label.textContent?.includes('Codex CLI'))!;
      await act(async () => { option.querySelector<HTMLInputElement>('input')!.click(); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('2');
      expect(host.textContent).not.toContain('Run from Codex');
      expect(host.textContent).toContain('Run from another agent');
      expect(host.textContent).toContain('Review card');
      const saved = readNotificationPreferences(window.localStorage);
      expect(saved.mutedAgentIds).toEqual([agentId]);
      expect(showInboxNotification({ ...item, agentId: undefined }, saved)).toBe(true);
      expect(setAgentMuted(saved, 'invalid', true)).toBe(saved);
      await act(async () => { root.unmount(); });
      root = createRoot(host);
      await act(async () => { root.render(<><NotificationCenter onOpenItem={() => undefined} onOpenInbox={() => undefined} /><NotificationSettingsPlace /></>); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('2');
    } finally {
      await act(async () => { root.unmount(); });
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('shows no badge when all source types are muted and rejects unknown inbox kinds', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const allOff = { ...DEFAULT_NOTIFICATION_PREFERENCES, teamMessages: false, agentRuns: false,
      workflows: false, reviews: false, updates: false };
    saveNotificationPreferences(window.localStorage, allOff);
    const unknown = { ...item, id: 'unknown:sample', kind: 'unexpected' } as unknown as GlobalInboxItem;
    expect(showInboxNotification(unknown, DEFAULT_NOTIFICATION_PREFERENCES)).toBe(false);
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      globalInboxItems: vi.fn().mockResolvedValue({ ...page, items: [item, unknown] }),
      releaseUpdateState: vi.fn().mockResolvedValue({ ...current, phase: 'available', availableVersion: '0.1.20' }),
      onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<NotificationCenter onOpenItem={() => undefined} onOpenInbox={() => undefined} />); });
      expect(readNotificationPreferences(window.localStorage)).toEqual(allOff);
      expect(host.querySelector('.notification-count')).toBeNull();
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      expect(host.textContent).toContain('Was noch offen ist, hast du hier ausgeblendet.');
      expect(host.querySelector('.notification-item')).toBeNull();
      expect(host.querySelector('.release-update-notice')).toBeNull();
      expect(host.querySelector('.notification-all')).not.toBeNull();
    } finally {
      await act(async () => { root.unmount(); });
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('keeps real download progress visible after the notification panel closes', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    let emitUpdate: (state: ReleaseUpdateState) => void = () => undefined;
    const available: ReleaseUpdateState = { ...current, phase: 'available', availableVersion: '0.1.16' };
    const downloading: ReleaseUpdateState = { ...available, phase: 'downloading', percent: 42 };
    const blocked: ReleaseUpdateState = { ...available, phase: 'blocked', percent: null,
      message: 'Schließe laufende Agenten und Workflows.' };
    const installReleaseUpdate = vi.fn(async () => { emitUpdate(downloading); return downloading; });
    const laterReleaseUpdate = vi.fn(async () => { emitUpdate(current); return current; });
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      globalInboxItems: vi.fn().mockResolvedValue({ ...page, items: [] }),
      releaseUpdateState: vi.fn().mockResolvedValue(available),
      onReleaseUpdateState: vi.fn((callback: (state: ReleaseUpdateState) => void) => {
        emitUpdate = callback; return () => undefined;
      }),
      installReleaseUpdate, laterReleaseUpdate,
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<NotificationCenter onOpenItem={() => undefined} onOpenInbox={() => undefined} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      expect(host.querySelector('.notification-panel .release-update-notice')).not.toBeNull();
      await act(async () => { host.querySelector<HTMLButtonElement>('.release-update-now')!.click(); });
      expect(installReleaseUpdate).toHaveBeenCalledTimes(1);
      expect(host.querySelector('.notification-panel')).toBeNull();
      expect(host.querySelector('.release-update-floating progress')?.getAttribute('value')).toBe('42');
      await act(async () => { emitUpdate({ ...downloading, percent: 73 }); });
      expect(host.querySelector('.release-update-floating .release-update-transfer-label')?.textContent).toContain('73 %');
      await act(async () => { emitUpdate(blocked); });
      expect(host.querySelector('.release-update-floating .release-update-now')?.textContent).toBe('Jetzt installieren');
      await act(async () => { host.querySelector<HTMLButtonElement>('.release-update-floating .release-update-later')!.click(); });
      expect(laterReleaseUpdate).toHaveBeenCalledTimes(1);
      expect(host.querySelector('.release-update-floating')).toBeNull();
      await act(async () => { emitUpdate(available); });
      expect(host.querySelector('.release-update-floating')).toBeNull();
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      expect(host.querySelector('.notification-panel .release-update-notice')).not.toBeNull();
    } finally {
      await act(async () => { root.unmount(); });
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('does not take the second click of a double click as the answer to a hint that the first one brought up', async () => {
    const blocked = (message: string): ReleaseUpdateState => ({ ...current, phase: 'blocked', availableVersion: '0.1.16', message });
    const installReleaseUpdate = vi.fn(async () => blocked(releaseCopy.de.unsaved));
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', { installReleaseUpdate });
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const show = (state: ReleaseUpdateState) => root.render(<ReleaseUpdateNotice state={state} onState={show} />);
    const click = (detail: number) => act(async () => { host.querySelector('.release-update-now')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })); });
    try {
      await act(async () => show(blocked(releaseCopy.de.closeWork)));
      await click(1); await click(2);
      expect(host.textContent).toContain(releaseCopy.de.unsaved);
      expect(installReleaseUpdate).toHaveBeenCalledOnce();
      await click(1);
      expect(installReleaseUpdate).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => root.unmount());
      host.remove(); vi.unstubAllGlobals();
    }
  });

  it('only loads authenticated peer messages for the selected project', async () => {
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
      teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId },
        projects: [{ id: projectId, name: 'Sample project' }] }),
      listTeamProjectMessages: vi.fn().mockResolvedValue([message('66666666-6666-4666-8666-666666666666'),
        message('77777777-7777-4777-8777-777777777777', memberId)]),
    } });
    try {
      const result = await loadTeamDiscussionNotices(projectId);
      expect(result.limited).toBe(false);
      expect(result.scopes).toEqual([{ workspaceId, projectId, memberId }]);
      expect(result.items.map((item) => item.message.id)).toEqual(['66666666-6666-4666-8666-666666666666']);
      expect(teamNoticeFingerprint(result.items[0]!)).toContain(memberId);
      (window.studio.teamWorkspace as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ member: { id: peerId },
        projects: [{ id: projectId, name: 'Sample project' }] });
      const switched = await loadTeamDiscussionNotices(projectId);
      expect(switched.items).toEqual([]);
      expect(switched.scopes).toEqual([]);
    } finally {
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    }
  });

  it('filters only the current member’s muted card topic from team notices', async () => {
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const cardId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
      teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId },
        projects: [{ id: projectId, name: 'Sample project' }] }),
      listTeamProjectMessages: vi.fn().mockResolvedValue([
        { ...message('66666666-6666-4666-8666-666666666666'), topicCardId: cardId },
        { ...message('77777777-7777-4777-8777-777777777777'), topicCardId: null },
      ]),
      listTeamTopicMutes: vi.fn().mockResolvedValue([cardId]),
    } });
    try {
      const result = await loadTeamDiscussionNotices(projectId);
      expect(result.limited).toBe(false);
      expect(result.items.map((item) => item.message.id)).toEqual(['77777777-7777-4777-8777-777777777777']);
    } finally {
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    }
  });

  it('starts from a read baseline, then shows new peer messages and clears revoked access', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const onOpenTeamDiscussion = vi.fn();
    const onTeamUnread = vi.fn();
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const first = message('66666666-6666-4666-8666-666666666666');
    const second = message('88888888-8888-4888-8888-888888888888');
    const listTeamProjectMessages = vi.fn().mockResolvedValueOnce([first])
      .mockResolvedValueOnce([first, second]).mockRejectedValueOnce(new Error('Access revoked'));
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      globalInboxItems: vi.fn().mockResolvedValue({ ...page, items: [] }),
      releaseUpdateState: vi.fn().mockResolvedValue(current),
      onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
      teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
      teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId },
        projects: [{ id: projectId, name: 'Sample project' }] }),
      listTeamProjectMessages,
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<NotificationCenter activeProjectId={projectId} onOpenTeamDiscussion={onOpenTeamDiscussion} onTeamUnread={onTeamUnread}
        onOpenItem={() => undefined} onOpenInbox={() => undefined} />); });
      expect(readTeamBaselines(window.localStorage)).toContain(`${workspaceId}:${memberId}:${projectId}`);
      expect(readSeenTeamMessages(window.localStorage)).toContain(`${workspaceId}:${memberId}:${projectId}:${first.id}`);
      expect(onTeamUnread).toHaveBeenLastCalledWith(null);
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      expect(onTeamUnread).toHaveBeenLastCalledWith(expect.objectContaining({ count: 1 }));
      expect(host.querySelector('.notification-count')).toBeNull();
      expect(host.textContent).toContain('Peer');
      expect(host.textContent).not.toContain('Review the plan');
      await act(async () => { window.dispatchEvent(new CustomEvent('branchloom:team-discussion-read', {
        detail: { workspaceId, projectId, memberId, messageIds: [first.id, second.id] },
      })); });
      expect(onTeamUnread).toHaveBeenLastCalledWith(null);
      expect(readSeenTeamMessages(window.localStorage)).toContain(`${workspaceId}:${memberId}:${projectId}:${second.id}`);
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      expect(host.textContent).not.toContain('Peer');
      expect(onTeamUnread).toHaveBeenLastCalledWith(null);
      expect(onOpenTeamDiscussion).not.toHaveBeenCalled();
    } finally {
      await act(async () => { root.unmount(); });
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('says that nothing is open only after the team has answered too', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const first = message('66666666-6666-4666-8666-666666666666'), second = message('88888888-8888-4888-8888-888888888888');
    let answer!: (messages: object[]) => void, items: GlobalInboxItem[] = [];
    const later = () => new Promise<object[]>(resolve => { answer = resolve; });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', {
      globalInboxItems: async () => ({ ...page, items }), releaseUpdateState: async () => current, onReleaseUpdateState: () => () => undefined,
      teamConnections: async () => [{ workspaceId, memberId }],
      teamWorkspace: async () => ({ member: { id: memberId }, projects: [{ id: projectId, name: 'Sample project' }] }),
      listTeamProjectMessages: vi.fn(later).mockResolvedValueOnce([first]),
    });
    const show = (key: string) => act(async () => { root.render(<NotificationCenter key={key} activeProjectId={projectId} onOpenTeamDiscussion={() => undefined}
      onOpenItem={() => undefined} onOpenInbox={() => undefined} />); });
    const press = () => act(async () => host.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
    const said = () => [...host.querySelectorAll('.notification-empty')].map(line => line.textContent);
    try {
      await show('quiet'); await press();
      expect(said()).toEqual(['Lade Hinweise…']);
      expect(host.textContent).not.toContain('Entscheidungen');
      await act(async () => answer([first, second]));
      expect(host.textContent).toContain('Peer');
      expect(said()).toEqual(['Keine offenen Entscheidungen.']);
      await press(); await press();
      expect(said()).toEqual(['Lade Hinweise…']);
      await act(async () => answer([]));
      expect(said()).toEqual(['Keine offenen Entscheidungen.']);
      // What is known on this device does not wait for the team.
      items = [item];
      await show('busy'); await press();
      expect(said()).toEqual(['Lade Hinweise…']);
      expect(host.textContent).toContain('Review card');
    } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
  });

  it('waits for the runs of the team as well, and stops waiting when the team cannot be read', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    let answer!: (page: object) => void, connected = async () => [{ workspaceId, memberId }];
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', {
      globalInboxItems: async () => ({ ...page, items: [] }), releaseUpdateState: async () => current, onReleaseUpdateState: () => () => undefined,
      teamConnections: () => connected(), listTeamProjectMessages: async () => [], listTeamTopicMutes: async () => [],
      teamWorkspace: async () => ({ member: { id: memberId }, projects: [{ id: projectId, name: 'Sample project' }] }),
      teamManagerSettings: async () => ({ workspaceId, initiative: 'quiet' }),
      teamMemberRunEvents: () => new Promise(resolve => { answer = resolve; }),
    });
    const press = () => act(async () => host.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
    const said = () => [...host.querySelectorAll('.notification-empty')].map(line => line.textContent);
    try {
      await act(async () => { root.render(<NotificationCenter activeProjectId={projectId} onOpenTeamDiscussion={() => undefined}
        onOpenItem={() => undefined} onOpenInbox={() => undefined} />); });
      await act(async () => answer({ events: [], hasMore: false }));
      await press();
      expect(said()).toEqual(['Lade Hinweise…']);
      await act(async () => answer({ events: [], hasMore: false }));
      expect(said()).toEqual(['Keine offenen Entscheidungen.']);
      await press();
      connected = async () => { throw new Error('offline'); };
      await press();
      expect(host.querySelector('.notification-error')).not.toBeNull();
      expect(said()).toEqual(['Keine offenen Entscheidungen.']);
    } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
  });

  it('rechecks team read access and opens the notified card topic', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const onOpenTeamDiscussion = vi.fn();
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const first = message('66666666-6666-4666-8666-666666666666');
    const cardId = '99999999-9999-4999-8999-999999999999';
    const second = { ...message('88888888-8888-4888-8888-888888888888'), topicCardId: cardId };
    const listTeamProjectMessages = vi.fn().mockResolvedValueOnce([first])
      .mockResolvedValueOnce([first, second]).mockResolvedValueOnce([first, second]);
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      globalInboxItems: vi.fn().mockResolvedValue({ ...page, items: [] }),
      releaseUpdateState: vi.fn().mockResolvedValue(current),
      onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
      teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
      teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId },
        projects: [{ id: projectId, name: 'Sample project' }] }),
      listTeamProjectMessages,
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<NotificationCenter activeProjectId={projectId} onOpenTeamDiscussion={onOpenTeamDiscussion}
        onOpenItem={() => undefined} onOpenInbox={() => undefined} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      const notice = host.querySelector<HTMLButtonElement>('.notification-item');
      expect(notice?.textContent).toContain('Gespräch zu einer Karte');
      await act(async () => { notice!.click(); });
      expect(listTeamProjectMessages).toHaveBeenCalledTimes(3);
      expect(onOpenTeamDiscussion).toHaveBeenCalledWith({ workspaceId, projectId, topicCardId: cardId });
      expect(host.querySelector('.notification-panel')).toBeNull();
      expect(readSeenTeamMessages(window.localStorage)).toContain(`${workspaceId}:${memberId}:${projectId}:${second.id}`);
    } finally {
      await act(async () => { root.unmount(); });
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('never renders a prior project notice after the selected project changes', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const onOpenTeamDiscussion = vi.fn();
    const onTeamUnread = vi.fn();
    window.localStorage.setItem('branchloom:team-discussion-baseline:v1',
      JSON.stringify([`${workspaceId}:${memberId}:${projectId}`]));
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      globalInboxItems: vi.fn().mockResolvedValue({ ...page, items: [] }),
      releaseUpdateState: vi.fn().mockResolvedValue(current),
      onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
      teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
      teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId },
        projects: [{ id: projectId, name: 'Sample project' }] }),
      listTeamProjectMessages: vi.fn().mockResolvedValue([message('88888888-8888-4888-8888-888888888888')]),
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<NotificationCenter activeProjectId={projectId} onOpenTeamDiscussion={onOpenTeamDiscussion} onTeamUnread={onTeamUnread}
        onOpenItem={() => undefined} onOpenInbox={() => undefined} />); });
      expect(onTeamUnread).toHaveBeenLastCalledWith(expect.objectContaining({ count: 1 }));
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      expect(host.textContent).toContain('Peer');
      await act(async () => { root.render(<NotificationCenter activeProjectId="99999999-9999-4999-8999-999999999999"
        onOpenTeamDiscussion={onOpenTeamDiscussion} onTeamUnread={onTeamUnread} onOpenItem={() => undefined} onOpenInbox={() => undefined} />); });
      expect(onTeamUnread).toHaveBeenLastCalledWith(null);
      expect(host.textContent).not.toContain('Peer');
      expect(host.textContent).not.toContain('Review the plan');
    } finally {
      await act(async () => { root.unmount(); });
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('does not navigate to a message missing from the fresh authorized read', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const onOpenTeamDiscussion = vi.fn();
    const incoming = message('88888888-8888-4888-8888-888888888888');
    window.localStorage.setItem('branchloom:team-discussion-baseline:v1',
      JSON.stringify([`${workspaceId}:${memberId}:${projectId}`]));
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      globalInboxItems: vi.fn().mockResolvedValue({ ...page, items: [] }),
      releaseUpdateState: vi.fn().mockResolvedValue(current),
      onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
      teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
      teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId },
        projects: [{ id: projectId, name: 'Sample project' }] }),
      listTeamProjectMessages: vi.fn().mockResolvedValueOnce([incoming]).mockResolvedValueOnce([incoming]).mockResolvedValueOnce([]),
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<NotificationCenter activeProjectId={projectId} onOpenTeamDiscussion={onOpenTeamDiscussion}
        onOpenItem={() => undefined} onOpenInbox={() => undefined} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-item')!.click(); });
      expect(onOpenTeamDiscussion).not.toHaveBeenCalled();
      expect(host.querySelector('.notification-item')).toBeNull();
      expect(host.textContent).toContain('nicht mehr im aktuellen Verlauf');
    } finally {
      await act(async () => { root.unmount(); });
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });
  it('counts only unseen persisted source versions and real actionable updates', () => {
    expect(unreadRecentCount(page, [])).toBe(1);
    const seen = recordSeenNotifications(window.localStorage, [], [item]);
    expect(readSeenNotifications(window.localStorage)).toEqual([notificationFingerprint(item)]);
    expect(unreadRecentCount(page, seen)).toBe(0);
    expect(unreadRecentCount({ ...page, items: [{ ...item, recordedAt: '2026-11-27T13:00:00.000Z' }] }, seen)).toBe(1);
    expect(hasActionableUpdate(current)).toBe(false);
    expect(hasActionableUpdate({ ...current, phase: 'available', availableVersion: '0.1.4' })).toBe(true);
    expect(hasActionableUpdate({ ...current, phase: 'error', message: 'Offline' })).toBe(false);
  });

  it('opens a saved event at its source and persists its read marker', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const onOpenItem = vi.fn();
    const onOpenInbox = vi.fn();
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      globalInboxItems: vi.fn().mockResolvedValue(page),
      releaseUpdateState: vi.fn().mockResolvedValue(current),
      onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<NotificationCenter onOpenItem={onOpenItem} onOpenInbox={onOpenInbox} />); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('1');
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      expect(host.textContent).toContain('Gastfeedback · Synthetic');
      await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(host.querySelector('.notification-panel')).toBeNull();
      expect(document.activeElement).toBe(host.querySelector('.notification-trigger'));
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-item')!.click(); });
      expect(onOpenItem).toHaveBeenCalledWith(item);
      expect(readSeenNotifications(window.localStorage)).toContain(notificationFingerprint(item));
      expect(host.querySelector('.notification-count')).toBeNull();
      expect(host.querySelector('.notification-panel')).toBeNull();
    } finally {
      await act(async () => { root.unmount(); });
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('shows a verified available release inside the bell, not as an ambient popup', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const available: ReleaseUpdateState = { ...current, phase: 'available', availableVersion: '0.1.4' };
    const installReleaseUpdate = vi.fn().mockResolvedValue({ ...available, phase: 'downloading', percent: 0 });
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      globalInboxItems: vi.fn().mockResolvedValue({ ...page, items: [] }),
      releaseUpdateState: vi.fn().mockResolvedValue(available),
      onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
      installReleaseUpdate,
      laterReleaseUpdate: vi.fn().mockResolvedValue(current),
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<NotificationCenter onOpenItem={() => undefined} onOpenInbox={() => undefined} />); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('1');
      expect(host.textContent).not.toContain('Update 0.1.4 verfügbar');
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      expect(host.textContent).toContain('Update 0.1.4 verfügbar');
      expect(host.querySelector('.release-update-notice')).not.toBeNull();
      await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.release-update-actions button')].find((button) => button.textContent === 'Aktualisieren')!.click(); });
      expect(installReleaseUpdate).toHaveBeenCalledOnce();
      expect(host.textContent).toContain('Update wird geladen');
    } finally {
      await act(async () => { root.unmount(); });
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });
});
