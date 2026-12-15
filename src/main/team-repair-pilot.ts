import type { AgentPreset, StudioAPI } from '../shared/types';
import type { RepairActivity, RepairAuthorization, RepairScope, RepairStatus, RepairView, RepairWindow } from '../shared/team-repair';
import { REPAIR_MINUTES } from '../shared/team-repair';
import { validManagerId as uuid } from '../shared/team-manager-check-validation';
import { isVisualReviewer } from './visual-review-cli';
import { jointHash, SHA } from './team-joint-files';
import { prepareRepair, reviewRepair, writeRepair, type ReadyRepair } from './team-repair-plan';
import type { MemberCorrection, TeamMemberWorkerResult } from './team-member-worker';
import type { TeamMemberDevice } from './team-member-device';
import type { TeamRemoteClient } from './team-remote-client';

type Connection = { memberId: string; fingerprint: string };
type Job = {
  scope: RepairScope; session: Connection; controller: AbortController; activity: RepairActivity;
  groupId: string; revision: number; seal: string; pinned: string; deadline: number;
  timer?: NodeJS.Timeout;
};
type Start = (input: Parameters<StudioAPI['startTeamMemberAgent']>[0], correction: MemberCorrection,
  controller: AbortController) => Promise<TeamMemberWorkerResult>;
const invalid = 'Die Freigabe passt nicht mehr. Aktualisiere die Karte.';
const identity = (scope: RepairScope) => {
  const { workspaceId, memberId, projectId, cardId } = scope;
  if (![workspaceId, memberId, projectId, cardId].every(uuid)) throw new Error(invalid);
  return { workspaceId, memberId, projectId, cardId };
};
const key = (scope: RepairScope) => Object.values(identity(scope)).join(':');
const interruptible = (activity: RepairActivity) => ['waiting','running'].includes(activity.phase);
const active = (activity: RepairActivity) => interruptible(activity) || ['reporting','stopping'].includes(activity.phase);

/** Local consent is bound to the exact member, device checkout, preset and original result.
 * There is no persistent auto-start, queue replay, or implicit permission to share the file. */
export class TeamRepairPilot {
  private jobs = new Map<string, Job>();
  private disposed = false;

  constructor(private readonly remote: Pick<TeamRemoteClient, 'checkoutSession' | 'repairStatus' | 'reserveRepair'>,
    private readonly device: Pick<TeamMemberDevice, 'checkout' | 'deviceId'>,
    private readonly worktreeBase: string, private readonly agent: (id: string) => AgentPreset,
    private readonly start: Start) {}

  private async connect(scope: RepairScope) {
    const session = await this.remote.checkoutSession(identity(scope).workspaceId);
    if (this.disposed || session.memberId !== scope.memberId) throw new Error(invalid);
    return session;
  }

  private status(scope: RepairScope, session: Connection) {
    return this.remote.repairStatus({ ...identity(scope), action: 'inspect', deviceId: this.device.deviceId() }, session);
  }

  private view(scope: RepairScope, status: RepairStatus | null): RepairView {
    const job = this.jobs.get(key(scope));
    const activity = job?.session.memberId === scope.memberId && job.activity.permitId === status?.permitId
      ? { ...job.activity } : null;
    if (!status) return { status: null, activity };
    if (activity?.phase === 'unconfirmed' && activity.runId === status.correctionId) {
      if (status.phase === 'corrected') activity.phase = 'corrected';
      if (status.phase === 'stopped') activity.phase = 'stopped';
    }
    const { evidence: _private, ...visible } = status;
    return { status: visible, activity };
  }

  async read(scope: RepairScope): Promise<RepairView> {
    const session = await this.connect(scope);
    const status = await this.status(scope, session);
    const job = this.jobs.get(key(scope));
    if (job && job.session.fingerprint !== session.fingerprint) {
      this.cancel(job);
      this.jobs.delete(key(scope));
    }
    return this.view(scope, status);
  }

