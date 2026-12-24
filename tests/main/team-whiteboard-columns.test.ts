import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamWhiteboardPromotion, applyTeamWhiteboardMutation, previewTeamWhiteboardPromotion,
  readTeamWhiteboard } from '../../src/main/team-whiteboard';
import { TeamWhiteboardOutboxStore } from '../../src/main/team-whiteboard-outbox';
import { checkedTeamWhiteboardProjection, checkedTeamWhiteboardReceipt } from '../../src/main/team-whiteboard-projection';
import { teamBoardSnapshot } from '../../src/main/team-board';
import { MAX_FULL_TEAM_BOARD_CARDS, MAX_WHITEBOARD_NODES } from '../../src/shared/whiteboard-board-map';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { createWhiteboardNode, createWhiteboardSection } from '../../src/main/whiteboard';
import type { TeamWhiteboardOperation, TeamWhiteboardStreamEvent } from '../../src/shared/team-whiteboard';

function syntheticOutbox(root: string) {
  return new TeamWhiteboardOutboxStore(root, {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async value => Buffer.from(value).reverse(),
    decryptStringAsync: async value => ({ result: value.reverse().toString(), shouldReEncrypt: false }),
  });
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-columns-'));
  const file = join(root, 'test.sqlite');
  const store = new StudioStore(file);
  const projectId = store.createProject({ name: 'Board', path: root }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  const invite = (role: 'editor' | 'viewer' | 'admin') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, role, projectId).secret, role);
  const editor = invite('editor');
  const server = new TeamCoordinatorHttp(store);
  onTestFinished(async () => {
    await server.close();
    if (store.db.open) store.close();
    rmSync(root, { recursive: true, force: true });
  });
  const snapshot = () => readTeamWhiteboard(store, { projectId, credential: owner.credential });
  const send = (operation: unknown, credential = editor.credential, mutationId = randomUUID()) =>
    applyTeamWhiteboardMutation(store, { credential, projectId, operation, mutationId });
  const column = (x = 0) => send({ kind: 'create-column', title: 'Review', x, y: 0 }).section!;
  const add = (title: string, sectionId?: string, height?: number) =>
    send({ kind: 'create-node', title, x: -200, y: -200, sectionId, height }).node!;
  const stack = (id: string) => snapshot().nodes.filter(item => item.sectionId === id).sort((a, b) => a.y - b.y);
  const section = (id: string) => snapshot().sections!.find(item => item.id === id)!;
  const placement = (id: string, sectionId: string | null, y: number) => {
    const board = snapshot();
    return { kind: 'place-node' as const, id, sectionId, x: 200, y, expectedBoardRevision: board.revision,
      expectedRevision: board.nodes.find(item => item.id === id)!.revision };
  };
  return { root, file, store, projectId, server, owner, editor, invite, snapshot, send, column, add, stack, section, placement };
}

