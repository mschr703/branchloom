import { randomUUID } from 'node:crypto';
import type { Workflow, Session } from '../shared/types';
import type { WorkflowRoundEnd, WorkflowRoundLimits, WorkflowRoundPreview, WorkflowRoundRequest } from '../shared/workflow-round';
import { runSourceLost } from './run-source-access';
import { assertNoWorkflowRound, closeWorkflowRound, openWorkflowRound, waitingForProvider } from './workflow-round-ledger';
import { checkPlanInputs } from './workflow-plan-inputs';
import { checkRoundBase, continuedRoundBase, checkRoundInputs, checkRoundProject, checkRoundTests, digest, draftEvidence, openRoundQuestion, reviewRemaining,
  reviewRound, roundLimits, roundReceipt, taskScope } from './workflow-round-review';
import { studioPlace } from './roblox-studio';
import { localProject } from './worktree-basis';
import { terminalOccupied } from './local-launch-observations';
import { profileReader } from './workflow-plan';
import { projectPauseRequested } from './project-pause';
import { cardRunGate } from './parallel-runs';
import type { StudioStore } from './store';

type Review = ReturnType<typeof reviewRound>;
type Activation = Review & {
  projectId: string; id: string; runId: string; timer: ReturnType<typeof setTimeout>;
  current?: string; skipped: Set<string>; attempts: number;
};
type Pending = { token: string; seal: string; limits: WorkflowRoundLimits; expires: number; remaining?: string };
const change = 'Der Ablauf oder seine Freigabe hat sich geändert. Prüfe die Arbeitsrunde erneut.';

/** One serial scheduler per active project. Only a confirmation or a real exit can select a task. */
export class WorkflowRounds {
  private readonly pending = new Map<string, Pending>();
  private readonly active = new Map<string, Activation>();

  constructor(private readonly store: StudioStore, private readonly online: () => boolean,
    private readonly launch: (draft: Workflow) => void) {}

  request(input: WorkflowRoundRequest): WorkflowRoundPreview | null {
    if (!input || typeof input.projectId !== 'string' || typeof input.runId !== 'string')
      throw new Error('Ungültiger Ablauf.');
    const { projectId, runId } = input;
    const db = this.store.db;
    if (input.action === 'stop') {
      const round = this.active.get(projectId);
      if (!round || round.id !== input.activationId || round.runId !== runId) throw new Error(change);
      this.end(round, 'stopped');
      return null;
    }
    if (!this.online()) throw new Error('Das Gerät meldet offline. Prüfe die Verbindung.');
    assertNoWorkflowRound(db, projectId);
    if (input.action === 'preview' || input.action === 'remaining') {
      const { preview, seal } = db.transaction(() => input.action === 'remaining'
        ? reviewRemaining(this.store, projectId, runId, input.activationId)
        : reviewRound(this.store, projectId, runId, roundLimits(input.limits)))();
      const token = randomUUID();
      const usageLimit = waitingForProvider(db, projectId, runId, preview);
      if (usageLimit) {
        this.pending.delete(projectId);
        return { ...preview, token, usageLimit };
      }
      this.pending.set(projectId, { token, seal, limits: preview.limits, expires: Date.now() + 10 * 60_000,
        ...(input.action === 'remaining' && { remaining: input.activationId }) });
      return { ...preview, token };
    }
    const pending = this.pending.get(projectId);
    if (input.action !== 'start' || input.confirmed !== true || !pending || pending.token !== input.token
      || pending.expires <= Date.now()) throw new Error(change);
    this.pending.delete(projectId);
    const id = randomUUID();
    const review = db.transaction(() => {
      assertNoWorkflowRound(db, projectId);
      const value = pending.remaining ? reviewRemaining(this.store, projectId, runId, pending.remaining)
        : reviewRound(this.store, projectId, runId, roundLimits(pending.limits));
      if (value.seal !== pending.seal || waitingForProvider(db, projectId, runId, value.preview)
        || !value.preview.tasks.some(task => task.steps.length)) throw new Error(change);
      db.prepare(`INSERT INTO workflow_rounds (id, project_id, run_id, started_at, limits_json, remainder_json)
        VALUES (?, ?, ?, ?, ?, ?)`).run(id, projectId, runId, new Date().toISOString(), JSON.stringify(value.preview.limits),
        roundReceipt(this.store, projectId, runId, id, value));
      return value;
    }).immediate();
    const previous = this.active.get(projectId);
    if (previous) clearTimeout(previous.timer);
    const timer = setTimeout(() => {
      const round = this.active.get(projectId);
      if (round?.id === id) this.end(round, 'expired');
    }, Math.max(0, Date.parse(review.preview.limits.endAt) - Date.now()));
    timer.unref();
    this.active.set(projectId, { ...review, projectId, runId, id, timer, skipped: new Set(), attempts: 0 });
    this.settle(projectId);
    return null;
  }

