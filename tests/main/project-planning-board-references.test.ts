import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { localCardReferences } from '../../src/main/card-reference';
import { REFERENCE_LOCKED } from '../../src/main/card-reference-lock';
import { insertManualRunDependency } from '../../src/main/parallel-runs';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { PLANNING_CHANGED, projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import type { PlanningChange, PlanningEdit, ProjectPlanningState } from '../../src/shared/project-planning';
import { TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../../src/shared/team-run-order';

const task = (id: string, more: Partial<PlanningEdit> = {}): PlanningEdit => ({ id, priority: 'high', after: [], ...more });
const info = (id: string, more: object = {}) => ({ id, priority: 'none' as const, after: [], reference: true as const, ...more });
const apply = (digest: string, edits: PlanningEdit[], reorder = false) => ({ action: 'apply' as const, confirmed: true as const, digest, edits, reorder });

/** Titles that start with “Regel” are explanations, “Beides” mixes a rule with work. */
const model: PlannerRunner = async (_agent, _signal, _schema, prompt, parse) => {
  const rows = JSON.parse(prompt.split('\n').at(-1)!).items as { n: number; title: string; topic?: string }[];
  const all = rows.map(row => row.n), pick = (word: string) => rows.filter(row => row.title.startsWith(word)).map(row => row.n);
  const concept = pick('Regel'), mixed = pick('Beides'), tasks = all.filter(n => !concept.includes(n) && !mixed.includes(n));
  return parse({ groups: [{ name: 'Hafen', items: all, reason: 'Synthetic', priority: 'high', role: 'code', reviewer: 'none' }], duplicates: [],
    // The agent links a task and an explanation in both directions. The task would stay blocked forever.
    links: rows[0]!.topic || !concept.length || !tasks.length ? [] : [{ item: tasks[0], after: concept[0] }, { item: concept.at(-1), after: tasks[0] }],
    triage: { task: tasks, concept, reference: [], mixed, unclear: [], now: [] } });
};

function fixture(titles: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-board-references-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const projectId = store.createProject({ name: 'Synthetic harbour', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const ids = titles.map(title => store.createCard({ projectId, columnId, title, description: 'Text zu ' + title, priority: 'medium' }).id);
  const agentId = store.saveAgent({ kind: 'codex', name: 'Planung', enabled: true, command: 'codex', args: [], model: null }).id;
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const start = (cardId: string) => store.db.prepare(`INSERT INTO sessions (id, project_id, card_id, agent_id, state, started_at)
    VALUES (?, ?, ?, ?, 'exited', ?)`).run('run-' + cardId, projectId, cardId, agentId, new Date().toISOString());
  const reviewed = (cardId: string) => store.db.prepare(`INSERT INTO card_qa_reports (id, card_id, project_id, requested_url, started_at, ended_at, status, diagnostics_json)
    VALUES ('qa', ?, ?, 'http://127.0.0.1', 'now', 'now', 'passed', '[]')`).run(cardId, projectId);
  const marked = () => store.db.prepare('SELECT id FROM card_references ORDER BY id').pluck().all() as string[];
  return { root, store, projectId, ids, agentId, start, reviewed, marked, data: (change: PlanningChange = { action: 'read' }) => projectPlanningData(store, projectId, change) };
}
type Fixture = ReturnType<typeof fixture>;

async function propose(f: Fixture, remote: object = {}, team?: { workspaceId: string; expectedMemberId: string }) {
  const service = new ProjectPlanningService(f.store, remote as never, undefined, model);
  onTestFinished(() => service.dispose());
  const scope = { projectId: f.projectId, ...(team && { team }) };
  const before = await service.handle({ ...scope, action: 'read' });
  let plan: ProjectPlanningState = await service.handle({ ...scope, action: 'start', agentId: f.agentId, goal: 'Trenne Erklärungen', digest: before.digest, confirmed: true });
  while (plan.status === 'running') {
    await new Promise(resolve => setTimeout(resolve, 10));
    plan = await service.handle({ ...scope, action: 'status', jobId: plan.jobId! });
  }
  expect(plan.status).toBe('ready');
  const confirm = (edits: PlanningEdit[], more: object = {}) => service.handle({ ...scope, action: 'apply', jobId: plan.jobId!, digest: plan.digest, edits, reorder: false, confirmed: true, ...more });
  return { before, plan, confirm, row: (id: string) => plan.suggestions.find(item => item.id === id)! };
}

it('turns an existing card into a reference and leaves the card itself exactly as it was', () => {
  const f = fixture(['Regel Münzen', 'Tür klemmt', 'Steg bauen']);
  const [rule, door, jetty] = f.ids as [string, string, string];
  const before = f.data(), original = f.store.card(rule);
  expect(before.cardReferences).toBe(true);
  const saved = f.data(apply(before.digest, [info(rule), task(jetty), task(door)], true));
  expect(f.marked()).toEqual([rule]);
  // The marker is not part of the card. An undo returns the same task, priority and place.
  expect(f.store.card(rule)).toEqual(original);
  expect(saved.cards.map(card => [card.id, card.priority])).toEqual([[jetty, 'high'], [door, 'high']]);
  expect(saved.excluded.references).toBe(1);
  expect(() => f.start(rule)).toThrow(REFERENCE_LOCKED);
  expect(f.start(door).changes).toBe(1);
  expect(() => f.data(apply(before.digest, [task(door)]))).toThrow(PLANNING_CHANGED);
});

it('saves nothing at all if one chosen card is protected by open or reviewed work', () => {
  const f = fixture(['Regel Münzen', 'Regel Steg', 'Tür klemmt']);
  const [rule, planned, door] = f.ids as [string, string, string];
  f.store.db.prepare(`INSERT INTO workflows (id, project_id, name, card_ids_json, steps_json, state, current_step, created_at, updated_at)
    VALUES ('plan', ?, 'Synthetic', ?, '[]', 'draft', 0, 'now', 'now')`).run(f.projectId, JSON.stringify([planned]));
  const before = f.data();
  expect(() => f.data(apply(before.digest, [task(door), info(rule), info(planned)]))).toThrow('Regel Steg');
  expect(f.marked()).toEqual([]);
  expect(f.store.card(door).priority).toBe('medium');
  expect(f.data().digest).toBe(before.digest);
});

it('rejects a reference that waits, a task that would wait for one, and an unknown value', () => {
  const f = fixture(['Regel Münzen', 'Tür klemmt']);
  const [rule, door] = f.ids as [string, string], { digest } = f.data();
  for (const edits of [[info(rule, { after: [door] })], [info(rule), task(door, { after: [rule] })], [info(rule, { reference: false })], [info(rule, { reference: 'yes' })],
    [task(door, { area: 'Kai' })]]) expect(() => f.data(apply(digest, edits as never))).toThrow(TEAM_ORDER_INVALID);
  expect(f.marked()).toEqual([]);
});

it('orders 300 cards and marks 100 explanations with one confirmation', async () => {
  const f = fixture(Array.from({ length: 300 }, (_, i) => (i % 3 ? 'Aufgabe ' : 'Regel ') + String(i).padStart(3, '0')));
  const { plan, confirm, row } = await propose(f);
  const rules = f.ids.filter((_, i) => i % 3 === 0), tasks = f.ids.filter((_, i) => i % 3);
  expect(rules.every(id => row(id).kind === 'concept' && !row(id).protected)).toBe(true);
  expect(plan.suggestions.flatMap(item => item.after)).toEqual([]);
  const result = await confirm([...rules.map(id => info(id)), ...tasks.map(id => task(id))]);
  expect(result).toMatchObject({ status: 'applied', applied: 300, excluded: { references: 100 } });
  expect(f.marked()).toEqual([...rules].sort());
  expect(result.cards).toHaveLength(200);
});

it('names protected explanations and tasks that would stay blocked, before anything is confirmed', async () => {
  const f = fixture(['Regel Münzen', 'Regel Steg', 'Tür klemmt', 'Beides Netz', 'Kompass']);
  const [rule, reviewed, door, both, compass] = f.ids as [string, string, string, string, string];
  f.reviewed(reviewed);
  insertManualRunDependency(f.store, door, rule);
  const { plan, confirm, row } = await propose(f);
  expect(plan.cardReferences).toBe(true);
  expect(row(rule)).toMatchObject({ kind: 'concept', waiting: [{ id: door, title: 'Tür klemmt' }] });
  expect(row(rule)).not.toHaveProperty('protected');
  expect(row(reviewed)).toMatchObject({ kind: 'concept', protected: 'reviewed' });
  expect(row(compass)).not.toHaveProperty('waiting');
  await expect(confirm([info(reviewed)])).rejects.toThrow();
  await expect(confirm([info(both)])).rejects.toThrow();
  await expect(confirm([info(compass)])).rejects.toThrow();
  await expect(confirm([info(rule, { after: [compass] })])).rejects.toThrow();
  expect(f.marked()).toEqual([]);
  // A person may decide that a proposed task only explains something.
  const choices = plan.suggestions.map(({ id, kind, timing, priority }) => ({ id, kind: id === compass ? 'reference' as const : kind!, timing: timing!, priority }));
  await confirm([info(rule), info(compass)], { choices });
  expect(f.marked()).toEqual([rule, compass].sort());
});

async function team(titles: string[]) {
  const f = fixture(titles);
  const owner = createTeamWorkspace(f.store.db, { projectId: f.projectId, workspaceName: 'Synthetic team', ownerName: 'Owner' });
  const server = new TeamCoordinatorHttp(f.store);
  const coordinatorUrl = await server.start();
  onTestFinished(() => server.close());
  const connect = (role: 'admin' | 'editor', request?: typeof fetch) => {
    const user = acceptTeamMemberInvite(f.store.db, createTeamMemberInvite(f.store.db, owner.credential, owner.workspaceId, role).secret, role);
    const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl, memberId: user.member.id, credential: user.credential }) } as never, {} as never, request);
    return { client, scope: { workspaceId: owner.workspaceId, projectId: f.projectId, expectedMemberId: user.member.id } };
  };
  return { f, connect };
}

