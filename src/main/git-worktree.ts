import { gitPathOptions, requireCompleteGitPaths } from './git-long-paths';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { WORKTREE_REPOSITORY_REQUIRED } from '../shared/project-git-setup';
import type { WorktreeReview } from '../shared/types';
import type { WorktreeCleanupPreview } from '../shared/worktree-cleanup';
import { cardMergeRow, committedConflicts } from './card-merge';
import { cardBase, requireAnswer, writeSetting } from './git-defaults';
import { changesBetween, moveForward, OPEN_OVERLAP, openFiles, overlap, projectStamp, undecided, type OpenFile } from './open-project-files';
import { standingOf, type Standing } from './project-git';
import { historyMayChange, remembered } from './remembered';
import type { CardWorktree, StudioStore } from './store';
import { applyFolderExtras, checkoutChoice, checkoutReceipt, standingExtras, withoutLinks } from './worktree-extras';
import { createCheckout } from './worktree-space';
import { disabledHooks, localGitEnvironment } from './worktree-inspection';
import { finishRemoval, folderIsBack, removedFolder } from './worktree-removal';

const QUESTION_MS = 30_000;
function git(cwd: string, args: string[], timeout = QUESTION_MS, env: NodeJS.ProcessEnv = localGitEnvironment()): string {
  const result = spawnSync('git', [...gitPathOptions, '-c', disabledHooks, ...args], {
    cwd,
    encoding: 'utf8',
    timeout,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true,
    env,
  });
  requireCompleteGitPaths(args, result.stderr);
  // A question can be asked again. Whoever changes something first looks what came of it.
  if (timeout === QUESTION_MS) requireAnswer(result.error);
  if (result.error || result.status !== 0) {
    const detail = String(result.stderr || result.error?.message || 'Git-Aufruf fehlgeschlagen').trim().slice(0, 500);
    throw new Error(`Git-Worktree: ${detail}`);
  }
  return result.stdout.trimEnd();
}

function within(parent: string, child: string): boolean {
  const part = relative(parent, child);
  return part === '' || (part !== '..' && !part.startsWith(`..\\`) && !part.startsWith('../') && !isAbsolute(part));
}

function gitRoot(path: string): string {
  try { return realpathSync(git(path, ['rev-parse', '--show-toplevel'])); }
  catch { throw new Error(WORKTREE_REPOSITORY_REQUIRED); }
}

/** Where a folder belongs and what it stands on. If Git refuses, the single questions say why. */
function standingIn(path: string): Standing {
  try { return standingOf(path); }
  catch (error) { gitRoot(path); git(path, ['rev-parse', '--verify', 'HEAD']); throw error; }
}

/** Stable identity across multiple project subfolders and checkouts of one repository. */
export const worktreeRepositoryKey = (path: string): string => repositoryKey(git(path, ['rev-parse', '--path-format=absolute', '--git-common-dir']));
/** The same for whoever has asked Git for the common directory already. */
export function repositoryKey(commonDirectory: string): string {
  const directory = realpathSync.native(commonDirectory);
  return process.platform === 'win32' ? directory.toLowerCase() : directory;
}

