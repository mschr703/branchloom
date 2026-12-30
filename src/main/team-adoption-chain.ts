import type Database from 'better-sqlite3';
import { checkedFinishedCorrection, type TeamFinishedCorrection } from '../shared/team-finished-card';
import { runSourceLost } from './run-source-access';
import { COMMIT, disjointPaths, jointHash, jointPath, pathKey } from './team-joint-files';
import { validatedTransferReceipt } from './team-member-transfer-store';

export type AdoptionSource = { id: string; base_commit: string; base_revision: number; group_id: string | null; group_revision: number | null };
type Basis = { commit: string | null; revision: number };
type Match = { reason: 'base' | 'overlap' } | { reason: 'supplement'; withdrawn?: true } | { reason: null; correction?: TeamFinishedCorrection };
type Step = { cardId: string; parent: string; correction: TeamFinishedCorrection; permitted: boolean };
/** The owner can only continue one particular input across one particular change. */
export function continuationProof(project: string, source: AdoptionSource, original: string, paths: readonly string[],
  transfer: string | undefined, previous: string, next: TeamFinishedCorrection) {
  return jointHash([project, source.id, source.base_commit, source.base_revision, source.group_id, source.group_revision,
    original, transfer ?? null, paths, previous, next.revision, next.commit, next.runId, next.transferId, next.paths]);
}

type Receipt = Parameters<typeof validatedTransferReceipt>[0] & {
  transfer_id: string; workspace_id: string; actor_id: string; device_id: string; base_commit: string;
  previous_commit: string; previous_revision: number; card_id: string; run_id: string; permitted: number;
};

// Compare the original input with each subsequent change separately. Two subsequent
// edits to an unrelated file do not invalidate this input. File/directory swaps,
// renamed or deleted files and aliases on a case-insensitive disk matter too.
function touches(paths: readonly string[]) {
  const files = new Set(paths.map(pathKey)), folders = new Map<string, string>();
  for (const path of paths) {
    for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) {
      const prefix = path.slice(0, i);
      folders.set(pathKey(prefix), prefix);
    }
  }
  return (path: string): boolean => {
    const key = pathKey(path);
    if (files.has(key) || folders.has(key)) return true;
    for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) {
      const prefix = path.slice(0, i), id = pathKey(prefix);
      if (files.has(id) || (folders.has(id) && folders.get(id) !== prefix)) return true;
    }
    return false;
  };
}

/** This cache belongs to one synchronous read only. A later reservation, claim or
 * review must recheck the receipts and permissions, including after a restart. */
export class TeamAdoptions {
  private readonly steps = new Map<string, Step | undefined>();
  private receipt?: Database.Statement;
  private lastAdopted?: Database.Statement;
  private source?: Database.Statement;
  constructor(private readonly db: Database.Database) {}

  private step(projectId: string, revision: number): Step | undefined {
    const key = projectId + '/' + revision;
    if (!this.steps.has(key)) this.steps.set(key, this.readStep(projectId, revision));
    return this.steps.get(key);
  }

  /** A later report without file changes cannot replace a withdrawn contribution.
   * Check only the most recent adoption for this card. A new approved contribution
   * supersedes the earlier one without reviving its receipt. */
  withdrawnBeforeReport(projectId: string, cardId: string): boolean {
    const revision = (this.lastAdopted ??= this.db.prepare(`SELECT a.base_revision
      FROM team_member_runs r JOIN team_run_adoptions a ON a.run_id=r.id AND a.project_id=r.project_id
      WHERE r.project_id=? AND r.card_id=? ORDER BY a.base_revision DESC LIMIT 1`).pluck())
      .get(projectId, cardId) as number | undefined;
    if (revision === undefined) return false;
    const source = this.step(projectId, revision);
    return source?.cardId === cardId && !source.permitted;
  }

