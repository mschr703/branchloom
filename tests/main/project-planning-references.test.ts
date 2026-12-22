import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { localCardReferences } from '../../src/main/card-reference';
import { REFERENCE_LOCKED } from '../../src/main/card-reference-lock';
import { listIdeas, saveIdea } from '../../src/main/ideas';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import type { PlanningChoice, PlanningKind, ProjectPlanningState } from '../../src/shared/project-planning';
import { TEAM_ORDER_INVALID } from '../../src/shared/team-run-order';

const titles = ['Münze einwerfen', 'Spielidee und Regeln', 'Automat füllen', 'Farben und Hinweise'];
/** Controlled answer: tasks 0 and 2, a concept, and one entry that mixes both. */
const model: PlannerRunner = async (_agent, _signal, _schema, prompt, parse) => {
  const rows = JSON.parse(prompt.split('\n').at(-1)!).items as { n: number; title: string }[];
  const n = (...picked: number[]) => rows.filter(row => picked.some(i => titles[i] === row.title)).map(row => row.n);
  return parse({ groups: [{ name: 'Wirtschaft', items: rows.map(row => row.n), reason: 'Zuerst kaufen können', priority: 'high',
    role: 'code', reviewer: 'none' }],
    triage: { task: n(0, 2), concept: n(1), reference: [], mixed: n(3), unclear: [], now: n(0) }, links: [], duplicates: [] });
};

