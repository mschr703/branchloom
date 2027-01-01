import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { createCardSplit, previewCardSplit } from '../../src/main/card-split';
import { holdSessionUntilExit, releaseExitedSession } from '../../src/main/local-session-occupancy';
import { cardRunGate, insertManualRunDependency } from '../../src/main/parallel-runs';
import { setProjectRunPause } from '../../src/main/project-pause';
import { PLANNING_CHANGED, projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, changeTeamMemberRole, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamProjectAccess } from '../../src/main/team-workspace';
import type { PlanningChange, PlanningEdit } from '../../src/shared/project-planning';
import { TEAM_ORDER_CYCLE, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../../src/shared/team-run-order';

const edit = (id: string, after: string[] = [], priority: PlanningEdit['priority'] = 'high'): PlanningEdit =>
  ({ id, priority, after });
const apply = (digest: string, edits: PlanningEdit[], reorder = false) =>
  ({ action: 'apply' as const, confirmed: true as const, digest, edits, reorder });
const read = { action: 'read' as const };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-planning-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
  const columns = store.snapshot(projectId).columns;
  const todo = columns[0]!.id, review = columns[3]!.id, done = columns.at(-1)!.id;
  const card = (title: string, columnId = todo) => store.createCard({
    projectId, title, columnId, description: 'Private details stay on the host',
  }).id;
  const a = card('First'), b = card('Middle'), c = card('Third');
  const data = (change: PlanningChange = read) => projectPlanningData(store, projectId, change);
  const revision = (id: string) => store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(id);
  return { store, db: store.db, projectId, todo, review, done, card, a, b, c, data, revision };
}

it('retains existing links and selected positions across columns without launching work or changing unrelated evidence', () => {
  const { store, db, card, a, b, c, data, review, revision } = fixture();
  const d = card('Fourth', review), e = card('Fifth', review);
  db.prepare('UPDATE columns SET auto_start=1 WHERE id=?').run(review);
  db.prepare('UPDATE cards SET position=12 WHERE id=?').run(c);
  insertManualRunDependency(store, c, b);
  const before = data();
  const original = store.card(b);
  const command = apply(before.digest, [edit(e, [], 'none'), edit(c, [a]), edit(a), edit(d, [b], 'none')], true);
  const saved = data(command);
  expect(saved.cards.map(x => x.id)).toEqual([c, b, a, e, d]);
  expect([...saved.cards[0]!.after].sort()).toEqual([a, b].sort());
  expect(saved.cards.at(-1)!.after).toEqual([b]);
  expect(store.card(a).position).toBe(12);
  expect(store.card(c).priority).toBe('high');
  expect(store.card(b)).toEqual(original);
  expect([revision(a), revision(b), revision(c), revision(d), revision(e)]).toEqual([1, 0, 1, 1, 0]);
  expect(db.prepare('SELECT * FROM sessions').all()).toEqual([]);
  expect(db.prepare('SELECT * FROM team_agent_launches').all()).toEqual([]);
  expect(db.prepare('SELECT * FROM card_column_events').all()).toEqual([]);
  expect(() => data(command)).toThrow(PLANNING_CHANGED);
  expect(data(apply(saved.digest, [edit(a), edit(c)]))).toEqual(saved);
});

it('excludes each inactive card once and protects both ends of a proposed link, including a pending local exit', () => {
  const { store, db, card, a, b, c, data, done, projectId } = fixture();
  const archived = card('Archived'), completed = card('Completed'), terminal = card('Terminal', done);
  db.prepare('UPDATE cards SET archived_at=?, completed_at=? WHERE id=?').run('earlier', 'earlier', archived);
  db.prepare('UPDATE cards SET completed_at=? WHERE id=?').run('earlier', completed);
  db.prepare("INSERT INTO workflows VALUES (?,?,?,?,'[]','paused',0,?,?)")
    .run(randomUUID(), projectId, 'Paused', JSON.stringify([b]), 'earlier', 'earlier');
  const session = store.createSession({ cardId: c, agentId: store.agents()[0]!.id });
  const first = data();
  expect(first.excluded).toEqual({ archived: 1, completed: 2, locked: 2 });
  expect(first.cards.map(item => item.id)).toEqual([a]);
  for (const id of [b, c, archived, completed, terminal, randomUUID()]) {
    expect(() => data(apply(first.digest, [edit(id)]))).toThrow();
    expect(() => data(apply(first.digest, [edit(a, [id])]))).toThrow();
  }
  holdSessionUntilExit(db, session.id);
  store.finishSession(session.id, 'stopped', null);
  expect(data().excluded.locked).toBe(2);
  releaseExitedSession(db, session.id);
  expect(data().excluded.locked).toBe(1);
  expect(() => data(apply(first.digest, [edit(a)]))).toThrow(PLANNING_CHANGED);
});

