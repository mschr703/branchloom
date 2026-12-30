import { createHash, randomUUID } from 'node:crypto';
import * as gitIndex from '../../src/main/git-index-copy';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { localMemberWorktreePath } from '../../src/main/team-member-device';
import { runTeamMemberWorker, type TeamMemberRunRemote, type TeamMemberWorkerInput } from '../../src/main/team-member-worker';
import { matchesEarlierWork, materializedWork, packEarlierWork, prepareEarlierWork, REWORK_BASE_MOVED } from '../../src/main/team-rework';
import { memberStartParts } from '../../src/main/team-start-package';
import type { TeamMemberRun } from '../../src/main/team-workspace';
import type { ReworkPoints } from '../../src/shared/design-review';
import type { TeamCardTask } from '../../src/shared/team-card-task';
import { previewTeamMemberResult } from '../../src/main/team-member-result-preview';
import { saveOpenMemberResult } from '../../src/main/team-member-result-saving';
import { commit, git, lines, put } from './finished-card';

const points: ReworkPoints[] = [{ about: 'design', command: null, reason: 'The stops are hard to read.', points: [{ place: 'src/stops.css', text: 'Use the text color.' }] }];

/** A member whose agent has worked on a card once. Git and the worker are real, the agent and the team server are simulated. */
async function fixture(work = "write('src/stops.css', 'blue\\n'); write('src/new.txt', 'new\\n')", more: Partial<TeamMemberRun> = {},
  beforeInit?: (checkout: string) => void) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-rework-')), checkoutPath = join(root, 'checkout'), worktreeBase = join(root, 'worktrees');
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  mkdirSync(checkoutPath);
  beforeInit?.(checkoutPath);
  git(checkoutPath, 'init', '-q', '-b', 'main');
  git(checkoutPath, 'config', 'core.autocrlf', 'false');
  if (beforeInit) git(checkoutPath, 'config', 'core.longpaths', 'false');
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
  return { remote, worktreeBase, root, checkoutPath, agent, start, first, from, calls, base, received: () => readFileSync(received, 'utf8'),
    lastRun: () => run,
    again: (code: string, input: Partial<TeamMemberWorkerInput['rework']> = {}) => { agent(code); return start({ rework: { points, runId: first.runId, from, ...input } }); } };
}

