import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import type Database from 'better-sqlite3';
import { FULL_CARD_DIFF, type CardDiffView, type DiffPicture, type ExpandCardDiff, type ExpandedCardDiff } from '../shared/diff-review';
import type { AdoptedTeamResult, AdoptTeamResult, TeamResultLook, TeamResultTarget, TeamResultTest } from '../shared/team-result-adoption';
import { checkedDiffPaths, checkedDiffView, DiffTooLarge, expandChanges, MAX_NEW_FILES, readCommit, readFittingChanges, withSizes, type DiffGit } from './diff-review';
import { diffPictures, storedBytes } from './diff-pictures';
import { withoutHooks } from './divergent-integration';
import { copyGitIndex } from './git-index-copy';
import { worktreeRepositoryKey } from './git-worktree';
import { integrationScriptDefinition, runNpm } from './integration-evidence';
import { CHANGES, moveForward, OPEN_OVERLAP, openFiles, overlap, readChanges, undecided, type OpenFile } from './open-project-files';
import { removeFolder } from './remove-folder';
import { localMemberWorktreePath, type TeamMemberDevice } from './team-member-device';
import { importTeamMemberResultForReview } from './team-member-review-import';
import { RESULT_DENIED, RESULT_GONE, type MemberResult } from './team-member-results';
import { BEFORE_FOLDER_SAVE } from './run-saves';
import { finishAdoptedCard, releaseBehind, type AdoptionScope } from './team-adopted-card';
import type { TeamRemoteClient } from './team-remote-client';
import type { TeamMemberRunSummary } from './team-workspace';

export const RESULT_NO_FOLDER = 'Choose the project folder on this device first.';
export const RESULT_OTHER_REPOSITORY = 'The run belongs to another project folder.';
export const RESULT_UNFINISHED = 'The run is not finished yet.';
export const RESULT_MOVED = 'The result or the project changed since it was shown.';
export const RESULT_CONFLICTS = 'The result and the project changed the same places.';
export const RESULT_UNTESTED = 'The test of the project has to pass for exactly this state first.';
export const RESULT_NO_TEST = 'This project has no test, so the adoption needs an explicit confirmation.';
export const RESULT_NOT_THERE = 'Git did not leave the project at the adopted state.';
const UNSAVED = 'Worktree hat nicht committete Änderungen.';
const NOT_GIT = 'The project folder could not be read by Git.';
const ATTRIBUTES = 'Member integration cannot apply changed Git attributes or module configuration in this preview.';
const DRIVERS = 'Member result paths select a Git filter or merge driver.';
/** Enough for the suite of a normal project. Whoever does not want to wait stops it. */
const TEST_TIMEOUT_MS = 10 * 60_000;
const MAX_NAMED = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const nothing = process.platform === 'win32' ? 'NUL' : '/dev/null';
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const plainEnvironment = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));

type Git = (args: string[], options?: { answers?: readonly number[]; max?: number }) => { output: string; status: number };
/** Git with the normal settings of the person, because it works in their folder. Nothing in there is started by looking. */
function gitIn(cwd: string, env: NodeJS.ProcessEnv = {}): Git {
  return (args, { answers = [0], max = 16 * 1024 * 1024 } = {}) => {
    const result = spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '-c', 'diff.suppressBlankEmpty=false', '-c', `core.hooksPath=${nothing}`, ...args], {
      cwd, encoding: 'utf8', timeout: 120_000, maxBuffer: max, windowsHide: true,
      env: { ...plainEnvironment(), GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1', ...env },
    });
    if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOBUFS') throw new DiffTooLarge();
    if (result.error || !answers.includes(result.status ?? -1)) throw new Error(NOT_GIT);
    return { output: result.stdout, status: result.status! };
  };
}
const line = (git: Git, ...args: string[]) => git(args).output.trim();
const names = (output: string) => output.split('\0').filter(Boolean);
const objectsOf = (path: string) => line(gitIn(path), 'rev-parse', '--path-format=absolute', '--git-path', 'objects');
const commitOf = (git: Git, name: string) => line(git, 'rev-parse', '--verify', `${name}^{commit}`);
const contains = (git: Git, commit: string, head: string) => git(['merge-base', '--is-ancestor', commit, head], { answers: [0, 1] }).status === 0;

