import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { projectSkills } from '../../src/main/agent-skills';
import { DeviceExtensions } from '../../src/main/extensions';
import { ProjectExtensions } from '../../src/main/project-extensions';
import { SkillService } from '../../src/main/skill-service';
import { StudioStore } from '../../src/main/store';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { claimTeamMemberRun, reserveTeamMemberRun } from '../../src/main/team-workspace';
import type { PinnedSkill } from '../../src/shared/skill-library';
import { pausedPlugins, pluginConsentMissing, pluginPaused, teamExtensionKey, type TeamExtensionItem, type TeamExtensionOperation, type TeamExtensionResult } from '../../src/shared/team-extensions';
import { hostedProject } from './agent-context-fixture';
import { CATALOG, github, guide as instructions, MIT } from './skill-github';

type Project = Awaited<ReturnType<typeof hostedProject>>;
type Member = Project['owner'];
const models: TeamExtensionItem = { kind: 'plugin', id: 'studio-models', name: 'Studio Models', version: '1.0.0', required: true };
const guide: PinnedSkill = { title: 'Accessibility', repository: 'example/skills', revision: 'a'.repeat(40), path: 'skills/accessibility', files: ['SKILL.md'], digest: 'b'.repeat(64), license: 'MIT' };

/** The app of one person on one device, with its own database. */
function device(f: Project, member: Member, loaded: Promise<unknown> = Promise.resolve()) {
  const root = mkdtempSync(join(tmpdir(), 'project-extensions-')), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const plugins = new DeviceExtensions(store), remote = f.client(member);
  const follow = vi.fn((_scope: unknown, skills: PinnedSkill[]) => ({ skills: skills.map(skill => ({ ...skill, description: '', state: 'ready' as const })), loaded }));
  const extensions = new ProjectExtensions(store, remote, { follow }, plugins, 20);
  const scope = f.scope(member);
  const read = async () => {
    const result = await extensions.handle({ ...scope, operation: { action: 'read' } });
    if ('error' in result) throw Error(result.error);
    return result;
  };
  const put = async (item: TeamExtensionItem) => {
    const before = (await read()).list.entries.find(entry => entry.item.kind === item.kind && 'id' in entry.item && 'id' in item && entry.item.id === item.id);
    return extensions.handle({ ...scope, operation: { action: 'put', item, expected: before?.stamp ?? null } });
  };
  const allow = (action: 'install' | 'enable' | 'disable' | 'remove') => plugins.change({ id: 'studio-models', version: '1.0.0', action });
  return { extensions, remote, follow, scope, read, put, allow, start: () => extensions.beforeStart(scope),
    waiting: async () => (await read()).duty?.plugins[0]?.waiting, paused: async () => pausedPlugins((await read()).duty).map(plugin => plugin.id) };
}
const reserve = (f: Project, member: Member) => f.client(member).reserveMemberRun({ ...f.target(member), deviceId: randomUUID(), mutationId: randomUUID() });
const expectError = (result: TeamExtensionResult) => 'error' in result ? result.error : null;

it('holds back only the agents of whoever has not allowed a required plugin', async () => {
  const f = await hostedProject();
  const owner = device(f, f.owner), dev = device(f, f.developer);
  expect(await dev.paused()).toEqual([]);
  await expect(dev.start()).resolves.toBeUndefined();
  await owner.put(models);
  // The owner decides about it and works on without a click.
  expect(await owner.paused()).toEqual([]);
  expect(await owner.waiting()).toEqual(['admin', 'developer']);
  await expect(owner.start()).resolves.toBeUndefined();
  expect((await reserve(f, f.owner)).run.state).toBe('reserved');
  f.store.db.exec('DELETE FROM team_member_runs');

  expect(await dev.paused()).toEqual(['studio-models']);
  // Nobody but those who lead the project sees names.
  expect(await dev.waiting()).toEqual([]);
  await expect(dev.start()).rejects.toThrow(pluginPaused);
  // An app that does not ask first is refused by the server.
  await expect(reserve(f, f.developer)).rejects.toThrow(pluginPaused);
  // Reading and planning go on.
  expect(await f.client(f.developer).cardBrief({ ...f.target(f.developer), withTask: true })).toMatchObject({ description: 'Synthetic brief' });

  dev.allow('install');
  expect(await dev.paused()).toEqual([]);
  await expect(dev.start()).resolves.toBeUndefined();
  expect((await reserve(f, f.developer)).run.state).toBe('reserved');
  expect(await owner.waiting()).toEqual(['admin']);
  // The consent survives a restart of the team server.
  await f.restart();
  expect(await device(f, f.owner).waiting()).toEqual(['admin']);
});

