import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { TeamJointWatch } from '../../src/main/team-joint-watch';
import type { JointOverview } from '../../src/shared/team-joint-result';

function fixture() {
  let now = Date.now();
  const scope = { workspaceId: randomUUID(), projectId: randomUUID(), memberId: randomUUID(), groupId: randomUUID(), revision: 1 };
  const actor = { memberId: scope.memberId, fingerprint: 'secret-session-receipt' };
  const overview: JointOverview = { ...scope, selection: 'a'.repeat(64), owner: true, baseCommit: 'c'.repeat(40),
    fingerprint: null, parts: [1, 2].map(generation => ({ runId: randomUUID(), cardId: randomUUID(), actorId: randomUUID(),
      digest: null, fileCount: 1, generation, canShare: true, sharedAt: null })) };
  const input = { ...scope, selection: overview.selection, generations: [1, 2], confirmed: true as const };
  const inspect = vi.fn(async () => structuredClone(overview));
  const build = vi.fn(async () => {});
  const watch = new TeamJointWatch({ inspect, build }, () => now);
  const state = () => watch.status(scope, actor);
  return { scope, actor, input, overview, inspect, build, watch, state, start: () => watch.start(input, actor),
    complete: () => { overview.fingerprint = 'b'.repeat(64); }, expire: () => { now += 3600_000; } };
}

it('starts no work without consent, waits without executing code and builds only once', async () => {
  const f = fixture();
  await f.watch.tick();
  expect(f.inspect).not.toHaveBeenCalled();
  await expect(f.watch.start({ ...f.input, confirmed: false as true }, f.actor)).rejects.toThrow();
  const notice = await f.start();
  expect(notice.state).toBe('waiting');
  expect(JSON.stringify(notice)).not.toContain('secret-session-receipt');
  expect(f.watch.status(f.scope, { ...f.actor, fingerprint: 'different' })).toBeNull();
  expect(f.watch.status({ ...f.scope, projectId: randomUUID() }, f.actor)).toBeNull();
  await f.watch.tick();
  expect(f.build).not.toHaveBeenCalled();
  await expect(f.start()).rejects.toThrow('bereits');
  f.complete();
  await Promise.all([f.watch.tick(), f.watch.tick()]);
  await f.watch.tick();
  expect(f.build).toHaveBeenCalledTimes(1);
  expect(f.state()).toMatchObject({ ...notice, state: 'completed', fingerprint: f.overview.fingerprint });
  f.watch.dispose();
  expect(f.state()).toBeNull();
});

it.each(['expiry', 'membership', 'selection', 'generation', 'grant', 'offline', 'exit'])(
  'ends consent on %s and never resumes from the next successful read', async cause => {
    const f = fixture();
    await f.start();
    if (cause === 'expiry') f.expire();
    if (cause === 'exit') f.watch.dispose();
    if (cause === 'offline') f.inspect.mockRejectedValueOnce(Error('connection interrupted'));
    if (cause === 'membership') f.overview.owner = false;
    if (cause === 'grant') f.overview.parts[0]!.canShare = false;
    if (cause === 'selection') f.overview.selection = 'd'.repeat(64);
    if (cause === 'generation') f.overview.parts[1]!.generation++;
    f.complete();
    await f.watch.tick();
    expect(f.state()?.state).toBe(cause === 'exit' ? undefined : 'stopped');
    await f.watch.tick();
    expect(f.build).not.toHaveBeenCalled();
  });

it('ignores a late response after local cancellation', async () => {
  const f = fixture();
  const notice = await f.start();
  let resolve!: (value: JointOverview) => void;
  f.inspect.mockImplementationOnce(() => new Promise<JointOverview>(done => { resolve = done; }));
  const pending = f.watch.tick();
  expect(() => f.watch.cancel({ ...f.scope, id: randomUUID() }, f.actor)).toThrow();
  f.watch.cancel({ ...f.scope, id: notice.id }, f.actor);
  f.complete();
  resolve(f.overview);
  await pending;
  expect(f.build).not.toHaveBeenCalled();
  expect(f.state()).toBeNull();
});

it('cancels the local checkout and cannot accept a delayed completion', async () => {
  const f = fixture();
  const notice = await f.start();
  f.complete();
  let release!: () => void;
  f.build.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  const pending = f.watch.tick();
  await vi.waitFor(() => expect(f.state()?.state).toBe('checking'));
  const signal = (f.build.mock.calls[0] as unknown as [unknown, unknown, unknown, AbortSignal])[3];
  f.watch.cancel({ ...f.scope, id: notice.id }, f.actor);
  expect(signal.aborted).toBe(true);
  release();
  await pending;
  expect(f.state()).toBeNull();
});
