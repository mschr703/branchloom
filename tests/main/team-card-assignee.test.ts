import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamLocalService } from '../../src/main/team-local-service';
import { checkedBoard } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, assignTeamCard, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); });

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-assignee-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite');
  const store = new StudioStore(file);
  const project = store.createProject({ name: 'Synthetic assignment', path: root });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Synthetic task' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const member = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Colleague');
  const viewer = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
  return { root, file, store, project, card, owner, member, viewer };
}

it('stores a real member ID, serializes revisions and preserves historical assignment after revocation', () => {
  const f = fixture();
  const mutationId = randomUUID();
  try {
    expect(f.store.card(f.card.id).assigneeMemberId).toBeNull();
    const input = { credential: f.owner.credential, projectId: f.project.id, cardId: f.card.id,
      assigneeMemberId: f.member.member.id, expectedRevision: 0, mutationId };
    expect(assignTeamCard(f.store, input)).toMatchObject({ assigneeMemberId: f.member.member.id, revision: 1, repeated: false });
    expect(assignTeamCard(f.store, input)).toMatchObject({ revision: 1, repeated: true });
    expect(() => assignTeamCard(f.store, { ...input, expectedRevision: 1 })).toThrow('Mutation ID');
    expect(() => assignTeamCard(f.store, { ...input, assigneeMemberId: f.viewer.member.id })).toThrow('Mutation ID');
    expect(() => assignTeamCard(f.store, { ...input, mutationId: randomUUID() })).toThrow('Card changed');
    expect(() => assignTeamCard(f.store, { ...input, credential: f.viewer.credential, expectedRevision: 1,
      mutationId: randomUUID() })).toThrow('not permitted');
    setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.viewer.member.id, 'none');
    expect(() => assignTeamCard(f.store, { ...input, assigneeMemberId: f.viewer.member.id,
      expectedRevision: 1, mutationId: randomUUID() })).toThrow('Assignee is unavailable');
    revokeTeamMember(f.store.db, f.owner.credential, f.member.member.id);
    expect(f.store.card(f.card.id).assigneeMemberId).toBe(f.member.member.id);
    expect(() => assignTeamCard(f.store, { ...input, expectedRevision: 1,
      mutationId: randomUUID() })).toThrow('Assignee is unavailable');
  } finally { f.store.close(); }
  const reopened = new StudioStore(f.file);
  try {
    expect(reopened.card(f.card.id).assigneeMemberId).toBe(f.member.member.id);
    expect(assignTeamCard(reopened, { credential: f.owner.credential, projectId: f.project.id,
      cardId: f.card.id, assigneeMemberId: null, expectedRevision: 1, mutationId: randomUUID() }))
      .toMatchObject({ assigneeMemberId: null, revision: 2 });
    expect(reopened.card(f.card.id).assigneeMemberId).toBeNull();
    const session = reopened.createSession({ cardId: f.card.id, agentId: reopened.agents()[0]!.id });
    expect(() => assignTeamCard(reopened, { credential: f.owner.credential, projectId: f.project.id,
      cardId: f.card.id, assigneeMemberId: f.owner.owner.id, expectedRevision: 2,
      mutationId: randomUUID() })).toThrow('active agent run');
    reopened.finishSession(session.id, 'exited', 0);
    const archived = reopened.createCard({ projectId: f.project.id,
      columnId: reopened.snapshot(f.project.id).columns[0]!.id, title: 'Archive me' });
    reopened.setCardArchived({ id: archived.id, archived: true });
    expect(() => assignTeamCard(reopened, { credential: f.owner.credential, projectId: f.project.id,
      cardId: archived.id, assigneeMemberId: f.owner.owner.id, expectedRevision: 0,
      mutationId: randomUUID() })).toThrow('unavailable');
  } finally { reopened.close(); }
});

it('exposes the same assignee through the authenticated shared board and rejects an unauthorized HTTP write', async () => {
  const f = fixture();
  const coordinator = new TeamCoordinatorHttp(f.store);
  try {
    const base = await coordinator.start();
    const board = async (credential: string) => fetch(`${base}/v1/projects/${f.project.id}/board`,
      { headers: { Authorization: `Bearer ${credential}` } });
    const assign = (credential: string, assigneeMemberId: string | null, expectedRevision: number, mutationId: string) =>
      fetch(`${base}/v1/projects/${f.project.id}/cards/${f.card.id}/assignee`, { method: 'POST',
        headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ assigneeMemberId, expectedRevision, mutationId }) });
    expect((await (await board(f.member.credential)).json() as { cards: Array<{ assigneeMemberId: string | null }> }).cards[0]!.assigneeMemberId).toBeNull();
    const mutation = randomUUID();
    expect((await assign(f.viewer.credential, f.member.member.id, 0, randomUUID())).status).toBe(403);
    const saved = await assign(f.owner.credential, f.member.member.id, 0, mutation);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ assigneeMemberId: f.member.member.id, revision: 1, repeated: false });
    expect((await assign(f.owner.credential, f.member.member.id, 0, mutation)).status).toBe(200);
    expect((await assign(f.owner.credential, null, 0, mutation)).status).toBe(409);
    expect((await assign(f.owner.credential, null, 0, randomUUID())).status).toBe(409);
    const sharedBoard = checkedBoard(await (await board(f.member.credential)).json());
    expect(sharedBoard.cards[0]!.assigneeMemberId).toBe(f.member.member.id);
    expect(() => checkedBoard({ ...sharedBoard, cards: [{ ...sharedBoard.cards[0], assigneeMemberId: undefined }] }))
      .toThrow('invalid team board');
    expect(() => checkedBoard({ ...sharedBoard, cards: [{ ...sharedBoard.cards[0], assigneeMemberId: randomUUID() + '-invalid' }] }))
      .toThrow('invalid team board');
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'manage_task', true);
    const cleared = await assign(f.member.credential, null, 1, randomUUID());
    expect(cleared.status).toBe(200);
    expect((await (await board(f.owner.credential)).json() as { cards: Array<{ assigneeMemberId: string | null }> }).cards[0]!.assigneeMemberId).toBeNull();
  } finally { await coordinator.close(); f.store.close(); }
});

