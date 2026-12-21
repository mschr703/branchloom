import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { StudioStore } from '../../src/main/store';
import { acceptTeamMemberInvite, addTeamProject, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamProjectAccess } from '../../src/main/team-workspace';

it('shows only fresh authenticated viewing locations from the same authorized project', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-presence-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  let now = Date.parse('2026-11-28T10:00:00.000Z');
  const coordinator = new TeamCoordinatorHttp(store, undefined, () => now);
  try {
    const project = store.createProject({ name: 'Shared', path: root });
    const card = store.createCard({ projectId: project.id,
      columnId: store.snapshot(project.id).columns[0]!.id, title: 'Visible task' });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
    const guest = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Colleague');
    const base = await coordinator.start();
    const endpoint = (id = project.id) => `${base}/v1/projects/${id}/presence`;
    const ownerClient = randomUUID();
    const guestClient = randomUUID();
    // Keep requests independent of other test servers reusing a loopback port on busy CI workers.
    // The test covers presence and expiry, not keep-alive socket reuse.
    const publish = (credential: string, view: string | null, id = project.id,
      clientId = credential === owner.credential ? ownerClient : guestClient,
      cardId?: string) => fetch(endpoint(id), {
      method: 'POST', headers: { Connection: 'close', Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ view, clientId, ...(cardId ? { cardId } : {}) }),
    });
    const read = (credential: string, id = project.id) => fetch(endpoint(id),
      { headers: { Connection: 'close', Authorization: `Bearer ${credential}` } });

    expect((await publish(owner.credential, 'board')).status).toBe(200);
    expect((await publish(guest.credential, 'workflows')).status).toBe(200);
    const visible = (await (await read(guest.credential)).json() as { members: Array<{ memberId: string; view: string }> }).members;
    expect(visible).toEqual(expect.arrayContaining([
      expect.objectContaining({ memberId: owner.owner.id, view: 'board' }),
      expect.objectContaining({ memberId: guest.member.id, view: 'workflows' }),
    ]));
    expect(visible).toHaveLength(2);
    expect((await publish(owner.credential, 'board', project.id, ownerClient, card.id)).status).toBe(200);
    expect((await (await read(guest.credential)).json() as { members: Array<{ memberId: string; cardId?: string }> })
      .members.find((member) => member.memberId === owner.owner.id)?.cardId).toBe(card.id);
    expect((await publish(owner.credential, 'workflows', project.id, ownerClient, card.id)).status).toBe(400);
    expect((await publish(owner.credential, 'board', project.id, ownerClient, randomUUID())).status).toBe(400);
    expect((await publish(guest.credential, 'editing')).status).toBe(400);
    expect((await read('invalid')).status).toBe(401);

    const secondOwnerClient = randomUUID();
    now += 1;
    expect((await publish(owner.credential, 'workflows', project.id, secondOwnerClient)).status).toBe(200);
    expect((await (await read(guest.credential)).json() as { members: Array<{ memberId: string; view: string }> }).members
      .find((member) => member.memberId === owner.owner.id)?.view).toBe('workflows');
    expect((await publish(owner.credential, null, project.id, secondOwnerClient)).status).toBe(200);
    expect((await (await read(guest.credential)).json() as { members: Array<{ memberId: string; view: string }> }).members
      .find((member) => member.memberId === owner.owner.id)?.view).toBe('board');

    const otherPath = join(root, 'private'); mkdirSync(otherPath);
    const other = store.createProject({ name: 'Private', path: otherPath });
    addTeamProject(store.db, owner.credential, other.id);
    setTeamProjectAccess(store.db, owner.credential, other.id, guest.member.id, 'none');
    expect((await publish(guest.credential, 'board', other.id)).status).toBe(403);
    expect((await publish(owner.credential, 'board', other.id, ownerClient, card.id)).status).toBe(400);
    expect((await read(guest.credential, other.id)).status).toBe(403);
    expect((await publish(owner.credential, 'memory', other.id)).status).toBe(200);
    expect((await (await read(owner.credential, other.id)).json() as { members: unknown[] }).members).toHaveLength(1);
    expect((await (await read(owner.credential)).json() as { members: unknown[] }).members).toHaveLength(2);

    store.setCardArchived({ id: card.id, archived: true });
    expect((await (await read(guest.credential)).json() as { members: Array<{ memberId: string; cardId?: string }> })
      .members.find((member) => member.memberId === owner.owner.id)?.cardId).toBeUndefined();

    now += 16_000;
    expect((await (await read(owner.credential)).json() as { members: unknown[] }).members).toEqual([]);
    expect((await publish(owner.credential, 'team')).status).toBe(200);
    expect((await publish(owner.credential, null)).status).toBe(200);
    expect((await (await read(guest.credential)).json() as { members: unknown[] }).members).toEqual([]);

    expect((await publish(guest.credential, 'board')).status).toBe(200);
    revokeTeamMember(store.db, owner.credential, guest.member.id);
    expect((await read(guest.credential)).status).toBe(401);
    expect((await (await read(owner.credential)).json() as { members: unknown[] }).members).toEqual([]);
    expect((await read(owner.credential, randomUUID())).status).toBe(403);
  } finally {
    await coordinator.close(); store.close(); rmSync(root, { recursive: true, force: true });
  }
});
