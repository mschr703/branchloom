import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import type { ChangelogReversal, ChangelogReversalDecision, ChangelogReversalStep } from '../shared/changelog';
import { projectPauseRequested } from './project-pause';
import type { StudioStore } from './store';
import { localProject } from './worktree-basis';
import { gitEnvironment, gitOptions, oid } from './worktree-inspection';

const execute = promisify(execFile);
const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const stale = 'Die Rücknahme konnte nicht mehr bestätigt werden. Bitte aktualisiere den Changelog.';
const limit = 100;
type Commit = { hash: string; tree: string; parents: string[] };
type Observation = ChangelogReversalStep & { capturedAt: string; checkedAt: string; eligible: number };
type Mark = { intentional: number; revision: number };
type Match = { fingerprint: string; view: ChangelogReversal };
const active = (store: StudioStore, id: string) => localProject(store, id) && !projectPauseRequested(store, id);

/** Only commit headers. No diff, numstat, blob, message, working-tree scan or remote lookup. */
async function lineage(store: StudioStore, projectId: string, expectedHead: string) {
  if (!oid.test(expectedHead) || !active(store, projectId)) return;
  const path = store.project(projectId).path;
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path)) return;
  const [root, admin] = await Promise.all([lstat(path), lstat(join(path, '.git'))]);
  if (!root.isDirectory() || !admin.isDirectory()) return;
  const empty = process.platform === 'win32' ? 'NUL' : '/dev/null';
  const env = { ...gitEnvironment(), GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1', GIT_GRAFT_FILE: empty };
  const deadline = Date.now() + 2500;
  async function metadata(args: string[]) {
    const timeout = deadline - Date.now();
    if (timeout <= 0) throw Error(stale);
    const { stdout } = await execute('git', ['--git-dir=.git', ...gitOptions, '-c', 'core.commitGraph=false',
      '-c', 'protocol.allow=never', ...args], { cwd: path, windowsHide: true, encoding: 'utf8', env,
      maxBuffer: 128 * 1024, timeout });
    return stdout;
  }
  const output = await metadata(['log', '--no-patch', '--no-decorate', '--no-show-signature', '--no-notes', '--no-color',
    '--no-ext-diff', '--no-textconv', '--first-parent', '--max-count=' + (limit + 1), '--format=%H%x09%T%x09%P', 'HEAD', '--']);
  if (!output.endsWith('\n')) return;
  const commits: Commit[] = [];
  for (const line of output.slice(0, -1).split('\n')) {
    const [hash, tree, parentList, extra] = line.split('\t');
    if (!hash || !tree || parentList === undefined || extra !== undefined) return;
    const parents = parentList ? parentList.split(' ') : [];
    if (![hash, tree, ...parents].every(value => oid.test(value) && value.length === expectedHead.length) ||
        hash !== (commits.length ? commits.at(-1)!.parents[0] : expectedHead)) return;
    commits.push({ hash, tree, parents });
  }
  if (commits.length < 3 || new Set(commits.map(item => item.hash)).size !== commits.length ||
    (await metadata(['rev-parse', '--verify', 'HEAD'])).trim() !== expectedHead) return;
  return { path, commits: commits.reverse() };
}

