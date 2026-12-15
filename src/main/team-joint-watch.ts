import { jointMessage } from '../shared/team-joint-messages';
import { randomUUID } from 'node:crypto';
import type { JointCancelWatch, JointOverview, JointProject, JointScope, JointWatchRequest, JointWatchState } from '../shared/team-joint-result';
import { jointScope, SHA } from './team-joint-files';

const CHANGED = jointMessage.withdrawn;
type Authorization = { fingerprint: string; memberId: string };
type Job = { scope: JointScope; actor: Authorization; expires: number; selection: string;
  generations: number[]; notice: JointWatchState; controller: AbortController };
type WatchActions = {
  inspect: (scope: JointScope, actor: Authorization) => Promise<JointOverview>;
  build: (scope: JointScope, actor: Authorization, overview: JointOverview, signal: AbortSignal) => Promise<void>;
};

function matches(job: Job, scope: JointProject, actor: Authorization): boolean {
  return job.actor.fingerprint === actor.fingerprint && actor.memberId === scope.memberId &&
    job.scope.memberId === scope.memberId && job.scope.workspaceId === scope.workspaceId &&
    job.scope.projectId === scope.projectId;
}

function allowed(value: JointOverview, selection: string, generations: number[]) {
  return value.owner && value.selection === selection && value.parts.length === generations.length &&
    value.parts.every((part, index) => part.canShare && part.generation === generations[index]);
}

/** A local, revocable consent. Closing the app intentionally forgets the permission to fetch files.
 * Only one job may be pending on a device. Losing access never schedules a replay. */
export class TeamJointWatch {
  private job?: Job;
  private reading = false;
  private starting = false;
  private closed = false;

  constructor(private readonly actions: WatchActions, private readonly clock: () => number = Date.now) {}

  private live(job: Job) {
    return job.notice.state === 'waiting' || job.notice.state === 'checking';
  }

  private stop(job: Job) {
    job.controller.abort();
    job.notice = { ...job.notice, state: 'stopped', fingerprint: undefined };
  }

  status(project: JointProject, actor: Authorization): JointWatchState | null {
    if (!this.job || !matches(this.job, project, actor)) return null;
    if (this.live(this.job) && this.clock() >= this.job.expires) this.stop(this.job);
    return { ...this.job.notice };
  }

  async start(input: JointWatchRequest, actor: Authorization): Promise<JointWatchState> {
    const scope = jointScope(input);
    if (this.starting || this.closed || this.reading || (this.job && this.live(this.job)))
      throw Error(jointMessage.pending);
    if (input.confirmed !== true || actor.memberId !== scope.memberId || !Array.isArray(input.generations)
      || typeof input.selection !== 'string' || !SHA.test(input.selection)) throw Error(CHANGED);
    this.starting = true;
    try {
      const current = await this.actions.inspect(scope, actor);
      if (this.closed || current.fingerprint || !allowed(current, input.selection, input.generations)) throw Error(CHANGED);
      const expires = this.clock() + 60 * 60_000;
      const notice: JointWatchState = { id: randomUUID(), groupId: scope.groupId, revision: scope.revision,
        selection: input.selection, state: 'waiting', expiresAt: new Date(expires).toISOString() };
      this.job = { scope, actor, controller: new AbortController(), expires, notice,
        selection: input.selection, generations: [...input.generations] };
      return { ...notice };
    } finally { this.starting = false; }
  }

  cancel(input: JointCancelWatch, actor: Authorization): void {
    const job = this.job;
    if (!job || !matches(job, input, actor) || job.notice.id !== input.id) throw Error(CHANGED);
    this.stop(job);
    this.job = undefined;
  }

  async tick(): Promise<void> {
    const job = this.job;
    if (this.closed || !job || !this.live(job)) return;
    if (this.clock() >= job.expires) { this.stop(job); return; }
    if (this.reading) return;
    this.reading = true;
    try {
      const overview = await this.actions.inspect(job.scope, job.actor);
      if (this.job !== job || job.controller.signal.aborted) return;
      if (this.clock() >= job.expires || !allowed(overview, job.selection, job.generations)) { this.stop(job); return; }
      if (!overview.fingerprint) return;
      job.notice = { ...job.notice, state: 'checking' };
      const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(Math.max(0, job.expires - this.clock()))]);
      await this.actions.build(job.scope, job.actor, overview, signal);
      if (this.job !== job || job.controller.signal.aborted) return;
      if (this.clock() >= job.expires) { this.stop(job); return; }
      job.notice = { ...job.notice, state: 'completed', fingerprint: overview.fingerprint };
    } catch { this.stop(job); }
    finally { this.reading = false; }
  }

  dispose() {
    this.closed = true;
    if (this.job) this.stop(this.job);
    this.job = undefined;
  }
}
