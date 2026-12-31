import type Database from 'better-sqlite3';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { mayHoldSecrets } from '../shared/worktree-extras';
import { containsKnownCredential, sensitivePath } from './team-member-content-scan';
import { gitOptions, localGitEnvironment } from './worktree-inspection';

const MAX_FILES = 256, MAX_FILE = 512 * 1024, MAX_BYTES = 2 * 1024 * 1024;
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** A plan links its own session before exit. A standalone plan step only needs this proof
 * for its final human review. Keep the round receipt mandatory for every round attempt. */
function checkout(db: Database.Database, sessionId: string, parent: string) {
  return db.prepare(`SELECT t.path, s.ended_at AS ended FROM sessions s
    JOIN card_worktrees t ON t.project_id=s.project_id AND t.card_id=s.card_id AND t.path=s.worktree_path
      AND t.branch='jarvis/card-' || s.card_id
    JOIN session_run_evidence e ON e.session_id=s.id AND e.git_scope='card-worktree' AND e.git_head=? AND e.git_dirty=0
    JOIN session_usage_origins o ON o.session_id=s.id AND o.origin='workflow'
    JOIN workflow_plan_members m ON m.workflow_id=o.workflow_id AND m.card_id=s.card_id
    JOIN workflow_progress p ON p.workflow_id=m.workflow_id AND p.card_id=m.card_id
      AND p.session_id=s.id AND p.state IN ('running','complete')
    WHERE s.id=? AND s.state='exited' AND s.exit_code=0 AND s.interrupted_at IS NULL
      AND (EXISTS (SELECT 1 FROM workflow_round_attempts a JOIN workflow_rounds r ON r.id=a.activation_id
        WHERE a.session_id=s.id AND a.workflow_id=m.workflow_id AND a.step_index=p.step_index
          AND r.project_id=s.project_id AND r.run_id=m.run_id)
        OR (NOT EXISTS (SELECT 1 FROM workflow_round_attempts WHERE session_id=s.id)
          AND EXISTS (SELECT 1 FROM workflows w WHERE w.id=m.workflow_id AND w.project_id=s.project_id
            AND w.state IN ('running','paused') AND json_array_length(w.steps_json)=p.step_index+2
            AND json_extract(w.steps_json,'$[#-2].agentId')=s.agent_id
            AND json_extract(w.steps_json,'$[#-2].useWorktree')=1
            AND json_extract(w.steps_json,'$[#-1].agentId') IS NULL)))
      AND NOT EXISTS (SELECT 1 FROM team_projects WHERE project_id=s.project_id)
      AND NOT EXISTS (SELECT 1 FROM sessions newer WHERE newer.card_id=s.card_id AND newer.rowid>s.rowid)`)
    .get(parent, sessionId) as { path: string; ended: string } | undefined;
}

/** The only alternative byte sequence accepted for a committed text file. */
export function gitLineFeedDigest(raw: Buffer) {
  if (raw.length <= MAX_FILE && raw.includes('\r\n') && !raw.includes(0)) {
    const lf = raw.toString('latin1').replaceAll('\r\n', '\n');
    return createHash('sha256').update(lf, 'latin1').digest('hex');
  }
}

function fingerprint(sessionId: string, parent: string, files: Record<string, string>) {
  return digest(JSON.stringify([sessionId, parent, Object.keys(files).sort().map(path => [path, files[path]])]));
}

