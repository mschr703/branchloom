import type Database from 'better-sqlite3';
import { claudeSetup } from '../shared/claude-setup';
import type { Session } from '../shared/types';

const inTerminal = "state = 'running' AND id IN (SELECT session_id FROM session_run_evidence WHERE agent_kind = 'claude' AND mode = 'interactive')";

/** Lets views look for the questions Claude Code asks before it begins, and only there. */
export function markClaudeTerminals(db: Database.Database, sessions: Session[]): Session[] {
  const ids = new Set(db.prepare(`SELECT id FROM sessions WHERE ${inTerminal}`).pluck().all() as string[]);
  return ids.size ? sessions.map(session => ids.has(session.id) ? { ...session, claudeTerminal: true } : session) : sessions;
}

/** Enter behind a message would answer for the person, and an answer to the folder question can end the run. */
export function refuseDuringSetup(db: Database.Database, sessionId: string): void {
  const output = db.prepare(`SELECT output FROM sessions WHERE id = ? AND ${inTerminal}`).pluck().get(sessionId) as string | undefined;
  if (output && claudeSetup(output)) throw new Error('Claude Code wartet im Terminal auf dich. Antworte zuerst dort.');
}
