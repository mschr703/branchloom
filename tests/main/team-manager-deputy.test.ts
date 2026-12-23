import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace, claimHostedTeamInvite } from '../../src/main/team-hosted-accounts';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { authenticateTeamMember, changeTeamMemberRole, createTeamMemberInvite, setTeamProjectAccess } from '../../src/main/team-workspace';
import { DeviceManagerService } from '../../src/main/device-manager';
import { prepareStagedCoordinatorCopy } from '../../src/main/team-coordinator-backup';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import type { runDeviceManager } from '../../src/main/device-manager-cli';

async function fixture() {
  const dataDirectory = mkdtempSync(join(tmpdir(), 'branchloom-deputy-'));
  const serverStore = new StudioStore(join(dataDirectory, 'team.sqlite'));
  const db = serverStore.db;
  const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(serverStore, {
    dataDirectory, workspaceName: 'Synthetic', projectName: 'Example', ownerName: 'Owner' });
  const credential = readFileSync(credentialFile, 'utf8').trim();
  const ownerId = authenticateTeamMember(db, credential).id;
  let now = Date.now();
  const server = new TeamCoordinatorHttp(serverStore, undefined, () => now, undefined, null, true);
  const coordinatorUrl = await server.start();
  const origin = 'https://synthetic.example';
  const locals: StudioStore[] = [];
  onTestFinished(async () => {
    await server.close();
    for (const local of locals) local.close();
    serverStore.close();
    rmSync(dataDirectory, { recursive: true, force: true, maxRetries: 3 });
  });
  const device = (memberId: string, token: string, role: 'owner' | 'admin' | 'developer') => {
    const scope = { projectId, workspaceId, memberId };
    const contact = { workspaceId, memberId, credential: token, role, displayName: role };
    const remote = new TeamRemoteClient({ get: async () => ({ ...contact, coordinatorUrl }) } as unknown as TeamConnectionStore,
      {} as TeamJoinAttemptStore);
    const client = { get: async () => ({ ...contact, coordinatorUrl: origin + '/cloud' }) };
    const local = new StudioStore(':memory:');
    locals.push(local);
    const run = vi.fn<typeof runDeviceManager>().mockResolvedValue({
      answer: 'Die Planung ist offen.', references: [], proposals: [],
    });
    const review = vi.fn<typeof import('../../src/main/team-manager-specialist-cli').runTeamSpecialist>();
    const create = () => new DeviceManagerService(local, client, remote, origin, run, 'win32', review);
    return { scope, remote, local, service: create(), create, run, review, token };
  };
  function joinTeam(role: 'admin' | 'developer', displayName: string) {
    const token = randomBytes(32).toString('base64url');
    const inviteSecret = createTeamMemberInvite(db, credential, workspaceId, role).secret;
    const { member } = claimHostedTeamInvite(db, { inviteSecret, requestId: randomUUID(), credential: token, displayName });
    return device(member.id, token, role);
  }
  const owner = device(ownerId, credential, 'owner');
  const admin = joinTeam('admin', 'Deputy');
  const offer = { ...owner.scope, action: 'offer' as const, expectedRevision: 0,
    deputyId: admin.scope.memberId, expectedRoleRevision: 0, hours: 24 as const };
  const propose = () => owner.service.deputy(owner.scope, offer);
  const accept = async () => {
    const pending = await propose();
    const change = { ...admin.scope, expectedRevision: pending.revision, assignmentId: pending.assignment!.id, action: 'accept' as const };
    return admin.service.deputy(admin.scope, change);
  };
  const enable = async () => {
    const current = await admin.service.settings(admin.scope);
    await admin.service.save({ ...admin.scope, agentId: current.profiles[0]!.id, expectedRevision: current.revision,
      assignmentId: current.deputy!.id, assignmentRevision: current.assignmentRevision });
    const question = 'Was ist offen?';
    const preview = await admin.service.preview({ ...admin.scope, question });
    return { ...admin.scope, question, confirmed: true as const, approval: preview.approval };
  };
  return { owner, admin, offer, propose, accept, enable, db, credential, projectId, device, joinTeam, serverStore, coordinatorUrl,
    expire: () => { now += 86_400_001; } };
}

