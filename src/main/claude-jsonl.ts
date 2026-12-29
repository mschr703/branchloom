import { claudeConversationOption } from '../shared/agent-run-rights';
import { STUDIO_SERVER } from '../shared/roblox-studio';
import { codexTokenUsage, type CodexTokenUsage, type RunReceipt, type RunWorkCounts } from '../shared/usage';
import type { CodexEventBatch } from './codex-observed-events';
import type { CodexUsageLimit } from './codex-usage-limit';
import { claudeUsageLimit } from './claude-usage-limit';
import { OpenCommands, type CommandEvidence, type OpenCommand } from './open-commands';

/** One line can hold a whole file that the agent wrote or read. */
const MAX_LINE = 4 * 1024 * 1024;
const MAX_CALLS = 50_000;
const MAX_COMMAND_OUTPUT = 20_000;
const FORMAT = '--output-format';
const EDITS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const COMMANDS = new Set(['Bash', 'PowerShell']);
const HELPERS = new Set(['Task', 'Agent']);

/** Claude Code reports tokens, tools and cost only in this form. A profile that asks for another one keeps it and stays unmeasured. */
export const claudeStreamArgs = (args: readonly string[]): string[] =>
  args.some(arg => arg === FORMAT || arg.startsWith(FORMAT + '=')) ? [...args]
    : [...args, FORMAT, 'stream-json', ...(args.includes('--verbose') ? [] : ['--verbose'])];
export const streamsClaude = (args: readonly string[]): boolean =>
  args[args.indexOf(FORMAT) + 1] === 'stream-json' && args.includes(FORMAT) || args.includes(FORMAT + '=stream-json');

/** A profile without persistence or structured output can start, but cannot supply a conversation ID. */
export const keepsClaudeConversation = (args: readonly string[]): boolean =>
  streamsClaude(claudeStreamArgs(args)) && !claudeConversationOption(args) && !args.some(arg => /^--no-session-persistence(?:=|$)/.test(arg));

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : null;
const count = (value: unknown): number | null => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const label = (value: unknown, fallback: string): string => typeof value !== 'string' ? fallback
  : value.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) || fallback;
const lines = (text: string) => text.replace(/\r?\n/g, '\r\n');

/** What a tool gave back, as far as it is text. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map(part => fields(part)?.type === 'text' && typeof part.text === 'string' ? part.text : '').join('') : '';
}

const studioTool = (name: string) => name.startsWith(`mcp__${STUDIO_SERVER}__`) ? name.slice(STUDIO_SERVER.length + 7) : null;
const studioWords: Partial<Record<string, string>> = { script_read: 'Skript lesen', multi_edit: 'Skript ändern', script_search: 'Skripte suchen', script_grep: 'Skripte durchsuchen',
  search_game_tree: 'Spiel durchsuchen', inspect_instance: 'Objekt ansehen', execute_luau: 'Luau ausführen', get_console_output: 'Ausgabe lesen', screen_capture: 'Bild ansehen',
  video_capture: 'Video aufnehmen', character_navigation: 'Figur bewegen', user_keyboard_input: 'Tasten drücken', user_mouse_input: 'Maus bewegen', start_stop_play: 'Testspiel',
  get_studio_state: 'Zustand ansehen', get_best_practices: 'Anleitung lesen', list_roblox_skills: 'Anleitungen suchen', get_roblox_skill: 'Anleitung lesen', http_get: 'Anleitung lesen',
  search_asset: 'Modelle suchen', insert_asset: 'Modell einfügen', generate_mesh: 'Modell erzeugen', generate_procedural_model: 'Modell erzeugen', generate_material: 'Material erzeugen',
  generate_texture: 'Textur erzeugen', generate_scene: 'Szene erzeugen', segment_mesh: 'Modell zerlegen', wait_job_finished: 'Auf das Ergebnis warten' };
const named = (name: string) => { const tool = studioTool(name); return tool === null ? name : `Roblox Studio, ${studioWords[tool] ?? tool}`; };

/** Decodes the event stream of one `claude -p`. Lines that are no events stay readable, as from a version without the stream. */
export class ClaudeJsonlOutput {
  private pending = '';
  private dropping = false;
  private plain = '';
  private said = '';
  private signedOut = false;
  private answer: string | null | undefined;
  private tokens: CodexTokenUsage | null = null;
  private written: number | null = null;
  private model: string | null = null;
  private cost: number | null = null;
  private begun = false;
  private partial = false;
  private changed = false;
  private receiptChanged = false;
  private ended = false;
  private conversation: string | null = null;
  private limit: CodexUsageLimit | null = null;
  private limitSession: string | null = null;
  private rejection: CodexUsageLimit | null = null;
  private readonly calls = new Map<string, string>();
  private readonly running = new OpenCommands();
  private readonly refused = new Set<string>();
  private unchecked = false;
  private readonly work = { commands: 0, fileChanges: 0, tools: 0, subagents: 0 };

