import { gitPathOptions, requireCompleteGitPaths } from './git-long-paths';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, rmdirSync, unlinkSync, type BigIntStats, type Stats } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeFolder } from './remove-folder';
import { requireAnswer } from './git-defaults';
import { gitEnvironment } from './worktree-inspection';

const OVERLAP = 'Das Ergebnis würde eigene Änderungen im Projektordner überschreiben';
/** For places that show the names themselves, or that must not pass them on. */
export const OPEN_OVERLAP = `${OVERLAP}.`;
export const NOT_WRITTEN = 'Git konnte nicht alle Dateien in den Projektordner schreiben. Vielleicht benutzt gerade ein Programm eine davon. Übernommen wurde nichts.';
export const NOT_TAKEN_BACK = 'Git konnte nicht alle Dateien in den Projektordner schreiben. Vielleicht benutzt gerade ein Programm eine davon. Zurückgenommen wurde nichts.';
const LEFT = 'Übernommen wurde nichts, aber diese Dateien im Projektordner sind jetzt anders als vorher';
const LEFT_BACK = 'Zurückgenommen wurde nichts, aber diese Dateien im Projektordner sind jetzt anders als vorher';
const MAX_NAMED = 100;

const naming = (reason: string, files: string[]) => {
  const [shown, more] = [files.slice(0, 3).join(', '), files.length - 3];
  return more > 0 ? `${reason}: ${shown} und ${more} weitere.` : `${reason}: ${shown}.`;
};
/** The same reason with the files in it. */
export const overlapReason = (files: string[]): string => naming(OVERLAP, files);

function git(cwd: string, args: string[], { env, input, answers = [0] }: { env?: NodeJS.ProcessEnv; input?: string; answers?: number[] } = {}): string {
  const result = spawnSync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], { cwd, input, encoding: 'utf8', windowsHide: true, timeout: 120_000, maxBuffer: 64 * 1024 * 1024,
    env: { ...gitEnvironment(), ...env } });
  requireCompleteGitPaths(args, result.stderr);
  requireAnswer(result.error);
  if (result.error || !answers.includes(result.status ?? -1)) throw new Error(`Git: ${String(result.stderr || result.error?.message || 'failed').trim().slice(0, 500)}`);
  return result.stdout;
}
const parts = (output: string) => output.split('\0').filter(Boolean);

