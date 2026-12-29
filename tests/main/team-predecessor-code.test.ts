import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { composeStart } from '../../src/main/start-package';
import { missingTeamResult, requirePredecessorReports, seenPredecessorCode } from '../../src/main/team-predecessor-code';
import { TeamRemoteAccessDeniedError } from '../../src/main/team-remote-client';
import { memberStartParts } from '../../src/main/team-start-package';
import type { TeamMemberRunSummary } from '../../src/main/team-workspace';
import type { TeamFinishedCard } from '../../src/shared/team-finished-card';

const ended = Date.parse('2026-12-01T10:00:00.700Z');
const seconds = (after: number) => `${Math.floor(ended / 1000) + after} +0000`;

/** A project folder in which the card „Fahrplan  anlegen“ ran from the first commit. The team server only knows what the run told it. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-seen-code-')), path = join(root, 'project');
  onTestFinished(() => removeFolder(root));
  mkdirSync(path);
  const git = (args: string[], after = 0) => {
    const result = spawnSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', ...args], { cwd: path, encoding: 'utf8', windowsHide: true,
      env: { ...process.env, GIT_AUTHOR_DATE: seconds(after), GIT_COMMITTER_DATE: seconds(after) } });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  const commit = (file: string, message: string, after = 0) => { writeFileSync(join(path, file), message); git(['add', '-A']); git(['commit', '-qm', message], after); return git(['rev-parse', 'HEAD']); };
  git(['init', '-q', '--initial-branch=main']);
  const base = commit('start.txt', 'Start', -60);
  const run = { id: randomUUID(), cardId: randomUUID(), baseCommit: base, cardTitle: 'Fahrplan  anlegen', state: 'succeeded', updatedAt: new Date(ended).toISOString() } as TeamMemberRunSummary;
  const card = (more: Partial<TeamFinishedCard> = {}): TeamFinishedCard => ({ cardId: run.cardId, title: 'Fahrplan anlegen', done: 'run', at: run.updatedAt, changed: false, corrected: false, notes: null,
    git: { head: base, committed: false, dirty: true, files: ['plan.ts'], fileCount: 1 }, code: { commit: null, reason: 'unknown' }, ...more });
  const remote = { memberRunForCard: vi.fn(async () => run as TeamMemberRunSummary | null) };
  const seen = async (at: string, one = card(), from: Parameters<typeof seenPredecessorCode>[0] = remote) =>
    (await seenPredecessorCode(from, { workspaceId: 'w', projectId: 'p' }, [one], { path, at })).get(run.cardId);
  return { path, git, commit, base, run, card, remote, seen };
}

it('requires confirmed changes from a completed predecessor, not a stale or manual release', () => {
  const prior: TeamFinishedCard = { cardId: randomUUID(), title: 'Route', done: 'run', at: new Date(ended).toISOString(),
    changed: false, corrected: false, notes: null, code: { commit: null, reason: 'apart' },
    git: { head: 'a'.repeat(40), committed: false, dirty: true, files: ['route.json'], fileCount: 1 } };
  expect(missingTeamResult([prior])).toBe(true);
  expect(missingTeamResult([{ ...prior, git: { ...prior.git!, committed: true, dirty: false, files: [], fileCount: 0 } }])).toBe(true);
  for (const done of ['user', 'confirmed'] as const) expect(missingTeamResult([{ ...prior, done }])).toBe(false);
  expect(missingTeamResult([{ ...prior, git: null }])).toBe(false);
  expect(missingTeamResult([{ ...prior, code: null }])).toBe(false);
  expect(missingTeamResult([{ ...prior, code: { commit: null, reason: 'unknown' } }])).toBe(false);
  expect(missingTeamResult([{ ...prior, code: { commit: prior.git!.head, reason: null } }])).toBe(false);
});

it('binds changed paths without a Git handoff to the same visible run, project, card, end time and base', async () => {
  const f = fixture(), scope = { workspaceId: 'w', projectId: 'p' };
  const prior = f.card({ git: null, code: { commit: null, reason: 'apart' } });
  const result = { ...f.run, ...scope, exitCode: 0, stopRequestedAt: null, changedPaths: ['timetable.json'] };
  const check = async (change: Partial<TeamMemberRunSummary>) => {
    const seen = await seenPredecessorCode({ memberRunForCard: async () => ({ ...result, ...change }) },
      scope, [prior], { path: f.path, at: f.base });
    requirePredecessorReports(seen);
    return missingTeamResult([prior], seen);
  };
  expect(await check({})).toBe(true);
  expect(await check({ changedPaths: [] })).toBe(false);
  await expect(check({ changedPaths: [], codeHidden: true })).rejects.toThrow('Lesezugriff');
  const changes: Partial<TeamMemberRunSummary>[] = [
    { workspaceId: 'other' }, { projectId: 'other' }, { cardId: randomUUID() }, { baseCommit: 'c'.repeat(40) },
    { state: 'failed' }, { exitCode: 1 }, { stopRequestedAt: prior.at }, { updatedAt: new Date(ended + 1).toISOString() },
    { changedPaths: [''] },
  ];
  for (const change of changes) await expect(check(change), JSON.stringify(change)).rejects.toThrow('Bericht eines Vorgängers');
}, 30_000);

it('keeps absent reports, revoked access, and human decisions separate even when a local title matches', async () => {
  const f = fixture(), scope = { workspaceId: 'w', projectId: 'p' };
  const prior = f.card({ git: null, code: { commit: null, reason: 'apart' } });
  f.commit('other.txt', prior.title);
  const check = async (remote: Parameters<typeof seenPredecessorCode>[0], card = prior) => {
    const seen = await seenPredecessorCode(remote, scope, [card], { path: f.path });
    requirePredecessorReports(seen);
    return missingTeamResult([card], seen);
  };
  for (const remote of [{}, { memberRunForCard: async () => null }, { memberRunForCard: async () => { throw Error('offline'); } }]) {
    await expect(check(remote)).rejects.toThrow('Bericht eines Vorgängers');
    for (const done of ['user', 'confirmed'] as const) expect(await check(remote, { ...prior, done })).toBe(false);
  }
  for (const status of [401, 403] as const) {
    const error = new TeamRemoteAccessDeniedError(status);
    await expect(check({ memberRunForCard: async () => { throw error; } })).rejects.toBe(error);
  }
  const exact = { ...f.run, ...scope, exitCode: 0, stopRequestedAt: null, changedPaths: ['timetable.json'] };
  expect(await check({ memberRunForCard: async () => exact })).toBe(true);
}, 30_000);

it('finds what a run left open in the state that everybody starts from, although the team server never heard of it', async () => {
  const f = fixture(), saved = f.commit('plan.ts', 'Fahrplan anlegen');
  expect(await f.seen(saved)).toEqual({ commit: saved, reason: null });
  // The project went on, and the result came in with a merge.
  f.git(['checkout', '-q', '-b', 'other', f.base]); f.commit('other.txt', 'Other'); f.git(['merge', '-q', '--no-edit', saved]);
  expect(await f.seen(f.git(['rev-parse', 'HEAD']))).toEqual({ commit: saved, reason: null });
  // Nothing in the start speaks of missing code any more.
  const start = composeStart(memberStartParts({ title: 'Tarife', description: '', folder: { path: f.path, at: saved }, seen: new Map([[f.run.cardId, { commit: saved, reason: null }]]),
    task: { area: '', labels: [], nextStep: '', criteria: [], larger: null, reasons: [], design: '', predecessors: [f.card()] } }));
  expect(start.missingCode).toEqual([]);
  expect(start.text).toContain(`commit ${saved.slice(0, 10)}`);
  expect(start.text).toContain('included in this folder');
});

it('tells a result that is only in the project folder from one that nobody took over', async () => {
  const f = fixture();
  expect(await f.seen(f.base, f.card({ code: { commit: null, reason: 'apart' } }))).toBeUndefined();
  const saved = f.commit('plan.ts', 'Fahrplan anlegen', 5);
  for (const reason of ['apart', 'unknown'] as const) expect(await f.seen(f.base, f.card({ code: { commit: null, reason } }))).toEqual({ commit: saved, reason: 'held' });
  const prior = f.card({ code: { commit: null, reason: 'apart' } });
  const check = async (at: string) => missingTeamResult([prior], await seenPredecessorCode(f.remote, { workspaceId: 'w', projectId: 'p' },
    [prior], { path: f.path, at }));
  expect(await check(f.base)).toBe(true);
  expect(await check(saved)).toBe(false);
  const start = composeStart(memberStartParts({ title: 'Tarife', description: '', folder: { path: f.path, at: f.base }, seen: new Map([[f.run.cardId, { commit: saved, reason: 'held' }]]),
    task: { area: '', labels: [], nextStep: '', criteria: [], larger: null, reasons: [], design: '', predecessors: [f.card()] } }));
  expect(start.missingCode).toEqual([{ cardId: f.run.cardId, title: 'Fahrplan anlegen', reason: 'held', accepted: false }]);
  expect(start.text).toContain('- Fahrplan anlegen: merged into the project, but not into the state this run starts from');
  expect(start.text).toContain('not in this folder');
});

it('also knows commits that the agent made itself', async () => {
  const f = fixture(), made = f.commit('plan.ts', 'Add the timetable', -5), done = f.card({ git: { head: made, committed: true, dirty: false, files: [], fileCount: 0 } });
  expect(await f.seen(made, done)).toEqual({ commit: made, reason: null });
  expect(await f.seen(f.base, done)).toEqual({ commit: made, reason: 'held' });
  // Something was still open next to its commit. Only the commit with both is the whole result.
  const both = f.card({ git: { head: made, committed: true, dirty: true, files: [], fileCount: 0 } });
  expect(await f.seen(made, both)).toBeUndefined();
  const saved = f.commit('more.ts', 'Fahrplan anlegen');
  expect(await f.seen(saved, both)).toEqual({ commit: saved, reason: null });
});

it.each([
  ['an earlier run of the same card', 'Fahrplan anlegen', -1],
  ['another card', 'Tarife', 0],
])('does not take a commit of %s for the result', async (_who, message, after) => {
  const f = fixture(), other = f.commit('plan.ts', message, after);
  expect(await f.seen(other)).toBeUndefined();
});

it('does not take a commit with the same name on another state for the result', async () => {
  const f = fixture();
  f.commit('else.txt', 'Else');
  expect(await f.seen(f.commit('plan.ts', 'Fahrplan anlegen'))).toBeUndefined();
});

it('leaves the word of the team server when there is nothing to see', async () => {
  const f = fixture(), saved = f.commit('plan.ts', 'Fahrplan anlegen');
  expect(await f.seen(saved, f.card({ code: null }))).toBeUndefined();
  expect(await f.seen(saved, f.card({ code: { commit: saved, reason: null } }))).toBeUndefined();
  expect(f.remote.memberRunForCard).not.toHaveBeenCalled();
  expect(await f.seen(saved, f.card(), {})).toBeUndefined();
  expect(await f.seen(saved, f.card(), { memberRunForCard: async () => null })).toBeUndefined();
  expect(await f.seen(saved, f.card(), { memberRunForCard: async () => { throw new Error('The team server does not answer.'); } })).toBeUndefined();
  expect(await f.seen('c'.repeat(40))).toBeUndefined();
});