  /** `keeps`: the conversation of this run may be continued later, so its ID is reported. `commands`: the run was started to run commands too. */
  constructor(private readonly keeps = false, private readonly commands = false, private readonly evidence?: CommandEvidence) {}

  /** The usage limit that ended the run. Null while it works and after any other end. */
  usageLimit(): CodexUsageLimit | null { return this.answer === null ? this.limit : null; }
  /** Claude Code goes on after a refused edit and says so itself. */
  incompleteFileChange(): boolean { return false; }
  tokenUsage(): CodexTokenUsage | null { return this.tokens && { ...this.tokens }; }
  receipt(): RunReceipt { return { model: this.model, reportedCost: this.cost, cacheWriteTokens: this.written }; }
  workCounts(): RunWorkCounts | null { return this.begun ? { ...this.work, cacheWriteTokens: this.written, partial: this.partial } : null; }
  /** The closing answer. Without a stream it is what the program printed, and null after a reported failure. */
  finalMessage(): string | null { return this.answer === undefined ? this.plain.trim() ? this.plain : null : this.answer; }
  /** Only what the closing event named as the answer. Printed text can also be a prompt or a warning. */
  report(): string | null { return this.answer ?? null; }
  /** What the run proves about the account on this device. Null when it ended without an answer for another reason. */
  signIn(): 'missing' | 'works' | null { return typeof this.answer === 'string' ? 'works' : this.answer === null && this.signedOut ? 'missing' : null; }

  /** The command that the agent or one of its helpers is waiting for. */
  openCommand(): OpenCommand | null { return this.running.oldest(); }

  /** Only totals. The history of single events belongs to Codex and names it. */
  drainEvents(): CodexEventBatch {
    const batch: CodexEventBatch = [];
    if (this.changed) { this.changed = false; batch.counts = this.workCounts() ?? undefined; }
    if (this.receiptChanged) { this.receiptChanged = false; batch.receipt = this.receipt(); }
    // A run can report more than once. Only the last total is the total of the run.
    if (this.ended && this.tokens) { this.ended = false; batch.usageAfterTrim = this.tokenUsage(); }
    return batch;
  }

  /** The ID is told once, like Codex does. */
  private told(): string | null {
    const id = this.conversation;
    this.conversation = null;
    return id;
  }

  feed(chunk: string): { display: string; threadId: string | null } {
    let display = '';
    if (this.dropping) {
      const end = chunk.indexOf('\n');
      if (end < 0) return { display, threadId: null };
      this.dropping = false;
      chunk = chunk.slice(end + 1);
    }
    const parts = (this.pending + chunk).split('\n');
    this.pending = parts.pop()!;
    for (const part of parts) display += this.line(part, '\r\n');
    if (this.pending.length > MAX_LINE) {
      this.pending = '';
      this.dropping = true;
      this.lost();
    }
    return { display, threadId: this.told() };
  }

  flush(): { display: string; threadId: string | null } {
    const rest = this.pending;
    this.pending = '';
    this.ended = true;
    return { display: rest ? this.line(rest, '') : '', threadId: this.told() };
  }

  /** The missing line can be the end of a command, so none counts as running any more. */
  private lost(): void { this.forgetLimit(); this.partial = true; this.changed = true; this.running.forget(); this.evidence?.forget(); }

  private line(source: string, end: string): string {
    const text = source.replace(/\r$/, '');
    let event: Fields | null = null;
    if (text.startsWith('{')) {
      try { event = fields(JSON.parse(text)); } catch { this.running.forget(); this.evidence?.forget(); /* Shown as it came. It can have been the end of a command. */ }
    }
    if (!event || typeof event.type !== 'string') {
      if (text.trim()) this.forgetLimit();
      // Kept to the length of a closing answer, which stands at the end.
      this.plain = (this.plain + text + (end && '\n')).slice(-16_000);
      return text + end;
    }
    if (!this.begun) { this.begun = true; this.changed = true; }
    this.observeLimit(event);
    // A helper's conversation, answer and final figures do not belong to this card.
    if (event.parent_tool_use_id != null && (event.type === 'result' || (event.type === 'system' && event.subtype === 'init'))) return '';
    if (event.type === 'system') return this.start(event);
    if (event.type === 'assistant') return this.assistant(event);
    if (event.type === 'user') return this.toolResults(event);
    return event.type === 'result' ? this.result(event) : '';
  }

