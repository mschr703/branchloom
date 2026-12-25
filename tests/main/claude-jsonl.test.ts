import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as launchers from '../../src/main/agent-launcher';
import { ClaudeJsonlOutput, claudeStreamArgs, streamsClaude } from '../../src/main/claude-jsonl';
import { SessionRunner } from '../../src/main/cli';
import { runHandoffs } from '../../src/main/run-handoff';
import { StudioStore } from '../../src/main/store';
import { commandRuns } from '../../src/main/stuck-runs';
import { runLocalMemberProcess } from '../../src/main/team-member-worker';

/** Shaped like the documented stream of `claude -p`. Every value is made up. */
const says = (content: unknown[], parent: string | null = null) => ({ type: 'assistant', parent_tool_use_id: parent, message: { role: 'assistant', content, usage: { input_tokens: 3, output_tokens: 1 } } });
const text = (value: string) => ({ type: 'text', text: value });
const tool = (id: string, name: string, input: unknown = {}) => ({ type: 'tool_use', id, name, input });
const gives = (id: string, content: unknown, failed = false, parent: string | null = null) => ({ type: 'user', parent_tool_use_id: parent,
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...(failed && { is_error: true }) }] } });
const start = { type: 'system', subtype: 'init', model: 'claude-opus-5-6', tools: ['Bash'], session_id: 'private-session' };
const models = { 'claude-opus-5-6': { inputTokens: 100, outputTokens: 40, cacheReadInputTokens: 800, cacheCreationInputTokens: 60, costUSD: .02 },
  'claude-haiku-5-5': { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: .001 } };
const done = (more: object = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: 'The beds know their day.', total_cost_usd: .021,
  usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 800, cache_creation_input_tokens: 60 }, modelUsage: models, ...more });
const stream = (...events: object[]) => events.map(event => JSON.stringify(event) + '\n').join('');
const run = (...events: object[]) => {
  const output = new ClaudeJsonlOutput();
  const shown = output.feed(stream(...events)).display + output.flush().display;
  return { output, shown: shown.split('\r\n').filter(Boolean) };
};

