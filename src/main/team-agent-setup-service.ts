import { randomUUID } from 'node:crypto';
import { teamGitVersionMissing, type ManageOwnerCopy, type TeamAgentBase, type TeamAgentScope,
  type PublishTeamAgentBase, type TeamAgentSetup, type TeamCorrectionSource } from '../shared/team-agent-setup';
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
import { packetDirectory, receivePersonalCorrection, type AutomaticPacket } from './team-receive-correction';
import type { TeamResults } from './team-results';
import { installLocalReviewBase, savedStage, stageKey } from './team-review-base-local';
import { correctionStage, installCorrectionStages } from './team-correction-local';
import { localMemberWorktreePath, type TeamMemberDevice } from './team-member-device';
import type { TeamRemoteClient } from './team-remote-client';
import { emptyTeamCommit } from './team-agent-seed';
import { needsShortCheckout, prepareEmptyTeamCheckout, readTeamCheckoutHead, stillAtTeamCheckout } from './team-agent-checkout';

type Remote = Pick<TeamRemoteClient, 'workspace' | 'teamAgentBase' | 'saveTeamAgentBase' | 'checkoutSession' | 'memberRunForCard' | 'jointResult'>
  & Partial<Pick<TeamRemoteClient, 'checkResultAdoption' | 'currentOwnerCopy' | 'manageOwnerCopy' | 'sessionGuard'>>;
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

// Two different deliveries can point at exactly the same Git commit. Older
// coordinators supply no source, so the final approval check remains mandatory.
function matchesCorrectionSource(candidate: TeamCorrectionSource, source?: TeamCorrectionSource) {
  return !source || (candidate.transferId === source.transferId && candidate.cardId === source.cardId &&
    candidate.runId === source.runId && candidate.baseCommit === source.baseCommit);
}

export class TeamAgentSetupService {
  // A candidate is never an active checkout until the owner confirms the pinned commit.
  private readonly candidates = new Map<string, {
    actor: string; path: string; head: string; revision: number; choiceId: string; guard: (path: string) => void;
  }>();

  constructor(private readonly remote: Remote, private readonly device: Device,
    private readonly userDataDirectory: string, private readonly pickFolder: () => Promise<string | null>,
    private readonly db?: Database.Database,
    private readonly checkoutBusy?: (scope: TeamAgentScope & { memberId: string }) => boolean | 'worker',
    private readonly importApproved?: TeamResults['importApproved']) {
    if (db) { installLocalReviewBase(db); installCorrectionStages(db); }
  }

  requireIdle(scope: TeamAgentScope, memberId: string, extra?: () => boolean | 'worker') {
    const { workspaceId, projectId } = scope;
    const busy = this.checkoutBusy?.({ workspaceId, projectId, memberId }) || extra?.();
    if (busy === 'worker') throw Error(reviewBaseMessages.active);
    if (busy) throw Error(teamTerminalMessages.active);
    if (this.db && (heldMemberRuns(this.db).some(run => run.workspaceId === workspaceId && run.projectId === projectId)
      || heldReviews(this.db).some(run => run.projectId === projectId))) throw Error(reviewBaseMessages.active);
  }

  /** Receiving objects does not require an idle working tree, but it does require the same login. */
  followSession(workspaceId: string) { return this.remote.sessionGuard?.(workspaceId); }

  /** Capture the local binding before a fast-forward. Check directly before writing the working tree. */
  followGuard(scope: TeamAgentScope, path: string): () => boolean {
    const { workspaceId, projectId, expectedMemberId: memberId } = scope;
    if (!memberId || this.device.checkout(workspaceId, projectId, memberId) !== path) return () => false;
    const savedDevice = this.device.deviceId();
    const sameSession = this.remote.sessionGuard?.(workspaceId);
    return () => {
      if (sameSession?.() === false || this.device.deviceId() !== savedDevice ||
        this.device.checkout(workspaceId, projectId, memberId) !== path) return false;
      try { this.requireIdle(scope, memberId); return true; }
      catch { return false; }
    };
  }

