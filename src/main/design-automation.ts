import type { DesignReview, ReviewAnswer } from '../shared/design-review';
import { queueWorkflowIds } from '../shared/queue-cards';
import type { Session, Workflow } from '../shared/types';
import { changesCode, type CardTest } from '../shared/card-test';
import { latestTest, type CardTests } from './card-tests';
import type { CardStart } from './cli';
import { cardDesignCase, designCheckSettings, designDecisionFor } from './design-check';
import { latestReview, type DesignReviews } from './design-reviews';
import { deviceRunCount, deviceRunLimit, heldReviews } from './device-runs';
import type { FinishedWork } from './finished-work';
import { projectRunCapacity } from './parallel-runs';
import { watchPendingReviews } from './pending-reviews';
import { phaseRules } from './phase-rules';
import { projectPauseRequested } from './project-pause';
import type { StudioStore } from './store';
import { openWorkflowRound } from './workflow-round-ledger';

export const POINTS_GONE = 'Die Punkte dieser Prüfung lassen sich nicht mehr übergeben. Prüfe die Karte neu.';

interface Stage {
  kind: 'test' | 'review' | 'rework';
  /** The run of the card this is about. */
  session: string;
  running: boolean;
  /** The review whose points were handed over, or are about to be. */
  review?: DesignReview;
  /** The run that works on the points. */
  run?: string;
  /** The queue has tested this work. */
  tested?: boolean;
  /** The corrections came after the last test of the queue. */
  retest?: boolean;
  mixed?: boolean;
  /** A person handed the points over. */
  asked?: true;
}

/** No agent of this route is going to work on its cards any more. A step for a person may still be open. */
function agentsDone(flow: Workflow): boolean {
  return flow.state === 'done' || (flow.state === 'paused' && flow.pauseReason === 'manual' && !flow.steps.slice(flow.currentStep).some(step => step.agentId));
}

/**
 * Follows finished work without a click: the test of the project, a review, one round of corrections, the test again and a
 * second look at exactly these points.
 * It lives in this process only. After a restart nothing starts by itself, and the card offers the button instead.
 */
export class DesignAutomation {
  /** In the order in which the cards were finished. */
  private readonly open = new Map<string, Stage>();
  /** The run a card was already looked at for. */
  private readonly decided = new Map<string, string>();

  constructor(private readonly store: StudioStore, private readonly reviews: DesignReviews, private readonly tests: CardTests, private readonly launch: (input: CardStart) => Session) {
    watchPendingReviews(store.db, cardId => this.live(cardId)?.kind ?? null);
  }

  /** Before the routes hear about the end, so that nobody builds on a card that is about to be reviewed. */
  ending(session: Session): void {
    const { cardId } = session;
    const stage = this.open.get(cardId);
    this.open.delete(cardId);
    if (stage?.run !== session.id) { this.expect(cardId); return; }
    if (session.state === 'exited' && session.exitCode === 0)
      this.line(cardId, { session: session.id, running: false, review: stage.review, retest: true });
  }

  /** After the routes have moved on. */
  ended(session: Session): void {
    const linked = this.store.workflowForSession(session.id), flow = linked && this.store.workflow(linked.id);
    if (flow && !agentsDone(flow)) this.open.delete(session.cardId);
    else for (const cardId of flow?.cardIds ?? []) if (!this.live(cardId)) this.expect(cardId);
    this.advance();
  }

  /** Whatever is due takes a free place. Call it before new cards get one. */
  advance(): void {
    for (const cardId of [...this.open.keys()]) {
      const stage = this.live(cardId);
      // The queue first runs its tests and then asks.
      if (!stage || stage.running || (!stage.tested && this.queueRoute(cardId)?.state === 'done')) continue;
      this.begin(cardId, stage);
    }
  }

  /** For a card the queue has tested: true while its review or its corrections are still open. */
  holds(cardId: string): boolean {
    const stage = this.live(cardId) ?? this.expect(cardId);
    if (stage && !stage.running) {
      stage.tested = true;
      this.begin(cardId, stage);
    }
    return this.open.has(cardId);
  }

  /** True once after corrections: what the queue tested before them says nothing about this work. */
  needsNewTest(cardId: string): boolean {
    const stage = this.live(cardId);
    if (!stage?.retest) return false;
    stage.retest = false;
    return true;
  }

  /**
   * The queue leaves this card alone from now on. Returns the run that works on the points by itself, for the caller to stop.
   * A review only reads, so it simply begins again once the queue goes on with the card.
   */
  endWithQueue(cardId: string): string | null {
    const stage = this.open.get(cardId);
    if (!stage || stage.asked) return null;
    this.open.delete(cardId);
    if (stage.running) { this.tests.stop(cardId); if (stage.kind === 'review') this.reviews.stop(cardId); }
    return stage.run ?? null;
  }

  /** What follows by itself on this card. */
  next(cardId: string): Stage['kind'] | null {
    const stage = this.live(cardId), { db } = this.store;
    const begun = stage?.kind === 'review' ? latestReview(db, cardId) : stage?.kind === 'test' ? latestTest(db, cardId) : null;
    return !stage || begun?.state === 'running' ? null : stage.kind;
  }

