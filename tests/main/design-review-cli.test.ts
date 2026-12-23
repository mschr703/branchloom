import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canReviewDesign, runDesignReview, type DesignReviewInput } from '../../src/main/design-review-cli';
import { png } from './finished-card';

const fake = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn(), data: (_text: string) => {},
  diagnostic: (_text: string) => {}, exit: (_event: { exitCode: number }) => {} }));
vi.mock('../../src/main/cli', () => ({
  resolveExecutable: (name: string) => '/trusted/bin/' + name,
  resolveAgentLauncher: vi.fn((name: string) => ({ executable: '/trusted/bin/' + name, prefixArgs: [] })),
}));
vi.mock('../../src/main/codex-pipe-process', () => ({
  CodexPipeProcess: class {
    constructor(...args: unknown[]) { fake.start(...args); }
    onData(callback: typeof fake.data) { fake.data = callback; }
    onDiagnostic(callback: typeof fake.diagnostic) { fake.diagnostic = callback; }
    onExit(callback: typeof fake.exit) { fake.exit = callback; }
    kill() { if (fake.stop() !== false) fake.exit({ exitCode: 1 }); }
  },
}));

const codex = { id: 'a', name: 'Codex', kind: 'codex' as const, command: 'codex', args: [], model: 'gpt-test', enabled: true };
const claude = { id: 'b', name: 'Claude Code', kind: 'claude' as const, command: 'claude', args: [], model: null, enabled: true };
const image = (name: string) => ({ name, from: 'page' as const, width: 20, height: 10, takenAt: '2026-12-23T10:00:00.000Z', png: png(20, 10) });
const input = (change: Partial<DesignReviewInput> = {}): DesignReviewInput => ({ agent: codex, effort: null, prompt: 'Judge this change.',
  images: [image('page-20x10.png'), image('page-10x20.png')], places: ['page.css', 'page-20x10.png', 'page-10x20.png'], signal: new AbortController().signal, ...change });
const improve = { verdict: 'improve', reason: 'The price is hard to read.', points: [{ place: 'page.css', text: 'Gray on gray. Use the text color.' }] };
const fromCodex = (value: unknown) => '{"type":"thread.started"}\n{"type":"turn.started"}\n'
  + JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(value) } }) + '\n{"type":"turn.completed","usage":{"input_tokens":9,"cached_input_tokens":1,"output_tokens":3}}\n';
const fromClaude = (value: unknown, more: object = {}) => '{"type":"system","subtype":"init","tools":["StructuredOutput"]}\n{"type":"assistant","message":{"content":[]}}\n'
  + JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: value, usage: { input_tokens: 4, cache_creation_input_tokens: 2, cache_read_input_tokens: 5, output_tokens: 3 }, ...more }) + '\n';
const call = () => { const [executable, args, options] = fake.start.mock.calls.at(-1)! as [string, string[], { cwd: string; stdin: string; env: NodeJS.ProcessEnv }]; return { executable, args, ...options }; };
async function answered(value: unknown, change: Partial<DesignReviewInput> = {}) {
  const pending = runDesignReview(input(change));
  fake.data(change.agent?.kind === 'claude' ? fromClaude(value) : fromCodex(value));
  fake.exit({ exitCode: 0 });
  return pending;
}

afterEach(() => {
  vi.useRealTimers(); vi.unstubAllEnvs();
  for (const [, , { cwd }] of fake.start.mock.calls) expect(existsSync(cwd)).toBe(false);
  vi.clearAllMocks();
});

