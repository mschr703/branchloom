import { basisWorkflowBlocker } from './worktree-basis-receipts';
import type { ProjectQueue, QueueState, Session, Workflow } from '../shared/types';
import { QUEUE_AT_LIMIT, QUEUE_LIMIT_PAUSE } from '../shared/usage-limit';
import type { IntegrationTestEvidence } from '../shared/integration-evidence';
import { StudioStore } from './store';
import { WorkflowEngine } from './workflows';
import { detectQueueFailureLoop } from './loop-guard';
import { AgentSpawnError, type SessionRunner } from './cli';
import { currentDeadlineStop, deadlineStopTarget, newDeadlineStop, type QueueDeadlineStop } from './queue-deadline-stop';
import { assertNoWorkflowRound } from './workflow-round-ledger';
import { assertProjectCanStart, projectPauseRequested } from './project-pause';
import { teamCoordinationBlocker } from './team-coordination';
import { cardRunGate } from './parallel-runs';
import { leaveSlotLine, passSlotTurn, SLOT_WAIT_TEXT, slotLine, waitForSlot } from './device-runs';
import { enqueueIntegration, prepareIntegration } from './integration-queue';
import { integrationEvidence, runIntegrationTest } from './integration-evidence';
import { IDLE_QUEUE_RESTART_PAUSE_REASON, IDLE_RECONNECT_PAUSE_REASON, queueDeadlineMatchesActiveStart } from './queue-activations';
import { queueAutoQaCurrent, queueAutoQaSuperseded } from './queue-auto-qa';
import { limitedWorkflows } from './usage-limit-route';
import { askAboutLimitWait, limitWait } from './usage-limit-wait';
import { queueCanWaitForAutomaticIntegration, queueUnintegratedDependencies, WAITING_GIT_INTEGRATION } from './queue-git-dependencies';

const RETRY_DELAYS_MS = [5_000, 20_000] as const;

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
  const existing = store.db.prepare('SELECT id FROM integration_items WHERE card_id = ?').get(cardId);
  if (existing) throw new Error('Für diese Karte existiert bereits ein Integrationsstand. Ihn zuerst manuell prüfen.');
  enqueueIntegration(store, cardId);
  const prepared = prepareIntegration(store, cardId);
  if (prepared.state !== 'ready') throw new Error(prepared.reason ?? 'Git-Stand ist für den Test nicht bereit.');
  if (store.projectQueue(projectId).state !== 'running' || store.projectQueue(projectId).activeWorkflowId !== workflowId) return;
  const activation = store.db.prepare(`SELECT id FROM queue_activations
    WHERE project_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1`).get(projectId) as { id: string } | undefined;
  if (!activation) throw new Error('The active queue start has no saved provenance.');
  const test = await runIntegrationTest(store, cardId, undefined, policy.hash, activation.id);
  if (test.state !== 'passed' || !test.current)
    throw new Error(`npm run ${test.scriptName} endete mit ${test.state}${test.current ? '' : ' oder veraltetem Git-Stand'}.`);
}
const CONNECTION_PAUSE_PREFIX = 'Gerät meldete offline.';

function pauseMessage(workflow: Workflow): string {
  if (workflow.pauseReason === 'approval') return 'Workflow wartet auf eine ausdrückliche Schrittfreigabe.';
  if (workflow.pauseReason === 'manual') return workflow.startError?.message ?? 'Workflow wartet auf Bestätigung eines manuellen Schritts.';
  if (workflow.pauseReason === 'review') return workflow.startError?.message ?? 'Agentenlauf prüfen; ein erneuter Start kann eine Aktion wiederholen.';
  if (workflow.pauseReason === 'wireframe') return 'Wireframe zur aktiven Karte im Designbereich speichern und aktuell freigeben. Danach Workflow und Queue bewusst fortsetzen.';
  return 'Aktiven Workflow prüfen und ausdrücklich fortsetzen.';
}

