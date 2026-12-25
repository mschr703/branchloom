import { describe, expect, it } from 'vitest';
import type { WhiteboardEdge, WhiteboardNode } from '../../src/shared/types';
import type { WhiteboardChange } from '../../src/shared/whiteboard-changes';
import { chosenChanges, fitsBoard, previewProposal, proposalParts, proposedWhole, stillThere } from '../../src/renderer/whiteboard-proposal-parts';

const at = '2026-01-01';
const node = (id: string, x: number, y = 0): WhiteboardNode => ({ id, projectId: 'p', title: 'Box ' + id, description: '', x, y, width: null, height: null,
  shape: 'card', reference: null, planState: 'draft', createdAt: at, updatedAt: at });
const edge = (id: string, sourceId: string, targetId: string): WhiteboardEdge => ({ id, projectId: 'p', sourceId, targetId, label: '', lineStyle: 'solid',
  endMarker: 'none', cardId: null, createdAt: at, updatedAt: at });
const board = { nodes: [node('a', 0), node('b', 300), node('c', 600), node('d', 900)], edges: [edge('ab', 'a', 'b'), edge('bc', 'b', 'c'), edge('cd', 'c', 'd')] };
const changes: WhiteboardChange[] = [
  { kind: 'update-node', id: 'a', base: { x: 0, y: 0, title: 'Box a' }, x: 0, y: 200, title: 'Neu' },
  { kind: 'create-node', id: 'n', title: 'Dazu', description: 'Text', x: 300, y: 200, shape: 'note' },
  { kind: 'update-edge', id: 'ab', base: { label: '' }, label: 'dann' },
  { kind: 'delete-edge', id: 'bc', expectedUpdatedAt: at }, { kind: 'delete-edge', id: 'cd', expectedUpdatedAt: at },
  { kind: 'delete-node', id: 'c', expectedUpdatedAt: at }, { kind: 'delete-node', id: 'd', expectedUpdatedAt: at },
  { kind: 'create-edge', id: 'an', sourceId: 'a', targetId: 'n', label: '', endMarker: 'arrow' },
];
const kinds = (off: string[]) => chosenChanges(changes, new Set(off), board).map(change => change.kind + ':' + change.id);

