import { isQueueRoute } from '../shared/queue-route';
import { sessionProcess } from './session-processes';
import { basisSessionBlocker, basisWorkflowBlocker } from './worktree-basis-receipts';
import { phaseRules, stepNeedsApproval } from './phase-rules';
import { queueRetry, queueWorkflowIds, waitsForALook } from '../shared/queue-cards';
import { answersWait } from './agent-questions';
import type { Session, Workflow } from '../shared/types';
import { planInputBlocker, recordManualPlanResult } from './workflow-manual-review';
import { WorkflowCardClaim, reviewedWorkflows, staleCardReview } from './workflow-card-review';
import { assertWorkflowPlanProfile } from './workflow-plan';
import { WorkflowRounds } from './workflow-round';
import { checkLinkedWorkflowInputs, checkPlanCardInputs } from './workflow-plan-inputs';
import { localProject } from './worktree-basis';
import { assertNoWorkflowRound } from './workflow-round-ledger';
import { DONE_MARKER, SessionRunner } from './cli';
import { StudioStore } from './store';
import { wireframeStartBlockReason } from './card-wireframe-gate';
import { cardRunGate, pendingWorkflowTasks, runDependencyRows } from './parallel-runs';
import { assertProjectCanStart, projectPauseRequested } from './project-pause';
import { wasTaskRevisedDuringSession } from './task-revisions';
import { busyCards, teamCoordinationBlocker } from './team-coordination';
import { queueDeadlineMatchesActiveStart } from './queue-activations';
import { filesAround } from './review-context';
import { REVIEW_PASS_MARKER, heldBackFor, queueReviewDiff, recordQueueAgentReview, recordQueueReviewLaunch, recordReviewRefusal, reviewPoints, workToReview } from './queue-agent-review';
import { requireReviewableLaunch } from './board-reviews';
import { leaveSlotLine, waitForSlot } from './device-runs';
import { agentForStep, recordStepAgentReplacement } from './card-agent-choice';
import { checkStudioRepository, usesStudio } from './roblox-studio';
import { saveCardWork } from './card-work-commit';
import { cardWorkspace } from './card-workspace';
import { stepUsesOwnFolder } from '../shared/card-workspace';
import { checkLimitedProcesses, limitedWorkflowSession, noteBlockedContinuations, stepConversation } from './usage-limit-route';
import { closeLimitWait } from './usage-limit-wait';

/** A column route finishes every card before its final review. Adopting a
 * predecessor for the next card would remove the diff that review needs. */
function checkLinkedReview(store: StudioStore, flow: Workflow): void {
  if (flow.plan || flow.cardIds.length < 2 || !flow.steps.at(-1)?.qualityReview || !localProject(store, flow.projectId)) return;
  const cards = new Set(flow.cardIds);
  const links = runDependencyRows(store, flow.cardIds).filter(edge => !edge.hold_only && cards.has(edge.prerequisite_id));
  if (!links.length) return;
  const writers = flow.steps.filter(step => step.agentId && !step.qualityReview && phaseRules(store, step.columnId).access !== 'read-only');
  for (const edge of links) {
    const folder = cardWorkspace(store.db, edge.prerequisite_id)?.folder;
    if (!writers.some(step => stepUsesOwnFolder(step, flow.plan, folder))) continue;
    const next = store.card(edge.child_card_id).title;
    throw new Error(`Lege zwei getrennte Abläufe an. Prüfe zuerst „${edge.title}“ und übernimm das Ergebnis ins Projekt. Erst dann kann „${next}“ mit eigener Prüfung darauf aufbauen.`);
  }
}

/** Last-line gate: the marker in the initial instruction or an earlier echo is not completion. */
export function hasCompletionMarker(output: string): boolean {
  const clean = output
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    // PTYs may position the next visible line with CUP/HVP instead of LF.
    // Only an explicit row and column 1 supplies a line boundary here.
    .replace(/\x1b\[[1-9][0-9]*;1[Hf]/g, '\n')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '');
  return clean.trimEnd().split('\n').at(-1)?.trim() === DONE_MARKER;
}

