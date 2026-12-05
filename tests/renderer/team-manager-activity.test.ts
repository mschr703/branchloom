import { expect, it } from 'vitest';
import type { TeamMemberRunEvent } from '../../src/main/team-workspace';
import { recentMemberRunCounts, visibleTeamManagerActivity } from '../../src/renderer/team-manager-activity';

const now = Date.parse('2026-12-04T20:00:00.000Z');
const event = (sequence: number, kind: TeamMemberRunEvent['kind'], runId: string): TeamMemberRunEvent => ({
  sequence, kind, runId, projectId: 'project', cardId: 'card', cardTitle: 'Synthetic card',
  actorId: 'member', actorName: 'Colleague', occurredAt: '2026-12-04T19:00:00.000Z',
});

it('shows only the latest confirmed transition per run at the selected attention level', () => {
  const events = [event(1, 'reserved', 'one'), event(2, 'running', 'one'),
    event(3, 'failed', 'two'), event(4, 'owner_resolved', 'two'), event(5, 'succeeded', 'three')];
  expect(visibleTeamManagerActivity(events, 'attentive', now).map((item) => item.sequence)).toEqual([5, 4, 2]);
  expect(visibleTeamManagerActivity(events, 'balanced', now).map((item) => item.sequence)).toEqual([5, 4, 2]);
  expect(visibleTeamManagerActivity(events, 'quiet', now).map((item) => item.sequence)).toEqual([4]);
});

it('does not present old, future, or invalid timestamps as current activity', () => {
  const events = [event(1, 'failed', 'one'),
    { ...event(2, 'failed', 'two'), occurredAt: '2026-12-02T18:00:00.000Z' },
    { ...event(3, 'failed', 'three'), occurredAt: 'not-a-date' },
    { ...event(4, 'failed', 'four'), occurredAt: '2026-12-04T21:02:00.000Z' }];
  expect(visibleTeamManagerActivity(events, 'quiet', now).map((item) => item.sequence)).toEqual([1]);
});

it('counts only the latest recent transition per run and attributes owner actions to the worker', () => {
  const events = [event(1, 'reserved', 'one'), event(2, 'running', 'one'),
    { ...event(3, 'succeeded', 'two'), actorId: 'other', actorName: 'Ada' },
    event(4, 'failed', 'three'),
    { ...event(5, 'stop_requested', 'three'), actorId: 'owner', actorName: 'Owner' },
    { ...event(6, 'owner_resolved', 'three'), actorId: 'owner', actorName: 'Owner' },
    { ...event(7, 'failed', 'old'), occurredAt: '2026-12-01T10:00:00.000Z' }];
  expect(recentMemberRunCounts(events, now)).toEqual({ unattributed: 0, members: [
    { actorId: 'other', actorName: 'Ada', runningReported: 0, succeeded: 1, failed: 0, other: 0 },
    { actorId: 'member', actorName: 'Colleague', runningReported: 1, succeeded: 0, failed: 0, other: 1 },
  ] });
});

it('does not assign a truncated owner-only event to a member or count stale states', () => {
  const events = [
    { ...event(1, 'owner_resolved', 'unattributed'), actorId: 'owner', actorName: 'Owner' },
    { ...event(2, 'running', 'future'), occurredAt: '2026-12-04T22:00:00.000Z' },
    { ...event(3, 'running', 'invalid'), occurredAt: 'invalid' },
  ];
  expect(recentMemberRunCounts(events, now)).toEqual({ members: [], unattributed: 1 });
});
