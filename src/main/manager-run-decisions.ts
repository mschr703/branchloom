import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { isDecision, isReplaced } from '../shared/decisions';
import { teamDecisions } from '../shared/team-decision';
import type { StartPartLeft } from '../shared/start-package';
import type { Session } from '../shared/types';
import { compact, unsafe } from './memory-passage';
import type { StudioStore } from './store';
import { teamDecisionMessages } from './team-decision-messages';
import { localProject } from './worktree-basis';

/** Only fingerprints and receipts. The current text is always read again from the approved source. */
export function installManagerRunDecisions(store: StudioStore): void {
  const { db } = store;
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manager_run_decisions'").get()) return;
    db.exec(`CREATE TABLE manager_run_decisions (
      session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      scope TEXT NOT NULL, original TEXT NOT NULL, offered TEXT, receipt TEXT, read_at TEXT,
      outcome TEXT CHECK(outcome IN ('considered','blocked','question')), answered_at TEXT
    );
    CREATE TABLE manager_member_decisions (
      run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
      original TEXT NOT NULL
    )`);
    // Older versions kept no decision versions. Compare future changes against the upgrade,
    // without inventing evidence of earlier delivery or changing completed runs.
    const projects = db.prepare('SELECT project_id FROM sessions UNION SELECT project_id FROM team_member_runs').pluck().all() as string[];
    const local = db.prepare(`INSERT INTO manager_run_decisions (session_id,scope,original)
      SELECT id,?,? FROM sessions WHERE card_id=? AND project_id=?`);
    const member = db.prepare(`INSERT INTO manager_member_decisions (run_id,original)
      SELECT id,? FROM team_member_runs WHERE card_id=? AND project_id=?`);
    for (const project of projects) {
      const current = approved(store, project);
      const cards = db.prepare('SELECT card_id FROM sessions WHERE project_id=? UNION SELECT card_id FROM team_member_runs WHERE project_id=?')
        .pluck().all(project, project) as string[];
      for (const card of cards) {
        const { scope, version } = current(card);
        local.run(scope, version, card, project);
        member.run(version, card, project);
      }
    }
  }).immediate();
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
interface Change { id: string; what: string; why: string; cards: readonly { id: string }[] }
interface RecordRow {
  session_id: string; scope: string; original: string; offered: string | null; receipt: string | null;
  read_at: string | null; outcome: 'considered' | 'question' | 'blocked' | null; answered_at: string | null;
}

/** Only explicitly linked, still valid notes count here. Private questions and similarity matches stay out. */
function privateChanges(db: Database.Database, projectId: string): Change[] {
  const rows = db.prepare(`SELECT n.id,n.title,n.body,n.tags_json,d.cards_json
    FROM decision_details d JOIN notes n ON n.id=d.note_id
    WHERE n.project_id=? AND d.cards_json<>'[]' ORDER BY n.rowid DESC`).all(projectId) as
    { id: string; title: string; body: string; tags_json: string; cards_json: string }[];
  return rows.flatMap(row => {
    const tags = JSON.parse(row.tags_json) as string[];
    if (!isDecision(tags) || isReplaced(tags)) return [];
    return [{ id: row.id, what: compact(row.title), why: row.body.trim(),
      cards: (JSON.parse(row.cards_json) as string[]).map(id => ({ id })) }];
  });
}

const approved = (store: StudioStore, projectId: string) => changes(store.db, projectId, localProject(store, projectId));
function changes(db: Database.Database, projectId: string, local: boolean) {
  const scope = local ? 'private' : db.prepare('SELECT workspace_id FROM team_projects WHERE project_id=?').pluck().get(projectId) as string | undefined;
  const decisions = local ? privateChanges(db, projectId)
    : scope ? teamDecisions(teamDecisionMessages(db, projectId), () => true).current : [];
  // A team message can carry a shortened ID. Do not select either of two cards with the same prefix.
  const cards = !local && decisions.length ? db.prepare('SELECT id FROM cards WHERE project_id=?').pluck().all(projectId) as string[] : [];
  const forCard = (cardId: string) => {
    const linked = decisions.filter(item => item.cards.some(({ id }) =>
      id === cardId || !local && id.length >= 8 && cardId.startsWith(id) && cards.filter(key => key.startsWith(id)).length === 1));
    const entries = linked.map(({ id, what, why }) => ({ key: hash([id, what, why]), what, why }));
    return { scope: scope ?? 'closed', entries, version: JSON.stringify(entries.map(entry => entry.key).sort()) };
  };
  return forCard;
}