it.each(['withdraw', 'expiry', 'move'])('keeps deputy consultations manual and revokes existing previews on %s', async mode => {
  const { ReviewSkillsService } = await import('../../src/main/review-skills');
  const f = await fixture();
  const accepted = await f.accept();
  await f.enable();
  const { service, scope, local, remote } = f.admin;
  const viewId = randomUUID();
  const settings = await service.settings(scope);
  const profile = local.agents().find(agent => agent.id === settings.agentId)!;
  const agent = local.saveAgent({ ...profile, id: undefined, name: 'Design', role: 'design' });
  const skills = new ReviewSkillsService(local, remote, () => service.cancelProject(scope.projectId), fetch, target => service.settings(target));
  await skills.handle({ action: 'reviewer', role: 'design', revision: 0, projectId: scope.projectId,
    team: { workspaceId: scope.workspaceId, expectedMemberId: scope.memberId }, assignmentId: accepted.assignment!.id,
    assignmentRevision: accepted.revision, managerId: profile.id, managerRevision: settings.revision, agentId: agent.id });
  const inspect = await service.followup({ ...scope, viewId, action: 'inspect' }, () => true);
  expect(inspect).toMatchObject({ assignmentId: accepted.assignment!.id, assignmentRevision: accepted.revision,
    profiles: [{ name: 'Design', role: 'design' }] });
  expect(inspect!.approval).toBeUndefined();
  expect(inspect!.delegation).toBeUndefined();
  expect(inspect!.profiles[0]).not.toHaveProperty('guidance');
  await expect(service.save({ ...scope, expectedRevision: settings.revision, agentId: profile.id,
    assignmentId: accepted.assignment!.id, assignmentRevision: accepted.revision, delegation: { confirmed: true,
      revision: 0, policy: { actions: ['handoff'], roles: ['design'], calls: 1, seconds: 60, repeats: 0 } } }))
    .rejects.toThrow('DEVICE_MANAGER_DENIED');
  await expect(service.followup({ ...scope, viewId, action: 'arm', minutes: 15, role: 'design',
    approval: randomUUID(), attempts: 1, confirmed: true }, () => true)).rejects.toThrow();
  const question = 'Was ist offen?';
  const manual = await service.preview({ ...scope, question });
  if (mode === 'expiry') f.expire();
  if (mode === 'withdraw') await f.owner.service.deputy(f.owner.scope, { ...f.owner.scope,
    action: 'end', assignmentId: accepted.assignment!.id, expectedRevision: accepted.revision });
  if (mode === 'move') {
    const other = f.device(scope.memberId, f.admin.token, 'admin');
    await other.service.deputy(scope, { ...scope, action: 'accept', assignmentId: accepted.assignment!.id,
      expectedRevision: accepted.revision });
  }
  await expect(service.followup({ ...scope, viewId, action: 'inspect' }, () => true)).rejects.toThrow();
  await expect(service.start({ ...scope, question, confirmed: true, approval: manual.approval })).rejects.toThrow();
  expect(f.admin.review).not.toHaveBeenCalled();
  expect(f.admin.run).not.toHaveBeenCalled();
});

it.each(['backup', 'restore'] as const)('ends pending offers and device acceptances in a staged %s copy', async phase => {
  const f = await fixture();
  const pending = await f.propose();
  const old = { ...f.admin.scope, action: 'accept' as const, expectedRevision: pending.revision, assignmentId: pending.assignment!.id };
  prepareStagedCoordinatorCopy(f.db, phase);
  const status = await f.owner.service.deputy(f.owner.scope);
  expect(status.assignment).toBeNull();
  expect(status.revision).toBeGreaterThan(pending.revision);
  await expect(f.admin.service.deputy(f.admin.scope, old)).rejects.toThrow();
  const next = await f.owner.service.deputy(f.owner.scope, { ...f.offer, expectedRevision: status.revision });
  const grant = await f.admin.service.deputy(f.admin.scope, { ...old, assignmentId: next.assignment!.id, expectedRevision: next.revision });
  expect(grant.acceptedHere).toBe(true);
  const approval = await f.enable();
  prepareStagedCoordinatorCopy(f.db, phase);
  expect((await f.admin.create().deputy(f.admin.scope)).acceptedHere).toBe(false);
  await expect(f.admin.create().settings(f.admin.scope)).rejects.toThrow('DENIED');
  await expect(f.admin.service.start(approval)).rejects.toThrow();
  expect(f.admin.run).not.toHaveBeenCalled();
  const current = await f.owner.service.deputy(f.owner.scope);
  expect(current.assignment).toBeNull();
  expect(current.revision).toBeGreaterThan(grant.revision);
  const replacement = await f.owner.service.deputy(f.owner.scope, { ...f.offer, expectedRevision: current.revision });
  expect(replacement.assignment!.id).not.toBe(next.assignment!.id);
  await f.admin.service.deputy(f.admin.scope, { ...old, assignmentId: replacement.assignment!.id, expectedRevision: replacement.revision });
  expect((await f.admin.service.settings(f.admin.scope)).agentId).toBeNull();
});

