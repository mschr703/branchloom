import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { changeDecisionTopic, decisionTopics, rulesFor } from '../../src/main/team-decision-topics';
import { bindManagerRun, recordLocalManagerResult } from '../../src/main/team-manager-results';
import { teamManagerCoordination } from '../../src/main/team-manager-coordination';
import { checkedManagerOverview } from '../../src/main/team-manager-response';
import { readConflict } from '../../src/main/team-conflict';
import { readDecisionPost } from '../../src/shared/team-decision';
import { addStarterRules } from '../../src/main/review-rules';
import { recommendation } from '../../src/shared/team-conflict';
import { exchangeManagerDecisions, managerDecisionStale } from '../../src/main/manager-run-decisions';
import { recordSessionLaunch, recordSessionStartPackage } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { coordinationForCard, installTeamCoordination, postLocalCoordination, postTeamCoordination,
  readLocalCoordination, readTeamRunCoordination, recordTeamCoordinationLaunch, saveTeamCoordination, teamCoordination,
  teamCoordinationBlocker } from '../../src/main/team-coordination';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';

let store: StudioStore;
afterEach(() => store?.close());

function fixture() {
  store = new StudioStore(':memory:');
  const db = store.db;
  const stamp = new Date().toISOString();
  const projectId = randomUUID(), otherId = randomUUID();
  const columnId = randomUUID(), secondColumn = randomUUID(), otherColumn = randomUUID();
  const project = db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, ?)');
  project.run(projectId, 'Demo', 'demo', stamp);
  project.run(otherId, 'Other', 'other', stamp);
  const column = db.prepare('INSERT INTO columns (id, project_id, name, position) VALUES (?, ?, ?, ?)');
  column.run(columnId, projectId, 'Next', 0);
  column.run(secondColumn, projectId, 'Review', 1);
  column.run(otherColumn, otherId, 'Other', 0);
  const task = (title: string) => store.createCard({ projectId, columnId, title, description: 'hidden brief' });
  const a = task('API'), b = task('UI'), c = task('Docs');
  const other = store.createCard({ projectId: otherId, columnId: otherColumn, title: 'Private' });
  const owner = createTeamWorkspace(db, { projectId, ownerName: 'Owner', workspaceName: 'Workspace' });
  const join = (role: 'admin' | 'editor' | 'viewer') => acceptTeamMemberInvite(db,
    createTeamMemberInvite(db, owner.credential, owner.workspaceId, role).secret, role);
  const admin = join('admin'), editor = join('editor'), viewer = join('viewer');
  const target = { workspaceId: owner.workspaceId, projectId, cardId: a.id };
  const create = { ...target, credential: owner.credential, cardIds: [a.id, b.id], groupId: null,
    expectedRevision: 0, agreement: 'Read the timestamp field in UTC.' };
  const save = () => saveTeamCoordination(store, create).group!;
  const read = () => teamCoordination(store, { ...target, credential: owner.credential }).group!;
  const agent = store.saveAgent({ name: 'Synthetic', command: 'demo', model: null, enabled: true, kind: 'custom', args: [] });
  const local = (cardId: string) => store.createSession({ cardId, agentId: agent.id });
  // The host normally reserves against Git. Seed a synthetic authenticated worker without starting a CLI.
  const member = (state = 'running', expiresAt = '2099-01-01T00:00:00.000Z') => {
    const group = read();
    const runId = randomUUID(), deviceId = randomUUID();
    db.prepare(`INSERT INTO team_member_runs (id, workspace_id, project_id, card_id, actor_id, device_id,
      mutation_id, card_revision, base_commit, card_title, card_brief, state, created_at, expires_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`)
      .run(runId, owner.workspaceId, projectId, a.id, editor.member.id, deviceId, randomUUID(), 'a'.repeat(40),
        a.title, 'hidden session brief', state, stamp, expiresAt, stamp);
    setTeamCapabilityGrant(db, owner.credential, projectId, editor.member.id, 'start_agent', true);
    return { ...target, credential: editor.credential, runId, deviceId, groupId: group.id, revision: group.revision };
  };
  return { db, projectId, a, b, c, other, secondColumn, owner, admin, editor, viewer, target, create, save, read, local, member };
}

it('allows project readers and restricts plan acceptance to project admins and owners, even with individual grants', () => {
  const { db, projectId, owner, admin, editor, viewer, target, create, other } = fixture();
  expect(coordinationForCard(store, other.id)).toBeNull();
  expect(teamCoordination(store, { ...target, credential: viewer.credential })).toMatchObject({ canManage: false, group: null });
  setTeamCapabilityGrant(db, owner.credential, projectId, editor.member.id, 'accept_plan', true);
  expect(() => saveTeamCoordination(store, { ...create, credential: editor.credential })).toThrow(/not permitted/);
  setTeamProjectAccess(db, owner.credential, projectId, admin.member.id, 'read');
  expect(() => saveTeamCoordination(store, { ...create, credential: admin.credential })).toThrow(/not permitted/);
  setTeamProjectAccess(db, owner.credential, projectId, admin.member.id, 'edit');
  const result = saveTeamCoordination(store, { ...create, credential: admin.credential });
  expect(result).toMatchObject({ canManage: true, group: { stale: false, revision: 1 } });
  const snapshot = teamCoordination(store, { ...target, credential: viewer.credential });
  expect(snapshot.group).toEqual(result.group);
  expect(snapshot.canManage).toBe(false);
  expect(JSON.stringify(snapshot)).not.toContain('hidden');
  expect(JSON.stringify(snapshot)).not.toContain(viewer.credential);
  expect(() => teamCoordination(store, { ...target, workspaceId: randomUUID(), credential: owner.credential })).toThrow();
  expect(() => teamCoordination(store, { ...target, cardId: other.id, credential: owner.credential })).toThrow();
  setTeamProjectAccess(db, owner.credential, projectId, viewer.member.id, 'none');
  expect(() => teamCoordination(store, { ...target, credential: viewer.credential })).toThrow(/not permitted/);
});