it.runIf(process.platform === 'win32')('keeps a long tracked neighbour through team rework, preview and save', async () => {
  const settings = '[user]\n\tname = Synthetic\n\temail = synthetic@example.invalid\n';
  let retained = '';
  onTestFinished(() => { vi.unstubAllEnvs(); });
  const f = await fixture("write('src/stops.css', 'draft');", {}, checkout => {
    const home = join(checkout, '..');
    for (const key of Object.keys(process.env)) if (/^GIT_/i.test(key)) vi.stubEnv(key, undefined);
    for (const key of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME']) vi.stubEnv(key, home);
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
    vi.stubEnv('GIT_CONFIG_GLOBAL', join(home, '.gitconfig'));
    writeFileSync(join(home, '.gitconfig'), settings);
    // Fits the original checkout. Only the project and run IDs push the copies over MAX_PATH.
    retained = 'src/' + 'a'.repeat(Math.max(1, 220 - join(checkout, 'src', 'keep.txt').length)) + 'keep.txt';
    put(checkout, retained, 'untouched\n');
  });
  const changedPaths = ['src/stops.css'];
  expect(join(f.checkoutPath, retained).length).toBeLessThan(260);
  expect(f.first.state).toBe('succeeded');
  const next = await f.again(`if (fs.readFileSync('src/stops.css', 'utf8') !== 'draft') process.exit(2);
    write('src/stops.css', 'fixed');`);
  expect(next.state).toBe('succeeded');
  expect(next.worktreePath).not.toBe(f.from.folder);
  for (const path of [f.from.folder, next.worktreePath]) expect(join(path, retained).length).toBeGreaterThan(260);
  const input = { run: f.lastRun(), worktreeBase: f.worktreeBase };
  expect(input.run.id).toBe(next.runId);
  const preview = previewTeamMemberResult(input);
  expect(preview).toMatchObject({ blockers: [], changedPaths, open: { paths: changedPaths } });
  const saved = saveOpenMemberResult({ ...input, headCommit: preview.headCommit, seen: preview.open!.seen });
  expect(git(f.checkoutPath, 'diff', '--name-only', f.from.base, saved)).toBe('src/stops.css');
  expect(git(f.checkoutPath, 'show', saved + ':src/stops.css')).toBe('fixed');
  const blob = (commit: string) => git(f.checkoutPath, 'rev-parse', '--verify', commit + ':' + retained);
  expect(blob(saved)).toBe(blob(f.from.base));
  const after = previewTeamMemberResult(input);
  expect(after).toMatchObject({ blockers: [], changedPaths, headCommit: saved, commitCount: 1 });
  expect(after.open).toBeUndefined();
  expect(f.first.changedPaths).toEqual(changedPaths);
  expect(next.changedPaths).toEqual(changedPaths);
  for (const path of [f.checkoutPath, f.from.folder, next.worktreePath])
    expect(readFileSync(join(path, retained), 'utf8')).toBe('untouched\n');
  expect(readFileSync(join(f.from.folder, 'src/stops.css'), 'utf8')).toBe('draft');
  expect(readFileSync(join(f.checkoutPath, 'src/stops.css'), 'utf8')).toBe(lines(3));
  expect(git(f.checkoutPath, 'rev-parse', 'HEAD')).toBe(f.from.base);
  expect(git(f.checkoutPath, 'config', '--get', 'core.longpaths')).toBe('false');
  expect(readFileSync(join(f.root, '.gitconfig'), 'utf8')).toBe(settings);
}, 120_000);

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

it('compares the unchanged handover without reading or writing an unrelated inherited index', async () => {
  const f = await fixture(), cwd = f.from.folder;
  const index = git(cwd, 'rev-parse', '--path-format=absolute', '--git-path', 'index'), before = readFileSync(index);
  const external = join(f.root, 'outside-index');
  writeFileSync(external, 'untouched');
  vi.stubEnv('GIT_INDEX_FILE', external);
  try {
    const packed = await packEarlierWork(f.checkoutPath, f.from);
    expect(packed.clean).toBe(false);
    const copy = vi.spyOn(gitIndex, 'copyGitIndex');
    try {
      const prepared = await prepareEarlierWork(cwd, packed);
      try {
        expect(copy).toHaveBeenCalledExactlyOnceWith(index, expect.any(String));
        expect(await matchesEarlierWork(cwd, packed, undefined, prepared)).toBe(true);
        expect(await matchesEarlierWork(cwd, packed)).toBe(false);
        expect(await matchesEarlierWork(f.checkoutPath, packed, undefined, prepared)).toBe(false);
        expect(await matchesEarlierWork(cwd, { ...packed, head: packed.tree }, undefined, prepared)).toBe(false);
        expect(await matchesEarlierWork(cwd, { ...packed, tree: packed.head }, undefined, prepared)).toBe(false);
        put(cwd, 'src/old.txt', 'bad\n');
        expect(await matchesEarlierWork(cwd, packed, undefined, prepared)).toBe(false);
        expect(copy).toHaveBeenCalledOnce();
      } finally { prepared?.close(); }
      expect(existsSync(dirname(copy.mock.calls[0]![1]))).toBe(false);
      expect(await matchesEarlierWork(cwd, packed, undefined, prepared)).toBe(false);
      copy.mockImplementationOnce(() => { throw Error('Cannot copy the index'); });
      await expect(prepareEarlierWork(cwd, packed)).rejects.toThrow(REWORK_BASE_MOVED);
      expect(existsSync(dirname(copy.mock.calls[1]![1]))).toBe(false);
    } finally { copy.mockRestore(); }
  } finally { vi.unstubAllEnvs(); }
  expect(readFileSync(external, 'utf8')).toBe('untouched');
  expect(readFileSync(index)).toEqual(before);
}, 30_000);

it('uses HEAD without copying a clean handover and still rejects ignored files and new staging', async () => {
  const f = await fixture(''), cwd = f.from.folder;
  const packed = await packEarlierWork(f.checkoutPath, f.from);
  expect(packed.clean).toBe(true);
  const copy = vi.spyOn(gitIndex, 'copyGitIndex');
  try {
    expect(await prepareEarlierWork(cwd, packed)).toBeUndefined();
    expect(await matchesEarlierWork(cwd, packed)).toBe(true);
    put(cwd, 'secret.txt', 'unexpected');
    expect(await matchesEarlierWork(cwd, packed)).toBe(false);
    rmSync(join(cwd, 'secret.txt'));
    put(cwd, 'src/old.txt', 'staged only');
    git(cwd, 'add', '--', 'src/old.txt');
    expect(await matchesEarlierWork(cwd, packed)).toBe(false);
    expect(copy).not.toHaveBeenCalled();
  } finally { copy.mockRestore(); }
}, 30_000);

it('checks the expanded object against the packed tree, then checks the file again after claim', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-packed-lfs-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  git(root, 'init', '-q', '-b', 'main');
  put(root, '.gitattributes', '*.mesh filter=lfs -text\n');
  commit(root, 'base');
  const head = git(root, 'rev-parse', 'HEAD'), path = 'train body.mesh', bytes = 'local train';
  put(root, path, 'version https://git-lfs.github.com/spec/v1\noid sha256:' +
    createHash('sha256').update(bytes).digest('hex') + '\nsize ' + bytes.length + '\n');
  git(root, '-c', 'filter.lfs.process=', '-c', 'filter.lfs.clean=', '-c', 'filter.lfs.required=false', 'add', '--', path);
  const packed = { head, tree: git(root, 'write-tree'), clean: false };
  git(root, 'restore', '--staged', '--', path);
  put(root, path, bytes);
  const prepared = await prepareEarlierWork(root, packed);
  try {
    const files = await materializedWork(root, head);
    expect(files.has(path)).toBe(true);
    expect(await matchesEarlierWork(root, packed, files, prepared)).toBe(true);
    put(root, path, 'edited while claiming');
    expect(await matchesEarlierWork(root, packed, files, prepared)).toBe(false);
  } finally { prepared?.close(); }
}, 30_000);