  private end(round: Activation, reason: WorkflowRoundEnd) {
    closeWorkflowRound(this.store.db, round.id, reason);
    clearTimeout(round.timer);
    if (this.active.get(round.projectId) === round) this.active.delete(round.projectId);
  }

  dispose() {
    this.pending.clear();
    for (const round of this.active.values()) this.end(round, 'stopped');
  }

  /** Project pause and connection loss also close grants directly inside their own transactions. */
  private live(projectId: string): Activation | undefined {
    const round = this.active.get(projectId);
    if (!round || openWorkflowRound(this.store.db, projectId) === round.id) return round;
    this.end(round, 'stopped');
  }

  private authorized(round: Activation, reserved = false): boolean {
    const { projectId, id, preview: { limits } } = round;
    const db = this.store.db;
    let reason: WorkflowRoundEnd | undefined;
    const receipt = db.prepare(`SELECT limits_json, (SELECT count(*) FROM workflow_round_attempts
      WHERE activation_id = ?) AS attempts FROM workflow_rounds
      WHERE id = ? AND project_id = ? AND run_id = ? AND ended_at IS NULL`)
      .get(id, id, projectId, round.runId) as { limits_json: string; attempts: number } | undefined;
    if (this.active.get(projectId) !== round || !receipt || receipt.limits_json !== JSON.stringify(limits)
      || receipt.attempts !== round.attempts
      || projectPauseRequested(this.store, projectId) || this.store.projectQueue(projectId).state !== 'off'
      || !localProject(this.store, projectId)
      || (reserved && terminalOccupied(db, projectId))
      || studioPlace(db, projectId)) reason = 'changed';
    else if (!this.online()) reason = 'offline';
    else if (Date.now() >= Date.parse(limits.endAt)) reason = 'expired';
    else if (receipt.attempts > limits.maxStarts || (!reserved && receipt.attempts === limits.maxStarts)) reason = 'budget';
    if (!reason) return true;
    this.end(round, reason);
    return false;
  }

  /** A direct manual pause or a stopped process ends the grant even when other branches were allowed. */
  stopFor(flow: Workflow) {
    const active = this.active.get(flow.projectId);
    if (active?.current === flow.id) this.end(active, 'stopped');
  }

  settle(projectId: string): void {
    const round = this.live(projectId);
    if (!round) return;
    const { tasks, limits } = round.preview;
    try {
      for (let pass = 0; pass <= tasks.length; pass++) {
        if (round.current) {
          const previous = this.store.workflow(round.current);
          if (previous.state === 'running') return;
          if (previous.state !== 'done' && (!limits.continueIndependent || previous.haltpoint?.state === 'reached'))
            return this.end(round, 'blocked');
          round.current = undefined;
        }
        const flows = new Map(tasks.map(task => [task.workflowId, this.store.workflow(task.workflowId)]));
        if (Array.from(flows.values()).every(flow => flow.state === 'done')) return this.end(round, 'complete');
        if (!this.authorized(round)) return;
        checkRoundProject(this.store, projectId);
        const next = tasks.find(task => {
          const flow = flows.get(task.workflowId)!;
          if (flow.state !== 'draft' || !task.steps.length || round.skipped.has(flow.id)
            || task.after.some(id => flows.get(id)?.state !== 'done')) return false;
          // A separate board edge may point to a later task in this same plan.
          return !cardRunGate(this.store, task.cardId).dependencies.some(edge => edge.status === 'blocked'
            && tasks.some(item => item.cardId === edge.prerequisiteCardId && flows.get(item.workflowId)?.state === 'draft'));
        });
        if (!next) return this.end(round, 'blocked');
        const flow = flows.get(next.workflowId)!;
        const original = round.state.get(flow.id)!;
        if (flow.currentStep !== 0 || flow.updatedAt !== original.updatedAt || flow.plan?.runId !== round.runId
          || draftEvidence(this.store, next.cardId) !== original.evidence
          || this.store.card(next.cardId).updatedAt !== original.cardUpdatedAt || taskScope(this.store, flow) !== original.scope)
          return this.end(round, 'changed');
        // Set first, so a refusal is written on the card it kept from starting.
        round.current = flow.id;
        // Confirmation already re-read the first task. Later ones may have waited for a prior run.
        if (round.attempts) checkRoundBase(this.store, flow, original.basis, false);
        round.skipped.add(flow.id);
        try { this.launch(flow); }
        catch (error) {
          if (this.store.workflow(flow.id).state === 'running') this.store.setWorkflowState(flow.id, 'paused');
          this.store.saveWorkflowStartError(flow.id, error);
          if (this.store.activeSessionForProject(projectId)) return this.end(round, 'blocked');
        }
        if (this.active.get(projectId) !== round) return;
      }
      this.end(round, 'blocked');
    } catch (error) {
      this.end(round, 'changed');
      if (round.current) this.store.saveWorkflowStartError(round.current, error);
    }
  }

