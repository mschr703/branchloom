import { describe, expect, it } from 'vitest';
import { discussionNotePosition } from '../../src/renderer/whiteboard-selection';
import type { WhiteboardNode } from '../../src/shared/types';

const node = (id: string, x: number, y: number, width: number | null = null): WhiteboardNode => ({
  id, projectId: 'project', title: id, description: '', x, y, width, height: null,
  shape: 'card', reference: null, createdAt: '2026-01-01', updatedAt: '2026-01-01',
});

describe('Whiteboard discussion note placement', () => {
  it('places a proposed note beside the selected group without changing saved box positions', () => {
    const nodes = [node('a', 100, 240, 300), node('b', 480, 130), node('unselected', 2000, 0)];
    const before = structuredClone(nodes);
    expect(discussionNotePosition(nodes, ['a', 'b'])).toEqual({ x: 764, y: 130 });
    expect(nodes).toEqual(before);
  });

  it('does not create a position when the selection is stale', () => {
    expect(discussionNotePosition([node('a', 0, 0)], ['removed'])).toBeNull();
  });
});
