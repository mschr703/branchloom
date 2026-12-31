import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, lstatSync, mkdirSync, opendirSync, readFileSync, readlinkSync, realpathSync, symlinkSync, unlinkSync, type Stats } from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { MAX_COPY_BYTES, MAX_COPY_FILES, mayHoldSecrets, type ChosenExtra, type ExtraCandidate, type ExtraPreview, type ExtraProblem, type FolderExtras, type FolderExtrasView, type SaveFolderExtras } from '../shared/worktree-extras';
import { git, readSetting, repositoryOf, unlessSlow, writeSetting } from './git-defaults';
import type { StudioStore } from './store';
import { gitEnvironment, gitOptions } from './worktree-inspection';
import { deviceRunCount } from './device-runs';
import { checkoutPaths, checkoutSize, resources, storageNeed } from './worktree-space';

const MAX_CANDIDATES = 300, MAX_CHOICES = 40;
const none: FolderExtras = { copies: [], links: [] };
const problems: Record<ExtraProblem, string> = {
  missing: 'gibt es im Projektordner zurzeit nicht.',
  path: 'liegt nicht in diesem Ordner des Repositories.',
  'not-ignored': 'wird von Git nicht ignoriert. Git bringt die Datei selbst mit oder würde sie als neu melden.',
  symlink: 'ist oder enthält eine Verknüpfung. Branchloom folgt ihr nicht.',
  repository: 'enthält ein eigenes Git-Repository.',
  unreadable: 'lässt sich nicht lesen.',
  'too-many': `hat mehr als ${MAX_COPY_FILES} Dateien. So ein Ordner lässt sich nur verknüpfen.`,
  'too-large': `ist größer als ${MAX_COPY_BYTES / 1024 / 1024} MB. So ein Ordner lässt sich nur verknüpfen.`,
  file: 'ist eine Datei. Verknüpfen geht nur mit einem Ordner.',
  'folder-rule': 'gilt in .gitignore nur als echter Ordner. Ohne den Schrägstrich am Ende der Regel lässt er sich verknüpfen.',
};
const refusal = (path: string, problem: ExtraProblem) => new Error(`„${path}“ ${problems[problem]}`);

const isPath = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 400
  && !/[\p{Cc}\p{Bidi_Control}\\:\ufffd]|^\/|\/\/|\/$/u.test(value) && !value.split('/').some(part => part === '.' || part === '..' || /^\.git$/i.test(part));

function info(path: string): Stats | null {
  try { return lstatSync(path); }
  catch (error) { if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return null; throw error; }
}
/** Every folder on the way must be a real one. Otherwise the path could lead out of the repository. */
function throughLink(root: string, path: string): boolean {
  const parts = path.split('/').slice(0, -1);
  return parts.some((_, index) => info(join(root, ...parts.slice(0, index + 1)))?.isSymbolicLink());
}

