import { jointMessage } from '../shared/team-joint-messages';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, realpath, readdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { JointOverview, JointResult, JointReport, JointResultFile } from '../shared/team-joint-result';
import { readTeamCheckoutHead } from './team-agent-checkout';
import { COMMIT, disjointPaths, jointInfo, portableTreePath, type JointContribution } from './team-joint-files';
import { collectManagerProof, compareManagerProofs } from './team-manager-check';
import { readTeamResultFile } from './team-result-file';
import { recordJointBase, type JointBaseIndex } from './team-joint-project-base';

const INVALID = jointMessage.git;
const MOVED = jointMessage.modified;
const MAX_ENTRIES = 20_000;
const MAX_TREE_BYTES = 160 * 1024 * 1024;
const empty = process.platform === 'win32' ? 'NUL' : '/dev/null';

type Contribution = JointResult['contributions'][number];
export type JointReceipt = { directory: string; fingerprint: string; commit: string; baseCommit: string;
  comparison?: JointBaseIndex; commitDate?: string;
  paths?: string[][]; builtAt: string; contributions: Contribution[]; checkoutHash: string; outcome?: JointReport['outcome'] };

/** No checkout hooks, user configuration, credentials or implicit network fetches. */
async function gitBytes(root: string, args: string[], input: Buffer | string = '', fetchBase = false,
  commitDate?: string, maxBuffer = 8 * 1024 * 1024) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(?:PATH|PATHEXT|SystemRoot|WINDIR|TMP|TEMP|TMPDIR|LANG|LC_ALL|COMSPEC)$/i.test(name)));
  return new Promise<Buffer>((accept, reject) => {
    const child = execFile('git', ['-C', root, '-c', 'core.hooksPath=' + empty, '-c', 'core.fsmonitor=false',
      '-c', 'core.autocrlf=false', '-c', 'core.longpaths=true', '-c', 'commit.gpgSign=false',
      '-c', 'core.protectNTFS=true', '-c', 'core.protectHFS=true', ...args], {
      windowsHide: true, timeout: 25_000, maxBuffer, encoding: 'buffer',
      env: { ...env, ...(commitDate ? { GIT_AUTHOR_DATE: commitDate, GIT_COMMITTER_DATE: commitDate } : {}),
        GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1',
        GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0',
        GIT_ALLOW_PROTOCOL: fetchBase ? 'file' : '', GIT_AUTHOR_NAME: 'Branchloom', GIT_COMMITTER_NAME: 'Branchloom',
        GIT_AUTHOR_EMAIL: 'preview@example.invalid', GIT_COMMITTER_EMAIL: 'preview@example.invalid' },
    }, (error, stdout) => error ? reject(new Error(INVALID)) : accept(stdout));
    child.stdin?.on('error', () => {}).end(input);
  });
}

async function git(root: string, args: string[], input: Buffer | string = '', fetchBase = false, commitDate?: string) {
  const result = await gitBytes(root, args, input, fetchBase, commitDate);
  return new TextDecoder('utf-8', { fatal: true }).decode(result).replace(/\r?\n$/, '');
}

async function privateRoot(appData: string, name: 'joint-previews' | 'review-bases' | 'corrections' = 'joint-previews') {
  if (!isAbsolute(appData)) throw Error(INVALID);
  const root = await realpath(appData);
  const folder = join(root, name);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const stat = await lstat(folder);
  if (!stat.isDirectory() || relative(folder, await realpath(folder)) ||
    (process.platform !== 'win32' && ((stat.mode & 0o077) || stat.uid !== process.getuid?.()))) throw Error(INVALID);
  return folder;
}

const inside = (parent: string, child: string) => {
  const part = relative(parent, child);
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
};

/** A managed checkout may already live under app data. Keep imports in a disjoint sibling. */
export async function correctionReviewRoot(appData: string, checkout: string) {
  const parent = join(await realpath(appData), 'corrections'), selected = await realpath(checkout);
  if (inside(selected, parent) || inside(parent, selected)) throw Error(INVALID);
  return privateRoot(appData, 'corrections');
}

