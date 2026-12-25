import { afterEach, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { removeFolder, removeFolderLater } from '../../src/main/remove-folder';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true, maxRetries: 3 }); });

function installedElectron(): string {
  try { return createRequire(import.meta.url)('electron') as string; } catch { return ''; }
}
const electron = installedElectron(), module = pathToFileURL(resolve('src/main/remove-folder.ts')).href;
/** The app runs in Electron, whose own `rmSync` behaves differently from the one of Node under Windows. */
function insideElectron(path: string, name = 'removeFolder'): void {
  const code = `import { ${name} } from ${JSON.stringify(module)}; await ${name}(${JSON.stringify(path)});`;
  const result = spawnSync(electron, ['--input-type=module', '-e', code], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(result.stderr);
}

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-remove-ü-')));
  roots.push(root);
  const place = join(root, 'place'), elsewhere = join(root, 'elsewhere');
  mkdirSync(join(place, 'one/two'), { recursive: true }); mkdirSync(join(elsewhere, 'inside'), { recursive: true });
  writeFileSync(join(place, 'one/two/file.txt'), 'x'); writeFileSync(join(elsewhere, 'inside/kept.txt'), 'kept');
  return { root, place, elsewhere };
}
const all = (path: string) => (readdirSync(path, { recursive: true }) as string[]).map(name => name.replaceAll('\\', '/')).sort();

describe.each([['Node', removeFolder, true], ['Electron', (path: string) => insideElectron(path), existsSync(electron)], ['Node, later', removeFolderLater, true],
  ['Electron, later', (path: string) => insideElectron(path, 'removeFolderLater'), existsSync(electron)]] as const)('removing a folder in %s', (_, remove, here) => {
  it.skipIf(!here)('takes a link away and leaves everything behind it', async () => {
    const { place, elsewhere } = fixture();
    symlinkSync(elsewhere, join(place, 'one/link'), 'junction'); symlinkSync(place, join(place, 'one/round'), 'junction');
    symlinkSync(join(elsewhere, 'missing'), join(place, 'broken'), 'junction');
    await remove(place);
    expect(existsSync(place)).toBe(false);
    expect(all(elsewhere)).toEqual(['inside', 'inside/kept.txt']);
  });

  it.skipIf(!here)('takes only the link if the folder itself is one', async () => {
    const { root, elsewhere } = fixture(), link = join(root, 'link');
    symlinkSync(elsewhere, link, 'junction');
    await remove(link);
    expect(all(root)).not.toContain('link');
    expect(all(elsewhere)).toEqual(['inside', 'inside/kept.txt']);
  });

  it.skipIf(!here)('removes protected files, empty folders and a single file, and accepts a missing one', async () => {
    const { root, place } = fixture();
    mkdirSync(join(place, 'empty')); chmodSync(join(place, 'one/two/file.txt'), 0o444); writeFileSync(join(root, 'single.txt'), 'x');
    for (const path of [place, join(root, 'single.txt'), join(root, 'missing')]) await remove(path);
    expect(all(root)).toEqual(['elsewhere', 'elsewhere/inside', 'elsewhere/inside/kept.txt']);
  });
});

it.skipIf(process.platform !== 'win32')('waits a moment for a program that holds the folder, but not forever', async () => {
  const { place } = fixture();
  const hold = async (ms: number) => {
    const child = spawn(process.execPath, ['-e', `console.log('ready'); setTimeout(() => {}, ${ms})`], { cwd: join(place, 'one'), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    const ended = new Promise(done => child.once('close', done));
    await new Promise(done => child.stdout.once('data', done));
    return { child, ended };
  };
  const long = await hold(60_000);
  expect(() => removeFolder(place)).toThrow(/EBUSY|EPERM/);
  expect(existsSync(join(place, 'one'))).toBe(true);
  long.child.kill(); await long.ended;
  const short = await hold(150);
  removeFolder(place);
  expect(existsSync(place)).toBe(false);
  await short.ended;
});
