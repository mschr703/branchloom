// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { dismissTeamCardDueNotice, dueAssignedTeamCards, inTeamReminderQuietHours,
  loadTeamCardDueNotices } from '../../src/renderer/team-card-due-notices';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const memberId = '33333333-3333-4333-8333-333333333333';
const cardId = '44444444-4444-4444-8444-444444444444';
const scope = { workspaceId, projectId, memberId };
const now = new Date('2026-12-05T12:00:00');

function board(patch: Partial<CollaborativeTeamBoard['cards'][number]> = {}): CollaborativeTeamBoard {
  return { projectName: 'Synthetic project', observedAt: now.toISOString(), columns: [],
    queueState: 'off', projectPauseState: 'active', truncated: false, recentMemberRuns: [],
    cards: [{ id: cardId, columnId: '55555555-5555-4555-8555-555555555555',
      title: 'Synthetic delivery', priority: 'medium', planningArea: null, nextStep: null,
      runningSince: null, revision: 1, assigneeMemberId: memberId,
      plannedDueDate: '2026-12-05', completedAt: null, memberRun: null, ...patch }] };
}

function studio(snapshot = board()) {
  const api = {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId },
      projects: [{ id: projectId, name: 'Synthetic project' }] }),
    teamBoard: vi.fn().mockResolvedValue(snapshot),
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: api });
  return api;
}

afterEach(() => { Reflect.deleteProperty(window, 'studio'); window.localStorage.clear(); });

describe('assigned team card due notices', () => {
  it('uses the member, valid local due date, completion and a bounded overdue window', () => {
    expect(dueAssignedTeamCards(board(), scope, [], now)).toHaveLength(1);
    expect(dueAssignedTeamCards(board({ assigneeMemberId: null }), scope, [], now)).toEqual([]);
    expect(dueAssignedTeamCards(board({ completedAt: now.toISOString() }), scope, [], now)).toEqual([]);
    expect(dueAssignedTeamCards(board({ plannedDueDate: '2026-12-06' }), scope, [], now)).toEqual([]);
    expect(dueAssignedTeamCards(board({ plannedDueDate: '2026-11-20' }), scope, [], now)).toEqual([]);
    expect(dueAssignedTeamCards(board({ plannedDueDate: '2026-12-04' }), scope, [], now)[0]?.overdue).toBe(true);
    expect(dueAssignedTeamCards(board({ plannedDueDate: '2026-12-32' }), scope, [], now)).toEqual([]);
  });

  it('respects quiet hours, explicit opt-in and a saved dismissal without storing card text', async () => {
    const api = studio();
    const quiet = { start: '22:00', end: '08:00' };
    expect(inTeamReminderQuietHours(new Date('2026-12-05T23:00:00'), quiet.start, quiet.end)).toBe(true);
    expect(inTeamReminderQuietHours(new Date('2026-12-05T07:59:00'), quiet.start, quiet.end)).toBe(true);
    expect(inTeamReminderQuietHours(now, quiet.start, quiet.end)).toBe(false);
    expect(await loadTeamCardDueNotices(projectId, false, quiet, window.localStorage, now))
      .toEqual({ items: [], limited: false });
    expect(api.teamConnections).not.toHaveBeenCalled();
    expect(await loadTeamCardDueNotices(projectId, true, quiet, window.localStorage,
      new Date('2026-12-05T07:00:00'))).toEqual({ items: [], limited: false });
    const page = await loadTeamCardDueNotices(projectId, true, quiet, window.localStorage, now);
    expect(page.items.map((item) => item.key)).toEqual([`${cardId}@2026-12-05`]);
    expect(api.teamBoard).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: memberId });
    dismissTeamCardDueNotice(window.localStorage, scope, page.items[0]!.key);
    expect((await loadTeamCardDueNotices(projectId, true, quiet, window.localStorage, now)).items).toEqual([]);
    expect(Array.from({ length: window.localStorage.length }, (_, index) =>
      window.localStorage.getItem(window.localStorage.key(index)!)).join(' ')).not.toContain('Synthetic delivery');
  });

  it('removes previously visible card data after an outage or permission loss', async () => {
    const api = studio();
    const quiet = { start: '00:00', end: '00:00' };
    expect((await loadTeamCardDueNotices(projectId, true, quiet, window.localStorage, now)).items).toHaveLength(1);
    api.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable'));
    expect(await loadTeamCardDueNotices(projectId, true, quiet, window.localStorage, now))
      .toEqual({ items: [], limited: true });
    dismissTeamCardDueNotice(window.localStorage, scope, `${cardId}@2026-12-05`);
    api.teamWorkspace.mockResolvedValueOnce({ member: { id: memberId }, projects: [] });
    expect(await loadTeamCardDueNotices(projectId, true, quiet, window.localStorage, now))
      .toEqual({ items: [], limited: false });
    expect(window.localStorage.length).toBe(0);
  });

  it('rechecks quiet hours when a board response crosses the boundary', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 11, 5, 21, 59, 59));
      const api = studio();
      api.teamBoard.mockImplementationOnce(async () => {
        vi.setSystemTime(new Date(2026, 11, 5, 22, 0));
        return board();
      });
      const quiet = { start: '22:00', end: '08:00' };
      expect(await loadTeamCardDueNotices(projectId, true, quiet, window.localStorage)).toEqual({ items: [], limited: false });
      expect(api.teamBoard).toHaveBeenCalledOnce();
      vi.setSystemTime(new Date(2026, 11, 6, 8, 0));
      expect((await loadTeamCardDueNotices(projectId, true, quiet, window.localStorage)).items[0]?.overdue).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('pins the board read to the original member and rejects a replaced or archived project', async () => {
    const api = studio();
    const quiet = { start: '00:00', end: '00:00' };
    api.teamBoard.mockImplementationOnce(async input => {
      if (input.expectedMemberId === memberId) throw Error('Team account changed.');
      return board();
    });
    const read = () => loadTeamCardDueNotices(projectId, true, quiet, null, now, scope);
    expect((await read()).items).toEqual([]);
    expect(api.teamConnections).not.toHaveBeenCalled();
    api.teamWorkspace.mockResolvedValueOnce({ member: { id: memberId }, projects: [{ id: projectId, archived: true }] });
    expect((await read()).items).toEqual([]);
    expect(api.teamBoard).toHaveBeenCalledOnce();
  });

  it('marks a truncated coordinator board as incomplete', async () => {
    studio({ ...board(), truncated: true });
    const page = await loadTeamCardDueNotices(projectId, true,
      { start: '00:00', end: '00:00' }, window.localStorage, now);
    expect(page.items).toHaveLength(1);
    expect(page.limited).toBe(true);
  });
});
