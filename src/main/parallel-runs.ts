import { basisReviewCutoff, basisSessionBlocker } from './worktree-basis-receipts';
import { cardSessionOccupied, occupiedSessions, pendingExits } from './local-session-occupancy';
import type Database from 'better-sqlite3';
import { MAX_PROJECT_CAPACITY, type CardRunGate, type ReserveCardSessionInput, type RunDependency } from '../shared/parallel-runs';
import type { Session } from '../shared/types';
import type { StudioStore } from './store';
import { isCardReference, REFERENCE_LOCKED } from './card-reference-lock';
import { needsMissing } from '../shared/creations';
import { waitedNeeds } from './card-needs';
import { projectPauseRequested } from './project-pause';
import { planInputBlocker } from './workflow-manual-review';
import { checkPlanCardInputs } from './workflow-plan-inputs';
import { teamCoordinationBlocker } from './team-coordination';
import { knownLeftovers } from './leftover-processes';
import { studioWait } from './roblox-studio';
import { correctionRuns } from './manager-action-store';
import { deviceFullMessage, deviceRunCount, deviceRunLimit, heldReviews, heldStarts } from './device-runs';
import { pendingReview, PENDING_REVIEW_TEXT } from './pending-reviews';
import { pendingBoardReviews, pendingReview as pendingSignature } from './board-reviews';
import { producerWorkflows, workflowPrerequisites } from './team-workflow-progress';
import { handFinish, installCardReleases } from './card-releases';
import { sparseProject } from './worktree-extras';

const DEFAULT_CAPACITY = 4;

export function installParallelRuns(db: Database.Database): void {
  const cardColumns = db.pragma('table_info(cards)') as Array<{ name: string }>;
  if (!cardColumns.some((column) => column.name === 'content_revision')) {
    db.exec('ALTER TABLE cards ADD COLUMN content_revision INTEGER NOT NULL DEFAULT 0');
  }
  const qaColumns = db.pragma('table_info(card_qa_reports)') as Array<{ name: string }>;
  if (!qaColumns.some((column) => column.name === 'content_revision')) {
    db.exec('ALTER TABLE card_qa_reports ADD COLUMN content_revision INTEGER');
  }
  // Recreate the trigger for existing databases so host-side planning edits invalidate stale team commands too.
  db.exec('DROP TRIGGER IF EXISTS card_content_revision_update');
  db.exec(`CREATE TRIGGER card_content_revision_update AFTER UPDATE OF title, description, priority, labels_json, wireframe_required, planning_area, next_step ON cards
    WHEN OLD.title <> NEW.title OR OLD.description <> NEW.description OR OLD.priority <> NEW.priority
      OR OLD.labels_json <> NEW.labels_json OR OLD.wireframe_required <> NEW.wireframe_required
      OR OLD.planning_area IS NOT NEW.planning_area OR OLD.next_step IS NOT NEW.next_step
    BEGIN UPDATE cards SET content_revision = OLD.content_revision + 1 WHERE id = NEW.id; END;
  CREATE TRIGGER IF NOT EXISTS card_criterion_revision_insert AFTER INSERT ON card_acceptance_criteria
    BEGIN UPDATE cards SET content_revision = content_revision + 1 WHERE id = NEW.card_id; END;
  CREATE TRIGGER IF NOT EXISTS card_criterion_revision_update AFTER UPDATE OF text, position ON card_acceptance_criteria
    WHEN OLD.text <> NEW.text OR OLD.position <> NEW.position
    BEGIN UPDATE cards SET content_revision = content_revision + 1 WHERE id = NEW.card_id; END;
  CREATE TRIGGER IF NOT EXISTS card_criterion_revision_delete AFTER DELETE ON card_acceptance_criteria
    BEGIN UPDATE cards SET content_revision = content_revision + 1 WHERE id = OLD.card_id; END;`);
  const capacityTable = `CREATE TABLE IF NOT EXISTS project_run_capacity (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    max_running INTEGER NOT NULL CHECK (max_running BETWEEN 1 AND ${MAX_PROJECT_CAPACITY})
  )`;
  db.transaction(() => {
    const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='project_run_capacity'").pluck().get();
    if (typeof sql === 'string' && /BETWEEN 1 AND 4\b/i.test(sql)) {
      db.exec('ALTER TABLE project_run_capacity RENAME TO project_run_capacity_old');
      db.exec(capacityTable);
      db.exec('INSERT INTO project_run_capacity SELECT project_id, max_running FROM project_run_capacity_old; DROP TABLE project_run_capacity_old');
    } else db.exec(capacityTable);
  }).immediate();
  db.exec(`CREATE TABLE IF NOT EXISTS card_dependency_approvals (
    child_card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    prerequisite_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    qa_report_id TEXT NOT NULL REFERENCES card_qa_reports(id) ON DELETE CASCADE,
    note TEXT NOT NULL,
    approved_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS card_run_dependencies (
    child_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    prerequisite_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (child_card_id, prerequisite_card_id),
    CHECK (child_card_id <> prerequisite_card_id)
  );
  CREATE TABLE IF NOT EXISTS card_dependency_approvals_v2 (
    child_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    prerequisite_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    qa_report_id TEXT NOT NULL REFERENCES card_qa_reports(id) ON DELETE CASCADE,
    note TEXT NOT NULL,
    approved_at TEXT NOT NULL,
    PRIMARY KEY (child_card_id, prerequisite_card_id)
  );
  CREATE TABLE IF NOT EXISTS session_card_revisions (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    content_revision INTEGER NOT NULL
  );`);
  installCardReleases(db);
}

