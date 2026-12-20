import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { recordProcessExited, recordStopRequested } from '../../src/main/session-finalization';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { checkedBoard, TeamRemoteAccessDeniedError, TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { listTeamProjectMessages, postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { TEAM_WHITEBOARD_AI_MESSAGE_PREFIX } from '../../src/shared/team-whiteboard-ai';
import { decideTeamCardPlanning, listPendingTeamCardPlanningDecisions, listTeamCardPlanningRequests, proposeTeamCardPlanning,
  teamCardPlanningSource } from '../../src/main/team-card-planning-requests';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamCapabilityGrant, setTeamCardPlanning, setTeamCardPriority, setTeamProjectAccess } from '../../src/main/team-workspace';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-planning-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic planning', path: root });
  const card = store.createCard({ projectId: project.id,
    columnId: store.snapshot(project.id).columns[0]!.id, title: 'Synthetic task' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const admin = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'admin').secret, 'Admin');
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  return { root, store, project, card, owner, admin, editor };
}
const cardRevision = (store: StudioStore, cardId: string): number =>
  (store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
    .get(cardId) as { revision: number }).revision;

it.each(['legacy', 'dated', 'priority', 'proposal'])('protects %s planning through stop and exit without losing an existing receipt', kind => {
  const { store, card, admin, editor, owner, project } = fixture();
  try {
    const common = { credential: admin.credential, projectId: project.id, cardId: card.id };
    const scope = { workspaceId: owner.workspaceId, expectedMemberId: admin.member.id };
    const change = (expectedRevision: number) => {
      const base = { ...common, expectedRevision, mutationId: randomUUID() };
      const text = { planningArea: 'Navigation', nextStep: 'Check part ' + expectedRevision };
      if (kind === 'priority') return () => setTeamCardPriority(store, { ...base, priority: expectedRevision ? 'urgent' : 'high' });
      if (kind === 'legacy') return () => setTeamCardPlanning(store, { ...base, ...text });
      if (kind === 'dated') return () => setTeamCardPlanning(store, { ...base, ...scope, ...text, plannedDueDate: '2028-04-04',
        expectedPlannedDueDate: expectedRevision ? '2028-04-04' : null });
      const { request } = proposeTeamCardPlanning(store, { ...text, credential: editor.credential, projectId: project.id,
        cardId: card.id, baseRevision: expectedRevision, mutationId: randomUUID(), rationale: 'Keep access clear' });
      return () => decideTeamCardPlanning(store, { ...base, requestId: request.id, decision: 'accept', reason: 'Reviewed' });
    };
    const first = change(0);
    expect(first().repeated).toBe(false);
    const second = change(1);
    const live = reserveCardSession(store, { cardId: card.id, agentId: store.agents()[0]!.id });
    expect(first().repeated).toBe(true);
    expect(second).toThrow(/active run/);
    recordStopRequested(store, live.id);
    store.finishSession(live.id, 'stopped', null);
    expect(first().repeated).toBe(true);
    expect(second).toThrow(/active run/);
    expect(() => store.setCardArchived({ id: card.id, archived: true })).toThrow(/active work/);
    expect(cardRevision(store, card.id)).toBe(1);
    recordProcessExited(store, live.id, 1);
    expect(second().repeated).toBe(false);
    expect(second().repeated).toBe(true);
    expect(cardRevision(store, card.id)).toBe(2);
    setTeamProjectAccess(store.db, owner.credential, project.id, admin.member.id, 'read');
    expect(second).toThrow();
  } finally { store.close(); }
});

