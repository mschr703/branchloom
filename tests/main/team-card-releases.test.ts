import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { cardWaits, freeCards } from '../../src/main/card-waits';
import { cardRunGate } from '../../src/main/parallel-runs';
import { markCardReferences } from '../../src/main/card-reference';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { postTeamCoordination, saveTeamCoordination } from '../../src/main/team-coordination';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace, claimHostedTeamInvite, requireHostedAccount } from '../../src/main/team-hosted-accounts';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { teamRunGate } from '../../src/main/team-run-gate';
import { hasSupersededInput } from '../../src/main/team-run-handoff';
import { changeTeamAgentBase, claimTeamMemberRun, createTeamMemberInvite, reportTeamMemberRun, reserveTeamMemberRun,
  setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import { checkedTeamRunGate, TEAM_RUN_BLOCKED, TEAM_RUN_READY, TEAM_RUN_WAITING } from '../../src/shared/team-run-gate';
import type { TeamPlanOperation } from '../../src/shared/team-workflow-plan';
import { checkedTeamCardRelease, checkedTeamCardReleaseResult, gateWithHands, handCanRelease, handLinks, olderRunGate, TEAM_RELEASE_AGREEMENT, TEAM_RELEASE_BUSY,
  TEAM_RELEASE_CHANGED, TEAM_RELEASE_DENIED, TEAM_RELEASE_INVALID, TEAM_RELEASE_OPEN, TEAM_RELEASE_UNSUPPORTED, type TeamCardRelease } from '../../src/shared/team-card-releases';

/** A hosted project with an owner, an admin and a developer, each with an own app. All names are invented. */
async function fixture() {
  const dataDirectory = mkdtempSync(join(tmpdir(), 'branchloom-team-release-'));
  const file = join(dataDirectory, 'team.sqlite');
  let store = new StudioStore(file);
  let server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, true);
  onTestFinished(async () => {
    await server.close();
    store.close();
    rmSync(dataDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(store, {
    dataDirectory, workspaceName: 'Synthetic', projectName: 'Example', ownerName: 'Owner' });
  const credential = readFileSync(credentialFile, 'utf8').trim();
  const owner = { id: requireHostedAccount(store.db, credential).memberId, credential };
  const invite = (role: 'admin' | 'developer') => {
    const token = randomBytes(32).toString('base64url');
    const inviteSecret = createTeamMemberInvite(store.db, credential, workspaceId, role).secret;
    const { member } = claimHostedTeamInvite(store.db, { inviteSecret, requestId: randomUUID(), credential: token, displayName: role });
    return { id: member.id, credential: token };
  };
  const admin = invite('admin'), developer = invite('developer');
  for (const capability of ['manage_task', 'start_agent'] as const) setTeamCapabilityGrant(store.db, credential, projectId, developer.id, capability, true);
  changeTeamAgentBase(store, credential, projectId, true, { kind: 'commit', commit: 'a'.repeat(40), expectedRevision: 0 });
  const column = (name: string) => store.snapshot(projectId).columns.find(item => item.name === name)!.id;
  const create = (title: string) => store.createCard({ title, projectId, columnId: column('Executing'), description: 'Private synthetic brief' }).id;
  const first = create('Build the counter'), next = create('Add the sign');
  let coordinatorUrl = await server.start();
  const client = (member = owner, url = coordinatorUrl) => new TeamRemoteClient({
    get: async () => ({ workspaceId, projectId, memberId: member.id, credential: member.credential, coordinatorUrl: url }),
  } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
  const revision = (id: string) => store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(id) as number;
  const order = (action: 'add' | 'remove' = 'add', childCardId = next, prerequisiteCardId = first) => client().changeTeamRunOrder({ workspaceId, projectId,
    expectedMemberId: owner.id, childCardId, prerequisiteCardId, action, confirmed: true, expectedChildRevision: revision(childCardId),
    expectedPrerequisiteRevision: revision(prerequisiteCardId), mutationId: randomUUID() });
  const move = (name: string, id = first, member = developer) => client(member).changeBoard({ workspaceId, projectId, expectedMemberId: member.id,
    action: 'move', columnId: column(name), mutationId: randomUUID(), cards: [{ cardId: id, from: store.card(id).columnId, revision: revision(id) }] });
  const change = (input: Partial<TeamCardRelease> = {}): TeamCardRelease => ({ workspaceId, projectId, expectedMemberId: admin.id, cardId: first,
    expectedRevision: revision(input.cardId ?? first), cardIds: [next], released: true, ...input });
  const release = (input: Partial<TeamCardRelease> = {}, member = admin) => client(member).releaseTeamCards(change({ expectedMemberId: member.id, ...input }));
  const board = (member = developer) => client(member).board({ workspaceId, projectId });
  const read = async (id = next, member = developer) => (await board(member)).cards.find(card => card.id === id)!;
  const link = async (id = next, member = developer) => (await read(id, member)).runGate?.dependencies[0];
  const raw = (suffix: string, body?: object, member = admin) => fetch(coordinatorUrl + '/v1/projects/' + projectId + suffix, {
    method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + member.credential, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const reserve = (cardId: string, member = developer) => {
    const { run, coordination } = reserveTeamMemberRun(store, { credential: member.credential, projectId, cardId, deviceId: randomUUID(),
      mutationId: randomUUID(), expectedRevision: revision(cardId), coordinationVersion: 1 }, new Date(), true);
    return { credential: member.credential, projectId, deviceId: run.deviceId, runId: run.id, coordination };
  };
  const begin = (cardId: string, member = developer) => {
    const claim = reserve(cardId, member);
    expect(claimTeamMemberRun(store, claim, true).claimed).toBe(true);
    reportTeamMemberRun(store, { ...claim, state: 'running' });
    return claim;
  };
  const finish = (claim: ReturnType<typeof begin>) => reportTeamMemberRun(store, { ...claim, state: 'succeeded', exitCode: 0, changedPaths: ['sign.txt'] });
  return { get store() { return store; }, workspaceId, projectId, owner, admin, developer, first, next, create, column, client, revision, order, move, change, release,
    board, read, link, raw, begin, finish, gate: (id = next) => teamRunGate(store, projectId, id, true),
    saved: () => store.db.prepare('SELECT count(*) FROM card_dependency_releases').pluck().get(),
    async restart() {
      await server.close();
      store.close();
      store = new StudioStore(file);
      server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, true);
      coordinatorUrl = await server.start();
    } };
}

it('asks once a person finished the card and releases the next one for everybody', async () => {
  const f = await fixture();
  await f.order();
  expect((await f.board()).supportsCardReleases).toBe(true);
  // An open card gives nobody a reason to confirm anything.
  expect(await f.link()).toMatchObject({ status: 'blocked', detail: TEAM_RUN_WAITING.missing });
  expect((await f.link())!.hand).toBeUndefined();
  await f.move('Done');
  for (const member of [f.owner, f.admin, f.developer]) expect(await f.link(f.next, member)).toMatchObject({ status: 'blocked', hand: { releasedAt: null } });
  const before = f.revision(f.next);
  expect(await f.release()).toEqual({ cardId: f.first, released: true, cardIds: [f.next], free: [f.next] });
  for (const member of [f.owner, f.admin, f.developer]) {
    const card = await f.read(f.next, member);
    expect(card.runGate).toEqual({ cardId: f.next, canStart: true, dependencies: [{ prerequisiteCardId: f.first, source: 'manual', status: 'released', runId: null,
      detail: TEAM_RUN_READY.released, waits: TEAM_RUN_WAITING.missing, hand: { releasedAt: expect.any(String), by: f.admin.id } }] });
  }
  // The card itself did not change, so nobody's open editor becomes outdated.
  expect(f.revision(f.next)).toBe(before);
  const saved = await f.link();
  await f.restart();
  expect(await f.link()).toEqual(saved);
  // The first answer stays. A second one would look like a new decision to a run that already started.
  expect(await f.release({}, f.owner)).toMatchObject({ free: [f.next] });
  expect(await f.link()).toEqual(saved);
  expect(await f.release({ released: false })).toEqual({ cardId: f.first, released: false, cardIds: [f.next], free: [] });
  expect(await f.link()).toMatchObject({ status: 'blocked', hand: { releasedAt: null } });
  expect((await f.link())!.hand!.again).toBeUndefined();
});

it('also counts a card marked as completed without a column for finished work', async () => {
  const f = await fixture();
  await f.order();
  f.store.setCardCompleted({ id: f.first, completed: true });
  expect(await f.link()).toMatchObject({ status: 'blocked', hand: { releasedAt: null } });
  await f.release();
  expect((await f.read()).runGate!.canStart).toBe(true);
});

it('leaves the decision to an owner or admin who may accept plans', async () => {
  const f = await fixture();
  await f.order();
  await f.move('Done');
  await expect(f.release({}, f.developer)).rejects.toThrow('not permitted');
  const answer = await f.raw(`/cards/${f.first}/release`, f.change({ expectedMemberId: f.developer.id }), f.developer);
  expect([answer.status, await answer.json()]).toEqual([403, { error: TEAM_RELEASE_DENIED }]);
  // Nobody confirms in the name of someone else.
  expect((await f.raw(`/cards/${f.first}/release`, f.change({ expectedMemberId: f.owner.id }))).status).toBe(403);
  expect((await f.raw(`/cards/${f.first}/release`, f.change({ workspaceId: randomUUID() }))).status).toBe(403);
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.developer.id, 'accept_plan', true);
  await expect(f.release({}, f.developer)).rejects.toThrow('not permitted');
  setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.admin.id, 'read');
  await expect(f.release()).rejects.toThrow('not permitted');
  expect(f.saved()).toBe(0);
});

it('sends older apps the form they know and lets no unknown word through', async () => {
  const f = await fixture();
  const other = f.create('Paint the wall');
  await f.order();
  await f.order('add', other, f.next);
  await f.move('Done');
  await f.release();
  const answer = await (await f.raw('/board')).json() as { supportsCardReleases: boolean; cards: Array<{ id: string; runGate?: unknown; handFinished?: unknown }> };
  const card = answer.cards.find(item => item.id === f.next)!;
  expect(answer.supportsCardReleases).toBe(true);
  expect(checkedTeamRunGate(card.runGate, f.next)).toEqual({ cardId: f.next, canStart: false,
    dependencies: [{ prerequisiteCardId: f.first, source: 'manual', status: 'blocked', detail: TEAM_RUN_WAITING.missing, runId: null }] });
  expect(card.handFinished).toEqual([{ cardId: f.first, releasedAt: expect.any(String), by: f.admin.id }]);
  expect(answer.cards.find(item => item.id === f.first)).not.toHaveProperty('handFinished');
  expect(answer.cards.find(item => item.id === other)).toHaveProperty('runGate');
  expect(answer.cards.find(item => item.id === other)).not.toHaveProperty('handFinished');
  expect(JSON.stringify(answer)).not.toContain('Private synthetic brief');
});

it('treats a team server that does not offer releases like before', async () => {
  const f = await fixture();
  await f.order();
  await f.move('Done');
  const { supportsCardReleases: _, ...older } = await (await f.raw('/board')).json() as Record<string, unknown>;
  let answer: [number, unknown] = [200, older];
  const server = createServer((_request, response) => { response.writeHead(answer[0], { 'Content-Type': 'application/json' }).end(JSON.stringify(answer[1])); });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  onTestFinished(() => new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()); }));
  const app = f.client(f.admin, 'http://127.0.0.1:' + (server.address() as AddressInfo).port);
  const board = await app.board({ workspaceId: f.workspaceId, projectId: f.projectId });
  expect(board.supportsCardReleases).toBeUndefined();
  expect(board.cards.find(card => card.id === f.next)!.runGate!.dependencies[0]).toEqual({ prerequisiteCardId: f.first, source: 'manual', status: 'blocked',
    detail: TEAM_RUN_WAITING.missing, runId: null });
  for (const [status, error, message] of [[404, 'Not found', TEAM_RELEASE_UNSUPPORTED], [409, TEAM_RELEASE_OPEN, TEAM_RELEASE_OPEN], [409, 'C:\\private\\path', 'Team data changed. Reload before retrying.']] as const) {
    answer = [status, { error }];
    await expect(app.releaseTeamCards(f.change()), message).rejects.toThrow(message);
  }
});

