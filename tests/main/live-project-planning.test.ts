import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { resolveExecutable } from '../../src/main/cli';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { StudioStore } from '../../src/main/store';
import type { PlanningKind } from '../../src/shared/project-planning';
import { gameCards, statedCards, type GameCard } from './synthetic-game-board';

const goal = 'Sortier mal die Karten. Einige erklären nur das Spiel und sind keine Aufgaben. Fehler zuerst, dann eine erste spielbare Fassung.';
type Topic = { name: string; purpose?: string };
const named: [bugs: Topic, rules: Topic] = [{ name: 'Fehler' }, { name: 'Regeln und Konzepte' }];
/** Names that say nothing. Only the purpose tells what belongs here. */
const described: typeof named = [{ name: 'Werkbank', purpose: 'Dinge, die kaputt sind' }, { name: 'Regal', purpose: 'Regeln und Erklärungen zum Spiel' }];
const isInfo = (kind?: PlanningKind) => kind === 'concept' || kind === 'reference';
const fits: Record<GameCard['kind'], (kind?: PlanningKind) => boolean> = {
  info: isInfo, task: kind => kind === 'task', bug: kind => kind === 'task', mixed: kind => kind === 'mixed', unclear: kind => kind === 'unclear',
};

/** Plan a board the way a person does it in the app: read, start, wait. Nothing is confirmed. */
async function propose<T extends { title: string; description: string; column: number }>(cards: T[], topics: Topic[], run?: PlannerRunner) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-order-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const service = new ProjectPlanningService(store, {} as never, undefined, run);
  onTestFinished(() => { service.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Synthetic harbour', path: root }).id;
  const executable = run ? 'codex' : resolveExecutable('codex');
  if (!executable) throw new Error('Codex CLI unavailable');
  const agentId = store.saveAgent({ name: 'Codex', kind: 'codex', command: executable, args: [], model: null, enabled: true }).id;
  for (const { name, purpose = '' } of topics) store.db.prepare('UPDATE columns SET purpose=? WHERE id=?').run(purpose, store.createColumn({ projectId, name }).id);
  const columns = store.snapshot(projectId).columns, columnName = new Map(columns.map(column => [column.id, column.name]));
  const source = new Map(cards.map(card => [store.createCard({ projectId, title: card.title, description: card.description, columnId: columns[card.column]!.id }).id, card]));
  const before = await service.handle({ projectId, action: 'read' });
  const began = Date.now();
  let state = await service.handle({ projectId, action: 'start', confirmed: true, digest: before.digest, agentId, goal, includeDescriptions: true });
  while (state.status === 'running') {
    await new Promise(resolve => setTimeout(resolve, run ? 20 : 2_000));
    state = await service.handle({ projectId, action: 'status', jobId: state.jobId! });
  }
  const seconds = Math.round((Date.now() - began) / 1000);
  const rows = state.suggestions.map(suggestion => ({ ...suggestion, card: source.get(suggestion.id)!, target: columnName.get(suggestion.columnId ?? '') }));
  expect(state.status).toBe('ready');
  // A proposal alone changes nothing.
  expect((await service.handle({ projectId, action: 'read' })).digest).toBe(before.digest);
  return { state, rows, seconds };
}

/** Order the invented game. */
async function order(count: number, topics = named, run?: PlannerRunner) {
  // Spread the choice over all kinds and areas, also for a small board.
  const all = gameCards(), step = Math.max(1, Math.floor(all.length / count));
  const chosen = Array.from({ length: count }, (_, i) => all[count === all.length ? i : i * step + i % step]!)
    .map(card => ({ ...card, home: card.column, column: ['Ideen', 'To Do', 'In Arbeit'].indexOf(card.column) }));
  // Two columns that name a topic. The planner may propose them, all others report the state of work.
  const { state, rows, seconds } = await propose(chosen, topics, run);
  // How often each proposed area stands for each invented area.
  const areas: Record<string, Record<string, number>> = {};
  for (const { card, area } of rows) if (area) (areas[area] ??= {})[card.area] = (areas[area]![card.area] ?? 0) + 1;
  const placed = rows.filter(row => row.area).length;
  const matching = Object.values(areas).reduce((sum, row) => sum + Math.max(...Object.values(row)), 0) / Math.max(1, placed);
  const moves: Record<string, number> = {};
  for (const { card, target } of rows) if (target) moves[`${card.kind} → ${target}`] = (moves[`${card.kind} → ${target}`] ?? 0) + 1;
  const table: Record<string, Record<string, number>> = {};
  for (const { card, kind } of rows) (table[card.kind] ??= {})[kind ?? 'none'] = (table[card.kind]![kind ?? 'none'] ?? 0) + 1;
  const wrong = rows.filter(({ card, kind }) => !fits[card.kind](kind));
  const share = (kinds: GameCard['kind'][], test: (row: typeof rows[number]) => boolean) => {
    const chosen = rows.filter(row => kinds.includes(row.card.kind));
    return chosen.filter(test).length / chosen.length;
  };
  // This is read by a person. Everything in it is synthetic.
  if (!run) console.info([`${count} cards, ${state.completed} of at most ${state.total} calls, ${seconds} s, ${state.status}`,
    'Expected kind → proposed kind: ' + JSON.stringify(table), 'Without a proposal: ' + state.unclassified.length,
    'Topics: ' + [...new Set(rows.map(row => row.phase))].map(phase => `${phase} (${rows.filter(row => row.phase === phase).length})`).join(' | '),
    `Areas for ${placed} cards, ${Math.round(matching * 100)} % in line with the invented areas: ` + JSON.stringify(areas), 'Column changes: ' + JSON.stringify(moves),
    'First tasks: ' + rows.filter(row => row.timing === 'now').map(row => `${row.card.title} [${row.priority}]`).join(' | '),
    'New links: ' + rows.reduce((sum, row) => sum + row.after.length, 0) + ', possible duplicates: ' + rows.filter(row => row.duplicateOf).length,
    ...wrong.slice(0, 40).map(({ card, kind, reason }) => `  ${card.title}: expected ${card.kind}, proposed ${kind}. ${reason}`)].join('\n'));
  expect(new Set(rows.map(row => row.id)).size).toBe(count);
  expect(state.completed).toBeLessThanOrEqual(state.total);
  return { state, rows, wrong, share, areas: { count: Object.keys(areas).length, placed, matching } };
}

it('covers 275 cards with long descriptions in one proposal with a simulated agent', async () => {
  const [bugs] = named, sizes: number[] = [];
  const areaOf = (text = '') => /gehört im Spiel zum Bereich (\p{L}+)/u.exec(text)?.[1] ?? '';
  const { state, wrong, rows, areas } = await order(275, named, async (_agent, _signal, _schema, prompt, parse) => {
    sizes.push(prompt.length);
    const { items, columns } = JSON.parse(prompt.split('\n').at(-1)!) as { items: { n: number; title: string; description?: string; topic?: string; excerpt?: true }[];
      columns?: { c: number; name: string }[] };
    const all = items.map(item => item.n);
    const pick = (test: (text: string, title: string) => boolean) => items.filter(item => test(item.description ?? '', item.title)).map(item => item.n);
    const mixed = pick(text => text.includes('Dafür fehlt noch')), concept = pick(text => text.startsWith('So ist es gedacht'));
    const unclear = pick((_, title) => title.endsWith('?')), taken = new Set([...mixed, ...concept, ...unclear]);
    const found = [...new Set(items.map(item => areaOf(item.description)))].filter(Boolean);
    return parse({ ...(columns && { areas: found.map(name => ({ name, items: items.filter(item => areaOf(item.description) === name).map(item => item.n) })),
      moves: [{ column: columns.find(column => column.name === bugs.name)!.c, items: pick(text => text.startsWith('Passiert jedes Mal')) }] }), groups: [{ name: items[0]!.topic ? 'Hafen' : 'Teil', reason: 'Synthetic', priority: 'high', role: 'code', reviewer: 'none', items: all }], links: [], duplicates: [],
      triage: { task: all.filter(n => !taken.has(n)), concept, reference: [], mixed, unclear, now: [] } });
  });
  expect(wrong.map(row => row.card.title)).toEqual([]);
  expect(state).toMatchObject({ covered: 275, completed: 5, unclassified: [] });
  // Only cards from a column without a work state move, and every area keeps one spelling across all portions.
  const broken = rows.filter(row => row.card.kind === 'bug');
  expect(broken.filter(row => row.target)).toEqual(broken.filter(row => row.card.home === 'Ideen'));
  expect(rows.filter(row => row.target && row.card.kind !== 'bug')).toEqual([]);
  expect(areas).toMatchObject({ count: 11, matching: 1 });
  expect(state.descriptions!.shortened).toBeGreaterThan(20);
  expect(rows.filter(row => row.incomplete)).toHaveLength(state.descriptions!.shortened);
  expect(Math.max(...sizes)).toBeLessThan(150_000);
});

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX === '1').each([25, 275])('orders %i cards of an invented game with a real agent', async count => {
  const { share, state, rows, areas } = await order(count);
  // Worst first: work that disappears behind an information card is never done.
  expect(share(['task', 'bug'], row => isInfo(row.kind))).toBeLessThanOrEqual(0.05);
  expect(share(['info'], row => isInfo(row.kind))).toBeGreaterThanOrEqual(0.8);
  expect(share(['task', 'bug'], row => row.kind === 'task')).toBeGreaterThanOrEqual(0.8);
  expect(share(['bug'], row => row.priority === 'high' || row.priority === 'urgent')).toBeGreaterThanOrEqual(0.7);
  expect(state.unclassified.length).toBeLessThanOrEqual(count * 0.05);
  // Areas are topics, not titles. A move needs a clear reason, so a missing one is better than a wrong one.
  expect(areas.placed).toBeGreaterThanOrEqual(count * 0.5);
  expect(areas.matching).toBeGreaterThanOrEqual(0.6);
  expect(areas.count).toBeLessThanOrEqual(30);
  const [bugs, rules] = named.map(({ name }) => name);
  expect(rows.filter(row => row.target === bugs && row.card.kind !== 'bug').length).toBeLessThanOrEqual(count * 0.04);
  if (count > 100) expect(rows.some(row => row.target === bugs)).toBe(true);
  // Explanations report no work, so they find their column from everywhere on the board.
  expect(share(['info'], row => row.target === rules)).toBeGreaterThanOrEqual(0.7);
  expect(rows.filter(row => row.target === rules && row.card.kind !== 'info').length).toBeLessThanOrEqual(count * 0.04);
}, 1_800_000);

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX === '1')('finds columns with neutral names by their purpose with a real agent', async () => {
  const { share, rows } = await order(60, described), [bugs, rules] = described.map(({ name }) => name);
  expect(share(['info'], row => row.target === rules)).toBeGreaterThanOrEqual(0.7);
  expect(rows.some(row => row.target === bugs)).toBe(true);
  expect(rows.filter(row => row.target === rules && row.card.kind !== 'info' || row.target === bugs && row.card.kind !== 'bug').length).toBeLessThanOrEqual(3);
}, 1_800_000);

