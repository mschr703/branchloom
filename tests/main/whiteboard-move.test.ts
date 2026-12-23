import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { whiteboardMoveKey, whiteboardMovePlan, type WhiteboardMoveInput, type WhiteboardMovePlan } from '../../src/shared/whiteboard-move';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { confirmWhiteboardEdgeDependency, createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection, previewWhiteboardEdgeDependency,
  updateWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import { WhiteboardHistory } from '../../src/main/whiteboard-history';
import { createWhiteboardImage, whiteboardImageDataUrl } from '../../src/main/whiteboard-images';
import { createWhiteboardFreeLine, whiteboardFreeLines } from '../../src/main/whiteboard-lines';
import { moveWhiteboardItems } from '../../src/main/whiteboard-move';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r3sAAAAASUVORK5CYII=', 'base64');
const roots: string[] = [], stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type Move = Partial<Omit<WhiteboardMoveInput, 'projectId' | 'expected'>> & { boardId: string | null };
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-move-')); roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite')); stores.push(store);
  mkdirSync(join(root, 'project'));
  const projectId = store.createProject({ name: 'Beispielprojekt', path: join(root, 'project') }).id;
  const add = (title: string, x = 0, y = 0, extra: object = {}) => createWhiteboardNode(store, { projectId, title, x, y, planState: 'draft', ...extra });
  const open = (title: string, x = 0, y = 0, boardId: string | null = null) => createWhiteboardNode(store, { projectId, title, x, y, subBoard: true, boardId });
  let drawn = 0;
  const join_ = (from: { id: string }, to: { id: string }, extra: object = {}) => {
    const edge = createWhiteboardEdge(store, { projectId, sourceId: from.id, targetId: to.id, planState: 'draft', ...extra });
    // Connections are read in the order they were made. Within one millisecond their ids would decide.
    store.db.prepare('UPDATE whiteboard_edges SET created_at = ? WHERE id = ?').run(new Date(Date.UTC(2026, 0, 1, 0, 0, drawn++)).toISOString(), edge.id);
    return edge;
  };
  const whole = () => ({ ...whiteboardSnapshot(store, projectId), lines: whiteboardFreeLines(store, projectId) });
  const plan = (move: Move) => whiteboardMovePlan(whole(), { nodeIds: [], ...move });
  const steps = new WhiteboardHistory(store);
  const move = (input: Move) => {
    const seen = plan(input);
    return steps.record(projectId, () => moveWhiteboardItems(store, { projectId, nodeIds: [], ...input, expected: typeof seen === 'string' ? '' : whiteboardMoveKey(seen) }));
  };
  const node = (id: string) => whole().nodes.find(item => item.id === id)!;
  /** Everything that is saved, without the versions that only move forward. */
  const saved = () => JSON.parse(JSON.stringify(whole(), (key, value: unknown) => key === 'updatedAt' ? undefined : value)) as unknown;
  const ends = () => whole().edges.map(edge => [node(edge.sourceId).title, node(edge.targetId).title, edge.label].join(' > ')).sort();
  return { store, projectId, add, open, join: join_, whole, plan, move, steps, node, saved, ends };
}
const good = (plan: WhiteboardMovePlan | string) => { if (typeof plan === 'string') throw new Error('refused: ' + plan); return plan; };