it('asks again after a change, a reopened card, a new run or a new link', async () => {
  const f = await fixture();
  await f.order();
  await f.move('Done');
  const lapsed = async () => { expect(await f.link()).toMatchObject({ status: 'blocked', hand: { releasedAt: null, again: true } }); await f.release(); expect((await f.link())!.status).toBe('released'); };
  await f.release();
  // Who takes care of a finished card, its place and its priority say nothing about the work.
  await f.client(f.developer).assignCard({ workspaceId: f.workspaceId, projectId: f.projectId, cardId: f.first, assigneeMemberId: f.developer.id,
    expectedMemberId: f.developer.id, expectedRevision: f.revision(f.first), mutationId: randomUUID() });
  expect((await f.link())!.status).toBe('released');
  f.store.updateCard({ id: f.first, title: 'Build a longer counter' });
  await lapsed();
  f.store.updateCard({ id: f.first, description: 'Another synthetic brief' });
  await lapsed();
  f.store.updateCard({ id: f.first, plannedDueDate: '2028-03-02' });
  await lapsed();
  await f.move('Executing');
  expect((await f.link())!.hand).toBeUndefined();
  await f.move('Done');
  await lapsed();
  const run = f.begin(f.first);
  expect(await f.link()).toMatchObject({ status: 'blocked', detail: TEAM_RUN_WAITING.active });
  expect((await f.link())!.hand).toBeUndefined();
  reportTeamMemberRun(f.store, { ...run, state: 'failed', exitCode: 1 });
  expect((await f.link())!.detail).toBe(TEAM_RUN_WAITING.failed);
  await lapsed();
  await f.order('remove');
  await f.order();
  expect(await f.link()).toMatchObject({ status: 'blocked', hand: { releasedAt: null, again: true } });
});

