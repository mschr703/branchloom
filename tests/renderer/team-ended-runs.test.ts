import { expect, it } from 'vitest';
import type { TeamMemberRunEvent } from '../../src/main/team-workspace';
import { endedRuns } from '../../src/renderer/team-ended-runs';

type Board = Parameters<typeof endedRuns>[0];
const at = (minute: number) => new Date(Date.UTC(2026, 2, 1, 10, minute)).toISOString();
let sequence = 0;
const event = (kind: TeamMemberRunEvent['kind'], runId: string, minute: number, cardId = 'card', actorName = 'Nino') =>
  ({ sequence: ++sequence, projectId: 'project', cardId, cardTitle: 'Map', runId, actorId: actorName, actorName, kind, occurredAt: at(minute) }) as TeamMemberRunEvent;
const board = (recent: object[] = [], cards: object[] = [{ id: 'card' }]) => ({ cards, recentMemberRuns: recent }) as unknown as Board;
const report = (runId: string, state: string, minute: number, more: object = {}) =>
  ({ runId, cardId: 'card', actorId: 'Nino', actorName: 'Nino', state, updatedAt: at(minute), exitCode: state === 'failed' ? 1 : 0, ...more });

it('knows the last ended run of a card from the events, also beyond the five latest reports of the board', () => {
  const found = endedRuns(board(), [event('running', 'first', 1), event('succeeded', 'first', 2), event('running', 'second', 3), event('failed', 'second', 4)]);
  expect(found.get('card')).toEqual({ runId: 'second', actorId: 'Nino', actorName: 'Nino', state: 'failed', at: at(4) });
});

it('calls a run stopped only when somebody asked for it, and never by the name of whoever asked', () => {
  const asked = event('stop_requested', 'run', 2, 'card', 'Mara');
  expect(endedRuns(board(), [asked, event('failed', 'run', 3)]).get('card')).toMatchObject({ state: 'stopped', actorName: 'Nino' });
  expect(endedRuns(board(), [event('stop_requested', 'other', 2, 'other'), event('failed', 'run', 3)]).get('card')?.state).toBe('failed');
  expect(endedRuns(board(), [asked, event('succeeded', 'run', 3)]).get('card')?.state).toBe('succeeded');
  // The board itself reports the same end, but only the events know about the request.
  expect(endedRuns(board([report('run', 'failed', 3)]), [asked, event('failed', 'run', 3)]).get('card')?.state).toBe('stopped');
  expect(endedRuns(board([report('run', 'failed', 3)]), [asked]).get('card')?.state).toBe('stopped');
});

it('takes what a newer team server says about each card', () => {
  const lastMemberRun = report('old', 'failed', 1, { stopRequestedAt: at(0) });
  expect(endedRuns(board([], [{ id: 'card', lastMemberRun }]), []).get('card')).toMatchObject({ runId: 'old', state: 'stopped' });
  expect(endedRuns(board([report('new', 'succeeded', 5)], [{ id: 'card', lastMemberRun }]), []).get('card')).toMatchObject({ runId: 'new', state: 'succeeded' });
});

it('leaves a run alone that never started or that its owner only released', () => {
  expect(endedRuns(board(), [event('reserved', 'run', 1), event('expired', 'run', 2), event('cancelled', 'more', 3), event('owner_resolved', 'last', 4)]).size).toBe(0);
});
