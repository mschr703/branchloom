import type { StudioStore } from './store';
import { randomUUID } from 'node:crypto';
import { LIVE_DENIED, type LiveCommand, type LiveScope, type LiveState } from '../shared/team-live-preview';
import { liveRequest } from './team-live-preview';
import { projectCoordinationLinks } from './team-coordination';
import { listSharedProofs, readSharedProof } from './team-design-proofs';
import { proofId, PROOF_DENIED, PROOF_UNAVAILABLE, type HostedProofKey, type HostedProofScope } from '../shared/team-design-proofs';
import type { TeamCoordinationLink } from '../shared/team-coordination';
import { TeamConnectionStore, teamCoordinatorTransport, type SavedTeamConnection,
  type TeamConnectionSecret } from './team-connection-store';
import { hasArchiveRequests } from './team-archive-requests';
import { TeamCoordinatorHttp, TeamCoordinatorLiveState } from './team-coordinator-http';
import { activeTailnetIPv4 } from './team-review-tailnet';
import type { CardAgentChoice } from '../shared/card-agent-choice';
import { cardAgentChoice, setCardAgentChoice } from './card-agent-choice';
import { setHostCardAgent, type HostCardAgentChange } from './team-card-agent';
import type { CardWorkspaceChoice, CardWorkspaceView, SharedBaseChoice } from '../shared/card-workspace';
import { cardWaits, releaseCardWaits } from './card-waits';
import { cardWorkspaceView, setCardWorkspace } from './card-workspace-view';
import { releaseTeamCards } from './team-card-releases';
import type { CardWaitRelease, CardWaitReleased } from '../shared/card-waits';
import { setHostCardBase } from './team-card-base';
import { verifyLanProxyOrigin } from './team-lan-proxy';
import { assessTeamMemberRunCollisions, type TeamMemberCollisionAssessment } from './team-member-collisions';
import { addTeamProject, authenticateTeamMember, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  resolveTeamMemberRun, requestTeamMemberRunStop, teamMemberRunForCard, setTeamCapabilityGrant, setTeamProjectAccess,
  assignTeamCard, listTeamProjectMembers, memberColor, type TeamMemberColor,
  type TeamCapability, type TeamMember, type TeamMemberRunSummary, type TeamProjectMember, type AssignableTeamRole } from './team-workspace';

export interface HostedTeamMember extends TeamMember {
  roleRevision: number;
  colorKey?: TeamMemberColor;
  colorRevision?: number;
  projectAccess: 'none' | 'read' | 'edit' | null;
  extraCapabilities: TeamCapability[];
}

export interface HostedTeamWorkspace {
  workspaceId: string;
  name: string;
  projectId: string;
  coordinatorUrl: string;
  defaultMemberAccess: 'none' | 'read' | 'edit';
  members: HostedTeamMember[];
}

export interface OwnedTeamWorkspace {
  workspaceId: string;
  name: string;
  projectCount: number;
  memberCount: number;
}

export interface TeamTailnetStatus { enabled: boolean; coordinatorUrl: string | null; reconnecting: boolean }

export interface HostedTeamMemberActivity {
  coordinationByCard?: Record<string, TeamCoordinationLink>;
  /** Suggestions that wait for this owner. Their content is read only when the owner opens the review. */
  pendingArchiveRequests?: true;
  pendingTrashRequests?: true;
  ownerMemberId: string;
  observedAt: string;
  truncated: boolean;
  runs: Array<{ runId: string; cardId: string; actorId: string; actorName: string;
    state: 'reserved' | 'dispatching' | 'running'; updatedAt: string; stopRequestedAt: string | null }>;
  recent: Array<{ runId: string; cardId: string; actorId: string; actorName: string;
    state: 'succeeded' | 'failed'; updatedAt: string; exitCode: number | null }>;
}

export interface HostedCardAssigneeOptions {
  revision: number;
  assigneeMemberId: string | null;
  members: TeamProjectMember[];
}

