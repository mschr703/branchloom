import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { TeamModelInsert } from '../../src/main/team-model-insert';
import { TeamRemoteAccessDeniedError } from '../../src/main/team-remote-client';
import { inspectArea, mountScript } from '../../src/main/studio-placement-script';
import { writeModel } from '../../src/shared/block-model';
import type { RobloxStudio } from '../../src/main/roblox-studio';
import { teamCardFixture } from './team-card-fixture';

const model = writeModel([{ name: 'Bench', shape: 'block', size: [2,3,4], at: [0,1.5,0], turn: [0,0,0], color: '#004477', look: 'plain', mirror: false }]);
const game = { gameId: '5123456789', placeId: '123456789012345' };
const anchor = { name: 'Station', lineage: ['Part:Station'], frame: [1,2,3,1,0,0,0,1,0,0,0,1], source: 'BasePart' as const, size: [10,1,10] };

async function setup() {
  const f = await teamCardFixture(), owner = f.client(), creationId = randomUUID(), name = 'Bench';
  await owner.teamCreations(f.scope, { ...f.scope, action: 'keepCreation', creationId, kind: 'model', name, model });
  const call = { team: { workspaceId: f.scope.workspaceId, expectedMemberId: f.scope.expectedMemberId },
    projectId: f.scope.projectId, creationId, expectedModel: model };
  const state = { now: 1000, inserted: 0, checks: 0, read: 0, revision: 'one', lose: false, clear: true, enabled: true };
  const liveAddition: RobloxStudio['liveAddition'] = async (_projectId, work) =>
    work({ key: 'place:' + game.placeId, name: 'World', nameOnly: false, revision: state.revision, game }, async (code, commit) => {
      if (code === inspectArea) return JSON.stringify(anchor);
      if (commit) {
        expect(commit()).toBe(true);
        state.inserted++;
        if (state.lose) throw new Error('lost response');
        return 'ADDED';
      }
      if (code.includes('return "CLEAR"')) {
        expect(code).not.toContain('obj.Parent = workspace');
        state.checks++;
        return state.clear ? 'CLEAR' : 'OCCUPIED';
      }
      expect(code).not.toContain('Instance.new');
      state.read++;
      return state.inserted ? 'PRESENT' : 'ABSENT';
    });
  const create = (remote = owner) => new TeamModelInsert({ liveAddition },
    { studioModel: async () => ({ model, name }) }, remote, () => state.enabled, () => state.now);
  const api = create();
  const inspect = { ...call, action: 'inspect' as const, live: true as const, limitHeight: 8 };
  const preview = async () => {
    const next = await api.request(inspect);
    if (next.status !== 'preview') throw Error(next.status);
    return next;
  };
  const bind = async () => {
    const p = await preview();
    expect(p.live).toEqual({ ...game, bind: true });
    const answer = await api.request({ ...call, action: 'bind', token: p.token, confirmed: true });
    expect(answer).toMatchObject({ status: 'preview', live: { bind: false, ...game } });
    expect(state.inserted).toBe(0);
    return { ...call, action: 'confirm' as const, token: p.token, confirmed: true as const };
  };
  return { f, owner, state, api, create, call, inspect, preview, bind };
}

it('binds an exact game and grants one addition through the real team coordinator', async () => {
  const { state, api, bind, inspect } = await setup();
  const confirmed = await bind();
  const results = await Promise.all([api.request(confirmed), api.request(confirmed)]);
  expect(results.map(x => x.status)).toEqual(['live-present', 'changed']);
  expect(await api.request(inspect)).toEqual({ status: 'live-present' });
  expect(state).toMatchObject({ inserted: 1, read: 2 });
});

it('reports lost permission separately from a failed target check before dispatch', async () => {
  const { owner, state, api, inspect } = await setup();
  const send = vi.spyOn(owner, 'teamStudioPlacement');
  for (const status of [401, 403] as const) {
    send.mockRejectedValueOnce(new TeamRemoteAccessDeniedError(status));
    expect(await api.request(inspect)).toEqual({ status: 'blocked' });
  }
  send.mockRejectedValueOnce(Error('Connection failed'));
  expect(await api.request(inspect)).toEqual({ status: 'live-target' });
  expect(state.inserted).toBe(0);
});

it('recovers a missing Studio response only by reading across a server and app restart', async () => {
  const { state, api, create, f, bind, inspect } = await setup();
  state.lose = true;
  expect(await api.request(await bind())).toEqual({ status: 'live-unknown' });
  await f.restart();
  expect(await create(f.client()).request(inspect)).toEqual({ status: 'live-present' });
  expect(state).toMatchObject({ inserted: 1, read: 1 });
});