/** Git in the project folder that also knows the objects of the result. What it makes with these settings only lives as long as `work`. */
function withBoth<T>(root: string, source: string, work: (git: Git, settings: NodeJS.ProcessEnv) => T): T {
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-team-result-'));
  try {
    const objects = join(folder, 'objects');
    mkdirSync(objects);
    const settings = { GIT_OBJECT_DIRECTORY: objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: [...new Set([objectsOf(root), objectsOf(source)])].join(delimiter) };
    return work(gitIn(root, settings), settings);
  } finally { removeFolder(folder); }
}

interface Source { path: string; head: string; base: string; foreign: boolean; /** The run on this device that made it. */ run?: TeamMemberRunSummary }
interface Joined { tree: string; joined: boolean; conflicts: string[] }
/** Both states together, exactly as Git would join them. */
function joinStates(git: Git, target: string, head: string): Joined {
  if (contains(git, target, head)) return { tree: line(git, 'rev-parse', `${head}^{tree}`), joined: false, conflicts: [] };
  const { output, status } = git(['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', target, head], { answers: [0, 1] });
  const [tree = '', ...conflicts] = names(output);
  if (!/^[0-9a-f]{40,64}$/.test(tree) || (status === 1) !== conflicts.length > 0) throw new Error(NOT_GIT);
  return { tree, joined: true, conflicts: [...new Set(conflicts)] };
}
/** The commit that belongs to it. Whoever has no name in Git gets one from Branchloom. */
function commitJoined(git: Git, { tree, joined }: Joined, target: string, head: string): string {
  if (!joined) return head;
  return line(git, ...namedBy(git), 'commit-tree', tree, '-p', target, '-p', head, '-m', 'Merge card changes');
}
function namedBy(git: Git): string[] {
  try { git(['var', 'GIT_AUTHOR_IDENT']); git(['var', 'GIT_COMMITTER_IDENT']); return []; }
  catch { return ['-c', 'user.name=Branchloom', '-c', 'user.email=integration@branchloom.invalid']; }
}

/**
 * Many agents may not commit and stop with open files. This makes one commit of them on top of the last one, without moving the branch
 * or touching the index. The same files always make the same commit, so the one somebody looked at is the one that is adopted.
 */
function openCommit({ path, head, run }: Source, settings: NodeJS.ProcessEnv): { head: string; blocker?: undefined } | { head?: undefined; blocker: NonNullable<TeamResultLook['blocker']> } {
  const own = gitIn(path), status = names(own(['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all']).output);
  const block = (reason: string, files: string[] = []) => ({ blocker: { reason, files: files.slice(0, MAX_NAMED) } });
  if (gitBusy(own)) return block(UNSAVED, status.map(entry => entry.slice(3)));
  const added = status.filter(entry => entry.startsWith('??')).length;
  if (added > MAX_NEW_FILES) return block(`Hier liegen ${added} neue Dateien. Meist fehlt dann ein Ordner wie node_modules in .gitignore.`);
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-open-work-'));
  try {
    const at = `${Math.floor(Date.parse(run!.updatedAt) / 1000)} +0000`, index = join(folder, 'index');
    const git = gitIn(path, { ...settings, GIT_INDEX_FILE: index, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at });
    copyGitIndex(line(own, 'rev-parse', '--path-format=absolute', '--git-path', 'index'), index);
    git(['add', '--all', '--', ':/']);
    const tree = line(git, 'write-tree');
    if (tree === line(git, 'rev-parse', `${head}^{tree}`)) return { head };
    // Git only notes where another repository stands, not what is in it.
    const [entry, inner] = git(['diff-tree', '-r', '-z', '--no-renames', '--diff-filter=AMT', head, tree]).output.split('\0').reduce<string[]>((found, field, at, all) =>
      !found.length && /^:\d{6} 160000 /.test(field) ? [field, all[at + 1]!] : found, []);
    if (entry) return block(`„${inner}“ lässt sich nicht mit übernehmen. Verschiebe oder lösche es im Arbeitsordner der Karte.`);
    const title = run!.cardTitle.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 200) || 'Card changes';
    return { head: line(git, ...namedBy(git), 'commit-tree', tree, '-p', head, '-m', title) };
  } finally { removeFolder(folder); }
}
/** The folder of the run learns what its open files became. The project has them already, so nothing depends on it. */
function settleFolder({ path, head }: Source, before: string): void {
  const git = gitIn(path);
  try {
    const earlier = git(['rev-parse', '--quiet', '--verify', BEFORE_FOLDER_SAVE], { answers: [0, 1] }).output.trim();
    // Reviews of these files stay valid.
    if (!earlier || !contains(git, earlier, before)) git(['update-ref', BEFORE_FOLDER_SAVE, before]);
    git(['update-ref', '-m', 'commit: saved by Branchloom', 'HEAD', head, before]);
    git(['read-tree', head]);
    git(['update-index', '-q', '--refresh'], { answers: [0, 1] });
  } catch { /* The next look makes the same commit again and finds it in the project. */ }
}

