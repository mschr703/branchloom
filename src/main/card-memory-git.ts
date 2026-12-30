import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { CARD_MEMORY_STALE, type GitMemoryReview } from '../shared/card-memory';
import { inspectMemoryCommit } from './memory-git-source';
import type { StudioStore } from './store';
import { git, gitEnvironment, gitOptions, oid, verifiedCardWorktree } from './worktree-inspection';

const identify = ['rev-parse', '--show-toplevel', '--show-prefix', '--path-format=absolute', '--git-common-dir', 'HEAD'];
const pathKey = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
const canonical = (path: string) => pathKey(realpathSync.native(path));

function checkout(output: string, cwd: string) {
  const [root, prefix, common, head, extra] = output.replace(/\r?\n$/, '').split(/\r?\n/);
  if (!root || !common || !head || !oid.test(head) || extra !== undefined || prefix === undefined
    || /[\u0000\r\n\uFFFD]/.test(prefix) || prefix.split('/').some(part => part === '..' || part === '.')
    || canonical(join(root, prefix)) !== canonical(cwd)) throw new Error(CARD_MEMORY_STALE);
  return { root: canonical(root), prefix, common: canonical(common), head };
}

type Checkout = ReturnType<typeof checkout>;
export interface MemoryGitInspection {
  /** Never crosses IPC. Only the digest of this binding enters a selection. */
  target: Checkout | null;
  reviews: Map<string, GitMemoryReview>;
}

/** Preview never creates a worktree. A new one must start at the observed project commit. */
export async function inspectCardMemoryGit(store: StudioStore, cardId: string, useWorktree: boolean,
  noteIds: readonly string[]): Promise<MemoryGitInspection | undefined> {
  const { projectId } = store.card(cardId);
  const citation = store.db.prepare('SELECT commit_hash AS commitId, repository FROM memory_git_sources WHERE project_id=? AND note_id=?');
  const reviews = new Map<string, GitMemoryReview>();
  const repositories = new Map<string, string>();
  for (const id of noteIds) {
    const row = citation.get(projectId, id) as { commitId: string; repository: string } | undefined;
    if (!row || !oid.test(row.commitId)) continue;
    reviews.set(id, { commit: row.commitId, state: 'unavailable', head: null });
    repositories.set(id, pathKey(row.repository));
  }
  if (!reviews.size) return;
  const deadline = Date.now() + 8_000;
  try {
    const projectPath = store.project(projectId).path;
    const project = checkout(await git(projectPath, identify, deadline), projectPath);
    const record = useWorktree ? store.cardWorktree(cardId) : null;
    let target = project;
    if (record) {
      if (record.projectId !== projectId) throw new Error(CARD_MEMORY_STALE);
      const root = await verifiedCardWorktree(store, record, project.root, project.common, deadline);
      const cwd = join(root, project.prefix);
      target = checkout(await git(cwd, identify, deadline), cwd);
      if (target.root !== canonical(root) || target.common !== project.common || target.prefix !== project.prefix)
        throw new Error(CARD_MEMORY_STALE);
    }
    const compared = new Map<string, GitMemoryReview>();
    for (const [id, { commit }] of reviews) {
      if (repositories.get(id) !== project.root) {
        reviews.set(id, { commit, state: 'repository-changed', head: null });
        continue;
      }
      const cached = compared.get(commit);
      if (cached) { reviews.set(id, cached); continue; }
      // An oversized citation must not suppress a different, verifiable note.
      const state = await inspectMemoryCommit(target.root, commit, target.head, deadline).catch(() => 'unavailable' as const);
      if (state !== 'unavailable') {
        const review = { commit, state, head: target.head };
        compared.set(commit, review);
        reviews.set(id, review);
      }
    }
    if (useWorktree && !record) {
      const base = join(canonical(store.appDataDirectory), relative(store.appDataDirectory, store.worktreeBase));
      target = { ...project, root: pathKey(join(base, projectId, cardId)) };
    }
    return { reviews, target };
  } catch {
    // No ambiguous checkout, timeout or Git failure may silently downgrade a citation.
    for (const [id, { commit }] of reviews) reviews.set(id, { commit, state: 'unavailable', head: null });
    return { reviews, target: null };
  }
}

/** Close the async review / checkout preparation window before reserving a session. */
export function assertMemoryCheckout(expected: Checkout, cwd: string, observedHead: string | null) {
  try {
    if (observedHead !== expected.head) throw new Error(CARD_MEMORY_STALE);
    const output = execFileSync('git', [...gitOptions, ...identify], { cwd, windowsHide: true,
      encoding: 'utf8', env: gitEnvironment(), timeout: 10_000, maxBuffer: 32_768, stdio: ['ignore', 'pipe', 'ignore'] });
    const actual = checkout(output, cwd);
    if (actual.head === expected.head && actual.common === expected.common &&
      actual.root === expected.root && actual.prefix === expected.prefix) return;
  } catch { /* Do not expose Git diagnostics, checkout paths or environment. */ }
  throw new Error(CARD_MEMORY_STALE);
}
