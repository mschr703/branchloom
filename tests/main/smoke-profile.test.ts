import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { removeProfileAfter } from '../../scripts/smoke-profile.mjs';

const made: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const path of made.splice(0)) await rm(path, { recursive: true, force: true, maxRetries: 3 });
});
const folder = (prefix: string, parent = tmpdir()) => { const path = mkdtempSync(join(parent, prefix)); made.push(path); return path; };

/** Stands in for the app: it names its profile, keeps a file open in it and ends without clearing up. */
function check(profile: string, line = `STUDIO_SMOKE_PROFILE ${profile}`) {
  const code = `require('node:fs').openSync(${JSON.stringify(join(profile, 'cache'))}, 'w'); console.log(${JSON.stringify(line)});
    setTimeout(() => console.log('STUDIO_SMOKE_OK'), 100);`;
  return removeProfileAfter(spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }));
}

it('removes the profile of a desktop check, protected files and an umlaut in the path included', async () => {
  const profile = folder('branchloom-smoke-ü-'), objects = join(profile, 'project', '.git', 'objects');
  mkdirSync(objects, { recursive: true });
  writeFileSync(join(objects, 'one'), 'x'); chmodSync(join(objects, 'one'), 0o444);
  await check(profile);
  expect(existsSync(profile)).toBe(false);
});

it('leaves every folder alone that the check did not make for itself, and says so', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const other = folder('branchloom-other-'), inner = folder('branchloom-smoke-', other), silent = folder('branchloom-smoke-');
  await check(other); await check(inner); await check(silent, 'STUDIO_SMOKE_START');
  for (const path of [other, inner, silent]) expect(existsSync(join(path, 'cache'))).toBe(true);
  expect(warn).toHaveBeenCalledTimes(3);
});