/** Loopback is always the default; tailnet hosting requires a separate explicit action. */
export class TeamLocalService {
  private readonly liveState = new TeamCoordinatorLiveState();
  private readonly livePublisher = randomUUID();
  private coordinator: TeamCoordinatorHttp | null = null;
  private agentStarter: ((cardId: string, agentId: string) => { id: string }) | null = null;
  private url: string | null = null;
  private starting: Promise<string> | null = null;
  private tailnetCoordinator: TeamCoordinatorHttp | null = null;
  private tailnetUrl: string | null = null;
  private tailnetStarting: Promise<string> | null = null;
  private tailnetRequested = false;
  private tailnetGeneration = 0;
  private tailnetRefreshTimer: NodeJS.Timeout | null = null;
  private tailnetRefresh: Promise<void> | null = null;

  constructor(private readonly store: StudioStore, private readonly connections: TeamConnectionStore,
    private readonly tailnetAddress: () => Promise<string> = activeTailnetIPv4,
    private readonly verifyLan: typeof verifyLanProxyOrigin = verifyLanProxyOrigin,
    private readonly tailnetRefreshMs = 10_000) {}

  setAgentStarter(start: (cardId: string, agentId: string) => { id: string }): void {
    if (this.coordinator) throw new Error('Set the team agent worker before starting the coordinator.');
    this.agentStarter = start;
  }

  /** Called after a member or this owner moved or added a card of a project on this device. */
  onBoardChanged(listener: (projectId: string) => void): void {
    // The answer to the member comes first. Starting an agent can take a moment.
    this.liveState.boardChanged = projectId => { setImmediate(() => listener(projectId)); };
  }

  /** Restore the local coordinator after app restart without waiting for the Team page. */
  async resumeSavedHost(): Promise<string | null> {
    const owner = (await this.connections.list()).find((item) => item.role === 'owner' &&
      teamCoordinatorTransport(item.coordinatorUrl) === 'loopback' &&
      this.store.db.prepare('SELECT 1 FROM team_workspaces WHERE id = ?').get(item.workspaceId));
    if (!owner) return null;
    const connection = await this.connections.get(owner.workspaceId);
    if (!connection || authenticateTeamMember(this.store.db, connection.credential).id !== owner.memberId) {
      throw new Error('Saved team host credential does not match this workspace.');
    }
    return this.start();
  }

  /** Check the saved owner against live local credentials without starting a listener. */
  private async ownedProject(projectId: string): Promise<{
    row: { id: string; name: string }; connection: TeamConnectionSecret;
  } | null> {
    const row = this.store.db.prepare(`SELECT workspace.id, workspace.name FROM team_projects linked
      JOIN team_workspaces workspace ON workspace.id = linked.workspace_id WHERE linked.project_id = ?`)
      .get(projectId) as { id: string; name: string } | undefined;
    if (!row) return null;
    const connection = await this.connections.get(row.id);
    if (!connection || connection.role !== 'owner' || teamCoordinatorTransport(connection.coordinatorUrl) !== 'loopback') {
      throw new Error('This device does not hold the team workspace owner credential.');
    }
    const owner = authenticateTeamMember(this.store.db, connection.credential);
    if (owner.id !== connection.memberId || owner.workspaceId !== row.id || owner.role !== 'owner') {
      throw new Error('This device does not hold the team workspace owner credential.');
    }
    return { row, connection };
  }

  /** Owner-only receipt access must not resume a coordinator deliberately stopped by the user. */
  async hostedProjectOwner(projectId: string): Promise<{ workspaceId: string } | null> {
    const owned = await this.ownedProject(projectId);
    return owned ? { workspaceId: owned.row.id } : null;
  }

  /** Use the running host's shared state. Opening this view must not restart a stopped listener. */
  async livePreview(scope: LiveScope, command?: LiveCommand, knownFrameId?: string): Promise<LiveState> {
    const body = liveRequest(scope, this.livePublisher, command, knownFrameId);
    const owned = await this.ownedProject(scope.projectId);
    if (!owned || !this.url || this.url !== owned.connection.coordinatorUrl || owned.row.id !== scope.workspaceId ||
      owned.connection.memberId !== scope.expectedMemberId) throw Error(LIVE_DENIED);
    return this.liveState.previews.exchange(this.store, owned.connection.credential, this.livePublisher,
      scope.projectId, Date.now(), body, knownFrameId);
  }

