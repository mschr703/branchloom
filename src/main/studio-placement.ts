import { createHash, randomUUID } from 'node:crypto';
import type { MountRequest, MountResult } from '../shared/creations';
import type { CreationService } from './creation-service';
import type { RobloxStudio } from './roblox-studio';
import { modelParts, placed } from '../shared/block-model';
import { inspectMount, mountFrom, mountScript, type Mount } from './studio-placement-script';

interface Plan {
  binding: string;
  place: string;
  anchor: Mount;
  id: string;
  expires: number;
  phase: 'ready' | 'checking' | 'sent';
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Short-lived previews are approval for one explicit, additive edit. A lost reply permits
 * read-back only. No path, script, Studio window identifier or target frame comes from IPC. */
export class StudioPlacement {
  private plans = new Map<string, Plan>();
  constructor(private readonly studio: Pick<RobloxStudio, 'placement'>,
    private readonly service: Pick<CreationService, 'studioModel'>,
    private readonly enabled: () => boolean, private readonly now = Date.now) {}

  async request(call: MountRequest): Promise<MountResult> {
    for (const [id, plan] of this.plans) if (plan.expires < this.now() && plan.phase !== 'checking') this.plans.delete(id);
    if (!call || !['inspect', 'cancel', 'confirm', 'verify'].includes(call.action) ||
      typeof call.expectedModel !== 'string' || call.expectedModel.length > 18_000) return { status: 'changed' };
    const plan = call.action !== 'inspect' ? this.plans.get(call.token) : undefined;
    if (call.action !== 'inspect' && !plan) return { status: 'changed' };
    if (call.action === 'cancel') {
      if (plan?.phase === 'sent') return { status: 'uncertain' };
      this.plans.delete(call.token);
      return { status: 'cancelled' };
    }
    if (!this.enabled()) return { status: 'unavailable' };
    if (call.action === 'confirm') {
      if (call.confirmed !== true || !plan || plan.phase !== 'ready') return { status: 'changed' };
      plan.phase = 'checking';
    }
    if (call.action === 'verify' && plan?.phase !== 'sent') return { status: 'changed' };
    let sent = call.action === 'verify';
    try {
      const current = await this.service.studioModel(call, true);
      if (!current || !this.enabled()) return { status: 'changed' };
      const binding = hash([call.projectId, call.team?.workspaceId, call.team?.expectedMemberId,
        call.creationId, current.model, current.name]);
      if (plan && binding !== plan.binding) return { status: 'changed' };
      return await this.studio.placement<MountResult>(call.projectId, Boolean(call.team), async (place, run) => {
        if (!this.enabled()) return { status: 'changed' };
        if (call.action === 'inspect') {
          if (this.plans.size >= 64) return { status: 'busy' };
          const mount = mountFrom(await run(inspectMount));
          if (!mount) return { status: 'selection' };
          if (this.plans.size >= 64 || !this.enabled()) return { status: 'busy' };
          const token = randomUUID(), expires = this.now() + 120_000;
          // Stable across retries and re-opening a file. A changed artifact never replaces an existing one.
          const id = hash([call.projectId, call.creationId, mount.frame]).slice(0, 32);
          this.plans.set(token, { binding, place: place.revision, anchor: mount, id, expires, phase: 'ready' });
          return { status: 'preview', name: mount.name, source: mount.source, place: place.name, nameOnly: place.nameOnly, token, expires,
            at: mount.frame.slice(0, 3), parts: placed(modelParts(current.model)).length };
        }
        if (!plan || plan.place !== place.revision || plan.expires <= this.now() || this.plans.get(call.token) !== plan)
          return { status: 'changed' };
        const script = (mode: 'verify' | 'add') => mountScript(plan.id, plan.anchor, current.model, current.name, mode);
        if (call.action === 'confirm') {
          const latest = await this.service.studioModel(call, true);
          if (!this.enabled() || latest?.model !== current.model || latest.name !== current.name ||
            this.plans.get(call.token) !== plan || this.now() >= plan.expires) return { status: 'changed' };
          const code = script('add');
          const outcome = (await run(code, () => {
            if (plan.phase !== 'checking' || this.plans.get(call.token) !== plan ||
              !this.enabled() || this.now() >= plan.expires) return false;
            plan.phase = 'sent';
            plan.expires = this.now() + 600_000;
            sent = true;
            return true;
          })).trim();
          if (outcome === 'MOVED') return { status: 'moved' };
          if (outcome === 'BUSY' || outcome === 'BLOCKED') return { status: 'busy' };
          if (outcome === 'INVALID') return { status: 'read-error' };
          if (outcome !== 'ADDED' && outcome !== 'PRESENT' && outcome !== 'EDITED' && outcome !== 'AMBIGUOUS')
            return { status: 'uncertain' };
        }
        const state = (await run(script('verify'))).trim();
        if (state === 'PRESENT') return { status: 'present' };
        if (state === 'EDITED' || state === 'AMBIGUOUS') return { status: 'edited' };
        if (state === 'ABSENT' && call.action === 'verify') return { status: 'absent' };
        return { status: 'uncertain' };
      });
    } catch { return { status: sent ? 'uncertain' : 'unavailable' }; }
    finally {
      if (call.action === 'confirm' && plan?.phase === 'checking') this.plans.delete(call.token);
    }
  }
}
