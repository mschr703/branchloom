import { spawnSync } from 'node:child_process';
import { requireCompleteGitPaths } from './git-long-paths';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, statSync, symlinkSync, unlinkSync, type Dirent } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { obviousTerminalColumnName } from '../shared/review-destination';
import { MAX_NAMED, type CardFolder, type CardFoldersView, type KeepReason, type RemovalOutcome, type RemoveCardFolder } from '../shared/worktree-removal';
import { hasScript, notePreparation, runStopScript, scriptRuns } from './card-scripts';
import { cardBase, defaultsOf, readSetting, repositoryOf, writeSetting } from './git-defaults';
import { removeFolder } from './remove-folder';
import type { CardWorktree, StudioStore } from './store';
import { activity, holdsLinkLock, openOperation } from './worktree-basis-guards';
import { appliedExtras, standingExtras, withoutLinks, type StandingExtras } from './worktree-extras';
import { CHECK_BUDGET_MS, checkDrivers, git, gitEnvironment, gitOptions, head, verifiedCardWorktree } from './worktree-inspection';

const REST_MS = 24 * 60 * 60_000;
const key = (cardId: string) => `card_folder_removed:${cardId}`;
/** The folder leaves its place in one step. Only then is anything deleted. */
const waitingPlace = (record: CardWorktree) => join(dirname(record.path), `.removing-${record.cardId}`);

function present(path: string): boolean {
  try { lstatSync(path); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}

const MAX_INDEX = 64 * 1024 * 1024;
function gitNow(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', [...gitOptions, ...args], { cwd, env: gitEnvironment(), encoding: 'utf8', timeout: 60_000, maxBuffer: MAX_INDEX, windowsHide: true });
  requireCompleteGitPaths(args, result.stderr);
  if (result.error || result.status !== 0 || (args[0] === 'status' && result.stderr.trim())) throw new Error('Git konnte den Arbeitsordner nicht prüfen oder verschieben. Vielleicht benutzt ihn noch ein Programm.');
  return result.stdout.trimEnd();
}

/** `begun` is set right before the first file is deleted. From then on the folder cannot come back as it was. */
interface Note {
  at: string; automatic: boolean; begun?: true;
  /** Ignored files the person agreed to lose. */
  ignored?: string[];
  /** Git forgot the folder as well. Nothing is left to do. */
  gone?: true;
}
/** Set only when Branchloom itself took the folder away. A folder that is missing for another reason stays an error. */
export function removedFolder(store: StudioStore, record: CardWorktree): Note | null {
  const note = readSetting(store, key(record.cardId)) as Note | null;
  if (present(record.path)) return null;
  return note ?? (present(waitingPlace(record)) ? { at: '', automatic: false } : null);
}
export function folderIsBack(store: StudioStore, cardId: string): void {
  store.db.prepare('DELETE FROM settings WHERE key=?').run(key(cardId));
}

const statusCommand = (extras: StandingExtras) => ['status', '--porcelain=v1', '-z', '--ignored', '--untracked-files=normal', '--no-renames', '--ignore-submodules=none', ...withoutLinks(extras.links)];
const insideCommand = (folders: string[]) => ['ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--', ...folders.map(path => `:(top,literal)${path}`)];
/** Git names an ignored folder only once. It needs a closer look if Branchloom copied files into it. */
function sort(status: string, { copies }: StandingExtras): { changed: boolean; ignored: string[]; folders: string[] } {
  const lines = status.split('\0').filter(Boolean), all = lines.filter(line => line.startsWith('!! ')).map(line => line.slice(3));
  const mixed = (path: string) => path.endsWith('/') && [...copies].some(copy => copy.startsWith(path));
  return { changed: all.length < lines.length, ignored: all.filter(path => !copies.has(path) && !mixed(path)), folders: all.filter(mixed) };
}
const notCopied = (files: string, { copies }: StandingExtras) => files.split('\0').filter(file => file && !copies.has(file));

const indexCommand = ['ls-files', '-v', '--stage', '-z', '--sparse'];
// Windows and macOS may spell a name differently from Git. Treating two names as one only keeps more folders.
const folded = (path: string) => path.normalize('NFC').toLowerCase();
/** What a clean status does not say: links that belong to the repository, files Git was told to overlook, other repositories. */
function readIndex(index: string): { links: Set<string>; overlooked: Set<string>; nested: boolean } {
  const links = new Set<string>(), overlooked = new Set<string>();
  let nested = false;
  for (const line of index.split('\0')) {
    const [, tag, mode, path] = /^(\S) (\d{6}) \S+ \d\t([^]+)$/.exec(line) ?? [];
    if (!path) continue;
    if (mode === '120000') links.add(folded(path));
    if (mode === '160000') nested = true;
    if (tag !== 'H') overlooked.add(folded(path));
  }
  return { links, overlooked, nested };
}
interface Seen { files: string[]; links: string[] }
/** Asks for one folder after the other. A link is only named and never followed, under Windows a junction as well. */
function* walk(without: string[]): Generator<string, Seen, Dirent[]> {
  const seen: Seen = { files: [], links: [] }, folders = [''];
  while (folders.length) {
    const folder = folders.pop()!;
    for (const entry of yield folder) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) seen.links.push(path);
      else if (!entry.isDirectory()) seen.files.push(path);
      else if (!without.includes(`${path}/`)) folders.push(path);
    }
  }
  return seen;
}
function seenNow(root: string, without: string[] = []): Seen {
  const steps = walk(without);
  let step = steps.next();
  while (!step.done) step = steps.next(readdirSync(join(root, step.value), { withFileTypes: true }));
  return step.value;
}
async function seenBy(root: string, without: string[] = [], deadline = Infinity): Promise<Seen> {
  const steps = walk(without);
  let step = steps.next();
  while (!step.done) {
    if (Date.now() > deadline) throw new Error('Zeitlimit für die Prüfung erreicht.');
    step = steps.next(await readdir(join(root, step.value), { withFileTypes: true }));
  }
  return step.value;
}
/** Git for Windows reads through a junction and takes the files behind it for its own. So its word alone is not enough. */
function hidden(index: string, seen: Seen, extras: StandingExtras, ignored: string[]): 'changes' | 'unreadable' | null {
  const { links, overlooked, nested } = readIndex(index);
  if (nested || [...seen.files, ...seen.links].some(path => overlooked.has(folded(path)))) return 'unreadable';
  return seen.links.every(path => extras.links.includes(path) || links.has(folded(path)) || ignored.includes(path) || ignored.includes(`${path}/`)) ? null : 'changes';
}

