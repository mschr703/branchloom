import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, it, onTestFinished, vi } from 'vitest';
import { COPY_AGENT, COPY_MOVED, ProjectCopies, type CopyPiece } from '../../src/main/creation-project-copy';
import { repositoryOf } from '../../src/main/git-defaults';
import { worktreeRepositoryKey } from '../../src/main/git-worktree';
import { installIntegrationQueue } from '../../src/main/integration-queue';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';

// What a version in the project folder has to do with Git, and with an agent that works there. Everything about the files themselves is in creation-project-copy.test.ts.

const COIN = 'c0000000-0000-4000-8000-000000000001', COIN_2 = 'c0000000-0000-4000-8000-000000000002', PLACE = 'assets/icons/muenze.png';
const coin = (text = 'Münze 1', more: Partial<CopyPiece> = {}): CopyPiece => ({ creationId: COIN, series: [COIN, COIN_2], number: 1, format: 'png', ending: 'png', name: 'Münze', bytes: Buffer.from(text), ...more });
const second = () => coin('Münze 2', { creationId: COIN_2, number: 2 });
const git = (cwd: string, ...args: string[]) => {
  const { status, stdout, stderr } = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (status !== 0) throw new Error(stderr);
  return stdout.trimEnd();
};

const newFolder = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'branchloom-project-copy-')));
/** Made once and copied for every test, because both take long: a database with all its tables, and a repository with one commit. */
const template = newFolder();
beforeAll(() => {
  new StudioStore(join(template, 'studio.sqlite')).close();
  const project = join(template, 'Marktstand');
  mkdirSync(project);
  git(project, 'init', '-q', '-b', 'main', '--template=');
  for (const [name, value] of [['core.autocrlf', 'false'], ['user.name', 'Beispiel'], ['user.email', 'beispiel@example.invalid']] as const) git(project, 'config', name, value);
  writeFileSync(join(project, 'README.md'), 'Marktstand\n');
  git(project, 'add', '-A');
  git(project, 'commit', '-qm', 'Anfang');
});
afterAll(() => removeFolder(template));
afterEach(() => { vi.unstubAllEnvs(); });

function fixture({ repository = true, part = '' } = {}) {
  const root = newFolder(), top = join(root, 'Marktstand'), project = join(top, part), options = { git: true };
  copyFileSync(join(template, 'studio.sqlite'), join(root, 'studio.sqlite'));
  const store = new StudioStore(join(root, 'studio.sqlite')), heard = vi.fn<(root: string, before: string, after: string) => void>(), copies = new ProjectCopies(store, heard);
  onTestFinished(() => { store.close(); removeFolder(root); });
  if (repository) cpSync(join(template, 'Marktstand'), top, { recursive: true });
  mkdirSync(project, { recursive: true });
  const { id: projectId } = store.createProject({ name: 'Marktstand', path: project }), scope = { projectId }, at = (path: string) => join(project, path);
  const plan = (piece: CopyPiece, path = PLACE) => copies.plan(scope, project, piece, path, options);
  /** Every folder and file with its time and content, so that nothing can have been written in between. */
  const tree = (folder = project, above = ''): string[] => readdirSync(folder, { withFileTypes: true }).filter(({ name }) => above || name !== '.git').flatMap(entry => {
    const path = above + entry.name, file = join(folder, entry.name);
    return entry.isDirectory() ? [`${path}/`, ...tree(file, `${path}/`)] : [`${path}|${lstatSync(file, { bigint: true }).mtimeNs}|${readFileSync(file, 'latin1')}`];
  });
  return { root, top, project, scope, store, copies, heard, at, plan, tree, options, names: () => tree().map(entry => entry.split('|')[0]!).sort(),
    write: (path: string, content: string | Buffer) => { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), content); }, read: (path = PLACE) => readFileSync(at(path), 'utf8'),
    git: (...args: string[]) => git(top, ...args), status: () => git(top, 'status', '--porcelain', '-uall'), commits: () => git(top, 'rev-list', '--count', 'HEAD'), last: () => git(top, 'log', '-1', '--format=%an: %s', '--name-status').split(/\n+/),
    put: async (piece: CopyPiece, path = PLACE, more: { replace?: true; commit?: true } = {}) => copies.put(scope, project, piece, { path, token: (await plan(piece, path)).token, ...more }, options),
    undo: (path = PLACE) => copies.undo(scope, project, path, options), list: () => copies.list(scope, project) };
}
type Fixture = ReturnType<typeof fixture>;
/** A card on its way into a branch. */
function queue({ store, scope: { projectId }, project }: Fixture, state: string, branch = 'main') {
  installIntegrationQueue(store);
  const cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Regal aufbauen' }).id;
  store.db.prepare(`INSERT INTO integration_items (project_id, card_id, repository_key, target_branch, source_head, target_head, card_fingerprint, state, created_at, updated_at) VALUES (?, ?, ?, ?, 'a', 'b', 'c', ?, 'd', 'd')`).run(projectId, cardId, worktreeRepositoryKey(project), branch, state);
}

