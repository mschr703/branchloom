import { MAX_WHITEBOARD_DEPTH } from '../shared/whiteboard-levels';
import { whiteboardMoveKey, whiteboardMovePlan, type WhiteboardMoveInput, type WhiteboardMoveRefusal } from '../shared/whiteboard-move';
import { WHITEBOARD_MAX_POSITION } from '../shared/whiteboard-geometry';
import type { WhiteboardEdge } from '../shared/types';
import type { StudioStore } from './store';
import { arrangeWhiteboardColumn, createWhiteboardNode, whiteboardSnapshot, type ColumnWrite } from './whiteboard';
import { refuseTeamProject } from './whiteboard-levels';
import { whiteboardFreeLines } from './whiteboard-lines';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REFUSED: Record<WhiteboardMoveRefusal, string> = {
  empty: 'Markiere zuerst, was verschoben werden soll.',
  missing: 'Ein markiertes Element gibt es nicht mehr. Prüfe die Auswahl noch einmal.',
  levels: 'Verschiebe nur Elemente von einer Ebene gemeinsam.',
  itself: 'Ein Whiteboard kann nicht in sich selbst liegen.',
  place: 'Dorthin lässt sich diese Auswahl nicht verschieben.',
  depth: `Whiteboards lassen sich höchstens ${MAX_WHITEBOARD_DEPTH} Ebenen tief anlegen.`,
};
const isIds = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 2_000 && value.every(id => typeof id === 'string');

/** Extra limits of a team, checked before anything is touched. `changed` is its answer when the preview no longer fits. */
export interface WhiteboardMoveRules { edge(edge: WhiteboardEdge): void; write: ColumnWrite; changed: string }

/** Moves marked items to the sub-board beside them, to a new one, or one level up. Nothing is copied, every id stays.
 * Returns how many boxes, areas and lines moved. */
export function moveWhiteboardItems(store: StudioStore, input: WhiteboardMoveInput, rules?: WhiteboardMoveRules): number {
  const { projectId, nodeIds, sectionIds = [], lineIds = [], boardId, newBoard, expected } = input;
  if (![nodeIds, sectionIds, lineIds].every(isIds) || (boardId !== null && typeof boardId !== 'string') || typeof expected !== 'string'
    || (newBoard !== undefined && (typeof newBoard !== 'string' || !UUID.test(boardId ?? '')))) throw new Error('Ungültige Auswahl für das Whiteboard.');
  return store.db.transaction(() => {
    store.project(projectId);
    if (!rules) refuseTeamProject(store, projectId);
    const whole = { ...whiteboardSnapshot(store, projectId), lines: whiteboardFreeLines(store, projectId) };
    const plan = whiteboardMovePlan(whole, { nodeIds, sectionIds, lineIds, boardId, newBoard });
    if (typeof plan === 'string') throw new Error(rules?.changed ?? REFUSED[plan]);
    if (plan.blocked.length) throw new Error('Eine bestätigte Startreihenfolge oder eine Karte aus einer Verbindung würde die Ebene verlassen. Verschiebe beide Boxen gemeinsam oder löse zuerst die Verbindung.');
    if (whiteboardMoveKey(plan) !== expected) throw new Error(rules?.changed ?? 'Das Whiteboard wurde inzwischen geändert. Prüfe die Vorschau noch einmal.');
    if (rules) {
      plan.nodeIds.forEach(rules.write.beforeMove);
      [...plan.removed, ...plan.joined.flatMap(pair => pair.from)].forEach(rules.edge);
    }
    if (newBoard !== undefined) createWhiteboardNode(store, { projectId, title: newBoard, x: plan.x, y: plan.y, boardId: plan.from, subBoard: true }, rules?.write, boardId!);

    const stamp = (last: string) => new Date(Math.max(Date.now(), Date.parse(last) + 1)).toISOString();
    const at = (value: number) => {
      if (Math.abs(value) > WHITEBOARD_MAX_POSITION) throw new Error('Auf der anderen Ebene ist an dieser Stelle kein Platz mehr.');
      return value;
    };
    const { dx, dy } = plan, areas = new Set(plan.sectionIds), left = new Set<string>();
    const moveSection = store.db.prepare('UPDATE whiteboard_sections SET board_id = ?, x = ?, y = ?, updated_at = ? WHERE id = ? AND project_id = ?');
    for (const item of whole.sections ?? []) if (areas.has(item.id)) moveSection.run(boardId, at(item.x + dx), at(item.y + dy), stamp(item.updatedAt), item.id, projectId);
    const moveNode = store.db.prepare(`UPDATE whiteboard_nodes SET board_id = ?, section_id = ?, x = ?, y = ?, updated_at = ?,
      content_revision = content_revision + 1 WHERE id = ? AND project_id = ?`);
    const nodes = new Set(plan.nodeIds);
    for (const item of whole.nodes) {
      if (!nodes.has(item.id)) continue;
      const area = item.sectionId && areas.has(item.sectionId) ? item.sectionId : null;
      if (item.sectionId && !area) left.add(item.sectionId);
      moveNode.run(boardId, area, at(item.x + dx), at(item.y + dy), stamp(item.updatedAt), item.id, projectId);
    }
    const moveLine = store.db.prepare(`UPDATE whiteboard_free_lines SET board_id = ?, x1 = ?, y1 = ?, x2 = ?, y2 = ?, updated_at = ? WHERE id = ? AND project_id = ?`);
    const drawn = new Set(plan.lineIds);
    for (const line of whole.lines) if (drawn.has(line.id))
      moveLine.run(boardId, at(line.x1 + dx), at(line.y1 + dy), at(line.x2 + dx), at(line.y2 + dy), stamp(line.updatedAt), line.id, projectId);
    // A column that lost a box closes the gap.
    for (const id of left) arrangeWhiteboardColumn(store, projectId, id, undefined, rules?.write);

    // Connections that are not needed any more go first, so that a pair of boxes is free for the one that stays.
    const remove = store.db.prepare('DELETE FROM whiteboard_edges WHERE id = ? AND project_id = ?');
    for (const edge of [...plan.removed, ...plan.joined.flatMap(pair => pair.from.filter(edge => edge.id !== pair.id))]) remove.run(edge.id, projectId);
    const rejoin = store.db.prepare(`UPDATE whiteboard_edges SET source_id = ?, target_id = ?, label = ?, updated_at = ?,
      content_revision = content_revision + 1 WHERE id = ? AND project_id = ?`);
    for (const { id, sourceId, targetId, label } of plan.joined)
      rejoin.run(sourceId, targetId, label, stamp(whole.edges.find(edge => edge.id === id)!.updatedAt), id, projectId);
    return plan.nodeIds.length + plan.sectionIds.length + plan.lineIds.length;
  }).immediate();
}
