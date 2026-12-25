import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { gitIn, names, type Git } from './project-git';
import { removeFolder } from './remove-folder';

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
    git(['checkout', '--quiet', '--detach', commit(git)]);
    return { folder, checkout, git };
  } catch (error) { removeFolder(folder); throw error; }
}

/** The packages of the project folder, where the copy has none. */
export function linkPackages(root: string, checkout: string): boolean {
  const modules = join(root, 'node_modules');
  if (!existsSync(modules) || !statSync(modules).isDirectory()) return false;
  if (!existsSync(join(checkout, 'node_modules'))) symlinkSync(modules, join(checkout, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  return true;
}
