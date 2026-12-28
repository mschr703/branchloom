import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { saveIdea } from '../../src/main/ideas';
import { setProjectRunPause } from '../../src/main/project-pause';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { projectPlanningData, PLANNING_CHANGED } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { setPlanningOnly } from '../../src/main/team-code-access';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { applyTeamWhiteboardMutation, previewTeamPlanBundle, previewTeamPlanRequest, readTeamWhiteboard,
  submitTeamPlanBundle, submitTeamPlanRequest } from '../../src/main/team-whiteboard';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  setTeamProjectAccess } from '../../src/main/team-workspace';
import { createWhiteboardNode } from '../../src/main/whiteboard';
import type { PlanningChange, PlanningEdit, ProjectPlanningRequest } from '../../src/shared/project-planning';
import { TEAM_ORDER_CYCLE, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../../src/shared/team-run-order';
import { MAX_WHITEBOARD_NODES } from '../../src/shared/whiteboard-board-map';

const read = { action: 'read', source: 'ideas' } as const;
const edit = (id: string, after: string[] = []): PlanningEdit => ({ id, priority: 'high', after });
const apply = (digest: string, columnId: string, edits: PlanningEdit[]) =>
  ({ action: 'apply', source: 'ideas', confirmed: true, reorder: true, digest, columnId, edits } as const);

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-ideas-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  const { db } = store;
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
  const columns = store.snapshot(projectId).columns;
  const todo = columns[0]!.id, review = columns[3]!.id, done = columns.at(-1)!.id;
  const owner = createTeamWorkspace(db, { projectId, workspaceName: 'Shared', ownerName: 'Owner' });
  const invite = (role: 'admin' | 'editor' | 'viewer') => acceptTeamMemberInvite(db,
    createTeamMemberInvite(db, owner.credential, owner.workspaceId, role, projectId).secret, role);
  const editor = invite('editor');
  const mutate = (operation: unknown) => applyTeamWhiteboardMutation(store, {
    projectId, credential: editor.credential, operation, mutationId: randomUUID(),
  });
  const draft = (title: string, shape = 'card') => mutate({
    kind: 'create-node', title, description: 'Shared description ' + title, x: 120, y: 120, shape,
  }).node!.id;
  const board = () => readTeamWhiteboard(store, { projectId, credential: owner.credential });
  const data = (change: PlanningChange = read, token = owner.credential) => projectPlanningData(store, projectId, change, token);
  return { store, db, projectId, todo, review, done, owner, invite, editor, mutate, draft, data, board };
}

it('rechecks the team member on manual transfer and sends only identifiers and confirmed edits to the coordinator', async () => {
  const { store, db, projectId, owner, invite, draft, todo, data } = fixture();
  const first = draft('Pilot A'), second = draft('Pilot B');
  const admin = invite('admin');
  const team = { workspaceId: owner.workspaceId, expectedMemberId: admin.member.id };
  const calls: PlanningChange[] = [];
  let revoke = true;
  const service = new ProjectPlanningService(store, {
    async projectPlanning(scope, change) {
      expect(scope).toEqual({ projectId, ...team });
      calls.push(change);
      if (revoke && change.action === 'apply') {
        setTeamProjectAccess(db, owner.credential, projectId, admin.member.id, 'read');
      }
      return data(change, admin.credential);
    },
    async checkProjectPlanning() { throw Error('Manual transfer has no model job'); },
  });
  onTestFinished(() => service.dispose());
  const request: ProjectPlanningRequest = { projectId, team, action: 'transfer', source: 'ideas', confirmed: true, columnId: todo,
    ideaIds: [second, first], digest: data(read, admin.credential).digest };
  await expect(service.handle(request)).rejects.toThrow('not permitted');
  expect(store.snapshot(projectId).cards).toEqual([]);
  expect(service.busy).toBe(false);
  revoke = false;
  setTeamProjectAccess(db, owner.credential, projectId, admin.member.id, 'edit');
  const digest = data(read, admin.credential).digest;
  await expect(service.handle({ ...request, digest })).resolves.toMatchObject({ status: 'applied', applied: 2, created: 2 });
  expect(calls.slice(-2)).toEqual([{ ...read, whole: true }, apply(digest, todo,
    [second, first].map(id => ({ id, priority: 'none', after: [] })))]);
  expect(store.snapshot(projectId).cards.map(c => c.title)).toEqual(['Pilot B', 'Pilot A']);
  expect(store.snapshot(projectId).sessions).toEqual([]);
});