describe('the parts of a proposed set', () => {
  it('lists moves, wording, new and removed boxes and connections separately', () => {
    expect(proposalParts(changes, board, node => node.title)).toEqual([
      { key: 'move:a', group: 'move', title: 'Box a', boxes: ['a'], needs: [] },
      { key: 'edit:a', group: 'edit', title: 'Box a', boxes: ['a'], needs: [], before: { title: 'Box a' }, after: { title: 'Neu' } },
      { key: 'add:n', group: 'add', title: 'Dazu', boxes: ['n'], needs: [], after: { description: 'Text' } },
      { key: 'remove:c', group: 'remove', title: 'Box c', boxes: ['c'], needs: [], lines: 2 },
      { key: 'remove:d', group: 'remove', title: 'Box d', boxes: ['d'], needs: [], lines: 1 },
      { key: 'rename:ab', group: 'line', title: 'Box a → Box b', boxes: ['a', 'b'], needs: [], before: { label: '' }, after: { label: 'dann' } },
      { key: 'connect:an', group: 'line', title: 'Box a → Dazu', boxes: ['a', 'n'], needs: ['add:n'], after: { label: '' } },
    ]);
  });

  it('keeps every possible choice complete in itself', () => {
    expect(kinds([])).toHaveLength(changes.length);
    expect(chosenChanges(changes, new Set(['move:a']), board)[0]).toEqual({ kind: 'update-node', id: 'a', base: { title: 'Box a' }, title: 'Neu' });
    expect(chosenChanges(changes, new Set(['edit:a']), board)[0]).toEqual({ kind: 'update-node', id: 'a', base: { x: 0, y: 0 }, x: 0, y: 200 });
    expect(kinds(['move:a', 'edit:a'])).not.toContain('update-node:a');
    // A connection cannot stand without its new box.
    expect(kinds(['add:n'])).toEqual(['update-node:a', 'update-edge:ab', 'delete-edge:bc', 'delete-edge:cd', 'delete-node:c', 'delete-node:d']);
    // A connection between two removed boxes still leaves with the other one.
    expect(kinds(['remove:c'])).toEqual(['update-node:a', 'create-node:n', 'update-edge:ab', 'delete-edge:cd', 'delete-node:d', 'create-edge:an']);
    expect(kinds(['remove:d'])).toEqual(['update-node:a', 'create-node:n', 'update-edge:ab', 'delete-edge:bc', 'delete-edge:cd', 'delete-node:c', 'create-edge:an']);
    const loose: WhiteboardChange[] = [{ kind: 'delete-edge', id: 'ab', expectedUpdatedAt: at }];
    expect(proposalParts(loose, board, node => node.title)).toEqual([{ key: 'disconnect:ab', group: 'line', title: 'Box a → Box b', boxes: ['a', 'b'], needs: [], before: { label: '' } }]);
    expect(chosenChanges(loose, new Set(['disconnect:ab']), board)).toEqual([]);
  });

  it('shows the result on the canvas without touching the saved boxes', () => {
    const flow = { nodes: board.nodes.map(item => ({ id: item.id, position: { x: item.x, y: item.y }, className: 'wb-node', data: { label: item.title }, measured: { width: 222, height: 90 } })),
      edges: board.edges.map(item => ({ id: item.id, source: item.sourceId, target: item.targetId, className: 'wb-edge' })) };
    const before = JSON.stringify(flow);
    const marks = { move: 'Verschoben', edit: 'Geändert', add: 'Neu', remove: 'Entfällt' };
    const shown = previewProposal(flow, changes, board, marks, new Map([['n', { width: 222, height: 130 }]]));
    expect(JSON.stringify(flow)).toBe(before);
    const find = (id: string) => shown.nodes.find(item => item.id === id)!;
    expect(shown.nodes.map(item => item.id)).toEqual(['proposal-from:a', 'a', 'b', 'c', 'd', 'n']);
    expect(find('a')).toMatchObject({ position: { x: 0, y: 200 }, className: 'wb-node wb-proposed wb-proposed-move wb-proposed-edit', draggable: false, style: { '--wb-proposed': '"Verschoben · Geändert"' } });
    expect(find('proposal-from:a')).toMatchObject({ position: { x: 0, y: 0 }, className: 'wb-node wb-proposed-from', selectable: false, focusable: false, style: { width: 222, height: 90 }, measured: { width: 222, height: 90 } });
    expect(find('b').className).toBe('wb-node');
    expect(find('c').className).toContain('wb-proposed-remove');
    expect(find('n')).toMatchObject({ position: { x: 300, y: 200 }, selectable: false, measured: { width: 222, height: 130 } });
    expect(find('n').className).toBe('wb-node wb-node-note wb-shape-note wb-proposed wb-proposed-add');
    expect(shown.edges.map(item => [item.id, item.className, item.label])).toEqual([
      ['ab', 'wb-edge wb-proposed-edge', 'dann'], ['bc', 'wb-edge wb-proposed-edge-remove', undefined], ['cd', 'wb-edge wb-proposed-edge-remove', undefined],
      ['an', 'wb-edge wb-proposed-edge', undefined]]);
    expect(shown.edges.at(-1)!.type).toBe('boxLine');
  });

  it('leaves out what changed or went away since', () => {
    const smaller = { nodes: [node('b', 0)], edges: [] };
    expect(proposalParts(changes, smaller, node => node.title).map(part => part.key)).toEqual(['add:n']);
    expect(previewProposal({ nodes: [{ id: 'b', position: { x: 0, y: 0 }, data: {} }], edges: [] }, changes, smaller,
      { move: '', edit: '', add: '', remove: '' }, new Map()).nodes.map(item => item.id)).toEqual(['b', 'n']);
  });

  it('saves only what it still lists once boxes or connections are gone', () => {
    const later = { nodes: board.nodes.filter(item => item.id !== 'd'), edges: board.edges.filter(item => item.id === 'bc') };
    const [listed, kept] = [proposalParts(changes, later, item => item.title), chosenChanges(changes, new Set(), later)];
    expect(listed.map(part => part.key)).toEqual(['move:a', 'edit:a', 'add:n', 'remove:c', 'connect:an']);
    expect(kept.map(change => change.id)).toEqual(['a', 'n', 'bc', 'c', 'an']);
    expect(fitsBoard(kept, later)).toBe(true);
    expect(chosenChanges(changes, new Set(), { nodes: later.nodes.filter(item => item.id !== 'a'), edges: [] }).map(change => change.id)).toEqual(['n', 'c']);
  });

  it('draws new and reworded boxes the way the canvas at hand does', () => {
    const flow = { nodes: board.nodes.map(({ id, x, y }) => ({ id, type: 'sharedBox', className: 'team', position: { x, y }, data: { label: 'Box ' + id, cardColumn: 'To Do' } })), edges: [] };
    const shown = previewProposal(flow, changes, board, { move: 'M', edit: 'E', add: 'A', remove: 'R' }, new Map(),
      ({ title, description, shape }) => ({ type: 'sharedBox', className: 'team shape-' + shape, data: { label: title, description } }));
    expect(shown.nodes.find(item => item.id === 'n')).toMatchObject({ type: 'sharedBox', className: expect.stringMatching(/^team shape-note wb-proposed/) as string, data: { label: 'Dazu', description: 'Text' } });
    expect(shown.nodes.find(item => item.id === 'a')).toMatchObject({ className: expect.stringMatching(/^team wb-proposed/) as string, data: { label: 'Neu', description: '', cardColumn: 'To Do' } });
  });

  it('fits only while everything it was prepared against is still the same', () => {
    expect(fitsBoard(changes, board)).toBe(true);
    const moved = (id: string, values: Partial<WhiteboardNode>) => ({ ...board, nodes: board.nodes.map(item => item.id === id ? { ...item, ...values } : item) });
    // Someone else may work on the same box, as long as it is not the same thing.
    expect(fitsBoard(changes, moved('a', { description: 'Notiz', updatedAt: 'later' }))).toBe(true);
    expect(fitsBoard(changes, moved('a', { x: 40, updatedAt: 'later' }))).toBe(false);
    expect(fitsBoard(changes, moved('c', { updatedAt: 'later' }))).toBe(false);
    expect(fitsBoard(changes, { ...board, nodes: board.nodes.slice(1) })).toBe(false);
    expect(fitsBoard(changes, { ...board, edges: [...board.edges, edge('ad', 'a', 'd')] })).toBe(false);
    expect(fitsBoard(changes, { ...board, edges: board.edges.slice(1) })).toBe(false);
    expect(fitsBoard(changes, { ...board, nodes: [...board.nodes, node('n', 0)] })).toBe(false);
    const again: WhiteboardChange[] = [{ kind: 'create-edge', id: 'x', sourceId: 'a', targetId: 'b' }];
    expect(fitsBoard(again, board)).toBe(false);
    expect(fitsBoard([{ kind: 'delete-edge', id: 'ab', expectedUpdatedAt: at }, ...again], board)).toBe(true);
  });

  it('says which new box is a card, and stops fitting once that card is gone or already there', () => {
    const placed: WhiteboardChange[] = [{ kind: 'create-node', id: 'n', title: 'Automat bauen', x: 0, y: 200, cardId: 'card' }];
    expect(proposalParts(placed, board, item => item.title)).toMatchObject([{ key: 'add:n', card: true, title: 'Automat bauen' }]);
    expect(proposalParts(changes, board, item => item.title)[2]).not.toHaveProperty('card');
    const shown = previewProposal({ nodes: [], edges: [] }, placed, board, { move: '', edit: '', add: 'Neu', remove: '', card: 'Vorhandene Karte' }, new Map(),
      ({ title, description }) => ({ data: { label: title, description } }));
    expect(shown.nodes.at(-1)!.data).toEqual({ label: 'Automat bauen', description: 'Vorhandene Karte' });
    const there = (extra: object = {}): WhiteboardNode => ({ ...node('x', 0), reference: { kind: 'card', cardId: 'card' }, ...extra });
    expect(fitsBoard(placed, board)).toBe(true);
    expect(fitsBoard(placed, { ...board, cards: new Set(['card']) })).toBe(true);
    expect(fitsBoard(placed, { ...board, cards: new Set() })).toBe(false);
    expect(fitsBoard(placed, { ...board, nodes: [there()] })).toBe(false);
    expect(fitsBoard(placed, { ...board, nodes: [there({ boardId: 'inside' })] })).toBe(true);
  });
});

