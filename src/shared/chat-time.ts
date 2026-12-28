/** Only recorded instants. A thread date, index time or render time says nothing about an old message. */
export function chatTime(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 29) return;
  const parsed = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,3}))?(Z|[+-]\d\d:\d\d)$/.exec(value);
  if (!parsed || !Number.isFinite(Date.parse(value))) return;
  const wall = parsed[1] + '.' + (parsed[2] ?? '').padEnd(3, '0') + 'Z';
  return new Date(wall).toISOString() === wall ? value : undefined;
}

/** Preserve a missing field on old entries, including when a conversation is saved again. */
export function chatStamp(input: { sentAt?: unknown }) {
  const sentAt = chatTime(input.sentAt);
  return sentAt ? { sentAt } : {};
}