  private readStep(projectId: string, revision: number): Step | undefined {
    try {
      const row = (this.receipt ??= this.db.prepare(`SELECT t.manifest_json,t.manifest_hash,t.received_at,t.transfer_id,
          r.workspace_id,r.actor_id,r.device_id,r.card_id,c.run_id,c.previous_commit,c.previous_revision,c.base_commit,
          (g.transfer_id IS NOT NULL AND m.role_revision=s.role_revision AND m.revoked_at IS NULL
            AND (m.role IN ('owner','admin') OR (m.role IN ('editor','developer') AND EXISTS (
              SELECT 1 FROM team_project_capability_grants cap WHERE cap.project_id=c.project_id
                AND cap.member_id=r.actor_id AND cap.capability='share_result')))) AS permitted
        FROM team_member_corrections c
        JOIN team_member_runs r ON r.id=c.run_id AND r.project_id=c.project_id
          AND r.base_commit=c.previous_commit AND r.base_revision=c.previous_revision
          AND r.state='succeeded' AND r.exit_code=0 AND r.stop_requested_at IS NULL
          AND r.base_branch IS NULL AND r.read_only=0 AND json_array_length(r.changed_paths_json)>0
        JOIN team_member_start_scopes s ON s.run_id=r.id AND s.group_id IS NULL AND s.group_revision IS NULL
        JOIN team_members m ON m.id=r.actor_id AND m.workspace_id=r.workspace_id
        JOIN team_member_result_transfers t ON t.transfer_id=c.transfer_id
        JOIN team_member_result_decisions d ON d.transfer_id=c.transfer_id AND d.decision='adopted' AND d.decided_at=c.adopted_at
        LEFT JOIN team_correction_grants g ON g.transfer_id=c.transfer_id AND g.project_id=c.project_id AND g.member_id=r.actor_id
        WHERE c.project_id=? AND c.base_revision=? AND NOT EXISTS (
          SELECT 1 FROM team_review_base_sources j WHERE j.project_id=c.project_id AND j.base_revision=c.base_revision)`))
        .get(projectId, revision) as Receipt | undefined;
      if (!row || row.previous_revision !== revision - 1) return;
      const { manifest } = validatedTransferReceipt(row, row.transfer_id);
      if (manifest.workspaceId !== row.workspace_id || manifest.projectId !== projectId || manifest.cardId !== row.card_id ||
        manifest.runId !== row.run_id || manifest.memberId !== row.actor_id || manifest.deviceId !== row.device_id ||
        manifest.baseCommit !== row.previous_commit || manifest.headCommit !== row.base_commit) return;
      const correction = checkedFinishedCorrection({ runId: row.run_id, transferId: row.transfer_id, revision,
        commit: row.base_commit, paths: manifest.changedPaths }, row.base_commit);
      return { correction, parent: row.previous_commit, cardId: row.card_id,
        permitted: !!row.permitted && !runSourceLost(this.db, row.run_id, true) };
    } catch {
      // Never replace a missing or damaged receipt with the CLI's earlier file list.
      return;
    }
  }

  /** The joint approval verified the exact listed files before disposing of the
   * submitted contents. Require its complete source roster to carry it forward. */
  jointPaths(projectId: string, source: AdoptionSource, commit: string): string[] | undefined {
    const rows = this.db.prepare(`SELECT h.source_count, r.id, r.card_id, r.changed_paths_json
      FROM team_review_base_history h JOIN team_review_base_sources s
        ON s.project_id=h.project_id AND s.base_revision=h.base_revision AND s.base_commit=h.base_commit
      JOIN team_member_runs r ON r.id=s.run_id AND r.project_id=h.project_id
        AND r.base_commit=s.previous_commit AND r.base_revision=s.previous_revision
        AND r.state='succeeded' AND r.exit_code=0 AND r.stop_requested_at IS NULL
      JOIN team_member_start_scopes p ON p.run_id=r.id AND p.group_id=s.group_id AND p.group_revision=s.group_revision
      WHERE h.project_id=? AND h.base_revision=? AND h.base_commit=? AND s.previous_commit=?
        AND s.group_id=? AND s.group_revision=? AND NOT EXISTS (
          SELECT 1 FROM team_member_corrections c WHERE c.project_id=h.project_id AND c.base_revision=h.base_revision)`)
      .all(projectId, source.base_revision + 1, commit, source.base_commit, source.group_id, source.group_revision) as
        { source_count: number; id: string; card_id: string; changed_paths_json: string }[];
    const match = rows.find(row => row.id === source.id);
    if (!match || rows.length !== match.source_count || new Set(rows.map(r => r.card_id.toLowerCase())).size !== rows.length) return;
    try {
      const paths: unknown = JSON.parse(match.changed_paths_json);
      if (Array.isArray(paths) && paths.length && paths.every(p => typeof p === 'string' && jointPath(p)) && disjointPaths(paths)) return paths;
    } catch { /* No path proof. */ }
    return;
  }