it('needs no confirmation behind the result of a run', async () => {
  const f = await fixture();
  await f.order();
  f.finish(f.begin(f.first));
  f.store.setCardCompleted({ id: f.first, completed: true });
  expect(await f.link()).toMatchObject({ status: 'member' });
  expect((await f.link())!.hand).toBeUndefined();
});

it('refuses an open, busy, outdated or foreign card and then saves nothing at all', async () => {
  const f = await fixture();
  const other = f.create('Paint the wall'), alone = f.create('Order cups');
  await f.order();
  await f.order('add', other);
  await expect(f.release()).rejects.toThrow(TEAM_RELEASE_OPEN);
  const seen = f.change();
  await f.move('Done');
  await expect(f.release({ expectedRevision: seen.expectedRevision })).rejects.toThrow(TEAM_RELEASE_CHANGED);
  await expect(f.release({ cardIds: [f.next, alone] })).rejects.toThrow(TEAM_RELEASE_CHANGED);
  await expect(f.release({ cardIds: [f.next, randomUUID()] })).rejects.toThrow(TEAM_RELEASE_CHANGED);
  await expect(f.release({ cardId: randomUUID(), expectedRevision: 0 })).rejects.toThrow(TEAM_RELEASE_CHANGED);
  const run = f.begin(f.first);
  await expect(f.release()).rejects.toThrow(TEAM_RELEASE_BUSY);
  expect((await f.raw(`/cards/${f.first}/release`, f.change())).status).toBe(423);
  reportTeamMemberRun(f.store, { ...run, state: 'failed', exitCode: 1 });
  expect(f.saved()).toBe(0);
  f.store.setCardArchived({ id: f.first, archived: true });
  expect((await f.link())!.hand).toBeUndefined();
  await expect(f.release()).rejects.toThrow(TEAM_RELEASE_CHANGED);
  f.store.setCardArchived({ id: f.first, archived: false });
  markCardReferences(f.store, [f.first]);
  await expect(f.release()).rejects.toThrow(TEAM_RELEASE_CHANGED);
  expect(f.saved()).toBe(0);
});