it('only offers shared unbound text task drafts, without reading local ideas or superseding pending decisions', () => {
  const { store, db, projectId, owner, editor, draft, mutate, data, todo } = fixture();
  const one = draft('Shared task'), two = draft('Shared step', 'step');
  draft('Unrelated note', 'note');
  draft('Decision', 'decision');
  draft('Password: synthetic-example');
  const local = saveIdea(store, { projectId, title: 'Private idea', body: 'Private content', category: 'idea', turns: [] });
  const box = { projectId, title: 'Private box', x: 0, y: 0, planState: 'draft' as const };
  createWhiteboardNode(store, { ...box, reference: { kind: 'idea', ideaId: local.id } });
  createWhiteboardNode(store, { ...box, reference: { kind: 'folder', path: '.' } });
  createWhiteboardNode(store, { ...box, contentKind: 'checklist', shape: 'note' });
  const request = { credential: editor.credential, projectId, nodeId: draft('Pending'), targetColumnId: todo };
  const preview = previewTeamPlanRequest(store, request);
  submitTeamPlanRequest(store, { ...request, mutationId: randomUUID(),
    sourceRevision: preview.sourceRevision, previewToken: preview.previewToken });
  const sourceId = draft('Proposed first'), targetId = draft('Proposed second');
  const edgeId = mutate({ kind: 'create-edge', sourceId, targetId }).edge!.id;
  const bundle = { credential: editor.credential, projectId, sourceNodeId: sourceId, targetNodeId: targetId,
    edgeId, sourceColumnId: todo, targetColumnId: todo, dependency: 'source-before-target' as const };
  submitTeamPlanBundle(store, { ...bundle, mutationId: randomUUID(), previewToken: previewTeamPlanBundle(store, bundle).previewToken });
  const inventory = data();
  expect(new Set(inventory.cards.map(c => c.id))).toEqual(new Set([one, two]));
  expect(inventory.cards.every(c => c.columnId === 'ideas' && c.column === 'Whiteboard' && c.priority === 'none' && !c.after.length)).toBe(true);
  expect(inventory.excluded).toEqual({ archived: 0, completed: 0, locked: 9 });
  expect(JSON.stringify(inventory)).not.toMatch(/Private|password|Shared description/i);
  for (const id of [request.nodeId, sourceId, targetId, local.id])
    expect(() => data(apply(inventory.digest, todo, [edit(id)]))).toThrow(TEAM_ORDER_INVALID);
  expect(() => projectPlanningData(store, projectId, read)).toThrow('not permitted');
  expect(() => data(read, editor.credential)).toThrow('not permitted');
  expect(data(read, owner.credential)).toEqual(inventory);
  expect(db.prepare('SELECT 1 FROM cards').get()).toBeUndefined();
});

