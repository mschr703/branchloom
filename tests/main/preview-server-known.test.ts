import { execFileSync, type ExecFileOptions } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { DevEnvironmentRunner, saveDevEnvironmentProfile } from '../../src/main/dev-environment';
import { StudioStore } from '../../src/main/store';

/** Every program that is asked who holds the port of a preview. */
const asked = vi.hoisted(() => [] as string[]);
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>(), { promisify } = await import('node:util'), run = promisify(real.execFile);
  return { ...real, execFile: Object.assign(real.execFile.bind(null), { [promisify.custom]: (command: string, args: string[], options: ExecFileOptions) => {
    asked.push(command);
    return run(command, args, options);
  } }) };
});

it.runIf(process.platform === 'win32')('finds the server below its start command once and then only asks who holds the port', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-preview-known-')), repo = join(root, 'repo');
  mkdirSync(repo);
  writeFileSync(join(repo, 'server.js'), "require('node:http').createServer((_request, response) => response.end('Shop')).listen(Number(process.argv.at(-1)), '127.0.0.1');\n");
  writeFileSync(join(repo, 'start.js'), "require('node:child_process').spawn(process.execPath, ['server.js', process.argv.at(-1)]); setInterval(() => {}, 1000);\n");
  for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.name=Branchloom Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'base']])
    execFileSync('git', args, { cwd: repo, windowsHide: true, stdio: 'pipe' });
  const store = new StudioStore(join(root, 'studio.sqlite')), runner = new DevEnvironmentRunner(store);
  try {
    const project = store.createProject({ name: 'Synthetic shop', path: repo });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Shop page' });
    saveDevEnvironmentProfile(store, { projectId: project.id, executable: process.execPath, args: ['start.js', '--host', '127.0.0.1', '--port', '{port}'], healthPath: '/', healthMarker: 'Shop' });
    const run = await runner.start(card.id);
    await vi.waitFor(() => { expect(runner.card(card.id)?.state).toBe('ready'); }, { timeout: 90_000, interval: 50 });
    expect(asked).toContain('powershell.exe');
    asked.length = 0;
    for (let i = 0; i < 2; i++) expect((await runner.verifyCurrentPreviewAsync(card.id, run.id)).state).toBe('ready');
    expect(asked).toEqual(['netstat.exe', 'netstat.exe']);
  } finally {
    runner.dispose(); store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
