import type { Session } from '../shared/types';
import { recordRoundLimit, workflowRoundAttempt } from './workflow-round-ledger';
import { queueAtLimit, type LimitProgram } from '../shared/usage-limit';
import { continueCodexSession, resumeObstacle } from './answer-pause';
import type { SessionRunner } from './cli';
import { recordedCodexConversation, type CodexRun } from './codex-conversation-record';
import { codexUsageLimit, limitPlan, type CodexUsageLimit } from './codex-usage-limit';
import { cardRunGate } from './parallel-runs';
import { usesStudio } from './roblox-studio';
import { sessionProcess } from './session-processes';
import { checkLimitedProcesses, continueLimitedRun, limitedStep, type LimitRoutes } from './usage-limit-route';
import type { StudioStore } from './store';
import { askAboutLimitWait, closeLimitWait, closeOutdatedWaits, discardLimitWait, giveNotice, holdForSlot, limitContinueEnabled, limitProgram, limitWait, limitWaits, openLimitWait } from './usage-limit-wait';

const EVERY = 15_000;
/** Codex redraws its screen all the time while it works. After its limit it is silent. */
const SILENCE = 10_000;
/** A longer gap between two polls means that the computer slept. */
const GAP = 2 * 60_000;

interface Found { conversation: string; limit: CodexUsageLimit }
type LimitRunner = Pick<SessionRunner, 'stop' | 'hasLiveProcess' | 'hasUnsentInput' | 'resumeCodex' | 'usageLimit'>;

const endedAtLimit = (program: LimitProgram) => `\r\n[Branchloom: ${queueAtLimit(program)}Der Prozess ist beendet, das Gespräch bleibt gespeichert.]\r\n`;

async function recordedLimit(run: CodexRun): Promise<Found | null> {
  const conversation = await recordedCodexConversation(run);
  const limit = conversation && await codexUsageLimit({ conversation, since: run.startedAt });
  return conversation && limit ? { conversation, limit } : null;
}

/**
 * Continues a conversation after the reset of its usage limit. In a terminal Codex is stuck at its limit and is ended for
 * that. Claude Code waits there and goes on by itself, so it is left alone.
 */
export class UsageLimitMonitor {
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private lastPoll: number | null = null;
  /** The silence of each run that was already looked at. A silent run writes no further record. */
  private readonly looked = new Map<string, string>();

  constructor(private readonly store: StudioStore, private readonly runner: LimitRunner, private readonly options: {
    now?: () => number;
    look?: (run: CodexRun) => Promise<Found | null>;
    limitOf?: typeof codexUsageLimit;
    /** Without them only runs in a terminal continue. */
    routes?: LimitRoutes & { online: () => boolean };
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
      this.closeOrphans();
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
      && !workflowRoundAttempt(this.store.db, sessionId) && !resumeObstacle(this.store, session) && !this.runner.hasUnsentInput(sessionId) ? { session, since } : null;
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
      this.store.appendOutput(sessionId, endedAtLimit('Codex'));
    } catch {
      if (this.store.session(sessionId).state === 'running') discardLimitWait(this.store.db, sessionId);
    }
  }

