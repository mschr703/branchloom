import type { TeamWhiteboardNode, TeamWhiteboardSnapshot } from '../shared/team-whiteboard';
import type { WhiteboardChecklistItem, WhiteboardNode } from '../shared/types';
import { WHITEBOARD_MAX_HEIGHT, WHITEBOARD_MAX_POSITION, WHITEBOARD_MAX_WIDTH,
  WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MIN_WIDTH } from '../shared/whiteboard-geometry';
import { MAX_WHITEBOARD_FREE_LINE_LENGTH } from '../shared/whiteboard-free-line';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function valid(condition: unknown): asserts condition {
  if (!condition) throw new Error('Coordinator returned an invalid team Whiteboard.');
}
const bounded = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
const coordinate = (n: number) => Number.isFinite(n) && Math.abs(n) <= WHITEBOARD_MAX_POSITION;
const text = (value: string, max: number) => typeof value === 'string' && value.length <= max && !value.includes('\0');

function checklist(items: WhiteboardChecklistItem[]) {
  valid(Array.isArray(items) && items.length <= 50);
  const seen = new Set<string>();
  return items.map(item => {
    valid(item && typeof item.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(item.id) && !seen.has(item.id)
      && text(item.text, 160) && item.text.trim() && typeof item.done === 'boolean');
    seen.add(item.id);
    return { id: item.id, text: item.text, done: item.done };
  });
}

export function localWhiteboardAttachment(node: WhiteboardNode) {
  return node.contentKind === 'image' || node.reference?.kind === 'file' || node.reference?.kind === 'folder'
    || Boolean(node.materialUrl);
}

/** Shared replies use an allowlist, including replays from older coordinators.
 * Local filenames may have been used as titles. Keep the position, never the attachment or its caption. */
export function projectTeamNode(node: TeamWhiteboardNode): TeamWhiteboardNode {
  const local = node.localAttachment === true || localWhiteboardAttachment(node);
  const linked = node.linkedTask;
  const reference = node.reference;
  const isList = !local && node.contentKind === 'checklist';
  return {
    id: node.id, projectId: node.projectId, title: local ? '[Local attachment]' : node.title,
    description: local ? '' : node.description, x: node.x, y: node.y, width: node.width, height: node.height,
    shape: node.shape, revision: node.revision, planState: node.planState,
    createdAt: node.createdAt, updatedAt: node.updatedAt, sectionId: node.sectionId ?? null,
    ...(local ? { localAttachment: true as const } : {}),
    reference: reference?.kind === 'card' ? { kind: 'card', cardId: reference.cardId }
      : reference?.kind === 'idea' ? { kind: 'idea', ideaId: reference.ideaId } : null,
    sourceIdeaId: node.sourceIdeaId ?? null,
    linkedTask: linked && reference?.kind === 'card' ? { cardId: linked.cardId, columnId: linked.columnId,
      columnName: linked.columnName, archived: linked.archived } : null,
    contentKind: isList ? 'checklist' : 'plain',
    checklistItems: isList && !node.checklistError ? checklist(node.checklistItems ?? []) : [],
    checklistError: isList && !!node.checklistError,
  };
}

/** Optional v1 additions must be bounded and belong to this exact project before reaching React Flow. */
export function checkedTeamWhiteboardProjection(value: TeamWhiteboardSnapshot): TeamWhiteboardSnapshot {
  const { projectId, revision, sections, lines } = value;
  const sectionIds = new Set<string>(), lineIds = new Set<string>();
  valid(sections === undefined || (Array.isArray(sections) && sections.length <= 100));
  valid(lines === undefined || (Array.isArray(lines) && lines.length <= 500));
  const checkedSections = sections?.map(section => {
    valid(section && section.projectId === projectId && typeof section.id === 'string' && uuid.test(section.id)
      && !sectionIds.has(section.id) && text(section.title, 120) && coordinate(section.x) && coordinate(section.y)
      && bounded(section.width, 260, 1400) && bounded(section.height, 180, 1800));
    sectionIds.add(section.id);
    const { id, title, x, y, width, height, createdAt, updatedAt } = section;
    return { id, projectId, title, x, y, width, height, createdAt, updatedAt };
  });
  const checkedLines = lines?.map(line => {
    valid(line && line.projectId === projectId && typeof line.id === 'string' && uuid.test(line.id) && !lineIds.has(line.id));
    const { id, x1, y1, x2, y2, label, lineStyle, endMarker, createdAt, updatedAt } = line;
    valid([x1, y1, x2, y2].every(coordinate) && text(label, 120) && ['solid', 'dashed'].includes(lineStyle)
      && ['none', 'arrow'].includes(endMarker));
    const length = Math.hypot(x2 - x1, y2 - y1);
    valid(length >= 8 && length <= MAX_WHITEBOARD_FREE_LINE_LENGTH);
    lineIds.add(id);
    return { id, projectId, x1, y1, x2, y2, label, lineStyle, endMarker, createdAt, updatedAt };
  });
  const nodes = value.nodes.map(node => {
    valid(node.projectId === projectId && coordinate(node.x) && coordinate(node.y) &&
      (node.width == null || bounded(node.width, WHITEBOARD_MIN_WIDTH, WHITEBOARD_MAX_WIDTH)) &&
      (node.height == null || bounded(node.height, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MAX_HEIGHT)) &&
      (node.sectionId == null || (typeof node.sectionId === 'string' && uuid.test(node.sectionId) && (!sections || sectionIds.has(node.sectionId)))) &&
      ['card', 'step', 'decision', 'terminator', 'document', 'data', 'note', 'text'].includes(node.shape));
    return projectTeamNode(node);
  });
  return { projectId, revision, nodes, edges: value.edges,
    ...(checkedSections && { sections: checkedSections }), ...(checkedLines && { lines: checkedLines }) };
}
