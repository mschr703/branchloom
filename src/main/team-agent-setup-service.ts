import type { TeamAgentBase, TeamAgentScope, PublishTeamAgentBase, TeamAgentSetup } from '../shared/team-agent-setup';
import type Database from 'better-sqlite3';
import { validBaseCommit, type TeamBaseBranches, type TeamBaseSetting } from '../shared/team-card-base';
import { branches, commitOf, movedBranch, repositoryOf } from './git-defaults';
import { fetchCheckout, uploadedCommit } from './git-fetch';
import type { GitFetchProblem } from '../shared/git-defaults';
import { validProjectPath, type CheckedProjectPath } from '../shared/team-agent-context';
import { pathsInCommit } from './git-paths';
import type { ReviewBaseLocal } from '../shared/team-review-base';
import { reviewBaseMessages } from '../shared/team-review-base';
import { teamTerminalMessages } from '../shared/team-terminal';
import { heldMemberRuns, heldReviews } from './device-runs';
import { validManagerId } from '../shared/team-manager-check-validation';
import { COMMIT, jointHash } from './team-joint-files';
import { discardReviewCandidate, hasLocalReviewCommit, makeReviewCheckout, reviewCheckoutPath } from './team-joint-checkout';
import { installLocalReviewBase, savedStage, stageKey } from './team-review-base-local';
import { localMemberWorktreePath, type TeamMemberDevice } from './team-member-device';
import type { TeamRemoteClient } from './team-remote-client';
import { emptyTeamCommit } from './team-agent-seed';
import { needsShortCheckout, prepareEmptyTeamCheckout, readTeamCheckoutHead, stillAtTeamCheckout } from './team-agent-checkout';

type Remote = Pick<TeamRemoteClient, 'workspace' | 'teamAgentBase' | 'saveTeamAgentBase' | 'checkoutSession' | 'memberRunForCard' | 'jointResult'>;
type Device = Pick<TeamMemberDevice, 'checkout' | 'setCheckout' | 'deviceId'>;
type Session = Awaited<ReturnType<Remote['checkoutSession']>>;

const changed = reviewBaseMessages.changed;
const noAccess = 'Für dieses Projekt fehlt die Startberechtigung. Bitte den Owner um Freigabe.';
const signIn = 'Git ist hier nicht angemeldet. Hole den neuen Stand selbst in deinen Ordner, zum Beispiel mit „Fetch origin“ in GitHub Desktop.';
/** What the person can do, never what Git said: that can contain addresses. */
const notFetched: Record<GitFetchProblem, string> = {
  'no-remote': 'Dein Ordner ist mit keinem gemeinsamen Repository verbunden. Wähle einen Ordner, den du zum Beispiel von GitHub geklont hast.',
  'sign-in': signIn, program: signIn,
  missing: 'Das Repository wurde nicht gefunden. Prüfe, ob dein GitHub-Konto Zugriff darauf hat.',
  offline: 'Das Repository ist gerade nicht erreichbar. Prüfe deine Internetverbindung.',
  failed: 'Der neue Stand ließ sich nicht holen. Hole ihn selbst in deinen Ordner, zum Beispiel mit „Fetch origin“ in GitHub Desktop.',
};
const notUploaded = 'Der neue Stand ist noch nicht hochgeladen. Bitte den Owner, ihn hochzuladen, zum Beispiel zu GitHub.';

export class TeamAgentSetupService {
  // A candidate is never an active checkout until the owner confirms the pinned commit.
  private readonly candidates = new Map<string, { actor: string; path: string; head: string; revision: number }>();

  constructor(private readonly remote: Remote, private readonly device: Device,
    private readonly userDataDirectory: string, private readonly pickFolder: () => Promise<string | null>,
    private readonly db?: Database.Database) {
    if (db) installLocalReviewBase(db);
  }

  private async access(scope: TeamAgentScope, ownerOnly = false, previous?: Session, denied: string = noAccess) {
    const { workspaceId, projectId } = scope;
    const actor = previous ?? await this.remote.checkoutSession(workspaceId);
    if (scope.expectedMemberId !== undefined && scope.expectedMemberId !== actor.memberId) throw new Error(denied);
    const workspace = await this.remote.workspace(workspaceId, actor);
    const project = workspace.projects.find((item) => item.id === projectId);
    if (workspace.member.id !== actor.memberId || !project?.canStartAgent ||
      (ownerOnly && workspace.member.role !== 'owner')) throw new Error(denied);
    return this.remote.checkoutSession(workspaceId, actor);
  }

