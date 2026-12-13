import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { TEAM_AGREEMENT_LIMIT, TEAM_CARD_LIMIT, TEAM_MESSAGE_LIMIT, type TeamCoordinationGroup,
  type TeamCoordinationMessage, type TeamCoordinationPost, type TeamCoordinationRef, type TeamCoordinationSave,
  type TeamCoordinationSnapshot, type TeamCoordinationTarget, type TeamRunCoordinationTarget } from '../shared/team-coordination';
import { scanModelContext, sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import { containsKnownCredential } from './team-member-content-scan';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

type Auth = { credential: string };
type LocalPost = Omit<TeamCoordinationPost, 'deviceId'>;
type Planning = { title: string; description: string; planning_area: string | null; next_step: string | null };
const MAX_MESSAGES = 20;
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
  CREATE INDEX IF NOT EXISTS idx_coordination_messages ON team_coordination_messages(group_id, revision);`);
}

function sensitive(text: string): boolean {
  return scanModelContext([{ field: 'Team', text }]).length > 0 || containsKnownCredential(text)
    || /(?:passw(?:ord|ort|d)|kennwort|\bpwd|api[_-]?key|token|secret)["']?\s*(?:[:=]|ist\b|is\b)\s*\S|\bbearer\s+\S/i.test(text)
    || /(?:^|[^a-z0-9_-])[a-z0-9_-]{43}(?![a-z0-9_-])/i.test(text)
    || /\b[a-z][a-z0-9+.-]*:\/\/[^\s/]+:[^\s/]+@/i.test(text);
}

export function checkedCoordinationText(value: unknown, limit: number): string {
  if (typeof value !== 'string' || value.length > limit || !value.trim() || forbiddenControls.test(value)) throw new Error(INVALID);
  if (sensitive(value)) throw new Error('Team coordination contains sensitive content.');
  return value.trim().replace(/\r\n/g, '\n');
}

function planHash(card: Planning): string {
  return createHash('sha256').update(JSON.stringify([card.title, card.description, card.planning_area, card.next_step])).digest('hex');
}

function target(input: TeamCoordinationTarget): TeamCoordinationTarget {
  if (!input || ![input.workspaceId, input.projectId, input.cardId].every(uuid)) throw new Error(INVALID);
  return { workspaceId: input.workspaceId, projectId: input.projectId, cardId: input.cardId };
}

/** Host-only lookup. Only the title projection crosses the project boundary, never a peer's brief. */
export function coordinationForCard(store: StudioStore, cardId: string): TeamCoordinationGroup | null {
  const group = store.db.prepare(`SELECT g.id, g.revision, g.agreement, g.updated_at AS updatedAt, g.project_id
    FROM team_coordination_cards link JOIN team_coordination_groups g ON g.id = link.group_id
    JOIN team_projects p ON p.project_id = g.project_id AND p.workspace_id = g.workspace_id
    JOIN cards c ON c.id = link.card_id AND c.project_id = g.project_id WHERE link.card_id = ?`)
    .get(cardId) as Pick<TeamCoordinationGroup, 'id' | 'revision' | 'agreement' | 'updatedAt'> & { project_id: string } | undefined;
  if (!group) return null;
  const rows = store.db.prepare(`SELECT link.card_id, link.plan_hash, c.title, c.description, c.planning_area, c.next_step, c.archived_at
    FROM team_coordination_cards link LEFT JOIN cards c ON c.id = link.card_id AND c.project_id = ?
    WHERE link.group_id = ? ORDER BY link.position LIMIT ?`).all(group.project_id, group.id, TEAM_CARD_LIMIT) as Array<
      Planning & { card_id: string; plan_hash: string; archived_at: string | null }>;
  const cards = rows.map((row) => {
    const active = row.title !== null && row.archived_at === null;
    const title = !active ? 'Karte entfernt' : forbiddenControls.test(row.title) || sensitive(row.title)
      ? '[Sensitive title hidden]' : sharedTeamTitle(row.title);
    return { id: row.card_id, title, active, changed: !active || planHash(row) !== row.plan_hash };
  });
  const messages = store.db.prepare(`SELECT id, card_id AS cardId, run_id AS runId, kind, reply_to AS replyTo, text, created_at AS createdAt
    FROM team_coordination_messages WHERE group_id = ? AND revision = ? ORDER BY rowid LIMIT ?`)
    .all(group.id, group.revision, MAX_MESSAGES) as TeamCoordinationMessage[];
  let stale = cards.length < 2 || cards.some((card) => card.changed);
  // An older backup may predate a sensitivity check. Permit review and removal, never send it to a run.
  const projectText = (text: string, limit: number) => {
    try { return checkedCoordinationText(text, limit); }
    catch { stale = true; return '[Inhalt ausgeblendet]'; }
  };
  const agreement = projectText(group.agreement, TEAM_AGREEMENT_LIMIT);
  for (const message of messages) message.text = projectText(message.text, TEAM_MESSAGE_LIMIT);
  return { id: group.id, revision: group.revision, agreement, updatedAt: group.updatedAt, stale, cards, messages };
}

function openQuestions(messages: TeamCoordinationMessage[]) {
  const answered = new Set(messages.map((message) => message.replyTo));
  return messages.filter((message) => message.kind === 'question' && !answered.has(message.id));
}

/** Recheck the approved version immediately before spawning. A new run can still answer open questions. */
export function recordTeamCoordinationLaunch(store: StudioStore, cardId: string, sessionId: string,
  group: TeamCoordinationRef | null): void {
  store.db.transaction(() => {
    const current = coordinationForCard(store, cardId);
    if (current?.stale || current?.id !== group?.id || current?.revision !== group?.revision)
      throw new Error('Die Team-Absprache hat sich geändert. Bitte vor dem Start erneut prüfen.');
    if (!current) return;
    const running = store.db.prepare(`SELECT 1 FROM sessions s JOIN cards c ON c.id = s.card_id AND c.project_id = s.project_id
      WHERE s.id = ? AND s.card_id = ? AND s.state = 'running' AND s.ended_at IS NULL`).get(sessionId, cardId);
    if (!running) throw new Error('Der Kartenlauf für die Team-Absprache ist nicht aktiv.');
    store.db.prepare('INSERT INTO team_coordination_launches (session_id, group_id, revision) VALUES (?, ?, ?)')
      .run(sessionId, current.id, current.revision);
  }).immediate();
}

/** Omitting the session checks the current plan. Explicit null means there is no launch evidence. */
export function teamCoordinationBlocker(store: StudioStore, cardId: string, sessionId?: string | null): string | null {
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
    return group && openQuestions(group.messages).length ? 'In der Team-Absprache sind noch Fragen offen.' : null;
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
  return { ...scope, canManage, locked, group };
}

function busyCards(db: Database.Database, ids: Set<string>): boolean {
  const busy = db.prepare(`SELECT 1 FROM sessions WHERE card_id = ? AND state = 'running'
    UNION ALL SELECT 1 FROM team_member_runs WHERE card_id = ? AND
      (state IN ('running','dispatching') OR (state = 'reserved' AND expires_at > ?))
    UNION ALL SELECT 1 FROM team_agent_launches WHERE card_id = ? AND state IN ('pending','dispatching') LIMIT 1`);
  const now = new Date().toISOString();
  for (const id of ids) if (busy.get(id, id, now, id)) return true;
  return false;
}

export function saveTeamCoordination(store: StudioStore, input: TeamCoordinationSave & Auth): TeamCoordinationSnapshot {
  const scope = target(input);
  const { cardIds, groupId, expectedRevision, remove = false } = input;
  if (typeof remove !== 'boolean' || !Array.isArray(cardIds) || cardIds.length > TEAM_CARD_LIMIT ||
    !Array.from(cardIds).every(uuid) || new Set(cardIds).size !== cardIds.length ||
    !Number.isSafeInteger(expectedRevision) || (groupId === null ? expectedRevision !== 0 : !uuid(groupId) || expectedRevision < 1) ||
    (remove ? !groupId || cardIds.length !== 0 || input.agreement !== '' : cardIds.length < 2 || !cardIds.includes(scope.cardId)))
    throw new Error(INVALID);
  const agreement = remove ? '' : checkedCoordinationText(input.agreement, TEAM_AGREEMENT_LIMIT);
  const db = store.db;
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, input.credential, scope.projectId, 'accept_plan');
    const before = teamCoordination(store, input);
    if (!before.canManage) throw new Error(DENIED);
    if ((before.group?.id ?? null) !== groupId || (before.group?.revision ?? 0) !== expectedRevision) throw new Error(CHANGED);
    if (before.locked || busyCards(db, new Set(cardIds))) throw new Error(LOCKED);
    if (remove) {
      db.prepare('DELETE FROM team_coordination_groups WHERE id = ?').run(groupId);
      return { ...before, group: null };
    }
    const lookup = db.prepare(`SELECT c.title, c.description, c.planning_area, c.next_step, link.group_id
      FROM cards c LEFT JOIN team_coordination_cards link ON link.card_id = c.id
      WHERE c.project_id = ? AND c.id = ? AND c.archived_at IS NULL`);
    const hashes = cardIds.map((id) => {
      const card = lookup.get(scope.projectId, id) as (Planning & { group_id: string | null }) | undefined;
      if (!card || (card.group_id !== null && card.group_id !== groupId)) throw new Error(CHANGED);
      return planHash(card);
    });
    const id = groupId ?? randomUUID();
    db.prepare(`INSERT INTO team_coordination_groups (id, workspace_id, project_id, revision, agreement, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision,
      agreement = excluded.agreement, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(id, scope.workspaceId, scope.projectId, expectedRevision + 1, agreement, actor.id, new Date().toISOString());
    db.prepare('DELETE FROM team_coordination_cards WHERE group_id = ?').run(id);
    const link = db.prepare('INSERT INTO team_coordination_cards (card_id, group_id, position, plan_hash) VALUES (?, ?, ?, ?)');
    cardIds.forEach((cardId, position) => link.run(cardId, id, position, hashes[position]));
    return { ...before, group: coordinationForCard(store, scope.cardId) };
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
  if (group.messages.length + open.length + (kind === 'question' ? 2 : kind === 'note' ? 1 : 0) > MAX_MESSAGES)
    throw new Error('Team coordination message limit reached.');
  const message: TeamCoordinationMessage = { id: randomUUID(), cardId: input.cardId, runId, kind, replyTo: replyTo ?? null,
    text, createdAt: new Date().toISOString() };
  store.db.prepare(`INSERT INTO team_coordination_messages
    (id, group_id, revision, mutation_id, card_id, run_id, origin, kind, reply_to, text, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(message.id, groupId, revision, mutationId, input.cardId, runId,
    origin, kind, message.replyTo, text, message.createdAt);
  return { ...group, messages: [...group.messages, message] };
}

export function readTeamRunCoordination(store: StudioStore, input: TeamRunCoordinationTarget & Auth): TeamCoordinationSnapshot {
  const scope = target(input);
  if (![input.deviceId, input.runId, input.groupId].every(uuid) || !Number.isSafeInteger(input.revision) || input.revision < 1)
    throw new Error(INVALID);
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, input.credential, scope.projectId, 'start_agent');
    if (actor.workspaceId !== scope.workspaceId || !store.db.prepare(`SELECT 1 FROM team_member_runs
      WHERE id = ? AND workspace_id = ? AND project_id = ? AND card_id = ? AND actor_id = ? AND device_id = ?
      AND state IN ('dispatching','running') AND stop_requested_at IS NULL`)
      .get(input.runId, scope.workspaceId, scope.projectId, scope.cardId, actor.id, input.deviceId)) throw new Error(DENIED);
    const snapshot = teamCoordination(store, input);
    if (!snapshot.group || snapshot.group.id !== input.groupId || snapshot.group.revision !== input.revision || snapshot.group.stale)
      throw new Error(CHANGED);
    return snapshot;
  })();
}

export function postTeamCoordination(store: StudioStore, input: TeamCoordinationPost & Auth): TeamCoordinationSnapshot {
  return store.db.transaction(() => {
    const before = readTeamRunCoordination(store, input);
    return { ...before, group: append(store, input, 'member', before.group) };
  }).immediate();
}

/** Local bridge only. A member must never select this path through IPC or HTTP. */
export function postLocalCoordination(store: StudioStore, input: LocalPost): TeamCoordinationGroup {
  const scope = target(input);
  if (!uuid(input.runId)) throw new Error(INVALID);
  return store.db.transaction(() => {
    if (!store.db.prepare(`SELECT 1 FROM sessions s JOIN team_projects p ON p.project_id = s.project_id
      WHERE s.id = ? AND s.project_id = ? AND s.card_id = ? AND p.workspace_id = ?
      AND s.state = 'running' AND s.ended_at IS NULL`).get(input.runId, scope.projectId, scope.cardId, scope.workspaceId))
      throw new Error(DENIED);
    return append(store, input, 'local', coordinationForCard(store, scope.cardId));
  }).immediate();
}