it('lets a project admin mark explanations for the whole team, and nobody else', async () => {
  const { f, connect } = await team(['Regel Münzen', 'Tür klemmt', 'Regel Steg']);
  const [rule, door, jetty] = f.ids as [string, string, string];
  f.reviewed(jetty);
  const admin = connect('admin'), editor = connect('editor');
  const { plan, confirm, row } = await propose(f, admin.client, { workspaceId: admin.scope.workspaceId, expectedMemberId: admin.scope.expectedMemberId });
  expect(plan.cardReferences).toBe(true);
  expect(row(jetty)).toMatchObject({ protected: 'reviewed' });
  await expect(editor.client.projectPlanning(editor.scope, apply(plan.digest, [info(rule)]))).rejects.toThrow('not permitted');
  // The server decides again, whatever a changed app sends.
  await expect(admin.client.projectPlanning(admin.scope, apply(plan.digest, [task(door), info(jetty)]))).rejects.toThrow(TEAM_ORDER_LOCKED);
  expect([f.marked(), f.store.card(door).priority]).toEqual([[], 'medium']);
  await confirm([info(rule), task(door)]);
  expect(f.marked()).toEqual([rule]);
  expect(f.store.db.prepare('SELECT card_id, command, actor_id FROM team_card_commands ORDER BY command').all()).toEqual([
    { card_id: rule, command: 'card_reference', actor_id: admin.scope.expectedMemberId },
    { card_id: door, command: 'project_planning', actor_id: admin.scope.expectedMemberId }]);
  expect((await editor.client.cardReferences(editor.scope, { projectId: f.projectId, action: 'list' }))!.items.map(item => item.id)).toEqual([rule]);
});

