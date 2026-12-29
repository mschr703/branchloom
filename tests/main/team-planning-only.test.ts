import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { setTeamMemberCodeAccess } from '../../src/main/coordinator-runtime';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { teamRepositories } from '../../src/main/project-repository-store';
import { acceptTeamMemberInvite, addTeamProject, changeTeamAgentStart, changeTeamMemberRole, claimTeamMemberRun,
  createTeamMemberInvite, createTeamWorkspace, listActiveTeamMemberInvites, listTeamProjectMembers,
  reportTeamMemberRun, requireTeamProjectCapability, reserveTeamMemberRun, revokeTeamMember, setTeamCapabilityGrant,
  teamMemberHasProjectCapability, teamMemberRunForCard, type TeamCapability } from '../../src/main/team-workspace';

const code: TeamCapability[] = ['read_code', 'start_agent', 'share_result', 'integrate'];
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-planning-only-'));
  const git = (args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true });
  git(['init', '-q']);
  git(['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '--allow-empty', '-qm', 'base']);
  const file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId, ownerName: 'Owner' });
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const join_ = (role: Parameters<typeof createTeamMemberInvite>[3], name: string, project?: string) =>
    acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, role, project).secret, name);
  const may = (credential: string, capability: TeamCapability, project = projectId) => {
    try { requireTeamProjectCapability(store.db, credential, project, capability); return true; } catch { return false; }
  };
  const change = (memberId: string, role: Parameters<typeof changeTeamMemberRole>[1]['role'], expectedRevision: number,
    mutationId: string = randomUUID()) => changeTeamMemberRole(store.db, { credential: owner.credential, memberId, role,
    expectedRevision, mutationId });
  const row = (credential: string, id: string) => listTeamProjectMembers(store.db, credential, projectId).find(m => m.id === id);
  const deviceId = randomUUID();
  const reserve = (credential: string, title = 'Task') => reserveTeamMemberRun(store, { credential, projectId, deviceId,
    cardId: store.createCard({ projectId, columnId, title }).id, expectedRevision: 0, mutationId: randomUUID() }).run;
  return { root, projectId, columnId, owner, join: join_, may, change, row, reserve, deviceId,
    get store() { return store; },
    grant: (memberId: string, capability: TeamCapability, grant = true) =>
      setTeamCapabilityGrant(store.db, owner.credential, projectId, memberId, capability, grant),
    reopen() { store.close(); store = new StudioStore(file); } };
}

it('lets a planning-only member plan but withholds code, evidence and agent starts', () => {
  const f = fixture();
  const invite = createTeamMemberInvite(f.store.db, f.owner.credential, f.owner.workspaceId, 'planner');
  expect(listActiveTeamMemberInvites(f.store.db, f.owner.credential)).toEqual([{ id: invite.inviteId, role: 'developer',
    planningOnly: true, createdAt: expect.any(String), expiresAt: invite.expiresAt }]);
  const planner = acceptTeamMemberInvite(f.store.db, invite.secret, 'Planner');
  const developer = f.join('developer', 'Developer');
  const viewer = f.join('viewer', 'Viewer');
  for (const right of ['read', 'edit_draft', 'propose_plan'] as const) expect(f.may(planner.credential, right)).toBe(true);
  for (const right of [...code, 'manage_task', 'accept_plan', 'manage_members'] as const) {
    expect(f.may(planner.credential, right)).toBe(false);
    expect(teamMemberHasProjectCapability(f.store.db, planner.member.id, f.projectId, right)).toBe(false);
  }
  // Everybody who could read results before keeps doing so.
  for (const person of [f.owner, developer, viewer]) expect(f.may(person.credential, 'read_code')).toBe(true);
  expect(f.row(viewer.credential, planner.member.id)).toMatchObject({ role: 'developer', planningOnly: true, projectAccess: 'edit',
    canEditDraft: true, canManageTask: false, canStartAgent: false });
  expect(f.row(viewer.credential, viewer.member.id)).toMatchObject({ role: 'viewer', projectAccess: 'read' });
  expect(f.row(viewer.credential, developer.member.id)).not.toHaveProperty('planningOnly');
  f.reopen();
  expect(f.may(planner.credential, 'propose_plan')).toBe(true);
  expect(f.may(planner.credential, 'read_code')).toBe(false);
  expect(f.row(f.owner.credential, planner.member.id)).toMatchObject({ planningOnly: true, canShareResult: false });
});