function observations(store: StudioStore, projectId: string, commits: Commit[]) {
  // Select before filtering for success. A second observed change ending at the same
  // commit makes its attribution ambiguous, even if one of the launches failed.
  const ends = commits.slice(1).map(commit => commit.hash);
  const rows = store.db.prepare(`SELECT s.id AS sessionId, s.agent_id AS agentId, l.agent_name AS agentName, s.worktree_path AS worktree,
    c.id AS cardId, c.title AS cardTitle, v.content_revision AS cardRevision, c.content_revision AS currentRevision,
    l.git_head AS [before], r.git_head AS [after], l.git_checked_at AS checkedAt,
    r.git_checked_at AS observedAt, f.git_capture_finished_at AS capturedAt,
    (s.state='exited' AND s.exit_code=0 AND s.interrupted_at IS NULL AND c.archived_at IS NULL
      AND l.prompt_delivery IN ('argv','pty-written') AND l.git_dirty=0 AND r.git_dirty=0
      AND NOT EXISTS (SELECT 1 FROM json_each(l.sources_json) WHERE value='team-coordination')
      AND r.preexisting_changes=0 AND r.file_count>0 AND l.git_scope=r.git_scope
      AND l.git_scope=CASE WHEN s.worktree_path IS NULL THEN 'project' ELSE 'card-worktree' END
      AND f.stop_requested_at IS NULL AND f.process_exit_code=0 AND f.git_capture_state='captured'
      AND strftime('%Y-%m-%dT%H:%M:%fZ',s.started_at)=s.started_at
      AND strftime('%Y-%m-%dT%H:%M:%fZ',s.ended_at)=s.ended_at
      AND strftime('%Y-%m-%dT%H:%M:%fZ',f.process_exited_at)=f.process_exited_at
      AND l.git_checked_at<=s.started_at AND s.started_at<=f.process_exited_at AND f.process_exited_at<=s.ended_at
      AND s.ended_at<=r.git_checked_at AND r.git_checked_at<=f.git_capture_finished_at
      AND NOT EXISTS (SELECT 1 FROM sessions peer WHERE peer.id<>s.id AND peer.project_id=s.project_id
        AND peer.worktree_path IS s.worktree_path AND peer.started_at<f.git_capture_finished_at
        AND (peer.ended_at IS NULL OR peer.ended_at>l.git_checked_at))) AS eligible
    FROM session_run_git_result r JOIN sessions s ON s.id=r.session_id
    JOIN cards c ON c.id=s.card_id AND c.project_id=s.project_id
    LEFT JOIN session_run_evidence l ON l.session_id=s.id
    LEFT JOIN session_card_revisions v ON v.session_id=s.id AND v.card_id=c.id
    LEFT JOIN session_finalizations f ON f.session_id=s.id
    WHERE s.project_id=? AND r.git_head IS NOT l.git_head AND r.git_head IN (${ends.map(() => '?').join(',')})
    LIMIT ${limit * 2 + 1}`).all(projectId, ...ends) as Array<Observation & { worktree: string | null }>;
  const byEnd = new Map<string, Observation | null>();
  if (rows.length > limit * 2) return byEnd;
  for (const { worktree, ...row } of rows) {
    // Never open a former worktree. Only an app-managed card checkout can supply a worktree observation.
    const valid = row.eligible === 1 && row.agentName?.trim() && row.agentName.length <= 80 &&
      (worktree === null || worktree === join(store.worktreeBase, projectId, row.cardId)) &&
      Number.isSafeInteger(row.cardRevision) && row.cardRevision >= 0 && row.currentRevision >= row.cardRevision &&
      [row.checkedAt, row.observedAt, row.capturedAt].every(time => Number.isFinite(Date.parse(time)) &&
        new Date(time).toISOString() === time);
    byEnd.set(row.after, valid && !byEnd.has(row.after) ? row : null);
  }
  return byEnd;
}

function describe(projectId: string, head: string, chain: Observation[], mark?: Mark): Match {
  const steps = chain.map(({ checkedAt, capturedAt, eligible, ...step }) => step);
  // A new step makes a new history. An unrelated later commit doesn't erase a decision.
  const fingerprint = digest([projectId, steps.map(s => [s.before, s.after, s.cardId, s.cardRevision, s.sessionId])]);
  const reviewKey = digest([fingerprint, head, chain, mark?.revision ?? 0, mark?.intentional ?? 0]);
  return { fingerprint, view: { reviewKey, steps, intentional: mark?.intentional === 1 } };
}

