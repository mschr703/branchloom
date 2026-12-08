import { describe, expect, it } from 'vitest';
import type { WhiteboardDiscussionReply } from '../../src/shared/whiteboard-discussion';
import type { WhiteboardNode } from '../../src/shared/types';
import { stageWhiteboardRevision } from '../../src/renderer/whiteboard-proposal';

const node = (reference: WhiteboardNode['reference'] = null): WhiteboardNode => ({
  id: 'node-1', projectId: 'project', title: 'Current plan', description: 'First pass',
  x: 0, y: 0, width: null, height: null, shape: 'note', reference,
  createdAt: '2026-01-01', updatedAt: '2026-01-02', planState: 'draft', materialUrl: null,
});

const reply = (suggestedNodeId = 'node-1'): WhiteboardDiscussionReply => ({
  answer: 'Refine the plan.', citedNodeIds: ['node-1'], citedProjectSourceIds: [], sources: [], projectSources: [], indexedAt: null,
  connections: [], suggestedTitle: 'Revised plan', suggestedDescription: 'Second pass', suggestedNodeId,
});

describe('Whiteboard AI revision staging', () => {
  it('prepares an unsaved revision of the selected cited note with a freshness token', () => {
    expect(stageWhiteboardRevision(reply(), [node()], ['node-1'])).toEqual({
      id: 'node-1', title: 'Revised plan', description: 'Second pass', expectedUpdatedAt: '2026-01-02',
    });
  });

  it('does not stage changes for an unselected node or linked Kanban card', () => {
    expect(stageWhiteboardRevision(reply(), [node()], [])).toBeNull();
    expect(stageWhiteboardRevision(reply(), [node({ kind: 'card', cardId: 'task-1' })], ['node-1'])).toBeNull();
    expect(stageWhiteboardRevision(reply('unknown'), [node()], ['node-1'])).toBeNull();
  });
});
