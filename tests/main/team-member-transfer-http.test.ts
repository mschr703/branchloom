import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { acceptTeamMemberInvite, claimTeamMemberRun, createTeamMemberInvite,
  createTeamWorkspace, reportTeamMemberRun, reserveTeamMemberRun,
  revokeTeamMember, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { MemberTransferManifest } from '../../src/main/team-member-transfer-store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-transfer-http-'));
  roots.push(root);
  const git = (args: string[]) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(String(result.stderr));
    return result.stdout.trim();
  };
  git(['init', '-q']);
  git(['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '--allow-empty', '-qm', 'base']);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const column = store.snapshot(project.id).columns[0]!;
  const card = store.createCard({ projectId: project.id, columnId: column.id,
    title: 'Synthetic task', description: 'Use sample data.' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
    projectId: project.id, ownerName: 'Owner' });
  const member = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret,
    'Runner');
  const other = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret,
    'Observer');
  setTeamCapabilityGrant(store.db, owner.credential, project.id, member.member.id, 'start_agent', true);
  const deviceId = randomUUID();
  const run = reserveTeamMemberRun(store, { credential: member.credential, projectId: project.id,
    cardId: card.id, deviceId, expectedRevision: 0, mutationId: randomUUID() }).run;
  claimTeamMemberRun(store, { credential: member.credential, projectId: project.id, runId: run.id, deviceId });
  reportTeamMemberRun(store, { credential: member.credential, projectId: project.id,
    runId: run.id, deviceId, state: 'succeeded', exitCode: 0, changedPaths: ['src/view.ts'] });
  const bytes = Buffer.from('SYNTHETIC-BUNDLE-CONTENT');
  const manifest: MemberTransferManifest = { protocolVersion: 1, transferId: randomUUID(),
    workspaceId: owner.workspaceId, projectId: project.id, cardId: card.id,
    runId: run.id, memberId: member.member.id, deviceId, baseCommit: run.baseCommit,
    headCommit: 'a'.repeat(40), bundleBytes: bytes.length,
    bundleSha256: createHash('sha256').update(bytes).digest('hex'),
    changedPaths: ['src/view.ts'], createdAt: new Date().toISOString() };
  const coordinator = new TeamCoordinatorHttp(store);
  const header = (value: MemberTransferManifest) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return { root, store, project, card, owner, member, other, run, bytes,
    manifest, coordinator, header };
}

it('requires independent share permission and accepts only exact idempotent uploads', async () => {
  const f = fixture();
  try {
    const base = await f.coordinator.start();
    const path = `/v1/projects/${f.project.id}/member-results/${f.manifest.transferId}`;
    const upload = (key: string, manifest = f.manifest, bytes = f.bytes) => fetch(`${base}${path}`, {
      method: 'PUT', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/octet-stream',
        'X-Branchloom-Manifest': f.header(manifest) }, body: bytes,
    });
    const status = (key: string) => fetch(`${base}${path}`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    const shareFlag = async () => {
      const response = await fetch(`${base}/v1/workspace`, {
        headers: { Authorization: `Bearer ${f.member.credential}` },
      });
      return (await response.json() as { projects: Array<{ canShareResult: boolean }> })
        .projects[0]?.canShareResult;
    };
    expect(await shareFlag()).toBe(false);
    expect((await upload(f.member.credential)).status).toBe(403);
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id,
      'share_result', true);
    expect(await shareFlag()).toBe(true);
    expect((await status(f.member.credential)).status).toBe(404);
    const first = await upload(f.member.credential);
    expect(first.status).toBe(201);
    const firstBody = await first.text();
    expect(firstBody).not.toContain(f.root);
    expect(firstBody).not.toContain(f.member.credential);
    expect(firstBody).not.toContain(f.bytes.toString('utf8'));
    const receipt = JSON.parse(firstBody) as { state: string; manifest: MemberTransferManifest };
    expect(receipt).toMatchObject({ state: 'quarantined',
      manifest: { transferId: f.manifest.transferId, runId: f.run.id } });
    const saved = await status(f.member.credential);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual(receipt);
    expect((await upload(f.member.credential)).status).toBe(201);
    expect((await upload(f.member.credential, { ...f.manifest, headCommit: 'b'.repeat(40) })).status).toBe(400);
    expect((await upload(f.member.credential, f.manifest, Buffer.from('CHANGED-BUNDLE-CONTENT'))).status).toBe(400);
    expect((await status(f.other.credential)).status).toBe(403);
    expect((await upload(f.other.credential)).status).toBe(403);
  } finally { await f.coordinator.close(); f.store.close(); }
});

it('rejects mismatched run identities, oversized payloads and revoked sharing', async () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id,
      'share_result', true);
    const base = await f.coordinator.start();
    const path = `/v1/projects/${f.project.id}/member-results/${f.manifest.transferId}`;
    const upload = (value: MemberTransferManifest, bytes = f.bytes) => fetch(`${base}${path}`, {
      method: 'PUT', headers: { Authorization: `Bearer ${f.member.credential}`,
        'Content-Type': 'application/octet-stream', 'X-Branchloom-Manifest': f.header(value) },
      body: bytes,
    });
    expect((await upload({ ...f.manifest, memberId: f.owner.owner.id })).status).toBe(400);
    expect((await upload({ ...f.manifest, cardId: randomUUID() })).status).toBe(400);
    expect((await upload({ ...f.manifest, deviceId: randomUUID() })).status).toBe(400);
    expect((await upload({ ...f.manifest, baseCommit: 'b'.repeat(40) })).status).toBe(400);
    expect((await upload({ ...f.manifest, transferId: randomUUID() })).status).toBe(400);
    expect((await upload({ ...f.manifest, bundleBytes: 32 * 1024 * 1024 + 1 })).status).toBe(400);
    expect((await upload(f.manifest)).status).toBe(201);
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id,
      'share_result', false);
    expect((await upload(f.manifest)).status).toBe(403);
    expect((await fetch(`${base}${path}`, {
      headers: { Authorization: `Bearer ${f.member.credential}` },
    })).status).toBe(403);
    revokeTeamMember(f.store.db, f.owner.credential, f.member.member.id);
    expect((await upload(f.manifest)).status).toBe(401);
  } finally { await f.coordinator.close(); f.store.close(); }
});

it('rechecks sharing after a partially delivered body before saving bytes', async () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id,
      'share_result', true);
    const base = await f.coordinator.start();
    const path = `/v1/projects/${f.project.id}/member-results/${f.manifest.transferId}`;
    const response = new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = httpRequest(`${base}${path}`, { method: 'PUT', headers: {
        Authorization: `Bearer ${f.member.credential}`, 'Content-Type': 'application/octet-stream',
        'X-Branchloom-Manifest': f.header(f.manifest), 'Content-Length': String(f.bytes.length),
      } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', reject);
      req.write(f.bytes.subarray(0, 5));
      setTimeout(() => {
        setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id,
          f.member.member.id, 'share_result', false);
        req.end(f.bytes.subarray(5));
      }, 25);
    });
    const result = await response;
    expect(result.status).toBe(403);
    expect(result.body).not.toContain(f.bytes.toString('utf8'));
    expect((f.store.db.prepare('SELECT COUNT(*) AS count FROM team_member_result_transfers')
      .get() as { count: number }).count).toBe(0);
  } finally { await f.coordinator.close(); f.store.close(); }
});