async function readBase(root: string, base: string, checkout: string) {
  const format = base.length === 64 ? 'sha256' : 'sha1';
  await git(root, ['init', '-q', '--template=', '--object-format=' + format]);
  // The trusted owner checkout is the only object source. No remote URL or member Git archive is accepted.
  await git(root, ['fetch', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--depth=1',
    '--', checkout, base], '', true);
  if (await git(root, ['rev-parse', '--verify', base + '^{commit}']) !== base) throw Error(INVALID);
  const tree = await git(root, ['ls-tree', '-r', '-l', '-z', base]);
  const entries = new Map<string, { mode: string; oid: string; size: number }>();
  let total = 0;
  for (const line of tree.split('\0').filter(Boolean)) {
    const match = /^(100644|100755) blob ([a-f0-9]+)\s+([0-9]+)\t(.+)$/u.exec(line);
    if (!match || !portableTreePath(match[4]!) || (total += Number(match[3])) > MAX_TREE_BYTES || entries.size >= MAX_ENTRIES)
      throw Error(jointMessage.paths);
    entries.set(match[4]!, { mode: match[1]!, oid: match[2]!, size: Number(match[3]) });
  }
  if (!disjointPaths([...entries.keys()])) throw Error(INVALID);
  return entries;
}

/** Write ordinary Git objects from checked bytes. Each parent describes just one card against the same base. */
async function compose(root: string, base: string, data: JointContribution[], overview: JointOverview,
  entries: Awaited<ReturnType<typeof readBase>>, commitDate: string, signal?: AbortSignal) {
  const paths = data.flatMap(c => c.files.map(file => file.path));
  const names = new Set(entries.keys());
  if (!disjointPaths(paths) || !disjointPaths([...new Set([...names, ...paths])]))
    throw Error(jointMessage.overlap);
  const zero = '0'.repeat(base.length);
  const changes: string[] = [];
  const parents: Contribution[] = [];
  for (const [index, item] of data.entries()) {
    const part = overview.parts[index]!;
    if (item.runId !== part.runId) throw Error(INVALID);
    let updates = '';
    for (const file of item.files) {
      signal?.throwIfAborted();
      const current = entries.get(file.path);
      if (file.data === null) {
        if (!current) throw Error(INVALID);
        updates += '0 ' + zero + '\t' + file.path + '\0';
      } else {
        const oid = await git(root, ['hash-object', '-w', '--stdin'], Buffer.from(file.data, 'base64'));
        if (!COMMIT.test(oid) || oid === current?.oid) throw Error(INVALID);
        updates += (current?.mode ?? '100644') + ' ' + oid + '\t' + file.path + '\0';
      }
    }
    await git(root, ['read-tree', base]);
    await git(root, ['update-index', '-z', '--index-info'], updates);
    const tree = await git(root, ['write-tree']);
    const commit = await git(root, ['commit-tree', tree, '-p', base, '-m', 'Card ' + part.cardId + ' / Run ' + part.runId], '', false, commitDate);
    if (!COMMIT.test(commit)) throw Error(INVALID);
    parents.push({ cardId: part.cardId, runId: part.runId, commit });
    changes.push(updates);
  }
  await git(root, ['read-tree', base]);
  await git(root, ['update-index', '-z', '--index-info'], changes.join(''));
  const tree = await git(root, ['write-tree']);
  const commit = await git(root, ['commit-tree', tree, ...parents.flatMap(row => ['-p', row.commit]),
    '-m', 'Joint review ' + overview.fingerprint], '', false, commitDate);
  if (!COMMIT.test(commit)) throw Error(INVALID);
  const recorded = (await git(root, ['diff-tree', '--no-commit-id', '--no-renames', '-r', '-z',
    '--name-only', base, commit, '--'])).split('\0').filter(Boolean);
  if (JSON.stringify(recorded.sort()) !== JSON.stringify(paths.sort())) throw Error(INVALID);
  // The index already has the desired tree. Populate the empty directory without touching a branch.
  await git(root, ['update-ref', '--no-deref', 'HEAD', commit]);
  signal?.throwIfAborted();
  await git(root, ['checkout-index', '--all']);
  if (await git(root, ['status', '--porcelain', '--untracked-files=all', '--ignored'])) throw Error(INVALID);
  const comparison = await recordJointBase(root, entries, paths, oids =>
    gitBytes(root, ['cat-file', '--batch'], oids.join('\n') + '\n'));
  return { commit, contributions: parents, comparison };
}

type FileVisitor = (name: string, bytes: Buffer) => void;