describe('one design review', () => {
  it('starts Codex without tools, with the pictures as files and the material on standard input', async () => {
    const pending = runDesignReview(input({ effort: 'high' }));
    const { executable, args, cwd, stdin } = call();
    expect(executable).toBe('/trusted/bin/codex');
    expect(args).toEqual(expect.arrayContaining(['--sandbox', 'read-only', '--ephemeral', '--ignore-user-config', 'shell_tool', 'model_reasoning_effort="high"', 'gpt-test']));
    expect(args[args.indexOf('--image') + 1]).toBe('page-20x10.png,page-10x20.png');
    // The list of pictures would otherwise swallow the mark for standard input.
    expect(args.indexOf('--image') + 2).not.toBe(args.lastIndexOf('-'));
    expect(args.at(-1)).toBe('-');
    expect(readFileSync(join(cwd, 'page-20x10.png'))).toEqual(png(20, 10));
    expect(stdin).toBe('Judge this change.');
    fake.data(fromCodex(improve)); fake.exit({ exitCode: 0 });
    await expect(pending).resolves.toEqual(improve);
  });

  it('starts Claude Code without tools, own settings of the project or saved sessions', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'synthetic'); vi.stubEnv('SOME_PRIVATE_VALUE', 'private');
    const pending = runDesignReview(input({ agent: { ...claude, model: 'claude-test' }, effort: 'high' }));
    const { executable, args, stdin, env } = call();
    expect(executable).toBe('/trusted/bin/claude');
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args).toEqual(expect.arrayContaining(['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands', 'dontAsk', 'claude-test', 'high']));
    expect(args.join(' ')).not.toContain('Judge this change.');
    expect(env.ANTHROPIC_API_KEY).toBe('synthetic');
    expect(env).not.toHaveProperty('SOME_PRIVATE_VALUE');
    const { type, message } = JSON.parse(stdin) as { type: string; message: { role: string; content: { type: string; text?: string; source?: { media_type: string; data: string } }[] } };
    expect([type, message.role]).toEqual(['user', 'user']);
    expect(message.content.map(part => part.type)).toEqual(['text', 'image', 'text', 'image', 'text']);
    expect(message.content[0]!.text).toBe('page-20x10.png');
    expect(Buffer.from(message.content[1]!.source!.data, 'base64')).toEqual(png(20, 10));
    expect(message.content.at(-1)!.text).toBe('Judge this change.');
    fake.data(fromClaude(improve)); fake.exit({ exitCode: 0 });
    await expect(pending).resolves.toEqual(improve);
  });

  it.each([['codex', codex], ['claude', claude]])('reads a good and an open verdict of %s', async (_, agent) => {
    await expect(answered({ verdict: 'fits', reason: 'Everything matches.', points: [] }, { agent })).resolves.toEqual({ verdict: 'fits', reason: 'Everything matches.', points: [] });
    await expect(answered({ verdict: 'unclear', reason: 'The page is missing.', points: [] }, { agent })).resolves.toMatchObject({ verdict: 'unclear' });
  });

  it('repairs what is harmless: a place nobody named, too many points, points next to a good verdict', async () => {
    const point = (text: string, place = '') => ({ place, text });
    await expect(answered({ ...improve, points: [point('First.', 'secret/other.ts'), point('Second.', 'page.css')] }))
      .resolves.toMatchObject({ points: [{ place: null, text: 'First.' }, { place: 'page.css', text: 'Second.' }] });
    expect((await answered({ ...improve, points: Array.from({ length: 9 }, (_, index) => point('Point ' + index)) })).points).toHaveLength(5);
    await expect(answered({ ...improve, verdict: 'fits' })).resolves.toMatchObject({ verdict: 'improve' });
  });

  it.each<[string, unknown]>([
    ['no point although something should change', { ...improve, points: [] }],
    ['an unknown verdict', { ...improve, verdict: 'approved' }],
    ['no reason', { ...improve, reason: ' ' }],
    ['a key in the answer', { ...improve, reason: 'ghp_' + 'a1B2'.repeat(9) }],
    ['control characters', { ...improve, points: [{ place: '', text: 'a\u001b[31mb' }] }],
    ['a list of plain words', { ...improve, points: ['Bigger'] }],
    ['far too much text', { ...improve, points: [{ place: '', text: 'x'.repeat(2_000) }] }],
    ['nothing usable', null],
  ])('refuses %s', async (_, value) => {
    await expect(answered(value)).rejects.toMatchObject({ problem: 'answer' });
    await expect(answered(value, { agent: claude })).rejects.toMatchObject({ problem: 'answer' });
  });

  it.each([['codex', codex], ['claude', claude]])('names the reason when %s fails, takes too long or is stopped', async (_, agent) => {
    let pending = runDesignReview(input({ agent }));
    fake.exit({ exitCode: 1 });
    await expect(pending).rejects.toMatchObject({ problem: 'failed' });

    const controller = new AbortController();
    pending = runDesignReview(input({ agent, signal: controller.signal }));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ problem: 'stopped' });
    expect(fake.stop).toHaveBeenCalledTimes(1);
    await expect(runDesignReview(input({ agent, signal: controller.signal }))).rejects.toMatchObject({ problem: 'stopped' });

    vi.useFakeTimers();
    pending = runDesignReview(input({ agent }));
    const late = expect(pending).rejects.toMatchObject({ problem: 'timeout' });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await late;
  });

  it('does not take an error text of Claude Code for an answer', async () => {
    let pending = runDesignReview(input({ agent: claude }));
    fake.data(fromClaude(undefined, { is_error: true, result: 'Not logged in' })); fake.exit({ exitCode: 1 });
    await expect(pending).rejects.toMatchObject({ problem: 'failed' });
    pending = runDesignReview(input({ agent: claude }));
    fake.data(fromClaude(improve, { is_error: true })); fake.exit({ exitCode: 0 });
    await expect(pending).rejects.toMatchObject({ problem: 'failed' });
  });

  it('stops Claude Code as soon as it uses a tool nobody offered', async () => {
    const pending = runDesignReview(input({ agent: claude }));
    fake.data(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: {} }] } }) + '\n');
    await expect(pending).rejects.toMatchObject({ problem: 'failed' });
    expect(fake.stop).toHaveBeenCalledTimes(1);
  });

  it('works without a picture', async () => {
    await answered(improve, { images: [] });
    expect(call().args).not.toContain('--image');
    await answered(improve, { images: [], agent: claude });
    expect((JSON.parse(call().stdin) as { message: { content: unknown[] } }).message.content).toHaveLength(1);
  });

  it('takes only profiles whose start options it knows', async () => {
    expect([codex, claude].map(canReviewDesign)).toEqual([true, true]);
    for (const agent of [{ ...codex, enabled: false }, { ...claude, enabled: false }, { ...claude, args: ['--settings', 'other.json'] }, { ...claude, command: '/tmp/claude' },
      { ...claude, model: '--tools' }, { ...codex, kind: 'gemini' as const, command: 'gemini' }]) {
      expect(canReviewDesign(agent)).toBe(false);
      await expect(runDesignReview(input({ agent }))).rejects.toMatchObject({ problem: 'failed' });
    }
    expect(fake.start).not.toHaveBeenCalled();
  });
});
