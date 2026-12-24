import type { StudioStore } from './store';
import { listTeamProjectMembers, requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';
import { isTypingBurstId, TYPING_LIFETIME_MS, type TypingPulse, type DiscussionActivity } from '../shared/team-typing';

// Only an executing manager request can add this indicator. Private device runs never set it.
const replying = new WeakMap<StudioStore, Map<string, { topic: string | null }>>();
export async function whileReplying<T>(store: StudioStore, projectId: string, topic: string | null, execute: () => Promise<T>) {
  const active = replying.get(store) ?? new Map<string, { topic: string | null }>();
  replying.set(store, active);
  const marker = { topic };
  active.set(projectId, marker);
  try { return await execute(); }
  finally { if (active.get(projectId) === marker) active.delete(projectId); }
}

type Pulse = { projectId: string; memberId: string; topic: string | null; listener: string; burst: boolean; until: number };
export class DiscussionActivityStore {
  // A wall clock correction must neither revive an expired signal nor lift a stop early.
  constructor(private readonly clock: () => number = () => Math.floor(performance.now())) {}
  private readonly pulses = new Map<string, Pulse>();
  // Stops can overtake a start or renewal. Keep them separate from the 100 active slots.
  private readonly stopped = new Map<string, { listener: string; until: number }>();

  disconnect(listener: string) {
    for (const [key, pulse] of this.pulses) if (pulse.listener === listener) this.pulses.delete(key);
    for (const [key, stop] of this.stopped) if (stop.listener === listener) this.stopped.delete(key);
  }

  // A grant can be restored before anybody polls. Discard old signals at the point of revocation.
  recheckMember(store: StudioStore, memberId: string, projectId?: string, now = this.clock()) {
    this.expire(now);
    const allowed = new Map<string, boolean>();
    for (const [key, pulse] of this.pulses) {
      if (pulse.memberId !== memberId || (projectId && pulse.projectId !== projectId)) continue;
      if (!allowed.has(pulse.projectId))
        allowed.set(pulse.projectId, teamMemberHasProjectCapability(store.db, memberId, pulse.projectId, 'edit_draft'));
      // The client may no longer be allowed to send its stop. A delayed renewal can still be in flight.
      if (!allowed.get(pulse.projectId)) this.stop(key, pulse.listener, pulse.burst, now);
    }
  }

  private stop(key: string, listener: string, burst: boolean, now: number) {
    this.pulses.delete(key);
    if (!burst) return; // Older clients reuse the same ID for subsequent edits.
    this.stopped.delete(key);
    if (this.stopped.size >= 1_000) this.stopped.delete(this.stopped.keys().next().value!);
    this.stopped.set(key, { listener, until: now + TYPING_LIFETIME_MS });
  }

  private expire(now: number) {
    for (const entries of [this.pulses, this.stopped])
      for (const [key, { until }] of entries)
        if (until <= now || until - now > TYPING_LIFETIME_MS) entries.delete(key);
  }

  publish(store: StudioStore, credential: string, projectId: string, listener: string, value: TypingPulse, now = this.clock()) {
    const actor = requireTeamProjectCapability(store.db, credential, projectId, 'edit_draft');
    const key = JSON.stringify([listener, projectId, actor.id, value.clientId]);
    this.expire(now);
    const burst = isTypingBurstId(value.clientId);
    if (!value.typing) return this.stop(key, listener, burst, now);
    if (value.topicCardId && !store.db.prepare('SELECT 1 FROM cards WHERE project_id=? AND id=? AND archived_at IS NULL')
      .get(projectId, value.topicCardId)) throw Error('Invalid team project message topic.');
    if (this.stopped.has(key) || (!this.pulses.has(key) && this.pulses.size >= 100)) return;
    this.pulses.set(key, {
      projectId, memberId: actor.id, topic: value.topicCardId, listener, burst, until: now + TYPING_LIFETIME_MS,
    });
  }

  read(store: StudioStore, credential: string, projectId: string, topic: string | null, now = this.clock()): DiscussionActivity {
    const actor = requireTeamProjectCapability(store.db, credential, projectId, 'read');
    this.expire(now);
    const latest = new Map<string, number>();
    for (const item of this.pulses.values()) {
      if (item.projectId !== projectId || item.topic !== topic || item.memberId === actor.id) continue;
      latest.set(item.memberId, Math.max(item.until, latest.get(item.memberId) ?? 0));
    }
    const result: DiscussionActivity = { people: [], manager: replying.get(store)?.get(projectId)?.topic === topic };
    if (!latest.size) return result;
    for (const member of listTeamProjectMembers(store.db, credential, projectId)) {
      const expires = latest.get(member.id);
      if (expires && member.canEditDraft) result.people.push({
        id: member.id, name: member.displayName, visibleForMs: expires - now,
      });
    }
    return result;
  }
}