it('releases several cards with one answer and names those that wait for nothing else', async () => {
  const f = await fixture();
  const other = f.create('Paint the wall');
  await f.order();
  await f.order('add', other);
  await f.order('add', other, f.next);
  await f.move('Done');
  expect(await f.release({ cardIds: [f.next, other] })).toEqual({ cardId: f.first, released: true, cardIds: [f.next, other], free: [f.next] });
  expect((await f.read(other)).runGate).toMatchObject({ canStart: false });
});

it('keeps an agreement with open questions in front of the confirmation', async () => {
  const f = await fixture();
  await f.order();
  await f.move('Done');
  const save = saveTeamCoordination(f.store, { credential: f.owner.credential, workspaceId: f.workspaceId, projectId: f.projectId, cardId: f.first, cardIds: [f.first, f.next],
    groupId: null, expectedRevision: 0, agreement: 'The sign hangs above the counter.' });
  await f.release();
  expect((await f.link())!.status).toBe('released');
  const run = f.begin(f.next);
  postTeamCoordination(f.store, { credential: f.developer.credential, workspaceId: f.workspaceId, projectId: f.projectId, cardId: f.next, groupId: save.group!.id,
    revision: save.group!.revision, runId: run.runId, deviceId: run.deviceId, mutationId: randomUUID(), kind: 'question', text: 'How wide is the sign?' });
  expect(await f.link()).toMatchObject({ status: 'blocked', detail: TEAM_RUN_WAITING.question });
  expect((await f.link())!.hand).toBeUndefined();
  await expect(f.release()).rejects.toThrow(TEAM_RELEASE_AGREEMENT);
  f.finish(run);
  f.store.updateCard({ id: f.first, title: 'Build a longer counter' });
  expect((await f.link())!.hand).toBeUndefined();
  await expect(f.release()).rejects.toThrow(TEAM_RELEASE_AGREEMENT);
});

