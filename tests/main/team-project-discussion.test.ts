import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp, TeamCoordinatorLiveState } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { DiscussionActivityStore } from '../../src/main/team-typing';
import { newTypingBurstId, readActivity, TYPING_LIFETIME_MS, visibleActivity } from '../../src/shared/team-typing';
import { TeamProjectMessageOutboxStore } from '../../src/main/team-project-message-outbox';
import { installTeamProjectDiscussion, listTeamDiscussionTopics, listTeamProjectMessages, postTeamProjectMessage } from '../../src/main/team-project-discussion';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, addTeamProject, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamProjectAccess } from '../../src/main/team-workspace';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};

it('indexes only visible shared topics beyond the latest 100 messages and rechecks access', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-discussion-topics-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const card = (title: string) => store.createCard({ projectId: project.id, columnId, title }).id;
    const first = card('First');
    store.db.transaction(() => { for (let i = 0; i < 297; ++i) card('Card ' + i); })();
    const second = card('Second');
    const archived = card('Archived');
    const sensitive = card('-----BEGIN ' + 'PRIVATE KEY-----');
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
    const viewer = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
    const scope = { projectId: project.id, credential: viewer.credential };
    const post = (topicCardId: string | null) => postTeamProjectMessage(store, { projectId: project.id,
      credential: owner.credential, mutationId: randomUUID(), body: 'Private to this topic', topicCardId }).message;
    const source = post(first);
    post(second);
    post(archived);
    store.db.prepare("UPDATE cards SET archived_at = '2026-01-01' WHERE id = ?").run(archived);
    store.db.transaction(() => { for (let i = 0; i < 101; ++i) post(null); })();
    expect(listTeamProjectMessages(store, scope).every(row => !row.topicCardId)).toBe(true);
    const index = listTeamDiscussionTopics(store, scope);
    expect(index.topicCardIds).toEqual([second, first]);
    expect(index.topicCatalog.cards).toHaveLength(300);
    expect(index.topicCatalog.cards?.at(-1)).toEqual({ id: sensitive, title: '[Sensitive title hidden]' });
    expect(index.topicCatalog.truncated).toBe(false);
    expect(JSON.stringify(index)).not.toMatch(/Archived|Private to this topic|PRIVATE KEY/);
    const version = index.topicCatalog.version;
    expect(listTeamDiscussionTopics(store, scope, version).topicCatalog).toEqual({ version, truncated: false });
    store.db.prepare(`INSERT INTO team_manager_replies (id, workspace_id, project_id, mutation_id, requested_by,
      source_message_id, source_created_at, topic_card_id, question, body, cited_message_ids, agent_id, agent_name, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Question', 'Public answer', '[]', 'agent', 'Agent', '2099-01-01')`)
      .run(randomUUID(), owner.workspaceId, project.id, randomUUID(), owner.owner.id, source.id, source.createdAt, first);
    expect(listTeamDiscussionTopics(store, scope, version)).toEqual({
      topicCardIds: [first, second], topicCatalog: { version, truncated: false } });
    store.db.prepare('UPDATE cards SET title = ? WHERE id = ?').run('Changed', first);
    const renamed = listTeamDiscussionTopics(store, scope, version).topicCatalog;
    expect(renamed.version).not.toEqual(version);
    expect(renamed.cards?.[0]).toEqual({ id: first, title: 'Changed' });
    setTeamProjectAccess(store.db, owner.credential, project.id, viewer.member.id, 'none');
    expect(() => listTeamDiscussionTopics(store, scope, renamed.version)).toThrow();
    setTeamProjectAccess(store.db, owner.credential, project.id, viewer.member.id, 'read');
    revokeTeamMember(store.db, owner.credential, viewer.member.id);
    expect(() => listTeamDiscussionTopics(store, scope)).toThrow();
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('accepts a legacy discussion response but rejects malformed topic metadata', async () => {
  const scope = { workspaceId: randomUUID(), expectedMemberId: randomUUID(), projectId: randomUUID(), topicCardId: null };
  const connections = { get: async () => ({ coordinatorUrl: 'http://127.0.0.1:12345',
    credential: 'synthetic', memberId: scope.expectedMemberId }) } as unknown as TeamConnectionStore;
  const request = vi.fn(async () => Response.json({ messages: [], supportsManagerQuestions: true }));
  const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore, request as typeof fetch);
  expect(await client.discussionPage(scope)).toEqual({ messages: [], supportsManagerQuestions: true });
  const id = randomUUID();
  const version = 'a'.repeat(64);
  const catalog = { version, truncated: false };
  request.mockResolvedValueOnce(Response.json({ messages: [], topicCardIds: [id], topicCatalog: { ...catalog,
    cards: [{ id, title: 'Visible', description: 'Never forward' }] } }));
  expect(await client.discussionPage(scope)).toMatchObject({ topicCardIds: [id], topicCatalog: { ...catalog,
    cards: [{ id, title: 'Visible' }] } });
  request.mockResolvedValueOnce(Response.json({ messages: [], topicCatalog: catalog }));
  expect((await client.discussionPage({ ...scope, catalogVersion: version })).topicCatalog).toEqual(catalog);
  expect(request).toHaveBeenLastCalledWith(expect.stringContaining('&topics=' + version), expect.anything());
  request.mockResolvedValueOnce(Response.json({ messages: [], topicCatalog: catalog }));
  await expect(client.discussionPage(scope)).rejects.toThrow('missing card catalog');
  for (const cards of [[{ id, title: 'a'.repeat(201) }], [{ id, title: 'One' }, { id, title: 'Two' }],
    Array.from({ length: 1_200 }, () => ({ id: randomUUID(), title: '中'.repeat(160) }))]) {
    request.mockResolvedValueOnce(Response.json({ messages: [], topicCatalog: { ...catalog, cards } }));
    await expect(client.discussionPage(scope)).rejects.toThrow('invalid card');
  }
  for (const topics of [[id, id], ['card title'], [{ id, text: 'Not metadata' }]]) {
    request.mockResolvedValueOnce(Response.json({ messages: [], topicCardIds: topics }));
    await expect(client.discussionPage(scope)).rejects.toThrow('invalid team discussion topics');
  }
});

