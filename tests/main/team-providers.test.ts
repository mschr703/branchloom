import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { memberProviders, saveTeamProviders } from '../../src/main/team-providers';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, addTeamProject, cancelTeamMemberRun, claimTeamMemberRun, createTeamMemberInvite, createTeamWorkspace,
  reportTeamMemberRun, reserveTeamMemberRun, revokeTeamMember, setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import { PROVIDERS_UNSUPPORTED } from '../../src/shared/team-providers';

type Person = { member: { id: string }; credential: string };
const DAY = 24 * 60 * 60_000;

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-providers-'));
  const repository = (name: string) => {
    const path = join(root, name);
    mkdirSync(path);
    const git = (...args: string[]) => expect(spawnSync('git', args, { cwd: path, windowsHide: true }).status).toBe(0);
    git('init', '-q');
    git('-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '--allow-empty', '-qm', 'base');
    return path;
  };
  const file = join(root, 'team.sqlite');
  let store = new StudioStore(file);
  let service = new TeamCoordinatorHttp(store);
  onTestFinished(async () => {
    await service.close(); store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const project = store.createProject({ name: 'Festival', path: repository('festival') });
  const second = store.createProject({ name: 'Zweites', path: repository('second') });
  const card = (projectId: string, title: string) =>
    store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title, description: 'Beispiel' });
  const created = createTeamWorkspace(store.db, { workspaceName: 'Team', ownerName: 'Mika', projectId: project.id });
  addTeamProject(store.db, created.credential, second.id);
  const owner: Person = { member: created.owner, credential: created.credential };
  const join_ = (role: 'editor' | 'viewer', name: string): Person => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, created.credential, created.workspaceId, role).secret, name);
  const robin = join_('editor', 'Robin'), kim = join_('viewer', 'Kim');
  for (const projectId of [project.id, second.id])
    setTeamCapabilityGrant(store.db, created.credential, projectId, robin.member.id, 'start_agent', true);
  let address = await service.start();
  const scope = (person: Person, projectId = project.id) => ({ workspaceId: created.workspaceId, projectId, expectedMemberId: person.member.id });
  const client = (person: Person, send: typeof fetch = fetch) => new TeamRemoteClient({ get: async () => ({ workspaceId: created.workspaceId,
    memberId: person.member.id, credential: person.credential, coordinatorUrl: address }) } as unknown as TeamConnectionStore,
    {} as TeamJoinAttemptStore, send);
  const roster = async (person = kim, projectId = project.id) =>
    new Map((await client(person).projectMembers(scope(person, projectId))).map(member => [member.id, member.providers]));
  const raw = (person: Person, memberId = person.member.id, body?: unknown) =>
    fetch(`${address}/v1/projects/${project.id}/members/${memberId}/providers`, { method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + person.credential, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const run = (person: Person, cardId: string, kind: 'codex' | 'claude' | 'gemini' | 'custom', projectId = project.id) => {
    const input = { credential: person.credential, projectId, cardId, deviceId: randomUUID(), expectedRevision: 0,
      mutationId: randomUUID(), agent: { kind, model: null, effort: null } };
    return { ...input, runId: reserveTeamMemberRun(store, input).run.id };
  };
  return { get store() { return store; }, project, second, card, owner, robin, kim, scope, client, roster, raw, run,
    async restart() {
      await service.close(); store.close();
      store = new StudioStore(file); service = new TeamCoordinatorHttp(store); address = await service.start();
    } };
}

it('shows everybody in the project which providers a member has set up, across the devices of that member', async () => {
  const f = await fixture();
  expect((await f.roster()).get(f.robin.member.id)).toEqual([]);
  const laptop = randomUUID(), desk = randomUUID();
  expect(await f.client(f.robin).memberProviders(f.scope(f.robin), { deviceId: laptop, kinds: ['codex'] })).toEqual({ shown: true });
  await f.client(f.robin).memberProviders(f.scope(f.robin), { deviceId: desk, kinds: ['gemini', 'codex'] });
  for (const reader of [f.owner, f.robin, f.kim]) {
    const seen = await f.roster(reader);
    expect(seen.get(f.robin.member.id)).toEqual([{ kind: 'codex', setUpAt: expect.any(String), usedAt: null },
      { kind: 'gemini', setUpAt: expect.any(String), usedAt: null }]);
    expect(seen.get(f.owner.member.id)).toEqual([]);
  }
  // Which device said it, and how many there are, is nobody else's business.
  expect(JSON.stringify([...(await f.roster()).values()])).not.toMatch(new RegExp(`${laptop}|${desk}`));
  await f.restart();
  expect((await f.roster()).get(f.robin.member.id)).toHaveLength(2);
  // A program that is gone from the only device that had it is gone here, too.
  await f.client(f.robin).memberProviders(f.scope(f.robin), { deviceId: desk, kinds: [] });
  expect((await f.roster()).get(f.robin.member.id)!.map(item => item.kind)).toEqual(['codex']);
});

it('takes the last use only from a run that really started on a card of this project', async () => {
  const f = await fixture();
  const [first, next, other, own] = [f.card(f.project.id, 'Karte'), f.card(f.project.id, 'Abbruch'), f.card(f.second.id, 'Anderswo'), f.card(f.project.id, 'Eigenes')];
  const kinds = async () => (await f.roster()).get(f.robin.member.id)!;
  const reserved = f.run(f.robin, next.id, 'claude');
  expect(await kinds()).toEqual([]);
  cancelTeamMemberRun(f.store, reserved);
  expect(await kinds()).toEqual([]);
  const elsewhere = f.run(f.robin, other.id, 'gemini', f.second.id);
  claimTeamMemberRun(f.store, elsewhere);
  reportTeamMemberRun(f.store, { ...elsewhere, state: 'running' });
  expect(await kinds()).toEqual([]);
  expect((await f.roster(f.robin, f.second.id)).get(f.robin.member.id)!.map(item => item.kind)).toEqual(['gemini']);

  const started = f.run(f.robin, first.id, 'codex');
  claimTeamMemberRun(f.store, started);
  const at = new Date();
  reportTeamMemberRun(f.store, { ...started, state: 'running' }, at);
  // The end of the run is not a new use.
  reportTeamMemberRun(f.store, { ...started, state: 'failed', exitCode: 1 }, new Date(at.getTime() + 60_000));
  expect(await kinds()).toEqual([{ kind: 'codex', setUpAt: null, usedAt: at.toISOString() }]);
  const custom = f.run(f.robin, own.id, 'custom');
  claimTeamMemberRun(f.store, custom);
  reportTeamMemberRun(f.store, { ...custom, state: 'running' }, new Date(at.getTime() + 1_000));
  await f.client(f.robin).memberProviders(f.scope(f.robin), { deviceId: randomUUID(), kinds: ['gemini'] });
  // The newest use comes first, what was never used here comes last.
  expect((await kinds()).map(item => item.kind)).toEqual(['custom', 'codex', 'gemini']);
});

it('counts the runs that the host device itself started for its owner', async () => {
  const f = await fixture();
  const agent = f.store.saveAgent({ name: 'Privates Konto', kind: 'claude', command: 'claude', args: [], model: null, enabled: true });
  const session = f.store.createSession({ cardId: f.card(f.project.id, 'Lokal').id, agentId: agent.id });
  // Without a recorded launch nothing proves which program ran.
  expect((await f.roster()).get(f.owner.member.id)).toEqual([]);
  recordSessionLaunch(f.store, { sessionId: session.id, agentName: agent.name, agentKind: 'claude', mode: 'interactive', configuredModel: null,
    configuredEffort: null, profileArgumentCount: 0, sources: [], promptDelivery: 'none',
    git: { scope: 'project', head: null, dirty: null, checkedAt: new Date().toISOString() } });
  expect((await f.roster()).get(f.owner.member.id)).toEqual([{ kind: 'claude', setUpAt: null, usedAt: session.startedAt }]);
  expect((await f.roster()).get(f.robin.member.id)).toEqual([]);
  // What ran before the project was shared belongs to its owner alone.
  const move = (at: string) => f.store.db.prepare('UPDATE sessions SET started_at = ? WHERE id = ?').run(at, session.id);
  move('2026-01-01T10:00:00.000Z');
  expect((await f.roster()).get(f.owner.member.id)).toEqual([]);
  move(session.startedAt);
  f.store.db.prepare('INSERT INTO local_unstarted_sessions (session_id, recorded_at) VALUES (?, ?)').run(session.id, session.startedAt);
  expect((await f.roster()).get(f.owner.member.id)).toEqual([]);
});

it('lets every member hide the own providers on all devices and forgets what was reported', async () => {
  const f = await fixture();
  const report = { deviceId: randomUUID(), kinds: ['codex' as const] };
  const mine = f.client(f.kim), scope = f.scope(f.kim);
  expect(await mine.memberProviders(scope)).toEqual({ shown: true });
  await mine.memberProviders(scope, report);
  expect(await mine.memberProviders(scope, { shown: false })).toEqual({ shown: false });
  expect((await f.roster(f.robin)).get(f.kim.member.id)).toEqual([]);
  // Only the member itself learns that this is a choice.
  const marks = async (reader: Person) => (await f.client(reader).projectMembers(f.scope(reader))).filter(member => 'providersHidden' in member);
  expect((await marks(f.kim)).map(member => [member.id, member.providersHidden])).toEqual([[f.kim.member.id, true]]);
  expect(await marks(f.robin)).toEqual([]);
  expect(await marks(f.owner)).toEqual([]);
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_providers').pluck().get()).toBe(0);
  // Another device that has not heard of it yet cannot bring it back.
  expect(await mine.memberProviders(scope, { ...report, deviceId: randomUUID() })).toEqual({ shown: false });
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_providers').pluck().get()).toBe(0);
  await f.restart();
  expect(await f.client(f.kim).memberProviders(scope)).toEqual({ shown: false });
  const other = f.card(f.project.id, 'Karte');
  const started = f.run(f.robin, other.id, 'codex');
  claimTeamMemberRun(f.store, started);
  reportTeamMemberRun(f.store, { ...started, state: 'running' });
  await f.client(f.robin).memberProviders(f.scope(f.robin), { shown: false });
  expect((await f.roster()).get(f.robin.member.id)).toEqual([]);
  expect(await f.client(f.kim).memberProviders(scope, { shown: true })).toEqual({ shown: true });
  await f.client(f.kim).memberProviders(scope, report);
  expect((await f.roster(f.robin)).get(f.kim.member.id)).toHaveLength(1);
});

it('refuses other people, other projects and everything that is not a provider', async () => {
  const f = await fixture();
  const report = { deviceId: randomUUID(), kinds: ['codex'] };
  for (const person of [f.owner, f.kim]) {
    expect((await f.raw(person, f.robin.member.id)).status).toBe(403);
    expect((await f.raw(person, f.robin.member.id, report)).status).toBe(403);
    expect((await f.raw(person, f.robin.member.id, { shown: false })).status).toBe(403);
  }
  for (const body of [{}, { ...report, account: 'robin@example.invalid' }, { ...report, plan: 'pro' }, { ...report, kinds: ['custom'] },
    { ...report, kinds: ['codex', 'codex'] }, { ...report, kinds: 'codex' }, { ...report, kinds: ['gpt'] }, { ...report, deviceId: 'laptop' },
    { deviceId: report.deviceId }, { shown: 'no' }, { shown: true, ...report }])
    expect((await f.raw(f.robin, undefined, body)).status, JSON.stringify(body)).toBe(400);
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_providers').pluck().get()).toBe(0);
  setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.robin.member.id, 'none');
  expect((await f.raw(f.robin, undefined, report)).status).toBe(403);
  revokeTeamMember(f.store.db, f.owner.credential, f.robin.member.id);
  expect((await f.raw(f.robin, undefined, report)).status).toBe(401);
});

