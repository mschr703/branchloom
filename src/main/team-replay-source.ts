import { savedCardPlanningContext } from '../shared/card-planning-context';
import { checkedFinishedPaths } from '../shared/team-finished-card';
import type { TeamAgentBase } from '../shared/team-agent-setup';
import { teamDecisionStale } from './manager-run-decisions';
import { runSourceLost } from './run-source-access';
import type { StudioStore } from './store';
import { validTeamAgentBase } from './team-agent-base';
import { conflictBlocks } from './team-conflict';
import { shareableTeamMemberPath } from './team-member-changes';
import { teamRunGate } from './team-run-gate';
import { hasSupersededInput } from './team-run-handoff';
import { needsSupplementReview } from './team-run-supplement-store';
import type { TeamMemberRunSummary } from './team-workspace';

type Attempt = {
  id: string; state: TeamMemberRunSummary['state']; exitCode: number | null; actor: string; device: string;
  base: string; revision: number; paths: string; plan: string; eligible: number; ran: number;
};

export type ReplayTarget = Pick<TeamMemberRunSummary, 'workspaceId' | 'projectId' | 'cardId' | 'actorId' | 'deviceId'>;
/** The caller verifies the current actor and all three code rights. Ignore only the same
 * still-reserved attempt when checking its source again at claim or an idempotent retry. */
