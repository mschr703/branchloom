import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { FULL_CARD_DIFF, type CardDiffView, type DiffPicture, type ExpandCardDiff, type ExpandedCardDiff } from '../shared/diff-review';
import type { TakeBackCard, TakeBackLook, TakeBackStop, TakeBackTest, TakeBackWay } from '../shared/take-back';
import { checkedDiffPaths, checkedDiffView, expandChanges, readCommit, readFittingChanges, withSizes, type DiffGit } from './diff-review';
import { diffPictures, storedBytes } from './diff-pictures';
import { withoutHooks } from './divergent-integration';
import { sameDirectory } from './git-worktree';
import { runNpm } from './integration-evidence';
import { CHANGES, moveForward, openFiles, overlap, projectStamp, readChanges, undecided } from './open-project-files';
import { contains, gitBusy, gitIn, line, names, namedBy, NOT_GIT, objectsOf, treeOf, type Git } from './project-git';
import { discardFolder, removeFolder } from './remove-folder';
import { copyPackages, stateCopy } from './state-copy';

export const TAKE_BACK_MOVED = 'The project or the card changed since it was shown.';
export const TAKE_BACK_STOPPED = 'This cannot be taken back right now. Nothing was changed.';
export const TAKE_BACK_UNTESTED = 'The test of the project has to pass without this change first.';
const MAX_NAMED = 100;
const TEST_TIMEOUT_MS = 10 * 60_000;
const hash = /^[0-9a-f]{40,64}$/;

export type Span = readonly [before: string, after: string];
const lines = (output: string) => output.split('\n').filter(Boolean);
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** One change in the history of a branch, and what only its kind of project knows about it. */
export interface Change {
  root: string; branch: string; way: TakeBackWay; span: Span;
  /** What the token stands for besides the state of the project. */
  name: unknown;
  earlier: boolean; studio: boolean;
  /** Cards in the project that were planned to follow this one. */
  needed: TakeBackCard[];
  /** Which card brought which of the commits that came later. Without a card they are not in the project any more, or only took something back. */
  later: (git: Git, commits: ReadonlySet<string>) => { card?: TakeBackCard; span: Span }[];
  occupied: () => boolean; busy: () => boolean;
  /** The test of the project, as long as this state has it. */
  script: (git: Git, tree: string) => string | null;
}
export interface Seen { stamp: string; look: TakeBackLook; git: Git; settings: NodeJS.ProcessEnv; head: string; tree: string; range: string[] }

/** Objects that are only needed for a look never reach the repository of the person. */
function aside<T>(root: string, work: (git: Git, settings: NodeJS.ProcessEnv) => T): T {
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-take-back-'));
  try {
    const objects = join(folder, 'objects'), settings = { GIT_OBJECT_DIRECTORY: objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: objectsOf(root) };
    mkdirSync(objects);
    return work(gitIn(root, settings), settings);
  } finally { removeFolder(folder); }
}

/** The project without what happened between two of its states. Everything that came later stays, as Git joins it. */
export function without(git: Git, head: string, [before, after]: Span): { tree: string; conflicts: string[] } {
  // A commit that turns the change around right after it was made. Joined with today it is the same as reverting it there.
  const turned = line(git, '-c', 'user.name=Branchloom', '-c', 'user.email=integration@branchloom.invalid', 'commit-tree', treeOf(git, before), '-p', after, '-m', 'Take back');
  const { output, status } = git(['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', head, turned], { answers: [0, 1] });
  const [tree = '', ...conflicts] = names(output);
  if (!hash.test(tree) || (status === 1) !== conflicts.length > 0) throw new Error(NOT_GIT);
  return { tree, conflicts: [...new Set(conflicts)] };
}

/** The step in which a branch got a commit on its way between two states. */
export function stepWith(git: Git, own: string, from: string, to: string): Span {
  let before = from;
  for (const commit of lines(git(['rev-list', '--first-parent', '--reverse', `${from}..${to}`, '--']).output)) {
    if (contains(git, own, commit)) return [commit === own ? from : before, commit];
    before = commit;
  }
  throw new Error(NOT_GIT);
}

