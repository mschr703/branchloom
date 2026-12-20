import type Database from 'better-sqlite3';
import { PLAN_LIMITS } from '../shared/workflow-plan';

interface Cards {
  readonly size: number;
  has(id: string): boolean;
  keys(): Iterable<string>;
}
type Dependency = { childCardId: string; prerequisiteCardId: string };

/** Project the still-required order, never workflow names, instructions, launch settings or evidence.
 * A completed intermediate task cannot stand in for its missing evidence in a new project.
 * Follow only members of the same application, even if a template was edited or deleted. */
export function openWorkflowDependencies(db: Database.Database, projectId: string, cards: Cards): Dependency[] {
  const edges = new Map<string, Dependency>();
  const rows = db.prepare(`WITH RECURSIVE needed(id) AS (
      SELECT w.id FROM workflows w JOIN workflow_plan_members m ON m.workflow_id=w.id
      WHERE w.project_id=@projectId AND w.state NOT IN ('done','cancelled')
      UNION
      SELECT p.workflow_id FROM needed n JOIN workflow_plan_members m ON m.workflow_id=n.id
      JOIN json_each(m.after_json) edge
      JOIN workflow_plan_members p ON p.workflow_id=edge.value AND p.run_id=m.run_id
      JOIN workflows w ON w.id=p.workflow_id AND w.project_id=@projectId AND w.state<>'cancelled'
      LIMIT @bound
    )
    SELECT m.card_id AS childCardId,p.card_id AS prerequisiteCardId,
      (SELECT count(*) FROM needed)<@bound
      AND json_type(m.after_json)='array'
      AND json_array_length(m.after_json)<=@maxParents
      AND json_array_length(m.after_json)=(SELECT count(DISTINCT value) FROM json_each(m.after_json))
      AND json_array_length(w.card_ids_json)=1 AND json_extract(w.card_ids_json,'$[0]')=m.card_id
      AND (edge.key IS NULL OR (edge.type='text' AND parent.id IS NOT NULL)) AS valid
    FROM needed n JOIN workflows w ON w.id=n.id JOIN workflow_plan_members m ON m.workflow_id=n.id
    LEFT JOIN json_each(m.after_json) edge ON true
    LEFT JOIN workflow_plan_members p ON p.workflow_id=edge.value AND p.run_id=m.run_id
    LEFT JOIN workflows parent ON parent.id=p.workflow_id AND parent.project_id=@projectId AND parent.state<>'cancelled'`)
    .iterate({ projectId, maxParents: PLAN_LIMITS.after, bound: cards.size * PLAN_LIMITS.tasks + 1 });
  for (const row of rows as Iterable<{ valid: number; childCardId: string; prerequisiteCardId: string | null }>) {
    const { childCardId, prerequisiteCardId } = row;
    if (!row.valid || !cards.has(childCardId) || (prerequisiteCardId !== null && !cards.has(prerequisiteCardId)))
      throw Error('Prüfe die Karten und Vorgänger des übernommenen Ablaufs.');
    if (prerequisiteCardId !== null) {
      edges.set(JSON.stringify([childCardId, prerequisiteCardId]), { childCardId, prerequisiteCardId });
      if (edges.size > cards.size * PLAN_LIMITS.after) throw Error('Zu viele Vorgänger im Ablauf.');
    }
  }
  return [...edges.values()];
}

/** Validate the combined graph, including inherited gates, before either transfer.
 * Iterative ordering also handles chains longer than the JavaScript call stack. */
export function checkDependencyGraph(cards: Cards, edges: Iterable<Dependency>): void {
  const parents = new Map<string, Set<string>>();
  const children = new Map<string, string[]>();
  for (const { childCardId, prerequisiteCardId } of edges) {
    if (!cards.has(childCardId) || !cards.has(prerequisiteCardId)) throw Error('Kartenverbindung verweist auf eine fehlende Karte.');
    const incoming = parents.get(childCardId) ?? new Set<string>();
    if (incoming.has(prerequisiteCardId) || incoming.size >= PLAN_LIMITS.after)
      throw Error('Eine Karte hat doppelte oder zu viele Vorgänger.');
    parents.set(childCardId, incoming.add(prerequisiteCardId));
    const outgoing = children.get(prerequisiteCardId) ?? [];
    outgoing.push(childCardId);
    children.set(prerequisiteCardId, outgoing);
  }
  const ready = [...cards.keys()].filter(id => !parents.has(id));
  for (const firstId of ready) for (const nextId of children.get(firstId) ?? []) {
    const incoming = parents.get(nextId)!;
    incoming.delete(firstId);
    if (!incoming.size) ready.push(nextId);
  }
  if (ready.length !== cards.size) throw Error('Kartenverbindungen dürfen keinen Kreis bilden.');
}
