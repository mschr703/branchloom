import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { approveCardDependency, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { agreementHold } from '../../src/main/card-releases';
import { releaseTeamCards } from '../../src/main/team-card-releases';
import { TEAM_RELEASE_AGREEMENT } from '../../src/shared/team-card-releases';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace } from '../../src/main/team-hosted-accounts';
import { checkedBoard } from '../../src/main/team-remote-client';
import { coordinationForCard, postTeamCoordination, readTeamRunCoordination, saveTeamCoordination } from '../../src/main/team-coordination';
import { readTeamMemberReviewRoute, saveTeamMemberReviewRoute } from '../../src/main/team-member-review-route';
import { assertTeamRunReady, teamRunGate, teamRunGates } from '../../src/main/team-run-gate';
import { hasSupersededInput } from '../../src/main/team-run-handoff';
import { managerGroupResult } from '../../src/main/team-manager-results';
import { acceptTeamMemberInvite, changeTeamAgentBase, claimTeamMemberRun, createTeamMemberInvite, createTeamWorkspace,
  reportTeamMemberRun, reserveTeamMemberRun, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { TeamManagerProof } from '../../src/shared/team-manager-coordination';
import { checkedTeamRunGate, TEAM_RUN_BLOCKED, TEAM_RUN_READY, TEAM_RUN_WAITING } from '../../src/shared/team-run-gate';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-order-'));
  const file = join(root, 'team.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const path = join(root, 'project');
  mkdirSync(path);
  const projectId = store.createProject({ name: 'Hosted synthetic', path }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic', projectId, ownerName: 'Owner' });
  const { workspaceId, credential } = owner;
  const base = (expectedRevision = 0) => changeTeamAgentBase(store, credential, projectId, true,
    { kind: 'commit', commit: 'a'.repeat(40), expectedRevision });
  base();
  const columns = store.snapshot(projectId).columns;
  const columnId = columns.find(column => column.name === 'Executing')!.id;
  const create = (title: string) => store.createCard({ title, projectId, columnId, description: 'private task' }).id;
  const parent = create('Producer'), child = create('Consumer');
  setCardRunDependencies(store, { cardId: child, prerequisiteCardIds: [parent] });
  const revision = (id: string) => (store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
    .get(id) as { revision: number }).revision;
  const reserve = (cardId = parent, actor = credential) => {
    const request = { credential: actor, projectId, cardId, deviceId: randomUUID(), mutationId: randomUUID(),
      expectedRevision: revision(cardId), coordinationVersion: 1 };
    const { run, coordination } = reserveTeamMemberRun(store, request, new Date(), true);
    return { credential: actor, projectId, deviceId: run.deviceId, runId: run.id, coordination };
  };
  const begin = (cardId = parent, actor = credential, running = true) => {
    const claim = reserve(cardId, actor);
    expect(claimTeamMemberRun(store, claim, true).claimed).toBe(true);
    if (running) reportTeamMemberRun(store, { ...claim, state: 'running' });
    return claim;
  };
  const finish = (claim: ReturnType<typeof begin>, managerProof?: TeamManagerProof) =>
    reportTeamMemberRun(store, { ...claim, state: 'succeeded', exitCode: 0, changedPaths: ['map.json'], managerProof });
  const gate = (card = child) => teamRunGate(store, projectId, card, true);
  const ready = () => assertTeamRunReady(store, projectId, child, true);
  const group = { credential, workspaceId, projectId, cardId: parent, cardIds: [parent, child],
    groupId: null, expectedRevision: 0, agreement: 'Use JSON.' };
  return { get store() { return store; }, projectId, owner, parent, child, group, create, revision,
    base, gate, ready, reserve, begin, finish, restart() { store.close(); store = new StudioStore(file); } };
}

it('blocks until the latest hosted producer succeeds, preserves that exact link on restart and invalidates a later failure', () => {
  const f = fixture();
  expect(f.gate(f.parent)).toEqual({ cardId: f.parent, canStart: true, dependencies: [] });
  expect(f.ready).toThrow(TEAM_RUN_BLOCKED);
  const run = f.begin();
  expect(f.gate().dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.active);
  f.finish(run);
  f.restart();
  const gate = f.gate();
  expect(gate).toEqual({ cardId: f.child, canStart: true, dependencies: [
    { prerequisiteCardId: f.parent, runId: run.runId, source: 'manual', status: 'member', detail: TEAM_RUN_READY.member },
  ] });
  expect(checkedTeamRunGate(gate, f.child)).toEqual(gate);
  expect(JSON.stringify(gate)).not.toMatch(/private|map.json|Producer/);
  expect(f.ready).not.toThrow();
  const replacement = f.begin();
  reportTeamMemberRun(f.store, { ...replacement, state: 'failed', exitCode: 1 });
  f.finish(run);
  expect(f.gate().dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.failed);
  expect(f.ready).toThrow(TEAM_RUN_BLOCKED);
});

it('does not trust an isolated success, old unbound evidence or an edited card or planning date', () => {
  const f = fixture();
  f.finish(f.begin(f.parent, f.owner.credential, false));
  expect(f.gate().dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.unverified);
  f.finish(f.begin());
  f.store.db.prepare('DELETE FROM team_member_start_scopes').run();
  expect(f.gate().dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.unverified);
  f.finish(f.begin());
  f.store.updateCard({ id: f.parent, plannedDueDate: '2027-01-21' });
  expect(f.gate().dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.changed);
  f.finish(f.begin());
  expect(f.gate().canStart).toBe(true);
  f.store.updateCard({ id: f.parent, title: 'Revised' });
  expect(f.ready).toThrow(TEAM_RUN_BLOCKED);
});

it('rechecks the actual start right and base revision even if the same commit is chosen again', () => {
  const f = fixture();
  const member = acceptTeamMemberInvite(f.store.db,
    createTeamMemberInvite(f.store.db, f.owner.credential, f.owner.workspaceId, 'developer').secret, 'Member');
  const grant = (yes: boolean) => setTeamCapabilityGrant(f.store.db, f.owner.credential,
    f.projectId, member.member.id, 'start_agent', yes);
  grant(true);
  f.finish(f.begin(f.parent, member.credential));
  expect(f.gate().canStart).toBe(true);
  grant(false);
  expect(f.gate().dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.access);
  f.finish(f.begin());
  f.base(1);
  expect(f.gate().dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.base);
});

it('requires this producer’s own field receipt without waiting for its consumer, then notices group removal', () => {
  const f = fixture();
  const check = { kind: 'json-fields' as const, mappingCardId: f.parent, mappingFile: 'map.json',
    recordsCardId: f.child, recordsFile: 'records.json' };
  const group = saveTeamCoordination(f.store, { ...f.group, check, expectedMessages: 0,
    expectedCards: { [f.parent]: f.revision(f.parent), [f.child]: f.revision(f.child) } }).group!;
  f.finish(f.begin());
  expect(f.gate().dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.proof);
  f.finish(f.begin(), { role: 'mapping', issue: null, digest: 'c'.repeat(64), keys: ['a'.repeat(64)] });
  expect(f.gate().canStart).toBe(true);
  saveTeamCoordination(f.store, { ...f.group, groupId: group.id, expectedRevision: group.revision, remove: true,
    agreement: '', cardIds: [] });
  expect(f.gate().dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.agreement);
  f.finish(f.begin());
  expect(f.gate().canStart).toBe(true);
});

it.each([false, true])('checks unanswered and unfetched questions for the exact run, fetch = %s', fetched => {
  const f = fixture();
  const peer = f.create('Peer');
  const group = saveTeamCoordination(f.store, { ...f.group, cardIds: [f.parent, peer] }).group!;
  const producer = f.begin(), partner = f.begin(peer);
  const target = { ...producer, workspaceId: f.owner.workspaceId, cardId: f.parent, groupId: group.id, revision: group.revision };
  const question = postTeamCoordination(f.store, { ...target, mutationId: randomUUID(), kind: 'question', text: 'Field?' });
  postTeamCoordination(f.store, { ...target, ...partner, cardId: peer, kind: 'answer', text: 'Quantity.',
    replyTo: question.group!.messages[0]!.id, mutationId: randomUUID() });
  if (fetched) readTeamRunCoordination(f.store, target);
  f.finish(producer);
  expect(f.gate().canStart).toBe(fetched);
  if (!fetched) expect(f.gate().dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.unfetched);
  postTeamCoordination(f.store, { ...target, ...partner, cardId: peer, kind: 'question', text: 'Format?', mutationId: randomUUID() });
  expect(f.gate().dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.question);
});

it('provides a way out when the producer needs an answer from the blocked consumer', () => {
  const f = fixture();
  const group = saveTeamCoordination(f.store, f.group).group!;
  const producer = f.begin();
  postTeamCoordination(f.store, { ...producer, workspaceId: f.owner.workspaceId, cardId: f.parent,
    groupId: group.id, revision: group.revision, mutationId: randomUUID(), kind: 'question', text: 'Which field?' });
  f.finish(producer);
  expect(f.gate().dependencies[0]?.detail).toContain('Absprache bearbeiten');
  expect(() => f.reserve(f.child)).toThrow(TEAM_RUN_BLOCKED);
  saveTeamCoordination(f.store, { ...f.group, groupId: group.id, expectedRevision: group.revision,
    expectedMessages: 1, agreement: 'Use JSON. The consumer reads the quantity field.' });
  expect(f.gate().canStart).toBe(false);
  f.finish(f.begin());
  expect(f.gate().canStart).toBe(true);
  expect(f.reserve(f.child).runId).toBeTruthy();
});

it('rechecks outside files at the claim of a coordinated target, even on a direct start', () => {
  const f = fixture();
  const peer = f.create('Peer');
  saveTeamCoordination(f.store, { ...f.group, cardId: f.child, cardIds: [f.child, peer] });
  reportTeamMemberRun(f.store, { ...f.begin(), state: 'succeeded', exitCode: 0, changedPaths: [] });
  const pending = f.reserve(f.child);
  f.finish(f.begin());
  f.restart();
  expect(f.gate().canStart).toBe(true);
  expect(() => claimTeamMemberRun(f.store, pending, true)).toThrow(TEAM_RUN_BLOCKED);
  expect(f.store.db.prepare('SELECT state FROM team_member_runs WHERE id = ?').pluck().get(pending.runId)).toBe('reserved');
});

it('keeps the standalone choice but checks a finished workflow even for a commit with no reported paths', () => {
  const f = fixture();
  const target = f.create('Workflow result');
  setCardRunDependencies(f.store, { cardId: target, prerequisiteCardIds: [f.parent] });
  const flow = f.store.createWorkflow({ projectId: f.projectId, name: 'Local route', cardIds: [target],
    steps: [{ id: randomUUID(), columnId: f.store.card(target).columnId, agentId: null, requireApproval: false }] });
  f.store.setWorkflowState(flow.id, 'done');
  reportTeamMemberRun(f.store, { ...f.begin(), state: 'succeeded', exitCode: 0, changedPaths: [],
    handoff: { notes: null, git: { head: 'b'.repeat(40), committed: true, dirty: false } } });
  expect(f.gate(target).canStart).toBe(true);
  expect(() => f.reserve(target)).toThrow(TEAM_RUN_BLOCKED);
  expect(f.begin(f.child).runId).toBeTruthy();
});

it('blocks an older worker outside a checked pair on the original base, including an outstanding claim', () => {
  const f = fixture();
  f.finish(f.begin());
  const pending = f.reserve(f.child);
  const peer = f.create('Records');
  setCardRunDependencies(f.store, { cardId: peer, prerequisiteCardIds: [f.parent] });
  const check = { kind: 'json-fields' as const, mappingCardId: f.parent, mappingFile: 'map.json',
    recordsCardId: peer, recordsFile: 'records.json' };
  saveTeamCoordination(f.store, { ...f.group, cardIds: [f.parent, peer], check, expectedMessages: 0,
    expectedCards: { [f.parent]: f.revision(f.parent), [peer]: f.revision(peer) } });
  const producer = f.begin();
  f.finish(producer, { role: 'mapping', issue: null, digest: 'c'.repeat(64), keys: ['a'.repeat(64)] });
  expect(f.gate()).toMatchObject({ canStart: true, dependencies: [{ status: 'member', runId: producer.runId }] });
  expect(() => claimTeamMemberRun(f.store, pending, true)).toThrow(TEAM_RUN_BLOCKED);
  expect(f.store.db.prepare('SELECT state FROM team_member_runs WHERE id = ?').pluck().get(pending.runId)).toBe('reserved');
  // The other side of the check needs to work before the two results can be combined.
  expect(f.begin(peer).runId).toBeTruthy();
});

it('gates reservations and rechecks the producer while the consumer prepares its checkout', () => {
  const f = fixture();
  expect(() => f.reserve(f.child)).toThrow(TEAM_RUN_BLOCKED);
  f.finish(f.begin());
  const consumer = f.reserve(f.child);
  const secondProducer = f.begin();
  expect(() => claimTeamMemberRun(f.store, consumer, true)).toThrow(TEAM_RUN_BLOCKED);
  expect(f.store.db.prepare('SELECT state FROM team_member_runs WHERE id = ?').get(consumer.runId)).toEqual({ state: 'reserved' });
  f.finish(secondProducer);
  expect(claimTeamMemberRun(f.store, consumer, true).claimed).toBe(true);
  // The chosen source is newer than the reservation but was confirmed before the claim.
  expect(hasSupersededInput(f.store.db, consumer.runId)).toBe(false);
});

it('accepts a verified review move and never treats an arbitrary revision increment as that move', () => {
  const f = fixture();
  const route = readTeamMemberReviewRoute(f.store, f.owner.credential, f.projectId);
  saveTeamMemberReviewRoute(f.store, f.owner.credential, f.projectId, { workspaceId: f.owner.workspaceId,
    memberId: f.owner.owner.id, expectedRevision: route.revision, enabled: true, columns: route.columns });
  f.finish(f.begin());
  expect(f.revision(f.parent)).toBe(1);
  expect(f.gate().canStart).toBe(true);
  f.store.updateCard({ id: f.parent, nextStep: 'Changed' });
  expect(f.gate().canStart).toBe(false);
});

it('reuses the local QA gate on a newer host session without disclosing notes or a local session ID', () => {
  const f = fixture();
  const sibling = f.create('Sibling');
  setCardRunDependencies(f.store, { cardId: sibling, prerequisiteCardIds: [f.parent] });
  f.finish(f.begin());
  const session = reserveCardSession(f.store, { cardId: f.parent, agentId: f.store.agents()[0]!.id });
  const ended = f.store.finishSession(session.id, 'exited', 0);
  expect(f.gate().dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.local);
  const qaReportId = randomUUID();
  const at = new Date(Date.parse(ended.endedAt!) + 1000).toISOString();
  f.store.db.prepare(`INSERT INTO card_qa_reports
    (id, project_id, card_id, status, content_revision, started_at, ended_at, requested_url, diagnostics_json)
    VALUES (?, ?, ?, 'passed', ?, ?, ?, 'https://test.invalid', '[]')`)
    .run(qaReportId, f.projectId, f.parent, f.revision(f.parent), at, at);
  approveCardDependency(f.store, { cardId: f.child, prerequisiteCardId: f.parent, qaReportId, note: 'Private QA release' });
  expect(f.gate().dependencies[0]).toMatchObject({ status: 'approved', runId: null });
  const page = teamRunGates(f.store, f.projectId, [f.child, sibling], true);
  expect(page.get(f.child)?.canStart).toBe(true);
  expect(page.get(sibling)?.canStart).toBe(false);
  expect(JSON.stringify(f.gate())).not.toContain('Private');
  const last = f.create('Later');
  setCardRunDependencies(f.store, { cardId: last, prerequisiteCardIds: [f.child] });
  f.finish(f.begin(f.child));
  expect(f.gate(last).canStart).toBe(true);
  f.store.updateCard({ id: f.parent, plannedDueDate: '2031-02-01' });
  expect(f.gate(last).canStart).toBe(false);
});

it('requires every directed edge, including splits, and never returns another project’s cards', () => {
  const f = fixture();
  const extra = f.create('Earlier'), root = f.create('Split');
  f.store.db.prepare('INSERT INTO card_splits VALUES (?, ?, ?, ?, ?, ?)').run(randomUUID(), root, f.child, extra, 1, new Date().toISOString());
  f.finish(f.begin());
  expect(f.gate().canStart).toBe(false);
  expect(f.gate().dependencies.map(item => item.source).sort()).toEqual(['manual', 'split']);
  f.finish(f.begin(extra));
  const cards = teamRunGates(f.store, f.projectId, [f.child, f.parent, f.child, randomUUID()], true);
  expect(cards.size).toBe(2);
  expect(cards.get(f.child)?.canStart).toBe(true);
  expect(() => teamRunGate(f.store, randomUUID(), f.child, true)).toThrow(TEAM_RUN_BLOCKED);
});

it('resolves a shared prerequisite once for a full board page without caching a previous board response', () => {
  const f = fixture();
  const insert = f.store.db.prepare('INSERT INTO card_run_dependencies VALUES (?, ?, ?)');
  const ids = f.store.db.transaction(() => Array.from({ length: 198 }, (_, index) => {
    const id = f.create('Task ' + index);
    insert.run(id, f.parent, new Date().toISOString());
    return id;
  }))();
  f.finish(f.begin());
  const cards = vi.spyOn(f.store, 'card');
  const all = [f.child, f.parent, ...ids];
  const page = () => teamRunGates(f.store, f.projectId, all, true);
  expect([...page().values()].filter(gate => gate.canStart)).toHaveLength(200);
  expect(cards.mock.calls.filter(([id]) => id === f.parent)).toHaveLength(1);
  cards.mockRestore();
  f.store.updateCard({ id: f.parent, title: 'Revised' });
  expect([...page().values()].filter(gate => gate.canStart)).toHaveLength(1);
});

it('projects only typed order facts through an authenticated hosted board and protects both HTTP start stages', async () => {
  const dataDirectory = mkdtempSync(join(tmpdir(), 'branchloom-order-http-'));
  const store = new StudioStore(join(dataDirectory, 'team.sqlite'));
  const server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, true);
  try {
    const { projectId, credentialFile } = bootstrapHostedWorkspace(store, {
      dataDirectory, workspaceName: 'Synthetic team', ownerName: 'Owner', projectName: 'Project' });
    const credential = readFileSync(credentialFile, 'utf8').trim();
    changeTeamAgentBase(store, credential, projectId, true,
      { kind: 'commit', commit: 'a'.repeat(40), expectedRevision: 0 });
    const columnId = store.snapshot(projectId).columns[0]!.id;
    const create = (title: string) => store.createCard({ title, projectId, columnId, description: 'hidden brief' }).id;
    const parent = create('Plan'), child = create('Build');
    setCardRunDependencies(store, { cardId: child, prerequisiteCardIds: [parent] });
    const url = await server.start();
    const headers = { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' };
    const request = (suffix: string, value?: object) => fetch(`${url}/v1/projects/${projectId}/${suffix}`, {
      headers, method: value ? 'POST' : 'GET', body: value && JSON.stringify(value) });
    const gate = async () => {
      const board = checkedBoard(await (await request('board')).json());
      const order = board.cards.find(item => item.id === child)!.runGate!;
      expect(JSON.stringify(order)).not.toContain('hidden brief');
      return order;
    };
    const deviceId = randomUUID();
    const reserve = (cardId: string) => request(`cards/${cardId}/member-runs`,
      { deviceId, mutationId: randomUUID(), expectedRevision: cardId === parent ? 0 : 1 });
    expect((await gate()).canStart).toBe(false);
    const blocked = await reserve(child);
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toEqual({ error: TEAM_RUN_BLOCKED });
    const first = await reserve(parent);
    const id = (await first.json()).run.id;
    expect((await request(`member-runs/${id}/claim`, { deviceId })).status).toBe(200);
    expect((await request(`member-runs/${id}/report`, { deviceId, state: 'running' })).status).toBe(200);
    expect((await request(`member-runs/${id}/report`, { deviceId, state: 'succeeded', exitCode: 0 })).status).toBe(200);
    expect((await gate()).dependencies[0]).toMatchObject({ prerequisiteCardId: parent, status: 'member', runId: id });
    const consumer = await reserve(child);
    expect(consumer.status).toBe(201);
    const reservedId = (await consumer.json()).run.id;
    expect((await reserve(parent)).status).toBe(201);
    expect((await request(`member-runs/${reservedId}/claim`, { deviceId })).status).toBe(409);
    expect((await gate()).canStart).toBe(false);
  } finally {
    await server.close();
    store.close();
    rmSync(dataDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

it('rejects forged identities, private fields, mismatched evidence, excess edges and contradictory summaries', () => {
  const cardId = randomUUID();
  const row = { prerequisiteCardId: randomUUID(), source: 'manual', status: 'member',
    runId: randomUUID(), detail: TEAM_RUN_READY.member };
  const gate = { cardId, canStart: true, dependencies: [row] };
  expect(checkedTeamRunGate(gate, cardId)).toEqual(gate);
  const edge = (changes: object) => ({ ...gate, dependencies: [{ ...row, ...changes }] });
  for (const bad of [null, [], { ...gate, cardId: randomUUID() }, { ...gate, canStart: false }, { ...gate, extra: true },
    edge({ prerequisiteCardId: cardId }), edge({ runId: null }), edge({ source: 'suggestion' }), edge({ approvalNote: 'private' }),
    edge({ status: 'workflow', detail: TEAM_RUN_READY.workflow }), edge({ detail: 'private' }),
    edge({ status: 'blocked', detail: TEAM_RUN_WAITING.failed, runId: null }), { ...gate, dependencies: [row, row] },
    { ...gate, dependencies: Array.from({ length: 9 }, () => ({ ...row, runId: randomUUID(), prerequisiteCardId: randomUUID() })) }])
    expect(() => checkedTeamRunGate(bad, cardId)).toThrow();
});

function chain() {
  const f = fixture();
  const c = f.create('Consumer'), d = f.create('Export');
  setCardRunDependencies(f.store, { cardId: c, prerequisiteCardIds: [f.child] });
  setCardRunDependencies(f.store, { cardId: d, prerequisiteCardIds: [c] });
  const gates = () => {
    const ids = [f.child, c, d];
    const page = teamRunGates(f.store, f.projectId, ids, true);
    return ids.map(id => page.get(id)?.canStart);
  };
  return { f, c, d, gates };
}

it('propagates a saved date change through all generations without touching unrelated launches', () => {
  const { f, c, d, gates } = chain();
  f.store.updateCard({ id: f.parent, plannedDueDate: '2031-04-03' });
  const sibling = f.create('Independent'), unrelated = f.create('Unrelated');
  setCardRunDependencies(f.store, { cardId: sibling, prerequisiteCardIds: [unrelated] });
  f.finish(f.begin(unrelated));
  f.finish(f.begin());
  f.finish(f.begin(f.child));
  f.finish(f.begin(c));
  // An older database has the frozen member prompt but no separate date on the edge.
  f.store.db.exec('ALTER TABLE team_member_prerequisites DROP COLUMN planned_due_date');
  f.restart();
  expect(gates()).toEqual([true, true, true]);
  const revision = f.revision(f.parent);
  f.store.updateCard({ id: f.parent, plannedDueDate: '2031-04-04' });
  expect(f.revision(f.parent)).toBe(revision);
  expect(gates()).toEqual([false, false, false]);
  expect(() => f.reserve(d)).toThrow(TEAM_RUN_BLOCKED);
  expect(f.gate(sibling).canStart).toBe(true);
  f.finish(f.begin());
  expect(gates()).toEqual([true, false, false]);
  f.finish(f.begin(f.child));
  expect(gates()).toEqual([true, true, false]);
  f.finish(f.begin(c));
  expect(gates()).toEqual([true, true, true]);
});

it.each(['permission', 'role', 'project', 'account'] as const)('rechecks the original upstream %s for other members', change => {
  const { f, c, gates } = chain();
  const { db } = f.store;
  const member = acceptTeamMemberInvite(db, createTeamMemberInvite(db, f.owner.credential,
    f.owner.workspaceId, 'developer').secret, 'Upstream');
  const grant = (yes: boolean) => setTeamCapabilityGrant(db, f.owner.credential, f.projectId, member.member.id, 'start_agent', yes);
  grant(true);
  f.finish(f.begin(f.parent, member.credential));
  f.finish(f.begin(f.child));
  f.finish(f.begin(c));
  expect(gates()).toEqual([true, true, true]);
  if (change === 'permission') grant(false);
  if (change === 'role') db.prepare("UPDATE team_members SET role = 'admin', role_revision = role_revision + 1 WHERE id = ?")
    .run(member.member.id);
  if (change === 'project') db.prepare("INSERT INTO team_project_permissions VALUES (?, ?, 'read')").run(f.projectId, member.member.id);
  if (change === 'account') {
    const id = randomUUID();
    db.prepare("INSERT INTO hosted_accounts(id, display_name, created_at, disabled_at) VALUES (?, 'Synthetic', ?, ?)")
      .run(id, new Date().toISOString(), new Date().toISOString());
    db.prepare('UPDATE team_members SET hosted_account_id = ? WHERE id = ?').run(id, member.member.id);
  }
  expect(gates()).toEqual([false, false, false]);
});

it.each(['new agreement', 'removed', 'edited peer', 'open question'] as const)(
  'invalidates a later result when an upstream agreement has a %s', change => {
    const { f, c, gates } = chain();
    const peer = f.create('Independent team peer');
    const data = { ...f.group, cardIds: [f.parent, peer] };
    const group = saveTeamCoordination(f.store, data).group!;
    f.finish(f.begin());
    f.finish(f.begin(f.child));
    f.finish(f.begin(c));
    expect(gates()).toEqual([true, true, true]);
    if (change === 'edited peer') f.store.updateCard({ id: peer, description: 'Changed upstream contract.' });
    else if (change === 'open question') {
      const current = f.begin(peer);
      postTeamCoordination(f.store, { ...current, workspaceId: f.owner.workspaceId, cardId: peer,
        groupId: group.id, revision: group.revision, mutationId: randomUUID(), kind: 'question', text: 'Which field?' });
    } else saveTeamCoordination(f.store, { ...data, groupId: group.id, expectedRevision: group.revision,
      ...(change === 'removed' ? { cardIds: [], remove: true, agreement: '' } : { agreement: 'Different contract.' }) });
    expect(gates()).toEqual([false, false, false]);
  });

it('keeps the active team channel open for answers while the downstream gate waits', () => {
  const { f, c } = chain();
  const peer = f.create('Reviewer');
  const group = saveTeamCoordination(f.store, { ...f.group, cardIds: [f.parent, f.child, peer] }).group!;
  f.finish(f.begin());
  const current = f.begin(f.child), partner = f.begin(peer);
  const target = { ...current, workspaceId: f.owner.workspaceId, cardId: f.child, groupId: group.id, revision: group.revision };
  const question = postTeamCoordination(f.store, { ...target, mutationId: randomUUID(), kind: 'question', text: 'Field?' });
  expect(readTeamRunCoordination(f.store, target).group?.messages).toHaveLength(1);
  postTeamCoordination(f.store, { ...target, ...partner, cardId: peer, kind: 'answer', text: 'Quantity.',
    replyTo: question.group!.messages[0]!.id, mutationId: randomUUID() });
  expect(readTeamRunCoordination(f.store, target).group?.messages[1]?.fetchedAt).toBeTruthy();
  f.finish(current);
  expect(f.gate(c).canStart).toBe(true);
  postTeamCoordination(f.store, { ...target, ...partner, cardId: peer, kind: 'question', text: 'Units?', mutationId: randomUUID() });
  expect(f.gate(c).dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.question);
});

it('preserves both receipted review moves and a shared proof in a directed chain across restart', () => {
  const { f, c, gates } = chain();
  const route = readTeamMemberReviewRoute(f.store, f.owner.credential, f.projectId);
  saveTeamMemberReviewRoute(f.store, f.owner.credential, f.projectId, { workspaceId: f.owner.workspaceId,
    memberId: f.owner.owner.id, expectedRevision: route.revision, enabled: true, columns: route.columns });
  const check = { kind: 'json-fields' as const, mappingCardId: f.parent, mappingFile: 'map.json',
    recordsCardId: f.child, recordsFile: 'records.json' };
  saveTeamCoordination(f.store, { ...f.group, check, expectedMessages: 0,
    expectedCards: { [f.parent]: f.revision(f.parent), [f.child]: f.revision(f.child) } });
  const proof = { issue: null, keys: ['a'.repeat(64)], digest: 'c'.repeat(64) };
  f.finish(f.begin(), { ...proof, role: 'mapping' });
  const child = f.begin(f.child);
  reportTeamMemberRun(f.store, { ...child, state: 'succeeded', exitCode: 0, changedPaths: ['records.json'],
    managerProof: { ...proof, role: 'records' } });
  expect([f.store.card(f.parent), f.store.card(f.child)].map(row => row.columnId))
    .toEqual([route.columns!.targetColumnId, route.columns!.targetColumnId]);
  // The preview can show the checked pair. C still needs their files on its own base.
  const expectPendingAdoption = () => {
    expect(f.gate(c)).toMatchObject({ canStart: true, dependencies: [
      { prerequisiteCardId: f.child, status: 'member', runId: child.runId }] });
    expect(() => f.reserve(c)).toThrow(TEAM_RUN_BLOCKED);
    expect(f.store.db.prepare('SELECT 1 FROM team_member_runs WHERE card_id = ?').get(c)).toBeUndefined();
  };
  expectPendingAdoption();
  f.restart();
  expect(managerGroupResult(f.store.db, coordinationForCard(f.store, f.child)!).state).toBe('passed');
  expect(gates()).toEqual([true, true, false]);
  f.store.setCardCompleted({ id: f.child, completed: true });
  expect(agreementHold(f.store, f.child)).toBe('proof');
  expect(() => releaseTeamCards(f.store, f.owner.credential, {
    workspaceId: f.owner.workspaceId, projectId: f.projectId, expectedMemberId: f.owner.owner.id,
    cardId: f.child, expectedRevision: f.revision(f.child), cardIds: [c], released: true,
  }, true)).toThrow(TEAM_RELEASE_AGREEMENT);
  expectPendingAdoption();
  f.store.updateCard({ id: f.parent, plannedDueDate: '2031-04-05' });
  expect(managerGroupResult(f.store.db, coordinationForCard(f.store, f.child)!).state).toBe('waiting');
  expect(gates()).toEqual([false, false, false]);
});

it('batches a page with shared ancestors and fails closed if a circular receipt cannot prove launch order', () => {
  const { f, c } = chain();
  const peer = f.create('External peer');
  saveTeamCoordination(f.store, { ...f.group, cardIds: [f.parent, peer] });
  const a = f.begin();
  f.finish(a);
  f.finish(f.begin(f.child));
  const tail = f.begin(c);
  f.finish(tail);
  const insert = f.store.db.prepare('INSERT INTO card_run_dependencies VALUES (?, ?, ?)');
  const ids = f.store.db.transaction(() => Array.from({ length: 192 }, (_, index) => {
    const id = f.create('Consumer ' + index);
    insert.run(id, index % 2 ? f.child : c, new Date().toISOString());
    return id;
  }))();
  const prepare = vi.spyOn(f.store.db, 'prepare');
  const page = teamRunGates(f.store, f.projectId, ids, true);
  expect([...page.values()].every(gate => gate.canStart)).toBe(true);
  expect(prepare.mock.calls.filter(([sql]) => sql.includes('WITH RECURSIVE inputs'))).toHaveLength(1);
  expect(prepare.mock.calls.filter(([sql]) => sql.includes('link.plan_hash AS planHash'))).toHaveLength(1);
  prepare.mockRestore();
  f.store.db.prepare(`INSERT INTO team_member_prerequisites(run_id, card_id, predecessor_id, last_member_id, revision)
    VALUES (?, ?, ?, ?, ?)`).run(a.runId, c, tail.runId, tail.runId, f.revision(c));
  expect(hasSupersededInput(f.store.db, tail.runId)).toBe(true);
  expect([...teamRunGates(f.store, f.projectId, ids, true).values()].every(gate => !gate.canStart)).toBe(true);
});

it('holds the dependent card after a counterproposal has been read and leaves independent work free', () => {
  const f = fixture();
  const peer = f.create('Second approach'), other = f.create('Independent');
  const group = saveTeamCoordination(f.store, { ...f.group, cardIds: [f.parent, peer] }).group!;
  const target = { workspaceId: f.owner.workspaceId, groupId: group.id, revision: group.revision };
  const a = f.begin(), b = f.begin(peer);
  const scope = { ...a, ...target, cardId: f.parent };
  const request = postTeamCoordination(f.store, { ...scope, mutationId: randomUUID(), kind: 'question',
    text: 'CHOICE keep\nProtect the old route\nExtend the bridge\nCheck the curve' });
  postTeamCoordination(f.store, { ...b, ...target, cardId: peer, mutationId: randomUUID(), kind: 'answer',
    replyTo: request.group!.messages[0]!.id, text: 'COUNTER change\nKeep the curve\nMove the station\nLonger walk' });
  readTeamRunCoordination(f.store, scope);
  f.finish(a);
  f.finish(b);
  expect(f.gate().dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.question);
  expect(agreementHold(f.store, f.parent)).toBe('question');
  expect(() => f.reserve(f.child)).toThrow(TEAM_RUN_BLOCKED);
  expect(f.gate(other).canStart).toBe(true);
  expect(f.reserve(other).runId).toBeTruthy();
});
