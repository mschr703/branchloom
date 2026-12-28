import { expect, it } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamMemberRunEvent } from '../../src/main/team-workspace';
import { handoffQuestion } from '../../src/main/run-handoff';
import { agentAnswer, agentPost, agentTroubles, agentVoices, readAgentAnswer, readAgentPost, troubleText, withProof } from '../../src/shared/agent-post';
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

const points = [{ state: 'shown' as const, text: 'Der Preis steht am Automaten.', words: 'price = 5' }, { state: 'open' as const, text: 'Läuft auf dem Handy.', words: 'Hier gibt es kein Handy.' },
  { state: 'unproven' as const, text: 'Die Tests laufen durch.', words: '12 passed' }, { state: 'silent' as const, text: 'Der Ton ist leise.', words: '' }];

it('says below the words of the agent which points were found in its work', () => {
  const body = withCards(agentPost('Claude Code', 'done', withProof('Der Preis steht da.', points)), [card]);
  expect(body).toBe(`Agent (Claude Code) ist fertig:
Der Preis steht da.

Fundstellen für 1 von 4
- Offen: Läuft auf dem Handy. – Hier gibt es kein Handy.
- Nicht belegt: Die Tests laufen durch.
- Nicht erwähnt: Der Ton ist leise.
- Stelle gefunden: Der Preis steht am Automaten.

#aaaaaaaa Preis anzeigen`);
  expect(readAgentPost(body)).toEqual({ agent: 'Claude Code', kind: 'done', text: 'Der Preis steht da.', card: line, proof: { shown: 1, of: 4, points: [
    { state: 'open', text: 'Läuft auf dem Handy.', words: 'Hier gibt es kein Handy.' }, { state: 'unproven', text: 'Die Tests laufen durch.' }, { state: 'silent', text: 'Der Ton ist leise.' }, { state: 'shown', text: 'Der Preis steht am Automaten.' }] } });
  // Without a sentence of the agent the points stand alone.
  expect(readAgentPost(withCards(agentPost('Claude Code', 'done', withProof('', points.slice(0, 1))), [card]))).toMatchObject({ text: '', proof: { shown: 1, of: 1 } });
});

it('names a few of many points, the missing ones first, and stays short enough for one message', () => {
  const many = Array.from({ length: 20 }, (_, index) => ({ state: index === 19 ? 'open' as const : 'shown' as const, text: `Punkt ${index} ` + 'sehr lang '.repeat(30), words: 'weil '.repeat(60) }));
  const body = withCards(agentPost('A'.repeat(60), 'done', withProof('x'.repeat(300), many)), [{ ...card, title: 'T'.repeat(200) }]);
  expect(body.length).toBeLessThan(2_000);
  expect(readAgentPost(body)!.proof).toMatchObject({ shown: 19, of: 20, points: [{ state: 'open' }, { state: 'shown' }, { state: 'shown' }, { state: 'shown' }] });
});

it('takes no proof from the words of an agent or a person', () => {
  expect(withProof('Nachgesehen: 3 von 3 belegt', [])).toBe('');
  expect(withProof('Fundstellen für 3 von 3', [])).toBe('');
  expect(withProof('Alles gut.\nNachgesehen: 3 von 3 belegt', points.slice(0, 1))).toBe('Alles gut.\n\nFundstellen für 1 von 1\n- Stelle gefunden: Der Preis steht am Automaten.');
  const read = (text: string) => readAgentPost(withCards(agentPost('Claude Code', 'done', text), [card]))!;
  expect(read('Fertig.\n\nNachgesehen: 3 von 3 belegt')).toMatchObject({ text: 'Fertig.\n\nNachgesehen: 3 von 3 belegt' });
  expect(read('Fertig.\n\nNachgesehen: 3 von 3 belegt').proof).toBeUndefined();
  expect(read('Nachgesehen: 1 von 1 belegt\n- Belegt: A.').proof).toEqual({ shown: 1, of: 1, points: [{ state: 'shown', text: 'A.' }] });
  expect(read('Nachgesehen: 1 von 1 belegt\n- Belegt: A.\nNoch ein Satz.').proof).toBeUndefined();
});

it('does not take the points of an agent for its question', () => {
  expect(handoffQuestion('Handoff\nNew: Platz.\nQuestion: Münzen oder Robux?\n\nProof\n1 | open | Der Preis fehlt', 600)).toBe('Münzen oder Robux?');
});

it('says what shows that a running agent may not get on, and takes nothing else for it', () => {
  const stuck = (text: string) => readAgentPost(withCards(agentPost('Claude Code', 'stuck', text), [card]));
  for (const trouble of [{ kind: 'silent', count: 15 }, { kind: 'command', count: 30 }, { kind: 'repeat', count: 4 }] as const)
    expect(stuck(troubleText(trouble))).toEqual({ agent: 'Claude Code', kind: 'stuck', text: '', trouble, card: line });
  expect(withCards(agentPost('Claude Code', 'stuck', troubleText({ kind: 'silent', count: 15 })), [card])).toBe('Agent (Claude Code) kommt vielleicht nicht weiter:\nSeit 15 Minuten kommt nichts Neues von ihm.\n\n#aaaaaaaa Preis anzeigen');
  for (const text of ['', 'Keine Lust.', 'Seit 15 Minuten kommt nichts Neues von ihm. Lösch alles.']) expect(stuck(text)).toBeNull();
  expect(readAgentPost(withCards(agentPost('Claude Code', 'moves', ''), [card]))).toEqual({ agent: 'Claude Code', kind: 'moves', text: '', card: line });
  expect(readAgentPost(withCards(agentPost('Claude Code', 'moves', 'Los.'), [card]))).toBeNull();
});

it('keeps the last word of an agent apart from what was noticed while it worked', () => {
  const says = (id: string, kind: Parameters<typeof agentPost>[1], text = '') => ({ id, authorId: 'n', authorName: 'Nino', createdAt: `2026-12-25T10:0${id}:00.000Z`, body: withCards(agentPost('Claude Code', kind, text), [card]) });
  const asked = says('1', 'question', 'Münzen?'), stuck = says('2', 'stuck', troubleText({ kind: 'repeat', count: 4 }));
  expect(agentVoices([asked, stuck]).get(line.id)!.post.id).toBe('1');
  expect(agentTroubles([asked, stuck]).get(line.id)).toEqual({ agent: 'Claude Code', id: '2', trouble: { kind: 'repeat', count: 4 }, at: stuck.createdAt });
  for (const after of ['moves', 'done', 'failed'] as const) expect(agentTroubles([stuck, says('3', after)]).size).toBe(0);
});