  approves(flow: Workflow): boolean {
    const round = this.live(flow.projectId);
    return !!(round?.current === flow.id && round.preview.limits.approveSteps
      && round.preview.tasks.find(task => task.workflowId === flow.id)?.steps[flow.currentStep]?.requireApproval);
  }

  /** Called for every pending agent step, including automatic steps that need no route approval. */
  reserve(flow: Workflow) {
    const round = this.live(flow.projectId);
    const db = this.store.db;
    if (!round || round.current !== flow.id) {
      assertNoWorkflowRound(db, flow.projectId);
      return;
    }
    if (!this.authorized(round)) throw new Error('Die Arbeitsrunde ist beendet.');
    checkRoundProject(this.store, flow.projectId);
    const index = flow.currentStep;
    const step = flow.steps[index]!;
    const reviewed = round.preview.tasks.find(item => item.workflowId === flow.id)?.steps[index];
    const original = round.state.get(flow.id)!;
    const card = this.store.card(flow.cardIds[0]!);
    const unchanged = () => reviewed && taskScope(this.store, flow) === original.scope
      && this.store.column(step.columnId).name === reviewed.stage
      && digest(profileReader(this.store, flow.projectId)(step)) === digest(reviewed.profile);
    if (!unchanged() || card.columnId !== (flow.steps[index - 1]?.columnId ?? original.columnId)) {
      this.end(round, 'changed');
      throw new Error(change);
    }
    if (index > 0) {
      try { checkRoundBase(this.store, flow, original.basis, false); }
      catch (reason) { this.end(round, 'changed'); throw reason; }
    }
    const parents = checkRoundInputs(this.store, flow);
    // Charge once before entering any launcher, even when the CLI fails to start.
    const reserved = db.transaction(() => {
      if (!this.authorized(round)) return false;
      db.prepare(`INSERT INTO workflow_round_attempts (activation_id, workflow_id, step_index, approved, started_at)
        VALUES (?, ?, ?, ?, ?)`).run(round.id, flow.id, index, Number(reviewed!.requireApproval), new Date().toISOString());
      return true;
    }).immediate();
    if (!reserved) throw new Error('Die Arbeitsrunde ist beendet.');
    round.attempts++;
    return {
      beforeRoundSpawn: () => {
        try {
          if (!unchanged()) throw new Error(change);
          // The launcher may have prepared a new checkout since reservation. The task and
          // every input must still be valid before spending the approved process start.
          checkPlanInputs(this.store, flow, !!step.useWorktree, parents);
          checkRoundTests(this.store, flow, parents);
          checkRoundBase(this.store, flow, original.basis, true);
        } catch (reason) {
          this.end(round, 'changed');
          throw reason;
        }
        if (!this.authorized(round, true)) throw new Error(change);
      },
      attached: (sessionId: string) => {
        db.prepare(`UPDATE workflow_round_attempts SET session_id = ?
          WHERE activation_id = ? AND workflow_id = ? AND step_index = ?`).run(sessionId, round.id, flow.id, index);
      },
    };
  }

  record(flow: Workflow, session: Session, completed: boolean): boolean {
    const db = this.store.db;
    const activation = db.prepare('SELECT activation_id FROM workflow_round_attempts WHERE session_id = ?')
      .pluck().get(session.id) as string | undefined;
    if (!activation) return completed;
    if (runSourceLost(db, session.id, false)) {
      closeWorkflowRound(db, activation, 'changed');
      completed = false;
    }
    if (session.state === 'stopped') this.stopFor(flow);
    const reviewed = this.live(flow.projectId)?.state.get(flow.id);
    if (completed && ((reviewed && taskScope(this.store, flow) !== reviewed.scope)
      || !db.prepare(`SELECT 1 FROM session_card_revisions r JOIN cards c ON c.id = r.card_id
      WHERE r.session_id = ? AND r.card_id = ? AND c.content_revision = r.content_revision
      AND c.archived_at IS NULL AND c.completed_at IS NULL`).get(session.id, session.cardId))) {
      this.store.saveWorkflowStartError(flow.id, new Error('Der Kartenstand ist nicht mehr belegt. Prüfe den Verlauf.'));
      completed = false;
    }
    if (completed && openRoundQuestion(this.store, session.id)) {
      this.store.saveWorkflowStartError(flow.id, new Error('Eine Rückfrage wurde nicht nachweislich beantwortet. Prüfe den Verlauf.'));
      completed = false;
    }
    if (completed && reviewed?.basis && flow.currentStep + 1 < flow.steps.length) {
      reviewed.basis = continuedRoundBase(this.store, session.id, reviewed.basis);
    }
    db.prepare('UPDATE workflow_round_attempts SET completed = ? WHERE session_id = ?').run(Number(completed), session.id);
    return completed;
  }
}
