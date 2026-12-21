import type { RepoCheck } from '../shared/project-repositories';
import { containsKnownCredential } from './team-member-content-scan';

export type PublicPushPreview = RepoCheck;

type ReadGit = (args: string[], input?: string) => Promise<Buffer>;
const sha = /^[a-f0-9]{40}$/;
const protectedPath = /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.pypirc|\.git(?:-credentials|modules)?|\.codex|\.claude|\.ssh|id_(?:rsa|ed25519|ecdsa)|.*\.(?:pem|key|p12|pfx|jks|keystore|sqlite|bundle|secret)|credentials(?:\..*)?|secrets?(?:\..*)?)(?:\/|$)/i;
const unsafePath = /[\p{Cc}\p{Bidi_Control}\\:\ufffd]|(?:^|\/)\.{1,2}(?:\/|$)|^\/|\/\/|\/$/u;
const sensitive = (value: string) => containsKnownCredential(value) ||
  /\bgithub_pat_[a-z0-9_]{20,}|https?:\/\/[^/\s@]+@|-----BEGIN ENCRYPTED PRIVATE KEY-----/i.test(value) ||
  /(?:[a-z]:[\\/]Users[\\/]|\/Users\/|\/home\/)[^\\/\s]+[\\/]/i.test(value);
const decode = (bytes: Buffer) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);

function ensure(ok: unknown): asserts ok {
  if (!ok) throw Error('Incomplete Git inspection');
}

// Only literal names, * and ? in a segment, and ** across directories. Never evaluate
// user-supplied regular expressions. Match dotfiles and directory descendants too.
function segmentMatches(pattern: string, value: string) {
  let i = 0, j = 0, star = -1, resume = 0;
  while (j < value.length) {
    if (pattern[i] === '*') { star = i++; resume = j; }
    else if (pattern[i] === '?' || pattern[i] === value[j]) { i++; j++; }
    else if (star >= 0) { i = star + 1; j = ++resume; }
    else return false;
  }
  while (pattern[i] === '*') i++;
  return i === pattern.length;
}

function restricted(pattern: string[], parts: string[]) {
  // A single name, e.g. "*.md", applies at every depth.
  if (pattern.length === 1) return parts.some(part => segmentMatches(pattern[0]!, part));
  let reachable = new Set([0]);
  for (const token of pattern) {
    if (!reachable.size) return false;
    const next = new Set<number>();
    if (token === '**') {
      for (let i = Math.min(...reachable); i <= parts.length; i++) next.add(i);
    } else {
      for (const i of reachable) if (parts[i] && segmentMatches(token, parts[i]!)) next.add(i + 1);
    }
    reachable = next;
  }
  return reachable.size > 0;
}

function privatePatterns(input: readonly string[]) {
  ensure(Array.isArray(input) && input.length <= 20);
  return input.map(value => {
    ensure(typeof value === 'string' && value.length <= 160 && value === value.trim() && !value.includes('//'));
    const pattern = value.normalize('NFC').replace(/\/$/, '').toLowerCase();
    ensure(pattern && !unsafePath.test(pattern) && !/[[\]{}!]/.test(pattern));
    return pattern.split('/');
  });
}

// Read immutable object bytes, including commit headers and messages. Git's --batch
// headers carry byte counts, so neither embedded newlines nor filenames can split objects.
async function inspectObjects(git: ReadGit, ids: string[], type: 'commit' | 'blob') {
  if (!ids.length) return 'ok';
  const raw = await git(['cat-file', '--batch'], ids.join('\n') + '\n');
  let offset = 0;
  for (const id of ids) {
    const end = raw.indexOf(10, offset);
    ensure(end >= offset);
    const [oid, kind, size, ...extra] = raw.toString('ascii', offset, end).split(' ');
    ensure(oid === id && kind === type && size && /^\d+$/.test(size) && !extra.length);
    const next = end + 1 + Number(size);
    ensure(next > end && raw[next] === 10);
    const bytes = raw.subarray(end + 1, next);
    if (bytes.includes(0)) return 'unsafe';
    const value = decode(bytes);
    if (sensitive(value)) return 'sensitive';
    if (value.startsWith('version https://git-lfs.github.com/spec/v1')) return 'unsafe';
    offset = next + 1;
  }
  ensure(offset === raw.length);
  return 'ok';
}

/** The merge parents and intermediate commits all matter, even after a later deletion or revert.
 * A clear result only screens known patterns for this exact pair of commits. Never return file
 * contents, command output or a path that failed the policy checks. */
/** Apply the same deny list before a public-target worktree can report success. */
export function publicResultPathsAllowed(paths: readonly string[], privatePaths: readonly string[]) {
  const policies = privatePatterns(privatePaths);
  return paths.every(path => {
    const parts = path.normalize('NFC').toLowerCase().split('/');
    return path.length <= 512 && !unsafePath.test(path) && !sensitive(path) && !protectedPath.test(path)
      && !policies.some(pattern => restricted(pattern, parts));
  });
}

export async function inspectOutgoing(base: string, commit: string, privatePaths: readonly string[], git: ReadGit): Promise<PublicPushPreview> {
  const policies = privatePatterns(privatePaths);
  ensure(sha.test(base) && sha.test(commit));
  if (base === commit) return { allowed: false, reason: 'unchanged', base, commit, commits: 0, files: [] };
  await git(['merge-base', '--is-ancestor', base, commit]);
  const history = decode(await git(['rev-list', '--max-count=101', base + '..' + commit, '--'])).trim().split('\n');
  ensure(history.length <= 100 && history.includes(commit) && history.every(id => sha.test(id)));
  const blocked = (reason: 'private' | 'sensitive' | 'unsafe'): PublicPushPreview =>
    ({ allowed: false, reason, base, commit, commits: history.length, files: [] });
  const metadata = await inspectObjects(git, history, 'commit');
  if (metadata !== 'ok') return blocked(metadata);
  const bytes = await git(['diff-tree', '--stdin', '-r', '-m', '--root', '--raw', '--no-abbrev', '--no-renames',
    '--no-ext-diff', '--no-textconv', '--no-commit-id', '-z'], history.join('\n') + '\n');
  const records = decode(bytes).split('\0');
  ensure(records.pop() === '' && records.length % 2 === 0 && records.length <= 4096);
  const paths = new Set<string>(), blobs = new Set<string>();
  for (let i = 0; i < records.length; i += 2) {
    const match = /^:(\d{6}) (\d{6}) [a-f0-9]{40} ([a-f0-9]{40}) ([ADMT])$/.exec(records[i]!);
    const path = records[i + 1];
    ensure(match && path);
    if (path.length > 512 || unsafePath.test(path)) return blocked('unsafe');
    if (sensitive(path) || protectedPath.test(path)) return blocked('sensitive');
    const parts = path.normalize('NFC').toLowerCase().split('/');
    if (policies.some(pattern => restricted(pattern, parts))) return blocked('private');
    paths.add(path);
    if (match[4] !== 'D') {
      if (match[2] !== '100644' && match[2] !== '100755') return blocked('unsafe');
      blobs.add(match[3]!);
    }
  }
  ensure(blobs.size <= 512 && paths.size <= 512);
  const content = await inspectObjects(git, [...blobs], 'blob');
  if (content !== 'ok') return blocked(content);
  return { allowed: true, reason: 'ready', base, commit, commits: history.length, files: [...paths].sort() };
}
