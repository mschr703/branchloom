import { createHash, randomUUID } from 'node:crypto';
import { constants, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { copyFile, statfs } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, parse, resolve, sep } from 'node:path';

const invalid = () => new Error('Wähle eine lokale, gespeicherte Roblox-Datei ohne Verknüpfungen.');
const receipt = '.branchloom-ready';
const pattern = /^Branchloom-[\p{L}\p{N}_-]{1,32}-([a-f0-9]{32})\.rbxlx?$/u;

/** Project IDs are data only. No part of an ID is used to form a path. */
function binding(projectId: string, target: string, shared: boolean) {
  if (typeof projectId !== 'string' || !projectId.trim()) throw invalid();
  // Keep old team receipts valid. Sharing a project must not grant access to personal copies.
  return createHash('sha256').update(JSON.stringify(shared ? [projectId, target] : [projectId, target, 'personal'])).digest('hex');
}

function absolute(path: string) {
  if (!isAbsolute(path) || path.includes('\0')) throw invalid();
  if (process.platform === 'win32') {
    path = path.replaceAll('/', '\\');
    if (!/^[a-z]:\\/i.test(path) || path.slice(2).includes(':')) throw invalid();
  }
  // Do not collapse ".." across a junction or accept a drive-relative spelling.
  if (resolve(path) !== path) throw invalid();
  return path;
}

/** Check the whole route before creating a missing directory below it. A junction counts as a link. */
function directory(path: string, create = false) {
  let at = parse(path).root;
  for (const part of path.slice(at.length).split(sep)) {
    at = join(at, part);
    if (create && !lstatSync(at, { throwIfNoEntry: false })) mkdirSync(at, { mode: 0o700 });
    const info = lstatSync(at);
    if (!info.isDirectory() || info.isSymbolicLink()) throw invalid();
  }
}

function regular(path: string) {
  const info = lstatSync(path, { bigint: true });
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1n || !info.size) throw invalid();
  return info;
}

/** Make a new development file from the native file chooser. Only the completed copy gets a receipt.
 * Studio may later replace its file on save, so ownership cannot depend on the initial inode or contents. */
export async function createStudioDevelopmentFile(root: string, projectId: string, source: string,
  { shared, current }: { shared: boolean; current?: () => boolean } = { shared: true }): Promise<string> {
  const check = () => { if (current && !current()) throw invalid(); };
  check();
  root = absolute(root);
  source = absolute(source);
  const extension = extname(source);
  if (!/^\.rbxlx?$/i.test(extension)) throw invalid();
  const title = basename(source, extension).normalize('NFC').replace(/[^\p{L}\p{N}_-]+/gu, '-');
  const stem = [...title].slice(0, 32).join('').replace(/^-+|-+$/g, '') || 'Game';
  const id = randomUUID().replaceAll('-', '');
  const name = 'Branchloom-' + stem + '-' + id + extension.toLowerCase();
  const folder = join(root, id), target = join(folder, name), proof = binding(projectId, target, shared);
  directory(dirname(source));
  const before = regular(source);
  directory(root, true);
  const disk = await statfs(root, { bigint: true });
  if (disk.bavail * disk.bsize < before.size) throw new Error('Für die Entwicklungskopie ist zu wenig Speicher frei.');
  check();
  directory(root);
  mkdirSync(folder, { mode: 0o700 });
  await copyFile(source, target, constants.COPYFILE_EXCL);
  directory(dirname(source));
  directory(folder);
  const after = regular(source), copy = regular(target);
  if (before.dev !== after.dev || before.ino !== after.ino || before.ctimeNs !== after.ctimeNs ||
    before.mtimeNs !== after.mtimeNs || before.size !== after.size || copy.size !== before.size ||
    copy.dev === before.dev && copy.ino === before.ino) throw invalid();
  // No asynchronous gap between checking the project and granting the receipt.
  check();
  writeFileSync(join(folder, receipt), proof, { flag: 'wx', mode: 0o600 });
  if (studioDevelopmentFile(root, projectId, target, shared) !== target) throw invalid();
  return target;
}

/** A basename from the Studio inventory can only identify a candidate. If Studio supplies a full
 * path, require that exact location as well. Never search the disk or follow a path supplied by Studio. */
export function studioDevelopmentFile(root: string, projectId: string, identity: string, shared = true): string | null {
  try {
    const name = basename(identity), id = pattern.exec(name)?.[1];
    if (!id) return null;
    const folder = join(absolute(root), id), target = join(folder, name);
    if (identity !== name && absolute(identity) !== target) return null;
    directory(folder);
    regular(target);
    const marker = join(folder, receipt);
    if (regular(marker).size !== 64n || readFileSync(marker, 'utf8') !== binding(projectId, target, shared)) return null;
    return target;
  } catch { return null; }
}
