import { randomUUID } from 'node:crypto';
import type { ProjectCheckConfig, ProjectCheckReport, ProjectCheckRequest, ProjectCheckScope, ProjectCheckView } from '../shared/project-check';
import { isTeamSilence } from '../shared/team-outage';
import { canAdvise } from './advice-call';
import { SlowGit } from './git-defaults';
import { askAgent } from './manager-call';
import { withModelCalls } from './model-calls';
import type { createProjectCheckBoard, ProjectCheckBoard } from './project-check-board';
import { assessCheck, checkedConfig, checkedScope, CheckProblem, designCheck, fingerprint, profileKey, projectTarget } from './project-check-protocol';
import { repairText } from './project-check-repair';
import { ReserveError } from './usage-reserve';
import { createSiteChecks } from './project-check-site';
import { listProjectCheckStudios, runStudioProjectCheck } from './project-check-studio';
import type { StudioStore } from './store';
import { patiently } from './team-patience';
import { executePlanner } from './workflow-planner';

type RecordState = Omit<ProjectCheckView, 'profiles' | 'targets' | 'canRepair'> & { basis?: string; batch: string };
type Board = ReturnType<typeof createProjectCheckBoard>;
type Ports = {
  list: typeof listProjectCheckStudios;
  play: typeof runStudioProjectCheck;
  execute: typeof executePlanner;
};
type Active = { scope: ProjectCheckScope; controller: AbortController; state: RecordState; superseded?: boolean };
const first = (key: string): RecordState => ({ phase: 'idle', calls: 0, message: '', history: [],
  revision: fingerprint(['empty', key]), batch: '' });
const stale = () => new CheckProblem('Die Prüfung hat sich geändert. Bitte nochmals öffnen.');
const noBudget = () => new CheckProblem('Das Prüfbudget ist verbraucht. Für eine neue Runde bitte erneut bestätigen.');
const notReady = () => new CheckProblem('Projekt oder Berechtigung geändert. Bitte den aktuellen Stand erneut prüfen.');
/** Silence is no answer: neither the project nor the access has changed. */
const silent = (error: unknown) => error instanceof SlowGit || isTeamSilence(error);
const canRepeat = (state: RecordState, config: ProjectCheckConfig) =>
  state.history.length < config.maxRounds && state.calls < config.maxCalls;

const changedVersion = 'Neuer Projektstand. Die Messung gilt für den vorherigen Stand.';
function previousRepair(history: ProjectCheckReport[]) {
  const failedStep = (r: ProjectCheckReport) => r.steps?.[r.observations.findIndex(o => o.status === 'fail')];
  const failed = failedStep(history[0]!);
  if (!failed) return;
  return history.slice(1).find(r => {
    const other = failedStep(r);
    return r.repair && other?.action === failed.action && other.target === failed.target && other.expected === failed.expected;
  })?.repair;
}

/** Device-local. Access to a team check, including its history, always requires the original confirmed membership. */
export class ProjectChecks {
  private readonly active = new Map<string, Active>();
  private readonly watching = new Map<string, ProjectCheckScope>();
  private readonly ports: Ports;
  private readonly site: ReturnType<typeof createSiteChecks>;
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;
  private polling = false;

  constructor(private store: StudioStore, private board: Board, private writerDirectory: string, ports: Partial<Ports> = {}) {
    this.site = createSiteChecks(store);
    this.ports = { list: listProjectCheckStudios, play: runStudioProjectCheck, execute: executePlanner, ...ports };
    store.db.exec(`CREATE TABLE IF NOT EXISTS project_acceptance (
      owner_key TEXT PRIMARY KEY, local_project TEXT REFERENCES projects(id) ON DELETE CASCADE,
      record_json TEXT NOT NULL
    )`);
  }

  private read(key: string) {
    const row = this.store.db.prepare('SELECT record_json FROM project_acceptance WHERE owner_key=?').get(key) as { record_json: string } | undefined;
    const state: RecordState = row ? JSON.parse(row.record_json) : first(key);
    if (state.config?.target.kind === 'studio') state.config.automatic = false;
    if (['checking', 'planning', 'waiting'].includes(state.phase) && !this.active.has(key) && !this.watching.has(key)) {
      state.phase = 'stopped';
      this.disarm(state);
      state.message = 'Prüfung unterbrochen. Zum Fortsetzen bitte erneut bestätigen.';
    }
    return state;
  }

  private disarm(state: RecordState) {
    if (state.config) state.config = { ...state.config, automatic: false, repair: false };
  }

