import type { ChangelogCommit, ChangelogFileChange, ChangelogPushReceipt, ProjectChangelog } from '../shared/changelog';

const MAX_PUSHES = 100;
const MAX_FILES = 20;
const MAX_LABEL = 240;
const TIMEOUT_MS = 2_500;
const HASH = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const LOG = ['log', '--no-show-signature', '--no-decorate', '--no-notes', '--no-ext-diff', '--no-textconv', '-z'];
type Git = (cwd: string, args: string[], timeout: number) => Promise<{ stdout: string; failed: boolean }>;
type FileSummary = { files: ChangelogFileChange[]; fileCount: number };
type PushHistory = Pick<ProjectChangelog, 'pushReceipts' | 'morePushesAvailable'>;

async function localPushes(cwd: string, since: string, until: string, git: Git): Promise<PushHistory> {
  // %gD with --date=unix is the local reflog selector. %ct would date the commit instead.
  const { stdout, failed } = await git(cwd, [...LOG, '--walk-reflogs', '--remotes', '--date=unix',
    '--basic-regexp', '--grep-reflog=^update by push$', '--format=%H%x09%gD',
    `--since=${since}`, `--until=${until}`, `--max-count=${MAX_PUSHES + 1}`, '--'], TIMEOUT_MS);
  if (failed || (stdout && !stdout.endsWith('\0'))) return {};
  const start = Date.parse(since);
  const end = Date.parse(until);
  const receipts: ChangelogPushReceipt[] = [];
  for (const record of stdout.split('\0')) {
    if (!record) continue;
    const [hash, selector] = record.split('\t');
    const match = /^refs\/remotes\/([^@:\s/]+\/[^@:\s]+)@\{(\d+)\}$/.exec(selector ?? '');
    if (!hash || !HASH.test(hash) || !match || match[1]!.length > MAX_LABEL) continue;
    const timestamp = Number(match[2]) * 1000;
    if (timestamp < start || timestamp > end) continue;
    receipts.push({ hash, targetRef: match[1]!, pushedAt: new Date(timestamp).toISOString() });
  }
  return { pushReceipts: receipts.slice(0, MAX_PUSHES), morePushesAvailable: receipts.length > MAX_PUSHES };
}

async function readFiles(cwd: string, hashes: string[], git: Git): Promise<Map<string, FileSummary>> {
  // One NUL-delimited stream for the final visible set, including verified worktree commits.
  const { stdout, failed } = await git(cwd, [...LOG, '--no-walk=unsorted', '--format=%H', '--numstat',
    '--root', '--diff-merges=first-parent', '--no-renames', '--no-relative', ...hashes, '--'], TIMEOUT_MS);
  if (failed || !stdout.endsWith('\0')) return new Map();
  const summaries = new Map<string, FileSummary>();
  let current: FileSummary | undefined;
  for (const field of stdout.slice(0, -1).split('\0')) {
    if (HASH.test(field)) {
      if (hashes[summaries.size] !== field) return new Map();
      current = { files: [], fileCount: 0 };
      summaries.set(field, current);
      continue;
    }
    const match = /^\n?(\d+|-)\t(\d+|-)\t(.+)$/s.exec(field);
    if (!current || !match || (match[1] === '-') !== (match[2] === '-')) return new Map();
    current.fileCount++;
    if (current.files.length >= MAX_FILES) continue;
    const name = match[3]!.replace(/[\x00-\x1f\x7f]/g, ' ');
    current.files.push({ path: name.length > MAX_LABEL ? name.slice(0, MAX_LABEL - 1) + '…' : name,
      additions: match[1] === '-' ? null : Number(match[1]), deletions: match[2] === '-' ? null : Number(match[2]) });
  }
  return summaries.size === hashes.length ? summaries : new Map();
}

// Session output can refresh the view every five seconds. Reuse just the latest
// batch of exact revisions, never the push history, which can change independently.
let lastBatch: { key: string; expires: number; result: Promise<Map<string, FileSummary>> } | undefined;

export async function changelogGitDetails(cwd: string, commits: ChangelogCommit[], since: string, until: string, git: Git):
  Promise<PushHistory & { commits: ChangelogCommit[] }> {
  const hashes = commits.map((commit) => commit.hash);
  const key = JSON.stringify([cwd, hashes]);
  if (!lastBatch || lastBatch.key !== key || lastBatch.expires <= Date.now()) {
    lastBatch = { key, expires: Date.now() + 30_000, result: hashes.length
      ? readFiles(cwd, hashes, git).catch(() => new Map<string, FileSummary>()) : Promise.resolve(new Map()) };
  }
  const [files, pushes] = await Promise.all([lastBatch.result, localPushes(cwd, since, until, git).catch(() => ({}))]);
  return { commits: commits.map((commit) => ({ ...commit, ...files.get(commit.hash) })), ...pushes };
}