it('links only selected source IDs, retains text, maps dependencies to new cards and refuses replay across two profiles', async () => {
  const { store, db, projectId, todo, owner, invite, draft, board } = fixture();
  const a = draft('Same'), b = draft('Same'), c = draft('Implementation', 'step');
  const admin = invite('admin');
  const server = new TeamCoordinatorHttp(store);
  try {
    const coordinatorUrl = await server.start();
    const profile = (memberId: string, credential: string) => {
      const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl, memberId, credential }) } as never, {} as never);
      const scope = { projectId, workspaceId: owner.workspaceId, expectedMemberId: memberId };
      return { read: (change: PlanningChange = read) => client.projectPlanning(scope, change),
        check: (digest: string) => client.checkProjectPlanning(scope, digest, 'ideas') };
    };
    const host = profile(owner.owner.id, owner.credential), peer = profile(admin.member.id, admin.credential);
    const before = await peer.read();
    await peer.check(before.digest);
    expect((await host.read()).cards).toEqual(before.cards);
    expect(db.prepare('SELECT 1 FROM cards').get()).toBeUndefined();
    const command = apply(before.digest, todo, [edit(b), edit(c, [b])]);
    const saved = await peer.read(command);
    expect(saved.created).toBe(2);
    expect(saved.cards.map(x => x.id)).toEqual([a]);
    expect(saved.excluded.completed).toBe(2);
    expect((await host.read()).cards).toEqual(saved.cards);
    const nodes = board().nodes;
    const rows = store.snapshot(projectId).cards;
    expect(rows.map(card => [card.title, card.columnId, card.priority])).toEqual([['Same', todo, 'high'], ['Implementation', todo, 'high']]);
    expect(rows[1]!.description).toBe('Shared description Implementation');
    expect(nodes.find(n => n.id === a)).toMatchObject({ planState: 'draft', reference: null });
    for (const [i, id] of [b, c].entries()) expect(nodes.find(n => n.id === id)).toMatchObject({
      planState: 'accepted', reference: { kind: 'card', cardId: rows[i]!.id },
    });
    expect(db.prepare('SELECT child_card_id, prerequisite_card_id FROM card_run_dependencies').all()).toEqual([
      { child_card_id: rows[1]!.id, prerequisite_card_id: rows[0]!.id },
    ]);
    await expect(peer.read(command)).rejects.toThrow(PLANNING_CHANGED);
    await expect(peer.check(before.digest)).rejects.toThrow(PLANNING_CHANGED);
    await expect(host.read(apply((await host.read()).digest, todo, [edit(b)]))).rejects.toThrow(TEAM_ORDER_INVALID);
    expect(db.prepare('SELECT actor_id FROM team_whiteboard_promotions').pluck().all()).toEqual([admin.member.id, admin.member.id]);
    expect(db.prepare('SELECT 1 FROM sessions').get()).toBeUndefined();
    expect(db.prepare('SELECT 1 FROM team_agent_launches').get()).toBeUndefined();
  } finally { await server.close(); }
});

