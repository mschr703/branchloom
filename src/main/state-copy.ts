import { appendFileSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { cp, lstat, opendir, readlink, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { gitIn, names, type Git } from './project-git';
import { removeFolder } from './remove-folder';
import { checkFullCopy, reserveCopy } from './worktree-space';

/** A repository of its own that borrows objects, so a test sees normal Git and the project folder stays as it is. `commit` names the state it shows. */
export function stateCopy(root: string, objects: string[], commit: (git: Git) => string): { folder: string; checkout: string; git: Git } {
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-state-test-')), checkout = join(folder, 'checkout');
  try {
    const own = gitIn(root), [format, shallow = ''] = own(['rev-parse', '--show-object-format', '--path-format=absolute', '--git-path', 'shallow']).output.split(/\r?\n/);
    mkdirSync(checkout);
    gitIn(folder)(['init', '--quiet', '--template=', `--object-format=${format}`, checkout]);
    const git = gitIn(checkout), directory = join(checkout, '.git');
    // A new repository only knows the settings of the computer. The files get the line ends that they have in the project folder.
    // A setting may also stand alone there, without a value. Then it means yes.
    const ends = new Map(names(own(['config', '--null', '--get-regexp', '^core\\.(autocrlf|eol)$'], { answers: [0, 1] }).output).map(entry => entry.split('\n') as [string, string | undefined]));
    // This folder may have a longer path than the project folder.
    appendFileSync(join(directory, 'config'), ['[core]', ...[...ends].map(([key, value]) => key.slice(5) + (value === undefined ? '' : ` = ${JSON.stringify(value)}`)), 'longpaths = true', ''].join('\n'));
    mkdirSync(join(directory, 'objects', 'info'), { recursive: true });
    writeFileSync(join(directory, 'objects', 'info', 'alternates'), [...new Set(objects)].map(path => path + '\n').join(''));
    if (isAbsolute(shallow) && existsSync(shallow)) writeFileSync(join(directory, 'shallow'), readFileSync(shallow));
    const head = commit(git);
    checkFullCopy(checkout, head, folder);
    git(['checkout', '--quiet', '--detach', head]);
    return { folder, checkout, git };
  } catch (error) { removeFolder(folder); throw error; }
}

/** A script can write to its packages. Use separate files (copy-on-write where available) and preserve
 * only links within the new tree, e.g. npm's relative .bin entries. Never give it a junction to the project. */
export async function copyPackages(root: string, checkout: string, signal?: AbortSignal): Promise<boolean> {
  const modules = join(root, 'node_modules'), target = join(checkout, 'node_modules');
  if (!existsSync(modules) || existsSync(target)) return false;
  const fail = () => new Error('Das Testverzeichnis braucht eigene Pakete ohne Verknüpfungen nach außen.');
  if (!(await lstat(modules)).isDirectory() || !(await lstat(checkout)).isDirectory()) throw fail();
  const base = await realpath(modules);
  const pending = [modules];
  let bytes = 0, files = 1;
  while (pending.length) {
    const folder = pending.pop()!;
    if (!(await lstat(folder)).isDirectory()) throw fail();
    for await (const entry of await opendir(folder)) {
      signal?.throwIfAborted();
      const path = join(folder, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else bytes += (await lstat(path)).size;
      files++;
    }
  }
  const release = reserveCopy(checkout, { bytes, files });
  try {
    await cp(modules, target, { recursive: true, mode: constants.COPYFILE_FICLONE, verbatimSymlinks: true, force: false, errorOnExist: true,
      filter: async source => {
        signal?.throwIfAborted();
        const info = await lstat(source);
        if (info.isSymbolicLink()) {
          const link = await readlink(source);
          if (isAbsolute(link)) throw fail();
          for (const part of [relative(modules, resolve(dirname(source), link)), relative(base, await realpath(source))])
            if (part === '..' || part.startsWith('..' + sep) || isAbsolute(part)) throw fail();
        } else if (!info.isDirectory() && !info.isFile()) throw fail();
        if (!info.isDirectory()) bytes -= info.size;
        if (--files < 0 || bytes < 0) throw new Error('Die Pakete haben sich seit der Speicherprüfung geändert. Starte die Prüfung erneut.');
        return true;
      } });
  } finally { release(); }
  return true;
}
