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
  revokeTeamMember, setTeamCardPriority } from '../../src/main/team-workspace';

it('loads the exact 201st card within the board cap, without disclosing foreign or archived cards', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-focused-board-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const server = new TeamCoordinatorHttp(store);
  try {
    const project = store.createProject({ name: 'Large synthetic project', path: root });
    const column = store.snapshot(project.id).columns[0]!;
    for (let index = 0; index < 200; index++) store.createCard({ projectId: project.id,
      columnId: column.id, title: `Task ${index + 1}` });
    const target = store.createCard({ projectId: project.id, columnId: column.id, title: 'The exact target' });
    const otherPath = join(root, 'other'); mkdirSync(otherPath);
    const foreign = store.createProject({ name: 'Other project', path: otherPath });
    const foreignCard = store.createCard({ projectId: foreign.id,
      columnId: store.snapshot(foreign.id).columns[0]!.id, title: 'Foreign private title' });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
    const member = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Member');
    setTeamCardPriority(store, { credential: owner.credential, projectId: project.id, cardId: target.id,
      priority: 'high', expectedRevision: 0, mutationId: randomUUID() });
    const base = await server.start();
    const url = `${base}/v1/projects/${project.id}/board`;
    const headers = { Authorization: `Bearer ${member.credential}` };
    const ordinary = await (await fetch(url, { headers })).json() as { cards: Array<{ id: string }>; truncated: boolean };
    expect(ordinary.cards).toHaveLength(200);
    expect(ordinary.truncated).toBe(true);
    expect(ordinary.cards.some((card) => card.id === target.id)).toBe(false);
    const remote = new TeamRemoteClient({
      get: async () => ({ coordinatorUrl: 'https://team.example.test', credential: member.credential,
        memberId: member.member.id }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore,
    ((input: string | URL | Request, init?: RequestInit) =>
      fetch(String(input).replace('https://team.example.test', base), init)) as typeof fetch);
    const focused = await remote.board({ workspaceId: owner.workspaceId, projectId: project.id, focusCardId: target.id });
    expect(focused.cards).toHaveLength(200);
    expect(focused.truncated).toBe(true);
    expect(focused.cards.find((card) => card.id === target.id)).toMatchObject({ title: 'The exact target',
      priority: 'high', revision: 1 });
    expect(focused.cards[0]?.id).toBe(ordinary.cards[0]?.id);
    expect((await (await fetch(`${url}?focusCardId=${foreignCard.id}`, { headers })).json() as
      { cards: Array<{ title: string }> }).cards.map((card) => card.title)).not.toContain('Foreign private title');
    store.setCardArchived({ id: target.id, archived: true });
    const archived = await remote.board({ workspaceId: owner.workspaceId, projectId: project.id, focusCardId: target.id });
    expect(archived.cards.some((card) => card.id === target.id)).toBe(false);
    expect((await fetch(`${url}?focusCardId=not-a-uuid`, { headers })).status).toBe(400);
    revokeTeamMember(store.db, owner.credential, member.member.id);
    expect((await fetch(`${url}?focusCardId=${target.id}`, { headers })).status).toBe(401);
  } finally { await server.close(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); }
});