async function tableService() {
  const f = fixture();
  const server = new TeamCoordinatorHttp(f.store);
  const coordinatorUrl = await server.start();
  const target = { workspaceId: f.owner.workspaceId, projectId: f.project.id, cardId: f.card.id,
    expectedMemberId: f.owner.owner.id, expectedRevision: 0 };
  const change = { ...target, mutationId: randomUUID(), planningArea: null, nextStep: null,
    plannedDueDate: '2028-02-29', expectedPlannedDueDate: null };
  let connection = { workspaceId: target.workspaceId, memberId: target.expectedMemberId, credential: f.owner.credential,
    coordinatorUrl };
  const client = (send: typeof fetch = fetch) => new TeamRemoteClient({ get: async () => ({ ...connection }) } as
    unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, send);
  const switchTo = (actor: typeof f.admin) => {
    connection = { ...connection, memberId: actor.member.id, credential: actor.credential };
  };
  const post = (body: object, action = 'table-plan') => fetch(coordinatorUrl + '/v1/projects/' + target.projectId +
    '/cards/' + target.cardId + '/' + action, { method: 'POST', headers: { Authorization: 'Bearer ' + connection.credential,
      'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { ...f, target, change, client, switchTo, post, close: async () => { await server.close(); f.store.close(); } };
}

it('commits table dates with the plan, detects concurrent host edits and does not replay a different date', async () => {
  const f = await tableService();
  try {
    const client = f.client(), { change } = f;
    expect((await client.board(f.target)).supportsTableEdits).toBe(true);
    const proposal = proposeTeamCardPlanning(f.store, { ...f.target, credential: f.editor.credential, baseRevision: 0,
      mutationId: randomUUID(), planningArea: 'Tools', nextStep: 'Check the route', rationale: 'Resolve date', plannedDueDate: null });
    const first = await client.setCardPlanning(change);
    expect(first).toMatchObject({ plannedDueDate: change.plannedDueDate, revision: 1, repeated: false });
    expect(await client.setCardPlanning(change)).toEqual({ ...first, repeated: true });
    expect(f.store.db.prepare('SELECT count(*) FROM card_schedule_events').pluck().get()).toBe(1);
    await expect(client.setCardPlanning({ ...change, plannedDueDate: null })).rejects.toThrow();
    expect(() => decideTeamCardPlanning(f.store, { ...f.target, credential: f.admin.credential, requestId: proposal.request.id,
      decision: 'accept', mutationId: randomUUID(), reason: '' })).toThrow(/changed/);
    const next = { ...change, planningArea: 'Routes', nextStep: 'Review', plannedDueDate: null, expectedRevision: 1,
      expectedPlannedDueDate: change.plannedDueDate, mutationId: randomUUID() };
    f.store.updateCard({ id: f.card.id, plannedDueDate: '2028-02-22' });
    await expect(client.setCardPlanning(next)).rejects.toThrow(/changed/);
    expect(f.store.card(f.card.id)).toMatchObject({ planningArea: null, plannedDueDate: '2028-02-22' });
    const saved = await client.setCardPlanning({ ...next, expectedPlannedDueDate: '2028-02-22' });
    expect(saved).toMatchObject({ revision: 2, nextStep: 'Review', plannedDueDate: null });
    expect((await client.board(f.target)).cards[0]).toMatchObject({ id: f.card.id, planningArea: 'Routes', plannedDueDate: null });
    expect(f.store.runningSessionsForProject(f.project.id)).toEqual([]);
  } finally { await f.close(); }
});

it('binds table writes to the authenticated reader, current project rights, revision and session', async () => {
  const f = await tableService();
  try {
    const client = f.client(), { change } = f;
    expect((await f.post({ ...change, expectedMemberId: f.admin.member.id })).status).toBe(403);
    expect((await f.post({ ...change, workspaceId: randomUUID() })).status).toBe(403);
    for (const extra of [{ expectedPlannedDueDate: undefined }, { plannedDueDate: '2027-02-29' },
      { nextStep: 'password=synthetic' }]) expect((await f.post({ ...change, ...extra })).status).toBe(400);
    expect((await f.post(change, 'planning')).status).toBe(400);
    const priority = { ...f.target, priority: 'urgent' as const, mutationId: randomUUID() };
    f.switchTo(f.editor);
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.editor.member.id, 'manage_task', true);
    await expect(client.setCardPlanning({ ...change, expectedMemberId: f.editor.member.id })).rejects.toThrow(TeamRemoteAccessDeniedError);
    f.switchTo(f.admin);
    await expect(client.setCardPlanning(change)).rejects.toThrow(TeamRemoteAccessDeniedError);
    await expect(client.setCardPriority(priority)).rejects.toThrow(TeamRemoteAccessDeniedError);
    expect((await f.post(priority, 'priority')).status).toBe(403);
    const set = { ...priority, expectedMemberId: f.admin.member.id };
    expect(await client.setCardPriority(set)).toMatchObject({ priority: 'urgent', revision: 1 });
    await expect(client.setCardPriority({ ...set, expectedRevision: 1 })).rejects.toThrow();
    const dated = { ...change, expectedMemberId: f.admin.member.id, expectedRevision: 1 };
    const interrupted = f.client(async (url, init) => {
      const response = await fetch(url, init);
      f.switchTo(f.editor);
      return response;
    });
    await expect(interrupted.setCardPlanning(dated)).rejects.toThrow(TeamRemoteAccessDeniedError);
    f.switchTo(f.admin);
    expect((await client.setCardPlanning(dated)).repeated).toBe(true);
    setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.admin.member.id, 'read');
    await expect(client.setCardPlanning(dated)).rejects.toThrow(TeamRemoteAccessDeniedError);
    await expect(client.setCardPriority(set)).rejects.toThrow(TeamRemoteAccessDeniedError);
    revokeTeamMember(f.store.db, f.owner.credential, f.admin.member.id);
    await expect(client.setCardPlanning(dated)).rejects.toThrow(TeamRemoteAccessDeniedError);
    expect(cardRevision(f.store, f.card.id)).toBe(2);
  } finally { await f.close(); }
});

it('never retries a dated edit through an old text-only endpoint or trusts a partial receipt', async () => {
  const f = await tableService();
  try {
    const paths: string[] = [];
    for (const response of [new Response(null, { status: 404 }), Response.json({ cardId: f.card.id, revision: 1,
      planningArea: null, nextStep: null, repeated: false })]) {
      const client = f.client(async url => { paths.push(new URL(String(url)).pathname); return response; });
      await expect(client.setCardPlanning(f.change)).rejects.toThrow();
    }
    expect(paths).toEqual(Array(2).fill('/v1/projects/' + f.project.id + '/cards/' + f.card.id + '/table-plan'));
    f.store.updateCard({ id: f.card.id, plannedDueDate: '2028-03-20' });
    const legacy = { ...f.target, expectedMemberId: undefined, mutationId: randomUUID(), planningArea: null, nextStep: 'Read' };
    await f.client().setCardPlanning(legacy);
    expect(f.store.card(f.card.id).plannedDueDate).toBe('2028-03-20');
  } finally { await f.close(); }
});

it('lists bounded pending card decisions only for current project approvers', async () => {
  const f = fixture();
  const coordinator = new TeamCoordinatorHttp(f.store);
  try {
    const saved = proposeTeamCardPlanning(f.store, { credential: f.editor.credential,
      projectId: f.project.id, cardId: f.card.id, planningArea: 'Review', nextStep: 'Agree on scope',
      rationale: 'The card needs a next step.', baseRevision: 0, mutationId: randomUUID() }).request;
    const listing = listPendingTeamCardPlanningDecisions(f.store.db, { credential: f.admin.credential,
      projectId: f.project.id });
    expect(listing).toMatchObject({ truncated: false, items: [{ requestId: saved.id,
      cardId: f.card.id, cardTitle: f.card.title, authorName: 'Editor', hasSource: false }] });
    expect(() => listPendingTeamCardPlanningDecisions(f.store.db, { credential: f.editor.credential,
      projectId: f.project.id })).toThrow('not permitted');
    const base = await coordinator.start();
    const route = `${base}/v1/projects/${f.project.id}/planning-decisions`;
    const auth = (credential: string) => ({ Authorization: `Bearer ${credential}` });
    expect((await fetch(route, { headers: auth(f.editor.credential) })).status).toBe(403);
    const ownerList = await fetch(route, { headers: auth(f.owner.credential) });
    expect(ownerList.status).toBe(200);
    expect(await ownerList.json()).toMatchObject({ items: [{ requestId: saved.id }] });
    setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.admin.member.id, 'none');
    expect((await fetch(route, { headers: auth(f.admin.credential) })).status).toBe(403);
    decideTeamCardPlanning(f.store, { credential: f.owner.credential, projectId: f.project.id,
      cardId: f.card.id, requestId: saved.id, decision: 'reject', reason: 'Different scope',
      expectedRevision: 0, mutationId: randomUUID() });
    expect(listPendingTeamCardPlanningDecisions(f.store.db, { credential: f.owner.credential,
      projectId: f.project.id }).items).toEqual([]);
  } finally { await coordinator.close(); f.store.close(); }
});

