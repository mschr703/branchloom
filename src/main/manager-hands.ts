import type { ReworkPoints } from '../shared/design-review';
import { MAX_NEW_CARDS_A_DAY, MAX_REWORKS_A_DAY, WATCH_ROUNDS, type WatchCard, type WatchLeft, type WatchLevel } from '../shared/manager-watch';
import { queueRetry, triesAgain, type QueueRetry } from '../shared/queue-cards';
import { isTodoColumn } from '../shared/queue-route';
import type { Session } from '../shared/types';
import { createCardCriterion } from './card-acceptance';
import { cardIsClear } from './card-questions';
import { latestTest } from './card-tests';
import { cardWorkspace } from './card-workspace';
import type { CardStart } from './cli';
import { placeFree } from './design-automation';
import { SlowGit } from './git-defaults';
import { actionOfRun, actionsSince, closeAction, correctionRounds, isHeldCard, openActions, releaseManagerCard, saveManagerCard, startedAgain, type NewAction, type SavedAction } from './manager-action-store';
import { assertProjectCanStart } from './project-pause';
import { localProject } from './worktree-basis';
import { managerCardAgent } from './manager-card-agent';
import { managerDecisionStale, managerRevisionBlocker } from './manager-run-decisions';
import type { CardDraft } from './manager-watch-look';
import type { Judged, WatchResult } from './manager-watch-store';
import { hasCommit, queueUsesOwnFolder, queueWidth } from './queue-width';
import { studioWait, usesStudio } from './roblox-studio';
import type { RunSign } from './open-commands';
import type { StudioStore } from './store';
import { oneShotRuns, stuckRuns } from './stuck-runs';
import { limitWait, programLimitedUntil } from './usage-limit-wait';

/** What the manager may use of the app. Nothing here deletes a card, takes a result over or uploads it. */
export interface ManagerAccess {
  /** An agent can still correct this card. */
  takesPoints: (cardId: string) => boolean;
  /** The same way as after a review. */
  complete: (cardId: string, missing: ReworkPoints[]) => Session;
  launch: (input: CardStart) => Session;
  /** Starts the failed step of a queue card again. */
  retry: (input: QueueRetry) => void;
  stop: (sessionId: string) => void;
  boardChanged: (projectId: string) => void;
  /** What the run itself last gave away. */
  sign?: (sessionId: string) => RunSign | null;
}
export const NO_CARD_AGENT = 'Choose an agent for this card or column';
/** Shown in words of the app. */
export const CHANGED = 'changed';
/** How long Git is left alone in a project where it did not answer. The app waits for every question. */
const GIT_REST = 5 * 60_000;

const midnight = (now: number) => { const day = new Date(now); day.setHours(0, 0, 0, 0); return day.toISOString(); };

/** Does what a look found necessary, within the limits of the level that a person chose. The model only names points and drafts. Everything here follows fixed rules. */
export class ManagerHands {
  private readonly rests = new Map<string, number>();

  constructor(private readonly store: StudioStore, private readonly access: ManagerAccess, private readonly now: () => number) {}

  /** What follows from a look. New cards are created here, everything with an agent waits for `act`. */
  plan(projectId: string, level: WatchLevel, judged: Omit<Judged, 'evidence'>[], hints: WatchResult['hints'], drafts: CardDraft[]): { actions: NewAction[]; kept: Record<string, WatchLeft> } {
    const actions: NewAction[] = [], kept: Record<string, WatchLeft> = {};
    if (level === 'report') return { actions, kept };
    const open = openActions(this.store.db, projectId), waits = (kind: NewAction['kind'], cardId: string) => open.some(action => action.kind === kind && action.cardId === cardId);
    for (const { card, mixed } of judged.filter(({ card }) => card.state === 'gaps')) {
      const why = this.keeps(card.cardId, level) ?? (mixed ? 'mixed' : null);
      if (why) kept[card.cardId] = why;
      else if (!waits('rework', card.cardId)) actions.push({ kind: 'rework', cardId: card.cardId, sessionId: this.store.latestSession(card.cardId)!.id, points: this.points(card) });
    }
    for (const { kind, cardId, key } of hints) {
      const session = kind === 'crash' && cardId && !waits('restart', cardId) ? this.failedRun(cardId) : null;
      if (session && key === 'crash:' + session.id) actions.push({ kind: 'restart', cardId: cardId!, sessionId: session.id, points: actionOfRun(this.store.db, session.id)?.points ?? null });
    }
    // Cards that a person took from a goal have no other card behind them and are not counted.
    const room = MAX_NEW_CARDS_A_DAY - (this.store.db.prepare('SELECT count(*) FROM manager_cards m JOIN cards c ON c.id = m.card_id WHERE c.project_id = ? AND m.created_at >= ? AND m.because_card_id IS NOT NULL').pluck().get(projectId, midnight(this.now())) as number);
    for (const draft of drafts.slice(0, Math.max(0, room))) {
      actions.push(this.create(projectId, level, draft));
      // The new card takes care of it.
      if (kept[draft.because] === 'taken') delete kept[draft.because];
    }
    return { actions, kept };
  }

