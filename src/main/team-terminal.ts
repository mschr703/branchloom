import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { IPty } from 'node-pty';
import { spawn } from './pty-process';
import type { CommandShell } from '../shared/types';
import { validManagerId } from '../shared/team-manager-check-validation';
import { teamTerminalMessages as messages, teamTerminalOutputLimit, type TeamTerminalEvent,
  type TeamTerminalPreview, type TeamTerminalScope, type TeamTerminalStart, type TeamTerminalTarget } from '../shared/team-terminal';
import { commandShellPlan } from './command-terminal';
import type { TeamAgentSetupService } from './team-agent-setup-service';
import type { TeamMemberDevice } from './team-member-device';
import type { TeamRemoteClient } from './team-remote-client';

type Connection = Awaited<ReturnType<TeamRemoteClient['checkoutSession']>>;
type Process = Pick<IPty, 'cols' | 'rows' | 'kill' | 'write' | 'resize' | 'onData' | 'onExit'>;
type Reason = Extract<TeamTerminalEvent, { type: 'ended' }>['reason'];
type Binding = {
  connection: Connection;
  directory: string;
  identity: string;
  localCommit: string;
  baseCommit: string | null;
  baseRevision: number;
};
type Session = {
  target: TeamTerminalTarget;
  binding: Binding;
  pending: boolean;
  expires: number;
  checked: number;
  clock?: NodeJS.Timeout;
  renewal?: Promise<void>;
  child?: Process;
  input: Promise<void>;
  queued: number;
  output: string;
  flush?: NodeJS.Timeout;
};

const fields = ['workspaceId', 'projectId', 'expectedMemberId'];
const targetFields = ['workspaceId', 'projectId', 'expectedMemberId', 'terminalId'] as const;
const ttl = 120_000;
const maxAge = 10_000;

function exact(input: object, keys: string[]) {
  return input && typeof input === 'object' && !Array.isArray(input) &&
    Object.keys(input).length === keys.length && keys.every(key => Object.hasOwn(input, key));
}

function scopeOf({ workspaceId, projectId, expectedMemberId }: TeamTerminalScope): TeamTerminalScope {
  return { workspaceId, projectId, expectedMemberId };
}

/** readTeamCheckoutHead in the setup service checks Git and each path segment.
 * Also pin both filesystem identities right up to launch, including a linked worktree's .git file. */
function identity(path: string) {
  if (!isAbsolute(path) || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(path)) throw Error();
  const root = lstatSync(path, { bigint: true });
  const git = lstatSync(join(path, '.git'), { bigint: true });
  if (!root.isDirectory() || root.isSymbolicLink() || git.isSymbolicLink() || !(git.isFile() || git.isDirectory())) throw Error();
  return JSON.stringify([realpathSync.native(path), String(root.dev), String(root.ino), String(git.dev), String(git.ino)]);
}

// Do not inherit application tokens, agent bridges, Git overrides or runtime startup hooks.
const allowedEnvironment = new Set(['systemroot', 'windir', 'path', 'pathext', 'programfiles', 'programfiles(x86)',
  'programw6432', 'programdata', 'userprofile', 'username', 'homedrive', 'homepath', 'appdata', 'localappdata',
  'temp', 'tmp', 'public', 'processor_architecture', 'number_of_processors']);

export function spawnTeamShell(shell: CommandShell, cwd: string, start = spawn): Process {
  const plan = commandShellPlan(shell);
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([name, value]) => allowedEnvironment.has(name.toLowerCase()) && typeof value === 'string'));
  // Disable cmd AutoRun and PowerShell's automatic command history. Neither the executable nor
  // its startup arguments contain project data, renderer input or coordinator-provided text.
  const args = shell === 'cmd' ? ['/D', ...plan.args] : [...plan.args, '-Command',
    'try { if (Get-Module PSReadLine) { Set-PSReadLineOption -HistorySaveStyle SaveNothing -ErrorAction Stop } } catch { exit 1 }'];
  return start(plan.executable, args, { cwd, cols: 100, rows: 30, name: 'xterm-256color',
    env: { ...env, ComSpec: commandShellPlan('cmd').executable, NoDefaultCurrentDirectoryInExePath: '1', TERM: 'xterm-256color' } });
}

/** One transient console for the trusted main frame. Never touches local project or terminal records. */
export class TeamTerminalService {
  private session?: Session;
  get busy() { return !!(this.session?.child || this.session?.pending); }
  // A stop releases the console immediately. Keep its folder bound until the PTY actually exits.
  private readonly shells = new Set<TeamTerminalTarget>();
  usesCheckout({ workspaceId, projectId, memberId }: { workspaceId: string; projectId: string; memberId: string }) {
    const matches = (target: TeamTerminalTarget) => target.workspaceId === workspaceId
      && target.projectId === projectId && target.expectedMemberId === memberId;
    return !!(this.session?.pending && matches(this.session.target)) || [...this.shells].some(matches);
  }
  private generation = 0;
  private disposed = false;

