import type { DesignReview, ReviewKind, ReworkPoints } from '../shared/design-review';
import { queueWorkflowIds } from '../shared/queue-cards';
import type { Session, Workflow } from '../shared/types';
import { changesCode, type CardTest } from '../shared/card-test';
import { latestTest, type CardTests } from './card-tests';
import type { CardStart } from './cli';
import { cardDesignCase, designCheckSettings, designDecisionFor } from './design-check';
import { correctionsAfterReview, latestReview, reviewRoles, type DesignReviews, type ReviewFacts } from './design-reviews';
import { deviceRunCount, deviceRunLimit, heldReviews } from './device-runs';
import { studioWait, usesStudio } from './roblox-studio';
import type { FinishedWork } from './finished-work';
import { integrationEvidence } from './integration-evidence';
import { projectRunCapacity } from './parallel-runs';
import { watchPendingReviews } from './pending-reviews';
import { phaseRules } from './phase-rules';
import { projectPauseRequested } from './project-pause';
import type { StudioStore } from './store';
import { openWorkflowRound, workflowRoundAttempt } from './workflow-round-ledger';

export const POINTS_GONE = 'Die Punkte dieser Prüfung lassen sich nicht mehr übergeben. Prüfe die Karte neu.';

interface Stage {
  /** The test of the project, somebody who reads it, the design review, and the run that corrects what they found. */
  kind: 'test' | 'test-review' | 'review' | 'rework';
  /** The run of the card this is about. */
  session: string;
  running: boolean;
  outcome?: 'passed' | 'failed';
  /** The reviews whose points are handed over next, or were handed over to `run`. */
  points?: DesignReview[];
  /** The run that works on the points. */
  run?: string;
  /** The design review whose points were worked on. It gets a second look. */
  follows?: DesignReview;
  /** The queue has tested this work. */
  tested?: boolean;
  mixed?: boolean;
  /** A person handed the points over. */
  asked?: true;
  /** What the manager found missing. No review stands behind it. */
  missing?: ReworkPoints[];
}
type Waiting = Omit<Stage, 'kind' | 'running'>;
const inOrder: Stage['kind'][] = ['test', 'test-review', 'review'];
const lookAt = { 'test-review': 'test', review: 'design' } as const satisfies Partial<Record<Stage['kind'], ReviewKind>>;
const looks = (kind: Stage['kind']): kind is keyof typeof lookAt => kind in lookAt;

/** Everything that works on its own waits for the places that the project and this device have. A review counts like any other agent. */
export function placeFree(store: StudioStore, projectId: string): boolean {
  const { db } = store, limit = deviceRunLimit(db);
  return store.runningSessionsForProject(projectId).length + heldReviews(db).filter(item => item.projectId === projectId).length < projectRunCapacity(store, projectId)
    && (limit === null || deviceRunCount(db) < limit);
}

/** No agent of this route is going to work on its cards any more. A step for a person may still be open. */
function agentsDone(flow: Workflow): boolean {
  return flow.state === 'done' || (flow.state === 'paused' && flow.pauseReason === 'manual' && !flow.steps.slice(flow.currentStep).some(step => step.agentId));
}

/**
 * Follows finished work without a click: the test of the project, somebody who reads it when it failed or when much new code
 * has no test, the design review, one round of corrections, the test again and a second look at the design.
 * It lives in this process only. After a restart nothing starts by itself, and the card offers the button instead.
 */
export class DesignAutomation {
  /** In the order in which the cards were finished. */
  private readonly open = new Map<string, Stage>();
  /** The run a card was already looked at for. */
  private readonly decided = new Map<string, string>();
  /** Corrected since the queue last tested them. */
  private readonly retests = new Set<string>();

  constructor(private readonly store: StudioStore, private readonly reviews: DesignReviews, private readonly tests: CardTests, private readonly launch: (input: CardStart) => Session) {
    watchPendingReviews(store.db, cardId => this.live(cardId)?.kind ?? null);
  }

