/** A command that an agent has begun, and when. */
export interface OpenCommand { command: string; at: number }
/** The last sign of life of a run, and the command it is waiting for. */
export interface RunSign { at: number; command: OpenCommand | null }

const MAX_OPEN = 50;

/** Which commands an agent has begun and not ended. Only what its own stream of events reports, nothing is read out of its text. */
export class OpenCommands {
  private readonly begun = new Map<string, OpenCommand>();
  begin(id: unknown, command: unknown): void {
    if (typeof id === 'string' && typeof command === 'string' && this.begun.size < MAX_OPEN) this.begun.set(id, { command, at: Date.now() });
  }
  end(id: unknown): void { this.begun.delete(String(id)); }
  forget(): void { this.begun.clear(); }
  /** The one that has been running the longest. */
  oldest(): OpenCommand | null { return [...this.begun.values()][0] ?? null; }
}