it('appends, reorders, transfers, resizes and releases the same drafts with one revision per command', () => {
  const { store, projectId, send, column, add, snapshot, stack, section, placement } = fixture();
  const a = column(), b = column(500);
  const first = add('First', a.id), second = add('Second', a.id), free = add('Free');
  expect(stack(a.id)).toMatchObject([{ id: first.id, x: 75, y: 52 }, { id: second.id, x: 75, y: 174 }]);
  expect(snapshot()).toMatchObject({ columnsEnabled: true, revision: 5 });
  expect(send(placement(free.id, a.id, first.y))).toMatchObject({
    revision: 6, node: { id: free.id, sectionId: a.id, revision: 1, y: 52 },
  });
  expect(stack(a.id)).toMatchObject([{ id: free.id }, { id: first.id, revision: 1 }, { id: second.id, revision: 1 }]);
  expect(send(placement(free.id, a.id, 500)).node).toMatchObject({ id: free.id, revision: 2, y: 296 });
  expect(send(placement(first.id, b.id, 0))).toMatchObject({ revision: 8, node: { sectionId: b.id, x: 575, y: 52 } });
  expect(stack(a.id)).toMatchObject([{ id: second.id, y: 52 }, { id: free.id, y: 174 }]);
  const resize = send({ kind: 'update-node', id: second.id, expectedRevision: stack(a.id)[0]!.revision,
    width: 420, height: 220 });
  expect(resize).toMatchObject({ revision: 9, node: { id: second.id, x: 16, y: 52 } });
  expect(section(a.id)).toMatchObject({ width: 452, height: 410 });
  expect(stack(a.id)[1]).toMatchObject({ x: 115, y: 284 });
  const moved = send({ kind: 'update-column', id: a.id, expectedUpdatedAt: section(a.id).updatedAt,
    title: 'Ready', x: -20, y: 10 });
  expect(moved).toMatchObject({ revision: 10, section: { id: a.id, title: 'Ready', layout: 'column' } });
  expect(stack(a.id)).toMatchObject([{ x: -4, y: 62 }, { x: 95, y: 294 }]);
  send({ kind: 'delete-node', id: second.id, expectedRevision: stack(a.id)[0]!.revision });
  expect(stack(a.id)).toMatchObject([{ id: free.id, x: 55, y: 62 }]);
  expect(send(placement(first.id, null, 340))).toMatchObject({ revision: 12, node: { sectionId: null, x: 200, y: 340 } });
  expect(send({ kind: 'delete-column', id: a.id, expectedUpdatedAt: section(a.id).updatedAt }))
    .toMatchObject({ revision: 13, deletedId: a.id });
  expect(snapshot().nodes.find(item => item.id === free.id)).toMatchObject({ x: 55, y: 62, sectionId: null });
  expect(store.snapshot(projectId).cards).toEqual([]);
  expect(() => store.db.prepare('DELETE FROM projects WHERE id = ?').run(projectId)).not.toThrow();
  expect(store.db.prepare('SELECT 1 FROM team_whiteboard_state WHERE project_id = ?').get(projectId)).toBeUndefined();
});

it('rejects stale, cross-project and malformed writes and rolls back both stacks if the target is full', () => {
  const { store, projectId, root, column, send, add, section, placement, snapshot, invite, editor, owner } = fixture();
  const a = column(), b = column();
  const node = add('Keep', a.id, 700);
  add('Below', a.id);
  const stale = placement(node.id, b.id, 0);
  add('Large', b.id, 700);
  add('Larger', b.id, 700);
  const area = createWhiteboardSection(store, { projectId, title: 'Free section', x: 0, y: 0 });
  const otherId = store.createProject({ path: mkdtempSync(join(root, 'other-')), name: 'Other' }).id;
  const foreign = createWhiteboardSection(store, { projectId: otherId, title: 'Other', x: 0, y: 0, layout: 'column' });
  const before = snapshot();
  const move = placement(node.id, b.id, 0);
  expect(() => send(stale)).toThrow('changed');
  expect(() => send(move)).toThrow('voll');
  expect(() => send({ ...move, expectedRevision: 100 })).toThrow('changed');
  expect(() => send({ ...move, expectedBoardRevision: undefined })).toThrow('Invalid');
  expect(() => send({ ...move, title: 'Injected' })).toThrow('Invalid');
  expect(() => send({ kind: 'update-node', id: node.id, expectedRevision: node.revision, y: 700,
    base: { y: node.y } })).toThrow('changed');
  expect(() => send({ kind: 'update-node', id: node.id, expectedRevision: node.revision, sectionId: null })).toThrow('Invalid');
  expect(() => send({ kind: 'delete-column', id: a.id, expectedUpdatedAt: a.updatedAt })).toThrow('changed');
  expect(() => send({ kind: 'update-column', id: a.id, expectedUpdatedAt: section(a.id).updatedAt, width: 900 })).toThrow('Invalid');
  expect(() => send({ kind: 'update-column', id: a.id, expectedUpdatedAt: section(a.id).updatedAt, x: 100000 })).toThrow('Position');
  for (const target of [area, foreign]) {
    expect(() => send({ ...move, sectionId: target.id })).toThrow('changed');
    expect(() => add('Do not add', target.id)).toThrow('changed');
    expect(() => send({ kind: 'delete-column', id: target.id, expectedUpdatedAt: target.updatedAt })).toThrow('changed');
  }
  const create = { kind: 'create-column', title: 'Denied', x: 0, y: 0 };
  expect(() => send(create, invite('viewer').credential)).toThrow();
  revokeTeamMember(store.db, owner.credential, editor.member.id);
  expect(() => send(create)).toThrow();
  expect(snapshot()).toEqual(before);
});

