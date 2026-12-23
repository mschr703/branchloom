import type { TeamWhiteboardNode, TeamWhiteboardOperation, TeamWhiteboardSnapshot } from '../shared/team-whiteboard';
import { whiteboardInside, whiteboardLevel } from '../shared/whiteboard-levels';
import type { StudioStore } from './store';
import { localWhiteboardAttachment } from './team-whiteboard-projection';
import { deleteWhiteboardNode, whiteboardSnapshot, type ColumnWrite } from './whiteboard';
import { whiteboardFreeLines } from './whiteboard-lines';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_DESCRIPTION = 2000;
const NAMED = 6;
const isUuid = (value: unknown) => typeof value === 'string' && UUID.test(value);
const isIds = (value: unknown, max: number) => Array.isArray(value) && value.length <= max && value.every(isUuid) && new Set(value).size === value.length;

/** The level of an item in a command. Absent and null both mean the main board. */
export const checkedLevel = (value: unknown) => value === undefined || value === null || isUuid(value);

export function checkedLevelOperation(item: Record<string, unknown>): boolean {
  if (item.kind === 'delete-board') return Number.isSafeInteger(item.contents) && (item.contents as number) >= 0;
  return isIds(item.nodeIds, 500) && (item.sectionIds === undefined || isIds(item.sectionIds, 100)) && (item.lineIds === undefined || isIds(item.lineIds, 500))
    && (item.boardId === null || isUuid(item.boardId)) && typeof item.expected === 'string' && item.expected.length <= 64
    && (item.newBoard === undefined || (typeof item.newBoard === 'string' && item.boardId !== null));
}

/** What an app without levels gets. Its canvas shows the main board. A sub-board is a locked box there that says what lies in it. */
export function olderTeamWhiteboard(whole: TeamWhiteboardSnapshot): TeamWhiteboardSnapshot {
  const { levelsEnabled: _, ...board } = whiteboardLevel(whole, null);
  return { ...board, nodes: board.nodes.map(({ subBoard, ...node }) => subBoard ? { ...node, description: summary(whole, node) } : node),
    ...(whole.lines && { lines: whole.lines.filter(line => !line.boardId) }) };
}

function summary(whole: TeamWhiteboardSnapshot, box: TeamWhiteboardNode): string {
  const { direct } = whiteboardInside(whole, box.id);
  const names = whole.nodes.filter(node => node.boardId === box.id && !node.localAttachment).map(node => node.title);
  const list = names.slice(0, NAMED).join(', ') + (names.length > NAMED ? ' …' : '');
  const text = direct ? `Unterboard mit ${direct} ${direct === 1 ? 'Element' : 'Elementen'}${list && ': ' + list}. Zum Öffnen Branchloom aktualisieren.`
    : 'Leeres Unterboard. Zum Öffnen Branchloom aktualisieren.';
  return (box.description ? text + '\n\n' + box.description : text).slice(0, MAX_DESCRIPTION);
}

export interface TeamBoardRemoval { changed: string; accepted: string; attachment: string; linked: string; reviewer(): boolean; write: ColumnWrite }

/** Removes a sub-board with its contents. What a team cannot remove one by one does not disappear this way either. */
export function deleteTeamBoard(store: StudioStore, projectId: string, operation: Extract<TeamWhiteboardOperation, { kind: 'delete-board' }>, rules: TeamBoardRemoval): void {
  const { id, contents } = operation;
  const whole = { ...whiteboardSnapshot(store, projectId), lines: whiteboardFreeLines(store, projectId) };
  if (!whole.nodes.find(node => node.id === id)?.subBoard) throw new Error(rules.changed);
  const inside = whiteboardInside(whole, id);
  if (inside.total !== contents) throw new Error(rules.changed);
  for (const node of whole.nodes) {
    if (!inside.ids.has(node.id) || node.subBoard) continue;
    if (node.reference?.kind === 'card' || node.planState === 'accepted') throw new Error(rules.linked);
    if (localWhiteboardAttachment(node)) throw new Error(rules.attachment);
  }
  const gone = (end: string) => end === id || inside.ids.has(end);
  if (whole.edges.some(edge => (gone(edge.sourceId) || gone(edge.targetId)) && (edge.cardId || edge.planState === 'accepted'))) throw new Error(rules.linked);
  // The team only reads areas and lines. A person who may change the plan can still clear them away.
  const teamColumns = new Set((store.db.prepare('SELECT id FROM whiteboard_sections WHERE project_id = ? AND team_column = 1').all(projectId) as Array<{ id: string }>).map(row => row.id));
  const boards = new Set([id, ...whole.nodes.filter(node => node.subBoard && inside.ids.has(node.id)).map(node => node.id)]);
  const readOnly = [...(whole.sections ?? []).filter(section => !teamColumns.has(section.id)), ...whole.lines];
  if (readOnly.some(item => item.boardId && boards.has(item.boardId)) && !rules.reviewer()) throw new Error(rules.accepted);
  deleteWhiteboardNode(store, { projectId, id, contents }, rules.write);
}
