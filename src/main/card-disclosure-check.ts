import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import type { CardDisclosureCheck, CardDisclosureSource, CardDisclosureSummary } from '../shared/card-disclosure-check';
import { cardFingerprint, currentPreparedIntegration } from './integration-queue';
import { projectPauseRequested } from './project-pause';
import type { StudioStore } from './store';

const git = promisify(execFile);
const deadline = 36_000;

/** Git only needs the local object database. Do not pass credentials or repository overrides. */
function localEnvironment(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR)$/i.test(name)));
  return { ...env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1',
    GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' };
}

function snapshot(store: StudioStore, cardId: string) {
  if (typeof cardId !== 'string' || !cardId || cardId.length > 128) return null;
  try {
    const card = store.card(cardId);
    if (card.archivedAt || projectPauseRequested(store, card.projectId)) return null;
    const { item, repositoryKey, worktreePath, previewToken } = currentPreparedIntegration(store, cardId);
    const targetPath = store.project(item.projectId).path;
    const fingerprint = createHash('sha256').update(JSON.stringify([
      item.id, item.projectId, item.cardId, item.cardFingerprint, item.sourceKind, item.transferId,
      item.manifestSha256, item.sourceHead, item.targetHead, item.targetBranch, repositoryKey,
      worktreePath, targetPath, previewToken,
    ])).digest('hex');
    return { item, worktreePath, targetPath, fingerprint };
  } catch { return null; }
}

type Snapshot = NonNullable<ReturnType<typeof snapshot>>;
type Visible = { source: Snapshot; controller: AbortController; reading?: Promise<boolean> };

function inspect(source: Snapshot, signal: AbortSignal, timeout: number): Promise<CardDisclosureSummary | null> {
  return new Promise(resolve => {
    const worker = new Worker(join(__dirname, 'card-disclosure-worker' + extname(__filename)), {
      workerData: { worktreePath: source.worktreePath, baseCommit: source.item.targetHead, headCommit: source.item.sourceHead },
      env: localEnvironment(), execArgv: [], stdout: true, stderr: true,
      resourceLimits: { maxOldGenerationSizeMb: 96 },
    });
    worker.stdout.resume();
    worker.stderr.resume();
    let result: CardDisclosureSummary | null = null;
    let failed = false;
    const stop = () => {
      if (failed) return;
      failed = true;
      void worker.terminate().catch(() => undefined);
    };
    const timer = setTimeout(stop, Math.min(deadline, timeout));
    signal.addEventListener('abort', stop, { once: true });
    worker.once('message', (message: CardDisclosureSummary) => { result = message; });
    worker.once('error', stop);
    // Keep the slot occupied through termination, including cancellation during a Git read.
    worker.once('exit', code => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      resolve(code === 0 && !failed ? result : null);
    });
  });
}

async function sameHead(path: string, expected: string, signal: AbortSignal, targetBranch?: string) {
  const { stdout } = await git('git', ['--no-pager', 'rev-parse', 'HEAD', '--abbrev-ref', 'HEAD'], {
    cwd: path, signal, encoding: 'utf8', windowsHide: true, timeout: 3_000, maxBuffer: 4096, env: localEnvironment(),
  });
  const [head, branch] = stdout.trim().split(/\r?\n/);
  return head === expected && (targetBranch === undefined || branch === targetBranch);
}

/** One opt-in check and one ephemeral display per app. No database writes or approval side effects. */
export class CardDisclosureCheckService {
  private active?: { cardId: string; projectId: string; controller: AbortController };
  private visible?: Visible;
  private closed = false;

  constructor(private readonly store: StudioStore, private readonly timeout = deadline) {}

  async check(cardId: string): Promise<CardDisclosureCheck> {
    if (this.closed) return { state: 'cancelled' };
    if (this.active) return { state: 'busy' };
    this.cancel();
    const source = snapshot(this.store, cardId);
    if (!source) return { state: 'unavailable' };
    const { item, fingerprint } = source;
    const controller = new AbortController();
    this.active = { controller, cardId, projectId: item.projectId };
    try {
      const summary = await inspect(source, controller.signal, this.timeout);
      if (controller.signal.aborted) return { state: 'cancelled' };
      if (!summary) return { state: 'failed' };
      if (snapshot(this.store, cardId)?.fingerprint !== fingerprint) return { state: 'stale' };
      this.visible = { source, controller };
      return { ...summary, cardId, fingerprint, sourceHead: item.sourceHead, targetHead: item.targetHead,
        checkedAt: new Date().toISOString() };
    } catch { return { state: 'failed' }; }
    finally { this.active = undefined; }
  }

  /** Recheck a displayed range without repeating the blob scan or preparing another integration. */
  async current(input: CardDisclosureSource): Promise<boolean> {
    const visible = this.visible;
    if (!visible || visible.source.item.cardId !== input?.cardId || visible.source.fingerprint !== input.fingerprint) return false;
    if (visible.reading) return visible.reading;
    visible.reading = this.matches(visible).catch(() => false).then(matches => {
      visible.reading = undefined;
      if (visible !== this.visible) return false;
      if (!matches) this.cancel();
      return matches;
    });
    return visible.reading;
  }

  private async matches({ source, controller }: Visible) {
    const { item, worktreePath, targetPath } = source;
    const [sameSource, sameTarget] = await Promise.all([
      sameHead(worktreePath, item.sourceHead, controller.signal),
      sameHead(targetPath, item.targetHead, controller.signal, item.targetBranch),
    ]);
    if (controller.signal.aborted || !sameSource || !sameTarget) return false;
    const ready = this.store.db.prepare(`SELECT 1 FROM integration_items
      WHERE id=? AND card_id=? AND project_id=? AND state='ready' AND preview_token=?
        AND source_head=? AND target_head=? AND target_branch=? AND card_fingerprint=?
        AND source_kind=? AND transfer_id IS ? AND manifest_sha256 IS ?`)
      .get(item.id, item.cardId, item.projectId, item.previewToken, item.sourceHead, item.targetHead,
        item.targetBranch, item.cardFingerprint, item.sourceKind, item.transferId, item.manifestSha256);
    return !!ready && this.store.project(item.projectId).path === targetPath &&
      cardFingerprint(this.store, item.cardId) === item.cardFingerprint && !projectPauseRequested(this.store, item.projectId);
  }

  cancelCard(cardId: string) {
    if (this.active?.cardId === cardId || this.visible?.source.item.cardId === cardId) this.cancel();
  }

  cancelProject(projectId: string) {
    if (this.active?.projectId === projectId || this.visible?.source.item.projectId === projectId) this.cancel();
  }

  cancel() {
    this.active?.controller.abort();
    this.visible?.controller.abort();
    this.visible = undefined;
  }

  dispose() { this.closed = true; this.cancel(); }
}
