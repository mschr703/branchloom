import type { Session } from '../shared/types';
import { continueCodexSession, resumeObstacle } from './answer-pause';
import type { SessionRunner } from './cli';
import { recordedCodexConversation, type CodexRun } from './codex-conversation-record';
import { codexUsageLimit, type CodexUsageLimit } from './codex-usage-limit';
import { cardRunGate } from './parallel-runs';
import { sessionProcess } from './session-processes';
import type { StudioStore } from './store';
import { askAboutLimitWait, closeOutdatedWaits, discardLimitWait, giveNotice, holdForSlot, limitContinueEnabled, limitWait, limitWaits, openLimitWait } from './usage-limit-wait';

const EVERY = 15_000;
/** Codex redraws its screen all the time while it works. After its limit it is silent. */
const SILENCE = 10_000;
/** A longer gap between two polls means that the computer slept. */
const GAP = 2 * 60_000;

interface Found { conversation: string; limit: CodexUsageLimit }
type LimitRunner = Pick<SessionRunner, 'stop' | 'hasLiveProcess' | 'hasUnsentInput' | 'resumeCodex'>;

async function recordedLimit(run: CodexRun): Promise<Found | null> {
  const conversation = await recordedCodexConversation(run);
  const limit = conversation && await codexUsageLimit({ conversation, since: run.startedAt });
  return conversation && limit ? { conversation, limit } : null;
}

/** Ends a run that is stuck at the usage limit of Codex and continues its conversation after the reset. */
export class UsageLimitMonitor {
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private lastPoll: number | null = null;
  /** The silence of each run that was already looked at. A silent run writes no further record. */
  private readonly looked = new Map<string, string>();

  constructor(private readonly store: StudioStore, private readonly runner: LimitRunner, private readonly options: {
    now?: () => number;
    look?: (run: CodexRun) => Promise<Found | null>;
    /** Rejects while the earlier process may still be alive. */
    beforeResume?: (sessionId: string) => Promise<void>;
    /** The shown state changed without a start or a stop. */
    onChange?: (session: Session) => void;
  } = {}) {}

  start(): void {
    this.timer ??= setInterval(() => { void this.poll().catch(() => { /* Nothing was started. A later poll looks again. */ }); }, EVERY);
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private now(): number { return this.options.now?.() ?? Date.now(); }

  async poll(): Promise<void> {
    if (this.polling || !this.store.db.open) return;
    this.polling = true;
    try {
      const now = this.now();
      if (this.lastPoll === null || now - this.lastPoll > GAP) giveNotice(this.store.db, now);
      this.lastPoll = now;
      closeOutdatedWaits(this.store.db);
      if (limitContinueEnabled(this.store.db)) await this.findLimits();
      for (const { sessionId } of limitWaits(this.store.db)) await this.continueWhenDue(sessionId);
    } finally { this.polling = false; }
  }

  private async findLimits(): Promise<void> {
    const ids = this.store.db.prepare(`SELECT s.id FROM sessions s JOIN agents a ON a.id = s.agent_id
      WHERE s.state = 'running' AND a.kind = 'codex'`).pluck().all() as string[];
    for (const id of this.looked.keys()) if (!ids.includes(id)) this.looked.delete(id);
    for (const id of ids) await this.look(id);
  }

  /** The run, if it is silent and could be continued later. */
  private silent(sessionId: string): { session: Session; since: string } | null {
    if (!this.store.db.open || !this.runner.hasLiveProcess(sessionId)) return null;
    const session = this.store.session(sessionId);
    const since = session.lastOutputAt ?? session.startedAt;
    return session.state === 'running' && this.now() - Date.parse(since) >= SILENCE
      && !resumeObstacle(this.store, session) && !this.runner.hasUnsentInput(sessionId) ? { session, since } : null;
  }

  private async look(sessionId: string): Promise<void> {
    const first = this.silent(sessionId);
    if (!first || this.looked.get(sessionId) === first.since) return;
    const { session, since } = first;
    const process = sessionProcess(this.store.db, sessionId);
    const found = process && await (this.options.look ?? recordedLimit)({ cwd: process.cwd, startedAt: session.startedAt,
      until: new Date(this.now()).toISOString(), known: session.codexThreadId });
    // The person may have typed, stopped or switched the setting during the search.
    if (this.silent(sessionId)?.since !== since || !limitContinueEnabled(this.store.db)) return;
    this.looked.set(sessionId, since);
    // A continued conversation still carries its earlier limit until the first new turn.
    if (!found || Date.parse(found.limit.reachedAt) < Date.parse(session.startedAt)) return;
    try {
      if (!session.codexThreadId) this.store.linkCodexThread(sessionId, found.conversation);
      openLimitWait(this.store, sessionId, found.limit);
      this.runner.stop(sessionId);
      this.store.appendOutput(sessionId, '\r\n[Branchloom: Codex hat sein Nutzungslimit erreicht. Der Prozess ist beendet, das Gespräch bleibt gespeichert.]\r\n');
    } catch {
      if (this.store.session(sessionId).state === 'running') discardLimitWait(this.store.db, sessionId);
    }
  }

  /** The wait, if its time has come and nobody cancelled it. */
  private due(sessionId: string) {
    const wait = this.store.db.open ? limitWait(this.store.db, sessionId) : null;
    return wait?.resumeAt && Date.parse(wait.resumeAt) <= this.now() ? wait : null;
  }

  private ask(session: Session, reason: 'changed' | 'blocked', detail: string | null = null): void {
    askAboutLimitWait(this.store.db, session.id, reason, detail);
    this.options.onChange?.(session);
  }

  private async continueWhenDue(sessionId: string): Promise<void> {
    if (!this.due(sessionId)) return;
    const session = this.store.session(sessionId);
    try {
      await this.options.beforeResume?.(sessionId);
      const wait = this.due(sessionId);
      if (!wait) return;
      if (wait.changed) { this.ask(session, 'changed'); return; }
      if (cardRunGate(this.store, session.cardId, session.worktreePath ?? null).waitsForSlot) {
        if (holdForSlot(this.store.db, sessionId)) this.options.onChange?.(session);
        return;
      }
      continueCodexSession(this.store, this.runner, { sessionId }, 'plan');
    } catch (error) {
      if (this.store.db.open) this.ask(session, 'blocked', error instanceof Error ? error.message : String(error));
    }
  }
}
