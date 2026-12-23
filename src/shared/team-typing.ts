// Older coordinators send the remaining lease without its original duration.
export const TYPING_LIFETIME_MS = 7_000;
export const TYPING_VISIBILITY_MS = 5_000;
export type TypingPulse = { clientId: string; topicCardId: string | null; typing: boolean };
export type TypingRequest = TypingPulse & { projectId: string; expectedMemberId: string; workspaceId: string };
export type DiscussionActivity = {
  people: Array<{ id: string; name: string; visibleForMs: number }>;
  manager: boolean;
  lifetimeMs?: typeof TYPING_VISIBILITY_MS;
};

/** Shorten the original lease once, either before transmission or on receipt from an older coordinator. */
export function visibleActivity(activity: DiscussionActivity): DiscussionActivity {
  if (activity.lifetimeMs === TYPING_VISIBILITY_MS) return activity;
  const excess = TYPING_LIFETIME_MS - TYPING_VISIBILITY_MS;
  const people = activity.people.filter(person => person.visibleForMs > excess)
    .map(person => ({ ...person, visibleForMs: person.visibleForMs - excess }));
  // Keep the existing empty response shape when no lease needs a duration.
  return people.length ? { people, manager: activity.manager, lifetimeMs: TYPING_VISIBILITY_MS }
    : { people, manager: activity.manager };
}

// A UUIDv8 identifies one burst of typing. Legacy windows reuse their UUIDv4
// after a stop. Keep the three-field request compatible with both coordinators.
const burstVersion = '8';
export function newTypingBurstId() {
  const id = crypto.randomUUID();
  return id.slice(0, 14) + burstVersion + id.slice(15);
}
export function isTypingBurstId(clientId: string) {
  return clientId[14] === burstVersion;
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function validPulse(value: Record<string, unknown>): value is TypingPulse {
  return Object.keys(value).length === 3 && typeof value.clientId === 'string' && uuid.test(value.clientId) &&
    typeof value.typing === 'boolean' &&
    (value.topicCardId === null || (typeof value.topicCardId === 'string' && uuid.test(value.topicCardId)));
}

/** A malformed or legacy presence response must not make the chat history unavailable. */
export function readActivity(value: unknown): DiscussionActivity | undefined {
  if (!value || typeof value !== 'object') return;
  const { people, manager, lifetimeMs } = value as DiscussionActivity;
  if (lifetimeMs !== undefined && lifetimeMs !== TYPING_VISIBILITY_MS) return;
  if (!Array.isArray(people) || people.length > 100 || typeof manager !== 'boolean') return;
  const result: DiscussionActivity = { people: [], manager };
  if (lifetimeMs !== undefined) result.lifetimeMs = lifetimeMs;
  const ids = new Set<string>();
  for (const person of people) {
    if (!person || typeof person.id !== 'string' || !uuid.test(person.id) || ids.has(person.id) ||
        typeof person.name !== 'string' || !person.name.trim() || person.name.length > 128 ||
        /[\x00-\x1f\x7f]/.test(person.name) || !Number.isSafeInteger(person.visibleForMs) ||
        person.visibleForMs <= 0 || person.visibleForMs > (lifetimeMs ?? TYPING_LIFETIME_MS)) return;
    ids.add(person.id);
    result.people.push({ id: person.id, name: person.name, visibleForMs: person.visibleForMs });
  }
  return result;
}
