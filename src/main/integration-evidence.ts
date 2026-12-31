import { gitPathOptions } from './git-long-paths';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { AgentReviewAnswer, IntegrationEvidence, IntegrationTestEvidence, IntegrationTestState, UntestedResult } from '../shared/integration-evidence';
import type { ExpectedMemberIntegration } from '../shared/integration-queue';
import { assertExpectedMemberIntegration, cardFingerprint, currentPreparedIntegration, integrationPolicy } from './integration-queue';
import type { StudioStore } from './store';
import { latestRunEnd } from './latest-run';
import { requirementChanges } from './manager-run-decisions';
import { reviewOfCommit } from './queue-agent-review';
import { memberReviewPath } from './member-integration-source';
import { openFiles } from './open-project-files';
import { repositoryKey } from './git-worktree';
import { gitIn, names, standingOf } from './project-git';
import { addFullCopy, checkFullCopy, requireFullCopy } from './worktree-space';
import { deviceRunCount } from './device-runs';
import { untestedResult } from './untested-result';
import { assertProjectCanStart } from './project-pause';
import { discardFolder, removeFolder, removeFolderLater } from './remove-folder';
import { copyPackages } from './state-copy';
import { letGoOnceStopped } from './stopped-output';
import { disabledHooks, localGitEnvironment } from './worktree-inspection';
import { agentProbeEnvironment } from './agent-run-environment';

const MAX_OUTPUT = 8_000;
/** As long as on the card itself. Otherwise a test that passed there fails right before the adoption. */
export const TEST_TIMEOUT_MS = 10 * 60_000;
const SCRIPT_NAME = /^(?!-)[a-zA-Z0-9:_-]{1,64}$/;
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const now = () => new Date().toISOString();

interface TestRow {
  preview_token: string | null;
  id: number; item_id: number; card_id: string; source_head: string; target_head: string; card_fingerprint: string;
  transfer_id: string | null; manifest_sha256: string | null;
  script_name: string; script_hash: string; state: IntegrationTestState; exit_code: number | null;
  output_tail: string; started_at: string; ended_at: string | null; owner_pid: number | null; queue_activation_id: string | null;
}
interface ReviewRow { card_id: string; preview_token: string | null; source_head: string; target_head: string; card_fingerprint: string;
  transfer_id: string | null; manifest_sha256: string | null; reviewed_at: string }

export function installIntegrationEvidence(store: StudioStore): void {
  store.db.exec(`CREATE TABLE IF NOT EXISTS integration_test_config (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    script_name TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS integration_test_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL REFERENCES integration_items(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    source_head TEXT NOT NULL, target_head TEXT NOT NULL, card_fingerprint TEXT NOT NULL,
    script_name TEXT NOT NULL, script_hash TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('running','passed','failed','interrupted','stale')),
    exit_code INTEGER, output_tail TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, owner_pid INTEGER,
    queue_activation_id TEXT REFERENCES queue_activations(id) ON DELETE SET NULL,
    transfer_id TEXT, manifest_sha256 TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_integration_running_test ON integration_test_runs(item_id) WHERE state = 'running';
  CREATE INDEX IF NOT EXISTS idx_integration_test_latest ON integration_test_runs(item_id, id DESC);
  CREATE TABLE IF NOT EXISTS integration_reviews (
    item_id INTEGER PRIMARY KEY REFERENCES integration_items(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    source_head TEXT NOT NULL, target_head TEXT NOT NULL, card_fingerprint TEXT NOT NULL,
    transfer_id TEXT, manifest_sha256 TEXT, reviewed_at TEXT NOT NULL
  );`);
  const columns = store.db.pragma('table_info(integration_test_runs)') as Array<{ name: string }>;
  if (!columns.some(column => column.name === 'preview_token'))
    store.db.exec('ALTER TABLE integration_test_runs ADD COLUMN preview_token TEXT');
  if (!columns.some((column) => column.name === 'queue_activation_id'))
    store.db.exec('ALTER TABLE integration_test_runs ADD COLUMN queue_activation_id TEXT REFERENCES queue_activations(id) ON DELETE SET NULL');
  if (!columns.some((column) => column.name === 'transfer_id'))
    store.db.exec('ALTER TABLE integration_test_runs ADD COLUMN transfer_id TEXT');
  if (!columns.some((column) => column.name === 'manifest_sha256'))
    store.db.exec('ALTER TABLE integration_test_runs ADD COLUMN manifest_sha256 TEXT');
  const reviewColumns = store.db.pragma('table_info(integration_reviews)') as Array<{ name: string }>;
  if (!reviewColumns.some(column => column.name === 'preview_token'))
    store.db.exec('ALTER TABLE integration_reviews ADD COLUMN preview_token TEXT');
  if (!reviewColumns.some((column) => column.name === 'transfer_id'))
    store.db.exec('ALTER TABLE integration_reviews ADD COLUMN transfer_id TEXT');
  if (!reviewColumns.some((column) => column.name === 'manifest_sha256'))
    store.db.exec('ALTER TABLE integration_reviews ADD COLUMN manifest_sha256 TEXT');
  const running = store.db.prepare("SELECT DISTINCT item_id FROM integration_test_runs WHERE state = 'running'")
    .all() as Array<{ item_id: number }>;
  for (const row of running) reconcileRunning(store, row.item_id);
}

