import type Database from 'better-sqlite3';

/** A new decision names one live source. Don't borrow an older link if a
 * legacy database has two origins for the same pair. Preserve the existing
 * signed timestamp on ordinary links and name the exact inherited relation. */
export function inputOrigin(db: Database.Database, project: string, parent: string, child: string) {
  const rows = db.prepare(`SELECT created_at FROM card_run_dependencies
      WHERE child_card_id=@child AND prerequisite_card_id=@parent
    UNION ALL SELECT CASE WHEN a.id IS NOT NULL AND root.project_id=@project
      THEN json_array('split',b.parent_card_id,a.id,b.id,b.created_at) END
      FROM card_splits b LEFT JOIN card_splits a ON a.child_card_id=b.depends_on_card_id
        AND a.parent_card_id=b.parent_card_id AND a.created_at=b.created_at AND a.position<b.position
      LEFT JOIN cards root ON root.id=b.parent_card_id
      WHERE b.child_card_id=@child AND b.depends_on_card_id=@parent
    UNION ALL SELECT CASE WHEN (a.card_id=@parent AND b.card_id=@child) OR (b.card_id=@parent AND a.card_id=@child)
      THEN json_array('whiteboard',e.id,e.source_id,e.target_id,d.created_at) END
      FROM whiteboard_edge_dependencies d
      LEFT JOIN whiteboard_edges e ON e.id=d.edge_id AND e.project_id=@project AND e.plan_state='accepted'
      LEFT JOIN whiteboard_nodes a ON a.id=e.source_id AND a.project_id=@project AND a.plan_state='accepted' AND a.reference_kind='card'
      LEFT JOIN whiteboard_nodes b ON b.id=e.target_id AND b.project_id=@project AND b.plan_state='accepted' AND b.reference_kind='card'
      WHERE d.child_card_id=@child AND d.prerequisite_card_id=@parent`)
    .pluck().all({ project, parent, child });
  return rows.length === 1 && typeof rows[0] === 'string' ? rows[0] : undefined;
}

type Step = { planId: string; confirmation: string; step: number; definition: string; cursor: string | number };

/** Null denotes an ordinary edge. A stored worker assignment survives plan archival.
 * Never reinterpret its delivery as an ordinary input, nor lend a confirmation
 * to another plan or to an external link between the same two cards. */
export function workflowInput(db: Database.Database, project: string, parent: string, child: string, run: string): Step | null | undefined {
  if (!db.prepare('SELECT 1 FROM team_workflow_bindings WHERE card_id IN (?,?)').get(parent, child)) {
    if (db.prepare('SELECT 1 FROM team_workflow_worker_steps WHERE run_id=?').get(run)) return;
    return null;
  }
  // An applied plan is immutable. Its global revision changes when a sibling is
  // selected. Bind instead to the final, confirmed producer step and the actual
  // consumer selection. Reserving a worker advances progress but keeps its step.
  return db.prepare(`SELECT p.id AS planId,s.confirmation,max(1,t.step) AS step,
      json_extract(p.plan_json,'$.tasks['||item.key||'].steps['||max(0,t.step-1)||']') AS definition,
      CASE WHEN t.step=0 THEN t.revision ELSE e.mutation_id END AS cursor
    FROM team_workflow_confirmations s
    JOIN team_workflow_worker_steps w ON w.run_id=s.member_id AND w.plan_id=s.plan_id
      AND w.step=s.step AND w.step_revision+1=s.revision
    JOIN team_workflow_plans p ON p.id=s.plan_id AND p.project_id=@project
    JOIN team_member_runs r ON r.id=w.run_id AND r.card_id=s.card_id AND r.card_revision=s.card_revision
      AND r.project_id=p.project_id AND r.workspace_id=p.workspace_id
    JOIN team_workflow_bindings b ON b.plan_id=p.id AND b.card_id=@child
    JOIN team_workflow_progress t ON t.plan_id=b.plan_id AND t.card_id=b.card_id
    JOIN cards c ON c.id=t.card_id AND c.project_id=p.project_id AND c.archived_at IS NULL AND c.completed_at IS NULL
    JOIN json_each(p.cards_json) item ON json_extract(item.value,'$.cardId')=t.card_id
      AND json_extract(item.value,'$.step')=t.step
    LEFT JOIN team_workflow_step_events e ON e.plan_id=t.plan_id AND e.card_id=t.card_id
      AND e.plan_revision=(SELECT max(a.plan_revision) FROM team_workflow_step_events a
        WHERE a.plan_id=t.plan_id AND a.card_id=t.card_id AND a.action='advance')
    WHERE s.card_id=@parent AND s.step=s.total AND s.manual=0 AND s.member_id=@run
      AND EXISTS(SELECT 1 FROM json_each(b.after_json) WHERE value=s.card_id)
      AND NOT EXISTS(SELECT 1 FROM team_card_bases WHERE card_id IN (s.card_id,t.card_id))
      AND NOT EXISTS(SELECT 1 FROM team_coordination_cards WHERE card_id IN (s.card_id,t.card_id))
      AND json_type(p.plan_json,'$.tasks['||item.key||'].steps['||max(0,t.step-1)||'].role') IN ('text','null')
      AND ((t.step=0 AND t.state='waiting') OR (t.step>0 AND t.state IN ('selected','confirmed')
        AND t.card_revision=c.content_revision AND t.column_id=c.column_id
        AND e.step=t.step AND e.card_revision=t.card_revision AND e.column_id=t.column_id
        AND e.step_revision<=t.revision
        AND (t.state='selected' OR EXISTS(SELECT 1 FROM team_workflow_confirmations WHERE card_id=t.card_id))))`)
    .get({ project, parent, child, run }) as Step | undefined;
}