function local() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-idea-references-'));
  const file = join(root, 'local.sqlite');
  let store = new StudioStore(file);
  let service = new ProjectPlanningService(store, {} as never, undefined, model);
  const stop = () => { service.dispose(); store.close(); };
  onTestFinished(() => { stop(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Automatenstadt', path: root }).id;
  for (const title of titles) saveIdea(store, { projectId, title, body: 'Text zu ' + title, turns: [], category: 'idea' });
  const scope = { projectId, source: 'ideas' as const };
  const cards = () => store.snapshot(projectId).cards.map(({ id, title, description, priority }) => ({ id, title, description, priority }));
  return { projectId, scope, cards, now: () => ({ store, service }),
    references: () => localCardReferences(store, { projectId, action: 'list' }).items.map(card => card.title),
    restart() { stop(); store = new StudioStore(file); service = new ProjectPlanningService(store, {} as never, undefined, model); } };
}
type Local = ReturnType<typeof local>;
const idea = (state: ProjectPlanningState, i: number) => state.cards.find(card => card.title === titles[i])!.id;

async function propose({ now, scope }: Local) {
  const { store, service } = now();
  const before = await service.handle({ ...scope, action: 'read' });
  const agentId = store.saveAgent({ kind: 'codex', name: 'Planung', enabled: true, command: 'codex', args: [], model: null }).id;
  let plan = await service.handle({ ...scope, action: 'start', agentId, goal: '', digest: before.digest,
    ideaIds: before.cards.map(card => card.id), confirmed: true });
  while (plan.status === 'running') {
    await new Promise(resolve => setTimeout(resolve, 10));
    plan = await service.handle({ ...scope, action: 'status', jobId: plan.jobId! });
  }
  expect(plan.status).toBe('ready');
  return plan;
}
const choices = (plan: ProjectPlanningState, kinds: Record<string, PlanningKind> = {}): PlanningChoice[] =>
  plan.suggestions.map(({ id, kind, timing, priority, area }) => ({ id, kind: kinds[id] ?? kind!, timing: timing!, priority, ...(area && { area }) }));
const edit = (id: string, more: object = {}) => ({ id, priority: 'none' as const, after: [] as string[], ...more });

it('keeps a chosen explanation as a reference with its full text, next to a normal task', async () => {
  const test = local(), { scope, cards, references, now, projectId, restart } = test;
  const before = await now().service.handle({ ...scope, action: 'read' });
  expect(before.cardReferences).toBe(true);
  const columnId = before.ideaColumns![0]!.id;
  const ids = [idea(before, 1), idea(before, 0)];
  await now().service.handle({ ...scope, action: 'transfer', digest: before.digest, columnId, ideaIds: ids, references: [ids[0]!], confirmed: true });
  restart();
  expect(cards()).toMatchObject([{ title: titles[1], description: 'Text zu ' + titles[1] }, { title: titles[0] }]);
  expect(references()).toEqual([titles[1]]);
  // The idea still leads to its card, so it cannot be transferred twice.
  const [reference, task] = cards();
  expect(listIdeas(now().store, projectId).find(item => item.title === titles[1])!.cardId).toBe(reference!.id);
  const agentId = now().store.saveAgent({ kind: 'codex', name: 'Planung', enabled: true, command: 'codex', args: [], model: null }).id;
  const start = (cardId: string) => now().store.db.prepare(`INSERT INTO sessions (id, project_id, card_id, agent_id, state, started_at)
    VALUES (?, ?, ?, ?, 'running', ?)`).run('run-' + cardId, projectId, cardId, agentId, new Date().toISOString());
  expect(() => start(reference!.id)).toThrow(REFERENCE_LOCKED);
  expect(start(task!.id).changes).toBe(1);
});

it('refuses references that are not part of the selection, and changes nothing', async () => {
  const { scope, cards, now } = local();
  const before = await now().service.handle({ ...scope, action: 'read' });
  const request = { ...scope, action: 'transfer', digest: before.digest, columnId: before.ideaColumns![0]!.id, ideaIds: [idea(before, 0)],
    confirmed: true } as const;
  for (const references of [[idea(before, 1)], [idea(before, 0), idea(before, 0)], 'x', [3]])
    await expect(now().service.handle({ ...request, references: references as string[] })).rejects.toThrow();
  // One idea cannot be a confirmed task and a reference at the same time.
  const both = [idea(before, 1)];
  await expect(now().service.handle({ ...request, ideaIds: both, reviewed: both, references: both })).rejects.toThrow();
  expect(cards()).toEqual([]);
});

it('never lets a task wait for a reference', () => {
  const { projectId, cards, now } = local();
  const { store } = now();
  const read = projectPlanningData(store, projectId, { action: 'read', source: 'ideas' });
  const [a, b] = read.cards.map(card => card.id) as [string, string];
  const base = { action: 'apply', source: 'ideas', digest: read.digest, columnId: read.ideaColumns![0]!.id, reorder: true, confirmed: true } as const;
  for (const edits of [
    [edit(a, { reference: true }), edit(b, { after: [a] })],
    [edit(a, { reference: true, after: [b] }), edit(b)],
    [edit(a, { reference: false })], [edit(a, { reference: 'yes' })],
  ]) expect(() => projectPlanningData(store, projectId, { ...base, edits: edits as never })).toThrow(TEAM_ORDER_INVALID);
  expect(cards()).toEqual([]);
  projectPlanningData(store, projectId, { ...base, edits: [edit(a), edit(b, { after: [a] })] });
  // Existing cards follow the same rule. project-planning-board-references.test.ts covers their marker.
  const board = projectPlanningData(store, projectId, { action: 'read' }), [first, second] = board.cards.map(card => card.id) as [string, string];
  expect(() => projectPlanningData(store, projectId, { action: 'apply', digest: board.digest, reorder: false, confirmed: true,
    edits: [edit(first, { reference: true }), edit(second, { after: [first] })] })).toThrow(TEAM_ORDER_INVALID);
});

it('accepts a proposed concept as a reference, but never a mixed entry, and remembers the rest', async () => {
  const test = local(), { scope, cards, references, now } = test;
  const plan = await propose(test);
  const [task, concept, later, mixed] = titles.map((_, i) => idea(plan, i)) as [string, string, string, string];
  const base = { ...scope, action: 'apply', jobId: plan.jobId!, digest: plan.digest, columnId: plan.ideaColumns![0]!.id, reorder: true,
    confirmed: true } as const;
  const area = 'Wirtschaft';
  await expect(now().service.handle({ ...base, edits: [edit(concept)] })).rejects.toThrow();
  await expect(now().service.handle({ ...base, edits: [edit(mixed, { reference: true })] })).rejects.toThrow();
  await expect(now().service.handle({ ...base, edits: [edit(later, { reference: true })] })).rejects.toThrow();
  expect(cards()).toEqual([]);
  // A person can decide that the proposed task is only an explanation.
  const result = await now().service.handle({ ...base, choices: choices(plan, { [later]: 'reference' }),
    edits: [edit(concept, { reference: true, area }), edit(task, { priority: 'high', area }), edit(later, { reference: true, area })] });
  expect(result).toMatchObject({ status: 'applied', created: 3, held: { changed: false, rows: [{ id: mixed, kind: 'mixed' }] } });
  expect(references().sort()).toEqual([titles[1], titles[2]].sort());
  expect(cards().map(card => card.title)).toEqual([titles[1], titles[0], titles[2]]);
});
