import { approvedInput, needsInputSelection } from './team-input-renewal';
import { conflictBlocks } from './team-conflict';
import { localTeamDecisionState, teamDecisionStale } from './manager-run-decisions';
import type Database from 'better-sqlite3';
import { isCardReference } from './card-reference-lock';
import { agreementHold, finishedByHand, handFinish } from './card-releases';
import { supersededInputs } from './team-run-handoff';
import type { TeamFinishedCorrection } from '../shared/team-finished-card';
import { needsSupplementReview } from './team-run-supplement-store';
import { TeamAdoptions } from './team-adoption-chain';
import { LocalWorkflowInputs, localWorkflowTransfers } from './local-workflow-inputs';
import { savedCardPlanningContext } from '../shared/card-planning-context';
import { matchesJoin } from './team-manager-check';
import { validManagerProof } from '../shared/team-manager-check-validation';
import { handCanRelease, withHand } from '../shared/team-card-releases';
import { TEAM_RUN_BLOCKED, TEAM_RUN_READY, TEAM_RUN_WAITING, type TeamRunDependency, type TeamRunGate } from '../shared/team-run-gate';
import { cardRunDependencies, pendingWorkflowEdges, runDependencyRows } from './parallel-runs';
import type { StudioStore } from './store';
import { resolveTeamAgentBase } from './team-agent-base';
import { sharedCardBases, type RunBase } from './team-card-base';
import { checkPlanCardInputs } from './workflow-plan-inputs';
import { coordinationForCard } from './team-coordination';
import { teamMemberHasProjectCapability } from './team-workspace';
import { producerWorkflows, unchangedStepAllowed, workflowPrerequisites } from './team-workflow-progress';
import { confirmedManualMoves } from './team-workflow-moves';

export { TEAM_RUN_BLOCKED };

/** Unlike team_manager_runs, this receipt must survive detaching a group. Never infer a historical
 * ungrouped start from the absence of a manager binding. Grab the scope in the claim transaction. */
