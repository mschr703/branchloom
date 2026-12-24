import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { cardLinks } from '../../src/main/card-links';
import { setTeamMemberCodeAccess } from '../../src/main/coordinator-runtime';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { proposeTeamCardPlanning, teamCardPlanningSource } from '../../src/main/team-card-planning-requests';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { answerManagerQuestion, listManagerQuestions } from '../../src/main/team-manager-questions';
import { requestTeamManagerReply } from '../../src/main/team-manager-replies';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { listTeamProjectMessages, postTeamProjectMessage, PROTECTED_MESSAGE_NOTICE } from '../../src/main/team-project-discussion';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { AssignableTeamRole } from '../../src/main/team-workspace';

const secret = 'Der Steg braucht sechs Bohlen aus Lärche.';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-protected-messages-'));
  const file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); removeFolder(root); });
  const projectId = store.createProject({ name: 'Synthetic harbour', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const card = store.createCard({ projectId, columnId, title: 'Steg', description: secret });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId, ownerName: 'Sam' });
  const member = (role: AssignableTeamRole, name: string) => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, role).secret, name);
  const developer = member('developer', 'Jo');
  const grant = (active: boolean) => setTeamCapabilityGrant(store.db, owner.credential, projectId, developer.member.id, 'start_agent', active);
  grant(true);
  const admin = member('admin', 'Mika');
  const editor = member('editor', 'Kim');
  const viewer = member('viewer', 'Alex');
  const reader = { credential: owner.credential, projectId, now: Date.now() };
  const read = (credential: string) => listTeamProjectMessages(store, { credential, projectId });
  const post = (change: Partial<Parameters<typeof postTeamProjectMessage>[1]> = {}) => postTeamProjectMessage(store,
    { credential: owner.credential, projectId, mutationId: randomUUID(), protectedBody: secret, ...change });
  const ask = (credential = editor.credential) => postTeamProjectMessage(store, { credential, projectId,
    mutationId: randomUUID(), body: '@Manager Wie viele Bohlen braucht der Steg?' }).message;
  const answer = (sourceMessageId: string, change: Record<string, unknown> = { protectedBody: secret }) => answerManagerQuestion(store, reader, {
    sourceMessageId, topicCardId: null, mutationId: randomUUID(),
    sourceDigest: listManagerQuestions(store, reader, { source: sourceMessageId }).items[0]!.sourceDigest, ...change });
  return { root, projectId, card, owner, developer, grant, admin, editor, viewer, reader, read, post, ask, answer,
    get store() { return store; }, restart: () => { store.close(); store = new StudioStore(file); } };
}

it('gives the text only to members who may open descriptions and tells everyone else that it exists', () => {
  const f = fixture();
  const { message } = f.post();
  expect(message).toMatchObject({ body: PROTECTED_MESSAGE_NOTICE, protectedBody: secret, usesDescriptions: true });
  for (const allowed of [f.owner, f.admin, f.developer]) expect(f.read(allowed.credential)).toEqual([message]);
  const { protectedBody: _, ...notice } = message;
  for (const other of [f.editor, f.viewer]) {
    expect(f.read(other.credential)).toEqual([notice]);
    expect(JSON.stringify(f.read(other.credential))).not.toContain('Bohlen');
  }
  // The right decides at every read, also for a colleague who could read the text a moment ago.
  setTeamMemberCodeAccess(f.store.db, f.admin.member.id, false);
  expect(f.read(f.admin.credential)).toEqual([notice]);
  setTeamMemberCodeAccess(f.store.db, f.admin.member.id, true);
  expect(f.read(f.admin.credential)).toEqual([message]);
  f.grant(false);
  expect(f.read(f.developer.credential)).toEqual([notice]);
  f.restart();
  expect(f.read(f.owner.credential)).toEqual([message]);
  expect(f.read(f.editor.credential)).toEqual([notice]);
});

