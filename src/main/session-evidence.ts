import { execFile, spawnSync } from 'node:child_process';
import { recordLocalManagerResult } from './team-manager-results';
import { installModelCalls } from './model-calls';
import { installRunGitLines, readRunGitLines, saveRunGitLines } from './run-git-lines';
import { installRunSaves } from './run-saves';
import { gitOptions, localGitEnvironment, names } from './worktree-inspection';
import { readSaveProof } from './run-save-proof';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import type Database from 'better-sqlite3';
import { assertRunMemory, runSources, type RunGitPoint, type RunGitResult, type RunLaunchEvidence, type RunLinkedQa, type SessionRunEvidence, type VersionCheck } from '../shared/session-evidence';
import type { GitMemoryReceipt } from '../shared/card-memory';
import type { StartPackageReceipt } from '../shared/start-package';
import type { StudioStore } from './store';
import { codexTokenUsage } from '../shared/usage';

type LaunchRow = {
  session_id: string; agent_name: string; agent_kind: RunLaunchEvidence['agentKind']; mode: RunLaunchEvidence['mode'];
  configured_model: string | null; configured_effort: RunLaunchEvidence['configuredEffort']; profile_argument_count: number;
  sources_json: string; prompt_delivery: RunLaunchEvidence['promptDelivery']; git_scope: RunGitPoint['scope'];
  git_head: string | null; git_dirty: number | null; git_checked_at: string; version: string | null;
  version_check: VersionCheck; version_checked_at: string | null; recorded_at: string;
};
type QaRow = RunLinkedQa & { report_id: string; linked_at: string; started_at: string; ended_at: string; requested_url: string; viewport_width: number; viewport_height: number };
type GitResultRow = { git_scope: RunGitPoint['scope']; git_head: string; git_dirty: number; git_checked_at: string;
  files_json: string; file_count: number; truncated: number; preexisting_changes: number };

