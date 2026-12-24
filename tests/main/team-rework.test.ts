import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { localMemberWorktreePath } from '../../src/main/team-member-device';
import { runTeamMemberWorker, type TeamMemberRunRemote, type TeamMemberWorkerInput } from '../../src/main/team-member-worker';
import { REWORK_BASE_MOVED } from '../../src/main/team-rework';
import { memberStartParts } from '../../src/main/team-start-package';
import type { TeamMemberRun } from '../../src/main/team-workspace';
import type { ReworkPoints } from '../../src/shared/design-review';
import type { TeamCardTask } from '../../src/shared/team-card-task';
import { commit, git, lines, put } from './finished-card';

const points: ReworkPoints[] = [{ about: 'design', command: null, reason: 'The stops are hard to read.', points: [{ place: 'src/stops.css', text: 'Use the text color.' }] }];

/** A member whose agent has worked on a card once. Git and the worker are real, the agent and the team server are simulated. */
async function fixture(work = "write('src/stops.css', 'blue\\n'); write('src/new.txt', 'new\\n')", more: Partial<TeamMemberRun> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-rework-')), checkoutPath = join(root, 'checkout'), worktreeBase = join(root, 'worktrees');
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  mkdirSync(checkoutPath);
  git(checkoutPath, 'init', '-q', '-b', 'main');
  git(checkoutPath, 'config', 'core.autocrlf', 'false');
  put(checkoutPath, 'src/stops.css', lines(3));
  put(checkoutPath, 'src/old.txt', 'old\n');
  put(checkoutPath, '.gitignore', 'secret.txt\n');
  commit(checkoutPath, 'base');
  const script = join(root, 'agent.cjs'), received = join(root, 'received.txt');
  const agent = (code: string) => writeFileSync(script, `const fs = require('node:fs'), { execFileSync } = require('node:child_process');
    const write = (name, text) => fs.writeFileSync(name, text), git = (...args) => execFileSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', ...args]);
    fs.writeFileSync(${JSON.stringify(received)}, process.argv[2]); ${code}`);
  const base = { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID(), deviceId: randomUUID() }, actorId = randomUUID();
  const calls: string[] = [];
  let run: TeamMemberRun;
  const remote: TeamMemberRunRemote = {
    async reserveMemberRun({ mutationId }) {
      calls.push('reserve');
      run = { id: randomUUID(), ...base, actorId, mutationId, cardRevision: 0, baseCommit: git(checkoutPath, 'rev-parse', 'HEAD'), cardTitle: 'Route', cardBrief: 'Show the stops.', state: 'reserved',
        createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(), updatedAt: new Date().toISOString(), exitCode: null, stopRequestedAt: null, changedPaths: [], ...more };
      return { run, repeated: false };
    },
    async claimMemberRun() { calls.push('claim'); return { run: run = { ...run, state: 'dispatching' }, claimed: true }; },
    async reportMemberRun(report) { calls.push(report.state); return run = { ...run, state: report.state, exitCode: report.exitCode ?? null, changedPaths: report.changedPaths ?? [] }; },
    async cancelMemberRun() { calls.push('cancel'); return run = { ...run, state: 'cancelled' }; },
  };
  const start = (input: Partial<TeamMemberWorkerInput> = {}) => runTeamMemberWorker({ ...base, remote, checkoutPath, worktreeBase, expectedRevision: 0, mutationId: randomUUID(),
    agent: { id: randomUUID(), name: 'Synthetic', kind: 'custom', command: process.execPath, args: [script, '{prompt}'], model: null, enabled: true }, ...input });
  agent(work);
  const first = await start(), from = { folder: localMemberWorktreePath(worktreeBase, base.projectId, first.runId)!, base: git(checkoutPath, 'rev-parse', 'HEAD'), ownBase: false };
  calls.length = 0;
  return { root, checkoutPath, agent, start, first, from, calls, base, received: () => readFileSync(received, 'utf8'),
    again: (code: string, input: Partial<TeamMemberWorkerInput['rework']> = {}) => { agent(code); return start({ rework: { points, runId: first.runId, from, ...input } }); } };
}