it('goes on for everybody as soon as the owner takes the duty back', async () => {
  const f = await hostedProject();
  const owner = device(f, f.owner), dev = device(f, f.developer);
  await owner.put(models);
  await expect(reserve(f, f.developer)).rejects.toThrow(pluginPaused);
  const { required: _, ...suggested } = models;
  await owner.put(suggested as TeamExtensionItem);
  expect(await dev.paused()).toEqual([]);
  await expect(dev.start()).resolves.toBeUndefined();
  expect((await reserve(f, f.developer)).run.state).toBe('reserved');
});

it('checks once more when the run begins', async () => {
  const f = await hostedProject(), deviceId = randomUUID();
  const at = { credential: f.developer.credential, projectId: f.projectId, deviceId };
  const { run } = reserveTeamMemberRun(f.store, { ...at, cardId: f.card, expectedRevision: f.revision(f.card), mutationId: randomUUID() }, new Date(), true);
  await device(f, f.owner).put(models);
  expect(() => claimTeamMemberRun(f.store, { ...at, runId: run.id }, true)).toThrow(pluginConsentMissing);
  device(f, f.developer).allow('install');
  await f.client(f.developer).pluginConsents({ ...f.scope(f.developer), operation: { action: 'consent', plugin: 'studio-models', version: '1.0.0', given: true } });
  expect(claimTeamMemberRun(f.store, { ...at, runId: run.id }, true)).toMatchObject({ claimed: true });
});

it('needs a new consent for a new version, and none of an app that is already further', async () => {
  const f = await hostedProject();
  const owner = device(f, f.owner), dev = device(f, f.developer);
  dev.allow('install');
  await owner.put({ ...models, version: '0.9.0' });
  expect(await dev.paused()).toEqual([]);
  await owner.put({ ...models, version: '1.0.1' });
  // This app does not have that version yet, so it cannot say yes to it.
  expect(await dev.paused()).toEqual(['studio-models']);
  await expect(reserve(f, f.developer)).rejects.toThrow(pluginPaused);
  expect(await owner.waiting()).toEqual(['admin', 'developer']);
});

it('counts a consent for the device it was given on and keeps it when a second one has none', async () => {
  const f = await hostedProject();
  const owner = device(f, f.owner), laptop = device(f, f.developer), tower = device(f, f.developer);
  await owner.put(models);
  laptop.allow('install');
  expect(await laptop.paused()).toEqual([]);
  expect(await tower.paused()).toEqual(['studio-models']);
  await expect(tower.start()).rejects.toThrow(pluginPaused);
  expect(await owner.waiting()).toEqual(['admin']);
  expect(await laptop.paused()).toEqual([]);
  // Whoever switches it off again is paused again.
  laptop.allow('disable');
  expect(await laptop.paused()).toEqual(['studio-models']);
  expect(await owner.waiting()).toEqual(['admin', 'developer']);
  laptop.allow('enable');
  expect(await laptop.paused()).toEqual([]);
});