  /** The test of the latest work of this card has failed. A later one by hand counts as well. */
  testFailed(cardId: string): boolean {
    const test = latestTest(this.store.db, cardId), ended = this.store.latestSession(cardId)?.endedAt;
    return test?.state === 'failed' && Boolean(ended && test.startedAt >= ended);
  }

  usedUp(projectId: string): boolean {
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    const made = this.store.db.prepare("SELECT count(*) FROM design_reviews WHERE project_id = ? AND origin = 'auto' AND follows IS NULL AND started_at >= ?").pluck().get(projectId, midnight.toISOString()) as number;
    const reading = [...this.open].filter(([cardId, stage]) => stage.kind === 'review' && stage.running && !stage.review
      && this.store.card(cardId).projectId === projectId && latestReview(this.store.db, cardId)?.state !== 'running').length;
    return made + reading >= designCheckSettings(this.store, projectId).settings.perDay;
  }

  /** The points of the latest review still fit the card and an agent can work on them. */
  canRework(cardId: string, review = latestReview(this.store.db, cardId)): boolean {
    if (review?.answer?.verdict !== 'improve' || review.current === false || this.live(cardId)) return false;
    const card = this.store.card(cardId), { db } = this.store;
    const { reviewed, corrected } = db.prepare('SELECT session_id reviewed, rework_session corrected FROM design_reviews WHERE id = ?').get(review.id) as { reviewed: string | null; corrected: string | null };
    const latest = this.store.latestSession(cardId)?.id;
    return !card.archivedAt && latest === (review.rework === 'failed' ? corrected : reviewed) && phaseRules(this.store, card.columnId).access !== 'read-only'
      && !db.prepare("SELECT 1 FROM integration_items WHERE card_id = ? AND state IN ('integrating', 'integrated')").get(cardId) && this.builder(cardId) !== null;
  }

  /** A person hands the points over. The second look then follows by itself. */
  rework(cardId: string): void {
    const review = latestReview(this.store.db, cardId);
    if (!review || !this.canRework(cardId, review)) throw new Error(POINTS_GONE);
    const stage: Stage = { kind: 'rework', session: this.store.latestSession(cardId)!.id, running: true, review, asked: true };
    this.open.set(cardId, stage);
    this.correct(cardId, stage);
  }

  /** What is still due on this card and still wanted. */
  private live(cardId: string): Stage | null {
    const stage = this.open.get(cardId);
    if (!stage || stage.running) return stage ?? null;
    if (this.allowed(cardId, stage) && (!this.queueRoute(cardId) || this.store.projectQueue(this.store.card(cardId).projectId).state === 'running')) return stage;
    this.open.delete(cardId);
    // The test was switched off while it waited. What comes after it does not depend on that.
    return stage.kind === 'test' ? this.line(cardId, stage) : null;
  }

  /** The first step that is wanted waits for its place. */
  private line(cardId: string, stage: Omit<Stage, 'kind'>, kinds: Stage['kind'][] = ['test', 'review']): Stage | null {
    const kind = kinds.find(kind => this.allowed(cardId, { ...stage, kind }));
    if (!kind) return null;
    const next: Stage = { ...stage, kind };
    this.open.set(cardId, next);
    return next;
  }

  private queueRoute(cardId: string): Workflow | undefined {
    return queueWorkflowIds(this.store.projectQueue(this.store.card(cardId).projectId)).map(id => this.store.workflow(id)).find(flow => flow.cardIds.includes(cardId));
  }

  private expect(cardId: string): Stage | null {
    const latest = this.store.latestSession(cardId);
    if (latest?.state !== 'exited' || latest.exitCode !== 0 || this.decided.get(cardId) === latest.id) return null;
    return this.line(cardId, { session: latest.id, running: false });
  }

  /** Everything that needs no look into Git. */
  private allowed(cardId: string, { kind, review }: Stage): boolean {
    const card = this.store.card(cardId), { db } = this.store;
    if (card.archivedAt || projectPauseRequested(this.store, card.projectId) || openWorkflowRound(db, card.projectId)) return false;
    const { mode, reviewer, settings, tests } = designCheckSettings(this.store, card.projectId);
    // The queue may test its cards itself. Twice would say the same.
    if (kind === 'test') return tests.state === 'on' && !(this.queueRoute(cardId) && this.store.projectQueue(card.projectId).autoTest);
    const { declined, assigned, labelled } = cardDesignCase(this.store, card);
    if (mode === 'off' || declined) return false;
    // Taking over by itself relies on the independent review of the code. Corrections after it would not be covered.
    if (kind === 'rework') return settings.rework === 'once' && !this.store.projectQueue(card.projectId).autoIntegrateUnreviewed;
    if (!reviewer) return false;
    if (review) return true;
    return (mode !== 'suggest' || assigned || labelled) && !this.usedUp(card.projectId)
      && (mode === 'any' || !db.prepare("SELECT 1 FROM design_reviews WHERE card_id = ? AND state = 'done'").get(cardId));
  }

