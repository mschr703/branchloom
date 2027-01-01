import type Database from 'better-sqlite3';
import type { TeamRunDependency } from '../shared/team-run-gate';
import { repositoryKey } from './git-worktree';
import { contains, gitIn, names, standingOf, type Git, type Standing } from './project-git';
import { validTeamAgentBase } from './team-agent-base';
import { disjointPaths, JOINT_LIMIT, JOINT_MAX_FILES } from './team-joint-files';
import { newestHandovers, validatedTransferReceipt } from './team-member-transfer-store';

// Pass the verified local decision to the claim transaction without adding it to the shared board.
export const localWorkflowTransfers = new WeakMap<TeamRunDependency, string>();

type Adoption = Parameters<typeof validatedTransferReceipt>[0] & {
  workspace_id: string; actor_id: string; device_id: string; base_commit: string;
  path: string; repository_key: string; target_branch: string; source_head: string; integrated_head: string;
};

// Two authors can edit different lines of one file. Only accept that overlap at the actual
// two-parent merge, and only when Git reproduces its exact contents from the common base.
// All inputs are immutable blobs. No checkout, filters, merge driver or working file is used.
function cleanSharedFiles(git: Git, base: string, source: string, start: string, shared: string[]): boolean {
  if (shared.length > JOINT_MAX_FILES) return false;
  const parents = git(['show', '-s', '--no-show-signature', '--format=%P', start]).output.trim().split(' ');
  if (parents.length !== 2 || !parents.includes(source) || git(['merge-base', ...parents]).output.trim() !== base) return false;
  const limit = { max: JOINT_LIMIT, encoding: 'latin1' as const };
  const lookup = (commit: string) => {
    const rows = names(git(['--literal-pathspecs', 'ls-tree', '-z', commit, '--', ...shared], { max: JOINT_LIMIT }).output);
    const files = new Map<string, { mode: string; id: string }>();
    for (const row of rows) {
      const match = /^(100644|100755) blob ([a-f0-9]{40,64})\t(.+)$/.exec(row);
      if (match) files.set(match[3]!, { mode: match[1]!, id: match[2]! });
    }
    return files;
  };
  const original = lookup(base), first = lookup(parents[0]!), second = lookup(parents[1]!), result = lookup(start);
  return shared.every(path => {
    const old = original.get(path), left = first.get(path), right = second.get(path), merged = result.get(path);
    if (!old || !left || !right || !merged || [left, right, merged].some(item => item.mode !== old.mode)) return false;
    const expected = git(['merge-file', '--object-id', '--stdout', '-q', left.id, old.id, right.id], limit);
    return expected.output === git(['cat-file', 'blob', merged.id], limit).output;
  });
}

/** One synchronous gate or history read. Never reuse a receipt after the owner can withdraw it. */
export class LocalWorkflowInputs {
  private readonly transfers = new Map<string, ReturnType<typeof newestHandovers>>();
  private readonly standings = new Map<string, Standing>();
  private readonly checked = new Map<string, string | null>();

  constructor(private readonly db: Database.Database) {}

  proof(project: string, card: string, run: string, base: string, start: string | null): string | null {
    if (!start || start === base || !validTeamAgentBase(project, 'commit', start)) return null;
    const key = JSON.stringify([project, card, run, base, start]);
    if (!this.checked.has(key)) {
      let result: string | null = null;
      try { result = this.check(project, card, run, base, start); }
      catch { /* Missing objects, an unreadable folder or a damaged receipt cannot release a step. */ }
      this.checked.set(key, result);
    }
    return this.checked.get(key)!;
  }

  private check(project: string, card: string, run: string, base: string, start: string): string | null {
    if (!this.transfers.has(project)) this.transfers.set(project, newestHandovers(this.db, project));
    const transfer = this.transfers.get(project)!.get(run)?.transferId;
    if (!transfer) return null;
    const row = this.db.prepare(`SELECT t.manifest_json,t.manifest_hash,t.received_at,p.path,
        r.workspace_id,r.actor_id,r.device_id,r.base_commit,i.repository_key,i.target_branch,i.source_head,i.integrated_head
      FROM integration_items i JOIN team_member_result_transfers t
        ON t.transfer_id=i.transfer_id AND t.manifest_hash=i.manifest_sha256
      JOIN projects p ON p.id=i.project_id JOIN team_member_runs r ON r.project_id=i.project_id AND r.card_id=i.card_id
      WHERE i.project_id=? AND i.card_id=? AND r.id=? AND r.base_revision=0 AND i.transfer_id=?
        AND i.state='integrated' AND i.source_kind='member-transfer'`).get(project, card, run, transfer) as Adoption | undefined;
    if (!row || row.base_commit !== base || !validTeamAgentBase(project, 'commit', row.integrated_head)) return null;
    const { manifest } = validatedTransferReceipt(row, transfer);
    if (manifest.workspaceId !== row.workspace_id || manifest.projectId !== project || manifest.cardId !== card ||
      manifest.memberId !== row.actor_id || manifest.deviceId !== row.device_id || manifest.runId !== run ||
      manifest.baseCommit !== base || row.source_head !== row.integrated_head) return null;

    if (!this.standings.has(row.path)) this.standings.set(row.path, standingOf(row.path));
    const repo = this.standings.get(row.path)!;
    if (repositoryKey(repo.commonDir) !== row.repository_key || !repo.branch || repo.branch !== row.target_branch) return null;
    // A prior input can survive later, independent integrations. A raw Git commit is not a decision.
    let cursor = start;
    const seen = new Set<string>();
    while (cursor !== row.integrated_head) {
      if (seen.has(cursor) || seen.size >= 8192) return null;
      seen.add(cursor);
      const parents = this.db.prepare(`SELECT DISTINCT target_head FROM integration_items
        WHERE project_id=? AND repository_key=? AND target_branch=? AND state='integrated' AND integrated_head=?
          AND target_head<>integrated_head LIMIT 2`).pluck().all(project, row.repository_key, repo.branch, cursor) as string[];
      if (parents.length !== 1) return null;
      cursor = parents[0]!;
    }
    const git = gitIn(repo.root, { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' });
    // The local review records the merged commit as source_head. The author's original
    // commit is in the manifest and can be the second parent of that merge.
    const source = manifest.headCommit;
    if ((source !== cursor && !contains(git, source, cursor)) ||
      (cursor !== start && !contains(git, cursor, start))) return null;
    // The full diff includes removals, renames, file mode changes and changes to a path's type.
    const paths = (from: string, to: string) => names(git(['diff-tree', '--no-commit-id', '-r', '-z', '--name-only',
      '--no-renames', '--ignore-submodules=none', '--no-ext-diff', '--no-textconv', from, to, '--'], { max: 1024 * 1024 }).output);
    const files = paths(base, source);
    if (JSON.stringify(files.sort()) !== JSON.stringify([...manifest.changedPaths].sort())) return null;
    if (start !== source) {
      const extra = new Set(paths(source, start));
      const shared = files.filter(path => extra.delete(path));
      if (!disjointPaths([...files, ...extra])) return null;
      if (shared.length && !cleanSharedFiles(git, base, source, start, shared)) return null;
    }
    return transfer;
  }
}
