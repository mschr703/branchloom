import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import type { MemberResult, MemberResultDecision } from '../../src/main/team-member-results';
import { prepareTeamMemberBundle } from '../../src/main/team-member-bundle';
import { TeamMemberDevice } from '../../src/main/team-member-device';
import { OPEN_OVERLAP } from '../../src/main/open-project-files';
import { TeamResultAdoption } from '../../src/main/team-result-adoption';
import { seenPredecessorCode } from '../../src/main/team-predecessor-code';
import type { TeamMemberRun } from '../../src/main/team-workspace';
import type { TeamFinishedCard } from '../../src/shared/team-finished-card';
import { removeFolder } from '../../src/main/remove-folder';
import { openWork } from './open-work';

const open: Array<{ root: string; db: Database.Database }> = [];
afterEach(() => { for (const { root, db } of open.splice(0)) { db.close(); removeFolder(root); } });

const name = ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid'];
function git(cwd: string, ...args: string[]) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr));
  return result.stdout.trim();
}
function commit(cwd: string, files: Files, message = 'work') {
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(cwd, path, '..'), { recursive: true }); writeFileSync(join(cwd, path), text); }
  git(cwd, 'add', '-A'); git(cwd, ...name, 'commit', '-qm', message);
  return git(cwd, 'rev-parse', 'HEAD');
}
type Files = Record<string, string | Buffer>;
const lines = (change: Record<number, string> = {}) => Array.from({ length: 30 }, (_, index) => change[index] ?? `line ${index}`).join('\n') + '\n';

/** Mara owns the project, Nino worked on a card on another device. Every folder and every commit is real, only the server is not. */
async function team(start: Files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-result-adoption-')), db = new Database(':memory:');
  open.push({ root, db });
  const project = join(root, 'mara'), data = join(root, 'mara-data'), worktrees = join(root, 'mara-worktrees'), ninoData = join(root, 'nino-data');
  for (const folder of [project, data, worktrees, ninoData]) mkdirSync(folder);
  // The files stay as they were written, also where Git is set to Windows line ends.
  git(project, 'init', '-q', '--initial-branch=main'); git(project, 'config', 'core.autocrlf', 'false'); git(project, 'config', 'user.name', 'Mara'); git(project, 'config', 'user.email', 'mara@example.invalid');
  const base = commit(project, { 'game.txt': lines(), ...start }, 'Start');
  const workspaceId = randomUUID(), projectId = randomUUID(), cardId = randomUUID(), mara = randomUUID(), nino = randomUUID();
  const device = new TeamMemberDevice(db);
  device.setCheckout(workspaceId, projectId, mara, project);
  const clone = join(root, 'nino'); git(root, 'clone', '-q', '-c', 'core.autocrlf=false', project, clone);

  const results: MemberResult[] = [], bundles = new Map<string, Buffer>(), runs = new Map<string, TeamMemberRun>();
  const session = { memberId: mara, fingerprint: 'a' }, state = { role: 'owner', offline: false };
  const remote = {
    checkoutSession: vi.fn(async () => session),
    workspace: vi.fn(async () => ({ member: { id: mara, role: state.role }, projects: [{ id: projectId, canStartAgent: true }] })),
    memberResults: vi.fn(async () => results),
    memberResultPackage: vi.fn(async (_: unknown, receipt: MemberResult) => bundles.get(receipt.manifest.transferId)!),
    decideMemberResult: vi.fn(async ({ transferId }: { transferId: string }, decision: MemberResultDecision) => {
      if (state.offline) throw new Error('The team server does not answer.');
      results.find(result => result.manifest.transferId === transferId)!.decision = decision;
      return { transferId, decision, decidedAt: new Date().toISOString() };
    }),
    memberRunForCard: vi.fn(async ({ cardId: id }: { cardId: string }) => [...runs.values()].find(run => run.cardId === id) ?? null),
  };
  const adopted = vi.fn(), adoption = new TeamResultAdoption({ remote: remote as never, device, appDataDirectory: data, worktreeBase: worktrees, db, busy: () => false, adopted });

  const run = (actorId: string, deviceId: string, at = base): TeamMemberRun => ({ id: randomUUID(), workspaceId, projectId, cardId, actorId, deviceId, mutationId: randomUUID(), cardRevision: 0, baseCommit: at,
    cardTitle: 'Card', cardBrief: '', state: 'succeeded', createdAt: new Date().toISOString(), expiresAt: new Date().toISOString(), updatedAt: new Date().toISOString(), exitCode: 0, changedPaths: [] });
  /** Nino hands over what the agent made. */
  async function handOver(files: Files, message = 'Nino', remove: string[] = []) {
    const done = run(nino, randomUUID()), folder = join(ninoData, 'worktrees', projectId, done.id);
    mkdirSync(join(folder, '..'), { recursive: true });
    git(clone, 'worktree', 'add', '-q', '-b', `branchloom/member-${done.id}`, folder, base);
    for (const path of remove) rmSync(join(folder, path));
    const head = commit(folder, files, message);
    const { manifest, bundlePath } = await prepareTeamMemberBundle({ run: done, worktreeBase: join(ninoData, 'worktrees'), appDataDirectory: ninoData, confirmedHeadCommit: head });
    results.push({ manifest, receivedAt: new Date().toISOString(), state: 'quarantined', decision: null, decidedAt: null } as MemberResult);
    bundles.set(manifest.transferId, readFileSync(bundlePath));
    return { head, target: { workspaceId, projectId, cardId, expectedMemberId: mara, transferId: manifest.transferId } };
  }
  /** A run of Mara on this device, in a folder of the same repository. */
  function ownRun(files: Record<string, string>) {
    const done = run(mara, device.deviceId()), folder = join(worktrees, projectId, done.id);
    mkdirSync(join(folder, '..'), { recursive: true });
    git(project, 'worktree', 'add', '-q', '-b', `branchloom/member-${done.id}`, folder, base);
    const head = commit(folder, files, 'Mara'); runs.set(done.id, done);
    return { head, folder, target: { workspaceId, projectId, cardId, expectedMemberId: mara, runId: done.id } };
  }
  const head = () => git(project, 'rev-parse', 'HEAD'), text = (path: string) => readFileSync(join(project, path), 'utf8');
  return { root, project, data, base, remote, results, bundles, state, session, adoption, adopted, handOver, ownRun, head, text, nino, mara, workspaceId, projectId, cardId, device, db };
}
/** A state on disk that must not change by looking. */
const snapshot = (project: string) => createHash('sha256').update(git(project, 'count-objects', '-v') + git(project, 'for-each-ref') + git(project, 'status', '--porcelain') + git(project, 'rev-parse', 'HEAD')).digest('hex');
const script = (body: string, more: Record<string, unknown> = {}) => JSON.stringify({ name: 'example', scripts: { test: body }, ...more });