it('limits the project decision feed to 100 and reports that more pending requests exist', () => {
  const f = fixture();
  try {
    const cards = [f.card, ...Array.from({ length: 3 }, (_, index) => f.store.createCard({
      projectId: f.project.id, columnId: f.store.snapshot(f.project.id).columns[0]!.id,
      title: `Synthetic review ${index}` }))];
    for (let index = 0; index < 101; index += 1) proposeTeamCardPlanning(f.store, {
      credential: f.editor.credential, projectId: f.project.id, cardId: cards[Math.floor(index / 30)]!.id,
      planningArea: 'Review', nextStep: `Step ${index}`, rationale: 'Separate proposal',
      baseRevision: 0, mutationId: randomUUID(),
    });
    const listing = listPendingTeamCardPlanningDecisions(f.store.db, { credential: f.owner.credential,
      projectId: f.project.id });
    expect(listing.items).toHaveLength(100);
    expect(listing.truncated).toBe(true);
  } finally { f.store.close(); }
});

it('keeps canonical planning revisioned; only owners and admins can apply it directly', () => {
  const f = fixture();
  try {
    const command = { credential: f.owner.credential, projectId: f.project.id, cardId: f.card.id,
      planningArea: '  Access  ', nextStep: '  Agree on roles  ', expectedRevision: 0, mutationId: randomUUID() };
    expect(setTeamCardPlanning(f.store, command)).toMatchObject({ planningArea: 'Access', nextStep: 'Agree on roles', revision: 1, repeated: false });
    expect(setTeamCardPlanning(f.store, command)).toMatchObject({ revision: 1, repeated: true });
    expect(f.store.card(f.card.id)).toMatchObject({ planningArea: 'Access', nextStep: 'Agree on roles' });
    expect(() => setTeamCardPlanning(f.store, { ...command, mutationId: randomUUID() })).toThrow('Card changed');
    expect(() => setTeamCardPlanning(f.store, { ...command, expectedRevision: 1 })).toThrow('Mutation ID');
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.editor.member.id, 'manage_task', true);
    expect(() => setTeamCardPlanning(f.store, { ...command, credential: f.editor.credential, expectedRevision: 1,
      mutationId: randomUUID() })).toThrow('Only a project owner or admin');
    expect(setTeamCardPlanning(f.store, { ...command, credential: f.admin.credential, planningArea: 'Review',
      nextStep: null, expectedRevision: 1, mutationId: randomUUID() })).toMatchObject({ revision: 2, nextStep: null });
    setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.admin.member.id, 'none');
    expect(() => setTeamCardPlanning(f.store, { ...command, credential: f.admin.credential, expectedRevision: 2,
      mutationId: randomUUID() })).toThrow('not permitted');
    revokeTeamMember(f.store.db, f.owner.credential, f.editor.member.id);
    expect(() => setTeamCardPlanning(f.store, { ...command, credential: f.editor.credential, expectedRevision: 2,
      mutationId: randomUUID() })).toThrow('credential is unavailable');
    mkdirSync(join(f.root, 'foreign'));
    const foreign = f.store.createProject({ name: 'Foreign', path: join(f.root, 'foreign') });
    const foreignCard = f.store.createCard({ projectId: foreign.id,
      columnId: f.store.snapshot(foreign.id).columns[0]!.id, title: 'Foreign task' });
    expect(() => setTeamCardPlanning(f.store, { ...command, cardId: foreignCard.id,
      expectedRevision: 0, mutationId: randomUUID() })).toThrow('unavailable');
    f.store.updateCard({ id: f.card.id, nextStep: 'Host changed the plan' });
    expect(() => setTeamCardPlanning(f.store, { ...command, expectedRevision: 2,
      mutationId: randomUUID() })).toThrow('Card changed');
  } finally { f.store.close(); }
});