it('shortens legacy typing leases exactly once and rejects inconsistent server durations', () => {
  const person = { id: randomUUID(), name: 'Editor', visibleForMs: 7_000 };
  const legacy = { people: [person], manager: true };
  const current = visibleActivity(readActivity(legacy)!);
  expect(current).toEqual({ lifetimeMs: 5_000, people: [{ ...person, visibleForMs: 5_000 }], manager: true });
  expect(visibleActivity(readActivity(current)!)).toEqual(current);
  expect(visibleActivity({ people: [], manager: false })).toEqual({ people: [], manager: false });
  expect(visibleActivity({ people: [{ ...person, visibleForMs: 2_000 }], manager: true }))
    .toEqual({ people: [], manager: true });
  expect(readActivity({ ...legacy, lifetimeMs: 5_000 })).toBeUndefined();
  expect(readActivity({ ...current, lifetimeMs: 6_000 })).toBeUndefined();
});

function timedCoordinator(store: StudioStore, elapsed: () => number, wall = elapsed) {
  return new TeamCoordinatorHttp(store, undefined, wall,
    new TeamCoordinatorLiveState(new DiscussionActivityStore(elapsed)));
}

it('shows only authenticated typing in the exact discussion and drops expired or revoked clients', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-discussion-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const secondPath = join(root, 'second'); mkdirSync(secondPath);
  const second = store.createProject({ name: 'Second project', path: secondPath });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  addTeamProject(store.db, owner.credential, second.id);
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  const viewer = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
  let wall = Date.now();
  let clock = 0;
  const host = timedCoordinator(store, () => clock, () => wall);
  let base = '';
  const client = (credential: string, memberId: string) => {
    const path = join(root, memberId); mkdirSync(path);
    return new TeamRemoteClient({
      get: async () => ({ coordinatorUrl: base, credential, memberId }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, fetch,
    undefined, undefined, undefined, new TeamProjectMessageOutboxStore(path, secure));
  };
  const author = client(editor.credential, editor.member.id);
  const admin = client(owner.credential, owner.owner.id);
  const observer = client(viewer.credential, viewer.member.id);
  try {
    base = await host.start();
    const scope = { projectId: project.id, workspaceId: owner.workspaceId, expectedMemberId: owner.owner.id, topicCardId: null };
    const pulse = { ...scope, expectedMemberId: editor.member.id, clientId: randomUUID(), typing: true };
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Card' });
    const read = async (topicCardId: string | null = null) => (await admin.discussionPage({ ...scope, topicCardId })).activity;
    expect(await read()).toEqual({ people: [], manager: false });
    await expect(observer.setDiscussionTyping({ ...pulse, expectedMemberId: viewer.member.id })).rejects.toThrow();
    await expect(author.setDiscussionTyping({ ...pulse, expectedMemberId: owner.owner.id })).rejects.toThrow();
    await expect(author.setDiscussionTyping({ ...pulse, typing: true, manager: true } as typeof pulse)).rejects.toThrow();
    await author.setDiscussionTyping(pulse);
    expect(await read()).toMatchObject({ lifetimeMs: 5_000, manager: false,
      people: [{ id: editor.member.id, name: 'Editor', visibleForMs: 5_000 }] });
    expect((await author.discussionPage({ ...scope, expectedMemberId: editor.member.id })).activity?.people).toEqual([]);
    expect((await admin.discussionPage({ ...scope, projectId: second.id })).activity?.people).toEqual([]);
    expect((await read(card.id))?.people).toEqual([]);
    await author.setDiscussionTyping({ ...pulse, topicCardId: card.id });
    expect((await read())?.people).toEqual([]);
    expect((await read(card.id))?.people).toHaveLength(1);
    await author.setDiscussionTyping({ ...pulse, typing: false, clientId: randomUUID() });
    expect((await read(card.id))?.people).toHaveLength(1);
    clock += 4_999; wall += 4_999;
    expect((await read(card.id))?.people).toEqual([{ id: editor.member.id, name: 'Editor', visibleForMs: 1 }]);
    clock += 1; wall += 1;
    expect((await read(card.id))?.people).toEqual([]);
    // The writer vanished without a stop. A wall clock correction must not revive the expired signal.
    wall -= 1_000;
    expect((await read(card.id))?.people).toEqual([]);
    await author.setDiscussionTyping(pulse);
    await author.setDiscussionTyping({ ...pulse, typing: false });
    expect((await read())?.people).toEqual([]);
    await author.setDiscussionTyping(pulse);
    revokeTeamMember(store.db, owner.credential, editor.member.id);
    expect((await read())?.people).toEqual([]);
    await expect(author.setDiscussionTyping(pulse)).rejects.toThrow();
    expect((await admin.discussionPage(scope)).messages).toEqual([]);
    expect((await admin.discussionPage(scope)).topicCardIds).toEqual([]);
  } finally { await host.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('ignores reordered starts and renewals for one typing lifetime after a phase stops', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-discussion-phases-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  let clock = Date.now();
  let correction = 0;
  const host = timedCoordinator(store, () => clock, () => clock + correction);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const coordinatorUrl = await host.start();
    const client = (credential: string, memberId: string) => new TeamRemoteClient({
      get: async () => ({ coordinatorUrl, credential, memberId }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, fetch);
    const author = client(editor.credential, editor.member.id);
    const observer = client(owner.credential, owner.owner.id);
    const scope = { projectId: project.id, workspaceId: owner.workspaceId, topicCardId: null };
    const pulse = (clientId: string, typing: boolean) =>
      author.setDiscussionTyping({ ...scope, expectedMemberId: editor.member.id, clientId, typing });
    const typingIds = async () => (await observer.discussionPage({ ...scope, expectedMemberId: owner.owner.id }))
      .activity?.people.map(person => person.id);
    const a = '00000000-0000-8000-8000-00000000000a';
    const b = '00000000-0000-8000-8000-00000000000b';
    const expiresAt = clock + TYPING_LIFETIME_MS;
    await pulse(a, false);
    await pulse(a, true);
    expect(await typingIds()).toEqual([]);
    await pulse(b, true);
    await pulse(a, false);
    expect(await typingIds()).toEqual([editor.member.id]);

    clock += 1_000;
    await pulse(b, false);
    expect(await typingIds()).toEqual([]);
    await pulse(b, true);
    expect(await typingIds()).toEqual([]);

    const legacy = randomUUID();
    await pulse(legacy, true);
    await pulse(legacy, false);
    expect(await typingIds()).toEqual([]);
    await pulse(legacy, true);
    expect(await typingIds()).toEqual([editor.member.id]);
    await pulse(legacy, false);

    correction = 60_000; // A forward clock correction must not release a stopped burst.
    clock = expiresAt - 1;
    await pulse(a, true);
    expect(await typingIds()).toEqual([]);
    clock += 1;
    await pulse(b, true);
    expect(await typingIds()).toEqual([]);
    await pulse(a, true);
    expect(await typingIds()).toEqual([editor.member.id]);
  } finally { await host.close(); store.close(); removeFolder(root); }
});

it('clears typing only for the demoted editor even if the role is restored before the next poll', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-discussion-role-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const clock = Date.now();
  const host = timedCoordinator(store, () => clock);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const viewer = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
    const coordinatorUrl = await host.start();
    const client = (credential: string, memberId: string) => new TeamRemoteClient({
      get: async () => ({ coordinatorUrl, credential, memberId }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, fetch);
    const admin = client(owner.credential, owner.owner.id);
    const author = client(editor.credential, editor.member.id);
    const observer = client(viewer.credential, viewer.member.id);
    const scope = { projectId: project.id, workspaceId: owner.workspaceId, topicCardId: null };
    const typingIds = async () => (await observer.discussionPage({ ...scope, expectedMemberId: viewer.member.id }))
      .activity?.people.map(person => person.id).sort();
    const pulse = { ...scope, expectedMemberId: editor.member.id, clientId: randomUUID(), typing: true };
    await author.setDiscussionTyping(pulse);
    await admin.setDiscussionTyping({ ...pulse, expectedMemberId: owner.owner.id, clientId: randomUUID() });
    const both = [editor.member.id, owner.owner.id].sort();
    expect(await typingIds()).toEqual(both);

    const demotion = { workspaceId: owner.workspaceId, memberId: editor.member.id, role: 'viewer' as const,
      expectedRevision: 0, mutationId: randomUUID() };
    const changed = await admin.changeMemberRole(demotion);
    expect(changed.repeated).toBe(false);
    await admin.changeMemberRole({ ...demotion, role: 'editor', expectedRevision: changed.revision, mutationId: randomUUID() });
    expect(await typingIds()).toEqual([owner.owner.id]);

    await author.setDiscussionTyping(pulse);
    expect(await typingIds()).toEqual(both);
    expect(await admin.changeMemberRole(demotion)).toEqual({ ...changed, repeated: true });
    expect(await typingIds()).toEqual(both);
  } finally { await host.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('drops only the affected typing burst when project access changes directly between polls', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-discussion-access-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  let clock = Date.now();
  const host = timedCoordinator(store, () => clock);
  try {
    const projectId = store.createProject({ name: 'Synthetic project', path: root }).id;
    const path = join(root, 'second'); mkdirSync(path);
    const secondId = store.createProject({ name: 'Second project', path }).id;
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId, ownerName: 'Owner' });
    addTeamProject(store.db, owner.credential, secondId);
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const coordinatorUrl = await host.start();
    const client = (credential: string, memberId: string) => new TeamRemoteClient({
      get: async () => ({ coordinatorUrl, credential, memberId }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, fetch);
    const admin = client(owner.credential, owner.owner.id);
    const author = client(editor.credential, editor.member.id);
    const scope = { workspaceId: owner.workspaceId, topicCardId: null };
    const typing = async (id: string) => (await admin.discussionPage({ ...scope, projectId: id,
      expectedMemberId: owner.owner.id })).activity?.people.map(person => person.id);
    const pulse = { ...scope, projectId, expectedMemberId: editor.member.id, clientId: newTypingBurstId(), typing: true };
    await author.setDiscussionTyping(pulse);
    await author.setDiscussionTyping({ ...pulse, projectId: secondId });
    expect(await typing(projectId)).toEqual([editor.member.id]);
    expect(await typing(secondId)).toEqual([editor.member.id]);

    setTeamProjectAccess(store.db, owner.credential, projectId, editor.member.id, 'read');
    setTeamProjectAccess(store.db, owner.credential, projectId, editor.member.id, 'edit');
    expect(await typing(projectId)).toEqual([]);
    expect(await typing(secondId)).toEqual([editor.member.id]);
    clock += 1_000;
    await author.setDiscussionTyping(pulse);
    expect(await typing(projectId)).toEqual([]);
    expect(await typing(secondId)).toEqual([editor.member.id]);
    await author.setDiscussionTyping({ ...pulse, clientId: newTypingBurstId() });
    expect(await typing(projectId)).toEqual([editor.member.id]);
  } finally { await host.close(); store.close(); removeFolder(root); }
});

it('ignores late renewals of an active typing phase for one lifetime after demotion', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-discussion-demotion-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  let clock = Date.now();
  const host = timedCoordinator(store, () => clock);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const coordinatorUrl = await host.start();
    const client = (credential: string, memberId: string) => new TeamRemoteClient({
      get: async () => ({ coordinatorUrl, credential, memberId }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, fetch);
    const admin = client(owner.credential, owner.owner.id);
    const author = client(editor.credential, editor.member.id);
    const scope = { projectId: project.id, workspaceId: owner.workspaceId, topicCardId: null };
    const typingIds = async () => (await admin.discussionPage({ ...scope, expectedMemberId: owner.owner.id }))
      .activity?.people.map(person => person.id);
    const pulse = (clientId: string, typing = true) =>
      author.setDiscussionTyping({ ...scope, expectedMemberId: editor.member.id, clientId, typing });
    const old = '00000000-0000-8000-8000-00000000000a';
    const fresh = '00000000-0000-8000-8000-00000000000b';
    await pulse(old);
    expect(await typingIds()).toEqual([editor.member.id]);

    clock += 1_000;
    const member = { workspaceId: owner.workspaceId, memberId: editor.member.id };
    const { revision } = await admin.changeMemberRole({ ...member, role: 'viewer',
      expectedRevision: 0, mutationId: randomUUID() });
    await expect(pulse(old, false)).rejects.toMatchObject({ status: 403 });
    await admin.changeMemberRole({ ...member, role: 'editor', expectedRevision: revision, mutationId: randomUUID() });
    await pulse(old);
    expect(await typingIds()).toEqual([]);
    await pulse(fresh);
    expect(await typingIds()).toEqual([editor.member.id]);
    await pulse(fresh, false);

    clock += TYPING_LIFETIME_MS - 1;
    await pulse(old);
    expect(await typingIds()).toEqual([]);
    clock += 1;
    await pulse(old);
    expect(await typingIds()).toEqual([editor.member.id]);
  } finally { await host.close(); store.close(); removeFolder(root); }
});

it('shares one persistent project discussion with idempotent posts and current project rights', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-discussion-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const secondPath = join(root, 'second'); mkdirSync(secondPath);
  const second = store.createProject({ name: 'Second project', path: secondPath });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  addTeamProject(store.db, owner.credential, second.id);
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  const viewer = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
  let host = new TeamCoordinatorHttp(store);
  let base = '';
  const client = (credential: string, memberId: string) => {
    const path = join(root, memberId); mkdirSync(path);
    return new TeamRemoteClient({
      get: async () => ({ coordinatorUrl: base, credential, memberId }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, fetch,
    undefined, undefined, undefined, new TeamProjectMessageOutboxStore(path, secure));
  };
  const author = client(editor.credential, editor.member.id);
  const admin = client(owner.credential, owner.owner.id);
  const observer = client(viewer.credential, viewer.member.id);
  try {
    base = await host.start();
    const input = { workspaceId: owner.workspaceId, expectedMemberId: editor.member.id, projectId: project.id, mutationId: randomUUID(),
      body: '  We should review the deployment path together.  ' };
    const first = await author.postProjectMessage(input);
    expect(first.repeated).toBe(false);
    expect(first.message).toMatchObject({ projectId: project.id, mutationId: input.mutationId,
      authorId: editor.member.id, authorName: 'Editor', body: input.body.trim() });
    const repeated = await author.postProjectMessage(input);
    expect(repeated).toEqual({ message: first.message, repeated: true });
    await expect(author.postProjectMessage({ ...input, body: 'Different text' })).rejects.toThrow('changed');
    await author.discardProjectMessage({ workspaceId: owner.workspaceId, expectedMemberId: editor.member.id, projectId: project.id,
      mutationId: input.mutationId });
    await expect(admin.postProjectMessage({ ...input, expectedMemberId: owner.owner.id })).rejects.toThrow('changed');
    await expect(author.postProjectMessage({ ...input, projectId: second.id })).rejects.toThrow('changed');
    await author.discardProjectMessage({ workspaceId: owner.workspaceId, expectedMemberId: editor.member.id, projectId: second.id,
      mutationId: input.mutationId });
    expect(await author.listProjectMessages({ workspaceId: owner.workspaceId, expectedMemberId: editor.member.id, projectId: second.id })).toEqual([]);
    expect(await observer.listProjectMessages({ workspaceId: owner.workspaceId, expectedMemberId: viewer.member.id, projectId: project.id }))
      .toEqual([first.message]);
    await expect(observer.postProjectMessage({ ...input, expectedMemberId: viewer.member.id, mutationId: randomUUID() })).rejects.toThrow('not permitted');

    await host.close();
    host = new TeamCoordinatorHttp(store);
    base = await host.start();
    expect(await author.listProjectMessages({ workspaceId: owner.workspaceId, expectedMemberId: editor.member.id, projectId: project.id }))
      .toEqual([first.message]);
    revokeTeamMember(store.db, owner.credential, editor.member.id);
    await expect(author.listProjectMessages({ workspaceId: owner.workspaceId, expectedMemberId: editor.member.id, projectId: project.id }))
      .rejects.toThrow('revoked');
    await expect(author.postProjectMessage({ ...input, mutationId: randomUUID() })).rejects.toThrow('revoked');
    expect(await observer.listProjectMessages({ workspaceId: owner.workspaceId, expectedMemberId: viewer.member.id, projectId: project.id }))
      .toEqual([first.message]);
  } finally { await host.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('rejects empty, oversized and control-character messages before storing them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-discussion-invalid-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const host = new TeamCoordinatorHttp(store);
  try {
    const base = await host.start();
    const send = async (body: unknown) => fetch(`${base}/v1/projects/${project.id}/discussion/messages`, {
      method: 'POST', headers: { Authorization: `Bearer ${owner.credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId: randomUUID(), body }),
    });
    for (const invalid of ['', ' \n ', 'x'.repeat(2_001), 'bad\u0000message', 17]) {
      const result = await send(invalid);
      expect(result.status).toBe(400);
    }
    expect(store.db.prepare('SELECT COUNT(*) AS count FROM team_project_messages').get())
      .toEqual({ count: 0 });
  } finally { await host.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('keeps card topics separate, rejects foreign cards, and preserves topic in the sealed outbox', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-topics-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const otherPath = join(root, 'other'); mkdirSync(otherPath);
  const other = store.createProject({ name: 'Other project', path: otherPath });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
    title: 'Card topic', description: 'Synthetic task' });
  const foreign = store.createCard({ projectId: other.id, columnId: store.snapshot(other.id).columns[0]!.id,
    title: 'Other card', description: 'Outside scope' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const host = new TeamCoordinatorHttp(store);
  const outbox = new TeamProjectMessageOutboxStore(join(root, 'outbox'), secure);
  mkdirSync(join(root, 'outbox'));
  try {
    const base = await host.start();
    const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: base,
      credential: owner.credential, memberId: owner.owner.id }) } as unknown as TeamConnectionStore,
    {} as TeamJoinAttemptStore, fetch, undefined, undefined, undefined, outbox);
    const scope = { workspaceId: owner.workspaceId, projectId: project.id, expectedMemberId: owner.owner.id };
    const general = await client.postProjectMessage({ ...scope, mutationId: randomUUID(), body: 'General note' });
    const mutationId = randomUUID();
    const cardMessage = await client.postProjectMessage({ ...scope, mutationId, body: 'Card note', topicCardId: card.id });
    expect(general.message.topicCardId).toBeNull();
    expect(cardMessage.message.topicCardId).toBe(card.id);
    expect((await client.listProjectMessages({ ...scope, topicCardId: null })).map((item) => item.body)).toEqual(['General note']);
    expect((await client.listProjectMessages({ ...scope, topicCardId: card.id })).map((item) => item.body)).toEqual(['Card note']);
    expect((await client.listProjectMessages(scope)).map((item) => item.body)).toEqual(['General note', 'Card note']);
    store.db.prepare('DELETE FROM cards WHERE id = ?').run(card.id);
    expect(await client.postProjectMessage({ ...scope, mutationId, body: 'Card note', topicCardId: card.id }))
      .toEqual({ message: cardMessage.message, repeated: true });
    const deletedCardMutationId = randomUUID();
    await expect(client.postProjectMessage({ ...scope, mutationId: deletedCardMutationId, body: 'New note', topicCardId: card.id }))
      .rejects.toThrow('HTTP 400');
    await client.discardProjectMessage({ ...scope, mutationId: deletedCardMutationId });
    await expect(client.postProjectMessage({ ...scope, mutationId, body: 'Card note', topicCardId: null }))
      .rejects.toThrow('changed');
    await client.discardProjectMessage({ ...scope, mutationId });
    const foreignMutationId = randomUUID();
    await expect(client.postProjectMessage({ ...scope, mutationId: foreignMutationId, body: 'Not allowed', topicCardId: foreign.id }))
      .rejects.toThrow('HTTP 400');
    await client.discardProjectMessage({ ...scope, mutationId: foreignMutationId });
    const pendingId = randomUUID();
    await outbox.enqueue({ ...scope, memberId: owner.owner.id, mutationId: pendingId,
      body: 'Pending card note', topicCardId: card.id });
    expect((await new TeamProjectMessageOutboxStore(join(root, 'outbox'), secure).list({ ...scope,
      memberId: owner.owner.id }))[0]).toMatchObject({ mutationId: pendingId, topicCardId: card.id });
  } finally { await host.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('migrates existing general messages without changing their content', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-topic-migration-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id,
      ownerName: 'Owner' });
    store.db.exec(`DROP TABLE team_project_messages;
      CREATE TABLE team_project_messages (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, project_id TEXT NOT NULL,
        mutation_id TEXT NOT NULL, author_id TEXT NOT NULL, author_name TEXT NOT NULL,
        body TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(workspace_id, mutation_id));`);
    store.db.prepare(`INSERT INTO team_project_messages (id, workspace_id, project_id, mutation_id,
      author_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
        randomUUID(), owner.workspaceId, project.id, randomUUID(), owner.owner.id, 'Owner',
        'An earlier general discussion', '2026-11-29T05:00:00.000Z');
    installTeamProjectDiscussion(store.db);
    expect(listTeamProjectMessages(store, { credential: owner.credential, projectId: project.id,
      topicCardId: null })).toMatchObject([{ body: 'An earlier general discussion', topicCardId: null }]);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('does not send a queued message under a switched account or accept an unrelated receipt', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-discussion-switch-'));
  try {
  const workspaceId = randomUUID();
  const projectId = randomUUID();
  const mutationId = randomUUID();
  const firstMember = randomUUID();
  const secondMember = randomUUID();
  let lookups = 0;
  const connections = { get: async () => ({ coordinatorUrl: 'http://127.0.0.1:12345',
    credential: 'synthetic', memberId: ++lookups === 1 ? firstMember : secondMember }) } as unknown as TeamConnectionStore;
  const request = vi.fn(async () => new Response('{}', { status: 200 }));
  const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore, request as typeof fetch,
    undefined, undefined, undefined, new TeamProjectMessageOutboxStore(root, secure));
  await expect(client.postProjectMessage({ workspaceId, projectId, expectedMemberId: firstMember, mutationId, body: 'Review together' }))
    .rejects.toMatchObject({ status: 403 });
  expect(request).not.toHaveBeenCalled();

  const stable = { get: async () => ({ coordinatorUrl: 'http://127.0.0.1:12345',
    credential: 'synthetic', memberId: firstMember }) } as unknown as TeamConnectionStore;
  const falseReceipt = vi.fn(async () => new Response(JSON.stringify({ repeated: false, message: {
    id: randomUUID(), projectId, mutationId: randomUUID(), authorId: firstMember,
    authorName: 'Synthetic', body: 'Review together', createdAt: new Date().toISOString(),
  } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  const guarded = new TeamRemoteClient(stable, {} as TeamJoinAttemptStore, falseReceipt as typeof fetch,
    undefined, undefined, undefined, new TeamProjectMessageOutboxStore(root, secure));
  await expect(guarded.postProjectMessage({ workspaceId, projectId, expectedMemberId: firstMember, mutationId, body: 'Review together' }))
    .rejects.toThrow('unrelated team project message');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