it('shows the owner what a colleague changed and puts it into the project', async () => {
  const f = await team(), { target, head } = await f.handOver({ 'game.txt': lines({ 3: 'jump' }), 'new.txt': 'new\n' }), before = snapshot(f.project);
  const look = await f.adoption.look(target);
  expect(look).toMatchObject({ adopted: false, joined: false, conflicts: [], blocker: null, branch: 'main', test: null, from: f.base, head: { commit: head, subject: 'Nino' } });
  expect(look.files.map(file => [file.path, file.status, file.added, file.removed])).toEqual([['game.txt', 'modified', 1, 1], ['new.txt', 'added', 1, 0]]);
  expect(snapshot(f.project)).toBe(before);

  expect(await f.adoption.adopt({ ...target, token: look.token, confirm: true, untested: true })).toEqual({ branch: 'main', commit: head, told: true });
  expect(f.head()).toBe(head); expect(f.text('new.txt')).toBe('new\n'); expect(git(f.project, 'status', '--porcelain')).toBe('');
  expect(f.results[0]!.decision).toBe('adopted');
  expect(await f.adoption.look(target)).toMatchObject({ adopted: true, blocker: null, files: [{ path: 'game.txt' }, { path: 'new.txt' }] });
});

it('says which commits went into the project, once and only after they are there, and nothing that follows can undo that', async () => {
  const f = await team(), { target, head } = await f.handOver({ 'new.txt': 'new\n' }), look = await f.adoption.look(target);
  f.adopted.mockImplementation(() => { expect(f.head()).toBe(head); throw new Error('The disk is full.'); });
  await expect(f.adoption.adopt({ ...target, token: 'another', confirm: true, untested: true })).rejects.toThrow();
  expect(f.adopted).not.toHaveBeenCalled();
  expect(await f.adoption.adopt({ ...target, token: look.token, confirm: true, untested: true })).toMatchObject({ commit: head, told: true });
  expect(f.adopted).toHaveBeenCalledExactlyOnceWith(realpathSync.native(f.project), f.base, head);
  const again = await f.adoption.look(target);
  await f.adoption.adopt({ ...target, token: again.token, confirm: true, untested: true });
  expect(f.adopted).toHaveBeenCalledOnce();
});

