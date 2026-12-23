import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { DeviceManagerEffort } from '../shared/device-manager';
import type { ReviewProblem } from '../shared/design-review';
import type { AgentPreset } from '../shared/types';
import { codexTokenUsage, type CodexTokenUsage } from '../shared/usage';
import { resolveAgentLauncher, resolveExecutable } from './cli';
import { CodexPipeProcess } from './codex-pipe-process';
import { beginModelCall } from './model-calls';
import { removeFolder } from './remove-folder';
import { reviewerEnvironment } from './visual-review-cli';

const MAX_OUTPUT = 1024 * 1024;
/** Claude Code answers a schema through this name. It is not a tool that can do anything. */
const ANSWER = 'StructuredOutput';

export class ReviewFailure extends Error {
  constructor(readonly problem: ReviewProblem) { super('Review: ' + problem); }
}

const environment = () => reviewerEnvironment(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_GIT_BASH_PATH', 'PATHEXT', 'COMSPEC', 'ProgramFiles', 'SystemDrive']);

/** Never executes a path or start option from the profile, only the installed program. */
export function isClaudeReviewer(agent: AgentPreset): boolean {
  if (agent?.enabled !== true || agent.kind !== 'claude' || !Array.isArray(agent.args) || agent.args.length) return false;
  if (agent.model !== null && !/^[a-z0-9][a-z0-9._[\]-]{0,127}$/i.test(agent.model)) return false;
  if (agent.command === 'claude') return true;
  const standard = resolveExecutable('claude', environment());
  return !!standard && (agent.command === standard || agent.command === basename(standard));
}

function launch(agent: AgentPreset, cwd: string, input: ClaudeReviewInput): CodexPipeProcess {
  const env = environment();
  const launcher = resolveAgentLauncher('claude', env);
  if (!isClaudeReviewer(agent) || !launcher || launcher.prefixArgs.length > 1 ||
    (launcher.prefixArgs.length && !/[\\/]@anthropic-ai[\\/]claude-code[\\/]cli\.js$/i.test(launcher.prefixArgs[0]!))) throw new ReviewFailure('failed');
  const args = [...launcher.prefixArgs, '-p', '--safe-mode', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands',
    '--permission-mode', 'dontAsk', '--no-session-persistence', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--system-prompt', 'You review finished work. You have no tools and change nothing.', '--json-schema', JSON.stringify(input.schema)];
  if (agent.model) args.push('--model', agent.model);
  if (input.effort) args.push('--effort', input.effort);
  const content = [...input.images.flatMap(({ name, png }) => [{ type: 'text', text: name },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } }]), { type: 'text', text: input.prompt }];
  return new CodexPipeProcess(launcher.executable, args, { cwd, env, stdin: JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n' });
}

type Answer<T> = { value: T; tokens: CodexTokenUsage | null };
function receive<T>(child: CodexPipeProcess, { signal, limit, validate }: ClaudeReviewInput<T>): Promise<Answer<T>> {
  return new Promise((resolve, reject) => {
    let answer: Answer<T> | undefined, stopped: ReviewProblem | undefined, pending = '', size = 0, finished = false;
    let grace: NodeJS.Timeout | undefined;
    const timeout = setTimeout(() => stop('timeout'), limit);
    const abort = () => stop('stopped');
    function finish(exitCode: number) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      clearTimeout(grace);
      signal.removeEventListener('abort', abort);
      if (!stopped && exitCode === 0 && answer && !pending.trim()) resolve(answer);
      else reject(new ReviewFailure(stopped ?? 'failed'));
    }
    function stop(problem: ReviewProblem) {
      if (stopped || finished) return;
      stopped = problem;
      grace = setTimeout(() => { stopped = 'lingering'; finish(-1); }, 3_000);
      try { child.kill(); } catch { /* Wait for the end or report that nobody confirmed it. */ }
    }
    function line(source: string) {
      const event = JSON.parse(source);
      if (event?.type === 'assistant') {
        const parts: unknown = event.message?.content;
        if (Array.isArray(parts) && parts.some(part => part?.type === 'tool_use' && part.name !== ANSWER)) throw new ReviewFailure('failed');
      }
      if (event?.type !== 'result') return;
      if (answer || event.is_error !== false || event.subtype !== 'success')
        throw new ReviewFailure(event.subtype === 'error_max_structured_output_retries' ? 'answer' : 'failed');
      let value: T;
      try { value = validate(event.structured_output); } catch { throw new ReviewFailure('answer'); }
      const { input_tokens: fresh, cache_creation_input_tokens: written = 0, cache_read_input_tokens: cached = 0, output_tokens: output } = event.usage ?? {};
      answer = { value, tokens: codexTokenUsage(fresh + written + cached, cached, output) };
    }
    const measured = (data: string) => {
      if ((size += data.length) > MAX_OUTPUT) stop('failed');
      return !stopped && !finished;
    };
    child.onExit(({ exitCode }) => finish(exitCode));
    child.onDiagnostic(measured);
    child.onData(data => {
      if (stopped || finished || !measured(data)) return;
      const lines = (pending + data).split('\n');
      pending = lines.pop()!;
      try { for (const source of lines) if (source.trim()) line(source); }
      catch (error) { stop(error instanceof ReviewFailure ? error.problem : 'failed'); }
    });
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

export interface ClaudeReviewInput<T = unknown> {
  signal: AbortSignal; schema: object; prompt: string; images: { name: string; png: Buffer }[];
  effort: DeviceManagerEffort | null; limit: number; validate: (value: unknown) => T;
}

/** One answer of Claude Code in an empty folder, without tools, settings, extensions or a saved conversation. */
export async function runIsolatedClaudeReview<T>(agent: AgentPreset, input: ClaudeReviewInput<T>): Promise<T> {
  if (input.signal.aborted) throw new ReviewFailure('stopped');
  const cwd = mkdtempSync(join(tmpdir(), 'branchloom-review-'));
  try {
    const child = launch(agent, cwd, input);
    const call = beginModelCall();
    try {
      const { value, tokens } = await receive(child, input);
      call.end(true, tokens);
      return value;
    } finally { call.end(false, null); }
  } finally {
    try { removeFolder(cwd); } catch { throw new ReviewFailure('lingering'); }
  }
}