it('keeps a private conversation across team moves and a running queue, marks changed passages and stops on revoked access', async () => {
  const { store, db, projectId, owner, invite, draft, mutate, todo, review, data } = fixture();
  const first = draft('Pilot A'), second = draft('Pilot B'), unrelated = draft('Other');
  const card = store.createCard({ projectId, columnId: todo, title: 'Moving', description: '' });
  const admin = invite('admin'), team = { workspaceId: owner.workspaceId, expectedMemberId: admin.member.id };
  const server = new TeamCoordinatorHttp(store), coordinatorUrl = await server.start();
  onTestFinished(() => server.close());
  const requests: string[] = [];
  let older = false;
  const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl, memberId: admin.member.id, credential: admin.credential }) } as never,
    {} as never, async (url, init) => {
      if (String(url).endsWith('/project-planning')) requests.push(String(init?.body));
      const response = await fetch(url, init);
      if (!older || !String(url).endsWith('/v1/workspace')) return response;
      const payload = await response.json() as { protocolCapabilities: Record<string, unknown> };
      delete payload.protocolCapabilities.taskDraft;
      return Response.json(payload, { status: response.status });
    });
  const agent = store.saveAgent({ kind: 'codex', name: 'Manager', command: 'codex', args: [], enabled: true, model: 'test-model' });
  let during = () => {};
  const prompts: string[] = [];
  const service = new ProjectPlanningService(store, client, undefined, async (_agent, _signal, _schema, prompt, parse) => {
    prompts.push(prompt);
    during();
    return parse({ concept: 'Im Zug', question: 'Wohin?', tasks: [] });
  });
  onTestFinished(() => service.dispose());
  const scope = { projectId, team, source: 'ideas' } as const, ideaIds = [first, second];
  const prepare = () => service.handle({ ...scope, action: 'prepareTasks', ideaIds });
  const ask = async (change: () => void) => {
    const before = await prepare();
    during = change;
    return service.handle({ ...scope, action: 'draftTasks', ideaIds, agentId: agent.id, confirmed: true, requestId: randomUUID(),
      digest: before.digest, recipient: before.recipients![agent.id]!, text: before.taskText!, message: 'Private request' });
  };
  const moved = await ask(() => {
    store.moveCard({ id: card.id, columnId: review });
    mutate({ kind: 'update-node', id: unrelated, expectedRevision: 0, description: 'Unrelated' });
  });
  expect(moved).toMatchObject({ status: 'ready', canApply: true, digest: data(read, admin.credential).digest });
  expect(moved.taskChanges).toBeUndefined();
  const running = await ask(() => store.saveProjectQueue({ projectId, state: 'running', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null }));
  expect(running).toMatchObject({ status: 'ready', canPlan: true, canApply: false, taskPlan: { question: 'Wohin?' } });
  expect(running.taskChanges).toBeUndefined();
  expect(() => data(apply(running.digest, todo, [edit(first)]), admin.credential)).toThrow(TEAM_ORDER_LOCKED);
  const revised = await ask(() => mutate({ kind: 'update-node', id: second, expectedRevision: 0, description: 'Changed passage' }));
  expect(revised).toMatchObject({ status: 'ready', taskChanges: [second], recipients: {}, canApply: false });
  expect(JSON.stringify(revised)).not.toContain('Changed passage');
  expect(prompts.join()).not.toContain('Shared description Other');
  for (const local of [first, second, agent.id, 'Private request']) expect(requests.join()).not.toContain(local);
  older = true;
  expect(await prepare()).toMatchObject({ canPlan: false, canApply: false });
  expect(requests.at(-1)).not.toContain('taskDraft');
  older = false;
  const denied = await ask(() => setPlanningOnly(db, admin.member.id, true));
  expect(denied).toMatchObject({ status: 'stopped', canPlan: false, canApply: false });
  expect(denied.taskPlan).toBeUndefined();
  await expect(prepare()).rejects.toThrow();
  expect(data({ ...read, taskDraft: true }, admin.credential).canPlan).toBe(false);
  expect(() => data({ action: 'read', taskDraft: true })).toThrow(TEAM_ORDER_INVALID);
  expect(store.snapshot(projectId).cards).toHaveLength(1);
});

it('rejects stale drafts, changed destination state, unsafe targets, missing parents, cycles, and lost rights', () => {
  const { store, db, projectId, todo, review, done, owner, invite, draft, data, mutate } = fixture();
  const a = draft('One'), b = draft('Two');
  const admin = invite('admin');
  const before = data();
  mutate({ kind: 'update-node', id: b, expectedRevision: 0, description: 'Changed since preview' });
  expect(() => data(apply(before.digest, todo, [edit(b)]))).toThrow(PLANNING_CHANGED);
  const current = data();
  db.prepare('UPDATE columns SET auto_start=1 WHERE id=?').run(review);
  expect(() => data(apply(current.digest, review, [edit(a)]))).toThrow(PLANNING_CHANGED);
  const fresh = data();
  expect(fresh.ideaColumns?.some(col => col.id === done || col.id === review)).toBe(false);
  for (const id of [done, review, randomUUID()])
    expect(() => data(apply(fresh.digest, id, [edit(a)]))).toThrow(TEAM_ORDER_INVALID);
  expect(() => data(apply(fresh.digest, todo, [edit(a, [b])]))).toThrow(TEAM_ORDER_INVALID);
  expect(() => data(apply(fresh.digest, todo, [edit(a, [b]), edit(b, [a])]))).toThrow(TEAM_ORDER_CYCLE);
  const own = data(read, admin.credential);
  expect(() => data(apply(own.digest, todo, [edit(a)]))).toThrow(PLANNING_CHANGED);
  setTeamProjectAccess(db, owner.credential, projectId, admin.member.id, 'read');
  expect(() => data(apply(own.digest, todo, [edit(a)]), admin.credential)).toThrow('not permitted');
  revokeTeamMember(db, owner.credential, admin.member.id);
  expect(() => data(read, admin.credential)).toThrow();
  setProjectRunPause(store, { projectId, paused: true });
  expect(data()).toMatchObject({ canPlan: false, canApply: false });
  expect(() => data(apply(fresh.digest, todo, [edit(a)]))).toThrow(TEAM_ORDER_LOCKED);
  setProjectRunPause(store, { projectId, paused: false });
  db.prepare("INSERT INTO project_queues (project_id,state,updated_at) VALUES (?,'running',?)").run(projectId, 'earlier');
  expect(() => data(apply(data().digest, todo, [edit(a)]))).toThrow(TEAM_ORDER_LOCKED);
  expect(db.prepare('SELECT 1 FROM cards').get()).toBeUndefined();
});