/** A reviewed, time-bounded queue start may approve only its own configured agent route gates. */
function queueRouteStepPreapproved(store: StudioStore, workflow: Workflow, stepIndex: number): string | null {
  const queue = store.projectQueue(workflow.projectId);
  if (queue.state !== 'running' || !queue.autoApproveRouteSteps || !queueWorkflowIds(queue).includes(workflow.id)
    || !queue.runUntil || !Number.isFinite(Date.parse(queue.runUntil)) || Date.parse(queue.runUntil) <= Date.now()
    || !queueDeadlineMatchesActiveStart(store.db, workflow.projectId, queue.runUntil)
    || !workflow.steps[stepIndex]?.agentId) return null;
  const claimed = store.db.prepare(`SELECT q.activation_id AS activationId FROM queue_runs q
    WHERE q.project_id = ? AND q.workflow_id = ?`).get(workflow.projectId, workflow.id) as { activationId: string | null } | undefined;
  const active = store.db.prepare(`SELECT id FROM queue_activations
    WHERE project_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1`)
    .get(workflow.projectId) as { id: string } | undefined;
  return active && claimed?.activationId === active.id ? active.id : null;
}

type WorkflowCommand = { id: string; state: 'running' | 'paused'; correct?: true;
  expected?: Pick<Workflow, 'state' | 'currentStep' | 'pauseReason' | 'updatedAt'> & { cardStamp?: string } };

/** Runners managing their own checkout can refuse a move before a session exists. */
type WorkflowRunner = Pick<SessionRunner, 'start' | 'stop'> & Partial<Pick<SessionRunner, 'checkWorktreeBase' | 'checkAgentProgram'>>;

/** Durable per-card route. Only a live agent's final gated result advances automatically. */
export class WorkflowEngine {
  private readonly pumping = new Set<string>();
  private readonly reviewedSessions = new Map<string, WorkflowCardClaim>();
  /** The review a start is still bound to while it waits for a slot. */
  private readonly heldClaims = new Map<string, WorkflowCardClaim>();
  /** Workflows whose planned continuation has not found a slot yet. Every other start was asked for by a person. */
  private readonly plannedContinues = new Set<string>();
  readonly rounds: WorkflowRounds;
  constructor(private readonly store: StudioStore, private readonly runner: WorkflowRunner, private readonly deviceOnline: () => boolean = () => true) {
    this.rounds = new WorkflowRounds(store, deviceOnline, draft => {
      this.claim({ id: draft.id, state: 'running', expected: draft });
    });
  }

  setStepHaltpoint(input: { id: string; afterStepIndex: number | null }): Workflow {
    const workflow = this.store.setWorkflowStepHaltpoint(input);
    if (workflow.state === 'running') this.pump(workflow.id);
    return this.store.workflow(workflow.id);
  }

  /** A person moved the card past a last step that has no agent. That is the confirmation this route was waiting for. */
  finishMovedOn(projectId: string): void {
    const waiting = this.store.db.prepare(`SELECT DISTINCT w.id FROM workflows w JOIN workflow_progress p ON p.workflow_id = w.id AND p.step_index = w.current_step
      WHERE w.project_id = ? AND w.state = 'paused' AND p.state = 'manual_wait'`).pluck().all(projectId) as string[];
    for (const id of waiting) {
      const flow = this.store.workflow(id);
      if (flow.plan || !waitsForALook(flow)) continue;
      const card = this.store.card(flow.cardIds[0]!), last = this.store.column(flow.steps[flow.currentStep]!.columnId);
      if (card.archivedAt || this.store.column(card.columnId).position <= last.position) continue;
      // Another round may hold the project right now. The next change of the board looks again.
      try { this.setState({ id, state: 'running' }); } catch { /* The route still says that it waits. */ }
    }
  }

  /** IPC plan starts always require the actual displayed card. Queue claims
   * and round starts have their own checked entry points. Stopping stays unconditional. */
  setStateFromView(input: WorkflowCommand): Workflow;
  setStateFromView(input: WorkflowCommand, check?: (id: string) => Promise<void>): Workflow | Promise<Workflow>;
  setStateFromView(input: WorkflowCommand, check?: (id: string) => Promise<void>): Workflow | Promise<Workflow> {
    if (input.state !== 'running') return this.setState(input);
    const flow = this.store.workflow(input.id);
    if (flow.plan && typeof input.expected?.cardStamp !== 'string') throw Error(staleCardReview);
    const waiting = limitedWorkflowSession(this.store, flow);
    if (!waiting) return this.setState(input);
    if (!check) throw Error('Branchloom konnte nicht prüfen, ob der frühere Prozess noch läuft. Versuche es erneut.');
    return checkLimitedProcesses(this.store, waiting, check).then(current => {
      if (!current) throw Error('Der Ablauf wurde inzwischen geändert.');
      // Only the step and card the person actually reviewed can be released.
      return this.setState(input);
    });
  }

