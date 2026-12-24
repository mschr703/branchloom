import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

export type PreviewListenerOwnership = 'owned' | 'foreign' | 'unverified' | 'unsupported';
const execFileAsync = promisify(execFile);

/** netstat's zero remote endpoint identifies a listening IPv4 socket independent of UI language. */
export function windowsLoopbackListenerPid(output: string, port: number): number | null {
  const owners = new Set<number>();
  for (const line of output.split(/\r?\n/u)) {
    const columns = line.trim().split(/\s+/u);
    if (columns.length !== 5 || columns[0] !== 'TCP' || columns[1] !== `127.0.0.1:${port}`
      || columns[2] !== '0.0.0.0:0') continue;
    const pid = Number(columns[4]);
    if (Number.isSafeInteger(pid) && pid > 0) owners.add(pid);
  }
  return owners.size === 1 ? [...owners][0]! : null;
}

/** ID, parent ID and start time of every process. */
const PROCESS_TABLE = "Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate | ForEach-Object { '{0},{1},{2}' -f $_.ProcessId,$_.ParentProcessId,$(if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().Ticks } else { 0 }) }";

/** Windows gives the ID of an ended process to a new one, and the children of the ended one keep naming it as their parent.
 * So a parent counts only when it started before its child. */
export function windowsProcessDescendsFrom(output: string, listenerPid: number, rootPid: number): boolean {
  const processes = new Map<number, { parent: number; started: bigint }>();
  for (const line of output.split(/\r?\n/u)) {
    const match = /^(\d+),(\d+),(\d+)$/u.exec(line.trim());
    if (match) processes.set(Number(match[1]), { parent: Number(match[2]), started: BigInt(match[3]!) });
  }
  const seen = new Set<number>();
  let current = listenerPid;
  for (let depth = 0; depth < 32 && !seen.has(current); depth++) {
    if (current === rootPid) return true;
    seen.add(current);
    const child = processes.get(current), parent = child && processes.get(child.parent);
    if (!child || !parent?.started || parent.started > child.started) break;
    current = child.parent;
  }
  return false;
}

/** Fail closed on Windows when the socket owner or ancestry cannot be determined. */
export function previewListenerOwnership(port: number, rootPid: number): PreviewListenerOwnership {
  if (process.platform !== 'win32') return 'unsupported';
  try {
    const sockets = execFileSync('netstat.exe', ['-ano', '-p', 'tcp'], {
      encoding: 'utf8', timeout: 2500, windowsHide: true, maxBuffer: 2_000_000,
    });
    const listenerPid = windowsLoopbackListenerPid(sockets, port);
    if (!listenerPid) return 'unverified';
    if (listenerPid === rootPid) return 'owned';
    const processes = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PROCESS_TABLE], {
      encoding: 'utf8', timeout: 6000, windowsHide: true, maxBuffer: 2_000_000,
    });
    return windowsProcessDescendsFrom(processes, listenerPid, rootPid) ? 'owned' : 'foreign';
  } catch { return 'unverified'; }
}

/** Asynchronous form for Electron's network interception; never blocks the main event loop on CIM. */
export async function previewListenerOwnershipAsync(port: number, rootPid: number): Promise<PreviewListenerOwnership> {
  if (process.platform !== 'win32') return 'unsupported';
  try {
    const { stdout: sockets } = await execFileAsync('netstat.exe', ['-ano', '-p', 'tcp'], {
      encoding: 'utf8', timeout: 2500, windowsHide: true, maxBuffer: 2_000_000,
    });
    const listenerPid = windowsLoopbackListenerPid(sockets, port);
    if (!listenerPid) return 'unverified';
    if (listenerPid === rootPid) return 'owned';
    const { stdout: processes } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PROCESS_TABLE], {
      encoding: 'utf8', timeout: 6000, windowsHide: true, maxBuffer: 2_000_000,
    });
    if (!windowsProcessDescendsFrom(processes, listenerPid, rootPid)) return 'foreign';
    const { stdout: latestSockets } = await execFileAsync('netstat.exe', ['-ano', '-p', 'tcp'], {
      encoding: 'utf8', timeout: 2500, windowsHide: true, maxBuffer: 2_000_000,
    });
    return windowsLoopbackListenerPid(latestSockets, port) === listenerPid ? 'owned' : 'unverified';
  } catch { return 'unverified'; }
}
