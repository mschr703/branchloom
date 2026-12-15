import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, type BigIntStats } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

const MAX_BYTES = 256 * 1024;

function sameFile(before: BigIntStats, after: BigIntStats): boolean {
  return after.isFile() && after.nlink === 1n && before.dev === after.dev && before.ino === after.ino
    && before.size === after.size && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs;
}

/** Open exactly the configured file. Check directory links, hard links and the opened identity before reading. */
export function readTeamResultFile(worktreePath: string, file: string): Buffer | 'unsafe' | 'invalid' {
  if (!file || /[\\:\x00-\x1f]/.test(file) || file.split('/').some(part => !part || part === '.' || part === '..')) return 'unsafe';
  if (!isAbsolute(worktreePath) || !lstatSync(worktreePath).isDirectory()) return 'unsafe';
  const root = realpathSync.native(worktreePath);
  const parts = file.split('/');
  let directory = root;
  for (const part of parts.slice(0, -1)) {
    directory = join(directory, part);
    if (!lstatSync(directory).isDirectory()) return 'unsafe';
  }
  const path = join(root, file);
  const inside = () => relative(root, realpathSync.native(path)) === parts.join(sep);
  const info = lstatSync(path, { bigint: true });
  if (!info.isFile() || info.nlink !== 1n || !inside()) return 'unsafe';
  if (info.size > BigInt(MAX_BYTES)) return 'invalid';
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!sameFile(info, fstatSync(fd, { bigint: true })) || !inside()) return 'unsafe';
    const bytes = Buffer.alloc(Number(info.size) + 1);
    const used = readSync(fd, bytes, 0, bytes.length, 0);
    if (used !== Number(info.size) || !sameFile(info, fstatSync(fd, { bigint: true }))
      || !sameFile(info, lstatSync(path, { bigint: true })) || !inside()) return 'unsafe';
    return bytes.subarray(0, used);
  } finally { closeSync(fd); }
}