interface Offer { token: string; stamp: string; uploaded: boolean; ignored: string[] }
async function judge(store: StudioStore, record: CardWorktree): Promise<{ keep: KeepReason | null; offer?: Offer }> {
  const before = activity(store, record);
  if (scriptRuns(record.cardId)) return { keep: 'busy' };
  if (before.blockedBy) return { keep: before.blockedBy === 'busy' ? 'busy' : 'uncertain' };
  try {
    const deadline = Date.now() + CHECK_BUDGET_MS, { root, commonDir } = repositoryOf(store.project(record.projectId).path);
    await verifiedCardWorktree(store, record, root, commonDir, deadline);
    await checkDrivers(record.path, deadline);
    const admin = (await git(record.path, ['rev-parse', '--absolute-git-dir'], deadline)).trim();
    if (await openOperation(admin)) return { keep: 'git' };
    const extras = standingExtras(store, record.cardId, record.path);
    const { changed, ignored, folders } = sort(await git(record.path, statusCommand(extras), deadline), extras);
    if (changed) return { keep: 'changes' };
    if (folders.length) ignored.push(...notCopied(await git(record.path, insideCommand(folders), deadline), extras));
    const unseen = hidden(await git(record.path, indexCommand, deadline, MAX_INDEX), await seenBy(record.path, ignored, deadline), extras, ignored);
    if (unseen) return { keep: unseen };
    const source = await head(record.path, deadline), places = [await head(root, deadline)];
    const base = cardBase(store, record.projectId, record.cardId);
    if (base) places.push(base.commit);
    // The branch stays in any case. Its commits must be part of what the project works with nonetheless.
    if ((await git(root, ['rev-list', '--max-count=1', source, ...places.map(commit => `^${commit}`), '--'], deadline)).trim()) return { keep: 'unmerged' };
    const uploaded = !(await git(root, ['rev-list', '--max-count=1', source, '--not', '--remotes', '--'], deadline)).trim();
    const after = activity(store, record);
    if (after.blockedBy || after.stamp !== before.stamp) return { keep: 'busy' };
    if (ignored.length > MAX_NAMED) return { keep: 'ignored' };
    return { keep: ignored.length ? 'ignored' : null, offer: { ignored, uploaded, stamp: after.stamp, token: createHash('sha256').update(JSON.stringify([record, source, after.stamp, ignored])).digest('hex') } };
  } catch { return { keep: 'unreadable' }; }
}

