import { gitPathOptions, requireCompleteGitPaths } from './git-long-paths';
import { checkStagedPaths, snapshotDiff } from './git-delete-check';
import { spawnSync } from 'node:child_process';
import type { SaveCardWork, SavedCardWork } from '../shared/integration-queue';
import { mayHoldSecrets } from '../shared/worktree-extras';
import { forgetCardMerge, recoverCardMerge } from './card-merge-steps';
import { cardContent, cardSaveSnapshot, MAX_NEW_FILES } from './diff-review';
import { withoutHooks } from './divergent-integration';
import { filesInFolder } from './finished-work';
import { latestRunEnd } from './latest-run';
import { requireExitedTerminal } from './local-launch-observations';
import { cardSessionOccupied } from './local-session-occupancy';
import { assertProjectCanStart } from './project-pause';
import { beforeSaves, recordRunSave, savedContents } from './run-saves';
import type { StudioStore } from './store';
import { appliedExtras } from './worktree-extras';

const RUNNING = 'Auf dieser Karte oder im Ziel-Checkout läuft noch ein Agent.';

function git(cwd: string, args: string[], answers: readonly number[] = [0]): { output: string; status: number } {
  const result = spawnSync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', ...args], { cwd, encoding: 'utf8', windowsHide: true, timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  requireCompleteGitPaths(args, result.stderr);
  if (result.error || !answers.includes(result.status ?? -1))
    throw new Error(`Git-Worktree: ${String(result.stderr || result.error?.message || 'Git-Aufruf fehlgeschlagen').trim().slice(0, 500)}`);
  return { output: args.includes('-z') ? result.stdout : result.stdout.trim(), status: result.status! };
}

/** The title of the card on one line, as Git expects it. */
const subject = (title: string) => title.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 200) || 'Card changes';

/**
 * Commits everything a card changed on its own branch, because an agent often may not do that and stops with open files.
 * No agent gets more rights by it, and the project stays as it is. `fingerprint` names the comparison somebody looked at. Nothing
 * else is saved then. Without one nobody looked, so a file that may hold credentials waits for a person.
 */
export function saveCardWork(store: StudioStore, { cardId, fingerprint }: SaveCardWork,
  picked?: { sessionId: string; fingerprint: string }): SavedCardWork {
  const card = store.card(cardId);
  if (card.archivedAt) throw new Error('Archived cards cannot be queued for integration.');
  assertProjectCanStart(store, card.projectId);
  requireExitedTerminal(store.db, card.projectId, cardId);
  recoverCardMerge(store, cardId);
  const before = cardSaveSnapshot(store, cardId);
  if (!before) throw new Error('A saved worktree with new commits and an active target branch is required.');
  const { review } = before;
  const { path, sourceHead } = review, { files, untracked, open, merge } = before.preview;
  // The batch picker saw an unsaved result, not the contents of its patch. This check can only restrict a save.
  if (picked && (!open || picked.fingerprint !== before.preview.fingerprint ||
    picked.sessionId !== store.latestSession(cardId)?.id)) throw Error('Die offene Kartenfassung hat sich geändert.');
  const unchanged = { saved: false, head: sourceHead, same: fingerprint === undefined || before.preview.fingerprint === fingerprint };
  if (!open || !unchanged.same) return unchanged;

  // A merge of the project into this card is exactly what is saved here.
  const busy = review.blockers.find(reason => reason === RUNNING || (!merge && reason.startsWith('Im Worktree läuft')));
  if (busy || cardSessionOccupied(store.db, cardId)) throw new Error(busy ?? RUNNING);
  // After a stopped run only a person can say that the work is good as it is, so it takes a comparison somebody looked at.
  const end = latestRunEnd(store, cardId, path);
  if (!end || (end !== 'finished' && fingerprint === undefined)) throw new Error('The latest card run must finish successfully in its saved worktree.');
  if (merge?.open.length || files.some(file => file.status === 'conflict')) throw new Error('In dieser Karte ist noch ein Git-Konflikt offen.');
  if (untracked.count > MAX_NEW_FILES) throw new Error(`Hier liegen ${untracked.count} neue Dateien. Meist fehlt dann ein Ordner wie node_modules in .gitignore.`);
  if (untracked.count) throw new Error(`„${untracked.paths[0]}“ lässt sich nicht mit übernehmen. Verschiebe oder lösche es im Arbeitsordner der Karte.`);
  const given = appliedExtras(store, cardId), extras = new Set([...given.copies, ...given.links].map(item => item.path));
  const added = files.filter(file => file.status === 'added').map(file => file.path);
  const extra = added.find(file => extras.has(file));
  if (extra) throw new Error(`„${extra}“ gehört nur auf dieses Gerät, steht aber nicht mehr in .gitignore. Trage es dort wieder ein.`);
  const secret = fingerprint === undefined && added.find(mayHoldSecrets);
  if (secret) throw new Error(`„${secret}“ kann Zugangsdaten enthalten. Sieh dir die Änderungen an und übernimm die Karte selbst.`);

  if (process.platform === 'win32' && !merge)
    checkStagedPaths(path, git(path, [...snapshotDiff, sourceHead, '--']).output);
  withoutHooks(options => {
    git(path, [...options, 'add', '--sparse', '--all', '--', '.']);
    if (process.platform === 'win32') {
      const changes = git(path, [...snapshotDiff, '--cached', sourceHead, '--']).output;
      checkStagedPaths(path, changes);
      if (!merge && !changes) return;
    } else if (!merge && !git(path, ['diff', '--cached', '--quiet'], [0, 1]).status) return;
    // Without a name in Git nobody could commit, but this commit is made by Branchloom anyway.
    let author: string[] = [];
    try { git(path, ['var', 'GIT_AUTHOR_IDENT']); git(path, ['var', 'GIT_COMMITTER_IDENT']); }
    catch { author = ['-c', 'user.name=Branchloom', '-c', 'user.email=integration@branchloom.invalid']; }
    git(path, [...options, ...author, 'commit', '--quiet', '-m', merge ? `Merge ${merge.branch} into ${subject(card.title)}` : subject(card.title)]);
  });
  if (merge) forgetCardMerge(store, cardId);
  const head = git(path, ['rev-parse', '--verify', 'HEAD']).output;
  if (head === sourceHead) return unchanged;
  const run = store.latestSession(cardId);
  if (run) {
    const names = (from: string) => git(path, ['diff', '--name-only', '--no-renames', '--no-ext-diff', '-z', from, head]).output.split('\0').filter(Boolean);
    const changed = names(sourceHead), base = beforeSaves(store.db, sourceHead);
    const now = new Set(changed), earlier = savedContents(store.db, sourceHead);
    const known = new Map([...earlier].filter(([file]) => !now.has(file)));
    const files = base === sourceHead ? changed : names(base);
    const lineFeeds = new Map<string, string>();
    const contents = filesInFolder(path, files, known, lineFeeds);
    recordRunSave(store.db, { sessionId: run.id, parent: sourceHead, head, merge: !!merge, contents, lineFeeds });
  }
  // Somebody may have written into the folder in this very moment. Then the comparison has to be looked at again.
  return { saved: true, head, same: cardContent(store, cardId)?.content === before.content };
}
