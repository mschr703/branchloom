import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { saveIdea } from '../../src/main/ideas';
import { planningDescription, planningTexts } from '../../src/main/planning-description';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { checkedPlanningChange, projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { setPlanningOnly } from '../../src/main/team-code-access';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import { planningBatchBytes, planningExcerptLimit, planningPortions, planningTextLimit, type PlanningChange, type PlanningEdit, type PlanningScope,
  type ProjectPlanningState } from '../../src/shared/project-planning';
import { TEAM_ORDER_INVALID } from '../../src/shared/team-run-order';

type Item = { n: number; title: string; topic?: string; description?: string; excerpt?: true };
const fill = 'Der Steg führt am Wasser entlang. ';
/** One sentence that only a complete reading finds. */
const middle = (name: string) => `Nur hier steht ${name}.`;
const long = (name: string, length: number) => {
  const half = fill.repeat(Math.ceil(length / 2 / fill.length));
  return ('Anfang von ' + name + '. ' + half + middle(name) + ' ' + half).slice(0, length - 20).trimEnd() + '\nSchluss.';
};
const edit = (id: string, more: Partial<PlanningEdit> = {}): PlanningEdit => ({ id, priority: 'none', after: [], ...more });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-long-texts-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Synthetic harbour', path: root }).id;
  const [first, review] = store.snapshot(projectId).columns.map(column => column.id) as [string, string];
  store.db.prepare("UPDATE columns SET name='Review', auto_start=0 WHERE id=?").run(review);
  const agentId = store.saveAgent({ kind: 'codex', name: 'Planung', enabled: true, command: 'codex', args: [], model: null }).id;
  const card = (title: string, description: string) => store.createCard({ projectId, columnId: first, title, description }).id;
  const idea = (title: string, body: string) => saveIdea(store, { projectId, title, body, category: 'backlog', turns: [] }).id;
  return { store, projectId, first, review, agentId, card, idea, data: (change: PlanningChange, credential?: string) => projectPlanningData(store, projectId, change, credential) };
}
type Fixture = ReturnType<typeof fixture>;

/** Everything is a task. `more` can add states or splits to the answer. */
const planner = (prompts: string[], more: (items: Item[]) => object = () => ({})): PlannerRunner => async (_agent, _signal, _schema, prompt, parse) => {
  prompts.push(prompt);
  const { items } = JSON.parse(prompt.split('\n').find(line => line.startsWith('{"goal"'))!) as { items: Item[] }, all = items.map(item => item.n);
  return parse({ groups: [{ name: 'Teil ' + prompts.length, items: all, reason: 'Synthetic', priority: 'none', role: 'code', reviewer: 'none' }], links: [], duplicates: [],
    ...(!items[0]!.topic && { triage: { task: all, concept: [], reference: [], mixed: [], unclear: [], now: [] }, ...more(items) }) });
};
const entries = (prompts: string[]) => prompts.flatMap(prompt => (JSON.parse(prompt.split('\n').find(line => line.startsWith('{"goal"'))!) as { items: Item[] }).items).filter(item => !item.topic);
async function propose(f: Fixture, run: PlannerRunner, { remote = {}, includeDescriptions = true, ...where }: { remote?: object; includeDescriptions?: boolean } & Partial<PlanningScope> = {}) {
  const service = new ProjectPlanningService(f.store, remote as never, undefined, run), scope = { projectId: f.projectId, ...where };
  onTestFinished(() => service.dispose());
  const before = await service.handle({ ...scope, action: 'read' });
  let plan: ProjectPlanningState = await service.handle({ ...scope, action: 'start', agentId: f.agentId, goal: '', digest: before.digest, confirmed: true, includeDescriptions,
    ...(where.source && { ideaIds: before.cards.map(card => card.id) }) });
  while (plan.status === 'running') {
    await new Promise(resolve => setTimeout(resolve, 10));
    plan = await service.handle({ ...scope, action: 'status', jobId: plan.jobId! });
  }
  const confirm = (edits: PlanningEdit[]) => service.handle({ ...scope, action: 'apply', jobId: plan.jobId!, digest: plan.digest, edits, reorder: !!where.source, confirmed: true,
    ...(where.source && { columnId: f.first }) });
  return { before, plan, confirm, row: (id: string) => plan.suggestions.find(item => item.id === id)! };
}

