import { basisWorkflowBlocker } from './worktree-basis-receipts';
import { answersWait } from './agent-questions';
import { sessionProcess } from './session-processes';
import type { AgentPreset, Card, ProjectQueue, QueueState, Session, Workflow } from '../shared/types';
import { queueAtLimit, queueGoesOnAfterLimit, queueLimitPause, type LimitWait } from '../shared/usage-limit';
import type { IntegrationTestEvidence } from '../shared/integration-evidence';
import { advanceStarts, startAsked } from './start-waits';
import { StudioStore } from './store';
import { WorkflowEngine } from './workflows';
import { detectQueueFailureLoop } from './loop-guard';
import { AgentSpawnError, type SessionRunner } from './cli';
import { claimedForDeadlineStop, currentDeadlineStop, deadlineStopTarget, newDeadlineStop, type QueueDeadlineStop } from './queue-deadline-stop';
import { assertNoWorkflowRound } from './workflow-round-ledger';
import { assertProjectCanStart, projectPauseRequested } from './project-pause';
import { teamCoordinationBlocker } from './team-coordination';
import { cardRunGate } from './parallel-runs';
import type { DesignAutomation } from './design-automation';
import { correctionsAfterReview } from './design-reviews';
import { heldStarts, leaveSlotLine, passSlotTurn, SLOT_WAIT_TEXT, slotLine, waitForSlot } from './device-runs';
import { enqueueIntegration, prepareIntegration } from './integration-queue';
import { integrationEvidence, runIntegrationTest } from './integration-evidence';
import { IDLE_QUEUE_RESTART_PAUSE_REASON, IDLE_RECONNECT_PAUSE_REASON, queueDeadlineMatchesActiveStart } from './queue-activations';
import { queueAutoQaCurrent, queueAutoQaSuperseded } from './queue-auto-qa';
import { limitedWorkflows } from './usage-limit-route';
import { askAboutLimitWait, limitWaits } from './usage-limit-wait';
import { branchHeads, queueCanWaitForAutomaticIntegration, WAITING_GIT_INTEGRATION } from './queue-git-dependencies';
import { agentForStep } from './card-agent-choice';
import { gitAnswers, SlowGit, withBranchLook } from './git-defaults';
import { studioWait, usesStudio } from './roblox-studio';
import { saveCardWork } from './card-work-commit';
import { goesOnWithQueue, keepsQueuePlace, needsPerson, queueTakesSeveral } from './queue-outlook';
import { PROJECT_FOLDER_BUSY, PROJECT_FOLDER_NEXT, queueWorkflowIds, triesAgain, type QueueRetry, WAITING_FOR_APPROVAL, WAITING_FOR_CARDS, WAITING_FOR_GIT, WAITING_FOR_LIMIT } from '../shared/queue-cards';
import { queueGivesOwnFolder, queueWidth, usesProjectFolder, wantsProjectFolder } from './queue-width';

const RETRY_DELAYS_MS = [5_000, 20_000] as const;
/** How long the queue leaves Git alone when it answers beside the app, but is too slow again right after. */
const GIT_PAUSES_MS = [30_000, 60_000, 120_000, 240_000] as const;
/** A card counts as failed when Git was too slow for so many starts in a row. */
const SLOW_STARTS = 6;
/** When it compares the code of waiting cards again that Git could not compare. In a very large project that always takes long. */
const LOOK_PAUSES_MS = [300_000, 900_000, 3_600_000] as const;
/** So many cards in a row point to a common cause. */
const FAILED_IN_A_ROW = 3;

/** Automatic receipts belong to this start; manual receipts may follow its preceding pause. */
export function queueTestMatchesActiveStart(store: StudioStore, projectId: string,
  receipt: Pick<IntegrationTestEvidence, 'queueActivationId' | 'startedAt'>): boolean {
  const active = store.db.prepare(`SELECT id, started_at FROM queue_activations
    WHERE project_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1`).get(projectId) as { id: string; started_at: string } | undefined;
  if (!active) return false;
  if (receipt.queueActivationId) return receipt.queueActivationId === active.id;
  const previous = store.db.prepare(`SELECT ended_at FROM queue_activations
    WHERE project_id = ? AND id != ? AND ended_at IS NOT NULL ORDER BY rowid DESC LIMIT 1`)
    .get(projectId, active.id) as { ended_at: string } | undefined;
  const boundary = previous?.ended_at ?? active.started_at;
  return Number.isFinite(Date.parse(receipt.startedAt)) && Date.parse(receipt.startedAt) > Date.parse(boundary);
}

/** One opt-in, bounded npm check for the exact prepared source; no merge or push follows. */
export async function testCompletedQueueCard(store: StudioStore, projectId: string, workflowId: string, cardId: string): Promise<void> {
  if (store.projectQueue(projectId).state !== 'running') return;
  const policy = store.db.prepare('SELECT auto_test_script_hash AS hash FROM project_queues WHERE project_id = ?')
    .get(projectId) as { hash: string | null } | undefined;
  if (!policy?.hash) throw new Error('Der freigegebene npm-Skriptstand fehlt. Automatische Tests neu aktivieren.');
  const existing = store.db.prepare('SELECT state, source_kind AS source, created_at AS at FROM integration_items WHERE card_id = ?')
    .get(cardId) as { state: string; source: string; at: string } | undefined;
  // The card was put back into To Do since, and this is new work.
  const earlier = existing !== undefined && (existing.source !== 'member-transfer' || existing.state === 'integrated') && existing.at < store.workflow(workflowId).createdAt;
  // Corrections after a review belong to the same card, so its prepared state is renewed.
  const joins = !existing || (earlier && existing.state === 'integrated');
  if (!joins && !earlier && correctionsAfterReview(store.db, cardId) !== 'done') throw new Error('Für diese Karte existiert bereits ein Integrationsstand. Ihn zuerst manuell prüfen.');
  if (existing?.source !== 'member-transfer' || earlier) saveCardWork(store, { cardId });
  if (joins) enqueueIntegration(store, cardId);
  const prepared = prepareIntegration(store, cardId);
  if (prepared.state !== 'ready') throw new Error(prepared.reason ?? 'Git-Stand ist für den Test nicht bereit.');
  if (store.projectQueue(projectId).state !== 'running' || !queueWorkflowIds(store.projectQueue(projectId)).includes(workflowId)) return;
  const activation = store.db.prepare(`SELECT id FROM queue_activations
    WHERE project_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1`).get(projectId) as { id: string } | undefined;
  if (!activation) throw new Error('The active queue start has no saved provenance.');
  const test = await runIntegrationTest(store, cardId, undefined, policy.hash, activation.id);
  if (test.state === 'failed') throw new Error(`„npm run ${test.scriptName}“ ist fehlgeschlagen. Was er geschrieben hat, steht an der Karte.`);
  if (test.state !== 'passed' || !test.current)
    throw new Error(`Das Ergebnis von „npm run ${test.scriptName}“ gilt nicht. Während der Test lief, haben sich Dateien, die Karte oder das Projekt geändert.`);
}
const CONNECTION_PAUSE_PREFIX = 'Gerät meldete offline.';