it('forgets a removed member, a silent device and more devices than one person plausibly has', async () => {
  const f = await fixture();
  const now = Date.now();
  const save = (person: Person, kinds: string[], at: number) => saveTeamProviders(f.store.db, person.credential, f.project.id,
    person.member.id, { deviceId: randomUUID(), kinds }, new Date(at));
  const seen = (person: Person, at = now) => (memberProviders(f.store.db, f.project.id, new Date(at)).get(person.member.id) ?? []).map(item => item.kind);
  save(f.robin, ['codex'], now - 29 * DAY);
  save(f.kim, ['gemini'], now);
  expect(seen(f.robin)).toEqual(['codex']);
  expect(seen(f.robin, now + 2 * DAY)).toEqual([]);
  // The next report of anybody clears what nobody can see any more.
  save(f.kim, ['gemini'], now + 2 * DAY);
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_providers WHERE member_id = ?').pluck().get(f.robin.member.id)).toBe(0);
  save(f.robin, ['claude'], now);
  for (let index = 1; index <= 10; index++) save(f.robin, ['codex'], now + index);
  expect(seen(f.robin)).toEqual(['codex']);
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_providers WHERE member_id = ?').pluck().get(f.robin.member.id)).toBe(10);
  revokeTeamMember(f.store.db, f.owner.credential, f.robin.member.id);
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_providers WHERE member_id = ?').pluck().get(f.robin.member.id)).toBe(0);
});