  private keeps(cardId: string, level: WatchLevel): WatchLeft | null {
    if (this.store.db.prepare("SELECT 1 FROM integration_items WHERE card_id = ? AND state IN ('integrating', 'integrated')").get(cardId)) return 'taken';
    if (managerRevisionBlocker(this.store, cardId) || !this.access.takesPoints(cardId)) return 'agent';
    return correctionRounds(this.store.db, cardId) >= WATCH_ROUNDS[level] ? 'rounds' : null;
  }

  private points({ cardId, reason, points, testFailed }: WatchCard): ReworkPoints[] {
    const script = testFailed ? latestTest(this.store.db, cardId)?.script : undefined;
    return [{ about: 'manager', command: script ? `npm run ${script}` : null, reason,
      points: [...points.filter(point => point.state === 'open').map(({ text }) => ({ place: null, text })), ...(testFailed ? [{ place: null, text: script ? `"npm run ${script}" fails on this work.` : 'The test fails on this work.' }] : [])] }];
  }

  /** A run that may simply be started once more. Whoever stopped it, a usage limit or a workflow of its own decide otherwise. */
  private failedRun(cardId: string): Session | null {
    const { db } = this.store, session = this.store.latestSession(cardId);
    if (session?.state !== 'failed' || managerDecisionStale(this.store, session.id) || !db.prepare(`SELECT 1 WHERE ? IN (${oneShotRuns})`).get(session.id) || startedAgain(db, cardId) || limitWait(db, session.id) || !this.access.takesPoints(cardId)) return null;
    // The points of a review stand on the card with a button of their own.
    if (db.prepare('SELECT 1 FROM design_reviews WHERE rework_session = ?').get(session.id)) return null;
    const flow = this.store.workflowForSession(session.id);
    return !flow || this.queueRetry(session) ? session : null;
  }
  private queueRetry(session: Session): QueueRetry | null {
    const linked = this.store.workflowForSession(session.id), flow = linked && this.store.workflow(linked.id);
    return flow && triesAgain(flow) && this.store.db.prepare('SELECT 1 FROM queue_runs WHERE workflow_id = ?').get(flow.id) ? queueRetry(flow) : null;
  }

  private create(projectId: string, level: WatchLevel, { because, title, description, points }: CardDraft): NewAction {
    const { columns } = this.store.snapshot(projectId), column = columns.find(isTodoColumn) ?? columns.find(item => !item.autoStart) ?? columns[0]!;
    const { id: cardId } = this.store.createCard({ projectId, columnId: column.id, title, description });
    for (const text of points) createCardCriterion(this.store, { cardId, text });
    // The manager wrote it after a look at the work, so nobody has to ask about it again.
    cardIsClear(this.store, cardId);
    saveManagerCard(this.store.db, { cardId, because, at: new Date(this.now()).toISOString() });
    return { kind: 'card', cardId, state: level === 'auto' && this.mayStart(projectId, cardId) ? 'open' : 'done' };
  }

  /** Without an answer from Git the card stays open, and `act` asks again before it starts. */
  private mayStart(projectId: string, cardId: string): boolean {
    if (this.gitRests(projectId)) return true;
    try { return this.startsAlone(cardId); }
    catch (error) { if (!(error instanceof SlowGit)) throw error; this.restGit(projectId); return true; }
  }
  private gitRests(projectId: string): boolean { return (this.rests.get(projectId) ?? 0) > this.now(); }
  private restGit(projectId: string): void { this.rests.set(projectId, this.now() + GIT_REST); }

  /** Nothing that nobody has seen may end up in the project. Such a card needs a folder of its own, and a queue that takes results over unseen does not get it either. */
  private startsAlone(cardId: string): boolean {
    const { projectId } = this.store.card(cardId), queue = this.store.projectQueue(projectId);
    return !queue.autoIntegrateUnreviewed && this.ownFolder(cardId) && (queue.state !== 'running' || queueUsesOwnFolder(this.store, cardId, queue.templateWorkflowId));
  }
  private ownFolder(cardId: string): boolean { return cardWorkspace(this.store.db, cardId)?.folder !== 'project' && hasCommit(this.store.project(this.store.card(cardId).projectId).path); }

