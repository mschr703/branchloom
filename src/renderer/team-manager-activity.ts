import type { TeamManagerInitiative } from '../main/team-manager-settings';
import type { TeamMemberRunEvent } from '../main/team-workspace';

const DAY_MS = 24 * 60 * 60 * 1000;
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