it('prepares before claim and removes the private index even if the server never confirms', async () => {
  const f = await fixture(), copy = vi.spyOn(gitIndex, 'copyGitIndex');
  let file = '';
  f.remote.claimMemberRun = async () => {
    file = copy.mock.calls.at(-1)![1];
    expect(existsSync(file)).toBe(true);
    throw Error('claim failed');
  };
  try {
    await expect(f.again('')).rejects.toThrow('claim failed');
    expect(existsSync(dirname(file))).toBe(false);
    expect(f.calls).toEqual(['reserve', 'cancel']);
  } finally { copy.mockRestore(); }
}, 60_000);

it.each(['extra', 'ignored', 'modified', 'same length', 'deleted', 'staging'])('rejects %s work added after unpacking a dirty handover', async change => {
  const f = await fixture(), claimed = vi.fn(), prior = f.received();
  const claim = f.remote.claimMemberRun.bind(f.remote);
  const separate = join(f.root, 'independent-index'), marker = 'not a Git index';
  writeFileSync(separate, marker);
  let index = '', before: Buffer | undefined, objects = '';
  const objectIds = (cwd: string) => git(cwd, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname)');
  f.remote.claimMemberRun = async target => {
    const reply = await claim(target);
    const cwd = localMemberWorktreePath(f.worktreeBase, f.base.projectId, reply.run.id)!;
    if (change === 'staging') git(cwd, 'update-index', '--force-remove', '--', 'src/old.txt');
    else if (change === 'same length') put(cwd, 'src/old.txt', 'bad\n');
    else if (change === 'deleted') rmSync(join(cwd, 'src/old.txt'));
    else put(cwd, change === 'modified' ? 'src/stops.css' : change === 'ignored' ? 'secret.txt' : 'src/other.txt', 'foreign change');
    index = git(cwd, 'rev-parse', '--path-format=absolute', '--git-path', 'index');
    before = readFileSync(index);
    objects = objectIds(cwd);
    vi.stubEnv('GIT_INDEX_FILE', separate);
    return reply;
  };
  const result = await f.again("write('src/new.txt', 'must not run');", { claimed }).finally(() => vi.unstubAllEnvs());
  expect(result).toMatchObject({ state: 'failed', changedPaths: [], exitCode: null,
    startError: expect.stringContaining('Prüfe die Vorschau erneut') });
  expect(claimed).not.toHaveBeenCalled();
  expect(f.calls).toEqual(['reserve', 'claim', 'failed']);
  expect(f.received()).toBe(prior);
  expect(readFileSync(join(f.from.folder, 'src/stops.css'), 'utf8')).toBe('blue\n');
  expect(readFileSync(join(result.worktreePath, 'src/new.txt'), 'utf8')).toBe('new\n');
  expect(readFileSync(index)).toEqual(before);
  expect(readFileSync(separate, 'utf8')).toBe(marker);
  expect(objectIds(result.worktreePath)).toBe(objects);
}, 30_000);