  /** Before the routes hear about the end, so that nobody builds on a card that is about to be reviewed. */
  ending(session: Session): void {
    const { cardId } = session;
    const stage = this.open.get(cardId);
    this.open.delete(cardId);
    this.retests.delete(cardId);
    if (stage?.run !== session.id) { this.expect(cardId); return; }
    if (session.state !== 'exited' || session.exitCode !== 0) return;
    this.retests.add(cardId);
    this.line(cardId, { session: session.id, follows: stage.points?.find(review => review.kind === 'design') });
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
  needsNewTest(cardId: string): boolean { return this.retests.delete(cardId); }

  /** The test of the queue has failed. True when somebody reads it before the queue gives up on the card. */
  helps(cardId: string): boolean {
    const latest = this.store.latestSession(cardId), { test } = integrationEvidence(this.store, cardId);
    if (!latest || test?.state !== 'failed' || !test.current) return false;
    this.open.delete(cardId);
    const stage = this.line(cardId, { session: latest.id, tested: true, outcome: 'failed' }, ['test-review']);
    if (stage) this.begin(cardId, stage);
    return Boolean(stage);
  }

  /** What failed is being read or corrected, so the last test does not count yet. */
  repairs(cardId: string): boolean {
    const stage = this.live(cardId);
    return stage?.kind === 'rework' || (stage?.kind === 'test-review' && stage.outcome === 'failed');
  }

  /**
   * The queue leaves this card alone from now on. Returns the run that works on the points by itself, for the caller to stop.
   * A review only reads, so it simply begins again once the queue goes on with the card.
   */
  endWithQueue(cardId: string): string | null {
    const stage = this.open.get(cardId);
    if (!stage || stage.asked) return null;
    this.open.delete(cardId);
    if (stage.running) { this.tests.stop(cardId); if (looks(stage.kind)) this.reviews.stop(cardId); }
    return stage.run ?? null;
  }

  /** What follows by itself on this card. */
  next(cardId: string): Stage['kind'] | null {
    const stage = this.live(cardId), { db } = this.store;
    const begun = !stage ? null : looks(stage.kind) ? latestReview(db, cardId, lookAt[stage.kind]) : stage.kind === 'test' ? latestTest(db, cardId) : null;
    return !stage || begun?.state === 'running' ? null : stage.kind;
  }

  /** The test of the latest work of this card has failed. A later one by hand counts as well. */
  testFailed(cardId: string): boolean {
    const test = latestTest(this.store.db, cardId), ended = this.store.latestSession(cardId)?.endedAt;
    return test?.state === 'failed' && Boolean(ended && test.startedAt >= ended);
  }

  /** Reviews of both kinds that started by themselves. A second look belongs to the first one. */
  usedUp(projectId: string): boolean {
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    const made = this.store.db.prepare("SELECT count(*) FROM design_reviews WHERE project_id = ? AND origin = 'auto' AND follows IS NULL AND started_at >= ?").pluck().get(projectId, midnight.toISOString()) as number;
    const reading = [...this.open].filter(([cardId, { kind, running, follows }]) => looks(kind) && running && !follows
      && this.store.card(cardId).projectId === projectId && latestReview(this.store.db, cardId, lookAt[kind])?.state !== 'running').length;
    return made + reading >= designCheckSettings(this.store, projectId).settings.perDay;
  }

  /** The latest reviews whose points still fit the card, as long as an agent can work on them. */
  correctable(cardId: string, latest = (['test', 'design'] as const).map(kind => latestReview(this.store.db, cardId, kind))): DesignReview[] {
    const { db } = this.store, last = this.store.latestSession(cardId)?.id;
    if (!this.takesPoints(cardId)) return [];
    return latest.flatMap(review => {
      if (review?.answer?.verdict !== 'improve' || review.current === false) return [];
      const { reviewed, corrected } = db.prepare('SELECT session_id reviewed, rework_session corrected FROM design_reviews WHERE id = ?').get(review.id) as { reviewed: string | null; corrected: string | null };
      return last === (review.rework === 'failed' ? corrected : reviewed) ? [review] : [];
    });
  }

  /** An agent can still work on this card, and nothing else is about to happen to it. */
  takesPoints(cardId: string): boolean {
    const card = this.store.card(cardId);
    return !this.live(cardId) && !card.archivedAt && phaseRules(this.store, card.columnId).access !== 'read-only'
      && !this.store.db.prepare("SELECT 1 FROM integration_items WHERE card_id = ? AND state IN ('integrating', 'integrated')").get(cardId) && this.builder(cardId) !== null;
  }

  /** The manager found points that are missing. They go the way of a review, with the test and a second look at the design after it. */
  complete(cardId: string, missing: ReworkPoints[]): Session {
    // Taking over by itself relies on the independent review of the code. Corrections after it would not be covered.
    if (!this.takesPoints(cardId) || (this.queueRoute(cardId) && this.store.projectQueue(this.store.card(cardId).projectId).autoIntegrateUnreviewed)) throw new Error(POINTS_GONE);
    const stage: Stage = { kind: 'rework', session: this.store.latestSession(cardId)!.id, running: true, missing };
    this.open.set(cardId, stage);
    return this.correct(cardId, stage);
  }

  /** A person hands all open points over. What follows then happens by itself. */
  rework(cardId: string): void {
    const points = this.correctable(cardId);
    if (!points.length) throw new Error(POINTS_GONE);
    const stage: Stage = { kind: 'rework', session: this.store.latestSession(cardId)!.id, running: true, points, asked: true };
    this.open.set(cardId, stage);
    this.correct(cardId, stage);
  }

  /** What is still due on this card and still wanted. */
  private live(cardId: string): Stage | null {
    const stage = this.open.get(cardId);
    if (!stage || stage.running) return stage ?? null;
    const goesOn = !this.queueRoute(cardId) || this.store.projectQueue(this.store.card(cardId).projectId).state === 'running';
    if (goesOn && this.allowed(cardId, stage)) return stage;
    this.open.delete(cardId);
    // Only this step was switched off while it waited. What comes after it does not depend on that.
    return !goesOn || stage.kind === 'rework' || stage.outcome === 'failed' ? null : this.line(cardId, stage, [...inOrder.slice(inOrder.indexOf(stage.kind) + 1), 'rework']);
  }

  /** The first step that is wanted waits for its place. */
  private line(cardId: string, { session, outcome, points, follows, tested, mixed }: Waiting, kinds = inOrder): Stage | null {
    // The final step may close its round between ending() and ended(). A review
    // or a correction of that step would spend an extra, unauthorised start.
    if (workflowRoundAttempt(this.store.db, session)) return null;
    const next = kinds.map((kind): Stage => ({ kind, session, running: false, outcome, points, follows, tested, mixed })).find(stage => this.allowed(cardId, stage));
    if (!next) return null;
    this.open.set(cardId, next);
    return next;
  }

  /** The first step that is wanted begins as soon as a place is free. Without any, nothing more follows this work by itself. */
  private goOn(cardId: string, stage: Waiting, kinds: Stage['kind'][]): void {
    const next = this.line(cardId, stage, kinds);
    if (!next || next.kind === 'rework') this.decided.set(cardId, stage.session);
    if (next && this.live(cardId)) this.begin(cardId, next);
  }

  private queueRoute(cardId: string): Workflow | undefined {
    return queueWorkflowIds(this.store.projectQueue(this.store.card(cardId).projectId)).map(id => this.store.workflow(id)).find(flow => flow.cardIds.includes(cardId));
  }

  private expect(cardId: string): Stage | null {
    const latest = this.store.latestSession(cardId);
    if (latest?.state !== 'exited' || latest.exitCode !== 0 || this.decided.get(cardId) === latest.id) return null;
    return this.line(cardId, { session: latest.id });
  }

  /** Everything that needs no look into Git. */
  private allowed(cardId: string, stage: Stage): boolean {
    const card = this.store.card(cardId), { db } = this.store, { kind, outcome, follows } = stage;
    if (card.archivedAt || projectPauseRequested(this.store, card.projectId) || openWorkflowRound(db, card.projectId)) return false;
    const { mode, reviewer, testReviewer, settings, tests } = designCheckSettings(this.store, card.projectId), queue = this.store.projectQueue(card.projectId);
    // The queue may test its cards itself. Twice would say the same.
    const queueTests = Boolean(queue.autoTest && this.queueRoute(cardId));
    if (kind === 'test') return tests.state === 'on' && !queueTests;
    // One round for each finished work, whoever found something. Taking over by itself relies on the independent review of
    // the code. Corrections after it would not be covered.
    if (kind === 'rework') return settings.rework === 'once' && !queue.autoIntegrateUnreviewed && !this.corrected(cardId) && this.wantedPoints(cardId, stage).length > 0;
    if (kind === 'test-review') {
      if (settings.testReview === 'off' || !testReviewer || this.corrected(cardId) || this.usedUp(card.projectId)) return false;
      if (outcome === 'failed') return true;
      // The queue only gets here once its test has passed.
      return (this.testerAssigned(cardId) || (settings.testReview === 'any' && (outcome === 'passed' || queueTests)))
        && !db.prepare("SELECT 1 FROM design_reviews WHERE card_id = ? AND kind = 'test' AND state = 'done' AND json_extract(test_json, '$.cause') <> 'failed'").get(cardId);
    }
    const { declined, assigned, labelled } = cardDesignCase(this.store, card);
    if (mode === 'off' || declined || !reviewer) return false;
    if (follows) {
      const prior = latestReview(db, cardId, 'design');
      return prior?.id === follows.id && prior.current !== false;
    }
    return (mode !== 'suggest' || assigned || labelled) && !this.usedUp(card.projectId)
      && (mode === 'any' || !db.prepare("SELECT 1 FROM design_reviews WHERE card_id = ? AND kind = 'design' AND state = 'done'").get(cardId));
  }

  /** The latest work already is a correction. */
  private corrected(cardId: string): boolean { return correctionsAfterReview(this.store.db, cardId) !== null; }

  private testerAssigned(cardId: string): boolean {
    return Boolean(this.store.db.prepare('SELECT 1 FROM board_reviews WHERE card_id = ? AND role = ?').get(cardId, reviewRoles.test));
  }

  /** Somebody may have switched one of the reviews off since. */
  private wantedPoints(cardId: string, { points = [] }: Stage): DesignReview[] {
    const card = this.store.card(cardId), { mode, settings } = designCheckSettings(this.store, card.projectId), { declined } = cardDesignCase(this.store, card);
    const design = points.some(p => p.kind === 'design') ? latestReview(this.store.db, cardId, 'design') : null;
    return points.filter(({ kind, id }) => kind === 'test' ? settings.testReview !== 'off' :
      mode !== 'off' && !declined && design?.id === id && design.current !== false);
  }

  /** Whether corrections of a card would go on if Roblox Studio were free. */
  waitsForStudio(): boolean {
    return [...this.open].some(([cardId, stage]) => !stage.running && this.studioTaken(cardId, stage));
  }

  /** Only corrections work in Roblox Studio. */
  private studioTaken(cardId: string, stage: Stage): boolean {
    const session = stage.kind === 'rework' ? this.builder(cardId)?.session : null;
    return Boolean(session) && usesStudio(this.store, cardId, this.store.agent(session!.agentId)) && studioWait(this.store.db, session!.projectId) !== null;
  }

  private begin(cardId: string, stage: Stage): void {
    const { projectId } = this.store.card(cardId);
    if (!placeFree(this.store, projectId) || this.studioTaken(cardId, stage)) return;
    stage.running = true;
    if (stage.kind === 'rework') {
      // The points stay on the card with their button. Nobody is waiting for an error message here.
      try { this.correct(cardId, stage); } catch { /* Shown as points that were not handed over. */ }
      return;
    }
    const { reviewer, testReviewer, settings, tests } = designCheckSettings(this.store, projectId);
    const drop = () => { if (this.open.get(cardId) === stage) this.open.delete(cardId); };
    // An older test or review of this card is just ending. The place it frees brings this one back.
    const waits = (own: boolean) => { if (!own) stage.running = false; };
    if (stage.kind === 'test') void this.tests.start({ projectId, cardId, fingerprint: tests.command!.fingerprint, wanted: work => this.open.get(cardId) === stage && changesCode(work.files),
      stillApproved: () => this.open.get(cardId) === stage && this.allowed(cardId, stage),
      ended: test => this.tested(cardId, stage, test) }).then(waits, drop);
    else if (stage.kind === 'test-review') void this.reviews.start({ projectId, cardId, kind: 'test', reviewer: testReviewer!, rules: settings.rules,
      wanted: (work, facts) => this.testsWanted(cardId, stage, work, facts), ended: id => this.testsRead(cardId, stage, id) }).then(waits, drop);
    else void this.reviews.start({ projectId, cardId, reviewer: reviewer!, rules: settings.rules, pages: settings.pages, ...(stage.follows && { follows: stage.follows }),
      wanted: (work, { surface }) => this.wanted(cardId, stage, work, surface), ended: id => this.reviewed(cardId, stage, id) }).then(waits, drop);
  }

  private tested(cardId: string, stage: Stage, test: CardTest | null): void {
    if (this.open.get(cardId) !== stage) return;
    this.open.delete(cardId);
    const outcome = test?.state === 'failed' || test?.state === 'passed' ? test.state : undefined;
    // Whoever looks at the design should not judge work that does not hold. A test that could not run says nothing about that.
    this.goOn(cardId, { ...stage, outcome }, test?.problem === 'stopped' ? [] : outcome === 'failed' ? ['test-review'] : ['test-review', 'review']);
  }

  private testsWanted(cardId: string, stage: Stage, work: FinishedWork, { test, lines }: ReviewFacts): 'review' | null {
    if (this.open.get(cardId) !== stage) return null;
    stage.mixed = work.mixed;
    return test?.state === 'failed' || this.testerAssigned(cardId) || (lines !== null && !work.mixed) ? 'review' : null;
  }

  /** Points about missing tests wait for the design review, so that one run corrects both. */
  private testsRead(cardId: string, stage: Stage, id: string | null): void {
    if (this.open.get(cardId) !== stage) return;
    this.open.delete(cardId);
    const { stopped, points } = this.found(cardId, stage, id);
    this.goOn(cardId, { ...stage, points }, stopped ? [] : stage.outcome === 'failed' ? ['rework'] : ['review', 'rework']);
  }

  private wanted(cardId: string, stage: Stage, work: FinishedWork, surface: string | null): 'review' | 'pages' | null {
    if (this.open.get(cardId) !== stage) return null;
    const last = this.store.db.prepare("SELECT surface FROM design_reviews WHERE card_id = ? AND kind = 'design' AND state = 'done' ORDER BY started_at DESC, rowid DESC LIMIT 1").pluck().get(cardId) as string | null | undefined;
    if (surface !== null && surface === last && latestReview(this.store.db, cardId, 'design', surface)?.current === true) return null;
    stage.mixed = work.mixed;
    // A previous review is not evidence that the new changes belong to that run.
    if (stage.follows) return work.mixed ? null : 'review';
    const { action, reason } = designDecisionFor(this.store, this.store.card(cardId), work).decision;
    // Small work gets pictures for the person, but no agent.
    if (action === 'image') return 'pages';
    return action === 'review' && (!work.mixed || reason === 'assigned' || reason === 'label') ? 'review' : null;
  }

  private reviewed(cardId: string, stage: Stage, id: string | null): void {
    if (this.open.get(cardId) !== stage) return;
    this.open.delete(cardId);
    const { stopped, points } = this.found(cardId, stage, id);
    this.goOn(cardId, { ...stage, points }, stopped ? [] : ['rework']);
  }

  /** The points so far and those of the review that has just ended. Work of others in the same folder is never corrected by itself. */
  private found(cardId: string, { kind, points = [], mixed }: Stage, id: string | null): { stopped: boolean; points: DesignReview[] } {
    const review = id && looks(kind) ? latestReview(this.store.db, cardId, lookAt[kind]) : null;
    if (review?.id !== id) return { stopped: false, points };
    return { stopped: review?.problem === 'stopped', points: mixed ? [] : [...points, ...this.correctable(cardId, [review])] };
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

  private correct(cardId: string, stage: Stage): Session {
    try {
      const { session, step } = this.builder(cardId)!, reviews = stage.asked ? stage.points! : this.wantedPoints(cardId, stage);
      const rework = stage.missing ?? reviews.map(({ answer, test }): ReworkPoints => ({ about: test?.cause ?? 'design', command: test?.script ? `npm run ${test.script}` : null, reason: answer!.reason, points: answer!.points }));
      const run = this.launch({ cardId, agentId: session.agentId, mode: 'one-shot', useWorktree: session.worktreePath !== null,
        ...(step && step.agentId === session.agentId && { overrides: { model: step.model ?? null, effort: step.effort ?? null } }), rework });
      stage.run = run.id;
      stage.points = reviews;
      for (const { id } of reviews) this.store.db.prepare('UPDATE design_reviews SET rework_session = ? WHERE id = ?').run(run.id, id);
      return run;
    } catch (error) {
      if (this.open.get(cardId) === stage) this.open.delete(cardId);
      throw error;
    }
  }
}
