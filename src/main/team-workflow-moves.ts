import type Database from 'better-sqlite3';
import { checkedBoardChange } from '../shared/team-board-change';
import { PLAN_LIMITS } from '../shared/workflow-plan';
import { teamMemberHasProjectCapability } from './team-workspace';

type Cursor = {
  projectId: string; workspaceId: string; step: number; revision: number; cardRevision: number;
  startRevision: number; columnId: string; localId: string | null;
  workerStep: number; workerRevision: number; reopen: number;
};
type Receipt = {
  step: number; action: string; revision: number; cardRevision: number; columnId: string;
  actorId: string; mutationId: string; memberId: string | null; localId: string | null;
  stage: string; role: string | null; authorized: number; move: string | null;
};

/** A member result is normally valid only on its own card revision. A plan may deliberately
 * move the card for human sign-off after the last agent stage. Prove every intervening move
 * and confirmation, and only for this exact plan edge. A board move or edit alone is never proof. */
export function confirmedManualMoves(db: Database.Database, planId: string, cardId: string, confirmation: string,
  runId: string): boolean {
  const end = db.prepare(`SELECT p.project_id AS projectId,p.workspace_id AS workspaceId,s.step,s.revision,
      s.column_id AS columnId,s.local_id AS localId,s.card_revision AS cardRevision,r.card_revision AS startRevision,
      w.step AS workerStep,w.step_revision AS workerRevision,w.reopen
    FROM team_workflow_confirmations s JOIN team_workflow_plans p ON p.id=s.plan_id
    JOIN cards c ON c.id=s.card_id
    JOIN team_member_runs r ON r.id=s.member_id AND r.card_id=s.card_id AND r.workspace_id=p.workspace_id
      AND r.project_id=p.project_id AND r.card_title=c.title AND r.card_brief=c.description
    JOIN team_workflow_worker_steps w ON w.run_id=r.id AND w.plan_id=p.id
    WHERE s.plan_id=? AND s.card_id=? AND s.confirmation=? AND s.member_id=? AND s.step=s.total
      AND s.card_revision>r.card_revision`).get(planId, cardId, confirmation, runId) as Cursor | undefined;
  if (!end || end.step < 2 || end.step > PLAN_LIMITS.steps) return false;

  const events = db.prepare(`SELECT e.step,e.action,e.step_revision AS revision,e.card_revision AS cardRevision,
      e.column_id AS columnId,e.actor_id AS actorId,e.mutation_id AS mutationId,e.member_id AS memberId,e.local_id AS localId,
      json_extract(p.plan_json, '$.tasks[' || task.key || '].steps[' || (e.step-1) || '].columnId') AS stage,
      json_type(p.plan_json, '$.tasks[' || task.key || '].steps[' || (e.step-1) || '].role') AS role,
      m.id IS NOT NULL AND cmd.mutation_id IS NOT NULL AS authorized,
      move.payload_json AS move
    FROM team_workflow_step_events e JOIN team_workflow_plans p ON p.id=e.plan_id
    JOIN json_each(p.cards_json) task ON json_extract(task.value,'$.cardId')=e.card_id
      AND json_extract(task.value,'$.step')=@total
      AND json_array_length(p.plan_json,'$.tasks['|| task.key ||'].steps')=@total
    LEFT JOIN team_members m ON m.id=e.actor_id AND m.workspace_id=p.workspace_id
      AND m.role_revision=e.actor_revision AND m.role IN ('owner','admin') AND m.revoked_at IS NULL
    LEFT JOIN team_workflow_commands cmd ON cmd.workspace_id=p.workspace_id AND cmd.project_id=p.project_id
      AND cmd.actor_id=e.actor_id AND cmd.mutation_id=e.mutation_id AND cmd.action=e.action AND cmd.result_id=p.id
    LEFT JOIN team_card_commands move ON move.workspace_id=p.workspace_id AND move.project_id=p.project_id
      AND move.mutation_id=e.mutation_id AND move.actor_id=e.actor_id AND move.command='board_positions'
      AND move.card_id=e.card_id AND move.committed_revision=e.card_revision AND move.base_revision=e.card_revision-1
    WHERE e.plan_id=@planId AND e.card_id=@cardId AND e.step>0
    ORDER BY e.plan_revision DESC LIMIT @limit`)
    .all({ planId, cardId, total: end.step, limit: 2 * end.step }) as Receipt[];
  if (events[0]?.mutationId !== confirmation) return false;
  const checked = new Set<string>();
  const valid = (event: Receipt | undefined, step: number, action: string) => {
    if (!event || !event.authorized || event.step !== step || event.action !== action ||
      event.columnId !== event.stage || event.localId !== end.localId) return false;
    if (checked.has(event.actorId)) return true;
    if (!teamMemberHasProjectCapability(db, event.actorId, end.projectId, 'accept_plan') ||
        !teamMemberHasProjectCapability(db, event.actorId, end.projectId, 'manage_task')) return false;
    checked.add(event.actorId);
    return true;
  };

  let { revision, cardRevision, columnId } = end;
  for (let step = end.step, i = 0; step > 0; step--, i += 2) {
    const done = events[i], selected = events[i + 1];
    if (!done || !selected || !valid(done, step, 'confirm') ||
        done.memberId !== runId || done.revision !== revision || done.cardRevision !== cardRevision ||
        done.columnId !== columnId || selected.cardRevision !== cardRevision || selected.columnId !== columnId) return false;
    if (done.role === 'text') {
      // A new launch can explicitly reopen a confirmed role without another column selection.
      // Its own reservation increments the cursor once, then the administrator confirms it.
      const reopened = selected.action === 'confirm';
      return valid(selected, step, reopened ? 'confirm' : 'advance') && selected.memberId !== runId
        && selected.revision + 2 <= revision && cardRevision === end.startRevision
        && end.workerStep === step && end.workerRevision === revision - 1
        && end.reopen === Number(reopened && selected.revision + 2 === revision);
    }
    if (done.role !== 'null' || !valid(selected, step, 'advance') ||
        selected.memberId !== runId || selected.revision !== revision - 1) return false;
    const previous = events[i + 2];
    if (!previous) return false;
    revision = selected.revision - 1;
    if (previous.columnId === columnId) continue;
    if (!selected.move) return false;
    try {
      const move = checkedBoardChange(JSON.parse(selected.move));
      const source = move.cards[0]!;
      if (move.workspaceId !== end.workspaceId || move.projectId !== end.projectId || move.expectedMemberId !== selected.actorId ||
          move.action !== 'move' || move.mutationId !== selected.mutationId || move.columnId !== columnId ||
          move.cards.length !== 1 || source.cardId !== cardId || source.from !== previous.columnId ||
          source.revision !== cardRevision - 1) return false;
    } catch { return false; }
    // A real column change fires team_workflow_card_change once before the selection is recorded.
    revision--;
    cardRevision--;
    columnId = previous.columnId;
  }
  return false;
}