/** Call only after legacy running rows were marked interrupted during startup. */
export function installActiveCardIndex(db: Database.Database): void {
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS one_running_session_per_card ON sessions(card_id) WHERE state = 'running'");
}

export function projectRunCapacity(store: StudioStore, projectId: string): number {
  store.project(projectId);
  const row = store.db.prepare('SELECT max_running FROM project_run_capacity WHERE project_id = ?').get(projectId) as { max_running: number } | undefined;
  return row?.max_running ?? DEFAULT_CAPACITY;
}

export function setProjectRunCapacity(store: StudioStore, input: { projectId: string; capacity: number }): number {
  if (!input || !Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > MAX_PROJECT_CAPACITY) throw new Error(`Kapazität muss zwischen 1 und ${MAX_PROJECT_CAPACITY} liegen.`);
  store.project(input.projectId);
  store.db.prepare('INSERT INTO project_run_capacity (project_id, max_running) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET max_running = excluded.max_running').run(input.projectId, input.capacity);
  return input.capacity;
}

// A plan can pause between the agent's message and a later personal decision.
const manualStepAhead = `EXISTS (SELECT 1 FROM json_each(flow.steps_json) step
  WHERE step.key >= flow.current_step AND json_extract(step.value, '$.agentId') IS NULL)`;

function verifiedWorkflowResult(store: StudioStore, prerequisiteCardId: string, contentRevision: number, latestSessionId: string | null): boolean {
  if (!latestSessionId) return false;
  // Corrections belong to the work that was reviewed, as long as they ended well.
  const reviewed = store.db.prepare(`SELECT correction.earlier FROM (${correctionRuns}) correction JOIN sessions session ON session.id = correction.run
    JOIN session_card_revisions revision ON revision.session_id = session.id
    WHERE correction.card_id = ? AND correction.run = ? AND session.state = 'exited' AND session.exit_code = 0 AND revision.content_revision = ?`)
    .pluck().get(prerequisiteCardId, latestSessionId, contentRevision) as string | null | undefined;
  if (reviewed) return verifiedWorkflowResult(store, prerequisiteCardId, contentRevision, reviewed);
  return Boolean(store.db.prepare(`SELECT 1 FROM workflow_progress progress
    JOIN workflows flow ON flow.id = progress.workflow_id
    JOIN sessions session ON session.id = progress.session_id AND session.card_id = progress.card_id
    JOIN session_card_revisions revision ON revision.session_id = session.id AND revision.card_id = session.card_id
    WHERE progress.card_id = ? AND progress.session_id = ? AND progress.state = 'complete'
      AND session.state = 'exited' AND session.exit_code = 0
      AND revision.content_revision = ? AND flow.state IN ('paused', 'running', 'done', 'cancelled')
      -- Ending an unfinished plan releases the card, but does not approve the agent's partial result.
      AND (flow.state <> 'cancelled' OR NOT EXISTS (SELECT 1 FROM workflow_plan_members m
        WHERE m.workflow_id = flow.id AND m.card_id = progress.card_id AND ${manualStepAhead}))
    LIMIT 1`).get(prerequisiteCardId, latestSessionId, contentRevision));
}