  private forgetLimit(): void { this.limit = this.rejection = null; }

  // Only the parent run can stop the round. The ID, when present, stays inside this decoder.
  private observeLimit(event: Fields): void {
    if (event.parent_tool_use_id != null) return;
    if (this.answer !== undefined) return this.forgetLimit();
    if (event.type === 'system' && event.subtype === 'init') this.forgetLimit();
    else if (event.type !== 'assistant' && event.type !== 'rate_limit_event' && event.type !== 'result') return;
    if (event.session_id !== undefined) {
      const id = event.session_id;
      if (typeof id !== 'string' || !id || id.length > 128 || (this.limitSession && id !== this.limitSession))
        return this.forgetLimit();
      this.limitSession = id;
    }
    if (event.type === 'rate_limit_event')
      this.limit = this.rejection = claudeUsageLimit(fields(event.rate_limit_info) ?? {});
    if (event.type === 'assistant') {
      // A regular message breaks a direct rejection → failure pair. Keep the provider's
      // time only for a later explicit rate_limit from the same parent session.
      if (event.error === 'rate_limit' && fields(event.message) && event.is_api_error_message !== false)
        this.limit = this.rejection ?? { reachedAt: new Date().toISOString(), reachedType: null, windows: [] };
      else if (event.error != null || event.is_api_error_message === true) this.forgetLimit();
      else this.limit = null;
    }
    if (event.type === 'result' && (event.is_error !== true || (event.subtype !== 'success' && event.subtype !== 'error_during_execution')))
      this.forgetLimit();
  }

  private start(event: Fields): string {
    if (event.subtype === 'permission_denied' && typeof event.tool_use_id === 'string' && this.refused.size < MAX_CALLS) this.refused.add(event.tool_use_id);
    const unchecked = this.withoutCheck(event);
    if (event.subtype !== 'init') return unchecked;
    this.sawModel(event.model);
    if (this.keeps && typeof event.session_id === 'string') this.conversation = event.session_id;
    return `Claude Code bearbeitet den Auftrag.\r\n${unchecked}`;
  }

  /** Without its safety check Claude Code leaves the mode it was started in, and only says so in passing. */
  private withoutCheck(event: Fields): string {
    if (!this.commands || this.unchecked || typeof event.permissionMode !== 'string' || event.permissionMode === 'auto') return '';
    this.unchecked = true;
    return 'Claude Code prüft Befehle mit diesem Modell oder Konto nicht selbst. Dieser Lauf ändert deshalb nur Dateien.\r\n';
  }

  /** The chosen name can be an alias. The program says which model it stands for. */
  private sawModel(value: unknown): void {
    if (this.model || typeof value !== 'string' || !/^[\w.:@/[\]-]{1,120}$/.test(value)) return;
    this.model = value;
    this.receiptChanged = true;
  }

