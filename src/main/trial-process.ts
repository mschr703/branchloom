import { execFile, spawn } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { get } from 'node:http';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { DevEnvironmentProfile } from '../shared/dev-environment';
import { checkedDevEnvironmentProfile, devEnvironmentProfileFingerprint } from './dev-environment';
import { windowsLoopbackListenerPid } from './preview-listener';
import { readTeamResultFile } from './team-result-file';

const HOST = '127.0.0.1';
const unsupported = 'Diese Laufzeit unterstützt die lokale App-Probe mit eingeschränkten Node-Rechten nicht.';
const invalid = 'Wähle ein lokales Node-Skript mit --host 127.0.0.1 und --port {port}.';
const exec = promisify(execFile);

export function checkTrialProfile(profile: DevEnvironmentProfile): void {
  const clean = checkedDevEnvironmentProfile(profile);
  const [file, ...args] = clean.args;
  const flags = args.flatMap(arg => /^--(?:host|port)=[^=]+$/.test(arg) ? arg.split('=') : [arg]);
  const bindings = [['--host', HOST, '--port', '{port}'], ['--port', '{port}', '--host', HOST], [HOST, '{port}']];
  if (!/^node(?:\.exe)?$/i.test(profile.executable) || !file ||
      !/^(?:[\w-][\w.-]*\/)*[\w][\w.-]*\.(?:js|cjs|mjs)$/.test(file) ||
      file.split('/').some(part => /^(?:node_modules$|(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))|\.$/i.test(part)) ||
      !bindings.some(items => items.length === flags.length && items.every((arg, i) => arg === flags[i])) ||
      !/^\/[\w./~-]*$/.test(clean.healthPath) || clean.healthPath.split('/').some(part => part === '..' || part === '.') ||
      profile.fingerprint !== devEnvironmentProfileFingerprint(clean)) throw Error(invalid);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, HOST, () => {
      const bound = server.address();
      server.close(error => !error && bound && typeof bound !== 'string' ? resolve(bound.port) : reject(Error(unsupported)));
    });
  });
}

function ready(port: number, profile: DevEnvironmentProfile, signal: AbortSignal): Promise<boolean> {
  return new Promise(resolve => {
    const request = get({ host: HOST, port, path: profile.healthPath, agent: false,
      signal: AbortSignal.any([signal, AbortSignal.timeout(1200)]) }, response => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('error', () => resolve(false));
      if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
        response.destroy(); resolve(false); return;
      }
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 65_536) { response.destroy(); resolve(false); }
        else chunks.push(chunk);
      });
      response.once('end', () => resolve(Buffer.concat(chunks).toString('utf8').includes(profile.healthMarker)));
    });
    request.once('error', () => resolve(false));
  });
}

// Fixed bootstrap only. Project data never enters the program text. The parent holds stdin
// open for the lifetime of the trial. Permission flags constrain trusted code, not a sandbox.
const boot = `
const p = process.permission;
const { resolve } = require('node:path');
const [entry, ...args] = JSON.parse(process.env.BRANCHLOOM_TRIAL_ARGS);
delete process.env.BRANCHLOOM_TRIAL_ARGS;
if (!p || ['fs.read', 'fs.write', 'child', 'worker'].some(scope => p.has(scope)) ||
    !p.has('fs.read', entry) || p.has('fs.read', resolve('..'))) process.exit(78);
const { Server } = require('node:net');
const listen = Server.prototype.listen;
const expected = process.env.PORT;
let bound = false;
Server.prototype.listen = function (...values) {
  const first = values[0];
  const options = typeof first === 'object' && first !== null;
  const port = options ? first.port : first;
  const host = options ? first.host : values[1];
  if (bound || host !== '127.0.0.1' || String(port) !== expected) process.exit(79);
  bound = true;
  const last = values.at(-1);
  return listen.call(this, Number(port), host, ...(typeof last === 'function' ? [last] : []));
};
process.stdin.once('end', () => process.exit(0)).once('error', () => process.exit(1)).resume();
process.stdin.unref?.();
process.argv = [process.execPath, entry, ...args];
process.stdout.write('1');
require('node:module').runMain(entry);
`;