it('keeps a planning-only code unusable for a coordinator that does not know the role', () => {
  const f = fixture();
  const wide = createTeamMemberInvite(f.store.db, f.owner.credential, f.owner.workspaceId, 'planner');
  const scoped = createTeamMemberInvite(f.store.db, f.owner.credential, f.owner.workspaceId, 'planner', f.projectId);
  // The lookup shipped before this role. It must not find either code and hand out developer rights.
  const earlier = f.store.db.prepare(`SELECT i.id FROM team_member_invites i LEFT JOIN team_invite_targets t ON t.invite_id = i.id
    WHERE (t.project_id IS NOT NULL AND i.secret_hash = ?) OR (t.project_id IS NULL AND i.secret_hash = ?)`);
  for (const { secret } of [wide, scoped]) expect(earlier.get(digest('project:' + secret), digest(secret))).toBeUndefined();
  const path = join(f.root, 'second');
  mkdirSync(path);
  const second = f.store.createProject({ name: 'Second', path }).id;
  addTeamProject(f.store.db, f.owner.credential, second);
  const planner = acceptTeamMemberInvite(f.store.db, scoped.secret, 'Planner');
  expect(f.may(planner.credential, 'propose_plan')).toBe(true);
  expect(f.may(planner.credential, 'read_code')).toBe(false);
  expect(f.may(planner.credential, 'read', second)).toBe(false);
  expect(() => acceptTeamMemberInvite(f.store.db, scoped.secret, 'Twice')).toThrow('unavailable');
});

it('refuses extra code rights for a planning-only member and still allows task rights', () => {
  const f = fixture();
  const planner = f.join('planner', 'Planner');
  for (const right of ['start_agent', 'share_result', 'integrate'] as const)
    expect(() => f.grant(planner.member.id, right)).toThrow('unavailable');
  expect(() => changeTeamAgentStart(f.store.db, f.owner.credential, f.projectId, planner.member.id, false,
    { grant: true, expectedRoleRevision: 0, expectedCanStartAgent: false })).toThrow('not permitted');
  for (const right of ['read', 'read_code'] as const) expect(() => f.grant(planner.member.id, right)).toThrow('Invalid');
  f.grant(planner.member.id, 'manage_task');
  expect(f.may(planner.credential, 'manage_task')).toBe(true);
  // A right written directly into the table does not open code either.
  f.store.db.prepare('INSERT INTO team_project_capability_grants VALUES (?, ?, ?)').run(f.projectId, planner.member.id, 'start_agent');
  expect(f.may(planner.credential, 'start_agent')).toBe(false);
  expect(() => f.reserve(planner.credential)).toThrow('not permitted');
});

it('switches between developer and planning only exactly once and never revives earlier rights', () => {
  const f = fixture();
  const person = f.join('developer', 'Person');
  const { id } = person.member;
  f.grant(id, 'start_agent');
  f.grant(id, 'share_result');
  const first = randomUUID();
  expect(f.change(id, 'planner', 0, first)).toEqual({ memberId: id, role: 'planner', revision: 1, repeated: false });
  for (const right of code) expect(f.may(person.credential, right)).toBe(false);
  expect(f.row(f.owner.credential, id)).toMatchObject({ role: 'developer', planningOnly: true, roleRevision: 1 });
  f.reopen();
  expect(f.change(id, 'planner', 0, first)).toEqual({ memberId: id, role: 'planner', revision: 1, repeated: true });
  // Both are stored as the same base role. A retry must not pass for the other choice.
  expect(() => f.change(id, 'developer', 0, first)).toThrow('Mutation ID');
  expect(() => f.change(id, 'planner', 1)).toThrow('already has this role');
  expect(() => f.change(id, 'developer', 0)).toThrow('role changed');
  const second = randomUUID();
  expect(f.change(id, 'developer', 1, second)).toEqual({ memberId: id, role: 'developer', revision: 2, repeated: false });
  expect(() => f.change(id, 'planner', 1, second)).toThrow('Mutation ID');
  expect(f.row(f.owner.credential, id)).not.toHaveProperty('planningOnly');
  expect(f.may(person.credential, 'read_code')).toBe(true);
  expect(f.may(person.credential, 'start_agent')).toBe(false);
  expect(f.may(person.credential, 'share_result')).toBe(false);
  // The other roles leave planning only as well.
  f.change(id, 'planner', 2);
  f.change(id, 'admin', 3);
  expect(f.may(person.credential, 'start_agent')).toBe(true);
});

