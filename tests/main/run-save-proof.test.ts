import { execFileSync, type SpawnSyncOptions } from 'node:child_process';
import { createHash } from 'node:crypto';
import { linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, onTestFinished, vi } from 'vitest';
import { saveCardWork } from '../../src/main/card-work-commit';
import { DONE_MARKER, type SessionRunner } from '../../src/main/cli';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { exactRunSave, recordRunSave, RUN_SAVE, savedContents } from '../../src/main/run-saves';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { ResultModelService } from '../../src/main/result-model-service';
import { StudioStore } from '../../src/main/store';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { WorkflowEngine } from '../../src/main/workflows';

/** A busy computer. Each question to Git takes this long and the clock goes on by as much, but nobody waits for it here. */
const computer = vi.hoisted(() => ({ takes: 0, ahead: 0 }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>();
  return { ...real, spawnSync: (command: string, args: string[], options: SpawnSyncOptions) => {
    const late = options.timeout && computer.takes >= options.timeout;
    computer.ahead += late ? options.timeout! : computer.takes;
    return late ? { error: new Error('Git took too long'), status: null, stdout: '', stderr: '' } : real.spawnSync(command, args, options);
  } };
});

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' }).trim();
const original = 'synthetic original\n', changed = 'synthetic change\n';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-save-proof-'));
  const repo = join(root, 'repo'), file = join(root, 'db.sqlite');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'core.autocrlf', 'false');
  git(repo, 'config', 'commit.gpgSign', 'false');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', 'test@example.invalid');
  writeFileSync(join(repo, 'tracked.txt'), original);
  mkdirSync(join(repo, 'parts'));
  writeFileSync(join(repo, 'parts', 'one.txt'), original);
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'base');
  const parent = git(repo, 'rev-parse', 'HEAD');
  const store = new StudioStore(file);
  const projectId = store.createProject({ name: 'Synthetic', path: repo }).id;
  const agent = store.saveAgent({ name: 'Build', kind: 'custom', command: 'synthetic', args: ['{prompt}'],
    enabled: true, role: 'coding', model: null });
  const task = { id: 'one', title: 'Build', description: 'Synthetic stage', after: [], steps: [{
    columnId: store.snapshot(projectId).columns[1]!.id, role: 'coding' as const, agentId: agent.id,
    instruction: 'Build a sample', useWorktree: true, requireApproval: false }] };
  const saved = saveWorkflowPlan(store, { projectId, plan: { name: 'Test', tasks: [task] }, previous: null });
  const runId = applyWorkflowPlan(store, { ...saved, requestId: 'run', bindings: [{ taskId: task.id, card: null }] });
  const engine = new WorkflowEngine(store, {
    start(input: Parameters<SessionRunner['start']>[0]) {
      const { path } = ensureCardWorktree(store, input.cardId);
      const session = reserveCardSession(store, { cardId: input.cardId, agentId: agent.id, worktreePath: path });
      input.beforeRoundSpawn!();
      recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot',
        configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'],
        promptDelivery: 'argv', git: captureRunGit(path, 'card-worktree') });
      return session;
    },
  } as unknown as SessionRunner);
  onTestFinished(() => {
    if (store.db.open) { engine.rounds.dispose(); store.close(); }
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const preview = engine.rounds.request({ action: 'preview', projectId, runId, limits: {
    endAt: new Date(Date.now() + 60_000).toISOString(), maxStarts: 1, approveSteps: false, continueIndependent: false } })!;
  engine.rounds.request({ action: 'start', projectId, runId, token: preview.token, confirmed: true });
  const { id, cardId, worktreePath } = store.activeSessionForProject(projectId)!;
  const path = worktreePath!;
  const write = (name: string, text: string) => writeFileSync(join(path, name), text);
  // The Windows file clock can be ahead of Date.now(), and the proof compares both.
  const pause = () => new Promise(resolve => setTimeout(resolve, 50));
  const finish = async (late?: () => void) => {
    await pause();
    const session = store.finishSession(id, 'exited', 0);
    if (late) { await pause(); late(); }
    expect(await recordSessionGitResult(store, id, path)).toBe(true);
    engine.onSessionFinished(session, DONE_MARKER);
    expect(store.snapshot(projectId).workflowRound?.reason).toBe('complete');
  };
  return { file, store, db: store.db, repo, path, parent, id, cardId, finish, write,
    save: () => saveCardWork(store, { cardId }).head };
}

it('keeps the preview of an exact card save but refuses a later unrelated commit', async () => {
  const f = fixture();
  const file = 'table.json';
  f.write(file, JSON.stringify([[['Top', 'cabbaa', 2, 1, 3, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]]]) + '\n');
  await f.finish();
  const service = new ResultModelService(f.store, { localCheckout: vi.fn(), ownedWorktree: vi.fn() });
  const request = { projectId: f.store.card(f.cardId).projectId, draft: { cardId: f.cardId, runId: f.id, file } };
  const draft = await service.read(request);
  expect(draft.models).toHaveLength(1);
  expect(exactRunSave(f.db, f.id, f.save())).toBe(true);
  await expect(service.read(request)).resolves.toEqual(draft);
  git(f.path, 'commit', '-q', '--allow-empty', '-m', 'Unrelated');
  await expect(service.read(request)).rejects.toThrow('Draft changed');
});

it('attests the first save of all open files without storing text or depending on Git for later reports', async () => {
  const f = fixture();
  f.write('tracked.txt', changed);
  f.write('new file.txt', 'new\n');
  f.write(' new file.txt', 'leading space\n');
  await f.finish();
  const head = f.save();
  expect([...savedContents(f.db, head).keys()].sort()).toEqual([' new file.txt', 'new file.txt', 'tracked.txt']);
  expect(exactRunSave(f.db, f.id, head)).toBe(true);
  expect(exactRunSave(f.db, f.id, f.parent)).toBe(false);
  expect(exactRunSave(f.db, 'another', head)).toBe(false);
  expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(f.parent);
  const proof = f.db.prepare('SELECT * FROM session_run_save_proofs').get();
  expect(proof).toEqual({ session_id: f.id, digest: expect.stringMatching(/^[a-f0-9]{64}$/),
    verified_digest: expect.stringMatching(/^[a-f0-9]{64}$/) });
  f.write('tracked.txt', 'later\n');
  expect(exactRunSave(f.db, f.id, f.save())).toBe(false);
  f.store.close();
  rmSync(f.repo, { recursive: true, force: true });
  const reader = new Database(f.file, { readonly: true });
  try { expect(exactRunSave(reader, f.id, head)).toBe(true); }
  finally { reader.close(); }
// Two complete saves, including their independent Git checks, run synchronously on Windows.
}, 90_000);

it.each(['moved file', 'file moved with git mv', 'moved folder', 'first set of 40 files'] as const)('attests the save of a %s', async kind => {
  const f = fixture();
  if (kind === 'moved file') renameSync(join(f.path, 'tracked.txt'), join(f.path, 'moved.txt'));
  else if (kind === 'file moved with git mv') git(f.path, 'mv', 'tracked.txt', 'moved.txt');
  else if (kind === 'moved folder') renameSync(join(f.path, 'parts'), join(f.path, 'pieces'));
  else for (let part = 0; part < 40; part++) f.write(`part-${part}.txt`, `part ${part}\n`);
  await f.finish();
  expect(exactRunSave(f.db, f.id, f.save())).toBe(true);
}, 60_000);

it('attests the save on a busy computer', async () => {
  const f = fixture(), now = Date.now.bind(Date);
  f.write('tracked.txt', changed);
  await f.finish();
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + computer.ahead);
  computer.takes = 4_000;
  try { expect(exactRunSave(f.db, f.id, f.save())).toBe(true); }
  finally { computer.takes = 0; clock.mockRestore(); }
}, 60_000);