it('requires a current active project admin, explicit local acceptance and a separately selected local profile', async () => {
  const { owner, admin, offer, propose, enable, device, joinTeam } = await fixture();
  const developer = joinTeam('developer', 'Other');
  await expect(owner.remote.teamManagerDeputy(owner.scope, { ...offer, deputyId: developer.scope.memberId })).rejects.toMatchObject({ status: 403 });
  await expect(owner.remote.teamManagerDeputy(owner.scope, { ...offer, expectedRoleRevision: 2 })).rejects.toThrow('Team data changed');
  await expect(admin.service.settings(admin.scope)).rejects.toThrow('DENIED');
  const pending = await propose();
  expect(pending).toMatchObject({ acceptedHere: false, revision: 1, assignment: { ownerName: 'Owner', deputyName: 'Deputy', active: false } });
  await expect(propose()).rejects.toThrow('Team data changed');
  await expect(admin.service.settings(admin.scope)).rejects.toThrow('DENIED');
  const other = joinTeam('admin', 'Third');
  expect((await other.remote.teamManagerDeputy(other.scope)).assignment).toBeNull();
  const accept = { action: 'accept' as const, assignmentId: pending.assignment!.id, expectedRevision: 1 };
  await expect(owner.remote.teamManagerDeputy(owner.scope, { ...owner.scope, ...accept })).rejects.toMatchObject({ status: 403 });
  const accepted = await admin.service.deputy(admin.scope, { ...admin.scope, ...accept });
  expect(accepted).toMatchObject({ acceptedHere: true, revision: 2, assignment: { active: true } });
  expect(await admin.service.settings(admin.scope)).toMatchObject({ agentId: null, deputy: { ownerName: 'Owner' } });
  await expect(admin.service.preview({ ...admin.scope, question: 'Noch offen?' })).rejects.toThrow('PROFILE');
  const input = await enable();
  expect(admin.run).not.toHaveBeenCalled();
  await expect(admin.service.start(input)).resolves.toMatchObject({ attempts: 1 });
  expect(owner.run).not.toHaveBeenCalled();
  expect((await owner.service.settings(owner.scope)).agentId).toBeNull();
  expect((await admin.create().settings(admin.scope)).agentId).toBeTruthy();
  const another = device(admin.scope.memberId, admin.token, 'admin');
  await expect(another.service.settings(admin.scope)).rejects.toThrow('DENIED');
  const moved = await another.service.deputy(admin.scope, { ...admin.scope, ...accept, expectedRevision: 2 });
  expect(moved.acceptedHere).toBe(true);
  expect((await another.service.settings(admin.scope)).agentId).toBeNull();
  await expect(admin.service.settings(admin.scope)).rejects.toThrow('DENIED');
});