it('pauses code actions without changing the role and restores them later', () => {
  const f = fixture();
  const person = f.join('developer', 'Person');
  const colleague = f.join('viewer', 'Colleague');
  const { id } = person.member;
  f.grant(id, 'start_agent');
  expect(setTeamMemberCodeAccess(f.store.db, id, false)).toBe(true);
  expect(setTeamMemberCodeAccess(f.store.db, id, false)).toBe(false);
  for (const right of code) expect(f.may(person.credential, right)).toBe(false);
  for (const right of ['read', 'edit_draft', 'propose_plan'] as const) expect(f.may(person.credential, right)).toBe(true);
  // The reason concerns the member and the owner. Others only see that no agent can be started.
  for (const reader of [f.owner, person]) expect(f.row(reader.credential, id)).toMatchObject({ role: 'developer', codePaused: true, canStartAgent: false });
  expect(f.row(colleague.credential, id)).toMatchObject({ role: 'developer', canStartAgent: false });
  expect(f.row(colleague.credential, id)).not.toHaveProperty('codePaused');
  expect(() => f.grant(id, 'share_result')).toThrow('unavailable');
  f.reopen();
  expect(f.may(person.credential, 'start_agent')).toBe(false);
  expect(setTeamMemberCodeAccess(f.store.db, id, true)).toBe(true);
  expect(setTeamMemberCodeAccess(f.store.db, id, true)).toBe(false);
  expect(f.may(person.credential, 'start_agent')).toBe(true);
  expect(f.row(f.owner.credential, id)).not.toHaveProperty('codePaused');
});

it('does not let a restored connection lift planning only, and a role change does not lift a pause', () => {
  const f = fixture();
  const planner = f.join('planner', 'Planner');
  expect(setTeamMemberCodeAccess(f.store.db, planner.member.id, false)).toBe(false);
  expect(setTeamMemberCodeAccess(f.store.db, planner.member.id, true)).toBe(false);
  expect(f.row(f.owner.credential, planner.member.id)).toMatchObject({ planningOnly: true });
  expect(f.may(planner.credential, 'read_code')).toBe(false);
  const person = f.join('developer', 'Person');
  setTeamMemberCodeAccess(f.store.db, person.member.id, false);
  const revision = () => f.row(f.owner.credential, person.member.id)!.roleRevision;
  f.change(person.member.id, 'admin', revision());
  expect(f.may(person.credential, 'start_agent')).toBe(false);
  expect(f.row(f.owner.credential, person.member.id)).toMatchObject({ role: 'admin', codePaused: true });
  f.change(person.member.id, 'planner', revision());
  expect(f.row(f.owner.credential, person.member.id)).toMatchObject({ planningOnly: true });
  expect(f.row(f.owner.credential, person.member.id)).not.toHaveProperty('codePaused');
  expect(setTeamMemberCodeAccess(f.store.db, person.member.id, true)).toBe(false);
  expect(f.may(person.credential, 'read_code')).toBe(false);
});

it('never pauses the owner or an unknown or removed member', () => {
  const f = fixture();
  expect(() => setTeamMemberCodeAccess(f.store.db, f.owner.owner.id, false)).toThrow('unavailable');
  expect(() => setTeamMemberCodeAccess(f.store.db, randomUUID(), false)).toThrow('unavailable');
  expect(f.may(f.owner.credential, 'start_agent')).toBe(true);
  const { id } = f.join('developer', 'Removed').member;
  revokeTeamMember(f.store.db, f.owner.credential, id);
  for (const allowed of [false, true]) expect(() => setTeamMemberCodeAccess(f.store.db, id, allowed)).toThrow('unavailable');
});

