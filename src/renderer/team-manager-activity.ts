import type { TeamManagerInitiative } from '../main/team-manager-settings';
import type { TeamMemberRunEvent } from '../main/team-workspace';

const DAY_MS = 24 * 60 * 60 * 1000;
export interface MemberRunCounts {
  actorId: string; actorName: string;
  runningReported: number; succeeded: number; failed: number; other: number;
}

/** A bounded event page is a sample of recent transitions, never lifetime usage. */
export function recentMemberRunCounts(events: TeamMemberRunEvent[], now = Date.now()): {
  members: MemberRunCounts[]; unattributed: number;
} {
  const latest = new Map<string, TeamMemberRunEvent>();
  const runActors = new Map<string, Pick<TeamMemberRunEvent, 'actorId' | 'actorName'>>();
  for (const event of events) {
    if (!latest.has(event.runId) || latest.get(event.runId)!.sequence < event.sequence) latest.set(event.runId, event);
    // Stop requests and owner resolutions identify the person taking that action, not the worker.
    if (event.kind !== 'stop_requested' && event.kind !== 'owner_resolved' &&
      !runActors.has(event.runId)) runActors.set(event.runId, event);
  }
  const members = new Map<string, MemberRunCounts>();
  let unattributed = 0;
  for (const event of latest.values()) {
    const time = Date.parse(event.occurredAt);
    if (!Number.isFinite(time) || time > now + 60_000 || now - time > DAY_MS) continue;
    const actor = runActors.get(event.runId);
    if (!actor) { unattributed++; continue; }
    const counts = members.get(actor.actorId) ?? { actorId: actor.actorId, actorName: actor.actorName,
      runningReported: 0, succeeded: 0, failed: 0, other: 0 };
    counts.actorName = actor.actorName;
    if (event.kind === 'running') counts.runningReported++;
    else if (event.kind === 'succeeded') counts.succeeded++;
    else if (event.kind === 'failed') counts.failed++;
    else counts.other++;
    members.set(actor.actorId, counts);
  }
  return { members: [...members.values()].sort((a, b) => a.actorName.localeCompare(b.actorName, 'de') || a.actorId.localeCompare(b.actorId)),
    unattributed };
}
const balancedKinds = new Set<TeamMemberRunEvent['kind']>([
  'running', 'succeeded', 'failed', 'cancelled', 'expired', 'stop_requested', 'owner_resolved',
]);
const quietKinds = new Set<TeamMemberRunEvent['kind']>([
  'failed', 'expired', 'stop_requested', 'owner_resolved',
]);

/** Use only the latest confirmed transition per run; a later resolution replaces an older alarm. */
export function visibleTeamManagerActivity(events: TeamMemberRunEvent[],
  initiative: TeamManagerInitiative, now = Date.now()): TeamMemberRunEvent[] {
  const seen = new Set<string>();
  const recent = [...events].sort((a, b) => b.sequence - a.sequence).filter((event) => {
    const time = Date.parse(event.occurredAt);
    if (!Number.isFinite(time) || time > now + 60_000 || now - time > DAY_MS) return false;
    if (seen.has(event.runId)) return false;
    seen.add(event.runId);
    if (initiative === 'quiet') return quietKinds.has(event.kind);
    if (initiative === 'balanced') return balancedKinds.has(event.kind);
    return true;
  });
  return recent.slice(0, 8);
}