it('stays quiet with a server that does not know providers and drops what this app does not know', async () => {
  const f = await fixture();
  const old: typeof fetch = async (input, init) => {
    if (String(input).endsWith('/providers')) return new Response('{"error":"Not found"}', { status: 404 });
    const response = await fetch(input, init);
    const body = await response.json() as { members: Array<Record<string, unknown>> };
    for (const member of body.members) delete member.providers;
    return Response.json(body);
  };
  expect((await f.client(f.kim, old).projectMembers(f.scope(f.kim))).every(member => !('providers' in member))).toBe(true);
  await expect(f.client(f.kim, old).memberProviders(f.scope(f.kim))).rejects.toThrow(PROVIDERS_UNSUPPORTED);
  const answer = (providers: unknown): typeof fetch => async (input, init) => {
    const body = await (await fetch(input, init)).json() as { members: Array<Record<string, unknown>> };
    body.members[0]!.providers = providers;
    return Response.json(body);
  };
  const at = new Date().toISOString();
  const [first] = await f.client(f.kim, answer([{ kind: 'future', setUpAt: at, usedAt: null },
    { kind: 'codex', setUpAt: at, usedAt: null, account: 'robin@example.invalid' }])).projectMembers(f.scope(f.kim));
  expect(first!.providers).toEqual([{ kind: 'codex', setUpAt: at, usedAt: null }]);
  for (const bad of ['codex', [{ kind: 'codex', setUpAt: 'gestern', usedAt: null }], [{ kind: 'codex' }],
    [{ kind: 'codex', setUpAt: at, usedAt: null }, { kind: 'codex', setUpAt: at, usedAt: null }], Array(21).fill({ kind: 'future', setUpAt: at, usedAt: null })])
    await expect(f.client(f.kim, answer(bad)).projectMembers(f.scope(f.kim))).rejects.toThrow('invalid project roster');
});

