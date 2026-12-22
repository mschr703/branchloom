import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamLocalService } from '../../src/main/team-local-service';
import { changeTeamCardTrash, readTeamTrashEffects } from '../../src/main/team-card-trash';
import { acceptTeamMemberInvite, authenticateTeamMember } from '../../src/main/team-workspace';
import { StudioStore } from '../../src/main/store';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};

it('shows only bounded active member reports to the authenticated owner without restarting the host', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-host-member-activity-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const connections = new TeamConnectionStore(root, secure);
  const host = new TeamLocalService(store, connections);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const otherPath = join(root, 'unhosted'); mkdirSync(otherPath);
    const otherProject = store.createProject({ name: 'Unhosted project', path: otherPath });
    expect(await host.hostedMemberActivity(otherProject.id)).toBeNull();
    const workspace = await host.create({ projectId: project.id, workspaceName: 'Synthetic team', ownerName: 'Owner' });
    const invite = await host.invite(project.id, 'developer');
    const member = acceptTeamMemberInvite(store.db, invite.inviteSecret, 'Colleague').member;
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const runningCard = store.createCard({ projectId: project.id, columnId, title: 'Work in progress' });
    const expiredCard = store.createCard({ projectId: project.id, columnId, title: 'Expired reservation' });
    const finishedCard = store.createCard({ projectId: project.id, columnId, title: 'Finished work' });
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 60_000).toISOString();
    const earlier = new Date(Date.now() - 60_000).toISOString();
    const insert = store.db.prepare(`INSERT INTO team_member_runs
      (id, workspace_id, project_id, card_id, actor_id, device_id, mutation_id,
       card_revision, base_commit, card_title, card_brief, state, created_at, expires_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'device', ?, 0, ?, ?, '', ?, ?, ?, ?)`);
    const add = (card: typeof runningCard, state: 'running' | 'reserved' | 'succeeded', expiresAt: string) => {
      const id = randomUUID();
      insert.run(id, workspace.workspaceId, project.id, card.id, member.id, randomUUID(), 'a'.repeat(40),
        card.title, state, now, expiresAt, now);
      return id;
    };
    const runId = add(runningCard, 'running', later);
    add(expiredCard, 'reserved', earlier);
    const finishedId = add(finishedCard, 'succeeded', later);
    await host.close();
    const report = await host.hostedMemberActivity(project.id);
    expect(report).toMatchObject({ ownerMemberId: workspace.members[0]!.id, truncated: false,
      runs: [{ runId, cardId: runningCard.id, actorId: member.id, actorName: 'Colleague',
        state: 'running', updatedAt: now }] });
    expect(report?.runs).toHaveLength(1);
    expect(report?.recent).toEqual([{ runId: finishedId, cardId: finishedCard.id,
      actorId: member.id, actorName: 'Colleague', state: 'succeeded', updatedAt: now, exitCode: null }]);
    await expect(fetch(`${workspace.coordinatorUrl}/v1/instance`,
      { signal: AbortSignal.timeout(1_000) })).rejects.toThrow();
    store.db.prepare("UPDATE team_member_runs SET state = 'succeeded' WHERE id = ?").run(runId);
    expect((await host.hostedMemberActivity(project.id))?.runs).toEqual([]);
    expect((await host.hostedMemberActivity(project.id))?.recent.map((item) => item.runId))
      .toEqual(expect.arrayContaining([runId, finishedId]));
    expect(await host.hostedMemberActivity(project.id)).not.toHaveProperty('pendingTrashRequests');
    const editor = await host.invite(project.id, 'editor');
    const { credential } = acceptTeamMemberInvite(store.db, editor.inviteSecret, 'Editor');
    const target = { workspaceId: workspace.workspaceId, projectId: project.id, expectedMemberId: authenticateTeamMember(store.db, credential).id,
      cardId: expiredCard.id };
    const { revision, archiveStamp } = readTeamTrashEffects(store, credential, project.id, expiredCard.id);
    changeTeamCardTrash(store, credential, { ...target, action: 'propose', reason: 'Twice', expectedRevision: revision,
      expectedArchiveStamp: archiveStamp, mutationId: randomUUID(), confirmed: true });
    const waiting = await host.hostedMemberActivity(project.id);
    expect(waiting).toMatchObject({ pendingTrashRequests: true });
    expect(waiting).not.toHaveProperty('pendingArchiveRequests');
    const saved = await connections.get(workspace.workspaceId);
    await connections.save({ ...saved!, memberId: member.id });
    await expect(host.hostedMemberActivity(project.id)).rejects.toThrow('owner credential');
    await connections.save(saved!);
    store.db.prepare('UPDATE team_members SET revoked_at = ? WHERE id = ?').run(now, saved!.memberId);
    await expect(host.hostedMemberActivity(project.id)).rejects.toThrow();
  } finally {
    await host.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