it('saves only this one file, runs no hook and starts no maintenance', async () => {
  const f = fixture(), place = 'assets/m[1].png';
  // With this Git would leave something behind after every commit.
  appendFileSync(f.at('.git/config'), '[maintenance]\n\tautoDetach = false\n[maintenance "commit-graph"]\n\tenabled = true\n\tauto = -1\n');
  mkdirSync(f.at('.git/hooks'));
  for (const hook of ['pre-commit', 'commit-msg', 'post-commit']) writeFileSync(f.at(`.git/hooks/${hook}`), `#!/bin/sh\ntouch ${hook}.txt\nexit 1\n`, { mode: 0o755 });
  f.write('vorgemerkt.txt', 'eins');
  f.git('add', 'vorgemerkt.txt');
  f.write('vorgemerkt.txt', 'zwei');
  f.write('README.md', 'offen\n');
  f.write('assets/m1.png', 'neu');
  const before = f.status(), staged = f.git('diff', '--cached'), look = await f.plan(coin(), place);
  expect(look.git).toEqual({ branch: 'main' });
  expect((await f.copies.put(f.scope, f.project, coin(), { path: place, token: look.token, commit: true }, f.options)).git).toEqual({ branch: 'main', saved: true });
  expect(f.last()).toEqual([`Beispiel: Add ${place}`, `A\t${place}`]);
  expect([f.status(), f.git('diff', '--cached'), f.commits()]).toEqual([before, staged, '2']);
  expect(existsSync(f.at('.git/objects/info/commit-graphs'))).toBe(false);
});

it('saves a copy later, and also when the person has staged it', async () => {
  const f = fixture();
  expect((await f.put(coin())).git).toEqual({ branch: 'main' });
  f.git('add', PLACE);
  const before = f.tree();
  expect(await f.put(coin(), PLACE, { commit: true })).toMatchObject({ step: 'same', git: { branch: 'main', saved: true } });
  expect([f.tree(), f.status(), f.commits()]).toEqual([before, '', '2']);
  // Another version is there, but not in the last commit yet.
  expect((await f.plan(second())).git).toEqual({ branch: 'main' });
});

it('saves without a signature, and for somebody who has no name in Git', async () => {
  const f = fixture();
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(f.root, 'gibt-es-nicht'));
  for (const name of ['user.name', 'user.email']) f.git('config', '--unset', name);
  for (const [name, value] of [['user.useConfigOnly', 'true'], ['commit.gpgSign', 'true'], ['gpg.program', 'gibt-es-nicht']] as const) f.git('config', name, value);
  expect((await f.put(coin(), PLACE, { commit: true })).git).toEqual({ branch: 'main', saved: true });
  expect(f.last()[0]).toBe(`Branchloom: Add ${PLACE}`);
});

it('leaves the file there and nothing staged when Git refuses the commit', async () => {
  const f = fixture();
  writeFileSync(f.at('.git/refs/heads/main.lock'), '');
  const { step, git: said } = await f.put(coin(), PLACE, { commit: true });
  expect([step, said, f.read(), f.status()]).toEqual(['same', { branch: 'main' }, 'Münze 1', `?? ${PLACE}`]);
  expect(f.heard).not.toHaveBeenCalled();
});

