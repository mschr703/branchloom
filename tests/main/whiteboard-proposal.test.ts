import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { WhiteboardEdge, WhiteboardNode } from '../../src/shared/types';
import { describeProposal, readProposal, type ProposalScope } from '../../src/main/whiteboard-proposal';

const projectId = randomUUID();
const at = '2026-01-01T00:00:00.000Z';
const node = (title: string, x: number, y: number, extra: Partial<WhiteboardNode> = {}): WhiteboardNode => ({ id: randomUUID(), projectId,
  title, description: '', x, y, width: null, height: null, shape: 'card', reference: null, planState: 'draft', createdAt: at, updatedAt: at, ...extra });
const edge = (source: WhiteboardNode, target: WhiteboardNode, extra: Partial<WhiteboardEdge> = {}): WhiteboardEdge => ({ id: randomUUID(), projectId,
  sourceId: source.id, targetId: target.id, label: '', lineStyle: 'solid', endMarker: 'none', planState: 'draft', cardId: null, createdAt: at, updatedAt: at, ...extra });
const step = (action: string, extra: object = {}) => ({ action, box: null, title: null, text: null, shape: null, x: null, y: null, from: null, to: null, label: null, ...extra });

function fixture() {
  const slot = node('Einwurf', 0, 0), price = node('Preis', 300, 0), output = node('Ausgabe', 600, 0), outside = node('Lager', 0, 300);
  const line = edge(slot, price), stock = edge(outside, output);
  const names = new Map([slot, price, output].map((item, i) => ['B' + (i + 1), item.id]));
  const scope: ProposalScope = { nodes: [slot, price, output, outside], edges: [line, stock], sections: [], selected: [slot.id, price.id, output.id],
    resolve: id => names.get(id) ?? id, alias: id => [...names].find(([, value]) => value === id)?.[0] ?? id };
  return { slot, price, output, outside, line, stock, scope };
}

