import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IPty } from 'node-pty';
import { afterEach, expect, it, vi } from 'vitest';
import { dropLateInput, releaseQuietTerminal, spawn } from '../../src/main/pty-process';

const load = createRequire(import.meta.url);

/** The console connection behind node-pty's own WindowsTerminal. It stays silent until a test sends data. */
class QuietConsole {
  innerPid = 0;
  exitCode: number | undefined;
  readonly fd = -1;
  readonly pty = 1;
  readonly outSocket = Object.assign(new EventEmitter(), { readable: true });
  readonly inSocket = Object.assign(new EventEmitter(), { write: vi.fn() });
  readonly kill = vi.fn();
  readonly resize = vi.fn();
  readonly onError = vi.fn();
  connect(pid: number) { this.innerPid = pid; this.outSocket.emit('ready_datapipe'); }
}

function quietTerminal() {
  const native = load('node-pty/lib/windowsPtyAgent') as { WindowsPtyAgent: unknown };
  const { WindowsTerminal } = load('node-pty/lib/windowsTerminal') as {
    WindowsTerminal: new (file: string, args: string[], options: object) => IPty;
  };
  const original = native.WindowsPtyAgent;
  const agent = new QuietConsole();
  native.WindowsPtyAgent = function () { return agent; };
  try { return { agent, child: new WindowsTerminal('agent.exe', [], { cols: 100, rows: 30 }) }; }
  finally { native.WindowsPtyAgent = original; }
}

afterEach(() => { vi.useRealTimers(); });

it('shows why a quiet terminal needs help: node-pty holds a stop back until the first output', () => {
  const { agent, child } = quietTerminal();
  agent.connect(4321);
  child.kill();
  expect(agent.kill).not.toHaveBeenCalled();
  agent.outSocket.emit('data', 'first output');
  expect(agent.kill).toHaveBeenCalledOnce();
});

it('stops a connected terminal at once although it never printed anything', () => {
  const { agent, child } = quietTerminal();
  releaseQuietTerminal(child);
  agent.connect(4321);
  child.kill();
  expect(agent.kill).toHaveBeenCalled();
});

it('releases the console of a quiet program that has already ended', () => {
  const { agent, child } = quietTerminal();
  releaseQuietTerminal(child);
  agent.connect(4321);
  agent.outSocket.emit('close');
  child.kill();
  expect(agent.kill).toHaveBeenCalled();
});

it('keeps a stop that was requested before the terminal was connected', () => {
  vi.useFakeTimers();
  const { agent, child } = quietTerminal();
  releaseQuietTerminal(child);
  child.kill();
  vi.advanceTimersByTime(2_000);
  expect(agent.kill).not.toHaveBeenCalled();
  agent.connect(4321);
  vi.advanceTimersByTime(1_000);
  expect(agent.kill).toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('delivers waiting input and a new size to a program that reads before it prints', () => {
  vi.useFakeTimers();
  const { agent, child } = quietTerminal();
  releaseQuietTerminal(child);
  const received: string[] = [];
  child.onData(data => received.push(data));
  child.write('prompt');
  child.resize(120, 40);
  agent.connect(4321);
  expect(agent.inSocket.write).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1_000);
  expect(agent.inSocket.write.mock.calls).toEqual([['prompt']]);
  expect(agent.resize).toHaveBeenCalledWith(120, 40);
  expect(received.join('')).toBe('');
});

it('survives text that a closing console no longer takes', () => {
  const { agent, child } = quietTerminal();
  expect(() => agent.inSocket.emit('error', Object.assign(new Error('write EOF'), { code: 'EOF' }))).toThrow('write EOF');
  dropLateInput(child);
  expect(() => agent.inSocket.emit('error', Object.assign(new Error('write EOF'), { code: 'EOF' }))).not.toThrow();
});

it.each(['output', 'exit'] as const)('stops watching after the first %s', reason => {
  vi.useFakeTimers();
  const { agent, child } = quietTerminal();
  releaseQuietTerminal(child);
  const received: string[] = [];
  child.onData(data => received.push(data));
  agent.connect(4321);
  if (reason === 'output') agent.outSocket.emit('data', 'ready');
  else agent.outSocket.emit('close');
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(1_000);
  expect(received).toEqual(reason === 'output' ? ['ready'] : []);
});

/** Hide what the console itself sends, as the Windows 10 console does until the program prints. */
function hideConsoleStart(child: IPty) {
  const socket = (child as unknown as { _socket: EventEmitter })._socket;
  const emit = socket.emit.bind(socket);
  socket.emit = (name, ...args) => name === 'data' && args[0] !== '' && !String(args[0]).includes('PROGRAM')
    ? true : emit(name, ...args);
}

const running = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

it.runIf(process.platform === 'win32')('stops a real program while a long text is still on its way to it', async () => {
  const failures: string[] = [], note = (error: Error) => { failures.push(error.message); };
  process.on('uncaughtException', note);
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cols: 100, rows: 30 });
  try {
    let ended = false;
    child.onExit(() => { ended = true; });
    await vi.waitFor(() => { expect(child.pid).toBeGreaterThan(0); }, { timeout: 20_000, interval: 10 });
    await new Promise(resolve => setTimeout(resolve, 500));
    for (let part = 0; part < 200; part++) child.write('long prompt '.repeat(300));
    child.kill();
    await vi.waitFor(() => { expect(ended).toBe(true); }, { timeout: 10_000, interval: 50 });
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(failures).toEqual([]);
  } finally {
    process.off('uncaughtException', note);
    try { child.kill(); } catch { /* Already closed. */ }
  }
}, 60_000);

it.runIf(process.platform === 'win32')('ends a real quiet process and passes input to another one', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-quiet-terminal-'));
  const pidFile = join(root, 'pid.txt');
  const children: IPty[] = [];
  const start = (script: string, ...args: string[]) => {
    const child = spawn(process.execPath, ['-e', script, ...args], { cwd: root, cols: 100, rows: 30 });
    hideConsoleStart(child);
    children.push(child);
    return child;
  };
  try {
    const idle = start('require("fs").writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)', pidFile);
    let ended = false;
    idle.onExit(() => { ended = true; });
    await vi.waitFor(() => { expect(existsSync(pidFile) && readFileSync(pidFile, 'utf8')).toMatch(/^\d+$/); }, { timeout: 20_000, interval: 50 });
    const pid = Number(readFileSync(pidFile, 'utf8'));
    expect(running(pid)).toBe(true);
    idle.kill();
    await vi.waitFor(() => { expect(ended).toBe(true); expect(running(pid)).toBe(false); }, { timeout: 10_000, interval: 50 });

    let output = '';
    let exitCode: number | undefined;
    const reader = start('process.stdin.once("data", data => { console.log("PROGRAM read " + data.toString().trim()); process.exit(0); })');
    reader.onData(data => { output += data; });
    reader.onExit(event => { exitCode = event.exitCode; });
    reader.write('synthetic prompt\r');
    await vi.waitFor(() => { expect(exitCode).toBe(0); }, { timeout: 20_000, interval: 50 });
    expect(output).toContain('PROGRAM read synthetic prompt');
  } finally {
    for (const child of children) try { child.kill(); } catch { /* Already closed. */ }
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}, 60_000);
