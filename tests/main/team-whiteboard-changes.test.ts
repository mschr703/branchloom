import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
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
import { checkedTeamWhiteboardProjection, checkedTeamWhiteboardReceipt } from '../../src/main/team-whiteboard-projection';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember } from '../../src/main/team-workspace';
import { createWhiteboardNode } from '../../src/main/whiteboard';
import type { TeamWhiteboardOperation } from '../../src/shared/team-whiteboard';
import type { WhiteboardChange } from '../../src/shared/whiteboard-changes';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-changes-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  const projectId = store.createProject({ name: 'Automat', path: root }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  const invite = (role: 'editor' | 'viewer') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, role, projectId).secret, role);
  const editor = invite('editor');
  const server = new TeamCoordinatorHttp(store);
  onTestFinished(async () => {
    await server.close();
    if (store.db.open) store.close();
    rmSync(root, { recursive: true, force: true });
  });
  const board = () => readTeamWhiteboard(store, { projectId, credential: owner.credential });
  const send = (operation: unknown, credential = editor.credential, mutationId = randomUUID()) =>
    applyTeamWhiteboardMutation(store, { credential, projectId, operation, mutationId });
  const add = (title: string, x = 0, sectionId?: string) => send({ kind: 'create-node', title, x, y: 0, ...(sectionId && { sectionId }) }).node!;
  const line = (sourceId: string, targetId: string) => send({ kind: 'create-edge', sourceId, targetId }).edge!;
  const find = (id: string) => board().nodes.find(item => item.id === id);
  const outbox = () => new TeamWhiteboardOutboxStore(root, { isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async value => Buffer.from(value).reverse(),
    decryptStringAsync: async value => ({ result: value.reverse().toString(), shouldReEncrypt: false }) });
  const scope = { projectId, workspaceId: owner.workspaceId };
  const client = (coordinatorUrl: string, who: { memberId: string; credential: string }, request: typeof fetch = fetch) =>
    new TeamRemoteClient({ get: async () => ({ ...scope, coordinatorUrl, ...who }) } as unknown as TeamConnectionStore,
      {} as TeamJoinAttemptStore, request, undefined, undefined, outbox());
  return { store, projectId, owner, editor, invite, server, board, send, add, line, find, client, scope };
}
const set = (...changes: WhiteboardChange[]) => ({ kind: 'change-set' as const, changes });
const move = (node: { id: string; x: number; y: number }, x: number, y: number): WhiteboardChange =>
  ({ kind: 'update-node', id: node.id, base: { x: node.x, y: node.y }, x, y });