  /** A folder dialog or preparation can outlive a session or another window's choice. */
  private guardSelection(scope: TeamAgentScope, actor: Session) {
    const { workspaceId, projectId } = scope;
    const before = this.device.checkout(workspaceId, projectId, actor.memberId);
    const device = this.device.deviceId();
    const current = this.remote.sessionGuard?.(workspaceId);
    return (path: string) => {
      if (current?.() === false || this.device.deviceId() !== device || this.device.checkout(workspaceId, projectId, actor.memberId) !== before)
        throw Error(changed);
      if (path !== before) this.requireIdle(scope, actor.memberId);
    };
  }

  private async access(scope: TeamAgentScope, ownerOnly = false, previous?: Session, denied: string = noAccess) {
    const { workspaceId, projectId } = scope;
    const actor = previous ?? await this.remote.checkoutSession(workspaceId);
    if (scope.expectedMemberId !== undefined && scope.expectedMemberId !== actor.memberId) throw new Error(denied);
    const workspace = await this.remote.workspace(workspaceId, actor);
    const project = workspace.projects.find((item) => item.id === projectId);
    if (workspace.member.id !== actor.memberId || workspace.member.revokedAt || !project?.canStartAgent || project.archived ||
      (ownerOnly && workspace.member.role !== 'owner')) throw new Error(denied);
    return this.remote.checkoutSession(workspaceId, actor);
  }

  /** Revocation must remain available when a folder was moved or deleted. New
   * access, however, requires the owner to have selected exactly this revision. */
  async manageOwnerCopy(input: ManageOwnerCopy) {
    const { remote, device } = this;
    if (!input || !remote.manageOwnerCopy || !validManagerId(input.expectedMemberId)) throw Error(changed);
    if (input.action !== 'allow') return remote.manageOwnerCopy(input);
    const { workspaceId, projectId, expectedMemberId, transferId, expectedRevision, commit } = input;
    const scope = { workspaceId, projectId, expectedMemberId };
    // Even switching away and back to the same login ends this choice.
    const active = remote.sessionGuard?.(workspaceId);
    const selected = () => device.checkout(workspaceId, projectId, expectedMemberId);
    const directory = selected(), deviceId = device.deviceId();
    const actor = await this.access(scope, true);
    if (!directory || await readTeamCheckoutHead(directory) !== commit) throw Error(changed);
    const base = await remote.teamAgentBase(scope, actor.memberId);
    if (!base.canManage || base.kind !== 'commit' || !base.corrected || !base.correctionSource?.canOffer ||
      base.correctionSource.transferId !== transferId || base.repositoryRequired ||
      base.commit !== commit || base.revision !== expectedRevision) throw Error(changed);
    const current = () => active?.() !== false && device.deviceId() === deviceId && selected() === directory &&
      stillAtTeamCheckout(directory, commit);
    await remote.checkoutSession(workspaceId, actor);
    if (!current()) throw Error(changed);
    return remote.manageOwnerCopy(input, actor, current);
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
    const candidate = !known && base.canManage && base.corrected && base.commit && base.commit !== localCommit && this.db && checkoutPath && localCommit
      ? correctionStage(this.db, stageKey({ ...scope, memberId: actor.memberId }, this.device.deviceId(), actor.fingerprint,
        base.commit, base.revision), base.commit) : null;
    let incomingCorrection: TeamAgentSetup['incomingCorrection'];
    if (!known && base.corrected && !base.canManage && !base.repositoryRequired && this.remote.currentOwnerCopy) {
      const workspace = await this.remote.workspace(scope.workspaceId, actor);
      const project = workspace.projects.find(item => item.id === scope.projectId);
      if ((workspace.memberCorrections || project?.memberCorrections) && workspace.ownerCorrectionPickup && workspace.member.id === actor.memberId &&
        !workspace.member.revokedAt && workspace.member.role !== 'owner' && !project?.archived &&
        project?.canStartAgent && project.canReadCode) {
        const incoming = await this.remote.currentOwnerCopy({ ...scope, expectedMemberId: actor.memberId });
        if (incoming && incoming.correction.headCommit === base.commit &&
          incoming.correction.expectedRevision + 1 === base.revision) {
          const { transferId, runId, cardId, baseCommit } = incoming.receipt.manifest;
          incomingCorrection = { transferId, runId, cardId, baseCommit, grantId: incoming.grantId };
        }
      }
      await this.remote.checkoutSession(scope.workspaceId, actor);
      if (checkoutPath !== this.device.checkout(scope.workspaceId, scope.projectId, actor.memberId)) throw Error(changed);
    }
    const prepared = candidate && matchesCorrectionSource(candidate, base.correctionSource) &&
      candidate.original === jointHash([checkoutPath, localCommit]);
    const fetchable = !known && !prepared && !base.repositoryRequired && !!checkoutPath && !!localCommit && base.kind !== 'empty' &&
      this.canFetch(scope, base, actor, checkoutPath, localCommit);
    let packetTarget: string | undefined;
    if (this.importApproved && base.corrected && !base.canManage && base.kind === 'commit' &&
        !base.repositoryRequired && checkoutPath && localCommit) {
      // A folder can vanish while reading its identity. Even an unsuccessful read
      // must not return the former account's path or offer to a different selection.
      packetTarget = await packetDirectory(scope, actor.memberId, this.device.deviceId(), checkoutPath, localCommit).catch(() => undefined);
      await this.remote.checkoutSession(scope.workspaceId, actor);
      if (checkoutPath !== this.device.checkout(scope.workspaceId, scope.projectId, actor.memberId)) throw Error(changed);
    }
    return { ...base, checkoutPath, localCommit, ready: known && !reprepare, ...packetTarget && { packetTarget },
      ...fetchable && { canFetch: true as const },
      ...incomingCorrection && { incomingCorrection }, ...prepared && { correctionReady: true as const } };
  }

