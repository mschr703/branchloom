import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { prepareEmptyTeamCheckout } from '../../src/main/team-agent-checkout';
import { emptyTeamCommit } from '../../src/main/team-agent-seed';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace, claimHostedTeamInvite } from '../../src/main/team-hosted-accounts';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { collectManagerProof } from '../../src/main/team-manager-check';
import { TeamMemberDevice, memberWorktreeDestination } from '../../src/main/team-member-device';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { authenticateTeamMember, createTeamMemberInvite } from '../../src/main/team-workspace';
import { TeamJointService } from '../../src/main/team-joint-service';

export async function fixture(useCheck = true, inventoryBody = '[{"units":7},{"units":0}]', connection?: {
  point: import('../../src/shared/team-join-point').JoinPoint;
  measure: (group: import('../../src/shared/team-coordination').TeamCoordinationGroup, cardId: string) => Promise<string>;
}, inventoryFile?: string) {
  const root = mkdtempSync(join(tmpdir(), 'bl-joint-'));
  const serverStore = new StudioStore(join(root, 'team.sqlite'));
  const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(serverStore, {
    dataDirectory: root, workspaceName: 'Workspace', projectName: 'Project', ownerName: 'Owner' });
  const credential = readFileSync(credentialFile, 'utf8').trim();
  const project = { workspaceId, projectId };
  const ownerId = authenticateTeamMember(serverStore.db, credential).id;
  const token = randomBytes(32).toString('base64url');
  const inviteSecret = createTeamMemberInvite(serverStore.db, credential, workspaceId, 'developer').secret;
  const guestId = claimHostedTeamInvite(serverStore.db, { inviteSecret, requestId: randomUUID(), credential: token,
    displayName: 'Developer' }).member.id;
  const stores: StudioStore[] = [];
  let now = Date.now();
  const server = new TeamCoordinatorHttp(serverStore, undefined, () => now, undefined, null, true);
  // Shutting down the server and removing the worktrees exceeded ten seconds on Windows CI.
  // Keep the longer deadline local to teardown and report any cleanup failures.
  onTestFinished(async () => {
    await server.close();
    stores.forEach(s => s.close());
    serverStore.close();
    await rm(root, { force: true, recursive: true, maxRetries: 6 });
  }, 30_000);
  const coordinatorUrl = await server.start();
  function profile(memberId: string, password: string) {
    const remote = new TeamRemoteClient({
      get: async () => ({ workspaceId, coordinatorUrl, memberId, credential: password }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
    const home = mkdtempSync(join(root, 'profile-'));
    const store = new StudioStore(join(home, 'client.sqlite'));
    stores.push(store);
    const device = new TeamMemberDevice(store.db);
    const open = vi.fn(async (_path: string) => '');
    const service = () => new TeamJointService(store.db, remote, device, store.worktreeBase, home, open);
    return { remote, memberId, home, device, store, service, local: service(), open };
  }
  const owner = profile(ownerId, credential), guest = profile(guestId, token);
  const scope = { ...project, memberId: ownerId };
  await owner.remote.saveTeamAgentBase({ ...project, kind: 'empty', commit: emptyTeamCommit(projectId), expectedRevision: 0 });
  await owner.remote.setTeamAgentStart({ ...project, memberId: guestId, grant: true, expectedRoleRevision: 0, expectedCanStartAgent: false });
  const grant = (grant = true) =>
    owner.remote.setTeamResultSharing({ ...scope, targetId: guestId, grant, expectedRoleRevision: 0 });
  const columns = serverStore.snapshot(projectId).columns;
  const column = (name: string) => columns.find(c => c.name === name)!.id;
  const columnId = column('Executing');
  if (useCheck) await owner.remote.saveTeamMemberReviewRoute({ ...scope, enabled: true, expectedRevision: 0,
    columns: { sourceColumnId: columnId, targetColumnId: column('Review') } });
  const create = (title: string) => serverStore.createCard({ projectId, title, columnId, description: '' }).id;
  const a = create(connection ? 'Station' : 'Shop'), b = create(connection ? 'Track' : 'Inventory');
  const check = connection ? { kind: 'join-point' as const, mappingFile: 'station.json', recordsFile: 'track.json',
    mappingCardId: a, recordsCardId: b, point: connection.point } : {
    kind: 'json-fields' as const, mappingFile: 'shop.json', recordsFile: 'inventory.json', mappingCardId: a, recordsCardId: b };
  const { group } = await owner.remote.saveTeamCoordination({ ...project, cardId: a, cardIds: [a, b], groupId: null,
    agreement: connection ? 'Station owns the joint. Meet the track at the agreed interface.' : 'Read inventory in the shop.', expectedRevision: 0, expectedCards: { [a]: 0, [b]: 0 },
    expectedMessages: 0, check: useCheck ? check : undefined });
  const request = { ...scope, groupId: group!.id, revision: group!.revision };
  const guestRequest = { ...request, memberId: guestId };
  async function complete(user: typeof owner, cardId: string, name: string, body: string) {
    const deviceId = user.device.deviceId();
    const { run, coordination } = await user.remote.reserveMemberRun({ ...project, deviceId, cardId,
      mutationId: randomUUID(), expectedRevision: 0, coordinationVersion: 1 });
    const target = { ...project, deviceId, runId: run.id };
    await user.remote.claimMemberRun({ ...target, coordination });
    await user.remote.reportMemberRun({ ...target, state: 'running' });
    const directory = memberWorktreeDestination(user.store.worktreeBase, projectId, run.id);
    mkdirSync(directory, { recursive: true });
    const file = join(directory, name);
    writeFileSync(file, body);
    user.local.record(run, coordination!, [name]);
    const managerProof = useCheck ? collectManagerProof({ check, cardId, groupId: group!.id, revision: group!.revision,
      worktreePath: directory, changedPaths: [name] })! : undefined;
    await user.remote.reportMemberRun({ ...target, state: 'succeeded', exitCode: 0, changedPaths: [name], managerProof });
    const input = { ...request, memberId: user.memberId, runId: run.id, cardId };
    const prepare = async () => {
      const { selection, digest, approval } = await user.local.preview(input);
      return { ...input, selection, digest, approval, confirmed: true as const };
    };
    return { file, directory, body, run, input, prepare, share: async () => user.local.confirm(await prepare()) };
  }
  const shop = await complete(owner, a, check.mappingFile, connection ? await connection.measure(group!, a) : '{"field":"units"}');
  const inventory = await complete(guest, b, inventoryFile ?? check.recordsFile, connection ? await connection.measure(group!, b) : inventoryBody);
  async function both() {
    await grant();
    await inventory.share();
    const overview = await shop.share();
    return { ...request, fingerprint: overview.fingerprint!, confirmed: true as const };
  }
  async function checkout() {
    const folder = await prepareEmptyTeamCheckout(owner.home, workspaceId, projectId, ownerId);
    owner.device.setCheckout(workspaceId, projectId, ownerId, folder);
    return folder;
  }
  return { root, project, owner, guest, ownerId, guestId, request, guestRequest, grant, shop, inventory, both,
    checkout, serverStore, credential, complete, check, advance: (ms: number) => { now += ms; } };
}
