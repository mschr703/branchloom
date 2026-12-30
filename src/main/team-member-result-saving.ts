import { gitPathOptions, requireCompleteGitPaths } from './git-long-paths';
import { checkStagedPaths, snapshotDiff } from './git-delete-check';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withoutHooks } from './divergent-integration';
import { localGitEnvironment } from './worktree-inspection';
import { copyGitIndex } from './git-index-copy';
import { removeFolder } from './remove-folder';
import { BEFORE_FOLDER_SAVE } from './run-saves';
import { containsKnownCredential, scanTeamMemberCommittedContent } from './team-member-content-scan';
import { contentRefusal } from './team-member-content-refusal';
import { localMemberWorktreePath } from './team-member-device';
import type { TeamMemberRunSummary } from './team-workspace';

export const RESULT_CHANGED = 'The local result changed after inspection. Inspect it again before sharing.';

function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}): string | null {
  const result = spawnSync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', ...args], { cwd, encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024,
    windowsHide: true, env: { ...localGitEnvironment(), ...env } });
  requireCompleteGitPaths(args, result.stderr);
  if (result.error || result.status !== 0) return null;
  return args.includes('-z') ? result.stdout : result.stdout.trim();
}

/**
 * Makes one commit of everything the member looked at, on the branch of its run, because many agents may not commit and stop with open files.
 * The content is checked first. A commit with credentials in it would block this result for good, so the branch does not even get one.
 * `seen` is the tree from the preview. Anything else in the folder means that somebody went on, and then nothing is saved.
 */
export function saveOpenMemberResult({ run, worktreeBase, headCommit, seen }: { run: TeamMemberRunSummary; worktreeBase: string; headCommit: string; seen: string }): string {
  const path = localMemberWorktreePath(worktreeBase, run.projectId, run.id), { baseCommit } = run;
  if (!path || !baseCommit) throw new Error('The member worktree is unavailable.');
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-member-save-'));
  try {
    return withoutHooks(options => {
      const quiet = (args: string[], env?: NodeJS.ProcessEnv) => git(path, [...options, ...args], env);
      const step = (args: string[], env?: NodeJS.ProcessEnv): string => {
        const output = quiet(args, env);
        if (output === null) throw new Error('Could not prepare the local member result.');
        return output;
      };
      const index = { GIT_INDEX_FILE: join(folder, 'index') };
      copyGitIndex(step(['rev-parse', '--path-format=absolute', '--git-path', 'index']), index.GIT_INDEX_FILE);
      step(['add', '--sparse', '--all', '--', ':/'], index);
      if (step(['write-tree'], index) !== seen) throw new Error(RESULT_CHANGED);
      if (process.platform === 'win32') checkStagedPaths(path, step([...snapshotDiff, headCommit, seen, '--']));

      // Without a name in Git nobody could commit, but this commit is made by Branchloom anyway.
      const named = quiet(['var', 'GIT_AUTHOR_IDENT']) !== null && quiet(['var', 'GIT_COMMITTER_IDENT']) !== null;
      const title = run.cardTitle.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 200) || 'Card changes';
      const commit = step([...(named ? [] : ['-c', 'user.name=Branchloom', '-c', 'user.email=member-result@branchloom.invalid']),
        'commit-tree', seen, '-p', headCommit, '-m', title]);
      const scan = scanTeamMemberCommittedContent({ worktreePath: path, baseCommit, headCommit: commit, notYetHead: true });
      if (!scan.allowed) throw contentRefusal(scan.blockers);
      if (containsKnownCredential(step(['cat-file', 'commit', commit]))) throw new Error('A commit message or identity contains a value that blocks sharing.');

      // Reviews of these files stay valid. The note is there first, so a crash in between costs nothing.
      const earlier = quiet(['rev-parse', '--quiet', '--verify', BEFORE_FOLDER_SAVE]);
      if (!earlier || quiet(['merge-base', '--is-ancestor', earlier, headCommit]) === null) step(['update-ref', BEFORE_FOLDER_SAVE, headCommit]);
      if (quiet(['update-ref', '-m', 'commit: saved by Branchloom', `refs/heads/branchloom/member-${run.id}`, commit, headCommit]) === null) throw new Error(RESULT_CHANGED);
      // From here on the result is safe. The index only tells Git what it already knows.
      quiet(['read-tree', commit]);
      quiet(['update-index', '-q', '--refresh']);
      return commit;
    });
  } finally { removeFolder(folder); }
}
