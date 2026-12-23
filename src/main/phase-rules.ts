import type Database from 'better-sqlite3';
import { canOnlyRead, type PhaseRules, type PhaseWait } from '../shared/phase-rules';
import type { Column } from '../shared/types';
import { cardAgentChoices } from './card-agent-choice';
import type { StudioStore } from './store';

export function installPhaseRules(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS phase_rules (
    column_id TEXT PRIMARY KEY REFERENCES columns(id) ON DELETE CASCADE,
    ask_since TEXT,
    access TEXT NOT NULL DEFAULT 'profile' CHECK (access IN ('profile','read-only'))
  )`);
}

interface Row { ask_since: string | null; access: PhaseRules['access'] }

const inTeam = (db: Database.Database, projectId: string) => Boolean(db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId));
const rowOf = (db: Database.Database, columnId: string) => db.prepare('SELECT ask_since, access FROM phase_rules WHERE column_id = ?').get(columnId) as Row | undefined;
/** The other devices of a team cannot see an approval here. Narrower rights only concern runs on this device and stay. */
const rulesOf = (column: Column, row: Row | undefined, team: boolean): PhaseRules =>
  ({ start: column.autoStart ? 'auto' : row?.ask_since && column.agentId && !team ? 'ask' : 'none', access: row?.access ?? 'profile' });

export function phaseRules(store: StudioStore, columnId: string): PhaseRules {
  const column = store.column(columnId);
  return rulesOf(column, rowOf(store.db, columnId), inTeam(store.db, column.projectId));
}

/** Columns with a rule of their own. The automatic start alone is already part of the column. */
export function projectPhaseRules(db: Database.Database, projectId: string, columns: readonly Column[]): Record<string, PhaseRules> {
  const team = inTeam(db, projectId);
  return Object.fromEntries(columns.flatMap(column => {
    const row = rowOf(db, column.id), rules = rulesOf(column, row, team);
    return row && (rules.start === 'ask' || rules.access !== 'profile') ? [[column.id, rules]] : [];
  }));
}

const same = (a: PhaseRules, b: PhaseRules) => a.start === b.start && a.access === b.access;

function checkPhaseRules(store: StudioStore, column: Column, rules: PhaseRules): void {
  if (!rules || !['none', 'ask', 'auto'].includes(rules.start) || !['profile', 'read-only'].includes(rules.access)) throw new Error('Diese Regeln sind ungültig.');
  if (rules.start !== 'none' && !column.agentId) throw new Error('Wähle für diese Spalte zuerst einen Agenten.');
  const agent = rules.access === 'read-only' && column.agentId ? store.agent(column.agentId) : null;
  if (agent && !canOnlyRead(agent.kind)) throw new Error(readOnlyRefusal(agent.name));
}

export const readOnlyRefusal = (name: string) =>
  `Diese Spalte erlaubt nur Lesen. Bei „${name}“ kann Branchloom das nicht durchsetzen. Wähle einen Codex- oder Claude-Agenten oder ändere die Rechte der Spalte.`;

/** Saves what later entries and runs do. Cards that are already in the column do not count as arrivals. */
export function setPhaseRules(store: StudioStore, input: { projectId: string; columnId: string; rules: PhaseRules; expected: PhaseRules }): PhaseRules {
  if (!input || typeof input.projectId !== 'string' || typeof input.columnId !== 'string') throw new Error('Diese Spalte ist nicht verfügbar.');
  return store.db.transaction(() => {
    const column = store.column(input.columnId), { rules } = input;
    if (column.projectId !== input.projectId) throw new Error('Die Spalte gehört nicht zum gewählten Projekt.');
    const before = phaseRules(store, column.id);
    if (!input.expected || !same(before, input.expected)) throw new Error('Die Regeln dieser Spalte wurden inzwischen geändert. Sieh sie dir noch einmal an.');
    checkPhaseRules(store, column, rules);
    if (same(before, rules)) return before;
    if (rules.start === 'ask' && inTeam(store.db, column.projectId)) throw new Error('In einem Teamprojekt geht der Start mit Freigabe noch nicht.');
    const queue = store.projectQueue(column.projectId);
    if (queue.state === 'running' && [queue.templateWorkflowId, queue.activeWorkflowId].some(id => id && store.workflow(id).steps.some(step => step.columnId === column.id)))
      throw new Error('Pausiere zuerst die Warteschlange. Ihr Ablauf nutzt diese Spalte.');
    if ((rules.start === 'auto') !== column.autoStart) store.updateColumn({ id: column.id, autoStart: rules.start === 'auto' });
    const since = rules.start !== 'ask' ? null : before.start === 'ask' ? rowOf(store.db, column.id)!.ask_since : new Date().toISOString();
    store.db.prepare(`INSERT INTO phase_rules (column_id, ask_since, access) VALUES (?, ?, ?)
      ON CONFLICT(column_id) DO UPDATE SET ask_since = excluded.ask_since, access = excluded.access`).run(column.id, since, rules.access);
    return phaseRules(store, column.id);
  }).immediate();
}

/** Arrivals since the rule was set, without a run since then. Read from the saved moves, so nothing can be offered twice. */
export function phaseWaits(store: StudioStore, projectId: string): Record<string, PhaseWait> {
  if (inTeam(store.db, projectId)) return {};
  const rows = store.db.prepare(`SELECT c.id AS cardId, c.column_id AS columnId, e.id AS entry, e.recorded_at AS since, b.agent_id AS agentId
    FROM phase_rules r JOIN columns b ON b.id = r.column_id JOIN cards c ON c.column_id = b.id
    JOIN card_column_events e ON e.rowid = (SELECT MAX(rowid) FROM card_column_events WHERE card_id = c.id)
    WHERE b.project_id = ? AND b.auto_start = 0 AND b.agent_id IS NOT NULL AND e.to_column_id = b.id AND e.recorded_at >= r.ask_since
      AND c.archived_at IS NULL AND c.completed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM local_card_trash WHERE card_id = c.id) AND NOT EXISTS (SELECT 1 FROM card_references WHERE id = c.id)
      AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.card_id = c.id AND (s.state = 'running' OR s.started_at >= e.recorded_at)
        AND s.id NOT IN (SELECT session_id FROM local_unstarted_sessions))
      AND NOT EXISTS (SELECT 1 FROM workflows w, json_each(w.card_ids_json) j WHERE w.project_id = b.project_id AND w.state IN ('running','paused') AND j.value = c.id)`)
    .all(projectId) as Array<{ cardId: string; columnId: string; entry: string; since: string; agentId: string }>;
  const fixed = rows.length ? cardAgentChoices(store.db, projectId) : {};
  return Object.fromEntries(rows.map(({ cardId, ...row }) => [cardId, { kind: 'start', ...row, agentId: fixed[cardId]?.agentId ?? row.agentId }]));
}
