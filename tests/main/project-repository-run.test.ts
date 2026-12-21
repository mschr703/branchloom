import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { saveTeamCoordination } from '../../src/main/team-coordination';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { teamRepositories } from '../../src/main/project-repository-store';
import { repositoryChanged, type RunRepository } from '../../src/main/project-repository-run';
import type { Change } from '../../src/main/project-repository-data';
import { acceptTeamMemberInvite, cancelTeamMemberRun, changeTeamAgentBase, claimTeamMemberRun, createTeamMemberInvite,
  createTeamWorkspace, readTeamAgentBase, reportTeamMemberRun, reserveTeamMemberRun, setTeamCapabilityGrant } from '../../src/main/team-workspace';

const pin = { id: '431', revision: 1, commit: 'a'.repeat(40) };
const fork = { ...pin, id: '432' };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'repository-pin-'));
  const path = join(root, 'project');
  mkdirSync(path);
  const file = join(root, 'team.sqlite');
  let store = new StudioStore(file);
  const projectId = store.createProject({ name: 'Sample', path }).id;
  const { owner, credential, workspaceId } = createTeamWorkspace(store.db,
    { projectId, workspaceName: 'Sample', ownerName: 'Owner' });
  const guest = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db,
    credential, workspaceId, 'developer').secret, 'Guest');
  const columns = store.snapshot(projectId).columns;
  const column = (name: string) => columns.find(c => c.name === name)!.id;
  const card = (title: string) => store.createCard({ title, projectId, columnId: column('Executing'), description: '' }).id;
  const cardId = card('First');
  const scope = { projectId, workspaceId };
  const server = new TeamCoordinatorHttp(store);
  onTestFinished(async () => {
    await server.close();
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const command = (change: Change) => teamRepositories(store.db, credential, projectId, change);
  function save(repository = pin) {
    return command({ action: 'save', expectedRevision: repository.revision - 1, commit: repository.commit,
      repo: { id: repository.id, fullName: 'example/r' + repository.id, ownerType: 'Organization',
        visibility: 'private', defaultBranch: 'main' }, rules: 'Internal only', privatePaths: [] });
  }
  function grant(access: 'read' | 'write', repository = pin) {
    const key = randomUUID();
    command({ action: 'reserve', target: { memberId: guest.member.id }, key, repositoryId: repository.id, access,
      user: { login: 'sample-dev', id: '12' }, expectedRevision: repository.revision });
    command({ action: 'finish', repositoryId: repository.id, key, status: 'existing', invitationId: null });
    return () => command({ action: 'forget', repositoryId: repository.id, key });
  }
  const input = { ...scope, credential, deviceId: randomUUID(), mutationId: randomUUID(), expectedRevision: 0,
    coordinationVersion: 1, cardId, repository: pin };
  const member = { ...input, credential: guest.credential };
  const client = (coordinatorUrl: string, request?: typeof fetch) => new TeamRemoteClient({
    get: async () => ({ workspaceId, memberId: owner.id, credential, coordinatorUrl }),
  } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, request);
  return {
    get store() { return store; },
    restart() { store.close(); store = new StudioStore(file); },
    server, client, scope, cardId, card, column, input, member, owner, save, grant, command,
    allow: () => setTeamCapabilityGrant(store.db, credential, projectId, guest.member.id, 'start_agent', true),
    legacy: () => changeTeamAgentBase(store, credential, projectId, true,
      { kind: 'commit', expectedRevision: 0, commit: pin.commit }),
  };
}

it('pins the exact repository through restart, retry and single claim even for identical Git histories', () => {
  const f = fixture();
  f.save();
  f.save(fork);
  const reserved = reserveTeamMemberRun(f.store, f.input);
  expect(reserved).toMatchObject({ repository: pin, run: { baseCommit: pin.commit }, repeated: false });
  f.restart();
  expect(reserveTeamMemberRun(f.store, f.input)).toMatchObject({ repository: pin, repeated: true });
  const req = { ...f.input, runId: reserved.run.id };
  for (const repository of [fork, undefined, { ...pin, revision: 2 }, { ...pin, commit: 'b'.repeat(40) }]) {
    expect(() => reserveTeamMemberRun(f.store, { ...f.input, repository })).toThrow(repositoryChanged);
    expect(() => claimTeamMemberRun(f.store, { ...req, repository })).toThrow(repositoryChanged);
  }
  expect(() => claimTeamMemberRun(f.store, { ...req, supplementDigest: 'a'.repeat(64) })).toThrow();
  expect(claimTeamMemberRun(f.store, req)).toMatchObject({ repository: pin, claimed: true });
  expect(claimTeamMemberRun(f.store, req)).toMatchObject({ repository: pin, claimed: false });
  expect(reportTeamMemberRun(f.store, { ...req, state: 'running' }).state).toBe('running');
  expect(() => reportTeamMemberRun(f.store, { ...req, state: 'succeeded', exitCode: 0,
    changedPaths: ['unshared/file.ts'] })).toThrow(/Invalid team member run/);
  expect(reportTeamMemberRun(f.store, { ...req, state: 'succeeded', exitCode: 0 }).state).toBe('succeeded');
});

it('does not trust old clients, malformed selections or a matching SHA without both authorizations', () => {
  const f = fixture();
  f.legacy();
  f.save();
  f.save(fork);
  expect(readTeamAgentBase(f.store, f.member.credential, f.scope.projectId, true)).toEqual({
    kind: 'commit', commit: pin.commit, revision: 1, canManage: false, repositoryRequired: true,
  });
  for (const bad of [null, { ...pin, label: 'extra' }, { ...pin, id: '../' }, { ...pin, revision: 1.5 },
    { ...pin, commit: 'A'.repeat(40) }, { ...pin, commit: '0'.repeat(40) }]) {
    expect(() => reserveTeamMemberRun(f.store, { ...f.input, repository: bad as RunRepository })).toThrow();
  }
  f.grant('write', fork);
  expect(() => reserveTeamMemberRun(f.store, { ...f.member, repository: fork })).toThrow(/not permitted/);
  f.allow();
  expect(() => reserveTeamMemberRun(f.store, { ...f.member, repository: undefined }, new Date(), true)).toThrow(repositoryChanged);
  expect(() => reserveTeamMemberRun(f.store, f.member)).toThrow(repositoryChanged);
  expect(() => reserveTeamMemberRun(f.store, { ...f.member, repository: { ...fork, commit: 'b'.repeat(40) } })).toThrow(repositoryChanged);
  expect(f.store.db.prepare('SELECT COUNT(*) AS n FROM team_member_runs').get()).toEqual({ n: 0 });
  expect(reserveTeamMemberRun(f.store, { ...f.member, repository: fork }).repository).toEqual(fork);
});

it.each(['read', 'write'] as const)('checks live %s grants on claim and while running, keeping cancellation and failure available', access => {
  const f = fixture();
  f.save();
  f.allow();
  const revoke = f.grant(access);
  const reserved = reserveTeamMemberRun(f.store, f.member);
  const first = { ...f.member, runId: reserved.run.id };
  revoke();
  const again = f.grant(access);
  expect(() => reserveTeamMemberRun(f.store, f.member)).toThrow(repositoryChanged);
  expect(() => claimTeamMemberRun(f.store, first)).toThrow(repositoryChanged);
  expect(cancelTeamMemberRun(f.store, first).state).toBe('cancelled');
  const next = reserveTeamMemberRun(f.store, { ...f.member, mutationId: randomUUID() });
  const active = { ...f.member, runId: next.run.id };
  expect(claimTeamMemberRun(f.store, active).claimed).toBe(true);
  reportTeamMemberRun(f.store, { ...active, state: 'running' });
  again();
  expect(() => reportTeamMemberRun(f.store, { ...active, state: 'running' })).toThrow(repositoryChanged);
  expect(() => reportTeamMemberRun(f.store, { ...active, state: 'succeeded', exitCode: 0 })).toThrow(repositoryChanged);
  expect(reportTeamMemberRun(f.store, { ...active, state: 'failed', changedPaths: ['unshared/file.ts'] }))
    .toMatchObject({ state: 'failed', changedPaths: [] });
});

it('refuses a stale selection after changing the policy or disconnecting the last repository', () => {
  const f = fixture();
  f.save();
  const { run } = reserveTeamMemberRun(f.store, f.input);
  f.save({ ...pin, revision: 2 });
  const claim = { ...f.input, runId: run.id };
  expect(() => claimTeamMemberRun(f.store, claim)).toThrow(repositoryChanged);
  f.command({ action: 'disconnect', repositoryId: pin.id, expectedRevision: 2 });
  expect(() => claimTeamMemberRun(f.store, { ...claim, repository: undefined })).toThrow(repositoryChanged);
  f.save();
  expect(() => claimTeamMemberRun(f.store, claim)).toThrow(repositoryChanged);
  expect(cancelTeamMemberRun(f.store, claim).state).toBe('cancelled');
});

it('screens reported filenames on a public repository against the saved private rules', () => {
  const f = fixture();
  f.command({ action: 'save', expectedRevision: 0, commit: pin.commit, privatePaths: ['internal/**'], rules: 'Public only',
    repo: { id: pin.id, fullName: 'example/open', ownerType: 'Organization', visibility: 'public', defaultBranch: 'main' } });
  const { run } = reserveTeamMemberRun(f.store, f.input);
  const active = { ...f.input, runId: run.id };
  claimTeamMemberRun(f.store, active);
  const report = { ...active, state: 'succeeded' as const, exitCode: 0 };
  expect(() => reportTeamMemberRun(f.store, { ...report, changedPaths: ['internal/notes.md'] })).toThrow(/Invalid team member run/);
  expect(reportTeamMemberRun(f.store, { ...report, changedPaths: ['src/file.ts'] }).changedPaths).toEqual(['src/file.ts']);
});

it('keeps already agreed legacy group runs on their own base and refuses a pin for those runs', () => {
  const f = fixture();
  f.legacy();
  f.save();
  const peer = f.card('Second');
  const group = saveTeamCoordination(f.store, { ...f.scope, credential: f.input.credential, cardId: f.cardId,
    cardIds: [f.cardId, peer], groupId: null, expectedRevision: 0, agreement: 'Keep compatibility.' }).group!;
  expect(() => reserveTeamMemberRun(f.store, f.input, new Date(), true)).toThrow(repositoryChanged);
  const legacy = { ...f.input, repository: undefined };
  const result = reserveTeamMemberRun(f.store, legacy, new Date(), true);
  expect(result.coordination).toEqual({ id: group.id, revision: group.revision });
  expect(claimTeamMemberRun(f.store, { ...legacy, runId: result.run.id, coordination: result.coordination }, true).claimed).toBe(true);
});

it('invalidates an unbound reservation if a repository was added before claim', () => {
  const f = fixture();
  f.legacy();
  const legacy = { ...f.input, repository: undefined };
  const { run } = reserveTeamMemberRun(f.store, legacy, new Date(), true);
  expect(readTeamAgentBase(f.store, f.input.credential, f.scope.projectId, true).repositoryRequired).toBeUndefined();
  f.save();
  expect(() => reserveTeamMemberRun(f.store, legacy, new Date(), true)).toThrow(repositoryChanged);
  expect(() => claimTeamMemberRun(f.store, { ...legacy, runId: run.id }, true)).toThrow(repositoryChanged);
});

it('requires repository echoes across HTTP and isolates approval from the legacy review route', async () => {
  const f = fixture();
  const url = await f.server.start();
  const remote = f.client(url);
  expect((await remote.teamAgentBase(f.scope)).repositoryRequired).toBeUndefined();
  f.save();
  expect((await remote.teamAgentBase(f.scope)).repositoryRequired).toBe(true);
  await remote.saveTeamMemberReviewRoute({ ...f.scope, memberId: f.owner.id, expectedRevision: 0,
    enabled: true, columns: { sourceColumnId: f.column('Executing'), targetColumnId: f.column('Review') } });
  const { credential: _credential, ...request } = f.input;
  const response = await remote.reserveMemberRun(request);
  expect(response.repository).toEqual(pin);
  const claim = { ...request, runId: response.run.id };
  await expect(remote.claimMemberRun({ ...claim, repository: fork })).rejects.toThrow(/Repository/);
  const claimed = await remote.claimMemberRun(claim);
  expect(claimed.repository).toEqual(pin);
  for (const repository of [undefined, fork]) {
    const old = f.client(url, async () => Response.json({ ...response, ...claimed, repository }));
    await expect(old.reserveMemberRun(request)).rejects.toThrow(repositoryChanged);
    await expect(old.claimMemberRun(claim)).rejects.toThrow(repositoryChanged);
  }
  expect(f.store.db.prepare('SELECT 1 FROM team_member_review_candidates WHERE run_id=?').get(claim.runId)).toBeUndefined();
});