it('joins both states when the project went on, and shows only what is new in the project', async () => {
  const f = await team(), { target, head } = await f.handOver({ 'game.txt': lines({ 3: 'jump' }) });
  const mine = commit(f.project, { 'game.txt': lines({ 25: 'mine' }), 'own.txt': 'own\n' }), before = snapshot(f.project);
  const look = await f.adoption.look(target);
  expect(look).toMatchObject({ joined: true, conflicts: [], blocker: null, from: mine });
  expect(look.files.map(file => file.path)).toEqual(['game.txt']);
  expect(snapshot(f.project)).toBe(before);
  const { commit: now } = await f.adoption.adopt({ ...target, token: look.token, confirm: true, untested: true });
  expect(f.head()).toBe(now);
  expect(git(f.project, 'show', '--no-patch', '--format=%P|%an', now)).toBe(`${mine} ${head}|Mara`);
  expect(f.text('game.txt')).toBe(lines({ 3: 'jump', 25: 'mine' })); expect(f.text('own.txt')).toBe('own\n');
});

it('names the files that both changed and leaves the project alone', async () => {
  const f = await team(), { target } = await f.handOver({ 'game.txt': lines({ 3: 'jump' }), 'new.txt': 'new\n' });
  const mine = commit(f.project, { 'game.txt': lines({ 3: 'run' }) }), look = await f.adoption.look(target);
  expect(look).toMatchObject({ joined: true, conflicts: ['game.txt'], from: f.base });
  expect(look.files.map(file => file.path)).toEqual(['game.txt', 'new.txt']);
  await expect(f.adoption.adopt({ ...target, token: look.token, confirm: true, untested: true })).rejects.toThrow('same places');
  expect(f.head()).toBe(mine); expect(f.results[0]!.decision).toBeNull();
});

it('adopts only what was on screen', async () => {
  const f = await team(), { target } = await f.handOver({ 'new.txt': 'new\n' }), { token } = await f.adoption.look(target);
  const mine = commit(f.project, { 'own.txt': 'own\n' });
  await expect(f.adoption.adopt({ ...target, token, confirm: true, untested: true })).rejects.toThrow('changed since');
  expect(f.head()).toBe(mine);
});

it('says what is in the way in the project folder and overwrites nothing', async () => {
  const f = await team({ '.gitignore': 'local/\n' }), { target } = await f.handOver({ 'new.txt': 'new\n' });
  writeFileSync(join(f.project, 'New.txt'), 'open work\n');
  const open = await f.adoption.look(target);
  expect(open).toMatchObject({ blocker: { reason: OPEN_OVERLAP, files: ['New.txt'] }, openFiles: true });
  await expect(f.adoption.adopt({ ...target, token: open.token, confirm: true, untested: true })).rejects.toThrow(OPEN_OVERLAP);
  expect(f.text('New.txt')).toBe('open work\n'); expect(f.head()).toBe(f.base);
  rmSync(join(f.project, 'New.txt')); git(f.project, 'checkout', '-q', '--detach');
  expect((await f.adoption.look(target)).blocker?.reason).toBe('Ziel-Checkout hat keinen aktiven Branch.');
  git(f.project, 'checkout', '-q', 'main'); writeFileSync(join(f.project, '.git', 'MERGE_HEAD'), f.base + '\n');
  expect((await f.adoption.look(target)).blocker?.reason).toBe('Im Ziel-Checkout läuft bereits ein Git-Vorgang.');
});

it('leaves open files of the owner alone and tests without them', async () => {
  const f = await team({ 'mine.txt': 'base\n', 'package.json': script('node check.cjs'), 'check.cjs': "process.exit(require('node:fs').existsSync('Entwürfe') ? 1 : 0);" });
  // The project went on in the same file that the owner has open now.
  const { target } = await f.handOver({ 'game.txt': lines({ 3: 'jump' }), 'new.txt': 'new\n' }), mine = commit(f.project, { 'mine.txt': 'later\n' });
  const work = openWork(f.project, 'mine.txt'), before = work(), look = await f.adoption.look(target);
  expect(look).toMatchObject({ joined: true, blocker: null, openFiles: true, from: mine });
  expect(await f.adoption.test({ ...target, token: look.token })).toMatchObject({ state: 'passed' });
  const { commit: now } = await f.adoption.adopt({ ...target, token: look.token, confirm: true });
  expect(f.head()).toBe(now); expect(f.text('game.txt')).toBe(lines({ 3: 'jump' })); expect(f.text('new.txt')).toBe('new\n');
  expect(work()).toEqual(before);
  expect((await f.adoption.look(target)).openFiles).toBeUndefined();
});

