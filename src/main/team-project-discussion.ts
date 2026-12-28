import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { StudioStore } from './store';
import { mayOpenDescriptions } from './team-manager-descriptions';
import { READ_DESCRIPTION } from './team-card-brief';
import { requireTeamProjectCapability } from './team-workspace';
import { sharedTeamTitle } from './sensitive-content';
import type { TeamProjectMessage, TeamProjectMessageResult } from '../shared/team-project-discussion';
import { isManagerQuestion, markedForOwner, MAX_DISCUSSION_CARDS, MAX_DISCUSSION_CATALOG_BYTES } from '../shared/team-project-discussion';
import { guardTopicDecision, teamDecisionMessages } from './team-decision-messages';
import { readDecisionPost } from '../shared/team-decision';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const MAX_MESSAGES_PER_PROJECT = 5_000;
const MAX_VISIBLE_MESSAGES = 100;

export type MessageRow = { id: string; project_id: string; mutation_id: string; author_id: string;
  manager_question_id: string | null; manager_answer_id?: string | null;
  author_name: string; body: string; protected_body: string | null; topic_card_id: string | null; created_at: string; workspace_id: string; decides?: number | null };

/** Stands in the public column of a protected message. An older version and a reader without the right find nothing else. */
export const PROTECTED_MESSAGE_NOTICE = 'Diese Nachricht wurde mit Kartenbeschreibungen erstellt. ' +
  'Den Text zeigt eine aktuelle Version von Branchloom nur Mitgliedern, die Agenten starten dürfen.';

export function installTeamProjectDiscussion(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_project_messages (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    mutation_id TEXT NOT NULL,
    author_id TEXT NOT NULL REFERENCES team_members(id),
    author_name TEXT NOT NULL,
    body TEXT NOT NULL,
    topic_card_id TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(workspace_id, mutation_id));
    CREATE INDEX IF NOT EXISTS team_project_messages_by_project
      ON team_project_messages(project_id, created_at, id);`);
  const columns = db.pragma('table_info(team_project_messages)') as Array<{ name: string }>;
  if (!columns.some((column) => column.name === 'topic_card_id'))
    db.exec('ALTER TABLE team_project_messages ADD COLUMN topic_card_id TEXT');
  if (!columns.some(column => column.name === 'manager_question_id'))
    db.exec('ALTER TABLE team_project_messages ADD COLUMN manager_question_id TEXT REFERENCES team_project_messages(id) ON DELETE SET NULL');
  if (!columns.some(column => column.name === 'protected_body'))
    db.exec('ALTER TABLE team_project_messages ADD COLUMN protected_body TEXT');
  // Whether the author could decide for the team when they wrote it. Unknown for messages from before.
  if (!columns.some(column => column.name === 'decides'))
    db.exec('ALTER TABLE team_project_messages ADD COLUMN decides INTEGER');
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS team_project_messages_one_answer
    ON team_project_messages(manager_question_id) WHERE manager_question_id IS NOT NULL;`);
  db.exec(`CREATE INDEX IF NOT EXISTS team_project_messages_by_topic
    ON team_project_messages(project_id, topic_card_id, created_at, id);`);
}

/** `allowed` is the current right of this reader, decided anew at every read. */
export function projectMessage(row: MessageRow, allowed: boolean): TeamProjectMessage {
  return { id: row.id, projectId: row.project_id, mutationId: row.mutation_id,
    authorId: row.author_id, authorName: row.author_name, body: row.body,
    topicCardId: row.topic_card_id, createdAt: row.created_at,
    ...(row.decides != null && !row.topic_card_id && readDecisionPost(row.body) && { decides: row.decides === 1 }),
    ...(row.protected_body !== null && { usesDescriptions: true as const, ...(allowed && { protectedBody: row.protected_body }) }),
    ...(row.manager_question_id ? { managerQuestionId: row.manager_question_id }
      : isManagerQuestion(row.body) ? { managerAnswerId: row.manager_answer_id ?? null } : {}) };
}

