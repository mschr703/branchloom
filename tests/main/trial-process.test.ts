import { linkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { devEnvironmentProfileFingerprint } from '../../src/main/dev-environment';
import * as listeners from '../../src/main/preview-listener';
import { checkTrialProfile, startTrialProcess } from '../../src/main/trial-process';

const args = ['server.cjs', '--host', '127.0.0.1', '--port', '{port}'];
function profile(overrides = {} as Partial<{ executable: string; args: string[]; healthPath: string; healthMarker: string }>) {
  const values = { projectId: 'demo', executable: 'node', args, healthPath: '/ready', healthMarker: 'Trial ready', ...overrides };
  return { ...values, updatedAt: new Date().toISOString(), fingerprint: devEnvironmentProfileFingerprint(values) };
}

it('accepts only a direct script, a single local binding and the confirmed profile', () => {
  checkTrialProfile(profile());
  checkTrialProfile(profile({ args: ['app/start.mjs', '--port={port}', '--host=127.0.0.1'] }));
  checkTrialProfile(profile({ executable: 'node.exe', args: ['server.js', '127.0.0.1', '{port}'] }));
  for (const executable of ['cmd.exe', 'npm', 'powershell', 'tools/node.exe'])
    expect(() => checkTrialProfile(profile({ executable }))).toThrow();
  for (const file of ['--eval', 'x.sh', '../outside.js', '/absolute.js', 'C:\\script.js', 'test.js:log.js',
    'node_modules/vite/bin/vite.js', 'folder/../main.js', '.git/hook.js', 'nul.js'])
    expect(() => checkTrialProfile(profile({ args: [file, ...args.slice(1)] }))).toThrow();
  for (const other of [[...args, '--inspect'], [...args, '--port', '9999'], ['server.js', '--host=127.0.0.1=--port={port}']])
    expect(() => checkTrialProfile(profile({ args: other }))).toThrow();
  expect(() => checkTrialProfile(profile({ healthPath: '//example.invalid' }))).toThrow();
  expect(() => checkTrialProfile({ ...profile(), healthMarker: 'changed' })).toThrow();
});

const windows = it.skipIf(process.platform !== 'win32');
function fixture(code: string) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-trial-process-'));
  const cwd = join(root, 'export');
  const controller = new AbortController();
  const recheck = vi.fn<() => void>();
  let running: Awaited<ReturnType<typeof startTrialProcess>> | undefined;
  onTestFinished(async () => {
    controller.abort();
    await running?.closed;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 });
  });
  mkdirSync(cwd);
  writeFileSync(join(root, 'outside.txt'), 'outside');
  writeFileSync(join(cwd, 'server.cjs'), code);
  const start = async () => running = await startTrialProcess(cwd, profile(), controller.signal, recheck);
  return { cwd, controller, start, recheck };
}

const server = `
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const p = process.permission;
if (!p || p.has('child') || p.has('worker') || p.has('fs.write') || process.env.TRIAL_PRIVATE_VALUE) process.exit(2);
try { readFileSync('../outside.txt'); process.exit(3); }
catch (error) { if (error.code !== 'ERR_ACCESS_DENIED') throw error; }
const name = require('./name.cjs');
const body = readFileSync('index.html', 'utf8');
createServer((req, res) => res.end(req.url === '/ready' ? name : body))
  .listen(Number(process.argv[5]), process.argv[3]);
`;

windows('serves the reviewed local files in one restricted process and stops exactly that process', async () => {
  vi.stubEnv('TRIAL_PRIVATE_VALUE', 'synthetic');
  const f = fixture(server);
  writeFileSync(join(f.cwd, 'name.cjs'), 'module.exports = "Trial ready";');
  writeFileSync(join(f.cwd, 'index.html'), 'Recorded version');
  const running = await f.start();
  expect(f.recheck.mock.calls.length).toBeGreaterThanOrEqual(3);
  expect(running.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
  expect(await running.owns()).toBe(true);
  expect(await (await fetch(running.url, { signal: AbortSignal.timeout(2000) })).text()).toBe('Recorded version');
  await Promise.all([running.stop(), running.stop(), running.closed]);
  expect(await running.owns()).toBe(false);
  await expect(fetch(running.url, { signal: AbortSignal.timeout(2000) })).rejects.toThrow();
}, 30_000);

windows('stops the live app on abort and refuses a second listener or a wildcard host', async () => {
  const f = fixture("require('node:http').createServer((req,res) => res.end('Trial ready')).listen(+process.env.PORT, process.env.HOST)");
  const running = await f.start();
  f.controller.abort();
  await running.closed;
  expect(await running.owns()).toBe(false);
  for (const code of [
    "require('node:net').createServer().listen(+process.env.PORT, '0.0.0.0')",
    "const net = require('node:net'); net.createServer().listen(+process.env.PORT, process.env.HOST); net.createServer().listen(0, process.env.HOST)",
  ]) await expect(fixture(code).start()).rejects.toThrow();
}, 30_000);

windows('checks the listener before readiness and rejects an unrelated owner', async () => {
  const f = fixture('setInterval(() => {}, 1000)');
  vi.spyOn(listeners, 'windowsLoopbackListenerPid').mockReturnValue(process.pid);
  await expect(f.start()).rejects.toThrow('anderes Programm');
}, 30_000);

windows('rejects hard links, rechecks before spawning, and cancels during readiness', async () => {
  const linked = fixture('process.exit(1)');
  linkSync(join(linked.cwd, 'server.cjs'), join(linked.cwd, 'again.cjs'));
  await expect(linked.start()).rejects.toThrow();
  const changed = fixture('process.exit(1)');
  changed.recheck.mockImplementationOnce(() => {}).mockImplementationOnce(() => { throw Error('changed'); });
  await expect(changed.start()).rejects.toThrow('changed');
  const pending = fixture('setInterval(() => {}, 1000)');
  pending.recheck.mockImplementationOnce(() => {}).mockImplementationOnce(() => {
    setTimeout(() => pending.controller.abort(), 150);
  });
  await expect(pending.start()).rejects.toMatchObject({ name: 'AbortError' });
}, 30_000);

it.skipIf(process.platform === 'win32')('does not open a preview without Windows listener verification', async () => {
  await expect(startTrialProcess('unused', profile(), new AbortController().signal, () => {})).rejects.toThrow('Laufzeit');
});
