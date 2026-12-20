import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { DONE_MARKER, SessionRunner } from '../../src/main/cli';
import { StudioStore } from '../../src/main/store';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { WorkflowEngine } from '../../src/main/workflows';
import type { WorkflowPlanStep } from '../../src/shared/workflow-plan';

// A real local PTY process. Files beside the fixture script record observations across isolated
// checkouts. The join itself must see both reviewed results in its own working directory.
const program = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const [mode, marker, prompt] = process.argv.slice(2);
const match = /QA_STAGE_(seed|left|right|join)_(build|review)/.exec(prompt || '');
if (!match || !fs.existsSync('base.txt')) throw new Error('Missing fixture stage or checkout');
const [, task, stage] = match;
const key = task + '-' + stage;
const observed = name => path.join(__dirname, name);
const record = () => {
  fs.writeFileSync(observed(key), 'observed', { flag: 'wx' });
  fs.appendFileSync(observed('trace'), key + '\n');
  if (task === 'left' || task === 'right') {
    if (!fs.existsSync(observed('seed-review'))) throw new Error('Stage ran too early');
  }
  if (task === 'join') {
    for (const id of ['left', 'right']) {
      if (!fs.existsSync(observed(id + '-review')) || fs.readFileSync('out/' + id, 'utf8') !== 'reviewed')
        throw new Error('Join input missing');
    }
  }
  fs.mkdirSync('out', { recursive: true });
  const result = 'out/' + task;
  if (stage === 'build') {
    fs.writeFileSync(result, 'built', { flag: 'wx' });
    if (mode === 'isolated' && task === 'left') fs.writeFileSync('unshared.txt', 'Pending local result');
  } else {
    if (fs.readFileSync(result, 'utf8') !== 'built') throw new Error('Missing build result');
    fs.writeFileSync(result, 'reviewed');
  }
  console.log('Observed ' + key);
};
record();
if (mode !== 'stop') console.log(marker);
else {
  const wait = setInterval(() => {
    if (!fs.existsSync(observed('release'))) return;
    clearInterval(wait);
    console.log(marker);
  }, 50);
  setTimeout(() => { throw new Error('Deadline exceeded'); }, 30000).unref();
}
`;

function fixture(mode: 'shared' | 'isolated' | 'stop') {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-round-pty-'));
  const checkout = join(root, 'repository');
  const dbPath = join(root, 'test.sqlite');
  const script = join(root, 'agent.cjs');
  mkdirSync(checkout);
  const git = (...args: string[]) => execFileSync('git',
    ['-c', 'user.name=Local fixture', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false', ...args],
    { cwd: checkout, windowsHide: true, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', '--local', 'core.hooksPath', join(root, 'no-hooks'));
  writeFileSync(join(checkout, 'base.txt'), 'Synthetic input\n');
  writeFileSync(join(checkout, '.gitignore'), '/out/\n');
  git('add', '--', '.gitignore', 'base.txt');
  git('commit', '-qm', 'Fixture');
  const baseline = git('rev-parse', 'HEAD');
  writeFileSync(script, program);
  const store = new StudioStore(dbPath);
  const projectId = store.createProject({ name: 'Local pipeline', path: checkout }).id;
  const agent = store.saveAgent({ name: 'Local fixture', kind: 'custom', command: process.execPath,
    args: [script, mode, DONE_MARKER, '{prompt}'], role: 'coding', enabled: true, model: null });
  const [, build, review] = store.snapshot(projectId).columns;
  function task(id: string, after: string[]) {
    const step = (phase: 'build' | 'review'): WorkflowPlanStep => ({
      columnId: (phase === 'build' ? build : review)!.id,
      role: 'coding', agentId: agent.id, instruction: 'QA_STAGE_' + id + '_' + phase,
      useWorktree: mode === 'isolated' && id === 'left', requireApproval: phase === 'review',
    });
    return { id, title: id, description: 'Synthetic local stage', after, steps: [step('build'), step('review')] };
  }
  const tasks = [task('seed', []), task('left', ['seed']), task('right', ['seed']), task('join', ['left', 'right'])];
  const saved = saveWorkflowPlan(store, { projectId, plan: { name: 'Grouped stages', tasks }, previous: null });
  const runId = applyWorkflowPlan(store, { ...saved, requestId: 'local-round',
    bindings: tasks.map(item => ({ taskId: item.id, card: null })) });
  const scope = { projectId, runId };
  const flow = (task: string) => store.snapshot(projectId).workflows.find(item => item.plan?.task === task)!;
  const status = () => store.snapshot(projectId).workflowRound!;
  const trace = () => existsSync(join(root, 'trace')) ? readFileSync(join(root, 'trace'), 'utf8').trim().split('\n') : [];
  const completed: string[] = [];
  let engine!: WorkflowEngine;
  const runner = new SessionRunner(store, () => undefined, (session, finalMessage) => {
    completed.push(session.id);
    engine.onSessionFinished(session, finalMessage);
  });
  engine = new WorkflowEngine(store, runner, () => true);
  onTestFinished(async () => {
    engine.rounds.dispose();
    runner.dispose();
    store.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 200 });
  });
  const preview = engine.rounds.request({ ...scope, action: 'preview', limits: {
    endAt: new Date(Date.now() + 180_000).toISOString(), maxStarts: 8, approveSteps: true, continueIndependent: false,
  } })!;
  expect(trace()).toEqual([]);
  expect(store.snapshot(projectId).sessions).toHaveLength(0);
  expect(preview.tasks.map(task => task.title)).toEqual(['seed','left','right','join']);
  expect(preview.tasks.every(item => item.steps.length === 2)).toBe(true);
  expect(preview.tasks.at(-1)?.after).toEqual([flow('left').id, flow('right').id]);
  engine.rounds.request({ ...scope, action: 'start', confirmed: true, token: preview.token });
  async function waitFor(done: () => boolean) {
    const deadline = Date.now() + 120_000;
    while (!done()) {
      if (Date.now() > deadline) throw new Error('Workflow round timeout: ' + JSON.stringify({ trace: trace(), reason: status().reason }));
      await new Promise(resolve => setTimeout(resolve, 75));
    }
  }
  return { root, checkout, store, runner, engine, scope, status, flow, waitFor, completed, trace, git, baseline };
}

const fork = ['seed-build','seed-review','left-build','left-review','right-build','right-review'];

it('executes a reviewed fork and join through eight real CLI exits on a shared temporary Git checkout', async () => {
  const f = fixture('shared');
  await f.waitFor(() => Boolean(f.status().endedAt));
  expect(f.status().reason).toBe('complete');
  expect(f.trace()).toEqual([...fork, 'join-build', 'join-review']);
  expect(readFileSync(join(f.checkout, 'out', 'join'), 'utf8')).toBe('reviewed');
  expect(f.status().attempts.map(item => item.sessionId)).toEqual(f.completed);
  expect(new Set(f.completed).size).toBe(8);
  expect(f.status().attempts.map(item => item.approved)).toEqual([false,true,false,true,false,true,false,true]);
  for (const attempt of f.status().attempts) {
    expect(attempt.completed).toBe(true);
    expect(f.store.session(attempt.sessionId!)).toMatchObject({ state: 'exited', exitCode: 0 });
    expect(f.store.isStepApproved(attempt.workflowId, attempt.stepIndex)).toBe(false);
  }
  expect(f.git('status', '--porcelain')).toBe('');
  expect(f.git('rev-parse','HEAD')).toBe(f.baseline);
}, 180_000);

it('blocks a join when an isolated branch has an unintegrated file despite successful exit markers', async () => {
  const f = fixture('isolated');
  await f.waitFor(() => Boolean(f.status().endedAt));
  expect(f.trace()).toEqual(fork);
  expect(f.status().reason).toBe('blocked');
  expect(f.status().attempts).toHaveLength(6);
  expect(f.status().attempts.every(row => row.completed)).toBe(true);
  const tree = f.store.cardWorktree(f.flow('left').cardIds[0]!)!;
  expect(readFileSync(join(tree.path, 'unshared.txt'), 'utf8')).toBe('Pending local result');
  expect(existsSync(join(f.checkout, 'unshared.txt'))).toBe(false);
  expect(existsSync(join(f.checkout, 'out', 'join'))).toBe(false);
  expect(f.flow('join').startError?.message).toContain('Worktree');
  // Neither the workflow button nor a direct card launch may bypass the blocked join.
  const joinFlow = f.flow('join');
  const cardId = joinFlow.cardIds[0]!;
  const before = f.store.card(cardId).columnId;
  expect(() => f.engine.setState({ id: joinFlow.id, state: 'running' })).toThrow('Worktree');
  expect(() => f.runner.start({ cardId, agentId: joinFlow.steps[0]!.agentId!, mode: 'one-shot' })).toThrow('Worktree');
  expect(f.store.card(cardId).columnId).toBe(before);
  expect(f.store.latestSession(cardId)).toBeNull();
  expect(f.trace()).toEqual(fork);
  expect(f.git('rev-parse','HEAD')).toBe(f.baseline);
}, 180_000);

it('stops future stages while allowing the already running CLI to finish its own work', async () => {
  const f = fixture('stop');
  await f.waitFor(() => existsSync(join(f.root, 'seed-build')) || Boolean(f.status().endedAt));
  const activationId = f.status().id;
  const sessionId = f.status().attempts[0]!.sessionId!;
  expect(f.runner.hasLiveProcess(sessionId)).toBe(true);
  f.engine.rounds.request({ ...f.scope, action: 'stop', activationId });
  expect(f.status().reason).toBe('stopped');
  expect(f.runner.hasLiveProcess(sessionId)).toBe(true);
  writeFileSync(join(f.root, 'release'), 'finish this one step');
  await f.waitFor(() => f.completed.includes(sessionId));
  expect(f.store.session(sessionId)).toMatchObject({ state: 'exited', exitCode: 0 });
  expect(f.trace()).toEqual(['seed-build']);
  expect(f.flow('seed').state).toBe('paused');
  expect(f.status().attempts).toHaveLength(1);
  expect(f.status().reason).toBe('stopped');
}, 180_000);
