import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { IPty } from 'node-pty';
import { endRun, markRun, type MarkedRun } from './git-bash-processes';

/** The narrow process surface used by a card session. A one-shot run has no terminal resize. */
export type AgentProcess = Pick<IPty, 'pid' | 'cols' | 'rows' | 'onData' | 'onExit' | 'write' | 'resize' | 'kill'> & {
  onDiagnostic?: (listener: (text: string) => void) => { dispose(): void };
  /** Ends the run with every command it started, while the app stays open. Its exit is reported when nothing of it is left. */
  stop?: () => void;
};

/**
 * A PTY is suitable for the interactive agent, but Windows ConPTY inserts
 * visual wraps and cursor commands into long JSONL records and answers. A
 * one-shot run of Codex or Claude Code therefore uses separate stdout/stderr
 * pipes. No shell is involved.
 */
export class CodexPipeProcess implements AgentProcess {
  readonly pid: number;
  readonly cols = 100;
  readonly rows = 30;
  private readonly stdoutListeners = new Set<(text: string) => void>();
  private readonly stderrListeners = new Set<(text: string) => void>();
  private readonly exitListeners = new Set<(event: { exitCode: number }) => void>();
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly marked: MarkedRun;
  private stopping: Promise<unknown> | null = null;

  constructor(executable: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; stdin?: string }) {
    this.marked = markRun(options.env, options.cwd);
    this.child = spawn(executable, args, {
      cwd: options.cwd, env: this.marked.env, shell: false, windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.pid = this.child.pid ?? -1;
    const stdout = new StringDecoder('utf8');
    const stderr = new StringDecoder('utf8');
    this.child.stdout.on('data', (data: Buffer) => {
      const text = stdout.write(data);
      if (text) for (const listener of this.stdoutListeners) listener(text);
    });
    this.child.stderr.on('data', (data: Buffer) => {
      const text = stderr.write(data);
      if (text) for (const listener of this.stderrListeners) listener(text);
    });
    this.child.stdout.on('end', () => {
      const text = stdout.end();
      if (text) for (const listener of this.stdoutListeners) listener(text);
    });
    this.child.stderr.on('end', () => {
      const text = stderr.end();
      if (text) for (const listener of this.stderrListeners) listener(text);
    });
    // Codex exec reads optional extra stdin. An open pipe would leave the
    // supposedly one-shot run waiting forever after its final response.
    const hasInput = options.stdin !== undefined;
    let deliveryFailed = false;
    this.child.stdin.on('error', () => { if (hasInput) deliveryFailed = true; });
    this.child.stdin.end(options.stdin);
    // A failed spawn also closes the child. Keep the existing session state
    // path: an unknown or missing exit code becomes a failed run.
    this.child.on('error', () => undefined);
    this.child.on('close', (code) => {
      const end = () => { for (const listener of this.exitListeners) listener({ exitCode: deliveryFailed ? -1 : code ?? -1 }); };
      if (this.stopping) void this.stopping.then(end, end); else end();
    });
  }

  readonly onData: IPty['onData'] = (listener) => {
    this.stdoutListeners.add(listener);
    return { dispose: () => { this.stdoutListeners.delete(listener); } };
  };

  readonly onDiagnostic = (listener: (text: string) => void) => {
    this.stderrListeners.add(listener);
    return { dispose: () => { this.stderrListeners.delete(listener); } };
  };

  readonly onExit: IPty['onExit'] = (listener) => {
    this.exitListeners.add(listener);
    return { dispose: () => { this.exitListeners.delete(listener); } };
  };

  write(_data: string | Buffer): void {
    throw new Error('This one-shot run cannot accept terminal input. Start a new session to give another instruction.');
  }

  resize(): void { /* Pipes carry records independently of the visible terminal size. */ }

  kill(): void { this.endTree(); }

  stop(): void {
    this.stopping = Promise.all([this.stopping, endRun(this.marked, () => new Promise<void>(ended => this.endTree(ended)))]);
  }

  private endTree(ended = () => { /* Closing the app waits for nothing. */ }): void {
    if (this.child.exitCode !== null || !this.child.pid) { ended(); return; }
    if (process.platform !== 'win32') { this.child.kill(); ended(); return; }
    // An explicit stop must include tool children started by this CLI.
    const stopper = spawn('taskkill.exe', ['/PID', String(this.child.pid), '/T', '/F'], {
      windowsHide: true, stdio: 'ignore',
    });
    stopper.on('error', () => { this.child.kill(); ended(); });
    stopper.on('close', (code) => { if (code !== 0) this.child.kill(); ended(); });
  }
}
