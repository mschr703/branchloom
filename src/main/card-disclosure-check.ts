import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import type { CardDisclosureCheck, CardDisclosureMonitor, CardDisclosureSource, CardDisclosureSummary } from '../shared/card-disclosure-check';
import { cardDisclosure, claimPendingDisclosure, disclosureMonitorEnabled, finishDisclosure,
  releaseDisclosure, setDisclosureMonitorEnabled, type DisclosureReview } from './disclosure-monitor';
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
type Visible = { source: Snapshot; controller: AbortController; reading?: Promise<boolean>;
  result: Extract<CardDisclosureCheck, { fingerprint: string }> };

type Range = { worktreePath: string; baseCommit: string; headCommit: string };
function inspect(range: Range, signal: AbortSignal, timeout: number): Promise<CardDisclosureSummary | null> {
  return new Promise(resolve => {
    if (signal.aborted) { resolve(null); return; }
    const worker = new Worker(join(__dirname, 'card-disclosure-worker' + extname(__filename)), {
      workerData: range,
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

async function sameHead(path: string, expected: string, signal: AbortSignal, targetBranch?: string, repositoryKey?: string) {
  const { stdout } = await git('git', ['--no-pager', 'rev-parse', 'HEAD', '--abbrev-ref', 'HEAD',
    ...(repositoryKey ? ['--path-format=absolute', '--git-common-dir'] : [])], {
    cwd: path, signal, encoding: 'utf8', windowsHide: true, timeout: 10_000, maxBuffer: 4096, env: localEnvironment(),
  });
  const [head, branch, directory] = stdout.trim().split(/\r?\n/);
  if (repositoryKey) {
    if (!directory) return false;
    const common = await realpath(directory);
    if ((process.platform === 'win32' ? common.toLowerCase() : common) !== repositoryKey) return false;
  }
  return head === expected && (targetBranch === undefined || branch === targetBranch);
}

/** Manual checks stay ephemeral. Project opt-in work shares the worker slot, never the displayed manual result. */
export class CardDisclosureCheckService {
  private active?: { cardId: string; projectId: string; controller: AbortController; automatic?: boolean };
  get busy() { return !!this.active; }
  private visible?: Visible;
  private closed = false;

  constructor(private readonly store: StudioStore, private readonly timeout = deadline) {}

  setMonitor(input: { projectId: string; enabled: boolean }) {
    const enabled = setDisclosureMonitorEnabled(this.store, input);
    if (!enabled && this.active?.automatic && this.active.projectId === input.projectId) this.active.controller.abort();
    return enabled;
  }

  /** Poll only pending rows, never Git or images on an inbox refresh. */
  async runNext(): Promise<void> {
    if (this.closed || this.active) return;
    const next = claimPendingDisclosure(this.store);
    if (!next) return;
    const controller = new AbortController();
    this.active = { controller, projectId: next.project_id, cardId: next.card_id, automatic: true };
    try {
      if (!await this.matchesReview(next, controller.signal)) {
        if (!controller.signal.aborted) finishDisclosure(this.store, next, 'stale');
        return;
      }
      const summary = await inspect({ worktreePath: next.worktree_path, baseCommit: next.target_head,
        headCommit: next.source_head }, controller.signal, this.timeout).catch(() => null);
      if (controller.signal.aborted) return;
      const current = await this.matchesReview(next, controller.signal);
      if (!controller.signal.aborted) finishDisclosure(this.store, next, current ? summary ?? 'failed' : 'stale');
    } catch {
      // Git gave no answer. The person has to hear that nobody looked.
      finishDisclosure(this.store, next, 'failed');
    } finally {
      this.active = undefined;
      releaseDisclosure(this.store, next);
    }
  }

  // Unlike a manual integration preview, background work never runs a synchronous Git status or diff.
  // It throws if Git gives no answer, because that says nothing about the commits.
  private async matchesReview(review: DisclosureReview, signal: AbortSignal) {
    if (!review.repository_key || ![review.source_head, review.target_head].every(hash => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash))) return false;
    const same = await Promise.all([
      sameHead(review.worktree_path, review.source_head, signal, review.worktree_branch, review.repository_key),
      sameHead(review.target_path, review.target_head, signal, review.target_branch, review.repository_key),
    ]).catch((error: unknown) => { if (!signal.aborted) throw error; });
    if (signal.aborted || this.closed || !same?.every(Boolean)) return false;
    const current = cardDisclosure(this.store, review.card_id);
    return current?.id === review.id && current.worktree_path === review.worktree_path &&
      current.target_path === review.target_path && current.repository_key === review.repository_key &&
      current.worktree_branch === review.worktree_branch && current.target_branch === review.target_branch &&
      cardFingerprint(this.store, review.card_id) === review.card_fingerprint;
  }

  async monitor(input: { cardId: string; reviewId?: string }): Promise<CardDisclosureMonitor> {
    if (!input || typeof input.cardId !== 'string' || !input.cardId || input.cardId.length > 128 ||
      (input.reviewId !== undefined && (typeof input.reviewId !== 'string' || !/^[a-f0-9]{32}$/.test(input.reviewId))))
      throw new Error('Ungültiger Datenschutzhinweis.');
    const { cardId, reviewId } = input;
    const { projectId } = this.store.card(cardId);
    const enabled = disclosureMonitorEnabled(this.store, projectId);
    const item = enabled ? cardDisclosure(this.store, cardId) : undefined;
    if (!item || (reviewId && reviewId !== item.id))
      return { enabled, pending: false, ...(reviewId ? { result: { state: 'stale' } as const } : {}) };
    if (item.state === 'pending') return { enabled, pending: true };
    if (item.state === 'stale' || item.state === 'failed') return { enabled, pending: false, result: { state: item.state } };
    if (!await this.matchesReview(item, new AbortController().signal)) {
      return { enabled: !this.closed && disclosureMonitorEnabled(this.store, projectId), pending: false, result: { state: 'stale' } };
    }
    const findings: CardDisclosureSummary['findings'] = [
      { category: 'credential', count: item.credentials }, { category: 'sensitive-path', count: item.paths },
      { category: 'metadata', count: item.metadata }, { category: 'unreadable', count: item.unreadable },
    ];
    return { enabled, pending: false, result: {
      cardId, fingerprint: item.id, targetHead: item.target_head, sourceHead: item.source_head,
      checkedAt: item.checked_at, state: item.state, scannedBlobs: item.scanned,
      findings: findings.filter(finding => finding.count > 0),
    } };
  }

  async check(cardId: string): Promise<CardDisclosureCheck> {
    if (this.closed) return { state: 'cancelled' };
    if (typeof cardId !== 'string' || !cardId || cardId.length > 128) return { state: 'unavailable' };
    if (this.active || cardDisclosure(this.store, cardId)?.state === 'pending') return { state: 'busy' };
    this.cancel();
    const source = snapshot(this.store, cardId);
    if (!source) return { state: 'unavailable' };
    const { item, fingerprint } = source;
    const controller = new AbortController();
    this.active = { controller, cardId, projectId: item.projectId };
    try {
      const summary = await inspect({ worktreePath: source.worktreePath, baseCommit: item.targetHead,
        headCommit: item.sourceHead }, controller.signal, this.timeout);
      if (controller.signal.aborted) return { state: 'cancelled' };
      if (!summary) return { state: 'failed' };
      if (snapshot(this.store, cardId)?.fingerprint !== fingerprint) return { state: 'stale' };
      const result = { ...summary, cardId, fingerprint, sourceHead: item.sourceHead, targetHead: item.targetHead,
        checkedAt: new Date().toISOString() };
      this.visible = { source, controller, result };
      return result;
    } catch { return { state: 'failed' }; }
    finally { this.active = undefined; }
  }

  /** Reuse the last manual summary in this process only, otherwise consult the opt-in monitor. */
  async latest(cardId: string): Promise<CardDisclosureMonitor> {
    const visible = this.visible;
    if (!visible || visible.result.cardId !== cardId) return this.monitor({ cardId });
    const valid = await this.current(visible.result);
    return { enabled: valid && disclosureMonitorEnabled(this.store, visible.source.item.projectId),
      pending: false, result: valid ? visible.result : { state: 'stale' } };
  }

  /** Recheck a displayed range without repeating the blob scan or preparing another integration. */
  async current(input: CardDisclosureSource): Promise<boolean> {
    const visible = this.visible;
    if (!visible || visible.source.item.cardId !== input?.cardId || visible.source.fingerprint !== input.fingerprint) return false;
    if (visible.reading) return visible.reading;
    visible.reading = this.matches(visible).catch(() => false).then(matches => {
      visible.reading = undefined;
      if (visible !== this.visible) return false;
      if (!matches) this.clearVisible();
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
    if (this.active?.cardId === cardId) this.active.controller.abort();
    if (this.visible?.source.item.cardId === cardId) this.clearVisible();
  }

  cancelProject(projectId: string) {
    if (this.active?.projectId === projectId) this.active.controller.abort();
    if (this.visible?.source.item.projectId === projectId) this.clearVisible();
  }

  cancel() {
    this.active?.controller.abort();
    this.clearVisible();
  }

  private clearVisible() {
    this.visible?.controller.abort();
    this.visible = undefined;
  }

  dispose() { this.closed = true; this.cancel(); }
}