  private canFetch(scope: TeamAgentScope, base: TeamAgentBase, actor: Session, path: string, head: string): boolean {
    if (!base.commit || uploadedCommit(path, head) === null) return false;
    // A copy that this device already prepared for the shared commit goes first.
    const key = stageKey({ workspaceId: scope.workspaceId, projectId: scope.projectId, memberId: actor.memberId }, this.device.deviceId(), actor.fingerprint, base.commit, base.revision);
    return !this.db?.prepare('SELECT 1 FROM local_review_base_stages WHERE id = ?').get(key);
  }

  /** Gets the shared commit from the remote of the person's own folder. The folder, its branch and its files stay as they are. */
  async fetchShared(input: TeamAgentScope & { grantId?: string; packetTarget?: string }, automatic = false,
    packet?: AutomaticPacket): Promise<TeamAgentSetup> {
    const { workspaceId, projectId, expectedMemberId } = input;
    const scope = { workspaceId, projectId, expectedMemberId };
    const manual = input.grantId !== undefined || input.packetTarget !== undefined;
    if ((manual && automatic) || (packet && !automatic)) throw Error(changed);
    const actor = await this.access(scope), guard = this.guardSelection(scope, actor);
    const path = this.device.checkout(scope.workspaceId, scope.projectId, actor.memberId);
    const base = await this.remote.teamAgentBase(scope, actor.memberId);
    if (!path || !base.commit || base.repositoryRequired || (base.corrected && base.kind !== 'commit')) throw new Error(changed);
    guard(path);
    if (manual || packet) {
      if (!this.importApproved || !expectedMemberId || !this.remote.currentOwnerCopy) throw Error(changed);
      return receivePersonalCorrection({
        remote: this.remote, actor, scope: { workspaceId, projectId, expectedMemberId }, checkout: path, base,
        guard: () => guard(path), deviceId: this.device.deviceId(), importApproved: this.importApproved,
        grantId: packet?.grantId ?? input.grantId, target: packet?.packetTarget ?? input.packetTarget,
        current: packet?.current, git: packet?.git,
        status: fresh => this.status(scope, fresh, actor),
      });
    }
    if (!await hasLocalReviewCommit(path, base.commit)) {
      if (base.corrected) {
        // A prepared review copy has priority. Reading Git objects needs no idle checkout.
        const check = await this.status(scope, base, actor);
        await this.access(scope, false, actor);
        guard(path);
        if (!check.canFetch || check.checkoutPath !== path || !check.localCommit || !stillAtTeamCheckout(path, check.localCommit))
          throw Error(changed);
      }
      const problem = await fetchCheckout(path, automatic);
      if (problem) throw new Error(notFetched[problem]);
      if (!await hasLocalReviewCommit(path, base.commit)) throw new Error(teamGitVersionMissing);
    }
    // A changed project, session or folder must never inherit the old ready state.
    const current = await this.remote.teamAgentBase(scope, actor.memberId);
    if (base.corrected || current.corrected) await this.access(scope, false, actor);
    const fresh = await this.status(scope, current, actor);
    guard(path);
    return fresh;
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
    const guard = this.guardSelection(scope, actor);
    const path = await this.pickFolder();
    if (!path) return null;
    await this.access(scope, false, actor);
    // A project with no shared base can still use a folder for local path and branch lookups.
    // Once there is a pinned base, the normal chooser must verify it, even for an old open dialog.
    const base = await this.remote.teamAgentBase(scope, actor.memberId).catch(async error => {
      if (!(error instanceof Error) || error.message !== 'Bitte den Teamserver aktualisieren.') throw error;
      const workspace = await this.remote.workspace(scope.workspaceId, actor);
      if (workspace.memberCorrections || workspace.projects.some(p => p.id === scope.projectId && p.memberCorrections)) throw error;
      return null;
    });
    if (base && (base.repositoryRequired || base.commit || base.kind !== 'unset' && base.kind !== 'host')) throw Error(changed);
    await this.access(scope, false, actor);
    guard(path);
    return this.device.setCheckout(scope.workspaceId, scope.projectId, actor.memberId, path);
  }

