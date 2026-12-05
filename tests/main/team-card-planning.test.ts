import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { checkedBoard } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamCapabilityGrant, setTeamCardPlanning, setTeamProjectAccess } from '../../src/main/team-workspace';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-planning-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic planning', path: root });
  const card = store.createCard({ projectId: project.id,
    columnId: store.snapshot(project.id).columns[0]!.id, title: 'Synthetic task' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const admin = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'admin').secret, 'Admin');
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  return { root, store, project, card, owner, admin, editor };
}

it('keeps canonical planning revisioned; only owners and admins can apply it directly', () => {
  const f = fixture();
  try {
    const command = { credential: f.owner.credential, projectId: f.project.id, cardId: f.card.id,
      planningArea: '  Access  ', nextStep: '  Agree on roles  ', expectedRevision: 0, mutationId: randomUUID() };
    expect(setTeamCardPlanning(f.store, command)).toMatchObject({ planningArea: 'Access', nextStep: 'Agree on roles', revision: 1, repeated: false });
    expect(setTeamCardPlanning(f.store, command)).toMatchObject({ revision: 1, repeated: true });
    expect(f.store.card(f.card.id)).toMatchObject({ planningArea: 'Access', nextStep: 'Agree on roles' });
    expect(() => setTeamCardPlanning(f.store, { ...command, mutationId: randomUUID() })).toThrow('Card changed');
    expect(() => setTeamCardPlanning(f.store, { ...command, expectedRevision: 1 })).toThrow('Mutation ID');
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.editor.member.id, 'manage_task', true);
    expect(() => setTeamCardPlanning(f.store, { ...command, credential: f.editor.credential, expectedRevision: 1,
      mutationId: randomUUID() })).toThrow('Only a project owner or admin');
    expect(setTeamCardPlanning(f.store, { ...command, credential: f.admin.credential, planningArea: 'Review',
      nextStep: null, expectedRevision: 1, mutationId: randomUUID() })).toMatchObject({ revision: 2, nextStep: null });
    setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.admin.member.id, 'none');
    expect(() => setTeamCardPlanning(f.store, { ...command, credential: f.admin.credential, expectedRevision: 2,
      mutationId: randomUUID() })).toThrow('not permitted');
    revokeTeamMember(f.store.db, f.owner.credential, f.editor.member.id);
    expect(() => setTeamCardPlanning(f.store, { ...command, credential: f.editor.credential, expectedRevision: 2,
      mutationId: randomUUID() })).toThrow('credential is unavailable');
    mkdirSync(join(f.root, 'foreign'));
    const foreign = f.store.createProject({ name: 'Foreign', path: join(f.root, 'foreign') });
    const foreignCard = f.store.createCard({ projectId: foreign.id,
      columnId: f.store.snapshot(foreign.id).columns[0]!.id, title: 'Foreign task' });
    expect(() => setTeamCardPlanning(f.store, { ...command, cardId: foreignCard.id,
      expectedRevision: 0, mutationId: randomUUID() })).toThrow('unavailable');
    f.store.updateCard({ id: f.card.id, nextStep: 'Host changed the plan' });
    expect(() => setTeamCardPlanning(f.store, { ...command, expectedRevision: 2,
      mutationId: randomUUID() })).toThrow('Card changed');
  } finally { f.store.close(); }
});

it('shares bounded planning fields without exposing sensitive text and enforces HTTP rights', async () => {
  const f = fixture();
  const coordinator = new TeamCoordinatorHttp(f.store);
  try {
    const base = await coordinator.start();
    const board = (credential: string) => fetch(`${base}/v1/projects/${f.project.id}/board`,
      { headers: { Authorization: `Bearer ${credential}` } });
    const write = (credential: string, expectedRevision: number, mutationId = randomUUID()) =>
      fetch(`${base}/v1/projects/${f.project.id}/cards/${f.card.id}/planning`, { method: 'POST',
        headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ planningArea: 'Access', nextStep: 'Check the review', expectedRevision, mutationId }) });
    expect((await write(f.editor.credential, 0)).status).toBe(403);
    expect((await write(f.owner.credential, 0)).status).toBe(200);
    expect((await write(f.admin.credential, 0)).status).toBe(409);
    expect(checkedBoard(await (await board(f.editor.credential)).json()).cards[0]).toMatchObject({
      planningArea: 'Access', nextStep: 'Check the review', revision: 1 });
    f.store.updateCard({ id: f.card.id, nextStep: `Token sk-${'a'.repeat(24)}` });
    const response = await (await board(f.editor.credential)).json();
    expect(JSON.stringify(response)).not.toContain('sk-');
    expect(checkedBoard(response).cards[0]).toMatchObject({ nextStep: '[Sensitive planning text hidden]' });
    expect(() => checkedBoard({ ...response, cards: [{ ...response.cards[0], nextStep: 'x'.repeat(241) }] }))
      .toThrow('invalid team board');
    expect(() => checkedBoard({ ...response, cards: [{ ...response.cards[0], planningArea: undefined }] }))
      .toThrow('invalid team board');
  } finally { await coordinator.close(); f.store.close(); }
});
