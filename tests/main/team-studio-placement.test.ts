import { createHash, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { writeModel } from '../../src/shared/block-model';
import type { TeamStudioRequest, TeamStudioResult } from '../../src/shared/team-studio-placement';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { setTeamMemberCodeAccess } from '../../src/main/team-code-access';
import { teamStudioPlacement } from '../../src/main/team-studio-placement';
import { teamCardFixture } from './team-card-fixture';

const model = writeModel([{ name: 'Support', shape: 'block', size: [2,3,4], at: [0,1.5,0], turn: [0,0,0], color: '#004477', look: 'plain', mirror: false }]);
const hash = (model: string, name: string) => createHash('sha256').update(JSON.stringify([model, name])).digest('hex');
function seal(result: TeamStudioResult, expected: 'bind' | 'ready' = 'ready') {
  expect(result.status).toBe(expected);
  if (!('seal' in result)) throw Error('Expected a sealed preview');
  return result.seal;
}
async function fixture() {
  const f = await teamCardFixture(), owner = f.client(), creationId = randomUUID(), name = 'Station';
  const keep = { ...f.scope, action: 'keepCreation' as const, creationId, kind: 'model' as const, name, model };
  await owner.teamCreations(f.scope, keep);
  const proof = { gameId: '5123456789', placeId: '123456789012345', creationId,
    modelHash: hash(model, name), anchorHash: 'a'.repeat(64) };
  const ask = (request: TeamStudioRequest) => owner.teamStudioPlacement(f.scope, request);
  const inspect = { ...proof, action: 'inspect' as const };
  const bind = async () => ask({ ...proof, action: 'bind', confirmed: true, seal: seal(await ask(inspect), 'bind') });
  const deliver = (token: string) => ({ ...proof, action: 'deliver' as const, seal: token, confirmed: true as const });
  return { f, owner, proof, keep, ask, inspect, bind, deliver };
}

it('requires separate owner and insertion approvals and rejects different targets, devices or evidence', async () => {
  const { f, inspect, ask, deliver } = await fixture();
  const admin = f.client(f.admin), scope = { ...f.scope, expectedMemberId: f.admin.member.id };
  expect(await admin.teamStudioPlacement(scope, inspect)).toEqual({ status: 'owner' });
  const token = seal(await ask(inspect), 'bind');
  const bind = { ...inspect, action: 'bind' as const, confirmed: true as const, seal: token };
  expect(await ask(deliver(token))).toEqual({ status: 'changed' });
  expect(await f.client().teamStudioPlacement(f.scope, bind)).toEqual({ status: 'changed' });
  expect(await ask({ ...bind, gameId: '600' })).toEqual({ status: 'changed' });
  await ask(inspect);
  const ready = seal(await ask(bind));
  expect(await ask({ ...inspect, gameId: '600' })).toEqual({ status: 'conflict' });
  expect(await ask({ ...inspect, placeId: '420' })).toEqual({ status: 'conflict' });
  expect(await ask({ ...deliver(ready), anchorHash: 'b'.repeat(64) })).toEqual({ status: 'changed' });
  expect(await ask({ ...deliver(ready), modelHash: 'b'.repeat(64) })).toEqual({ status: 'changed' });
  expect(await ask(deliver(ready))).toMatchObject({ status: 'deliver' });
  expect(await ask({ ...inspect, anchorHash: 'b'.repeat(64) })).toEqual({ status: 'conflict' });
});

it('serializes competing devices and persists only one dispatch after a restart', async () => {
  const { f, inspect, ask, bind, deliver } = await fixture();
  const admin = f.client(f.admin), scope = { ...f.scope, expectedMemberId: f.admin.member.id };
  const first = seal(await bind()), second = seal(await admin.teamStudioPlacement(scope, inspect));
  const results = await Promise.all([ask(deliver(first)), admin.teamStudioPlacement(scope, deliver(second))]);
  const sent = results.find(item => item.status === 'deliver');
  expect(sent).toEqual({ status: 'deliver', id: expect.stringMatching(/^[a-f0-9]{32}$/) });
  const read = { ...sent, status: 'verify' };
  expect(results.find(item => item.status === 'verify')).toEqual(read);
  await f.restart();
  expect(await f.client().teamStudioPlacement(f.scope, inspect)).toEqual(read);
  expect(await f.client().teamStudioPlacement(f.scope, deliver(first))).toEqual(read);
});

it('revokes an existing preview across a grant interruption and a temporary project pause', async () => {
  const { f, inspect, ask, bind, deliver } = await fixture();
  const editor = f.client(f.editor), scope = { ...f.scope, expectedMemberId: f.editor.member.id };
  const grant = (capability: 'start_agent' | 'accept_plan', on: boolean) =>
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, capability, on);
  const first = seal(await bind());
  grant('start_agent', true);
  expect(await editor.teamStudioPlacement(scope, inspect)).toEqual({ status: 'blocked' });
  grant('accept_plan', true);
  const next = seal(await editor.teamStudioPlacement(scope, inspect));
  grant('start_agent', false);
  grant('start_agent', true);
  expect(await editor.teamStudioPlacement(scope, deliver(next))).toEqual({ status: 'changed' });
  f.store.db.prepare('INSERT INTO project_run_pauses VALUES (?,?)').run(f.projectId, new Date().toISOString());
  expect(await ask(deliver(first))).toEqual({ status: 'blocked' });
  f.store.db.prepare('DELETE FROM project_run_pauses WHERE project_id=?').run(f.projectId);
  expect(await ask(deliver(first))).toEqual({ status: 'changed' });
});

