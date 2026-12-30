import { queueWorkflowIds } from '../shared/queue-cards';
import type Database from 'better-sqlite3';
import { canOnlyRead, type PhaseApproval, type PhaseRules, type PhaseWait } from '../shared/phase-rules';
import type { TeamAgentSetting } from '../shared/team-card-agent';
import type { TeamPhaseRules, TeamRuleRefusal } from '../shared/team-phase-rules';
import { columnNameKey } from '../shared/column-plan';
import type { AgentPreset, Card, Column, Workflow } from '../shared/types';
import { cardAgentChoices } from './card-agent-choice';
import { safeReviewDestination } from './review-destination';
import type { StudioStore } from './store';
import { teamMemberHasProjectCapability } from './team-workspace';

export function installPhaseRules(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS phase_rules (
    column_id TEXT PRIMARY KEY REFERENCES columns(id) ON DELETE CASCADE,
    ask_since TEXT,
    access TEXT NOT NULL DEFAULT 'profile' CHECK (access IN ('profile','read-only')),
    next TEXT NOT NULL DEFAULT 'project' CHECK (next IN ('project','stay','move','approval')),
    next_column_id TEXT REFERENCES columns(id) ON DELETE SET NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    set_by TEXT
  );
  CREATE TABLE IF NOT EXISTS team_column_agents (
    column_id TEXT PRIMARY KEY REFERENCES columns(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('codex','claude','gemini','antigravity')),
    model TEXT,
    effort TEXT
  )`);
  const known = new Set((db.pragma('table_info(phase_rules)') as Array<{ name: string }>).map(field => field.name));
  // The first version of this table only knew the start and the rights.
  if (!known.has('next')) db.exec(`
    ALTER TABLE phase_rules ADD COLUMN next TEXT NOT NULL DEFAULT 'project' CHECK (next IN ('project','stay','move','approval'));
    ALTER TABLE phase_rules ADD COLUMN next_column_id TEXT REFERENCES columns(id) ON DELETE SET NULL;`);
  // Before a team could share the rules, nobody else had set them and nothing compared their version.
  if (!known.has('revision')) db.exec('ALTER TABLE phase_rules ADD COLUMN revision INTEGER NOT NULL DEFAULT 0; ALTER TABLE phase_rules ADD COLUMN set_by TEXT;');
}

interface Row { ask_since: string | null; access: PhaseRules['access']; next: PhaseRules['next']; next_column_id: string | null; revision: number; set_by: string | null; shared_agent: number }

const inTeam = (db: Database.Database, projectId: string) => Boolean(db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId));
const rowOf = (db: Database.Database, columnId: string) => db.prepare(`SELECT ask_since, access, next, next_column_id, revision, set_by,
    EXISTS (SELECT 1 FROM team_column_agents a WHERE a.column_id = phase_rules.column_id) AS shared_agent
  FROM phase_rules WHERE column_id = ?`).get(columnId) as Row | undefined;
const rulesOf = (column: Pick<Column, 'autoStart' | 'agentId'>, row: Row | undefined): PhaseRules =>
  ({ start: column.autoStart ? 'auto' : row?.ask_since && (column.agentId || row.shared_agent) ? 'ask' : 'none', access: row?.access ?? 'profile',
    next: row?.next ?? 'project', nextColumnId: row?.next_column_id ?? null });

export function phaseRules(store: StudioStore, columnId: string): PhaseRules {
  return rulesOf(store.column(columnId), rowOf(store.db, columnId));
}

/** Nobody's card goes on in the name of a person who may no longer decide that. The other rules only hold back and stay. */
const rests = (db: Database.Database, projectId: string, row: Row | undefined) =>
  row?.next === 'move' && row.set_by !== null && !maySetRules(db, projectId, row.set_by);

export const maySetRules = (db: Database.Database, projectId: string, memberId: string): boolean =>
  Boolean(db.prepare("SELECT 1 FROM team_members WHERE id = ? AND role IN ('owner','admin')").get(memberId)) && teamMemberHasProjectCapability(db, memberId, projectId, 'manage_task');

/** Where the rule of this column takes a card after a proven change. The revision tells a rule apart from one that was changed and changed back. */
export function movesOnTo(store: StudioStore, columnId: string): { columnId: string; revision: number; setBy: string | null } | null {
  const row = rowOf(store.db, columnId);
  return row?.next === 'move' && row.next_column_id && !rests(store.db, store.column(columnId).projectId, row)
    ? { columnId: row.next_column_id, revision: row.revision, setBy: row.set_by } : null;
}

/** Columns with a rule of their own. The automatic start alone is already part of the column. */
export function projectPhaseRules(db: Database.Database, projectId: string, columns: ReadonlyArray<Pick<Column, 'id' | 'autoStart' | 'agentId'>>): Record<string, TeamPhaseRules> {
  const name = db.prepare('SELECT display_name FROM team_members WHERE id = ?').pluck();
  return Object.fromEntries(columns.flatMap(column => {
    const row = rowOf(db, column.id), rules = rulesOf(column, row);
    const by = row?.set_by ? name.get(row.set_by) as string | undefined : undefined;
    return row && (rules.start === 'ask' || rules.access !== 'profile' || rules.next !== 'project')
      ? [[column.id, { ...rules, ...(by && { by }), ...(rests(db, projectId, row) && { resting: true as const }) }]] : [];
  }));
}

/** The program of a column. On a device it is the owner's agent, elsewhere the one the team named for it. */
export function columnAgent(store: StudioStore, column: Pick<Column, 'id' | 'agentId'>): Pick<AgentPreset, 'kind' | 'name'> | null {
  if (column.agentId) return store.agent(column.agentId);
  const shared = sharedColumnAgent(store.db, column.id);
  return shared && { kind: shared.kind, name: shared.kind };
}

export const sharedColumnAgent = (db: Database.Database, columnId: string): TeamAgentSetting | null =>
  db.prepare('SELECT kind, model, effort FROM team_column_agents WHERE column_id = ?').get(columnId) as TeamAgentSetting | undefined ?? null;

const same = (a: PhaseRules, b: PhaseRules) => a.start === b.start && a.access === b.access && a.next === b.next && a.nextColumnId === b.nextColumnId;

/** The text is for the person at this device. Everybody else gets the reason in their own language. */
export class PhaseRuleRefused extends Error {
  constructor(readonly reason: TeamRuleRefusal, message: string) { super(message); }
}

function checkPhaseRules(store: StudioStore, column: Column, rules: PhaseRules, before: PhaseRules): void {
  if (!rules || !['none', 'ask', 'auto'].includes(rules.start) || !['profile', 'read-only'].includes(rules.access)
    || !['project', 'stay', 'move', 'approval'].includes(rules.next) || rules.nextColumnId !== null && typeof rules.nextColumnId !== 'string'
    || rules.nextColumnId !== null && !['move', 'approval'].includes(rules.next)) throw new Error('Diese Regeln sind ungültig.');
  const agent = columnAgent(store, column);
  if (rules.start !== 'none' && !agent) throw new PhaseRuleRefused('agent', COLUMN_NEEDS_AGENT);
  if (rules.access === 'read-only' && agent && !canOnlyRead(agent.kind)) throw new PhaseRuleRefused('reader', readOnlyRefusal(agent.name));
  if (rules.next === 'move' && rules.access === 'read-only') throw new PhaseRuleRefused('reads', 'Wer nur liest, hinterlässt keine Änderung als Beleg. Wähle hier das Weitergehen mit deiner Freigabe.');
  // A next column that was deleted or sorted away does not stand in the way of the other rules.
  if (rules.next !== 'move' && rules.next !== 'approval' || rules.next === before.next && rules.nextColumnId === before.nextColumnId) return;
  const next = rules.nextColumnId ? store.column(rules.nextColumnId) : null;
  if (!next || next.projectId !== column.projectId || next.position <= column.position) throw new PhaseRuleRefused('next', 'Wähle als nächste Spalte eine, die weiter rechts liegt.');
  if (rules.next === 'approval') return;
  if (!safeReviewDestination(store, column.projectId, next.id)) throw new PhaseRuleRefused('unsafe', 'Von selbst geht keine Karte in die letzte Spalte oder in eine Spalte, die sofort einen Agenten startet.');
}

export const COLUMN_NEEDS_AGENT = 'Wähle für diese Spalte zuerst einen Agenten.';

export const readOnlyRefusal = (name: string) =>
  `Diese Spalte erlaubt nur Lesen. Bei „${name}“ kann Branchloom das nicht durchsetzen. Wähle einen Codex- oder Claude-Agenten oder ändere die Rechte der Spalte.`;

/** A rule does not work backwards, not even for a card that arrived in this very millisecond. */
function afterArrivals(db: Database.Database, columnId: string): string {
  const now = Date.now(), arrived = db.prepare('SELECT 1 FROM card_column_events WHERE to_column_id = ? AND recorded_at = ?').get(columnId, new Date(now).toISOString());
  return new Date(arrived ? now + 1 : now).toISOString();
}

/** Saves what later entries and runs do. Cards that are already in the column do not count as arrivals. `setBy` names a member who asked over the coordinator. */
export function setPhaseRules(store: StudioStore, input: { projectId: string; columnId: string; rules: PhaseRules; expected: PhaseRules }, setBy: string | null = null): PhaseRules {
  if (!input || typeof input.projectId !== 'string' || typeof input.columnId !== 'string') throw new Error('Diese Spalte ist nicht verfügbar.');
  return store.db.transaction(() => {
    const column = store.column(input.columnId), { rules } = input;
    if (column.projectId !== input.projectId) throw new Error('Die Spalte gehört nicht zum gewählten Projekt.');
    const before = phaseRules(store, column.id);
    if (!input.expected || !same(before, input.expected)) throw new Error('Die Regeln dieser Spalte wurden inzwischen geändert. Sieh sie dir noch einmal an.');
    checkPhaseRules(store, column, rules, before);
    // The same rules again are a confirmation when they rest.
    if (same(before, rules) && !rests(store.db, column.projectId, rowOf(store.db, column.id))) return before;
    const queue = store.projectQueue(column.projectId);
    const goesOn = rules.next !== before.next || rules.nextColumnId !== before.nextColumnId;
    if (queue.state === 'running' && (goesOn && columnNameKey(column.name) === 'to do'
      || [queue.templateWorkflowId, ...queueWorkflowIds(queue)].some(id => id && store.workflow(id).steps.some(step => step.columnId === column.id))))
      throw new PhaseRuleRefused('queue', 'Pausiere zuerst die Warteschlange. Ihr Ablauf nutzt diese Spalte.');
    if ((rules.start === 'auto') !== column.autoStart) store.updateColumn({ id: column.id, autoStart: rules.start === 'auto' });
    const since = rules.start !== 'ask' ? null : before.start === 'ask' ? rowOf(store.db, column.id)!.ask_since : afterArrivals(store.db, column.id);
    store.db.prepare(`INSERT INTO phase_rules (column_id, ask_since, access, next, next_column_id, revision, set_by) VALUES (?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(column_id) DO UPDATE SET ask_since = excluded.ask_since, access = excluded.access, next = excluded.next, next_column_id = excluded.next_column_id,
        revision = revision + 1, set_by = excluded.set_by`)
      .run(column.id, since, rules.access, rules.next, rules.nextColumnId, setBy);
    // Name, color and rules of a column share one version, so nobody saves over a rule they have not seen.
    store.db.prepare('UPDATE columns SET team_revision = team_revision + 1 WHERE id = ?').run(column.id);
    return phaseRules(store, column.id);
  }).immediate();
}

const unstarted = 'SELECT session_id FROM local_unstarted_sessions';
/** A run on the device of a member counts once that device took the card. A lapsed reservation never ran. */
export const taken = (run: string) => `${run}.state NOT IN ('cancelled','expired') AND (${run}.state <> 'reserved' OR ${run}.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;
/** The last run of card c since its arrival e, on this device or on the one of a member. */
const lastRun = `SELECT id FROM (
    SELECT s.id, s.started_at AS at, s.rowid AS seq FROM sessions s WHERE s.card_id = c.id AND s.id NOT IN (${unstarted}) AND (e.id IS NULL OR s.started_at >= e.recorded_at)
    UNION ALL SELECT m.id, m.created_at, m.rowid FROM team_member_runs m WHERE m.card_id = c.id AND ${taken('m')} AND (e.id IS NULL OR m.created_at >= e.recorded_at)
  ) ORDER BY at DESC, seq DESC LIMIT 1`;

/**
 * Cards that wait for the person, read from the saved moves and runs, so nothing can be offered twice.
 * A start waits when the card arrived since the rule was set and nothing ran since. Going on waits after a run that ended by itself.
 */
export const waitingCards = `SELECT c.id AS card_id, c.title, b.project_id, b.id AS column_id, b.name AS column_name, b.agent_id,
    CASE WHEN own.id IS NULL AND shared.id IS NULL THEN 'start' ELSE 'leave' END AS kind, e.id AS entry,
    COALESCE(own.ended_at, shared.updated_at, e.recorded_at) AS since, COALESCE(own.id, shared.id) AS session_id
  FROM phase_rules r JOIN columns b ON b.id = r.column_id JOIN cards c ON c.column_id = b.id
    LEFT JOIN card_column_events e ON e.rowid = (SELECT MAX(rowid) FROM card_column_events WHERE card_id = c.id)
    LEFT JOIN sessions own ON own.id = (${lastRun})
    LEFT JOIN team_member_runs shared ON shared.id = (${lastRun})
  WHERE (r.ask_since IS NOT NULL OR r.next = 'approval') AND c.archived_at IS NULL AND c.completed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM local_card_trash WHERE card_id = c.id) AND NOT EXISTS (SELECT 1 FROM card_references WHERE id = c.id)
    AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.card_id = c.id AND s.state = 'running' AND s.id NOT IN (${unstarted}))
    AND NOT EXISTS (SELECT 1 FROM team_member_runs m WHERE m.card_id = c.id AND m.state IN ('reserved','dispatching','running') AND ${taken('m')})
    AND NOT EXISTS (SELECT 1 FROM workflows w, json_each(w.card_ids_json) j WHERE w.project_id = b.project_id AND w.state IN ('running','paused') AND j.value = c.id)
    AND CASE WHEN own.id IS NULL AND shared.id IS NULL
      THEN b.auto_start = 0 AND (b.agent_id IS NOT NULL OR EXISTS (SELECT 1 FROM team_column_agents a WHERE a.column_id = b.id)) AND e.to_column_id = b.id AND e.recorded_at >= r.ask_since
      ELSE r.next = 'approval' AND (own.state = 'exited' AND own.exit_code = 0 OR shared.state = 'succeeded' AND shared.exit_code = 0) END`;

/** The last run of a card, whoever started it. */
export function latestCardRun(store: StudioStore, cardId: string): { id: string; startedAt: string; running: boolean; shared: boolean } | null {
  const own = store.latestSession(cardId), shared = store.db.prepare(`SELECT id, created_at AS startedAt, state IN ('reserved','dispatching','running') AS running
    FROM team_member_runs m WHERE card_id = ? AND ${taken('m')} ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(cardId) as { id: string; startedAt: string; running: number } | undefined;
  return shared && (!own || shared.startedAt > own.startedAt) ? { ...shared, running: shared.running === 1, shared: true }
    : own && { id: own.id, startedAt: own.startedAt, running: own.state === 'running', shared: false };
}

/** The runs an approval refers to, for shared cards in columns that want one. */
export function phaseRuns(store: StudioStore, projectId: string): Record<string, ReturnType<typeof latestCardRun>> {
  const cards = store.db.prepare(`SELECT c.id FROM cards c JOIN phase_rules r ON r.column_id = c.column_id AND r.next = 'approval'
    WHERE c.project_id = ? AND c.archived_at IS NULL AND EXISTS (SELECT 1 FROM team_projects t WHERE t.project_id = c.project_id)`).pluck().all(projectId) as string[];
  return Object.fromEntries(cards.map(id => [id, latestCardRun(store, id)]));
}

export function phaseWaits(store: StudioStore, projectId: string): Record<string, PhaseWait> {
  const rows = store.db.prepare(`SELECT * FROM (${waitingCards}) WHERE project_id = ?`).all(projectId) as Array<{
    card_id: string; column_id: string; agent_id: string | null; kind: PhaseWait['kind']; entry: string; since: string; session_id: string }>;
  const fixed = rows.length ? cardAgentChoices(store.db, projectId) : {};
  return Object.fromEntries(rows.map(row => [row.card_id, { columnId: row.column_id, since: row.since,
    ...(row.kind === 'start' ? { kind: 'start', entry: row.entry, agentId: fixed[row.card_id]?.agentId ?? row.agent_id ?? '' } : { kind: 'leave', sessionId: row.session_id }) }]));
}

/** Cards of a workflow that its current step would take on although their column wants an approval. */
export const workflowLeaves = `SELECT 1 FROM json_each(w.card_ids_json) j JOIN cards c ON c.id = j.value
  JOIN phase_rules r ON r.column_id = c.column_id AND r.next = 'approval' JOIN columns a ON a.id = c.column_id
  JOIN columns b ON b.id = json_extract(w.steps_json, '$[' || w.current_step || '].columnId')
  WHERE b.position > a.position`;

const leaves = (store: StudioStore, fromId: string, toId: string) =>
  phaseRules(store, fromId).next === 'approval' && store.column(toId).position > store.column(fromId).position;

/** A step asks for approval itself, or because a card would leave a column that wants one. */
export function stepNeedsApproval(store: StudioStore, flow: Pick<Workflow, 'id' | 'steps' | 'currentStep'>, index = flow.currentStep): boolean {
  const step = flow.steps[index];
  if (!step || step.requireApproval) return Boolean(step);
  if (index > flow.currentStep) return leaves(store, flow.steps[index - 1]!.columnId, step.columnId);
  return Boolean(store.db.prepare(`SELECT 1 FROM workflows w WHERE w.id = ? AND EXISTS (${workflowLeaves})`).get(flow.id));
}

/** The text is for the person at this device. Everybody else gets the reason in their own language. */
export class PhaseApprovalRefused extends Error {
  constructor(readonly reason: 'missing' | 'running' | 'changed', message: string) { super(message); }
}

/** Moving a card is no approval. It needs the person's own, for exactly the state they saw. */
export function requirePhaseApproval(store: StudioStore, card: Card, to: Column, approval?: PhaseApproval): void {
  if (!leaves(store, card.columnId, to.id)) return;
  if (!approval) {
    // A running workflow checked the approval of its step before it moves the card there.
    if (store.db.prepare(`SELECT 1 FROM workflows w, json_each(w.card_ids_json) j WHERE w.project_id = ? AND w.state = 'running' AND j.value = ?
      AND json_extract(w.steps_json, '$[' || w.current_step || '].columnId') = ?`).get(card.projectId, card.id, to.id)) return;
    throw new PhaseApprovalRefused('missing', `Aus „${store.column(card.columnId).name}“ geht „${card.title}“ nur mit deiner Freigabe weiter. Gib sie an der Karte frei.`);
  }
  const latest = latestCardRun(store, card.id);
  if (latest?.running) throw new PhaseApprovalRefused('running', 'Der Agent arbeitet noch an dieser Karte.');
  // A board shows the last 200 runs. Without one of this card the person can only have seen that it is older than those.
  const hidden = latest && !latest.shared && approval.sessionId === null && store.db.prepare('SELECT 1 FROM sessions WHERE project_id = ? AND started_at > ? LIMIT 1 OFFSET 199').get(card.projectId, latest.startedAt);
  if (approval.cardUpdatedAt !== card.updatedAt || !hidden && approval.sessionId !== (latest?.id ?? null)) throw new PhaseApprovalRefused('changed', 'Die Karte wurde seit dem Öffnen geändert. Sieh sie dir noch einmal an.');
}
