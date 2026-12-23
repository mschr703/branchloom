import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { PersonalPrompts } from '../../src/main/personal-prompts';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { desktopTeamPrompts } from '../../src/main/team-prompts-desktop';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember } from '../../src/main/team-workspace';
import { teamPromptConflict, teamPromptFull, type TeamPromptInput } from '../../src/shared/team-prompts';

const body = { name: 'Check a route', icon: 'check', message: 'Review {project} and {selection}.' } as const;
const propose = (id: string = randomUUID(), revision: string = randomUUID()) =>
  ({ action: 'propose', mutationId: randomUUID(), confirmed: true, id, revision } as const);

it('allows a reader to send just the selected saved snapshot through the local coordinator', async () => {
  const root = mkdtempSync(join(tmpdir(), 'shared-template-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  const server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, false);
  onTestFinished(async () => { await server.close(); store.close(); removeFolder(root); });
  const projectId = store.createProject({ name: 'Sample routes', path: root }).id;
  const team = createTeamWorkspace(store.db, { projectId, workspaceName: 'Routes', ownerName: 'Owner' });
  const { workspaceId } = team;
  const invite = createTeamMemberInvite(store.db, team.credential, workspaceId, 'viewer');
  const { member, credential } = acceptTeamMemberInvite(store.db, invite.secret, 'Reader');
  const coordinatorUrl = await server.start();
  const connections = { get: async () => ({ workspaceId, memberId: member.id, credential, coordinatorUrl }) };
  const writes: unknown[] = [];
  const remote = new TeamRemoteClient(connections as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore,
    (url, init) => {
      if (init?.body) writes.push(JSON.parse(String(init.body)));
      return fetch(url, init);
    });
  const scope = { projectId, workspaceId, expectedMemberId: member.id };
  const local = { projectId, team: { workspaceId, expectedMemberId: member.id } };
  const vault = new Map<string, string>();
  const protection = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value: string) => {
      const key = randomUUID();
      vault.set(key, value);
      return Buffer.from(key);
    },
    decryptStringAsync: async (value: Buffer) => ({ result: vault.get(value.toString())!, shouldReEncrypt: false }),
  };
  const personal = new PersonalPrompts(store, remote, protection);
  async function save(name: string, revision: string | null) {
    const result = await personal.handle({ ...local, action: 'save', revision, prompt: { ...body, name, favorite: true } });
    if (!('library' in result)) throw Error('Expected a local library');
    return result.library;
  }
  const first = await save(body.name, null);
  const library = await save('Another personal template', first.revision);
  const selected = library.prompts[0]!;
  const run = (operation: TeamPromptInput['operation']) => desktopTeamPrompts(personal, remote, { ...scope, operation });
  expect(await run(propose(selected.id, first.revision!))).toEqual({ error: 'changed' });
  expect(await run(propose(randomUUID(), library.revision!))).toEqual({ error: 'changed' });
  expect(writes).toEqual([]);

  const operation = propose(selected.id, library.revision!);
  expect(await run(operation)).toMatchObject({ library: { canPublish: false,
    entries: [{ state: 'pending', prompt: body }], receipt: { repeated: false } } });
  expect(writes).toEqual([{ ...scope, operation: { action: 'propose', confirmed: true,
    mutationId: operation.mutationId, prompt: body } }]);
  expect(await personal.handle({ ...local, action: 'read' })).toEqual({ library });

  const copy = await personal.teamCopy(scope, selected.id, library.revision!);
  if ('error' in copy) throw Error('Expected a local copy');
  expect(copy.current()).toBe(true);
  await save('New local edit', library.revision);
  expect(copy.current()).toBe(false);
  revokeTeamMember(store.db, team.credential, member.id);
  expect(await run({ action: 'read' })).toEqual({ error: 'unavailable' });
  expect(await run(operation)).toEqual({ error: 'unavailable' });
  expect(writes).toHaveLength(1);
});

function fixture() {
  const scope = { projectId: randomUUID(), workspaceId: randomUUID(), expectedMemberId: randomUUID() };
  const session = { memberId: scope.expectedMemberId, fingerprint: randomUUID() };
  const project = { id: scope.projectId, archived: false };
  const member = { id: session.memberId, workspaceId: scope.workspaceId, revokedAt: null };
  const current = vi.fn(() => true);
  const personal = { teamCopy: vi.fn(async () => ({ prompt: { ...body, message: String(body.message) }, current })) };
  const remote = {
    checkoutSession: vi.fn(async () => session),
    workspace: vi.fn(async () => ({ projects: [project], member })),
    teamPrompts: vi.fn(async () => { throw Error('Host did not confirm'); }),
  };
  const run = (operation: TeamPromptInput['operation']) => desktopTeamPrompts(personal,
    remote as unknown as TeamRemoteClient, { ...scope, operation });
  return { scope, session, project, member, personal, remote, run, current };
}