  /** Read only the original member's confirmed shares, even when hosting is stopped. */
  async hostedDesignProofs({ workspaceId, projectId }: HostedProofScope) {
    if (!proofId(workspaceId) || !proofId(projectId)) throw new Error(PROOF_DENIED);
    const owned = await this.ownedProject(projectId).catch(() => null);
    if (!owned || owned.row.id !== workspaceId) throw new Error(PROOF_DENIED);
    const list = listSharedProofs(this.store, owned.connection.credential, projectId, Date.now());
    if (!list.owner || list.workspaceId !== workspaceId || list.expectedMemberId !== owned.connection.memberId)
      throw new Error(PROOF_DENIED);
    return { ...list, canShare: false };
  }

  async hostedDesignProofImage({ workspaceId, projectId, expectedMemberId, runId, revision }: HostedProofKey) {
    if (![workspaceId, projectId, expectedMemberId, runId].every(proofId)) throw new Error(PROOF_DENIED);
    if (!Number.isSafeInteger(revision) || revision < 1) throw new Error(PROOF_UNAVAILABLE);
    const owned = await this.ownedProject(projectId).catch(() => null);
    if (!owned || owned.row.id !== workspaceId || owned.connection.memberId !== expectedMemberId)
      throw new Error(PROOF_DENIED);
    return readSharedProof(this.store, owned.connection.credential, projectId, runId, Date.now(), revision);
  }

  /** Read and assign through the saved owner credential without starting a stopped coordinator. */
  async hostedCardAssigneeOptions(projectId: string, cardId: string): Promise<HostedCardAssigneeOptions | null> {
    const owned = await this.ownedProject(projectId);
    if (!owned) return null;
    const card = this.store.card(cardId);
    if (card.projectId !== projectId) throw new Error('Team card is unavailable.');
    const revision = this.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?')
      .get(cardId) as { content_revision: number };
    return { revision: revision.content_revision, assigneeMemberId: card.assigneeMemberId,
      members: listTeamProjectMembers(this.store.db, owned.connection.credential, projectId) };
  }

  /** Resolve card assignees for the local board without starting a stopped coordinator. */
  async hostedProjectMembers(projectId: string): Promise<TeamProjectMember[] | null> {
    const owned = await this.ownedProject(projectId);
    return owned ? listTeamProjectMembers(this.store.db, owned.connection.credential, projectId) : null;
  }

  async assignHostedCard(input: { projectId: string; cardId: string; assigneeMemberId: string | null;
    expectedRevision: number; mutationId: string }): Promise<ReturnType<typeof assignTeamCard>> {
    const owned = await this.ownedProject(input.projectId);
    if (!owned) throw new Error('This project has no team workspace.');
    const result = assignTeamCard(this.store, { ...input, credential: owned.connection.credential });
    if (!result.repeated) (this.coordinator ?? this.tailnetCoordinator)
      ?.notifyCardChanged(input.projectId, input.cardId, result.revision);
    return result;
  }

  /** The agent of a card. In a team project the choice is shared and releases the owner's profile for starts on this device. */
  async setCardAgent(input: HostCardAgentChange): Promise<CardAgentChoice | null> {
    const owned = await this.ownedProject(input.projectId);
    if (!owned) return setCardAgentChoice(this.store, input);
    const result = setHostCardAgent(this.store, { credential: owned.connection.credential, workspaceId: owned.row.id,
      memberId: owned.connection.memberId }, input);
    (this.coordinator ?? this.tailnetCoordinator)?.notifyCardChanged(input.projectId, input.cardId, result.revision);
    return cardAgentChoice(this.store.db, input.cardId);
  }