it.each<[string, (f: Fixture) => void]>([
  ['busy', f => writeFileSync(f.at('.git/MERGE_HEAD'), f.git('rev-parse', 'HEAD'))],
  ['busy', f => queue(f, 'integrating')],
  ['no-branch', f => f.git('switch', '-q', '--detach')],
  ['ignored', f => f.write('.gitignore', 'assets/\n')],
  ['staged', f => { f.write(PLACE, 'vorgemerkt'); f.git('add', PLACE); f.write(PLACE, 'von Hand gemalt'); }],
])('makes no commit while Git is %s', async (stop, prepare) => {
  const f = fixture();
  prepare(f);
  const head = f.git('rev-parse', 'HEAD'), index = f.git('ls-files', '--stage'), look = await f.plan(coin());
  expect(look.git).toEqual({ stop });
  expect((await f.copies.put(f.scope, f.project, coin(), { path: PLACE, token: look.token, replace: true, commit: true }, f.options)).git).toEqual({ stop });
  expect([f.read(), f.git('rev-parse', 'HEAD'), f.git('ls-files', '--stage')]).toEqual(['Münze 1', head, index]);
});

it('counts the cards that wait for this branch, as long as there is something to save', async () => {
  const f = fixture();
  for (const [state, branch] of [['ready', 'main'], ['ready', 'main'], ['queued', 'main'], ['ready', 'anders']] as const) queue(f, state, branch);
  expect((await f.plan(coin())).git).toEqual({ branch: 'main', ready: 2 });
  expect((await f.put(coin())).git).toEqual({ branch: 'main', ready: 2 });
  expect((await f.put(coin(), PLACE, { commit: true })).git).toEqual({ branch: 'main', saved: true });
});

it('stops when the branch changed since the person looked, but not because Git is busy for a moment', async () => {
  const f = fixture(), { token } = await f.plan(coin()), put = () => f.copies.put(f.scope, f.project, coin(), { path: PLACE, token, commit: true }, f.options);
  for (const other of [['-qc', 'versuch'], ['-q', '--detach']]) {
    f.git('switch', ...other);
    await expect(put()).rejects.toThrow(COPY_MOVED);
  }
  expect(f.names()).toEqual(['README.md']);
  f.git('switch', '-q', 'main');
  writeFileSync(f.at('.git/index.lock'), '');
  expect(await put()).toMatchObject({ step: 'same', git: { stop: 'busy' } });
  unlinkSync(f.at('.git/index.lock'));
  expect([f.read(), f.status()]).toEqual(['Münze 1', `?? ${PLACE}`]);
});

it('takes the same yes twice, but does nothing twice', async () => {
  const f = fixture();
  f.write(PLACE, 'von Hand gemalt');
  const { token } = await f.plan(coin()), put = () => f.copies.put(f.scope, f.project, coin(), { path: PLACE, token, replace: true, commit: true }, f.options);
  expect(await put()).toMatchObject({ step: 'same', git: { branch: 'main', saved: true } });
  const all = () => [f.tree(), f.list(), readdirSync(join(f.root, 'creations/replaced')), f.commits()], before = all();
  expect(await put()).toMatchObject({ step: 'same', git: { branch: 'main', saved: true } });
  expect(all()).toEqual(before);
  // It was for the moment in which the person looked, so it makes no commit any more.
  f.git('reset', '-q', '--soft', 'HEAD~1');
  expect((await put()).git).toEqual({ branch: 'main' });
  expect(f.commits()).toBe('1');
});

it.each<[string, true | undefined]>([['without a commit', undefined], ['with a commit for each', true]])('leads from two versions back to what Git had, %s', async (_, commit) => {
  // Not a single byte may be missing when it comes back.
  const f = fixture(), original = Buffer.from('\x89PNG\r\n\x1a\n\0von Hand gemalt\r\n', 'latin1');
  f.write(PLACE, original);
  f.git('add', '-A');
  f.git('commit', '-qm', 'Bild');
  // Whatever else is open stays like that.
  f.write('vorgemerkt.txt', 'eins');
  f.git('add', 'vorgemerkt.txt');
  await f.put(coin(), PLACE, { replace: true, commit });
  await f.put(second(), PLACE, { commit });
  if (commit) {
    expect(f.last()).toEqual([`Beispiel: Update ${PLACE}`, `M\t${PLACE}`]);
    unlinkSync(f.at(PLACE));
  }
  expect(await f.undo()).toEqual({});
  expect(readFileSync(f.at(PLACE))).toEqual(original);
  expect([f.status(), f.commits(), f.last()[0]]).toEqual(['A  vorgemerkt.txt', ...commit ? ['5', `Beispiel: Restore ${PLACE}`] : ['2', 'Beispiel: Bild']]);
});