it('does not accept a finished card that no longer fits its agreement', async () => {
  const f = await fixture();
  await f.order();
  saveTeamCoordination(f.store, { credential: f.owner.credential, workspaceId: f.workspaceId, projectId: f.projectId, cardId: f.first, cardIds: [f.first, f.next],
    groupId: null, expectedRevision: 0, agreement: 'The sign hangs above the counter.' });
  f.store.updateCard({ id: f.first, title: 'Build a longer counter' });
  await f.move('Done');
  expect(await f.link()).toMatchObject({ status: 'blocked', detail: TEAM_RUN_WAITING.agreement });
  expect((await f.link())!.hand).toBeUndefined();
  await expect(f.release()).rejects.toThrow(TEAM_RELEASE_AGREEMENT);
});

it('leaves an agreement with a field check to its proof', async () => {
  const f = await fixture();
  await f.order();
  saveTeamCoordination(f.store, { credential: f.owner.credential, workspaceId: f.workspaceId, projectId: f.projectId, cardId: f.first, cardIds: [f.first, f.next],
    groupId: null, expectedRevision: 0, agreement: 'Both cards use the same prices.', expectedMessages: 0,
    expectedCards: Object.fromEntries([f.first, f.next].map(id => [id, f.revision(id)])), check: { kind: 'json-fields', mappingCardId: f.next, mappingFile: 'shop.json', recordsCardId: f.first, recordsFile: 'prices.json' } });
  await f.move('Done');
  expect(await f.link()).toMatchObject({ status: 'blocked', detail: TEAM_RUN_WAITING.proof });
  expect((await f.link())!.hand).toBeUndefined();
  await expect(f.release()).rejects.toThrow(TEAM_RELEASE_AGREEMENT);
});

it('starts the released card and lets the one after it build on that run', async () => {
  const f = await fixture();
  const last = f.create('Take a picture');
  await f.order();
  await f.order('add', last, f.next);
  await f.move('Done');
  expect(() => f.begin(f.next)).toThrow(TEAM_RUN_BLOCKED);
  await f.release();
  const run = f.begin(f.next);
  // Nobody pulls the ground away from a running agent.
  await expect(f.release({ released: false })).rejects.toThrow(TEAM_RELEASE_BUSY);
  expect(hasSupersededInput(f.store.db, run.runId)).toBe(false);
  f.finish(run);
  expect(f.gate(last)).toMatchObject({ canStart: true, dependencies: [{ status: 'member', runId: run.runId }] });
  await f.restart();
  expect(f.gate(last).canStart).toBe(true);
  await f.release({ released: false });
  expect(hasSupersededInput(f.store.db, run.runId)).toBe(true);
  expect(f.gate(last)).toMatchObject({ canStart: false, dependencies: [{ status: 'blocked', detail: TEAM_RUN_WAITING.changed }] });
  // A new answer is a new decision. The run before it relied on the earlier one.
  await f.release();
  expect(f.gate(last).canStart).toBe(false);
});

it('does not build on a run whose released card was planned anew', async () => {
  const f = await fixture();
  await f.order();
  await f.move('Done');
  await f.release();
  const run = f.begin(f.next);
  f.finish(run);
  expect(hasSupersededInput(f.store.db, run.runId)).toBe(false);
  // Only the date. The device with the project does not count that as another revision.
  f.store.db.prepare("UPDATE cards SET planned_due_date='2028-03-02' WHERE id=?").run(f.first);
  expect(hasSupersededInput(f.store.db, run.runId)).toBe(true);
});

it('keeps answers of one device and answers of the team apart', async () => {
  const f = await fixture();
  await f.order();
  await f.move('Done');
  f.store.db.prepare(`INSERT INTO card_dependency_releases (child_card_id, prerequisite_card_id, content_revision, session_id, reopened, released_at)
    VALUES (?, ?, ?, NULL, 0, ?)`).run(f.next, f.first, f.revision(f.first), '2099-01-01T00:00:00.000Z');
  expect(await f.link()).toMatchObject({ status: 'blocked', hand: { releasedAt: null } });
  expect((await f.link())!.hand!.again).toBeUndefined();
  expect(cardRunGate(f.store, f.next).canStart).toBe(false);
  await f.release();
  expect((await f.read()).runGate!.canStart).toBe(true);
  // The device with the project starts under the same rules.
  expect(cardRunGate(f.store, f.next)).toMatchObject({ canStart: true, dependencies: [{ status: 'released' }] });
});