it('protects accepted tasks and local attachments during indirect reflow, move and release', () => {
  const { store, projectId, column, send, add, snapshot, section, placement, invite, owner, editor } = fixture();
  const admin = invite('admin');
  const a = column();
  const draft = add('Draft', a.id);
  const task = add('Approved', a.id);
  const target = store.createColumn({ projectId, name: 'Approved tasks' });
  const input = { credential: owner.credential, projectId, nodeId: task.id, targetColumnId: target.id };
  const preview = previewTeamWhiteboardPromotion(store, input);
  const approval = acceptTeamWhiteboardPromotion(store, { ...input, previewToken: preview.previewToken, mutationId: randomUUID() });
  const card = store.card(approval.cardId);
  setTeamCapabilityGrant(store.db, owner.credential, projectId, editor.member.id, 'accept_plan', true);
  const before = snapshot();
  const move = { kind: 'update-column', id: a.id, x: 200, expectedUpdatedAt: section(a.id).updatedAt };
  const remove = () => ({ kind: 'delete-column', id: a.id, expectedUpdatedAt: section(a.id).updatedAt });
  expect(() => send(move)).toThrow('Accepted');
  expect(() => send(remove())).toThrow('Accepted');
  expect(() => send({ kind: 'delete-node', id: draft.id, expectedRevision: 0 })).toThrow('Accepted');
  expect(() => send({ kind: 'update-node', id: draft.id, expectedRevision: 0, height: 200 })).toThrow('Accepted');
  expect(() => send(placement(task.id, null, 100), admin.credential)).toThrow('Accepted');
  expect(() => send(placement(draft.id, null, 100))).toThrow('Accepted');
  expect(snapshot()).toEqual(before);
  expect(add('Append', a.id).y).toBe(296);
  send({ ...move, expectedUpdatedAt: section(a.id).updatedAt }, admin.credential);
  send(remove(), admin.credential);
  expect(snapshot().nodes.find(item => item.id === task.id)).toMatchObject({
    x: 275, sectionId: null, planState: 'accepted', title: task.title, reference: { kind: 'card', cardId: card.id },
  });
  expect(store.card(card.id)).toEqual(card);
  const b = column();
  const local = createWhiteboardNode(store, { projectId, x: 0, y: 0, sectionId: b.id, planState: 'draft',
    title: 'Private caption', materialUrl: 'https://example.invalid/private' });
  const current = section(b.id);
  const protectedBoard = snapshot();
  expect(JSON.stringify(protectedBoard)).not.toContain('Private caption');
  expect(() => send(placement(local.id, null, 40), admin.credential)).toThrow('Local attachment');
  expect(() => send(placement(draft.id, b.id, 0), owner.credential)).toThrow('Local attachment');
  expect(() => send({ ...move, id: b.id, expectedUpdatedAt: current.updatedAt }, owner.credential)).toThrow('Local attachment');
  expect(() => send({ kind: 'delete-column', id: b.id, expectedUpdatedAt: current.updatedAt }, owner.credential))
    .toThrow('Local attachment');
  expect(snapshot()).toEqual(protectedBoard);
});

