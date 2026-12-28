import { conflictBlocks, hideLostExchange, pairExchange } from './team-conflict';
import { occupiedSessions, pendingExits } from './local-session-occupancy';
import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { checkTeamFollowStart } from './team-follow-start';
import { hasSupersededInput } from './team-run-handoff';
import { TEAM_AGREEMENT_LIMIT, TEAM_CARD_LIMIT, TEAM_HISTORY_LIMIT, TEAM_MESSAGE_LIMIT, type TeamCoordinationGroup,
  type TeamCoordinationLink, type TeamCoordinationMessage, type TeamCoordinationPost, type TeamCoordinationRef, type TeamCoordinationSave,
  type TeamCoordinationSnapshot, type TeamCoordinationTarget, type TeamRunCoordinationTarget } from '../shared/team-coordination';
import { scanModelContext, sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import { containsKnownCredential } from './team-member-content-scan';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';
import { validManagerCheck } from '../shared/team-manager-check-validation';
import { bindManagerRun, readManagerCheck, managerGroupResult } from './team-manager-results';
import { obviousTerminalColumnName } from '../shared/review-destination';
import { savedCardPlanningContext } from '../shared/card-planning-context';
import { jointHash } from './team-joint-files';
import { assertCommonBase } from './team-card-base';

type Auth = { credential: string };
type LocalPost = Omit<TeamCoordinationPost, 'deviceId'>;
type Planning = { title: string; description: string; planning_area: string | null; next_step: string | null };
const INVALID = 'Invalid team coordination request.';
const DENIED = 'Team coordination is not permitted.';
const CHANGED = 'Team coordination changed. Reload before retrying.';
const LOCKED = 'Team coordination is locked by an active run.';
const forbiddenControls = /[\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]|\r(?!\n)/;
const uuid = (id: unknown): id is string => typeof id === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);

