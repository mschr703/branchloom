import type { Idea } from '../shared/ideas';
import type { StudioAPI, WhiteboardNode } from '../shared/types';
import { nextChatCanvasPosition } from './project-chat-canvas';

const MAX_DESCRIPTION = 2_000;
const EXCERPT_SUFFIX = '\n\nAuszug · Die vollständige Notiz bleibt im Ideenraum.';

/** A source-bound placement never consumes the idea or creates an executable task. */
export async function placeIdeaOnWhiteboard(
  api: Pick<StudioAPI, 'whiteboard' | 'createWhiteboardNode' | 'teamProjectLink'>,
  projectId: string,
  idea: Idea,
  isActiveProject: () => boolean,
): Promise<WhiteboardNode> {
  if (idea.projectId !== projectId || !idea.id) throw new Error('Die Notiz gehört nicht zum aktuellen Projekt.');
  if (await api.teamProjectLink(projectId)) throw new Error('Für Teamprojekte ist die Übernahme ins gemeinsame Whiteboard noch nicht verfügbar.');
  if (!isActiveProject()) throw new Error('Das Projekt wurde gewechselt. Die Notiz wurde nicht platziert.');
  const board = await api.whiteboard(projectId);
  if (!isActiveProject()) throw new Error('Das Projekt wurde gewechselt. Die Notiz wurde nicht platziert.');
  const existing = board.nodes.find((node) => node.reference?.kind === 'idea' && node.reference.ideaId === idea.id);
  if (existing) return existing;
  const title = idea.title.trim().slice(0, 120);
  if (!title) throw new Error('Die Notiz braucht einen Titel, bevor sie auf das Whiteboard kommt.');
  const body = idea.body.trim();
  const description = body.length <= MAX_DESCRIPTION ? body : `${body.slice(0, MAX_DESCRIPTION - EXCERPT_SUFFIX.length).trimEnd()}${EXCERPT_SUFFIX}`;
  return api.createWhiteboardNode({
    projectId, title, description, shape: 'note', reference: { kind: 'idea', ideaId: idea.id },
    planState: 'draft', ...nextChatCanvasPosition(board.nodes),
  });
}