  setState(input: WorkflowCommand): Workflow {
    if (input.state !== 'running') {
      const paused = this.transition(input);
      this.rounds.stopFor(paused);
      return paused;
    }
    const flow = this.store.workflow(input.id);
    assertNoWorkflowRound(this.store.db, flow.projectId);
    // A resume can record a manual completion or release an approval before pump runs.
    if (flow.state === 'paused') {
      // Check rights before inspecting the destination of a resumed checkout change.
      if (flow.plan) assertWorkflowPlanProfile(this.store, flow);
      for (const cardId of flow.cardIds)
        checkPlanCardInputs(this.store, cardId, this.inOwnFolder(flow, cardId), flow.id);
    }
    return this.claim(input);
  }

  /** Who answers while the run still works has given the go-ahead for its step, just like somebody who answers afterwards. */
  private goOnWithAnswers(id: string): void {
    const flow = this.store.workflow(id);
    // A round and a queue start their cards themselves, within their own limits. A stopped project starts nothing.
    if (flow.startError || flow.plan || this.store.db.prepare('SELECT 1 FROM queue_runs WHERE workflow_id = ?').get(id)
      || projectPauseRequested(this.store, flow.projectId) || !answersWait(this.store.db, id)) return;
    try { this.setState({ id, state: 'running', expected: queueRetry(flow).expected }); }
    // It stays where it is, with its answers, until somebody starts it.
    catch (error) { this.store.saveWorkflowStartError(id, error); }
  }

  /** Goes on with a step whose agent stopped at its usage limit. A planned card is still bound to its unchanged review. */
  continueAfterLimit(id: string, by: 'plan' | 'person'): Workflow {
    const flow = this.store.workflow(id);
    const { cardReview } = reviewedWorkflows(this.store, flow.projectId, [flow])[0]!;
    if (by === 'plan') this.plannedContinues.add(id);
    try {
      return this.setState({ id, state: 'running', expected: { state: flow.state, currentStep: flow.currentStep, pauseReason: flow.pauseReason,
        updatedAt: flow.updatedAt, ...(cardReview && { cardStamp: cardReview.stamp }) } });
    } finally { if (this.store.workflow(id).state !== 'running') this.plannedContinues.delete(id); }
  }

  private claim(input: WorkflowCommand): Workflow {
    // A member's reservation and this claim must serialize. Never spawn a process inside the transaction.
    const review = input.expected?.cardStamp === undefined ? undefined : new WorkflowCardClaim(this.store, input.expected.cardStamp);
    const claimed = this.store.db.transaction(() => {
      if (review) review.check(this.store.workflow(input.id));
      return this.transition(input);
    }).immediate();
    if (claimed.state !== 'running') return claimed;
    this.heldClaims.delete(input.id);
    this.pump(input.id, review);
    return this.store.workflow(input.id);
  }

  private inOwnFolder(workflow: Workflow, cardId: string): boolean {
    const step = workflow.steps[workflow.currentStep];
    return Boolean(step) && stepUsesOwnFolder(step!, workflow.plan, cardWorkspace(this.store.db, cardId)?.folder);
  }

  private checkPlanStep(workflow: Workflow): void {
    const basis = basisWorkflowBlocker(this.store, workflow.id);
    if (basis) throw Error(basis);
    this.store.assertLocalWorkflowCards(workflow.cardIds);
    if (!workflow.plan) return;
    if (busyCards(this.store.db, new Set(workflow.cardIds)))
      throw new Error('Die Workflow-Karte ist für einen anderen Lauf reserviert oder bereits aktiv.');
    assertWorkflowPlanProfile(this.store, workflow);
  }