it('maps only requested visible cards to linked drafts in Board order with no duplicates, card changes or promotions', () => {
  const { store, projectId, snapshot, send, owner, editor, invite } = fixture();
  const columns = store.snapshot(projectId).columns;
  const card = (title: string, index = 0) => store.createCard({ projectId, title, columnId: columns[index]!.id });
  const existing = card('Already linked'), first = card('First'), next = card('Next'), last = card('Last', 1);
  card('Outside preview');
  const placed = createWhiteboardNode(store, { projectId, title: 'Existing', x: -250, y: 120, planState: 'accepted',
    reference: { kind: 'card', cardId: existing.id } });
  const before = store.snapshot(projectId);
  const revision = snapshot().revision;
  expect(snapshot().boardMapEnabled).toBe(true);
  const sync = { kind: 'sync-board-cards' as const, cardIds: [next.id, first.id, existing.id, last.id] };
  expect(() => send(sync, invite('viewer').credential)).toThrow();
  const id = randomUUID();
  expect(send(sync, editor.credential, id)).toEqual({ projectId, revision: revision + 1, added: 3, repeated: false });
  expect(send(sync, editor.credential, id)).toMatchObject({ added: 3, repeated: true, revision: revision + 1 });
  expect(() => send(sync, owner.credential, id)).toThrow();
  expect(() => send({ ...sync, cardIds: [first.id] }, editor.credential, id)).toThrow();
  expect(send(sync, owner.credential)).toMatchObject({ added: 0, repeated: false, revision: revision + 1 });
  const nodes = snapshot().nodes;
  expect(nodes).toHaveLength(4);
  expect(nodes.find(node => node.id === placed.id)).toMatchObject({ x: -250, y: 120, planState: 'accepted' });
  const linked = (cardId: string) => nodes.find(item => item.reference?.kind === 'card' && item.reference.cardId === cardId)!;
  expect(linked(first.id)).toMatchObject({ title: first.title, planState: 'draft', description: '', shape: 'card', sectionId: null });
  expect(linked(first.id).x).toEqual(linked(next.id).x);
  expect(linked(first.id).y).toBeLessThan(linked(next.id).y);
  expect(linked(last.id).x).toBeGreaterThan(linked(first.id).x);
  expect(store.snapshot(projectId)).toEqual(before);
  expect(() => send({ kind: 'update-node', id: linked(first.id).id, expectedRevision: 0, title: 'Changed' })).toThrow();
  expect(() => previewTeamWhiteboardPromotion(store, { credential: owner.credential, projectId,
    nodeId: linked(first.id).id, targetColumnId: columns[1]!.id })).toThrow();
});

it('rejects a stale, cross-project or truncated selection before creating any team drafts', () => {
  const { store, root, projectId, send, snapshot } = fixture();
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const foreign = store.createProject({ name: 'Outside', path: mkdtempSync(join(root, 'outside-')) });
  const outsider = store.createCard({ projectId: foreign.id, title: 'Other project', columnId: store.snapshot(foreign.id).columns[0]!.id });
  const archived = store.createCard({ projectId, columnId, title: 'Archived' });
  store.setCardArchived({ id: archived.id, archived: true });
  const ids = store.db.transaction(() => Array.from({ length: MAX_FULL_TEAM_BOARD_CARDS + 1 },
    (_, i) => store.createCard({ projectId, columnId, title: 'Shared ' + i }).id))();
  const visible = teamBoardSnapshot(store, projectId, undefined, MAX_FULL_TEAM_BOARD_CARDS);
  expect(visible.truncated).toBe(true);
  const hidden = ids.find(id => !visible.cards.some(item => item.id === id))!;
  const shown = visible.cards.map(item => item.id), first = shown[0]!;
  const before = snapshot();
  for (const cardIds of [[], [first, first], [first, hidden], [first, archived.id], [first, outsider.id],
    [first, randomUUID()], [first, 'bad-id'], shown.slice(0, MAX_WHITEBOARD_NODES + 1)]) {
    expect(() => send({ kind: 'sync-board-cards', cardIds })).toThrow();
  }
  expect(() => send({ kind: 'sync-board-cards', cardIds: [first], title: 'Client title' })).toThrow();
  expect(snapshot()).toEqual(before);
  expect(send({ kind: 'sync-board-cards', cardIds: shown.slice(0, MAX_WHITEBOARD_NODES) })).toMatchObject({
    added: MAX_WHITEBOARD_NODES, revision: before.revision + 1,
  });
  expect(snapshot().nodes).toHaveLength(MAX_WHITEBOARD_NODES);
}, 15000);