export interface RunDependencyRow {
  child_card_id: string; prerequisite_id: string; title: string; content_revision: number;
  project_id: string; source: RunDependency['source']; created_at: string;
}

/** One canonical direction and precedence for the local runner and a full page of team cards. */
export function runDependencyRows(store: StudioStore, cardIds: readonly string[], includePlanLinks = false): RunDependencyRow[] {
  return store.db.prepare(`WITH targets AS (SELECT value FROM json_each(?))
    SELECT split.child_card_id, split.depends_on_card_id AS prerequisite_id, prerequisite.title,
      prerequisite.content_revision, prerequisite.project_id, 'split' AS source, split.created_at
    FROM card_splits split JOIN cards prerequisite ON prerequisite.id = split.depends_on_card_id
    WHERE split.child_card_id IN targets AND split.depends_on_card_id IS NOT NULL
    UNION ALL
    SELECT relation.child_card_id, relation.prerequisite_card_id AS prerequisite_id, prerequisite.title,
      prerequisite.content_revision, prerequisite.project_id, 'manual' AS source, relation.created_at
    FROM card_run_dependencies relation JOIN cards prerequisite ON prerequisite.id = relation.prerequisite_card_id
    WHERE relation.child_card_id IN targets AND (? OR NOT EXISTS (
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
        AND manual.prerequisite_card_id = relation.prerequisite_card_id)
    ORDER BY source DESC, title, prerequisite_id`).all(JSON.stringify(cardIds), Number(includePlanLinks)) as RunDependencyRow[];
}

export function cardRunDependencies(store: StudioStore, cardId: string, rows = runDependencyRows(store, [cardId])) {
  const card = store.card(cardId);
  const coordination = new Map<string, string>();
  if (!rows.length) return { items: [] as RunDependency[], coordination };
  // An ordinary board edge can point at a plan card without being part of its plan.
  // Check only this predecessor, even before its first session. Team handoffs have their own gate.
  const read = store.db.prepare(`SELECT s.id, s.state, s.ended_at AS endedAt,
    CASE WHEN EXISTS (SELECT 1 FROM team_projects WHERE project_id=c.project_id) THEN NULL
      WHEN EXISTS (SELECT 1 FROM workflow_plan_members m JOIN workflows flow ON flow.id=m.workflow_id
        WHERE m.card_id=c.id AND flow.project_id=c.project_id AND flow.state NOT IN ('done','cancelled')
          AND ${manualStepAhead}) THEN 'manual'
      WHEN EXISTS (SELECT 1 FROM board_reviews WHERE card_id=c.id AND required=1) THEN 'required'
    END AS review
    FROM cards c LEFT JOIN sessions s ON s.rowid=(SELECT rowid FROM sessions
      WHERE card_id=c.id ORDER BY started_at DESC, rowid DESC LIMIT 1)
    WHERE c.id=?`);
  const waiting = new Set(producerWorkflows(store.db, rows.map(row => row.prerequisite_id))
    .filter(row => !row.confirmation).map(row => row.parent));
  const items = rows.map((row): RunDependency => {
    if (row.child_card_id !== card.id || row.project_id !== card.projectId) throw new Error('Vorgänger gehört nicht zum Projekt der Karte.');
    const active = cardSessionOccupied(store.db, row.prerequisite_id);
    const source = read.get(row.prerequisite_id) as { review: 'manual' | 'required' | null } &
      (Pick<Session, 'id' | 'state' | 'endedAt'> | { id: null });
    const latest = source.id === null ? undefined : source;
    // Both a completed workflow and an older manual QA approval can release a dependent card.
    // A prior basis invalidates both automatic workflow evidence and manual QA for that session.
    const pending = pendingReview(store.db, row.prerequisite_id);
    const reason = pending ? PENDING_REVIEW_TEXT[pending] : active ? null
      : waiting.has(row.prerequisite_id) ? 'Der vorherige Team-Ablauf ist noch nicht bestätigt.'
      : source.review === 'manual' ? 'Ein manueller Schritt im Ablauf ist noch offen.'
      : source.review === 'required' && pendingBoardReviews(store.db, card.projectId, row.prerequisite_id) ? pendingSignature
      : (latest && basisSessionBlocker(store, latest.id)) ?? teamCoordinationBlocker(store, row.prerequisite_id, latest?.id);
    if (reason) coordination.set(row.prerequisite_id, reason);
    const after = basisReviewCutoff(store, row.prerequisite_id, latest?.endedAt);
    const reports = store.db.prepare(`SELECT id, ended_at FROM card_qa_reports
      WHERE card_id = ? AND status = 'passed' AND content_revision = ? AND started_at > ?
      ORDER BY ended_at DESC, id DESC LIMIT 10`).all(row.prerequisite_id, row.content_revision, after) as Array<{ id: string; ended_at: string }>;
    const eligible = !reason && latest && latest.state !== 'running' && latest.endedAt ? reports : [];
    const approval = (store.db.prepare(`SELECT approval.qa_report_id, approval.note FROM card_dependency_approvals_v2 approval
      WHERE approval.child_card_id = ? AND approval.prerequisite_card_id = ? AND approval.approved_at >= ?`)
      .get(cardId, row.prerequisite_id, row.created_at)
      || (row.source === 'split' ? store.db.prepare(`SELECT approval.qa_report_id, approval.note FROM card_dependency_approvals approval
      WHERE approval.child_card_id = ? AND approval.prerequisite_card_id = ?`).get(cardId, row.prerequisite_id)
      : undefined)) as { qa_report_id: string; note: string } | undefined;
    const approvedReport = approval && latest?.endedAt && store.db.prepare(`SELECT 1 FROM card_qa_reports
      WHERE id = ? AND card_id = ? AND status = 'passed' AND content_revision = ? AND started_at > ?`)
      .get(approval.qa_report_id, row.prerequisite_id, row.content_revision, after);
    const hand = active || reason ? undefined : handFinish(store, row);
    const status: RunDependency['status'] = active || reason ? 'blocked' : verifiedWorkflowResult(store, row.prerequisite_id, row.content_revision, latest?.id ?? null)
      ? 'workflow' : approvedReport ? 'approved' : hand?.releasedAt ? 'released' : 'blocked';
    return { prerequisiteCardId: row.prerequisite_id, prerequisiteTitle: row.title, source: row.source, status,
      approvalNote: status === 'approved' ? approval!.note : null,
      reports: eligible.map((report) => ({ id: report.id, endedAt: report.ended_at })), ...(hand && { hand }) };
  });
  return { items, coordination };
}

