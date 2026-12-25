import { answerLanguage } from '../shared/answer-language';
import type { WatchLook, WatchOverview, WatchReport, WatchRequest } from '../shared/manager-watch';
import { recipientChanged } from '../shared/project-chat';
import { limitProgram, limitWaits } from './usage-limit-wait';
import { lookAtProject, type LookInput } from './manager-watch-look';
import { beginReport, closeInterrupted, countFailure, dropRunning, dueOrders, endOrder, endReport, readReports, saveOrder, scheduleNext, watchOrder, watchOverview } from './manager-watch-store';
import { withModelCalls } from './model-calls';
import { requireProjectRecipient } from './project-chat-recipient';
import { assertProjectCanStart, projectPauseRequested } from './project-pause';
import type { StudioStore } from './store';
import type { PlannerExecutor } from './workflow-planner';

const EVERY = 30_000;
/** After a start the person comes first. */
const SETTLE = 2 * 60_000;
const HOUR = 3_600_000;
const MAX_FAILURES = 3;
const WITHOUT_ORDER = 'Look whether the finished cards are what they ask for.';

/**
 * The manager looks at a project in the rhythm that a person ordered, and only while the app runs. It reads and reports. The board
 * stays as it is.
 */
export class ManagerWatch {
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private closed = false;
  /** The look that counts for each project. One that was ended finds another number here and is thrown away. */
  private readonly looking = new Map<string, number>();
  private readonly begun: number;

  constructor(private readonly store: StudioStore, private readonly options: { now?: () => number; online?: () => boolean; execute?: PlannerExecutor; onReport?: (projectId: string) => void } = {}) {
    this.begun = this.now();
    closeInterrupted(store.db, this.begun);
  }

  private now(): number { return this.options.now?.() ?? Date.now(); }
  start(): void { this.timer ??= setInterval(() => { void this.poll().catch(() => { /* The order stays due. */ }); }, EVERY); }
  dispose(): void {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  overview(projectId: string): WatchOverview { return watchOverview(this.store, projectId); }

  save(input: WatchRequest): WatchOverview {
    saveOrder(this.store, input, this.now());
    const order = watchOrder(this.store.db, input.projectId)!;
    if (Date.parse(order.nextAt) <= this.now() && !projectPauseRequested(this.store, input.projectId)) void this.run(order, 'plan');
    return this.overview(input.projectId);
  }

  stop(projectId: string): WatchOverview {
    this.looking.delete(projectId);
    dropRunning(this.store.db, projectId);
    endOrder(this.store.db, projectId);
    return this.overview(projectId);
  }

  /** Up to the last one that was shown. Another may have arrived since. */
  read({ projectId, upTo }: { projectId: string; upTo: number }): void { readReports(this.store.db, projectId, upTo); }

  /** A person asks right now, with an order or without one. What speaks against it is said at once, not after the look. */
  look({ projectId, recipientKey, language }: WatchLook): Promise<WatchOverview> {
    requireProjectRecipient(this.store, recipientKey);
    assertProjectCanStart(this.store, projectId);
    return this.run({ projectId, recipientKey, language: answerLanguage(language), goal: watchOrder(this.store.db, projectId)?.goal ?? WITHOUT_ORDER }, 'person').then(() => this.overview(projectId));
  }

  async poll(): Promise<void> {
    if (this.polling || this.closed || !this.store.db.open) return;
    this.polling = true;
    try {
      for (const order of dueOrders(this.store.db, this.now())) {
        const { projectId } = order, now = this.now();
        if (now >= Date.parse(order.until)) { endOrder(this.store.db, projectId, 'expired'); this.options.onReport?.(projectId); continue; }
        if (now - this.begun < SETTLE || projectPauseRequested(this.store, projectId) || this.options.online?.() === false) continue;
        const limited = this.limitedUntil();
        if (limited) { scheduleNext(this.store.db, projectId, limited); continue; }
        await this.run(order, 'plan');
        if (this.closed || !this.store.db.open) return;
      }
    } finally { this.polling = false; }
  }

  /** A card waits for the usage limit of the same program, so the manager would only run into it as well. */
  private limitedUntil(): number | null {
    const { agentId } = this.store.workflowAgentSettings(), kind = this.store.agents().find(agent => agent.id === agentId)?.kind;
    const ends = kind ? limitWaits(this.store.db).filter(wait => wait.program === limitProgram(kind) && wait.resetsAt).map(wait => Date.parse(wait.resetsAt!)).filter(at => at > this.now()) : [];
    return ends.length ? Math.max(...ends) : null;
  }

  private async run(input: LookInput, by: WatchReport['by']): Promise<void> {
    const { db } = this.store, { projectId } = input;
    if (this.looking.has(projectId)) return;
    const start = this.now(), id = beginReport(db, projectId, by, start), order = watchOrder(db, projectId);
    this.looking.set(projectId, id);
    // Whoever has just looked does not look again a moment later.
    if (order) scheduleNext(db, projectId, start + order.everyHours * HOUR);
    const counts = () => !this.closed && db.open && this.looking.get(projectId) === id;
    try {
      requireProjectRecipient(this.store, input.recipientKey);
      const outcome = await withModelCalls(db, 'managerWatch', { projectId }, () => lookAtProject(this.store, input, start, this.options.execute));
      if (!counts()) return;
      endReport(db, projectId, id, this.now(), outcome);
      countFailure(db, projectId, false);
    } catch (reason) {
      if (!counts()) return;
      const problem = reason instanceof Error ? reason.message : String(reason);
      endReport(db, projectId, id, this.now(), { problem: problem.slice(0, 500) });
      if (by !== 'plan') return;
      const failures = countFailure(db, projectId, true);
      if (problem.includes(recipientChanged)) endOrder(db, projectId, 'recipient');
      else if (failures >= MAX_FAILURES) endOrder(db, projectId, 'failed');
    } finally {
      if (this.looking.get(projectId) === id) this.looking.delete(projectId);
      if (!this.closed && db.open) this.options.onReport?.(projectId);
    }
  }
}