/** The caller exports a reviewed, link-free folder containing only public project files.
 * No Git directory, installed dependencies, credentials or private configuration may be present. */
export async function startTrialProcess(cwd: string, profile: DevEnvironmentProfile, signal: AbortSignal, recheck: () => void):
Promise<{ url: string; owns: () => Promise<boolean>; closed: Promise<void>; stop: () => Promise<void> }> {
  signal.throwIfAborted();
  profile = structuredClone(profile);
  checkTrialProfile(profile);
  const system = process.env.SystemRoot;
  if (process.platform !== 'win32' || !system || !/^[a-z]:[\\/]/i.test(cwd)) throw Error(unsupported);
  recheck();
  const port = await freePort();
  signal.throwIfAborted();
  const [file, ...params] = profile.args;
  if (!file) throw Error(invalid);
  let root: string;
  try {
    root = realpathSync.native(cwd);
    if (!/^[a-z]:\\/i.test(root) || root.length <= 3 || !lstatSync(cwd).isDirectory() ||
      !Buffer.isBuffer(readTeamResultFile(root, file))) throw Error(invalid);
  } catch { throw Error(invalid); }
  const args = [join(root, file), ...params.map(arg => arg.replace('{port}', String(port)))];
  const network = Number(process.versions.node.split('.')[0]) >= 25 ? ['--allow-net'] : [];
  recheck();
  signal.throwIfAborted();
  const child = spawn(process.execPath, ['--permission', '--allow-fs-read=' + root, '--no-addons', ...network, '--eval', boot], {
    cwd: root, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    env: { SystemRoot: system, ELECTRON_RUN_AS_NODE: '1', ELECTRON_NO_ASAR: '1',
      HOST, PORT: String(port), BRANCHLOOM_DEV_PORT: String(port), BRANCHLOOM_TRIAL_ARGS: JSON.stringify(args) },
  });
  let initialized = false, stopping = false;
  let retry: NodeJS.Timeout | undefined;
  child.once('error', () => {});
  child.stdin.on('error', () => {});
  child.stdout.once('data', (chunk: Buffer) => { initialized = chunk[0] === 49; });
  child.stdout.resume();
  const alive = () => !stopping && child.pid !== undefined && child.exitCode === null && child.signalCode === null;
  const closed = new Promise<void>(resolve => child.once('close', () => {
    stopping = true;
    clearInterval(retry);
    signal.removeEventListener('abort', stop);
    resolve();
  }));
  function stop() {
    if (!stopping) {
      stopping = true;
      child.stdin.destroy();
      const terminate = () => {
        if (child.pid && child.exitCode === null && child.signalCode === null) {
          try { child.kill('SIGKILL'); } catch { /* Retry only this handle until close. */ }
        }
      };
      retry = setInterval(terminate, 1000);
      retry.unref();
      terminate();
    }
    return closed;
  }
  signal.addEventListener('abort', stop, { once: true });
  const listener = async () => {
    const { stdout } = await exec(join(system, 'System32', 'netstat.exe'), ['-ano', '-p', 'tcp'],
      { windowsHide: true, timeout: 2500, maxBuffer: 2_000_000, encoding: 'utf8', signal });
    return windowsLoopbackListenerPid(stdout, port);
  };
  const owns = async () => {
    try { return alive() && await listener() === child.pid && alive(); }
    catch { return false; }
  };
  try {
    const deadline = Date.now() + 20_000;
    while (alive() && Date.now() < deadline) {
      signal.throwIfAborted();
      if (initialized) {
        const pid = await listener().catch(() => { throw Error(unsupported); });
        if (pid !== null && pid !== child.pid) throw Error('Ein anderes Programm belegt den Vorschauport.');
        if (pid === child.pid && alive() && await ready(port, profile, signal) && await owns()) {
          recheck();
          signal.throwIfAborted();
          return { url: 'http://' + HOST + ':' + port + '/', owns, closed, stop };
        }
      }
      await sleep(175, undefined, { signal });
    }
    signal.throwIfAborted();
    throw Error(initialized ? 'Die lokale App hat ihre Startseite nicht bestätigt.' : unsupported);
  } catch (error) {
    await stop();
    signal.throwIfAborted();
    throw error;
  }
}