/** A plan edge waits for the entire prerequisite route, including manual steps and reviews.
 * A previous session on the same board card is not evidence that this particular route is done. */
export function pendingWorkflowEdges(db: Database.Database, cardIds: readonly string[]) {
  return db.prepare(`SELECT member.card_id AS child, source.card_id AS prerequisite, parent.name
    FROM workflow_plan_members member JOIN workflows child ON child.id = member.workflow_id
    JOIN json_each(member.after_json) link
    LEFT JOIN workflows parent ON parent.id = link.value AND parent.project_id = child.project_id
    LEFT JOIN workflow_plan_members source ON source.workflow_id = parent.id AND source.run_id = member.run_id
    WHERE member.card_id IN (SELECT value FROM json_each(?)) AND child.state NOT IN ('done','cancelled')
      AND (source.card_id IS NULL OR parent.state <> 'done' OR parent.current_step < json_array_length(parent.steps_json))`)
    .all(JSON.stringify(cardIds)) as Array<{ child: string; prerequisite: string | null; name: string | null }>;
}

export function pendingWorkflowTasks(db: Database.Database, cardId: string): string[] {
  return pendingWorkflowEdges(db, [cardId]).map(row => row.name ?? 'Missing workflow');
}

function dependencyIds(store: StudioStore, cardId: string): string[] {
  const rows = store.db.prepare(`SELECT depends_on_card_id AS id FROM card_splits WHERE child_card_id = ? AND depends_on_card_id IS NOT NULL
    UNION SELECT prerequisite_card_id AS id FROM card_run_dependencies WHERE child_card_id = ?
    UNION SELECT prerequisite_card_id AS id FROM whiteboard_edge_dependencies WHERE child_card_id = ?
    UNION SELECT parent.card_id AS id FROM workflow_plan_members child JOIN json_each(child.after_json) link
      JOIN workflow_plan_members parent ON parent.workflow_id = link.value
      JOIN workflows source ON child.workflow_id = source.id AND source.state NOT IN ('done','cancelled')
      WHERE child.card_id = ?`).all(cardId, cardId, cardId, cardId) as Array<{ id: string }>;
  return rows.map((row) => row.id);
}