function alive(pid: number | null): boolean {
  if (!pid || !Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

function reconcileRunning(store: StudioStore, itemId: number): void {
  const rows = store.db.prepare("SELECT id, owner_pid FROM integration_test_runs WHERE item_id = ? AND state = 'running'")
    .all(itemId) as Array<{ id: number; owner_pid: number | null }>;
  for (const row of rows) {
    if (alive(row.owner_pid)) continue;
    store.db.prepare("UPDATE integration_test_runs SET state = 'interrupted', ended_at = ?, output_tail = substr(output_tail || ?, -8000), owner_pid = NULL WHERE id = ? AND state = 'running'")
      .run(now(), '\n[The app stopped before this test run returned; it was not repeated.]', row.id);
  }
}

export function configuredScript(store: StudioStore, projectId: string): string | null {
  return (store.db.prepare('SELECT script_name FROM integration_test_config WHERE project_id = ?').get(projectId) as { script_name: string } | undefined)?.script_name ?? null;
}

export function setIntegrationTestScript(store: StudioStore, input: { projectId: string; scriptName: string }): string | null {
  store.project(input.projectId);
  if (typeof input.scriptName !== 'string') throw new Error('Select an npm script name.');
  const name = input.scriptName.trim();
  if (name && !SCRIPT_NAME.test(name)) throw new Error('Only a simple npm script name is allowed.');
  if (store.projectQueue(input.projectId).state === 'running' && integrationPolicy(store, input.projectId).mode === 'automatic'
    && name !== configuredScript(store, input.projectId))
    throw new Error('Pause the project queue or disable automatic integration before changing its npm test script.');
  if (!name && integrationPolicy(store, input.projectId).mode === 'automatic')
    throw new Error('Disable automatic integration before removing its required npm test.');
  if (store.projectQueue(input.projectId).autoTest && name !== configuredScript(store, input.projectId))
    throw new Error('Disable automatic queue tests before changing their npm script.');
  if (name) store.db.prepare('INSERT INTO integration_test_config (project_id, script_name) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET script_name = excluded.script_name')
    .run(input.projectId, name);
  else store.db.prepare('DELETE FROM integration_test_config WHERE project_id = ?').run(input.projectId);
  return name || null;
}

function latestTest(store: StudioStore, itemId: number): TestRow | null {
  reconcileRunning(store, itemId);
  return (store.db.prepare('SELECT * FROM integration_test_runs WHERE item_id = ? ORDER BY id DESC LIMIT 1').get(itemId) as TestRow | undefined) ?? null;
}

type PreparedSnapshot = ReturnType<typeof currentPreparedIntegration>;

function evidenceCurrent(store: StudioStore, row: TestRow | ReviewRow, cardId: string,
  scriptName: string | undefined, prepared: PreparedSnapshot | null): boolean {
  if (!prepared) return false;
  try {
    if (row.preview_token !== prepared.previewToken || row.source_head !== prepared.item.sourceHead || row.target_head !== prepared.item.targetHead
      || row.card_fingerprint !== prepared.item.cardFingerprint || cardFingerprint(store, cardId) !== row.card_fingerprint ||
      row.transfer_id !== prepared.item.transferId || row.manifest_sha256 !== prepared.item.manifestSha256) return false;
    if (scriptName && 'script_name' in row && row.script_name !== scriptName) return false;
    return true;
  } catch { return false; }
}

function preparedNow(store: StudioStore, cardId: string): PreparedSnapshot | null {
  try { return currentPreparedIntegration(store, cardId); }
  catch { return null; }
}

type EvidenceItem = Omit<ReviewRow, 'reviewed_at'> & { id: number; state: string; source_kind: string;
  target_branch: string; repository_key: string; integrated_head: string | null };

/** Separate from the readiness check. An ancestor of a merge does not attest to the merged result.
 * Read the checked-out branch, its HEAD and all pending changes in one Git status. */
function adoptedVersion(store: StudioStore, projectId: string, item: EvidenceItem): boolean | null {
  if (!item.preview_token || !item.integrated_head) return null;
  if (item.integrated_head !== item.source_head) return false;
  try {
    if (cardFingerprint(store, item.card_id) !== item.card_fingerprint) return false;
    // Avoid scanning the working tree for every older card in the list.
    const path = store.project(projectId).path, here = standingOf(path);
    if (here.head !== item.integrated_head || here.branch !== item.target_branch || repositoryKey(here.commonDir) !== item.repository_key)
      return false;
    // A clean status alone cannot attest to a file that Git was told not to inspect.
    const git = gitIn(path);
    if (names(git(['ls-files', '-v', '-z', '--cached']).output).some(line => /^[a-zS]/.test(line))) return null;
    const lines = names(git(['status', '--porcelain=v2', '--branch', '--no-ahead-behind', '-z',
      '--untracked-files=all', '--ignore-submodules=none']).output);
    return lines.includes('# branch.head ' + item.target_branch) && lines.includes('# branch.oid ' + item.integrated_head)
      && lines.every(line => line.startsWith('# '));
  } catch { return null; }
}

/** The commit of the card itself also counts where it was joined with the project for the adoption. */
function agentReview(store: StudioStore, item: EvidenceItem): AgentReviewAnswer | null {
  if (item.state !== 'ready' || item.source_kind !== 'local-run') return null;
  const own = store.db.prepare('SELECT original_source_head FROM divergent_integration_attempts WHERE item_id = ?').pluck().get(item.id) as string | undefined;
  const answer = reviewOfCommit(store.db, item.card_id, own ?? item.source_head);
  return answer && { ...answer, ...(own && own !== item.source_head && { joined: true }) };
}

function readIntegrationEvidence(store: StudioStore, cardId: string, verified?: PreparedSnapshot): IntegrationEvidence {
  const card = store.card(cardId);
  const config = configuredScript(store, card.projectId);
  const item = store.db.prepare('SELECT * FROM integration_items WHERE card_id = ?').get(cardId) as EvidenceItem | undefined;
  // What a member hands over has its own requirements.
  const { changed, nearby } = item?.source_kind === 'member-transfer' ? { changed: [], nearby: [] } : requirementChanges(store, cardId);
  const requirements = (changed.length > 0 || nearby.length > 0) && { requirements: { changed, nearby } };
  if (!item) return { configuredScript: config, test: null, review: null, ...requirements };
  let untested: UntestedResult | null = null;
  if (!config && item.state === 'ready') {
    const member = item.source_kind === 'member-transfer';
    // What Git cannot tell right now must not hide the evidence. The approval asks Git again and stops there.
    try { untested = untestedResult(store, { itemId: item.id, projectId: card.projectId, member, sourceHead: item.source_head, targetHead: item.target_head, commonDir: verified?.own?.commonDir,
      path: member ? memberReviewPath(store, item.transfer_id ?? '') : store.project(card.projectId).path }); }
    catch { /* Without an answer nothing is offered. */ }
  }
  const row = latestTest(store, item.id);
  const review = store.db.prepare('SELECT * FROM integration_reviews WHERE item_id = ?').get(item.id) as ReviewRow | undefined;
  // The test and the review are compared with the same moment.
  const prepared = verified ?? (row || review ? preparedNow(store, cardId) : null);
  const adopted = (row || review) && item.state === 'integrated' && item.source_kind === 'local-run'
    ? adoptedVersion(store, card.projectId, item) : undefined;
  const afterAdoption = (record: TestRow | ReviewRow) => adopted === undefined ? {} : {
    adoptedCurrent: adopted && record.card_id === item.card_id && record.preview_token === item.preview_token &&
      record.source_head === item.source_head && record.target_head === item.target_head &&
      record.card_fingerprint === item.card_fingerprint && record.transfer_id === item.transfer_id &&
      record.manifest_sha256 === item.manifest_sha256 && (!('script_name' in record) || record.script_name === config),
  };
  const test: IntegrationTestEvidence | null = row && {
    id: row.id, cardId, sourceHead: row.source_head, targetHead: row.target_head,
    cardFingerprint: row.card_fingerprint, scriptName: row.script_name, scriptHash: row.script_hash,
    state: row.state, exitCode: row.exit_code, outputTail: row.output_tail,
    startedAt: row.started_at, endedAt: row.ended_at, queueActivationId: row.queue_activation_id,
    current: evidenceCurrent(store, row, cardId, config ?? undefined, prepared), ...afterAdoption(row),
  };
  const folder = item.state === 'ready' && item.source_kind === 'local-run' ? store.cardWorktree(cardId)?.path : undefined;
  const lastRun = folder ? latestRunEnd(store, cardId, folder) : null;
  let open = false;
  try { open = item.state === 'ready' && openFiles(store.project(card.projectId).path).length > 0; }
  catch { /* The approval asks Git again. */ }
  const reviewed = agentReview(store, item);
  return { configuredScript: config, test, ...(reviewed && { agentReview: reviewed }), ...(untested && { untested }), ...(lastRun && lastRun !== 'finished' && { lastRun }), ...(open && { openFiles: true }), ...requirements,
    review: review ? { cardId, sourceHead: review.source_head, targetHead: review.target_head,
      cardFingerprint: review.card_fingerprint, reviewedAt: review.reviewed_at,
      current: evidenceCurrent(store, review, cardId, undefined, prepared), ...afterAdoption(review) } : null };
}

export function integrationEvidence(store: StudioStore, cardId: string): IntegrationEvidence {
  return readIntegrationEvidence(store, cardId);
}

/** An explicit human statement about the prepared diff, bound to the exact Git/card snapshot. */
export function attestIntegrationReview(store: StudioStore, input: { cardId: string; confirm: boolean;
  expectedMember?: ExpectedMemberIntegration }): IntegrationEvidence {
  if (input.confirm !== true) throw new Error('Explicit review confirmation is required.');
  let verified!: PreparedSnapshot;
  store.db.transaction(() => {
    const prepared = currentPreparedIntegration(store, input.cardId);
    verified = prepared;
    assertExpectedMemberIntegration(prepared.item, input.expectedMember);
    store.db.prepare(`INSERT INTO integration_reviews (item_id, card_id, source_head, target_head,
    card_fingerprint, transfer_id, manifest_sha256, reviewed_at, preview_token)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(item_id) DO UPDATE SET
    card_id = excluded.card_id, source_head = excluded.source_head, target_head = excluded.target_head,
    card_fingerprint = excluded.card_fingerprint, transfer_id = excluded.transfer_id,
    manifest_sha256 = excluded.manifest_sha256, reviewed_at = excluded.reviewed_at, preview_token = excluded.preview_token`)
      .run(prepared.item.id, input.cardId, prepared.item.sourceHead, prepared.item.targetHead,
        prepared.item.cardFingerprint, prepared.item.transferId, prepared.item.manifestSha256, now(), prepared.previewToken);
  }).immediate();
  // The same synchronous transaction already validated this source, target and
  // card snapshot. Reuse that observation for the returned receipt; later test
  // preview and integration still perform fresh independent Git checks.
  return readIntegrationEvidence(store, input.cardId, verified);
}

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', [...gitPathOptions, '-c', disabledHooks, '-c', 'core.fsmonitor=false',
    '-c', `core.attributesFile=${process.platform === 'win32' ? 'NUL' : '/dev/null'}`, ...args], {
    cwd, encoding: 'utf8', windowsHide: true, timeout: 30_000,
    env: { ...localGitEnvironment(),
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' } });
  if (result.error || result.status !== 0) throw new Error('The isolated Git checkout could not be verified.');
  return result.stdout.trim();
}

function scriptDefinition(checkout: string, name: string): { body: string; pre: string | null;
  post: string | null; lifecycleHash: string } {
  const file = join(checkout, 'package.json');
  if (!existsSync(file) || !lstatSync(file).isFile()) throw new Error('The source commit has no regular package.json.');
  return integrationScriptDefinition(readFileSync(file, 'utf8'), name);
}

export function integrationScriptDefinition(json: string, name: string) {
  if (!SCRIPT_NAME.test(name)) throw new Error('Only a simple npm script name is allowed.');
  const packageInfo = JSON.parse(json) as { scripts?: Record<string, unknown> };
  const body = packageInfo.scripts?.[name];
  if (typeof body !== 'string' || !body.trim()) throw new Error(`The source commit has no npm script named ${name}.`);
  const before = packageInfo.scripts?.[`pre${name}`] ?? null;
  const after = packageInfo.scripts?.[`post${name}`] ?? null;
  if ((before !== null && typeof before !== 'string') || (after !== null && typeof after !== 'string'))
    throw new Error('The npm lifecycle scripts must be strings.');
  return { body, pre: before, post: after,
    lifecycleHash: sha(JSON.stringify([name, before, body, after])) };
}

function memberDependencyDirectory(reviewPath: string): string | null {
  const manifest = JSON.parse(readFileSync(join(reviewPath, 'package.json'), 'utf8')) as Record<string, unknown>;
  const needed = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
    .some((field) => manifest[field] && typeof manifest[field] === 'object' &&
      Object.keys(manifest[field] as object).length > 0);
  if (!needed) return null;
  const lockPath = ['npm-shrinkwrap.json', 'package-lock.json']
    .map((name) => join(reviewPath, name)).find((path) => existsSync(path));
  if (!lockPath) throw new Error('The member review checkout needs a committed npm lockfile.');
  if (lstatSync(lockPath).isSymbolicLink() || !lstatSync(lockPath).isFile() ||
      statSync(lockPath).size > 5 * 1024 * 1024) {
    throw new Error('The committed npm lockfile must be a regular bounded file.');
  }
  const modules = join(reviewPath, 'node_modules');
  const installedLock = join(modules, '.package-lock.json');
  if (!existsSync(modules) || lstatSync(modules).isSymbolicLink() || !lstatSync(modules).isDirectory() ||
      !existsSync(installedLock) || lstatSync(installedLock).isSymbolicLink() ||
      !lstatSync(installedLock).isFile() ||
      statSync(installedLock).size > 5 * 1024 * 1024) {
    throw new Error('Install the reviewed npm dependencies in the isolated member review checkout before testing.');
  }
  const sourceLock = JSON.parse(readFileSync(lockPath, 'utf8')) as { packages?: Record<string, Record<string, unknown>> };
  const localLock = JSON.parse(readFileSync(installedLock, 'utf8')) as { packages?: Record<string, Record<string, unknown>> };
  if (!sourceLock.packages || !localLock.packages || !Object.keys(localLock.packages).length) {
    throw new Error('Installed review dependencies cannot be matched to the committed npm lockfile.');
  }
  for (const [path, installed] of Object.entries(localLock.packages)) {
    const committed = sourceLock.packages[path];
    if (!committed || ['version', 'resolved', 'integrity'].some((key) =>
      (installed[key] ?? null) !== (committed[key] ?? null))) {
      throw new Error('Installed review dependencies differ from the committed npm lockfile.');
    }
  }
  for (const [path, committed] of Object.entries(sourceLock.packages)) {
    if (path && committed.optional !== true && !localLock.packages[path]) {
      throw new Error('The reviewed npm installation is missing a required dependency.');
    }
  }
  return modules;
}

/** Pin the command npm actually invokes, including its implicit pre/post scripts. */
export function npmScriptApprovalHash(root: string, name: string): string {
  return scriptDefinition(root, name).lifecycleHash;
}

/** The exact source-controlled npm script an owner is about to run. */
export function previewIntegrationTestScript(store: StudioStore, cardId: string): {
  scriptName: string; scriptBody: string; preScript: string | null;
  postScript: string | null; scriptHash: string;
  sourceHead: string; targetHead: string; transferId: string | null;
} {
  const prepared = currentPreparedIntegration(store, cardId);
  const scriptName = configuredScript(store, prepared.item.projectId);
  if (!scriptName) throw new Error('Configure an npm integration test for this project first.');
  const script = scriptDefinition(prepared.worktreePath, scriptName);
  return { scriptName, scriptBody: script.body, preScript: script.pre, postScript: script.post,
    scriptHash: script.lifecycleHash,
    sourceHead: prepared.item.sourceHead, targetHead: prepared.item.targetHead,
    transferId: prepared.item.transferId };
}

function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10_000 });
  } else {
    try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* Already exited. */ } }
  }
}

