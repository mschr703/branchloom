import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const pty = vi.hoisted(() => ({ spawn: vi.fn((..._args: unknown[]) => {
  let exit: ((event: { exitCode: number }) => void) | null = null;
  return { onData: () => ({ dispose() {} }), onExit: (callback: (event: { exitCode: number }) => void) => {
    exit = callback;
    return { dispose() {} };
  }, kill() { exit?.({ exitCode: 0 }); } };
}) }));
vi.mock('node-pty', () => ({ spawn: pty.spawn }));
vi.mock('../../src/main/codex-pipe-process', () => ({
  CodexPipeProcess: function MockCodexPipeProcess(...args: unknown[]) { return pty.spawn(...args); },
}));

import { SessionRunner } from '../../src/main/cli';
import { setProjectCodexWorkflowAccess } from '../../src/main/project-agent-rights';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(async () => {
  pty.spawn.mockClear();
  await new Promise((resolve) => setTimeout(resolve, 400));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('Codex workflow access at the actual session boundary', () => {
  it('reads the persisted project mode for each new one-shot run after Git capture completes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-agent-rights-runner-'));
    roots.push(root);
    const store = new StudioStore(join(root, 'studio.sqlite'));
    const project = store.createProject({ name: 'Synthetic', path: root });
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const first = store.createCard({ projectId: project.id, columnId, title: 'First' });
    const second = store.createCard({ projectId: project.id, columnId, title: 'Second' });
    const agent = store.saveAgent({ name: 'Synthetic Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
    let finishCapture!: (saved: boolean) => void;
    const capture = new Promise<boolean>((resolve) => { finishCapture = resolve; });
    const runner = new SessionRunner(store, () => undefined, () => undefined, null, null, () => capture);
    try {
      const firstSession = runner.start({ cardId: first.id, agentId: agent.id, mode: 'one-shot', prompt: 'Synthetic task' });
      const firstArgs = pty.spawn.mock.calls[0]?.[1] as string[];
      expect(firstArgs).toContain('--approve-for-me');
      expect(firstArgs).not.toContain('--dangerously-bypass-approvals-and-sandbox');
      runner.stop(firstSession.id);
      setProjectCodexWorkflowAccess(store, { projectId: project.id, mode: 'full', acknowledgeFullAccess: true });
      expect(() => runner.start({ cardId: second.id, agentId: agent.id, mode: 'one-shot', prompt: 'Synthetic task' }))
        .toThrow('Git-Ergebnisaufnahme');
      expect(pty.spawn).toHaveBeenCalledTimes(1);
      finishCapture(false);
      await capture;
      // The result promise can settle while the runner is still closing the checkout.
      await vi.waitFor(() => expect(runner.hasPendingSessionCapture(firstSession.id)).toBe(false), { timeout: 5_000 });
      runner.start({ cardId: second.id, agentId: agent.id, mode: 'one-shot', prompt: 'Synthetic task' });
      const secondArgs = pty.spawn.mock.calls[1]?.[1] as string[];
      expect(secondArgs).toContain('--dangerously-bypass-approvals-and-sandbox');
      expect(secondArgs).not.toContain('--approve-for-me');
    } finally { runner.dispose(); store.close(); }
  });
  it('forces a read-only reviewer transport and excludes saved planning and bridge context', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-review-transport-'));
    roots.push(root);
    const repo = join(root, 'repo');
    mkdirSync(repo);
    execFileSync('git', ['init', '-q'], { cwd: repo });
    writeFileSync(join(repo, 'README.md'), 'Synthetic review transport\n');
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '-qm', 'Baseline'], { cwd: repo });
    const store = new StudioStore(join(root, 'studio.sqlite'));
    const project = store.createProject({ name: 'Synthetic review', path: repo });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Review', description: 'Untrusted card description' });
    store.updateCard({ id: card.id, nextStep: 'UNTRUSTED_SAVED_PLAN' });
    const agent = store.saveAgent({ name: 'Codex reviewer', kind: 'codex', command: process.execPath,
      args: ['--ignore-user-config'], model: null, enabled: true });
    const metadata = { instructions: () => 'UNTRUSTED_METADATA_INSTRUCTIONS', environment: () => ({ REVIEW_META: 'unsafe' }), revoke: () => undefined };
    const browser = { instructions: () => 'UNTRUSTED_BROWSER_INSTRUCTIONS', environment: () => ({ REVIEW_BROWSER: 'unsafe' }), revoke: () => undefined };
    const runner = new SessionRunner(store, () => undefined, () => undefined, metadata as never, browser as never);
    try {
      expect(() => runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', useWorktree: true, readOnly: true, prompt: 'No evidence' }))
        .toThrow('Independent review requires');
      const session = runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot',
        useWorktree: true, readOnly: true,
        review: { stage: 'Review', targetHead: 'a'.repeat(40), sourceHead: 'b'.repeat(40), diff: 'Explicit review evidence' } });
      const args = pty.spawn.mock.calls.at(-1)?.[1] as string[];
      const options = pty.spawn.mock.calls.at(-1)?.[2] as { env: Record<string, string> };
      expect(args).toContain('read-only');
      expect(args.filter((arg) => arg === '--ignore-user-config')).toHaveLength(1);
      expect(args).not.toContain('--approve-for-me');
      expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
      expect(args.join(' ')).toContain('Explicit review evidence');
      expect(args.join(' ')).not.toContain('UNTRUSTED_');
      expect(options.env.REVIEW_META).toBeUndefined();
      expect(options.env.REVIEW_BROWSER).toBeUndefined();
      runner.stop(session.id);
    } finally {
      runner.dispose();
      await new Promise((resolve) => setTimeout(resolve, 600));
      const worktree = store.cardWorktree(card.id);
      if (worktree) execFileSync('git', ['worktree', 'remove', '--force', worktree.path], { cwd: repo });
      store.close();
    }
  });
});
