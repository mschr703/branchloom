import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { readdir, readFile, readlink } from 'node:fs/promises';
import { promisify } from 'node:util';
import type Database from 'better-sqlite3';
import type { AgentPreset } from '../shared/types';
import type { StudioStore } from './store';

const run = promisify(execFile);
const LIST_LIMITS = { encoding: 'utf8' as const, timeout: 15_000, windowsHide: true, maxBuffer: 8_000_000 };

export interface RunningProcess { pid: number; parentPid: number; startedAt: number; program: string }

/** Only Windows keeps the exact time. Elsewhere it is derived from whole seconds. */
const CLOCK_GRAIN = process.platform === 'win32' ? 50 : 1_000;
const sameProcess = (left: RunningProcess, right: RunningProcess) => left.pid === right.pid && Math.abs(left.startedAt - right.startedAt) <= CLOCK_GRAIN;

/** .NET ticks count 100 ns since the year 1. */
const TICKS_AT_EPOCH = 62_135_596_800_000;

export function windowsProcesses(output: string): RunningProcess[] {
  return output.split(/\r?\n/).flatMap(line => {
    const match = /^(\d+)\|(\d+)\|(\d+)\|(.*)$/.exec(line);
    const ticks = Number(match?.[3]);
    return match && ticks > 0 ? [{ pid: Number(match[1]), parentPid: Number(match[2]), startedAt: Math.floor(ticks / 10_000) - TICKS_AT_EPOCH, program: match[4]! }] : [];
  });
}

export function macProcesses(output: string): RunningProcess[] {
  return output.split('\n').flatMap(line => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.+)$/.exec(line);
    const startedAt = Date.parse(match?.[3]?.replace(/\s+/g, ' ') ?? '');
    return match && Number.isFinite(startedAt) ? [{ pid: Number(match[1]), parentPid: Number(match[2]), startedAt, program: match[4]!.trim() }] : [];
  });
}

async function linuxProcesses(): Promise<RunningProcess[]> {
  const booted = Number(/^btime (\d+)$/m.exec(await readFile('/proc/stat', 'utf8'))?.[1]) * 1000;
  if (!Number.isFinite(booted)) throw new Error('The start time of this system is unknown.');
  const found = await Promise.all((await readdir('/proc')).filter(name => /^\d+$/.test(name)).map(async (name): Promise<RunningProcess | null> => {
    try {
      const stat = await readFile(`/proc/${name}/stat`, 'utf8');
      // The name in brackets may contain spaces and brackets itself.
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      if (fields[0] === 'Z') return null;
      const program = await readlink(`/proc/${name}/exe`).catch(() => stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')')));
      return { pid: Number(name), parentPid: Number(fields[1]), startedAt: booted + Number(fields[19]) * 10, program };
    } catch { return null; }
  }));
  return found.filter(item => item !== null);
}

/** Reads ID, parent, start time and program only. Command lines may contain private text and stay out. */
export async function readProcesses(platform: NodeJS.Platform = process.platform): Promise<RunningProcess[]> {
  if (platform === 'win32') return windowsProcesses((await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,ExecutablePath | ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.ProcessId,$_.ParentProcessId,$(if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().Ticks } else { 0 }),$_.ExecutablePath }"],
  LIST_LIMITS)).stdout);
  if (platform === 'linux') return linuxProcesses();
  return macProcesses((await run('ps', ['-axo', 'pid=,ppid=,lstart=,comm='], { ...LIST_LIMITS, env: { ...process.env, LC_ALL: 'C' } })).stdout);
}

/** A start script runs inside its interpreter. Only this one question needs the command line, and nothing keeps it. */
export async function runsScript(pid: number, script: string): Promise<boolean> {
  if (process.platform === 'win32') return false;
  const command = process.platform === 'linux' ? (await readFile(`/proc/${pid}/cmdline`, 'utf8')).split('\0')
    : (await run('ps', ['-o', 'args=', '-p', String(pid)], LIST_LIMITS)).stdout.trim().split(' ');
  return command.slice(0, 4).includes(script);
}

/** Opens the process first. While it is open, Windows cannot give its ID to another one. */
const WINDOWS_END = (pid: number, ticks: bigint) => `$ErrorActionPreference = 'Stop'
try { $p = [Diagnostics.Process]::GetProcessById(${pid}) } catch { exit 0 }
$null = $p.Handle
if ([Math]::Abs($p.StartTime.ToUniversalTime().Ticks - ${ticks}) -le 20000) { $p.Kill() }`;

/** Ends exactly this process, never its children and never another one that got its ID in the meantime. */
export async function endProcess(target: RunningProcess): Promise<void> {
  if (process.platform === 'win32') {
    const ticks = BigInt(target.startedAt + TICKS_AT_EPOCH) * 10_000n;
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_END(target.pid, ticks)], LIST_LIMITS);
    return;
  }
  const alive = async () => (await readProcesses()).some(item => sameProcess(item, target));
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    if (!await alive()) return;
    try { process.kill(target.pid, signal); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
    for (let waited = 0; waited < 2_000 && await alive(); waited += 100) await new Promise(resolve => setTimeout(resolve, 100));
  }
}