  constructor(
    private readonly setup: Pick<TeamAgentSetupService, 'read' | 'localCheckout'>,
    private readonly remote: Pick<TeamRemoteClient, 'checkoutSession'>,
    private readonly device: Pick<TeamMemberDevice, 'checkout'>,
    private readonly emit: (event: TeamTerminalEvent) => void,
    private readonly launch: (shell: CommandShell, directory: string) => Process = spawnTeamShell,
  ) {}

  private async inspect(scope: TeamTerminalScope, previous?: Binding): Promise<Binding> {
    const { workspaceId, projectId, expectedMemberId } = scope;
    const connection = await this.remote.checkoutSession(workspaceId, previous?.connection);
    if (connection.memberId !== expectedMemberId) throw Error();
    // read() enforces canStartAgent, session continuity and a real Git root on this computer.
    const setup = await this.setup.read(scope);
    await this.remote.checkoutSession(workspaceId, connection);
    const directory = this.device.checkout(workspaceId, projectId, expectedMemberId);
    if (!directory || directory !== setup.checkoutPath || !setup.localCommit) throw Error(messages.checkout);
    const binding = { connection, directory, identity: identity(directory), localCommit: setup.localCommit,
      baseCommit: setup.commit, baseRevision: setup.revision };
    if (previous && (previous.connection.fingerprint !== connection.fingerprint ||
      previous.directory !== directory || previous.identity !== binding.identity ||
      previous.localCommit !== binding.localCommit || previous.baseCommit !== binding.baseCommit ||
      previous.baseRevision !== binding.baseRevision)) throw Error();
    return binding;
  }

  async preview(input: TeamTerminalScope): Promise<TeamTerminalPreview> {
    if (this.disposed || !exact(input, fields) || ![input.workspaceId, input.projectId, input.expectedMemberId].every(validManagerId))
      throw Error(messages.access);
    if (this.session?.child || this.session?.pending) throw Error(messages.active);
    this.cancel();
    const generation = this.generation;
    const scope = scopeOf(input);
    const binding = await this.inspect(scope).catch(reason => {
      throw Error(reason instanceof Error && reason.message === messages.checkout ? messages.checkout : messages.access);
    });
    if (this.disposed || generation !== this.generation) throw Error(messages.changed);
    const target = { ...scope, terminalId: randomUUID() };
    const now = Date.now();
    const session: Session = { target, binding, pending: false, checked: now, expires: now + ttl,
      input: Promise.resolve(), queued: 0, output: '' };
    this.session = session;
    session.clock = setInterval(() => this.pulse(session), 1_000);
    session.clock.unref();
    return { ...target, checkoutPath: binding.directory, localCommit: binding.localCommit, baseCommit: binding.baseCommit };
  }

  private match(input: TeamTerminalTarget, extra: string[] = []) {
    const session = this.session;
    if (!session || !exact(input, [...targetFields, ...extra]) ||
        !targetFields.every(field => session.target[field] === input[field]))
      return null;
    return session;
  }

  private bound({ target, binding }: Session) {
    return this.device.checkout(target.workspaceId, target.projectId, target.expectedMemberId) === binding.directory &&
      identity(binding.directory) === binding.identity;
  }

  private fresh(session: Session) {
    const age = Date.now() - session.checked;
    return this.session === session && age >= 0 && age < maxAge;
  }

  /** Check permission independently of typing and output. A slow or unreachable coordinator
   * cannot extend a session past its last successful check. Local Git commits may advance HEAD. */
  private pulse(session: Session) {
    if (this.session !== session) return;
    if (!session.child && Date.now() >= session.expires) return this.end(session, 'expired');
    if (!this.fresh(session)) return this.end(session, 'revoked');
    if (session.renewal || session.pending || Date.now() - session.checked < 3_000) return;
    const started = Date.now();
    session.renewal = this.setup.localCheckout(scopeOf(session.target)).then(({ checkoutPath, actor }) => {
      if (this.session !== session) return;
      if (!this.fresh(session) || actor.memberId !== session.target.expectedMemberId ||
        actor.fingerprint !== session.binding.connection.fingerprint || checkoutPath !== session.binding.directory ||
        !this.bound(session)) throw Error();
      session.checked = started;
    }).catch(() => this.end(session, 'revoked')).finally(() => { session.renewal = undefined; });
  }