it('reads a long board completely and needs no more calls than announced', async () => {
  const f = fixture(), prompts: string[] = [];
  // The lengths of a real board: 275 texts with 4,076 characters in the middle and 16,043 at most.
  const lengths = Array.from({ length: 275 }, (_, i) => i < 8 ? 900 : i === 8 ? 16_043 : 3_100 + (i * 37) % 2_900);
  const ids = lengths.map((length, i) => f.card('Karte ' + String(i * 71 % 275).padStart(3, '0'), long('Boje ' + i, length)));
  const { before, plan, row } = await propose(f, planner(prompts));
  expect(before.textLimit).toBe(planningTextLimit);
  expect(plan).toMatchObject({ status: 'ready', covered: 275, descriptions: { used: 275, shortened: 0, hidden: 0 }, unclassified: [] });
  const seen = new Map(entries(prompts).map(item => [item.n, item]));
  expect(seen.size).toBe(275);
  expect([...seen.values()].filter(item => item.excerpt || !/Nur hier steht Boje \d+\./.test(item.description!))).toEqual([]);
  expect(ids.map(row).every(item => item.kind === 'task' && !item.incomplete)).toBe(true);
  // Six portions of at most 240 KB and one comparison, where 80 excerpts per call needed five calls.
  expect(prompts.length).toBeLessThanOrEqual(7);
  expect(prompts.length).toBe(before.total - 1);
  expect([plan.batches, plan.sorted, plan.total]).toEqual([before.batches, before.batches, before.total]);
  expect(Math.max(...prompts.map(prompt => prompt.length))).toBeLessThan(planningBatchBytes * 1.15);
});

it('counts only the cards if the texts stay here', async () => {
  const f = fixture(), prompts: string[] = [];
  for (let i = 0; i < 100; i++) f.card('Karte ' + i, long('Boje ' + i, 6_000));
  const { before, plan } = await propose(f, planner(prompts), { includeDescriptions: false });
  expect(before.batches).toBe(3);
  expect([plan.batches, plan.total, prompts.length]).toEqual([2, 4, 3]);
  expect(prompts.join()).not.toContain('Nur hier steht');
});

it('never needs more portions for fewer entries or smaller texts', () => {
  const entry = (title: string, size?: number) => ({ title, size });
  expect(planningPortions(Array.from({ length: 81 }, (_, i) => entry('Karte ' + i))).map(portion => portion.length)).toEqual([80, 1]);
  expect(planningPortions([entry('b', planningBatchBytes), entry('A', 10), entry('c', 10)]).map(portion => portion.map(({ title }) => title))).toEqual([['A'], ['b'], ['c']]);
  // One text beyond the limit still gets its own call.
  expect(planningPortions([entry('a', planningBatchBytes * 2), entry('b', 1)])).toHaveLength(2);
  let seed = 7;
  const next = (limit: number) => { seed = seed * 48_271 % 2_147_483_647; return seed % limit; };
  for (let round = 0; round < 40; round++) {
    const all = Array.from({ length: 1 + next(300) }, (_, i) => entry('Karte ' + next(500) + ' ' + i, next(60_000)));
    const less = all.filter(() => next(5)).map(({ title, size }) => entry(title, next(size + 1)));
    expect(planningPortions(less).length).toBeLessThanOrEqual(planningPortions(all).length);
    expect(planningPortions(all).flat()).toHaveLength(all.length);
  }
});

it('keeps the middle of a maximum-length card and withholds a protected text as a whole', async () => {
  const f = fixture(), prompts: string[] = [];
  const text = long('Riff', 30_000).padEnd(30_000, '界');
  const huge = f.card('Riesig', text), hidden = f.card('Kasse', fill.repeat(200) + 'token: synthetic-data ' + fill.repeat(200));
  const { plan, row } = await propose(f, planner(prompts));
  expect(plan.descriptions).toEqual({ used: 1, shortened: 0, hidden: 1 });
  const [kasse, riesig] = entries(prompts) as [Item, Item];
  expect(kasse).not.toHaveProperty('description');
  expect(riesig.description).toBe(text);
  expect(riesig.excerpt).toBeFalsy();
  expect(row(huge).incomplete).toBeFalsy();
  const older = planningDescription(text + ' Ende', planningTextLimit);
  expect(older.descriptionTruncated).toBe(true);
  expect(older.description).toMatch(/^Anfang von Riff\.[\s\S]*\n\[…\]\n[\s\S]*Ende$/);
  expect(older.description!.length).toBeLessThanOrEqual(planningTextLimit);
  expect(row(hidden)).toMatchObject({ kind: 'unclear', incomplete: true });
});