it('rejects invalid batches and cycles across selected cards, splits and invisible prerequisites before writing', () => {
  const { store, db, a, b, c, data, card, done } = fixture();
  const through = card('Previous', done);
  db.prepare('INSERT INTO card_splits (id,parent_card_id,child_card_id,depends_on_card_id,position,created_at) VALUES (?,?,?,?,0,?)')
    .run(randomUUID(), b, through, a, 'earlier');
  insertManualRunDependency(store, c, through);
  const before = data();
  const command = apply(before.digest, [edit(b), edit(a, [c])]);
  expect(() => data(command)).toThrow(TEAM_ORDER_CYCLE);
  expect(() => data(apply(before.digest, [edit(a, [b]), edit(b, [a])]))).toThrow(TEAM_ORDER_CYCLE);
  for (const edits of [[edit(a), edit(a)], [edit(a, [b, b])], [edit(b, [b])], [edit(c, [through])], []])
    expect(() => data(apply(before.digest, edits))).toThrow(TEAM_ORDER_INVALID);
  expect(() => data({ ...command, confirmed: false } as never)).toThrow(TEAM_ORDER_INVALID);
  expect(data()).toEqual(before);
  expect(() => data(apply(before.digest, [edit(b, [a]), edit(c)]))).toThrow('Für die Teilkarte „Previous“ gibt es schon ein Ergebnis.');
  expect(data()).toEqual(before);
  db.exec(`CREATE TRIGGER reject_late_change BEFORE UPDATE ON cards WHEN OLD.title='Third'
    AND EXISTS (SELECT 1 FROM cards WHERE title='Middle' AND priority='high')
    AND EXISTS (SELECT 1 FROM card_run_dependencies d JOIN cards p ON p.id=d.prerequisite_card_id
      WHERE d.child_card_id=OLD.id AND p.title='First')
    BEGIN SELECT RAISE(ABORT,'rollback'); END`);
  expect(() => data(apply(before.digest, [edit(b), edit(c, [a])]))).toThrow('rollback');
  expect(data()).toEqual(before);
});

function splitMiddle({ store, b, todo }: ReturnType<typeof fixture>, predecessors: (number | null)[]) {
  const input = { cardId: b, columnId: todo, items: predecessors.map((dependsOnIndex, index) =>
    ({ title: `T${index + 1}`, description: '', dependsOnIndex })) };
  return createCardSplit(store, { ...input, token: previewCardSplit(store, input).token, confirm: true }).cards;
}

it.each(['direct', 'batch'])('rejects a local plan cycle through a split card and rolls back every edit (%s)', kind => {
  const f = fixture();
  const [first, last] = splitMiddle(f, [null, 0]);
  const before = f.data();
  // The saved edges alone form a chain. Replacing the original by its last part closes the cycle.
  const edits = kind === 'direct' ? [edit(first!.id, [f.b])] : [edit(first!.id, [f.c]), edit(f.c, [f.b])];
  expect(() => f.data(apply(before.digest, edits))).toThrow('Diese Abhängigkeit würde über eine Teilkarte einen Zyklus erzeugen.');
  expect(f.data()).toEqual(before);
  expect(f.db.prepare('SELECT * FROM card_run_dependencies').all()).toEqual([]);
  expect(cardRunGate(f.store, first!.id).dependencies).toEqual([]);
  expect(cardRunGate(f.store, last!.id).dependencies.map(item => item.prerequisiteCardId)).toEqual([first!.id]);
});

it('counts parallel ends of a split card in a local plan and saves only the original link', () => {
  const f = fixture();
  const ends = splitMiddle(f, Array<number | null>(8).fill(null));
  const extra = f.card('X');
  const before = f.data();
  expect(() => f.data(apply(before.digest, [edit(f.c, [f.b, extra])])))
    .toThrow('Eine Karte kann auch nach der Aufteilung höchstens acht Vorgänger haben.');
  expect(f.data()).toEqual(before);
  expect(f.db.prepare('SELECT * FROM card_run_dependencies').all()).toEqual([]);
  const saved = f.data(apply(before.digest, [edit(f.c, [f.b])]));
  expect(saved.cards.find(card => card.id === f.c)?.after).toEqual([f.b]);
  expect(f.db.prepare('SELECT child_card_id, prerequisite_card_id FROM card_run_dependencies').all())
    .toEqual([{ child_card_id: f.c, prerequisite_card_id: f.b }]);
  const gate = cardRunGate(f.store, f.c);
  expect(gate.canStart).toBe(false);
  expect(gate.dependencies.map(item => item.prerequisiteCardId).sort()).toEqual(ends.map(card => card.id).sort());
});

