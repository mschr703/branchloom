import { expect, it } from 'vitest';
import { designProjectPlan, planningCallCount, planningRows, type PlannerRunner } from '../../src/main/project-planning-model';
import { claudeFailures } from '../../src/shared/claude-failures';
import { planningCallLimit, planningPortions, type PlanningCard } from '../../src/shared/project-planning';

type Item = { n: number; title: string; topic?: string; after?: number[] };
const items = (prompt: string): Item[] => JSON.parse(prompt.split('\n').find(line => line.startsWith('{"goal"'))!).items;
const cards = (count: number, change: (card: PlanningCard, index: number) => void = () => {}) => Array.from({ length: count }, (_, i) => {
  const card: PlanningCard = { id: 'id' + (i + 1), title: 'Station ' + String(i + 1).padStart(3, '0'), column: 'To Do', columnId: 'todo', priority: 'none', after: [] };
  change(card, i);
  return card;
});
const reply = (rows: Item[], more: Record<string, unknown> = {}) => {
  const all = rows.map(row => row.n);
  return { groups: [{ name: rows[0]!.topic ? 'Gesamt' : 'Teil ' + all[0], reason: 'Test', priority: 'high', role: 'code', reviewer: 'none', items: all }],
    links: [], duplicates: [], triage: { task: all, concept: [], reference: [], mixed: [], unclear: [], now: all.slice(0, 8) }, ...more };
};
/** Every call is counted. A thrown error stands for a timeout or a broken answer of the CLI. */
async function plan(source: PlanningCard[], answer: (rows: Item[], call: number, prompt: string) => unknown, signal = new AbortController().signal) {
  const prompts: string[] = [], covered: number[] = [], sorted: number[] = [];
  const run: PlannerRunner = async (_agent, _signal, _schema, prompt, parse) => {
    prompts.push(prompt);
    return parse(answer(items(prompt), prompts.length, prompt));
  };
  const result = await designProjectPlan({ cards: source, rows: planningRows(source), goal: '', signal, agent: {} as never, run,
    before: async () => {}, progress: (count, portions) => { covered.push(count); sorted.push(portions); } }).catch((error: Error) => error);
  return { result, prompts, covered, sorted };
}
const done = (result: Awaited<ReturnType<typeof plan>>['result']) => { if (result instanceof Error) throw result; return result; };

it('keeps one card with a protected title out of the hand-over and still orders the other 274', async () => {
  const key = 'sk-proj-' + 'a1B2'.repeat(12);
  const source = cards(275, (card, i) => {
    if (i === 40) card.title = 'Zugang ' + key;
    if (i === 41) card.title = '[Sensitive title hidden]';
    if (i === 42) card.after = ['id41'];
  });
  const { result, prompts } = await plan(source, rows => reply(rows));
  expect(prompts.join()).not.toContain(key);
  const sent = new Set(prompts.flatMap(prompt => items(prompt).filter(item => !item.topic).map(item => item.n)));
  expect(sent.size).toBe(273);
  // The number of a card that stays here is not offered as a prerequisite either.
  expect(prompts.flatMap(items).find(item => item.n === 43)!.after).toEqual([]);
  const { suggestions, unclassified } = done(result);
  expect(suggestions).toHaveLength(275);
  expect(unclassified.sort()).toEqual(['id41', 'id42']);
  expect(suggestions.find(row => row.id === 'id41')).toMatchObject({ kind: 'unclear', timing: 'later', priority: 'none', reason: '' });
  expect(suggestions.find(row => row.id === 'id43')).toMatchObject({ kind: 'task', after: [] });
});

it('does not call two protected titles duplicates of each other', async () => {
  const { result } = await plan(cards(4, (card, i) => { if (i < 2) card.title = '[Sensitive title hidden]'; else card.title = 'Steg'; }), rows => reply(rows));
  expect(done(result).suggestions.map(row => [row.id, row.duplicateOf]).sort()).toEqual([['id1', null], ['id2', null], ['id3', null], ['id4', 'id3']]);
});