function matches(store: StudioStore, projectId: string, path: string, commits: Commit[], since: string, until: string) {
  if (!active(store, projectId) || store.project(projectId).path !== path) return [];
  const head = commits.at(-1)!.hash;
  const byEnd = observations(store, projectId, commits);
  const marks = store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='changelog_reversal_marks'").get()
    ? store.db.prepare('SELECT intentional, revision FROM changelog_reversal_marks WHERE project_id=? AND fingerprint=?')
    : null;
  const results: Match[] = [];
  let chain: Observation[] = [];
  function finish() {
    if (chain.length >= 2 && new Set(chain.map(step => step.cardId)).size >= 2 && chain.at(-1)!.observedAt >= since) {
      const match = describe(projectId, head, chain);
      const mark = marks?.get(projectId, match.fingerprint) as Mark | undefined;
      results.push(mark ? describe(projectId, head, chain, mark) : match);
    }
    chain = [];
  }
  for (let i = 1; i < commits.length; i++) {
    const current = commits[i]!, previous = commits[i - 1]!;
    const step = byEnd.get(current.hash);
    if (!step || step.before !== previous.hash || step.capturedAt > until ||
      current.parents.length !== 1 || current.tree === previous.tree) { finish(); continue; }
    // A -> B -> A means equality of the complete tracked tree, not coinciding path names or line counts.
    if (chain.length && (commits[i - 2]!.tree !== current.tree || chain.at(-1)!.capturedAt > step.checkedAt)) finish();
    chain.push(step);
  }
  finish();
  return results.reverse();
}

export async function changelogReversals(store: StudioStore, projectId: string, head: string, since: string, until: string) {
  try {
    if (!active(store, projectId) || !store.db.prepare(`SELECT 1 FROM sessions s JOIN session_run_git_result r ON r.session_id=s.id
      JOIN session_run_evidence l ON l.session_id=s.id WHERE s.project_id=? AND l.git_head<>r.git_head
      AND l.git_dirty=0 AND r.git_dirty=0 LIMIT 1 OFFSET 1`).get(projectId)) return [];
    const history = await lineage(store, projectId, head);
    return history ? matches(store, projectId, history.path, history.commits, since, until).map(match => match.view) : [];
  } catch { return []; } // Incomplete evidence must not hide independent changelog sources.
}

export async function setChangelogReversalIntent(store: StudioStore, input: ChangelogReversalDecision) {
  try {
    if (!input || typeof input.projectId !== 'string' || typeof input.expectedHead !== 'string' ||
      typeof input.reviewKey !== 'string' || !/^[a-f0-9]{64}$/.test(input.reviewKey) ||
      typeof input.intentional !== 'boolean') throw Error(stale);
    const { projectId, expectedHead, reviewKey, intentional } = input;
    const history = await lineage(store, projectId, expectedHead);
    if (!history) throw Error(stale);
    return store.db.transaction(() => {
      const result = () => matches(store, projectId, history.path, history.commits, '', new Date().toISOString());
      const match = result().find(item => item.view.reviewKey === reviewKey);
      if (!match || match.view.intentional === intentional) throw Error(stale);
      // Only a deliberate change creates this table. Keep the revision after undo to reject replay.
      store.db.exec(`CREATE TABLE IF NOT EXISTS changelog_reversal_marks (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        fingerprint TEXT NOT NULL, intentional INTEGER NOT NULL CHECK (intentional IN (0,1)),
        revision INTEGER NOT NULL, PRIMARY KEY(project_id, fingerprint))`);
      store.db.prepare(`INSERT INTO changelog_reversal_marks VALUES (?,?,?,1)
        ON CONFLICT(project_id, fingerprint) DO UPDATE SET intentional=excluded.intentional, revision=revision+1`)
        .run(projectId, match.fingerprint, Number(intentional));
      const saved = result().find(item => item.fingerprint === match.fingerprint);
      if (!saved || saved.view.intentional !== intentional) throw Error(stale);
      return saved.view;
    }).immediate();
  } catch { throw Error(stale); }
}