it.each(['edit', 'extra'] as const)('leaves normal saving intact but excludes a later %s even on a repeated capture', async kind => {
  const f = fixture();
  f.write('tracked.txt', changed);
  await f.finish();
  f.write(kind === 'edit' ? 'tracked.txt' : 'extra.txt', 'manual\n');
  expect(await recordSessionGitResult(f.store, f.id, f.path)).toBe(false);
  const head = f.save();
  expect(f.db.prepare(`SELECT ${RUN_SAVE} FROM sessions s WHERE s.id=?`).pluck().get(f.id)).toBe(head);
  expect(exactRunSave(f.db, f.id, head)).toBe(false);
}, 30_000);

it('checks committed bytes independently of a matching folder receipt', async () => {
  const f = fixture();
  f.write('tracked.txt', changed);
  await f.finish();
  f.write('tracked.txt', 'different Git bytes\n');
  git(f.path, 'commit', '-qam', 'different');
  const head = git(f.path, 'rev-parse', 'HEAD');
  f.write('tracked.txt', changed);
  const contents = { 'tracked.txt': createHash('sha256').update(changed).digest('hex') };
  recordRunSave(f.db, { sessionId: f.id, head, parent: f.parent, merge: false, contents });
  expect(exactRunSave(f.db, f.id, head)).toBe(false);
}, 30_000);

it.each(['file', 'folder'] as const)('omits the entire proof when a %s disappears after the end of the run', async kind => {
  const f = fixture();
  f.write('new.txt', 'new\n');
  await f.finish(() => rmSync(join(f.path, kind === 'file' ? 'tracked.txt' : 'parts'), { recursive: true }));
  expect(f.db.prepare('SELECT file_count FROM session_run_git_result').pluck().get()).toBe(2);
  expect(f.db.prepare('SELECT count(*) FROM session_run_save_proofs').pluck().get()).toBe(0);
}, 30_000);

it.each(['sensitive', 'link', 'large'] as const)('omits the entire proof on a %s path', async kind => {
  const f = fixture();
  f.write('tracked.txt', changed);
  if (kind === 'link') linkSync(join(f.path, 'tracked.txt'), join(f.path, 'other.txt'));
  else if (kind === 'sensitive') f.write('.env', 'SYNTHETIC=true\n');
  else f.write('large.txt', 'a'.repeat(512 * 1024 + 1));
  await f.finish();
  expect(f.db.prepare('SELECT count(*) FROM session_run_save_proofs').pluck().get()).toBe(0);
}, 30_000);