  /**
   * `codex exec` and `claude -p` end by themselves at the limit. Called before the workflow learns that its run has ended, so that the
   * step waits instead of failing. A run without a kept conversation has no record and stays what it is.
   * Returns whether it waits now.
   */
  async runEnded(session: Session): Promise<boolean> {
    const { db } = this.store;
    if (session.state !== 'failed' || !db.open) return false;
    if (workflowRoundAttempt(db, session.id)) {
      // Use the launch receipt, not the current editable profile. No wait entry and no automatic restart.
      const kind = db.prepare('SELECT agent_kind FROM session_run_evidence WHERE session_id=?').pluck().get(session.id);
      if (kind !== 'codex' && kind !== 'claude') return false;
      const live = this.runner.usageLimit?.(session.id);
      const limit = live ?? (kind === 'codex' && session.codexThreadId && session.codexEphemeral
        ? await (this.options.limitOf ?? codexUsageLimit)({ conversation: session.codexThreadId, since: session.startedAt }).catch(() => null)
        : null);
      if (limit && db.open && Date.parse(limit.reachedAt) >= Date.parse(session.startedAt)
        && this.store.latestSession(session.cardId)?.id === session.id) {
        recordRoundLimit(db, session.id, { program: limitProgram(kind), resetsAt: limitPlan(limit, 1).resetsAt });
      }
      return false;
    }
    if (!session.codexThreadId || !session.codexEphemeral || !limitContinueEnabled(db)
      || !db.prepare("SELECT 1 FROM workflow_progress WHERE session_id = ? AND state = 'running'").get(session.id)) return false;
    const { kind } = this.store.agent(session.agentId);
    const limit = kind === 'claude' ? this.runner.usageLimit(session.id)
      : await (this.options.limitOf ?? codexUsageLimit)({ conversation: session.codexThreadId, since: session.startedAt }).catch(() => null);
    // A continued conversation still carries its earlier limit until the first new turn.
    if (!limit || Date.parse(limit.reachedAt) < Date.parse(session.startedAt) || !db.open || this.store.latestSession(session.cardId)?.id !== session.id) return false;
    db.transaction(() => {
      openLimitWait(this.store, session.id, limit);
      db.prepare("UPDATE sessions SET state = 'stopped' WHERE id = ? AND state = 'failed'").run(session.id);
    }).immediate();
    this.store.appendOutput(session.id, endedAtLimit(limitProgram(kind)));
    return true;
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

  /** One timer resumes the entire step. Leave a peer's decision with the person who needs to make it. */
  private othersWaitLonger(session: Session): boolean {
    const step = limitedStep(this.store, session);
    if (!step || step.rows.length < 2) return false;
    const waits = new Map(limitWaits(this.store.db).map(wait => [wait.cardId, wait]));
    return step.rows.some(row => {
      if (row.state === 'running') return true;
      if (row.cardId === session.cardId || (row.state !== 'needs_review' && row.state !== 'pending')) return false;
      const peer = waits.get(row.cardId);
      if (!peer) return false;
      // A failed launch can leave a pending row without its session ID. Check which workflow owns the wait.
      if (row.sessionId ? row.sessionId !== peer.sessionId : limitedStep(this.store, this.store.session(peer.sessionId))?.workflow.id !== step.workflow.id) return false;
      return peer.changed || peer.ask !== null || !peer.resumeAt || Date.parse(peer.resumeAt) > this.now();
    });
  }

  /** The workflow of a one-shot run was ended or its card was put aside. There is nothing left to go on with. */
  private closeOrphans(): void {
    for (const { sessionId } of limitWaits(this.store.db)) {
      const session = this.store.session(sessionId);
      if (session.codexEphemeral && !limitedStep(this.store, session) && closeLimitWait(this.store.db, sessionId, null)) this.options.onChange?.(session);
    }
  }

  private async continueWhenDue(sessionId: string): Promise<void> {
    const due = this.due(sessionId);
    if (!due) return;
    const session = this.store.session(sessionId);
    const routes = session.codexEphemeral ? this.options.routes : undefined;
    // Without a network the workflow would only stop again. It goes on as soon as the device is online.
    if (routes && !routes.online()) return;
    let checking = sessionId;
    try {
      const { beforeResume } = this.options;
      if (routes && beforeResume) {
        if (due.changed) { this.ask(session, 'changed'); return; }
        if (this.othersWaitLonger(session)) return;
        const current = await checkLimitedProcesses(this.store, session, id => {
          checking = id;
          return beforeResume(id);
        });
        if (!current || !routes.online()) return;
        checking = sessionId;
      } else await beforeResume?.(sessionId);
      const wait = this.due(sessionId);
      if (!wait) return;
      if (wait.changed) { this.ask(session, 'changed'); return; }
      if (cardRunGate(this.store, session.cardId, session.worktreePath ?? null, usesStudio(this.store, session.cardId, this.store.agent(session.agentId))).waitsForSlot) {
        if (holdForSlot(this.store.db, sessionId)) this.options.onChange?.(session);
        return;
      }
      if (!routes) { continueCodexSession(this.store, this.runner, { sessionId }, 'plan'); return; }
      if (this.othersWaitLonger(session)) return;
      continueLimitedRun(this.store, routes, sessionId, 'plan');
      this.options.onChange?.(session);
    } catch (error) {
      if (!this.store.db.open) return;
      const blocked = checking !== sessionId && limitWait(this.store.db, checking) ? this.store.session(checking) : session;
      this.ask(blocked, 'blocked', error instanceof Error ? error.message : String(error));
    }
  }
}
