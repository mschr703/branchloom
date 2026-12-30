import type Database from 'better-sqlite3';
import type { CorrectionContinuation } from '../shared/team-result-adoption';
import { type AdoptionSource, continuationProof, TeamAdoptions } from './team-adoption-chain';
import { jointHash } from './team-joint-files';
import type { MemberTransferManifest } from './team-member-transfer-store';
import { sharedTeamTitle } from './sensitive-content';

type Contribution = AdoptionSource & { title: string; original: string; card_id: string };
type Choices = { notice: CorrectionContinuation; sources: { id: string; proof: string }[] };

/** No checkout on the coordinator. It identifies exactly which earlier results
 * are affected. The owner's comparison checks both trees before offering a choice. */
export function continuationFor(db: Database.Database, manifest: MemberTransferManifest, revision: number): Choices | undefined {
  if (revision < 2) return;
  const { projectId, baseCommit, headCommit, transferId, runId, changedPaths } = manifest;
  const rows = db.prepare(`SELECT a.run_id AS id, a.group_id, a.group_revision, a.previous_revision AS base_revision,
      a.previous_commit AS base_commit, a.base_commit AS original, r.card_id, r.card_title AS title
    FROM team_run_adoptions a
    JOIN team_member_runs r ON r.id=a.run_id AND r.project_id=a.project_id
    LEFT JOIN team_member_corrections c ON c.run_id=a.run_id
    LEFT JOIN team_member_result_transfers t ON t.transfer_id=c.transfer_id
    WHERE a.project_id=? AND a.base_revision<=? AND r.card_id<>?
      AND r.id=(SELECT id FROM team_member_runs WHERE project_id=r.project_id AND card_id=r.card_id
        ORDER BY created_at DESC,rowid DESC LIMIT 1)
      AND EXISTS (
      SELECT 1 FROM json_each(CASE WHEN a.group_id IS NOT NULL AND json_valid(r.changed_paths_json) THEN r.changed_paths_json
        WHEN a.group_id IS NULL AND json_valid(t.manifest_json) THEN json_extract(t.manifest_json,'$.changedPaths') ELSE '[]' END)
      WHERE value IN (SELECT value FROM json_each(?)))
    ORDER BY a.base_revision,a.run_id`).all(projectId, revision, manifest.cardId, JSON.stringify(changedPaths)) as Contribution[];

  const history = new TeamAdoptions(db);
  const sources: Choices['sources'] = [], titles: string[] = [];
  const files = new Set<string>(), changed = new Set(changedPaths);
  const next = { transferId, runId, revision: revision + 1, commit: headCommit, paths: changedPaths };
  for (const source of rows) {
    // Removed or previously replaced work cannot be revived by confirming a later edit.
    const match = history.match(projectId, { commit: baseCommit, revision }, source, source.card_id);
    if (match.reason !== null) continue;
    const paths = match.correction?.paths ?? history.jointPaths(projectId, source, source.original);
    if (!paths || !paths.some(path => changed.has(path))) continue;
    for (const path of paths) if (changed.has(path)) files.add(path);
    const proof = continuationProof(projectId, source, source.original, paths, match.correction?.transferId, baseCommit, next);
    sources.push({ id: source.id, proof });
    if (titles.length < 5) titles.push(sharedTeamTitle(source.title).slice(0, 120).replace(/[\uD800-\uDBFF]$/, ''));
  }
  if (!sources.length) return;
  const paths = changedPaths.filter(path => files.has(path));
  const token = jointHash([projectId, transferId, manifest.bundleSha256, sources, titles, paths]);
  return { notice: { token, paths, count: sources.length, titles }, sources };
}

/** Stored in the same transaction as the adoption. A second request can
 * acknowledge that same choice, never append consent to an earlier decision. */
export function saveContinuation(db: Database.Database, transferId: string, choices: Choices, continued: boolean) {
  const insert = db.prepare(`INSERT INTO team_correction_continuations
    (transfer_id, source_run_id, source_proof, decision_token, continued) VALUES (?,?,?,?,?)`);
  for (const { id, proof } of choices.sources) insert.run(transferId, id, proof, choices.notice.token, Number(continued));
}

export function sameContinuation(db: Database.Database, transferId: string, token: unknown, continued: boolean): boolean {
  const stored = db.prepare(`SELECT DISTINCT decision_token,continued FROM team_correction_continuations
    WHERE transfer_id=?`).all(transferId) as { decision_token: string; continued: number }[];
  return token === undefined ? !stored.length :
    stored.length === 1 && stored[0]!.decision_token === token && stored[0]!.continued === Number(continued);
}
