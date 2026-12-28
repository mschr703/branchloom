import { teamDecisionStale } from './manager-run-decisions';
import { hasSupersededInput } from './team-run-handoff';
import { needsSupplementReview } from './team-run-supplement-store';
import { savedCardPlanningContext } from '../shared/card-planning-context';
import type Database from 'better-sqlite3';
import type { TeamCoordinationRef } from '../shared/team-coordination';
import { projectPauseRequested } from './project-pause';
import { movesOnTo, phaseRules } from './phase-rules';
import { safeReviewDestination } from './review-destination';
import type { StudioStore } from './store';
import { resolveCardRunBase } from './team-card-base';
import { coordinationForCard } from './team-coordination';
import { managerGroupResult } from './team-manager-results';
import { activeMemberReviewRoute } from './team-member-review-route';
import { teamMemberHasProjectCapability, type TeamMemberRun } from './team-workspace';

type Route = NonNullable<ReturnType<typeof activeMemberReviewRoute>>;
type Move = (store: StudioStore, cardId: string, targetId: string, revision: number) => number;

/** The rule of a column goes before the route of the project. Its revisions are negative, so the two never look alike. */
function reviewRoute(store: StudioStore, projectId: string, columnId: string): Route | null {
  if (phaseRules(store, columnId).next === 'project') return activeMemberReviewRoute(store.db, projectId);
  const to = movesOnTo(store, columnId);
  if (!to || !safeReviewDestination(store, projectId, to.columnId) || store.column(to.columnId).position <= store.column(columnId).position) return null;
  // The owner's own app sets a rule without a name.
  const ownerId = to.setBy ?? store.db.prepare(`SELECT m.id FROM team_members m JOIN team_projects p ON p.workspace_id = m.workspace_id
    WHERE p.project_id = ? AND m.role = 'owner' AND m.revoked_at IS NULL`).pluck().get(projectId) as string | undefined;
  return ownerId ? { ownerId, revision: -to.revision, columns: { sourceColumnId: columnId, targetColumnId: to.columnId } } : null;
}

/** Only an owner-approved field check can authorize a grouped move on behalf of an agent-only member. */
function approvedGroup(store: StudioStore, projectId: string, ownerId: string, group: TeamCoordinationRef) {
  return !!store.db.prepare(`SELECT 1 FROM team_coordination_groups g
    JOIN team_manager_checks c ON c.group_id = g.id AND c.revision = g.revision
    WHERE g.project_id = ? AND g.id = ? AND g.revision = ? AND g.updated_by = ?
      AND json_extract(c.check_json,'$.kind') = 'json-fields'`)
    .get(projectId, group.id, group.revision, ownerId);
}

/** Restoring a withdrawn permission later must not revive an earlier, waiting result. */
export function withdrawMemberReview(db: Database.Database, projectId: string, memberId: string, individualOnly = false) {
  db.prepare(`DELETE FROM team_member_review_candidates WHERE moved_at IS NULL AND (? = 0 OR group_id IS NULL)
    AND run_id IN (SELECT id FROM team_member_runs WHERE project_id = ? AND actor_id = ?)`)
    .run(Number(individualOnly), projectId, memberId);
}

/** A repeat reservation never refreshes this snapshot or opts an older run into a new rule. */
export function reserveMemberReview(store: StudioStore, run: TeamMemberRun, group?: TeamCoordinationRef): void {
  const card = store.card(run.cardId);
  const route = reviewRoute(store, run.projectId, card.columnId);
  if (!route || (group ? !approvedGroup(store, run.projectId, route.ownerId, group)
    : !teamMemberHasProjectCapability(store.db, run.actorId, run.projectId, 'manage_task'))) return;
  // The chosen workflow controls this card's route, including the owner's confirmation.
  if (card.columnId !== route.columns.sourceColumnId || card.completedAt ||
      store.db.prepare('SELECT 1 FROM team_workflow_bindings WHERE card_id=?').get(run.cardId)) return;
  store.db.prepare(`INSERT INTO team_member_review_candidates
    (run_id, owner_id, route_revision, source_column_id, target_column_id, group_id, group_revision,
      actor_account_id, role_revision, card_updated_at, latest_session_id)
    SELECT ?, ?, ?, ?, ?, ?, ?, hosted_account_id, role_revision, ?, ? FROM team_members
    WHERE id = ? AND workspace_id = ? AND role <> 'viewer' AND revoked_at IS NULL`)
    .run(run.id, route.ownerId, route.revision, card.columnId, route.columns.targetColumnId,
      group?.id ?? null, group?.revision ?? null, card.updatedAt, store.latestSession(card.id)?.id ?? null,
      run.actorId, run.workspaceId);
}

type Candidate = {
  run_id: string; card_id: string; actor_id: string; card_revision: number; card_plan_context: string;
  base_commit: string; base_revision: number; latest_session_id: string | null;
};

