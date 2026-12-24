import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { executePlanner, type PlannerExecutor, type PlannerInvocation } from '../../src/main/workflow-planner';
import { claudeFailures } from '../../src/shared/claude-failures';
import { claudeStandIn } from './claude-stand-in';
import { planningPaths, planningProject, type Profile } from './planning-paths';

afterEach(() => { vi.restoreAllMocks(); });

/** What lay in the folder of a call when it started. The folder is gone afterwards. */
const files = new Map<string, string[]>();
async function started(name: string, profile: Profile): Promise<PlannerInvocation> {
  let call: PlannerInvocation | undefined;
  await expect(planningPaths[name]!(planningProject(profile), async invocation => {
    call ??= invocation;
    files.set(invocation.cwd, readdirSync(invocation.cwd));
    throw Error('Synthetic stop');
  })).rejects.toThrow();
  if (!call) throw Error('Nothing was started.');
  return call;
}
const given = (args: string[], flag: string) => args.flatMap((arg, index) => arg === flag ? [args[index + 1]] : []);

it('knows every file that starts the read-only command line', () => {
  // cli.ts writes the last message of a card run. That start is an agent at work, not advice.
  // advice-call.ts puts the command line together for the places that call it.
  const starting = readdirSync('src/main').filter(name => name.endsWith('.ts') && !['cli.ts', 'advice-call.ts'].includes(name) && !name.startsWith('smoke-') && /'--output-last-message'|\badviceCall\(/.test(readFileSync(join('src/main', name), 'utf8')));
  expect([...new Set(Object.keys(planningPaths).map(name => name.split(',')[0]))].sort()).toEqual(starting.sort());
});

describe.each(Object.keys(planningPaths))('%s', name => {
  it('passes on exactly the chosen model and level', async () => {
    const { args, executable } = await started(name, { own: 'model-of-the-profile', model: 'chosen-model', effort: 'high' });
    expect(executable).toBe(process.execPath);
    expect(given(args, '--model')).toEqual(['chosen-model']);
    expect(given(args, '--config')).toEqual(['model_reasoning_effort="high"']);
    expect(given(args, '--sandbox')).toEqual(['read-only']);
    expect(args.at(-1)).toBe('-');
  });

  it('takes the model of the profile when none is chosen, and says nothing about a level nobody chose', async () => {
    const { args } = await started(name, { own: 'model-of-the-profile', model: null, effort: null });
    expect(given(args, '--model')).toEqual(['model-of-the-profile']);
    expect(given(args, '--config')).toEqual([]);
  });

  it('leaves both to the program when nothing is set anywhere', async () => {
    const { args } = await started(name, { model: null, effort: null });
    expect(given(args, '--model')).toEqual([]);
    expect(given(args, '--config')).toEqual([]);
  });

  it('starts the Codex of the Windows app on its own', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'branchloom-packaged-'));
    onTestFinished(() => { rmSync(folder, { recursive: true, force: true }); });
    const resources = join(folder, 'WindowsApps', 'OpenAI.Codex_1.0.0', 'app', 'resources'), command = join(resources, 'codex.exe');
    mkdirSync(resources, { recursive: true });
    writeFileSync(command, 'Synthetic');
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    const { args, executable } = await started(name, { command, model: null, effort: null });
    expect(executable).toBe(command);
    expect(args[0]).toBe('--no-daemon');
    expect(args.indexOf('exec')).toBeGreaterThan(0);
  });

  it('asks Claude Code without tools and leaves nothing in its folder', async () => {
    const { args, claude, cwd } = await started(name, { kind: 'claude', own: 'model-of-the-profile', model: 'chosen-model', effort: 'xhigh' });
    expect([given(args, '--model'), given(args, '--effort')]).toEqual([['chosen-model'], ['xhigh']]);
    expect([given(args, '--tools'), given(args, '--setting-sources'), given(args, '--permission-mode')]).toEqual([[''], [''], ['dontAsk']]);
    expect(args).toEqual(expect.arrayContaining(['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence']));
    expect(args).not.toContain('exec');
    expect(claude).toEqual({ patient: true });
    expect(files.get(cwd)).toEqual([]);
  });

  it('takes the model of a Claude Code profile and says nothing about a level nobody chose', async () => {
    const { args } = await started(name, { kind: 'claude', own: 'model-of-the-profile', model: null, effort: null });
    expect([given(args, '--model'), given(args, '--effort')]).toEqual([['model-of-the-profile'], []]);
  });

  it('says what keeps Claude Code from answering', async () => {
    const { command, starts } = claudeStandIn('signed out');
    await expect(planningPaths[name]!(planningProject({ kind: 'claude', command, model: null, effort: null }), executePlanner)).rejects.toThrow(claudeFailures.login);
    expect(starts()).toHaveLength(1);
  });

  it('starts no program whose limits nobody has checked', async () => {
    const execute = vi.fn<PlannerExecutor>();
    await expect((async () => planningPaths[name]!(planningProject({ kind: 'gemini', model: null, effort: null }), execute))()).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });

  it('says when Claude Code is not on this device', async () => {
    await expect(planningPaths[name]!(planningProject({ kind: 'claude', command: 'synthetic-claude-that-is-not-there', model: null, effort: null }), executePlanner)).rejects.toThrow(claudeFailures.missing);
  });
});
