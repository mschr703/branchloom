import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { answerManagerQuestion, listManagerQuestions } from '../../src/main/team-manager-questions';
import { listTeamProjectMessages, postTeamProjectMessage, MAX_MESSAGES_PER_PROJECT } from '../../src/main/team-project-discussion';
import { setTeamTopicMute } from '../../src/main/team-topic-mutes';
import { acceptTeamMemberInvite, addTeamProject, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  setTeamProjectAccess } from '../../src/main/team-workspace';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-public-questions-'));
  const file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true, maxRetries: 3 }); });
  const projectId = store.createProject({ name: 'Team', path: root }).id;
  const path = join(root, 'second');
  mkdirSync(path);
  const other = store.createProject({ name: 'Other', path }).id;
  const card = (title: string) => store.createCard({ projectId, title,
    description: 'Demo', columnId: store.snapshot(projectId).columns[0]!.id }).id;
  const first = card('HUD');
  const second = card('Shop');
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Sam' });
  addTeamProject(store.db, owner.credential, other);
  const author = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret, 'Jo');
  const reader = { projectId, credential: owner.credential, now: Date.now() };
  const ask = (topicCardId: string | null = null, body = '@Manager Wo testen wir?') =>
    postTeamProjectMessage(store, { projectId, credential: author.credential, mutationId: randomUUID(), body, topicCardId }).message;
  const read = (query: { before?: string; source?: string } = {}) => listManagerQuestions(store, reader, query);
  const source = ask(first);
  const command = { sourceMessageId: source.id, topicCardId: first, sourceDigest: read().items[0]!.sourceDigest,
    body: 'Auf dem Handy.', mutationId: randomUUID() };
  return { owner, author, first, second, ask, reader, read, other, source, command,
    get store() { return store; }, restart: () => { store.close(); store = new StudioStore(file); } };
}

it('keeps questions beyond the 100-message topic window, pages across threads, filters mutes and persists the answer', () => {
  const f = fixture();
  for (let i = 0; i < 104; i++) f.ask(f.first, 'Nachricht ' + i);
  f.ask(f.first, '@Manager');
  f.ask(f.first, '@Managerin Hallo');
  f.ask(f.first, 'Hallo @Manager');
  expect(listTeamProjectMessages(f.store, { ...f.reader, topicCardId: f.first })).toHaveLength(100);
  expect(f.read().items.map(item => item.source.id)).toEqual([f.source.id]);
  for (let i = 0; i < 12; i++) f.ask(i % 2 ? f.second : null);
  const first = f.read();
  expect(first).toMatchObject({ hasMore: true, full: false });
  expect(first.items).toHaveLength(12);
  expect(f.read({ before: first.items.at(-1)!.source.id }).items).toMatchObject([{ source: f.source, topicTitle: 'HUD' }]);
  for (const topicCardId of [f.second, null]) setTeamTopicMute(f.store.db, { ...f.reader, muted: true, topicCardId });
  expect(f.read().items).toHaveLength(1);
  f.restart();
  expect(f.read({ source: f.source.id }).items[0]!.source).toEqual(f.source);
  const saved = answerManagerQuestion(f.store, f.reader, f.command);
  f.restart();
  expect(f.read().items).toHaveLength(0);
  expect(answerManagerQuestion(f.store, f.reader, f.command)).toEqual({ ...saved, repeated: true });
  const detail = f.read({ source: f.source.id }).items[0]!;
  expect(detail.answer).toEqual(saved.message);
  expect(detail.source.managerAnswerId).toBe(saved.message.id);
  expect(detail.answer?.managerQuestionId).toBe(f.source.id);
  expect(listTeamProjectMessages(f.store, { projectId: f.reader.projectId, credential: f.author.credential,
    topicCardId: f.first }).at(-1)).toEqual(saved.message);
  expect(() => answerManagerQuestion(f.store, f.reader, { ...f.command, mutationId: randomUUID() })).toThrow();
  expect(() => answerManagerQuestion(f.store, f.reader, { ...f.command, body: 'Anders' })).toThrow();
});

it('does not let either route reuse a mutation from the other, even for the same human text', () => {
  const f = fixture();
  const plain = { ...f.reader, body: f.command.body, topicCardId: f.first, mutationId: randomUUID() };
  postTeamProjectMessage(f.store, plain);
  expect(() => answerManagerQuestion(f.store, f.reader, { ...f.command, mutationId: plain.mutationId })).toThrow();
  const result = answerManagerQuestion(f.store, f.reader, f.command);
  expect(() => postTeamProjectMessage(f.store, { ...plain, mutationId: f.command.mutationId })).toThrow();
  const rows = listTeamProjectMessages(f.store, f.reader);
  expect(rows).toHaveLength(3);
  expect(rows.filter(row => row.managerQuestionId)).toEqual([result.message]);
  expect(rows.find(row => row.id === f.source.id)?.managerAnswerId).toBe(result.message.id);
});

