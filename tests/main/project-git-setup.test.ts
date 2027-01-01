import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectGitSetup } from '../../src/main/project-git-setup';
import { holdTerminalUntilExit, releaseExitedTerminal } from '../../src/main/local-launch-observations';
import { holdSessionUntilExit, releaseExitedSession } from '../../src/main/local-session-occupancy';
import { localSnapshot, saveEmptyProject, SetupError } from '../../src/main/project-git-snapshot';
import { npmScriptApprovalHash, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { saveDevEnvironmentProfile } from '../../src/main/dev-environment';
import { projectCodexWorkflowAccess, setProjectCodexWorkflowAccess } from '../../src/main/project-agent-rights';
import { gitDefaults } from '../../src/main/git-defaults';
import { StudioStore } from '../../src/main/store';
import type { ProjectGitSetupResult } from '../../src/shared/project-git-setup';

let home: string, path: string, projectId: string, store: StudioStore, setup: ReturnType<typeof projectGitSetup>;
const choose = vi.fn<() => Promise<string | null>>();
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' }).trim();
const read = () => setup({ projectId, action: 'read' });
const preview = () => setup({ projectId, action: 'preview' });
const pick = (folder: string | null) => {
  choose.mockResolvedValueOnce(folder);
  return setup({ projectId, action: 'choose' });
};
function apply(plan: ProjectGitSetupResult) {
  if (!('preview' in plan) || !plan.preview) throw Error(JSON.stringify(plan));
  return setup({ projectId, action: 'apply', token: plan.preview.token });
}
function repository(name: string) {
  const folder = join(home, name);
  mkdirSync(folder);
  git(folder, 'init', '-q', '--template=', '-b', 'trunk');
  return folder;
}

beforeEach(() => {
  // Windows may spell TEMP with a short name. The folder picker returns full paths.
  home = mkdtempSync(join(realpathSync.native(tmpdir()), 'branchloom-git-setup-'));
  path = join(home, 'start');
  mkdirSync(path);
  store = new StudioStore(join(home, 'local.sqlite'));
  projectId = store.createProject({ name: 'Board', path }).id;
  setup = projectGitSetup(store, choose);
});
afterEach(() => {
  vi.unstubAllEnvs();
  store.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 3 });
});

