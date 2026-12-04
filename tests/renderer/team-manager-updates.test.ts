import { expect, it } from 'vitest';
import type { TeamMemberRunEvent } from '../../src/main/team-workspace';
import { teamManagerUpdates } from '../../src/renderer/team-manager-updates';

const projectId = 'project';
const at = (minute: number) => `2026-12-04T12:${String(minute).padStart(2, '0')}:00.000Z`;
const event = (sequence: number, kind: TeamMemberRunEvent['kind'], minute: number,
  runId = 'run'): TeamMemberRunEvent => ({ sequence, kind, occurredAt: at(minute),
  projectId, runId, cardId: 'card', cardTitle: 'Synthetic task', actorId: 'member', actorName: 'Ada' });

it('waits for the quarter-hour boundary and groups routine facts with one stable reconnect ID', () => {
  const events = [event(1, 'reserved', 1), event(2, 'dispatching', 2), event(3, 'running', 3)];
  expect(teamManagerUpdates(events, 'attentive', Date.parse(at(14)))).toEqual([]);
  const after = teamManagerUpdates(events, 'attentive', Date.parse(at(15)));
  expect(after).toMatchObject([{ kind: 'routine', text: 'Lauf als aktiv gemeldet',
    sources: [expect.objectContaining({ sequence: 1 }), expect.objectContaining({ sequence: 2 }),
      expect.objectContaining({ sequence: 3 })] }]);
  expect(teamManagerUpdates([...events], 'attentive', Date.parse(at(16)))[0]?.id).toBe(after[0]?.id);
  expect(teamManagerUpdates(events, 'balanced', Date.parse(at(15)))).toEqual([]);
});

it('shows completion or failure immediately and suppresses a redundant earlier routine update', () => {
  const events = [event(1, 'reserved', 1), event(2, 'running', 3), event(3, 'failed', 8)];
  expect(teamManagerUpdates(events, 'attentive', Date.parse(at(8)))).toMatchObject([
    { kind: 'attention', text: 'Fehler gemeldet', sources: [expect.objectContaining({ sequence: 3 })] },
  ]);
  expect(teamManagerUpdates(events, 'attentive', Date.parse(at(15)))).toHaveLength(1);
  expect(teamManagerUpdates(events, 'quiet', Date.parse(at(8)))).toHaveLength(1);
  expect(teamManagerUpdates([event(4, 'succeeded', 8)], 'quiet', Date.parse(at(8)))).toEqual([]);
});

it('excludes stale and future events instead of inventing current progress', () => {
  const now = Date.parse(at(15));
  const events = [event(1, 'failed', 8), { ...event(2, 'running', 3), occurredAt: '2026-12-02T12:03:00.000Z' },
    { ...event(3, 'succeeded', 8), occurredAt: '2026-12-04T12:16:00.000Z' },
    { ...event(4, 'failed', 8), occurredAt: 'not-a-date' }];
  expect(teamManagerUpdates(events, 'attentive', now).map((update) => update.sources[0]?.sequence))
    .toEqual([1]);
});