  /** Where a card works. In a team project `base` changes the shared base, and everything else stays a choice of this device. */
  async setCardWorkspace(input: { projectId: string; cardId: string; choice: CardWorkspaceChoice; base?: SharedBaseChoice }): Promise<CardWorkspaceView> {
    if (!input.base) return setCardWorkspace(this.store, input);
    const owned = await this.ownedProject(input.projectId);
    if (!owned) throw new Error('Dieses Projekt gehört zu keinem Team.');
    const result = setHostCardBase(this.store, { credential: owned.connection.credential, workspaceId: owned.row.id,
      memberId: owned.connection.memberId }, { projectId: input.projectId, cardId: input.cardId, ...input.base });
    (this.coordinator ?? this.tailnetCoordinator)?.notifyCardChanged(input.projectId, input.cardId, result.revision);
    return cardWorkspaceView(this.store, input.cardId);
  }

  /** The confirmation behind a card finished by hand. In a team project the owner gives it for everybody. */
  async releaseCardWaits(input: CardWaitRelease): Promise<CardWaitReleased> {
    const projectId = this.store.card(input?.prerequisiteCardId).projectId;
    const owned = await this.ownedProject(projectId);
    if (!owned) return releaseCardWaits(this.store, input);
    releaseTeamCards(this.store, owned.connection.credential, { workspaceId: owned.row.id, projectId, expectedMemberId: owned.connection.memberId,
      cardId: input.prerequisiteCardId, expectedRevision: input.revision, cardIds: input.cardIds, released: input.released }, false);
    // This device starts under its own checks, so it names the cards that are free here.
    const waits = cardWaits(this.store, projectId);
    return { projectId, free: input.released ? input.cardIds.filter(id => waits[id]?.every(wait => wait.state === 'done')) : [] };
  }

  /** Read only confirmed coordinator reports; do not restart a deliberately stopped listener. */
  async hostedMemberActivity(projectId: string): Promise<HostedTeamMemberActivity | null> {
    const owned = await this.ownedProject(projectId);
    if (!owned) return null;
    const observedAt = new Date().toISOString();
    const rows = this.store.db.prepare(`SELECT run.id AS runId, run.card_id AS cardId,
        run.actor_id AS actorId, member.display_name AS actorName,
        run.state, run.updated_at AS updatedAt, run.stop_requested_at AS stopRequestedAt
      FROM team_member_runs run
      JOIN team_members member ON member.id = run.actor_id
      JOIN cards card ON card.id = run.card_id AND card.project_id = run.project_id
      WHERE run.workspace_id = ? AND run.project_id = ? AND card.archived_at IS NULL
        AND run.state IN ('reserved','dispatching','running')
        AND (run.state != 'reserved' OR run.expires_at > ?)
      ORDER BY run.updated_at DESC, run.id DESC LIMIT 201`)
      .all(owned.row.id, projectId, observedAt) as HostedTeamMemberActivity['runs'];
    const recent = this.store.db.prepare(`SELECT run.id AS runId, run.card_id AS cardId,
        run.actor_id AS actorId, member.display_name AS actorName,
        run.state, run.updated_at AS updatedAt, run.exit_code AS exitCode
      FROM team_member_runs run
      JOIN team_members member ON member.id = run.actor_id
      JOIN cards card ON card.id = run.card_id AND card.project_id = run.project_id
      WHERE run.workspace_id = ? AND run.project_id = ? AND card.archived_at IS NULL
        AND run.state IN ('succeeded','failed')
      ORDER BY run.updated_at DESC, run.id DESC LIMIT 5`)
      .all(owned.row.id, projectId) as HostedTeamMemberActivity['recent'];
    const owner = authenticateTeamMember(this.store.db, owned.connection.credential);
    return { ownerMemberId: owned.connection.memberId, observedAt,
      ...(hasArchiveRequests(this.store.db, owner, projectId) ? { pendingArchiveRequests: true } : {}),
      ...(hasArchiveRequests(this.store.db, owner, projectId, 'trash') ? { pendingTrashRequests: true } : {}),
      coordinationByCard: projectCoordinationLinks(this.store.db, projectId),
      runs: rows.slice(0, 200), recent, truncated: rows.length > 200 };
  }