it('keeps the excerpt of older apps and shortens a board beyond the size of an answer', () => {
  const text = long('Boje', 5_000);
  expect(planningDescription(text)).toEqual({ description: text.slice(0, 1_100) + '\n[…]\n' + text.slice(-490), descriptionTruncated: true });
  expect(planningDescription(text, planningTextLimit)).toEqual({ description: text });
  const small = planningTexts(new Map([['a', 900], ['b', 90_000]])), large = planningTexts(new Map(Array.from({ length: 5_000 }, (_, i) => ['id' + i, 6_000])));
  expect([small.textLimit, small.sizeOf('a'), small.sizeOf('b')]).toEqual([planningTextLimit, 900, 3 * planningTextLimit]);
  expect([large.textLimit, large.sizeOf('id1')]).toEqual([planningExcerptLimit, 3 * planningExcerptLimit]);
});

it('accepts a state that only the middle of a long card reports', async () => {
  const f = fixture(), prompts: string[] = [];
  const id = f.card('Steg', fill.repeat(80) + '\nJetzt wartet der Steg auf die Abnahme.\n' + fill.repeat(80));
  const { row, confirm } = await propose(f, planner(prompts, items => ({ states: [{ item: items[0]!.n, state: 1, quote: 'wartet der Steg auf die Abnahme' }] })));
  expect(row(id)).toMatchObject({ kind: 'task', columnId: f.review, passage: 'Jetzt wartet der Steg auf die Abnahme.' });
  await confirm([edit(id, { columnId: f.review, passage: row(id).passage })]);
  expect(f.store.card(id).columnId).toBe(f.review);
});

it('divides a long note by a sentence from its middle', async () => {
  const f = fixture(), prompts: string[] = [];
  const id = f.idea('Automat', fill.repeat(80) + '\nZeige den Preis vor dem Kauf an.\n' + fill.repeat(80));
  const { before, row, confirm } = await propose(f, planner(prompts, items => ({ triage: { task: [], concept: [], reference: [], mixed: items.map(item => item.n), unclear: [], now: [] },
    splits: [{ item: items[0]!.n, title: 'Preis anzeigen', quotes: ['Zeige den Preis vor dem Kauf an.'] }] })), { source: 'ideas' });
  expect(before.textLimit).toBe(planningTextLimit);
  expect(row(id)).toMatchObject({ kind: 'mixed', division: { title: 'Preis anzeigen' } });
  await confirm([edit(id, { division: row(id).division })]);
  expect(f.store.snapshot(f.projectId).cards).toMatchObject([{ title: 'Preis anzeigen', description: 'Zeige den Preis vor dem Kauf an.' }]);
});

async function team(f: Fixture) {
  const owner = createTeamWorkspace(f.store.db, { projectId: f.projectId, workspaceName: 'Synthetic team', ownerName: 'Owner' });
  const server = new TeamCoordinatorHttp(f.store), coordinatorUrl = await server.start();
  onTestFinished(() => server.close());
  const { member, credential } = acceptTeamMemberInvite(f.store.db, createTeamMemberInvite(f.store.db, owner.credential, owner.workspaceId, 'admin').secret, 'Mara');
  const ids = { workspaceId: owner.workspaceId, expectedMemberId: member.id };
  return { credential, ids, connect: (request?: typeof fetch) =>
    new TeamRemoteClient({ get: async () => ({ coordinatorUrl, memberId: member.id, credential }) } as never, {} as never, request) };
}