const fileIn = (git: Git, tree: string, path: string): string | null => {
  const entry = git(['ls-tree', tree, '--', path]).output;
  return /^100(?:644|755) blob /.test(entry) ? git(['cat-file', 'blob', `${tree}:${path}`]).output : null;
};
function scriptIn(git: Git, tree: string, script: string): ReturnType<typeof integrationScriptDefinition> | null {
  const json = fileIn(git, tree, 'package.json');
  try { return json ? integrationScriptDefinition(json, script) : null; } catch { return null; }
}
/** Whether the project has scripts at all besides the one that npm calls its test. */
function otherScripts(git: Git, tree: string): boolean {
  try { return Object.keys((JSON.parse(fileIn(git, tree, 'package.json') ?? '{}') as { scripts?: object }).scripts ?? {}).some(name => name !== 'test'); } catch { return false; }
}
/** npm writes this into every new package.json. */
const placeholder = (body: string) => /no test specified/.test(body);

/** A folder on the way there leads somewhere else, and nobody else decides what is written behind it. */
function linked(root: string, path: string): boolean {
  let current = root;
  for (const part of path.split('/')) {
    current = join(current, part);
    try { if (lstatSync(current).isSymbolicLink()) return true; }
    catch (error) { if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return false; throw error; }
  }
  return false;
}

/** What keeps Git from moving the branch, or what nobody should let into the own folder. */
function blockerOf(root: string, open: OpenFile[], branch: string | null, git: Git, source: Source, target: string, { tree, conflicts }: Joined): TeamResultLook['blocker'] {
  const own = gitIn(root), block = (reason: string, files: string[] = []) => ({ reason, files: files.slice(0, MAX_NAMED) });
  if (!branch) return block('Ziel-Checkout hat keinen aktiven Branch.');
  if (gitBusy(own) || undecided(open)) return block('Im Ziel-Checkout läuft bereits ein Git-Vorgang.');
  if (source.foreign) {
    const changed = names(git(['diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', source.base, source.head, '--']).output);
    const settings = changed.filter(path => ['.gitattributes', '.gitmodules', '.lfsconfig'].includes(path.split('/').at(-1)!.toLowerCase()));
    if (settings.length) return block(ATTRIBUTES, settings);
    // A filter is a program of this device that Git would start with the content of somebody else.
    const picked: string[] = [];
    // Git reads the rules on the disk or the ones it has saved, and the owner may be changing them right now.
    for (const saved of [[], ['--cached']]) for (let index = 0; index < changed.length; index += 200) {
      const fields = own(['check-attr', '-z', ...saved, 'filter', 'merge', '--', ...changed.slice(index, index + 200)]).output.split('\0');
      for (let at = 0; at + 2 < fields.length; at += 3) if (!['unspecified', 'unset'].includes(fields[at + 2]!)) picked.push(fields[at]!);
    }
    if (picked.length) return block(DRIVERS, [...new Set(picked)]);
  }
  if (conflicts.length) return null;
  const changes = readChanges(git([...CHANGES, target, tree, '--']).output), inTheWay = overlap(root, open, changes);
  if (source.foreign) inTheWay.push(...changes.filter(({ path, added }) => added && !inTheWay.includes(path) && linked(root, path)).map(({ path }) => path));
  return inTheWay.length ? block(OPEN_OVERLAP, inTheWay) : null;
}
function gitBusy(git: Git): boolean {
  const directory = line(git, 'rev-parse', '--path-format=absolute', '--git-dir');
  return ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'index.lock'].some(marker => existsSync(join(directory, marker)));
}

