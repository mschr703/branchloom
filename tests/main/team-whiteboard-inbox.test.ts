import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { markCardReferences } from '../../src/main/card-reference';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { applyTeamWhiteboardMutation, flushTeamBoardAutoFill, readTeamWhiteboard } from '../../src/main/team-whiteboard';
import { TeamWhiteboardOutboxStore } from '../../src/main/team-whiteboard-outbox';
import { checkedTeamWhiteboardProjection, checkedTeamWhiteboardReceipt } from '../../src/main/team-whiteboard-projection';
import { acceptTeamMemberInvite, addTeamProject, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import { MAX_WHITEBOARD_NODES } from '../../src/shared/whiteboard-board-map';
import type { TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-inbox-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  const project = (name: string) => { mkdirSync(join(root, name)); return store.createProject({ name, path: join(root, name) }).id; };
  const projectId = project('Beispielprojekt');
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  const invite = (role: 'editor' | 'viewer') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, role, projectId).secret, role);
  const editor = invite('editor'), viewer = invite('viewer');
  const server = new TeamCoordinatorHttp(store);
  onTestFinished(async () => { await server.close(); if (store.db.open) store.close(); rmSync(root, { recursive: true, force: true }); });
  let minute = 0;
  const { columns } = store.snapshot(projectId);
  const card = (title: string, columnId = columns[0]!.id, of = projectId) => {
    const { id } = store.createCard({ projectId: of, title, columnId });
    store.db.prepare('UPDATE cards SET created_at = ? WHERE id = ?').run(new Date(Date.UTC(2026, 11, 1, 8, minute++)).toISOString(), id);
    return id;
  };
  const board = (levels = true, credential = viewer.credential) => readTeamWhiteboard(store, { projectId, credential, levels });
  const send = (operation: unknown, credential = editor.credential, mutationId = randomUUID()) =>
    applyTeamWhiteboardMutation(store, { credential, projectId, operation, mutationId });
  const hide = (cardIds: string[], hidden = true) => ({ kind: 'hide-cards' as const, cardIds, hidden });
  const place = (cardId: string, boardId?: string) => ({ kind: 'change-set', changes: [{ kind: 'create-node', id: randomUUID(), title: 'x', cardId, x: 0, y: 0, ...(boardId && { boardId }) }] });
  const outbox = new TeamWhiteboardOutboxStore(root, { isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async value => Buffer.from(value).reverse(),
    decryptStringAsync: async value => ({ result: Buffer.from(value).reverse().toString(), shouldReEncrypt: false }) });
  const scope = { projectId, workspaceId: owner.workspaceId };
  const client = (coordinatorUrl: string, who: { memberId: string; credential: string }) =>
    new TeamRemoteClient({ get: async () => ({ ...scope, coordinatorUrl, ...who }) } as unknown as TeamConnectionStore,
      {} as TeamJoinAttemptStore, fetch, undefined, undefined, outbox);
  return { store, project, projectId, columns, owner, editor, viewer, server, card, board, send, hide, place, client, scope, outbox };
}