  private async status(scope: TeamAgentScope, base: TeamAgentBase, actor: Session): Promise<TeamAgentSetup> {
    await this.remote.checkoutSession(scope.workspaceId, actor);
    const checkoutPath = this.device.checkout(scope.workspaceId, scope.projectId, actor.memberId);
    // A moved or deleted folder must not prevent choosing a replacement.
    const localCommit = checkoutPath ? await readTeamCheckoutHead(checkoutPath).catch(() => null) : null;
    // Older deep managed folders are left intact. Offer explicit re-preparation on this device.
    const reprepare = checkoutPath && base.kind === 'empty' &&
      needsShortCheckout(this.userDataDirectory, checkoutPath, scope.workspaceId, scope.projectId);
    // The folder may have gone on, for example with an adopted result. A run only needs the shared commit in it.
    const known = !!base.commit && !!localCommit && (localCommit === base.commit || await hasLocalReviewCommit(checkoutPath!, base.commit));
    await this.remote.checkoutSession(scope.workspaceId, actor);
    const fetchable = !known && !!checkoutPath && !!localCommit && base.kind !== 'empty' && this.canFetch(scope, base, actor, checkoutPath, localCommit);
    return { ...base, checkoutPath, localCommit, ready: known && !reprepare, ...fetchable && { canFetch: true as const } };
  }

  private canFetch(scope: TeamAgentScope, base: TeamAgentBase, actor: Session, path: string, head: string): boolean {
    if (!base.commit || uploadedCommit(path, head) === null) return false;
    // A copy that this device already prepared for the shared commit goes first.
    const key = stageKey({ workspaceId: scope.workspaceId, projectId: scope.projectId, memberId: actor.memberId }, this.device.deviceId(), actor.fingerprint, base.commit, base.revision);
    return !this.db?.prepare('SELECT 1 FROM local_review_base_stages WHERE id = ?').get(key);
  }

  /** Gets the shared commit from the remote of the person's own folder. The folder, its branch and its files stay as they are. */
  async fetchShared(scope: TeamAgentScope, automatic = false): Promise<TeamAgentSetup> {
    const actor = await this.access(scope), base = await this.remote.teamAgentBase(scope, actor.memberId);
    const path = this.device.checkout(scope.workspaceId, scope.projectId, actor.memberId);
    if (!path || !base.commit) throw new Error(changed);
    if (!await hasLocalReviewCommit(path, base.commit)) {
      const problem = await fetchCheckout(path, automatic);
      if (problem) throw new Error(notFetched[problem]);
      if (!await hasLocalReviewCommit(path, base.commit)) throw new Error(notUploaded);
    }
    // The project can have gone on in the meantime.
    return this.status(scope, await this.remote.teamAgentBase(scope, actor.memberId), actor);
  }

  /** `upload` also says whether the remote has the commit of the folder. That costs a few calls of Git, so nobody asks for it regularly. */
  async read({ upload, ...scope }: TeamAgentScope & { upload?: boolean }): Promise<TeamAgentSetup> {
    const actor = await this.access(scope);
    const setup = await this.status(scope, await this.remote.teamAgentBase(scope, actor.memberId), actor);
    const uploaded = upload && setup.checkoutPath && setup.localCommit ? uploadedCommit(setup.checkoutPath, setup.localCommit) : null;
    return uploaded === null ? setup : { ...setup, uploaded };
  }

  /** Shared by legacy coordinator setup and the worker. Identity comes from the authenticated workspace. */
  async localCheckout(scope: TeamAgentScope) {
    const actor = await this.access(scope);
    const checkoutPath = this.device.checkout(scope.workspaceId, scope.projectId, actor.memberId);
    return { checkoutPath, actor };
  }