it('keeps one group per card, checks all participants atomically and detects stale writes and detach races', () => {
  const { a, b, c, other, create, save, read } = fixture();
  for (const cardIds of [[a.id], [a.id, a.id], [b.id, c.id], [a.id, other.id], [a.id, 'fake'], [a.id, ...new Array(1)],
    [a.id, ...Array.from({ length: 8 }, () => randomUUID())]]) {
    expect(() => saveTeamCoordination(store, { ...create, cardIds })).toThrow();
  }
  const first = save();
  expect(() => save()).toThrow(/changed/);
  expect(() => saveTeamCoordination(store, { ...create, cardId: c.id, cardIds: [c.id, b.id] })).toThrow(/changed/);
  expect(coordinationForCard(store, c.id)).toBeNull();
  const update = { ...create, groupId: first.id, expectedRevision: 1, cardIds: [a.id, c.id] };
  const second = saveTeamCoordination(store, update).group!;
  expect(second).toMatchObject({ id: first.id, revision: 2 });
  expect(coordinationForCard(store, b.id)).toBeNull();
  expect(coordinationForCard(store, c.id)).toEqual(second);
  const remove = { ...update, remove: true, cardIds: [], agreement: '' };
  expect(() => saveTeamCoordination(store, remove)).toThrow(/changed/);
  expect(read()).toEqual(second);
  expect(saveTeamCoordination(store, { ...remove, expectedRevision: 2 }).group).toBeNull();
  expect(coordinationForCard(store, c.id)).toBeNull();
});

it('preserves the approved agreement across column moves and flags changed, archived and removed peers', () => {
  const { db, b, secondColumn, create, save, read } = fixture();
  const first = save();
  installTeamCoordination(db);
  store.moveCard({ id: b.id, columnId: secondColumn });
  store.updateCard({ id: b.id, priority: 'high' });
  const moved = read();
  expect(moved.cards[1]!.revision).toBeGreaterThan(first.cards[1]!.revision!);
  expect(moved).toEqual({ ...first, cards: [first.cards[0], { ...first.cards[1], revision: moved.cards[1]!.revision }] });
  for (const change of [{ title: 'New title' }, { description: 'hidden revision' },
    { planningArea: 'hidden area' }, { nextStep: 'hidden next step' }]) {
    const before = read();
    store.updateCard({ id: b.id, ...change });
    const stale = read();
    expect(stale).toMatchObject({ agreement: first.agreement, stale: true, revision: before.revision });
    expect(stale.cards[1]).toMatchObject({ active: true, changed: true });
    expect(JSON.stringify(stale)).not.toContain('hidden');
    expect(saveTeamCoordination(store, { ...create, groupId: first.id, expectedRevision: before.revision }).group?.stale).toBe(false);
  }
  store.setCardArchived({ id: b.id, archived: true });
  expect(read().cards[1]).toMatchObject({ id: b.id, changed: true, active: false });
  expect(() => saveTeamCoordination(store, { ...create, groupId: first.id, expectedRevision: read().revision })).toThrow();
  db.prepare('DELETE FROM cards WHERE id = ?').run(b.id);
  expect(read().cards[1]).toMatchObject({ id: b.id, changed: true, active: false, title: 'Karte entfernt' });
  expect(read().stale).toBe(true);
});