describe('cards that wait beside a shared whiteboard', () => {
  it('are the same for every member, the newest first', () => {
    const { store, project, projectId, owner, columns, card, board, send, place } = fixture();
    const other = project('Anderes');
    addTeamProject(store.db, owner.credential, other);
    card('Fremd', store.snapshot(other).columns[0]!.id, other);
    const old = card('Alt'), fresh = card('Neu', columns[1]!.id), placed = card('Liegt schon'), inside = card('Liegt im Unterboard');
    const archived = card('Archiv'), info = card('Nur Info'), done = card('Fertig', columns.at(-1)!.id);
    store.setCardArchived({ id: archived, archived: true });
    markCardReferences(store, [info]);
    const shop = send({ kind: 'create-node', title: 'Shop', x: 900, y: 0, subBoard: true }).node!;
    send(place(placed)); send(place(inside, shop.id));
    expect(board().cardInbox).toEqual({ waiting: [fresh, old], hidden: [] });
    expect(board(true, owner.credential).cardInbox).toEqual(board().cardInbox);
    expect(store.snapshot(projectId).cards.find(item => item.id === done)).toBeTruthy();
    // A card returns to the list when its box is taken off again.
    const box = board().nodes.find(node => node.title === 'Liegt schon')!;
    send({ kind: 'change-set', changes: [{ kind: 'delete-node', id: box.id, expectedUpdatedAt: box.updatedAt, cardId: placed }] });
    expect(board().cardInbox!.waiting).toEqual([placed, fresh, old]);
  });

  it('are not part of the answer to an older app', () => {
    const { card, board } = fixture();
    card('Neu');
    expect(board(false)).not.toHaveProperty('cardInbox');
  });

  it('can be set aside for everybody and brought back, once per request', () => {
    const { store, card, board, send, hide } = fixture();
    const [one, two, three] = [card('Eins'), card('Zwei'), card('Drei')];
    const before = board(), cards = store.snapshot(before.projectId).cards, mutationId = randomUUID();
    const receipt = send(hide([one!, three!]), undefined, mutationId);
    expect(receipt).toEqual({ projectId: before.projectId, revision: before.revision + 1, repeated: false, changed: 2 });
    expect(board().cardInbox).toEqual({ waiting: [two], hidden: [three, one] });
    expect(send(hide([one!, three!]), undefined, mutationId)).toEqual({ ...receipt, repeated: true });
    send(hide([one!], false));
    expect(board().cardInbox).toEqual({ waiting: [two, one], hidden: [three] });
    // Nothing about the cards themselves has changed.
    expect(store.snapshot(before.projectId).cards).toEqual(cards);
  });

  it('refuses viewers, cards of another project, archived cards and malformed requests as a whole', () => {
    const { store, project, viewer, owner, card, board, send, hide } = fixture();
    const other = project('Anderes');
    addTeamProject(store.db, owner.credential, other);
    const foreign = card('Fremd', store.snapshot(other).columns[0]!.id, other), one = card('Eins'), archived = card('Archiv');
    store.setCardArchived({ id: archived, archived: true });
    expect(() => send(hide([one]), viewer.credential)).toThrow();
    for (const wrong of [foreign, archived, randomUUID()]) expect(() => send(hide([one, wrong]))).toThrow('Whiteboard object changed');
    for (const wrong of [hide([]), hide([one, one]), hide(['x']), { ...hide([one]), hidden: 1 }, { ...hide([one]), scope: 'all' }, { kind: 'hide-cards', cardIds: [one] },
      hide(Array.from({ length: MAX_WHITEBOARD_NODES + 1 }, () => randomUUID()))]) expect(() => send(wrong)).toThrow('Invalid team Whiteboard operation');
    expect(board().cardInbox).toEqual({ waiting: [one], hidden: [] });
  });

  it('stay away from the automatic placement while they are set aside', () => {
    const { store, owner, card, board, send, hide } = fixture();
    const [one, two] = [card('Eins'), card('Zwei')];
    const tick = () => flushTeamBoardAutoFill(store, { writable: () => true });
    const linked = () => board().nodes.flatMap(node => node.reference?.kind === 'card' ? [node.reference.cardId] : []);
    send(hide([one!]));
    send({ kind: 'set-board-auto-fill', enabled: true, expectedVersion: 0 }, owner.credential);
    tick();
    expect(linked()).toEqual([two]);
    send(hide([one!], false));
    tick();
    expect(linked().sort()).toEqual([one, two].sort());
  });

  it('reach the app of a member, and setting one aside is kept until the host confirms it', async () => {
    const { server, editor, card, hide, scope, client, outbox } = fixture();
    const [one, two] = [card('Eins'), card('Zwei')];
    const url = await server.start();
    const remote = client(url, { memberId: editor.member.id, credential: editor.credential });
    expect((await remote.whiteboard({ ...scope, levels: true })).cardInbox).toEqual({ waiting: [two, one], hidden: [] });
    await expect(remote.mutateWhiteboard({ ...scope, mutationId: randomUUID(), operation: hide([one!]) })).resolves.toMatchObject({ changed: 1, repeated: false });
    expect((await remote.whiteboard({ ...scope, levels: true })).cardInbox).toEqual({ waiting: [two], hidden: [one] });
    expect(await outbox.list()).toEqual([]);
    const most = hide(Array.from({ length: MAX_WHITEBOARD_NODES }, () => randomUUID()));
    await expect(remote.mutateWhiteboard({ ...scope, mutationId: randomUUID(), operation: most })).rejects.toThrow('changed');
    expect(await outbox.list()).toMatchObject([{ state: 'conflict', operation: most }]);
  });

  it('stay within what one board shows, so a large project still opens', () => {
    const { store, projectId, columns, board } = fixture();
    const add = store.db.prepare('INSERT INTO cards (id, project_id, column_id, title, description, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    store.db.transaction(() => { for (let i = 0; i < 1_001; i++) add.run(randomUUID(), projectId, columns[0]!.id, 'Karte ' + i, '', i, '2026-12-01', '2026-12-01'); })();
    expect(board().cardInbox!.waiting).toHaveLength(1_000);
  });

  it('are refused in the local list when a saved request was tampered with', async () => {
    const { outbox, scope, editor, hide } = fixture();
    const queue = (operation: unknown) => outbox.enqueue({ ...scope, memberId: editor.member.id, mutationId: randomUUID(), operation } as never);
    const id = randomUUID();
    for (const cardIds of [[], [id, id], ['x'], Array.from({ length: MAX_WHITEBOARD_NODES + 1 }, () => randomUUID())]) await expect(queue(hide(cardIds))).rejects.toThrow('invalid');
  });

  it('are checked before the app shows them', () => {
    const projectId = randomUUID(), id = randomUUID(), other = randomUUID();
    const base = { projectId, nodes: [], edges: [], revision: 1, levelsEnabled: true } as unknown as TeamWhiteboardSnapshot;
    const read = (cardInbox: unknown) => checkedTeamWhiteboardProjection({ ...base, cardInbox } as TeamWhiteboardSnapshot);
    expect(read(undefined)).not.toHaveProperty('cardInbox');
    expect(read({ waiting: [id], hidden: [other], extra: 'private' }).cardInbox).toEqual({ waiting: [id], hidden: [other] });
    for (const wrong of [null, [], { waiting: [id] }, { waiting: 'x', hidden: [] }, { waiting: [id, id], hidden: [] }, { waiting: [id], hidden: [id] }, { waiting: ['x'], hidden: [] },
      { waiting: Array.from({ length: 1_001 }, () => randomUUID()), hidden: [] }]) expect(() => read(wrong)).toThrow(/invalid/);
    const operation = { kind: 'hide-cards' as const, cardIds: [id], hidden: true };
    const receipt = { projectId, revision: 2, repeated: false, changed: 1 };
    expect(checkedTeamWhiteboardReceipt(receipt, projectId, operation)).toEqual(receipt);
    expect(() => checkedTeamWhiteboardReceipt({ ...receipt, changed: 2 }, projectId, operation)).toThrow(/invalid/);
  });
});