  /** The branches of the person's own checkout, and what it knows about a base. Nothing about it leaves the device. */
  async baseBranches(scope: TeamAgentScope & { base?: TeamBaseSetting }): Promise<TeamBaseBranches> {
    const { checkoutPath } = await this.localCheckout(scope);
    if (!checkoutPath) return { checkout: false, branches: [], known: null, moved: null };
    const { root } = repositoryOf(checkoutPath);
    const all = branches(root), base = scope.base && validBaseCommit(scope.base.commit) ? scope.base : null;
    return { checkout: true, branches: all, known: base && commitOf(root, base.commit) === base.commit, moved: base && movedBranch(root, base, all) };
  }

  /** Whether the commit that runs of a card start from holds this file or folder. A folder comes back with a slash. */
  async projectPath({ path, commit, ...scope }: TeamAgentScope & { path: string; commit?: string }): Promise<CheckedProjectPath> {
    if (!validProjectPath(path)) throw new Error('Invalid project path.');
    const { checkoutPath } = await this.localCheckout(scope);
    const plain = path.replace(/\/$/, '');
    const found = checkoutPath && validBaseCommit(commit) ? pathsInCommit(checkoutPath, commit, [plain, `${plain}/`]) : null;
    return found ? { checked: true, path: found[0] ?? null } : { checked: false, path };
  }

  async chooseLegacy(scope: TeamAgentScope): Promise<string | null> {
    const actor = await this.access(scope);
    const path = await this.pickFolder();
    if (!path) return null;
    await this.access(scope, false, actor);
    return this.device.setCheckout(scope.workspaceId, scope.projectId, actor.memberId, path);
  }

  /** Existing worktrees have no reliable local owner. Require the exact server receipt before opening one. */
  async ownedWorktree(input: TeamAgentScope & { cardId: string; runId: string }, base: string): Promise<string | null> {
    const actor = await this.remote.checkoutSession(input.workspaceId);
    const run = await this.remote.memberRunForCard(input);
    if (!run || run.workspaceId !== input.workspaceId || run.projectId !== input.projectId ||
      run.cardId !== input.cardId || run.id !== input.runId || run.actorId !== actor.memberId ||
      run.deviceId !== this.device.deviceId() || (run.state !== 'succeeded' && run.state !== 'failed')) return null;
    await this.remote.checkoutSession(input.workspaceId, actor);
    return localMemberWorktreePath(base, input.projectId, run.id);
  }

  async choose(scope: TeamAgentScope & { forPublication?: boolean }): Promise<TeamAgentSetup | null> {
    const key = scope.workspaceId + ':' + scope.projectId;
    this.candidates.delete(key);
    const actor = await this.access(scope, scope.forPublication === true);
    const path = await this.pickFolder();
    if (!path) return null;
    const head = await readTeamCheckoutHead(path);
    const base = await this.remote.teamAgentBase(scope, actor.memberId);
    await this.access(scope, scope.forPublication === true, actor);
    if (base.commit !== head) {
      if (base.canManage && scope.forPublication === true) {
        this.candidates.set(key, { actor: actor.fingerprint, path, head, revision: base.revision });
        const uploaded = uploadedCommit(path, head);
        return { ...base, checkoutPath: path, localCommit: head, ready: false, ...uploaded !== null && { uploaded } };
      }
      if (!base.commit) throw new Error('Bitte den Owner zuerst um einen gemeinsamen Projektstand.');
      // Runs start from the shared commit, so the folder only has to have it. A clone can be older or newer.
      if (!await hasLocalReviewCommit(path, base.commit)) {
        const problem = await fetchCheckout(path);
        if (problem && problem !== 'no-remote') throw new Error(notFetched[problem]);
        if (!await hasLocalReviewCommit(path, base.commit))
          throw new Error(`Der Ordner hat einen anderen Stand. Wähle die Projektkopie mit Commit ${base.commit.slice(0, 8)}.`);
        await this.access(scope, scope.forPublication === true, actor);
      }
    }
    this.device.setCheckout(scope.workspaceId, scope.projectId, actor.memberId, path);
    return this.status(scope, base, actor);
  }