interface Evidence { state: 'running' | 'passed' | 'failed'; output: string; stopper?: AbortController }
interface Dependencies {
  remote: Pick<TeamRemoteClient, 'checkoutSession' | 'workspace' | 'memberResults' | 'memberResultPackage' | 'decideMemberResult' | 'memberRunForCard' | 'board' | 'moveCard' | 'releaseTeamCards'>;
  device: Pick<TeamMemberDevice, 'deviceId' | 'checkout'>;
  appDataDirectory: string;
  worktreeBase: string;
  db: Database.Database;
  /** Git moves a branch for one result at a time. */
  busy: (repositoryKey: string) => boolean;
  /** The branch went from one commit to the other. */
  adopted?: (root: string, before: string, after: string) => void;
}
type Session = Awaited<ReturnType<TeamRemoteClient['checkoutSession']>>;
interface Place { session: Session; root: string; branch: string | null; target: string }

/**
 * The way of a finished run into the folder of the owner in a cloud project. The team server has no code there, so everything is
 * done on this device: fetch the package, check it, join it with the project, test it and only then move the branch.
 * Looking never writes into the project folder. The server is asked for the rights each time.
 */
export class TeamResultAdoption {
  private readonly evidence = new Map<string, Evidence>();
  /** Adopted here, but new runs may still start from the state before. */
  private finished: { scope: AdoptionScope; cardId: string }[] = [];

  constructor(private readonly given: Dependencies) {
    given.db.exec(`CREATE TABLE IF NOT EXISTS team_result_test_scripts (
      workspace_id TEXT NOT NULL, project_id TEXT NOT NULL, script_name TEXT NOT NULL, PRIMARY KEY(workspace_id, project_id)
    )`);
  }

  private async access(input: TeamResultTarget, previous?: Session): Promise<Session> {
    const { remote } = this.given;
    if (!input || ![input.workspaceId, input.projectId, input.cardId, input.transferId ?? input.runId].every(id => typeof id === 'string' && UUID.test(id))) throw new Error(RESULT_GONE);
    const session = await remote.checkoutSession(input.workspaceId, previous), workspace = await remote.workspace(input.workspaceId);
    if ((input.expectedMemberId !== undefined && input.expectedMemberId !== session.memberId) || workspace.member.id !== session.memberId
      || workspace.member.role !== 'owner' || !workspace.projects.some(project => project.id === input.projectId)) throw new Error(RESULT_DENIED);
    return session;
  }

  private async place(input: TeamResultTarget): Promise<Place> {
    const session = await this.access(input), path = this.given.device.checkout(input.workspaceId, input.projectId, session.memberId);
    if (!path || !existsSync(path)) throw new Error(RESULT_NO_FOLDER);
    const root = realpathSync.native(path), git = gitIn(root);
    if (relativeTo(root, line(git, 'rev-parse', '--show-toplevel'))) throw new Error(RESULT_NO_FOLDER);
    const branch = git(['symbolic-ref', '--quiet', '--short', 'HEAD'], { answers: [0, 1] }).output.trim();
    return { session, root, branch: branch || null, target: commitOf(git, 'HEAD') };
  }