/** Use the same graph and run limits before preview and again inside confirmation. */
export function validateCardRunDependencyAddition(store: StudioStore, childCardId: string, prerequisiteCardId: string, stagedCount = 0): void {
  const child = store.card(childCardId);
  const prerequisite = store.card(prerequisiteCardId);
  if (child.projectId !== prerequisite.projectId || child.archivedAt || prerequisite.archivedAt)
    throw new Error('Both dependency cards must be active in the same project.');
  if (childCardId === prerequisiteCardId) throw new Error('A card cannot depend on itself.');
  if (cardSessionOccupied(store.db, child.id))
    throw new Error('Dependencies of a running card cannot change.');
  const existing = dependencyIds(store, childCardId);
  if (existing.includes(prerequisiteCardId)) throw new Error('This prerequisite already exists.');
  if (existing.length + stagedCount >= 8) throw new Error('A card can have at most eight prerequisites.');
  const seen = new Set<string>();
  const stack = [prerequisiteCardId];
  while (stack.length) {
    const current = stack.pop()!;
    if (current === childCardId) throw new Error('This dependency would create a cycle.');
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...dependencyIds(store, current));
  }
}

/** `studio`: the start would work in Roblox Studio, which only one run can do at a time. */
export function cardRunGate(store: StudioStore, cardId: string, proposedWorktreePath?: string | null, studio = false): CardRunGate {
  const card = store.card(cardId);
  const running = store.db.prepare(`SELECT session.id AS session_id, session.card_id, card.title, session.worktree_path, session.state
    FROM ${occupiedSessions} session JOIN cards card ON card.id = session.card_id
    WHERE session.project_id = @projectId ORDER BY session.started_at, session.id`)
    .all({ projectId: card.projectId, ...pendingExits(store.db) }) as Array<{
    session_id: string; card_id: string; title: string; worktree_path: string | null; state: string;
  }>;
  const capacity = projectRunCapacity(store, card.projectId);
  const { items: depends, coordination } = cardRunDependencies(store, cardId);
  const blockers: string[] = isCardReference(store.db, cardId) ? [REFERENCE_LOCKED] : [];
  for (const edge of workflowPrerequisites(store.db, [cardId])) {
    const dependency = depends.find(item => item.prerequisiteCardId === edge.parent);
    // The confirmation of the workflow decides here. A release for the finished card is about another link.
    if (dependency?.hand) {
      delete dependency.hand;
      if (dependency.status === 'released') dependency.status = 'blocked';
    }
    if (!edge.confirmation || !dependency) {
      if (dependency) dependency.status = 'blocked';
      blockers.push('Der vorherige Team-Ablauf ist noch nicht bestätigt.');
    } else if (edge.manual && dependency.source === 'manual' && !coordination.has(edge.parent)
      && !store.db.prepare("SELECT 1 FROM team_agent_launches WHERE card_id=? AND state IN ('pending','dispatching')").get(edge.parent)) {
      dependency.status = 'workflow';
    }
  }
  for (const task of pendingWorkflowTasks(store.db, cardId)) blockers.push('Workflow wartet auf ' + task + '.');
  const routes = store.db.prepare(`SELECT w.id FROM workflow_plan_members m JOIN workflows w ON m.workflow_id=w.id
    WHERE m.card_id=? AND w.state NOT IN ('done','cancelled') AND json_array_length(m.after_json)>0`).pluck().all(cardId) as string[];
  for (const id of routes) {
    const reason = planInputBlocker(store, store.workflow(id));
    if (reason) blockers.push(reason);
  }
  if (projectPauseRequested(store, card.projectId)) blockers.push('Projekt ist sicher angehalten. Erst das Projekt bewusst fortsetzen.');
  if (card.archivedAt) blockers.push('Archivierte Karte zuerst wiederherstellen.');
  const needed = waitedNeeds(store.db, [cardId]).get(cardId);
  if (needed) blockers.push(needsMissing(needed));
  const occupied = running.find((row) => row.card_id === cardId);
  if (occupied) blockers.push(occupied.state === 'stopped'
    ? 'Stopp angefordert. Warte, bis der Agent beendet ist.'
    : 'Auf dieser Karte läuft bereits ein Agent.');
  const leftover = knownLeftovers(store.db).find(item => item.cardId === cardId && item.own.length);
  if (leftover) blockers.push(`Ein Agentenprozess des früheren Laufs ist noch aktiv (PID ${leftover.own[0]!.pid}). Beende ihn zuerst unter „Läufe auf diesem Gerät“.`);
  const slots: string[] = [];
  // A start on the reviewed card itself ends the review, so that one takes no place from it.
  const others = [...heldReviews(store.db), ...heldStarts(store.db)].filter(item => item.projectId === card.projectId && item.cardId !== cardId);
  const runningCount = running.length + others.length;
  if (runningCount >= capacity) slots.push(`Projektkapazität erreicht: ${runningCount} von ${capacity} Plätzen belegt.`);
  const device = { limit: deviceRunLimit(store.db), running: deviceRunCount(store.db) - heldStarts(store.db).filter(item => item.cardId === cardId).length };
  if (device.limit !== null && device.running >= device.limit) slots.push(deviceFullMessage(device.running, device.limit));
  const studioReason = studio ? studioWait(store.db, card.projectId) : null;
  if (studioReason) slots.push(studioReason);
  blockers.push(...slots);
  if (proposedWorktreePath !== undefined && (running.some((row) => !row.worktree_path) || (running.length > 0 && !proposedWorktreePath))) blockers.push('Parallele Kartenläufe brauchen für jede laufende Karte einen eigenen Git-Worktree.');
  if (proposedWorktreePath && running.some((row) => row.worktree_path?.toLocaleLowerCase() === proposedWorktreePath.toLocaleLowerCase())) blockers.push('Ein anderer Agent benutzt denselben Worktree.');
  for (const item of depends) if (item.status === 'blocked') {
    const reason = coordination.get(item.prerequisiteCardId);
    if (isCardReference(store.db, item.prerequisiteCardId)) blockers.push(`Vorgänger „${item.prerequisiteTitle}“ ist eine Referenz und liefert kein Ergebnis. Entferne die Abhängigkeit oder mach daraus wieder eine Aufgabe.`);
    else if (item.hand) blockers.push(`Vorgänger „${item.prerequisiteTitle}“ ist erledigt. Gib die Karte unter „Wartet auf“ frei.`);
    else blockers.push(reason ? `Vorgänger „${item.prerequisiteTitle}“ – ${reason}`
      : `Vorgänger „${item.prerequisiteTitle}“ ist noch nicht fertig. Er braucht ein belegtes Ergebnis oder eine QA-Freigabe.`);
  }
  // The link of a plan alone names no dependency above.
  for (const id of dependencyIds(store, cardId)) {
    const pending = depends.some(item => item.prerequisiteCardId === id) ? null : pendingReview(store.db, id);
    if (pending) blockers.push(`Vorgänger „${store.card(id).title}“ – ${PENDING_REVIEW_TEXT[pending]}`);
  }
  const reviews = blockers.filter(text => Object.values(PENDING_REVIEW_TEXT).some(reason => text.endsWith(` – ${reason}`))).length;
  return { cardId, projectId: card.projectId, capacity, runningCount,
    running: running.map((row) => ({ cardId: row.card_id, title: row.title, sessionId: row.session_id, worktreePath: row.worktree_path })),
    dependency: depends[0] ?? null, dependencies: depends, blockers, canStart: blockers.length === 0,
    device, studio: studioReason, waitsForSlot: slots.length > 0 && blockers.length === slots.length,
    waitsForReview: reviews > 0 && blockers.length === slots.length + reviews };
}

