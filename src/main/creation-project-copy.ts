import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, constants, copyFileSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmdirSync, statSync, unlinkSync, type BigIntStats } from 'node:fs';
import { open, opendir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type Database from 'better-sqlite3';
import { COPY_PATH, CREATION_FILE_SIZE, creationEndings, fileEnding, type CopyPlan, type CopyState, type CreationFile, type CreationFormat, type CreationScope, type ProjectCopy } from '../shared/creations';
import { readIcon } from '../shared/icon-svg';
import { FileShelf } from './creation-own-files';
import { repositoryKey } from './git-worktree';
import { gitBusy, gitIn, line, namedBy, names, standingOf, type Git } from './project-git';
import { discardFolder } from './remove-folder';
import type { StudioStore } from './store';
import { HERE, place, PLACE_COLUMNS } from './style-desk';
import { folderOccupied } from './without-change';

export const COPY_NO_ROOT = 'Der Projektordner ist gerade nicht erreichbar.';
export const COPY_NAME = 'So kann die Datei im Projekt nicht heißen. Wähle einen anderen Ordner oder Namen.';
export const COPY_OUTSIDE = 'Dieser Ordner führt aus dem Projekt hinaus. Wähle einen anderen.';
export const COPY_FOLDER = 'Dort liegt schon ein Ordner mit diesem Namen.';
export const COPY_LARGE = 'Dort liegt schon eine andere, sehr große Datei. Wähle einen anderen Namen.';
export const COPY_MOVED = 'Im Projektordner hat sich etwas geändert. Sieh dir die Übernahme noch einmal an.';
export const COPY_OTHER = 'Dort liegt eine andere Datei. Ersetzt wird sie nur, wenn du das ausdrücklich sagst.';
export const COPY_HELD = 'Die Datei lässt sich gerade nicht schreiben. Vielleicht ist sie in einem Programm geöffnet oder schreibgeschützt. Geändert wurde nichts.';
export const COPY_BUSY = 'An dieser Stelle wird gerade schon etwas übernommen.';
export const COPY_AGENT = 'Im Projektordner arbeitet gerade ein Agent. Danach geht es.';
export const COPY_NOT_RIGHT = 'Die Datei liegt nicht so im Projekt, wie sie sollte. Prüfe den Ordner.';
export const COPY_NO_WAY_BACK = 'Hier lässt sich nichts mehr zurücknehmen.';
export const COPY_EDITED = 'Die Datei wurde seitdem geändert. Deshalb bleibt sie, wie sie ist.';

/** One version as a file, ready to go into the project. */
export interface CopyPiece {
  creationId: string;
  /** Every version of the same thing, this one included. Only these are replaced without asking. */
  series: readonly string[];
  number?: number;
  format: CreationFormat;
  /** What the file has to end with, in small letters and without a dot. */
  ending: string;
  /** The name of the creation. */
  name: string;
  bytes: Buffer;
}
type Label = Pick<CopyPiece, 'creationId' | 'number' | 'format'>;
/** Which version lies where, and how its file looked right after it came there. */
interface Note extends Label {
  path: string; at: string;
  /** Of the content, with plain line ends in a text. */
  sum: string;
  /** Size and time. As long as both stay, nobody has to read the file. */
  stamp: string;
  before?: Before;
  /** The commits that were made for it on one branch: the object that Git had there until then, and the one of the last of them. */
  saved?: { branch: string; head: string; ours: string };
}
/** A file of the person on the shelf. Its `sum` is the one that a note would have for it. */
type KeptFile = CreationFile & { id: string; sum: string };
/** What was there before anything came from here. An untouched version hands this on to the next one, so the way leads back to the work of the person. */
interface Before {
  /** The real project folder. This is no way back in any other one. */
  root: string;
  /** Made for the copy, from the top down. */
  folders: string[];
  file?: KeptFile;
  /** With its own story, if somebody changed or removed an earlier copy. */
  note?: Note;
}
/** A copy that comes or goes right now. In the end its file lies there, or what was there without it. */
interface Underway { scope: CreationScope; root: string; temporary: string; /** They may be empty afterwards. */ folders: string[]; copy: Note; without: { sum: string | null; note?: Note } }
/** One place in the project. The list goes by `note` until it is clear how something ended. */
interface Row { note?: Note; underway?: Underway }

/** The nearest file of the person that is still kept, however many copies came and went since. */
const kept = (note?: Note): Before | undefined => note?.before && (note.before.file ? note.before : kept(note.before.note));
const allKept = (note?: Note): KeptFile[] => { const before = kept(note); return before ? [before.file!, ...allKept(before.note)] : []; };
/** One of the kept files lies there again, for example because of another branch. Then nobody worked on the copy, it only is not there. */
const cameBack = (note: Note | undefined, sum: string | null) => allKept(note).some(file => file.sum === sum);

export function installProjectCopies(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS creation_copies (${PLACE_COLUMNS}, path_key TEXT NOT NULL, note_json TEXT NOT NULL, PRIMARY KEY (project_id, workspace_id, member_id, path_key));
  CREATE TRIGGER IF NOT EXISTS creation_copies_project_gone AFTER DELETE ON projects BEGIN DELETE FROM creation_copies WHERE project_id = OLD.id AND workspace_id = ''; END`);
}

/** Windows and macOS take two names for the same that only differ in capital letters. */
const caseless = process.platform === 'win32' || process.platform === 'darwin';
const keyOf = (path: string) => caseless ? path.toLowerCase() : path;
const plain = (ending: string) => ending === 'jpeg' ? 'jpg' : ending;
const sha = (content: Buffer | string) => createHash('sha256').update(content).digest('hex');
/** Git takes everything for a text that has no zero byte at its beginning, and may give it other line ends. Nobody changed a file by that. */
const unbroken = (bytes: Buffer) => bytes.subarray(0, 8_000).includes(0) ? bytes : Buffer.from(bytes.toString('latin1').replaceAll('\r\n', '\n'), 'latin1');
const sumOf = (bytes: Buffer) => sha(unbroken(bytes));
const stampOf = ({ size, mtimeNs }: BigIntStats) => `${size} ${mtimeNs}`;
const noted = (path: string, bytes: Buffer, { creationId, number, format }: Label, info?: BigIntStats): Note => ({ path, creationId, number, format, at: new Date().toISOString(), sum: sumOf(bytes), stamp: info ? stampOf(info) : '' });

/** Windows keeps these names for devices, with every ending. */
const devices = /^(?:con|prn|aux|nul|com[\d¹²³]|lpt[\d¹²³]|conin\$|conout\$) *(?:\.|$)/i;
/** The same place in one spelling that every system takes. Only a file of this kind can come out of it, never a program. */
export function copyPath(value: unknown, ending: string): string {
  const said = typeof value === 'string' ? value.normalize('NFC').replaceAll('\\', '/').replace(/^\.\//, '') : '', parts = said.split('/').map(part => part.trim()), path = parts.join('/');
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}<>:"|?*]/u.test(said) || path.length > COPY_PATH || parts.length > 12 || !parts.at(-1)!.includes('.') || plain(fileEnding(path)) !== plain(ending)
    || parts.some(part => !part || part.length > 120 || /^\.|\.$/.test(part) || /^node_modules$/i.test(part) || devices.test(part))) throw new Error(COPY_NAME);
  return path;
}

/** Git for Windows stops at this length, wherever the project lies. */
const tooLong = (file: string) => process.platform === 'win32' && file.length > 259;
/** What the system has against it, in words for the person. */
function inWords(error: unknown): unknown {
  const { code } = error as NodeJS.ErrnoException;
  return code === undefined ? error : new Error(['EEXIST', 'ENOENT', 'ENOTDIR'].includes(code) ? COPY_MOVED : code === 'ENAMETOOLONG' ? COPY_NAME : COPY_HELD, { cause: error });
}
function folderAt(path: string): string | null {
  try { const real = realpathSync.native(path); return isAbsolute(path) && statSync(real).isDirectory() ? real : null; } catch { return null; }
}
/** Only real folders of this project. A link could lead anywhere, and a folder with its own `.git` belongs to another repository. */
function wayTo(root: string, folders: readonly string[]): { root: string; at: string; missing: string[] } {
  const top = folderAt(root), missing: string[] = [];
  if (!top) throw new Error(COPY_NO_ROOT);
  let at = top;
  for (const folder of folders) {
    const next = join(at, folder), info = missing.length ? undefined : lstatSync(next, { throwIfNoEntry: false }), real = info?.isDirectory() ? realpathSync.native(next) : next;
    if (!info) missing.push(next);
    else if (!info.isDirectory() || dirname(real) !== at || lstatSync(join(real, '.git'), { throwIfNoEntry: false })) throw new Error(COPY_OUTSIDE);
    at = real;
  }
  return { root: top, at, missing };
}

/** A place in the project as it is at this moment. */
interface Spot { root: string; path: string; file: string; /** Folders on the way that are not there yet, from the top down. */ missing: string[]; info?: BigIntStats }
function spotAt(root: string, value: unknown, ending = fileEnding(String(value))): Spot {
  const folders = copyPath(value, ending).split('/'), name = folders.pop()!;
  try {
    const way = wayTo(root, folders), target = join(way.at, name), info = way.missing.length ? undefined : lstatSync(target, { bigint: true, throwIfNoEntry: false });
    if (tooLong(target)) throw new Error(COPY_NAME);
    if (info?.isDirectory()) throw new Error(COPY_FOLDER);
    const file = info?.isFile() ? realpathSync.native(target) : target;
    if (info && (!info.isFile() || dirname(file) !== way.at)) throw new Error(COPY_OUTSIDE);
    if (info && info.size > CREATION_FILE_SIZE) throw new Error(COPY_LARGE);
    // The disk can have other names for this than the ones that were asked for. They have to pass as well.
    return { root: way.root, path: copyPath(relative(way.root, file), ending), file, missing: way.missing, info };
  } catch (error) { throw inWords(error); }
}
/** Read through one handle, so that nothing else can take the place of the file on the way. */
function bytesAt({ file, info }: Pick<Spot, 'file' | 'info'>): Buffer | null {
  if (!info) return null;
  try {
    const handle = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const { dev, ino, size } = fstatSync(handle, { bigint: true });
      if (dev !== info.dev || ino !== info.ino || size !== info.size) throw new Error(COPY_MOVED);
      const bytes = readFileSync(handle);
      if (BigInt(bytes.length) !== size) throw new Error(COPY_MOVED);
      return bytes;
    } finally { closeSync(handle); }
  } catch (error) { throw inWords(error); }
}

/** Puts bytes in place in one step, or takes the file away. Whatever goes wrong before that leaves the project exactly as it was. */
async function write(spot: Spot, there: Buffer | null, bytes: Buffer | null, name: string): Promise<void> {
  const { root, path, file } = spot, temporary = join(dirname(file), name), folders: string[] = [];
  let done = false;
  try {
    // Some systems would replace or remove a protected file all the same.
    if (spot.info && !(spot.info.mode & 0o200n)) throw new Error(COPY_HELD);
    if (bytes) {
      for (const folder of spot.missing) { mkdirSync(folder); folders.push(folder); }
      const handle = await open(temporary, 'wx');
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    }
    // From this look until the file is in its place nothing waits for anything.
    const now = spotAt(root, path), found = bytesAt(now);
    if (now.file !== file || now.missing.length || (there ? !found?.equals(there) : found)) throw new Error(COPY_MOVED);
    if (!bytes) unlinkSync(file);
    else if (there) { chmodSync(temporary, Number(now.info!.mode) & 0o777); renameSync(temporary, file); }
    else try { linkSync(temporary, file); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw error;
      // Not every disk can give a file a second name.
      copyFileSync(temporary, file, constants.COPYFILE_EXCL);
    }
    done = true;
  } catch (error) { throw inWords(error); }
  finally {
    discardFolder(temporary);
    if (!done) removeEmpty(folders);
  }
}
/** From now on the file is still there after a power failure. */
function secure(file: string): void { const handle = openSync(file, 'r+'); try { fsyncSync(handle); } finally { closeSync(handle); } }
const made = ({ root, missing }: Spot) => missing.map(folder => relative(root, folder));
/** Folders from the top down, as long as nothing is in them. */
function removeEmpty(folders: readonly string[]): void {
  for (const folder of [...folders].reverse()) try { rmdirSync(folder); } catch { break; }
}

const LITERAL = { GIT_LITERAL_PATHSPECS: '1' };
/** What the next commit has for a file, in the spelling of Git. Windows may show the folder in other letters. */
function indexed(root: string, path: string): { name: string; object: string } | undefined {
  const all = names(gitIn(root)(['ls-files', '--stage', '-z', '--', `:(${caseless ? 'icase,' : ''}literal)${path}`]).output)
    .map(entry => ({ name: entry.slice(entry.indexOf('\t') + 1), object: /^\d+ ([0-9a-f]+) 0\t/.exec(entry)?.[1] ?? 'conflict' }));
  return all.find(({ name }) => name === path) ?? all.find(({ name }) => keyOf(name) === keyOf(path));
}
/** The object that a commit would make of these bytes, after line ends and filters. Git does not store it. */
const objectOf = (git: Git, name: string, bytes: Buffer) => git(['hash-object', `--path=${name}`, '--stdin'], { input: bytes.toString('latin1'), encoding: 'latin1' }).output.trim();
/** How many cards are on their way into a branch. */
const cardsFor = (db: Database.Database, repository: string, branch: string, state: 'ready' | 'integrating') => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'integration_items'").get()
  ? db.prepare('SELECT COUNT(*) FROM integration_items WHERE repository_key = ? AND target_branch = ? AND state = ?').pluck().get(repository, branch, state) as number : 0;

/** The object of a file in the last commit, or nothing. */
const inHead = (git: Git, name: string) => names(git(['ls-tree', '-z', 'HEAD', '--', name]).output)[0]?.split(/[ \t]/)[2] ?? '';

type Stop = Extract<NonNullable<CopyPlan['git']>, { stop: string }>['stop'];
/** What the last commit has for the file, and what a commit would make of the one that lies there. Both are empty without one. */
interface Known { branch: string | null; head: string; own: string; /** In the spelling of Git. */ name: string; /** Cards that wait for this branch. */ ready: number; stop?: Stop }
/** What Git says about one file of the project. Asking changes nothing there. With `ours` the file came from here just like it lies there. */
function gitAt(db: Database.Database, { root, path }: Spot, there: Buffer | null, ours: boolean): Known | undefined {
  try {
    const { branch, gitDir, commonDir } = standingOf(root), git = gitIn(root, LITERAL), stopped = (stop: Stop): Known => ({ branch, head: '', own: '', name: path, ready: 0, stop });
    const cards = (state: 'ready' | 'integrating') => branch ? cardsFor(db, repositoryKey(commonDir), branch, state) : 0;
    if (gitBusy(git, gitDir) || cards('integrating')) return stopped('busy');
    if (!branch) return stopped('no-branch');
    // This question refuses the setting for literal paths, and never takes a path for a pattern anyway.
    if (gitIn(root)(['check-ignore', '--quiet', '--', path], { answers: [0, 1] }).status === 0) return stopped('ignored');
    const { name, object } = indexed(root, path) ?? { name: path, object: '' }, head = inHead(git, name), own = there && ours && (head || object) ? objectOf(git, name, there) : '';
    return { branch, head, own, name, ready: cards('ready'), ...(object !== head && object !== own && { stop: 'staged' as const }) };
  } catch { return undefined; /* No Git here, or no commit yet. */ }
}
type What = 'Add' | 'Update' | 'Remove' | 'Restore';
/** A commit of this one file. Whatever else the person has staged or open stays exactly like that. Returns what Git has for it now, and the commits before and after. */
function commitFile({ root, path }: Spot, what: What): { object: string; before: string; after: string } {
  const git = gitIn(root, LITERAL), known = indexed(root, path);
  if (!known) git(['add', '--', path]);
  const { name } = known ?? indexed(root, path) ?? { name: path };
  try { git([...namedBy(git), '-c', 'commit.gpgSign=false', '-c', 'maintenance.auto=false', 'commit', '--quiet', '--only', '-m', `${what} ${path}`, '--', name]); }
  catch (error) { if (!known) git(['reset', '--quiet', '--', name]); throw error; }
  const [before, after] = line(git, 'rev-parse', 'HEAD^', 'HEAD').split(/\r?\n/) as [string, string];
  return { object: inHead(git, name), before, after };
}
/** Whether an agent works right here. Without Git only the folder itself tells. */
function occupied(db: Database.Database, root: string): boolean {
  let top: string;
  try { top = line(gitIn(root), 'rev-parse', '--show-toplevel'); }
  catch { return (db.prepare(`SELECT p.path FROM sessions s JOIN projects p ON p.id = s.project_id WHERE s.state = 'running' AND s.worktree_path IS NULL`).pluck().all() as string[]).some(path => folderAt(path) === root); }
  return folderOccupied(db, top);
}

const types: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };
/** A drawing is foreign text, so only the plain form of it gets to the window. */
function picture(path: string, bytes: Buffer): { type?: string; bytes?: Uint8Array } {
  const ending = fileEnding(path), type = types[ending];
  if (!type || bytes.length > 8 * 1024 * 1024) return {};
  try { return { type, bytes: ending === 'svg' ? Buffer.from(readIcon(bytes.toString('utf8'))) : bytes }; } catch { return {}; }
}

/** The database can know less than the shelf, after a backup came back or the power failed. So what no note leads to stays for a while. */
const UNKNOWN_MS = 30 * 24 * 60 * 60_000;
/** Places where something is being written. */
const writing = new Set<string>(), placeKey = (root: string, path: string) => `${root}\0${path}`.toLowerCase();

interface Look {
  plan: CopyPlan; spot: Spot; there: Buffer | null; sum: string | null;
  /** What is noted for this place. */
  own?: Note;
  /** The note of another place whose file lies here now. */
  moved?: Note;
  /** The one of both that says what lies here. */
  note?: Note;
  intact: boolean;
  branch?: string | null;
}
/** Versions that somebody put into the project folder of this device. The notes about them stay here as well. */
export class ProjectCopies {
  /** What was read of a file that no longer looks like its note says. */
  private readonly read = new Map<string, { stamp: string; sum: string }>();

  /** `committed` hears of every commit from here, with the project folder as it was given and the last commit before and after. */
  constructor(private readonly store: Pick<StudioStore, 'db' | 'worktreeBase'>, private readonly committed: (root: string, before: string, after: string) => void = () => {}) { installProjectCopies(store.db); }

  private get shelf() { return new FileShelf(join(dirname(resolve(this.store.worktreeBase)), 'creations', 'replaced')); }
  /** For the start of the app: finds out how far the last copies came, and removes old kept files that no note leads to any more. */
  tidy(): void {
    const { db } = this.store;
    for (const row of db.prepare(`SELECT note_json FROM creation_copies WHERE json_extract(note_json, '$.underway') IS NOT NULL`).pluck().all() as string[]) {
      const underway = (JSON.parse(row) as Row).underway!;
      if (!writing.has(placeKey(underway.root, underway.copy.path))) try { this.settle(underway); } catch { /* Out of reach right now. The next time tries again. */ }
    }
    try { this.shelf.sweep(this.wanted(), UNKNOWN_MS); } catch { /* The next time tries again. */ }
  }
  /** The kept files that some note leads to. */
  private wanted(): string[] { return this.store.db.prepare(`SELECT value FROM creation_copies, json_tree(note_json) WHERE key = 'id'`).pluck().all() as string[]; }
  /** Nobody needs the kept files any more that only this note led to: the person let them go, or `lies` says that the project has exactly the same file. */
  private release(note?: Note, lies?: () => Buffer | null): void {
    try {
      const wanted = new Set(this.wanted()), left = allKept(note).filter(({ id }) => !wanted.has(id)), there = left.length && lies?.();
      for (const file of left) if (!lies || there && sha(there) === file.sha256) this.shelf.remove(file.id, file);
    } catch { /* Then they stay for a while, see `tidy`. */ }
  }

  private row(scope: CreationScope, path: string): Row {
    return JSON.parse(this.store.db.prepare(`SELECT note_json FROM creation_copies WHERE ${HERE} AND path_key = ?`).pluck().get(...place(scope), keyOf(path)) as string | undefined ?? '{}') as Row;
  }
  /** If nobody could find out yet how something ended, the note that knows the way back is the safe one. */
  private find(scope: CreationScope, path: string): Note | undefined { const { note, underway } = this.row(scope, path); return underway?.copy ?? note; }
  private notes(scope: CreationScope): Note[] {
    return (this.store.db.prepare(`SELECT note_json FROM creation_copies WHERE ${HERE} ORDER BY json_extract(note_json, '$.note.at') DESC, rowid DESC`).pluck().all(...place(scope)) as string[]).flatMap(row => (JSON.parse(row) as Row).note ?? []);
  }
  private keep(scope: CreationScope, path: string, row: Row): void {
    if (row.note || row.underway) this.store.db.prepare('REPLACE INTO creation_copies (project_id, workspace_id, member_id, path_key, note_json) VALUES (?, ?, ?, ?, ?)').run(...place(scope), keyOf(path), JSON.stringify(row));
    else this.store.db.prepare(`DELETE FROM creation_copies WHERE ${HERE} AND path_key = ?`).run(...place(scope), keyOf(path));
  }
  /** Only the note goes, never the file. With it goes the way back. */
  forget(scope: CreationScope, path: string): void {
    const { note, underway } = this.row(scope, String(path));
    if (underway) return;
    this.keep(scope, String(path), {});
    this.release(note);
  }
  /** What the project no longer keeps has no notes any more, unless one still leads to a file of the person. The files stay where they are. */
  keepOnly(scope: CreationScope, creationIds: readonly string[]): void {
    for (const note of this.notes(scope)) if (!creationIds.includes(note.creationId) && !kept(note)) this.forget(scope, note.path);
  }

  /** Asked every second, so a file is only read once after it changed. */
  private state(file: string, note: Note): { state: CopyState; info?: BigIntStats } {
    try {
      const info = lstatSync(file, { bigint: true, throwIfNoEntry: false });
      if (!info) return { state: 'gone' };
      if (!info.isFile() || info.size > CREATION_FILE_SIZE) return { state: 'changed' };
      if (stampOf(info) === note.stamp) return { state: 'same', info };
      const now = `${stampOf(info)} ${info.ino}`;
      if (this.read.get(file)?.stamp !== now) this.read.set(file, { stamp: now, sum: sumOf(bytesAt({ file, info })!) });
      const { sum } = this.read.get(file)!;
      return { state: sum === note.sum ? 'same' : cameBack(note, sum) ? 'gone' : 'changed', info };
    } catch (error) { return { state: (error as NodeJS.ErrnoException).code === 'ENOTDIR' ? 'gone' : 'changed' }; }
  }
  /** Without a project folder only the notes that still lead to a file of the person. */
  list(scope: CreationScope, root: string | null): ProjectCopy[] {
    const top = root === null ? null : folderAt(root), ways = new Map<string, boolean>();
    const passable = (folder: string) => {
      if (!ways.has(folder)) try { wayTo(top!, folder.split('/').filter(Boolean)); ways.set(folder, true); } catch { ways.set(folder, false); }
      return ways.get(folder)!;
    };
    return this.notes(scope).filter(note => root !== null || kept(note)).map(note => {
      const { path, creationId, number, format, at } = note, { state, info } = top ? this.state(join(top, path), note) : { state: 'away' as const, info: undefined };
      const before = state === 'same' ? note.before : state === 'gone' && !info ? kept(note) : undefined;
      const back = before && before.root === top && (!info || info.mode & 0o200n) && passable(path.slice(0, Math.max(0, path.lastIndexOf('/')))) && (!before.file || this.shelf.path(before.file.id, before.file) !== null);
      return { path, creationId, format, ...(number !== undefined && { number }), at, state, ...(back && { undo: before.file ? 'restore' as const : 'remove' as const }), ...(kept(note) && { keeps: true as const }) };
    });
  }
  /** Copies of the same thing that no longer lie where they were put. Somebody may have moved them. */
  private lost(scope: CreationScope, root: string, series: readonly string[]): Note[] {
    const top = folderAt(root);
    return top ? this.notes(scope).filter(note => series.includes(note.creationId) && this.state(join(top, note.path), note).state === 'gone') : [];
  }
  /** How `findPlace` recognises a file that is already somewhere in the project: this version first, then the lost ones. */
  known(scope: CreationScope, root: string, { bytes, series }: CopyPiece): PlaceWish['known'] {
    const text = unbroken(bytes), lines = text.toString('latin1').split('\n').length - 1;
    return [{ sum: sha(text), sizes: [bytes.length, text.length, text.length + lines] }, ...this.lost(scope, root, series).map(({ sum, stamp }) => ({ sum, sizes: [parseInt(stamp, 10)] }))];
  }

  private look(scope: CreationScope, root: string, { creationId, series, format, ending, name, bytes }: CopyPiece, path: string, options: { git: boolean }): Look {
    const spot = spotAt(root, path, ending), there = bytesAt(spot), sum = there && sumOf(there), own = this.find(scope, spot.path);
    // A version that somebody moved here is still one of ours. What was here before stays the story of this place.
    const moved = there && own?.sum !== sum ? this.lost(scope, root, series).find(note => note.sum === sum) : undefined, note = moved ? { ...moved, path: spot.path, before: own?.before, saved: own?.saved } : own, intact = note !== undefined && sum === note.sum;
    const step = !there ? 'new' : sum === sumOf(bytes) || intact && note.creationId === creationId && note.format === format ? 'same' : intact && series.includes(note.creationId) ? 'update' : 'replace';
    const known = options.git ? gitAt(this.store.db, spot, there, intact || step === 'same') : undefined, saved = step === 'same' && known && known.head !== '' && known.own === known.head;
    // A picture may come out a little different when it is drawn again, so its new bytes are not in here. Of Git only the branch counts, the rest passes.
    const token = sha(JSON.stringify([place(scope), spot.root, spot.path, creationId, format, name, there && sha(there), step, known?.branch ?? null]));
    return { spot, there, sum, own, moved, note, intact, branch: known?.branch, plan: { creationId, format, path: spot.path, token, step, size: bytes.length,
      ...(note && (intact || !cameBack(note, sum)) && { was: { creationId: note.creationId, ...(note.number !== undefined && { number: note.number }), ...(there && !intact && { edited: true as const }) } }),
      ...(there && { there: { size: there.length, at: spot.info!.mtime.toISOString(), ...picture(spot.path, there) } }),
      ...(spot.missing.length && { folder: dirname(spot.path) }),
      ...(known && { git: known.stop ? { stop: known.stop } : { branch: known.branch!, ...(saved ? { saved } : known.ready && { ready: known.ready }) } }) } };
  }
  /** What would happen there. Nothing in the project is written for it, not even a folder. */
  async plan(scope: CreationScope, root: string, piece: CopyPiece, path: string, options: { git: boolean }): Promise<CopyPlan> {
    const look = this.look(scope, root, piece, path, options), { plan, spot, sum, own } = look;
    // Somebody else brought it here, for example an agent. From now on it shows up with the other copies. If it only came back with another branch, the note has to fit again after that.
    if (plan.step === 'same' && own?.sum !== sum && !cameBack(own, sum) && !this.row(scope, spot.path).underway) this.recognise(scope, look, piece);
    return plan;
  }
  /** This version is there already, whoever put it there. Only the notes have to learn that. */
  private recognise(scope: CreationScope, { spot, there, sum, own, moved }: Look, piece: CopyPiece): void {
    if (own?.sum !== sum || own!.creationId !== piece.creationId || own!.number !== piece.number || own!.format !== piece.format) this.learn(scope, spot, there!, piece);
    this.follow(scope, moved);
  }
  private learn(scope: CreationScope, { path, info }: Spot, bytes: Buffer, now: Label): void {
    const own = this.find(scope, path);
    this.keep(scope, path, { note: { ...noted(path, bytes, now, info), before: own?.before, saved: own?.saved } });
  }
  /** The file has a note at its new place. */
  private follow(scope: CreationScope, moved?: Note): void { if (moved && !kept(moved)) this.forget(scope, moved.path); }

  /** One at a time for every place, and nobody next to an agent that works in the same folder. */
  private async alone<T>({ root, path }: Spot, work: () => Promise<T>): Promise<T> {
    const key = placeKey(root, path);
    if (writing.has(key)) throw new Error(COPY_BUSY);
    this.tidy();
    writing.add(key);
    try {
      if (occupied(this.store.db, root)) throw new Error(COPY_AGENT);
      return await work();
    } finally { writing.delete(key); }
  }
  /** Writes down first what is about to happen there, so that `tidy` can find out how it ended if the app does not get that far. */
  private async exchange(scope: CreationScope, spot: Spot, there: Buffer | null, bytes: Buffer | null, note: Note | undefined, ends: Pick<Underway, 'copy' | 'without'>): Promise<void> {
    const folders = spot.missing.length ? made(spot) : ends.copy.before?.folders ?? [], underway: Underway = { scope, root: spot.root, temporary: `.branchloom-${randomUUID()}.tmp`, folders, ...ends };
    const { db } = this.store, usual = db.pragma('synchronous', { simple: true }) as number;
    // A change usually waits in memory until the system writes it down. This one has to be on the disk before a file of the person goes.
    db.pragma('synchronous = FULL');
    try { this.keep(scope, spot.path, { note, underway }); } finally { db.pragma(`synchronous = ${usual}`); }
    try { await write(spot, there, bytes, underway.temporary); } catch (error) {
      this.keep(scope, spot.path, { note });
      this.release(ends.copy, () => bytesAt(spotAt(spot.root, spot.path)));
      throw error;
    }
    try { const now = this.settle(underway); if (bytes ? now?.equals(bytes) : !now) return; } catch { /* It stays underway until somebody can look. */ }
    throw new Error(COPY_NOT_RIGHT);
  }
  /** Goes by what lies there now. If it is neither the copy nor what was there without it, the note of the copy stays, because it knows the way back. */
  private settle({ scope, root, temporary, folders, copy, without }: Underway): Buffer | null {
    const spot = spotAt(root, copy.path), there = bytesAt(spot), sum = there && sumOf(there);
    discardFolder(join(dirname(spot.file), temporary));
    removeEmpty(folders.map(folder => join(root, folder)));
    this.keep(scope, copy.path, { note: sum === without.sum ? without.note : { ...copy, stamp: sum === copy.sum ? stampOf(spot.info!) : '' } });
    if (sum === without.sum) this.release(copy, () => { if (there) secure(spot.file); return there; });
    return there;
  }

  /** Does exactly what the person agreed to, or nothing. Returns how it looks afterwards. */
  async put(scope: CreationScope, root: string, piece: CopyPiece, agreed: { path: string; token: string; replace?: true; commit?: true }, options: { git: boolean }): Promise<CopyPlan> {
    return this.alone(spotAt(root, agreed.path, piece.ending), async () => {
      const look = this.look(scope, root, piece, agreed.path, options), { plan: { step, token }, spot, there, sum, own, note, branch } = look;
      // After a second click or a lost answer the token does not fit any more, but what the person wanted is there.
      if (step === 'same') this.recognise(scope, look, piece);
      else {
        if (token !== agreed.token) throw new Error(COPY_MOVED);
        if (step === 'replace' && agreed.replace !== true) throw new Error(COPY_OTHER);
        const story = look.intact && note!.before?.root === spot.root ? { before: note!.before, saved: note!.saved } : { before: this.aside(spot, there, note) };
        await this.exchange(scope, spot, there, piece.bytes, own, { copy: { ...noted(spot.path, piece.bytes, piece), ...story }, without: { sum, note: own } });
        this.follow(scope, look.moved);
      }
      // The file is there. If Git refuses now, the next look says that it is not saved.
      if (agreed.commit === true && token === agreed.token && branch) try { this.save(scope, root, spot, branch); } catch { /* See above. */ }
      try { return this.look(scope, root, piece, spot.path, options).plan; } catch (error) { throw new Error(COPY_NOT_RIGHT, { cause: error }); }
    });
  }
  /** Keeps what lies there now, so that the person can have it back. */
  private aside(spot: Spot, there: Buffer | null, note?: Note): Before {
    const file = there ? { id: randomUUID(), file: basename(spot.path), size: there.length, sha256: sha(there), sum: sumOf(there) } : undefined;
    if (file) try { this.shelf.put(file.id, { file, bytes: there! }); } catch (error) { throw new Error(COPY_HELD, { cause: error }); }
    return { root: spot.root, folders: made(spot), file, note };
  }
  private commit(root: string, spot: Spot, what: What): string {
    const { object, before, after } = commitFile(spot, what);
    try { this.committed(root, before, after); } catch { /* The commit is there all the same. */ }
    return object;
  }
  private save(scope: CreationScope, root: string, { path }: Spot, branch: string): void {
    const spot = spotAt(root, path), there = bytesAt(spot), note = this.find(scope, path);
    if (!there || !note || sumOf(there) !== note.sum) return;
    const known = gitAt(this.store.db, spot, there, true);
    if (!known || known.stop || known.branch !== branch || known.head !== '' && known.own === known.head) return;
    const ours = this.commit(root, spot, known.head ? 'Update' : 'Add');
    this.keep(scope, path, { note: { ...note, saved: { branch, head: note.saved?.branch === branch ? note.saved.head : known.head, ours } } });
  }

  /** Back to what was there before anything came from here, as long as nobody touched the file since. A file that is gone in the meantime can come back as well. With `stays` the last commit still has the copy. */
  async undo(scope: CreationScope, root: string, path: string, options: { git: boolean }): Promise<{ stays?: true }> {
    return this.alone(spotAt(root, path), async () => {
      const spot = spotAt(root, path), there = bytesAt(spot), note = this.find(scope, spot.path), before = there ? note?.before : kept(note);
      if (!note || before?.root !== spot.root) throw new Error(COPY_NO_WAY_BACK);
      if (there && sumOf(there) !== note.sum) throw new Error(cameBack(note, sumOf(there)) ? COPY_NO_WAY_BACK : COPY_EDITED);
      const back = before.file ? this.replaced(before.file) : null;
      await this.exchange(scope, spot, there, back, note, { copy: note, without: { sum: back && sumOf(back), note: before.note } });
      try { return options.git && this.unsave(root, spot, there, back, note) ? { stays: true } : {}; } catch { return {}; /* The files are as they were. Nobody knows what Git has. */ }
    });
  }
  /** The nearest file of the person that is kept for this place, also where it cannot come back by itself. */
  original(scope: CreationScope, path: string): { name: string; bytes: Buffer } {
    const file = kept(this.find(scope, String(path)))?.file;
    if (!file) throw new Error(COPY_NO_WAY_BACK);
    return { name: file.file, bytes: this.replaced(file) };
  }
  private replaced(file: KeptFile): Buffer {
    try { const bytes = readFileSync(this.shelf.path(file.id, file)!); if (sha(bytes) === file.sha256) return bytes; } catch { /* Then it is not there any more. */ }
    throw new Error(COPY_NO_WAY_BACK);
  }
  /** Makes a commit only where Git gets back exactly what it had before. A file that was never in a commit does not get into one by this. Returns whether the last commit still has the copy, whoever saved it there. */
  private unsave(root: string, spot: Spot, there: Buffer | null, back: Buffer | null, { sum, saved }: Note): boolean {
    const known = gitAt(this.store.db, spot, back, true), git = gitIn(spot.root, LITERAL);
    if (!known) return false;
    let { head } = known;
    if (saved && !known.stop && known.branch === saved.branch && head === saved.ours && known.own === saved.head)
      try { head = this.commit(root, spot, back ? 'Restore' : 'Remove'); } catch { head = inHead(git, known.name); }
    if (!head || head === known.own) return false;
    if (head === saved?.ours) return true;
    return there ? head === objectOf(git, known.name, there) : sum === sumOf(Buffer.from(git(['cat-file', 'blob', head], { encoding: 'latin1' }).output, 'latin1'));
  }

  /** The changed file, for whoever makes a new version of it. */
  async changed(scope: CreationScope, root: string, path: string): Promise<{ creationId: string; file: string; sha256: string }> {
    const spot = spotAt(root, path), there = bytesAt(spot), note = this.find(scope, spot.path);
    if (!there || !note || sumOf(there) === note.sum || cameBack(note, sumOf(there))) throw new Error(COPY_MOVED);
    return { creationId: note.creationId, file: spot.file, sha256: sha(there) };
  }
  /** What lies there is this version from now on, as long as it is still the file that was read. */
  async note(scope: CreationScope, root: string, path: string, { sha256, ...now }: Label & { sha256: string }): Promise<void> {
    const spot = spotAt(root, path), there = bytesAt(spot);
    if (!there || sha(there) !== sha256 || this.row(scope, spot.path).underway) throw new Error(COPY_MOVED);
    this.learn(scope, spot, there, now);
  }
}

export interface PlaceWish {
  /** Plain file name without ending. */
  name: string;
  ending: string;
  /** Endings of the same kind, to find out where the project keeps such files. */
  alike: readonly string[];
  /** Where earlier versions of the same thing lie, best one first. */
  earlier: readonly string[];
  /** The content and possible sizes of files that count as this thing wherever they lie, best one first. */
  known: readonly { sum: string; sizes: readonly number[] }[];
  /** What agents said about placeholders, in any words. */
  hints: readonly { cardId: string; place: string }[];
  /** Endings that this thing can have as well. Only a placeholder with one of them changes the ending. */
  others?: readonly string[];
}
/** Nobody looks for something of their own in here, and much of it is made anew by the next build. */
const skipped = new Set(['node_modules', 'dist', 'dist-main', 'build', 'out', 'coverage', 'vendor', 'target', 'bin', 'obj', '__pycache__', 'venv']);
const media = new Set([...Object.values(creationEndings).flat(), 'svg', 'gif', 'bmp', 'ico', 'tga', 'gltf']);
const usual = ['assets', 'src/assets', 'public', 'static', 'resources', 'res', 'media', 'images'];
const FOLDERS = 2_000, LEVELS = 8, ENTRIES = 20_000, WALK_MS = 1_500, PLACES = 400;

/** The folders of a project from the top down, each with the number of files of this kind right in it. `meet` sees every file on the way. */
async function foldersIn(root: string, alike: readonly string[], meet: (path: string) => void): Promise<Map<string, number>> {
  const found = new Map<string, number>(), end = Date.now() + WALK_MS;
  let level = [''], entries = 0;
  for (let depth = 0; depth <= LEVELS; depth++) {
    const next: string[] = [];
    for (const folder of level) {
      if (found.size >= FOLDERS || entries >= ENTRIES || Date.now() > end) return found;
      const inside: string[] = [], here = (name: string) => folder ? `${folder}/${name}` : name;
      let files = 0, foreign = false;
      try {
        for await (const entry of await opendir(join(root, folder))) {
          foreign = folder !== '' && entry.name.toLowerCase() === '.git';
          if (foreign || ++entries >= ENTRIES || Date.now() > end) break;
          if (entry.isFile()) { meet(here(entry.name)); if (alike.includes(fileEnding(entry.name))) files++; }
          else if (entry.isDirectory() && !entry.name.startsWith('.') && !skipped.has(entry.name.toLowerCase())) inside.push(here(entry.name));
        }
      } catch { continue; /* Not for this person, or gone in the meantime. */ }
      if (foreign) continue;
      found.set(folder, files);
      next.push(...inside);
    }
    level = next.sort();
  }
  return found;
}
/** The words of an agent, each like a path from the project folder on. */
const pathsIn = (words: string) => words.split(/[\s,"'`´„“”‚‘’«»()[\]{}<>]+/u).map(word => word.replace(/(?::\d+|[.:;!?…])+$/u, '').replaceAll('\\', '/').replace(/^\.?\/+/, '').replace(/\/+$/, '')).filter(Boolean);
/** The first answer that there is. */
const first = <T>(all: readonly T[], ask: (one: T) => string | undefined): string | undefined => { for (const one of all) { const path = ask(one); if (path !== undefined) return path; } };