describe('moving items between the levels of the Whiteboard', () => {
  it('moves boxes into a sub-board, keeps their arrangement and joins what stays to the sub-board', () => {
    const { add, open, join, move, plan, node, ends, saved, steps, projectId } = fixture();
    const city = add('Stadt', -400), slot = add('Einwurf', 0), price = add('Preis', 300, 40), machine = open('Automat', 700);
    const inside = join(slot, price, { label: 'dann' }), outside = join(city, slot, { label: 'führt zu', endMarker: 'arrow', lineStyle: 'dashed' });
    const seen = good(plan({ nodeIds: [slot.id, price.id], boardId: machine.id }));
    expect(seen).toMatchObject({ kept: 1, removed: [], blocked: [] });
    expect(seen.joined).toEqual([{ id: outside.id, sourceId: city.id, targetId: machine.id, label: 'führt zu', from: [expect.objectContaining({ id: outside.id })] }]);
    const before = saved();

    move({ nodeIds: [slot.id, price.id], boardId: machine.id });
    expect([node(slot.id), node(price.id)]).toMatchObject([{ boardId: machine.id, x: 0, y: 0 }, { boardId: machine.id, x: 300, y: 40 }]);
    expect(ends()).toEqual(['Einwurf > Preis > dann', 'Stadt > Automat > führt zu']);
    expect(saved()).toMatchObject({ edges: expect.arrayContaining([expect.objectContaining({ id: inside.id }),
      expect.objectContaining({ id: outside.id, endMarker: 'arrow', lineStyle: 'dashed', planState: 'draft' })]) });

    const after = saved();
    steps.step({ projectId, direction: 'undo' });
    expect(saved()).toEqual(before);
    steps.step({ projectId, direction: 'redo' });
    expect(saved()).toEqual(after);
  });

  it('makes a new sub-board from marked boxes in one step', () => {
    const { add, join, move, node, ends, saved, steps, projectId } = fixture();
    const city = add('Stadt', -400), slot = add('Einwurf', 120, 80), price = add('Preis', 420, 200);
    join(price, city);
    const before = saved(), id = randomUUID();
    move({ nodeIds: [slot.id, price.id], boardId: id, newBoard: 'Automat' });
    expect(node(id)).toMatchObject({ title: 'Automat', subBoard: true, x: 120, y: 80 });
    expect(node(id)).not.toHaveProperty('boardId');
    expect([node(slot.id).boardId, node(price.id).boardId, node(city.id).boardId]).toEqual([id, id, undefined]);
    expect(ends()).toEqual(['Automat > Stadt > ']);
    steps.step({ projectId, direction: 'undo' });
    expect(saved()).toEqual(before);
  });

  it('moves boxes one level up, beside the sub-board they came from', () => {
    const { add, open, join, move, node, ends } = fixture();
    const machine = open('Automat', 100, 100), near = add('Stadt', 100, 260);
    const slot = add('Einwurf', 5000, 5000, { boardId: machine.id }), price = add('Preis', 5300, 5000, { boardId: machine.id });
    join(slot, price, { label: 'dann' });
    move({ nodeIds: [price.id], boardId: null });
    expect(node(price.id)).not.toHaveProperty('boardId');
    expect(ends()).toEqual(['Automat > Preis > dann']);
    // Near the sub-board, but not on top of anything.
    const { x, y } = node(price.id);
    expect(x).toBe(100);
    expect(y).toBeGreaterThan(near.y + 100);
    expect(y).toBeLessThan(700);
  });

  it('places items beside what a sub-board already holds', () => {
    const { add, open, move, node } = fixture();
    const machine = open('Automat', 700), first = add('Anzeige', -50, 300, { boardId: machine.id }), slot = add('Einwurf'), price = add('Preis', 300, 40);
    move({ nodeIds: [slot.id, price.id], boardId: machine.id });
    const [a, b] = [node(slot.id), node(price.id)];
    expect(a.x).toBe(first.x);
    expect(a.y).toBeGreaterThan(first.y + 110);
    expect([b.x - a.x, b.y - a.y]).toEqual([300, 40]);
  });

  it('turns several connections to the same box into one and keeps their words', () => {
    const { add, open, join, move, plan, ends } = fixture();
    const city = add('Stadt', -400), slot = add('Einwurf'), price = add('Preis', 300), machine = open('Automat', 700);
    join(city, slot, { label: 'Geld' }); join(city, price, { label: 'Auswahl' });
    const existing = join(city, machine, { label: 'steht in' });
    const doomed = join(slot, machine);
    const seen = good(plan({ nodeIds: [slot.id, price.id], boardId: machine.id }));
    expect(seen.joined).toMatchObject([{ id: existing.id, label: 'steht in · Geld · Auswahl' }]);
    expect(seen.joined[0]!.from).toHaveLength(2);
    expect(seen.removed.map(edge => edge.id)).toEqual([doomed.id]);
    move({ nodeIds: [slot.id, price.id], boardId: machine.id });
    expect(ends()).toEqual(['Stadt > Automat > steht in · Geld · Auswahl']);
  });

  it('takes an area along when everything in it moves, and leaves it when only a part does', () => {
    const { store, projectId, add, open, move, whole, node } = fixture();
    const machine = open('Automat', 900);
    const column = createWhiteboardSection(store, { projectId, title: 'Spalte', x: 0, y: 0, layout: 'column' });
    const [one, two, three] = ['Eins', 'Zwei', 'Drei'].map((title, i) => add(title, 0, 100 * i, { sectionId: column.id })) as [{ id: string }, { id: string }, { id: string }];
    const top = node(one.id).y;
    move({ nodeIds: [one.id], boardId: machine.id });
    expect(node(one.id)).toMatchObject({ boardId: machine.id, sectionId: null });
    // The column closes the gap.
    expect(node(two.id)).toMatchObject({ sectionId: column.id, y: top });
    move({ nodeIds: [two.id, three.id], boardId: machine.id });
    expect(whole().sections).toMatchObject([{ id: column.id, boardId: machine.id }]);
    const [moved] = whole().sections!;
    expect([node(two.id), node(three.id)]).toMatchObject([{ sectionId: column.id, boardId: machine.id }, { sectionId: column.id, boardId: machine.id }]);
    expect(node(two.id).y - moved!.y).toBe(top);
    expect(node(two.id).y).toBeLessThan(node(three.id).y);

    const area = createWhiteboardSection(store, { projectId, title: 'Bereich', x: 2000, y: 0 });
    const held = add('Darin', 2050, 60, { sectionId: area.id });
    move({ sectionIds: [area.id], boardId: machine.id });
    expect(node(held.id)).toMatchObject({ boardId: machine.id, sectionId: area.id });
  });

  it('takes along a line that was drawn between the moved boxes', () => {
    const { store, projectId, add, open, move, whole } = fixture();
    const machine = open('Automat', 900), slot = add('Einwurf'), price = add('Preis', 300, 40);
    const between = createWhiteboardFreeLine(store, { projectId, x1: 100, y1: 60, x2: 320, y2: 60 });
    const beyond = createWhiteboardFreeLine(store, { projectId, x1: 100, y1: 60, x2: 320, y2: 900 });
    move({ nodeIds: [slot.id, price.id], boardId: machine.id });
    expect(whole().lines.map(line => [line.id === between.id, line.boardId ?? null])).toEqual(expect.arrayContaining([[true, machine.id], [false, null]]));
    move({ lineIds: [beyond.id], boardId: machine.id });
    expect(whole().lines.every(line => line.boardId === machine.id)).toBe(true);
  });

  it('moves a sub-board with everything in it', () => {
    const { add, open, move, node } = fixture();
    const machine = open('Automat', 700), wallet = open('Münzprüfer'), coil = add('Spule', 0, 0, { boardId: wallet.id });
    move({ nodeIds: [wallet.id], boardId: machine.id });
    expect([node(wallet.id).boardId, node(coil.id).boardId]).toEqual([machine.id, wallet.id]);
  });

  it('keeps pictures and cards with their boxes', () => {
    const { store, projectId, open, move, node } = fixture();
    const machine = open('Automat', 700);
    const picture = createWhiteboardImage(store, { projectId, title: 'Foto', x: 0, y: 0, png });
    const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Münzfach bauen' });
    const linked = createWhiteboardNode(store, { projectId, title: card.title, x: 0, y: 200, reference: { kind: 'card', cardId: card.id } });
    const image = whiteboardImageDataUrl(store, { projectId, nodeId: picture.id });
    move({ nodeIds: [picture.id, linked.id], boardId: machine.id });
    expect(whiteboardImageDataUrl(store, { projectId, nodeId: picture.id })).toEqual(image);
    expect(node(linked.id)).toMatchObject({ boardId: machine.id, reference: { kind: 'card', cardId: card.id } });
  });

  it('is stopped by a confirmed start order that would cross the levels', () => {
    const { store, projectId, open, move, plan, saved } = fixture();
    const machine = open('Automat', 700), columnId = store.snapshot(projectId).columns[0]!.id;
    const [first, second] = ['Zuerst', 'Danach'].map((title, i) => { const card = store.createCard({ projectId, columnId, title });
      return createWhiteboardNode(store, { projectId, title, x: 300 * i, y: 0, reference: { kind: 'card', cardId: card.id } }); }) as [{ id: string }, { id: string }];
    const edge = createWhiteboardEdge(store, { projectId, sourceId: first.id, targetId: second.id });
    const preview = previewWhiteboardEdgeDependency(store, { projectId, edgeId: edge.id, direction: 'source-before-target' });
    confirmWhiteboardEdgeDependency(store, { projectId, edgeId: edge.id, direction: 'source-before-target', previewToken: preview.previewToken });
    expect(good(plan({ nodeIds: [first.id], boardId: machine.id })).blocked).toMatchObject([{ id: edge.id }]);
    const before = saved();
    expect(() => move({ nodeIds: [first.id], boardId: machine.id })).toThrow('Startreihenfolge');
    expect(saved()).toEqual(before);
    // Together they keep it.
    move({ nodeIds: [first.id, second.id], boardId: machine.id });
    expect(saved()).toMatchObject({ edges: [{ id: edge.id, runDependency: expect.anything() }] });
  });

  it('refuses a place that makes no sense and leaves everything as it was', () => {
    const { store, projectId, add, open, move, plan, saved } = fixture();
    const machine = open('Automat', 700), other = open('Werkstatt', 900), slot = add('Einwurf'), inner = add('Spule', 0, 0, { boardId: machine.id });
    expect(plan({ boardId: machine.id })).toBe('empty');
    expect(plan({ nodeIds: [machine.id], boardId: machine.id })).toBe('itself');
    expect(plan({ nodeIds: [slot.id, inner.id], boardId: other.id })).toBe('levels');
    expect(plan({ nodeIds: [inner.id], boardId: other.id })).toBe('place');
    expect(plan({ nodeIds: [slot.id], boardId: null })).toBe('place');
    expect(plan({ nodeIds: [slot.id], boardId: slot.id })).toBe('itself');
    expect(plan({ nodeIds: ['gone'], boardId: machine.id })).toBe('missing');
    let deep = machine.id;
    for (let level = 2; level <= 7; level++) deep = open('Ebene ' + level, 0, 0, deep).id;
    const nested = open('Kiste', 0, 0, null);
    open('Darin', 0, 0, nested.id);
    expect(plan({ nodeIds: [nested.id], boardId: machine.id })).not.toBe('depth');
    const wrapper = open('Hülle');
    expect(plan({ nodeIds: [machine.id], boardId: wrapper.id })).not.toBe('depth');
    open('Ebene 8', 0, 0, deep);
    expect(plan({ nodeIds: [machine.id], boardId: wrapper.id })).toBe('depth');
    const before = saved();
    expect(() => move({ nodeIds: [machine.id], boardId: wrapper.id })).toThrow('8 Ebenen');
    expect(() => moveWhiteboardItems(store, { projectId: 'other', nodeIds: [slot.id], boardId: machine.id, expected: '' })).toThrow();
    expect(() => moveWhiteboardItems(store, { projectId, nodeIds: 'x' as unknown as string[], boardId: machine.id, expected: '' })).toThrow();
    expect(() => moveWhiteboardItems(store, { projectId, nodeIds: [slot.id], boardId: 'not-an-id', newBoard: 'Neu', expected: '' })).toThrow();
    expect(saved()).toEqual(before);
  });

  it('saves only what the person saw', () => {
    const { store, projectId, add, open, join, plan, saved } = fixture();
    const machine = open('Automat', 700), city = add('Stadt', -400), slot = add('Einwurf');
    const expected = whiteboardMoveKey(good(plan({ nodeIds: [slot.id], boardId: machine.id })));
    // Another window moved the box a little. That changes nothing about the preview.
    updateWhiteboardNode(store, { projectId, id: slot.id, x: 15 });
    const input = { projectId, nodeIds: [slot.id], boardId: machine.id, expected };
    join(city, slot);
    const before = saved();
    expect(() => moveWhiteboardItems(store, input)).toThrow('geändert');
    expect(saved()).toEqual(before);
  });

  it('leaves a team project to the commands of the team', () => {
    const { store, projectId, add } = fixture();
    const slot = add('Einwurf');
    createTeamWorkspace(store.db, { workspaceName: 'Beispielteam', projectId, ownerName: 'Synthetic Owner' });
    expect(() => moveWhiteboardItems(store, { projectId, nodeIds: [slot.id], boardId: randomUUID(), newBoard: 'Neu', expected: '' })).toThrow('nur in lokalen Projekten');
  });
});
