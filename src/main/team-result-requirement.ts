import type Database from 'better-sqlite3';

/** A direct run can still belong to an agreement or a workflow, even after its last step.
 * Check the destination itself, not another task on the board or a client's optional step field. */
export function requiresTeamResults(db: Database.Database, cardId: string): boolean {
  return !!db.prepare(`SELECT 1 WHERE EXISTS (SELECT 1 FROM team_workflow_bindings WHERE card_id = @cardId)
    OR EXISTS (SELECT 1 FROM team_coordination_cards WHERE card_id = @cardId)
    OR EXISTS (SELECT 1 FROM workflows w, json_each(w.card_ids_json) item
      WHERE w.project_id = (SELECT project_id FROM cards WHERE id = @cardId)
        AND w.state <> 'cancelled' AND item.value = @cardId)`).get({ cardId });
}