it('checks the packed tree for ignored additions made while the server confirmed dispatch', async () => {
  const f = await fixture(), claimed = vi.fn(), prior = f.received();
  f.remote.memberRunForCard = async () => {
    const run = f.lastRun();
    const path = localMemberWorktreePath(f.worktreeBase, f.base.projectId, run.id)!;
    put(path, 'secret.txt', 'added during dispatch');
    return run;
  };
  const result = await f.again("write('src/new.txt', 'must not run');", { claimed });
  expect(result).toMatchObject({ state: 'failed', changedPaths: [], exitCode: null, reportConfirmed: true,
    startError: expect.stringContaining('Prüfe die Vorschau erneut') });
  expect(claimed).not.toHaveBeenCalled();
  expect(f.calls).toEqual(['reserve', 'claim', 'failed']);
  expect(f.received()).toBe(prior);
  expect(readFileSync(join(f.from.folder, 'src/new.txt'), 'utf8')).toBe('new\n');
  expect(readFileSync(join(result.worktreePath, 'src/new.txt'), 'utf8')).toBe('new\n');
}, 60_000);

it('keeps the answer unconsumed and the earlier paths private when a claimed rework cannot start', async () => {
  const f = await fixture("write('src/new.txt', 'pending');");
  const claimed = vi.fn(), terminal = vi.spyOn(f.remote, 'reportMemberRun');
  f.remote.memberRunForCard = async () => null;
  const result = await f.again("write('src/new.txt', 'must not run');", { answer: { question: 'Continue?', text: 'Yes.' }, claimed });
  expect(result).toMatchObject({ state: 'failed', changedPaths: [], startError: expect.stringContaining('Agent nicht gestartet') });
  expect(claimed).not.toHaveBeenCalled();
  expect(f.calls).toEqual(['reserve', 'claim', 'failed']);
  expect(terminal).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ state: 'failed', changedPaths: [] }));
  expect(readFileSync(join(result.worktreePath, 'src/new.txt'), 'utf8')).toBe('pending');
});

it('keeps tracking a started rework even if saving its local acknowledgement fails', async () => {
  const f = await fixture('');
  const claimed = vi.fn(() => { throw Error('local write failed'); });
  expect((await f.again("write('src/new.txt', 'done');", { claimed })).state).toBe('succeeded');
  expect(claimed).toHaveBeenCalledOnce();
  expect(f.calls).toContain('running');
  expect(f.calls.at(-1)).toBe('succeeded');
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
