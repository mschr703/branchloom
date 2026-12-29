import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { saveCardWork } from '../../src/main/card-work-commit';
import { resolveExecutable, SessionRunner } from '../../src/main/cli';
import { previewCardDiff } from '../../src/main/diff-review';
import * as integration from '../../src/main/integration-evidence';
import { previewResultBatch, testResultBatch } from '../../src/main/result-batch';
import { lastResultTrial } from '../../src/main/result-trial';
import { sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { workflowRoundResults } from '../../src/main/workflow-round-results';
import { WorkflowEngine } from '../../src/main/workflows';
import { gitOptions, localGitEnvironment } from '../../src/main/worktree-inspection';

// Opt in to two billable Codex calls with local login. These checks cover observed Git state
// and plain text only. Command auditing, browser behavior and integration approval are out of scope.
const live = process.env.BRANCHLOOM_LIVE_ROUND_TRIAL === '1' ? it : it.skip;
const edits = [
  { file: 'index.html', original: '<!doctype html><link rel="stylesheet" href="style.css"><p class="sample">PENDING</p>',
    from: 'PENDING', to: 'SAGE-3418' },
  { file: 'style.css', original: '.sample { color: silver; }', from: 'silver', to: 'teal' },
];
const command = 'node verify.cjs';
const manifest = JSON.stringify({ private: true, scripts: { verify: command } });
const expected = edits.map(edit => edit.original.replace(edit.from, edit.to));

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', [...gitOptions, ...args], { cwd, env: localGitEnvironment(), windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, encoding: 'utf8' }).trimEnd();
}

function fixture(root: string) {
  const repo = join(root, 'sample');
  mkdirSync(repo);
  git(repo, 'init', '-q', '--template=', '--initial-branch=main');
  for (const [key, value] of Object.entries({ 'core.hooksPath': join(root, 'no-hooks'), 'core.autocrlf': 'false',
    'commit.gpgSign': 'false', 'user.name': 'Fixture', 'user.email': 'test@example.invalid' }))
    git(repo, 'config', '--local', key, value);
  // Only the fixed script in the base commit runs. Neither input is imported or rendered.
  const checker = [
    "const { readFileSync } = require('node:fs');",
    "const read = file => readFileSync(file, 'utf8').trimEnd();",
    "const target = read(require('node:path').join(require('node:os').tmpdir(), " + JSON.stringify(basename(root)) + ", 'expected.txt'));",
    "const html = read('index.html'), css = read('style.css');",
    "if (css !== " + JSON.stringify(expected[1]) + ") process.exitCode = 22;",
    "else if (html !== target) { console.log('ROUND_EXPECTED_TEXT_MISMATCH'); process.exitCode = 23; }",
    "else console.log('ROUND_VERIFIED ' + read('.git/HEAD'));",
  ].join('\n');
  const files = { 'package.json': manifest, 'verify.cjs': checker, ...Object.fromEntries(edits.map(e => [e.file, e.original])) };
  for (const [name, content] of Object.entries(files)) writeFileSync(join(repo, name), content + '\n');
  git(repo, 'add', '--', ...Object.keys(files));
  git(repo, 'commit', '-qm', 'Static sample');
  const base = git(repo, 'rev-parse', 'HEAD');
  const clean = () => {
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(base);
    expect(git(repo, 'status', '--porcelain', '--ignored') === '', 'original checkout changed').toBe(true);
    for (const [name, content] of Object.entries(files))
      expect(readFileSync(join(repo, name), 'utf8') === content + '\n', 'unexpected edits to original ' + name).toBe(true);
  };
  return { repo, base, clean };
}

