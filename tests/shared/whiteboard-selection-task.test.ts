import { expect, it } from 'vitest';
import type { WhiteboardNode } from '../../src/shared/types';
import { isWhiteboardSelectionTask } from '../../src/shared/whiteboard-selection-task';

it('never offers a sub-board as a task', () => {
  const box = { id: 'box', projectId: 'p', title: 'Automat', description: '', x: 0, y: 0, width: null, height: null, shape: 'card',
    planState: 'accepted', reference: null, updatedAt: '' } as unknown as WhiteboardNode;
  expect(isWhiteboardSelectionTask(box)).toBe(true);
  expect(isWhiteboardSelectionTask({ ...box, subBoard: true })).toBe(false);
});