/** A file that is not as the last commit has it, with the two letters that Git gives it. */
export interface OpenFile { state: string; path: string }
export const openFiles = (root: string): OpenFile[] =>
  parts(git(root, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all'])).map(entry => ({ state: entry.slice(0, 2), path: entry.slice(3) }));
/** Places that somebody still has to decide, for example after a stash. Git moves no branch as long as they are there. */
export const undecided = (open: OpenFile[]): boolean => open.some(({ state }) => /U|AA|DD/.test(state));

/** A file that is different after the step, with its object there. Without one the step deletes it. */
export interface Change { path: string; added: boolean; mode?: string; object?: string }
/** Give these to Git, then the two states. A new name is an old file less and a new one more. */
export const CHANGES = ['diff', '--no-ext-diff', '--no-renames', '--ignore-submodules=none', '--raw', '--no-abbrev', '-z'];
export function readChanges(output: string): Change[] {
  const fields = output.split('\0'), changes: Change[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [, mode, , object, status] = fields[index]!.split(' '), path = fields[index + 1]!;
    changes.push({ path, added: status === 'A', ...(status !== 'D' && { mode, object }) });
  }
  return changes;
}

/** `sinceFork` leaves out what only the first state went on with. */
export const changesBetween = (root: string, from: string, to: string, sinceFork = false): Change[] =>
  readChanges(git(root, [...CHANGES, ...(sinceFork ? [`${from}...${to}`, '--'] : [from, to, '--'])]));

/** Windows and macOS take names for the same that differ in upper and lower case or in how a letter is put together. */
const alike = (path: string) => path.replace(/\/$/, '').normalize('NFC').toUpperCase().toLowerCase();
const foldersOf = (path: string) => path.split('/').slice(0, -1).map((_, depth, all) => all.slice(0, depth + 1).join('/'));

/**
 * What a person would lose if the project took this step: open files that it changes too, also where one needs a folder and the other a file,
 * and files that Git does not mention, because it ignores them or was told to overlook them. Everything else stays as it is, on the disk and in the index.
 */
export function overlap(root: string, open: OpenFile[], changes: Change[]): string[] {
  const touched = new Set(changes.map(({ path }) => alike(path))), above = new Set([...touched].flatMap(foldersOf));
  const files = open.map(({ path }) => path).filter(path => {
    const own = alike(path);
    return touched.has(own) || above.has(own) || foldersOf(own).some(folder => touched.has(folder));
  });
  const named = [...new Set([...files, ...overlooked(root, open, changes), ...unseen(root, changes)])];
  // Where upper and lower case mean the same, a folder in the way also turns up on its own, next to the files in it.
  return named.filter(path => !path.endsWith('/') || !named.some(other => foldersOf(alike(other)).includes(alike(path)))).slice(0, MAX_NAMED);
}

function at(root: string, path: string): Stats | undefined {
  try { return lstatSync(join(root, path)); }
  catch (error) { if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return undefined; throw error; }
}
/** The names belong to the same look as the open files, so whoever compares both with two results asks Git once. */
const hidden = new WeakMap<OpenFile[], string[]>();
/** Own versions that somebody hid from Git with `update-index`. Its status leaves them out, but Git does not move past them. */
function overlooked(root: string, open: OpenFile[], changes: Change[]): string[] {
  const known = new Set(changes.filter(({ added }) => !added).map(({ path }) => path));
  if (!known.size) return [];
  let marked = hidden.get(open);
  if (!marked) hidden.set(open, marked = parts(git(root, ['ls-files', '-v', '-z'])).filter(line => /^[a-zS]/.test(line)).map(line => line.slice(2)));
  return marked.filter(path => known.has(path) && (!at(root, path)?.isFile()
    || git(root, ['hash-object', '--', path]).trim() !== git(root, ['ls-files', '--stage', '-z', '--', `:(top,literal)${path}`]).split(' ')[1]));
}
const only = (path: string) => `:(top,literal,icase)${path}`;
/** Things in the place of a new file that Git does not know. */
function unseen(root: string, changes: Change[]): string[] {
  const folders = new Set<string>(), there = new Set<string>(), links = new Set<string>();
  for (const { path, added } of changes) {
    if (!added) continue;
    for (const place of [...foldersOf(path), path]) {
      if (folders.has(place)) continue;
      const found = at(root, place);
      if (!found) break;
      if (place !== path && found.isDirectory()) { folders.add(place); continue; }
      (place !== path && found.isSymbolicLink() ? links : there).add(place);
      break;
    }
  }
  const files: string[] = [], places = [...there, ...links];
  for (let index = 0; index < places.length; index += 100)
    files.push(...parts(git(root, ['ls-files', '--others', '--directory', '-z', '--', ...places.slice(index, index + 100).map(only)])));
  // Git for Windows looks through a linked folder. What it would write there belongs to somebody else.
  return [...files, ...[...links].filter(link => !files.includes(link) && !files.includes(`${link}/`) && !git(root, ['ls-files', '--cached', '-z', '--', only(link)]))];
}

/** A status letter alone misses a second save, and a staged version can change while the file on disk stays put.
 * Bind the preview to both. Do not copy untracked file contents, or follow a replaced parent into another folder. */
export function projectStamp(root: string, open = openFiles(root)): string {
  const hash = createHash('sha256');
  if (open.some(file => file.state[0] !== ' ' && file.state[0] !== '?'))
    hash.update(git(root, [...CHANGES, '--cached', '--']));
  for (const { state, path } of open) {
    if (foldersOf(path).some(part => at(root, part)?.isSymbolicLink())) throw new Error('Der Projektpfad wurde durch eine Verknüpfung ersetzt.');
    let stat: BigIntStats | undefined;
    try { stat = lstatSync(join(root, path), { bigint: true, throwIfNoEntry: false }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error; }
    hash.update(JSON.stringify([state, path, ...(stat
      ? [stat.dev, stat.ino, stat.mode, stat.size, stat.ctimeNs, stat.mtimeNs].map(String) : [])]));
  }
  return hash.digest('hex');
}

export interface ExpectedTarget { branch: string; stamp: string; changed?: string }

/**
 * Moves the branch of the project forward, and nothing but that. Open files stay as they are, because nothing here writes one of them.
 * Git moves the branch only after all files are written. If it has to stop before, for example because a program holds one of them,
 * the project would be left between both states, so what Git had written goes back. With `back` the step takes an adopted result out again.
 */
export function moveForward(root: string, from: string, to: string, merge: (args: string[]) => void, way?: 'back' | 'again', expected?: ExpectedTarget): void {
  const changes = changesBetween(root, from, to), open = openFiles(root), files = overlap(root, open, changes);
  if (files.length) throw new Error(overlapReason(files));
  const identity = () => git(root, ['rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD']).trim();
  const before = identity(), [head, ref] = before.split(/\r?\n/);
  if (head !== from || !ref?.startsWith('refs/heads/') || (expected && (ref.slice(11) !== expected.branch || projectStamp(root, open) !== expected.stamp)))
    throw new Error(expected?.changed ?? 'Der Projektstand hat sich seit der Vorschau geändert. Bitte erneut prüfen.');
  // A stash would bring open files back without what was staged.
  try { merge(['merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', '--no-edit', '--no-stat', to]); }
  catch (cause) {
    if (identity() !== before) throw cause;
    // A changed index can contain a newer staged version. Never use that version as the recovery source.
    const staged = new Set(parts(git(root, ['diff', '--cached', '--name-only', '--no-renames', '-z', from, '--'])));
    putBack(root, changes.filter(change => !staged.has(change.path)));
    const left = overlap(root, openFiles(root), changes);
    const [some, none] = way === 'back' ? [LEFT_BACK, NOT_TAKEN_BACK] : [LEFT, NOT_WRITTEN];
    throw new Error(left.length ? naming(some, left) : none, { cause });
  }
}

/**
 * Only files that are exactly as the step would leave them, or gone. Whatever else happened to one in the meantime was not Git.
 * A file that a program still holds does not keep the others from going back.
 */
function putBack(root: string, step: Change[]): void {
  // Git does not write into a project inside the project.
  const changes = step.filter(({ mode }) => mode !== '160000'), folder = mkdtempSync(join(tmpdir(), 'branchloom-put-back-')), env = { GIT_INDEX_FILE: join(folder, 'index') };
  try {
    git(root, ['update-index', '-z', '--index-info'], { env, input: changes.filter(({ object }) => object).map(({ mode, object, path }) => `${mode} ${object}\t${path}\0`).join('') });
    git(root, ['update-index', '-q', '--refresh'], { env, answers: [0, 1] });
    const other = new Set(parts(git(root, ['diff-files', '--name-only', '-z'], { env })));
    const written = changes.filter(({ object, path }) => object && !other.has(path));
    const removed = new Set<string>();
    for (const { path, added } of written) {
      if (foldersOf(path).some(part => at(root, part)?.isSymbolicLink()) || !at(root, path)?.isFile()) continue;
      try {
        // Check again directly before removing a file. An editor may have saved since diff-files.
        if (git(root, ['diff-files', '--name-only', '-z', '--', only(path)], { env })) continue;
        unlinkSync(join(root, path));
        removed.add(path);
        if (!added) continue;
        // A folder may stand where a file has to come back.
        for (const above of foldersOf(path).reverse()) rmdirSync(join(root, above));
      } catch { /* It is in use, or something else is in the folder. */ }
    }
    // A missing file that should have been modified may have been deleted by somebody else.
    const back = changes.filter(change => !change.added && (!change.object || removed.has(change.path)) && !at(root, change.path)
      && !foldersOf(change.path).some(part => at(root, part)?.isSymbolicLink())).map(({ path }) => `${path}\0`).join('');
    // Git may write other line ends than the file had. Without a note of its new size (-u) it would count as changed.
    if (back) git(root, ['checkout-index', '-u', '-z', '--stdin'], { input: back, answers: [0, 1, 128] });
  } catch { /* Whoever called this looks at what is left and names it. */ } finally { removeFolder(folder); }
}