function pauseMessage(workflow: Workflow): string {
  if (workflow.pauseReason === 'approval') return 'Workflow wartet auf eine ausdrückliche Schrittfreigabe.';
  if (workflow.pauseReason === 'manual') return workflow.startError?.message ?? 'Workflow wartet auf Bestätigung eines manuellen Schritts.';
  if (workflow.pauseReason === 'review' && workflow.question) return 'Der Agent wartet auf deine Antwort.';
  if (workflow.pauseReason === 'review') return workflow.startError?.message ?? (workflow.refused ? 'Die unabhängige Prüfung hat diese Fassung nicht freigegeben.'
    : 'Agentenlauf prüfen; ein erneuter Start kann eine Aktion wiederholen.');
  if (workflow.pauseReason === 'wireframe') return 'Wireframe zur aktiven Karte im Designbereich speichern und aktuell freigeben. Danach Workflow und Queue bewusst fortsetzen.';
  if (workflow.pauseReason === 'user' && workflow.startError) return workflow.startError.message;
  return 'Aktiven Workflow prüfen und ausdrücklich fortsetzen.';
}

/** What a card says that the queue left behind. The queue itself goes on. */
function holdMessage(workflow: Workflow): string {
  if (workflow.pauseReason === 'wireframe') return 'Wireframe der Karte speichern und freigeben. Danach die Karte fortsetzen.';
  if (workflow.pauseReason === 'haltpoint') return 'Der Haltepunkt der Karte ist erreicht. Setze sie fort, wenn sie weiterlaufen soll.';
  if (workflow.pauseReason === 'user') return workflow.startError?.message ?? 'Die Karte ist angehalten. Setze sie fort, wenn sie weiterlaufen soll.';
  return pauseMessage(workflow);
}

const over = (time: string | null) => time !== null && Date.parse(time) <= Date.now();
/** Until the card that reached it may go on, no new card starts with the same provider. */
const stopsNewCards = (wait: LimitWait) => !over(wait.resumeAt ?? wait.resetsAt);
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
/** Its step did not begin because Git was too slow. Nothing is wrong with the card. */
const unanswered = (flow: Workflow) => flow.state === 'paused' && flow.pauseReason === 'user' && flow.startError?.message === SlowGit.text;

interface Pause { times: number; until: number }
const nextPause = (last: Pause | undefined, lengths: readonly number[]): Pause => {
  const times = (last?.times ?? 0) + 1;
  return { times, until: Date.now() + lengths[Math.min(times, lengths.length) - 1]! };
};

/** A finished card whose result cannot be accepted. `pause` stops a queue with one card, `hold` stays at the card. */
interface Refused { pause: string; hold: string; /** The claim ends with it. */ final?: true }

/**
 * Explicit project queue. It keeps as many cards running as the project allows, each in its own folder. A card that
 * needs a person is set aside with its reason. With one card at a time, any uncertain outcome leaves the queue paused.
 */
export class ProjectQueueEngine {
  private readonly pumping = new Set<string>();
  /** Tests and browser checks run one after another in each project. */
  private readonly checking = new Map<string, { workflowId: string; kind: 'test' | 'qa' }>();
  /** Finished cards whose automatic test has not started yet. */
  private readonly due = new Set<string>();
  private readonly failedInARow = new Map<string, number>();
  private disposed = false;
  /** Where the branches stood, and which usage limits held, when the waiting cards were last looked at. */
  private readonly seen = new Map<string, string>();
  private readonly looks = new Map<string, Pause>();
  /** Projects whose cards from before the last pause still have to go on. */
  private readonly unbegun = new Set<string>();
  private readonly asking = new Set<string>();
  private readonly gitPauses = new Map<string, Pause>();
  private readonly slowStarts = new Map<string, { workflowId: string; times: number }>();
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly deadlineTimers = new Map<string, ReturnType<typeof setTimeout>>();
  constructor(private readonly store: StudioStore, private readonly workflows: WorkflowEngine,
    private readonly deviceOnline: () => boolean = () => true,
    private readonly postCheck: typeof testCompletedQueueCard = testCompletedQueueCard,
    private readonly autoQaCheck: (store: StudioStore, projectId: string, workflowId: string, cardId: string) => Promise<void>
      = async () => { throw new Error('Automatic browser QA runner is unavailable.'); },
    private readonly deadlineRunner?: Pick<SessionRunner, 'hasLiveProcess' | 'stop'>,
    private readonly design?: DesignAutomation) {}

  dispose(): void {
    this.disposed = true;
    for (const timer of this.retryTimers.values()) clearTimeout(timer);
    this.retryTimers.clear();
    for (const projectId of this.deadlineTimers.keys()) this.clearDeadline(projectId);
  }

  cancelProjectRetry(projectId: string): void {
    this.clearLaunchRetry(projectId);
    if (this.store.projectQueue(projectId).state !== 'running') this.clearDeadline(projectId);
  }

  setState(input: { projectId: string; state: QueueState; templateWorkflowId?: string; runUntil?: string | null; requestStopAtDeadline?: true }): ProjectQueue {
    if (input.state === 'running') this.store.releaseReturnedQueueCards(input.projectId);
    const current = this.store.projectQueue(input.projectId);
    const templateWorkflowId = input.templateWorkflowId ?? current.templateWorkflowId;
    if (input.state === 'running') {
      assertNoWorkflowRound(this.store.db, input.projectId);
      const runUntil = input.runUntil === undefined ? current.runUntil ?? null : input.runUntil;
      if (current.autoResumeAfterRestart && runUntil === null)
        throw new Error('Für die Wiederaufnahme nach App-Neustart ist eine Queue-Endzeit nötig.');
      if (current.autoResumeIdle && runUntil === null)
        throw new Error('Für die automatische Wiederaufnahme nach Netzrückkehr ist eine Queue-Endzeit nötig.');
      if (current.autoIntegrateUnreviewed && runUntil === null)
        throw new Error('Für die unbeaufsichtigte Integration ist eine Queue-Endzeit nötig.');
      if (current.autoApproveRouteSteps && runUntil === null)
        throw new Error('Für die automatische Freigabe von Routenschritten ist eine Queue-Endzeit nötig.');
      if (runUntil !== null) {
        const remaining = typeof runUntil === 'string' ? Date.parse(runUntil) - Date.now() : NaN;
        if (!Number.isFinite(remaining) || remaining < 1_000 || remaining > 24 * 60 * 60 * 1_000) {
          throw new Error('Queue-Endzeit muss zwischen einer Sekunde und 24 Stunden in der Zukunft liegen.');
        }
      }
      assertProjectCanStart(this.store, input.projectId);
      if (!this.deviceOnline()) throw new Error('Gerät meldet offline. Warteschlange nach Netzprüfung bewusst fortsetzen.');
      if (!templateWorkflowId) throw new Error('Zuerst eine Workflow-Route als Vorlage wählen.');
      this.store.queueCandidates(input.projectId, 1); // Validate To Do before persisting a running queue.
      const template = this.store.workflow(templateWorkflowId);
      if (template.plan) throw new Error('Choose a standalone route for the queue.');
      if (template.projectId !== input.projectId) throw new Error('Workflow-Vorlage gehört zu einem anderen Projekt.');
      const together = queueTakesSeveral(this.store, input.projectId);
      if (current.activeWorkflowId && !together) {
        const active = this.store.workflow(current.activeWorkflowId);
        if (this.limited().has(active.id))
          throw new Error('Die aktive Karte wartet auf das Ende des Nutzungslimits. Setze zuerst diese Karte fort.');
        const canDefer = current.continueBlocked === true && needsPerson(active) && !this.store.activeSessionForProject(input.projectId);
        if (active.state !== 'done' && active.state !== 'running' && !canDefer) {
          throw new Error(`${pauseMessage(active)} Die Queue setzt diesen Schritt nicht selbst erneut in Gang.`);
        }
        if (active.state === 'done' && active.currentStep < active.steps.length) throw new Error('Aktiver Workflow wurde vorzeitig als erledigt markiert; bitte prüfen.');
      }
      const start = () => this.store.saveProjectQueue({ projectId: input.projectId, state: 'running', templateWorkflowId,
        activeWorkflowId: current.activeWorkflowId, pauseReason: null, runUntil });
      let grant: QueueDeadlineStop | undefined;
      if (input.requestStopAtDeadline !== undefined) {
        if (input.requestStopAtDeadline !== true || !input.runUntil || current.state === 'running' ||
          queueWorkflowIds(current).some(id => !together || goesOnWithQueue(this.store, this.store.workflow(id))) || !this.deadlineRunner || this.disposed)
          throw Error('A stop request requires a new time-limited local queue activation.');
        grant = this.store.db.transaction(() => {
          start();
          return newDeadlineStop(this.store, template, input.runUntil!);
        }).immediate();
      } else start();
      this.scheduleDeadline(input.projectId, grant);
      this.failedInARow.delete(input.projectId);
      this.gitPauses.delete(input.projectId);
      this.slowStarts.delete(input.projectId);
      this.unbegun.add(input.projectId);
      this.pump(input.projectId);
      return this.store.projectQueue(input.projectId);
    }
    if (input.state !== 'paused' && input.state !== 'off') throw new Error('Ungültiger Warteschlangen-Status.');
    this.clearLaunchRetry(input.projectId);
    this.clearDeadline(input.projectId);
    this.store.saveProjectQueue({ projectId: input.projectId, state: input.state, templateWorkflowId, activeWorkflowId: current.activeWorkflowId,
      pauseReason: input.state === 'paused' ? 'Vom Nutzer pausiert.' : null, runUntil: input.state === 'off' ? null : undefined });
    for (const id of queueWorkflowIds(current)) {
      const { state, cardIds } = this.store.workflow(id);
      if (state === 'running') this.workflows.setState({ id, state: 'paused' });
      const corrections = state === 'done' && cardIds[0] ? this.design?.endWithQueue(cardIds[0]) : null;
      if (corrections && this.deadlineRunner?.hasLiveProcess(corrections)) this.deadlineRunner.stop(corrections);
    }
    return this.store.projectQueue(input.projectId);
  }