it.each(['muted', 'source changed', 'removed', 'archive', 'deleted card', 'renamed', 'revoked', 'denied', 'other project', 'author'] as const)(
  'rechecks the question before publishing after %s', mode => {
    const f = fixture();
    const db = f.store.db;
    const reader = { ...f.reader };
    if (mode === 'muted') setTeamTopicMute(db, { ...reader, muted: true, topicCardId: f.first });
    if (mode === 'source changed') db.prepare('UPDATE team_project_messages SET body = ? WHERE id = ?').run('@Manager Geändert?', f.source.id);
    if (mode === 'removed') db.prepare('DELETE FROM team_project_messages WHERE id=?').run(f.source.id);
    if (mode === 'archive') db.prepare('UPDATE cards SET archived_at = ? WHERE id = ?').run(new Date().toISOString(), f.first);
    if (mode === 'deleted card') db.prepare('DELETE FROM cards WHERE id=?').run(f.first);
    if (mode === 'renamed') db.prepare('UPDATE cards SET title = ? WHERE id = ?').run('Neue Karte', f.first);
    if (mode === 'revoked') revokeTeamMember(db, reader.credential, f.author.member.id);
    if (mode === 'denied') setTeamProjectAccess(db, reader.credential, reader.projectId, f.author.member.id, 'none');
    if (mode === 'other project') reader.projectId = f.other;
    if (mode === 'author') reader.credential = f.author.credential;
    expect(() => answerManagerQuestion(f.store, reader, f.command)).toThrow();
    expect(db.prepare('SELECT COUNT(*) FROM team_project_messages WHERE manager_question_id IS NOT NULL').pluck().get()).toBe(0);
  });

it('rejects wrong topics and forged sources and does not fall back to ordinary messages on an old service', async () => {
  const f = fixture();
  for (const change of [{ topicCardId: null }, { topicCardId: f.second }, { body: '@Manager nochmal?' },
    { sourceMessageId: randomUUID() }, { sourceDigest: 'a'.repeat(64) }, { body: ' ' }, { body: 'a'.repeat(2001) },
    { extra: 'private' }]) expect(() => answerManagerQuestion(f.store, f.reader, { ...f.command, ...change })).toThrow();
  const scope = { projectId: f.reader.projectId, workspaceId: f.owner.workspaceId, expectedMemberId: f.owner.owner.id };
  const device = { deputy: vi.fn() };
  const request = vi.fn(async (_url: string | URL | Request) => new Response(null, { status: 404 }));
  const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: 'http://127.0.0.1:3100',
    credential: f.owner.credential, memberId: scope.expectedMemberId }) } as unknown as TeamConnectionStore,
    {} as TeamJoinAttemptStore, request);
  await expect(client.listManagerQuestions(scope, device)).rejects.toThrow('TEAM_QUESTIONS_UNSUPPORTED');
  await expect(client.answerManagerQuestion({ ...scope, ...f.command }, device)).rejects.toThrow('TEAM_QUESTIONS_UNSUPPORTED');
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.every(args => String(args[0]).endsWith('/discussion/manager-questions'))).toBe(true);
  expect(device.deputy).not.toHaveBeenCalled();
});

it('honours the same 5,000-message project limit without dropping the pending source', () => {
  const f = fixture();
  f.store.db.prepare('WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<?) ' +
    'INSERT INTO team_project_messages (id,workspace_id,project_id,mutation_id,author_id,author_name,body,created_at) ' +
    "SELECT 'sample-'||i,?,?, 'fixture-'||i,?, 'Jo','Public note',? FROM n")
    .run(MAX_MESSAGES_PER_PROJECT - 1, f.owner.workspaceId, f.reader.projectId, f.author.member.id, f.source.createdAt);
  expect(f.read()).toMatchObject({ full: true, items: [{ source: f.source }] });
  expect(() => answerManagerQuestion(f.store, f.reader, f.command)).toThrow('discussion is full');
  expect(f.read().items[0]!.answer).toBeNull();
});

it('refuses unrelated reply links, a changed source, a mismatched account and unknown status fields in receipts', async () => {
  const f = fixture();
  const scope = { projectId: f.reader.projectId, workspaceId: f.owner.workspaceId, expectedMemberId: f.owner.owner.id };
  const page = f.read();
  const result = answerManagerQuestion(f.store, f.reader, f.command);
  let response: unknown = { ...page, expectedMemberId: f.author.member.id };
  const request = vi.fn(async () => Response.json(response));
  const remote = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: 'http://127.0.0.1:3100',
    credential: f.owner.credential, memberId: scope.expectedMemberId }) } as unknown as TeamConnectionStore,
    {} as TeamJoinAttemptStore, request);
  const local = { deputy: vi.fn() };
  await expect(remote.listManagerQuestions(scope, local)).rejects.toThrow();
  response = { ...page, items: [{ ...page.items[0], source: { ...f.source, body: '@Manager other' } }] };
  await expect(remote.listManagerQuestions(scope, local)).rejects.toThrow();
  response = { ...page, items: [{ ...page.items[0], source: { ...f.source, managerAnswerId: 'invalid' } }] };
  await expect(remote.listManagerQuestions(scope, local)).rejects.toThrow();
  for (const change of [{ managerQuestionId: randomUUID() }, { managerQuestionId: undefined }, { authorId: randomUUID() },
    { body: 'other' }, { mutationId: randomUUID() }, { topicCardId: f.second }]) {
    response = { ...result, message: { ...result.message, ...change } };
    await expect(remote.answerManagerQuestion({ ...scope, ...f.command }, local)).rejects.toThrow();
  }
  response = result;
  await expect(remote.answerManagerQuestion({ ...scope, ...f.command }, local)).resolves.toEqual(result);
  expect(local.deputy).not.toHaveBeenCalled();
});
