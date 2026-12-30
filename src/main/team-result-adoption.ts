import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, resolve, sep } from 'node:path';
import type Database from 'better-sqlite3';
import { FULL_CARD_DIFF, type CardDiffView, type DiffPicture, type DiffPreview, type ExpandCardDiff, type ExpandedCardDiff } from '../shared/diff-review';
import type { TakeBackConsent, TakeBackLook, TakeBackTest, TakenBack } from '../shared/take-back';
import { reviewBaseMessages } from '../shared/team-review-base';
import type { AdoptedTeamResult, AdoptTeamResult, TeamResultLook, TeamResultTarget, TeamResultTest } from '../shared/team-result-adoption';
import { checkedDiffPaths, checkedDiffView, DiffTooLarge, expandChanges, MAX_NEW_FILES, readCommit, readFittingChanges, withSizes, type DiffGit } from './diff-review';
import { diffPictures, storedBytes } from './diff-pictures';
import { withoutHooks } from './divergent-integration';
import { copyGitIndex } from './git-index-copy';
import { repositoryKey } from './git-worktree';
import { integrationScriptDefinition, npmScriptApprovalHash, runNpm } from './integration-evidence';
import { CHANGES, moveForward, OPEN_OVERLAP, openFiles, overlap, projectStamp, readChanges, undecided, type OpenFile } from './open-project-files';
import { ancestryOf, commitTree, contains, gitBusy, gitIn, line, names, namedBy, NOT_GIT, standingOf, topFiles, treeOf, type Ancestry, type Git, type Standing } from './project-git';
import { discardFolder, removeFolder } from './remove-folder';
import { copyPackages, stateCopy } from './state-copy';
import { subject } from './taken-back';
import { TeamAdoptions, type TeamAdoption } from './team-adoptions';
import { localMemberWorktreePath, type TeamMemberDevice } from './team-member-device';
import { importTeamMemberResultInTurns } from './team-member-review-import';
import { RESULT_DENIED, RESULT_GONE, type MemberResult } from './team-member-results';
import { BEFORE_FOLDER_SAVE } from './run-saves';
import { finishAdoptedCard, releaseBehind, reopenCard, type AdoptionScope } from './team-adopted-card';
import type { TeamRemoteClient } from './team-remote-client';
import { correctionReviewRoot, hasLocalReviewCommit, reviewCheckoutPath } from './team-joint-checkout';
import { canContinueCorrection } from './team-correction-comparison';
import { correctionStage, inspectCorrection, installCorrectionStages, prepareCorrectionStage, sameCorrection, sameInspection } from './team-correction-local';
import { stillAtTeamCheckout } from './team-agent-checkout';
import type { TeamMemberRunSummary } from './team-workspace';
import { expandWithout, lookWithout, moveWithout, picturesWithout, stepWith, TAKE_BACK_MOVED, testWithout, without, type Change, type Span } from './without-change';

export const RESULT_NO_FOLDER = 'Choose the project folder on this device first.';
export const RESULT_OTHER_REPOSITORY = 'The run belongs to another project folder.';
const REVIEW_ON_TEAM_COPY = 'Choose a separate copy of the current team version.';
const NEED_TEAM_COPY = 'The selected folder does not contain the required team version.';
export const RESULT_UNFINISHED = 'The run is not finished yet.';
export const RESULT_MOVED = 'The result or the project changed since it was shown.';
export const RESULT_CONFLICTS = 'The result and the project changed the same places.';
export const RESULT_UNTESTED = 'The test of the project has to pass for exactly this state first.';
export const RESULT_NO_TEST = 'This project has no test, so the adoption needs an explicit confirmation.';
export const RESULT_NOT_THERE = 'Git did not leave the project at the adopted state.';
const NOT_THE_ROOT = 'The host project must be its Git checkout root.';
const UNSAVED = 'Worktree hat nicht committete Änderungen.';
const ATTRIBUTES = 'Member integration cannot apply changed Git attributes or module configuration in this preview.';
const DRIVERS = 'Member result paths select a Git filter or merge driver.';
const AGENT_THERE = 'Im Projektordner arbeitet gerade ein Agent. Danach geht es.';
/** Enough for the suite of a normal project. Whoever does not want to wait stops it. */
const TEST_TIMEOUT_MS = 10 * 60_000;
const MAX_NAMED = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

const commitOf = (git: Git, name: string) => line(git, 'rev-parse', '--verify', `${name}^{commit}`);

/** Git in the project folder that also knows the objects of the result. What it makes with these settings only lives as long as `work`. */
async function withBoth<T>({ root, at }: Place, source: Source, work: (git: Git, settings: NodeJS.ProcessEnv) => Promise<T>): Promise<T> {
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-team-result-'));
  try {
    const objects = join(folder, 'objects');
    mkdirSync(objects);
    const settings = { GIT_OBJECT_DIRECTORY: objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: [...new Set([at.objects, source.objects])].join(delimiter) };
    return await work(gitIn(root, settings), settings);
  } finally { removeFolder(folder); }
}

/** The app does something else in between, because Git holds it up each time. What was asked before still has to be true afterwards. */
const breathe = () => new Promise<void>(resolve => setImmediate(resolve));

interface Source { path: string; objects: string; head: string; base: string; foreign: boolean; /** The run on this device that made it, and its folder. */ run?: TeamMemberRunSummary & { at: Standing } }
/** A result that left the project again, on the way `left_*`. */
export type LeftResult = Pick<TeamAdoption, 'id' | 'card_id' | 'result_head' | 'left_before' | 'left_after'>;
interface Joined { tree: string; conflicts: string[]; joined: boolean; ancestry: Ancestry;
  /** The commit that belongs to it goes on top of these. Without them it is the result itself. */
  parents: string[];
  /** Earlier results of the same card that were taken out of the project and are part of this one. They come back with it. */
  back: LeftResult[] }
/** Whether a result has an earlier one in it that was taken back, because it goes on from there. One that started after that knows the project without it. */
function stillHas(git: Git, head: string, { result_head, left_before, left_after }: LeftResult): boolean {
  if (result_head === head) return true;
  if (!contains(git, result_head, head) || contains(git, left_after!, head)) return false;
  // It may have come and gone more than once. Where it is not in the files, taking it out changes nothing.
  const tree = treeOf(git, head), there = line(git, ...namedBy(git), 'commit-tree', tree, '-p', left_before!, '-m', 'Look'), rest = without(git, there, [left_after!, left_before!]);
  return rest.conflicts.length > 0 || rest.tree !== tree;
}
/** Both states together, exactly as Git would join them. */
function joinStates(git: Git, target: string, head: string, back: LeftResult[], ancestry: Ancestry): Joined {
  if (!back.length && (ancestry === 'ahead' || head === target)) return { tree: treeOf(git, head), joined: false, ancestry, conflicts: [], parents: [], back };
  const known = ancestry === 'inside', parts = { joined: !known, ancestry, parents: known ? [target] : [target, head], back };
  let from = target;
  for (const { left_before, left_after } of back) {
    const { tree, conflicts } = without(git, from, [left_before!, left_after!]);
    if (conflicts.length) return { ...parts, tree, conflicts };
    from = line(git, ...namedBy(git), 'commit-tree', tree, '-p', from, '-m', 'Bring back');
  }
  const { output, status } = git(['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', from, head], { answers: [0, 1] });
  const [tree = '', ...conflicts] = names(output);
  if (!/^[0-9a-f]{40,64}$/.test(tree) || (status === 1) !== conflicts.length > 0) throw new Error(NOT_GIT);
  return { ...parts, tree, conflicts: [...new Set(conflicts)] };
}
/** The commit that belongs to it. Whoever has no name in Git gets one from Branchloom. */
const commitJoined = (git: Git, { tree, parents }: Joined, head: string): string => !parents.length ? head
  : commitTree(git, tree, ...parents.flatMap(parent => ['-p', parent]), '-m', parents.length > 1 ? 'Merge card changes' : 'Bring card changes back');

