import type { TeamMemberRunEvent } from '../main/team-workspace';
import type { TeamManagerInitiative } from '../main/team-manager-settings';

const WINDOW_MS = 15 * 60_000;
const MAX_AGE_MS = 24 * 60 * 60_000;
const ATTENTION = new Set<TeamMemberRunEvent['kind']>([
  'succeeded', 'failed', 'cancelled', 'expired', 'stop_requested', 'owner_resolved',
]);
const QUIET = new Set<TeamMemberRunEvent['kind']>([
  'failed', 'cancelled', 'expired', 'stop_requested', 'owner_resolved',
]);

/** German wording, which is also the key in team-activity-language.ts. */
export type TeamManagerUpdateText = 'Lauf reserviert' | 'Start übergeben' | 'Lauf als aktiv gemeldet' | 'Erfolg gemeldet' | 'Fehler gemeldet'
  | 'Abbruch gemeldet' | 'Reservierung abgelaufen' | 'Stopp angefordert' | 'Vom Owner geklärt';

export interface TeamManagerUpdate {
  id: string;
  kind: 'routine' | 'attention';
  cardId: string;
  cardTitle: string;
  actorName: string;
  occurredAt: string;
  sources: TeamMemberRunEvent[];
  text: TeamManagerUpdateText;
}

/** A deterministic read model: the same coordinator facts produce the same IDs after reconnect. */
export function teamManagerUpdates(events: TeamMemberRunEvent[], initiative: TeamManagerInitiative,
  now = Date.now(), options: { maxAgeMs?: number; limit?: number } = {}): TeamManagerUpdate[] {
  if (!Number.isFinite(now)) return [];
  const maxAgeMs = options.maxAgeMs ?? MAX_AGE_MS;
  const limit = options.limit ?? 20;
  const recent = events.filter((event) => {
    const time = Date.parse(event.occurredAt);
    return Number.isFinite(time) && time >= now - maxAgeMs && time <= now;
  }).sort((left, right) => left.sequence - right.sequence);
  const byRun = new Map<string, TeamMemberRunEvent[]>();
  for (const event of recent) byRun.set(event.runId, [...(byRun.get(event.runId) ?? []), event]);
  const updates: TeamManagerUpdate[] = [];
  for (const [runId, runEvents] of byRun) {
    const routine = new Map<number, TeamMemberRunEvent[]>();
    for (const event of runEvents) {
      if (ATTENTION.has(event.kind)) {
        if (initiative === 'quiet' && !QUIET.has(event.kind)) continue;
        const action = event.kind === 'succeeded' ? 'Erfolg gemeldet' :
          event.kind === 'failed' ? 'Fehler gemeldet' :
          event.kind === 'stop_requested' ? 'Stopp angefordert' :
          event.kind === 'owner_resolved' ? 'Vom Owner geklärt' :
          event.kind === 'expired' ? 'Reservierung abgelaufen' : 'Abbruch gemeldet';
        updates.push({ id: `${event.projectId}:${event.sequence}`, kind: 'attention',
          cardId: event.cardId, cardTitle: event.cardTitle, actorName: event.actorName,
          occurredAt: event.occurredAt, sources: [event], text: action });
      } else if (initiative === 'attentive') {
        const bucket = Math.floor(Date.parse(event.occurredAt) / WINDOW_MS) * WINDOW_MS;
        routine.set(bucket, [...(routine.get(bucket) ?? []), event]);
      }
    }
    for (const [bucket, source] of routine) {
      const visibleAt = bucket + WINDOW_MS;
      if (visibleAt > now || runEvents.some((event) => ATTENTION.has(event.kind) &&
        Date.parse(event.occurredAt) <= visibleAt)) continue;
      const last = source.at(-1)!;
      updates.push({ id: `${last.projectId}:${runId}:${bucket}`, kind: 'routine',
        cardId: last.cardId, cardTitle: last.cardTitle, actorName: last.actorName,
        occurredAt: new Date(visibleAt).toISOString(), sources: source,
        text: last.kind === 'running' ? 'Lauf als aktiv gemeldet' :
          last.kind === 'dispatching' ? 'Start übergeben' : 'Lauf reserviert' });
    }
  }
  return updates.sort((left, right) => Date.parse(right.occurredAt) - Date.parse(left.occurredAt) ||
    right.id.localeCompare(left.id)).slice(0, limit);
}