it('leaves the own folder of a run on this device out of what is open in the project', async () => {
  const f = await team(), own = f.ownRun({ 'new.txt': 'new\n' });
  writeFileSync(join(own.folder, 'later.txt'), 'made afterwards\n');
  expect((await f.adoption.look(own.target)).openFiles).toBeUndefined();
});

it('never replaces a file that Git ignores in the project folder', async () => {
  const f = await team(), { target } = await f.handOver({ 'local.txt': 'from Nino\n' });
  writeFileSync(join(f.project, '.git', 'info', 'exclude'), 'local.txt\n'); writeFileSync(join(f.project, 'local.txt'), 'only here\n');
  const look = await f.adoption.look(target);
  expect(look.blocker).toEqual({ reason: OPEN_OVERLAP, files: ['local.txt'] });
  await expect(f.adoption.adopt({ ...target, token: look.token, confirm: true, untested: true })).rejects.toThrow(OPEN_OVERLAP);
  expect(f.text('local.txt')).toBe('only here\n');
});

it('runs the test of the project for the joined state, and a failed one holds the result back', async () => {
  const f = await team({ 'package.json': script('node check.cjs'), 'check.cjs': "const { readFileSync } = require('node:fs'); if (!readFileSync('game.txt', 'utf8').includes('mine') || readFileSync('new.txt', 'utf8') !== 'good\\n') { console.log('not good'); process.exit(1); }" });
  const { target } = await f.handOver({ 'new.txt': 'bad\n' });
  commit(f.project, { 'game.txt': lines({ 25: 'mine' }) });
  const before = snapshot(f.project), look = await f.adoption.look(target);
  expect(look.test).toEqual({ script: 'test', changed: null, state: 'open', output: '' });
  for (const untested of [undefined, true]) await expect(f.adoption.adopt({ ...target, token: look.token, confirm: true, untested })).rejects.toThrow('test');
  expect(await f.adoption.test({ ...target, token: look.token })).toMatchObject({ state: 'failed', output: expect.stringContaining('not good') });
  await expect(f.adoption.adopt({ ...target, token: look.token, confirm: true, untested: true })).rejects.toThrow('test');
  expect(snapshot(f.project)).toBe(before);

  const better = await f.handOver({ 'new.txt': 'good\n' }), next = await f.adoption.look(better.target);
  expect(await f.adoption.test({ ...better.target, token: next.token })).toMatchObject({ state: 'passed' });
  expect((await f.adoption.look(better.target)).test?.state).toBe('passed');
  await f.adoption.adopt({ ...better.target, token: next.token, confirm: true });
  expect(f.text('new.txt')).toBe('good\n');
});

it.each([['false', 'good\n'], ['true', 'good\r\n']])('tests the files with the line ends of the project folder (autocrlf %s)', async (autocrlf, there) => {
  const f = await team({ 'package.json': script('node check.cjs'), 'check.cjs': `process.exit(require('node:fs').readFileSync('new.txt', 'utf8') === ${JSON.stringify(there)} ? 0 : 1)` });
  git(f.project, 'config', 'core.autocrlf', autocrlf);
  const { target } = await f.handOver({ 'new.txt': 'good\n' }), { token } = await f.adoption.look(target);
  expect(await f.adoption.test({ ...target, token })).toMatchObject({ state: 'passed' });
});

it('tests a project with very long paths', async () => {
  const deep = `${'a-folder-with-a-long-name/'.repeat(8)}note.txt`, f = await team({ 'package.json': script(`node -e "require('node:fs').readFileSync('${deep}')"`) });
  for (const folder of [f.project, join(f.root, 'nino')]) git(folder, 'config', 'core.longpaths', 'true');
  const { target } = await f.handOver({ [deep]: 'far away\n' }), { token } = await f.adoption.look(target);
  expect(await f.adoption.test({ ...target, token })).toMatchObject({ state: 'passed' });
});