  /** A person stops one card. The others go on, unless the queue takes only one card at a time. */
  pauseCard(workflowId: string): Workflow {
    const { projectId } = this.store.workflow(workflowId);
    const queue = this.store.projectQueue(projectId);
    const taken = queue.state === 'running' && queueWorkflowIds(queue).includes(workflowId);
    if (taken && !queueTakesSeveral(this.store, projectId)) this.setState({ projectId, state: 'paused' });
    else {
      if (this.store.queueLaunchRetry(projectId)?.workflowId === workflowId) this.clearLaunchRetry(projectId);
      this.workflows.setState({ id: workflowId, state: 'paused' });
      if (taken) this.store.holdQueuedCard({ projectId, workflowId, reason: 'Von dir angehalten. Setze die Karte fort, wenn sie weiterlaufen soll.', kind: 'route' });
      this.pump(projectId);
    }
    return this.store.workflow(workflowId);
  }

  /** A person starts the step again that failed or was interrupted. The queue looks after the card from then on, but does not begin to run for it. */
  retryCard({ projectId, workflowId, expected, correct }: QueueRetry): Workflow {
    const flow = this.store.workflow(workflowId);
    if (flow.projectId !== projectId || !triesAgain(flow) || this.limited().has(workflowId)
      || !this.store.db.prepare('SELECT 1 FROM queue_runs WHERE workflow_id = ?').get(workflowId)) throw new Error('Workflow changed. Review the current step before continuing.');
    if (this.store.queueLaunchRetry(projectId)?.workflowId === workflowId) this.clearLaunchRetry(projectId);
    this.store.followQueueRoute(workflowId);
    this.failedInARow.delete(projectId);
    try { this.workflows.setState({ id: workflowId, state: 'running', expected, ...(correct && { correct }) }); }
    finally {
      if (['running', 'done'].includes(this.store.workflow(workflowId).state)) this.store.takeBackQueueCards(projectId, [workflowId]);
    }
    this.pump(projectId);
    return this.store.workflow(workflowId);
  }

  private limited(): Set<string> {
    return new Set(this.store.db.prepare(limitedWorkflows).pluck().all() as string[]);
  }

  private agentRuns(flow: Workflow): boolean {
    return this.store.db.prepare(`SELECT 1 FROM workflow_progress p JOIN sessions s ON s.id = p.session_id
      WHERE p.workflow_id = ? AND s.state = 'running'`).get(flow.id) !== undefined;
  }

  /** Cards from before the pause go on where nothing would be repeated. An interrupted run waits for the person. False when the queue stopped. */
  private beginAgain(projectId: string): boolean {
    for (const id of queueWorkflowIds(this.store.projectQueue(projectId))) {
      const flow = this.store.workflow(id);
      if (flow.state === 'done') this.due.add(id);
      if (flow.state !== 'paused') continue;
      if (!goesOnWithQueue(this.store, flow)) { this.store.holdQueuedCard({ projectId, workflowId: id, reason: holdMessage(flow), kind: 'route' }); continue; }
      if (flow.pauseReason !== 'user') continue;
      // Only the next step was held back while the agent went on.
      if (this.agentRuns(flow)) { this.store.setWorkflowState(id, 'running'); continue; }
      try { this.begin(projectId, id); }
      catch (error) {
        if (error instanceof SlowGit) throw error;
        if (error instanceof AgentSpawnError) { this.scheduleLaunchRetry(projectId, id, error); if (this.store.projectQueue(projectId).state !== 'running') return false; }
        else this.store.holdQueuedCard({ projectId, workflowId: id, reason: errorText(error), kind: 'route' });
      }
    }
    return true;
  }

  /** Starts the next step of a card. The queue waits for a slow Git, but not forever. */
  private begin(projectId: string, workflowId: string): void {
    const last = this.slowStarts.get(projectId), times = (last?.workflowId === workflowId ? last.times : 0) + 1;
    this.slowStarts.delete(projectId);
    try { this.workflows.setState({ id: workflowId, state: 'running' }); }
    catch (error) {
      if (!(error instanceof SlowGit)) throw error;
      if (times < SLOW_STARTS) { this.slowStarts.set(projectId, { workflowId, times }); throw error; }
      throw new Error(error.message);
    }
  }

  onSessionFinished(session: Session): void {
    const { projectId } = session;
    const current = this.store.projectQueue(projectId);
    const linked = this.store.workflowForSession(session.id);
    if (current.state === 'running' && linked && queueWorkflowIds(current).includes(linked.id)) {
      if (this.store.workflow(linked.id).state === 'done') this.due.add(linked.id);
      const repeated = detectQueueFailureLoop(this.store, projectId);
      if (repeated?.sessionIds[0] === session.id) {
        this.pause(projectId, `Drei aufeinanderfolgende Queue-Agentenläufe scheiterten mit demselben Fehler (Exit-Code ${repeated.exitCode}). Letzter Fehler: ${repeated.excerpt}. Prüfe die drei Verläufe und setze die Warteschlange erst bewusst fort.`);
        return;
      }
    }
    this.pump(projectId);
  }

