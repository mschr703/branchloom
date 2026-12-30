import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { savedCardPlanningContext } from '../shared/card-planning-context';
import type { TeamAgentBase } from '../shared/team-agent-setup';
import type { TeamCoordinationGroup } from '../shared/team-coordination';
import { MANAGER_CODE_HIDDEN, type TeamManagerCheck, type TeamManagerGroupStatus, type TeamManagerProof,
  type TeamManagerRunStatus } from '../shared/team-manager-coordination';
import { collectManagerProof, compareManagerProofs, validManagerCheck, validManagerProof } from './team-manager-check';
import { hasSupersededInput } from './team-run-handoff';
import { combinedManagerTest } from './team-manager-combined';
import { teamDecisionStale } from './manager-run-decisions';
import { TeamAdoptions } from './team-adoption-chain';

export function bindManagerRun(db: Database.Database, group: TeamCoordinationGroup, origin: 'local' | 'member',
  runId: string, cardId: string): void {
  db.prepare('INSERT INTO team_manager_runs (run_id, origin, group_id, revision, card_id) VALUES (?, ?, ?, ?, ?)')
    .run(runId, origin, group.id, group.revision, cardId);
}

export function readManagerCheck(db: Database.Database, groupId: string, revision: number, cardIds: string[]) {
  const row = db.prepare('SELECT check_json FROM team_manager_checks WHERE group_id = ? AND revision = ?')
    .get(groupId, revision) as { check_json: string } | undefined;
  if (!row) return undefined;
  const check: unknown = JSON.parse(row.check_json);
  if (!validManagerCheck(check, cardIds) || cardIds.length !== 2) throw new Error('Invalid team coordination request.');
  return check;
}

type Binding = { groupId: string; revision: number; cardId: string; check: TeamManagerCheck | null };
function binding(db: Database.Database, runId: string, origin: 'local' | 'member'): Binding | null {
  const row = db.prepare(`SELECT r.group_id AS groupId, r.revision, r.card_id AS cardId, c.check_json
    FROM team_manager_runs r LEFT JOIN team_manager_checks c ON c.group_id = r.group_id AND c.revision = r.revision
    WHERE r.run_id = ? AND r.origin = ?`).get(runId, origin) as
    Omit<Binding, 'check'> & { check_json: string | null } | undefined;
  if (!row) return null;
  return { ...row, check: row.check_json && JSON.parse(row.check_json) };
}

// Even the local host stores no private worktree paths in team status. Compare case-insensitively for mixed OS teams.
function save(db: Database.Database, runId: string, scope: Binding, paths: string[], proof: TeamManagerProof | null) {
  const hashes = paths.slice(0, 100).map((path) => createHash('sha256')
    .update(JSON.stringify([scope.groupId, scope.revision, path.normalize('NFC').toLowerCase()])).digest('hex'));
  db.prepare('UPDATE team_manager_runs SET proof_json = ?, path_hashes = ? WHERE run_id = ? AND path_hashes IS NULL')
    .run(proof ? JSON.stringify(proof) : null, JSON.stringify(hashes), runId);
}

export function recordLocalManagerResult(db: Database.Database, runId: string, cwd: string, paths: string[]): void {
  const scope = binding(db, runId, 'local');
  if (!scope || !db.prepare(`SELECT 1 FROM sessions WHERE id = ? AND card_id = ? AND state = 'exited'
    AND exit_code = 0 AND worktree_path IS NOT NULL`).get(runId, scope.cardId)) return;
  const proof = scope.check ? collectManagerProof({ ...scope, check: scope.check, worktreePath: cwd, changedPaths: paths }) : null;
  save(db, runId, scope, paths, proof);
}

export function recordMemberManagerResult(db: Database.Database, runId: string, paths: string[],
  proof: TeamManagerProof | undefined, replay: boolean): void {
  const fingerprint = proof ? createHash('sha256')
    .update(JSON.stringify([proof.role, proof.issue, proof.digest, proof.keys])).digest('hex') : undefined;
  if (replay) {
    const receipt = db.prepare('SELECT fingerprint FROM team_manager_member_receipts WHERE run_id = ?')
      .get(runId) as { fingerprint: string } | undefined;
    if (receipt?.fingerprint !== fingerprint) throw new Error('Member run already has a different terminal report.');
    return;
  }
  const scope = binding(db, runId, 'member');
  if (proof) {
    const check = scope?.check;
    const file = proof.role === 'mapping' ? check?.mappingFile : check?.recordsFile;
    const id = proof.role === 'mapping' ? check?.mappingCardId : check?.recordsCardId;
    if (!scope || !file || id !== scope.cardId || (proof.issue === null && !paths.includes(file)))
      throw new Error('Invalid team member run report.');
    db.prepare('INSERT INTO team_manager_member_receipts (run_id, fingerprint) VALUES (?, ?)').run(runId, fingerprint);
  }
  if (scope) save(db, runId, scope, paths, proof ?? null);
}