/** Bind the displayed checkout to actual file contents. Never run Git inside a reopened review folder. */
async function checkoutHash(root: string, commit: string, file?: FileVisitor, includeGit = false) {
  const head = readTeamResultFile(root, '.git/HEAD');
  if (!Buffer.isBuffer(head) || head.toString('utf8').trim() !== commit) throw Error(MOVED);
  const hash = createHash('sha256');
  const limit = includeGit ? MAX_TREE_BYTES * 2 + 16 * 1024 * 1024 : MAX_TREE_BYTES + 5 * 1024 * 1024;
  const maxEntries = includeGit ? MAX_ENTRIES * 3 : MAX_ENTRIES * 2;
  let count = 0, bytes = 0;
  async function visit(dir: string, prefix: string): Promise<void> {
    for (const name of (await readdir(dir)).sort()) {
      if (!includeGit && !prefix && name === '.git') continue;
      const path = join(dir, name);
      const entry = await lstat(path);
      if (++count > maxEntries || !inside(root, await realpath(path))) throw Error(MOVED);
      hash.update(JSON.stringify([prefix, name, entry.mode & 0o111]));
      if (entry.isDirectory()) await visit(path, prefix + name + '/');
      else {
        if (!entry.isFile() || entry.nlink !== 1 || (bytes += entry.size) > limit)
          throw Error(MOVED);
        const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          const current = await handle.stat();
          if (!current.isFile() || current.nlink !== 1 || current.dev !== entry.dev || current.ino !== entry.ino ||
            current.size !== entry.size || !inside(root, await realpath(path))) throw Error(MOVED);
          const content = await handle.readFile();
          if (content.length !== entry.size) throw Error(MOVED);
          hash.update(createHash('sha256').update(content).digest());
          file?.(prefix + name, content);
        } finally { await handle.close(); }
      }
    }
  }
  await visit(root, '');
  return hash.digest('hex');
}

/** Exercise the mapping against every row in the combined directory. A missing or null value
 * cannot be mistaken for a valid zero or false. No project script is executed. */
function verifyFields(root: string, overview: JointOverview, files: JointResultFile[]): JointResult['fieldTest'] {
  const { check, groupId, revision } = overview;
  if (!check) return null;
  const proof = (cardId: string) => collectManagerProof({ check, groupId, revision, cardId, worktreePath: root,
    changedPaths: files.filter(file => file.cardId === cardId).map(file => file.path) });
  const a = proof(check.mappingCardId), b = proof(check.recordsCardId);
  if (!a || !b) throw Error(INVALID);
  const comparison = compareManagerProofs(a, b, { check, groupId, revision });
  if (!comparison.passed) return { passed: false, rows: 0, fields: 0, detail: comparison.detail };
  const read = (file: string) => {
    const bytes = readTeamResultFile(root, file);
    if (!Buffer.isBuffer(bytes)) throw Error(INVALID);
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  };
  if (check.kind === 'join-point') return { kind: 'join-point', passed: true, rows: 2, fields: 7, detail: comparison.detail };
  const fields = Object.values(read(check.mappingFile) as Record<string, string>);
  const rows = read(check.recordsFile) as Array<Record<string, unknown>>;
  const passed = rows.every(row => fields.every(key => Object.hasOwn(row, key) && row[key] != null &&
    typeof row[key] === typeof rows[0]![key]));
  return { passed, rows: rows.length, fields: fields.length,
    detail: passed ? 'Alle zugeordneten Werte sind in der gemeinsamen Kopie lesbar und typgleich.'
      : 'Die Zuordnung funktioniert nicht für alle Datensätze. Prüft die Feldnamen und Datentypen.' };
}

function checkedFiles(root: string, data: JointContribution[], overview: JointOverview): JointResultFile[] {
  return data.flatMap((item, index) => item.files.map(file => {
    let content = '';
    if (file.data === null) {
      try { readTeamResultFile(root, file.path); throw Error(INVALID); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw Error(INVALID); }
    } else {
      const bytes = readTeamResultFile(root, file.path);
      if (!Buffer.isBuffer(bytes) || bytes.toString('base64') !== file.data) throw Error(INVALID);
      // The local variant checks both measurement excerpts against their full byte count.
      const measurement = overview.check?.kind === 'join-point' &&
        (file.path === overview.check.mappingFile || file.path === overview.check.recordsFile);
      content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: measurement }).decode(bytes);
    }
    return { ...jointInfo(file), cardId: overview.parts[index]!.cardId, excerpt: content.slice(0, 4096),
      truncated: content.length > 4096 };
  }));
}