it('shares bounded planning fields without exposing sensitive text and enforces HTTP rights', async () => {
  const f = fixture();
  const coordinator = new TeamCoordinatorHttp(f.store);
  try {
    const base = await coordinator.start();
    const board = (credential: string) => fetch(`${base}/v1/projects/${f.project.id}/board`,
      { headers: { Authorization: `Bearer ${credential}` } });
    const write = (credential: string, expectedRevision: number, mutationId = randomUUID()) =>
      fetch(`${base}/v1/projects/${f.project.id}/cards/${f.card.id}/planning`, { method: 'POST',
        headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ planningArea: 'Access', nextStep: 'Check the review', expectedRevision, mutationId }) });
    expect((await write(f.editor.credential, 0)).status).toBe(403);
    expect((await write(f.owner.credential, 0)).status).toBe(200);
    expect((await write(f.admin.credential, 0)).status).toBe(409);
    expect(checkedBoard(await (await board(f.editor.credential)).json()).cards[0]).toMatchObject({
      planningArea: 'Access', nextStep: 'Check the review', revision: 1 });
    f.store.updateCard({ id: f.card.id, plannedDueDate: '2026-12-09' });
    expect(checkedBoard(await (await board(f.editor.credential)).json()).cards[0]?.plannedDueDate).toBe('2026-12-09');
    const completed = f.store.setCardCompleted({ id: f.card.id, completed: true });
    expect(checkedBoard(await (await board(f.editor.credential)).json()).cards[0]?.completedAt).toBe(completed.completedAt);
    f.store.updateCard({ id: f.card.id, nextStep: `Token sk-${'a'.repeat(24)}` });
    const response = await (await board(f.editor.credential)).json();
    expect(JSON.stringify(response)).not.toContain('sk-');
    expect(checkedBoard(response).cards[0]).toMatchObject({ nextStep: '[Sensitive planning text hidden]' });
    expect(() => checkedBoard({ ...response, cards: [{ ...response.cards[0], nextStep: 'x'.repeat(241) }] }))
      .toThrow('invalid team board');
    expect(checkedBoard({ ...response, cards: [{ ...response.cards[0], planningArea: undefined,
      nextStep: undefined, plannedDueDate: undefined, completedAt: undefined }] }).cards[0]).toMatchObject({
      planningArea: null, nextStep: null, plannedDueDate: null, completedAt: null,
    });
    for (const invalid of [{ planningArea: 42 }, { nextStep: ['bad'] }, { plannedDueDate: false }, { completedAt: 'tomorrow' }, { completedAt: 12 }]) {
      expect(() => checkedBoard({ ...response, cards: [{ ...response.cards[0], ...invalid }] }))
        .toThrow('invalid team board');
    }
    expect(() => checkedBoard({ ...response, cards: [{ ...response.cards[0], plannedDueDate: '2026-02-30' }] }))
      .toThrow('invalid team board');
  } finally { await coordinator.close(); f.store.close(); }
});

