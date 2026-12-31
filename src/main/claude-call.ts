import type { ClaudeCause } from '../shared/claude-failures';
import type { ReviewProblem } from '../shared/design-review';
import { codexTokenUsage, type CodexTokenUsage } from '../shared/usage';
import { reviewerEnvironment } from './agent-launcher';
import type { CodexPipeProcess } from './codex-pipe-process';

// The team service loads this file too. Nothing here may need the desktop or its terminal.

const MAX_OUTPUT = 1024 * 1024;
/** Claude Code answers a schema through this name. It is not a tool that can do anything. */
const ANSWER = 'StructuredOutput';

export class ReviewFailure extends Error {
  /** `reported` is what Claude Code itself named as the reason. */
  constructor(readonly problem: ReviewProblem, readonly reported?: ClaudeCause) { super('Review: ' + problem); }
}

const causes: Record<string, ClaudeCause> = { authentication_failed: 'login', oauth_org_not_allowed: 'login',
  rate_limit: 'limit', billing_error: 'limit', model_not_found: 'model' };

export const claudeEnvironment = () => reviewerEnvironment(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_GIT_BASH_PATH', 'PATHEXT', 'COMSPEC', 'ProgramFiles', 'SystemDrive']);

/** What the program is told to be when somebody asks it about a project. */
export const ADVISER_ROLE = 'You advise people on their project from the supplied material alone. You have no tools and change nothing.';

/** No tools, settings, extensions, questions or saved conversation. Whoever judges the work of others is steered by nothing they wrote into the folder. */
export const claudeReadsOnly = ['--safe-mode', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands',
  '--permission-mode', 'dontAsk', '--no-session-persistence'];

/** One answer in the form of the schema. */
export const claudeArguments = (role: string, schema: object, model: string | null, effort: string | null) => ['-p', ...claudeReadsOnly,
  '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--system-prompt', role, '--json-schema', JSON.stringify(schema),
  ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])];

/** What such a call reads from standard input. */
export const claudeMessage = (content: object[]) => JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n';

type Answer<T> = { value: T; tokens: CodexTokenUsage | null };
export interface ClaudeReading<T> {
  signal: AbortSignal; limit: number; validate: (value: unknown) => T;
  /** Somebody waits for this answer. Then a refused sign-in ends it at once instead of after every repetition. */ waiting?: true;
}
export function receiveClaude<T>(child: CodexPipeProcess, { signal, limit, validate, waiting }: ClaudeReading<T>): Promise<Answer<T>> {
  return new Promise((resolve, reject) => {
    let answer: Answer<T> | undefined, stopped: ReviewProblem | undefined, reported: ClaudeCause | undefined, pending = '', size = 0, finished = false;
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
      else reject(new ReviewFailure(stopped ?? 'failed', reported));
    }
    function stop(problem: ReviewProblem) {
      if (stopped || finished) return;
      stopped = problem;
      grace = setTimeout(() => { stopped = 'lingering'; finish(-1); }, 3_000);
      try { child.kill(); } catch { /* Wait for the end or report that nobody confirmed it. */ }
    }
    function line(source: string) {
      const event = JSON.parse(source);
      if (event?.type === 'assistant' || event?.subtype === 'api_retry') reported = causes[event.error] ?? reported;
      if (waiting && event?.subtype === 'api_retry' && reported === 'login') throw new ReviewFailure('failed');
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
    child.onDiagnostic(data => {
      // An option from a later version is the only thing this call can be too new for.
      if (measured(data) && /unknown option/i.test(data)) reported = 'old';
    });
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