export function validBody(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 2_000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))
    throw new Error('Invalid team project message.');
  return value.trim();
}

/** The two columns of a new message. A protected text needs the right to open descriptions, also for its author. */
export function messageText(store: StudioStore, input: { credential: string; projectId: string; body?: unknown; protectedBody?: unknown }):
  { body: string; protectedBody: string | null } {
  if (input.protectedBody === undefined) return { body: validBody(input.body), protectedBody: null };
  const protectedBody = validBody(input.protectedBody);
  // A question to the manager is always public. Hidden behind the notice nobody would find it.
  if (input.body !== undefined || markedForOwner(protectedBody)) throw new Error('Invalid team project message.');
  requireTeamProjectCapability(store.db, input.credential, input.projectId, READ_DESCRIPTION);
  return { body: PROTECTED_MESSAGE_NOTICE, protectedBody };
}

/** Current project access is checked on each read, including after revocation. */
export function listTeamProjectMessages(store: StudioStore, input: { credential: string; projectId: string;
  topicCardId?: string | null }): TeamProjectMessage[] {
  if (!UUID.test(input.projectId) || (input.topicCardId != null && !UUID.test(input.topicCardId)))
    throw new Error('Invalid team project message.');
  const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'read');
  const allowed = mayOpenDescriptions(store.db, actor.id, input.projectId);
  const topicFilter = input.topicCardId === undefined ? '' : ' AND topic_card_id IS ?';
  const rows = store.db.prepare(`SELECT m.*, (SELECT a.id FROM team_project_messages a WHERE a.manager_question_id = m.id
      AND a.project_id=m.project_id AND a.workspace_id=m.workspace_id AND a.topic_card_id IS m.topic_card_id) AS manager_answer_id
    FROM team_project_messages m WHERE project_id = ?${topicFilter}
    ORDER BY created_at DESC, rowid DESC LIMIT ?`).all(input.projectId,
      ...(input.topicCardId === undefined ? [] : [input.topicCardId]), MAX_VISIBLE_MESSAGES) as MessageRow[];
  return rows.reverse().map(row => projectMessage(row, allowed));
}

export function listTeamDecisionMessages(store: StudioStore, input: { credential: string; projectId: string }): TeamProjectMessage[] {
  requireTeamProjectCapability(store.db, input.credential, input.projectId, 'read');
  return teamDecisionMessages(store.db, input.projectId);
}

/** Only shared conversations on visible cards. The separate picker needs titles, never message or task bodies. */
export function listTeamDiscussionTopics(store: StudioStore, input: { credential: string; projectId: string }, knownVersion?: string) {
  const { workspaceId, id } = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'read');
  const topicCardIds = store.db.prepare(`WITH activity AS (
      SELECT topic_card_id, created_at, rowid AS seq FROM team_project_messages
        WHERE project_id = @projectId AND workspace_id = @workspaceId AND topic_card_id IS NOT NULL
      UNION ALL
      SELECT topic_card_id, created_at, rowid AS seq FROM team_manager_replies
        WHERE project_id = @projectId AND workspace_id = @workspaceId AND topic_card_id IS NOT NULL
    )
    SELECT c.id FROM activity JOIN cards c ON c.id = activity.topic_card_id
    WHERE c.project_id = @projectId AND c.archived_at IS NULL
    GROUP BY c.id ORDER BY MAX(activity.created_at) DESC, MAX(activity.seq) DESC, c.id
    LIMIT @limit`).pluck().all({ projectId: input.projectId, workspaceId, limit: MAX_MESSAGES_PER_PROJECT }) as string[];
  const cards: Array<{ id: string; title: string }> = [];
  let bytes = 2, truncated = false;
  const rows = store.db.prepare(`SELECT id, title FROM cards
    WHERE project_id = ? AND archived_at IS NULL ORDER BY column_id, position, created_at, id LIMIT ?`)
    .iterate(input.projectId, MAX_DISCUSSION_CARDS + 1) as Iterable<{ id: string; title: string }>;
  for (const row of rows) {
    const card = { id: row.id, title: sharedTeamTitle(row.title) };
    bytes += Buffer.byteLength(JSON.stringify(card)) + 1;
    if (cards.length >= MAX_DISCUSSION_CARDS || bytes > MAX_DISCUSSION_CATALOG_BYTES) { truncated = true; break; }
    cards.push(card);
  }
  const version = createHash('sha256').update(JSON.stringify([workspaceId, id, input.projectId, truncated, cards])).digest('hex');
  return { topicCardIds, topicCatalog: { version, truncated, ...(version !== knownVersion && { cards }) } };
}

