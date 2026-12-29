import { createHash } from 'node:crypto';
import type { CodexEventBatch, CodexMachineEvent } from './codex-observed-events';
import type { CodexUsageLimit } from './codex-usage-limit';
import { CodexWorkCounter } from './codex-work-counts';
import { OpenCommands, type CommandEvidence, type OpenCommand } from './open-commands';
import { codexTokenUsage, type CodexTokenUsage, type RunWorkCounts } from '../shared/usage';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PENDING = 64 * 1024;
export const CODEX_PATCH_INCOMPLETE = 'Codex konnte eine Dateiänderung nicht abschließen. Prüfe die Ausgabe und die Änderungen vor einem neuen Start.';
const OVERSIZE_MESSAGE = '[Codex-Ausgabezeile wurde wegen ihrer Länge verworfen.]\r\n';
const MALFORMED_EVENT_MESSAGE = '[Codex meldete ein unlesbares JSONL-Ereignis.]\r\n';

/** A terminal goes on under the last sign unless a line also returns to the left edge. */
const lines = (text: string) => text.replace(/\r?\n/g, '\r\n');

function shortLabel(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  return value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
    .replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) || fallback;
}

function toolResult(status: unknown): string {
  if (status === 'failed') return 'fehlgeschlagen';
  if (status === 'declined') return 'abgelehnt';
  return status === 'completed' ? 'beendet' : 'mit unklarem Ergebnis';
}