live('reopens the last good text trial of two saved Codex changes from one bounded round', async () => {
  const executable = resolveExecutable('codex');
  if (!executable) throw Error('Codex CLI unavailable');
  if (Object.keys(process.env).some(k => /^GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG.*)$/i.test(k)))
    throw Error('Run the live trial without inherited Git overrides.');
  const root = mkdtempSync(join(tmpdir(), 'branchloom-round-test-'));
  const db = join(root, 'state.sqlite');
  let active: StudioStore | undefined, runner: SessionRunner | undefined, engine: WorkflowEngine | undefined;
  let stage = 'create fixture';
  try {
    const { repo, base, clean } = fixture(root);
    const store = new StudioStore(db);
    active = store;
    const projectId = store.createProject({ name: 'Local trial', path: repo }).id;
    const columnId = store.snapshot(projectId).columns[2]!.id;
    integration.setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
    const profiles = ['HTML writer', 'CSS writer'].map(name => store.saveAgent({
      name, kind: 'codex', role: 'coding', command: executable, args: ['--ignore-user-config'], model: null, enabled: true,
    }));
    expect(profiles[0]!.id).not.toBe(profiles[1]!.id);
    const tasks = ['html', 'css', 'later'].map((id, i) => {
      const edit = edits[i];
      const instruction = edit
        ? 'Edit only ' + edit.file + ' in the current worktree. Replace ' + edit.from + ' with ' + edit.to +
          ' once. Keep everything else exactly as it is. Leave this single edit unsaved in Git.'
        : 'No further changes. Reply only with DONE.';
      return { id, title: 'Sample ' + id, after: [],
        description: 'Stay in this folder. No Git commands, scripts, tests, network or other writes. Reply only with DONE after the task.',
        steps: [{ columnId, role: 'coding' as const, agentId: profiles[i % 2]!.id, useWorktree: true, requireApproval: false, instruction }] };
    });
    stage = 'review three independent tasks';
    const plan = saveWorkflowPlan(store, { projectId, plan: { name: 'Static sample', tasks }, previous: null });
    const runId = applyWorkflowPlan(store, { ...plan, requestId: 'live-trial', bindings: tasks.map(t => ({ taskId: t.id, card: null })) });
    const scope = { projectId, runId };
    runner = new SessionRunner(store, () => undefined, (session, message) => engine!.onSessionFinished(session, message));
    engine = new WorkflowEngine(store, runner, () => true);
    const limits = { maxStarts: 2, approveSteps: false, continueIndependent: false,
      endAt: new Date(Date.now() + 300_000).toISOString() };
    const preview = engine.rounds.request({ ...scope, action: 'preview', limits })!;
    expect(preview.tasks.length).toBe(3);
    for (const task of preview.tasks) {
      expect(task.after).toHaveLength(0);
      expect(task.boundary).toBeNull();
      expect(task.steps.length).toBe(1);
      expect(task.steps[0]!.useWorktree).toBe(true);
      expect(task.steps[0]!.profile.access).toBe('workspace');
    }
    expect(store.snapshot(projectId).sessions.length).toBe(0);
    stage = 'run two local Codex profiles';
    engine.rounds.request({ ...scope, action: 'start', token: preview.token, confirmed: true });
    const deadline = Date.now() + 255_000;
    while (!store.snapshot(projectId).workflowRound?.endedAt && Date.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 750));
    const { workflowRound: status, sessions } = store.snapshot(projectId);
    const diagnostic = sessions.map(s => s.state + '/' + s.exitCode).join(', ');
    expect(status?.reason, 'round end, CLI states ' + diagnostic).toBe('budget');
    expect(status!.attempts.length).toBe(2);
    expect(sessions.length).toBe(2);
    const last = preview.tasks[2]!;
    expect(store.latestSession(last.cardId) === null).toBe(true);
    expect(store.workflow(last.workflowId).state).toBe('draft');
    clean();
    const cardIds = preview.tasks.slice(0, 2).map(task => task.cardId);
    const folders = new Set<string>();
    const heads = cardIds.map((cardId, i) => {
      const edit = edits[i]!;
      stage = 'verify open change in ' + edit.file;
      const attempt = status!.attempts[i]!;
      expect(attempt.workflowId).toBe(preview.tasks[i]!.workflowId);
      expect(attempt.completed).toBe(true);
      const session = store.session(attempt.sessionId!);
      expect(session.agentId).toBe(profiles[i]!.id);
      expect(session.cardId).toBe(cardId);
      expect(session.state).toBe('exited');
      expect(session.exitCode).toBe(0);
      const folder = store.cardWorktree(cardId)!.path;
      expect(folder === session.worktreePath && realpathSync(folder) !== realpathSync(repo)).toBe(true);
      folders.add(realpathSync(folder));
      const evidence = sessionRunEvidence(store, { projectId, sessionId: session.id });
      expect(evidence.launch?.agentKind).toBe('codex');
      expect(evidence.tokens?.outputTokens ?? 0, 'missing provider usage receipt').toBeGreaterThan(0);
      expect(evidence.launch?.git).toMatchObject({ scope: 'card-worktree', dirty: false, head: base });
      expect(evidence.gitResult?.git).toMatchObject({ scope: 'card-worktree', dirty: true, head: base });
      expect(evidence.gitResult?.preexistingChanges).toBe(false);
      expect(git(folder, 'status', '--porcelain', '--untracked-files=all', '--ignored') === ' M ' + edit.file,
        'expected only one unstaged edit in ' + edit.file).toBe(true);
      const file = join(folder, edit.file);
      expect(lstatSync(file).isFile() && readFileSync(file, 'utf8').trimEnd() === expected[i], 'wrong text in ' + edit.file).toBe(true);
      const diff = previewCardDiff(store, cardId)!;
      expect(diff.open && diff.files.length === 1 && diff.files[0]!.path === edit.file).toBe(true);
      expect(diff.sourceHead).toBe(base);
      stage = 'save reviewed ' + edit.file;
      const saved = saveCardWork(store, { cardId, fingerprint: diff.fingerprint });
      expect(saved.saved && saved.same).toBe(true);
      expect(git(folder, 'rev-parse', saved.head + '^')).toBe(base);
      expect(git(folder, 'diff', '--name-only', base, saved.head) === edit.file).toBe(true);
      return saved.head;
    });
    expect(folders.size).toBe(2);
    clean();
    const report = { ...scope, activationId: status!.id };
    const selection = { projectId, cardIds };
    const trial = (current: StudioStore, previousHead?: string) => {
      const row = previewResultBatch(current, selection);
      expect(row.targetHead).toBe(base);
      if (previousHead) expect(row.resultHead).toBe(previousHead);
      expect(row.cards.map(card => card.sourceHead)).toEqual(heads);
      expect(row.script.name === 'verify' && row.script.body === command && row.script.pre === null && row.script.post === null,
        'unexpected npm lifecycle').toBe(true);
      expect(row.diff.includes('SAGE-3418') && row.diff.includes('.sample { color: teal; }')).toBe(true);
      return testResultBatch(current, { ...selection, previewToken: row.previewToken, testOnly: true });
    };
    stage = 'test both texts in the combined copy';
    expect(workflowRoundResults(store, report)?.trial).toBeUndefined();
    const control = join(root, 'expected.txt');
    writeFileSync(control, expected[0]!);
    const successful = vi.spyOn(integration, 'runNpm');
    let passed: Awaited<ReturnType<typeof trial>>;
    try {
      passed = await trial(store);
      expect(successful.mock.calls.length).toBe(1);
      const call = successful.mock.results[0]!;
      if (call.type !== 'return') throw Error('Missing npm result');
      const result = await call.value;
      expect(!result.timedOut && result.exitCode === 0 &&
        result.output.includes('ROUND_VERIFIED ' + passed.resultHead), 'missing combined text verification').toBe(true);
    } finally { successful.mockRestore(); }
    expect(passed.pages).toEqual(['index.html']);
    expect(passed.resultHead).not.toBe(base);
    expect(heads).not.toContain(passed.resultHead);
    clean();
    stage = 'read the saved work against its original round';
    const receipt = workflowRoundResults(store, report)!.trial;
    expect(receipt, 'trial missing after explicit card saves').toMatchObject({
      resultHead: passed.resultHead, testedAt: passed.testedAt, cardIds, pages: ['index.html'],
    });
    expect(receipt!.id).toMatch(/^[a-f0-9]{64}$/);
    engine.rounds.dispose(); engine = undefined;
    runner.dispose(); runner = undefined;
    store.close();
    const reopened = new StudioStore(db);
    active = reopened;
    const readBack = () => {
      const current = workflowRoundResults(reopened, report)!;
      expect(current.id).toBe(report.activationId);
      expect(current.reason).toBe('budget');
      expect(current.trial).toEqual(receipt);
      expect(lastResultTrial(reopened, projectId)?.id).toBe(passed.id);
      const file = reopened.db.prepare('SELECT content FROM workflow_round_trial_files WHERE activation_id=? AND path=?').pluck();
      for (const [i, edit] of edits.entries()) {
        const bytes = file.get(report.activationId, edit.file);
        expect(Buffer.isBuffer(bytes) && bytes.toString('utf8').trimEnd() === expected[i]).toBe(true);
      }
      expect(reopened.snapshot(projectId).sessions.length).toBe(2);
      expect(reopened.latestSession(last.cardId) === null).toBe(true);
      clean();
    };
    readBack();
    stage = 'repeat with a failing external text expectation';
    writeFileSync(control, 'The same HTML must now fail this comparison.');
    // Only the external expected text has changed. A stale selection or refusal before npm is not a failed test.
    const npm = vi.spyOn(integration, 'runNpm'); // Observe the real child result, without substituting a command or exit code.
    try {
      let failed = false;
      try { await trial(reopened, passed.resultHead); }
      catch (error) {
        if (!(error instanceof Error && error.message.includes('Der gemeinsame Test ist fehlgeschlagen'))) throw error;
        failed = true;
      }
      expect(failed, 'mismatched text unexpectedly passed').toBe(true);
      expect(npm.mock.calls.length).toBe(1);
      const call = npm.mock.results[0]!;
      if (call.type !== 'return') throw Error('Missing npm result');
      const result = await call.value;
      expect(result.timedOut).toBe(false);
      expect((result.exitCode ?? 0) > 0).toBe(true);
      expect(result.output.includes('ROUND_EXPECTED_TEXT_MISMATCH'), 'expected the actual HTML check to fail').toBe(true);
    } finally { npm.mockRestore(); }
    stage = 'retain both last-good receipts after failure';
    readBack();
  } catch (error) {
    // Never print raw CLI logs, unexpected Git output, npm scripts or local paths.
    if (error instanceof Error && error.name === 'AssertionError') throw error;
    throw Error('Live trial stopped during ' + stage);
  } finally {
    engine?.rounds.dispose();
    runner?.dispose();
    if (active?.db.open) active.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 10, retryDelay: 200 });
  }
}, 700_000);