it('adds the nullable assignee field when opening a pre-assignment database', () => {
  const f = fixture();
  // A pre-assignment database could not contain any of today's triggers
  // referencing the missing field. Require every removed definition back.
  const assignmentRules = (store: StudioStore) => store.db.prepare(`SELECT name,sql FROM sqlite_schema
    WHERE type='trigger' AND tbl_name='cards' AND instr(lower(sql),'assignee_member_id') > 0
    ORDER BY name`).all() as Array<{ name: string; sql: string }>;
  const expected = assignmentRules(f.store);
  try {
    expect(expected.map(rule => rule.name)).toEqual(expect.arrayContaining([
      'follow_on_assignment', 'archive_state_changed', 'work_area_card',
    ]));
    for (const { name } of expected) {
      expect(name).toMatch(/^[a-zA-Z0-9_]+$/);
      f.store.db.exec('DROP TRIGGER "' + name + '"');
    }
    f.store.db.exec('ALTER TABLE cards DROP COLUMN assignee_member_id');
    expect(assignmentRules(f.store)).toEqual([]);
  } finally { f.store.close(); }
  const reopened = new StudioStore(f.file);
  try {
    expect(reopened.card(f.card.id).assigneeMemberId).toBeNull();
    expect((reopened.db.pragma('table_info(cards)') as Array<{ name: string }>).some((row) => row.name === 'assignee_member_id')).toBe(true);
    expect(assignmentRules(reopened)).toEqual(expected);
    const stamp = () => reopened.db.prepare('SELECT stamp FROM team_card_archive_states WHERE card_id = ?')
      .pluck().get(f.card.id);
    const before = stamp();
    expect(before).toMatch(/^[a-f0-9]{32}$/);
    expect(assignTeamCard(reopened, { credential: f.owner.credential, projectId: f.project.id, cardId: f.card.id,
      expectedRevision: 0, mutationId: randomUUID(), assigneeMemberId: f.member.member.id }).assigneeMemberId).toBe(f.member.member.id);
    expect(stamp()).toMatch(/^[a-f0-9]{32}$/);
    expect(stamp()).not.toBe(before);
  } finally { reopened.close(); }
});

it('lets the local owner read and assign while the coordinator remains stopped', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-host-card-assignee-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const host = new TeamLocalService(store, new TeamConnectionStore(root, secure));
  try {
    const project = store.createProject({ name: 'Synthetic host', path: root });
    const card = store.createCard({ projectId: project.id,
      columnId: store.snapshot(project.id).columns[0]!.id, title: 'Synthetic card' });
    expect(await host.hostedCardAssigneeOptions(project.id, card.id)).toBeNull();
    const workspace = await host.create({ projectId: project.id, workspaceName: 'Synthetic team', ownerName: 'Owner' });
    await host.close();
    const options = await host.hostedCardAssigneeOptions(project.id, card.id);
    expect(options).toMatchObject({ revision: 0, assigneeMemberId: null,
      members: [{ id: workspace.members[0]!.id, displayName: 'Owner' }] });
    expect(await host.assignHostedCard({ projectId: project.id, cardId: card.id,
      assigneeMemberId: workspace.members[0]!.id, expectedRevision: 0, mutationId: randomUUID() }))
      .toMatchObject({ assigneeMemberId: workspace.members[0]!.id, revision: 1 });
    expect((await host.hostedCardAssigneeOptions(project.id, card.id))?.revision).toBe(1);
    await expect(fetch(`${workspace.coordinatorUrl}/v1/instance`,
      { signal: AbortSignal.timeout(1_000) })).rejects.toThrow();
  } finally { await host.close(); store.close(); }
});

it('notifies an open card stream when the local owner changes the assignee', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-host-assignee-stream-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const connections = new TeamConnectionStore(root, secure);
  const host = new TeamLocalService(store, connections);
  const abort = new AbortController();
  try {
    const project = store.createProject({ name: 'Synthetic host', path: root });
    const card = store.createCard({ projectId: project.id,
      columnId: store.snapshot(project.id).columns[0]!.id, title: 'Synthetic card' });
    const workspace = await host.create({ projectId: project.id, workspaceName: 'Synthetic team', ownerName: 'Owner' });
    const connection = await connections.get(workspace.workspaceId);
    if (!connection) throw new Error('Synthetic owner credential was not saved.');
    const response = await fetch(`${workspace.coordinatorUrl}/v1/projects/${project.id}/cards/${card.id}/draft/events`,
      { headers: { Authorization: `Bearer ${connection.credential}` }, signal: abort.signal });
    expect(response.status).toBe(200);
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Synthetic card event stream is unavailable.');
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain('presence');
    const changed = await host.assignHostedCard({ projectId: project.id, cardId: card.id,
      assigneeMemberId: workspace.members[0]!.id, expectedRevision: 0, mutationId: randomUUID() });
    expect(changed.revision).toBe(1);
    const event = await Promise.race([
      reader.read(),
      new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('Card event timed out.')), 3_000)),
    ]);
    expect(new TextDecoder().decode(event.value)).toContain('event: card');
    expect(new TextDecoder().decode(event.value)).toContain('"revision":1');
  } finally { abort.abort(); await host.close(); store.close(); }
});
