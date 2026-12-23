import { describe, expect, it } from 'vitest';
import type { Card, Column, WhiteboardNode } from '../../src/shared/types';
import { whiteboardInbox } from '../../src/shared/whiteboard-inbox';

const columns = [
  { id: 'done', projectId: 'p', name: 'Fertig', position: 2 },
  { id: 'todo', projectId: 'p', name: 'Offen', position: 0 },
  { id: 'work', projectId: 'p', name: 'In Arbeit', position: 1 },
] as Column[];
const card = (id: string, extra: Partial<Card> = {}) => ({ id, projectId: 'p', columnId: 'todo', title: 'Karte ' + id, position: 0,
  createdAt: '2026-12-01T10:00:00.000Z', archivedAt: null, completedAt: null, ...extra }) as Card;
const box = (cardId: string, boardId?: string) => ({ id: 'box-' + cardId, projectId: 'p', reference: { kind: 'card', cardId }, ...(boardId && { boardId }) }) as WhiteboardNode;
const ids = (cards: Array<{ id: string }>) => cards.map(item => item.id);

describe('cards that wait for a place on the whiteboard', () => {
  it('lists the newest card first and names its column', () => {
    const { waiting } = whiteboardInbox('p', columns, [
      card('old'), card('new', { createdAt: '2026-12-03T10:00:00.000Z', columnId: 'work' }), card('middle', { createdAt: '2026-12-02T10:00:00.000Z' }),
    ], []);
    expect(ids(waiting)).toEqual(['new', 'middle', 'old']);
    expect(waiting[0]).toMatchObject({ title: 'Karte new', columnName: 'In Arbeit' });
  });

  it('keeps the order of the board for cards that arrived together', () => {
    const { waiting } = whiteboardInbox('p', columns, [
      card('c', { columnId: 'work' }), card('b', { position: 1 }), card('a'),
    ], []);
    expect(ids(waiting)).toEqual(['a', 'b', 'c']);
  });

  it('leaves out every card that has a box, no matter on which level', () => {
    const { waiting } = whiteboardInbox('p', columns, [card('main'), card('inside'), card('free')], [box('main'), box('inside', 'sub')]);
    expect(ids(waiting)).toEqual(['free']);
  });

  it('leaves out archived and finished cards and those of another project', () => {
    const { waiting } = whiteboardInbox('p', columns, [
      card('archived', { archivedAt: '2026-12-02' }), card('completed', { completedAt: '2026-12-02' }), card('done', { columnId: 'done' }),
      card('foreign', { projectId: 'q' }), card('lost', { columnId: 'gone' }), card('open'),
    ], []);
    expect(ids(waiting)).toEqual(['open']);
  });

  it('sets hidden cards apart until they have a box', () => {
    const cards = [card('hidden'), card('open'), card('placed')];
    const { waiting, hidden } = whiteboardInbox('p', columns, cards, [box('placed')], ['hidden', 'placed', 'unknown']);
    expect(ids(waiting)).toEqual(['open']);
    expect(ids(hidden)).toEqual(['hidden']);
  });

  it('leaves out cards that only inform, since nobody plans them', () => {
    const { waiting, hidden } = whiteboardInbox('p', columns, [card('info'), card('hidden info'), card('open')], [], ['hidden info'], ['info', 'hidden info']);
    expect(ids(waiting)).toEqual(['open']);
    expect(hidden).toEqual([]);
  });
});