export function replayCandidate(store: StudioStore, run: ReplayTarget, base: TeamAgentBase,
  options: { latest?: string; reservation?: string }): TeamMemberRunSummary['replaySource'] {
  const { db } = store, { projectId, cardId, workspaceId, actorId } = run;
  if (base.kind !== 'commit' || !base.commit || base.repositoryRequired) return;

  // Select the last success first. Never jump over someone else's work, a real execution,
  // a review-only start, or a run on a different device in search of a usable old result.
  const history = db.prepare(`SELECT r.id,r.state,r.actor_id actor,r.device_id device,r.exit_code exitCode,
      r.base_commit base,r.base_revision revision,r.changed_paths_json paths,r.card_plan_context plan,
      EXISTS (SELECT 1 FROM team_member_run_events a WHERE a.run_id=r.id AND a.kind='running') ran,
      r.workspace_id=@workspaceId AND r.read_only=0 AND r.base_branch IS NULL AND r.stop_requested_at IS NULL
      AND c.archived_at IS NULL AND c.title=r.card_title AND c.description=r.card_brief
      AND c.content_revision=coalesce(move.committed_revision,r.card_revision)
      AND (r.state IN ('expired','cancelled') OR (s.role_revision=m.role_revision AND s.group_id IS NULL
        AND s.group_revision IS NULL AND s.latest_session_id IS
          (SELECT id FROM sessions WHERE card_id=r.card_id ORDER BY started_at DESC,rowid DESC LIMIT 1)))
      AND NOT EXISTS (SELECT 1 FROM team_member_run_resolutions WHERE run_id=r.id)
      AND NOT EXISTS (SELECT 1 FROM team_workflow_worker_steps WHERE run_id=r.id)
      AND NOT EXISTS (SELECT 1 FROM team_follow_starts WHERE run_id=r.id)
      AND NOT EXISTS (SELECT 1 FROM team_manager_repairs WHERE run_id=r.id)
      AND EXISTS (SELECT 1 FROM team_member_run_events a JOIN team_member_run_events z
        ON z.run_id=a.run_id AND z.sequence>a.sequence AND z.kind=r.state
        WHERE a.run_id=r.id AND a.kind=CASE WHEN r.state='succeeded' THEN 'running' ELSE 'reserved' END
          AND a.actor_id=r.actor_id AND a.project_id=r.project_id AND a.card_id=r.card_id
          AND z.actor_id=r.actor_id AND z.project_id=r.project_id AND z.card_id=r.card_id) eligible
    FROM team_member_runs r JOIN cards c ON c.id=r.card_id AND c.project_id=r.project_id
    LEFT JOIN team_member_start_scopes s ON s.run_id=r.id
    LEFT JOIN team_members m ON m.id=r.actor_id AND m.workspace_id=r.workspace_id
    LEFT JOIN team_member_review_candidates move ON move.run_id=r.id AND move.moved_at IS NOT NULL
      AND move.committed_revision=r.card_revision+1 AND move.target_column_id=c.column_id
    WHERE r.project_id=@projectId AND r.card_id=@cardId AND r.id<>@reservation AND r.rowid >= (
      SELECT max(rowid) FROM team_member_runs WHERE project_id=@projectId AND card_id=@cardId AND state='succeeded')
    ORDER BY r.rowid DESC`).all({ workspaceId, projectId, cardId, reservation: options.reservation ?? '' }) as Attempt[];
  const source = history.pop();
  if (!source || source.state !== 'succeeded' || source.exitCode !== 0 || !source.ran ||
      source.revision < 1 || source.revision >= base.revision || source.base === base.commit ||
      !validTeamAgentBase(projectId, 'commit', source.base) || source.base.length !== base.commit.length ||
      (options.latest !== undefined && history[0]?.id !== options.latest) ||
      history.some(row => !['cancelled', 'expired', 'failed'].includes(row.state) ||
        row.ran || row.exitCode !== null || row.paths !== '[]' || row.revision !== base.revision || row.base !== base.commit)) return;
  // An unrelated manual publication must not connect two otherwise valid versions.
  if (!db.prepare(`WITH RECURSIVE accepted(revision,hash) AS (
      SELECT @revision,@commit UNION ALL
      SELECT c.previous_revision,c.previous_commit FROM accepted a JOIN team_member_corrections c
        ON c.project_id=@projectId AND c.base_revision=a.revision AND c.base_commit=a.hash
      JOIN team_member_result_decisions d ON d.transfer_id=c.transfer_id AND d.decision='adopted' AND d.decided_at=c.adopted_at
      WHERE c.previous_revision=c.base_revision-1 AND c.previous_revision>=@original)
    SELECT 1 FROM accepted WHERE revision=@original AND hash=@source`)
    .get({ projectId, revision: base.revision, commit: base.commit, original: source.revision, source: source.base })) return;
  const plan = savedCardPlanningContext(store.card(cardId));
  if ([source, ...history].some(row => !row.eligible || row.actor !== actorId || row.device !== run.deviceId ||
      row.plan !== plan || runSourceLost(db, row.id, true))) return;
  if (!db.prepare(`SELECT 1 FROM team_correction_offers WHERE run_id=@runId
      AND NOT EXISTS (SELECT 1 FROM team_card_bases WHERE card_id=@cardId)
      AND NOT EXISTS (SELECT 1 FROM team_coordination_cards WHERE card_id=@cardId)
      AND NOT EXISTS (SELECT 1 FROM team_workflow_bindings WHERE card_id=@cardId)
      AND NOT EXISTS (SELECT 1 FROM team_member_corrections WHERE run_id=@runId)
      AND NOT EXISTS (SELECT 1 FROM team_member_result_transfers t
        LEFT JOIN team_member_result_decisions d ON d.transfer_id=t.transfer_id
        LEFT JOIN team_correction_grants g ON g.transfer_id=t.transfer_id AND g.member_id=@actorId AND g.project_id=@projectId
        WHERE json_extract(t.manifest_json,'$.runId')=@runId AND (d.transfer_id IS NOT NULL OR g.transfer_id IS NULL))`)
    .get({ runId: source.id, cardId, actorId, projectId }) || conflictBlocks(db, cardId) ||
      hasSupersededInput(db, source.id) || needsSupplementReview(db, source.id) ||
      teamDecisionStale(db, projectId, cardId, source.id, true)) return;
  try {
    const changedPaths = checkedFinishedPaths(JSON.parse(source.paths));
    if (changedPaths.some(name => shareableTeamMemberPath(name) !== name) ||
        !teamRunGate(store, projectId, cardId, true).canStart) return;
    return { runId: source.id, baseCommit: source.base, changedPaths, state: 'succeeded', exitCode: 0 };
  } catch { return; } // A missing file list or unavailable prerequisite must not hide the actual failed attempt.
}