it('continues with everything the earlier run left, committed or not, in a folder of its own', async () => {
  const f = await fixture(`write('src/stops.css', 'blue\\n'); git('commit', '-qam', 'Blue stops'); write('src/stops.css', 'dark blue\\n'); write('src/new.txt', 'new\\n'); fs.unlinkSync('src/old.txt'); write('secret.txt', 'own');`);
  const head = git(f.from.folder, 'rev-parse', 'HEAD'), before = git(f.from.folder, 'status', '--porcelain');
  const claimed: string[] = [];
  const result = await f.again(`if (fs.readFileSync('src/stops.css', 'utf8') !== 'dark blue\\n' || fs.existsSync('src/old.txt') || fs.existsSync('secret.txt')) process.exit(4); fs.appendFileSync('src/new.txt', 'better\\n');`,
    { claimed: runId => claimed.push(runId) });
  expect(result).toMatchObject({ state: 'succeeded', changedPaths: ['src/old.txt', 'src/stops.css', 'src/new.txt'] });
  expect(claimed).toEqual([result.runId]);
  expect(result.worktreePath).not.toBe(f.from.folder);
  expect(git(result.worktreePath, 'rev-parse', 'HEAD')).toBe(head);
  expect(git(result.worktreePath, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('branchloom/member-' + result.runId);
  // What was open before is open again, so the agent decides about its commits.
  expect(git(result.worktreePath, 'diff', '--cached', '--name-only')).toBe('');
  expect(readFileSync(join(result.worktreePath, 'src/new.txt'), 'utf8')).toBe('new\nbetter\n');
  // The earlier folder stays as it was.
  expect(git(f.from.folder, 'status', '--porcelain')).toBe(before);
  expect(readFileSync(join(f.from.folder, 'src/new.txt'), 'utf8')).toBe('new\n');
});

it('hands over the points instead of the next step and says that the earlier work is there', async () => {
  const f = await fixture();
  await f.again('');
  expect(f.received()).toContain('Work on them and on nothing else');
  expect(f.received()).toContain('src/stops.css: Use the text color.');
  const task: TeamCardTask = { area: '', labels: [], criteria: ['Readable'], nextStep: 'Add a map', larger: null, reasons: [], design: '', previous: { runId: f.first.runId, startedAt: '2026-05-01T10:00:00.000Z', endedAt: '2026-05-01T11:00:00.000Z', finished: true, edited: false,
    notes: { new: 'Blue stops.', use: '', checked: '', open: '' }, git: { head: f.from.base, committed: false, dirty: true, files: ['src/stops.css'], fileCount: 1 } } };
  const text = (rework?: { points: ReworkPoints[]; runId: string }) => memberStartParts({ title: 'Route', description: 'Show the stops.', task, folder: { path: f.checkoutPath }, rework }).map(part => part.text).join('\n');
  const plain = text(), corrected = text({ points, runId: f.first.runId });
  expect(plain).toContain('Add a map');
  expect(plain).toContain('only in this folder if someone took them over');
  expect(corrected).not.toContain('Add a map');
  expect(corrected).toContain('Readable');
  expect(corrected).toContain('All of its work is already in this folder');
  expect(corrected).not.toContain('only in this folder if someone took them over');
  // Another run in between did not bring its work along.
  expect(text({ points, runId: randomUUID() })).toContain('only in this folder if someone took them over');
});

it.each<[string, (f: Awaited<ReturnType<typeof fixture>>) => unknown]>([
  ['the project has moved on since', f => { put(f.checkoutPath, 'src/stops.css', lines(4)); commit(f.checkoutPath, 'next'); }],
  ['the folder belongs to another repository', f => { const other = join(f.root, 'other'); mkdirSync(other); git(other, 'init', '-q'); put(other, 'a', 'a'); commit(other, 'other'); return { folder: other }; }],
  ['the folder is a copy of the project', f => { const copy = join(f.root, 'copy'); git(f.root, 'clone', '-q', f.checkoutPath, copy); return { folder: copy }; }],
  ['the folder is gone', f => { rmSync(f.from.folder, { recursive: true, force: true }); }],
  ['the earlier work does not start there', f => { git(f.from.folder, 'checkout', '-q', '--orphan', 'else'); git(f.from.folder, 'commit', '-qm', 'else'); }],
])('reserves nothing when %s', async (_name, change) => {
  const f = await fixture(), other = change(f) as object | undefined;
  await expect(f.again('', { from: { ...f.from, ...other } })).rejects.toThrow(REWORK_BASE_MOVED);
  expect(f.calls).toEqual([]);
});

it('begins where the team server or the own repository would begin now, or not at all', async () => {
  const f = await fixture(), own = (commit: string) => ({ id: '47', revision: 3, fullName: 'example/source', commit, visibility: 'private' as const, rules: '', privatePaths: [], defaultBranch: 'main', ownerType: 'User' as const });
  const elsewhere = 'b'.repeat(40), rework = { points, runId: f.first.runId, from: f.from };
  await expect(f.again('', { now: elsewhere })).rejects.toThrow(REWORK_BASE_MOVED);
  await expect(f.start({ rework: { ...rework, now: f.from.base }, repository: own(elsewhere) })).rejects.toThrow(REWORK_BASE_MOVED);
  expect(f.calls).toEqual([]);
  // Where the project itself stands says nothing about work in an own repository.
  await f.start({ rework: { ...rework, now: elsewhere }, repository: own(f.from.base) }).catch(() => undefined);
  expect(f.calls).toContain('reserve');
});

it('accepts a card with its own base wherever the checkout stands, and gives up when the server names another one', async () => {
  const f = await fixture(undefined, { baseBranch: 'release' });
  put(f.checkoutPath, 'src/stops.css', lines(4)); commit(f.checkoutPath, 'next');
  // The simulated server now names the new commit.
  await expect(f.again('', { from: { ...f.from, ownBase: true } })).rejects.toThrow(REWORK_BASE_MOVED);
  expect(f.calls).toEqual(['reserve', 'cancel']);
  expect(existsSync(f.from.folder)).toBe(true);
});

it.each<[string, (cardId: string) => Partial<TeamMemberWorkerInput>]>([
  ['a read-only column', () => ({ readOnly: true })],
  ['changes sent to the running agent', () => ({ allowSupplements: true })],
  ['a step of a workflow', cardId => ({ workflowStep: { planId: randomUUID(), planRevision: 1, step: 1, stepRevision: 1, cardId, cardRevision: 0, role: null, instruction: '' } })],
])('does not mix corrections with %s', async (_name, input) => {
  const f = await fixture();
  await expect(f.start({ rework: { points, runId: f.first.runId, from: f.from }, ...input(f.base.cardId) })).rejects.toThrow('Invalid member worker request.');
  expect(f.calls).toEqual([]);
});