const stated = statedCards.map(card => ({ ...card, column: 0 }));

it('takes a state only from the text of a card on a normal board with a simulated agent', async () => {
  // This agent believes every word that looks like a state. The app drops nothing here, so the instructions and a person have to.
  const { rows } = await propose(stated, [], async (_agent, _signal, _schema, prompt, parse) => {
    const { items, states } = JSON.parse(prompt.split('\n').at(-1)!) as { items: { n: number; title: string }[]; states: { s: number; name: string }[] };
    const all = items.map(item => item.n);
    expect(prompt).toContain('Wünsche, Ziele, Bedingungen und Verneinungen');
    return parse({ areas: [], groups: [{ name: 'Teil', reason: 'Synthetic', priority: 'high', role: 'code', reviewer: 'none', items: all }], links: [], duplicates: [],
      triage: { task: all, concept: [], reference: [], mixed: [], unclear: [], now: [] },
      states: items.flatMap(item => { const card = stated.find(row => row.title === item.title)!;
        return card.state.map(name => ({ item: item.n, state: states.find(row => row.name === name)!.s, quote: card.description.split('\n').at(-1)! })); }) });
  });
  expect(rows.map(row => [row.card.title, row.target])).toEqual(rows.map(row => [row.card.title, row.card.state[0]]));
  expect(rows.filter(row => row.target).every(row => row.card.description.includes(row.passage!))).toBe(true);
});

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX === '1')('finds the stated progress of cards on a normal board with a real agent', async () => {
  const { rows, seconds } = await propose(stated, []);
  const wrong = rows.filter(row => row.target && !row.card.state.includes(row.target)), known = rows.filter(row => row.card.state.length);
  const found = known.filter(row => row.target && row.card.state.includes(row.target));
  console.info([`${rows.length} cards, ${seconds} s, ${found.length} of ${known.length} states found, ${wrong.length} wrong`,
    ...rows.map(row => `  ${row.card.title}: expected ${row.card.state.join('/') || '-'}, proposed ${row.target ?? '-'} [${row.kind}] ${row.passage ?? ''}`)].join('\n'));
  // A missing state costs one click. A wrong one tells people something that is not true.
  expect(wrong.length).toBeLessThanOrEqual(1);
  expect(wrong.filter(row => row.target === 'Done')).toEqual([]);
  expect(found.length).toBeGreaterThanOrEqual(known.length * 0.6);
}, 1_800_000);