it('detects changes outside the selection, including edge-only changes and short-lived sessions, and blocks paused or queued writes', () => {
  const { store, db, projectId, a, b, c, data } = fixture();
  const preview = () => apply(data().digest, [edit(a)]);
  const edge = preview();
  insertManualRunDependency(store, c, b);
  expect(() => data(edge)).toThrow(PLANNING_CHANGED);
  const run = preview();
  const session = store.createSession({ cardId: c, agentId: store.agents()[0]!.id });
  store.finishSession(session.id, 'exited', 0);
  expect(() => data(run)).toThrow(PLANNING_CHANGED);
  const position = preview();
  store.reorderCard({ id: b, direction: 'down' });
  expect(() => data(position)).toThrow(PLANNING_CHANGED);
  setProjectRunPause(store, { projectId, paused: true });
  expect(data()).toMatchObject({ canPlan: false, canApply: false });
  expect(() => data(preview())).toThrow(TEAM_ORDER_LOCKED);
  setProjectRunPause(store, { projectId, paused: false });
  db.prepare("INSERT INTO project_queues (project_id,state,updated_at) VALUES (?,'running',?)").run(projectId, 'earlier');
  expect(data()).toMatchObject({ canPlan: false, canApply: false });
  expect(() => data(preview())).toThrow(TEAM_ORDER_LOCKED);
  expect(store.card(a).priority).toBe('none');
});

it('rolls back ambiguous legacy positions and preserves workflow predecessors across a running round', () => {
  const { db, projectId, a, b, data } = fixture();
  db.prepare('UPDATE cards SET position=1').run();
  const before = data();
  expect(() => data(apply(before.digest, before.cards.map(c => edit(c.id)).reverse(), true))).toThrow(PLANNING_CHANGED);
  expect(data()).toEqual(before);
  const run = randomUUID(), parent = randomUUID(), child = randomUUID();
  const flow = db.prepare("INSERT INTO workflows VALUES (?,?,?,?,'[]','draft',0,?,?)");
  const member = db.prepare("INSERT INTO workflow_plan_members VALUES (?,?,?,'Task','Title','[]',?)");
  for (const [workflow, cardId, after] of [[parent, a, []], [child, b, [parent]]] as const) {
    flow.run(workflow, projectId, 'Step', JSON.stringify([cardId]), 'earlier', 'earlier');
    member.run(workflow, run, cardId, JSON.stringify(after));
  }
  const draft = data();
  expect(draft.cards.find(card => card.id === b)?.after).toEqual([a]);
  expect(() => data(apply(draft.digest, [edit(a, [b])]))).toThrow(TEAM_ORDER_CYCLE);
  db.prepare("INSERT INTO workflow_rounds (id, project_id, run_id, started_at, limits_json) VALUES (?,?,?,?,'{}')")
    .run(randomUUID(), projectId, run, 'earlier');
  expect(data().excluded.locked).toBe(2);
  expect(() => data(apply(draft.digest, [edit(a)]))).toThrow(PLANNING_CHANGED);
});

async function teamFixture() {
  const local = fixture();
  const { store, db, projectId } = local;
  const owner = createTeamWorkspace(db, { projectId, workspaceName: 'Synthetic team', ownerName: 'Owner' });
  const workspaceId = owner.workspaceId;
  const server = new TeamCoordinatorHttp(store);
  const coordinatorUrl = await server.start();
  const connect = (memberId: string, credential: string) => {
    const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl, memberId, credential }) } as never, {} as never);
    const scope = { workspaceId, projectId, expectedMemberId: memberId };
    return { client, scope, memberId,
      get: (change: PlanningChange = read) => client.projectPlanning(scope, change),
      check: (digest: string) => client.checkProjectPlanning(scope, digest) };
  };
  const invite = (role: 'admin' | 'editor' | 'viewer') => {
    const invitation = createTeamMemberInvite(db, owner.credential, workspaceId, role);
    const user = acceptTeamMemberInvite(db, invitation.secret, role);
    return connect(user.member.id, user.credential);
  };
  return { ...local, owner, host: connect(owner.owner.id, owner.credential), invite, server, coordinatorUrl };
}