  async hostedProject(projectId: string): Promise<HostedTeamWorkspace | null> {
    const owned = await this.ownedProject(projectId);
    if (!owned) return null;
    const { row, connection } = owned;
    const coordinatorUrl = await this.start();
    if (connection.coordinatorUrl !== coordinatorUrl) await this.connections.save({ ...connection, coordinatorUrl });
    const projectDefault = this.store.db.prepare('SELECT access FROM team_project_defaults WHERE project_id = ?')
      .get(projectId) as { access: 'none' | 'read' | 'edit' } | undefined;
    const baseMembers = this.store.db.prepare(`SELECT member.id, member.workspace_id AS workspaceId, member.display_name AS displayName,
      member.role, member.role_revision AS roleRevision, color.color_key AS savedColorKey,
      COALESCE(color.revision, 0) AS colorRevision, member.revoked_at AS revokedAt, code.state AS codeState
      FROM team_members member LEFT JOIN team_project_member_colors color
        ON color.member_id = member.id AND color.project_id = ?
      LEFT JOIN team_member_code_access code ON code.member_id = member.id
      WHERE member.workspace_id = ? ORDER BY member.created_at, member.id`)
      .all(projectId, row.id) as Array<TeamMember & { roleRevision: number; savedColorKey: string | null; colorRevision: number;
        codeState: 'planning' | 'paused' | null }>;
    const access = new Map((this.store.db.prepare('SELECT member_id, access FROM team_project_permissions WHERE project_id = ?')
      .all(projectId) as Array<{ member_id: string; access: 'none' | 'read' | 'edit' }>).map((item) => [item.member_id, item.access]));
    const grants = new Map<string, TeamCapability[]>();
    for (const item of this.store.db.prepare('SELECT member_id, capability FROM team_project_capability_grants WHERE project_id = ?')
      .all(projectId) as Array<{ member_id: string; capability: TeamCapability }>) {
      grants.set(item.member_id, [...(grants.get(item.member_id) ?? []), item.capability]);
    }
    const members: HostedTeamMember[] = baseMembers.map(({ savedColorKey, codeState, ...member }) => ({ ...member,
      ...(codeState === 'planning' ? { planningOnly: true } : codeState === 'paused' ? { codePaused: true } : {}),
      colorKey: memberColor(member.id, savedColorKey),
      projectAccess: access.get(member.id) ?? null, extraCapabilities: grants.get(member.id) ?? [] }));
    return { workspaceId: row.id, name: row.name, projectId, coordinatorUrl,
      defaultMemberAccess: projectDefault?.access ?? 'edit', members };
  }

  async memberRunForCard(projectId: string, cardId: string): Promise<TeamMemberRunSummary | null> {
    // The local card drawer polls these reads even with the coordinator deliberately stopped.
    const owned = await this.ownedProject(projectId);
    if (!owned) return null;
    return teamMemberRunForCard(this.store.db, owned.connection.credential, projectId, cardId);
  }

  async memberRunCollisions(projectId: string, runId: string): Promise<TeamMemberCollisionAssessment> {
    const owned = await this.ownedProject(projectId);
    if (!owned) throw new Error('This project has no team workspace.');
    return assessTeamMemberRunCollisions(this.store.db, { credential: owned.connection.credential, projectId, runId });
  }

  async resolveMemberRun(projectId: string, runId: string, reason: string): Promise<TeamMemberRunSummary> {
    const hosted = await this.hostedProject(projectId);
    if (!hosted) throw new Error('This project has no team workspace.');
    const owner = await this.ownerConnection(hosted.workspaceId);
    const { cardBrief: _privateBrief, cardPlanningContext: _privatePlan, ...visible } = resolveTeamMemberRun(this.store,
      { credential: owner.credential, projectId, runId, reason });
    return visible;
  }

  /** Direct local request while the host listener may be deliberately offline. */
  async requestMemberRunStop(projectId: string, runId: string, mutationId: string):
    Promise<{ run: TeamMemberRunSummary; repeated: boolean }> {
    const owned = await this.ownedProject(projectId);
    if (!owned) throw new Error('This project has no team workspace.');
    const result = requestTeamMemberRunStop(this.store, { credential: owned.connection.credential,
      projectId, runId, mutationId });
    const { cardBrief: _privateBrief, cardPlanningContext: _privatePlan, ...run } = result.run;
    return { run, repeated: result.repeated };
  }

