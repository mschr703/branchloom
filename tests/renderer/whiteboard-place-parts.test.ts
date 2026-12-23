import { describe, expect, it } from 'vitest';
import type { WhiteboardNode, WhiteboardSection } from '../../src/shared/types';
import type { WhiteboardChange } from '../../src/shared/whiteboard-changes';
import { chosenChanges, fitsBoard, previewProposal, proposalParts, type ProposalBoard } from '../../src/renderer/whiteboard-proposal-parts';
import { createWhiteboardSectionNodes } from '../../src/renderer/components/WhiteboardSectionLayer';

const at = '2026-01-01';
const node = (id: string, extra: Partial<WhiteboardNode> = {}): WhiteboardNode => ({ id, projectId: 'p', title: 'Box ' + id, description: '', x: 0, y: 0, width: null, height: null,
  shape: 'card', reference: null, planState: 'draft', createdAt: at, updatedAt: at, ...extra });
const section = (id: string, extra: Partial<WhiteboardSection> = {}): WhiteboardSection => ({ id, projectId: 'p', title: 'Bereich ' + id, x: 0, y: 0, width: 320, height: 240, createdAt: at, updatedAt: at, ...extra });
const add = (id: string, extra: object = {}): Extract<WhiteboardChange, { kind: 'create-node' }> => ({ kind: 'create-node', id, title: 'Karte ' + id, cardId: 'card-' + id, x: 0, y: 0, width: 288, ...extra });

const whole = {
  nodes: [node('shop', { subBoard: true, title: 'Shop' }), node('lager', { subBoard: true, title: 'Lager', boardId: 'shop' }), node('a', { sectionId: 'pay', x: 16, y: 60 }), node('far', { boardId: 'shop' })],
  sections: [section('pay', { layout: 'column', title: 'Bezahlen', height: 240 }), section('in', { title: 'Regal', boardId: 'lager' })],
};
const here = (boardId: string | null): ProposalBoard => ({ whole, boardId, edges: [], nodes: whole.nodes.filter(item => (item.boardId ?? null) === boardId), cards: new Set(['card-1', 'card-2', 'card-3', 'card-4', 'card-5']) });
const changes: WhiteboardChange[] = [
  { kind: 'create-section', id: 'new', title: 'Konto', x: 400, y: 0, layout: 'column' },
  add('1', { sectionId: 'new', x: 416, y: 60 }), add('2', { sectionId: 'new', x: 416, y: 182 }),
  add('3', { sectionId: 'pay', x: 16, y: 182 }), add('4', { sectionId: 'in', boardId: 'lager' }), add('5', { x: 900, y: 0 }),
];
const title = (item: WhiteboardNode) => item.title;

