import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { claudeFailures } from '../shared/claude-failures';
import type { AgentPreset, ColumnEffort } from '../shared/types';
import { codexPackagedArgs, resolveAgentLauncher, type AgentLauncher } from './agent-launcher';
import { ADVISER_ROLE, claudeArguments, claudeEnvironment, claudeMessage, receiveClaude, ReviewFailure } from './claude-call';
import { CodexPipeProcess } from './codex-pipe-process';
import { beginModelCall, callProfile, type CallProfile } from './model-calls';
import type { PlannerInvocation } from './workflow-planner';

export { canAdvise } from '../shared/advice';

/** `missing` is what the place says when Codex is not there. */
export function adviceLauncher({ kind, command }: Pick<AgentPreset, 'kind' | 'command'>, missing: string): AgentLauncher {
  const launcher = kind === 'claude' ? resolveAgentLauncher(command, claudeEnvironment()) : resolveAgentLauncher(command);
  if (!launcher) throw new Error(kind === 'claude' ? claudeFailures.missing : missing);
  return launcher;
}

/** One read-only call in an empty folder outside of the project. The start options of the profile may loosen permissions, so they never go along. */
export function adviceCall(agent: CallProfile, launcher: AgentLauncher, cwd: string, schema: object,
  settings: { model: string | null; effort: ColumnEffort | null }, /** Names of pictures in this folder. */ pictures: readonly string[] = []): PlannerInvocation {
  const { executable, prefixArgs } = launcher, { effort } = settings, model = settings.model ?? agent.model;
  const outputPath = join(cwd, 'reply.json'), profile = callProfile(agent, model);
  if (agent.kind === 'claude') return { executable, cwd, outputPath, profile, claude: { patient: effort === 'xhigh' || effort === 'max' }, ...(pictures.length && { pictures }),
    args: [...prefixArgs, ...claudeArguments(ADVISER_ROLE, schema, model, effort)] };
  const schemaPath = join(cwd, 'schema.json');
  writeFileSync(schemaPath, JSON.stringify(schema));
  return { executable, cwd, outputPath, profile, args: [...prefixArgs, ...codexPackagedArgs(launcher, agent), 'exec', '--ignore-user-config', '--ephemeral',
    // The option takes everything up to the next flag, so another one has to follow.
    ...(pictures.length ? ['--image', pictures.join(',')] : []), '--sandbox', 'read-only', '--skip-git-repo-check', '--output-schema', schemaPath, '--output-last-message', outputPath,
    ...(model ? ['--model', model] : []), ...(effort ? ['--config', `model_reasoning_effort="${effort}"`] : []), '-'] };
}

/** Leaves the answer in the same file as Codex, so that every place checks it in the same way. */
export async function adviseWithClaude({ executable, args, cwd, outputPath, profile, topicCardId, stdin = '', pictures = [], signal = new AbortController().signal }: PlannerInvocation, limit: number): Promise<void> {
  const call = beginModelCall(profile, topicCardId);
  try {
    const child = new CodexPipeProcess(executable, args, { cwd, env: claudeEnvironment(), stdin: claudeMessage([
      ...pictures.flatMap((name, index) => [{ type: 'text', text: `P${index + 1}` },
        { type: 'image', source: { type: 'base64', media_type: name.endsWith('.png') ? 'image/png' : 'image/jpeg', data: readFileSync(join(cwd, name)).toString('base64') } }]),
      { type: 'text', text: stdin }]) });
    const { value, tokens } = await receiveClaude(child, { signal, limit, waiting: true, validate: answer => answer });
    writeFileSync(outputPath, JSON.stringify(value));
    call.end(true, tokens);
  } catch (error) {
    const { problem, reported } = error instanceof ReviewFailure ? error : new ReviewFailure('failed');
    throw new Error(reported ? claudeFailures[reported]
      : `Workflow agent failed or timed out (${problem === 'timeout' ? 'unknown' : problem}). Review its CLI login and model settings.`);
  } finally { call.end(false, null); }
}