it('rolls back cards, draft links, receipts and the Whiteboard revision on a late failure', () => {
  const { db, draft, data, board, todo } = fixture();
  const a = draft('First'), b = draft('Second');
  const original = board(), preview = data();
  db.exec("CREATE TRIGGER reject_late_edge BEFORE INSERT ON card_run_dependencies BEGIN SELECT RAISE(ABORT,'rollback'); END");
  expect(() => data(apply(preview.digest, todo, [edit(a), edit(b, [a])]))).toThrow('rollback');
  expect(board()).toEqual(original);
  expect(data()).toEqual(preview);
  expect(db.prepare('SELECT 1 FROM cards').get()).toBeUndefined();
  expect(db.prepare('SELECT 1 FROM team_whiteboard_promotions').get()).toBeUndefined();
});

it('retains the source of every promoted draft beyond the team board page', () => {
  const { store, db, projectId, data, todo } = fixture();
  db.transaction(() => {
    for (let i = 0; i < MAX_WHITEBOARD_NODES; i++) createWhiteboardNode(store, {
      projectId, title: 'Draft ' + i, planState: 'draft', x: 0, y: 0,
    });
  })();
  const before = data();
  expect(before.cards).toHaveLength(MAX_WHITEBOARD_NODES);
  const edits = before.cards.map(({ id }, i) => edit(id, i ? [before.cards[i - 1]!.id] : []));
  const after = data(apply(before.digest, todo, edits));
  expect(after.created).toBe(MAX_WHITEBOARD_NODES);
  expect(after.excluded.completed).toBe(MAX_WHITEBOARD_NODES);
  expect(after.cards).toEqual([]);
  expect(db.prepare('SELECT COUNT(DISTINCT card_id) FROM team_whiteboard_promotions').pluck().get()).toBe(MAX_WHITEBOARD_NODES);
  expect(db.prepare('SELECT COUNT(*) FROM card_run_dependencies').pluck().get()).toBe(MAX_WHITEBOARD_NODES - 1);
}, 30_000);

it('plans a draft from a sub-board like any other, and leaves the sub-board itself out', () => {
  const { store, projectId, mutate, data, todo, owner } = fixture();
  const board = mutate({ kind: 'create-node', title: 'Pilot board', x: 0, y: 0, subBoard: true }).node!.id;
  const inner = mutate({ kind: 'create-node', title: 'Pilot inside', x: 0, y: 0, boardId: board }).node!.id;
  const before = data();
  expect(before).toMatchObject({ cards: [{ id: inner, title: 'Pilot inside' }], excluded: { locked: 0 } });
  data(apply(before.digest, todo, [edit(inner)]));
  expect(store.snapshot(projectId).cards).toMatchObject([{ title: 'Pilot inside' }]);
  // The box stays on its level and now stands for the card.
  expect(readTeamWhiteboard(store, { projectId, credential: owner.credential, levels: true }).nodes.find(node => node.id === inner))
    .toMatchObject({ boardId: board, planState: 'accepted', reference: { kind: 'card' } });
});
