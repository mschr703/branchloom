import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { StudioStore } from './store';
import { requireTeamProjectCapability } from './team-workspace';
import type { TeamProjectMessage, TeamProjectMessageResult } from '../shared/team-project-discussion';
import { isManagerQuestion } from '../shared/team-project-discussion';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const MAX_MESSAGES_PER_PROJECT = 5_000;
const MAX_VISIBLE_MESSAGES = 100;

export type MessageRow = { id: string; project_id: string; mutation_id: string; author_id: string;
  manager_question_id: string | null; manager_answer_id?: string | null;
  author_name: string; body: string; topic_card_id: string | null; created_at: string; workspace_id: string };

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
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS team_project_messages_one_answer
    ON team_project_messages(manager_question_id) WHERE manager_question_id IS NOT NULL;`);
  db.exec(`CREATE INDEX IF NOT EXISTS team_project_messages_by_topic
    ON team_project_messages(project_id, topic_card_id, created_at, id);`);
}

export function projectMessage(row: MessageRow): TeamProjectMessage {
  return { id: row.id, projectId: row.project_id, mutationId: row.mutation_id,
    authorId: row.author_id, authorName: row.author_name, body: row.body,
    topicCardId: row.topic_card_id, createdAt: row.created_at,
    ...(row.manager_question_id ? { managerQuestionId: row.manager_question_id }
      : isManagerQuestion(row.body) ? { managerAnswerId: row.manager_answer_id ?? null } : {}) };
}

export function validBody(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 2_000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))
    throw new Error('Invalid team project message.');
  return value.trim();
}

/** Current project access is checked on each read, including after revocation. */
export function listTeamProjectMessages(store: StudioStore, input: { credential: string; projectId: string;
  topicCardId?: string | null }): TeamProjectMessage[] {
  if (!UUID.test(input.projectId) || (input.topicCardId != null && !UUID.test(input.topicCardId)))
    throw new Error('Invalid team project message.');
  requireTeamProjectCapability(store.db, input.credential, input.projectId, 'read');
  const topicFilter = input.topicCardId === undefined ? '' : ' AND topic_card_id IS ?';
  const rows = store.db.prepare(`SELECT m.*, (SELECT a.id FROM team_project_messages a WHERE a.manager_question_id = m.id
      AND a.project_id=m.project_id AND a.workspace_id=m.workspace_id AND a.topic_card_id IS m.topic_card_id) AS manager_answer_id
    FROM team_project_messages m WHERE project_id = ?${topicFilter}
    ORDER BY created_at DESC, rowid DESC LIMIT ?`).all(input.projectId,
      ...(input.topicCardId === undefined ? [] : [input.topicCardId]), MAX_VISIBLE_MESSAGES) as MessageRow[];
  return rows.reverse().map(projectMessage);
}

/** A retry can return its original receipt, but cannot change the actor, project or text. */
export function postTeamProjectMessage(store: StudioStore, input: { credential: string; projectId: string;
  mutationId: string; body: unknown; topicCardId?: string | null }): TeamProjectMessageResult {
  if (!UUID.test(input.projectId) || !UUID.test(input.mutationId) ||
    (input.topicCardId != null && !UUID.test(input.topicCardId)))
    throw new Error('Invalid team project message.');
  const topicCardId = input.topicCardId ?? null;
  const body = validBody(input.body);
  const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'edit_draft');
  return store.db.transaction(() => {
    const old = store.db.prepare(`SELECT m.*, (SELECT a.id FROM team_project_messages a WHERE a.manager_question_id=m.id
        AND a.project_id=m.project_id AND a.workspace_id=m.workspace_id AND a.topic_card_id IS m.topic_card_id) AS manager_answer_id
      FROM team_project_messages m WHERE workspace_id = ? AND mutation_id = ?`)
      .get(actor.workspaceId, input.mutationId) as MessageRow | undefined;
    if (old) {
      if (old.manager_question_id || old.project_id !== input.projectId || old.author_id !== actor.id || old.body !== body ||
        old.topic_card_id !== topicCardId)
        throw new Error('Team project message mutation already used for another command.');
      return { message: projectMessage(old), repeated: true };
    }
    if (topicCardId && !store.db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ?')
      .get(topicCardId, input.projectId)) throw new Error('Invalid team project message topic.');
    const count = (store.db.prepare('SELECT COUNT(*) AS count FROM team_project_messages WHERE project_id = ?')
      .get(input.projectId) as { count: number }).count;
    if (count >= MAX_MESSAGES_PER_PROJECT) throw new Error('Team project discussion is full.');
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    store.db.prepare(`INSERT INTO team_project_messages (id, workspace_id, project_id, mutation_id, author_id,
      author_name, body, topic_card_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, actor.workspaceId, input.projectId, input.mutationId, actor.id, actor.displayName, body, topicCardId, createdAt);
    return { message: { id, projectId: input.projectId, mutationId: input.mutationId,
      authorId: actor.id, authorName: actor.displayName, body, topicCardId, createdAt,
      ...(isManagerQuestion(body) ? { managerAnswerId: null } : {}) }, repeated: false };
  })();
}
