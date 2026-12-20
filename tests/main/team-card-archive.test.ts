import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { saveTeamCoordination } from '../../src/main/team-coordination';
import { checkedBoard, TeamRemoteAccessDeniedError, TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import { decideTeamCardPlanning, proposeTeamCardPlanning } from '../../src/main/team-card-planning-requests';
import { ARCHIVE_INVALID, ARCHIVE_LIMIT, ARCHIVE_LOCKED, ARCHIVE_PAGE, checkedArchiveChange, checkedArchivePage,
  checkedArchiveReceipt, type TeamArchiveChange, type TeamArchiveReview } from '../../src/shared/team-card-archive';

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-archive-'));
  const file = join(root, 'team.sqlite');
  let store = new StudioStore(file);
  let service = new TeamCoordinatorHttp(store);
  onTestFinished(async () => {
    await service.close();
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const projectId = store.createProject({ name: 'Festival', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const create = (title: string) => store.createCard({ projectId, columnId, title, description: 'private brief' });
  const card = create('Route');
  store.updateCard({ id: card.id, plannedDueDate: '2028-04-04' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Map', ownerName: 'Owner', projectId });
  const joinMember = (role: 'admin' | 'editor' | 'viewer') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, role).secret, role);
  const admin = joinMember('admin'), editor = joinMember('editor'), viewer = joinMember('viewer');
  const scope = { projectId, workspaceId: owner.workspaceId, expectedMemberId: owner.owner.id };
  let coordinatorUrl = await service.start();
  const client = (member = { member: owner.owner, credential: owner.credential }, send: typeof fetch = fetch) =>
    new TeamRemoteClient({ get: async () => ({ workspaceId: owner.workspaceId, memberId: member.member.id,
      credential: member.credential, coordinatorUrl }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, send);
  const raw = (suffix: string, command?: object) => fetch(coordinatorUrl + '/v1/projects/' + projectId + suffix, {
    method: command ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + owner.credential,
      'Content-Type': 'application/json' }, body: JSON.stringify(command),
  });
  const expectedArchiveStamp = (await client().board(scope)).cards[0]!.archiveStamp!;
  const change: TeamArchiveChange = { ...scope, action: 'archive', cardId: card.id, expectedRevision: 0,
    expectedArchiveStamp, expectedArchivedAt: null, mutationId: randomUUID(), confirmed: true };
  const proposal = { ...scope, expectedMemberId: editor.member.id, action: 'propose', reason: 'Moved to the next edition',
    cardId: card.id, expectedArchiveStamp, expectedRevision: 0, mutationId: randomUUID(), confirmed: true } satisfies TeamArchiveReview;
  const decide = (requestId: string, action: 'accept' | 'reject' = 'accept'): TeamArchiveReview => ({
    ...scope, action, requestId, cardId: card.id, expectedArchiveStamp, expectedRevision: 0, mutationId: randomUUID(), confirmed: true,
  });
  return { get store() { return store; }, projectId, create, card, change, scope, client, raw, owner, admin, editor, viewer, proposal, decide,
    async restart() {
      await service.close();
      store.close();
      store = new StudioStore(file);
      service = new TeamCoordinatorHttp(store);
      coordinatorUrl = await service.start();
    } };
}

it.each(['local', 'team'] as const)('archives and restores the same %s card across restart without starting work', async mode => {
  const f = await fixture();
  const client = f.client(), { change, scope, card } = f;
  const send = async (command: TeamArchiveChange) => {
    if (mode === 'local') return f.store.setCardArchived({ id: command.cardId, archived: command.action === 'archive' });
    const receipt = await client.changeCardArchive(command);
    expect(await client.changeCardArchive(command)).toEqual({ ...receipt, repeated: true });
    expect(receipt.revision).toBe(command.expectedRevision + 1);
  };
  const proposal = proposeTeamCardPlanning(f.store, { projectId: f.projectId, credential: f.editor.credential, cardId: card.id,
    mutationId: randomUUID(), planningArea: null, nextStep: 'Plan', rationale: 'Check the route', baseRevision: 0 });
  expect((await client.board(scope)).supportsCardArchive).toBe(true);
  await send(change);
  await f.restart();
  expect((await client.board(scope)).cards).toEqual([]);
  const page = await client.cardArchive(scope);
  expect(page.cards).toEqual([{ id: card.id, revision: 1, title: card.title, columnName: expect.any(String),
    plannedDueDate: '2028-04-04', completedAt: null, archiveStamp: expect.any(String), archivedAt: expect.any(String) }]);
  expect(page.cards[0]!.archiveStamp).not.toBe(change.expectedArchiveStamp);
  expect(JSON.stringify(page)).not.toContain('private brief');
  const restore: TeamArchiveChange = { ...change, action: 'restore', expectedRevision: 1,
    expectedArchivedAt: page.cards[0]!.archivedAt, expectedArchiveStamp: page.cards[0]!.archiveStamp, mutationId: randomUUID() };
  if (mode === 'team') {
    await expect(client.changeCardArchive({ ...restore, expectedArchivedAt: new Date(0).toISOString() })).rejects.toThrow(/changed/);
    await expect(client.changeCardArchive({ ...restore, mutationId: change.mutationId })).rejects.toThrow(/changed/);
  }
  await send(restore);
  if (mode === 'team') {
    expect(await client.changeCardArchive(change)).toMatchObject({ repeated: true, revision: 1 });
    await expect(client.changeCardArchive({ ...change, expectedArchiveStamp: restore.expectedArchiveStamp })).rejects.toThrow(/changed/);
  }
  expect(f.store.card(card.id)).toMatchObject({ id: card.id, title: card.title, columnId: card.columnId, position: card.position,
    archivedAt: null, description: 'private brief', plannedDueDate: '2028-04-04', completedAt: null });
  expect((await client.board(scope)).cards[0]).toMatchObject({ id: card.id, revision: 2 });
  await expect(client.changeCardArchive({ ...change, mutationId: randomUUID() })).rejects.toThrow(/changed/);
  expect(() => decideTeamCardPlanning(f.store, { credential: f.owner.credential, projectId: f.projectId, cardId: card.id,
    requestId: proposal.request.id, mutationId: randomUUID(), expectedRevision: 0, decision: 'accept', reason: '' })).toThrow(/changed/);
  expect(f.store.runningSessionsForProject(f.projectId)).toHaveLength(0);
});

it('restricts the archive to current project managers and verifies the project, account and command', async () => {
  const f = await fixture();
  const { owner, scope, change, admin, editor } = f;
  setTeamCapabilityGrant(f.store.db, owner.credential, f.projectId, editor.member.id, 'manage_task', true);
  for (const actor of [f.viewer, editor]) {
    const expectedMemberId = actor.member.id;
    await expect(f.client(actor).cardArchive({ ...scope, expectedMemberId })).rejects.toThrow(TeamRemoteAccessDeniedError);
    await expect(f.client(actor).changeCardArchive({ ...change, expectedMemberId })).rejects.toThrow(TeamRemoteAccessDeniedError);
  }
  const path = '/cards/' + change.cardId + '/archive';
  expect((await f.raw(path, { ...change, confirmed: false })).status).toBe(400);
  expect((await f.raw(path, { ...change, expectedMemberId: admin.member.id })).status).toBe(403);
  expect((await f.raw(path, { ...change, workspaceId: randomUUID() })).status).toBe(403);
  expect((await f.raw(path, { ...change, projectId: randomUUID() })).status).toBe(400);
  expect((await f.raw('/card-archive?before=bad')).status).toBe(400);
  expect((await f.raw('/card-archive?projectId=' + randomUUID())).status).toBe(400);
  const other = join(f.store.project(f.projectId).path, 'other');
  mkdirSync(other);
  const project = f.store.createProject({ name: 'Other', path: other });
  const foreign = f.store.createCard({ title: 'Private', projectId: project.id, columnId: f.store.snapshot(project.id).columns[0]!.id });
  await expect(f.client().changeCardArchive({ ...change, cardId: foreign.id })).rejects.toThrow();
  expect(f.store.card(foreign.id).archivedAt).toBeNull();
  const client = f.client(admin);
  await expect(client.changeCardArchive(change)).rejects.toThrow(TeamRemoteAccessDeniedError);
  const asAdmin = { ...change, expectedMemberId: admin.member.id };
  expect((await client.changeCardArchive(asAdmin)).revision).toBe(1);
  setTeamProjectAccess(f.store.db, owner.credential, f.projectId, admin.member.id, 'read');
  await expect(client.changeCardArchive(asAdmin)).rejects.toThrow(TeamRemoteAccessDeniedError);
  revokeTeamMember(f.store.db, owner.credential, admin.member.id);
  await expect(client.cardArchive({ ...scope, expectedMemberId: admin.member.id })).rejects.toThrow(TeamRemoteAccessDeniedError);
});

it.each(['dependency', 'agreement'])('blocks active neighbors of a %s and keeps shared bulk changes atomic', async mode => {
  const f = await fixture();
  const child = f.create('Publish'), extra = f.create('Preview');
  const { store, card } = f;
  if (mode === 'dependency') setCardRunDependencies(store, { cardId: child.id, prerequisiteCardIds: [card.id] });
  else saveTeamCoordination(store, { workspaceId: f.scope.workspaceId, projectId: f.projectId, credential: f.owner.credential,
    cardId: card.id, cardIds: [card.id, child.id], groupId: null, expectedRevision: 0, agreement: 'Share the Route field.' });
  const session = store.createSession({ cardId: child.id, agentId: store.agents()[0]!.id });
  await expect(f.client().changeCardArchive(f.change)).rejects.toThrow(ARCHIVE_LOCKED);
  expect(() => store.bulkUpdateCards({ projectId: f.projectId, action: 'archive', cardIds: [extra.id, card.id],
    expectedRevisions: { [card.id]: 0, [extra.id]: 0 } })).toThrow(ARCHIVE_LOCKED);
  expect(store.card(extra.id).archivedAt).toBeNull();
  store.finishSession(session.id, 'stopped', null);
  expect((await f.client().changeCardArchive(f.change)).revision).toBe(1);
});

it('keeps archive and restore locked while the queue could start work or a route is still bound', async () => {
  const f = await fixture(), { scope, projectId, store, change } = f;
  const owner = f.client(), queue = { projectId, templateWorkflowId: null, activeWorkflowId: null, pauseReason: null };
  store.saveProjectQueue({ ...queue, state: 'running' });
  await expect(owner.changeCardArchive(change)).rejects.toThrow(ARCHIVE_LOCKED);
  store.saveProjectQueue({ ...queue, state: 'off' });
  const columnId = store.snapshot(projectId).columns.find(column => !column.autoStart)!.id;
  const confirmed = () => ({ mutationId: randomUUID(), confirmed: true as const });
  const plan = { name: 'Festival', tasks: [{ id: randomUUID(), title: 'Route', description: 'Public route', after: [],
    steps: [{ columnId, role: 'design' as const, requireApproval: true, instruction: 'Check the route' }] }] };
  const source = (await owner.teamWorkflowPlans({ ...scope,
    operation: { action: 'save', previous: null, plan, ...confirmed() } })).selected!;
  const active = (await owner.teamWorkflowPlans({ ...scope, operation: { action: 'apply', columnId,
    bindings: [{ cardId: change.cardId, revision: 0 }], source, ...confirmed() } })).selected!;
  await expect(owner.changeCardArchive(change)).rejects.toThrow(ARCHIVE_LOCKED);
  await owner.teamWorkflowPlans({ ...scope, operation: { action: 'archive', source: active, ...confirmed() } });
  await owner.changeCardArchive(change);
  const [archived] = (await owner.cardArchive(scope)).cards;
  store.saveProjectQueue({ ...queue, state: 'running' });
  const restore = { ...change, ...confirmed(), action: 'restore' as const,
    expectedArchivedAt: archived!.archivedAt, expectedRevision: archived!.revision, expectedArchiveStamp: archived!.archiveStamp };
  await expect(owner.changeCardArchive(restore)).rejects.toThrow(ARCHIVE_LOCKED);
  store.saveProjectQueue({ ...queue, state: 'off' });
  expect((await owner.changeCardArchive(restore)).revision).toBe(2);
  expect(store.runningSessionsForProject(projectId)).toHaveLength(0);
});

it('bounds archive pages, validates cursors and hides sensitive titles and unrelated receipt fields', async () => {
  const f = await fixture();
  const client = f.client();
  for (let i = 0; i < ARCHIVE_PAGE; i++) {
    const task = f.create(i ? 'Task ' + i : 'password=synthetic');
    f.store.setCardArchived({ id: task.id, archived: true });
  }
  const receipt = await client.changeCardArchive(f.change);
  const page = await client.cardArchive(f.scope);
  expect(page.cards).toHaveLength(ARCHIVE_PAGE);
  const next = await client.cardArchive({ ...f.scope, before: page.next! });
  expect(next.next).toBeNull();
  expect(new Set([...page.cards, ...next.cards].map(c => c.id)).size).toBe(ARCHIVE_PAGE + 1);
  expect(JSON.stringify([page, next])).not.toContain('password');
  await expect(client.cardArchive({ ...f.scope, before: randomUUID() })).rejects.toThrow(/changed/);
  expect(() => checkedArchiveChange({ ...f.change, action: 'restore' })).toThrow();
  expect(() => checkedArchivePage({ ...page, cards: [...page.cards, ...next.cards] }, f.scope)).toThrow();
  expect(() => checkedArchiveReceipt({ ...receipt, revision: 25 }, f.change)).toThrow();
  expect(() => checkedArchiveReceipt({ ...receipt, content: 'extra' }, f.change)).toThrow();
});

it.each(['accept', 'reject'] as const)('leaves proposals pending until a manager can %s exactly once', async action => {
  const f = await fixture(), { proposal, scope } = f;
  const editor = f.client(f.editor), owner = f.client();
  const sent = await editor.reviewCardArchive(proposal);
  expect(sent).toMatchObject({ action: 'propose', revision: 0, repeated: false });
  const memberBoard = await editor.board({ ...scope, expectedMemberId: f.editor.member.id });
  expect(memberBoard.pendingArchiveRequests).toBeUndefined();
  expect(memberBoard.cards).toHaveLength(1);
  const review = await owner.board(scope);
  expect(review.pendingArchiveRequests).toBe(true);
  expect(JSON.stringify([memberBoard, review, sent])).not.toContain(proposal.reason);
  await expect(editor.reviewCardArchive({ ...proposal, reason: 'Changed' })).rejects.toThrow(/changed/);
  await expect(editor.reviewCardArchive({ ...proposal, mutationId: randomUUID() })).rejects.toThrow(ARCHIVE_LIMIT);
  await f.restart();
  const page = await owner.cardArchive(scope);
  expect(page.requests).toEqual([{ cardId: f.card.id, id: expect.any(String), createdAt: expect.any(String),
    plannedDueDate: '2028-04-04', completedAt: null, columnName: expect.any(String), archiveStamp: proposal.expectedArchiveStamp,
    revision: 0, title: f.card.title, authorName: 'editor', reason: proposal.reason }]);
  const decision = f.decide(page.requests[0]!.id, action);
  await expect(editor.reviewCardArchive({ ...decision, expectedMemberId: f.editor.member.id })).rejects.toThrow(TeamRemoteAccessDeniedError);
  await expect(owner.reviewCardArchive(f.decide(randomUUID()))).rejects.toThrow(/changed/);
  const session = f.store.createSession({ cardId: f.card.id, agentId: f.store.agents()[0]!.id });
  if (action === 'accept') {
    await expect(owner.reviewCardArchive(decision)).rejects.toThrow(ARCHIVE_LOCKED);
    expect(await owner.cardArchive(scope)).toEqual(page);
    f.store.finishSession(session.id, 'stopped', null);
  }
  const decided = await owner.reviewCardArchive(decision);
  expect(decided).toMatchObject({ action, revision: action === 'accept' ? 1 : 0, repeated: false });
  expect(await owner.reviewCardArchive(decision)).toEqual({ ...decided, repeated: true });
  expect(await editor.reviewCardArchive(proposal)).toEqual({ ...sent, repeated: true });
  expect((await owner.cardArchive(scope)).requests).toEqual([]);
  expect((await owner.board(scope)).pendingArchiveRequests).toBeUndefined();
  expect(Boolean(f.store.card(f.card.id).archivedAt)).toBe(action === 'accept');
  expect(JSON.stringify(f.store.db.prepare('SELECT * FROM team_card_commands').all())).not.toContain(proposal.reason);
  await expect(owner.reviewCardArchive(f.decide(page.requests[0]!.id))).rejects.toThrow(/changed/);
  if (action === 'reject') f.store.finishSession(session.id, 'stopped', null);
});

it.each(['membership', 'access', 'date', 'archive'] as const)('invalidates an open proposal after a change to %s', async mode => {
  const f = await fixture(), { owner, scope, editor, store, proposal, projectId, card } = f;
  const client = f.client(editor);
  await client.reviewCardArchive(proposal);
  const request = (await f.client().cardArchive(scope)).requests[0]!;
  if (mode === 'membership') {
    revokeTeamMember(store.db, owner.credential, editor.member.id);
    await expect(client.reviewCardArchive(proposal)).rejects.toThrow(TeamRemoteAccessDeniedError);
  } else if (mode === 'access') {
    setTeamProjectAccess(store.db, owner.credential, projectId, editor.member.id, 'read');
    await expect(client.reviewCardArchive(proposal)).rejects.toThrow(TeamRemoteAccessDeniedError);
    setTeamProjectAccess(store.db, owner.credential, projectId, editor.member.id, 'edit');
  } else if (mode === 'date') {
    store.updateCard({ id: card.id, plannedDueDate: '2028-04-05' });
  } else {
    store.setCardArchived({ id: card.id, archived: true });
    store.setCardArchived({ id: card.id, archived: false });
  }
  expect((await f.client().cardArchive(scope)).requests).toEqual([]);
  await expect(f.client().reviewCardArchive(f.decide(request.id))).rejects.toThrow(/changed/);
  expect(store.card(card.id).archivedAt).toBeNull();
});

it('keeps archive requests distinct from changes, bounds the inbox and blocks invalid and sensitive reasons', async () => {
  const f = await fixture(), { proposal, scope, change } = f;
  const editor = f.client(f.editor);
  const path = '/cards/' + change.cardId + '/archive';
  expect((await f.raw(path, proposal)).status).toBe(400);
  expect((await f.raw(path + '-requests', change)).status).toBe(400);
  expect((await f.raw(path + '-requests', { ...proposal, cardId: randomUUID() })).status).toBe(400);
  await expect(f.client().reviewCardArchive({ ...proposal, expectedMemberId: scope.expectedMemberId }))
    .rejects.toThrow(TeamRemoteAccessDeniedError);
  await expect(f.client(f.viewer).reviewCardArchive({ ...proposal, expectedMemberId: f.viewer.member.id }))
    .rejects.toThrow(TeamRemoteAccessDeniedError);
  for (const reason of ['', 'x'.repeat(301), 'line\nbreak', 'password=synthetic']) {
    await expect(editor.reviewCardArchive({ ...proposal, reason })).rejects.toThrow(ARCHIVE_INVALID);
  }
  const ids = Array.from({ length: 10 }, (_, i) => f.create('Route ' + i).id);
  const board = await f.client().board(scope);
  for (const cardId of ids) {
    const expectedArchiveStamp = board.cards.find(item => item.id === cardId)!.archiveStamp!;
    await editor.reviewCardArchive({ ...proposal, cardId, expectedArchiveStamp, mutationId: randomUUID() });
  }
  await expect(editor.reviewCardArchive(proposal)).rejects.toThrow(ARCHIVE_LIMIT);
  const page = await f.client().cardArchive(scope);
  expect(page.requests).toHaveLength(10);
  expect(() => checkedArchivePage({ ...page, requests: Array(ARCHIVE_PAGE + 1).fill(page.requests[0]) }, scope)).toThrow();
  expect(() => checkedArchivePage({ ...page, requests: [{ ...page.requests[0], reason: '' }] }, scope)).toThrow();
  expect(() => checkedArchivePage(page, { ...scope, before: randomUUID() })).toThrow();
});

it.each(['date', 'completion', 'move', 'column name', 'priority'] as const)(
  'rejects a stale archive and invalidates proposals after a local %s change, even after undo and restart', async mode => {
    const f = await fixture(), { change, proposal, card, scope, store } = f;
    const owner = f.client(), member = f.client(f.editor);
    const proposalReceipt = await member.reviewCardArchive(proposal);
    const request = (await owner.cardArchive(scope)).requests[0]!;
    const decision = f.decide(request.id);
    const column = store.column(card.columnId);
    const other = store.snapshot(f.projectId).columns.find(c => c.id !== column.id)!;
    function edit(revert: boolean) {
      if (mode === 'date') store.updateCard({ id: card.id, plannedDueDate: revert ? '2028-04-04' : '2028-04-05' });
      if (mode === 'completion') store.setCardCompleted({ id: card.id, completed: !revert });
      if (mode === 'move') store.moveCard({ id: card.id, columnId: revert ? column.id : other.id });
      if (mode === 'column name') store.updateColumn({ id: column.id, name: revert ? column.name : 'Different stage' });
      if (mode === 'priority') store.updateCard({ id: card.id, priority: revert ? card.priority : 'high' });
    }
    async function stale() {
      const current = (await owner.board(scope)).cards[0]!;
      if (mode !== 'priority') expect(current.revision).toBe(change.expectedRevision);
      expect(current.archiveStamp).not.toBe(change.expectedArchiveStamp);
      expect((await owner.cardArchive(scope)).requests).toEqual([]);
      await expect(owner.changeCardArchive(change)).rejects.toThrow(/changed/);
      await expect(member.reviewCardArchive({ ...proposal, mutationId: randomUUID() })).rejects.toThrow(/changed/);
      await expect(owner.reviewCardArchive(decision)).rejects.toThrow(/changed/);
      await expect(owner.reviewCardArchive({ ...decision, expectedArchiveStamp: current.archiveStamp! })).rejects.toThrow(/changed/);
      expect(await member.reviewCardArchive(proposal)).toEqual({ ...proposalReceipt, repeated: true });
      expect(f.store.card(card.id).archivedAt).toBeNull();
      return current;
    }
    edit(false);
    const middle = await stale();
    edit(true);
    await f.restart();
    const fresh = await stale();
    expect(fresh.archiveStamp).not.toBe(middle.archiveStamp);
    expect(fresh).toMatchObject({ plannedDueDate: '2028-04-04', completedAt: null, columnId: column.id });
    const confirmed = { ...change, expectedArchiveStamp: fresh.archiveStamp!, expectedRevision: fresh.revision, mutationId: randomUUID() };
    const result = await owner.changeCardArchive(confirmed);
    expect(await owner.changeCardArchive(confirmed)).toEqual({ ...result, repeated: true });
  });

it('requires a current archive protocol, a bound stamp and a new preview after an archived column is renamed', async () => {
  const f = await fixture(), { scope, change, card } = f;
  const raw = await (await f.raw('/board')).json();
  expect(checkedBoard({ ...raw, cardArchiveVersion: undefined }).supportsCardArchive).toBeUndefined();
  expect(() => checkedBoard({ ...raw, cards: [{ ...raw.cards[0], archiveStamp: null }] })).toThrow();
  const path = '/cards/' + card.id + '/archive';
  for (const stamp of [undefined, '', 'not-a-stamp', 'a'.repeat(33)]) {
    expect((await f.raw(path, { ...change, expectedArchiveStamp: stamp })).status).toBe(400);
  }
  const owner = f.client();
  await owner.changeCardArchive(change);
  const old = (await owner.cardArchive(scope)).cards[0]!;
  const restore: TeamArchiveChange = { ...change, action: 'restore', mutationId: randomUUID(),
    expectedRevision: old.revision, expectedArchiveStamp: old.archiveStamp, expectedArchivedAt: old.archivedAt };
  f.store.updateColumn({ id: card.columnId, name: 'New stage' });
  f.store.updateColumn({ id: card.columnId, name: old.columnName });
  await expect(owner.changeCardArchive(restore)).rejects.toThrow(/changed/);
  const next = (await owner.cardArchive(scope)).cards[0]!;
  expect(next.archiveStamp).not.toBe(old.archiveStamp);
  expect(next.archivedAt).toBe(old.archivedAt);
  expect((await owner.changeCardArchive({ ...restore, expectedArchiveStamp: next.archiveStamp! })).revision).toBe(2);
});

it('upgrades cards without an archive version but never approves or rebinds an unversioned request', async () => {
  const f = await fixture(), { scope, change, proposal } = f;
  const member = f.client(f.editor), owner = f.client();
  await member.reviewCardArchive(proposal);
  const old = (await owner.cardArchive(scope)).requests[0]!;
  // Model an earlier schema with a pending request and no preview evidence.
  f.store.db.exec('ALTER TABLE team_card_archive_requests DROP COLUMN base_stamp; DELETE FROM team_card_archive_states;');
  await f.restart();
  const current = (await owner.board(scope)).cards[0]!;
  expect(current.archiveStamp).not.toBe(change.expectedArchiveStamp);
  expect((await owner.cardArchive(scope)).requests).toEqual([]);
  await expect(owner.reviewCardArchive({ ...f.decide(old.id), expectedArchiveStamp: current.archiveStamp! }))
    .rejects.toThrow(/changed/);
  await expect(owner.changeCardArchive(change)).rejects.toThrow(/changed/);
  await member.reviewCardArchive({ ...proposal, expectedArchiveStamp: current.archiveStamp!, mutationId: randomUUID() });
  const next = (await owner.cardArchive(scope)).requests[0]!;
  expect(next.id).not.toBe(old.id);
  expect(next.archiveStamp).toBe(current.archiveStamp);
  expect(f.store.card(f.card.id).archivedAt).toBeNull();
});
