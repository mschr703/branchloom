import type Database from 'better-sqlite3';
import { canOnlyRead, type PhaseApproval, type PhaseRules, type PhaseWait } from '../shared/phase-rules';
import { columnNameKey } from '../shared/column-plan';
import type { Card, Column, Workflow } from '../shared/types';
import { cardAgentChoices } from './card-agent-choice';
import { safeReviewDestination } from './review-destination';
import type { StudioStore } from './store';

export function installPhaseRules(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS phase_rules (
    column_id TEXT PRIMARY KEY REFERENCES columns(id) ON DELETE CASCADE,
    ask_since TEXT,
    access TEXT NOT NULL DEFAULT 'profile' CHECK (access IN ('profile','read-only')),
    next TEXT NOT NULL DEFAULT 'project' CHECK (next IN ('project','stay','move','approval')),
    next_column_id TEXT REFERENCES columns(id) ON DELETE SET NULL
  )`);
  // The first version of this table only knew the start and the rights.
  if (!(db.pragma('table_info(phase_rules)') as Array<{ name: string }>).some(field => field.name === 'next')) db.exec(`
    ALTER TABLE phase_rules ADD COLUMN next TEXT NOT NULL DEFAULT 'project' CHECK (next IN ('project','stay','move','approval'));
    ALTER TABLE phase_rules ADD COLUMN next_column_id TEXT REFERENCES columns(id) ON DELETE SET NULL;`);
}

interface Row { ask_since: string | null; access: PhaseRules['access']; next: PhaseRules['next']; next_column_id: string | null }

const inTeam = (db: Database.Database, projectId: string) => Boolean(db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId));
const rowOf = (db: Database.Database, columnId: string) => db.prepare('SELECT ask_since, access, next, next_column_id FROM phase_rules WHERE column_id = ?').get(columnId) as Row | undefined;
/** The other devices of a team cannot see an approval or a rule here. Narrower rights only concern runs on this device and stay. */
const rulesOf = (column: Column, row: Row | undefined, team: boolean): PhaseRules =>
  ({ start: column.autoStart ? 'auto' : row?.ask_since && column.agentId && !team ? 'ask' : 'none', access: row?.access ?? 'profile',
    next: team ? 'project' : row?.next ?? 'project', nextColumnId: team ? null : row?.next_column_id ?? null });

export function phaseRules(store: StudioStore, columnId: string): PhaseRules {
  const column = store.column(columnId);
  return rulesOf(column, rowOf(store.db, columnId), inTeam(store.db, column.projectId));
}

/** Columns with a rule of their own. The automatic start alone is already part of the column. */
export function projectPhaseRules(db: Database.Database, projectId: string, columns: readonly Column[]): Record<string, PhaseRules> {
  const team = inTeam(db, projectId);
  return Object.fromEntries(columns.flatMap(column => {
    const row = rowOf(db, column.id), rules = rulesOf(column, row, team);
    return row && (rules.start === 'ask' || rules.access !== 'profile' || rules.next !== 'project') ? [[column.id, rules]] : [];
  }));
}

const same = (a: PhaseRules, b: PhaseRules) => a.start === b.start && a.access === b.access && a.next === b.next && a.nextColumnId === b.nextColumnId;

function checkPhaseRules(store: StudioStore, column: Column, rules: PhaseRules, before: PhaseRules): void {
  if (!rules || !['none', 'ask', 'auto'].includes(rules.start) || !['profile', 'read-only'].includes(rules.access)
    || !['project', 'stay', 'move', 'approval'].includes(rules.next) || rules.nextColumnId !== null && typeof rules.nextColumnId !== 'string'
    || rules.nextColumnId !== null && !['move', 'approval'].includes(rules.next)) throw new Error('Diese Regeln sind ungültig.');
  if (rules.start !== 'none' && !column.agentId) throw new Error('Wähle für diese Spalte zuerst einen Agenten.');
  const agent = rules.access === 'read-only' && column.agentId ? store.agent(column.agentId) : null;
  if (agent && !canOnlyRead(agent.kind)) throw new Error(readOnlyRefusal(agent.name));
  if (rules.next === 'move' && rules.access === 'read-only') throw new Error('Wer nur liest, hinterlässt keine Änderung als Beleg. Wähle hier das Weitergehen mit deiner Freigabe.');
  // A next column that was deleted or sorted away does not stand in the way of the other rules.
  if (rules.next !== 'move' && rules.next !== 'approval' || rules.next === before.next && rules.nextColumnId === before.nextColumnId) return;
  const next = rules.nextColumnId ? store.column(rules.nextColumnId) : null;
  if (!next || next.projectId !== column.projectId || next.position <= column.position) throw new Error('Wähle als nächste Spalte eine, die weiter rechts liegt.');
  if (rules.next === 'approval') return;
  if (!safeReviewDestination(store, column.projectId, next.id)) throw new Error('Von selbst geht keine Karte in die letzte Spalte oder in eine Spalte, die sofort einen Agenten startet.');
}

export const readOnlyRefusal = (name: string) =>
  `Diese Spalte erlaubt nur Lesen. Bei „${name}“ kann Branchloom das nicht durchsetzen. Wähle einen Codex- oder Claude-Agenten oder ändere die Rechte der Spalte.`;

/** Saves what later entries and runs do. Cards that are already in the column do not count as arrivals. */
/** A rule does not work backwards, not even for a card that arrived in this very millisecond. */
function afterArrivals(db: Database.Database, columnId: string): string {
  const now = Date.now(), arrived = db.prepare('SELECT 1 FROM card_column_events WHERE to_column_id = ? AND recorded_at = ?').get(columnId, new Date(now).toISOString());
  return new Date(arrived ? now + 1 : now).toISOString();
}

export function setPhaseRules(store: StudioStore, input: { projectId: string; columnId: string; rules: PhaseRules; expected: PhaseRules }): PhaseRules {
  if (!input || typeof input.projectId !== 'string' || typeof input.columnId !== 'string') throw new Error('Diese Spalte ist nicht verfügbar.');
  return store.db.transaction(() => {
    const column = store.column(input.columnId), { rules } = input;
    if (column.projectId !== input.projectId) throw new Error('Die Spalte gehört nicht zum gewählten Projekt.');
    const before = phaseRules(store, column.id);
    if (!input.expected || !same(before, input.expected)) throw new Error('Die Regeln dieser Spalte wurden inzwischen geändert. Sieh sie dir noch einmal an.');
    checkPhaseRules(store, column, rules, before);
    if (same(before, rules)) return before;
    if ((rules.start === 'ask' || rules.next !== 'project') && inTeam(store.db, column.projectId)) throw new Error('In einem Teamprojekt gehen Freigaben und eigene Folgeschritte einer Spalte noch nicht.');
    const queue = store.projectQueue(column.projectId);
    const goesOn = rules.next !== before.next || rules.nextColumnId !== before.nextColumnId;
    if (queue.state === 'running' && (goesOn && columnNameKey(column.name) === 'to do'
      || [queue.templateWorkflowId, queue.activeWorkflowId].some(id => id && store.workflow(id).steps.some(step => step.columnId === column.id))))
      throw new Error('Pausiere zuerst die Warteschlange. Ihr Ablauf nutzt diese Spalte.');
    if ((rules.start === 'auto') !== column.autoStart) store.updateColumn({ id: column.id, autoStart: rules.start === 'auto' });
    const since = rules.start !== 'ask' ? null : before.start === 'ask' ? rowOf(store.db, column.id)!.ask_since : afterArrivals(store.db, column.id);
    store.db.prepare(`INSERT INTO phase_rules (column_id, ask_since, access, next, next_column_id) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(column_id) DO UPDATE SET ask_since = excluded.ask_since, access = excluded.access, next = excluded.next, next_column_id = excluded.next_column_id`)
      .run(column.id, since, rules.access, rules.next, rules.nextColumnId);
    return phaseRules(store, column.id);
  }).immediate();
}

const unstarted = 'SELECT session_id FROM local_unstarted_sessions';

/**
 * Cards that wait for the person, read from the saved moves and runs, so nothing can be offered twice.
 * A start waits when the card arrived since the rule was set and nothing ran since. Going on waits after a run that ended by itself.
 */
export const waitingCards = `SELECT c.id AS card_id, c.title, b.project_id, b.id AS column_id, b.name AS column_name, b.agent_id,
    CASE WHEN last.id IS NULL THEN 'start' ELSE 'leave' END AS kind, e.id AS entry, COALESCE(last.ended_at, e.recorded_at) AS since, last.id AS session_id
  FROM phase_rules r JOIN columns b ON b.id = r.column_id JOIN cards c ON c.column_id = b.id
    LEFT JOIN card_column_events e ON e.rowid = (SELECT MAX(rowid) FROM card_column_events WHERE card_id = c.id)
    LEFT JOIN sessions last ON last.rowid = (SELECT MAX(s.rowid) FROM sessions s WHERE s.card_id = c.id AND s.id NOT IN (${unstarted}) AND (e.id IS NULL OR s.started_at >= e.recorded_at))
  WHERE (r.ask_since IS NOT NULL OR r.next = 'approval') AND c.archived_at IS NULL AND c.completed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM team_projects WHERE project_id = b.project_id)
    AND NOT EXISTS (SELECT 1 FROM local_card_trash WHERE card_id = c.id) AND NOT EXISTS (SELECT 1 FROM card_references WHERE id = c.id)
    AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.card_id = c.id AND s.state = 'running' AND s.id NOT IN (${unstarted}))
    AND NOT EXISTS (SELECT 1 FROM workflows w, json_each(w.card_ids_json) j WHERE w.project_id = b.project_id AND w.state IN ('running','paused') AND j.value = c.id)
    AND CASE WHEN last.id IS NULL THEN b.auto_start = 0 AND b.agent_id IS NOT NULL AND e.to_column_id = b.id AND e.recorded_at >= r.ask_since
      ELSE r.next = 'approval' AND last.state = 'exited' AND last.exit_code = 0 END`;

export function phaseWaits(store: StudioStore, projectId: string): Record<string, PhaseWait> {
  const rows = store.db.prepare(`SELECT * FROM (${waitingCards}) WHERE project_id = ?`).all(projectId) as Array<{
    card_id: string; column_id: string; agent_id: string; kind: PhaseWait['kind']; entry: string; since: string; session_id: string }>;
  const fixed = rows.length ? cardAgentChoices(store.db, projectId) : {};
  return Object.fromEntries(rows.map(row => [row.card_id, { columnId: row.column_id, since: row.since,
    ...(row.kind === 'start' ? { kind: 'start', entry: row.entry, agentId: fixed[row.card_id]?.agentId ?? row.agent_id } : { kind: 'leave', sessionId: row.session_id }) }]));
}

/** Cards of a workflow that its current step would take on although their column wants an approval. */
export const workflowLeaves = `SELECT 1 FROM json_each(w.card_ids_json) j JOIN cards c ON c.id = j.value
  JOIN phase_rules r ON r.column_id = c.column_id AND r.next = 'approval' JOIN columns a ON a.id = c.column_id
  JOIN columns b ON b.id = json_extract(w.steps_json, '$[' || w.current_step || '].columnId')
  WHERE b.position > a.position AND NOT EXISTS (SELECT 1 FROM team_projects WHERE project_id = a.project_id)`;

const leaves = (store: StudioStore, fromId: string, toId: string) =>
  phaseRules(store, fromId).next === 'approval' && store.column(toId).position > store.column(fromId).position;

/** A step asks for approval itself, or because a card would leave a column that wants one. */
export function stepNeedsApproval(store: StudioStore, flow: Pick<Workflow, 'id' | 'steps' | 'currentStep'>, index = flow.currentStep): boolean {
  const step = flow.steps[index];
  if (!step || step.requireApproval) return Boolean(step);
  if (index > flow.currentStep) return leaves(store, flow.steps[index - 1]!.columnId, step.columnId);
  return Boolean(store.db.prepare(`SELECT 1 FROM workflows w WHERE w.id = ? AND EXISTS (${workflowLeaves})`).get(flow.id));
}

/** Moving a card is no approval. It needs the person's own, for exactly the state they saw. */
export function requirePhaseApproval(store: StudioStore, card: Card, to: Column, approval?: PhaseApproval): void {
  if (!leaves(store, card.columnId, to.id)) return;
  if (!approval) {
    // A running workflow checked the approval of its step before it moves the card there.
    if (store.db.prepare(`SELECT 1 FROM workflows w, json_each(w.card_ids_json) j WHERE w.project_id = ? AND w.state = 'running' AND j.value = ?
      AND json_extract(w.steps_json, '$[' || w.current_step || '].columnId') = ?`).get(card.projectId, card.id, to.id)) return;
    throw new Error(`Aus „${store.column(card.columnId).name}“ geht „${card.title}“ nur mit deiner Freigabe weiter. Gib sie an der Karte frei.`);
  }
  const latest = store.latestSession(card.id);
  if (latest?.state === 'running') throw new Error('Der Agent arbeitet noch an dieser Karte.');
  // A board shows the last 200 runs. Without one of this card the person can only have seen that it is older than those.
  const hidden = latest && approval.sessionId === null && store.db.prepare('SELECT 1 FROM sessions WHERE project_id = ? AND started_at > ? LIMIT 1 OFFSET 199').get(card.projectId, latest.startedAt);
  if (approval.cardUpdatedAt !== card.updatedAt || !hidden && approval.sessionId !== (latest?.id ?? null)) throw new Error('Die Karte wurde seit dem Öffnen geändert. Sieh sie dir noch einmal an.');
}