  /** The cards are neither failed nor blocked. What was agreed about the end of this queue still counts. */
  private pauseForLimit(projectId: string): void {
    const queue = this.store.projectQueue(projectId);
    const cards = new Set(queueWorkflowIds(queue).flatMap(id => this.store.workflow(id).cardIds));
    const waits = limitWaits(this.store.db).filter(wait => cards.has(wait.cardId));
    const planned = waits.filter(wait => wait.resumeAt);
    const first = Math.min(...planned.map(wait => Date.parse(wait.resumeAt!)));
    const reason = queue.requestStopAtDeadline
      ? 'Die Zusage, den Agenten zur Endzeit zu stoppen, endet mit dieser Pause. Starte die Warteschlange deshalb selbst neu.'
      : planned.length && queue.runUntil && Date.parse(queue.runUntil) <= first
        ? 'Die Endzeit der Warteschlange liegt vor dem Ende des Limits. Starte sie danach selbst neu.' : null;
    if (reason) for (const wait of planned) askAboutLimitWait(this.store.db, wait.sessionId, 'blocked', reason);
    const program = (planned[0] ?? waits[0])?.program ?? 'Codex';
    this.pause(projectId, reason ? queueAtLimit(program) + reason : queueLimitPause(program));
  }

  /** The cards of this queue go on after the usage limit. Any other pause stays the decision of the person. */
  continueAfterLimit(projectId: string): void {
    const queue = this.store.projectQueue(projectId);
    if (queue.state === 'running') { this.pump(projectId); return; }
    const flows = queueWorkflowIds(queue).map(id => this.store.workflow(id));
    const limited = this.limited();
    if (queue.state !== 'paused' || !queueGoesOnAfterLimit(queue.pauseReason) || !flows.some(flow => flow.state === 'running')
      || flows.some(flow => flow.state !== 'running' && !limited.has(flow.id))) return;
    try { this.setState({ projectId, state: 'running' }); }
    catch (error) { this.pause(projectId, `Die Karte arbeitet weiter, die Warteschlange nicht: ${errorText(error)}`); }
  }

  /** Some reasons to wait end without any event in this app. Meant for short intervals. */
  checkWaiting(): void {
    const projects = this.store.db.prepare("SELECT project_id FROM project_queues WHERE state = 'running'").pluck().all() as string[];
    for (const id of projects) {
      const queue = this.store.projectQueue(id), reason = queue.pauseReason;
      // The next step of a card begins without the queue, so the queue may not know yet.
      if (reason === WAITING_FOR_GIT || queueWorkflowIds(queue).some(flow => unanswered(this.store.workflow(flow)))) {
        this.note(id, WAITING_FOR_GIT);
        this.askGit(id);
        continue;
      }
      try { if (reason === WAITING_GIT_INTEGRATION || (reason === WAITING_FOR_LIMIT || reason === WAITING_FOR_CARDS) && this.newsForCards(id)) this.pump(id); }
      catch (error) {
        if (!(error instanceof SlowGit)) throw error;
        this.note(id, WAITING_FOR_GIT);
      }
    }
  }

  /** Looking at every waiting card asks Git many times. A commit or merge outside of this app shows in the branches. */
  private newsForCards(projectId: string): boolean {
    const seen = [branchHeads(this.store.project(projectId).path), ...limitWaits(this.store.db).filter(stopsNewCards).map(wait => wait.sessionId)].join();
    const look = this.looks.get(projectId), again = look !== undefined && look.until <= Date.now();
    if (this.seen.get(projectId) === seen && !again) return false;
    this.seen.set(projectId, seen);
    if (again) this.looks.set(projectId, nextPause(look, LOOK_PAUSES_MS));
    return true;
  }

  private waitsForGit(projectId: string): boolean {
    return this.store.db.prepare("SELECT 1 FROM project_queues WHERE project_id = ? AND state = 'running' AND pause_reason = ?").get(projectId, WAITING_FOR_GIT) !== undefined;
  }

  /** Asks beside the app. Every question it waits for itself holds everything up for ten seconds. */
  private askGit(projectId: string): void {
    if (this.asking.has(projectId) || (this.gitPauses.get(projectId)?.until ?? 0) > Date.now()) return;
    this.asking.add(projectId);
    void gitAnswers(this.store.project(projectId).path).then((answers) => {
      this.asking.delete(projectId);
      if (!answers || this.disposed || !this.store.db.open || !this.waitsForGit(projectId)) return;
      this.note(projectId, null);
      this.pump(projectId);
      if (this.waitsForGit(projectId)) this.gitPauses.set(projectId, nextPause(this.gitPauses.get(projectId), GIT_PAUSES_MS));
      else this.gitPauses.delete(projectId);
    });
  }

  onBoardChanged(projectId: string): void {
    if (!this.disposed) this.workflows.finishMovedOn(projectId);
    this.pump(projectId);
  }

  /** Call when a slot became free or a limit changed. Work goes on in the order in which it began to wait. */
  resumeWaiting(): void {
    if (this.disposed) return;
    advanceStarts(this.store);
    this.design?.advance();
    for (const key of [...slotLine(this.store.db).keys()]) {
      if (this.disposed) return;
      if (key.startsWith('queue:')) { this.pump(key.slice('queue:'.length)); continue; }
      const { projectId } = this.store.workflow(key);
      // The route already recorded why it could not start. The next one still gets its chance.
      try { this.workflows.resumeWaiting(key); } catch { /* Visible on the paused route. */ }
      this.pump(projectId);
    }
  }

  /** Pause future claims without killing a PTY whose external writes may already have happened. */
  pauseForConnectionLoss(projectId: string): void {
    if (this.store.projectQueue(projectId).state !== 'running') return;
    this.clearLaunchRetry(projectId);
    this.clearDeadline(projectId);
    const current = this.store.projectQueue(projectId);
    const idleAutoResume = current.autoResumeIdle === true && !current.activeWorkflowId && !this.store.activeSessionForProject(projectId);
    this.store.saveProjectQueue({ projectId, state: 'paused', templateWorkflowId: current.templateWorkflowId, activeWorkflowId: current.activeWorkflowId,
      pauseReason: idleAutoResume
        ? IDLE_RECONNECT_PAUSE_REASON
        : `${CONNECTION_PAUSE_PREFIX} Lauf und mögliche Änderungen prüfen; nach Rückkehr nur bewusst fortsetzen.` });
  }

  /** Only an idle, explicitly opted-in queue can continue after a device-online transition. */
  resumeIdleAfterReconnect(): void {
    if (!this.deviceOnline()) return;
    const rows = this.store.db.prepare(`SELECT project_id FROM project_queues
      WHERE state = 'paused' AND auto_resume_idle = 1 AND active_workflow_id IS NULL
        AND pause_reason = ?`).all(IDLE_RECONNECT_PAUSE_REASON) as Array<{ project_id: string }>;
    for (const { project_id: projectId } of rows) {
      const current = this.store.projectQueue(projectId);
      if (this.store.activeSessionForProject(projectId) || projectPauseRequested(this.store, projectId)) {
        this.store.saveProjectQueue({ projectId, state: 'paused', templateWorkflowId: current.templateWorkflowId,
          activeWorkflowId: null, pauseReason: 'Automatische Netzrückkehr durch laufende Projektarbeit oder sichere Pause gesperrt. Ergebnisse prüfen und Queue bewusst starten.' });
        continue;
      }
      const previous = this.store.db.prepare(`SELECT run_until AS runUntil, end_state AS endState, end_reason AS endReason
        FROM queue_activations WHERE project_id = ? ORDER BY rowid DESC LIMIT 1`)
        .get(projectId) as { runUntil: string | null; endState: string | null; endReason: string | null } | undefined;
      const deadline = current.runUntil ? Date.parse(current.runUntil) : NaN;
      if (!previous || previous.endState !== 'paused' || previous.endReason !== IDLE_RECONNECT_PAUSE_REASON
        || previous.runUntil !== current.runUntil || !Number.isFinite(deadline) || new Date(deadline).toISOString() !== current.runUntil
        || deadline - Date.now() < 1_000 || deadline - Date.now() > 24 * 60 * 60 * 1_000) {
        this.store.saveProjectQueue({ projectId, state: 'paused', templateWorkflowId: current.templateWorkflowId,
          activeWorkflowId: null, pauseReason: 'Freigegebene Queue-Endzeit für automatische Netzrückkehr fehlt, wurde geändert oder ist erreicht. Ergebnisse prüfen und bewusst neu starten.' });
        continue;
      }
      try {
        this.setState({ projectId, state: 'running' });
      } catch (error) {
        this.store.saveProjectQueue({ projectId, state: 'paused', templateWorkflowId: current.templateWorkflowId,
          activeWorkflowId: null, pauseReason: `Automatische Wiederaufnahme der ruhenden Queue fehlgeschlagen: ${error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240)}. Bitte prüfen und bewusst starten.` });
      }
    }
  }

