import { gitPathOptions } from './git-long-paths';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { RUN_COMMITS_LIMIT, RUN_RESULTS_LIMIT, type ExpandRunDiff, type RunDiffPreview, type RunDiffRequest, type RunResult } from '../shared/run-results';
import type { ExpandedCardDiff } from '../shared/diff-review';
import { USAGE_DAYS, type RunGitChanges } from '../shared/usage';
import { checkedDiffPaths, expandChanges, readCommit, readFittingChanges, repositoryDiff, type DiffGit } from './diff-review';
import { changedTheGame } from './roblox-studio';
import { handoffNotes } from './run-handoff';
import { RUN_SAVE } from './run-saves';
import type { StudioStore } from './store';
import { takenBackSpans } from './taken-back';

/** Commits read in one go. Older runs keep their numbers and only lose the list of their commits. */
const HISTORY = 4_000;
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
type ReadGit = (cwd: string, args: string[]) => Promise<string | null>;
interface Commit { parents: string[]; at: string; subject: string }

const readGit: ReadGit = (cwd, args) => new Promise(done => {
  execFile('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', ...args], { cwd, encoding: 'utf8', timeout: 10_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } }, (error, stdout) => done(error ? null : stdout));
});

/** One Git process for all runs. The branches of the cards live in the same repository. */
async function history(cwd: string, read: ReadGit): Promise<{ head: string; commits: Map<string, Commit> } | null> {
  const [head, log] = await Promise.all([
    read(cwd, ['rev-parse', '--verify', 'HEAD']),
    read(cwd, ['log', '--all', '--no-show-signature', `--max-count=${HISTORY}`, '--format=%H%x00%P%x00%cI%x00%<(200,trunc)%s', 'HEAD']),
  ]);
  const tip = head?.trim();
  if (!tip || !oid.test(tip) || log === null) return null;
  const commits = new Map<string, Commit>();
  for (const line of log.split('\n')) {
    const [hash = '', parents = '', at = '', subject = ''] = line.split('\0');
    if (oid.test(hash)) commits.set(hash, { parents: parents.split(' ').filter(Boolean), at, subject: subject.trim() });
  }
  return { head: tip, commits };
}

/** Everything reachable from a commit. `whole` is false once the walk leaves what was read. */
function reachable(from: string, commits: Map<string, Commit>, without?: Set<string>): { found: Set<string>; whole: boolean } {
  const found = new Set<string>(), waiting = [from];
  let whole = true;
  while (waiting.length) {
    const hash = waiting.pop()!;
    if (found.has(hash) || without?.has(hash)) continue;
    const commit = commits.get(hash);
    if (!commit) { whole = false; continue; }
    found.add(hash);
    waiting.push(...commit.parents);
  }
  return { found, whole };
}

/** Runs whose card was tested after they ended, or is being tested now. */
const testedRuns = (store: StudioStore, ids: readonly string[]) => new Set(store.db.prepare(`SELECT s.id FROM sessions s
  WHERE s.id IN (SELECT value FROM json_each(?)) AND EXISTS (SELECT 1 FROM card_test_runs t
    WHERE t.card_id = s.card_id AND t.state <> 'none' AND t.started_at >= s.ended_at)`).pluck().all(JSON.stringify(ids)) as string[]);