const HOUR = 60 * 60_000;
const later = (ms: number) => new Date(Date.now() + ms).toISOString();
const level = (leftPercent: number, ago = 0) => ({ kind: 'codex' as const, measuredAt: later(-ago),
  windows: [{ leftPercent, minutes: 300, resetsAt: later(HOUR) }, { leftPercent: 81, minutes: 10_080, resetsAt: later(4 * DAY) }] });

it('shows a rest only while a device of the member shares it and forgets it with the next report', async () => {
  const f = await fixture();
  const laptop = randomUUID(), desk = randomUUID(), client = f.client(f.robin), scope = f.scope(f.robin);
  const shown = async () => (await f.roster()).get(f.robin.member.id)!.find(item => item.kind === 'codex')?.usage;
  await client.memberProviders(scope, { deviceId: laptop, kinds: ['codex', 'gemini'] });
  expect(await shown()).toBeUndefined();
  const old = level(62, 10 * 60_000), fresh = level(40);
  const { kind: _, ...seen } = fresh;
  await client.memberProviders(scope, { deviceId: laptop, kinds: ['codex'], usage: fresh });
  await client.memberProviders(scope, { deviceId: desk, kinds: ['codex'], usage: old });
  expect(await shown()).toEqual(seen);
  // This device stops sharing. The other one goes on with its own reading.
  await client.memberProviders(scope, { deviceId: laptop, kinds: ['codex'] });
  expect((await shown())!.windows[0]!.leftPercent).toBe(62);
  await client.memberProviders(scope, { shown: false });
  await client.memberProviders(scope, { shown: true });
  await client.memberProviders(scope, { deviceId: laptop, kinds: ['codex'] });
  expect(await shown()).toBeUndefined();
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_provider_usage').pluck().get()).toBe(0);
});