  private choice?: Database.Statement;
  private continued(projectId: string, source: AdoptionSource, original: string, paths: readonly string[],
    transfer: string | undefined, next: Step) {
    if (!next.permitted) return false;
    const proof = continuationProof(projectId, source, original, paths, transfer, next.parent, next.correction);
    return !!(this.choice ??= this.db.prepare(`SELECT 1 FROM team_correction_continuations
      WHERE transfer_id=? AND source_run_id=? AND source_proof=? AND continued=1`))
      .get(next.correction.transferId, source.id, proof);
  }

  match(projectId: string, current: Basis, source: AdoptionSource, cardId?: string): Match {
    return this.trace(projectId, current, source, cardId, false);
  }

  /** For the owner's independent review only. Never return the old transfer, grant or report. */
  reviewPaths(projectId: string, current: Basis, source: Pick<AdoptionSource, 'id' | 'base_commit' | 'base_revision'>, cardId: string) {
    const checked = this.trace(projectId, current, { ...source, group_id: null, group_revision: null }, cardId, true);
    return checked.reason === null ? checked.correction?.paths : undefined;
  }

  private trace(projectId: string, current: Basis, source: AdoptionSource, cardId: string | undefined, review: boolean): Match {
    if (current.commit && current.commit === source.base_commit && current.revision === source.base_revision) return { reason: null };
    if (!current.commit || !Number.isSafeInteger(current.revision) || current.revision <= source.base_revision ||
      !Number.isSafeInteger(source.base_revision) || source.base_revision < 1 || current.commit === source.base_commit) return { reason: 'base' };
    const first = source.base_revision + 1;
    const commit = (this.source ??= this.db.prepare(`SELECT base_commit FROM team_run_adoptions WHERE project_id=? AND base_revision=?
        AND run_id=? AND previous_revision=? AND previous_commit=? AND group_id IS ? AND group_revision IS ?`)
      .pluck()).get(projectId, first, source.id, source.base_revision, source.base_commit, source.group_id, source.group_revision);
    if (typeof commit !== 'string' || (first === current.revision && commit !== current.commit)) return { reason: 'base' };
    if (!COMMIT.test(commit) || commit.length !== source.base_commit.length || commit === source.base_commit) return { reason: 'supplement' };

    let correction: TeamFinishedCorrection | undefined;
    if (source.group_id === null) {
      const original = this.step(projectId, first);
      if (!original || original.correction.runId !== source.id || original.correction.commit !== commit ||
        (cardId !== undefined && original.cardId !== cardId)) return { reason: 'supplement' };
      if (!original.permitted && !review) return { reason: 'supplement', withdrawn: true };
      if (original.permitted && review) return { reason: 'supplement' };
      correction = original.correction;
    }
    // The source is required even if a child captured the exact first adoption
    // and no later revisions need to be traversed.
    if (!correction && runSourceLost(this.db, source.id, true)) return { reason: 'supplement' };
    if (first === current.revision) return { reason: null, correction };
    const paths = correction?.paths ?? this.jointPaths(projectId, source, commit);
    if (!paths) return { reason: 'supplement' };
    const conflicts = touches(paths);
    const seen = new Set([source.base_commit, commit]);
    let cursor = commit, overlap = false;
    for (let revision = first + 1; revision <= current.revision; revision++) {
      // A manual reset (even at the same SHA) or a different joint publication breaks
      // the chain. For unrelated later edits only the historical path proof matters.
      const next = this.step(projectId, revision);
      if (!next) return { reason: this.db.prepare('SELECT 1 FROM team_member_corrections WHERE project_id=? AND base_revision=?')
        .get(projectId, revision) ? 'supplement' : 'base' };
      if (next.parent !== cursor || next.correction.commit.length !== cursor.length || seen.has(next.correction.commit))
        return { reason: 'supplement' };
      seen.add(next.correction.commit);
      if (!overlap && next.correction.paths.some(conflicts)) {
        // Directory swaps and case-only aliases are never confirmed as continued edits.
        const exact = new Set(paths);
        overlap = next.correction.paths.some(path => conflicts(path) && !exact.has(path)) ||
          !this.continued(projectId, source, commit, paths, correction?.transferId, next);
      }
      cursor = next.correction.commit;
    }
    if (cursor !== current.commit) return { reason: 'base' };
    if (overlap) return { reason: 'overlap' };
    return correction ? { reason: null, correction: { ...correction, carriedTo: { commit: cursor, revision: current.revision } } } : { reason: null };
  }
}
