import { describe, expect, it } from 'vitest';
import type { WhiteboardDiscussionReply } from '../../src/shared/whiteboard-discussion';
import type { WhiteboardEdge, WhiteboardNode } from '../../src/shared/types';
import { discussionConnectionsCurrent, discussionIdeaSourceState, discussionSourceState, stageWhiteboardRevision } from '../../src/renderer/whiteboard-proposal';

const node = (reference: WhiteboardNode['reference'] = null): WhiteboardNode => ({
  id: 'node-1', projectId: 'project', title: 'Current plan', description: 'First pass',
  x: 0, y: 0, width: null, height: null, shape: 'note', reference,
  createdAt: '2026-01-01', updatedAt: '2026-01-02', planState: 'draft', materialUrl: null,
});

const reply = (suggestedNodeId = 'node-1'): WhiteboardDiscussionReply => ({
  answer: 'Refine the plan.', citedNodeIds: ['node-1'], citedProjectSourceIds: [],
  sources: [{ id: 'node-1', shape: 'note', title: 'Current plan', description: 'First pass', reference: null, cardStatus: null,
    ideaSource: null, updatedAt: '2026-01-02', planState: 'draft' }], projectSources: [], indexedAt: null,
  connections: [], suggestedTitle: 'Revised plan', suggestedDescription: 'Second pass', suggestedNodeId,
});

describe('Whiteboard AI revision staging', () => {
  it('prepares an unsaved revision of the selected cited note with a freshness token', () => {
    expect(stageWhiteboardRevision(reply(), [node()], ['node-1'])).toEqual({
      id: 'node-1', title: 'Revised plan', description: 'Second pass', expectedUpdatedAt: '2026-01-02',
    });
    expect(stageWhiteboardRevision(reply(), [node()], ['node-1'], { title: true, description: false })).toEqual({
      id: 'node-1', title: 'Revised plan', description: 'First pass', expectedUpdatedAt: '2026-01-02',
    });
    expect(stageWhiteboardRevision(reply(), [node()], ['node-1'], { title: false, description: true })).toEqual({
      id: 'node-1', title: 'Current plan', description: 'Second pass', expectedUpdatedAt: '2026-01-02',
    });
    expect(stageWhiteboardRevision(reply(), [node()], ['node-1'], { title: false, description: false })).toBeNull();
  });

  it('does not stage changes for an unselected node or linked Kanban card', () => {
    expect(stageWhiteboardRevision(reply(), [node()], [])).toBeNull();
    expect(stageWhiteboardRevision(reply(), [node({ kind: 'card', cardId: 'task-1' })], ['node-1'])).toBeNull();
    expect(stageWhiteboardRevision(reply('unknown'), [node()], ['node-1'])).toBeNull();
  });

  it('marks changed or removed citations and refuses a revision from an older source', () => {
    expect(discussionSourceState(reply().sources[0], node(), 'Current plan')).toBe('current');
    expect(discussionSourceState(reply().sources[0], { ...node(), updatedAt: '2026-01-03' }, 'Current plan')).toBe('changed');
    expect(discussionSourceState(reply().sources[0], node(), 'Renamed card')).toBe('changed');
    expect(discussionSourceState({ ...reply().sources[0], cardStatus: 'To do' }, node(), 'Current plan', 'Done')).toBe('changed');
    expect(discussionSourceState(reply().sources[0], undefined, undefined)).toBe('removed');
    expect(stageWhiteboardRevision(reply(), [{ ...node(), updatedAt: '2026-01-03' }], ['node-1'])).toBeNull();
  });

  it('detects an edited or removed idea behind an unchanged Whiteboard box', () => {
    const source = { ...reply().sources[0], ideaSource: { title: 'Origin', body: 'Initial idea', updatedAt: '2026-01-02' } };
    const linkedNode = { ...node(), sourceIdeaId: 'idea-1' };
    const idea = { id: 'idea-1', projectId: 'project', title: 'Origin', body: 'Initial idea', category: 'idea' as const,
      turns: [], cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null, createdAt: '2026-01-01', updatedAt: '2026-01-02' };
    expect(discussionIdeaSourceState(source, linkedNode, [idea])).toBe('current');
    expect(discussionIdeaSourceState(source, linkedNode, [{ ...idea, body: 'Edited idea', updatedAt: '2026-01-03' }])).toBe('changed');
    expect(discussionIdeaSourceState(source, linkedNode, [])).toBe('removed');
  });

  it('invalidates an answer if a selected connection changes, appears, or disappears', () => {
    const edge = { id: 'edge-1', projectId: 'project', sourceId: 'node-1', targetId: 'node-2', label: 'Maybe',
      planState: 'draft' as const, updatedAt: '2026-01-02', createdAt: '2026-01-01', lineStyle: 'solid' as const,
      endMarker: 'none' as const, cardId: null } satisfies WhiteboardEdge;
    const expected = [{ id: edge.id, sourceId: edge.sourceId, targetId: edge.targetId, label: edge.label,
      planState: 'draft' as const, updatedAt: edge.updatedAt, runDependency: null }];
    const selected = ['node-1', 'node-2'];
    expect(discussionConnectionsCurrent(expected, [edge], selected)).toBe(true);
    expect(discussionConnectionsCurrent(expected, [{ ...edge, planState: 'accepted' }], selected)).toBe(false);
    expect(discussionConnectionsCurrent(expected, [{ ...edge, label: 'Confirmed' }], selected)).toBe(false);
    expect(discussionConnectionsCurrent(expected, [{ ...edge, runDependency: { childCardId: 'b', prerequisiteCardId: 'a' } }], selected)).toBe(false);
    expect(discussionConnectionsCurrent(expected, [], selected)).toBe(false);
    expect(discussionConnectionsCurrent([], [edge], selected)).toBe(false);
  });
});