it('ends every window at its reset and never dates a reading into the future', async () => {
  const f = await fixture();
  const now = Date.now();
  saveTeamProviders(f.store.db, f.robin.credential, f.project.id, f.robin.member.id,
    { deviceId: randomUUID(), kinds: ['codex'], usage: { ...level(62), measuredAt: later(30 * 60_000) } }, new Date(now));
  const usage = (at: number) => memberProviders(f.store.db, f.project.id, new Date(at)).get(f.robin.member.id)![0]!.usage;
  expect(usage(now)!.measuredAt).toBe(new Date(now).toISOString());
  expect(usage(now)!.windows).toHaveLength(2);
  expect(usage(now + 2 * HOUR)!.windows.map(window => window.minutes)).toEqual([10_080]);
  expect(usage(now + 5 * DAY)).toBeUndefined();
});

it('takes nothing with a rest but the numbers', async () => {
  const f = await fixture();
  const good = level(62), send = (usage: unknown, kinds: unknown = ['codex']) => f.raw(f.robin, undefined, { deviceId: randomUUID(), kinds, usage });
  const [first] = good.windows;
  for (const usage of [null, [], { ...good, plan: 'pro' }, { ...good, kind: 'claude' }, { ...good, measuredAt: 'heute' }, { ...good, windows: [] },
    { ...good, windows: Array(5).fill(first) }, { ...good, windows: [{ ...first, leftPercent: 101 }] }, { ...good, windows: [{ ...first, leftPercent: 1.5 }] },
    { ...good, windows: [{ ...first, minutes: 0 }] }, { ...good, windows: [{ ...first, resetsAt: null }] }, { ...good, windows: [{ ...first, account: 'x' }] },
    { ...good, windows: [{ ...first, resetsAt: later(40 * DAY) }] },
    // A date may carry a comment. It would reach the whole team.
    { ...good, windows: [{ ...first, resetsAt: `${new Date(later(HOUR)).toUTCString()} (Pro)` }] }])
    expect((await send(usage)).status, JSON.stringify(usage)).toBe(400);
  expect((await send(good, ['gemini'])).status).toBe(400);
  expect((await send(good)).status).toBe(200);
  const answer = (usage: unknown): typeof fetch => async (input, init) => {
    const body = await (await fetch(input, init)).json() as { members: Array<Record<string, unknown>> };
    body.members[0]!.providers = [{ kind: 'codex', setUpAt: later(0), usedAt: null, usage }];
    return Response.json(body);
  };
  await expect(f.client(f.kim, answer({ measuredAt: later(0), windows: [{ leftPercent: 900, minutes: 300, resetsAt: later(HOUR) }] }))
    .projectMembers(f.scope(f.kim))).rejects.toThrow('invalid project roster');
});
