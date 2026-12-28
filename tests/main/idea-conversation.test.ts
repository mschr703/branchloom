import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { discussIdea, listIdeas, saveIdea, validateIdeaReply } from '../../src/main/ideas';
import { StudioStore } from '../../src/main/store';
import { conversationFailure } from '../../src/renderer/conversation-failures';
import type { DraftTurn } from '../../src/shared/task-draft';
import { convertReviewedIdeaToCard } from './idea-conversion';

let root: string, store: StudioStore, projectId: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'branchloom-idea-talk-'));
  store = new StudioStore(join(root, 'studio.sqlite'));
  projectId = store.createProject({ name: 'Garden', path: root }).id;
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
});
afterEach(() => { store.close(); rmSync(root, { recursive: true, force: true }); });

const note = (title = 'Water') => saveIdea(store, { projectId, title, body: 'Every day', category: 'idea', turns: [] });
const saved = (id: string) => listIdeas(store, projectId).find(item => item.id === id)!;
const user = (text: string): DraftTurn => ({ role: 'user', text }), agent = (text: string): DraftTurn => ({ role: 'assistant', text });
const stamped = (turn: DraftTurn) => ({ ...turn, sentAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/) });
/** One question about a note, as it stands in the fields of the person. */
const ask = (ideaId: string | undefined, text: string, more: { earlier?: DraftTurn[]; reply?: object; meanwhile?: () => void; prompt?: (text: string) => void } = {}) =>
  discussIdea(store, { projectId, ...(ideaId && { ideaId }), title: 'Water the beds', body: 'Not saved yet', category: 'roadmap',
    turns: [...more.earlier ?? [], user(text)] }, async call => {
    more.prompt?.(call.stdin!); more.meanwhile?.();
    writeFileSync(call.outputPath, JSON.stringify(more.reply ?? { reply: 'Reply to ' + text, suggestedTitle: 'Better title', suggestedBody: 'Better text', suggestedCategory: 'backlog' }));
  });

it('keeps the talk with its note and leaves everything else of the note alone', async () => {
  const { id } = note(), other = note('Seeds');
  store.db.prepare('UPDATE ideas SET placement_draft_json = ? WHERE id = ?').run(JSON.stringify({ columnId: 'todo' }), id);
  const idea = saved(id);
  expect(idea.placementDraft).toEqual({ columnId: 'todo' });
  const first = await ask(idea.id, 'How often?');
  expect(first.turns).toEqual([stamped(user('How often?')), stamped(agent('Reply to How often?'))]);
  const second = await ask(idea.id, 'And in winter?', { earlier: first.turns, prompt: text => expect(text).not.toContain('sentAt') });
  expect(second.turns).toEqual([...first.turns!, stamped(user('And in winter?')), stamped(agent('Reply to And in winter?'))]);
  // Neither the text in the fields nor the proposal of the agent is saved. The revision stays, so nothing reviewed against it goes stale.
  expect(saved(idea.id)).toEqual({ ...idea, turns: second.turns });
  expect(saved(other.id)).toEqual(other);
});

it('keeps a long talk from its first question on, although the agent only reads the latest part', async () => {
  const idea = note();
  let turns: DraftTurn[] = [], read = '';
  for (let round = 1; round <= 9; round++)
    turns = (await ask(idea.id, `Question ${round}.`, { earlier: turns.slice(-10), prompt: text => { read = text; } })).turns!;
  expect(turns).toHaveLength(18);
  expect(turns[0]).toEqual(stamped(user('Question 1.')));
  expect(read).not.toContain('Question 1.');
  expect(saved(idea.id).turns).toEqual(turns);
  // The text of the note can still be saved with all of it.
  saveIdea(store, { projectId, id: idea.id, title: 'Water', body: 'Twice a day', category: 'idea', turns });
  expect(saved(idea.id)).toMatchObject({ body: 'Twice a day', turns });
});

it('stops growing at two hundred entries and drops the oldest', async () => {
  const idea = note(), long = Array.from({ length: 200 }, (_, index) => index % 2 ? agent('Reply ' + index) : user('Question ' + index));
  saveIdea(store, { projectId, id: idea.id, title: 'Water', body: '', category: 'idea', turns: long });
  const { turns } = await ask(idea.id, 'One more?');
  expect(turns).toEqual([...long.slice(2), stamped(user('One more?')), stamped(agent('Reply to One more?'))]);
  expect(() => saveIdea(store, { projectId, id: idea.id, title: 'Water', body: '', category: 'idea', turns: [...turns!, user('Too many')] })).toThrow('too long');
  // Every entry is still looked at on its own.
  expect(() => saveIdea(store, { projectId, id: idea.id, title: 'Water', body: '', category: 'idea', turns: [user('Fine'), { role: 'system', text: 'Not fine' } as never] })).toThrow();
});

it('writes nothing without an answer, without a note and for a note that became a card meanwhile', async () => {
  const idea = note();
  await expect(ask(idea.id, 'How often?', { reply: {} })).rejects.toThrow('Agent reply is required');
  expect(saved(idea.id)).toEqual(idea);
  expect((await ask(undefined, 'Any ideas?')).turns).toBeUndefined();
  expect(listIdeas(store, projectId)).toEqual([idea]);
  const column = store.snapshot(projectId).columns.find(item => !item.autoStart)!;
  const answer = await ask(idea.id, 'How often?', { meanwhile: () => { convertReviewedIdeaToCard(store, { projectId, ideaId: idea.id, columnId: column.id }); } });
  expect([answer.reply, answer.turns, saved(idea.id).turns]).toEqual(['Reply to How often?', undefined, []]);
  const gone = note('Seeds');
  const last = await ask(gone.id, 'Which ones?', { meanwhile: () => { store.db.prepare('DELETE FROM ideas WHERE id = ?').run(gone.id); } });
  expect([last.reply, last.turns]).toEqual(['Reply to Which ones?', undefined]);
});

it('does not ask an agent about a note of another project', async () => {
  const other = store.createProject({ name: 'Shop', path: mkdtempSync(join(root, 'shop-')) });
  const idea = saveIdea(store, { projectId: other.id, title: 'Shop', body: '', category: 'idea', turns: [] });
  let asked = false;
  await expect(ask(idea.id, 'How often?', { meanwhile: () => { asked = true; } })).rejects.toThrow('Idea not found in this project');
  expect(asked).toBe(false);
});

it.each([[{}, 'Agent reply is required'], [{ reply: null }, 'Agent reply is required'], [{ reply: '  ' }, 'Agent reply is required'],
  [{ reply: 'a'.repeat(3_001) }, 'Agent reply must be text up to 3000 characters']])('tells a missing answer from one that is too long', (reply, problem) => {
  expect(() => validateIdeaReply({ suggestedTitle: '', suggestedBody: '', suggestedCategory: null, ...reply })).toThrow(problem);
  expect(Object.keys(conversationFailure)).toContain(problem.replace('3000', '{0}'));
});

it('takes an answer without any proposal', () => {
  expect(validateIdeaReply({ reply: 'Twice.' })).toEqual({ reply: 'Twice.', suggestedTitle: '', suggestedBody: '', suggestedCategory: null, suggestedPlacement: null });
});