  /** Resume only an opt-in idle queue whose pre-restart state proved no work was in flight. */
  resumeIdleAfterRestart(): void {
    const rows = this.store.db.prepare(`SELECT project_id FROM project_queues
      WHERE state = 'paused' AND auto_resume_after_restart = 1 AND active_workflow_id IS NULL
        AND pause_reason = ?`).all(IDLE_QUEUE_RESTART_PAUSE_REASON) as Array<{ project_id: string }>;
    if (!this.deviceOnline()) {
      for (const { project_id: projectId } of rows) {
        const current = this.store.projectQueue(projectId);
        this.store.saveProjectQueue({ projectId, state: 'paused', templateWorkflowId: current.templateWorkflowId,
          activeWorkflowId: null, pauseReason: 'App neu gestartet ohne Netz. Queue nach Netzprüfung bewusst fortsetzen.' });
      }
      return;
    }
    for (const { project_id: projectId } of rows) {
      const current = this.store.projectQueue(projectId);
      if (this.store.activeSessionForProject(projectId) || projectPauseRequested(this.store, projectId)) {
        this.store.saveProjectQueue({ projectId, state: 'paused', templateWorkflowId: current.templateWorkflowId,
          activeWorkflowId: null, pauseReason: 'Automatische Wiederaufnahme nach App-Neustart durch laufende Projektarbeit oder sichere Pause gesperrt. Prüfen und bewusst starten.' });
        continue;
      }
      const previous = this.store.db.prepare(`SELECT run_until AS runUntil, end_state AS endState, end_reason AS endReason
        FROM queue_activations WHERE project_id = ? ORDER BY rowid DESC LIMIT 1`)
        .get(projectId) as { runUntil: string | null; endState: string | null; endReason: string | null } | undefined;
      const deadline = current.runUntil ? Date.parse(current.runUntil) : NaN;
      if (!previous || previous.endState !== 'paused' || previous.endReason !== IDLE_QUEUE_RESTART_PAUSE_REASON
        || previous.runUntil !== current.runUntil || !Number.isFinite(deadline)
        || new Date(deadline).toISOString() !== current.runUntil
        || deadline - Date.now() > 24 * 60 * 60 * 1_000) {
        this.store.saveProjectQueue({ projectId, state: 'paused', templateWorkflowId: current.templateWorkflowId,
          activeWorkflowId: null, pauseReason: 'Freigegebene Queue-Endzeit für automatische Wiederaufnahme nach App-Neustart fehlt, wurde geändert oder ist ungültig. Ergebnisse prüfen und bewusst neu starten.' });
        continue;
      }
      if (deadline - Date.now() < 1_000) {
        this.store.saveProjectQueue({ projectId, state: 'paused', templateWorkflowId: current.templateWorkflowId,
          activeWorkflowId: null, pauseReason: 'Queue-Endzeit beim App-Neustart erreicht. Ergebnisse prüfen und bewusst neu starten.' });
        continue;
      }
      try { this.setState({ projectId, state: 'running' }); }
      catch (error) {
        this.store.saveProjectQueue({ projectId, state: 'paused', templateWorkflowId: current.templateWorkflowId,
          activeWorkflowId: null, pauseReason: `Automatische Wiederaufnahme nach App-Neustart fehlgeschlagen: ${error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240)}. Prüfen und bewusst starten.` });
      }
    }
  }

  private pause(projectId: string, message: string, completedWorkflowId?: string): void {
    const queue = this.store.projectQueue(projectId);
    if (completedWorkflowId && !queueWorkflowIds(queue).includes(completedWorkflowId)) return;
    this.clearLaunchRetry(projectId);
    this.clearDeadline(projectId);
    // A completed claim cannot be retried or skipped. Keep its history and require an explicit new start.
    this.store.saveProjectQueue({ projectId, state: 'paused', templateWorkflowId: queue.templateWorkflowId,
      activeWorkflowId: completedWorkflowId ? null : queue.activeWorkflowId,
      pauseReason: completedWorkflowId ? message + ' Ergebnis manuell prüfen und die Queue bewusst neu starten.' : message });
  }

  private clearLaunchRetry(projectId: string): void {
    const timer = this.retryTimers.get(projectId);
    if (timer) clearTimeout(timer);
    this.retryTimers.delete(projectId);
    this.store.clearQueueLaunchRetry(projectId);
  }

  private clearDeadline(projectId: string): void {
    this.store.queueDeadlineStops.delete(projectId);
    const timer = this.deadlineTimers.get(projectId);
    if (timer) clearTimeout(timer);
    this.deadlineTimers.delete(projectId);
  }

  private deadlineReached(projectId: string): boolean {
    const current = this.store.projectQueue(projectId);
    if (current.state !== 'running') return false;
    const until = current.runUntil ?? null;
    const deadline = until ? Date.parse(until) : null;
    const unattended = current.autoResumeIdle || current.autoResumeAfterRestart || current.autoApproveRouteSteps || current.autoIntegrateUnreviewed;
    const activeStart = this.store.db.prepare(`SELECT run_until AS runUntil FROM queue_activations
      WHERE project_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1`)
      .get(projectId) as { runUntil: string | null } | undefined;
    const requiresBoundDeadline = unattended || until !== null || activeStart?.runUntil != null;
    const unbound = requiresBoundDeadline && !queueDeadlineMatchesActiveStart(this.store.db, projectId, until);
    if (!unbound && (deadline === null || deadline > Date.now())) return false;
    const taken = queueWorkflowIds(current);
    const linked = this.store.db.prepare(`SELECT 1 FROM queue_runs q JOIN workflows w ON w.id=q.workflow_id
      WHERE q.project_id=? AND w.project_id=q.project_id AND q.workflow_id=?`);
    const known = taken.filter(id => linked.get(projectId, id));
    if (taken.length && !known.length) {
      this.pause(projectId, 'Zuordnung des Queue-Workflows fehlt. Kein Agentenstopp angefordert.', taken[0]);
      return true;
    }
    if (known.length < taken.length) this.store.saveActiveQueueWorkflows(projectId, known);
    const targets: string[] = [];
    for (const id of known) {
      const workflow = this.store.workflow(id);
      if (workflow.state === 'done' && workflow.cardIds[0] && current.requestStopAtDeadline && !unbound) {
        const corrections = this.design?.endWithQueue(workflow.cardIds[0]);
        if (corrections) targets.push(corrections);
      }
      if (workflow.state !== 'running') continue;
      if (current.requestStopAtDeadline && !unbound && deadline !== null && Number.isFinite(deadline)) {
        try { const target = deadlineStopTarget(this.store, projectId, workflow); if (target) targets.push(target); }
        catch { /* Missing provenance: pause scheduling only. */ }
      }
      // Block advancement before any request to the agent. Do not use the generic workflow stop.
      this.store.setWorkflowState(id, 'paused');
    }
    const reason = deadline === null ? 'Freigegebene Queue-Endzeit fehlt.'
      : !Number.isFinite(deadline) ? 'Gespeicherte Queue-Endzeit ist ungültig.'
        : unbound ? 'Queue-Endzeit stimmt nicht mit dem freigegebenen Start überein.'
          : `Queue-Endzeit ${new Date(deadline).toLocaleString('de-DE')} erreicht.`;
    let outcome = this.store.queueDeadlineStops.has(projectId)
      ? 'Kein eindeutig zugeordneter laufender Agent. Kein Stopp angefordert.'
      : known.length > 1 ? 'Bereits laufende Agenten dürfen ihren Schritt beenden.' : 'Ein bereits laufender Agent darf seinen Schritt beenden.';
    this.clearDeadline(projectId);
    const { deadlineRunner } = this;
    if (deadlineRunner && targets.length) {
      let asked = 0, unsure = 0;
      for (const id of targets) try {
        if (deadlineRunner.hasLiveProcess(id)) { deadlineRunner.stop(id); asked += 1; }
      } catch { unsure += 1; }
      if (unsure) outcome = unsure === 1 && targets.length === 1 ? 'Stopp des Queue-Agenten konnte nicht bestätigt werden. Sitzung prüfen.'
        : `Stopp konnte bei ${unsure} von ${targets.length} Queue-Agenten nicht bestätigt werden. Sitzungen prüfen.`;
      else if (asked) outcome = asked === 1 ? 'Stopp des Queue-Agenten angefordert. Das Prozessende ist noch nicht bestätigt.'
        : `Stopp von ${asked} Queue-Agenten angefordert. Das Prozessende ist noch nicht bestätigt.`;
    }
    this.pause(projectId, `${reason} ${outcome} Es starten keine weiteren Schritte oder Karten. Danach Ergebnis prüfen, Workflow und Queue ausdrücklich fortsetzen.`);
    return true;
  }