it('rechecks rights, project pause and identity for the inventory, a short check and confirmation', async () => {
  const { store, db, data, projectId, server, invite, host, owner, a, b, c } = await teamFixture();
  try {
    const admin = invite('admin'), guest = invite('viewer'), editor = invite('editor');
    expect(() => data()).toThrow('not permitted');
    await expect(guest.get()).rejects.toThrow('not permitted');
    const grant = db.prepare('INSERT INTO team_project_capability_grants (project_id, member_id, capability) VALUES (?,?,?)');
    for (const right of ['accept_plan', 'manage_task', 'start_agent']) grant.run(projectId, editor.memberId, right);
    await expect(editor.get()).rejects.toThrow('not permitted');
    const initial = await admin.get();
    expect(initial.cards).toHaveLength(3);
    expect(JSON.stringify(initial)).not.toContain('Private details');
    expect(() => data(apply(initial.digest, [edit(a)]))).toThrow('not permitted');
    await admin.check(initial.digest);
    await expect(host.client.projectPlanning(admin.scope, read)).rejects.toThrow('not permitted');
    await expect(host.check(initial.digest)).rejects.toThrow(PLANNING_CHANGED);
    const saved = await admin.get(apply(initial.digest, [edit(c, [a]), edit(a)], true));
    expect(saved.cards.map(x => x.id)).toEqual([c, b, a]);
    expect((await host.get()).cards).toEqual(saved.cards);
    await expect(admin.check(initial.digest)).rejects.toThrow(PLANNING_CHANGED);
    await expect(admin.get(apply(initial.digest, [edit(b)]))).rejects.toThrow(PLANNING_CHANGED);
    await expect(admin.get(apply(saved.digest, [edit(a, [c])]))).rejects.toThrow(TEAM_ORDER_CYCLE);
    setProjectRunPause(store, { projectId, paused: true });
    expect(await admin.get()).toMatchObject({ canPlan: false, canApply: false });
    await expect(admin.check(saved.digest)).rejects.toThrow(TEAM_ORDER_LOCKED);
    await expect(admin.get(apply(saved.digest, [edit(b)]))).rejects.toThrow(TEAM_ORDER_LOCKED);
    setProjectRunPause(store, { projectId, paused: false });
    setTeamProjectAccess(db, owner.credential, projectId, admin.memberId, 'read');
    await expect(admin.get()).rejects.toThrow('not permitted');
    await expect(admin.check(saved.digest)).rejects.toThrow('not permitted');
    setTeamProjectAccess(db, owner.credential, projectId, admin.memberId, 'edit');
    const digest = (await admin.get()).digest;
    changeTeamMemberRole(db, { credential: owner.credential, memberId: admin.memberId, role: 'editor',
      expectedRevision: 0, mutationId: randomUUID() });
    await expect(admin.get(apply(digest, [edit(b)]))).rejects.toThrow('not permitted');
    revokeTeamMember(db, owner.credential, admin.memberId);
    await expect(admin.check(digest)).rejects.toThrow();
    expect(store.card(b).priority).toBe('none');
  } finally { await server.close(); }
});

it('honours remote reservations and pending launches and screens complete titles before truncation', async () => {
  const { store, db, projectId, server, host, owner, a, b, c } = await teamFixture();
  try {
    store.updateCard({ id: c, title: 'Topic '.repeat(24) + 'sk-' + 'x'.repeat(28) });
    const before = await host.get();
    expect(before.cards.find(card => card.id === c)?.title).toBe('[Sensitive title hidden]');
    db.prepare(`INSERT INTO team_member_runs (id, workspace_id, project_id, card_id, actor_id, device_id,
      mutation_id, card_revision, base_commit, card_title, card_brief, state, created_at, expires_at, updated_at)
      VALUES (?,?,?,?,?,?,?,0,'','Test','Private briefing','reserved',?,?,?)`).run(randomUUID(), owner.workspaceId,
        projectId, a, owner.owner.id, randomUUID(), randomUUID(), 'earlier', '2999-01-01T00:00:00.000Z', 'earlier');
    db.prepare(`INSERT INTO team_agent_launches (workspace_id,mutation_id,project_id,card_id,agent_id,state,created_at)
      VALUES (?,?,?,?,?,'pending',?)`).run(owner.workspaceId, randomUUID(), projectId, b, randomUUID(), 'earlier');
    await expect(host.check(before.digest)).rejects.toThrow(PLANNING_CHANGED);
    const now = await host.get();
    expect(now.cards.map(card => card.id)).toEqual([c]);
    expect(now.excluded.locked).toBe(2);
    await expect(host.get(apply(now.digest, [edit(c, [a])]))).rejects.toThrow(TEAM_ORDER_INVALID);
    await expect(host.get(apply(now.digest, [edit(b)]))).rejects.toThrow(TEAM_ORDER_INVALID);
    db.prepare("UPDATE team_member_runs SET expires_at='2001-01-01T00:00:00.000Z' WHERE card_id=?").run(a);
    expect((await host.get()).excluded.locked).toBe(1);
    expect(db.prepare('SELECT * FROM team_card_commands WHERE project_id=?').all(projectId)).toEqual([]);
  } finally { await server.close(); }
});

