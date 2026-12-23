import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { applyTeamWhiteboardMutation, readTeamWhiteboard } from '../../src/main/team-whiteboard';
import { TeamWhiteboardOutboxStore } from '../../src/main/team-whiteboard-outbox';
import { checkedTeamWhiteboardProjection } from '../../src/main/team-whiteboard-projection';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import { createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection } from '../../src/main/whiteboard';
import { createWhiteboardFreeLine } from '../../src/main/whiteboard-lines';
import { MAX_WHITEBOARD_DEPTH, whiteboardInside, whiteboardLevel } from '../../src/shared/whiteboard-levels';
import { whiteboardMoveKey, whiteboardMovePlan, type WhiteboardMoveItems } from '../../src/shared/whiteboard-move';
import type { TeamWhiteboardOperation, TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-levels-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  const projectId = store.createProject({ name: 'Board', path: root }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  const invite = (role: 'editor' | 'viewer') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, role, projectId).secret, role);
  const editor = invite('editor'), viewer = invite('viewer');
  const server = new TeamCoordinatorHttp(store);
  onTestFinished(async () => { await server.close(); store.close(); rmSync(root, { recursive: true, force: true }); });
  /** What an app reads that knows levels, and what one reads that has never heard of them. */
  const read = () => readTeamWhiteboard(store, { projectId, credential: viewer.credential, levels: true });
  const readOlder = () => readTeamWhiteboard(store, { projectId, credential: viewer.credential });
  const send = (operation: TeamWhiteboardOperation, credential = editor.credential, mutationId = randomUUID()) =>
    applyTeamWhiteboardMutation(store, { credential, projectId, operation, mutationId });
  const open = (title: string, boardId: string | null = null, x = 600) =>
    send({ kind: 'create-node', title, x, y: 0, subBoard: true, boardId }).node!;
  const add = (title: string, boardId: string | null = null, x = 0, y = 0) => send({ kind: 'create-node', title, x, y, boardId }).node!;
  const join_ = (from: { id: string }, to: { id: string }, label = '') => send({ kind: 'create-edge', sourceId: from.id, targetId: to.id, label }).edge!;
  const at = (id: string) => read().nodes.find(node => node.id === id)!;
  const total = (id: string) => whiteboardInside(read(), id).total;
  const closing = (id: string): TeamWhiteboardOperation => ({ kind: 'delete-board', id, expectedRevision: at(id).revision, contents: total(id) });
  const moving = (items: Partial<WhiteboardMoveItems> & { boardId: string | null }): TeamWhiteboardOperation => {
    const full = { nodeIds: [], sectionIds: [], lineIds: [], ...items }, plan = whiteboardMovePlan(read(), full);
    if (typeof plan === 'string') throw new Error('refused: ' + plan);
    return { kind: 'move-items', ...full, expected: whiteboardMoveKey(plan) };
  };
  const client = (base: string, member: { credential: string; member: { id: string } }, outbox?: TeamWhiteboardOutboxStore) =>
    new TeamRemoteClient({ get: async () => ({ coordinatorUrl: base, credential: member.credential, memberId: member.member.id }) } as unknown as TeamConnectionStore,
      {} as TeamJoinAttemptStore, fetch, undefined, undefined, outbox);
  return { root, store, projectId, owner, editor, viewer, server, read, readOlder, send, open, add, join: join_, at, total, closing, moving, client };
}
const titles = (board: { nodes: readonly { title: string }[] }) => board.nodes.map(node => node.title).sort();
const changed = 'Whiteboard object changed. Reload before retrying.';