it('tells an open board at once, also when it is taken back, and accepts only the exact request', async () => {
  const f = await fixture();
  await f.order();
  await f.move('Done');
  const stop = new AbortController();
  const events: string[] = [];
  const stream = await fetch((await f.raw('/board')).url + '/events', { headers: { Authorization: 'Bearer ' + f.developer.credential }, signal: stop.signal });
  const reader = stream.body!.getReader();
  const signal = (async () => { try { for (;;) { const { done, value } = await reader.read(); if (done) return; events.push(new TextDecoder().decode(value)); } } catch { /* stopped below */ } })();
  await expect.poll(() => events.join('')).toContain('ready');
  await new Promise(done => setTimeout(done, 700));
  events.length = 0;
  const started = performance.now();
  await f.release();
  await expect.poll(() => events.join(''), { timeout: 2_000 }).toContain('event: board');
  expect(performance.now() - started).toBeLessThan(1_500);
  await new Promise(done => setTimeout(done, 700));
  events.length = 0;
  const again = performance.now();
  await f.release({ released: false });
  await expect.poll(() => events.join(''), { timeout: 2_000 }).toContain('event: board');
  expect(performance.now() - again).toBeLessThan(1_500);
  stop.abort();
  await signal;
  const valid = f.change();
  for (const wrong of [{ ...valid, approve: true }, { ...valid, cardIds: [] }, { ...valid, cardIds: [f.next, f.next] }, { ...valid, cardIds: [f.first] },
    { ...valid, released: 'yes' }, { ...valid, expectedRevision: -1 }, { ...valid, cardIds: Array.from({ length: 201 }, () => randomUUID()) }]) {
    expect(() => checkedTeamCardRelease(wrong)).toThrow(TEAM_RELEASE_INVALID);
    expect((await f.raw(`/cards/${f.first}/release`, wrong)).status, JSON.stringify(wrong).slice(0, 200)).toBe(400);
  }
  expect((await f.raw(`/cards/${f.next}/release`, valid)).status).toBe(400);
  expect((await f.raw(`/cards/${f.first}/release`, { ...valid, projectId: randomUUID() })).status).toBe(400);
  expect((await f.raw(`/cards/${f.first}/release?x=1`, valid)).status).toBe(400);
});

it('opens the data of an earlier version and keeps what a device released before', async () => {
  const f = await fixture();
  await f.order();
  const run = f.begin(f.first);
  f.finish(run);
  f.store.db.exec(`DROP TABLE card_dependency_releases;
    CREATE TABLE card_dependency_releases (
      child_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, prerequisite_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      content_revision INTEGER NOT NULL, session_id TEXT, reopened INTEGER NOT NULL, released_at TEXT NOT NULL,
      PRIMARY KEY (child_card_id, prerequisite_card_id));
    ALTER TABLE team_member_prerequisites DROP COLUMN released_at;`);
  f.store.db.prepare('INSERT INTO card_dependency_releases VALUES (?, ?, 0, NULL, 0, ?)').run(f.next, f.first, '2027-01-01T00:00:00.000Z');
  await f.restart();
  expect(f.store.db.prepare('SELECT released_at AS at, released_by AS by, content_hash AS hash FROM card_dependency_releases').all()).toEqual([{ at: '2027-01-01T00:00:00.000Z', by: null, hash: null }]);
  f.store.updateCard({ id: f.first, title: 'Build a longer counter' });
  await f.move('Done');
  expect(await f.link()).toMatchObject({ detail: TEAM_RUN_WAITING.changed, hand: { releasedAt: null } });
  await f.release();
  const next = f.begin(f.next);
  expect(f.store.db.prepare('SELECT released_at IS NOT NULL AS released FROM team_member_prerequisites WHERE run_id=?').get(next.runId)).toEqual({ released: 1 });
});