  private assistant(event: Fields): string {
    if (event.parent_tool_use_id == null && event.error === 'authentication_failed') this.signedOut = true;
    const parts = fields(event.message)?.content;
    if (!Array.isArray(parts)) return '';
    // Helpers of the agent count, but only the agent itself speaks here.
    const own = !event.parent_tool_use_id;
    let display = '';
    for (const part of parts.map(fields)) {
      if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim() && own) {
        this.said = part.text.trim();
        display += lines(this.said) + '\r\n';
      } else if (part?.type === 'tool_use') {
        const shown = this.call(part, own);
        if (own) display += shown;
      }
    }
    return display;
  }

  private call(part: Fields, own: boolean): string {
    const name = label(part.name, 'Werkzeug'), input = fields(part.input) ?? {};
    if (typeof part.id === 'string') {
      if (this.calls.has(part.id)) return '';
      if (this.calls.size >= MAX_CALLS) { this.lost(); return ''; }
      this.calls.set(part.id, name);
    }
    this.changed = true;
    // Claude Code only looks up its own tools here.
    if (name === 'ToolSearch') return '';
    if (COMMANDS.has(name)) {
      this.work.commands++;
      this.running.begin(part.id, input.command);
      if (own) this.evidence?.begin(part.id, input.command);
      return `> ${lines(String(input.command ?? '').slice(0, 2_000))}\r\n`;
    }
    if (EDITS.has(name)) {
      this.work.fileChanges++;
      return `Dateiänderung: ${label(input.file_path ?? input.notebook_path, 'Datei')}\r\n`;
    }
    if (HELPERS.has(name)) {
      this.work.subagents++;
      return `Unteragent gestartet: ${label(input.description, name)}\r\n`;
    }
    this.work.tools++;
    if (name === 'WebSearch') return `Websuche gestartet: ${label(input.query, 'Suchanfrage')}\r\n`;
    const inStudio = studioTool(name);
    if (inStudio) {
      const about = input.file_path ?? input.target_file, act = inStudio === 'start_stop_play' ? `Testspiel ${Object.values(input).includes(true) ? 'starten' : 'beenden'}` : studioWords[inStudio] ?? inStudio;
      return `Roblox Studio, ${act}${about === undefined ? '' : `: ${label(about, '')}`}\r\n`;
    }
    const server = /^mcp__(.+?)__(.+)$/.exec(name);
    if (server) return `MCP-Aufruf gestartet: ${server[1]}/${server[2]}\r\n`;
    const about = input.file_path ?? input.pattern ?? input.path ?? input.url;
    return `${name}${about === undefined ? '' : `: ${label(about, '')}`}\r\n`;
  }

  private toolResults(event: Fields): string {
    const parts = fields(event.message)?.content;
    if (!Array.isArray(parts)) return '';
    let display = '';
    for (const part of parts.map(fields)) {
      if (part?.type !== 'tool_result') continue;
      this.running.end(part.tool_use_id);
      if (event.parent_tool_use_id) continue;
      const name = this.calls.get(String(part.tool_use_id));
      const command = name !== undefined && COMMANDS.has(name);
      const text = command || part.is_error === true ? resultText(part.content).slice(0, MAX_COMMAND_OUTPUT).trimEnd() : '';
      if (command) this.evidence?.end(part.tool_use_id, text, part.is_error !== true && !this.refused.has(String(part.tool_use_id)));
      if (text) display += lines(text) + '\r\n';
      const failed = this.refused.has(String(part.tool_use_id)) ? 'abgelehnt' : 'fehlgeschlagen';
      if (command) display += part.is_error === true ? `Befehl ${failed}.\r\n` : 'Befehl beendet.\r\n';
      else if (part.is_error === true) display += `${name === undefined ? 'Werkzeug' : named(name)} ${failed}.\r\n`;
    }
    return display;
  }

  private result(event: Fields): string {
    const failed = event.is_error === true || event.subtype !== 'success';
    const text = typeof event.result === 'string' ? event.result : '';
    this.answer = failed ? null : text;
    this.measure(event);
    const errors = Array.isArray(event.errors) ? event.errors.filter(item => typeof item === 'string').join('\n') : '';
    const words = (text || (failed ? errors : '')).trim();
    // The answer usually was the last thing the agent said.
    const shown = words && words !== this.said ? lines(words) + '\r\n' : '';
    this.said = '';
    return shown + (failed ? `Claude Code hat abgebrochen (${label(event.subtype === 'success' ? 'Fehler' : event.subtype, 'Fehler')}).\r\n` : 'Claude Code ist fertig.\r\n')
      + (failed && this.signedOut ? 'Claude Code ist nicht angemeldet. Den Befehl zum Anmelden findest du in Branchloom unter „Agenten“.\r\n' : '');
  }

  /** Totals of the whole run. Only the figures by model contain the helpers, the others count the agent alone. */
  private measure(event: Fields): void {
    const models = Object.entries(fields(event.modelUsage) ?? {}).map(([name, value]) => ({ name, use: fields(value) ?? {} }));
    const sum = (key: string) => models.reduce<number | null>((total, { use }) => {
      const value = count(use[key]);
      return total === null || value === null ? null : total + value;
    }, 0);
    const own = fields(event.usage) ?? {};
    const parts = models.length ? [sum('inputTokens'), sum('cacheCreationInputTokens'), sum('cacheReadInputTokens'), sum('outputTokens')]
      : [count(own.input_tokens), count(own.cache_creation_input_tokens ?? 0), count(own.cache_read_input_tokens ?? 0), count(own.output_tokens)];
    if (parts.every(value => value !== null)) {
      const [fresh, written, cached, output] = parts as number[];
      const tokens = codexTokenUsage(fresh! + written! + cached!, cached, output);
      // A crash reports zeros. They say nothing about what was used before it.
      if (tokens && tokens.inputTokens + tokens.outputTokens > 0) {
        this.tokens = tokens;
        this.written = written!;
        this.changed = true;
      }
    }
    if (typeof event.total_cost_usd === 'number' && Number.isFinite(event.total_cost_usd) && event.total_cost_usd > 0) {
      this.cost = event.total_cost_usd;
      this.receiptChanged = true;
    }
    if (models.length === 1) this.sawModel(models[0]!.name);
  }
}