/** Explicit project queue. Restart and any uncertain outcome leave it paused. */
export class ProjectQueueEngine {
  private readonly pumping = new Set<string>();
  private readonly postChecks = new Set<string>();
  private readonly qaChecks = new Set<string>();
  private disposed = false;
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly deadlineTimers = new Map<string, ReturnType<typeof setTimeout>>();
  constructor(private readonly store: StudioStore, private readonly workflows: WorkflowEngine,
    private readonly deviceOnline: () => boolean = () => true,
    private readonly postCheck: typeof testCompletedQueueCard = testCompletedQueueCard,
    private readonly autoQaCheck: (store: StudioStore, projectId: string, workflowId: string, cardId: string) => Promise<void>
      = async () => { throw new Error('Automatic browser QA runner is unavailable.'); },
    private readonly deadlineRunner?: Pick<SessionRunner, 'hasLiveProcess' | 'stop'>) {}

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
      if (current.activeWorkflowId) {
        const active = this.store.workflow(current.activeWorkflowId);
        if (this.store.db.prepare(`SELECT 1 FROM (${limitedWorkflows}) WHERE id = ?`).get(active.id))
          throw new Error('Die aktive Karte wartet auf das Ende des Nutzungslimits. Setze zuerst diese Karte fort.');
        const canDefer = current.continueBlocked === true && active.state === 'paused'
          && ['approval', 'manual', 'review', 'wireframe'].includes(active.pauseReason ?? '')
          && !this.store.activeSessionForProject(input.projectId);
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
          current.activeWorkflowId || !this.deadlineRunner || this.disposed)
          throw Error('A stop request requires a new time-limited local queue activation.');
        grant = this.store.db.transaction(() => {
          start();
          return newDeadlineStop(this.store, template, input.runUntil!);
        }).immediate();
      } else start();
      this.scheduleDeadline(input.projectId, grant);
      this.pump(input.projectId);
      return this.store.projectQueue(input.projectId);
    }
    if (input.state !== 'paused' && input.state !== 'off') throw new Error('Ungültiger Warteschlangen-Status.');
    this.clearLaunchRetry(input.projectId);
    this.clearDeadline(input.projectId);
    this.store.saveProjectQueue({ projectId: input.projectId, state: input.state, templateWorkflowId, activeWorkflowId: current.activeWorkflowId,
      pauseReason: input.state === 'paused' ? 'Vom Nutzer pausiert; aktiven Workflow vor Fortsetzung prüfen.' : null, runUntil: input.state === 'off' ? null : undefined });
    if (current.activeWorkflowId) {
      const active = this.store.workflow(current.activeWorkflowId);
      if (active.state === 'running') this.workflows.setState({ id: active.id, state: 'paused' });
    }
    return this.store.projectQueue(input.projectId);
  }

  onSessionFinished(session: Session): void {
    const current = this.store.projectQueue(session.projectId);
    const linked = this.store.workflowForSession(session.id);
    if (current.state === 'running' && current.autoTest && linked && current.activeWorkflowId === linked.id
      && this.store.workflow(linked.id).state === 'done' && !this.postChecks.has(session.projectId)) {
      const reason = teamCoordinationBlocker(this.store, linked.cardId, session.id);
      if (reason) { this.pause(session.projectId, reason, linked.id); return; }
      const activation = this.store.db.prepare(`SELECT id FROM queue_activations
        WHERE project_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1`)
        .get(session.projectId) as { id: string } | undefined;
      this.postChecks.add(session.projectId);
      void this.postCheck(this.store, session.projectId, linked.id, linked.cardId).then(
        () => { this.postChecks.delete(session.projectId); if (!this.disposed) this.pump(session.projectId); },
        (error: unknown) => {
          this.postChecks.delete(session.projectId);
          if (this.disposed) return;
          const running = this.store.projectQueue(session.projectId);
          const active = this.store.db.prepare(`SELECT id FROM queue_activations
            WHERE project_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1`)
            .get(session.projectId) as { id: string } | undefined;
          if (running.state === 'running' && running.activeWorkflowId === linked.id && active?.id === activation?.id)
            this.pause(session.projectId, `Automatischer Kartentest angehalten: ${error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300)}. Test- und Git-Stand prüfen; Queue bewusst fortsetzen.`);
          else this.pump(session.projectId);
        },
      );
      return;
    }
    if (current.state === 'running' && linked && current.activeWorkflowId === linked.id
      && this.store.db.prepare(`SELECT 1 FROM (${limitedWorkflows}) WHERE id = ?`).get(linked.id)) {
      this.pauseForLimit(current, session.id);
      return;
    }
    if (current.state === 'running' && current.activeWorkflowId === this.store.workflowForSession(session.id)?.id) {
      const repeated = detectQueueFailureLoop(this.store, session.projectId);
      if (repeated?.sessionIds[0] === session.id) {
        this.pause(session.projectId, `Drei aufeinanderfolgende Queue-Agentenläufe scheiterten mit demselben Fehler (Exit-Code ${repeated.exitCode}). Letzter Fehler: ${repeated.excerpt}. Prüfe die drei Verläufe und setze die Warteschlange erst bewusst fort.`);
        return;
      }
    }
    this.pump(session.projectId);
  }

  /** The card is neither failed nor blocked. What was agreed about the end of this queue still counts. */
  private pauseForLimit(current: ProjectQueue, sessionId: string): void {
    const resumeAt = limitWait(this.store.db, sessionId)?.resumeAt;
    const reason = current.requestStopAtDeadline
      ? 'Die Zusage, den Agenten zur Endzeit zu stoppen, endet mit dieser Pause. Starte die Warteschlange deshalb selbst neu.'
      : resumeAt && current.runUntil && Date.parse(current.runUntil) <= Date.parse(resumeAt)
        ? 'Die Endzeit der Warteschlange liegt vor dem Ende des Limits. Starte sie danach selbst neu.' : null;
    if (reason && resumeAt) askAboutLimitWait(this.store.db, sessionId, 'blocked', reason);
    this.pause(current.projectId, reason ? QUEUE_AT_LIMIT + reason : QUEUE_LIMIT_PAUSE);
  }

  /** The card of this queue goes on after the usage limit. Any other pause stays the decision of the person. */
  continueAfterLimit(projectId: string): void {
    const queue = this.store.projectQueue(projectId);
    if (queue.state !== 'paused' || queue.pauseReason !== QUEUE_LIMIT_PAUSE || !queue.activeWorkflowId
      || this.store.workflow(queue.activeWorkflowId).state !== 'running') return;
    try { this.setState({ projectId, state: 'running' }); }
    catch (error) { this.pause(projectId, `Die Karte arbeitet weiter, die Warteschlange nicht: ${error instanceof Error ? error.message : String(error)}`); }
  }

  onBoardChanged(projectId: string): void { this.pump(projectId); }

  /** Call when a slot became free or a limit changed. Work goes on in the order in which it began to wait. */
  resumeWaiting(): void {
    if (this.disposed) return;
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
    if (completedWorkflowId && queue.activeWorkflowId !== completedWorkflowId) return;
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
    const activeId = current.activeWorkflowId;
    let sessionId: string | undefined;
    if (activeId) {
      const linked = this.store.db.prepare(`SELECT 1 FROM queue_runs q JOIN workflows w ON w.id=q.workflow_id
        WHERE q.project_id=? AND w.project_id=q.project_id AND q.workflow_id=?`).get(projectId, activeId);
      if (!linked) {
        this.pause(projectId, 'Zuordnung des Queue-Workflows fehlt. Kein Agentenstopp angefordert.', activeId);
        return true;
      }
      const workflow = this.store.workflow(activeId);
      if (workflow.state === 'running') {
        if (current.requestStopAtDeadline && !unbound && deadline !== null && Number.isFinite(deadline)) {
          try { sessionId = deadlineStopTarget(this.store, projectId, workflow); }
          catch { /* Missing provenance: pause scheduling only. */ }
        }
        // Block advancement before any request to the agent. Do not use the generic workflow stop.
        this.store.setWorkflowState(activeId, 'paused');
      }
    }
    const reason = deadline === null ? 'Freigegebene Queue-Endzeit fehlt.'
      : !Number.isFinite(deadline) ? 'Gespeicherte Queue-Endzeit ist ungültig.'
        : unbound ? 'Queue-Endzeit stimmt nicht mit dem freigegebenen Start überein.'
          : `Queue-Endzeit ${new Date(deadline).toLocaleString('de-DE')} erreicht.`;
    let outcome = this.store.queueDeadlineStops.has(projectId)
      ? 'Kein eindeutig zugeordneter laufender Agent. Kein Stopp angefordert.'
      : 'Ein bereits laufender Agent darf seinen Schritt beenden.';
    this.clearDeadline(projectId);
    if (sessionId && this.deadlineRunner) {
      try {
        if (this.deadlineRunner.hasLiveProcess(sessionId)) {
          this.deadlineRunner.stop(sessionId);
          outcome = 'Stopp des Queue-Agenten angefordert. Das Prozessende ist noch nicht bestätigt.';
        }
      } catch { outcome = 'Stopp des Queue-Agenten konnte nicht bestätigt werden. Sitzung prüfen.'; }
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
    const queue = this.store.projectQueue(projectId);
    this.store.saveProjectQueue({ projectId, state: 'running', templateWorkflowId: queue.templateWorkflowId, activeWorkflowId: workflowId,
      pauseReason: `CLI-Start vor Prozessbeginn fehlgeschlagen (${attemptCount}/${RETRY_DELAYS_MS.length} automatische Wiederholungen). Nächster Versuch ${new Date(retryAt).toLocaleTimeString('de-DE')}. ${error.message.slice(0, 240)}` });
    const old = this.retryTimers.get(projectId);
    if (old) clearTimeout(old);
    this.retryTimers.set(projectId, setTimeout(() => { this.retryTimers.delete(projectId); this.pump(projectId); }, delay));
  }

  private pump(projectId: string): void {
    if (this.disposed || this.pumping.has(projectId) || this.postChecks.has(projectId) || this.qaChecks.has(projectId)
      || this.store.projectQueue(projectId).state !== 'running') return;
    if (this.deadlineReached(projectId)) return;
    if (projectPauseRequested(this.store, projectId)) {
      this.pause(projectId, 'Projektweite sichere Pause angefordert. Queue nach Prüfung bewusst fortsetzen.');
      return;
    }
    if (!this.deviceOnline()) { this.pauseForConnectionLoss(projectId); return; }
    this.pumping.add(projectId);
    let waiting = false;
    try {
      for (let pass = 0; pass < 50; pass += 1) {
        if (this.deadlineReached(projectId)) return;
        if (!this.deviceOnline()) { this.pauseForConnectionLoss(projectId); return; }
        if (projectPauseRequested(this.store, projectId)) {
          this.pause(projectId, 'Projektweite sichere Pause angefordert. Queue nach Prüfung bewusst fortsetzen.');
          return;
        }
        const queue = this.store.projectQueue(projectId);
        if (queue.state !== 'running' || !queue.templateWorkflowId) return;
        if (queue.activeWorkflowId) {
          let active = this.store.workflow(queue.activeWorkflowId);
          if (active.state === 'done' && this.store.queueLaunchRetry(projectId)) this.clearLaunchRetry(projectId);
          if (active.state === 'running') {
            if (this.store.queueLaunchRetry(projectId)) {
              this.clearLaunchRetry(projectId);
              this.store.saveProjectQueue({ projectId, state: 'running', templateWorkflowId: queue.templateWorkflowId, activeWorkflowId: active.id, pauseReason: null });
            }
            return;
          }
          const retry = this.store.queueLaunchRetry(projectId);
          if (retry?.workflowId === active.id && active.state === 'paused') {
            const remaining = Date.parse(retry.retryAt) - Date.now();
            if (remaining > 0) return;
            if (this.store.activeSessionForProject(projectId)) { this.pause(projectId, 'CLI-Startwiederholung abgebrochen: Im Projekt läuft bereits ein Agent. Ablauf prüfen.'); return; }
            try { this.workflows.setState({ id: active.id, state: 'running' }); }
            catch (error) {
              if (error instanceof AgentSpawnError) this.scheduleLaunchRetry(projectId, active.id, error);
              else this.pause(projectId, `Workflow-Start fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}`);
              return;
            }
            this.clearLaunchRetry(projectId);
            this.store.saveProjectQueue({ projectId, state: 'running', templateWorkflowId: queue.templateWorkflowId, activeWorkflowId: active.id, pauseReason: null });
            active = this.store.workflow(active.id);
            if (active.state === 'running') return;
          }
          if (active.state === 'paused' || active.state === 'draft') {
            if (active.state === 'paused' && queue.continueBlocked === true
              && ['approval', 'manual', 'review', 'wireframe'].includes(active.pauseReason ?? '')
              && !this.store.activeSessionForProject(projectId)) {
              this.store.skipBlockedQueueCard({ projectId, workflowId: active.id });
              continue;
            }
            this.pause(projectId, pauseMessage(active)); return;
          }
          if (active.currentStep < active.steps.length) { this.pause(projectId, 'Aktiver Workflow wurde vorzeitig als erledigt markiert; bitte prüfen.'); return; }
          // Recheck the claimed workflow after asynchronous tests or QA, even if a newer direct session exists.
          const last = this.store.db.prepare(`SELECT card_id, session_id FROM workflow_progress WHERE workflow_id = ?
            AND state = 'complete' AND session_id IS NOT NULL ORDER BY step_index DESC LIMIT 1`).get(active.id) as
              { card_id: string; session_id: string } | undefined;
          const reason = basisWorkflowBlocker(this.store, active.id) ??
            (last && teamCoordinationBlocker(this.store, last.card_id, last.session_id));
          if (reason) { this.pause(projectId, reason, active.id); return; }
          if (queue.autoTest) {
            const approved = this.store.db.prepare('SELECT auto_test_script_hash AS hash FROM project_queues WHERE project_id = ?')
              .get(projectId) as { hash: string | null } | undefined;
            const cardId = active.cardIds[0];
            const test = cardId ? integrationEvidence(this.store, cardId).test : null;
            if (!approved?.hash || test?.state !== 'passed' || !test.current || test.scriptHash !== approved.hash
              || !queueTestMatchesActiveStart(this.store, projectId, test)) {
              this.pause(projectId, 'Automatischer npm-Test für die abgeschlossene Karte fehlt, ist fehlgeschlagen oder passt nicht mehr zum freigegebenen Skript- und Git-Stand. Karte und Testbeleg prüfen; danach Test erneut ausführen oder die Einstellung bewusst ausschalten.');
              return;
            }
          }
          if (queue.autoQa) {
            const cardId = active.cardIds[0];
            if (!queue.autoTest || !cardId) {
              this.pause(projectId, 'Automatische Browser-QA braucht einen freigegebenen npm-Test und eine aktive Karte.');
              return;
            }
            if (!queueAutoQaCurrent(this.store, projectId, active.id, cardId)) {
              if (queueAutoQaSuperseded(this.store, projectId, cardId)) {
                this.pause(projectId, 'Ein neuerer Browser-QA-Bericht liegt nach dem automatischen Beleg vor. Bericht und Karte prüfen; Queue bewusst erneut freigeben.');
                return;
              }
              const activation = this.store.db.prepare(`SELECT id FROM queue_activations
                WHERE project_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1`)
                .get(projectId) as { id: string } | undefined;
              if (!activation) { this.pause(projectId, 'Queue-Startbeleg für Browser-QA fehlt.'); return; }
              this.store.saveProjectQueue({ projectId, state: 'running', templateWorkflowId: queue.templateWorkflowId,
                activeWorkflowId: active.id, pauseReason: 'Automatische Browser-QA prüft die lokale Karten-Vorschau.' });
              this.qaChecks.add(projectId);
              void this.autoQaCheck(this.store, projectId, active.id, cardId).then(
                () => { this.qaChecks.delete(projectId); if (!this.disposed) this.pump(projectId); },
                (error: unknown) => {
                  this.qaChecks.delete(projectId);
                  if (this.disposed) return;
                  const current = this.store.db.prepare(`SELECT id FROM queue_activations
                    WHERE project_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1`)
                    .get(projectId) as { id: string } | undefined;
                  const running = this.store.projectQueue(projectId);
                  if (current?.id === activation.id && running.state === 'running' && running.activeWorkflowId === active.id)
                    this.pause(projectId, `Automatische Browser-QA angehalten: ${error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300)}. Bericht und Vorschau prüfen; Queue bewusst fortsetzen.`);
                  else this.pump(projectId);
                },
              );
              return;
            }
          }
          this.store.saveProjectQueue({ projectId, state: 'running', templateWorkflowId: queue.templateWorkflowId, activeWorkflowId: null, pauseReason: null });
        }
        if (this.store.activeSessionForProject(projectId)) return;
        const next = this.store.nextQueueCard(projectId);
        if (!next) return; // Running but idle: newly created To-Do cards can be picked up.
        const gate = cardRunGate(this.store, next.id);
        if (gate.dependencies.some((item) => item.status === 'blocked')) {
          this.pause(projectId, gate.blockers.join(' '));
          return;
        }
        const gitBlockers = queueUnintegratedDependencies(this.store, next.id);
        if (gitBlockers.length) {
          if (queueCanWaitForAutomaticIntegration(this.store, projectId, next.id)) {
            this.store.saveProjectQueue({ projectId, state: 'running', templateWorkflowId: queue.templateWorkflowId,
              activeWorkflowId: null, pauseReason: WAITING_GIT_INTEGRATION });
            return;
          }
          this.pause(projectId, `${gitBlockers.join(' ')} Danach Queue bewusst fortsetzen; unabhängige Karten können mit der gesonderten Fortsetzungsoption weiterlaufen.`);
          return;
        }
        const slot = this.store.workflow(queue.templateWorkflowId).steps[0]?.agentId
          ? waitForSlot(this.store.db, { projectId }, gate) : null;
        if (slot) {
          waiting = true;
          if (queue.pauseReason !== SLOT_WAIT_TEXT[slot]) this.store.saveProjectQueue({ projectId, state: 'running',
            templateWorkflowId: queue.templateWorkflowId, activeWorkflowId: null, pauseReason: SLOT_WAIT_TEXT[slot] });
          return;
        }
        const flow = this.store.claimQueueCard(projectId, next.id, queue.templateWorkflowId);
        passSlotTurn(this.store.db, projectId, flow.id);
        const grant = currentDeadlineStop(this.store, projectId);
        if (grant) grant.claim = { workflowId: flow.id, cardId: next.id, steps: JSON.stringify(flow.steps) };
        try { this.workflows.setState({ id: flow.id, state: 'running' }); }
        catch (error) {
          if (error instanceof AgentSpawnError) this.scheduleLaunchRetry(projectId, flow.id, error);
          else this.pause(projectId, `Workflow-Start fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}`);
          return;
        }
        const started = this.store.workflow(flow.id);
        if (started.state === 'paused') {
          if (queue.continueBlocked === true && ['approval', 'manual', 'review', 'wireframe'].includes(started.pauseReason ?? '')
            && !this.store.activeSessionForProject(projectId)) {
            this.store.skipBlockedQueueCard({ projectId, workflowId: started.id });
            continue;
          }
          this.pause(projectId, pauseMessage(started)); return;
        }
        if (started.state === 'running') return;
        // A route can finish synchronously only when it has no agent work.
      }
      this.pause(projectId, 'Queue hat 50 sofortige Übergänge erreicht. Ergebnisse prüfen und bewusst fortsetzen.');
    } catch (error) {
      this.pause(projectId, `Warteschlange angehalten: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.pumping.delete(projectId);
      if (!waiting) this.leaveLine(projectId);
    }
  }

  private leaveLine(projectId: string): void {
    leaveSlotLine(this.store.db, { projectId });
    const queue = this.store.projectQueue(projectId);
    // Nothing waits any more, for example because the last card was moved away.
    if (queue.state === 'running' && Object.values(SLOT_WAIT_TEXT).includes(queue.pauseReason ?? ''))
      this.store.saveProjectQueue({ projectId, state: 'running', templateWorkflowId: queue.templateWorkflowId,
        activeWorkflowId: queue.activeWorkflowId, pauseReason: null });
  }
}
