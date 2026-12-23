/**
 * Cards the queue set aside and that still wait for a person. Whoever continues the route settles it. A result that
 * was not accepted stays open until the card is moved, archived or taken over into the project.
 */
export const openQueueHolds = `SELECT h.workflow_id, h.reason, h.held_at FROM queue_run_holds h JOIN workflows w ON w.id = h.workflow_id
  WHERE h.kind = 'route' AND w.state IN ('paused', 'draft') OR h.kind = 'check' AND EXISTS (SELECT 1 FROM queue_runs q JOIN cards c ON c.id = q.card_id
    WHERE q.workflow_id = h.workflow_id AND c.archived_at IS NULL AND c.column_id = h.column_id
      AND NOT EXISTS (SELECT 1 FROM integration_items i WHERE i.card_id = c.id AND i.state = 'integrated'))`;
