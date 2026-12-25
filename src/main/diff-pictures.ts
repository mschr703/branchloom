import { spawnSync } from 'node:child_process';
import { isPicture, type DiffPicture, type DiffPreview, type ExpandCardDiff, type PictureFile } from '../shared/diff-review';
import { checkAsked, storedFiles, type DiffGit } from './diff-review';

const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
const MAX_BYTES = 50 * 1024 * 1024;
/** Unpacked, a picture takes four bytes for each of them. A small file can claim any size. */
const MAX_PIXELS = 8_192 * 8_192;

/** Kind and size by the first bytes, because a name can say anything. Null for everything the app does not show. */
export function pictureHead(bytes: Buffer): { type: string; width: number; height: number } | null {
  if (bytes.length < 30) return null;
  const starts = (text: string, at = 0) => bytes.toString('latin1', at, at + text.length) === text;
  if (starts('\x89PNG\r\n\x1a\n') && starts('IHDR', 12)) return { type: 'image/png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  if (starts('GIF87a') || starts('GIF89a')) return { type: 'image/gif', width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  if (starts('BM')) return { type: 'image/bmp', width: Math.abs(bytes.readInt32LE(18)), height: Math.abs(bytes.readInt32LE(22)) };
  if (starts('RIFF') && starts('WEBP', 8)) {
    const type = 'image/webp';
    if (starts('VP8X', 12)) return { type, width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
    if (starts('VP8 ', 12)) return { type, width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    if (starts('VP8L', 12)) return { type, width: (bytes.readUInt32LE(21) & 0x3fff) + 1, height: (bytes.readUInt32LE(21) >>> 14 & 0x3fff) + 1 };
  }
  if (bytes.readUInt16BE(0) !== 0xffd8) return null;
  // Every part of a JPEG names its length, and the one with the size comes before the picture itself.
  for (let at = 2; at + 9 <= bytes.length && bytes[at] === 0xff;) {
    const part = bytes[at + 1]!;
    if (part === 0xff) { at += 1; continue; }
    if (part >= 0xc0 && part <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(part)) return { type: 'image/jpeg', width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
    if (part === 0xda) return null;
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

/** Hands a stored file over byte by byte. Nothing in the folder is touched, so no filter and no hook runs. */
export const storedBytes = (cwd: string, settings: NodeJS.ProcessEnv = {}) => (id: string, size: number): Buffer => {
  const plain = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const result = spawnSync('git', ['-c', 'core.fsmonitor=false', 'cat-file', 'blob', id], { cwd, timeout: 30_000, maxBuffer: size + 4_096, windowsHide: true,
    env: { ...plain, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1', ...settings } });
  if (result.error || result.status !== 0 || result.stdout.length !== size) throw new Error('Git-Diff konnte nicht gelesen werden: Bild');
  return result.stdout;
};

/** The pictures among the asked files, before and after. Whatever is no picture or too large is left out, its size still says something. */
export function diffPictures(git: DiffGit, read: (id: string, size: number) => Buffer, [from, to]: string[], preview: DiffPreview,
  input: Pick<ExpandCardDiff, 'fingerprint' | 'paths'>): DiffPicture[] {
  checkAsked(preview, input);
  const paths = [...new Set(input.paths)].filter(isPicture), before = storedFiles(git, from!, paths), after = storedFiles(git, to!, paths);
  let room = MAX_BYTES;
  const picture = (file: { id: string; size: number } | undefined): PictureFile | null => {
    if (!file || file.size > Math.min(room, MAX_PICTURE_BYTES)) return null;
    const bytes = read(file.id, file.size), head = pictureHead(bytes), pixels = head ? head.width * head.height : 0;
    if (!head || pixels < 1 || pixels > MAX_PIXELS) return null;
    room -= file.size;
    return { type: head.type, bytes: new Uint8Array(bytes) };
  };
  return paths.map(path => ({ path, before: picture(before.get(path)), after: picture(after.get(path)) })).filter(item => item.before || item.after);
}
