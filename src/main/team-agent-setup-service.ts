import type { TeamAgentBase, TeamAgentScope, PublishTeamAgentBase, TeamAgentSetup } from '../shared/team-agent-setup';
import { localMemberWorktreePath, type TeamMemberDevice } from './team-member-device';
import type { TeamRemoteClient } from './team-remote-client';
import { emptyTeamCommit } from './team-agent-seed';
import { needsShortCheckout, prepareEmptyTeamCheckout, readTeamCheckoutHead } from './team-agent-checkout';

type Remote = Pick<TeamRemoteClient, 'workspace' | 'teamAgentBase' | 'saveTeamAgentBase' | 'checkoutSession' | 'memberRunForCard'>;
type Device = Pick<TeamMemberDevice, 'checkout' | 'setCheckout' | 'deviceId'>;
type Session = Awaited<ReturnType<Remote['checkoutSession']>>;

const changed = 'Der gemeinsame Projektstand hat sich geändert. Bitte neu laden.';
const noAccess = 'Für dieses Projekt fehlt die Startberechtigung. Bitte den Owner um Freigabe.';

export class TeamAgentSetupService {
  // A candidate is never an active checkout until the owner confirms the pinned commit.
  private readonly candidates = new Map<string, { actor: string; path: string; head: string; revision: number }>();

  constructor(private readonly remote: Remote, private readonly device: Device,
    private readonly userDataDirectory: string, private readonly pickFolder: () => Promise<string | null>) {}

  private async access(scope: TeamAgentScope, ownerOnly = false, previous?: Session) {
    const { workspaceId, projectId } = scope;
    const actor = previous ?? await this.remote.checkoutSession(workspaceId);
    const workspace = await this.remote.workspace(workspaceId);
    const project = workspace.projects.find((item) => item.id === projectId);
    if (workspace.member.id !== actor.memberId || !project?.canStartAgent ||
      (ownerOnly && workspace.member.role !== 'owner')) throw new Error(noAccess);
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
    await this.remote.checkoutSession(scope.workspaceId, actor);
    return { ...base, checkoutPath, localCommit, ready: Boolean(!reprepare && base.commit && localCommit === base.commit) };
  }

  async read(scope: TeamAgentScope): Promise<TeamAgentSetup> {
    const actor = await this.access(scope);
    return this.status(scope, await this.remote.teamAgentBase(scope, actor.memberId), actor);
  }

  /** Shared by legacy coordinator setup and the worker. Identity comes from the authenticated workspace. */
  async localCheckout(scope: TeamAgentScope) {
    const actor = await this.access(scope);
    const checkoutPath = this.device.checkout(scope.workspaceId, scope.projectId, actor.memberId);
    return { checkoutPath, actor };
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
        return { ...base, checkoutPath: path, localCommit: head, ready: false };
      }
      throw new Error(base.commit
        ? `Der Ordner hat einen anderen Stand. Wähle die Projektkopie mit Commit ${base.commit.slice(0, 8)}.`
        : 'Bitte den Owner zuerst um einen gemeinsamen Projektstand.');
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