  async prepare(scope: TeamAgentScope): Promise<TeamAgentSetup> {
    const actor = await this.access(scope);
    const base = await this.remote.teamAgentBase(scope, actor.memberId);
    if (base.kind !== 'empty' || base.commit !== emptyTeamCommit(scope.projectId)) throw new Error(changed);
    await this.remote.checkoutSession(scope.workspaceId, actor);
    const path = await prepareEmptyTeamCheckout(this.userDataDirectory, scope.workspaceId, scope.projectId, actor.memberId);
    const current = await this.remote.teamAgentBase(scope, actor.memberId);
    if (current.revision !== base.revision || current.kind !== base.kind || current.commit !== base.commit) throw new Error(changed);
    await this.access(scope, false, actor);
    this.device.setCheckout(scope.workspaceId, scope.projectId, actor.memberId, path);
    return this.status(scope, current, actor);
  }

  /** Link a private copy of the exact current commit. Never reset, switch or clean a user's checkout. */
  async useLocalReviewBase(input: ReviewBaseLocal, checkoutInUse: () => boolean | 'worker' = () => false): Promise<TeamAgentSetup> {
    if (!input || input.confirmed !== true || ![input.workspaceId, input.projectId, input.memberId].every(validManagerId)
      || typeof input.commit !== 'string' || !COMMIT.test(input.commit)
      || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) throw Error(changed);
    const { workspaceId, projectId, memberId, commit, expectedRevision } = input;
    const project = { workspaceId, projectId };
    const actor = await this.access(project, false, undefined, reviewBaseMessages.denied);
    if (actor.memberId !== memberId) throw Error(reviewBaseMessages.denied);
    const device = this.device.deviceId();
    const selected = this.device.checkout(workspaceId, projectId, memberId);
    if (!selected) throw Error(reviewBaseMessages.missing);
    const head = await readTeamCheckoutHead(selected);
    // The local choice can change between displaying the confirmation and the first access check.
    const expected = input.expectedCheckout;
    if (expected !== undefined && (!expected || expected.path !== selected || expected.head !== head || head === commit))
      throw Error(changed);
    const requireIdle = () => {
      const busy = checkoutInUse();
      if (busy === 'worker') throw Error(reviewBaseMessages.active);
      if (busy) throw Error(teamTerminalMessages.active);
      if (this.db && (heldMemberRuns(this.db).some(run => run.workspaceId === workspaceId && run.projectId === projectId)
        || heldReviews(this.db).some(run => run.projectId === projectId))) throw Error(reviewBaseMessages.active);
    };
    if (head !== commit) requireIdle();
    const key = stageKey(input, device, actor.fingerprint, commit, expectedRevision);
    const local = head === commit || await hasLocalReviewCommit(selected, commit);
    if (expected && !local) throw Error(reviewBaseMessages.missing);
    // Prefer a separately acquired Git object over a prior (possibly withdrawn) transfer.
    // A prepared folder is a separate repository and cannot supply objects to the selected one.
    const stage = !local && this.db ? savedStage(this.db, key, input, commit) : null;
    const verify = async () => {
      if (await readTeamCheckoutHead(selected) !== head) throw Error(changed);
      await this.access(project, false, actor, reviewBaseMessages.denied);
      const current = await this.remote.teamAgentBase(project, actor.memberId);
      if (current.kind !== 'commit' || current.repositoryRequired || current.commit !== commit || current.revision !== expectedRevision)
        throw Error(changed);
      if (stage) {
        if (stage.original !== jointHash([selected, head])) throw Error(changed);
        const approval = await this.remote.jointResult(stage.scope, { action: 'review-base-active', confirmed: true,
          deviceId: device, seal: stage.seal, stageId: stage.stageId, commit, expectedRevision }, actor) as Record<string, unknown>;
        if (!approval || Object.entries(stage.scope).some(([k, v]) => approval[k] !== v)
          || approval.seal !== stage.seal || approval.stageId !== stage.stageId || approval.commit !== commit
          || approval.baseRevision !== expectedRevision) throw Error(changed);
      }
      await this.remote.checkoutSession(workspaceId, actor);
      if (this.device.deviceId() !== device || this.device.checkout(workspaceId, projectId, memberId) !== selected)
        throw Error(changed);
      return current;
    };
    const before = await verify();
    if (head === commit) return this.status(project, before, actor);
    if (!local && !stage) throw Error(reviewBaseMessages.missing);
    const copy = stage?.checkout ?? await makeReviewCheckout(this.userDataDirectory, selected, commit)
      .catch(() => { throw Error(reviewBaseMessages.missing); });
    let linked = false;
    try {
      const directory = await reviewCheckoutPath(this.userDataDirectory, copy);
      const current = await verify();
      if (await reviewCheckoutPath(this.userDataDirectory, copy) !== directory) throw Error(changed);
      // Reading the shared base alone does not require the right to start agents.
      await this.access(project, false, actor, reviewBaseMessages.denied);
      // Do not yield between checking the final HEAD and binding this member's new copy.
      if (!stillAtTeamCheckout(selected, head)) throw Error(changed);
      const link = () => {
        if (this.device.deviceId() !== device || this.device.checkout(workspaceId, projectId, memberId) !== selected)
          throw Error(changed);
        requireIdle();
        this.device.setCheckout(workspaceId, projectId, memberId, directory);
        this.db?.prepare('DELETE FROM local_review_base_stages WHERE id = ?').run(key);
      };
      if (this.db) this.db.transaction(link).immediate();
      else link();
      linked = true;
      return { ...current, checkoutPath: directory, localCommit: commit, ready: true };
    } finally {
      if (!stage && !linked) await discardReviewCandidate(this.userDataDirectory, copy);
    }
  }