describe('the event stream of Claude Code', () => {
  it('is asked for once and never against the profile', () => {
    expect(claudeStreamArgs(['--add-dir', 'x'])).toEqual(['--add-dir', 'x', '--output-format', 'stream-json', '--verbose']);
    expect(claudeStreamArgs(['--verbose'])).toEqual(['--verbose', '--output-format', 'stream-json']);
    for (const own of [['--output-format', 'json'], ['--output-format=text']]) {
      expect(claudeStreamArgs(own)).toEqual(own);
      expect(streamsClaude(own)).toBe(false);
    }
    for (const own of [claudeStreamArgs([]), ['--output-format=stream-json', '--verbose']]) expect(streamsClaude(own)).toBe(true);
    expect(streamsClaude(['stream-json'])).toBe(false);
  });

  it('reads as a short account of the work', () => {
    const { shown } = run(start, says([text('I look at the plan.'), tool('1', 'Read', { file_path: 'plan.md' })]), gives('1', 'the whole file'),
      says([tool('2', 'Bash', { command: 'npm test' })]), gives('2', [text('12 passed\n')]), says([tool('3', 'Edit', { file_path: 'beds.ts' })]), gives('3', 'ok'),
      says([tool('4', 'mcp__garden__water', {})]), gives('4', 'No water', true), says([tool('5', 'Task', { description: 'Check the paths' })]),
      says([text('Only for the agent.'), tool('6', 'Bash', { command: 'git log' })], '5'), gives('6', 'private helper output', false, '5'),
      says([text('The beds know their day.')]), done());
    expect(shown).toEqual(['Claude Code bearbeitet den Auftrag.', 'I look at the plan.', 'Read: plan.md', '> npm test', '12 passed', 'Befehl beendet.',
      'Dateiänderung: beds.ts', 'MCP-Aufruf gestartet: garden/water', 'No water', 'mcp__garden__water fehlgeschlagen.', 'Unteragent gestartet: Check the paths',
      'The beds know their day.', 'Claude Code ist fertig.']);
  });

  it('says in words what the agent does in Roblox Studio', () => {
    const studio = (id: string, name: string, input: object) => tool(id, `mcp__branchloom_studio__${name}`, input);
    const { shown } = run(start, says([tool('0', 'ToolSearch', { query: 'select:mcp__branchloom_studio__script_read' }), studio('1', 'script_read', { target_file: 'game.ServerScriptService.Tische' }), studio('2', 'multi_edit', { file_path: 'game.ServerScriptService.Tische' }),
      studio('3', 'start_stop_play', { is_start: true }), studio('4', 'get_console_output', {}), studio('5', 'screen_capture', {}), studio('6', 'start_stop_play', { is_start: false }),
      studio('7', 'execute_luau', { code: 'print(1)' }), studio('8', 'insert_asset', {})]), gives('8', 'Not found', true), done());
    expect(shown.slice(1, -2)).toEqual(['Roblox Studio, Skript lesen: game.ServerScriptService.Tische', 'Roblox Studio, Skript ändern: game.ServerScriptService.Tische',
      'Roblox Studio, Testspiel starten', 'Roblox Studio, Ausgabe lesen', 'Roblox Studio, Bild ansehen', 'Roblox Studio, Testspiel beenden', 'Roblox Studio, Luau ausführen',
      'Roblox Studio, Modell einfügen', 'Not found', 'Roblox Studio, Modell einfügen fehlgeschlagen.']);
  });

  it('says when Claude Code refused a command, which is no failure of the command', () => {
    const refused = (id: string, name: string) => ({ type: 'system', subtype: 'permission_denied', tool_name: name, tool_use_id: id, message: 'Reason: Branchloom Push' });
    const { shown } = run(start, says([tool('1', 'Bash', { command: 'git push' })]), refused('1', 'Bash'), gives('1', 'Permission denied. Reason: Branchloom Push', true),
      says([tool('2', 'Write', { file_path: '/other/plan.md' })]), refused('2', 'Write'), gives('2', 'Permission denied.', true), says([tool('3', 'Bash', { command: 'npm test' })]), gives('3', '1 failed', true), done());
    expect(shown.slice(1, -2)).toEqual(['> git push', 'Permission denied. Reason: Branchloom Push', 'Befehl abgelehnt.',
      'Dateiänderung: /other/plan.md', 'Permission denied.', 'Write abgelehnt.', '> npm test', '1 failed', 'Befehl fehlgeschlagen.']);
  });

  it('says once when a run that may run commands has no safety check for them', () => {
    const only = 'Claude Code prüft Befehle mit diesem Modell oder Konto nicht selbst. Dieser Lauf ändert deshalb nur Dateien.';
    const status = (permissionMode: string) => ({ type: 'system', subtype: 'status', status: null, permissionMode });
    const shown = (commands: boolean, ...events: object[]) => new ClaudeJsonlOutput(false, commands).feed(stream(...events)).display.split('\r\n').filter(line => line === only).length;
    // Found out before the start of the conversation or only with the first request.
    expect(shown(true, status('default'), { ...start, permissionMode: 'default' })).toBe(1);
    expect(shown(true, { ...start, permissionMode: 'auto' }, status('default'), status('default'))).toBe(1);
    expect(shown(true, { ...start, permissionMode: 'auto' }, { type: 'system', subtype: 'status', status: 'compacting' }, status('auto'))).toBe(0);
    expect(shown(false, { ...start, permissionMode: 'acceptEdits' }, status('default'))).toBe(0);
  });

  it('counts the work of the agent and its helpers once', () => {
    const twice = says([tool('1', 'Bash', { command: 'npm test' })]);
    const { output } = run(start, twice, twice, says([tool('2', 'Write'), tool('3', 'NotebookEdit'), tool('4', 'Grep'), tool('5', 'Agent')]), says([tool('6', 'Bash')], '5'), done());
    expect(output.workCounts()).toEqual({ commands: 2, fileChanges: 2, tools: 1, subagents: 1, cacheWriteTokens: 60, partial: false });
  });

  it('takes the totals of every model from the end and leaves the placeholders of single messages', () => {
    const { output } = run(start, says([text('Hello')]), done());
    // 100 + 60 + 800 and 10 of the helper, 40 + 5
    expect(output.tokenUsage()).toEqual({ inputTokens: 970, cachedInputTokens: 800, outputTokens: 45 });
    expect(output.receipt()).toEqual({ model: 'claude-opus-5-6', reportedCost: .021, cacheWriteTokens: 60 });
    expect(run(start, says([text('Hello')])).output.tokenUsage()).toBeNull();
    expect(run(start, done({ modelUsage: undefined })).output.tokenUsage()).toEqual({ inputTokens: 960, cachedInputTokens: 800, outputTokens: 40 });
  });

  it('keeps the last measured total when a later report holds only zeros or nonsense', () => {
    const zero = { usage: { input_tokens: 0, output_tokens: 0 }, modelUsage: {}, total_cost_usd: 0 };
    for (const more of [zero, { usage: { input_tokens: -4, output_tokens: 'x' }, modelUsage: {}, total_cost_usd: -1 }]) {
      const { output } = run(start, done(), done(more));
      expect(output.tokenUsage()).toEqual({ inputTokens: 970, cachedInputTokens: 800, outputTokens: 45 });
      expect(output.receipt().reportedCost).toBe(.021);
    }
    expect(run(start, done({ ...zero, is_error: true, subtype: 'error_during_execution', result: undefined })).output.tokenUsage()).toBeNull();
    // A report that goes on replaces the one before, because it holds the whole run.
    const { output } = run(start, done(), done({ total_cost_usd: .5, modelUsage: { 'claude-opus-5-6': { ...models['claude-opus-5-6'], inputTokens: 200 } } }));
    expect([output.tokenUsage()!.inputTokens, output.receipt().reportedCost]).toEqual([1060, .5]);
  });

  it('hands over the total once at the end and nothing that names the work', () => {
    const output = new ClaudeJsonlOutput();
    output.feed(stream(start, says([tool('1', 'Bash', { command: 'secret' })]), done()));
    const during = output.drainEvents();
    expect([during.length, during.counts?.commands, during.receipt?.model, during.usageAfterTrim]).toEqual([0, 1, 'claude-opus-5-6', undefined]);
    output.flush();
    expect(output.drainEvents().usageAfterTrim).toEqual({ inputTokens: 970, cachedInputTokens: 800, outputTokens: 45 });
    expect(output.drainEvents()).toEqual([]);
  });

  it('names the reason of a failure and never takes it for an answer', () => {
    const limit = run(start, done({ is_error: true, result: 'You have hit your limit' }));
    expect(limit.shown.slice(-2)).toEqual(['You have hit your limit', 'Claude Code hat abgebrochen (Fehler).']);
    expect(limit.output.finalMessage()).toBeNull();
    const turns = run(start, says([text('Half done')]), { type: 'result', subtype: 'error_max_turns', is_error: false, errors: ['Too many turns'] });
    expect(turns.shown.slice(-2)).toEqual(['Too many turns', 'Claude Code hat abgebrochen (error_max_turns).']);
    expect(turns.output.finalMessage()).toBeNull();
    expect(run(start, done()).output.finalMessage()).toBe('The beds know their day.');
    // Nobody can follow "run /login" in a run without a terminal.
    const reason = 'Not logged in · Please run /login';
    const signedOut = run(start, { ...says([text(reason)]), error: 'authentication_failed' }, done({ is_error: true, result: reason }));
    expect(signedOut.shown.slice(-3)).toEqual([reason, 'Claude Code hat abgebrochen (Fehler).', 'Claude Code ist nicht angemeldet. Den Befehl zum Anmelden findest du in Branchloom unter „Agenten“.']);
    expect(signedOut.output.signIn()).toBe('missing');
    // Another failure proves nothing about it, and neither does a run that never came to its end.
    expect([limit, turns, run(start, done()), run(start)].map(({ output }) => output.signIn())).toEqual([null, null, 'works', null]);
  });

  it('reads any split of the stream the same way and keeps lines that are no events', () => {
    const whole = stream(start, says([text('Grün 🌱')]), done());
    const output = new ClaudeJsonlOutput();
    let shown = '';
    for (const part of whole.match(/[^]{1,7}/g)!) shown += output.feed(part).display;
    expect(shown + output.flush().display).toBe('Claude Code bearbeitet den Auftrag.\r\nGrün 🌱\r\nThe beds know their day.\r\nClaude Code ist fertig.\r\n');
    const old = new ClaudeJsonlOutput();
    expect(old.feed('{broken\nPlain answer\n').display + old.feed('without end').display + old.flush().display).toBe('{broken\r\nPlain answer\r\nwithout end');
    expect([old.finalMessage(), old.workCounts(), old.tokenUsage()]).toEqual(['{broken\nPlain answer\nwithout end', null, null]);
  });

  it('drops a line without an end instead of filling the memory, and says that figures are missing', () => {
    const output = new ClaudeJsonlOutput();
    output.feed(stream(start));
    for (let i = 0; i < 5; i++) output.feed('{"type":"user","message":"' + 'x'.repeat(1024 * 1024));
    expect(output.feed('still the same line\n' + stream(says([tool('1', 'Bash', { command: 'ls' })]))).display).toBe('> ls\r\n');
    expect(output.workCounts()).toMatchObject({ commands: 1, partial: true });
  });
});

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => { vi.restoreAllMocks(); for (const step of cleanup.splice(0).reverse()) await step(); });