describe('sub-boards on the shared Whiteboard', () => {
  it('keeps boxes, columns and connections on the level they were made on, for everyone in the team', () => {
    const { open, add, send, join, read, viewer } = fixture();
    const city = add('Stadt'), machine = open('Automat');
    expect(machine).toMatchObject({ subBoard: true, planState: 'accepted', revision: 0 });
    const slot = add('Einwurf', machine.id), price = add('Preis', machine.id, 300);
    const column = send({ kind: 'create-column', title: 'Teile', x: 0, y: 400, boardId: machine.id }).section!;
    const part = send({ kind: 'create-node', title: 'Feder', x: 0, y: 0, sectionId: column.id, boardId: machine.id }).node!;
    const wallet = open('Münzfach', machine.id);
    join(city, machine); join(slot, price, 'dann');
    const whole = read();
    expect(whole).toMatchObject({ levelsEnabled: true });
    expect(titles(whiteboardLevel(whole, null))).toEqual(['Automat', 'Stadt']);
    const inner = whiteboardLevel(whole, machine.id);
    expect(titles(inner)).toEqual(['Einwurf', 'Feder', 'Münzfach', 'Preis']);
    expect(inner.edges).toMatchObject([{ sourceId: slot.id, targetId: price.id, label: 'dann' }]);
    expect(inner.sections).toMatchObject([{ id: column.id, boardId: machine.id, layout: 'column' }]);
    expect(whole.nodes.find(node => node.id === part.id)).toMatchObject({ sectionId: column.id, boardId: machine.id });
    expect(whole.nodes.find(node => node.id === wallet.id)).toMatchObject({ subBoard: true, boardId: machine.id });
    expect(() => send({ kind: 'create-node', title: 'Nein', x: 0, y: 0, subBoard: true }, viewer.credential)).toThrow('not permitted');
  });

  it('lets an editor rename, resize and place a sub-board, but only against the values the person saw', () => {
    const { open, send, at } = fixture();
    const machine = open('Automat');
    expect(() => send({ kind: 'update-node', id: machine.id, expectedRevision: 0, title: 'Blind' })).toThrow('Accepted Whiteboard');
    expect(send({ kind: 'update-node', id: machine.id, expectedRevision: 0, title: 'Fahrkartenautomat', x: 700, width: 320, base: { title: 'Automat', x: 600, width: null } }).node)
      .toMatchObject({ title: 'Fahrkartenautomat', x: 700, width: 320, subBoard: true, planState: 'accepted', revision: 1 });
    expect(() => send({ kind: 'update-node', id: machine.id, expectedRevision: 0, title: 'Zu spät', base: { title: 'Automat' } })).toThrow(changed);
    expect(() => send({ kind: 'update-node', id: machine.id, expectedRevision: 1, shape: 'note', base: { shape: 'card' } })).toThrow();
    const column = send({ kind: 'create-column', title: 'Oben', x: 0, y: 0 });
    send({ kind: 'place-node', id: machine.id, expectedRevision: 1, expectedBoardRevision: column.revision, sectionId: column.section!.id, x: 0, y: 0 });
    expect(at(machine.id)).toMatchObject({ sectionId: column.section!.id, subBoard: true });
    // A later draft above it may push it down like any other box of the column.
    expect(() => send({ kind: 'create-node', title: 'Neu', x: 0, y: 0, sectionId: column.section!.id })).not.toThrow();
  });

  it('refuses levels that are too deep and places that do not exist', () => {
    const { open, add, send, projectId, store } = fixture();
    let deepest: string | null = null;
    for (let level = 0; level < MAX_WHITEBOARD_DEPTH; level++) deepest = open('Ebene ' + level, deepest).id;
    expect(() => open('Zu tief', deepest)).toThrow('Ebenen tief');
    expect(() => add('Verloren', randomUUID())).toThrow(changed);
    expect(() => add('Verloren', add('Nur eine Box').id)).toThrow(changed);
    expect(() => send({ kind: 'create-node', title: 'Falsch', x: 0, y: 0, boardId: 'oben' })).toThrow('Invalid');
    expect(() => send({ kind: 'create-node', title: 'Falsch', x: 0, y: 0, subBoard: false as never })).toThrow('Invalid');
    // The app on the host itself must not write past the team rules.
    expect(() => createWhiteboardNode(store, { projectId, title: 'Vorbei', x: 0, y: 0, subBoard: true })).toThrow('im Team');
  });

  it('reports a change that came back too late instead of putting it on another level', () => {
    const { open, add, send, join, at, closing, read } = fixture();
    const machine = open('Automat'), city = add('Stadt'), slot = add('Einwurf', machine.id);
    const outside = send({ kind: 'create-column', title: 'Oben', x: 0, y: 0 }).section!;
    expect(() => join(city, slot)).toThrow(changed);
    expect(() => send({ kind: 'place-node', id: slot.id, expectedRevision: 0, expectedBoardRevision: read().revision, sectionId: outside.id, x: 0, y: 0 })).toThrow(changed);
    expect(() => send({ kind: 'create-node', title: 'Quer', x: 0, y: 0, boardId: machine.id, sectionId: outside.id })).toThrow(changed);
    expect(at(slot.id)).toMatchObject({ boardId: machine.id, sectionId: null, revision: 0 });
    const gone = closing(machine.id);
    send(gone);
    expect(() => add('Später', machine.id)).toThrow(changed);
    expect(() => send({ kind: 'create-column', title: 'Später', x: 0, y: 0, boardId: machine.id })).toThrow(changed);
    expect(() => send({ kind: 'change-set', changes: [{ kind: 'create-node', id: randomUUID(), title: 'Später', x: 0, y: 0, boardId: machine.id }] })).toThrow(changed);
    expect(titles(read())).toEqual(['Stadt']);
  });

  it('puts a proposal for an open sub-board on that level', () => {
    const { open, send, at } = fixture();
    const machine = open('Automat'), id = randomUUID();
    send({ kind: 'change-set', changes: [{ kind: 'create-node', id, title: 'Vorschlag', x: 0, y: 0, boardId: machine.id },
      { kind: 'update-node', id: machine.id, title: 'Kasse', base: { title: 'Automat' } }] });
    expect(at(id)).toMatchObject({ boardId: machine.id, planState: 'draft' });
    expect(at(machine.id)).toMatchObject({ title: 'Kasse', subBoard: true });
  });
});