export function sameDirectory(first: string, second: string): boolean {
  const left = statSync(first, { bigint: true });
  const right = statSync(second, { bigint: true });
  // Git can emit an 8.3 Windows path for one checkout and a long path for
  // another. File identity is more reliable than comparing their spellings.
  if (left.ino !== 0n && right.ino !== 0n) return left.dev === right.dev && left.ino === right.ino;
  const a = realpathSync.native(first);
  const b = realpathSync.native(second);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function verifyExisting(record: CardWorktree, project: Standing, expectedPath: string): Standing {
  if (record.branch !== 'jarvis/card-' + record.cardId || !lstatSync(join(expectedPath, '..')).isDirectory() ||
      !lstatSync(join(expectedPath, '..', '..')).isDirectory()) throw new Error('Der Worktree-Speicherort oder der Karten-Branch wurde geändert.');
  if (!existsSync(record.path) || lstatSync(record.path).isSymbolicLink() || !statSync(record.path).isDirectory()) throw new Error('Der gespeicherte Worktree fehlt oder wurde ersetzt. Keine Dateien wurden gelöscht.');
  if (!sameDirectory(record.sourceRoot, project.root) || !sameDirectory(record.path, expectedPath)) throw new Error('Der gespeicherte Worktree gehört nicht mehr zu diesem Projekt.');
  const folder = standingIn(record.path);
  if (!sameDirectory(folder.root, record.path) || !sameDirectory(folder.commonDir, project.commonDir)) throw new Error('Der Worktree gehört zu einem anderen Git-Repository.');
  if (folder.branch !== record.branch) throw new Error('Der Worktree steht nicht mehr auf seinem Karten-Branch.');
  return folder;
}

/** Read only. A workflow must not move cards before Git can supply their starting files. */
export function requireWorktreeRepository(path: string): void {
  standingIn(path);
}

/** Create or reuse an isolated, per-card checkout. Never remove a worktree or reset its branch. */
export function ensureCardWorktree(store: StudioStore, cardId: string): { path: string; cwd: string; branch: string } {
  const card = store.card(cardId);
  const project = store.project(card.projectId);
  const standing = standingIn(project.path), sourceRoot = realpathSync(standing.root);
  if (![project.id, card.id].every(id => /^[a-zA-Z0-9_-]+$/.test(id))) throw new Error('Ungültiger Worktree-Speicherort.');
  const parent = join(store.worktreeBase, project.id);
  if (within(sourceRoot, parent)) throw new Error('Der Worktree-Speicherort liegt im Projekt-Repository.');
  // Never create a checkout (or even a project directory) through a redirected profile folder.
  for (const dir of [store.worktreeBase, parent]) {
    mkdirSync(dir, { recursive: true });
    if (!lstatSync(dir).isDirectory()) throw new Error('Der Worktree-Speicherort wurde durch eine Verknüpfung ersetzt.');
  }
  if (within(sourceRoot, realpathSync(parent))) throw new Error('Der Worktree-Speicherort verweist ins Projekt-Repository.');
  const path = join(parent, card.id);
  const branch = `jarvis/card-${card.id}`;
  const old = store.cardWorktree(card.id);
  if (old && (old.projectId !== project.id || old.cardId !== card.id || old.branch !== branch || old.path !== path))
    throw new Error('Der gespeicherte Worktree gehört nicht mehr zu dieser Karte.');
  const create = (kept = false) => {
    const choice = checkoutChoice(store, sourceRoot);
    const size = createCheckout({ ...choice, root: sourceRoot, path, branch, kept,
      commit: kept ? branch : cardBase(store, project.id, card.id)?.commit ?? standing.head });
    writeSetting(store, checkoutReceipt(cardId), size.bytes + choice.extras);
  };
  if (old && removedFolder(store, old) && finishRemoval(store, old) === 'removed') {
    if (!sameDirectory(old.sourceRoot, sourceRoot)) throw new Error('Der gespeicherte Worktree gehört nicht mehr zu diesem Projekt.');
    // Branchloom removed this folder and kept its branch. A branch deleted since then starts anew.
    const kept = spawnSync('git', ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: sourceRoot, env: localGitEnvironment(), windowsHide: true }).status === 0;
    create(kept);
    verifyExisting(old, standing, path);
    // sameDirectory accepts drive-case and 8.3 aliases. The link receipt and the saved
    // checkout must use the same verified spelling for a later merge abort.
    if (old.sourceRoot !== sourceRoot) {
      const updated = store.db.prepare(`UPDATE card_worktrees SET source_root = ?
        WHERE card_id = ? AND project_id = ? AND source_root = ? AND path = ? AND branch = ? AND created_at = ?`)
        .run(sourceRoot, cardId, project.id, old.sourceRoot, path, branch, old.createdAt);
      if (updated.changes !== 1) throw new Error('Der gespeicherte Worktree gehört nicht mehr zu dieser Karte.');
    }
    applyFolderExtras(store, { cardId, sourceRoot, path });
    folderIsBack(store, cardId);
  } else if (old) verifyExisting(old, standing, path);
  else if (existsSync(path)) {
    if (lstatSync(path).isSymbolicLink()) throw new Error('Der Worktree-Pfad ist ein symbolischer Link.');
    // Recovery if Git completed checkout but the app stopped before recording it.
    const folder = verifyExisting({ cardId, projectId: project.id, sourceRoot, path, branch, createdAt: '' }, standing, path);
    if (!existsSync(folder.index) || openFiles(path).length)
      throw new Error('Die Einrichtung des Arbeitsordners wurde unterbrochen. Prüfe den Ordner. Alle Änderungen bleiben erhalten.');
    applyFolderExtras(store, { cardId, sourceRoot, path });
    store.saveCardWorktree({ cardId, projectId: project.id, sourceRoot, path, branch });
  } else {
    // Checked again right before use. A commit instead of a name gives the card branch no upstream,
    // so a plain push cannot reach the base branch.
    // Generated UUID path and branch, argument array, no shell and no -B/--force.
    // A failed checkout is left untouched so valuable partial files are not lost.
    create();
    verifyExisting({ cardId, projectId: project.id, sourceRoot, path, branch, createdAt: '' }, standing, path);
    // Saved only afterwards, so an interrupted folder is completed at the next start.
    applyFolderExtras(store, { cardId, sourceRoot, path });
    store.saveCardWorktree({ cardId, projectId: project.id, sourceRoot, path, branch });
  }
  // Git reports the repository-relative prefix regardless of whether Windows
  // spelled the project path with its 8.3 alias or its long directory name.
  const subdirectory = git(project.path, ['rev-parse', '--show-prefix']).replace(/[/\\]+$/, '');
  const cwd = join(path, subdirectory);
  if (!within(path, cwd) || !existsSync(cwd) || !statSync(cwd).isDirectory()) throw new Error('Das Projekt-Unterverzeichnis fehlt im Worktree.');
  const realCwd = realpathSync(cwd);
  if (!within(realpathSync(path), realCwd)) throw new Error('Das Projekt-Unterverzeichnis verweist aus dem Worktree hinaus.');
  return { path, cwd: realCwd, branch };
}