it('keeps an odd column name back without giving up on its cards', async () => {
  const { result, prompts } = await plan(cards(2, (card, i) => { if (!i) card.column = 'C:\\Users\\synthetic\\list'; }), rows => reply(rows));
  expect(prompts.join()).not.toContain('synthetic');
  expect(done(result).unclassified).toEqual([]);
});

it('refuses a plan if every title is protected', () => {
  expect(() => planningRows(cards(2, card => { card.title = '[Sensitive title hidden]'; }))).toThrow();
});

it('only names prerequisites that belong to the same portion', async () => {
  const source = cards(100, (card, i) => { if (i === 0) card.after = ['id2', 'id100']; });
  const { prompts } = await plan(source, rows => reply(rows));
  expect(items(prompts[0]!).find(item => item.n === 1)!.after).toEqual([2]);
});

it('asks no second time when Claude Code itself says why it cannot answer', async () => {
  const { result, prompts } = await plan(cards(100), () => { throw new Error(claudeFailures.limit); });
  expect(result).toEqual(new Error(claudeFailures.limit));
  expect(prompts).toHaveLength(1);
});

it('repeats one broken call with the reason and stays within the announced maximum', async () => {
  const source = cards(275);
  const { result, prompts, covered, sorted } = await plan(source, (rows, call) => call === 2 ? reply(rows, { duplicates: [{ item: rows[0]!.n, after: 999 }] }) : reply(rows));
  expect(done(result).unclassified).toEqual([]);
  expect(prompts[2]).toContain('999');
  expect(items(prompts[2]!)).toEqual(items(prompts[1]!));
  const portions = planningPortions(source).length;
  expect(prompts).toHaveLength(planningCallCount(portions) + 1);
  expect(prompts.length).toBe(planningCallLimit(portions));
  expect(covered).toEqual([80, 80, 160, 240, 275, 275]);
  // A failed call is no finished portion.
  expect(sorted).toEqual([1, 1, 2, 3, 4, 4]);
});

it('keeps the finished portions when one of them fails twice and names the cards without a proposal', async () => {
  const { result, prompts } = await plan(cards(275), (rows, call) => { if (call === 2 || call === 3) throw Error('timeout'); return reply(rows); });
  const { suggestions, unclassified } = done(result);
  expect(suggestions).toHaveLength(275);
  expect(unclassified).toHaveLength(80);
  expect(suggestions.filter(row => row.kind === 'task')).toHaveLength(195);
  expect(prompts.length).toBeLessThanOrEqual(planningCallLimit(4));
});

it('keeps types and topics if only the final comparison fails, without a common first selection', async () => {
  const { result, prompts } = await plan(cards(100), rows => { if (rows[0]!.topic) throw Error('timeout'); return reply(rows); });
  const { suggestions } = done(result);
  expect(prompts).toHaveLength(4);
  expect(suggestions.every(row => row.kind === 'task' && row.phase.startsWith('Teil'))).toBe(true);
  expect(suggestions.some(row => row.timing === 'now')).toBe(false);
});

it('stops early if the agent does not work at all', async () => {
  const { result, prompts } = await plan(cards(275), () => { throw Error('signed out'); });
  expect(result).toMatchObject({ message: 'signed out' });
  expect(prompts).toHaveLength(2);
});

it('never repeats a call after the person stopped', async () => {
  const controller = new AbortController();
  const { result, prompts } = await plan(cards(100), () => { controller.abort(); throw Error('cancelled'); }, controller.signal);
  expect(result).toBeInstanceOf(Error);
  expect(prompts).toHaveLength(1);
});

it('gives a thorough profile more time than a chat answer', async () => {
  let limit: number | undefined;
  await designProjectPlan({ cards: cards(1), rows: planningRows(cards(1)), goal: '', signal: new AbortController().signal, agent: {} as never,
    run: async (_agent, _signal, _schema, prompt, parse, _usage, _started, _effort, timeout) => { limit = timeout; return parse(reply(items(prompt))); },
    before: async () => {}, progress: () => {} });
  expect(limit).toBeGreaterThanOrEqual(4 * 60_000);
});