  private scheduleDeadline(projectId: string, grant?: QueueDeadlineStop): void {
    this.clearDeadline(projectId);
    const until = this.store.projectQueue(projectId).runUntil;
    if (!until) return;
    if (grant) this.store.queueDeadlineStops.set(projectId, grant);
    const timer = setTimeout(() => {
      if (this.deadlineTimers.get(projectId) !== timer || this.disposed) return;
      const current = this.store.projectQueue(projectId);
      // A backward adjustment of the wall clock can make the timer fire early.
      if (current.state === 'running' && current.runUntil === until && Date.parse(until) > Date.now()) {
        this.scheduleDeadline(projectId, currentDeadlineStop(this.store, projectId));
        return;
      }
      if (current.state === 'running') this.deadlineReached(projectId);
      if (this.deadlineTimers.get(projectId) === timer) this.clearDeadline(projectId);
    }, Math.max(0, Date.parse(until) - Date.now()));
    this.deadlineTimers.set(projectId, timer);
  }

  private scheduleLaunchRetry(projectId: string, workflowId: string, error: AgentSpawnError): void {
    const previous = this.store.queueLaunchRetry(projectId);
    const attemptCount = (previous?.workflowId === workflowId ? previous.attemptCount : 0) + 1;
    if (attemptCount > RETRY_DELAYS_MS.length) {
      this.pause(projectId, `CLI-Start vor Prozessbeginn dreimal fehlgeschlagen. Kein weiterer automatischer Versuch. Letzter Fehler: ${error.message.slice(0, 300)}`);
      return;
    }
    const delay = RETRY_DELAYS_MS[attemptCount - 1]!;
    const retryAt = new Date(Date.now() + delay).toISOString();
    this.store.saveQueueLaunchRetry({ projectId, workflowId, attemptCount, retryAt, lastError: error.message });
    this.note(projectId, `CLI-Start vor Prozessbeginn fehlgeschlagen (${attemptCount}/${RETRY_DELAYS_MS.length} automatische Wiederholungen). Nächster Versuch ${new Date(retryAt).toLocaleTimeString('de-DE')}. ${error.message.slice(0, 240)}`);
    const old = this.retryTimers.get(projectId);
    if (old) clearTimeout(old);
    this.retryTimers.set(projectId, setTimeout(() => { this.retryTimers.delete(projectId); this.pump(projectId); }, delay));
  }

  /** What a running queue waits for. */
  private note(projectId: string, text: string | null): void {
    const queue = this.store.projectQueue(projectId);
    if (queue.state !== 'running' || queue.pauseReason === text) return;
    this.store.saveProjectQueue({ projectId, state: 'running', templateWorkflowId: queue.templateWorkflowId, activeWorkflowId: queue.activeWorkflowId, pauseReason: text });
  }

  private pump(projectId: string): void {
    // The start of a person comes before the next card of the queue.
    if (!this.disposed) advanceStarts(this.store);
    if (this.disposed || this.pumping.has(projectId) || this.store.projectQueue(projectId).state !== 'running') return;
    this.pumping.add(projectId);
    let waiting = false;
    try {
      for (let pass = 0; pass < 50; pass += 1) {
        if (this.deadlineReached(projectId)) return;
        if (projectPauseRequested(this.store, projectId)) {
          this.pause(projectId, 'Projektweite sichere Pause angefordert. Queue nach Prüfung bewusst fortsetzen.');
          return;
        }
        if (!this.deviceOnline()) { this.pauseForConnectionLoss(projectId); return; }
        const queue = this.store.projectQueue(projectId);
        if (queue.state !== 'running' || !queue.templateWorkflowId) return;
        if (queue.pauseReason === WAITING_FOR_GIT) return;
        const width = queueWidth(this.store, projectId).cards;
        if (this.unbegun.has(projectId)) {
          if (queueTakesSeveral(this.store, projectId, width) && !this.beginAgain(projectId)) return;
          this.unbegun.delete(projectId);
        }
        if (!this.settle(projectId, width)) return;
        this.design?.advance();
        const next = this.claim(projectId, width);
        if (next === 'claimed') {
          // ConPTY connects on the event loop. Repeated synchronous Git checkouts on Windows can leave
          // the first terminals waiting for their pipes until Windows gives up on them.
          const launched = process.platform === 'win32' && width > 2 && this.store.activeSessionForProject(projectId);
          if (launched && sessionProcess(this.store.db, launched.id)) {
            setTimeout(() => { if (this.store.db.open) this.pump(projectId); }, 100).unref();
            return;
          }
          continue;
        }
        if (this.store.projectQueue(projectId).state !== 'running') return;
        waiting = next.inLine === true;
        const flows = queueWorkflowIds(this.store.projectQueue(projectId)), limited = this.limited();
        // Only waiting cards are left. They and the queue go on together, also after a restart of the app.
        if (!waiting && flows.length && flows.every(id => limited.has(id))) this.pauseForLimit(projectId);
        else if (!this.store.queueLaunchRetry(projectId)) this.note(projectId, next.waitsFor);
        return;
      }
      this.pause(projectId, 'Queue hat 50 sofortige Übergänge erreicht. Ergebnisse prüfen und bewusst fortsetzen.');
    } catch (error) {
      if (error instanceof SlowGit) this.note(projectId, WAITING_FOR_GIT);
      else this.pause(projectId, `Warteschlange angehalten: ${errorText(error)}`);
    } finally {
      this.pumping.delete(projectId);
      if (!waiting) leaveSlotLine(this.store.db, { projectId });
    }
  }

