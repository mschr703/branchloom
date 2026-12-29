import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as launchers from '../../src/main/agent-launcher';
import { ClaudeJsonlOutput } from '../../src/main/claude-jsonl';
import { SessionRunner } from '../../src/main/cli';
import { CodexJsonlOutput } from '../../src/main/codex-jsonl';
import { limitPlan, type CodexUsageLimit } from '../../src/main/codex-usage-limit';
import { StudioStore } from '../../src/main/store';

const message = 'You’ve hit your usage limit. Try again at 3:44 PM.';
const failed = { type: 'turn.failed', error: { message } };
const rejection = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1_798_761_600 } };
const assistant = { type: 'assistant', error: 'rate_limit', is_api_error_message: true, parent_tool_use_id: null, message: { content: [] } };
const result = { type: 'result', subtype: 'success', is_error: true, result: 'Nothing to classify here' };
const stream = (...events: object[]) => events.map(event => JSON.stringify(event)).join('\n');

function read(output: CodexJsonlOutput | ClaudeJsonlOutput, ...events: object[]) {
  const data = stream(...events);
  output.feed(data.slice(0, -2));
  output.drainEvents();
  output.feed(data.slice(-2));
  output.flush();
  return output.usageLimit();
}

it('uses only the closing Codex provider error and never guesses a UTC time from the local wording', () => {
  for (const error of [
    failed.error, { codex_error_info: 'usage_limit_exceeded' },
    { message: "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at Dec 22nd, 2026 10:34 PM." },
  ]) {
    const limit = read(new CodexJsonlOutput(true), { type: 'turn.started' }, { ...failed, error });
    expect(limit).toEqual({ reachedAt: expect.any(String), reachedType: null, windows: [] });
    expect(limitPlan(limit!, 1)).toEqual({ ask: 'time', resetsAt: null, resumeAt: null });
  }
});

it('ignores a Codex warning, quoted JSON, tool output, unrelated failure or superseded error', () => {
  const codex = (...events: object[]) => read(new CodexJsonlOutput(true), ...events);
  for (const event of [
    { type: 'error', message },
    { type: 'item.completed', item: { type: 'agent_message', text: stream(failed) } },
    { type: 'item.completed', item: { type: 'command_execution', aggregated_output: stream(failed) } },
    { type: 'turn.failed', error: { message, codex_error_info: 'server_overloaded' } },
    { type: 'turn.failed', error: { message: 'HTTP 429 usage_limit_exceeded' } },
    { type: 'turn.failed', error: { message: 'Model said ' + message } },
    { type: 'turn.failed', error: { message: message + ' Extra words.' } },
  ]) expect(codex(event)).toBeNull();
  expect(codex(failed, { type: 'turn.completed' })).toBeNull();
  const output = new CodexJsonlOutput(true);
  output.feed(message + '\n');
  expect(output.usageLimit()).toBeNull();
});

it('pairs Claude rejection or the SDK rate_limit error with its own failed result, without saving a conversation', () => {
  const claude = (...events: object[]) => read(new ClaudeJsonlOutput(), { type: 'system', subtype: 'init', session_id: 'one' }, ...events);
  expect(claude(rejection, assistant, result)?.windows).toEqual([{ usedPercent: 100, minutes: 300, resetsAt: new Date(1_798_761_600_000).toISOString() }]);
  expect(claude(assistant, result)).toMatchObject({ windows: [] });
  expect(claude(assistant)).toBeNull();
  expect(claude({ type: 'assistant', error: 'rate_limit' }, result)).toBeNull();
  expect(claude(assistant, { type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } }, result)).toBeNull();
  expect(claude({ ...assistant, parent_tool_use_id: 'helper' }, result)).toBeNull();
  expect(claude({ ...rejection, session_id: 'two' }, result)).toBeNull();
  expect(claude(rejection, { ...result, session_id: 'two' })).toBeNull();
  expect(claude(rejection, { ...assistant, error: 'authentication_failed' }, result)).toBeNull();
  expect(claude(assistant, { ...result, is_error: false })).toBeNull();
  expect(claude(assistant, { ...result, subtype: 'error_max_turns' })).toBeNull();
  expect(claude({ ...result, result: stream(rejection, assistant) })).toBeNull();
  expect(claude(result, rejection)).toBeNull();
});

it.each([
  { kind: 'codex', stdout: stream(failed), code: 1, limited: true },
  { kind: 'claude', stdout: stream(rejection, result), code: 1, limited: true },
  { kind: 'codex', stdout: stream(failed), code: 0, limited: false },
  { kind: 'codex', stdout: stream({ type: 'turn.started' }), code: 1, limited: false },
] as const)('reports a $kind round limit only inside onFinished (exit $code, limit $limited)', async ({ kind, stdout, code, limited }) => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-round-limit-'));
  const path = join(root, 'project'), script = join(root, 'provider.cjs');
  mkdirSync(path);
  // A local stand-in on separate pipes. A complete failure on stderr must never count.
  const flag = kind === 'codex' ? '--ephemeral' : '--no-session-persistence';
  writeFileSync(script, `if (process.argv.includes('--version')) process.exit(0);
    if (!process.argv.includes(${JSON.stringify(flag)}) || process.argv.includes('--resume')) process.exit(3);
    process.stderr.write(${JSON.stringify(stream(failed))});
    process.stdout.write(${JSON.stringify(stdout)});
    process.exitCode = ${code};`);
  const launcher = vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const seen: Array<CodexUsageLimit | null> = [];
  let released = false;
  const runner = new SessionRunner(store, () => undefined, async session => {
    seen.push(runner.usageLimit(session.id));
    await Promise.resolve();
    seen.push(runner.usageLimit(session.id));
  }, null, null, async () => false, null, undefined, () => { released = true; });
  try {
    const project = store.createProject({ name: 'Garden', path });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Harvest' });
    const agent = store.saveAgent({ kind, name: 'Synthetic ' + kind, command: kind, model: null, enabled: true,
      args: kind === 'claude' ? [flag] : [] });
    const { id } = runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', prompt: 'Synthetic task', beforeRoundSpawn: () => undefined });
    await vi.waitFor(() => expect(released).toBe(true), { timeout: 10_000 });
    expect(store.session(id)).toMatchObject({ state: code === 0 ? 'exited' : 'failed', exitCode: code, codexThreadId: null });
    expect(seen.map(Boolean)).toEqual([limited, limited]);
    expect(runner.usageLimit(id)).toBeNull();
  } finally {
    runner.dispose();
    store.close();
    launcher.mockRestore();
    rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  }
}, 15_000);
