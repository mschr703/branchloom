import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { networkInterfaces } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { get } from 'node:http';
import { resolveExecutable } from './agent-launcher';

const execFileAsync = promisify(execFile);

export function isTailnetIPv4(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) return false;
  const parts = value.split('.').map(Number);
  return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)
    && parts[0] === 100 && parts[1]! >= 64 && parts[1]! <= 127;
}

/** Only accepts an address reported by a running Tailscale client and assigned to this machine. */
export function tailnetIPv4FromStatus(raw: unknown, localAddresses: readonly string[]): string {
  if (!raw || typeof raw !== 'object') throw new Error('Tailscale status is unavailable.');
  const status = raw as { BackendState?: unknown; Self?: { Online?: unknown; TailscaleIPs?: unknown } };
  if (status.BackendState !== 'Running' || status.Self?.Online === false || !Array.isArray(status.Self?.TailscaleIPs))
    throw new Error('Connect Tailscale before sharing a review.');
  const candidates = status.Self.TailscaleIPs.filter(isTailnetIPv4);
  const address = candidates.find((candidate) => localAddresses.includes(candidate));
  if (!address) throw new Error('This computer has no active Tailscale IPv4 address.');
  return address;
}

export type TailnetProbe = 'missing' | 'disconnected' | 'ready' | 'unavailable';

async function localTailnetStatus() {
  const windows = process.platform === 'win32';
  const folder = process.env.ProgramFiles;
  const installed = windows && folder && isAbsolute(folder)
    ? resolveExecutable(join(folder, 'Tailscale', 'tailscale.exe')) : null;
  const executable = installed ?? resolveExecutable(windows ? 'tailscale.exe' : 'tailscale');
  if (!executable || !isAbsolute(executable)) return null;
  const { stdout } = await execFileAsync(executable, ['status', '--json', '--peers=false'],
    { timeout: 5_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true, shell: false, encoding: 'utf8' });
  const addresses = Object.values(networkInterfaces()).flatMap((items) => (items ?? [])
    .filter((item) => item.family === 'IPv4').map((item) => item.address));
  return { status: JSON.parse(stdout) as unknown, addresses };
}

/** Device setup receives only a state. No peer, user or network information leaves the main process. */
export async function probeTeamTailnet(read: typeof localTailnetStatus = localTailnetStatus): Promise<TailnetProbe> {
  try {
    const data = await read();
    if (!data) return 'missing';
    const state = (data.status as { BackendState?: unknown } | null)?.BackendState;
    if (typeof state !== 'string') return 'unavailable';
    try { tailnetIPv4FromStatus(data.status, data.addresses); return 'ready'; }
    catch { return 'disconnected'; }
  } catch { return 'unavailable'; }
}

export async function activeTailnetIPv4(): Promise<string> {
  const data = await localTailnetStatus().catch(() => null);
  if (!data) throw new Error('Install and connect Tailscale before sharing a review.');
  return tailnetIPv4FromStatus(data.status, data.addresses);
}

function localHealth(url: URL): Promise<boolean> {
  return new Promise(resolve => {
    const request = get(url, { agent: false, signal: AbortSignal.timeout(3_000) }, response => {
      // Only a local Branchloom health response is meaningful. Do not follow redirects.
      let raw = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        raw += chunk;
        if (raw.length > 256) { response.destroy(); resolve(false); }
      });
      response.on('error', () => resolve(false));
      response.on('end', () => {
        try { resolve(response.statusCode === 200 && JSON.parse(raw)?.status === 'ok'); }
        catch { resolve(false); }
      });
    });
    request.on('error', () => resolve(false));
  });
}

/** Only called explicitly by the local owner. The URL comes from our own listener. */
export async function testTailnetListener(current: () => Promise<string | null>,
  address = activeTailnetIPv4, health = localHealth): Promise<boolean> {
  try {
    const origin = await current();
    if (!origin) return false;
    const url = new URL(origin);
    if (url.protocol !== 'http:' || origin !== url.origin || !url.port || !isTailnetIPv4(url.hostname)
        || await address() !== url.hostname || await current() !== origin) return false;
    return await health(new URL('/v1/health', url)) && await current() === origin;
  } catch { return false; }
}
