import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ children: [] as Array<{ data: (value: string) => void; exit: (code: number) => void }> }));
vi.mock('../../src/main/codex-pipe-process', () => ({
  CodexPipeProcess: class {
    private onDataCallback: ((value: string) => void) | null = null;
    private onExitCallback: ((result: { exitCode: number }) => void) | null = null;
    constructor() {
      fake.children.push({ data: (value) => this.onDataCallback?.(value), exit: (exitCode) => this.onExitCallback?.({ exitCode }) });
    }
    onData(callback: (value: string) => void) { this.onDataCallback = callback; }
    onExit(callback: (result: { exitCode: number }) => void) { this.onExitCallback = callback; }
    write() {}
    resize() {}
    kill() { this.onExitCallback?.({ exitCode: 1 }); }
  },
}));

import { SessionRunner } from '../../src/main/cli';
import { directAutoReviewOutcome, setDirectReviewRoute } from '../../src/main/direct-auto-review';
import { sessionFinalization } from '../../src/main/session-finalization';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(() => { fake.children.length = 0; for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

async function run(completed: boolean, changed = true, failedWrite = false) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-auto-review-runner-'));
  roots.push(root);
  const projectPath = join(root, 'project');
  mkdirSync(projectPath);
  execFileSync('git', ['-c', 'core.autocrlf=false', 'init', '-q'], { cwd: projectPath });
  writeFileSync(join(projectPath, 'readme.txt'), 'before\n');
  execFileSync('git', ['-c', 'core.autocrlf=false', 'add', 'readme.txt'], { cwd: projectPath });
  execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Initial'], { cwd: projectPath });
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic', path: projectPath });
  const columns = store.snapshot(project.id).columns;
  const card = store.createCard({ projectId: project.id, columnId: columns[2]!.id, title: 'Build sample' });
  const agent = store.saveAgent({ name: 'Codex fixture', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  setDirectReviewRoute(store, { projectId: project.id, enabled: true, targetColumnId: columns[3]!.id, expectedRevision: 0 });
  let resolveFinished!: () => void;
  const finished = new Promise<void>((resolve) => { resolveFinished = resolve; });
  const runner = new SessionRunner(store, () => undefined, () => resolveFinished());
  try {
    const session = runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', prompt: 'Synthetic work', directCardStart: true });
    expect(directAutoReviewOutcome(store, session.id)?.state).toBe('pending');
    fake.children.at(-1)!.data('{"type":"turn.started"}\n');
    if (failedWrite) fake.children.at(-1)!.data('{"type":"item.completed","item":{"type":"file_change","status":"failed","changes":[{"path":"blocked.txt"}]}}\n');
    if (completed) fake.children.at(-1)!.data('{"type":"turn.completed"}\n');
    if (changed) writeFileSync(join(projectPath, 'readme.txt'), 'after\n');
    fake.children.at(-1)!.exit(0);
    await Promise.race([finished, new Promise<void>((_, reject) => setTimeout(() => reject(new Error('Finalize timed out')), 10_000))]);
    return { columnId: store.card(card.id).columnId, executingId: columns[2]!.id, reviewId: columns[3]!.id,
      session: store.session(session.id), outcome: directAutoReviewOutcome(store, session.id), receipt: sessionFinalization(store, session.id) };
  } finally { runner.dispose(); store.close(); }
}

it('routes a completed direct Codex one-shot through the actual runner exit and Git finalization callback', async () => {
  const result = await run(true);
  expect(result.columnId).toBe(result.reviewId);
  expect(result.outcome?.state).toBe('moved');
  expect(result.receipt?.gitCapture).toBe('captured');
}, 15_000);

it('keeps the card in Executing when the real runner path lacks a structured turn completion', async () => {
  const result = await run(false);
  expect(result.columnId).toBe(result.executingId);
  expect(result.outcome).toMatchObject({ state: 'skipped', reason: 'turn' });
}, 15_000);

it('keeps an output-only completed run in Executing despite exit 0 and a Git snapshot', async () => {
  const result = await run(true, false);
  expect(result.columnId).toBe(result.executingId);
  expect(result.outcome).toMatchObject({ state: 'skipped', reason: 'no-change' });
}, 15_000);

it('retains the real zero exit but holds a completed turn with a failed write and other changes', async () => {
  const result = await run(true, true, true);
  expect(result.columnId).toBe(result.executingId);
  expect(result.session).toMatchObject({ state: 'failed', exitCode: 0 });
  expect(result.outcome?.state).toBe('skipped');
  expect(result.receipt?.gitCapture).toBe('captured');
}, 15_000);
