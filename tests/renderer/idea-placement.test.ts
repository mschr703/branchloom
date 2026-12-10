import { expect, it } from 'vitest';
import { currentIdeaPlacement, type IdeaPlacementDraft } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';

it('compares the reviewed board in SQL column, position, creation and ID order even when the snapshot arrives shuffled', () => {
  const stamp = '2026-12-10T18:00:00.000Z';
  const a = { id: 'a', title: 'A', updatedAt: stamp, columnId: 'todo', createdAt: stamp, position: 0, archivedAt: null };
  const b = { id: 'b', title: 'B', updatedAt: stamp, columnId: 'todo', createdAt: stamp, position: 0, archivedAt: null };
  const c = { id: 'c', title: 'C', updatedAt: stamp, columnId: 'later', createdAt: stamp, position: 0, archivedAt: null };
  const snapshot = {
    columns: [{ id: 'later', name: 'Later', position: 1, autoStart: false },
      { id: 'todo', name: 'To Do', position: 0, autoStart: false }],
    cards: [c, b, a], queue: { state: 'off' },
  } as ProjectSnapshot;
  const placement: IdeaPlacementDraft = { columnId: 'todo', afterCardId: a.id,
    reviewedOrder: [a.id, b.id], reviewedAnchorUpdatedAt: stamp,
    reviewedBoard: [
      { id: a.id, title: a.title, updatedAt: stamp, columnId: 'todo', columnName: 'To Do', position: 0 },
      { id: b.id, title: b.title, updatedAt: stamp, columnId: 'todo', columnName: 'To Do', position: 0 },
      { id: c.id, title: c.title, updatedAt: stamp, columnId: 'later', columnName: 'Later', position: 0 },
    ] };
  expect(currentIdeaPlacement(placement, snapshot)).toBe(true);
  expect(currentIdeaPlacement(placement, { ...snapshot, cards: [{ ...b, title: 'Changed B', updatedAt: '2026-12-11T00:00:00.000Z' }, c, a] })).toBe(false);
  expect(currentIdeaPlacement(placement, { ...snapshot, columns: snapshot.columns.map((column) => column.id === 'later'
    ? { ...column, name: 'Renamed' } : column) })).toBe(false);
});
