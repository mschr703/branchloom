import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ReferenceChoice } from '../shared/card-reference';
import { checkedRunChoice, RUN_KNOWLEDGE_STALE, type RunEvidence } from '../shared/run-knowledge';
import { releasedReferences } from './card-knowledge';
import type { StudioStore } from './store';
import { safeArchiveTitle } from './team-archive-requests';
import { withheldKnowledge } from './team-card-knowledge';

/** What a claimed run received. Title and release stay as they were, whatever happens to the reference later. */
export function installRunEvidence(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_run_knowledge (
    run_id TEXT NOT NULL REFERENCES team_member_runs(id) ON DELETE CASCADE, position INTEGER NOT NULL,
    card_id TEXT NOT NULL, title TEXT NOT NULL, released_at TEXT NOT NULL, PRIMARY KEY (run_id, position))`);
}

/** Names one release of one text to a member without its internal stamp. */
export const releaseStamp = (projectId: string, { id, stamp }: ReferenceChoice) =>
  createHash('sha256').update(JSON.stringify([projectId, id, stamp])).digest('hex');

/** The device names what it hands over. Only releases that still hold count.
 * The caller holds the claim transaction and has checked the right to start agents, which includes reading card texts. */
export function saveRunEvidence(store: StudioStore, projectId: string, runId: string, choice: unknown): void {
  const { items } = releasedReferences(store, projectId);
  const save = store.db.prepare('INSERT INTO team_run_knowledge (run_id,position,card_id,title,released_at) VALUES (?,?,?,?,?)');
  checkedRunChoice(choice).forEach(({ id, stamp }, position) => {
    const item = items.find(entry => entry.id === id && releaseStamp(projectId, entry) === stamp);
    if (!item || withheldKnowledge(item)) throw Error(RUN_KNOWLEDGE_STALE);
    save.run(runId, position, id, safeArchiveTitle(item.title), item.released);
  });
}

export function runEvidence(db: Database.Database, runId: string): { knowledge?: RunEvidence[] } {
  const knowledge = db.prepare('SELECT card_id AS id, title, released_at AS releasedAt FROM team_run_knowledge WHERE run_id=? ORDER BY position')
    .all(runId) as RunEvidence[];
  return knowledge.length ? { knowledge } : {};
}
