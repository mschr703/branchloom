export type LocalTeamMemberActivity = {
  actorId: string;
  runId: string;
  output: string;
  raw: string;
  state: string;
};

type ActivityEvent = {
  workspaceId: string;
  projectId: string;
  cardId: string;
  actorId: string;
  runId: string;
  type: 'state' | 'output' | 'raw';
  data: string;
};

/** Keeps bounded, device-local worker output while the renderer changes views. */
export class TeamMemberActivityBuffer {
  private readonly entries = new Map<string, LocalTeamMemberActivity>();

  append(event: ActivityEvent): void {
    const key = `${event.workspaceId}:${event.projectId}:${event.cardId}`;
    const previous = this.entries.get(key);
    const current = previous?.actorId === event.actorId && previous.runId === event.runId
      ? previous : { actorId: event.actorId, runId: event.runId, output: '', raw: '', state: '' };
    const next = event.type === 'output'
      ? { ...current, output: (current.output + event.data).slice(-12_000) }
      : event.type === 'raw'
        ? { ...current, raw: (current.raw + event.data).slice(-12_000) }
        : { ...current, state: event.data.slice(0, 300) };
    this.entries.delete(key);
    this.entries.set(key, next);
    if (this.entries.size > 8) this.entries.delete(this.entries.keys().next().value!);
  }

  forMember(input: { workspaceId: string; projectId: string; actorId: string }): Record<string, LocalTeamMemberActivity> {
    const prefix = `${input.workspaceId}:${input.projectId}:`;
    return Object.fromEntries([...this.entries].filter(([key, value]) =>
      key.startsWith(prefix) && value.actorId === input.actorId)
      .map(([key, value]) => [key.slice(prefix.length), { ...value }]));
  }
}