it('takes a saved copy out of Git again, also after another version that was in no commit', async () => {
  const f = fixture();
  await f.put(coin(), PLACE, { commit: true });
  await f.put(second());
  await f.undo();
  expect([f.last(), f.names(), f.status()]).toEqual([[`Beispiel: Remove ${PLACE}`, `D\t${PLACE}`], ['README.md'], '']);
});

/** The last commit still has the copy after these. Without a branch nobody can say so. */
it.each<[string, (f: Fixture) => void, (f: Fixture) => unknown, string, { stays?: true }]>([
  ['a file that was in no commit', f => f.write(PLACE, 'nie gespeichert'), () => {}, ` M ${PLACE}`, { stays: true }],
  ['another branch', () => {}, async f => { await f.put(second()); f.git('switch', '-qc', 'versuch'); }, ` D ${PLACE}`, { stays: true }],
  ['no branch', () => {}, f => f.git('switch', '-q', '--detach'), ` D ${PLACE}`, {}],
  ['a file that somebody went on with', () => {}, f => { f.write(PLACE, 'anders'); f.git('commit', '-qam', 'Anders'); f.write(PLACE, 'Münze 1'); }, ` D ${PLACE}`, {}],
])('makes no commit on the way back for %s', async (_, before, meanwhile, status, answer) => {
  const f = fixture();
  before(f);
  await f.put(coin(), PLACE, { replace: true, commit: true });
  await meanwhile(f);
  const head = f.git('rev-parse', 'HEAD');
  expect(await f.undo()).toEqual(answer);
  expect([f.git('rev-parse', 'HEAD'), f.status()]).toEqual([head, status]);
  expect(f.heard).toHaveBeenCalledTimes(1);
});

it.each([['as it was', false], ['gone', true]])('says that Git still has the copy if the person saved it and the file is %s', async (_, gone) => {
  const f = fixture();
  // Like the store for large files, Git can keep something else than what lies in the folder.
  if (!gone) { f.write('.gitattributes', '*.png filter=probe\n'); f.git('config', 'filter.probe.clean', 'tr 1 2'); }
  f.write(PLACE, 'von Hand gemalt');
  await f.put(coin(), PLACE, { replace: true });
  f.git('add', '-A');
  f.git('commit', '-qm', 'Münze');
  if (gone) unlinkSync(f.at(PLACE));
  expect(await f.undo()).toEqual({ stays: true });
  expect([f.read(), f.status(), f.commits()]).toEqual(['von Hand gemalt', ` M ${PLACE}`, '2']);
});

it('has everything as it was when the person comes back to the branch', async () => {
  const f = fixture();
  f.write(PLACE, 'von Hand gemalt');
  f.git('add', '-A');
  f.git('commit', '-qm', 'Bild');
  f.git('switch', '-qc', 'neu');
  await f.put(coin(), PLACE, { replace: true, commit: true });
  const before = f.list();
  f.git('switch', '-q', 'main');
  expect(f.list()).toEqual([{ path: PLACE, creationId: COIN, number: 1, format: 'png', at: expect.any(String), state: 'gone', keeps: true }]);
  await expect(f.copies.changed(f.scope, f.project, PLACE)).rejects.toThrow(COPY_MOVED);
  const plan = await f.plan(coin());
  expect(plan.step).toBe('replace');
  expect(plan).not.toHaveProperty('was');
  f.git('switch', '-q', 'neu');
  expect(f.list()).toEqual(before);
  expect(await f.undo()).toEqual({});
  expect([f.read(), f.status(), f.last()[0]]).toEqual(['von Hand gemalt', '', `Beispiel: Restore ${PLACE}`]);
});

it('works in a part of a repository and tells of every commit', async () => {
  const f = fixture({ part: 'teil' }), root = join(f.root, 'verweis'), heads = [f.git('rev-parse', 'HEAD')], tops: string[] = [];
  // Whoever listens gets the folder as it was given, can find the repository with it, and may fail.
  symlinkSync(f.project, root, 'junction');
  f.heard.mockImplementation(folder => { tops.push(repositoryOf(folder).root); throw new Error('kein Netz'); });
  const { token } = await f.copies.plan(f.scope, root, coin(), PLACE, f.options);
  expect((await f.copies.put(f.scope, root, coin(), { path: PLACE, token, commit: true }, f.options)).git).toEqual({ branch: 'main', saved: true });
  heads.push(f.git('rev-parse', 'HEAD'));
  expect([f.last(), f.status()]).toEqual([[`Beispiel: Add ${PLACE}`, `A\tteil/${PLACE}`], '']);
  expect(await f.copies.undo(f.scope, root, PLACE, f.options)).toEqual({});
  heads.push(f.git('rev-parse', 'HEAD'));
  expect([f.last(), f.status(), f.names()]).toEqual([[`Beispiel: Remove ${PLACE}`, `D\tteil/${PLACE}`], '', []]);
  expect([f.heard.mock.calls, tops]).toEqual([[[root, heads[0], heads[1]], [root, heads[1], heads[2]]], [f.top, f.top]]);
});

