import { randomUUID } from 'node:crypto';
import { describe, expect, it, onTestFinished } from 'vitest';
import { createCardCriterion } from '../../src/main/card-acceptance';
import { cardTextHash } from '../../src/main/card-messages';
import { markedBlocks, reviewTask, taskPart } from '../../src/main/design-review-material';
import { recordSessionStartPackage } from '../../src/main/session-evidence';
import { cardStartParts, composeStart } from '../../src/main/start-package';
import type { SessionState } from '../../src/shared/types';
import { START_TEXT_LIMIT, type StartPartId } from '../../src/shared/start-package';
import { finishedCard } from './finished-card';

type Delivery = 'started' | 'submitted' | 'prepared' | 'uncertain';

function written() {
  const card = finishedCard({ title: 'Show harvest day', description: 'Do not change the tests.' });
  onTestFinished(() => card.remove());
  let minute = 0;
  const at = () => new Date(Date.UTC(2026, 11, 25, 1, minute++)).toISOString();
  const run = (parts: StartPartId[], state: SessionState = 'exited', id = card.cardId) => {
    const session = card.store.createSession({ cardId: id, agentId: card.agentId });
    card.store.db.prepare('UPDATE sessions SET started_at = ?, state = ? WHERE id = ?').run(at(), state, session.id);
    recordSessionStartPackage(card.store, session.id, { characters: 1, parts: parts.map(part => ({ id: part, characters: 1 })), left: [] });
    return session.id;
  };
  const say = (body: string, { delivery = 'started', state, id = card.cardId }: { delivery?: Delivery; state?: SessionState; id?: string } = {}) => {
    const session = delivery === 'prepared' ? null : run(['own-task'], state, id), { title, description } = card.store.card(id);
    card.store.db.prepare(`INSERT INTO card_conversation_turns (id, project_id, card_id, session_id, body, delivery, created_at, task_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(randomUUID(), card.projectId, id, session, body, delivery, at(), cardTextHash(title, description));
  };
  /** What a reviewer reads about the task, without the random words around a block. */
  const read = () => taskPart(markedBlocks(), reviewTask(card.store, card.cardId)).task.replace(/ [0-9a-f]{12}>/g, '>');
  const start = (request: Partial<Parameters<typeof cardStartParts>[1]> = {}) =>
    composeStart(cardStartParts(card.store, { cardId: card.cardId, checkout: { path: card.repo, ownFolder: false }, ...request }));
  return { card, run, say, read, start };
}
const rework = [{ about: 'missing' as const, command: null, reason: 'Synthetic.', points: [{ place: null, text: 'Add a test.' }] }];

describe('what the person wrote on a card later', () => {
  it('reaches the reviewers as part of the task, in their words and order', () => {
    const { say, read } = written();
    expect(read()).toBe('<task>\nShow harvest day\n\nDo not change the tests.\n</task>');
    say('Yes, adapt the test.\nOnly the one for the beds.');
    say('Make the line green', { delivery: 'submitted' });
    expect(read()).toBe(`<task>
Show harvest day

Do not change the tests.
</task>

The user wrote these messages to the agent on this card later, oldest first. They belong to the task and count before it where they differ:
<messages>
- Yes, adapt the test.
  Only the one for the beds.
- Make the line green
</messages>`);
  });

  it('leaves out what was not sent, what the card already says and what belongs to another card', () => {
    const { card, say, read } = written();
    say('Perhaps never delivered', { delivery: 'uncertain' });
    say('Stands in the description', { delivery: 'prepared' });
    say('Do not change  the tests.');
    say('For another bed', { id: card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Water the beds' }).id });
    expect(read()).not.toContain('<messages>');
  });

  it('says when a message is older than the task text or its run was stopped', () => {
    const { card, say, read } = written();
    say('Remove all beds', { state: 'stopped' });
    say('Make the line green');
    expect(read()).toContain('- (its run was stopped) Remove all beds\n- Make the line green\n');
    // Neither a criterion nor the plan is another task text.
    createCardCriterion(card.store, { cardId: card.cardId, text: 'Works without a harvest day.' });
    card.store.updateCard({ id: card.cardId, nextStep: 'Look at it on a phone.' });
    expect(read()).not.toContain('(older');
    card.store.updateCard({ id: card.cardId, description: 'The line is blue.' });
    say('A little thicker');
    expect(read()).toContain('An older one was sent before the task text was last edited or the work began anew. There the task counts:');
    expect(read()).toContain('- (older, its run was stopped) Remove all beds\n- (older) Make the line green\n- A little thicker\n');
    card.store.updateCard({ id: card.cardId, description: 'Do not change the tests.' });
    expect(read()).toContain('\n- Make the line green\n- (older) A little thicker\n');
  });

  it('is older once the work began anew without it, but not after a check, a correction or a workflow step', () => {
    const { run, say, read } = written();
    run(['title', 'description']);
    say('Make the line green');
    for (const part of ['rework', 'review', 'stage', 'handoff', 'conversation'] as const) run(['title', part]);
    expect(read()).toContain('\n- Make the line green\n');
    run(['title', 'description']);
    expect(read()).toContain('\n- (older) Make the line green\n');
  });

  it('keeps the newest messages whole when there are too many', () => {
    const { say, read } = written();
    for (const letter of 'abcde') say(letter.repeat(3_000));
    expect(read()).toContain(`(3 earlier messages are not listed here.)\n- ${'d'.repeat(3_000)}\n- ${'e'.repeat(3_000)}\n</messages>`);
    expect(read()).not.toContain('ccc');
  });

  it('never goes to a reviewer with a key in it', () => {
    const { say, read } = written();
    say('Use ghp_' + 'a'.repeat(25));
    expect(read).toThrow('Kartengespräch');
  });
});

describe('a run that goes on with the work', () => {
  it.each([['a correction', { rework }], ['a review of the commits', { review: { stage: 'Review', targetHead: 'a', sourceHead: 'b', diff: '+line' } }],
    ['a workflow step', { stage: { name: 'Testing', number: 2, total: 2 } }]])('tells %s the messages', (_, request) => {
    const { say, start } = written();
    expect(start(request).parts.map(part => part.id)).not.toContain('conversation');
    say('Yes, adapt the test.');
    const { text, parts } = start(request);
    expect(text).toContain('Do not change the tests.\n\nThe user wrote these messages to the agent on this card later, oldest first. They belong to the task and count before it where they differ:\n- Yes, adapt the test.\n\n');
    expect(parts.find(part => part.id === 'conversation')).toMatchObject({ count: 1 });
  });

  it('leaves a new start of the card without them', () => {
    const { say, start } = written();
    say('Yes, adapt the test.');
    expect(start().text).not.toContain('adapt the test');
    expect(start({ ownTask: 'Go on', earlier: ['Make the line green'] }).text).not.toContain('adapt the test');
  });

  it('gives up earlier messages before a start fails for want of room, and never the newest', () => {
    const { say, start } = written();
    for (const letter of 'abc') say(letter.repeat(2_000));
    // The evidence of a review has room of its own. The instruction of a step shares it with the messages.
    const stage = { name: 'Testing', number: 2, total: 2, instruction: '+'.repeat(START_TEXT_LIMIT - 4_500) };
    const { text, surplus, left } = start({ stage });
    expect(surplus).toBe(0);
    expect(text).toContain(`(2 earlier messages are not listed here.)\n- ${'c'.repeat(2_000)}\n`);
    expect(left).toEqual([{ id: 'conversation', reason: 'size', count: 2 }]);
  });
});
