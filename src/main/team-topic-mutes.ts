import type Database from 'better-sqlite3';
import { requireTeamProjectCapability } from './team-workspace';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_MUTED_TOPICS = 500;

function topicKey(cardId: string | null): string {
  if (cardId === null) return 'general';
  if (typeof cardId !== 'string' || !UUID.test(cardId)) throw new Error('Invalid team topic mute.');
  return `card:${cardId}`;
}

export function installTeamTopicMutes(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_project_topic_mutes (
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
    topic_key TEXT NOT NULL, PRIMARY KEY(project_id, member_id, topic_key)
  );
  CREATE TRIGGER IF NOT EXISTS team_topic_mutes_card_deleted AFTER DELETE ON cards BEGIN
    DELETE FROM team_project_topic_mutes WHERE topic_key = 'card:' || OLD.id;
  END;`);
}

/** A mute is a personal notification preference; it never hides the underlying conversation. */
export function listTeamTopicMutes(db: Database.Database, input: { credential: string; projectId: string }):
  Array<string | null> {
  if (!UUID.test(input.projectId)) throw new Error('Invalid team topic mute.');
  const member = requireTeamProjectCapability(db, input.credential, input.projectId, 'read');
  const rows = db.prepare(`SELECT topic_key AS topicKey FROM team_project_topic_mutes
    WHERE project_id = ? AND member_id = ? ORDER BY topic_key LIMIT ?`)
    .all(input.projectId, member.id, MAX_MUTED_TOPICS + 1) as Array<{ topicKey: string }>;
  if (rows.length > MAX_MUTED_TOPICS) throw new Error('Invalid team topic mute state.');
  return rows.map((row) => row.topicKey === 'general' ? null : row.topicKey.slice(5));
}

export function setTeamTopicMute(db: Database.Database, input: { credential: string; projectId: string;
  topicCardId: string | null; muted: boolean }): { topicCardId: string | null; muted: boolean } {
  if (!UUID.test(input.projectId) || typeof input.muted !== 'boolean')
    throw new Error('Invalid team topic mute.');
  const key = topicKey(input.topicCardId);
  const member = requireTeamProjectCapability(db, input.credential, input.projectId, 'read');
  return db.transaction(() => {
    if (input.muted) {
      if (input.topicCardId && !db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ?')
        .get(input.topicCardId, input.projectId)) throw new Error('Invalid team topic mute target.');
      const current = db.prepare(`SELECT 1 FROM team_project_topic_mutes
        WHERE project_id = ? AND member_id = ? AND topic_key = ?`).get(input.projectId, member.id, key);
      if (!current) {
        const count = (db.prepare(`SELECT COUNT(*) AS count FROM team_project_topic_mutes
          WHERE project_id = ? AND member_id = ?`).get(input.projectId, member.id) as { count: number }).count;
        if (count >= MAX_MUTED_TOPICS) throw new Error('Too many muted team topics.');
        db.prepare(`INSERT INTO team_project_topic_mutes (project_id, member_id, topic_key)
          VALUES (?, ?, ?)`).run(input.projectId, member.id, key);
      }
    } else {
      db.prepare(`DELETE FROM team_project_topic_mutes WHERE project_id = ? AND member_id = ? AND topic_key = ?`)
        .run(input.projectId, member.id, key);
    }
    return { topicCardId: input.topicCardId, muted: input.muted };
  }).immediate();
}