describe('a set of team Whiteboard edits', () => {
  it('is saved as one draft step for everybody and answers a repeated request once', () => {
    const { board, send, add, line, find } = fixture();
    const slot = add('Einwurf'), price = add('Preis', 300), output = add('Ausgabe', 600);
    const old = line(slot.id, output.id);
    const before = board();
    expect(before.changeSetsEnabled).toBe(true);
    const change = randomUUID(), mutationId = randomUUID();
    const operation = set(move(price, 0, 200), { kind: 'create-node', id: change, title: 'Rückgeld', x: 300, y: 200 },
      { kind: 'create-edge', id: randomUUID(), sourceId: price.id, targetId: change, label: 'zu viel' },
      { kind: 'delete-edge', id: old.id, expectedUpdatedAt: old.updatedAt },
      { kind: 'delete-node', id: output.id, expectedUpdatedAt: output.updatedAt });
    const receipt = send(operation, undefined, mutationId);
    expect(receipt).toEqual({ projectId: before.projectId, revision: before.revision + 1, repeated: false, changed: 5 });
    expect(find(price.id)).toMatchObject({ x: 0, y: 200, revision: 1, planState: 'draft' });
    expect(find(change)).toMatchObject({ title: 'Rückgeld', planState: 'draft', revision: 0 });
    expect(find(output.id)).toBeUndefined();
    expect(board().edges).toMatchObject([{ sourceId: price.id, targetId: change, label: 'zu viel', planState: 'draft' }]);
    expect(send(operation, undefined, mutationId)).toEqual({ ...receipt, repeated: true });
    expect(() => send(set(move(slot, 9, 9)), undefined, mutationId)).toThrow('already used');
    expect(board().revision).toBe(before.revision + 1);
  });

  it('combines with a different edit of the same box and refuses the same one as a whole', () => {
    const { board, send, add, find, owner } = fixture();
    const slot = add('Einwurf'), price = add('Preis', 300);
    send({ kind: 'update-node', id: price.id, expectedRevision: 0, title: 'Preis prüfen' }, owner.credential);
    send(set(move(price, 0, 200)));
    expect(find(price.id)).toMatchObject({ title: 'Preis prüfen', x: 0, y: 200 });
    const before = board();
    expect(() => send(set(move(slot, 40, 40), move(price, 80, 80)))).toThrow('changed');
    expect(board()).toEqual(before);
  });

  it('leaves accepted work, attachments, linked tasks and column places alone', () => {
    const { store, projectId, board, send, add, line, invite } = fixture();
    const slot = add('Einwurf'), price = add('Preis', 300), output = add('Ausgabe', 600);
    const edge = line(price.id, output.id);
    const column = send({ kind: 'create-column', title: 'Ablauf', x: 900, y: 0 }).section!;
    const member = add('Schritt', 900, column.id);
    const file = createWhiteboardNode(store, { projectId, title: 'Datei', x: 0, y: 600, reference: null, materialUrl: 'https://example.com/a', planState: 'draft' });
    const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Aufgabe' });
    send({ kind: 'sync-board-cards', cardIds: [card.id] });
    const linked = board().nodes.find(item => item.reference?.kind === 'card')!;
    store.db.prepare("UPDATE whiteboard_nodes SET plan_state = 'accepted' WHERE id = ?").run(price.id);
    store.db.prepare("UPDATE whiteboard_edges SET plan_state = 'accepted' WHERE id = ?").run(edge.id);
    const before = board();
    const first = move(slot, 40, 40);
    const refused: Array<[WhiteboardChange | Record<string, unknown>, string]> = [
      [move(price, 0, 200), 'changed'], [{ kind: 'delete-edge', id: edge.id, expectedUpdatedAt: before.edges[0]!.updatedAt }, 'changed'],
      [move(file, 0, 0), 'attachment'], [move(before.nodes.find(item => item.id === member.id)!, 0, 0), 'Invalid'],
      [{ kind: 'update-node', id: linked.id, base: { title: linked.title }, title: 'Anders' }, 'Invalid'],
      [{ kind: 'create-node', id: randomUUID(), title: 'Neu', x: 0, y: 0, sectionId: randomUUID() }, 'changed'],
      [{ kind: 'create-node', id: randomUUID(), title: 'Neu', x: 0, y: 0, planState: 'accepted' }, 'Invalid'],
      [{ kind: 'create-section', id: randomUUID(), title: 'Neu', x: 0, y: 0 }, 'Invalid'],
      [{ kind: 'approve', id: randomUUID() }, 'Invalid'], [move({ id: randomUUID(), x: 0, y: 0 }, 1, 1), 'changed']];
    for (const [change, reason] of refused)
      expect(() => send({ kind: 'change-set', changes: [first, change] }), JSON.stringify(change)).toThrow(reason);
    expect(() => send({ ...set(first), approve: true })).toThrow('Invalid');
    expect(() => send(set())).toThrow('Invalid');
    expect(() => send(set(first), invite('viewer').credential)).toThrow('not permitted');
    expect(board()).toEqual(before);
  });

  it('reaches a second account only after saving and survives a lost answer, long texts and a newer board', async () => {
    const { server, owner, editor, client, scope, add, board, find, store } = fixture();
    const slot = add('Einwurf');
    const url = await server.start();
    const editing = { memberId: editor.member.id, credential: editor.credential };
    const second = client(url, { memberId: owner.owner.id, credential: owner.credential });
    const operation: TeamWhiteboardOperation = set(...Array.from({ length: 24 }, (_, i): WhiteboardChange =>
      ({ kind: 'create-node', id: randomUUID(), title: 'Schritt ' + (i + 1), description: 'ü'.repeat(1_000), x: i * 300, y: 300 })));
    const command = { ...scope, mutationId: randomUUID(), operation };
    const lost = client(url, editing, async (target, init) => { await (await fetch(target, init)).arrayBuffer(); throw new Error('Dropped receipt'); });
    expect((await second.whiteboard(scope)).nodes).toHaveLength(1);
    await expect(lost.mutateWhiteboard(command)).rejects.toThrow();
    // A restarted client still knows the exact command and sends it only once.
    const restarted = client(url, editing);
    expect(await restarted.pendingWhiteboardMutations(scope)).toMatchObject([{ mutationId: command.mutationId, state: 'uncertain' }]);
    expect(await restarted.mutateWhiteboard(command)).toMatchObject({ repeated: true, changed: 24 });
    expect(await restarted.pendingWhiteboardMutations(scope)).toEqual([]);
    expect((await second.whiteboard(scope)).nodes).toHaveLength(25);

    const stale = { ...scope, mutationId: randomUUID(), operation: set(move(slot, 10, 10)) };
    await second.mutateWhiteboard({ ...scope, mutationId: randomUUID(), operation: set(move(slot, 500, 0)) });
    await expect(restarted.mutateWhiteboard(stale)).rejects.toThrow('Reload before retrying');
    expect(await restarted.pendingWhiteboardMutations(scope)).toMatchObject([{ mutationId: stale.mutationId, state: 'conflict' }]);
    expect(find(slot.id)).toMatchObject({ x: 500 });

    const before = board();
    revokeTeamMember(store.db, owner.credential, editor.member.id);
    await expect(restarted.mutateWhiteboard({ ...scope, mutationId: randomUUID(), operation: set(move(find(slot.id)!, 0, 0)) })).rejects.toMatchObject({ status: 401 });
    expect(board()).toEqual(before);
  });

  it('is offered only by hosts that announce it and checks their answer', () => {
    const { board, add, send, projectId } = fixture();
    const operation = set(move(add('Einwurf'), 40, 40));
    const receipt = send(operation);
    expect(checkedTeamWhiteboardProjection(board()).changeSetsEnabled).toBe(true);
    expect(checkedTeamWhiteboardProjection({ ...board(), changeSetsEnabled: undefined })).not.toHaveProperty('changeSetsEnabled');
    expect(() => checkedTeamWhiteboardProjection({ ...board(), changeSetsEnabled: 'yes' as unknown as true })).toThrow();
    expect(checkedTeamWhiteboardReceipt(receipt, projectId, operation)).toEqual(receipt);
    for (const changed of [undefined, 0, 2]) expect(() => checkedTeamWhiteboardReceipt({ ...receipt, changed }, projectId, operation)).toThrow('invalid');
  });

  it('puts an open card of the project beside its other boxes, for everybody', async () => {
    const { store, projectId, board, send, add, editor, invite, server, client, scope } = fixture();
    const columnId = store.snapshot(projectId).columns[0]!.id, card = store.createCard({ projectId, columnId, title: 'Automat bauen', description: 'Geheim.' });
    const slot = add('Einwurf'), id = randomUUID();
    const box = (extra: object = {}): WhiteboardChange => ({ kind: 'create-node', id, title: 'Anderer Titel', x: 0, y: 200, cardId: card.id, ...extra });
    expect(board().cardBoxesEnabled).toBe(true);
    expect(checkedTeamWhiteboardProjection({ ...board(), cardBoxesEnabled: undefined })).not.toHaveProperty('cardBoxesEnabled');
    expect(() => checkedTeamWhiteboardProjection({ ...board(), cardBoxesEnabled: 'yes' as unknown as true })).toThrow();
    const url = await server.start(), viewer = invite('viewer');
    const as = ({ member, credential }: typeof viewer) => client(url, { memberId: member.id, credential });
    await as(editor).mutateWhiteboard({ ...scope, mutationId: randomUUID(), operation: set(box(), { kind: 'create-edge', id: randomUUID(), sourceId: slot.id, targetId: id }) });
    const seen = await as(viewer).whiteboard(scope);
    expect(seen.nodes.find(node => node.id === id)).toMatchObject({ title: 'Automat bauen', description: '', linkedTask: { cardId: card.id, columnId }, planState: 'draft' });
    expect(JSON.stringify(seen)).not.toContain('Geheim');
    // Somebody else has placed or archived it since.
    expect(() => send(set(box({ id: randomUUID() })))).toThrow('changed');
    const old = store.createCard({ projectId, columnId, title: 'Alt' });
    store.setCardArchived({ id: old.id, archived: true });
    expect(() => send(set({ kind: 'create-node', id: randomUUID(), title: 'Neu', x: 0, y: 0 }, box({ id: randomUUID(), cardId: old.id })))).toThrow('changed');
    expect(() => send(set(box({ id: randomUUID(), description: 'Text' })))).toThrow('Invalid');
    expect(() => send({ kind: 'create-node', title: 'Einzeln', x: 0, y: 0, cardId: card.id })).toThrow('Invalid');
    expect(board().nodes).toHaveLength(2);
  });

  it('brings new columns for its cards, for everybody and only as a whole', async () => {
    const { store, projectId, board, send, editor, invite, server, client, scope } = fixture();
    const columnId = store.snapshot(projectId).columns[0]!.id, cards = ['Rechnung', 'Mahnung', 'Anmeldung'].map(title => store.createCard({ projectId, columnId, title }));
    const [pay, account] = [randomUUID(), randomUUID()], shop = send({ kind: 'create-node', title: 'Shop', x: 900, y: 0, subBoard: true }).node!;
    const column = (id: string, title: string, extra: object = {}): WhiteboardChange => ({ kind: 'create-section', id, title, x: 40, y: 200, layout: 'column', ...extra });
    const box = (card: { id: string; title: string }, extra: object): WhiteboardChange => ({ kind: 'create-node', id: randomUUID(), title: card.title, x: 0, y: 0, cardId: card.id, ...extra });
    expect(board().columnSetsEnabled).toBe(true);
    expect(checkedTeamWhiteboardProjection(board()).columnSetsEnabled).toBe(true);
    expect(checkedTeamWhiteboardProjection({ ...board(), columnSetsEnabled: undefined })).not.toHaveProperty('columnSetsEnabled');
    expect(() => checkedTeamWhiteboardProjection({ ...board(), columnSetsEnabled: 'yes' as unknown as true })).toThrow();
    const url = await server.start(), viewer = invite('viewer'), before = board();
    const as = ({ member, credential }: typeof viewer) => client(url, { memberId: member.id, credential });
    const operation = set(column(pay, 'Bezahlen'), column(account, 'Konto', { boardId: shop.id }),
      box(cards[0]!, { sectionId: pay }), box(cards[1]!, { sectionId: pay, y: 400 }), box(cards[2]!, { sectionId: account, boardId: shop.id }));
    const { revision, ...receipt } = await as(editor).mutateWhiteboard({ ...scope, mutationId: randomUUID(), operation });
    expect({ revision, ...receipt }).toEqual({ projectId, revision: before.revision + 1, repeated: false, changed: 5 });
    const seen = await as(viewer).whiteboard({ ...scope, levels: true });
    const made = new Map(seen.sections!.map(section => [section.id, section]));
    expect(made.get(pay)).toMatchObject({ title: 'Bezahlen', layout: 'column' });
    expect(made.get(account)).toMatchObject({ title: 'Konto', layout: 'column', boardId: shop.id });
    expect(seen.nodes.filter(node => node.sectionId === pay).map(node => node.title)).toEqual(['Rechnung', 'Mahnung']);
    expect(seen.nodes.find(node => node.sectionId === account)).toMatchObject({ title: 'Anmeldung', boardId: shop.id });
    // They are columns of the team, so everyone can go on with them.
    const { updatedAt } = made.get(pay)!;
    expect(send({ kind: 'update-column', id: pay, expectedUpdatedAt: updatedAt, title: 'Kasse' }).section).toMatchObject({ title: 'Kasse' });

    const saved = readTeamWhiteboard(store, { projectId, credential: editor.credential, levels: true }), late = randomUUID();
    // The card has a place by now, the sub-board is gone, the column exists already.
    expect(() => send(set(column(late, 'Spät'), box(cards[0]!, { sectionId: late })))).toThrow('changed');
    expect(() => send(set(column(late, 'Spät', { boardId: randomUUID() })))).toThrow('changed');
    expect(() => send(set(column(pay, 'Noch einmal')))).toThrow('changed');
    expect(() => send(set(column(late, 'Bereich', { layout: undefined })))).toThrow('Invalid');
    expect(() => send(set(column(late, 'Spät')), viewer.credential)).toThrow('not permitted');
    expect(readTeamWhiteboard(store, { projectId, credential: editor.credential, levels: true })).toEqual(saved);
  });

  it('brings new whiteboards with their boxes, for everybody and only as a whole', () => {
    const { store, projectId, board, send, add, editor, invite } = fixture();
    expect(checkedTeamWhiteboardProjection(board()).boardSetsEnabled).toBe(true);
    expect(checkedTeamWhiteboardProjection({ ...board(), boardSetsEnabled: undefined })).not.toHaveProperty('boardSetsEnabled');
    expect(() => checkedTeamWhiteboardProjection({ ...board(), boardSetsEnabled: 1 as unknown as true })).toThrow();
    const start = add('Startseite'), [till, bill, pay, slip] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()], viewer = invite('viewer');
    const inside = (id: string, title: string, boardId: string, extra: object = {}): WhiteboardChange => ({ kind: 'create-node', id, title, x: 40, y: 40, boardId, ...extra });
    // The order of the set does not matter.
    const operation = set(inside(slip, 'Beleg', bill), inside(pay, 'Zahlung', till), inside(bill, 'Rechnung', till, { subBoard: true }),
      { kind: 'create-node', id: till, title: 'Kasse', x: 0, y: 300, subBoard: true }, { kind: 'create-edge', id: randomUUID(), sourceId: start.id, targetId: till });
    const whole = () => readTeamWhiteboard(store, { projectId, credential: viewer.credential, levels: true }), before = whole();
    expect(() => send(operation, viewer.credential)).toThrow('not permitted');
    expect(() => send(set(inside(pay, 'Zahlung', randomUUID()), { kind: 'create-node', id: till, title: 'Kasse', x: 0, y: 300, subBoard: true }))).toThrow('changed');
    expect(whole()).toEqual(before);
    expect(send(operation, editor.credential)).toMatchObject({ changed: 5 });
    const after = new Map(whole().nodes.map(node => [node.id, node]));
    expect(after.get(till)).toMatchObject({ title: 'Kasse', subBoard: true, planState: 'accepted' });
    expect(after.get(bill)).toMatchObject({ boardId: till, subBoard: true });
    expect([after.get(pay), after.get(slip)]).toMatchObject([{ boardId: till, planState: 'draft' }, { boardId: bill, planState: 'draft' }]);
    // An app that does not know whiteboards inside sees one box.
    expect(board().nodes.map(node => node.title).toSorted()).toEqual(['Kasse', 'Startseite']);
  });

  it('keeps new columns within what one answer may carry', () => {
    const { store, send, board } = fixture();
    store.db.transaction(() => { for (let i = 0; i < 100; i++) send({ kind: 'create-column', title: 'Spalte ' + i, x: i * 400, y: 0 }); })();
    const before = board();
    expect(() => send(set({ kind: 'create-section', id: randomUUID(), title: 'Zu viel', x: 0, y: 900, layout: 'column' }))).toThrow('At most 100');
    expect(board()).toEqual(before);
  });
});