  /** Existing worktrees have no reliable local owner. Require the exact server receipt before opening one. */
  async ownedWorktree(input: TeamAgentScope & { cardId: string; runId: string }, base: string, file?: string): Promise<string | null> {
    const actor = await this.remote.checkoutSession(input.workspaceId);
    const run = await this.remote.memberRunForCard(input);
    if (!run || run.workspaceId !== input.workspaceId || run.projectId !== input.projectId ||
      run.cardId !== input.cardId || run.id !== input.runId || run.actorId !== actor.memberId ||
      run.deviceId !== this.device.deviceId() || (run.state !== 'succeeded' && run.state !== 'failed')) return null;
    if (file !== undefined && (actor.memberId !== input.expectedMemberId ||
      run.state !== 'succeeded' || !run.changedPaths.includes(file))) return null;
    await this.remote.checkoutSession(input.workspaceId, actor);
    return localMemberWorktreePath(base, input.projectId, run.id);
  }

  async choose(scope: TeamAgentScope & { forPublication?: boolean }): Promise<TeamAgentSetup | null> {
    const key = scope.workspaceId + ':' + scope.projectId;
    this.candidates.delete(key);
    const actor = await this.access(scope, scope.forPublication === true);
    const guard = this.guardSelection(scope, actor);
    const before = await this.remote.teamAgentBase(scope, actor.memberId);
    const path = await this.pickFolder();
    if (!path) return null;
    const head = await readTeamCheckoutHead(path);
    const sameBase = (now: TeamAgentBase) => now.kind === before.kind && now.revision === before.revision &&
      now.commit === before.commit && now.corrected === before.corrected && now.repositoryRequired === before.repositoryRequired;
    const base = await this.remote.teamAgentBase(scope, actor.memberId);
    if (!sameBase(base) || base.repositoryRequired) throw Error(changed);
    await this.access(scope, scope.forPublication === true, actor);
    if (base.commit !== head) {
      if (base.canManage && scope.forPublication === true) {
        guard(path);
        const choiceId = randomUUID();
        this.candidates.set(key, { actor: actor.fingerprint, path, head, revision: base.revision, choiceId, guard });
        const uploaded = uploadedCommit(path, head);
        return { ...base, choiceId, checkoutPath: path, localCommit: head, ready: false, ...uploaded !== null && { uploaded } };
      }
      if (!base.commit) throw new Error('Bitte den Owner zuerst um einen gemeinsamen Projektstand.');
      // Runs start from the shared commit, so the folder only has to have it. A clone can be older or newer.
      if (!await hasLocalReviewCommit(path, base.commit)) {
        if (base.corrected || base.repositoryRequired) throw new Error(reviewBaseMessages.missing);
        const problem = await fetchCheckout(path);
        if (problem && problem !== 'no-remote') throw new Error(notFetched[problem]);
        if (!await hasLocalReviewCommit(path, base.commit))
          throw new Error(`Der Ordner hat einen anderen Stand. Wähle die Projektkopie mit Commit ${base.commit.slice(0, 8)}.`);
      }
      if (!sameBase(await this.remote.teamAgentBase(scope, actor.memberId))) throw Error(changed);
      await this.access(scope, scope.forPublication === true, actor);
    }
    if (!stillAtTeamCheckout(path, head)) throw Error(changed);
    guard(path);
    this.device.setCheckout(scope.workspaceId, scope.projectId, actor.memberId, path);
    return this.status(scope, base, actor);
  }