it.each(['cancel', 'lost', 'revoked', 'expired', 'disabled'])('reports an uncertain team binding after dispatch on %s', async reason => {
  const { owner, state, api, call, preview } = await setup();
  const { token } = await preview(), send = owner.teamStudioPlacement.bind(owner);
  let stop: string | undefined;
  const sent = vi.spyOn(owner, 'teamStudioPlacement').mockImplementation(async (scope, request) => {
    const response = await send(scope, request);
    if (request.action === 'bind') {
      if (reason === 'cancel') stop = (await api.request({ ...call, action: 'cancel', token })).status;
      if (reason === 'lost') throw new Error('lost reply');
      if (reason === 'revoked') throw new TeamRemoteAccessDeniedError(403);
      if (reason === 'expired') state.now += 120000;
      if (reason === 'disabled') state.enabled = false;
    }
    return response;
  });
  const result = await api.request({ ...call, action: 'bind', token, confirmed: true });
  if (reason === 'cancel') expect(stop).toBe('bind-unknown');
  expect(result.status).toBe('bind-unknown');
  state.enabled = true;
  expect((await api.request({ ...call, action: 'confirm', token, confirmed: true })).status).toBe('changed');
  expect((await preview()).live).toEqual({ ...game, bind: false });
  expect(sent.mock.calls.map(([, request]) => request.action)).toEqual(['inspect', 'bind', 'inspect']);
  expect(state.inserted).toBe(0);
});

it('cancels a team binding before dispatch without registering the game', async () => {
  const { owner, state, api, call, preview } = await setup();
  const { token } = await preview(), sent = vi.spyOn(owner, 'teamStudioPlacement');
  const pending = api.request({ ...call, action: 'bind', token, confirmed: true });
  expect(await api.request({ ...call, action: 'cancel', token })).toEqual({ status: 'cancelled' });
  await pending;
  expect(sent).not.toHaveBeenCalled();
  expect((await preview()).live).toEqual({ ...game, bind: true });
  expect(state.inserted).toBe(0);
});

it('does not send after cancellation even when the reservation response was still in flight', async () => {
  const { owner, state, api, bind, inspect } = await setup();
  const confirmed = await bind(), send = owner.teamStudioPlacement.bind(owner);
  let release!: () => void, entered!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const called = new Promise<void>(resolve => { entered = resolve; });
  vi.spyOn(owner, 'teamStudioPlacement').mockImplementation(async (scope, request) => {
    const response = await send(scope, request);
    if (request.action === 'deliver') { entered(); await waiting; }
    return response;
  });
  const pending = api.request(confirmed);
  await called;
  const cancelled = await api.request({ ...confirmed, action: 'cancel' });
  release();
  expect(cancelled.status).toBe('live-unknown');
  expect((await pending).status).toBe('live-unknown');
  expect((await api.request(inspect)).status).toBe('live-unknown');
  expect(state.inserted).toBe(0);
});

it.each(['blocked', 'expired', 'changed', 'cancelled'])('never dispatches when %s after approval', async condition => {
  const { state, api, bind } = await setup();
  const confirmed = await bind();
  if (condition === 'blocked') state.clear = false;
  if (condition === 'expired') state.now += 120000;
  if (condition === 'changed') state.revision = 'different window';
  if (condition === 'cancelled') await api.request({ ...confirmed, action: 'cancel' });
  const result = await api.request(confirmed);
  expect(result.status).toBe(condition === 'blocked' ? 'occupied' : 'changed');
  expect(state.inserted).toBe(0);
});

it('validates the live game identifiers and only appends in the final check', () => {
  const script = mountScript('a'.repeat(32), anchor, model, 'Bench', 'add', 8, game);
  expect(script).toContain('game.PlaceId ~= ' + game.placeId);
  expect(script).toContain('game.GameId ~= ' + game.gameId);
  // Default spatial queries ignore parts with CanQuery off and whole collision groups.
  // Both the read-only probe and the last check must inspect those objects too.
  for (const code of [script, mountScript('a'.repeat(32), anchor, model, 'Bench', 'probe', 8, game)]) {
    expect(code).toContain('workspace:GetDescendants()');
    expect(code).toContain('part.CFrame:ToObjectSpace(hit.CFrame)');
    expect(code).not.toContain('workspace:GetPartBoundsInBox(');
    expect(code).toContain('return "OCCUPIED"');
  }
  expect(script).toContain('or not clear()');
  expect(script.lastIndexOf('or not clear()')).toBeLessThan(script.indexOf('obj.Parent = workspace'));
  expect(script).toContain('obj.Parent = workspace');
  expect(() => mountScript('a'.repeat(32), anchor, model, 'Bench', 'add', 8, { ...game, gameId: '0' })).toThrow();
  expect(() => mountScript('a'.repeat(32), anchor, model, 'Bench', 'add', undefined, game)).toThrow();
});
