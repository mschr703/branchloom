import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { COMMIT, jointFiles, jointPath } from './team-joint-files';
import { readTeamResultFile } from './team-result-file';

export const MAX_WEB_FILES = 250;
export const MAX_WEB_BYTES = 20 * 1024 * 1024;
const MAX_BEFORE_BYTES = 2 * 1024 * 1024;
const CACHE = '.git/branchloom-before';
const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.htm', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'], ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'], ['.webp', 'image/webp'], ['.woff', 'font/woff'], ['.woff2', 'font/woff2'],
]);

export function webType(path: string) {
  const mime = MIME.get(extname(path).toLowerCase());
  return mime && !/[#%?]/.test(path) && jointPath(path) ? mime : undefined;
}

/** Reuse the contribution safety rules for historical and unchanged text as well. */
export function safeJointText(path: string, bytes: Buffer) {
  if (bytes.length > 256 * 1024) return false;
  try { jointFiles([{ path, data: bytes.toString('base64') }]); return true; }
  catch { return false; }
}

export function isGitBlob(oid: string, bytes: Buffer) {
  return COMMIT.test(oid) && createHash(oid.length === 64 ? 'sha256' : 'sha1')
    .update('blob ' + bytes.length + '\0').update(bytes).digest('hex') === oid;
}

/** Local receipt metadata only. Null denotes a path absent from the base tree. */
export interface JointBaseIndex {
  before: [string, string | null][];
  unchanged: [string, string][];
  limited: boolean;
}

/**
 * Capture only changed, safe text blobs while the fresh private Git directory is still trusted.
 * The owner can later change .git/config. Never run Git in a reopened review folder.
 */
export async function recordJointBase(root: string, entries: Map<string, { oid: string; size: number }>,
  paths: string[], readBatch: (oids: string[]) => Promise<Buffer>): Promise<JointBaseIndex> {
  const index: JointBaseIndex = {
    before: paths.map(path => [path, entries.get(path)?.oid ?? null]), unchanged: [], limited: false,
  };
  const changed = new Set(paths);
  for (const [path, { oid }] of entries) {
    if (changed.has(path) || !webType(path)) continue;
    if (index.unchanged.length >= MAX_WEB_FILES) { index.limited = true; break; }
    index.unchanged.push([path, oid]);
  }
  const selected = new Map<string, { path: string; size: number }>();
  let total = 0;
  for (const path of paths) {
    const old = entries.get(path);
    if (!old || selected.has(old.oid) || !jointPath(path) || old.size > 256 * 1024 ||
      total + old.size > MAX_BEFORE_BYTES) continue;
    total += old.size;
    selected.set(old.oid, { path, size: old.size });
  }
  if (!selected.size) return index;
  try {
    const batch = await readBatch([...selected.keys()]);
    await mkdir(join(root, CACHE), { mode: 0o700 });
    let offset = 0;
    for (const [oid, { path, size }] of selected) {
      const header = Buffer.from(oid + ' blob ' + size + '\n');
      if (!batch.subarray(offset, offset + header.length).equals(header)) break;
      offset += header.length;
      const bytes = batch.subarray(offset, offset + size);
      offset += size;
      if (batch[offset++] !== 10 || !isGitBlob(oid, bytes)) break;
      if (safeJointText(path, bytes)) await writeFile(join(root, CACHE, oid), bytes, { flag: 'wx', mode: 0o600 });
    }
  } catch { /* Missing comparisons are reported per file. The assembled checkout stays usable. */ }
  return index;
}

export function jointBefore(root: string, path: string, oid: string): Buffer | undefined {
  if (!COMMIT.test(oid)) return;
  try {
    const bytes = readTeamResultFile(root, CACHE + '/' + oid);
    if (Buffer.isBuffer(bytes) && isGitBlob(oid, bytes) && safeJointText(path, bytes)) return bytes;
  } catch { /* Missing, changed or linked preimages are unavailable. */ }
}