it('places the whole of a larger board over HTTP and survives a lost answer and a restart', async () => {
  const { store, projectId, root, server, editor, owner, snapshot } = fixture();
  const columnId = store.snapshot(projectId).columns[0]!.id;
  store.db.transaction(() => { for (let i = 0; i < 275; i++) store.createCard({ projectId, columnId, title: 'Karte ' + i }); })();
  const coordinatorUrl = await server.start();
  const scope = { projectId, workspaceId: owner.workspaceId };
  const client = (request: typeof fetch = fetch) => new TeamRemoteClient({ get: async () => ({
    coordinatorUrl, credential: editor.credential, memberId: editor.member.id,
  }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, request, undefined, undefined, syntheticOutbox(root));
  const cardIds = (await client().board({ ...scope, cards: 'all' })).cards.map(card => card.id);
  expect(cardIds).toHaveLength(275);
  const command = { ...scope, mutationId: randomUUID(), operation: { kind: 'sync-board-cards' as const, cardIds } };
  const lost = client(async (url, init) => { await (await fetch(url, init)).arrayBuffer(); throw new Error('Dropped receipt'); });
  await expect(lost.mutateWhiteboard(command)).rejects.toThrow();
  const restarted = client();
  expect(await restarted.pendingWhiteboardMutations(scope)).toMatchObject([{ ...command, state: 'uncertain' }]);
  expect(await restarted.mutateWhiteboard(command)).toMatchObject({ repeated: true, added: 275 });
  expect(await restarted.pendingWhiteboardMutations(scope)).toEqual([]);
  expect(snapshot().nodes).toHaveLength(275);
  expect((await restarted.whiteboard(scope)).nodes.map(node => node.linkedTask?.cardId)).toEqual(snapshot().nodes.map(node => node.linkedTask?.cardId));
}, 15_000);

it('reconciles simultaneous imports from two authenticated clients over HTTP exactly once per visible card', async () => {
  const { projectId, store, owner, editor, server } = fixture();
  const coordinatorUrl = await server.start();
  const scope = { projectId, workspaceId: owner.workspaceId };
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const first = store.createCard({ projectId, columnId, title: 'First' });
  const client = (memberId: string, credential: string) => {
    const remote = new TeamRemoteClient({ get: async () => ({ ...scope, coordinatorUrl, memberId, credential }) } as
      unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
    const request = { ...scope, expectedMemberId: memberId };
    return {
      read: async () => (await remote.board(request)).cards.map(card => card.id),
      sync: (cardIds: string[]) => remote.mutateWhiteboard({ ...request, mutationId: randomUUID(),
        operation: { kind: 'sync-board-cards', cardIds } }),
      view: () => remote.whiteboard(scope),
    };
  };
  const a = client(owner.owner.id, owner.credential);
  const b = client(editor.member.id, editor.credential);
  const ids = await Promise.all([a.read(), b.read()]);
  expect(ids).toEqual([[first.id], [first.id]]);
  const receipts = await Promise.all([a.sync(ids[0]!), b.sync(ids[1]!)]);
  expect(receipts.map(item => item.added).sort()).toEqual([0, 1]);
  expect(receipts[0]!.revision).toBe(receipts[1]!.revision);
  const added = store.createCard({ projectId, columnId, title: 'Another card' });
  const before = store.snapshot(projectId);
  const updated = await b.read();
  const [early, late] = await Promise.all([a.sync([first.id]), b.sync(updated)]);
  expect(early.added).toBe(0);
  expect(late.added).toBe(1);
  const board = await a.view();
  expect(board).toEqual(await b.view());
  expect(board.nodes.map(node => node.reference)).toEqual(expect.arrayContaining([
    { kind: 'card', cardId: first.id }, { kind: 'card', cardId: added.id },
  ]));
  expect(board.nodes).toHaveLength(2);
  expect(store.snapshot(projectId)).toEqual(before);
});

it('rejects a team import initiated by a previous account before queuing or sending', async () => {
  const { projectId, root, owner, editor } = fixture();
  const request = vi.fn<typeof fetch>();
  const scope = { projectId, workspaceId: owner.workspaceId };
  const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: 'http://127.0.0.1',
    credential: editor.credential, memberId: editor.member.id }) } as unknown as TeamConnectionStore,
    {} as TeamJoinAttemptStore, request, undefined, undefined, syntheticOutbox(root));
  await expect(client.mutateWhiteboard({ ...scope, expectedMemberId: owner.owner.id, mutationId: randomUUID(),
    operation: { kind: 'sync-board-cards', cardIds: [randomUUID()] } })).rejects.toMatchObject({ status: 403 });
  expect(request).not.toHaveBeenCalled();
  expect(await client.pendingWhiteboardMutations(scope)).toEqual([]);
});