  async start(input: TeamTerminalStart) {
    const session = this.match(input, ['shell', 'confirmed']);
    if (!session || session.pending || session.child || input.confirmed !== true ||
      (input.shell !== 'powershell' && input.shell !== 'cmd')) throw Error(messages.changed);
    session.pending = true;
    const shell = input.shell;
    try {
      if (!this.fresh(session) || Date.now() >= session.expires) throw Error();
      await session.renewal;
      if (this.session !== session) throw Error();
      await this.inspect(scopeOf(session.target), session.binding);
      if (!this.fresh(session) || Date.now() >= session.expires || !this.bound(session)) throw Error();
    } catch {
      this.end(session, 'revoked');
      throw Error(messages.changed);
    }
    try {
      // No await between the final cancellation/identity check and synchronous PTY creation.
      const child = this.launch(shell, session.binding.directory);
      session.child = child;
      session.pending = false;
      session.checked = Date.now();
      this.shells.add(session.target);
      child.onExit(({ exitCode }) => {
        this.shells.delete(session.target);
        this.end(session, exitCode === 0 ? 'exited' : 'failed', exitCode);
      });
      child.onData(data => this.buffer(session, data));
    } catch {
      this.end(session, 'failed');
      throw Error(messages.start);
    }
  }

  private buffer(session: Session, data: string) {
    if (this.session !== session || !data) return;
    if (!this.fresh(session)) return this.end(session, 'revoked');
    session.output = (session.output + data).slice(-teamTerminalOutputLimit);
    if (session.flush) return;
    session.flush = setTimeout(() => {
      session.flush = undefined;
      if (this.session !== session) return;
      if (!this.fresh(session)) return this.end(session, 'revoked');
      const data = session.output;
      session.output = '';
      this.emit({ ...session.target, type: 'output', data });
    }, 40);
  }

  async write(input: TeamTerminalTarget & { data: string }) {
    const session = this.match(input, ['data']);
    if (!session?.child) throw Error(messages.closed);
    const data = input.data;
    if (typeof data !== 'string' || !data || data.length > 4_096 || session.queued + data.length > 16_384)
      throw Error(messages.input);
    session.queued += data.length;
    const operation = session.input.then(async () => {
      if (this.session !== session) throw Error(messages.closed);
      try {
        // This is a local credential fingerprint read. No keystroke or output is sent to a server.
        const actor = await this.remote.checkoutSession(session.target.workspaceId, session.binding.connection);
        await session.renewal;
        if (actor.memberId !== session.target.expectedMemberId || actor.fingerprint !== session.binding.connection.fingerprint ||
          !this.fresh(session) || !this.bound(session)) throw Error();
        session.child!.write(data);
      } catch {
        this.end(session, 'revoked');
        throw Error(messages.closed);
      }
    }).finally(() => { session.queued -= data.length; });
    session.input = operation.catch(() => {});
    return operation;
  }

  resize(input: TeamTerminalTarget & { cols: number; rows: number }) {
    const session = this.match(input, ['cols', 'rows']);
    if (!session?.child) throw Error(messages.closed);
    const { cols, rows } = input;
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 20 || cols > 300 || rows < 5 || rows > 100)
      throw Error(messages.resize);
    try {
      if (!this.fresh(session) || !this.bound(session)) throw Error();
      if (session.child.cols !== cols || session.child.rows !== rows) session.child.resize(cols, rows);
    } catch {
      this.end(session, 'revoked');
      throw Error(messages.closed);
    }
  }

  stop(input: TeamTerminalTarget) {
    const session = this.match(input);
    if (session) this.end(session, 'stopped');
  }

  private end(session: Session, reason: Reason, exitCode: number | null = null) {
    if (this.session !== session) return;
    this.session = undefined;
    clearInterval(session.clock);
    clearTimeout(session.flush);
    session.output = '';
    // On Windows node-pty retains its output worker after a natural shell exit.
    // Release the PTY itself in both cases, after invalidating all callbacks.
    try { session.child?.kill(); } catch { if (exitCode === null) reason = 'failed'; }
    this.emit({ ...session.target, type: 'ended', reason, exitCode });
  }

  /** The saved connection of this team has changed. Without the same account and session the console ends now,
   * not only with the next check. A new name or role alone keeps it. This reads the local connection only. */
  async recheck(workspaceId: string) {
    const session = this.session;
    if (session?.target.workspaceId !== workspaceId) return;
    const { connection } = session.binding;
    const now = await this.remote.checkoutSession(workspaceId, connection).catch(() => null);
    if (now?.fingerprint !== connection.fingerprint) this.end(session, 'revoked');
  }

  cancel(workspaceId?: string) {
    this.generation++;
    if (this.session && (!workspaceId || workspaceId === this.session.target.workspaceId))
      this.end(this.session, 'revoked');
  }

  dispose() {
    this.disposed = true;
    this.cancel();
  }
}
