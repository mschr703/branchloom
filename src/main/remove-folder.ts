import { lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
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