  private write(scope: ProjectCheckScope, state: RecordState, checkpoint = false) {
    // A user must be able to stop the same running job even while we persist its charge or result.
    if (!checkpoint) state.revision = randomUUID();
    this.store.db.prepare(`INSERT INTO project_acceptance(owner_key,local_project,record_json) VALUES(?,?,?)
      ON CONFLICT(owner_key) DO UPDATE SET record_json=excluded.record_json`)
      .run(fingerprint(scope), scope.workspaceId ? null : scope.projectId, JSON.stringify(state));
  }

  private profiles() {
    return this.store.agents().filter(agent => !agent.removed && canAdvise(agent)).map(agent =>
      ({ agent, id: profileKey(agent), name: [agent.name, agent.model].filter(Boolean).join(' · ') }));
  }

  private agent(config: ProjectCheckConfig) {
    const current = this.profiles().find(p => p.id === config.agentId);
    if (!current) throw new CheckProblem('Das Prüfprofil hat sich geändert. Bitte erneut auswählen.');
    return current.agent;
  }

  private async current(scope: ProjectCheckScope, key: string, job: Active, basis: string,
    allowOldMeasurement = false, repairId?: string) {
    const board = await this.board.read(scope, repairId);
    if (this.closed || this.active.get(key) !== job || job.controller.signal.aborted) throw stale();
    if (board.paused) throw notReady();
    if (board.key !== basis) job.superseded = true;
    if (job.superseded && !allowOldMeasurement) throw notReady();
    return board;
  }

  private async confirmSite(scope: ProjectCheckScope, job: Active) {
    const target = job.state.config?.target;
    if (target?.kind !== 'site') return;
    const available = await this.site.targets(scope, job.controller.signal);
    if (!available.some(t => t.id === target.id && t.name === target.name)) throw notReady();
  }

  private async publish(scope: ProjectCheckScope, key: string, job: Active, basis: string) {
    const report = job.state.history[0];
    if (!report || report.superseded || report.repair || job.state.basis !== basis) throw stale();
    const text = repairText(report, job.state.config?.language);
    const previous = previousRepair(job.state.history);
    await this.confirmSite(scope, job);
    const board = await patiently(() => this.current(scope, key, job, basis, false, previous?.id), job.controller.signal, silent);
    if (!board.canRepair) throw notReady();
    if (previous && board.repairPending?.(previous.id) !== false) {
      report.repair = previous;
      return;
    }
    const id = fingerprint([key, job.state.batch, report.at]);
    const created = await this.board.repair(scope, basis, text.title, text.description, id,
      () => !this.closed && !job.controller.signal.aborted && this.active.get(key) === job);
    if (this.active.get(key) !== job) return;
    report.repair = created;
  }