  private transition(input: WorkflowCommand): Workflow {
    // The renderer can request a start or pause. Draft and done are durable
    // results of creation and the gated engine, never direct user transitions.
    if (input.state !== 'running' && input.state !== 'paused') throw new Error('Workflow kann nur gestartet oder pausiert werden.');
    const old = this.store.workflow(input.id);
    const expected = input.expected;
    // A delayed second Start must not approve a subsequent manual step.
    if (expected && (expected.state !== old.state || expected.currentStep !== old.currentStep
      || expected.pauseReason !== old.pauseReason || expected.updatedAt !== old.updatedAt))
      throw new Error('Workflow changed. Review the current step before continuing.');
    const refused = input.correct ? old.refused : undefined;
    if (input.correct && (input.state !== 'running' || refused?.step == null)) throw new Error('Workflow changed. Review the current step before continuing.');
    if (old.queueSkip && input.state !== 'paused') throw new Error('Dieser Queue-Workflow wurde übersprungen und kann nicht erneut gestartet werden. Sein Verlauf bleibt erhalten.');
    if (old.state === 'cancelled') throw new Error('Dieser Ablauf wurde beendet. Übernimm die Vorlage für einen neuen Ablauf.');
    if (old.state === 'done') throw new Error('Completed workflows cannot be restarted');
    if (old.state === 'draft' && input.state === 'paused') throw new Error('Ein ungestarteter Workflow kann nicht pausiert werden.');
    if (input.state === 'running') {
      assertProjectCanStart(this.store, old.projectId);
      const waiting = old.cardIds.flatMap(cardId => pendingWorkflowTasks(this.store.db, cardId));
      if (waiting.length) throw new Error('Workflow wartet auf ' + waiting.join(', ') + '.');
      if (!this.deviceOnline()) throw new Error('Gerät meldet offline. Automatische Workflow-Schritte erst nach erneuter Prüfung bewusst fortsetzen.');
      // Re-read under this transaction before resetting any review or approval.
      if (old.waitingForExit) {
        throw new Error('Der bisherige Agentenprozess läuft noch. Warte auf sein Ende oder stoppe ihn bewusst, bevor du den Workflow fortsetzt.');
      }
      if (isQueueRoute(old)) throw new Error('Dieser Ablauf gehört zur Warteschlange. Schalte sie am Board ein.');
      if (old.cardIds.some((cardId) => this.store.card(cardId).archivedAt)) throw new Error('Archivierte Workflow-Karte zuerst wiederherstellen.');
      const overlapping = this.store.snapshot(old.projectId).workflows.find((other) =>
        other.id !== old.id && other.state === 'running' && other.cardIds.some((cardId) => old.cardIds.includes(cardId)));
      if (overlapping) throw new Error(`Card is already running in workflow ${overlapping.name}`);
      if (old.state !== 'running') {
        this.checkPlanStep(old);
        if (old.state === 'draft') checkLinkedReview(this.store, old);
        const blocker = planInputBlocker(this.store, old);
        if (blocker) throw Error(blocker);
      }
      if (old.currentStep >= old.steps.length) return this.store.setWorkflowState(input.id, 'done');
      const progress = this.store.workflowProgress(old.id, old.currentStep);
      const step = old.steps[old.currentStep];
      if (old.haltpoint?.state === 'reached') {
        // Resuming a boundary is not approval of the next step. Its own
        // approval gate remains independent and may pause the route again.
        this.store.releaseReachedWorkflowHaltpoint(old.id);
      } else if (old.state === 'paused' && stepNeedsApproval(this.store, old) && !this.store.isStepApproved(old.id, old.currentStep)) {
        this.store.approveStep(old.id, old.currentStep);
      } else if (old.state === 'paused' && progress.some((row) => row.state === 'manual_wait')) {
        if (this.store.confirmManualWait(old.id, old.currentStep)) recordManualPlanResult(this.store, old);
        this.store.clearWorkflowStartError(old.id);
      } else if (refused) {
        this.store.returnWorkflowCards(old.id, refused.step!, refused.cards.map(card => card.cardId));
      } else if (old.state === 'paused') {
        // A manual Resume is the only path that re-runs a failed or interrupted
        // card. This can repeat an external action, so the UI must show history.
        this.store.resetWorkflowReview(old.id, old.currentStep);
      }
      const current = this.store.workflow(input.id);
      if (current.currentStep >= current.steps.length) return this.store.setWorkflowState(input.id, 'done');
      return this.store.setWorkflowState(input.id, 'running');
    }
    if (old.state === 'running') {
      const progress = this.store.workflowProgress(old.id, old.currentStep);
      for (const row of progress) {
        if (row.state === 'running' && row.sessionId) {
          this.store.finishWorkflowCard(row.sessionId, false);
          try { this.runner.stop(row.sessionId); } catch { /* PTY may already have ended. */ }
        }
      }
    }
    return this.store.setWorkflowState(input.id, input.state);
  }