it('keeps a member proposal separate until an admin accepts the exact current revision', () => {
  const f = fixture();
  try {
    const request = { credential: f.editor.credential, projectId: f.project.id, cardId: f.card.id,
      planningArea: 'Access', nextStep: 'Agree on roles', rationale: 'The current plan needs a clear owner.',
      baseRevision: 0, mutationId: randomUUID() };
    const submitted = proposeTeamCardPlanning(f.store, request);
    expect(submitted).toMatchObject({ repeated: false, request: { status: 'pending', baseRevision: 0 } });
    expect(proposeTeamCardPlanning(f.store, request)).toMatchObject({ repeated: true, request: { id: submitted.request.id } });
    expect(() => proposeTeamCardPlanning(f.store, { ...request, nextStep: 'Different' })).toThrow('Mutation ID');
    expect(() => proposeTeamCardPlanning(f.store, { ...request, mutationId: randomUUID(),
      rationale: `Key sk-${'a'.repeat(24)}` })).toThrow('sensitive content');
    expect(f.store.card(f.card.id)).toMatchObject({ planningArea: null, nextStep: null });
    expect(listTeamCardPlanningRequests(f.store.db, { credential: f.owner.credential,
      projectId: f.project.id, cardId: f.card.id })[0]).toMatchObject({ id: submitted.request.id,
      authorName: 'Editor', rationale: request.rationale });
    const decision = { credential: f.admin.credential, projectId: f.project.id, cardId: f.card.id,
      requestId: submitted.request.id, decision: 'accept' as const, reason: 'Reviewed for this project.',
      expectedRevision: 0, mutationId: randomUUID() };
    expect(() => decideTeamCardPlanning(f.store, { ...decision, credential: f.editor.credential })).toThrow('not permitted');
    expect(decideTeamCardPlanning(f.store, decision)).toMatchObject({ repeated: false,
      request: { status: 'accepted', committedRevision: 1 } });
    expect(decideTeamCardPlanning(f.store, decision)).toMatchObject({ repeated: true,
      request: { status: 'accepted', committedRevision: 1 } });
    expect(f.store.card(f.card.id)).toMatchObject({ planningArea: 'Access', nextStep: 'Agree on roles' });
    expect(() => decideTeamCardPlanning(f.store, { ...decision, mutationId: randomUUID() })).toThrow('already decided');
  } finally { f.store.close(); }
});

it('binds a chat or manager source to one authorized card without changing the card before review', async () => {
  const f = fixture();
  const coordinator = new TeamCoordinatorHttp(f.store);
  try {
    const human = postTeamProjectMessage(f.store, { credential: f.editor.credential, projectId: f.project.id,
      mutationId: randomUUID(), body: 'We should clarify the handoff.', topicCardId: f.card.id }).message;
    const replyId = randomUUID();
    f.store.db.prepare(`INSERT INTO team_manager_replies (id, workspace_id, project_id, mutation_id, requested_by,
      source_message_id, source_created_at, topic_card_id, question, body, cited_message_ids,
      agent_id, agent_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(replyId, f.owner.workspaceId, f.project.id, randomUUID(), f.owner.owner.id, human.id,
        human.createdAt, f.card.id, 'What is next?', 'Review the handoff.', JSON.stringify([human.id]),
        'codex', 'Codex', new Date().toISOString());
    const payload = { credential: f.editor.credential, projectId: f.project.id, cardId: f.card.id,
      planningArea: 'Handoff', nextStep: 'Agree on the review owner', rationale: 'Discussed by the team.',
      baseRevision: 0, mutationId: randomUUID(), sourceMessageId: human.id, sourceManagerReplyId: replyId };
    const result = proposeTeamCardPlanning(f.store, payload);
    expect(result.request).toMatchObject({ status: 'pending', sourceMessageId: human.id,
      sourceManagerReplyId: replyId });
    expect(proposeTeamCardPlanning(f.store, payload)).toMatchObject({ repeated: true, request: { id: result.request.id } });
    expect(() => proposeTeamCardPlanning(f.store, { ...payload, sourceManagerReplyId: null })).toThrow('Mutation ID');
    expect(f.store.card(f.card.id)).toMatchObject({ planningArea: null, nextStep: null });
    expect(listTeamCardPlanningRequests(f.store.db, { credential: f.owner.credential,
      projectId: f.project.id, cardId: f.card.id })[0]).toMatchObject({ sourceMessageId: human.id,
      sourceManagerReplyId: replyId });
    expect(teamCardPlanningSource(f.store.db, { credential: f.admin.credential, projectId: f.project.id,
      cardId: f.card.id, requestId: result.request.id })).toMatchObject({ available: true,
      message: { id: human.id, body: human.body }, managerReply: { id: replyId, body: 'Review the handoff.' } });
    expect(() => proposeTeamCardPlanning(f.store, { ...payload, mutationId: randomUUID(),
      sourceManagerReplyId: randomUUID() })).toThrow('source reply is unavailable');
    expect(() => proposeTeamCardPlanning(f.store, { ...payload, mutationId: randomUUID(),
      sourceMessageId: randomUUID(), sourceManagerReplyId: null })).toThrow('source message is unavailable');
    const other = f.store.createCard({ projectId: f.project.id,
      columnId: f.store.snapshot(f.project.id).columns[0]!.id, title: 'Other synthetic task' });
    expect(() => proposeTeamCardPlanning(f.store, { ...payload, cardId: other.id,
      mutationId: randomUUID() })).toThrow('source message is unavailable');
    const generated = postTeamProjectMessage(f.store, { credential: f.editor.credential, projectId: f.project.id,
      mutationId: randomUUID(), body: `${TEAM_WHITEBOARD_AI_MESSAGE_PREFIX} synthetic draft`,
      topicCardId: f.card.id }).message;
    expect(() => proposeTeamCardPlanning(f.store, { ...payload, mutationId: randomUUID(),
      sourceMessageId: generated.id, sourceManagerReplyId: null })).toThrow('source message is unavailable');
    const base = await coordinator.start();
    const sourceResponse = await fetch(`${base}/v1/projects/${f.project.id}/cards/${f.card.id}/planning-requests/${result.request.id}/source`,
      { headers: { Authorization: `Bearer ${f.admin.credential}` } });
    expect(sourceResponse.status).toBe(200);
    expect(await sourceResponse.json()).toMatchObject({ available: true, sourceMessageId: human.id,
      sourceManagerReplyId: replyId, managerReply: { body: 'Review the handoff.' } });
    const response = await fetch(`${base}/v1/projects/${f.project.id}/cards/${f.card.id}/planning-requests`, {
      method: 'POST', headers: { Authorization: `Bearer ${f.editor.credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, credential: undefined, mutationId: randomUUID(), sourceManagerReplyId: null }),
    });
    expect(response.status).toBe(200);
    expect((await response.json()).request).toMatchObject({ sourceMessageId: human.id, sourceManagerReplyId: null });
    expect(decideTeamCardPlanning(f.store, { credential: f.owner.credential, projectId: f.project.id,
      cardId: f.card.id, requestId: result.request.id, decision: 'accept', reason: 'Reviewed',
      expectedRevision: 0, mutationId: randomUUID() }).request).toMatchObject({ status: 'accepted',
      sourceMessageId: human.id, sourceManagerReplyId: replyId });
  } finally { await coordinator.close(); f.store.close(); }
});

