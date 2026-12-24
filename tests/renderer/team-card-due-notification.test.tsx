// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { NotificationCenter } from '../../src/renderer/components/NotificationCenter';
import { NotificationSettingsPlace } from '../../src/renderer/components/NotificationSettings';
import { localDateKey } from '../../src/renderer/calendar-model';
import { DEFAULT_TEAM_REMINDER_PREFERENCES, saveTeamReminderPreferences } from '../../src/renderer/team-calendar-reminders';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const memberId = '33333333-3333-4333-8333-333333333333';
const cardId = '44444444-4444-4444-8444-444444444444';

function board(completedAt: string | null = null): CollaborativeTeamBoard {
  return { projectName: 'Synthetic project', observedAt: new Date().toISOString(), columns: [],
    queueState: 'off', projectPauseState: 'active', truncated: false, recentMemberRuns: [],
    cards: [{ id: cardId, columnId: '55555555-5555-4555-8555-555555555555',
      title: 'Synthetic assigned task', priority: 'medium', planningArea: null, nextStep: null,
      runningSince: null, revision: 1, assigneeMemberId: memberId,
      plannedDueDate: localDateKey(new Date()), completedAt, memberRun: null }] };
}

function installStudio() {
  const api = {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId },
      projects: [{ id: projectId, name: 'Synthetic project' }] }),
    teamBoard: vi.fn().mockResolvedValue(board()),
    globalInboxItems: vi.fn().mockResolvedValue({ items: [], hasMore: false, limitReached: false }),
    releaseUpdateState: vi.fn().mockResolvedValue({ phase: 'current', currentVersion: '0.1.20',
      availableVersion: null, percent: null, message: null }),
    onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: api });
  return api;
}

afterEach(() => { document.body.replaceChildren(); window.localStorage.clear(); Reflect.deleteProperty(window, 'studio'); });

describe('assigned team card in the notification center', () => {
  it('is opt-in and opens only a freshly confirmed assigned source card', async () => {
    saveTeamReminderPreferences(window.localStorage,
      { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietStart: '00:00', quietEnd: '00:00' });
    const api = installStudio();
    const onOpenTeamCard = vi.fn();
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<><NotificationCenter activeProjectId={projectId}
        onOpenItem={() => undefined} onOpenInbox={() => undefined} onOpenTeamCard={onOpenTeamCard} /><NotificationSettingsPlace /></>); });
      expect(api.teamBoard).not.toHaveBeenCalled();
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      const option = [...host.querySelectorAll<HTMLLabelElement>('.notification-kinds label')]
        .find((label) => label.textContent?.includes('Meine fälligen Teamaufgaben'))!;
      await act(async () => { option.querySelector<HTMLInputElement>('input')!.click(); });
      expect(host.querySelector('.notification-count')?.textContent).toBe('1');
      expect(host.textContent).toContain('Synthetic assigned task');
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-due-card .notification-reminder-open')!.click(); });
      expect(api.teamBoard).toHaveBeenCalledTimes(2);
      expect(api.teamBoard).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId });
      expect(onOpenTeamCard).toHaveBeenCalledWith({ workspaceId, projectId,
        projectName: 'Synthetic project', cardId });
      expect(host.querySelector('.notification-count')).toBeNull();
    } finally {
      await act(async () => { root.unmount(); });
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('drops a pending click and old title when the account changes inside the same project', async () => {
    saveTeamReminderPreferences(window.localStorage,
      { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietStart: '00:00', quietEnd: '00:00' });
    window.localStorage.setItem('branchloom:notification-preferences:v1', JSON.stringify({ teamCardDue: true }));
    const api = installStudio(), onOpenTeamCard = vi.fn();
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const render = (memberId: string) => act(async () => {
      root.render(<NotificationCenter activeProjectId={projectId} reminderAccount={{ workspaceId, memberId }}
        onOpenItem={() => undefined} onOpenInbox={() => undefined} onOpenTeamCard={onOpenTeamCard} />);
    });
    try {
      await render(memberId);
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      expect(host.textContent).toContain('Synthetic assigned task');
      let finish!: (value: CollaborativeTeamBoard) => void;
      api.teamBoard.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-due-card .notification-reminder-open')!.click(); });
      expect(api.teamBoard).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId });
      await render('66666666-6666-4666-8666-666666666666');
      expect(host.textContent).not.toContain('Synthetic assigned task');
      await act(async () => { finish(board()); });
      expect(onOpenTeamCard).not.toHaveBeenCalled();
      expect(host.querySelector('.notification-count')).toBeNull();
      await render(memberId);
      expect(host.textContent).toContain('Synthetic assigned task');
    } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); host.remove(); }
  });

  it('does not open a task that was completed after the notice was shown', async () => {
    saveTeamReminderPreferences(window.localStorage,
      { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietStart: '00:00', quietEnd: '00:00' });
    window.localStorage.setItem('branchloom:notification-preferences:v1', JSON.stringify({ teamCardDue: true }));
    const api = installStudio();
    const onOpenTeamCard = vi.fn();
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<NotificationCenter activeProjectId={projectId}
        onOpenItem={() => undefined} onOpenInbox={() => undefined} onOpenTeamCard={onOpenTeamCard} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-trigger')!.click(); });
      expect(host.textContent).toContain('Synthetic assigned task');
      api.teamBoard.mockResolvedValue(board(new Date().toISOString()));
      await act(async () => { host.querySelector<HTMLButtonElement>('.notification-due-card .notification-reminder-open')!.click(); });
      expect(onOpenTeamCard).not.toHaveBeenCalled();
      expect(host.querySelector('.notification-count')).toBeNull();
      expect(host.textContent).toContain('nicht mehr');
    } finally {
      await act(async () => { root.unmount(); });
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });
});