it('keeps the original card IDs after a dropped HTTP reply and accepts only a bounded count on retry', async () => {
  const { store, projectId, root, server, editor, owner, snapshot } = fixture();
  const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Offline' });
  const coordinatorUrl = await server.start();
  const scope = { projectId, workspaceId: owner.workspaceId };
  const client = (request: typeof fetch = fetch) => new TeamRemoteClient({ get: async () => ({
    coordinatorUrl, credential: editor.credential, memberId: editor.member.id,
  }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, request, undefined, undefined, syntheticOutbox(root));
  const command = { ...scope, mutationId: randomUUID(), operation: { kind: 'sync-board-cards' as const, cardIds: [card.id] } };
  const lost = client(async (url, init) => {
    const response = await fetch(url, init);
    await response.arrayBuffer();
    throw new Error('Dropped receipt');
  });
  await expect(lost.mutateWhiteboard(command)).rejects.toThrow();
  const reader = client();
  expect((await reader.whiteboard(scope)).boardMapEnabled).toBe(true);
  expect(await reader.pendingWhiteboardMutations(scope)).toMatchObject([{ ...command, state: 'uncertain' }]);
  const receipt = await reader.mutateWhiteboard(command);
  expect(receipt).toMatchObject({ repeated: true, added: 1 });
  expect(await reader.pendingWhiteboardMutations(scope)).toEqual([]);
  expect(snapshot().nodes).toHaveLength(1);
  for (const added of [undefined, -1, 0.1, 2]) {
    expect(() => checkedTeamWhiteboardReceipt({ ...receipt, added }, projectId, command.operation)).toThrow();
  }
});

it('does not advertise editable layouts on older projections and validates live column versions', () => {
  const { column, snapshot } = fixture();
  const value = column();
  const board = snapshot();
  expect(checkedTeamWhiteboardProjection(board)).toEqual(board);
  const legacy = checkedTeamWhiteboardProjection({ ...board, columnsEnabled: undefined });
  expect(legacy).not.toHaveProperty('columnsEnabled');
  expect(legacy.sections![0]).not.toHaveProperty('layout');
  for (const change of [{ updatedAt: 'unknown' }, { width: 260 }, { projectId: randomUUID() }]) {
    expect(() => checkedTeamWhiteboardProjection({ ...board, sections: [{ ...value, ...change }] })).toThrow('invalid');
  }
});

it('keeps the original command queued if a receipt names a different project or placement', async () => {
  const { root, owner, projectId, editor, column, add, placement } = fixture();
  const scope = { projectId, workspaceId: owner.workspaceId };
  const target = column();
  const draft = add('Draft');
  const move = placement(draft.id, target.id, 0);
  const outbox = syntheticOutbox(root);
  const rejected = async (operation: TeamWhiteboardOperation, result: object) => {
    const remote = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: 'http://127.0.0.1:12345',
      credential: editor.credential, memberId: editor.member.id }) } as unknown as TeamConnectionStore,
      {} as TeamJoinAttemptStore, async () => Response.json({
        projectId, revision: move.expectedBoardRevision + 1, repeated: false, ...result,
      }), undefined, undefined, outbox);
    const request = { ...scope, operation, mutationId: randomUUID() };
    await expect(remote.mutateWhiteboard(request)).rejects.toThrow('invalid');
    expect(await remote.pendingWhiteboardMutations(scope)).toMatchObject([{ ...request, state: 'uncertain' }]);
    await remote.discardWhiteboardMutation(request);
  };
  await rejected({ kind: 'create-column', title: 'Review', x: 0, y: 0 },
    { section: { ...target, projectId: randomUUID() } });
  await rejected(move, { node: { ...draft, revision: 1, sectionId: randomUUID() } });
  await rejected(move, { node: { ...draft, revision: 1, sectionId: target.id, x: 100001 } });
});

