import type Database from 'better-sqlite3';
import type { FinishedRun } from '../shared/finished-runs';
import { runOutcome } from '../shared/run-outcome';
import { leftManagerCards } from './manager-action-store';
import { taken, waitingCards } from './phase-rules';
import { openQueueHolds, returnedQueueRuns } from './queue-holds';
import { changedTheGame } from './roblox-studio';
import { handoffNotes } from './run-handoff';

const LIMIT = 200;
type Row = { sessionId: string; cardId: string; projectId: string; at: string; files: number | null; apart: number; output: string | null };

/** The last run of a card on this device ended by itself, and nobody has decided about it since. A review after it only read that work. */
const candidates = `SELECT s.id AS sessionId, s.card_id AS cardId, s.project_id AS projectId, s.ended_at AS at, g.file_count AS files, s.worktree_path IS NOT NULL AS apart,
    CASE WHEN g.file_count = 0 THEN substr(s.output, -6000) END AS output
  FROM sessions s JOIN cards c ON c.id = s.card_id AND c.project_id = s.project_id LEFT JOIN session_run_git_result g ON g.session_id = s.id
  WHERE s.state = 'exited' AND COALESCE(s.exit_code, 0) = 0 AND s.ended_at IS NOT NULL AND (? IS NULL OR s.project_id = ?)
    AND (g.file_count IS NULL OR g.file_count = 0 OR s.worktree_path IS NOT NULL)
    AND c.archived_at IS NULL AND (c.completed_at IS NULL OR c.completed_at < s.ended_at)
    AND c.id NOT IN (SELECT id FROM card_references)
    AND s.id = (SELECT latest.id FROM sessions latest WHERE latest.card_id = c.id AND latest.id NOT IN (SELECT session_id FROM queue_review_launches) ORDER BY latest.started_at DESC, latest.rowid DESC LIMIT 1)
    AND NOT EXISTS (SELECT 1 FROM team_member_runs m WHERE m.card_id = c.id AND m.created_at > s.started_at AND ${taken('m')})
    AND NOT EXISTS (SELECT 1 FROM integration_items i WHERE i.card_id = c.id AND i.state IN ('integrating', 'integrated') AND i.updated_at >= s.started_at)
    AND NOT EXISTS (SELECT 1 FROM session_limit_waits l WHERE l.session_id = s.id AND l.ended_at IS NULL)`;

/** Something else in the inbox already asks about the card, or its route goes on without a person. */
const askedElsewhere = `SELECT j.value AS card_id FROM workflows w, json_each(w.card_ids_json) j WHERE w.state = 'running' OR w.state = 'paused'
    AND w.id NOT IN (SELECT workflow_id FROM queue_run_skips) AND w.id NOT IN (${returnedQueueRuns})
  UNION ALL SELECT j.value FROM (${openQueueHolds}) h JOIN workflows w ON w.id = h.workflow_id, json_each(w.card_ids_json) j
  UNION ALL SELECT card_id FROM (${waitingCards})
  UNION ALL SELECT card_id FROM (${leftManagerCards})`;
const checkFailed = `SELECT 1 FROM card_qa_reports q WHERE q.card_id = run.cardId AND q.status IN ('failed', 'error') AND q.ended_at >= run.at
  AND NOT EXISTS (SELECT 1 FROM qa_inbox_acknowledgements a WHERE a.project_id = q.project_id AND a.report_id = q.id)`;

/**
 * Own runs that are finished and still wait for a person, one for each card, newest first. The results page counts the same ones as
 * waiting (`dayGroup`). Decisions, the number beside them, the bell and the inbox of all projects read them here, so all of them agree.
 * Returning nothing here takes them out of all four again.
 */
export function finishedRuns(db: Database.Database, projectId: string | null = null): FinishedRun[] {
  // Limit decisions, not candidates. A whole batch can be silent or already applied in Studio.
  const rows = db.prepare<[string | null, string | null], Row>(`SELECT * FROM (${candidates}) run
    WHERE cardId NOT IN (${askedElsewhere}) AND NOT EXISTS (${checkFailed}) ORDER BY at DESC, sessionId`);
  const results: FinishedRun[] = [];
  const batch: Row[] = [];
  for (const row of rows.iterate(projectId, projectId)) {
    batch.push(row);
    if (batch.length === LIMIT) {
      appendWaiting(db, batch, results);
      if (results.length === LIMIT) return results;
      batch.length = 0;
    }
  }
  if (batch.length) appendWaiting(db, batch, results);
  return results;
}

function appendWaiting(db: Database.Database, rows: Row[], results: FinishedRun[]) {
  const silent = rows.filter(({ files }) => files === null).map(({ sessionId }) => sessionId), notes = silent.length ? handoffNotes(db, silent) : new Map<string, never>();
  const waits = ({ sessionId, files, apart, output }: Row): boolean => {
    // Without a record of the files only a question of the agent is left to answer.
    if (files === null) { const left = notes.get(sessionId); return Boolean(left && !left.bare && runOutcome(left.notes).question); }
    // Work in Roblox Studio or in the project folder itself is already where it belongs.
    return files === 0 ? !changedTheGame(output ?? '') : apart === 1;
  };
  for (const row of rows) {
    if (!waits(row)) continue;
    const { sessionId, cardId, projectId, at } = row;
    results.push({ sessionId, cardId, projectId, at });
    if (results.length === LIMIT) return;
  }
}

export const finishedRunsByCard = (db: Database.Database, projectId: string): Record<string, Pick<FinishedRun, 'sessionId' | 'at'>> =>
  Object.fromEntries(finishedRuns(db, projectId).map(({ cardId, sessionId, at }) => [cardId, { sessionId, at }]));