  /** Looks after the cards the queue has already taken. False when the queue stopped. */
  private settle(projectId: string, width: number): boolean {
    this.store.releaseReturnedQueueCards(projectId);
    for (const id of this.store.takeBackHeldQueueCards(projectId)) if (this.store.workflow(id).state === 'done') this.due.add(id);
    const together = queueTakesSeveral(this.store, projectId, width), limited = this.limited();
    for (const id of queueWorkflowIds(this.store.projectQueue(projectId))) {
      let flow = this.store.workflow(id);
      const retry = this.store.queueLaunchRetry(projectId), silent = unanswered(flow);
      // There is one repeated start for each project.
      if (silent && retry && retry.workflowId !== id) continue;
      if (silent || retry?.workflowId === id) {
        if (flow.state === 'paused' && retry && Date.parse(retry.retryAt) > Date.now()) continue;
        if (flow.state === 'paused') {
          if (!together && this.store.activeSessionForProject(projectId)) { this.pause(projectId, 'CLI-Startwiederholung abgebrochen: Im Projekt läuft bereits ein Agent. Ablauf prüfen.'); return false; }
          if (!this.launch(projectId, id, together)) return false;
          if (this.store.queueLaunchRetry(projectId) || !queueWorkflowIds(this.store.projectQueue(projectId)).includes(id)) continue;
          flow = this.store.workflow(id);
        } else this.clearLaunchRetry(projectId);
      }
      if (flow.state === 'running' || limited.has(id)) continue;
      if (flow.state === 'paused' || flow.state === 'draft') {
        if (together && (keepsQueuePlace(this.store, flow) || this.agentRuns(flow))) continue;
        // The person has already answered what the agent asked. That is the go-ahead for its step.
        if (!flow.startError && answersWait(this.store.db, id)) {
          if (!this.launch(projectId, id, together)) return false;
          continue;
        }
        if (!together && !(this.store.projectQueue(projectId).continueBlocked && needsPerson(flow) && !this.store.activeSessionForProject(projectId))) {
          this.pause(projectId, pauseMessage(flow));
          return false;
        }
        if (!this.setAside(projectId, flow, holdMessage(flow), 'route', flow.pauseReason === 'review')) return false;
        continue;
      }
      const result = this.check(projectId, flow);
      if (result === 'busy') continue;
      if (result === 'passed') {
        this.failedInARow.delete(projectId);
        this.store.saveActiveQueueWorkflows(projectId, queueWorkflowIds(this.store.projectQueue(projectId)).filter(item => item !== id));
      } else if (!this.refuse(projectId, flow, result, together)) return false;
    }
    return true;
  }

  /** False when the queue stopped. */
  private refuse(projectId: string, flow: Workflow, result: Refused, together: boolean): boolean {
    this.due.delete(flow.id);
    if (together) return this.setAside(projectId, flow, result.hold, 'check', true);
    this.pause(projectId, result.pause, result.final && flow.id);
    return false;
  }

  /** Goes on without this card. Several failures in a row stop the queue before every card fails the same way. */
  private setAside(projectId: string, flow: Workflow, reason: string, kind: 'route' | 'check', failed: boolean): boolean {
    this.store.holdQueuedCard({ projectId, workflowId: flow.id, reason, kind });
    if (flow.state === 'done' && flow.cardIds[0]) this.design?.endWithQueue(flow.cardIds[0]);
    // An agent that asks has not failed.
    if (!failed || this.store.workflow(flow.id).question) return true;
    const count = (this.failedInARow.get(projectId) ?? 0) + 1;
    this.failedInARow.set(projectId, count);
    if (count < FAILED_IN_A_ROW) return true;
    this.pause(projectId, `Drei Karten nacheinander sind gescheitert, zuletzt „${this.store.card(flow.cardIds[0]!).title}“. Es starten keine neuen Karten. Prüfe die Ursache, bevor du die Warteschlange fortsetzt.`);
    return false;
  }

  /** False when the queue stopped. A failed start is tried again or belongs to its card. Without an answer from Git everything waits. */
  private launch(projectId: string, workflowId: string, together: boolean): boolean {
    try {
      this.begin(projectId, workflowId);
      if (this.store.queueLaunchRetry(projectId)) this.clearLaunchRetry(projectId);
      return true;
    } catch (error) {
      if (error instanceof SlowGit) throw error;
      if (error instanceof AgentSpawnError) this.scheduleLaunchRetry(projectId, workflowId, error);
      else {
        const message = `Workflow-Start fehlgeschlagen: ${errorText(error)}`;
        if (this.store.queueLaunchRetry(projectId)) this.clearLaunchRetry(projectId);
        if (together) return this.setAside(projectId, this.store.workflow(workflowId), message, 'route', true);
        this.pause(projectId, message);
      }
      return this.store.projectQueue(projectId).state === 'running';
    }
  }

  /** Rechecks a finished card, also after its test or browser check, even if a newer direct session exists. */
  private check(projectId: string, active: Workflow): 'passed' | 'busy' | Refused {
    const same = (text: string, final?: true): Refused => ({ pause: text, hold: text, ...(final && { final }) });
    if (active.currentStep < active.steps.length) return same('Aktiver Workflow wurde vorzeitig als erledigt markiert; bitte prüfen.');
    const last = this.store.db.prepare(`SELECT card_id, session_id FROM workflow_progress WHERE workflow_id = ?
      AND state = 'complete' AND session_id IS NOT NULL ORDER BY step_index DESC LIMIT 1`).get(active.id) as
        { card_id: string; session_id: string } | undefined;
    const reason = basisWorkflowBlocker(this.store, active.id) ??
      (last && teamCoordinationBlocker(this.store, last.card_id, last.session_id));
    if (reason) return same(reason, true);
    const queue = this.store.projectQueue(projectId), cardId = active.cardIds[0];
    if (cardId && this.design) {
      if (this.design.repairs(cardId)) return 'busy';
      if (correctionsAfterReview(this.store.db, cardId) === 'failed') return same('Das Nachbessern nach der Prüfung ist gescheitert. Die Punkte stehen an der Karte.', true);
      if (this.design.needsNewTest(cardId)) this.due.add(active.id);
    }
    if (queue.autoTest && !(cardId && this.testPassed(projectId, cardId))) {
      if (this.checking.get(projectId)?.workflowId === active.id) return 'busy';
      if (cardId && this.due.has(active.id)) {
        if (!this.checking.has(projectId)) this.runCheck(projectId, active, 'test');
        return 'busy';
      }
      return { pause: 'Automatischer npm-Test für die abgeschlossene Karte fehlt, ist fehlgeschlagen oder passt nicht mehr zum freigegebenen Skript- und Git-Stand. Karte und Testbeleg prüfen; danach Test erneut ausführen oder die Einstellung bewusst ausschalten.',
        hold: 'Der automatische npm-Test fehlt, ist fehlgeschlagen oder passt nicht mehr zum freigegebenen Skript- und Git-Stand. Karte und Testbeleg prüfen.' };
    }
    if (queue.autoQa) {
      if (!queue.autoTest || !cardId) return same('Automatische Browser-QA braucht einen freigegebenen npm-Test und eine aktive Karte.');
      if (!queueAutoQaCurrent(this.store, projectId, active.id, cardId)) {
        if (queueAutoQaSuperseded(this.store, projectId, cardId)) return {
          pause: 'Ein neuerer Browser-QA-Bericht liegt nach dem automatischen Beleg vor. Bericht und Karte prüfen; Queue bewusst erneut freigeben.',
          hold: 'Ein neuerer Browser-QA-Bericht liegt nach dem automatischen Beleg vor. Bericht und Karte prüfen.' };
        if (!this.activation(projectId)) return same('Queue-Startbeleg für Browser-QA fehlt.');
        if (!this.checking.has(projectId)) this.runCheck(projectId, active, 'qa');
        return 'busy';
      }
    }
    this.due.delete(active.id);
    if (!cardId || !this.design) return 'passed';
    if (this.design.holds(cardId)) return 'busy';
    return this.design.testFailed(cardId) ? same('Der Test dieser Karte ist fehlgeschlagen. Was er geschrieben hat, steht an der Karte.', true) : 'passed';
  }