/** An unconfirmed chat proposal, a similarity hit or an ordinary answer is never a new order. */
export function rememberManagerDecisions(store: StudioStore, session: Pick<Session, 'id' | 'projectId' | 'cardId'>) {
  const { scope, version } = approved(store, session.projectId)(session.cardId);
  store.db.prepare('INSERT INTO manager_run_decisions (session_id,scope,original) VALUES (?,?,?)').run(session.id, scope, version);
}

/** A member run stays under the existing two-party supplement policy. Never send local decisions to a different device. */
export function rememberMemberDecisions(db: Database.Database, projectId: string, cardId: string, runId: string) {
  const { version } = changes(db, projectId, false)(cardId);
  db.prepare('INSERT INTO manager_member_decisions (run_id,original) VALUES (?,?)').run(runId, version);
}

export function teamDecisionStale(db: Database.Database, projectId: string, cardId: string, runId: string, member: boolean): boolean {
  if (member) {
    const original = db.prepare('SELECT original FROM manager_member_decisions WHERE run_id=?').pluck().get(runId);
    return original !== undefined && original !== changes(db, projectId, false)(cardId).version;
  }
  const row = record(db, runId);
  if (!row) return false;
  const status = state(row, changes(db, projectId, false)(cardId));
  return status !== 'unchanged' && status !== 'considered';
}

export function requireMemberDecisions(db: Database.Database, projectId: string, cardId: string, runId: string) {
  if (teamDecisionStale(db, projectId, cardId, runId, true))
    throw Error('A confirmed team decision for this card changed. Start a new run with the current requirements.');
}

type Version = ReturnType<ReturnType<typeof approved>>;
function state(row: RecordRow, current: Version) {
  if (row.scope !== current.scope || row.scope === 'closed') return 'unavailable';
  if (!row.offered && row.original === current.version) return 'unchanged';
  if (row.offered !== current.version) return 'waiting';
  return row.outcome ?? 'received';
}

const record = (db: Database.Database, sessionId: string) =>
  db.prepare('SELECT * FROM manager_run_decisions WHERE session_id=?').get(sessionId) as RecordRow | undefined;

export function managerDecisionStale(store: StudioStore, sessionId: string): boolean {
  const row = record(store.db, sessionId);
  if (!row) return false;
  const session = store.session(sessionId);
  const status = state(row, approved(store, session.projectId)(session.cardId));
  return status !== 'unchanged' && status !== 'considered';
}

/** A review, or a run in another folder, cannot vouch for the changes in this folder. */
export function managerRevisionBlocker(store: StudioStore, cardId: string): string | null {
  const path = store.cardWorktree(cardId)?.path ?? null;
  const writer = store.db.prepare(`SELECT s.id FROM sessions s LEFT JOIN run_proofs p ON p.session_id=s.id
    WHERE s.card_id=? AND (? IS NULL OR s.worktree_path=?) AND coalesce(p.only_reads,0)=0
    ORDER BY s.started_at DESC, s.rowid DESC LIMIT 1`).pluck().get(cardId, path, path) as string | undefined;
  return writer && managerDecisionStale(store, writer)
    ? 'A confirmed decision for this card changed. Check the current requirement with the agent or start a new run before integrating.' : null;
}

export function requireCurrentManagerRevision(store: StudioStore, cardId: string) {
  const reason = managerRevisionBlocker(store, cardId);
  if (reason) throw Error(reason);
}

/** Existing test and review evidence belongs to a specific set of approved decisions. */
export function managerDecisionBasis(store: StudioStore, cardId: string): string[] {
  const current = approved(store, store.card(cardId).projectId)(cardId);
  return current.entries.length ? [hash([current.scope, current.version])] : [];
}

/** Only explicit, bounded decisions. A partial set could misrepresent an exception. */
export function managerDecisionText(store: StudioStore, cardId: string): string | null {
  const { entries } = approved(store, store.card(cardId).projectId)(cardId);
  const text = entries.map(({ what }) => what).join('\n');
  return entries.length > 5 || text.length > 1200 || unsafe([text]) ? null : text;
}