export async function confirmedJointFolder(appData: string, receipt: JointReceipt, file?: FileVisitor) {
  if (!/^result-[A-Za-z0-9]{6}$/.test(receipt.directory) || !COMMIT.test(receipt.commit)) throw Error(MOVED);
  const root = join(await privateRoot(appData), receipt.directory);
  if (relative(root, await realpath(root)) || await checkoutHash(root, receipt.commit, file) !== receipt.checkoutHash)
    throw Error(MOVED);
  return root;
}

export async function prepareJointCheckout(input: {
  appData: string; checkout: string; overview: JointOverview; data: JointContribution[];
  signal?: AbortSignal; previous?: JointReceipt; localOnly?: boolean; revalidate: () => Promise<void>;
}): Promise<{ receipt: JointReceipt; result: JointResult }> {
  const { appData, checkout, overview, data, previous } = input;
  const { baseCommit, fingerprint } = overview;
  if (!fingerprint || !COMMIT.test(baseCommit) || !overview.owner || data.length !== overview.parts.length ||
    data.length < 2 || await readTeamCheckoutHead(checkout) !== baseCommit)
    throw Error(jointMessage.base);
  const folder = await privateRoot(appData);
  const baseFolder = await realpath(checkout);
  if (inside(baseFolder, folder) || inside(folder, baseFolder)) throw Error(INVALID);
  const present = previous && previous.fingerprint === fingerprint && previous.baseCommit === baseCommit
    ? await confirmedJointFolder(appData, previous).catch(() => null) : null;
  if (input.localOnly && !present) throw Error(MOVED);
  const root = present ?? await mkdtemp(join(folder, 'result-'));
  let keep = false;
  let staged: JointReceipt | undefined;
  try {
    let receipt: JointReceipt;
    if (present && previous) receipt = previous;
    else {
      input.signal?.throwIfAborted();
      const entries = await readBase(root, baseCommit, baseFolder);
      // A replacement for a lost copy must match the published DAG, including the author time.
      const builtAt = overview.report?.checkedAt ?? new Date().toISOString();
      const commitDate = Math.floor(Date.parse(builtAt) / 1000) + ' +0000';
      const built = await compose(root, baseCommit, data, overview, entries, commitDate, input.signal);
      if (overview.report && overview.parts.every(p => p.branchConsent) && built.commit !== overview.report.commit)
        throw Error(jointMessage.renew);
      receipt = { directory: relative(folder, root), fingerprint, baseCommit, builtAt,
        ...built, commitDate, paths: data.map(row => row.files.map(file => file.path)), checkoutHash: await checkoutHash(root, built.commit) };
      staged = receipt;
    }
    input.signal?.throwIfAborted();
    const files = checkedFiles(root, data, overview);
    const fieldTest = verifyFields(root, overview, files);
    receipt.outcome = fieldTest ? fieldTest.passed ? 'fields-passed' : 'fields-failed' : 'assembled';
    if (await readTeamCheckoutHead(checkout) !== baseCommit) throw Error(INVALID);
    await input.revalidate();
    input.signal?.throwIfAborted();
    // Once checked, do not delete a directory somebody changed while the last network read was in flight.
    keep = true;
    if (await checkoutHash(root, receipt.commit) !== receipt.checkoutHash) throw Error(MOVED);
    return { receipt, result: { fingerprint, baseCommit, commit: receipt.commit, builtAt: receipt.builtAt,
      contributions: receipt.contributions, files, fieldTest } };
  } finally {
    // Never discard edits made during an unsuccessful revalidation, including an offline or cancelled check.
    if (!keep && staged && await checkoutHash(root, staged.commit).catch(() => null) !== staged.checkoutHash) keep = true;
    // Only the fresh, private staging directory created above may be removed.
    if (!keep && !present && /^result-[A-Za-z0-9]{6}$/.test(relative(folder, root)) &&
      (await lstat(root)).isDirectory() && !relative(root, await realpath(root)))
      await rm(root, { force: true, recursive: true, maxRetries: 3 });
  }
}

export function reviewBranch(commit: string): string {
  if (!COMMIT.test(commit)) throw Error(INVALID);
  return 'branchloom/review-' + commit.slice(0, 12);
}