  onSessionFinished(session: Session, finalMessage: string | null = null): void {
    const linked = this.store.workflowForSession(session.id);
    const cardClaim = this.reviewedSessions.get(session.id);
    this.reviewedSessions.delete(session.id);
    // A duplicate exit must not disturb another card that is still finishing in this step.
    if (linked && this.store.workflowProgress(linked.id, linked.stepIndex)
      .some((row) => row.sessionId === session.id && row.state === 'running')) {
      const current = this.store.workflow(linked.id);
      const agent = this.store.agent(session.agentId);
      // Codex exec writes its actual final message to a separate file, Claude Code
      // prints only that message. The visible output may echo the prompt or hold
      // warnings, so it only counts for a CLI that leaves no final message, and never as a verdict.
      const evidence = finalMessage ?? (agent.kind === 'codex' || current.steps[linked.stepIndex]?.qualityReview ? '' : session.output);
      const revised = wasTaskRevisedDuringSession(this.store, session.id);
      let completed = session.state === 'exited' && session.exitCode === 0 && hasCompletionMarker(evidence) && !revised;
      // A verdict about a task that has changed since is worth nothing, whichever way it went.
      if (!revised && current.steps[linked.stepIndex]?.qualityReview && recordReviewRefusal(this.store, session, evidence)) completed = false;
      const coordination = completed && (basisSessionBlocker(this.store, session.id)
        ?? teamCoordinationBlocker(this.store, linked.cardId, session.id));
      if (coordination) {
        completed = false;
        this.store.saveWorkflowStartError(current.id, new Error(coordination));
      }
      if (completed && current.steps[linked.stepIndex]?.qualityReview) {
        try { completed = recordQueueAgentReview(this.store, { session, workflow: current, stepIndex: linked.stepIndex, finalOutput: evidence }); }
        catch (error) {
          completed = false;
          this.store.saveWorkflowStartError(current.id, error);
        }
        if (!completed && !this.store.workflow(current.id).startError)
          this.store.saveWorkflowStartError(current.id, new Error('Independent review verdict or clean, matching Git evidence is missing. Inspect this run before retrying.'));
      }
      if (completed && cardClaim) {
        try { cardClaim.acceptExit(current, session.id); }
        catch {
          this.store.saveWorkflowStartError(current.id, new Error(staleCardReview));
          completed = false;
        }
      }
      if (current.plan) completed = this.rounds.record(current, session, completed);
      this.store.finishWorkflowCard(session.id, completed);
      if (current.state === 'running' && current.currentStep === linked.stepIndex && !completed) {
        this.store.setWorkflowState(current.id, 'paused');
        this.goOnWithAnswers(current.id);
      }
    }
    // A different card may have been waiting for this session's capacity or
    // verified prerequisite. Never launch it from a stale renderer snapshot.
    for (const workflow of this.store.snapshot(session.projectId).workflows) {
      if (workflow.state !== 'running') continue;
      // The other routes and the queue still have to learn that this run has ended.
      try { this.pump(workflow.id, linked?.id === workflow.id ? cardClaim : undefined); } catch { /* The failed start has already paused its route. */ }
    }
    this.rounds.settle(session.projectId);
  }

  /** Offers a freed slot. A route that is no longer running or cannot start is settled by its usual checks. */
  resumeWaiting(id: string): void {
    this.pump(id);
  }

  private startsInStudio(workflow: Workflow, cardId: string): boolean {
    try {
      const { agentId } = agentForStep(this.store, workflow, workflow.currentStep, cardId);
      return agentId !== null && usesStudio(this.store, cardId, this.store.agent(agentId), workflow.steps[workflow.currentStep]!.columnId);
    } catch { return false; /* The start itself says what is wrong with this agent. */ }
  }