describe('a proposed set of Whiteboard edits', () => {
  it('turns moves, wording, new boxes, removals and connections into one set', () => {
    const { slot, price, output, line, stock, scope } = fixture();
    const changes = readProposal([
      step('move', { box: 'B2', x: 0, y: 200.4 }), step('edit', { box: 'B2', title: 'Preis prüfen' }),
      step('add', { box: 'N1', title: 'Rückgeld', text: 'Münzen', shape: 'step', x: 300, y: 200 }),
      step('connect', { from: 'B2', to: 'N1', label: 'zu viel' }), step('disconnect', { from: 'B1', to: 'B2' }),
      step('remove', { box: 'B3' }),
    ], scope);
    const added = changes.find(change => change.kind === 'create-node')!;
    expect(changes).toEqual([
      { kind: 'update-node', id: price.id, base: { x: 300, y: 0, title: 'Preis' }, x: 0, y: 200, title: 'Preis prüfen' },
      { kind: 'create-node', id: added.id, title: 'Rückgeld', description: 'Münzen', x: 300, y: 200, shape: 'step' },
      { kind: 'delete-edge', id: line.id, expectedUpdatedAt: at },
      { kind: 'delete-edge', id: stock.id, expectedUpdatedAt: at },
      { kind: 'delete-node', id: output.id, expectedUpdatedAt: at },
      { kind: 'create-edge', id: expect.any(String) as string, sourceId: price.id, targetId: added.id, label: 'zu viel', endMarker: 'arrow' },
    ]);
    expect(slot.title).toBe('Einwurf');
  });

  it('leaves out what changes nothing', () => {
    const { scope } = fixture();
    expect(readProposal([step('move', { box: 'B1', x: 0, y: 0 }), step('edit', { box: 'B2', title: 'Preis', text: null })], scope)).toEqual([]);
    expect(readProposal([], scope)).toEqual([]);
  });

  it('corrects the same proposal instead of starting a second one', () => {
    const { price, scope } = fixture();
    const first = readProposal([step('add', { box: 'N1', title: 'Rückgeld', x: 0, y: 500 }), step('move', { box: 'B2', x: 0, y: 200 })], scope);
    expect(describeProposal(first, scope)).toEqual([
      { action: 'add', box: 'N1', title: 'Rückgeld', text: '', shape: 'card', x: 0, y: 500 },
      { action: 'move', box: 'B2', x: 0, y: 200 },
    ]);
    const next = readProposal([step('add', { box: 'N1', title: 'Rückgeld', x: 0, y: 700 }), step('add', { box: 'N2', title: 'Quittung', x: 0, y: 900 }),
      step('move', { box: 'B2', x: 0, y: -200 }), step('connect', { from: 'N1', to: 'N2' })], scope, first);
    expect(next[0]).toMatchObject({ kind: 'create-node', id: first[0]!.id, y: 700 });
    expect(next[1]!.id).not.toBe(first[0]!.id);
    expect(next[2]).toMatchObject({ id: price.id, x: 0, y: -200, base: { x: 300, y: 0 } });
    expect(next[3]).toMatchObject({ sourceId: first[0]!.id, targetId: next[1]!.id });
  });

  it('renames a connection that already exists', () => {
    const { line, scope } = fixture();
    const relabel = readProposal([step('connect', { from: 'B1', to: 'B2', label: 'dann' })], scope);
    expect(relabel).toEqual([{ kind: 'update-edge', id: line.id, base: { label: '' }, label: 'dann' }]);
    expect(describeProposal(relabel, scope)).toEqual([{ action: 'connect', from: 'B1', to: 'B2', label: 'dann' }]);
    // A column is never part of what an agent draws here, so there is nothing to tell it about one.
    expect(describeProposal([{ kind: 'create-section', id: 'new', title: 'Konto', x: 0, y: 0, layout: 'column' }], scope)).toEqual([]);
    expect(readProposal([step('connect', { from: 'B1', to: 'B2' })], scope)).toEqual([]);
    expect(readProposal([step('connect', { from: 'B1', to: 'B2', label: 'dann' }), step('disconnect', { from: 'B1', to: 'B2' })], scope))
      .toEqual(relabel);
  });

  it('puts a new box on free space', () => {
    const { scope } = fixture();
    const [change, other] = readProposal([step('add', { box: 'N1', title: 'Neu', x: 20, y: 20 }), step('add', { box: 'N2', title: 'Auch neu', x: 20, y: 20 })], scope);
    // "Einwurf" takes up the first row and "Lager", which was not part of the selection, the row from 300 on.
    expect(change).toMatchObject({ x: 20, y: 150 });
    expect(other).toMatchObject({ x: 20, y: 450 });
  });

  it('refuses the whole set when one edit is not possible here', () => {
    const { slot, price, output, outside, line, scope } = fixture();
    const move = step('move', { box: 'B1', x: 40, y: 40 });
    const refuse = (item: unknown, changed: Partial<ProposalScope> = {}) =>
      expect(() => readProposal([move, item], { ...scope, ...changed }), JSON.stringify(item)).toThrow('not possible');
    for (const item of [null, step('promote', { box: 'B1' }), step('move', { box: 'B9', x: 0, y: 0 }), step('move', { box: outside.id, x: 1, y: 1 }),
      step('move', { box: 'B2', x: 0 }), step('move', { box: 'B2', x: 0, y: 200_000 }), step('move', { box: 'B1', x: 9, y: 9 }),
      step('edit', { box: 'B2', title: ' ' }), step('edit', { box: 'B2', title: 'x'.repeat(121) }), step('edit', { box: 'B2', shape: 'heart' }),
      step('add', { box: 'B1', title: 'Neu', x: 0, y: 0 }), step('add', { box: 'N1', x: 0, y: 0 }),
      step('connect', { from: 'B1', to: 'B1' }), step('connect', { from: 'B1', to: 'N4' }),
      step('disconnect', { from: 'B1', to: 'B3' })]) refuse(item);
    refuse([step('remove', { box: 'B1' })]);
    expect(() => readProposal([step('remove', { box: 'B1' }), step('connect', { from: 'B1', to: 'B3' })], scope)).toThrow('not possible');
    expect(() => readProposal([step('edit', { box: 'B2', title: 'Anders' }), step('remove', { box: 'B2' })], scope)).toThrow('not possible');
    const linked = { ...price, reference: { kind: 'card' as const, cardId: randomUUID() } };
    // A sub-board can be moved and renamed. Its form is fixed, and only a person removes it with its contents.
    const inner = { ...price, subBoard: true as const };
    refuse(step('remove', { box: 'B2' }), { nodes: [slot, inner, output, outside], edges: [] });
    refuse(step('edit', { box: 'B2', shape: 'note' }), { nodes: [slot, inner, output, outside] });
    expect(readProposal([step('edit', { box: 'B2', title: 'Preise', shape: 'card' })], { ...scope, nodes: [slot, inner, output, outside] })).toMatchObject([{ title: 'Preise' }]);
    refuse(step('remove', { box: 'B2' }), { nodes: [slot, linked, output, outside], edges: [] });
    refuse(step('edit', { box: 'B2', title: 'Anders' }), { nodes: [slot, linked, output, outside] });
    refuse(step('disconnect', { from: 'B1', to: 'B2' }), { edges: [{ ...line, cardId: randomUUID() }] });
    refuse(step('connect', { from: 'B1', to: 'B2', label: 'neu' }), { edges: [{ ...line, cardId: randomUUID() }] });
    refuse(step('remove', { box: 'B2' }), { edges: [{ ...line, runDependency: { childCardId: randomUUID(), prerequisiteCardId: randomUUID() } }] });
    refuse(step('edit', { box: 'B2', shape: 'step' }), { nodes: [slot, { ...price, shape: 'note', contentKind: 'checklist' }, output, outside] });
    const column = { id: randomUUID(), projectId, title: 'Ablauf', x: 0, y: 0, width: 372, height: 400, layout: 'column' as const, createdAt: at, updatedAt: at };
    refuse(step('move', { box: 'B2', x: 0, y: 0 }), { sections: [column], nodes: [slot, { ...price, sectionId: column.id }, output, outside] });
    expect(() => readProposal({ move }, scope)).toThrow('not possible');
    expect(() => readProposal(Array.from({ length: 101 }, (_, i) => step('add', { box: 'N' + (i + 1), title: 'Neu', x: 0, y: i * 200 })), scope)).toThrow('not possible');
  });
});

