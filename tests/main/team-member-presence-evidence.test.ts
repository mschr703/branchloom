import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { applyTeamCardDraftUpdate } from '../../src/main/team-card-draft';
import { acceptTeamMemberInvite, addTeamProject, changeTeamMemberColor, createTeamMemberInvite,
  createTeamCard, createTeamWorkspace, listTeamProjectMembers, memberColor, revokeTeamMember,
  setTeamCardPriority } from '../../src/main/team-workspace';

it('keeps color per project with owner/self rights, revision conflicts, retry and restart', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-color-'));
  const file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  try {
    const first = store.createProject({ name: 'First', path: root });
    const secondPath = join(root, 'second'); mkdirSync(secondPath);
    const second = store.createProject({ name: 'Second', path: secondPath });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: first.id, ownerName: 'Owner' });
    addTeamProject(store.db, owner.credential, second.id);
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const viewer = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
    const defaultColor = memberColor(editor.member.id, null);
    const selected = defaultColor === 'blue' ? 'green' : 'blue';
    const input = { credential: editor.credential, projectId: first.id, memberId: editor.member.id,
      colorKey: selected as 'blue' | 'green', expectedRevision: 0, mutationId: randomUUID() };
    expect(() => changeTeamMemberColor(store.db, { ...input, credential: viewer.credential })).toThrow('not permitted');
    expect(changeTeamMemberColor(store.db, input)).toMatchObject({ colorKey: selected, revision: 1, repeated: false });
    expect(changeTeamMemberColor(store.db, input)).toMatchObject({ revision: 1, repeated: true });
    expect(() => changeTeamMemberColor(store.db, { ...input, mutationId: randomUUID(), colorKey: 'amber' }))
      .toThrow('color changed');
    expect(listTeamProjectMembers(store.db, owner.credential, first.id).find((item) => item.id === editor.member.id))
      .toMatchObject({ colorKey: selected, colorRevision: 1 });
    expect(listTeamProjectMembers(store.db, owner.credential, second.id).find((item) => item.id === editor.member.id))
      .toMatchObject({ colorKey: defaultColor, colorRevision: 0 });
    store.close(); store = new StudioStore(file);
    expect(changeTeamMemberColor(store.db, input)).toMatchObject({ revision: 1, repeated: true });
    expect(listTeamProjectMembers(store.db, owner.credential, first.id).find((item) => item.id === editor.member.id)?.colorKey)
      .toBe(selected);
    revokeTeamMember(store.db, owner.credential, editor.member.id);
    expect(() => changeTeamMemberColor(store.db, { ...input, credential: owner.credential,
      expectedRevision: 1, mutationId: randomUUID(), colorKey: 'amber' })).toThrow('unavailable');
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('reports only persisted card commands and changed drafts as last member card edits', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-change-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Team project', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Card' });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const roster = () => listTeamProjectMembers(store.db, owner.credential, project.id);
    expect(roster().find((item) => item.id === editor.member.id)?.lastCardChangeAt).toBeNull();
    const doc = new Y.Doc(); doc.getText('body').insert(0, 'Actual draft edit');
    const update = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
    applyTeamCardDraftUpdate(store.db, { credential: editor.credential, projectId: project.id,
      cardId: card.id, mutationId: randomUUID(), update });
    const firstAt = roster().find((item) => item.id === editor.member.id)?.lastCardChangeAt;
    expect(firstAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    applyTeamCardDraftUpdate(store.db, { credential: editor.credential, projectId: project.id,
      cardId: card.id, mutationId: randomUUID(), update });
    expect(roster().find((item) => item.id === editor.member.id)?.lastCardChangeAt).toBe(firstAt);
    expect(roster().find((item) => item.id === owner.owner.id)?.lastCardChangeAt).toBeNull();
    const revision = (store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
      .get(card.id) as { revision: number }).revision;
    setTeamCardPriority(store, { credential: owner.credential, projectId: project.id, cardId: card.id,
      priority: 'high', expectedRevision: revision, mutationId: randomUUID() });
    const ownerChangeAt = roster().find((item) => item.id === owner.owner.id)?.lastCardChangeAt;
    expect(ownerChangeAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    const unchangedRevision = (store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
      .get(card.id) as { revision: number }).revision;
    const noOpId = randomUUID();
    setTeamCardPriority(store, { credential: owner.credential, projectId: project.id, cardId: card.id,
      priority: 'high', expectedRevision: unchangedRevision, mutationId: noOpId });
    store.db.prepare('UPDATE team_card_commands SET created_at = ? WHERE mutation_id = ?')
      .run('2099-01-01T00:00:00.000Z', noOpId);
    expect(roster().find((item) => item.id === owner.owner.id)?.lastCardChangeAt).toBe(ownerChangeAt);
    doc.destroy();
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('counts a new canonical team card as the actor’s last change without inventing a second change on retry', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-created-card-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Team project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
    const input = { credential: owner.credential, projectId: project.id,
      columnId: store.snapshot(project.id).columns[0]!.id, title: 'Real team card', mutationId: randomUUID() };
    const lastChange = () => listTeamProjectMembers(store.db, owner.credential, project.id)
      .find((item) => item.id === owner.owner.id)?.lastCardChangeAt;
    expect(lastChange()).toBeNull();
    const created = createTeamCard(store, input);
    expect(created.repeated).toBe(false);
    const changedAt = lastChange();
    expect(changedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(createTeamCard(store, input)).toMatchObject({ cardId: created.cardId, repeated: true });
    expect(lastChange()).toBe(changedAt);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('serves project-scoped color and edit evidence through authenticated coordinator routes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-route-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const coordinator = new TeamCoordinatorHttp(store);
  try {
    const project = store.createProject({ name: 'Team project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const base = await coordinator.start();
    const target = `${base}/v1/projects/${project.id}/members/${editor.member.id}/color`;
    const initial = memberColor(editor.member.id, null);
    const colorKey = initial === 'blue' ? 'green' : 'blue';
    const mutationId = randomUUID();
    const post = (credential: string, expectedRevision: number, id = mutationId) => fetch(target, {
      method: 'POST', headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ colorKey, expectedRevision, mutationId: id }),
    });
    expect((await post('', 0)).status).toBe(401);
    const first = await post(editor.credential, 0);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ colorKey, revision: 1, repeated: false });
    expect(await (await post(editor.credential, 0)).json()).toMatchObject({ repeated: true, revision: 1 });
    expect((await post(editor.credential, 0, randomUUID())).status).toBe(409);
    const roster = await fetch(`${base}/v1/projects/${project.id}/members`, {
      headers: { Authorization: `Bearer ${owner.credential}` },
    });
    expect(roster.status).toBe(200);
    expect((await roster.json() as { members: Array<{ id: string; colorKey: string; colorRevision: number }> }).members
      .find((item) => item.id === editor.member.id)).toMatchObject({ colorKey, colorRevision: 1 });
  } finally { await coordinator.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