/** Of runs without a changed file: those that worked in Roblox Studio instead. */
const gameRuns = ({ db }: StudioStore, runs: readonly RunResult['run'][]) => new Set((db.prepare(`SELECT id, substr(output, -6000) AS output FROM sessions
  WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(runs.filter(run => !run.changes?.files).map(run => run.id))) as Array<{ id: string; output: string }>)
  .flatMap(({ id, output }) => changedTheGame(output) ? id : []));

/** Older runs than the usage view reaches have no numbers. */
const numbersSince = () => new Date(Date.now() - (USAGE_DAYS * 24 - 1) * 3_600_000).toISOString();

/** The earlier run of the same card whose work each of these runs found and left untouched. */
function untouchedWork(store: StudioStore, projectId: string, runs: readonly RunResult['run'][]) {
  const made = store.db.prepare(`SELECT s.id, s.started_at AS at FROM sessions s JOIN session_run_evidence e ON e.session_id = s.id
      JOIN session_run_git_result g ON g.session_id = s.id
    WHERE s.card_id = (SELECT card_id FROM sessions WHERE id = @id) AND (s.started_at, s.rowid) < (SELECT started_at, rowid FROM sessions WHERE id = @id)
      AND s.started_at > @reach AND COALESCE(${RUN_SAVE}, g.git_head) = @head AND e.git_head <> @head ORDER BY s.started_at DESC, s.rowid DESC LIMIT 1`), reach = numbersSince();
  const earlier = new Map(runs.flatMap(({ id, changes }) => {
    const found = changes && !changes.files && !changes.open && changes.base === changes.head ? made.get({ id, reach, head: changes.head }) as { id: string; at: string } | undefined : undefined;
    return found ? [[id, found] as const] : [];
  }));
  if (!earlier.size) return new Map<string, { id: string; changes: RunGitChanges }>();
  const since = [...earlier.values()].map(({ at }) => at).sort()[0]!;
  const numbers = new Map(store.usageSessions({ projectId, since }).sessions.map(run => [run.id, run.changes]));
  return new Map([...earlier].flatMap(([run, { id }]) => { const changes = numbers.get(id); return changes ? [[run, { id, changes }] as const] : []; }));
}

export async function runResults(store: StudioStore, input: { projectId: string; sessionIds: string[] }, read: ReadGit = readGit): Promise<RunResult[]> {
  if (!input || typeof input.projectId !== 'string' || !Array.isArray(input.sessionIds) || input.sessionIds.length > RUN_RESULTS_LIMIT
    || input.sessionIds.some(id => typeof id !== 'string')) throw new Error('Diese Abfrage der Ergebnisse ist ungültig.');
  const project = store.project(input.projectId);
  const ids = new Set(input.sessionIds);
  if (!ids.size) return [];
  // Runs of another project and removed ones are left out.
  const { since } = store.db.prepare(`SELECT MIN(started_at) AS since FROM sessions WHERE project_id = ? AND started_at > ?
    AND id IN (SELECT value FROM json_each(?))`).get(project.id, numbersSince(), JSON.stringify([...ids])) as { since: string | null };
  if (!since) return [];
  const runs = store.usageSessions({ projectId: project.id, since }).sessions.filter(run => ids.has(run.id));
  const git = runs.some(run => run.changes) ? await history(project.path, read) : null;
  const inHead = git && reachable(git.head, git.commits);
  // Still in the history, but a later commit took them out of the project again.
  const undone = new Set(git ? takenBackSpans(store.db, project.id).flatMap(([before, after]) => [...reachable(after, git.commits, reachable(before, git.commits).found).found]) : []);
  const inGit = (run: RunResult['run']): RunResult => {
    const { base, head } = run.changes ?? {};
    if (!git || !inHead || !base || !head || base === head) return { run, commits: run.changes && base === head ? [] : null, commitCount: 0, inProject: null };
    const inProject = inHead.found.has(head) ? !undone.has(head) : git.commits.has(head) && inHead.whole ? false : null;
    // Without the start in reach the walk would list the whole project as work of this run.
    if (!git.commits.has(base) || !git.commits.has(head)) return { run, commits: null, commitCount: 0, inProject };
    const own = [...reachable(head, git.commits, reachable(base, git.commits).found).found]
      .map(commit => ({ commit, ...git.commits.get(commit)! })).filter(commit => commit.parents.length < 2);
    const order = new Map([...git.commits.keys()].map((hash, index) => [hash, index]));
    own.sort((a, b) => order.get(a.commit)! - order.get(b.commit)!);
    return { run, commits: own.slice(0, RUN_COMMITS_LIMIT).map(({ commit, subject, at }) => ({ commit, subject, at })), commitCount: own.length, inProject };
  };
  const known = runs.map(run => run.id), notes = handoffNotes(store.db, known), tested = testedRuns(store, known), games = gameRuns(store, runs);
  const untouched = untouchedWork(store, project.id, runs);
  return runs.map((run): RunResult => {
    const handoff = notes.get(run.id), work = untouched.get(run.id), stands = work && inGit({ ...run, changes: work.changes });
    return { ...(stands && stands.inProject !== true ? { ...stands, earlier: work!.id } : inGit(run)), ...(handoff && { handoff }), ...(tested.has(run.id) && { tested: true as const }), ...(games.has(run.id) && { inGame: true as const }) };
  });
}

function readRunDiff(store: StudioStore, input: RunDiffRequest): { preview: RunDiffPreview; run: DiffGit; range: string[] } | null {
  if (!input || typeof input.projectId !== 'string' || typeof input.sessionId !== 'string' || typeof input.ignoreWhitespace !== 'boolean')
    throw new Error('Dieser Vergleich ist unbekannt.');
  const session = store.sessionForProject(input.projectId, input.sessionId);
  const changes = store.db.prepare(`SELECT e.git_head AS base, COALESCE(${RUN_SAVE}, g.git_head) AS head, g.git_dirty AND ${RUN_SAVE} IS NULL AS open,
      g.preexisting_changes OR COALESCE(l.mixed, 0) AS mixed
    FROM sessions s JOIN session_run_evidence e ON e.session_id = s.id JOIN session_run_git_result g ON g.session_id = s.id
    LEFT JOIN session_run_git_lines l ON l.session_id = s.id WHERE s.id = ?`)
    .get(session.id) as { base: string | null; head: string; open: number; mixed: number } | undefined;
  if (!changes?.base || changes.base === changes.head || !oid.test(changes.base) || !oid.test(changes.head)) return null;
  const run = repositoryDiff(store.project(session.projectId).path);
  const range = [changes.base, changes.head];
  // A removed branch can take its commits along. Then only the recorded numbers are left.
  try { for (const commit of range) run(['cat-file', '-e', `${commit}^{commit}`], 32_000); } catch { return null; }
  const { raw, files } = readFittingChanges(run, range, input.ignoreWhitespace);
  const { head } = readCommit(run, changes.head);
  const fingerprint = createHash('sha256').update(JSON.stringify([session.id, ...range, raw])).digest('hex');
  return { run, range, preview: { scope: 'base', ignoreWhitespace: input.ignoreWhitespace, sessionId: session.id, from: changes.base, head,
    fingerprint, files, open: changes.open === 1, mixed: changes.mixed === 1 } };
}

/** Read-only. Also shows the work of a run whose folder is gone or whose card was adopted long ago. */
export function previewRunDiff(store: StudioStore, input: RunDiffRequest): RunDiffPreview | null {
  return readRunDiff(store, input)?.preview ?? null;
}

export function expandRunDiff(store: StudioStore, input: ExpandRunDiff): ExpandedCardDiff {
  checkedDiffPaths(input?.paths);
  const read = readRunDiff(store, input);
  if (!read) throw new Error('Dieser Vergleich ist unbekannt.');
  return expandChanges(read.run, read.range, read.preview, input);
}
