import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import type { StudioStore } from './store';

/** Only the directory registered with this local project. No path, URL or process from the renderer. */
export async function openResultDirectory(store: Pick<StudioStore, 'project'>, projectId: string, open: (path: string) => Promise<string>) {
  if (typeof projectId !== 'string' || !projectId) throw Error('Invalid project.');
  const folder = store.project(projectId).path;
  const local = (value: string) => isAbsolute(value) && !/^[\\/]{2}/.test(value);
  if (!local(folder) || !lstatSync(folder).isDirectory()) throw Error('Project folder unavailable.');
  const real = realpathSync.native(folder);
  if (!local(real) || resolve(real) !== resolve(folder) || !lstatSync(real).isDirectory()) throw Error('Project folder changed.');
  if (await open(real)) throw Error('Could not open project folder.');
}
