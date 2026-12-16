import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember } from '../../src/main/team-workspace';

it('keeps topic mutes personal, persisted and scoped to current project access', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-topic-mutes-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const otherPath = join(root, 'other'); mkdirSync(otherPath);
  const other = store.createProject({ name: 'Other project', path: otherPath });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
    title: 'Review', description: '' });
  const foreign = store.createCard({ projectId: other.id, columnId: store.snapshot(other.id).columns[0]!.id,
    title: 'Other', description: '' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id,
    ownerName: 'Owner' });
  const viewer = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
  const host = new TeamCoordinatorHttp(store);
  try {
    const base = await host.start();
    const client = (credential: string, memberId: string) => new TeamRemoteClient({
      get: async () => ({ coordinatorUrl: base, credential, memberId }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, fetch);
    const admin = client(owner.credential, owner.owner.id);
    const reader = client(viewer.credential, viewer.member.id);
    const scope = { workspaceId: owner.workspaceId, projectId: project.id, expectedMemberId: viewer.member.id };
    expect(await reader.listTeamTopicMutes(scope)).toEqual([]);
    expect(await reader.setTeamTopicMute({ ...scope, topicCardId: null, muted: true }))
      .toEqual({ topicCardId: null, muted: true });
    await reader.setTeamTopicMute({ ...scope, topicCardId: card.id, muted: true });
    await reader.setTeamTopicMute({ ...scope, topicCardId: card.id, muted: true });
    expect(new Set(await reader.listTeamTopicMutes(scope))).toEqual(new Set([null, card.id]));
    expect(await admin.listTeamTopicMutes({ ...scope, expectedMemberId: owner.owner.id })).toEqual([]);
    await expect(reader.setTeamTopicMute({ ...scope, topicCardId: foreign.id, muted: true }))
      .rejects.toThrow('HTTP 400');
    await reader.setTeamTopicMute({ ...scope, topicCardId: null, muted: false });
    expect(await reader.listTeamTopicMutes(scope)).toEqual([card.id]);
    store.db.prepare('DELETE FROM cards WHERE id = ?').run(card.id);
    expect(await reader.listTeamTopicMutes(scope)).toEqual([]);
    await expect(reader.setTeamTopicMute({ ...scope, topicCardId: randomUUID(), muted: true }))
      .rejects.toThrow('HTTP 400');
    revokeTeamMember(store.db, owner.credential, viewer.member.id);
    await expect(reader.listTeamTopicMutes(scope)).rejects.toThrow('revoked');
    await expect(reader.setTeamTopicMute({ ...scope, topicCardId: null, muted: true })).rejects.toThrow('revoked');
  } finally { await host.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
