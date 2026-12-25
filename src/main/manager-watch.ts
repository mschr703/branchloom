import { answerLanguage } from '../shared/answer-language';
import type { EventKind } from '../shared/event-notices';
import type { WatchHint, WatchLook, WatchOverview, WatchReport, WatchRequest } from '../shared/manager-watch';
import type { StandstillKind } from '../shared/standstill';
import { recipientChanged } from '../shared/project-chat';
import { openProjects } from './manager-action-store';
import { ManagerHands, type ManagerAccess } from './manager-hands';
import { lookAtProject, type LookInput } from './manager-watch-look';
import { beginReport, closeInterrupted, countFailure, dropRunning, dueOrders, endOrder, endReport, nothing, readReports, runningOrders, saveOrder, scheduleNext, watchLevel, watchOrder, watchOverview } from './manager-watch-store';
import { withModelCalls } from './model-calls';
import { requireProjectRecipient } from './project-chat-recipient';
import { assertProjectCanStart, projectPauseRequested } from './project-pause';
import { findStandstills, saveStandstills } from './standstills';
import type { StudioStore } from './store';
import { programLimitedUntil } from './usage-limit-wait';
import type { PlannerExecutor } from './workflow-planner';

const EVERY = 30_000;
/** After such a gap the computer has slept. */
const GAP = 3 * 60_000;
/** After a start the person comes first. */
const SETTLE = 2 * 60_000;
const HOUR = 3_600_000;
const MAX_FAILURES = 3;
/** The same words as in a look and in the notifications. */
const EVENTS: Record<StandstillKind, EventKind> = { question: 'question', crash: 'crash', limit: 'waiting', repeat: 'silent', command: 'silent', silent: 'silent' };
const WITHOUT_ORDER = 'Look whether the finished cards are what they ask for.';

/**
 * The manager looks at a project in the rhythm that a person ordered, and only while the app runs. What it may do about it
 * depends on the level of the order.
 */
export class ManagerWatch {
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private closed = false;
  /** The look that counts for each project. One that was ended finds another number here and is thrown away. */
  private readonly looking = new Map<string, number>();
  private readonly begun: number;
  private lastPoll: number | null = null;
  private awake: number;
  private readonly hands: ManagerHands;

  constructor(private readonly store: StudioStore, private readonly access: ManagerAccess, private readonly options: { now?: () => number; online?: () => boolean; execute?: PlannerExecutor; onReport?: (projectId: string) => void } = {}) {
    this.hands = new ManagerHands(store, access, () => this.now());
    this.begun = this.awake = this.now();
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
    if (Date.parse(order.nextAt) <= this.now() && !projectPauseRequested(this.store, input.projectId)) void this.run({ ...order, level: watchLevel(this.store.db, input.projectId) }, 'plan');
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
    return this.run({ projectId, recipientKey, language: answerLanguage(language), goal: watchOrder(this.store.db, projectId)?.goal ?? WITHOUT_ORDER, level: watchLevel(this.store.db, projectId) }, 'person').then(() => this.overview(projectId));
  }

  /** A person lets an agent work on a card that the manager created. */
  startCard(cardId: string): void { this.hands.start(cardId); }

  /** Says at once that an agent does not get on, and what shows it. That needs no order, asks no model and stops nobody. */
  private notice(): void {
    const { db } = this.store, now = this.now();
    if (this.lastPoll !== null && now - this.lastPoll > GAP) this.awake = now;
    this.lastPoll = now;
    if (now - this.begun < SETTLE) return;
    const acts = new Set(runningOrders(db).map(({ projectId }) => projectId).filter(projectId => watchLevel(db, projectId) !== 'report'));
    const { news, closed } = saveStandstills(db, findStandstills(this.store, { now, begun: this.begun, awake: this.awake, sign: id => this.access.sign?.(id) ?? null }, acts), now);
    for (const projectId of new Set(news.map(item => item.projectId))) {
      const hints = news.filter(item => item.projectId === projectId).map(({ key, kind, cardId, title, since, text, times }): WatchHint => ({ key, kind: EVENTS[kind], cardId, title, at: since, proof: { kind, since, text, ...(times && { times }) } }));
      endReport(db, projectId, beginReport(db, projectId, 'notice', now), now, { result: { ...nothing, hints }, judged: [], quiet: false, actions: [] });
    }
    // The board shows it as well, and that it is over.
    for (const projectId of new Set([...news.map(item => item.projectId), ...closed])) this.options.onReport?.(projectId);
  }

  /** What does not wait for the next look: open tasks for agents, and agents that run in circles. */
  work(): void {
    if (this.closed || !this.store.db.open || this.now() - this.begun < SETTLE) return;
    const { db } = this.store, acting = runningOrders(db).map(({ projectId }) => projectId).filter(projectId => watchLevel(db, projectId) !== 'report');
    for (const projectId of acting) {
      if (projectPauseRequested(this.store, projectId)) continue;
      const stopped = this.hands.stopStuck(projectId), now = this.now();
      if (stopped.length) {
        endReport(db, projectId, beginReport(db, projectId, 'stuck', now), now, { result: nothing, judged: [], quiet: false, actions: stopped });
        this.options.onReport?.(projectId);
      }
      if (openProjects(db).includes(projectId) && this.options.online?.() !== false) this.hands.act(projectId);
    }
  }

  async poll(): Promise<void> {
    // What it says must never keep it from what it was ordered to do.
    try { if (!this.closed && this.store.db.open) this.notice(); }
    catch { console.error('[Branchloom] standstills could not be checked'); }
    this.work();
    if (this.polling || this.closed || !this.store.db.open) return;
    this.polling = true;
    try {
      for (const order of dueOrders(this.store.db, this.now())) {
        const { projectId } = order, now = this.now();
        if (now >= Date.parse(order.until)) { endOrder(this.store.db, projectId, 'expired'); this.options.onReport?.(projectId); continue; }
        if (now - this.begun < SETTLE || projectPauseRequested(this.store, projectId) || this.options.online?.() === false) continue;
        const limited = this.limitedUntil();
        if (limited) { scheduleNext(this.store.db, projectId, limited); continue; }
        await this.run({ ...order, level: watchLevel(this.store.db, projectId) }, 'plan');
        if (this.closed || !this.store.db.open) return;
      }
    } finally { this.polling = false; }
  }

  /** A card waits for the usage limit of the same program, so the manager would only run into it as well. */
  private limitedUntil(): number | null {
    const { agentId } = this.store.workflowAgentSettings(), kind = this.store.agents().find(agent => agent.id === agentId)?.kind;
    return kind ? programLimitedUntil(this.store.db, kind, this.now()) : null;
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
      const { drafts, result, judged, quiet } = await withModelCalls(db, 'managerWatch', { projectId }, () => lookAtProject(this.store, input, start, this.options.execute));
      if (!counts()) return;
      db.transaction(() => {
        // The person may have changed what it is allowed to do while it was looking.
        const { actions, kept } = this.hands.plan(projectId, watchLevel(db, projectId), judged, result.hints, drafts);
        endReport(db, projectId, id, this.now(), { result: { ...result, kept }, judged, quiet: quiet && !actions.length, actions });
      })();
      countFailure(db, projectId, false);
      this.work();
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
