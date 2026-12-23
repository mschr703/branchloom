import type Database from 'better-sqlite3';
import { handoffFields, type HandoffNotes, type RunHandoff } from '../shared/run-handoff';
import { checkedRunNotes, type TeamEarlierRun, type TeamRunNotes } from '../shared/team-earlier-run';
import { safeReportText } from './local-session-report';
import { requireTeamProjectCapability } from './team-workspace';

/** What the team server keeps with a run: the report of its agent and what Git said on the device. */
interface Kept extends TeamRunNotes { editedAt?: string }

/** The end of a run counts more than its notes. Anything that must not be stored stays out, the report itself still arrives. */
export function keptRunNotes(value: unknown): string | null {
  if (value === undefined) return null;
  let left: TeamRunNotes;
  try { left = checkedRunNotes(value); } catch { return null; }
  const notes = left.notes && Object.fromEntries(handoffFields.map((field) => {
    const text = left.notes![field].trim();
    return [field, safeReportText(text) === text ? text : ''];
  })) as HandoffNotes | null;
  return JSON.stringify({ notes: notes && handoffFields.some((field) => notes[field]) ? notes : null, git: left.git } satisfies Kept);
}

interface Row {
  id: string; project_id: string; card_id: string; actor: string; state: 'succeeded' | 'failed'; exit_code: number | null; created_at: string; updated_at: string;
  changed_paths_json: string; handoff_json: string | null;
}

/** The last ended runs of members on this card that did something, newest first. Runs in an own repository stay with their members.
 * `also` names a run that counts although it changed nothing. */
function rows(db: Database.Database, cardId: string, limit: number, also: string | null = null): Array<Row & { kept: Kept | null; files: string[] }> {
  return (db.prepare(`SELECT r.id, r.project_id, r.card_id, m.display_name AS actor, r.state, r.exit_code, r.created_at, r.updated_at, r.changed_paths_json, r.handoff_json
    FROM team_member_runs r JOIN team_members m ON m.id = r.actor_id
    WHERE r.card_id = ? AND r.state IN ('succeeded', 'failed') AND r.base_revision >= 0 AND (r.id = ? OR r.changed_paths_json <> '[]' OR json_extract(r.handoff_json, '$.notes') IS NOT NULL
      OR json_extract(r.handoff_json, '$.git.committed') = 1)
    ORDER BY r.updated_at DESC, r.rowid DESC LIMIT ?`).all(cardId, also, limit) as Row[])
    .map((row) => ({ ...row, kept: row.handoff_json === null ? null : JSON.parse(row.handoff_json) as Kept, files: JSON.parse(row.changed_paths_json) as string[] }));
}

/** For the next run of the card, wherever it starts. */
export function earlierTeamRun(db: Database.Database, cardId: string): TeamEarlierRun | null {
  const [run] = rows(db, cardId, 1);
  return run ? { runId: run.id, startedAt: run.created_at, endedAt: run.updated_at, finished: run.state === 'succeeded', notes: run.kept?.notes ?? null,
    edited: Boolean(run.kept?.editedAt), git: run.kept?.git ? { ...run.kept.git, files: run.files.slice(0, 8), fileCount: run.files.length } : null } : null;
}

/** The same runs next to those of the device that holds the project. */
export const memberRunHandoffs = (db: Database.Database, cardId: string, limit: number, also?: string | null): RunHandoff[] => rows(db, cardId, limit, also).map((run) => ({
  sessionId: run.id, projectId: run.project_id, cardId: run.card_id, agentName: run.actor, startedAt: run.created_at, endedAt: run.updated_at,
  state: 'exited', finished: run.state === 'succeeded', notes: run.kept?.notes ?? null, editedAt: run.kept?.editedAt ?? null, elsewhere: true,
  git: run.kept?.git ? { ...run.kept.git, preexisting: false, files: run.files.slice(0, 8), fileCount: run.files.length, lines: null } : null }));

/** False if no member run of this project left a report under this id. */
export function changeMemberRunNotes(db: Database.Database, projectId: string, runId: string, notes: HandoffNotes | null): boolean {
  return db.prepare(`UPDATE team_member_runs SET handoff_json = json_set(handoff_json, '$.notes', json(@notes), '$.editedAt', @at)
    WHERE id = @runId AND project_id = @projectId AND json_extract(handoff_json, '$.notes') IS NOT NULL`)
    .run({ projectId, runId, notes: JSON.stringify(notes), at: notes && new Date().toISOString() }).changes > 0;
}

/** The member whose agent wrote it can take it back, and so can everybody who manages the project. The facts from Git stay. */
export function deleteTeamRunNotes(db: Database.Database, input: { credential: string; projectId: string; runId: string }): void {
  db.transaction(() => {
    const actor = requireTeamProjectCapability(db, input.credential, input.projectId, 'start_agent');
    const run = db.prepare('SELECT actor_id AS actorId, workspace_id AS workspaceId FROM team_member_runs WHERE id = ? AND project_id = ?').get(input.runId, input.projectId) as
      { actorId: string; workspaceId: string } | undefined;
    if (!run || run.workspaceId !== actor.workspaceId || run.actorId !== actor.id && actor.role !== 'owner' && actor.role !== 'admin') throw Error('Team member run is unavailable.');
    changeMemberRunNotes(db, input.projectId, input.runId, null);
  }).immediate();
}
