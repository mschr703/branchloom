import { spawnSync } from 'node:child_process';
import type { UntestedResult } from '../shared/integration-evidence';
import { remembered } from './remembered';
import type { StudioStore } from './store';

/** What `npm init` writes. It is a note, not a test. */
export const NO_TEST = /no test specified/i;

function git(cwd: string, args: string[]): { output: string; status: number } {
  const result = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, encoding: 'utf8', timeout: 30_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } });
  if (result.error || result.status === null) throw new Error('Git target could not be verified.');
  return { output: result.stdout, status: result.status };
}

const hasTest = ({ test }: Record<string, unknown>) => typeof test === 'string' && test.trim() !== '' && !NO_TEST.test(test);

/** The npm scripts of a commit. Without the file, or with one that npm could not read, it has none. That Git cannot read the commit says nothing about it. */
function scriptsOf(path: string, commit: string): Record<string, unknown> {
  const there = git(path, ['ls-tree', '--full-tree', commit, '--', 'package.json']);
  if (!there.status && !/^\d+ blob /.test(there.output)) return {};
  const file = git(path, ['show', '--no-textconv', `${commit}:package.json`]);
  if (there.status || file.status) throw new Error('Git target could not be verified.');
  try {
    const { scripts } = JSON.parse(file.output) as { scripts?: unknown };
    return scripts && typeof scripts === 'object' ? scripts as Record<string, unknown> : {};
  } catch { return {}; }
}

/** A person entered a test, or this commit names one in its package.json. */
export const hasProjectTest = (store: StudioStore, projectId: string, path: string, commit: string): boolean =>
  !!store.db.prepare('SELECT 1 FROM integration_test_config WHERE project_id = ?').get(projectId) || hasTest(scriptsOf(path, commit));

/**
 * Two states were joined, and the project has no test that says whether they work together. Null for everything that never needed one.
 * A project that only did not choose its test yet still has one, and so does a result whose last test failed.
 * The result of a `member` always needs one. `path` is a checkout that knows both commits. Whoever knows its `commonDir` need not ask Git twice about them.
 */
export function untestedResult(store: StudioStore, { itemId, projectId, path, sourceHead, targetHead, member, commonDir }: {
  itemId: number; projectId: string; path: string; sourceHead: string; targetHead: string; member?: boolean; commonDir?: string;
}): UntestedResult | null {
  const once = <T>(question: string, commits: string[], ask: () => T) => commonDir ? remembered(commonDir, question, commits, ask) : ask();
  if (store.db.prepare('SELECT 1 FROM integration_test_config WHERE project_id = ?').get(projectId)) return null;
  // Branchloom joins in a folder of its own. In the folder of the card, an agent or a person may have done it.
  if (!member && !store.db.prepare('SELECT 1 FROM divergent_integration_attempts WHERE item_id = ?').get(itemId)) {
    const joined = once('joined', [targetHead, sourceHead], () => {
      const merges = git(path, ['rev-list', '--count', '--min-parents=2', `${targetHead}..${sourceHead}`, '--']);
      if (merges.status) throw new Error('Git target could not be verified.');
      return merges.output.trim() !== '0';
    });
    if (!joined) return null;
  }
  const last = store.db.prepare('SELECT state, script_name, source_head, target_head FROM integration_test_runs WHERE item_id = ? ORDER BY id DESC LIMIT 1')
    .get(itemId) as { state: string; script_name: string; source_head: string; target_head: string } | undefined;
  const failed = last?.state === 'failed' && last.source_head === sourceHead && last.target_head === targetHead ? last.script_name : null;
  const scripts = once('scripts', [sourceHead], () => scriptsOf(path, sourceHead));
  // Nobody gets around the test of a project by taking it out of its package.json.
  const tested = hasTest(scripts) || member && hasTest(scriptsOf(path, targetHead));
  return { script: failed ?? (tested ? 'test' : null), others: Object.keys(scripts).some(name => name !== 'test') };
}