it('says when the result changes the test itself', async () => {
  const f = await team({ 'package.json': script('node check.cjs') }), { target } = await f.handOver({ 'package.json': script('exit 0') });
  expect((await f.adoption.look(target)).test).toMatchObject({ script: 'test', changed: 'exit 0', state: 'open' });
});

it('stops a test that takes too long for somebody', async () => {
  const f = await team({ 'package.json': script('node -e "setInterval(() => {}, 1000)"') }), { target } = await f.handOver({ 'new.txt': 'new\n' });
  const { token } = await f.adoption.look(target), running = f.adoption.test({ ...target, token });
  await vi.waitFor(async () => expect((await f.adoption.look(target)).test?.state).toBe('running'));
  f.adoption.stopTest({ ...target, token });
  expect((await running).state).toBe('open');
  expect(f.head()).toBe(f.base);
});

it('gives nothing to anybody but the owner', async () => {
  const f = await team(), { target } = await f.handOver({ 'new.txt': 'new\n' }), { token } = await f.adoption.look(target);
  f.state.role = 'admin';
  await expect(f.adoption.look(target)).rejects.toThrow('Only the owner');
  await expect(f.adoption.adopt({ ...target, token, confirm: true, untested: true })).rejects.toThrow('Only the owner');
  await expect(f.adoption.decline(target)).rejects.toThrow('Only the owner');
  f.state.role = 'owner'; f.session.memberId = randomUUID();
  await expect(f.adoption.look(target)).rejects.toThrow('Only the owner');
  expect(f.head()).toBe(f.base);
});

it('takes no package that is not the one of the receipt', async () => {
  const f = await team(), { target } = await f.handOver({ 'new.txt': 'new\n' });
  f.bundles.set(target.transferId, Buffer.from('something else'));
  await expect(f.adoption.look(target)).rejects.toThrow('changed after receipt');
  f.results[0]!.missing = true;
  await expect(f.adoption.look(target)).rejects.toThrow('no longer has this result');
  await expect(f.adoption.look({ ...target, transferId: randomUUID() })).rejects.toThrow('no longer has this result');
  await expect(f.adoption.look({ ...target, cardId: randomUUID() })).rejects.toThrow('no longer has this result');
  expect(f.head()).toBe(f.base);
});

it('takes no settings for Git from a colleague', async () => {
  const f = await team({ '.gitattributes': '*.model filter=other\n' });
  for (const [files, reason] of [[{ '.gitattributes': '* filter=evil\n' }, 'changed Git attributes'], [{ 'a.model': 'x\n' }, 'filter or merge driver']] as const) {
    const { target } = await f.handOver(files), look = await f.adoption.look(target);
    expect(look.blocker?.reason).toContain(reason);
    await expect(f.adoption.adopt({ ...target, token: look.token, confirm: true, untested: true })).rejects.toThrow(reason);
  }
  expect(f.head()).toBe(f.base);
});

it('tells the colleague later when the server did not answer', async () => {
  const f = await team(), { target, head } = await f.handOver({ 'new.txt': 'new\n' }), { token } = await f.adoption.look(target);
  f.state.offline = true;
  expect(await f.adoption.adopt({ ...target, token, confirm: true, untested: true })).toEqual({ branch: 'main', commit: head, told: false });
  expect(await f.adoption.look(target)).toMatchObject({ adopted: true });
  f.state.offline = false; await f.adoption.look(target);
  expect(f.results[0]!.decision).toBe('adopted');
});

it('leaves no copy behind after a decision, and a declined result can still be adopted', async () => {
  const f = await team(), { target, head } = await f.handOver({ 'new.txt': 'new\n' });
  const copies = () => ['team-result-packages', 'team-member-reviews'].flatMap(folder => existsSync(join(f.data, folder)) ? readdirSync(join(f.data, folder)).filter(entry => !entry.startsWith('.')) : []);
  await f.adoption.look(target); expect(copies().length).toBeGreaterThan(0);
  await f.adoption.decline(target);
  expect(copies()).toEqual([]); expect(f.results[0]!.decision).toBe('declined'); expect(f.head()).toBe(f.base);
  const { token } = await f.adoption.look(target);
  await f.adoption.adopt({ ...target, token, confirm: true, untested: true });
  expect(f.head()).toBe(head); expect(copies()).toEqual([]); expect(f.results[0]!.decision).toBe('adopted');
});

