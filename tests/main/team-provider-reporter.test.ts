import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { setUpProviders, TeamProviderReporter } from '../../src/main/team-provider-reporter';
import { PROVIDERS_UNSUPPORTED, type ProviderKind, type ProviderReport, type ProviderScope, type ProviderSharing } from '../../src/shared/team-providers';

const MINUTE = 60_000, HOUR = 60 * MINUTE;
const team = randomUUID(), project = randomUUID();

/** Stands for the team server. It keeps the choice of a member like the real one, which has its own test. */
function fixture() {
  const state = { now: 0, member: randomUUID(), kinds: ['codex'] as ProviderKind[], shown: true, failure: null as Error | null,
    reads: 0, reports: [] as Array<ProviderReport & { member: string }> };
  const deviceId = randomUUID();
  const remote = {
    checkoutSession: async () => ({ memberId: state.member, fingerprint: 'f' }),
    memberProviders: async (scope: ProviderScope, change?: ProviderReport | ProviderSharing) => {
      if (state.failure) throw state.failure;
      if (!change) state.reads++;
      else if ('shown' in change) state.shown = change.shown;
      else state.reports.push({ ...change, member: scope.expectedMemberId });
      return { shown: state.shown };
    },
  };
  const reporter = new TeamProviderReporter(remote, { id: () => deviceId, kinds: () => state.kinds }, () => state.now);
  const visit = async (after = 0) => { state.now += after; await reporter.visit(team, project); return state.reports.length; };
  return { state, reporter, visit, deviceId, scope: () => ({ workspaceId: team, projectId: project, expectedMemberId: state.member }) };
}

it('reports once, again after a change and otherwise twice a day', async () => {
  const f = fixture();
  expect(await f.visit()).toBe(1);
  expect(f.state.reports[0]).toEqual({ deviceId: f.deviceId, kinds: ['codex'], member: f.state.member });
  for (let index = 0; index < 20; index++) await f.visit(5_000);
  expect(f.state.reports).toHaveLength(1);
  f.state.kinds = ['codex', 'gemini'];
  expect(await f.visit(MINUTE)).toBe(2);
  expect(f.state.reports[1]!.kinds).toEqual(['codex', 'gemini']);
  expect(await f.visit(11 * HOUR)).toBe(2);
  expect(await f.visit(HOUR)).toBe(3);
});

it('sends nothing while the member hides the providers and starts again as soon as that ends', async () => {
  const f = fixture();
  f.state.shown = false;
  expect(await f.visit()).toBe(0);
  expect(await f.visit(5 * MINUTE)).toBe(0);
  expect(f.state.reads).toBe(1);
  // Another device showed them again.
  f.state.shown = true;
  expect(await f.visit(5 * MINUTE)).toBe(1);
  expect(await f.reporter.choose(f.scope(), false)).toEqual({ shown: false });
  expect(await f.visit(HOUR)).toBe(1);
  expect(await f.reporter.choose(f.scope(), true)).toEqual({ shown: true });
  expect(f.state.reports).toHaveLength(2);
});

it('tries again after a failure and keeps the choice when only the report failed', async () => {
  const f = fixture();
  f.state.failure = Error('Coordinator is unavailable.');
  expect(await f.visit()).toBe(0);
  await expect(f.reporter.choose(f.scope(), true)).rejects.toThrow('unavailable');
  f.state.failure = null;
  expect(await f.visit(MINUTE)).toBe(1);
  f.state.failure = Error(PROVIDERS_UNSUPPORTED);
  f.state.kinds = [];
  expect(await f.visit(MINUTE)).toBe(1);
  f.state.failure = null;
  // An old server is not asked again every minute.
  expect(await f.visit(MINUTE)).toBe(1);
  expect(await f.visit(HOUR)).toBe(2);
});

it('reports anew for another account of the same team', async () => {
  const f = fixture();
  await f.visit();
  f.state.member = randomUUID();
  expect(await f.visit(MINUTE)).toBe(2);
  expect(f.state.reports[1]!.member).toBe(f.state.member);
});

it('counts only enabled profiles whose program is there, and never an own program', () => {
  const found = { command: '/private/bin/x', available: true, version: null, status: 'found' as const };
  expect(setUpProviders([{ ...found, kind: 'gemini', profileId: 'a' }, { ...found, kind: 'codex', profileId: 'b' }, { ...found, kind: 'codex', profileId: 'c' },
    { ...found, kind: 'claude' }, { ...found, kind: 'custom', profileId: 'd' },
    { ...found, kind: 'antigravity', profileId: 'e', status: 'missing', available: false }])).toEqual(['codex', 'gemini']);
});
