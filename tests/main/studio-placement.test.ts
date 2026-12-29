import { expect, it, vi } from 'vitest';
import { StudioPlacement } from '../../src/main/studio-placement';
import { inspectArea, inspectMount, mountFrom, mountScript } from '../../src/main/studio-placement-script';
import { writeModel } from '../../src/shared/block-model';
import type { RobloxStudio } from '../../src/main/roblox-studio';

const pose = { name: 'West', lineage: ['Part:West'], frame: [1,2,3,1,0,0,0,1,0,0,0,1], source: 'BasePart' as const, size: [10,1,10] };
const model = writeModel([{ name: 'Support', shape: 'block', size: [2,3,4], at: [0,1.5,0], turn: [0,0,0], color: '#004477', look: 'plain', mirror: false }]);
const call = { projectId: 'p', creationId: 'a', expectedModel: model };
function make() {
  const state = { name: 'platform', model, revision: 'v1', enabled: true, time: 0, added: 0, answer: 'ADDED', read: 'PRESENT' };
  const lookup = vi.fn(async () => ({ name: state.name, model: state.model }));
  const placement: RobloxStudio['placement'] = async (_project, _shared, work) =>
    work({ key: 'file:1', name: 'Copy', revision: state.revision, nameOnly: true }, async (code, before) => {
      if (code === inspectMount || code === inspectArea) return JSON.stringify(pose);
      if (before) {
        if (!before()) throw new Error('cancelled');
        state.added++;
        return state.answer;
      }
      return state.read;
    });
  const api = new StudioPlacement({ placement }, { studioModel: lookup,
    localPlacementCurrent: (call, name) => !call.team && name === state.name && state.model === call.expectedModel,
  }, () => state.enabled, () => state.time);
  const review = async () => {
    const preview = await api.request({ ...call, action: 'inspect' });
    if (preview.status !== 'preview') throw Error(preview.status);
    expect(preview).toMatchObject({ name: 'West', parts: 1, at: [1,2,3], place: 'Copy' });
    return { ...call, action: 'confirm' as const, token: preview.token, confirmed: true as const };
  };
  return { state, lookup, review, api };
}

it('binds a single confirmation to the account, place grant, version and deadline', async () => {
  for (const change of ['member', 'place', 'name', 'version', 'time', 'disabled', 'unconfirmed']) {
    const { state, review, api } = make(), next = await review();
    if (change === 'place') state.revision = 'v3';
    if (change === 'name') state.name += '2';
    if (change === 'version') state.model = 'other';
    if (change === 'time') state.time = 120001;
    if (change === 'disabled') state.enabled = false;
    const result = await api.request({ ...next, ...(change === 'member' && { team: { workspaceId: 'w', expectedMemberId: 'other' } }),
      ...(change === 'unconfirmed' ? { confirmed: false as never } : {}) });
    expect(['changed','unavailable']).toContain(result.status);
    expect(state.added).toBe(0);
  }
});

it('will not grant more than the chosen footprint and height', async () => {
  const { state, api } = make();
  const request = (limitHeight: number) => api.request({ ...call, action: 'inspect', limitHeight });
  expect(await request(0)).toEqual({ status: 'changed' });
  expect(await request(2049)).toEqual({ status: 'changed' });
  expect(await request(2)).toEqual({ status: 'outside' });
  expect(await request(3)).toMatchObject({ status: 'preview', area: { size: [10,3,10], exclusions: [] } });
  expect(state.added).toBe(0);
});

it('permits a read back after a lost response but never repeats the command', async () => {
  const { state, api, review } = make(), next = await review();
  state.answer = '';
  expect((await Promise.all([api.request(next), api.request(next)])).map(r => r.status)).toEqual(['uncertain', 'changed']);
  expect(await api.request({ ...next, action: 'cancel' })).toEqual({ status: 'uncertain' });
  expect(await api.request({ ...next, action: 'verify' })).toEqual({ status: 'present' });
  expect(await api.request(next)).toEqual({ status: 'changed' });
  expect(state.added).toBe(1);
});

it('cancels while waiting for permission and checks revocation before sending', async () => {
  const { state, api, review, lookup } = make(), next = await review();
  const result = api.request(next);
  expect(await api.request({ ...next, action: 'cancel' })).toEqual({ status: 'cancelled' });
  await result;
  const again = await review();
  lookup.mockResolvedValueOnce({ model, name: state.name }).mockResolvedValueOnce(null as never);
  expect(await api.request(again)).toEqual({ status: 'changed' });
  expect(state.added).toBe(0);
});

it.each([['MOVED','PRESENT','moved'],['BUSY','ABSENT','busy'],['ADDED','EDITED','edited'],
  ['ADDED','ABSENT','uncertain'],['PRESENT','PRESENT','present']])('reports %s and %s accurately', async (answer, read, status) => {
  const { state, api, review } = make();
  state.answer = answer; state.read = read;
  expect(await api.request(await review())).toEqual({ status });
});

it('rejects bad selections and keeps user text out of executable Luau', () => {
  for (const bad of [null, {}, { ...pose, frame: [] }, { ...pose, source: 'Script' }, { ...pose, size: [1,0,1] }])
    expect(mountFrom(JSON.stringify(bad))).toBeNull();
  const name = 'x") workspace:ClearAllChildren() --';
  const code = mountScript('a'.repeat(32), { ...pose, name }, model, name, 'add');
  expect(code).not.toContain('ClearAllChildren');
  expect(code).toContain('game.PlaceId ~= 0');
  expect(code).toContain('same(selected(data.anchor.excluded ~= nil), data.anchor)');
  expect(code).toContain('obj.Parent = workspace');
  const read = mountScript('a'.repeat(32), pose, model, name, 'verify');
  expect(read).not.toContain('Instance.new');
  expect(read).not.toContain('Parent = workspace');
});