it('finishes an adoption although the server deletes the package meanwhile', async () => {
  const f = await team(), { target } = await f.handOver({ 'game.txt': lines({ 3: 'Nino' }) });
  await f.adoption.decline(target);
  // Looking at it again brings the package to this device, so nothing is missing for the click that follows.
  const { token } = await f.adoption.look(target);
  Object.assign(f.results[0]!, { missing: true, removed: true });
  f.state.offline = true;
  expect(await f.adoption.adopt({ ...target, token, confirm: true, untested: true })).toMatchObject({ branch: 'main', told: false });
  // The project has the work, but the server still thinks it was declined. The next look needs no package to correct that.
  f.state.offline = false;
  expect(f.results[0]!.decision).toBe('declined');
  expect(await f.adoption.look(target)).toMatchObject({ adopted: true });
  expect(f.results[0]!.decision).toBe('adopted');
  expect(f.remote.memberResultPackage).toHaveBeenCalledTimes(1);
});

it('adopts an own run straight from its folder', async () => {
  const f = await team(), { target, head } = f.ownRun({ 'new.txt': 'mine\n' }), look = await f.adoption.look(target);
  expect(look).toMatchObject({ adopted: false, conflicts: [], blocker: null, files: [{ path: 'new.txt' }] });
  expect(await f.adoption.adopt({ ...target, token: look.token, confirm: true, untested: true })).toEqual({ branch: 'main', commit: head, told: true });
  expect(f.text('new.txt')).toBe('mine\n'); expect(f.remote.decideMemberResult).not.toHaveBeenCalled();
});

it('takes the card to the finished ones, and lets go what waits for it once the new state is shared', async () => {
  const f = await team(), { target } = await f.handOver({ 'new.txt': 'new\n' }), look = await f.adoption.look(target), next = randomUUID();
  const columns = [{ id: randomUUID(), name: 'Executing' }, { id: randomUUID(), name: 'Done' }], card = { id: f.cardId, columnId: columns[0]!.id, revision: 3, memberRun: null };
  const waiting = { id: next, columnId: columns[0]!.id, revision: 0, memberRun: null, runGate: { canStart: false, dependencies: [{ prerequisiteCardId: f.cardId, status: 'blocked', hand: { releasedAt: null } }] } };
  const more = { board: vi.fn(async () => ({ columns, cards: [card, waiting] })), moveCard: vi.fn(), releaseTeamCards: vi.fn() };
  Object.assign(f.remote, more);
  expect(await f.adoption.adopt({ ...target, token: look.token, confirm: true, untested: true })).toMatchObject({ told: true, column: 'Done' });
  expect(more.moveCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: f.cardId, columnId: columns[1]!.id, expectedRevision: 3 }));
  expect(more.releaseTeamCards).not.toHaveBeenCalled();
  await f.adoption.shared({ workspaceId: f.workspaceId, projectId: f.projectId });
  expect(more.releaseTeamCards).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ expectedMemberId: f.mara, cardId: f.cardId, cardIds: [next], released: true }));
  // Whoever holds one of them back later is not overruled.
  await f.adoption.shared({ workspaceId: f.workspaceId, projectId: f.projectId });
  expect(more.releaseTeamCards).toHaveBeenCalledOnce();
});

it('waits for an own run that is not finished', async () => {
  const f = await team(), { target } = f.ownRun({ 'new.txt': 'mine\n' });
  f.remote.memberRunForCard.mockResolvedValueOnce({ id: target.runId, actorId: f.mara, deviceId: f.device.deviceId(), state: 'running' } as never);
  await expect(f.adoption.look(target)).rejects.toThrow('not finished');
});