it('reports how a started run ended during a pause but starts nothing new', () => {
  const f = fixture();
  const person = f.join('developer', 'Person');
  f.grant(person.member.id, 'start_agent');
  const target = (runId: string) => ({ credential: person.credential, projectId: f.projectId, runId, deviceId: f.deviceId });
  const started = f.reserve(person.credential, 'Started');
  claimTeamMemberRun(f.store, target(started.id));
  const waiting = f.reserve(person.credential, 'Waiting');
  setTeamMemberCodeAccess(f.store.db, person.member.id, false);
  // A requested stop is not a terminal report. Even clients without codeHidden can see the stop.
  expect(teamMemberRunForCard(f.store.db, person.credential, f.projectId, started.cardId))
    .toMatchObject({ id: started.id, state: 'dispatching', stopRequestedAt: expect.any(String), codeHidden: true });
  expect(teamMemberRunForCard(f.store.db, f.owner.credential, f.projectId, waiting.cardId))
    .toMatchObject({ id: waiting.id, state: 'cancelled' });
  expect(() => f.reserve(person.credential, 'New')).toThrow('not permitted');
  expect(() => claimTeamMemberRun(f.store, target(waiting.id))).toThrow('not permitted');
  expect(reportTeamMemberRun(f.store, { ...target(started.id), state: 'running' }))
    .toMatchObject({ state: 'running', stopRequestedAt: expect.any(String) });
  expect(() => reportTeamMemberRun(f.store, { ...target(started.id), state: 'succeeded', exitCode: 0, changedPaths: ['src/a.ts'] }))
    .toThrow('stop-requested');
  expect(reportTeamMemberRun(f.store, { ...target(started.id), state: 'failed', stopped: true, changedPaths: ['src/a.ts'] }))
    .toMatchObject({ state: 'failed', stopRequestedAt: expect.any(String), changedPaths: [] });
  setTeamMemberCodeAccess(f.store.db, person.member.id, true);
  expect(claimTeamMemberRun(f.store, target(waiting.id)).claimed).toBe(false);
  // A role without start rights cannot report. That was already the case for every other role change.
  const other = f.join('developer', 'Other');
  f.grant(other.member.id, 'start_agent');
  const run = f.reserve(other.credential, 'Other');
  claimTeamMemberRun(f.store, { ...target(run.id), credential: other.credential });
  f.change(other.member.id, 'planner', 0);
  expect(() => reportTeamMemberRun(f.store, { ...target(run.id), credential: other.credential, state: 'running' })).toThrow('not permitted');
});

it('hides reported file paths without claiming that nothing changed', () => {
  const f = fixture();
  const person = f.join('developer', 'Person');
  const planner = f.join('planner', 'Planner');
  f.grant(person.member.id, 'start_agent');
  const run = f.reserve(person.credential);
  const target = { credential: person.credential, projectId: f.projectId, runId: run.id, deviceId: f.deviceId };
  claimTeamMemberRun(f.store, target);
  reportTeamMemberRun(f.store, { ...target, state: 'running' });
  reportTeamMemberRun(f.store, { ...target, state: 'succeeded', exitCode: 0, changedPaths: ['src/secret-name.ts'] });
  const seen = (credential: string) => teamMemberRunForCard(f.store.db, credential, f.projectId, run.cardId);
  expect(seen(person.credential)).toMatchObject({ changedPaths: ['src/secret-name.ts'] });
  expect(seen(person.credential)).not.toHaveProperty('codeHidden');
  expect(seen(planner.credential)).toMatchObject({ id: run.id, state: 'succeeded', changedPaths: [], codeHidden: true });
  expect(JSON.stringify(seen(planner.credential))).not.toContain('secret-name');
});

