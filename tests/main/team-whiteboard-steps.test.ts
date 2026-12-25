import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { applyTeamWhiteboardMutation, readTeamWhiteboard } from '../../src/main/team-whiteboard';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import { createWhiteboardNode } from '../../src/main/whiteboard';
import { whiteboardMoveKey, whiteboardMovePlan, type WhiteboardMovePlan } from '../../src/shared/whiteboard-move';
import type { TeamWhiteboardMutationResult, TeamWhiteboardOperation, TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';
import { NO_TEAM_STEPS, rememberTeamStep, teamStepOperation, teamWhiteboardStep, tookTeamStep, type TeamStepDirection } from '../../src/shared/team-whiteboard-steps';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-steps-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const projectId = store.createProject({ name: 'Automat', path: root }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  const member = (name: string) => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor', projectId).secret, name).credential;
  const me = member('Ada'), other = member('Ben');
  const board = () => readTeamWhiteboard(store, { projectId, credential: me, levels: true });
  const send = (operation: unknown, credential = other, mutationId = randomUUID()) =>
    applyTeamWhiteboardMutation(store, { credential, projectId, operation, mutationId });
  let steps = NO_TEAM_STEPS, clock = 0;
  const act = (operation: TeamWhiteboardOperation): TeamWhiteboardMutationResult => {
    const before = board(), id = randomUUID(), result = send(operation, me, id);
    clock += 60_000;
    steps = rememberTeamStep(steps, teamWhiteboardStep(operation, before, result, id), clock);
    return result;
  };
  const take = (direction: TeamStepDirection): boolean => {
    const step = steps[direction].at(-1);
    const operation = step && teamStepOperation(step, direction, board());
    if (!operation) return false;
    const id = randomUUID();
    send(operation, me, id);
    steps = tookTeamStep(steps, direction, operation, id);
    return true;
  };
  const picture = ({ nodes, edges, sections }: TeamWhiteboardSnapshot = board()) => ({
    nodes: nodes.map(({ id, title, description, x, y, width, height, shape, sectionId }) => ({ id, title, description, x, y, width, height, shape, sectionId }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    edges: edges.map(({ id, sourceId, targetId, label, lineStyle, endMarker }) => ({ id, sourceId, targetId, label, lineStyle, endMarker }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    columns: sections!.map(({ id, title, x, y, width, height }) => ({ id, title, x, y, width, height })),
  });
  const node = (id: string) => board().nodes.find(item => item.id === id)!;
  const add = (title: string, x = 0, sectionId?: string) => send({ kind: 'create-node', title, x, y: 0, ...(sectionId && { sectionId }) }).node!;
  return { store, projectId, board, send, act, take, picture, node, add, steps: () => steps };
}

describe('taking back own edits on the team Whiteboard', () => {
  it('restores each earlier picture in turn and repeats it', () => {
    const { act, take, picture, node, add, board, steps } = fixture();
    const price = add('Preis'), output = add('Ausgabe', 300);
    const pictures = [picture()];
    const act2 = (operation: TeamWhiteboardOperation) => { const result = act(operation); pictures.push(picture()); return result; };
    const slot = act2({ kind: 'create-node', title: ' Einwurf ', description: 'Nur Münzen', x: 0, y: 200, shape: 'step' }).node!;
    act2({ kind: 'update-node', id: price.id, expectedRevision: 0, title: 'Preis prüfen', base: { title: 'Preis' } });
    act2({ kind: 'update-node', id: price.id, expectedRevision: 1, x: -40, y: 8, width: 300, height: 120 });
    const edge = act2({ kind: 'create-edge', sourceId: slot.id, targetId: price.id, label: 'dann' }).edge!;
    act2({ kind: 'update-edge', id: edge.id, expectedRevision: 0, label: 'danach', lineStyle: 'dashed' });
    const second = act2({ kind: 'create-edge', sourceId: price.id, targetId: output.id }).edge!;
    act2({ kind: 'delete-edge', id: second.id, expectedRevision: 0 });
    act2({ kind: 'delete-node', id: slot.id, expectedRevision: node(slot.id).revision });
    const extra = randomUUID();
    act2({ kind: 'change-set', changes: [
      { kind: 'update-node', id: price.id, base: { x: -40, description: '' }, x: 60, description: 'Wechselgeld' },
      { kind: 'create-node', id: extra, title: 'Rückgeld', x: 0, y: 300 },
      { kind: 'create-edge', id: randomUUID(), sourceId: price.id, targetId: extra, label: 'zu viel' },
      { kind: 'delete-node', id: output.id, expectedUpdatedAt: node(output.id).updatedAt }] });
    expect(board().edges).toHaveLength(1);
    for (let round = 0; round < 2; round++) {
      for (const expected of pictures.slice(0, -1).reverse()) { expect(take('undo')).toBe(true); expect(picture()).toEqual(expected); }
      expect(take('undo')).toBe(false);
      for (const expected of pictures.slice(1)) { expect(take('redo')).toBe(true); expect(picture()).toEqual(expected); }
      expect(steps().redo).toHaveLength(0);
    }
  });

  it('puts boxes back into the same place of a column, whichever way they went', () => {
    const { act, take, picture, node, add, board, send } = fixture();
    const [first, second] = ['Offen', 'Fertig'].map((title, i) => send({ kind: 'create-column', title, x: i * 500, y: 0 }).section!) as [{ id: string }, { id: string }];
    const [a, b, c] = ['A', 'B', 'C'].map(title => add(title, 0, first.id)) as [{ id: string }, { id: string }, { id: string }];
    const free = add('Frei', -400);
    send({ kind: 'update-node', id: b.id, expectedRevision: node(b.id).revision, height: 200 });
    const place = (id: string, sectionId: string | null, x: number, y: number) => act({ kind: 'place-node', id, sectionId, x, y,
      expectedRevision: node(id).revision, expectedBoardRevision: board().revision });
    const moves: Array<() => unknown> = [
      () => place(c.id, first.id, 0, node(a.id).y), () => place(c.id, first.id, 0, node(b.id).y + 1), () => place(a.id, first.id, 0, node(b.id).y + 1),
      () => place(b.id, second.id, 500, 60), () => place(b.id, null, 40, 900), () => place(free.id, first.id, 0, 0),
      () => act({ kind: 'create-node', title: 'Neu', x: 0, y: 0, sectionId: first.id }),
      () => act({ kind: 'delete-node', id: a.id, expectedRevision: node(a.id).revision }),
      () => act({ kind: 'update-column', id: first.id, expectedUpdatedAt: board().sections!.find(item => item.id === first.id)!.updatedAt, x: 90, y: 40, title: 'Später' }),
    ];
    const pictures = [picture()];
    for (const move of moves) { move(); pictures.push(picture()); }
    for (const expected of pictures.slice(0, -1).reverse()) { expect(take('undo')).toBe(true); expect(picture()).toEqual(expected); }
    for (const expected of pictures.slice(1)) { expect(take('redo')).toBe(true); expect(picture()).toEqual(expected); }
  });

  it('leaves the newer work of others alone', () => {
    const { act, take, picture, node, add, send, board } = fixture();
    const price = add('Preis'), output = add('Ausgabe', 300);
    act({ kind: 'update-node', id: price.id, expectedRevision: 0, title: 'Preis prüfen' });
    // Another field and another box do not matter, the same words do.
    send({ kind: 'update-node', id: price.id, expectedRevision: 1, x: 80 });
    send({ kind: 'update-node', id: output.id, expectedRevision: 0, title: 'Ware' });
    expect(take('undo')).toBe(true);
    expect(node(price.id)).toMatchObject({ title: 'Preis', x: 80 });
    send({ kind: 'update-node', id: price.id, expectedRevision: node(price.id).revision, title: 'Betrag' });
    expect(take('redo')).toBe(false);

    const slot = act({ kind: 'create-node', title: 'Einwurf', x: 0, y: 200 }).node!;
    send({ kind: 'create-edge', sourceId: slot.id, targetId: price.id });
    const connected = picture();
    expect(take('undo')).toBe(false);
    expect(picture()).toEqual(connected);

    act({ kind: 'delete-node', id: slot.id, expectedRevision: 0 });
    send({ kind: 'delete-node', id: price.id, expectedRevision: node(price.id).revision });
    // The box could return, the connection to the box that is gone could not.
    expect(take('undo')).toBe(false);
    expect(board().nodes.map(item => item.title)).toEqual(['Ware']);
  });

  it('is checked again by the host when the picture on this device is older', () => {
    const { act, add, send, board, steps, picture } = fixture();
    const price = add('Preis');
    act({ kind: 'update-node', id: price.id, expectedRevision: 0, title: 'Preis prüfen' });
    const old = board();
    send({ kind: 'update-node', id: price.id, expectedRevision: 1, title: 'Betrag' });
    const expected = picture();
    const operation = teamStepOperation(steps().undo.at(-1)!, 'undo', old)!;
    expect(() => send(operation)).toThrow('changed');
    expect(picture()).toEqual(expected);
  });

  it('ends with an edit that it cannot restore and keeps a typed text together', () => {
    const { store, projectId, act, take, add, send, steps, board, node } = fixture();
    const price = add('Preis');
    act({ kind: 'update-node', id: price.id, expectedRevision: 0, x: 10 });
    const list = createWhiteboardNode(store, { projectId, title: 'Liste', x: 300, y: 0, shape: 'note', planState: 'draft', contentKind: 'checklist',
      checklistItems: [{ id: randomUUID(), text: 'Münzen', done: false }] });
    expect(node(list.id).checklistItems).toHaveLength(1);
    expect(steps().undo).toHaveLength(1);
    act({ kind: 'delete-node', id: list.id, expectedRevision: node(list.id).revision });
    expect(steps()).toEqual(NO_TEAM_STEPS);

    const column = act({ kind: 'create-column', title: 'Offen', x: 0, y: 0 }).section!;
    expect(take('undo')).toBe(true);
    expect(board().sections).toEqual([]);
    // It would return under another identity, so later steps could not find it.
    expect(take('redo')).toBe(false);
    const kept = act({ kind: 'create-column', title: 'Offen', x: 0, y: 0 }).section!;
    expect(kept.id).not.toBe(column.id);
    act({ kind: 'create-node', title: 'Neu', x: 0, y: 0, sectionId: kept.id });
    act({ kind: 'delete-column', id: kept.id, expectedUpdatedAt: board().sections![0]!.updatedAt });
    expect(steps()).toEqual(NO_TEAM_STEPS);

    const typed = (title: string, base: string, at: number, now = steps()) => {
      const before = board(), operation: TeamWhiteboardOperation = { kind: 'update-node', id: price.id, expectedRevision: node(price.id).revision, title, base: { title: base } };
      return rememberTeamStep(now, teamWhiteboardStep(operation, before, send(operation), randomUUID()), at);
    };
    let now = typed('Preis p', 'Preis', 0);
    now = typed('Preis prüfen', 'Preis p', 1_500, now);
    expect(now.undo).toHaveLength(1);
    expect(typed('Preis prüfen.', 'Preis prüfen', 5_000, now).undo).toHaveLength(2);
    expect(teamStepOperation(now.undo[0]!, 'redo', { ...board(), nodes: board().nodes.map(item => item.id === price.id ? { ...item, title: 'Preis' } : item) }))
      .toMatchObject({ kind: 'change-set', changes: [{ base: { title: 'Preis' }, title: 'Preis prüfen' }] });
  });

  it('keeps nothing for an edit that changed nothing, and no more than fifty steps', () => {
    const { act, add, steps, board } = fixture();
    const price = add('Preis');
    act({ kind: 'update-node', id: price.id, expectedRevision: 0, title: 'Preis' });
    expect(steps()).toEqual(NO_TEAM_STEPS);
    let now = steps();
    const step = teamWhiteboardStep({ kind: 'update-node', id: price.id, expectedRevision: 1, x: 5 }, board(),
      { projectId: price.projectId, revision: 9, repeated: false, node: { ...price, x: 5 } }, randomUUID());
    for (let i = 0; i < 60; i++) now = rememberTeamStep(now, step, i * 60_000);
    expect(now.undo).toHaveLength(50);
    expect(rememberTeamStep(tookTeamStep(now, 'undo', { kind: 'change-set', changes: [] }, randomUUID()), step, 0).redo).toEqual([]);
  });

  it('is not offered for a set that would no longer fit into one request', () => {
    const { board, add } = fixture();
    const boxes = Array.from({ length: 30 }, (_, i) => ({ ...add('Box ' + i), description: 'x'.repeat(2_000) }));
    const before = { ...board(), nodes: boxes };
    expect(teamWhiteboardStep({ kind: 'change-set', changes: boxes.map(item => ({ kind: 'delete-node', id: item.id, expectedUpdatedAt: item.updatedAt })) },
      before, { projectId: before.projectId, revision: 9, repeated: false, changed: 30 }, randomUUID())).toBeNull();
  });
});

describe('steps on a sub-board', () => {
  const inside = (boardId: string) => ({ kind: 'create-node' as const, title: 'Automat', x: 600, y: 0, subBoard: true as const, ...(boardId && { boardId }) });

  it('brings a removed box back to the level it was on', () => {
    const { act, take, send, node, board } = fixture();
    const machine = send(inside('')).node!;
    const slot = send({ kind: 'create-node', title: 'Einwurf', x: 40, y: 0, boardId: machine.id }).node!;
    const price = send({ kind: 'create-node', title: 'Preis', x: 340, y: 0, boardId: machine.id }).node!;
    send({ kind: 'create-edge', sourceId: slot.id, targetId: price.id, label: 'dann' });
    act({ kind: 'delete-node', id: slot.id, expectedRevision: 0 });
    expect(take('undo')).toBe(true);
    expect(node(slot.id)).toMatchObject({ title: 'Einwurf', boardId: machine.id });
    expect(board().edges).toMatchObject([{ sourceId: slot.id, targetId: price.id, label: 'dann' }]);
    expect(take('redo')).toBe(true);
    expect(node(slot.id)).toBeUndefined();
  });

  it('takes back an own new box on a level, but not after it was moved to another one', () => {
    const { store, act, take, send, node } = fixture();
    const machine = send(inside('')).node!;
    const slot = act({ kind: 'create-node', title: 'Einwurf', x: 40, y: 0, boardId: machine.id }).node!;
    expect(take('undo')).toBe(true);
    expect(node(slot.id)).toBeUndefined();
    expect(take('redo')).toBe(true);
    expect(node(slot.id)).toMatchObject({ boardId: machine.id });
    store.db.prepare('UPDATE whiteboard_nodes SET board_id = NULL WHERE id = ?').run(slot.id);
    expect(take('undo')).toBe(false);
    expect(node(slot.id)).toBeDefined();
  });

  it('does not bring a box back to a level that is gone', () => {
    const { act, take, send, board } = fixture();
    const machine = send(inside('')).node!;
    const slot = send({ kind: 'create-node', title: 'Einwurf', x: 40, y: 0, boardId: machine.id }).node!;
    act({ kind: 'delete-node', id: slot.id, expectedRevision: 0 });
    send({ kind: 'delete-board', id: machine.id, expectedRevision: 0, contents: 0 });
    expect(take('undo')).toBe(false);
    expect(board().nodes).toEqual([]);
  });

  it('removes an own new sub-board while it is empty and unconnected', () => {
    const { act, take, send, node, steps } = fixture();
    const first = act(inside('')).node!;
    expect(take('undo')).toBe(true);
    expect(node(first.id)).toBeUndefined();
    expect(take('redo')).toBe(true);
    expect(node(first.id)).toMatchObject({ title: 'Automat', subBoard: true, x: 600 });
    expect(take('undo')).toBe(true);
    expect(steps().undo).toEqual([]);

    const second = act(inside('')).node!;
    const note = send({ kind: 'create-node', title: 'Einwurf', x: 40, y: 0, boardId: second.id }).node!;
    expect(take('undo')).toBe(false);
    send({ kind: 'delete-node', id: note.id, expectedRevision: 0 });
    const beside = send({ kind: 'create-node', title: 'Stadt', x: 0, y: 0 }).node!;
    const line = send({ kind: 'create-edge', sourceId: beside.id, targetId: second.id }).edge!;
    expect(take('undo')).toBe(false);
    send({ kind: 'delete-edge', id: line.id, expectedRevision: 0 });
    expect(take('undo')).toBe(true);
    expect(node(second.id)).toBeUndefined();
  });

  it('restores the name and the place of a sub-board and leaves its contents alone', () => {
    const { act, take, send, node } = fixture();
    const machine = send(inside('')).node!;
    const slot = send({ kind: 'create-node', title: 'Einwurf', x: 40, y: 0, boardId: machine.id }).node!;
    act({ kind: 'update-node', id: machine.id, expectedRevision: 0, title: 'Kasse', x: 700, base: { title: 'Automat', x: 600 } });
    expect(node(machine.id)).toMatchObject({ title: 'Kasse', x: 700, subBoard: true });
    expect(take('undo')).toBe(true);
    expect(node(machine.id)).toMatchObject({ title: 'Automat', x: 600, subBoard: true });
    expect(node(slot.id)).toMatchObject({ boardId: machine.id });
  });

  it('brings a removed sub-board back with everything in it, for the steps before it too', () => {
    const { act, take, send, node, picture } = fixture();
    const machine = act(inside('')).node!;
    const slot = act({ kind: 'create-node', title: 'Einwurf', x: 40, y: 0, boardId: machine.id }).node!;
    const city = act({ kind: 'create-node', title: 'Stadt', x: 0, y: 0 }).node!;
    act({ kind: 'create-edge', sourceId: city.id, targetId: machine.id, label: 'führt zu' });
    const full = picture();
    act({ kind: 'delete-board', id: machine.id, expectedRevision: 0, contents: 1 });
    const gone = picture();
    for (let turn = 0; turn < 2; turn++) {
      expect(take('undo')).toBe(true);
      expect(picture()).toEqual(full);
      expect(node(slot.id)).toMatchObject({ boardId: machine.id });
      expect(take('redo')).toBe(true);
      expect(picture()).toEqual(gone);
    }
    for (let turn = 0; turn < 5; turn++) expect(take('undo')).toBe(true);
    expect(picture()).toMatchObject({ nodes: [], edges: [] });
    // Even an own new sub-board returns as the same one, so that everything after it fits again.
    for (let turn = 0; turn < 4; turn++) expect(take('redo')).toBe(true);
    expect(picture()).toEqual(full);
    expect(take('redo')).toBe(true);
    expect(picture()).toEqual(gone);
    send({ kind: 'create-node', title: 'Notiz', x: 0, y: 900 });
    expect(take('undo')).toBe(true);
    expect(node(slot.id)).toMatchObject({ boardId: machine.id });
  });

  it('takes a move between levels back as a whole, connections included', () => {
    const { act, take, send, node, add, board, picture } = fixture();
    const machine = send(inside('')).node!, slot = add('Einwurf'), price = add('Preis', 300);
    send({ kind: 'create-edge', sourceId: slot.id, targetId: price.id, label: 'dann' });
    act({ kind: 'update-node', id: slot.id, expectedRevision: 0, x: 80, y: 20, base: { x: 0, y: 0 } });
    const before = picture(), items = { nodeIds: [slot.id], boardId: machine.id };
    act({ kind: 'move-items', ...items, expected: whiteboardMoveKey(whiteboardMovePlan(board(), items) as WhiteboardMovePlan) });
    expect(node(slot.id).boardId).toBe(machine.id);
    expect(take('undo')).toBe(true);
    expect(picture()).toEqual(before);
    expect(take('undo')).toBe(true);
    expect(node(slot.id)).toMatchObject({ x: 0, y: 0 });
    expect(take('redo')).toBe(true);
    expect(take('redo')).toBe(true);
    expect(node(slot.id).boardId).toBe(machine.id);
    // Somebody renamed it there. The host refuses, and the app forgets the way back.
    send({ kind: 'update-node', id: slot.id, expectedRevision: node(slot.id).revision, title: 'Münzeinwurf', base: { title: 'Einwurf' } });
    expect(() => take('undo')).toThrow('changed');
    expect(node(slot.id)).toMatchObject({ title: 'Münzeinwurf', boardId: machine.id });
  });

  it('takes a box for a card off the whiteboard again and brings it back, whatever the card is called by then', () => {
    const { store, projectId, act, take, board, add, steps } = fixture();
    const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Automat bauen' });
    const slot = add('Einwurf'), id = randomUUID(), plain = randomUUID();
    act({ kind: 'change-set', changes: [{ kind: 'create-node', id, title: 'Automat bauen', x: 0, y: 200, cardId: card.id }, { kind: 'create-node', id: plain, title: 'Rückgeld', x: 300, y: 200 },
      { kind: 'create-edge', id: randomUUID(), sourceId: slot.id, targetId: id }, { kind: 'create-edge', id: randomUUID(), sourceId: id, targetId: plain }] });
    expect(steps().undo).toHaveLength(1);
    store.updateCard({ id: card.id, title: 'Automat aufstellen' });
    expect(take('undo')).toBe(true);
    expect(board()).toMatchObject({ nodes: [{ id: slot.id }], edges: [] });
    expect(store.card(card.id)).toMatchObject({ title: 'Automat aufstellen', archivedAt: null });
    expect(take('redo')).toBe(true);
    expect(board().nodes.find(node => node.id === id)).toMatchObject({ title: 'Automat aufstellen', reference: { kind: 'card', cardId: card.id }, x: 0, y: 200 });
    expect(board().edges).toHaveLength(2);
  });

  it('brings the box back where the card has another one only inside a board', () => {
    const { store, projectId, act, take, board, send } = fixture();
    const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Automat bauen' });
    const inside = send({ kind: 'create-node', title: 'Bahnhof', x: 400, y: 0, subBoard: true }).node!;
    act({ kind: 'change-set', changes: [{ kind: 'create-node', id: randomUUID(), title: 'Automat bauen', x: 0, y: 200, cardId: card.id }] });
    expect(take('undo')).toBe(true);
    send({ kind: 'change-set', changes: [{ kind: 'create-node', id: randomUUID(), title: 'Automat bauen', x: 0, y: 0, boardId: inside.id, cardId: card.id }] });
    expect(take('redo')).toBe(true);
    expect(board().nodes.filter(item => item.reference?.kind === 'card').map(item => item.boardId ?? null).sort()).toEqual([inside.id, null].sort());
  });

  it('leaves a box alone that no longer stands for the card', () => {
    const { store, projectId, act, board, steps } = fixture();
    const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Automat bauen' });
    act({ kind: 'change-set', changes: [{ kind: 'create-node', id: randomUUID(), title: 'Automat bauen', x: 0, y: 200, cardId: card.id }] });
    const step = steps().undo.at(-1)!, now = board();
    expect(teamStepOperation(step, 'undo', now)).toMatchObject({ kind: 'change-set' });
    for (const reference of [null, { kind: 'card' as const, cardId: randomUUID() }])
      expect(teamStepOperation(step, 'undo', { ...now, nodes: now.nodes.map(item => ({ ...item, reference })) })).toBeNull();
  });

  it('leaves the box of a card where someone moved it or placed it in the meantime', () => {
    const { store, projectId, act, take, board, send, node } = fixture();
    const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Automat bauen' }), id = randomUUID();
    act({ kind: 'change-set', changes: [{ kind: 'create-node', id, title: 'Automat bauen', x: 0, y: 200, cardId: card.id }] });
    send({ kind: 'update-node', id, expectedRevision: node(id).revision, x: 80 });
    expect(take('undo')).toBe(false);
    send({ kind: 'update-node', id, expectedRevision: node(id).revision, x: 0 });
    expect(take('undo')).toBe(true);
    // The whole team can put it back from the board as well.
    send({ kind: 'sync-board-cards', cardIds: [card.id] });
    expect(take('redo')).toBe(false);
    expect(board().nodes).toHaveLength(1);
  });

  it('takes cards and the new columns made for them back as a whole, and repeats it', () => {
    const { store, projectId, act, take, board, picture, add, steps } = fixture();
    const columnId = store.snapshot(projectId).columns[0]!.id, cards = ['Rechnung', 'Mahnung'].map(title => store.createCard({ projectId, columnId, title }));
    const slot = add('Einwurf'), id = randomUUID(), before = picture();
    act({ kind: 'change-set', changes: [{ kind: 'create-section', id, title: 'Bezahlen', x: 400, y: 0, layout: 'column' },
      ...cards.map((card, i) => ({ kind: 'create-node' as const, id: randomUUID(), title: card.title, x: 0, y: i * 200, cardId: card.id, sectionId: id }))] });
    const after = picture();
    expect(after.columns).toMatchObject([{ id, title: 'Bezahlen' }]);
    // The app looks for this place afterwards.
    expect(steps().undo.at(-1)!.command!.items).toContain(id);
    expect(take('undo')).toBe(true);
    expect(picture()).toEqual(before);
    expect(board().cardInbox!.waiting.toSorted()).toEqual(cards.map(card => card.id).toSorted());
    expect(take('redo')).toBe(true);
    expect(picture()).toEqual(after);
    expect(take('undo')).toBe(true);
    expect(board().nodes.map(node => node.id)).toEqual([slot.id]);
  });

  it('takes a new whiteboard with its boxes and lines back as a whole, and repeats it', () => {
    const { act, take, board, picture, add, send, steps } = fixture(), start = add('Startseite'), [till, pay, bill] = [randomUUID(), randomUUID(), randomUUID()], before = picture();
    act({ kind: 'change-set', changes: [{ kind: 'create-node', id: till, title: 'Kasse', x: 0, y: 300, subBoard: true },
      { kind: 'create-node', id: pay, title: 'Zahlung', x: 40, y: 40, boardId: till }, { kind: 'create-node', id: bill, title: 'Beleg', x: 340, y: 40, boardId: till },
      { kind: 'create-edge', id: randomUUID(), sourceId: pay, targetId: bill }, { kind: 'create-edge', id: randomUUID(), sourceId: start.id, targetId: till },
      { kind: 'update-node', id: start.id, base: { title: 'Startseite' }, title: 'Anfang' }] });
    const after = picture();
    expect(steps().undo.at(-1)!.command!.items).toContain(till);
    expect(take('undo')).toBe(true);
    expect(picture()).toEqual(before);
    expect(take('redo')).toBe(true);
    expect(picture()).toEqual(after);
    expect(board().nodes.filter(node => node.boardId === till)).toHaveLength(2);
    // Something of somebody else lies in it by now, so it stays.
    send({ kind: 'create-node', title: 'Notiz von Ben', x: 0, y: 400, boardId: till });
    const later = board();
    expect(() => take('undo')).toThrow('changed');
    expect(board()).toEqual(later);
  });

  it('keeps a new column that someone else uses by now', () => {
    const { act, take, board, send } = fixture(), id = randomUUID();
    act({ kind: 'change-set', changes: [{ kind: 'create-section', id, title: 'Bezahlen', x: 0, y: 0, layout: 'column' }, { kind: 'create-node', id: randomUUID(), title: 'Rechnung', x: 0, y: 0, sectionId: id }] });
    const note = send({ kind: 'create-node', title: 'Notiz von Ben', x: 0, y: 0, sectionId: id }).node!, later = board();
    expect(() => take('undo')).toThrow('changed');
    expect(board()).toEqual(later);
    send({ kind: 'delete-node', id: note.id, expectedRevision: note.revision });
  });

  it('takes many cards in one existing column back in one step', () => {
    const { store, projectId, act, take, board, send, picture } = fixture();
    const columnId = store.snapshot(projectId).columns[0]!.id, column = send({ kind: 'create-column', title: 'Bezahlen', x: 0, y: 0 }).section!;
    send({ kind: 'create-node', title: 'Kasse', x: 0, y: 0, sectionId: column.id });
    const before = picture(), cards = Array.from({ length: 8 }, (_, i) => store.createCard({ projectId, columnId, title: 'Karte ' + i }));
    act({ kind: 'change-set', changes: cards.map((card, i) => ({ kind: 'create-node' as const, id: randomUUID(), title: card.title, x: 20, y: 300 + i * 160, cardId: card.id, sectionId: column.id })) });
    expect(board().nodes).toHaveLength(9);
    expect(take('undo')).toBe(true);
    expect(picture()).toEqual(before);
    expect(take('redo')).toBe(true);
    expect(board().nodes.toSorted((a, b) => a.y - b.y).map(node => node.title)).toEqual(['Kasse', ...cards.map(card => card.title)]);
  });
});