it('takes the open files of an own run along, because many agents may not commit', async () => {
  const f = await team({ 'package.json': script('node check.js') }), { target, folder, head } = f.ownRun({ 'check.js': "if (!require('fs').existsSync('picture.png')) process.exit(1);\n" });
  writeFileSync(join(folder, 'picture.png'), Buffer.from([0, 1, 2, 255])); writeFileSync(join(folder, 'game.txt'), lines({ 5: 'open' })); rmSync(join(folder, 'check.js')); writeFileSync(join(folder, 'check.js'), "require('fs').statSync('picture.png');\n");
  const before = snapshot(f.project), inside = snapshot(folder), look = await f.adoption.look(target);
  expect(look).toMatchObject({ adopted: false, blocker: null, head: { subject: 'Card' } });
  expect(look.files.map(file => [file.path, file.status])).toEqual([['check.js', 'added'], ['game.txt', 'modified'], ['picture.png', 'added']]);
  // Looking leaves everything as it is, and the same files are the same state.
  expect([snapshot(f.project), snapshot(folder)]).toEqual([before, inside]);
  expect((await f.adoption.look(target)).token).toBe(look.token);

  expect(await f.adoption.test({ ...target, token: look.token })).toMatchObject({ state: 'passed' });
  const { commit: adopted } = await f.adoption.adopt({ ...target, token: look.token, confirm: true });
  expect(f.head()).toBe(adopted); expect(f.text('game.txt')).toContain('open'); expect(readFileSync(join(f.project, 'picture.png'))).toEqual(Buffer.from([0, 1, 2, 255]));
  expect(git(f.project, 'rev-parse', 'HEAD~1')).toBe(head); expect(git(f.project, 'status', '--porcelain')).toBe('');
  // The folder of the run knows it as well, so nothing looks unsaved there.
  expect(git(folder, 'rev-parse', 'HEAD')).toBe(adopted); expect(git(folder, 'status', '--porcelain')).toBe('');
  expect(await f.adoption.look(target)).toMatchObject({ adopted: true });

  // The next card finds it by that commit. The team server only knows that something was open.
  const card = { cardId: f.cardId, title: 'Card', done: 'run' as const, at: '', changed: false, corrected: false, notes: null, git: { head, committed: true, dirty: true, files: [], fileCount: 3 }, code: { commit: head, reason: 'unknown' as const } } satisfies TeamFinishedCard;
  const seen = async (at: string) => (await seenPredecessorCode(f.remote as never, f, [card], { path: f.project, at })).get(f.cardId);
  expect(await seen(f.base)).toEqual({ commit: adopted, reason: 'held' });
  expect(await seen(adopted)).toEqual({ commit: adopted, reason: null });
});

it('sees an open change of the same length that came right after Git last looked', async () => {
  const f = await team(), { target, folder } = f.ownRun({ 'stop.txt': 'stop 3\n' }), file = join(folder, 'stop.txt');
  // Both in one second a while ago. Only the age of its index tells Git to read the file again, and a copy made now is too young for that.
  const index = git(folder, 'rev-parse', '--path-format=absolute', '--git-path', 'index'), past = Math.floor(Date.now() / 1000) - 60;
  git(folder, 'config', 'core.trustctime', 'false');
  utimesSync(file, past, past); git(folder, 'update-index', '-q', '--refresh');
  writeFileSync(file, 'stop 4\n'); utimesSync(file, past, past); utimesSync(index, past, past);
  const look = await f.adoption.look(target);
  await f.adoption.adopt({ ...target, token: look.token, confirm: true, untested: true });
  expect(f.text('stop.txt')).toBe('stop 4\n');
});

it('looks again when somebody went on in the folder of an own run', async () => {
  const f = await team(), { target, folder } = f.ownRun({ 'new.txt': 'mine\n' });
  writeFileSync(join(folder, 'open.txt'), 'one\n');
  const { token } = await f.adoption.look(target);
  writeFileSync(join(folder, 'open.txt'), 'two\n');
  await expect(f.adoption.adopt({ ...target, token, confirm: true, untested: true })).rejects.toThrow('changed since it was shown'); expect(f.head()).toBe(f.base);
});