  async window(input: RepairWindow): Promise<RepairView> {
    const session = await this.connect(input);
    const { action, groupId, revision, previousId, minutes, seal } = input;
    if (!['permit','revoke'].includes(action) || !uuid(groupId) || !Number.isSafeInteger(revision) ||
      (previousId !== null && !uuid(previousId)) || typeof seal !== 'string' || !SHA.test(seal)
      || (action === 'permit' && !REPAIR_MINUTES.some(m => m === minutes))) throw new Error(invalid);
    const status = await this.remote.repairStatus({ ...identity(input), action, groupId, revision, previousId, minutes, seal }, session);
    if (action === 'revoke') {
      for (const job of this.jobs.values()) if (job.activity.permitId === previousId) this.cancel(job);
    }
    return this.view(input, status);
  }

  private settings(scope: RepairScope, agentId: string | null) {
    if (agentId !== null && (typeof agentId !== 'string' || !agentId || agentId.length > 200)) throw new Error(invalid);
    const agent = agentId ? this.agent(agentId) : null;
    if (agent && !isVisualReviewer(agent)) throw new Error('Wähle ein aktives Codex-CLI-Standardprofil ohne eigene Startoptionen.');
    const checkout = this.device.checkout(scope.workspaceId, scope.projectId, scope.memberId);
    if (!checkout) throw new Error('Richte zuerst die lokale Git-Basis ein.');
    return { agent, pinned: jointHash([agent, checkout, this.device.deviceId()]) };
  }

  async authorize(input: RepairAuthorization): Promise<RepairView> {
    const scope = identity(input);
    const { pinned, agent } = this.settings(scope, input.agentId);
    if (agent ? !input.profile || input.profile.id !== agent.id || input.profile.command !== agent.command
      || input.profile.name !== agent.name || input.profile.model !== agent.model
      || JSON.stringify(input.profile.args) !== JSON.stringify(agent.args) : input.profile !== undefined) throw new Error(invalid);
    const session = await this.connect(scope);
    const started = Date.now();
    const status = await this.status(scope, session);
    const { groupId, revision, minutes, sourceId, permitId, agentId } = input;
    if (this.disposed || !status || status.phase !== 'ready' || status.groupId !== groupId || status.revision !== revision
      || !uuid(sourceId) || sourceId !== status.localSourceId || !uuid(permitId) || permitId !== status.permitId
      || !REPAIR_MINUTES.some(m => m === minutes) || !['pending','mismatch'].includes(status.finding)) throw new Error(invalid);
    const deadline = started + Math.min(minutes * 60_000, Date.parse(status.expiresAt!) - Date.parse(status.serverTime));
    if (!(deadline > Date.now())) throw new Error(invalid);
    if ([...this.jobs.values()].some(j => active(j.activity)))
      throw new Error('Auf diesem Gerät ist bereits eine Korrektur vorgemerkt oder aktiv.');
    if (this.settings(scope, agentId).pinned !== pinned) throw new Error(invalid);
    const activity: RepairActivity = { ...scope, phase: 'waiting', sourceId, permitId, agentId, expiresAt: new Date(deadline).toISOString() };
    const job: Job = { scope, session, controller: new AbortController(), activity, deadline, pinned,
      groupId, revision, seal: status.seal };
    if (this.jobs.size >= 24) this.jobs.delete(this.jobs.keys().next().value!);
    this.jobs.set(key(scope), job);
    job.timer = setTimeout(() => this.cancel(job), deadline - Date.now());
    job.timer.unref();
    void this.poll(job);
    return this.view(scope, status);
  }

  stop(scope: RepairScope & { permitId: string }): boolean {
    const job = this.jobs.get(key(scope));
    if (!job || !interruptible(job.activity) || job.activity.permitId !== scope.permitId) return false;
    this.cancel(job);
    return true;
  }

