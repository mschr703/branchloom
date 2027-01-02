import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { draftModelCandidate, standaloneModel, type ResultModel } from '../shared/result-models';
import { MAX_JSON_BYTES, MAX_MODEL_BYTES, packProjectGlb } from './result-model-glb';
import { parseModelFrames } from './result-model-frames';

const PREVIEW = 'BranchloomPreview';
const MAX_TOTAL = 48 * 1024 * 1024;
const MAX_MODELS = 12;
const MAX_ENTRIES = 512;
const MAX_DEPTH = 4;

function validName(name: string) {
  return name.length > 0 && name.length <= 200 && !/^[. ]|[. ]$|[\\/:*?"<>|\x00-\x1f]/.test(name)
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) && !/\.asar$/i.test(name);
}

// The project root is trusted. Every component below it, including BranchloomPreview,
// may have changed since discovery or may be a symlink / Windows junction.
async function checkedPath(root: string, names: string[], directory: boolean) {
  let path = root;
  if (names.length > MAX_DEPTH + 3 || !names.every(validName)) throw new Error('Invalid preview path');
  for (const name of names) {
    path = join(path, name);
    if ((await lstat(path)).isSymbolicLink()) throw new Error('Linked preview path');
  }
  const stat = await lstat(path, { bigint: true });
  if ((directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1n)
    || relative(path, await realpath(path)) !== '') throw new Error('Unsafe preview path');
  return { path, stat };
}

async function readFile(root: string, names: string[], maxBytes: number) {
  const { path, stat } = await checkedPath(root, names, false);
  if (!stat.size || stat.size > maxBytes) throw new Error('Invalid file size');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await file.stat({ bigint: true });
    if (!opened.isFile() || opened.nlink !== 1n || opened.dev !== stat.dev || opened.ino !== stat.ino
      || opened.size !== stat.size) throw new Error('Preview file replaced');
    const data = Buffer.alloc(Number(opened.size));
    for (let offset = 0; offset < data.length;) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
      if (!bytesRead) throw new Error('Truncated preview file');
      offset += bytesRead;
    }
    const after = (await checkedPath(root, names, false)).stat;
    if (after.ino !== opened.ino || after.dev !== opened.dev || after.size !== opened.size
      || after.ctimeNs !== opened.ctimeNs) throw new Error('Preview file changed');
    return data;
  } finally { await file.close(); }
}

/** Read just the selected file. Even a glTF resource beside it needs a separate
 * authorization, so this path only accepts self-contained glTF/GLB data. */
export async function readDraftModel(root: string, file: string): Promise<ResultModel[]> {
  if (!isAbsolute(root) || !draftModelCandidate(file)) throw Error('Unsupported draft model');
  // A verified checkout can be below a short Windows temp path. Resolve only
  // that directory and require the very same folder, never a redirected root.
  const original = await lstat(root, { bigint: true });
  if (!original.isDirectory() || original.isSymbolicLink()) throw Error('Invalid draft folder');
  root = await realpath(root);
  const resolved = await lstat(root, { bigint: true });
  if (!resolved.isDirectory() || resolved.dev !== original.dev || resolved.ino !== original.ino)
    throw Error('Draft folder changed');
  const names = file.split('/');
  if (standaloneModel(file)) {
    const binary = /\.glb$/i.test(file);
    const input = await readFile(root, names, binary ? MAX_MODEL_BYTES : MAX_JSON_BYTES);
    const bytes = await packProjectGlb(input, binary, async () => { throw Error('Separate resource'); });
    return [{ id: 'project:' + file, name: file, source: 'project', draftFile: file, skipped: 0,
      revision: createHash('sha256').update(bytes).digest('hex'), data: { kind: 'glb', bytes } }];
  }
  const bytes = await readFile(root, names, 256 * 1024);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return parseModelFrames(file, text).map(model => ({ ...model, draftFile: file }));
}

/** Read a bounded local snapshot. All names originate from this dedicated folder. */
export async function readProjectModels(root: string): Promise<{ models: ResultModel[]; rejected: number }> {
  const result = { models: [] as ResultModel[], rejected: 0 };
  if (!isAbsolute(root)) return result;
  const files: string[] = [];
  const directories = [[PREVIEW]];
  let entries = 0;
  try { root = await realpath(root); } catch { return result; }
  for (const names of directories) {
    try {
      const { path } = await checkedPath(root, names, true);
      const dir = await opendir(path);
      for await (const entry of dir) {
        if (++entries > MAX_ENTRIES) break;
        if (entry.name.startsWith('.')) continue;
        if (entry.isSymbolicLink() || !validName(entry.name)) {
          result.rejected++;
        } else if (entry.isDirectory()) {
          if (names.length <= MAX_DEPTH) directories.push([...names, entry.name]);
          else result.rejected++;
        } else if (/\.(glb|gltf)$/i.test(entry.name)) {
          files.push([...names.slice(1), entry.name].join('/'));
        }
      }
      if (entries > MAX_ENTRIES) { result.rejected++; break; }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') result.rejected++;
    }
  }

  let readBudget = MAX_TOTAL;
  let reads = 0;
  let outputBudget = MAX_TOTAL;
  for (const name of files.sort()) {
    if (result.models.length >= MAX_MODELS || readBudget <= 0) { result.rejected++; continue; }
    const names = [PREVIEW, ...name.split('/')];
    const binary = /\.glb$/i.test(name);
    let remaining = Math.min(MAX_MODEL_BYTES, readBudget);
    async function read(parts: string[], limit: number) {
      if (++reads > MAX_ENTRIES) throw new Error('Too many preview resources');
      const bytes = await readFile(root, parts, Math.min(remaining, limit));
      remaining -= bytes.length;
      readBudget -= bytes.length;
      return bytes;
    }
    try {
      const source = await read(names, binary ? MAX_MODEL_BYTES : MAX_JSON_BYTES);
      const bytes = await packProjectGlb(source, binary, (path, limit) =>
        read([...names.slice(0, -1), ...path.split('/')], limit));
      if (bytes.length > outputBudget) throw new Error('Model snapshot too large');
      outputBudget -= bytes.length;
      result.models.push({
        id: 'project:' + name, name: name.replace(/\.(glb|gltf)$/i, ''), source: 'project', skipped: 0,
        revision: createHash('sha256').update(bytes).digest('hex'), data: { kind: 'glb', bytes },
      });
    } catch { result.rejected++; }
  }
  return result;
}
