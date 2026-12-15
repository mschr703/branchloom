import type { AgentPreset, StudioAPI } from '../shared/types';
import { validManagerId as uuid } from '../shared/team-manager-check-validation';
import { FOLLOW_MINUTES, type FollowScope, type FollowStatus } from '../shared/team-follow-start';
import type { FollowActivity, FollowConsent, FollowProject, FollowStop, FollowView } from '../shared/team-follow';
import type { TeamMemberDevice } from './team-member-device';
import type { TeamRemoteClient } from './team-remote-client';
import type { MemberFollow, TeamMemberWorkerResult } from './team-member-worker';
import { isVisualReviewer } from './visual-review-cli';
import { readTeamCheckoutHead } from './team-agent-checkout';
import { jointHash, SHA } from './team-joint-files';

type Session = { memberId: string; fingerprint: string };
type Job = {
  session: Session; scope: FollowScope; activity: FollowActivity; controller: AbortController;
  deadline: number; deviceId: string; head: string; sourceId: string; seal: string;
  presetHash: string; agentId: string; model?: string; timer?: NodeJS.Timeout;
};
type Start = (input: Parameters<StudioAPI['startTeamMemberAgent']>[0], follow: MemberFollow,
  controller: AbortController) => Promise<TeamMemberWorkerResult>;
const invalid = 'Die Vormerkung passt nicht zum aktuellen Kartenstand.';
const pending = (a: FollowActivity) => ['waiting','dispatching','running','reporting','stopping'].includes(a.phase);
function publicScope(input: FollowScope): FollowScope {
  if (!input || ![input.workspaceId, input.projectId, input.memberId, input.cardId].every(uuid)) throw Error(invalid);
  const { workspaceId, projectId, memberId, cardId } = input;
  return { workspaceId, projectId, memberId, cardId };
}
function project(a: FollowProject, b: FollowProject) {
  return a.workspaceId === b.workspaceId && a.projectId === b.projectId && a.memberId === b.memberId;
}
function profileKey(p: AgentPreset) {
  return [p.id, p.name, p.enabled, p.kind, p.command, p.model, p.args, p.role ?? null];
}

/** User-presence-bound launch. The coordinator cannot push a command to a device. Losing a
 * connection, changing a profile, or closing the app never schedules an automatic retry. */
export class TeamFollowPilot {
  private job?: Job;
  private preparing = false;
  private disposed = false;

  constructor(private readonly remote: Pick<TeamRemoteClient, 'checkoutSession' | 'followStatus' | 'reserveFollow'>,
    private readonly device: Pick<TeamMemberDevice, 'checkout' | 'deviceId'>,
    private readonly agent: (id: string) => AgentPreset, private readonly start: Start) {}

  private async connect(scope: FollowProject) {
    if (![scope.workspaceId, scope.memberId, scope.projectId].every(uuid) || this.disposed) throw Error(invalid);
    const session = await this.remote.checkoutSession(scope.workspaceId);
    if (session.memberId !== scope.memberId || this.disposed) throw Error(invalid);
    return session;
  }

  private local(scope: FollowProject, session: Session) {
    const job = this.job;
    if (!job || !project(scope, job.scope) || job.session.fingerprint !== session.fingerprint) return null;
    return { ...job.activity };
  }

  async activity(scope: FollowProject) {
    if (!this.job || !project(scope, this.job.scope)) return null;
    return this.local(scope, await this.connect(scope));
  }

  async read(input: FollowScope): Promise<FollowView> {
    const scope = publicScope(input);
    const session = await this.connect(scope);
    const status = await this.remote.followStatus({ ...scope, action: 'inspect', deviceId: this.device.deviceId() }, session);
    const local = this.local(scope, session);
    return { status, local: local?.cardId === scope.cardId ? local : null };
  }

  private pin(scope: FollowScope, agentId: string, model?: string) {
    const agent = this.agent(agentId);
    const path = this.device.checkout(scope.workspaceId, scope.projectId, scope.memberId);
    if (!path || !isVisualReviewer(agent) || (model !== undefined &&
      (typeof model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(model)))) throw Error(invalid);
    return { agent, path, hash: jointHash([path, this.device.deviceId(), profileKey(agent), model]) };
  }

  async authorize(input: FollowConsent): Promise<FollowView> {
    const scope = publicScope(input);
    if (this.preparing || this.disposed || (this.job && pending(this.job.activity)) || input.confirmed !== true
      || !FOLLOW_MINUTES.some(m => m === input.minutes) || !uuid(input.sourceId)
      || typeof input.seal !== 'string' || !SHA.test(input.seal)
      || !input.profile || typeof input.profile.id !== 'string' || !input.profile.id || input.profile.id.length > 200)
      throw Error(invalid);
    this.preparing = true;
    try {
      const deviceId = this.device.deviceId();
      const { minutes, sourceId, model, seal } = input;
      const agentId = input.profile.id;
      const { agent, path, hash } = this.pin(scope, agentId, model);
      if (jointHash(profileKey(agent)) !== jointHash(profileKey(input.profile))) throw Error(invalid);
      const session = await this.connect(scope);
      const current = await this.remote.followStatus({ ...scope, deviceId, action: 'inspect' }, session);
      if (!current || current.phase !== 'available' || current.sourceId !== sourceId || current.seal !== seal
        || await readTeamCheckoutHead(path) !== current.baseCommit || this.pin(scope, agentId, model).hash !== hash || this.disposed)
        throw Error(invalid);
      const start = Date.now();
      const status = await this.remote.followStatus({ ...scope, deviceId, action: 'permit', confirmed: true, sourceId,
        minutes, seal }, session);
      if (!status || !['ready','waiting'].includes(status.phase) || !status.mine || !status.permitId || !status.expiresAt ||
        status.sourceId !== sourceId || status.seal !== seal || status.baseCommit !== current.baseCommit) throw Error(invalid);
      const deadline = start + Math.min(minutes * 60_000, Date.parse(status.expiresAt) - Date.parse(status.serverTime));
      const activity: FollowActivity = { ...scope, permitId: status.permitId, phase: 'waiting',
        expiresAt: new Date(deadline).toISOString() };
      const job: Job = { scope, session, controller: new AbortController(), head: status.baseCommit, seal, sourceId, deviceId,
        deadline, presetHash: hash, agentId, model, activity };
      this.job = job;
      try {
        this.current(job);
        job.timer = setTimeout(() => this.interrupt(job), deadline - Date.now());
        job.timer.unref();
        void this.poll(job);
      } catch {
        this.interrupt(job);
        throw Error(invalid);
      }
      return { status, local: { ...activity } };
    } finally { this.preparing = false; }
  }