describe('removing a shared sub-board', () => {
  it('takes the contents with it only if they are what the person saw', () => {
    const { open, add, send, join, closing, read, total } = fixture();
    const machine = open('Automat'), slot = add('Einwurf', machine.id), wallet = open('Münzfach', machine.id);
    join(slot, add('Preis', machine.id, 300)); add('Feder', wallet.id);
    const seen = closing(machine.id);
    expect(total(machine.id)).toBe(5);
    expect(() => send({ kind: 'delete-node', id: machine.id, expectedRevision: 0 })).toThrow('Accepted Whiteboard');
    add('Neu vom Kollegen', wallet.id);
    expect(() => send(seen)).toThrow(changed);
    expect(titles(read())).toHaveLength(6);
    const now = closing(machine.id), id = randomUUID(), before = read().revision;
    expect(send(now, undefined, id)).toMatchObject({ deletedId: machine.id, revision: before + 1, repeated: false });
    expect(send(now, undefined, id)).toMatchObject({ deletedId: machine.id, repeated: true });
    expect(read()).toMatchObject({ nodes: [], edges: [] });
  });

  it('never removes accepted work, a linked task or a file of the host with it', () => {
    const { store, projectId, root, open, add, send, closing, read, owner } = fixture();
    const [plan, task, file, order] = ['Plan', 'Aufgabe', 'Datei', 'Reihenfolge'].map(title => open(title)) as [{ id: string }, { id: string }, { id: string }, { id: string }];
    writeFileSync(join(root, 'notes.txt'), 'local');
    createWhiteboardNode(store, { projectId, title: 'Bestätigt', x: 0, y: 0, boardId: plan.id });
    const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Karte' });
    createWhiteboardNode(store, { projectId, title: 'Karte', x: 0, y: 0, boardId: task.id, reference: { kind: 'card', cardId: card.id }, planState: 'draft' });
    createWhiteboardNode(store, { projectId, title: 'notes', x: 0, y: 0, boardId: file.id, reference: { kind: 'file', path: 'notes.txt' }, planState: 'draft' });
    createWhiteboardEdge(store, { projectId, sourceId: order.id, targetId: plan.id });
    for (const [board, reason] of [[plan, 'Linked task'], [task, 'Linked task'], [file, 'Local attachment'], [order, 'Linked task']] as const)
      expect(() => send(closing(board.id), owner.credential), reason).toThrow(reason);
    expect(read().nodes).toHaveLength(7);
    add('Weiter', plan.id);
  });

  it('lets only a plan reviewer remove areas and lines that the team cannot edit', () => {
    const { store, projectId, open, send, closing, owner, read } = fixture();
    const machine = open('Automat');
    createWhiteboardSection(store, { projectId, title: 'Bereich', x: 0, y: 0, boardId: machine.id });
    createWhiteboardFreeLine(store, { projectId, x1: 0, y1: 0, x2: 100, y2: 0, boardId: machine.id });
    const seen = closing(machine.id);
    expect(() => send(seen)).toThrow('Accepted Whiteboard');
    send(seen, owner.credential);
    expect(read()).toMatchObject({ nodes: [], sections: [], lines: [] });
  });
});