it.each([undefined, 'ideas'] as const)('reads whole texts from an updated team server and excerpts from an older one (%s)', async source => {
  const f = fixture(), { ids, credential, connect } = await team(f), scope = { ...ids, projectId: f.projectId, ...(source && { source }) };
  const text = long('Boje', 5_000), protectedText = fill.repeat(100) + 'token: synthetic-data';
  if (source) for (const [i, [title, description]] of [['Boje', text], ['Kasse', protectedText]].entries())
    f.store.db.prepare(`INSERT INTO team_trello_ideas (id, project_id, source_id, title, description, list_name, actor_id, created_at)
      VALUES (?,?,?,?,?,NULL,?,'2026-12-25')`).run(crypto.randomUUID(), f.projectId, String(i).repeat(24), title, description, ids.expectedMemberId);
  else { f.card('Boje', text); f.card('Kasse', protectedText); }
  const bodies: string[] = [], where = { remote: connect(), team: ids, ...(source && { source }) }, prompts: string[] = [];
  const { before, plan } = await propose(f, planner(prompts), where);
  expect(before.textLimit).toBe(planningTextLimit);
  // The size of a text says nothing about its content, and no text reaches the window.
  expect(JSON.stringify([before, plan])).not.toMatch(/Nur hier steht|synthetic-data/);
  expect(entries(prompts).map(item => [item.title, item.description])).toEqual([['Boje', text], ['Kasse', undefined]]);
  expect(plan.descriptions).toEqual({ used: 1, shortened: 0, hidden: 1 });

  // Whoever may not start agents may not read the texts, and does not even learn their size.
  setPlanningOnly(f.store.db, ids.expectedMemberId, true);
  expect(f.data({ action: 'read', ...(source && { source }), whole: true }, credential)).toMatchObject({ canPlan: false, cards: [{ size: 0 }, { size: 0 }] });
  setPlanningOnly(f.store.db, ids.expectedMemberId, false);

  // An app from before asks without the new field and gets exactly what it knows.
  const older = f.data({ action: 'read', ...(source && { source }), includeDescriptions: true }, credential);
  expect(older).not.toHaveProperty('textLimit');
  expect(older.cards.find(card => card.title === 'Boje')).toMatchObject({ descriptionTruncated: true });
  expect(older.cards.some(card => 'size' in card || (card.description?.length ?? 0) > planningExcerptLimit)).toBe(false);

  const old = connect(async (target, init) => {
    if (String(target).endsWith('/project-planning')) bodies.push(String(init?.body ?? ''));
    const response = await fetch(target, init);
    if (!String(target).endsWith('/v1/workspace')) return response;
    const payload = await response.json() as { protocolCapabilities: Record<string, unknown> };
    delete payload.protocolCapabilities.planningTexts;
    return Response.json(payload, { status: response.status });
  });
  prompts.length = 0;
  const outdated = await propose(f, planner(prompts), { ...where, remote: old });
  expect(outdated.before).not.toHaveProperty('textLimit');
  expect(outdated.plan).toMatchObject({ status: 'ready', descriptions: { used: 1, shortened: 1, hidden: 1 } });
  expect(entries(prompts)[0]).toMatchObject({ title: 'Boje', excerpt: true });
  expect(bodies.join()).not.toContain('whole');

  // An answer whose sizes do not fit its texts would break the announced number of calls.
  const wrong = connect(async (target, init) => {
    const response = await fetch(target, init);
    if (!String(target).endsWith('/project-planning')) return response;
    const payload = await response.json() as { cards: object[] };
    return Response.json({ ...payload, cards: payload.cards.map(card => ({ ...card, size: 5 })) });
  });
  await expect(wrong.projectPlanning(scope, { action: 'read', ...(source && { source }), includeDescriptions: true, whole: true })).rejects.toThrow(TEAM_ORDER_INVALID);
});

it('still announces enough calls after a transfer to a team board', async () => {
  const f = fixture(), { ids, connect } = await team(f), scope = { projectId: f.projectId, team: ids, source: 'ideas' as const };
  for (let i = 0; i < 90; i++) f.store.db.prepare(`INSERT INTO team_trello_ideas (id, project_id, source_id, title, description, list_name, actor_id, created_at)
    VALUES (?,?,?,?,?,NULL,?,'2026-12-25')`).run(crypto.randomUUID(), f.projectId, String(i).padStart(24, '0'), 'Karte ' + i, long('Boje ' + i, 6_000), ids.expectedMemberId);
  const service = new ProjectPlanningService(f.store, connect() as never, undefined, planner([]));
  onTestFinished(() => service.dispose());
  const before = await service.handle({ ...scope, action: 'read' });
  expect([before.batches, before.total]).toEqual([3, 5]);
  // The dialog goes on with this answer. The next selection starts from its sizes.
  const after = await service.handle({ ...scope, action: 'transfer', digest: before.digest, columnId: f.first, ideaIds: [before.cards[0]!.id], confirmed: true });
  expect(after).toMatchObject({ status: 'applied', textLimit: planningTextLimit, batches: 3, total: 5 });
  expect(after.cards).toHaveLength(89);
  expect(after.cards.every(card => card.size! > 5_900)).toBe(true);
});

it('still takes over a passage that an older app found at the cut of an excerpt', async () => {
  const f = fixture(), { credential } = await team(f), text = fill.repeat(32) + 'Wartet auf Abnahme' + ' und auf noch viel mehr'.repeat(80) + '. ' + fill.repeat(40);
  const id = f.card('Steg', text), cut = planningDescription(text).description!.split('\n[…]\n')[0]!, passage = cut.slice(cut.lastIndexOf('. ') + 2).trimEnd();
  expect(text).not.toContain(passage + '.');
  const { digest } = f.data({ action: 'read', sorting: true }, credential);
  f.data({ action: 'apply', confirmed: true, digest, reorder: false, edits: [edit(id, { columnId: f.review, passage })] }, credential);
  expect(f.store.card(id).columnId).toBe(f.review);
});

it('refuses a request that asks for anything else', () => {
  expect(checkedPlanningChange({ action: 'read', whole: true })).toEqual({ action: 'read', whole: true });
  for (const whole of [false, 1, 'yes']) expect(() => checkedPlanningChange({ action: 'read', whole } as never)).toThrow(TEAM_ORDER_INVALID);
});
