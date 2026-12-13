import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isAbsolute } from 'node:path';
import type Database from 'better-sqlite3';
import { TEAM_CARD_LIMIT, type TeamCoordinationGroup } from '../shared/team-coordination';
import type { TeamManagerRunStatus } from '../shared/team-manager-coordination';

type CombinedTest = { state: 'passed' | 'failed'; detail: string; head: string; at: string };
type Receipt = Omit<CombinedTest, 'detail'> & {
  id: number; repo: string; target: string; started: string; scriptHash: string; cards: number;
};
type Result = { runId: string; cardId: string; base: string; head: string; fileCount: number; pathHashes: string };
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const sha = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const iso = (value: string) => typeof value === 'string' && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString() === value;

/** Compare immutable Git objects only. Never check out a file, run a test or contact a remote. */
function containsResults(test: Receipt, results: Result[], group: TeamCoordinationGroup): boolean {
  const base = results[0]!.base;
  const heads = results.map((r) => r.head);
  const deadline = Date.now() + 2500;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const empty = process.platform === 'win32' ? 'NUL' : '/dev/null';
  const git = (...args: string[]) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error();
    const out = spawnSync('git', ['--git-dir=.', '-c', 'core.fsmonitor=false', '-c', 'core.commitGraph=false',
      '-c', 'protocol.allow=never', ...args], { cwd: test.repo, windowsHide: true, timeout: remaining,
      maxBuffer: 256 * 1024, env: { ...env, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1',
        GIT_GRAFT_FILE: empty, GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' } });
    if (out.error || out.status !== 0) throw new Error();
    return new TextDecoder('utf-8', { fatal: true }).decode(out.stdout);
  };
  // The base must be an ancestor of every run. Only the tested commit may be maximal among the tips.
  if (git('merge-base', '--octopus', base, ...heads).trim() !== base ||
    git('merge-base', '--independent', test.head, test.target, ...heads).trim() !== test.head) return false;

  // An ancestor may have been reverted or overwritten. Compare paths, object IDs and modes against
  // the same base. Split renames into deletion + addition so an old path cannot quietly reappear.
  const changes = (head: string) => {
    const fields = git('diff-tree', '--no-commit-id', '-r', '-z', '--raw', '--no-abbrev', '--no-renames',
      '--ignore-submodules=none', '--no-ext-diff', '--no-textconv', base, head, '--').split('\0');
    const entries = new Map<string, string>();
    if (fields.pop() !== '' || fields.length % 2 !== 0) throw new Error();
    for (let i = 0; i < fields.length; i += 2) {
      const meta = fields[i]!, path = fields[i + 1]!;
      if (!path || entries.has(path) || !meta.startsWith(':')) throw new Error();
      entries.set(path, meta);
    }
    return entries;
  };
  const combined = changes(test.head);
  const seen = new Set<string>();
  for (const result of results) {
    const files = changes(result.head);
    if (files.size !== result.fileCount) return false;
    const hashes = [...files.keys()].sort().map((path) => sha([group.id, group.revision, path.normalize('NFC').toLowerCase()]));
    if (JSON.stringify(hashes) !== result.pathHashes) return false;
    for (const [path, meta] of files) {
      if (seen.has(path) || combined.get(path) !== meta) return false;
      seen.add(path);
    }
  }
  return true;
}

// Only cache the immutable ancestry/tree comparison. Every read rechecks the latest test, sessions,
// group and card revisions against SQLite. Never store file names, test output or project paths here.
type CachedProof = { matches: boolean; retryAt?: number };
const verified = new WeakMap<Database.Database, Map<string, CachedProof>>();

export function combinedManagerTest(db: Database.Database, group: TeamCoordinationGroup,
  runs: TeamManagerRunStatus[]): CombinedTest | null {
  if (group.stale || group.cards.length < 2 || group.cards.length > TEAM_CARD_LIMIT || runs.length !== group.cards.length
    || group.cards.some((c) => c.changed || !c.active) || runs.some((r) => r.state !== 'finished' || !r.runId)) return null;

  // Select the latest attempt before filtering by result. A new failure, stale or running test
  // must never fall back to an older passing test on another participating card.
  const test = db.prepare(`SELECT t.id, t.state, t.source_head AS head, t.target_head AS target, t.ended_at AS at,
      t.started_at AS started, t.script_hash AS scriptHash, i.repository_key AS repo,
      (SELECT count(*) FROM team_coordination_cards WHERE group_id = g.id) AS cards
    FROM team_coordination_groups g
    JOIN integration_test_runs t ON t.id = (
      SELECT max((SELECT id FROM integration_test_runs WHERE item_id = item.id ORDER BY id DESC LIMIT 1))
      FROM team_coordination_cards link JOIN integration_items item ON item.card_id = link.card_id
      WHERE link.group_id = g.id AND item.project_id = g.project_id)
    JOIN integration_items i ON i.id = t.item_id AND t.card_id = i.card_id AND i.project_id = g.project_id
    JOIN integration_test_config cfg ON cfg.project_id = g.project_id AND cfg.script_name = t.script_name
    WHERE g.id = ? AND g.revision = ? AND i.source_kind = 'local-run' AND i.state IN ('ready','integrated')
      AND i.source_head = t.source_head AND i.target_head = t.target_head AND i.card_fingerprint = t.card_fingerprint
      AND t.transfer_id IS NULL AND t.manifest_sha256 IS NULL AND t.owner_pid IS NULL
      AND ((t.state = 'passed' AND t.exit_code = 0) OR (t.state = 'failed' AND t.exit_code <> 0))`)
    .get(group.id, group.revision) as Receipt | undefined;
  if (!test || test.cards !== runs.length || !oid.test(test.head) || !oid.test(test.target)
    || !/^[a-f0-9]{64}$/.test(test.scriptHash) || !iso(test.at) || !iso(test.started) || test.started > test.at
    || !isAbsolute(test.repo) || /^[\\/]{2}/.test(test.repo)) return null;

  const results = db.prepare(`SELECT b.run_id AS runId, c.id AS cardId, e.git_head AS base, r.git_head AS head,
      r.file_count AS fileCount, b.path_hashes AS pathHashes
    FROM team_coordination_groups g JOIN team_coordination_cards link ON link.group_id = g.id
    JOIN cards c ON c.id = link.card_id AND c.project_id = g.project_id AND c.archived_at IS NULL
    JOIN team_manager_runs b ON b.rowid = (SELECT max(rowid) FROM team_manager_runs
      WHERE group_id = g.id AND revision = g.revision AND card_id = c.id)
    JOIN sessions s ON s.id = b.run_id AND s.card_id = c.id AND s.project_id = g.project_id
    JOIN session_card_revisions v ON v.session_id = s.id AND v.card_id = c.id AND v.content_revision = c.content_revision
    JOIN session_run_evidence e ON e.session_id = s.id AND e.git_scope = 'card-worktree' AND e.git_dirty = 0
    JOIN session_run_git_result r ON r.session_id = s.id AND r.git_scope = 'card-worktree'
    WHERE g.id = ? AND g.revision = ? AND b.origin = 'local' AND s.state = 'exited' AND s.exit_code = 0
      AND s.worktree_path IS NOT NULL AND s.ended_at <= r.git_checked_at AND r.git_checked_at <= ?
      AND r.git_dirty = 0 AND r.preexisting_changes = 0 AND r.file_count BETWEEN 1 AND 99
      AND b.path_hashes IS NOT NULL ORDER BY link.position`).all(group.id, group.revision, test.started) as Result[];
  if (results.length !== runs.length || results.some((r, i) => r.cardId !== group.cards[i]!.id
    || !runs.some((run) => run.cardId === r.cardId && run.runId === r.runId) || !oid.test(r.base)
    || !oid.test(r.head) || r.base === r.head || r.base !== results[0]!.base)) return null;

  const key = sha([test, group.id, group.revision, results]);
  const cache = verified.get(db) ?? new Map<string, CachedProof>();
  let proof = cache.get(key);
  if (!proof || (proof.retryAt !== undefined && proof.retryAt <= Date.now())) {
    if (cache.size >= 64) cache.delete(cache.keys().next().value!);
    try { proof = { matches: containsResults(test, results, group) }; }
    catch { proof = { matches: false, retryAt: Date.now() + 30_000 }; }
    cache.set(key, proof);
    verified.set(db, cache);
  }
  if (!proof.matches) return null;
  return { state: test.state, head: test.head, at: test.at, detail: test.state === 'passed'
    ? 'Der npm-Test am gemeinsamen Commit aller Karten war erfolgreich.'
    : 'Der npm-Test am gemeinsamen Commit aller Karten ist fehlgeschlagen.' };
}