describe('moving boxes between levels in a team', () => {
  it('moves them in one step, joins connections to the sub-board and answers a repeated command the same way', () => {
    const { open, add, join, send, moving, at, read } = fixture();
    const city = add('Stadt', null, -400), slot = add('Einwurf'), price = add('Preis', null, 300, 40), machine = open('Automat', null, 900);
    join(city, slot, 'führt zu'); join(slot, price, 'dann');
    const before = read().revision, id = randomUUID(), operation = moving({ nodeIds: [slot.id, price.id], boardId: machine.id });
    expect(send(operation, undefined, id)).toMatchObject({ revision: before + 1, changed: 2 });
    expect(send(operation, undefined, id)).toMatchObject({ repeated: true, changed: 2 });
    expect([at(slot.id), at(price.id)]).toMatchObject([{ boardId: machine.id, x: 0, y: 0 }, { boardId: machine.id, x: 300, y: 40 }]);
    expect(whiteboardLevel(read(), null).edges).toMatchObject([{ sourceId: city.id, targetId: machine.id, label: 'führt zu' }]);
    const board = randomUUID();
    send(moving({ nodeIds: [slot.id], boardId: board, newBoard: 'Münzen' }));
    expect(at(board)).toMatchObject({ title: 'Münzen', subBoard: true, boardId: machine.id });
    send(moving({ nodeIds: [slot.id], boardId: machine.id }));
    expect(at(slot.id)).toMatchObject({ boardId: machine.id });
  });

  it('changes nothing if the board is not the one from the preview', () => {
    const { open, add, join, send, moving, read, closing } = fixture();
    const slot = add('Einwurf'), price = add('Preis', null, 300), machine = open('Automat', null, 900);
    const seen = moving({ nodeIds: [slot.id], boardId: machine.id });
    join(slot, price);
    const before = read();
    expect(() => send(seen)).toThrow(changed);
    expect(read()).toEqual(before);
    const next = moving({ nodeIds: [slot.id], boardId: machine.id });
    send(closing(machine.id));
    expect(() => send(next)).toThrow(changed);
    expect(() => send({ ...next, nodeIds: 'alle' as never })).toThrow('Invalid');
    expect(() => send({ ...next, fremd: true } as never)).toThrow('Invalid');
  });

  it('leaves accepted boxes to plan reviewers and files of the host where they are', () => {
    const { store, projectId, root, open, send, moving, owner, at } = fixture();
    const machine = open('Automat', null, 900);
    const plan = createWhiteboardNode(store, { projectId, title: 'Bestätigt', x: 0, y: 0 });
    writeFileSync(join(root, 'notes.txt'), 'local');
    const file = createWhiteboardNode(store, { projectId, title: 'notes', x: 0, y: 300, reference: { kind: 'file', path: 'notes.txt' }, planState: 'draft' });
    expect(() => send(moving({ nodeIds: [plan.id], boardId: machine.id }))).toThrow('Accepted Whiteboard');
    expect(() => send(moving({ nodeIds: [file.id], boardId: machine.id }), owner.credential)).toThrow('Local attachment');
    send(moving({ nodeIds: [plan.id], boardId: machine.id }), owner.credential);
    expect(at(plan.id)).toMatchObject({ boardId: machine.id, planState: 'accepted' });
    expect(at(file.id).boardId).toBeUndefined();
  });
});

