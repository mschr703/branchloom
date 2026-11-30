import { expect, it } from 'vitest';
import { checkedBoard } from '../../src/main/team-remote-client';

const uuid = (end: string) => `00000000-0000-4000-8000-${end}`;
const columnId = uuid('000000000001');
const cardId = uuid('000000000002');
const run = { runId: uuid('000000000003'), actorId: uuid('000000000004'), actorName: 'Ada',
  state: 'running', updatedAt: '2026-11-29T10:30:00.000Z', stopRequestedAt: null };
const board = { projectName: 'Synthetic project', observedAt: '2026-11-29T10:30:01.000Z',
  queueState: 'off', projectPauseState: 'active', truncated: false, columns: [{ id: columnId, name: 'To Do', startsAgent: false }],
  cards: [{ id: cardId, columnId, title: 'Build sign-in', priority: 'none', runningSince: null,
    revision: 0, assigneeMemberId: null, memberRun: run }] };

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