describe('cards on their way to a place', () => {
  it('names the place of every card and points to what is on the open level', () => {
    expect(proposalParts(changes, here(null), title)).toMatchObject([
      { key: 'add:1', group: 'add', card: true, into: { id: 'new', title: 'Konto', fresh: true }, boxes: ['1'] },
      { key: 'add:2', into: { id: 'new' } }, { key: 'add:3', into: { id: 'pay', title: 'Bezahlen' }, boxes: ['3'] },
      // It lies two levels down. The box that leads there is shown instead.
      { key: 'add:4', into: { id: 'in', title: 'Shop / Lager / Regal' }, boxes: ['shop'] },
      { key: 'add:5', into: { id: '', title: '' }, boxes: ['5'] }]);
    expect(proposalParts(changes, here(null), title)[2]!.into).not.toHaveProperty('fresh');
    expect(proposalParts(changes, here('shop'), title)[3]!.boxes).toEqual(['lager']);
    // From inside the shop nothing leads to the main board.
    expect(proposalParts(changes, here('shop'), title)[2]!.boxes).toEqual([]);
    const gone = { ...here(null), whole: { ...whole, sections: [] } };
    expect(proposalParts(changes, gone, title)[2]!.into).toEqual({ id: 'pay', title: null });
  });

  it('leaves a new column out together with its last card', () => {
    const ids = (off: string[]) => chosenChanges(changes, new Set(off), here(null)).map(change => change.id);
    expect(ids([])).toEqual(['new', '1', '2', '3', '4', '5']);
    expect(ids(['add:1'])).toEqual(['new', '2', '3', '4', '5']);
    expect(ids(['add:1', 'add:2'])).toEqual(['3', '4', '5']);
  });

  it('notices when a place or a card is gone', () => {
    const board = here(null);
    expect(fitsBoard(changes, board)).toBe(true);
    const later = (next: Partial<typeof whole>, extra: Partial<ProposalBoard> = {}) => fitsBoard(changes, { ...board, whole: { ...whole, ...next }, ...extra });
    expect(later({ sections: whole.sections.slice(1) })).toBe(false);
    expect(later({ sections: whole.sections.slice(0, 1) })).toBe(false);
    expect(later({ nodes: whole.nodes.filter(item => item.id !== 'lager') })).toBe(false);
    expect(later({ sections: [...whole.sections, section('new')] })).toBe(false);
    // Another window put the card on a level that is not open here.
    expect(later({ nodes: [...whole.nodes, node('there', { boardId: 'shop', reference: { kind: 'card', cardId: 'card-1' } })] })).toBe(false);
    expect(later({}, { cards: new Set(['card-1', 'card-2', 'card-3', 'card-4']) })).toBe(false);
    expect(fitsBoard([changes[1]!], board)).toBe(false);
    expect(fitsBoard([add('6', { boardId: 'pay', cardId: 'card-1' })], board)).toBe(false);
    // An area takes in only what lies on its own level.
    expect(fitsBoard([add('6', { sectionId: 'in', cardId: 'card-1' })], board)).toBe(false);
  });

  it('draws new and grown columns, and only what is on the open level', () => {
    const drawColumns = (sections: WhiteboardSection[], nodes: WhiteboardNode[]) => createWhiteboardSectionNodes({ sections, nodes, selectedSectionId: null, onResize() {}, disabled: true });
    const flow = { nodes: [...drawColumns([whole.sections[0]!], whole.nodes), { id: 'a', position: { x: 16, y: 60 }, data: {} }], edges: [] };
    const marks = { move: '', edit: '', add: 'Neu', remove: '', card: 'Vorhandene Karte' };
    const shown = previewProposal(flow, changes, here(null), marks, new Map(), undefined, drawColumns);
    const find = (id: string) => shown.nodes.find(item => item.id === id)!;
    expect(shown.nodes.map(item => item.id)).toEqual(['whiteboard-section:pay', 'whiteboard-section:new', 'a', '1', '2', '3', '5']);
    expect(find('whiteboard-section:pay')).toMatchObject({ style: { height: 308 }, data: { itemCount: 2, disabled: true } });
    expect(find('whiteboard-section:new')).toMatchObject({ position: { x: 400, y: 0 }, style: { width: 372, height: 300, '--wb-proposed': '"Neu"' }, measured: { width: 372, height: 300 }, selectable: false, draggable: false, data: { itemCount: 2 } });
    expect(find('whiteboard-section:new').className).toContain('wb-proposed-add');
    expect(find('2')).toMatchObject({ position: { x: 416, y: 174 }, style: { width: 288, height: 110 } });
    expect(find('2').className).toContain('wb-column-member');
    expect(find('2').className).not.toContain('wb-proposed');
    expect(find('3').className).toContain('wb-column-member wb-proposed wb-proposed-add');
    expect(find('5').className).not.toContain('wb-column-member');
    // Without its first card the column closes up, just as it will be saved.
    const fewer = previewProposal(flow, changes.filter(change => change.id !== '1'), here(null), marks, new Map(), undefined, drawColumns);
    expect(fewer.nodes.find(item => item.id === '2')).toMatchObject({ position: { x: 416, y: 52 } });
    expect(fewer.nodes.find(item => item.id === 'whiteboard-section:new')).toMatchObject({ style: { height: 180 } });
  });
});