/** Plays `claude -p` with its stream. No real program and no model take part. */
function standIn(output: string, code = 0) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-claude-stream-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }));
  const script = join(root, 'claude.cjs');
  writeFileSync(script, `if (process.argv[2] === '--version') { console.log('2.1.357 (Claude Code)'); process.exit(0); }
    process.stdout.write(${JSON.stringify(output)}); process.exitCode = ${code};`);
  return { root, script };
}

describe('a card run with Claude Code', () => {
  it('keeps tokens, steps, model and reported cost, also after a restart', async () => {
    const { root, script } = standIn(stream(start, says([tool('1', 'Bash', { command: 'npm test' })]), gives('1', '12 passed'),
      done({ result: 'Handoff\nNew: The beds know their day.\nUse: harvestDay(bed)' })));
    const repo = join(root, 'garden'), file = join(root, 'studio.sqlite');
    mkdirSync(repo); writeFileSync(join(repo, 'plan.md'), 'Beds\n');
    for (const args of [['init', '-q'], ['add', '.'], ['commit', '-qm', 'Baseline']])
      execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], { cwd: repo, windowsHide: true });
    vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
    let store = new StudioStore(file);
    cleanup.push(() => store.close());
    const project = store.createProject({ name: 'Garden', path: repo });
    const agent = store.saveAgent({ name: 'Simulated Claude', kind: 'claude', command: 'claude', args: [], model: 'opus', enabled: true });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Show harvest day' });
    let released = 0;
    const runner = new SessionRunner(store, () => undefined, undefined, null, null, undefined, null, undefined, () => { released++; });
    const { id } = runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot' });
    await vi.waitFor(() => expect(released).toBe(1), { interval: 50 });
    expect(store.session(id)).toMatchObject({ state: 'exited', exitCode: 0 });
    expect(store.session(id).output).toContain('> npm test\r\n12 passed\r\n');
    expect(store.session(id).output).not.toMatch(/"type"|private-session/);
    expect(runHandoffs(store, { projectId: project.id, cardId: card.id })).toMatchObject([{ notes: { new: 'The beds know their day.', use: 'harvestDay(bed)' } }]);
    runner.dispose();
    store.close();
    store = new StudioStore(file);
    const [usage] = store.usageSessions({ projectId: project.id, since: new Date(Date.now() - 86_400_000).toISOString() }).sessions;
    // The profile only says "opus". The program names the model behind it.
    expect(usage).toMatchObject({ id, launch: { provider: 'claude', model: 'claude-opus-5-6' }, reportedCost: .021,
      tokens: { inputTokens: 970, cachedInputTokens: 800, outputTokens: 45 }, work: { commands: 1, cacheWriteTokens: 60, partial: false } });
  });
});