function about(store: StudioStore, record: CardWorktree): Pick<CardFolder, 'title' | 'finished' | 'lastUsedAt'> {
  const card = store.card(record.cardId), last = store.latestSession(record.cardId);
  return { title: card.title, finished: Boolean(card.completedAt || card.archivedAt) || obviousTerminalColumnName(store.column(card.columnId).name),
    lastUsedAt: [record.createdAt, last?.startedAt, last?.endedAt].filter((value): value is string => Boolean(value)).sort().at(-1)! };
}

/** Looks at every card folder of the project. Reading only. */
export async function cardFolders(store: StudioStore, projectId: string): Promise<CardFoldersView> {
  let stopScript = false;
  try { stopScript = hasScript(store, repositoryOf(store.project(projectId).path).id, 'stop'); } catch { /* Every folder below then says that it cannot be checked. */ }
  const view: CardFoldersView = { projectId, stopScript, folders: [], removed: [] };
  for (const record of store.cardWorktreesForProject(projectId)) {
    const { cardId, path, branch } = record, note = removedFolder(store, record);
    if (note && present(waitingPlace(record))) { view.folders.push({ cardId, path: waitingPlace(record), branch, ...about(store, record), keep: 'unfinished', token: null, uploaded: null, ignored: [] }); continue; }
    if (note) { view.removed.push({ cardId, title: store.card(cardId).title, branch, at: note.at, automatic: note.automatic }); continue; }
    const { keep, offer } = await judge(store, record);
    view.folders.push({ cardId, path, branch, ...about(store, record), keep, token: offer?.token ?? null, uploaded: offer?.uploaded ?? null, ignored: offer?.ignored ?? [] });
  }
  view.removed.sort((left, right) => left.at < right.at ? 1 : -1);
  return view;
}

