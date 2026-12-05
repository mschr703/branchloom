import { expect, it } from 'vitest';
import type { TeamCalendarEvent, TeamCalendarSnapshot } from '../../src/shared/team-calendar';
import { teamManagerCalendarOutlook } from '../../src/renderer/team-manager-calendar';

const now = new Date('2026-12-05T12:00:00.000Z');
const event = (id: string, startsAt: string, extras: Partial<TeamCalendarEvent> = {}): TeamCalendarEvent => ({
  id, projectId: 'project', kind: 'meeting', title: `Synthetic ${id}`, startsAt,
  endsAt: new Date(Date.parse(startsAt) + 60 * 60_000).toISOString(), timeZone: 'Europe/Berlin',
  agenda: '', participantIds: [], cardId: null, revision: 1, cancelledAt: null,
  createdBy: 'owner', createdAt: now.toISOString(), updatedAt: now.toISOString(), ...extras,
});
const snapshot = (events: TeamCalendarEvent[], truncated = false): TeamCalendarSnapshot => ({
  projectId: 'project', observedAt: now.toISOString(), events, truncated,
});

it('shows only actual current team events within the selected attention horizon', () => {
  const events = [event('four-days', '2026-12-09T12:00:00.000Z'),
    event('tomorrow', '2026-12-06T12:00:00.000Z'),
    event('ongoing', '2026-12-05T11:30:00.000Z'),
    event('past', '2026-12-04T11:00:00.000Z'),
    event('cancelled', '2026-12-06T10:00:00.000Z', { cancelledAt: now.toISOString() }),
    event('other-project', '2026-12-06T11:00:00.000Z', { projectId: 'another' })];
  expect(teamManagerCalendarOutlook(snapshot(events), 'quiet', now).events.map((item) => item.id))
    .toEqual(['ongoing', 'tomorrow']);
  expect(teamManagerCalendarOutlook(snapshot(events), 'balanced', now).events.map((item) => item.id))
    .toEqual(['ongoing', 'tomorrow', 'four-days']);
  expect(teamManagerCalendarOutlook(snapshot(events), 'attentive', now).horizonDays).toBe(14);
});

it('bounds the visible list and preserves the incomplete-calendar signal', () => {
  const events = Array.from({ length: 8 }, (_, index) => event(String(index),
    new Date(now.getTime() + (index + 1) * 60_000).toISOString()));
  const result = teamManagerCalendarOutlook(snapshot(events, true), 'quiet', now);
  expect(result.events).toHaveLength(5);
  expect(result.remaining).toBe(3);
  expect(result.truncated).toBe(true);
});
