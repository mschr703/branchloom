import { spawnSync } from 'node:child_process';
import { lstatSync, readlinkSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { gitPathOptions } from './git-long-paths';

export const LINK_STAYS = 'A linked folder in the worktree could not be taken away. Nothing was changed. Review it manually.';

interface Look {
  /** Links that belong there. */
  keep?: string[];
  /** Files that Git is about to write, even if it ignores them now. */
  coming?: string[];
  platform?: NodeJS.Platform;
}

/**
 * Links in a worktree and where they lead, as far as Git would walk through them. Git for Windows takes a linked folder for a normal one.
 * A merge or a reset would then write and delete files that belong to somebody else. Elsewhere Git keeps the link itself.
 */
export function linkedFolders(path: string, { keep = [], coming = [], platform = process.platform }: Look = {}): Map<string, string> {
  if (platform !== 'win32') return new Map();
  // The letter in front of each file keeps a space at the beginning of its name.
  const listed = spawnSync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', 'ls-files', '-t', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: path, encoding: 'utf8', windowsHide: true, timeout: 120_000, maxBuffer: 32 * 1024 * 1024 });
  if (listed.error || listed.status !== 0 || listed.stderr.trim() || listed.stdout.includes('\ufffd')) throw new Error(LINK_STAYS);
  return linksOnPaths(path, [...listed.stdout.split('\0').map(entry => entry.slice(2)), ...coming], keep);
}

/** Also check paths absent from the current index, without following a junction. */
export function linksOnPaths(path: string, files: string[], keep: string[] = []): Map<string, string> {
  const links = new Map<string, string>(), folders = new Set<string>(), kept = new Set(keep);
  for (const file of files) {
    if (file.includes('\ufffd')) throw new Error(LINK_STAYS);
    const parts = file.split('/');
    for (let depth = 1; depth < parts.length; depth++) {
      const folder = parts.slice(0, depth).join('/');
      if (folders.has(folder)) continue;
      if (links.has(folder) || kept.has(folder)) break;
      if (lstatSync(join(path, folder), { throwIfNoEntry: false })?.isSymbolicLink()) { links.set(folder, readlinkSync(join(path, folder))); break; }
      folders.add(folder);
    }
  }
  return links;
}

/**
 * Takes the links away, and nothing but the links. Files that Git had behind them are missing in the worktree until it writes them into
 * a real folder. If one link cannot go, all of them stay.
 */
export function dropLinks(path: string, look?: Look): string[] {
  const gone: string[] = [];
  let links = new Map<string, string>();
  try {
    links = linkedFolders(path, look);
    for (const link of links.keys()) { unlinkSync(join(path, link)); gone.push(link); }
  } catch (cause) {
    for (const link of gone) symlinkSync(links.get(link)!, join(path, link), 'junction');
    throw new Error(LINK_STAYS, { cause });
  }
  return gone;
}