/** Suggests a place in the project. It only reads, stops early in a large project and follows no link. */
export async function findPlace(root: string, { name, ending, alike, earlier, known, hints, others = [] }: PlaceWish): Promise<{ path: string; from: 'copy' | 'card' | 'alike' | 'free'; cardId?: string; places: string[] }> {
  const top = wayTo(root, []).root, sizes = new Set(known.flatMap(({ sizes }) => sizes)), lying = new Map<string, string>();
  /** Remembers where a file lies that could be one of ours. Only one with a fitting size is worth reading. */
  const meet = (path: string) => {
    try {
      if (plain(fileEnding(path)) !== plain(ending) || !sizes.has(lstatSync(join(top, path)).size)) return;
      const spot = spotAt(top, path, ending), sum = sumOf(bytesAt(spot)!);
      if (!lying.has(sum)) lying.set(sum, spot.path);
    } catch { /* Somebody is working on it right now, or nothing from here may lie there. */ }
  };
  const found = await foldersIn(top, alike, meet), files = (folder: string) => found.get(folder)!, within = (folder: string, file = `${name}.${ending}`) => folder ? `${folder}/${file}` : file;
  const places = [...found.keys()].filter(folder => { try { return copyPath(within(folder), ending) === within(folder); } catch { return false; } }).sort((a, b) => files(b) - files(a) || a.localeCompare(b)).slice(0, PLACES);
  const lies = (path: string, kind = ending) => { try { const spot = spotAt(top, path, kind); return spot.info && spot.path; } catch { return undefined; } };
  /** The first name in this folder that nothing has yet, so that a suggestion never replaces anything. */
  const free = (folder: string, make = false): string | undefined => {
    try {
      const { at, missing } = wayTo(top, copyPath(within(folder), ending).split('/').slice(0, -1));
      if (missing.length && !make) return;
      for (let number = 1; ; number++) {
        const file = join(at, `${name}${number > 1 ? `-${number}` : ''}.${ending}`);
        if (tooLong(file)) return;
        if (missing.length || !lstatSync(file, { throwIfNoEntry: false })) return copyPath(relative(top, file), ending);
      }
    } catch { return; }
  };
  /** The folder that a word means, or the one of a picture, sound or model. In a whole sentence a single word means nothing. */
  const beside = (word: string, alone: boolean): string | undefined => {
    const end = word.lastIndexOf('/');
    if (word.includes('.') && media.has(fileEnding(word))) return end > 0 || lies(word, fileEnding(word)) ? free(word.slice(0, Math.max(0, end))) : undefined;
    return end > 0 || alone ? free(word) : undefined;
  };
  const copy = first(earlier, path => lies(path)) ?? first(known, ({ sum }) => lying.get(sum));
  if (copy) return { path: copy, from: 'copy', places };
  for (const { cardId, place } of hints) {
    const words = pathsIn(place), path = first([ending, ...others], kind => first(words, word => lies(word, kind))) ?? first(words, word => beside(word, words.length === 1));
    if (path) return { path, from: 'card', cardId, places };
  }
  const levels = (folder: string) => folder.split('/').length;
  const next = first(places.filter(files).sort((a, b) => files(b) - files(a) || levels(a) - levels(b)), folder => free(folder));
  if (next) return { path: next, from: 'alike', places };
  const path = first(usual, folder => free(folder)) ?? free('assets', true) ?? free('');
  if (!path) throw new Error(COPY_NAME);
  return { path, from: 'free', places };
}