  private cancel(job: Job) {
    if (job.activity.phase === 'waiting') job.activity.phase = 'stopped';
    if (job.activity.phase === 'running') job.activity.phase = 'stopping';
    clearTimeout(job.timer);
    job.controller.abort();
  }

  dispose() {
    this.disposed = true;
    for (const job of this.jobs.values()) this.cancel(job);
    this.jobs.clear();
  }

  private live(job: Job) {
    if (this.disposed || job.controller.signal.aborted || Date.now() >= job.deadline ||
      this.jobs.get(key(job.scope)) !== job || this.settings(job.scope, job.activity.agentId).pinned !== job.pinned)
      throw new Error(invalid);
  }

  private async poll(job: Job) {
    const { scope, activity, session } = job;
    try {
      const current = await this.status(scope, session);
      this.live(job);
      if (!current || current.phase !== 'ready' || current.permitId !== activity.permitId ||
        current.groupId !== job.groupId || current.revision !== job.revision || current.seal !== job.seal ||
        current.localSourceId !== activity.sourceId) throw new Error(invalid);
      if (current.finding === 'pending') {
        setTimeout(() => { if (!job.controller.signal.aborted) void this.poll(job); }, 5_000).unref();
        return;
      }
      if (current.finding === 'passed') activity.phase = 'verified';
      else if (!current.evidence) activity.phase = 'review';
      else await this.correct(job, { ...current, evidence: current.evidence, permitId: activity.permitId });
    } catch {
      activity.phase = job.controller.signal.aborted ? 'stopped' : activity.phase === 'running' ? 'unconfirmed' : 'review';
    } finally {
      if (!active(activity)) clearTimeout(job.timer);
    }
  }

  private async correct(job: Job, status: ReadyRepair) {
    const { scope, activity, session, groupId, revision } = job;
    const { permitId, evidence } = status;
    const plan = prepareRepair(this.worktreeBase, status);
    this.live(job);
    activity.phase = 'running';
    const result = await this.start({ ...scope, expectedMemberId: scope.memberId, expectedRevision: status.recordsRevision,
      agentId: activity.agentId ?? '' }, {
      localOnly: activity.agentId === null,
      reporting: () => { this.live(job); activity.phase = 'reporting'; clearTimeout(job.timer); },
      reserve: async mutationId => {
        this.live(job);
        const reservation = await this.remote.reserveRepair({ ...scope, action: 'reserve', groupId, revision, permitId,
          deviceId: this.device.deviceId(), mutationId, sourceId: evidence.sourceId, peerId: evidence.peerId,
          digest: evidence.digest }, session);
        activity.runId = reservation.run.id;
        return reservation;
      },
      execute: async (run, path, signal, usage) => {
        const verify = async () => {
          signal.throwIfAborted();
          this.live(job);
          const fresh = await this.status(scope, session);
          if (!fresh || fresh.phase !== 'running' || fresh.correctionId !== run.id || fresh.peerId !== evidence.peerId
            || fresh.originalId !== evidence.sourceId || fresh.permitId !== permitId || fresh.seal !== job.seal
            || run.baseCommit !== evidence.base || run.actorId !== scope.memberId) throw new Error(invalid);
          this.live(job);
          signal.throwIfAborted();
          if (!prepareRepair(this.worktreeBase, status).corrected.equals(plan.corrected)) throw new Error(invalid);
        };
        await verify();
        if (activity.agentId) {
          await reviewRepair(this.agent(activity.agentId), signal, plan, usage);
          await verify();
        }
        signal.throwIfAborted();
        this.live(job);
        writeRepair(path, status, plan);
      },
    }, job.controller);
    activity.phase = !result.reportConfirmed ? 'unconfirmed' : result.state === 'succeeded' ? 'corrected'
      : job.controller.signal.aborted ? 'stopped' : 'review';
    if (activity.phase === 'corrected') activity.changedValues = plan.count;
  }
}