it('locks all previous and new participants while busy but permits an expired reservation', () => {
  const { db, a, b, c, create, save, local, member } = fixture();
  const run = local(c.id);
  expect(teamCoordination(store, { ...create, cardId: c.id }).locked).toBe(true);
  expect(teamCoordination(store, create).locked).toBe(false);
  const group = save();
  const update = { ...create, groupId: group.id, expectedRevision: 1, cardIds: [a.id, c.id] };
  expect(() => saveTeamCoordination(store, update)).toThrow(/locked/);
  store.finishSession(run.id, 'exited', 0);
  const peer = local(b.id);
  expect(teamCoordination(store, create).locked).toBe(true);
  expect(() => saveTeamCoordination(store, update)).toThrow(/locked/);
  expect(() => saveTeamCoordination(store, { ...update, remove: true, cardIds: [], agreement: '' })).toThrow(/locked/);
  store.finishSession(peer.id, 'exited', 0);
  const reservation = member('reserved');
  expect(() => readTeamRunCoordination(store, reservation)).toThrow();
  expect(() => saveTeamCoordination(store, update)).toThrow(/locked/);
  db.prepare("UPDATE team_member_runs SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(reservation.runId);
  expect(teamCoordination(store, create).locked).toBe(false);
  expect(saveTeamCoordination(store, update).group?.revision).toBe(2);
});

it('authenticates every worker read and write through dispatch and revocation without exposing private fields', () => {
  const { db, b, owner, editor, projectId, save, member, read } = fixture();
  save();
  const worker = member('dispatching');
  const post = { ...worker, mutationId: randomUUID(), kind: 'note' as const, text: 'Schema v1' };
  expect(readTeamRunCoordination(store, worker).canManage).toBe(false);
  const result = postTeamCoordination(store, post);
  expect(result.group?.messages).toHaveLength(1);
  expect(JSON.stringify(result)).not.toMatch(/hidden|credential|deviceId|actorId|mutationId/);
  db.prepare("UPDATE team_member_runs SET state = 'running' WHERE id = ?").run(worker.runId);
  expect(postTeamCoordination(store, post)).toEqual(result);
  expect(() => postTeamCoordination(store, { ...post, text: 'Schema v2' })).toThrow(/changed/);
  const blocked = (data: typeof post) => {
    expect(() => readTeamRunCoordination(store, data)).toThrow();
    expect(() => postTeamCoordination(store, data)).toThrow();
  };
  for (const override of [{ credential: owner.credential }, { workspaceId: randomUUID() }, { projectId: randomUUID() },
    { runId: randomUUID() }, { cardId: b.id }, { deviceId: randomUUID() }, { groupId: randomUUID() }, { revision: 2 }])
    blocked({ ...post, ...override });
  db.prepare('UPDATE team_member_runs SET stop_requested_at = ? WHERE id = ?').run(new Date().toISOString(), worker.runId);
  blocked(post);
  db.prepare('UPDATE team_member_runs SET stop_requested_at = NULL WHERE id = ?').run(worker.runId);
  setTeamCapabilityGrant(db, owner.credential, projectId, editor.member.id, 'start_agent', false);
  blocked(post);
  setTeamCapabilityGrant(db, owner.credential, projectId, editor.member.id, 'start_agent', true);
  revokeTeamMember(db, owner.credential, editor.member.id);
  blocked(post);
  expect(read().messages).toHaveLength(1);
});

it('accepts a single answer from another participating card, with real run IDs and no old-revision replay', () => {
  const { db, b, target, save, member, local, create, read } = fixture();
  const group = save();
  const worker = member();
  const session = local(b.id);
  recordTeamCoordinationLaunch(store, b.id, session.id, group);
  store.appendOutput(session.id, 'hidden local output');
  const question = { ...worker, mutationId: randomUUID(), kind: 'question' as const, text: 'UTC?' };
  const ask = postTeamCoordination(store, question).group!.messages[0]!;
  expect(ask).toMatchObject({ cardId: target.cardId, runId: worker.runId, kind: 'question' });
  expect(() => postTeamCoordination(store, { ...question, kind: 'answer', replyTo: ask.id, mutationId: randomUUID() })).toThrow();
  const answer = { ...target, cardId: b.id, groupId: group.id, revision: 1, mutationId: randomUUID(),
    kind: 'answer' as const, replyTo: ask.id, text: 'Use UTC.', runId: session.id };
  expect(() => postLocalCoordination(store, { ...answer, runId: worker.runId })).toThrow();
  expect(() => postLocalCoordination(store, { ...answer, cardId: target.cardId })).toThrow();
  expect(() => postLocalCoordination(store, { ...answer, replyTo: randomUUID() })).toThrow();
  const result = postLocalCoordination(store, answer);
  expect(result.messages).toHaveLength(2);
  expect(result.messages[1]).toMatchObject({ runId: session.id, replyTo: ask.id, cardId: b.id });
  expect(JSON.stringify(result)).not.toContain('hidden');
  expect(postLocalCoordination(store, answer)).toEqual(result);
  expect(() => postLocalCoordination(store, { ...answer, mutationId: randomUUID() })).toThrow();
  expect(() => postLocalCoordination(store, { ...answer, kind: 'note', mutationId: randomUUID() })).toThrow();
  store.finishSession(session.id, 'exited', 0);
  expect(() => postLocalCoordination(store, answer)).toThrow();
  db.prepare("UPDATE team_member_runs SET state = 'succeeded' WHERE id = ?").run(worker.runId);
  expect(() => readTeamRunCoordination(store, worker)).toThrow();
  const next = saveTeamCoordination(store, { ...create, groupId: group.id, expectedRevision: 1 }).group!;
  expect(next.messages).toEqual([]);
  expect(read()).toEqual(next);
  const later = local(b.id);
  expect(() => postLocalCoordination(store, { ...answer, revision: 2, runId: later.id, mutationId: randomUUID() })).toThrow();
});

it('reserves an answer slot for every outstanding question within twenty revision-scoped messages', () => {
  const { b, save, member, local, target } = fixture();
  const group = save();
  const worker = member();
  const session = local(b.id);
  recordTeamCoordinationLaunch(store, b.id, session.id, group);
  const post = (kind: 'note' | 'question') => postTeamCoordination(store,
    { ...worker, mutationId: randomUUID(), kind, text: 'UTC' }).group!.messages.at(-1)!;
  for (let i = 0; i < 16; i++) post('note');
  const first = post('question'), second = post('question');
  expect(() => post('question')).toThrow(/limit/);
  expect(() => post('note')).toThrow(/limit/);
  const answer = { ...target, cardId: b.id, groupId: group.id, revision: group.revision, runId: session.id,
    mutationId: randomUUID(), kind: 'answer' as const, replyTo: first.id, text: 'Yes' };
  postLocalCoordination(store, answer);
  expect(() => post('note')).toThrow(/limit/);
  const final = { ...answer, mutationId: randomUUID(), replyTo: second.id };
  expect(postLocalCoordination(store, final).messages).toHaveLength(20);
  expect(postLocalCoordination(store, final).messages).toHaveLength(20);
  expect(() => post('note')).toThrow(/limit/);
});

it('blocks live access after a peer edit while keeping the previous agreement visible for review', () => {
  const { b, save, member, local, read, target } = fixture();
  const group = save();
  const worker = member();
  const session = local(b.id);
  recordTeamCoordinationLaunch(store, b.id, session.id, group);
  store.updateCard({ id: b.id, description: 'hidden revised plan' });
  expect(read()).toMatchObject({ stale: true, id: group.id, agreement: group.agreement });
  expect(() => readTeamRunCoordination(store, worker)).toThrow(/changed/);
  expect(() => postTeamCoordination(store, { ...worker, mutationId: randomUUID(), kind: 'note', text: 'UTC' })).toThrow();
  expect(() => postLocalCoordination(store, { ...target, cardId: b.id, groupId: group.id, revision: 1,
    runId: session.id, mutationId: randomUUID(), kind: 'note', text: 'UTC' })).toThrow(/changed/);
  expect(read().messages).toEqual([]);
});

it('rejects invalid and sensitive full text and hides a sensitive card title before clipping', () => {
  const { b, create, save, member, read, owner } = fixture();
  const unsafe = [' ', 'x\x00', 'x\u202e', 'Bearer example', 'password=example', owner.credential, 'sk-' + 'x'.repeat(25),
    'Authorization: Basic synthetic', 'Cookie: test=sample', 'Set-Cookie: id=value; Secure', 'https://example.invalid/?X-Amz-Signature=synthetic',
    'http://example.invalid/?x-goog-signature=synthetic', 'access_token=synthetic'];
  for (const agreement of [...unsafe, 'a'.repeat(1201)]) expect(() => saveTeamCoordination(store,
    { ...create, agreement })).toThrow();
  store.updateCard({ id: b.id, title: 't'.repeat(165) + ' Bearer example' });
  expect(save().cards[1]?.title).toBe('[Sensitive title hidden]');
  const run = member();
  for (const text of [...unsafe, 'x'.repeat(481)]) expect(() => postTeamCoordination(store,
    { ...run, mutationId: randomUUID(), text, kind: 'note' })).toThrow();
  expect(read().messages).toHaveLength(0);
});

it('does not release an earlier session if the response arrived after it ended', () => {
  const { a, b, target, save, local } = fixture();
  const group = save();
  const request = local(a.id);
  expect(teamCoordinationBlocker(store, a.id)).toBeNull();
  expect(teamCoordinationBlocker(store, a.id, null)).toContain('Nachweis');
  expect(teamCoordinationBlocker(store, a.id, request.id)).toContain('Nachweis');
  recordTeamCoordinationLaunch(store, a.id, request.id, group);
  expect(teamCoordinationBlocker(store, a.id, request.id)).toBeNull();
  expect(teamCoordinationBlocker(store, b.id, request.id)).toContain('Nachweis');
  const scope = { ...target, groupId: group.id, revision: group.revision };
  const posted = postLocalCoordination(store, { ...scope, runId: request.id, mutationId: randomUUID(),
    kind: 'question', text: 'Which format?' });
  store.finishSession(request.id, 'exited', 0);
  expect(teamCoordinationBlocker(store, a.id, request.id)).toContain('Fragen offen');
  expect(teamCoordinationBlocker(store, b.id)).toContain('Fragen offen');
  const peer = local(b.id);
  recordTeamCoordinationLaunch(store, b.id, peer.id, group);
  postLocalCoordination(store, { ...scope, cardId: b.id, runId: peer.id, mutationId: randomUUID(),
    kind: 'answer', replyTo: posted.messages[0]!.id, text: 'ISO 8601' });
  store.finishSession(peer.id, 'exited', 0);
  expect(teamCoordinationBlocker(store, a.id, request.id)).toContain('abgerufen');
  expect(() => readLocalCoordination(store, { ...scope, runId: request.id })).toThrow();
  const replacement = local(a.id);
  recordTeamCoordinationLaunch(store, a.id, replacement.id, group);
  const after = readLocalCoordination(store, { ...scope, runId: replacement.id });
  expect(after.messages[0]?.askingRunEnded).toBe(true);
  expect(after.messages.at(-1)?.fetchedAt).toBeNull();
  expect(teamCoordinationBlocker(store, a.id, request.id)).toContain('abgerufen');
  expect(teamCoordinationBlocker(store, a.id, replacement.id)).toBeNull();
  expect(teamCoordinationBlocker(store, b.id, peer.id)).toBeNull();
});

it('only records an agent fetch for answers to questions from that exact live session', () => {
  const { a, b, target, save, local, read } = fixture();
  const group = save();
  const request = local(a.id), peer = local(b.id);
  const source = { ...target, groupId: group.id, revision: group.revision, runId: request.id };
  const other = { ...source, cardId: b.id, runId: peer.id };
  expect(() => readLocalCoordination(store, source)).toThrow();
  expect(() => postLocalCoordination(store, { ...source, kind: 'note', text: 'Not bound', mutationId: randomUUID() })).toThrow();
  recordTeamCoordinationLaunch(store, a.id, request.id, group);
  recordTeamCoordinationLaunch(store, b.id, peer.id, group);
  const ask = postLocalCoordination(store, { ...source, kind: 'question', mutationId: randomUUID(), text: 'Quantity?' });
  postLocalCoordination(store, { ...other, kind: 'answer', replyTo: ask.messages[0]!.id,
    mutationId: randomUUID(), text: 'Integer.' });
  expect(readLocalCoordination(store, other).messages.at(-1)?.fetchedAt).toBeNull();
  expect(read().messages.at(-1)?.fetchedAt).toBeNull();
  expect(() => readLocalCoordination(store, { ...source, revision: 3 })).toThrow();
  expect(() => readLocalCoordination(store, { ...source, runId: peer.id })).toThrow();
  expect(teamCoordinationBlocker(store, a.id, request.id)).toContain('abgerufen');
  const receipt = readLocalCoordination(store, source).messages.at(-1)?.fetchedAt;
  expect(receipt).toEqual(expect.any(String));
  expect(readLocalCoordination(store, source).messages.at(-1)?.fetchedAt).toBe(receipt);
  store.finishSession(request.id, 'exited', 0);
  expect(teamCoordinationBlocker(store, a.id, request.id)).toBeNull();
});

it('upgrades a conversation created before receipts without inventing whether the run collected its answer', () => {
  const { db, a, b, target, save, local, read } = fixture();
  const group = save();
  const scope = { ...target, groupId: group.id, revision: group.revision };
  const request = local(a.id), peer = local(b.id);
  recordTeamCoordinationLaunch(store, a.id, request.id, group);
  recordTeamCoordinationLaunch(store, b.id, peer.id, group);
  const posted = postLocalCoordination(store, { ...scope, runId: request.id, mutationId: randomUUID(),
    kind: 'question', text: 'Which format?' });
  postLocalCoordination(store, { ...scope, cardId: b.id, runId: peer.id, mutationId: randomUUID(),
    kind: 'answer', replyTo: posted.messages[0]!.id, text: 'ISO 8601' });
  store.finishSession(peer.id, 'exited', 0);
  store.finishSession(request.id, 'exited', 0);
  // This in-memory fixture now has exactly the team tables available to the previous version.
  db.exec('DROP TABLE team_coordination_fetches');
  installTeamCoordination(db);
  installTeamCoordination(db);
  expect(read().messages).toMatchObject([
    { kind: 'question', askingRunEnded: true }, { kind: 'answer', text: 'ISO 8601', fetchedAt: null },
  ]);
  expect(teamCoordinationBlocker(store, a.id, request.id)).toContain('nicht belegt');
  expect(db.prepare('SELECT * FROM team_coordination_fetches').all()).toEqual([]);
});

it('prevents a changed plan or new messages being silently superseded while the admin is composing', () => {
  const { a, b, create, local, target, save, read } = fixture();
  const expectedCards = { [a.id]: 0, [b.id]: 0 };
  store.updateCard({ id: b.id, description: 'Updated while selecting' });
  expect(() => saveTeamCoordination(store, { ...create, expectedCards })).toThrow(/changed/);
  const group = save();
  const update = { ...create, expectedCards: { ...expectedCards, [b.id]: 1 },
    groupId: group.id, expectedRevision: group.revision, expectedMessages: 0 };
  const session = local(b.id);
  recordTeamCoordinationLaunch(store, b.id, session.id, group);
  postLocalCoordination(store, { ...target, cardId: b.id, runId: session.id, groupId: group.id,
    revision: group.revision, mutationId: randomUUID(), text: 'Use UTC?', kind: 'question' });
  store.finishSession(session.id, 'exited', 0);
  expect(() => saveTeamCoordination(store, update)).toThrow(/changed/);
  expect(() => saveTeamCoordination(store, { ...update, expectedCards: undefined, remove: true,
    agreement: '', cardIds: [] })).toThrow(/changed/);
  expect(read().messages).toHaveLength(1);
  expect(saveTeamCoordination(store, { ...update, expectedMessages: 1 }).group?.revision).toBe(2);
});

it('keeps only the session and group reference after revision changes, detachment and a new agreement', () => {
  const { db, a, save, local, create } = fixture();
  const first = save();
  const run = local(a.id);
  recordTeamCoordinationLaunch(store, a.id, run.id, first);
  store.finishSession(run.id, 'exited', 0);
  const updated = saveTeamCoordination(store, { ...create, groupId: first.id, expectedRevision: first.revision,
    agreement: 'New agreement' }).group!;
  expect(teamCoordinationBlocker(store, a.id, run.id)).toContain('geändert');
  const next = local(a.id);
  recordTeamCoordinationLaunch(store, a.id, next.id, updated);
  store.finishSession(next.id, 'exited', 0);
  expect(teamCoordinationBlocker(store, a.id, next.id)).toBeNull();
  saveTeamCoordination(store, { ...create, groupId: updated.id, expectedRevision: updated.revision,
    cardIds: [], agreement: '', remove: true });
  expect(teamCoordinationBlocker(store, a.id)).toBeNull();
  expect(teamCoordinationBlocker(store, a.id, null)).toBeNull();
  expect(teamCoordinationBlocker(store, a.id, next.id)).toContain('getrennt');
  expect(db.prepare('SELECT * FROM team_coordination_launches WHERE session_id = ?').get(next.id))
    .toEqual({ session_id: next.id, group_id: updated.id, revision: updated.revision });
  expect(save().id).not.toBe(first.id);
  expect(teamCoordinationBlocker(store, a.id, run.id)).toContain('geändert');
});

it('fails closed at launch on a changed, new, stale or removed group and never binds unrelated sessions', () => {
  const { db, a, b, c, save, local, create } = fixture();
  const solo = local(a.id);
  recordTeamCoordinationLaunch(store, a.id, solo.id, null);
  store.finishSession(solo.id, 'exited', 0);
  expect(teamCoordinationBlocker(store, a.id, solo.id)).toBeNull();
  const group = save();
  expect(teamCoordinationBlocker(store, a.id, solo.id)).toContain('Nachweis');
  const run = local(a.id);
  expect(() => recordTeamCoordinationLaunch(store, a.id, run.id, null)).toThrow(/geändert/);
  expect(() => recordTeamCoordinationLaunch(store, a.id, run.id, { ...group, revision: 2 })).toThrow(/geändert/);
  expect(() => recordTeamCoordinationLaunch(store, a.id, run.id, { ...group, id: randomUUID() })).toThrow(/geändert/);
  expect(() => recordTeamCoordinationLaunch(store, b.id, run.id, group)).toThrow(/nicht aktiv/);
  expect(() => recordTeamCoordinationLaunch(store, a.id, solo.id, group)).toThrow(/nicht aktiv/);
  store.updateCard({ id: b.id, title: 'Updated interface' });
  expect(teamCoordinationBlocker(store, a.id)).toContain('veraltet');
  expect(() => recordTeamCoordinationLaunch(store, a.id, run.id, group)).toThrow(/geändert/);
  store.finishSession(run.id, 'failed', null);
  saveTeamCoordination(store, { ...create, groupId: group.id, expectedRevision: 1, remove: true, cardIds: [], agreement: '' });
  const after = local(a.id);
  expect(() => recordTeamCoordinationLaunch(store, a.id, after.id, group)).toThrow(/geändert/);
  expect(teamCoordinationBlocker(store, c.id, null)).toBeNull();
  expect(db.prepare('SELECT * FROM team_coordination_launches').all()).toEqual([]);
});

it('keeps restored unsafe content out of the team projection and blocks its use by live workers', () => {
  const { db, save, member, read } = fixture();
  const group = save();
  const worker = member();
  postTeamCoordination(store, { ...worker, mutationId: randomUUID(), kind: 'note', text: 'UTC' });
  db.prepare('UPDATE team_coordination_messages SET text = ? WHERE group_id = ?').run('password=hidden', group.id);
  db.prepare('UPDATE team_coordination_groups SET agreement = ? WHERE id = ?').run('Bearer hidden', group.id);
  expect(read().stale).toBe(true);
  expect(JSON.stringify(read())).not.toContain('hidden');
  expect(() => readTeamRunCoordination(store, worker)).toThrow(/changed/);
});

function alternatives(plan = 'keep', area?: string, remote = false) {
  const f = fixture();
  const { a, b, owner, projectId, db } = f;
  const scope = { credential: owner.credential, projectId };
  if (area) db.prepare('UPDATE cards SET planning_area=? WHERE id=?').run(area, a.id);
  const group = saveTeamCoordination(store, { ...f.create, agreement: 'Keep the lake platform.',
    expectedCards: { [a.id]: area ? 1 : 0, [b.id]: 0 }, expectedMessages: 0,
    check: { kind: 'join-point', mappingCardId: a.id, recordsCardId: b.id, mappingFile: 'station.json', recordsFile: 'track.json',
      point: { unit: 'stud', x: 2, y: 1, z: 0, heading: 90, width: 4, height: 7 } } }).group!;
  const start = (cardId: string) => {
    const runId = f.local(cardId).id;
    recordSessionStartPackage(store, runId, { characters: 10, parts: [{ id: 'title', characters: 10 }], left: [] });
    recordTeamCoordinationLaunch(store, cardId, runId, group);
    return { ...f.target, groupId: group.id, revision: group.revision, cardId, runId };
  };
  const worker = remote ? f.member() : undefined;
  if (worker) {
    db.prepare("INSERT INTO team_project_agent_bases(project_id,kind,base_commit,revision) VALUES (?,'commit',?,1)").run(projectId, 'a'.repeat(40));
    db.prepare('UPDATE team_member_runs SET base_revision=1 WHERE id=?').run(worker.runId);
    db.prepare('INSERT INTO team_member_start_scopes(run_id,role_revision,group_id,group_revision) VALUES (?,0,?,1)').run(worker.runId, group.id);
    bindManagerRun(db, group, 'member', worker.runId, a.id);
  }
  const first = worker ?? start(a.id), second = start(b.id);
  const request = { ...first, mutationId: randomUUID(), kind: 'question' as const,
    text: 'CHOICE ' + plan + '\nPreserve the lake view\nExtend the bridge\nCheck the new curve' };
  const opening = (worker ? postTeamCoordination(store, { ...request, ...worker }).group! : postLocalCoordination(store, request)).messages[0]!;
  const reply = { ...second, mutationId: randomUUID(), kind: 'answer' as const, replyTo: opening.id,
    text: 'COUNTER change\nKeep the original radius\nMove the station\nThe platform leaves the lake' };
  const latest = () => readConflict(db, projectId, group.id, rulesFor(db, projectId))?.conflict;
  const assign = (topic: string, ids = [owner.owner.id], previous: string | null = null) =>
    changeDecisionTopic(db, scope, { kind: 'assign', topic, previous, members: ids.map(id => ({ id, roleRevision: 0 })) }).id;
  const ask = (rule: string, otherRule = rule) => ({ kind: 'ask', topic: 'Station', rule, question: 'Where should the approach go?',
    options: ['Extend the bridge', 'Move the station'], previous: null,
    conflict: { groupId: group.id, stamp: latest()!.stamp, otherTopic: 'Bridge', otherRule } });
  const answer = (id: string, option: 0 | 1, credential = owner.credential) =>
    changeDecisionTopic(db, { projectId, credential }, { kind: 'answer', id, option });
  return { ...f, group, scope, first, second, request, reply, latest, assign, ask, answer };
}

it('keeps a small in-plan correction on the agent channel without claiming a test or asking again', () => {
  const f = alternatives();
  postLocalCoordination(store, { ...f.reply, text: 'ACCEPT' });
  expect(() => postLocalCoordination(store, { ...f.request, mutationId: randomUUID() })).toThrow();
  expect(f.latest()).toBeUndefined();
  expect(teamCoordinationBlocker(store, f.a.id, f.first.runId)).toMatch(/abgerufen/);
  readLocalCoordination(store, f.first);
  expect(teamCoordinationBlocker(store, f.a.id, f.first.runId)).toBeNull();
  const result = teamManagerCoordination(store, f.owner.credential, f.projectId, false).groups[0]!;
  expect(result.combinedTest).toBeUndefined();
  expect(result.state).not.toBe('passed');
  expect(decisionTopics(f.db, f.scope, []).questions).toEqual([]);
});

it('never accepts a plan change as a detail and holds only the affected pair without a deadline', () => {
  const f = alternatives('change');
  expect(() => postLocalCoordination(store, { ...f.reply, text: 'ACCEPT' })).toThrow();
  expect(() => postLocalCoordination(store, { ...f.reply, text: 'COUNTER keep\nMissing details' })).toThrow();
  postLocalCoordination(store, f.reply);
  expect(postLocalCoordination(store, f.reply).messages).toHaveLength(2);
  expect(recommendation(f.latest()!)).toBeNull();
  for (const id of [f.a.id, f.b.id]) expect(teamCoordinationBlocker(store, id)).toMatch(/Entscheidung/);
  expect(teamCoordinationBlocker(store, f.c.id)).toBeNull();
  store.finishSession(f.first.runId, 'exited', 0);
  expect(() => recordTeamCoordinationLaunch(store, f.a.id, f.local(f.a.id).id, f.group)).toThrow(/Entscheidung/);
});

function measuredAlternatives(offset = 0) {
  const f = alternatives();
  postLocalCoordination(store, f.reply);
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-comparison-'));
  try {
    for (const { runId, cardId } of [f.first, f.second]) {
      const station = cardId === f.a.id, file = station ? 'station.json' : 'track.json';
      writeFileSync(join(folder, file), JSON.stringify({ ...f.group.check!.point, heading: station ? 90 : 270,
        x: station ? 2 : 2 + offset }));
      f.db.prepare('INSERT INTO session_card_revisions (session_id, card_id, content_revision) VALUES (?,?,0)').run(runId, cardId);
      f.db.prepare('UPDATE sessions SET worktree_path=? WHERE id=?').run(folder, runId);
      recordSessionLaunch(store, { sessionId: runId, agentName: 'Synthetic', agentKind: 'custom', mode: 'one-shot',
        configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['card-text', 'team-coordination'],
        promptDelivery: 'argv', git: { scope: 'card-worktree', head: 'a'.repeat(40), dirty: false, checkedAt: new Date().toISOString() } });
      store.finishSession(runId, 'exited', 0);
      recordLocalManagerResult(f.db, runId, folder, [file]);
    }
  } finally { rmSync(folder, { recursive: true, force: true }); }
  return f;
}

it('keeps both impacts but sends no preference to older decision views without joint test evidence', () => {
  const f = measuredAlternatives();
  changeDecisionTopic(f.db, f.scope, f.ask(f.assign('')));
  const current = f.latest()!;
  expect(current).toMatchObject({ state: 'open', measurements: 'match' });
  expect(recommendation(current, 'passed')).toBe(0);
  expect(recommendation(current, 'failed')).toBeNull();
  expect(decisionTopics(f.db, f.scope, [], true).questions[0]?.pair).toEqual({
    impacts: ['Check the new curve', 'The platform leaves the lake'], preferred: null,
  });
});

it('compares both submitted files and retires a preference when a measured card changes, even after resubmission', () => {
  const f = measuredAlternatives();
  const rule = f.assign('');
  expect(f.latest()?.measurements).toBe('match');
  expect(recommendation(f.latest()!)).toBe(0);
  const original = changeDecisionTopic(f.db, f.scope, f.ask(rule));
  const pair = () => decisionTopics(f.db, f.scope, [], true).questions[0]?.pair;
  expect(recommendation(f.latest()!)).toBe(0);
  f.db.prepare('UPDATE cards SET content_revision=content_revision+1 WHERE id=?').run(f.a.id);
  expect(pair()).toBe('review');
  expect(recommendation(f.latest()!)).toBeNull();
  expect(() => f.answer(original.id, 0)).toThrow(/changed/);
  changeDecisionTopic(f.db, f.scope, { ...f.ask(rule), previous: { id: original.id, decision: null } });
  expect(f.latest()).toMatchObject({ state: 'open', measurements: 'missing' });
  expect(pair()).toMatchObject({ preferred: null });
});

it('checks the rules in effect during the measured runs even before the first question', () => {
  const f = measuredAlternatives();
  expect(f.latest()?.measurements).toBe('match');
  addStarterRules(store, { projectId: f.projectId, rules: ['Keep the bridge accessible.'] });
  expect(f.latest()).toMatchObject({ state: 'compare', measurements: 'missing' });
  expect(recommendation(f.latest()!)).toBeNull();
});

it('never selects a claimed in-plan proposal when the opposite measurement disagrees', () => {
  const f = measuredAlternatives(1);
  expect(f.latest()?.measurements).toBe('differ');
  expect(recommendation(f.latest()!)).toBeNull();
  changeDecisionTopic(f.db, f.scope, f.ask(f.assign('')));
  expect(decisionTopics(f.db, f.scope, [], true).questions[0]?.pair).toMatchObject({ preferred: null });
});

it('requires matching responsibilities, links both cards and accepts a single winner on the same stand', () => {
  const f = alternatives();
  postLocalCoordination(store, f.reply);
  const overview = teamManagerCoordination(store, f.owner.credential, f.projectId, false);
  const comparison = checkedManagerOverview(overview, f.target).groups[0]!.conflict!;
  expect(comparison).toEqual(f.latest());
  expect(comparison.state).toBe('compare');
  expect(comparison.measurements).toBe('missing');
  expect(recommendation(comparison)).toBeNull();
  expect(JSON.stringify(comparison)).not.toContain('hidden');
  expect(teamManagerCoordination(store, f.owner.credential, f.projectId, false, false, false, Date.now(), false, false)
    .groups[0]!.conflict).toBeUndefined();
  expect(teamManagerCoordination(store, f.owner.credential, f.projectId, false, false, false, Date.now(), false, true, false)
    .groups[0]!.conflict).toBeUndefined();
  const ids = [f.owner.owner.id, f.admin.member.id];
  const rule = f.assign('Station', ids), other = f.assign('Bridge', [f.admin.member.id]);
  expect(() => changeDecisionTopic(f.db, f.scope, f.ask(rule, other))).toThrow(/changed/);
  const question = f.ask(rule, f.assign('Bridge', [...ids].reverse(), other));
  expect(() => changeDecisionTopic(f.db, f.scope, { ...question, options: ['Move elsewhere', 'Move the station'] })).toThrow(/changed/);
  const { id } = changeDecisionTopic(f.db, f.scope, question);
  expect(() => changeDecisionTopic(f.db, f.scope, question)).toThrow(/changed/);
  expect(() => f.answer(id, 1, f.editor.credential)).toThrow(/permitted/);
  expect(decisionTopics(f.db, f.scope, []).questions).toHaveLength(1);
  expect(decisionTopics(f.db, f.scope, []).questions[0]).not.toHaveProperty('pair');
  expect(decisionTopics(f.db, f.scope, [], true).questions[0]?.pair).toEqual({ impacts: ['Check the new curve', 'The platform leaves the lake'], preferred: null });
  const outcome = f.answer(id, 0).winner!;
  expect(f.answer(id, 1, f.admin.credential).winner).toEqual(outcome);
  expect(readDecisionPost(outcome.body)).toMatchObject({ kind: 'decided', what: expect.stringContaining('Extend the bridge'),
    why: 'Preserve the lake view · Check the new curve', cards: [{ id: f.a.id.slice(0, 8) }, { id: f.b.id.slice(0, 8) }] });
  expect(f.latest()?.state).toBe('decided');
  expect(teamCoordinationBlocker(store, f.b.id)).toBeNull();
  const receipts = [f.first, f.second].map(({ runId }) => {
    expect(managerDecisionStale(store, runId)).toBe(true);
    const delivery = exchangeManagerDecisions(store, runId, { decisions: 'read' }) as { receipt: string };
    expect(delivery).toMatchObject({ status: 'changed', decisions: [
      { via: 'direct', what: expect.stringContaining('Extend the bridge'), why: 'Preserve the lake view · Check the new curve' }] });
    exchangeManagerDecisions(store, runId, { decisions: 'reply', receipt: delivery.receipt, outcome: 'considered' });
    expect(managerDecisionStale(store, runId)).toBe(false);
    return delivery.receipt;
  });
  expect(receipts[0]).not.toBe(receipts[1]);
});

it('requires a new comparison after a changed assignment or run, and a lead to revise a changed plan', () => {
  const f = alternatives();
  postLocalCoordination(store, f.reply);
  const rule = f.assign('');
  const question = f.ask(rule);
  const original = changeDecisionTopic(f.db, f.scope, question);
  const next = f.assign('Bridge');
  expect(() => f.answer(original.id, 0)).toThrow(/changed/);
  expect(f.latest()?.state).toBe('review');
  expect(decisionTopics(f.db, f.scope, [], true).questions[0]?.pair).toBe('review');
  store.finishSession(f.first.runId, 'exited', 0);
  store.finishSession(f.second.runId, 'exited', 0);
  const previous = { id: original.id, decision: null };
  expect(() => changeDecisionTopic(f.db, f.scope, { ...question, previous, conflict: { ...question.conflict, otherRule: next } })).toThrow(/changed/);
  const revised = changeDecisionTopic(f.db, f.scope, { ...f.ask(rule, next), previous });
  expect(() => f.answer(original.id, 0)).toThrow(/changed/);
  f.answer(revised.id, 1);
  expect(f.latest()?.state).toBe('revise');
  expect(teamCoordinationBlocker(store, f.b.id)).toMatch(/Entscheidung/);
  expect(f.read().agreement).toBe(f.group.agreement);
  saveTeamCoordination(store, { ...f.create, groupId: f.group.id, expectedRevision: 1, agreement: 'Move the station inland.' });
  expect(f.latest()).toBeUndefined();
  expect(teamCoordinationBlocker(store, f.b.id)).toBeNull();
});

it.each(['base', 'role'])('retires old shared proposals on a changed %s even if the earlier value returns', kind => {
  const f = alternatives('keep', undefined, true);
  postLocalCoordination(store, f.reply);
  const original = changeDecisionTopic(f.db, f.scope, f.ask(f.assign('')));
  expect(f.latest()?.state).toBe('open');
  if (kind === 'base') {
    const update = f.db.prepare('UPDATE team_project_agent_bases SET base_commit=?,revision=revision+1 WHERE project_id=?');
    update.run('b'.repeat(40), f.projectId);
    update.run('a'.repeat(40), f.projectId);
  } else f.db.prepare('UPDATE team_members SET role_revision=role_revision+2 WHERE id=?').run(f.editor.member.id);
  expect(f.latest()).toBeUndefined();
  expect(f.read().stale).toBe(true);
  expect(() => f.answer(original.id, 0)).toThrow(/changed/);
});

it('rechecks a newly assigned planning area before the previous delegate can answer', () => {
  const f = alternatives('keep', 'Railway');
  postLocalCoordination(store, f.reply);
  const rule = f.assign('');
  const original = changeDecisionTopic(f.db, f.scope, f.ask(rule));
  const other = f.assign('Railway', [f.admin.member.id]);
  expect(f.latest()).toMatchObject({ state: 'review', topics: ['Railway', 'Bridge'] });
  expect(() => f.answer(original.id, 0)).toThrow(/changed/);
  const bridge = f.assign('Bridge', [f.admin.member.id]);
  const revised = changeDecisionTopic(f.db, f.scope, { ...f.ask(other, bridge), topic: 'Railway',
    previous: { id: original.id, decision: null } });
  expect(f.answer(revised.id, 0, f.admin.credential).winner).toBeDefined();
});

it('hides an outdated proposal before the other card can answer it', () => {
  const f = alternatives();
  store.finishSession(f.first.runId, 'exited', 0);
  recordTeamCoordinationLaunch(store, f.a.id, f.local(f.a.id).id, f.group);
  expect(() => postLocalCoordination(store, f.reply)).toThrow();
  expect(f.latest()).toBeUndefined();
  expect(f.read().stale).toBe(true);
  expect(JSON.stringify(f.read())).not.toContain('lake view');
});

it('withdraws both proposals after losing access and lets the lead replace the stale agreement', () => {
  const f = alternatives();
  postLocalCoordination(store, f.reply);
  f.db.prepare('INSERT INTO run_reference_access (run_id,member,source_id,withdrawn) VALUES (?,0,?,1)').run(f.second.runId, randomUUID());
  expect(f.read().stale).toBe(true);
  expect(JSON.stringify(f.read())).not.toMatch(/lake view|original radius/);
  expect(f.latest()).toBeUndefined();
  const status = teamManagerCoordination(store, f.owner.credential, f.projectId, false).groups[0]!;
  expect(status.state).toBe('blocked');
  expect(status.detail).toContain('Absprache');
  store.finishSession(f.first.runId, 'exited', 0);
  store.finishSession(f.second.runId, 'exited', 0);
  saveTeamCoordination(store, { ...f.create, groupId: f.group.id, expectedRevision: 1 });
  expect(teamCoordinationBlocker(store, f.b.id)).toBeNull();
});
