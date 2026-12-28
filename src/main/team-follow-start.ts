import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { savedCardPlanningContext } from '../shared/card-planning-context';
import { FOLLOW_MINUTES, type FollowRequest, type FollowScope, type FollowStatus } from '../shared/team-follow-start';
import { validManagerId as uuid } from '../shared/team-manager-check-validation';
import { runDependencyRows } from './parallel-runs';
import { projectPauseRequested } from './project-pause';
import type { StudioStore } from './store';
import { resolveTeamAgentBase } from './team-agent-base';
import { coordinationForCard } from './team-coordination';
import { canDiscussHandoff, teamRunGate } from './team-run-gate';
import { unchangedStepAllowed } from './team-workflow-progress';
import { hasSupersededInput } from './team-run-handoff';
import { recordMemberRunEvent, requireTeamProjectCapability, reserveTeamMemberRun, teamMemberHasProjectCapability } from './team-workspace';

const changed = 'Die Vormerkung ist nicht mehr aktuell. Prüfe den Vorgänger und die Startfreigabe.';
const denied = 'Die Vormerkung ist für dieses Mitglied oder Gerät nicht verfügbar.';
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** One consent per child and source run. A competing manual start wins, even if subsequently cancelled. */
export function installTeamFollowStarts(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_follow_starts (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    member_id TEXT NOT NULL, device_id TEXT NOT NULL, card_id TEXT NOT NULL, card_revision INTEGER NOT NULL,
    source_id TEXT NOT NULL, source_actor TEXT NOT NULL, source_card TEXT NOT NULL, source_revision INTEGER NOT NULL,
    group_id TEXT NOT NULL, revision INTEGER NOT NULL, base_commit TEXT NOT NULL, base_revision INTEGER NOT NULL,
    seal TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
    mutation_id TEXT, run_id TEXT UNIQUE, note_hash TEXT, reassigned INTEGER NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_team_follow_once ON team_follow_starts(source_id, card_id) WHERE reassigned = 0;
  CREATE INDEX IF NOT EXISTS idx_team_follow_card ON team_follow_starts(project_id, card_id);
  CREATE TRIGGER IF NOT EXISTS follow_on_member_start AFTER INSERT ON team_member_runs BEGIN
    UPDATE team_follow_starts SET revoked = 1 WHERE project_id = NEW.project_id AND revoked = 0 AND
      (source_card = NEW.card_id OR (card_id = NEW.card_id AND mutation_id IS NOT NEW.mutation_id));
  END;
  CREATE TRIGGER IF NOT EXISTS follow_on_pause AFTER INSERT ON project_run_pauses BEGIN
    UPDATE team_follow_starts SET revoked = 1 WHERE project_id = NEW.project_id AND revoked = 0;
  END;
  CREATE TRIGGER IF NOT EXISTS follow_on_unlink AFTER DELETE ON team_projects BEGIN
    UPDATE team_follow_starts SET revoked = 1 WHERE project_id = OLD.project_id AND revoked = 0;
  END;
  CREATE TRIGGER IF NOT EXISTS follow_on_withdrawal AFTER DELETE ON team_project_capability_grants
    WHEN OLD.capability = 'start_agent' BEGIN
    UPDATE team_follow_starts SET revoked = 1 WHERE project_id = OLD.project_id AND revoked = 0
      AND OLD.member_id IN (member_id, source_actor);
  END;
  CREATE TRIGGER IF NOT EXISTS follow_on_member_change AFTER UPDATE OF role, role_revision, hosted_account_id, revoked_at ON team_members
    WHEN NEW.role <> OLD.role OR NEW.role_revision <> OLD.role_revision OR NEW.hosted_account_id IS NOT OLD.hosted_account_id
      OR NEW.revoked_at IS NOT OLD.revoked_at BEGIN
    UPDATE team_follow_starts SET revoked = 1 WHERE workspace_id = OLD.workspace_id AND revoked = 0
      AND OLD.id IN (member_id, source_actor);
  END;
  CREATE TRIGGER IF NOT EXISTS follow_on_account_disable AFTER UPDATE OF disabled_at ON hosted_accounts
    WHEN NEW.disabled_at IS NOT NULL BEGIN
    UPDATE team_follow_starts SET revoked = 1 WHERE revoked = 0 AND EXISTS (SELECT 1 FROM team_members m
      WHERE m.hosted_account_id = NEW.id AND m.id IN (member_id, source_actor));
  END;
  CREATE TRIGGER IF NOT EXISTS follow_on_assignment AFTER UPDATE OF assignee_member_id ON cards
    WHEN NEW.assignee_member_id IS NOT OLD.assignee_member_id BEGIN
    UPDATE team_follow_starts SET revoked = 1, reassigned = (run_id IS NULL)
      WHERE project_id = NEW.project_id AND revoked = 0 AND card_id = NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS follow_on_date AFTER UPDATE OF planned_due_date ON cards
    WHEN NEW.planned_due_date IS NOT OLD.planned_due_date BEGIN
    UPDATE team_follow_starts SET revoked = 1 WHERE project_id = NEW.project_id AND revoked = 0
      AND NEW.id IN (card_id, source_card);
  END;
  CREATE TRIGGER IF NOT EXISTS follow_on_lost_contact AFTER UPDATE OF updated_at ON team_member_runs
    WHEN OLD.state = 'running' AND (unixepoch(NEW.updated_at, 'subsec') - unixepoch(OLD.updated_at, 'subsec') > 60) BEGIN
    UPDATE team_follow_starts SET revoked = 1 WHERE revoked = 0 AND OLD.id IN (source_id, run_id);
  END;`);
  for (const table of ['sessions', 'team_agent_launches']) db.exec(`
    CREATE TRIGGER IF NOT EXISTS follow_on_${table} AFTER INSERT ON ${table} BEGIN
      UPDATE team_follow_starts SET revoked = 1 WHERE project_id = NEW.project_id AND revoked = 0
        AND NEW.card_id IN (card_id, source_card);
    END;`);
  for (const action of ['INSERT', 'UPDATE', 'DELETE']) {
    const row = action === 'DELETE' ? 'OLD' : 'NEW';
    db.exec(`CREATE TRIGGER IF NOT EXISTS follow_on_access_${action} AFTER ${action} ON team_project_permissions
      WHEN ${action === 'DELETE' ? "EXISTS (SELECT 1 FROM team_project_defaults WHERE project_id = OLD.project_id AND access <> 'edit')"
        : "NEW.access <> 'edit'"} BEGIN
      UPDATE team_follow_starts SET revoked = 1 WHERE project_id = ${row}.project_id AND revoked = 0
        AND ${row}.member_id IN (member_id, source_actor);
    END;`);
  }
}

type Permit = {
  id: string; workspace_id: string; project_id: string; card_id: string; member_id: string; device_id: string;
  source_id: string; source_card: string; source_revision: number; source_actor: string; card_revision: number;
  group_id: string; revision: number; base_commit: string; base_revision: number; seal: string;
  created_at: string; expires_at: string; revoked: number; reassigned: number; run_id: string | null; note_hash: string | null;
};
type Binding = Pick<FollowStatus, 'sourceCardId' | 'sourceId' | 'sourceRevision' | 'cardRevision' | 'groupId' |
  'revision' | 'baseCommit' | 'baseRevision' | 'seal'>;
type Target = FollowScope & { deviceId: string };
type Source = {
  id: string; actor_id: string; device_id: string; state: 'running' | 'succeeded'; card_revision: number;
  paths: number;
  base_commit: string; base_revision: number; started: string; updated_at: string; source_column: string | null;
};
type Snapshot = { discussionPending?: boolean; binding: Binding; source: Source; noteHash: string | null };

/** Accept only the member that actually reported running in this agreement. The only allowed
 * change of source revision is a receipted review move of this exact successful run. */
function predecessor(db: Database.Database, target: Target, sourceCard: string, group: { id: string; revision: number },
  plan: string): Source | undefined {
  return db.prepare(`SELECT r.id, r.actor_id, r.device_id, r.state, r.card_revision, r.base_commit, r.base_revision,
      e.occurred_at AS started, r.updated_at, moved.source_column_id AS source_column,
      json_array_length(r.changed_paths_json) AS paths
    FROM team_member_runs r
    JOIN cards c ON c.id = r.card_id AND c.project_id = r.project_id
    JOIN team_members m ON m.id = r.actor_id AND m.workspace_id = r.workspace_id AND m.revoked_at IS NULL
    JOIN team_member_start_scopes p ON p.run_id = r.id AND p.role_revision = m.role_revision
      AND p.group_id = @groupId AND p.group_revision = @revision
    JOIN team_manager_runs b ON b.origin = 'member' AND b.run_id = r.id AND b.card_id = r.card_id
      AND b.group_id = p.group_id AND b.revision = p.group_revision
    JOIN team_member_run_events e ON e.run_id = r.id AND e.actor_id = r.actor_id AND e.kind = 'running'
      AND e.card_id = r.card_id AND e.project_id = r.project_id
    LEFT JOIN team_member_review_candidates moved ON moved.run_id = r.id AND r.state = 'succeeded'
      AND moved.moved_at IS NOT NULL AND moved.group_id = p.group_id AND moved.group_revision = p.group_revision
      AND moved.committed_revision = r.card_revision + 1 AND moved.target_column_id = c.column_id
    WHERE r.project_id = @projectId AND r.workspace_id = @workspaceId AND r.card_id = @sourceCard
      AND r.state IN ('running','succeeded') AND r.stop_requested_at IS NULL AND r.card_plan_context = @plan
      AND r.card_title = c.title AND r.card_brief = c.description AND c.archived_at IS NULL
      AND c.content_revision = COALESCE(moved.committed_revision, r.card_revision)
      AND p.latest_session_id IS (SELECT id FROM sessions WHERE card_id = r.card_id ORDER BY started_at DESC, rowid DESC LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM team_member_run_resolutions WHERE run_id = r.id)
      AND NOT EXISTS (SELECT 1 FROM team_member_runs other WHERE other.card_id = r.card_id AND other.rowid > r.rowid)`)
    .get({ projectId: target.projectId, workspaceId: target.workspaceId, sourceCard, groupId: group.id,
      revision: group.revision, plan }) as Source | undefined;
}

function snapshot(store: StudioStore, target: Target, hosted: boolean, now: Date, permit?: Permit, live = false): Snapshot | null {
  const { db } = store;
  const { projectId, memberId, cardId, workspaceId, deviceId } = target;
  if (projectPauseRequested(store, projectId) || store.projectQueue(projectId).state === 'running'
    || !teamMemberHasProjectCapability(db, memberId, projectId, 'start_agent')) return null;
  const edges = runDependencyRows(store, [cardId]);
  const edge = edges[0];
  if (!edge || edges.length !== 1 || edge.project_id !== projectId || edge.prerequisite_id === cardId) return null;
  const sourceCardId = edge.prerequisite_id;
  const group = coordinationForCard(store, cardId);
  const cardRevision = group?.cards.find(card => card.id === cardId)?.revision;
  if (!group || group.stale || cardRevision === undefined || !group.cards.some(card => card.id === sourceCardId)) return null;
  const discussionPending = group.messages.some(question => {
    if (question.kind !== 'question') return false;
    const answer = group.messages.find(m => m.replyTo === question.id);
    return !answer || (question.runId === permit?.run_id && !answer.fetchedAt);
  });
  if (discussionPending && (!live || !permit?.run_id)) return null;
  const card = store.card(cardId), parent = store.card(sourceCardId);
  if (card.projectId !== projectId || card.archivedAt || card.completedAt || parent.completedAt
    || (card.assigneeMemberId != null && card.assigneeMemberId !== memberId)
    || db.prepare(`SELECT 1 FROM sessions WHERE card_id IN (?,?) AND state = 'running'
      UNION ALL SELECT 1 FROM team_agent_launches WHERE card_id IN (?,?) AND state IN ('pending','dispatching')
      UNION ALL SELECT 1 FROM team_member_runs WHERE card_id = ? AND state IN ('reserved','dispatching','running')
        AND id IS NOT ? LIMIT 1`).get(cardId, sourceCardId, cardId, sourceCardId, cardId, permit?.run_id ?? null)) return null;
  const plan = savedCardPlanningContext(parent);
  const source = predecessor(db, target, sourceCardId, group, plan);
  if (!source || !teamMemberHasProjectCapability(db, source.actor_id, projectId, 'start_agent')
    || hasSupersededInput(db, source.id) || !validTime(source.started) || !validTime(source.updated_at)
    || source.updated_at < source.started || source.updated_at > now.toISOString()
    || (source.state === 'running' && now.getTime() - Date.parse(source.updated_at) > 60_000)) return null;
  // The issuer's role revision and the predecessor's identity are bound without retaining any account data.
  const roles = db.prepare(`SELECT id, role, role_revision, hosted_account_id FROM team_members
    WHERE workspace_id = ? AND id IN (?,?) ORDER BY id`).all(workspaceId, memberId, source.actor_id);
  const binding = { sourceCardId, sourceId: source.id, sourceRevision: source.card_revision, cardRevision,
    groupId: group.id, revision: group.revision, baseCommit: source.base_commit, baseRevision: source.base_revision };
  const previous = db.prepare(`SELECT (SELECT id FROM team_member_runs WHERE project_id = ? AND card_id = ?
      AND id IS NOT ? ORDER BY rowid DESC LIMIT 1) AS member,
    (SELECT id FROM sessions WHERE card_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1) AS local`)
    .get(projectId, cardId, permit?.run_id ?? null, cardId);
  const seal = hash([previous, workspaceId, projectId, memberId, deviceId, cardId, binding, roles, source.device_id,
    edge.source, edge.created_at, group.agreement, group.check, parent.title, parent.description, plan,
    source.source_column ?? parent.columnId, card.title, card.description, savedCardPlanningContext(card),
    card.columnId, card.assigneeMemberId]);
  if (permit && (permit.seal !== seal || permit.source_id !== source.id)) return null;
  if (source.state === 'running') {
    const base = resolveTeamAgentBase(store, projectId, hosted);
    if (!base.commit || base.commit !== source.base_commit || base.revision !== source.base_revision) return null;
    return { binding: { ...binding, seal }, source, noteHash: null };
  }
  // Neither an ordinary note nor a one-edge exception may silently trigger work on another device.
  if (!source.paths && !unchangedStepAllowed(db, sourceCardId, source.id, undefined, true)) return null;
  // The existing gate rechecks the base, role, running/success receipts, unanswered questions and any required proof.
  if (discussionPending && permit?.run_id) {
    if (!canDiscussHandoff(store, projectId, sourceCardId, hosted, source.id, permit.run_id, group.id)) return null;
  } else {
    const gate = teamRunGate(store, projectId, cardId, hosted);
    if (!gate.canStart || gate.dependencies[0]?.runId !== source.id) return null;
  }
  const note = [...group.messages].reverse().find(m => m.kind === 'note' && m.cardId === sourceCardId && m.runId === source.id
    && m.text.trim() && m.createdAt >= source.started && m.createdAt <= source.updated_at);
  if (!note
    || !db.prepare("SELECT 1 FROM team_coordination_messages WHERE id = ? AND origin = 'member'").get(note.id)) return null;
  return { binding: { ...binding, seal }, source, discussionPending, noteHash: hash([note.id, note.text]) };
}

const validTime = (time: string) => Number.isFinite(Date.parse(time)) && new Date(time).toISOString() === time;
function withinWindow(row: Permit, now: Date): boolean {
  const minutes = (Date.parse(row.expires_at) - Date.parse(row.created_at)) / 60_000;
  return !row.revoked && validTime(row.created_at) && validTime(row.expires_at) && FOLLOW_MINUTES.some(m => m === minutes)
    && now.toISOString() >= row.created_at && now.toISOString() < row.expires_at;
}

type BoundRun = {
  id: string; project_id: string; card_id: string; actor_id: string; state: string;
  stop_requested_at: string | null; expires_at: string; updated_at: string;
};

function boundRun(db: Database.Database, row: Permit) {
  return db.prepare(`SELECT id, project_id, card_id, actor_id, state, stop_requested_at, expires_at, updated_at
    FROM team_member_runs WHERE id = ? AND workspace_id = ? AND project_id = ? AND card_id = ? AND actor_id = ?
      AND device_id = ? AND card_revision = ? AND base_commit = ? AND base_revision = ?`)
    .get(row.run_id, row.workspace_id, row.project_id, row.card_id, row.member_id, row.device_id, row.card_revision,
      row.base_commit, row.base_revision) as BoundRun | undefined;
}

function currentRun(run: BoundRun, now: Date): boolean {
  if (!validTime(run.updated_at) || run.updated_at > now.toISOString() || run.stop_requested_at) return false;
  return run.state === 'reserved' ? validTime(run.expires_at) && run.expires_at > now.toISOString()
    : (run.state === 'running' || run.state === 'dispatching') && now.getTime() - Date.parse(run.updated_at) <= 60_000;
}

function stop(store: StudioStore, row: Permit, actorId: string, time: string) {
  const { db } = store;
  db.prepare('UPDATE team_follow_starts SET revoked = 1 WHERE id = ?').run(row.id);
  if (!row.run_id) return;
  const run = boundRun(db, row);
  if (run?.state === 'reserved') {
    db.prepare("UPDATE team_member_runs SET state = 'cancelled', updated_at = ? WHERE id = ?").run(time, run.id);
    recordMemberRunEvent(db, run, 'cancelled', time, actorId);
  } else if (run && !run.stop_requested_at && ['dispatching', 'running'].includes(run.state)) {
    db.prepare(`UPDATE team_member_runs SET stop_requested_at = ?, stop_requested_by = ?,
      stop_mutation_id = ? WHERE id = ?`).run(time, actorId, randomUUID(), run.id);
    recordMemberRunEvent(db, run, 'stop_requested', time, actorId);
  }
}

function inspect(store: StudioStore, target: Target, admin: boolean, hosted: boolean, now: Date): FollowStatus | null {
  const { workspaceId, projectId, memberId, cardId, deviceId } = target;
  const scope = { workspaceId, projectId, memberId, cardId };
  const serverTime = now.toISOString();
  const row = store.db.prepare(`SELECT * FROM team_follow_starts WHERE workspace_id = ? AND project_id = ?
    AND card_id = ? ORDER BY rowid DESC LIMIT 1`).get(workspaceId, projectId, cardId) as Permit | undefined;
  const run = row?.run_id ? boundRun(store.db, row) : undefined;
  const active = run && ['reserved', 'dispatching', 'running'].includes(run.state);
  if (!active && (!row || row.reassigned || row.revoked || run || !withinWindow(row, now)
    || !store.db.prepare('SELECT 1 FROM cards WHERE id = ? AND content_revision = ?').get(cardId, row.card_revision))) {
    const next = snapshot(store, target, hosted, now);
    if (next?.source.state === 'running' && !store.db.prepare('SELECT 1 FROM team_follow_starts WHERE source_id = ? AND card_id = ? AND reassigned = 0')
      .get(next.source.id, cardId))
      return { ...scope, ...next.binding, serverTime, mine: true, canStop: false, phase: 'available',
        permitId: null, runId: null, expiresAt: null };
  }
  if (!row) return null;
  const mine = row.member_id === memberId && row.device_id === deviceId;
  if (!mine && !admin) return null;
  let phase: FollowStatus['phase'];
  let discussionPending = false;
  if (run?.state === 'succeeded' || run?.state === 'failed') phase = 'spent';
  else if (row.revoked || run?.stop_requested_at || run?.state === 'cancelled') phase = 'stopped';
  else if (!withinWindow(row, now) || run?.state === 'expired' || (run?.state === 'reserved' && run.expires_at <= serverTime))
    phase = 'expired';
  else {
    const current = snapshot(store, { ...scope, memberId: row.member_id, deviceId: row.device_id }, hosted, now, row, run?.state === 'running');
    if (!current || (row.run_id && (!run || !currentRun(run, now) || current.noteHash !== row.note_hash))) phase = 'stale';
    else if (run) {
      phase = run.state === 'reserved' ? 'reserved' : 'running';
      discussionPending = !!current.discussionPending;
    }
    else phase = current.noteHash ? 'ready' : 'waiting';
  }
  const canStop = Boolean((active && !run?.stop_requested_at) || phase === 'waiting' || phase === 'ready');
  return { ...scope, serverTime, mine, canStop, phase, ...(discussionPending ? { discussionPending: true as const } : {}), permitId: row.id, runId: row.run_id, expiresAt: row.expires_at,
    groupId: row.group_id, revision: row.revision, cardRevision: row.card_revision, sourceId: row.source_id,
    sourceCardId: row.source_card, sourceRevision: row.source_revision, baseCommit: row.base_commit,
    baseRevision: row.base_revision, seal: row.seal };
}

type Result = { status: FollowStatus | null; reservation?: ReturnType<typeof reserveTeamMemberRun> };

/** No scheduler lives on the server. Only a fresh, device-bound request can consume this permit. */
export function teamFollowStartRequest(store: StudioStore, credential: string, projectId: string,
  request: FollowRequest, hosted = false, now = new Date(), joinPoint = false): Result {
  if (!request || projectId !== request.projectId || ![projectId, request.workspaceId, request.memberId,
    request.deviceId, request.cardId].every(uuid) || !['inspect', 'permit', 'reserve', 'stop'].includes(request.action))
    throw new Error(denied);
  const { db } = store;
  const result = db.transaction((): Result | null => {
    const { workspaceId, memberId, cardId, deviceId } = request;
    const actor = requireTeamProjectCapability(db, credential, projectId,
      request.action === 'stop' || request.action === 'inspect' ? 'read' : 'start_agent');
    if (memberId !== actor.id || workspaceId !== actor.workspaceId) throw new Error(denied);
    const admin = (actor.role === 'owner' || actor.role === 'admin')
      && teamMemberHasProjectCapability(db, memberId, projectId, 'manage_task');
    if (!joinPoint && request.action !== 'stop' && coordinationForCard(store, cardId)?.check?.kind === 'join-point') {
      if (request.action === 'inspect') return { status: null };
      throw new Error(denied);
    }
    const read = () => inspect(store, request, admin, hosted, now);
    if (request.action === 'inspect')
      return { status: admin || teamMemberHasProjectCapability(db, memberId, projectId, 'start_agent') ? read() : null };
    if (request.action === 'permit') {
      const current = snapshot(store, request, hosted, now);
      if (request.confirmed !== true || !FOLLOW_MINUTES.some(m => m === request.minutes)
        || !current || current.source.state !== 'running' || request.sourceId !== current.binding.sourceId
        || request.seal !== current.binding.seal
        || db.prepare('SELECT 1 FROM team_follow_starts WHERE source_id = ? AND card_id = ? AND reassigned = 0').get(request.sourceId, cardId))
        throw new Error(changed);
      const b = current.binding;
      db.prepare(`INSERT INTO team_follow_starts (id, workspace_id, project_id, member_id, device_id, card_id, card_revision,
        source_id, source_actor, source_card, source_revision, group_id, revision, base_commit, base_revision, seal,
        created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(randomUUID(), workspaceId, projectId, memberId, deviceId, cardId, b.cardRevision, b.sourceId,
          current.source.actor_id, b.sourceCardId, b.sourceRevision, b.groupId, b.revision, b.baseCommit, b.baseRevision,
          b.seal, now.toISOString(), new Date(now.getTime() + request.minutes * 60_000).toISOString());
      return { status: read() };
    }
    if (!uuid(request.permitId)) throw new Error(denied);
    const row = db.prepare(`SELECT * FROM team_follow_starts WHERE id = ? AND workspace_id = ? AND project_id = ?
      AND card_id = ?`).get(request.permitId, workspaceId, projectId, cardId) as Permit | undefined;
    if (!row || (!(admin && request.action === 'stop') &&
      (row.member_id !== memberId || row.device_id !== deviceId))) throw new Error(denied);
    if (request.action === 'stop') {
      stop(store, row, memberId, now.toISOString());
      return { status: read() };
    }
    if (!uuid(request.mutationId) || row.run_id || row.revoked) throw new Error(changed);
    try {
      // A savepoint rolls back any partial reservation. A failed consumption is still terminal.
      return db.transaction(() => {
        const current = withinWindow(row, now) && snapshot(store, request, hosted, now, row);
        if (!current || !current.noteHash) throw new Error(changed);
        db.prepare('UPDATE team_follow_starts SET mutation_id = ? WHERE id = ?').run(request.mutationId, row.id);
        const reservation = reserveTeamMemberRun(store, { credential, projectId, deviceId, cardId,
          mutationId: request.mutationId, expectedRevision: row.card_revision, coordinationVersion: 1, joinPoint }, now, hosted);
        if (reservation.repeated || reservation.coordination?.id !== row.group_id
          || reservation.coordination.revision !== row.revision || reservation.run.baseCommit !== row.base_commit
          || db.prepare(`UPDATE team_follow_starts SET run_id = ?, note_hash = ?
            WHERE id = ? AND revoked = 0 AND run_id IS NULL`).run(reservation.run.id, current.noteHash, row.id).changes !== 1)
          throw new Error(changed);
        // A lost response must not block a manual start beyond the shorter consent window.
        if (reservation.run.expiresAt > row.expires_at) {
          db.prepare("UPDATE team_member_runs SET expires_at = ? WHERE id = ? AND state = 'reserved'")
            .run(row.expires_at, reservation.run.id);
          reservation.run.expiresAt = row.expires_at;
        }
        const status = read();
        if (status?.phase !== 'reserved' || status.runId !== reservation.run.id) throw new Error(changed);
        return { status, reservation };
      })();
    } catch {
      db.prepare('UPDATE team_follow_starts SET revoked = 1 WHERE id = ?').run(row.id);
      return null;
    }
  }).immediate();
  if (!result) throw new Error(changed);
  return result;
}

/** Inside claim/report transactions. Failure reports must still be recordable after a stop. */
export function checkTeamFollowStart(store: StudioStore, runId: string, now: Date,
  report?: { state: 'running' | 'succeeded' | 'failed' }): void {
  if (report?.state === 'failed') return;
  const row = store.db.prepare('SELECT * FROM team_follow_starts WHERE run_id = ?').get(runId) as Permit | undefined;
  if (!row) return;
  const run = boundRun(store.db, row);
  if (!run || !currentRun(run, now) || !withinWindow(row, now) || !row.note_hash
    || (report?.state === 'succeeded' && run.state !== 'running')) throw new Error(changed);
  const target = { workspaceId: row.workspace_id, memberId: row.member_id, deviceId: row.device_id,
    cardId: row.card_id, projectId: row.project_id };
  const current = snapshot(store, target, row.base_revision > 0, now, row,
    run.state === 'running' && report?.state !== 'succeeded');
  if (!current || current.noteHash !== row.note_hash) throw new Error(changed);
}