  private package(transferId: string) { return join(this.given.appDataDirectory, 'team-result-packages', `${transferId}.bundle`); }

  private async receipt(input: TeamResultTarget): Promise<MemberResult> {
    const found = (await this.given.remote.memberResults(input)).find(({ manifest }) => manifest.transferId === input.transferId && manifest.cardId === input.cardId);
    if (!found) throw new Error(RESULT_GONE);
    return found;
  }

  /** Fetches the package once and checks it like every other result from the team, in a folder of its own. */
  private async fetched(input: TeamResultTarget, receipt: MemberResult, root: string): Promise<Source> {
    const { manifest } = receipt, path = this.package(manifest.transferId);
    if (!existsSync(path) || sha(readFileSync(path)) !== manifest.bundleSha256) {
      if (receipt.missing) throw new Error(RESULT_GONE);
      const bytes = await this.given.remote.memberResultPackage(input, receipt);
      mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 });
      writeFileSync(`${path}.part`, bytes, { mode: 0o600 });
      renameSync(`${path}.part`, path);
    }
    const { reviewPath } = importTeamMemberResultForReview({ transferStore: { bundleForImport: () => ({ receipt, path }) },
      transferId: manifest.transferId, hostCheckoutPath: root, appDataDirectory: this.given.appDataDirectory });
    return { path: reviewPath, head: manifest.headCommit, base: manifest.baseCommit, foreign: true };
  }

  private async own(input: TeamResultTarget, { session, root }: Place): Promise<Source> {
    const { remote, device, worktreeBase } = this.given, run = await remote.memberRunForCard(input);
    if (!run || run.id !== input.runId || run.actorId !== session.memberId || run.deviceId !== device.deviceId()) throw new Error(RESULT_GONE);
    if (run.state !== 'succeeded' && run.state !== 'failed') throw new Error(RESULT_UNFINISHED);
    const path = localMemberWorktreePath(worktreeBase, input.projectId, run.id);
    if (!path) throw new Error(RESULT_GONE);
    if (worktreeRepositoryKey(path) !== worktreeRepositoryKey(root)) throw new Error(RESULT_OTHER_REPOSITORY);
    const git = gitIn(path);
    return { path, head: commitOf(git, 'HEAD'), base: run.baseCommit, foreign: false, run };
  }

  /** Everything about one result on the present state of the project. `work` gets it together with a Git that knows both.
   * Only with `keep` the commit of open files outlives this call. */
  private async read<T>(input: TeamResultTarget, view: CardDiffView, work: (look: TeamResultLook, git: DiffGit, range: string[], place: Place, source: Source, joined: Joined, settings: NodeJS.ProcessEnv) => T, keep = false): Promise<T> {
    const place = await this.place(input), { root, target, branch } = place, own = gitIn(root);
    let source: Source, receipt: MemberResult | undefined;
    if (input.transferId !== undefined) {
      receipt = await this.receipt(input);
      const { baseCommit: base, headCommit: head } = receipt.manifest;
      // What is in the project already needs no package any more.
      const known = own(['cat-file', '-e', `${head}^{commit}`], { answers: [0, 1, 128] }).status === 0 && contains(own, head, target);
      source = known ? { path: root, head, base, foreign: true } : await this.fetched(input, receipt, root);
    } else source = await this.own(input, place);
    // The own state may have been left behind while the package was on its way.
    await this.given.remote.checkoutSession(input.workspaceId, place.session);

    const result = withBoth(root, source.path, (git, settings) => {
      const { base, run } = source, open = run && openFiles(source.path).length ? openCommit(source, keep ? {} : settings) : undefined;
      const head = open?.head ?? source.head;
      const adopted = !open?.blocker && head !== base && contains(git, head, target);
      const joined: Joined = adopted ? { tree: line(git, 'rev-parse', `${target}^{tree}`), joined: false, conflicts: [] } : joinStates(git, target, head);
      const range = adopted || joined.conflicts.length ? [base, head] : [target, joined.tree];
      const diff: DiffGit = (args, max) => git(args, { max }).output;
      const { raw, files } = readFittingChanges(diff, range, view.ignoreWhitespace);
      const token = sha(JSON.stringify([input.workspaceId, input.projectId, input.cardId, input.transferId ?? input.runId, root, branch, target, head, joined.tree, joined.conflicts]));
      const test = adopted || joined.conflicts.length ? null : this.testOf(input, git, target, joined.tree, token);
      const kept = adopted ? [] : openFiles(root);
      const blocker = adopted ? null : open?.blocker ?? blockerOf(root, kept, branch, git, source, target, joined);
      const look: TeamResultLook = { ...view, from: range[0]!, head: readCommit(diff, head).head, fingerprint: sha(token + raw), files: withSizes(diff, range, files), token, adopted, branch,
        joined: joined.joined, conflicts: joined.conflicts, blocker, test, ...(!adopted && !test && otherScripts(git, joined.tree) && { others: true }), ...(kept.length > 0 && { openFiles: true }) };
      return { look, answer: work(look, diff, range, place, { ...source, head }, joined, settings) };
    });
    // The server did not hear about it the last time.
    if (result.look.adopted && receipt && receipt.decision !== 'adopted') await this.tell(input);
    return result.answer;
  }

  /** The script a person chose for this project, otherwise the one that npm calls its test. */
  private script({ workspaceId, projectId }: TeamResultTarget): string {
    return (this.given.db.prepare('SELECT script_name AS name FROM team_result_test_scripts WHERE workspace_id = ? AND project_id = ?').get(workspaceId, projectId) as { name: string } | undefined)?.name ?? 'test';
  }
  private testOf(input: TeamResultTarget, git: Git, target: string, tree: string, token: string): TeamResultTest | null {
    // A name that no state knows must not make the usual test disappear.
    const named = this.script(input), script = scriptIn(git, target, named) || scriptIn(git, tree, named) ? named : 'test', before = scriptIn(git, target, script), after = scriptIn(git, tree, script), body = after?.body ?? '';
    if ((!before || placeholder(before.body)) && (!after || placeholder(body))) return null;
    const found = this.evidence.get(token), changed = before?.lifecycleHash === after?.lifecycleHash ? null : [after?.pre, body, after?.post].filter(Boolean).join('\n');
    return { script, changed, state: found?.state ?? 'open', output: found?.state === 'running' ? '' : found?.output ?? '' };
  }

  look(input: TeamResultTarget & { view?: CardDiffView }): Promise<TeamResultLook> {
    return this.read(input, checkedDiffView(input?.view ?? FULL_CARD_DIFF, ['base']), look => look);
  }
  expand(input: TeamResultTarget & Omit<ExpandCardDiff, 'cardId'>): Promise<ExpandedCardDiff> {
    checkedDiffPaths(input?.paths);
    return this.read(input, checkedDiffView(input, ['base']), (look, git, range) => expandChanges(git, range, look, input));
  }
  pictures(input: TeamResultTarget & Omit<ExpandCardDiff, 'cardId'>): Promise<DiffPicture[]> {
    checkedDiffPaths(input?.paths);
    return this.read(input, checkedDiffView(input, ['base']), (look, git, range, place, _source, _joined, settings) => diffPictures(git, storedBytes(place.root, settings), range, look, input));
  }

  /** Another script than the one before, for example because the usual one never ends by itself. */
  async setScript(input: TeamResultTarget, script: string): Promise<void> {
    await this.access(input);
    if (typeof script !== 'string' || !/^[a-zA-Z0-9:_-]{1,64}$/.test(script)) throw new Error('Only a simple npm script name is allowed.');
    this.given.db.prepare('INSERT INTO team_result_test_scripts (workspace_id, project_id, script_name) VALUES (?, ?, ?) ON CONFLICT(workspace_id, project_id) DO UPDATE SET script_name = excluded.script_name')
      .run(input.workspaceId, input.projectId, script);
  }

  /** Runs the test in a copy that is thrown away. It executes the code of the result on this device, so a person starts it. */
  async test(input: TeamResultTarget & { token: string }): Promise<TeamResultTest> {
    const stopper = new AbortController();
    const { test, folder, checkout, install } = await this.read(input, FULL_CARD_DIFF, (look, _git, _range, place, source, joined) => {
      if (look.token !== input.token) throw new Error(RESULT_MOVED);
      if (!look.test || look.blocker) throw new Error(look.blocker?.reason ?? RESULT_NO_TEST);
      if (look.test.state === 'running') throw new Error('This test is already running.');
      const copy = makeCopy(place, source, joined);
      this.evidence.set(look.token, { state: 'running', output: '', stopper });
      return { test: look.test, ...copy };
    }, true);
    const { token } = input;
    try {
      const done = install && await runNpm(checkout, ['ci'], TEST_TIMEOUT_MS, stopper.signal);
      const result = done && done.exitCode !== 0 ? done : await runNpm(checkout, ['run', test.script], TEST_TIMEOUT_MS, stopper.signal);
      if (stopper.signal.aborted) this.evidence.delete(token);
      else this.evidence.set(token, { state: result.exitCode === 0 && !result.timedOut ? 'passed' : 'failed', output: result.output });
    } catch (error) {
      this.evidence.delete(token);
      throw error;
    } finally { removeFolder(folder); }
    const found = this.evidence.get(token);
    return { ...test, state: found?.state ?? 'open', output: found?.output ?? '' };
  }
  stopTest({ token }: { token: string }): void { this.evidence.get(token)?.stopper?.abort(); }

  /** The one place that moves the branch of the project, and only forwards. Everything is looked at again right before. */
  async adopt(input: TeamResultTarget & AdoptTeamResult): Promise<AdoptedTeamResult> {
    if (input?.confirm !== true) throw new Error(RESULT_MOVED);
    let memberId = '';
    const done = await this.read(input, FULL_CARD_DIFF, (look, _git, _range, place, source, joined) => {
      const { root, target } = place;
      memberId = place.session.memberId;
      if (look.token !== input.token) throw new Error(RESULT_MOVED);
      if (look.adopted) return { branch: look.branch ?? '', commit: target };
      if (joined.conflicts.length) throw new Error(RESULT_CONFLICTS);
      if (look.blocker) throw new Error(look.blocker.reason);
      if (look.test ? look.test.state !== 'passed' : input.untested !== true) throw new Error(look.test ? RESULT_UNTESTED : RESULT_NO_TEST);
      if (this.given.busy(worktreeRepositoryKey(root))) throw new Error('Another card is going into this target branch right now.');
      const git = gitIn(root);
      if (source.path !== root && source.foreign) git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-maintenance', source.path, source.head]);
      const again = joinStates(git, target, source.head);
      if (again.tree !== joined.tree || again.conflicts.length) throw new Error(RESULT_MOVED);
      const commit = commitJoined(git, again, target, source.head);
      if (commitOf(git, 'HEAD') !== target) throw new Error(RESULT_MOVED);
      withoutHooks(options => moveForward(root, target, commit, args => git([...options, ...args])));
      if (commitOf(git, 'HEAD') !== commit) throw new Error(RESULT_NOT_THERE);
      // It is in the project now, whatever comes of this.
      try { this.given.adopted?.(root, target, commit); } catch { /* The next adoption takes it along. */ }
      if (source.run) {
        const before = commitOf(gitIn(source.path), 'HEAD');
        if (before !== source.head) settleFolder(source, before);
      }
      return { branch: look.branch!, commit };
    }, true);
    this.evidence.delete(input.token);
    const told = input.transferId === undefined || await this.tell(input);
    const { workspaceId, projectId, cardId } = input, scope = { workspaceId, projectId, expectedMemberId: memberId };
    const column = told ? await finishAdoptedCard(this.given.remote, scope, cardId) : null;
    if (column) this.finished.push({ scope, cardId });
    return { ...done, told, ...(column && { column }) };
  }
  /** Everybody starts from the adopted state now. */
  async shared({ workspaceId, projectId }: { workspaceId: string; projectId: string }): Promise<void> {
    const of = this.finished.filter(({ scope }) => scope.workspaceId === workspaceId && scope.projectId === projectId);
    this.finished = this.finished.filter(item => !of.includes(item));
    if (of.length) await releaseBehind(this.given.remote, of.at(-1)!.scope, new Set(of.map(item => item.cardId)));
  }

  /** The colleague reads that it did not go into the project. It can still be adopted later. */
  async decline(input: TeamResultTarget & { transferId: string }): Promise<void> {
    await this.access(input);
    await this.receipt(input);
    await this.given.remote.decideMemberResult(input, 'declined');
    this.discard(input.transferId);
  }

  /** The branch has moved already, so a server without an answer changes nothing about that. */
  private async tell(input: TeamResultTarget): Promise<boolean> {
    this.discard(input.transferId!);
    try { await this.given.remote.decideMemberResult({ ...input, transferId: input.transferId! }, 'adopted'); return true; }
    catch { return false; }
  }
  /** The copies on this device. The server keeps the package. */
  private discard(transferId: string): void {
    for (const path of [this.package(transferId), join(this.given.appDataDirectory, 'team-member-reviews', transferId)])
      try { if (existsSync(path)) removeFolder(path); } catch { /* A program may still use it. It is only a copy. */ }
  }
}