it('inspects an older exact chat source and blocks acceptance after it disappears', () => {
  const f = fixture();
  try {
    const source = postTeamProjectMessage(f.store, { credential: f.editor.credential, projectId: f.project.id,
      mutationId: randomUUID(), body: 'Original proposal context.' }).message;
    const request = proposeTeamCardPlanning(f.store, { credential: f.editor.credential, projectId: f.project.id,
      cardId: f.card.id, planningArea: 'Review', nextStep: 'Check the source', rationale: 'Context from chat.',
      sourceMessageId: source.id, baseRevision: 0, mutationId: randomUUID() }).request;
    for (let index = 0; index < 101; index++) postTeamProjectMessage(f.store, {
      credential: f.editor.credential, projectId: f.project.id, mutationId: randomUUID(),
      body: `Later synthetic note ${index}` });
    // Messages saved within one millisecond still follow insertion order.
    f.store.db.prepare('UPDATE team_project_messages SET created_at = ? WHERE project_id = ?')
      .run('2026-01-01T00:00:00.000Z', f.project.id);
    expect(listTeamProjectMessages(f.store, { credential: f.admin.credential,
      projectId: f.project.id }).some((message) => message.id === source.id)).toBe(false);
    expect(teamCardPlanningSource(f.store.db, { credential: f.admin.credential,
      projectId: f.project.id, cardId: f.card.id, requestId: request.id })).toMatchObject({
        available: true, message: { id: source.id, body: source.body }, managerReply: null });
    expect(() => teamCardPlanningSource(f.store.db, { credential: f.admin.credential,
      projectId: f.project.id, cardId: randomUUID(), requestId: request.id })).toThrow('unavailable');
    f.store.db.prepare('DELETE FROM team_project_messages WHERE id = ?').run(source.id);
    expect(teamCardPlanningSource(f.store.db, { credential: f.owner.credential,
      projectId: f.project.id, cardId: f.card.id, requestId: request.id })).toMatchObject({
        available: false, message: null });
    expect(() => decideTeamCardPlanning(f.store, { credential: f.admin.credential, projectId: f.project.id,
      cardId: f.card.id, requestId: request.id, decision: 'accept', reason: '', expectedRevision: 0,
      mutationId: randomUUID() })).toThrow('source is unavailable');
    expect(f.store.card(f.card.id)).toMatchObject({ planningArea: null, nextStep: null });
    expect(decideTeamCardPlanning(f.store, { credential: f.admin.credential, projectId: f.project.id,
      cardId: f.card.id, requestId: request.id, decision: 'reject', reason: 'Source unavailable.',
      expectedRevision: 0, mutationId: randomUUID() }).request.status).toBe('rejected');
    setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.editor.member.id, 'none');
    expect(() => teamCardPlanningSource(f.store.db, { credential: f.editor.credential,
      projectId: f.project.id, cardId: f.card.id, requestId: request.id })).toThrow('not permitted');
  } finally { f.store.close(); }
});

