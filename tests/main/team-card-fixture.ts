import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import type { TeamArchiveChange, TeamArchiveReview } from '../../src/shared/team-card-archive';

/** One shared card with an owner, an admin, a normal member and a reader on a real local coordinator. */
export async function teamCardFixture(startAgent?: (cardId: string, agentId: string) => { id: string }) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-archive-'));
  let file = join(root, 'team.sqlite');
  let store = new StudioStore(file);
  let service = new TeamCoordinatorHttp(store, startAgent);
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
  return { root, get store() { return store; }, projectId, create, card, change, scope, client, raw, address: () => coordinatorUrl, owner, admin, editor, viewer, proposal, decide,
    /** `next` starts the coordinator with another database, as after a restore. */
    async restart(next = file) {
      await service.close();
      store.close();
      store = new StudioStore(file = next);
      service = new TeamCoordinatorHttp(store, startAgent);
      coordinatorUrl = await service.start();
    } };
}
