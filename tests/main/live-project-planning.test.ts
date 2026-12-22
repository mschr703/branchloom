import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { resolveExecutable } from '../../src/main/cli';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { StudioStore } from '../../src/main/store';
import type { PlanningKind } from '../../src/shared/project-planning';
import { gameCards, type GameCard } from './synthetic-game-board';

const goal = 'Sortier mal die Karten. Einige erklären nur das Spiel und sind keine Aufgaben. Fehler zuerst, dann eine erste spielbare Fassung.';
const isInfo = (kind?: PlanningKind) => kind === 'concept' || kind === 'reference';
const fits: Record<GameCard['kind'], (kind?: PlanningKind) => boolean> = {
  info: isInfo, task: kind => kind === 'task', bug: kind => kind === 'task', mixed: kind => kind === 'mixed', unclear: kind => kind === 'unclear',
};

/** Order the invented game the way a person does it in the app: read, start, wait. Nothing is confirmed. */
async function order(count: number, run?: PlannerRunner) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-order-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const service = new ProjectPlanningService(store, {} as never, undefined, run);
  onTestFinished(() => { service.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Synthetic harbour', path: root }).id;
  const executable = run ? 'codex' : resolveExecutable('codex');
  if (!executable) throw new Error('Codex CLI unavailable');
  const agentId = store.saveAgent({ name: 'Codex', kind: 'codex', command: executable, args: [], model: null, enabled: true }).id;
  const columns = store.snapshot(projectId).columns;
  // Spread the choice over all kinds and areas, also for a small board.
  const all = gameCards(), step = Math.max(1, Math.floor(all.length / count));
  const source = new Map(Array.from({ length: count }, (_, i) => all[count === all.length ? i : i * step + i % step]!).map(card => [store.createCard({ projectId, title: card.title,
    description: card.description, columnId: columns[['Ideen', 'To Do', 'In Arbeit'].indexOf(card.column)]!.id }).id, card]));
  const before = await service.handle({ projectId, action: 'read' });
  const began = Date.now();
  let state = await service.handle({ projectId, action: 'start', confirmed: true, digest: before.digest, agentId, goal, includeDescriptions: true });
  while (state.status === 'running') {
    await new Promise(resolve => setTimeout(resolve, run ? 20 : 2_000));
    state = await service.handle({ projectId, action: 'status', jobId: state.jobId! });
  }
  const seconds = Math.round((Date.now() - began) / 1000);
  const rows = state.suggestions.map(suggestion => ({ ...suggestion, card: source.get(suggestion.id)! }));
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
    'First tasks: ' + rows.filter(row => row.timing === 'now').map(row => `${row.card.title} [${row.priority}]`).join(' | '),
    'New links: ' + rows.reduce((sum, row) => sum + row.after.length, 0) + ', possible duplicates: ' + rows.filter(row => row.duplicateOf).length,
    ...wrong.slice(0, 40).map(({ card, kind, reason }) => `  ${card.title}: expected ${card.kind}, proposed ${kind}. ${reason}`)].join('\n'));
  expect(state.status).toBe('ready');
  expect(new Set(rows.map(row => row.id)).size).toBe(count);
  expect(state.completed).toBeLessThanOrEqual(state.total);
  // A proposal alone changes nothing.
  expect((await service.handle({ projectId, action: 'read' })).digest).toBe(before.digest);
  return { state, rows, wrong, share };
}

it('covers 275 cards with long descriptions in one proposal with a simulated agent', async () => {
  const sizes: number[] = [];
  const { state, wrong, rows } = await order(275, async (_agent, _signal, _schema, prompt, parse) => {
    sizes.push(prompt.length);
    const { items } = JSON.parse(prompt.split('\n').at(-1)!) as { items: { n: number; title: string; description?: string; topic?: string; excerpt?: true }[] };
    const all = items.map(item => item.n);
    const pick = (test: (text: string, title: string) => boolean) => items.filter(item => test(item.description ?? '', item.title)).map(item => item.n);
    const mixed = pick(text => text.includes('Dafür fehlt noch')), concept = pick(text => text.startsWith('So ist es gedacht'));
    const unclear = pick((_, title) => title.endsWith('?')), taken = new Set([...mixed, ...concept, ...unclear]);
    return parse({ groups: [{ name: items[0]!.topic ? 'Hafen' : 'Teil', reason: 'Synthetic', priority: 'high', role: 'code', reviewer: 'none', items: all }], links: [], duplicates: [],
      triage: { task: all.filter(n => !taken.has(n)), concept, reference: [], mixed, unclear, now: [] } });
  });
  expect(wrong.map(row => row.card.title)).toEqual([]);
  expect(state).toMatchObject({ covered: 275, completed: 5, unclassified: [] });
  expect(state.descriptions!.shortened).toBeGreaterThan(20);
  expect(rows.filter(row => row.incomplete)).toHaveLength(state.descriptions!.shortened);
  expect(Math.max(...sizes)).toBeLessThan(150_000);
});

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX === '1').each([25, 275])('orders %i cards of an invented game with a real agent', async count => {
  const { share, state } = await order(count);
  // Worst first: work that disappears behind an information card is never done.
  expect(share(['task', 'bug'], row => isInfo(row.kind))).toBeLessThanOrEqual(0.05);
  expect(share(['info'], row => isInfo(row.kind))).toBeGreaterThanOrEqual(0.8);
  expect(share(['task', 'bug'], row => row.kind === 'task')).toBeGreaterThanOrEqual(0.8);
  expect(share(['bug'], row => row.priority === 'high' || row.priority === 'urgent')).toBeGreaterThanOrEqual(0.7);
  expect(state.unclassified.length).toBeLessThanOrEqual(count * 0.05);
}, 1_800_000);
