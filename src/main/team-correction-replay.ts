import { execFile } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { DiffTooLarge, type DiffGit } from './diff-review';
import { gitPathOptions } from './git-long-paths';
import { removeFolderLater } from './remove-folder';
import { COMMIT, disjointPaths, JOINT_LIMIT, JOINT_MAX_FILES, jointHash, portableTreePath } from './team-joint-files';
import { isGitBlob, safeJointText } from './team-joint-project-base';
import { memberGitEnvironment } from './team-member-content-scan';

type Entry = { mode: '100644' | '100755'; oid: string };
type ReplayFile = { path: string; mode: Entry['mode']; before: string | null; after: string; combined: boolean };
export type CorrectionReplay =
  | { status: 'ready'; files: ReplayFile[]; token: string }
  | { status: 'conflict'; paths: string[] }
  /** Too large, no plain text or not to be read here. Without a path it is too much in all. */
  | { status: 'unsupported'; paths: string[] }
  | { status: 'unchanged' };

const changed = 'The correction files cannot be compared. Review the current team version and the earlier result again.';
const run = promisify(execFile);

/** Read the complete namespace. A path missing at its exact spelling may be a case alias or a directory on Windows. */
function entries(read: DiffGit, id: string) {
  const rows = read(['ls-tree', '-r', '-z', id, '--'], 8 * 1024 * 1024).split('\0');
  if (rows.pop() !== '' || rows.length > 20_000) throw Error(changed);
  const files = new Map<string, Entry>();
  for (const row of rows) {
    const match = /^(100644|100755) blob ([a-f0-9]+)\t(.+)$/u.exec(row);
    if (!match || match[2]!.length !== id.length || !portableTreePath(match[3]!)) throw Error(changed);
    files.set(match[3]!, { mode: match[1] as Entry['mode'], oid: match[2]! });
  }
  if (rows.length !== files.size || !disjointPaths([...files.keys()])) throw Error(changed);
  return files;
}

/** Undefined where this comparison does not take the contents. A file that is missing here still fails. */
function text(read: DiffGit, path: string, entry: Entry): string | undefined {
  let value: string;
  try { value = read(['cat-file', 'blob', entry.oid], 256 * 1024); }
  catch (error) { if (error instanceof DiffTooLarge) return undefined; throw error; }
  const bytes = Buffer.from(value, 'utf8');
  // DiffGit decodes UTF-8. Never merge a decoded replacement character in place of a binary byte.
  return isGitBlob(entry.oid, bytes) && safeJointText(path, bytes) ? value : undefined;
}

/** The two repositories may be shallow and unrelated. Supply the actual three blobs, with no merge drivers or checkout. */
async function combine(base: string, current: string, earlier: string): Promise<string | null> {
  const cwd = await mkdtemp(join(tmpdir(), 'branchloom-replay-'));
  try {
    for (const [name, data] of Object.entries({ base, current, earlier }))
      await writeFile(join(cwd, name), data, { mode: 0o600, flag: 'wx' });
    const { stdout } = await run('git', [...gitPathOptions, 'merge-file', '--stdout', '--diff3', 'current', 'base', 'earlier'], {
      cwd, env: { ...memberGitEnvironment(), GIT_CEILING_DIRECTORIES: dirname(cwd) },
      windowsHide: true, encoding: 'buffer', timeout: 5_000, maxBuffer: 1024 * 1024,
    });
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(stdout);
  } catch (error) {
    // A positive conflict count can come with partially merged stdout. Never expose it as a proposal.
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'number' && code > 0 && code <= 127) return null;
    throw Error(changed);
  } finally { await removeFolderLater(cwd); }
}

/** Main-process preview only. A and D come from the earlier run, B from the selected team copy.
 * The caller resolves the authenticated run and the confirmed revision, checks history and supplies
 * the exact paths from its preview. Recompute before use. The content token grants no rights. */
export async function compareCorrectionReplay(input: {
  baseCommit: string; currentCommit: string; changedTree: string; changedPaths: readonly string[];
  earlier: DiffGit; current: DiffGit;
}): Promise<CorrectionReplay> {
  const { baseCommit, currentCommit, changedTree, changedPaths, earlier, current } = input;
  if (![baseCommit, currentCommit, changedTree].every(id => COMMIT.test(id) && id.length === baseCommit.length) ||
      !changedPaths.length || !changedPaths.every(portableTreePath) ||
      !disjointPaths([...changedPaths])) throw Error(changed);
  const paths = [...changedPaths].sort();
  const base = entries(earlier, baseCommit), source = entries(earlier, changedTree), target = entries(current, currentCommit);
  const delta = [...new Set([...base.keys(), ...source.keys()])].filter(path => {
    const a = base.get(path), d = source.get(path);
    return a?.oid !== d?.oid || a?.mode !== d?.mode;
  });
  if (delta.length !== paths.length || !paths.every(path => delta.includes(path)) ||
      !disjointPaths([...new Set([...target.keys(), ...paths])])) throw Error(changed);

  if (paths.length > JOINT_MAX_FILES) return { status: 'unsupported', paths: [] };

  // Finish all reads before awaiting a merge. An earlier uncommitted tree may live only inside withFolderTree.
  const conflicts: string[] = [], unsupported: string[] = [], files: ReplayFile[] = [];
  let total = 0;
  const snapshots = paths.map(path => {
    const a = base.get(path), b = target.get(path), d = source.get(path);
    if (!d || (a ? a.mode !== d.mode || a.mode !== b?.mode :
      d.mode !== '100644' || b && (b.oid !== d.oid || b.mode !== d.mode))) {
      conflicts.push(path);
      return;
    }
    const original = a ? text(earlier, path, a) : null;
    // The target may be a partial clone. A matching object name in another store
    // cannot tell us whether this copy actually has the file the next run needs.
    const before = b ? text(current, path, b) : null;
    const proposed = text(earlier, path, d);
    if (original === undefined || before === undefined || proposed === undefined) {
      unsupported.push(path);
      return;
    }
    if (before === proposed) return;
    total += Math.max(Buffer.byteLength(proposed), Buffer.byteLength(before ?? ''));
    return { path, mode: d.mode, original, before, proposed };
  });
  if (unsupported.length || total > JOINT_LIMIT) return { status: 'unsupported', paths: unsupported };
  if (conflicts.length) return { status: 'conflict', paths: conflicts };
  total = 0;
  for (const snapshot of snapshots) {
    if (!snapshot) continue;
    const { path, mode, original, before, proposed } = snapshot;
    const combined = original !== null && before !== null && original !== before;
    const after = combined ? await combine(original, before, proposed) : proposed;
    if (after === null) { conflicts.push(path); continue; }
    if (after === before) continue;
    total += Buffer.byteLength(after);
    if (!safeJointText(path, Buffer.from(after))) return { status: 'unsupported', paths: [path] };
    if (total > JOINT_LIMIT) return { status: 'unsupported', paths: [] };
    files.push({ path, mode, before, after, combined });
  }
  if (conflicts.length) return { status: 'conflict', paths: conflicts };
  if (!files.length) return { status: 'unchanged' };
  return { status: 'ready', files, token: jointHash([baseCommit, currentCommit, changedTree, paths, files]) };
}
