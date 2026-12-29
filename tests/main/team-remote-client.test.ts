import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteAccessDeniedError, TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamCard, createTeamMemberInvite, createTeamWorkspace, requireTeamProjectCapability, revokeTeamMember,
  setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import { StudioStore } from '../../src/main/store';
import { TeamLocalService } from '../../src/main/team-local-service';
import * as Y from 'yjs';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${[...value].reverse().join('')}`),
  decryptStringAsync: async (value: Buffer) => {
    if (!value.toString().startsWith('sealed:')) throw new Error('Invalid ciphertext');
    return { result: [...value.toString().slice(7)].reverse().join(''), shouldReEncrypt: false };
  },
};

it('accepts a legacy host without a team name and validates names before forwarding them to the renderer', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-heading-'));
  try {
    const connections = new TeamConnectionStore(root, secure);
    const member = { workspaceId: randomUUID(), id: randomUUID(), displayName: 'Guest', role: 'viewer' as const, revokedAt: null };
    await connections.save({ workspaceId: member.workspaceId, memberId: member.id, displayName: member.displayName,
      role: member.role, coordinatorUrl: 'https://team.example.org', credential: randomBytes(32).toString('base64url') });
    const read = (fields: object) => new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure),
      async () => Response.json({ member, projects: [], ...fields })).workspace(member.workspaceId);
    await expect(read({})).resolves.toStrictEqual({ member, projects: [] });
    const archived = { id: randomUUID(), name: 'Spring', archived: true, canEditDraft: true, canManageTask: true,
      canStartAgent: true, canShareResult: true, canProposePlan: true, canAcceptPlan: true };
    await expect(read({ projects: [archived] })).resolves.toStrictEqual({ member, projects: [
      { ...archived, canEditDraft: false, canManageTask: false, canStartAgent: false, canShareResult: false,
        canReadCode: true, canProposePlan: false, canAcceptPlan: false },
    ] });
    // An archived project stays readable, but not for someone who may only plan.
    await expect(read({ projects: [{ ...archived, canReadCode: false }] }))
      .resolves.toMatchObject({ projects: [{ id: archived.id, archived: true, canReadCode: false }] });
    await expect(read({ projects: [{ ...archived, archived: 'yes' }] })).rejects.toThrow('invalid project');
    await expect(read({ workspaceName: '  Team Köln  ', extra: 'ignored' }))
      .resolves.toStrictEqual({ member, projects: [], workspaceName: 'Team Köln' });
    await expect(read({ workspaceName: 'A'.repeat(80) })).resolves.toMatchObject({ workspaceName: 'A'.repeat(80) });
    for (const workspaceName of [null, 7, ['Team'], {}, '', '  ', 'A'.repeat(81), 'Bad\nname', 'Bad\x7fname']) {
      await expect(read({ workspaceName })).rejects.toThrow('invalid workspace name');
    }
    await expect(read({ workspaceName: 'Other team', member: { ...member, workspaceId: randomUUID() } }))
      .rejects.toThrow('invalid workspace.');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it.each([['https://team.example.org', 'Coordinator is unavailable.'], ['https://team.example.org/cloud', 'Hosted team: Coordinator is unavailable.']])(
  'says for %s whether a hosted team or the server of a member did not answer', async (coordinatorUrl, message) => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-outage-'));
  try {
    const connections = new TeamConnectionStore(root, secure), workspaceId = randomUUID();
    await connections.save({ workspaceId, memberId: randomUUID(), displayName: 'Guest', role: 'viewer', coordinatorUrl, credential: randomBytes(32).toString('base64url') });
    const client = new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure), async () => { throw new TypeError('fetch failed'); });
    await expect(client.workspace(workspaceId)).rejects.toThrow(new Error(message));
    await expect(client.board({ workspaceId, projectId: randomUUID() })).rejects.toThrow(new Error(message));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it.each(['same', 'signed out', 'new login'] as const)(
  'rechecks the session before a card note leaves the device after the tailnet check (%s)', async mode => {
    const scope = { workspaceId: randomUUID(), memberId: randomUUID(), projectId: randomUUID(), groupId: randomUUID(), revision: 1 };
    const original = { workspaceId: scope.workspaceId, memberId: scope.memberId,
      coordinatorUrl: 'http://100.64.1.2:4567', credential: randomBytes(32).toString('base64url') };
    let saved: typeof original | null = original;
    const connections = { get: async () => saved } as unknown as TeamConnectionStore;
    let checks = 0, requests = 0;
    const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore, async () => {
      requests++;
      return Response.json({ accepted: true });
    }, undefined, async () => {
      checks++;
      if (mode === 'signed out') saved = null;
      // The member ID alone would still match a fresh login to the same account.
      if (mode === 'new login') saved = { ...original, credential: randomBytes(32).toString('base64url') };
      return '100.64.1.1';
    });
    const actor = await client.checkoutSession(scope.workspaceId);
    const posting = client.jointResult(scope, { action: 'card-note', selection: '1'.repeat(64), fingerprint: '2'.repeat(64),
      cardId: randomUUID(), runId: randomUUID(), mutationId: randomUUID(), commit: 'a'.repeat(40),
      text: 'Check the sign.', language: 'en', confirmed: true }, actor);
    if (mode === 'same') await expect(posting).resolves.toEqual({ accepted: true });
    else await expect(posting).rejects.toMatchObject({ name: 'TeamRemoteAccessDeniedError', status: mode === 'signed out' ? 401 : 403 });
    expect(checks).toBe(1);
    expect(requests).toBe(mode === 'same' ? 1 : 0);
  });

it.each(['same', 'missing actor', 'other member', 'new login', 'changed after send'] as const)(
  'binds an assignment to the member who chose it and checks the session around delivery (%s)', async mode => {
    const original = { workspaceId: randomUUID(), memberId: randomUUID(),
      coordinatorUrl: 'http://100.64.1.2:4567', credential: randomBytes(32).toString('base64url') };
    const replacement = { ...original, memberId: randomUUID(), credential: randomBytes(32).toString('base64url') };
    let saved = mode === 'other member' ? replacement : original;
    const connections = { get: async () => saved } as unknown as TeamConnectionStore;
    const body = { assigneeMemberId: randomUUID(), expectedRevision: 4, mutationId: randomUUID() };
    const command = { workspaceId: original.workspaceId, expectedMemberId: original.memberId, projectId: randomUUID(), cardId: randomUUID(), ...body };
    if (mode === 'missing actor') Reflect.deleteProperty(command, 'expectedMemberId');
    const receipt = { cardId: command.cardId, assigneeMemberId: body.assigneeMemberId, revision: 5, repeated: false };
    const sent: unknown[] = [];
    const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore, async (_target, init) => {
      sent.push(JSON.parse(String(init?.body)));
      if (mode === 'changed after send') saved = replacement;
      return Response.json(receipt);
    }, undefined, async () => {
      if (mode === 'new login') saved = { ...original, credential: replacement.credential };
      return '100.64.1.1';
    });
    const sending = client.assignCard(command);
    if (mode === 'same') await expect(sending).resolves.toEqual(receipt);
    else await expect(sending).rejects.toMatchObject({ name: 'TeamRemoteAccessDeniedError', status: 403 });
    expect(sent).toEqual(mode === 'same' || mode === 'changed after send' ? [body] : []);
  });

it.each(['same', 'missing actor', 'other member', 'new login', 'changed after send'] as const)(
  'checks who confirmed a move before sending an auto-start or approval (%s)', async mode => {
    const actor = { workspaceId: randomUUID(), memberId: randomUUID(), coordinatorUrl: 'http://100.64.1.2:4567',
      credential: randomBytes(32).toString('base64url') };
    let saved = mode === 'other member' ? { ...actor, memberId: randomUUID() } : actor;
    const connections = { get: async () => saved } as unknown as TeamConnectionStore;
    const body = { columnId: randomUUID(), expectedRevision: 3, mutationId: randomUUID(), expectedAutoStart: true, approval: { runId: randomUUID() } };
    const command = { workspaceId: actor.workspaceId, expectedMemberId: actor.memberId, projectId: randomUUID(), cardId: randomUUID(), ...body };
    if (mode === 'missing actor') Reflect.deleteProperty(command, 'expectedMemberId');
    const sent: unknown[] = [];
    const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore, async (_target, init) => {
      sent.push(JSON.parse(String(init?.body)));
      if (mode === 'changed after send') saved = { ...actor, memberId: randomUUID() };
      return Response.json({ cardId: command.cardId, columnId: body.columnId, revision: 4, repeated: false, agentLaunch: null });
    }, undefined, async () => {
      if (mode === 'new login') saved = { ...actor, credential: randomBytes(32).toString('base64url') };
      return '100.64.1.1';
    });
    const sending = client.moveCard(command);
    if (mode === 'same') await expect(sending).resolves.toMatchObject({ revision: 4 });
    else await expect(sending).rejects.toMatchObject({ name: 'TeamRemoteAccessDeniedError', status: 403 });
    expect(sent).toEqual(mode === 'same' || mode === 'changed after send' ? [body] : []);
  });

it('resumes a lost invitation reply with the same credential and recognizes later revocation', async () => {
  const hostRoot = mkdtempSync(join(tmpdir(), 'branchloom-team-host-'));
  const memberRoot = mkdtempSync(join(tmpdir(), 'branchloom-team-member-'));
  const store = new StudioStore(join(hostRoot, 'studio.sqlite'));
  const server = new TeamCoordinatorHttp(store);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: hostRoot });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Sample team', projectId: project.id, ownerName: 'Owner' });
    const invite = createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor');
    const coordinatorUrl = await server.start();
    let dropped = false;
    const unreliableFetch: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (!dropped && String(input).endsWith('/v1/invitations/accept')) {
        dropped = true;
        await response.arrayBuffer();
        throw new Error('Simulated lost response');
      }
      return response;
    };
    const first = new TeamRemoteClient(new TeamConnectionStore(memberRoot, secure),
      new TeamJoinAttemptStore(memberRoot, secure), unreliableFetch);
    await expect(first.beginJoin({ coordinatorUrl, inviteSecret: invite.secret, displayName: 'Colleague' }))
      .rejects.toThrow('Retry the saved invitation');
    const pendingFile = readFileSync(join(memberRoot, 'team-join-pending.bin')).toString();
    expect(pendingFile).not.toContain(invite.secret);
    const resumed = new TeamRemoteClient(new TeamConnectionStore(memberRoot, secure),
      new TeamJoinAttemptStore(memberRoot, secure));
    expect(await resumed.pendingJoin()).toEqual({ coordinatorUrl, displayName: 'Colleague' });
    const joined = await resumed.resumeJoin();
    expect(joined.workspaceId).toBe(owner.workspaceId);
    const workspace = await resumed.workspace(joined.workspaceId);
    expect(workspace.workspaceName).toBe('Sample team');
    expect(workspace.projects).toEqual([{ id: project.id, name: project.name, canEditDraft: true, canManageTask: false, canStartAgent: false, canShareResult: false, canReadCode: true, canProposePlan: true, canAcceptPlan: false }]);
    expect(await resumed.projectMembers({ workspaceId: joined.workspaceId, projectId: project.id })).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: owner.owner.id, displayName: 'Owner', role: 'owner', projectAccess: 'edit', canEditDraft: true, canManageTask: true, canStartAgent: true }),
      expect.objectContaining({ id: joined.memberId, displayName: 'Colleague', role: 'editor', projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: false }),
    ]));
    const created = createTeamCard(store, { credential: owner.credential, projectId: project.id,
      columnId: store.snapshot(project.id).columns[0]!.id, title: 'Reviewed change', mutationId: randomUUID() });
    expect((await resumed.projectMembers({ workspaceId: joined.workspaceId, projectId: project.id }))
      .find((member) => member.id === owner.owner.id)).toMatchObject({
        lastCardChangeCard: { id: created.cardId, title: 'Reviewed change' },
        lastCardChangeAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
      });
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM team_members').get() as { count: number }).count).toBe(2);
    expect(await resumed.pendingJoin()).toBeNull();
    revokeTeamMember(store.db, owner.credential, joined.memberId);
    await expect(resumed.workspace(joined.workspaceId)).rejects.toThrow('revoked');
    await expect(resumed.projectMembers({ workspaceId: joined.workspaceId, projectId: project.id }))
      .rejects.toMatchObject({ name: 'TeamRemoteAccessDeniedError', status: 401,
        message: expect.stringContaining('revoked') });
  } finally {
    await server.close();
    store.close();
    rmSync(hostRoot, { recursive: true, force: true });
    rmSync(memberRoot, { recursive: true, force: true });
  }
});

it('merges two authenticated clients on one card draft and reconnects after host restart', async () => {
  const hostRoot = mkdtempSync(join(tmpdir(), 'branchloom-team-live-host-'));
  const firstRoot = mkdtempSync(join(tmpdir(), 'branchloom-team-live-first-'));
  const secondRoot = mkdtempSync(join(tmpdir(), 'branchloom-team-live-second-'));
  const store = new StudioStore(join(hostRoot, 'studio.sqlite'));
  const hostConnections = new TeamConnectionStore(hostRoot, secure);
  let host = new TeamLocalService(store, hostConnections);
  try {
    const project = store.createProject({ name: 'Shared project', path: hostRoot });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Plan the first release', description: 'Accepted description' });
    const workspace = await host.create({ projectId: project.id, workspaceName: 'Team', ownerName: 'Owner' });
    const firstInvite = await host.invite(project.id, 'editor');
    const secondInvite = await host.invite(project.id, 'editor');
    const first = new TeamRemoteClient(new TeamConnectionStore(firstRoot, secure), new TeamJoinAttemptStore(firstRoot, secure));
    const second = new TeamRemoteClient(new TeamConnectionStore(secondRoot, secure), new TeamJoinAttemptStore(secondRoot, secure));
    const firstJoined = await first.beginJoin({ coordinatorUrl: firstInvite.coordinatorUrl, inviteSecret: firstInvite.inviteSecret, displayName: 'Alex' });
    const secondJoined = await second.beginJoin({ coordinatorUrl: secondInvite.coordinatorUrl, inviteSecret: secondInvite.inviteSecret, displayName: 'Sam' });
    expect((await second.board({ workspaceId: workspace.workspaceId, projectId: project.id })).cards)
      .toEqual(expect.arrayContaining([expect.objectContaining({ id: card.id, title: 'Plan the first release', revision: 0 })]));
    const forbiddenAction = await first.setCardPriority({ workspaceId: workspace.workspaceId, projectId: project.id,
      cardId: card.id, priority: 'high', expectedRevision: 0, mutationId: randomUUID() }).catch((error: unknown) => error);
    expect(forbiddenAction).toBeInstanceOf(TeamRemoteAccessDeniedError);
    expect(forbiddenAction).toMatchObject({ status: 403,
      message: expect.stringContaining('not permitted') });
    const ownerClient = new TeamRemoteClient(hostConnections, new TeamJoinAttemptStore(hostRoot, secure));
    const ownerId = workspace.members.find(member => member.role === 'owner')!.id;
    const roleMutation = randomUUID();
    expect(await ownerClient.changeMemberRole({ workspaceId: workspace.workspaceId, memberId: firstJoined.memberId,
      role: 'developer', expectedRevision: 0, mutationId: roleMutation })).toMatchObject({ revision: 1, repeated: false });
    expect(await ownerClient.changeMemberRole({ workspaceId: workspace.workspaceId, memberId: firstJoined.memberId,
      role: 'developer', expectedRevision: 0, mutationId: roleMutation })).toMatchObject({ revision: 1, repeated: true });
    expect((await second.projectMembers({ workspaceId: workspace.workspaceId, projectId: project.id }))
      .find((member) => member.id === firstJoined.memberId)).toMatchObject({ role: 'developer', roleRevision: 1, canEditDraft: true });
    await expect(first.changeMemberRole({ workspaceId: workspace.workspaceId, memberId: secondJoined.memberId,
      role: 'admin', expectedRevision: 0, mutationId: randomUUID() })).rejects.toThrow('not permitted');
    expect((await ownerClient.setCardPriority({ workspaceId: workspace.workspaceId, projectId: project.id,
      cardId: card.id, priority: 'high', expectedRevision: 0, mutationId: randomUUID() })).revision).toBe(1);
    await expect(ownerClient.setCardPriority({ workspaceId: workspace.workspaceId, projectId: project.id,
      cardId: card.id, priority: 'urgent', expectedRevision: 0, mutationId: randomUUID() }))
      .rejects.toThrow('changed');
    const nextColumn = store.snapshot(project.id).columns[1]!;
    const streamAbort = new AbortController();
    const firstStreamAbort = new AbortController();
    let streamReady: () => void = () => undefined;
    let firstStreamReady: () => void = () => undefined;
    let cardChanged: (revision: number) => void = () => undefined;
    let editorSeen: (memberId: string) => void = () => undefined;
    const readyEvent = new Promise<void>((resolve) => { streamReady = resolve; });
    const firstReadyEvent = new Promise<void>((resolve) => { firstStreamReady = resolve; });
    const changedEvent = new Promise<number>((resolve) => { cardChanged = resolve; });
    const editingEvent = new Promise<string>((resolve) => { editorSeen = resolve; });
    const firstStreamTask = first.streamCardDraft({ workspaceId: workspace.workspaceId, projectId: project.id,
      cardId: card.id }, (event) => { if (event.type === 'presence') firstStreamReady(); }, firstStreamAbort.signal);
    await firstReadyEvent;
    const streamTask = second.streamCardDraft({ workspaceId: workspace.workspaceId, projectId: project.id,
      cardId: card.id }, (event) => {
      if (event.type === 'presence') {
        streamReady();
        const editor = event.members.find((member) => member.editing);
        if (editor) editorSeen(editor.memberId);
      }
      if (event.type === 'card') cardChanged(event.revision);
    }, streamAbort.signal);
    await readyEvent;
    await expect(first.moveCard({ workspaceId: workspace.workspaceId, expectedMemberId: firstJoined.memberId, projectId: project.id,
      cardId: card.id, columnId: nextColumn.id, expectedRevision: 1, mutationId: randomUUID() }))
      .rejects.toThrow('not permitted');
    expect((await ownerClient.moveCard({ workspaceId: workspace.workspaceId, expectedMemberId: ownerId, projectId: project.id,
      cardId: card.id, columnId: nextColumn.id, expectedRevision: 1, mutationId: randomUUID() })).revision).toBe(2);
    expect(await changedEvent).toBe(2);
    expect((await second.board({ workspaceId: workspace.workspaceId, projectId: project.id })).cards[0])
      .toMatchObject({ columnId: nextColumn.id, revision: 2 });
    await expect(ownerClient.moveCard({ workspaceId: workspace.workspaceId, expectedMemberId: ownerId, projectId: project.id,
      cardId: card.id, columnId: store.snapshot(project.id).columns[0]!.id,
      expectedRevision: 1, mutationId: randomUUID() })).rejects.toThrow('changed');
    const alex = new Y.Doc(); const sam = new Y.Doc();
    alex.getText('body').insert(0, 'Review the empty state. ');
    sam.getText('body').insert(0, 'Check keyboard access. ');
    const firstUpdate = Buffer.from(Y.encodeStateAsUpdate(alex)).toString('base64');
    const secondUpdate = Buffer.from(Y.encodeStateAsUpdate(sam)).toString('base64');
    expect((await first.updateCardDraft({ workspaceId: workspace.workspaceId, projectId: project.id,
      cardId: card.id, mutationId: randomUUID(), update: firstUpdate })).revision).toBe(1);
    expect(await editingEvent).toBe(firstJoined.memberId);
    const location = { workspaceId: workspace.workspaceId, projectId: project.id };
    await first.setProjectPresence({ ...location, clientId: randomUUID(), view: 'board', cardId: card.id });
    expect(await second.projectPresence(location)).toContainEqual(expect.objectContaining({
      memberId: firstJoined.memberId, view: 'board', cardId: card.id, editing: true,
    }));
    expect((await second.updateCardDraft({ workspaceId: workspace.workspaceId, projectId: project.id,
      cardId: card.id, mutationId: randomUUID(), update: secondUpdate })).revision).toBe(2);
    firstStreamAbort.abort(); streamAbort.abort();
    await Promise.all([firstStreamTask, streamTask]);
    const merged = await first.cardDraft({ workspaceId: workspace.workspaceId, projectId: project.id, cardId: card.id });
    Y.applyUpdate(alex, Buffer.from(merged.update, 'base64'));
    expect(alex.getText('body').toString()).toContain('Review the empty state.');
    expect(alex.getText('body').toString()).toContain('Check keyboard access.');
    expect(store.snapshot(project.id).cards.find((item) => item.id === card.id)?.description).toBe('Accepted description');
    await host.close();
    host = new TeamLocalService(store, hostConnections);
    expect(await host.resumeSavedHost()).toBe(workspace.coordinatorUrl);
    expect((await host.hostedProject(project.id))?.coordinatorUrl).toBe(workspace.coordinatorUrl);
    expect((await second.cardDraft({ workspaceId: workspace.workspaceId, projectId: project.id, cardId: card.id })).revision).toBe(2);
    alex.destroy(); sam.destroy();
  } finally {
    await host.close(); store.close();
    rmSync(hostRoot, { recursive: true, force: true });
    rmSync(firstRoot, { recursive: true, force: true });
    rmSync(secondRoot, { recursive: true, force: true });
  }
});

it('reports the current project draft permission to a viewer after grants and restrictions', async () => {
  const hostRoot = mkdtempSync(join(tmpdir(), 'branchloom-team-permission-host-'));
  const guestRoot = mkdtempSync(join(tmpdir(), 'branchloom-team-permission-guest-'));
  const store = new StudioStore(join(hostRoot, 'studio.sqlite'));
  const server = new TeamCoordinatorHttp(store);
  try {
    const project = store.createProject({ name: 'Rights project', path: hostRoot });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
    const invite = createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer');
    const coordinatorUrl = await server.start();
    const guest = new TeamRemoteClient(new TeamConnectionStore(guestRoot, secure), new TeamJoinAttemptStore(guestRoot, secure));
    const joined = await guest.beginJoin({ coordinatorUrl, inviteSecret: invite.secret, displayName: 'Reader' });
    const projectRights = async () => (await guest.workspace(owner.workspaceId)).projects[0]?.canEditDraft;
    expect(await projectRights()).toBe(false);
    setTeamCapabilityGrant(store.db, owner.credential, project.id, joined.memberId, 'edit_draft', true);
    expect(await projectRights()).toBe(true);
    setTeamProjectAccess(store.db, owner.credential, project.id, joined.memberId, 'read');
    expect(await projectRights()).toBe(false);
  } finally {
    await server.close(); store.close();
    rmSync(hostRoot, { recursive: true, force: true });
    rmSync(guestRoot, { recursive: true, force: true });
  }
});

it('only changes a remote role for the verified project owner and clears earlier project grants', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-role-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const coordinator = new TeamCoordinatorHttp(store);
  try {
    const project = store.createProject({ name: 'Scope', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
    const guest = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const saved = new TeamConnectionStore(root, secure);
    const connection = { workspaceId: owner.workspaceId, coordinatorUrl: 'https://example.test/cloud',
      memberId: owner.owner.id, displayName: 'Owner', credential: owner.credential, role: 'owner' as const };
    await saved.save(connection);
    const local = await coordinator.start();
    const writes: string[] = [];
    let switchAfterRead = false;
    const client = new TeamRemoteClient(saved, new TeamJoinAttemptStore(root, secure), async (url, init) => {
      const path = new URL(String(url)).pathname.replace(/^\/cloud/, '');
      if (init?.method === 'POST') writes.push(path);
      const response = await fetch(local + path, init);
      if (switchAfterRead && init?.method === 'GET') {
        await saved.save({ ...connection, credential: randomBytes(32).toString('base64url') });
      }
      return response;
    });
    const projectScope = { projectId: project.id, expectedMemberId: owner.owner.id };
    const command = { workspaceId: owner.workspaceId, memberId: guest.member.id, projectScope,
      role: 'developer' as const, expectedRevision: 0, mutationId: randomUUID() };
    await expect(client.changeMemberRole({ ...command, projectScope: undefined })).rejects.toMatchObject({ status: 403 });
    await expect(client.changeMemberRole({ ...command, projectScope: { ...projectScope, expectedMemberId: guest.member.id } }))
      .rejects.toMatchObject({ status: 403 });
    await expect(client.changeMemberRole({ ...command, memberId: owner.owner.id })).rejects.toMatchObject({ status: 403 });
    await expect(client.changeMemberRole({ ...command, expectedRevision: 3 })).rejects.toThrow('Rolle');
    setTeamProjectAccess(store.db, owner.credential, project.id, guest.member.id, 'none');
    await expect(client.changeMemberRole(command)).rejects.toMatchObject({ status: 403 });
    setTeamProjectAccess(store.db, owner.credential, project.id, guest.member.id, 'edit');
    switchAfterRead = true;
    await expect(client.changeMemberRole(command)).rejects.toMatchObject({ status: 403 });
    switchAfterRead = false;
    await saved.save(connection);
    expect(writes).toEqual([]);

    for (const right of ['start_agent', 'share_result', 'accept_plan'] as const) {
      setTeamCapabilityGrant(store.db, owner.credential, project.id, guest.member.id, right, true);
      expect(requireTeamProjectCapability(store.db, guest.credential, project.id, right).id).toBe(guest.member.id);
    }
    await expect(client.changeMemberRole(command)).resolves.toMatchObject({ revision: 1, repeated: false });
    await expect(client.changeMemberRole(command)).resolves.toMatchObject({ revision: 1, repeated: true });
    await expect(client.changeMemberRole({ ...command, role: 'admin', mutationId: randomUUID() })).rejects.toThrow('Rolle');
    expect(writes).toEqual(Array(2).fill(`/v1/workspace/members/${guest.member.id}/role`));
    for (const right of ['start_agent', 'share_result', 'accept_plan'] as const)
      expect(() => requireTeamProjectCapability(store.db, guest.credential, project.id, right)).toThrow('not permitted');
  } finally {
    await coordinator.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