const same = (left: string, right: string) => {
  const [a, b] = [statSync(left, { bigint: true }), statSync(right, { bigint: true })];
  return a.ino === b.ino && a.dev === b.dev;
};
/** Where Git keeps its notes about this folder. Nothing if the folder is not, or no longer, the one of this card. */
function adminOf(record: CardWorktree, path: string): string | null {
  try {
    const [top, admin, common, branch] = gitNow(path, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--absolute-git-dir', '--git-common-dir', '--symbolic-full-name', 'HEAD').split('\n').map(line => line.trim());
    return branch === `refs/heads/${record.branch}` && same(top!, path) && same(common!, repositoryOf(record.sourceRoot).commonDir) ? admin! : null;
  } catch { return null; }
}
/** Git needs its force option twice to move a locked folder. Used only for the lock that protects Branchloom's own links, which stays on. */
function move(record: CardWorktree, from: string, to: string): void {
  const admin = adminOf(record, from);
  gitNow(record.sourceRoot, 'worktree', 'move', ...(admin && holdsLinkLock(admin) ? ['-f', '-f'] : []), from, to);
}

/** If a program still uses the folder, Windows refuses this step and nothing has changed. */
export function takeAway(store: StudioStore, record: CardWorktree, automatic: boolean, ignored: string[] = []): void {
  const place = waitingPlace(record);
  if (present(place)) throw new Error('Ein früheres Aufräumen dieser Karte ist noch nicht fertig. Bitte Branchloom neu starten.');
  writeSetting(store, key(record.cardId), { at: new Date().toISOString(), automatic, ignored } satisfies Note);
  move(record, record.path, place);
}

function bringBack(store: StudioStore, record: CardWorktree): void {
  const place = waitingPlace(record);
  for (const { path, target } of appliedExtras(store, record.cardId).links) if (!present(join(place, path)) && present(dirname(join(place, path)))) symlinkSync(target, join(place, path), 'junction');
  move(record, place, record.path);
  folderIsBack(store, record.cardId);
}

/** Looks once more at the folder in its waiting place. An earlier attempt may already have deleted some of its files. */
function untouched(place: string, extras: StandingExtras, note: Note | null): boolean {
  const status = gitNow(place, ...statusCommand(extras)).split('\0').filter(line => !note?.begun || !line.startsWith(' D ')).join('\0');
  const { changed, ignored, folders } = sort(status, extras), agreed = note?.ignored ?? [];
  if (folders.length) ignored.push(...notCopied(gitNow(place, ...insideCommand(folders)), extras));
  return !changed && ignored.every(path => agreed.includes(path)) && !hidden(gitNow(place, ...indexCommand), seenNow(place, ignored), extras, ignored);
}
function unlink(place: string, links: string[]): void {
  for (const link of links) unlinkSync(join(place, link));
  if (links.some(link => present(join(place, link)))) throw new Error(`Eine Verknüpfung in ${place} ließ sich nicht lösen. Der Ordner bleibt.`);
}

/** Git only forgets an entry whose folder is already gone. As long as it has the entry, it refuses the branch for a new folder. */
function forget(store: StudioStore, record: CardWorktree): void {
  const name = basename(waitingPlace(record)), note = readSetting(store, key(record.cardId)) as Note | null;
  const entry = gitNow(record.sourceRoot, 'worktree', 'list', '--porcelain').split('\n').map(line => line.trim()).find(line => line.startsWith('worktree ') && basename(line) === name);
  if (entry) gitNow(record.sourceRoot, 'worktree', 'remove', entry.slice('worktree '.length));
  notePreparation(store, record.cardId, null);
  writeSetting(store, key(record.cardId), { ...(note ?? { at: new Date().toISOString(), automatic: false }), gone: true } satisfies Note);
}

/** A last look at the waiting folder. Anything unexpected in it brings it back instead. Otherwise it names the ignored files. */
function begin(store: StudioStore, record: CardWorktree): RemovalOutcome | string[] {
  const place = waitingPlace(record), note = readSetting(store, key(record.cardId)) as Note | null;
  // An earlier attempt may have ended right before its last steps.
  if (note?.begun && present(place) && !readdirSync(place).length) removeFolder(place);
  if (!present(place)) { if (!note?.gone) forget(store, record); return 'removed'; }
  const admin = adminOf(record, place);
  if (!admin) throw new Error(`Git kennt den Ordner ${place} nicht mehr. Branchloom löscht ihn deshalb nicht. Bitte sieh selbst nach.`);
  const extras = standingExtras(store, record.cardId, place);
  let fine: boolean;
  try { fine = untouched(place, extras, note); } catch (error) { if (!note?.begun) bringBack(store, record); throw error; }
  if (!fine) {
    if (note?.begun) throw new Error(`Im Ordner ${place} liegen neue Dateien. Branchloom löscht ihn deshalb nicht weiter. Bitte sieh selbst nach.`);
    bringBack(store, record);
    return 'changed';
  }
  // The order matters. Git for Windows deletes through a junction into the project folder, so every link goes first and
  // by itself, then the lock, then the files, and Git only forgets an entry whose folder is already gone.
  if (!note?.begun) {
    try { unlink(place, extras.links); } catch (error) { bringBack(store, record); throw error; }
    if (holdsLinkLock(admin)) gitNow(record.sourceRoot, 'worktree', 'unlock', place);
    writeSetting(store, key(record.cardId), { ...(note ?? { at: new Date().toISOString(), automatic: false }), begun: true } satisfies Note);
  }
  return [...extras.copies, ...note?.ignored ?? []];
}
/** A program may still hold a file. The next attempt must then recognise the rest: ignored files go before the rules that
 *  name them, and the file `.git`, which tells whose folder this is, goes last. */
const inOrder = (ignored: string[], names: string[]) => [...ignored, ...names.filter(name => name !== '.git'), ''];
/** Names the file that a program still holds. Only the person can end that program. */
function held(error: unknown): unknown {
  const { code, path } = error as NodeJS.ErrnoException;
  return path && ['EBUSY', 'EPERM', 'EACCES'].includes(code ?? '') ? new Error(`Ein Programm benutzt noch ${path}. Bitte beende es und versuch es dann noch einmal.`, { cause: error }) : error;
}
const patient = { recursive: true, force: true, maxRetries: 3, retryDelay: 100 };
const deleting = new Set<string>();

/** Finishes at once, because the card is about to get its folder back. */
export function finishRemoval(store: StudioStore, record: CardWorktree): RemovalOutcome {
  if (deleting.has(record.cardId)) throw new Error('Der alte Arbeitsordner dieser Karte wird gerade noch entfernt. Bitte versuch es gleich noch einmal.');
  try {
    const first = begin(store, record), place = waitingPlace(record);
    if (typeof first === 'string') return first;
    unlink(place, seenNow(place).links);
    for (const path of inOrder(first, readdirSync(place))) removeFolder(join(place, path));
    forget(store, record);
    return 'removed';
  } catch (error) { throw held(error); }
}
/** The same without holding up the app, because a folder may contain very many ignored files. */
async function finishInBackground(store: StudioStore, record: CardWorktree): Promise<RemovalOutcome> {
  if (deleting.has(record.cardId)) return 'changed';
  deleting.add(record.cardId);
  try {
    const first = begin(store, record), place = waitingPlace(record);
    if (typeof first === 'string') return first;
    unlink(place, (await seenBy(place)).links);
    for (const path of inOrder(first, readdirSync(place))) await rm(join(place, path), patient);
    forget(store, record);
    return 'removed';
  } catch (error) { throw held(error); }
  finally { deleting.delete(record.cardId); }
}

/** The branch, all runs and all results stay. */
export async function removeCardFolder(store: StudioStore, input: RemoveCardFolder, automatic = false): Promise<RemovalOutcome> {
  if (input?.confirmed !== true || typeof input.token !== 'string' || typeof input.cardId !== 'string') return 'changed';
  const record = store.cardWorktree(input.cardId);
  if (!record || record.projectId !== input.projectId || removedFolder(store, record)) return 'changed';
  const agreed = ({ keep, offer }: Awaited<ReturnType<typeof judge>>) => offer && offer.token === input.token && (keep === null || input.ignored === true) ? offer : null;
  let offer = agreed(await judge(store, record));
  if (!offer) return 'changed';
  if (input.withoutScript !== true && hasScript(store, repositoryOf(store.project(record.projectId).path).id, 'stop')) {
    await runStopScript(store, record.cardId);
    // The script may have written something. The person agreed only to what the list showed.
    offer = agreed(await judge(store, record));
    if (!offer) return 'changed';
  }
  const { stamp, ignored } = offer;
  // Under the local writer lock no other window can start a run in between.
  const away = store.db.transaction(() => {
    const now = activity(store, record);
    if (now.blockedBy || now.stamp !== stamp) return false;
    takeAway(store, record, automatic, ignored);
    return true;
  }).immediate();
  return away ? finishInBackground(store, record) : 'changed';
}

/** Optional. Takes only folders of finished cards that rested for a day and pass the same check. */
export class FolderCleanupSchedule {
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private busy = false;

  constructor(private readonly store: StudioStore) {}

  start(): void {
    this.timer ??= setInterval(() => void this.tick().catch(() => undefined), 60 * 60_000);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(now = new Date()): Promise<void> {
    if (this.stopped || this.busy) return;
    this.busy = true;
    try {
      for (const project of this.store.projects()) {
        const all = this.store.cardWorktreesForProject(project.id), records = all.filter(record => !removedFolder(this.store, record));
        // What was already decided and then interrupted is finished in any case.
        for (const record of all) if (!records.includes(record)) try { await finishInBackground(this.store, record); } catch { /* The list in the settings shows it. */ }
        if (!records.length) continue;
        // A finished card may come from the team. Nothing from there may start a script on this device, so such folders wait for the person.
        try { const { id } = repositoryOf(project.path); if (!defaultsOf(this.store, id).autoCleanup || hasScript(this.store, id, 'stop')) continue; } catch { continue; }
        for (const record of records) {
          const { finished, lastUsedAt } = about(this.store, record);
          if (!finished || now.getTime() - Date.parse(lastUsedAt) < REST_MS) continue;
          const { keep, offer } = await judge(this.store, record);
          if (this.stopped) return;
          // By hand the person decides. By itself Branchloom takes nothing that exists only on this device.
          if (keep !== null || !offer?.uploaded) continue;
          // One folder that a program still holds must not stop the others.
          try { await removeCardFolder(this.store, { projectId: project.id, cardId: record.cardId, token: offer.token, confirmed: true }, true); } catch { /* The next hour tries again. */ }
        }
      }
    } finally { this.busy = false; }
  }
}
