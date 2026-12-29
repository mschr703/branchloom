import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareCardFolder } from '../../src/main/card-folder-preparation';
import { approveCardScript, cardScripts, endCardScript, endCardScripts, removeCardScript, reviewCardScript, runningCardScript, runStopScript } from '../../src/main/card-scripts';
import { gitDefaults, saveGitDefaults } from '../../src/main/git-defaults';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { StudioStore } from '../../src/main/store';
import { cardFolders, FolderCleanupSchedule, removeCardFolder } from '../../src/main/worktree-removal';
import type { ScriptKind } from '../../src/shared/card-scripts';
import { outlivingScript, withinSeconds } from './outliving-process';

const roots: string[] = [], stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
    catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    }
  }
});

function git(cwd: string, ...args: string[]) {
  const result = spawnSync('git', ['-c', 'user.name=Studio Test', '-c', 'user.email=studio-test@example.invalid', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}
const put = (root: string, path: string, text = 'synthetic\n') => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
const commit = (cwd: string, path: string, text: string) => { put(cwd, path, text); git(cwd, 'add', '--', path); git(cwd, 'commit', '-qm', `Change ${path}`); };
/** Appends one word to a log outside the repository, so that every start leaves a trace. */
const script = (log: string, word: string) => `require('node:fs').appendFileSync(${JSON.stringify(log)}, ${JSON.stringify(`${word} `)} + process.cwd() + '\\n');\n`;

function fixture() {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'branchloom-scripts-'));
  roots.push(root);
  mkdirSync(join(root, 'app-data'));
  const path = join(root, 'shop'), log = join(root, 'log.txt');
  mkdirSync(path);
  git(path, 'init', '-q', '-b', 'main');
  put(path, 'tools/setup.cjs', script(log, 'setup')); put(path, 'tools/stop.cjs', script(log, 'stop')); put(path, 'app.txt', 'main\n');
  put(path, 'package.json', JSON.stringify({ name: 'shop', version: '1.0.0', scripts: { prepare: 'synthetic' } })); put(path, '.gitignore', '*.log\n');
  git(path, 'add', '-A'); git(path, 'commit', '-qm', 'Initial');
  const file = join(root, 'app-data', 'studio.sqlite'), store = new StudioStore(file);
  stores.push(store);
  const project = store.createProject({ name: 'Synthetic', path });
  const card = (title = 'Task') => store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title }).id;
  const input = (kind: ScriptKind, text: string, cardId?: string) => ({ projectId: project.id, repositoryId: gitDefaults(store, project.id).repositoryId, kind, text, ...(cardId ? { cardId } : {}) });
  const approve = (kind: ScriptKind, text: string, cardId?: string) => { const target = input(kind, text, cardId); return approveCardScript(store, { ...target, token: reviewCardScript(store, target).token, confirmed: true }); };
  const lines = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
  return { root, path, log, file, store, project, card, input, approve, lines };
}
const setup = 'node tools/setup.cjs', stop = 'node tools/stop.cjs';

describe('approving a script of one\'s own', () => {
  it('shows every command and every named file of the repository before anything is saved', () => {
    const { store, project, input, path } = fixture();
    commit(path, 'web/run.sh', 'echo run\n');
    const review = reviewCardScript(store, input('prepare', '\n  npm ci  \nnode ./tools/setup.cjs --all && sh "web/run.sh"\nnode missing.js\n'));
    expect(review.steps).toEqual(['npm ci', 'node ./tools/setup.cjs --all && sh "web/run.sh"', 'node missing.js']);
    expect(review.files.map(({ path: name, part }) => [name, part])).toEqual([['package.json', 'scripts'], ['tools/setup.cjs', 'file'], ['web/run.sh', 'file']]);
    expect(review.files[0]!.content).toContain('"prepare": "synthetic"');
    expect(review.files[2]!.content).toBe('echo run\n');
    expect(cardScripts(store, project.id)).toMatchObject({ prepare: null, stop: null, waiting: [] });
  });

  it('saves only what was reviewed, for this repository and after a confirmation', () => {
    const { root, store, project, file, input, approve } = fixture(), target = input('prepare', setup), { token } = reviewCardScript(store, target);
    expect(() => approveCardScript(store, { ...target, token, confirmed: false as true })).toThrow();
    expect(() => approveCardScript(store, { ...target, text: `${setup} --more`, token, confirmed: true })).toThrow('geändert');
    expect(() => approveCardScript(store, { ...target, kind: 'stop', token, confirmed: true })).toThrow('geändert');
    expect(() => approveCardScript(store, { ...target, repositoryId: 'other', token, confirmed: true })).toThrow('anderes Repository');
    expect(cardScripts(store, project.id).prepare).toBeNull();
    expect(approve('prepare', setup).prepare).toMatchObject({ text: setup });
    store.close();
    const again = new StudioStore(file); stores.push(again);
    expect(cardScripts(again, project.id).prepare).toMatchObject({ text: setup, approvedAt: expect.any(String) });
    const other = join(root, 'other'); mkdirSync(other); git(other, 'init', '-q'); commit(other, 'tools/setup.cjs', 'other\n');
    const second = again.createProject({ name: 'Other', path: other });
    expect(cardScripts(again, second.id).prepare).toBeNull();
    expect(removeCardScript(again, { projectId: project.id, repositoryId: target.repositoryId, kind: 'prepare' }).prepare).toBeNull();
  });

  it.each(['', '  \n ', 'a\0b', 'x'.repeat(5000), Array.from({ length: 21 }, () => 'node a.js').join('\n')])('refuses a text that is empty, unreadable or too long (%#)', text => {
    const { store, input } = fixture();
    expect(() => reviewCardScript(store, input('prepare', text))).toThrow();
  });
});