/** A retry can return its original receipt, but cannot change the actor, project or text. */
export function postTeamProjectMessage(store: StudioStore, input: { credential: string; projectId: string;
  mutationId: string; body?: unknown; protectedBody?: unknown; topicCardId?: string | null }): TeamProjectMessageResult {
  if (!UUID.test(input.projectId) || !UUID.test(input.mutationId) ||
    (input.topicCardId != null && !UUID.test(input.topicCardId)))
    throw new Error('Invalid team project message.');
  const topicCardId = input.topicCardId ?? null;
  return store.db.transaction(() => {
    const { body, protectedBody } = messageText(store, input);
    const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'edit_draft');
    const old = store.db.prepare(`SELECT m.*, (SELECT a.id FROM team_project_messages a WHERE a.manager_question_id=m.id
        AND a.project_id=m.project_id AND a.workspace_id=m.workspace_id AND a.topic_card_id IS m.topic_card_id) AS manager_answer_id
      FROM team_project_messages m WHERE workspace_id = ? AND mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as MessageRow | undefined;
    if (old) {
      if (old.manager_question_id || old.project_id !== input.projectId || old.author_id !== actor.id || old.body !== body ||
        old.protected_body !== protectedBody || old.topic_card_id !== topicCardId)
        throw new Error('Team project message mutation already used for another command.');
      return { message: projectMessage(old, true), repeated: true };
    }
    if (topicCardId && !store.db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ?')
      .get(topicCardId, input.projectId)) throw new Error('Invalid team project message topic.');
    const decides = actor.role === 'owner' || actor.role === 'admin';
    if (decides && !topicCardId) guardTopicDecision(store.db, input.projectId, body);
    return { message: insertProjectMessage(store.db, actor, input.projectId, input.mutationId, body, protectedBody, topicCardId, decides), repeated: false };
  }).immediate();
}

/** Called inside the transaction that established the author's rights. */
export function insertProjectMessage(db: Database.Database, actor: { id: string; workspaceId: string; displayName: string },
  projectId: string, mutationId: string, body: string, protectedBody: string | null, topicCardId: string | null, decides: boolean): TeamProjectMessage {
  const count = db.prepare('SELECT COUNT(*) FROM team_project_messages WHERE project_id = ?').pluck().get(projectId) as number;
  if (count >= MAX_MESSAGES_PER_PROJECT) throw new Error('Team project discussion is full.');
  const id = randomUUID(), createdAt = new Date().toISOString();
  db.prepare(`INSERT INTO team_project_messages (id, workspace_id, project_id, mutation_id, author_id,
    author_name, body, protected_body, topic_card_id, created_at, decides) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id, actor.workspaceId, projectId, mutationId, actor.id, actor.displayName, body, protectedBody, topicCardId, createdAt, decides ? 1 : 0);
  return { id, projectId, mutationId, authorId: actor.id, authorName: actor.displayName, body, topicCardId, createdAt,
    ...(!topicCardId && readDecisionPost(body) && { decides }),
    ...(protectedBody !== null && { usesDescriptions: true as const, protectedBody }),
    ...(isManagerQuestion(body) ? { managerAnswerId: null } : {}) };
}
