import { sharedCardStates, type CardStates, type MemberReport } from './project-card-states';
import type { StudioStore } from './store';
import { projectCoordinationLinks } from './team-coordination';
import { sharedCardPhases } from './team-phase-rules';
import { teamRunGates } from './team-run-gate';

/** The last run of every card on the device of a member. A withdrawn or lapsed reservation never ran. */
export function memberReports(store: StudioStore, projectId: string): Map<string, MemberReport & { createdAt: string }> {
  const rows = store.db.prepare(`SELECT card_id AS cardId, state, created_at AS createdAt, updated_at AS updatedAt, stop_requested_at AS stopRequestedAt FROM team_member_runs
    WHERE project_id = ? AND state NOT IN ('cancelled','expired') ORDER BY created_at, rowid`).all(projectId) as (MemberReport & { cardId: string; createdAt: string })[];
  return new Map(rows.map(({ cardId, ...report }) => [cardId, report]));
}

/** For a team that this device hosts: what the shared board tells every member, so a failed run of the owner's own device stays out. */
export function teamCardStates(store: StudioStore, projectId: string, cardIds: readonly string[]): CardStates {
  const gates = teamRunGates(store, projectId, cardIds), phases = sharedCardPhases(store, projectId), links = projectCoordinationLinks(store.db, projectId), reports = memberReports(store, projectId);
  const running = new Map((store.db.prepare("SELECT card_id AS id, started_at AS at FROM sessions WHERE project_id = ? AND state = 'running'").all(projectId) as { id: string; at: string }[]).map(({ id, at }) => [id, at]));
  return sharedCardStates(cardIds.map(id => ({ id, runGate: gates.get(id), runningSince: running.get(id) ?? null, phase: phases.get(id), coordination: links[id] })), card => reports.get(card.id), new Date().toISOString());
}