/** Whoever changed the same places since. A card is known by its title, everything else by the title of its commit. */
function changedLater(git: Git, { span: [, after], later }: Change, head: string, files: string[]): TakeBackStop {
  const left = new Map(lines(git(['log', '--no-merges', '--format=%H %s', `${after}..${head}`, '--', ...files.map(path => `:(top,literal)${path}`)]).output)
    .map(entry => [entry.slice(0, entry.indexOf(' ')), entry.slice(entry.indexOf(' ') + 1)] as const));
  const cards = new Map<string, TakeBackCard>();
  for (const { card, span: [from, to] } of later(git, new Set(lines(git(['rev-list', `${after}..${head}`, '--']).output))))
    for (const commit of lines(git(['rev-list', to, `^${from}`, '--']).output)) if (left.delete(commit) && card) cards.set(card.id, card);
  return { kind: 'later', cards: [...cards.values()], others: [...new Set(left.values())].slice(0, 3), files: files.slice(0, MAX_NAMED) };
}

/** What a click would do now. It never writes into the project folder. */
export function lookWithout<T>(change: Change, view: CardDiffView, work: (seen: Seen) => T): T | null {
  const { root, branch, way, span } = change, own = gitIn(root), head = line(own, 'rev-parse', '--verify', `refs/heads/${branch}^{commit}`);
  // Somebody wrote the history of the branch anew. What is in there now was not adopted here.
  if (!contains(own, span[1], head)) return null;
  return aside(root, (git, settings) => {
    const { tree, conflicts } = without(git, head, span), nothing = tree === treeOf(git, head);
    const range = conflicts.length ? [span[1], span[0]] : [head, tree];
    const diff: DiffGit = (args, max) => git(args, { max }).output, { raw, files } = readFittingChanges(diff, range, view.ignoreWhitespace);
    // The short name would say more than the name if a tag is called the same.
    const active = own(['symbolic-ref', '--quiet', 'HEAD'], { answers: [0, 1] }).output.trim().replace(/^refs\/heads\//, '');
    // A file with a conflict names the commit that `without` just made, so its state is another one every second.
    const open = openFiles(root), stamp = projectStamp(root, open);
    const token = sha([change.name, way, span, branch, active, head, stamp, conflicts.length ? conflicts : tree]);
    const stop = ((): TakeBackStop | null => {
      if (active !== branch) return { kind: 'branch', branch };
      if (nothing && !conflicts.length) return { kind: 'gone' };
      if (way === 'back' && change.needed.length) return { kind: 'needed', cards: change.needed };
      if (conflicts.length) return changedLater(git, change, head, conflicts);
      if (change.occupied()) return { kind: 'agent' };

      if (gitBusy(own) || undecided(open) || change.busy()) return { kind: 'busy' };
      const inTheWay = overlap(root, open, readChanges(git([...CHANGES, head, tree, '--']).output));
      return inTheWay.length ? { kind: 'open-files', files: inTheWay } : null;
    })();
    // The project was exactly like this before, so its state needs no new proof.
    const seenBefore = tree === treeOf(git, span[0]), test = seenBefore ? null : change.script(git, tree);
    const look: TakeBackLook = { ...view, from: range[0]!, head: readCommit(diff, head).head, fingerprint: sha([token, raw]), files: withSizes(diff, range, files),
      way, token, branch, stop, test, untested: !seenBefore && !test, studio: change.studio, earlier: change.earlier };
    return work({ look, git, settings, head, tree, range, stamp });
  });
}
const gone = (): never => { throw new Error(TAKE_BACK_MOVED); };
type Paths = Omit<ExpandCardDiff, 'cardId'>;
export function expandWithout(change: Change, input: Paths): ExpandedCardDiff {
  checkedDiffPaths(input?.paths);
  return lookWithout(change, checkedDiffView(input, ['base']), ({ look, git, range }) => expandChanges((args, max) => git(args, { max }).output, range, look, input)) ?? gone();
}
export function picturesWithout(change: Change, input: Paths): DiffPicture[] {
  checkedDiffPaths(input?.paths);
  return lookWithout(change, checkedDiffView(input, ['base']), ({ look, git, range, settings }) =>
    diffPictures((args, max) => git(args, { max }).output, storedBytes(change.root, settings), range, look, input)) ?? gone();
}

const evidence = new Map<string, TakeBackTest & { running?: AbortController }>();
/** Runs the test of the project in a copy without the change. The copy is thrown away afterwards. */
export async function testWithout(change: Change, token: string): Promise<TakeBackTest> {
  const running = new AbortController(), { root } = change;
  const copy = lookWithout(change, FULL_CARD_DIFF, ({ look, head, tree }) => {
    if (look.token !== token) throw new Error(TAKE_BACK_MOVED);
    if (!look.test || look.stop) throw new Error(TAKE_BACK_STOPPED);
    if (evidence.get(token)?.running) throw new Error('This test is already running.');
    // The objects of a look go away with it, so the copy makes the same state once more.
    const { folder, checkout } = stateCopy(root, [objectsOf(root)], own => {
      if (without(own, head, change.span).tree !== tree) throw new Error(TAKE_BACK_MOVED);
      return line(own, ...namedBy(own), 'commit-tree', tree, '-p', head, '-m', 'Take back');
    });
    return { folder, checkout, script: look.test };
  }) ?? gone();
  evidence.set(token, { passed: false, output: '', running });
  try {
    await copyPackages(root, copy.checkout, running.signal);
    const { exitCode, timedOut, output } = await runNpm(copy.checkout, copy.script, TEST_TIMEOUT_MS, running.signal);
    if (running.signal.aborted) throw new Error('The test was stopped.');
    const result = { passed: exitCode === 0 && !timedOut, output };
    evidence.set(token, result);
    return result;
  } catch (error) { evidence.delete(token); throw error; }
  finally { discardFolder(copy.folder); }
}
export const stopTakeBackTest = ({ token }: { token: string }): void => evidence.get(token)?.running?.abort();

/**
 * Everything is looked at once more, then one commit goes on top of the branch. It never goes backwards. `note` writes down what comes
 * before Git does it, so a crash never leaves a change that nobody knows about. What it returns says afterwards whether the project moved.
 */
export function moveWithout(change: Change, input: { token: string; confirm: true; despiteTest?: true }, title: string, note: (head: string, commit: string) => () => boolean): string {
  if (input?.confirm !== true) throw new Error(TAKE_BACK_MOVED);
  const { root, span, way } = change;
  return lookWithout(change, FULL_CARD_DIFF, ({ look, head, tree, stamp }) => {
    if (look.token !== input.token) throw new Error(TAKE_BACK_MOVED);
    if (look.stop) throw new Error(TAKE_BACK_STOPPED);
    if (look.test && !evidence.get(look.token)?.passed && input.despiteTest !== true) throw new Error(TAKE_BACK_UNTESTED);
    const git = gitIn(root);
    // The same state once more, now with objects that stay.
    if (without(git, head, span).tree !== tree) throw new Error(TAKE_BACK_MOVED);
    const message = way === 'back' ? `Revert "${title}"\n\nThis takes the changes up to ${span[1]} out again.` : `Reapply "${title}"\n\nThis brings the changes back that ${span[1]} took out.`;
    const commit = line(git, ...namedBy(git), 'commit-tree', tree, '-p', head, '-m', message), settled = note(head, commit);
    try { withoutHooks(options => moveForward(root, head, commit, args => git([...options, ...args]), way, { branch: change.branch, stamp })); }
    catch (error) { if (!settled()) throw error; }
    if (!settled()) throw new Error(NOT_GIT);
    evidence.delete(look.token);
    return commit;
  }) ?? gone();
}

/** Whether an agent works in the project folder itself. Git and Windows write the same folder differently. */
export const folderOccupied = (db: Database.Database, root: string): boolean =>
  (db.prepare(`SELECT p.path FROM sessions s JOIN projects p ON p.id = s.project_id WHERE s.state = 'running' AND s.worktree_path IS NULL`).pluck().all() as string[])
    .some(path => { try { return sameDirectory(line(gitIn(path), 'rev-parse', '--show-toplevel'), root); } catch { return false; } });