/**
 * The review directory can have been opened in an editor. Never fetch from it or run Git there.
 * Reproduce the exact DAG from the approved bytes against the original base in a private directory.
 * The only reference change is a compare-and-create in the owner's linked checkout.
 */
export async function createJointBranch({ appData, checkout, receipt, overview, data, revalidate }: {
  appData: string; checkout: string; receipt: JointReceipt; overview: JointOverview;
  data: JointContribution[]; revalidate: () => Promise<void>;
}) {
  const { commit, baseCommit, commitDate } = receipt;
  if (!commitDate || !/^[0-9]{10,11} \+0000$/.test(commitDate) || receipt.fingerprint !== overview.fingerprint
    || baseCommit !== overview.baseCommit || !overview.owner || !COMMIT.test(baseCommit) || !overview.fingerprint
    || overview.report?.commit !== commit || overview.report.outcome === 'fields-failed'
    || overview.parts.some(p => !p.branchConsent?.granted) || data.length !== overview.parts.length
    || data.length < 2 || await readTeamCheckoutHead(checkout) !== baseCommit) throw Error(jointMessage.conflict);
  const branch = reviewBranch(commit);
  const ref = 'refs/heads/' + branch;
  const target = await realpath(checkout);
  const folder = await privateRoot(appData);
  if (inside(target, folder) || inside(folder, target)) throw Error(INVALID);
  const existing = () => git(target, ['for-each-ref', '--format=%(refname) %(objectname) %(symref)', '--count=2', '--ignore-case', ref]);
  const match = ref + ' ' + commit + ' ';
  // for-each-ref omits dangling symbolic refs. Never follow or replace one.
  const unoccupied = async () => {
    const file = await git(target, ['rev-parse', '--path-format=absolute', '--git-path', ref]);
    if (!isAbsolute(file) || await existing()) throw Error(jointMessage.branch);
    try { await lstat(file); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw Error(jointMessage.branch);
    }
    throw Error(jointMessage.branch);
  };
  const prior = await existing();
  if (prior) {
    if (prior !== match) throw Error(jointMessage.branch);
    await revalidate();
    if (target !== await realpath(checkout) || await readTeamCheckoutHead(target) !== baseCommit || await existing() !== match)
      throw Error(jointMessage.branch);
    return { branch, commit, alreadyPresent: true };
  }
  await unoccupied();
  const root = await mkdtemp(join(folder, 'import-'));
  let pack: Buffer;
  try {
    const entries = await readBase(root, baseCommit, target);
    const fresh = await compose(root, baseCommit, data, overview, entries, commitDate);
    if (fresh.commit !== commit || JSON.stringify(fresh.contributions) !== JSON.stringify(receipt.contributions)
      || await checkoutHash(root, commit) !== receipt.checkoutHash) throw Error(MOVED);
    pack = await gitBytes(root, ['pack-objects', '--stdout', '--revs', '--no-reuse-delta', '--no-reuse-object', '--window=0'],
      commit + '\n^' + baseCommit + '\n');
  } finally {
    if (/^import-[A-Za-z0-9]{6}$/.test(relative(folder, root)) && (await lstat(root)).isDirectory()
      && !relative(root, await realpath(root))) await rm(root, { force: true, recursive: true, maxRetries: 3 });
  }
  if (target !== await realpath(checkout) || await readTeamCheckoutHead(target) !== baseCommit) throw Error(MOVED);
  await unoccupied();
  // Last network check precedes the first durable write to the destination object store.
  await revalidate();
  if (target !== await realpath(checkout) || await readTeamCheckoutHead(target) !== baseCommit) throw Error(MOVED);
  await gitBytes(target, ['index-pack', '--stdin', '--strict'], pack);
  if (await git(target, ['rev-parse', '--verify', commit + '^{commit}']) !== commit) throw Error(INVALID);
  await unoccupied();
  if (target !== await realpath(checkout) || await readTeamCheckoutHead(target) !== baseCommit) throw Error(MOVED);
  await git(target, ['update-ref', '--stdin'],
    'start\nverify HEAD ' + baseCommit + '\noption no-deref\ncreate ' + ref + ' ' + commit + '\nprepare\ncommit\n');
  if (await existing() !== match) throw Error(jointMessage.branch);
  return { branch, commit, alreadyPresent: false };
}

