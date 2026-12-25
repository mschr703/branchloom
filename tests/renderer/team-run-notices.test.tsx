// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenter } from '../../src/renderer/components/NotificationCenter';
import { loadTeamRunNotices, teamRunNoticeFingerprint } from '../../src/renderer/team-run-notices';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const memberId = '33333333-3333-4333-8333-333333333333';
const cardId = '44444444-4444-4444-8444-444444444444';
const mutedCardId = '55555555-5555-4555-8555-555555555555';
const runId = '66666666-6666-4666-8666-666666666666';
const event = (sequence: number, kind: 'running' | 'succeeded' | 'failed', card = cardId) => ({
  sequence, projectId, cardId: card, cardTitle: 'Synthetic card', runId,
  actorId: memberId, actorName: 'Member', kind, occurredAt: '2026-12-10T12:00:00.000Z',
});

afterEach(() => { window.localStorage.clear(); document.body.replaceChildren(); });

describe('team run notices', () => {
  it('uses authenticated coordinator facts, exact card mutes and stable sequence fingerprints', async () => {
    const previous = Object.getOwnPropertyDescriptor(window, 'studio');
    let initiative: 'attentive' | 'balanced' | 'quiet' = 'attentive';
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
      teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId }, projects: [{ id: projectId }] }),
      teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [event(1, 'running'), event(2, 'succeeded'),
        event(2, 'succeeded'),
        event(3, 'failed', mutedCardId)], hasMore: false }),
      listTeamTopicMutes: vi.fn().mockResolvedValue([mutedCardId]),
      teamManagerSettings: vi.fn().mockImplementation(async () => ({ workspaceId, initiative })),
    } });
    try {
      const result = await loadTeamRunNotices(projectId);
      expect(result.items.map((item) => item.event.sequence)).toEqual([2]);
      expect(result.mutedIds).toEqual([`${workspaceId}:${memberId}:${projectId}:3`]);
      expect(result.scopes).toEqual([{ workspaceId, projectId, memberId }]);
      expect(result.limited).toBe(false);
      expect(result.truncated).toBe(false);
      expect(teamRunNoticeFingerprint(result.items[0])).toBe(`${workspaceId}:${memberId}:${projectId}:2`);
      initiative = 'quiet';
      const quiet = await loadTeamRunNotices(projectId);
      expect(quiet.items).toEqual([]);
      expect(quiet.mutedIds).toEqual([`${workspaceId}:${memberId}:${projectId}:2`,
        `${workspaceId}:${memberId}:${projectId}:3`]);
      initiative = 'balanced';
      expect((await loadTeamRunNotices(projectId)).items.map((item) => item.event.sequence)).toEqual([2]);
      vi.mocked(window.studio.teamWorkspace).mockRejectedValueOnce(new Error('Access revoked'));
      const revoked = await loadTeamRunNotices(projectId);
      expect(revoked.items).toEqual([]);
      expect(revoked.limited).toBe(true);
    } finally {
      if (previous) Object.defineProperty(window, 'studio', previous); else Reflect.deleteProperty(window, 'studio');
    }
  });

  it('suppresses history, alerts on a new source fact, and opens the exact card run after rechecking', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previous = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    let events = [event(1, 'succeeded')];
    let mutes: string[] = [];
    let initiative: 'attentive' | 'balanced' | 'quiet' = 'attentive';
    const open = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      globalInboxItems: vi.fn().mockResolvedValue({ items: [], hasMore: false, limitReached: false }),
      releaseUpdateState: vi.fn().mockResolvedValue({ phase: 'current', currentVersion: '0.1.21',
        availableVersion: null, percent: null, message: null }),
      onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
      teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
      teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId }, projects: [{ id: projectId }] }),
      teamMemberRunEvents: vi.fn().mockImplementation(async () => ({ events, hasMore: false })),
      teamCardRunEvents: vi.fn().mockImplementation(async () => ({ events, hasMore: false, observedAt: new Date().toISOString() })),
      listTeamTopicMutes: vi.fn().mockImplementation(async () => mutes),
      teamManagerSettings: vi.fn().mockImplementation(async () => ({ workspaceId, initiative })),
      listTeamProjectMessages: vi.fn().mockResolvedValue([]),
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<NotificationCenter activeProjectId={projectId}
        onOpenItem={() => undefined} onOpenInbox={() => undefined} onOpenTeamDiscussion={open} />); });
      expect(host.querySelector('.notification-count')).toBeNull();
      events = [event(1, 'succeeded'), event(2, 'failed', mutedCardId)];
      mutes = [mutedCardId];
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(host.querySelector('.notification-count')).toBeNull();
      mutes = [];
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(host.querySelector('.notification-count')).toBeNull();
      events = [...events, event(3, 'failed')];
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('1');
      events = [...events, event(4, 'succeeded')];
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('2');
      initiative = 'quiet';
      await act(async () => { window.dispatchEvent(new CustomEvent('branchloom:team-manager-settings-changed',
        { detail: { workspaceId } })); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('1');
      initiative = 'balanced';
      await act(async () => { window.dispatchEvent(new CustomEvent('branchloom:team-manager-settings-changed',
        { detail: { workspaceId } })); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('1');
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('1');
      vi.mocked(window.studio.teamManagerSettings).mockRejectedValue(new Error('Settings unavailable'));
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(host.querySelector('.notification-count')).toBeNull();
      vi.mocked(window.studio.teamManagerSettings).mockImplementation(async () => ({ workspaceId, initiative }));
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('1');
      vi.mocked(window.studio.teamConnections).mockRejectedValue(new Error('Access revoked'));
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(host.querySelector('.notification-count')).toBeNull();
      vi.mocked(window.studio.teamConnections).mockResolvedValue([{ workspaceId, memberId }]);
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('1');
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      const source = [...host.querySelectorAll<HTMLButtonElement>('.notification-item')]
        .find((button) => button.textContent?.includes('Agent fehlgeschlagen'));
      expect(source).toBeTruthy();
      // The card, what happened and who it was, in words that everybody knows.
      expect([...source!.children].slice(0, 3).map(part => part.textContent)).toEqual(['Synthetic cardNeu', 'Agent fehlgeschlagen', expect.stringMatching(/^Member · /)]);
      expect(host.querySelector('.notification-panel, [role=dialog]')?.textContent ?? host.textContent).not.toMatch(/Koordinator|Laufquelle|Teamläufe/);
      await act(async () => { source!.click(); });
      expect(open).toHaveBeenCalledWith({ workspaceId, projectId, topicCardId: cardId, runId });
      expect(window.studio.teamCardRunEvents).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: memberId, cardId, runId,
        beforeSequence: 4 });
      expect(host.querySelector('.notification-count')).toBeNull();
    } finally {
      await act(async () => { root.unmount(); });
      if (previous) Object.defineProperty(window, 'studio', previous); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });
});