it('knows the command a card run is waiting for, and nothing once the run has ended', async () => {
  const { root, script } = standIn(''), go = join(root, 'go'), folder = join(root, 'garden');
  mkdirSync(folder);
  writeFileSync(script, `if (process.argv[2] === '--version') { console.log('2.1.357 (Claude Code)'); process.exit(0); }
    process.stdout.write(${JSON.stringify(stream(start, says([tool('1', 'Bash', { command: 'npm run dev' })])))});
    const timer = setInterval(() => { if (!require('node:fs').existsSync(${JSON.stringify(go)})) return; clearInterval(timer); process.stdout.write(${JSON.stringify(stream(gives('1', 'ready'), done()))}); }, 50);`);
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
  const store = new StudioStore(join(root, 'studio.sqlite'));
  cleanup.push(() => store.close());
  const project = store.createProject({ name: 'Garden', path: folder });
  const agent = store.saveAgent({ name: 'Simulated Claude', kind: 'claude', command: 'claude', args: [], model: null, enabled: true });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Show harvest day' });
  const runner = new SessionRunner(store, () => undefined), { id } = runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot' });
  cleanup.push(() => runner.dispose());
  await vi.waitFor(() => expect(runner.lastSign(id)?.command?.command).toBe('npm run dev'), { interval: 50 });
  writeFileSync(go, '');
  await vi.waitFor(() => expect(store.session(id).state).toBe('exited'), { interval: 50 });
  expect(runner.lastSign(id)).toBeNull();
});