  /** After an adoption: every new run starts from the state that the owner's own folder has now. The folder is not chosen again. */
  async shareHead({ commit, ...scope }: TeamAgentScope & { commit: string }): Promise<TeamAgentSetup> {
    const actor = await this.access(scope, true), base = await this.remote.teamAgentBase(scope, actor.memberId);
    const path = this.device.checkout(scope.workspaceId, scope.projectId, actor.memberId);
    if (!base.canManage || !path || !validBaseCommit(commit) || await readTeamCheckoutHead(path) !== commit) throw new Error(changed);
    if (base.commit === commit) return this.status(scope, base, actor);
    await this.access(scope, true, actor);
    const { workspaceId, projectId } = scope;
    return this.status(scope, await this.remote.saveTeamAgentBase({ workspaceId, projectId, kind: 'commit', commit, expectedRevision: base.revision }, actor.memberId), actor);
  }

  async publish(input: PublishTeamAgentBase): Promise<TeamAgentSetup> {
    const { workspaceId, projectId, kind, expectedRevision } = input;
    if ((kind !== 'empty' && kind !== 'commit') || (kind === 'empty' && input.commit !== null)
      || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('Ungültiger Projektstand.');
    const scope = { workspaceId, projectId };
    const actor = await this.access(scope, true);
    const current = await this.remote.teamAgentBase(scope, actor.memberId);
    if (!current.canManage || current.revision !== expectedRevision) throw new Error(changed);
    const key = workspaceId + ':' + projectId;
    const candidate = this.candidates.get(key);
    if (kind === 'commit' && (!candidate || candidate.revision !== expectedRevision
      || candidate.actor !== actor.fingerprint || candidate.head !== input.commit)) throw new Error('Bitte wähle den Git-Ordner erneut.');
    await this.remote.checkoutSession(workspaceId, actor);
    const path = kind === 'empty'
      ? await prepareEmptyTeamCheckout(this.userDataDirectory, workspaceId, projectId, actor.memberId)
      : candidate?.path;
    if (!path) throw new Error('Bitte wähle zuerst deinen Git-Ordner.');
    const head = await readTeamCheckoutHead(path);
    if (head !== (kind === 'empty' ? emptyTeamCommit(projectId) : input.commit)
      || (kind === 'commit' && this.candidates.get(key) !== candidate)) {
      throw new Error('Der lokale Stand hat sich geändert. Bitte wähle den Ordner erneut und prüfe den Commit.');
    }
    await this.access(scope, true, actor);
    const saved = await this.remote.saveTeamAgentBase({ ...scope, kind, expectedRevision, commit: head }, actor.memberId);
    await this.remote.checkoutSession(workspaceId, actor);
    this.candidates.delete(key);
    this.device.setCheckout(workspaceId, projectId, actor.memberId, path);
    return this.status(scope, saved, actor);
  }
}