/** All changed paths or no proof. Only this aggregate digest survives, never file names or bytes. */
export async function readSaveProof(db: Database.Database, sessionId: string, cwd: string, parent: string,
  changed: string[], signal: AbortSignal, readDeleted?: () => Promise<string | null>): Promise<string | undefined> {
  if (!changed.length || changed.length > MAX_FILES || signal.aborted) return;
  const source = checkout(db, sessionId, parent);
  if (!source || source.path !== cwd || /^[\\/]{2}/.test(cwd)) return;
  // A lookup failure alone never proves a deletion, so Git must independently list the path at exit.
  // A file moved in its index comes with the new place only, but the save removes the old one as well.
  const deleted = new Set((await readDeleted?.())?.split('\0').filter(Boolean));
  const paths = [...new Set([...changed, ...deleted])];
  if (paths.length > MAX_FILES) return;
  const end = Date.parse(source.ended);
  if (!Number.isFinite(end)) return;
  const files: Record<string, string> = Object.create(null);
  let remaining = MAX_BYTES;
  for (const dir of [dirname(dirname(cwd)), dirname(cwd), cwd]) if (!(await lstat(dir)).isDirectory()) return;
  for (const path of paths) {
    signal.throwIfAborted();
    if (path.length > 300 || /[\p{Cc}\\:\uFFFD]/u.test(path) || mayHoldSecrets(path) || sensitivePath(path)
      || containsKnownCredential(path)) return;
    const parts = path.split('/');
    if (parts.length > 16 || parts.some(p => !p || /[. ]$/.test(p) || /^\.(?:git|ssh|aws|config|codex|claude)$/i.test(p))) return;
    let dir = cwd, found: Stats | null = null;
    for (const [index, part] of parts.entries()) {
      found = await lstat(join(dir, part)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      if (!found || index === parts.length - 1) break;
      if (!found.isDirectory()) return;
      dir = join(dir, part);
    }
    const name = join(cwd, path), info = found;
    if (!info) {
      // Its folder may be gone as well. The last surviving one must predate exit.
      if (!deleted.has(path)) return;
      const survivor = await lstat(dir);
      if (!survivor.isDirectory() || Math.floor(Math.max(survivor.ctimeMs, survivor.mtimeMs)) > end) return;
      files[path] = 'gone';
      continue;
    }
    if (!info.isFile() || info.nlink !== 1 || info.size > MAX_FILE || (remaining -= info.size) < 0 ||
        (info.mode & 0o111) || Math.floor(Math.max(info.mtimeMs, info.ctimeMs)) > end) return;
    const file = await open(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const same = (stat: typeof info) => stat.isFile() && stat.nlink === 1 && stat.dev === info.dev && stat.ino === info.ino &&
        stat.size === info.size && stat.mtimeMs === info.mtimeMs && stat.ctimeMs === info.ctimeMs;
      if (!same(await file.stat())) return;
      const data = Buffer.alloc(info.size + 1);
      const { bytesRead } = await file.read(data, 0, data.length, 0);
      if (bytesRead !== info.size || !same(await file.stat()) || !same(await lstat(name))) return;
      const bytes = data.subarray(0, bytesRead);
      if (bytes.includes(0) || containsKnownCredential(utf8.decode(bytes))) return;
      files[path] = digest(bytes);
    } finally { await file.close(); }
  }
  if (!signal.aborted) return fingerprint(sessionId, parent, files);
}

/** Verify the exact path set, modes, single parent and unfiltered Git bytes in two bounded calls.
 * Text can only lose CR before LF. A deletion must remove an ordinary tracked file. */
function matchesCommit(cwd: string, parent: string, head: string, files: Record<string, string>,
  lineFeeds?: ReadonlyMap<string, string>) {
  // Only this moment can prove the save, and the commit before it may take minutes on a busy computer.
  const end = Date.now() + 30_000;
  function git(args: string[], input?: string) {
    const timeout = end - Date.now();
    if (timeout <= 0) throw Error();
    const result = spawnSync('git', [...gitOptions, ...args], { cwd, input, timeout, windowsHide: true,
      env: { ...localGitEnvironment(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' },
      maxBuffer: input ? MAX_BYTES + 128 * 1024 : 256 * 1024 });
    if (result.error || result.status !== 0) throw Error();
    return result.stdout;
  }
  const changes = utf8.decode(git(['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames',
    '--no-ext-diff', '--no-textconv', parent, head, '--'])).split('\0');
  const pending = new Set(Object.keys(files));
  if (changes.pop() !== '' || changes.length !== pending.size * 2) return false;
  const objects = [head];
  const paths: string[] = [];
  for (let i = 0; i < changes.length; i += 2) {
    const entry = /^:(?:000000|100644) 100644 [a-f0-9]+ ([a-f0-9]+) [AM]$/.exec(changes[i]!);
    const path = changes[i + 1]!;
    if (!pending.delete(path)) return false;
    if (files[path] === 'gone') {
      const removed = /^:100644 000000 ([a-f0-9]+) (0+) D$/.exec(changes[i]!);
      if (!removed || removed[1]!.length !== head.length || removed[2]!.length !== head.length) return false;
      continue;
    }
    if (!entry || !oid.test(entry[1]!)) return false;
    objects.push(entry[1]!);
    paths.push(path);
  }
  const raw = git(['cat-file', '--batch'], objects.join('\n') + '\n');
  let offset = 0;
  for (const [i, id] of objects.entries()) {
    const newline = raw.indexOf(10, offset);
    if (newline < 0) return false;
    const type = i ? 'blob' : 'commit';
    const header = raw.toString('ascii', offset, newline);
    const size = Number(header.split(' ')[2]);
    if (header !== id + ' ' + type + ' ' + size || !Number.isSafeInteger(size) || size < 0 || size > MAX_FILE) return false;
    offset = newline + 1 + size;
    const data = raw.subarray(newline + 1, offset);
    if (raw[offset++] !== 10 || createHash(id.length === 40 ? 'sha1' : 'sha256')
      .update(type + ' ' + size + '\0').update(data).digest('hex') !== id) return false;
    if (i === 0) {
      const parents = data.toString('utf8').split('\n\n')[0]!.split('\n').filter(line => line.startsWith('parent '));
      if (parents.length !== 1 || parents[0] !== 'parent ' + parent) return false;
    } else {
      const path = paths[i - 1]!, actual = digest(data);
      if (actual !== files[path] && actual !== lineFeeds?.get(path)) return false;
    }
  }
  return offset === raw.length;
}

/** Never try to reconstruct a missing exit fingerprint from a later checkout. */
export function verifyRunSave(db: Database.Database, sessionId: string, parent: string, head: string,
  contents: Record<string, string>, lineFeeds?: ReadonlyMap<string, string>) {
  if (!oid.test(head) || !oid.test(parent)) return;
  const proof = db.prepare(`SELECT p.digest FROM session_run_save_proofs p
    JOIN session_run_git_result g ON g.session_id=p.session_id AND g.git_head=? AND g.git_dirty=1
    JOIN session_run_git_lines l ON l.session_id=p.session_id AND l.mixed=0
    WHERE p.session_id=? AND p.verified_digest IS NULL
      AND (SELECT count(*) FROM session_run_saves WHERE session_id=p.session_id)=1`).pluck().get(parent, sessionId);
  if (typeof proof !== 'string' || proof !== fingerprint(sessionId, parent, contents)) return;
  const source = checkout(db, sessionId, parent);
  if (!source || !matchesCommit(source.path, parent, head, contents, lineFeeds)) return;
  db.prepare('UPDATE session_run_save_proofs SET verified_digest=? WHERE session_id=? AND digest=? AND verified_digest IS NULL')
    .run(digest(head + proof), sessionId, proof);
}

/** Historical evidence only. Reading a round report never touches a checkout or starts Git. */
export function exactRunSave(db: Database.Database, sessionId: string, head: string): boolean {
  try {
    if (!oid.test(head)) return false;
    const row = db.prepare(`SELECT p.digest, p.verified_digest, v.parent, v.contents_json FROM session_run_save_proofs p
      JOIN session_run_saves v ON v.session_id=p.session_id AND v.follows_run=1
      JOIN session_run_git_result g ON g.session_id=p.session_id AND g.git_head=v.parent AND g.git_dirty=1
        AND g.git_scope='card-worktree' AND g.preexisting_changes=0
      JOIN session_run_evidence e ON e.session_id=p.session_id AND e.git_head=g.git_head AND e.git_dirty=0 AND e.git_scope=g.git_scope
      WHERE p.session_id=? AND v.head=? AND p.verified_digest IS NOT NULL AND length(v.contents_json) <= 65536`)
      .get(sessionId, head) as { digest: string; verified_digest: string; parent: string; contents_json: string } | undefined;
    return !!row && row.verified_digest === digest(head + row.digest)
      && row.digest === fingerprint(sessionId, row.parent, JSON.parse(row.contents_json));
  } catch { return false; }
}