it('names what cannot come along from the folder of an own run', async () => {
  const f = await team(), { target, folder } = f.ownRun({ 'new.txt': 'mine\n' });
  mkdirSync(join(folder, 'inner')); git(join(folder, 'inner'), 'init', '-q'); commit(join(folder, 'inner'), { 'a.txt': 'a' });
  expect((await f.adoption.look(target)).blocker).toEqual({ reason: '„inner“ lässt sich nicht mit übernehmen. Verschiebe oder lösche es im Arbeitsordner der Karte.', files: [] });
  rmSync(join(folder, 'inner'), { recursive: true }); writeFileSync(join(folder, 'open.txt'), 'open\n');
  writeFileSync(join(git(folder, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD'), f.base + '\n');
  expect((await f.adoption.look(target)).blocker?.reason).toBe('Worktree hat nicht committete Änderungen.');
});

it('takes the work of a colleague into a project without a test only after a separate answer', async () => {
  const f = await team(), { head, target } = await f.handOver({ 'new.txt': 'new\n' }), look = await f.adoption.look(target);
  expect(look).toMatchObject({ test: null, blocker: null }); expect(look.others).toBeUndefined();
  await expect(f.adoption.adopt({ ...target, token: look.token, confirm: true })).rejects.toThrow('needs an explicit confirmation'); expect(f.head()).toBe(f.base);
  await f.adoption.adopt({ ...target, token: look.token, confirm: true, untested: true }); expect(f.head()).toBe(head);
});

it('says when another script of the project could be its test', async () => {
  const f = await team({ 'package.json': JSON.stringify({ scripts: { check: 'node check.js' } }) }), { target } = await f.handOver({ 'new.txt': 'new\n' });
  expect(await f.adoption.look(target)).toMatchObject({ test: null, blocker: null, others: true });
  await f.adoption.setScript(target, 'check');
  const chosen = await f.adoption.look(target);
  expect(chosen.test).toMatchObject({ script: 'check', state: 'open' }); expect(chosen.others).toBeUndefined();
  // Now there is a test, so the answer without one no longer counts.
  await expect(f.adoption.adopt({ ...target, token: chosen.token, confirm: true, untested: true })).rejects.toThrow('has to pass'); expect(f.head()).toBe(f.base);
});

it('does not lose the test of the project through the name of a script that does not exist', async () => {
  const f = await team({ 'package.json': JSON.stringify({ scripts: { test: 'node -e "process.exit(1)"' } }) }), { target } = await f.handOver({ 'new.txt': 'new\n' });
  await f.adoption.setScript(target, 'tset');
  const look = await f.adoption.look(target);
  expect(look.test).toMatchObject({ script: 'test', state: 'open' });
  await expect(f.adoption.adopt({ ...target, token: look.token, confirm: true, untested: true })).rejects.toThrow('has to pass'); expect(f.head()).toBe(f.base);
});

const picture = (width: number, height: number, rest = 40) => {
  const head = Buffer.alloc(33); Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(head);
  head.writeUInt32BE(width, 16); head.writeUInt32BE(height, 20);
  return Buffer.concat([head, Buffer.alloc(rest, 7)]);
};

it('names pictures, sounds and models with their size, shows the pictures and brings every byte into the project', async () => {
  const train = picture(4, 4, 900), old = picture(8, 8, 100), bell = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(2_000)]);
  const f = await team({ 'assets/train.png': old, 'assets/gone.png': old });
  const { target } = await f.handOver({ 'assets/train.png': train, 'assets/bell.ogg': bell, 'assets/huge.png': picture(60_000, 60_000), 'fake.jpg': bell, 'new.txt': 'new\n' }, 'Nino', ['assets/gone.png']);
  const look = await f.adoption.look(target), file = (path: string) => look.files.find(item => item.path === path);
  expect(look.blocker).toBeNull();
  expect(file('assets/train.png')).toMatchObject({ binary: true, status: 'modified', size: { before: old.length, after: train.length } });
  expect(file('assets/bell.ogg')).toMatchObject({ binary: true, status: 'added', size: { before: null, after: 2_004 } });
  expect(file('assets/gone.png')).toMatchObject({ status: 'deleted', size: { before: old.length, after: null } });
  expect(file('new.txt')).not.toHaveProperty('size');

  const paths = look.files.map(item => item.path), ask = { ...target, scope: look.scope, ignoreWhitespace: false, fingerprint: look.fingerprint };
  const shown = await f.adoption.pictures({ ...ask, paths });
  expect(shown).toEqual([
    { path: 'assets/gone.png', before: { type: 'image/png', bytes: new Uint8Array(old) }, after: null },
    { path: 'assets/train.png', before: { type: 'image/png', bytes: new Uint8Array(old) }, after: { type: 'image/png', bytes: new Uint8Array(train) } },
  ]);
  await expect(f.adoption.pictures({ ...ask, paths: ['game.txt'] })).rejects.toThrow('nicht Teil des Vergleichs');
  await expect(f.adoption.pictures({ ...ask, fingerprint: 'other', paths })).rejects.toThrow('geändert');

  await f.adoption.adopt({ ...target, token: look.token, confirm: true, untested: true });
  expect(readFileSync(join(f.project, 'assets/train.png')).equals(train)).toBe(true); expect(readFileSync(join(f.project, 'assets/bell.ogg')).equals(bell)).toBe(true);
  expect(existsSync(join(f.project, 'assets/gone.png'))).toBe(false);
});
