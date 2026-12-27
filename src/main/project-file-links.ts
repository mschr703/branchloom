import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { join, posix } from 'node:path';
import { git } from './git-defaults';
import { FILE_BYTE_LIMIT, readBlobs, readBlobsSync, safeSourcePath, testFile, treeFiles, type TreeFile } from './project-source-files';
import { git as inspectGit, names, oid } from './worktree-inspection';

interface Mention { target: string; line: number; config: boolean }
interface Facts { mentions: Mention[]; names: Map<string, number>; complete: boolean }
interface Link { to: string; line: number; reverse: boolean; config: boolean }
export interface FileLinks {
  folder: string;
  commit: string;
  files: Map<string, TreeFile>;
  facts: Map<string, Facts>;
  links: Map<string, Link[]>;
  incomplete: boolean;
}

// Facts, never raw texts or draft contents. Re-resolve both directions against the current tree on each change.
const snapshots = new Map<string, FileLinks>();
const CONFIG = /\.(?:json|toml|ya?ml)$/i;
const SCRIPT = /\.(?:client|server)\.(?:lua|luau)$/i;
const stem = (path: string) => path.replace(SCRIPT, '').replace(/\.[^./]+$/, '');
const basename = (path: string) => posix.basename(stem(path)).replace(/[._-](?:spec|test)$/, '').toLowerCase();
const codeName = /(?:\b(?:function|def|class|type|interface|enum|fn|struct)\s+(?:\w+[.:])?|\bexport\s+(?:const|let|var)\s+)([a-zA-Z_]\w{2,64})/g;
const literal = /(?:\bfrom\s*|\b(?:import|require)\s*\(?\s*|@import\s*)["']([^"'\r\n]{1,250})["']/g;
const luaRequire = /\brequire\s*\(\s*script((?:\.\w+){1,30})\s*\)/g;
const configPath = /["']([^"'\r\n]{1,250})["']/g;

function parse(path: string, text: string): Facts {
  const mentions: Mention[] = [], names = new Map<string, number>();
  const config = CONFIG.test(path);
  const lines = text.split(/\r\n?|\n/);
  let complete = true;
  for (let at = 0; at < lines.length; at++) {
    if (mentions.length >= 100 || names.size >= 100) { complete = false; break; }
    const line = at + 1, raw = lines[at]!;
    if (raw.length > 4_000) complete = false;
    const value = raw.slice(0, 4_000);
    if (/^\s*(?:\/\/|--|#)/.test(value)) continue;
    if (!config) for (const match of value.matchAll(codeName)) names.set(match[1]!.toLowerCase(), line);
    for (const match of value.matchAll(config ? configPath : literal)) {
      const target = match[1]!;
      if (!/^[\w.\/@-]+$/u.test(target) || target.startsWith('/')) continue;
      if (config && !target.includes('.') && !target.includes('/')) continue;
      mentions.push({ line, config, target });
    }
    if (/\.luau?$/i.test(path)) for (const match of value.matchAll(luaRequire)) {
      const parts = match[1]!.slice(1).split('.');
      if (parts.shift() === 'Parent') mentions.push({ line, config: false,
        target: './' + parts.map(part => part === 'Parent' ? '..' : part).join('/') });
    }
  }
  return { mentions, names, complete };
}

function resolveLinks(files: Map<string, TreeFile>, facts: Map<string, Facts>): Map<string, Link[]> {
  const aliases = new Map<string, string | null>();
  const alias = (key: string, path: string) => aliases.set(key, aliases.has(key) ? null : path);
  for (const path of files.keys()) {
    const key = stem(path);
    alias(key, path);
    if (/(?:^|\/)(?:index|init)$/.test(key)) alias(posix.dirname(key), path);
  }
  const lookup = (key: string) => files.has(key) ? key : aliases.get(key)
    ?? (/\.js$/.test(key) ? aliases.get(stem(key)) : null);
  const links = new Map<string, Link[]>();
  const add = (path: string, link: Link) => {
    const found = links.get(path) ?? [];
    found.push(link);
    links.set(path, found);
  };
  for (const [path, file] of facts) {
    for (const { line, target, config } of file.mentions) {
      const relative = posix.join(posix.dirname(path), target);
      const to = lookup(relative) ?? (target.startsWith('.') ? null : lookup(target));
      if (!to || to === path) continue;
      add(path, { to, line, reverse: false, config });
      add(to, { to: path, line, reverse: true, config });
    }
  }
  return links;
}

function prepareLinks(folder: string, at: string, preferred: readonly string[], listing: string) {
  // Reading the current tree again also validates that a reopened path still has the same project prefix.
  const key = JSON.stringify([folder, at, createHash('sha256').update(listing).digest('hex')]);
  const cached = snapshots.get(key);
  if (cached && (!cached.incomplete || preferred.every(path => !cached.files.has(path) || cached.facts.has(path)))) return cached;
  const tree = treeFiles(listing, '', true);
  const files = new Map(tree.map(file => [file.path, file]));
  const facts = new Map<string, Facts>();
  const selected: TreeFile[] = [];
  let bytes = 0;
  let incomplete = false;
  const chosen = new Set(preferred);
  const rank = (path: string) => chosen.has(path) ? 0 : CONFIG.test(path) ? 1 : testFile.test(path) ? 3 : 2;
  for (const file of tree.sort((a, b) => rank(a.path) - rank(b.path))) {
    if (file.size > FILE_BYTE_LIMIT || bytes + file.size > 4_000_000 || selected.length + facts.size >= 1_500) {
      incomplete = true;
      continue;
    }
    bytes += file.size;
    let known: Facts | undefined;
    for (const snapshot of snapshots.values()) {
      if (snapshot.folder === folder && snapshot.files.get(file.path)?.hash === file.hash) known = snapshot.facts.get(file.path);
      if (known) break;
    }
    if (known) facts.set(file.path, known);
    else selected.push(file);
  }
  function finish(texts: Map<string, string>): FileLinks {
    for (const file of selected) {
      const text = texts.get(file.hash);
      if (text !== undefined) facts.set(file.path, parse(file.path, text));
    }
    incomplete ||= facts.size < files.size || [...facts.values()].some(entry => !entry.complete);
    const snapshot = { folder, commit: at, files, facts, links: resolveLinks(files, facts), incomplete };
    if (snapshots.size >= 4) snapshots.delete(snapshots.keys().next().value!);
    snapshots.set(key, snapshot);
    return snapshot;
  }
  return { selected, finish };
}

/** Resolve from the approved folder, even when the working tree is sparse. Never follow links, filters or a remote. */
export function projectFileLinks(folder: string, at: string, preferred: readonly string[]): FileLinks {
  if (!oid.test(at)) throw Error('Invalid project revision.');
  const plan = prepareLinks(folder, at, preferred, git(folder, 'ls-tree', '-r', '-l', '-z', at, '--', '.'));
  return 'finish' in plan ? plan.finish(readBlobsSync(folder, plan.selected)) : plan;
}

/** The running-card monitor reads in the background and shares only immutable data with start previews. */
export async function inspectFileLinks(folder: string, at: string, preferred: string[], deadline: number): Promise<FileLinks> {
  if (!oid.test(at)) throw Error('Invalid project revision.');
  const listing = await inspectGit(folder, ['ls-tree', '-r', '-l', '-z', at, '--', '.'], deadline);
  const plan = prepareLinks(folder, at, preferred, listing);
  return 'finish' in plan ? plan.finish(await readBlobs(folder, plan.selected)) : plan;
}

/** Only text from an already tracked path in the run's own folder. Reject replacements and edits during the read. */
function draftText(root: string, path: string) {
  const file = join(root, path);
  if (!safeSourcePath(path) || realpathSync.native(file) !== file) throw Error();
  const before = lstatSync(file, { bigint: true });
  if (!before.isFile() || before.size > FILE_BYTE_LIMIT) throw Error();
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const bytes = Buffer.alloc(Number(before.size));
    if (readSync(fd, bytes) !== bytes.length) throw Error();
    const after = fstatSync(fd, { bigint: true });
    if (before.dev !== after.dev || before.ino !== after.ino || before.mtimeNs !== after.mtimeNs ||
        before.size !== after.size || !after.isFile() || realpathSync.native(file) !== file) throw Error();
    const text = bytes.toString('utf8');
    if (text.includes('\0') || text.includes('\ufffd')) throw Error();
    return text;
  } finally { closeSync(fd); }
}

/** Do not run external filters for a worktree comparison. */
export function draftChanges(cwd: string, at: string, paths: string[]): string[] {
  if (!oid.test(at) || names(git(cwd, 'config', '--list', '--name-only', '-z')).some(key => /^filter\.(?!lfs\.)|^core\.worktree$/.test(key))) throw Error();
  return names(git(cwd, '--literal-pathspecs', 'diff', '--relative', '--no-ext-diff', '--no-textconv',
    '--ignore-submodules=all', '--no-renames', '--name-only', '-z', at, '--', ...paths));
}

/** Ephemeral overlay. No draft bodies, symbols or paths enter the shared cache. */
export function withOwnDrafts(view: FileLinks, cwd: string) {
  const changed = draftChanges(cwd, view.commit, ['.']).filter(path => view.files.has(path));
  if (!changed.length) return { view, changed };
  const root = realpathSync.native(cwd);
  const files = new Map(view.files), facts = new Map(view.facts);
  let incomplete = view.incomplete;
  for (const [i, path] of changed.entries()) {
    facts.delete(path);
    try {
      if (i >= 32) throw Error();
      const current = parse(path, draftText(root, path));
      facts.set(path, current);
      incomplete ||= !current.complete;
    } catch { files.delete(path); incomplete = true; }
  }
  return { view: { ...view, files, facts, incomplete, links: resolveLinks(files, facts) }, changed };
}

export interface ReadingHint { path: string; reason: string; via?: string; line?: number; reverse?: boolean }

/** Ordered breadth first, so that tests and callers remain visible alongside dependencies. */
export function readingHints(view: FileLinks, references: readonly string[], task: string, limit = 10, withheld?: ReadonlySet<string>) {
  const words = new Set(task.toLowerCase().match(/[\p{L}\d_]{4,64}/gu)?.slice(0, 80));
  const explicit = new Set(references);
  const hints = new Map<string, ReadingHint>();
  const queue: string[] = [];
  let clipped = false;
  const put = (hint: ReadingHint) => {
    if (hints.has(hint.path)) return;
    // Do not reintroduce a failed handoff through inferred matches or their dependencies.
    // Explicit links and paths written in this task still belong to the person.
    if (withheld?.has(hint.path) && hint.reason !== 'linked' && hint.reason !== 'named') return;
    if (hints.size >= limit) { clipped = true; return; }
    queue.push(hint.path);
    hints.set(hint.path, hint);
  };
  for (const path of explicit) if (view.files.has(path)) put({ path, reason: 'linked' });
  const text = task.toLowerCase();
  const matches: ReadingHint[] = [];
  for (const [path, file] of view.files) {
    if (explicit.has(path)) continue;
    if (text.includes(path.toLowerCase())) put({ path, reason: 'named' });
    else if (words.has(basename(path)) || references.some(ref => ref.endsWith('/') && path.startsWith(ref)))
      matches.push({ path, reason: 'possible match' });
    else for (const [name, line] of view.facts.get(file.path)?.names ?? []) {
      if (words.has(name)) { matches.push({ path, reason: 'possible symbol', line }); break; }
    }
  }
  for (const match of matches.slice(0, 3)) put(match);
  const first = queue.length;
  for (let i = 0; i < queue.length; i++) {
    const path = queue[i]!;
    for (const link of view.links.get(path) ?? []) {
      const reason = testFile.test(link.to) ? 'test' : link.config ? 'configuration' : link.reverse ? 'caller' : 'dependency';
      put({ path: link.to, reason, via: path, line: link.line, reverse: link.reverse });
    }
    if (i < first) for (const other of view.files.keys()) {
      if (testFile.test(other) && basename(path) === basename(other)) put({ path: other, reason: 'possible test' });
    }
  }
  return { hints: [...hints.values()], clipped: clipped || matches.length > 3 };
}