it('tells everyone who moved a box and where it lies now, but not who changed its text', async () => {
  const { store, projectId, server, owner, editor } = fixture();
  const scope = { projectId, workspaceId: owner.workspaceId };
  const base = await server.start();
  const client = (credential: string, memberId: string) =>
    new TeamRemoteClient({ get: async () => ({ coordinatorUrl: base, credential, memberId }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
  const host = client(owner.credential, owner.owner.id), guest = client(editor.credential, editor.member.id);
  const send = (operation: TeamWhiteboardOperation) => guest.mutateWhiteboard({ ...scope, operation, mutationId: randomUUID() });
  const events: TeamWhiteboardStreamEvent[] = [];
  const abort = new AbortController();
  const stream = host.streamWhiteboard({ ...scope, clientId: randomUUID() }, event => { if (event.type === 'revision') events.push(event); }, abort.signal);
  const last = (revision: number) => vi.waitFor(() => { expect(events.at(-1)).toMatchObject({ revision }); return events.at(-1); });
  const mover = { memberId: editor.member.id, displayName: editor.member.displayName };
  try {
    await last(0);
    const box = (await send({ kind: 'create-node', title: 'Versand', x: 0, y: 0 })).node!;
    expect(await last(1)).toEqual({ type: 'revision', revision: 1 });
    // The host rounds. Everyone gets the place it has saved.
    const moved = (await send({ kind: 'update-node', id: box.id, expectedRevision: box.revision, x: 40.4, base: { x: 0 } })).node!;
    expect(await last(2)).toEqual({ type: 'revision', revision: 2, moved: { nodeId: box.id, ...mover, x: moved.x, y: 0 } });
    const written = (await send({ kind: 'update-node', id: box.id, expectedRevision: moved.revision, title: 'Versand heute' })).node!;
    expect(await last(3)).toEqual({ type: 'revision', revision: 3 });
    const column = (await send({ kind: 'create-column', title: 'Ablauf', x: 500, y: 0 })).section!;
    await last(4);
    const placed = (await send({ kind: 'place-node', id: box.id, expectedRevision: written.revision, expectedBoardRevision: 4, sectionId: column.id, x: 1, y: 1 })).node!;
    expect(placed.x).toBeGreaterThan(500);
    expect(await last(5)).toEqual({ type: 'revision', revision: 5, moved: { nodeId: box.id, ...mover, x: placed.x, y: placed.y } });
  } finally { abort.abort(); await stream; await server.close(); store.close(); }
});

it('streams committed revisions to another member and recovers a lost placement receipt across restart', async () => {
  const { root, file, store, projectId, server, owner, editor } = fixture();
  const scope = { projectId, workspaceId: owner.workspaceId };
  let base = await server.start();
  const client = (credential: string, memberId: string, request: typeof fetch = fetch, outbox?: TeamWhiteboardOutboxStore) =>
    new TeamRemoteClient({ get: async () => ({ coordinatorUrl: base, credential, memberId }) } as unknown as TeamConnectionStore,
      {} as TeamJoinAttemptStore, request, undefined, undefined, outbox);
  const outbox = () => syntheticOutbox(root);
  const host = client(owner.credential, owner.owner.id);
  const guest = client(editor.credential, editor.member.id, fetch, outbox());
  const send = (remote: TeamRemoteClient, operation: TeamWhiteboardOperation) =>
    remote.mutateWhiteboard({ ...scope, operation, mutationId: randomUUID() });
  const revisions: number[] = [];
  const abort = new AbortController();
  const stream = host.streamWhiteboard({ ...scope, clientId: randomUUID() }, event => {
    if (event.type === 'revision') revisions.push(event.revision);
  }, abort.signal);
  try {
    await vi.waitFor(() => expect(revisions).toEqual([0]), { timeout: 3000 });
    const creation = { ...scope, mutationId: randomUUID(),
      operation: { kind: 'create-column' as const, title: 'Steps', x: -100, y: 120 } };
    const column = (await guest.mutateWhiteboard(creation)).section!;
    expect(await guest.mutateWhiteboard(creation)).toMatchObject({ repeated: true, revision: 1, section: column });
    await expect(host.mutateWhiteboard(creation)).rejects.toThrow();
    expect((await host.whiteboard(scope)).sections).toEqual([column]);
    const edit = { kind: 'update-column' as const, id: column.id, expectedUpdatedAt: column.updatedAt };
    const race = await Promise.allSettled([send(guest, { ...edit, title: 'Guest' }), send(host, { ...edit, title: 'Host' })]);
    expect(race.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    expect(race.find(item => item.status === 'rejected')?.reason.message).toMatch(/changed/);
    for (const item of await guest.pendingWhiteboardMutations(scope)) {
      expect(item.state).toBe('conflict');
      await guest.discardWhiteboardMutation(item);
    }
    await send(guest, { kind: 'create-node', title: 'Existing', x: 0, y: 0, sectionId: column.id });
    const draft = (await send(host, { kind: 'create-node', title: 'Arriving', x: 0, y: 0 })).node!;
    const before = await guest.whiteboard(scope);
    const move = { ...scope, mutationId: randomUUID(), operation: { kind: 'place-node' as const,
      expectedRevision: draft.revision, expectedBoardRevision: before.revision, id: draft.id, sectionId: column.id, x: 0, y: 0 } };
    const disconnected = client(editor.credential, editor.member.id, async (input, init) => {
      const response = await fetch(input, init);
      await response.arrayBuffer();
      throw new Error('Dropped reply');
    }, outbox());
    await expect(disconnected.mutateWhiteboard(move)).rejects.toThrow('unavailable');
    await vi.waitFor(() => expect(revisions).toEqual([0, 1, 2, 3, 4, 5]), { timeout: 3000 });
    const committed = await host.whiteboard(scope);
    expect(committed.nodes.find(node => node.id === draft.id)).toMatchObject({ sectionId: column.id, y: 172 });
    expect(await guest.pendingWhiteboardMutations(scope)).toMatchObject([{ ...move, state: 'uncertain' }]);
  } finally { abort.abort(); await stream; }
  await server.close();
  store.close();
  const reopened = new StudioStore(file);
  const replacement = new TeamCoordinatorHttp(reopened);
  try {
    base = await replacement.start();
    const resumed = client(editor.credential, editor.member.id, fetch, outbox());
    const [queued] = await resumed.pendingWhiteboardMutations(scope);
    const board = await host.whiteboard(scope);
    const column = board.sections![0]!;
    expect(column.layout).toBe('column');
    expect(await resumed.mutateWhiteboard(queued!)).toMatchObject({
      repeated: true, revision: 5, node: { sectionId: column.id, title: 'Arriving', revision: 1 },
    });
    expect(await resumed.pendingWhiteboardMutations(scope)).toEqual([]);
    expect(await resumed.whiteboard(scope)).toEqual(board);
    expect(await send(resumed, { kind: 'delete-column', id: column.id, expectedUpdatedAt: column.updatedAt }))
      .toMatchObject({ deletedId: column.id, revision: 6 });
    expect((await host.whiteboard(scope)).nodes).toMatchObject([{ sectionId: null }, { sectionId: null }]);
  } finally { await replacement.close(); reopened.close(); }
}, 15000);
