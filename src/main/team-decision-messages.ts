import type Database from 'better-sqlite3';
import { DECISION_STARTS, readDecisionPost } from '../shared/team-decision';
import { topicKey } from '../shared/team-decision-topics';
import { MAX_DISCUSSION_DECISIONS, type TeamProjectMessage } from '../shared/team-project-discussion';

/** A decision of the team is a message in its chat, so the server vouches for the person and the time. This device only keeps
 * what it saw, for servers that hand out nothing but the newest messages, and the drafts of its manager. */
export function installTeamDecisions(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_decisions_seen (
    scope TEXT NOT NULL, message_id TEXT NOT NULL, author_id TEXT NOT NULL, author_name TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY (scope, message_id)
  );
  CREATE TABLE IF NOT EXISTS team_decision_drafts (
    id TEXT PRIMARY KEY, scope TEXT NOT NULL, answer TEXT NOT NULL, author TEXT, body TEXT NOT NULL, reason TEXT NOT NULL, words TEXT NOT NULL,
    replaces_json TEXT NOT NULL, cards_json TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','kept','dismissed')), created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS team_decision_drafts_scope ON team_decision_drafts(scope, state);
  CREATE TABLE IF NOT EXISTS team_decision_rules (
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    topic_key TEXT NOT NULL, topic TEXT NOT NULL, id TEXT NOT NULL UNIQUE, members_json TEXT NOT NULL,
    PRIMARY KEY (project_id, topic_key)
  );
  CREATE TABLE IF NOT EXISTS team_decision_questions (
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    id TEXT PRIMARY KEY, topic TEXT NOT NULL, rule TEXT NOT NULL, question TEXT NOT NULL, question_key TEXT NOT NULL,
    options_json TEXT NOT NULL, replaces TEXT, superseded INTEGER NOT NULL DEFAULT 0,
    decision TEXT UNIQUE REFERENCES team_project_messages(id) ON DELETE CASCADE
  );
  CREATE UNIQUE INDEX IF NOT EXISTS team_decision_question_current
    ON team_decision_questions(project_id, question_key) WHERE superseded = 0;
  CREATE TABLE IF NOT EXISTS team_topic_delegations (
    rule_id TEXT PRIMARY KEY REFERENCES team_decision_rules(id) ON UPDATE CASCADE ON DELETE CASCADE,
    owner_id TEXT NOT NULL, owner_revision INTEGER NOT NULL, immediately INTEGER NOT NULL, minutes INTEGER
  );
  CREATE TABLE IF NOT EXISTS team_technical_decisions (
    question_id TEXT PRIMARY KEY REFERENCES team_decision_questions(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL, evidence TEXT NOT NULL, members TEXT NOT NULL,
    opened INTEGER NOT NULL, due INTEGER, state TEXT NOT NULL, UNIQUE(group_id,evidence)
  );
  CREATE TABLE IF NOT EXISTS team_conflicts (
    group_id TEXT PRIMARY KEY REFERENCES team_coordination_groups(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, first_id TEXT NOT NULL, second_id TEXT NOT NULL,
    question_id TEXT UNIQUE REFERENCES team_decision_questions(id), stamp TEXT, other_topic TEXT, other_rule TEXT,
    revise INTEGER NOT NULL DEFAULT 0
  );
  CREATE TRIGGER IF NOT EXISTS retire_team_conflict BEFORE UPDATE OF revision ON team_coordination_groups
    WHEN OLD.revision<>NEW.revision BEGIN
      UPDATE team_decision_questions SET superseded=1 WHERE decision IS NULL AND id IN (
        SELECT question_id FROM team_conflicts WHERE group_id=OLD.id);
      DELETE FROM team_conflicts WHERE group_id=OLD.id;
    END;
  CREATE TRIGGER IF NOT EXISTS remove_team_conflict BEFORE DELETE ON team_coordination_groups BEGIN
    UPDATE team_decision_questions SET superseded=1 WHERE decision IS NULL AND id IN (
      SELECT question_id FROM team_conflicts WHERE group_id=OLD.id);
  END;`);
}

/** Free-form chat, including earlier clients, cannot take back or replace an assigned decision. */
export function guardTopicDecision(db: Database.Database, projectId: string, body: string): void {
  const post = readDecisionPost(body);
  if (!post) return;
  if (post.kind === 'decided' && post.what.includes(' · ')) {
    const text = topicKey(post.what);
    const rows = db.prepare('SELECT topic, question_key FROM team_decision_questions WHERE project_id = ?')
      .iterate(projectId) as Iterable<{ topic: string; question_key: string }>;
    for (const row of rows) if (text.startsWith(topicKey(row.topic) + ' · ' + row.question_key + ' — ')) throw Error('Team decision changed.');
  }
  const targets = post.kind === 'withdrawn' ? [post.old] : post.replaces;
  const bound = db.prepare('SELECT 1 FROM team_decision_questions WHERE project_id = ? AND substr(decision, 1, 8) = ?');
  if (targets.some(item => bound.get(projectId, item.id))) throw Error('Team decision changed.');
}

const ROOM = 192 * 1024;
interface Row { id: string; mutation_id: string; author_id: string; author_name: string; body: string; created_at: string }

/** Every message of the chat of the whole project that decides something, oldest first. A long chat does not hide them.
 * They still count after their author has left or lost the role. */
export function teamDecisionMessages(db: Database.Database, projectId: string): TeamProjectMessage[] {
  const rows = db.prepare(`SELECT m.id, m.mutation_id, m.author_id, m.author_name, m.body, m.created_at FROM team_project_messages m JOIN team_members a ON a.id = m.author_id
    WHERE m.project_id = ? AND m.topic_card_id IS NULL AND m.protected_body IS NULL AND m.manager_question_id IS NULL
      AND (${DECISION_STARTS.map(start => `substr(m.body, 1, ${start.length}) = ?`).join(' OR ')})
      AND coalesce(m.decides, a.role IN ('owner', 'admin')) = 1
    ORDER BY m.created_at DESC, m.rowid DESC`).iterate(projectId, ...DECISION_STARTS) as Iterable<Row>;
  const found: TeamProjectMessage[] = [];
  let room = ROOM;
  for (const row of rows) {
    if (!readDecisionPost(row.body)) continue;
    const message: TeamProjectMessage = { id: row.id, projectId, mutationId: row.mutation_id, authorId: row.author_id, authorName: row.author_name, body: row.body, topicCardId: null, createdAt: row.created_at };
    room -= Buffer.byteLength(JSON.stringify(message)) + 1;
    if (room < 0 || found.length === MAX_DISCUSSION_DECISIONS) break;
    found.push(message);
  }
  return found.reverse();
}
