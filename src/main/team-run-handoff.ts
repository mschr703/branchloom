import type Database from 'better-sqlite3';
import { savedCardPlanningContext } from '../shared/card-planning-context';
import type { TeamCoordinationGroup } from '../shared/team-coordination';
import type { TeamRunGate } from '../shared/team-run-gate';
import type { TeamRunHandoff } from '../shared/team-run-handoff';
import { runDependencyRows } from './parallel-runs';
import type { StudioStore } from './store';
import { planHash } from './team-coordination';
import { producerWorkflows, unchangedStepAllowed, workflowPrerequisites } from './team-workflow-progress';
import { confirmedManualMoves } from './team-workflow-moves';
import { runSourceLost } from './run-source-access';
import { validatedTransferReceipt } from './team-member-transfer-store';
import { checkedFinishedCorrection, type TeamFinishedCorrection } from '../shared/team-finished-card';

export function installTeamRunHandoff(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS team_member_prerequisites (
    run_id TEXT NOT NULL REFERENCES team_member_runs(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL, predecessor_id TEXT, local_id TEXT, last_member_id TEXT, revision INTEGER NOT NULL,
    planned_due_date TEXT, released_at TEXT,
    PRIMARY KEY (run_id, card_id)
  );`);
  // Host sessions have no frozen member prompt. A historical date cannot be inferred from today's card.
  const columns = db.pragma('table_info(team_member_prerequisites)') as { name: string }[];
  if (!columns.some(column => column.name === 'planned_due_date'))
    db.exec('ALTER TABLE team_member_prerequisites ADD COLUMN planned_due_date TEXT');
  // The confirmation a run relied on. Without a run or session of the card before it, this is its only basis.
  if (!columns.some(column => column.name === 'released_at'))
    db.exec('ALTER TABLE team_member_prerequisites ADD COLUMN released_at TEXT');
}

/** Keep the accepted file list separate from the historical report of the CLI.
 * The caller supplies the exact basis at which this one-step adoption is needed.
 * Quarantine bytes may have expired. The bound receipt and grant must still exist. */
export function correctionPathsForBasis(db: Database.Database, projectId: string, cardId: string, runId: string,
  commit: string | null, revision: number): TeamFinishedCorrection | undefined {
  if (!commit || revision < 2) return;
  try {
    const row = db.prepare(`SELECT t.manifest_json,t.manifest_hash,t.received_at,t.transfer_id,
        r.workspace_id,r.actor_id,r.device_id,r.base_commit
      FROM team_member_corrections c
      JOIN team_member_runs r ON r.id=c.run_id AND r.project_id=c.project_id AND r.card_id=?
        AND r.base_commit=c.previous_commit AND r.base_revision=c.previous_revision
        AND r.state='succeeded' AND r.exit_code=0 AND r.stop_requested_at IS NULL
        AND r.base_branch IS NULL AND r.read_only=0 AND json_array_length(r.changed_paths_json)>0
      JOIN team_member_start_scopes s ON s.run_id=r.id AND s.group_id IS NULL AND s.group_revision IS NULL
      JOIN team_members m ON m.id=r.actor_id AND m.workspace_id=r.workspace_id AND m.role_revision=s.role_revision
        AND m.revoked_at IS NULL AND (m.role='admin' OR (m.role IN ('editor','developer') AND EXISTS (
          SELECT 1 FROM team_project_capability_grants cap WHERE cap.project_id=c.project_id
            AND cap.member_id=r.actor_id AND cap.capability='share_result')))
      JOIN team_member_result_transfers t ON t.transfer_id=c.transfer_id
      JOIN team_member_result_decisions d ON d.transfer_id=c.transfer_id AND d.decision='adopted' AND d.decided_at=c.adopted_at
      JOIN team_correction_grants g ON g.transfer_id=c.transfer_id AND g.project_id=c.project_id AND g.member_id=r.actor_id
      WHERE c.project_id=? AND c.run_id=? AND c.base_commit=? AND c.base_revision=?`)
      .get(cardId, projectId, runId, commit, revision) as (Parameters<typeof validatedTransferReceipt>[0] & {
        transfer_id: string; workspace_id: string; actor_id: string; device_id: string; base_commit: string;
      }) | undefined;
    if (!row || runSourceLost(db, runId, true)) return;
    const { manifest } = validatedTransferReceipt(row, row.transfer_id);
    if (manifest.workspaceId !== row.workspace_id || manifest.projectId !== projectId || manifest.cardId !== cardId ||
      manifest.runId !== runId || manifest.memberId !== row.actor_id || manifest.deviceId !== row.device_id ||
      manifest.baseCommit !== row.base_commit || manifest.headCommit !== commit) return;
    return checkedFinishedCorrection({ runId, transferId: row.transfer_id, revision, commit, paths: manifest.changedPaths }, commit);
  } catch {
    // An unavailable or corrupt receipt must never fall back to the original path report.
    return;
  }
}

/** Bind the exact shared receipts before handing out a launch. No peer prompts or repository paths. */
export function captureRunHandoff(store: StudioStore, runId: string, gate: TeamRunGate, group: TeamCoordinationGroup | null) {
  const required = workflowPrerequisites(store.db, [gate.cardId]);
  const other = gate.dependencies.map(dep => dep.prerequisiteCardId).filter(id => !required.some(edge => edge.parent === id));
  // Keep the actual confirmation for later access changes. An external edge
  // always requires its own result, even if the earlier route was manual.
  const outside = other.length ? producerWorkflows(store.db, other).map(edge => ({ ...edge, manual: 0 })) : [];
  for (const edge of [...required, ...outside]) {
    if (!edge.confirmation) throw new Error('Der vorherige Team-Ablauf ist noch nicht bestätigt.');
    store.db.prepare(`INSERT INTO team_workflow_handoffs (run_id,card_id,plan_id,confirmation,manual)
      VALUES (?,?,?,?,?)`).run(runId, edge.parent, edge.planId, edge.confirmation, edge.manual);
  }
  const insert = store.db.prepare(`INSERT INTO team_member_prerequisites
    (run_id, card_id, predecessor_id, released_at, local_id, last_member_id, revision, planned_due_date)
    SELECT ?, id, ?, ?, (SELECT id FROM sessions WHERE card_id = c.id ORDER BY started_at DESC, rowid DESC LIMIT 1),
      (SELECT id FROM team_member_runs WHERE card_id = c.id ORDER BY rowid DESC LIMIT 1), content_revision, planned_due_date
    FROM cards c WHERE c.id = ? RETURNING local_id`);
  const localSources = new Map<string, string>();
  for (const dep of gate.dependencies) {
    const row = insert.get(runId, dep.runId, dep.status === 'released' ? dep.hand!.releasedAt : null, dep.prerequisiteCardId) as { local_id: string | null };
    if (!dep.runId && row.local_id) localSources.set(dep.prerequisiteCardId, row.local_id);
  }
  return deriveRunHandoff(store, gate, group, localSources);
}

/** Preview the same in-group direction and note identities without claiming a run or writing
 * prerequisites. At claim time reuse the exact local session IDs returned by the insert above. */
export function deriveRunHandoff(store: StudioStore, gate: TeamRunGate, group: TeamCoordinationGroup | null,
  captured?: ReadonlyMap<string, string>) {
  if (!group) return {};
  const peers = group.cards.map(c => c.id).filter(id => id !== gate.cardId);
  const localSources = captured ?? latestLocalSources(store, gate);
  const predecessors = gate.dependencies.filter(dep => peers.includes(dep.prerequisiteCardId))
    .map(dep => {
      const cardId = dep.prerequisiteCardId;
      const sessionId = localSources.get(cardId);
      const noteIds = sessionId ? group.messages.filter(m =>
        m.cardId === cardId && m.runId === sessionId && m.kind === 'note').map(m => m.id) : [];
      return { cardId, runId: dep.runId, ...(noteIds.length ? { noteIds } : {}) };
    });
  const successors = [...new Set(runDependencyRows(store, peers).filter(row => row.prerequisite_id === gate.cardId)
    .map(row => row.child_card_id))];
  if (!successors.length && !predecessors.length) return {};
  const handoff: TeamRunHandoff = { groupId: group.id, revision: group.revision, predecessors, successors };
  return { handoff };
}

function latestLocalSources(store: StudioStore, gate: TeamRunGate) {
  const ids = gate.dependencies.filter(dep => !dep.runId && dep.status !== 'blocked').map(dep => dep.prerequisiteCardId);
  if (!ids.length) return new Map<string, string>();
  const rows = store.db.prepare(`SELECT s.card_id, s.id FROM json_each(?) d JOIN sessions s
    ON s.id = (SELECT id FROM sessions WHERE card_id = d.value ORDER BY started_at DESC, rowid DESC LIMIT 1)`)
    .all(JSON.stringify(ids)) as { card_id: string; id: string }[];
  return new Map(rows.map(row => [row.card_id, row.id]));
}

type InputRow = {
  runId: string; predecessorId: string | null; groupId: string | null; stale: number;
  cardId: string; manualPlan: string | null; confirmation: string | null;
  child: string; planId: string | null; pathCount: number | null;
  projectId: string; correctionCommit: string | null; correctionRevision: number;
  plan: string | null; planningArea: string | null; nextStep: string | null; plannedDueDate: string | null;
};
type Peer = {
  groupId: string; planHash: string; title: string | null; description: string;
  planning_area: string | null; next_step: string | null; open: number;
};

/** A changed peer makes its agreement stale even when the agreement revision itself hasn't changed.
 * The active channel must still be able to read and answer questions in its own agreement. */
function staleGroups(db: Database.Database, ids: Set<string>, liveRun: string | null): Set<string> {
  const stale = new Set<string>();
  if (!ids.size) return stale;
  const peers = db.prepare(`SELECT g.id AS groupId, link.plan_hash AS planHash,
      c.title, c.description, c.planning_area, c.next_step,
      g.id IS NOT (SELECT group_id FROM team_member_start_scopes WHERE run_id = ?) AND EXISTS (
        SELECT 1 FROM team_coordination_messages q
        WHERE q.group_id = g.id AND q.revision = g.revision AND q.kind = 'question'
          AND NOT EXISTS (SELECT 1 FROM team_coordination_messages a WHERE a.reply_to = q.id)) AS open
    FROM team_coordination_groups g JOIN team_coordination_cards link ON link.group_id = g.id
    LEFT JOIN cards c ON c.id = link.card_id AND c.project_id = g.project_id AND c.archived_at IS NULL
    WHERE g.id IN (SELECT value FROM json_each(?))`).all(liveRun, JSON.stringify([...ids])) as Peer[];
  for (const peer of peers) {
    if (peer.open || peer.title === null || planHash({ ...peer, title: peer.title }) !== peer.planHash) stale.add(peer.groupId);
  }
  return stale;
}

/** One bounded walk over the union of the requested histories, never one walk per card or branch.
 * Compare the frozen launch receipts, not today's dependency graph. Propagate invalidity iteratively. */
export function supersededInputs(db: Database.Database, roots: string[], liveRun: string | null = null): Set<string> {
  const stale = new Set<string>();
  if (!roots.length) return stale;
  if (roots.length === 1 && !db.prepare('SELECT 1 FROM team_member_prerequisites WHERE run_id = ? LIMIT 1').get(roots[0]))
    return stale;
  const maxRuns = 8192;
  if (roots.length > maxRuns) return new Set(roots);
  const rows = db.prepare(`WITH RECURSIVE inputs(run_id) AS (
      SELECT value FROM json_each(@roots)
      UNION SELECT predecessor_id FROM team_member_prerequisites JOIN inputs USING(run_id)
        WHERE predecessor_id IS NOT NULL LIMIT @limit
    )
    SELECT p.run_id AS runId, p.predecessor_id AS predecessorId, g.id AS groupId,
      child.project_id AS projectId, child.base_revision AS correctionRevision,
      CASE WHEN scope.group_id IS NULL AND (source.base_commit <> child.base_commit OR source.base_revision <> child.base_revision)
        THEN child.base_commit END AS correctionCommit,
      p.card_id AS cardId,child.card_id AS child,step.confirmation,step.plan_id AS planId,json_array_length(source.changed_paths_json) AS pathCount,
      CASE WHEN moved.run_id IS NULL AND p.revision<>source.card_revision THEN step.plan_id END AS manualPlan,
      source.card_plan_context AS plan, c.planning_area AS planningArea, c.next_step AS nextStep,
      c.planned_due_date AS plannedDueDate,
      (SELECT count(*) FROM inputs) >= @limit
      OR c.id IS NULL OR c.archived_at IS NOT NULL
      OR c.content_revision IS NOT COALESCE(moved.committed_revision, p.revision)
      OR p.local_id IS NOT (SELECT id FROM sessions WHERE card_id = p.card_id ORDER BY started_at DESC, rowid DESC LIMIT 1)
      OR p.last_member_id IS NOT (SELECT id FROM team_member_runs WHERE card_id = p.card_id ORDER BY rowid DESC LIMIT 1)
      OR link.group_id IS NOT g.id
      OR (step.run_id IS NOT NULL AND (progress.state IS NOT 'confirmed'
        OR progress.confirmation IS NOT step.confirmation OR progress.step IS NOT progress.total))
      OR (p.predecessor_id IS NULL AND p.released_at IS NULL AND ((p.local_id IS NULL AND step.manual IS NOT 1)
        OR c.planned_due_date IS NOT p.planned_due_date OR local.group_id IS NOT g.id OR local.revision IS NOT g.revision))
      OR (p.released_at IS NOT NULL AND (c.planned_due_date IS NOT p.planned_due_date OR NOT EXISTS (
        SELECT 1 FROM card_dependency_releases answer WHERE answer.child_card_id = child.card_id
          AND answer.prerequisite_card_id = p.card_id AND answer.released_at = p.released_at)))
      OR (p.predecessor_id IS NOT NULL AND (
        source.id IS NULL OR source.state <> 'succeeded' OR source.exit_code IS NOT 0
        OR (source.card_revision <> p.revision AND moved.run_id IS NULL AND step.plan_id IS NULL)
        OR NOT EXISTS (SELECT 1 FROM team_member_run_events started
          JOIN team_member_run_events ended ON ended.run_id = started.run_id AND ended.kind = 'succeeded'
          JOIN team_member_run_events claimed ON claimed.run_id = child.id AND claimed.kind = 'dispatching'
          WHERE started.run_id = source.id AND started.kind = 'running'
            AND started.sequence < ended.sequence AND ended.sequence < claimed.sequence)
        OR source.stop_requested_at IS NOT NULL OR source.card_title <> c.title OR source.card_brief <> c.description
        OR ((source.base_commit <> child.base_commit OR source.base_revision <> child.base_revision)
          AND NOT EXISTS (
            SELECT 1 FROM team_run_adoptions adopted
            WHERE adopted.project_id = child.project_id AND adopted.base_revision = child.base_revision
              AND adopted.base_commit = child.base_commit AND adopted.run_id = source.id
              AND adopted.previous_revision = source.base_revision AND adopted.previous_commit = source.base_commit
              AND adopted.group_id IS scope.group_id AND adopted.group_revision IS scope.group_revision
          ))
        OR scope.run_id IS NULL OR scope.group_id IS NOT g.id OR scope.group_revision IS NOT g.revision
        OR (g.id IS NOT NULL AND binding.run_id IS NULL)
        OR m.id IS NULL OR m.revoked_at IS NOT NULL OR m.role_revision <> scope.role_revision
        OR (m.hosted_account_id IS NOT NULL AND account.id IS NULL)
        OR (m.role <> 'owner' AND (COALESCE(access.access, defaults.access, 'edit') <> 'edit'
          OR (m.role <> 'admin' AND grant_start.member_id IS NULL)))
      )) AS stale
    FROM inputs i JOIN team_member_prerequisites p USING(run_id)
    JOIN team_member_runs child ON child.id = p.run_id
    LEFT JOIN team_workflow_handoffs step ON step.run_id=p.run_id AND step.card_id=p.card_id
    LEFT JOIN team_workflow_confirmations progress ON progress.card_id=step.card_id AND progress.plan_id=step.plan_id
    LEFT JOIN cards c ON c.id = p.card_id AND c.project_id = child.project_id
    LEFT JOIN team_coordination_cards link ON link.card_id = c.id
    LEFT JOIN team_coordination_groups g ON g.id = link.group_id AND g.project_id = child.project_id
      AND g.workspace_id = child.workspace_id
    LEFT JOIN team_coordination_launches local ON local.session_id = p.local_id
    LEFT JOIN team_member_runs source ON source.id = p.predecessor_id AND source.card_id = p.card_id
      AND source.project_id = child.project_id AND source.workspace_id = child.workspace_id
    LEFT JOIN team_member_start_scopes scope ON scope.run_id = source.id
    LEFT JOIN team_manager_runs binding ON binding.run_id = source.id AND binding.origin = 'member'
      AND binding.card_id = c.id AND binding.group_id = g.id AND binding.revision = g.revision
    LEFT JOIN team_member_review_candidates moved ON moved.run_id = source.id AND moved.moved_at IS NOT NULL
      AND moved.committed_revision = source.card_revision + 1 AND moved.target_column_id = c.column_id
    -- Batch the same active start_agent grant and project edit checks as teamMemberHasProjectCapability.
    LEFT JOIN team_members m ON m.id = source.actor_id AND m.workspace_id = child.workspace_id
    LEFT JOIN hosted_accounts account ON account.id = m.hosted_account_id AND account.disabled_at IS NULL
    LEFT JOIN team_project_permissions access ON access.project_id = child.project_id AND access.member_id = m.id
    LEFT JOIN team_project_defaults defaults ON defaults.project_id = child.project_id
    LEFT JOIN team_project_capability_grants grant_start ON grant_start.project_id = child.project_id
      AND grant_start.member_id = m.id AND grant_start.capability = 'start_agent'`)
    .all({ roots: JSON.stringify(roots), limit: maxRuns + 1 }) as InputRow[];
  const groups = staleGroups(db, new Set(rows.flatMap(row => row.groupId ? [row.groupId] : [])), liveRun);
  const consumers = new Map<string, string[]>();
  const verifiedMoves = new Map<string, boolean>();
  const verifiedCorrections = new Map<string, boolean>();
  for (const row of rows) {
    if (row.stale || (row.groupId && groups.has(row.groupId))
      || (row.predecessorId && row.plan !== savedCardPlanningContext(row))) stale.add(row.runId);
    if (!row.predecessorId) continue;
    if (row.correctionCommit && !row.stale) {
      // Check the basis this child actually used, even after the project has moved on.
      // Only the evidence for dependent work is affected, never the published checkout.
      const key = JSON.stringify([row.projectId, row.cardId, row.predecessorId, row.correctionCommit, row.correctionRevision]);
      if (!verifiedCorrections.has(key)) verifiedCorrections.set(key, !!correctionPathsForBasis(db, row.projectId,
        row.cardId, row.predecessorId, row.correctionCommit, row.correctionRevision));
      if (!verifiedCorrections.get(key)) stale.add(row.runId);
    }
    if (!row.pathCount && !unchangedStepAllowed(db, row.cardId, row.predecessorId,
      row.planId ? { child: row.child, planId: row.planId, confirmation: row.confirmation } : undefined)) stale.add(row.runId);
    if (row.manualPlan) {
      const key = JSON.stringify([row.manualPlan, row.cardId, row.confirmation, row.predecessorId]);
      if (!verifiedMoves.has(key)) verifiedMoves.set(key, !!row.confirmation &&
        confirmedManualMoves(db, row.manualPlan, row.cardId, row.confirmation, row.predecessorId));
      if (!verifiedMoves.get(key)) stale.add(row.runId);
    }
    const children = consumers.get(row.predecessorId) ?? [];
    children.push(row.runId);
    consumers.set(row.predecessorId, children);
  }
  // Iterating a Set visits new entries once, even for diamonds or damaged cyclic receipts.
  for (const run of stale) for (const child of consumers.get(run) ?? []) stale.add(child);
  return stale;
}

export function hasSupersededInput(db: Database.Database, runId: string): boolean {
  return supersededInputs(db, [runId], runId).has(runId);
}
