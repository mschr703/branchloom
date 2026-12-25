import { expect, it } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamMemberRunEvent } from '../../src/main/team-workspace';
import { handoffQuestion } from '../../src/main/run-handoff';
import { agentAnswer, agentPost, agentVoices, readAgentAnswer, readAgentPost } from '../../src/shared/agent-post';
import { withCards } from '../../src/shared/manager-post';
import { lastEndedRun, withOlderRuns } from '../../src/shared/older-member-runs';

const card = { id: 'aaaaaaaa-1111', title: 'Preis anzeigen' }, line = { id: 'aaaaaaaa', title: 'Preis anzeigen' };

it.each([
  ['done', 'Der Preis steht da.', 'Agent (Claude Code) ist fertig:\nDer Preis steht da.\n\n#aaaaaaaa Preis anzeigen'],
  ['failed', '', 'Agent (Claude Code) hat abgebrochen.\n\n#aaaaaaaa Preis anzeigen'],
  ['question', 'Münzen oder Robux?', 'Agent (Claude Code) hat eine Frage:\nMünzen oder Robux?\n\n#aaaaaaaa Preis anzeigen'],
] as const)('says as a plain message how a run ended: %s', (kind, text, body) => {
  expect(withCards(agentPost('Claude (Code)', kind, text), [card])).toBe(body);
  expect(readAgentPost(body)).toEqual({ agent: 'Claude Code', kind, text, card: line });
});

it('takes nothing for an agent that does not name exactly one card', () => {
  expect(readAgentPost(agentPost('Claude Code', 'done', 'Fertig.'))).toBeNull();
  expect(readAgentPost(withCards(agentPost('Claude Code', 'done', 'Fertig.'), [card, { ...card, id: 'bbbbbbbb-1' }]))).toBeNull();
  expect(readAgentPost(withCards('Agent (Claude Code) ist fertigbar.', [card]))).toBeNull();
  expect(readAgentAnswer(agentAnswer('In Münzen.'))).toBeNull();
  expect(readAgentAnswer(withCards(agentAnswer(''), [card]))).toBeNull();
});

it('knows the last word of every agent and the first answer to it', () => {
  let count = 0;
  const say = (authorId: string, body: string) => ({ id: `m${++count}`, authorId, authorName: authorId.toUpperCase(), body, createdAt: `2026-12-24T10:00:0${count}.000Z` });
  const asks = say('nino', withCards(agentPost('Claude Code', 'question', 'Münzen oder Robux?'), [card])), early = say('mara', withCards(agentAnswer('Münzen.'), [card])), late = say('nino', withCards(agentAnswer('Robux.'), [card]));
  expect(agentVoices([early, asks]).get('aaaaaaaa')).toMatchObject({ post: { id: asks.id, by: 'NINO', byId: 'nino', kind: 'question' } });
  expect(agentVoices([early, asks]).get('aaaaaaaa')!.answer).toBeUndefined();
  expect(agentVoices([asks, early, late]).get('aaaaaaaa')!.answer).toEqual({ id: early.id, text: 'Münzen.', by: 'MARA', byId: 'mara' });
  const done = say('nino', withCards(agentPost('Claude Code', 'done', 'Fertig.'), [card]));
  expect(agentVoices([asks, early, done]).get('aaaaaaaa')).toEqual({ post: expect.objectContaining({ kind: 'done' }) });
});

it('finds the question at the end of a handoff and nothing else', () => {
  const handoff = (end: string) => `Fertig.\n\nHandoff\nNew: Platz ist da.\nOpen: Der Preis fehlt.\n${end}`;
  expect(handoffQuestion(handoff('Question: Münzen oder Robux?'), 600)).toBe('Münzen oder Robux?');
  expect(handoffQuestion(handoff('**Question:** Welche Währung?\n- Münzen\n- Robux'), 600)).toBe('Welche Währung?\n- Münzen\n- Robux');
  expect(handoffQuestion(handoff('Question:'), 600)).toBeNull();
  expect(handoffQuestion('Question: ohne Übergabe?', 600)).toBeNull();
  expect(handoffQuestion(handoff(''), 600)).toBeNull();
  expect(handoffQuestion(null, 600)).toBeNull();
  expect(handoffQuestion(handoff(`Question: ${'Was? '.repeat(200)}`), 60)!.length).toBeLessThanOrEqual(60);
});

it('still knows a finished card after five other runs', async () => {
  const run = (id: string) => ({ runId: id, cardId: `card-${id}`, actorId: 'nino', actorName: 'Nino', state: 'succeeded' as const, updatedAt: '2026-12-24T10:00:00.000Z', exitCode: 0 });
  const event = (kind: string, runId: string) => ({ sequence: 1, projectId: 'p', cardId: `card-${runId}`, cardTitle: 'x', runId, actorId: 'nino', actorName: 'Nino', kind, occurredAt: '2026-12-24T09:00:00.000Z' }) as TeamMemberRunEvent;
  const board = (ids: string[]) => ({ recentMemberRuns: ids.map(run) }) as Pick<CollaborativeTeamBoard, 'recentMemberRuns'>, full = board(['1', '2', '3', '4', '5']);
  const events = async () => ({ events: [event('running', '0'), event('failed', '0'), event('cancelled', '9'), event('succeeded', '1')] });
  expect((await withOlderRuns(full, events)).recentMemberRuns.map(item => [item.cardId, item.state])).toEqual([...['1', '2', '3', '4', '5'].map(id => [`card-${id}`, 'succeeded']), ['card-0', 'failed']]);
  // Fewer runs are all there are, and without the events the board stays as it is.
  const few = board(['1']);
  expect(await withOlderRuns(few, () => { throw Error('not needed'); })).toBe(few);
  expect(await withOlderRuns(full, () => Promise.reject(Error('offline')))).toBe(full);
  // The board of an older server does not say that somebody asked a run to stop. A newer one says everything at the card.
  const failed = { ...few, recentMemberRuns: [{ ...few.recentMemberRuns[0]!, state: 'failed' as const }] };
  const asked = async () => ({ events: [event('failed', '1'), event('stop_requested', '1')] });
  expect(lastEndedRun(await withOlderRuns(failed, asked), { id: 'card-1' })).toMatchObject({ runId: '1', stopped: true });
  expect(lastEndedRun(await withOlderRuns(failed, events), { id: 'card-1' })).toMatchObject({ runId: '1', stopped: false });
  const said = { ...failed, cards: [{ id: 'card-1', lastMemberRun: failed.recentMemberRuns[0]! }] };
  expect(await withOlderRuns(said, () => { throw Error('not needed'); })).toBe(said);
});