it.each(['confirm', 'archive'] as const)('does not bank a manual release while a separate workflow is still open (%s)', async action => {
  const f = await fixture();
  await f.order();
  await f.move('To Do');
  const plans = (operation: TeamPlanOperation) => f.client().teamWorkflowPlans({
    workspaceId: f.workspaceId, projectId: f.projectId, expectedMemberId: f.owner.id, operation });
  const command = () => ({ mutationId: randomUUID(), confirmed: true as const });
  const task = { id: randomUUID(), title: 'Build the counter', description: '', after: [],
    steps: [{ columnId: f.column('Done'), role: null, requireApproval: false, instruction: '' }] };
  const draft = (await plans({ ...command(), action: 'save', previous: null, plan: { name: 'Manual', tasks: [task] } })).selected!;
  const card = () => ({ cardId: f.first, revision: f.revision(f.first) });
  const applied = (await plans({ ...command(), action: 'apply', source: draft, columnId: f.column('To Do'), bindings: [card()] })).selected!;
  const selected = (await plans({ ...command(), action: 'advance', source: applied, step: 0, card: card(),
    stepRevision: applied.cards[0]!.progress!.revision })).selected!;
  expect(f.store.card(f.first).columnId).toBe(f.column('Done'));
  expect(await f.link()).toMatchObject({ source: 'manual', status: 'blocked', detail: TEAM_RUN_WAITING.plan });
  await expect(f.release()).rejects.toThrow(TEAM_RELEASE_CHANGED);
  expect(f.saved()).toBe(0);
  if (action === 'archive') await plans({ ...command(), action, source: selected });
  else await plans({ ...command(), action, source: selected, card: card(), step: 1, stepRevision: selected.cards[0]!.progress!.revision });
  await f.restart();
  expect(await f.link()).toMatchObject({ status: 'blocked', hand: { releasedAt: null } });
  expect(() => f.begin(f.next)).toThrow(TEAM_RUN_BLOCKED);
  expect(await f.release()).toMatchObject({ free: [f.next] });
  const consumer = f.begin(f.next);
  f.finish(consumer);
  expect(hasSupersededInput(f.store.db, consumer.runId)).toBe(false);
  await f.release({ released: false });
  expect(hasSupersededInput(f.store.db, consumer.runId)).toBe(true);
});

it('leaves the steps of a shared workflow to that workflow', async () => {
  const f = await fixture();
  const own = { columnId: f.column('Done'), role: null, requireApproval: false, instruction: '' };
  const one = { id: randomUUID(), title: 'Prepare', description: 'Shared brief', after: [], steps: [own] };
  const two = { id: randomUUID(), title: 'Print', description: 'Shared brief', after: [one.id], steps: [own] };
  const plans = (operation: TeamPlanOperation) => f.client().teamWorkflowPlans({ workspaceId: f.workspaceId, projectId: f.projectId, expectedMemberId: f.owner.id, operation });
  const source = (await plans({ action: 'save', previous: null, plan: { name: 'Release route', tasks: [one, two] }, mutationId: randomUUID(), confirmed: true })).selected!;
  const applied = (await plans({ action: 'apply', source, columnId: f.column('To Do'), bindings: [null, null], mutationId: randomUUID(), confirmed: true })).selected!;
  const [first, next] = applied.cards.map(card => card.cardId) as [string, string];
  f.store.setCardCompleted({ id: first, completed: true });
  expect(await f.link(next)).toMatchObject({ source: 'plan', status: 'blocked', detail: TEAM_RUN_WAITING.plan });
  expect((await f.link(next))!.hand).toBeUndefined();
  await expect(f.release({ cardId: first, cardIds: [next] })).rejects.toThrow(TEAM_RELEASE_CHANGED);
  expect(cardWaits(f.store, f.projectId)[next]).toMatchObject([{ cardId: first, source: 'plan', state: 'open' }]);
  expect(cardRunGate(f.store, next).canStart).toBe(false);
  expect(freeCards(f.store).has(next)).toBe(false);
  f.store.setCardCompleted({ id: first, completed: false });
  const step = (source: typeof applied) => ({ source, card: { cardId: first, revision: f.revision(first) }, mutationId: randomUUID(), confirmed: true as const });
  const selected = (await plans({ action: 'advance', ...step((await plans({ action: 'read', select: applied.id })).selected!), step: 0 })).selected!;
  // Its column says finished. Only the confirmation of the step counts, not even an answer from the time before the workflow.
  expect(f.store.card(first).columnId).toBe(f.column('Done'));
  f.store.db.prepare(`INSERT INTO card_dependency_releases (child_card_id, prerequisite_card_id, content_revision, session_id, reopened, released_at, released_by)
    VALUES (?, ?, ?, NULL, 0, '2099-01-01T00:00:00.000Z', ?)`).run(next, first, f.revision(first), f.owner.id);
  expect(cardWaits(f.store, f.projectId)[next]).toEqual([{ cardId: first, title: 'Prepare', source: 'plan', state: 'open', revision: f.revision(first),
    reason: 'Der vorherige Team-Ablauf ist noch nicht bestätigt.' }]);
  expect(cardRunGate(f.store, next).dependencies[0]!.hand).toBeUndefined();
  await plans({ action: 'confirm', ...step(selected), step: 1, stepRevision: selected.cards[0]!.progress!.revision });
  expect(cardWaits(f.store, f.projectId)[next]).toEqual([{ cardId: first, title: 'Prepare', source: 'plan', state: 'done', revision: f.revision(first) }]);
  expect(cardRunGate(f.store, next).canStart).toBe(true);
});

