import type Database from 'better-sqlite3';
import type { TeamCoordinationGroup } from '../shared/team-coordination';
import type { TeamRunGate } from '../shared/team-run-gate';
import type { TeamRunHandoff } from '../shared/team-run-handoff';
import { runDependencyRows } from './parallel-runs';
import type { StudioStore } from './store';

export function installTeamRunHandoff(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS team_member_prerequisites (
    run_id TEXT NOT NULL REFERENCES team_member_runs(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL, predecessor_id TEXT, local_id TEXT, last_member_id TEXT, revision INTEGER NOT NULL,
    PRIMARY KEY (run_id, card_id)
  );`);
}

/** Bind the exact shared receipts before handing out a launch. No peer prompts or repository paths. */
export function captureRunHandoff(store: StudioStore, runId: string, gate: TeamRunGate, group: TeamCoordinationGroup | null) {
  const insert = store.db.prepare(`INSERT INTO team_member_prerequisites
    (run_id, card_id, predecessor_id, local_id, last_member_id, revision)
    SELECT ?, id, ?, (SELECT id FROM sessions WHERE card_id = c.id ORDER BY started_at DESC, rowid DESC LIMIT 1),
      (SELECT id FROM team_member_runs WHERE card_id = c.id ORDER BY rowid DESC LIMIT 1), content_revision
    FROM cards c WHERE c.id = ? RETURNING local_id`);
  const localSources = new Map<string, string>();
  for (const dep of gate.dependencies) {
    const row = insert.get(runId, dep.runId, dep.prerequisiteCardId) as { local_id: string | null };
    if (!dep.runId && row.local_id) localSources.set(dep.prerequisiteCardId, row.local_id);
  }
  if (!group) return {};
  const peers = group.cards.map(c => c.id).filter(id => id !== gate.cardId);
  const predecessors = gate.dependencies.filter(dep => peers.includes(dep.prerequisiteCardId))
    .map(dep => {
      const cardId = dep.prerequisiteCardId;
      const sessionId = localSources.get(cardId);
      const noteIds = sessionId ? group.messages.filter(m =>
        m.cardId === cardId && m.runId === sessionId && m.kind === 'note').map(m => m.id) : [];
      return { cardId, runId: dep.runId, ...(noteIds.length ? { noteIds } : {}) };
    });
  const successors = [...new Set(runDependencyRows(store, peers).filter(row => row.prerequisite_id === gate.cardId)
    .map(row => row.child_card_id))];
  if (!successors.length && !predecessors.length) return {};
  const handoff: TeamRunHandoff = { groupId: group.id, revision: group.revision, predecessors, successors };
  return { handoff };
}

/** A rerun of an upstream card cannot retroactively become the input of an earlier downstream job. */
export function hasSupersededInput(db: Database.Database, runId: string): boolean {
  return !!db.prepare(`WITH RECURSIVE inputs(run_id) AS (
    SELECT ? UNION SELECT predecessor_id FROM team_member_prerequisites JOIN inputs USING(run_id) WHERE predecessor_id IS NOT NULL
  )
    SELECT 1 FROM team_member_prerequisites p JOIN inputs USING(run_id)
    JOIN team_member_runs child ON child.id = p.run_id
    LEFT JOIN team_member_runs source ON source.id = p.predecessor_id AND source.card_id = p.card_id
      AND source.project_id = child.project_id
    LEFT JOIN cards c ON c.id = p.card_id AND c.project_id = child.project_id
    LEFT JOIN team_member_review_candidates moved ON moved.run_id = source.id AND moved.moved_at IS NOT NULL
      AND moved.committed_revision = source.card_revision + 1 AND moved.target_column_id = c.column_id
    WHERE c.id IS NULL OR c.archived_at IS NOT NULL
      OR (p.predecessor_id IS NOT NULL AND (source.id IS NULL OR source.state <> 'succeeded'))
      OR c.content_revision <> COALESCE(moved.committed_revision, p.revision)
      OR p.local_id IS NOT (SELECT id FROM sessions WHERE card_id = p.card_id ORDER BY started_at DESC, rowid DESC LIMIT 1)
      OR p.last_member_id IS NOT (SELECT id FROM team_member_runs WHERE card_id = p.card_id ORDER BY rowid DESC LIMIT 1)
    LIMIT 1`).get(runId);
}