  private current(job: Job) {
    if (this.disposed || this.job !== job || job.controller.signal.aborted || Date.now() >= job.deadline
      || this.pin(job.scope, job.agentId, job.model).hash !== job.presetHash) throw Error(invalid);
  }

  private interrupt(job: Job) {
    if (job.activity.phase === 'reporting' || !pending(job.activity)) return;
    clearTimeout(job.timer);
    job.activity.phase = job.activity.phase === 'waiting' ? 'stopped' : 'stopping';
    job.controller.abort();
  }

  async stop(input: FollowStop): Promise<boolean> {
    const scope = publicScope(input);
    if (!uuid(input.permitId)) throw Error(invalid);
    const job = this.job;
    const here = job && project(scope, job.scope) && scope.cardId === job.scope.cardId &&
      job.activity.permitId === input.permitId && pending(job.activity) && job.activity.phase !== 'reporting';
    if (here) this.interrupt(job);
    try {
      const session = await this.connect(scope);
      const status = await this.remote.followStatus({ ...scope, permitId: input.permitId,
        action: 'stop', deviceId: this.device.deviceId() }, session);
      return !!here || status?.phase === 'stopped';
    } catch { return !!here; }
  }

  dispose() {
    this.disposed = true;
    if (this.job) this.interrupt(this.job);
  }

  private async check(job: Job) {
    this.current(job);
    const status = await this.remote.followStatus({ ...job.scope, deviceId: job.deviceId, action: 'inspect' }, job.session);
    this.current(job);
    if (!status?.mine || status.permitId !== job.activity.permitId || status.sourceId !== job.sourceId
      || status.seal !== job.seal || status.baseCommit !== job.head) throw Error(invalid);
    return status;
  }

  private async poll(job: Job) {
    const { activity, controller } = job;
    try {
      const status = await this.check(job);
      if (status.phase === 'waiting') {
        setTimeout(() => { if (!controller.signal.aborted) void this.poll(job); }, 4_000).unref();
        return;
      }
      if (status.phase !== 'ready') throw Error(invalid);
      await this.dispatch(job, status);
    } catch {
      activity.phase = controller.signal.aborted ? 'stopped'
        : activity.phase === 'waiting' ? 'failed' : 'unconfirmed';
    } finally {
      if (!pending(activity)) clearTimeout(job.timer);
    }
  }

  private async dispatch(job: Job, status: FollowStatus) {
    const { scope, activity, agentId, model, controller } = job;
    const settings = this.pin(scope, agentId, model);
    if (await readTeamCheckoutHead(settings.path) !== job.head) throw Error(invalid);
    this.current(job);
    activity.phase = 'dispatching';
    const result = await this.start({ ...scope, expectedMemberId: scope.memberId,
      agentId, model, expectedRevision: status.cardRevision }, {
      reserve: async mutationId => {
        this.current(job);
        const binding = await this.remote.reserveFollow({ ...scope, action: 'reserve', deviceId: job.deviceId,
          permitId: activity.permitId, mutationId }, job.session);
        activity.runId = binding.run.id;
        return binding;
      },
      assertLocal: () => this.current(job),
      check: async (run, handoff, group) => {
        const [parent] = handoff?.predecessors ?? [];
        if (!handoff || handoff.predecessors.length !== 1 || handoff.groupId !== status.groupId
          || handoff.revision !== status.revision || parent?.runId !== job.sourceId || parent.cardId !== status.sourceCardId
          || group?.id !== status.groupId || group.revision !== status.revision || group.stale
          || !group.messages.some(m => m.kind === 'note' && m.cardId === parent.cardId && m.runId === parent.runId && m.text.trim()))
          throw Error(invalid);
        const receipt = await this.check(job);
        if (receipt.phase !== 'running' || receipt.discussionPending || receipt.runId !== run.id || receipt.runId !== activity.runId
          || run.baseCommit !== job.head || run.actorId !== scope.memberId) throw Error(invalid);
      },
      started: () => { if (!controller.signal.aborted) activity.phase = 'running'; },
      reporting: () => { this.current(job); activity.phase = 'reporting'; clearTimeout(job.timer); },
    }, controller);
    activity.phase = !result.reportConfirmed ? 'unconfirmed' : result.state === 'succeeded' ? 'succeeded'
      : controller.signal.aborted ? 'stopped' : 'failed';
  }
}
