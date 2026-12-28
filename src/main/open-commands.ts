import { stripVTControlCharacters } from 'node:util';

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

export interface CommandRun { command: string; output: string[]; good: boolean }

/** Bounded, in-memory evidence from tool events. Display text (including npm headers)
 * cannot start or finish a command. Keep launch order even if tools finish out of order. */
export class CommandEvidence {
  private readonly calls = new Map<string, CommandRun>();
  private readonly ended = new Set<string>();

  begin(id: unknown, command: unknown): void {
    if (typeof id !== 'string' || !id || id.length > 256 || typeof command !== 'string' || !command || command.length > 300) return;
    if (this.calls.has(id)) { this.end(id, '', false); return; }
    if (this.calls.size >= 100) {
      const oldest = this.calls.keys().next().value!;
      this.calls.delete(oldest);
      this.ended.delete(oldest);
    }
    this.calls.set(id, { command, output: [], good: false });
  }

  end(id: unknown, output: unknown, good: boolean, command?: unknown): void {
    if (typeof id !== 'string') return;
    const run = this.calls.get(id);
    if (!run) return;
    run.good = good && !this.ended.has(id) && (command === undefined || command === run.command);
    this.ended.add(id);
    run.output = run.good && typeof output === 'string' ? stripVTControlCharacters(output.slice(0, 20_000)).split(/[\r\n]+/) : [];
  }

  forget(): void { this.calls.clear(); this.ended.clear(); }
  runs(): CommandRun[] { return [...this.calls.values()]; }
}