  private pauseAfterError(id: string, error: unknown): string {
    if (error instanceof Error && error.message === staleCardReview) {
      // A late refusal cannot leave a durable approval behind for the revised task.
      this.store.db.prepare(`DELETE FROM workflow_step_approvals WHERE workflow_id=? AND approval_source='manual'
        AND step_index=(SELECT current_step FROM workflows WHERE id=? AND state='running')`).run(id, id);
    }
    this.store.setWorkflowState(id, 'paused');
    try { return this.store.saveWorkflowStartError(id, error); }
    catch { return ''; } // A failed diagnostic write must not undo the pause.
  }

  private pump(id: string, cardClaim?: WorkflowCardClaim): void {
    if (this.pumping.has(id)) return;
    this.pumping.add(id);
    cardClaim ??= this.heldClaims.get(id);
    this.heldClaims.delete(id);
    let waiting = false;
    const blocked = new Map<string, string>();
    try {
      // No-agent route steps can complete immediately. The cap prevents an
      // accidental cyclic state from spinning the main process forever.
      for (let pass = 0; pass < 100; pass += 1) {
        const workflow = this.store.workflow(id);
        if (workflow.state !== 'running') return;
        if (projectPauseRequested(this.store, workflow.projectId)) {
          this.store.setWorkflowState(id, 'paused');
          return;
        }
        if (!this.deviceOnline()) { this.store.setWorkflowState(id, 'paused'); return; }
        const step = workflow.steps[workflow.currentStep];
        if (!step) { this.store.setWorkflowState(id, 'done'); return; }
        if (stepNeedsApproval(this.store, workflow) && !this.store.isStepApproved(id, workflow.currentStep) && !this.rounds.approves(workflow)) {
          const queueActivationId = queueRouteStepPreapproved(this.store, workflow, workflow.currentStep);
          if (queueActivationId)
            this.store.approveStep(id, workflow.currentStep, queueActivationId);
          else {
            this.store.setWorkflowState(id, 'paused');
            return;
          }
        }
        this.store.ensureWorkflowProgress(id, workflow.currentStep, workflow.cardIds);
        const progress = this.store.workflowProgress(id, workflow.currentStep);
        const running = progress.some((row) => row.state === 'running');
        if (running && !step.parallel) return;
        if (progress.some((row) => row.state === 'needs_review' || row.state === 'manual_wait')) {
          this.store.setWorkflowState(id, 'paused');
          return;
        }
        const pending = progress.filter((row) => row.state === 'pending');
        if (!pending.length) {
          if (running) return;
          // A peer can ask a question after another card finished or while a manual confirmation is pending.
          this.store.db.transaction(() => {
            let blocked: string | null = null;
            for (const row of this.store.workflowProgress(id, workflow.currentStep)) {
              const reason = teamCoordinationBlocker(this.store, row.cardId, row.sessionId ?? undefined);
              if (!reason) continue;
              blocked ??= reason;
              this.store.db.prepare(`UPDATE workflow_progress SET state = ? WHERE workflow_id = ?
                AND step_index = ? AND card_id = ? AND session_id IS ? AND state = 'complete'`)
                .run(row.sessionId ? 'needs_review' : 'manual_wait', id, workflow.currentStep, row.cardId, row.sessionId);
            }
            if (blocked) {
              this.store.saveWorkflowStartError(id, new Error(blocked));
              this.store.setWorkflowState(id, 'paused');
              return;
            }
            this.store.advanceWorkflow(id);
          }).immediate();
          continue;
        }
        blocked.clear();
        let firstInputIssue: string | undefined;
        let launched = false;
        let waitingForPrerequisite = false;
        // Only one card at a time gets into Studio. The others of this step do not wait for it.
        // Card by card means one at a time. A card that still waits for another one lets the next pass.
        const line = step.parallel ? [false, true].flatMap(studio => pending.filter(row => this.startsInStudio(workflow, row.cardId) === studio)) : pending;
        for (const next of line) {
          const card = this.store.card(next.cardId);
          if (step.agentId && wireframeStartBlockReason(this.store, card.id)) {
            blocked.set(card.id, `Karte „${card.title}“ wartet auf die aktuelle Wireframe-Freigabe.`);
            continue;
          }
          const gate = step.agentId || step.parallel
            ? cardRunGate(this.store, card.id, step.parallel || this.inOwnFolder(workflow, card.id) ? undefined : null, this.startsInStudio(workflow, card.id)) : null;
          // A missing slot is no error. The route stays on and begins before the card moves.
          if (gate && (gate.canStart || gate.waitsForSlot || gate.waitsForReview || step.parallel)
            && (step.agentId || gate.waitsForReview || gate.runningCount >= gate.capacity) && waitForSlot(this.store.db, { workflowId: id }, gate)) {
            waiting = true;
            if (cardClaim) this.heldClaims.set(id, cardClaim);
            return;
          }
          // A plan may also have extra links from the board. Check those before
          // moving a card or creating its folder. Queues have their own claim.
          const linked = gate && gate.dependencies.length > 0 && localProject(this.store, workflow.projectId)
            && !this.store.db.prepare('SELECT 1 FROM queue_runs WHERE workflow_id=?').get(id);
          if (gate && (step.parallel || linked) && !gate.canStart) {
            blocked.set(card.id, `Karte „${card.title}“: ${gate.blockers.join(' ')}`);
            if (gate.dependencies.some(edge => edge.status === 'blocked' && gate.running.some(s => s.cardId === edge.prerequisiteCardId)))
              waitingForPrerequisite = true;
            continue;
          }
          if (gate && linked) {
            try {
              checkLinkedWorkflowInputs(this.store, workflow, card.id, this.inOwnFolder(workflow, card.id),
                gate.dependencies.map(edge => edge.prerequisiteCardId));
            } catch (error) {
              const issue = `Karte „${card.title}“: ${error instanceof Error ? error.message : 'Prüfe den Stand der Vorgängerkarten.'}`;
              firstInputIssue ??= issue;
              blocked.set(card.id, issue);
              continue;
            }
          }
          // Check before spending an attempt or changing the column. The runner still
          // validates the actual checkout at launch. Never create it during this read.
          if (step.agentId && card.columnId !== step.columnId && this.inOwnFolder(workflow, card.id)) {
            try { this.runner.checkWorktreeBase?.(workflow.projectId); }
            catch (error) {
              blocked.set(card.id, this.pauseAfterError(id, error));
              if (workflow.plan) return;
              throw error;
            }
          }
          let attempt: ReturnType<WorkflowRounds['reserve']>;
          let starting: ReturnType<typeof agentForStep>;
          try {
            starting = agentForStep(this.store, workflow, workflow.currentStep, card.id);
            // Automatic follow-up steps also use the current profile and occupancy of this card.
            this.checkPlanStep(workflow);
            // A card can override its column. Check the program which would
            // actually run before moving the card or spending a round attempt.
            if (starting.agentId) {
              this.runner.checkAgentProgram?.(starting.agentId);
              if (!step.qualityReview && !this.inOwnFolder(workflow, card.id)) {
                const profile = this.store.agent(starting.agentId);
                if (profile.kind === 'codex' && usesStudio(this.store, card.id, profile, step.columnId)
                  && localProject(this.store, workflow.projectId))
                  checkStudioRepository(this.store.project(workflow.projectId).path, profile);
              }
            }
            // A new run invalidates the signed result. Check before moving the card or spending a round attempt.
            if (step.agentId) requireReviewableLaunch(this.store.db, card.id, this.store.column(step.columnId).name);
            if (workflow.plan && step.agentId) attempt = this.rounds.reserve(workflow);
            // The round already verified its inputs. Individual and legacy routes must do so
            // before a column move, including a manual step with no process to launch.
            if (!attempt) checkPlanCardInputs(this.store, card.id, this.inOwnFolder(workflow, card.id),
              starting.agentId ? undefined : workflow.id);
            if (cardClaim) cardClaim.move(workflow, step.columnId);
            else if (card.columnId !== step.columnId) this.store.moveCard({ id: card.id, columnId: step.columnId });
          } catch (error) {
            blocked.set(card.id, this.pauseAfterError(id, error));
            return;
          }
          const { agentId, replaces } = starting;
          if (!agentId) {
            this.store.clearWorkflowStartError(id);
            this.store.markManualWait(id, workflow.currentStep, card.id);
            this.store.setWorkflowState(id, 'paused');
            return;
          }
          try {
            const stage = this.store.column(step.columnId).name;
            const instruction = workflow.plan?.instructions[workflow.currentStep];
            // A review compares commits, and the agent before it may not have been allowed to make one.
            if (step.qualityReview) saveCardWork(this.store, { cardId: card.id });
            const review = step.qualityReview ? workToReview(this.store, workflow, card.id) : null;
            const diff = review ? queueReviewDiff(review) : '';
            const task = review
              ? { review: { stage, targetHead: review.base, sourceHead: review.sourceHead, diff, around: filesAround(review.path, review.sourceHead, diff), earlier: heldBackFor(this.store, id, card.id) } }
              : { stage: { name: stage, number: workflow.currentStep + 1, total: workflow.steps.length, instruction } };
            const rework = reviewPoints(this.store, workflow, card.id);
            this.store.clearWorkflowStartError(id);
            // Further cards of this route line up again behind other waiting work.
            leaveSlotLine(this.store.db, { workflowId: id });
            // A review judges on its own, and a work round has approved exactly this many starts.
            const conversation = attempt || step.qualityReview ? undefined : stepConversation(this.store, workflow, card.id, agentId);
            const session = this.runner.start({ cardId: card.id, agentId, ...task, ...(rework.length && { rework }), mode: 'one-shot', useWorktree: this.inOwnFolder(workflow, card.id),
              ...(attempt && { beforeRoundSpawn: attempt.beforeRoundSpawn }), ...(conversation && { conversation: { id: conversation.id, ...(conversation.changed && { changed: true }) } }),
              ...(cardClaim && { beforePlanSpawn: (sessionId: string) => {
                assertNoWorkflowRound(this.store.db, workflow.projectId);
                assertProjectCanStart(this.store, workflow.projectId);
                assertWorkflowPlanProfile(this.store, workflow);
                cardClaim.beforeSpawn(workflow, sessionId);
              } }),
              readOnly: step.qualityReview === true, ...(!replaces && { overrides: { model: step.model ?? null, effort: step.effort ?? null } }) });
            if (replaces) recordStepAgentReplacement(this.store.db, session.id, replaces);
            attempt?.attached(session.id);
            if (review) recordQueueReviewLaunch(this.store, { sessionId: session.id, sourceHead: review.sourceHead, targetHead: review.targetHead });
            this.store.beginWorkflowCard(id, workflow.currentStep, card.id, session.id);
            if (conversation?.sessionId)
              closeLimitWait(this.store.db, conversation.sessionId, { sessionId: session.id, by: this.plannedContinues.has(id) ? 'plan' : 'person' });
            if (cardClaim) this.reviewedSessions.set(session.id, cardClaim);
            launched = true;
            // ConPTY connects asynchronously. Avoid queuing three or more synchronous checkouts ahead of it.
            if (process.platform === 'win32' && step.parallel && gate && gate.capacity > 2 && next !== line.at(-1)
              && sessionProcess(this.store.db, session.id)) {
              const stepIndex = workflow.currentStep;
              setTimeout(() => {
                if (!this.store.db.open || !this.store.db.prepare("SELECT 1 FROM workflows WHERE id=? AND state='running' AND current_step=?").get(id, stepIndex)) return;
                try { this.pump(id, cardClaim); } catch { /* The failed start has already paused its route. */ }
              }, 100).unref();
              return;
            }
          } catch (error) {
            blocked.set(card.id, this.pauseAfterError(id, error));
            if (attempt) return;
            throw error;
          }
          if (!step.parallel) return;
        }
        if (launched) continue;
        if (running || waitingForPrerequisite) return;
        this.store.setWorkflowState(id, 'paused');
        // Prefer a concrete input issue over all its downstream waits. A chain
        // of blocked card titles used to cut off the actual reason at 500 chars.
        const reason = firstInputIssue ?? blocked.values().next().value;
        if (reason) this.store.saveWorkflowStartError(id, new Error(reason));
        return;
      }
      throw new Error('Workflow exceeded its immediate transition limit');
    } finally {
      this.pumping.delete(id);
      if (!waiting) {
        leaveSlotLine(this.store.db, { workflowId: id });
        this.plannedContinues.delete(id);
      }
      // A later parallel launch can stop this pass before the normal pause.
      noteBlockedContinuations(this.store, id, blocked);
    }
  }
}
