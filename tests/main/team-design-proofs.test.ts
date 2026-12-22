import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { decideDesignGuide } from '../../src/main/design-guide';
import { DesignProofCollector } from '../../src/main/design-proofs';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { TeamProofPreview } from '../../src/main/team-proof-preview';
import { TeamLocalService } from '../../src/main/team-local-service';
import { changeSharedProof, listSharedProofs, pruneDesignProofs, readSharedProof } from '../../src/main/team-design-proofs';
import { PROOF_DENIED, PROOF_MAX, PROOF_TTL, PROOF_UNAVAILABLE } from '../../src/shared/team-design-proofs';
import { setTeamMemberCodeAccess } from '../../src/main/team-code-access';
import { acceptTeamMemberInvite, claimTeamMemberRun, createTeamWorkspace, createTeamMemberInvite, reportTeamMemberRun,
  reserveTeamMemberRun, revokeTeamMember, setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';

const picture = Buffer.alloc(480 * 300 * 3, 21).toString('base64');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString(), shouldReEncrypt: false }),
};

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-proof-'));
  const git = (args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true });
  git(['init', '-q']);
  git(['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '--allow-empty', '-qm', 'base']);
  const server = new StudioStore(join(root, 'server.sqlite'));
  const device = new StudioStore(join(root, 'device.sqlite'));
  const projectId = server.createProject({ name: 'Synthetic', path: root }).id;
  const card = server.createCard({ projectId, title: 'Build a dispenser', columnId: server.snapshot(projectId).columns[0]!.id });
  const owner = createTeamWorkspace(server.db, { workspaceName: 'Synthetic', projectId, ownerName: 'Owner' });
  const { workspaceId } = owner;
  const member = acceptTeamMemberInvite(server.db,
    createTeamMemberInvite(server.db, owner.credential, workspaceId, 'developer').secret, 'Member');
  const scope = { projectId, workspaceId, expectedMemberId: member.member.id };
  const ownerScope = { ...scope, expectedMemberId: owner.owner.id };
  const deviceId = randomUUID();
  const grant = (allowed: boolean) => setTeamCapabilityGrant(server.db, owner.credential, projectId, member.member.id, 'share_result', allowed);
  setTeamCapabilityGrant(server.db, owner.credential, projectId, member.member.id, 'start_agent', true);
  grant(true);
  const draft = { text: 'Readable labels', requestScreenshot: true, allowOwnerReview: true };
  decideDesignGuide(server, { ...scope, expectedRevision: 0, action: 'save', draft });
  decideDesignGuide(server, { ...scope, expectedRevision: 1, action: 'approve' });
  const finish = (succeeded = true) => {
    const actor = { credential: member.credential, projectId, deviceId };
    const run = reserveTeamMemberRun(server, { ...actor, mutationId: randomUUID(), expectedRevision: 0, cardId: card.id }).run;
    const claim = { ...actor, runId: run.id };
    claimTeamMemberRun(server, claim);
    reportTeamMemberRun(server, { ...claim, state: 'running' });
    reportTeamMemberRun(server, { ...claim, state: succeeded ? 'succeeded' : 'failed', exitCode: succeeded ? 0 : 1 });
    return { ...scope, action: 'share' as const, runId: run.id, deviceId, cardId: card.id, revision: 2, picture };
  };
  return { root, server, device, member, owner, scope, ownerScope, projectId, card, grant, finish,
    close() { server.close(); device.close(); rmSync(root, { force: true, recursive: true }); } };
}

it('keeps the preview local and sends the reviewed pixels once to the authenticated owner over HTTP', async () => {
  const f = fixture();
  const service = new TeamCoordinatorHttp(f.server);
  try {
    const coordinatorUrl = await service.start();
    const client = async (id: string, credential: string, role: 'owner' | 'developer') => {
      const dir = join(f.root, id);
      mkdirSync(dir);
      const connections = new TeamConnectionStore(dir, secure);
      await connections.save({ workspaceId: f.scope.workspaceId, coordinatorUrl, displayName: role, memberId: id, credential, role });
      return new TeamRemoteClient(connections, new TeamJoinAttemptStore(dir, secure));
    };
    const sender = await client(f.member.member.id, f.member.credential, 'developer');
    const reviewer = await client(f.owner.owner.id, f.owner.credential, 'owner');
    const command = f.finish();
    const key = { ...f.scope, runId: command.runId };
    const collector = new DesignProofCollector(f.device, bytes => bytes);
    const path = collector.create({ id: command.runId, projectId: f.projectId, cardId: f.card.id,
      cardTitle: f.card.title, revision: 2, team: { workspaceId: f.scope.workspaceId, memberId: f.member.member.id } });
    writeFileSync(path, png); collector.finish(command.runId, true);
    const preview = new TeamProofPreview(f.device.db, sender, () => command.deviceId, bytes => {
      expect(bytes.equals(png)).toBe(true);
      return picture;
    });
    const first = await preview.preview(key);
    expect(first.picture === picture).toBe(true);
    preview.cancel(first.token);
    await expect(preview.publish(first.token)).rejects.toThrow(PROOF_UNAVAILABLE);
    await expect(preview.preview({ ...key, expectedMemberId: f.owner.owner.id })).rejects.toThrow(PROOF_DENIED);
    const switched = await preview.preview(key);
    const accounts = new TeamConnectionStore(join(f.root, f.member.member.id), secure);
    const original = (await accounts.get(f.scope.workspaceId))!;
    await accounts.save({ ...original, credential: f.owner.credential, memberId: f.owner.owner.id, role: 'owner' });
    await expect(preview.publish(switched.token)).rejects.toThrow();
    await accounts.save(original);
    const blocked = await preview.preview(key);
    f.grant(false);
    await expect(preview.publish(blocked.token)).rejects.toThrow(PROOF_DENIED);
    f.grant(true);
    expect((await reviewer.sharedProofs(f.ownerScope)).items).toHaveLength(0);
    const approved = await preview.preview(key);
    const list = await preview.publish(approved.token);
    expect(list.items).toMatchObject([{ runId: key.runId, memberId: f.member.member.id, cardTitle: f.card.title, revision: 2 }]);
    expect(list.items[0]).not.toHaveProperty('picture');
    await expect(preview.publish(approved.token)).rejects.toThrow(PROOF_UNAVAILABLE);
    await expect(sender.sharedProofImage(key)).rejects.toThrow(PROOF_DENIED);
    const ownerKey = { ...f.ownerScope, runId: key.runId };
    expect((await reviewer.sharedProofImage(ownerKey)).picture === picture).toBe(true);
    expect((await preview.remove(key)).items).toHaveLength(0);
    await expect(reviewer.sharedProofImage(ownerKey)).rejects.toThrow(PROOF_UNAVAILABLE);
    await expect(sender.sharedProofs(f.scope, command)).rejects.toThrow(PROOF_UNAVAILABLE);
    await expect(sender.sharedProofs(f.scope, { ...command, picture: 'not pixels' })).rejects.toThrow('Teamserver');
  } finally { await service.close(); f.close(); }
}, 30_000);

it('checks run success, card, actor, device, access, rule version, retention and amount independently of the client', () => {
  const f = fixture();
  try {
    const upload = (cmd: ReturnType<typeof f.finish>) => changeSharedProof(f.server, f.member.credential, f.projectId, cmd, Date.now());
    const read = (runId: string) => readSharedProof(f.server, f.owner.credential, f.projectId, runId, Date.now());
    const list = () => listSharedProofs(f.server, f.owner.credential, f.projectId, Date.now());
    const failed = f.finish(false);
    expect(() => upload(failed)).toThrow(PROOF_UNAVAILABLE);
    const command = f.finish();
    for (const change of [{ runId: randomUUID() }, { deviceId: randomUUID() }, { revision: 3 }, { cardId: randomUUID() }])
      expect(() => upload({ ...command, ...change })).toThrow(PROOF_UNAVAILABLE);
    expect(() => upload({ ...command, picture: picture.slice(1) + '=' })).toThrow('Invalid');
    expect(() => upload({ ...command, expectedMemberId: f.owner.owner.id })).toThrow('not permitted');
    expect(() => changeSharedProof(f.server, f.owner.credential, f.projectId,
      { ...command, expectedMemberId: f.owner.owner.id }, Date.now())).toThrow(PROOF_UNAVAILABLE);
    upload(command);
    f.grant(false);
    f.grant(true);
    expect(() => read(command.runId)).toThrow(PROOF_UNAVAILABLE);
    expect(() => upload(command)).toThrow(PROOF_UNAVAILABLE);
    const next = f.finish();
    upload(next);
    setTeamProjectAccess(f.server.db, f.owner.credential, f.projectId, f.member.member.id, 'none');
    setTeamProjectAccess(f.server.db, f.owner.credential, f.projectId, f.member.member.id, 'edit');
    expect(() => read(next.runId)).toThrow(PROOF_UNAVAILABLE);
    const oldest = f.finish();
    upload(oldest);
    for (let i = 0; i < PROOF_MAX; i++) upload(f.finish());
    expect(list().items).toHaveLength(PROOF_MAX);
    expect(() => read(oldest.runId)).toThrow(PROOF_UNAVAILABLE);
    const runId = list().items[0]!.runId;
    expect(() => readSharedProof(f.server, f.owner.credential, f.projectId, runId, Date.now() + PROOF_TTL)).toThrow(PROOF_UNAVAILABLE);
    changeSharedProof(f.server, f.owner.credential, f.projectId, { ...f.ownerScope, runId, action: 'remove' }, Date.now());
    expect(() => read(runId)).toThrow(PROOF_UNAVAILABLE);
    decideDesignGuide(f.server, { ...f.scope, expectedRevision: 2, action: 'revoke' });
    expect(list().items).toEqual([]);
    expect(f.server.db.prepare('SELECT 1 FROM shared_design_proofs WHERE rgb IS NOT NULL').get()).toBeUndefined();
    pruneDesignProofs(f.server.db, Date.now() + PROOF_TTL);
    expect(f.server.db.prepare('SELECT 1 FROM shared_design_proofs').get()).toBeUndefined();
  } finally { f.close(); }
}, 60_000);

it('allows a verified local owner to read only confirmed current shares without starting the coordinator', async () => {
  const f = fixture();
  const connections = new TeamConnectionStore(f.root, secure);
  const host = new TeamLocalService(f.server, connections);
  const start = vi.spyOn(TeamCoordinatorHttp.prototype, 'start').mockRejectedValue(new Error('unexpected coordinator start'));
  try {
    const saved = { workspaceId: f.scope.workspaceId, memberId: f.owner.owner.id, credential: f.owner.credential,
      displayName: 'Owner', role: 'owner' as const, coordinatorUrl: 'http://127.0.0.1:48213' };
    const scope = { projectId: f.projectId, workspaceId: f.scope.workspaceId };
    const command = f.finish();
    const key = { ...f.ownerScope, runId: command.runId, revision: command.revision };
    await expect(host.hostedDesignProofs(scope)).rejects.toThrow(PROOF_DENIED);
    await connections.save(saved);
    expect((await host.hostedDesignProofs(scope)).items).toHaveLength(0);
    await expect(host.hostedDesignProofImage(key)).rejects.toThrow(PROOF_UNAVAILABLE);
    changeSharedProof(f.server, f.member.credential, f.projectId, command, Date.now());
    const list = await host.hostedDesignProofs(scope);
    expect(list).toMatchObject({ ...f.ownerScope, owner: true, canShare: false, approvedRevision: 2,
      items: [{ runId: key.runId, memberId: f.member.member.id, cardId: f.card.id, revision: 2 }] });
    expect(list.items[0]).not.toHaveProperty('picture');
    expect((await host.hostedDesignProofImage(key)).picture === picture).toBe(true);
    await expect(host.hostedDesignProofImage({ ...key, revision: 3 })).rejects.toThrow(PROOF_UNAVAILABLE);
    await expect(host.hostedDesignProofImage({ ...key, runId: randomUUID() })).rejects.toThrow(PROOF_UNAVAILABLE);
    await expect(host.hostedDesignProofImage({ ...key, expectedMemberId: f.member.member.id })).rejects.toThrow(PROOF_DENIED);
    for (const other of [{ workspaceId: randomUUID() }, { projectId: randomUUID() }]) {
      await expect(host.hostedDesignProofs({ ...scope, ...other })).rejects.toThrow(PROOF_DENIED);
      await expect(host.hostedDesignProofImage({ ...key, ...other })).rejects.toThrow(PROOF_DENIED);
    }
    // A saved role label alone cannot authorize an actual member credential.
    await connections.save({ ...saved, memberId: f.member.member.id, credential: f.member.credential });
    await expect(host.hostedDesignProofs(scope)).rejects.toThrow(PROOF_DENIED);
    await expect(host.hostedDesignProofImage(key)).rejects.toThrow(PROOF_DENIED);
    await connections.save(saved);
    f.grant(false);
    await expect(host.hostedDesignProofImage(key)).rejects.toThrow(PROOF_UNAVAILABLE);
    f.grant(true);
    const next = f.finish();
    changeSharedProof(f.server, f.member.credential, f.projectId, next, Date.now());
    decideDesignGuide(f.server, { ...scope, expectedRevision: 2, action: 'revoke' });
    expect((await host.hostedDesignProofs(scope)).items).toHaveLength(0);
    await expect(host.hostedDesignProofImage({ ...key, runId: next.runId })).rejects.toThrow(PROOF_UNAVAILABLE);
    expect(start).not.toHaveBeenCalled();
  } finally { start.mockRestore(); await host.close(); f.close(); }
}, 60_000);

it.each<[string, (f: ReturnType<typeof fixture>) => void]>([
  ['membership revocation', f => revokeTeamMember(f.server.db, f.owner.credential, f.member.member.id)],
  ['a pause of code access, even after it was restored', f => {
    setTeamMemberCodeAccess(f.server.db, f.member.member.id, false);
    setTeamMemberCodeAccess(f.server.db, f.member.member.id, true);
  }],
])('destroys shared images on %s', (_name, withdraw) => {
  const f = fixture();
  try {
    const command = f.finish();
    changeSharedProof(f.server, f.member.credential, f.projectId, command, Date.now());
    withdraw(f);
    expect(f.server.db.prepare('SELECT 1 FROM shared_design_proofs WHERE rgb IS NOT NULL').get()).toBeUndefined();
  } finally { f.close(); }
}, 20_000);