/** A direct update to the default branch. Never retain the command, URL or raw output. */
function mainUpdate(item: Record<string, unknown>): CodexMachineEvent['mainUpdate'] {
  if (typeof item.command !== 'string' || typeof item.aggregated_output !== 'string' ||
      item.command.length > 512 || item.aggregated_output.length > 8192 || item.status !== 'completed') return;
  const command = item.command.trim();
  const wrapped = /^(?:(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh -l?c|(?:[A-Za-z]:\\(?:[\w .-]+\\)*)?(?:pwsh|powershell)(?:\.exe)? (?:-NoProfile )?-Command) (['"])([^'"\r\n]+)\1$/i.exec(command);
  const invocation = wrapped?.[2] ?? command;
  if (!/^git(?:\.exe)? +push(?: +(?:-u|--set-upstream))? +origin +(?:main|(?:HEAD|main):(?:refs\/heads\/)?main)$/.test(invocation)) return;
  const lines = item.aggregated_output.split(/\r?\n/);
  const match = /^\s+([0-9a-f]{7,64})\.\.([0-9a-f]{7,64})\s+(?:HEAD|main) -> main\s*$/;
  const updates = lines.filter(line => line.includes(' -> '));
  const parts = updates.length === 1 && match.exec(updates[0]!);
  if (!parts || parts[1] === parts[2]) return;
  return { before: parts[1]!, after: parts[2]! };
}

/** Only bounded metadata, never command text, output, file paths or error messages. */
function observedEvent(record: Record<string, unknown>): CodexMachineEvent | null {
  if (record.type === 'turn.started') return { kind: 'turn-started' };
  if (record.type === 'turn.completed') {
    if (record.error != null || (record.status != null && record.status !== 'completed'))
      return { kind: 'error', result: 'failed' };
    const usage = record.usage as Record<string, unknown> | undefined;
    const tokens = codexTokenUsage(usage?.input_tokens, usage?.cached_input_tokens, usage?.output_tokens);
    return { kind: 'turn-completed', ...(tokens ? { tokens } : {}) };
  }
  if (record.type === 'turn.failed' || record.type === 'error') return { kind: 'error', result: 'failed' };
  const item = record.item && typeof record.item === 'object' ? record.item as Record<string, unknown> : null;
  if (!item) return null;
  if (record.type === 'item.started' && item.type === 'command_execution') return { kind: 'command-started' };
  if (record.type !== 'item.completed' && record.type !== 'item.failed') return null;
  if (item.type === 'command_execution') {
    const exitCode = typeof item.exit_code === 'number' && Number.isInteger(item.exit_code)
      && item.exit_code >= -32768 && item.exit_code <= 65535 ? item.exit_code : null;
    const result = record.type === 'item.failed' || item.status === 'failed' || exitCode !== null && exitCode !== 0
      ? 'failed' : exitCode === 0 ? 'completed' : 'unknown';
    const update = result === 'completed' ? mainUpdate(item) : undefined;
    return { kind: 'command-finished', result, exitCode, ...(update && { mainUpdate: update }) };
  }
  if (item.type === 'file_change') {
    const paths = Array.isArray(item.changes) ? item.changes.flatMap((change) =>
      change && typeof change === 'object' && 'path' in change && typeof change.path === 'string'
        ? [change.path] : []) : null;
    const fileCount = paths && paths.length <= 999 ? new Set(paths).size : null;
    const result = record.type === 'item.failed' || ['failed', 'declined', 'rejected'].includes(String(item.status)) ? 'failed'
      : item.status === 'completed' ? 'completed' : 'unknown';
    return { kind: 'file-change', result, fileCount };
  }
  if (item.type === 'error') return { kind: 'error', result: 'failed' };
  return null;
}

// codex exec --json currently reduces the final error to a message. Match only
// the CLI's known templates there. The local clock text cannot prove a reset.
const retrySuffix = / (?:later|at (?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (?:[1-9]|[12]\d|3[01])(?:st|nd|rd|th), \d{4} )?(?:[1-9]|1[0-2]):[0-5]\d [AP]M)\.$/;
const credits = /^(?:Upgrade to Pro \(https:\/\/chatgpt\.com\/explore\/pro\), visit|Visit) https:\/\/chatgpt\.com\/(?:codex\/)?settings\/usage to purchase more credits or try again$/;

function failedAtLimit(error: unknown): boolean {
  if (!error || typeof error !== 'object' || Array.isArray(error)) return false;
  const fields = error as Record<string, unknown>;
  if ('code' in fields || 'codexErrorInfo' in fields) return false;
  if ('codex_error_info' in fields) return fields.codex_error_info === 'usage_limit_exceeded';
  if (typeof fields.message !== 'string' || fields.message.length > 320) return false;
  const text = fields.message.replace(retrySuffix, '');
  if (text === fields.message) return false;
  const reason = /^You[’']ve hit your usage limit\. (.+)$/.exec(text)?.[1];
  if (!reason) return /^You[’']ve hit your usage limit for [\w.-]{1,64}\. Switch to another model now, or try again$/.test(text);
  return reason === 'Try again' || credits.test(reason) ||
    reason === 'To get more access now, send a request to your admin or try again' ||
    reason === 'Upgrade to Plus to continue using Codex (https://chatgpt.com/explore/plus), or try again';
}

/** Decode the Codex CLI's JSONL event stream without trusting agent text as a thread identifier. */
export class CodexJsonlOutput {
  private pending = '';
  private limit: CodexUsageLimit | null = null;
  private droppingOversizedLine = false;
  private threadId: string | null = null;
  private observed: CodexEventBatch = [];
  private trimmedReceipt = false;
  private readonly failedFiles = new Set<string>();
  private readonly work = new CodexWorkCounter();
  private unscopedFailure = false;

  /** A turn can finish normally even when a write was rejected. An unrelated
   * successful write must not erase the failure. No paths leave the decoder. */
  incompleteFileChange(): boolean {
    return this.unscopedFailure || this.failedFiles.size > 0;
  }

  private trackChange(record: Record<string, unknown>, failed: boolean) {
    if (this.unscopedFailure || (!failed && !this.failedFiles.size)) return;
    const changes = (record.item as Record<string, unknown>).changes;
    if (!Array.isArray(changes) || !changes.length || changes.length > 100) {
      if (failed) this.unscopedFailure = true;
      return;
    }
    for (const change of changes) {
      const path = change?.path;
      if (typeof path !== 'string' || !path.trim() || path.length > 4096) {
        if (failed) this.unscopedFailure = true;
        continue;
      }
      const digest = createHash('sha256').update(path).digest('hex');
      if (!failed) this.failedFiles.delete(digest);
      else if (this.failedFiles.size < 100) this.failedFiles.add(digest);
      else this.unscopedFailure = true;
    }
  }
  private usage: CodexTokenUsage | null | undefined;
  private message: string | null = null;
  private readonly running = new OpenCommands();

  constructor(private readonly ephemeral = false,
    private readonly displayEvent?: (event: Record<string, unknown>) => string, private readonly evidence?: CommandEvidence) {}

  /** One-shot worker receipt, independent of how often the bounded event history was drained. */
  tokenUsage(): CodexTokenUsage | null {
    return this.usage ? { ...this.usage } : null;
  }

  usageLimit(): CodexUsageLimit | null { return this.limit; }

  /** The last words of the agent itself, never the output of a tool. */
  finalMessage(): string | null { return this.message; }

  /** The command that the agent is waiting for. */
  openCommand(): OpenCommand | null { return this.running.oldest(); }

  /** Totals of this process so far, or null before the first structured event. */
  workCounts(): RunWorkCounts | null { return this.work.counts(); }

  /** Drain metadata after feed/flush; the readable transcript API stays unchanged. */
  drainEvents(): CodexEventBatch {
    const events = this.observed;
    if (this.trimmedReceipt) events.usageAfterTrim = this.tokenUsage();
    this.trimmedReceipt = false;
    const counts = this.work.drain();
    if (counts) events.counts = counts;
    this.observed = [];
    return events;
  }

  feed(chunk: string): { display: string; threadId: string | null } {
    if (this.droppingOversizedLine) {
      const end = chunk.indexOf('\n');
      if (end === -1) return { display: '', threadId: null };
      this.droppingOversizedLine = false;
      chunk = chunk.slice(end + 1);
    }
    this.pending += chunk;
    let display = '';
    let discovered: string | null = null;
    let newline = this.pending.indexOf('\n');
    while (newline !== -1) {
      const line = this.pending.slice(0, newline).replace(/\r$/, '');
      this.pending = this.pending.slice(newline + 1);
      if (line.length > MAX_PENDING) this.lost();
      const result = line.length > MAX_PENDING
        ? { display: OVERSIZE_MESSAGE, threadId: null }
        : this.line(line);
      display += result.display;
      if (result.threadId) discovered = result.threadId;
      newline = this.pending.indexOf('\n');
    }
    if (this.pending.length > MAX_PENDING) {
      display += OVERSIZE_MESSAGE;
      this.lost();
      this.pending = '';
      this.droppingOversizedLine = true;
    }
    return { display, threadId: discovered };
  }

  flush(): { display: string; threadId: string | null } {
    if (this.droppingOversizedLine) {
      this.droppingOversizedLine = false;
      this.pending = '';
      return { display: '', threadId: null };
    }
    if (!this.pending) return { display: '', threadId: null };
    const value = this.line(this.pending.replace(/\r$/, ''));
    this.pending = '';
    return value;
  }

  /** The missing line can be the end of a command, so none counts as running any more. */
  private lost(): void { this.limit = null; this.work.lost(); this.running.forget(); this.evidence?.forget(); }

  private observeCommand({ type, item }: Record<string, unknown>): void {
    const { id, type: kind, command, status, exit_code, aggregated_output } = item && typeof item === 'object' ? item as Record<string, unknown> : {};
    if (kind !== 'command_execution') return;
    if (type === 'item.started') {
      this.running.begin(id, command);
      this.evidence?.begin(id, command);
    } else if (type === 'item.completed' || type === 'item.failed') {
      this.running.end(id);
      this.evidence?.end(id, aggregated_output, type === 'item.completed' && status !== 'failed' && exit_code === 0, command);
    }
  }

  private line(line: string): { display: string; threadId: string | null } {
    if (!line) return { display: '', threadId: null };
    this.limit = null;
    let event: unknown;
    // node-pty may prepend terminal initialization and OSC window-title
    // sequences to the first JSONL event. Strip those only for decoding; raw
    // CLI diagnostics still pass through when the line is not an event.
    const normalized = line.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
      .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '').trimStart();
    const bracketedDiagnostic = /^\[[A-Z][A-Z0-9 _-]{1,20}\](?:\s|$)/.test(normalized);
    const looksStructured = normalized.startsWith('{') || normalized.startsWith('[') && !bracketedDiagnostic;
    try { event = JSON.parse(normalized); }
    catch { if (looksStructured) this.lost();
      return { display: this.displayEvent ? '' : looksStructured ? MALFORMED_EVENT_MESSAGE : `${line}\r\n`, threadId: null }; }
    if (!event || typeof event !== 'object' || !('type' in event))
      return { display: MALFORMED_EVENT_MESSAGE, threadId: null };
    const record = event as Record<string, unknown>;
    if (record.type === 'turn.failed' && !line.includes('\x1b') && failedAtLimit(record.error))
      this.limit = { reachedAt: new Date().toISOString(), reachedType: null, windows: [] };
    this.work.observe(record);
    this.observeCommand(record);
    const said = record.type === 'item.completed' ? record.item as { type?: unknown; text?: unknown } | null : null;
    if (said?.type === 'agent_message' && typeof said.text === 'string') this.message = said.text;
    const observed = observedEvent(record);
    if (observed) {
      if (observed.kind === 'file-change' && (observed.result === 'failed' || observed.result === 'completed'))
        this.trackChange(record, observed.result === 'failed');
      if (observed.tokens) {
        const next = observed.tokens;
        if (this.usage === undefined) this.usage = { ...next };
        else if (this.usage && (next.inputTokens !== this.usage.inputTokens
          || next.cachedInputTokens !== this.usage.cachedInputTokens || next.outputTokens !== this.usage.outputTokens))
          this.usage = null;
      }
      if (this.observed.length >= 100 && this.observed.shift()?.tokens) this.trimmedReceipt = true;
      this.observed.push(observed);
    }
    if (this.displayEvent) return { display: this.displayEvent(record), threadId: null };
    if (record.type === 'thread.started' && typeof record.thread_id === 'string' && UUID.test(record.thread_id)) {
      if (this.threadId && this.threadId !== record.thread_id) return { display: '[Codex meldete eine weitere Gesprächs-ID; Zuordnung bleibt unverändert.]\r\n', threadId: null };
      if (this.threadId) return { display: '', threadId: null };
      this.threadId = record.thread_id;
      return { display: this.ephemeral
        ? `Codex-Lauf-ID (nicht zum Fortsetzen gespeichert): ${record.thread_id}\r\n`
        : `Codex-Gespräch: ${record.thread_id}\r\n`, threadId: record.thread_id };
    }
    if (record.type === 'turn.started') return { display: 'Codex bearbeitet den Auftrag.\r\n', threadId: null };
    if (record.type === 'turn.completed') return {
      display: observed?.kind === 'error' ? 'Codex-Durchlauf fehlgeschlagen.\r\n' : 'Codex-Durchlauf beendet.\r\n', threadId: null };
    if (record.type === 'item.started' && record.item && typeof record.item === 'object') {
      const item = record.item as Record<string, unknown>;
      if (item.type === 'command_execution' && typeof item.command === 'string') return { display: `> ${item.command.slice(0, 2_000)}\r\n`, threadId: null };
      if (item.type === 'file_change') return { display: 'Codex meldet eine Dateiänderung.\r\n', threadId: null };
      if (item.type === 'mcp_tool_call') return { display: `MCP-Aufruf gestartet: ${shortLabel(item.server, 'Server')}/${shortLabel(item.tool, 'Werkzeug')}\r\n`, threadId: null };
      if (item.type === 'web_search') return { display: `Websuche gestartet: ${shortLabel(item.query, 'Suchanfrage')}\r\n`, threadId: null };
      if (item.type === 'collab_tool_call') return { display: `Agentenkoordination gestartet: ${shortLabel(item.tool, 'Werkzeug')}\r\n`, threadId: null };
    }
    if (record.type === 'item.completed' && record.item && typeof record.item === 'object') {
      const item = record.item as Record<string, unknown>;
      if (item.type === 'agent_message' && typeof item.text === 'string') return { display: `${lines(item.text)}\r\n`, threadId: null };
      if (item.type === 'command_execution') {
        const output = typeof item.aggregated_output === 'string' ? lines(item.aggregated_output.slice(0, 20_000)) : '';
        const command = typeof item.command === 'string' ? `: ${shortLabel(item.command, 'Befehl')}` : '';
        const result = typeof item.exit_code === 'number' ? `Exit ${item.exit_code}` : 'Exit-Code unbekannt';
        const excerpt = output ? `${output}${output.endsWith('\n') ? '' : '\r\n'}` : '';
        return { display: `${excerpt}Befehl beendet (${result})${command}\r\n`, threadId: null };
      }
      if (item.type === 'file_change') {
        const changes = Array.isArray(item.changes) ? item.changes : [];
        const paths = changes.flatMap((change) => change && typeof change === 'object' && 'path' in change && typeof change.path === 'string' ? [change.path.slice(0, 160)] : []).slice(0, 3);
        const result = item.status === 'completed' ? 'Dateiänderung abgeschlossen'
          : item.status === 'failed' ? 'Dateiänderung fehlgeschlagen' : 'Dateiänderung mit unklarem Ergebnis';
        return { display: `${result}${paths.length ? `: ${paths.join(', ')}${changes.length > paths.length ? ' …' : ''}` : ''}.\r\n`, threadId: null };
      }
      if (item.type === 'mcp_tool_call') return { display: `MCP-Aufruf ${toolResult(item.status)}: ${shortLabel(item.server, 'Server')}/${shortLabel(item.tool, 'Werkzeug')}\r\n`, threadId: null };
      if (item.type === 'web_search') return { display: `Websuche ${toolResult(item.status)}.\r\n`, threadId: null };
      if (item.type === 'collab_tool_call') return { display: `Agentenkoordination ${toolResult(item.status)}: ${shortLabel(item.tool, 'Werkzeug')}\r\n`, threadId: null };
      if (item.type === 'error') return { display: `Codex-Hinweis: ${shortLabel(item.message, 'Keine lesbare Fehlermeldung vorhanden.')}\r\n`, threadId: null };
    }
    if (record.type === 'error' || record.type === 'turn.failed') {
      const direct = typeof record.message === 'string' ? record.message.trim() : '';
      const nested = record.error && typeof record.error === 'object' && 'message' in record.error && typeof record.error.message === 'string'
        ? record.error.message.trim() : '';
      const message = direct || nested || 'Keine lesbare Fehlermeldung vorhanden.';
      return { display: `Codex-Fehler: ${message.slice(0, 4_000)}\r\n`, threadId: null };
    }
    // Codex emits many machine-readable bookkeeping events. Never dump their
    // raw JSON into the interactive transcript when no human rendering exists.
    return { display: '', threadId: null };
  }
}