  async ownedDirectory() {
    const teams = await this.ownedWorkspaces();
    const statement = this.store.db.prepare(`SELECT projects.id, projects.name FROM projects
      JOIN team_projects ON team_projects.project_id = projects.id
      WHERE workspace_id = ? ORDER BY projects.name COLLATE NOCASE, projects.id`);
    return teams.map(team => ({ ...team, projects: statement.all(team.workspaceId) as { id: string; name: string }[] }));
  }

  async ownedWorkspaces(): Promise<OwnedTeamWorkspace[]> {
    const result: OwnedTeamWorkspace[] = [];
    for (const saved of await this.connections.list()) {
      if (saved.role !== 'owner' || teamCoordinatorTransport(saved.coordinatorUrl) !== 'loopback') continue;
      // A private SSH tunnel may also use loopback; it is not a workspace in this local database.
      const row = this.store.db.prepare(`SELECT workspace.name,
        (SELECT COUNT(*) FROM team_projects WHERE workspace_id = workspace.id) AS projectCount,
        (SELECT COUNT(*) FROM team_members WHERE workspace_id = workspace.id AND revoked_at IS NULL) AS memberCount
        FROM team_workspaces workspace WHERE workspace.id = ?`).get(saved.workspaceId) as
        { name: string; projectCount: number; memberCount: number } | undefined;
      if (!row) continue;
      const connection = await this.ownerConnection(saved.workspaceId);
      const member = authenticateTeamMember(this.store.db, connection.credential);
      if (member.id !== saved.memberId || member.workspaceId !== saved.workspaceId) continue;
      result.push({ workspaceId: saved.workspaceId, ...row });
    }
    return result;
  }

  async addProject(projectId: string, workspaceId: string): Promise<HostedTeamWorkspace> {
    const owner = await this.ownerConnection(workspaceId);
    const member = authenticateTeamMember(this.store.db, owner.credential);
    if (member.id !== owner.memberId || member.workspaceId !== workspaceId) {
      throw new Error('Team workspace owner credential does not match this workspace.');
    }
    addTeamProject(this.store.db, owner.credential, projectId, true);
    return (await this.hostedProject(projectId))!;
  }

  async create(input: { projectId: string; workspaceName: string; ownerName: string }): Promise<HostedTeamWorkspace> {
    if (await this.hostedProject(input.projectId)) throw new Error('This project already belongs to a team workspace.');
    const coordinatorUrl = await this.start();
    const created = createTeamWorkspace(this.store.db, input);
    try {
      await this.connections.save({ workspaceId: created.workspaceId, memberId: created.owner.id,
        displayName: created.owner.displayName, role: 'owner', credential: created.credential, coordinatorUrl });
    } catch (error) {
      this.store.db.prepare('DELETE FROM team_workspaces WHERE id = ?').run(created.workspaceId);
      throw error;
    }
    return (await this.hostedProject(input.projectId))!;
  }

  async invite(projectId: string, role: AssignableTeamRole,
    transport: 'local' | 'tailnet' | 'lan' = 'local', lanOrigin?: string): Promise<{
    inviteId: string; inviteSecret: string; coordinatorUrl: string; expiresAt: string;
  }> {
    if (transport !== 'local' && transport !== 'tailnet' && transport !== 'lan') throw new Error('Invalid team invitation transport.');
    const hosted = await this.hostedProject(projectId);
    if (!hosted) throw new Error('This project has no team workspace.');
    const tailnetUrl = this.tailnetUrl, generation = this.tailnetGeneration;
    if (transport === 'tailnet' && !tailnetUrl) throw new Error('Enable Tailscale team access before inviting a peer.');
    const verifiedLanOrigin = transport === 'lan'
      ? await this.verifyLan(lanOrigin ?? '', hosted.coordinatorUrl) : null;
    const owner = await this.ownerConnection(hosted.workspaceId);
    // An owner lookup can overlap a stop or a network switch. Issue no code
    // until the listener and current device address agree in this generation.
    if (transport === 'tailnet') {
      const current = await this.tailnetAddress();
      if (!this.tailnetRequested || generation !== this.tailnetGeneration || !tailnetUrl ||
          tailnetUrl !== this.tailnetUrl || new URL(tailnetUrl).hostname !== current)
        throw new Error('Check Tailscale team access before inviting a peer.');
    }
    const invitation = createTeamMemberInvite(this.store.db, owner.credential, hosted.workspaceId, role, projectId);
    return { inviteId: invitation.inviteId, inviteSecret: invitation.secret,
      coordinatorUrl: transport === 'tailnet' ? tailnetUrl! : verifiedLanOrigin ?? hosted.coordinatorUrl,
      expiresAt: invitation.expiresAt };
  }