it('offers no references on an older team server and sends none', async () => {
  const { f, connect } = await team(['Regel Münzen', 'Tür klemmt']);
  let writes = 0, checks = 0;
  const { client, scope } = connect('admin', async (target, init) => {
    if (String(target).endsWith('/card-references')) checks++;
    if (init?.method === 'POST' && String(init.body).includes('"apply"')) writes++;
    const response = await fetch(target, init);
    if (!String(target).endsWith('/v1/workspace')) return response;
    const payload = await response.json() as { protocolCapabilities: Record<string, unknown> };
    delete payload.protocolCapabilities.boardReferences;
    return Response.json(payload, { status: response.status });
  });
  const { plan, confirm } = await propose(f, client, { workspaceId: scope.workspaceId, expectedMemberId: scope.expectedMemberId });
  expect(plan.cardReferences).toBeUndefined();
  await expect(confirm([info(f.ids[0]!)])).rejects.toThrow();
  await expect(client.projectPlanning(scope, apply(plan.digest, [info(f.ids[0]!)]))).rejects.toThrow(PLANNING_CHANGED);
  expect([writes, checks]).toEqual([0, 0]);
});

it('keeps the finished proposal but offers no references if the check for protected work fails', async () => {
  const { f, connect } = await team(['Regel Münzen', 'Tür klemmt']);
  const { client, scope } = connect('admin');
  const [rule, door] = f.ids as [string, string];
  const { plan, confirm, row } = await propose(f, { projectPlanning: client.projectPlanning.bind(client), checkProjectPlanning: client.checkProjectPlanning.bind(client),
    cardReferences: async () => { throw Error('Synthetic connection loss'); } }, { workspaceId: scope.workspaceId, expectedMemberId: scope.expectedMemberId });
  expect(plan.cardReferences).toBeUndefined();
  expect(row(rule).kind).toBe('concept');
  await expect(confirm([info(rule)])).rejects.toThrow();
  await confirm([task(door)]);
  expect([f.marked(), f.store.card(door).priority]).toEqual([[], 'high']);
});

it('marks more cards than one check can cover', async () => {
  const f = fixture(['Tür klemmt', ...Array.from({ length: 510 }, (_, i) => 'Regel ' + String(i).padStart(3, '0'))]);
  f.reviewed(f.ids.at(-1)!);
  const { confirm, row } = await propose(f);
  expect(row(f.ids.at(-1)!)).toMatchObject({ protected: 'reviewed' });
  const rules = f.ids.slice(1, -1);
  expect(await confirm(rules.map(id => info(id)))).toMatchObject({ applied: 509, excluded: { references: 509 } });
  expect(f.marked()).toEqual([...rules].sort());
});

it('keeps the local way of taking a reference back', () => {
  const f = fixture(['Regel Münzen']);
  const [rule] = f.ids as [string];
  f.data(apply(f.data().digest, [info(rule)]));
  const { items } = localCardReferences(f.store, { projectId: f.projectId, action: 'list' });
  localCardReferences(f.store, { projectId: f.projectId, action: 'restore', confirmed: true, cards: items.map(({ id, stamp }) => ({ id, stamp })) });
  expect(f.data().cards).toMatchObject([{ id: rule, priority: 'medium' }]);
});