it('never sends private fields or malformed edits, and rejects extra fields or substituted check receipts from the server', async () => {
  const scope = { projectId: randomUUID(), expectedMemberId: randomUUID(), workspaceId: randomUUID() };
  let connections = 0;
  const client = new TeamRemoteClient({ get: async () => {
    connections++;
    return { memberId: scope.expectedMemberId, credential: 'a'.repeat(43), coordinatorUrl: 'http://127.0.0.1:4555' };
  } } as never, {} as never, async () => Response.json({ digest: 'c'.repeat(64), secret: 'private' }));
  const command = apply('a'.repeat(64), [edit(randomUUID())]);
  for (const change of [{ ...read, goal: 'private' }, { ...command, agentId: randomUUID() },
    { ...command, edits: [{ ...command.edits[0], reason: 'private' }] },
    { ...command, edits: [{ ...command.edits[0], priority: 'invalid' }] },
    { ...command, edits: [{ ...command.edits[0], after: [{ private: 'text' }] }] }])
    await expect(client.projectPlanning(scope, change as never)).rejects.toThrow(TEAM_ORDER_INVALID);
  await expect(client.checkProjectPlanning(scope, 'invalid')).rejects.toThrow(TEAM_ORDER_INVALID);
  expect(connections).toBe(0);
  await expect(client.projectPlanning(scope, read)).rejects.toThrow(TEAM_ORDER_INVALID);
  await expect(client.checkProjectPlanning(scope, command.digest)).rejects.toThrow(TEAM_ORDER_INVALID);
});

it('transfers all 5,000 active team cards and applies a full multilingual batch with eight predecessors per eligible card', async () => {
  const { db, projectId, todo, host, server, card } = await teamFixture();
  try {
    const insert = db.prepare(`INSERT INTO cards (id, project_id, column_id, title, description, position, created_at, updated_at)
      VALUES (?, ?, ?, ?, '', ?, 'earlier', 'earlier')`);
    db.transaction(() => {
      for (let i = 3; i < 5000; i++) insert.run(randomUUID(), projectId, todo, '設計'.repeat(76) + i, i);
    })();
    const before = await host.get();
    expect(before.cards).toHaveLength(5000);
    expect(Buffer.byteLength(JSON.stringify(before))).toBeGreaterThan(2 * 1024 * 1024);
    await host.check(before.digest);
    const ids = before.cards.map(x => x.id);
    const edits = ids.map((id, i) => edit(id, ids.slice(Math.max(0, i - 8), i), 'urgent'));
    const command = apply(before.digest, edits);
    expect(Buffer.byteLength(JSON.stringify(command))).toBeGreaterThan(1_900_000);
    const saved = await host.get(command);
    expect(saved.cards).toHaveLength(5000);
    expect(saved.cards.at(-1)).toMatchObject({ id: ids.at(-1), priority: 'urgent' });
    expect(saved.cards.at(-1)!.after).toHaveLength(8);
    await expect(host.get(apply(saved.digest, [edit(ids[0]!, [ids.at(-1)!])]))).rejects.toThrow(TEAM_ORDER_CYCLE);
    await expect(host.get(apply(saved.digest, [edit(ids.at(-1)!, [ids[0]!])]))).rejects.toThrow(TEAM_ORDER_INVALID);
    card('Over limit');
    await expect(host.get()).rejects.toThrow(TEAM_ORDER_INVALID);
  } finally { await server.close(); }
}, 30_000);