type Row = { runId: string; state: string; at: string | null; code: number | null; base: string | null; member: number;
  projectId: string; baseRevision: number; replaced: number; plan: string;
  planningArea: string | null; nextStep: string | null; plannedDueDate: string | null;
  proof: string | null; paths: string | null; revision: number | null };

/** Without `readsCode` the runs stay visible, but nothing that was derived from their files, commits or tests. */
export function managerGroupResult(db: Database.Database, group: TeamCoordinationGroup, currentBase?: () => TeamAgentBase, readsCode = true):
  Pick<TeamManagerGroupStatus, 'runs' | 'state' | 'detail' | 'combinedTest'> {
  // Select the latest *start*, including failures. A later exit of a previous run can never replace it.
  const lookup = db.prepare(`SELECT b.run_id AS runId, b.origin = 'member' AS member, COALESCE(s.state, r.state) AS state,
    COALESCE(s.ended_at, s.started_at, r.updated_at) AS at, COALESCE(s.exit_code, r.exit_code) AS code,
    current.project_id AS projectId, current.planning_area AS planningArea, current.next_step AS nextStep,
    current.planned_due_date AS plannedDueDate, r.card_plan_context AS plan, r.base_revision AS baseRevision,
    EXISTS (SELECT 1 FROM team_member_runs newer WHERE newer.project_id = r.project_id
      AND newer.card_id = r.card_id AND newer.rowid > r.rowid) AS replaced,
    COALESCE(e.git_head, r.base_commit) AS base, COALESCE(m.committed_revision, r.card_revision, v.content_revision) AS revision, b.proof_json AS proof, b.path_hashes AS paths
    FROM team_manager_runs b LEFT JOIN sessions s ON b.origin = 'local' AND s.id = b.run_id AND s.card_id = b.card_id
    LEFT JOIN session_run_evidence e ON e.session_id = s.id
    LEFT JOIN session_card_revisions v ON v.session_id = s.id AND v.card_id = s.card_id
    LEFT JOIN cards current ON current.id = b.card_id
    LEFT JOIN team_member_runs r ON b.origin = 'member' AND r.id = b.run_id AND r.card_id = b.card_id
    LEFT JOIN team_member_review_candidates m ON m.run_id = r.id AND m.moved_at IS NOT NULL
      AND m.group_id = b.group_id AND m.group_revision = b.revision AND m.committed_revision = r.card_revision + 1 AND m.target_column_id = current.column_id
    WHERE b.group_id = ? AND b.revision = ? AND b.card_id = ? ORDER BY b.rowid DESC LIMIT 1`);
  const receipts = new Map<string, TeamManagerProof>();
  const bases = new Set<string | null>(), files = new Set<string>();
  let overlap = false, missingChanges = false, limited = false, changed = false, baseChanged = false;
  const adoptions = new TeamAdoptions(db);
  let memberResults = 0;
  const runs = group.cards.map(({ id: cardId, revision }): TeamManagerRunStatus => {
    const row = lookup.get(group.id, group.revision, cardId) as Row | undefined;
    if (!row) return { cardId, runId: null, at: null, state: 'waiting' };
    // The due date is part of the frozen prompt but does not increment the content revision.
    // A replacement reservation can exist before a new manager binding is made at claim time.
    const memberResult = row.member && row.state === 'succeeded';
    const outdatedBase = memberResult && currentBase && (!row.base ||
      adoptions.match(row.projectId, currentBase(), { id: row.runId, base_commit: row.base,
        base_revision: row.baseRevision, group_id: group.id, group_revision: group.revision }).reason !== null);
    if (outdatedBase) baseChanged = true;
    if (outdatedBase || (row.revision !== null && revision !== undefined && row.revision !== revision)
      || (['succeeded', 'exited'].includes(row.state) && teamDecisionStale(db, row.projectId, cardId, row.runId, !!row.member))
      || (memberResult && (row.replaced || row.plan !== savedCardPlanningContext(row)))
      || (row.member && hasSupersededInput(db, row.runId))) {
      changed = true;
      return { cardId, runId: null, at: null, state: 'waiting' };
    }
    const { runId, at, state, code } = row;
    if (state === 'dispatching' || (row.member && state === 'running' && (!at || Date.now() - Date.parse(at) > 60_000)))
      return { cardId, runId, at, state: 'uncertain' };
    if (state === 'running') return { cardId, runId, at, state: 'running' };
    if ((state !== 'exited' && state !== 'succeeded') || code !== 0) return { cardId, runId, at, state: 'failed' };
    if (row.member) memberResults++;
    bases.add(row.base);
    const paths: string[] = row.paths ? JSON.parse(row.paths) : [];
    if (!paths.length) missingChanges = true;
    if (paths.length >= 100) limited = true;
    for (const path of new Set(paths)) {
      if (files.has(path)) overlap = true;
      files.add(path);
    }
    const proof: unknown = row.proof && JSON.parse(row.proof);
    if (validManagerProof(proof)) receipts.set(cardId, proof);
    const digest = receipts.get(cardId)?.digest;
    return { cardId, runId, at, state: 'finished', ...(digest && readsCode ? { digest } : {}) };
  });
  const result = (state: TeamManagerGroupStatus['state'], detail: string) => ({ runs, state, detail });
  if (group.stale) return result('blocked', 'Die Karten haben sich geändert. Prüft die Absprache vor dem nächsten Lauf.');
  if (runs.some((r) => r.state === 'uncertain'))
    return result('blocked', 'Der Start oder die letzte Rückmeldung ist unbestätigt. Prüft den Lauf auf dem Gerät des Mitglieds.');
  if (changed) return result(runs.some(r => r.state === 'running' || r.state === 'failed') ? 'blocked' : 'waiting',
    baseChanged ? 'Der Git-Ausgangsstand ist nicht mehr aktuell. Prüft die gemeinsame Basis vor einem neuen Lauf.'
      : 'Auftrag, Reihenfolge oder Vorgänger geändert oder neuer Lauf reserviert. Prüft die betroffene Karte.');
  const answers = new Map(group.messages.filter((m) => m.replyTo).map((m) => [m.replyTo, m]));
  for (const q of group.messages.filter((m) => m.kind === 'question')) {
    const answer = answers.get(q.id);
    if (!answer) return result('blocked', 'Eine Frage ist offen. Der Partner kann sie im nächsten Lauf beantworten.');
    const asking = runs.find((r) => r.runId === q.runId && r.cardId === q.cardId);
    if (asking && !answer.fetchedAt) return result('blocked', asking.state === 'running'
      ? 'Die Antwort liegt vor. Der fragende Agent muss sie noch abrufen.'
      : 'Der fragende Lauf hat die Antwort nicht abgerufen. Startet diese Karte erneut.');
  }
  if (runs.some((r) => r.state === 'failed')) return result('failed', 'Mindestens ein Lauf ist fehlgeschlagen oder wurde abgebrochen.');
  if (runs.some((r) => r.state === 'running')) return result('running', 'Nach Abschluss aller Läufe vergleicht der Manager die Ergebnisse.');
  if (runs.some((r) => r.state === 'waiting')) return result('waiting', 'Startet jede beteiligte Karte mit der aktuellen Absprache.');
  if (!readsCode) return result('unchecked', MANAGER_CODE_HIDDEN);
  if (bases.size !== 1 || bases.has(null)) return result('blocked', 'Die Läufe brauchen denselben belegten Git-Ausgangsstand.');
  if (overlap) return result('blocked', 'Mehrere Karten ändern dieselbe Datei. Prüft die Überschneidung vor dem Zusammenführen.');
  if (limited) return result('unchecked', 'Die Liste der Änderungen könnte gekürzt sein. Prüft die Dateien gemeinsam.');
  // Only local sessions can supply a combined npm test. Only member runs can supply
  // a joint checkout. A matching pair of field receipts cannot bridge the two.
  const mixed = memberResults > 0 && memberResults < runs.length;
  const combinedTest = memberResults ? null : combinedManagerTest(db, group, runs);
  if (group.check) {
    const mapping = receipts.get(group.check.mappingCardId), records = receipts.get(group.check.recordsCardId);
    if (!mapping || !records) return result('unchecked', 'Feldnachweis fehlt. Nutzt aktuelle Clients und saubere, isolierte Arbeitskopien.');
    const comparison = compareManagerProofs(mapping, records, { check: group.check, groupId: group.id, revision: group.revision });
    if (!comparison.passed) return result('failed', comparison.detail);
    if (!combinedTest && !mixed) return result('passed', comparison.detail);
  }
  if (mixed) return result('blocked', (group.check?.kind === 'join-point' ? 'Die Messdateien passen zum Anschluss. ' :
    group.check ? 'Die Feldnamen und Datentypen stimmen überein. ' : '') +
    'Lokale Projektläufe und Mitgliedsläufe lassen sich hier nicht in einer gemeinsamen Git-Kopie prüfen. Ein gemeinsamer Funktionstest fehlt.');
  if (combinedTest) return { ...result(combinedTest.state, combinedTest.detail), combinedTest };
  if (missingChanges) return result('unchecked', 'Für mindestens eine Karte fehlen belegte Dateiänderungen in einer isolierten Arbeitskopie.');
  return result('unchecked', 'Gleiche Git-Basis und keine Überschneidung der gemeldeten Dateien. Ein gemeinsamer Funktionstest fehlt.');
}