/** Verify the already-created local branch without writing refs, checking it out, or using the preview as a Git source. */
export async function assertReviewBranch(checkout: string, receipt: JointReceipt) {
  const { commit, baseCommit } = receipt;
  if (!COMMIT.test(commit) || !COMMIT.test(baseCommit) || await readTeamCheckoutHead(checkout) !== baseCommit)
    throw Error(jointMessage.base);
  const ref = 'refs/heads/' + reviewBranch(commit);
  const [found, parents] = await Promise.all([
    git(checkout, ['for-each-ref', '--format=%(refname) %(objectname) %(symref)', '--count=2', '--ignore-case', ref]),
    git(checkout, ['rev-list', '--parents', '--max-count=1', commit, '--']),
  ]);
  if (found !== ref + ' ' + commit + ' ' || parents !== [commit, ...receipt.contributions.map(p => p.commit)].join(' '))
    throw Error(jointMessage.branch);
}

export type ReviewCheckout = { directory: string; commit: string; hash: string };

/** When a previous transfer was cancelled, an independently obtained local object is still
 * usable. This is a read of one object name, with lazy fetch and replacements disabled. */
export async function hasLocalReviewCommit(checkout: string, commit: string) {
  if (!COMMIT.test(commit)) return false;
  return await git(checkout, ['rev-parse', '--verify', commit + '^{commit}']).catch(() => '') === commit;
}

/** A packet preference belongs to this working directory and its actual
 * shared object store, including when .git is a worktree pointer. */
export async function correctionObjectTarget(checkout: string, expectedHead: string): Promise<string> {
  if (!isAbsolute(checkout) || !COMMIT.test(expectedHead)) throw Error(MOVED);
  const root = await realpath(checkout);
  const [top, common, head, extra] = (await git(root, ['rev-parse', '--path-format=absolute', '--show-toplevel',
    '--git-common-dir', '--verify', 'HEAD^{commit}'])).split(/\r?\n/);
  if (!top || !common || !isAbsolute(top) || !isAbsolute(common) || relative(root, top) || head !== expectedHead ||
    extra !== undefined || (await lstat(join(root, '.git'))).isSymbolicLink()) throw Error(MOVED);
  const storage = await realpath(common);
  const stamps = await Promise.all([root, storage, join(storage, 'objects')].map(async path => {
    const stat = await lstat(path, { bigint: true });
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error(MOVED);
    return [path, String(stat.dev), String(stat.ino), String(stat.birthtimeNs)];
  }));
  return createHash('sha256').update(JSON.stringify(stamps)).digest('hex');
}

/** Add only a verified delta to the local object database. A new task may use
 * this commit, but no file, ref, index or FETCH_HEAD in the project is changed. */
export async function receiveCorrectionObjects({ checkout, selectedHead, review, base, commit, revalidate, current, accepts }: {
  checkout: string; selectedHead: string; review: string; base: string; commit: string;
  revalidate: () => Promise<void>; current?: () => boolean; accepts?: (folder: string) => boolean;
}): Promise<void> {
  if (!COMMIT.test(base) || !COMMIT.test(commit) || base === commit || base.length !== commit.length ||
      selectedHead.length !== commit.length) throw Error(MOVED);
  const target = await correctionObjectTarget(checkout, selectedHead);
  if (accepts && !accepts(target)) throw Error(MOVED);
  if (!await hasLocalReviewCommit(checkout, base) || await readTeamCheckoutHead(review) !== commit) throw Error(MOVED);
  await git(review, ['merge-base', '--is-ancestor', base, commit]);
  const pack = await gitBytes(review, ['pack-objects', '--stdout', '--revs', '--no-reuse-delta', '--no-reuse-object'],
    commit + '\n^' + base + '\n', false, undefined, 40 * 1024 * 1024);
  await revalidate();
  if (target !== await correctionObjectTarget(checkout, selectedHead) || current?.() === false) throw Error(MOVED);
  // No ref points to this packet. Keep each delta through Git maintenance:
  // a later packet may still need unchanged objects from any earlier one.
  await gitBytes(checkout, ['index-pack', '--stdin', '--strict', '--keep=branchloom-correction'], pack);
  if (!await hasLocalReviewCommit(checkout, commit)) throw Error(INVALID);
}

/** A previously staged checkout may have been edited. Verify even its Git metadata before trusting it.
 * Never run Git in this directory while verifying the receipt. */
