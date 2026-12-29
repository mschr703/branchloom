import { createHash, randomUUID } from 'node:crypto';
import type { CreationStudioCall, MountPlan, MountRequest, MountResult } from '../shared/creations';
import type { TeamStudioRequest, TeamStudioScope } from '../shared/team-studio-placement';
import { TeamRemoteAccessDeniedError, type TeamRemoteClient } from './team-remote-client';
import type { CreationService } from './creation-service';
import type { RobloxStudio } from './roblox-studio';
import { modelParts } from '../shared/block-model';
import { fitsArea } from '../shared/build-area';
import { localFrame, worldBoxes } from './studio-area';
import { inspectArea, mountFrom, mountScript, type Mount } from './studio-placement-script';

interface Pending {
  preview: MountPlan;
  subject: string;
  revision: string;
  anchor: Mount;
  height: number;
  seal: string;
  stage: 'waiting' | 'checking' | 'binding' | 'reserved';
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const subject = (call: CreationStudioCall, name: string) => hash([call.team?.workspaceId, call.projectId,
  call.team?.expectedMemberId, call.creationId, call.expectedModel, name]);
const unknown = { status: 'live-unknown' } as const;
const bindingUnknown = { status: 'bind-unknown' } as const;

export class TeamModelInsert {
  private pending = new Map<string, Pending>();
  constructor(private readonly studio: Pick<RobloxStudio, 'liveAddition'>,
    private readonly service: Pick<CreationService, 'studioModel'>,
    private readonly remote: Pick<TeamRemoteClient, 'teamStudioPlacement'>,
    private readonly enabled: () => boolean, private readonly now = Date.now) {}