it('lets nobody speak for others or about a plugin that is not required', async () => {
  const f = await hostedProject();
  await device(f, f.owner).put(models);
  const client = f.client(f.developer), scope = f.scope(f.developer);
  const consent = { action: 'consent' as const, plugin: 'studio-models', version: '1.0.0', given: true };
  expect((await f.raw('/extensions', { ...f.scope(f.admin), operation: consent }, f.developer)).status).toBe(403);
  for (const wrong of [{ ...consent, plugin: '../x' }, { ...consent, version: 'latest' }, { ...consent, given: 'yes' }, { ...consent, member: f.admin.id }])
    expect((await f.raw('/extensions', { ...scope, operation: wrong }, f.developer)).status).toBe(400);
  expect(await client.pluginConsents({ ...scope, operation: { ...consent, plugin: 'repository-report' } })).toMatchObject({ exempt: false, plugins: [{ id: 'studio-models', given: false }] });
  expect(f.store.db.prepare('SELECT count(*) FROM team_plugin_consents').pluck().get()).toBe(0);
  // Somebody without access to the project is not told anything.
  f.store.db.prepare('UPDATE team_members SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), f.viewer.id);
  await expect(f.client(f.viewer).pluginConsents({ ...f.scope(f.viewer), operation: { action: 'consents' } })).rejects.toThrow();
});

it('passes the skills of the project on and waits for them only for a while', async () => {
  const f = await hostedProject();
  await device(f, f.owner).put({ kind: 'agent-skill', ...guide });
  const dev = device(f, f.developer, new Promise(() => undefined));
  const { skills, duty } = await dev.read();
  expect(skills).toEqual([{ ...guide, description: '', state: 'ready' }]);
  expect(duty).toBeUndefined();
  expect(dev.follow).toHaveBeenLastCalledWith({ projectId: f.projectId, team: { workspaceId: f.workspaceId, expectedMemberId: f.developer.id } }, [guide]);
  await expect(dev.start()).resolves.toBeUndefined();
});

/** One device with the real skill library in front of an invented GitHub. */
function shelf(f: Project, member: Member, web = github()) {
  const root = mkdtempSync(join(tmpdir(), 'project-extensions-')), store = new StudioStore(join(root, 'studio.sqlite')), remote = f.client(member), scope = f.scope(member);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const library = new SkillService(store, remote, async () => undefined, web.load, CATALOG), extensions = new ProjectExtensions(store, remote, library, new DeviceExtensions(store));
  const own = { projectId: scope.projectId, team: { workspaceId: scope.workspaceId, expectedMemberId: scope.expectedMemberId } };
  const run = async (operation: TeamExtensionOperation) => {
    const result = await extensions.handle({ ...scope, operation });
    if ('error' in result) throw Error(result.error);
    return { entries: result.list.entries, states: result.skills!.map(({ title, state }) => [title, state]).sort() };
  };
  const look = async ({ repository, revision, path }: PinnedSkill) => {
    const answer = await library.handle({ action: 'preview', scope: own, source: { from: 'repository', repository, revision, path } });
    if (!('preview' in answer)) throw Error('Nothing to look at.');
    return answer.preview.skill;
  };
  return { store, scope, extensions, run, look, states: () => projectSkills(store.db, own).map(({ title, state }) => [title, state]).sort() };
}
const underWindows = { LICENSE: MIT, 'skills/keyboard/SKILL.md': `\ufeff${instructions('keyboard', 'Use when building forms.')}`, 'skills/contrast/SKILL.md': instructions('contrast', 'Use for colours.') };

it('starts with a skill that somebody wrote under Windows, and without one that has changed', async () => {
  const f = await hostedProject(), web = github(), owner = device(f, f.owner), dev = shelf(f, f.developer, web);
  web.publish('example/skills', underWindows);
  await owner.put({ kind: 'agent-skill', ...web.pin('example/skills', 'skills/keyboard') });
  await owner.put({ kind: 'agent-skill', ...web.pin('example/skills', 'skills/contrast', { digest: 'c'.repeat(64) }) });
  await expect(dev.extensions.beforeStart(dev.scope)).resolves.toBeUndefined();
  expect(dev.states()).toEqual([['contrast', 'missing'], ['keyboard', 'ready']]);
});

it('lets the owner add, see and remove a skill that somebody wrote under Windows', async () => {
  const f = await hostedProject(), web = github(), owner = shelf(f, f.owner, web);
  web.publish('example/skills', underWindows);
  // The way of the window: look at it, add it for everybody, open the list again.
  const skill = await owner.look(web.pin('example/skills', 'skills/keyboard'));
  expect((await owner.run({ action: 'put', item: { kind: 'agent-skill', ...skill }, expected: null })).states).toEqual([['Keyboard', 'ready']]);
  const { entries, states } = await owner.run({ action: 'read' });
  expect(states).toEqual([['Keyboard', 'ready']]);
  expect((await owner.run({ action: 'remove', kind: 'agent-skill', key: teamExtensionKey(entries[0]!.item), expected: entries[0]!.stamp })).entries).toEqual([]);
  expect((await owner.run({ action: 'read' })).entries).toEqual([]);
  expect(owner.states()).toEqual([]);
});

it('keeps the list of the owner open and lets them remove skills that do not get onto their device', async () => {
  const f = await hostedProject(), web = github(), owner = shelf(f, f.owner, web);
  web.publish('example/skills', underWindows);
  const seen = await owner.look(web.pin('example/skills', 'skills/keyboard')), changed = web.pin('example/skills', 'skills/contrast', { digest: 'c'.repeat(64) });
  owner.store.db.exec("CREATE TRIGGER full BEFORE INSERT ON agent_skill_texts BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  for (const skill of [seen, changed]) await owner.run({ action: 'put', item: { kind: 'agent-skill', ...skill }, expected: null });
  const { entries, states } = await owner.run({ action: 'read' });
  expect(states).toEqual([['Keyboard', 'missing'], ['contrast', 'missing']]);
  for (const { item, stamp } of entries) await owner.run({ action: 'remove', kind: 'agent-skill', key: teamExtensionKey(item), expected: stamp });
  expect((await owner.run({ action: 'read' })).entries).toEqual([]);
});

it('works with a team server that knows neither skills nor duties', async () => {
  const f = await hostedProject(), scope = f.scope(f.developer);
  const answer = vi.fn(async () => new Response(JSON.stringify({ error: 'Invalid team command' }), { status: 400, headers: { 'Content-Type': 'application/json' } }));
  const old = new TeamRemoteClient({ get: async () => ({ workspaceId: f.workspaceId, projectId: f.projectId, memberId: f.developer.id, credential: f.developer.credential, coordinatorUrl: 'http://127.0.0.1:9' }) } as unknown as TeamConnectionStore,
    {} as TeamJoinAttemptStore, answer);
  expect(await old.pluginConsents({ ...scope, operation: { action: 'consents' } })).toBeNull();
  const store = { db: f.store.db }, extensions = new ProjectExtensions(store, old, { follow: vi.fn() }, new DeviceExtensions(f.store));
  expect(expectError(await extensions.handle({ ...scope, operation: { action: 'put', item: { kind: 'agent-skill', ...guide }, expected: null } }))).toBe('unsupported');
  expect(answer).toHaveBeenCalledTimes(2);
});

const serverOf = async (f: Project, load: (forward: () => Promise<Response>, url: string) => Promise<Response>) => {
  let origin = '';
  await f.client(f.developer).workspace(f.workspaceId);
  const connection = { workspaceId: f.workspaceId, projectId: f.projectId, memberId: f.developer.id, credential: f.developer.credential };
  await (f.client(f.developer) as unknown as { connections: TeamConnectionStore }).connections.get(f.workspaceId).then(saved => { origin = saved!.coordinatorUrl; });
  return new TeamRemoteClient({ get: async () => ({ ...connection, coordinatorUrl: origin }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore,
    ((url: string, init: RequestInit) => load(() => fetch(url, init), String(url))) as typeof fetch);
};

it('lets a member leave the team, but never the owner or for somebody else', async () => {
  const f = await hostedProject();
  await expect(f.client(f.owner).leaveTeam(f.scope(f.owner))).rejects.toMatchObject({ status: 403 });
  await expect(f.client(f.developer).leaveTeam(f.scope(f.admin))).rejects.toMatchObject({ status: 403 });
  expect((await f.client(f.owner).workspace(f.workspaceId)).member.id).toBe(f.owner.id);
  expect((await f.client(f.admin).workspace(f.workspaceId)).member.id).toBe(f.admin.id);
  await f.client(f.developer).leaveTeam(f.scope(f.developer));
  await expect(f.client(f.developer).workspace(f.workspaceId)).rejects.toThrow('Team access was revoked');
  await expect(reserve(f, f.developer)).rejects.toThrow();
});

it('believes a refusal only when the account is really out', async () => {
  const f = await hostedProject(), refused = () => new Response('{"error":"denied"}', { status: 403, headers: { 'Content-Type': 'application/json' } });
  // Refused without leaving: the member is still in the team.
  const stays = await serverOf(f, (forward, url) => url.endsWith('/revoke') ? Promise.resolve(refused()) : forward());
  await expect(stays.leaveTeam(f.scope(f.developer))).rejects.toMatchObject({ status: 403 });
  // The gateway of a hosted team already refuses the answer to the request that ended the membership.
  let gone = false;
  const leaves = await serverOf(f, async (forward, url) => {
    if (gone) return refused();
    if (!url.endsWith('/revoke')) return forward();
    expect((await forward()).status).toBe(200);
    gone = true;
    return refused();
  });
  await expect(leaves.leaveTeam(f.scope(f.developer))).resolves.toBeUndefined();
  await expect(f.client(f.developer).workspace(f.workspaceId)).rejects.toThrow('Team access was revoked');
});

/** A fresh login may keep both the workspace and the member ID. Use the actual serialized store. */
async function leaveDevice() {
  const root = mkdtempSync(join(tmpdir(), 'leave-team-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const connections = new TeamConnectionStore(root, {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async value => Buffer.from(value),
    decryptStringAsync: async value => ({ result: value.toString(), shouldReEncrypt: false }),
  });
  const workspaceId = randomUUID(), memberId = randomUUID(), coordinatorUrl = 'https://team.example.invalid/cloud';
  const original = { workspaceId, memberId, coordinatorUrl, displayName: 'Member', role: 'developer' as const, credential: 'a'.repeat(43) };
  await connections.save(original);
  const rotate = () => connections.save({ ...original, credential: 'b'.repeat(43) });
  const calls: string[] = [];
  const leave = (reply: (post: boolean) => Promise<Response>) => {
    const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore, async (url, init) => {
      const post = init?.method === 'POST';
      const endpoint = coordinatorUrl + '/v1/workspace' + (post ? '/members/' + memberId + '/revoke' : '');
      calls.push(String(url) === endpoint && new Headers(init?.headers).get('authorization') === 'Bearer ' + original.credential
        ? init?.method ?? '' : 'unexpected session or address');
      return reply(post);
    });
    return client.leaveTeam({ workspaceId, expectedMemberId: memberId }, { removeLocal: true });
  };
  const member = { id: memberId, workspaceId, displayName: 'Member', role: 'developer', revokedAt: null };
  return { connections, rotate, calls, leave, workspace: { member, projects: [] }, saved: () => connections.get(workspaceId) };
}

it.each(['confirmed', 'denied'])('removes only a confirmed departing session after a %s reply', async mode => {
  const f = await leaveDevice();
  await expect(f.leave(async post => {
    if (post && mode === 'confirmed') return Response.json({ revoked: true });
    return new Response(null, { status: 403 });
  })).resolves.toBeUndefined();
  expect(f.calls).toEqual(mode === 'confirmed' ? ['POST'] : ['POST', 'GET']);
  expect(await f.saved()).toBeNull();
});

it.each(['before', 'confirmed', 'denied', 'lost', 'probe', 'remove'])('preserves a replacement login during leave (%s)', async when => {
  const f = await leaveDevice();
  if (when === 'before') {
    const first = await f.saved();
    vi.spyOn(f.connections, 'get').mockImplementationOnce(async () => { await f.rotate(); return first; });
  }
  if (when === 'remove') {
    const remove = f.connections.remove.bind(f.connections);
    vi.spyOn(f.connections, 'remove').mockImplementationOnce(async (...args) => { await f.rotate(); return remove(...args); });
  }
  await expect(f.leave(async post => {
    if (when === 'probe' ? !post : post && when !== 'remove') await f.rotate();
    if (when === 'lost') throw Error('reply lost');
    if (when === 'probe' || when === 'denied') return new Response(null, { status: 403 });
    return Response.json({ revoked: true });
  })).rejects.toThrow();
  expect(f.calls).toEqual(when === 'before' ? [] : when === 'probe' ? ['POST', 'GET'] : ['POST']);
  expect((await f.saved())?.credential === 'b'.repeat(43)).toBe(true);
});

it.each(['outage', 'expired', 'active', 'unconfirmed', 'server error'])('keeps the saved connection on unresolved leave (%s)', async mode => {
  const f = await leaveDevice();
  await expect(f.leave(async post => {
    if (mode === 'active' && !post) return Response.json(f.workspace);
    if (mode === 'expired') return new Response(null, { status: 401 });
    if (mode === 'active') return new Response(null, { status: 403 });
    if (mode === 'outage') { if (post) throw Error('unreachable'); return new Response(null, { status: 401 }); }
    if (mode === 'unconfirmed') return Response.json({ revoked: false });
    return new Response(null, { status: 500 });
  })).rejects.toThrow();
  expect(f.calls).toEqual(mode === 'active' ? ['POST', 'GET'] : ['POST']);
  expect(await f.saved()).not.toBeNull();
});
