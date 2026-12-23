import type { RunWorkCounts } from '../shared/usage';

const TOOLS = new Set(['mcp_tool_call', 'web_search', 'tool_call', 'collab_tool_call']);
const MAX_IDS = 50_000;
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Counts calls of one Codex process from its JSONL events. Only numbers leave this class, never names, commands or paths. */
export class CodexWorkCounter {
  private readonly seen = new Set<string>();
  private readonly agents = new Set<string>();
  private commands = 0;
  private fileChanges = 0;
  private tools = 0;
  private written: number | null | undefined;
  private partial = false;
  private begun = false;
  private changed = false;

  /** A line was dropped or unreadable, so the counts can only be too low. */
  lost(): void {
    if (!this.partial) this.changed = true;
    this.partial = true;
  }

  observe(record: Record<string, unknown>): void {
    if (typeof record.type !== 'string' || !/^(?:thread|turn|item)\./.test(record.type)) return;
    if (!this.begun) this.changed = true;
    this.begun = true;
    if (record.type === 'turn.completed') this.cacheWrites(record.usage);
    const item = record.item as Record<string, unknown> | null | undefined;
    if (!item || typeof item !== 'object') return;
    if (record.type === 'item.completed' && item.type === 'collab_tool_call' && item.tool === 'spawn_agent'
      && item.status !== 'failed' && Array.isArray(item.receiver_thread_ids))
      for (const id of item.receiver_thread_ids) if (typeof id === 'string' && id && this.agents.size < MAX_IDS && !this.agents.has(id)) {
        this.agents.add(id);
        this.changed = true;
      }
    const command = item.type === 'command_execution', file = item.type === 'file_change';
    if (!command && !file && !TOOLS.has(String(item.type))) return;
    if (typeof item.id === 'string' && item.id) {
      // The start already counts. A stopped run never reports the end of its last call.
      if (this.seen.has(item.id)) return;
      if (this.seen.size >= MAX_IDS) { this.lost(); return; }
      this.seen.add(item.id);
    } else if (record.type !== 'item.completed' && record.type !== 'item.failed') return;
    if (command) this.commands++;
    else if (file) this.fileChanges++;
    else this.tools++;
    this.changed = true;
  }

  private cacheWrites(usage: unknown): void {
    const value = usage && typeof usage === 'object' ? (usage as Record<string, unknown>).cache_write_input_tokens : undefined;
    if (!count(value)) return;
    const next = this.written === undefined || this.written === value ? value : null;
    if (next !== this.written) this.changed = true;
    this.written = next;
  }

  /** Null until Codex has sent its first event. From then on a zero is a counted zero. */
  counts(): RunWorkCounts | null {
    return this.begun ? { commands: this.commands, fileChanges: this.fileChanges, tools: this.tools, subagents: this.agents.size,
      cacheWriteTokens: this.written ?? null, partial: this.partial } : null;
  }

  /** The totals, only if they changed since the last call. */
  drain(): RunWorkCounts | null {
    if (!this.changed || !this.begun) return null;
    this.changed = false;
    return this.counts();
  }
}