  private async work(scope: ProjectCheckScope, key: string, job: Active, action: 'plan' | 'run' | 'repair', config: ProjectCheckConfig, basis: string) {
    const { state, controller } = job, { signal } = controller;
    // Asked before every paid call and before a result counts. Silence only makes the check wait.
    const current = (allowOldMeasurement = false) => patiently(() => this.current(scope, key, job, basis, allowOldMeasurement), signal, silent);
    const ask = async (schema: object, prompt: string) => {
      await current();
      const agent = this.agent(config);
      if (state.calls >= config.maxCalls) throw noBudget();
      state.calls++;
      this.write(scope, state, true);
      // The usage ledger references local projects. A remote ID must never debit a same-named local entry.
      try {
        return await withModelCalls(this.store.db, 'projectCheck', scope.workspaceId ? undefined : scope, () =>
          askAgent(agent, { model: agent.model, effort: null }, schema, prompt,
            invocation => this.ports.execute({ ...invocation, signal })));
      } catch (error) {
        // The reserve check refused the launch. No model was contacted.
        if (error instanceof ReserveError && this.active.get(key) === job && !signal.aborted) {
          state.calls--;
          this.write(scope, state, true);
        }
        throw error;
      }
    };
    // Do not continue a long external probe on a stale permission, paused board or switched account. Silence says none of that.
    let validating = false;
    const guard = setInterval(() => {
      if (validating || signal.aborted) return;
      validating = true;
      void this.current(scope, key, job, basis, action === 'run').then(() => this.agent(config))
        .catch(error => { if (!silent(error)) controller.abort(); }).finally(() => { validating = false; });
    }, 12_000);
    guard.unref();
    try {
      const board = await current();
      if (action === 'plan') {
        const steps = await designCheck(config, board, ask);
        await current();
        this.agent(config);
        state.config = { ...config, steps };
        state.phase = 'ready';
      } else {
        if (action === 'run') {
          this.agent(config);
          await this.confirmSite(scope, job);
          const observed = config.target.kind === 'studio'
            ? await this.ports.play(config.target, config.steps, signal, this.writerDirectory)
            : config.target.kind === 'site' ? await this.site.run(scope, config.target, config.steps, signal) : undefined;
          // A different accepted card changes the version, not the viewer's rights.
          // Keep the readings private and tied to the snapshot in which they were taken.
          await current(true);
          let readings: Awaited<ReturnType<typeof assessCheck>> | undefined;
          let analysisMissing = false;
          let analysisError: unknown;
          let result: Awaited<ReturnType<typeof assessCheck>>;
          try {
            result = await assessCheck(config, board, observed, ask, data => { readings = data; });
          } catch (error) {
            if (!readings) throw error;
            analysisMissing = true;
            analysisError = error;
            result = readings;
          }
          await current(true);
          this.agent(config);
          if (!job.superseded) await this.confirmSite(scope, job);
          if (this.active.get(key) !== job || signal.aborted) throw stale();
          const report: ProjectCheckReport = { ...result, steps: config.steps, target: config.target, at: Date.now(),
            ...(analysisMissing && { analysisMissing: true }), ...(job.superseded && { superseded: true }) };
          state.history.unshift(report);
          state.basis = basis;
          this.write(scope, state, true);
          if (job.superseded) {
            state.message = changedVersion;
            state.phase = 'untested';
            if (config.automatic && canRepeat(state, config)) {
              state.phase = 'waiting';
              this.watch(key, scope);
            } else this.disarm(state);
            return;
          }
          if (analysisMissing) throw analysisError;
        }
        const report = state.history[0]!;
        if (action === 'repair' || (report.phase === 'failed' && config.repair))
          await this.publish(scope, key, job, basis);
        if (this.active.get(key) !== job) return;
        state.phase = report.phase;
        if (action !== 'repair' && config.automatic && canRepeat(state, config) && report.phase !== 'untested') {
          state.phase = 'waiting';
          state.message = 'Wartet auf eine neue Übernahme ins Projekt.';
          this.watch(key, scope);
        } else this.disarm(state);
      }
    } catch (error) {
      if (this.active.get(key) !== job) return;
      this.disarm(state);
      state.phase = 'error';
      state.message = error instanceof CheckProblem || error instanceof ReserveError ? error.message :
        action === 'repair' || (config.repair && state.history[0]?.phase === 'failed' && state.basis === basis)
          ? 'Nacharbeit nicht bestätigt. Bitte das Board vor einem erneuten Versuch prüfen.'
          : error instanceof SlowGit ? error.message
          : isTeamSilence(error) ? 'Prüfung unterbrochen. Der Teamserver hat zu lange nicht geantwortet.'
          : 'Prüfung unterbrochen. Bitte Profil, Berechtigung und Testziel prüfen.';
    } finally {
      clearInterval(guard);
      if (!this.closed && this.active.get(key) === job) {
        this.active.delete(key);
        this.write(scope, state);
      }
    }
  }

  private begin(scope: ProjectCheckScope, key: string, state: RecordState, board: ProjectCheckBoard,
    config: ProjectCheckConfig, action: 'plan' | 'run' | 'repair') {
    if (this.closed || this.active.has(key)) throw stale();
    if (board.paused || ((action === 'repair' || config.repair) && !board.canRepair)) throw notReady();
    if (action !== 'repair') {
      this.agent(config);
      if (!canRepeat(state, config)) throw noBudget();
    }
    this.watching.delete(key);
    state.phase = action === 'plan' ? 'planning' : 'checking';
    state.config = config;
    state.message = '';
    this.write(scope, state);
    const job = { state, scope, controller: new AbortController() };
    this.active.set(key, job);
    void this.work(scope, key, job, action, config, board.key).catch(() => {
      if (this.active.get(key) === job) this.active.delete(key);
    });
  }

  private stop(scope: ProjectCheckScope, key: string, state: RecordState) {
    this.watching.delete(key);
    this.active.get(key)?.controller.abort();
    this.active.delete(key);
    this.disarm(state);
    state.phase = 'stopped';
    state.message = state.config?.target.kind === 'studio'
      ? 'Stopp angefordert. Bitte prüfen, ob die Testkopie in Studio wieder im Bearbeitungsmodus ist.'
      : 'Prüfung und automatische Wiederholung gestoppt.';
    this.write(scope, state);
  }