  async prepare(scope: TeamAgentScope): Promise<TeamAgentSetup> {
    const actor = await this.access(scope);
    const guard = this.guardSelection(scope, actor);
    const base = await this.remote.teamAgentBase(scope, actor.memberId);
    if (base.repositoryRequired || base.kind !== 'empty' || base.commit !== emptyTeamCommit(scope.projectId)) throw new Error(changed);
    await this.remote.checkoutSession(scope.workspaceId, actor);
    const path = await prepareEmptyTeamCheckout(this.userDataDirectory, scope.workspaceId, scope.projectId, actor.memberId);
    const current = await this.remote.teamAgentBase(scope, actor.memberId);
    if (current.repositoryRequired || current.revision !== base.revision || current.kind !== base.kind || current.commit !== base.commit) throw new Error(changed);
    await this.access(scope, false, actor);
    guard(path);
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
    const sameSession = this.remote.sessionGuard?.(workspaceId);
    const selected = this.device.checkout(workspaceId, projectId, memberId);
    if (!selected) throw Error(reviewBaseMessages.missing);
    const head = await readTeamCheckoutHead(selected);
    // The local choice can change between displaying the confirmation and the first access check.
    const expected = input.expectedCheckout;
    if (expected !== undefined && (!expected || expected.path !== selected || expected.head !== head || head === commit))
      throw Error(changed);
    const requireIdle = () => this.requireIdle(project, memberId, checkoutInUse);
    if (head !== commit) requireIdle();
    const key = stageKey(input, device, actor.fingerprint, commit, expectedRevision);
    const local = head === commit || await hasLocalReviewCommit(selected, commit);
    const correction = !local && this.db ? correctionStage(this.db, key, commit) : null;
    if (expected && !local && !correction) throw Error(reviewBaseMessages.missing);
    // Prefer a separately acquired Git object over a prior (possibly withdrawn) transfer.
    // A prepared folder is a separate repository and cannot supply objects to the selected one.
    const stage = !local && !correction && this.db ? savedStage(this.db, key, input, commit) : null;
    const verify = async () => {
      if (await readTeamCheckoutHead(selected) !== head) throw Error(changed);
      await this.access(project, false, actor, reviewBaseMessages.denied);
      const current = await this.remote.teamAgentBase(project, actor.memberId);
      if (current.kind !== 'commit' || current.repositoryRequired || current.commit !== commit || current.revision !== expectedRevision)
        throw Error(changed);
      if (current.corrected && head !== commit && (!expected || stage)) throw Error(changed);
      if (correction) {
        if (!current.corrected || !current.canManage || !matchesCorrectionSource(correction, current.correctionSource) ||
          correction.original !== jointHash([selected, head]) ||
          correction.baseCommit !== head || !this.remote.checkResultAdoption) throw Error(changed);
        const proof = await this.remote.checkResultAdoption({ ...project, expectedMemberId: memberId, cardId: correction.cardId,
          runId: correction.runId, transferId: correction.transferId });
        if (!proof?.accepted || proof.headCommit !== commit || proof.baseCommit !== head ||
          proof.revision + 1 !== expectedRevision) throw Error(changed);
      }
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
    if (!local && !stage && !correction) throw Error(reviewBaseMessages.missing);
    const copy = correction?.checkout ?? stage?.checkout ?? await makeReviewCheckout(this.userDataDirectory, selected, commit)
      .catch(() => { throw Error(reviewBaseMessages.missing); });
    const reviewCopy = () => reviewCheckoutPath(this.userDataDirectory, copy).catch(reason => {
      if (correction) {
        // Do not keep offering a copy that failed verification. The user may have moved
        // or edited it. Forget only our matching receipt and never touch the folder.
        if (this.db?.open) this.db.prepare('DELETE FROM local_correction_stages WHERE id = ? AND receipt = ?')
          .run(key, JSON.stringify(correction));
        throw Error(reviewBaseMessages.missing);
      }
      throw reason;
    });
    let linked = false;
    try {
      const directory = await reviewCopy();
      const current = await verify();
      if (await reviewCopy() !== directory) throw Error(changed);
      await this.access(project, !!correction, actor, reviewBaseMessages.denied);
      if (correction || current.corrected) {
        // No stale publication or restored credentials between a long file verification and the final link.
        await verify();
      }
      // The destination may be changed or moved while the last remote checks are pending.
      if ((correction || current.corrected) && (await reviewCopy() !== directory ||
        !stillAtTeamCheckout(directory, commit))) throw Error(changed);
      // Do not yield between checking the final HEAD and binding this member's new copy.
      if (!stillAtTeamCheckout(selected, head)) throw Error(changed);
      const link = () => {
        if (sameSession?.() === false) throw Error(reviewBaseMessages.denied);
        if (this.device.deviceId() !== device || this.device.checkout(workspaceId, projectId, memberId) !== selected)
          throw Error(changed);
        requireIdle();
        if (this.db && correction && JSON.stringify(correctionStage(this.db, key, commit)) !== JSON.stringify(correction)) throw Error(changed);
        this.device.setCheckout(workspaceId, projectId, memberId, directory);
        if (correction) this.db?.prepare('DELETE FROM local_correction_stages WHERE id = ?').run(key);
        this.db?.prepare('DELETE FROM local_review_base_stages WHERE id = ?').run(key);
      };
      if (this.db) this.db.transaction(link).immediate();
      else link();
      linked = true;
      return { ...current, checkoutPath: directory, localCommit: commit, ready: true };
    } finally {
      if (!stage && !correction && !linked) await discardReviewCandidate(this.userDataDirectory, copy);
    }
  }

  /** After an adoption: every new run starts from the state that the owner's own folder has now. The folder is not chosen again. */
  async shareHead({ commit, ...scope }: TeamAgentScope & { commit: string }): Promise<TeamAgentSetup> {
    const actor = await this.access(scope, true), base = await this.remote.teamAgentBase(scope, actor.memberId);
    const path = this.device.checkout(scope.workspaceId, scope.projectId, actor.memberId);
    const guard = this.guardSelection(scope, actor);
    if (!base.canManage || base.repositoryRequired || !path || !validBaseCommit(commit) || await readTeamCheckoutHead(path) !== commit) throw new Error(changed);
    if (base.commit === commit) return this.status(scope, base, actor);
    // A previous result must not undo an approved correction through the old one-click action.
    if (base.corrected) throw Error(changed);
    await this.access(scope, true, actor);
    guard(path);
    if (!stillAtTeamCheckout(path, commit)) throw Error(changed);
    const { workspaceId, projectId } = scope;
    return this.status(scope, await this.remote.saveTeamAgentBase({ workspaceId, projectId, kind: 'commit', commit, expectedRevision: base.revision }, actor.memberId, actor), actor);
  }

  async publish(input: PublishTeamAgentBase): Promise<TeamAgentSetup> {
    const { workspaceId, projectId, kind, expectedRevision } = input;
    if ((kind !== 'empty' && kind !== 'commit') || (kind === 'empty' && input.commit !== null)
      || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('Ungültiger Projektstand.');
    const scope = { workspaceId, projectId };
    const actor = await this.access(input, true);
    const guard = this.guardSelection(scope, actor);
    const current = await this.remote.teamAgentBase(scope, actor.memberId);
    if (!current.canManage || current.repositoryRequired || current.revision !== expectedRevision) throw new Error(changed);
    const key = workspaceId + ':' + projectId;
    const candidate = kind === 'commit' ? this.candidates.get(key) : undefined;
    if (kind === 'commit' && (!candidate || candidate.choiceId !== input.choiceId || candidate.revision !== expectedRevision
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
    const check = () => {
      guard(path);
      candidate?.guard(path);
      if ((candidate && this.candidates.get(key) !== candidate) || !stillAtTeamCheckout(path, head)) throw Error(changed);
    };
    check();
    const saved = await this.remote.saveTeamAgentBase({ ...scope, kind, expectedRevision, commit: head }, actor.memberId, actor);
    await this.access(scope, true, actor);
    // The publication may have succeeded while another window selected a different working folder.
    // Report the real team state without replacing that choice.
    try { check(); }
    catch { return this.status(scope, saved, actor); }
    if (candidate) this.candidates.delete(key);
    this.device.setCheckout(workspaceId, projectId, actor.memberId, path);
    return this.status(scope, saved, actor);
  }
}