export function installTeamRunGate(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_member_start_scopes (
    run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
    role_revision INTEGER NOT NULL, latest_session_id TEXT, group_id TEXT, group_revision INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_member_run_card_order ON team_member_runs(project_id, card_id, created_at DESC);
  CREATE TRIGGER IF NOT EXISTS member_run_start_scope AFTER UPDATE OF state ON team_member_runs
    WHEN OLD.state = 'reserved' AND NEW.state = 'dispatching' BEGIN
    INSERT INTO team_member_start_scopes (run_id, role_revision, latest_session_id, group_id, group_revision)
      SELECT NEW.id, m.role_revision, (SELECT id FROM sessions WHERE card_id = NEW.card_id
        ORDER BY started_at DESC, rowid DESC LIMIT 1), g.id, g.revision
      FROM team_members m LEFT JOIN team_coordination_cards link ON link.card_id = NEW.card_id
      LEFT JOIN team_coordination_groups g ON g.id = link.group_id AND g.project_id = NEW.project_id
      WHERE m.id = NEW.actor_id AND m.workspace_id = NEW.workspace_id;
  END;`);
}

type MemberReceipt = {
  id: string; actor_id: string; state: string; exit_code: number | null; created_at: string; expires_at: string;
  base_commit: string; base_revision: number; card_plan_context: string;
  attributed: number; current_role: number; current_revision: number; stopped: number; confirmed: number;
  latest_session_id: string | null; group_id: string | null; group_revision: number | null;
  bound: number; proof_json: string | null; path_count: number; committed: number; correction_pending: number;
};

function latestMembers(store: StudioStore, projectId: string, cardIds: string[]) {
  // Select the latest start first, even on failure. A later update to an older run must not revive it.
  const rows = store.db.prepare(`SELECT r.id, r.card_id, r.actor_id, r.state, r.exit_code, r.created_at, r.expires_at, r.base_commit, r.base_revision,
      r.card_plan_context, p.run_id IS NOT NULL AS attributed, p.latest_session_id, p.group_id, p.group_revision,
      p.role_revision = m.role_revision AND m.workspace_id = r.workspace_id AND t.workspace_id = r.workspace_id AS current_role,
      c.content_revision = COALESCE(move.committed_revision, r.card_revision)
        AND c.title = r.card_title AND c.description = r.card_brief AS current_revision,
      r.stop_requested_at IS NOT NULL OR EXISTS (SELECT 1 FROM team_member_run_resolutions WHERE run_id = r.id) AS stopped,
      b.run_id IS NOT NULL AS bound, b.proof_json,
      json_array_length(r.changed_paths_json) AS path_count, json_extract(r.handoff_json, '$.git.committed') IS 1 AS committed,
      EXISTS (SELECT 1 FROM team_correction_offers offer WHERE offer.run_id=r.id
        AND NOT EXISTS (SELECT 1 FROM team_member_corrections done WHERE done.run_id=offer.run_id)) AS correction_pending,
      EXISTS (SELECT 1 FROM team_member_run_events started JOIN team_member_run_events ended
          ON ended.run_id = started.run_id AND ended.sequence > started.sequence
        WHERE started.run_id = r.id AND started.kind = 'running' AND ended.kind = 'succeeded'
          AND started.project_id = r.project_id AND ended.project_id = r.project_id
          AND started.actor_id = r.actor_id AND ended.actor_id = r.actor_id
          AND started.card_id = r.card_id AND ended.card_id = r.card_id) AS confirmed
    FROM json_each(?) targets JOIN team_member_runs r ON r.id = (
      SELECT id FROM team_member_runs WHERE project_id = ? AND card_id = targets.value
      ORDER BY created_at DESC, rowid DESC LIMIT 1)
    LEFT JOIN cards c ON c.id = r.card_id AND c.project_id = r.project_id
    LEFT JOIN team_projects t ON t.project_id = r.project_id
    LEFT JOIN team_members m ON m.id = r.actor_id
    LEFT JOIN team_member_start_scopes p ON p.run_id = r.id
    LEFT JOIN team_manager_runs b ON b.origin = 'member' AND b.run_id = r.id AND b.card_id = r.card_id
      AND b.group_id = p.group_id AND b.revision = p.group_revision
    LEFT JOIN team_member_review_candidates move ON move.run_id = r.id AND move.moved_at IS NOT NULL
      AND move.committed_revision = r.card_revision + 1 AND move.target_column_id = c.column_id`)
    .all(JSON.stringify(cardIds), projectId) as (MemberReceipt & { card_id: string })[];
  return new Map(rows.map(row => [row.card_id, row]));
}

function memberCoordination(store: StudioStore, cardId: string, run: MemberReceipt, liveGroup?: string): keyof typeof TEAM_RUN_WAITING | null {
  const group = coordinationForCard(store, cardId);
  if (!group) return run.group_id === null ? null : 'agreement';
  if (!run.bound || group.stale || group.id !== run.group_id || group.revision !== run.group_revision) return 'agreement';
  const questions = group.messages.filter(message => message.kind === 'question');
  const answers = new Map(group.messages.filter(message => message.replyTo).map(answer => [answer.replyTo, answer]));
  if (group.id !== liveGroup && questions.some(question => !answers.has(question.id))) return 'question';
  if (questions.some(question => question.cardId === cardId && question.runId === run.id
    && !answers.get(question.id)?.fetchedAt)) return 'unfetched';
  // Only check this producer's own evidence. The consumer must be able to start before a combined test.
  if (group.check) {
    let proof: unknown;
    try { proof = JSON.parse(run.proof_json ?? 'null'); } catch { return 'proof'; }
    if (!validManagerProof(proof) || proof.issue !== null ||
      (group.check.kind === 'join-point' && !matchesJoin({ check: group.check, groupId: group.id, revision: group.revision }, proof)) ||
      proof.role !== (cardId === group.check.mappingCardId ? 'mapping' : 'records')) return 'proof';
  }
  return null;
}

type Evidence = Pick<TeamRunDependency, 'status' | 'detail' | 'runId' | 'overlap' | 'withdrawn'>;

/** Null delegates to the existing host workflow and per-edge QA checks. */
function producerEvidence(store: StudioStore, projectId: string, id: string,
  base: () => Pick<RunBase, 'commit' | 'revision'>, run: MemberReceipt | undefined, stale: Set<string>, liveGroup?: string,
  plan?: { child: string; planId: string; confirmation: string | null }, confirmingUnchanged?: string,
  corrections?: Map<string, TeamFinishedCorrection>, adoptions = new TeamAdoptions(store.db),
  localInputs?: LocalWorkflowInputs): Evidence | null {
  const block = (reason: keyof typeof TEAM_RUN_WAITING): Evidence =>
    ({ status: 'blocked', detail: TEAM_RUN_WAITING[reason], runId: null });
  const card = store.card(id);
  if (card.projectId !== projectId) throw new Error(TEAM_RUN_BLOCKED);
  if (card.archivedAt) return block('archived');
  const local = store.db.prepare(`SELECT id, state, started_at FROM sessions
    WHERE card_id = ? AND project_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1`)
    .get(id, projectId) as { id: string; state: string; started_at: string } | undefined;
  if (local?.state === 'running' || run && (['running', 'dispatching'].includes(run.state)
    || run.state === 'reserved' && Date.parse(run.expires_at) > Date.now())
    || store.db.prepare("SELECT 1 FROM team_agent_launches WHERE card_id = ? AND state IN ('pending','dispatching')").get(id))
    return block('active');
  const newerLocal = local && run && local.id !== run.latest_session_id &&
    (local.started_at > run.created_at || run.attributed && local.started_at === run.created_at);
  if (conflictBlocks(store.db, id)) return block('question');
  if (!run || newerLocal) {
    if (!local) return block('missing');
    const decision = localTeamDecisionState(store.db, projectId, id, local.id);
    if (decision === 'private') return block('local');
    return decision === 'stale' ? block('supplement') : null;
  }
  if (run.stopped || run.state !== 'succeeded' || run.exit_code !== 0) return block('failed');
  if (needsSupplementReview(store.db, run.id) || teamDecisionStale(store.db, projectId, id, run.id, true)) return block('supplement');
  if (!run.attributed || !run.confirmed || (local?.id ?? null) !== run.latest_session_id) return block('unverified');
  if (!run.path_count && adoptions.withdrawnBeforeReport(projectId, id))
    return { ...block('supplement'), withdrawn: true };
  const match = adoptions.match(projectId, base(), run, id);
  if (match.reason === 'overlap') return { ...block('supplement'), overlap: true };
  if (match.reason === 'supplement') return match.withdrawn ? { ...block('supplement'), withdrawn: true } : block('supplement');
  if (match.reason === null && match.correction &&
    !teamMemberHasProjectCapability(store.db, run.actor_id, projectId, 'share_result')) return block('supplement');
  if (!run.current_role || !teamMemberHasProjectCapability(store.db, run.actor_id, projectId, 'start_agent')) return block('access');
  if (run.card_plan_context !== savedCardPlanningContext(card)) return block('changed');
  if (!run.current_revision && !(plan?.confirmation && confirmedManualMoves(store.db, plan.planId, id, plan.confirmation, run.id)))
    return block('changed');
  // Confirming the author's step and using its files on another device are separate decisions.
  // The confirmation may come either side of adoption. A dependent step always needs the files.
  if (localInputs && (run.path_count || run.committed) && (plan?.confirmation || match.reason === 'base')) {
    if (run.base_revision !== 0 || base().revision !== 0 ||
      !localInputs.proof(projectId, id, run.id, run.base_commit, base().commit)) return block('base');
  } else if (match.reason !== null) return block(match.reason);
  const reason = memberCoordination(store, id, run, liveGroup);
  if (reason) return block(reason);
  if (stale.has(run.id)) return block('changed');
  if (!run.path_count && confirmingUnchanged !== run.id && !unchangedStepAllowed(store.db, id, run.id, plan))
    return block('unverified');
  if (match.reason === null && match.correction) corrections?.set(run.id, match.correction);
  return { status: 'member', detail: TEAM_RUN_READY.member, runId: run.id };
}

/** Require the exact current producer receipts before making a reviewed stand the next starting point. */
export function currentMemberEvidence(store: StudioStore, projectId: string,
  runs: readonly { id: string; cardId: string }[], hosted: boolean, confirmingUnchanged?: string, workflowStep = false): boolean {
  if (!runs.length || new Set(runs.map(r => r.cardId)).size !== runs.length) return false;
  const latest = latestMembers(store, projectId, runs.map(r => r.cardId));
  const stale = supersededInputs(store.db, runs.map(r => r.id));
  const base = resolveTeamAgentBase(store, projectId, hosted), adoptions = new TeamAdoptions(store.db);
  const localInputs = workflowStep && !hosted ? new LocalWorkflowInputs(store.db) : undefined;
  return runs.every(r => {
    const proof = producerEvidence(store, projectId, r.cardId, () => base, latest.get(r.cardId), stale,
      undefined, undefined, confirmingUnchanged, undefined, adoptions, localInputs);
    return proof?.runId === r.id && proof.status === 'member';
  });
}

/** A running consumer may discuss new questions in its own group. Never use this for a new
 * reservation, claim or terminal success. All other producer checks, including ancestry, still apply. */
export function canDiscussHandoff(store: StudioStore, projectId: string, cardId: string, hosted: boolean,
  sourceId: string, liveId: string, groupId: string): boolean {
  const producer = latestMembers(store, projectId, [cardId]).get(cardId);
  if (!producer || producer.id !== sourceId || producer.group_id !== groupId) return false;
  const stale = supersededInputs(store.db, [sourceId], liveId);
  const proof = producerEvidence(store, projectId, cardId, () => resolveTeamAgentBase(store, projectId, hosted),
    producer, stale, groupId);
  return proof?.runId === sourceId && proof.status === 'member';
}

/** Call only after project authorization. Reuse the local graph and its QA/workflow checks.
 * The board needs at most one base lookup, and no Git or history reads for unrelated cards. */
export function teamRunGates(store: StudioStore, projectId: string, cardIds: readonly string[], hosted = false,
  corrections?: Map<string, TeamFinishedCorrection>): Map<string, TeamRunGate> {
  return store.db.transaction(() => {
    const gates = new Map<string, TeamRunGate>();
    let current: ReturnType<typeof resolveTeamAgentBase> | undefined;
    const base = () => current ??= resolveTeamAgentBase(store, projectId, hosted);
    const rows = store.db.prepare(`SELECT id FROM cards WHERE project_id = ? AND id IN (SELECT value FROM json_each(?))`)
      .all(projectId, JSON.stringify(cardIds)) as { id: string }[];
    for (const { id } of rows) gates.set(id, { cardId: id, canStart: true, dependencies: [] });
    const producers = new Map<string, Evidence | null>();
    // A project may also be hosted from a local desktop. An unfinished local route
    // must block the same card on a member device, including a reservation retry.
    for (const edge of pendingWorkflowEdges(store.db, [...gates.keys()])) {
      const gate = gates.get(edge.child)!;
      if (!edge.prerequisite) throw new Error(TEAM_RUN_BLOCKED);
      gate.dependencies.push({ prerequisiteCardId: edge.prerequisite, source: 'plan',
        status: 'blocked', detail: TEAM_RUN_WAITING.plan, runId: null });
      gate.canStart = false;
    }
    const required = workflowPrerequisites(store.db, [...gates.keys()]);
    const edges = runDependencyRows(store, [...gates.keys()]);
    const protectedPairs = new Map(required.map(edge => [edge.child + '/' + edge.parent, edge]));
    for (const { child, parent, confirmation } of required) {
      if (confirmation && edges.some(item => item.child_card_id === child && item.prerequisite_id === parent)) continue;
      const gate = gates.get(child)!;
      if (gate.dependencies.some(value => value.prerequisiteCardId === parent)) continue;
      gate.canStart = false;
      gate.dependencies.push({ prerequisiteCardId: parent, source: 'plan', status: 'blocked', detail: TEAM_RUN_WAITING.plan, runId: null });
    }
    if (!edges.length) return gates;
    const parents = [...new Set(edges.map(edge => edge.prerequisite_id))];
    const waiting = new Set(producerWorkflows(store.db, parents).filter(row => !row.confirmation).map(row => row.parent));
    const receipts = latestMembers(store, projectId, parents);
    const stale = supersededInputs(store.db, [...receipts.values()].flatMap(r => r?.state === 'succeeded' ? [r.id] : []));
    // The result has to fit the card that would start. A card with an own base cannot build on files from another commit.
    const own = sharedCardBases(store.db, projectId), adoptions = new TeamAdoptions(store.db);
    const localInputs = hosted ? undefined : new LocalWorkflowInputs(store.db);
    for (const edge of edges) {
      const { child_card_id: child, prerequisite_id: id, source } = edge;
      const gate = gates.get(child)!;
      if (gate.dependencies.some(value => value.prerequisiteCardId === id)) continue;
      // Never use a plan-specific human sign-off to release an unrelated dependency on the same card.
      const plan = protectedPairs.get(child + '/' + id);
      if (!plan && waiting.has(id)) {
        gate.canStart = false;
        gate.dependencies.push({ prerequisiteCardId: id, source, status: 'blocked', detail: TEAM_RUN_WAITING.plan, runId: null });
        continue;
      }
      const fixed = own.get(child);
      const key = (fixed ? fixed.commit + '/' : '') + (plan?.confirmation ? id + '/' + plan.confirmation + (receipts.get(id)?.path_count ? '' : '/' + child) : id);
      if (!producers.has(key)) producers.set(key, producerEvidence(store, projectId, id, fixed ? () => ({ commit: fixed.commit, revision: 0 }) : base,
        receipts.get(id), stale, undefined, plan, undefined, corrections, adoptions,
        plan?.confirmation && !fixed ? localInputs : undefined));
      let evidence = producers.get(key);
      // The file transfer is not part of this child's starting point yet. Keep the
      // run itself verifiable so it can still pass review and become that input.
      if (hosted && evidence?.status === 'member' && receipts.get(id)?.correction_pending)
        evidence = { status: 'blocked', detail: TEAM_RUN_WAITING.base, runId: null };
      if (plan?.manual && source === 'manual' && evidence?.detail === TEAM_RUN_WAITING.missing)
        evidence = { status: 'workflow', detail: TEAM_RUN_READY.workflow, runId: null };
      if (!evidence) {
        // QA clearance belongs to a specific child. Never share one child's approval with its siblings.
        const local = cardRunDependencies(store, child, [edge]).items[0]!.status;
        // The confirmation of a person follows below, the same way with and without a run.
        const status = local === 'released' ? 'blocked' : local;
        evidence = { status, detail: status === 'blocked' ? TEAM_RUN_WAITING.local : TEAM_RUN_READY[status], runId: null };
      }
      const dependency: TeamRunDependency = { prerequisiteCardId: id,
        source: protectedPairs.has(child + '/' + id) ? 'plan' : source, ...evidence };
      const receipt = receipts.get(id);
      if (localInputs && plan?.confirmation && receipt && dependency.status === 'member' &&
        (receipt.path_count || receipt.committed)) {
        // A pinned card must not inherit the project's newer files or start on the old base.
        if (fixed) {
          gate.dependencies.push({ prerequisiteCardId: id, source: 'plan', status: 'blocked', detail: TEAM_RUN_WAITING.base, runId: null });
          gate.canStart = false;
          continue;
        }
        const transfer = localInputs.proof(projectId, id, receipt.id, receipt.base_commit, base().commit);
        if (!transfer) throw new Error(TEAM_RUN_BLOCKED);
        localWorkflowTransfers.set(dependency, transfer);
      }
      if (hosted && !fixed && receipt && !stale.has(receipt.id) && dependency.withdrawn) {
        gate.dependencies.push(approvedInput(store, projectId, child, dependency, receipt.id));
        gate.canStart &&= gate.dependencies.at(-1)!.status !== 'blocked';
        continue;
      }
      if (plan) delete dependency.withdrawn;
      const hand = handCanRelease(dependency) ? handFinish(store, edge) : undefined;
      const hold = !hand && handCanRelease(dependency) && finishedByHand(store.db, id) && agreementHold(store, id);
      if (hold) dependency.detail = TEAM_RUN_WAITING[hold];
      gate.dependencies.push(hand ? withHand(dependency, hand) : dependency);
      gate.canStart &&= gate.dependencies.at(-1)!.status !== 'blocked';
    }
    return gates;
  })();
}

export function teamRunGate(store: StudioStore, projectId: string, cardId: string, hosted = false, selectingStep = false): TeamRunGate {
  const gate = teamRunGates(store, projectId, [cardId], hosted).get(cardId);
  if (!gate) throw new Error(TEAM_RUN_BLOCKED);
  // A desktop host can also have a local plan. Recheck claims without exposing private Git paths.
  if (gate.canStart) {
    try { checkPlanCardInputs(store, cardId, !hosted); }
    catch { throw new Error(TEAM_RUN_BLOCKED); }
  }
  // The shared board gate stays about prerequisites only. Every start path asks for a single card here.
  return isCardReference(store.db, cardId) || (!selectingStep && needsInputSelection(gate))
    ? { ...gate, canStart: false } : gate;
}

export function assertTeamRunReady(store: StudioStore, projectId: string, cardId: string, hosted = false): void {
  if (!teamRunGate(store, projectId, cardId, hosted).canStart) throw new Error(TEAM_RUN_BLOCKED);
}
