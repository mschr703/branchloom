import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient, checkedBoard } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamCapabilityGrant, setTeamCardTitle, setTeamProjectAccess } from '../../src/main/team-workspace';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-title-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic title', path: root });
  const card = store.createCard({ projectId: project.id,
    columnId: store.snapshot(project.id).columns[0]!.id, title: 'Initial title' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const admin = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'admin').secret, 'Admin');
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  return { root, store, project, card, owner, admin, editor };
}

it('revisions the canonical title and prevents a granted editor from bypassing admin acceptance', () => {
  const f = fixture();
  try {
    const first = { credential: f.owner.credential, projectId: f.project.id, cardId: f.card.id,
      title: '  Shared title  ', expectedRevision: 0, mutationId: randomUUID() };
    expect(setTeamCardTitle(f.store, first)).toEqual({ cardId: f.card.id, title: 'Shared title', revision: 1, repeated: false });
    expect(setTeamCardTitle(f.store, first)).toMatchObject({ revision: 1, repeated: true });
    expect(f.store.card(f.card.id).title).toBe('Shared title');
    expect(() => setTeamCardTitle(f.store, { ...first, title: 'Other title' })).toThrow('Mutation ID');
    expect(() => setTeamCardTitle(f.store, { ...first, mutationId: randomUUID() })).toThrow('Card changed');
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.editor.member.id, 'manage_task', true);
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.editor.member.id, 'accept_plan', true);
    expect(() => setTeamCardTitle(f.store, { ...first, credential: f.editor.credential, expectedRevision: 1,
      mutationId: randomUUID() })).toThrow('Only a project owner or admin');
    expect(setTeamCardTitle(f.store, { ...first, credential: f.admin.credential, title: 'Admin title',
      expectedRevision: 1, mutationId: randomUUID() })).toMatchObject({ revision: 2, repeated: false });
    setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.admin.member.id, 'none');
    expect(() => setTeamCardTitle(f.store, { ...first, credential: f.admin.credential, expectedRevision: 2,
      mutationId: randomUUID() })).toThrow('not permitted');
    revokeTeamMember(f.store.db, f.owner.credential, f.editor.member.id);
    expect(() => setTeamCardTitle(f.store, { ...first, credential: f.editor.credential, expectedRevision: 2,
      mutationId: randomUUID() })).toThrow('credential is unavailable');
  } finally { f.store.close(); }
});

it('rejects sensitive titles and active runs before changing the canonical card', () => {
  const f = fixture();
  try {
    const command = { credential: f.owner.credential, projectId: f.project.id, cardId: f.card.id,
      title: 'Safe title', expectedRevision: 0, mutationId: randomUUID() };
    expect(() => setTeamCardTitle(f.store, { ...command, title: `sk-${'a'.repeat(24)}` }))
      .toThrow('sensitive content');
    expect(() => setTeamCardTitle(f.store, { ...command, title: ' ' })).toThrow('Invalid');
    f.store.saveProjectQueue({ projectId: f.project.id, state: 'running', templateWorkflowId: null,
      activeWorkflowId: null, pauseReason: null });
    expect(() => setTeamCardTitle(f.store, command)).toThrow('Team card is active');
    expect(f.store.card(f.card.id).title).toBe('Initial title');
  } finally { f.store.close(); }
});

it('keeps the title and mutation receipt through a database restart', () => {
  const f = fixture();
  const command = { credential: f.owner.credential, projectId: f.project.id, cardId: f.card.id,
    title: 'Persistent title', expectedRevision: 0, mutationId: randomUUID() };
  try { expect(setTeamCardTitle(f.store, command).repeated).toBe(false); }
  finally { f.store.close(); }
  const reopened = new StudioStore(join(f.root, 'studio.sqlite'));
  try {
    expect(reopened.card(f.card.id).title).toBe('Persistent title');
    expect(setTeamCardTitle(reopened, command)).toMatchObject({ title: 'Persistent title', revision: 1, repeated: true });
  } finally { reopened.close(); }
});

it('returns a current title to two board readers and exposes revision conflicts over HTTP', async () => {
  const f = fixture();
  const coordinator = new TeamCoordinatorHttp(f.store);
  try {
    const base = await coordinator.start();
    const url = `${base}/v1/projects/${f.project.id}/cards/${f.card.id}/title`;
    const board = (credential: string) => fetch(`${base}/v1/projects/${f.project.id}/board`,
      { headers: { Authorization: `Bearer ${credential}` } });
    const write = (credential: string, expectedRevision: number, title: string) => fetch(url, { method: 'POST',
      headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, expectedRevision, mutationId: randomUUID() }) });
    expect((await write(f.editor.credential, 0, 'Editor attempt')).status).toBe(403);
    expect((await write(f.owner.credential, 0, 'New title')).status).toBe(200);
    expect((await write(f.admin.credential, 0, 'Stale title')).status).toBe(409);
    const remote = new TeamRemoteClient({
      get: async () => ({ coordinatorUrl: 'https://team.example.test', credential: f.admin.credential,
        memberId: f.admin.member.id }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore,
    ((target: string | URL | Request, init?: RequestInit) =>
      fetch(String(target).replace('https://team.example.test', base), init)) as typeof fetch);
    const draft = { workspaceId: f.owner.workspaceId, projectId: f.project.id,
      cardId: f.card.id, title: 'Remote title', expectedRevision: 1, mutationId: randomUUID() };
    await expect(remote.setCardTitle({ ...draft, expectedMemberId: f.owner.owner.id })).rejects.toMatchObject({ status: 403 });
    expect(f.store.card(f.card.id).title).toBe('New title');
    expect(await remote.setCardTitle({ ...draft, expectedMemberId: f.admin.member.id }))
      .toMatchObject({ title: 'Remote title', revision: 2, repeated: false });
    expect(checkedBoard(await (await board(f.admin.credential)).json()).cards[0])
      .toMatchObject({ id: f.card.id, title: 'Remote title', revision: 2 });
    expect(checkedBoard(await (await board(f.editor.credential)).json()).cards[0])
      .toMatchObject({ id: f.card.id, title: 'Remote title', revision: 2 });
    f.store.saveProjectQueue({ projectId: f.project.id, state: 'running', templateWorkflowId: null,
      activeWorkflowId: null, pauseReason: null });
    expect((await write(f.owner.credential, 2, 'Blocked title')).status).toBe(423);
    await expect(remote.setCardTitle({ workspaceId: f.owner.workspaceId, projectId: f.project.id,
      cardId: f.card.id, title: 'Blocked title', expectedRevision: 2, mutationId: randomUUID() }))
      .rejects.toThrow('Titel änderst');
    expect(f.store.card(f.card.id).title).toBe('Remote title');
  } finally { await coordinator.close(); f.store.close(); }
});