describe('preparing a new card folder', () => {
  it('passes no unrelated login, agent bridge or process override to approved scripts', async () => {
    const { path, log, store, card, approve, lines } = fixture(), one = card();
    const keys = ['SYNTHETIC_SERVICE_PASSWORD', 'OPENAI_API_KEY', 'BRANCHLOOM_TEAM_TOKEN', 'GIT_SSH_COMMAND'];
    commit(path, 'tools/env.cjs', `if (${JSON.stringify(keys)}.some(k => process.env[k])) process.exit(8);\n${script(log, 'clean')}`);
    approve('prepare', 'node tools/env.cjs');
    try {
      for (const key of keys) vi.stubEnv(key, 'synthetic');
      await prepareCardFolder(store, one);
      expect(lines()[0]).toMatch(/^clean /);
    } finally { vi.unstubAllEnvs(); }
  });

  it('rechecks the approved files between two commands in the same preparation', async () => {
    const { path, store, card, approve, lines } = fixture(), one = card();
    commit(path, 'tools/first.cjs', "require('node:fs').appendFileSync('tools/setup.cjs', '// updated');\n");
    approve('prepare', 'node tools/first.cjs\n' + setup);
    await expect(prepareCardFolder(store, one)).rejects.toThrow('tools/setup.cjs');
    expect(lines()).toEqual([]);
  });

  it('does not execute an approved stop command in a checkout with the wrong branch', async () => {
    const { store, card, approve, lines } = fixture(), one = card();
    approve('stop', stop);
    const tree = ensureCardWorktree(store, one);
    git(tree.path, 'switch', '-qc', 'unrelated');
    await expect(runStopScript(store, one)).rejects.toThrow(/Branch|Worktree/i);
    expect(lines()).toEqual([]);
  });

  it('runs once in a new folder before the first run and never in one that was already in use', async () => {
    const { store, card, approve, lines } = fixture(), old = card('Old');
    ensureCardWorktree(store, old);
    approve('prepare', setup);
    await prepareCardFolder(store, old);
    expect(lines()).toEqual([]);
    const one = card();
    await prepareCardFolder(store, one);
    const { path } = ensureCardWorktree(store, one);
    expect(lines()).toEqual([`setup ${path}`]);
    await prepareCardFolder(store, one);
    expect(lines()).toHaveLength(1);
  });

  it('does nothing without an approval and nothing for a folder that another way of starting creates', async () => {
    const { store, card, approve, lines } = fixture(), one = card(), two = card('Two');
    await prepareCardFolder(store, one);
    expect(store.cardWorktree(one)).toBeNull();
    approve('prepare', setup);
    // A queue, a workflow or a team member's start only ever gets here.
    ensureCardWorktree(store, two);
    await prepareCardFolder(store, two);
    expect(lines()).toEqual([]);
  });

  it('stops at the first command that fails, says why and starts over next time', async () => {
    const { path, log, store, card, approve, lines } = fixture(), one = card();
    commit(path, 'tools/fail.cjs', `if (!require('node:fs').existsSync(${JSON.stringify(join(log, '..', 'ready'))})) { console.error('No synthetic database'); process.exit(3); }\n`);
    approve('prepare', `${setup}\nnode tools/fail.cjs\n${stop}`);
    await expect(prepareCardFolder(store, one)).rejects.toThrow(/node tools\/fail\.cjs[^]*No synthetic database/);
    expect(lines().map(line => line.split(' ')[0])).toEqual(['setup']);
    writeFileSync(join(log, '..', 'ready'), '');
    await prepareCardFolder(store, one);
    expect(lines().map(line => line.split(' ')[0])).toEqual(['setup', 'setup', 'stop']);
  });

  it('leaves a folder alone in which the queue already worked after a failed preparation', async () => {
    const { path, log, store, project, card, approve, lines } = fixture(), one = card(), agent = store.saveAgent({ name: 'Synthetic', kind: 'custom', command: 'synthetic', args: [], enabled: true });
    commit(path, 'tools/fail.cjs', `${script(log, 'fail')}process.exit(3);\n`);
    const run = (startedAt: string) => {
      const { id } = store.createSession({ projectId: project.id, cardId: one, agentId: agent.id, worktreePath: join(store.worktreeBase, project.id, one) });
      store.db.prepare("UPDATE sessions SET state='exited', exit_code=0, started_at=?, ended_at=? WHERE id=?").run(startedAt, startedAt, id);
      store.db.prepare(`INSERT INTO session_finalizations(session_id, process_exited_at, process_exit_code, git_capture_state, git_capture_finished_at) VALUES (?,?,0,'captured',?)
        ON CONFLICT(session_id) DO UPDATE SET process_exited_at=excluded.process_exited_at, process_exit_code=0, git_capture_state='captured', git_capture_finished_at=excluded.git_capture_finished_at`).run(id, startedAt, startedAt);
    };
    approve('prepare', 'node tools/fail.cjs');
    // From an earlier folder of the same card, long gone by now.
    run('2026-01-01T10:00:00.000Z');
    await expect(prepareCardFolder(store, one)).rejects.toThrow('Code 3');
    await expect(prepareCardFolder(store, one)).rejects.toThrow('Code 3');
    expect(lines()).toHaveLength(2);
    run(new Date().toISOString());
    await prepareCardFolder(store, one);
    expect(lines()).toHaveLength(2);
  });

  it('starts nothing once a named file differs, until the person approves that version', async () => {
    const { path, log, store, project, card, approve, lines } = fixture(), one = card();
    approve('prepare', setup);
    commit(path, 'tools/setup.cjs', script(log, 'changed'));
    await expect(prepareCardFolder(store, one)).rejects.toThrow('tools/setup.cjs');
    expect(lines()).toEqual([]);
    expect(cardScripts(store, project.id).waiting).toEqual([{ cardId: one, title: 'Task', kind: 'prepare', files: ['tools/setup.cjs'] }]);
    approve('prepare', setup, one);
    expect(cardScripts(store, project.id).waiting).toEqual([]);
    await prepareCardFolder(store, one);
    expect(lines().map(line => line.split(' ')[0])).toEqual(['changed']);
  });

  it('notices changed npm scripts, but not another version number', async () => {
    const { path, store, card, approve } = fixture(), one = card(), two = card('Two');
    approve('prepare', 'npm --version');
    commit(path, 'package.json', JSON.stringify({ name: 'shop', version: '2.0.0', scripts: { prepare: 'synthetic' } }));
    await prepareCardFolder(store, one);
    commit(path, 'package.json', JSON.stringify({ name: 'shop', version: '2.0.0', scripts: { prepare: 'something else' } }));
    await expect(prepareCardFolder(store, two)).rejects.toThrow('package.json');
  });

  it('prepares a folder again that was removed and comes back', async () => {
    const { store, project, card, approve, lines } = fixture(), one = card();
    approve('prepare', setup);
    await prepareCardFolder(store, one);
    const [folder] = (await cardFolders(store, project.id)).folders;
    expect(await removeCardFolder(store, { projectId: project.id, cardId: one, token: folder!.token!, confirmed: true })).toBe('removed');
    await prepareCardFolder(store, one);
    expect(lines()).toHaveLength(2);
  });

  it('runs only once at a time, keeps the folder meanwhile and ends with the app', async () => {
    const { path, log, store, project, card, approve, lines } = fixture(), one = card();
    commit(path, 'tools/wait.cjs', `${script(log, 'wait')}require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(`setTimeout(() => { ${script(log, 'late').trim()} }, 2500)`)}], { stdio: 'inherit' }); setInterval(() => {}, 1000);\n`);
    approve('prepare', 'node tools/wait.cjs');
    const first = prepareCardFolder(store, one), ended = expect(first).rejects.toThrow('beendet');
    await expect.poll(() => lines().length, { timeout: 15_000 }).toBe(1);
    await expect(prepareCardFolder(store, one)).rejects.toThrow('läuft');
    expect((await cardFolders(store, project.id)).folders[0]!.keep).toBe('busy');
    expect(runningCardScript(one)).toEqual({ kind: 'prepare', step: 'node tools/wait.cjs' });
    endCardScript('another card');
    expect(runningCardScript(one)).not.toBeNull();
    endCardScripts();
    await ended;
    expect(runningCardScript(one)).toBeNull();
    const second = expect(prepareCardFolder(store, one)).rejects.toThrow('von dir beendet');
    await expect.poll(() => lines().length, { timeout: 15_000 }).toBe(2);
    endCardScript(one);
    await second;
    await new Promise(resolve => setTimeout(resolve, 3000));
    expect(lines().map(line => line.split(' ')[0])).toEqual(['wait', 'wait']);
  });

  it('does not wait for something that outlives the command and still holds its output', async () => {
    const { root, path, store, card, approve } = fixture(), one = card(), alive = join(root, 'alive'), over = join(root, 'over');
    commit(path, 'tools/leaves.cjs', outlivingScript(alive, over));
    approve('prepare', 'node tools/leaves.cjs');
    const run = prepareCardFolder(store, one).then(() => 'done', error => String(error));
    await expect.poll(() => existsSync(alive), { timeout: 15_000 }).toBe(true);
    endCardScript(one);
    try { expect(await withinSeconds(run)).toContain('von dir beendet'); } finally { writeFileSync(over, ''); await run; }
  });
});