/** One look at the folder of a card and at its project. It only counts for this moment. Whoever is about to write looks again. */
export interface CardLook { stamp: string; review: WorktreeReview; project: Standing; folder: Standing; /** Open files in the project folder. */ open: OpenFile[] }

/** Read only: missing worktrees are not silently created by opening a card. */
export const reviewCardWorktree = (store: StudioStore, cardId: string): WorktreeReview | null => lookAtCard(store, cardId)?.review ?? null;
/** The same with what Git said along the way, so that nobody has to ask again for the same moment. */
export function lookAtCard(store: StudioStore, cardId: string): CardLook | null {
  const record = store.cardWorktree(cardId);
  if (!record || removedFolder(store, record)) { store.card(cardId); return null; }
  const projectPath = store.project(record.projectId).path, project = standingIn(projectPath), targetPath = realpathSync(project.root);
  const folder = verifyExisting(record, project, join(store.worktreeBase, record.projectId, cardId));
  const { head: sourceHead } = folder, { head: targetHead, branch: targetBranch } = project;
  const sourceStatusText = git(record.path, ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=true', 'status', '--porcelain=v1', '--untracked-files=all']);
  const open = openFiles(targetPath);
  const sourceStatus = sourceStatusText ? sourceStatusText.split(/\r?\n/).slice(0, 100) : [];
  const targetStatus = open.slice(0, 100).map(({ state, path }) => `${state} ${path}`);
  // Files that Git does not know yet are not part of this comparison.
  const uncommittedStat = sourceStatus.some(line => !line.startsWith('?? ')) ? git(record.path, ['diff', 'HEAD', '--no-ext-diff', '--no-textconv', '--stat']).slice(0, 6000) : '';
  const both = <T>(question: string, ask: () => T) => remembered(project.commonDir, question, [targetHead, sourceHead], ask);
  // Show the history the person sees, even when Git substitutes an object.
  // Never authorize a merge on that basis. Checkout, tests and writes keep the original objects.
  const { GIT_NO_REPLACE_OBJECTS: _ignoreReplacements, ...history } = localGitEnvironment();
  const [behind = 0, ahead = 0] = both('counts', () => git(targetPath, ['rev-list', '--left-right', '--count', `${targetHead}...${sourceHead}`, '--'], QUESTION_MS, history).trim().split(/\s+/).map(Number));
  let committedStat = '';
  try { committedStat = both('stat', () => git(targetPath, ['diff', '--no-ext-diff', '--no-textconv', '--stat', `${targetHead}...${sourceHead}`, '--']).slice(0, 6000)); }
  catch { /* No common base; merge is blocked below. */ }
  const blockers: string[] = [];
  if (historyMayChange(project.commonDir) && git(targetPath, ['for-each-ref', '--count=1', '--format=%(refname)', 'refs/replace/']))
    blockers.push('Git verwendet Ersatzobjekte. Prüfe die Projekthistorie vor der Übernahme.');
  if (!targetBranch) blockers.push('Ziel-Checkout hat keinen aktiven Branch.');
  if (sourceStatusText) blockers.push('Worktree hat nicht committete Änderungen.');
  if (sourceHead === targetHead) blockers.push('Keine neuen Commits im Worktree.');
  const merge = cardMergeRow(store.db, cardId);
  if (merge && committedConflicts(record.path, merge)) blockers.push('In dieser Karte ist noch ein Git-Konflikt offen.');
  if (behind > 0) blockers.push('Branches sind auseinander gelaufen; nur Fast-Forward ist erlaubt.');
  const running = store.db.prepare(`SELECT s.card_id, s.worktree_path, p.path AS project_path FROM sessions s
    JOIN projects p ON p.id = s.project_id WHERE s.state = 'running' AND (s.card_id = ? OR s.worktree_path IS NULL)`)
    .all(cardId) as Array<{ card_id: string; worktree_path: string | null; project_path: string }>;
  if (running.some((session) => {
    if (session.card_id === cardId) return true;
    if (session.worktree_path) return false;
    if (session.project_path === projectPath) return true;
    try { return sameDirectory(gitRoot(session.project_path), targetPath); }
    catch { return false; }
  }))
    blockers.push('Auf dieser Karte oder im Ziel-Checkout läuft noch ein Agent.');
  let mergeHead: string | undefined;
  for (const [checkout, { gitDir: gitDirectory }, label] of [[targetPath, project, 'Ziel-Checkout'], [record.path, folder, 'Worktree']] as const) {
    for (const marker of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'index.lock']) {
      if (existsSync(join(gitDirectory, marker)) || (checkout === targetPath && undecided(open))) { blockers.push(`Im ${label} läuft bereits ein Git-Vorgang.`); break; }
    }
    if (checkout === record.path && existsSync(join(gitDirectory, 'MERGE_HEAD')))
      mergeHead = /^([a-f0-9]{40,64})\s*$/.exec(readFileSync(join(gitDirectory, 'MERGE_HEAD'), 'utf8'))?.[1];
  }
  // What the card brings along, also if the project went on since then. The joined result is looked at once more by itself.
  let inTheWay: string[] = [];
  try { inTheWay = overlap(targetPath, open, both('changes since the fork', () => changesBetween(targetPath, targetHead, sourceHead, true))); }
  catch (error) { if (behind === 0) throw error; /* No common base. */ }
  if (inTheWay.length) blockers.push(OPEN_OVERLAP);
  const stamp = projectStamp(targetPath, open);
  const previewToken = createHash('sha256').update(JSON.stringify([cardId, record.branch, sourceHead, targetBranch, targetHead, stamp])).digest('hex');
  return { project, folder, open, stamp,
    review: { cardId, path: record.path, branch: record.branch, targetPath, targetBranch, sourceHead, targetHead, sourceStatus, targetStatus, overlap: inTheWay, uncommittedStat, committedStat, ahead, behind, canFastForward: blockers.length === 0 && ahead > 0, blockers, previewToken, ...(mergeHead && { mergeHead }) } };
}

