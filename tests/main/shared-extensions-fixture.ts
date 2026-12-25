import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import type { TeamExtensionItem, TeamExtensionOperation } from '../../src/shared/team-extensions';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from('sealed:' + value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanups.splice(0)) await close(); });

/** A team server with real requests. Everybody has their own connection. */
export async function fixture(guard?: (id: string, revision?: string) => boolean) {
  const root = mkdtempSync(join(tmpdir(), 'shared-extensions-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const launch = vi.fn(() => ({ id: randomUUID() }));
  const server = new TeamCoordinatorHttp(store, launch, Date.now, undefined, null, false, guard);
  cleanups.push(async () => { await server.close(); store.close(); rmSync(root, { recursive: true, force: true }); });
  const projectId = store.createProject({ name: 'Board', path: root }).id;
  const owner = createTeamWorkspace(store.db, { projectId, workspaceName: 'Team', ownerName: 'Mira' });
  const workspaceId = owner.workspaceId;
  const base = await server.start();
  const person = async (memberId: string, credential: string, name: string, role: 'owner' | 'admin' | 'editor' | 'viewer') => {
    const folder = join(root, name);
    mkdirSync(folder);
    const connections = new TeamConnectionStore(folder, secure);
    await connections.save({ workspaceId, memberId, displayName: name, role, coordinatorUrl: base, credential });
    const remote = new TeamRemoteClient(connections, new TeamJoinAttemptStore(folder, secure));
    const scope = { projectId, workspaceId, expectedMemberId: memberId };
    const run = (operation: TeamExtensionOperation) => remote.teamExtensions({ ...scope, operation });
    const call = (body?: unknown, suffix = '', extra: Record<string, string> = {}) =>
      fetch(base + '/v1/projects/' + projectId + '/extensions' + suffix, { method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) });
    return { memberId, credential, connections, remote, scope, call, read: async () => (await run({ action: 'read' })).list, run,
      put: async (item: TeamExtensionItem, expected: string | null = null) => (await run({ action: 'put', item, expected })).list,
      remove: async (kind: TeamExtensionItem['kind'], key: string, expected: string) => (await run({ action: 'remove', kind, key, expected })).list };
  };
  const join_ = async (name: string, role: 'admin' | 'editor' | 'viewer') => {
    const member = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, owner.credential, workspaceId, role).secret, name);
    return person(member.member.id, member.credential, name, role);
  };
  return { store, owner, workspaceId, projectId, root, launch, base, mira: await person(owner.owner.id, owner.credential, 'Mira', 'owner'), join: join_ };
}