  async request(call: MountRequest): Promise<MountResult> {
    for (const [id, p] of this.pending) if (p.preview.expires <= this.now() && p.stage !== 'checking' && p.stage !== 'binding') this.pending.delete(id);
    if (!call?.team || typeof call.expectedModel !== 'string' || call.expectedModel.length > 18000) return { status: 'changed' };
    const plan = call.action !== 'inspect' ? this.pending.get(call.token) : undefined;
    if (call.action === 'cancel') {
      this.pending.delete(call.token);
      if (plan?.stage === 'reserved') return unknown;
      if (plan?.stage === 'binding') return bindingUnknown;
      return { status: 'cancelled' };
    }
    if (!this.enabled()) return { status: 'blocked' };
    if (call.action === 'inspect') {
      if (call.live !== true || this.pending.size >= 32) return { status: 'blocked' };
    } else {
      if (!plan || plan.stage !== 'waiting' || (call.action !== 'confirm' && call.action !== 'bind') ||
        call.confirmed !== true || (call.action === 'bind') !== plan.preview.live?.bind) return { status: 'changed' };
      plan.stage = 'checking';
    }
    const current = () => this.enabled() && (!plan ||
      this.pending.get(plan.preview.token) === plan && plan.preview.expires > this.now());
    const scope: TeamStudioScope = { projectId: call.projectId, workspaceId: call.team.workspaceId, expectedMemberId: call.team.expectedMemberId };
    try {
      const item = await this.service.studioModel(call, true);
      if (!item || !current() || plan && plan.subject !== subject(call, item.name)) return { status: 'changed' };
      return await this.studio.liveAddition<MountResult>(call.projectId, async (place, run) => {
        if (!current() || plan && plan.revision !== place.revision) return { status: 'changed' };
        const height = call.action === 'inspect' ? call.limitHeight : plan?.height;
        if (!height || !Number.isInteger(height) || height < 1 || height > 2048) return { status: 'outside' };
        const anchor = plan?.anchor ?? mountFrom(await run(inspectArea));
        if (!anchor || anchor.source !== 'BasePart') return { status: 'selection' };
        const size: [number, number, number] = [anchor.size[0]!,height,anchor.size[2]!];
        const boxes = worldBoxes(localFrame, modelParts(item.model));
        const fit = fitsArea(boxes, { inside: { at: [0,height/2,0], size }, except: anchor.excluded ?? [] });
        if (fit !== 'fits') return { status: fit === 'protected' ? 'protected' : 'outside' };
        const fields = { ...place.game, creationId: call.creationId,
          modelHash: hash([item.model, item.name]), anchorHash: hash([anchor, height]) };
        const ask = (request: TeamStudioRequest) => this.remote.teamStudioPlacement(scope, request);
        const script = (id: string, operation: 'probe' | 'verify' | 'add') =>
          mountScript(id, anchor, item.model, item.name, operation, height, place.game);
        const verify = async (id: string): Promise<MountResult> => {
          const state = (await run(script(id, 'verify'))).trim();
          return state === 'PRESENT' ? { status: 'live-present' } :
            state === 'EDITED' || state === 'AMBIGUOUS' ? { status: 'edited' } : unknown;
        };
        // Recovery may observe a previous grant, but must never rebuild or move it.
        const first = await ask({ ...fields, action: 'inspect' });
        if (first.status === 'verify') return verify(first.id);
        if (first.status !== 'ready' && first.status !== 'bind')
          return { status: first.status === 'deliver' ? 'blocked' : first.status };
        if (plan && first.status !== (plan.preview.live?.bind ? 'bind' : 'ready')) return { status: 'changed' };
        if (!current()) return { status: 'cancelled' };
        const probe = (await run(script(randomUUID().replaceAll('-', ''), 'probe'))).trim();
        if (probe === 'OCCUPIED') return { status: 'occupied' };
        if (probe !== 'CLEAR' || !current()) return { status: 'moved' };
        if (call.action === 'inspect') {
          if (this.pending.size >= 32) return { status: 'busy' };
          const token = 'team:' + randomUUID();
          const preview: MountPlan = { status: 'preview', name: anchor.name, source: anchor.source, place: place.name,
            live: { ...place.game, bind: first.status === 'bind' }, at: anchor.frame.slice(0,3),
            area: { size, exclusions: anchor.excluded?.map(item => item.name) ?? [] },
            token, expires: this.now() + 120000, parts: boxes.length };
          this.pending.set(token, { preview, revision: place.revision, subject: subject(call, item.name),
            height, anchor, stage: 'waiting', seal: first.seal });
          return preview;
        }
        if (!plan || call.action !== 'bind' && call.action !== 'confirm') return { status: 'changed' };
        const fresh = await this.service.studioModel(call, true);
        if (!current() || fresh?.name !== item.name || fresh.model !== item.model) return { status: 'changed' };
        const bind = call.action === 'bind';
        // The server can persist the target before its reply or the final session check reaches us.
        plan.stage = bind ? 'binding' : 'reserved';
        const result = await ask({ ...fields, action: bind ? 'bind' : 'deliver', seal: plan.seal, confirmed: true });
        if (result.status === 'verify') return verify(result.id);
        if (result.status === 'ready' && bind) {
          if (!current()) return bindingUnknown;
          plan.stage = 'waiting';
          plan.seal = result.seal;
          plan.preview = { ...plan.preview, live: { ...place.game, bind: false } };
          return plan.preview;
        }
        if (result.status !== 'deliver' || bind) return { status: result.status === 'conflict' ? 'conflict' : 'blocked' };
        if (!current()) return unknown;
        const outcome = (await run(script(result.id, 'add'), current)).trim();
        if (outcome !== 'PRESENT' && outcome !== 'ADDED') return unknown;
        return verify(result.id);
      });
    } catch (reason) {
      if (plan?.stage === 'reserved') return unknown;
      if (plan?.stage === 'binding') return bindingUnknown;
      return { status: reason instanceof TeamRemoteAccessDeniedError ? 'blocked' : 'live-target' };
    } finally {
      if (plan?.stage === 'checking' || plan?.stage === 'binding') this.pending.delete(plan.preview.token);
    }
  }
}