  async request(input: ProjectCheckRequest): Promise<ProjectCheckView> {
    const requested = checkedScope(input?.scope);
    const board = await this.board.read(requested).catch((error: unknown) => {
      // Whoever has seen a check knows its revision and may end it, also while the team server does not answer.
      if (input.action === 'stop') for (const key of [...this.active.keys(), ...this.watching.keys()]) {
        const state = this.read(key);
        if (state.revision === input.revision) this.stop(this.active.get(key)?.scope ?? this.watching.get(key)!, key, state);
      }
      throw error;
    });
    const scope = board.binding ? { ...requested, binding: board.binding } : requested;
    const key = fingerprint(scope);
    const targets: ProjectCheckConfig['target'][] = [];
    if (input.action === 'targets') {
      const signal = AbortSignal.timeout(20_000);
      const results = await Promise.allSettled([this.ports.list(signal), this.site.targets(scope, signal)]);
      for (const result of results) if (result.status === 'fulfilled') targets.push(...result.value);
      if (results.every(r => r.status === 'rejected')) throw new CheckProblem('Testziele sind gerade nicht erreichbar.');
      await this.board.read(scope);
    }
    const state = this.read(key);
    if (this.closed) throw stale();
    if (state.history[0] && state.basis !== board.key) state.history[0].superseded = true;
    if (input.action !== 'view' && input.action !== 'targets') {
      if (input.revision !== state.revision) throw stale();
      if (input.action === 'stop') this.stop(scope, key, state);
      else if (input.action === 'retry' || input.action === 'repair') {
        if (!state.config?.steps.length || !state.history.length) throw stale();
        if (input.action === 'retry' && state.config.steps.some(step => step.manual))
          throw new CheckProblem('Bitte die eigenen Beobachtungen erneut bestätigen.');
        if (input.action === 'repair' && (state.basis !== board.key || state.history[0]?.superseded || state.history[0]?.phase !== 'failed' || state.history[0]?.repair)) throw notReady();
        this.begin(scope, key, state, board, state.config, input.action === 'repair' ? 'repair' : 'run');
      } else if (input.action === 'plan' || input.action === 'run') {
        const config = checkedConfig(input.config, input.action === 'plan');
        const drafted = state.phase === 'ready' && state.config?.agentId === config.agentId && state.config.goal === config.goal;
        if (input.action === 'plan' || !drafted) Object.assign(state, first(key), { basis: undefined, batch: randomUUID() });
        this.begin(scope, key, state, board, config, input.action);
      } else throw stale();
    }
    const selected = state.config?.target;
    if (selected && selected.kind !== 'project' && input.action !== 'targets') targets.push(selected);
    return { phase: state.phase, calls: state.calls, message: state.message, history: state.history, revision: state.revision,
      config: state.config, canRepair: board.canRepair, targets: [projectTarget, ...targets],
      profiles: this.profiles().map(({ id, name }) => ({ id, name })) };
  }

  private watch(key: string, scope: ProjectCheckScope) {
    this.watching.set(key, scope);
    this.timer ??= setInterval(() => { void this.refresh().catch(() => this.watching.clear()); }, 30_000);
    this.timer.unref();
  }

  async refresh() {
    if (this.closed || this.polling) return;
    this.polling = true;
    try {
      for (const [key, scope] of [...this.watching]) {
        const state = this.read(key);
        try {
          const repairId = state.history[0]?.repair?.id;
          const board = await this.board.read(scope, repairId);
          if (this.closed || !this.watching.has(key) || this.read(key).revision !== state.revision) continue;
          if (!state.config?.automatic || board.paused) throw notReady();
          this.agent(state.config);
          if (repairId && board.repairPending?.(repairId) !== false) continue;
          if (state.basis !== board.key) this.begin(scope, key, state, board, state.config, 'run');
        } catch (error) {
          if (!silent(error) && !this.closed && this.watching.has(key) && this.read(key).revision === state.revision) {
            this.watching.delete(key);
            this.disarm(state);
            state.phase = 'stopped';
            state.message = 'Automatik pausiert. Bitte Rechte und Projektstand erneut prüfen.';
            this.write(scope, state);
          }
        }
      }
    } finally {
      this.polling = false;
      if (!this.watching.size) { clearInterval(this.timer); this.timer = undefined; }
    }
  }

  /** A disconnected device must not finish a queued review in another member's session. */
  connectionChanged(workspaceId: string) {
    for (const [key, job] of this.active) {
      if (job.scope.workspaceId !== workspaceId) continue;
      this.active.delete(key);
      job.controller.abort();
    }
    for (const [key, scope] of this.watching)
      if (scope.workspaceId === workspaceId) this.watching.delete(key);
    // read() exposes the stored interruption as stopped; no stale account data is rewritten here.
  }

  dispose() {
    this.closed = true;
    clearInterval(this.timer);
    this.watching.clear();
    for (const job of this.active.values()) job.controller.abort();
    this.active.clear();
  }
}