const relativeTo = (root: string, other: string) => {
  const [a, b] = [root, realpathSync.native(resolve(other))].map(path => process.platform === 'win32' ? path.toLowerCase() : path);
  return a !== b;
};

/** A repository of its own that borrows the objects of both sides, so a test sees normal Git and the project folder stays as it is. */
function makeCopy({ root, target }: Place, source: Source, joined: Joined): { folder: string; checkout: string; install: boolean } {
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-team-result-test-')), checkout = join(folder, 'checkout');
  try {
    const own = gitIn(root), format = line(own, 'rev-parse', '--show-object-format');
    mkdirSync(checkout);
    gitIn(folder)(['init', '--quiet', '--template=', `--object-format=${format}`, checkout]);
    const git = gitIn(checkout), directory = join(checkout, '.git');
    // A new repository only knows the settings of the computer. The files get the line ends that they have in the project folder.
    for (const name of ['core.autocrlf', 'core.eol']) {
      const { output, status } = own(['config', '--get', name], { answers: [0, 1] });
      if (status === 0) git(['config', name, output.trim()]);
    }
    // This folder may have a longer path than the project folder.
    git(['config', 'core.longpaths', 'true']);
    mkdirSync(join(directory, 'objects', 'info'), { recursive: true });
    writeFileSync(join(directory, 'objects', 'info', 'alternates'), [...new Set([objectsOf(root), objectsOf(source.path)])].map(path => path + '\n').join(''));
    const shallow = line(own, 'rev-parse', '--path-format=absolute', '--git-path', 'shallow');
    if (isAbsolute(shallow) && existsSync(shallow)) writeFileSync(join(directory, 'shallow'), readFileSync(shallow));
    const again = joinStates(git, target, source.head);
    if (again.tree !== joined.tree) throw new Error(RESULT_MOVED);
    git(['checkout', '--quiet', '--detach', commitJoined(git, again, target, source.head)]);
    const locks = ['npm-shrinkwrap.json', 'package-lock.json'], modules = join(root, 'node_modules');
    const same = locks.every(name => fileIn(git, target, name) === fileIn(git, joined.tree, name));
    const installed = existsSync(modules) && statSync(modules).isDirectory();
    if (installed && same) symlinkSync(modules, join(checkout, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    // Other packages than the ones in the project folder. They come exactly as the lockfile names them.
    return { folder, checkout, install: !(installed && same) && locks.some(name => existsSync(join(checkout, name))) };
  } catch (error) { removeFolder(folder); throw error; }
}
