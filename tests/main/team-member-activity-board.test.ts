import { expect, it } from 'vitest';
import { checkedBoard, checkedMemberRunEvents } from '../../src/main/team-remote-client';

const uuid = (end: string) => `00000000-0000-4000-8000-${end}`;
const columnId = uuid('000000000001');
const cardId = uuid('000000000002');
const run = { runId: uuid('000000000003'), actorId: uuid('000000000004'), actorName: 'Ada',
  state: 'running', updatedAt: '2026-11-29T10:30:00.000Z', stopRequestedAt: null };
const board = { projectName: 'Synthetic project', observedAt: '2026-11-29T10:30:01.000Z',
  queueState: 'off', projectPauseState: 'active', truncated: false, recentMemberRuns: [],
  columns: [{ id: columnId, name: 'To Do', startsAgent: false }],
  cards: [{ id: cardId, columnId, title: 'Build sign-in', priority: 'none', runningSince: null,
    planningArea: null, nextStep: null, plannedDueDate: null, revision: 0, assigneeMemberId: null, memberRun: run }] };

it('keeps authenticated run identity and last report time in the parsed board', () => {
  expect(checkedBoard(board).cards[0]?.memberRun).toEqual(run);
});

it('requires a valid host pause state before enabling remote starts', () => {
  expect(checkedBoard({ ...board, projectPauseState: 'requested' }).projectPauseState).toBe('requested');
  expect(() => checkedBoard({ ...board, projectPauseState: undefined })).toThrow('auf beiden Geräten auf dieselbe aktuelle Version');
  expect(() => checkedBoard({ ...board, projectPauseState: 'unknown' })).toThrow('invalid team board');
});

it('rejects missing or invalid member identity and report timestamps at the client boundary', () => {
  for (const memberRun of [
    { ...run, actorId: undefined }, { ...run, actorId: 'Ada' },
    { ...run, runId: 'not-a-run' }, { ...run, updatedAt: 'yesterday' },
    { ...run, stopRequestedAt: 'yesterday' },
  ]) {
    expect(() => checkedBoard({ ...board, cards: [{ ...board.cards[0], memberRun }] }))
      .toThrow('invalid team board');
  }
});

it('accepts a bounded completed report for a visible card and rejects malformed reports', () => {
  const completed = { runId: uuid('000000000005'), cardId, actorId: run.actorId,
    actorName: 'Ada', state: 'succeeded', updatedAt: '2026-11-29T10:31:00.000Z', exitCode: 0 };
  expect(checkedBoard({ ...board, recentMemberRuns: [completed] }).recentMemberRuns).toEqual([completed]);
  for (const invalid of [{ ...completed, cardId: uuid('000000000006') },
    { ...completed, updatedAt: 'invalid' }, { ...completed, exitCode: 'zero' },
    { ...completed, actorName: '' }, { ...completed, state: 'running' }]) {
    expect(() => checkedBoard({ ...board, recentMemberRuns: [invalid] })).toThrow('invalid team board');
  }
  expect(() => checkedBoard({ ...board, recentMemberRuns: Array(6).fill(completed) }))
    .toThrow('invalid team board');
});

it('reads how the last run of a card ended and tolerates a team server that does not say it', () => {
  const last = { runId: uuid('000000000005'), actorId: run.actorId, actorName: 'Ada', state: 'failed', updatedAt: '2026-11-29T10:31:00.000Z', exitCode: 1, stopRequestedAt: '2026-11-29T10:30:30.000Z' };
  const read = (lastMemberRun: unknown) => checkedBoard({ ...board, cards: [{ ...board.cards[0], memberRun: null, lastMemberRun }] }).cards[0]!;
  expect(read(last).lastMemberRun).toEqual(last);
  expect(read(undefined)).not.toHaveProperty('lastMemberRun');
  expect(checkedBoard({ ...board, recentMemberRuns: [{ ...last, cardId }] }).recentMemberRuns).toEqual([{ ...last, cardId }]);
  for (const invalid of [{ ...last, actorId: 'Ada' }, { ...last, state: 'running' }, { ...last, stopRequestedAt: 'yesterday' }]) expect(() => read(invalid)).toThrow('invalid team board');
});

it('validates ordered, source-linked member transitions at the client boundary', () => {
  const event = { sequence: 3, projectId: uuid('000000000010'), cardId, cardTitle: 'Build sign-in',
    runId: run.runId, actorId: run.actorId, actorName: 'Ada',
    kind: 'running', occurredAt: '2026-11-29T10:30:00.000Z' };
  expect(checkedMemberRunEvents({ events: [event], hasMore: false }, 2, event.projectId).events).toEqual([event]);
  for (const invalid of [{ ...event, sequence: 2 }, { ...event, actorId: 'unknown' },
    { ...event, projectId: uuid('000000000011') },
    { ...event, kind: 'thinking' }, { ...event, occurredAt: 'invalid' }]) {
    expect(() => checkedMemberRunEvents({ events: [invalid], hasMore: false }, 2, event.projectId))
      .toThrow('invalid member events');
  }
  expect(() => checkedMemberRunEvents({ events: [event, event], hasMore: false }, 2, event.projectId))
    .toThrow('invalid member events');
  expect(() => checkedMemberRunEvents({ events: Array(101).fill(event), hasMore: true }, 2, event.projectId))
    .toThrow('invalid member events');
});