export function assertCleanWorktreeBase(path: string): void {
  if (git(gitRoot(path), ['-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '--untracked-files=all']))
    throw new Error('Ein neuer Worktree würde lokale Änderungen nicht enthalten. Prüfe zuerst den Projektstand.');
}

/** Return only an already saved checkout that still belongs to this project and card. */
export function verifiedCardWorktreePath(store: StudioStore, input: { projectId: string; cardId: string }): string | null {
  const card = store.card(input.cardId);
  if (card.projectId !== input.projectId) throw new Error('Die Karte gehört nicht zum gewählten Projekt.');
  const record = store.cardWorktree(card.id);
  if (!record || removedFolder(store, record)) return null;
  if (record.projectId !== input.projectId) throw new Error('Der gespeicherte Worktree gehört zu einem anderen Projekt.');
  verifyExisting(record, standingIn(store.project(input.projectId).path), join(store.worktreeBase, input.projectId, card.id));
  return realpathSync(record.path);
}

/** A fresh, read-only inventory for future cleanup. Never deletes user files or Git refs. */
export function previewCardWorktreeCleanup(store: StudioStore, cardId: string): WorktreeCleanupPreview | null {
  const card = store.card(cardId);
  const record = store.cardWorktree(cardId);
  if (!record || removedFolder(store, record)) return null;
  if (record.projectId !== card.projectId) throw new Error('Der gespeicherte Worktree gehört zu einem anderen Projekt.');
  const review = reviewCardWorktree(store, cardId);
  if (!review) return null;
  const extras = standingExtras(store, cardId, record.path);
  const ignoredFilesPresent = git(record.path, ['-c', 'core.fsmonitor=false', 'ls-files', '--others', '--ignored', '--exclude-standard', '-z', ...withoutLinks(extras.links)])
    .split('\0').some(file => file && !extras.copies.has(file));
  const ancestor = spawnSync('git', ['merge-base', '--is-ancestor', review.sourceHead, review.targetHead], {
    cwd: review.targetPath, timeout: 30_000, maxBuffer: 256 * 1024, windowsHide: true,
    env: localGitEnvironment(),
  });
  if (ancestor.error || (ancestor.status !== 0 && ancestor.status !== 1)) throw new Error('Git konnte die Übernahme des Worktree-Commits nicht belegen.');
  const mergedIntoTarget = ancestor.status === 0;
  const activeSession = Boolean(store.activeSessionForProject(card.projectId));
  const blockers: string[] = [];
  const base = realpathSync(store.worktreeBase);
  const checkout = realpathSync(record.path);
  if (lstatSync(store.worktreeBase).isSymbolicLink() || !within(base, checkout) || within(realpathSync(review.targetPath), checkout)
    || lstatSync(join(store.worktreeBase, record.projectId)).isSymbolicLink()) blockers.push('Der Checkout liegt nicht sicher im vorgesehenen App-Datenordner.');
  if (!review.targetBranch) blockers.push('Der Ziel-Checkout hat keinen aktiven Branch.');
  // A normal porcelain status omits ignored files, so both checks are required.
  if (review.sourceStatus.length) blockers.push('Der Worktree enthält nicht committete oder unversionierte Dateien.');
  if (ignoredFilesPresent) blockers.push('Der Worktree enthält ignorierte Dateien.');
  if (review.targetStatus.length) blockers.push('Der Ziel-Checkout enthält nicht committete oder unversionierte Dateien.');
  if (!mergedIntoTarget) blockers.push('Der Worktree-Commit ist im Ziel-Checkout nicht enthalten.');
  if (activeSession) blockers.push('In diesem Projekt läuft noch ein Agent.');
  return {
    cardId, path: record.path, branch: record.branch, targetPath: review.targetPath, targetBranch: review.targetBranch,
    sourceHead: review.sourceHead, targetHead: review.targetHead, sourceClean: review.sourceStatus.length === 0,
    targetClean: review.targetStatus.length === 0, ignoredFilesPresent, mergedIntoTarget, activeSession,
    blockers, checkedAt: new Date().toISOString(),
  };
}

/** Local integration uses only fast-forward merges after the caller's evidence gates. No reset, force, delete or conflict resolution. */
export function mergeCardWorktree(store: StudioStore, input: { cardId: string; previewToken: string; confirm: boolean }): void {
  if (input.confirm !== true) throw new Error('Der Merge braucht eine ausdrückliche Bestätigung.');
  if (typeof input.previewToken !== 'string' || !/^[a-f0-9]{64}$/.test(input.previewToken)) throw new Error('Ungültige Merge-Vorschau.');
  const look = lookAtCard(store, input.cardId), review = look?.review;
  if (!look || !review) throw new Error('Für diese Karte ist kein Worktree angelegt.');
  if (review.previewToken !== input.previewToken) throw new Error('Der Projektstand hat sich seit der Vorschau geändert. Bitte erneut prüfen.');
  if (!review.canFastForward) throw new Error(`Fast-Forward nicht möglich: ${review.blockers.join(' ')}`);
  moveForward(review.targetPath, review.targetHead, review.sourceHead, args =>
    git(review.targetPath, ['-c', 'core.fsmonitor=false', ...args], 120_000), undefined,
    { branch: review.targetBranch!, stamp: look.stamp });
  const after = standingIn(review.targetPath);
  if (after.head !== review.sourceHead || after.branch !== review.targetBranch) throw new Error('Git meldete einen Merge, aber der Ziel-Commit weicht ab. Bitte den Checkout prüfen.');
}