  async tailnetStatus(projectId: string): Promise<TeamTailnetStatus> {
    await this.requireOwnerProject(projectId);
    return { enabled: !!this.tailnetUrl, coordinatorUrl: this.tailnetUrl,
      reconnecting: this.tailnetRequested && !this.tailnetUrl };
  }

  async enableTailnet(projectId: string): Promise<TeamTailnetStatus> {
    const hosted = await this.hostedProject(projectId);
    if (!hosted) throw new Error('This project has no team workspace.');
    if (this.tailnetRequested) {
      await this.refreshTailnetListener();
    } else {
      const generation = this.tailnetGeneration;
      const address = await this.tailnetAddress();
      await this.startTailnetListener(address, Number(new URL(hosted.coordinatorUrl).port));
      if (generation !== this.tailnetGeneration) {
        await this.closeTailnet();
        throw new Error('Tailscale team access activation was cancelled.');
      }
      this.tailnetRequested = true;
      if (!this.tailnetRefreshTimer) {
        this.tailnetRefreshTimer = setInterval(() => { void this.refreshTailnetListener().catch(() => undefined); }, this.tailnetRefreshMs);
        this.tailnetRefreshTimer.unref();
      }
    }
    return this.tailnetStatus(projectId);
  }

  async disableTailnet(projectId: string): Promise<TeamTailnetStatus> {
    await this.requireOwnerProject(projectId);
    this.tailnetGeneration += 1;
    this.tailnetRequested = false;
    if (this.tailnetRefreshTimer) clearInterval(this.tailnetRefreshTimer);
    this.tailnetRefreshTimer = null;
    await this.tailnetRefresh?.catch(() => undefined);
    await this.closeTailnet();
    return { enabled: false, coordinatorUrl: null, reconnecting: false };
  }

  private async startTailnetListener(address: string, port: number): Promise<string> {
    if (!this.tailnetStarting) this.tailnetStarting = (async () => {
      const coordinator = new TeamCoordinatorHttp(this.store, this.agentStarter ?? undefined, Date.now, this.liveState);
      try {
        const url = await coordinator.start(port, address);
        this.tailnetCoordinator = coordinator;
        this.tailnetUrl = url;
        return url;
      } catch (error) {
        await coordinator.close();
        throw error;
      }
    })();
    try { return await this.tailnetStarting; }
    finally { this.tailnetStarting = null; }
  }

  /** Rebind only while the owner still opts into this app-session listener. */
  async refreshTailnetListener(): Promise<void> {
    if (!this.tailnetRequested) return;
    if (this.tailnetRefresh) return this.tailnetRefresh;
    this.tailnetRefresh = (async () => {
      let address: string;
      try { address = await this.tailnetAddress(); }
      catch (error) { await this.closeTailnet(); throw error; }
      if (!this.tailnetRequested) return;
      if (this.tailnetUrl && new URL(this.tailnetUrl).hostname === address) return;
      await this.closeTailnet();
      if (!this.tailnetRequested) return;
      const localUrl = await this.start();
      await this.startTailnetListener(address, Number(new URL(localUrl).port));
    })();
    try { await this.tailnetRefresh; }
    finally { this.tailnetRefresh = null; }
  }