it('migrates an old planning table and preserves the date when accepting a stored request without a date flag', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-planning-migration-'));
  roots.push(root);
  const path = join(root, 'studio.sqlite');
  const old = new Database(path);
  old.exec(`CREATE TABLE team_card_planning_requests (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, project_id TEXT NOT NULL,
    card_id TEXT NOT NULL, author_id TEXT NOT NULL, planning_area TEXT,
    next_step TEXT, rationale TEXT NOT NULL, base_revision INTEGER NOT NULL,
    status TEXT NOT NULL, created_at TEXT NOT NULL, decided_at TEXT,
    decided_by TEXT, decision_reason TEXT, committed_revision INTEGER,
    submit_mutation_id TEXT NOT NULL, decision_mutation_id TEXT,
    UNIQUE(workspace_id, submit_mutation_id), UNIQUE(workspace_id, decision_mutation_id));`);
  old.close();
  const store = new StudioStore(path);
  try {
    const names = (store.db.pragma('table_info(team_card_planning_requests)') as Array<{ name: string }>).map((column) => column.name);
    expect(names).toContain('source_message_id');
    expect(names).toContain('source_manager_reply_id');
    expect(names).toContain('planned_due_date');
    expect(names).toContain('updates_planned_due_date');
    const project = store.createProject({ name: 'Legacy fixture', path: root });
    const card = store.createCard({ projectId: project.id,
      columnId: store.snapshot(project.id).columns[0]!.id, title: 'Legacy card' });
    store.updateCard({ id: card.id, plannedDueDate: '2026-12-09' });
    const revision = cardRevision(store, card.id);
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Legacy team',
      projectId: project.id, ownerName: 'Owner' });
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const requestId = randomUUID();
    store.db.prepare(`INSERT INTO team_card_planning_requests (id, workspace_id, project_id, card_id,
      author_id, planning_area, next_step, rationale, base_revision, status, created_at, submit_mutation_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`).run(requestId, owner.workspaceId,
        project.id, card.id, editor.member.id, 'Legacy', 'Review', 'Old request', revision,
        new Date().toISOString(), randomUUID());
    expect(listTeamCardPlanningRequests(store.db, { credential: owner.credential,
      projectId: project.id, cardId: card.id })[0]).toMatchObject({
      plannedDueDate: null, updatesPlannedDueDate: false });
    decideTeamCardPlanning(store, { credential: owner.credential, projectId: project.id,
      cardId: card.id, requestId, decision: 'accept', reason: '', expectedRevision: revision,
      mutationId: randomUUID() });
    expect(store.card(card.id)).toMatchObject({ planningArea: 'Legacy',
      nextStep: 'Review', plannedDueDate: '2026-12-09' });
  } finally { store.close(); }
});

it('keeps a proposed date and source separate until an admin accepts the exact current revision', () => {
  const f = fixture();
  try {
    f.store.updateCard({ id: f.card.id, plannedDueDate: '2026-12-09' });
    const startingRevision = cardRevision(f.store, f.card.id);
    const source = postTeamProjectMessage(f.store, { credential: f.editor.credential,
      projectId: f.project.id, mutationId: randomUUID(), body: 'Move the review to Thursday.',
      topicCardId: f.card.id }).message;
    const proposal = { credential: f.editor.credential, projectId: f.project.id, cardId: f.card.id,
      planningArea: 'Review', nextStep: 'Confirm the handoff', plannedDueDate: '2026-12-10',
      rationale: 'The team needs a review day.', sourceMessageId: source.id,
      baseRevision: startingRevision, mutationId: randomUUID() };
    expect(() => proposeTeamCardPlanning(f.store, { ...proposal, plannedDueDate: '2026-02-30' }))
      .toThrow('Invalid planned date');
    const submitted = proposeTeamCardPlanning(f.store, proposal);
    expect(submitted.request).toMatchObject({ status: 'pending', plannedDueDate: '2026-12-10',
      updatesPlannedDueDate: true, sourceMessageId: source.id });
    expect(proposeTeamCardPlanning(f.store, proposal)).toMatchObject({ repeated: true,
      request: { id: submitted.request.id } });
    expect(() => proposeTeamCardPlanning(f.store, { ...proposal, plannedDueDate: null }))
      .toThrow('Mutation ID');
    expect(f.store.card(f.card.id)).toMatchObject({ plannedDueDate: '2026-12-09',
      planningArea: null, nextStep: null });
    expect(() => setTeamCardPlanning(f.store, { credential: f.editor.credential,
      projectId: f.project.id, cardId: f.card.id, planningArea: 'Direct', nextStep: null,
      expectedRevision: startingRevision, mutationId: randomUUID() })).toThrow('not permitted');
    expect(listPendingTeamCardPlanningDecisions(f.store.db, { credential: f.admin.credential,
      projectId: f.project.id }).items).toEqual([expect.objectContaining({
        requestId: submitted.request.id, cardId: f.card.id, hasSource: true })]);
    expect(teamCardPlanningSource(f.store.db, { credential: f.admin.credential,
      projectId: f.project.id, cardId: f.card.id, requestId: submitted.request.id }))
      .toMatchObject({ available: true, sourceMessageId: source.id });
    f.store.updateCard({ id: f.card.id, title: 'A later host change' });
    expect(() => decideTeamCardPlanning(f.store, { credential: f.admin.credential,
      projectId: f.project.id, cardId: f.card.id, requestId: submitted.request.id,
      decision: 'accept', reason: '', expectedRevision: startingRevision, mutationId: randomUUID() }))
      .toThrow('Card changed');
    expect(f.store.card(f.card.id).plannedDueDate).toBe('2026-12-09');
    decideTeamCardPlanning(f.store, { credential: f.admin.credential, projectId: f.project.id,
      cardId: f.card.id, requestId: submitted.request.id, decision: 'reject',
      reason: 'The card changed.', expectedRevision: startingRevision, mutationId: randomUUID() });
    const newerRevision = cardRevision(f.store, f.card.id);
    const current = proposeTeamCardPlanning(f.store, { ...proposal, mutationId: randomUUID(),
      baseRevision: newerRevision, plannedDueDate: null }).request;
    expect(decideTeamCardPlanning(f.store, { credential: f.admin.credential,
      projectId: f.project.id, cardId: f.card.id, requestId: current.id,
      decision: 'accept', reason: '', expectedRevision: newerRevision, mutationId: randomUUID() }).request)
      .toMatchObject({ status: 'accepted', plannedDueDate: null, updatesPlannedDueDate: true });
    expect(f.store.card(f.card.id)).toMatchObject({ planningArea: 'Review',
      nextStep: 'Confirm the handoff', plannedDueDate: null });
  } finally { f.store.close(); }
});