  /** A review counts like any other agent, in the project and on this device. */
  private placeFree(projectId: string): boolean {
    const { db } = this.store, limit = deviceRunLimit(db);
    return this.store.runningSessionsForProject(projectId).length + heldReviews(db).filter(item => item.projectId === projectId).length < projectRunCapacity(this.store, projectId)
      && (limit === null || deviceRunCount(db) < limit);
  }

  private begin(cardId: string, stage: Stage): void {
    const { projectId } = this.store.card(cardId);
    if (!this.placeFree(projectId)) return;
    stage.running = true;
    if (stage.kind === 'rework') {
      // The points stay on the card with their button. Nobody is waiting for an error message here.
      try { this.correct(cardId, stage); } catch { /* Shown as points that were not handed over. */ }
      return;
    }
    const { reviewer, settings, tests } = designCheckSettings(this.store, projectId);
    const drop = () => { if (this.open.get(cardId) === stage) this.open.delete(cardId); };
    if (stage.kind === 'test') {
      void this.tests.start({ projectId, cardId, fingerprint: tests.command!.fingerprint, wanted: work => this.open.get(cardId) === stage && changesCode(work.files), ended: test => this.tested(cardId, stage, test) })
        .then(own => { if (!own) stage.running = false; }, drop);
      return;
    }
    void this.reviews.start({ projectId, cardId, reviewer: reviewer!, rules: settings.rules, pages: settings.pages, ...(stage.review && { follows: stage.review }),
      wanted: (work, surface) => this.wanted(cardId, stage, work, surface), ended: id => this.reviewed(cardId, stage, id) })
      // An older review of this card is just ending. The place it frees brings this one back.
      .then(own => { if (!own) stage.running = false; }, drop);
  }

  private tested(cardId: string, stage: Stage, test: CardTest | null): void {
    if (this.open.get(cardId) !== stage) return;
    this.open.delete(cardId);
    // Whoever looks at the design should not judge work that does not hold. A test that could not run says nothing about that.
    const next = test?.state === 'failed' || test?.problem === 'stopped' ? null : this.line(cardId, { ...stage, running: false }, ['review']);
    if (!next) this.decided.set(cardId, stage.session);
    else if (this.live(cardId)) this.begin(cardId, next);
  }

  private wanted(cardId: string, stage: Stage, work: FinishedWork, surface: string | null): 'review' | 'pages' | null {
    if (this.open.get(cardId) !== stage) return null;
    const last = this.store.db.prepare("SELECT surface FROM design_reviews WHERE card_id = ? AND state = 'done' ORDER BY started_at DESC, rowid DESC LIMIT 1").pluck().get(cardId) as string | null | undefined;
    if (surface !== null && surface === last) return null;
    if (stage.review) return 'review';
    stage.mixed = work.mixed;
    const { action, reason } = designDecisionFor(this.store, this.store.card(cardId), work).decision;
    // Small work gets pictures for the person, but no agent.
    if (action === 'image') return 'pages';
    return action === 'review' && (!work.mixed || reason === 'assigned' || reason === 'label') ? 'review' : null;
  }

  private reviewed(cardId: string, stage: Stage, id: string | null): void {
    if (this.open.get(cardId) !== stage) return;
    this.open.delete(cardId);
    this.decided.set(cardId, stage.session);
    const review = latestReview(this.store.db, cardId);
    if (!id || review?.id !== id || stage.review || stage.mixed || !this.canRework(cardId, review)) return;
    const next: Stage = { kind: 'rework', session: stage.session, running: false, review, tested: stage.tested };
    if (!this.allowed(cardId, next)) return;
    this.open.set(cardId, next);
    if (this.live(cardId)) this.begin(cardId, next);
  }

  /** The last run that worked on the card itself, not one that only judged it. */
  private builder(cardId: string): { session: Session; step: Workflow['steps'][number] | null } | null {
    const ids = this.store.db.prepare('SELECT id FROM sessions WHERE card_id = ? ORDER BY started_at DESC, rowid DESC').pluck().all(cardId) as string[];
    for (const id of ids) {
      const linked = this.store.workflowForSession(id), step = linked ? this.store.workflow(linked.id).steps[linked.stepIndex] ?? null : null;
      if (step?.qualityReview) continue;
      const session = this.store.session(id);
      return this.store.agents().some(agent => agent.id === session.agentId && agent.enabled) ? { session, step } : null;
    }
    return null;
  }

  private correct(cardId: string, stage: Stage): void {
    try {
      const { session, step } = this.builder(cardId)!, { reason, points } = stage.review!.answer as ReviewAnswer;
      const run = this.launch({ cardId, agentId: session.agentId, mode: 'one-shot', useWorktree: session.worktreePath !== null,
        ...(step && step.agentId === session.agentId && { overrides: { model: step.model ?? null, effort: step.effort ?? null } }), rework: { reason, points } });
      stage.run = run.id;
      this.store.db.prepare('UPDATE design_reviews SET rework_session = ? WHERE id = ?').run(run.id, stage.review!.id);
    } catch (error) {
      if (this.open.get(cardId) === stage) this.open.delete(cardId);
      throw error;
    }
  }
}