it('does not reissue a lost response and rejects the same HTTP response on a new request', async () => {
  const { f, inspect, bind, deliver } = await fixture();
  await bind();
  let lost: Response | undefined;
  const device = f.client(undefined, async (address, init) => {
    const response = await fetch(address, init);
    if ((await response.clone().json()).result?.status === 'deliver') {
      lost = response;
      throw Error('Simulated connection loss');
    }
    return response;
  });
  const request = deliver(seal(await device.teamStudioPlacement(f.scope, inspect)));
  await expect(device.teamStudioPlacement(f.scope, request)).rejects.toThrow();
  expect(lost).toBeDefined();
  const read = await device.teamStudioPlacement(f.scope, request);
  expect(read.status).toBe('verify');
  const replay = f.client(undefined, async () => lost!);
  await expect(replay.teamStudioPlacement(f.scope, request)).rejects.toThrow('Studio-Bestätigung');
  await f.restart();
  expect(await f.client().teamStudioPlacement(f.scope, inspect)).toEqual(read);
});

it('tracks the first model even when its series is created after dispatch and when an identical copy is saved', async () => {
  const { f, owner, keep, inspect, ask, bind, deliver } = await fixture();
  expect(await ask(deliver(seal(await bind())))).toMatchObject({ status: 'deliver' });
  const next = { ...keep, action: 'keepCreationVersion' as const, model: model.replace('#004477', '#333333'),
    creationId: randomUUID(), versionOf: keep.creationId };
  await owner.teamCreations(f.scope, next);
  expect(await ask(inspect)).toEqual({ status: 'changed' });
  expect(await ask({ ...inspect, creationId: next.creationId, modelHash: hash(next.model, next.name) })).toEqual({ status: 'conflict' });
  await owner.teamCreations(f.scope, { ...f.scope, action: 'removeCreation', creationId: next.creationId });
  const copy = { ...keep, creationId: randomUUID(), name: 'Another name' };
  await owner.teamCreations(f.scope, copy);
  expect(await ask({ ...inspect, creationId: copy.creationId, modelHash: hash(copy.model, copy.name) })).toEqual({ status: 'conflict' });
});

it('blocks pending checks, revoked code access, changed card evidence and an unresolved joint decision', async () => {
  const { f, owner, keep, inspect, ask, bind, deliver } = await fixture();
  const ready = seal(await bind()), cardId = f.card.id, id = keep.creationId;
  await owner.teamCreations(f.scope, { ...f.scope, action: 'setChecks', kinds: ['model'], people: [] });
  const extra = { ...keep, expectedMemberId: f.admin.member.id, creationId: randomUUID() };
  const admin = f.client(f.admin), scope = { ...f.scope, expectedMemberId: extra.expectedMemberId };
  await admin.teamCreations(scope, extra);
  expect(await ask({ ...inspect, creationId: extra.creationId })).toEqual({ status: 'changed' });
  const token = seal(await admin.teamStudioPlacement(scope, inspect));
  setTeamMemberCodeAccess(f.store.db, scope.expectedMemberId, false);
  expect(await admin.teamStudioPlacement(scope, inspect)).toEqual({ status: 'blocked' });
  setTeamMemberCodeAccess(f.store.db, scope.expectedMemberId, true);
  expect(await admin.teamStudioPlacement(scope, deliver(token))).toEqual({ status: 'changed' });
  await owner.teamCreations(f.scope, { ...f.scope, action: 'hangCreation', creationId: id, cardId, on: true });
  expect(await ask(deliver(ready))).toEqual({ status: 'changed' });
  const group = randomUUID(), db = f.store.db;
  db.prepare(`INSERT INTO team_coordination_groups (id,workspace_id,project_id,revision,agreement,updated_by,updated_at)
    VALUES (?,?,?,1,'Station',?,?)`).run(group, f.scope.workspaceId, f.projectId, f.scope.expectedMemberId, new Date().toISOString());
  db.prepare('INSERT INTO team_coordination_cards(card_id,group_id,position,plan_hash) VALUES (?,?,0,?)').run(cardId, group, 'a'.repeat(64));
  const linked = seal(await ask(inspect));
  db.prepare('INSERT INTO team_conflicts(group_id,revision,first_id,second_id) VALUES (?,1,?,?)').run(group, randomUUID(), randomUUID());
  expect(await ask(deliver(linked))).toEqual({ status: 'changed' });
  expect(await ask(inspect)).toEqual({ status: 'changed' });
});

it('accepts only explicit, unexpired confirmations of exact project and game IDs', async () => {
  const { f, inspect } = await fixture();
  const device = randomUUID(), listener = randomUUID(), now = Date.now();
  const send = (q: unknown, offset = 0) => teamStudioPlacement(f.store, f.owner.credential,
    f.projectId, q, now + offset, listener, false).result;
  const request = { ...f.scope, ...inspect, device, nonce: randomUUID() };
  const bind = { ...request, action: 'bind', confirmed: true, seal: seal(send(request), 'bind') };
  expect(() => send({ ...bind, confirmed: false })).toThrow();
  expect(() => send({ ...bind, expectedMemberId: f.admin.member.id })).toThrow();
  expect(() => send({ ...bind, workspaceId: randomUUID() })).toThrow();
  expect(() => send({ ...bind, gameId: '0' })).toThrow();
  expect(() => send({ ...bind, placeId: '9007199254740993' })).toThrow();
  expect(() => send({ ...bind, command: 'append' })).toThrow();
  expect(send(bind, 120_000)).toEqual({ status: 'changed' });
  expect(send(request, 120_001)).toMatchObject({ status: 'bind' });
});
