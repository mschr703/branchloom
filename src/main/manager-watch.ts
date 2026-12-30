import { answerLanguage } from '../shared/answer-language';
import type { EventKind } from '../shared/event-notices';
import type { WatchHint, WatchLook, WatchOverview, WatchReport, WatchRequest } from '../shared/manager-watch';
import type { StandstillKind } from '../shared/standstill';
import { recipientChanged } from '../shared/project-chat';
import { openProjects } from './manager-action-store';
import { ManagerHands, type ManagerAccess } from './manager-hands';
import { lookAtProject, type LookInput } from './manager-watch-look';
import { beginReport, closeInterrupted, countFailure, dropRunning, dueOrders, endOrder, endReport, nothing, readReports, runningOrders, saveOrder, scheduleNext, sharedBoard, watchLevel, watchOrder, watchOverview, type SavedOrder } from './manager-watch-store';
import { withModelCalls } from './model-calls';
import { projectChatSettings, requireProjectRecipient } from './project-chat-recipient';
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
    const { db } = this.store;
    db.transaction(() => {
      saveOrder(this.store, input, this.now());
      dropRunning(db, input.projectId);
    })();
    this.looking.delete(input.projectId);
    const order = watchOrder(this.store.db, input.projectId)!;
    if (Date.parse(order.nextAt) <= this.now() && !projectPauseRequested(this.store, input.projectId)) void this.run({ ...order, level: watchLevel(this.store.db, input.projectId, this.now()) }, 'plan');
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
    const order = this.currentOrder(projectId);
    return this.run({ projectId, recipientKey, language: answerLanguage(language), goal: order?.goal ?? WITHOUT_ORDER, level: order?.level ?? 'report' }, 'person').then(() => this.overview(projectId));
  }

  /** A person lets an agent work on a card that the manager created. */
  startCard(cardId: string): void { this.hands.start(cardId); }

  /** A time limit applies to dispatch and retries too, even if the next check is due much later. */
  private currentOrder(projectId: string): SavedOrder | null {
    const { db } = this.store, order = watchOrder(db, projectId);
    if (order?.state !== 'on') return null;
    const problem = !(this.now() < Date.parse(order.until)) ? 'expired'
      : order.recipientKey !== projectChatSettings(this.store).recipient?.key ? 'recipient' : null;
    if (!problem && (order.level === 'report' || !sharedBoard(db, projectId))) return order;
    this.looking.delete(projectId);
    db.transaction(() => {
      dropRunning(db, projectId);
      endOrder(db, projectId, problem);
    })();
    this.options.onReport?.(projectId);
    return null;
  }

  /** Says at once that an agent does not get on, and what shows it. That needs no order, asks no model and stops nobody. */
  private notice(): void {
    const { db } = this.store, now = this.now();
    if (this.lastPoll !== null && now - this.lastPoll > GAP) this.awake = now;
    this.lastPoll = now;
    if (now - this.begun < SETTLE) return;
    const acts = new Set(runningOrders(db).map(({ projectId }) => projectId).filter(projectId => watchLevel(db, projectId, now) !== 'report'));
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
    const { db } = this.store;
    for (const { projectId } of runningOrders(db)) {
      const allowed = () => !this.closed && db.open && (this.currentOrder(projectId)?.level ?? 'report') !== 'report' && !projectPauseRequested(this.store, projectId);
      if (!allowed()) continue;
      const stopped = this.hands.stopStuck(projectId), now = this.now();
      if (stopped.length) {
        endReport(db, projectId, beginReport(db, projectId, 'stuck', now), now, { result: nothing, judged: [], quiet: false, actions: stopped });
        this.options.onReport?.(projectId);
      }
      if (openProjects(db).includes(projectId) && this.options.online?.() !== false) this.hands.act(projectId, allowed);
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
      for (const { projectId } of dueOrders(this.store.db, this.now())) {
        // Another project may have kept this poll waiting for a model.
        const order = this.currentOrder(projectId), now = this.now();
        if (!order || Date.parse(order.nextAt) > now) continue;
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
    const assertCurrent = () => {
      if (!counts()) throw new Error('Review cancelled');
      const active = this.currentOrder(projectId);
      if (!counts() || (by === 'plan' && !active) || (active?.level ?? 'report') !== input.level) throw new Error('Review cancelled');
      assertProjectCanStart(this.store, projectId);
      requireProjectRecipient(this.store, input.recipientKey);
    };
    try {
      assertCurrent();
      const { drafts, result, judged, quiet } = await withModelCalls(db, 'managerWatch', { projectId }, () => lookAtProject(this.store, input, start, this.options.execute, assertCurrent, this.awake));
      assertCurrent();
      db.transaction(() => {
        // The person may have changed what it is allowed to do while it was looking.
        const { actions, kept } = this.hands.plan(projectId, input.level, judged, result.hints, drafts);
        endReport(db, projectId, id, this.now(), { result: { ...result, kept }, judged, quiet: quiet && !actions.length, actions });
      })();
      countFailure(db, projectId, false);
      this.work();
    } catch (reason) {
      if (!counts()) return;
      if (projectPauseRequested(this.store, projectId)) { dropRunning(db, projectId); return; }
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