describe('local project Git setup', () => {
  it.each(['terminal', 'agent', 'round'])('keeps the folder in place while the %s has not actually finished', async owner => {
    const plan = await preview();
    const other = join(home, 'elsewhere');
    mkdirSync(other);
    const { columns, agents } = store.snapshot(projectId);
    const card = store.createCard({ projectId, columnId: columns[0]!.id, title: 'Bread' });
    const run = store.createSession({ cardId: card.id, agentId: agents[0]!.id });
    store.finishSession(run.id, 'stopped', null);
    store.db.prepare("INSERT INTO command_terminals(id,project_id,shell,state,started_at) VALUES ('closing',?,'cmd','stopped','now')").run(projectId);
    if (owner === 'terminal') holdTerminalUntilExit('closing');
    if (owner === 'agent') holdSessionUntilExit(store.db, run.id);
    if (owner === 'round') store.db.prepare("INSERT INTO workflow_rounds(id,project_id,run_id,started_at,limits_json) VALUES ('open',?,'r','now','{}')").run(projectId);
    try {
      expect(await apply(plan)).toEqual({ problem: 'busy' });
      expect(await preview()).toEqual({ problem: 'busy' });
      expect(await setup({ projectId, action: 'choose' })).toEqual({ problem: 'busy' });
      expect(store.project(projectId).path).toBe(path);
      expect(existsSync(join(path, '.git'))).toBe(false);
      const another = store.createProject({ name: 'Another', path: other });
      expect(await setup({ projectId: another.id, action: 'preview' })).toMatchObject({ preview: { kind: 'create' } });
    } finally {
      if (owner === 'terminal') releaseExitedTerminal('closing');
      if (owner === 'agent') releaseExitedSession(store.db, run.id);
      if (owner === 'round') store.db.prepare("UPDATE workflow_rounds SET ended_at='later' WHERE id='open'").run();
    }
    expect(await preview()).toMatchObject({ preview: { kind: 'create' } });
    expect(await apply(plan)).toEqual({ problem: 'changed' });
  });

  it('discards a passive Git inspection when the project changes folders in the meantime', async () => {
    const other = join(home, 'another folder');
    mkdirSync(other);
    const checking = setup({ projectId, action: 'inspect' });
    store.db.prepare('UPDATE projects SET path=? WHERE id=?').run(other, projectId);
    expect(await checking).toEqual({ problem: 'changed' });
    expect(await setup({ projectId, action: 'inspect' })).toEqual({ path: other, root: null, status: 'plain' });
  });

  it('keeps existing work in a nested project and a broken checkout out of blank-folder setup', async () => {
    git(home, 'init', '-q', '--template=', '-b', 'trunk');
    const inspect = () => setup({ projectId, action: 'inspect' });
    expect(await inspect()).toEqual({ path, root: home, status: 'connected', missingCommit: true });
    git(home, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Start', '--allow-empty');
    expect(await inspect()).toEqual({ path, root: home, status: 'connected' });
    writeFileSync(join(path, '.git'), 'gitdir: broken\n');
    expect(await inspect()).toEqual({ path, root: null, status: 'unavailable' });
  });

  it('checking workflow readiness neither starts Git nor invalidates an explicit preview', async () => {
    const inspect = () => setup({ projectId, action: 'inspect' });
    const plan = await preview();
    expect(await inspect()).toMatchObject({ status: 'plain' });
    expect(existsSync(join(path, '.git'))).toBe(false);
    expect(await apply(plan)).toMatchObject({ status: 'connected' });
    expect(await inspect()).toMatchObject({ status: 'connected' });
    expect(await inspect()).not.toHaveProperty('missingCommit');
  });

  it('creates only the explicitly reviewed empty branch tip without changing files, the index or a remote', async () => {
    git(path, 'init', '-q', '--template=', '-b', 'my/start');
    git(path, 'remote', 'add', 'origin', 'https://example.invalid/unused');
    git(path, 'config', 'commit.gpgSign', 'true');
    const before = readFileSync(join(path, '.git', 'config'));
    const inspect = () => setup({ projectId, action: 'inspect' });
    const empty = () => setup({ projectId, action: 'previewEmpty' });
    expect(await inspect()).toMatchObject({ missingCommit: true, emptyBranch: 'my/start' });
    const cancelled = await empty();
    expect(cancelled).toMatchObject({ preview: { kind: 'create', emptyBranch: 'my/start', included: [], excluded: [] } });
    expect(git(path, 'for-each-ref')).toBe('');
    if (!('preview' in cancelled) || !cancelled.preview) throw Error('Expected a cancellable preview');
    await setup({ projectId, action: 'inspect', discardPreview: cancelled.preview.token });
    expect(await apply(cancelled)).toEqual({ problem: 'changed' });
    const plan = await empty();
    expect(await inspect()).toMatchObject({ missingCommit: true });
    expect(await apply(plan)).toMatchObject({ status: 'connected', root: path });
    expect(await inspect()).not.toHaveProperty('missingCommit');
    expect(git(path, 'symbolic-ref', 'HEAD')).toBe('refs/heads/my/start');
    expect(git(path, 'log', '--format=%s')).toBe('Initial local snapshot');
    expect(git(path, 'ls-tree', '-r', 'HEAD')).toBe('');
    expect(existsSync(join(path, '.git', 'index'))).toBe(false);
    expect(readFileSync(join(path, '.git', 'config'))).toEqual(before);
    expect(await apply(plan)).toEqual({ problem: 'changed' });
    expect(await empty()).toEqual({ problem: 'changed' });
    expect(store.snapshot(projectId).sessions).toEqual([]);
  });

  it.each(['file', 'index', 'branch', 'busy', 'other history', 'replacement'])('refuses a stale empty preview after %s', async reason => {
    git(path, 'init', '-q', '--template=', '-b', 'start');
    const plan = await setup({ projectId, action: 'previewEmpty' });
    const index = join(path, '.git', 'index'), note = join(path, 'draft.txt');
    if (reason === 'branch') git(path, 'symbolic-ref', 'HEAD', 'refs/heads/changed');
    if (reason === 'file' || reason === 'index') writeFileSync(note, 'only mine');
    if (reason === 'index') {
      git(path, 'add', '--', 'draft.txt');
      renameSync(note, join(home, 'elsewhere.txt'));
    }
    if (reason === 'busy') store.db.prepare("INSERT INTO command_terminals(id,project_id,shell,state,started_at) VALUES ('t',?,'shell','running','now')").run(projectId);
    if (reason === 'other history') {
      git(path, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'mine', '--allow-empty');
      git(path, 'symbolic-ref', 'HEAD', 'refs/heads/new');
    }
    if (reason === 'replacement') {
      renameSync(join(path, '.git'), join(home, 'previous'));
      git(path, 'init', '-q', '--template=', '-b', 'start');
    }
    const before = git(path, 'for-each-ref'), earlier = existsSync(index) ? readFileSync(index) : null;
    expect(await apply(plan)).toEqual({ problem: reason === 'busy' ? 'busy' : 'changed' });
    expect(git(path, 'for-each-ref')).toBe(before);
    expect(existsSync(index) ? readFileSync(index) : null).toEqual(earlier);
    if (reason === 'file') expect(readFileSync(note, 'utf8')).toBe('only mine');
    if (reason === 'file' || reason === 'index' || reason === 'other history') {
      expect(await setup({ projectId, action: 'inspect' })).not.toHaveProperty('emptyBranch');
      expect(await setup({ projectId, action: 'previewEmpty' })).toEqual({ problem: 'changed' });
    }
  });

  it('does not mistake trailing Unicode space for the end of the reviewed branch name', async () => {
    git(path, 'init', '-q', '--template=', '-b', 'start\u00a0');
    const head = join(path, '.git', 'HEAD'), before = readFileSync(head, 'utf8');
    expect(before).toContain('refs/heads/start\u00a0');
    expect(await setup({ projectId, action: 'inspect' })).not.toHaveProperty('emptyBranch');
    expect(await setup({ projectId, action: 'previewEmpty' })).toEqual({ problem: 'changed' });
    expect(readFileSync(head, 'utf8')).toBe(before);
    expect(git(path, 'for-each-ref')).toBe('');
  });

  it('never falls back to writing objects in a parent if the project repository disappears', async () => {
    git(home, 'init', '-q', '--template=', '-b', 'parent');
    git(path, 'init', '-q', '--template=', '-b', 'start');
    const before = git(home, 'count-objects', '-v'), kept = join(home, 'kept');
    await expect(saveEmptyProject(path, 'start', () => renameSync(join(path, '.git'), kept)))
      .rejects.toMatchObject({ problem: 'changed' });
    expect(git(home, 'count-objects', '-v')).toBe(before);
    expect(git(home, 'for-each-ref')).toBe('');
    expect(existsSync(join(kept, 'HEAD'))).toBe(true);
    expect(readdirSync(path)).toEqual([]);
  });

  it.each(['branch', 'file', 'index', 'busy'])('aborts a late %s change without leaving a branch or lock', async change => {
    git(path, 'init', '-q', '--template=', '-b', 'start');
    const meta = join(path, '.git'), note = join(path, 'local.txt');
    let checks = 0, index: Buffer | undefined;
    await expect(saveEmptyProject(path, 'start', () => {
      // Switch just before the transaction, or introduce other changes while Git holds the locks.
      if (++checks !== (change === 'branch' ? 2 : 3)) return;
      if (change === 'busy') throw new SetupError('busy');
      if (change === 'branch') { git(path, 'symbolic-ref', 'HEAD', 'refs/heads/elsewhere'); return; }
      writeFileSync(note, 'only mine');
      if (change === 'index') {
        git(path, 'add', '--', 'local.txt');
        index = readFileSync(join(meta, 'index'));
        renameSync(note, join(home, 'local.txt'));
      }
    })).rejects.toMatchObject({ problem: change === 'busy' ? 'busy' : 'changed' });
    expect(checks).toBe(change === 'branch' ? 2 : 3);
    expect(git(path, 'symbolic-ref', 'HEAD')).toBe('refs/heads/' + (change === 'branch' ? 'elsewhere' : 'start'));
    expect(git(path, 'for-each-ref')).toBe('');
    expect(readdirSync(join(meta, 'refs', 'heads'))).toEqual([]);
    expect(existsSync(join(meta, 'HEAD.lock'))).toBe(false);
    if (change === 'file') expect(readFileSync(note, 'utf8')).toBe('only mine');
    if (change === 'index') expect(readFileSync(join(meta, 'index'))).toEqual(index);
    if (change === 'busy') {
      const plan = await setup({ projectId, action: 'previewEmpty' });
      expect(await apply(plan)).toMatchObject({ status: 'connected', root: path });
    }
  });

  it('isolates the chosen initial commit from inherited Git paths and personal identity', async () => {
    git(path, 'init', '-q', '--template=', '-b', 'start');
    const other = repository('elsewhere'), meta = join(other, '.git');
    const before = git(other, 'count-objects', '-v');
    vi.stubEnv('GIT_DIR', meta);
    vi.stubEnv('GIT_WORK_TREE', other);
    vi.stubEnv('GIT_COMMON_DIR', meta);
    vi.stubEnv('GIT_OBJECT_DIRECTORY', join(meta, 'objects'));
    vi.stubEnv('GIT_INDEX_FILE', join(meta, 'index'));
    vi.stubEnv('GIT_AUTHOR_EMAIL', 'other@example.invalid');
    vi.stubEnv('GIT_COMMITTER_EMAIL', 'other@example.invalid');
    try { await saveEmptyProject(path, 'start', () => {}); }
    finally { vi.unstubAllEnvs(); }
    expect(git(path, 'log', '-1', '--format=%ae %ce')).toBe('local@branchloom.invalid local@branchloom.invalid');
    expect(git(other, 'count-objects', '-v')).toBe(before);
    expect(git(other, 'for-each-ref')).toBe('');
    expect(existsSync(join(meta, 'index'))).toBe(false);
  });

  it('does not offer an empty commit from a project in a subfolder of an unborn parent', async () => {
    git(home, 'init', '-q', '--template=', '-b', 'top');
    expect(await setup({ projectId, action: 'inspect' })).toMatchObject({ missingCommit: true });
    expect(await setup({ projectId, action: 'inspect' })).not.toHaveProperty('emptyBranch');
    expect(await setup({ projectId, action: 'previewEmpty' })).toEqual({ problem: 'changed' });
    expect(git(home, 'for-each-ref')).toBe('');
  });

  it('reports an unborn checkout separately, leaving existing Git metadata untouched', async () => {
    git(path, 'init', '-q', '--template=', '-b', 'trunk');
    const before = git(path, 'symbolic-ref', 'HEAD');
    expect(await setup({ projectId, action: 'inspect' })).toMatchObject({ status: 'connected', missingCommit: true });
    expect(git(path, 'symbolic-ref', 'HEAD')).toBe(before);
    expect(await preview()).toMatchObject({ problem: 'changed' });
    expect((await read())).not.toHaveProperty('missingCommit');
  });

  it.runIf(process.platform === 'win32')('accepts a project even when its temporary Git metadata needs long paths', async () => {
    const deep = join(path, 'p'.repeat(Math.max(1, 225 - path.length)));
    mkdirSync(deep);
    writeFileSync(join(deep, 'notes.txt'), 'one');
    const { digest } = await localSnapshot(deep);
    await localSnapshot(deep, { digest, check() {} });
    expect(git(deep, '-c', 'core.longpaths=true', 'show', 'HEAD:notes.txt')).toBe('one');
    expect(readdirSync(deep).sort()).toEqual(['.git', 'notes.txt']);
  });

  it('refuses to create a repository in a redirected project folder after preview', async () => {
    const plan = await preview();
    const moved = join(home, 'moved');
    renameSync(path, moved);
    symlinkSync(moved, path, process.platform === 'win32' ? 'junction' : 'dir');
    expect(await apply(plan)).toEqual({ problem: 'changed' });
    expect(await read()).toMatchObject({ status: 'unavailable' });
    expect(readdirSync(moved)).toEqual([]);
  });

  it('previews without writing, cancels and creates one empty main commit with no remote', async () => {
    expect(await read()).toMatchObject({ status: 'plain', path });
    const first = await preview();
    expect(first).toMatchObject({ preview: { kind: 'create', included: [], excluded: [] } });
    expect(readdirSync(path)).toEqual([]);
    await read();
    expect(await apply(first)).toEqual({ problem: 'changed' });
    expect(readdirSync(path)).toEqual([]);
    const plan = await preview();
    expect(await apply(plan)).toMatchObject({ status: 'connected', root: path });
    expect(git(path, 'rev-list', '--count', 'HEAD')).toBe('1');
    expect(git(path, 'ls-files')).toBe('');
    expect(git(path, 'remote')).toBe('');
    expect(gitDefaults(store, projectId).checkedOut).toBe('main');
    expect(await apply(plan)).toEqual({ problem: 'changed' });
    expect(await preview()).toEqual({ problem: 'changed' });
  });

  it('imports only reviewed bytes, preserves user files and respects project ignore rules', async () => {
    mkdirSync(join(path, 'src'));
    mkdirSync(join(path, 'node_modules'));
    const contents = 'erste Zeile\r\nzweite Zeile';
    writeFileSync(join(path, 'src', 'Grüße 1.txt'), contents);
    writeFileSync(join(path, '.gitignore'), 'src/local.*\n');
    writeFileSync(join(path, 'src', 'local.txt'), 'private');
    writeFileSync(join(path, '.env.local'), 'private');
    writeFileSync(join(path, 'key.txt'), ['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' '));
    writeFileSync(join(path, 'asset.bin'), Buffer.from([1, 0, 2]));
    const plan = await preview();
    expect(plan).toMatchObject({ preview: { included: ['.gitignore', 'src/Grüße 1.txt'],
      excluded: expect.arrayContaining(['src/local.txt', '.env.local', 'node_modules/', 'asset.bin', 'key.txt']) } });
    expect(existsSync(join(path, '.git'))).toBe(false);
    expect(await apply(plan)).toMatchObject({ status: 'connected' });
    expect(git(path, 'show', 'HEAD:src/Grüße 1.txt')).toBe(contents);
    expect(git(path, 'status', '--porcelain')).toBe('');
    expect(git(path, '-c', 'core.quotePath=false', 'ls-files')).toBe('.gitignore\nsrc/Grüße 1.txt');
    expect(readFileSync(join(path, '.gitignore'), 'utf8')).toBe('src/local.*\n');
    expect(readFileSync(join(path, '.env.local'), 'utf8')).toBe('private');
  });

  it('leaves Studio locks out of the previewed commit without touching them or other lock files', async () => {
    const included = ['Game.rbxlx', 'package-lock.json', 'yarn.lock'];
    const excluded = ['Game.RBXLX.Lock', 'Other.rbxl.lock'];
    for (const name of [...included, ...excluded]) writeFileSync(join(path, name), name);
    const plan = await preview();
    expect(plan).toMatchObject({ preview: { included, excluded } });
    expect(await apply(plan)).toMatchObject({ status: 'connected' });
    expect(git(path, 'ls-files')).toBe(included.join('\n'));
    for (const name of excluded) expect(readFileSync(join(path, name), 'utf8')).toBe(name);
    expect(git(path, 'status', '--porcelain')).toBe('');
  });

  it('ignores newly created Studio locks locally even when none existed at setup', async () => {
    expect(await apply(await preview())).toMatchObject({ status: 'connected' });
    expect(existsSync(join(path, '.gitignore'))).toBe(false);
    mkdirSync(join(path, 'levels'));
    mkdirSync(join(path, 'folder.rbxl.lock'));
    for (const name of ['Game.RbXl.LoCk', 'levels/Map.RBXLX.LOCK', 'folder.rbxl.lock/keep.txt', 'yarn.lock'])
      writeFileSync(join(path, name), name);
    expect(git(path, '-c', 'core.ignoreCase=false', 'status', '--porcelain', '--untracked-files=all'))
      .toBe('?? folder.rbxl.lock/keep.txt\n?? yarn.lock');
  });

  it('rejects equal-size edits, new repositories and unreadable folders without partial setup', async () => {
    writeFileSync(join(path, 'a'), 'one');
    const before = await preview();
    writeFileSync(join(path, 'a'), 'two');
    expect(await apply(before)).toEqual({ problem: 'changed' });
    expect(readdirSync(path)).toEqual(['a']);
    const second = await preview();
    writeFileSync(join(path, '.git'), 'broken checkout');
    expect(await apply(second)).toEqual({ problem: 'changed' });
    expect(readFileSync(join(path, '.git'), 'utf8')).toBe('broken checkout');
    expect(await read()).toMatchObject({ status: 'unavailable' });
    renameSync(path, path + '-gone');
    expect(await read()).toMatchObject({ status: 'unavailable' });
  });

  it('recognises subfolders and connects only the chosen folder to the same board, with a way back', async () => {
    const repo = repository('existing'), child = join(repo, 'src');
    mkdirSync(child);
    writeFileSync(join(child, 'untracked.txt'), 'unchanged');
    const before = git(repo, 'status', '--porcelain');
    expect(await pick(null)).toMatchObject({ status: 'plain' });
    expect(await pick(path)).toEqual({ problem: 'notRepo' });
    const choice = await pick(child);
    expect(choice).toMatchObject({ path, preview: { kind: 'connect', path: child, root: repo } });
    expect(store.project(projectId).path).toBe(path);
    expect(await apply(choice)).toMatchObject({ status: 'connected', path: child, root: repo, previous: path });
    expect(store.projects()).toMatchObject([{ id: projectId, path: child, name: 'Board' }]);
    expect(git(repo, 'status', '--porcelain')).toBe(before);
    expect(gitDefaults(store, projectId).checkedOut).toBe('trunk');
    expect(existsSync(join(child, '.git'))).toBe(false);
    const restore = await projectGitSetup(store, choose)({ projectId, action: 'read' });
    expect(restore).toMatchObject({ previous: path });
    expect(await apply(await setup({ projectId, action: 'restore' }))).toMatchObject({ status: 'plain', path });
  });

  it('never guesses between nested projects, reuses occupied paths or accepts a replaced selection', async () => {
    const one = repository(join('start', 'one')), two = repository(join('start', 'two'));
    expect(await preview()).toEqual({ problem: 'nested' });
    expect(existsSync(join(path, '.git'))).toBe(false);
    store.createProject({ name: 'First', path: one });
    expect(await pick(one)).toEqual({ problem: 'inUse' });
    const plan = await pick(two);
    renameSync(two, two + '-old');
    repository(join('start', 'two'));
    expect(await apply(plan)).toEqual({ problem: 'changed' });
    expect(store.project(projectId).path).toBe(path);
  });

  it('never carries full access or automatic starts over to another folder, including during restore', async () => {
    const repo = repository('other'), plan = await pick(repo);
    setProjectCodexWorkflowAccess(store, { projectId, mode: 'full', acknowledgeFullAccess: true });
    expect(await apply(plan)).toEqual({ problem: 'fullAccess' });
    expect(await pick(repo)).toEqual({ problem: 'fullAccess' });
    expect(projectCodexWorkflowAccess(store, projectId).mode).toBe('full');
    expect(store.project(projectId).path).toBe(path);
    setProjectCodexWorkflowAccess(store, { projectId, mode: 'workspace' });
    const later = await pick(repo);
    const automatic = store.db.prepare('UPDATE columns SET auto_start=? WHERE project_id=?');
    automatic.run(1, projectId);
    expect(await apply(later)).toEqual({ problem: 'autoStart' });
    automatic.run(0, projectId);
    store.setQueueAutoResumeAfterRestart({ projectId, enabled: true });
    expect(await pick(repo)).toEqual({ problem: 'autoQueue' });
    store.setQueueAutoResumeAfterRestart({ projectId, enabled: false });
    store.db.prepare('UPDATE project_queues SET auto_integrate_unreviewed=1 WHERE project_id=?').run(projectId);
    expect(await pick(repo)).toEqual({ problem: 'autoIntegrate' });
    store.db.prepare('UPDATE project_queues SET auto_integrate_unreviewed=0 WHERE project_id=?').run(projectId);
    expect(await apply(await pick(repo))).toMatchObject({ status: 'connected', path: repo });
    const back = await setup({ projectId, action: 'restore' });
    store.setQueueAutoResumeIdle({ projectId, enabled: true });
    expect(await apply(back)).toEqual({ problem: 'autoQueue' });
    expect(store.project(projectId).path).toBe(repo);
  });

  it('blocks card tests and page previews even when the new folder uses the exact same command', async () => {
    const repo = repository('other');
    for (const dir of [path, repo]) {
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { verify: 'node verify.js' } }));
      writeFileSync(join(dir, 'verify.js'), dir === repo ? '// other code' : '// approved code');
    }
    setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
    const tests = npmScriptApprovalHash(path, 'verify');
    expect(npmScriptApprovalHash(repo, 'verify')).toBe(tests);
    const pages = saveDevEnvironmentProfile(store, { projectId, executable: 'node',
      args: ['server.js', '--host', '127.0.0.1', '--port', '{port}'], healthPath: '/', healthMarker: 'Ready' }).fingerprint;
    const save = (tests: string | null, pages: string | null) => store.db.prepare('INSERT OR REPLACE INTO project_design_checks (project_id, revision, settings_json) VALUES (?, 1, ?)')
      .run(projectId, JSON.stringify({ tests, pages }));
    save(null, null);
    const first = await pick(repo);
    save(tests, null);
    expect(await apply(first)).toEqual({ problem: 'cardTests' });
    expect(await pick(repo)).toEqual({ problem: 'cardTests' });
    save('off', null);
    const second = await pick(repo);
    save('off', pages);
    expect(await apply(second)).toEqual({ problem: 'cardPreview' });
    expect(await pick(repo)).toEqual({ problem: 'cardPreview' });
    expect(store.project(projectId).path).toBe(path);
    save('off', null);
    expect(await apply(await pick(repo))).toMatchObject({ status: 'connected', path: repo });
  });

  it('checks queue tests, saved hashes, browser checks and preapproved steps at selection and commit', async () => {
    const repo = repository('other');
    writeFileSync(join(path, 'package.json'), JSON.stringify({ scripts: { verify: 'node verify.js' } }));
    setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
    saveDevEnvironmentProfile(store, { projectId, executable: 'node',
      args: ['server.js', '--host', '127.0.0.1', '--port', '{port}'], healthPath: '/', healthMarker: 'Ready' });
    const enable = { projectId, enabled: true, confirm: true }, disable = { ...enable, enabled: false };
    const testPlan = await pick(repo);
    store.setQueueAutoTest(enable);
    expect(await apply(testPlan)).toEqual({ problem: 'queueTests' });
    store.db.prepare('UPDATE project_queues SET auto_test=0 WHERE project_id=?').run(projectId);
    expect(await pick(repo)).toEqual({ problem: 'queueTests' });
    store.setQueueAutoTest(disable);
    const qaPlan = await pick(repo);
    store.setQueueAutoTest(enable);
    store.setQueueAutoQa(enable);
    expect(await apply(qaPlan)).toEqual({ problem: 'queuePreview' });
    expect(await pick(repo)).toEqual({ problem: 'queuePreview' });
    store.setQueueAutoQa(disable);
    store.setQueueAutoTest(disable);
    const stepsPlan = await pick(repo);
    store.setQueueAutoApproveRouteSteps(enable);
    expect(await apply(stepsPlan)).toEqual({ problem: 'queueSteps' });
    expect(await pick(repo)).toEqual({ problem: 'queueSteps' });
    expect(store.project(projectId).path).toBe(path);
    store.setQueueAutoApproveRouteSteps(disable);
    expect(await apply(await pick(repo))).toMatchObject({ status: 'connected', path: repo });
  });

  it.each(['scratch', 'metadata'])('never publishes or cleans a substituted %s directory', async which => {
    const { digest } = await localSnapshot(path);
    let foreign = '';
    await expect(localSnapshot(path, { digest, check() {
      const scratch = join(path, readdirSync(path).find(name => name.startsWith('.bl-git-'))!);
      const metadata = join(scratch, '.git');
      renameSync(which === 'scratch' ? scratch : metadata, join(home, 'original'));
      mkdirSync(metadata, { recursive: true });
      foreign = join(metadata, 'foreign.txt');
      writeFileSync(foreign, 'untouched');
    } })).rejects.toMatchObject({ problem: 'changed' });
    expect(existsSync(join(path, '.git'))).toBe(false);
    expect(readFileSync(foreign, 'utf8')).toBe('untouched');
  });

  it('blocks a stale preview during ongoing work and distinguishes a missing Git installation', async () => {
    const plan = await preview();
    store.db.prepare("INSERT INTO command_terminals(id,project_id,shell,state,started_at) VALUES ('t',?,'shell','running','now')").run(projectId);
    expect(await apply(plan)).toEqual({ problem: 'busy' });
    expect(readdirSync(path)).toEqual([]);
    vi.stubEnv('PATH', '');
    expect(await read()).toMatchObject({ status: 'noGit' });
  });
});