it('says nothing about Git where there is none', async () => {
  const f = fixture({ repository: false });
  expect(await f.put(coin(), PLACE, { commit: true })).not.toHaveProperty('git');
  // Before the first commit there is nothing to compare with.
  f.git('init', '-q', '-b', 'main');
  expect(await f.put(second(), PLACE, { commit: true })).not.toHaveProperty('git');
  expect(f.read()).toBe('Münze 2');
  // A team saves its files in its own way.
  const team = fixture(), alone = { git: false }, { token } = await team.copies.plan(team.scope, team.project, coin(), PLACE, alone);
  expect(await team.copies.put(team.scope, team.project, coin(), { path: PLACE, token, commit: true }, alone)).not.toHaveProperty('git');
  expect(team.last()[0]).toBe('Beispiel: Anfang');
  team.git('add', '-A');
  team.git('commit', '-qm', 'Münze');
  expect(await team.copies.undo(team.scope, team.project, PLACE, alone)).toEqual({});
  expect([team.last()[0], team.status()]).toEqual(['Beispiel: Münze', ` D ${PLACE}`]);
});

it.runIf(process.platform === 'win32')('finds the file in Git when the disk has other capital letters', async () => {
  const f = fixture();
  f.write('Assets/alt.png', 'alt');
  f.git('add', '-A');
  f.git('commit', '-qm', 'Bilder');
  renameSync(f.at('Assets'), f.at('assets'));
  expect((await f.put(coin(), 'assets/neu.png', { commit: true })).git).toEqual({ branch: 'main', saved: true });
  expect((await f.put(coin(), 'assets/alt.png', { replace: true, commit: true })).git).toEqual({ branch: 'main', saved: true });
  expect([f.status(), f.git('ls-files')]).toEqual(['', 'Assets/alt.png\nAssets/neu.png\nREADME.md']);
  await f.undo('assets/alt.png');
  expect([f.status(), f.last()[1]]).toEqual(['', 'M\tAssets/alt.png']);
});

it('does not take the line ends of Git for a change', async () => {
  const f = fixture(), place = 'muenze.svg', icon = '<svg>\n<path/>\n</svg>\n', piece = coin(icon, { format: 'svg', ending: 'svg' });
  await f.put(piece, place);
  f.git('add', place);
  unlinkSync(f.at(place));
  f.git('-c', 'core.autocrlf=true', 'checkout', '-q', '--', place);
  expect(f.read(place)).toBe(icon.replaceAll('\n', '\r\n'));
  expect(f.list()).toMatchObject([{ state: 'same', undo: 'remove' }]);
  expect((await f.plan(piece, place)).step).toBe('same');
});

it.each([['the project folder', {}], ['a part of a repository', { part: 'teil' }], ['a folder without Git', { repository: false }]])('waits for an agent that works in %s', async (_, where) => {
  const f = fixture(where), { store, scope: { projectId } } = f, options = { git: false }, look = (piece: CopyPiece) => f.copies.plan(f.scope, f.project, piece, PLACE, options);
  const put = async (piece: CopyPiece) => f.copies.put(f.scope, f.project, piece, { path: PLACE, token: (await look(piece)).token }, options);
  await put(coin());
  const cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Regal aufbauen' }).id, session = store.createSession({ cardId, agentId: store.agents()[0]!.id, worktreePath: null }), before = f.tree();
  // Looking disturbs nobody.
  expect((await look(second())).step).toBe('update');
  await expect(put(second())).rejects.toThrow(COPY_AGENT);
  await expect(f.copies.undo(f.scope, f.project, PLACE, options)).rejects.toThrow(COPY_AGENT);
  expect(f.tree()).toEqual(before);
  store.finishSession(session.id, 'exited', 0);
  await put(second());
  expect(f.read()).toBe('Münze 2');
});