/**
 * Many agents may not commit and stop with open files. This makes one commit of them on top of the last one, without moving the branch
 * or touching the index. The same files always make the same commit, so the one somebody looked at is the one that is adopted.
 */
function openCommit({ path, head, run }: Source, status: OpenFile[], settings: NodeJS.ProcessEnv): { head: string; blocker?: undefined } | { head?: undefined; blocker: NonNullable<TeamResultLook['blocker']> } {
  const { at } = run!;
  const block = (reason: string, files: string[] = []) => ({ blocker: { reason, files: files.slice(0, MAX_NAMED) } });
  if (gitBusy(gitIn(path), at.gitDir)) return block(UNSAVED, status.map(file => file.path));
  const added = status.filter(({ state }) => state === '??').length;
  if (added > MAX_NEW_FILES) return block(`Hier liegen ${added} neue Dateien. Meist fehlt dann ein Ordner wie node_modules in .gitignore.`);
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-open-work-'));
  try {
    const time = `${Math.floor(Date.parse(run!.updatedAt) / 1000)} +0000`, index = join(folder, 'index');
    const git = gitIn(path, { ...settings, GIT_INDEX_FILE: index, GIT_AUTHOR_DATE: time, GIT_COMMITTER_DATE: time });
    copyGitIndex(at.index, index);
    git(['add', '--sparse', '--all', '--', ':/']);
    const tree = line(git, 'write-tree');
    if (tree === line(git, 'rev-parse', `${head}^{tree}`)) return { head };
    // Git only notes where another repository stands, not what is in it.
    const [entry, inner] = git(['diff-tree', '-r', '-z', '--no-renames', '--diff-filter=AMT', head, tree]).output.split('\0').reduce<string[]>((found, field, at, all) =>
      !found.length && /^:\d{6} 160000 /.test(field) ? [field, all[at + 1]!] : found, []);
    if (entry) return block(`„${inner}“ lässt sich nicht mit übernehmen. Verschiebe oder lösche es im Arbeitsordner der Karte.`);
    const title = run!.cardTitle.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 200) || 'Card changes';
    return { head: commitTree(git, tree, '-p', head, '-m', title) };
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

const PACKAGE = 'package.json';
const LOCKS = ['npm-shrinkwrap.json', 'package-lock.json'];
function scriptIn(json: string | null, script: string): ReturnType<typeof integrationScriptDefinition> | null {
  try { return json ? integrationScriptDefinition(json, script) : null; } catch { return null; }
}
/** Whether the project has scripts at all besides the one that npm calls its test. */
function otherScripts(json: string | null): boolean {
  try { return Object.keys((JSON.parse(json ?? '{}') as { scripts?: object }).scripts ?? {}).some(name => name !== 'test'); } catch { return false; }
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
function blockerOf({ root, at: { gitDir, branch, head: target } }: Place, open: OpenFile[], git: Git, source: Source, { tree, conflicts }: Joined, separate = false): TeamResultLook['blocker'] {
  const own = gitIn(root), block = (reason: string, files: string[] = []) => ({ reason, files: files.slice(0, MAX_NAMED) });
  if (!separate && !branch) return block('Ziel-Checkout hat keinen aktiven Branch.');
  if (gitBusy(own, gitDir) || undecided(open)) return block('Im Ziel-Checkout läuft bereits ein Git-Vorgang.');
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
  // A separate checkout cannot overwrite the user's open files.
  if (conflicts.length || separate) return null;
  const changes = readChanges(git([...CHANGES, target, tree, '--']).output), inTheWay = overlap(root, open, changes);
  if (source.foreign) inTheWay.push(...changes.filter(({ path, added }) => added && !inTheWay.includes(path) && linked(root, path)).map(({ path }) => path));
  return inTheWay.length ? block(OPEN_OVERLAP, inTheWay) : null;
}
/** What is different in the files, as it is shown on screen. */
function compared(git: DiffGit, range: string[], head: string, view: CardDiffView, token: string): DiffPreview {
  const { raw, files } = readFittingChanges(git, range, view.ignoreWhitespace);
  return { ...view, from: range[0]!, head: readCommit(git, head).head, fingerprint: sha(token + raw), files: withSizes(git, range, files) };
}
interface Evidence { state: 'running' | 'passed' | 'failed'; output: string; startedAt: string; stopper?: AbortController; endedAt?: string }

/** One result that goes into the project now, or that is in there already. */
export interface ResultStep { receipt: MemberResult; head: string; root: string; branch: string; repositoryKey: string; token: string; span: Span;
  /** Earlier results that come back with it. */
  back: LeftResult[];
  /** The test that passed for exactly this state. */
  test?: { script: string; output: string; startedAt: string; endedAt: string } }
/**
 * On the device that holds the whole team project other parts of the app decide as well and keep their own records, for example the line of
 * cards. For a cloud project nobody else on this device knows anything, so `TeamResultAdoption` writes down itself what it did.
 */
export interface ResultBooks {
  /** Changes with everything about the card that somebody looked at a result for. */
  stamp: (input: TeamResultTarget) => string;
  /** What keeps the result out apart from Git, or `null`. */
  blocker: (input: TeamResultTarget, receipt: MemberResult) => string | null;
  script: (projectId: string) => string | null;
  setScript: (projectId: string, script: string) => void;
  /** Results that are in the history of this state, but not in its files. */
  out: (input: TeamResultTarget, git: Git, target: string) => LeftResult[];
  /** Asks once more, moves the project and writes it down, or none of it. Returns the column of the finished card. */
  adopt: (input: TeamResultTarget, step: ResultStep, move: () => void) => string | null;
  /** It got there another way, for example by hand. */
  arrived: (input: TeamResultTarget, step: ResultStep) => void;
}
interface Dependencies {
  remote: Pick<TeamRemoteClient, 'checkoutSession' | 'workspace' | 'memberResults' | 'memberResultPackage' | 'checkResultAdoption' | 'decideMemberResult' | 'memberRunForCard' | 'board' | 'moveCard' | 'releaseTeamCards'>
    & Partial<Pick<TeamRemoteClient, 'teamAgentBase' | 'shareMemberCorrection' | 'inspectMemberCorrection' | 'currentOwnerCopy' | 'downloadOwnerCopy' | 'sessionGuard'>>;
  device: Pick<TeamMemberDevice, 'deviceId' | 'checkout'>;
  appDataDirectory: string;
  worktreeBase: string;
  db: Database.Database;
  /** Git moves a branch for one result at a time. */
  busy: (repositoryKey: string) => boolean;
  /** An agent works in the project folder itself. */
  occupied: (root: string) => boolean;
  /** The branch went from one commit to the other. */
  adopted?: (root: string, before: string, after: string) => void;
  books?: ResultBooks;
}
type Session = Awaited<ReturnType<TeamRemoteClient['checkoutSession']>>;
interface Place { session: Session & { corrections: boolean }; root: string; at: Standing; selected: string; deviceId: string }
/** What is true right now, and what somebody sees of the result besides that. Only `shown` needs the comparison. */
type State = Omit<TeamResultLook, keyof DiffPreview>;
interface Found { stamp: string; sameLocks: boolean; testHash?: string; state: State; shown: DiffPreview | null; git: DiffGit; range: string[]; place: Place; source: Source; receipt?: MemberResult; joined: Joined; settings: NodeJS.ProcessEnv }

/**
 * The way of a finished run into the folder of the owner in a cloud project. The team server has no code there, so everything is
 * done on this device: fetch the package, check it, join it with the project, test it and only then move the branch.
 * Looking never writes into the project folder. The server is asked for the rights each time.
 */
export class TeamResultAdoption {
  private readonly evidence = new Map<string, Evidence>();
  /** Adopted here, but new runs may still start from the state before. */
  private finished: { scope: AdoptionScope; cardId: string }[] = [];
  private readonly adoptions: TeamAdoptions;

  constructor(private readonly given: Dependencies) {
    this.adoptions = new TeamAdoptions(given.db, given.adopted);
    if (!given.books) installCorrectionStages(given.db);
    given.db.exec(`CREATE TABLE IF NOT EXISTS team_result_test_scripts (
      workspace_id TEXT NOT NULL, project_id TEXT NOT NULL, script_name TEXT NOT NULL, PRIMARY KEY(workspace_id, project_id)
    )`);
  }

  private async access(input: TeamResultTarget, previous?: Session) {
    const { remote } = this.given;
    if (!input || ![input.workspaceId, input.projectId, input.cardId, input.transferId ?? input.runId].every(id => typeof id === 'string' && UUID.test(id))) throw new Error(RESULT_GONE);
    const session = await remote.checkoutSession(input.workspaceId, previous), workspace = await remote.workspace(input.workspaceId);
    if ((input.expectedMemberId !== undefined && input.expectedMemberId !== session.memberId) || workspace.member.id !== session.memberId
      || workspace.member.role !== 'owner' || !workspace.projects.some(project => project.id === input.projectId)) throw new Error(RESULT_DENIED);
    const corrections = !this.given.books && (workspace.memberCorrections === true ||
      workspace.projects.some(project => project.id === input.projectId && project.memberCorrections));
    return { ...session, corrections };
  }

  private async place(input: TeamResultTarget): Promise<Place> {
    const session = await this.access(input), path = this.given.device.checkout(input.workspaceId, input.projectId, session.memberId);
    if (!path || !existsSync(path)) throw new Error(RESULT_NO_FOLDER);
    const root = realpathSync.native(path), at = standingOf(root);
    // Nobody chooses another folder for a project that lies on this device.
    if (relativeTo(root, at.root)) throw new Error(this.given.books ? NOT_THE_ROOT : RESULT_NO_FOLDER);
    return { session, root, at, selected: path, deviceId: this.given.device.deviceId() };
  }

  private package(transferId: string) { return join(this.given.appDataDirectory, 'team-result-packages', `${transferId}.bundle`); }

  private async receipt(input: TeamResultTarget): Promise<MemberResult> {
    const found = (await this.given.remote.memberResults(input)).find(({ manifest }) => manifest.transferId === input.transferId && manifest.cardId === input.cardId);
    if (!found) throw new Error(RESULT_GONE);
    return found;
  }

  /** Fetches the package once and checks it like every other result from the team, in a folder of its own. */
  private async fetched(input: TeamResultTarget, receipt: MemberResult, root: string, isolated = false, switched = false,
    pickup?: { grantId: string; confirm(): Promise<void> }): Promise<Source> {
    const { manifest } = receipt, grantId = pickup?.grantId;
    const directory = isolated ? await correctionReviewRoot(this.given.appDataDirectory, root) : this.given.appDataDirectory;
    const path = isolated ? join(directory, manifest.transferId + '.bundle') : this.package(manifest.transferId);
    if (isolated && existsSync(path)) {
      const file = lstatSync(path);
      if (!file.isFile() || file.nlink !== 1 || file.size !== manifest.bundleBytes || relativeTo(path, path))
        throw Error(RESULT_GONE);
    }
    if (!existsSync(path) || sha(readFileSync(path)) !== manifest.bundleSha256) {
      if ((isolated && existsSync(path)) || receipt.missing) throw new Error(RESULT_GONE);
      const { remote } = this.given;
      if (grantId && (!isolated || !remote.downloadOwnerCopy || !input.expectedMemberId)) throw Error(RESULT_DENIED);
      const bytes = grantId
        ? await remote.downloadOwnerCopy!({ ...input, expectedMemberId: input.expectedMemberId! }, receipt, grantId)
        : await remote.memberResultPackage(input, receipt);
      if (isolated && directory !== await correctionReviewRoot(this.given.appDataDirectory, root)) throw Error(RESULT_MOVED);
      // Consent can be withdrawn while the response is in transit. Do not retain
      // the new bytes or import them when the named grant has expired.
      if (pickup) await pickup.confirm();
      mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 });
      const incoming = path + '.' + randomUUID() + '.part';
      try {
        writeFileSync(incoming, bytes, { mode: 0o600, flag: 'wx' });
        renameSync(incoming, path);
      } finally { if (existsSync(incoming)) unlinkSync(incoming); }
    }
    const { reviewPath } = await importTeamMemberResultInTurns({ transferStore: { bundleForImport: () => ({ receipt, path }) },
      transferId: manifest.transferId, hostCheckoutPath: root, appDataDirectory: directory, ...switched && { viewingAdopted: true as const } });
    // The copy was cloned here, so it keeps its objects itself. Git writes such a path with plain slashes, also on Windows.
    return { path: reviewPath, objects: [...reviewPath.split(sep), '.git', 'objects'].join('/'), head: manifest.headCommit, base: manifest.baseCommit, foreign: true };
  }

  /** Rebuild a release in isolation. Recovery uses a picked base. A named recipient
   * can also have the base as an object in a folder still open on an earlier commit. */
  async importApproved(input: TeamResultTarget, verified: import('./team-correction-local').InspectedCorrection,
    source: string, selected?: { head: string; current(): boolean }): Promise<string> {
    if (selected && !verified.grantId) throw Error(RESULT_DENIED);
    if (verified.grantId !== undefined) {
      const { remote } = this.given;
      const { workspaceId, projectId, expectedMemberId } = input;
      if (this.given.books || !expectedMemberId || !verified.grantId || !remote.currentOwnerCopy ||
        !remote.downloadOwnerCopy || input.transferId !== verified.receipt.manifest.transferId ||
        input.cardId !== verified.receipt.manifest.cardId) throw Error(RESULT_DENIED);
      const session = await remote.checkoutSession(workspaceId);
      if (session.memberId !== expectedMemberId) throw Error(RESULT_DENIED);
      if (selected && (!selected.current() || !await hasLocalReviewCommit(source, verified.correction.baseCommit)))
        throw Error(RESULT_MOVED);
      const confirm = async () => {
        const current = await remote.currentOwnerCopy!({ workspaceId, projectId, expectedMemberId });
        if (!current || !sameInspection(verified, current) || !stillAtTeamCheckout(source, selected?.head ?? current.correction.baseCommit))
          throw Error(RESULT_MOVED);
        await remote.checkoutSession(workspaceId, session);
        if (selected && !selected.current()) throw Error(RESULT_MOVED);
      };
      await confirm();
      const { path } = await this.fetched(input, verified.receipt, source, true, false, { grantId: verified.grantId, confirm });
      await confirm();
      return path;
    }
    const session = await this.access(input);
    if (!session.corrections || !input.expectedMemberId || verified.receipt.decision !== 'adopted')
      throw Error(RESULT_DENIED);
    const current = await inspectCorrection(this.given.remote, input, session.memberId);
    if (!sameInspection(verified, current) || !stillAtTeamCheckout(source, current.correction.baseCommit))
      throw Error(RESULT_MOVED);
    await this.given.remote.checkoutSession(input.workspaceId, session);
    return (await this.fetched(input, current.receipt, source, true)).path;
  }

  private async own(input: TeamResultTarget, { session, at: project }: Place): Promise<Source> {
    const { remote, device, worktreeBase } = this.given, run = await remote.memberRunForCard(input);
    if (!run || run.id !== input.runId || run.actorId !== session.memberId || run.deviceId !== device.deviceId()) throw new Error(RESULT_GONE);
    if (run.state !== 'succeeded' && run.state !== 'failed') throw new Error(RESULT_UNFINISHED);
    if (session.corrections && run.ownerCorrection && run.ownerCorrection !== 'group') throw Error(RESULT_MOVED);
    const path = localMemberWorktreePath(worktreeBase, input.projectId, run.id);
    if (!path) throw new Error(RESULT_GONE);
    const at = standingOf(path);
    if (repositoryKey(at.commonDir) !== repositoryKey(project.commonDir)) throw new Error(RESULT_OTHER_REPOSITORY);
    return { path, objects: at.objects, head: at.head, base: run.baseCommit, foreign: false, run: { ...run, at } };
  }

  /**
   * Everything about one result on the present state of the project. `work` gets it together with a Git that knows both, right after the last look
   * at the project folder. Only a test or adoption keeps a commit of open files after this call.
   */
  private async read<T>(input: TeamResultTarget, view: CardDiffView | null, work: (found: Found) => T, purpose: 'detail' | 'look' | 'test' | 'adopt'): Promise<T> {
    const place = await this.place(input), { root, at: { head: target, branch } } = place;
    let source: Source, receipt: MemberResult | undefined, known = false, previewOnly = false;
    // A client cannot downgrade a correction to a legacy in-place Git operation.
    if (purpose === 'adopt' && input.transferId &&
      place.session.corrections !== ('correction' in input && input.correction !== undefined)) throw Error(RESULT_MOVED);
    const inspected = input.transferId && place.session.corrections
      ? await inspectCorrection(this.given.remote, input, place.session.memberId) : undefined;
    const correction = inspected?.correction;
    if (input.transferId !== undefined) {
      receipt = inspected?.receipt ?? await this.receipt(input);
      const { baseCommit: base, headCommit: head } = receipt.manifest;
      if (correction) {
        const switched = receipt.decision === 'adopted' && target === head;
        if (!switched && target !== base) {
          // A local commit is never a substitute for the agreed base. An exact
          // local base object permits a comparison, never a test or a decision.
          if (receipt.decision === 'adopted' || !await hasLocalReviewCommit(root, base)) throw Error(NEED_TEAM_COPY);
          if (purpose !== 'look' && purpose !== 'detail') throw Error(REVIEW_ON_TEAM_COPY);
          previewOnly = true;
        }
        // Even a locally known commit is not proof that the owner's copy passed the package checks.
        source = await this.fetched(input, receipt, root, true, switched);
      } else {
        known = contains(gitIn(root), head, target);
        source = known ? { path: root, objects: place.at.objects, head, base, foreign: true } : await this.fetched(input, receipt, root);
      }
    } else source = await this.own(input, place);
    // The own state may have been left behind while the package was on its way.
    await this.given.remote.checkoutSession(input.workspaceId, place.session);

    // Keep comparison, expanded lines and image reads entirely in the checked
    // package repository. Keep binding the request to the actual folder below.
    const comparison = previewOnly ? { ...place, root: source.path, at: standingOf(source.path) } : place;
    const result = await withBoth(comparison, source, async (git, settings) => {
      const keep = purpose === 'test' || purpose === 'adopt';
      const { base, run } = source, left = run ? openFiles(source.path) : [], open = left.length ? openCommit(source, left, keep ? {} : settings) : undefined;
      const head = open?.head ?? source.head, ancestry = known ? 'inside' : correction ? 'ahead' : ancestryOf(git, target, head);
      // What another card brought stays out, also when it was in the project while this one was at work.
      const { books } = this.given, out = correction ? [] : (books ?? this.adoptions).out(input, git, target).filter(row => row.card_id === input.cardId && stillHas(git, head, row));
      const adopted = correction ? receipt?.decision === 'adopted' : !open?.blocker && head !== base && ancestry === 'inside' && !out.some(row => row.result_head === head);
      const joined: Joined = adopted ? { tree: treeOf(git, target), joined: false, ancestry, conflicts: [], parents: [], back: [] } : joinStates(git, previewOnly ? base : target, head, out, ancestry);
      const range = adopted || previewOnly || joined.conflicts.length ? [base, head] : [target, joined.tree];
      const diff: DiffGit = (args, max) => git(args, { max }).output;
      // These objects are immutable. Test preparation verifies this exact tree again before checkout.
      const scripts = adopted || previewOnly ? null : topFiles(git, [target, joined.tree], purpose === 'test' ? [PACKAGE, ...LOCKS] : [PACKAGE]);
      const sameLocks = purpose === 'test' && !!scripts && LOCKS.every(name => scripts(target, name) === scripts(joined.tree, name));

      // Everything up to here only depends on commits, which nobody can change. What follows can be different every moment.
      await breathe();
      // The assignment may have changed since preview or while the package was downloading.
      // Check before the final synchronous inspection of the folder and the subsequent Git move.
      let reviewBlocker: string | undefined;
      if ((purpose === 'look' || purpose === 'adopt' || correction && purpose === 'test') && !books && !adopted) {
        try {
          const proof = await this.given.remote.checkResultAdoption({ workspaceId: input.workspaceId, projectId: input.projectId,
            expectedMemberId: place.session.memberId, cardId: input.cardId, runId: receipt?.manifest.runId ?? input.runId!,
            transferId: input.transferId ?? null });
          if (correction ? !proof || proof.accepted || proof.baseCommit !== base || proof.headCommit !== head ||
            proof.revision !== correction.expectedRevision : !!proof) throw Error(RESULT_MOVED);
        } catch (error) {
          if (purpose !== 'look') throw error;
          // The owner can inspect a package while its review is still pending.
          reviewBlocker = error instanceof Error ? error.message : RESULT_DENIED;
        }
        await this.given.remote.checkoutSession(input.workspaceId, place.session);
      }
      if (inspected) {
        // A cached comparison is still private. Bind it to a live, authorized receipt even for a detail request.
        const { session, selected } = place;
        const now = await inspectCorrection(this.given.remote, input, session.memberId);
        await this.given.remote.checkoutSession(input.workspaceId, session);
        if (!sameInspection(inspected, now) || this.given.device.deviceId() !== place.deviceId ||
          this.given.device.checkout(input.workspaceId, input.projectId, session.memberId) !== selected ||
          relativeTo(root, selected) || !stillAtTeamCheckout(selected, target)) throw Error(RESULT_MOVED);
      }
      // A running agent owns these unsaved files. Keep them out of the owner's view and refuse any write.
      const occupied = !adopted && this.given.occupied(root);
      const kept = adopted || occupied || previewOnly ? [] : openFiles(root), stamp = previewOnly ? REVIEW_ON_TEAM_COPY : projectStamp(root, kept);
      // Changing test scripts must invalidate the previous preview and any evidence collected for it.
      const canContinue = correction?.continuation && canContinueCorrection(diff, base, head, correction.continuation.paths);
      const token = sha(JSON.stringify([input.workspaceId, input.projectId, place.session.memberId, this.script(input),
        input.cardId, input.transferId ?? input.runId, root, branch, target, head, stamp, joined.conflicts.length ? joined.conflicts : joined.tree,
        ...(correction ? [correction.expectedRevision, correction.impact?.token, correction.amendment?.token,
          correction.continuation?.token, canContinue, base, place.deviceId, place.session.fingerprint, place.selected, adopted] : []),
        ...(books ? [books.stamp(input)] : [])]));
      const shown = view && compared(diff, range, head, view, token);
      const test = !scripts || joined.conflicts.length ? null : this.testOf(input, scripts(target, PACKAGE), scripts(joined.tree, PACKAGE), token);
      // First, because what an agent has open there would look like changes of the owner.
      const reason = adopted ? null : previewOnly ? REVIEW_ON_TEAM_COPY : occupied ? AGENT_THERE : reviewBlocker ?? (receipt && books?.blocker(input, receipt));
      const blocker = adopted ? null : reason ? { reason, files: [] } : open?.blocker ?? blockerOf(place, kept, git, source, joined, !!correction);
      const state: State = { token, adopted, branch, ...correction && { correction }, ...(canContinue !== undefined && { canContinue }), joined: joined.joined, conflicts: joined.conflicts, blocker, test,
        ...(scripts && !test && otherScripts(scripts(joined.tree, PACKAGE)) && { others: true }), ...(kept.length > 0 && { openFiles: true }) };
      if (adopted && books && receipt && receipt.decision !== 'adopted')
        books.arrived(input, { receipt, head, root, branch: branch ?? '', repositoryKey: repositoryKey(place.at.commonDir), token, span: stepWith(git, head, base, target), back: [] });
      const testHash = purpose === 'test' && scripts && test ? scriptIn(scripts(joined.tree, PACKAGE), test.script)?.lifecycleHash : undefined;
      return { adopted, out: out.some(row => row.result_head === head), answer: work({ stamp, sameLocks, testHash, state, shown, git: diff, range, place: comparison, source: { ...source, head }, receipt, joined, settings }) };
    });
    // The server did not hear about it the last time.
    if (correction) return result.answer;
    if (result.adopted && receipt && receipt.decision !== 'adopted') await this.tell(input);
    else if (receipt?.decision === 'adopted' && result.out) await this.untell(input);
    return result.answer;
  }
  /** The same together with the comparison, for whoever shows it. */
  private seen<T>(input: TeamResultTarget, view: CardDiffView, work: (look: TeamResultLook, found: Found) => T): Promise<T> {
    return this.read(input, view, found => work({ ...found.shown!, ...found.state }, found), 'detail');
  }

  /** The script a person chose for this project, otherwise the one that npm calls its test. */
  private script({ workspaceId, projectId }: TeamResultTarget): string {
    if (this.given.books) return this.given.books.script(projectId) ?? 'test';
    return (this.given.db.prepare('SELECT script_name AS name FROM team_result_test_scripts WHERE workspace_id = ? AND project_id = ?').get(workspaceId, projectId) as { name: string } | undefined)?.name ?? 'test';
  }
  private testOf(input: TeamResultTarget, now: string | null, then: string | null, token: string): TeamResultTest | null {
    // A name that no state knows must not make the usual test disappear.
    const named = this.script(input), script = scriptIn(now, named) || scriptIn(then, named) ? named : 'test', before = scriptIn(now, script), after = scriptIn(then, script), body = after?.body ?? '';
    if ((!before || placeholder(before.body)) && (!after || placeholder(body))) return null;
    const found = this.evidence.get(token), changed = before?.lifecycleHash === after?.lifecycleHash ? null : [after?.pre, body, after?.post].filter(Boolean).join('\n');
    return { script, changed, state: found?.state ?? 'open', output: found?.state === 'running' ? '' : found?.output ?? '' };
  }

  look(input: TeamResultTarget & { view?: CardDiffView }): Promise<TeamResultLook> {
    return this.read(input, checkedDiffView(input?.view ?? FULL_CARD_DIFF, ['base']), found => ({ ...found.shown!, ...found.state }), 'look');
  }
  expand(input: TeamResultTarget & Omit<ExpandCardDiff, 'cardId'>): Promise<ExpandedCardDiff> {
    checkedDiffPaths(input?.paths);
    return this.seen(input, checkedDiffView(input, ['base']), (look, { git, range }) => expandChanges(git, range, look, input));
  }
  pictures(input: TeamResultTarget & Omit<ExpandCardDiff, 'cardId'>): Promise<DiffPicture[]> {
    checkedDiffPaths(input?.paths);
    return this.seen(input, checkedDiffView(input, ['base']), (look, { git, range, place, settings }) => diffPictures(git, storedBytes(place.root, settings), range, look, input));
  }

  /** Another script than the one before, for example because the usual one never ends by itself. */
  async setScript(input: TeamResultTarget, script: string): Promise<void> {
    await this.access(input);
    if (typeof script !== 'string' || !/^(?!-)[a-zA-Z0-9:_-]{1,64}$/.test(script)) throw new Error('Only a simple npm script name is allowed.');
    if (this.given.books) return this.given.books.setScript(input.projectId, script);
    this.given.db.prepare('INSERT INTO team_result_test_scripts (workspace_id, project_id, script_name) VALUES (?, ?, ?) ON CONFLICT(workspace_id, project_id) DO UPDATE SET script_name = excluded.script_name')
      .run(input.workspaceId, input.projectId, script);
  }

  /** Runs the test in a copy that is thrown away. It executes the code of the result on this device, so a person starts it. */
  async test(input: TeamResultTarget & { token: string }): Promise<TeamResultTest> {
    const stopper = new AbortController(), startedAt = new Date().toISOString();
    const { test, folder, checkout, packages, locked, session, deviceId, selection, approved, inspected } = await this.read(input, null, ({ state, place, source, joined, sameLocks, testHash, receipt }) => {
      if (state.token !== input.token) throw new Error(RESULT_MOVED);
      if (!state.test || state.blocker || !testHash) throw new Error(state.blocker?.reason ?? RESULT_NO_TEST);
      if (state.test.state === 'running') throw new Error('This test is already running.');
      const copy = makeCopy(place, source, joined, sameLocks);
      this.evidence.set(state.token, { state: 'running', output: '', startedAt, stopper });
      const inspected = state.correction && receipt ? { receipt, correction: state.correction } : null;
      return { test: state.test, session: place.session, deviceId: place.deviceId, inspected, selection: this.script(input), approved: testHash, ...copy };
    }, 'test');
    const { token } = input;
    const sameSession = this.given.remote.sessionGuard?.(input.workspaceId);
    const localSession = async () => {
      await this.given.remote.checkoutSession(input.workspaceId, session);
      if (sameSession?.() === false || this.given.device.deviceId() !== deviceId) throw Error(RESULT_DENIED);
    };
    try {
      const check = async () => {
        stopper.signal.throwIfAborted();
        const current = await this.access(input, session);
        if (inspected && (!current.corrections ||
          !sameInspection(inspected, await inspectCorrection(this.given.remote, input, session.memberId)))) throw Error(RESULT_MOVED);
        await localSession();
        stopper.signal.throwIfAborted();
        if (current.memberId !== session.memberId || selection !== this.script(input) ||
            npmScriptApprovalHash(checkout, test.script) !== approved) throw new Error(RESULT_MOVED);
      };
      const copied = packages && await copyPackages(packages, checkout, stopper.signal);
      await check();
      const done = !copied && locked && await runNpm(checkout, ['ci'], TEST_TIMEOUT_MS, stopper.signal);
      if (done && !done.timedOut && done.exitCode === 0) await check();
      const result = done && (done.timedOut || done.exitCode !== 0) ? done : await runNpm(checkout, ['run', test.script], TEST_TIMEOUT_MS, stopper.signal);
      // Test output belongs to the original session. Finishing npm needs no further network request.
      await localSession();
      if (stopper.signal.aborted) this.evidence.delete(token);
      else this.evidence.set(token, { state: result.exitCode === 0 && !result.timedOut ? 'passed' : 'failed', output: result.output, startedAt, endedAt: new Date().toISOString() });
    } catch (error) {
      this.evidence.delete(token);
      if (!stopper.signal.aborted) throw error;
      // Stopping the process discards its output, but the reply still describes the old script.
      await localSession();
    } finally { discardFolder(folder); }
    const found = this.evidence.get(token);
    return { ...test, state: found?.state ?? 'open', output: found?.output ?? '' };
  }
  stopTest({ token }: { token: string }): void { this.evidence.get(token)?.stopper?.abort(); }

  /** A correction is published as the new team base. No reference in the selected folder is moved. */
  private async adoptCorrection(input: TeamResultTarget & AdoptTeamResult): Promise<AdoptedTeamResult> {
    const { remote, device, db, appDataDirectory } = this.given;
    const { workspaceId, projectId, transferId, cardId, correction } = input;
    if (!correction || !transferId || this.given.books || !remote.shareMemberCorrection) throw Error(RESULT_MOVED);
    const checked = await this.read(input, null, ({ stamp, place, source, state, receipt }) => {
      if (!receipt || !place.session.corrections || !sameCorrection(correction, state.correction)
        || (input.prepareOnly !== undefined && (input.prepareOnly !== true || !state.adopted))
        || (correction.continuation
          ? typeof state.canContinue !== 'boolean' || !(input.continuationDecision === 'replace' ||
            (input.continuationDecision === 'continue' && state.canContinue))
          : input.continuationDecision !== undefined)
        || state.token !== input.token || state.conflicts.length) throw Error(RESULT_MOVED);
      if (state.blocker) throw Error(state.blocker.reason);
      if (!state.adopted && (state.test ? state.test.state !== 'passed' : input.untested !== true))
        throw Error(state.test ? RESULT_UNTESTED : RESULT_NO_TEST);
      if (this.given.busy(repositoryKey(place.at.commonDir))) throw Error(RESULT_MOVED);
      return { place, stamp, receipt, reviewPath: source.path, adopted: state.adopted, script: this.script(input) };
    }, 'adopt');
    const { session, at, selected, root, deviceId } = checked.place;
    const { memberId, fingerprint } = session;
    const { runId } = checked.receipt.manifest;
    const sameSession = remote.sessionGuard?.(workspaceId);
    const { baseCommit, headCommit, expectedRevision } = correction;
    const done = { commit: headCommit, branch: '', told: true, revision: expectedRevision + 1 };
    if (checked.adopted && at.head === headCommit) return done;

    // Persist the local copy first. A crash or lost response can then be resolved by checking
    // this exact transfer again, without ever having to guess which files the owner approved.
    const { key, stage } = await prepareCorrectionStage(db, appDataDirectory, { workspaceId, projectId, cardId,
      memberId, fingerprint, runId, deviceId, transferId, baseCommit, headCommit, expectedRevision,
      head: at.head, path: selected, reviewPath: checked.reviewPath });
    const now = await inspectCorrection(remote, input, memberId);
    if (!sameInspection({ receipt: checked.receipt, correction }, now)) throw Error(RESULT_MOVED);
    const actor = await this.access(input, session);
    await remote.checkoutSession(workspaceId, session);
    // Another window or an editor can change the pending copy during those requests.
    await reviewCheckoutPath(appDataDirectory, stage.checkout);
    if (sameSession?.() === false) throw Error(reviewBaseMessages.denied);
    if (JSON.stringify(correctionStage(db, key, headCommit)) !== JSON.stringify(stage)
      || !actor.corrections || actor.memberId !== memberId || device.deviceId() !== deviceId
      || device.checkout(workspaceId, projectId, memberId) !== selected || relativeTo(root, selected)
      || this.given.busy(repositoryKey(at.commonDir)) || this.given.occupied(root)
      || this.script(input) !== checked.script || !stillAtTeamCheckout(selected, at.head)
      || (!checked.adopted && checked.stamp !== projectStamp(root, openFiles(root)))) throw Error(RESULT_MOVED);
    if (!checked.adopted) {
      const result = await remote.shareMemberCorrection({ workspaceId, projectId, expectedMemberId: memberId,
        cardId, transferId, runId, baseCommit, headCommit, expectedRevision, confirmed: true,
        ...(correction.impact && { expectedImpact: correction.impact.token }),
        ...(correction.impact?.running && { expectedRunning: correction.impact.running }),
        ...(correction.amendment && { expectedAmendment: correction.amendment.token }),
        ...(correction.continuation && (input.continuationDecision === 'continue'
          ? { expectedContinuation: correction.continuation.token } : { expectedReplacement: correction.continuation.token })) }, session, sameSession);
      if (result.commit !== headCommit || result.revision !== done.revision || result.cardId !== cardId ||
        result.transferId !== transferId || result.runId !== runId || result.projectId !== projectId) throw Error(RESULT_MOVED);
    }
    this.evidence.delete(input.token);
    return done;
  }

  /** The one place that moves the branch of the project, and only forwards. Everything is looked at again right before. */
  async adopt(input: TeamResultTarget & AdoptTeamResult): Promise<AdoptedTeamResult> {
    if (input?.confirm !== true) throw new Error(RESULT_MOVED);
    if (input.correction !== undefined || input.prepareOnly !== undefined || input.continuationDecision !== undefined)
      return this.adoptCorrection(input);
    const { books } = this.given;
    let memberId = '', head = '', column: string | null = null;
    const done = await this.read(input, null, ({ stamp, state, place, source, receipt, joined }) => {
      const { root, at: { head: target, branch, commonDir } } = place;
      memberId = place.session.memberId;
      if (state.correction || state.token !== input.token) throw new Error(RESULT_MOVED);
      if (state.adopted) return { branch: branch ?? '', commit: target };
      if (joined.conflicts.length) throw new Error(RESULT_CONFLICTS);
      if (state.blocker) throw new Error(state.blocker.reason);
      if (state.test ? state.test.state !== 'passed' : input.untested !== true) throw new Error(state.test ? RESULT_UNTESTED : RESULT_NO_TEST);
      if (this.given.busy(repositoryKey(commonDir))) throw new Error('Another card is going into this target branch right now.');
      const git = gitIn(root);
      if (source.path !== root && source.foreign) git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-maintenance', source.path, source.head]);
      const again = joinStates(git, target, source.head, joined.back, joined.ancestry);
      if (again.tree !== joined.tree || again.conflicts.length) throw new Error(RESULT_MOVED);
      const commit = commitJoined(git, again, source.head);
      const move = () => {
        // Check the branch, HEAD and open files together at the last possible moment, inside the reservation.
        withoutHooks(options => moveForward(root, target, commit, args => git([...options, ...args]), undefined,
          { branch: branch!, stamp, changed: RESULT_MOVED }));
        if (commitOf(git, 'HEAD') !== commit) throw new Error(RESULT_NOT_THERE);
      };
      const settled = !books && joined.back.length ? this.adoptions.begin(joined.back as TeamAdoption[], root, [target, commit]) : null;
      if (books) {
        const { output, startedAt, endedAt } = this.evidence.get(state.token) ?? {};
        column = books.adopt(input, { receipt: receipt!, head: source.head, root, branch: branch!, repositoryKey: repositoryKey(commonDir), token: state.token, span: [target, commit], back: joined.back,
          ...(state.test && { test: { script: state.test.script, output: output!, startedAt: startedAt!, endedAt: endedAt! } }) }, move);
      } else try { move(); } catch (error) { settled?.(); throw error; }
      // It is in the project now, whatever comes of this.
      if (settled) settled();
      else try { this.given.adopted?.(root, target, commit); } catch { /* The next adoption takes it along. */ }
      if (!books) this.adoptions.entered(input, head = source.head, root, branch!, [target, commit]);
      if (source.run) {
        const before = commitOf(gitIn(source.path), 'HEAD');
        if (before !== source.head) settleFolder(source, before);
      }
      return { branch: branch!, commit };
    }, 'adopt');
    this.evidence.delete(input.token);
    const told = input.transferId === undefined || await this.tell(input);
    const { workspaceId, projectId, cardId } = input, scope = { workspaceId, projectId, expectedMemberId: memberId };
    if (!books && told) column = await finishAdoptedCard(this.given.remote, scope, cardId, (from, to) => this.adoptions.finished(input, head, from, to));
    if (!books && column) this.finished.push({ scope, cardId });
    return { ...done, told, ...(column && { column }) };
  }
  /** Everybody starts from the adopted state now. */
  async shared({ workspaceId, projectId }: { workspaceId: string; projectId: string }): Promise<void> {
    const of = this.finished.filter(({ scope }) => scope.workspaceId === workspaceId && scope.projectId === projectId);
    this.finished = this.finished.filter(item => !of.includes(item));
    if (of.length) await releaseBehind(this.given.remote, of.at(-1)!.scope, new Set(of.map(item => item.cardId)));
  }

  /** What the project went through with one result, or `null` when it is not in there. */
  private async change(input: TeamResultTarget): Promise<(Change & { head: string; row?: TeamAdoption; scope: AdoptionScope; title: string }) | null> {
    const { remote, busy, occupied } = this.given, place = await this.place(input), { root } = place, git = gitIn(root), { workspaceId, projectId, cardId } = input;
    if (place.session.corrections && input.transferId) return null;
    const receipts = await remote.memberResults(input), own = input.transferId === undefined ? await this.own(input, place) : undefined;
    const manifest = own ? undefined : (await this.receipt(input)).manifest, head = own?.head ?? manifest!.headCommit, base = own?.base ?? manifest!.baseCommit;
    const scope = { workspaceId, projectId, expectedMemberId: place.session.memberId }, cards = await remote.board({ ...scope, cards: 'all' }).then(board => board.cards, () => []);
    // The own state may have been left behind while the server answered.
    await remote.checkoutSession(workspaceId, place.session);
    const rows = this.adoptions.of(input), row = rows.find(item => item.card_id === cardId && item.result_head === head), branch = row?.branch ?? place.at.branch;
    if (!branch || head === base) return null;
    const target = commitOf(git, `refs/heads/${branch}`);
    if (!contains(git, head, target) || (row?.state === 'out' && contains(git, row.left_after!, target))) return null;
    const span: Span = row && contains(git, row.adopted_after, target) ? [row.adopted_before, row.adopted_after] : stepWith(git, head, base, target);
    const titleOf = (id: string) => cards.find(card => card.id === id)?.title, arrived = [
      ...rows.filter(item => item.state === 'in').map(item => ({ id: item.card_id, head: item.result_head, span: [item.adopted_before, item.adopted_after] as const })),
      ...receipts.map(({ manifest: { cardId: id, headCommit, baseCommit } }) => ({ id, head: headCommit, span: [baseCommit, headCommit] as const })),
    ].flatMap(({ id, ...item }) => id === cardId ? [] : [{ ...item, card: { id, title: titleOf(id) ?? '' } }]).filter(({ card }) => card.title);
    const since = new Set(git(['rev-list', `${span[1]}..${target}`, '--']).output.split('\n')), inside = new Set(arrived.filter(item => since.has(item.head)).map(({ card }) => card.id));
    return { root, branch, way: 'back', span, head, row, scope, title: subject(titleOf(cardId) ?? own?.run?.cardTitle ?? ''), name: [workspaceId, projectId, cardId, head], studio: false,
      earlier: rows.some(item => item.card_id === cardId && item.result_head !== head && item.state === 'in' && contains(git, item.adopted_after, span[0])),
      needed: cards.filter(card => inside.has(card.id) && card.runGate?.dependencies.some(link => link.prerequisiteCardId === cardId)).map(({ id, title }) => ({ id, title })),
      later: (_git, commits) => [...rows.flatMap(({ state, adopted_before, adopted_after, left_before, left_after }) => left_after && commits.has(left_after)
        ? [{ span: [left_before!, left_after] as const }, ...state === 'out' ? [{ span: [adopted_before, adopted_after] as const }] : []] : []), ...arrived.filter(item => commits.has(item.head))],
      occupied: () => occupied(root), busy: () => busy(repositoryKey(place.at.commonDir)),
      script: (own, tree) => {
        const json = topFiles(own, [tree], [PACKAGE])(tree, PACKAGE), named = this.script(input), script = scriptIn(json, named) ? named : 'test', found = scriptIn(json, script);
        return found && !placeholder(found.body) ? script : null;
      } };
  }
  private async known(input: TeamResultTarget) {
    const change = await this.change(input);
    if (!change) throw new Error(TAKE_BACK_MOVED);
    return change;
  }
  async lookAtTakeBack(input: TeamResultTarget & { view?: CardDiffView }): Promise<TakeBackLook | null> {
    const change = await this.change(input);
    return change && lookWithout(change, checkedDiffView(input.view ?? FULL_CARD_DIFF, ['base']), ({ look }) => look);
  }
  async expandTakeBack(input: TeamResultTarget & Omit<ExpandCardDiff, 'cardId'>): Promise<ExpandedCardDiff> { return expandWithout(await this.known(input), input); }
  async picturesOfTakeBack(input: TeamResultTarget & Omit<ExpandCardDiff, 'cardId'>): Promise<DiffPicture[]> { return picturesWithout(await this.known(input), input); }
  async testTakeBack(input: TeamResultTarget & { token: string }): Promise<TakeBackTest> { return testWithout(await this.known(input), input.token); }
  recoverTakeBacks(): void { this.adoptions.recover(); }

  /** The project goes on without this result. Afterwards it can be adopted like the first time. */
  async takeBack(input: TeamResultTarget & TakeBackConsent, given: { beforeGit?: () => void; afterGit?: () => void } = {}): Promise<TakenBack> {
    const change = await this.known(input), { root, branch, span, head, scope, title } = change;
    const commit = moveWithout(change, input, title, (before, after) => {
      if (change.row?.state !== 'in') this.adoptions.entered(input, head, root, branch, span);
      const row = this.adoptions.of(input).find(item => item.card_id === input.cardId && item.result_head === head)!, settled = this.adoptions.begin([row], root, [before, after]);
      given.beforeGit?.();
      return () => { given.afterGit?.(); return settled(); };
    });
    this.finished = this.finished.filter(item => item.cardId !== input.cardId);
    const told = input.transferId === undefined ? undefined : await this.untell(input);
    const column = await reopenCard(this.given.remote, scope, input.cardId, change.row?.from_column_id && change.row.to_column_id ? { from: change.row.from_column_id, to: change.row.to_column_id } : null);
    return { way: 'back', branch, commit, ...(told !== undefined && { told }), ...(column && { column }) };
  }

  /** The colleague reads that it did not go into the project. It can still be adopted later. */
  async decline(input: TeamResultTarget & { transferId: string }): Promise<void> {
    const session = await this.access(input);
    if (session.corrections) {
      // The owner can decline the named delivery even when a later approval has moved the base.
      const { remote } = this.given;
      if (!remote.inspectMemberCorrection) throw Error(reviewBaseMessages.legacy);
      const { receipt } = await remote.inspectMemberCorrection({ ...input, expectedMemberId: session.memberId });
      if (receipt.decision === 'adopted' || receipt.manifest.transferId !== input.transferId ||
        receipt.manifest.cardId !== input.cardId) throw Error(RESULT_MOVED);
      await remote.checkoutSession(input.workspaceId, session);
    } else await this.receipt(input);
    await this.given.remote.decideMemberResult({ ...input, expectedMemberId: session.memberId }, 'declined');
    if (session.corrections) return;
    this.discard(input.transferId);
  }

  /** The branch has moved already, so a server without an answer changes nothing about that. */
  private async tell(input: TeamResultTarget): Promise<boolean> {
    this.discard(input.transferId!);
    try { await this.given.remote.decideMemberResult({ ...input, transferId: input.transferId! }, 'adopted'); return true; }
    catch { return false; }
  }
  /** The colleague reads that it is not in the project any more. A team server from before that keeps the first answer. */
  private async untell(input: TeamResultTarget): Promise<boolean> {
    try { await this.given.remote.decideMemberResult({ ...input, transferId: input.transferId! }, 'taken-back'); return true; }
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

/** The joined state in a copy, with the packages that belong to it. */
function makeCopy({ root, at: { objects, head: target } }: Place, source: Source, joined: Joined, sameLocks: boolean) {
  const { folder, checkout } = stateCopy(root, [objects, source.objects], own => {
    const again = joinStates(own, target, source.head, joined.back, joined.ancestry);
    if (again.tree !== joined.tree) throw new Error(RESULT_MOVED);
    return commitJoined(own, again, source.head);
  });
  try {
    // Other packages than the ones in the project folder come exactly as the lockfile names them.
    return { folder, checkout, packages: sameLocks ? root : null, locked: LOCKS.some(name => existsSync(join(checkout, name))) };
  } catch (error) { removeFolder(folder); throw error; }
}