/** Return a bounded status for the private manager. A receipt is no evidence about the code. */
export function decisionDeliveries(store: StudioStore, projectId: string) {
  if (!localProject(store, projectId)) return [];
  const latest = store.db.prepare(`SELECT d.*, c.id AS card_id, c.title, s.state, a.name AS agent FROM manager_run_decisions d
    JOIN sessions s ON s.id=d.session_id JOIN cards c ON c.id=s.card_id AND c.project_id=s.project_id JOIN agents a ON a.id=s.agent_id
    WHERE c.project_id=? AND c.archived_at IS NULL AND c.completed_at IS NULL AND c.id NOT IN (SELECT card_id FROM local_card_trash)
    AND s.id=(SELECT l.id FROM sessions l LEFT JOIN run_proofs p ON p.session_id=l.id
      WHERE l.card_id=c.id AND coalesce(p.only_reads,0)=0 ORDER BY l.started_at DESC, l.rowid DESC LIMIT 1)
    ORDER BY s.state='running' DESC, s.started_at DESC LIMIT 100`).all(projectId) as (RecordRow & { card_id: string; title: string; state: string; agent: string })[];
  if (!latest.length) return [];
  const forCard = approved(store, projectId);
  return latest.flatMap(item => {
    const status = state(item, forCard(item.card_id));
    if (status === 'unchanged' || status === 'unavailable' || unsafe([item.title, item.agent])) return [];
    return [{ card: item.title.slice(0, 100), agent: item.agent.slice(0, 80), running: item.state === 'running', status,
      ...(status !== 'waiting' && { at: item.answered_at ?? item.read_at }) }];
  }).slice(0, 12);
}

/** The only parameters the caller controls are the action and an opaque receipt. Project, card and run are bound by the caller's live grant. */
export function exchangeManagerDecisions(store: StudioStore, sessionId: string, input: Record<string, unknown>) {
  return store.db.transaction(() => {
    const session = store.session(sessionId), card = store.card(session.cardId);
    const launch = store.db.prepare('SELECT left_json FROM session_start_packages WHERE session_id=?').pluck().get(sessionId) as string | undefined;
    const row = record(store.db, sessionId);
    if (!row || !launch || session.state !== 'running' || session.id !== store.latestSession(card.id)?.id || card.archivedAt
      || card.projectId !== session.projectId || (JSON.parse(launch) as StartPartLeft[]).some(part => part.id === 'decisions')
      || store.db.prepare('SELECT 1 FROM run_proofs WHERE session_id=? AND only_reads=1').get(sessionId)
      || store.db.prepare('SELECT 1 FROM local_card_trash WHERE card_id=?').get(card.id))
      throw Error('Decision updates unavailable.');
    const current = approved(store, card.projectId)(card.id);
    const status = state(row, current);
    if (status === 'unavailable') throw Error('Decision scope changed.');
    const now = new Date().toISOString();
    if (input.decisions === 'read' && Object.keys(input).length === 1) {
      if (status !== 'waiting' && status !== 'received') return { status };
      // Repeated reads must return the very same evidence and receipt.
      const shown = current.entries;
      if (shown.length > 5 || shown.some(entry => entry.what.length + entry.why.length > 1400 || unsafe([entry.what, entry.why])))
        throw Error('Review these decisions in Branchloom.');
      const receipt = status === 'received' ? row.receipt! : randomUUID();
      if (status === 'waiting') store.db.prepare(`UPDATE manager_run_decisions SET offered=?, receipt=?, read_at=?, outcome=NULL, answered_at=NULL
        WHERE session_id=?`).run(current.version, receipt, now, sessionId);
      return { status: 'changed', receipt, decisions: shown.map(({ what, why }) => ({ what, why })),
        supersedes: 'all earlier decisions explicitly linked to this card', complete: true };
    }
    const { decisions, receipt, outcome } = input;
    if (decisions !== 'reply' || Object.keys(input).length !== 3 || status !== 'received' || !row.receipt || receipt !== row.receipt
      || (outcome !== 'considered' && outcome !== 'question' && outcome !== 'blocked'))
      throw Error('Decision receipt missing, expired or already used.');
    store.db.prepare('UPDATE manager_run_decisions SET outcome=?, answered_at=? WHERE session_id=?').run(outcome, now, sessionId);
    return { status: outcome };
  }).immediate();
}