it('lets only members with that right write one and never mixes it with a public text', () => {
  const f = fixture();
  expect(() => f.post({ credential: f.editor.credential })).toThrow('not permitted');
  expect(() => f.post({ credential: f.viewer.credential })).toThrow('not permitted');
  for (const change of [{ body: 'Zusammenfassung' }, { protectedBody: ' ' }, { protectedBody: 'a'.repeat(2_001) }, { protectedBody: 7 },
    { protectedBody: '@Manager Und jetzt?' }]) expect(() => f.post(change)).toThrow('Invalid team project message');
  expect(f.read(f.owner.credential)).toEqual([]);
  const mutationId = randomUUID();
  const { message } = f.post({ credential: f.developer.credential, mutationId });
  expect(message.authorId).toBe(f.developer.member.id);
  expect(f.post({ credential: f.developer.credential, mutationId })).toEqual({ message, repeated: true });
  expect(() => f.post({ credential: f.developer.credential, mutationId, protectedBody: 'Anders' })).toThrow('already used');
  // The notice alone must not be able to pass for the protected text or the other way round.
  expect(() => f.post({ credential: f.developer.credential, mutationId, protectedBody: undefined, body: message.body })).toThrow('already used');
  const open = f.post({ protectedBody: undefined, body: 'Offen' });
  expect(open.message).not.toHaveProperty('usesDescriptions');
  expect(() => f.post({ mutationId: open.message.mutationId, protectedBody: 'Offen' })).toThrow('already used');
  expect(f.read(f.owner.credential)).toHaveLength(2);
});

it('links a protected answer to its question and says beforehand whether the person asking may read it', () => {
  const f = fixture();
  const source = f.ask();
  const mine = f.ask(f.developer.credential);
  const item = (id: string) => listManagerQuestions(f.store, f.reader, { source: id }).items[0]!;
  expect(item(source.id).authorMayRead).toBe(false);
  expect(item(mine.id).authorMayRead).toBe(true);
  f.grant(false);
  expect(item(mine.id).authorMayRead).toBe(false);
  for (const change of [{ body: 'Zusammenfassung', protectedBody: secret }, { protectedBody: '@Manager nochmal?' }, { protectedBody: ' ' }, { protectedBody: undefined }, {}])
    expect(() => f.answer(source.id, change)).toThrow();
  const mutationId = randomUUID();
  const { message } = f.answer(source.id, { mutationId, protectedBody: secret });
  expect(message).toMatchObject({ body: PROTECTED_MESSAGE_NOTICE, protectedBody: secret, usesDescriptions: true, managerQuestionId: source.id });
  expect(f.answer(source.id, { mutationId, protectedBody: secret })).toEqual({ message, repeated: true });
  expect(() => f.answer(source.id, { mutationId, body: message.body })).toThrow('TEAM_QUESTION_CHANGED');
  expect(item(source.id).answer).toEqual(message);
  const { protectedBody: _, ...notice } = message;
  expect(f.read(f.editor.credential).find(row => row.id === message.id)).toEqual(notice);
  expect(f.read(f.editor.credential).find(row => row.id === source.id)?.managerAnswerId).toBe(message.id);
});

