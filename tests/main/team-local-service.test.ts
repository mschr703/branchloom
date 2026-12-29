import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamLocalService } from '../../src/main/team-local-service';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { hostedMemberReceipts, openHostedMemberReview } from '../../src/main/team-member-review-access';
import type { MemberTransferReceipt } from '../../src/main/team-member-transfer-store';
import { acceptTeamMemberInvite, requireTeamProjectCapability } from '../../src/main/team-workspace';
import { StudioStore } from '../../src/main/store';
import { newTypingBurstId } from '../../src/shared/team-typing';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};

it('does not resume a stopped coordinator when the owner lists or opens a received result', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-readonly-host-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const host = new TeamLocalService(store, new TeamConnectionStore(root, secure));
  try {
    const project = store.createProject({ name: 'Sample', path: root });
    const workspace = await host.create({ projectId: project.id, workspaceName: 'Team', ownerName: 'Owner' });
    await host.close();
    expect((await host.hostedProjectMembers(project.id))?.map((member) => member.displayName)).toEqual(['Owner']);
    mkdirSync(join(root, 'unrelated'));
    const unrelated = store.createProject({ name: 'Unrelated', path: join(root, 'unrelated') });
    expect(await host.hostedProjectMembers(unrelated.id)).toBeNull();
    const owner = (id: string) => host.hostedProjectOwner(id);
    const transferId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const receipt = { manifest: { projectId: project.id, workspaceId: workspace.workspaceId,
      transferId } } as MemberTransferReceipt;
    expect(await hostedMemberReceipts(project.id, owner,
      { listProjectReceipts: () => [receipt] })).toEqual([receipt]);
    const importResult = { transferId, reviewPath: join(root, 'isolated-review') } as
      ReturnType<Parameters<typeof openHostedMemberReview>[3]>;
    expect(await openHostedMemberReview({ projectId: project.id, transferId }, owner,
      { receipt: () => receipt }, () => importResult, async () => '')).toBe(importResult);
    await expect(fetch(`${workspace.coordinatorUrl}/v1/instance`,
      { signal: AbortSignal.timeout(1_000) })).rejects.toThrow();
  } finally {
    await host.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('keeps the stopped coordinator offline when the card drawer polls member runs and collisions', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-offline-card-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const host = new TeamLocalService(store, new TeamConnectionStore(root, secure));
  try {
    const project = store.createProject({ name: 'Sample', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Offline owner draft' });
    const workspace = await host.create({ projectId: project.id, workspaceName: 'Team', ownerName: 'Owner' });
    await host.close();
    expect(await host.memberRunForCard(project.id, card.id)).toBeNull();
    await expect(host.memberRunCollisions(project.id, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'))
      .rejects.toThrow('Team member run is unavailable');
    await expect(fetch(`${workspace.coordinatorUrl}/v1/instance`, { signal: AbortSignal.timeout(1_000) })).rejects.toThrow();
    expect(await host.resumeSavedHost()).toBe(workspace.coordinatorUrl);
  } finally {
    await host.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('preserves an offline owner assignment when an invited member retries a stale move', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-offline-owner-'));
  const guestRoot = join(root, 'guest');
  mkdirSync(guestRoot);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const host = new TeamLocalService(store, new TeamConnectionStore(root, secure));
  const guest = new TeamRemoteClient(new TeamConnectionStore(guestRoot, secure), new TeamJoinAttemptStore(guestRoot, secure));
  try {
    const project = store.createProject({ name: 'Sample', path: root });
    const columns = store.snapshot(project.id).columns;
    const card = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Shared card' });
    const workspace = await host.create({ projectId: project.id, workspaceName: 'Team', ownerName: 'Owner' });
    const invite = await host.invite(project.id, 'editor');
    const member = await guest.beginJoin({ coordinatorUrl: invite.coordinatorUrl,
      inviteSecret: invite.inviteSecret, displayName: 'Member' });
    await host.setCapabilityGrant(project.id, member.memberId, 'manage_task', true);
    const scope = { projectId: project.id, workspaceId: workspace.workspaceId };
    const before = (await guest.board(scope)).cards.find((item) => item.id === card.id)!;
    const move = { ...scope, expectedMemberId: member.memberId, cardId: card.id, columnId: columns[1]!.id, expectedRevision: before.revision, mutationId: randomUUID() };
    await host.close();
    const assignment = await host.assignHostedCard({ projectId: project.id, cardId: card.id,
      assigneeMemberId: member.memberId, expectedRevision: before.revision, mutationId: randomUUID() });
    expect(assignment.revision).toBe(before.revision + 1);
    expect(await host.hostedCardAssigneeOptions(project.id, card.id)).toMatchObject({
      assigneeMemberId: member.memberId, revision: assignment.revision });
    await expect(guest.moveCard(move)).rejects.toThrow('Coordinator is unavailable');
    await host.resumeSavedHost();
    await expect(guest.moveCard(move)).rejects.toThrow('changed');
    expect(store.card(card.id)).toMatchObject({ assigneeMemberId: member.memberId, columnId: card.columnId });
    const refreshed = (await guest.board(scope)).cards.find((item) => item.id === card.id)!;
    expect(refreshed).toMatchObject({ assigneeMemberId: member.memberId, revision: assignment.revision });
    const saved = await guest.moveCard({ ...move, expectedRevision: refreshed.revision, mutationId: randomUUID() });
    expect(saved).toMatchObject({ columnId: move.columnId, revision: refreshed.revision + 1 });
    expect(store.card(card.id).assigneeMemberId).toBe(member.memberId);
  } finally {
    await host.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it.each([
  ['editor', 'UUIDv4'], ['viewer', 'UUIDv4'],
  ['editor', 'UUIDv8'], ['viewer', 'UUIDv8'],
] as const)('discards earlier typing when the %s loses and regains draft access between polls (%s)', async (role, version) => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-typing-'));
  const guestRoot = join(root, 'guest');
  mkdirSync(guestRoot);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const connections = new TeamConnectionStore(root, secure);
  const host = new TeamLocalService(store, connections);
  const owner = new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure));
  const guest = new TeamRemoteClient(new TeamConnectionStore(guestRoot, secure), new TeamJoinAttemptStore(guestRoot, secure));
  try {
    const project = store.createProject({ name: 'Sample', path: root });
    const workspace = await host.create({ projectId: project.id, workspaceName: 'Team', ownerName: 'Owner' });
    const invite = await host.invite(project.id, role);
    const { memberId } = await guest.beginJoin({ coordinatorUrl: invite.coordinatorUrl,
      inviteSecret: invite.inviteSecret, displayName: 'Member' });
    const scope = { workspaceId: workspace.workspaceId, topicCardId: null };
    const clientId = version === 'UUIDv8' ? newTypingBurstId() : randomUUID();
    const pulse = { ...scope, projectId: project.id, expectedMemberId: memberId, clientId, typing: true };
    const typing = async (projectId: string) => (await owner.discussionPage({
      ...scope, projectId, expectedMemberId: workspace.members[0]!.id,
    })).activity?.people.map(person => person.id);
    const allowDrafts = (allow: boolean) => role === 'editor'
      ? host.setProjectAccess(project.id, memberId, allow ? 'edit' : 'read')
      : host.setCapabilityGrant(project.id, memberId, 'edit_draft', allow);

    let secondId: string | undefined;
    if (role === 'viewer') {
      // The invitation's read-only override would also block the explicit draft grant.
      await host.setProjectAccess(project.id, memberId, null);
    } else {
      const path = join(root, 'second');
      mkdirSync(path);
      secondId = store.createProject({ name: 'Second project', path }).id;
      await host.addProject(secondId, workspace.workspaceId);
      await host.setProjectAccess(secondId, memberId, 'edit');
      await guest.setDiscussionTyping({ ...pulse, projectId: secondId });
    }
    await allowDrafts(true);
    await guest.setDiscussionTyping(pulse);
    expect(await typing(project.id)).toEqual([memberId]);

    await allowDrafts(false);
    await allowDrafts(true);
    expect(await typing(project.id)).toEqual([]);
    if (secondId) expect(await typing(secondId)).toEqual([memberId]);

    // Legacy windows reuse their ID. A late renewal of a revoked burst must stay hidden.
    await guest.setDiscussionTyping(pulse);
    if (version === 'UUIDv8') {
      expect(await typing(project.id)).toEqual([]);
      if (secondId) expect(await typing(secondId)).toEqual([memberId]);
      await guest.setDiscussionTyping({ ...pulse, clientId: newTypingBurstId() });
    }
    expect(await typing(project.id)).toEqual([memberId]);
  } finally {
    await host.close();
    store.close();
    removeFolder(root);
  }
});

it('hosts a project, refreshes the loopback port after restart, and revokes a joined member', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-host-service-'));
  const guestRoot = mkdtempSync(join(tmpdir(), 'branchloom-team-guest-service-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const connections = new TeamConnectionStore(root, secure);
  let host = new TeamLocalService(store, connections);
  try {
    const project = store.createProject({ name: 'Sample', path: root });
    const workspace = await host.create({ projectId: project.id, workspaceName: 'Team', ownerName: 'Owner' });
    expect(workspace.members.map((member) => member.role)).toEqual(['owner']);
    await expect(host.create({ projectId: project.id, workspaceName: 'Other', ownerName: 'Owner' }))
      .rejects.toThrow('already belongs');
    await host.close();
    host = new TeamLocalService(store, connections);
    const resumed = await host.hostedProject(project.id);
    expect(resumed?.workspaceId).toBe(workspace.workspaceId);
    expect(resumed?.coordinatorUrl).toBe(workspace.coordinatorUrl);
    const invite = await host.invite(project.id, 'editor');
    expect(invite.coordinatorUrl).toBe(resumed?.coordinatorUrl);
    const guest = new TeamRemoteClient(new TeamConnectionStore(guestRoot, secure), new TeamJoinAttemptStore(guestRoot, secure));
    const member = await guest.beginJoin({ coordinatorUrl: invite.coordinatorUrl,
      inviteSecret: invite.inviteSecret, displayName: 'Colleague' });
    expect((await guest.workspace(member.workspaceId)).projects.map((item) => item.id)).toEqual([project.id]);
    expect((await host.hostedProject(project.id))?.members).toHaveLength(2);
    const secondPath = join(root, 'second'); mkdirSync(secondPath);
    const second = store.createProject({ name: 'Second project', path: secondPath });
    const linked = await host.addProject(second.id, workspace.workspaceId);
    expect(linked.defaultMemberAccess).toBe('none');
    expect((await host.ownedWorkspaces())[0]).toMatchObject({ workspaceId: workspace.workspaceId, projectCount: 2, memberCount: 2 });
    expect((await guest.workspace(member.workspaceId)).projects.map((item) => item.id)).toEqual([project.id]);
    await host.setProjectAccess(second.id, member.memberId, 'read');
    expect((await guest.workspace(member.workspaceId)).projects.map((item) => item.id)).toContain(second.id);
    await host.setProjectAccess(second.id, member.memberId, null);
    expect((await guest.workspace(member.workspaceId)).projects.map((item) => item.id)).toEqual([project.id]);
    const laterInvite = await host.invite(second.id, 'viewer');
    const laterGuest = acceptTeamMemberInvite(store.db, laterInvite.inviteSecret, 'Later viewer');
    expect(requireTeamProjectCapability(store.db, laterGuest.credential, second.id, 'read').id).toBe(laterGuest.member.id);
    expect(() => requireTeamProjectCapability(store.db, laterGuest.credential, second.id, 'edit_draft')).toThrow('not permitted');
    expect(() => requireTeamProjectCapability(store.db, laterGuest.credential, project.id, 'read')).toThrow('not permitted');
    const narrowed = await host.setProjectAccess(project.id, member.memberId, 'read');
    expect(narrowed.members.find((item) => item.id === member.memberId)?.projectAccess).toBe('read');
    expect((await guest.workspace(member.workspaceId)).projects[0]?.canManageTask).toBe(false);
    await host.setProjectAccess(project.id, member.memberId, null);
    const granted = await host.setCapabilityGrant(project.id, member.memberId, 'manage_task', true);
    expect(granted.members.find((item) => item.id === member.memberId)?.extraCapabilities).toContain('manage_task');
    expect((await guest.workspace(member.workspaceId)).projects[0]?.canManageTask).toBe(true);
    await host.close();
    host = new TeamLocalService(store, connections);
    expect((await host.hostedProject(project.id))?.members.find((item) => item.id === member.memberId)?.extraCapabilities)
      .toContain('manage_task');
    await host.setCapabilityGrant(project.id, member.memberId, 'manage_task', false);
    expect((await guest.workspace(member.workspaceId)).projects[0]?.canManageTask).toBe(false);
    const afterRevoke = await host.revoke(project.id, member.memberId);
    expect(afterRevoke.members.find((item) => item.id === member.memberId)?.revokedAt).toBeTruthy();
    await expect(guest.workspace(member.workspaceId)).rejects.toThrow('revoked');
  } finally {
    await host.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
    rmSync(guestRoot, { recursive: true, force: true });
  }
});

it('does not restart a local host or mutate local workspace data for a remote HTTPS connection', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-host-boundary-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const connections = new TeamConnectionStore(root, secure);
  let host = new TeamLocalService(store, connections);
  try {
    const project = store.createProject({ name: 'Sample', path: root });
    const workspace = await host.create({ projectId: project.id, workspaceName: 'Team', ownerName: 'Owner' });
    await host.close();
    const owner = await connections.get(workspace.workspaceId);
    expect(owner).not.toBeNull();
    await connections.save({ ...owner!, coordinatorUrl: 'https://team.example.com' });
    host = new TeamLocalService(store, connections);
    expect(await host.resumeSavedHost()).toBeNull();
    expect(await host.ownedWorkspaces()).toEqual([]);
    await expect(host.hostedProject(project.id)).rejects.toThrow('does not hold');
    await expect(host.addProject(project.id, workspace.workspaceId)).rejects.toThrow('Local team workspace owner credential');
  } finally {
    await host.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('does not mistake a hosted owner over a private loopback tunnel for a local workspace', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-tunnel-boundary-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const connections = new TeamConnectionStore(root, secure);
  const host = new TeamLocalService(store, connections);
  try {
    await connections.save({ workspaceId: '11111111-1111-4111-8111-111111111111',
      memberId: '22222222-2222-4222-8222-222222222222', displayName: 'Remote owner', role: 'owner',
      coordinatorUrl: 'http://127.0.0.1:38483', credential: 'a'.repeat(43) });
    expect(await host.resumeSavedHost()).toBeNull();
    expect(await host.ownedWorkspaces()).toEqual([]);
  } finally {
    await host.close(); store.close(); rmSync(root, { recursive: true, force: true });
  }
});