export function installTeamCoordination(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_coordination_groups (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK(revision > 0), agreement TEXT NOT NULL,
    updated_by TEXT NOT NULL REFERENCES team_members(id), updated_at TEXT NOT NULL
  );
  -- Keep the approved IDs after a card deletion so surviving cards cannot silently lose a peer.
  CREATE TABLE IF NOT EXISTS team_coordination_cards (
    card_id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES team_coordination_groups(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, plan_hash TEXT NOT NULL, UNIQUE(group_id, position)
  );
  -- Deliberately independent of the group lifetime. Detaching must not erase a run's evidence.
  CREATE TABLE IF NOT EXISTS team_coordination_launches (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision > 0)
  );
  CREATE TABLE IF NOT EXISTS team_coordination_messages (
    id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES team_coordination_groups(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, mutation_id TEXT NOT NULL, card_id TEXT NOT NULL, run_id TEXT NOT NULL,
    origin TEXT NOT NULL CHECK(origin IN ('member','local')),
    kind TEXT NOT NULL CHECK(kind IN ('note','question','answer')), reply_to TEXT UNIQUE,
    text TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(group_id, mutation_id)
  );
  CREATE INDEX IF NOT EXISTS idx_coordination_messages ON team_coordination_messages(group_id, revision);
  CREATE TABLE IF NOT EXISTS team_coordination_fetches (
    answer_id TEXT PRIMARY KEY REFERENCES team_coordination_messages(id) ON DELETE CASCADE,
    fetched_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS team_manager_checks (
    group_id TEXT PRIMARY KEY REFERENCES team_coordination_groups(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, check_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS team_manager_runs (
    run_id TEXT PRIMARY KEY, origin TEXT NOT NULL CHECK(origin IN ('local', 'member')),
    group_id TEXT NOT NULL REFERENCES team_coordination_groups(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, card_id TEXT NOT NULL, proof_json TEXT, path_hashes TEXT
  );
  CREATE TABLE IF NOT EXISTS team_joint_contributions (
    run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    group_id TEXT NOT NULL REFERENCES team_coordination_groups(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
    selection TEXT NOT NULL, digest TEXT NOT NULL, files_json TEXT NOT NULL,
    shared_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_joint_at ON team_joint_contributions(shared_at);
  CREATE INDEX IF NOT EXISTS idx_joint_group ON team_joint_contributions(group_id);
  CREATE TABLE IF NOT EXISTS team_joint_reports (
    group_id TEXT PRIMARY KEY REFERENCES team_coordination_groups(id) ON DELETE CASCADE,
    owner_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL, result_commit TEXT NOT NULL, checked_at TEXT NOT NULL,
    shared_at TEXT NOT NULL, outcome TEXT NOT NULL CHECK(outcome IN ('assembled','fields-passed','fields-failed'))
  );
  CREATE TABLE IF NOT EXISTS team_joint_check_status (
    group_id TEXT PRIMARY KEY REFERENCES team_joint_reports(group_id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL, result_commit TEXT NOT NULL, revision INTEGER NOT NULL,
    shared_at TEXT, summary_json TEXT
  );
  CREATE TABLE IF NOT EXISTS team_joint_branch_reports (
    group_id TEXT PRIMARY KEY REFERENCES team_joint_reports(group_id) ON DELETE CASCADE,
    result_commit TEXT NOT NULL, fingerprint TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS team_joint_branch_consents (
    run_id TEXT PRIMARY KEY REFERENCES team_joint_contributions(run_id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL, result_commit TEXT NOT NULL, revision INTEGER NOT NULL,
    granted INTEGER NOT NULL CHECK(granted IN (0, 1))
  );
  CREATE TABLE IF NOT EXISTS team_joint_versions (
    run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
    generation INTEGER NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS clear_joint_override AFTER INSERT ON team_project_permissions
    WHEN NEW.access <> 'edit' BEGIN
    DELETE FROM team_joint_contributions WHERE actor_id = NEW.member_id AND project_id = NEW.project_id;
  END;
  CREATE TRIGGER IF NOT EXISTS clear_joint_access AFTER UPDATE OF access ON team_project_permissions
    WHEN NEW.access <> 'edit' BEGIN
    DELETE FROM team_joint_contributions WHERE actor_id = NEW.member_id AND project_id = NEW.project_id;
  END;
  CREATE TRIGGER IF NOT EXISTS clear_joint_inherited AFTER DELETE ON team_project_permissions
    WHEN EXISTS (SELECT 1 FROM team_project_defaults WHERE project_id = OLD.project_id AND access <> 'edit') BEGIN
    DELETE FROM team_joint_contributions WHERE actor_id = OLD.member_id AND project_id = OLD.project_id;
  END;
  CREATE TRIGGER IF NOT EXISTS clear_joint_default_insert AFTER INSERT ON team_project_defaults
    WHEN NEW.access <> 'edit' BEGIN
    DELETE FROM team_joint_contributions WHERE project_id = NEW.project_id AND actor_id NOT IN
      (SELECT member_id FROM team_project_permissions WHERE project_id = NEW.project_id AND access = 'edit');
  END;
  CREATE TRIGGER IF NOT EXISTS clear_joint_default_change AFTER UPDATE OF access ON team_project_defaults
    WHEN NEW.access <> 'edit' BEGIN
    DELETE FROM team_joint_contributions WHERE project_id = NEW.project_id AND actor_id NOT IN
      (SELECT member_id FROM team_project_permissions WHERE project_id = NEW.project_id AND access = 'edit');
  END;
  CREATE TRIGGER IF NOT EXISTS clear_joint_permission AFTER DELETE ON team_project_capability_grants
    WHEN OLD.capability = 'share_result' BEGIN
    -- Revoke outstanding previews that have not yet transferred a single byte as well.
    INSERT INTO team_joint_versions(run_id, generation)
      SELECT r.id, 1 FROM team_member_runs r JOIN team_manager_runs b ON r.id = b.run_id
        WHERE r.actor_id = OLD.member_id AND r.project_id = OLD.project_id AND b.origin = 'member'
          AND r.state = 'succeeded' AND NOT EXISTS (SELECT 1 FROM team_joint_contributions WHERE run_id = r.id)
      ON CONFLICT(run_id) DO UPDATE SET generation = generation + 1;
    DELETE FROM team_joint_contributions WHERE actor_id = OLD.member_id AND project_id = OLD.project_id;
  END;
  CREATE TRIGGER IF NOT EXISTS clear_joint_membership AFTER UPDATE OF role, revoked_at ON team_members BEGIN
    DELETE FROM team_joint_contributions WHERE actor_id = OLD.id;
  END;
  CREATE TRIGGER IF NOT EXISTS clear_joint_agreement AFTER UPDATE OF revision ON team_coordination_groups BEGIN
    DELETE FROM team_joint_contributions WHERE group_id = OLD.id;
  END;
  CREATE INDEX IF NOT EXISTS idx_manager_runs_group ON team_manager_runs(group_id, revision, card_id);
  -- Keep only the receipt fingerprint after detaching, so an identical offline retry can still be acknowledged.
  CREATE TABLE IF NOT EXISTS team_manager_member_receipts (
    run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL
  );
  `);
  db.transaction(() => {
    const upgrade = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'clear_joint_run'").get();
    if (upgrade) db.exec('DROP TRIGGER IF EXISTS advance_joint_consent');
    db.exec(`
      -- A previous selection may still exist on upgrade. Its expiry must not erase a newer report.
      CREATE TRIGGER IF NOT EXISTS advance_joint_consent AFTER DELETE ON team_joint_contributions
        WHEN EXISTS (SELECT 1 FROM team_member_runs WHERE id = OLD.run_id) BEGIN
        DELETE FROM team_joint_reports WHERE group_id = OLD.group_id AND NOT EXISTS
          (SELECT 1 FROM team_joint_contributions WHERE group_id = OLD.group_id AND selection <> OLD.selection);
        INSERT INTO team_joint_versions(run_id, generation) VALUES (OLD.run_id, 1)
          ON CONFLICT(run_id) DO UPDATE SET generation = generation + 1;
      END;
      -- Consent covers the whole selection, even when only one member has uploaded files.
      CREATE TRIGGER IF NOT EXISTS clear_joint_run AFTER INSERT ON team_manager_runs
        WHEN NEW.revision = (SELECT revision FROM team_coordination_groups WHERE id = NEW.group_id) BEGIN
        DELETE FROM team_joint_contributions WHERE group_id = NEW.group_id;
      END;
      -- Even an unclaimed reservation replaces the previous member run for this card.
      CREATE TRIGGER IF NOT EXISTS clear_joint_reservation AFTER INSERT ON team_member_runs BEGIN
        DELETE FROM team_joint_contributions WHERE group_id = (SELECT group_id FROM team_coordination_cards WHERE card_id = NEW.card_id);
      END;
      CREATE TRIGGER IF NOT EXISTS clear_joint_card AFTER UPDATE OF content_revision, planned_due_date, archived_at ON cards
        WHEN OLD.content_revision <> NEW.content_revision OR OLD.planned_due_date IS NOT NEW.planned_due_date
          OR OLD.archived_at IS NOT NEW.archived_at BEGIN
        DELETE FROM team_joint_contributions WHERE group_id = (SELECT group_id FROM team_coordination_cards WHERE card_id = NEW.id);
      END;
      CREATE TRIGGER IF NOT EXISTS clear_joint_card_delete BEFORE DELETE ON cards BEGIN
        DELETE FROM team_joint_contributions WHERE group_id = (SELECT group_id FROM team_coordination_cards WHERE card_id = OLD.id);
      END;
      CREATE TRIGGER IF NOT EXISTS clear_joint_base_insert AFTER INSERT ON team_project_agent_bases BEGIN
        DELETE FROM team_joint_contributions WHERE project_id = NEW.project_id;
      END;
      CREATE TRIGGER IF NOT EXISTS clear_joint_base AFTER UPDATE ON team_project_agent_bases
        WHEN NEW.revision <> OLD.revision OR NEW.base_commit <> OLD.base_commit OR NEW.kind <> OLD.kind BEGIN
        DELETE FROM team_joint_contributions WHERE project_id = NEW.project_id;
      END;
      CREATE TRIGGER IF NOT EXISTS clear_joint_base_delete AFTER DELETE ON team_project_agent_bases BEGIN
        DELETE FROM team_joint_contributions WHERE project_id = OLD.project_id;
      END;
    `);
    if (upgrade) pruneLegacyJointResults(db);
  }).immediate();
}

/** Reconstruct the original selection from metadata only. The card revision in the selection
 * already includes any automatic Review move, unlike the revision captured at reservation. */
function pruneLegacyJointResults(db: Database.Database): void {
  const groups = db.prepare(`SELECT g.id, g.workspace_id, g.project_id, g.revision, a.base_commit, a.revision AS base_revision
    FROM team_coordination_groups g LEFT JOIN team_project_agent_bases a ON a.project_id = g.project_id
    WHERE g.id IN (SELECT group_id FROM team_joint_contributions UNION SELECT group_id FROM team_joint_reports)`).all() as
    { id: string; workspace_id: string; project_id: string; revision: number; base_commit: string | null; base_revision: number | null }[];
  if (!groups.length) return;
  const lookup = db.prepare(`SELECT l.card_id, c.content_revision, c.planning_area, c.next_step, c.planned_due_date,
      r.id, r.actor_id, r.base_commit, r.card_plan_context, p.selection, p.digest, COALESCE(v.generation, 0) AS generation
    FROM team_coordination_cards l LEFT JOIN cards c ON c.id = l.card_id AND c.archived_at IS NULL
    LEFT JOIN team_member_runs r ON r.id = (SELECT run_id FROM team_manager_runs
      WHERE group_id = l.group_id AND revision = ? AND card_id = l.card_id ORDER BY rowid DESC LIMIT 1)
      AND r.id = (SELECT id FROM team_member_runs WHERE card_id = l.card_id ORDER BY created_at DESC, rowid DESC LIMIT 1)
    LEFT JOIN team_joint_contributions p ON p.run_id = r.id LEFT JOIN team_joint_versions v ON v.run_id = r.id
    WHERE l.group_id = ? ORDER BY l.position`);
  const prune = db.prepare('DELETE FROM team_joint_contributions WHERE group_id = ? AND selection <> ?');
  const clear = db.prepare('DELETE FROM team_joint_reports WHERE group_id = ? AND fingerprint <> ?');
  for (const group of groups) {
    const rows = lookup.all(group.revision, group.id) as Array<{
      card_id: string; content_revision: number | null; planning_area: string | null; next_step: string | null;
      planned_due_date: string | null; id: string | null; actor_id: string | null; base_commit: string | null;
      card_plan_context: string | null; selection: string | null; digest: string | null; generation: number }>;
    const valid = rows.length >= 2 && rows.every(r => r.id && r.content_revision !== null &&
      r.card_plan_context === savedCardPlanningContext({ planningArea: r.planning_area,
        nextStep: r.next_step, plannedDueDate: r.planned_due_date }));
    const selection = valid ? jointHash([group.workspace_id, group.project_id, group.id, group.revision,
      group.base_commit ?? rows[0]!.base_commit, group.base_revision ?? 0,
      rows.map(c => [c.card_id, c.content_revision]), rows.map(r => [r.id, r.actor_id])]) : '';
    const fingerprint = selection && rows.every(r => r.selection === selection)
      ? jointHash([selection, rows.map(r => [r.generation, r.digest])]) : '';
    prune.run(group.id, selection);
    clear.run(group.id, fingerprint);
  }
}

function sensitive(text: string): boolean {
  return scanModelContext([{ field: 'Team', text }]).length > 0 || containsKnownCredential(text)
    || /(?:passw(?:ord|ort|d)|kennwort|\bpwd|api[_-]?key|token|secret)["']?\s*(?:[:=]|ist\b|is\b)\s*\S|\bbearer\s+\S/i.test(text)
    || /(?:^|[^a-z0-9_-])[a-z0-9_-]{43}(?![a-z0-9_-])/i.test(text)
    || /\b[a-z][a-z0-9+.-]*:\/\/[^\s/]+:[^\s/]+@/i.test(text)
    || /\b(?:authorization|proxy-authorization)["']?\s*[:=]\s*["']?basic\s+\S+/i.test(text)
    || /\b(?:set-)?cookie["']?\s*[:=]\s*["']?[^=\s;]+=[^\s;]+/i.test(text)
    || /\b(?:x-amz-signature|x-goog-signature|access_token|id_token|refresh_token|client_secret)=[^\s&#]+/i.test(text);
}

export function checkedCoordinationText(value: unknown, limit: number): string {
  if (typeof value !== 'string' || value.length > limit || !value.trim() || forbiddenControls.test(value)) throw new Error(INVALID);
  if (sensitive(value)) throw new Error('Team coordination contains sensitive content.');
  return value.trim().replace(/\r\n/g, '\n');
}

export function planHash(card: Planning): string {
  return createHash('sha256').update(JSON.stringify([card.title, card.description, card.planning_area, card.next_step])).digest('hex');
}

function target(input: TeamCoordinationTarget): TeamCoordinationTarget {
  if (!input || ![input.workspaceId, input.projectId, input.cardId].every(uuid)) throw new Error(INVALID);
  return { workspaceId: input.workspaceId, projectId: input.projectId, cardId: input.cardId };
}

/** Counts for an already authenticated project. No message bodies or private card details in board refreshes. */
export function projectCoordinationLinks(db: Database.Database, projectId: string,
  visible?: string[], now = Date.now()): Record<string, TeamCoordinationLink> {
  if (visible && !visible.length) return {};
  const filter = visible ? `AND l.card_id IN (${visible.map(() => '?').join(',')})` : '';
  const rows = db.prepare(`SELECT l.card_id AS cardId, g.id, COUNT(m.id) AS openQuestions,
      COUNT(CASE WHEN m.card_id = l.card_id THEN 1 END) AS askedHere,
      CASE WHEN r.group_id IS NOT NULL AND
        (SELECT COUNT(*) FROM team_joint_contributions p
          WHERE p.group_id = g.id AND p.project_id = g.project_id AND p.shared_at > ?) =
        (SELECT COUNT(*) FROM team_coordination_cards mbr WHERE mbr.group_id = g.id)
      THEN r.shared_at END AS reportSharedAt
    FROM team_coordination_groups g JOIN team_coordination_cards l ON l.group_id = g.id
    JOIN cards c ON c.id = l.card_id AND c.project_id = g.project_id AND c.archived_at IS NULL
    LEFT JOIN team_joint_reports r ON r.group_id = g.id AND EXISTS
      (SELECT 1 FROM team_members t WHERE t.id = r.owner_id AND t.workspace_id = g.workspace_id
        AND t.role = 'owner' AND t.revoked_at IS NULL)
    LEFT JOIN team_coordination_messages m ON m.group_id = g.id AND m.revision = g.revision
      AND m.kind = 'question' AND NOT EXISTS (SELECT 1 FROM team_coordination_messages a WHERE a.reply_to = m.id)
    WHERE g.project_id = ? ${filter} GROUP BY g.id, l.card_id`)
    .all(now - 86_400_000, projectId, ...(visible ?? [])) as Array<{ cardId: string; reportSharedAt: string | null }
      & Omit<TeamCoordinationLink, 'reportSharedAt'>>;
  return Object.fromEntries(rows.map(({ cardId, reportSharedAt, ...link }) => [cardId,
    reportSharedAt ? { ...link, reportSharedAt } : link]));
}

/** Host-only lookup. Only the title projection crosses the project boundary, never a peer's brief. */
export function coordinationForCard(store: StudioStore, cardId: string): TeamCoordinationGroup | null {
  const group = store.db.prepare(`SELECT g.id, g.revision, g.agreement, g.updated_at AS updatedAt, g.project_id
    FROM team_coordination_cards link JOIN team_coordination_groups g ON g.id = link.group_id
    JOIN team_projects p ON p.project_id = g.project_id AND p.workspace_id = g.workspace_id
    JOIN cards c ON c.id = link.card_id AND c.project_id = g.project_id WHERE link.card_id = ?`)
    .get(cardId) as Pick<TeamCoordinationGroup, 'id' | 'revision' | 'agreement' | 'updatedAt'> & { project_id: string } | undefined;
  if (!group) return null;
  const rows = store.db.prepare(`SELECT link.card_id, link.plan_hash, c.title, c.description, c.planning_area, c.next_step, c.archived_at, c.content_revision
    FROM team_coordination_cards link LEFT JOIN cards c ON c.id = link.card_id AND c.project_id = ?
    WHERE link.group_id = ? ORDER BY link.position LIMIT ?`).all(group.project_id, group.id, TEAM_CARD_LIMIT) as Array<
      Planning & { card_id: string; plan_hash: string; archived_at: string | null; content_revision: number | null }>;
  const cards = rows.map((row) => {
    const active = row.title !== null && row.archived_at === null;
    const title = !active ? 'Karte entfernt' : forbiddenControls.test(row.title) || sensitive(row.title)
      ? '[Sensitive title hidden]' : sharedTeamTitle(row.title);
    return { id: row.card_id, title, active, changed: !active || planHash(row) !== row.plan_hash,
      ...(active && row.content_revision !== null ? { revision: row.content_revision } : {}) };
  });
  const rowsWithFetch = store.db.prepare(`SELECT m.id, m.card_id AS cardId, m.run_id AS runId, m.kind, m.reply_to AS replyTo,
    m.text, m.created_at AS createdAt, f.fetched_at AS fetchedAt,
    CASE WHEN m.kind = 'question' AND (s.ended_at IS NOT NULL OR r.state IN ('succeeded','failed','cancelled','expired'))
      THEN 1 ELSE 0 END AS ended FROM team_coordination_messages m
    LEFT JOIN team_coordination_fetches f ON f.answer_id = m.id
    LEFT JOIN sessions s ON m.origin = 'local' AND s.id = m.run_id AND s.card_id = m.card_id
    LEFT JOIN team_member_runs r ON m.origin = 'member' AND r.id = m.run_id AND r.card_id = m.card_id
    WHERE m.group_id = ? AND m.revision = ? ORDER BY m.rowid LIMIT ?`)
    .all(group.id, group.revision, TEAM_HISTORY_LIMIT) as Array<TeamCoordinationMessage & { ended: number; fetchedAt: string | null }>;
  const messages: TeamCoordinationMessage[] = rowsWithFetch.map(({ fetchedAt, ended, ...message }) =>
    message.kind === 'answer' ? { ...message, fetchedAt } : ended ? { ...message, askingRunEnded: true } : message);
  let stale = cards.length < 2 || cards.some((card) => card.changed);
  // An older backup may predate a sensitivity check. Permit review and removal, never send it to a run.
  const projectText = (text: string, limit: number) => {
    try { return checkedCoordinationText(text, limit); }
    catch { stale = true; return '[Inhalt ausgeblendet]'; }
  };
  if (hideLostExchange(store.db, group.id, group.revision, messages)) stale = true;
  const agreement = projectText(group.agreement, TEAM_AGREEMENT_LIMIT);
  for (const message of messages) message.text = projectText(message.text, TEAM_MESSAGE_LIMIT);
  const check = readManagerCheck(store.db, group.id, group.revision, cards.map((card) => card.id));
  return { id: group.id, revision: group.revision, agreement, updatedAt: group.updatedAt, stale, cards, messages,
    ...(check ? { check } : {}) };
}

function openQuestions(messages: TeamCoordinationMessage[]) {
  const answered = new Set(messages.map((message) => message.replyTo));
  return messages.filter((message) => message.kind === 'question' && !answered.has(message.id));
}

/** Recheck the approved version immediately before spawning. A new run can still answer open questions. */
export function recordTeamCoordinationLaunch(store: StudioStore, cardId: string, sessionId: string,
  group: TeamCoordinationRef | null, readOnly = false): void {
  store.db.transaction(() => {
    const current = coordinationForCard(store, cardId);
    if (current?.stale || current?.id !== group?.id || current?.revision !== group?.revision)
      throw new Error('Die Team-Absprache hat sich geändert. Bitte vor dem Start erneut prüfen.');
    if (!current) return;
    if (!readOnly && conflictBlocks(store.db, cardId)) throw Error('Klärt zuerst die gemeinsame Entscheidung für diese Karten.');
    const running = store.db.prepare(`SELECT 1 FROM sessions s JOIN cards c ON c.id = s.card_id AND c.project_id = s.project_id
      WHERE s.id = ? AND s.card_id = ? AND s.state = 'running' AND s.ended_at IS NULL`).get(sessionId, cardId);
    if (!running) throw new Error('Der Kartenlauf für die Team-Absprache ist nicht aktiv.');
    store.db.prepare('INSERT INTO team_coordination_launches (session_id, group_id, revision) VALUES (?, ?, ?)')
      .run(sessionId, current.id, current.revision);
    if (!readOnly) bindManagerRun(store.db, current, 'local', sessionId, cardId);
  }).immediate();
}

/** Omitting the session checks the current plan. Explicit null means there is no launch evidence. */
export function teamCoordinationBlocker(store: StudioStore, cardId: string, sessionId?: string | null, sourceHead?: string): string | null {
  return store.db.transaction(() => {
    const group = coordinationForCard(store, cardId);
    if (group?.stale) return 'Die Team-Absprache ist veraltet. Bitte die beteiligten Karten erneut prüfen.';
    if (sessionId !== undefined) {
      const launch = sessionId === null ? undefined : store.db.prepare(`SELECT s.card_id, l.group_id, l.revision
        FROM team_coordination_launches l JOIN sessions s ON s.id = l.session_id WHERE l.session_id = ?`)
        .get(sessionId) as { card_id: string; group_id: string; revision: number } | undefined;
      if (group && (!launch || launch.card_id !== cardId)) return 'Für diesen Lauf fehlt der Nachweis der Team-Absprache.';
      if (launch && !group) return 'Die Team-Absprache dieses Laufs wurde getrennt. Bitte das Ergebnis prüfen.';
      if (launch && group && (launch.group_id !== group.id || launch.revision !== group.revision))
        return 'Die Team-Absprache hat sich seit dem Start dieses Laufs geändert. Bitte das Ergebnis prüfen.';
    }
    if (!group) return null;
    if (conflictBlocks(store.db, cardId)) return 'Klärt zuerst die gemeinsame Entscheidung für diese Karten.';
    if (openQuestions(group.messages).length) return 'In der Team-Absprache sind noch Fragen offen.';
    if (sessionId) {
      const asked = questionsFromRun(group, sessionId, cardId);
      if (group.messages.some((m) => m.replyTo && asked.has(m.replyTo) && !m.fetchedAt))
        return 'Es ist nicht belegt, dass der fragende Lauf die Antwort im Team-Memory abgerufen hat. Prüfe das Ergebnis vor der Freigabe.';
    }
    // A prerequisite must be able to finish before its consumer starts. Gate final integration only.
    if (sourceHead !== undefined && group.check) {
      const result = managerGroupResult(store.db, group);
      if (result.state !== 'passed') return result.detail;
      const run = result.runs.find((r) => r.cardId === cardId);
      if (!run?.runId || !store.db.prepare(`SELECT 1 FROM team_manager_runs b
        JOIN session_run_git_result g ON g.session_id = b.run_id
        WHERE b.run_id = ? AND b.origin = 'local' AND g.git_head = ? AND g.git_dirty = 0 AND g.preexisting_changes = 0`)
        .get(run.runId, sourceHead)) return 'Die Feldprüfung belegt nicht diesen Git-Stand. Prüft die Integration manuell.';
    }
    return null;
  })();
}

export function teamCoordination(store: StudioStore, input: TeamCoordinationTarget & Auth): TeamCoordinationSnapshot {
  const scope = target(input);
  const actor = requireTeamProjectCapability(store.db, input.credential, scope.projectId, 'read');
  if (actor.workspaceId !== scope.workspaceId ||
    !store.db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ?').get(scope.cardId, scope.projectId))
    throw new Error(DENIED);
  const canManage = (actor.role === 'owner' || actor.role === 'admin')
    && teamMemberHasProjectCapability(store.db, actor.id, scope.projectId, 'accept_plan');
  const group = coordinationForCard(store, scope.cardId);
  const locked = busyCards(store.db, new Set(group?.cards.map((card) => card.id) ?? [scope.cardId]));
  // The agreement is planning. Its file check names project files.
  if (group && !teamMemberHasProjectCapability(store.db, actor.id, scope.projectId, 'read_code')) delete group.check;
  return { ...scope, canManage, locked, group };
}

export function busyCards(db: Database.Database, ids: Set<string>): boolean {
  const busy = db.prepare(`SELECT 1 FROM ${occupiedSessions} WHERE card_id = @id
    UNION ALL SELECT 1 FROM team_member_runs WHERE card_id = @id AND
      (state IN ('running','dispatching') OR (state = 'reserved' AND expires_at > @now))
    UNION ALL SELECT 1 FROM team_agent_launches WHERE card_id = @id AND state IN ('pending','dispatching') LIMIT 1`);
  const scope = { now: new Date().toISOString(), ...pendingExits(db) };
  for (const id of ids) if (busy.get({ ...scope, id })) return true;
  return false;
}

/** Older desktops only send the group revision. Validate the entire selection if a newer editor pins the preview. */
export function validCoordinationExpectations(input: TeamCoordinationSave): boolean {
  const { cardIds, expectedCards, expectedMessages } = input;
  if (input.check !== undefined && (input.remove || !expectedCards || expectedMessages === undefined ||
    (input.check !== null && (cardIds.length !== 2 || !validManagerCheck(input.check, cardIds))))) return false;
  if (expectedMessages !== undefined && (!Number.isSafeInteger(expectedMessages)
    || expectedMessages < 0 || expectedMessages > TEAM_HISTORY_LIMIT)) return false;
  if (expectedCards === undefined) return true;
  return Boolean(!input.remove && expectedCards && typeof expectedCards === 'object' && !Array.isArray(expectedCards)
    && Object.keys(expectedCards).length === cardIds.length && cardIds.every((id) =>
      Object.hasOwn(expectedCards, id) && Number.isSafeInteger(expectedCards[id]) && expectedCards[id]! >= 0));
}

export function saveTeamCoordination(store: StudioStore, input: TeamCoordinationSave & Auth): TeamCoordinationSnapshot {
  if (input.order !== undefined) throw new Error(INVALID);
  const scope = target(input);
  const { cardIds, groupId, expectedRevision, remove = false } = input;
  if (typeof remove !== 'boolean' || !Array.isArray(cardIds) || cardIds.length > TEAM_CARD_LIMIT ||
    !Array.from(cardIds).every(uuid) || new Set(cardIds).size !== cardIds.length || !validCoordinationExpectations(input) ||
    !Number.isSafeInteger(expectedRevision) || (groupId === null ? expectedRevision !== 0 : !uuid(groupId) || expectedRevision < 1) ||
    (remove ? !groupId || cardIds.length !== 0 || input.agreement !== '' : cardIds.length < 2 || !cardIds.includes(scope.cardId)))
    throw new Error(INVALID);
  const agreement = remove ? '' : checkedCoordinationText(input.agreement, TEAM_AGREEMENT_LIMIT);
  const db = store.db;
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, input.credential, scope.projectId, 'accept_plan');
    const before = teamCoordination(store, input);
    if (!before.canManage) throw new Error(DENIED);
    // Nobody replaces or removes a check they cannot see. Leaving it out keeps the saved one.
    if ((input.check !== undefined || (remove && coordinationForCard(store, scope.cardId)?.check)) &&
      !teamMemberHasProjectCapability(db, actor.id, scope.projectId, 'read_code')) throw new Error(CHANGED);
    if ((before.group?.id ?? null) !== groupId || (before.group?.revision ?? 0) !== expectedRevision) throw new Error(CHANGED);
    if (input.expectedMessages !== undefined && (before.group?.messages.length ?? 0) !== input.expectedMessages)
      throw new Error(CHANGED);
    if (before.locked || busyCards(db, new Set(cardIds))) throw new Error(LOCKED);
    assertCommonBase(db, cardIds);
    if (remove) {
      db.prepare('DELETE FROM team_coordination_groups WHERE id = ?').run(groupId);
      return { ...before, group: null };
    }
    const lookup = db.prepare(`SELECT c.title, c.description, c.planning_area, c.next_step, c.content_revision, link.group_id,
      c.completed_at, col.name AS column_name FROM cards c JOIN columns col ON col.id = c.column_id
      LEFT JOIN team_coordination_cards link ON link.card_id = c.id
      WHERE c.project_id = ? AND c.id = ? AND c.archived_at IS NULL`);
    const hashes = cardIds.map((id) => {
      const card = lookup.get(scope.projectId, id) as (Planning & { group_id: string | null; content_revision: number;
        completed_at: string | null; column_name: string }) | undefined;
      if (!card || (card.group_id !== null && card.group_id !== groupId)
        || (input.expectedCards && !card.group_id && (card.completed_at || obviousTerminalColumnName(card.column_name)))
        || (input.expectedCards && input.expectedCards[id] !== card.content_revision)) throw new Error(CHANGED);
      return planHash(card);
    });
    const id = groupId ?? randomUUID();
    const check = input.check === undefined ? coordinationForCard(store, scope.cardId)?.check : input.check;
    if (check && (cardIds.length !== 2 || !validManagerCheck(check, cardIds))) throw new Error(CHANGED);
    db.prepare(`INSERT INTO team_coordination_groups (id, workspace_id, project_id, revision, agreement, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision,
      agreement = excluded.agreement, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(id, scope.workspaceId, scope.projectId, expectedRevision + 1, agreement, actor.id, new Date().toISOString());
    db.prepare('DELETE FROM team_coordination_cards WHERE group_id = ?').run(id);
    const link = db.prepare('INSERT INTO team_coordination_cards (card_id, group_id, position, plan_hash) VALUES (?, ?, ?, ?)');
    cardIds.forEach((cardId, position) => link.run(cardId, id, position, hashes[position]));
    db.prepare('DELETE FROM team_manager_checks WHERE group_id = ?').run(id);
    if (check) db.prepare('INSERT INTO team_manager_checks (group_id, revision, check_json) VALUES (?, ?, ?)')
      .run(id, expectedRevision + 1, JSON.stringify(check));
    return { ...before, group: teamCoordination(store, input).group };
  }).immediate();
}

/** Both callers bind the originating run before reaching this write, in the same transaction. */
function append(store: StudioStore, input: LocalPost, origin: 'member' | 'local', group: TeamCoordinationGroup | null): TeamCoordinationGroup {
  const { groupId, revision, runId, mutationId, kind, replyTo } = input;
  if (![groupId, runId, mutationId].every(uuid) || !Number.isSafeInteger(revision) || revision < 1 ||
    !['note', 'question', 'answer'].includes(kind) || (kind === 'answer' ? !uuid(replyTo) : replyTo !== undefined))
    throw new Error(INVALID);
  const text = checkedCoordinationText(input.text, TEAM_MESSAGE_LIMIT);
  if (!group || group.id !== groupId || group.revision !== revision || group.stale) throw new Error(CHANGED);
  const previous = store.db.prepare(`SELECT id, origin FROM team_coordination_messages WHERE group_id = ? AND mutation_id = ?`)
    .get(group.id, mutationId) as { id: string; origin: string } | undefined;
  if (previous) {
    const saved = group.messages.find((item) => item.id === previous.id);
    if (!saved || previous.origin !== origin || saved.cardId !== input.cardId || saved.runId !== runId ||
      saved.kind !== kind || saved.replyTo !== (replyTo ?? null) || saved.text !== text) throw new Error(CHANGED);
    return group;
  }
  const open = openQuestions(group.messages);
  if (kind === 'answer' && !open.some((question) => question.id === replyTo && question.cardId !== input.cardId))
    throw new Error(CHANGED);
  // Every open question keeps one seat for its answer, even as unrelated notes arrive.
  if (group.messages.length + open.length + (kind === 'question' ? 2 : kind === 'note' ? 1 : 0) > TEAM_HISTORY_LIMIT)
    throw new Error('Team coordination message limit reached.');
  const message: TeamCoordinationMessage = { id: randomUUID(), cardId: input.cardId, runId, kind, replyTo: replyTo ?? null,
    text, createdAt: new Date().toISOString(), ...(kind === 'answer' ? { fetchedAt: null } : {}) };
  pairExchange(store.db, group, message);
  store.db.prepare(`INSERT INTO team_coordination_messages
    (id, group_id, revision, mutation_id, card_id, run_id, origin, kind, reply_to, text, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(message.id, groupId, revision, mutationId, input.cardId, runId,
    origin, kind, message.replyTo, text, message.createdAt);
  return { ...group, messages: [...group.messages, message] };
}

function questionsFromRun(group: TeamCoordinationGroup, runId: string, cardId: string): Set<string> {
  return new Set(group.messages.filter((m) => m.kind === 'question' && m.runId === runId && m.cardId === cardId)
    .map((m) => m.id));
}

/** A refresh by a teammate or the human viewer is never evidence that the asking run fetched a reply. */
function recordAnswerFetch(db: Database.Database, group: TeamCoordinationGroup, runId: string, cardId: string) {
  const questions = questionsFromRun(group, runId, cardId);
  if (!questions.size) return;
  for (const answer of group.messages) {
    if (answer.kind !== 'answer' || answer.fetchedAt || !answer.replyTo || !questions.has(answer.replyTo)) continue;
    answer.fetchedAt = new Date().toISOString();
    db.prepare('INSERT INTO team_coordination_fetches (answer_id, fetched_at) VALUES (?, ?)').run(answer.id, answer.fetchedAt);
  }
}

function memberSnapshot(store: StudioStore, input: TeamRunCoordinationTarget & Auth): TeamCoordinationSnapshot & { group: TeamCoordinationGroup } {
  const scope = target(input);
  if (![input.deviceId, input.runId, input.groupId].every(uuid) || !Number.isSafeInteger(input.revision) || input.revision < 1)
    throw new Error(INVALID);
  const actor = requireTeamProjectCapability(store.db, input.credential, scope.projectId, 'start_agent');
  if (actor.workspaceId !== scope.workspaceId || !store.db.prepare(`SELECT 1 FROM team_member_runs
    WHERE id = ? AND workspace_id = ? AND project_id = ? AND card_id = ? AND actor_id = ? AND device_id = ?
    AND state IN ('dispatching','running') AND stop_requested_at IS NULL`)
    .get(input.runId, scope.workspaceId, scope.projectId, scope.cardId, actor.id, input.deviceId)) throw new Error(DENIED);
  if (hasSupersededInput(store.db, input.runId)) throw new Error(CHANGED);
  checkTeamFollowStart(store, input.runId, new Date());
  const snapshot = teamCoordination(store, input);
  if (!snapshot.group || snapshot.group.id !== input.groupId || snapshot.group.revision !== input.revision || snapshot.group.stale)
    throw new Error(CHANGED);
  return { ...snapshot, group: snapshot.group };
}

export function readTeamRunCoordination(store: StudioStore, input: TeamRunCoordinationTarget & Auth): TeamCoordinationSnapshot {
  return store.db.transaction(() => {
    const snapshot = memberSnapshot(store, input);
    recordAnswerFetch(store.db, snapshot.group, input.runId, input.cardId);
    return snapshot;
  }).immediate();
}

export function postTeamCoordination(store: StudioStore, input: TeamCoordinationPost & Auth): TeamCoordinationSnapshot {
  return store.db.transaction(() => {
    const before = memberSnapshot(store, input);
    return { ...before, group: append(store, input, 'member', before.group) };
  }).immediate();
}

type LocalTarget = Omit<TeamRunCoordinationTarget, 'deviceId' | 'workspaceId'> & { workspaceId?: string };

function localGroup(store: StudioStore, input: LocalTarget): TeamCoordinationGroup {
  if (!store.db.prepare(`SELECT 1 FROM sessions s JOIN team_projects p ON p.project_id = s.project_id
    JOIN team_coordination_launches l ON l.session_id = s.id
    WHERE s.id = ? AND s.project_id = ? AND s.card_id = ? AND (? IS NULL OR p.workspace_id = ?)
    AND l.group_id = ? AND l.revision = ? AND s.state = 'running' AND s.ended_at IS NULL`)
    .get(input.runId, input.projectId, input.cardId, input.workspaceId ?? null, input.workspaceId ?? null,
      input.groupId, input.revision)) throw new Error(DENIED);
  const group = coordinationForCard(store, input.cardId);
  if (!group || group.id !== input.groupId || group.revision !== input.revision || group.stale) throw new Error(CHANGED);
  return group;
}

/** Both local operations are private to the host bridge. They have no renderer IPC or member HTTP route. */
export function readLocalCoordination(store: StudioStore, input: LocalTarget): TeamCoordinationGroup {
  return store.db.transaction(() => {
    const group = localGroup(store, input);
    recordAnswerFetch(store.db, group, input.runId, input.cardId);
    return group;
  }).immediate();
}

export function postLocalCoordination(store: StudioStore, input: LocalPost): TeamCoordinationGroup {
  target(input);
  if (!uuid(input.runId)) throw new Error(INVALID);
  return store.db.transaction(() => append(store, input, 'local', localGroup(store, input))).immediate();
}