it('keeps the text out of everything else that reads messages', async () => {
  const f = fixture();
  const text = `${secret} Siehe ${f.card.id}.`;
  const { message } = f.post({ protectedBody: text });
  // Every older reader only knows this column.
  expect(f.store.db.prepare('SELECT body FROM team_project_messages WHERE id=?').pluck().get(message.id)).toBe(PROTECTED_MESSAGE_NOTICE);
  // The link in the text still protects its card from being deleted for good.
  expect(cardLinks(f.store.db, f.projectId, f.card.id).other).toBe(true);
  const scope = { credential: f.owner.credential, projectId: f.projectId, cardId: f.card.id };
  const { request } = proposeTeamCardPlanning(f.store, { ...scope, planningArea: null, nextStep: 'Holz bestellen',
    rationale: 'Aus dem Gespräch', baseRevision: 0, mutationId: randomUUID(), sourceMessageId: message.id });
  for (const member of [f.owner, f.editor])
    expect(JSON.stringify(teamCardPlanningSource(f.store.db, { ...scope, credential: member.credential, requestId: request.id }))).not.toContain('Bohlen');

  const agent = f.store.saveAgent({ name: 'Synthetic Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  saveTeamManagerSettings(f.store, { credential: f.owner.credential, agentId: agent.id, model: null, effort: null, initiative: 'attentive', expectedRevision: 0 });
  const source = f.ask();
  const execute = vi.fn(async (call: { stdin?: string; outputPath: string }) => {
    writeFileSync(call.outputPath, JSON.stringify({ answer: 'Dazu gibt es noch keinen Beleg.', citedCards: [], citedMessageIds: [source.id] }));
  });
  const manager = (sourceMessageId: string) => requestTeamManagerReply(f.store, { credential: f.owner.credential, projectId: f.projectId,
    sourceMessageId, question: 'Was gilt?', mutationId: randomUUID() }, execute as never);
  await manager(source.id);
  expect(execute.mock.calls[0]![0].stdin).not.toMatch(/sechs Bohlen|mit Kartenbeschreibungen erstellt/);
  await expect(manager(message.id)).rejects.toThrow('Choose a human team message for the manager.');
  expect(execute).toHaveBeenCalledOnce();
});

it('passes the text through the real service and app only where both know it', async () => {
  const f = fixture();
  const host = new TeamCoordinatorHttp(f.store);
  onTestFinished(() => host.close());
  const base = await host.start();
  const client = (credential: string, memberId: string, request: typeof fetch = fetch) => new TeamRemoteClient({
    get: async () => ({ coordinatorUrl: base, credential, memberId }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, request);
  const owner = client(f.owner.credential, f.owner.owner.id);
  const editor = client(f.editor.credential, f.editor.member.id);
  const scope = { workspaceId: f.owner.workspaceId, projectId: f.projectId, topicCardId: null };
  const mine = { ...scope, expectedMemberId: f.owner.owner.id };
  const theirs = { ...scope, expectedMemberId: f.editor.member.id };
  expect((await owner.discussionPage(mine)).supportsProtectedMessages).toBe(true);
  // No outbox here on purpose: a protected text never waits on disk, where an older version could send it openly.
  const { message } = await owner.postProjectMessage({ ...mine, mutationId: randomUUID(), protectedBody: secret });
  expect(message).toMatchObject({ protectedBody: secret, usesDescriptions: true });
  expect((await owner.discussionPage(mine)).messages).toEqual([message]);
  const [seen] = (await editor.discussionPage(theirs)).messages;
  expect(seen).toMatchObject({ body: PROTECTED_MESSAGE_NOTICE, usesDescriptions: true });
  expect(seen).not.toHaveProperty('protectedBody');
  await expect(editor.postProjectMessage({ ...theirs, mutationId: randomUUID(), protectedBody: secret })).rejects.toThrow();
  await expect(owner.postProjectMessage({ ...mine, mutationId: randomUUID(), body: 'Offen', protectedBody: secret } as never))
    .rejects.toThrow('Invalid team project message');

  const device = { deputy: vi.fn() };
  const source = f.ask();
  const [item] = (await owner.listManagerQuestions({ ...mine, source: source.id }, device)).items;
  expect(item!.authorMayRead).toBe(false);
  const post = { ...mine, sourceMessageId: source.id, sourceDigest: item!.sourceDigest, mutationId: randomUUID() };
  const reply = await owner.answerManagerQuestion({ ...post, protectedBody: secret }, device);
  expect(reply.message).toMatchObject({ protectedBody: secret, managerQuestionId: source.id });
  expect((await owner.listManagerQuestions({ ...mine, source: source.id }, device)).items[0]!.answer).toEqual(reply.message);

  // A service or a proxy that drops the protection must not look like a success.
  for (const change of [{ usesDescriptions: undefined, protectedBody: undefined }, { protectedBody: 'Anders' }, { body: secret, usesDescriptions: undefined, protectedBody: undefined },
    { usesDescriptions: false }, { protectedBody: 'a'.repeat(2_001) }]) {
    const altered = client(f.owner.credential, f.owner.owner.id, async () => Response.json({ repeated: false, message: { ...message, ...change } }));
    await expect(altered.postProjectMessage({ ...mine, mutationId: message.mutationId, protectedBody: secret })).rejects.toThrow('Coordinator returned');
    const answered = client(f.owner.credential, f.owner.owner.id, async () => Response.json({ repeated: true, message: { ...reply.message, ...change } }));
    await expect(answered.answerManagerQuestion({ ...post, protectedBody: secret }, device)).rejects.toThrow();
  }
  // The same holds for reading: a text without its mark could be copied like an open one.
  for (const change of [{ usesDescriptions: undefined }, { usesDescriptions: false }, { protectedBody: ' ' }, { protectedBody: 'a'.repeat(2_001) }, { protectedBody: '@Manager Und?' }]) {
    const altered = client(f.owner.credential, f.owner.owner.id, async () => Response.json({ messages: [{ ...message, ...change }] }));
    await expect(altered.discussionPage(mine)).rejects.toThrow('Coordinator returned an invalid team project message.');
  }
});