export async function reviewCheckoutPath(appData: string, receipt: ReviewCheckout) {
  if (!/^base-[A-Za-z0-9]{6}$/.test(receipt.directory) || !COMMIT.test(receipt.commit)) throw Error(MOVED);
  const root = join(await privateRoot(appData, 'review-bases'), receipt.directory);
  if (!(await lstat(root)).isDirectory() || relative(root, await realpath(root))
    || await checkoutHash(root, receipt.commit, undefined, true) !== receipt.hash) throw Error(MOVED);
  return root;
}

/** Only for a fresh private candidate which the creating operation never linked or released.
 * If any file, Git metadata or the directory changed, leave the folder untouched. */
export async function discardReviewCandidate(appData: string, receipt: ReviewCheckout): Promise<void> {
  const folder = await reviewCheckoutPath(appData, receipt).catch(() => null);
  if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
}

type ReviewSource = { overview: JointOverview; data: JointContribution[]; receipt?: JointReceipt };

/** Later worker worktrees use this repository's local settings. Keep the same conversion and hook
 * policy as during preparation, even on a machine with global smudge filters or auto-CRLF enabled. */
async function configureReviewRepository(root: string) {
  const info = join(root, '.git', 'info');
  await mkdir(info, { mode: 0o700, recursive: true });
  if (!(await lstat(info)).isDirectory() || relative(info, await realpath(info))) throw Error(INVALID);
  await writeFile(join(info, 'attributes'), '* -filter\n', { flag: 'wx', mode: 0o600 });
  // Git config takes an exclusive lock, so the writes are deliberately sequential.
  await git(root, ['config', '--local', 'core.autocrlf', 'false']);
  await git(root, ['config', '--local', 'core.fsmonitor', 'false']);
  await git(root, ['config', '--local', 'core.hooksPath', empty]);
}

/** A new detached repository, never a worktree of the user's project. Either copy one commit
 * already present locally or reconstruct the exact reviewed DAG on top of the local old base. */
export async function makeReviewCheckout(appData: string, checkout: string, commit: string, source?: ReviewSource) {
  if (!COMMIT.test(commit)) throw Error(INVALID);
  const before = await readTeamCheckoutHead(checkout);
  const original = await realpath(checkout);
  if (inside(original, join(await realpath(appData), 'review-bases'))) throw Error(INVALID);
  if (source && (source.overview.baseCommit !== before || source.overview.report?.commit !== commit ||
    !source.overview.fingerprint || source.overview.parts.some(p => !p.branchConsent?.granted))) throw Error(MOVED);
  const parent = await privateRoot(appData, 'review-bases');
  const root = await mkdtemp(join(parent, 'base-'));
  let keep = false;
  try {
    if (source) {
      const { overview, data, receipt } = source;
      const entries = await readBase(root, before, original);
      const date = Math.floor(Date.parse(overview.report!.checkedAt) / 1000) + ' +0000';
      const built = await compose(root, before, data, overview, entries, date);
      if (built.commit !== commit || (receipt && (receipt.commitDate !== date ||
        JSON.stringify(receipt.contributions) !== JSON.stringify(built.contributions)
        || await checkoutHash(root, commit) !== receipt.checkoutHash))) throw Error(MOVED);
      const fields = verifyFields(root, overview, checkedFiles(root, data, overview));
      if ((fields ? !fields.passed || overview.report!.outcome !== 'fields-passed' : overview.report!.outcome !== 'assembled'))
        throw Error(MOVED);
    } else {
      await readBase(root, commit, original);
      await git(root, ['read-tree', commit]);
      await git(root, ['update-ref', '--no-deref', 'HEAD', commit]);
      await git(root, ['checkout-index', '--all']);
      if (await git(root, ['status', '--porcelain', '--untracked-files=all', '--ignored'])) throw Error(INVALID);
    }
    await configureReviewRepository(root);
    if (original !== await realpath(checkout) || before !== await readTeamCheckoutHead(checkout)
      || await readTeamCheckoutHead(root) !== commit) throw Error(MOVED);
    const receipt: ReviewCheckout = { directory: relative(parent, root), commit,
      hash: await checkoutHash(root, commit, undefined, true) };
    keep = true;
    return receipt;
  } finally {
    if (!keep && /^base-[A-Za-z0-9]{6}$/.test(relative(parent, root)) && (await lstat(root)).isDirectory()
      && !relative(root, await realpath(root))) await rm(root, { force: true, recursive: true, maxRetries: 3 });
  }
}