function pathCommand(checkout: string, env: NodeJS.ProcessEnv, fileName: string): string {
  const windows = process.platform === 'win32';
  const rawPath = (windows ? env.Path ?? env.PATH : env.PATH) ?? '';
  const unsafeRoot = realpathSync.native(checkout);
  for (const rawDirectory of rawPath.split(delimiter)) {
    if (!rawDirectory || !isAbsolute(rawDirectory)) continue;
    const candidate = join(rawDirectory, fileName);
    if (!existsSync(candidate)) continue;
    try {
      const resolved = realpathSync.native(candidate);
      const part = relative(unsafeRoot, resolved);
      if ((!part || (!part.startsWith('..') && !isAbsolute(part))) || !statSync(resolved).isFile()) continue;
      return resolved;
    } catch { /* Try the next PATH directory. */ }
  }
  throw new Error(`A trusted ${fileName} executable could not be found on PATH.`);
}

/** Only the reviewed lifecycle may run. Dependency preparation does not approve any install hooks. */
export async function runNpm(checkout: string, script: string | string[], timeoutMs: number, signal?: AbortSignal): Promise<{ exitCode: number | null; output: string; timedOut: boolean }> {
  signal?.throwIfAborted();
  const install = Array.isArray(script) && script.length === 1 && script[0] === 'ci';
  const name = typeof script === 'string' ? script : script.length === 2 && script[0] === 'run' ? script[1] : null;
  if (!install && (!name || !SCRIPT_NAME.test(name))) throw new Error('Select an approved npm script.');
  const windows = process.platform === 'win32';
  const env = { ...agentProbeEnvironment('custom'), CI: '1', NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0', NoDefaultCurrentDirectoryInExePath: '1' };
  const npm = pathCommand(checkout, env, windows ? 'npm.cmd' : 'npm');
  // A Windows .cmd shim needs cmd.exe, whose quoting and current-directory
  // lookup could select a member-controlled npm.cmd. Invoke the installed npm
  // CLI with an absolute Node executable instead.
  const npmCli = windows ? join(dirname(npm), 'node_modules', 'npm', 'bin', 'npm-cli.js') : null;
  if (npmCli && (!existsSync(npmCli) || !statSync(npmCli).isFile()))
    throw new Error('The installed npm CLI could not be located beside npm.cmd.');
  if (npmCli) {
    const part = relative(realpathSync.native(checkout), realpathSync.native(npmCli));
    if (!part || (!part.startsWith('..') && !isAbsolute(part)))
      throw new Error('The npm CLI must not come from the member checkout.');
  }
  const command = windows ? pathCommand(checkout, env, 'node.exe') : npm;
  const shell = windows ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe') : '/bin/sh';
  const wanted = ['--prefix', realpathSync.native(checkout), '--workspaces=false', '--script-shell=' + shell,
    ...(install ? ['ci', '--ignore-scripts', '--no-audit', '--no-fund'] : ['--ignore-scripts=false', 'run', name!])];
  const args = windows ? [npmCli!, ...wanted] : wanted;
  return new Promise((resolveResult) => {
    const child = spawn(command, args, { cwd: checkout, env, windowsHide: true,
      detached: !windows, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let timedOut = false;
    let stopped = false;
    let settled = false;
    const collect = (chunk: Buffer) => { output = (output + chunk.toString('utf8')).slice(-MAX_OUTPUT); };
    child.stdout?.on('data', collect); child.stderr?.on('data', collect);
    const release = letGoOnceStopped(child, () => stopped);
    const stop = () => { stopped = true; killTree(child.pid); release(); };
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    signal?.addEventListener('abort', stop, { once: true });
    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true; clearTimeout(timer); signal?.removeEventListener('abort', stop);
      resolveResult({ exitCode, output: output.slice(-MAX_OUTPUT), timedOut });
    };
    child.on('error', (error) => { collect(Buffer.from(`\n[Test process error: ${error.message}]`)); finish(null); });
    child.on('close', (code) => finish(code));
  });
}

function cleanTemporaryRoot(root: string): void {
  const parent = resolve(tmpdir());
  const target = resolve(root);
  if (dirname(target) !== parent || !basename(target).startsWith('branchloom-integration-test-'))
    throw new Error('Refusing to remove an unexpected test directory.');
  discardFolder(target);
}

/** Tests that run right now, by card. */
const running = new Map<string, { stopper: AbortController; result: Promise<IntegrationTestEvidence> }>();
export function stopIntegrationTest(cardId: string): void { running.get(cardId)?.stopper.abort(); }

/** Run a selected npm script in a detached checkout of the prepared source commit. */
export function runIntegrationTest(store: StudioStore, cardId: string, timeoutMs = TEST_TIMEOUT_MS,
  expectedScriptHash?: string, queueActivationId?: string,
  expectedMember?: ExpectedMemberIntegration): Promise<IntegrationTestEvidence> {
  const active = running.get(cardId);
  // Whoever leaves the card and comes back meets the same test again instead of starting a second one.
  if (active && !queueActivationId && !expectedMember) return active.result;
  const stopper = new AbortController();
  const result = testPrepared(store, cardId, timeoutMs, stopper.signal, expectedScriptHash, queueActivationId, expectedMember)
    .finally(() => { if (running.get(cardId)?.stopper === stopper) running.delete(cardId); });
  running.set(cardId, { stopper, result });
  return result;
}

async function testPrepared(store: StudioStore, cardId: string, timeoutMs: number, signal: AbortSignal,
  expectedScriptHash?: string, queueActivationId?: string,
  expectedMember?: ExpectedMemberIntegration): Promise<IntegrationTestEvidence> {
  const prepared = currentPreparedIntegration(store, cardId);
  assertExpectedMemberIntegration(prepared.item, expectedMember);
  if (prepared.item.sourceKind === 'member-transfer' && (queueActivationId || !expectedScriptHash)) {
    throw new Error('Preview and explicitly confirm the exact member npm test script before running it.');
  }
  assertProjectCanStart(store, prepared.item.projectId);
  const scriptName = configuredScript(store, prepared.item.projectId);
  if (!scriptName) throw new Error('Configure an npm test script for this project first.');
  const root = mkdtempSync(join(tmpdir(), 'branchloom-integration-test-'));
  const checkout = join(root, 'checkout');
  const dependencyCopy = join(checkout, 'node_modules');
  let worktreeAdded = false;
  let testId: number | null = null;
  try {
    checkFullCopy(prepared.worktreePath, prepared.item.sourceHead, root, deviceRunCount(store.db));
    git(prepared.worktreePath, [...addFullCopy, '--detach', '--', checkout, prepared.item.sourceHead]);
    worktreeAdded = true;
    requireFullCopy(checkout);
    const script = scriptDefinition(checkout, scriptName);
    if (expectedScriptHash && script.lifecycleHash !== expectedScriptHash)
      throw new Error('The npm script changed since its preview. Review and start it again.');
    const dependencyDir = prepared.item.sourceKind === 'member-transfer'
      ? memberDependencyDirectory(prepared.worktreePath)
      : join(prepared.worktreePath, 'node_modules');
    const copied = dependencyDir && existsSync(dependencyDir) && await copyPackages(dirname(dependencyDir), checkout, signal);
    const scriptHash = script.lifecycleHash;
    const inserted = store.db.transaction(() => {
      if (scriptDefinition(checkout, scriptName).lifecycleHash !== scriptHash)
        throw new Error('The npm script changed since its preview. Review and start it again.');
      assertProjectCanStart(store, prepared.item.projectId);
      const fresh = currentPreparedIntegration(store, cardId);
      assertExpectedMemberIntegration(fresh.item, expectedMember);
      if (fresh.item.sourceHead !== prepared.item.sourceHead || fresh.item.targetHead !== prepared.item.targetHead
        || fresh.item.cardFingerprint !== prepared.item.cardFingerprint || fresh.item.transferId !== prepared.item.transferId
        || fresh.item.manifestSha256 !== prepared.item.manifestSha256 || fresh.previewToken !== prepared.previewToken
        || configuredScript(store, fresh.item.projectId) !== scriptName)
        throw new Error('Integration changed before test start. Prepare again.');
      if (queueActivationId) {
        const active = store.db.prepare(`SELECT a.id FROM queue_activations a
          JOIN project_queues q ON q.project_id = a.project_id
          WHERE a.id = ? AND a.project_id = ? AND a.ended_at IS NULL AND q.state = 'running'`)
          .get(queueActivationId, prepared.item.projectId);
        if (!active) throw new Error('The queue start changed before its automatic test began.');
      }
      reconcileRunning(store, prepared.item.id);
      return store.db.prepare(`INSERT INTO integration_test_runs
        (item_id, card_id, source_head, target_head, card_fingerprint, script_name, script_hash,
         transfer_id, manifest_sha256, state, exit_code, output_tail, started_at, ended_at,
         owner_pid, queue_activation_id, preview_token)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', NULL, '', ?, NULL, ?, ?, ?)`).run(prepared.item.id, cardId,
        prepared.item.sourceHead, prepared.item.targetHead, prepared.item.cardFingerprint, scriptName,
        scriptHash, prepared.item.transferId, prepared.item.manifestSha256, now(), process.pid, queueActivationId ?? null, prepared.previewToken);
    }).immediate();
    testId = Number(inserted.lastInsertRowid);
    const result = await runNpm(checkout, scriptName, Math.max(50, Math.min(TEST_TIMEOUT_MS, timeoutMs)), signal);
    let state: IntegrationTestState = result.exitCode === 0 && !result.timedOut && !signal.aborted ? 'passed' : 'failed';
    let output = signal.aborted ? (result.output + '\n[Test stopped.]').slice(-MAX_OUTPUT) : result.output;
    try {
      if (copied && lstatSync(checkout).isDirectory()) await removeFolderLater(dependencyCopy);
      if (git(checkout, ['rev-parse', 'HEAD']) !== prepared.item.sourceHead || git(checkout, ['status', '--porcelain', '--untracked-files=normal'])) {
        state = 'stale'; output = (output + '\n[Test changed its isolated source checkout.]').slice(-MAX_OUTPUT);
      }
      const fresh = currentPreparedIntegration(store, cardId);
      if (fresh.item.sourceHead !== prepared.item.sourceHead || fresh.item.targetHead !== prepared.item.targetHead
        || fresh.item.cardFingerprint !== prepared.item.cardFingerprint || fresh.item.transferId !== prepared.item.transferId
        || fresh.item.manifestSha256 !== prepared.item.manifestSha256 || fresh.previewToken !== prepared.previewToken
        || configuredScript(store, fresh.item.projectId) !== scriptName
        || scriptDefinition(checkout, scriptName).lifecycleHash !== scriptHash) {
        state = 'stale'; output = (output + '\n[Prepared source, target, card, or script changed during the test.]').slice(-MAX_OUTPUT);
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      state = 'stale'; output = (output + `\n[The prepared integration could not be verified after the test: ${detail}]`).slice(-MAX_OUTPUT);
    }
    if (result.timedOut) output = (output + '\n[Test timed out.]').slice(-MAX_OUTPUT);
    store.db.prepare('UPDATE integration_test_runs SET state = ?, exit_code = ?, output_tail = ?, ended_at = ?, owner_pid = NULL WHERE id = ? AND state = ? AND owner_pid = ?')
      .run(state, result.exitCode, output, now(), testId, 'running', process.pid);
    return integrationEvidence(store, cardId).test!;
  } catch (reason) {
    if (testId) store.db.prepare("UPDATE integration_test_runs SET state = 'failed', output_tail = ?, ended_at = ?, owner_pid = NULL WHERE id = ? AND state = 'running' AND owner_pid = ?")
      .run(String(reason instanceof Error ? reason.message : reason).slice(0, MAX_OUTPUT), now(), testId, process.pid);
    throw reason;
  } finally {
    if (worktreeAdded) {
      try {
        // Git for Windows deletes through a junction that the test script may have made. So the files go first and Git
        // merely forgets the entry.
        removeFolder(checkout);
        git(prepared.worktreePath, ['worktree', 'remove', '--force', '--', checkout]);
      } catch { /* Keep a failed cleanup's Git registration for explicit inspection. */ }
    }
    cleanTemporaryRoot(root);
  }
}
