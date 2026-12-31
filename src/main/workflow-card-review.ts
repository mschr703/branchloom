import { createHash, randomUUID } from 'node:crypto';
import type { Workflow } from '../shared/types';
import type { StudioStore } from './store';
import { workflowRoundGeneration } from './workflow-round-ledger';

const boots = new WeakMap<StudioStore, string>();
export const staleCardReview = 'Der Kartenstand hat sich geändert. Prüfe Auftrag und Abnahmekriterien erneut.';

type Row = { workflowId: string; cardId: string; revision: number; criteria: string; updatedAt: string; dueDate: string | null; schedule: string | null };
type Review = NonNullable<Workflow['cardReview']>;

/** The renderer and claim use the same local transaction snapshot as the card.
 * Event IDs catch a move or completion followed by undo, even in one millisecond.
 * Only the new reservation itself is excluded at the final pre-spawn check.
 * `work` stands for the same state, except for what only sorts the card. */
function reviews(store: StudioStore, projectId: string, workflowId?: string, reservation?: string): Map<string, { review: Review; work: string }> {
  const { db } = store;
  if (!boots.has(store)) boots.set(store, randomUUID());
  const generation = workflowRoundGeneration(db, projectId);
  const rows = db.prepare(`SELECT w.id AS workflowId, m.run_id, c.id AS cardId, c.content_revision AS revision, c.work_revision,
      c.updated_at AS updatedAt, c.column_id, c.completed_at, c.archived_at, c.assignee_member_id, c.planned_due_date AS dueDate,
      (SELECT id FROM card_column_events WHERE card_id=c.id ORDER BY rowid DESC LIMIT 1) AS movement,
      (SELECT id FROM card_schedule_events WHERE card_id=c.id ORDER BY rowid DESC LIMIT 1) AS schedule,
      (SELECT id FROM card_schedule_events WHERE card_id=c.id AND kind='completion' ORDER BY rowid DESC LIMIT 1) AS completion,
      (SELECT json_group_array(text ORDER BY position, created_at, id) FROM card_acceptance_criteria WHERE card_id=c.id) AS criteria,
      (SELECT json_array(id,state,ended_at) FROM sessions WHERE card_id=c.id AND id IS NOT @reservation ORDER BY rowid DESC LIMIT 1) AS session,
      (SELECT b.attempt_id FROM worktree_basis_receipts b JOIN sessions s ON b.session_id=s.id
        WHERE s.card_id=c.id ORDER BY b.rowid DESC LIMIT 1) AS basis,
      (SELECT workspace_id FROM team_projects WHERE project_id=c.project_id) AS team
    FROM workflows w JOIN workflow_plan_members m ON m.workflow_id=w.id
    JOIN cards c ON c.id=m.card_id AND c.project_id=w.project_id
    WHERE w.project_id=@projectId AND ${workflowId ? 'w.id=@workflowId' : "w.state IN ('draft','paused')"}`)
    .all({ projectId, ...(workflowId && { workflowId }), reservation: reservation ?? null }) as Row[];
  const seal = (state: object) => createHash('sha256').update(JSON.stringify([boots.get(store), projectId, generation, state])).digest('hex');
  return new Map(rows.map(row => {
    const { revision, updatedAt, dueDate, schedule, ...work } = row;
    return [row.workflowId, { review: { cardId: row.cardId, revision, criteria: JSON.parse(row.criteria) as string[], stamp: seal(row) }, work: seal(work) }];
  }));
}

export function reviewedWorkflows(store: StudioStore, projectId: string, flows: Workflow[]): Workflow[] {
  if (!flows.some(flow => flow.plan && (flow.state === 'paused' || flow.state === 'draft'))) return flows;
  const byId = reviews(store, projectId);
  return flows.map(flow => {
    const cardReview = byId.get(flow.id)?.review;
    return cardReview ? { ...flow, cardReview } : flow;
  });
}

/** Extra constraint on a single route, kept only while its reviewed agent runs.
 * Never a grant. A subsequent manual action gets its own fresh review.
 * The click needs exactly the card that was on the screen. From then on somebody may sort it. */
export class WorkflowCardClaim {
  private work: string | undefined;

  constructor(private store: StudioStore, private stamp: string | undefined) {}

  check(flow: Workflow, reservation?: string) {
    const current = reviews(this.store, flow.projectId, flow.id, reservation).get(flow.id);
    if (!current || (this.work ? current.work !== this.work : current.review.stamp !== this.stamp) || flow.cardIds.length !== 1 ||
        flow.cardIds[0] !== current.review.cardId || this.store.card(current.review.cardId).completedAt) throw Error(staleCardReview);
    this.work ??= current.work;
    return current.review.cardId;
  }

  move(flow: Workflow, columnId: string) {
    this.store.db.transaction(() => {
      const cardId = this.check(flow);
      if (this.store.card(cardId).columnId !== columnId) {
        this.store.moveCard({ id: cardId, columnId });
        // Only our own move may change the reviewed state. There is no intervening writer.
        this.work = reviews(this.store, flow.projectId, flow.id).get(flow.id)?.work;
      }
    }).immediate();
  }

  acceptExit(flow: Workflow, sessionId: string): void {
    this.store.db.transaction(() => {
      const cardId = this.check(flow, sessionId);
      const latest = this.store.db.prepare('SELECT id FROM sessions WHERE card_id=? ORDER BY rowid DESC LIMIT 1')
        .pluck().get(cardId);
      if (latest !== sessionId) throw Error(staleCardReview);
      // The completed session is now part of the baseline for the next automatic step.
      this.work = reviews(this.store, flow.projectId, flow.id).get(flow.id)?.work;
    })();
  }

  beforeSpawn(flow: Workflow, reservation: string) {
    this.store.db.transaction(() => {
      const cardId = this.check(flow, reservation);
      if (!this.store.db.prepare(`SELECT 1 FROM sessions s JOIN session_card_revisions r ON r.session_id=s.id
        JOIN cards c ON c.id=r.card_id AND c.id=s.card_id AND c.content_revision=r.content_revision
        JOIN workflows w ON w.project_id=c.project_id AND w.id=? AND w.current_step=? AND w.state='running'
        WHERE s.id=? AND s.card_id=? AND s.project_id=w.project_id AND s.state='running'`)
        .get(flow.id, flow.currentStep, reservation, cardId)) throw Error(staleCardReview);
    })();
  }
}
