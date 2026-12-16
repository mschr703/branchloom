import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { requireHostedAccount } from '../../src/main/team-hosted-accounts';
import { COORDINATOR_API_VERSION, DatabaseSync, StudioStore, TeamCoordinatorHttp,
  bootstrapHostedWorkspace, claimHostedTeamInvite, claimTeamMemberInvite, assertHostedOwnerSecret } from '../../src/main/coordinator-runtime';
import { startHostedLoopbackTeamCoordinator } from '../../src/main/team-coordinator-service';
import { createTeamMemberInvite, listTeamProjectMembers,
  teamMemberHasProjectCapability } from '../../src/main/team-workspace';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
const secret = () => randomBytes(32).toString('base64url');

async function unusedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-hosted-accounts-'));
  roots.push(root);
  const data = join(root, 'private-data');
  mkdirSync(data, { mode: 0o700 });
  const store = new StudioStore(join(data, 'team.sqlite'));
  return { root, data, store };
}

it('exposes a versioned coordinator with the store’s SQLite driver and an opt-in listener', async () => {
  const f = fixture();
  try {
    expect(COORDINATOR_API_VERSION).toBe(1);
    expect(f.store.db).toBeInstanceOf(DatabaseSync);
    const server = new TeamCoordinatorHttp(f.store);
    try {
      expect(() => assertHostedOwnerSecret(f.store.db, join(f.data, 'missing'))).toThrow(/missing/);
      const endpoint = await server.start();
      expect(endpoint).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect((await fetch(endpoint + '/v1/health')).status).toBe(200);
    } finally { await server.close(); }
  } finally { f.store.close(); }
});

it('bootstraps one empty canonical project and one account without printing or returning its credential', () => {
  const f = fixture();
  try {
    const result = bootstrapHostedWorkspace(f.store, { dataDirectory: f.data,
      workspaceName: 'Synthetic team', projectName: 'Synthetic project', ownerName: 'Owner' });
    const credential = readFileSync(result.credentialFile, 'utf8').trim();
    expect(credential).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(result)).not.toContain(credential);
    expect(requireHostedAccount(f.store.db, credential).accountId).toBe(result.ownerAccountId);
    expect(f.store.snapshot(result.projectId).cards).toEqual([]);
    expect(f.store.project(result.projectId).path).toBe(join(f.data, 'project'));
    if (process.platform !== 'win32') expect(statSync(result.credentialFile).mode & 0o777).toBe(0o600);
    expect(() => bootstrapHostedWorkspace(f.store, { dataDirectory: f.data,
      workspaceName: 'Second team', projectName: 'Second project', ownerName: 'Other' })).toThrow();
    expect(readFileSync(result.credentialFile, 'utf8').trim()).toBe(credential);
  } finally { f.store.close(); }
});