/** Which of the paths Git ignores, together with the rule. Also works for paths that do not exist yet, but never behind a link. */
function ignoredBy(cwd: string, all: string[]): Map<string, string> {
  const paths = all.filter(path => !throughLink(cwd, path));
  if (!paths.length) return new Map();
  const result = spawnSync('git', [...gitOptions, 'check-ignore', '--verbose', '--non-matching', '-z', '--stdin'], { cwd, env: gitEnvironment(), input: paths.join('\0') + '\0',
    encoding: 'utf8', timeout: 20_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
  if (result.error || (result.status !== 0 && result.status !== 1)) throw new Error('Git konnte die ignorierten Dateien nicht prüfen.');
  const fields = result.stdout.split('\0'), found = new Map<string, string>();
  for (let index = 0; index + 3 < fields.length; index += 4) {
    const rule = fields[index + 2]!;
    if (rule && !rule.startsWith('!')) found.set(fields[index + 3]!, rule);
  }
  return found;
}

interface Found { folder: boolean; files: string[]; bytes: number; more: boolean; problem: ExtraProblem | null }
/** Reads names and sizes only, and never past the copy limit. */
function look(root: string, path: string): Found {
  const result: Found = { folder: false, files: [], bytes: 0, more: false, problem: null };
  const start = info(join(root, path));
  if (throughLink(root, path) || start?.isSymbolicLink()) return { ...result, problem: 'symlink' };
  if (!start) return { ...result, problem: 'missing' };
  if (start.isFile()) return { ...result, files: [path], bytes: start.size, problem: start.size > MAX_COPY_BYTES ? 'too-large' : null };
  if (!start.isDirectory()) return { ...result, problem: 'unreadable' };
  result.folder = true;
  const open = [''];
  while (open.length) {
    const inside = open.pop()!, directory = opendirSync(join(root, path, inside));
    try {
      for (let entry = directory.readSync(); entry; entry = directory.readSync()) {
        const name = inside ? `${inside}/${entry.name}` : entry.name;
        if (/^\.git$/i.test(entry.name)) result.problem ??= 'repository';
        else if (entry.isSymbolicLink()) result.problem ??= 'symlink';
        else if (entry.isDirectory()) open.push(name);
        else if (!entry.isFile()) result.problem ??= 'unreadable';
        else if (result.files.length === MAX_COPY_FILES) return { ...result, files: result.files.sort(), more: true, problem: 'too-many' };
        else {
          result.files.push(name); result.bytes += lstatSync(join(root, path, name)).size;
          if (result.bytes > MAX_COPY_BYTES) return { ...result, files: result.files.sort(), more: true, problem: 'too-large' };
        }
      }
    } finally { directory.closeSync(); }
  }
  result.files.sort();
  return result;
}

function preview(root: string, path: string, rule: string | undefined): ExtraPreview {
  let found: Found;
  try { found = look(root, path); } catch { found = { folder: false, files: [], bytes: 0, more: false, problem: 'unreadable' }; }
  const { folder, files, bytes, more } = found;
  const blocked: ExtraProblem | null = found.problem === 'missing' || (found.problem === 'symlink' && !folder) ? found.problem : rule === undefined ? 'not-ignored' : null;
  // Git for Windows treats a junction like a folder. Elsewhere a link counts as a file.
  const folderRule = process.platform !== 'win32' && Boolean(rule?.endsWith('/'));
  return { path, folder, files, fileCount: files.length, bytes, more, sensitive: files.filter(file => mayHoldSecrets(folder ? `${path}/${file}` : file)),
    copyProblem: blocked ?? found.problem, linkProblem: blocked ?? (!folder ? 'file' : folderRule ? 'folder-rule' : null) };
}

const extrasKey = (repositoryId: string) => `git_extras:${repositoryId}`;
const selectionKey = (repositoryId: string) => `git_checkout:${repositoryId}`;
const selectedPaths = (store: StudioStore, id: string) => checkoutPaths(readSetting(store, selectionKey(id)) ?? []);
export const checkoutReceipt = (cardId: string) => `checkout_bytes:${cardId}`;

/** Project-local choices, never part of a remote task or an agent prompt. */
export function checkoutChoice(store: StudioStore, root: string) {
  const { id } = repositoryOf(root), selected = selectedPaths(store, id), extras = savedExtras(store, id);
  if (selected.length && extras.links.length) throw new Error('Entferne vor der Teilauswahl die Verknüpfungen ins Projekt.');
  const copies = extras.copies.length ? chosenExtras(root, { copies: extras.copies, links: [] }) : [];
  return { selected, running: deviceRunCount(store.db), extras: copies.reduce((bytes, item) => bytes + item.bytes, 0) };
}

export function sparseProject(store: StudioStore, path: string): boolean {
  if (!store.db.prepare("SELECT 1 FROM settings WHERE key GLOB 'git_checkout:*' LIMIT 1").get()) return false;
  let repository;
  try { repository = repositoryOf(path); } catch (error) { return unlessSlow(error, false); }
  return selectedPaths(store, repository.id).length > 0;
}

function checkoutEstimate(store: StudioStore, projectId: string, root: string, id: string, extraBytes: number) {
  const selected = selectedPaths(store, id);
  const copies = store.cardWorktreesForProject(projectId).flatMap(({ cardId, path }) => {
    const bytes = readSetting(store, checkoutReceipt(cardId));
    if (typeof bytes !== 'number' || !info(path)?.isDirectory()) return [];
    return [{ cardId, title: store.card(cardId).title, bytes }];
  });
  let size;
  try { size = checkoutSize(root, 'HEAD', selected); }
  catch { return { selected, copies, bytes: 0, fullBytes: 0, files: 0, needed: 0, ...resources(store.worktreeBase) }; }
  return { ...size, ...resources(store.worktreeBase), selected, copies, needed: storageNeed(size, deviceRunCount(store.db), extraBytes) };
}
function savedExtras(store: StudioStore, repositoryId: string): FolderExtras {
  const value = readSetting(store, extrasKey(repositoryId)) as FolderExtras | null;
  const list = (paths: unknown) => Array.isArray(paths) ? paths.filter(isPath).slice(0, MAX_CHOICES) : [];
  return value ? { copies: list(value.copies), links: list(value.links) } : none;
}
function chosenExtras(root: string, { copies, links }: FolderExtras): ChosenExtra[] {
  const rules = ignoredBy(root, [...copies, ...links]);
  const all = [...copies.map(path => ({ kind: 'copy' as const, path })), ...links.map(path => ({ kind: 'link' as const, path }))];
  return all.map(({ kind, path }) => {
    const item = preview(root, path, rules.get(path));
    return { ...item, kind, problem: kind === 'copy' ? item.copyProblem : item.linkProblem };
  }).sort((left, right) => left.path < right.path ? -1 : 1);
}

export function folderExtras(store: StudioStore, projectId: string): FolderExtrasView {
  const { id, root } = repositoryOf(store.project(projectId).path);
  // Git names a completely ignored folder once instead of every file in it.
  const ignored = git(root, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z').split('\0').filter(Boolean);
  const listed = ignored.map((entry): ExtraCandidate => ({ path: entry.replace(/\/$/, ''), folder: entry.endsWith('/'), sensitive: mayHoldSecrets(entry) }))
    .filter(entry => isPath(entry.path) && !info(join(root, entry.path))?.isSymbolicLink()).sort((left, right) => left.path < right.path ? -1 : 1);
  // A folder with nothing but ignored content is listed as well, although no rule names it.
  const rules = ignoredBy(root, listed.map(entry => entry.path)), candidates = listed.filter(entry => rules.has(entry.path));
  const chosen = chosenExtras(root, savedExtras(store, id)), extraBytes = chosen.reduce((sum, item) => sum + (item.kind === 'copy' ? item.bytes : 0), 0);
  return { projectId, repositoryId: id, repositoryPath: root, candidates: candidates.slice(0, MAX_CANDIDATES), moreCandidates: candidates.length > MAX_CANDIDATES,
    chosen, checkout: checkoutEstimate(store, projectId, root, id, extraBytes) };
}

export function previewFolderExtra(store: StudioStore, input: { projectId: string; path: string }): ExtraPreview {
  const { root } = repositoryOf(store.project(input?.projectId).path);
  if (!isPath(input.path)) throw refusal(String(input.path).slice(0, 100), 'path');
  return preview(root, input.path, ignoredBy(root, [input.path]).get(input.path));
}

export function saveFolderExtras(store: StudioStore, input: SaveFolderExtras): FolderExtrasView {
  const { copies, links } = input?.extras ?? {};
  if (!Array.isArray(copies) || !Array.isArray(links)) throw new Error('Diese Auswahl ist ungültig.');
  const all: unknown[] = [...copies, ...links];
  if (all.length > MAX_CHOICES) throw new Error(`Mehr als ${MAX_CHOICES} Einträge gehen nicht. Ein ganzer Ordner zählt als ein Eintrag.`);
  for (const path of all) if (!isPath(path)) throw refusal(String(path).slice(0, 100), 'path');
  const paths = (all as string[]).map(path => process.platform === 'win32' ? path.toLowerCase() : path);
  if (paths.some((path, index) => paths.some((other, at) => at !== index && (other === path || other.startsWith(`${path}/`))))) throw new Error('Ein Eintrag ist doppelt oder liegt in einem anderen.');
  const { id, root } = repositoryOf(store.project(input.projectId).path);
  if (id !== input.repositoryId) throw new Error('Im Projektordner liegt jetzt ein anderes Repository. Bitte neu laden.');
  const before = savedExtras(store, id);
  for (const item of chosenExtras(root, { copies, links })) {
    // An older choice may be missing for a while. It must not stop the person from removing another one.
    const known = (item.kind === 'copy' ? before.copies : before.links).includes(item.path);
    if (item.problem && !known) throw refusal(item.path, item.problem);
  }
  const selected = input.selected === undefined ? selectedPaths(store, id) : checkoutPaths(input.selected);
  if (selected.length && links.length) throw new Error('Entferne vor der Teilauswahl die Verknüpfungen ins Projekt.');
  if (input.selected !== undefined && selected.length) checkoutSize(root, 'HEAD', selected);
  store.db.transaction(() => {
    if (input.selected !== undefined) writeSetting(store, selectionKey(id), selected);
    writeSetting(store, extrasKey(id), { copies, links });
  }).immediate();
  return folderExtras(store, input.projectId);
}

/** What one card folder really received. */
export interface AppliedExtras { copies: { path: string; hash: string }[]; links: { path: string; target: string }[] }
const appliedKey = (cardId: string) => `card_extras:${cardId}`;
const hashOf = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
export function appliedExtras(store: StudioStore, cardId: string): AppliedExtras {
  const value = readSetting(store, appliedKey(cardId)) as AppliedExtras | null;
  return value && Array.isArray(value.copies) && Array.isArray(value.links) ? value : { copies: [], links: [] };
}

/** Git for Windows takes a linked folder for a normal one. Removing the card folder would also delete the files of the project. */
export const LINK_LOCK = 'Branchloom linked folders of the project here. Remove these links first, otherwise Git deletes the files in the project folder.';
/** With a lock, Git refuses unless it is lifted or forced twice. A lock that the person has set stays as it is. */
function lockForLinks(path: string): void {
  if (process.platform !== 'win32' || info(git(path, 'rev-parse', '--path-format=absolute', '--git-path', 'locked'))) return;
  git(path, 'worktree', 'lock', '--reason', LINK_LOCK, path);
}

/** Runs once for a new card folder, before its first use. Never writes over a file that is already there. */
export function applyFolderExtras(store: StudioStore, input: { cardId: string; sourceRoot: string; path: string }): void {
  const extras = savedExtras(store, repositoryOf(input.sourceRoot).id);
  if (!extras.copies.length && !extras.links.length) return;
  const applied: AppliedExtras = { copies: [], links: [] }, chosen = chosenExtras(input.sourceRoot, extras);
  const unfinished = 'Der Arbeitsordner ist noch nicht fertig. Prüfe die Auswahl in den Git-Vorgaben des Projekts und starte die Karte dann noch einmal.';
  const stop = (path: string, problem: ExtraProblem) => new Error(`${refusal(path, problem).message} ${unfinished}`);
  const lock = () => {
    try { lockForLinks(input.path); }
    catch {
      // Also a link from an earlier start that was interrupted must not stay without the lock.
      for (const { kind, path } of chosen) if (kind === 'link' && stands(input.path, { path, target: join(input.sourceRoot, path) })) unlinkSync(join(input.path, path));
      throw new Error(`Git konnte den neuen Arbeitsordner nicht gegen Löschen sperren. Ohne diese Sperre verknüpft Branchloom nichts. ${unfinished}`);
    }
  };
  for (const item of chosen) {
    if (item.problem === 'missing') continue;
    if (item.problem) throw stop(item.path, item.problem);
    if (throughLink(input.path, item.path)) throw stop(item.path, 'symlink');
    if (item.kind === 'link') {
      const place = join(input.path, item.path), target = join(input.sourceRoot, item.path);
      const present = info(place);
      if (present && !pointsTo(place, target)) continue;
      if (!applied.links.length) lock();
      mkdirSync(dirname(place), { recursive: true });
      if (!present) symlinkSync(target, place, 'junction');
      if (!ignoredBy(input.path, [item.path]).has(item.path)) { unlinkSync(place); throw stop(item.path, process.platform === 'win32' ? 'not-ignored' : 'folder-rule'); }
      applied.links.push({ path: item.path, target });
      continue;
    }
    const files = item.folder ? item.files.map(file => `${item.path}/${file}`) : [item.path];
    const allowed = ignoredBy(input.path, files);
    for (const file of files) {
      const place = join(input.path, file), present = info(place);
      if (!allowed.has(file)) { if (present) continue; throw stop(file, 'not-ignored'); }
      if (throughLink(input.path, file) || info(join(input.sourceRoot, file))?.isSymbolicLink()) throw stop(file, 'symlink');
      if (!present) {
        mkdirSync(dirname(place), { recursive: true });
        copyFileSync(join(input.sourceRoot, file), place, constants.COPYFILE_EXCL);
      }
      applied.copies.push({ path: file, hash: hashOf(place) });
    }
  }
  writeSetting(store, appliedKey(input.cardId), applied);
}

function pointsTo(place: string, target: string): boolean {
  try { return lstatSync(place).isSymbolicLink() && resolve(dirname(place), readlinkSync(place)) === resolve(target); } catch { return false; }
}

const stands = (root: string, link: { path: string; target: string }) => !throughLink(root, link.path) && pointsTo(join(root, link.path), link.target);

export interface StandingExtras { copies: Set<string>; links: string[] }
/** Only what the card folder still holds exactly as it was given. Everything else is work of the card. */
export function standingExtras(store: StudioStore, cardId: string, path: string): StandingExtras {
  const { copies, links } = appliedExtras(store, cardId);
  return {
    copies: new Set(copies.filter(item => {
      const place = join(path, item.path);
      try { return !throughLink(path, item.path) && lstatSync(place).isFile() && hashOf(place) === item.hash; } catch { return false; }
    }).map(item => item.path)),
    links: links.filter(item => stands(path, item)).map(item => item.path),
  };
}
/** The folders of the project that a card shares through a link, as its agent sees them from the folder it works in. Before the card has a folder, the ones it will get. */
export function sharedFolders(store: StudioStore, cardId: string, projectPath: string): string[] {
  const tree = store.cardWorktree(cardId), own = tree && info(tree.path) ? tree : null;
  let root: string, links: string[];
  if (own) [root, links] = [own.sourceRoot, standingExtras(store, cardId, own.path).links];
  else {
    let repository: ReturnType<typeof repositoryOf>;
    // Without a repository there is no card folder either. The start says so itself.
    try { repository = repositoryOf(projectPath); } catch (error) { return unlessSlow(error, []); }
    [root, links] = [repository.root, savedExtras(store, repository.id).links.filter(path => info(join(repository.root, path))?.isDirectory())];
  }
  const inside = links.length ? relative(realpathSync.native(root), realpathSync.native(projectPath)).replaceAll('\\', '/') : '';
  return links.map(path => posix.relative(inside, path));
}
/** Keeps Git from walking through a link into the folder everybody shares. */
export const withoutLinks = (links: string[]) => links.length ? ['--', '.', ...links.map(path => `:(top,exclude,literal)${path}`)] : [];
