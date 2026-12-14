import type { TeamAgentBase, TeamAgentScope, PublishTeamAgentBase, TeamAgentSetup } from '../shared/team-agent-setup';
import type { TeamMemberDevice } from './team-member-device';
import type { TeamRemoteClient } from './team-remote-client';
import { emptyTeamCommit } from './team-agent-seed';
import { needsShortCheckout, prepareEmptyTeamCheckout, readTeamCheckoutHead } from './team-agent-checkout';

type Remote = Pick<TeamRemoteClient, 'workspace' | 'teamAgentBase' | 'saveTeamAgentBase'>;
type Device = Pick<TeamMemberDevice, 'checkout' | 'setCheckout'>;

const changed = 'Der gemeinsame Projektstand hat sich geändert. Bitte neu laden.';
const noAccess = 'Für dieses Projekt fehlt die Startberechtigung. Bitte den Owner um Freigabe.';

export class TeamAgentSetupService {
  // A candidate is never an active checkout until the owner confirms the pinned commit.
  private readonly candidates = new Map<string, { actor: string; path: string; head: string; revision: number }>();

  constructor(private readonly remote: Remote, private readonly device: Device,
    private readonly userDataDirectory: string, private readonly pickFolder: () => Promise<string | null>) {}

  private async access(scope: TeamAgentScope, ownerOnly = false) {
    const { workspaceId, projectId } = scope;
    const workspace = await this.remote.workspace(workspaceId);
    const project = workspace.projects.find((item) => item.id === projectId);
    if (!project?.canStartAgent || (ownerOnly && workspace.member.role !== 'owner')) throw new Error(noAccess);
    return workspace.member.id;
  }

  private async status(scope: TeamAgentScope, base: TeamAgentBase): Promise<TeamAgentSetup> {
    const checkoutPath = this.device.checkout(scope.workspaceId, scope.projectId);
    // A moved or deleted folder must not prevent choosing a replacement.
    const localCommit = checkoutPath ? await readTeamCheckoutHead(checkoutPath).catch(() => null) : null;
    // Older deep managed folders are left intact. Offer explicit re-preparation on this device.
    const reprepare = checkoutPath && base.kind === 'empty' &&
      needsShortCheckout(this.userDataDirectory, checkoutPath, scope.workspaceId, scope.projectId);
    return { ...base, checkoutPath, localCommit, ready: Boolean(!reprepare && base.commit && localCommit === base.commit) };
  }

  async read(scope: TeamAgentScope): Promise<TeamAgentSetup> {
    return this.status(scope, await this.remote.teamAgentBase(scope));
  }

  async choose(scope: TeamAgentScope & { forPublication?: boolean }): Promise<TeamAgentSetup | null> {
    const key = scope.workspaceId + ':' + scope.projectId;
    this.candidates.delete(key);
    const actor = await this.access(scope, scope.forPublication === true);
    const path = await this.pickFolder();
    if (!path) return null;
    const head = await readTeamCheckoutHead(path);
    const base = await this.remote.teamAgentBase(scope);
    if (actor !== await this.access(scope)) throw new Error(noAccess);
    if (base.commit !== head) {
      if (base.canManage && scope.forPublication === true) {
        this.candidates.set(key, { actor, path, head, revision: base.revision });
        return { ...base, checkoutPath: path, localCommit: head, ready: false };
      }
      throw new Error(base.commit
        ? `Der Ordner hat einen anderen Stand. Wähle die Projektkopie mit Commit ${base.commit.slice(0, 8)}.`
        : 'Bitte den Owner zuerst um einen gemeinsamen Projektstand.');
    }
    this.device.setCheckout(scope.workspaceId, scope.projectId, path);
    return this.status(scope, base);
  }

  async prepare(scope: TeamAgentScope): Promise<TeamAgentSetup> {
    const actor = await this.access(scope);
    const base = await this.remote.teamAgentBase(scope);
    if (base.kind !== 'empty' || base.commit !== emptyTeamCommit(scope.projectId)) throw new Error(changed);
    const path = await prepareEmptyTeamCheckout(this.userDataDirectory, scope.workspaceId, scope.projectId);
    const current = await this.remote.teamAgentBase(scope);
    if (current.revision !== base.revision || current.kind !== base.kind || current.commit !== base.commit) throw new Error(changed);
    if (actor !== await this.access(scope)) throw new Error(noAccess);
    this.device.setCheckout(scope.workspaceId, scope.projectId, path);
    return this.status(scope, current);
  }

  async publish(input: PublishTeamAgentBase): Promise<TeamAgentSetup> {
    const { workspaceId, projectId, kind, expectedRevision } = input;
    if ((kind !== 'empty' && kind !== 'commit') || (kind === 'empty' && input.commit !== null)
      || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('Ungültiger Projektstand.');
    const scope = { workspaceId, projectId };
    const actor = await this.access(scope, true);
    const current = await this.remote.teamAgentBase(scope);
    if (!current.canManage || current.revision !== expectedRevision) throw new Error(changed);
    const key = workspaceId + ':' + projectId;
    const candidate = this.candidates.get(key);
    if (kind === 'commit' && (!candidate || candidate.revision !== expectedRevision
      || candidate.actor !== actor || candidate.head !== input.commit)) throw new Error('Bitte wähle den Git-Ordner erneut.');
    const path = kind === 'empty'
      ? await prepareEmptyTeamCheckout(this.userDataDirectory, workspaceId, projectId)
      : candidate?.path;
    if (!path) throw new Error('Bitte wähle zuerst deinen Git-Ordner.');
    if (actor !== await this.access(scope, true)) throw new Error(noAccess);
    const head = await readTeamCheckoutHead(path);
    if (head !== (kind === 'empty' ? emptyTeamCommit(projectId) : input.commit)
      || (kind === 'commit' && this.candidates.get(key) !== candidate)) {
      throw new Error('Der lokale Stand hat sich geändert. Bitte wähle den Ordner erneut und prüfe den Commit.');
    }
    const saved = await this.remote.saveTeamAgentBase({ ...scope, kind, expectedRevision, commit: head });
    this.candidates.delete(key);
    this.device.setCheckout(workspaceId, projectId, path);
    return this.status(scope, saved);
  }
}
