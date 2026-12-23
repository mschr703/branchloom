import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';

describe('lines changed between the start and the end of a run', () => {
  let root: string;
  let repo: string;
  let store: StudioStore;
  let projectId: string;
  let cardId: string;
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true }).trim();
  const commit = (message: string) => { git('add', '-A'); git('commit', '-qm', message); };
  const write = (name: string, lines: number, text = 'line') => writeFileSync(join(repo, name), `${text}\n`.repeat(lines));
  const start = () => {
    const session = store.createSession({ cardId, agentId: store.agents()[0]!.id });
    recordSessionLaunch(store, { sessionId: session.id, agentName: 'Synthetic', agentKind: 'codex', mode: 'one-shot', configuredModel: null,
      configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'], promptDelivery: 'argv', git: captureRunGit(repo, 'project') });
    return session.id;
  };
  const end = async (id: string) => { store.finishSession(id, 'exited', 0); return recordSessionGitResult(store, id, repo); };
  const changes = (id: string) => store.usageSessions({ projectId, since: new Date(Date.now() - 86_400_000).toISOString() })
    .sessions.find(run => run.id === id)!.changes;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'branchloom-run-lines-'));
    repo = join(root, 'repo');
    mkdirSync(repo);
    git('init', '-q');
    git('config', 'user.name', 'Synthetic'); git('config', 'user.email', 'synthetic@example.invalid'); git('config', 'core.autocrlf', 'false');
    write('kept.txt', 10); write('old.txt', 4); write('moved.txt', 30, 'a longer line that stays the same');
    commit('base');
    store = new StudioStore(join(root, 'studio.sqlite'));
    projectId = store.createProject({ name: 'Lines', path: repo }).id;
    cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Task' }).id;
  });
  afterEach(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

  it('counts committed, open and new files once against the commit at the start', async () => {
    const base = git('rev-parse', 'HEAD');
    const run = start();
    write('kept.txt', 13); commit('three more lines');           // +3
    git('rm', '-q', 'old.txt');                                    // -4
    git('mv', 'moved.txt', 'renamed.txt');                        // a rename changes no line
    writeFileSync(join(repo, 'new.txt'), 'one\ntwo\nthree');       // +3, the last line has no line break
    writeFileSync(join(repo, 'image.bin'), Buffer.from([1, 0, 2])); // no lines
    expect(await end(run)).toBe(true);
    expect(changes(run)).toMatchObject({ base, head: git('rev-parse', 'HEAD'), open: true, files: 5, added: 6, removed: 4, uncounted: 1, mixed: false });
    expect(new Set(changes(run)!.keys).size).toBe(5);
    expect(JSON.stringify(changes(run))).not.toMatch(/kept|new\.txt|renamed/);
  });

  it('records a run without a change as zero and keeps results of older versions without lines', async () => {
    const run = start();
    await end(run);
    expect(changes(run)).toMatchObject({ files: 0, added: 0, removed: 0, uncounted: 0, open: false, mixed: false, keys: [] });
    store.db.exec('DELETE FROM session_run_git_lines');
    expect(changes(run)).toMatchObject({ files: 0, added: null, removed: null });
    store.db.exec('DELETE FROM session_run_git_result');
    expect(changes(run)).toBeUndefined();
  });

  it('marks a comparison that holds more than the work of this run', async () => {
    write('kept.txt', 11);
    const afterOpenChanges = start();
    await end(afterOpenChanges);
    expect(changes(afterOpenChanges)).toMatchObject({ added: 1, mixed: true });
    commit('clean again');

    const first = start();
    cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Second' }).id;
    const second = start();
    write('kept.txt', 20);
    await end(first);
    await end(second);
    expect([changes(first)!.mixed, changes(second)!.mixed]).toEqual([true, true]);
    commit('clean once more');

    const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
    git('checkout', '-qb', 'other'); write('other.txt', 50); commit('work of someone else'); git('checkout', '-q', branch);
    await new Promise(resolve => setTimeout(resolve, 5));
    const merging = start();
    write('own.txt', 1); commit('own work'); git('merge', '-q', '--no-ff', '-m', 'merge', 'other');
    await end(merging);
    expect(changes(merging)).toMatchObject({ added: 51, mixed: true });
  });

  it.skipIf(process.platform === 'win32')('never follows a link and leaves a nested repository uncounted', async () => {
    writeFileSync(join(root, 'outside.txt'), 'secret\n'.repeat(99));
    const run = start();
    symlinkSync(join(root, 'outside.txt'), join(repo, 'link'));
    mkdirSync(join(repo, 'nested'));
    execFileSync('git', ['init', '-q'], { cwd: join(repo, 'nested') });
    writeFileSync(join(repo, 'nested', 'inner.txt'), 'x\n');
    await end(run);
    expect(changes(run)).toMatchObject({ files: 2, added: 1, removed: 0, uncounted: 1 });
  });

  it('limits the file marks of one page and keeps every file count', async () => {
    const runs = [];
    for (let index = 0; index < 3; index++) { const run = start(); await end(run); runs.push(run); }
    const mark = store.db.prepare('UPDATE session_run_git_lines SET keys_json = ? WHERE session_id = ?');
    for (const run of runs) mark.run(JSON.stringify(Array.from({ length: 20_000 }, (_, index) => `file${index}`)), run);
    store.db.exec('UPDATE session_run_git_result SET file_count = 20000');
    const kept = runs.map(run => changes(run)!);
    expect(kept.map(item => item.files)).toEqual([20_000, 20_000, 20_000]);
    expect(kept.map(item => item.keys.length).sort((a, b) => a - b)).toEqual([0, 20_000, 20_000]);
  });

  it('keeps the receipt when the lines cannot be read', async () => {
    const run = start();
    write('kept.txt', 12);
    store.finishSession(run, 'exited', 0);
    const real = (args: string[]) => { try { return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }); } catch { return null; } };
    expect(await recordSessionGitResult(store, run, repo, { command: async (_cwd, args) => args.includes('--numstat') ? 'broken' : real(args) })).toBe(true);
    expect(changes(run)).toMatchObject({ files: 1, added: null, removed: null });

    const slow = start();
    store.finishSession(slow, 'exited', 0);
    expect(await recordSessionGitResult(store, slow, repo, { deadlineMs: 700, command: (_cwd, args) =>
      args.includes('--numstat') ? new Promise(() => undefined) : Promise.resolve(real(args)) })).toBe(true);
    expect(changes(slow)).toMatchObject({ files: 1, added: null });
  });
});