it('does not accept an unchecked renderer body, private values or a missing confirmation', async () => {
  const { personal, remote, run } = fixture();
  for (const extra of [{ prompt: body }, { confirmed: false }, { values: { card: 'Private' } }, { action: 'send' }]) {
    expect(await run({ ...propose(), ...extra } as TeamPromptInput['operation'])).toEqual({ error: 'invalid' });
  }
  expect(remote.checkoutSession).not.toHaveBeenCalled();
  expect(personal.teamCopy).not.toHaveBeenCalled();
  expect(remote.teamPrompts).not.toHaveBeenCalled();
});

it('stops sensitive copies before transport and binds a clean one to the original session', async () => {
  const { personal, remote, run, current, session } = fixture();
  const operation = propose();
  for (const message of ['See file:///private/report', 'Ask member@example.invalid', 'Use /synthetic/workspace/private.txt']) {
    personal.teamCopy.mockResolvedValueOnce({ prompt: { ...body, message }, current });
    expect(await run(operation)).toEqual({ error: 'unsafe' });
  }
  expect(remote.teamPrompts).not.toHaveBeenCalled();
  for (const [message, error] of [[teamPromptConflict, 'changed'], [teamPromptFull, 'full'], ['Offline', 'unavailable']]) {
    remote.teamPrompts.mockRejectedValueOnce(Error(message));
    expect(await run(operation)).toEqual({ error });
  }
  expect(remote.teamPrompts).toHaveBeenCalledWith(expect.objectContaining({ operation: {
    action: 'propose', confirmed: true, mutationId: operation.mutationId, prompt: body,
  } }), session, expect.any(Function));
  const guard = (remote.teamPrompts.mock.calls[0] as unknown as [unknown, unknown, () => boolean])[2];
  expect(guard()).toBe(true);
  current.mockReturnValue(false);
  expect(guard()).toBe(false);
  expect(current).toHaveBeenCalledTimes(2);
});

it('stops reads and decisions when the project is archived or the account has switched', async () => {
  const { remote, run, personal, project, session } = fixture();
  project.archived = true;
  expect(await run({ action: 'read' })).toEqual({ error: 'unavailable' });
  expect(await run({ action: 'decline', confirmed: true, mutationId: randomUUID(), id: randomUUID(), revision: 1 }))
    .toEqual({ error: 'unavailable' });
  project.archived = false;
  session.memberId = randomUUID();
  expect(await run(propose())).toEqual({ error: 'unavailable' });
  expect(remote.teamPrompts).not.toHaveBeenCalled();
  expect(personal.teamCopy).not.toHaveBeenCalled();
});

it('rechecks the selection after a slow private network availability check', async () => {
  const { scope } = fixture();
  const credential = randomUUID();
  const connections = { get: async () => ({ workspaceId: scope.workspaceId, memberId: scope.expectedMemberId,
    coordinatorUrl: 'http://100.64.1.2:4567', credential }) };
  let current = true;
  const request = vi.fn(async () => { throw Error('Must never send'); });
  const remote = new TeamRemoteClient(connections as unknown as TeamConnectionStore,
    {} as TeamJoinAttemptStore, request, undefined, async () => { current = false; return '100.64.1.1'; });
  const session = await remote.checkoutSession(scope.workspaceId);
  await expect(remote.teamPrompts({ ...scope, operation: {
    action: 'propose', mutationId: randomUUID(), confirmed: true, prompt: body,
  } }, session, () => current)).rejects.toThrow();
  expect(current).toBe(false);
  expect(request).not.toHaveBeenCalled();
});

it('distinguishes a locally saved template with an invalid sharing format from a network failure', async () => {
  const { personal, remote, run, current } = fixture();
  personal.teamCopy.mockResolvedValueOnce({ prompt: { ...body, message: 'Hidden\u202edirection' }, current });
  expect(await run(propose())).toEqual({ error: 'invalid' });
  expect(remote.teamPrompts).not.toHaveBeenCalled();
});