it('cannot save an old profile choice after moving away and back or starting a new appointment at the same profile revision', async () => {
  const { accept, admin, owner, device, offer } = await fixture();
  const first = await accept();
  const firstLocal = await admin.service.settings(admin.scope);
  expect(firstLocal).toMatchObject({ agentId: null, revision: 0, assignmentRevision: first.revision });
  const choice = { ...admin.scope, agentId: firstLocal.profiles[0]!.id, expectedRevision: firstLocal.revision };
  await expect(admin.service.save(choice)).rejects.toThrow('CHANGED');
  const stale = { ...choice, assignmentId: first.assignment!.id, assignmentRevision: firstLocal.assignmentRevision };
  const other = device(admin.scope.memberId, admin.token, 'admin');
  const take = { ...admin.scope, action: 'accept' as const, assignmentId: first.assignment!.id };
  const moved = await other.service.deputy(other.scope, { ...take, expectedRevision: first.revision });
  const back = await admin.service.deputy(admin.scope, { ...take, expectedRevision: moved.revision });
  expect(back.assignment?.id).toBe(first.assignment!.id);
  await expect(admin.service.save(stale)).rejects.toThrow('CHANGED');
  expect(await admin.service.settings(admin.scope)).toMatchObject({ agentId: null, revision: 0, assignmentRevision: back.revision });
  const ended = await owner.service.deputy(owner.scope, { ...owner.scope, action: 'end',
    assignmentId: first.assignment!.id, expectedRevision: back.revision });
  const next = await owner.service.deputy(owner.scope, { ...offer, expectedRevision: ended.revision });
  const active = await admin.service.deputy(admin.scope, { ...take, assignmentId: next.assignment!.id, expectedRevision: next.revision });
  expect(active.assignment!.id).not.toBe(first.assignment!.id);
  await expect(admin.service.save({ ...stale, assignmentRevision: active.revision })).rejects.toThrow('CHANGED');
  expect(await admin.service.settings(admin.scope)).toMatchObject({ agentId: null, revision: 0 });
  await expect(admin.service.save({ ...choice, assignmentId: active.assignment!.id, assignmentRevision: active.revision }))
    .resolves.toMatchObject({ agentId: choice.agentId, revision: 1 });
  expect(admin.run).not.toHaveBeenCalled();
});

it.each(['expire', 'revoke', 'project', 'role', 'account'] as const)('never revives a delegated preview after %s', async mode => {
  const f = await fixture();
  const { owner, admin, db, credential, projectId } = f;
  const assignment = await f.accept();
  const input = await f.enable();
  const memberId = admin.scope.memberId;
  if (mode === 'expire') f.expire();
  if (mode === 'revoke') await owner.service.deputy(owner.scope, { ...owner.scope, action: 'end',
    expectedRevision: assignment.revision, assignmentId: assignment.assignment!.id });
  if (mode === 'project') {
    setTeamProjectAccess(db, credential, projectId, memberId, 'read');
    setTeamProjectAccess(db, credential, projectId, memberId, 'edit');
  }
  if (mode === 'role') {
    changeTeamMemberRole(db, { credential, memberId, role: 'editor', expectedRevision: 0, mutationId: randomUUID() });
    changeTeamMemberRole(db, { credential, memberId, role: 'admin', expectedRevision: 1, mutationId: randomUUID() });
  }
  if (mode === 'account') {
    const set = db.prepare('UPDATE hosted_accounts SET disabled_at=? WHERE id=(SELECT hosted_account_id FROM team_members WHERE id=?)');
    set.run(new Date().toISOString(), memberId);
    set.run(null, memberId);
  }
  await expect(admin.service.start(input)).rejects.toThrow('DENIED');
  expect(admin.run).not.toHaveBeenCalled();
  expect((await owner.service.deputy(owner.scope)).assignment).toBeNull();
});

it('reads approved descriptions as the accepted deputy, and only until the appointment ends', async () => {
  const f = await fixture();
  const { admin, serverStore, projectId } = f;
  const columnId = serverStore.snapshot(projectId).columns[0]!.id;
  serverStore.createCard({ projectId, columnId, title: 'Getränkeautomat', description: 'Eine Dose kostet 2 Euro.' });
  serverStore.createCard({ projectId, columnId, title: 'Fahrplan', description: 'Der Fahrplan hängt am Gleis.' });
  await f.accept();
  await f.enable();
  const question = 'Was kostet eine Dose am Getränkeautomaten?', input = { ...admin.scope, question, descriptions: true as const };
  const preview = await admin.service.preview(input);
  const number = preview.cards.find(card => card.title === 'Getränkeautomat')!.number;
  expect(preview.descriptions).toEqual([{ number, state: 'complete', text: 'Eine Dose kostet 2 Euro.' }]);
  admin.run.mockResolvedValue({ answer: 'Laut „Getränkeautomat“ kostet eine Dose 2 Euro.', references: [number], proposals: [] });
  const reply = await admin.service.start({ ...input, confirmed: true, approval: preview.approval });
  expect(reply).toMatchObject({ answer: 'Laut „Getränkeautomat“ kostet eine Dose 2 Euro.', usesDescriptions: true });
  const read = admin.remote.cardBrief.bind(admin.remote);
  const late = vi.spyOn(admin.remote, 'cardBrief').mockImplementation(async request => {
    const brief = await read(request);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 86_400_001 });
    onTestFinished(() => { vi.useRealTimers(); });
    return brief;
  });
  await expect(admin.service.preview(input)).rejects.toThrow('DENIED');
  expect(late).toHaveBeenCalledOnce();
});