/** A main board with a column, an area and the inner whiteboard "Laden", which holds "Kasse" and that one "Bezahlen". */
function levels() {
  const { slot, price, line } = fixture();
  const shop = node('Laden', 600, 0, { subBoard: true, planState: 'accepted' }), till = node('Kasse', 40, 40, { subBoard: true, planState: 'accepted', boardId: shop.id });
  const start = node('Startseite', 340, 40, { boardId: shop.id }), pay = node('Bezahlen', 40, 40, { boardId: till.id });
  const area = (title: string, x: number, extra: object = {}) => ({ id: randomUUID(), projectId, title, x, y: 400, width: 372, height: 180, createdAt: at, updatedAt: at, ...extra });
  const column = area('Jetzt', 0, { layout: 'column' as const }), frame = area('Technik', 420, { width: 700, height: 500 });
  const waiting = node('Beleg', 16, 452, { sectionId: column.id });
  const nodes = [slot, price, shop, waiting, till, start, pay], sections = [column, frame];
  const names = new Map([slot, price, shop, waiting, till, start, pay].map((item, i) => ['B' + (i + 1), item.id]));
  sections.forEach((item, i) => names.set('S' + (i + 1), item.id));
  const scope: ProposalScope = { nodes: nodes.filter(item => !item.boardId), edges: [line], sections, selected: [slot, price, shop, waiting].map(item => item.id), boardId: null,
    resolve: id => names.get(id), alias: id => [...names].find(([, value]) => value === id)?.[0] ?? '?', inside: { nodes, edges: [line], sections, boards: true } };
  return { slot, price, shop, till, start, pay, column, frame, waiting, scope };
}
const into = (action: string, extra: object = {}) => ({ ...step(action), in: null, ...extra });

