import { includes, pastRuns } from './run-handoff';
import { currentMemberEvidence } from './team-run-gate';
import type { Place, PredecessorCode } from './predecessor-code';
import type { StudioStore } from './store';

interface Work { id: string; startedAt: string; base: string; head: string | null; dirty: number | null }

/** The project took over a result of exactly this run. */
function takenOver(store: StudioStore, cardId: string, runId: string): string | null {
  // The table comes with the first device that hands over a result.
  if (!store.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'team_member_result_transfers'").get()) return null;
  return (store.db.prepare(`SELECT item.integrated_head FROM integration_items item JOIN team_member_result_transfers transfer ON transfer.transfer_id = item.transfer_id
    WHERE item.card_id = ? AND item.state = 'integrated' AND item.source_kind = 'member-transfer' AND json_extract(transfer.manifest_json, '$.runId') = ?`)
    .pluck().get(cardId, runId) as string | undefined) ?? null;
}

/** Where the work of a member is, seen from the place another run starts in. Null if the last work on the card did not happen on the device of a member.
 * Such a device ends most runs without a commit, so only the project knows whether somebody took the result over. */
export function memberCode(store: StudioStore, cardId: string, place: Pick<Place, 'project' | 'commit'>): PredecessorCode | null {
  const run = store.db.prepare(`SELECT id, created_at AS startedAt, base_commit AS base, CASE json_extract(handoff_json, '$.git.committed') WHEN 1 THEN json_extract(handoff_json, '$.git.head') END AS head,
      json_extract(handoff_json, '$.git.dirty') AS dirty FROM team_member_runs
    WHERE card_id = ? AND state IN ('succeeded', 'failed') AND base_revision >= 0 AND (changed_paths_json <> '[]' OR json_extract(handoff_json, '$.git.committed') = 1)
    ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(cardId) as Work | undefined;
  if (!run || pastRuns(store, cardId, 5).some((own) => own.startedAt > run.startedAt && own.git && (own.git.committed || own.git.fileCount > 0))) return null;
  const there = (commit: string) => includes(place.project, commit, place.commit) === true;
  const taken = takenOver(store, cardId, run.id);
  if (taken && there(taken)) return { commit: taken, reason: null };
  const adoption = store.db.prepare(`SELECT project_id AS projectId, base_commit AS head, group_id AS groupId
    FROM team_run_adoptions WHERE run_id = ? AND (base_commit = ? OR group_id IS NULL)`)
    .get(run.id, place.commit) as { projectId: string; head: string; groupId: string | null } | undefined;
  if (adoption) {
    // A hosted correction may have no Git report at all. Only its exact, still valid publication
    // lets the worker check the approved folder selection against the producer's changed paths.
    if (adoption.groupId === null && (adoption.head !== place.commit || store.project(adoption.projectId).path !== place.project ||
      !currentMemberEvidence(store, adoption.projectId, [{ id: run.id, cardId }], true))) return { commit: null, reason: 'apart' };
    return { commit: place.commit, reason: null };
  }
  if (run.head && !run.dirty && there(run.head)) return { commit: run.head, reason: null };
  // From the same commit on, nothing can have come in. After that somebody may have brought it in another way.
  return { commit: run.head, reason: run.base === place.commit ? 'apart' : 'unknown' };
}