  private activation(projectId: string): string | undefined {
    return this.store.db.prepare(`SELECT id FROM queue_activations
      WHERE project_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1`).pluck().get(projectId) as string | undefined;
  }

  private testPassed(projectId: string, cardId: string): boolean {
    const hash = this.store.db.prepare('SELECT auto_test_script_hash FROM project_queues WHERE project_id = ?').pluck().get(projectId) as string | null | undefined;
    const { test } = integrationEvidence(this.store, cardId);
    return Boolean(hash && test?.state === 'passed' && test.current && test.scriptHash === hash && queueTestMatchesActiveStart(this.store, projectId, test));
  }

  private runCheck(projectId: string, flow: Workflow, kind: 'test' | 'qa'): void {
    const activation = this.activation(projectId);
    this.due.delete(flow.id);
    this.checking.set(projectId, { workflowId: flow.id, kind });
    void (kind === 'test' ? this.postCheck : this.autoQaCheck)(this.store, projectId, flow.id, flow.cardIds[0]!).then(() => null, (error: unknown) => error ?? new Error('Unbekannter Fehler')).then((error) => {
      this.checking.delete(projectId);
      if (this.disposed) return;
      const queue = this.store.projectQueue(projectId);
      if (error !== null && queue.state === 'running' && queueWorkflowIds(queue).includes(flow.id) && this.activation(projectId) === activation) {
        // In the note of a paused queue the reason ends with the full stop of that note.
        const detail = errorText(error).slice(0, 300), inside = detail.replace(/\.$/, '');
        // Somebody reads a failed test first, and what is wrong may still be corrected.
        if (kind === 'qa' || !this.design?.helps(flow.cardIds[0]!)) this.refuse(projectId, flow, kind === 'test'
          ? { pause: `Automatischer Kartentest angehalten: ${inside}. Test- und Git-Stand prüfen; Queue bewusst fortsetzen.`, hold: `Automatischer Kartentest nicht bestanden: ${detail}` }
          : { pause: `Automatische Browser-QA angehalten: ${inside}. Bericht und Vorschau prüfen; Queue bewusst fortsetzen.`, hold: `Automatische Browser-QA nicht bestanden: ${detail}` },
        queueTakesSeveral(this.store, projectId));
      }
      this.pump(projectId);
    });
  }

  /** Takes the next free card while a place is left. Otherwise says what the queue waits for. */
  private claim(projectId: string, width: number): 'claimed' | { waitsFor: string | null; inLine?: boolean } {
    const queue = this.store.projectQueue(projectId), { db } = this.store;
    const flows = queueWorkflowIds(queue).map(id => this.store.workflow(id));
    const sessions = this.store.runningSessionsForProject(projectId);
    if (this.store.queueLaunchRetry(projectId)) return { waitsFor: null };
    const limited = this.limited(), waits = limitWaits(db);
    const own = new Set(flows.flatMap(flow => flow.cardIds)), open = flows.filter(flow => flow.state !== 'done');
    // A card at its usage limit lends its place to others until its time has come. New cards never overtake it then.
    const busy = open.filter(flow => !limited.has(flow.id) || waits.some(wait => over(wait.resumeAt) && flow.cardIds.includes(wait.cardId)));
    const taken = busy.length + sessions.filter(session => !own.has(session.cardId)).length + heldStarts(db).filter(start => start.projectId === projectId).length;
    // With one card at a time, a test or browser check still counts, also one from before the last pause.
    if (taken >= width || width === 1 && (flows.length || this.checking.has(projectId))) {
      const checking = width === 1 && this.checking.get(projectId)?.kind === 'qa';
      return { waitsFor: checking ? 'Automatische Browser-QA prüft die lokale Karten-Vorschau.'
        : busy.length && !sessions.length && busy.every(flow => keepsQueuePlace(this.store, flow)) ? WAITING_FOR_APPROVAL : null };
    }
    if (width > 1 && (sessions.some(session => !session.worktreePath) || open.some(flow => usesProjectFolder(this.store, flow)))) return { waitsFor: PROJECT_FOLDER_BUSY };
    const template = this.store.workflow(queue.templateWorkflowId!);
    const stopped = new Set(waits.filter(stopsNewCards).map(wait => this.store.agent(this.store.session(wait.sessionId).agentId).kind));
    const studio = studioWait(db, projectId);
    // This only looks for the next card. Its start asks Git anew.
    const { next, limitReached, forStudio, waiting, unsure } = withBranchLook(() => {
      let next: Card | undefined, limitReached = false, forStudio: Card | undefined, unsure = false;
      const waiting: string[] = [];
      for (const { card, waits: held, missing } of this.store.queueLine(projectId)) {
        if (held) { waiting.push(card.id); unsure ||= missing?.some(item => item.reason === 'unknown') === true; continue; }
        if (startAsked(this.store, card.id)) continue;
        const agent = stopped.size || studio ? this.firstAgent(template, card.id) : null;
        if (agent && stopped.has(agent.preset.kind)) { limitReached = true; continue; }
        // Cards that do not need Studio go on in the meantime.
        if (studio && agent && usesStudio(this.store, card.id, agent.preset, agent.columnId)) { forStudio ??= card; continue; }
        next = card;
        break;
      }
      return { next, limitReached, forStudio, waiting, unsure };
    });
    if (!unsure) this.looks.delete(projectId);
    else if (!this.looks.has(projectId)) this.looks.set(projectId, nextPause(undefined, LOOK_PAUSES_MS));
    if (!next) {
      if (forStudio && waitForSlot(db, { projectId }, cardRunGate(this.store, forStudio.id, undefined, true))) return { waitsFor: studio, inLine: true };
      if (limitReached) return { waitsFor: WAITING_FOR_LIMIT };
      if (waiting.some(id => queueCanWaitForAutomaticIntegration(this.store, projectId, id))) return { waitsFor: WAITING_GIT_INTEGRATION };
      // Running but idle: newly created To-Do cards can be picked up.
      return { waitsFor: waiting.length ? WAITING_FOR_CARDS : null };
    }
    const inProject = wantsProjectFolder(this.store, next.id, template.steps);
    if (width > 1 && inProject && (open.length || sessions.length)) return { waitsFor: PROJECT_FOLDER_NEXT };
    const slot = template.steps[0]?.agentId ? waitForSlot(db, { projectId }, cardRunGate(this.store, next.id)) : null;
    if (slot) return { waitsFor: SLOT_WAIT_TEXT[slot], inLine: true };
    const flow = this.store.claimQueueCard(projectId, next.id, template.id, { together: width > 1, ownFolder: !inProject && queueGivesOwnFolder(this.store, projectId, template.id, width) });
    passSlotTurn(db, projectId, flow.id);
    const grant = currentDeadlineStop(this.store, projectId);
    if (grant) claimedForDeadlineStop(grant, flow);
    this.launch(projectId, flow.id, width > 1);
    return 'claimed';
  }

  /** The program that would work on this card first, and where. A choice that cannot start says so when it is its turn. */
  private firstAgent(template: Workflow, cardId: string): { preset: AgentPreset; columnId: string } | null {
    const index = template.steps.findIndex(step => step.agentId);
    try {
      const agentId = index < 0 ? null : agentForStep(this.store, template, index, cardId).agentId;
      return agentId ? { preset: this.store.agent(agentId), columnId: template.steps[index]!.columnId } : null;
    } catch { return null; }
  }
}