describe('stopping before a card folder is removed', () => {
  async function ready(text = stop) {
    const all = fixture(), one = all.card(), tree = ensureCardWorktree(all.store, one);
    all.approve('stop', text);
    const target = async (change = {}) => ({ projectId: all.project.id, cardId: one, token: (await cardFolders(all.store, all.project.id)).folders[0]!.token!, confirmed: true as const, ...change });
    return { ...all, one, tree, target };
  }

  it('runs in the folder and removes it afterwards', async () => {
    const { store, tree, target, lines } = await ready();
    expect(await removeCardFolder(store, await target())).toBe('removed');
    expect(lines()).toEqual([`stop ${tree.path}`]);
    expect(existsSync(tree.path)).toBe(false);
  });

  it('keeps the folder if the script fails, unless the person leaves it out', async () => {
    const { store, tree, target } = await ready('node missing.cjs');
    await expect(removeCardFolder(store, await target())).rejects.toThrow('node missing.cjs');
    expect(existsSync(tree.path)).toBe(true);
    expect(await removeCardFolder(store, await target({ withoutScript: true }))).toBe('removed');
  });

  it('does not run a version that an agent changed in this folder', async () => {
    const { store, path, tree, target, lines, log } = await ready();
    commit(tree.path, 'tools/stop.cjs', script(log, 'changed')); git(path, 'merge', '-q', '--ff-only', tree.branch);
    await expect(removeCardFolder(store, await target())).rejects.toThrow('tools/stop.cjs');
    expect(lines()).toEqual([]);
    expect(existsSync(tree.path)).toBe(true);
  });

  it('is never started by the automatic cleanup, which leaves the folder alone', async () => {
    const { root, path, store, project, one, tree, lines } = await ready(), old = '2026-01-01T10:00:00.000Z', now = new Date('2026-01-03T10:00:00.000Z');
    git(root, 'init', '-q', '--bare', 'server.git'); git(path, 'remote', 'add', 'origin', join(root, 'server.git')); git(path, 'push', '-q', 'origin', 'main');
    store.db.prepare('UPDATE cards SET completed_at=?').run(old); store.db.prepare('UPDATE card_worktrees SET created_at=?').run(old);
    const view = gitDefaults(store, project.id); saveGitDefaults(store, { projectId: project.id, repositoryId: view.repositoryId, defaults: { ...view.defaults, autoCleanup: true } });
    await new FolderCleanupSchedule(store).tick(now);
    expect([existsSync(tree.path), lines()]).toEqual([true, []]);
    removeCardScript(store, { projectId: project.id, repositoryId: view.repositoryId, kind: 'stop' });
    await new FolderCleanupSchedule(store).tick(now);
    expect(existsSync(tree.path)).toBe(false);
    expect(store.cardWorktree(one)).not.toBeNull();
  });

  it('does nothing without a script', async () => {
    const { store, card, lines } = fixture(), one = card();
    ensureCardWorktree(store, one);
    await runStopScript(store, one);
    expect(lines()).toEqual([]);
  });
});

// main.ts only runs inside Electron. Without this line everything else stays green, and an approved script never starts.
it('is asked for before the agent starts in an own folder, and after leftover processes were looked for', () => {
  const main = readFileSync(new URL('../../src/main/main.ts', import.meta.url), 'utf8'), start = main.slice(main.indexOf('const startCard = async'));
  const order = ['leftoverMonitor?.refresh(cardId)', 'guard.check()', 'if (useWorktree === true) await prepareCardFolder(db, cardId, guard)',
    'inspectSelectedCardMemory(', 'guard.launch(', 'runner?.start('].map(part => start.slice(0, start.indexOf("bind('", 5)).indexOf(part));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((left, right) => left - right));
  const refresh = start.indexOf('await askStudio(cardId)', order[3]);
  expect(refresh).toBeGreaterThan(order[3]!);
  expect(refresh).toBeLessThan(order[4]!);
});