it('answers planning requests over HTTP and refuses every code view', async () => {
  const f = fixture();
  const coordinator = new TeamCoordinatorHttp(f.store);
  onTestFinished(() => coordinator.close());
  const base = await coordinator.start();
  const send = async (credential: string, path: string, body?: unknown) => {
    const response = await fetch(base + path, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      headers: { Authorization: 'Bearer ' + credential, ...(body ? { 'Content-Type': 'application/json' } : {}) } });
    return { status: response.status, value: await response.json() as Record<string, any> };
  };
  const project = '/v1/projects/' + f.projectId;
  const invited = await send(f.owner.credential, project + '/invitations', { role: 'planner' });
  expect(invited).toMatchObject({ status: 201, value: { projectId: f.projectId } });
  expect((await send(f.owner.credential, '/v1/workspace/invitations')).value.invitations)
    .toMatchObject([{ id: invited.value.inviteId, role: 'developer', planningOnly: true }]);
  expect((await send(f.owner.credential, project + '/invitations', { role: 'Planner' })).status).toBe(400);
  const planner = acceptTeamMemberInvite(f.store.db, invited.value.secret, 'Planner');
  const developer = f.join('developer', 'Developer');
  f.grant(developer.member.id, 'start_agent');
  const run = f.reserve(developer.credential);

  expect((await send(planner.credential, '/v1/workspace')).value).toMatchObject({ member: { role: 'developer', planningOnly: true },
    projects: [{ canReadCode: false, canEditDraft: true, canProposePlan: true, canStartAgent: false, canShareResult: false }] });
  const other = (await send(developer.credential, '/v1/workspace')).value;
  expect(other.projects[0]).toMatchObject({ canReadCode: true, canStartAgent: true });
  expect(other.member).not.toHaveProperty('planningOnly');

  for (const path of ['/board', '/members', '/whiteboard', '/plan-requests', '/manager/coordination', '/calendar/events'])
    expect([path, (await send(planner.credential, project + path)).status]).toEqual([path, 200]);
  const evidence = ['/design-proofs', '/live-preview', '/review-bases', `/member-runs/${run.id}/collisions`];
  for (const path of evidence) {
    expect([path, (await send(developer.credential, project + path)).status]).toEqual([path, 200]);
    expect([path, (await send(planner.credential, project + path)).status]).toEqual([path, 403]);
  }
  const status = { action: 'status', workspaceId: f.owner.workspaceId, memberId: planner.member.id, groupId: randomUUID(), revision: 1 };
  expect((await send(planner.credential, project + '/joint-results', status)).status).toBe(403);
  expect((await send(developer.credential, project + '/joint-results', { ...status, memberId: developer.member.id })).status).not.toBe(403);

  const changed = await send(f.owner.credential, `/v1/workspace/members/${developer.member.id}/role`,
    { role: 'planner', expectedRevision: 0, mutationId: randomUUID() });
  expect(changed).toEqual({ status: 200, value: { memberId: developer.member.id, role: 'planner', revision: 1, repeated: false } });
  expect((await send(developer.credential, project + '/design-proofs')).status).toBe(403);
});

it('offers no repository to a planning-only member and prepares no GitHub invitation for them', () => {
  const f = fixture();
  const person = f.join('developer', 'Person');
  const repo = { id: '4711', fullName: 'sample/game', ownerType: 'Organization', defaultBranch: 'main', visibility: 'private' } as const;
  const ask = (credential: string, change?: Parameters<typeof teamRepositories>[3]) =>
    teamRepositories(f.store.db, credential, f.projectId, change);
  ask(f.owner.credential, { action: 'save', repo, commit: 'a'.repeat(40), rules: '', privatePaths: [], expectedRevision: 0 });
  const reserve = (memberId: string) => ask(f.owner.credential, { action: 'reserve', repositoryId: repo.id, expectedRevision: 1,
    target: { memberId }, access: 'read', user: { login: 'sample-person', id: '42' }, key: randomUUID() });
  const planner = f.join('planner', 'Planner');
  expect(() => reserve(planner.member.id)).toThrow();
  const { key } = reserve(person.member.id).grants[0]!;
  ask(f.owner.credential, { action: 'finish', repositoryId: repo.id, key, status: 'invited', invitationId: '99' });
  expect(ask(person.credential).repositories).toHaveLength(1);
  f.change(person.member.id, 'planner', 0);
  expect(ask(person.credential)).toMatchObject({ repositories: [], grants: [] });
  // The access on GitHub still exists. Only the owner sees it and decides about it.
  expect(ask(f.owner.credential).grants).toMatchObject([{ memberId: person.member.id, status: 'invited' }]);
});

it('adds the planning tables to an existing team without touching its members', () => {
  const f = fixture();
  const person = f.join('developer', 'Person');
  f.grant(person.member.id, 'start_agent');
  f.store.db.exec(`DROP TABLE team_planning_role_commands; DROP TABLE team_planning_invites; DROP TABLE team_member_code_access`);
  f.reopen();
  expect(f.may(person.credential, 'start_agent')).toBe(true);
  expect(f.may(person.credential, 'read_code')).toBe(true);
  expect(f.join('planner', 'Planner').member.role).toBe('developer');
});
