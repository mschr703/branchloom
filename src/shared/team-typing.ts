export const TYPING_LIFETIME_MS = 7_000;
export type TypingPulse = { clientId: string; topicCardId: string | null; typing: boolean };
export type TypingRequest = TypingPulse & { projectId: string; expectedMemberId: string; workspaceId: string };
export type DiscussionActivity = {
  people: Array<{ id: string; name: string; visibleForMs: number }>;
  manager: boolean;
};

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function validPulse(value: Record<string, unknown>): value is TypingPulse {
  return Object.keys(value).length === 3 && typeof value.clientId === 'string' && uuid.test(value.clientId) &&
    typeof value.typing === 'boolean' &&
    (value.topicCardId === null || (typeof value.topicCardId === 'string' && uuid.test(value.topicCardId)));
}

/** A malformed or legacy presence response must not make the chat history unavailable. */
export function readActivity(value: unknown): DiscussionActivity | undefined {
  if (!value || typeof value !== 'object') return;
  const { people, manager } = value as DiscussionActivity;
  if (!Array.isArray(people) || people.length > 100 || typeof manager !== 'boolean') return;
  const result: DiscussionActivity = { people: [], manager };
  const ids = new Set<string>();
  for (const person of people) {
    if (!person || typeof person.id !== 'string' || !uuid.test(person.id) || ids.has(person.id) ||
        typeof person.name !== 'string' || !person.name.trim() || person.name.length > 128 ||
        /[\x00-\x1f\x7f]/.test(person.name) || !Number.isSafeInteger(person.visibleForMs) ||
        person.visibleForMs <= 0 || person.visibleForMs > TYPING_LIFETIME_MS) return;
    ids.add(person.id);
    result.people.push({ id: person.id, name: person.name, visibleForMs: person.visibleForMs });
  }
  return result;
}
