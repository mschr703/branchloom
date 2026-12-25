import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { LeftIntegration } from '../shared/divergent-integration';
import { ignoredFiles, madeByGit, takeAway } from './divergent-integration';
import { worktreeRepositoryKey } from './git-worktree';
import type { StudioStore } from './store';

interface Folder { name: string; item_id: number; card_id: string; path: string; branch: string; adopted: boolean }

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, encoding: 'utf8', timeout: 30_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } });
  if (result.error || result.status !== 0) throw new Error('Git could not read the integration folder.');
  return result.stdout.trimEnd();
}

/** Folders in which this card was joined with the project once. The one that is still needed for an answer is not among them. */
function folders(store: StudioStore, cardId: string): Folder[] {
  const base = join(store.worktreeBase, store.card(cardId).projectId);
  let parent: string, entries;
  try { parent = realpathSync(base); entries = readdirSync(parent, { withFileTypes: true }); } catch { return []; }
  const row = store.db.prepare(`SELECT d.path, i.state FROM divergent_integration_attempts d JOIN integration_items i ON i.id = d.item_id WHERE d.card_id = ?`)
    .get(cardId) as { path: string; state: string } | undefined;
  return entries.flatMap(entry => {
    const [, id, card] = /^integration-(\d+)-(.+)$/u.exec(entry.name) ?? [], path = join(parent, entry.name);
    // A link in this place is nothing that Branchloom made.
    if (!id || card !== cardId || !entry.isDirectory() || (row?.path === path && row.state !== 'integrated')) return [];
    return [{ name: entry.name, item_id: Number(id), card_id: cardId, path, branch: `branchloom/${entry.name}`, adopted: row?.path === path }];
  });
}

function look(store: StudioStore, folder: Folder): LeftIntegration {
  const { name, path } = folder, project = store.project(store.card(folder.card_id).projectId).path;
  try {
    if (worktreeRepositoryKey(path) !== worktreeRepositoryKey(project) || git(path, 'symbolic-ref', '--quiet', 'HEAD') !== `refs/heads/${folder.branch}`) throw new Error();
    const target = git(project, 'rev-parse', 'HEAD'), card = store.cardWorktree(folder.card_id);
    let source = target;
    // The card itself may have been cleaned up already. Then only what is in the project counts as saved.
    if (card) try { source = git(project, 'rev-parse', '--verify', `refs/heads/${card.branch}`); } catch { /* It has no branch any more. */ }
    const files = ignoredFiles(path);
    if (madeByGit(path, { target, source })) return { name, files, ownWork: false,
      seen: createHash('sha256').update(JSON.stringify([name, git(path, 'rev-parse', 'HEAD'), files])).digest('hex') };
  } catch { /* What Git cannot explain may be somebody's work. */ }
  return { name, files: [], ownWork: true, seen: '' };
}

/** What is still lying around from joining this card. A folder that Git can make again at any time goes right here. */
export function leftIntegrations(store: StudioStore, cardId: string): LeftIntegration[] {
  return folders(store, cardId).flatMap(folder => {
    const left = look(store, folder);
    if (left.ownWork || left.files.length) return [left];
    // The folder of the last adoption is taken away together with its record.
    if (!folder.adopted) try { takeAway(store, folder); } catch { /* A program still uses it. The next look tries it again. */ }
    return [];
  });
}

const find = (store: StudioStore, cardId: string, name: string) => folders(store, cardId).find(folder => folder.name === name);

export function leftIntegrationPath(store: StudioStore, input: { cardId: string; name: string }): string {
  const folder = find(store, input.cardId, input.name);
  if (!folder) throw new Error('The assigned integration worktree is unavailable.');
  return folder.path;
}

/** A person saw which ignored files go with the folder. Anything else in it keeps the folder, and so does a file that came later. */
export function removeLeftIntegration(store: StudioStore, input: { cardId: string; name: string; seen: string }): boolean {
  const folder = find(store, input.cardId, input.name), left = folder && look(store, folder);
  if (!folder || !left || left.ownWork || left.seen !== input.seen) return false;
  takeAway(store, folder);
  if (folder.adopted) store.db.prepare('DELETE FROM divergent_integration_attempts WHERE card_id = ?').run(folder.card_id);
  return true;
}