export function installSessionEvidence(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS session_run_evidence (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    agent_name TEXT NOT NULL, agent_kind TEXT NOT NULL, mode TEXT NOT NULL,
    configured_model TEXT, configured_effort TEXT, profile_argument_count INTEGER NOT NULL,
    sources_json TEXT NOT NULL, prompt_delivery TEXT NOT NULL,
    git_scope TEXT NOT NULL, git_head TEXT, git_dirty INTEGER, git_checked_at TEXT NOT NULL,
    version TEXT, version_check TEXT NOT NULL, version_checked_at TEXT, recorded_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS session_local_reports (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    message TEXT NOT NULL CHECK(length(message) BETWEEN 1 AND 8000)
  );
  CREATE TABLE IF NOT EXISTS session_run_memory (
    session_id TEXT NOT NULL REFERENCES session_run_evidence(session_id) ON DELETE CASCADE,
    position INTEGER NOT NULL, source_id TEXT NOT NULL, kind TEXT NOT NULL,
    fingerprint TEXT NOT NULL, characters INTEGER NOT NULL, git_commit TEXT, git_state TEXT, PRIMARY KEY(session_id, position)
  );
  CREATE TABLE IF NOT EXISTS session_start_packages (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    characters INTEGER NOT NULL, parts_json TEXT NOT NULL, left_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS session_run_qa (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    report_id TEXT NOT NULL REFERENCES card_qa_reports(id) ON DELETE CASCADE,
    linked_at TEXT NOT NULL, PRIMARY KEY(session_id, report_id)
  );
  CREATE TABLE IF NOT EXISTS session_run_git_result (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    git_scope TEXT NOT NULL, git_head TEXT NOT NULL, git_dirty INTEGER NOT NULL, git_checked_at TEXT NOT NULL,
    files_json TEXT NOT NULL, file_count INTEGER NOT NULL, truncated INTEGER NOT NULL, preexisting_changes INTEGER NOT NULL
  );`);
  const columns = db.pragma('table_info(session_run_memory)') as Array<{ name: string }>;
  if (!columns.some(column => column.name === 'git_commit')) db.exec('ALTER TABLE session_run_memory ADD COLUMN git_commit TEXT');
  if (!columns.some(column => column.name === 'git_state')) db.exec('ALTER TABLE session_run_memory ADD COLUMN git_state TEXT');
  const packages = db.pragma('table_info(session_start_packages)') as Array<{ name: string }>;
  if (!packages.some(column => column.name === 'told_json')) db.exec('ALTER TABLE session_start_packages ADD COLUMN told_json TEXT');
  if (!packages.some(column => column.name === 'question_ids_json')) db.exec('ALTER TABLE session_start_packages ADD COLUMN question_ids_json TEXT');
  installRunGitLines(db);
  installRunSaves(db);
  installModelCalls(db);
}

const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const indexArgs = ['ls-files', '--cached', '-v', '-z', '--full-name', '--', ':/'];
const INDEX_BYTES = 8 * 1024 * 1024;

// Outside a sparse checkout a skip-worktree entry can hide a manual edit.
const sparseConfig = ['config', '--type=bool', '--get', 'core.sparseCheckout'];
function indexState(output: string, unmerged: boolean): 'regular' | 'sparse' | 'unknown' {
  if (output.includes('\uFFFD')) return 'unknown';
  let sparse = false;
  for (let start = 0; start < output.length;) {
    const end = output.indexOf('\0', start);
    if (end <= start + 2) return 'unknown';
    if (output.startsWith('S ', start)) sparse = true;
    // An unmerged path has one M record per index stage. Keep it visible
    // for a conflict-resolution run, never as evidence of a clean checkout.
    else if (!output.startsWith('H ', start) && !(unmerged && output.startsWith('M ', start))) return 'unknown';
    start = end + 1;
  }
  return sparse ? 'sparse' : 'regular';
}

const launchStatus = ['status', '--porcelain=v2', '--branch', '--no-ahead-behind', '--no-renames',
  '--untracked-files=normal', '--ignore-submodules=none', '-z'];
const launchHead = ['rev-parse', '--verify', 'HEAD'];

function launchState(output: string) {
  const rows = names(output);
  const revisions = rows.filter(line => line.startsWith('# branch.oid '));
  const head = revisions[0]?.slice('# branch.oid '.length);
  if (revisions.length !== 1 || !head || !oid.test(head)) throw Error('Git evidence unavailable');
  return { head, dirty: rows.some(line => !line.startsWith('# ')), unmerged: rows.some(line => line.startsWith('u ')) };
}

/** A team launch must be stoppable while Git reads the checkout. Its caller owns the deadline,
 * including the comparison against the work this run is continuing. */
export async function checkTeamLaunchGit(cwd: string, expected: string, signal: AbortSignal): Promise<{ dirty: boolean }> {
  const env = localGitEnvironment();
  async function read(args: string[], maxBuffer = 512 * 1024) {
    signal.throwIfAborted();
    const { stdout, stderr } = await execFileAsync('git', [...gitOptions, ...args], {
      cwd, env, signal, encoding: 'utf8', windowsHide: true, maxBuffer,
    });
    if (stderr.trim()) throw Error('Git evidence unavailable');
    return stdout;
  }
  const { head, dirty, unmerged } = launchState(await read(launchStatus));
  if (head !== expected) throw Error('Git checkout changed');
  const index = indexState(await read(indexArgs, INDEX_BYTES), unmerged);
  if (index === 'unknown' || (index === 'sparse' && (await read(sparseConfig)).trim() !== 'true'))
    throw Error('Git evidence unavailable');
  if ((await read(launchHead)).trim() !== head) throw Error('Git checkout changed');
  signal.throwIfAborted();
  return { dirty };
}

/** Bound the complete launch check, including the second HEAD read, to one deadline. On a busy computer each question
    can take more than a second. Without an answer most reviews no longer start by themselves and the next run hears nothing of this one. */
export function captureRunGit(cwd: string, scope: RunGitPoint['scope']): RunGitPoint {
  const checkedAt = new Date().toISOString();
  const unknown = { scope, head: null, dirty: null, checkedAt };
  const end = performance.now() + 10_000;
  const env = localGitEnvironment();
  function read(args: string[], maxBuffer = 512 * 1024) {
    const timeout = Math.floor(end - performance.now());
    if (timeout <= 0) throw Error('Git timeout');
    const git = spawnSync('git', [...gitOptions, ...args], {
      cwd, encoding: 'utf8', timeout, maxBuffer, windowsHide: true,
      env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (git.error || git.status !== 0 || git.stderr.trim()) throw Error('Git evidence unavailable');
    return git.stdout;
  }
  try {
    const { head, dirty: changes, unmerged } = launchState(read(launchStatus));
    // The branch line is still an observed baseline if a slow or incomplete
    // index check cannot establish a clean launch. It must not authorize adoption.
    try {
      let dirty: boolean | null = changes;
      // A visible change does not rule out additional hidden edits.
      const index = indexState(read(indexArgs, INDEX_BYTES), unmerged);
      if (index === 'unknown' || (index === 'sparse' && read(sparseConfig).trim() !== 'true')) dirty = null;
      if (read(launchHead).trim() !== head) return unknown;
      return { scope, head, dirty, checkedAt };
    } catch { return { ...unknown, head }; }
  } catch { return unknown; }
}

const execFileAsync = promisify(execFile);
export type GitResultCommand = (cwd: string, args: string[], signal: AbortSignal) => Promise<string | null>;

/** A run without this receipt offers nothing to adopt, and the release of a reviewer does not count. With several agents
    and a virus scanner each call can take a second. If time still runs out, Git is asked again: the folder stays
    reserved for this run until then, so a later answer describes the same work. */
const GIT_RESULT_DEADLINE_MS = 30_000, GIT_RESULT_ATTEMPTS = 3;

/** Async Git calls share one deadline, including checks before path collection. */
async function gitResultCommand(cwd: string, args: string[], signal: AbortSignal): Promise<string | null> {
  try {
    const { stdout, stderr } = await execFileAsync('git', [...gitOptions, '-c', 'core.quotePath=true', ...args], {
      cwd, encoding: 'utf8', signal, maxBuffer: args === indexArgs ? INDEX_BYTES : 256 * 1024, windowsHide: true,
      env: localGitEnvironment(),
    });
    if ((args[0] === 'status' && stderr.trim()) || stdout.includes('\uFFFD')) return null;
    return stdout;
  } catch { return null; }
}

/** Record files present in the checkout when this local process exits; never claim who edited them. */
export async function recordSessionGitResult(store: StudioStore, sessionId: string, cwd: string,
  options: { deadlineMs?: number; command?: GitResultCommand } = {}): Promise<boolean> {
  const session = store.session(sessionId);
  const launch = store.db.prepare(`SELECT git_scope, git_head, git_dirty FROM session_run_evidence e WHERE e.session_id = ?
    AND NOT EXISTS (SELECT 1 FROM session_run_git_result g WHERE g.session_id=e.session_id)`)
    .get(sessionId) as Pick<LaunchRow, 'git_scope' | 'git_head' | 'git_dirty'> | undefined;
  if (!launch?.git_head) return false;
  const expected = session.worktreePath ?? store.project(session.projectId).path;
  const samePath = process.platform === 'win32' ? resolve(cwd).toLowerCase() === resolve(expected).toLowerCase() : resolve(cwd) === resolve(expected);
  if (!samePath || launch.git_scope !== (session.worktreePath ? 'card-worktree' : 'project')) return false;
  for (let attempt = 1; attempt <= GIT_RESULT_ATTEMPTS; attempt++) {
    const signal = AbortSignal.timeout(options.deadlineMs ?? GIT_RESULT_DEADLINE_MS);
    if (await readSessionGitResult(store, sessionId, cwd, { ...launch, git_head: launch.git_head }, signal, options.command ?? gitResultCommand)) return true;
    if (!signal.aborted) return false;
  }
  return false;
}

/** One look at the folder. Every question in it shares the same deadline. */
async function readSessionGitResult(store: StudioStore, sessionId: string, cwd: string,
  launch: Pick<LaunchRow, 'git_scope' | 'git_dirty'> & { git_head: string }, signal: AbortSignal, command: GitResultCommand): Promise<boolean> {
  const run = async (args: string[]): Promise<string | null> => {
    if (signal.aborted) return null;
    return new Promise((resolveCommand) => {
      let done = false;
      const finish = (value: string | null) => {
        if (done) return;
        done = true;
        signal.removeEventListener('abort', onAbort);
        resolveCommand(value);
      };
      const onAbort = () => finish(null);
      signal.addEventListener('abort', onAbort, { once: true });
      void Promise.resolve().then(() => command(cwd, args, signal)).then(finish, () => finish(null));
    });
  };
  const checkedAt = new Date().toISOString();
  // Keep the entire file scan between HEAD reads. A commit during diff or ls-files
  // would otherwise attach another revision's files to this run's receipt.
  if (!oid.test(launch.git_head)) return false;
  const [revision, launchType] = await Promise.all([
    run(['rev-parse', '--verify', 'HEAD']),
    run(['cat-file', '-t', launch.git_head]),
  ]);
  const head = revision?.trim();
  if (!head || !oid.test(head) || launchType?.trim() !== 'commit') return false;
  if (head !== launch.git_head && await run(['merge-base', '--is-ancestor', launch.git_head, head]) === null) return false;
  const [status, trackedPaths, untrackedPaths, index] = await Promise.all([
    run(['status', '--porcelain=v1', '--untracked-files=normal', '--ignore-submodules=none']),
    run(['diff', '--name-only', '-z', '--no-ext-diff', '--no-textconv', launch.git_head, '--']),
    run(['ls-files', '--others', '--exclude-standard', '-z', '--']),
    run(indexArgs),
  ]);
  if (status === null || trackedPaths === null || untrackedPaths === null || index === null) return false;
  const state = indexState(index, /^(?:DD|AU|UD|UA|DU|AA|UU) /m.test(status));
  if (state === 'unknown' || (state === 'sparse' && (await run(sparseConfig))?.trim() !== 'true')) return false;
  if ((await run(['rev-parse', '--verify', 'HEAD']))?.trim() !== head || signal.aborted) return false;
  const dirty = Boolean(status.trim());
  if (!dirty && (untrackedPaths || (head === launch.git_head && trackedPaths))) return false;
  const point: RunGitPoint = { scope: launch.git_scope, head, dirty, checkedAt };
  const tracked = trackedPaths.split('\0').filter(Boolean);
  const untracked = untrackedPaths.split('\0').filter(Boolean);
  const paths = [...new Set([...tracked, ...untracked])].sort();
  const [lines, proof] = await Promise.all([
    readRunGitLines({ cwd, base: launch.git_head, head, untracked, signal, run }).catch(() => null),
    dirty && launch.git_scope === 'card-worktree' && launch.git_dirty === 0 && head === launch.git_head
      ? readSaveProof(store.db, sessionId, cwd, head, paths, signal, () =>
        run(['diff', '--name-only', '-z', '--diff-filter=D', '--no-renames', '--no-ext-diff', '--no-textconv', head, '--']))
        .catch(() => undefined) : undefined,
  ]);
  // Existing aggregate queries only accept 0 as a verified clean start. Keep
  // an unknown baseline mixed there and recover the distinction from the launch.
  const saved = store.db.prepare(`INSERT OR IGNORE INTO session_run_git_result
    (session_id, git_scope, git_head, git_dirty, git_checked_at, files_json, file_count, truncated, preexisting_changes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(sessionId, point.scope, point.head, Number(point.dirty),
    point.checkedAt, JSON.stringify(paths.slice(0, 8)), paths.length, Number(paths.length > 8), Number(launch.git_dirty !== 0));
  if (saved.changes && launch.git_scope === 'card-worktree' && launch.git_dirty === 0) {
    try { recordLocalManagerResult(store.db, sessionId, cwd, paths); }
    catch { /* Missing manager evidence keeps the agreement pending. Keep the Git receipt. */ }
  }
  if (saved.changes && lines) saveRunGitLines(store.db, sessionId, lines);
  if (saved.changes && lines && proof && !signal.aborted) {
    try { store.db.prepare('INSERT INTO session_run_save_proofs (session_id, digest) VALUES (?, ?)').run(sessionId, proof); }
    catch { /* Optional evidence cannot invalidate the normal Git receipt. */ }
  }
  return saved.changes === 1;
}

export function recordSessionLaunch(store: StudioStore, input: Omit<RunLaunchEvidence, 'version' | 'versionCheck' | 'versionCheckedAt' | 'recordedAt'>): void {
  store.session(input.sessionId);
  if (input.agentName.length > 80 || !Array.isArray(input.sources) || input.sources.length > runSources.length
    || input.sources.some(source => !runSources.includes(source))
    || new Set(input.sources).size !== input.sources.length
    || input.sources.includes('card-memory') !== (input.memory !== undefined)) throw new Error('Ungültiger Laufbeleg.');
  if (input.memory !== undefined) assertRunMemory(input.memory);
  store.db.transaction(() => {
    store.db.prepare(`INSERT INTO session_run_evidence (session_id, agent_name, agent_kind, mode,
      configured_model, configured_effort, profile_argument_count, sources_json, prompt_delivery,
      git_scope, git_head, git_dirty, git_checked_at, version, version_check, version_checked_at, recorded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'unchecked', NULL, ?)`)
      .run(input.sessionId, input.agentName, input.agentKind, input.mode, input.configuredModel,
        input.configuredEffort, input.profileArgumentCount, JSON.stringify(input.sources), input.promptDelivery,
        input.git.scope, input.git.head, input.git.dirty === null ? null : Number(input.git.dirty), input.git.checkedAt, new Date().toISOString());
    if (input.memory) {
      const insert = store.db.prepare(`INSERT INTO session_run_memory
        (session_id, position, source_id, kind, fingerprint, characters, git_commit, git_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      input.memory.forEach(({ id, kind, fingerprint, characters, git }, index) =>
        insert.run(input.sessionId, index, id, kind, fingerprint, characters, git?.commit ?? null, git?.state ?? null));
    }
  })();
}

/** Which parts went along and which stayed behind. Never the text, it can hold private words of the card. */
export function recordSessionStartPackage(store: StudioStore, sessionId: string, { characters, parts, left }: StartPackageReceipt,
  pendingQuestions: readonly { id: string; answerId: string }[] = []): void {
  // A review is a separate conversation. Missing older entries need not invalidate the full replies at the front.
  const count = parts.some(part => part.id === 'review') ? 0 : parts.find(part => part.id === 'answers')?.count ?? 0;
  store.db.prepare('INSERT INTO session_start_packages (session_id, characters, parts_json, left_json, question_ids_json) VALUES (?, ?, ?, ?, ?)')
    .run(sessionId, characters, JSON.stringify(parts), JSON.stringify(left), JSON.stringify(Object.fromEntries(pendingQuestions.slice(0, count).map(({ id, answerId }) => [id, answerId]))));
}

/** Called only for a known CLI after its bounded local --version check, never for custom programs. */
export function recordSessionVersion(store: StudioStore, sessionId: string, status: Exclude<VersionCheck, 'unchecked'>, version: string | null): void {
  if (!['ready', 'timeout', 'error'].includes(status) || (version && version.length > 160)) throw new Error('Ungültige CLI-Versionsprüfung.');
  store.db.prepare('UPDATE session_run_evidence SET version = ?, version_check = ?, version_checked_at = ? WHERE session_id = ?')
    .run(status === 'ready' ? version : null, status, new Date().toISOString(), sessionId);
}

/** Local PTY write returned without throwing. This does not prove CLI receipt or processing. */
export function recordSessionPromptWrite(store: StudioStore, sessionId: string): void {
  store.db.prepare("UPDATE session_run_evidence SET prompt_delivery = 'pty-written' WHERE session_id = ? AND prompt_delivery = 'pty-delayed'").run(sessionId);
}

function checkedSession(store: StudioStore, input: { projectId: string; sessionId: string }) {
  if (!input || typeof input.projectId !== 'string' || typeof input.sessionId !== 'string') throw new Error('Ungültige Laufbelegabfrage.');
  return store.sessionForProject(input.projectId, input.sessionId);
}

export function sessionRunEvidence(store: StudioStore, input: { projectId: string; sessionId: string }): SessionRunEvidence {
  const session = checkedSession(store, input);
  const row = store.db.prepare('SELECT * FROM session_run_evidence WHERE session_id = ?').get(session.id) as LaunchRow | undefined;
  const receipt = store.db.prepare('SELECT input_tokens, cached_input_tokens, output_tokens FROM session_codex_usage WHERE session_id = ?')
    .get(session.id) as { input_tokens: number | null; cached_input_tokens: number | null; output_tokens: number | null } | undefined;
  const tokens = receipt && codexTokenUsage(receipt.input_tokens, receipt.cached_input_tokens, receipt.output_tokens);
  const sources = row ? JSON.parse(row.sources_json) as RunLaunchEvidence['sources'] : [];
  type StoredSource = NonNullable<RunLaunchEvidence['memory']>[number] &
    { git_commit: string | null; git_state: GitMemoryReceipt['state'] | null };
  const memory = sources.includes('card-memory') ? (store.db.prepare(`SELECT source_id AS id, kind, fingerprint, characters,
    git_commit, git_state FROM session_run_memory WHERE session_id = ? ORDER BY position`).all(session.id) as StoredSource[])
    .map(({ git_commit, git_state, ...item }) => git_commit && git_state
      ? { ...item, git: { commit: git_commit, state: git_state } } : item) : [];
  const startPackage = store.db.prepare('SELECT characters, parts_json AS parts, left_json AS "left" FROM session_start_packages WHERE session_id = ?')
    .get(session.id) as { characters: number; parts: string; left: string } | undefined;
  const gitResultRow = store.db.prepare('SELECT * FROM session_run_git_result WHERE session_id = ?').get(session.id) as GitResultRow | undefined;
  const qa = store.db.prepare(`SELECT link.report_id, link.linked_at, report.status, report.started_at, report.ended_at,
    report.requested_url, report.viewport_width, report.viewport_height FROM session_run_qa link
    JOIN card_qa_reports report ON report.id = link.report_id AND report.card_id = ? AND report.project_id = ?
    WHERE link.session_id = ? ORDER BY link.linked_at DESC, link.report_id`).all(session.cardId, session.projectId, session.id) as QaRow[];
  return {
    sessionId: session.id, projectId: session.projectId, cardId: session.cardId,
    ...(tokens ? { tokens } : {}),
    ...(startPackage && { startPackage: { characters: startPackage.characters, parts: JSON.parse(startPackage.parts) as StartPackageReceipt['parts'],
      left: JSON.parse(startPackage.left) as StartPackageReceipt['left'] } }),
    launch: row ? {
      sessionId: row.session_id, agentName: row.agent_name, agentKind: row.agent_kind, mode: row.mode,
      configuredModel: row.configured_model, configuredEffort: row.configured_effort,
      profileArgumentCount: row.profile_argument_count, sources, ...(memory.length ? { memory } : {}),
      promptDelivery: row.prompt_delivery, git: { scope: row.git_scope, head: row.git_head, dirty: row.git_dirty === null ? null : row.git_dirty === 1, checkedAt: row.git_checked_at },
      version: row.version, versionCheck: row.version_check, versionCheckedAt: row.version_checked_at, recordedAt: row.recorded_at,
    } : null,
    gitResult: gitResultRow ? {
      git: { scope: gitResultRow.git_scope, head: gitResultRow.git_head,
        dirty: gitResultRow.git_dirty === 1, checkedAt: gitResultRow.git_checked_at },
      files: JSON.parse(gitResultRow.files_json) as string[], fileCount: gitResultRow.file_count,
      truncated: gitResultRow.truncated === 1, preexistingChanges: row?.git_dirty === null ? null : gitResultRow.preexisting_changes === 1,
    } satisfies RunGitResult : null,
    linkedQa: qa.map((item) => ({ reportId: item.report_id, linkedAt: item.linked_at, status: item.status,
      startedAt: item.started_at, endedAt: item.ended_at, requestedUrl: item.requested_url,
      viewportWidth: item.viewport_width, viewportHeight: item.viewport_height })),
  };
}

export function linkSessionQa(store: StudioStore, input: { projectId: string; sessionId: string; reportId: string }): SessionRunEvidence {
  const session = checkedSession(store, input);
  if (store.card(session.cardId).archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
  if (typeof input.reportId !== 'string' || !input.reportId) throw new Error('QA-Bericht fehlt.');
  const report = store.db.prepare('SELECT started_at FROM card_qa_reports WHERE id = ? AND card_id = ? AND project_id = ?')
    .get(input.reportId, session.cardId, session.projectId) as { started_at: string } | undefined;
  if (!report) throw new Error('QA-Bericht gehört nicht zu diesem Kartenlauf.');
  if (report.started_at < session.startedAt) throw new Error('QA-Bericht wurde vor dem Agentenlauf gestartet.');
  const count = store.db.prepare('SELECT COUNT(*) AS n FROM session_run_qa WHERE session_id = ?').get(session.id) as { n: number };
  if (count.n >= 10) throw new Error('Höchstens zehn QA-Berichte pro Lauf.');
  const result = store.db.prepare('INSERT OR IGNORE INTO session_run_qa (session_id, report_id, linked_at) VALUES (?, ?, ?)')
    .run(session.id, input.reportId, new Date().toISOString());
  if (!result.changes) throw new Error('QA-Bericht ist diesem Lauf bereits zugeordnet.');
  return sessionRunEvidence(store, input);
}

export function unlinkSessionQa(store: StudioStore, input: { projectId: string; sessionId: string; reportId: string }): SessionRunEvidence {
  const session = checkedSession(store, input);
  if (store.card(session.cardId).archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
  const result = store.db.prepare('DELETE FROM session_run_qa WHERE session_id = ? AND report_id = ?').run(session.id, input.reportId);
  if (!result.changes) throw new Error('QA-Verweis ist diesem Lauf nicht zugeordnet.');
  return sessionRunEvidence(store, input);
}
