import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { PROJECT_LABEL_REFUSED } from '../../src/shared/project-labels';
import type { TeamLabelAction } from '../../src/shared/team-labels';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const close of cleanups.splice(0)) await close(); });

async function team() {
  const root = mkdtempSync(join(tmpdir(), 'team-labels-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  cleanups.push(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const projectId = store.createProject({ name: 'Automatenstadt', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const card = store.createCard({ projectId, columnId, title: 'Preis zeigen', labels: ['Bug', 'Kunde Meier'] });
  const label = (name: string) => store.snapshot(projectId).projectLabels!.find(item => item.name === name)!;
  const share = (name: string, shared = true) => { const { id, color, revision } = label(name);
    return store.saveProjectLabel({ projectId, id, name, color, revision, shared }); };
  const server = new TeamCoordinatorHttp(store);
  cleanups.unshift(() => server.close());
  const owner = createTeamWorkspace(store.db, { projectId, workspaceName: 'Team', ownerName: 'Owner' });
  const coordinatorUrl = await server.start();
  const secure = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (value: string) => Buffer.from(value),
    decryptStringAsync: async (value: Buffer) => ({ result: value.toString(), shouldReEncrypt: false }) };
  const client = async (memberId: string, credential: string, role: 'owner' | 'admin' | 'editor' | 'viewer') => {
    const folder = mkdtempSync(join(tmpdir(), 'team-labels-member-'));
    cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
    const connections = new TeamConnectionStore(folder, secure);
    await connections.save({ workspaceId: owner.workspaceId, memberId, displayName: role, role, coordinatorUrl, credential });
    const remote = new TeamRemoteClient(connections, new TeamJoinAttemptStore(folder, secure));
    const scope = { projectId, workspaceId: owner.workspaceId, expectedMemberId: memberId };
    return { board: () => remote.board(scope), change: (action: TeamLabelAction) => remote.changeLabels({ ...scope, ...action }),
      create: (command: Omit<Parameters<TeamRemoteClient['createCard']>[0], 'workspaceId' | 'projectId'>) => remote.createCard({ ...scope, ...command }) };
  };
  const join_ = async (role: 'admin' | 'editor' | 'viewer', manage = false) => {
    const { member, credential } = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, role).secret, role);
    if (manage) setTeamCapabilityGrant(store.db, owner.credential, projectId, member.id, 'manage_task', true);
    return client(member.id, credential, role);
  };
  return { store, projectId, columnId, card, label, share, join: join_, owner: await client(owner.owner.id, owner.credential, 'owner') };
}
const revision = (board: { cards: { id: string; revision: number }[] }, id: string) => board.cards.find(item => item.id === id)!.revision;