describe('an app without levels in the same team', () => {
  it('reads the main board as before and learns what lies in a sub-board', async () => {
    const { open, add, join, server, readOlder, read, client, viewer, owner, projectId, send } = fixture();
    const city = add('Stadt'), machine = open('Automat');
    send({ kind: 'update-node', id: machine.id, expectedRevision: 0, description: 'Verkauft Karten', base: { description: '' } });
    join(city, machine); join(add('Einwurf', machine.id), add('Preis', machine.id, 300)); open('Münzfach', machine.id);
    send({ kind: 'create-column', title: 'Teile', x: 0, y: 400, boardId: machine.id });
    const older = readOlder();
    expect(titles(older)).toEqual(['Automat', 'Stadt']);
    expect(older).toMatchObject({ revision: read().revision, sections: [], edges: [{ sourceId: city.id, targetId: machine.id }] });
    const box = older.nodes.find(node => node.id === machine.id)!;
    // It is locked there, so nobody writes this text back.
    expect(box).toMatchObject({ planState: 'accepted', shape: 'card', contentKind: 'plain' });
    expect(box.description).toBe('Unterboard mit 4 Elementen: Einwurf, Preis, Münzfach. Zum Öffnen Branchloom aktualisieren.\n\nVerkauft Karten');
    expect(JSON.stringify(older)).not.toMatch(/boardId|subBoard|levelsEnabled/);
    const base = await server.start();
    const wire = await (await fetch(`${base}/v1/projects/${projectId}/whiteboard`, { headers: { Authorization: 'Bearer ' + viewer.credential } })).json();
    expect(wire).toEqual(JSON.parse(JSON.stringify(older)));
    const scope = { workspaceId: owner.workspaceId, projectId }, remote = client(base, viewer);
    expect(await remote.whiteboard(scope)).toEqual(older);
    expect(await remote.whiteboard({ ...scope, levels: true })).toEqual(read());
  });

  it('cannot remove or overwrite what it does not see', () => {
    const { store, projectId, open, add, send, readOlder, read, at } = fixture();
    const machine = open('Automat'), slot = add('Einwurf', machine.id);
    const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Karte' });
    createWhiteboardNode(store, { projectId, title: 'Karte', x: 0, y: 200, boardId: machine.id, reference: { kind: 'card', cardId: card.id }, planState: 'draft' });
    const box = readOlder().nodes.find(node => node.id === machine.id)!;
    expect(() => send({ kind: 'delete-node', id: machine.id, expectedRevision: box.revision })).toThrow('Accepted Whiteboard');
    expect(() => send({ kind: 'update-node', id: machine.id, expectedRevision: box.revision, description: 'weg', base: { description: box.description } })).toThrow(changed);
    // The card has its box, only not where the older app looks. It is not placed twice.
    expect(send({ kind: 'sync-board-cards', cardIds: [card.id] })).toMatchObject({ added: 0 });
    // A change it had queued before the box went into the sub-board still arrives.
    expect(send({ kind: 'update-node', id: slot.id, expectedRevision: 0, title: 'Münzeinwurf', base: { title: 'Einwurf' } }).node).toMatchObject({ title: 'Münzeinwurf' });
    expect(at(slot.id)).toMatchObject({ boardId: machine.id });
    expect(read().nodes).toHaveLength(3);
    // New boxes of the older app go to the main board.
    expect(send({ kind: 'create-node', title: 'Zettel', x: 0, y: 0 }).node).not.toHaveProperty('boardId');
  });
});