type AgentKind = AgentPreset['kind'];
/** What was written down about the process of a run when it started. */
export interface StartedProcess { kind: AgentKind; pid: number; executable: string; spawnedAt: string;
  /** The process held its ID at this time. */
  identifiedAt: string;
  /** The last proof that it was alive, and whether its end was confirmed. */
  aliveUntil: string; exited: 0 | 1 }
interface LostRun extends StartedProcess { sessionId: string; projectId: string; cardId: string; title: string }
interface Found {
  /** Proven to belong to this run. */
  own: RunningProcess[];
  /** Started by it, or only probably related. They are shown and never ended here. */
  candidates: RunningProcess[];
}
export type Leftover = LostRun & Found;

const AGENT_PROGRAM: Partial<Record<AgentKind, string>> = { codex: 'codex', claude: 'claude', gemini: 'gemini', antigravity: 'agy' };

export const programName = (path: string) => path.split(/[\\/]/).at(-1)!.replace(/\.exe$/i, '');
/** False for an own program, whose name says nothing. */
export function isAgent(kind: AgentKind, program: string): boolean {
  const own = AGENT_PROGRAM[kind], name = programName(program).toLowerCase();
  return own !== undefined && (name === own || name.startsWith(`${own}-`));
}
/** Codex shares its background service between all conversations. Windows adds a console host to every terminal program. */
const isNotOfRun = (program: string) => /[\\/]app-server-daemon[\\/]|(?:^|[\\/])conhost\.exe$/i.test(program);

export function sameProgram(left: string, right: string): boolean {
  const key = (path: string) => {
    let real = path;
    try { real = realpathSync.native(path); } catch { /* The recorded path is still comparable. */ }
    return process.platform === 'win32' ? real.toLowerCase() : real;
  };
  return left === right || key(left) === key(right);
}

/** Another process can get the same ID only after this one has ended, so it started later than the last proof. */
function isRoot(record: StartedProcess, item: RunningProcess): boolean {
  return !record.exited && item.pid === record.pid && item.startedAt >= Date.parse(record.spawnedAt) - 10_000
    && item.startedAt <= Date.parse(record.identifiedAt) + CLOCK_GRAIN;
}

export async function processesOf<T extends StartedProcess>(record: T, processes: RunningProcess[], script: typeof runsScript = runsScript): Promise<T & Found> {
  // The ID of a parent counts only for the time in which that parent is known to have held it.
  const below = (parent: { pid: number; startedAt: number }, until = Infinity): RunningProcess[] => processes.filter(item => item.parentPid === parent.pid
    && item.pid !== parent.pid && item.startedAt >= parent.startedAt && item.startedAt <= until && !isNotOfRun(item.program));
  const tree = (first: RunningProcess[]): RunningProcess[] => {
    const found = [...first];
    for (const item of found) for (const child of below(item)) if (!found.includes(child)) found.push(child);
    return found;
  };
  const root = processes.find(item => isRoot(record, item));
  if (!root) return { ...record, own: [], candidates: tree(below({ pid: record.pid, startedAt: Date.parse(record.spawnedAt) - CLOCK_GRAIN }, Date.parse(record.aliveUntil))) };
  const proven = sameProgram(root.program, record.executable) || await script(root.pid, record.executable).catch(() => false);
  if (!proven) return { ...record, own: [], candidates: [root] };
  const agent = isAgent(record.kind, root.program) ? undefined : below(root).find(item => isAgent(record.kind, item.program));
  const own = agent ? [root, agent] : [root];
  return { ...record, own, candidates: tree(own).filter(item => !own.includes(item)) };
}

/** The start script has ended, the agent behind it has not. */
export function abandonedAgent(item: StartedProcess & Found): RunningProcess | undefined {
  return isAgent(item.kind, item.executable) ? undefined : item.candidates.find(child => child.parentPid === item.pid && isAgent(item.kind, child.program));
}

const known = new WeakMap<Database.Database, Leftover[]>();
/** The result of the last check in this app. */
export const knownLeftovers = (db: Database.Database): Leftover[] => known.get(db) ?? [];

/** Looks for processes of runs that this app no longer controls. It ends one only on request and after proving it again. */
export class LeftoverMonitor {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly read: () => Promise<RunningProcess[]>;
  private readonly endOne: (item: RunningProcess) => Promise<void>;
  private readonly script: typeof runsScript;

  constructor(private readonly store: StudioStore, private readonly attached: (sessionId: string) => boolean,
    options: { read?: () => Promise<RunningProcess[]>; end?: (item: RunningProcess) => Promise<void>; script?: typeof runsScript } = {}) {
    this.read = options.read ?? (() => readProcesses());
    this.endOne = options.end ?? endProcess;
    this.script = options.script ?? runsScript;
  }