  private async requireOwnerProject(projectId: string): Promise<void> {
    const linked = this.store.db.prepare('SELECT workspace_id AS workspaceId FROM team_projects WHERE project_id = ?')
      .get(projectId) as { workspaceId: string } | undefined;
    if (!linked) throw new Error('This project has no team workspace.');
    const owner = await this.ownerConnection(linked.workspaceId);
    const member = authenticateTeamMember(this.store.db, owner.credential);
    if (member.id !== owner.memberId || member.workspaceId !== linked.workspaceId) {
      throw new Error('Team workspace owner credential does not match this workspace.');
    }
  }

  private async closeTailnet(): Promise<void> {
    await this.tailnetStarting?.catch(() => undefined);
    const active = this.tailnetCoordinator;
    this.tailnetCoordinator = null;
    this.tailnetUrl = null;
    await active?.close();
  }

  async revoke(projectId: string, memberId: string): Promise<HostedTeamWorkspace> {
    const hosted = await this.hostedProject(projectId);
    if (!hosted) throw new Error('This project has no team workspace.');
    const owner = await this.ownerConnection(hosted.workspaceId);
    revokeTeamMember(this.store.db, owner.credential, memberId);
    this.liveState.typing.recheckMember(this.store, memberId);
    return (await this.hostedProject(projectId))!;
  }

  async setProjectAccess(projectId: string, memberId: string,
    access: 'none' | 'read' | 'edit' | null): Promise<HostedTeamWorkspace> {
    const hosted = await this.hostedProject(projectId);
    if (!hosted) throw new Error('This project has no team workspace.');
    const owner = await this.ownerConnection(hosted.workspaceId);
    setTeamProjectAccess(this.store.db, owner.credential, projectId, memberId, access);
    this.liveState.typing.recheckMember(this.store, memberId, projectId);
    return (await this.hostedProject(projectId))!;
  }

  async setCapabilityGrant(projectId: string, memberId: string,
    capability: TeamCapability, grant: boolean): Promise<HostedTeamWorkspace> {
    const hosted = await this.hostedProject(projectId);
    if (!hosted) throw new Error('This project has no team workspace.');
    const owner = await this.ownerConnection(hosted.workspaceId);
    setTeamCapabilityGrant(this.store.db, owner.credential, projectId, memberId, capability, grant);
    if (capability === 'edit_draft' && !grant) this.liveState.typing.recheckMember(this.store, memberId, projectId);
    return (await this.hostedProject(projectId))!;
  }

  async close(): Promise<void> {
    this.tailnetGeneration += 1;
    this.tailnetRequested = false;
    if (this.tailnetRefreshTimer) clearInterval(this.tailnetRefreshTimer);
    this.tailnetRefreshTimer = null;
    await this.tailnetRefresh?.catch(() => undefined);
    await this.closeTailnet();
    await this.starting?.catch(() => undefined);
    const active = this.coordinator;
    this.coordinator = null;
    this.url = null;
    this.liveState.previews.close(this.livePublisher);
    await active?.close();
  }

  private async start(): Promise<string> {
    if (this.url) return this.url;
    if (this.starting) return this.starting;
    this.starting = (async () => {
      const saved = (await this.connections.list()).find((item) => item.role === 'owner' &&
        item.coordinatorUrl.startsWith('http://127.0.0.1:'));
      const port = saved ? Number(new URL(saved.coordinatorUrl).port) : 0;
      const coordinator = new TeamCoordinatorHttp(this.store, this.agentStarter ?? undefined, Date.now, this.liveState);
      const url = await coordinator.start(port);
      this.coordinator = coordinator;
      this.url = url;
      return url;
    })();
    try { return await this.starting; }
    finally { this.starting = null; }
  }

  private async ownerConnection(workspaceId: string): Promise<SavedTeamConnection & { credential: string }> {
    const connection = await this.connections.get(workspaceId);
    if (!connection || connection.role !== 'owner' || teamCoordinatorTransport(connection.coordinatorUrl) !== 'loopback') {
      throw new Error('Local team workspace owner credential is unavailable.');
    }
    return connection;
  }
}