describe('levels on the wire', () => {
  const projectId = randomUUID(), stamp = '2026-01-01T00:00:00.000Z';
  const box = (id: string, extra: object = {}) => ({ id, projectId, title: 'Box', description: '', x: 0, y: 0, width: null, height: null, shape: 'card',
    reference: null, revision: 0, planState: 'accepted', createdAt: stamp, updatedAt: stamp, ...extra });
  const board = (nodes: object[], extra: object = {}) => ({ projectId, revision: 0, nodes, edges: [], levelsEnabled: true, ...extra }) as unknown as TeamWhiteboardSnapshot;
  const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];

  it('accepts levels only as a tree inside the same answer', () => {
    expect(checkedTeamWhiteboardProjection(board([box(a, { subBoard: true }), box(b, { boardId: a })])).nodes).toMatchObject([{ subBoard: true }, { boardId: a }]);
    for (const nodes of [[box(a, { boardId: b })], [box(a), box(b, { boardId: a })], [box(a, { subBoard: true, boardId: a })],
      [box(a, { subBoard: true, boardId: b }), box(b, { subBoard: true, boardId: a })], [box(a, { subBoard: 'yes' })], [box(a, { subBoard: true, shape: 'note' })]])
      expect(() => checkedTeamWhiteboardProjection(board(nodes))).toThrow('invalid team Whiteboard');
    expect(() => checkedTeamWhiteboardProjection(board([], { levelsEnabled: 1 }))).toThrow('invalid team Whiteboard');
    const section = { id: c, projectId, title: 'Bereich', x: 0, y: 0, width: 300, height: 200, createdAt: stamp, updatedAt: stamp };
    expect(() => checkedTeamWhiteboardProjection(board([], { sections: [{ ...section, boardId: a }] }))).toThrow('invalid team Whiteboard');
  });

  it('ignores them from a host that does not offer levels', () => {
    const flat = checkedTeamWhiteboardProjection(board([box(a, { subBoard: true }), box(b, { boardId: a })], { levelsEnabled: undefined }));
    expect(JSON.stringify(flat)).not.toMatch(/boardId|subBoard|levelsEnabled/);
  });

  it('keeps queued changes with levels through a restart and marks one that no longer fits', async () => {
    const { root, server, client, editor, owner, projectId, open, add, closing, send, moving } = fixture();
    const cipher = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (value: string) => Buffer.from(value).reverse(),
      decryptStringAsync: async (value: Buffer) => ({ result: value.reverse().toString(), shouldReEncrypt: false }) };
    const scope = { workspaceId: owner.workspaceId, projectId }, machine = open('Automat', null, 900), slot = add('Einwurf');
    const move = moving({ nodeIds: [slot.id], boardId: machine.id }), remove = closing(machine.id), id = randomUUID();
    const filter = { ...scope, memberId: editor.member.id }, outbox = new TeamWhiteboardOutboxStore(root, cipher);
    await expect(client('http://127.0.0.1:9', editor, outbox).mutateWhiteboard({ ...scope, mutationId: id, operation: move })).rejects.toThrow();
    const again = new TeamWhiteboardOutboxStore(root, cipher);
    expect(await again.list(filter)).toMatchObject([{ mutationId: id, operation: move, state: 'uncertain' }]);
    const remote = client(await server.start(), editor, again);
    expect(await remote.mutateWhiteboard({ ...scope, mutationId: id, operation: move })).toMatchObject({ changed: 1 });
    expect(await again.list(filter)).toEqual([]);
    // Meanwhile the box is in there. Removing the board as it looked before is not what the person decided.
    await expect(remote.mutateWhiteboard({ ...scope, mutationId: randomUUID(), operation: remove })).rejects.toThrow('changed');
    expect(await again.list(filter)).toMatchObject([{ state: 'conflict', operation: remove }]);
    send(closing(machine.id));
  });
});
