import { lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { lstat, readdir, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const PAUSES_MS = [100, 200, 300];
const mayPass = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']);

/** Another program, for example a virus scanner, often holds a file only for a moment. */
function patiently(remove: () => void): void {
  for (let attempt = 0; ; attempt++) {
    try { return remove(); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '', pause = PAUSES_MS[attempt];
      if (code === 'ENOENT') return;
      if (!pause || !mayPass.has(code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause);
    }
  }
}
function clear(folder: string): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) clear(path);
    else patiently(() => unlinkSync(path));
  }
  patiently(() => rmdirSync(folder));
}

/** Removes a file or a folder with everything in it and never follows a link.
 *  Under Windows the recursive `rmSync` of Electron 45 walks through a junction and empties the folder behind it, it stops at
 *  protected files, and the one of Node 24.11 leaves folders with an umlaut in their path as they are. */
export function removeFolder(path: string): void {
  const found = lstatSync(path, { throwIfNoEntry: false });
  if (found?.isDirectory()) clear(path);
  else if (found) patiently(() => unlinkSync(path));
}

async function patientlyLater(remove: () => Promise<void>): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { return await remove(); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '', pause = PAUSES_MS[attempt];
      if (code === 'ENOENT') return;
      if (!pause || !mayPass.has(code)) throw error;
      await new Promise(resolve => setTimeout(resolve, pause));
    }
  }
}
async function clearLater(folder: string): Promise<void> {
  // Somebody else may be removing the same folder.
  const entries = await readdir(folder, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return []; throw error; });
  for (const entry of entries) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) await clearLater(path);
    else await patientlyLater(() => unlink(path));
  }
  await patientlyLater(() => rmdir(folder));
}

/** The same without holding up the app, for folders that may contain very many files. */
export async function removeFolderLater(path: string): Promise<void> {
  const found = await lstat(path).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  if (found?.isDirectory()) await clearLater(path);
  else if (found) await patientlyLater(() => unlink(path));
}

const LATER_MS = [5_000, 60_000, 600_000];

/** For a copy that nobody needs any more. A program that still uses it must not cost the result, so then it goes later. */
export function discardFolder(path: string): void {
  const again = (attempt: number) => {
    const pause = LATER_MS[attempt];
    if (pause) setTimeout(() => { removeFolderLater(path).catch(() => again(attempt + 1)); }, pause).unref();
  };
  try { removeFolder(path); } catch { again(0); }
}