/** After graph validation, timestamp a new edge strictly after any old approval or release of the same pair.
 * Both writes may occur in one millisecond. Never erase the historical approval on removal. */
export function insertManualRunDependency(store: StudioStore, child: string, prerequisite: string): void {
  const earlier = store.db.prepare(`SELECT approved_at FROM card_dependency_approvals_v2 WHERE child_card_id = @child AND prerequisite_card_id = @prerequisite
    UNION ALL SELECT released_at FROM card_dependency_releases WHERE child_card_id = @child AND prerequisite_card_id = @prerequisite`)
    .pluck().all({ child, prerequisite }) as string[];
  const created = new Date(Math.max(Date.now(), ...earlier.map(at => Date.parse(at) + 1)));
  store.db.prepare('INSERT INTO card_run_dependencies (child_card_id, prerequisite_card_id, created_at) VALUES (?, ?, ?)')
    .run(child, prerequisite, created.toISOString());
}

/** Additional dependencies complement the fixed predecessor from a card split. */
export function setCardRunDependencies(store: StudioStore, input: { cardId: string; prerequisiteCardIds: string[] }): CardRunGate {
  if (!input || !Array.isArray(input.prerequisiteCardIds) || input.prerequisiteCardIds.length > 8
    || input.prerequisiteCardIds.some((id) => typeof id !== 'string' || !id)) throw new Error('Bis zu acht Vorgänger auswählen.');
  const selected = [...new Set(input.prerequisiteCardIds)];
  if (selected.length !== input.prerequisiteCardIds.length) throw new Error('Doppelte Vorgänger sind nicht erlaubt.');
  return store.db.transaction(() => {
    const card = store.card(input.cardId);
    if (card.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    if (cardSessionOccupied(store.db, card.id)) {
      throw new Error('Abhängigkeiten einer laufenden Karte können nicht geändert werden.');
    }
    const split = store.db.prepare('SELECT depends_on_card_id AS id FROM card_splits WHERE child_card_id = ?').get(card.id) as { id: string | null } | undefined;
    const fixedId = split?.id ?? null;
    const whiteboardIds = (store.db.prepare('SELECT prerequisite_card_id AS id FROM whiteboard_edge_dependencies WHERE child_card_id = ?')
      .all(card.id) as Array<{ id: string }>).map((row) => row.id);
    if (selected.includes(card.id)) throw new Error('Eine Karte kann nicht von sich selbst abhängen.');
    if (selected.includes(fixedId ?? '')) throw new Error('Der Vorgänger aus der Teilkarte ist bereits fest zugeordnet.');
    if (selected.some((id) => whiteboardIds.includes(id))) throw new Error('Der bestätigte Whiteboard-Vorgänger ist bereits fest zugeordnet.');
    const routes = store.db.prepare(`SELECT parent.card_id FROM workflow_plan_members child JOIN json_each(child.after_json) link
      JOIN workflow_plan_members parent ON parent.workflow_id = link.value
      JOIN workflows source ON child.workflow_id = source.id AND source.state NOT IN ('done','cancelled')
      WHERE child.card_id = ?`).all(card.id) as { card_id: string }[];
    if (routes.some(row => selected.includes(row.card_id))) throw new Error('Der Vorgänger aus der Workflow-Vorlage ist bereits zugeordnet.');
    if (selected.length + Number(Boolean(fixedId)) + whiteboardIds.length + routes.length > 8) throw new Error('Eine Karte kann höchstens acht Vorgänger haben.');
    for (const id of selected) {
      const prerequisite = store.card(id);
      if (prerequisite.projectId !== card.projectId || prerequisite.archivedAt) throw new Error('Vorgänger muss eine aktive Karte desselben Projekts sein.');
    }
    const ancestors = (id: string): string[] => {
      if (id === card.id) return [...selected, ...whiteboardIds, ...(fixedId ? [fixedId] : [])];
      return dependencyIds(store, id);
    };
    for (const id of selected) {
      const seen = new Set<string>();
      const stack = [id];
      while (stack.length) {
        const current = stack.pop()!;
        if (current === card.id) throw new Error('Diese Abhängigkeit würde einen Zyklus erzeugen.');
        if (seen.has(current)) continue;
        seen.add(current);
        stack.push(...ancestors(current));
      }
    }
    // A card editor only owns the currently visible manual links, never a link held by a plan.
    const existing = store.db.prepare(`SELECT prerequisite_card_id AS id FROM card_run_dependencies d
      WHERE child_card_id = ? AND NOT EXISTS (SELECT 1 FROM workflow_active_links a
        WHERE a.child=d.child_card_id AND a.parent=d.prerequisite_card_id) ORDER BY id`).all(card.id) as Array<{ id: string }>;
    if (existing.map((row) => row.id).join('\0') === [...selected].sort().join('\0')) return cardRunGate(store, card.id);
    const required = store.db.prepare(`SELECT edge.value AS id FROM team_workflow_bindings b, json_each(b.after_json) edge
      WHERE b.card_id = ?`).all(card.id) as { id: string }[];
    if (existing.some(row => !selected.includes(row.id) && required.some(link => link.id === row.id)))
      throw new Error('Eine gemeinsame Workflow-Vorlage benötigt diese Verbindung.');
    // Keep creation times and valid QA approvals of untouched edges.
    const remove = store.db.prepare('DELETE FROM card_run_dependencies WHERE child_card_id = ? AND prerequisite_card_id = ?');
    for (const { id } of existing) if (!selected.includes(id)) remove.run(card.id, id);
    for (const id of selected) if (!existing.some(row => row.id === id)) insertManualRunDependency(store, card.id, id);
    store.db.prepare('UPDATE cards SET content_revision = content_revision + 1 WHERE id = ?').run(card.id);
    return cardRunGate(store, card.id);
  }).immediate();
}

export function approveCardDependency(store: StudioStore, input: { cardId: string; prerequisiteCardId?: string; qaReportId: string; note: string }): CardRunGate {
  if (!input || typeof input.note !== 'string' || input.note.trim().length < 10 || input.note.length > 1000 || /\0/.test(input.note)) {
    throw new Error('Freigabenotiz muss 10 bis 1000 Zeichen enthalten.');
  }
  if (typeof input.qaReportId !== 'string') throw new Error('QA-Bericht fehlt.');
  return store.db.transaction(() => {
    const card = store.card(input.cardId);
    if (card.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    const edges = runDependencyRows(store, [card.id]);
    const { items: all, coordination } = cardRunDependencies(store, card.id, edges);
    const before = input.prerequisiteCardId ? all.find((item) => item.prerequisiteCardId === input.prerequisiteCardId) : all.length === 1 ? all[0] : null;
    if (!before) throw new Error(all.length > 1 ? 'Vorgänger für die Freigabe auswählen.' : 'Diese Karte hat keinen Vorgänger.');
    const reason = coordination.get(before.prerequisiteCardId);
    if (reason) throw new Error(reason);
    if (before.status === 'workflow') throw new Error('Der Vorgänger hat bereits ein belegtes Workflow-Ergebnis.');
    if (!before.reports.some((report) => report.id === input.qaReportId)) throw new Error('Nur ein aktueller bestandener QA-Bericht des Vorgängers kann die Freigabe belegen.');
    if (cardSessionOccupied(store.db, before.prerequisiteCardId)) throw new Error('Der Vorgänger läuft noch.');
    const edge = edges.find(row => row.prerequisite_id === before.prerequisiteCardId)!;
    const approvedAt = new Date(Math.max(Date.now(), Date.parse(edge.created_at))).toISOString();
    store.db.prepare(`INSERT INTO card_dependency_approvals_v2 (child_card_id, prerequisite_card_id, qa_report_id, note, approved_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(child_card_id, prerequisite_card_id) DO UPDATE SET
      qa_report_id = excluded.qa_report_id, note = excluded.note, approved_at = excluded.approved_at`)
      .run(card.id, before.prerequisiteCardId, input.qaReportId, input.note.trim(), approvedAt);
    return cardRunGate(store, card.id);
  }).immediate();
}

/** Last-line reservation for all real CLI launch paths. No PTY is spawned on rejection. */
export function reserveCardSession(store: StudioStore, input: ReserveCardSessionInput): Session {
  return store.db.transaction(() => {
    const gate = cardRunGate(store, input.cardId, input.worktreePath ?? null, input.studio);
    if (!gate.canStart) throw new Error(gate.blockers[0]!);
    if (!input.worktreePath && sparseProject(store, store.project(gate.projectId).path))
      throw new Error('Für die gewählten Dateien ist eine eigene Arbeitskopie nötig. Starte die Karte in einem eigenen Ordner.');
    // Both direct card starts and resumes use this final reservation, including after a stopped round.
    checkPlanCardInputs(store, input.cardId, !!input.worktreePath, undefined, gate.dependencies.map(edge => edge.prerequisiteCardId));
    if (input.worktreePath) {
      const saved = store.cardWorktree(input.cardId);
      if (!saved || saved.path.toLocaleLowerCase() !== input.worktreePath.toLocaleLowerCase()) {
        throw new Error('Der Git-Worktree ist dieser Karte nicht zugeordnet.');
      }
    }
    const session = store.createSession(input);
    const revision = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').get(input.cardId) as { content_revision: number };
    store.db.prepare('INSERT INTO session_card_revisions (session_id, card_id, content_revision) VALUES (?, ?, ?)')
      .run(session.id, input.cardId, revision.content_revision);
    return session;
  }).immediate();
}