/** Recheck every participant, including a peer that may have reported before a restart. */
function eligible(store: StudioStore, reporting: TeamMemberRun, route: Route, group: TeamCoordinationRef | null,
  runId: string, checkedAt: string) {
  const { projectId } = reporting;
  const row = store.db.prepare(`SELECT p.run_id, p.latest_session_id, r.card_id, r.actor_id, r.card_revision,
      r.card_plan_context, r.base_commit, r.base_revision
    FROM team_member_review_candidates p
    JOIN team_member_runs r ON r.id = p.run_id AND r.project_id = @projectId
    JOIN team_projects t ON t.project_id = r.project_id AND t.workspace_id = r.workspace_id
    JOIN team_members m ON m.id = r.actor_id AND m.workspace_id = t.workspace_id
    JOIN cards c ON c.id = r.card_id AND c.project_id = r.project_id
    JOIN team_member_run_events started ON started.run_id = r.id AND started.kind = 'running'
      AND started.actor_id = r.actor_id AND started.project_id = r.project_id AND started.card_id = r.card_id
    JOIN team_member_run_events ended ON ended.run_id=r.id AND ended.kind='succeeded'
      AND ended.actor_id=r.actor_id AND ended.project_id=r.project_id AND ended.card_id=r.card_id
      AND ended.sequence>started.sequence AND ended.occurred_at=r.updated_at
    WHERE p.run_id = @runId AND p.reported = @alreadyReported AND p.moved_at IS NULL
      AND p.owner_id = @ownerId AND p.route_revision = @revision
      AND p.source_column_id = @sourceColumnId AND p.target_column_id = @targetColumnId
      AND p.group_id IS @groupId AND p.group_revision IS @groupRevision
      AND m.hosted_account_id IS p.actor_account_id AND m.role_revision = p.role_revision AND m.role <> 'viewer'
      AND c.archived_at IS NULL AND c.completed_at IS NULL AND c.column_id = p.source_column_id
      AND c.updated_at = p.card_updated_at AND c.content_revision = r.card_revision
      AND r.state = 'succeeded' AND r.exit_code = 0 AND r.stop_requested_at IS NULL
      AND r.updated_at <= @reportedAt AND json_array_length(r.changed_paths_json) BETWEEN 1 AND 99
      AND NOT EXISTS (SELECT 1 FROM team_member_run_resolutions WHERE run_id = r.id)
      AND NOT EXISTS (SELECT 1 FROM team_workflow_bindings WHERE card_id=r.card_id)
      AND NOT EXISTS (SELECT 1 FROM team_member_runs newer WHERE newer.card_id = r.card_id AND newer.rowid > r.rowid)
      AND NOT EXISTS (SELECT 1 FROM team_agent_launches WHERE card_id = r.card_id AND state IN ('pending','dispatching'))
      AND NOT EXISTS (SELECT 1 FROM integration_items WHERE card_id = r.card_id AND state <> 'integrated')`)
    .get({ runId, projectId, alreadyReported: Number(runId !== reporting.id), reportedAt: checkedAt,
      ownerId: route.ownerId, revision: route.revision, ...route.columns,
      groupId: group?.id ?? null, groupRevision: group?.revision ?? null }) as Candidate | undefined;
  if (!row || teamDecisionStale(store.db, projectId, row.card_id, runId, true)
    || needsSupplementReview(store.db, runId) || hasSupersededInput(store.db, runId) || !teamMemberHasProjectCapability(store.db, row.actor_id, projectId, 'start_agent')
    || (!group && !teamMemberHasProjectCapability(store.db, row.actor_id, projectId, 'manage_task'))
    || (store.latestSession(row.card_id)?.id ?? null) !== row.latest_session_id
    || savedCardPlanningContext(store.card(row.card_id)) !== row.card_plan_context) return null;
  return row;
}

/** A blocked supplement is reconsidered only on its first accepted review. The second member
 * may have finished between the terminal report and that decision. Keep both report times intact.
 * A savepoint leaves a failed move out of the report and keeps paired moves atomic. */
export function settleMemberReview(store: StudioStore, run: TeamMemberRun, move: Move, checkedAt = run.updatedAt): void {
  if (run.state !== 'succeeded' || run.exitCode !== 0 || run.stopRequestedAt || !run.changedPaths.length
    || run.changedPaths.length >= 100) return;
  const { db } = store;
  const { projectId } = run;
  try {
    db.transaction(() => {
      if (!db.prepare('SELECT 1 FROM team_member_review_candidates WHERE run_id = ? AND reported = 0').get(run.id)
        || projectPauseRequested(store, projectId) || store.projectQueue(projectId).state === 'running') return;
      const route = reviewRoute(store, projectId, store.card(run.cardId).columnId);
      if (!route) return;
      const group = coordinationForCard(store, run.cardId);
      // Matching measurement files cannot prove the connection works in the scene.
      if (group && (group.stale || !group.check || group.check.kind === 'join-point' || !approvedGroup(store, projectId, route.ownerId, group))) return;
      const current = eligible(store, run, route, group, run.id, checkedAt);
      if (!current) return;
      db.prepare('UPDATE team_member_review_candidates SET reported = 1 WHERE run_id = ?').run(run.id);
      const moves = [current];
      if (group) {
        const status = managerGroupResult(db, group);
        if (status.state !== 'passed' || status.runs.length !== 2
          || !status.runs.some(r => r.cardId === run.cardId && r.runId === run.id)) return;
        const peer = status.runs.find(r => r.cardId !== run.cardId);
        if (!peer?.runId) return;
        const other = eligible(store, run, route, group, peer.runId, checkedAt);
        if (!other || other.card_id !== peer.cardId) return;
        moves.push(other);
      }
      if (moves.some(row => {
        const base = resolveCardRunBase(store, projectId, row.card_id, current.base_revision > 0);
        return !base.commit || row.base_commit !== base.commit || row.base_revision !== base.revision;
      })) return;
      const receipt = db.prepare(`UPDATE team_member_review_candidates SET committed_revision = ?, moved_at = ?
        WHERE run_id = ? AND moved_at IS NULL`);
      const movedAt = new Date().toISOString();
      if (movedAt < checkedAt || checkedAt < run.updatedAt) return;
      for (const row of moves) {
        const revision = move(store, row.card_id, route.columns.targetColumnId, row.card_revision);
        if (receipt.run(revision, movedAt, row.run_id).changes !== 1) throw new Error('Review move was already recorded.');
      }
    })();
  } catch {
    // Keep the accepted device report. A retry of that report must never trigger a second move.
  }
}