  /** Begins what is still open, as far as there is room. Returns whether anything changed. */
  act(projectId: string, allowed: () => boolean): boolean {
    let changed = false;
    if (this.gitRests(projectId)) return changed;
    for (const action of openActions(this.store.db, projectId)) {
      if (!allowed()) break;
      const at = new Date(this.now()).toISOString(), done = (outcome: Parameters<typeof closeAction>[3]) => { closeAction(this.store.db, action.id, at, outcome); changed = true; };
      if (this.outdated(action)) { done({ dropped: CHANGED }); continue; }
      if (action.kind === 'rework' && actionsSince(this.store.db, projectId, 'rework', midnight(this.now())) >= MAX_REWORKS_A_DAY) continue;
      try {
        const begun = this.begin(projectId, action, allowed);
        if (begun) done(begun);
      } catch (error) {
        if (error instanceof SlowGit) { this.restGit(projectId); break; }
        done({ dropped: error instanceof Error ? error.message : String(error) });
      }
    }
    return changed;
  }

  private outdated({ cardId, kind, sessionId }: SavedAction): boolean {
    const card = this.store.card(cardId), latest = this.store.latestSession(cardId);
    if (card.archivedAt || card.completedAt) return true;
    return kind === 'card' ? !isHeldCard(this.store.db, cardId)
      : latest?.id !== sessionId || !!managerRevisionBlocker(this.store, cardId) || !this.access.takesPoints(cardId);
  }

  /** Null: there is no room yet. */
  private begin(projectId: string, { cardId, kind, sessionId, points }: SavedAction, allowed: () => boolean): { run: string | null } | null {
    // The person decides after all.
    if (kind === 'card' && !this.startsAlone(cardId)) return { run: null };
    if (!allowed()) return null;
    if (kind === 'card' && this.queueTakes(cardId)) { this.start(cardId); return { run: null }; }
    const retry = kind === 'restart' && !points ? this.queueRetry(this.store.session(sessionId!)) : null, before = this.store.latestSession(cardId);
    const own = before ? before.worktreePath !== null : this.ownFolder(cardId);
    const agentId = before?.agentId ?? managerCardAgent(this.store, cardId);
    if (!this.room(projectId, own) || this.limited(agentId) || this.studioTaken(cardId, agentId) || !allowed()) return null;
    if (kind === 'card') return { run: this.start(cardId) };
    if (points) return { run: this.access.complete(cardId, points).id };
    if (retry) {
      this.access.retry(retry);
      const latest = this.store.latestSession(cardId);
      return { run: latest && latest.id !== sessionId ? latest.id : null };
    }
    return { run: this.access.launch({ cardId, agentId: before!.agentId, mode: 'one-shot', useWorktree: own }).id };
  }

  /** The same places as for every other agent. In the project folder only one works at a time. */
  private room(projectId: string, own: boolean): boolean {
    const busy = this.store.runningSessionsForProject(projectId).length > 0;
    return placeFree(this.store, projectId) && !(busy && (!own || this.store.projectQueue(projectId).state === 'running' && queueWidth(this.store, projectId).cards === 1));
  }
  private limited(agentId: string | null): boolean { return agentId !== null && programLimitedUntil(this.store.db, this.store.agent(agentId).kind, this.now()) !== null; }
  private studioTaken(cardId: string, agentId: string | null): boolean {
    return agentId !== null && usesStudio(this.store, cardId, this.store.agent(agentId)) && studioWait(this.store.db, this.store.card(cardId).projectId) !== null;
  }
  private queueTakes(cardId: string): boolean {
    const card = this.store.card(cardId);
    return this.store.projectQueue(card.projectId).state === 'running' && isTodoColumn(this.store.column(card.columnId));
  }

  /** Lets a new card go. A running queue takes it in its turn, otherwise its agent starts right away. Returns that run. */
  start(cardId: string): string | null {
    const { db } = this.store, card = this.store.card(cardId), at = new Date(this.now()).toISOString();
    if (!localProject(this.store, card.projectId) || card.archivedAt || card.completedAt || !isHeldCard(db, cardId)) throw new Error('Card not found');
    assertProjectCanStart(this.store, card.projectId);
    if (this.queueTakes(cardId)) {
      releaseManagerCard(db, cardId, at);
      this.access.boardChanged(card.projectId);
      return null;
    }
    const agentId = managerCardAgent(this.store, cardId);
    if (!agentId) throw new Error(NO_CARD_AGENT);
    const run = this.access.launch({ cardId, agentId, mode: 'one-shot', useWorktree: this.ownFolder(cardId) });
    releaseManagerCard(db, cardId, at);
    return run.id;
  }

  /** Ends runs that keep running into the same error, and says which. They are not started again. */
  stopStuck(projectId: string): NewAction[] {
    return stuckRuns(this.store.db, projectId).map(({ sessionId, cardId, error }) => {
      this.access.stop(sessionId);
      return { kind: 'stop', cardId, sessionId, text: error, state: 'done' };
    });
  }
}