describe('edits that reach into inner whiteboards', () => {
  it('adds a new whiteboard with boxes in it, the whiteboard first', () => {
    const { scope } = levels();
    const changes = readProposal([
      into('add', { box: 'N2', title: 'Rechnung', in: 'N1', x: 40, y: 40 }), into('add', { box: 'N3', title: 'Mahnung', in: 'N1', x: 40, y: 40 }),
      into('add', { box: 'N1', title: 'Buchhaltung', shape: 'whiteboard', x: 900, y: 0 }), into('connect', { from: 'N2', to: 'N3' }), into('connect', { from: 'B1', to: 'N1' }),
    ], scope);
    const [board, bill, reminder] = changes;
    expect(board).toMatchObject({ kind: 'create-node', title: 'Buchhaltung', subBoard: true, shape: 'card', x: 900, y: 0 });
    expect(board).not.toHaveProperty('boardId');
    expect(bill).toMatchObject({ title: 'Rechnung', boardId: board!.id, x: 40, y: 40 });
    expect(bill).not.toHaveProperty('subBoard');
    // Boxes only make room for others on the same whiteboard.
    expect((reminder as { y: number }).y).toBeGreaterThan(100);
    expect(changes.slice(3)).toMatchObject([{ kind: 'create-edge', sourceId: bill!.id, targetId: reminder!.id }, { kind: 'create-edge', targetId: board!.id }]);
  });

  it('adds boxes to whiteboards, columns and areas that exist', () => {
    const { shop, till, start, column, frame, waiting, scope } = levels();
    const changes = readProposal([into('add', { box: 'N1', title: 'Gutschein', in: 'B5', x: 40, y: 40 }), into('add', { box: 'N2', title: 'Suche', in: 'B3', x: 700, y: 40 }),
      into('add', { box: 'N3', title: 'Bon', in: 'S1' }), into('add', { box: 'N4', title: 'Drucker', in: 'S2' }), into('connect', { from: 'B6', to: 'N2', label: 'findet' })], scope);
    expect(changes[0]).toMatchObject({ boardId: till.id });
    expect((changes[0] as { y: number }).y).toBeGreaterThan(100);
    expect(changes[1]).toMatchObject({ boardId: shop.id, x: 700, y: 40 });
    // The column decides where its boxes lie.
    expect(changes[2]).toMatchObject({ sectionId: column.id, x: column.x + 16 });
    expect((changes[2] as { y: number }).y).toBeGreaterThan(waiting.y + 100);
    const inFrame = changes[3] as { x: number; y: number };
    expect(changes[3]).toMatchObject({ sectionId: frame.id });
    expect(inFrame.x >= frame.x && inFrame.y >= frame.y && inFrame.x < frame.x + frame.width).toBe(true);
    expect(changes[4]).toMatchObject({ sourceId: start.id, targetId: changes[1]!.id, label: 'findet' });
  });

  it('keeps new boxes on the open canvas out of columns and areas', () => {
    const { frame, scope } = levels();
    const [change] = readProposal([into('add', { box: 'N1', title: 'Neu', x: frame.x + 80, y: frame.y + 100 })], scope) as Array<{ y: number }>;
    expect(change!.y).toBeGreaterThanOrEqual(frame.y + frame.height);
  });

  it('leaves out what has no effect, but refuses a wrong target', () => {
    const { pay, scope } = levels();
    // A box in a column keeps its place, and no line crosses from one whiteboard into another.
    expect(readProposal([into('move', { box: 'B4', x: 0, y: 0 }), into('connect', { from: 'B1', to: 'B6' })], scope)).toEqual([]);
    const refuse = (items: unknown[], changed: Partial<ProposalScope> = {}) => expect(() => readProposal(items, { ...scope, ...changed }), JSON.stringify(items)).toThrow('not possible');
    const add = (extra: object) => into('add', { box: 'N1', title: 'Neu', x: 0, y: 0, ...extra });
    refuse([add({ in: 'B1' })]); refuse([add({ in: 'B99' })]); refuse([add({ in: 'N1', shape: 'whiteboard' })]); refuse([add({ in: 'N2' })]);
    refuse([add({ in: 'N2', shape: 'whiteboard' }), add({ box: 'N2', in: 'N1', shape: 'whiteboard' })]);
    refuse([into('edit', { box: 'B7', title: 'Anders' })]); refuse([into('remove', { box: 'B7' })]); refuse([into('move', { box: 'B7', x: 0, y: 0 })]);
    // This place does not know new whiteboards yet.
    refuse([add({ shape: 'whiteboard' })], { inside: { ...scope.inside!, boards: false } });
    // Nobody finds the way back from the ninth level.
    const deep = Array.from({ length: 7 }, () => randomUUID());
    const nodes = [...scope.inside!.nodes, ...deep.map((id, i) => ({ ...pay, id, subBoard: true as const, boardId: deep[i - 1] ?? null }))];
    const down = (id: string) => id === 'B8' ? deep[6]! : scope.resolve(id);
    expect(readProposal([add({ in: 'B8', shape: 'whiteboard' })], { ...scope, resolve: down, inside: { ...scope.inside!, nodes } })).toHaveLength(1);
    refuse([add({ in: 'B8', shape: 'whiteboard' }), add({ box: 'N2', in: 'N1', shape: 'whiteboard' })], { resolve: down, inside: { ...scope.inside!, nodes } });
  });

  it('keeps a text the agent saw only in part', () => {
    const { price, scope } = levels();
    expect(readProposal([into('edit', { box: 'B2', title: 'Preise', text: 'Kurz' })], { ...scope, cut: new Set([price.id]) })).toEqual([
      { kind: 'update-node', id: price.id, base: { title: 'Preis' }, title: 'Preise' }]);
  });

  it('describes its own proposal again, so that a follow-up corrects it', () => {
    const { shop, column, scope } = levels();
    const asked = [into('add', { box: 'N1', title: 'Buchhaltung', shape: 'whiteboard', x: 1000, y: 0 }), into('add', { box: 'N2', title: 'Rechnung', in: 'N1', x: 40, y: 40 }),
      into('add', { box: 'N3', title: 'Suche', in: 'B3', x: 700, y: 40 }), into('add', { box: 'N4', title: 'Bon', in: 'S1' })];
    const first = readProposal(asked, scope);
    expect(first[2]).toMatchObject({ boardId: shop.id });
    expect(first[3]).toMatchObject({ sectionId: column.id });
    expect(describeProposal(first, scope)).toMatchObject([{ box: 'N1', shape: 'whiteboard', in: null }, { box: 'N2', in: 'N1' }, { box: 'N3', in: 'B3' }, { box: 'N4', in: 'S1' }]);
    expect(readProposal(asked, scope, first)).toEqual(first);
  });
});
