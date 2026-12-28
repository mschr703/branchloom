import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { DeviceManagerEffort } from '../shared/device-manager';
import type { AgentPreset } from '../shared/types';
import type { CodexTokenUsage } from '../shared/usage';
import { claudeArguments, claudeEnvironment, claudeMessage, receiveClaude, ReviewFailure, type ClaudeReading } from './claude-call';
import { resolveAgentLauncher, resolveExecutable } from './cli';
import { CodexPipeProcess } from './codex-pipe-process';
import { beginModelCall } from './model-calls';
import { removeFolder } from './remove-folder';

export { ReviewFailure };

/** Never executes a path or start option from the profile, only the installed program. */
export function isClaudeReviewer(agent: AgentPreset): boolean {
  if (agent?.enabled !== true || agent.kind !== 'claude' || !Array.isArray(agent.args) || agent.args.length) return false;
  if (agent.model !== null && !/^[a-z0-9][a-z0-9._[\]-]{0,127}$/i.test(agent.model)) return false;
  if (agent.command === 'claude') return true;
  const standard = resolveExecutable('claude', claudeEnvironment());
  return !!standard && (agent.command === standard || agent.command === basename(standard));
}

function launch(agent: AgentPreset, cwd: string, input: ClaudeReviewInput): CodexPipeProcess {
  const env = claudeEnvironment();
  const launcher = resolveAgentLauncher('claude', env);
  if (!launcher) throw new ReviewFailure('failed', 'missing');
  if (!isClaudeReviewer(agent) || launcher.prefixArgs.length > 1 ||
    (launcher.prefixArgs.length && !/[\\/]@anthropic-ai[\\/]claude-code[\\/]cli\.js$/i.test(launcher.prefixArgs[0]!))) throw new ReviewFailure('failed');
  const args = [...launcher.prefixArgs, ...claudeArguments(input.role ?? 'You review finished work. You have no tools and change nothing.', input.schema, agent.model, input.effort)];
  const content = [...input.images.flatMap(({ name, png }) => [{ type: 'text', text: name },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } }]), { type: 'text', text: input.prompt }];
  return new CodexPipeProcess(launcher.executable, args, { cwd, env, stdin: claudeMessage(content) });
}

export interface ClaudeReviewInput<T = unknown> extends ClaudeReading<T> {
  /** What the program is there for. Without it, it checks finished work. */
  role?: string;
  schema: object; prompt: string; images: { name: string; png: Buffer }[]; effort: DeviceManagerEffort | null;
  onUsage?: (usage: CodexTokenUsage) => void;
}

/** One answer of Claude Code in an empty folder, without tools, settings, extensions or a saved conversation. */
export async function runIsolatedClaudeReview<T>(agent: AgentPreset, input: ClaudeReviewInput<T>): Promise<T> {
  if (input.signal.aborted) throw new ReviewFailure('stopped');
  const cwd = mkdtempSync(join(tmpdir(), 'branchloom-review-'));
  try {
    const child = launch(agent, cwd, input);
    const call = beginModelCall(agent);
    try {
      const { value, tokens } = await receiveClaude(child, input);
      call.end(true, tokens);
      if (tokens) input.onUsage?.(tokens);
      return value;
    } finally { call.end(false, null); }
  } finally {
    try { removeFolder(cwd); } catch { throw new ReviewFailure('lingering'); }
  }
}