  /** Worth a look after the start of the app and after the end of a run. Later only while something is left. */
  look(delay = 3_000): void {
    if (this.timer) clearTimeout(this.timer);
    const timer = setTimeout(() => {
      void this.scan().catch(() => undefined).then(() => { if (this.timer === timer && knownLeftovers(this.store.db).length) this.look(120_000); });
    }, delay);
    this.timer = timer;
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Runs of this app without a process of their own any more, whether it was lost with a restart or has ended. */
  private lost(of: { sessionId?: string; cardId?: string } = {}): LostRun[] {
    if (!this.store.db.open) return [];
    return (this.store.db.prepare(`SELECT p.session_id AS sessionId, s.project_id AS projectId, s.card_id AS cardId, c.title, a.kind, p.pid, p.executable, p.spawned_at AS spawnedAt,
        p.identified_at AS identifiedAt, coalesce(f.process_exited_at, p.seen_at, s.last_output_at, p.identified_at) AS aliveUntil, f.process_exited_at IS NOT NULL AS exited
      FROM session_processes p JOIN sessions s ON s.id = p.session_id JOIN cards c ON c.id = s.card_id JOIN agents a ON a.id = s.agent_id
      LEFT JOIN session_finalizations f ON f.session_id = s.id
      WHERE p.pid IS NOT NULL AND p.identified_at IS NOT NULL AND p.gone_at IS NULL AND s.state <> 'running'
        AND (@sessionId IS NULL OR s.id = @sessionId) AND (@cardId IS NULL OR s.card_id = @cardId)
      ORDER BY p.spawned_at DESC LIMIT 200`).all({ sessionId: of.sessionId ?? null, cardId: of.cardId ?? null }) as LostRun[])
      .filter(row => !this.attached(row.sessionId));
  }

  private async find(records: LostRun[]): Promise<Leftover[]> {
    if (!records.length) return [];
    const processes = await this.read();
    // A process that this app saw below a run stays known after its parent has ended.
    const seen = new Map(knownLeftovers(this.store.db).map(item => [item.sessionId, item.candidates]));
    const found = await Promise.all(records.map(async record => {
      const item = await processesOf(record, processes, this.script);
      const still = (seen.get(record.sessionId) ?? []).filter(old => ![...item.own, ...item.candidates].some(now => now.pid === old.pid)
        && processes.some(now => sameProcess(now, old)));
      return { ...item, candidates: [...item.candidates, ...still] };
    }));
    if (!this.store.db.open) return [];
    const gone = this.store.db.prepare('UPDATE session_processes SET gone_at = ? WHERE session_id = ?');
    for (const item of found) if (!item.own.length && !item.candidates.length) gone.run(new Date().toISOString(), item.sessionId);
    return found.filter(item => item.own.length || item.candidates.length);
  }

  async scan(): Promise<void> {
    const found = await this.find(this.lost()).catch(() => null);
    if (found) known.set(this.store.db, found);
  }

  /** A fresh result before a card starts again. The start check then names what is left. */
  async refresh(cardId: string): Promise<void> {
    if (this.lost({ cardId }).length) await this.scan();
  }

  /** The same conversation must not run twice in one folder. Without a fresh proof nothing is continued. */
  async assertGone(sessionId: string): Promise<void> {
    let found: Leftover[];
    try { found = await this.find(this.lost({ cardId: this.store.session(sessionId).cardId })); }
    catch { throw new Error('Branchloom konnte nicht prüfen, ob der frühere Prozess noch läuft. Versuche es erneut.'); }
    for (const item of found) {
      if (item.own.length) throw new Error(`Der Prozess des früheren Laufs läuft noch (PID ${item.own[0]!.pid}). Beende ihn zuerst unter „Läufe auf diesem Gerät“.`);
      const agent = abandonedAgent(item);
      if (agent) throw new Error(`Ein Prozess des früheren Laufs läuft möglicherweise noch (PID ${agent.pid}). Prüfe und beende ihn zuerst selbst.`);
    }
  }

  async end(input: { projectId: string; sessionId: string }): Promise<void> {
    this.store.sessionForProject(input.projectId, input.sessionId);
    const [found] = await this.find(this.lost({ sessionId: input.sessionId }));
    if (!found) { await this.scan(); throw new Error('Dieser Prozess läuft nicht mehr.'); }
    if (!found.own.length) throw new Error('Der Prozess gehört nicht sicher zu diesem Lauf und wird deshalb nicht beendet.');
    // Whether it worked shows only in the next look. The start script often ends together with its agent.
    for (const item of [...found.own].reverse()) await this.endOne(item).catch(() => undefined);
    for (let waited = 0; waited < 5_000; waited += 250) {
      if (!(await this.find(this.lost({ sessionId: input.sessionId })))[0]?.own.length) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    await this.scan();
    if (knownLeftovers(this.store.db).some(item => item.sessionId === input.sessionId && item.own.length)) throw new Error('Der Prozess läuft noch.');
  }
}
