import { describe, expect, it, vi } from 'vitest';
import { placeIdeaOnWhiteboard } from '../../src/renderer/idea-whiteboard';
import type { Idea } from '../../src/shared/ideas';
import type { StudioAPI, WhiteboardNode } from '../../src/shared/types';

const idea: Idea = {
  id: 'idea-one', projectId: 'project-one', title: 'Plan the onboarding', body: 'Sketch the first-run path',
  category: 'idea', turns: [], cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};
const node = {
  id: 'node-one', projectId: 'project-one', title: idea.title, description: idea.body, x: 40, y: 40,
  width: null, height: null, shape: 'note', reference: { kind: 'idea', ideaId: idea.id },
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
} as WhiteboardNode;

function api(nodes: WhiteboardNode[] = [], hosted = false) {
  const teamProjectLink = vi.fn(async () => hosted ? { workspaceId: 'team-one' } : null);
  const whiteboard = vi.fn(async () => ({ nodes, edges: [] }));
  const createWhiteboardNode = vi.fn(async () => node);
  return { teamProjectLink, whiteboard, createWhiteboardNode } as Pick<StudioAPI, 'teamProjectLink' | 'whiteboard' | 'createWhiteboardNode'> & {
    teamProjectLink: typeof teamProjectLink; whiteboard: typeof whiteboard; createWhiteboardNode: typeof createWhiteboardNode;
  };
}

describe('idea to whiteboard placement', () => {
  it('creates one source-bound draft note without changing the idea or making a board task', async () => {
    const studio = api();
    const placed = await placeIdeaOnWhiteboard(studio, 'project-one', idea, () => true);
    expect(placed.id).toBe('node-one');
    expect(studio.createWhiteboardNode).toHaveBeenCalledOnce();
    expect(studio.createWhiteboardNode).toHaveBeenCalledWith({
      projectId: 'project-one', title: idea.title, description: idea.body, shape: 'note',
      reference: { kind: 'idea', ideaId: idea.id }, planState: 'draft', x: 40, y: 40,
    });
  });

  it('reopens the existing placement instead of duplicating a source', async () => {
    const studio = api([node]);
    expect(await placeIdeaOnWhiteboard(studio, 'project-one', idea, () => true)).toBe(node);
    expect(studio.createWhiteboardNode).not.toHaveBeenCalled();
  });

  it('rejects hosted projects before reading or writing the local whiteboard', async () => {
    const studio = api([], true);
    await expect(placeIdeaOnWhiteboard(studio, 'project-one', idea, () => true)).rejects.toThrow('Teamprojekte');
    expect(studio.whiteboard).not.toHaveBeenCalled();
    expect(studio.createWhiteboardNode).not.toHaveBeenCalled();
  });

  it('rejects a project switch after the read and never creates a node', async () => {
    const studio = api();
    let active = true;
    studio.whiteboard.mockImplementationOnce(async () => { active = false; return { nodes: [], edges: [] }; });
    await expect(placeIdeaOnWhiteboard(studio, 'project-one', idea, () => active)).rejects.toThrow('gewechselt');
    expect(studio.createWhiteboardNode).not.toHaveBeenCalled();
  });

  it('rejects a foreign idea before any project lookup', async () => {
    const studio = api();
    await expect(placeIdeaOnWhiteboard(studio, 'another-project', idea, () => true)).rejects.toThrow('gehört nicht');
    expect(studio.teamProjectLink).not.toHaveBeenCalled();
  });

  it('keeps long source content within the whiteboard limit and says it is an excerpt', async () => {
    const studio = api();
    await placeIdeaOnWhiteboard(studio, 'project-one', { ...idea, body: 'A'.repeat(8_000) }, () => true);
    const input = studio.createWhiteboardNode.mock.calls[0]?.[0];
    expect(input?.description).toHaveLength(2_000);
    expect(input?.description).toContain('vollständige Notiz bleibt im Ideenraum');
  });
});