it('requires account binding on every hosted read and preserves local-team credentials only in local mode', async () => {
  const f = fixture();
  let hosted: Awaited<ReturnType<typeof startHostedLoopbackTeamCoordinator>> | null = null;
  try {
    const result = bootstrapHostedWorkspace(f.store, { dataDirectory: f.data,
      workspaceName: 'Synthetic team', projectName: 'Synthetic project', ownerName: 'Owner' });
    const ownerCredential = readFileSync(result.credentialFile, 'utf8').trim();
    const legacyInvite = createTeamMemberInvite(f.store.db, ownerCredential, result.workspaceId, 'viewer');
    const legacyCredential = secret();
    claimTeamMemberInvite(f.store.db, { inviteSecret: legacyInvite.secret, credential: legacyCredential,
      displayName: 'Legacy', requestId: randomUUID() });
    f.store.close();
    expect(() => startHostedLoopbackTeamCoordinator(f.data, 0)).toThrow(/fixed loopback port/);
    hosted = await startHostedLoopbackTeamCoordinator(f.data, await unusedPort());
    expect(new URL(hosted.address).hostname).toBe('127.0.0.1');
    const read = (credential: string) => fetch(`${hosted!.address}/v1/workspace`, {
      headers: { Authorization: `Bearer ${credential}` },
    });
    const ownerRead = await read(ownerCredential);
    expect(ownerRead.status).toBe(200);
    const ownerIdentity = await ownerRead.json() as { accountId: string; member: { id: string } };
    expect(ownerIdentity.accountId).toBe(result.ownerAccountId);
    expect((await read(legacyCredential)).status).toBe(401);
    const inviteResponse = await fetch(`${hosted.address}/v1/workspace/invitations`, {
      method: 'POST', headers: { Authorization: `Bearer ${ownerCredential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'editor' }),
    });
    expect(inviteResponse.status).toBe(201);
    const invite = await inviteResponse.json() as { secret: string };
    const editorCredential = secret();
    const requestId = randomUUID();
    const claim = () => fetch(`${hosted!.address}/v1/invitations/accept`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: invite.secret, displayName: 'Editor', credential: editorCredential, requestId }),
    });
    const first = await claim();
    expect(first.status).toBe(201);
    const firstMember = (await first.json() as { member: { id: string } }).member;
    const retry = await claim();
    expect(retry.status).toBe(201);
    expect((await retry.json() as { member: { id: string } }).member.id).toBe(firstMember.id);
    const editorRead = await read(editorCredential);
    expect(editorRead.status).toBe(200);
    const editorIdentity = await editorRead.json() as { accountId: string; member: { id: string } };
    expect(editorIdentity.accountId).not.toBe(ownerIdentity.accountId);
    expect(editorIdentity.member.id).not.toBe(ownerIdentity.member.id);
    const messagePath = `${hosted.address}/v1/projects/${result.projectId}/discussion/messages`;
    const post = await fetch(messagePath, { method: 'POST',
      headers: { Authorization: `Bearer ${editorCredential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId: randomUUID(), body: 'Synthetic account boundary check' }),
    });
    expect(post.status).toBe(200);
    const ownerMessages = await fetch(messagePath, { headers: { Authorization: `Bearer ${ownerCredential}` } });
    expect(ownerMessages.status).toBe(200);
    expect((await ownerMessages.json() as { messages: Array<{ body: string }> }).messages[0]?.body)
      .toBe('Synthetic account boundary check');
    const legacyPost = await fetch(messagePath, { method: 'POST',
      headers: { Authorization: `Bearer ${legacyCredential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId: randomUUID(), body: 'Forbidden' }),
    });
    expect(legacyPost.status).toBe(401);
    const revoke = await fetch(`${hosted.address}/v1/workspace/members/${firstMember.id}/revoke`, {
      method: 'POST', headers: { Authorization: `Bearer ${ownerCredential}` },
    });
    expect(revoke.status).toBe(200);
    expect((await read(editorCredential)).status).toBe(401);
    expect((await read(ownerCredential)).status).toBe(200);
    await hosted.close(); hosted = null;
    const reopened = new StudioStore(join(f.data, 'team.sqlite'));
    try {
      expect(reopened.db.prepare('SELECT COUNT(*) AS count FROM hosted_accounts').get()).toEqual({ count: 2 });
      reopened.db.prepare('UPDATE hosted_accounts SET disabled_at = ? WHERE id = ?')
        .run(new Date().toISOString(), result.ownerAccountId);
      expect(() => requireHostedAccount(reopened.db, ownerCredential)).toThrow();
      expect(() => requireHostedAccount(reopened.db, editorCredential)).toThrow();
      expect(() => requireHostedAccount(reopened.db, legacyCredential)).toThrow();
    } finally { reopened.close(); }
  } finally { await hosted?.close(); }
});

it('refuses hosted listener startup until an account-bound owner exists', async () => {
  const f = fixture();
  f.store.close();
  await expect(startHostedLoopbackTeamCoordinator(f.data, await unusedPort())).rejects.toThrow(/offline owner bootstrap/);
});

it('refuses hosted startup when the Owner bootstrap credential is missing or changed', async () => {
  const f = fixture();
  const owner = bootstrapHostedWorkspace(f.store, { dataDirectory: f.data,
    workspaceName: 'Synthetic team', projectName: 'Synthetic project', ownerName: 'Owner' });
  f.store.close();
  const original = readFileSync(owner.credentialFile, 'utf8');
  unlinkSync(owner.credentialFile);
  await expect(startHostedLoopbackTeamCoordinator(f.data, await unusedPort())).rejects.toThrow(/credential is missing/);
  writeFileSync(owner.credentialFile, `${secret()}\n`);
  if (process.platform !== 'win32') chmodSync(owner.credentialFile, 0o600);
  await expect(startHostedLoopbackTeamCoordinator(f.data, await unusedPort()))
    .rejects.toThrow(/does not match an active hosted owner/);
  writeFileSync(owner.credentialFile, original);
  const hosted = await startHostedLoopbackTeamCoordinator(f.data, await unusedPort());
  await hosted.close();
});

it.skipIf(process.platform === 'win32')('refuses hosted startup when the Owner credential is group-readable', async () => {
  const f = fixture();
  const owner = bootstrapHostedWorkspace(f.store, { dataDirectory: f.data,
    workspaceName: 'Synthetic team', projectName: 'Synthetic project', ownerName: 'Owner' });
  f.store.close();
  chmodSync(owner.credentialFile, 0o640);
  await expect(startHostedLoopbackTeamCoordinator(f.data, await unusedPort()))
    .rejects.toThrow(/unsafe ownership or mode/);
});

it('removes disabled hosted accounts from project rights and the visible member roster', () => {
  const f = fixture();
  try {
    const owner = bootstrapHostedWorkspace(f.store, { dataDirectory: f.data,
      workspaceName: 'Synthetic team', projectName: 'Synthetic project', ownerName: 'Owner' });
    const ownerCredential = readFileSync(owner.credentialFile, 'utf8').trim();
    const invite = createTeamMemberInvite(f.store.db, ownerCredential, owner.workspaceId, 'editor');
    const editor = claimHostedTeamInvite(f.store.db, { inviteSecret: invite.secret,
      displayName: 'Editor', credential: secret(), requestId: randomUUID() });
    expect(teamMemberHasProjectCapability(f.store.db, editor.member.id, owner.projectId, 'read')).toBe(true);
    expect(listTeamProjectMembers(f.store.db, ownerCredential, owner.projectId).some((member) => member.id === editor.member.id)).toBe(true);

    f.store.db.prepare('UPDATE hosted_accounts SET disabled_at = ? WHERE id = ?')
      .run(new Date().toISOString(), editor.accountId);
    expect(teamMemberHasProjectCapability(f.store.db, editor.member.id, owner.projectId, 'read')).toBe(false);
    expect(teamMemberHasProjectCapability(f.store.db, editor.member.id, owner.projectId, 'edit')).toBe(false);
    expect(listTeamProjectMembers(f.store.db, ownerCredential, owner.projectId).some((member) => member.id === editor.member.id)).toBe(false);
  } finally { f.store.close(); }
});