describe('a team card run with Claude Code', () => {
  it('shows the account of the work and reports the figures to this device only', async () => {
    const { root, script } = standIn(stream(start, says([tool('1', 'Bash', { command: 'npm test' })]), gives('1', '12 passed'), done()));
    const events: Array<{ type: string; data: string }> = [], measured = vi.fn();
    expect(await runLocalMemberProcess({ executable: process.execPath, args: [script], cwd: root, claudeJson: true, onUsage: measured, onEvent: event => events.push(event) })).toBe(0);
    const shown = events.filter(event => event.type === 'output').map(event => event.data).join('');
    expect(shown).toContain('12 passed');
    expect(shown).not.toContain('"type"');
    expect(events.some(event => event.type === 'raw')).toBe(false);
    expect(measured).toHaveBeenCalledWith({ inputTokens: 970, cachedInputTokens: 800, outputTokens: 45 }, { model: 'claude-opus-5-6', reportedCost: .021, cacheWriteTokens: 60 });
  });

  it('reads on to the end when a run shows more than the local log keeps', async () => {
    const reads = Array.from({ length: 30 }, (_, index) => [says([tool(String(index), 'Bash', { command: `cat part-${index}` })]), gives(String(index), 'line '.repeat(3_000))]).flat();
    const { root, script } = standIn(stream(start, ...reads, says([tool('last', 'Bash', { command: 'npm test' })]), gives('last', '12 passed'), done()));
    let shown = 0, printed = '';
    const measured = vi.fn(), answer = vi.fn();
    expect(await runLocalMemberProcess({ executable: process.execPath, args: [script], cwd: root, claudeJson: true, onUsage: measured, onFinalMessage: answer, onPrinted: text => { printed += text; },
      onEvent: ({ type, data }) => { if (type === 'output') shown += data.length; } })).toBe(0);
    expect(shown).toBeGreaterThan(256 * 1024 - 1);
    expect(shown).toBeLessThan(256 * 1024 + 20_000);
    expect(measured).toHaveBeenCalledWith({ inputTokens: 970, cachedInputTokens: 800, outputTokens: 45 }, expect.objectContaining({ reportedCost: .021 }));
    expect(answer).toHaveBeenCalledOnce();
    // What proves a point of the card often comes at the very end.
    expect(commandRuns(printed).at(-1)).toMatchObject({ command: 'npm test', output: ['12 passed'], good: true });
  });
});

describe('the command an agent waits for', () => {
  const after = (...events: object[]) => run(start, ...events).output.openCommand()?.command ?? null;
  const bash = (id: string, command: string) => says([tool(id, 'Bash', { command })]);
  it('is open from its start until its result comes', () => {
    expect(after()).toBeNull();
    expect(after(bash('1', 'npm run dev'))).toBe('npm run dev');
    expect(after(bash('1', 'npm run dev'), gives('1', 'ready'))).toBeNull();
    expect(after(bash('1', 'npm run dev'), gives('1', 'failed', true))).toBeNull();
    expect(after(says([tool('1', 'Read', { file_path: 'plan.md' })]))).toBeNull();
  });
  it('is the oldest of several, also from a helper', () => {
    expect(after(bash('1', 'npm run dev'), bash('2', 'npm test'))).toBe('npm run dev');
    expect(after(bash('1', 'npm run dev'), bash('2', 'npm test'), gives('1', 'ready'))).toBe('npm test');
    expect(after(says([tool('9', 'Bash', { command: 'npm run watch' })], '5'))).toBe('npm run watch');
    expect(after(says([tool('9', 'Bash', { command: 'npm run watch' })], '5'), gives('9', 'done', false, '5'))).toBeNull();
  });
  it('is not claimed once a part of the stream is missing', () => {
    const output = new ClaudeJsonlOutput();
    output.feed(stream(start, bash('1', 'npm run dev')));
    output.feed('{"type":"user","message":{"broken\n');
    expect(output.openCommand()).toBeNull();
  });
});