describe('edits that reach into inner whiteboards', () => {
  const shop = { ...node('shop', 900), title: 'Laden', subBoard: true as const }, shelf = { ...node('shelf', 0), boardId: 'shop' };
  const nodes = [...board.nodes, shop, shelf];
  const whole = { nodes, edges: board.edges, sections: [] };
  const open = { nodes: nodes.filter(item => !('boardId' in item)), edges: board.edges, whole, boardId: null };
  const inner: WhiteboardChange[] = [
    { kind: 'create-node', id: 'till', title: 'Kasse', x: 0, y: 400, subBoard: true },
    { kind: 'create-node', id: 'pay', title: 'Zahlung', x: 0, y: 0, boardId: 'till' },
    { kind: 'create-node', id: 'safe', title: 'Tresor', x: 300, y: 0, boardId: 'till', subBoard: true },
    { kind: 'create-node', id: 'coin', title: 'Münzen', x: 0, y: 0, boardId: 'safe' },
    { kind: 'create-node', id: 'tea', title: 'Tee', x: 300, y: 0, boardId: 'shop' },
    { kind: 'create-edge', id: 'line', sourceId: 'shelf', targetId: 'tea' },
  ];
  const names = (item: WhiteboardNode) => item.title;

  it('lists each new box by the whiteboard it goes into', () => {
    expect(proposalParts(inner, open, names)).toMatchObject([
      { key: 'add:till', board: true, boxes: ['till'], needs: [], into: { id: '', title: '' } },
      { key: 'add:pay', boxes: ['till'], needs: ['add:till'], into: { id: 'till', title: 'Kasse', board: true } },
      { key: 'add:safe', boxes: ['till'], needs: ['add:till'], into: { id: 'till' } },
      { key: 'add:coin', boxes: ['till'], needs: ['add:safe'], into: { id: 'safe', title: 'Kasse / Tresor', board: true } },
      { key: 'add:tea', boxes: ['shop'], needs: [], into: { id: 'shop', title: 'Laden' } },
      // Both ends lie in there, so the canvas shows the box that leads to them.
      { key: 'connect:line', title: 'Box shelf → Tee', boxes: ['shop'], needs: ['add:tea'] },
    ]);
    expect(proposalParts(inner, open, names)[4]!.into).not.toHaveProperty('board');
  });

  it('leaves out everything inside once a new whiteboard is not wanted', () => {
    const left = (...off: string[]) => chosenChanges(inner, new Set(off), open).map(change => change.id);
    expect(left()).toEqual(['till', 'pay', 'safe', 'coin', 'tea', 'line']);
    expect(left('add:till')).toEqual(['tea', 'line']);
    expect(left('add:safe')).toEqual(['till', 'pay', 'tea', 'line']);
    expect(left('add:tea')).toEqual(['till', 'pay', 'safe', 'coin']);
  });

  it('fits as long as the whiteboards it goes into are there', () => {
    expect(fitsBoard(inner, open)).toBe(true);
    expect(fitsBoard(inner.slice(1), open)).toBe(false);
    const without = (id: string) => ({ ...open, nodes: open.nodes.filter(item => item.id !== id), whole: { ...whole, nodes: nodes.filter(item => item.id !== id) } });
    expect(fitsBoard(inner, without('shop'))).toBe(false);
    expect(fitsBoard(inner, without('shelf'))).toBe(false);
    expect(fitsBoard(inner, without('a'))).toBe(true);
  });

  it('draws only the open level and marks a whiteboard that gets more boxes', () => {
    const flow = { nodes: open.nodes.map(item => ({ id: item.id, position: { x: item.x, y: item.y }, data: {}, className: 'wb-node' })), edges: [] };
    const looks: Array<object> = [];
    const shown = previewProposal(flow, inner, open, { move: '', edit: '', add: 'Neu', remove: '' }, new Map(), values => { looks.push(values); return { data: {} }; });
    expect(shown.nodes.map(item => item.id)).toEqual(['a', 'b', 'c', 'd', 'shop', 'till']);
    expect(looks).toMatchObject([{ title: 'Kasse', boardId: 'till' }]);
    const tile = shown.nodes.find(item => item.id === 'shop')!;
    expect(tile.className).toContain('wb-proposed-add');
    expect((tile.style as Record<string, string>)['--wb-proposed']).toBe('"+1"');
    expect(shown.nodes[0]!.className).toBe('wb-node');
    expect(shown.edges).toEqual([]);
  });

  it('knows the whiteboard as it would be afterwards, for the small drawings on the tiles', () => {
    const after = proposedWhole([...inner, { kind: 'update-node', id: 'a', base: { x: 0 }, x: 70 }, { kind: 'delete-node', id: 'd', expectedUpdatedAt: at }, { kind: 'delete-edge', id: 'cd', expectedUpdatedAt: at }], open)!;
    expect(after.nodes.filter(item => item.boardId === 'till').map(item => item.title)).toEqual(['Zahlung', 'Tresor']);
    expect(after.nodes.find(item => item.id === 'till')).toMatchObject({ subBoard: true });
    expect(after.nodes.find(item => item.id === 'a')).toMatchObject({ x: 70, title: 'Box a' });
    expect(after.nodes.some(item => item.id === 'd')).toBe(false);
    expect(after.edges.map(item => item.id)).toEqual(['ab', 'bc', 'line']);
    expect(proposedWhole(inner, board)).toBeNull();
    expect(nodes).toHaveLength(6);
  });

  it('knows whether anything of a saved set is still there', () => {
    const one = (index: number) => [changes[index]!];
    const now = (nodes = board.nodes, edges = board.edges) => ({ nodes, edges });
    const [a, ...others] = board.nodes, [ab, bc, cd] = board.edges;
    // Nothing of it is on this board: not saved yet, or taken back.
    expect(stillThere(changes, board)).toBe(false);
    expect(stillThere(one(0), now([{ ...a!, y: 200 }, ...others]))).toBe(true);
    // The box went somewhere else afterwards. That is not the plan.
    expect(stillThere(one(0), now([{ ...a!, y: 77 }, ...others]))).toBe(false);
    expect(stillThere(one(0), now(others))).toBe(false);
    expect(stillThere(one(1), now([...board.nodes, node('n', 300)]))).toBe(true);
    expect(stillThere(one(2), now(undefined, [{ ...ab!, label: 'dann' }, bc!, cd!]))).toBe(true);
    expect(stillThere(one(3), now(undefined, [ab!, cd!]))).toBe(true);
    expect(stillThere(one(5), now(board.nodes.filter(item => item.id !== 'c')))).toBe(true);
    expect(stillThere(one(7), now(undefined, [...board.edges, edge('an', 'a', 'n')]))).toBe(true);
    // Part of it is enough, and other levels count too.
    expect(stillThere(changes, now([...board.nodes, node('n', 300)]))).toBe(true);
    expect(stillThere(one(1), { ...now([]), whole: { nodes: [node('n', 300)], edges: [] } })).toBe(true);
    const column: WhiteboardChange[] = [{ kind: 'create-section', id: 's', title: 'Spalte', x: 0, y: 0, layout: 'column' }];
    expect(stillThere(column, { ...board, whole: board })).toBe(false);
    expect(stillThere(column, { ...board, whole: { ...board, sections: [{ id: 's', projectId: 'p', title: 'Spalte', x: 0, y: 0, width: 300, height: 200, createdAt: at, updatedAt: at }] } })).toBe(true);
  });
});