it('asks a person only about what a look at the finished card can answer', () => {
  const answerable = Object.entries(TEAM_RUN_WAITING).filter(([, detail]) => handCanRelease({ status: 'blocked', detail, source: 'manual' })).map(([name]) => name);
  expect(answerable).toEqual(['missing', 'local', 'failed', 'unverified', 'access', 'changed', 'base']);
  expect(handCanRelease({ status: 'blocked', detail: TEAM_RUN_WAITING.missing, source: 'plan' })).toBe(false);
  expect(handCanRelease({ status: 'member', detail: TEAM_RUN_READY.member, source: 'manual' })).toBe(false);
});

it('puts the two parts of a card together again and refuses what does not fit', () => {
  const [cardId, one, two, by] = Array.from({ length: 4 }, () => randomUUID()) as [string, string, string, string];
  const releasedAt = '2027-01-01T00:00:00.000Z';
  const link = (prerequisiteCardId: string, detail: string = TEAM_RUN_WAITING.failed) => ({ prerequisiteCardId, source: 'manual' as const, status: 'blocked' as const, detail, runId: null });
  const older = { cardId, canStart: false, dependencies: [link(one), link(two)] };
  const both = [{ cardId: one, releasedAt, by }, { cardId: two, releasedAt: null, again: true as const }];
  const gate = gateWithHands(older, both);
  expect(gate).toMatchObject({ canStart: false, dependencies: [{ status: 'released', waits: TEAM_RUN_WAITING.failed, hand: { releasedAt, by } }, { status: 'blocked', hand: { releasedAt: null, again: true } }] });
  // And back, for an app that knows only the older form.
  expect([olderRunGate(gate), handLinks(gate)]).toEqual([older, both]);
  expect(gateWithHands(older, both.map(item => ({ cardId: item.cardId, releasedAt }))).canStart).toBe(true);
  const [first] = both;
  for (const wrong of [first, [first, first], [first, both[1], { cardId: randomUUID(), releasedAt }], [{ ...first, cardId: randomUUID() }], [{ ...first, by: 'Ben' }], [{ ...first, again: false }],
    [{ ...first, note: 'x' }], [{ cardId: one }], [{ ...first, releasedAt: 1 }], [{ ...first, releasedAt: '2027-01-01' }], [{ ...first, releasedAt: 'soon' }]]) {
    expect(() => gateWithHands(older, wrong), JSON.stringify(wrong)).toThrow('Invalid team card prerequisites.');
  }
  // Nobody can answer for an open question, whatever a server says.
  expect(() => gateWithHands({ ...older, dependencies: [link(one, TEAM_RUN_WAITING.question)] }, [first])).toThrow('Invalid team card prerequisites.');
});

it('accepts only the answer to its own request', () => {
  const [workspaceId, projectId, expectedMemberId, cardId, one, two] = Array.from({ length: 6 }, () => randomUUID()) as [string, string, string, string, string, string];
  const input: TeamCardRelease = { workspaceId, projectId, expectedMemberId, cardId, expectedRevision: 1, cardIds: [one, two], released: true };
  const answer = { cardId, released: true, cardIds: [one, two], free: [two] };
  expect(checkedTeamCardReleaseResult(answer, input)).toEqual(answer);
  for (const wrong of [null, { ...answer, cardId: one }, { ...answer, released: false }, { ...answer, cardIds: [one] }, { ...answer, cardIds: [two, one] },
    { ...answer, free: [cardId] }, { ...answer, free: [two, two] }, { ...answer, free: 'all' }, { ...answer, note: 'x' }]) {
    expect(() => checkedTeamCardReleaseResult(wrong, input), JSON.stringify(wrong)).toThrow(TEAM_RELEASE_INVALID);
  }
});
