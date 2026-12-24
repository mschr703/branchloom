/**
 * A person put the card back into To Do after the queue had taken it. The queue may take it again, from the beginning.
 * A route that brought the card there itself does not count, nor one that was skipped for good or goes on after a usage limit.
 */
const returned = `w.state IN ('draft', 'paused', 'done') AND EXISTS (SELECT 1 FROM queue_runs q JOIN cards c ON c.id = q.card_id JOIN columns t ON t.id = c.column_id
  WHERE q.workflow_id = w.id AND c.archived_at IS NULL AND lower(trim(t.name)) = 'to do'
    AND json_extract(w.steps_json, '$[' || min(w.current_step, json_array_length(w.steps_json) - 1) || '].columnId') <> c.column_id
    AND EXISTS (SELECT 1 FROM card_column_events e WHERE e.card_id = c.id AND e.to_column_id = c.column_id AND e.recorded_at > w.created_at)
    AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.card_id = c.id AND s.state = 'running')
    AND NOT EXISTS (SELECT 1 FROM queue_run_skips k WHERE k.workflow_id = w.id)
    AND NOT EXISTS (SELECT 1 FROM workflow_progress p JOIN session_limit_waits l ON l.session_id = p.session_id AND l.ended_at IS NULL
      WHERE p.workflow_id = w.id AND p.step_index = w.current_step AND w.state <> 'done'))`;
export const returnedQueueRuns = `SELECT w.id FROM workflows w WHERE ${returned}`;

/**
 * Cards the queue set aside and that still wait for a person. Whoever continues the route settles it. A result that
 * was not accepted stays open until the card is moved, archived or taken over into the project.
 */
export const openQueueHolds = `SELECT h.workflow_id, h.reason, h.held_at FROM queue_run_holds h JOIN workflows w ON w.id = h.workflow_id
  WHERE h.kind = 'route' AND w.state IN ('paused', 'draft') AND NOT (${returned}) OR h.kind = 'check' AND EXISTS (SELECT 1 FROM queue_runs q JOIN cards c ON c.id = q.card_id
    WHERE q.workflow_id = h.workflow_id AND c.archived_at IS NULL AND c.column_id = h.column_id
      AND NOT EXISTS (SELECT 1 FROM integration_items i WHERE i.card_id = c.id AND i.state = 'integrated'))`;
