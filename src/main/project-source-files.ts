import { execFile, execFileSync } from 'node:child_process';
import { containsKnownCredential, sensitivePath } from './team-member-content-scan';
import { gitEnvironment, gitOptions, oid } from './worktree-inspection';

export interface TreeFile { path: string; hash: string; size: number }
export const FILE_BYTE_LIMIT = 64_000;
const SOURCE_EXTENSIONS = /\.(?:c|cc|cpp|cs|css|go|html|java|js|jsx|json|lua|luau|md|mjs|py|rs|scss|sql|svelte|toml|ts|tsx|vue|yaml|yml)$/i;
const EXCLUDED = /(^|\/)(?:\.git|\.next|\.venv|__snapshots__|build|coverage|dist|fixtures?|node_modules|out|vendor)(\/|$)|(?:^|\/)(?:\.env(?:\.|$)|package-lock\.json$|pnpm-lock\.yaml$|yarn\.lock$)/i;
export const testFile = /(?:^|\/)(?:__tests__|tests?)\/|[._-](?:spec|test)\.[^.]+$/i;

export function safeSourcePath(path: string): boolean {
  return path.length <= 550 && !/[:\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\ufffd]/.test(path)
    && !path.split('/').some(part => !part || part === '.' || part === '..') && !EXCLUDED.test(path)
    && !sensitivePath(path) && !containsKnownCredential(path);
}

/** Only regular files. Git stores a symbolic link as a blob containing the target name. */
export function treeFiles(output: string, prefix: string, tests = false): TreeFile[] {
  const files: TreeFile[] = [];
  for (const record of output.split('\0')) {
    const match = record.match(/^100(?:644|755) blob ([a-f0-9]{40,64})\s+(\d+)\t(.+)$/s);
    if (!match || !oid.test(match[1]!)) continue;
    const path = match[3]!;
    if (!path.startsWith(prefix) || !SOURCE_EXTENSIONS.test(path) || !safeSourcePath(path)
      || (!tests && /(^|\/)tests?(\/|$)/i.test(path))) continue;
    files.push({ hash: match[1]!, size: Number(match[2]), path });
  }
  return files;
}

/** Git counts bytes. Validate every boundary and object identity before associating text with a path. */
function decode(output: Buffer, files: readonly TreeFile[]): Map<string, string> {
  const result = new Map<string, string>();
  let at = 0;
  for (const file of files) {
    const end = output.indexOf(10, at);
    const header = output.toString('ascii', at, end);
    if (header === file.hash + ' missing') { at = end + 1; continue; }
    if (end < 0 || header !== [file.hash, 'blob', file.size].join(' ') || output[end + 1 + file.size] !== 10)
      throw new Error('Unreadable Git source batch.');
    const text = output.toString('utf8', end + 1, end + 1 + file.size);
    if (!text.includes('\0') && !text.includes('\ufffd')) result.set(file.hash, text);
    at = end + 2 + file.size;
  }
  if (at !== output.length) throw new Error('Unexpected Git source batch.');
  return result;
}

const args = [...gitOptions, 'cat-file', '--batch'];
function options(cwd: string, files: readonly TreeFile[]) {
  return { cwd, env: gitEnvironment(), windowsHide: true, timeout: 4_000,
    maxBuffer: files.reduce((total, file) => total + file.size + 100, 8_000) };
}

export async function readBlobs(cwd: string, files: readonly TreeFile[]): Promise<Map<string, string>> {
  if (!files.length) return new Map();
  const output = await new Promise<Buffer>((resolve, reject) => {
    const proc = execFile('git', args, { ...options(cwd, files), encoding: 'buffer' },
      (error, stdout) => error ? reject(error) : resolve(stdout));
    proc.stdin?.on('error', reject);
    proc.stdin?.end(files.map(file => file.hash + '\n').join(''));
  });
  return decode(output, files);
}

/** For the synchronous start preview. Callers bound both the number of files and their total size. */
export function readBlobsSync(cwd: string, files: readonly TreeFile[]): Map<string, string> {
  if (!files.length) return new Map();
  return decode(execFileSync('git', args, { ...options(cwd, files), stdio: 'pipe',
    input: files.map(file => file.hash + '\n').join('') }), files);
}