it('rejects stale/revoked proposals and keeps rejected decisions after reopening the database', () => {
  const f = fixture();
  let closed = false;
  try {
    const make = (baseRevision: number) => proposeTeamCardPlanning(f.store, { credential: f.editor.credential,
      projectId: f.project.id, cardId: f.card.id, planningArea: 'Review', nextStep: 'Check the plan',
      rationale: 'An explicit step helps the team.', baseRevision, mutationId: randomUUID() }).request;
    const stale = make(0);
    f.store.updateCard({ id: f.card.id, title: 'Host revised task' });
    expect(() => decideTeamCardPlanning(f.store, { credential: f.owner.credential, projectId: f.project.id,
      cardId: f.card.id, requestId: stale.id, decision: 'accept', reason: '', expectedRevision: 0,
      mutationId: randomUUID() })).toThrow('Card changed');
    expect(decideTeamCardPlanning(f.store, { credential: f.owner.credential, projectId: f.project.id,
      cardId: f.card.id, requestId: stale.id, decision: 'reject', reason: 'Outdated after the host edit.',
      expectedRevision: 0, mutationId: randomUUID() }).request.status).toBe('rejected');
    const current = make(1);
    setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.editor.member.id, 'none');
    expect(() => decideTeamCardPlanning(f.store, { credential: f.owner.credential, projectId: f.project.id,
      cardId: f.card.id, requestId: current.id, decision: 'accept', reason: '', expectedRevision: 1,
      mutationId: randomUUID() })).toThrow('no longer has planning rights');
    expect(() => listTeamCardPlanningRequests(f.store.db, { credential: f.editor.credential,
      projectId: f.project.id, cardId: f.card.id })).toThrow('not permitted');
    const rejected = decideTeamCardPlanning(f.store, { credential: f.owner.credential, projectId: f.project.id,
      cardId: f.card.id, requestId: current.id, decision: 'reject', reason: 'Member access was removed.',
      expectedRevision: 1, mutationId: randomUUID() });
    expect(rejected.request.status).toBe('rejected');
    f.store.close();
    closed = true;
    const reopened = new StudioStore(join(f.root, 'studio.sqlite'));
    try {
      expect(listTeamCardPlanningRequests(reopened.db, { credential: f.owner.credential,
        projectId: f.project.id, cardId: f.card.id }).find((item) => item.id === current.id))
        .toMatchObject({ status: 'rejected', decisionReason: 'Member access was removed.' });
    } finally { reopened.close(); }
  } finally { if (!closed) f.store.close(); }
});

it('accepts a member proposal through the authenticated HTTP path and denies direct member edits', async () => {
  const f = fixture(); const coordinator = new TeamCoordinatorHttp(f.store);
  try {
    const base = await coordinator.start();
    const route = `${base}/v1/projects/${f.project.id}/cards/${f.card.id}`;
    const post = (credential: string, suffix: string, payload: object) => fetch(`${route}/${suffix}`, {
      method: 'POST', headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const proposed = await post(f.editor.credential, 'planning-requests', { planningArea: 'Access',
      nextStep: 'Confirm roles', rationale: 'The team needs a named next step.', baseRevision: 0, mutationId: randomUUID() });
    expect(proposed.status).toBe(200);
    const requestId = (await proposed.json()).request.id as string;
    expect((await post(f.editor.credential, 'planning', { planningArea: 'Access', nextStep: 'Confirm roles',
      expectedRevision: 0, mutationId: randomUUID() })).status).toBe(403);
    expect((await post(f.editor.credential, `planning-requests/${requestId}/decision`, {
      decision: 'accept', reason: '', expectedRevision: 0, mutationId: randomUUID() })).status).toBe(403);
    expect((await post(f.owner.credential, `planning-requests/${requestId}/decision`, {
      decision: 'accept', reason: 'Checked with the team.', expectedRevision: 0, mutationId: randomUUID() })).status).toBe(200);
    const list = await fetch(`${route}/planning-requests`, { headers: { Authorization: `Bearer ${f.editor.credential}` } });
    expect((await list.json())[0]).toMatchObject({ id: requestId, status: 'accepted', committedRevision: 1 });
    expect(checkedBoard(await (await fetch(`${base}/v1/projects/${f.project.id}/board`,
      { headers: { Authorization: `Bearer ${f.editor.credential}` } })).json()).cards[0])
      .toMatchObject({ planningArea: 'Access', nextStep: 'Confirm roles', revision: 1 });
  } finally { await coordinator.close(); f.store.close(); }
});
