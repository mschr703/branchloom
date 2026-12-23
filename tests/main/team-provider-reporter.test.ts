import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { setUpProviders, TeamProviderReporter } from '../../src/main/team-provider-reporter';
import { PROVIDERS_UNSUPPORTED, type ProviderKind, type ProviderReport, type ProviderScope, type ProviderSharing, type ProviderUsage } from '../../src/shared/team-providers';

const MINUTE = 60_000, HOUR = 60 * MINUTE;
const team = randomUUID(), project = randomUUID();

/** Stands for the team server. It keeps the choice of a member like the real one, which has its own test. */
function fixture() {
  const state = { now: 0, member: randomUUID(), kinds: ['codex'] as ProviderKind[], shown: true, failure: null as Error | null,
    usage: null as ProviderUsage | null, unreadable: false, lostAfterChoice: false, reads: 0, reports: [] as Array<ProviderReport & { member: string }> };
  const deviceId = randomUUID(), db = new Database(':memory:');
  const remote = {
    checkoutSession: async () => ({ memberId: state.member, fingerprint: 'f' }),
    memberProviders: async (scope: ProviderScope, change?: ProviderReport | ProviderSharing) => {
      if (state.failure) throw state.failure;
      if (!change) state.reads++;
      else if ('shown' in change) {
        state.shown = change.shown;
        if (state.lostAfterChoice) state.failure = Error('Coordinator is unavailable.');
      }
      else state.reports.push({ ...change, member: scope.expectedMemberId });
      return { shown: state.shown };
    },
  };
  const reporter = new TeamProviderReporter(remote, { id: () => deviceId, kinds: () => state.kinds, usage: async () => { if (state.unreadable) throw Error('EBUSY'); return state.usage; } }, db, () => state.now);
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

const level = (leftPercent: number): ProviderUsage => ({ measuredAt: '2026-12-01T12:00:00.000Z', windows: [{ leftPercent, minutes: 300, resetsAt: '2026-12-01T15:00:00.000Z' }] });

it('keeps a rest on this device until the member shares it here', async () => {
  const f = fixture();
  f.state.usage = level(62);
  await f.visit();
  expect(f.state.reports[0]).not.toHaveProperty('usage');
  expect(await f.reporter.usage(f.scope())).toEqual({ on: false, now: level(62) });
  await f.reporter.shareUsage(f.scope(), true);
  expect(f.state.reports[1]!.usage).toEqual({ kind: 'codex', ...level(62) });
  expect(await f.reporter.usage(f.scope())).toEqual({ on: true, now: level(62) });
  f.state.usage = level(40);
  await f.visit(MINUTE);
  expect(f.state.reports[2]!.usage!.windows[0]!.leftPercent).toBe(40);
  expect(await f.visit(MINUTE)).toBe(3);
  await f.reporter.shareUsage(f.scope(), false);
  expect(f.state.reports[3]).not.toHaveProperty('usage');
  // Another account on this device never agreed.
  await f.reporter.shareUsage(f.scope(), true);
  f.state.member = randomUUID();
  await f.visit(MINUTE);
  expect(f.state.reports.at(-1)).not.toHaveProperty('usage');
  expect((await f.reporter.usage(f.scope())).on).toBe(false);
});

it('ends the sharing on this device even when the team server cannot be reached, and starts none', async () => {
  const f = fixture();
  f.state.usage = level(62);
  await f.reporter.shareUsage(f.scope(), true);
  f.state.failure = Error('Coordinator is unavailable.');
  await expect(f.reporter.shareUsage(f.scope(), false)).rejects.toThrow('unavailable');
  expect((await f.reporter.usage(f.scope())).on).toBe(false);
  await expect(f.reporter.shareUsage(f.scope(), true)).rejects.toThrow('unavailable');
  expect((await f.reporter.usage(f.scope())).on).toBe(false);
  f.state.failure = null;
  await f.visit(MINUTE);
  expect(f.state.reports.at(-1)).not.toHaveProperty('usage');
});

it('ends the sharing when the member hides the providers, here or on another device', async () => {
  const f = fixture();
  f.state.usage = level(62);
  await f.reporter.shareUsage(f.scope(), true);
  await f.reporter.choose(f.scope(), false);
  await f.reporter.choose(f.scope(), true);
  expect(f.state.reports.at(-1)).not.toHaveProperty('usage');
  await f.reporter.shareUsage(f.scope(), true);
  f.state.shown = false;
  f.state.usage = level(50);
  await f.visit(MINUTE);
  expect((await f.reporter.usage(f.scope())).on).toBe(false);
});

it('keeps the consent when hiding was not saved and ends it as soon as it was', async () => {
  const f = fixture();
  f.state.usage = level(62);
  await f.reporter.shareUsage(f.scope(), true);
  f.state.failure = Error('Coordinator is unavailable.');
  await expect(f.reporter.choose(f.scope(), false)).rejects.toThrow('unavailable');
  expect((await f.reporter.usage(f.scope())).on).toBe(true);
  f.state.failure = null;
  f.state.lostAfterChoice = true;
  expect(await f.reporter.choose(f.scope(), false)).toEqual({ shown: false });
  // Shown again on another device before this one had a connection.
  f.state.failure = null;
  f.state.shown = true;
  await f.visit(MINUTE);
  expect(f.state.reports.at(-1)).not.toHaveProperty('usage');
});

it('shares no rest of a provider that is not set up here', async () => {
  const f = fixture();
  f.state.usage = level(62);
  f.state.kinds = ['gemini'];
  expect(await f.reporter.shareUsage(f.scope(), true)).toEqual({ on: true, now: null });
  expect(f.state.reports.at(-1)).not.toHaveProperty('usage');
});

it('says that the rest is unknown when its record cannot be read, and still names the providers', async () => {
  const f = fixture();
  f.state.usage = level(62);
  await f.reporter.shareUsage(f.scope(), true);
  f.state.unreadable = true;
  expect(await f.visit(MINUTE)).toBe(2);
  expect(f.state.reports[1]).toEqual({ deviceId: f.deviceId, kinds: ['codex'], member: f.state.member });
  expect(await f.reporter.usage(f.scope())).toEqual({ on: true, now: null });
});
