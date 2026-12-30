/** Read the runner's effective prerequisites for the card IDs in the targets CTE.
 * Split steps take precedence over manual links, then whiteboard links.
 * A workflow plan owns its own links while active. */
export function runDependencyQuery(includePlanLinks = false) {
  return `SELECT split.child_card_id, split.depends_on_card_id AS prerequisite_id, prerequisite.title,
      prerequisite.content_revision, prerequisite.project_id, 'split' AS source, split.created_at
    FROM card_splits split JOIN cards prerequisite ON prerequisite.id = split.depends_on_card_id
    WHERE split.child_card_id IN targets AND split.depends_on_card_id IS NOT NULL
    UNION ALL
    SELECT relation.child_card_id, relation.prerequisite_card_id AS prerequisite_id, prerequisite.title,
      prerequisite.content_revision, prerequisite.project_id, 'manual' AS source, relation.created_at
    FROM card_run_dependencies relation JOIN cards prerequisite ON prerequisite.id = relation.prerequisite_card_id
    WHERE relation.child_card_id IN targets AND (${includePlanLinks ? 1 : 0} OR NOT EXISTS (
      SELECT 1 FROM workflow_active_links active WHERE active.child=relation.child_card_id AND active.parent=relation.prerequisite_card_id))
    AND NOT EXISTS (
      SELECT 1 FROM card_splits split WHERE split.child_card_id = relation.child_card_id
        AND split.depends_on_card_id = relation.prerequisite_card_id)
    UNION ALL
    SELECT relation.child_card_id, relation.prerequisite_card_id AS prerequisite_id, prerequisite.title,
      prerequisite.content_revision, prerequisite.project_id, 'whiteboard' AS source, relation.created_at
    FROM whiteboard_edge_dependencies relation JOIN cards prerequisite ON prerequisite.id = relation.prerequisite_card_id
    WHERE relation.child_card_id IN targets AND NOT EXISTS (
      SELECT 1 FROM card_splits split WHERE split.child_card_id = relation.child_card_id
        AND split.depends_on_card_id = relation.prerequisite_card_id)
      AND NOT EXISTS (SELECT 1 FROM card_run_dependencies manual WHERE manual.child_card_id = relation.child_card_id
        AND manual.prerequisite_card_id = relation.prerequisite_card_id)`;
}