describe('Labels in the team', () => {
  it('shows nothing until the host shares a label, and then only that one', async () => {
    const t = await team(), viewer = await t.join('viewer');
    const before = await viewer.board();
    expect(before).toMatchObject({ supportsLabels: true, labels: [] });
    expect(before.cards[0]).not.toHaveProperty('labels');
    t.share('Bug');
    const after = await viewer.board();
    expect(after.labels).toEqual([{ id: t.label('Bug').id, name: 'Bug', color: 'default', revision: 2, cards: 1, stored: 0 }]);
    expect(after.cards[0]!.labels).toEqual(['Bug']);
    expect(JSON.stringify(after)).not.toContain('Kunde');
    t.share('Bug', false);
    expect((await viewer.board()).labels).toEqual([]);
  });

  it('refuses to share a name with protected text', async () => {
    const t = await team();
    t.store.saveProjectLabel({ projectId: t.projectId, id: null, name: 'password=geheim1234', color: 'red', revision: null });
    expect(() => t.share('password=geheim1234')).toThrow(PROJECT_LABEL_REFUSED.unsafe);
    t.share('Bug');
    const bug = t.label('Bug');
    expect(() => t.store.saveProjectLabel({ projectId: t.projectId, id: bug.id, name: 'password=geheim1234x', color: 'red', revision: bug.revision })).toThrow(PROJECT_LABEL_REFUSED.unsafe);
  });

  it('lets a member with task rights create and assign, and keeps private labels on the card', async () => {
    const t = await team(), editor = await t.join('editor', true), viewer = await t.join('viewer');
    const created = await editor.change({ action: 'save', id: null, name: 'Ton', color: 'lilac', revision: null });
    expect(created.label).toMatchObject({ name: 'Ton', color: 'lilac', cards: 0 });
    expect(t.label('Ton').shared).toBe(true);
    const assign = { action: 'assign' as const, cardId: t.card.id, expectedRevision: revision(await editor.board(), t.card.id), labelIds: [created.label!.id] };
    await expect(viewer.change(assign)).rejects.toThrow();
    await editor.change(assign);
    expect(t.store.card(t.card.id).labels).toEqual(['Bug', 'Kunde Meier', 'Ton']);
    const board = await viewer.board();
    expect(board.cards[0]!.labels).toEqual(['Ton']);
    expect(board.cards[0]!.revision).toBeGreaterThan(assign.expectedRevision);
    await editor.change({ ...assign, expectedRevision: board.cards[0]!.revision, labelIds: [] });
    expect(t.store.card(t.card.id).labels).toEqual(['Bug', 'Kunde Meier']);
  });

  it('never overwrites a newer card and repeats an assignment without harm', async () => {
    const t = await team(), editor = await t.join('editor', true);
    t.share('Bug');
    const ton = (await t.owner.change({ action: 'save', id: null, name: 'Ton', color: 'lilac', revision: null })).label!;
    const expectedRevision = revision(await editor.board(), t.card.id), ids = [t.label('Bug').id, ton.id];
    await t.owner.change({ action: 'assign', cardId: t.card.id, expectedRevision, labelIds: [] });
    await expect(editor.change({ action: 'assign', cardId: t.card.id, expectedRevision, labelIds: ids })).rejects.toThrow(PROJECT_LABEL_REFUSED.changed);
    expect(t.store.card(t.card.id).labels).toEqual(['Kunde Meier']);
    // The answer got lost, the same choice arrives again.
    await expect(t.owner.change({ action: 'assign', cardId: t.card.id, expectedRevision, labelIds: [] })).resolves.toHaveProperty('revision');
  });

  it('leaves renaming and deleting to owner and admin, with revision and confirmed count', async () => {
    const t = await team(), editor = await t.join('editor', true), admin = await t.join('admin', true);
    const bug = t.share('Bug');
    const rename = { action: 'save' as const, id: bug.id, name: 'Fehler', color: 'red' as const, revision: bug.revision };
    await expect(editor.change(rename)).rejects.toThrow();
    await admin.change(rename);
    expect(t.store.card(t.card.id).labels).toEqual(['Fehler', 'Kunde Meier']);
    expect(t.label('Fehler').shared).toBe(true);
    await expect(admin.change(rename)).rejects.toThrow(PROJECT_LABEL_REFUSED.changed);
    const now = (await admin.board()).labels![0]!;
    await expect(admin.change({ action: 'delete', id: now.id, revision: now.revision, cards: 7 })).rejects.toThrow(PROJECT_LABEL_REFUSED.changed);
    await expect(editor.change({ action: 'delete', id: now.id, revision: now.revision, cards: 1 })).rejects.toThrow();
    await admin.change({ action: 'delete', id: now.id, revision: now.revision, cards: 1 });
    expect(t.store.card(t.card.id).labels).toEqual(['Kunde Meier']);
  });

  it('does not reveal a private label by name or ID', async () => {
    const t = await team(), editor = await t.join('editor', true), admin = await t.join('admin', true);
    const hidden = t.label('Kunde Meier');
    await expect(editor.change({ action: 'save', id: null, name: 'kunde meier', color: 'default', revision: null })).rejects.toThrow(PROJECT_LABEL_REFUSED.unavailable);
    await expect(admin.change({ action: 'save', id: hidden.id, name: 'Neu', color: 'default', revision: hidden.revision })).rejects.toThrow(PROJECT_LABEL_REFUSED.changed);
    await expect(admin.change({ action: 'delete', id: hidden.id, revision: hidden.revision, cards: 1 })).rejects.toThrow(PROJECT_LABEL_REFUSED.changed);
    await expect(editor.change({ action: 'assign', cardId: t.card.id, expectedRevision: revision(await editor.board(), t.card.id), labelIds: [hidden.id] })).rejects.toThrow(PROJECT_LABEL_REFUSED.changed);
    expect(t.label('Kunde Meier')).toEqual(hidden);
  });

  it('tells members without label rights only about the cards they can see', async () => {
    const t = await team(), editor = await t.join('editor', true);
    t.store.createCard({ projectId: t.projectId, columnId: t.columnId, title: 'Alt', labels: ['Bug'] });
    t.store.setCardArchived({ id: t.store.snapshot(t.projectId).cards.find(item => item.title === 'Alt')!.id, archived: true });
    t.share('Bug');
    expect((await editor.board()).labels![0]).toMatchObject({ cards: 1, stored: 0 });
    expect((await t.owner.board()).labels![0]).toMatchObject({ cards: 2, stored: 1 });
  });

  it('creates a card with shared labels and refuses it as a whole when one is gone', async () => {
    const t = await team(), bug = t.share('Bug');
    const command = { columnId: t.columnId, title: 'Münze prüfen', mutationId: randomUUID(), details: { description: '', priority: 'none' as const, labelIds: [bug.id] } };
    const { cardId } = await t.owner.create(command);
    expect(t.store.card(cardId).labels).toEqual(['Bug']);
    t.share('Bug', false);
    // The answer got lost: the same command still finds its card.
    await expect(t.owner.create(command)).resolves.toEqual({ cardId, repeated: true });
    await expect(t.owner.create({ ...command, mutationId: randomUUID() })).rejects.toThrow(PROJECT_LABEL_REFUSED.changed);
    await expect(t.owner.create({ ...command, details: { ...command.details, labelIds: [] } })).rejects.toThrow();
    expect(t.store.snapshot(t.projectId).cards).toHaveLength(2);
  });

  it('refuses unknown fields, foreign projects and an oversized body', async () => {
    const t = await team();
    await expect(t.owner.change({ action: 'save', id: null, name: 'x', color: 'neon' as never, revision: null })).rejects.toThrow('Invalid request body');
    await expect(t.owner.change({ action: 'assign', cardId: randomUUID(), expectedRevision: 1, labelIds: [] })).rejects.toThrow();
    await expect(t.owner.change({ action: 'assign', cardId: t.card.id, expectedRevision: 1, labelIds: Array.from({ length: 13 }, () => randomUUID()) })).rejects.toThrow('Invalid request body');
  });
});