it('discards the answer on server withdrawal during execution', async () => {
  const { accept, enable, admin, owner } = await fixture();
  const assignment = await accept();
  const input = await enable();
  admin.run.mockImplementationOnce(async () => {
    await owner.service.deputy(owner.scope, { ...owner.scope, action: 'end', expectedRevision: assignment.revision,
      assignmentId: assignment.assignment!.id });
    return { answer: 'Die Planung ist offen.', references: [], proposals: [] };
  });
  await expect(admin.service.start(input)).rejects.toThrow('DENIED');
  expect(admin.run).toHaveBeenCalledTimes(1);
});

it('lets only a currently accepted deputy answer the exact public question without a profile or model', async () => {
  const f = await fixture();
  const author = f.joinTeam('developer', 'Question');
  const question = () => postTeamProjectMessage(f.serverStore, { credential: author.token, projectId: f.projectId,
    mutationId: randomUUID(), body: '@Manager Wie testen wir das HUD?' }).message;
  const source = question();
  const scope = { projectId: f.projectId, workspaceId: f.owner.scope.workspaceId, expectedMemberId: f.admin.scope.memberId };
  const owner = { ...scope, expectedMemberId: f.owner.scope.memberId };
  await expect(f.admin.remote.listManagerQuestions(scope, f.admin.service)).rejects.toMatchObject({ status: 403 });
  const grant = await f.accept();
  const assignment = { assignmentId: grant.assignment!.id, assignmentRevision: grant.revision };
  const active = { ...scope, ...assignment };
  const { items } = await f.admin.remote.listManagerQuestions(active, f.admin.service);
  expect(items[0]!.source.id).toBe(source.id);
  const post = { sourceMessageId: source.id, sourceDigest: items[0]!.sourceDigest, topicCardId: null,
    mutationId: randomUUID(), body: 'Bitte mobil prüfen.' };
  const another = f.device(f.admin.scope.memberId, f.admin.token, 'admin');
  await expect(another.remote.answerManagerQuestion({ ...active, ...post }, another.service)).rejects.toThrow();
  const direct = (value: object) => fetch(f.coordinatorUrl + '/v1/projects/' + f.projectId + '/discussion/manager-questions',
    { method: 'POST', headers: { Authorization: 'Bearer ' + f.admin.token, 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
  expect((await direct(post)).status).toBe(403);
  expect((await direct({ ...post, ...assignment, assignmentRevision: 1 })).status).toBe(403);
  const result = await f.admin.remote.answerManagerQuestion({ ...active, ...post }, f.admin.service);
  expect(result.message).toMatchObject({ managerQuestionId: source.id, authorId: scope.expectedMemberId });
  await expect(f.owner.remote.answerManagerQuestion({ ...owner, ...post, mutationId: randomUUID() }, f.owner.service))
    .rejects.toThrow('TEAM_QUESTION_CHANGED');
  expect((await f.owner.remote.listManagerQuestions({ ...owner, source: source.id }, f.owner.service)).items[0]!.answer)
    .toEqual(result.message);
  const next = question();
  const task = (await f.admin.remote.listManagerQuestions(active, f.admin.service)).items[0]!;
  const late = { ...assignment, ...post, sourceMessageId: next.id, sourceDigest: task.sourceDigest, mutationId: randomUUID() };
  await another.service.deputy(f.admin.scope, { ...f.admin.scope, action: 'accept', assignmentId: assignment.assignmentId,
    expectedRevision: grant.revision });
  await expect(f.admin.remote.listManagerQuestions(active, f.admin.service)).rejects.toThrow();
  expect((await direct(late)).status).toBe(403);
  f.expire();
  expect((await direct({ ...late, assignmentRevision: grant.revision + 1 })).status).toBe(403);
  expect(f.db.prepare('SELECT COUNT(*) FROM team_project_messages WHERE manager_question_id IS NOT NULL').pluck().get()).toBe(1);
  expect(f.admin.run).not.toHaveBeenCalled();
  expect(f.admin.review).not.toHaveBeenCalled();
  expect(f.owner.run).not.toHaveBeenCalled();
});
